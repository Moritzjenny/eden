import * as THREE from './vendor/three.module.min.js';
import { fetchBin } from './terrain.js';
import { hash2 } from './util.js';

// ============================================================
//  Houses: every building of the official survey stands where the real one does - a box of its
//  size and direction under a gable roof in the colour its roof has on the aerial photo.
//  The walls carry a painted facade, one window bay per 3.2 m and one row per storey:
//  'chalet'  - plastered base, dark timber above with windows and balconies, sheds all timber, hotels plastered
//  'engadin' - the Engadin house: thick whitewashed stone walls, small windows of several sizes deep in
//              funnel-shaped reveals, sgraffito (frames, corner blocks, a frieze under the eaves), the round
//              arched gate on the gable, an oriel, the hay barn in timber under the same broad shallow roof
//  A map can name its churches: their nave gets tall arched windows, and a slender tower with a spire.
//  Built per map tile around the camera; the same boxes are what the pilot can hit.
// ============================================================

const lin = v => Math.pow(v / 255, 2.2);
const NONE = [], ROWS = 16, BAY = 3.2, STOREY = 2.7, PXV = 1 / (128 * ROWS);
const R_PLASTER_WIN = 0, R_TIMBER_WIN = 1, R_TIMBER = 2, R_PLASTER = 3, R_ENGADIN = 4, R_ROOF = 5, R_BALCONY = 6, R_BOARDS = 7,
  R_ENG_BIG = 8, R_ENG_TINY = 9, R_ENG_GATE = 10, R_ENG_CUORT = 11, R_ENG_DECOR = 12, R_CHURCH = 13, R_ERKER = 14, R_BELL = 15;
const WOOD = new Set([R_TIMBER_WIN, R_TIMBER, R_BALCONY, R_BOARDS]);
// v range of a row of the facade sheet (or of its pixel lines y0 .. y1, counted from the top of the row)
const VROW = (r, y0 = 0, y1 = 128) => [1 - (r + y1 / 128) / ROWS + PXV, 1 - (r + y0 / 128) / ROWS - PXV];
const FRIEZE = VROW(R_ENG_DECOR, 0, 28), QUOIN = VROW(R_ENG_DECOR, 32, 128), QU0 = 0.5 / 128, QU1 = 21.5 / 128;

