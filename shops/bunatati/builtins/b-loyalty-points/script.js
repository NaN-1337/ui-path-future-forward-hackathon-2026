// Product page: turns the generic line into "Primești N puncte" from the price and the points rate in facts.json.
(() => {
  const box = document.querySelector('[data-bn-points]');
  if (!box) return;
  const price = Number(box.dataset.sale || box.dataset.price);
  const rate = Number(box.dataset.rate);
  if (!(price > 0) || !(rate > 0)) return;
  const pts = Math.floor(price * rate);
  box.querySelector('[data-bn-points-text]').textContent = `Primești ${pts} ${pts === 1 ? 'punct' : 'puncte'} pentru acest produs`;
})();
