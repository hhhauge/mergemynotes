// Generates simple PNG icons (two overlapping pages) without external tools.
import { writeFileSync } from "node:fs";
import { deflateSync } from "node:zlib";

const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc = (buf) => { let c = 0xffffffff; for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
const chunk = (type, data) => {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const c = Buffer.alloc(4); c.writeUInt32BE(crc(td));
  return Buffer.concat([len, td, c]);
};

function icon(size, maskable) {
  const px = Buffer.alloc(size * size * 4);
  const pad = maskable ? 0 : size * 0.06;
  const r = size * 0.22;
  const inRoundRect = (x, y, x0, y0, x1, y1, rad) => {
    const cx = Math.min(Math.max(x, x0 + rad), x1 - rad), cy = Math.min(Math.max(y, y0 + rad), y1 - rad);
    return (x - cx) ** 2 + (y - cy) ** 2 <= rad * rad;
  };
  const s = size, u = s / 100;
  for (let y = 0; y < s; y++) for (let x = 0; x < s; x++) {
    let col = [0, 0, 0, 0];
    const sample = (fn) => { let n = 0; for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) if (fn(x + (i + 0.5) / 4, y + (j + 0.5) / 4)) n++; return n / 16; };
    const bg = maskable ? 1 : sample((a, b) => inRoundRect(a, b, pad, pad, s - pad, s - pad, r));
    if (bg > 0) col = [37, 99, 235, 255 * bg];
    const blend = (c, a) => { col = [0, 1, 2].map((i) => col[i] * (1 - a) + c[i] * a).concat([Math.max(col[3], 255 * a)]); };
    const p1 = sample((a, b) => inRoundRect(a, b, 26 * u, 22 * u, 60 * u, 70 * u, 6 * u));
    if (p1) blend([191, 219, 254], p1);
    const p2 = sample((a, b) => inRoundRect(a, b, 40 * u, 32 * u, 74 * u, 80 * u, 6 * u));
    if (p2) blend([255, 255, 255], p2);
    for (const ly of [44, 54, 64]) {
      const l = sample((a, b) => inRoundRect(a, b, 47 * u, (ly - 2) * u, 67 * u, (ly + 2) * u, 2 * u));
      if (l) blend([250, 204, 21], l);
    }
    px.set(col.map(Math.round), (y * s + x) * 4);
  }
  const raw = Buffer.alloc((s * 4 + 1) * s);
  for (let y = 0; y < s; y++) px.copy(raw, y * (s * 4 + 1) + 1, y * s * 4, (y + 1) * s * 4);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(s, 0); ihdr.writeUInt32BE(s, 4); ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}

writeFileSync("public/icon-192.png", icon(192, false));
writeFileSync("public/icon-512.png", icon(512, false));
writeFileSync("public/icon-maskable-512.png", icon(512, true));
writeFileSync("public/apple-touch-icon.png", icon(180, true));
console.log("icons written");
