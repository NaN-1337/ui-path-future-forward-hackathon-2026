// Minimal PNG helpers, no dependencies: read dimensions and crop to a maximum height.
// Cropping keeps the first N scanlines. PNG filters only look at rows above, so truncating the
// decompressed stream is lossless and needs no pixel decoding. Interlaced PNGs are left alone.
import zlib from 'node:zlib';

const SIG = Buffer.from('89504e470d0a1a0a', 'hex');
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; }
  return t;
})();
const crc32 = (buf) => { let c = 0xffffffff; for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
const chunk = (type, data) => {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, 'ascii');
  data.copy(out, 8);
  out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
  return out;
};

export const isPng = (buf) => buf.length > 33 && buf.subarray(0, 8).equals(SIG);

/** { width, height, interlace } from the IHDR chunk, or null when buf is not a PNG. */
export function pngInfo(buf) {
  if (!isPng(buf)) return null;
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20), interlace: buf[28] };
}

const BPP = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }; // samples per pixel by colour type

/** Keep the top `maxHeight` pixel rows. Returns the input unchanged when already short or not croppable. */
export function cropPng(buf, maxHeight) {
  const info = pngInfo(buf);
  if (!info || info.height <= maxHeight || info.interlace !== 0) return buf;
  const bitDepth = buf[24];
  const samples = BPP[buf[25]];
  if (!samples) return buf;
  const rowBytes = 1 + Math.ceil((info.width * samples * bitDepth) / 8);
  const chunks = [];
  const idat = [];
  for (let p = 8; p < buf.length;) {
    const len = buf.readUInt32BE(p);
    const type = buf.toString('ascii', p + 4, p + 8);
    const data = buf.subarray(p + 8, p + 8 + len);
    if (type === 'IDAT') idat.push(data);
    else if (type !== 'IEND') chunks.push({ type, data });
    p += 12 + len;
  }
  const raw = zlib.inflateSync(Buffer.concat(idat));
  if (raw.length !== rowBytes * info.height) return buf; // unexpected layout: do not risk corrupting it
  const cut = zlib.deflateSync(raw.subarray(0, rowBytes * maxHeight), { level: 6 });
  const ihdr = Buffer.from(chunks.find((c) => c.type === 'IHDR').data);
  ihdr.writeUInt32BE(maxHeight, 4);
  const parts = [SIG];
  for (const c of chunks) parts.push(chunk(c.type, c.type === 'IHDR' ? ihdr : c.data));
  parts.push(chunk('IDAT', cut), chunk('IEND', Buffer.alloc(0)));
  return Buffer.concat(parts);
}
