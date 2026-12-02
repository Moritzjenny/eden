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

// ------------------------------------------------------------------
// High-rise facades for the harbour town. One tile is 4 bays x 4 floors and repeats over a whole wall.
// RGB is the facade (walls white, so the building colour can tint them); alpha says how glassy a texel is
// (0.5 = wall ... 1 = glass) and drives the sky reflection in the tower material.
function facadeTile(w, h, draw) {
  const c = document.createElement('canvas'), cm = document.createElement('canvas');
  c.width = cm.width = w; c.height = cm.height = h;
  const g = c.getContext('2d'), m = cm.getContext('2d');
  m.fillStyle = '#000'; m.fillRect(0, 0, w, h);
  let seed = 4711 + w * 3 + h; const rnd = () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };
  draw(g, m, rnd);
  const a = g.getImageData(0, 0, w, h).data, b = m.getImageData(0, 0, w, h).data, out = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = (y * w + x) * 4, o = ((h - 1 - y) * w + x) * 4;      // row 0 of the data is the bottom of the wall
    out[o] = a[i]; out[o + 1] = a[i + 1]; out[o + 2] = a[i + 2]; out[o + 3] = 128 + (b[i] >> 1);
  }
  const t = new THREE.DataTexture(out, w, h, THREE.RGBAFormat);
  t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter; t.anisotropy = 8;
  t.needsUpdate = true;
  return t;
}
const glassFill = (g, x, y, w, h, top, bot) => { const gr = g.createLinearGradient(0, y, 0, y + h); gr.addColorStop(0, top); gr.addColorStop(1, bot); g.fillStyle = gr; g.fillRect(x, y, w, h); };
const speckle = (g, rnd, w, h, n, a) => { for (let i = 0; i < n; i++) { const v = 150 + rnd() * 100; g.fillStyle = `rgba(${v},${v},${v - 8},${a})`; g.fillRect(rnd() * w, rnd() * h, 2 + rnd() * 3, 2 + rnd() * 4); } };

