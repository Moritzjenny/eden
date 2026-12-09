#!/usr/bin/env python3
"""The Albula line of the Rhaetian Railway through the map, for its train and its viaduct: swissTLM3D -> rail.json

  MAP=landwasser bake_rail.py <cache_dir> <out_dir>      (after bake.py: reads alti.npy of the cache)

The line is chained from the pieces of swissTLM3D (WMS GetFeatureInfo) from Filisur station westwards, past the Landwasser
tunnel, over the viaduct and on through Schmitten to the edge of the map, one point every 2 m (s = metres from the station).
swissTLM3D draws the viaduct as two straight pieces; it is a curve of 100 m radius (the three corners of the pieces lie on
it within half a metre), and here it is that circle. The tunnel behind it carries the curve on into the rock.

The height of the rails: the elevation model is the bare ground (bridges and tunnels taken out), so the rails are the ground
where they lie on it, and a straight grade where they are carried over a gully or run inside the mountain: the viaduct and
the tunnel between the ground at its abutment and at the south portal; elsewhere the dips and humps of the ground below
the line are closed and opened like in bake_lifts.py.
  line     [[x, y, z], ...]   rails (top), world metres
  g        ground below each point
  viaduct  {s0, s1, portal}   the Landwasser viaduct from the face of its abutment by Schmitten to the cliff with the portal
  tunnels  [[s0, s1], ...]    where the line runs inside the mountain (the train is hidden there)
  bridges  [[s0, s1], ...]    other stretches high above the ground (stone viaducts of the same kind)
"""
import sys, os, json, math, heapq
import numpy as np
from pyproj import Transformer
from scipy.ndimage import map_coordinates, maximum_filter1d, minimum_filter1d, gaussian_filter1d
from geo import *

cache, out = sys.argv[1], sys.argv[2]
CFG = MAPS[MAP]['rail']
e0, n0, e1, n1 = [v * 1000.0 for v in CORE]
to_merc = Transformer.from_crs(2056, 3857, always_xy=True)
alti = np.load(os.path.join(cache, 'alti.npy'), mmap_mode='r')
STEP = 2.0


def ground(E, N):
    E, N = np.asarray(E, float), np.asarray(N, float)
    return map_coordinates(alti, [(n1 - N) / 2.0 - 0.5, (E - e0) / 2.0 - 0.5], order=1, mode='nearest')


def world(E, N):
    mx, my = to_merc.transform(E, N)
    return (np.asarray(mx) - MX0) * K, (MY0 - np.asarray(my)) * K


def features(layer):
    p = os.path.join(cache, f'tlm_{layer.split(".")[-1]}.json')
    if os.path.exists(p):
        return json.load(open(p))
    import concurrent.futures as cf
    def one(k):
        e, n = k
        url = (f'https://wms.geo.admin.ch/?SERVICE=WMS&VERSION=1.3.0&REQUEST=GetFeatureInfo&LAYERS={layer}&QUERY_LAYERS={layer}&STYLES=&CRS=EPSG:2056'
               f'&BBOX={e},{n},{e + 700},{n + 700}&WIDTH=3&HEIGHT=3&I=1&J=1&INFO_FORMAT=application/json&FEATURE_COUNT=500')
        return json.loads(get(url))['features']
    got = {}
    with cf.ThreadPoolExecutor(6) as ex:
        for fs in ex.map(one, [(e, n) for e in range(int(e0), int(e1), 700) for n in range(int(n0), int(n1), 700)]):
            for f in fs:
                got[f['properties'].get('id') or json.dumps(f['geometry'])[:120]] = f
    json.dump(list(got.values()), open(p, 'w'))
    return list(got.values())


def coords(f):
    g = f['geometry']
    cs = g['coordinates'] if g['type'] == 'LineString' else [c for part in g['coordinates'] for c in part]
    return [(c[0], c[1]) for c in cs]


# ---------------------------------------------------------------- the line, chained from the pieces
segs = [coords(f) for f in features('ch.swisstopo.swisstlm3d-eisenbahnnetz')]
nodes, adj = [], {}
def node(c):
    for i, q in enumerate(nodes):
        if math.dist(q, c) < 2: return i
    nodes.append(c); return len(nodes) - 1
for s in segs:
    a, b = node(s[0]), node(s[-1])
    l = sum(math.dist(p, q) for p, q in zip(s, s[1:]))
    adj.setdefault(a, []).append((b, l, s)); adj.setdefault(b, []).append((a, l, s[::-1]))
