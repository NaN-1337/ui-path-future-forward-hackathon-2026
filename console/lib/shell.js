// The single HTML page the console serves. Every view is rendered by public/js/app.js from the JSON API.
const esc = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

export const PRODUCT_NAME = 'Splitpath';

export function renderShell({ shopUrl, publicShopUrl }) {
  const config = JSON.stringify({ shopUrl, publicShopUrl, product: PRODUCT_NAME, features: (process.env.CONSOLE_FEATURES || '').split(',').map((f) => f.trim()).filter(Boolean) }).replace(/</g, '\\u003c');
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(PRODUCT_NAME)}</title>
<link rel="preload" href="/ds/fonts/Inter-Regular.woff2" as="font" type="font/woff2" crossorigin>
<link rel="preload" href="/ds/fonts/Poppins-Bold.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="/ds/tokens.css">
<link rel="stylesheet" href="/ds/components/bundle.css">
<link rel="stylesheet" href="/public/app.css">
<link rel="icon" href="data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 4 4"><rect width="4" height="4" fill="#182126"/><rect x="0.5" y="0.5" width="1.5" height="1.5" fill="#fa4616"/><rect x="2" y="2" width="1.5" height="1.5" fill="#0ba2b3"/></svg>')}">
</head>
<body>
<div id="app" class="app" aria-live="off">
  <noscript><p class="noscript">${esc(PRODUCT_NAME)} needs JavaScript to show your runs.</p></noscript>
</div>
${process.env.DEV_MODE === '1' ? '<div style="position:fixed;bottom:0;right:0;z-index:99999;background:#fa4616;color:#fff;font:600 12px/1 system-ui;padding:6px 10px">DEV MODE · fixture data · stub stages</div>' : ''}<div id="overlay-root"></div>
<div id="toast-root" class="toasts" role="status" aria-live="polite"></div>
<script>window.__CONSOLE__ = ${config};</script>
<script type="module" src="/public/js/app.js"></script>
</body>
</html>`;
}