export function towerTextures() {
  const C = 64;
  // flats: a window per bay, air conditioners, curtains, a slab line per floor
  const res = facadeTile(256, 256, (g, m, rnd) => {
    g.fillStyle = '#f3f1eb'; g.fillRect(0, 0, 256, 256); speckle(g, rnd, 256, 256, 500, 0.12);
    for (let fy = 0; fy < 4; fy++) for (let bx = 0; bx < 4; bx++) {
      const x0 = bx * C, y0 = fy * C, wx = x0 + 12, wy = y0 + 11, ww = 40, wh = 30;
      g.fillStyle = '#cfccc4'; g.fillRect(wx - 2, wy - 2, ww + 4, wh + 4);
      glassFill(g, wx, wy, ww, wh, '#58728c', '#27384a');
      m.fillStyle = '#fff'; m.fillRect(wx, wy, ww, wh);
      if (rnd() < 0.35) { const cw = ww * (0.3 + rnd() * 0.5), cx = rnd() < 0.5 ? wx : wx + ww - cw; g.fillStyle = ['#d8cfb8', '#c9d3d6', '#e2d9c8', '#b9c4a8'][Math.floor(rnd() * 4)]; g.fillRect(cx, wy, cw, wh); m.fillStyle = '#333'; m.fillRect(cx, wy, cw, wh); }
      g.fillStyle = '#d6d3cb'; g.fillRect(wx + ww / 2 - 1, wy, 2, wh);
      g.fillStyle = 'rgba(0,0,0,0.16)'; g.fillRect(wx - 2, wy + wh + 2, ww + 4, 2);
      if (rnd() < 0.5) { const ax = wx + 3 + rnd() * 16; g.fillStyle = '#b4b8bc'; g.fillRect(ax, wy + wh + 6, 17, 10); g.fillStyle = '#6f7479'; for (let k = 0; k < 4; k++) g.fillRect(ax + 2, wy + wh + 8 + k * 2, 13, 1); g.fillStyle = 'rgba(0,0,0,0.2)'; g.fillRect(ax, wy + wh + 16, 17, 2); }
      g.fillStyle = 'rgba(0,0,0,0.09)'; g.fillRect(x0, y0 + 61, C, 3);
    }
    for (const x of [0, 128]) { g.fillStyle = 'rgba(0,0,0,0.16)'; g.fillRect(x, 0, 4, 256); g.fillStyle = 'rgba(255,255,255,0.35)'; g.fillRect(x + 4, 0, 2, 256); }
    g.fillStyle = 'rgba(70,70,70,0.35)'; g.fillRect(59, 0, 2, 256); g.fillRect(187, 0, 2, 256);
  });
  // curtain wall: glass panes between thin mullions, a darker spandrel at every floor
  const glass = facadeTile(256, 256, (g, m, rnd) => {
    g.fillStyle = '#9fb3c0'; g.fillRect(0, 0, 256, 256);
    for (let fy = 0; fy < 4; fy++) for (let px = 0; px < 8; px++) {
      const x0 = px * 32, y0 = fy * C, l = 0.86 + rnd() * 0.22;
      g.fillStyle = `rgb(${150 * l | 0},${176 * l | 0},${196 * l | 0})`; g.fillRect(x0, y0, 32, 46);
      const gr = g.createLinearGradient(0, y0, 0, y0 + 46); gr.addColorStop(0, 'rgba(255,255,255,0.16)'); gr.addColorStop(1, 'rgba(0,10,25,0.18)'); g.fillStyle = gr; g.fillRect(x0, y0, 32, 46);
      const k = 200 + rnd() * 55 | 0; m.fillStyle = `rgb(${k},${k},${k})`; m.fillRect(x0, y0, 32, 46);
      g.fillStyle = `rgb(${96 * l | 0},${116 * l | 0},${134 * l | 0})`; g.fillRect(x0, y0 + 46, 32, 18);
      m.fillStyle = '#8a8a8a'; m.fillRect(x0, y0 + 46, 32, 18);
    }
    g.fillStyle = '#c9d2d8'; m.fillStyle = '#000';
    for (let px = 0; px < 8; px++) { g.fillRect(px * 32, 0, 2, 256); m.fillRect(px * 32, 0, 2, 256); }
    for (let fy = 0; fy < 4; fy++) for (const dy of [45, 62]) { g.fillRect(0, fy * C + dy, 256, 2); m.fillRect(0, fy * C + dy, 256, 2); }
  });
  // ribbon windows: bands of glass between tiled parapets, a fin at every bay
  const strip = facadeTile(256, 256, (g, m, rnd) => {
    g.fillStyle = '#efede7'; g.fillRect(0, 0, 256, 256); speckle(g, rnd, 256, 256, 300, 0.1);
    for (let fy = 0; fy < 4; fy++) {
      const y0 = fy * C;
      for (let k = 0; k < 16; k++) { const l = 0.85 + rnd() * 0.3; g.fillStyle = `rgb(${52 * l | 0},${74 * l | 0},${94 * l | 0})`; g.fillRect(k * 16, y0 + 8, 16, 30); }
      const gr = g.createLinearGradient(0, y0 + 8, 0, y0 + 38); gr.addColorStop(0, 'rgba(160,200,230,0.28)'); gr.addColorStop(1, 'rgba(0,0,0,0.2)'); g.fillStyle = gr; g.fillRect(0, y0 + 8, 256, 30);
      m.fillStyle = '#fff'; m.fillRect(0, y0 + 8, 256, 30);
      g.fillStyle = '#d9d6ce'; m.fillStyle = '#000';
      for (let k = 0; k < 16; k++) { g.fillRect(k * 16, y0 + 8, 1.5, 30); m.fillRect(k * 16, y0 + 8, 1.5, 30); }
      g.fillStyle = 'rgba(0,0,0,0.14)'; g.fillRect(0, y0 + 38, 256, 3); g.fillRect(0, y0 + 60, 256, 1);
      for (let k = 0; k < 32; k++) { g.fillStyle = 'rgba(0,0,0,0.05)'; g.fillRect(k * 8, y0 + 41, 1, 23); }
    }
    for (let bx = 0; bx < 4; bx++) { g.fillStyle = '#fbfaf6'; g.fillRect(bx * C, 0, 5, 256); m.fillStyle = '#000'; m.fillRect(bx * C, 0, 5, 256); g.fillStyle = 'rgba(0,0,0,0.2)'; g.fillRect(bx * C + 5, 0, 2, 256); }
  });
  // old tenements: stained render, mismatched windows, cages, washing and an air conditioner everywhere
  const old = facadeTile(256, 256, (g, m, rnd) => {
    g.fillStyle = '#e9e3d6'; g.fillRect(0, 0, 256, 256); speckle(g, rnd, 256, 256, 1400, 0.16);
    const WASH = ['#d9534f', '#3f7fbf', '#f2f2f2', '#e8c547', '#5aa469', '#f08a5d', '#8e6bbf'];
    for (let fy = 0; fy < 4; fy++) for (let bx = 0; bx < 4; bx++) {
      const x0 = bx * C, y0 = fy * C, ww = 30 + rnd() * 14 | 0, wh = 24 + rnd() * 8 | 0, wx = x0 + (C - ww) / 2 + (rnd() - 0.5) * 6 | 0, wy = y0 + 11;
      for (let k = 0; k < 3; k++) { g.fillStyle = `rgba(70,60,45,${0.05 + rnd() * 0.07})`; g.fillRect(wx + rnd() * ww, wy + wh, 2 + rnd() * 4, 14 + rnd() * 26); }
      g.fillStyle = '#b9b3a4'; g.fillRect(wx - 2, wy - 2, ww + 4, wh + 4);
      const lit = rnd() < 0.12;
      glassFill(g, wx, wy, ww, wh, lit ? '#d9c98c' : '#4c6276', lit ? '#b89a56' : '#223040');
      m.fillStyle = lit ? '#444' : '#ddd'; m.fillRect(wx, wy, ww, wh);
      g.fillStyle = '#a9a394'; g.fillRect(wx + ww / 3, wy, 2, wh); g.fillRect(wx + 2 * ww / 3, wy, 2, wh);
      const r = rnd();
      if (r < 0.3) { g.strokeStyle = 'rgba(60,60,60,0.75)'; g.lineWidth = 1; for (let k = 0; k <= 6; k++) { g.beginPath(); g.moveTo(wx - 3 + k * (ww + 6) / 6, wy + 4); g.lineTo(wx - 3 + k * (ww + 6) / 6, wy + wh + 4); g.stroke(); } for (const dy of [4, wh / 2 + 4, wh + 4]) { g.beginPath(); g.moveTo(wx - 3, wy + dy); g.lineTo(wx + ww + 3, wy + dy); g.stroke(); } m.fillStyle = '#666'; m.fillRect(wx - 3, wy + 4, ww + 6, wh); }
      else if (r < 0.62) { g.fillStyle = '#7a7468'; g.fillRect(wx - 4, wy + wh + 5, ww + 8, 1); for (let k = 0, xx = wx - 3; xx < wx + ww; k++) { const lw = 4 + rnd() * 6; g.fillStyle = WASH[Math.floor(rnd() * WASH.length)]; g.fillRect(xx, wy + wh + 6, lw, 6 + rnd() * 7); xx += lw + 1 + rnd() * 3; } }
      if (rnd() < 0.7) { const ax = rnd() < 0.5 ? wx - 1 : wx + ww - 15; g.fillStyle = '#a9adb0'; g.fillRect(ax, wy + wh - 9, 16, 10); g.fillStyle = '#5f6468'; for (let k = 0; k < 4; k++) g.fillRect(ax + 2, wy + wh - 7 + k * 2, 12, 1); m.fillStyle = '#000'; m.fillRect(ax, wy + wh - 9, 16, 10); }
      g.fillStyle = 'rgba(0,0,0,0.12)'; g.fillRect(x0, y0 + 61, C, 3);
    }
    g.fillStyle = 'rgba(60,55,50,0.55)'; for (const x of [62, 126, 190, 254]) g.fillRect(x, 0, 2, 256);
  });
  // street level, 4 bays x 2 floors: shop fronts under signboards, a floor of louvres and windows above
  const shop = facadeTile(256, 128, (g, m, rnd) => {
    g.fillStyle = '#d8d4cb'; g.fillRect(0, 0, 256, 128);
    const SIGN = ['#d8322a', '#f2c230', '#1f8a4c', '#2a6fc9', '#f4f1ea', '#e86a1c', '#b3247a', '#18a5a5'];
    for (let bx = 0; bx < 4; bx++) {
      const x0 = bx * C;
      // upper floor
      g.fillStyle = '#c9c5bb'; g.fillRect(x0, 0, C, 64);
      if (rnd() < 0.5) { for (let k = 0; k < 9; k++) { g.fillStyle = k % 2 ? '#8f8b82' : '#b5b1a7'; g.fillRect(x0 + 6, 12 + k * 4, C - 12, 4); } }
      else { glassFill(g, x0 + 8, 12, C - 16, 34, '#5a7288', '#2b3b4b'); m.fillStyle = '#fff'; m.fillRect(x0 + 8, 12, C - 16, 34); g.fillStyle = '#c9c5bb'; g.fillRect(x0 + C / 2 - 1, 12, 2, 34); }
      // signboard and shop front
      const sc = SIGN[Math.floor(rnd() * SIGN.length)];
      g.fillStyle = sc; g.fillRect(x0 + 2, 60, C - 4, 18);
      g.fillStyle = sc === '#f4f1ea' || sc === '#f2c230' ? '#c0281e' : '#fff7d8';
      for (let k = 0; k < 4; k++) g.fillRect(x0 + 9 + k * 12, 64, 8, 10);
      glassFill(g, x0 + 5, 82, C - 10, 46, '#3d5266', '#161f2a'); m.fillStyle = '#eee'; m.fillRect(x0 + 5, 82, C - 10, 46);
      g.fillStyle = 'rgba(255,225,160,0.5)'; g.fillRect(x0 + 8, 86, C - 16, 14);
      if (rnd() < 0.5) { g.fillStyle = '#4a4f55'; g.fillRect(x0 + C / 2 - 8, 96, 16, 32); }
      g.fillStyle = '#8a857b'; g.fillRect(x0, 60, 3, 68); g.fillRect(x0, 122, C, 6);
    }
    g.fillStyle = 'rgba(0,0,0,0.25)'; g.fillRect(0, 78, 256, 3);
  });
  return { res, glass, strip, old, shop };
}

