// Draws the app icons (an IT bean with a flame crown) straight into PNG files, no image tools needed.
// Run: node scripts/make-icons.mjs
import { deflateSync } from 'node:zlib';
import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const out = join(dirname(fileURLToPath(import.meta.url)), '..', 'public', 'icons');
mkdirSync(out, { recursive: true });

const CRC = new Uint32Array(256).map((_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
});
const crc32 = buf => {
    let c = 0xffffffff;
    for (const b of buf) c = CRC[(c ^ b) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
};
function chunk(type, data) {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(td));
    return Buffer.concat([len, td, crc]);
}
function png(size, rgba) {
    const ihdr = Buffer.alloc(13);
    ihdr.writeUInt32BE(size, 0);
    ihdr.writeUInt32BE(size, 4);
    ihdr[8] = 8;
    ihdr[9] = 6;
    const raw = Buffer.alloc((size * 4 + 1) * size);
    for (let y = 0; y < size; y++) rgba.copy(raw, y * (size * 4 + 1) + 1, y * size * 4, (y + 1) * size * 4);
    return Buffer.concat([
        Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
        chunk('IHDR', ihdr),
        chunk('IDAT', deflateSync(raw, { level: 9 })),
        chunk('IEND', Buffer.alloc(0))
    ]);
}

const hex = h => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
const INK = hex('#0a0a0c');
const IT = hex('#ff4d29');
const OUT = hex('#1c1626');
const WHITE = hex('#ffffff');
const FLAME = hex('#ffb22e');

// Signed distances in a unit square (0..1), y down.
const capsule = (x, y, cx, top, bottom, r) => {
    const py = Math.min(Math.max(y, top + r), bottom - r);
    return Math.hypot(x - cx, y - py) - r;
};
const circle = (x, y, cx, cy, r) => Math.hypot(x - cx, y - cy) - r;
const roundRect = (x, y, r) => {
    const qx = Math.abs(x - 0.5) - (0.5 - r);
    const qy = Math.abs(y - 0.5) - (0.5 - r);
    return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r;
};
const tri = (x, y, cx, base, h, w) => {
    // flame: a pointy triangle with its base at `base`
    if (y > base || y < base - h) return 1;
    const half = w * (y - (base - h)) / h;
    return Math.abs(x - cx) - half;
};

function shade(x, y, maskable) {
    // returns [r,g,b,a] for a sample
    const s = maskable ? 0.78 : 1;
    const ux = (x - 0.5) / s + 0.5;
    const uy = (y - 0.5) / s + 0.5;
    let col = null;
    if (maskable || roundRect(x, y, 0.22) < 0) col = INK;
    const body = capsule(ux, uy, 0.5, 0.28, 0.86, 0.24);
    if (body < 0.028) col = OUT;
    if (body < 0) col = IT;
    for (const ex of [0.43, 0.57]) {
        if (circle(ux, uy, ex, 0.47, 0.052) < 0) col = WHITE;
        if (circle(ux, uy, ex, 0.475, 0.026) < 0) col = OUT;
    }
    for (const [fx, h] of [[0.38, 0.12], [0.5, 0.17], [0.62, 0.12]]) {
        if (tri(ux, uy, fx, 0.3, h, 0.045) < 0) col = FLAME;
    }
    return col ? [...col, 255] : [0, 0, 0, 0];
}

function draw(size, maskable = false) {
    const buf = Buffer.alloc(size * size * 4);
    const ss = 4;
    for (let py = 0; py < size; py++) {
        for (let px = 0; px < size; px++) {
            const acc = [0, 0, 0, 0];
            for (let sy = 0; sy < ss; sy++) {
                for (let sx = 0; sx < ss; sx++) {
                    const c = shade((px + (sx + 0.5) / ss) / size, (py + (sy + 0.5) / ss) / size, maskable);
                    acc[0] += c[0] * c[3];
                    acc[1] += c[1] * c[3];
                    acc[2] += c[2] * c[3];
                    acc[3] += c[3];
                }
            }
            const i = (py * size + px) * 4;
            const a = acc[3];
            buf[i] = a ? Math.round(acc[0] / a) : 0;
            buf[i + 1] = a ? Math.round(acc[1] / a) : 0;
            buf[i + 2] = a ? Math.round(acc[2] / a) : 0;
            buf[i + 3] = Math.round(a / (ss * ss));
        }
    }
    return png(size, buf);
}

writeFileSync(join(out, 'icon-192.png'), draw(192));
writeFileSync(join(out, 'icon-512.png'), draw(512));
writeFileSync(join(out, 'icon-maskable-512.png'), draw(512, true));
console.log('icons written to', out);
