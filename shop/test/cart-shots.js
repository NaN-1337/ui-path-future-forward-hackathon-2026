import '../../lib/env.js';
import fs from 'node:fs';
import {spawn} from 'node:child_process';
import {chromium} from 'playwright';
const phase=process.argv[2]||'after';
const browser=await chromium.launch();
try {for(const [n,id] of ['volt','bunatati'].entries()) {
 const tmp=fs.mkdtempSync('/tmp/cart-shots-'),port=4600+n,base=`http://localhost:${port}`;
 const catalog=JSON.parse(fs.readFileSync(`shops/${id}/catalog.json`));
 const server=spawn(process.execPath,['shop/server.js'],{env:{...process.env,SHOP_PACK:`shops/${id}`,SHOP_PORT:String(port),SHOP_DB:tmp+'/events.sqlite',EXPERIMENT_FILE:tmp+'/experiment.json',SHOP_VARIANTS_DIR:tmp+'/variants'},stdio:'ignore'});
 try {
  for(let i=0;i<100;i++){try{if((await fetch(base+'/healthz')).ok)break;}catch{}await new Promise(r=>setTimeout(r,100));}
  const ctx=await browser.newContext({viewport:{width:1366,height:900}});
  await ctx.addCookies([{name:'ab_popups',value:'off',url:base}]);
  const p=await ctx.newPage();
  await ctx.request.post(base+'/cart',{form:{slug:catalog.products[0].slug,size:catalog.products[0].sizes[0]}});
  await p.goto(base+'/cart',{waitUntil:'networkidle'});await p.evaluate(()=>document.fonts.ready);
  const dir='shop/test/shots/cart-fixes';fs.mkdirSync(dir,{recursive:true});
  await p.screenshot({path:`${dir}/${id}-${phase}.png`,fullPage:true});
  console.log(`${id} ${phase}: ${await p.locator('.cart-layout').innerText()}`);
  await ctx.close();
 }finally{server.kill();await new Promise(r=>server.on('exit',r));fs.rmSync(tmp,{recursive:true,force:true});}
}}finally{await browser.close();}
