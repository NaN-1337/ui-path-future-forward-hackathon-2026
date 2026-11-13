// First-visit postcode popup. Dismiss with ×, backdrop, "Mai târziu", Escape or by saving a postcode;
// the choice is remembered (localStorage) and the popup is removed so #add-to-cart is never covered afterwards.
(() => {
  const pop = document.querySelector('[data-bn-popup]');
  if (!pop) return;
  const box = pop.closest('[data-builtin]') || pop;
  const seen = () => { try { return localStorage.getItem('bn_popup_seen') === '1' || Boolean(localStorage.getItem('bn_postcode')); } catch { return false; } };
  const close = () => { try { localStorage.setItem('bn_popup_seen', '1'); } catch {} box.remove(); document.removeEventListener('keydown', onKey); };
  const onKey = (ev) => { if (ev.key === 'Escape') close(); };
  if (seen()) { box.remove(); return; }
  pop.querySelectorAll('[data-bn-close]').forEach((el) => el.addEventListener('click', close));
  document.addEventListener('keydown', onKey);
  pop.querySelector('[data-bn-popup-form]').addEventListener('submit', (ev) => {
    ev.preventDefault();
    const code = pop.querySelector('input').value.replace(/\D/g, '');
    if (code.length !== 6) { pop.querySelector('[data-bn-error]').hidden = false; return; }
    try { localStorage.setItem('bn_postcode', code); } catch {}
    window.dispatchEvent(new Event('bn:postcode'));
    close();
  });
})();
