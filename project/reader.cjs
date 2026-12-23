const fs=require('fs'),http=require('http'),crypto=require('crypto'),{generate,models,body}=require('./synth.cjs');process.chdir(__dirname)
const read=f=>fs.readFileSync(f,'utf8');const chapters=JSON.parse(read('How-Agentic.html').split('json():')[1].split(';\nlet c=')[0]);
for(const ch of chapters){let groups=[];for(const x of ch.parts){let last=groups.at(-1);if(!last||last.s.length+x.s.length>460||x.h||ch===chapters[0]&&groups.length===1)groups.push({...x});else last.s+='\n'+x.s}ch.parts=groups}
fs.mkdirSync('audio-cache',{recursive:true});let tokenFile='reader.secret';if(!fs.existsSync(tokenFile))fs.writeFileSync(tokenFile,crypto.randomBytes(24).toString('hex'));const token=read(tokenFile);
function file(id,text){return 'audio-cache/'+id+'-'+crypto.createHash('sha256').update(JSON.stringify(body(id,text))).digest('hex')+'.mp3'}
for(const id of models){let f=file(id,chapters[0].parts[0].s);if(!fs.existsSync(f))fs.copyFileSync(id+'.sample',f)}
const work=new Map();let recent=[];
async function render(id,text,f){let b=await generate(id,text);if(b.length<800||!(b.toString('ascii',0,3)==='ID3'||b[0]===255))throw Error('audio');fs.writeFileSync(f+'.tmp',b);fs.renameSync(f+'.tmp',f)}
http.createServer(async(req,res)=>{res.setHeader('Referrer-Policy','no-referrer');res.setHeader('Cache-Control','no-store');res.setHeader('X-Frame-Options','DENY');res.setHeader('X-Content-Type-Options','nosniff');let send=(n,t,b)=>{res.writeHead(n,{'Content-Type':t});res.end(b)};let url=req.url;
if(url.startsWith('/tts/') && fs.existsSync('pages-url.txt') && req.headers.origin===new URL(read('pages-url.txt').trim()).origin){
 res.setHeader('Access-Control-Allow-Origin',req.headers.origin);
 res.setHeader('Access-Control-Allow-Headers','Authorization');
 res.setHeader('Access-Control-Allow-Methods','POST');
 res.setHeader('Access-Control-Expose-Headers','X-Cache');
 res.setHeader('Access-Control-Allow-Private-Network','true');
 if(req.method==='OPTIONS'){res.writeHead(204);return res.end()}
}
if(url==='/')return send(200,'text/html;charset=utf-8',read('reader.html'));
if(url==='/book')return send(200,'application/json',JSON.stringify(chapters));
if(req.method!=='POST'||req.headers.authorization!=='Bearer '+token)return send(403,'text/plain','Access denied');
let m=url.match(/^\/tts\/([01])\/(\d+)\/(\d+)$/),s=m&&chapters[m[2]]?.parts[m[3]]?.s;if(!s)return send(404,'text/plain','missing');let id=models[m[1]],f=file(id,s),hit=fs.existsSync(f);try{if(!hit){if(!work.has(f)){recent=recent.filter(t=>Date.now()-t<60000);if(work.size>=2||recent.length>=8)return send(429,'text/plain','busy');recent.push(Date.now());work.set(f,render(id,s,f).finally(()=>work.delete(f)))}await work.get(f)}res.setHeader('X-Cache',hit?'HIT':'MISS');send(200,'audio/mpeg',fs.readFileSync(f))}catch(e){console.error(e.message);send(502,'text/plain','generation failed')}}).listen(17629,'127.0.0.1',()=>console.log('ready',chapters.map(c=>c.parts.length)))
