// ============================================================
//  Erfolge: medals (bronze, silver, gold) for what a pilot does in one flight and over all his flights, and the rank
//  they add up to. Kept in the browser (localStorage). The flight itself knows nothing of it: main.js reports what happens.
//  kinds: 'max' the best of one flight (higher is better), 'min' the best of one flight (lower is better),
//         'sum' all flights together, 'set' how many different ones
// ============================================================

const KEY = 'wingsuit-feats-v1';
export const MEDAL = ['🥉', '🥈', '🥇'], TIER = ['Bronze', 'Silber', 'Gold'], TIER_PTS = [10, 25, 50];
export const RANKS = [[0, 'Flugschüler'], [50, 'Tandemgast'], [120, 'Springer'], [250, 'Wingsuiter'], [450, 'Proximity-Pilot'], [750, 'Felsakrobat'],
  [1150, 'Steinadler'], [1700, 'Bartgeier'], [2500, 'Legende'], [3500, 'Eden-Meister']];
export const CATS = [['flug', '✈️ Flugstil'], ['prox', '🔥 Proximity & knapp vorbei'], ['schirm', '🪂 Schirm & Landung'], ['welt', '🗺️ Karten & Modi'], ['karriere', '📈 Karriere'], ['kurios', '🤪 Kurioses']];

const n0 = v => Math.round(v).toLocaleString('de-CH');
const n1 = v => (Math.round(v * 10) / 10).toLocaleString('de-CH');
const turns = v => { const k = v / 360; return k === 1 ? '1 voller Kreis' : `${k.toLocaleString('de-CH')} Kreise`; };

