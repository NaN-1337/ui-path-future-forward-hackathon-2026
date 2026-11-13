// Scroll-snap carousel with prev/next buttons and position dots. No autoplay (deterministic screenshots).
(() => {
  const root = document.querySelector('.pm-school');
  if (!root) return;
  const track = root.querySelector('[data-pm-track]');
  const slides = [...track.children];
  const prev = root.querySelector('[data-pm-prev]');
  const next = root.querySelector('[data-pm-next]');
  const dots = root.querySelector('[data-pm-dots]');
  slides.forEach(() => dots.append(document.createElement('i')));
  const step = () => slides[1] ? slides[1].offsetLeft - slides[0].offsetLeft : track.clientWidth;
  function update() {
    const max = track.scrollWidth - track.clientWidth - 2;
    prev.disabled = track.scrollLeft <= 2;
    next.disabled = track.scrollLeft >= max;
    const i = Math.round(track.scrollLeft / step());
    [...dots.children].forEach((d, n) => d.classList.toggle('is-on', n === Math.min(i, slides.length - 1)));
  }
  prev.addEventListener('click', () => track.scrollBy({ left: -step(), behavior: 'smooth' }));
  next.addEventListener('click', () => track.scrollBy({ left: step(), behavior: 'smooth' }));
  track.addEventListener('scroll', () => requestAnimationFrame(update), { passive: true });
  window.addEventListener('resize', update);
  update();
})();
