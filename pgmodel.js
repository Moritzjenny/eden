import * as THREE from './vendor/three.module.min.js';
import { nylon } from './canopy.js';

// ============================================================
//  Paragliders to look at (pg.js flies them), life size. Close by: the wing with its cells, the lines in their cascades,
//  risers, harness and pilot (a passenger in front on a tandem), built new every frame from the pose like the canopy of
//  the player (canopy.js). Far away: a plain wing for each, all of them in one draw (createFar).
//
//  The wing (a mid EN-B, 23.5 m²): 48 cells, flat span 11.3 m, root chord 2.65 m narrowing to a third at the tips, which
//  are swept back; seen from in front an arc, the tips some 2.4 m under the middle, the middle 7.3 m over the pilot.
//  The section is 15.5 % thick in the middle (12 % at the tips); the intakes are a slot under the nose (shark nose), the
//  outermost cells closed; the top skin pillows between the ribs. Three line rows (A, B, C), each in three levels of
//  cascades (8 top lines a side, 4 middle, 2 main), go to four risers a side: A, the split-off baby A (pulled for big ears),
//  B and C; the stabilo line from the little panel under the tip. The brake lines fan out from the outer trailing edge
//  (10 a side) and come together to one line that runs through a pulley on the C riser to the handle.
//  A tandem is the same, 1.3 times as big, with two harnesses on spreader bars (pilot behind, passenger in front).
//  On the ground the wing lies in a horseshoe behind the pilot, top up, nose towards him. On the launch the nose lifts first
//  and the cells fill from the middle out (the wall), then it swings up overhead and surges a little; after the landing it
//  drops back behind him, he turns round and gathers it in.
//  Frame of a model: origin at the hang point (between the carabiners), y up, z ahead, x to the pilot's left.
// ============================================================

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const lerp = (a, b, t) => a + (b - a) * t;
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const PI = Math.PI;

export const CELLS = 48;
const SPAN = 11.3, C0 = 2.65, HW = 7.3, XR = 0.3, XI = 0.065, TRIM = -0.05, HANG = 1.05;
const TH0 = 1.34, TP = 1.7;                    // the arc: how far round the tips are bent, and how the bend grows outwards
const ROWS = [0.12, 0.4, 0.7];                 // A, B, C along the chord
// section (unit chord): half thickness of a 100 % section, the camber line
const ht = x => 5 * (0.2969 * Math.sqrt(x) - 0.126 * x - 0.3516 * x * x + 0.2843 * x * x * x - 0.1036 * x * x * x * x);
const cam0 = x => 0.032 * Math.sin(PI * Math.pow(x, 0.85));
const pill0 = x => Math.pow(Math.sin(PI * Math.min(1, x)), 0.7);
// the same as tables (they are asked for thousands of times a frame)
function lut(f, n = 2048) {
  const a = new Float32Array(n + 2);
  for (let k = 0; k <= n; k++) a[k] = f(k / n);
  a[n + 1] = a[n];
  return x => { const u = (x <= 0 ? 0 : x >= 1 ? 1 : x) * n, i = u | 0; return a[i] + (a[i + 1] - a[i]) * (u - i); };
}
const cam = lut(cam0), pill = lut(pill0), htL = lut(ht);
// per column of a wing of nc columns (a rib, the middle of a cell, a rib, ...): span position, chord, thickness, sweep, bend
function table(nc) {
  const h = (nc - 1) / 2, T = { s: new Float32Array(nc), c: new Float32Array(nc), tr: new Float32Array(nc), z: new Float32Array(nc), a0: new Float32Array(nc), lip: new Float32Array(nc) };
  for (let i = 0; i < nc; i++) {
    const s = (i - h) / h, a = Math.abs(s);
    T.s[i] = s; T.c[i] = C0 * (0.36 + 0.64 * Math.sqrt(Math.max(0, 1 - a * a)));
    T.tr[i] = 0.155 - 0.035 * a * a; T.z[i] = -0.33 * C0 * a * a; T.a0[i] = TH0 * Math.pow(a, TP);
    T.lip[i] = a > 0.93 ? 0 : XI;               // the outer cells are closed at the nose
  }
  return T;
}
// the arc from the bend of each column (centre at 0, 0); ang >= 0, the side gives the direction
function arc(nc, ang, dl, X, Y) {
  const h = (nc - 1) / 2;
  X[h] = 0; Y[h] = 0;
  for (let sg = -1; sg <= 1; sg += 2) for (let k = 1; k <= h; k++) {
    const i = h + sg * k, j = i - sg, am = (ang[i] + ang[j]) * 0.5;
    X[i] = X[j] + sg * Math.cos(am) * dl; Y[i] = Y[j] - Math.sin(am) * dl;
  }
}

