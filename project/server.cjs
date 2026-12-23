const fs=require('fs'), http=require('http'),{spawn}=require('child_process'),{createInterface}=require('readline');process.chdir(__dirname)
const read=p=>fs.readFileSync(p,'utf8')
const book=['preface',...fs.readdirSync('.').filter(x=>/^chapter\d+.md$/.test(x)).sort().map(x=>x.slice(0,-3))];book.splice(5,0,'introduction')
const chapters=book.map(id=>{
 let [title,...lines]=read(id+'.md').split('## 参考文献')[0].split(/\r?\n/),code=false,math=false,parts=[]
 for(let line of lines){let s=line.trim();if(/^~~~|^\x60{3}/.test(s)){code=!code;continue}if(code)continue
 if(s==='$$'){math=!math;continue}if(math||/^!\[|^\|[ :|-]+$/.test(s))continue
 let h=s.startsWith('#');s=s.replace(/^#+\s*|^>\s*|^[-*+]\s+/g,'').replace(/<sup>.*?<\/sup>|<\/?[a-zA-Z][^>]*>/g,'').replace(/\[([^\]]+)\]\([^)]+\)/g,'$1').replace(/https?:\/\/[^\s，。]+/g,'').replace(/\*\*|\x60|^\||\|$/g,'').replace(/\s*\|\s*/g,'，').replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/&amp;/g,'&').trim()
 while(s.length>155){let cut=Math.max(...[...'。！？；'].map(c=>s.lastIndexOf(c,154)))+1;if(cut<40)cut=s.lastIndexOf('，',154)+1;if(cut<40)cut=150;parts.push({s:s.slice(0,cut),h});s=s.slice(cut)}if(s)parts.push({s,h})}
 return {title:title.slice(2),id:id==='introduction'?'part02':id,parts}
})
console.log(chapters.map(c=>[c.title,c.parts.length]))
let worker,queue=[],cache=new Map()
function speak(key,s){if(cache.has(key))return cache.get(key)
 if(!worker){let p=worker=spawn('powershell.exe',['-NoProfile','-NonInteractive','-EncodedCommand',Buffer.from(read('voice.ps1'),'utf16le').toString('base64')],{windowsHide:true});p.stderr.pipe(process.stderr);p.stdin.on('error',()=>{});p.on('exit',()=>{worker=null;queue.splice(0).forEach(f=>f(''))});createInterface({input:p.stdout}).on('line',line=>queue.shift()?.(line))}
 let result=new Promise(resolve=>{queue.push(line=>{if(line.length<100)cache.delete(key);resolve(Buffer.from(line,'base64'))});worker.stdin.write(Buffer.from(s).toString('base64')+'\n')});cache.set(key,result);if(cache.size>12)cache.delete(cache.keys().next().value);return result}
http.createServer(async(req,res)=>{let send=(type,data)=>{res.setHeader('Content-Type',type);res.end(data)};let url=req.url
 if(url==='/')return send('text/html;charset=utf-8',read('index.html'))
 if(url==='/book')return send('application/json',JSON.stringify(chapters))
 let m=url.match(/^\/audio\/(\d+)\/(\d+)$/),s=m&&chapters[m[1]]?.parts[m[2]]?.s
 if(s){let b=await speak(url,s);if(b.length>44){res.setHeader('Cache-Control','private,max-age=3600');return send('audio/wav',b)}res.writeHead(503);return res.end()}
 res.writeHead(404);res.end()}).listen(17628,'127.0.0.1')
