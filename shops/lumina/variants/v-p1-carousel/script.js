(function () {
  var root = document.querySelector('[data-pattern="p1"]');
  if (!root) return;
  var track = root.querySelector('.lm-cr__track');
  var prev = root.querySelector('[data-lm-cr="prev"]');
  var next = root.querySelector('[data-lm-cr="next"]');
  if (!track || !prev || !next) return;
  var slides = track.querySelectorAll('.lm-cr__slide');
  if (!slides.length) return;

  var index = 0;

  function perView() {
    var v = window.getComputedStyle ? window.getComputedStyle(root).getPropertyValue('--lm-cr-view') : '';
    return String(v).trim() === 'one' ? 1 : 2;
  }

  function render() {
    var view = Math.min(perView(), slides.length);
    var maxIndex = slides.length - view;
    if (index > maxIndex) index = maxIndex;
    if (index < 0) index = 0;
    for (var i = 0; i < slides.length; i++) {
      slides[i].hidden = !(i >= index && i < index + view);
    }
    prev.setAttribute('aria-disabled', index <= 0 ? 'true' : 'false');
    next.setAttribute('aria-disabled', index >= maxIndex ? 'true' : 'false');
  }

  prev.addEventListener('click', function () {
    if (index > 0) { index--; render(); }
  });
  next.addEventListener('click', function () {
    index++; render();
  });
  window.addEventListener('resize', render);

  root.classList.add('is-js');
  render();
})();
