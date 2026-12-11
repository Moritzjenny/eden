import * as THREE from './vendor/three.module.min.js';
import { loadTerrain } from './terrain.js';
import { buildForest } from './forest.js';
import { loadBuildings } from './buildings.js';
import { createHeli } from './heli.js';
import { loadLifts } from './lifts.js';
import { createBalloon } from './balloon.js';
import { loadRail } from './rhb.js';
import { buildAir } from './air.js';

// ============================================================
//  The world: a real piece of the Alps (swisstopo elevation + aerial photos), the trees and houses
//  standing on it, the exit board high on the mountain and the landing field in the valley.
// ============================================================

// exit / lz: a named spot of the map's meta.json or [x, z]; turn: board heading relative to the line to the
// landing field; ledge: length of a rock spur built out from the slope where the mountain has no wall to jump off;
// heli: instead of an exit on the mountain, a helicopter flying a round ([x, altitude, z], closed) over the named summits
// (peaks: [name, x, z] and, for a place that is no summit, its sign and how many seconds before it the skip button sets the
// machine down; the round starts before the first of them)
// (or, with hover: [x, altitude, z, heading], one that stands in the air at one place)
export const MAPS = {
  jungfrau: {
    title: 'JUNGFRAU · LAUTERBRUNNEN', short: 'Jungfrau', data: 'data/jungfrau/', exit: 'jungfrau', lz: 'lz_tal', turn: -0.35, ledge: 0,
    treeLine: 2280, leafy: 0.45, houses: 'chalet',
    go: 'Freeflight ins Tal',
    info: ['🏔️ Absprung auf 4056 m an der Jungfrau, 3250 Höhenmeter bis ins Lauterbrunnental', '🪂 Am Ende: Flare &amp; Schirm auf die Wiese im Talboden (Lichtsäule)', '💦 Lütschine und Bergseen sind echtes Wasser: unter 3 m taucht ein Fuss ein'],
  },
  engadin: {
    title: 'ENGADIN · ZUOZ', short: 'Engadin', data: 'data/engadin/', lz: [-120, 700], best: 'engadin-heli',
    heli: {
      speed: 68,
      path: [[412, 3230, 3626], [1800, 3310, 3590], [3207, 3420, 3720], [3880, 3420, 3480], [4080, 3390, 2980], [3860, 3340, 2560], [3493, 3300, 2414],
        // down across the valley to S-chanf, then up the valley straight at Zuoz (the village lies ahead and below for half a
        // minute), over its square, and round to the left up the west side of Piz Mezzaun again
        [3200, 3145, 1500], [2700, 2960, 500], [2450, 2855, -100], [2290, 2785, -490], [1900, 2715, -650], [1000, 2560, -320], [0, 2450, 40],
        [-900, 2560, 600], [-1500, 2695, 1150], [-1700, 2820, 1900], [-1300, 2955, 2600], [-800, 3065, 3050], [-430, 3140, 3280], [-60, 3215, 3570]],
      peaks: [['Piz Mezzaun', 412, 3626], ['Piz Uter', 3207, 3720], ['Piz Arpiglia', 3493, 2414], ['Zuoz', 0, 40, '⛪', 22]],
    },
    treeLine: 2380, leafy: 0.06, houses: 'engadin',
    // Zuoz stands as it is built (data/engadin/models.bin: every house in its true shape, San Luzi with its needle of a spire);
    // of the other villages the church of S-chanf is named
    models: 1,
    churches: [{ nave: [1791.4, -998.5], tower: [1805, -1013], h: 40 }],
    // a suit a little better than the usual one (best glide 3.6:1 instead of 2.5:1, hands off 3.3:1): the valley is wide
    suit: { CD0: 0.10, k: 0.193, G0: -0.29 },
    goLabel: 'Einsteigen', go: 'Heli-Runde: drei Gipfel und das Dorf · Ziel Zuoz',
    info: ['🚁 Der Heli fliegt mit 245 km/h seine Runde: Piz Mezzaun → Piz Uter → Piz Arpiglia → talaufwärts über Zuoz. Spring ab, wo du willst', '🪂 Landung auf der Wiese am Dorfrand von Zuoz (Lichtsäule)', '💦 Inn und Bergseen (Lej da Prastinaun am Piz Uter): unter 3 m taucht ein Fuss ein'],
  },
  walensee: {
    title: 'CHURFIRSTEN · WALENSEE', short: 'Walensee', data: 'data/walensee/', exit: 'sputnik', lz: 'lz_see', turn: -0.33, ledge: 0,
    lzName: 'Seewiese', lz2: { at: 'sennhof', name: 'Sennhof' },
    // the gorge of the Schattenbach through the wall below the Hinterrugg: its bed from the step at the top to where it opens
    // the Schattenbach gorge: the lip of the alp above its head, then points along the bed of the slot, which runs south-east and turns south (world x, z)
    crack: [[-640, -2110], [-540, -2000], [-440, -1900], [-360, -1820], [-320, -1740]],
    treeLine: 1880, leafy: 0.55, houses: 'chalet',
    suit: { CD0: 0.10, k: 0.193, G0: -0.29 },          // (the suit of the Engadin: from the Crack it is a long way to the lake)
    go: 'Sputnik → The Crack → Walensee',
    info: ['🏔️ Absprung am «Sputnik» auf dem Hinterrugg (2285 m)', '🤘 «The Crack»: der hellblauen Lichtsäule nach, an der Kante steil andrücken, rein in die Schlucht', '🪂 Landung auf der Wiese am See oder, wie die Basejumper, auf dem Sennhof (Lichtsäulen)', '💦 Tief über dem See: unter 3 m taucht ein Fuss ein'],
  },
  dixence: {
    title: 'GRANDE DIXENCE · LAC DES DIX', short: 'Dixence', data: 'data/dixence/', lz: [60, -1480], lzName: 'Landewiese',
    // the machine stands over the lake, its nose to the dam: steep down to the water, touch it, and up over the wall
    heli: { hover: [-185, 3300, 1500, 3.058], name: 'Lac des Dix' },
    treeLine: 2250, leafy: 0.08, houses: 'chalet',
    suit: { CD0: 0.10, k: 0.193, G0: -0.29 },
    goLabel: 'Einsteigen', go: 'Stausee-Challenge: See berühren → über die Mauer',
    info: ['🚁 Der Heli schwebt 980 m über dem Lac des Dix, die Nase zur Grande Dixence (285 m – die höchste Gewichtsstaumauer der Welt)',
      '💦 Stausee-Challenge: steil hinunter, mit dem Fuss den See berühren, dann hochziehen und über die Mauerkrone – 44 m über dem Wasser. Je schneller am Wasser, desto höher kommst du',
      '🪂 Hinter der Krone 285 m die Mauer hinab ins Val des Dix, Landung auf der Wiese (Lichtsäule)'],
  },
  matterhorn: {
    title: 'MATTERHORN · ZERMATT', short: 'Matterhorn', data: 'data/matterhorn/', lz: [-425, 1095], lzName: 'Landewiese an der Vispa', best: 'matterhorn-heli',
    heli: {
      speed: 68,
      // along the north face at 4320 m (the wall 270 m to the right), over the Theodul glacier to the Klein Matterhorn, across the
      // Gorner glacier to the Gornergrat, down over Riffelalp to Zermatt and up the Zmutt valley to the face again
      path: [[-7700, 4280, 4150], [-6880, 4320, 4560], [-5900, 4250, 4450], [-4700, 4200, 5600], [-3300, 4150, 7500], [-1700, 4100, 8650], [0, 3950, 7900],
        [1700, 3650, 5800], [2600, 3450, 4250], [2000, 3150, 2700], [900, 2700, 1300], [0, 2300, 0], [-1300, 2550, 600], [-2900, 3050, 1500],
        [-4600, 3550, 2500], [-6000, 3950, 3200], [-7200, 4200, 3500]],
      peaks: [['Matterhorn', -6879, 4928], ['Klein Matterhorn', -1423, 9153], ['Gornergrat', 2969, 4166], ['Zermatt', 0, 0, '⛪', 22]],
    },
    treeLine: 2250, leafy: 0.05, houses: 'chalet',
    // Zermatt stands as it is built (models.bin); the cable cars and the Gornergrat railway run (lifts.json)
    models: 1, lifts: 1,
    credit: 'Italien: Höhen AWS Terrain Tiles',
    suit: { CD0: 0.10, k: 0.193, G0: -0.29 },
    goLabel: 'Einsteigen', go: 'Heli-Runde: Matterhorn-Nordwand · Ziel Zermatt',
    info: ['🚁 Der Heli fliegt seine Runde: an der Matterhorn-Nordwand entlang (4320 m) → Klein Matterhorn → Gornergrat → über Zermatt. Spring ab, wo du willst – von der Nordwand sind es 2700 Höhenmeter bis ins Dorf',
      '🚡 Die Seilbahnen fahren: Seile, Masten, Gondeln und die Gornergratbahn sind echte Hindernisse – unten durch oder knapp vorbei gibt Punkte',
      '🪂 Landung auf der Wiese an der Vispa, gleich neben der Talstation (Lichtsäule) – Achtung, Seile im Anflug!'],
  },
  landwasser: {
    title: 'LANDWASSERVIADUKT · FILISUR', short: 'Landwasser', data: 'data/landwasser/', lz: [-295, 295], lzName: 'Wiese an der Landwasser', late: 300,
    // the balloon stands in the still morning air over the Landwasser gorge, 1.4 km up the valley from the viaduct, its front to it
    heli: { balloon: true, hover: [1150, 1950, -760, -0.987], name: 'Ballon', menuCam: [-16, -9, -30, 18, 14, 40], rideCam: [3, 6, -24, 0, -14, 40] },
    // the Albula line (rail.json): the viaduct, its train, the overhead line; 'viadukt' is the spot it is loaded around
    rail: 'viadukt',
    treeLine: 2150, leafy: 0.3, houses: 'engadin',
    suit: { CD0: 0.10, k: 0.193, G0: -0.29 },
    goLabel: 'Einsteigen', go: 'Ballon → Landwasserschlucht → durch den Bogen',
    info: ['🎈 Absprung aus dem Heissluftballon, 800 m über der Landwasserschlucht, 1,4 km vor dem Viadukt',
      '🌉 Flieg durch einen Bogen (65 m hoch, 20 m weit) – am besten den dritten, über dem Fluss. Die RhB fährt drüber, wenn du kommst: unter dem Zug durch = grosser Bonus',
      '🪂 Landung auf der Wiese 400 m hinter dem Viadukt (Lichtsäule): Tempo aus dem Sturzflug mitnehmen, flach über den Fluss, dann öffnen'],
    ringsSub: ' Ringe · durch den Bogen',
  },
  saentis: {
    title: 'SÄNTIS · ÄSCHER', short: 'Säntis', data: 'data/saentis/', lz: [925, -120], lzName: 'Landewiese Wasserauen', best: 'saentis-heli',
    heli: {
      speed: 68,
      // past the transmitter on the Säntis, along the northern chain (Altenalptürm, Schäfler) and in front of the Äscher, over
      // Wasserauen to the Hoher Kasten, back over the Sämtisersee, Bollenwees, the Kreuzberge and the Altmann to the Säntis
      path: [[-3900, 2700, 2300], [-2900, 2500, 1700], [-1900, 2300, 1100], [-800, 2100, 700], [300, 1750, 150], [1500, 1700, -600], [3500, 1900, -800],
        [5000, 2150, 300], [3200, 2100, 1600], [1200, 2200, 3600], [200, 2350, 4800], [-1000, 2420, 5300], [-2500, 2550, 5150], [-3700, 2650, 4650],
        [-5000, 2680, 4350], [-5250, 2700, 3700], [-4800, 2750, 2900]],
      // (it waits over the Altenalp: from there a suit still reaches Wasserauen; from the Säntis it is 6.5 km, too far)
      peaks: [['Altenalptürm', -2652, 1381], ['Äscher', 0, 0, '🏠', 25], ['Hoher Kasten', 5344, -39], ['Kreuzberge', -47, 4994], ['Altmann', -3226, 4873], ['Säntis', -5364, 3775]],
    },
    treeLine: 1750, leafy: 0.25, houses: 'chalet',
    // the summit station of the Säntis, the Äscher under its wall and the inns of the Alpstein as they are built (models.bin);
    // the cable cars run (lifts.json)
    models: 1, lifts: 1,
    suit: { CD0: 0.10, k: 0.193, G0: -0.29 },
    // the sky (air.js): paragliders turning in the thermals in front of the Ebenalp, over the Schwendetal and the Wasserauen
    // valley, by the Seealpsee and the Hoher Kasten; two lines from the launch on the Ebenalp (above the Äscher wall) down
    // to the landing field at Wasserauen, flown twice each; gliders on the northern chain, the middle chain and from the
    // Altmann to the Säntis. The transmitter on the Säntis (123.5 m); a pass close by the Äscher and over the summit
    air: {
      para: [
        { thermal: { c: [130, 140], r: 42, y: [1660, 1880], turns: 4, out: [420, 260], dir: 1 }, colors: ['#e8452c', '#f3c623'], phase: 0 },
        { thermal: { c: [-330, 260], r: 45, y: [1860, 2080], turns: 5, out: [380, 360], dir: -1 }, colors: ['#1f6fd1', '#f4f4f0'], phase: 70 },
        { thermal: { c: [470, 680], r: 40, y: [1380, 1600], turns: 4, out: [-360, -140], dir: 1 }, colors: ['#27a844', '#f4f4f0', '#1b1b1b'], phase: 35 },
        { thermal: { c: [1500, -420], r: 45, y: [1250, 1460], turns: 4, out: [-320, 300], dir: -1 }, colors: ['#8b2fc9', '#ff8c1a'], phase: 120 },
        { thermal: { c: [5050, -250], r: 48, y: [1760, 1980], turns: 4, out: [-380, -300], dir: 1 }, colors: ['#e0115f', '#00a0d6'], phase: 15 },
        { thermal: { c: [-1350, 1250], r: 44, y: [1860, 2080], turns: 5, out: [400, -250], dir: -1 }, colors: ['#ffd400', '#222222'], phase: 160 },
        { pts: [[-140,1616,-40],[-20,1614,40],[100,1583,190],[380,1530,360],[500,1510,400],[535,1495,315],[620,1480,280],[705,1465,315],[740,1450,400],[705,1435,485],[620,1420,520],[535,1405,485],[500,1391,400],[535,1376,315],[620,1361,280],[705,1346,315],[740,1331,400],[705,1316,485],[620,1301,520],[535,1286,485],[500,1271,400],[535,1257,315],[620,1242,280],[705,1227,315],[740,1212,400],[880,1176,230],[925,1167,191],[975,1154,249],[1051,1142,255],[1109,1129,205],[1115,1117,129],[1065,1105,71],[989,1092,65],[931,1080,115],[925,1067,191],[975,1055,249],[1051,1043,255],[1109,1030,205],[1115,1018,129],[1065,1005,71],[989,993,65],[931,981,115],[925,968,191],[1120,917,-60],[1040,904,-55],[960,891,-50],[870,876,-45]], period: 640, phase: 0, colors: ['#ff6a00', '#ffffff'] },
        { pts: [[-120,1618,-20],[0,1616,70],[120,1571,330],[260,1516,640],[310,1496,760],[342,1482,838],[420,1469,870],[498,1455,838],[530,1442,760],[498,1428,682],[420,1415,650],[342,1401,682],[310,1388,760],[342,1375,838],[420,1361,870],[498,1348,838],[530,1334,760],[498,1321,682],[420,1307,650],[342,1294,682],[310,1280,760],[650,1217,560],[780,1175,330],[833,1164,287],[805,1153,220],[833,1141,153],[900,1130,125],[967,1118,153],[995,1106,220],[967,1095,287],[900,1083,315],[833,1071,287],[805,1060,220],[833,1048,153],[900,1037,125],[967,1025,153],[995,1013,220],[967,1002,287],[900,990,315],[833,979,287],[1110,919,40],[1060,906,-30],[960,890,-35],[880,877,-30]], period: 640, phase: 330, colors: ['#0090c8', '#c8e000'] },
        { pts: [[-140,1616,-40],[-20,1614,40],[100,1583,190],[380,1530,360],[500,1510,400],[535,1495,315],[620,1480,280],[705,1465,315],[740,1450,400],[705,1435,485],[620,1420,520],[535,1405,485],[500,1391,400],[535,1376,315],[620,1361,280],[705,1346,315],[740,1331,400],[705,1316,485],[620,1301,520],[535,1286,485],[500,1271,400],[535,1257,315],[620,1242,280],[705,1227,315],[740,1212,400],[880,1176,230],[925,1167,191],[975,1154,249],[1051,1142,255],[1109,1129,205],[1115,1117,129],[1065,1105,71],[989,1092,65],[931,1080,115],[925,1067,191],[975,1055,249],[1051,1043,255],[1109,1030,205],[1115,1018,129],[1065,1005,71],[989,993,65],[931,981,115],[925,968,191],[1120,917,-60],[1040,904,-55],[960,891,-50],[870,876,-45]], period: 700, phase: 170, colors: ['#d81e2a', '#222222'] },
        { pts: [[-120,1618,-20],[0,1616,70],[120,1571,330],[260,1516,640],[310,1496,760],[342,1482,838],[420,1469,870],[498,1455,838],[530,1442,760],[498,1428,682],[420,1415,650],[342,1401,682],[310,1388,760],[342,1375,838],[420,1361,870],[498,1348,838],[530,1334,760],[498,1321,682],[420,1307,650],[342,1294,682],[310,1280,760],[650,1217,560],[780,1175,330],[833,1164,287],[805,1153,220],[833,1141,153],[900,1130,125],[967,1118,153],[995,1106,220],[967,1095,287],[900,1083,315],[833,1071,287],[805,1060,220],[833,1048,153],[900,1037,125],[967,1025,153],[995,1013,220],[967,1002,287],[900,990,315],[833,979,287],[1110,919,40],[1060,906,-30],[960,890,-35],[880,877,-30]], period: 700, phase: 520, colors: ['#5a3fc0', '#ff9fd0'] },
      ],
      gliders: [
        { ridge: { a: [-5069, 3113], b: [-2398, 888], side: 1, r: 170, y: [2600, 2380], wave: 25 }, v: 31, phase: 0, trim: '#d2232a' },
        { ridge: { a: [-1050, 3800], b: [-760, 2350], side: 1, r: 160, y: [2360, 2300], wave: 20 }, v: 29, phase: 90, trim: '#1d5fbf' },
        { ridge: { a: [-3719, 4957], b: [-5101, 4248], side: 1, r: 180, y: [2600, 2620], wave: 15 }, v: 32, phase: 40, trim: '#ff8a00' },
      ],
      masts: [{ at: [-5406.5, 3779.4], y0: 2484, h: 123.5, name: 'Säntis-Sendeturm', near: 'KNAPP AM SENDETURM! 📡', pts: 800 }],
      marks: [{ at: [0, 1480, 0], r: 48, pts: 800, label: 'AM ÄSCHER VORBEI! 🏠' }, { at: [-5364, 2515, 3775], r: 45, pts: 600, label: 'ÜBER DEN SÄNTISGIPFEL!' }],
    },
    goLabel: 'Einsteigen', go: 'Heli-Runde: Säntis · Äscher · Hoher Kasten',
    info: ['🚁 Der Heli fliegt seine Runde: am Säntis-Sendeturm vorbei, den Altenalptürm und dem Schäfler entlang zum Äscher, über Wasserauen zum Hoher Kasten und über die Kreuzberge zurück',
      '🏠 Das Berggasthaus Äscher klebt unter der Felswand der Ebenalp: knapp daran vorbei gibt Punkte. Gleitschirme und Segelflieger sind in der Luft – Abstand halten!',
      '🪂 Landung auf der Wiese bei Wasserauen (Lichtsäule) – Achtung, das Seil der Ebenalpbahn'],
    ringsSub: ' Ringe · am Äscher vorbei',
  },
};
export const MAP_ID = (() => {
  let q = null, s = null;
  try { q = new URLSearchParams(location.search).get('map'); s = localStorage.getItem('wingsuit-map'); } catch (e) {}
  return MAPS[q] ? q : MAPS[s] ? s : 'jungfrau';
})();
export const MAP = MAPS[MAP_ID];

