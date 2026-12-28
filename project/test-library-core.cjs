const {test,before} = require('node:test');
const assert = require('node:assert/strict');
let lib;
before(async () => { lib = await import('./library-core.mjs'); });

test('本地分章、超长行和无目录长书保留全部文字和 Unicode 字符',() => {
  const long = ('人'.repeat(359)+'🫖故事。').repeat(135);
  const source = '前言\n事情的开始。\n第一章 山间\n'+long+'\n## 归来\n回到家里';
  const data = lib.prepareText(source), chapters = lib.makeChapters(data,'远行');
  assert.equal(chapters[1].title,'第一章 山间');
  assert.equal(chapters.at(-1).title,'归来');
  assert.ok(chapters.length >= 6);
  const parts = chapters.flatMap(ch => ch.parts);
  assert.ok(parts.every(t => t.s.length <= 360 && t.s.isWellFormed()));
  assert.equal(parts.map(t => t.s).join(''),source.replaceAll('\n','').replace('## ',''));
  assert.throws(() => lib.prepareText('  \n\t'),/正文/);
  assert.throws(() => lib.prepareText('x'.repeat(3000001)),/300/);
});
test('AI 只接收有界段首并按既有段号分章，不覆盖或截断正文',() => {
  const data = lib.prepareText(('长'.repeat(70)+'正文内容\n').repeat(500));
  const sample = lib.outlineSample(data);
  assert.ok(sample.length <= 180 && sample.every(([,s]) => !s.includes('正文内容')));
  const start = sample[10][0];
  const outline = lib.readOutline({title:'故事',chapters:[{title:'开头',start:0},{title:'中段',start}]},sample);
  const chapters = lib.makeChapters(data,outline.title,outline);
  assert.equal(chapters[1].title,'中段');
  assert.deepEqual(chapters.flatMap(ch => ch.parts.map(t => t.s)),data.rows);
  for (const bad of [[],[{title:'跳过',start:900}],[{title:'重叠',start},{title:'重复',start}]]) {
    assert.throws(() => lib.readOutline({chapters:bad},sample),/AI/);
  }
});
test('章节 MP3 只拼接完整音频帧，忽略单段时长与标签，拒绝截断数据',async () => {
  const {mp3Payload} = await import('./chapter-mp3.mjs');
  const data = require('node:fs').readFileSync(require('node:path').join(__dirname,'../0-0-0.mp3'));
  const track = await mp3Payload(new Blob([data]));
  assert.equal(track.format,'32000:1');
  const combined = await mp3Payload(new Blob([track.blob,track.blob]));
  assert.equal(combined.frames,2*track.frames);
  assert.equal(track.blob.size,data.length-1140-576);
  await assert.rejects(mp3Payload(new Blob([data.subarray(0,-1)])),/MP3/);
  await assert.rejects(mp3Payload(new Blob([new Uint8Array(1000)])),/MP3/);
});
test('文档识别接口地址规范化',() => {
  assert.equal(lib.chatAddress('https://ai.test'), 'https://ai.test/v1/chat/completions');
  assert.equal(lib.chatAddress('https://ai.test/abc/v1/'), 'https://ai.test/abc/v1/chat/completions');
  assert.equal(lib.chatAddress('https://ai.test/abc/v1/models/'), 'https://ai.test/abc/v1/chat/completions');
  assert.equal(lib.chatAddress('https://api.anthropic.com'), 'https://api.anthropic.com/v1/messages');
  assert.equal(lib.chatAddress('https://generativelanguage.googleapis.com'), 'https://generativelanguage.googleapis.com/v1beta/models');
  assert.equal(lib.chatAddress('https://ai.test/v1beta/models/example:generateContent'), 'https://ai.test/v1beta/models');
  assert.equal(lib.chatAddress('https://ai.test/v1beta/openai/'), 'https://ai.test/v1beta/openai/chat/completions');
  for (const value of ['http://ai.test','https://user:pw@ai.test','https://ai.test/?token=abc','file:///tmp']) assert.throws(() => lib.chatAddress(value),/HTTPS/);
});

test('四类文档接口分别发送目录或图片，仅使用对应鉴权，不自动重试',async t => {
  const key = 'fake-test-key', sample = [[0,'开篇']], page = 'data:image/jpeg;base64,QUJD';
  const outline = {title:'新书',chapters:[{title:'开篇',start:0}]};
  const controller = new AbortController();
  const cases = [
    ['v1/chat/completions','Authorization',s => ({choices:[{message:{content:[{type:'text',text:s}]}}]})],
    ['v1/responses','Authorization',s => ({status:'completed',output:[{type:'message',content:[{type:'output_text',text:s}]}]})],
    ['v1/messages','x-api-key',s => ({stop_reason:'end_turn',content:[{type:'thinking',thinking:'skip'},{type:'text',text:s}]})],
    ['v1beta','x-goog-api-key',s => ({candidates:[{finishReason:'STOP',content:{parts:[{thought:true,text:'skip'},{text:s}]}}]})]
  ];
  const mock = t.mock.method(globalThis,'fetch');
  for (const [path,auth,reply] of cases) {
    const url = lib.chatAddress('https://ai.test/'+path), settings = {url,key,model:'writing',vision:'reading'};
    for (const image of [false,true]) {
      const expected = image ? 'reading' : 'writing';
      mock.mock.mockImplementation(async (target,options) => {
        const body = JSON.parse(options.body);
        assert.equal(options.method,'POST');
        assert.equal(options.headers[auth],auth === 'Authorization' ? 'Bearer '+key : key);
        assert.equal(options.redirect,'error');
        assert.ok(!target.includes(key) && !options.body.includes(key));
        if (path === 'v1beta') {
          assert.equal(target,url+'/'+expected+':generateContent');
          const part = body.contents[0].parts[0];
          assert.deepEqual(part,image ? {inlineData:{mimeType:'image/jpeg',data:'QUJD'}} : {text:JSON.stringify(sample)});
        } else {
          assert.equal(target,url); assert.equal(body.model,expected);
          const content = (body.input || body.messages).at(-1).content;
          if (!image) assert.equal(content,JSON.stringify(sample));
          else if (path === 'v1/messages') assert.equal(content[0].source.data,'QUJD');
          else if (path === 'v1/responses') assert.equal(content[0].image_url,page);
          else assert.equal(content[0].image_url.url,page);
        }
        return Response.json(reply(image ? '识别正文' : JSON.stringify(outline)));
      });
      assert.deepEqual(await lib.callBookAI(settings,image ? 'scan' : 'outline',image ? page : sample,controller.signal),image ? '识别正文' : outline);
    }
    mock.mock.mockImplementation(async () => Response.json(reply(key)));
    await assert.rejects(lib.callBookAI(settings,'scan',page,controller.signal),/未返回完整内容/);
  }
  assert.equal(mock.mock.callCount(),cases.length*3);
});