// the facades: one bay wide (repeats along the wall), one row per kind of storey
function paintFacades() {
  const S = 128, c = document.createElement('canvas'); c.width = S; c.height = S * ROWS;
  const g = c.getContext('2d');
  let seed = 7;
  const rnd = () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };
  const row = (r, fn) => { g.save(); g.translate(0, r * S); g.beginPath(); g.rect(0, 0, S, S); g.clip(); fn(); g.restore(); };
  const speckle = (n, a) => { for (let i = 0; i < n; i++) { g.fillStyle = rnd() < 0.5 ? `rgba(0,0,0,${a * rnd()})` : `rgba(255,255,255,${a * rnd()})`; g.fillRect(rnd() * S, rnd() * S, 1 + rnd() * 3, 1 + rnd() * 2); } };
  const poly = (pts, col) => { g.fillStyle = col; g.beginPath(); pts.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y))); g.closePath(); g.fill(); };
  const plaster = (col, floors = true) => {
    g.fillStyle = col; g.fillRect(0, 0, S, S); speckle(260, 0.07);
    if (floors) { const gr = g.createLinearGradient(0, 0, 0, S); gr.addColorStop(0, 'rgba(0,0,0,0.10)'); gr.addColorStop(0.12, 'rgba(0,0,0,0)'); gr.addColorStop(1, 'rgba(0,0,0,0.05)'); g.fillStyle = gr; g.fillRect(0, 0, S, S); }
  };
  const LIME = '#ece6da', SGR = '#8d8778';                      // lime plaster, and the grey under it that sgraffito lays bare
  const beams = () => {                       // horizontal squared logs, sun-burnt
    for (let y = 0; y < S; y += 16) {
      const v = 0.82 + rnd() * 0.36; g.fillStyle = `rgb(${84 * v | 0},${64 * v | 0},${48 * v | 0})`; g.fillRect(0, y, S, 16);
      g.fillStyle = 'rgba(20,10,4,0.55)'; g.fillRect(0, y + 14, S, 2);
      g.fillStyle = 'rgba(255,220,170,0.10)'; g.fillRect(0, y, S, 2);
      for (let i = 0; i < 9; i++) { g.fillStyle = `rgba(30,16,8,${0.1 + rnd() * 0.16})`; g.fillRect(rnd() * S, y + 3 + rnd() * 9, 8 + rnd() * 30, 1); }
    }
  };
  const boards = () => {                      // upright boards of a barn
    for (let x = 0; x < S; x += 16) {
      const v = 0.8 + rnd() * 0.4; g.fillStyle = `rgb(${80 * v | 0},${62 * v | 0},${48 * v | 0})`; g.fillRect(x, 0, 16, S);
      g.fillStyle = 'rgba(16,8,4,0.6)'; g.fillRect(x + 14.5, 0, 1.5, S);
      for (let i = 0; i < 6; i++) { g.fillStyle = `rgba(30,16,8,${0.08 + rnd() * 0.14})`; g.fillRect(x + 2 + rnd() * 10, rnd() * S, 1, 10 + rnd() * 40); }
    }
  };
  const pane = (x, y, w, h, frame, bars) => {
    g.fillStyle = 'rgba(0,0,0,0.35)'; g.fillRect(x - 3, y - 3, w + 6, h + 7);                      // reveal
    g.fillStyle = frame; g.fillRect(x - 2, y - 2, w + 4, h + 4);
    const gr = g.createLinearGradient(x, y, x + w, y + h); gr.addColorStop(0, '#2a3a4a'); gr.addColorStop(0.45, '#15202c'); gr.addColorStop(0.5, '#4a6278'); gr.addColorStop(0.58, '#18232f'); gr.addColorStop(1, '#0e151d');
    g.fillStyle = gr; g.fillRect(x, y, w, h);
    g.fillStyle = frame;
    if (bars) { g.fillRect(x + w / 2 - 1, y, 2, h); g.fillRect(x, y + h * 0.42, w, 2); }
  };
  const shutters = (x, y, w, h, col) => { for (const sx of [x - w - 3, x + 3]) { g.fillStyle = col; g.fillRect(sx, y, w, h); g.fillStyle = 'rgba(0,0,0,0.25)'; for (let yy = y + 3; yy < y + h - 2; yy += 5) g.fillRect(sx + 1.5, yy, w - 3, 1.5); } };
  const flowers = (x, y, w) => { g.fillStyle = '#3a2a1c'; g.fillRect(x, y, w, 6); for (let i = 0; i < w / 2.2; i++) { g.fillStyle = ['#c8262c', '#e0444a', '#d9357a', '#3f7a2c', '#4c8f34'][(rnd() * 5) | 0]; g.beginPath(); g.arc(x + rnd() * w, y - 1 + rnd() * 4, 1.6 + rnd() * 1.6, 0, 6.3); g.fill(); } };
  // a window deep in a funnel of wall (the wall is a metre thick), a scratched frame around it, an iron grille
  const funnel = (x, y, w, h, o, frame, grille) => {
    g.fillStyle = '#d9d2c3'; g.fillRect(x - o, y - o, w + 2 * o, h + 2 * o);
    poly([[x - o, y - o], [x + w + o, y - o], [x + w, y], [x, y]], 'rgba(0,0,0,0.22)');
    poly([[x - o, y - o], [x, y], [x, y + h], [x - o, y + h + o]], 'rgba(0,0,0,0.12)');
    poly([[x + w + o, y - o], [x + w + o, y + h + o], [x + w, y + h], [x + w, y]], 'rgba(255,255,255,0.10)');
    poly([[x - o, y + h + o], [x + w + o, y + h + o], [x + w, y + h], [x, y + h]], 'rgba(255,255,255,0.25)');
    if (frame) {
      g.strokeStyle = SGR; g.lineWidth = 1.6; g.strokeRect(x - o - 4, y - o - 4, w + 2 * o + 8, h + 2 * o + 8);
      if (frame > 1) {
        g.strokeStyle = 'rgba(120,112,98,0.7)'; g.lineWidth = 1; g.strokeRect(x - o - 8, y - o - 8, w + 2 * o + 16, h + 2 * o + 16);
        g.fillStyle = SGR;
        for (const [cx, cy] of [[x - o - 8, y - o - 8], [x + w + o + 8, y - o - 8], [x - o - 8, y + h + o + 8], [x + w + o + 8, y + h + o + 8]]) g.fillRect(cx - 2.5, cy - 2.5, 5, 5);
      }
      if (frame > 2) { poly([[x - o - 8, y - o - 8], [x + w / 2, y - o - 19], [x + w + o + 8, y - o - 8]], 'rgba(141,135,120,0.55)'); g.fillStyle = LIME; g.beginPath(); g.arc(x + w / 2, y - o - 12, 2.4, 0, 6.3); g.fill(); }
    }
    pane(x, y, w, h, '#6b4a32', w > 20);
    if (grille) { g.fillStyle = 'rgba(18,18,20,0.85)'; for (let i = 1; i < 4; i++) { g.fillRect(x + w * i / 4 - 0.6, y, 1.2, h); g.fillRect(x, y + h * i / 4 - 0.6, w, 1.2); } }
  };
  const archPath = (cx, w, top, bottom) => { g.beginPath(); g.moveTo(cx - w / 2, bottom); g.lineTo(cx - w / 2, top + w / 2); g.arc(cx, top + w / 2, w / 2, Math.PI, 0); g.lineTo(cx + w / 2, bottom); g.closePath(); };
  // the gate: round arch, a scratched band around it, the wooden doors set back in the wall
  const gate = (w, top) => {
    plaster(LIME, false);
    archPath(64, w + 18, top - 9, S); g.fillStyle = '#d3ccbd'; g.fill(); g.strokeStyle = SGR; g.lineWidth = 1.5; g.stroke();
    archPath(64, w + 9, top - 4.5, S); g.strokeStyle = 'rgba(141,135,120,0.6)'; g.lineWidth = 1; g.stroke();
    archPath(64, w, top, S); g.fillStyle = '#2a211a'; g.fill();
    g.save(); archPath(64, w - 7, top + 5, S); g.clip();
    for (let x = 64 - w / 2; x < 64 + w / 2; x += 8) { const v = 0.8 + rnd() * 0.35; g.fillStyle = `rgb(${96 * v | 0},${70 * v | 0},${48 * v | 0})`; g.fillRect(x, 0, 8, S); g.fillStyle = 'rgba(20,10,4,0.5)'; g.fillRect(x + 7, 0, 1, S); }
    g.fillStyle = 'rgba(0,0,0,0.38)'; g.fillRect(0, top, S, 12);                              // the arch throws its shade on the doors
    g.fillStyle = 'rgba(20,12,6,0.8)'; g.fillRect(63.4, 0, 1.2, S);
    if (w > 60) { g.strokeStyle = 'rgba(20,12,6,0.75)'; g.lineWidth = 1.2; g.strokeRect(64 + 4, S - 62, 24, 62); g.fillStyle = '#1a1a1c'; g.fillRect(64 + 7, S - 34, 3, 3); }
    g.restore();
  };

  row(R_PLASTER_WIN, () => { plaster('#e2dccf'); pane(44, 36, 40, 54, '#f4f1ea', true); shutters(44, 34, 13, 58, '#3d6a4b'); shutters(101, 34, 13, 58, '#3d6a4b'); g.fillStyle = '#b9b2a4'; g.fillRect(38, 93, 52, 4); });
  row(R_TIMBER_WIN, () => { beams(); pane(42, 34, 44, 46, '#efe9dc', true); shutters(42, 33, 12, 48, '#5b2f22'); shutters(100, 33, 12, 48, '#5b2f22'); flowers(40, 86, 48); });
  row(R_TIMBER, () => { beams(); });
  row(R_PLASTER, () => { plaster('#e6e0d4', false); });
  row(R_ENGADIN, () => { plaster(LIME, false); funnel(46, 38, 32, 42, 13, 2, false); });
  row(R_ENG_BIG, () => { plaster(LIME, false); funnel(42, 42, 42, 50, 11, 3, true); });
  row(R_ENG_TINY, () => { plaster(LIME, false); funnel(66, 50, 17, 21, 10, 1, false); });
  row(R_ENG_GATE, () => { gate(88, 24); });
  row(R_ENG_CUORT, () => { gate(54, 56); });
  row(R_ENG_DECOR, () => {
    plaster(LIME, false);
    // the frieze under the eaves: a band of teeth between two lines, a dot in every gap
    g.fillStyle = SGR; g.fillRect(0, 2, S, 1.6); g.fillRect(0, 24.5, S, 1.6);
    for (let x = 0; x < S; x += 16) { poly([[x, 22], [x + 8, 7], [x + 16, 22]], 'rgba(141,135,120,0.78)'); g.fillStyle = SGR; g.beginPath(); g.arc(x + 16, 11, 2.1, 0, 6.3); g.fill(); g.beginPath(); g.arc(x, 11, 2.1, 0, 6.3); g.fill(); }
    // the corner blocks, long and short in turn (this strip is stretched over the height of the wall)
    for (let y = 32, i = 0; y < S; y += 6, i++) {
      const w = i % 2 ? 13 : 21;
      g.fillStyle = i % 2 ? '#d2cbbc' : '#c9c2b2'; g.fillRect(0, y, w, 6);
      g.fillStyle = SGR; g.fillRect(0, y + 5.2, w, 0.8); g.fillRect(w - 0.9, y, 0.9, 6);
      poly([[0, y], [w - 1, y], [0, y + 5]], 'rgba(255,255,255,0.16)');
    }
  });
  row(R_CHURCH, () => {
    plaster('#eeeae0', false);
    archPath(64, 40, 22, 96); g.fillStyle = '#d5cebf'; g.fill(); g.strokeStyle = SGR; g.lineWidth = 1.4; g.stroke();
    archPath(64, 28, 28, 92); const gr = g.createLinearGradient(50, 28, 78, 92); gr.addColorStop(0, '#31465a'); gr.addColorStop(0.5, '#141d28'); gr.addColorStop(1, '#0d131a'); g.fillStyle = gr; g.fill();
    g.save(); archPath(64, 28, 28, 92); g.clip();
    for (let i = 0; i < 26; i++) { g.fillStyle = ['rgba(190,60,50,0.5)', 'rgba(60,110,190,0.5)', 'rgba(210,170,60,0.5)', 'rgba(70,150,90,0.45)'][(rnd() * 4) | 0]; g.fillRect(50 + rnd() * 26, 30 + rnd() * 60, 3, 4); }
    g.fillStyle = 'rgba(10,10,12,0.8)'; g.fillRect(63.4, 28, 1.2, 64); for (let y = 40; y < 92; y += 10) g.fillRect(50, y, 28, 1);
    g.restore();
  });
  row(R_ERKER, () => {
    plaster(LIME, false);
    g.strokeStyle = SGR; g.lineWidth = 1.6; g.strokeRect(5, 5, S - 10, S - 10);
    pane(18, 24, 40, 72, '#6b4a32', true); pane(70, 24, 40, 72, '#6b4a32', true);
    g.fillStyle = '#b9b2a4'; g.fillRect(12, 101, 104, 5);
  });
  row(R_BELL, () => {
    plaster('#eeeae0', false);
    g.fillStyle = '#d8d1c2'; g.fillRect(0, 0, 12, S); g.fillRect(S - 12, 0, 12, S); g.fillRect(0, 2, S, 9); g.fillRect(0, 116, S, 9);
    g.fillStyle = SGR; g.fillRect(12, 0, 1, S); g.fillRect(S - 13, 0, 1, S); g.fillRect(0, 11, S, 1.2); g.fillRect(0, 115, S, 1.2);
    archPath(64, 52, 24, 106); g.fillStyle = '#cfc8b9'; g.fill();
    archPath(64, 42, 30, 104); g.fillStyle = '#121416'; g.fill();
    g.save(); archPath(64, 42, 30, 104); g.clip(); g.fillStyle = 'rgba(120,112,100,0.55)'; for (let y = 58; y < 104; y += 8) g.fillRect(0, y, S, 2.4); g.restore();
  });
  row(R_ROOF, () => {                          // courses of shingles / slabs, light: the colour comes from the photo
    g.fillStyle = '#d9d9d9'; g.fillRect(0, 0, S, S);
    for (let y = 0, k = 0; y < S; y += 16, k++) {
      for (let x = (k % 2) * 8 - 16; x < S; x += 16) { const v = 196 + rnd() * 58 | 0; g.fillStyle = `rgb(${v},${v},${v})`; g.fillRect(x, y, 15, 16); }
      const gr = g.createLinearGradient(0, y, 0, y + 16); gr.addColorStop(0, 'rgba(0,0,0,0.30)'); gr.addColorStop(0.25, 'rgba(0,0,0,0)'); gr.addColorStop(1, 'rgba(255,255,255,0.10)');
      g.fillStyle = gr; g.fillRect(0, y, S, 16);
    }
  });
  row(R_BALCONY, () => {
    beams(); pane(20, 26, 30, 62, '#efe9dc', false); pane(74, 30, 36, 40, '#efe9dc', true);
    g.fillStyle = 'rgba(0,0,0,0.45)'; g.fillRect(0, 76, S, 10);                                  // shade under the rail
    g.fillStyle = '#6a4a33'; g.fillRect(0, 70, S, 7);
    for (let x = 2; x < S; x += 8) { g.fillStyle = rnd() < 0.5 ? '#5d4130' : '#6b4b36'; g.fillRect(x, 77, 5.5, 42); }
    g.fillStyle = '#4a3324'; g.fillRect(0, 118, S, 10);
    flowers(6, 68, 116);
  });
  row(R_BOARDS, () => { boards(); });
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace; t.wrapS = THREE.RepeatWrapping; t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter; t.anisotropy = 4;
  return t;
}

