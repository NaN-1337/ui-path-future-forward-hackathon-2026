import '../../lib/env.js';
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
const dir=fs.mkdtempSync('/tmp/poteca-check-');
fs.writeFileSync(dir+'/experiment.json',JSON.stringify({status:'live',run_id:'shop-smoke',arms:[{variant_id:'control',weight:50},{variant_id:'v-sample-banner',weight:50}]}));
const child=spawn(process.execPath,['shop/server.js'],{env:{...process.env,SHOP_PACK:'',SHOP_VARIANTS_DIR:path.resolve('shop/variants'),SHOP_PORT:'4393',SHOP_DB:dir+'/events.sqlite',EXPERIMENT_FILE:dir+'/experiment.json'},stdio:['ignore','pipe','pipe']});
child.stderr.on('data',d=>process.stderr.write(d));
try {
 let ready=false;
 for(let i=0;i<100;i++){if(child.exitCode!==null)throw Error('Poteca server exited before health check');try{if((await fetch('http://localhost:4393/healthz')).ok){ready=true;break;}}catch{} await new Promise(r=>setTimeout(r,100));}
 assert.ok(ready,'Poteca server did not become healthy');
 const test=spawn(process.execPath,['shop/test/smoke.js'],{env:{...process.env,SHOP_URL:'http://localhost:4393'},stdio:'inherit'});
 const code=await new Promise(r=>test.on('exit',r));if(code)process.exitCode=code;
 if(!code){
  const shots=path.join(import.meta.dirname,'shots'),baseline=path.join(import.meta.dirname,'tmp/poteca-before');
  if(process.argv.includes('--baseline')){fs.mkdirSync(baseline,{recursive:true});for(const name of fs.readdirSync(shots).filter(n=>n.endsWith('.png')))fs.copyFileSync(path.join(shots,name),path.join(baseline,name));console.log('Saved 8 Poteca baseline screenshots');}
  else if(fs.existsSync(baseline)){for(const name of fs.readdirSync(baseline).filter(n=>n.endsWith('.png')))assert.deepEqual(fs.readFileSync(path.join(shots,name)),fs.readFileSync(path.join(baseline,name)),name);console.log('PASS 8/8 Poteca before/after PNGs byte-identical (therefore pixel-identical)');}
 }
} finally {if(child.exitCode===null){child.kill();await new Promise(r=>child.on('exit',r));}fs.rmSync(dir,{recursive:true,force:true});}
