import '../../lib/env.js';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';
const base=process.env.SHOP_URL||'http://localhost:4310';
const browser=await chromium.launch({headless:true});
const shots=path.join(import.meta.dirname,'shots'); fs.mkdirSync(shots,{recursive:true});
try {
  let context=await browser.newContext();
  let page=await context.newPage();
  const errors=[]; page.on('pageerror',err=>errors.push(err.message));
  await page.goto(base+'/p/terra-trail');
  const arm=await page.locator('html').getAttribute('data-variant');
  await page.locator('#add-to-cart').click();
  await page.getByText('Adăugat în coș.',{exact:true}).waitFor();
  assert.equal(await page.locator('#cart-count').textContent(),'1');
  const jar=await context.cookies();
  const vid=jar.find(c=>c.name==='ab_vid')?.value;
  assert.ok(vid); assert.equal(jar.find(c=>c.name==='ab_variant')?.value,arm);
  const result=await(await context.request.get(base+'/api/results?run_id=shop-smoke')).json();
  assert.ok(result.arms.find(a=>a.variant_id===arm)?.add_to_cart>=1);
  await page.goto(base+'/cart'); assert.ok(await page.getByRole('heading',{name:'Terra Trail'}).isVisible());
  await page.goto(base+'/checkout'); await page.getByRole('button',{name:'Înregistrează comanda demonstrativă'}).click();
  await page.getByText('Comanda demonstrativă a fost înregistrată. Mulțumim!').waitFor();
  console.log(`PASS product → cart → checkout; visitor ${vid} assigned ${arm}; results add_to_cart ≥ 1`);
  assert.deepEqual(errors,[]); await context.close();
  const counts={};
  for(let i=0;i<40;i++) {
    context=await browser.newContext(); page=await context.newPage(); await page.goto(base+'/');
    const assigned=await page.locator('html').getAttribute('data-variant'); counts[assigned]=(counts[assigned]||0)+1;
    await context.close();
  }
  assert.ok(counts.control>0&&counts['v-sample-banner']>0);
  console.log('PASS 40 fresh contexts split: '+JSON.stringify(counts));
  context=await browser.newContext(); page=await context.newPage();
  const before=await(await context.request.get(base+'/api/results?run_id=shop-smoke')).json();
  await page.goto(base+'/?variant=v-sample-banner');
  assert.equal(await page.locator('html').getAttribute('data-variant'),'v-sample-banner');
  await page.locator('[data-pattern="sample"]').waitFor({state:'visible'});
  assert.match(await page.locator('[data-pattern="sample"]').textContent(),/350 RON/);
  assert.equal((await context.cookies()).filter(c=>c.name.startsWith('ab_')).length,0);
  await page.goto(base+'/p/terra-trail?variant=control'); await page.locator('#add-to-cart').click();
  await page.getByText('Adăugat în coș.',{exact:true}).waitFor();
  const after=await(await context.request.get(base+'/api/results?run_id=shop-smoke')).json();
  assert.deepEqual(after.arms,before.arms);
  console.log('PASS forced previews: visible sample + filled facts; no assignment cookies or live events, including add-to-cart');
  await page.goto(base+'/dashboard'); await page.getByRole('heading',{name:'Experiment live',exact:true}).waitFor();
  assert.ok(await page.locator('img[alt="Cod QR pentru magazin"]').isVisible());
  console.log('PASS dashboard table and QR render'); await context.close();
  for(const [device,viewport] of Object.entries({desktop:{width:1366,height:900},mobile:{width:390,height:844}})) {
    context=await browser.newContext({viewport});page=await context.newPage();
    for(const [name,url] of Object.entries({home:'/',category:'/c/alergare',product:'/p/terra-trail',cart:'/cart'})) {
      await page.goto(base+url+'?variant=control'); await page.waitForLoadState('networkidle');
      if(name==='cart') { // retain the product added in the previous step
        assert.ok(await page.getByRole('heading',{name:'Terra Trail'}).isVisible());
      }
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),`${device} ${name} overflows`);
      await page.screenshot({path:path.join(shots,`${device}-${name}.png`),fullPage:true});
      if(name==='product') { await page.locator('#add-to-cart').click(); await page.getByText('Adăugat în coș.',{exact:true}).waitFor(); }
    }
    await context.close();
  }
  console.log('PASS 8 control screenshots (1366px desktop / 390px mobile), no horizontal overflow');
} finally { await browser.close(); }
