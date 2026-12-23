const fs=require('fs'),crypto=require('crypto'),http=require('http'),{models,body}=require('./synth.cjs');process.chdir(__dirname);
const read=f=>fs.readFileSync(f,'utf8'),origin=new URL(read('pages-url.txt').trim()).origin,home='http://127.0.0.1:17629';
const book=JSON.parse(read('reader.html').split(' book=')[1].split(';\nlet c=')[0]);
fs.mkdirSync('audio-cache',{recursive:true});
function file(id,s){return 'audio-cache/'+id+'-'+crypto.createHash('sha256').update(JSON.stringify(body(id,s))).digest('hex')+'.mp3'}
async function parse(stream,emit){let pending='',final;const decoder=new TextDecoder();for await(const b of stream){pending+=decoder.decode(b,{stream:true});let lines=pending.split('\n');pending=lines.pop();for(let line of lines){if(!line.startsWith('data:'))continue;let v=line.slice(5).trim();if(!v||v==='[DONE]')continue;let obj=JSON.parse(v);if(obj.base_resp?.status_code)throw Error('provider');let d=obj.data;if(d?.status===2){final=Buffer.from(d.audio||'','hex');continue}if(d?.audio)emit(Buffer.from(d.audio,'hex'))}}if(!final?.length)throw Error('incomplete');return final}
function save(f,b){if(b.length<800||!(b[0]===255||b.toString('ascii',0,3)==='ID3'))throw Error('format');fs.writeFileSync(f+'.part',b);fs.renameSync(f+'.part',f)}
const running=new Map();let recent=[];
async function produce(id,s,f,emit){let key=require('./api-key.cjs')();let r=await fetch('https://apiproxy.paigod.work/v3/'+id,{method:'POST',redirect:'error',headers:{Authorization:'Bearer '+key,'Content-Type':'application/json'},body:JSON.stringify({...body(id,s),stream:true}),signal:AbortSignal.timeout(150000)});if(!r.ok)throw Error('provider '+r.status);let type=r.headers.get('content-type')||'';if(type.includes('event-stream'))return save(f,await parse(r.body,emit));if(!type.startsWith('audio/'))throw Error('format');let chunks=[];for await(let b of r.body){chunks.push(b);emit(b)}save(f,Buffer.concat(chunks))}
function serve(req,res){const url=req.url;res.setHeader('Cache-Control','no-store');res.setHeader('X-Frame-Options','DENY');res.setHeader('X-Content-Type-Options','nosniff');let end=(n,s)=>{res.writeHead(n);res.end(s)};
if(req.headers.host!=='127.0.0.1:17629')return end(403);
if(req.method==='GET'&&url==='/'){res.setHeader('Content-Type','text/html;charset=utf-8');return end(200,read('pages/index.html'))}
if(req.method==='GET'&&/^\/[01]-0-[01]\.mp3$/.test(url)&&fs.existsSync('pages'+url)){res.setHeader('Content-Type','audio/mpeg');return end(200,fs.readFileSync('pages'+url))}
if(![origin,home].includes(req.headers.origin))return end(403);
res.setHeader('Access-Control-Allow-Origin',req.headers.origin);res.setHeader('Access-Control-Allow-Headers','X-Reader');res.setHeader('Access-Control-Allow-Methods','POST');res.setHeader('Access-Control-Expose-Headers','X-Cache');res.setHeader('Access-Control-Allow-Private-Network','true');if(req.method==='OPTIONS')return end(204);
if(req.method!=='POST'||req.headers['x-reader']!=='how-agentic')return end(403);
let m=url.match(/^\/tts\/([01])\/(\d{1,2})\/(\d{1,3})$/),s=m&&book[m[2]]?.parts[m[3]]?.s;if(!s)return end(404);
let id=models[m[1]],f=file(id,s);function cached(){res.setHeader('Content-Type','audio/mpeg');res.setHeader('X-Cache','HIT');end(200,fs.readFileSync(f))}
if(fs.existsSync(f))return cached();if(running.has(f))return running.get(f).then(cached,()=>end(502));
recent=recent.filter(t=>Date.now()-t<60000);if(running.size>=2||recent.length>=8)return end(429);recent.push(Date.now());
let task=produce(id,s,f,b=>{if(res.destroyed)return;if(!res.headersSent)res.writeHead(200,{'Content-Type':'audio/mpeg','X-Cache':'MISS'});res.write(b)}).finally(()=>running.delete(f));running.set(f,task);task.then(()=>{if(!res.headersSent)cached();else res.end()},()=>res.headersSent?res.destroy():end(502))}
if(process.argv.includes('--import')){(async()=>{let s=book[1].parts[0].s;save(file(models[0],s),await parse(fs.createReadStream('probe.bin'),()=>{}));save(file(models[1],s),fs.readFileSync('eleven.bin'));console.log('saved both')})()}else http.createServer(serve).listen(17629,'127.0.0.1',()=>console.log('ready'))