// ---------------------------------------------------------------- the prints: one band of the atlas per design
// A band: v 0..0.45 the top skin (nose to tail), 0.45..0.9 the bottom skin (tail to nose), 0.92..1 colours for the rest
// (u 0..0.2 the dark of the harness, 0.2..0.4 the ribs). In the texture a band is t = A(d) - v * BS.
export const NDES = 16;
const AW = 1024, BH = 128, AH = NDES * BH, PAD = 2;
export const BS = (BH - 2 * PAD) / AH;
export const designA = d => 1 - (d * BH + PAD) / AH;
// the designs: no real makes, names of birds and winds; tandems (14, 15) with a big TANDEM underneath
export const DESIGNS = [
  { top: '#f3f2ee', bot: '#f3f2ee', le: '#d8232a', tip: '#d8232a', art: 'swoosh', a1: '#d8232a', a2: '#1b1d24', name: 'MILAN', ink: '#d8232a' },
  { top: '#9ad21c', bot: '#f2f2ee', le: '#1b1d24', tip: null, art: 'chev', a1: '#f2f2ee', a2: '#1b1d24', name: 'BISE', ink: '#1b1d24' },
  { top: '#ff7a12', bot: '#1d2d5c', le: '#1d2d5c', tip: '#1d2d5c', art: 'wave', a1: '#1d2d5c', a2: '#f3f2ee', name: 'FALKE', ink: '#ff7a12' },
  { top: '#1747b8', bot: '#f3f2ee', le: '#0f1d40', tip: null, art: 'swoosh', a1: '#2fd0e8', a2: '#f3f2ee', name: 'FÖHN', ink: '#1747b8' },
  { top: '#ffd21c', bot: '#ffd21c', le: '#1b1d24', tip: '#1b1d24', art: 'blocks', a1: '#1b1d24', a2: '#f3f2ee', name: 'DOHLE', ink: '#1b1d24' },
  { top: '#f3f2ee', bot: '#d8232a', le: '#d8232a', tip: null, art: 'split', a1: '#d8232a', a2: '#1b1d24', name: 'ADLER', ink: '#f3f2ee' },
  { top: '#7b2fc9', bot: '#f3f2ee', le: '#ff5fb2', tip: '#ff5fb2', art: 'grad', a1: '#ff5fb2', a2: '#f3f2ee', name: 'ZEPHYR', ink: '#7b2fc9' },
  { top: '#14b8a6', bot: '#f3f2ee', le: '#0e2a47', tip: '#0e2a47', art: 'chev', a1: '#f3f2ee', a2: '#0e2a47', name: 'THERMIK', ink: '#0e2a47' },
  { top: '#202228', bot: '#202228', le: '#e2ff2a', tip: '#e2ff2a', art: 'swoosh', a1: '#e2ff2a', a2: '#f3f2ee', name: 'KOLKRABE', ink: '#e2ff2a' },
  { top: '#f3f2ee', bot: '#f3f2ee', le: '#2257c8', tip: '#2257c8', art: 'blocks', a1: '#2257c8', a2: '#ffd21c', name: 'SCHULE', ink: '#2257c8' },
  { top: '#ffb21c', bot: '#f3f2ee', le: '#c01e2e', tip: '#c01e2e', art: 'grad', a1: '#e8441c', a2: '#c01e2e', name: 'ABENDROT', ink: '#c01e2e' },
  { top: '#f3f2ee', bot: '#f3f2ee', le: '#1b1d24', tip: null, art: 'stripes', a1: '#e8452c', a2: '#2a8fd8', a3: '#ffd21c', a4: '#33b04a', name: 'REGENBOGEN', ink: '#1b1d24' },
  { top: '#c9ccd2', bot: '#c9ccd2', le: '#ff6a12', tip: '#ff6a12', art: 'wave', a1: '#ff6a12', a2: '#f3f2ee', name: 'SEGLER', ink: '#ff6a12' },
  { top: '#8a1822', bot: '#f3f2ee', le: '#d8a31c', tip: '#d8a31c', art: 'split', a1: '#d8a31c', a2: '#f3f2ee', name: 'ALPSTEIN', ink: '#8a1822' },
  { top: '#f3f2ee', bot: '#e8452c', le: '#e8452c', tip: '#e8452c', art: 'swoosh', a1: '#e8452c', a2: '#1d2d5c', name: 'TANDEM', ink: '#f3f2ee', big: 1 },
  { top: '#2a6fd8', bot: '#ffd21c', le: '#ffd21c', tip: '#ffd21c', art: 'chev', a1: '#ffd21c', a2: '#f3f2ee', name: 'TANDEM', ink: '#1d2d5c', big: 1 },
];
export function paintAtlas() {
  const c = document.createElement('canvas'); c.width = AW; c.height = AH;
  const g = c.getContext('2d');
  DESIGNS.forEach((D, d) => {
    const y0 = d * BH + PAD, bh = BH - 2 * PAD, Y = v => y0 + v * bh;
    g.fillStyle = D.le; g.fillRect(0, d * BH, AW, BH);                  // (the padding: what the mipmaps bleed in)
    // ---- top skin: v = 0.45 * chord
    const yt = Y(0), ht0 = Y(0.45) - Y(0), TY = x => yt + x * ht0;
    g.save(); g.beginPath(); g.rect(0, yt, AW, ht0); g.clip();
    g.fillStyle = D.top; g.fillRect(0, yt, AW, ht0);
    art(g, D, TY, true);
    if (D.tip) { g.fillStyle = D.tip; g.fillRect(0, yt, AW * 0.055, ht0); g.fillRect(AW * 0.945, yt, AW * 0.055, ht0); }
    g.fillStyle = D.le; g.fillRect(0, TY(0), AW, TY(0.07) - TY(0));
    g.fillStyle = 'rgba(255,255,255,0.35)'; g.fillRect(0, TY(0.07), AW, 1.2);
    // the name small, twice, read from above with the nose ahead (u runs from the right tip to the left one: mirrored)
    for (const u of [0.27, 0.73]) {
      g.save(); g.translate(u * AW, TY(0.5)); g.scale(-1, 1); g.fillStyle = D.ink === D.top ? D.a2 : D.ink; g.globalAlpha = 0.85;
      g.font = `italic 900 ${Math.round(ht0 * 0.3)}px "Helvetica Neue", Arial, sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle';
      g.fillText(D.name, 0, 0); g.restore();
    }
    seams(g, TY, true);
    g.restore();
    // ---- bottom skin: v = 0.9 - 0.45 * chord
    const BY = x => Y(0.9 - 0.45 * x), yb = Y(0.45), hb = Y(0.9) - Y(0.45);
    g.save(); g.beginPath(); g.rect(0, yb, AW, hb); g.clip();
    g.fillStyle = D.bot; g.fillRect(0, yb, AW, hb);
    if (D.art === 'split' || D.art === 'grad') art(g, D, BY, false);
    if (D.tip) { g.fillStyle = D.tip; g.fillRect(0, yb, AW * 0.07, hb); g.fillRect(AW * 0.93, yb, AW * 0.07, hb); }
    g.fillStyle = D.le; g.fillRect(0, BY(0.16), AW, BY(0) - BY(0.16));
    // the name large, read from below with the nose ahead
    g.save(); g.translate(AW / 2, BY(0.52)); g.scale(1, -1); g.fillStyle = D.ink; g.globalAlpha = 0.92;
    g.font = `900 ${Math.round(hb * (D.big ? 0.5 : 0.42))}px "Helvetica Neue", Arial, sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText(D.name, 0, 0); g.restore();
    seams(g, BY, false);
    // the line tabs: a dark dot on every third rib on the A, B and C rows
    g.fillStyle = 'rgba(15,16,20,0.7)';
    for (const xr of ROWS) for (let r = 1; r < 24; r += 3) for (const s of [-1, 1]) g.fillRect(AW * (0.5 + s * r / 48) - 2, BY(xr) - 2, 4, 4);
    g.restore();
    // ---- the rest: harness dark, ribs pale, the accent
    const ym = Y(0.92), hm = Y(1) - ym;
    g.fillStyle = '#25272c'; g.fillRect(0, ym, AW * 0.2, hm + PAD);
    g.fillStyle = '#e6e3dc'; g.fillRect(AW * 0.2, ym, AW * 0.2, hm + PAD);
    g.fillStyle = D.a1; g.fillRect(AW * 0.4, ym, AW * 0.6, hm + PAD);
  });
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
  return t;
}
// the graphics of a design over a skin (Y: chord 0..1 to the canvas)
function art(g, D, Y, top) {
  const y0 = Y(0), y1 = Y(1), H = y1 - y0;
  g.fillStyle = D.a1;
  if (D.art === 'swoosh') {
    // a wide curved band from tip to tip, a thin line beside it
    g.beginPath();
    for (let x = 0; x <= AW; x += 16) { const u = x / AW; g.lineTo(x, y0 + H * (0.32 + 0.22 * Math.sin(u * PI * 2 + 0.4))); }
    for (let x = AW; x >= 0; x -= 16) { const u = x / AW; g.lineTo(x, y0 + H * (0.62 + 0.18 * Math.sin(u * PI * 2 + 0.9))); }
    g.fill();
    g.strokeStyle = D.a2; g.lineWidth = Math.max(1.5, H * 0.04); g.beginPath();
    for (let x = 0; x <= AW; x += 16) { const u = x / AW; g.lineTo(x, y0 + H * (0.25 + 0.2 * Math.sin(u * PI * 2 + 0.3))); }
    g.stroke();
  } else if (D.art === 'chev') {
    // a chevron, the point at the nose in the middle
    g.beginPath(); g.moveTo(AW * 0.5, y0 + H * 0.08); g.lineTo(AW * 0.12, y1); g.lineTo(AW * 0.3, y1); g.lineTo(AW * 0.5, y0 + H * 0.45); g.lineTo(AW * 0.7, y1); g.lineTo(AW * 0.88, y1); g.closePath(); g.fill();
    g.fillStyle = D.a2; g.beginPath(); g.moveTo(AW * 0.5, y0 + H * 0.5); g.lineTo(AW * 0.33, y1); g.lineTo(AW * 0.36, y1); g.lineTo(AW * 0.5, y0 + H * 0.58); g.lineTo(AW * 0.64, y1); g.lineTo(AW * 0.67, y1); g.closePath(); g.fill();
  } else if (D.art === 'wave') {
    // the trailing half in the second colour, a wavy edge
    g.beginPath(); g.moveTo(0, y1);
    for (let x = 0; x <= AW; x += 16) { const u = x / AW; g.lineTo(x, y0 + H * (0.55 + 0.16 * Math.sin(u * PI * 3))); }
    g.lineTo(AW, y1); g.closePath(); g.fill();
    g.strokeStyle = D.a2; g.lineWidth = Math.max(1.5, H * 0.035); g.beginPath();
    for (let x = 0; x <= AW; x += 16) { const u = x / AW; g.lineTo(x, y0 + H * (0.49 + 0.16 * Math.sin(u * PI * 3))); }
    g.stroke();
  } else if (D.art === 'blocks') {
    // the outer quarters in the second colour, thin stripes between
    g.fillRect(0, y0, AW * 0.24, H); g.fillRect(AW * 0.76, y0, AW * 0.24, H);
    g.fillStyle = D.a2; g.fillRect(AW * 0.25, y0, AW * 0.012, H); g.fillRect(AW * 0.738, y0, AW * 0.012, H);
  } else if (D.art === 'split') {
    // split on a slant
    g.beginPath(); g.moveTo(0, y0); g.lineTo(AW * (top ? 0.4 : 0.6), y0); g.lineTo(AW * (top ? 0.6 : 0.4), y1); g.lineTo(0, y1); g.closePath(); g.fill();
    g.fillStyle = D.a2; g.beginPath(); g.moveTo(AW * (top ? 0.4 : 0.6), y0); g.lineTo(AW * (top ? 0.42 : 0.62), y0); g.lineTo(AW * (top ? 0.62 : 0.42), y1); g.lineTo(AW * (top ? 0.6 : 0.4), y1); g.closePath(); g.fill();
  } else if (D.art === 'grad') {
    const gr = g.createLinearGradient(0, 0, AW, 0);
    gr.addColorStop(0, D.a1); gr.addColorStop(0.42, D.top); gr.addColorStop(0.58, D.top); gr.addColorStop(1, D.a1);
    g.fillStyle = gr; g.fillRect(0, y0, AW, H);
  } else if (D.art === 'stripes') {
    // the old way: the cells in turn in four colours
    const cs = [D.a1, D.a2, D.a3, D.a4];
    for (let k = 0; k < CELLS; k++) { g.fillStyle = cs[Math.floor(k / 3) % 4]; g.fillRect(k / CELLS * AW, y0, AW / CELLS + 1, H); }
  }
}
// seams: every rib a thin line; the ribs with line tabs darker; little mini-ribs at the trailing edge
function seams(g, Y, top) {
  const y0 = Y(0), y1 = Y(1), H = y1 - y0;
  for (let r = 0; r <= CELLS; r++) {
    const x = r / CELLS * AW, tab = (Math.abs(r - CELLS / 2) % 3) === 1;
    g.fillStyle = `rgba(10,12,18,${tab ? 0.34 : 0.2})`; g.fillRect(x - 0.8, Math.min(y0, y1), 1.6, Math.abs(H));
    if (r < CELLS) { g.fillStyle = 'rgba(10,12,18,0.16)'; g.fillRect(x + AW / CELLS / 2 - 0.5, Y(0.86), 1, Y(1) - Y(0.86)); }
  }
  g.fillStyle = 'rgba(10,12,18,0.25)'; g.fillRect(0, Math.min(Y(0.985), y1), AW, Math.max(1.5, Math.abs(Y(1) - Y(0.985))));
  if (top) { g.fillStyle = 'rgba(0,0,0,0.08)'; g.fillRect(0, Y(0.07), AW, Y(0.15) - Y(0.07)); }     // the nose (nylon rods in it)
}

// the cloth: nylon (sheen, sun through it, dark inside) with the atlas; design per instance (attribute) or per model (uniform)
function clothMaterial(atlas, instanced) {
  const m = nylon({ map: atlas, roughness: 0.55 }, 0.5);
  const base = m.onBeforeCompile, u = { value: designA(0) };
  m.onBeforeCompile = sh => {
    base(sh);
    sh.uniforms.uDes = u;
    sh.vertexShader = (instanced ? 'attribute float aDes;\n' : 'uniform float uDes;\n') + sh.vertexShader.replace('#include <uv_vertex>',
      `#include <uv_vertex>\n vMapUv.y = ${instanced ? 'aDes' : 'uDes'} - vMapUv.y * ${BS.toFixed(6)};`);
  };
  m.customProgramCacheKey = () => 'pgcloth' + (instanced ? 'i' : 'u');
  m.userData.des = u;
  return m;
}

// ---------------------------------------------------------------- triangles for the rig and the people, made every frame
// (bones, boxes and balls placed by points; one buffer, no index; colour per vertex)
class Tris {
  constructor(max) {
    this.p = new Float32Array(max * 3); this.n = new Float32Array(max * 3); this.c = new Float32Array(max * 3); this.k = 0; this.max = max; this.lod = 0;
    this.R = null;                                               // rotation (3x3, row-major) and origin of what comes next
    this.O = [0, 0, 0];
  }
  v(x, y, z, nx, ny, nz, col) {
    if (this.k >= this.max) return;
    const R = this.R, k = this.k++ * 3, O = this.O, p = this.p, N = this.n, C = this.c;
    if (R) {
      p[k] = R[0] * x + R[1] * y + R[2] * z + O[0]; p[k + 1] = R[3] * x + R[4] * y + R[5] * z + O[1]; p[k + 2] = R[6] * x + R[7] * y + R[8] * z + O[2];
      N[k] = R[0] * nx + R[1] * ny + R[2] * nz; N[k + 1] = R[3] * nx + R[4] * ny + R[5] * nz; N[k + 2] = R[6] * nx + R[7] * ny + R[8] * nz;
    } else { p[k] = x + O[0]; p[k + 1] = y + O[1]; p[k + 2] = z + O[2]; N[k] = nx; N[k + 1] = ny; N[k + 2] = nz; }
    C[k] = col.r; C[k + 1] = col.g; C[k + 2] = col.b;
  }
  // a bone from a to b, radius r0 at a and r1 at b, n sides, closed ends (further out fewer sides: lod)
  bone(a, b, r0, r1, col, n = 6) {
    n = Math.max(3, n - this.lod);
    const dx = b[0] - a[0], dy = b[1] - a[1], dz = b[2] - a[2], L = Math.hypot(dx, dy, dz) || 1e-6, ax = dx / L, ay = dy / L, az = dz / L;
    // two directions across
    let ux = -ay, uy = ax, uz = 0;
    if (Math.abs(az) < 0.9) { ux = ay; uy = -ax; uz = 0; const l = Math.hypot(ux, uy) || 1; ux /= l; uy /= l; }
    else { ux = 0; uy = az; uz = -ay; const l = Math.hypot(uy, uz) || 1; uy /= l; uz /= l; }
    const vx = ay * uz - az * uy, vy = az * ux - ax * uz, vz = ax * uy - ay * ux;
    const [ca, sa] = ring(n), a0x = a[0], a0y = a[1], a0z = a[2], b0x = b[0], b0y = b[1], b0z = b[2];
    let n0x = ux, n0y = uy, n0z = uz;
    for (let k = 0; k < n; k++) {
      const c1 = ca[k + 1], s1 = sa[k + 1];
      const n1x = ux * c1 + vx * s1, n1y = uy * c1 + vy * s1, n1z = uz * c1 + vz * s1;
      const A0x = a0x + n0x * r0, A0y = a0y + n0y * r0, A0z = a0z + n0z * r0, A1x = a0x + n1x * r0, A1y = a0y + n1y * r0, A1z = a0z + n1z * r0;
      const B0x = b0x + n0x * r1, B0y = b0y + n0y * r1, B0z = b0z + n0z * r1, B1x = b0x + n1x * r1, B1y = b0y + n1y * r1, B1z = b0z + n1z * r1;
      this.v(A0x, A0y, A0z, n0x, n0y, n0z, col); this.v(A1x, A1y, A1z, n1x, n1y, n1z, col); this.v(B0x, B0y, B0z, n0x, n0y, n0z, col);
      this.v(A1x, A1y, A1z, n1x, n1y, n1z, col); this.v(B1x, B1y, B1z, n1x, n1y, n1z, col); this.v(B0x, B0y, B0z, n0x, n0y, n0z, col);
      this.v(a0x, a0y, a0z, -ax, -ay, -az, col); this.v(A1x, A1y, A1z, -ax, -ay, -az, col); this.v(A0x, A0y, A0z, -ax, -ay, -az, col);
      this.v(b0x, b0y, b0z, ax, ay, az, col); this.v(B0x, B0y, B0z, ax, ay, az, col); this.v(B1x, B1y, B1z, ax, ay, az, col);
      n0x = n1x; n0y = n1y; n0z = n1z;
    }
  }
  // a box: centre c, axes X, Y, Z (unit), half sizes
  box(c, X, Y, Z, hx, hy, hz, col) {
    for (let f = 0; f < 3; f++) {
      const N = f === 0 ? X : f === 1 ? Y : Z, U = f === 0 ? Y : f === 1 ? Z : X, V = f === 0 ? Z : f === 1 ? X : Y;
      const hn = f === 0 ? hx : f === 1 ? hy : hz, hu = f === 0 ? hy : f === 1 ? hz : hx, hv = f === 0 ? hz : f === 1 ? hx : hy;
      const ux = U[0] * hu, uy = U[1] * hu, uz = U[2] * hu, vx = V[0] * hv, vy = V[1] * hv, vz = V[2] * hv;
      for (let sg = 1; sg >= -1; sg -= 2) {
        const px = c[0] + N[0] * hn * sg, py = c[1] + N[1] * hn * sg, pz = c[2] + N[2] * hn * sg, nx = N[0] * sg, ny = N[1] * sg, nz = N[2] * sg;
        const x00 = px - ux - vx, y00 = py - uy - vy, z00 = pz - uz - vz, x10 = px + ux - vx, y10 = py + uy - vy, z10 = pz + uz - vz;
        const x11 = px + ux + vx, y11 = py + uy + vy, z11 = pz + uz + vz, x01 = px - ux + vx, y01 = py - uy + vy, z01 = pz - uz + vz;
        if (sg > 0) {
          this.v(x00, y00, z00, nx, ny, nz, col); this.v(x10, y10, z10, nx, ny, nz, col); this.v(x11, y11, z11, nx, ny, nz, col);
          this.v(x00, y00, z00, nx, ny, nz, col); this.v(x11, y11, z11, nx, ny, nz, col); this.v(x01, y01, z01, nx, ny, nz, col);
        } else {
          this.v(x00, y00, z00, nx, ny, nz, col); this.v(x11, y11, z11, nx, ny, nz, col); this.v(x10, y10, z10, nx, ny, nz, col);
          this.v(x00, y00, z00, nx, ny, nz, col); this.v(x01, y01, z01, nx, ny, nz, col); this.v(x11, y11, z11, nx, ny, nz, col);
        }
      }
    }
  }
  ball(c, r, col, sy = 1, lat = 5, lon = 8) {
    if (this.lod) { lat = Math.max(2, lat - this.lod); lon = Math.max(4, lon - 2 * this.lod); }
    const U = sphere(lat, lon), W = lon + 1, cx = c[0], cy = c[1], cz = c[2], ry = r * sy;
    for (let i = 0; i < lat; i++) for (let j = 0; j < lon; j++) {
      const a = (i * W + j) * 3, b = a + W * 3, d = a + 3, e = b + 3;
      this.v(cx + U[a] * r, cy + U[a + 1] * ry, cz + U[a + 2] * r, U[a], U[a + 1], U[a + 2], col);
      this.v(cx + U[d] * r, cy + U[d + 1] * ry, cz + U[d + 2] * r, U[d], U[d + 1], U[d + 2], col);
      this.v(cx + U[b] * r, cy + U[b + 1] * ry, cz + U[b + 2] * r, U[b], U[b + 1], U[b + 2], col);
      this.v(cx + U[b] * r, cy + U[b + 1] * ry, cz + U[b + 2] * r, U[b], U[b + 1], U[b + 2], col);
      this.v(cx + U[d] * r, cy + U[d + 1] * ry, cz + U[d + 2] * r, U[d], U[d + 1], U[d + 2], col);
      this.v(cx + U[e] * r, cy + U[e + 1] * ry, cz + U[e + 2] * r, U[e], U[e + 1], U[e + 2], col);
    }
  }
}
// cos / sin round a circle of n steps, and unit spheres, made once
const RINGS = new Map(), SPHERES = new Map();
function ring(n) {
  let r = RINGS.get(n);
  if (!r) { r = [new Float32Array(n + 1), new Float32Array(n + 1)]; for (let k = 0; k <= n; k++) { r[0][k] = Math.cos(k / n * PI * 2); r[1][k] = Math.sin(k / n * PI * 2); } RINGS.set(n, r); }
  return r;
}
function sphere(lat, lon) {
  const key = lat * 100 + lon;
  let u = SPHERES.get(key);
  if (!u) {
    u = new Float32Array((lat + 1) * (lon + 1) * 3);
    for (let i = 0; i <= lat; i++) for (let j = 0; j <= lon; j++) {
      const t = i / lat * PI, f = j / lon * PI * 2, k = (i * (lon + 1) + j) * 3;
      u[k] = Math.sin(t) * Math.cos(f); u[k + 1] = Math.cos(t); u[k + 2] = Math.sin(t) * Math.sin(f);
    }
    SPHERES.set(key, u);
  }
  return u;
}

const V3 = (x = 0, y = 0, z = 0) => [x, y, z];
const add = (a, b, k = 1) => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const mix = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const nrm = a => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const col = h => new THREE.Color(h);
const CL = { skin: col('#d9a786'), glove: col('#1e1f23'), boot: col('#3a2b22'), dark: col('#1b1c20'), steel: col('#b8bcc4'), webA: col('#b8222a'), web: col('#202226'), handle: col('#ff8a1a'), visor: col('#121418') };
export const SUITS = ['#2b3a55', '#a32a2a', '#26282e', '#3f6e3a', '#d9762a', '#556070', '#1f5f9f', '#6b3b8a', '#c9b23a', '#2d2f36'].map(col);
export const HELMETS = ['#f2f2ee', '#e8452c', '#1b1d24', '#ffd21c', '#2a6fd8', '#9ad21c', '#ff7a12', '#c01e2e'].map(col);
export const HARNESS = ['#1b1c20', '#2a2c33', '#1d2d5c', '#3a3d44', '#5a1d1d'].map(col);
const LINECOL = [[col('#c41f26'), col('#f2b21a'), col('#2a62c9')], [col('#ff6a12'), col('#ff6a12'), col('#e8e2d0')], [col('#e8452c'), col('#f2d21a'), col('#f2d21a')]];
const BRAKECOL = col('#ff7a1a');

// ---------------------------------------------------------------- the near model
const NC = CELLS * 2 + 1, HALF = CELLS, NT = 13, NB = 8, NRT = NT + 1, NRB = NB + 1;
const XT = Array.from({ length: NRT }, (_, j) => Math.pow(j / NT, 1.7));
const UB = Array.from({ length: NRB }, (_, j) => Math.pow(j / NB, 1.35));
const RIBX = [0, 0.04, 0.09, 0.17, 0.28, 0.4];               // the ribs, as far as one sees into the intakes
const NST = 7;                                              // stabilo
const TABS = [1, 4, 7, 10, 13, 16, 19, 22], BRK = [6, 8, 10, 12, 14, 16, 18, 20, 22, 24];
const TB = table(NC);
const YT = XT.map(ht), YCT = XT.map(cam);

export function createNear(atlas) {
  const group = new THREE.Group(); group.rotation.order = 'YXZ';
  // ----- cloth: top skin, bottom skin, the ribs in the nose, the stabilos
  const nTop = NC * NRT, nBot = NC * NRB, RB0 = nTop + nBot, NRIB = CELLS + 1, ST0 = RB0 + NRIB * RIBX.length * 2, NV = ST0 + 2 * NST * 2;
  const P = new Float32Array(NV * 3), N = new Float32Array(NV * 3), UV = new Float32Array(NV * 2), idx = [];
  for (let i = 0; i < NC; i++) {
    const u = i / (NC - 1);
    for (let j = 0; j < NRT; j++) { const k = i * NRT + j; UV[k * 2] = u; UV[k * 2 + 1] = 0.45 * XT[j]; }
    for (let j = 0; j < NRB; j++) { const k = nTop + i * NRB + j, xb = lerp(TB.lip[i], 1, UB[j]); UV[k * 2] = u; UV[k * 2 + 1] = 0.9 - 0.45 * xb; }
  }
  for (let i = 0; i < NC - 1; i++) {
    for (let j = 0; j < NRT - 1; j++) { const a = i * NRT + j, b = a + 1, c = a + NRT, d = c + 1; idx.push(a, c, b, b, c, d); }
    for (let j = 0; j < NRB - 1; j++) { const a = nTop + i * NRB + j, b = a + 1, c = a + NRB, d = c + 1; idx.push(a, b, c, b, d, c); }
  }
  for (let r = 0; r < NRIB; r++) for (let s = 0; s < RIBX.length; s++) {
    const k = RB0 + (r * RIBX.length + s) * 2;
    UV[k * 2] = UV[k * 2 + 2] = 0.3; UV[k * 2 + 1] = UV[k * 2 + 3] = 0.96;
    if (s < RIBX.length - 1) idx.push(k, k + 1, k + 2, k + 1, k + 3, k + 2);
  }
  for (let e = 0; e < 2; e++) for (let s = 0; s < NST; s++) {
    const k = ST0 + (e * NST + s) * 2, x = lerp(0.12, 0.88, s / (NST - 1));
    UV[k * 2] = UV[k * 2 + 2] = e ? 0.995 : 0.005; UV[k * 2 + 1] = UV[k * 2 + 3] = 0.9 - 0.45 * x;
    if (s < NST - 1) idx.push(k, k + 1, k + 2, k + 1, k + 3, k + 2);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(P, 3)); geo.setAttribute('normal', new THREE.BufferAttribute(N, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(UV, 2)); geo.setIndex(idx);
  const clothMat = clothMaterial(atlas, false);
  const cloth = new THREE.Mesh(geo, clothMat); cloth.frustumCulled = false; group.add(cloth);
  // ----- lines
  const MAXL = 140, LP = new Float32Array(MAXL * 6), LC = new Float32Array(MAXL * 8);
  const lgeo = new THREE.BufferGeometry();
  lgeo.setAttribute('position', new THREE.BufferAttribute(LP, 3)); lgeo.setAttribute('color', new THREE.BufferAttribute(LC, 4));
  const lmat = new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false });
  const lines = new THREE.LineSegments(lgeo, lmat); lines.frustumCulled = false; group.add(lines);
  let nl = 0;
  const seg = (a, b, c, al) => {
    if (nl >= MAXL) return;
    const k = nl * 6, q = nl * 8; nl++;
    LP[k] = a[0]; LP[k + 1] = a[1]; LP[k + 2] = a[2]; LP[k + 3] = b[0]; LP[k + 4] = b[1]; LP[k + 5] = b[2];
    LC[q] = LC[q + 4] = c.r; LC[q + 1] = LC[q + 5] = c.g; LC[q + 2] = LC[q + 6] = c.b; LC[q + 3] = LC[q + 7] = al;
  };
  // ----- rig and people
  const TR = new Tris(7000);
  const rgeo = new THREE.BufferGeometry();
  rgeo.setAttribute('position', new THREE.BufferAttribute(TR.p, 3)); rgeo.setAttribute('normal', new THREE.BufferAttribute(TR.n, 3)); rgeo.setAttribute('color', new THREE.BufferAttribute(TR.c, 3));
  const rig = new THREE.Mesh(rgeo, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.78, metalness: 0.02 }));
  rig.frustumCulled = false; group.add(rig);

  // ----- who it is
  let who = { design: 0, tandem: false, pod: true, suit: SUITS[0], helmet: HELMETS[0], harness: HARNESS[0], suit2: SUITS[1], helmet2: HELMETS[1], lines: LINECOL[0] };
  let SC = 1, runPh = 0, lastT = 0;
  function setPilot(p) {
    who = { design: p.design, tandem: !!p.tandem, pod: !!p.pod, suit: SUITS[p.suit % SUITS.length], helmet: HELMETS[p.helmet % HELMETS.length], harness: HARNESS[p.harnessCol % HARNESS.length],
      suit2: SUITS[(p.suit + 3) % SUITS.length], helmet2: HELMETS[(p.helmet + 2) % HELMETS.length], lines: LINECOL[p.lineCol % LINECOL.length] };
    clothMat.userData.des.value = designA(p.design);
    SC = who.tandem ? 1.3 : 1;
  }

  // ----- per frame: the columns of the wing
  const OX = new Float32Array(NC), OY = new Float32Array(NC), OZ = new Float32Array(NC), NXa = new Float32Array(NC), NYa = new Float32Array(NC);
  const ANG = new Float32Array(NC), CC = new Float32Array(NC), INF = new Float32Array(NC), BR = new Float32Array(NC);
  const FG = new Float32Array(NC), XF = new Float32Array(NC), FL = new Float32Array(NC), DY = new Float32Array(NC);
  const M = new Float32Array(12), _m = new THREE.Matrix4(), _a = new THREE.Matrix4();
  let TAU = 0, CT = 1, STa = 0, CR = 0, GW = 0, SX = 0, SZ = 0, TIME = 0;
  const out = [0, 0, 0];
  // a point of the wing: column i, chord position xc (0 nose .. 1 tail), height n over the chord line; into out (root frame)
  function pt(i, xc, n, noDY) {
    const c = CC[i];
    let f = (XR - xc) * c;
    if (xc > 0.6) { const q = (xc - 0.6) / 0.4, b = BR[i] * q * q; n -= b * 0.62 * SC; f += b * 0.1 * SC; }
    const g = FG[i];
    if (g > 0 && xc < XF[i]) {
      // collapsed: the front of the cell folded under, about a point on the chord
      const ff = (XR - XF[i]) * c, fn = cam(XF[i]) * c, vn = n - fn, vf = f - ff, cg = Math.cos(g), sg = Math.sin(g);
      n = fn + vn * cg - vf * sg; f = ff + vn * sg + vf * cg;
    }
    if (TAU !== 0) {
      // tipped over about the trailing edge (lying, the wall)
      const ff = (XR - 1) * c, vf = f - ff;
      const n2 = n * CT - vf * STa; f = ff + n * STa + vf * CT; n = n2;
    }
    const fl = FL[i];
    if (fl > 0) { const ph = TIME * 23 + i * 0.9 + xc * 7; n += Math.sin(ph) * fl; f += Math.sin(ph * 1.31 + 2) * fl * 0.6; }
    const x = OX[i] + NXa[i] * n, y = OY[i] + NYa[i] * n, z = OZ[i] + f;
    let X = M[0] * x + M[1] * y + M[2] * z + M[3], Y = M[4] * x + M[5] * y + M[6] * z + M[7], Z = M[8] * x + M[9] * y + M[10] * z + M[11];
    if (!noDY && GW > 0) { Y += DY[i] + GW * (SX * X + SZ * Z); if (CR > 0) Y += CR * 0.035 * (1.6 + Math.sin(i * 0.37 + xc * 5) + 0.6 * Math.sin(i * 0.83 - xc * 9 + 1)); }
    out[0] = X; out[1] = Y; out[2] = Z;
    return out;
  }
  const topN = (i, xc) => CC[i] * (cam(xc) + TB.tr[i] * htL(xc) * INF[i]) + (i & 1 ? CC[i] * TB.tr[i] * 0.09 * pill(xc) * INF[i] : 0);
  const botN = (i, xc) => CC[i] * (cam(xc) - 0.72 * TB.tr[i] * htL(xc) * INF[i]) - (i & 1 ? CC[i] * TB.tr[i] * 0.05 * pill(xc) * INF[i] : 0);
  const put = (k, a) => { P[k * 3] = a[0]; P[k * 3 + 1] = a[1]; P[k * 3 + 2] = a[2]; };
  const cp = a => [a[0], a[1], a[2]];

  // o: { bank, lag, pitch, brL, brR, ears, coll, bar, mode, legs, speed, time, dist, ground(x, z) in this frame or null }
  function update(o) {
    const m = o.mode, time = o.time, dt = clamp(time - lastT, 0, 0.2); lastT = time; TIME = time;
    // ----- what the wing and the pilot are doing
    let arm = 0, tau = 0, gw = 0, fill = 1, crumple = 0, pack = 0, yaw = 0, bank = o.bank, ps = o.pitch, flap = 0, brk = 1;
    let pose = 'fly', lp = 0;
    if (m < 1) { arm = -PI / 2; tau = PI / 2; gw = 1; fill = 0; crumple = 1; bank = ps = 0; pose = 'stand'; brk = 0; }
    else if (m < 2) {
      lp = m - 1; pose = 'launch';
      tau = PI / 2 * (1 - smooth(0.02, 0.24, lp)); arm = -PI / 2 * (1 - smooth(0.2, 0.74, lp)); gw = 1 - smooth(0.2, 0.32, lp);
      fill = smooth(0, 0.6, lp); crumple = 1 - smooth(0, 0.2, lp); bank = 0; ps = 0.16 * Math.sin(PI * smooth(0.7, 1, lp)); brk = smooth(0.6, 0.9, lp);
    } else if (m < 3) { pose = 'fly'; }
    else if (m < 4) {
      const p3 = m - 3; pose = 'landed';
      arm = -PI / 2 * smooth(0.05, 0.55, p3); tau = PI / 2 * smooth(0.45, 0.85, p3); gw = smooth(0.35, 0.55, p3);
      fill = 1 - smooth(0.08, 0.7, p3); flap = 0.05 * (1 - p3); crumple = smooth(0.7, 1, p3); bank *= 1 - p3; ps *= 1 - p3; brk = 1 - p3;
    } else {
      const p4 = m - 4; pose = 'pack';
      arm = -PI / 2; tau = PI / 2; gw = 1; fill = 0; crumple = 1; pack = smooth(0.12, 0.95, p4); yaw = PI * smooth(0, 0.1, p4); bank = ps = 0; brk = 0;
    }
    TAU = tau; CT = Math.cos(tau); STa = Math.sin(tau); CR = crumple; GW = gw;
    // ----- the columns: bend (arc), inflation, brakes, ears, a collapse
    const ears = o.ears * (pose === 'fly' ? 1 : 0), cl = pose === 'fly' ? o.coll : 0, ac = Math.abs(cl), cs = Math.sign(cl), sc = 1 - 1.4 * ac;
    for (let i = 0; i < NC; i++) {
      const s = TB.s[i], a = Math.abs(s), sd = s >= 0 ? 1 : -1;
      let ang = TB.a0[i], inf = lerp(0.07, 1, smooth(0.45 * Math.pow(a, 1.4), 0.45 * Math.pow(a, 1.4) + 0.4, fill)), fl = flap * (0.4 + a);
      const ef = ears * smooth(0.68, 0.78, a);
      ang += ef * 2.75; inf *= 1 - 0.5 * ef; fl += ef * 0.025;
      let fg = 0, xf = 0;
      if (ac > 0.02 && sd === cs) {
        const f = smooth(sc, sc + 0.18, a) * smooth(0, 0.12, ac);
        fg = f * 2.7; xf = 0.62 - 0.2 * f; ang += f * (0.35 + 0.5 * ac); inf *= 1 - 0.55 * f; fl += f * 0.05;
      }
      ang *= 1 - 0.45 * crumple;                                              // lying, it spreads out flatter
      ANG[i] = ang; INF[i] = inf; FL[i] = fl; FG[i] = fg; XF[i] = xf;
      CC[i] = TB.c[i] * SC * (1 - 0.65 * pack);
      const w = smooth(0.1, 0.5, a) * (1 - 0.3 * smooth(0.8, 1, a));
      BR[i] = (s >= 0 ? o.brL : o.brR) * w * brk;
    }
    arc(NC, ANG, SPAN / 2 / HALF * SC * (1 - 0.88 * pack), OX, OY);
    for (let i = 0; i < NC; i++) {
      const sd = i >= HALF ? 1 : -1, an = ANG[i];
      OY[i] += HW * SC; OZ[i] = TB.z[i] * SC * (1 - 0.6 * pack);
      NXa[i] = sd * Math.sin(an); NYa[i] = Math.cos(an);
    }
    // ----- the whole wing: trim about the middle of the wing; the pendulum, the bank; on the ground the arm and gathering in
    _m.makeTranslation(0, -HW * SC, 0); _a.makeRotationX(TRIM); _m.premultiply(_a); _a.makeTranslation(0, HW * SC, 0); _m.premultiply(_a);
    _a.makeRotationX(ps + 0.07 * o.bar); _m.premultiply(_a); _a.makeRotationZ(-bank); _m.premultiply(_a);
    _a.makeRotationX(arm); _m.premultiply(_a);
    if (pack > 0) { _a.makeTranslation(0, 0, pack * (HW - 1.4) * SC); _m.premultiply(_a); }
    const e = _m.elements;
    M[0] = e[0]; M[1] = e[4]; M[2] = e[8]; M[3] = e[12]; M[4] = e[1]; M[5] = e[5]; M[6] = e[9]; M[7] = e[13]; M[8] = e[2]; M[9] = e[6]; M[10] = e[10]; M[11] = e[14];
    // on the ground: every section down on the slope
    SX = SZ = 0;
    if (gw > 0) {
      if (o.ground) {
        const g0 = o.ground(0, 0), gb = o.ground(0, -6 * SC), gl = o.ground(4.5 * SC, -4.5 * SC), gr = o.ground(-4.5 * SC, -4.5 * SC);
        SZ = clamp((g0 - gb) / (6 * SC), -0.8, 0.8); SX = clamp((gl - gr) / (9 * SC), -0.8, 0.8);
      }
      for (let i = 0; i < NC; i++) { pt(i, 1, 0, true); DY[i] = gw * (-HANG + 0.03 - out[1]); }
    }
    // ----- the skins
    for (let i = 0; i < NC; i++) {
      for (let j = 0; j < NRT; j++) put(i * NRT + j, pt(i, XT[j], topN(i, XT[j])));
      for (let j = 0; j < NRB; j++) { const xb = lerp(TB.lip[i], 1, UB[j]); put(nTop + i * NRB + j, pt(i, xb, botN(i, xb))); }
    }
    // normals of the skins: across the span x along the chord
    for (let i = 0; i < NC; i++) {
      const i0 = Math.max(0, i - 1), i1 = Math.min(NC - 1, i + 1);
      for (let sk = 0; sk < 2; sk++) {
        const nr = sk ? NRB : NRT, base = sk ? nTop : 0, sg = sk ? -1 : 1;
        for (let j = 0; j < nr; j++) {
          const j0 = Math.max(0, j - 1), j1 = Math.min(nr - 1, j + 1), A = (base + i1 * nr + j) * 3, B = (base + i0 * nr + j) * 3, C = (base + i * nr + j1) * 3, D = (base + i * nr + j0) * 3;
          const ax = P[A] - P[B], ay = P[A + 1] - P[B + 1], az = P[A + 2] - P[B + 2], bx = P[C] - P[D], by = P[C + 1] - P[D + 1], bz = P[C + 2] - P[D + 2];
          let nx = ay * bz - az * by, ny = az * bx - ax * bz, nz = ax * by - ay * bx;
          const l = sg / (Math.hypot(nx, ny, nz) || 1), k = (base + i * nr + j) * 3;
          N[k] = nx * l; N[k + 1] = ny * l; N[k + 2] = nz * l;
        }
      }
    }
    // the ribs behind the intakes, the stabilos (normal: across the span)
    for (let r = 0; r < NRIB; r++) {
      const i = r * 2, i0 = Math.max(0, i - 1), i1 = Math.min(NC - 1, i + 1), k0 = (i1 * NRT + 3) * 3, k1 = (i0 * NRT + 3) * 3;
      const tx = P[k0] - P[k1], ty = P[k0 + 1] - P[k1 + 1], tz = P[k0 + 2] - P[k1 + 2], tl = 1 / (Math.hypot(tx, ty, tz) || 1);
      const lip = TB.lip[i], t0 = topN(i, 0), b0 = botN(i, Math.max(lip, 0.001));
      for (let s = 0; s < RIBX.length; s++) {
        const x = RIBX[s], k = RB0 + (r * RIBX.length + s) * 2;
        put(k, pt(i, x, topN(i, x)));
        put(k + 1, pt(i, x, x < lip ? lerp(t0, b0, x / lip) : botN(i, x)));
        for (const q of [k, k + 1]) { N[q * 3] = tx * tl; N[q * 3 + 1] = ty * tl; N[q * 3 + 2] = tz * tl; }
      }
    }
    const stab = [[], []];
    for (let e2 = 0; e2 < 2; e2++) {
      const i = e2 ? NC - 1 : 0, sd = e2 ? 1 : -1, k0 = (i * NRT + 3) * 3, k1 = ((i - sd) * NRT + 3) * 3;
      let tx = P[k0] - P[k1], ty = P[k0 + 1] - P[k1 + 1], tz = P[k0 + 2] - P[k1 + 2];
      const tl = 1 / (Math.hypot(tx, ty, tz) || 1); tx *= tl; ty *= tl; tz *= tl;
      for (let s = 0; s < NST; s++) {
        const x = lerp(0.12, 0.88, s / (NST - 1)), yb = botN(i, x), dep = 0.36 * SC * Math.pow(Math.sin(PI * s / (NST - 1)), 0.8) * (0.25 + 0.75 * INF[i]) * (1 - pack);
        const k = ST0 + (e2 * NST + s) * 2;
        const a = cp(pt(i, x, yb)); put(k, a);
        // down from the bottom skin and a little outwards
        const sv = OX[i], svy = OY[i];
        OX[i] += sd * NYa[i] * dep * 0.25; OY[i] -= sd * NXa[i] * dep * 0.25;
        const b = cp(pt(i, x, yb - dep)); put(k + 1, b);
        OX[i] = sv; OY[i] = svy;
        if (s === 3) stab[e2] = b;
        for (const q of [k, k + 1]) { N[q * 3] = tx; N[q * 3 + 1] = ty; N[q * 3 + 2] = tz; }
      }
    }
    geo.attributes.position.needsUpdate = true; geo.attributes.normal.needsUpdate = true;

    // ----- the people and the rig
    const rho = pose === 'fly' ? bank - o.lag : 0, cy = Math.cos(yaw), sy = Math.sin(yaw), cr = Math.cos(-rho), sr = Math.sin(-rho);
    // pilot rotation: roll about z after the yaw about y (row-major)
    const RP = [cr * cy, -sr, cr * sy, sr * cy, cr, sr * sy, -sy, 0, cy];
    const toRoot = p => [RP[0] * p[0] + RP[1] * p[1] + RP[2] * p[2], RP[3] * p[0] + RP[4] * p[1] + RP[5] * p[2], RP[6] * p[0] + RP[7] * p[1] + RP[8] * p[2]];
    const toPilot = p => [RP[0] * p[0] + RP[3] * p[1] + RP[6] * p[2], RP[1] * p[0] + RP[4] * p[1] + RP[7] * p[2], RP[2] * p[0] + RP[5] * p[1] + RP[8] * p[2]];
    const KX = who.tandem ? 0.27 : 0.2;
    const K = [toRoot([-KX, 0, 0]), toRoot([KX, 0, 0])];               // carabiners (right, left)
    // ----- the tabs, the risers (their tops: where the lines start), the brake pulleys
    const tabs = [[], []];                                              // [side][row][8]
    for (let sd = 0; sd < 2; sd++) for (let rw = 0; rw < 3; rw++) {
      const L = [];
      for (const r of TABS) { const i = HALF + (sd ? 2 : -2) * r; L.push(cp(pt(i, ROWS[rw], botN(i, ROWS[rw])))); }
      tabs[sd].push(L);
    }
    const RLEN = [0.5 - 0.13 * o.bar, 0.5 - 0.13 * o.bar, 0.5 - 0.07 * o.bar, 0.5].map(v => v * SC);   // A, A', B, C
    const RZ = [0.03, 0.03, 0, -0.035];
    const tops = [[], []];
    for (let sd = 0; sd < 2; sd++) {
      for (let rr = 0; rr < 4; rr++) {
        const rw = rr === 0 || rr === 1 ? 0 : rr - 1, L = tabs[sd][rw];
        const mid = rr === 1 ? mix(L[4], L[7], 0.5) : rr === 0 ? mix(L[0], L[3], 0.5) : mix(L[0], L[7], 0.5);
        const d = nrm(sub(mid, K[sd]));
        const side = toRoot([(sd ? 1 : -1) * (rr === 1 ? 0.03 : 0), 0, RZ[rr]]);
        tops[sd].push(add(add(K[sd], d, RLEN[rr]), side));
      }
    }
    const pulley = [add(tops[0][3], toRoot([0, -0.04, -0.03])), add(tops[1][3], toRoot([0, -0.04, -0.03]))];
    // ----- where the hands are (root frame)
    const brakes = [o.brR * brk, o.brL * brk], hands = [null, null], handle = [null, null];
    for (let sd = 0; sd < 2; sd++) {
      const sx = sd ? 1 : -1, hip = toRoot([sx * 0.26, -0.28, 0.06]);
      const top = add(pulley[sd], toRoot([0, -0.12, 0.02]));
      handle[sd] = mix(top, hip, clamp(brakes[sd], 0, 1) * 0.92);
      let h = handle[sd];
      if (pose === 'fly' && ears > 0.05) h = mix(h, add(tops[sd][1], toRoot([sx * 0.12, -0.2, 0.06])), ears);
      if (pose === 'stand' || (pose === 'launch' && lp < 0.6)) h = add(tops[sd][0], toRoot([0, -0.06, 0.02]));
      if (pose === 'launch' && lp >= 0.6) h = mix(add(tops[sd][0], [0, -0.06, 0.02]), handle[sd], smooth(0.6, 0.75, lp));
      if (pose === 'landed') h = mix(handle[sd], toRoot([sx * 0.3, -0.2, -0.15]), smooth(0.3, 0.8, m - 3));
      if (pose === 'pack') h = toRoot([sx * 0.25, -0.72, 0.55]);
      hands[sd] = h;
    }
    // ----- emit the rig
    TR.k = 0; TR.lod = o.dist > 150 ? 2 : o.dist > 60 ? 1 : 0;
    const speed = o.speed || 0;
    if (pose === 'launch' || pose === 'landed' || pose === 'stand') runPh += dt * (2 + speed * 2.6);
    const run = (pose === 'launch' || pose === 'landed') ? clamp(speed / 3.2, 0, 1) : 0;
    const legsIn = who.pod ? 0 : 0.18, lf = clamp((o.legs - legsIn) / (1 - legsIn), 0, 1);
    const ctx = { pose, lp, run, ph: runPh, lf, pod: who.pod, sit: pose === 'fly' ? 1 : 0, bar: o.bar, m };
    TR.R = RP; TR.O = [0, 0, 0];
    if (who.tandem) {
      // two people on spreaders: the pilot behind and higher, the passenger in front
      const back = [0, 0.05, -0.26], front = [0, -0.2, 0.22];
      person(TR, ctx, back, hands.map(h => sub(toPilot(h), back)), who.suit, who.helmet, who.harness, false);
      const ph = [[-0.18, -0.02, 0.3], [0.2, 0.25, 0.42]];             // the passenger: one hand on a strap, the other with the camera stick
      person(TR, { ...ctx, pod: false, lf: Math.max(ctx.lf, 0.15) }, front, ph, who.suit2, who.helmet2, who.harness, true);
      for (const sx of [-1, 1]) {
        TR.bone([sx * KX, 0, 0], add(front, [sx * 0.2, 0, 0]), 0.012, 0.012, CL.steel, 4);
        TR.bone([sx * KX, 0, 0], add(back, [sx * 0.2, 0, 0]), 0.012, 0.012, CL.steel, 4);
      }
    } else person(TR, ctx, [0, 0, 0], hands.map(h => toPilot(h)), who.suit, who.helmet, who.harness, false);
    // risers, handles (root frame)
    TR.R = null;
    for (let sd = 0; sd < 2; sd++) for (let rr = 0; rr < 4; rr++) TR.bone(K[sd], tops[sd][rr], 0.011, 0.009, rr === 0 ? CL.webA : CL.web, 4);
    for (let sd = 0; sd < 2; sd++) {
      const hd = pose === 'fly' && ears > 0.5 ? handle[sd] : hands[sd];
      TR.box(hd, [1, 0, 0], [0, 1, 0], [0, 0, 1], 0.02, 0.045, 0.02, CL.handle);
      TR.ball(pulley[sd], 0.018, CL.steel, 1, 3, 4);
    }
    rgeo.setDrawRange(0, TR.k);
    rgeo.attributes.position.needsUpdate = true; rgeo.attributes.normal.needsUpdate = true; rgeo.attributes.color.needsUpdate = true;

    // ----- lines: tab -> middle -> main -> riser, three rows; the stabilo; the brake fan
    nl = 0;
    const lc = who.lines, gal = 0.5, mid = 0.75, main = 0.95;
    for (let sd = 0; sd < 2; sd++) {
      for (let rw = 0; rw < 3; rw++) {
        const T = tabs[sd][rw], c = lc[rw];
        for (let q = 0; q < 2; q++) {
          const R = rw === 0 ? (q === 1 && ears > 0.05 && pose === 'fly' ? mix(tops[sd][1], hands[sd], ears) : tops[sd][q === 1 ? 1 : 0]) : tops[sd][rw + 1];
          const J2 = [], base = q * 4;
          for (let p = 0; p < 2; p++) {
            const a = T[base + p * 2], b = T[base + p * 2 + 1], j = mix(R, mix(a, b, 0.5), 0.7);
            seg(a, j, c, gal); seg(b, j, c, gal); J2.push(j);
          }
          const J1 = mix(R, mix(J2[0], J2[1], 0.5), 0.45);
          seg(J2[0], J1, c, mid); seg(J2[1], J1, c, mid); seg(J1, R, c, main);
        }
      }
      if (stab[sd].length) seg(stab[sd], mix(tops[sd][2], stab[sd], 0.4), lc[1], mid), seg(mix(tops[sd][2], stab[sd], 0.4), tops[sd][2], lc[1], mid);
      // brakes
      const tp = [];
      for (const r of BRK) { const i = HALF + (sd ? 2 : -2) * r; tp.push(cp(pt(i, 1, botN(i, 1)))); }
      const groups = [[0, 1, 2], [3, 4, 5], [6, 7, 8, 9]], KJ = [];
      for (const G of groups) {
        let mx = [0, 0, 0]; for (const k of G) mx = add(mx, tp[k], 1 / G.length);
        const j = mix(pulley[sd], mx, 0.62); KJ.push(j);
        for (const k of G) seg(tp[k], j, BRAKECOL, gal);
      }
      const km = mix(pulley[sd], mix(mix(KJ[0], KJ[1], 0.5), KJ[2], 0.4), 0.42);
      for (const j of KJ) seg(j, km, BRAKECOL, mid);
      seg(km, pulley[sd], BRAKECOL, main); seg(pulley[sd], handle[sd], BRAKECOL, main);
    }
    lgeo.setDrawRange(0, nl * 2);
    lgeo.attributes.position.needsUpdate = true; lgeo.attributes.color.needsUpdate = true;
    lmat.opacity = clamp(34 / Math.max(1, o.dist || 30), 0.07, 1);
    lines.visible = pack < 0.9;
  }
  return { group, rig, setPilot, update, get who() { return who; } };
}

