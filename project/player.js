const model=el('model');let access=location.hash.slice(1)||localStorage.readerAccess||'';
if(location.hash){localStorage.readerAccess=access;history.replaceState(null,'',location.pathname)}
model.value=localStorage.readerModel==='1'?'1':'0';model.onchange=()=>{localStorage.readerModel=model.value;go(c,p,playing)};
let buf='',prepared=null,preparing=false;
function ui(msg){play.textContent=playing?'Ⅱ 暂停':finished?'▶ 重听':'▶ 播放';status.textContent=msg||(playing?'正在朗读':access?'点击播放 · 按需生成':'请从专属链接打开')}
function stop(){token++;audio.pause();playing=false;ui('已暂停')}
function go(i,j,start=playing){stop();finished=false;if(i!==c){c=i;draw()}p=j;loaded='';mark();if(start)run();else ui()}
async function request(path){const r=await fetch(path,{method:'POST',headers:{Authorization:'Bearer '+access}});if(!r.ok)throw Error(r.status===403?'请从专属链接打开':r.status===429?'请求较多，请稍后播放':'生成失败，点击播放重试');return {data:await r.blob(),hit:r.headers.get('X-Cache')==='HIT'}}
async function run(){if(finished)return go(0,0,true);if(!access)return ui('请从专属链接打开');let t=++token;playing=true;ui('正在读取缓存或合成…');let path='/tts/'+model.value+'/'+c+'/'+p;
try{let msg='正在朗读';if(loaded!==path){let result=await(prepared?.path===path?prepared.promise:request(path));if(t!==token)return;if(!result)throw Error('预生成失败，请重试');if(buf)URL.revokeObjectURL(buf);audio.src=buf=URL.createObjectURL(result.data);loaded=path;msg=result.hit?'正在朗读 · 已命中缓存':'正在朗读 · 已缓存'}audio.playbackRate=+rate.value;audio.onended=()=>{if(t===token)step(1)};await audio.play();if(t===token)ui(msg)}catch(e){if(t!==token)return;stop();prepared=null;ui(e.name==='NotAllowedError'?'已缓存，请再点播放':e.message.slice(0,30))}}
audio.ontimeupdate=()=>{if(!playing||!loaded||!audio.duration||audio.currentTime<6||audio.duration-audio.currentTime>22||p+1>=book[c].parts.length)return;let path='/tts/'+model.value+'/'+c+'/'+(p+1);if(prepared?.path===path||preparing)return;preparing=true;prepared={path,promise:request(path).catch(()=>null).finally(()=>preparing=false)}};
