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
//
//  Where a map has models.bin (tools/bake_models.py), a village stands as it is built: the solid of every
//  building from swissBUILDINGS3D (its outline, its roof planes with their overhang, its true height, the
//  church tower with its spire), each roof plane in its colour on the aerial photo. What the walls show
//  follows from what is known of the house: how old it is (the old national maps), which wall looks on the
//  street (the gate is there), and for the houses named in tools/houses.py what they are and their colour.
// ============================================================

const lin = v => Math.pow(v / 255, 2.2);
const NONE = [], ROWS = 24, BAY = 3.2, STOREY = 2.7, PXV = 1 / (128 * ROWS);
const R_PLASTER_WIN = 0, R_TIMBER_WIN = 1, R_TIMBER = 2, R_PLASTER = 3, R_ENGADIN = 4, R_ROOF = 5, R_BALCONY = 6, R_BOARDS = 7,
  R_ENG_BIG = 8, R_ENG_TINY = 9, R_ENG_GATE = 10, R_ENG_CUORT = 11, R_ENG_DECOR = 12, R_CHURCH = 13, R_ERKER = 14, R_BELL = 15,
  R_MOD_WIN = 16, R_MOD_BALC = 17, R_SHUT_WIN = 18, R_STONE = 19, R_HALL = 20, R_GARAGE = 21, R_DOOR = 22, R_ARMS = 23;
const WOOD = new Set([R_TIMBER_WIN, R_TIMBER, R_BALCONY, R_BOARDS]);
// what a house of a village model is (tools/houses.py has the same list)
const ST = { rule: 0, engadin: 1, patrician: 2, hotel: 3, modern: 4, barn: 5, shed: 6, church: 7, tower: 8, chapel: 9, stone: 10, hall: 11, villa: 12, keep: 13, chalet: 14 };
const LIME_LIN = [lin(236), lin(230), lin(218)];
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
  // a house of today in the manner of the valley: smooth lime plaster, a wide window in a plain scratched frame
  row(R_MOD_WIN, () => {
    plaster(LIME, false);
    g.strokeStyle = 'rgba(141,135,120,0.75)'; g.lineWidth = 1.4; g.strokeRect(31, 33, 66, 62);
    g.fillStyle = '#d9d2c3'; g.fillRect(35, 37, 58, 54);
    pane(40, 42, 48, 44, '#7a5a40', true);
    g.fillStyle = '#b9b2a4'; g.fillRect(34, 92, 60, 3);
  });
  // its sunny side: a glazed door on a balcony of larch boards
  row(R_MOD_BALC, () => {
    plaster(LIME, false);
    pane(16, 26, 34, 70, '#7a5a40', false); pane(66, 34, 44, 46, '#7a5a40', true);
    g.fillStyle = 'rgba(0,0,0,0.40)'; g.fillRect(0, 84, S, 9);
    g.fillStyle = '#7b5a40'; g.fillRect(0, 78, S, 6);
    for (let x = 1; x < S; x += 9) { g.fillStyle = rnd() < 0.5 ? '#6a4c36' : '#7a5940'; g.fillRect(x, 84, 7, 36); }
    g.fillStyle = '#4f3827'; g.fillRect(0, 119, S, 9);
  });
  // a villa or a school of 1900: tall windows with wooden shutters
  row(R_SHUT_WIN, () => { plaster('#e9e4d8'); pane(46, 34, 36, 56, '#f1ede4', true); shutters(46, 32, 12, 60, '#6b4b36'); shutters(97, 32, 12, 60, '#6b4b36'); g.fillStyle = '#b9b2a4'; g.fillRect(40, 93, 48, 4); });
  // rubble masonry, the joints pointed with lime (old towers, the sides of a chapel)
  row(R_STONE, () => {
    g.fillStyle = '#b3aa9a'; g.fillRect(0, 0, S, S);
    for (let y = 0; y < S; y += 10) for (let x = -8 + (rnd() * 8 | 0); x < S; ) {
      const w = 9 + rnd() * 14, h = 7 + rnd() * 3, v = 0.72 + rnd() * 0.36, t = rnd();
      g.fillStyle = `rgb(${150 * v + 18 * t | 0},${142 * v + 6 * t | 0},${128 * v | 0})`;
      g.fillRect(x + 1, y + rnd() * 2, w - 2, h); g.fillRect(x, y + 1 + rnd(), w, h - 2);
      x += w + 1.5 + rnd() * 2;
    }
    speckle(200, 0.08);
  });
  // a hall: panels, a band of windows under the eaves
  row(R_HALL, () => {
    g.fillStyle = '#d8d6d0'; g.fillRect(0, 0, S, S); speckle(120, 0.04);
    g.fillStyle = 'rgba(0,0,0,0.16)'; for (let x = 0; x < S; x += 32) g.fillRect(x, 0, 1.2, S);
    const gr = g.createLinearGradient(0, 14, S, 44); gr.addColorStop(0, '#31465a'); gr.addColorStop(0.5, '#1a2633'); gr.addColorStop(1, '#3a5066');
    g.fillStyle = '#8b8d8e'; g.fillRect(0, 12, S, 34); g.fillStyle = gr; g.fillRect(0, 15, S, 28);
    g.fillStyle = '#8b8d8e'; for (let x = 0; x < S; x += 32) g.fillRect(x, 12, 2, 34);
  });
  // a garage in the base of the house
  row(R_GARAGE, () => {
    plaster(LIME, false);
    g.fillStyle = 'rgba(0,0,0,0.35)'; g.fillRect(17, 37, 94, 91);
    g.fillStyle = '#6f5440'; g.fillRect(20, 40, 88, 88);
    for (let y = 40; y < S; y += 11) { g.fillStyle = 'rgba(20,10,4,0.45)'; g.fillRect(20, y + 9.5, 88, 1.5); g.fillStyle = 'rgba(255,220,170,0.08)'; g.fillRect(20, y, 88, 1.5); }
  });
  // a door in a round arch of cut stone (church, chapel, the entrance of a hotel)
  row(R_DOOR, () => {
    plaster(LIME, false);
    archPath(64, 56, 28, S); g.fillStyle = '#bdb5a5'; g.fill(); g.strokeStyle = SGR; g.lineWidth = 1.3; g.stroke();
    archPath(64, 42, 36, S); g.fillStyle = '#2a211a'; g.fill();
    g.save(); archPath(64, 37, 40, S); g.clip();
    for (let x = 44; x < 84; x += 7) { const v = 0.8 + rnd() * 0.35; g.fillStyle = `rgb(${92 * v | 0},${64 * v | 0},${42 * v | 0})`; g.fillRect(x, 0, 7, S); g.fillStyle = 'rgba(20,10,4,0.5)'; g.fillRect(x + 6, 0, 1, S); }
    g.fillStyle = 'rgba(0,0,0,0.35)'; g.fillRect(0, 36, S, 12); g.fillStyle = 'rgba(20,12,6,0.8)'; g.fillRect(63.4, 0, 1.2, S);
    g.restore();
  });
  // the front of an old inn: a window, and beside it a painted coat of arms
  row(R_ARMS, () => {
    plaster(LIME, false); funnel(22, 40, 30, 42, 11, 2, false);
    const shield = (x, y, w, h, a, b) => {
      g.beginPath(); g.moveTo(x, y); g.lineTo(x + w, y); g.lineTo(x + w, y + h * 0.55); g.quadraticCurveTo(x + w, y + h * 0.9, x + w / 2, y + h); g.quadraticCurveTo(x, y + h * 0.9, x, y + h * 0.55); g.closePath();
      g.fillStyle = a; g.fill(); g.strokeStyle = '#4a3a2a'; g.lineWidth = 1.4; g.stroke();
      g.fillStyle = b; g.fillRect(x + w * 0.4, y + h * 0.14, w * 0.2, h * 0.62); g.fillRect(x + w * 0.16, y + h * 0.36, w * 0.68, h * 0.18);
    };
    g.strokeStyle = 'rgba(150,110,60,0.8)'; g.lineWidth = 2; g.beginPath(); g.ellipse(94, 62, 21, 26, 0, 0, 6.3); g.stroke();
    shield(80, 42, 28, 38, '#b3312b', '#f1ede4');
  });
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace; t.wrapS = THREE.RepeatWrapping; t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter; t.anisotropy = 4;
  return t;
}

