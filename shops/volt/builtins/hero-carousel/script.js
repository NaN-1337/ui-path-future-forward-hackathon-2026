// Volt builtin: carousel controls. No autoplay, no timers.
(() => {
  for (const root of document.querySelectorAll('.vt-car')) {
    const track = root.querySelector('.vt-car__track');
    const slides = [...root.querySelectorAll('.vt-car__slide')];
    const dots = [...root.querySelectorAll('.vt-car__dots button')];
    const current = () => Math.round(track.scrollLeft / track.clientWidth);
    const go = (i) => track.scrollTo({ left: ((i + slides.length) % slides.length) * track.clientWidth });
    root.querySelector('.vt-car__nav--prev')?.addEventListener('click', () => go(current() - 1));
    root.querySelector('.vt-car__nav--next')?.addEventListener('click', () => go(current() + 1));
    dots.forEach((d, i) => d.addEventListener('click', () => go(i)));
    track.addEventListener('scroll', () => { const c = current(); dots.forEach((d, i) => d.setAttribute('aria-selected', String(i === c))); }, { passive: true });
  }
})();
