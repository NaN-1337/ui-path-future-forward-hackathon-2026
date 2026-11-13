import {money as formatMoney,unitPrice,subtotal,optionLabel} from './pricing.js';
import {escape as e,slotHtml} from './variants.js';
import {asset,fontCss} from './pack.js';
const layouts=new Set(['classic','editorial','dense','boutique']);
export function render({page,product,category,catalog,facts,identity:shop,builtins,variant,variantId,cart,forced,track,visitorId,popupsOff}) {
 const layout=process.env.SHOP_LAYOUT||shop.theme?.layout||'classic';
 const preset=layouts.has(layout)?layout:'classic';
 const theme=shop.theme||{};
 const vars=Object.entries({bg:'#fff',surface:'#f1f3f5',ink:'#17202a',muted:'#596570',accent:'#164abc',accent_ink:'#fff',line:'#d5dbe0',...theme.palette}).filter(([k,v])=>/^[a-z_]+$/.test(k)&&/^#[\da-f]{3,8}$/i.test(v)).map(([k,v])=>`--${k.replaceAll('_','-')}:${v}`).join(';');
 const font=(name,fallback)=>`${name?JSON.stringify(name.replace(/[<>;]/g,''))+',':''}${fallback}`;
 const fonts=`--font-heading:${font(theme.font_heading,preset==='editorial'?'Georgia,serif':'system-ui,sans-serif')};--font-body:${font(theme.font_body,'system-ui,sans-serif')};--radius:${Number.isFinite(Number(theme.radius))?Math.max(0,Number(theme.radius)):0}px`;
 const suffix=forced?`?variant=${encodeURIComponent(variantId)}${track?'&track=1':''}`:'';
 const link=url=>e(url+suffix);
 const money=n=>formatMoney(n,e(shop.currency||facts.currency||'RON'));
 const shopFacts={name:shop.name,currency:shop.currency,...facts};
 const enabled=builtins.map(b=>popupsOff&&['popup','takeover'].includes(b.pattern_type)?{...b,snippets:Object.fromEntries(Object.entries(b.snippets).filter(([k])=>k!=='global.body_end'))}:b).filter(b=>Object.keys(b.snippets).length);
 const slot=(name,p=product)=>slotHtml(variant,name,shopFacts,p,enabled);
 const image=p=>asset(p.image||p.images?.[0]);
 const card=p=>`<article class="product-card"><a href="${link('/p/'+p.slug)}"><div class="product-image"><img src="${e(image(p))}" alt="${e(p.name)}" width="480" height="440" loading="lazy">${slot('category.card_badge',p)}</div><small>${e(p.type)}</small><h3>${e(p.name)}</h3><p>${money(p.price)}</p></a></article>`;
 const grid=products=>`<div class="product-grid">${products.map(card).join('')}</div>`;
 const nav=catalog.categories.map(c=>`<a href="${link('/c/'+c.slug)}" ${category?.slug===c.slug?'aria-current="page"':''}>${e(c.name)}</a>`).join('');
 const items=cart.map(i=>({...i,product:catalog.products.find(p=>p.slug===i.slug)})).filter(i=>i.product);
 const total=subtotal(items,facts);
 let content,title=shop.name;
 if(page==='home') {
  const hero=shop.hero||{};
  const ctaHref=typeof hero.cta_href==='string'&&/^\/(?!\/)/.test(hero.cta_href)?hero.cta_href:'/c/'+catalog.categories[0].slug;
  content=`<section class="hero"><div class="hero-copy"><p class="tagline">${e(shop.tagline)}</p><h1>${e(hero.title||shop.name)}</h1><p>${e(hero.text)}</p><a class="button" href="${link(ctaHref)}">${e(hero.cta||'Explorează')}</a></div>${hero.image?`<img class="hero-image" src="${e(asset(hero.image))}" alt="" width="1000" height="760">`:''}</section>${slot('home.hero_after')}<section class="category-links">${catalog.categories.map(c=>`<a href="${link('/c/'+c.slug)}">${c.image?`<img src="${e(asset(c.image))}" alt="">`:''}<h2>${e(c.name)}</h2><p>${e(c.description)}</p></a>`).join('')}</section><section class="section">${slot('home.grid_before')}<h2>Descoperă colecția</h2>${grid(catalog.products)}</section>`;
 } else if(page==='category') {
  title=category.name;
  content=`<section class="section collection"><div class="collection-title"><h1>${e(category.name)}</h1><p>${e(category.description)}</p></div>${slot('category.grid_before')}${grid(catalog.products.filter(p=>p.category===category.slug))}</section>`;
 } else if(page==='product') {
  title=product.name;
  const cat=catalog.categories.find(c=>c.slug===product.category);
  const images=[product.image,...(product.images||[])].filter(Boolean).filter((v,i,a)=>a.indexOf(v)===i);
  content=`<div class="breadcrumb"><a href="${link('/')}">${e(shop.name)}</a> / <a href="${link('/c/'+cat.slug)}">${e(cat.name)}</a></div><section class="product-layout"><div class="product-gallery">${(images.length?images:[image(product)]).map((src,i)=>`<img src="${e(asset(src))}" alt="${e(product.name)}" width="800" height="760" ${i?'loading="lazy"':''}>`).join('')}</div><div class="product-info"><p>${e(product.type)}</p><h1>${e(product.name)}</h1><p class="price">${money(product.price)}</p>${slot('product.price_after')}<p>${e(product.description)}</p><form id="product-form" action="/cart${suffix}" method="post"><input type="hidden" name="slug" value="${e(product.slug)}"><label for="size">${e(optionLabel(product))}</label><select id="size" name="size">${product.sizes.map(s=>`<option>${e(s)}</option>`).join('')}</select><button id="add-to-cart" class="button">Adaugă în coș</button><p id="cart-message" role="status"></p></form>${slot('product.atc_after')}</div></section>`;
 } else if(page==='cart') {
  title='Coșul tău';
  content=`<section class="section"><h1>${title}</h1><div class="cart-layout"><div>${items.length?items.map(i=>`<article class="cart-item"><img src="${e(image(i.product))}" alt="${e(i.product.name)}"><div><h3><a href="${link('/p/'+i.slug)}">${e(i.product.name)}</a></h3><p>${e(optionLabel(i.product))}: ${e(i.size)} · ${unitPrice(facts,i.product)!==i.product.price?`<del>${money(i.product.price)}</del> <strong>${money(unitPrice(facts,i.product))}</strong>`:money(i.product.price)}</p><form action="/cart/update${suffix}" method="post"><input type="hidden" name="slug" value="${e(i.slug)}"><input type="hidden" name="size" value="${e(i.size)}"><label>Cantitate <input type="number" name="qty" min="0" max="10" value="${i.qty}"></label><button>Actualizează</button></form><form action="/cart/remove${suffix}" method="post"><input type="hidden" name="slug" value="${e(i.slug)}"><input type="hidden" name="size" value="${e(i.size)}"><button>Elimină</button></form></div></article>`).join(''):'<p>Coșul tău este încă gol.</p>'}</div><aside class="cart-summary"><h2>Sumar comandă</h2><p>Subtotal ${money(total)}</p>${items.length?`<a class="button" href="${link('/checkout')}">Continuă comanda</a>`:''}${slot('cart.summary_after')}</aside></div></section>`;
 } else {
  title='Finalizare comandă';
  content=`<section class="section"><h1>${title}</h1><p>Magazin demonstrativ. Nu procesăm plăți.</p><p>Subtotal ${money(total)}</p><p>Livrare: ${money(total>=facts.free_shipping_threshold?0:facts.shipping_cost??0)}</p><form id="checkout-form"><button class="button" ${items.length?'':'disabled'}>Înregistrează comanda demonstrativă</button><p id="checkout-message" role="status"></p></form></section>`;
 }
 const assets=(v,prefix)=>`${v.cssText?`<link rel="stylesheet" href="/${prefix}/${e(v.id)}/style.css">`:''}${v.jsText?`<script src="/${prefix}/${e(v.id)}/script.js" defer></script>`:''}`;
 return `<!doctype html><html lang="${e(shop.language||'ro')}" data-variant="${e(variantId)}" data-layout="${preset}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${e(title)} | ${e(shop.name)}</title><link rel="stylesheet" href="/pack-engine.css"><style>${fontCss()}:root{${vars};${fonts}}</style>${enabled.map(b=>assets(b,'builtin-assets')).join('')}${variant?assets(variant,'variant-assets'):''}<script id="shop-context" type="application/json">${JSON.stringify({variantId,forced,track,visitorId,suffix}).replaceAll('<','\\u003c')}</script><script src="/app.js" defer></script></head><body>${slot('global.top')}${preset==='dense'?`<div class="utility-bar"><span>${e(shop.tagline)}</span><a href="${link('/cart')}">Comanda ta</a></div>`:''}<header class="site-header"><a class="wordmark" href="${link('/')}">${e(shop.name)}</a><nav aria-label="Categorii">${nav}</nav><a class="cart-link" href="${link('/cart')}">Coș <span id="cart-count">${items.reduce((s,i)=>s+i.qty,0)}</span></a></header>${slot('global.header_after')}<main>${content}</main><footer><a class="wordmark" href="${link('/')}">${e(shop.name)}</a><p>${e(shop.tagline)}</p><nav>${nav}</nav>${facts.contact_email?`<a href="mailto:${e(facts.contact_email)}">${e(facts.contact_email)}</a>`:''}</footer>${slot('global.body_end')}</body></html>`;
}
