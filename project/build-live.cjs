const fs = require('node:fs');
const path = require('node:path');
const {createHash} = require('node:crypto');
const {splitRecording} = require('./reading-cues.js');
const read = file => fs.readFileSync(path.join(__dirname, file), 'utf8');
function section(html, start, end, text) {
  const a = html.indexOf(start), b = html.indexOf(end, a + start.length);
  if (a < 0 || b < 0) throw Error('Missing template section: ' + start);
  return html.slice(0, a + start.length) + '\n' + text.trimEnd() + '\n' + html.slice(b);
}
// Use the same V4 frame for both sides. Only the slots differ; in particular
// each live control has exactly one owner (no cloned inputs or picker state).
function sheet(id, title, content) {
  return read('reader-drawer.html')
    .replace('__ID__', id + 'Drawer')
    .replaceAll('__TITLE_ID__', id + 'Title')
    .replaceAll('__TITLE__', title)
    .replace('__CLOSE__', 'close' + id[0].toUpperCase() + id.slice(1))
    .replace('__HISTORY__', id === 'catalog' ? '<button id="openHistory" aria-haspopup="dialog" aria-controls="readingHistory">最近阅读</button>' : '')
    .replace('__CONTENT__', () => content.trimEnd());
}
function cueSheet(book, recorded) {
  const source = JSON.parse(read('recording-cues.json'));
  const result = {};
  function add(file, {s,key}, model) {
    const row = source[file];
    const id = model+':'+key;
    const cues = splitRecording(s);
    if (row?.key !== key || !Number.isSafeInteger(row.ms) || !/^[0-9a-f]{64}$/.test(row.sha256) ||
        row.local && (!/^[0-9a-f]{64}$/.test(row.local[0]) || !Number.isSafeInteger(row.local[1])) ||
        row.offsets?.length !== cues.length || cues.some((cue,i) => cue.offset !== row.offsets[i]) ||
        row.starts.length !== cues.length || row.starts[0] !== 0 ||
        row.starts.some((t,i) => !Number.isSafeInteger(t) || t>=row.ms || i>0 && t<=row.starts[i-1])) {
      throw Error('Missing or stale cue sheet: '+file);
    }
    // The deployed MP3 and the bundled samples must match the recording
    // analyzed offline. A generated cache is identified at playback instead.
    if (recorded || !file.startsWith('audio/')) {
      const bytes = fs.readFileSync(path.join(__dirname, recorded ? '..' : 'pages', file));
      if (createHash('sha256').update(bytes).digest('hex') !== row.sha256) throw Error('Re-align '+file);
    }
    result[id] = recorded ? {starts:row.starts} : {starts:row.starts,sha256:row.sha256,local:row.local};
  }
  book.forEach(({parts},c) => parts.forEach((part,p) => {
    add(c === 0 && p < 2 ? `0-0-${p}.mp3` : `audio/${part.key}.mp3`, part, 0);
  }));
  if (!recorded) add('1-0-0.mp3',book[0].parts[0],1);
  return JSON.stringify(result).replaceAll('<','\\u003c');
}
function build(relay = '', recorded = false) {
  if (recorded && relay) throw Error('The recorded edition does not use a relay');
  const book = require('./book.cjs').buildBook();
  const cover = fs.readFileSync(path.join(__dirname, 'reader-landscape.webp')).toString('base64');
  let html = read('reader-template.html')
    .replace('__RECORDING_CUES__', () => cueSheet(JSON.parse(book),recorded))
    .replace('__READER_VIEW__', () => read('reader-view.html'))
    .replace('__READER_STYLE__', () => read('reader-view.css').replace('__COVER__', 'data:image/webp;base64,' + cover) + '\n' + read('book.css'))
    .replace('__READER_CONTROLS__', () => read('reader-controls.js'))
    .replace('__READER_HISTORY__', () => read('reader-history.js'))
    .replace('__DRAWER_STYLE__', () => read('reader-drawer.css'))
    .replace(/<!-- (catalog|playback):start -->\n([\s\S]*?)<!-- \1:end -->/g,
      (_, id, content) => sheet(id, id === 'catalog' ? '听书目录' : '听书设置', content));
  html = section(html, '/* voice picker */', '/* end voice picker */', [read('voice-picker.css'), read('picker.css')].join('\n'));
  html = section(html, '/* reader motion */', '/* end reader motion */', read('reader-motion.css'));
  html = section(html, '// motion:start', '// motion:end', read('reader-motion.js'));
  html = section(html, '/* generation meter */', '/* end generation meter */', read('generation-meter.css'));
  html = section(html, '<!-- voice picker -->', '<!-- end voice picker -->', read('voice-picker.html'));
  const voices = require('./mobile-cloud/voices.json');
  const cache = read('reader-cache.js')
    .replace('__RECORDED__', String(recorded))
    .replace('__VOICE_CHOICES__', JSON.stringify(recorded ? [[voices[0][0]]] : voices));
  const transport = recorded ? [read('api-models.js'),read('speech-api.js')].join('\n') : relay ? read('mobile-ui.js').replace('__RELAY__', relay) : '';
  if (html.includes('// cues:start')) html = section(html, '// cues:start', '// cues:end', read('reading-cues.js'));
  const status = read('generation-status.js');
  html = section(html, '// player:start', '// player:end', [cache, transport, status, read('voice-picker.js'), read('stream-player.js')].join('\n'));
  if (recorded) {
    // The public edition has no build-time dependency on a local relay. Only
    // load the format-specific libraries when a reader selects a file.
    const inline = name => read(name).replace(/^export /gm,'');
    html = html.replace('远山听书 · How Agentic','远山听书 · 电子书与有声书')
      .replace('</style>', () => read('library.css') + '</style>')
      .replace('</main>', () => read('library.html') + '</main>')
      .replace('    <button id="brand"', `    <button id="openLibrary" aria-label="切换电子书" title="切换电子书" aria-haspopup="dialog" aria-controls="library"><svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 7.5h17l-4-4M21 16.5H4l4 4"/></svg></button>\n    <button id="brand"`)
      .replace('// library:boot', () => `(() => {\n${inline('library-core.mjs')}\n${inline('library-extract.mjs')}\n${inline('chapter-mp3.mjs')}\n${read('library.js')}\n${read('library-audio.js')}\n})();`);
    html = html.replace('<!-- cloud settings -->', `<button id="openAPI" class="settingRow" aria-haspopup="dialog" aria-controls="apiSettings">
      <svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="m7 7-5 5 5 5m10-10 5 5-5 5M14 4l-4 16"/></svg>
      API 接口设置<span>未启用</span>
      <svg class="icon chevron" viewBox="0 0 24 24" aria-hidden="true"><path d="m9 6 6 6-6 6"/></svg>
    </button>
    <button id="manageAudio" class="settingRow" aria-haspopup="dialog" aria-controls="studio">
      <svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 10v4m4-9v14m4-16v18m4-14v10m4-7v4"/></svg>
      章节音频与下载
      <svg class="icon chevron" viewBox="0 0 24 24" aria-hidden="true"><path d="m9 6 6 6-6 6"/></svg>
    </button>`)
      .replace('</style>', () => read('speech-api.css') + '</style>')
      .replace('</main>', () => read('speech-api.html') + '</main>');
    html = section(html, '<!-- generation:start -->', '<!-- generation:end -->',
      `<p id="recordingInfo">内置书提供 MiniMax 有声男声全书录音，无需密钥。按段加载，播放时会预读下一段。也可选择浏览器中文朗读，声音由设备提供。</p>
      <p>在「API 接口设置」中可用自己的语音模型和风格试听。启用后从播放的段落开始逐段合成，连续播放会继续计费，不会提前生成。切换到其他声音或刷新会清除密钥。已发出的请求仍可能计费。</p>`);
    html = html.replace('<!-- recording summary -->', `<section class="settingCard" aria-label="全书录音"><h3 class="serif">全书录音</h3>
        <p id="recordingSummary"></p><small>AI 合成 · 按段加载，无需密钥</small></section>
      <section id="apiSummary" class="settingCard" aria-label="自定义 API" hidden><h3 class="serif">自定义 API</h3>
        <p id="apiCurrent"></p><small>连续播放将逐段调用接口，可能计费。切换语音模型或刷新可清除密钥。</small></section>`);
  }
  html = html.replace('__BOOK__', () => book);
  if (/sk-[a-zA-Z0-9]{20}/.test(html)) throw Error('private data');
  return html;
}
if (require.main === module) {
  const files = ['desktop-version.html','pages/index.html'];
  const original = files.map(read);
  if (!original.every(s => s === original[0])) throw Error('Reader copies differ; merge them before rebuilding');
  const result = build();
  if (!files.every((file,i) => read(file) === original[i])) throw Error('Reader changed during build');
  for (const file of files) fs.writeFileSync(path.join(__dirname, file), result);
}
module.exports = { build };