// roofs of the village models: courses of slabs or sheet, light (the colour comes from the photo), tiling both ways
function paintRoof() {
  const S = 128, c = document.createElement('canvas'); c.width = c.height = S;
  const g = c.getContext('2d');
  let seed = 11; const rnd = () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };
  g.fillStyle = '#d6d6d6'; g.fillRect(0, 0, S, S);
  for (let y = 0; y < S; y += 16) {
    for (let x = -(rnd() * 24 | 0); x < S;) { const w = 20 + (rnd() * 26 | 0), v = 224 + rnd() * 26 | 0; g.fillStyle = `rgb(${v},${v},${v})`; g.fillRect(x, y, w - 1, 16); x += w; }
    const gr = g.createLinearGradient(0, y, 0, y + 16); gr.addColorStop(0, 'rgba(255,255,255,0.07)'); gr.addColorStop(0.7, 'rgba(0,0,0,0)'); gr.addColorStop(1, 'rgba(0,0,0,0.17)');
    g.fillStyle = gr; g.fillRect(0, y, S, 16);
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter; t.anisotropy = 4;
  return t;
}

// a convex polygon [s, y, s, y, ...] cut to a rectangle (Sutherland-Hodgman)
function clipRect(poly, sa, sb, ya, yb) {
  let a = poly;
  for (let e = 0; e < 4 && a.length; e++) {
    const b = [], n = a.length, ax = e < 2 ? 0 : 1, lim = e === 0 ? sa : e === 1 ? sb : e === 2 ? ya : yb, sg = e & 1 ? -1 : 1;
    for (let i = 0; i < n; i += 2) {
      const j = (i + 2) % n, p = a[i + ax], q = a[j + ax], pin = sg * (p - lim) >= 0, qin = sg * (q - lim) >= 0;
      if (pin) b.push(a[i], a[i + 1]);
      if (pin !== qin) { const t = (lim - p) / (q - p); b.push(a[i] + (a[j] - a[i]) * t, a[i + 1] + (a[j + 1] - a[i + 1]) * t); }
    }
    a = b;
  }
  return a;
}
const polyArea = a => { let s = 0; for (let i = 0, n = a.length; i < n; i += 2) { const j = (i + 2) % n; s += a[i] * a[j + 1] - a[j] * a[i + 1]; } return Math.abs(s) / 2; };

// models.bin (see tools/bake_models.py): which boxes the solids replace, and where each tile's solids start
function parseModels(raw, NT) {
  const dv = new DataView(raw.buffer, raw.byteOffset, raw.byteLength), ns = dv.getUint32(0, true), skip = new Set();
  for (let i = 0; i < ns; i++) skip.add(dv.getUint32(4 + 4 * i, true));
  let o = 4 + 4 * ns;
  const cnt = new Uint16Array(NT), start = new Uint32Array(NT);
  for (let k = 0; k < NT; k++) cnt[k] = dv.getUint16(o + 2 * k, true);
  o += 2 * NT;
  for (let k = 0; k < NT; k++) {
    start[k] = o;
    for (let q = 0; q < cnt[k]; q++) {
      const nv = dv.getUint16(o + 14, true), nr = dv.getUint8(o + 16), nw = dv.getUint8(o + 17), nb = dv.getUint8(o + 18), isz = nv <= 256 ? 1 : 2;
      o += 19 + nv * 6;
      for (let i = 0; i < nr; i++) o += 5 + dv.getUint16(o + 3, true) * 3 * isz;
      for (let i = 0; i < nw; i++) o += 2 + dv.getUint16(o, true) * 3 * isz;
      o += nb * 11;
    }
  }
  // one solid, and where the next begins
  const read = o => {
    const m = { u: dv.getUint16(o, true), v: dv.getUint16(o + 2, true), y0: dv.getUint16(o + 4, true) / 10, kind: dv.getUint8(o + 6), style: dv.getUint8(o + 7),
      wall: [dv.getUint8(o + 8), dv.getUint8(o + 9), dv.getUint8(o + 10)], age: dv.getUint8(o + 11), front: dv.getUint8(o + 12), flags: dv.getUint8(o + 13), roofs: [], walls: [], boxes: [] };
    const nv = dv.getUint16(o + 14, true), nr = dv.getUint8(o + 16), nw = dv.getUint8(o + 17), nb = dv.getUint8(o + 18), wide = nv > 256;
    o += 19;
    m.V = new Float32Array(nv * 3);
    for (let i = 0; i < nv * 3; i++, o += 2) m.V[i] = dv.getInt16(o, true) * 0.02;
    const idx = n => { const a = new Uint16Array(n); for (let i = 0; i < n; i++) { a[i] = wide ? dv.getUint16(o, true) : dv.getUint8(o); o += wide ? 2 : 1; } return a; };
    for (let i = 0; i < nr; i++) { const c = [dv.getUint8(o), dv.getUint8(o + 1), dv.getUint8(o + 2)], nt = dv.getUint16(o + 3, true); o += 5; m.roofs.push({ c, t: idx(nt * 3) }); }
    for (let i = 0; i < nw; i++) { const nt = dv.getUint16(o, true); o += 2; m.walls.push(idx(nt * 3)); }
    for (let i = 0; i < nb; i++, o += 11) m.boxes.push({ x: dv.getInt16(o, true) * 0.05, z: dv.getInt16(o + 2, true) * 0.05, hx: dv.getUint16(o + 4, true) * 0.05, hz: dv.getUint16(o + 6, true) * 0.05, th: dv.getUint8(o + 8) / 256 * Math.PI, top: dv.getUint16(o + 9, true) * 0.05 });
    m.next = o;
    return m;
  };
  return { skip, cnt, start, read };
}

