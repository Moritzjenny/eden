"""The houses of a village as they are built: the solids of swissBUILDINGS3D 2.0 (outline, roof shape, heights)
take the place of the boxes of buildings.bin.

  MAP=<name> bake_models.py <cache_dir> <out_dir>      (after bake_buildings.py: reads meta.json and buildings.bin, writes models.bin)

geo.py names the tiles of the model and the box (world metres) in which the solids stand; houses.py names single
houses (what they are, the colour of their walls) as seen on photographs.

What is taken from where:
  swissBUILDINGS3D 2.0   the solid of every building: walls, roof planes with their overhang, church towers
  SWISSIMAGE             the colour of every roof plane
  old national maps      how old a house is: did it stand in 1880, 1935, 1980, 2000 (journey through time)
  swissTLM3D streets     which wall looks on the street (the gate of an Engadin house is there)

File (zlib):
  uint32 n, then n uint32: the records of buildings.bin that a solid replaces
  uint16 count per zoom-15 tile (row by row), then the buildings in that order, each
    uint16 u, v            centre of the outline inside its tile (0 … 65535 = west … east, north … south)
    uint16 y0              lowest point, 0.1 m above sea level
    uint8  kind            0 house, 1 open (a roof on posts), 2 church, 3 church tower, 4 chapel, 5 wall, 6 other
    uint8  style           0: by rule; a house named in houses.py has its own (see STYLES)
    uint8  r, g, b         colour of the walls (0, 0, 0: by rule)
    uint8  age             1: stood in 1880, 2: by 1935, 3: by 1980, 4: by 2000, 5: later
    uint8  front           the wall that looks on the street (255: none)
    uint8  flags           1: a painted coat of arms on its front
    uint16 nv; uint8 nr, nw, nb
    nv × int16 x, y, z     corners, 0.02 m from the centre / above y0
    nr roofs:  uint8 r, g, b; uint16 nt; nt × 3 corners (uint8 while nv <= 256, else uint16)
    nw walls:  uint16 nt; nt × 3 corners         (a wall: the triangles of one plane, wound to be seen from outside)
    nb boxes (what a pilot can hit):  int16 x, z (0.05 m from the centre); uint16 hx, hz (0.05 m);
                                      uint8 angle (0 … 255 = 0 … 180 degrees, as in buildings.bin); uint16 top (0.05 m above y0)
"""
import sys, os, io, json, zlib, math, struct, zipfile
import concurrent.futures as cf
import numpy as np
from PIL import Image, ImageDraw
from pyproj import Transformer
from scipy import ndimage as ndi
from geo import *
import sb3d
from houses import HOUSES, STYLES

cache, out = sys.argv[1], sys.argv[2]
meta = json.load(open(os.path.join(out, 'meta.json')))
C = meta['core']; ZF = C['z']; SF = tile_size(ZF); NX, NY = C['nx'], C['ny']
X0, Z0, X1, Z1 = MODELS['box']
to_merc = Transformer.from_crs(2056, 3857, always_xy=True)
KIND = {'Gebaeude Einzelhaus': 0, 'Offenes Gebaeude': 1, 'Sakrales Gebaeude': 2, 'Sakraler Turm': 3, 'Kapelle': 4, 'Mauer gross': 5}
UP = 0.08                                 # a face that looks down less than this (normal.y) is a wall, not a floor
STEEP = 0.03                              # and one that looks up less than this is a wall, not a roof


def world(v):
    mx, my = to_merc.transform(v[:, 0], v[:, 1])
    return np.c_[(np.asarray(mx) - MX0) * K, v[:, 2], (MY0 - np.asarray(my)) * K]


