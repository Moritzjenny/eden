import * as THREE from './vendor/three.module.min.js';

// Procedural, seamlessly tiling textures painted once at start-up (no image downloads).

function phash(x, y, s) {
  let h = (Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263) + Math.imul(s | 0, 982451653)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177); h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}
// periodic value noise: tiles every `p` cells
function pn(x, y, p, s) {
  const ix = Math.floor(x), iy = Math.floor(y);
  let fx = x - ix, fy = y - iy; fx = fx * fx * (3 - 2 * fx); fy = fy * fy * (3 - 2 * fy);
  const m = v => ((v % p) + p) % p;
  const a = phash(m(ix), m(iy), s), b = phash(m(ix + 1), m(iy), s), c = phash(m(ix), m(iy + 1), s), d = phash(m(ix + 1), m(iy + 1), s);
  return a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy;
}
function pfbm(u, v, base, oct, s) {
  let sum = 0, amp = 0.5, n = 0, p = base;
  for (let i = 0; i < oct; i++) { sum += pn(u * p, v * p, p, s + i * 7) * amp; n += amp; amp *= 0.5; p *= 2; }
  return sum / n;
}
function canvasTex(c, { repeat = true, srgb = true } = {}) {
  const t = new THREE.CanvasTexture(c);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 8;
  t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter;
  return t;
}
function paint(size, fn) {
  const c = document.createElement('canvas'); c.width = c.height = size;
  const g = c.getContext('2d'), img = g.createImageData(size, size), d = img.data;
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const o = (y * size + x) * 4, col = fn(x / size, y / size);
    d[o] = col[0]; d[o + 1] = col[1]; d[o + 2] = col[2]; d[o + 3] = 255;
  }
  g.putImageData(img, 0, 0);
  return { c, g };
}
const mix3 = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const mul3 = (a, k) => [a[0] * k, a[1] * k, a[2] * k];

// meadow: olive / green mottling, blade speckle, a few dry spots
export function grassTexture() {
  const { c, g } = paint(512, (u, v) => {
    const big = pfbm(u, v, 3, 3, 1), mid = pfbm(u, v, 12, 3, 2), fine = pn(u * 128, v * 128, 128, 3), blade = pn(u * 256, v * 64, 256, 4);
    let col = mix3([86, 116, 46], [128, 142, 62], big);
    col = mix3(col, [150, 140, 80], Math.max(0, mid - 0.62) * 2.2);
    col = mul3(col, 0.72 + 0.32 * fine + 0.12 * blade);
    return col;
  });
  // short blade strokes
  for (let i = 0; i < 9000; i++) {
    const x = Math.random() * 512, y = Math.random() * 512, l = 3 + Math.random() * 6, a = -Math.PI / 2 + (Math.random() - 0.5) * 0.9;
    g.strokeStyle = Math.random() < 0.5 ? 'rgba(40,62,20,0.35)' : 'rgba(170,186,96,0.3)';
    g.lineWidth = 1;
    g.beginPath(); g.moveTo(x, y); g.lineTo(x + Math.cos(a) * l, y + Math.sin(a) * l); g.stroke();
  }
  return canvasTex(c);
}
// forest floor / dirt / scree
export function dirtTexture() {
  const { c, g } = paint(512, (u, v) => {
    const big = pfbm(u, v, 4, 3, 11), fine = pn(u * 160, v * 160, 160, 12);
    let col = mix3([96, 78, 56], [138, 118, 88], big);
    col = mix3(col, [78, 92, 46], Math.max(0, pfbm(u, v, 6, 2, 13) - 0.6) * 2);
    return mul3(col, 0.78 + 0.3 * fine);
  });
  for (let i = 0; i < 2600; i++) {
    const x = Math.random() * 512, y = Math.random() * 512, r = 0.8 + Math.random() * 2.8, l = 110 + Math.random() * 90;
    g.fillStyle = `rgba(${l},${l - 6},${l - 16},0.85)`;
    g.beginPath(); g.ellipse(x, y, r, r * 0.75, Math.random() * 3, 0, 7); g.fill();
    g.fillStyle = 'rgba(30,22,14,0.35)'; g.beginPath(); g.ellipse(x + r * 0.3, y + r * 0.4, r, r * 0.5, 0, 0, 7); g.fill();
  }
  return canvasTex(c);
}
// granite: grain, lichen, cracks
export function rockTexture() {
  const { c, g } = paint(512, (u, v) => {
    const big = pfbm(u, v, 3, 4, 21), grain = pn(u * 200, v * 200, 200, 22), strata = pn(u * 2, v * 22, 2, 23);
    let col = mix3([104, 100, 94], [158, 152, 142], big * 0.8 + strata * 0.2);
    col = mul3(col, 0.82 + 0.3 * grain);
    const lichen = Math.max(0, pfbm(u, v, 8, 3, 24) - 0.63) * 2.5;
    return mix3(col, [128, 132, 92], lichen);
  });
  g.lineCap = 'round';
  for (let i = 0; i < 55; i++) {
    let x = Math.random() * 512, y = Math.random() * 512, a = Math.random() * 6.28;
    g.strokeStyle = `rgba(40,36,32,${0.35 + Math.random() * 0.3})`; g.lineWidth = 0.8 + Math.random() * 1.6;
    g.beginPath(); g.moveTo(x, y);
    for (let k = 0; k < 14; k++) { a += (Math.random() - 0.5) * 0.9; x += Math.cos(a) * 9; y += Math.sin(a) * 9; g.lineTo(x, y); }
    g.stroke();
  }
  return canvasTex(c);
}
export function asphaltTexture() {
  const { c } = paint(256, (u, v) => {
    const n = pn(u * 128, v * 128, 128, 31), big = pfbm(u, v, 4, 2, 32);
    const l = 62 + 22 * big + 20 * n + (phash(u * 256 | 0, v * 256 | 0, 33) > 0.97 ? 40 : 0);
    return [l, l, l * 1.03];
  });
  return canvasTex(c);
}
export function concreteTexture() {
  const { c } = paint(256, (u, v) => {
    const n = pn(u * 96, v * 96, 96, 41), big = pfbm(u, v, 3, 3, 42), streak = pn(u * 24, v * 2, 24, 43);
    const l = 150 + 40 * big + 18 * n - 26 * Math.max(0, streak - 0.6);
    return [l, l * 0.98, l * 0.94];
  });
  return canvasTex(c);
}