// ---------------------------------------------------------------- a person in a harness (pilot frame: hang point at o)
// ctx: pose ('stand', 'launch', 'fly', 'landed', 'pack'), lp, run (0..1), ph (stride), lf (legs out 0..1), pod, sit, bar
// hands: [right, left] targets relative to o
function person(TR, ctx, o, hands, suit, helmet, harness, passenger) {
  const { pose, run, ph, lf, pod } = ctx;
  const standing = pose !== 'fly';
  // pelvis, the direction of the back, the legs
  let pelvis, up, thigh = [[0, -1, 0], [0, -1, 0]], shin = [[0, -1, 0], [0, -1, 0]];
  if (standing) {
    const lean = pose === 'launch' ? 0.25 + 0.3 * (1 - smooth(0.4, 0.9, ctx.lp)) : pose === 'landed' ? 0.1 : 0.05;
    pelvis = [0, -0.1, 0.02];
    up = nrm([0, 1, lean]);
    for (let s = 0; s < 2; s++) {
      const a = ph + s * PI, sw = Math.sin(a) * 0.55 * run, kb = (0.15 + 0.85 * Math.max(0, Math.cos(a))) * 0.9 * run;
      thigh[s] = [0, -Math.cos(sw), Math.sin(sw)];
      shin[s] = [0, -Math.cos(sw - kb), Math.sin(sw - kb)];
    }
    if (pose === 'pack') {
      const k = smooth(4.12, 4.3, ctx.m);
      pelvis = mix(pelvis, [0, -0.45, 0], k); up = nrm(mix(up, [0, 0.62, 0.78], k));
      for (let s = 0; s < 2; s++) { thigh[s] = nrm(mix(thigh[s], [0, -0.35, 0.94], k)); shin[s] = nrm(mix(shin[s], [0, -1, -0.25], k)); }
    }
  } else {
    // seated: reclined (more in a pod); legs in the pod straight ahead, open harness knees bent; for the landing down
    const rec = lerp(pod ? 0.55 : 0.32, 0.06, lf);
    pelvis = [0, lerp(-0.33, -0.2, lf), lerp(-0.02, 0.02, lf)];
    up = [0, Math.cos(rec), -Math.sin(rec)];
    const tIn = pod ? nrm([0, 0.1, 1]) : nrm([0, 0.08, 1]), sIn = pod ? nrm([0, -0.02, 1]) : nrm([0, -1, 0.18]);
    const tOut = nrm([0, -0.78, 0.62]), sOut = nrm([0, -1, 0.06]);
    for (let s = 0; s < 2; s++) {
      const dl = Math.sin(ph * 0.5 + s) * 0.02;
      thigh[s] = nrm(add(mix(tIn, tOut, lf), [0, dl, 0])); shin[s] = nrm(mix(sIn, sOut, lf));
      if (ctx.bar > 0.05 && lf < 0.3) { shin[s] = nrm(mix(shin[s], [0, -0.3, 1], ctx.bar)); thigh[s] = nrm(mix(thigh[s], [0, 0.1, 1], ctx.bar * 0.5)); }
    }
  }
  pelvis = add(pelvis, o);
  const side = [-1, 1], fwd = nrm(cross([1, 0, 0], up));                 // ahead of the chest
  const neck = add(pelvis, up, 0.52), head = add(add(neck, up, 0.14), fwd, 0.02);
  // body
  TR.bone(add(pelvis, up, -0.04), neck, 0.15, 0.17, suit, 6);
  TR.bone(add(pelvis, [-0.1, 0, 0]), add(pelvis, [0.1, 0, 0]), 0.12, 0.12, suit, 6);
  TR.bone(neck, add(neck, up, 0.07), 0.05, 0.05, CL.skin, 5);
  TR.ball(head, 0.105, CL.skin, 1.1, 4, 6);
  TR.ball(add(add(head, up, 0.025), fwd, -0.015), 0.135, helmet, 1, 5, 8);
  TR.box(add(add(head, fwd, 0.1), up, -0.005), [1, 0, 0], up, fwd, 0.085, 0.035, 0.02, CL.visor);
  // legs
  for (let s = 0; s < 2; s++) {
    const hip = add(pelvis, [side[s] * 0.1, 0, 0]), knee = add(hip, thigh[s], 0.44), ank = add(knee, shin[s], 0.44);
    TR.bone(hip, knee, 0.075, 0.06, suit, 6); TR.bone(knee, ank, 0.058, 0.045, suit, 6);
    const foot = nrm(mix(fwd, cross(shin[s], [1, 0, 0]), 0.5));
    TR.box(add(ank, foot, 0.06), [1, 0, 0], nrm(cross(foot, [1, 0, 0])), foot, 0.045, 0.045, 0.12, CL.boot);
  }
  // arms: shoulder to the hand, the elbow out and down
  for (let s = 0; s < 2; s++) {
    const sh = add(add(neck, up, -0.05), [side[s] * 0.2, 0, 0]);
    let h = hands[s] ? add(hands[s], o) : add(pelvis, [side[s] * 0.28, 0.1, 0.15]);
    const d = sub(h, sh), L = Math.hypot(...d), a = 0.29, b = 0.27, dd = Math.min(L, a + b - 0.002), dir = nrm(d);
    h = add(sh, dir, dd);
    const x = (a * a - b * b + dd * dd) / (2 * dd), hh = Math.sqrt(Math.max(0, a * a - x * x));
    let hint = [side[s] * 0.6, -0.75, -0.2];
    hint = nrm(sub(hint, [dir[0] * dot(hint, dir), dir[1] * dot(hint, dir), dir[2] * dot(hint, dir)]));
    const el = add(add(sh, dir, x), hint, hh);
    TR.bone(sh, el, 0.055, 0.048, suit, 5); TR.bone(el, h, 0.046, 0.04, suit, 5); TR.ball(h, 0.045, CL.glove, 1, 3, 5);
    if (passenger && s === 1) TR.bone(h, add(h, nrm([0.1, 0.5, 0.9]), 0.75), 0.012, 0.012, CL.dark, 4), TR.box(add(h, nrm([0.1, 0.5, 0.9]), 0.78), [1, 0, 0], [0, 1, 0], [0, 0, 1], 0.03, 0.022, 0.02, CL.dark);
  }
  // harness: seat board under the thighs, back plate, straps to the carabiners; pod or reserve; the cockpit on a pod
  const tf = nrm(mix(thigh[0], thigh[1], 0.5)), seatF = standing ? nrm([0, -0.25, -1]) : nrm([0, tf[1] * 0.4, Math.max(0.3, tf[2])]);
  const seatU = nrm(cross(seatF, [1, 0, 0])), seatC = add(add(pelvis, seatU, -0.12), seatF, standing ? 0.0 : 0.12);
  TR.box(seatC, [1, 0, 0], seatU, seatF, 0.2, 0.035, 0.24, harness);
  const bk = nrm(cross([1, 0, 0], up));
  TR.box(add(add(pelvis, up, 0.25), bk, -0.14), [1, 0, 0], up, bk, 0.19, 0.3, 0.07, harness);
  const KX = passenger ? 0.2 : 0.2;
  for (const sx of side) {
    const k = add(o, [sx * KX, 0, 0]);
    TR.bone(k, add(add(seatC, [sx * 0.2, 0, 0]), seatF, 0.18), 0.014, 0.014, CL.dark, 4);
    TR.bone(k, add(add(seatC, [sx * 0.2, 0, 0]), seatF, -0.2), 0.014, 0.014, CL.dark, 4);
    TR.bone(k, add(add(neck, up, -0.08), [sx * 0.15, 0, 0]), 0.016, 0.016, harness, 4);
    TR.box(k, [1, 0, 0], [0, 1, 0], [0, 0, 1], 0.012, 0.045, 0.03, CL.steel);
  }
  if (pod) {
    // the pod: from the front of the seat round the legs; when the legs come out it hangs under them
    const ankM = mix(add(add(add(pelvis, [-0.1, 0, 0]), thigh[0], 0.44), shin[0], 0.44), add(add(add(pelvis, [0.1, 0, 0]), thigh[1], 0.44), shin[1], 0.44), 0.5);
    const p0 = add(seatC, seatF, 0.2), legDir = nrm(sub(ankM, p0)), len = Math.hypot(...sub(ankM, p0)) + 0.16;
    const dir = nrm(mix(legDir, [0, -0.85, 0.5], lf * 0.8)), u = nrm(cross(dir, [1, 0, 0]));
    const a = add(add(p0, dir, -0.12), u, -0.02), b = add(add(p0, dir, len), u, -0.02);
    TR.bone(a, b, lerp(0.2, 0.15, lf), lerp(0.13, 0.08, lf), harness, 8);
    const ck = add(add(p0, dir, 0.12), u, 0.16);                                                         // the cockpit on top
    TR.box(ck, [1, 0, 0], nrm(mix(u, dir, -0.4)), nrm(mix(dir, u, 0.4)), 0.13, 0.03, 0.09, CL.dark);
  } else {
    TR.box(add(seatC, seatU, -0.07), [1, 0, 0], seatU, seatF, 0.15, 0.05, 0.14, harness);              // reserve under the seat
    TR.box(add(add(seatC, seatU, -0.07), [0.12, 0, 0]), [1, 0, 0], seatU, seatF, 0.02, 0.025, 0.04, CL.handle);
  }
  if (ctx.bar > 0.05 && !standing) {
    const ft = mix(add(add(add(pelvis, [-0.1, 0, 0]), thigh[0], 0.44), shin[0], 0.47), add(add(add(pelvis, [0.1, 0, 0]), thigh[1], 0.44), shin[1], 0.47), 0.5);
    TR.bone(add(ft, [-0.2, 0, 0]), add(ft, [0.2, 0, 0]), 0.012, 0.012, CL.steel, 4);
  }
}