// id, category, icon, name, what (for the value to reach), thresholds, kind, [how the value is shown]
const L = [
  // ---- the style of the flight
  ['stalls', 'flug', '🌀', 'Abriss-Sammler', x => `${x} Strömungsabrisse in einem Flug`, [3, 8, 15], 'max'],
  ['right', 'flug', '↪️', 'Rechtsdreher', x => `${turns(x)} nur nach rechts – ohne je links zu kurven`, [360, 900, 1800], 'max', v => n0(v) + '°'],
  ['left', 'flug', '↩️', 'Linksdreher', x => `${turns(x)} nur nach links – ohne je rechts zu kurven`, [360, 900, 1800], 'max', v => n0(v) + '°'],
  ['straight', 'flug', '📏', 'Schnurgerade', x => `${x} s am Stück geradeaus`, [30, 60, 120], 'max', v => n0(v) + ' s'],
  ['edge', 'flug', '⚠️', 'Am Limit', x => `${x} s am Stück knapp vor dem Strömungsabriss`, [5, 12, 25], 'max', v => n1(v) + ' s'],
  ['dive', 'flug', '⬇️', 'Sturzflug', x => `${x} s am Stück fast senkrecht hinunter`, [4, 10, 20], 'max', v => n1(v) + ' s'],
  ['speed', 'flug', '💨', 'Schallmauer', x => `${x} km/h Spitze`, [250, 350, 450], 'max', v => n0(v) + ' km/h'],
  ['swoop', 'flug', '⤴️', 'Aufschwung', x => `${x} m Höhe gewonnen in einem Zug`, [30, 80, 160], 'max', v => n0(v) + ' m'],
  ['circles', 'flug', '🎠', 'Karussell', x => `${x} volle Kreise in einem Flug`, [2, 5, 10], 'max'],
  ['slalom', 'flug', '〰️', 'Slalom', x => `${x} Wechsel zwischen Links- und Rechtskurve in einem Flug`, [10, 25, 50], 'max'],
  ['glide', 'flug', '🪶', 'Segler', x => `Gleitzahl ${x.toLocaleString('de-CH')} vom Absprung bis zum Schirm`, [2.5, 3, 3.3], 'max', v => n1(v)],
  ['suitTime', 'flug', '⏱️', 'Langstrecke', x => `${x} s im Anzug`, [60, 120, 180], 'max', v => n0(v) + ' s'],
  ['suitDist', 'flug', '🗺️', 'Weitflug', x => `${x} km im Anzug`, [3, 6, 10], 'max', v => n1(v) + ' km'],
  ['clean', 'flug', '✨', 'Saubere Linie', x => `${x} s im Anzug ohne einen einzigen Abriss`, [45, 90, 150], 'max', v => n0(v) + ' s'],
  // ---- low and close
  ['prox', 'prox', '🔥', 'Proximity', x => `${n0(x)} Proximity-Punkte in einem Flug`, [1000, 4000, 12000], 'max', n0],
  ['multi', 'prox', '✖️', 'Multiplikator', x => `Multiplikator x${x} erreicht`, [3, 4, 5], 'max', v => 'x' + v],
  ['low10', 'prox', '🌾', 'Bodeneffekt', x => `${x} s am Stück tiefer als 10 m über Grund`, [5, 12, 25], 'max', v => n1(v) + ' s'],
  ['low3', 'prox', '🐜', 'Grashalm-Rasur', x => `${x.toLocaleString('de-CH')} s am Stück tiefer als 3 m`, [1.5, 4, 8], 'max', v => n1(v) + ' s'],
  ['lowSpeed', 'prox', '🗡️', 'Messerschneide', x => `${x} km/h – länger als 1½ s tiefer als 20 m über Grund`, [200, 260, 320], 'max', v => n0(v) + ' km/h'],
  ['knapp', 'prox', '😬', 'Haarscharf', x => `${x}× knapp vorbei in einem Flug`, [5, 15, 30], 'max'],
  ['trees', 'prox', '🌲', 'Baumkuschler', x => `${x} Bäume knapp passiert in einem Flug`, [5, 20, 50], 'max'],
  ['houses', 'prox', '🏠', 'Hausbesuch', x => `${x} Gebäude knapp passiert in einem Flug`, [3, 10, 25], 'max'],
  ['score', 'prox', '⭐', 'Punktejäger', x => `${n0(x)} Punkte in einem Flug`, [3000, 8000, 15000], 'max', n0],
  ['under', 'prox', '⚡', 'Drunter durch', x => `${x}× unter Leitungen, Brücken & Co. durch`, [1, 10, 30], 'sum'],
  ['traffic', 'prox', '🚗', 'Verkehrsteilnehmer', x => `${x}× knapp über Autos, Busse und Züge`, [1, 10, 40], 'sum'],
  ['air', 'prox', '🪂', 'Luftverkehr', x => `${x}× knapp an Gleitschirmen und Segelfliegern`, [1, 10, 40], 'sum'],
  ['water', 'prox', '💦', 'Wasserläufer', x => `${x}× Fuss im Wasser`, [1, 10, 40], 'sum'],
  ['church', 'prox', '⛪', 'Glockenläuter', x => `${x}× knapp an Kirchen und Kirchtürmen`, [1, 10, 30], 'sum'],
  ['rock', 'prox', '🪨', 'Felsflüsterer', x => `${x}× knapp am Fels`, [10, 50, 200], 'sum'],
  ['skyline', 'prox', '🏙️', 'Skyline', x => `${x}× knapp an Hochhäusern`, [1, 10, 40], 'sum'],
  ['landmarks', 'prox', '🏛️', 'Sehenswürdigkeiten', x => `${x} verschiedene Wahrzeichen und Kunststücke`, [3, 10, 20], 'set'],
  // ---- the canopy and the landing
  ['quick', 'schirm', '⚡', 'Hop & Pop', x => `Schirm schon nach ${x.toLocaleString('de-CH')} s gezogen`, [8, 6, 4.6], 'min', v => n1(v) + ' s'],
  ['lowOpen', 'schirm', '🫣', 'Tiefzieher', x => `Schirm erst ${x} m über Grund – und heil gelandet`, [150, 90, 50], 'min', v => n0(v) + ' m'],
  ['highOpen', 'schirm', '🎈', 'Hasenfuss', x => `Schirm schon ${n0(x)} m über Grund – und gelandet`, [800, 1800, 3000], 'max', v => n0(v) + ' m'],
  ['flare', 'schirm', '👌', 'Perfekter Flare', x => `${x}× perfekter Flare beim Öffnen`, [1, 10, 30], 'sum'],
  ['canopyTime', 'schirm', '☁️', 'Schirmflieger', x => `${x} s am Schirm in einem Flug`, [60, 150, 300], 'max', v => n0(v) + ' s'],
  ['spiral', 'schirm', '🌪️', 'Steilspirale', x => `${x}× Steilspirale geflogen`, [1, 10, 30], 'sum'],
  ['fullStall', 'schirm', '🫠', 'Stoffknäuel', x => `${x}× Full Stall am Schirm – und trotzdem gelandet`, [1, 5, 15], 'sum'],
  ['soft', 'schirm', '🧈', 'Butterweich', x => `${x} sanfte Landungen`, [1, 10, 50], 'sum'],
  ['bull', 'schirm', '🎯', 'Volltreffer', x => `${x}× Volltreffer mitten im Landekreis`, [1, 5, 20], 'sum'],
  ['precise', 'schirm', '📍', 'Punktlandung', x => `Nur ${x} m neben der Mitte gelandet`, [20, 8, 2], 'min', v => n1(v) + ' m'],
  ['streak', 'schirm', '🔁', 'Serie', x => `${x} sanfte Landungen hintereinander`, [3, 6, 12], 'max'],
  ['belly', 'schirm', '🛷', 'Bauchlandung', x => `${x}× ohne Schirm auf dem Bauch gelandet`, [1, 5, 15], 'sum'],
  ['lz2', 'schirm', '🅱️', 'Plan B', x => `${x}× auf dem zweiten Landeplatz gelandet`, [1, 5, 15], 'sum'],
  // ---- the maps, the parcours, the race
  ['maps', 'welt', '🧭', 'Weltenbummler', x => `Auf ${x} verschiedenen Karten gelandet`, [3, 6, 8], 'set'],
  ['exits', 'welt', '🛫', 'Ausstiegsarten', x => `${x} Arten abzuspringen (Fels, Heli, Ballon, Flugzeug)`, [2, 3, 4], 'set'],
  ['rings', 'welt', '⭕', 'Ringmeister', x => `${x}× alle Ringe eines Parcours`, [1, 3, 8], 'sum'],
  ['ringHits', 'welt', '💍', 'Ringjäger', x => `${x} Ringe durchflogen`, [10, 50, 200], 'sum'],
  ['wins', 'welt', '🏆', 'Rennsieger', x => `${x} Rennen gewonnen`, [1, 5, 15], 'sum'],
  ['ghost', 'welt', '👻', 'Geisterjäger', x => `${x}× schneller als der eigene Geist`, [1, 5, 15], 'sum'],
  ['dam', 'welt', '🧱', 'Mauerspringer', x => `${x}× die Stausee-Challenge geschafft`, [1, 3, 10], 'sum'],
  ['lowPass', 'welt', '🛩️', 'Tiefflug über den Platz', x => `${x}× im Anzug tiefer als 10 m über den Landeplatz`, [1, 5, 15], 'sum'],
  // ---- all flights together
  ['flights', 'karriere', '🚀', 'Absprünge', x => `${x} Absprünge`, [10, 50, 200], 'sum'],
  ['landings', 'karriere', '🛬', 'Landungen', x => `${x} Landungen`, [5, 25, 100], 'sum'],
  ['airtime', 'karriere', '⌛', 'Flugstunden', x => `${x} min in der Luft`, [10, 60, 300], 'sum', v => n0(v) + ' min'],
  ['distTot', 'karriere', '🌍', 'Kilometerfresser', x => `${x} km geflogen`, [25, 100, 500], 'sum', v => n0(v) + ' km'],
  ['vertical', 'karriere', '🏔️', 'Höhenmeter', x => `${n0(x)} Höhenmeter hinunter`, [10000, 50000, 250000], 'sum', n0],
  ['points', 'karriere', '💰', 'Punktekonto', x => `${n0(x)} Punkte gesammelt`, [25000, 150000, 1000000], 'sum', n0],
  ['proxTot', 'karriere', '♨️', 'Proximity-Konto', x => `${n0(x)} Proximity-Punkte insgesamt`, [10000, 50000, 250000], 'sum', n0],
  ['stallsTot', 'karriere', '🌪', 'Abriss-Routinier', x => `${x} Strömungsabrisse`, [10, 50, 200], 'sum'],
  // ---- the rest
  ['crashes', 'kurios', '🤕', 'Stehaufmännchen', x => `${x} Abstürze`, [10, 50, 200], 'sum'],
  ['causes', 'kurios', '🧪', 'Crashtest-Dummy', x => `${x} verschiedene Absturzursachen`, [5, 12, 25], 'set'],
  ['stallLow', 'kurios', '😱', 'Nervenkitzel', x => `Strömungsabriss nur ${x} m über Grund – und gelandet`, [60, 30, 15], 'min', v => n0(v) + ' m'],
  ['impact', 'kurios', '☄️', 'Meteorit', x => `Mit ${x} km/h eingeschlagen`, [200, 300, 400], 'max', v => n0(v) + ' km/h'],
  ['stuck', 'kurios', '🌳', 'Hängengeblieben', x => `${x}× im Baum, auf dem Dach oder am Mast gelandet`, [1, 3, 10], 'sum'],
  ['hesitate', 'kurios', '🫨', 'Zögerer', x => `${x} s an der Tür gezögert vor dem Sprung`, [30, 60, 120], 'max', v => n0(v) + ' s'],
  ['quickCrash', 'kurios', '🥚', 'Fehlstart', x => `Schon ${x} s nach dem Absprung abgestürzt`, [10, 6, 3], 'min', v => n1(v) + ' s'],
];
export const FEATS = L.map(([id, cat, icon, name, what, t, kind, fmt]) => ({ id, cat, icon, name, what, t, kind, fmt: fmt || n0 }));
const BY = Object.fromEntries(FEATS.map(f => [f.id, f]));
export const MAX_PTS = FEATS.length * (TIER_PTS[0] + TIER_PTS[1] + TIER_PTS[2]);