near = lambda c: min(range(len(nodes)), key=lambda i: math.dist(nodes[i], c))
def path(A, B, via=()):
    pts = []
    stops = [near(A)] + [near(v) for v in via] + [near(B)]
    for a, b in zip(stops, stops[1:]):
        dist, prev, q = {a: 0}, {}, [(0, a)]
        while q:
            d, i = heapq.heappop(q)
            if i == b: break
            if d > dist.get(i, 1e18): continue
            for j, l, s in adj.get(i, []):
                if d + l < dist.get(j, 1e18):
                    dist[j] = d + l; prev[j] = (i, s); heapq.heappush(q, (d + l, j))
        chain, i = [], b
        while i != a:
            j, s = prev[i]; chain.append(s); i = j
        for s in reversed(chain):
            pts.extend(s if not pts else s[1:])
    return pts
P = np.array(path(CFG['from'], CFG['to'], CFG.get('via', ())))

# the viaduct: a circle through the corners of its pieces; the points of the line near it are put onto it, and the curve is
# carried on into the tunnel until it turns into the tunnel's own line
V = CFG['viaduct']
(ax, ay), (bx, by), (cx_, cy_) = V['pts']
d = 2 * (ax * (by - cy_) + bx * (cy_ - ay) + cx_ * (ay - by))
CE = ((ax * ax + ay * ay) * (by - cy_) + (bx * bx + by * by) * (cy_ - ay) + (cx_ * cx_ + cy_ * cy_) * (ay - by)) / d
CN = ((ax * ax + ay * ay) * (cx_ - bx) + (bx * bx + by * by) * (ax - cx_) + (cx_ * cx_ + cy_ * cy_) * (bx - ax)) / d
R = math.hypot(ax - CE, ay - CN)
print(f'viaduct circle: centre {CE:.1f} {CN:.1f}, radius {R:.1f} m (corners off by', [round(math.hypot(px - CE, py - CN) - R, 2) for px, py in V['pts']], ')')
ang = lambda E, N: math.atan2(N - CN, E - CE)
a0, a1 = ang(ax, ay), ang(cx_, cy_)                                  # the curve turns clockwise: the angle falls from a0 to a1
a_in = a1 - V['into'] / R                                             # as far into the tunnel as the circle is kept
seg = np.hypot(*np.diff(P, axis=0).T); cum = np.concatenate([[0], np.cumsum(seg)])
sv = np.arange(0, cum[-1], STEP)
E = np.interp(sv, cum, P[:, 0]); N = np.interp(sv, cum, P[:, 1])
# (the corners of the pieces rounded off; on the circle nothing changes)
E[1:-1] = gaussian_filter1d(E, 3)[1:-1]; N[1:-1] = gaussian_filter1d(N, 3)[1:-1]
# the line from the station: tunnel, viaduct, Schmitten. Where it comes near the circle, it is the circle; through the tunnel
# from the end of the kept arc on, a curve with the arc's direction that meets the tunnel's own line at its far end
i_c = int(np.argmin(np.hypot(E - cx_, N - cy_)))                      # the portal corner
i_a = int(np.argmin(np.hypot(E - ax, N - ay)))                        # the corner on the abutment
i_t = int(np.argmin(np.hypot(E - V['south'][0], N - V['south'][1])))  # the south portal (its corner on the tunnel's line)
assert i_t < i_c < i_a, (i_t, i_c, i_a)
th = np.array([ang(e, n) for e, n in zip(E, N)])
L_arc_in = V['into']
s_c = sv[i_c]
# on the circle: from the abutment corner (and a little beyond it, towards Schmitten, while the line still runs on it) to the
# end of the kept arc inside the tunnel
s_a = sv[i_a]
arc = lambda a: (CE + R * math.cos(a), CN + R * math.sin(a))
s_k = s_c - L_arc_in                                                  # where the kept arc ends, in the tunnel
s_w = s_a + V['before']                                               # on towards Schmitten the circle still runs
for i in range(len(sv)):
    if s_k <= sv[i] <= s_w:
        E[i], N[i] = arc(a0 + (sv[i] - s_a) / R)
# blend the line into the circle beyond its ends
for i in range(len(sv)):
    if s_w < sv[i] < s_w + 30:
        f = (sv[i] - s_w) / 30; f = f * f * (3 - 2 * f)
        pe, pn = arc(a0 + (sv[i] - s_a) / R)
        E[i], N[i] = pe + (E[i] - pe) * f, pn + (N[i] - pn) * f
# the tunnel between the south portal and the kept arc: a Hermite curve
pe0, pn0 = E[i_t], N[i_t]
te0 = np.array([E[i_t] - E[i_t - 3], N[i_t] - N[i_t - 3]]); te0 /= np.linalg.norm(te0)
k_ = int(np.searchsorted(sv, s_k))
pe1, pn1 = arc(a0 + (sv[k_] - s_a) / R)
pe1b, pn1b = arc(a0 + (sv[k_] + 2 - s_a) / R)
te1 = np.array([pe1b - pe1, pn1b - pn1]); te1 /= np.linalg.norm(te1)
D = math.hypot(pe1 - pe0, pn1 - pn0) * 1.1
for i in range(i_t, k_ + 1):
    u = (i - i_t) / (k_ - i_t)
    h00, h10, h01, h11 = 2 * u ** 3 - 3 * u ** 2 + 1, u ** 3 - 2 * u ** 2 + u, -2 * u ** 3 + 3 * u ** 2, u ** 3 - u ** 2
    E[i] = h00 * pe0 + h10 * D * te0[0] + h01 * pe1 + h11 * D * te1[0]
    N[i] = h00 * pn0 + h10 * D * te0[1] + h01 * pn1 + h11 * D * te1[1]
