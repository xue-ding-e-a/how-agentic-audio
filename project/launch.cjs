const fs=require('fs'),{spawn}=require('child_process');process.chdir(__dirname);
const url='http://127.0.0.1:17629/';async function ready(){try{let r=await fetch(url);return r.ok&&(await r.text()).includes('MiniMax Speech 2.8 Turbo')}catch{return false}}
(async()=>{if(!await ready()){require('./live.cjs').start();await new Promise(r=>setTimeout(r,600))}if(await ready()){let link=(process.argv.includes('--pages')&&fs.existsSync('pages-url.txt')?fs.readFileSync('pages-url.txt','utf8').trim():url);spawn('rundll32.exe',['url.dll,FileProtocolHandler',link],{windowsHide:true})}else console.log('Port 17629 is in use')})()