export async function loadBuildings(W, T, base = 'data/', MAP = {}) {
  const { scene } = W, NX = T.NX, NY = T.NY, S = T.S15;
  let raw;
  try { raw = await fetchBin(base + 'buildings.bin'); } catch (e) { return null; }
  const dv = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
  const first = new Uint32Array(NX * NY + 1), REC = NX * NY * 2;
  for (let k = 0; k < NX * NY; k++) first[k + 1] = first[k] + dv.getUint16(k * 2, true);
  const mat = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide, map: paintFacades() });
  const ENG = MAP.houses === 'engadin';
  const posOf = (k, rec) => { const o = REC + rec * 10; return [T.CX0 + (k % NX + dv.getUint16(o, true) / 65536) * S, T.CZ0 + (((k / NX) | 0) + dv.getUint16(o + 2, true) / 65536) * S]; };
  // the churches of the map: the footprint nearest to where each nave stands
  const churchOf = new Map();
  for (const ch of MAP.churches || []) {
    let best = -1, bd = 20;
    for (let k = 0; k < NX * NY; k++) for (let rec = first[k]; rec < first[k + 1]; rec++) { const [x, z] = posOf(k, rec), d = Math.hypot(x - ch.nave[0], z - ch.nave[1]); if (d < bd) { bd = d; best = rec; } }
    if (best >= 0) churchOf.set(best, ch);
  }
  const tiles = new Map(), grid = new Map(), CELL = 64;
  const key = (x, z) => (Math.floor(z / CELL) + 4096) * 8192 + Math.floor(x / CELL) + 4096;
  let total = 0;

  function buildTile(ti, tj) {
    const k = tj * NX + ti, n = first[k + 1] - first[k];
    const P = [], N = [], C = [], U = [], I = [], boxes = [], cells = [];
    const vert = (p, nx, ny, nz, col, u, v) => { P.push(p[0], p[1], p[2]); N.push(nx, ny, nz); C.push(col[0], col[1], col[2]); U.push(u, v); };
    // does a-b-c turn the way the normal says? (faces are wound to be seen from outside)
    const turns = (a, b, c, nx, ny, nz) => { const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2]; return (uy * vz - uz * vy) * nx + (uz * vx - ux * vz) * ny + (ux * vy - uy * vx) * nz >= 0; };
    // a, b below (u0 .. u1), c, d above
    const quad = (a, b, c, d, nx, ny, nz, col, u0, v0, u1, v1) => {
      const i = P.length / 3; vert(a, nx, ny, nz, col, u0, v0); vert(b, nx, ny, nz, col, u1, v0); vert(c, nx, ny, nz, col, u1, v1); vert(d, nx, ny, nz, col, u0, v1);
      if (turns(a, b, c, nx, ny, nz)) I.push(i, i + 1, i + 2, i, i + 2, i + 3); else I.push(i, i + 2, i + 1, i, i + 3, i + 2);
    };
    const tri = (a, b, c, nx, ny, nz, col, ua, va, ub, vb, uc, vc) => {
      const i = P.length / 3; vert(a, nx, ny, nz, col, ua, va); vert(b, nx, ny, nz, col, ub, vb); vert(c, nx, ny, nz, col, uc, vc);
      if (turns(a, b, c, nx, ny, nz)) I.push(i, i + 1, i + 2); else I.push(i, i + 2, i + 1);
    };
    const addBox = b => {
      boxes.push(b);
      const R = Math.hypot(b.hx, b.hz) + 9;
      for (let cz = Math.floor((b.z - R) / CELL); cz <= Math.floor((b.z + R) / CELL); cz++) for (let cx = Math.floor((b.x - R) / CELL); cx <= Math.floor((b.x + R) / CELL); cx++) {
        const kk = (cz + 4096) * 8192 + cx + 4096;
        let a = grid.get(kk); if (!a) grid.set(kk, a = []);
        a.push(b); cells.push(kk);
      }
    };
    const [PV0, PV1] = VROW(R_PLASTER), [RV0, RV1] = VROW(R_ROOF);
    for (let q = 0; q < n; q++) {
      const rec = first[k] + q, o = REC + rec * 10, church = churchOf.get(rec);
      const x = T.CX0 + (ti + dv.getUint16(o, true) / 65536) * S, z = T.CZ0 + (tj + dv.getUint16(o + 2, true) / 65536) * S;
      const hx = dv.getUint8(o + 4) * 0.2, hz = dv.getUint8(o + 5) * 0.2, th = dv.getUint8(o + 6) / 256 * Math.PI;
      const ax = Math.cos(th), az = Math.sin(th), bx = -az, bz = ax;            // along the ridge, across it
      const at = (sx, sz, y) => [x + ax * hx * sx + bx * hz * sz, y, z + az * hx * sx + bz * hz * sz];
      let gmin = T.heightAt(x, z), gmax = gmin;
      for (const [sx, sz] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) { const p = at(sx, sz, 0), g = T.heightAt(p[0], p[2]); if (g < gmin) gmin = g; if (g > gmax) gmax = g; }
      const A = 4 * hx * hz, r1 = hash2(k * 7 + q, 91), r2 = hash2(q, k * 3 + 17), r3 = hash2(q + 311, k * 5 + 3), r4 = hash2(q * 5 + 1, k + 77), r5 = hash2(k + 13, q * 3 + 5);
      const shed = !church && A < (ENG ? 45 : 30), big = !church && A > (ENG ? 1400 : 520);      // (big: hotels, schools; in an engadin village a large footprint is mostly houses wall to wall)
      const wallH = church ? (church.turret ? 4.4 : 8.5) : A < 30 ? 2.3 : A < 80 ? 3.3 + r1 : A < 260 ? 5.0 + 2.2 * r1 + (ENG ? 1.2 : 0) : A < 600 ? 7.5 + 3 * r1 : 10 + 4 * r1;
      const pitch = church ? 0.85 : A > 900 ? 0.16 : ENG ? 0.3 + 0.1 * r2 : 0.4 + 0.14 * r2;
      const y0 = gmin - 0.5, y1 = Math.max(gmax + 2.1, (gmin + gmax) / 2 + wallH), y2 = y1 + hz * pitch;
      // the roof has its colour on the photo; where that is grass or a tree over the house, a roof colour takes its place
      let roofC = [lin(dv.getUint8(o + 7)), lin(dv.getUint8(o + 8)), lin(dv.getUint8(o + 9))];
      const lum = roofC[0] * 0.3 + roofC[1] * 0.6 + roofC[2] * 0.1, green = roofC[1] > roofC[0] * 1.06 && roofC[1] > roofC[2] * 1.06;
      if (green) roofC = ENG ? [0.20 + 0.1 * r1, 0.19 + 0.09 * r1, 0.18 + 0.08 * r1] : [0.17 + 0.1 * r1, 0.11 + 0.07 * r1, 0.08 + 0.05 * r1];
      else roofC = roofC.map(v => Math.min(1, (lum + (v - lum) * (ENG ? 0.55 : 0.8)) * 1.25));
      // what the walls are made of
      const eng = ENG && !shed && !big && !church && (A >= 120 || r3 > 0.16);       // an engadin house of plastered stone (the rest: barns)
      const plain = eng || big || !!church;                            // all plaster; otherwise timber on a plastered base
      const tw = 0.62 + 0.55 * r2, timberC = [tw, tw * (0.96 + 0.08 * r1), tw * (0.94 + 0.12 * r1)];
      const pw = 0.86 + 0.16 * r1;
      // lime white mostly; some houses in ochre, in rose, in grey
      const fam = !ENG ? [1, 0.985, 0.96] : church ? [1.06, 1.06, 1.05] : r5 < 0.6 ? [1, 0.985, 0.95] : r5 < 0.78 ? [1, 0.93, 0.78] : r5 < 0.89 ? [1, 0.87, 0.82] : [0.92, 0.92, 0.91];
      const plasterC = fam.map(v => v * pw), colOf = row => (WOOD.has(row) ? timberC : plasterC);
      const ym = shed || plain ? y0 : Math.min(y1 - 1, gmax + Math.min(1.3, wallH * 0.3));       // top of the plastered base
      const yw = church ? y0 : plain ? Math.min(y1 - 1.6, gmax + 0.3) : ym;                      // the storeys start here
      const sgraf = eng && r4 < 0.62, qm = sgraf && hz > 2.6 ? 0.45 : 0, frieze = sgraf && r1 < 0.75 ? 0.42 : 0, yTop = y1 - frieze;
      const storeys = shed || church ? 1 : Math.max(1, Math.round((yTop - yw) / STOREY));
      // the gable that looks on the street: the gate is there (engadin: where the ground is higher), or the balcony
      const gEnd = sx => T.heightAt(x + ax * hx * sx, z + az * hx * sx);
      const front = eng ? (gEnd(1) >= gEnd(-1) ? 1 : -1) : r3 < 0.5 ? -1 : 1;
      const barn = eng && hx > hz * 1.2 && A > 90 && r2 < 0.42;        // house and hay barn under one roof: the rear third is timber
      const bl = Math.max(1, Math.round((2 * hx - 2 * qm) / (church ? 3.8 : BAY))), bg = Math.max(1, Math.round((2 * hz - 2 * qm) / BAY));
      const gateBay = Math.min(bg - 1, (bg >> 1) - (bg % 2 === 0 && r4 < 0.31 ? 1 : 0));
      const cuort = eng && !barn && yw - y0 > 1.9 && yw - y0 < 3.6;    // on a slope the lower gable has the door to the cellar yard
      // what stands in bay b (of nb) of storey s of wall w (0, 1 the long walls; 2, 3 the gables at -1, +1; storey -1 is the base)
      const cell = (w, s, b, nb) => {
        const end = w === 2 ? -1 : w === 3 ? 1 : 0;
        if (s < 0) return cuort && end === -front && b === (nb >> 1) ? R_ENG_CUORT : R_PLASTER;
        if (shed) return ENG || r3 < 0.5 ? R_BOARDS : R_TIMBER;
        if (church) return end ? R_PLASTER : R_CHURCH;
        if (eng) {
          if (barn && (end ? end !== front : ((b + 0.5) / nb * 2 - 1) * front < -0.24)) return s === 0 ? R_PLASTER : R_BOARDS;
          if (end === front && s === 0 && b === gateBay) return R_ENG_GATE;
          // the windows sit where the rooms need them: one bay of a storey is odd, the rest alike
          if (b === Math.floor(hash2(rec + w * 29, s * 13 + 7) * nb * 1.7)) return hash2(rec + b, w + s * 3) < 0.55 ? R_ENG_TINY : R_PLASTER;
          return hash2(rec * 3 + w * 17, s * 5 + 41) < 0.3 ? R_ENG_BIG : R_ENGADIN;
        }
        if (big) return R_PLASTER_WIN;
        if (ENG) return R_BOARDS;
        return end === front && storeys > 1 && s === storeys - 1 ? R_BALCONY : R_TIMBER_WIN;
      };
      // a wall between two corners: the base, the storeys (bays alike are one piece), the frieze, the corner blocks
      const facade = (w, pa, pb, nx, nz, nb) => {
        const L = Math.hypot(pb[0] - pa[0], pb[2] - pa[2]), m = qm / L, pt = (t, y) => [pa[0] + (pb[0] - pa[0]) * t, y, pa[2] + (pb[2] - pa[2]) * t];
        const run = (s, ya, yc) => {
          for (let b = 0; b < nb;) {
            const row = cell(w, s, b, nb);
            let e = b + 1;
            while (e < nb && cell(w, s, e, nb) === row) e++;
            const ta = m + (1 - 2 * m) * b / nb, tb = m + (1 - 2 * m) * e / nb, [v0, v1] = VROW(row);
            quad(pt(ta, ya), pt(tb, ya), pt(tb, yc), pt(ta, yc), nx, 0, nz, colOf(row), 0, v0, e - b, v1);
            b = e;
          }
        };
        if (yw > y0) run(-1, y0, yw);
        for (let s = 0; s < storeys; s++) run(s, yw + (yTop - yw) * s / storeys, yw + (yTop - yw) * (s + 1) / storeys);
        if (frieze) quad(pt(m, yTop), pt(1 - m, yTop), pt(1 - m, y1), pt(m, y1), nx, 0, nz, plasterC, 0, FRIEZE[0], nb, FRIEZE[1]);
        if (qm) {
          quad(pt(0, y0), pt(m, y0), pt(m, y1), pt(0, y1), nx, 0, nz, plasterC, QU0, QUOIN[0], QU1, QUOIN[1]);
          quad(pt(1 - m, y0), pt(1, y0), pt(1, y1), pt(1 - m, y1), nx, 0, nz, plasterC, QU1, QUOIN[0], QU0, QUOIN[1]);
        }
      };
      for (const sz of [-1, 1]) facade(sz < 0 ? 0 : 1, at(-1, sz, 0), at(1, sz, 0), bx * sz, bz * sz, bl);
      for (const sx of [-1, 1]) {
        facade(sx < 0 ? 2 : 3, at(sx, -1, 0), at(sx, 1, 0), ax * sx, az * sx, bg);
        const grow = plain ? (barn && sx !== front ? R_BOARDS : R_PLASTER) : shed ? cell(2, 0, 0, 1) : R_TIMBER, [v0, v1] = VROW(grow), gh = hz * pitch;
        tri(at(sx, -1, y1), at(sx, 1, y1), at(sx, 0, y2), ax * sx, 0, az * sx, colOf(grow), 0, v0, bg, v0, bg / 2, v0 + (v1 - v0) * Math.min(1, gh / STOREY));
      }
      // roof with a little overhang
      const og = Math.min(0.6, hx * 0.12) / hx, oe = Math.min(ENG ? 0.5 : 0.9, hz * 0.2), l = 1 / Math.hypot(pitch, 1);
      const courses = Math.max(0.25, Math.min(1, Math.hypot(hz, hz * pitch) / 6));
      for (const sz of [-1, 1]) {
        const e = (hz + oe) / hz * sz, ye = y1 - oe * pitch;
        quad(at(-1 - og, e, ye), at(1 + og, e, ye), at(1 + og, 0, y2), at(-1 - og, 0, y2), bx * sz * pitch * l, l, bz * sz * pitch * l, roofC, 0, RV0, 2 * hx / 2.4, RV0 + (RV1 - RV0) * courses);
      }
      // chimney
      if (!shed && !church && A > 55) {
        const cx = (r1 - 0.5) * 1.1, cz = (r2 < 0.5 ? -1 : 1) * 0.38, w = 0.34, yb = y2 - hz * pitch * Math.abs(cz) - 0.3, yt = y2 + 0.55, cc = [0.62, 0.6, 0.57];
        const cp = (sx, sz, y) => { const p = at(cx, cz, y); return [p[0] + ax * w * sx + bx * w * sz, y, p[2] + az * w * sx + bz * w * sz]; };
        for (const sz of [-1, 1]) quad(cp(-1, sz, yb), cp(1, sz, yb), cp(1, sz, yt), cp(-1, sz, yt), bx * sz, 0, bz * sz, cc, 0.02, PV0, 0.03, PV0 + 0.004);
        for (const sx of [-1, 1]) quad(cp(sx, -1, yb), cp(sx, 1, yb), cp(sx, 1, yt), cp(sx, -1, yt), ax * sx, 0, az * sx, cc, 0.02, PV0, 0.03, PV0 + 0.004);
        quad(cp(-1, -1, yt), cp(1, -1, yt), cp(1, 1, yt), cp(-1, 1, yt), 0, 1, 0, [0.2, 0.2, 0.2], 0.02, PV0, 0.03, PV0 + 0.004);
      }
      // the oriel: a small bay window on the street gable, to look up and down the lane
      if (eng && storeys > 1 && bg > 1 && A > 90 && r5 > 0.3 && hash2(rec, 977) < 0.42) {
        const eb = gateBay > 0 ? gateBay - 1 : 1, sc = ((eb + 0.5) / bg * 2 - 1) * (1 - qm / hz), wz = 0.85 / hz, d = 0.6 / hx;
        const ya = yw + (yTop - yw) / storeys + 0.5, yb = Math.min(yTop - 0.3, ya + 1.9), [ev0, ev1] = VROW(R_ERKER);
        const E = (su, sz, y) => at(front * (1 + su), sz, y), fx = ax * front, fz = az * front;
        quad(E(d, sc - wz, ya), E(d, sc + wz, ya), E(d, sc + wz, yb), E(d, sc - wz, yb), fx, 0, fz, plasterC, 0, ev0, 1, ev1);
        for (const ss of [-1, 1]) quad(E(0, sc + ss * wz, ya), E(d, sc + ss * wz, ya), E(d, sc + ss * wz, yb), E(0, sc + ss * wz, yb), bx * ss, 0, bz * ss, plasterC, 0.4, PV0, 0.6, PV1);
        quad(E(0, sc - wz * 1.1, yb + 0.4), E(0, sc + wz * 1.1, yb + 0.4), E(d * 1.25, sc + wz * 1.1, yb), E(d * 1.25, sc - wz * 1.1, yb), fx * 0.5, 0.86, fz * 0.5, roofC, 0, RV0, 0.7, RV0 + (RV1 - RV0) * 0.2);
        quad(E(0, sc - wz * 0.5, ya - 0.5), E(0, sc + wz * 0.5, ya - 0.5), E(d, sc + wz, ya), E(d, sc - wz, ya), fx * 0.64, -0.77, fz * 0.64, plasterC.map(v => v * 0.8), 0.4, PV0, 0.6, PV1);
      }
      // the tower of a church: a slender shaft, the bell storey, a spire (a chapel carries a turret on its ridge)
      if (church) {
        const turret = !!church.turret, half = turret ? 0.85 : 2.3, total = turret ? 5.6 : church.h || 44;
        let la = turret ? hx * 0.62 : 0, lc = 0;
        if (!turret) { const dx = church.tower[0] - x, dz = church.tower[1] - z, sv = dx * bx + dz * bz; la = Math.max(-hx + half, Math.min(hx - half, dx * ax + dz * az)); lc = (sv < 0 ? -1 : 1) * (hz + half - 0.4); }
        const cx = x + ax * la + bx * lc, cz = z + az * la + bz * lc, yb = turret ? y2 - 0.8 : y0, yt = yb + total * (turret ? 0.5 : 0.66), bell = turret ? 1.5 : Math.min(4.6, total * 0.11), spire = yb + total;
        const tp = (sx, sz, y) => [cx + ax * half * sx + bx * half * sz, y, cz + az * half * sx + bz * half * sz], [bv0, bv1] = VROW(R_BELL), white = plasterC;
        const side = (pa, pb, nx, nz) => {
          quad([pa[0], yb, pa[2]], [pb[0], yb, pb[2]], [pb[0], yt - bell, pb[2]], [pa[0], yt - bell, pa[2]], nx, 0, nz, white, 0.3, PV0, 0.7, PV1);
          quad([pa[0], yt - bell, pa[2]], [pb[0], yt - bell, pb[2]], [pb[0], yt, pb[2]], [pa[0], yt, pa[2]], nx, 0, nz, white, 0, bv0, 1, bv1);
        };
        for (const sz of [-1, 1]) side(tp(-1, sz, 0), tp(1, sz, 0), bx * sz, bz * sz);
        for (const sx of [-1, 1]) side(tp(sx, -1, 0), tp(sx, 1, 0), ax * sx, az * sx);
        quad(tp(-1.12, -1.12, yt), tp(1.12, -1.12, yt), tp(1.12, 1.12, yt), tp(-1.12, 1.12, yt), 0, 1, 0, [0.5, 0.49, 0.46], 0.3, PV0, 0.7, PV1);
        const sc = [0.17, 0.165, 0.16], R = 1.2, hs = spire - yt, apex = [cx, spire, cz];
        for (let i = 0; i < 8; i++) {
          const a0 = (i + 0.5) * Math.PI / 4, a1 = (i + 1.5) * Math.PI / 4, am = (a0 + a1) / 2, p0 = tp(Math.cos(a0) * R, Math.sin(a0) * R, yt), p1 = tp(Math.cos(a1) * R, Math.sin(a1) * R, yt);
          const ox = ax * Math.cos(am) + bx * Math.sin(am), oz = az * Math.cos(am) + bz * Math.sin(am), nl = Math.hypot(hs, half * R);
          tri(p0, p1, apex, ox * hs / nl, half * R / nl, oz * hs / nl, sc, 0, RV0, 0.5, RV0, 0.25, RV1);
        }
        addBox({ x: cx, z: cz, c: ax, s: -az, hx: half + 0.3, hz: half + 0.3, y: yb + (yt - yb + hs * 0.55) / 2, hy: (yt - yb + hs * 0.55) / 2, kind: turret ? 'Kirche' : 'Kirchturm', id: 't' + rec });
      }
      addBox({ x, z, c: ax, s: -az, hx: hx + 0.3, hz: hz + 0.4, y: (y0 + y2) / 2, hy: (y2 - y0) / 2, kind: church ? 'Kirche' : 'Haus', id: 'h' + k + '_' + q });
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(N, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(C, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(U, 2));
    g.setIndex(P.length / 3 > 65535 ? new THREE.Uint32BufferAttribute(I, 1) : new THREE.Uint16BufferAttribute(I, 1));
    g.computeBoundingSphere();
    const mesh = new THREE.Mesh(g, mat);
    mesh.matrixAutoUpdate = false;
    scene.add(mesh);
    total += n;
    return { mesh, boxes, cells, n };
  }
  function drop(t) {
    scene.remove(t.mesh); t.mesh.geometry.dispose(); total -= t.n;
    for (const kk of t.cells) { const a = grid.get(kk); if (a) { const f = a.filter(b => !t.boxes.includes(b)); if (f.length) grid.set(kk, f); else grid.delete(kk); } }
  }

  let frame = 0, range = 2600;
  return {
    count: first[NX * NY],
    stats: () => ({ houses: total }),
    setRange(r) { range = r; },
    boxesNear: (x, z) => grid.get(key(x, z)) || NONE,
    update(cam) {
      if (frame++ % 6) return;
      const i0 = Math.max(0, Math.floor((cam.x - range - T.CX0) / S)), i1 = Math.min(NX - 1, Math.floor((cam.x + range - T.CX0) / S));
      const j0 = Math.max(0, Math.floor((cam.z - range - T.CZ0) / S)), j1 = Math.min(NY - 1, Math.floor((cam.z + range - T.CZ0) / S));
      let todo = -1, td = 1e9;
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
        const k = j * NX + i;
        if (first[k + 1] === first[k]) continue;
        const d = Math.hypot(T.CX0 + (i + 0.5) * S - cam.x, T.CZ0 + (j + 0.5) * S - cam.z);
        const t = tiles.get(k);
        if (t) t.seen = frame;
        else if (d < range && d < td) { const f = T.fine[k]; if (f && f.state === 2) { td = d; todo = k; } }
      }
      if (todo >= 0) { const t = buildTile(todo % NX, (todo / NX) | 0); t.seen = frame; tiles.set(todo, t); }
      if (frame % 120 === 1) for (const [k, t] of tiles) if (frame - t.seen > 240) { drop(t); tiles.delete(k); }
    },
  };
}
