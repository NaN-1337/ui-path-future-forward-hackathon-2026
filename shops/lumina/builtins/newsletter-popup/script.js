// Lumina builtin: newsletter popup. Shown until dismissed once (cookie lumina_nl, 30 days). No network calls.
(() => {
  const box = document.querySelector('.lm-nl');
  if (!box) return;
  if (/(?:^|; )lumina_nl=closed/.test(document.cookie)) { box.hidden = true; return; }
  const close = () => { box.hidden = true; document.cookie = 'lumina_nl=closed; path=/; max-age=2592000; samesite=lax'; };
  box.querySelectorAll('[data-lm-close]').forEach((el) => el.addEventListener('click', close));
  document.addEventListener('keydown', (ev) => { if (ev.key === 'Escape' && !box.hidden) close(); });
  const form = box.querySelector('.lm-nl__form');
  form?.addEventListener('submit', (ev) => {
    ev.preventDefault();
    form.hidden = true;
    box.querySelector('.lm-nl__done').hidden = false;
    box.querySelector('.lm-nl__skip').textContent = 'Închide';
    document.cookie = 'lumina_nl=closed; path=/; max-age=2592000; samesite=lax';
  });
})();
