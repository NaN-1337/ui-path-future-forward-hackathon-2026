import '../../lib/env.js';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
const base=process.env.SHOP_URL||'http://localhost:4310';
const experimentFile=process.env.TEST_EXPERIMENT_FILE;
if(!experimentFile||!path.resolve(experimentFile).startsWith(path.join(import.meta.dirname,'tmp')+path.sep)) throw Error('Set TEST_EXPERIMENT_FILE under shop/test/tmp/; this test changes its disposable experiment.');
const original=fs.readFileSync(experimentFile);
const experiment={run_id:'shop-guardrails-'+Date.now(),status:'live',arms:[{variant_id:'control',weight:0},{variant_id:'v-sample-banner',weight:1}],updated_at:new Date().toISOString()};
const write=()=>fs.writeFileSync(experimentFile,JSON.stringify(experiment));
try {
  write();
  const visitors=[];
  for(let i=0;i<5;i++) {
    const response=await fetch(base+'/');
    assert.match(await response.text(),/data-variant="v-sample-banner"/);
    visitors.push(response.headers.getSetCookie().map(c=>c.split(';')[0]).join('; '));
  }
  // Actual browser error handler, including a thrown JS error from an injected variant.
  const {chromium}=await import('playwright');
  const browser=await chromium.launch({headless:true});
  try {
    for(let i=0;i<3;i++) {
      const context=await browser.newContext();
      await context.addCookies(visitors[i].split('; ').map(c=>{const at=c.indexOf('=');return {name:c.slice(0,at),value:c.slice(at+1),url:base};}));
      const page=await context.newPage(); await page.goto(base+'/');
      const reported=page.waitForResponse(r=>r.url().includes('/api/error')&&r.status()===200);
      await page.evaluate(()=>{setTimeout(()=>{throw Error('Intentional guardrail check');},0);});
      await reported; await context.close();
    }
  } finally { await browser.close(); }
  const paused=JSON.parse(fs.readFileSync(experimentFile));
  assert.equal(paused.arms.find(a=>a.variant_id==='v-sample-banner').paused,true);
  assert.match(await(await fetch(base+'/',{headers:{cookie:visitors[0]}})).text(),/data-variant="control"/);
  assert.match(await(await fetch(base+'/dashboard')).text(),/Pauzat · erori/);
  assert.match(await(await fetch(base+'/?variant=v-sample-banner')).text(),/data-variant="control"/);
  console.log('PASS browser JS errors pause variant at 3/5 unique visitors; existing visitor and forced paused variant fall back to control; dashboard shows paused');
  experiment.status='off'; write();
  const off=await fetch(base+'/'); assert.equal(off.headers.getSetCookie().length,0);
  assert.match(await off.text(),/data-variant="control"/);
  console.log('PASS experiment status read per request; off creates no assignment cookies');
  fs.writeFileSync(experimentFile,'{invalid');
  assert.match(await(await fetch(base+'/')).text(),/data-variant="control"/);
  console.log('PASS malformed experiment fails closed to control');
} finally { fs.writeFileSync(experimentFile,original); }