// ---------------- what is kept ----------------
function load() {
  let s = null;
  try { s = JSON.parse(localStorage.getItem(KEY)); } catch (e) {}
  s = s && typeof s === 'object' ? s : {};
  s.v = s.v || {}; s.sets = s.sets || {}; s.tier = s.tier || {}; s.streak = s.streak || 0;
  return s;
}
const store = load();
const save = () => { try { localStorage.setItem(KEY, JSON.stringify(store)); } catch (e) {} };

// how many tiers the value v reaches
const tierOf = (f, v) => { if (v === undefined || v === null) return 0; let k = 0; for (const t of f.t) if (f.kind === 'min' ? v <= t : v >= t) k++; return k; };
export const value = id => { const f = BY[id]; return f.kind === 'set' ? (store.sets[id] || []).length : store.v[id]; };
export const tier = id => store.tier[id] || 0;
export function points() { let p = 0; for (const f of FEATS) for (let k = 0; k < tier(f.id); k++) p += TIER_PTS[k]; return p; }
export function medals() { const c = [0, 0, 0]; for (const f of FEATS) for (let k = 0; k < tier(f.id); k++) c[k]++; return c; }
export function rank(p = points()) {
  let i = 0; while (i + 1 < RANKS.length && p >= RANKS[i + 1][0]) i++;
  const next = RANKS[i + 1];
  return { i, name: RANKS[i][1], p, from: RANKS[i][0], to: next ? next[0] : null, next: next ? next[1] : null };
}
// progress to the next tier, 0..1 (for 'min': how far from the bronze mark towards the next one)
export function progress(f) {
  const k = tier(f.id), v = value(f.id);
  if (k >= 3) return 1;
  if (v === undefined) return 0;
  const goal = f.t[k];
  if (f.kind === 'min') { const start = k ? f.t[k - 1] : goal * 2.5; return Math.max(0, Math.min(1, (start - v) / (start - goal))); }
  return Math.max(0, Math.min(1, v / goal));
}

