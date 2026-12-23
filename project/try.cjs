const {generate,models}=require('./synth.cjs'),fs=require('fs');let id=models[+process.argv[2]],file=id+'.sample';if(!fs.existsSync(file))generate(id,fs.readFileSync('preface.md','utf8').split(String.fromCharCode(10))[2].trim()).then(b=>{console.log(b.length,b.slice(0,6));fs.writeFileSync(file,b)}).catch(e=>console.log(e.message))

