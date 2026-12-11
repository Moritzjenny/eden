#!/usr/bin/env python3
"""A city as it is built: every building of swissBUILDINGS3D 2.0 in a light form the phone can draw by the ten thousand.

  MAP=<name> bake_city.py <cache_dir> <out_dir>      (after bake.py: reads meta.json; geo.py names the tiles under 'city')

A solid of the survey is a mesh of a few hundred triangles (dormers, chimneys, every step of the walls). Here its faces are
gathered by the plane they lie in, each plane becomes one polygon (merged, its outline simplified to SIMP), planes smaller
than MIN_A go, and the polygon is cut into as few triangles as it takes. A house keeps its true outline, its roof shape and
its heights; it loses its chimneys. The roof planes take their colour from SWISSIMAGE.

Files (zlib):
  c/<tx>_<ty>.bin   the buildings of one zoom-15 tile of the core, loaded when the pilot comes near it:
                    uint16 n, then n records as in models.bin (see bake_models.py; style, wall colour, age, front, flags 0)
                    kind: 0 house, 1 open (a roof on posts), 2 church, 3 church tower, 5 wall, 6 other, 7 high-rise,
                          8 chimney stack, 9 bridge between buildings, 10 greenhouse
  city.json         per tile of the core: how many buildings (0: no file); the tall ones (seen from afar, from the plane):
                    [x, z, y0, [[bx, bz, hx, hz, angle, top], ...], [r, g, b], tile]
"""
import sys, os, io, json, zlib, math, struct, zipfile, pickle, time
import multiprocessing as mp
import concurrent.futures as cf
import numpy as np
from PIL import Image, ImageDraw
from pyproj import Transformer
from scipy import ndimage as ndi
import shapely
from shapely.geometry import Polygon
import mapbox_earcut as earcut
from geo import *
import sb3d

SIMP = 0.3                 # metres: how far a simplified outline may stray
MIN_A = 1.0                # square metres: smaller planes go
KIND = {'Gebaeude Einzelhaus': 0, 'Im Bau': 0, 'NULL': 0, 'Offenes Gebaeude': 1, 'Flugdach': 1, 'Sakrales Gebaeude': 2, 'Sakraler Turm': 3,
        'Kapelle': 4, 'Mauer gross': 5, 'Lagertank': 6, 'Turm': 3, 'Hochhaus': 7, 'Hochkamin': 8, 'Verbindungsbrücke': 9, 'Treibhaus': 10}
UP, STEEP = 0.08, 0.03     # a face that looks down more than UP is a floor; one that looks up more than STEEP a roof
TALL = 45.0                # metres: a building this high is seen from the plane

cache, out = sys.argv[1], sys.argv[2]
CITY = MAPS[MAP]['city']


def world_of(to_merc, v):
    mx, my = to_merc.transform(v[:, 0], v[:, 1])
    return np.c_[(np.asarray(mx) - MX0) * K, v[:, 2], (MY0 - np.asarray(my)) * K]


def planes(idx, nn, cen, cos_tol, d_tol):
    G = []
    for t in idx:
        for g in G:
            if nn[t] @ g[0] > cos_tol and abs(g[0] @ cen[t] - g[1]) < d_tol:
                g[2].append(t); break
        else:
            G.append([nn[t], nn[t] @ cen[t], [t]])
    return G


def largest_rect(m):
    best = (0, 0, 0, 0, 0); h = np.zeros(m.shape[1], int)
    for r in range(m.shape[0]):
        h = np.where(m[r], h + 1, 0); st = []
        for c in range(m.shape[1] + 1):
            cur = h[c] if c < m.shape[1] else 0
            while st and h[st[-1]] >= cur:
                hh = h[st.pop()]; left = st[-1] + 1 if st else 0
                if hh * (c - left) > best[0]:
                    best = (hh * (c - left), r - hh + 1, left, r + 1, c)
            st.append(c)
    return best