export async function loadBuildings(W, T, base = 'data/', MAP = {}) {
  const { scene } = W, NX = T.NX, NY = T.NY, S = T.S15;
  let raw, MOD = null;
  try { raw = await fetchBin(base + 'buildings.bin'); } catch (e) { return null; }
  if (MAP.models) try { MOD = parseModels(await fetchBin(base + 'models.bin'), NX * NY); } catch (e) {}
  const dv = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
  const first = new Uint32Array(NX * NY + 1), REC = NX * NY * 2;
  for (let k = 0; k < NX * NY; k++) first[k + 1] = first[k] + dv.getUint16(k * 2, true);
  const mat = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide, map: paintFacades() });
  const roofMat = MOD ? new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide, map: paintRoof() }) : null;
  const ENG = MAP.houses === 'engadin';
  const posOf = (k, rec) => { const o = REC + rec * 10; return [T.CX0 + (k % NX + dv.getUint16(o, true) / 65536) * S, T.CZ0 + (((k / NX) | 0) + dv.getUint16(o + 2, true) / 65536) * S]; };
  // the churches of the map: the footprint nearest to where each nave stands
  const churchOf = new Map();
  for (const ch of MAP.churches || []) {
    let best = -1, bd = 20;
    for (let k = 0; k < NX * NY; k++) for (let rec = first[k]; rec < first[k + 1]; rec++) { if (MOD && MOD.skip.has(rec)) continue; const [x, z] = posOf(k, rec), d = Math.hypot(x - ch.nave[0], z - ch.nave[1]); if (d < bd) { bd = d; best = rec; } }
    if (best >= 0) churchOf.set(best, ch);
  }
  const tiles = new Map(), grid = new Map(), CELL = 64;
  const key = (x, z) => (Math.floor(z / CELL) + 4096) * 8192 + Math.floor(x / CELL) + 4096;
  let total = 0;
  const [PV0, PV1] = VROW(R_PLASTER), [RV0, RV1] = VROW(R_ROOF);

  // what a tile is built into: the walls (one mesh, the facade sheet), the roofs of the models (another), the boxes
  function builder() {
    const mesh = () => ({ P: [], N: [], C: [], U: [], I: [] });
    const B = { w: mesh(), r: mesh(), boxes: [], cells: [], n: 0 };
    const vert = (M, p, nx, ny, nz, col, u, v) => { M.P.push(p[0], p[1], p[2]); M.N.push(nx, ny, nz); M.C.push(col[0], col[1], col[2]); M.U.push(u, v); };
    // does a-b-c turn the way the normal says? (faces are wound to be seen from outside)
    const turns = (a, b, c, nx, ny, nz) => { const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2]; return (uy * vz - uz * vy) * nx + (uz * vx - ux * vz) * ny + (ux * vy - uy * vx) * nz >= 0; };
    // a, b below (u0 .. u1), c, d above
    B.quad = (a, b, c, d, nx, ny, nz, col, u0, v0, u1, v1, M = B.w) => {
      const i = M.P.length / 3; vert(M, a, nx, ny, nz, col, u0, v0); vert(M, b, nx, ny, nz, col, u1, v0); vert(M, c, nx, ny, nz, col, u1, v1); vert(M, d, nx, ny, nz, col, u0, v1);
      if (turns(a, b, c, nx, ny, nz)) M.I.push(i, i + 1, i + 2, i, i + 2, i + 3); else M.I.push(i, i + 2, i + 1, i, i + 3, i + 2);
    };
    B.tri = (a, b, c, nx, ny, nz, col, ua, va, ub, vb, uc, vc, M = B.w) => {
      const i = M.P.length / 3; vert(M, a, nx, ny, nz, col, ua, va); vert(M, b, nx, ny, nz, col, ub, vb); vert(M, c, nx, ny, nz, col, uc, vc);
      if (turns(a, b, c, nx, ny, nz)) M.I.push(i, i + 1, i + 2); else M.I.push(i, i + 2, i + 1);
    };
    B.addBox = b => {
      B.boxes.push(b);
      const R = Math.hypot(b.hx, b.hz) + 9;
      for (let cz = Math.floor((b.z - R) / CELL); cz <= Math.floor((b.z + R) / CELL); cz++) for (let cx = Math.floor((b.x - R) / CELL); cx <= Math.floor((b.x + R) / CELL); cx++) {
        const kk = (cz + 4096) * 8192 + cx + 4096;
        let a = grid.get(kk); if (!a) grid.set(kk, a = []);
        a.push(b); B.cells.push(kk);
      }
    };
    return B;
  }

  // ---------------- a building of the survey: a box under a gable roof
  function buildBox(B, ti, tj, q) {
    const { quad, tri, addBox } = B, k = tj * NX + ti;
    {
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
  }

  // ---------------- a building of a village model: its solid
  const SUN = [0.34, 0.94];                                  // where the balconies look: south, a little east (x east, z south)
  function buildModel(B, ti, tj, q, m) {
    const { quad, tri, addBox } = B, k = tj * NX + ti, rec = k * 4099 + q * 7 + 13;
    const x = T.CX0 + (ti + m.u / 65536) * S, z = T.CZ0 + (tj + m.v / 65536) * S, V = m.V, nv = V.length / 3;
    const X = new Float32Array(nv), Y = new Float32Array(nv), Z = new Float32Array(nv);
    let gmin = 1e9, gmax = -1e9, yMax = -1e9;
    for (let i = 0; i < nv; i++) {
      X[i] = x + V[3 * i]; Y[i] = m.y0 + V[3 * i + 1]; Z[i] = z + V[3 * i + 2];
      if (V[3 * i + 1] < 0.3) { const g = T.heightAt(X[i], Z[i]); if (g < gmin) gmin = g; if (g > gmax) gmax = g; }
      if (Y[i] > yMax) yMax = Y[i];
    }
    if (gmin > 1e8) gmin = gmax = T.heightAt(x, z);
    const yBot = Math.min(m.y0, gmin) - 0.5;
    for (let i = 0; i < nv; i++) if (V[3 * i + 1] < 0.3) Y[i] = yBot;                // the walls go into the ground
    const r1 = hash2(rec, 91), r2 = hash2(q, k * 3 + 17), r3 = hash2(q + 311, k * 5 + 3), r4 = hash2(q * 5 + 1, k + 77), r5 = hash2(k + 13, q * 3 + 5);
    let A = 0; for (const b of m.boxes) A += 4 * b.hx * b.hz;

    // ---- the walls, each in its plane: direction, length, where its top is lowest (the eaves) and highest (a gable)
    const walls = [];
    for (const t of m.walls) {
      let nx = 0, nz = 0;
      for (let i = 0; i < t.length; i += 3) {
        const a = t[i], b = t[i + 1], c = t[i + 2], ux = X[b] - X[a], uy = Y[b] - Y[a], uz = Z[b] - Z[a], vx = X[c] - X[a], vy = Y[c] - Y[a], vz = Z[c] - Z[a];
        nx += uy * vz - uz * vy; nz += ux * vy - uy * vx;
      }
      const l = Math.hypot(nx, nz) || 1; nx /= l; nz /= l;
      const tx = nz, tz = -nx;                                                    // to the right, seen from outside
      let d = 0, s0 = 1e9, s1 = -1e9, yb = 1e9, yt = -1e9;
      const P2 = new Float32Array(t.length * 2);
      for (let i = 0; i < t.length; i++) { const v = t[i], s = X[v] * tx + Z[v] * tz; P2[2 * i] = s; P2[2 * i + 1] = Y[v]; d += X[v] * nx + Z[v] * nz; if (s < s0) s0 = s; if (s > s1) s1 = s; if (Y[v] < yb) yb = Y[v]; if (Y[v] > yt) yt = Y[v]; }
      // its eaves: where its upper edge is lowest (looked at in a few places along it; a gable rises above them)
      let ye = yt;
      for (let k = 0; k < 7; k++) {
        const s = s0 + (s1 - s0) * (0.08 + 0.14 * k); let top = -1e9;
        for (let i = 0; i < P2.length; i += 6) for (let e = 0; e < 3; e++) {
          const a = i + 2 * e, b = i + 2 * ((e + 1) % 3), sa = P2[a], sb = P2[b];
          if (sa !== sb && (sa - s) * (sb - s) <= 0) { const y = P2[a + 1] + (P2[b + 1] - P2[a + 1]) * (s - sa) / (sb - sa); if (y > top) top = y; }
        }
        if (top > yb + 0.3 && top < ye) ye = top;
      }
      walls.push({ nx, nz, tx, tz, d: d / t.length, s0, s1, L: s1 - s0, yb, yt, ye, P2, ground: yb <= yBot + 0.01, mx: nx * d / t.length + tx * (s0 + s1) / 2, mz: nz * d / t.length + tz * (s0 + s1) / 2 });
    }
    // the eaves of the house: where most of its wall length ends
    let yE = yMax, Lmax = 0;
    { const e = walls.filter(w => w.ground && w.L >= 3).map(w => [w.ye, w.L]).sort((a, b) => a[0] - b[0]); let sum = 0, tot = 0; for (const v of e) tot += v[1]; for (const v of e) { sum += v[1]; if (sum >= tot * 0.5) { yE = v[0]; break; } } }
    for (const w of walls) if (w.L > Lmax) Lmax = w.L;
    let flat = true; const RN = [];
    for (const r of m.roofs) {
      let nx = 0, ny = 0, nz = 0;
      for (let i = 0; i < r.t.length; i += 3) {
        const a = r.t[i], b = r.t[i + 1], c = r.t[i + 2], ux = X[b] - X[a], uy = Y[b] - Y[a], uz = Z[b] - Z[a], vx = X[c] - X[a], vy = Y[c] - Y[a], vz = Z[c] - Z[a];
        nx += uy * vz - uz * vy; ny += uz * vx - ux * vz; nz += ux * vy - uy * vx;
      }
      const l = Math.hypot(nx, ny, nz) || 1; if (ny < 0) { nx = -nx; ny = -ny; nz = -nz; }
      RN.push([nx / l, ny / l, nz / l]); if (ny / l < 0.985) flat = false;
    }
    const H = yE - (gmin + gmax) / 2;
    // ---- what it is
    let st = m.style;
    if (!st) {
      st = m.kind === 2 ? ST.church : m.kind === 3 ? ST.tower : m.kind === 4 ? ST.chapel : m.kind === 5 ? ST.stone
        : H < 3.4 || A < 34 ? ST.shed
        // a village of the Valais: larch on a stone base, the old barns (Stadel) of boards, the big hotels plastered
        : !ENG ? (m.age <= 1 && A < 95 && H < 9 ? ST.barn : flat && A > 700 ? ST.hall : A > 420 && H > 11 && m.age >= 2 ? ST.hotel : ST.chalet)
        : m.age <= 1 ? (A >= 105 || r3 > 0.45 || H > 9.5 ? ST.engadin : ST.barn)
        : m.age === 2 ? (A > 420 ? ST.hotel : ST.villa)
        : flat && A > 700 ? ST.hall : ST.modern;
    }
    const open = m.kind === 1;
    // the wall on the street; without one, the longest gable on the higher ground
    let front = m.front < walls.length ? m.front : -1;
    if (front < 0) { let best = -1e9; walls.forEach((w, i) => { if (!w.ground || w.L < 0.45 * Lmax) return; const sc = (w.yt - w.ye > 0.8 ? 4 : 0) + T.heightAt(w.mx + w.nx * 2, w.mz + w.nz * 2) - gmin + w.L * 0.05; if (sc > best) { best = sc; front = i; } }); }
    const F = walls[front];
    let sunny = -1; { let best = 0.55; walls.forEach((w, i) => { if (!w.ground || w.L < 6) return; const sc = w.nx * SUN[0] + w.nz * SUN[1]; if (sc > best) { best = sc; sunny = i; } }); }
    // how deep the house is behind its front (an Engadin house has its hay barn at the back, under the same roof)
    let depth = 1; if (F) for (let i = 0; i < nv; i++) depth = Math.max(depth, F.d - (X[i] * F.nx + Z[i] * F.nz));
    const barn = st === ST.engadin && A > 150 && A < 520 && depth > 13 && r2 < 0.5;
    const rear = (px, pz) => barn && (F.d - (px * F.nx + pz * F.nz)) / depth > 0.6;
    // ---- colours
    // lime white, as the village is; some houses in cream, a few in ochre, in rose, in grey
    const tagged = m.wall[0] + m.wall[1] + m.wall[2] > 0, pw = tagged ? 1 : 1.0 + 0.14 * r1;
    const fam = tagged ? m.wall.map((v, i) => lin(v) / LIME_LIN[i])
      : st === ST.engadin || st === ST.patrician ? (r5 < 0.58 ? [1.04, 1.055, 1.1] : r5 < 0.8 ? [1.03, 1.02, 0.99] : r5 < 0.88 ? [1.02, 0.95, 0.8] : r5 < 0.94 ? [1.02, 0.89, 0.84] : [0.93, 0.93, 0.93])
      : st === ST.church || st === ST.tower ? [1.08, 1.095, 1.14] : st === ST.chapel ? [1.04, 1.03, 0.98]
      : st === ST.villa || st === ST.hotel ? (r5 < 0.5 ? [1.03, 1.0, 0.92] : [1.05, 1.06, 1.08]) : st === ST.hall ? [0.97, 0.97, 0.98]
      : st === ST.chalet ? (r5 < 0.5 ? [0.93, 0.92, 0.9] : [1.0, 0.98, 0.94]) : [1.05, 1.055, 1.07];
    // (the larch of an old house has burnt dark in the sun)
    const plasterC = fam.map(v => v * pw), tw = st === ST.chalet || (st === ST.barn && !ENG) ? (m.age <= 2 && r1 < 0.6 ? 0.42 + 0.22 * r2 : 0.62 + 0.42 * r2) : 0.62 + 0.55 * r2, timberC = [tw, tw * (0.96 + 0.08 * r1), tw * (0.94 + 0.12 * r1)], stoneC = [0.95 + 0.1 * r1, 0.95 + 0.1 * r1, 0.95 + 0.1 * r1];
    const colOf = row => (WOOD.has(row) ? timberC : row === R_STONE ? stoneC : plasterC);
    // ---- the storeys. The ground floor stands on the ground of the front (the gate is there); where the ground falls away behind
    //      the house there are floors below it, and uphill the lower floors lie in the ground. Above the eaves the same step goes on.
    const lv = [yBot];
    const gF = F ? Math.max(gmin, T.heightAt(F.mx + F.nx * 0.5, F.mz + F.nz * 0.5)) : gmin;
    const yG = Math.min(gF + 0.15, yE - 2.3);
    let nSt = 1, yw = yG;
    // scratched into the plaster of an old house: blocks up its corners, a band of teeth under the eaves
    const sgraf = (st === ST.engadin && r4 < 0.66) || st === ST.patrician || st === ST.keep, frieze = sgraf && (st === ST.patrician || r1 < 0.8) && yE - yG > 4 ? 0.42 : 0;
    let base = 0, iFr = -1;                                   // bands below the first storey; the band of the frieze
    if (st === ST.tower) { const bell = Math.min(4.6, (yE - gmin) * 0.16); lv.push(yE - bell, yE, yMax + 1); base = 1; }
    else if (st === ST.church) { lv.push(yw, Math.min(yw + 3.3, yE - 1), yE, yMax + 1); nSt = 2; base = 1; }
    else {
      const yT = yE - frieze, one = st === ST.shed || open;
      const nF = one ? 1 : Math.max(1, Math.round((yT - yG) / STOREY)), hS = (yT - yG) / nF;
      const nLow = one ? 0 : Math.max(0, Math.floor((yG - gmin - 0.3) / hS + 0.25));
      nSt = nF + nLow; yw = yG - nLow * hS;
      if (yw > yBot + 0.2) { lv.push(yw); base = 1; } else lv[0] = Math.min(yBot, yw);
      for (let i = 1; i <= nSt; i++) lv.push(yw + hS * i);
      if (frieze) { iFr = lv.length - 1; lv.push(yE); }
      for (let y = yE + Math.max(2.3, Math.min(3.2, hS)); y < yMax + 3.3; y += Math.max(2.3, Math.min(3.2, hS))) lv.push(y);
    }
    const fixed = st === ST.tower || st === ST.church;
    const FR = 100, arms = m.flags & 1;
    // what stands in bay b (of nb) of storey s of a wall (s < 0: the base; s >= nSt: above the eaves)
    const cell = (w, wi, s, b, nb, bw) => {
      const mid = b === (nb >> 1) && (nb & 1 || nb === 2), door = b === (nb >> 1), isF = wi === front, up = s >= nSt, sr = s - w.g0;     // sr 0: the floor on the ground at this wall
      if (s < 0) return st === ST.stone ? R_STONE : R_PLASTER;
      switch (st) {
        case ST.engadin: {
          const sm = w.sA + (b + 0.5) * bw, back = rear(w.nx * w.d + w.tx * sm, w.nz * w.d + w.tz * sm);
          if (back) return sr <= 0 ? R_PLASTER : R_BOARDS;
          if (up) return mid ? R_ENG_TINY : R_PLASTER;
          if (isF && sr === 0 && b === Math.min(nb - 1, (nb >> 1) - (nb % 2 === 0 && r4 < 0.4 ? 1 : 0)) && bw > 2.5) return R_ENG_GATE;
          if (sr < 0) return R_PLASTER;
          if (b === Math.floor(hash2(rec + wi * 29, s * 13 + 7) * nb * 1.7)) return hash2(rec + b, wi + s * 3) < 0.55 ? R_ENG_TINY : R_PLASTER;
          return hash2(rec * 3 + wi * 17, s * 5 + 41) < 0.3 ? R_ENG_BIG : R_ENGADIN;
        }
        case ST.patrician:
          if (up) return mid ? R_ENG_TINY : R_PLASTER;
          if (isF && sr === 0 && door && bw > 2.5) return R_ENG_GATE;
          if (sr < 0) return R_PLASTER;
          if (arms && isF && sr === Math.min(1, nSt - 1 - w.g0) && (b === (nb >> 1) - 1 || b === (nb >> 1) + 1)) return R_ARMS;
          return sr === 0 ? R_ENG_BIG : R_ENGADIN;
        case ST.hotel: case ST.villa:
          if (up) return mid ? R_ENG_TINY : R_PLASTER;
          if (isF && sr === 0 && door) return R_DOOR;
          if (sr < 0) return R_PLASTER;
          if (arms && isF && sr === Math.min(1, nSt - 1 - w.g0) && door) return R_ARMS;
          return st === ST.hotel ? R_PLASTER_WIN : R_SHUT_WIN;
        case ST.modern:
          if (up) return r3 < 0.4 ? R_BOARDS : mid ? R_MOD_WIN : R_PLASTER;
          if (sr < 0) return R_PLASTER;
          if (wi === sunny && sr > 0) return R_MOD_BALC;
          if (isF && sr === 0 && b === 0 && r4 < 0.55 && wi !== sunny) return R_GARAGE;
          return hash2(rec + wi * 7 + b, s * 3 + 1) < 0.14 ? R_PLASTER : R_MOD_WIN;
        case ST.barn: return sr <= 0 && nSt - w.g0 > 1 ? R_PLASTER : R_BOARDS;
        case ST.shed: return m.age >= 3 ? (isF && b === 0 && bw > 2.4 ? R_GARAGE : R_PLASTER) : R_BOARDS;
        case ST.church: return s === 0 ? (isF && door ? R_DOOR : R_PLASTER) : up || w.yt - w.ye > 1.5 ? R_PLASTER : R_CHURCH;
        case ST.tower: return s === 0 ? R_BELL : R_PLASTER;
        case ST.chapel: return up || sr < 0 ? R_PLASTER : isF && sr === 0 && door ? R_DOOR : !isF && b === nb - 1 && w.L > 4 ? R_ENG_TINY : R_PLASTER;
        case ST.stone: return R_STONE;
        // the tower house of a noble family: thick walls, few small windows, the door on the first floor
        case ST.keep: return isF && sr === 1 && door ? R_DOOR : sr > 0 && !up && hash2(rec + wi * 7, s * 3 + b) < 0.4 ? R_ENG_TINY : R_PLASTER;
        case ST.hall: return s === nSt - 1 ? R_HALL : R_PLASTER;
        // the chalet: a masonry ground floor (the door in it), timber above, the balconies on the sunny side and the front
        case ST.chalet:
          if (up) return mid && w.L > 5 ? R_TIMBER_WIN : R_TIMBER;
          if (sr < 0) return R_STONE;
          if (sr === 0) return isF && door && bw > 1.8 ? R_DOOR : R_PLASTER_WIN;
          if ((wi === sunny || isF) && w.L > 5) return R_BALCONY;
          return hash2(rec + wi * 5 + b, s * 7 + 3) < 0.2 ? R_TIMBER : R_TIMBER_WIN;
      }
      return R_PLASTER;
    };
    // ---- the walls
    walls.forEach((w, wi) => {
      const { nx, nz, tx, tz, d, P2 } = w, nt = P2.length / 6;
      const at = (s, y) => [nx * d + tx * s, y, nz * d + tz * s];
      if (open) return;
      const plainOnly = w.L < 2.1 || w.yt - w.yb < 1.6;
      const qm = sgraf && w.ground && w.L >= 4.6 && !plainOnly ? 0.45 : 0;                // the corner blocks
      const bayW = st === ST.church ? 3.8 : st === ST.tower ? 99 : BAY, sA = w.s0 + qm, sL = w.L - 2 * qm;
      w.sA = sA;
      const nb = Math.max(1, Math.round(sL / bayW)), bw = sL / nb, eaves = w.yt - w.ye < 0.6 && Math.abs(w.ye - yE) < 0.5;
      // columns of a storey: the bays, and with corner blocks one more at either end
      const c0 = qm ? -1 : 0, c1 = qm ? nb + 1 : nb, sOf = c => (c < 0 ? w.s0 : c > nb ? w.s1 : sA + c * bw);
      const rows = new Int16Array(nb + 2), gb = new Float32Array(nb);
      // the ground in front of every bay; the floor that stands on it in the middle of the wall
      for (let b = 0; b < nb; b++) { const sm = sA + (b + 0.5) * bw; gb[b] = T.heightAt(nx * (d + 0.5) + tx * sm, nz * (d + 0.5) + tz * sm); }
      w.g0 = 0;
      if (!fixed) { const gW = gb[nb >> 1] + 0.15; let best = 1e9; for (let i = 0; i < nSt; i++) { const e = Math.abs(lv[base + i] - gW); if (e < best) { best = e; w.g0 = i; } } }
      for (let bi = 0; bi < lv.length - 1; bi++) {
        const ya = lv[bi], yc0 = lv[bi + 1];
        // (a wall that ends a little below the line of a storey still has its windows: the storey is cut there)
        const yc = yc0 > w.ye && yc0 - w.ye < 0.6 && w.yt - w.ye < 0.6 && bi !== iFr ? w.ye : yc0, cut = (yc - ya) / (yc0 - ya);
        if (yc <= w.yb + 0.01 || yc - ya < 0.05) continue;
        if (ya >= w.yt - 0.01) break;
        const fr = bi === iFr, s = bi - base - (iFr >= 0 && bi > iFr ? 1 : 0);
        // the wall inside this storey
        const strip = [];
        for (let i = 0; i < nt; i++) { const c = clipRect([P2[6 * i], P2[6 * i + 1], P2[6 * i + 2], P2[6 * i + 3], P2[6 * i + 4], P2[6 * i + 5]], -1e9, 1e9, ya, yc); if (c.length >= 6) strip.push(c); }
        if (!strip.length) continue;
        for (let c = c0; c < c1; c++) {
          const sa = sOf(c), sb = sOf(c + 1);
          let ar = 0; for (const p of strip) { const cc = clipRect(p, sa, sb, -1e9, 1e9); if (cc.length >= 6) ar += polyArea(cc); }
          let r = -1;
          if (ar >= (sb - sa) * (yc - ya) * 0.97) {
            r = c < 0 ? 200 : c >= nb ? 201 : fr ? (eaves ? FR : R_PLASTER) : cell(w, wi, s, c, nb, bw);
            if (r < 200 && r !== FR && r !== R_BOARDS && r !== R_STONE && (plainOnly || (!fixed && gb[c] > ya + 0.6))) r = R_PLASTER;      // (no window in the ground)
          }
          rows[c + 1] = r;
        }
        // what a cut storey is made of: boards where its whole neighbours are, else plaster
        const plain = st === ST.barn || (st === ST.shed && m.age < 3) ? R_BOARDS : st === ST.stone ? R_STONE : st === ST.chalet && s > w.g0 ? R_TIMBER : st === ST.modern && s >= nSt && r3 < 0.4 ? R_BOARDS : R_PLASTER;
        for (let c = c0; c < c1;) {
          const row = rows[c + 1]; let e = c + 1;
          while (e < c1 && rows[e + 1] === row && row < 200) e++;
          const sa = sOf(c), sb = sOf(e);
          if (row >= 200) {
            // corner blocks, long and short in turn: a pair to every two thirds of a metre
            const n = Math.max(1, Math.min(8, Math.round((yc - ya) / 0.68))), [v0, v1] = VROW(R_ENG_DECOR, 128 - 12 * n, 128);
            quad(at(sa, ya), at(sb, ya), at(sb, yc), at(sa, yc), nx, 0, nz, plasterC, row === 200 ? QU0 : QU1, v0, row === 200 ? QU1 : QU0, v1);
          } else if (row >= 0) {
            const [v0, v1] = row === FR ? FRIEZE : VROW(row);
            quad(at(sa, ya), at(sb, ya), at(sb, yc), at(sa, yc), nx, 0, nz, row === FR ? plasterC : colOf(row), 0, v0, e - c, v0 + (v1 - v0) * cut);
          } else {
            let prow = plain;
            if (st === ST.engadin && plain === R_PLASTER && s > 0) { const sm = (sa + sb) / 2; if (rear(nx * d + tx * sm, nz * d + tz * sm)) prow = R_BOARDS; }
            const [v0, v1] = VROW(prow), col = colOf(prow), hh = Math.max(yc - ya, 2.4), sw = bw;
            for (const p of strip) {
              const cc = clipRect(p, sa, sb, -1e9, 1e9);
              if (cc.length < 6 || polyArea(cc) < 0.01) continue;
              const p0 = at(cc[0], cc[1]), u0 = (cc[0] - sa) / sw, w0 = v0 + (v1 - v0) * Math.min(1, (cc[1] - ya) / hh);
              for (let i = 2; i + 3 < cc.length; i += 2) tri(p0, at(cc[i], cc[i + 1]), at(cc[i + 2], cc[i + 3]), nx, 0, nz, col, u0, w0, (cc[i] - sa) / sw, v0 + (v1 - v0) * Math.min(1, (cc[i + 1] - ya) / hh), (cc[i + 2] - sa) / sw, v0 + (v1 - v0) * Math.min(1, (cc[i + 3] - ya) / hh));
            }
          }
          c = e;
        }
      }
    });
    // ---- the roofs: every plane in its colour on the photo; where that is grass or a tree over the house, a roof colour takes its place
    let bigA = 0, big = -1;
    m.roofs.forEach((r, ri) => {
      const [nx, ny, nz] = RN[ri];
      let c = [lin(r.c[0]), lin(r.c[1]), lin(r.c[2])];
      const lum = c[0] * 0.3 + c[1] * 0.6 + c[2] * 0.1;
      if (c[1] > c[0] * 1.06 && c[1] > c[2] * 1.06 && c[2] < c[0] * 0.97) c = [0.20 + 0.1 * r1, 0.19 + 0.09 * r1, 0.18 + 0.08 * r1];      // (a roof of green copper is bluer than grass)
      else c = c.map(v => Math.min(1, (lum + (v - lum) * 0.75) * 1.22));
      // along the eaves and up the slope
      const hl = Math.hypot(nx, nz), hx = hl > 0.02 ? nz / hl : 1, hz = hl > 0.02 ? -nx / hl : 0, ux = -nx * ny / (hl || 1), uy = hl, uz = -nz * ny / (hl || 1);
      let ar = 0;
      for (let i = 0; i < r.t.length; i += 3) {
        const P = [0, 1, 2].map(j => { const v = r.t[i + j]; return [X[v], Y[v], Z[v]]; });
        const uv = P.map(p => { const dx = p[0] - x, dy = p[1] - m.y0, dz = p[2] - z; return hl > 0.02 ? [(dx * hx + dz * hz) / 3.2, (dx * ux + dy * uy + dz * uz) / 3.2] : [dx / 3.2, dz / 3.2]; });
        tri(P[0], P[1], P[2], nx, ny, nz, c, uv[0][0], uv[0][1], uv[1][0], uv[1][1], uv[2][0], uv[2][1], B.r);
        ar += Math.abs((P[1][0] - P[0][0]) * (P[2][2] - P[0][2]) - (P[2][0] - P[0][0]) * (P[1][2] - P[0][2])) / 2;
      }
      if (ar > bigA && ny < 0.985 && ny > 0.6) { bigA = ar; big = ri; }
    });
    // ---- a roof on posts
    if (open && m.boxes.length) {
      const b = m.boxes[0], ax = Math.cos(b.th), az = Math.sin(b.th), cx = x + b.x, cz = z + b.z, pc = [0.5, 0.42, 0.34], [bv0, bv1] = VROW(R_BOARDS);
      for (const [su, sv] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
        const px = cx + ax * (b.hx - 0.25) * su - az * (b.hz - 0.25) * sv, pz = cz + az * (b.hx - 0.25) * su + ax * (b.hz - 0.25) * sv, g = T.heightAt(px, pz) - 0.3, yt = m.y0 + b.top, w = 0.09;
        quad([px - w, g, pz - w], [px + w, g, pz - w], [px + w, yt, pz - w], [px - w, yt, pz - w], 0, 0, -1, pc, 0, bv0, 0.06, bv1);
        quad([px - w, g, pz + w], [px + w, g, pz + w], [px + w, yt, pz + w], [px - w, yt, pz + w], 0, 0, 1, pc, 0, bv0, 0.06, bv1);
        quad([px - w, g, pz - w], [px - w, g, pz + w], [px - w, yt, pz + w], [px - w, yt, pz - w], -1, 0, 0, pc, 0, bv0, 0.06, bv1);
        quad([px + w, g, pz - w], [px + w, g, pz + w], [px + w, yt, pz + w], [px + w, yt, pz - w], 1, 0, 0, pc, 0, bv0, 0.06, bv1);
      }
    }
    // ---- a chimney on the largest slope, near the ridge
    if (big >= 0 && A > 55 && (st === ST.engadin || st === ST.patrician || st === ST.villa || st === ST.modern || st === ST.hotel)) {
      const r = m.roofs[big], [nx, ny, nz] = RN[big];
      let cx = 0, cy = 0, cz = 0, top = 0, n = r.t.length;
      for (let i = 0; i < n; i++) { const v = r.t[i]; cx += X[v] / n; cy += Y[v] / n; cz += Z[v] / n; if (Y[v] > Y[r.t[top]]) top = i; }
      const hl = Math.hypot(nx, nz) || 1, up = (Y[r.t[top]] - cy) * 0.55 * ny / hl;                   // towards the ridge
      const ex = -nz / hl, ez = nx / hl, al = (r1 - 0.5) * 2.4;
      cx += -nx / hl * up + ex * al; cz += -nz / hl * up + ez * al; cy += up * hl / ny;
      const w = 0.36, yb = cy - 0.5, yt = cy + 1.25, cc = [0.62, 0.6, 0.57];
      const cp = (su, sv, y) => [cx + ex * w * su - nx / hl * w * sv, y, cz + ez * w * su - nz / hl * w * sv];
      for (const sv of [-1, 1]) quad(cp(-1, sv, yb), cp(1, sv, yb), cp(1, sv, yt), cp(-1, sv, yt), -nx / hl * sv, 0, -nz / hl * sv, cc, 0.02, PV0, 0.03, PV0 + 0.004);
      for (const su of [-1, 1]) quad(cp(su, -1, yb), cp(su, 1, yb), cp(su, 1, yt), cp(su, -1, yt), ex * su, 0, ez * su, cc, 0.02, PV0, 0.03, PV0 + 0.004);
      quad(cp(-1, -1, yt), cp(1, -1, yt), cp(1, 1, yt), cp(-1, 1, yt), 0, 1, 0, [0.2, 0.2, 0.2], 0.02, PV0, 0.03, PV0 + 0.004);
    }
    // ---- what the pilot can hit
    const kind = m.kind === 3 ? 'Kirchturm' : m.kind === 2 || m.kind === 4 ? 'Kirche' : 'Haus';
    for (const b of m.boxes) {
      const yt = m.y0 + b.top;
      addBox({ x: x + b.x, z: z + b.z, c: Math.cos(b.th), s: -Math.sin(b.th), hx: b.hx + 0.2, hz: b.hz + 0.2, y: (yBot + yt) / 2, hy: (yt - yBot) / 2, kind, id: 'm' + k + '_' + q });
      // (the needle of a spire above it: its lower two thirds)
      if (m.kind === 3 && yMax - yt > 6) { const hs = (yMax - yt) * 0.33; addBox({ x: x + b.x, z: z + b.z, c: Math.cos(b.th), s: -Math.sin(b.th), hx: Math.min(1, b.hx * 0.5), hz: Math.min(1, b.hz * 0.5), y: yt + hs, hy: hs, kind, id: 'm' + k + '_' + q }); }
    }
  }

  function meshOf(M, material) {
    if (!M.I.length) return null;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(M.P, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(M.N, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(M.C, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(M.U, 2));
    g.setIndex(M.P.length / 3 > 65535 ? new THREE.Uint32BufferAttribute(M.I, 1) : new THREE.Uint16BufferAttribute(M.I, 1));
    g.computeBoundingSphere();
    const mesh = new THREE.Mesh(g, material);
    mesh.matrixAutoUpdate = false;
    scene.add(mesh);
    return mesh;
  }
  // a tile is built a few houses at a time (the middle of a village has hundreds)
  function startTile(ti, tj) {
    const k = tj * NX + ti;
    return { ti, tj, k, B: builder(), q: 0, n: first[k + 1] - first[k], mq: 0, mn: MOD ? MOD.cnt[k] : 0, mo: MOD ? MOD.start[k] : 0 };
  }
  function stepTile(J, ms) {
    const t0 = performance.now();
    do {
      if (J.q < J.n) { if (!(MOD && MOD.skip.has(first[J.k] + J.q))) { buildBox(J.B, J.ti, J.tj, J.q); J.B.n++; } J.q++; }
      else if (J.mq < J.mn) { const m = MOD.read(J.mo); J.mo = m.next; buildModel(J.B, J.ti, J.tj, J.mq++, m); J.B.n++; }
      else {
        const B = J.B, t = { meshes: [meshOf(B.w, mat), meshOf(B.r, roofMat)].filter(Boolean), boxes: B.boxes, cells: B.cells, n: B.n, seen: frame };
        total += B.n; tiles.set(J.k, t);
        return true;
      }
    } while (performance.now() - t0 < ms);
    return false;
  }
  function drop(t) {
    for (const m of t.meshes) { scene.remove(m); m.geometry.dispose(); }
    total -= t.n;
    const gone = new Set(t.boxes);
    for (const kk of new Set(t.cells)) { const a = grid.get(kk); if (a) { const f = a.filter(b => !gone.has(b)); if (f.length) grid.set(kk, f); else grid.delete(kk); } }
  }

  let frame = 0, range = 2600, job = null;
  const hasAny = k => first[k + 1] > first[k] || (MOD && MOD.cnt[k] > 0);
  return {
    count: first[NX * NY],
    stats: () => ({ houses: total }),
    setRange(r) { range = r; },
    boxesNear: (x, z) => grid.get(key(x, z)) || NONE,
    // all tiles within r of a place, at once (the tools that plan the courses)
    buildNow(x, z, r) {
      for (let j = 0; j < NY; j++) for (let i = 0; i < NX; i++) {
        const k = j * NX + i;
        if (!hasAny(k) || tiles.has(k) || (job && job.k === k) || Math.hypot(T.CX0 + (i + 0.5) * S - x, T.CZ0 + (j + 0.5) * S - z) > r) continue;
        const f = T.fine[k]; if (f && f.state === 2) stepTile(startTile(i, j), 1e9);
      }
    },
    update(cam) {
      frame++;
      if (job) { if (stepTile(job, 4)) job = null; return; }
      if (frame % 6) return;
      const i0 = Math.max(0, Math.floor((cam.x - range - T.CX0) / S)), i1 = Math.min(NX - 1, Math.floor((cam.x + range - T.CX0) / S));
      const j0 = Math.max(0, Math.floor((cam.z - range - T.CZ0) / S)), j1 = Math.min(NY - 1, Math.floor((cam.z + range - T.CZ0) / S));
      let todo = -1, td = 1e9;
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
        const k = j * NX + i;
        if (!hasAny(k)) continue;
        const d = Math.hypot(T.CX0 + (i + 0.5) * S - cam.x, T.CZ0 + (j + 0.5) * S - cam.z);
        const t = tiles.get(k);
        if (t) t.seen = frame;
        else if (d < range && d < td) { const f = T.fine[k]; if (f && f.state === 2) { td = d; todo = k; } }
      }
      if (todo >= 0) { job = startTile(todo % NX, (todo / NX) | 0); if (stepTile(job, 4)) job = null; }
      if (frame % 120 === 1) for (const [k, t] of tiles) if (frame - t.seen > 600) { drop(t); tiles.delete(k); }
    },
  };
}
