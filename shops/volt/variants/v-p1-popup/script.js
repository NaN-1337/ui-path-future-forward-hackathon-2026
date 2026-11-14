(function () {
  var KEY = 'v-p1-popup-seen';
  var layer = document.querySelector('[data-pattern="p1"]');
  if (!layer) return;
  if (location.pathname !== '/') return;

  try {
    if (window.localStorage.getItem(KEY)) return;
    window.localStorage.setItem(KEY, '1');
  } catch (e) {
    /* storage unavailable: still show once for this page view */
  }

  var panel = layer.querySelector('[role="dialog"]');
  var closeBtn = layer.querySelector('[data-close]');
  var backdrop = layer.querySelector('[data-backdrop]');
  var lastFocus = document.activeElement;

  function onKey(e) {
    if (e.key === 'Escape' || e.key === 'Esc') close();
  }

  function close() {
    if (layer.hidden) return;
    layer.hidden = true;
    document.removeEventListener('keydown', onKey);
    if (lastFocus && typeof lastFocus.focus === 'function' && lastFocus !== document.body) {
      lastFocus.focus();
    } else if (document.body) {
      document.body.setAttribute('tabindex', '-1');
      document.body.focus();
      document.body.removeAttribute('tabindex');
    }
  }

  if (closeBtn) closeBtn.addEventListener('click', close);
  if (backdrop) backdrop.addEventListener('click', close);
  layer.addEventListener('click', function (e) {
    if (e.target === layer) close();
  });
  document.addEventListener('keydown', onKey);

  layer.hidden = false;
  if (panel) {
    panel.focus();
  } else if (closeBtn) {
    closeBtn.focus();
  }
})();
