(() => {
  const context = JSON.parse(document.getElementById('shop-context').textContent);
  const post = async (endpoint, data) => {
    const response = await fetch(endpoint + context.suffix, {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({...data,visitor_id:context.visitorId,path:location.pathname})});
    if (!response.ok) throw new Error('Cererea nu a putut fi înregistrată. Încearcă din nou.');
    return response.json();
  };
  let reported = false;
  window.addEventListener('error', event => {
    if (reported || !context.track) return;
    reported=true;
    post('/api/error',{message:event.message||'Resource failed'}).catch(()=>{});
  });
  window.addEventListener('unhandledrejection',event=>{
    if(reported||!context.track) return;
    reported=true;
    post('/api/error',{message:String(event.reason)}).catch(()=>{});
  });
  // Hero clip: plays only for people (not automated screenshots) who have not asked for reduced motion.
  const clip=document.querySelector('.hero-media'), toggle=document.querySelector('.hero-toggle');
  if(clip && !navigator.webdriver && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
    clip.play().then(()=>{ toggle.hidden=false; }).catch(()=>{});
    toggle.addEventListener('click',()=>{ if(clip.paused){clip.play();toggle.textContent='Oprește clipul';} else {clip.pause();toggle.textContent='Pornește clipul';} });
  }
  const form=document.getElementById('product-form');
  form?.addEventListener('submit',async event=>{
    event.preventDefault();
    const button=document.getElementById('add-to-cart'),message=document.getElementById('cart-message');
    button.disabled=true;
    try {
      const data=Object.fromEntries(new FormData(form));
      const result=await post('/api/event',{type:'add_to_cart',...data});
      document.getElementById('cart-count').textContent=result.cart_count;
      message.textContent='Adăugat în coș.';
    } catch(error) { message.textContent=error.message; }
    finally { button.disabled=false; }
  });
  document.getElementById('checkout-form')?.addEventListener('submit',async event=>{
    event.preventDefault();
    const button=event.currentTarget.querySelector('button'); button.disabled=true;
    try { await post('/api/event',{type:'checkout'}); document.getElementById('checkout-message').textContent='Comanda demonstrativă a fost înregistrată. Mulțumim!'; }
    catch(error) { document.getElementById('checkout-message').textContent=error.message; button.disabled=false; }
  });
})();
