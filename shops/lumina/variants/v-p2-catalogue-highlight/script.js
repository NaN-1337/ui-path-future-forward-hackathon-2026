(function () {
  var el = document.querySelector('[data-pattern="p2"]');
  var gallery = document.querySelector('.product-gallery');
  if (!el || !gallery || !gallery.parentNode) return;
  gallery.parentNode.insertBefore(el, gallery);
  el.classList.add('p2-hl--top');
})();
