#!/usr/bin/env python3
"""The cable cars and the rack railway of a map, as obstacles: swissTLM3D lines -> lifts.json

  MAP=<name> bake_lifts.py <cache_dir> <out_dir>      (after bake.py: reads alti.npy of the cache and meta.json)

swissTLM3D (WMS GetFeatureInfo answers with the geometry) has every cableway as a line from station to station whose
inner corners stand where its masts stand, and the railway as a net of short pieces. From them:
  lifts   per cableway: kind (tram: two big cabins shuttling; gondola / 3s: a loop of small cabins; chair), the tops of
          its supports (station, masts, station) in world metres, the ground below each. The masts are made high enough
          for the sagging rope to clear the ground of every span.
  rail    the line of the rack railway named in geo.py, from the valley to the top, one point every 6 m: height of the
          rails (bridged over gullies, cut through humps) and of the ground.
"""
import sys, os, json, math, heapq, urllib.request
import concurrent.futures as cf
import numpy as np
from pyproj import Transformer
from scipy.ndimage import map_coordinates, maximum_filter1d, minimum_filter1d, gaussian_filter1d
from geo import *

cache, out = sys.argv[1], sys.argv[2]
CFG = MAPS[MAP]['lifts']
meta = json.load(open(os.path.join(out, 'meta.json')))
e0, n0, e1, n1 = [v * 1000.0 for v in CORE]
to_merc = Transformer.from_crs(2056, 3857, always_xy=True)
alti = np.load(os.path.join(cache, 'alti.npy'), mmap_mode='r')


def ground(E, N):
    E, N = np.asarray(E, float), np.asarray(N, float)
    return map_coordinates(alti, [(n1 - N) / 2.0 - 0.5, (E - e0) / 2.0 - 0.5], order=1, mode='nearest')


def world(E, N):
    mx, my = to_merc.transform(E, N)
    return (np.asarray(mx) - MX0) * K, (MY0 - np.asarray(my)) * K


# ---------------------------------------------------------------- the lines (cached)
def features(layer):
    p = os.path.join(cache, f'tlm_{layer.split(".")[-1]}.json')
    if os.path.exists(p):
        return json.load(open(p))
    def one(k):
        e, n = k
        url = (f'https://wms.geo.admin.ch/?SERVICE=WMS&VERSION=1.3.0&REQUEST=GetFeatureInfo&LAYERS={layer}&QUERY_LAYERS={layer}&STYLES=&CRS=EPSG:2056'
               f'&BBOX={e},{n},{e + 1000},{n + 1000}&WIDTH=3&HEIGHT=3&I=1&J=1&INFO_FORMAT=application/json&FEATURE_COUNT=500')
        return json.loads(get(url))['features']
    got = {}
    with cf.ThreadPoolExecutor(6) as ex:
        for fs in ex.map(one, [(e, n) for e in range(int(e0), int(e1), 1000) for n in range(int(n0), int(n1), 1000)]):
            for f in fs:
                got[f['properties'].get('id') or json.dumps(f['geometry'])[:120]] = f
    json.dump(list(got.values()), open(p, 'w'))
    return list(got.values())


def coords(f):
    g = f['geometry']
    cs = g['coordinates'] if g['type'] == 'LineString' else [c for part in g['coordinates'] for c in part]
    return [(c[0], c[1]) for c in cs]


# ---------------------------------------------------------------- cableways
# per kind: rope height at the stations, the least height of a mast, clearance under the rope, sag per metre of span,
# the two ropes' distance
KIND = {'tram': (12, 28, 14, 0.035, 10), 'gondola': (7, 16, 9, 0.025, 6), '3s': (10, 24, 12, 0.025, 8), 'chair': (5, 9, 5, 0.02, 5)}
lifts = []
for f in features('ch.swisstopo.swisstlm3d-uebrigerverkehr'):
    p = f['properties']
    art, name = p.get('objektart'), (p.get('name') or '').strip()
    if p.get('ausser_betrieb') != '1' or art not in ('0', '1', '2'):
        continue
    kind = {'0': 'tram', '1': 'gondola', '2': 'chair'}[art]
    if name.startswith('3S'): kind = '3s'
    pts = []
    for c in coords(f):
        if not pts or math.dist(c, pts[-1]) > 25: pts.append(c)
        elif len(pts) > 1: pts[-1] = c                          # (corners inside a station: keep its end)
    if len(pts) < 2:
        continue
    E, N = np.array(pts).T
    if E.min() < e0 + 200 or E.max() > e1 - 200 or N.min() < n0 + 200 or N.max() > n1 - 200:
        continue                                                   # (the answers reach beyond the map)
    x, z = world(E, N)
    L = sum(math.dist(a, b) for a, b in zip(pts, pts[1:]))
    if L < 150:
        continue
    st, mast, clr, sagk, gap = KIND[kind]
    g = ground(E, N)
    top = g + np.array([st] + [mast] * (len(pts) - 2) + [st], float)
    # raise the masts until the rope clears the ground of every span (near a station it may come down to it)
    for _ in range(40):
        worst = 0.0
        for i in range(len(pts) - 1):
            a, b = pts[i], pts[i + 1]
            l = math.dist(a, b)
            u = np.linspace(0, 1, max(3, int(l / 8)))
            gu = ground(a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u)
            y = top[i] + (top[i + 1] - top[i]) * u - sagk * l * 4 * u * (1 - u)
            # clearance wanted: full away from the stations, little next to them
            dA = u * l if i == 0 else 1e9; dB = (1 - u) * l if i == len(pts) - 2 else 1e9
            want = clr * np.clip(np.minimum(dA, dB) / 60.0, 0.15, 1)
            short = float((want - (y - gu)).max())
            if short > 0.3:
                worst = max(worst, short)
                k = int((want - (y - gu)).argmax())
                for j, wgt in ((i, 1 - u[k]), (i + 1, u[k])):
                    if 0 < j < len(pts) - 1: top[j] += short * (0.6 + wgt)
                if i == 0 == len(pts) - 2:                     # one span from station to station: tighter rope
                    sagk *= 0.8
        if worst < 0.3:
            break
    lifts.append({'name': name, 'kind': kind, 'gap': gap, 'sag': round(sagk, 4),
                  'pts': [[round(float(a), 1), round(float(b), 1), round(float(c), 1)] for a, b, c in zip(x, top, z)],
                  'g': [round(float(v), 1) for v in g]})
    hm = [round(float(t - gg)) for t, gg in zip(top, g)]
    print(f'{kind:8s} {name[:42]:42s} {L:6.0f} m  {len(pts) - 2:2d} masts  heights {hm[1:-1] if len(hm) > 2 else "-"}')