def mosaic(layer, time, z, ext):
    """tiles of a WMTS layer over the box -> (rgb array, pixels per world metre, world x and z of its corner)"""
    s = tile_size(z)
    ta = tile_of(z, MX0 + X0 / K, MY0 - Z0 / K); tb = tile_of(z, MX0 + X1 / K, MY0 - Z1 / K)
    nx, ny = tb[0] - ta[0] + 1, tb[1] - ta[1] + 1
    big = Image.new('RGB', (nx * 256, ny * 256), (128, 128, 128))

    def one(ij):
        i, j = ij
        return i, j, cached(os.path.join(cache, 'wmts', layer, str(time)), f'{z}/{ta[0] + i}/{ta[1] + j}.{ext}',
                            f'https://wmts.geo.admin.ch/1.0.0/{layer}/default/{time}/3857/{z}/{ta[0] + i}/{ta[1] + j}.{ext}')
    with cf.ThreadPoolExecutor(6) as ex:
        for i, j, b in ex.map(one, [(i, j) for j in range(ny) for i in range(nx)]):
            if b:
                big.paste(Image.open(io.BytesIO(b)).convert('RGB'), (i * 256, j * 256))
    ox, oy = tile_origin(z, ta[0], ta[1])
    return np.asarray(big), 256 / (s * K), ((ox - MX0) * K, (MY0 - oy) * K)


def planes(idx, nn, cen, cos_tol, d_tol):
    """the faces idx gathered by the plane they lie in, the largest first -> list of lists"""
    G = []
    for t in idx:
        for g in G:
            if nn[t] @ g[0] > cos_tol and abs(g[0] @ cen[t] - g[1]) < d_tol:
                g[2].append(t); break
        else:
            G.append([nn[t], nn[t] @ cen[t], [t]])
    return [g[2] for g in G]


def raster(tris, x0, z0, ppm, w, h):
    """mask of triangles (world x, z) on a grid"""
    im = Image.new('1', (w, h), 0); d = ImageDraw.Draw(im)
    for t in tris:
        d.polygon([((p[0] - x0) * ppm, (p[1] - z0) * ppm) for p in t], fill=1, outline=1)
    return np.asarray(im)


def largest_rect(m):
    """the largest rectangle of ones in a 0/1 array -> (area, r0, c0, r1, c1), ends exclusive"""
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


# ---------------------------------------------------------------- the solids inside the box
solids = []
for tile in MODELS['tiles']:
    name = f'swissbuildings3d_2_{tile}'
    b = cached(os.path.join(cache, 'sb3d'), name + '.zip', f'https://data.geo.admin.ch/ch.swisstopo.swissbuildings3d_2/{name}/{name}_2056_5728.dxf.zip')
    zf = zipfile.ZipFile(io.BytesIO(b)); dxf = [n for n in zf.namelist() if n.lower().endswith('.dxf')][0]
    p = os.path.join(cache, 'sb3d', dxf)
    if not os.path.exists(p):
        zf.extract(dxf, os.path.join(cache, 'sb3d'))
    solids += sb3d.read(p)
print(len(solids), 'solids in the tiles')

photo, PPM, (PX0, PZ0) = mosaic('ch.swisstopo.swissimage', 'current', 18, 'jpeg')
YEARS = [1880, 1935, 1980, 2000]
maps = []
for y in YEARS:
    a, mp, (mx0, mz0) = mosaic('ch.swisstopo.zeitreihen', f'{y}1231', 17, 'png')
    a = a.astype(np.int16)
    black = (a.max(2) < 100) & (a.max(2) - a.min(2) < 45)
    black = ndi.binary_opening(black, np.ones((3, 3), bool))            # roads and lettering are thin, houses are not
    maps.append((black, mp, mx0, mz0))
# the streets: a picture of the landscape model's roads; how far from one is every place
SW = 2400
bb = (MX0 + X0 / K, MY0 - Z1 / K, MX0 + X1 / K, MY0 - Z0 / K)
SH = int(round(SW * (Z1 - Z0) / (X1 - X0)))
sb = cached(os.path.join(cache, 'wms'), f'streets_{X0}_{Z0}_{X1}_{Z1}.png',
            f'https://wms.geo.admin.ch/?SERVICE=WMS&VERSION=1.3.0&REQUEST=GetMap&LAYERS=ch.swisstopo.swisstlm3d-strassen&STYLES=&CRS=EPSG:3857'
            f'&BBOX={bb[0]},{bb[1]},{bb[2]},{bb[3]}&WIDTH={SW}&HEIGHT={SH}&FORMAT=image/png&TRANSPARENT=FALSE')