const NONE = [];
const until = (fn, ms = 40) => new Promise(res => { const tick = () => (fn() ? res() : setTimeout(tick, ms)); tick(); });

export async function buildWorld({ scene, renderer, sunDir, fog, onProgress = () => {} }) {
  const T = await loadTerrain({ scene, renderer, base: MAP.data, onProgress: p => onProgress(p * 0.6) });
  const S = T.meta.spots;
  const W = { scene, renderer, sunDir, fog, T, X0: T.X0, X1: T.X1, Z0: T.Z0, Z1: T.Z1, boxes: NONE, gates: NONE, wires: NONE, fences: NONE, traffic: NONE, falls: NONE, SEA_Y: 0 };
  const groundH = W.groundH = W.groundOrWater = T.heightAt;
  // water: the ground is its surface (the elevation model has the lakes level), the terrain knows where it is
  const lakes = T.meta.lakes || [];
  W.waterDist = T.waterDist;
  W.isWater = (x, z) => T.waterDist(x, z) > 0;
  W.inSea = () => false;
  W.inLake = (x, z) => {
    if (!(T.waterDist(x, z) > 0)) return false;
    const y = groundH(x, z);
    for (const l of lakes) if (Math.abs(l.y - y) < 1.5 + l.range && Math.hypot(l.x - x, l.z - z) < Math.sqrt(l.area) * 4) return true;
    return false;
  };
  W.waterName = (x, z) => W.inLake(x, z) ? 'Wasserlandung im See' : 'Wasserlandung im Fluss';
  T.setSky(sunDir, new THREE.Color('#fff0d6'), new THREE.Color('#2c6ac6'), fog);
  W.boxesNear = () => NONE;
  W.slopeAt = (x, z) => Math.hypot(groundH(x + 3, z) - groundH(x - 3, z), groundH(x, z + 3) - groundH(x, z - 3)) / 6;

  // the fine elevation around the exit and the landing field has to be there before anybody stands on it
  const hv = MAP.heli && MAP.heli.hover;
  { let q = null; try { q = new URLSearchParams(location.search).get('hover'); } catch (e) {} if (hv && q) q.split(',').forEach((v, i) => { hv[i] = +v; }); }      // (for trying other places)
  const heli = W.heli = !MAP.heli ? null : MAP.heli.balloon ? createBalloon(scene, MAP.heli) : createHeli(scene, !hv ? MAP.heli :
    { speed: 60, lead: 1, path: [0, 1, 2, 3].map(i => [hv[0] + Math.sin(i * Math.PI / 2) * 400, hv[1], hv[2] + 400 - Math.cos(i * Math.PI / 2) * 400]), peaks: [[MAP.heli.name, hv[0], hv[2]]] });
  if (hv) heli.place(hv[0], hv[1], hv[2], hv[3]);
  const [ex, ez] = heli ? [heli.group.position.x, heli.group.position.z] : S[MAP.exit] || MAP.exit, [lx, lz] = S[MAP.lz] || MAP.lz;
  let asked = 0;
  await until(() => { asked++; const a = T.requestAround(ex, ez, heli ? 500 : 1500), b = T.requestAround(lx, lz, 450); onProgress(Math.min(0.95, 0.6 + asked * 0.01)); return a && b; });

  let START;
  if (heli) {
    // ---------------- exit: the skid of a helicopter on its round ----------------
    // START follows the pilot's place on the skid; the frame of the exit is the machine's heading
    START = W.START = { x: 0, y: 0, z: 0, h: 0 };
    const v = new THREE.Vector3();
    W.syncExit = () => { heli.door(v); START.x = v.x; START.y = v.y; START.z = v.z; START.h = heli.h; };
    W.syncExit();
    W.fromExit = (o, px, py, pz) => { const fx = Math.sin(START.h), fz = Math.cos(START.h); return o.set(START.x + px * fz + pz * fx, START.y + py, START.z - px * fx + pz * fz); };
    // menu: the machine waits in a hover, seen from below and behind (it shows against the sky, above the title); ride: from behind, looking ahead and down
    // (a map can frame it otherwise: heli.menuCam / heli.rideCam = [camera x, y, z, look x, y, z] in that frame)
    const mc = MAP.heli.menuCam, rc = MAP.heli.rideCam;
    W.menuCam = mc ? (a, pos, look) => { W.fromExit(pos, mc[0] + Math.sin(a) * 3, mc[1], mc[2]); W.fromExit(look, mc[3], mc[4], mc[5]); }
      : (a, pos, look) => { W.fromExit(pos, 14 + Math.sin(a) * 3, -13, -24); W.fromExit(look, -25, -17.5, 36); };
    W.rideCam = rc ? (pos, look) => { W.fromExit(pos, rc[0], rc[1], rc[2]); W.fromExit(look, rc[3], rc[4], rc[5]); }
      : (pos, look) => { W.fromExit(pos, 2, 7, -27); W.fromExit(look, 2, -12, 40); };
    W.startFlag = new THREE.Object3D();
  } else {
    // ---------------- exit: a board over the edge ----------------
    // the wall below the spot falls to the north, the valley lies north-west: the board points in between.
    // It is anchored on the lip, where the ground starts to drop away
    const hLZ = Math.atan2(lx - ex, lz - ez), h = hLZ + MAP.turn, fx = Math.sin(h), fz = Math.cos(h);
    let lip = -40, topY = 0;
    if (MAP.ledge) { lip = MAP.ledge; topY = groundH(ex, ez) + 0.4; buildLedge(scene, groundH, ex, ez, fx, fz, MAP.ledge, topY); }
    else for (; lip < 20; lip += 0.5) if (groundH(ex + fx * (lip + 2.5), ez + fz * (lip + 2.5)) < groundH(ex + fx * lip, ez + fz * lip) - 3.5) break;
    const bx = ex + fx * (lip - 0.5), bz = ez + fz * (lip - 0.5);
    const deckY = (MAP.ledge ? topY : groundH(bx, bz)) + 0.35;
    START = W.START = { x: bx + fx * 2.2, y: deckY, z: bz + fz * 2.2, h };
    // a point in the frame of the exit: lx to the side, ly up, lz ahead
    W.fromExit = (v, px, py, pz) => v.set(START.x + px * fz + pz * fx, START.y + py, START.z - px * fx + pz * fz);
    W.menuCam = (a, pos, look) => { W.fromExit(pos, Math.sin(a) * 6 - 3, 12, -Math.cos(a) * 4 - 9.5); W.fromExit(look, 0, -200, 420); };
    {
      const g = new THREE.Group(), wood = new THREE.MeshLambertMaterial({ color: '#9a7b55' }), steel = new THREE.MeshLambertMaterial({ color: '#59606a' });
      const deck = new THREE.Mesh(new THREE.BoxGeometry(1.7, 0.14, 5.4), wood); deck.position.set(0, -0.07, 0.6);
      g.add(deck);
      for (const sx of [-0.75, 0.75]) {
        const rail = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.22, 5.4), steel); rail.position.set(sx, -0.25, 0.6); g.add(rail);
        const strut = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.1, 4.2), steel); strut.position.set(sx, -1.5, 1.4); strut.rotation.x = -0.72; g.add(strut);
      }
      for (const m of g.children) { m.castShadow = true; m.receiveShadow = true; }
      g.position.set(bx, deckY, bz); g.rotation.y = h;
      scene.add(g);
      // a little flag beside the board
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 3.2, 6), steel); pole.position.set(bx - fz * 1.6 - fx * 2.5, (MAP.ledge ? topY : groundH(bx - fz * 1.6 - fx * 2.5, bz + fx * 1.6 - fz * 2.5)) + 1.6, bz + fx * 1.6 - fz * 2.5);
      const flag = new THREE.Mesh(new THREE.PlaneGeometry(1.1, 0.7), new THREE.MeshLambertMaterial({ color: '#e0252b', side: THREE.DoubleSide }));
      flag.geometry.translate(0.55, 0, 0); flag.position.set(0, 1.2, 0);
      pole.add(flag); scene.add(pole);
      W.startFlag = flag;
    }
  }

  // ---------------- landing fields ----------------
  // the main one (lz) and, where the map has it, a second one (lz2): rings, a windsock and a column of light each
  W.TX = lx; W.TZ = lz;
  W.lzs = [{ x: lx, z: lz, name: MAP.lzName || 'Landeplatz' }];
  if (MAP.lz2) { const [x2, z2] = S[MAP.lz2.at] || MAP.lz2.at; W.lzs.push({ x: x2, z: z2, name: MAP.lz2.name }); await until(() => T.requestAround(x2, z2, 300)); }
  W.beams = [];
  for (const { x: lx, z: lz } of W.lzs) {
    const ring = (r0, r1, color, lift) => {
      const N = 72, pos = [], idx = [];
      for (let i = 0; i <= N; i++) {
        const a = i / N * Math.PI * 2, c = Math.cos(a), s = Math.sin(a);
        for (const r of [r0, r1]) { const x = lx + c * r, z = lz + s * r; pos.push(x, groundH(x, z) + lift, z); }
        if (i < N) { const k = i * 2; idx.push(k, k + 2, k + 1, k + 1, k + 2, k + 3); }
      }
      const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx);
      const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 }));
      scene.add(m);
    };
    ring(0, 2.2, '#ff3a2a', 0.5); ring(5.2, 6.6, '#ffffff', 0.45); ring(11, 12.6, '#ff3a2a', 0.4); ring(18, 19, '#ffffff', 0.35);
    // windsock
    const gy = groundH(lx + 24, lz + 6);
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.08, 6, 6), new THREE.MeshLambertMaterial({ color: '#e8e8e8' })); pole.position.set(lx + 24, gy + 3, lz + 6);
    const sock = new THREE.Mesh(new THREE.ConeGeometry(0.42, 2.4, 10, 1, true), new THREE.MeshLambertMaterial({ color: '#ff6a1f', side: THREE.DoubleSide }));
    sock.rotation.z = Math.PI / 2; sock.position.set(1.25, 2.7, 0); pole.add(sock); scene.add(pole);
    // a faint column of light marks the field from far away
    const beam = lightColumn(lx, lz, new THREE.Color(1.0, 0.36, 0.2));
    W.beams.push({ beam, x: lx, z: lz, sock: pole });
  }

  // ---------------- the Crack ----------------
  // gates across the gorge, below its rims: who passes them is in it. A pale column of light stands in its mouth.
  if (MAP.crack) {
    W.gates = [];
    const pts = MAP.crack.map(k => S[k] || k);
    await until(() => T.requestAround(pts[2][0], pts[2][1], 500));
    const N = pts.length - 1;
    for (let i = 1; i <= N; i++) {
      const [x, z] = pts[i], [px, pz] = pts[i - 1], th = Math.atan2(x - px, z - pz), c = Math.cos(th), sn = Math.sin(th);
      // in the slot is who flies below the lower of its two rims (the first gate is its mouth: a little above still counts)
      let rl = -1e9, rr = -1e9;
      for (let o = 20; o <= 130; o += 10) { rl = Math.max(rl, groundH(x - c * o, z + sn * o)); rr = Math.max(rr, groundH(x + c * o, z - sn * o)); }
      W.gates.push({ x, z, c, s: sn, hw: 70, y0: groundH(x, z) - 5, y1: Math.min(rl, rr) + (i === 1 ? 20 : -6), done: false,
        bonus: i === N ? 2500 : i === 1 ? 800 : 500, label: i === N ? 'DURCH DEN CRACK! 🤘' : i === 1 ? 'REIN IN DEN CRACK!' : 'IM CRACK!' });
    }
    const [mx, mz] = pts[0], th = Math.atan2(pts[1][0] - mx, pts[1][1] - mz);
    W.crack = { x: mx, z: mz, y: groundH(mx, mz), fx: Math.sin(th), fz: Math.cos(th), name: MAP.crackName || 'The Crack', beam: lightColumn(mx, mz, new THREE.Color(0.45, 0.85, 1.0), 4, 360) };
  }

  // ---------------- the reservoir and its dam ----------------
  // the crest of the dam as a line, its height, the water below it; a pale column of light stands in the lake where the
  // water is best touched: close enough to the wall to carry the speed up over it
  if (T.meta.reservoir) {
    const R = T.meta.reservoir, crest = R.dam.map(k => S[k]), lk = lakes[0];
    const a = crest[1], b = crest[crest.length - 1], L = Math.hypot(b[0] - a[0], b[1] - a[1]);
    let nx = -(b[1] - a[1]) / L, nz = (b[0] - a[0]) / L;                                  // across the crest, towards the lake
    if ((lk.x - a[0]) * nx + (lk.z - a[1]) * nz < 0) { nx = -nx; nz = -nz; }
    const mx = (crest[2][0] + crest[3][0]) / 2, mz = (crest[2][1] + crest[3][1]) / 2;
    await until(() => T.requestAround(mx, mz, 700));
    let top = -1e9;
    for (let i = 0; i < crest.length - 1; i++) for (let t = 0; t <= 1; t += 0.02) top = Math.max(top, groundH(crest[i][0] + (crest[i + 1][0] - crest[i][0]) * t, crest[i][1] + (crest[i + 1][1] - crest[i][1]) * t));
    const tx = mx + nx * 260, tz = mz + nz * 260;
    W.dam = { crest, top, y: R.y, x: mx, z: mz, nx, nz, name: 'Staumauer',
      touch: { x: tx, z: tz, name: 'See berühren', beam: lightColumn(tx, tz, new THREE.Color(0.5, 0.9, 1.0), 5, 300) },
      // metres to the crest (seen from above)
      dist(x, z) {
        let d = 1e9;
        for (let i = 0; i < crest.length - 1; i++) {
          const ax = crest[i][0], az = crest[i][1], ux = crest[i + 1][0] - ax, uz = crest[i + 1][1] - az;
          const t = Math.min(1, Math.max(0, ((x - ax) * ux + (z - az) * uz) / (ux * ux + uz * uz)));
          d = Math.min(d, Math.hypot(x - ax - ux * t, z - az - uz * t));
        }
        return d;
      },
      // did the way from (x0, z0) to (x1, z1) cross the crest, coming from the lake? (off: the line that many metres behind it)
      crossed(x0, z0, x1, z1, off = 0) {
        if ((x1 - x0) * nx + (z1 - z0) * nz >= 0) return false;
        for (let i = 0; i < crest.length - 1; i++) {
          const ax = crest[i][0] - nx * off, az = crest[i][1] - nz * off, ux = crest[i + 1][0] - ax, uz = crest[i + 1][1] - az, vx = x1 - x0, vz = z1 - z0, den = ux * vz - uz * vx;
          if (Math.abs(den) < 1e-9) continue;
          const t = ((x0 - ax) * vz - (z0 - az) * vx) / den, q = ((x0 - ax) * uz - (z0 - az) * ux) / den;
          if (t >= 0 && t <= 1 && q >= 0 && q <= 1) return true;
        }
        return false;
      } };
  }

  // a faint column of light marks a place from far away
  function lightColumn(x, z, color, r = 7, h = 520) {
    const beam = new THREE.Mesh(new THREE.CylinderGeometry(r, r, h, 20, 1, true), new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, uniforms: { uA: { value: 0.3 }, uC: { value: color } },
      // far away the column is kept a pixel and a half wide (thinner, it would flicker)
      vertexShader: 'varying float vY; void main() { vY = uv.y; vec3 p = position; p.xz *= max(1.0, distance(cameraPosition, modelMatrix[3].xyz) * ' + (0.00154 / r).toFixed(6) + '); gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0); }',
      // (the clamp matters: pow of a value a hair below zero at the top rim is undefined, and the glow pass smeared that into a flickering square)
      fragmentShader: 'uniform float uA; uniform vec3 uC; varying float vY; void main() { float f = clamp(1.0 - vY, 0.0, 1.0); gl_FragColor = vec4(uC * uA * f * sqrt(f), 1.0); }',
    }));
    beam.position.set(x, groundH(x, z) + h / 2, z); beam.renderOrder = 2;
    scene.add(beam);
    return beam;
  }

  // ---------------- the railway: viaducts, the train ----------------
  // (the fine elevation under the viaduct first: its piers are founded on it)
  if (MAP.rail) {
    const [vx, vz] = S[MAP.rail] || [0, 0];
    await until(() => T.requestAround(vx, vz, 700));
    const rail = await loadRail(W, MAP.data);
    if (rail) { W.rail = rail; W.wires = rail.wires; W.noTree = rail.noTree; }
  }

  // ---------------- trees ----------------
  const forest = buildForest(W, T, MAP);
  W.forNearObs = forest.forNear;
  W.forest = forest;

  // ---------------- houses ----------------
  const houses = await loadBuildings(W, T, MAP.data, MAP);
  if (houses) { W.boxesNear = houses.boxesNear; W.buildHouses = houses.buildNow; }

  // ---------------- cable cars and the rack railway ----------------
  const lifts = MAP.lifts ? await loadLifts(W, T, MAP.data) : null;
  if (lifts) { W.lifts = lifts; W.wires = lifts.wires; }

  // ---------------- paragliders, gliders, a transmitter tower ----------------
  if (MAP.air) W.air = buildAir(W, MAP.air);

  // per quality: tile error, finest zoom, tree range, radius of the mid-detail trees, radius of the card trees, extra coarseness far away
  const Q = [[0.4, 18, 1400, 200, 150, 0.9], [0.47, 18, 1150, 170, 120, 1.1], [0.56, 17, 950, 140, 90, 1.3], [0.7, 17, 750, 110, 0, 1.6]];
  W.setQuality = l => { const q = Q[l]; T.setDetail(q[0], q[1], q[5]); forest.setRange(q[2], q[3], q[4]); if (houses) houses.setRange(l < 2 ? 2600 : 1900); };
  W.setQuality(0);

  // tiles still on their way (the menu shows the valley sharpening)
  W.loading = () => T.pending + T.fineLoading + T.photosPending;
  W.stats = () => ({ tiles: T.stats.shown, built: T.stats.built, photos: T.stats.tex, loaded: T.stats.texLoaded, failed: T.stats.texFail, ...forest.stats(), ...(houses ? houses.stats() : {}) });
  W.update = (dt, time, camera, focus) => {
    T.update(camera, focus);
    forest.update(camera.position);
    if (houses) houses.update(camera.position);
    for (const f of W.beams) {
      const d = Math.hypot(camera.position.x - f.x, camera.position.z - f.z);
      f.beam.material.uniforms.uA.value = 0.34 * Math.min(1, Math.max(0, (d - 140) / 900));   // gone when you are on final
      f.sock.rotation.y = 0.6 + Math.sin(time * 0.7) * 0.25;
    }
    if (W.dam) { const t = W.dam.touch, d = Math.hypot(camera.position.x - t.x, camera.position.z - t.z); t.beam.material.uniforms.uA.value = (t.off ? 0 : 0.5) * Math.min(1, Math.max(0, (d - 90) / 400)); }
    if (W.crack) { const d = Math.hypot(camera.position.x - W.crack.x, camera.position.z - W.crack.z); W.crack.beam.material.uniforms.uA.value = 0.42 * Math.min(1, Math.max(0, (d - 120) / 500)); }
    T.setTime(time);
    if (heli) heli.spin(dt);
    if (lifts) lifts.update(time);
  };
  // let the tiles around the exit sharpen before the first picture (the photos keep coming while you look)
  {
    const cam = new THREE.PerspectiveCamera(70, 0.6, 0.5, 95000), look = new THREE.Vector3();
    W.menuCam(0, cam.position, look); cam.lookAt(look);
    const t0 = performance.now();
    let n = 0;
    await until(() => { T.update(cam, START); n++; onProgress(Math.min(0.99, 0.95 + n * 0.0005)); return (T.pending === 0 && T.fineLoading === 0 && n > 3) || performance.now() - t0 > 8000; }, 4);
  }
  onProgress(1);
  return W;
}