# ---------------------------------------------------------------- the rack railway
rail = []
if CFG.get('rail'):
    R = CFG['rail']
    segs = [coords(f) for f in features('ch.swisstopo.swisstlm3d-eisenbahnnetz') if f['properties'].get('zahnradbahn') == R['rack']]
    # a graph of the pieces: ends closer than 3 m are one node
    nodes, adj = [], {}
    def node(c):
        for i, q in enumerate(nodes):
            if math.dist(q, c) < 3: return i
        nodes.append(c); return len(nodes) - 1
    for s in segs:
        a, b = node(s[0]), node(s[-1])
        l = sum(math.dist(p, q) for p, q in zip(s, s[1:]))
        adj.setdefault(a, []).append((b, l, s)); adj.setdefault(b, []).append((a, l, s[::-1]))
    near = lambda c: min(range(len(nodes)), key=lambda i: math.dist(nodes[i], c))
    A, B = near(R['from']), near(R['to'])
    dist, prev, q = {A: 0}, {}, [(0, A)]
    while q:
        d, i = heapq.heappop(q)
        if i == B: break
        if d > dist.get(i, 1e18): continue
        for j, l, s in adj.get(i, []):
            if d + l < dist.get(j, 1e18):
                dist[j] = d + l; prev[j] = (i, s); heapq.heappush(q, (d + l, j))
    chain, i = [], B
    while i != A:
        j, s = prev[i]; chain.append(s); i = j
    pts = []
    for s in reversed(chain):
        pts.extend(s if not pts else s[1:])
    P = np.array(pts)
    seg = np.hypot(*np.diff(P, axis=0).T); cum = np.concatenate([[0], np.cumsum(seg)])
    step = 6.0
    sv = np.arange(0, cum[-1], step)
    E = np.interp(sv, cum, P[:, 0]); N = np.interp(sv, cum, P[:, 1])
    # smooth the plan a little (the corners of the pieces), keep the ends
    E[1:-1] = gaussian_filter1d(E, 1.2)[1:-1]; N[1:-1] = gaussian_filter1d(N, 1.2)[1:-1]
    g = ground(E, N)
    # the rails: over gullies narrower than ~150 m on a bridge, through humps on the level of their flanks
    w = int(150 / step) | 1
    # (the ends carried on as straight lines first: so that a slope into a station stays the slope)
    k = 8; lo = g[0] + (g[0] - g[k]) / k * np.arange(w, 0, -1); hi = g[-1] + (g[-1] - g[-1 - k]) / k * np.arange(1, w + 1)
    gp = np.concatenate([lo, g, hi])
    y = minimum_filter1d(maximum_filter1d(gp, w), w)                                           # closing: fills the dips
    y = maximum_filter1d(minimum_filter1d(y, w), w)                                            # opening: cuts the humps
    y = gaussian_filter1d(y, 2.0)[w:-w]
    y = np.where(np.abs(y - g) < 2.5, g, y)                                                    # where it is the ground, the ground
    y = gaussian_filter1d(y, 1.0)
    x, z = world(E, N)
    rail.append({'name': R['name'], 'pts': [[round(float(a), 1), round(float(b) + 0.25, 1), round(float(c), 1)] for a, b, c in zip(x, y, z)],
                 'g': [round(float(v), 1) for v in g], 'stations': R.get('stations', [])})
    br = np.nonzero(y - g > 5)[0]
    print('rail', R['name'], round(cum[-1]), 'm', len(sv), 'points |', round(float(g[0])), '->', round(float(g[-1])), 'm | on bridges', len(br) * step, 'm, highest', round(float((y - g).max()), 1), 'm | in cuttings/tunnels', int((g - y > 5).sum()) * step, 'm')

json.dump({'lifts': lifts, 'rail': rail}, open(os.path.join(out, 'lifts.json'), 'w'), separators=(',', ':'))
print('lifts.json', len(lifts), 'cableways', os.path.getsize(os.path.join(out, 'lifts.json')), 'bytes')
