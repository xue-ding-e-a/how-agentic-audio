const {once}=require('node:events');
const voices=require('../voices.json');
const allowed='https://xue-ding-e-a.github.io';
module.exports=async(req,res)=>{
 res.setHeader('Cache-Control','private, no-store');res.setHeader('Vary','Origin');res.setHeader('X-Content-Type-Options','nosniff');
 const end=n=>{res.statusCode=n;res.end()};if(req.headers.origin!==allowed)return end(403);
 res.setHeader('Access-Control-Allow-Origin',allowed);res.setHeader('Access-Control-Allow-Headers','Content-Type, Authorization');res.setHeader('Access-Control-Allow-Methods','POST, OPTIONS');res.setHeader('Access-Control-Max-Age','600');
 if(req.method==='OPTIONS')return end(204);if(req.method!=='POST')return end(405);
 const auth=req.headers.authorization;if(!/^Bearer [A-Za-z0-9._-]{16,512}$/.test(auth||''))return end(401);
 const {model,text}=req.body||{};if(![0,1].includes(model)||typeof text!=='string'||!text.trim()||text.length>500)return end(400);
 const voice_id=req.body.voice??voices[model][0][0];
 if(!voices[model].some(([v])=>v===voice_id))return end(400);
 const id=model?'elevenlabs-tts-v3':'minimax-speech-2.8-turbo';
 const params=model?{text,voice_id,model_id:'eleven_v3',language_code:'zh',stream:true}:{text,model:'speech-2.8-turbo',voice_setting:{voice_id,speed:1,vol:1,pitch:0},audio_setting:{format:'mp3',sample_rate:32000,bitrate:128000,channel:1},stream:true,output_format:'hex'};
 const controller=new AbortController();res.on('close',()=>controller.abort());const timer=setTimeout(()=>controller.abort(),115000);
 try{const up=await fetch('https://apiproxy.paigod.work/v3/'+id,{method:'POST',redirect:'error',headers:{Authorization:auth,'Content-Type':'application/json'},body:JSON.stringify(params),signal:controller.signal});if(!up.ok)return end([401,402,403,429].includes(up.status)?up.status:502);
 const type=up.headers.get('content-type')||'';let size=0;res.setHeader('Content-Type','audio/mpeg');
 async function send(b){if(!b.length)return;size+=b.length;if(!res.write(b))await once(res,'drain',{signal:controller.signal})}
  if(type.startsWith('audio/')){
    const length=Number(up.headers.get('content-length'));
    if(!up.headers.has('content-encoding')&&Number.isSafeInteger(length)&&length>0)res.setHeader('Content-Length',length);
    for await(const chunk of up.body)await send(chunk)
  }else if(type.includes('event-stream')){
 let pending='',finished=false;let decoder=new TextDecoder();for await(const chunk of up.body){pending+=decoder.decode(chunk,{stream:true});let lines=pending.split('\n');pending=lines.pop();for(const line of lines){if(!line.startsWith('data:'))continue;const v=line.slice(5).trim();if(!v||v==='[DONE]')continue;const obj=JSON.parse(v);if(obj.base_resp?.status_code)throw Error('provider');let d=obj.data;if(d?.status===2){finished=true;if(!size&&d.audio)await send(Buffer.from(d.audio,'hex'));continue}if(d?.audio)await send(Buffer.from(d.audio,'hex'))}}if(!finished)throw Error('incomplete')}
 if(!size)return end(502);res.end()
 }catch{if(res.headersSent)res.destroy();else end(502)}finally{clearTimeout(timer)}
}