# spaced evenly again
seg = np.hypot(np.diff(E), np.diff(N)); cum = np.concatenate([[0], np.cumsum(seg)])
sv2 = np.arange(0, cum[-1], STEP)
E = np.interp(sv2, cum, E); N = np.interp(sv2, cum, N)
s_of = lambda e, n: float(sv2[int(np.argmin(np.hypot(E - e, N - n)))])
S_A, S_C, S_T = s_of(ax, ay), s_of(cx_, cy_), s_of(*V['south'])
S0 = S_A + V['abut']                                                  # the face of the abutment (the viaduct's west end)
S1 = S_C + V['cliff']                                                 # the cliff with the portal (its east end)
print(f'line {cum[-1]:.0f} m | viaduct s {S1:.1f} .. {S0:.1f} ({S0 - S1:.1f} m) | tunnel {S_T:.0f} .. {S1:.0f}')

# ---------------------------------------------------------------- heights
g = ground(E, N)
n = len(sv2)
w = int(150 / STEP) | 1
kk = 8; lo = g[0] + (g[0] - g[kk]) / kk * np.arange(w, 0, -1); hi = g[-1] + (g[-1] - g[-1 - kk]) / kk * np.arange(1, w + 1)
gp = np.concatenate([lo, g, hi])
y = minimum_filter1d(maximum_filter1d(gp, w), w)
y = maximum_filter1d(minimum_filter1d(y, w), w)
y = gaussian_filter1d(y, 6.0)[w:-w]
y = np.where(np.abs(y - g) < 2.5, g, y)
y = gaussian_filter1d(y, 3.0)
# the viaduct and the tunnel: a straight grade from the ground at the south portal to the ground on the abutment
iA = int(round((S0 + V['abut_ground']) / STEP)); iT = int(round(S_T / STEP))
yA, yT = float(np.median(g[iA:iA + 6])), float(np.median(g[iT - 3:iT + 3]))
for i in range(iT, iA + 1):
    y[i] = yT + (yA - yT) * (sv2[i] - sv2[iT]) / (sv2[iA] - sv2[iT])
# blend the ends of the grade into the rest
for i0, sgn in ((iT, -1), (iA, 1)):
    for k in range(1, 25):
        i = i0 + sgn * k
        if 0 <= i < n:
            f = k / 25.0
            ref = y[i0] + (y[i0] - y[i0 - sgn]) * k
            y[i] = ref + (y[i] - ref) * f
grade = (yA - yT) / (sv2[iA] - sv2[iT]) * 1000
print(f'rails: south portal {yT:.1f} m, abutment {yA:.1f} m, grade {grade:.1f} per mille (towards Filisur up) | over the river',
      round(float(y[int(np.argmin(g[int(S1 / STEP):int(S0 / STEP)])) + int(S1 / STEP)] - g[int(S1 / STEP):int(S0 / STEP)].min()), 1), 'm')
y = y + 0.2                                                           # (the top of the rails over the ballast)

def runs(mask, min_len):
    r, i = [], 0
    while i < n:
        if mask[i]:
            j = i
            while j < n and mask[j]: j += 1
            if (j - i) * STEP >= min_len: r.append([round(float(sv2[i]), 1), round(float(sv2[j - 1]), 1)])
            i = j
        else: i += 1
    return r
tunnels = runs(g - y > 4, 20)
# the Landwasser tunnel: from its south portal to the cliff
tunnels = [t for t in tunnels if not (t[1] > S_T - 30 and t[0] < S1 + 30)] + [[round(S_T, 1), round(S1, 1)]]
tunnels.sort()
bridges = [b for b in runs(y - g > 5, 15) if b[1] < S1 - 5 or b[0] > S0 + 5]
print('tunnels', tunnels)
print('bridges', bridges)

x, z = world(E, N)
json.dump({'step': STEP, 'line': [[round(float(a), 2), round(float(b), 2), round(float(c), 2)] for a, b, c in zip(x, y, z)],
           'g': [round(float(v), 1) for v in g],
           'viaduct': {'s0': round(S1, 2), 's1': round(S0, 2), 'R': round(R, 2), 'portal': round(S1, 2)},
           'tunnels': tunnels, 'bridges': bridges, 'station': [0, 60]},
          open(os.path.join(out, 'rail.json'), 'w'), separators=(',', ':'))
print('rail.json', os.path.getsize(os.path.join(out, 'rail.json')), 'bytes')
