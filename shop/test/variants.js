import '../../lib/env.js';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {chromium} from 'playwright';
const base=process.env.SHOP_URL||'http://localhost:4310';
const root=process.env.TEST_VARIANTS_DIR;
if(!root||!path.resolve(root).startsWith(path.join(import.meta.dirname,'tmp')+path.sep)) throw Error('Set TEST_VARIANTS_DIR to disposable SHOP_VARIANTS_DIR under shop/test/tmp/.');
const dir=path.join(root,'v-dynamic-check'), bad=path.join(root,'v-broken-check');
const slots=['global.top','global.header_after','global.body_end','home.hero_after','home.grid_before','category.grid_before','category.card_badge','product.price_after','product.atc_after','cart.summary_after'];
const browser=await chromium.launch({headless:true});
try {
  assert.match(await(await fetch(base+'/?variant=v-dynamic-check')).text(),/data-variant="control"/);
  fs.mkdirSync(dir,{recursive:true});fs.mkdirSync(bad,{recursive:true});
  fs.writeFileSync(path.join(bad,'variant.json'),'{broken');
  const snippets={};
  for(const slot of slots) {
    snippets[slot]=slot+'.html';
    fs.writeFileSync(path.join(dir,snippets[slot]),`<p data-pattern="dynamic" data-check="${slot}">{{shop.name}} {{shop.free_shipping_threshold}} {{shop.currency}} {{shop.return_days}} {{product.name}} {{product.price}} {{product.slug}}</p>`);
  }
  fs.writeFileSync(path.join(dir,'variant.json'),JSON.stringify({id:'v-dynamic-check',pattern_id:'dynamic',slots:snippets,css:'style.css',js:'script.js'}));
  fs.writeFileSync(path.join(dir,'style.css'),'html[data-variant="v-dynamic-check"] [data-pattern="dynamic"]{color:rgb(13, 73, 29)}');
  fs.writeFileSync(path.join(dir,'script.js'),'window.dynamicVariantLoaded=true;');
  const context=await browser.newContext();const page=await context.newPage();
  for(const [url,expected] of Object.entries({'/':['home.hero_after','home.grid_before'],'/c/alergare':['category.grid_before','category.card_badge'],'/p/terra-trail':['product.price_after','product.atc_after'],'/cart':['cart.summary_after']})) {
    await page.goto(base+url+'?variant=v-dynamic-check');
    assert.equal(await page.locator('html').getAttribute('data-variant'),'v-dynamic-check');
    for(const slot of [...expected,'global.top','global.header_after','global.body_end']) assert.ok(await page.locator(`[data-check="${slot}"]`).count()>0);
    assert.equal(await page.evaluate(()=>window.dynamicVariantLoaded),true);
    assert.equal(await page.locator('[data-pattern="dynamic"]').first().evaluate(el=>getComputedStyle(el).color),'rgb(13, 73, 29)');
    assert.match(await page.locator('[data-pattern="dynamic"]').first().textContent(),/Poteca 350 RON 30/);
    if(url==='/p/terra-trail') assert.match(await page.locator('[data-check="product.price_after"]').textContent(),/Terra Trail 429 terra-trail/);
    if(url==='/c/alergare') assert.equal(await page.locator('[data-check="category.card_badge"]').count(),4);
  }
  await context.close();
  assert.match(await(await fetch(base+'/?variant=v-broken-check')).text(),/data-variant="control"/);
  fs.unlinkSync(path.join(dir,'style.css'));
  assert.match(await(await fetch(base+'/?variant=v-dynamic-check')).text(),/data-variant="control"/);
  console.log('PASS SHOP_VARIANTS_DIR, runtime folder discovery, every slot, category card context, facts/product placeholders, CSS/JS inclusion');
  console.log('PASS unknown, malformed and missing-asset variants fall back to control without crashing');
} finally { await browser.close(); fs.rmSync(dir,{recursive:true,force:true});fs.rmSync(bad,{recursive:true,force:true}); }