// Facade atlas, 4 x 2 tiles; each tile is one 3 m x 3 m bay. White base, tinted per building.
// row 0: window | window + shutters | double window | blank
// row 1: stone plinth | garage door | shop window | wood planks
export const FACADE = { WIN: 0, SHUT: 1, DOUBLE: 2, BLANK: 3, STONE: 4, GARAGE: 5, SHOP: 6, WOOD: 7 };
export function facadeTexture() {
  const T = 256, c = document.createElement('canvas'); c.width = T * 4; c.height = T * 2;
  const g = c.getContext('2d');
  const plaster = (x0, y0) => {
    g.fillStyle = '#f1efe9'; g.fillRect(x0, y0, T, T);
    for (let i = 0; i < 900; i++) { const v = 215 + Math.random() * 40; g.fillStyle = `rgba(${v},${v},${v - 6},0.25)`; g.fillRect(x0 + Math.random() * T, y0 + Math.random() * T, 2 + Math.random() * 3, 2 + Math.random() * 3); }
    const grd = g.createLinearGradient(0, y0, 0, y0 + T); grd.addColorStop(0, 'rgba(0,0,0,0)'); grd.addColorStop(1, 'rgba(60,50,40,0.08)');
    g.fillStyle = grd; g.fillRect(x0, y0, T, T);
  };
  const windowAt = (x, y, w, h) => {
    g.fillStyle = '#e8e6e0'; g.fillRect(x - 6, y - 6, w + 12, h + 12);            // frame
    g.fillStyle = '#c9c5bb'; g.fillRect(x - 10, y + h + 4, w + 20, 7);             // sill
    const glass = g.createLinearGradient(x, y, x + w, y + h);
    glass.addColorStop(0, '#5f7d99'); glass.addColorStop(0.45, '#2c3f55'); glass.addColorStop(1, '#1d2a3a');
    g.fillStyle = glass; g.fillRect(x, y, w, h);
    g.fillStyle = 'rgba(255,255,255,0.18)'; g.beginPath(); g.moveTo(x, y); g.lineTo(x + w * 0.45, y); g.lineTo(x, y + h * 0.55); g.fill();
    g.fillStyle = '#e8e6e0'; g.fillRect(x + w / 2 - 3, y, 6, h); g.fillRect(x, y + h * 0.38, w, 5);  // mullions
  };
  for (let i = 0; i < 4; i++) plaster(i * T, 0);
  windowAt(78, 62, 100, 120);
  windowAt(T + 78, 62, 100, 120);
  for (const sx of [T + 30, T + 186]) { g.fillStyle = '#3c5a3c'; g.fillRect(sx, 56, 40, 132); g.fillStyle = 'rgba(0,0,0,0.25)'; for (let k = 0; k < 10; k++) g.fillRect(sx, 62 + k * 12, 40, 3); }
  windowAt(2 * T + 30, 62, 84, 120); windowAt(2 * T + 142, 62, 84, 120);
  // stone plinth
  g.fillStyle = '#8f8a80'; g.fillRect(0, T, T, T);
  for (let row = 0; row < 8; row++) for (let k = -1; k < 6; k++) {
    const w = 42 + Math.random() * 26, x = k * 52 + (row % 2) * 26 + Math.random() * 6, y = T + row * 32 + 2, l = 120 + Math.random() * 60;
    g.fillStyle = `rgb(${l},${l - 4},${l - 12})`; g.fillRect(x, y, w, 28);
  }
  // garage door
  plaster(T, T);
  g.fillStyle = '#d6d3cc'; g.fillRect(T + 22, T + 50, T - 44, T - 50);
  for (let k = 0; k < 9; k++) { g.fillStyle = 'rgba(0,0,0,0.12)'; g.fillRect(T + 22, T + 56 + k * 22, T - 44, 3); }
  // shop window with awning
  plaster(2 * T, T);
  g.fillStyle = '#2a3846'; g.fillRect(2 * T + 18, T + 92, T - 36, T - 92);
  g.fillStyle = 'rgba(255,255,255,0.16)'; g.fillRect(2 * T + 18, T + 92, 70, T - 92);
  for (let k = 0; k < 8; k++) { g.fillStyle = k % 2 ? '#2f8a4a' : '#f2f0ea'; g.fillRect(2 * T + 8 + k * 30, T + 52, 30, 34); }
  // wood planks
  for (let k = 0; k < 8; k++) { const l = 95 + Math.random() * 30; g.fillStyle = `rgb(${l + 30},${l},${l - 30})`; g.fillRect(3 * T + k * 32, T, 31, T); g.fillStyle = 'rgba(0,0,0,0.25)'; g.fillRect(3 * T + k * 32 + 30, T, 2, T); }
  for (let i = 0; i < 400; i++) { g.fillStyle = 'rgba(40,25,10,0.15)'; g.fillRect(3 * T + Math.random() * T, T + Math.random() * T, 1, 10 + Math.random() * 30); }
  const t = canvasTex(c, { repeat: false });
  t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
  return t;
}
// roof: rows of slates / tiles, light grey so it can be tinted
export function roofTexture() {
  const c = document.createElement('canvas'); c.width = c.height = 256;
  const g = c.getContext('2d');
  g.fillStyle = '#7a7a7a'; g.fillRect(0, 0, 256, 256);
  for (let row = 0; row < 16; row++) for (let k = -1; k < 9; k++) {
    const x = k * 32 + (row % 2) * 16, y = row * 16, l = 190 + Math.random() * 50;
    g.fillStyle = `rgb(${l},${l},${l})`; g.fillRect(x + 1, y + 1, 30, 13);
    g.fillStyle = 'rgba(0,0,0,0.22)'; g.fillRect(x + 1, y + 11, 30, 3);
  }
  return canvasTex(c);
}
// soft round particle / spray sprite
export function softDot() {
  const c = document.createElement('canvas'); c.width = c.height = 64;
  const g = c.getContext('2d'), r = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  r.addColorStop(0, 'rgba(255,255,255,1)'); r.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = r; g.fillRect(0, 0, 64, 64);
  return canvasTex(c, { repeat: false });
}
