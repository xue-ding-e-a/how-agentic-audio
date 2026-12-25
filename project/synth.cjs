const fs=require('fs'),os=require('os'),path=require('path');
const models=['minimax-speech-2.8-turbo','elevenlabs-tts-v3'];
const endpoint='https://apiproxy.paigod.work/v3/';
const voices=require('./mobile-cloud/voices.json');
function body(id,text,voice){
  const choices=voices[models.indexOf(id)];
  const voice_id=voice??choices?.[0][0];
  if(!choices?.some(([v])=>v===voice_id))throw Error('voice');
  // Preserve property order: existing default recordings are keyed by this JSON.
  return id===models[0]?{text,model:'speech-2.8-turbo',voice_setting:{voice_id,speed:1,vol:1,pitch:0},audio_setting:{format:'mp3',sample_rate:32000,bitrate:128000,channel:1},stream:false,output_format:'hex'}:{text,voice_id,model_id:'eleven_v3',language_code:'zh'};
}
async function generate(id,text){if(!models.includes(id))throw Error('model');let key=require('./api-key.cjs')();let r=await fetch(endpoint+id,{method:'POST',redirect:'error',headers:{Authorization:'Bearer '+key,'Content-Type':'application/json'},body:JSON.stringify(body(id,text)),signal:AbortSignal.timeout(120000)});
if(r.headers.get('content-type')?.startsWith('audio/')&&r.ok)return Buffer.from(await r.arrayBuffer());let d=await r.json();let a=d.data?.audio||d.audio||d.audio_url||d.data?.audio_url;if(!a||!r.ok){console.log(r.status,Object.keys(d),Object.keys(d.data||{}).slice(0,8),JSON.stringify(d.error||d.message||d.base_resp||d.detail||'').slice(0,350).replaceAll(key,'***'));throw Error('gateway '+r.status)}if(a.startsWith('https://')){let result=await fetch(a);if(!result.ok)throw Error('audio');return Buffer.from(await result.arrayBuffer())}return Buffer.from(a,/^[0-9a-f]+$/i.test(a)?'hex':'base64')}
module.exports={generate,models,body,voices,endpoint}