// ---------------------------------------------------------------- far away: all in one draw
// a plain wing (16 cells, the same prints) with a dark blob for the pilot; per instance its matrix and its design
export function createFar(atlas, max) {
  const nc = 33, h = 16, T = table(nc), ang = T.a0, X = new Float32Array(nc), Y = new Float32Array(nc);
  arc(nc, ang, SPAN / 2 / h, X, Y);
  const XTf = [0, 0.035, 0.1, 0.22, 0.4, 0.6, 0.8, 1], XBf = [0, 0.25, 0.55, 1];
  const pos = [], uv = [], idx = [];
  const ct = Math.cos(TRIM), st = Math.sin(TRIM);
  const P = (i, xc, n) => {
    const sd = i >= h ? 1 : -1, nx = sd * Math.sin(ang[i]), ny = Math.cos(ang[i]);
    let x = X[i] + nx * n, y = Y[i] + HW + ny * n, z = T.z[i] + (XR - xc) * T.c[i];
    const yy = HW + (y - HW) * ct - z * st, zz = (y - HW) * st + z * ct;
    return [x, yy, zz];
  };
  const nTop = nc * XTf.length;
  for (let i = 0; i < nc; i++) for (const xc of XTf) { pos.push(...P(i, xc, T.c[i] * (cam(xc) + T.tr[i] * ht(xc)))); uv.push(i / (nc - 1), 0.45 * xc); }
  for (let i = 0; i < nc; i++) for (const f of XBf) { const xc = lerp(T.lip[i], 1, f); pos.push(...P(i, xc, T.c[i] * (cam(xc) - 0.72 * T.tr[i] * ht(xc)))); uv.push(i / (nc - 1), 0.9 - 0.45 * xc); }
  const nt = XTf.length, nb = XBf.length;
  for (let i = 0; i < nc - 1; i++) {
    for (let j = 0; j < nt - 1; j++) { const a = i * nt + j, b = a + 1, c = a + nt, d = c + 1; idx.push(a, c, b, b, c, d); }
    for (let j = 0; j < nb - 1; j++) { const a = nTop + i * nb + j, b = a + 1, c = a + nb, d = c + 1; idx.push(a, b, c, b, d, c); }
  }
  // the pilot: a box in the harness's dark
  const b0 = pos.length / 3, bx = 0.24, by = 0.45, bz = 0.3, cy = -0.3;
  for (const [x, y, z] of [[-bx, cy - by, -bz], [bx, cy - by, -bz], [bx, cy + by, -bz], [-bx, cy + by, -bz], [-bx, cy - by, bz], [bx, cy - by, bz], [bx, cy + by, bz], [-bx, cy + by, bz]]) { pos.push(x, y, z); uv.push(0.1, 0.96); }
  for (const f of [[0, 1, 2, 3], [5, 4, 7, 6], [4, 0, 3, 7], [1, 5, 6, 2], [3, 2, 6, 7], [4, 5, 1, 0]]) idx.push(b0 + f[0], b0 + f[2], b0 + f[1], b0 + f[0], b0 + f[3], b0 + f[2]);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); geo.setIndex(idx);
  geo.computeVertexNormals();
  const des = new THREE.InstancedBufferAttribute(new Float32Array(max), 1);
  geo.setAttribute('aDes', des);
  const mesh = new THREE.InstancedMesh(geo, clothMaterial(atlas, true), max);
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage); des.setUsage(THREE.DynamicDrawUsage);
  mesh.frustumCulled = false; mesh.count = 0;
  const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _e = new THREE.Euler(0, 0, 0, 'YXZ'), _p = new THREE.Vector3(), _s = new THREE.Vector3(), _r = new THREE.Matrix4();
  let n = 0;
  return {
    mesh,
    begin() { n = 0; },
    // flying: at the hang point, heading, bank, pitch; lying (mode < 1 or >= 3): flattened on the ground behind, tilt to the slope
    add(x, y, z, hd, bank, pitch, design, scale, lying, slope, pack) {
      if (n >= max) return;
      if (lying) {
        _e.set(slope, hd, 0); _q.setFromEuler(_e); _p.set(x, y - HANG + 0.15, z);
        _m.compose(_p, _q, _s.set(scale * (1 - 0.85 * pack), scale, scale));
        _r.makeTranslation(0, 0, pack * 5); _m.multiply(_r);
        _r.makeScale(1, 0.08, 1); _m.multiply(_r);
        _r.makeRotationX(-PI / 2); _m.multiply(_r);
      } else { _e.set(pitch, hd, -bank); _q.setFromEuler(_e); _p.set(x, y, z); _m.compose(_p, _q, _s.set(scale, scale, scale)); }
      mesh.setMatrixAt(n, _m); des.array[n] = designA(design); n++;
    },
    end() { mesh.count = n; mesh.instanceMatrix.needsUpdate = true; des.needsUpdate = true; },
  };
}