def polygonize(g, nrm, a, b, c):
    """the triangles g of one plane (normal nrm) -> (vertices [k, 3], triangles [m, 3]) of its merged, simplified polygon"""
    N = nrm / np.linalg.norm(nrm)
    up = np.array([0.0, 1.0, 0.0]) if abs(N[1]) < 0.9 else np.array([1.0, 0.0, 0.0])
    U = np.cross(up, N); U /= np.linalg.norm(U); V = np.cross(N, U)
    d = float(np.mean([N @ ((a[t] + b[t] + c[t]) / 3) for t in g]))
    tris = [Polygon([(p @ U, p @ V) for p in (a[t], b[t], c[t])]) for t in g]
    uni = shapely.union_all([p.buffer(0.03, join_style='mitre') for p in tris if p.is_valid and p.area > 1e-6])
    uni = uni.buffer(-0.03, join_style='mitre').simplify(SIMP)
    if uni.is_empty or uni.area < MIN_A:
        return None
    VS, TS = [], []; base = 0
    for p in getattr(uni, 'geoms', [uni]):
        if p.geom_type != 'Polygon' or p.area < MIN_A * 0.5:
            continue
        rings = [np.asarray(p.exterior.coords)[:-1]] + [np.asarray(h.coords)[:-1] for h in p.interiors]
        rings = [r for r in rings if len(r) >= 3]
        if not rings:
            continue
        pts = np.concatenate(rings); ends = np.cumsum([len(r) for r in rings]).astype(np.uint32)
        tri = earcut.triangulate_float64(pts, ends).reshape(-1, 3)
        if not len(tri):
            continue
        P3 = d * N + pts[:, :1] * U + pts[:, 1:2] * V
        # wound to be seen from outside (along N)
        t0 = tri[0]; nn = np.cross(P3[t0[1]] - P3[t0[0]], P3[t0[2]] - P3[t0[0]])
        if nn @ N < 0:
            tri = tri[:, ::-1]
        VS.append(P3); TS.append(tri + base); base += len(P3)
    if not VS:
        return None
    return np.concatenate(VS), np.concatenate(TS)


