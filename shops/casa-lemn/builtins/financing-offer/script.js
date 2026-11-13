// Casa Lemn builtin: monthly instalment = price / months (from catalog + facts.financing), only above min_order. Deterministic.
(() => {
  const fmt = (n) => n.toLocaleString('ro-RO', { maximumFractionDigits: 0 });
  for (const el of document.querySelectorAll('.cl-num')) { const n = Number(el.textContent); if (Number.isFinite(n) && el.textContent.trim()) el.textContent = fmt(n); }
  for (const box of document.querySelectorAll('.cl-fin[data-price]')) {
    const price = Number(box.dataset.price), months = Number(box.dataset.months), min = Number(box.dataset.min);
    if (!(price > 0 && months > 0) || price < min) continue;
    box.querySelector('.cl-fin__amount').textContent = fmt(Math.ceil(price / months));
    box.querySelector('.cl-fin__monthly').hidden = false;
  }
})();