// a spur of rock built out from the slope, flat on top, for mountains that have no wall to jump off
function buildLedge(scene, groundH, ex, ez, fx, fz, L, topY) {
  const pos = [], idx = [], rx = fz, rz = -fx;                 // right of the heading
  const hash = (a, b) => { const v = Math.sin(a * 127.1 + b * 311.7) * 43758.5453; return v - Math.floor(v); };
  const N = Math.ceil(L / 2.6) + 4, RING = 8;
  for (let i = 0; i <= N; i++) {
    const s = -9 + (L + 9 + 1.6) * i / N, t = Math.max(0, s) / L;       // metres along the spur (it starts inside the hill)
    const w = 5.6 - 2.9 * t, cx = ex + fx * s, cz = ez + fz * s;
    const under = topY - (1.8 + (L - Math.min(s, L)) * 0.62);            // a wedge: deep in the hill at its root, thin at the tip
    // cross-section: flat top, sides leaning in, a keel below
    const ring = [[-w, 0], [-w * 0.55, 0], [w * 0.55, 0], [w, 0], [w * 1.05, -1.4], [w * 0.45, 1], [-w * 0.45, 1], [-w * 1.05, -1.4]];
    ring.forEach(([u, v], k) => {
      const top = v === 0, j = top ? 0.12 : 1;
      const uu = u + (hash(i * 7 + k, 3.1) - 0.5) * 1.3 * j, y = v === 1 ? under - hash(i, k) * 1.5 : topY + v + (hash(i * 3 + k, 9.7) - 0.5) * (top ? 0.16 : 1.2);
      const ss = s + (hash(i + k * 5, 1.7) - 0.5) * 1.1 * j;
      pos.push(ex + fx * ss + rx * uu, y, ez + fz * ss + rz * uu);
    });
    if (i < N) for (let k = 0; k < RING; k++) { const a = i * RING + k, b = i * RING + (k + 1) % RING, c = a + RING, d = b + RING; idx.push(a, c, b, b, c, d); }
  }
  const tip = pos.length / 3, o = N * RING;
  pos.push(ex + fx * (L + 2.6), topY - 1.2, ez + fz * (L + 2.6));
  for (let k = 0; k < RING; k++) idx.push(o + k, tip, o + (k + 1) % RING);
  let g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx);
  g = g.toNonIndexed(); g.computeVertexNormals();                // faceted, like broken rock
  const col = new Float32Array(g.attributes.position.count * 3), P = g.attributes.position, Nn = g.attributes.normal;
  for (let i = 0; i < P.count; i += 3) {
    const up = Nn.getY(i), v = 0.78 + hash(i, 5.5) * 0.3, c = up > 0.8 ? [0.47, 0.46, 0.42] : [0.40, 0.385, 0.36];
    for (let k = 0; k < 3; k++) { col[(i + k) * 3] = c[0] * v; col[(i + k) * 3 + 1] = c[1] * v; col[(i + k) * 3 + 2] = c[2] * v; }
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  const m = new THREE.Mesh(g, new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide }));
  m.receiveShadow = true;
  scene.add(m);
  return m;
}