def one_solid(layer, v, faces, to_merc):
    kind = KIND.get(layer)
    if kind is None or len(faces) < 2:
        return None
    w = world_of(to_merc, v)
    F = np.array([f[:3] for f in faces if len(f) >= 3])
    if len(F) < 2:
        return None
    a, b, c = w[F[:, 0]], w[F[:, 1]], w[F[:, 2]]
    n = np.cross(b - a, c - a); ar = np.linalg.norm(n, axis=1) / 2
    ok = ar > 1e-3
    F, a, b, c, n, ar = F[ok], a[ok], b[ok], c[ok], n[ok], ar[ok]
    if len(F) < 2:
        return None
    if np.einsum('ij,ij->i', a - w.mean(0), n).sum() < 0:                 # wound inside out
        n = -n; b, c = c, b
    nn = n / (2 * ar[:, None]); cen3 = (a + b + c) / 3
    y0 = float(w[:, 1].min()); y1 = float(w[:, 1].max())
    roof_i = np.nonzero(nn[:, 1] > STEEP)[0]
    wall_i = np.nonzero((nn[:, 1] <= STEEP) & (nn[:, 1] >= -UP))[0]
    under_i = np.nonzero((nn[:, 1] < -UP) & (cen3[:, 1] > y0 + 1.5))[0]       # the underside of what juts out (not the floor)
    if len(roof_i) == 0:
        return None
    if kind == 1 or y1 - y0 < 1.2:
        kind = 1; wall_i = wall_i[:0]
    roofs = planes(sorted(roof_i, key=lambda t: -ar[t]), nn, cen3, math.cos(math.radians(5)), 0.2)
    nh = nn.copy(); nh[:, 1] = 0; nh /= np.maximum(1e-9, np.linalg.norm(nh, axis=1))[:, None]
    walls = planes(sorted(wall_i, key=lambda t: -ar[t]), nh, cen3, math.cos(math.radians(4)), 0.15)
    unders = planes(sorted(under_i, key=lambda t: -ar[t]), nn, cen3, math.cos(math.radians(8)), 0.3)
    # the outline seen from above (the roof reaches out over the walls)
    oxz = np.concatenate([a[roof_i][:, [0, 2]], b[roof_i][:, [0, 2]], c[roof_i][:, [0, 2]]])
    cx, cz = float((oxz[:, 0].min() + oxz[:, 0].max()) / 2), float((oxz[:, 1].min() + oxz[:, 1].max()) / 2)
    VS, R, W = [], [], []; base = 0
    for groups, dst in ((roofs, R), (walls, W), (unders, W)):
        for g in groups:
            r = polygonize(g[2], np.mean(nn[g[2]], 0) if dst is R else n[g[2]].sum(0), a, b, c)
            if r is None:
                continue
            P3, T = r
            VS.append(P3); dst.append((T + base, [(a[t, 0], a[t, 2], b[t, 0], b[t, 2], c[t, 0], c[t, 2]) for t in g[2]] if dst is R else None)); base += len(P3)
    if not R:
        return None
    V = np.concatenate(VS)
    # weld the corners that planes share (fewer to store; the planes keep their own normals in the game)
    q = np.round(V / 0.05).astype(np.int64)
    _, first, inv = np.unique(q, axis=0, return_index=True, return_inverse=True)
    inv = inv.ravel()
    V = V[first]
    R = [(inv[T], tri) for T, tri in R]; W = [inv[T] for T, _ in W]
    # what a pilot can hit: the outline as a few upright boxes, along its longest walls
    hist = {}
    for g in walls:
        L = sum(ar[t] for t in g[2]) / max(1.0, (y1 - y0))
        q_ = round(math.degrees(math.atan2(g[0][2], g[0][0])) % 90 / 3) * 3 % 90
        hist[q_] = hist.get(q_, 0) + L
    ang = math.radians(max(hist, key=hist.get)) if hist else 0.0
    ca, sa = math.cos(ang), math.sin(ang)
    ext = max(oxz[:, 0].max() - oxz[:, 0].min(), oxz[:, 1].max() - oxz[:, 1].min())
    G = 2.0 if ext < 60 else 1.0 if ext < 200 else 0.5
    rot = lambda p: ((p[0] - cx) * ca + (p[2] - cz) * sa, -(p[0] - cx) * sa + (p[2] - cz) * ca)
    tri_o = [(rot(a[t]), rot(b[t]), rot(c[t])) for t in roof_i]
    allp = np.array([p for t in tri_o for p in t]); u0, v0 = allp.min(0); u1, v1 = allp.max(0)
    gw, gh = int((u1 - u0) * G) + 2, int((v1 - v0) * G) + 2
    im = Image.new('1', (gw, gh), 0); dr = ImageDraw.Draw(im)
    for t in tri_o:
        dr.polygon([((p[0] - u0) * G, (p[1] - v0) * G) for p in t], fill=1, outline=1)
    fm = np.asarray(im).copy()
    hf = np.full((gh, gw), -1e9)
    for t in roof_i:
        pa, pb, pc = rot(a[t]), rot(b[t]), rot(c[t])
        lo = np.floor((np.minimum(np.minimum(pa, pb), pc) - (u0, v0)) * G).astype(int); hi = np.ceil((np.maximum(np.maximum(pa, pb), pc) - (u0, v0)) * G).astype(int) + 1
        lo = np.maximum(lo, 0); hi = np.minimum(hi, (gw, gh))
        if hi[0] <= lo[0] or hi[1] <= lo[1]:
            continue
        den = (pb[1] - pc[1]) * (pa[0] - pc[0]) + (pc[0] - pb[0]) * (pa[1] - pc[1])
        if abs(den) < 1e-9:
            continue
        uu, vv = np.meshgrid((np.arange(lo[0], hi[0]) + 0.5) / G + u0, (np.arange(lo[1], hi[1]) + 0.5) / G + v0)
        l1 = ((pb[1] - pc[1]) * (uu - pc[0]) + (pc[0] - pb[0]) * (vv - pc[1])) / den
        l2 = ((pc[1] - pa[1]) * (uu - pc[0]) + (pa[0] - pc[0]) * (vv - pc[1])) / den
        l3 = 1 - l1 - l2
        ins = (l1 >= -0.02) & (l2 >= -0.02) & (l3 >= -0.02)
        sub = hf[lo[1]:hi[1], lo[0]:hi[0]]
        np.maximum(sub, np.where(ins, l1 * a[t, 1] + l2 * b[t, 1] + l3 * c[t, 1], -1e9), out=sub)
    boxes = []; tot = max(1, fm.sum())
    for _ in range(5):
        A, r0, c0, r1, c1 = largest_rect(fm)
        if A < max(4 * G * G, 0.05 * tot) or min(r1 - r0, c1 - c0) < max(2, 1.5 * G):
            break
        hs = hf[r0:r1, c0:c1]; hs = hs[hs > -1e8]
        top = (np.percentile(hs, 75) if len(hs) else y1) - y0
        bu, bv = u0 + (c0 + c1) / 2 / G, v0 + (r0 + r1) / 2 / G
        hx, hz = (c1 - c0) / 2 / G, (r1 - r0) / 2 / G
        bang = ang
        if hz > hx:
            hx, hz = hz, hx; bang += math.pi / 2
        boxes.append((bu * ca - bv * sa, bu * sa + bv * ca, hx, hz, bang % math.pi, float(top)))
        fm[r0:r1, c0:c1] = False
    if not boxes:                                                         # a sliver: one box round all of it
        boxes.append((float((u0 + u1) / 2 * ca - (v0 + v1) / 2 * sa), float((u0 + u1) / 2 * sa + (v0 + v1) / 2 * ca), max(0.3, (u1 - u0) / 2), max(0.3, (v1 - v0) / 2), ang % math.pi, y1 - y0))
    if kind == 1:
        boxes = boxes[:1]
    return dict(cx=cx, cz=cz, y0=y0, h=y1 - y0, kind=kind, V=(V - (cx, y0, cz)).astype(np.float32), roofs=R, walls=W, boxes=boxes, layer=layer)


