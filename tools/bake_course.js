// Bakes the parcours and the race of a map into data/<map>/course.json:   node tools/bake_course.js <map> [view.json]
// (needs playwright with a Chromium; the game runs headless, without its aerial photos)
//
// 1. the game's own height grid is read out of the page, 2. route_dp.js finds the lines on it (the parcours line: as long as
// possible close to the terrain; the rivals: fast, close, and each somewhere else), 3. plan_course.js flies them in the page
// with the game's aerodynamics over the fine terrain with its trees and houses, 4. rings and recorded flights are written out.
const { chromium } = require('playwright');
const fs = require('fs'), path = require('path');
const { findLines } = require('./route_dp.js');
const COURSES = require('./courses.js');
const ROOT = path.join(__dirname, '..');
const TYPES = { '.js': 'text/javascript', '.png': 'image/png', '.html': 'text/html', '.json': 'application/json', '.bin': 'application/octet-stream', '.jpg': 'image/jpeg', '.webmanifest': 'application/json' };

(async () => {
  const map = process.argv[2], viewFile = process.argv[3], C = COURSES[map];
  if (!C) { console.log('maps:', Object.keys(COURSES).join(', ')); process.exit(1); }
  const b = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const ctx = await b.newContext({ viewport: { width: 640, height: 400 } });
  await ctx.route('http://game.test/**', route => {
    const f = path.join(ROOT, new URL(route.request().url()).pathname);
    if (!fs.existsSync(f)) return route.fulfill({ status: 404, body: '' });
    route.fulfill({ status: 200, contentType: TYPES[path.extname(f)] || 'text/plain', body: fs.readFileSync(f) });
  });
  await ctx.route('https://**', route => route.abort());
  const p = await ctx.newPage();
  p.on('pageerror', e => console.log('PAGE ERROR', e.message));
  p.on('console', m => { if (m.type() === 'log') console.log('  ' + m.text().slice(0, 600)); });
  await p.goto('http://game.test/index.html?debug&map=' + map);
  await p.waitForFunction(() => window.__game, null, { timeout: 180000 });

  // ---- 1. the height grid, the start, the suit
  const STEP = 26;
  const info = await p.evaluate(async ({ STEP, speeds, sides, seats, box, hover, walls }) => {
    const { createPlanner } = await import('/tools/plan_course.js');
    const G = __game, W = G.W, T = W.T, PL = window.__PL = createPlanner(G);
    const x0 = T.CX0, z0 = T.CZ0, nx = Math.floor(T.NX * T.S15 / STEP), nz = Math.floor(T.NY * T.S15 / STEP);
    // inside the box the fine terrain with its trees and houses (the highest of a few points of each cell), outside the coarse one
    const t0 = performance.now(), ok = await PL.preload(box[0], box[1], box[2], box[3]);
    console.log('fine terrain', ok, Math.round(performance.now() - t0), 'ms');
    const a = new Float32Array(nx * nz);
    for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
      const x = x0 + i * STEP, z = z0 + j * STEP;
      if (x < box[0] || x > box[2] || z < box[1] || z > box[3]) { a[j * nx + i] = T.coarseAt(x, z); continue; }
      let m = PL.floorAt(x, z, 4);
      for (const [u, w] of [[-9, -9], [9, -9], [-9, 9], [9, 9]]) m = Math.max(m, PL.floorAt(x + u, z + w, 4));
      // (walls: lines on the map no line may cross, as a rope with no room over it)
      for (const [[ax, az], [bx, bz]] of walls) {
        const ux = bx - ax, uz = bz - az, u = Math.max(0, Math.min(1, ((x - ax) * ux + (z - az) * uz) / (ux * ux + uz * uz)));
        if (Math.hypot(x - ax - ux * u, z - az - uz * u) < 40) m = 1e5;
      }
      a[j * nx + i] = m;
    }
    console.log('floor grid', Math.round(performance.now() - t0), 'ms');
    let s = ''; const u8 = new Uint8Array(a.buffer); for (let i = 0; i < u8.length; i += 32768) s += String.fromCharCode.apply(null, u8.subarray(i, i + 32768));
    // where the pilots let go: the player (side 0) and the rivals beside him; from a helicopter out of its hover
    const v = { set(x, y, z) { this.x = x; this.y = y; this.z = z; return this; }, copy(o) { return this.set(o.x, o.y, o.z); }, add(o) { return this.set(this.x + o.x, this.y + o.y, this.z + o.z); } };
    const H = W.heli, starts = [], stands = [];
    if (H && hover) { H.place(...hover); W.syncExit(); }
    sides.forEach((sd, k) => {
      if (H && H.kind === 'balloon') {
        // in the basket: the player on the front step, the rivals beside him and on the side wall (balloon.js stand)
        const q = H.group.position.clone(), o = H.group.position.clone();
        if (!k) { q.copy(G.START); H.door(o, 1.2, -0.7); stands.push([q.x, q.y, q.z, H.h]); }
        else stands.push([q.x, q.y, q.z, H.stand(k, q, o)]);
        starts.push({ x: o.x, y: o.y, z: o.z, h: H.h, V: 9, gam: H.climb - 0.08 });
      } else if (H) {
        // on the skids: the player's place, and the rivals on the other skid or ahead of him (seat: [which skid, metres along it,
        // how far out and ahead he pushes off])
        const [sk, dz, out = 1.2, fwd = 0] = k ? seats[k - 1] : [1, 0], q = H.group.localToWorld(H.group.position.clone().set(1.12 * sk, -1.46, 0.35 + dz)), o = H.group.localToWorld(H.group.position.clone().set((1.12 + out) * sk, -1.46 - 0.7, 0.35 + dz + fwd));
        if (!k) { q.copy(G.START); H.door(o, 1.2, -0.7); }
        stands.push([q.x, q.y, q.z, H.h + 1.25 * sk]);
        starts.push({ x: o.x, y: o.y, z: o.z, h: H.h, V: 9, gam: H.climb - 0.08 });
      } else {
        W.fromExit(v, sd, 0, sd ? -2.4 - Math.abs(sd) * 0.25 : -1.2); stands.push([v.x, G.groundH(v.x, v.z), v.z, G.START.h]);
        W.fromExit(v, sd, 0.6, 0.4); starts.push({ x: v.x, y: v.y, z: v.z, h: G.START.h, V: 9, gam: 0.2 });
      }
    });
    return { b64: btoa(s), I: { x0, z0, nx, nz, step: STEP }, starts, stands, exit: PL.exit(starts[0]), TX: PL.TX, TZ: PL.TZ, yLZ: PL.yLZ, TBG: PL.TBG, slopes: speeds.map(V => PL.slopeAt(V)), heli: !!H };
  }, { STEP, speeds: C.speeds, sides: [0, ...C.bots.map(q => q.side)], seats: C.bots.map(q => q.seat || [-1, 0]), box: C.box, hover: C.hover, walls: C.walls || [] });
  const buf = Buffer.from(info.b64, 'base64'), H = new Float32Array(buf.buffer, buf.byteOffset, buf.length / 4);
  console.log(map, 'grid', info.I.nx, info.I.nz, 'exit', JSON.stringify(info.exit, (k, v) => typeof v === 'number' ? +v.toFixed(2) : v), 'LZ', info.TX, info.TZ, Math.round(info.yLZ), 'slopes', info.slopes.map(x => x.toFixed(3)).join(' '));

  // ---- 2. the lines
  const e = info.exit, st = [e.x, e.y - 10, e.z, e.h];
  const line = (name, c, extra = {}) => {
    const k = C.speeds.filter(V => V <= (c.vmax || 999)).length;
    return Object.assign({ name, start: st, slopes: info.slopes.slice(0, k), speeds: C.speeds.slice(0, k), end: Object.assign({ cone: 1, x: info.TX, z: info.TZ, ylz: info.yLZ, tol: 2 }, c.end, c.end.c ? { k: info.TBG * c.end.c } : {}) }, c.dp, extra);
  };
  const cfg = { grid: C.grid || 60, box: C.box, prof: 0, lines: [line('Parcours', C.ring, { stamp: 0, legs: C.ring.legs }), ...C.bots.map(q => line(q.name, q, { legs: q.legs }))] };
  for (const L of cfg.lines) if (!L.legs) delete L.legs;
  if (process.env.DUMP) { fs.writeFileSync(process.env.DUMP + '.json', JSON.stringify(info.I)); fs.writeFileSync(process.env.DUMP + '.bin', buf); fs.writeFileSync(process.env.DUMP + '.cfg.json', JSON.stringify(cfg)); }   // (to try the search alone: node tools/route_dp.js)
  const lines = findLines(info.I, H, cfg);
  if (lines.length < cfg.lines.length) { console.log('not every line was found'); await b.close(); process.exit(1); }
  // the rivals leave the exit side by side: each line begins in a lane of its own and runs into its course over the first 700 m
  C.bots.forEach((q, k) => {
    const L = lines[k + 1].line, sx = Math.cos(e.h), sz = -Math.sin(e.h);
    let d = 0;
    for (let i = 0; i < L.length && d < 700; i++) {
      if (i) d += Math.hypot(L[i][0] - L[i - 1][0], L[i][2] - L[i - 1][2]);
      const u = Math.min(1, d / 700), w = (q.lane || 0) * (1 - u * u * (3 - 2 * u));
      L[i][0] += sx * w; L[i][2] += sz * w;
    }
  });

  // ---- 3. fly them
  const res = await p.evaluate(async ({ lines, C, starts }) => {
    const { pack } = await import('/tools/plan_course.js');
    const PL = window.__PL, r1 = v => (typeof v === 'number' ? +v.toFixed(1) : v);
    const out = { rings: null, bots: [], view: [] };
    lines.forEach((L, k) => {
      const c = k ? C.bots[k - 1] : C.ring, o = Object.assign({ VD: 120, VT: 51, clear: 10 }, c.pilot || {});
      // a given stretch (the Crack) is flown exactly: on the line, at its height
      const legs = []; let i0 = 0;
      for (const [a, b] of L.fixed || []) { if (a > i0 + 1) legs.push({ line: L.line.slice(i0, a) }); legs.push({ line: L.line.slice(a, b + 1), o: { sag: 0, la: 0.45, clear: 6 } }); i0 = b + 1; }
      if (i0 < L.line.length - 1) legs.push({ line: L.line.slice(i0) });
      const fl = PL.flySuit(starts[k], o, legs);
      const S = fl.S, e = S[S.length - 1];
      let low = 1e9, near = 0, n = 0, vmax = 0, vsum = 0, dev = 0;
      for (let i = 150; i < S.length; i += 3) { const a = S[i].y - PL.floorAt(S[i].x, S[i].z, 3); low = Math.min(low, a); n++; if (a < 60) near++; vmax = Math.max(vmax, S[i].V); vsum += S[i].V; }
      if (fl.hit) console.log('   ' + S.filter((_, i) => i % 30 === 0).slice(-18).map(a => `${a.t.toFixed(0)}s ${Math.round(a.x)},${Math.round(a.y)},${Math.round(a.z)} L${a.leg} ${Math.round(a.V * 3.6)} agl${Math.round(a.y - PL.gh(a.x, a.z))}`).join(' | '));
      if (C.near) console.log('   near ' + S.filter((a, i) => i % 9 === 0 && Math.hypot(a.x - C.near[0], a.z - C.near[1]) < C.near[2]).map(a => `${a.t.toFixed(1)} ${Math.round(a.x)},${Math.round(a.y)},${Math.round(a.z)} ${Math.round(a.V * 3.6)} ${Math.round(a.y - PL.gh(a.x, a.z))}`).join('|'));
      const aim = c.land || [0, 0];
      const r = fl.hit ? null : PL.land(fl, PL.TX + aim[0], PL.TZ + aim[1], c.margin ?? 20, o);
      console.log(L.name, 'suit', r1(e.t) + ' s', Math.round(e.s) + ' m', fl.hit ? `HIT ${fl.hit} at ${Math.round(e.x)} ${Math.round(e.y)} ${Math.round(e.z)} leg ${e.leg} V ${Math.round(e.V * 3.6)}` : 'ok', 'minClr', r1(low), 'near', Math.round(near / n * 100) + '%', 'v', Math.round(vsum / n * 3.6), 'vmax', Math.round(vmax * 3.6),
        r ? `| land ${r.landed}${r.late ? ' LATE' : ''} T ${r1(r.tdT)} open ${Math.round(r.openAgl)} m at ${Math.round(r.openV * 3.6)} km/h @${r1(r.tOpen)} canopy ${r1(r.tdT - r.tOpen)} s off ${r1(r.off)} fd ${r.fd} hit ${r.hit}` : '');
      if (C.near && r) console.log('   home ' + r.S.slice(S.length).filter((a, i) => i % 15 === 0).map(a => `${a.t.toFixed(1)} ${Math.round(a.x)},${Math.round(a.y)},${Math.round(a.z)} ${Math.round(a.V * 3.6)} ${Math.round(a.y - PL.gh(a.x, a.z))}${a.c ? ' c' : ''}`).join('|'));
      const F = r && r.landed ? r.S : S;
      out.view.push({ name: L.name, pts: F.filter((_, i) => i % 6 === 0).map(a => [Math.round(a.x), Math.round(a.z)]), dots: [] });
      if (!k) {
        // the rings: along the wingsuit part of the flight, up to where he flares
        const iF = r && r.tOpen ? Math.round(r.tOpen * 30) - 45 : S.length - 1, Sr = (r && r.tOpen ? r.S : S).slice(0, Math.max(60, iF));
        // (marksAt: places a ring has to stand at, [x, z, radius, height?]: where the flight passes nearest to them; with a height,
        //  the ring stands there and not where the planner's pilot happened to be)
        const marks = (c.marksAt || []).map(([x, z, r, y]) => { let bi = 0, bd = 1e9; Sr.forEach((a, i) => { const d = Math.hypot(a.x - x, a.z - z); if (d < bd) { bd = d; bi = i; } }); return { t: Sr[bi].t, r, y }; });
        const rings = PL.ringsAlong(Sr, { gap: c.gap || 4.5, first: c.first || 6.5, r: c.r || 12, rEnd: 16, marks });
        for (const m of marks) if (m.y) { let best = null; for (const q of rings) if (!best || Math.abs(q.t - m.t) < Math.abs(best.t - m.t)) best = q; if (best) { best.agl += Math.round(m.y - best.y); best.y = m.y; } }
        out.rings = rings.map(q => [q.x, q.y, q.z, q.r, q.yaw]);
        out.ringT = r ? r1(r.tdT) : 0; out.ringInfo = rings.map(q => `${q.t}s ${q.agl}m r${q.r}${q.lift > 0.5 ? ' +' + q.lift : ''}`).join(' | ');
        out.view[0].dots = rings.map(q => [q.x, q.z]);
      } else if (r && r.landed) out.bots.push({ name: c.name, tint: c.tint, accent: c.accent, canopy: c.canopy, T: r1(r.tdT), tOpen: r1(r.tOpen), miss: r1(r.miss), track: pack(r.S) });
    });
    return out;
  }, { lines, C, starts: info.starts });
  console.log('rings', res.rings.length, res.ringInfo);
  if (viewFile) fs.writeFileSync(viewFile, JSON.stringify(res.view));
  if (res.bots.length === C.bots.length) {
    res.bots.forEach((q, k) => { q.stand = info.stands[k + 1].map(v => +v.toFixed(2)); });
    const course = { map, hover: C.hover, start: info.starts[0], rings: res.rings, ringT: res.ringT, bots: res.bots };
    const f = path.join(ROOT, 'data', map, 'course.json');
    fs.writeFileSync(f, JSON.stringify(course));
    console.log('wrote', f, fs.statSync(f).size, 'bytes', '· times', res.bots.map(q => `${q.name} ${q.T}`).join(', '));
  } else console.log('NOT WRITTEN: a rival did not land');
  await b.close();
})();