// ---------------- reaching them ----------------
let onMedal = () => {};
export const setOnMedal = fn => { onMedal = fn; };
let fresh = [];                         // the medals of this flight, for the result
function award(f, v) {
  const k = tierOf(f, v), had = store.tier[f.id] || 0;
  if (k <= had) return;
  const r0 = rank().i;
  store.tier[f.id] = k;
  save();
  for (let j = had; j < k; j++) fresh.push({ f, k: j });
  const r = rank();
  onMedal({ f, k: k - 1, text: f.what(f.t[k - 1]), rankUp: r.i > r0 ? r.name : null });
}
// a value of one flight
function best(id, v) {
  const f = BY[id];
  if (v === undefined || v === null || !isFinite(v)) return;
  const old = store.v[id];
  if (old === undefined || (f.kind === 'min' ? v < old : v > old)) store.v[id] = v;
  award(f, v);
}
// all flights together
function add(id, n = 1) { const f = BY[id]; store.v[id] = (store.v[id] || 0) + n; award(f, store.v[id]); }
function put(id, key) { const a = store.sets[id] || (store.sets[id] = []); if (!a.includes(key)) { a.push(key); award(BY[id], a.length); } }

// ---------------- one flight ----------------
const TWO_PI = Math.PI * 2;
const wrap = a => a - Math.round(a / TWO_PI) * TWO_PI;
let F = null;
export function start({ map, exit, wait = 0 }) {
  fresh = [];
  F = { map, stalls: 0, right: 0, left: 0, rOk: true, lOk: true, wind: 0, maxWind: 0, side: 0, flips: 0, h: null,
    straight: 0, edge: 0, dive: 0, low10: 0, low3: 0, swMin: null, swPeak: null, clean: 0, stalled: false,
    knapp: 0, trees: 0, houses: 0, open: null, openT: null, fullStalls: 0, stallLow: null, landed: false, flight: 0, canopy: 0 };
  add('flights'); put('exits', exit);
  if (wait > 0) best('hesitate', wait);
}
// a step in the suit: o = { dt, V (m/s), agl, h, bank, gam, stall, armed, near (to ground or wall), mult, prox, y, edge (near the stall), lowPass }
export function fly(o) {
  if (!F) return;
  const dt = o.dt;
  F.flight += dt;
  // turning: right turns lower the heading
  if (F.h !== null) {
    const dh = wrap(o.h - F.h), deg = dh * 180 / Math.PI;
    if (deg < 0) F.right -= deg; else F.left += deg;
    if (F.left > 25) F.rOk = false;
    if (F.right > 25) F.lOk = false;
    if (F.rOk) best('right', F.right);
    if (F.lOk) best('left', F.left);
    F.wind += dh; F.maxWind = Math.max(F.maxWind, Math.abs(F.wind));
    best('circles', Math.floor(F.maxWind / TWO_PI));
    F.straight = Math.abs(deg / dt) < 2.5 && Math.abs(o.bank) < 0.1 && !o.stall ? F.straight + dt : 0;
    best('straight', F.straight);
  }
  F.h = o.h;
  const side = o.bank > 0.5 ? 1 : o.bank < -0.5 ? -1 : 0;
  if (side && side !== F.side) { if (F.side) { F.flips++; best('slalom', F.flips); } F.side = side; }
  F.edge = o.edge ? F.edge + dt : 0; best('edge', F.edge);
  F.dive = o.gam < -1.2 ? F.dive + dt : 0; best('dive', F.dive);
  F.low10 = o.near < 10 ? F.low10 + dt : 0; best('low10', F.low10);
  F.low3 = o.near < 3 ? F.low3 + dt : 0; best('low3', F.low3);
  best('speed', o.V * 3.6);
  // (low and fast: held for a moment, not on the way into the ground)
  F.low20 = o.near < 20 ? (F.low20 || 0) + dt : 0;
  if (F.low20 > 1.5) best('lowSpeed', o.V * 3.6);
  // height won in one go: from the lowest point of a pull-up to its top
  if (F.swMin === null || o.y < F.swPeak - 3) { F.swMin = F.swPeak = o.y; } else { F.swMin = Math.min(F.swMin, o.y); F.swPeak = Math.max(F.swPeak, o.y); }
  if (o.armed) best('swoop', F.swPeak - F.swMin);
  if (!F.stalled) { F.clean = F.flight; best('clean', F.clean); }
  best('suitTime', F.flight);
  best('multi', o.mult);
  best('prox', o.prox); F.prox = o.prox;
  if (o.lowPass && !F.lowPass) { F.lowPass = true; add('lowPass'); }
}
// a step under the canopy
export function canopy(o) { if (F) { F.canopy += o.dt; best('canopyTime', F.canopy); } }
// what happened: name, data
export function event(name, d = {}) {
  if (!F) return;
  switch (name) {
    case 'stall':
      F.stalls++; F.stalled = true; best('stalls', F.stalls); add('stallsTot');
      F.stallLow = F.stallLow === null ? d.agl : Math.min(F.stallLow, d.agl);
      break;
    case 'deploy':
      F.open = d.agl; F.openT = d.t;
      best('quick', d.t);
      if (d.perfect) add('flare');
      if (d.drop > 400) best('glide', d.dist / d.drop);
      best('suitDist', d.dist / 1000);
      break;
    case 'fullStall': F.fullStalls++; break;
    case 'spiral': add('spiral'); break;
    case 'bonus': {
      const l = d.label || '', kind = l.startsWith('KNAPP! ') ? l.slice(7) : null;
      F.knapp++; best('knapp', F.knapp);
      if (kind === 'Baum') { F.trees++; best('trees', F.trees); }
      if (/^(Haus|Altbau|Hochhaus|Kirche|Kirchturm|Scheune|Heustadel|Hütte|Garage|Silo|Burg|Burgturm|Rohbau|Lagerhalle|Uhrturm)$/.test(kind)) { F.houses++; best('houses', F.houses); }
      if (/^(Kirche|Kirchturm)$/.test(kind)) add('church');
      if (kind === 'Hochhaus') add('skyline');
      if (/^Fels/.test(kind || '')) add('rock');
      if (/UNTER .*DURCH/.test(l)) add('under');
      if (/AUTO|BUS|ZUG/.test(l)) add('traffic');
      if (/GLEITSCHIRM|TANDEM|PULK|SEGELFLIEGER/.test(l)) add('air');
      if (/FUSS IM WASSER/.test(l)) add('water');
      if (!kind && d.big && !/^KNAPP|FUSS IM WASSER/.test(l)) put('landmarks', l.replace(/\(.*?\)/g, '').replace(/[^A-ZÄÖÜa-zäöü ]/g, '').trim());
      break;
    }
    case 'ring': add('ringHits'); break;
    case 'allRings': add('rings'); break;
    case 'win': add('wins'); break;
    case 'ghost': add('ghost'); break;
    case 'dam': add('dam'); break;
    case 'land': {
      F.landed = true;
      add('landings'); put('maps', F.map);
      if (d.slide) { add('belly'); store.streak = 0; break; }
      if (d.obstacle) { add('stuck'); store.streak = 0; break; }
      if (F.open !== null) { best('lowOpen', F.open); best('highOpen', F.open); }
      if (F.stallLow !== null) best('stallLow', F.stallLow);
      if (F.fullStalls) add('fullStall', F.fullStalls);
      if (d.quality === 2) { add('soft'); store.streak++; best('streak', store.streak); } else store.streak = 0;
      if (d.dist < 5) add('bull');
      best('precise', d.dist);
      if (d.lz2) add('lz2');
      break;
    }
    case 'crash':
      add('crashes'); put('causes', d.cause); store.streak = 0;
      if (d.t !== undefined) best('quickCrash', d.t);
      if (d.kmh) best('impact', d.kmh);
      break;
  }
}
// the end of the flight: what it added to the career; returns the medals of this flight
export function finish(o) {
  if (!F) return [];
  add('airtime', (F.flight + F.canopy) / 60);
  add('distTot', o.dist / 1000);
  add('vertical', Math.max(0, o.drop));
  if (F.prox) add('proxTot', F.prox);
  if (o.total > 0) { add('points', o.total); best('score', o.total); }
  save();
  F = null;
  return fresh.slice();
}
export const all = () => FEATS.map(f => ({ f, k: tier(f.id), v: value(f.id) }));