def bake_tile(name):
    p = os.path.join(cache, 'city', name + '.pkl')
    if os.path.exists(p):
        return name, 0
    to_merc = Transformer.from_crs(2056, 3857, always_xy=True)
    zf = zipfile.ZipFile(os.path.join(cache, 'sb3d', name + '.zip'))
    dxf = [n for n in zf.namelist() if n.lower().endswith('.dxf')][0]
    tmp = os.path.join(cache, 'sb3d', name + '.dxf')
    if not os.path.exists(tmp):
        zf.extract(dxf, os.path.join(cache, 'sb3d', name + '_x')); os.replace(os.path.join(cache, 'sb3d', name + '_x', dxf), tmp)
    B = []; t0 = time.time(); n = 0
    for layer, v, faces in sb3d.stream(tmp):
        n += 1
        try:
            r = one_solid(layer.strip(), v, faces, to_merc)
        except Exception as e:                                             # (a broken solid: leave it out)
            r = None
        if r:
            B.append(r)
        if n % 2000 == 0:
            print(name, n, len(B), round(time.time() - t0), 's', flush=True)
    os.makedirs(os.path.dirname(p), exist_ok=True)
    pickle.dump(B, open(p + '.part', 'wb')); os.replace(p + '.part', p)
    os.remove(tmp)
    return name, len(B)


