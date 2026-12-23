const model=el('model'),published=['0-0-0.mp3','0-0-1.mp3','1-0-0.mp3'];
model.value=['1','2'].includes(localStorage.readerModel)?localStorage.readerModel:'0';model.onchange=()=>{localStorage.readerModel=model.value;go(c,p,playing)};
let buf='',prepared='',activePath='',generation=0;
function ui(msg){play.textContent=playing?'Ⅱ 暂停':finished?'▶ 重听':'▶ 播放';status.textContent=msg||(model.value==='2'?'浏览器中文朗读':'AI 实时生成 · 优先使用缓存')}
function stop(){token++;audio.pause();window.speechSynthesis?.cancel();playing=false;ui('已暂停')}
function go(i,j,start=playing){stop();generation++;activePath=loaded='';finished=false;if(i!==c){c=i;draw()}p=j;mark();if(start)run();else ui()}
function name(path){return path.slice(5).split('/').join('-')+'.mp3'}
async function request(path){let sample=published.includes(name(path)),r;try{r=await fetch(sample?'./'+name(path):'http://127.0.0.1:17629'+path,sample?{}:{method:'POST',headers:{'X-Reader':'how-agentic'},targetAddressSpace:'loopback'})}catch{throw Error(sample?'音频下载失败':'请启动电脑上的 Listen.cmd，或选浏览器朗读')}
if(!r.ok)throw Error(r.status===429?'请求较多，请稍后重试':'合成失败，请点击播放重试');return r}
function once(obj,event){return new Promise((ok,no)=>{obj.addEventListener(event,ok,{once:true});obj.addEventListener('error',()=>no(Error('音频解码失败')),{once:true})})}
function attach(src){if(buf)URL.revokeObjectURL(buf);audio.src=buf=URL.createObjectURL(src);audio.playbackRate=+rate.value}
async function begin(path,g){if(g!==generation||!playing)return;audio.onended=()=>{if(g===generation&&playing)step(1)};audio.playbackRate=+rate.value;await audio.play()}
async function loadAudio(path,g){let r=await request(path);if(g!==generation)return;let live=r.headers.get('X-Cache')==='MISS';
if(live&&window.MediaSource?.isTypeSupported('audio/mpeg')&&r.body){let ms=new MediaSource(),opened=once(ms,'sourceopen');attach(ms);await opened;if(g!==generation)return;let sb=ms.addSourceBuffer('audio/mpeg'),reader=r.body.getReader(),started=false;
while(true){let {done,value}=await reader.read();if(g!==generation)return;if(done)break;let ready=once(sb,'updateend');sb.appendBuffer(value);await ready;if(!started&&sb.buffered.length&&sb.buffered.end(0)>.35){started=true;loaded=path;if(playing){ui('正在朗读 · 实时生成中');begin(path,g).catch(e=>fail(e,g))}}}
if(g!==generation)return;ms.endOfStream();if(!started){loaded=path;await begin(path,g)}if(playing)ui('正在朗读 · 已缓存');return}
let data=await r.blob();if(g!==generation)return;attach(data);loaded=path;await begin(path,g);if(g===generation&&playing)ui(live?'正在朗读 · 已缓存':'正在朗读 · 已命中缓存')}
function fail(e,g){if(g!==generation||e.name==='AbortError')return;stop();if(e.name!=='NotAllowedError'){loaded='';activePath=''}ui(e.name==='NotAllowedError'?'请再点一次播放':e.message.slice(0,38))}
async function run(){if(finished)return go(0,0,true);let t=++token;playing=true;ui('正在读取缓存或合成…');let path='/tts/'+model.value+'/'+c+'/'+p;
if(model.value==='2'){if(!window.speechSynthesis){stop();return ui('浏览器不支持朗读')}utter=new SpeechSynthesisUtterance(book[c].parts[p].s);utter.lang='zh-CN';utter.rate=+rate.value;utter.onend=()=>{if(t===token)step(1)};utter.onerror=()=>{if(t===token){stop();ui('请检查中文语音')}};speechSynthesis.speak(utter);ui('浏览器正在朗读');return}
if(loaded===path){ui('正在朗读');let g=generation;return begin(path,g).catch(e=>fail(e,g))}if(activePath===path)return;activePath=path;let g=++generation;try{await loadAudio(path,g)}catch(e){fail(e,g)}}
audio.ontimeupdate=()=>{if(!playing||!loaded||!Number.isFinite(audio.duration)||audio.currentTime<6||audio.duration-audio.currentTime>25*audio.playbackRate||p+1>=book[c].parts.length)return;let path='/tts/'+model.value+'/'+c+'/'+(p+1);if(prepared===path||published.includes(name(path)))return;prepared=path;request(path).then(r=>r.arrayBuffer()).catch(()=>{})};
