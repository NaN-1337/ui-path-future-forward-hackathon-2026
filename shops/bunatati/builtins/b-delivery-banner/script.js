// Remembers the visitor's postcode (shared with the first-visit popup) and shows it in the banner.
(() => {
  const KEY = 'bn_postcode';
  const bar = document.querySelector('.bn-delivery');
  if (!bar) return;
  const where = bar.querySelector('[data-bn-where]');
  const form = bar.querySelector('[data-bn-postcode-form]');
  const read = () => { try { return localStorage.getItem(KEY) || ''; } catch { return ''; } };
  function show() {
    const code = read();
    bar.classList.toggle('is-set', Boolean(code));
    if (!code) { where.textContent = 'Verifică dacă livrăm la tine:'; return; }
    where.textContent = `Cod poștal ${code}. Intervalele disponibile le alegi la finalizarea comenzii. `;
    const change = document.createElement('button');
    change.type = 'button'; change.className = 'bn-delivery__change'; change.textContent = 'Schimbă';
    change.addEventListener('click', () => { try { localStorage.removeItem(KEY); } catch {} show(); form.querySelector('input').focus(); });
    where.append(change);
  }
  form.addEventListener('submit', (ev) => {
    ev.preventDefault();
    const input = form.querySelector('input');
    const code = input.value.replace(/\D/g, '');
    if (code.length !== 6) { input.setCustomValidity('Introdu un cod poștal din 6 cifre.'); input.reportValidity(); input.setCustomValidity(''); return; }
    try { localStorage.setItem(KEY, code); } catch {}
    show();
  });
  window.addEventListener('bn:postcode', show);
  show();
})();