sa = np.asarray(Image.open(io.BytesIO(sb)).convert('RGB')).astype(np.int16)
street = (sa.max(2) < 120)                                               # the black lines (paths are dashed, the red dots are barriers)
SPM = SW / (X1 - X0)
street_d = ndi.distance_transform_edt(~street) / SPM


def street_dist(x, z):
    i = int(np.clip((z - Z0) * SPM, 0, SH - 1)); j = int(np.clip((x - X0) * SPM, 0, SW - 1))
    return float(street_d[i, j])


tags = HOUSES.get(MAP, [])
used_tag = [None] * len(tags)
B = []
FM = 2.0                                                                   # pixels per metre of the footprint mask of the whole box
foot_all = np.zeros((int((Z1 - Z0) * FM) + 1, int((X1 - X0) * FM) + 1), bool)
for layer, v, faces in solids:
    if len(faces) < 2:
        continue
    w = world(v); F = np.array(faces)
    a, b, c = w[F[:, 0]], w[F[:, 1]], w[F[:, 2]]
    n = np.cross(b - a, c - a); ar = np.linalg.norm(n, axis=1) / 2
    ok = ar > 1e-3
    F, a, b, c, n, ar = F[ok], a[ok], b[ok], c[ok], n[ok], ar[ok]
    if len(F) < 2:
        continue
    cen3 = (a + b + c) / 3
    if np.einsum('ij,ij->i', a - w.mean(0), n).sum() < 0:                 # wound inside out
        F = F[:, ::-1]; n = -n
    nn = n / (2 * ar[:, None])
    kind = KIND.get(layer, 6)
    roof_i = np.nonzero(nn[:, 1] > STEEP)[0]                               # (the needle of a church spire is all but upright)
    wall_i = np.nonzero((nn[:, 1] <= STEEP) & (nn[:, 1] >= -UP))[0]
    floor_i = np.nonzero(nn[:, 1] < -UP)[0]
    if len(roof_i) == 0:
        continue
    y0 = w[:, 1].min(); y1 = w[:, 1].max()
    # the outline: the floor where there is one (the roof reaches out over the walls), else the roof
    fl = [t for t in floor_i if cen3[t, 1] < y0 + 0.5]
    out_i = fl if fl and kind != 1 else list(roof_i)
    oxz = w[np.unique(F[out_i])][:, [0, 2]]
    cx, cz = (oxz[:, 0].min() + oxz[:, 0].max()) / 2, (oxz[:, 1].min() + oxz[:, 1].max()) / 2
    if not (X0 <= cx < X1 and Z0 <= cz < Z1):
        continue
    area = float(sum(ar[t] * abs(nn[t, 1]) for t in out_i))
    if kind == 1 or y1 - y0 < 1.2:                                         # a roof on posts: no walls
        kind = 1; wall_i = wall_i[:0]
    # ---- walls and roofs, plane by plane
    wall_i = sorted(wall_i, key=lambda t: -ar[t]); roof_l = sorted(roof_i, key=lambda t: -ar[t])
    nh = nn.copy(); nh[:, 1] = 0; nh /= np.maximum(1e-9, np.linalg.norm(nh, axis=1))[:, None]
    walls = planes(wall_i, nh, cen3, math.cos(math.radians(4)), 0.12)
    walls = [g for g in walls if sum(ar[t] for t in g) > 0.6]
    roofs = planes(roof_l, nn, cen3, math.cos(math.radians(5)), 0.2)
    # ---- the colour of each roof plane on the photograph, its brightness drawn towards that of the whole roof
    cols = []; allpx = []
    for g in roofs:
        xs = np.concatenate([[a[t, 0], b[t, 0], c[t, 0]] for t in g]); zs = np.concatenate([[a[t, 2], b[t, 2], c[t, 2]] for t in g])
        i0, j0 = int((zs.min() - PZ0) * PPM) - 1, int((xs.min() - PX0) * PPM) - 1
        hh, ww = int((zs.max() - zs.min()) * PPM) + 3, int((xs.max() - xs.min()) * PPM) + 3
        m = raster([[(a[t, 0], a[t, 2]), (b[t, 0], b[t, 2]), (c[t, 0], c[t, 2])] for t in g], PX0 + j0 / PPM, PZ0 + i0 / PPM, PPM, ww, hh)
        if m.sum() > 12:
            m2 = ndi.binary_erosion(m)
            m = m2 if m2.sum() > 6 else m
        px = photo[max(0, i0):i0 + hh, max(0, j0):j0 + ww][m[max(0, -i0):, max(0, -j0):][:photo.shape[0] - max(0, i0), :photo.shape[1] - max(0, j0)]]
        cols.append(np.median(px, 0) if len(px) > 3 else None); allpx.append(px)
    allpx = np.concatenate(allpx) if allpx else np.zeros((0, 3))
    med = np.median(allpx, 0) if len(allpx) > 3 else np.array([112., 108., 104.])
    lum = lambda c: 0.3 * c[0] + 0.59 * c[1] + 0.11 * c[2]
    cols = [med if c is None else np.clip(c * (lum(med) / max(8.0, lum(c))) ** 0.7, 0, 255) for c in cols]
    # ---- how old: is the place a house on the old maps (a little around it: the old maps are drawn broadly)
    xs, zs = oxz[:, 0], oxz[:, 1]
    since = len(YEARS) + 1
    for k in range(len(YEARS) - 1, -1, -1):
        black, mp, mx0, mz0 = maps[k]; pad = 9 if YEARS[k] < 1950 else 4
        i0, i1 = int((zs.min() - pad - mz0) * mp), int((zs.max() + pad - mz0) * mp) + 1
        j0, j1 = int((xs.min() - pad - mx0) * mp), int((xs.max() + pad - mx0) * mp) + 1
        if black[max(0, i0):i1, max(0, j0):j1].sum() >= (5 if YEARS[k] < 1950 else 10):
            since = k + 1
        else:
            break
    # ---- the wall on the street: the longest wall that is nearest to one
    front = 255; fd = 1e9
    wl = []
    for gi, g in enumerate(walls):
        pts = np.concatenate([a[g], b[g], c[g]]); nrm = nh[g[0]]; t = np.array([nrm[2], 0, -nrm[0]])
        s = pts @ t; L = s.max() - s.min(); mid = pts.mean(0); mid = mid + t * ((s.max() + s.min()) / 2 - mid @ t)
        wl.append((L if pts[:, 1].min() < y0 + 0.5 else 0.0, mid, nrm))               # (a wall that stands on a roof is no front)
    Lmax = max([x[0] for x in wl], default=0)
    for gi, (L, mid, nrm) in enumerate(wl):
        if L < max(4.0, 0.45 * Lmax):
            continue
        d = min(street_dist(mid[0] + nrm[0] * e, mid[2] + nrm[2] * e) for e in (2.0, 5.0))
        if d < fd:
            fd = d; front = gi
    if fd > 25:
        front = 255
    # ---- what a pilot can hit: the outline as a few upright boxes, in the direction of its longest walls
    ang = 0.0
    if wl:
        hist = {}
        for L, mid, nrm in wl:
            q = round(math.degrees(math.atan2(nrm[2], nrm[0])) % 90 / 3) * 3 % 90
            hist[q] = hist.get(q, 0) + L
        ang = math.radians(max(hist, key=hist.get))
    else:
        g = roofs[0]; e = max(((b[t] - a[t]) for t in g), key=lambda e: e[0] ** 2 + e[2] ** 2); ang = math.atan2(e[2], e[0])
    ca, sa_ = math.cos(ang), math.sin(ang)
    rot = lambda p: np.c_[(p[:, 0] - cx) * ca + (p[:, 2] - cz) * sa_, -(p[:, 0] - cx) * sa_ + (p[:, 2] - cz) * ca]
    G = 2.0                                                                 # cells per metre
    tri_o = [(rot(a[[t]])[0], rot(b[[t]])[0], rot(c[[t]])[0]) for t in out_i]
    allp = np.array([p for t in tri_o for p in t]); u0, v0 = allp.min(0); u1, v1 = allp.max(0)
    gw, gh = int((u1 - u0) * G) + 2, int((v1 - v0) * G) + 2
    fm = raster(tri_o, u0, v0, G, gw, gh)
    # the height of the roof over every cell
    hf = np.full((gh, gw), -1e9)
    for t in roof_i:
        pa, pb, pc = rot(a[[t]])[0], rot(b[[t]])[0], rot(c[[t]])[0]
        lo = np.floor((np.minimum(np.minimum(pa, pb), pc) - (u0, v0)) * G).astype(int); hi = np.ceil((np.maximum(np.maximum(pa, pb), pc) - (u0, v0)) * G).astype(int) + 1
        lo = np.maximum(lo, 0); hi = np.minimum(hi, (gw, gh))
        if hi[0] <= lo[0] or hi[1] <= lo[1]:
            continue
        uu, vv = np.meshgrid((np.arange(lo[0], hi[0]) + 0.5) / G + u0, (np.arange(lo[1], hi[1]) + 0.5) / G + v0)
        den = (pb[1] - pc[1]) * (pa[0] - pc[0]) + (pc[0] - pb[0]) * (pa[1] - pc[1])
        if abs(den) < 1e-9:
            continue
        l1 = ((pb[1] - pc[1]) * (uu - pc[0]) + (pc[0] - pb[0]) * (vv - pc[1])) / den
        l2 = ((pc[1] - pa[1]) * (uu - pc[0]) + (pa[0] - pc[0]) * (vv - pc[1])) / den
        l3 = 1 - l1 - l2
        ins = (l1 >= -0.02) & (l2 >= -0.02) & (l3 >= -0.02)
        yy = l1 * a[t, 1] + l2 * b[t, 1] + l3 * c[t, 1]
        sub = hf[lo[1]:hi[1], lo[0]:hi[0]]
        np.maximum(sub, np.where(ins, yy, -1e9), out=sub)
    boxes = []
    todo = fm.copy(); tot = max(1, fm.sum())
    for _ in range(6):
        A, r0, c0, r1, c1 = largest_rect(todo)
        if A < max(16, 0.05 * tot) or min(r1 - r0, c1 - c0) < 3:
            break
        hs = hf[r0:r1, c0:c1]; hs = hs[hs > -1e8]
        top = (np.percentile(hs, 75) if len(hs) else y1) - y0
        bu, bv = u0 + (c0 + c1) / 2 / G, v0 + (r0 + r1) / 2 / G
        hx, hz = (c1 - c0) / 2 / G, (r1 - r0) / 2 / G
        bang = ang
        if hz > hx:
            hx, hz = hz, hx; bang += math.pi / 2
        boxes.append((bu * ca - bv * sa_, bu * sa_ + bv * ca, hx, hz, bang % math.pi, top))
        todo[r0:r1, c0:c1] = False
    if kind == 1:
        boxes = boxes[:1]
    # ---- the outline on the mask of the whole box (which boxes of buildings.bin does a solid replace)
    for t in out_i:
        pts = [((p[0] - X0) * FM, (p[2] - Z0) * FM) for p in (a[t], b[t], c[t])]
        lo = np.floor(np.min(pts, 0)).astype(int); hi = np.ceil(np.max(pts, 0)).astype(int) + 1
        lo = np.maximum(lo, 0); hi = np.minimum(hi, (foot_all.shape[1], foot_all.shape[0]))
        if hi[0] > lo[0] and hi[1] > lo[1]:
            m = raster([[(p[0] / FM, p[1] / FM) for p in pts]], lo[0] / FM, lo[1] / FM, FM, hi[0] - lo[0], hi[1] - lo[1])
            foot_all[lo[1]:hi[1], lo[0]:hi[0]] |= m
    # ---- a house named in houses.py: the solid whose outline holds the point (or is nearest to it)
    style, wallc, name, flags = 0, (0, 0, 0), None, 0
    for ti, tg in enumerate(tags):
        tx, tz = tg['at']
        d = math.hypot(tx - cx, tz - cz)
        if d > 60:
            continue
        ins = any(((b[t, 0] - a[t, 0]) * (tz - a[t, 2]) - (b[t, 2] - a[t, 2]) * (tx - a[t, 0]) >= 0) == ((c[t, 0] - b[t, 0]) * (tz - b[t, 2]) - (c[t, 2] - b[t, 2]) * (tx - b[t, 0]) >= 0)
                  == ((a[t, 0] - c[t, 0]) * (tz - c[t, 2]) - (a[t, 2] - c[t, 2]) * (tx - c[t, 0]) >= 0) for t in out_i)
        if ins and (tg.get('kind') is None or tg['kind'] == kind):
            style = STYLES.index(tg['style']) if tg.get('style') else 0
            if tg.get('wall'):
                h = tg['wall'].lstrip('#'); wallc = tuple(int(h[i:i + 2], 16) for i in (0, 2, 4))
            name = tg.get('name'); used_tag[ti] = len(B); flags = 1 if tg.get('arms') else 0
            if tg.get('roof'):
                h = tg['roof'].lstrip('#'); cols = [np.array([int(h[i:i + 2], 16) for i in (0, 2, 4)], float)] * len(cols)
            if tg.get('age'):
                since = tg['age']
            if 'front' in tg and wl:                                      # the wall that looks this way (degrees, 0 = east, 90 = south)
                fa = math.radians(tg['front']); front = max(range(len(wl)), key=lambda gi: (wl[gi][2][0] * math.cos(fa) + wl[gi][2][2] * math.sin(fa)) * (0.5 + min(1.0, wl[gi][0] / max(1e-6, Lmax))))
    # ---- pack
    used = sorted(set(F[np.concatenate([np.array(g, int) for g in roofs + walls])].ravel().tolist()))
    remap = {u: i for i, u in enumerate(used)}
    V = w[used]
    B.append(dict(cx=cx, cz=cz, y0=y0, kind=kind, style=style, wall=wallc, age=since, front=front if front < len(walls) else 255, name=name, flags=flags, area=area, h=y1 - y0,
                  V=np.c_[V[:, 0] - cx, V[:, 1] - y0, V[:, 2] - cz], roofs=[(cols[i], [[remap[k] for k in F[t]] for t in g]) for i, g in enumerate(roofs)],
                  walls=[[[remap[k] for k in F[t]] for t in g] for g in walls], boxes=boxes, layer=layer, fd=fd))

