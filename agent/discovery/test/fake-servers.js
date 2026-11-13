// Test helpers (ports >= 4600 only): a "competitor" that answers every request with a bot-protection page,
// and a tiny static stand-in for our shop used when shop/server.js is not available.
import http from 'node:http';

const listen = (server, port) => new Promise((resolve, reject) => { server.once('error', reject); server.listen(port, '127.0.0.1', () => resolve(server)); });
export const close = (server) => new Promise((r) => server.close(() => r()));

/** Every path -> 403 + a Cloudflare-style challenge page. Used to prove blocked scrapes are handled, not crashed on. */
export const startBlockedShop = (port) => listen(http.createServer((req, res) => {
  res.writeHead(403, { 'content-type': 'text/html' });
  res.end('<html><head><title>Just a moment...</title></head><body><h1>Checking your browser before accessing the site</h1><p>Please complete the captcha to verify you are human. Access denied.</p></body></html>');
}), port);

const page = (title, body, extra = '') => `<!doctype html><html lang="ro"><head><meta charset="utf-8"><title>${title}</title></head><body style="font-family:sans-serif;margin:0">
<header style="padding:16px;background:#123;color:#fff"><a href="/" style="color:#fff">Fake Shop</a> · <a href="/c/alergare" style="color:#fff">Alergare</a> · <a href="/cart" style="color:#fff">Coș</a></header>
<main style="padding:24px;min-height:900px">${body}</main>${extra}</body></html>`;
const banner = '<div id="cb" style="position:fixed;bottom:0;left:0;right:0;background:#eee;padding:16px"><button onclick="this.parentNode.remove()">Accept toate</button> Folosim cookie-uri.</div>';

export const startStaticShop = (port) => listen(http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x');
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
  if (u.pathname === '/') return res.end(page('Fake Shop', '<h1>Echipament alergare</h1><a href="/c/alergare">Alergare</a>', banner));
  if (u.pathname === '/c/alergare') return res.end(page('Alergare', '<h1>Alergare</h1><a href="/p/pantofi-trail-x">Pantofi trail X</a> 299 lei'));
  if (u.pathname.startsWith('/p/')) return res.end(page('Pantofi trail X', '<h1>Pantofi trail X</h1><button id="add-to-cart" onclick="localStorage.c=1">Adaugă în coș</button>'));
  if (u.pathname === '/cart') return res.end(page('Coș', '<h1>Coș</h1><script>document.body.insertAdjacentHTML("beforeend", localStorage.c ? "<p>1 produs în coș</p>" : "<p>Coșul este gol</p>")</script>'));
  res.writeHead(404); res.end('not found');
}), port);
