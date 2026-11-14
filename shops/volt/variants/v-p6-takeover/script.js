(function () {
  var box = document.querySelector('[data-pattern="p6"]');
  if (!box) return;
  var key = 'v-p6-takeover-closed';
  try {
    if (window.sessionStorage && sessionStorage.getItem(key) === '1') {
      box.hidden = true;
      return;
    }
  } catch (e) {}
  var btn = box.querySelector('.p6-close');
  if (!btn) return;
  btn.addEventListener('click', function () {
    box.hidden = true;
    try { sessionStorage.setItem(key, '1'); } catch (e) {}
  });
})();