for ti, tg in enumerate(tags):
    if used_tag[ti] is None and X0 <= tg['at'][0] < X1 and Z0 <= tg['at'][1] < Z1:
        print('  houses.py: no solid at', tg['at'], tg.get('name'))
print(len(B), 'solids in the box;', sum(1 for b in B if b['style']), 'named;', 'age', np.bincount([b['age'] for b in B]).tolist(), '; kinds', np.bincount([b['kind'] for b in B]).tolist())

# ---------------------------------------------------------------- the boxes of buildings.bin that a solid replaces
skip = []
try:
    raw = zlib.decompress(open(os.path.join(out, 'buildings.bin'), 'rb').read())
    cnt = np.frombuffer(raw[:NX * NY * 2], np.uint16); rec = 0; off = NX * NY * 2
    S15 = SF * K
    CX0, CZ0 = (tile_origin(ZF, C['tx'], C['ty'])[0] - MX0) * K, (MY0 - tile_origin(ZF, C['tx'], C['ty'])[1]) * K
    for k in range(NX * NY):
        for q in range(cnt[k]):
            u, v, hx, hz, an = struct.unpack_from('<HHBBB', raw, off + rec * 10)
            x = CX0 + (k % NX + u / 65536) * S15; z = CZ0 + (k // NX + v / 65536) * S15
            # inside the box every box goes: what the survey has there and the model has not lies under the ground (garages); at its
            # edge, the boxes that stand on the outline of a solid
            if X0 <= x < X1 and Z0 <= z < Z1:
                skip.append(rec)
            elif X0 - 40 < x < X1 + 40 and Z0 - 40 < z < Z1 + 40:
                th = an / 256 * math.pi; ax, az = math.cos(th), math.sin(th); hit = 0
                for su in np.linspace(-0.8, 0.8, 5):
                    for sv in np.linspace(-0.8, 0.8, 5):
                        px, pz = x + ax * hx * 0.2 * su - az * hz * 0.2 * sv, z + az * hx * 0.2 * su + ax * hz * 0.2 * sv
                        i, j = int((pz - Z0) * FM), int((px - X0) * FM)
                        if 0 <= i < foot_all.shape[0] and 0 <= j < foot_all.shape[1] and foot_all[i, j]:
                            hit += 1
                if hit >= 8:
                    skip.append(rec)
            rec += 1
    print('boxes of buildings.bin replaced:', len(skip))
except FileNotFoundError:
    print('no buildings.bin: nothing to replace')

# ---------------------------------------------------------------- write
tiles = [[] for _ in range(NX * NY)]
tx0, ty0 = C['tx'], C['ty']
for bd in B:
    mx, my = MX0 + bd['cx'] / K, MY0 - bd['cz'] / K
    tx, ty = tile_of(ZF, mx, my); ox, oy = tile_origin(ZF, tx, ty)
    i, j = tx - tx0, ty - ty0
    if not (0 <= i < NX and 0 <= j < NY):
        continue
    bd['u'] = int(np.clip((mx - ox) / SF * 65536, 0, 65535)); bd['v'] = int(np.clip((oy - my) / SF * 65536, 0, 65535))
    tiles[j * NX + i].append(bd)
body = bytearray(); counts = []
for tl in tiles:
    counts.append(len(tl))
    for bd in tl:
        V = np.clip(np.round(bd['V'] / 0.02), -32767, 32767).astype('<i2'); nv = len(V); it = 'u1' if nv <= 256 else '<u2'
        body += struct.pack('<HHHBBBBBBBBHBBB', bd['u'], bd['v'], int(np.clip(round(bd['y0'] * 10), 0, 65535)), bd['kind'], bd['style'], *bd['wall'], bd['age'], bd['front'], bd['flags'],
                            nv, len(bd['roofs']), len(bd['walls']), len(bd['boxes']))
        body += V.tobytes()
        for col, tr in bd['roofs']:
            body += struct.pack('<BBBH', *[int(np.clip(round(v), 0, 255)) for v in col], len(tr)) + np.array(tr, it).tobytes()
        for tr in bd['walls']:
            body += struct.pack('<H', len(tr)) + np.array(tr, it).tobytes()
        for bx, bz, hx, hz, an, top in bd['boxes']:
            body += struct.pack('<hhHHBH', int(np.clip(round(bx / 0.05), -32767, 32767)), int(np.clip(round(bz / 0.05), -32767, 32767)), int(min(65535, round(hx / 0.05))), int(min(65535, round(hz / 0.05))),
                                int(an / math.pi * 256) & 255, int(np.clip(round(top / 0.05), 0, 65535)))
raw = struct.pack('<I', len(skip)) + np.array(skip, '<u4').tobytes() + np.array(counts, '<u2').tobytes() + bytes(body)
z = zlib.compress(raw, 9)
open(os.path.join(out, 'models.bin'), 'wb').write(z)
print('models', sum(counts), 'in', sum(1 for c in counts if c), 'tiles, most', max(counts), '-', len(raw), '->', len(z), 'bytes')
# for looking at it: what each solid is, where it stands
json.dump([dict(i=i, x=round(b['cx'], 1), z=round(b['cz'], 1), kind=b['kind'], style=b['style'], age=b['age'], area=round(b['area']), h=round(b['h'], 1), name=b['name'], layer=b['layer'],
                nw=len(b['walls']), nr=len(b['roofs']), nb=len(b['boxes']), front=b['front'], fd=round(min(b['fd'], 999), 1)) for i, b in enumerate(B)],
          open(os.path.join(cache, 'models_debug.json'), 'w'), ensure_ascii=False)
