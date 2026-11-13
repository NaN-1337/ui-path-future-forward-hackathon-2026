import '../../lib/env.js';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {spawn} from 'node:child_process';
import {chromium} from 'playwright';
import {fill} from '../variants.js';
import {render} from '../pack-views.js';
const root=path.resolve(import.meta.dirname,'../..');
const fixture=path.join(import.meta.dirname,'fixtures/pack-demo');
const shots=path.join(import.meta.dirname,'shots/packs');fs.mkdirSync(shots,{recursive:true});
const temp=fs.mkdtempSync(path.join(os.tmpdir(),'shop-packs-'));
const variants=path.join(temp,'variants');fs.mkdirSync(path.join(variants,'v-pack'),{recursive:true});
fs.writeFileSync(path.join(variants,'v-pack/variant.json'),JSON.stringify({id:'v-pack',pattern_id:'test',slots:{'product.price_after':'proof.html','global.body_end':'popup.html'},css:'style.css',js:'script.js'}));
fs.writeFileSync(path.join(variants,'v-pack/proof.html'),'<p data-pattern="test">Variant after builtin: {{product.name}} {{shop.loyalty.name}}</p>');
fs.writeFileSync(path.join(variants,'v-pack/popup.html'),'<p data-pattern="variant-popup">Variant unaffected</p>');
fs.writeFileSync(path.join(variants,'v-pack/style.css'),'html[data-variant="v-pack"] [data-pattern="test"]{color:rgb(15, 70, 120)}');
fs.writeFileSync(path.join(variants,'v-pack/script.js'),'window.packVariantLoaded=true;');
const copy=path.join(temp,'fixture');fs.cpSync(fixture,copy,{recursive:true});
for(const type of ['popup','takeover']) {
 const dir=path.join(copy,'builtins',type);fs.mkdirSync(dir,{recursive:true});
 fs.writeFileSync(path.join(dir,'variant.json'),JSON.stringify({id:type,pattern_id:'p-'+type,pattern_type:type,slots:{'global.body_end':'popup.html'}}));
 fs.writeFileSync(path.join(dir,'popup.html'),`<aside><p>Demo ${type}</p><button onclick="this.closest('[data-builtin]').remove()">Închide ${type}</button></aside>`);
}
assert.equal(fill('{{shop.loyalty.name}} {{shop.store_rating.rating}} {{product.rating}} {{product.sale_price}}', {loyalty:{name:'Club'},store_rating:{rating:4.8}}, {slug:'missing',price:100}),'Club 4.8  ');
assert.equal(fill('{{shop.name}}',{name:'<unsafe>'}), '&lt;unsafe&gt;');
const demoCatalog=JSON.parse(fs.readFileSync(path.join(fixture,'catalog.json'))),demoShop=JSON.parse(fs.readFileSync(path.join(fixture,'shop.json')));
const basePage={page:'product',product:demoCatalog.products[0],catalog:demoCatalog,identity:demoShop,builtins:[],variantId:'control',cart:[]};
assert.equal(render({...basePage,facts:{}}),render({...basePage,facts:{reviews:{lamp:{rating:4.7,count:32}},stock:{lamp:7},discounts:[{percent:15,products:'all'}]}}),'Base templates must not reveal conversion facts without a builtin');
const browser=await chromium.launch({headless:true});
let port=4500;
async function runPack(pack,layout,demo=false) {
 const currentPort=port++,base=`http://localhost:${currentPort}`;
 const runtime=path.join(temp,'runtime-'+currentPort);fs.mkdirSync(runtime);
 const experiment=path.join(runtime,'experiment.json');
 fs.writeFileSync(experiment,JSON.stringify({status:'live',run_id:'pack-test',arms:[{variant_id:'control',weight:1},{variant_id:'v-pack',weight:1}]}));
 const env={...process.env,SHOP_PACK:pack,SHOP_PORT:String(currentPort),SHOP_DB:path.join(runtime,'events.sqlite'),EXPERIMENT_FILE:experiment,SHOP_VARIANTS_DIR:variants};
 if(layout)env.SHOP_LAYOUT=layout;else delete env.SHOP_LAYOUT;
 let output='';const server=spawn(process.execPath,['shop/server.js'],{cwd:root,env,stdio:['ignore','pipe','pipe']});
 server.stdout.on('data',d=>output+=d);server.stderr.on('data',d=>output+=d);
 const contexts=[];
 try {
  let ready=false;
  for(let i=0;i<100;i++){if(server.exitCode!==null)throw Error(output);try{if((await fetch(base+'/healthz')).ok){ready=true;break;}}catch{}await new Promise(r=>setTimeout(r,100));}
  assert.ok(ready,output);
  const catalog=JSON.parse(fs.readFileSync(path.join(pack,'catalog.json'))),shop=JSON.parse(fs.readFileSync(path.join(pack,'shop.json')));
  const p=catalog.products[0],c=catalog.categories[0];
  const context=await browser.newContext();contexts.push(context);const page=await context.newPage();
  const errors=[],external=[],badResources=[];
  page.on('pageerror',err=>errors.push(err.message));
  await context.route('**/*',route=>{const url=route.request().url();if(!url.startsWith(base+'/')&&!url.startsWith('data:')){external.push(url);return route.abort();}return route.continue();});
  page.on('response',r=>{if(r.status()>=400)badResources.push(`${r.status()} ${r.url()}`);});
  for(const arm of ['control','v-pack']) {
   await page.goto(`${base}/p/${p.slug}?variant=${arm}`);
   assert.equal(await page.locator('html').getAttribute('data-variant'),arm);
   if(demo)assert.ok(await page.locator('[data-builtin]').count()>0);
   const builtinDir=path.join(pack,'builtins');
   if(fs.existsSync(builtinDir))for(const name of fs.readdirSync(builtinDir)){
    const metaFile=path.join(builtinDir,name,'variant.json');if(!fs.existsSync(metaFile))continue;
    const meta=JSON.parse(fs.readFileSync(metaFile));
    if(meta.disabled)continue;
    for(const slot of Object.keys(meta.slots).filter(slot=>['global.top','global.header_after','global.body_end','product.price_after','product.atc_after'].includes(slot))) {
     assert.ok(await page.locator(`[data-slot="${slot}"] [data-builtin="${meta.pattern_type||meta.pattern_id}"]`).count()>0,`${shop.id} missing builtin ${name} in ${slot}`);
    }
   }
   assert.doesNotMatch(await page.locator('body').innerHTML(),/\{\{\s*(shop|product)\./);
   if(demo) {
    assert.match(await page.locator('[data-builtin="banner"]').textContent(),/Circuit Club · 4.8/);
    assert.match(await page.locator('[data-builtin="proof"]').textContent(),/4.7 \/ 5 · 32 opinii · Stoc 7 · Reducere 15% · Preț 85/);
    assert.equal(await page.evaluate(()=>document.documentElement.dataset.builtinBanner),'loaded');
    assert.equal(await page.locator('.demo-banner').evaluate(el=>getComputedStyle(el).backgroundColor),'rgb(20, 35, 50)');
    if(arm==='v-pack')assert.ok(await page.locator('[data-slot="product.price_after"]').evaluate(el=>el.firstElementChild.hasAttribute('data-builtin')&&el.lastElementChild.dataset.pattern==='test'));
   }
   if(arm==='v-pack') {assert.equal(await page.evaluate(()=>window.packVariantLoaded),true);assert.equal(await page.locator('[data-pattern="test"]').evaluate(el=>getComputedStyle(el).color),'rgb(15, 70, 120)');}
  }
  if(demo) {
   assert.equal(await page.locator('[data-builtin="popup"], [data-builtin="takeover"]').count(),2);
   await context.addCookies([{name:'ab_popups',value:'off',url:base}]);
   const html=await(await context.request.get(base+`/p/${p.slug}?variant=v-pack`)).text();
   assert.ok(!html.includes('data-builtin="popup"')&&!html.includes('data-builtin="takeover"'));
   assert.ok(html.includes('data-pattern="variant-popup"'));
  } else await context.addCookies([{name:'ab_popups',value:'off',url:base}]);
  await page.goto(base+`/p/${p.slug}?variant=control`);
  await page.locator('#add-to-cart').click();await page.getByText('Adăugat în coș.',{exact:true}).waitFor();
  assert.equal(await page.locator('#cart-count').textContent(),'1');
  await page.goto(base+'/cart?variant=control');assert.ok(await page.getByRole('heading',{name:p.name,exact:true}).isVisible());
  await page.goto(base+'/checkout?variant=control');await page.locator('#checkout-form button').click();await page.getByText('Comanda demonstrativă a fost înregistrată. Mulțumim!').waitFor();
  // Live assignment and events use the same pack-aware server paths.
  await page.goto(base+'/');const jar=await context.cookies();assert.ok(jar.some(c=>c.name==='ab_variant'));
  await page.goto(base+`/p/${p.slug}`);await page.locator('#add-to-cart').click();await page.getByText('Adăugat în coș.',{exact:true}).waitFor();
  const results=await(await context.request.get(base+'/api/results?run_id=pack-test')).json();assert.ok(results.arms.some(a=>a.add_to_cart>0));
  await page.goto(base+'/dashboard');assert.ok(await page.locator('img[alt="Cod QR pentru magazin"]').isVisible());assert.match(await page.title(),new RegExp(shop.name));
  for(const [device,viewport] of Object.entries({desktop:{width:1366,height:900},mobile:{width:390,height:844}})) {
   await page.setViewportSize(viewport);
   for(const [name,url] of Object.entries({home:'/',category:'/c/'+c.slug,product:'/p/'+p.slug,cart:'/cart'})) {
    await page.goto(base+url+'?variant=control');await page.waitForLoadState('networkidle');await page.evaluate(()=>document.fonts.ready);
    for(const slot of ['global.top','global.header_after','global.body_end',...({home:['home.hero_after','home.grid_before'],category:['category.grid_before'],product:['product.price_after','product.atc_after'],cart:['cart.summary_after']}[name])])assert.equal(await page.locator(`[data-slot="${slot}"]`).count(),1);
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),`${shop.id} ${layout} ${device} ${name} overflow`);
    if(name==='cart') {
     const styles=await page.locator('.cart-item button').first().evaluate(el=>({background:getComputedStyle(el).backgroundColor,accent:getComputedStyle(document.documentElement).getPropertyValue('--accent'),height:el.getBoundingClientRect().height}));
     assert.ok(styles.height>=44,`${shop.id} cart controls have usable targets`);
     assert.notEqual(styles.background,'rgba(0, 0, 0, 0)');assert.ok(styles.accent.trim());
    }
    const broken=await page.locator('img').evaluateAll(async imgs=>{
     imgs.forEach(i=>{i.loading='eager';});
     await Promise.all(imgs.map(i=>i.decode().catch(()=>{})));
     return imgs.filter(i=>!i.complete||!i.naturalWidth).map(i=>i.getAttribute('src'));
    });
    assert.deepEqual(broken,[],`${shop.id} ${device} ${name} broken images: ${broken.join(', ')}`);
    await page.screenshot({path:path.join(shots,`${shop.id}-${layout||shop.theme.layout}-${device}-${name}.png`),fullPage:true});
   }
  }
  assert.deepEqual(errors,[]);assert.deepEqual(external,[]);assert.deepEqual(badResources,[]);
  console.log(`PASS ${shop.id} layout=${layout||shop.theme.layout} port=${currentPort}: control + variant, builtins, facts, cart/checkout, live events, dashboard, 8 screenshots, no overflow/external requests`);
 } finally {for(const c of contexts)await c.close();if(server.exitCode===null){server.kill();await new Promise(r=>server.on('exit',r));}}
}
async function checkDefaults() {
 const currentPort=port++,base=`http://localhost:${currentPort}`;
 fs.cpSync(variants,path.join(copy,'variants'),{recursive:true});
 const env={...process.env,SHOP_PACK:copy,SHOP_PORT:String(currentPort)};
 for(const key of ['SHOP_DB','EXPERIMENT_FILE','SHOP_VARIANTS_DIR','SHOP_LAYOUT'])delete env[key];
 const child=spawn(process.execPath,['shop/server.js'],{cwd:root,env,stdio:['ignore','pipe','pipe']});
 let output='';child.stderr.on('data',d=>output+=d);
 try {
  let ready=false;
  for(let i=0;i<100;i++){if(child.exitCode!==null)throw Error(output);try{if((await fetch(base+'/healthz')).ok){ready=true;break;}}catch{}await new Promise(r=>setTimeout(r,100));}
  assert.ok(ready,output);
  const expFile=path.join(copy,'runtime/experiment.json');
  assert.equal(JSON.parse(fs.readFileSync(expFile)).status,'off');
  assert.ok(fs.existsSync(path.join(copy,'runtime/events.sqlite')));
  assert.ok((await(await fetch(base+'/healthz')).json()).variants.includes('v-pack'));
  const exp={status:'live',run_id:'kill-check',arms:[{variant_id:'control',weight:0},{variant_id:'v-pack',weight:1}]};
  fs.writeFileSync(expFile,JSON.stringify(exp));
  const visitors=[];
  for(let i=0;i<5;i++){
   const res=await fetch(base+'/');assert.match(await res.text(),/data-variant="v-pack"/);
   visitors.push(res.headers.getSetCookie().map(c=>c.split(';')[0]).join('; '));
  }
  for(const cookie of visitors.slice(0,3))await fetch(base+'/api/error',{method:'POST',headers:{cookie,'Content-Type':'application/json'},body:JSON.stringify({message:'Intentional pack kill-switch test'})});
  assert.equal(JSON.parse(fs.readFileSync(expFile)).arms[1].paused,true);
  assert.match(await(await fetch(base+'/?variant=v-pack')).text(),/data-variant="control"/);
  assert.match(await(await fetch(base+'/',{headers:{cookie:visitors[0]}})).text(),/data-variant="control"/);
  fs.writeFileSync(expFile,'{invalid');
  assert.match(await(await fetch(base+'/')).text(),/data-variant="control"/);
  console.log(`PASS pack defaults port=${currentPort}: runtime/db/experiment creation, default variants discovery, live cookies, 3/5-error kill switch, paused/invalid experiment fallback`);
 } finally {if(child.exitCode===null){child.kill();await new Promise(r=>child.on('exit',r));}}
}
try {
 await checkDefaults();
 // Relative and absolute pack paths, including the runner's absolute path convention.
 for(const layout of ['dense','classic','editorial','boutique'])await runPack(layout==='dense'?path.relative(root,copy):copy,layout,true);
 const failures=[];
 if(fs.existsSync(path.join(root,'shops')))for(const name of fs.readdirSync(path.join(root,'shops')).sort()) {
  const pack=path.join(root,'shops',name);if(fs.existsSync(path.join(pack,'shop.json')))try{await runPack(pack);}catch(err){console.error(`FAIL ${name}: ${err.message}`);failures.push(err);}
 }
 if(failures.length)throw new AggregateError(failures,'Pack verification failures');
 console.log('PASS nested/absent facts, escaped placeholders; absolute/relative SHOP_PACK; ab_popups=off server-side skip with variant unaffected');
} finally {await browser.close();fs.rmSync(temp,{recursive:true,force:true});}