if __name__ == '__main__':
    meta = json.load(open(os.path.join(out, 'meta.json')))
    C = meta['core']; ZF = C['z']; SF = tile_size(ZF); NX, NY = C['nx'], C['ny']
    with mp.Pool(int(os.environ.get('JOBS', '3'))) as pool:
        for name, nb in pool.imap_unordered(bake_tile, CITY['tiles']):
            print('tile', name, nb, flush=True)
    # ---------------------------------------------------------------- all of them, once (the tiles of the survey overlap a little)
    tiles = [[] for _ in range(NX * NY)]; seen = set(); dup = 0; tot = 0
    X0, Z0, X1, Z1 = CITY.get('box', (-1e9, -1e9, 1e9, 1e9))
    for name in CITY['tiles']:
        for bd in pickle.load(open(os.path.join(cache, 'city', name + '.pkl'), 'rb')):
            k = (round(bd['cx'] * 2), round(bd['cz'] * 2), round(bd['y0'] * 2))
            if k in seen:
                dup += 1; continue
            seen.add(k)
            if not (X0 <= bd['cx'] < X1 and Z0 <= bd['cz'] < Z1):
                continue
            mx, my = MX0 + bd['cx'] / K, MY0 - bd['cz'] / K
            tx, ty = tile_of(ZF, mx, my); ox, oy = tile_origin(ZF, tx, ty)
            i, j = tx - C['tx'], ty - C['ty']
            if not (0 <= i < NX and 0 <= j < NY):
                continue
            bd['u'] = int(np.clip((mx - ox) / SF * 65536, 0, 65535)); bd['v'] = int(np.clip((oy - my) / SF * 65536, 0, 65535))
            tiles[j * NX + i].append(bd); tot += 1
    print('buildings', tot, 'duplicates', dup)

    # ---------------------------------------------------------------- per tile: roof colours from the photograph, write
    os.makedirs(os.path.join(out, 'c'), exist_ok=True)
    Z17 = 17; S17 = tile_size(Z17)

    def photo(i, j):
        """SWISSIMAGE of the tile with half a zoom-15 tile around it -> (rgb, pixels per world metre, world x, z of its corner)"""
        tx, ty = C['tx'] + i, C['ty'] + j
        a0, b0 = tx * 4 - 2, ty * 4 - 2; n = 8
        big = Image.new('RGB', (n * 256, n * 256), (128, 128, 128))
        def one(ab):
            a, b = ab
            return a, b, cached(os.path.join(cache, 'img17'), f'{a0 + a}/{b0 + b}.jpg', wmts_url(Z17, a0 + a, b0 + b))
        with cf.ThreadPoolExecutor(8) as ex:
            for a, b, by in ex.map(one, [(a, b) for a in range(n) for b in range(n)]):
                if by:
                    big.paste(Image.open(io.BytesIO(by)).convert('RGB'), (a * 256, b * 256))
        ox, oy = tile_origin(Z17, a0, b0)
        return np.asarray(big), 256 / (S17 * K), (ox - MX0) * K, (MY0 - oy) * K

    counts = [0] * (NX * NY); tall = []; total = 0; ntri = 0
    for k in range(NX * NY):
        T = tiles[k]
        if not T:
            continue
        i, j = k % NX, k // NX
        img, ppm, px0, pz0 = photo(i, j)
        body = bytearray()
        for bd in T:
            cols = []; allpx = []
            for idx, tri in bd['roofs']:
                xs = np.array([[t[0], t[2], t[4]] for t in tri]).ravel(); zs = np.array([[t[1], t[3], t[5]] for t in tri]).ravel()
                i0, j0 = int((zs.min() - pz0) * ppm) - 1, int((xs.min() - px0) * ppm) - 1
                hh, ww = int((zs.max() - zs.min()) * ppm) + 3, int((xs.max() - xs.min()) * ppm) + 3
                px = np.zeros((0, 3))
                if 0 <= i0 and 0 <= j0 and i0 + hh < img.shape[0] and j0 + ww < img.shape[1]:
                    m = Image.new('1', (ww, hh), 0); d = ImageDraw.Draw(m)
                    for t in tri:
                        d.polygon([((t[0] - px0) * ppm - j0, (t[1] - pz0) * ppm - i0), ((t[2] - px0) * ppm - j0, (t[3] - pz0) * ppm - i0), ((t[4] - px0) * ppm - j0, (t[5] - pz0) * ppm - i0)], fill=1)
                    m = np.asarray(m)
                    if m.sum() > 12:
                        m2 = ndi.binary_erosion(m); m = m2 if m2.sum() > 6 else m
                    px = img[i0:i0 + hh, j0:j0 + ww][m]
                cols.append(np.median(px, 0) if len(px) > 3 else None); allpx.append(px)
            allpx = np.concatenate(allpx)
            med = np.median(allpx, 0) if len(allpx) > 3 else np.array([112., 108., 104.])
            lum = lambda c: 0.3 * c[0] + 0.59 * c[1] + 0.11 * c[2]
            cols = [med if c is None else np.clip(c * (lum(med) / max(8.0, lum(c))) ** 0.6, 0, 255) for c in cols]
            V = np.clip(np.round(bd['V'] / 0.05), -32767, 32767).astype('<i2'); nv = len(V); it = 'u1' if nv <= 256 else '<u2'
            body += struct.pack('<HHHBBBBBBBBHBBB', bd['u'], bd['v'], int(np.clip(round(bd['y0'] * 10), 0, 65535)), bd['kind'], 0, 0, 0, 0, 0, 255, 0,
                                nv, min(255, len(bd['roofs'])), min(255, len(bd['walls'])), len(bd['boxes']))
            body += V.tobytes()
            for (idx, _), col in list(zip(bd['roofs'], cols))[:255]:
                body += struct.pack('<BBBH', *[int(np.clip(round(v), 0, 255)) for v in col], len(idx)) + np.asarray(idx, it).tobytes(); ntri += len(idx)
            for idx in bd['walls'][:255]:
                body += struct.pack('<H', len(idx)) + np.asarray(idx, it).tobytes(); ntri += len(idx)
            for bx, bz, hx, hz, an, top in bd['boxes']:
                body += struct.pack('<hhHHBH', int(np.clip(round(bx / 0.05), -32767, 32767)), int(np.clip(round(bz / 0.05), -32767, 32767)), int(min(65535, round(hx / 0.05))), int(min(65535, round(hz / 0.05))),
                                    int(an / math.pi * 256) & 255, int(np.clip(round(top / 0.05), 0, 65535)))
            if bd['h'] >= TALL and bd['kind'] not in (1, 5, 9):
                c = np.mean(cols, 0)
                tall.append([round(bd['cx'], 1), round(bd['cz'], 1), round(bd['y0'], 1), [[round(b[0], 1), round(b[1], 1), round(b[2], 1), round(b[3], 1), round(b[4], 3), round(b[5], 1)] for b in bd['boxes']],
                             [int(v) for v in c], k])
        raw = struct.pack('<H', len(T)) + bytes(body)
        z = zlib.compress(raw, 9)
        open(os.path.join(out, 'c', f"{C['tx'] + i}_{C['ty'] + j}.bin"), 'wb').write(z)
        counts[k] = len(T); total += len(z)
        print('tile', i, j, len(T), 'buildings', len(raw), '->', len(z), 'bytes', flush=True)
    json.dump({'counts': counts, 'tall': tall}, open(os.path.join(out, 'city.json'), 'w'), separators=(',', ':'))
    print('city:', sum(counts), 'buildings in', sum(1 for c in counts if c), 'tiles,', total, 'bytes,', ntri, 'triangles;', len(tall), 'tall')
