(function () {
  var toast = document.querySelector('[data-pattern="p2"]');
  if (!toast) return;
  var close = toast.querySelector('.p2-toast__close');
  if (!close) return;
  close.addEventListener('click', function () {
    toast.hidden = true;
  });
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && !toast.hidden) toast.hidden = true;
  });
})();
