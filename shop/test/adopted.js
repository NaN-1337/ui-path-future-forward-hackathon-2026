import '../../lib/env.js';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {spawn} from 'node:child_process';
import {chromium} from 'playwright';

const root=path.resolve(import.meta.dirname,'../..');
const temp=fs.mkdtempSync(path.join(os.tmpdir(),'shop-adopted-'));
const browser=await chromium.launch({headless:true});
const id='v-sample-banner';
const sample=path.join(root,'shop/variants',id);
async function check(pack,port) {
 const dir=path.join(temp,String(port));fs.mkdirSync(dir);
 const adopted=path.join(dir,'adopted'),variants=path.join(dir,'variants');
 fs.mkdirSync(adopted);fs.mkdirSync(variants);
 fs.cpSync(sample,path.join(variants,id),{recursive:true});
 const other=path.join(variants,'v-other');fs.cpSync(sample,other,{recursive:true});
 const otherMeta=JSON.parse(fs.readFileSync(path.join(other,'variant.json')));otherMeta.id='v-other';
 fs.writeFileSync(path.join(other,'variant.json'),JSON.stringify(otherMeta));
 fs.writeFileSync(path.join(other,'top.html'),'<div data-pattern="other">Other arm</div>');
 const experiment=path.join(dir,'experiment.json');
 fs.writeFileSync(experiment,JSON.stringify({status:'live',run_id:'adopted-test',arms:[{variant_id:id,weight:1},{variant_id:'control',weight:0}]}));
 const base=`http://localhost:${port}`;
 let output='';
 const child=spawn(process.execPath,['shop/server.js'],{cwd:root,env:{...process.env,SHOP_PACK:pack||'',SHOP_PORT:String(port),SHOP_DB:path.join(dir,'events.sqlite'),EXPERIMENT_FILE:experiment,SHOP_VARIANTS_DIR:variants,ADOPTED_DIR:adopted},stdio:['ignore','pipe','pipe']});
 child.stdout.on('data',d=>output+=d);child.stderr.on('data',d=>output+=d);
 async function health(){return (await fetch(base+'/healthz')).json();}
 async function html(url='/',cookie){return (await fetch(base+url,{headers:cookie?{cookie}:{}})).text();}
 async function fresh(url,fn){const context=await browser.newContext();try{const page=await context.newPage();await page.goto(base+url);await fn(page);}finally{await context.close();}}
 try {
  let ready=false;
  for(let i=0;i<100;i++) {if(child.exitCode!==null)throw Error(output);try{if((await fetch(base+'/healthz')).ok){ready=true;break;}}catch{}await new Promise(r=>setTimeout(r,100));}
  assert.ok(ready,output);
  assert.deepEqual((await health()).adopted,[]);
  assert.match(await html(),new RegExp(`data-variant="${id}"`));
  const dest=path.join(adopted,id);
  // Incomplete metadata and then a missing asset must both fail closed.
  fs.mkdirSync(dest);fs.writeFileSync(path.join(dest,'variant.json'),'{');
  assert.deepEqual((await health()).adopted,[]);
  fs.cpSync(sample,dest,{recursive:true});
  const meta=JSON.parse(fs.readFileSync(path.join(dest,'variant.json')));
  meta.pattern_type='banner';meta.adopted_from={run_id:'test',variant_id:id,at:'2026-11-13T12:00:00Z'};meta.js='script.js';
  fs.writeFileSync(path.join(dest,'variant.json'),JSON.stringify(meta));
  assert.deepEqual((await health()).adopted,[]);
  fs.writeFileSync(path.join(dest,'script.js'),'window.adoptedLoaded=true;');
  // Deliberately create the older adoption second: timestamp determines order.
  const early=path.join(adopted,'v-early');fs.cpSync(dest,early,{recursive:true});
  fs.writeFileSync(path.join(early,'variant.json'),JSON.stringify({...meta,id:'v-early',adopted_from:{...meta.adopted_from,at:'2026-11-12T12:00:00Z'}}));
  fs.writeFileSync(path.join(early,'top.html'),'<div class="early" data-pattern="early">Earlier adoption</div>');
  fs.writeFileSync(path.join(early,'style.css'),"html[data-variant='v-early'] .early{color:rgb(1, 2, 3)}");
  const adoptedHealth=await health();
  assert.deepEqual(adoptedHealth.adopted,['v-early',id]);
  assert.ok(!adoptedHealth.variants.includes(id));
  for(const url of ['/',`/?variant=${id}`,'/?variant=v-other']) await fresh(url,async page=>{
   const arm=url.includes('v-other')?'v-other':'control';
   assert.equal(await page.locator('html').getAttribute('data-variant'),arm);
   assert.equal(await page.locator('[data-builtin="banner"] .sample-banner').count(),1);
   assert.equal(await page.locator('.sample-banner').evaluate(el=>getComputedStyle(el).backgroundColor),'rgb(33, 79, 65)');
   assert.equal(await page.locator('.early').evaluate(el=>getComputedStyle(el).color),'rgb(1, 2, 3)');
   assert.equal(await page.evaluate(()=>window.adoptedLoaded),true);
   const order=await page.locator('[data-slot="global.top"]').evaluate(el=>[...el.children].map(c=>c.hasAttribute('data-builtin')?c.textContent.includes('Earlier adoption')?'early':c.querySelector('.sample-banner')?'adopted':'pack':'variant'));
   assert.ok(order.indexOf('early')<order.indexOf('adopted'));
   if(pack)assert.ok(order.indexOf('pack')<order.indexOf('early'));
   if(arm==='v-other')assert.equal(order.at(-1),'variant');
  });
  // A visitor previously assigned the adopted arm also receives baseline.
  assert.match(await html('/',`ab_variant=${id}; ab_run=adopted-test`),/data-variant="control"/);
  assert.match(output,/Ignoring variant v-sample-banner:/);
  // Revert on the next request; the old separate preview arm is available again.
  fs.rmSync(dest,{recursive:true});fs.rmSync(early,{recursive:true});
  assert.deepEqual((await health()).adopted,[]);
  assert.ok((await health()).variants.includes(id));
  const reverted=await html('/?variant=control');assert.ok(!reverted.includes('class="sample-banner"'));
  assert.match(await html(`/?variant=${id}`),new RegExp(`data-variant="${id}"`));
  console.log(`PASS ${pack?'pack':'Poteca'} port=${port}: hot adoption/revert, fresh/control/other arms, computed CSS + JS, timestamp order, adopted-arm exclusion + cookie fallback, health, half-copy warnings`);
 } finally {if(child.exitCode===null){child.kill();await new Promise(r=>child.on('exit',r));}}
}
try {
 await check(null,4495);
 const pack=path.join(temp,'pack');fs.cpSync(path.join(import.meta.dirname,'fixtures/pack-demo'),pack,{recursive:true});
 await check(pack,4496);
} finally {await browser.close();fs.rmSync(temp,{recursive:true,force:true});}
