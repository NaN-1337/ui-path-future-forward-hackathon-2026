import '../../lib/env.js';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {spawn,spawnSync} from 'node:child_process';
import {DatabaseSync} from 'node:sqlite';
import {chromium} from 'playwright';
import {money,unitPrice,subtotal,optionLabel} from '../pricing.js';
import {fill} from '../variants.js';
import {render} from '../pack-views.js';
assert.equal(money(27.9),'27,90 RON');assert.equal(money(1196),'1.196 RON');assert.equal(money(27.999),'28 RON');
const facts={discounts:[{percent:20,products:['nova-x5'],label:'Promo <20>',ends_label:'30 noiembrie'}],reviews:{'nova-x5':{rating:4.7}},store_rating:{rating:4.8},free_shipping_threshold:1500,shipping_cost:19};
const product={slug:'nova-x5',price:1495,sizes:['S','XL'],category:'test',image:'x.jpg',name:'Nova X5'};
assert.equal(unitPrice(facts,product),1196);assert.equal(subtotal([{product,qty:2}],facts),2392);
assert.equal(fill('{{product.price}}|{{product.price_fmt}}|{{product.sale_price}}|{{product.sale_price_fmt}}|{{product.discount_label}}|{{product.discount_ends_label}}|{{product.rating_fmt}}|{{shop.store_rating.rating_fmt}}|{{shop.free_shipping_threshold_fmt}}',facts,product),'1495|1.495|1196|1.196|Promo &lt;20&gt;|30 noiembrie|4,7|4,8|1.500');
assert.equal(fill('{{product.price_fmt}}',{}, {...product,price:27.9}),'27,90');
assert.equal(fill('{{product.discount_label}}|{{product.discount_ends_label}}|{{product.rating_fmt}}|{{product.sale_price_fmt}}|{{shop.free_shipping_threshold_fmt}}',{},product),'||||');
for(const sizes of [['36','37'],['S','M','L','XL'],['92 (2 ani)','98 (3 ani)']])assert.equal(optionLabel({sizes}),'Mărime');
assert.equal(optionLabel({sizes:['Grafit','Alb']}),'Variantă');assert.equal(optionLabel({sizes:['S'],option_label:'Culoare'}),'Culoare');
const page={page:'checkout',product,catalog:{products:[product],categories:[{slug:'test'}]},facts,identity:{name:'Test'},builtins:[],variantId:'control',cart:[{slug:product.slug,size:'S',qty:1}]};
assert.match(render(page),/Subtotal 1.196 RON<\/p><p>Livrare: 19 RON/);
assert.match(render({...page,cart:[{slug:product.slug,size:'S',qty:2}]}),/Subtotal 2.392 RON<\/p><p>Livrare: 0 RON/);
assert.match(render({...page,page:'cart'}),/<del>1.495 RON<\/del> <strong>1.196 RON<\/strong>/);
console.log('PASS discount cart math, discounted shipping threshold, money 27,90 / 1.196, raw/formatted/escaped/absent placeholders, size and custom labels');
const temp=fs.mkdtempSync('/tmp/shop-commerce-'),base='http://localhost:4610';
const db=new DatabaseSync(temp+'/events.sqlite');
db.exec("CREATE TABLE events(id INTEGER PRIMARY KEY, ts TEXT, visitor_id TEXT, variant TEXT, type TEXT CHECK(type IN ('view','add_to_cart','checkout')), path TEXT, run_id TEXT)");
db.prepare('INSERT INTO events(visitor_id,variant,type,run_id) VALUES(?,?,?,?)').run('historical','control','view','old-run');db.close();
// Probe both explicit variable names and the single-file-family fallback.
for(const [files,expected] of [[['Probe-Regular.ttf'],'100 900'],[['Probe-Variable.ttf','Probe-Italic.ttf'],'100 900'],[['Probe[wght].ttf','Probe-Italic.ttf'],'100 900'],[['Probe-400.ttf','Probe-700.ttf'],'400']]) {
 fs.mkdirSync(temp+'/public/fonts',{recursive:true});
 for(const f of fs.readdirSync(temp+'/public/fonts'))fs.unlinkSync(temp+'/public/fonts/'+f);
 for(const f of files)fs.writeFileSync(temp+'/public/fonts/'+f,'');
 fs.writeFileSync(temp+'/shop.json',JSON.stringify({theme:{font_body:'Probe'}}));
 const probe=spawnSync(process.execPath,['--input-type=module','-e',"import {fontCss} from './shop/pack.js'; console.log(fontCss())"],{env:{...process.env,SHOP_PACK:temp},encoding:'utf8'});
 assert.equal(probe.status,0);assert.ok(probe.stdout.includes('font-weight:'+expected+';'));
}
console.log('PASS font weights: single family file, Variable name, [wght] axis, multiple static weights');
fs.writeFileSync(temp+'/experiment.json' ,JSON.stringify({status:'live',run_id:'internal-test',arms:[{variant_id:'control',weight:1}]}));
const server=spawn(process.execPath,['shop/server.js'],{env:{...process.env,SHOP_PACK:'shops/volt',SHOP_PORT:'4610',SHOP_DB:temp+'/events.sqlite',EXPERIMENT_FILE:temp+'/experiment.json',SHOP_VARIANTS_DIR:temp+'/variants'},stdio:['ignore','pipe','pipe']});
let log='';server.stdout.on('data',d=>log+=d);server.stderr.on('data',d=>log+=d);
let browser;
try {
 for(let i=0;i<100;i++){try{if((await fetch(base+'/healthz')).ok)break;}catch{}await new Promise(r=>setTimeout(r,100));}
 browser=await chromium.launch();
 const contexts=[];
 for(const internal of [false,true]){
  const ctx=await browser.newContext();contexts.push(ctx);
  await ctx.addCookies([{name:'ab_popups',value:'off',url:base},...(internal?[{name:'ab_internal',value:'1',url:base}]:[])]);
  const p=await ctx.newPage();await p.goto(base+'/p/nova-x5');
  assert.ok((await ctx.cookies()).some(c=>c.name==='ab_variant'&&c.value==='control'));
  assert.equal(await p.locator('label[for=size]').innerText(),'Variantă');
 }
 const result=async path=>(await(await fetch(base+path)).json()).arms.find(a=>a.variant_id==='control');
 assert.equal((await result('/api/results?run_id=internal-test')).visitors,1);
 assert.equal((await result('/api/results?run_id=internal-test&include_internal=1')).visitors,2);
 assert.equal((await result('/api/results')).visitors,2); // historical external + current external
 assert.equal((await result('/api/results?include_internal=1')).visitors,3);
 const dash=await(await fetch(base+'/dashboard')).text();assert.match(dash,/<td>control<\/td><td>1<\/td><td>1<\/td>/);
 // The real pack cart, quantity update, checkout and remove routes use the same discounted math.
 await contexts[1].request.post(base+'/api/error',{data:{message:'internal test'}});
 const externalDash=await(await fetch(base+'/dashboard')).text();assert.match(externalDash,/control: 0\/1 vizitatori cu erori/);
 const ctx=contexts[0];await ctx.request.post(base+'/cart',{form:{slug:'nova-x5',size:'Grafit'}});
 const p=await ctx.newPage();await p.goto(base+'/cart');assert.equal(await p.locator('.cart-item del').innerText(),'1.495 RON');assert.match(await p.locator('.cart-summary').innerText(),/1.196 RON/);
 await p.locator('input[name=qty]').fill('2');await p.getByRole('button',{name:'Actualizează'}).click();assert.match(await p.locator('.cart-summary').innerText(),/2.392 RON/);
 await p.goto(base+'/checkout');assert.match(await p.locator('main').innerText(),/Subtotal 2.392 RON/);
 await p.goto(base+'/cart');await p.getByRole('button',{name:'Elimină'}).click();assert.match(await p.locator('main').innerText(),/încă gol/);
 const inspect=new DatabaseSync(temp+'/events.sqlite');
 assert.equal(inspect.prepare("SELECT internal FROM events WHERE visitor_id='historical'").get().internal,0);
 assert.equal(inspect.prepare('SELECT COUNT(*) n FROM events WHERE internal=1').get().n,1);
 assert.throws(()=>inspect.exec("INSERT INTO events(type) VALUES('bad-type')"),/CHECK/);inspect.close();
 assert.match(log,/Volt shop listening on 4610/);
 for(const ctx of contexts)await ctx.close();
 console.log('PASS existing DB migration preserves rows and type CHECK; two assigned visitors: default=1, include_internal=2; dashboard excludes internal; Volt branding; cart update/remove/checkout');
}finally{if(browser)await browser.close();server.kill();await new Promise(r=>server.on('exit',r));fs.rmSync(temp,{recursive:true,force:true});}