// Signs that hang out over the streets: 8 upright boards (4 x 2), bright board, a border and big characters.
export function signTexture() {
  const CW = 64, CH = 224, c = document.createElement('canvas'); c.width = CW * 4; c.height = CH * 2;
  const g = c.getContext('2d');
  // can this device draw the characters? (otherwise two different ones come out as the same empty box)
  const probe = ch => { const p = document.createElement('canvas'); p.width = p.height = 24; const q = p.getContext('2d'); q.font = '20px sans-serif'; q.textBaseline = 'top'; q.fillText(ch, 2, 2); return q.getImageData(0, 0, 24, 24).data.join(''); };
  let cjk = false; try { cjk = probe('茶') !== probe('酒'); } catch (e) {}
  const WORDS = ['茶餐廳', '大酒店', '海鮮', '麵家', '藥房', '珠寶', '押', '銀行', '酒樓', '電器', '粥麵', '洋服'];
  const COL = [['#d8261c', '#fff3c4'], ['#f6c21a', '#b01818'], ['#0f8f4f', '#fdf6d0'], ['#1c5fd0', '#ffffff'], ['#f4f1ea', '#c8201a'], ['#c01b78', '#ffe9a8'], ['#e2531a', '#fff8dc'], ['#10a0a8', '#ffffff']];
  let seed = 99; const rnd = () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };
  for (let k = 0; k < 8; k++) {
    const x0 = (k % 4) * CW, y0 = Math.floor(k / 4) * CH, [bg, fg] = COL[k];
    g.fillStyle = '#20242a'; g.fillRect(x0, y0, CW, CH);
    g.fillStyle = bg; g.fillRect(x0 + 3, y0 + 3, CW - 6, CH - 6);
    g.strokeStyle = fg; g.lineWidth = 2.5; g.strokeRect(x0 + 7, y0 + 7, CW - 14, CH - 14);
    const word = WORDS[(k * 5 + 2) % WORDS.length], n = cjk ? [...word].length : 3 + (k % 2);
    const step = (CH - 30) / n, size = Math.min(46, step - 6);
    g.fillStyle = fg; g.textAlign = 'center'; g.textBaseline = 'middle'; g.font = `900 ${size}px "PingFang HK", "PingFang TC", "Noto Sans CJK TC", "Microsoft JhengHei", sans-serif`;
    for (let i = 0; i < n; i++) {
      const cy = y0 + 15 + step * (i + 0.5);
      if (cjk) g.fillText([...word][i], x0 + CW / 2, cy + 2);
      else { for (let s = 0; s < 5; s++) { const a = rnd() < 0.5; g.fillRect(x0 + CW / 2 - size / 2 + (a ? 0 : rnd() * size * 0.8), cy - size / 2 + (a ? rnd() * size * 0.9 : 0), a ? size : size * 0.16, a ? size * 0.14 : size); } }
    }
  }
  const t = canvasTex(c, { repeat: false });
  t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
  return t;
}
