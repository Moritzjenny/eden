// What bake_course.js bakes for each map: the box the lines are searched in, the parcours line and the three rivals.
// dp: weights of the line search (route_dp.js): agl/fade = how near the ground counts, wp = worth of nearness per metre,
// wt = cost of a second, wl = cost of a metre, wr = keep away from the lines found before, wturn = cost of a turn.
// end: the line ends on the cone above the landing field from which the canopy just makes it (dmin..dmax metres out:
// the nearer, the lower the pilot pulls and the sooner he is down).
const RIVALS = [
  { name: 'Rot', tint: '#ff4a3d', accent: '#ffd23d', canopy: ['#ff4a3d', '#ffd23d', '#ff4a3d', '#f4f1ea', '#ff4a3d', '#ffd23d', '#ff4a3d'] },
  { name: 'Blau', tint: '#3a8cff', accent: '#e8f3ff', canopy: ['#3a8cff', '#e8f3ff', '#3a8cff', '#1d4fa8', '#3a8cff', '#e8f3ff', '#3a8cff'] },
  { name: 'Grün', tint: '#3bd65a', accent: '#1a1c22', canopy: ['#3bd65a', '#1a1c22', '#3bd65a', '#f4f1ea', '#3bd65a', '#1a1c22', '#3bd65a'] },
];
// The Crack: to the lip of the alp above its head, down the slot, and on from its mouth (he comes out fast: the line goes on
// from as high as that speed is worth)
const CRACK = [
  { end: { x: -700, z: -2300, r: 60, y0: 1488, y1: 1530, h: 0.306, tol: 1, wd: 0.5 } },
  { fixed: [[-700, 1494, -2300], [-640, 1459, -2110], [-540, 1362, -2000], [-440, 1262, -1900], [-360, 1165, -1820], [-320, 1080, -1740], [-318, 990, -1620], [-320, 900, -1480]] },
  { start: [-320, 1060, -1480, 0] },
];
const bot = (k, dp, end, o = {}) => Object.assign({}, RIVALS[k], { dp, end }, o);
module.exports = {
  jungfrau: {
    box: [-1500, -400, 6600, 7200], speeds: [50, 60, 68, 75, 82, 88],
    ring: { vmax: 82, dp: { cmin: 12, agl: 22, fade: 80, wp: 1, wl: 0.12, wturn: 10 }, end: { rl0: 60, rl1: 160, dmin: 250, dmax: 480 }, gap: 4.5, pilot: { tol: 12, agl: 24, sag: 45, aglFlare: 110, aglPull: 70 } },
    bots: [
      bot(0, { cmin: 12, agl: 24, fade: 100, wp: 1, wt: 40, wturn: 10 }, { rl0: 60, rl1: 120, dmin: 120, dmax: 300 }, { side: -5, lane: -14, land: [-6, 3], pilot: { tol: 6, agl: 20, sag: 45, aglFlare: 85, aglPull: 55 } }),
      bot(1, { cmin: 12, agl: 24, fade: 100, wp: 1, wt: 40, wr: 1.5, wturn: 10 }, { rl0: 60, rl1: 120, dmin: 120, dmax: 300 }, { side: 5, lane: 14, land: [5, -5], pilot: { tol: 6, agl: 26, sag: 45, aglFlare: 85, aglPull: 55 } }),
      bot(2, { cmin: 12, agl: 24, fade: 100, wp: 1, wt: 40, wr: 1.5, wturn: 10 }, { rl0: 60, rl1: 120, dmin: 120, dmax: 300 }, { side: 10, lane: 28, land: [2, 7], pilot: { tol: 6, agl: 32, sag: 45, aglFlare: 85, aglPull: 55 } }),
    ],
  },
  // the helicopter hovers above the summit of Piz Mezzaun, nose to the valley: the north face falls away below the skid
  engadin: {
    hover: [430, 3085, 3650, -2.96],
    box: [-2400, 0, 2600, 4600], speeds: [52, 60, 68, 75, 82, 90],
    ring: { vmax: 82, dp: { cmin: 12, agl: 22, fade: 80, wp: 1, wl: 0.12, wturn: 10 }, end: { rl0: 60, rl1: 160, dmin: 250, dmax: 500 }, gap: 4.5, pilot: { tol: 12, agl: 24, sag: 45, aglFlare: 110, aglPull: 70 } },
    bots: [
      bot(0, { cmin: 12, agl: 24, fade: 100, wp: 1, wt: 40, wturn: 10 }, { rl0: 60, rl1: 130, dmin: 300, dmax: 520 }, { seat: [-1, 0.6, 4, 1], lane: -14, land: [-6, 3], pilot: { tol: 6, agl: 20, sag: 45, aglFlare: 85, aglPull: 55 } }),
      bot(1, { cmin: 12, agl: 24, fade: 100, wp: 1, wt: 40, wr: 1.5, wturn: 10 }, { rl0: 60, rl1: 130, dmin: 300, dmax: 520 }, { seat: [1, 1.3, 6, 1], lane: 14, land: [5, -5], pilot: { tol: 6, agl: 26, sag: 45, aglFlare: 85, aglPull: 55 } }),
      bot(2, { cmin: 12, agl: 24, fade: 100, wp: 1, wt: 40, wr: 1.5, wturn: 10 }, { rl0: 60, rl1: 130, dmin: 300, dmax: 520 }, { seat: [-1, -1.1, 8, 1], lane: -28, land: [2, 7], pilot: { tol: 6, agl: 32, sag: 45, aglFlare: 85, aglPull: 55 } }),
    ],
  },
  // the parcours and one rival go down the wall into the Crack (the slot's own line, flown in a dive) and out over the alp to the lake
  walensee: {
    box: [-3000, -3700, 1500, 800], speeds: [52, 60, 68, 75, 82, 90, 100],
    ring: { dp: { cmin: 12, agl: 22, fade: 80, wp: 1, wl: 0.12, wturn: 10 }, end: { rl0: 60, rl1: 160, dmin: 250, dmax: 500 }, gap: 4, legs: CRACK, pilot: { tol: 12, agl: 24, sag: 45, aglFlare: 110, aglPull: 70 } },
    bots: [
      bot(0, { cmin: 12, agl: 24, fade: 100, wp: 1, wt: 40, wturn: 10 }, { rl0: 60, rl1: 140, dmin: 380, dmax: 650 }, { side: -5, lane: -14, land: [-6, 3], legs: CRACK, pilot: { tol: 6, agl: 20, sag: 45, aglFlare: 85, aglPull: 55 } }),
      bot(1, { cmin: 12, agl: 24, fade: 100, wp: 1, wt: 90, wr: 1.5, wturn: 10 }, { rl0: 60, rl1: 130, dmin: 300, dmax: 520 }, { side: 5, lane: 14, land: [5, -5], pilot: { tol: 6, agl: 26, sag: 45, aglFlare: 85, aglPull: 55 } }),
      bot(2, { cmin: 12, agl: 24, fade: 100, wp: 1, wt: 90, wr: 1.5, wturn: 10 }, { rl0: 60, rl1: 130, dmin: 300, dmax: 520 }, { side: 10, lane: 28, land: [2, 7], pilot: { tol: 6, agl: 32, sag: 45, aglFlare: 85, aglPull: 55 } }),
    ],
  },
};
