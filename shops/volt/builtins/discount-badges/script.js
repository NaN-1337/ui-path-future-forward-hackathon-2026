// Volt builtin: format prices the engine fills as raw numbers (1196 -> 1.196). Deterministic, no network.
(() => {
  for (const el of document.querySelectorAll('.vt-num')) {
    const n = Number(el.textContent);
    if (el.textContent.trim() && Number.isFinite(n)) el.textContent = n.toLocaleString('ro-RO', { maximumFractionDigits: 2 });
  }
})();
