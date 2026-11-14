import '../lib/env.js';
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import QRCode from 'qrcode';
import { wilson } from '../lib/stats.js';
import { SHOP, registry, escape as e } from './variants.js';
import { render as renderPoteca } from './views.js';
import {render as renderPack} from './pack-views.js';
import {packRoot, identity, dataRoot, publicRoot, runtimeRoot} from './pack.js';
const render=packRoot?renderPack:renderPoteca;
const app = express();
const catalog = JSON.parse(fs.readFileSync(path.join(dataRoot,'catalog.json')));
const facts = JSON.parse(fs.readFileSync(path.join(dataRoot,'facts.json')));
const experimentFile = path.resolve(process.env.EXPERIMENT_FILE || path.join(runtimeRoot,'experiment.json'));
const dbFile = process.env.SHOP_DB || path.join(runtimeRoot,'events.sqlite');
if(dbFile!==':memory:') fs.mkdirSync(path.dirname(path.resolve(dbFile)),{recursive:true});
if(packRoot) {
  fs.mkdirSync(path.dirname(experimentFile),{recursive:true});
  if(!fs.existsSync(experimentFile))fs.writeFileSync(experimentFile,JSON.stringify({status:'off',run_id:null,arms:[],winner:null,updated_at:new Date().toISOString()}));
  fs.mkdirSync(path.resolve(process.env.SHOP_VARIANTS_DIR||path.join(packRoot,'variants')),{recursive:true});
}
const db = new DatabaseSync(dbFile);
db.exec(`PRAGMA journal_mode=WAL; CREATE TABLE IF NOT EXISTS events(id INTEGER PRIMARY KEY, ts TEXT, visitor_id TEXT, variant TEXT, type TEXT CHECK(type IN ('view','add_to_cart','checkout')), path TEXT, run_id TEXT); CREATE INDEX IF NOT EXISTS events_run ON events(run_id, variant, visitor_id); CREATE TABLE IF NOT EXISTS errors(id INTEGER PRIMARY KEY, ts TEXT, visitor_id TEXT, variant TEXT, path TEXT, run_id TEXT, message TEXT);`);
// Existing databases retain the event type CHECK and historical rows default to external.
for(const table of ['events','errors']) {
  if(!db.prepare(`PRAGMA table_info(${table})`).all().some(c=>c.name==='internal')) db.exec(`ALTER TABLE ${table} ADD COLUMN internal INTEGER DEFAULT 0`);
}
app.disable('x-powered-by');
app.use(express.json({limit:'20kb'}));
app.use(express.urlencoded({extended:false,limit:'20kb'}));
if(packRoot) {
  app.use('/static',express.static(publicRoot));
  app.use(express.static(publicRoot));
  app.get('/pack-engine.css',(req,res)=>res.sendFile(path.join(SHOP,'public/pack.css')));
  app.get('/app.js',(req,res)=>res.sendFile(path.join(SHOP,'public/app.js')));
  app.get('/style.css',(req,res)=>res.sendFile(path.join(SHOP,'public/pack.css')));
} else app.use(express.static(publicRoot));
app.get('/builtin-assets/:id/:file',(req,res)=>{
 const builtin=registry(true).get(req.params.id);
 const content=req.params.file==='style.css'?builtin?.cssText:req.params.file==='script.js'?builtin?.jsText:undefined;
 if(content===undefined)return res.sendStatus(404);
 res.type(req.params.file==='style.css'?'css':'js').send(content);
});
function experiment() {
  try {
    const exp=JSON.parse(fs.readFileSync(experimentFile,'utf8'));
    if(!['off','live','paused','ended'].includes(exp.status)||!Array.isArray(exp.arms)||!exp.arms.every(a=>typeof a.variant_id==='string'&&Number.isFinite(a.weight)&&a.weight>=0)) throw Error('Invalid experiment');
    return exp;
  } catch { return {status:'off',run_id:null,arms:[]}; }
}
function cookies(req) {
  const result={};
  for(const part of (req.headers.cookie||'').split(';')) {
    const i=part.indexOf('='); if(i<0) continue;
    try { result[part.slice(0,i).trim()]=decodeURIComponent(part.slice(i+1)); } catch {}
  }
  return result;
}
const cookieOptions={httpOnly:true,sameSite:'lax',maxAge:86400*30*1000,path:'/'};
function context(req,res,next) {
  req.jar=cookies(req); req.builtins=registry(true); req.registry=registry(false,req.builtins); req.exp=experiment();
  req.forced=Object.hasOwn(req.query,'variant');
  const enabled=id=>id==='control'||req.registry.has(id);
  const disabled=id=>req.exp.arms.some(a=>a.variant_id===id&&a.paused);
  req.track=req.exp.status==='live'&&(!req.forced||req.query.track==='1');
  req.visitorId=/^[a-f0-9-]{36}$/.test(req.jar.ab_vid||'')?req.jar.ab_vid:crypto.randomUUID();
  if(req.forced) {
    req.variantId=typeof req.query.variant==='string'&&enabled(req.query.variant)&&!disabled(req.query.variant)?req.query.variant:'control';
    // Forced previews never set assignment or visitor cookies, even with explicit tracking.
    if(req.track&&/^[a-f0-9-]{36}$/.test(req.body?.visitor_id||'')) req.visitorId=req.body.visitor_id;
  } else if(req.exp.status==='live') {
    const arms=req.exp.arms.filter(a=>a.weight>0&&!a.paused&&enabled(a.variant_id));
    const current=req.jar.ab_variant;
    if(req.jar.ab_run===String(req.exp.run_id)&&arms.some(a=>a.variant_id===current)) req.variantId=current;
    else if(req.jar.ab_run===String(req.exp.run_id)&&disabled(current)) req.variantId='control';
    else {
      let draw=Math.random()*arms.reduce((s,a)=>s+a.weight,0);
      req.variantId=arms.find(a=>(draw-=a.weight)<0)?.variant_id||'control';
    }
    res.cookie('ab_vid',req.visitorId,cookieOptions);
    res.cookie('ab_variant',req.variantId,cookieOptions);
    res.cookie('ab_run',String(req.exp.run_id),cookieOptions);
  } else req.variantId='control';
  req.variant=req.registry.get(req.variantId);
  try { req.cart=JSON.parse(req.jar.shop_cart||'[]'); } catch { req.cart=[]; }
  if(!Array.isArray(req.cart)) req.cart=[];
  req.cart=req.cart.filter(i=>catalog.products.some(p=>p.slug===i.slug&&p.sizes.includes(i.size))&&Number.isInteger(i.qty)&&i.qty>0&&i.qty<=99).slice(0,24);
  next();
}
function log(req,type,eventPath=req.path) {
  if(!req.track) return;
  db.prepare('INSERT INTO events(ts,visitor_id,variant,type,path,run_id,internal) VALUES(?,?,?,?,?,?,?)').run(new Date().toISOString(),req.visitorId,req.variantId,type,eventPath,req.exp.run_id,req.jar.ab_internal==='1'?1:0);
}
app.get('/healthz',(req,res)=>{
  const builtins=registry(true);
  res.json({ok:true,variants:['control',...registry(false,builtins).keys()],adopted:[...builtins.values()].filter(b=>b.adopted).map(b=>b.id)});
});
app.get('/variant-assets/:id/:file',(req,res)=>{
  const variant=registry().get(req.params.id);
  const content=req.params.file==='style.css'?variant?.cssText:req.params.file==='script.js'?variant?.jsText:undefined;
  if(content===undefined) return res.sendStatus(404);
  res.type(req.params.file==='style.css'?'css':'js').send(content);
});
function saveCart(req,res) { res.cookie('shop_cart',JSON.stringify(req.cart),cookieOptions); }
function addCart(req,res) {
  const product=catalog.products.find(p=>p.slug===req.body.slug);
  if(!product) return false;
  const size=req.body.size||product.sizes[0];
  if(!product.sizes.includes(size)) return false;
  const item=req.cart.find(i=>i.slug===product.slug&&i.size===size);
  if(item) item.qty=Math.min(99,item.qty+1); else if(req.cart.length<24) req.cart.push({slug:product.slug,size,qty:1});
  saveCart(req,res); return true;
}
app.post('/api/event',context,(req,res)=>{
  if(!['view','add_to_cart','checkout'].includes(req.body.type)) return res.status(400).json({error:'Invalid event type'});
  if(req.body.type==='add_to_cart'&&req.body.slug&&!addCart(req,res)) return res.status(400).json({error:'Invalid product or size'});
  if(req.body.type==='checkout'&&!req.cart.length) return res.status(400).json({error:'Cart is empty'});
  log(req,req.body.type,typeof req.body.path==='string'?req.body.path.slice(0,300):req.path);
  res.json({ok:true,tracked:req.track,variant:req.variantId,cart_count:req.cart.reduce((s,i)=>s+i.qty,0)});
});
function errorStats(exp,variant,includeInternal=true) {
  const since=new Date(Date.now()-300000).toISOString();
  const filter=includeInternal?'':' AND internal=0';
  const visitors=db.prepare(`SELECT COUNT(DISTINCT visitor_id) AS n FROM events WHERE run_id IS ? AND variant=? AND type='view' AND ts>=?${filter}`).get(exp.run_id,variant,since).n;
  const errors=db.prepare(`SELECT COUNT(DISTINCT visitor_id) AS n FROM errors WHERE run_id IS ? AND variant=? AND ts>=?${filter}`).get(exp.run_id,variant,since).n;
  return {visitors,errors,rate:visitors?errors/visitors:0};
}
app.post('/api/error',context,(req,res)=>{
  if(!req.track) return res.json({ok:true,tracked:false});
  db.prepare('INSERT INTO errors(ts,visitor_id,variant,path,run_id,message,internal) VALUES(?,?,?,?,?,?,?)').run(new Date().toISOString(),req.visitorId,req.variantId,String(req.body.path||'/').slice(0,300),req.exp.run_id,String(req.body.message||'Client error').slice(0,1000),req.jar.ab_internal==='1'?1:0);
  const stats=errorStats(req.exp,req.variantId), baseline=errorStats(req.exp,'control');
  if(req.variantId!=='control'&&stats.visitors>=5&&stats.errors>=3&&stats.rate>=0.3&&stats.rate>=baseline.rate+0.2) {
    const exp=experiment();
    if(exp.status==='live'&&exp.run_id===req.exp.run_id) {
      const arm=exp.arms.find(a=>a.variant_id===req.variantId);
      if(arm&&!arm.paused) {
        arm.paused=true; exp.updated_at=new Date().toISOString();
        const temp=experimentFile+`.${process.pid}.tmp`;
        try { fs.writeFileSync(temp,JSON.stringify(exp,null,2)+'\n'); fs.renameSync(temp,experimentFile); console.warn(`Kill switch paused ${req.variantId}: ${stats.errors}/${stats.visitors} visitors with errors`); }
        catch(err) { console.warn('Kill switch could not persist pause:',err.message); try{fs.unlinkSync(temp);}catch{} }
      }
    }
  }
  res.json({ok:true});
});
function results(runId,includeInternal=false) {
  const exp=experiment();
  const conditions=[...(runId!==undefined?['run_id IS ?']:[]),...(!includeInternal?['internal=0']:[])];
  const filter=conditions.length?' WHERE '+conditions.join(' AND '):'';
  const args=runId!==undefined?[runId]:[];
  const rows=db.prepare(`SELECT variant,COUNT(DISTINCT visitor_id) visitors,SUM(type='view') views,COUNT(DISTINCT CASE WHEN type='add_to_cart' THEN visitor_id END) add_to_cart,COUNT(DISTINCT CASE WHEN type='checkout' THEN visitor_id END) checkout FROM events${filter} GROUP BY variant`).all(...args);
  const ids=new Set(['control',...(runId===undefined||runId===exp.run_id?exp.arms.map(a=>a.variant_id):[]),...rows.map(r=>r.variant)]);
  return {arms:[...ids].map(id=>{
    const row=rows.find(r=>r.variant===id)||{visitors:0,views:0,add_to_cart:0,checkout:0};
    const ci=wilson(row.add_to_cart,row.visitors);
    return {variant_id:id,visitors:row.visitors,views:row.views,add_to_cart:row.add_to_cart,checkout:row.checkout,rate:ci.rate,ci_low:ci.low,ci_high:ci.high};
  }),metric:'add_to_cart',updated_at:new Date().toISOString()};
}
app.get('/api/results',(req,res)=>res.json(results(typeof req.query.run_id==='string'?req.query.run_id:undefined,req.query.include_internal==='1')));
app.get('/dashboard',async(req,res,next)=>{
  try {
    const exp=experiment(), data=results(typeof req.query.run_id==='string'?req.query.run_id:exp.run_id??undefined);
    const qr=await QRCode.toDataURL(process.env.PUBLIC_SHOP_URL||`http://localhost:${process.env.SHOP_PORT||3000}`);
    const control=data.arms.find(a=>a.variant_id==='control');
    const pct=n=>(n*100).toFixed(1)+'%';
    const estimates=data.arms.filter(a=>a.variant_id!=='control').map(a=>{
      const p=(a.rate+control.rate)/2,delta=Math.abs(a.rate-control.rate);
      return `${e(a.variant_id)}: ${delta>0&&a.visitors&&control.visitors?Math.ceil(2*(1.96+0.84)**2*p*(1-p)/delta**2).toLocaleString('ro-RO')+' vizitatori / braț':'mai multe date necesare (rate egale sau fără vizitatori)'}`;
    });
    const brand=identity?.name||'Poteca';
    res.send(`<!doctype html><html lang="ro"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta http-equiv="refresh" content="5"><title>Rezultate live | ${e(brand)}</title><link rel="stylesheet" href="/style.css"></head><body><main class="dashboard"><a href="/">${e(brand)}</a><h1>Experiment live</h1><p>Run: ${e(exp.run_id||'—')} · ${e(exp.status)} · Actualizare la 5 secunde</p><div class="dashboard-layout"><section><div class="table-scroll"><table><thead><tr><th>Braț</th><th>Vizitatori</th><th>Vizualizări</th><th>Adăugări în coș</th><th>Checkout</th><th>Rată / IC 95%</th><th>Stare</th></tr></thead><tbody>${data.arms.map(a=>`<tr><td>${e(a.variant_id)}</td><td>${a.visitors}</td><td>${a.views}</td><td>${a.add_to_cart}</td><td>${a.checkout}</td><td>${pct(a.rate)} (${pct(a.ci_low)}–${pct(a.ci_high)})<div class="ci-bar"><span style="left:${a.ci_low*100}%;width:${(a.ci_high-a.ci_low)*100}%"></span><b style="left:${a.rate*100}%"></b></div></td><td>${exp.arms.find(arm=>arm.variant_id===a.variant_id)?.paused?'Pauzat · erori':'Activ'}</td></tr>`).join('')}</tbody></table></div><p>Adăugări și checkout: vizitatori unici. Interval Wilson 95%.</p><h2>Estimare de trafic</h2><p>${estimates.join('<br>')||'Așteptăm un braț variantă.'}</p><p>Estimare orientativă la ratele observate: test bilateral, α=0,05, putere 80%. Nu este o declarație de semnificație.</p><h2>Protecție la erori</h2><p>Fereastră: 5 minute. Pauză automată de la 5 vizitatori, minimum 3 cu erori, rată ≥30% și cu 20 puncte procentuale peste control.</p>${exp.arms.map(a=>{const s=errorStats(exp,a.variant_id,false);return `<p>${e(a.variant_id)}: ${s.errors}/${s.visitors} vizitatori cu erori${a.paused?' · Pauzat':''}</p>`;}).join('')}</section><aside><img width="220" height="220" src="${qr}" alt="Cod QR pentru magazin"><p>Scanează și vizitează magazinul</p><a href="${e(process.env.PUBLIC_SHOP_URL||'/')}">Deschide magazinul</a></aside></div></main></body></html>`);
  } catch(err) { next(err); }
});
app.post('/cart',context,(req,res)=>{
  if(!addCart(req,res)) return res.status(400).send('Produs sau mărime invalidă');
  log(req,'add_to_cart');
  res.redirect('/cart'+(req.forced?`?variant=${encodeURIComponent(req.variantId)}${req.track?'&track=1':''}`:''));
});
app.post('/cart/update',context,(req,res)=>{
  // Quantity change from the cart page. Not an add_to_cart event: the metric counts visitors who add, not units.
  const qty=Number.parseInt(req.body.qty,10), item=req.cart.find(i=>i.slug===req.body.slug&&i.size===req.body.size);
  if(item&&Number.isInteger(qty)&&qty>=0&&qty<=10) { if(qty===0) req.cart=req.cart.filter(i=>i!==item); else item.qty=qty; saveCart(req,res); }
  res.redirect('/cart'+(req.forced?`?variant=${encodeURIComponent(req.variantId)}${req.track?'&track=1':''}`:''));
});
app.post('/cart/remove',context,(req,res)=>{
  req.cart=req.cart.filter(i=>i.slug!==req.body.slug||i.size!==req.body.size); saveCart(req,res);
  res.redirect('/cart'+(req.forced?`?variant=${encodeURIComponent(req.variantId)}${req.track?'&track=1':''}`:''));
});
function page(name) {return (req,res)=>{
  const product=name==='product'?catalog.products.find(p=>p.slug===req.params.slug):null;
  const category=name==='category'?catalog.categories.find(c=>c.slug===req.params.slug):null;
  if((name==='product'&&!product)||(name==='category'&&!category)) return res.status(404).send('Pagina nu a fost găsită.');
  log(req,'view');
  res.set('Cache-Control','no-store').send(render({page:name,product,category,catalog,facts,identity,builtins:[...req.builtins.values()],variant:req.variant,variantId:req.variantId,cart:req.cart,forced:req.forced,track:req.track,visitorId:req.visitorId,popupsOff:req.jar.ab_popups==='off'}));
};}
app.get('/',context,page('home'));
app.get('/c/:slug',context,page('category'));
app.get('/p/:slug',context,page('product'));
app.get('/cart',context,page('cart'));
app.get('/checkout',context,page('checkout'));
app.use((err,req,res,next)=>{console.error('Shop request failed:',err.message);res.status(500).json({error:'Shop request failed'});});
const server=app.listen(Number(process.env.SHOP_PORT||3000),()=>console.log(`${identity?.name||'Poteca'} shop listening on ${process.env.SHOP_PORT||3000}`));
for(const signal of ['SIGTERM','SIGINT']) process.on(signal,()=>server.close(()=>{db.close();process.exit(0);}));
