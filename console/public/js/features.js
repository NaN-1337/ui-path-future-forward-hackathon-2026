// Feature switches for things the team hasn't decided on yet. Off by default; turn one on with the server env
// CONSOLE_FEATURES=vercel (comma separated). Vercel hidden 2026-11-14: the team isn't sold on it yet.
const on = new Set(globalThis.__CONSOLE__?.features || []);
export const FEATURES = {
  vercel: on.has('vercel'), // Connections page + "Connect Vercel" hints on New run and Shops
};
