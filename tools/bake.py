#!/usr/bin/env python3
"""Bake the game's terrain data from swisstopo open data.

  MAP=<name> bake.py <cache_dir> <out_dir> [tiles,grids,base]      (maps: see geo.py)

cache_dir holds alti.npy (see fetch_dem.py / mosaic.py) and the download caches; out_dir is the game's data/ folder.

The world is laid out on the Web-Mercator tile grid, so that terrain tiles and the SWISSIMAGE WMTS tiles
(streamed by the game at run time) coincide:
  far.bin   elevation of an ~80 km square, one sample per zoom-11 pixel (~52 m)   [Mapzen/AWS terrain tiles]
  mid.bin   elevation of the core, one sample per zoom-13 pixel (~13 m)             [swissALTI3D]
  t/15_x_y.bin  per zoom-15 tile: elevation 259x259 (3.3 m, one pixel of apron) and a 128x128 canopy-height map
  base.jpg  aerial photo of the far square (zoom 11), shown until sharper tiles have arrived
  meta.json frame, grids, start points
All elevations: uint16 decimetres, row/column delta coded, low bytes then high bytes, zlib.
"""
import sys, os, io, json, math, zlib, concurrent.futures as cf
import numpy as np
from PIL import Image
from pyproj import Transformer
from scipy.ndimage import map_coordinates, maximum_filter, uniform_filter
from geo import *

cache, out = sys.argv[1], sys.argv[2]
os.makedirs(os.path.join(out, 't'), exist_ok=True)
ONLY = set(sys.argv[3].split(',')) if len(sys.argv) > 3 else None
want = lambda s: ONLY is None or s in ONLY

ZF, ZM, ZR = 15, 13, 11          # fine tiles, mid grid resolution, root tiles / far grid resolution
to_lv = Transformer.from_crs(3857, 2056, always_xy=True)
to_merc = Transformer.from_crs(2056, 3857, always_xy=True)
e0, n0, e1, n1 = [v * 1000.0 for v in CORE]


def pack16(h):
    """uint16 2-D -> delta coded, byte planes, zlib"""
    a = h.astype(np.uint16)
    p = a.copy(); p[:, 1:] = a[:, 1:] - a[:, :-1]
    q = p.copy(); q[1:, :] = p[1:, :] - p[:-1, :]
    b = q.tobytes()                       # little endian
    arr = np.frombuffer(b, np.uint8).reshape(-1, 2)
    return arr[:, 0].tobytes() + arr[:, 1].tobytes()


def world(mx, my):
    return ((mx - MX0) * K, (MY0 - my) * K)


# ---------------------------------------------------------------- tile ranges
# far square: 6 x 6 root tiles around the core
cmx, cmy = to_merc.transform((e0 + e1) / 2, (n0 + n1) / 2)
ctx, cty = tile_of(ZR, cmx, cmy)
fx0, fy0 = tile_origin(ZR, ctx, cty)
ctx0 = ctx - 3 + (1 if (cmx - fx0) > tile_size(ZR) / 2 else 0)
cty0 = cty - 3 + (1 if (fy0 - cmy) > tile_size(ZR) / 2 else 0)
RN = 6
# core: all zoom-15 tiles that lie (with a margin) inside the LV95 box of the elevation mosaic
corners = [to_merc.transform(E, N) for E in (e0, e1) for N in (n0, n1)]
tx_lo = min(tile_of(ZF, *c)[0] for c in corners); tx_hi = max(tile_of(ZF, *c)[0] for c in corners)
ty_lo = min(tile_of(ZF, *c)[1] for c in corners); ty_hi = max(tile_of(ZF, *c)[1] for c in corners)
SF = tile_size(ZF); PX = SF / 256


def inside(tx, ty, margin=40.0):
    x0, y0 = tile_origin(ZF, tx, ty)
    for mx in (x0 - 2 * PX, x0 + SF + 2 * PX):
        for my in (y0 + 2 * PX, y0 - SF - 2 * PX):
            E, N = to_lv.transform(mx, my)
            if not (e0 + margin < E < e1 - margin and n0 + margin < N < n1 - margin):
                return False
    return True


while not all(inside(tx_lo, ty) for ty in range(ty_lo + 2, ty_hi - 1)): tx_lo += 1
while not all(inside(tx_hi, ty) for ty in range(ty_lo + 2, ty_hi - 1)): tx_hi -= 1
while not all(inside(tx, ty_lo) for tx in range(tx_lo, tx_hi + 1)): ty_lo += 1
while not all(inside(tx, ty_hi) for tx in range(tx_lo, tx_hi + 1)): ty_hi -= 1
# align the core to zoom-13 tiles (4 fine tiles), so that the mid grid and the quadtree share edges
tx_lo += (-tx_lo) % 4; ty_lo += (-ty_lo) % 4
tx_hi -= (tx_hi + 1) % 4; ty_hi -= (ty_hi + 1) % 4
NX, NY = tx_hi - tx_lo + 1, ty_hi - ty_lo + 1
print('far root tiles', ZR, ctx0, cty0, 'x', RN, '| core fine tiles', ZF, tx_lo, ty_lo, NX, 'x', NY, '=', NX * NY, '| px', round(PX * K, 3), 'm')

# ---------------------------------------------------------------- far grid (zoom-11 pixels)
FW = RN * 256 + 1
far_p = os.path.join(cache, 'far.npy')
if not os.path.exists(far_p):
    far = np.zeros((FW + 255, FW + 255), np.float32)
    def ft(k):
        i, j = k
        b = cached(os.path.join(cache, 'terr'), f'{ZR}/{ctx0 + i}/{cty0 + j}.png', f'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{ZR}/{ctx0 + i}/{cty0 + j}.png')
        a = np.asarray(Image.open(io.BytesIO(b)).convert('RGB')).astype(np.float32)
        return i, j, a[..., 0] * 256 + a[..., 1] + a[..., 2] / 256 - 32768
    with cf.ThreadPoolExecutor(6) as ex:
        for i, j, a in ex.map(ft, [(i, j) for i in range(RN + 1) for j in range(RN + 1)]):
            far[j * 256:(j + 1) * 256, i * 256:(i + 1) * 256] = a
    # terrarium pixels are cell centres; our grid samples sit on tile corners: shift by half a pixel
    far = (far[:-1, :-1] + far[1:, :-1] + far[:-1, 1:] + far[1:, 1:]) / 4
    far = np.concatenate([far[:1], far], 0); far = np.concatenate([far[:, :1], far], 1)[:FW, :FW]
    np.save(far_p, far)
far = np.load(far_p)
# the source has the odd wild sample (a spike of several km): take those out
from scipy.ndimage import median_filter
_med = median_filter(far, 5)
_bad = np.abs(far - _med) > 450
if _bad.any():
    print('far grid: replaced', int(_bad.sum()), 'spikes')
    far[_bad] = _med[_bad]
print('far grid', far.shape, 'min', float(far.min()), 'max', float(far.max()))
fmx0, fmy0 = tile_origin(ZR, ctx0, cty0)
FPX = tile_size(ZR) / 256


def far_at(mx, my):
    return map_coordinates(far, [(fmy0 - my) / FPX, (mx - fmx0) / FPX], order=1, mode='nearest')


# ---------------------------------------------------------------- fine grid of the core (zoom-15 pixels, apron 2)
AP = 2
GW, GH = NX * 256 + 1 + 2 * AP, NY * 256 + 1 + 2 * AP
cmx0, cmy0 = tile_origin(ZF, tx_lo, ty_lo)
fine_p = os.path.join(cache, 'fine.npy')
if not os.path.exists(fine_p):
    alti = np.load(os.path.join(cache, 'alti.npy'), mmap_mode='r')
    fine = np.zeros((GH, GW), np.float32)
    xs = cmx0 + (np.arange(GW) - AP) * PX
    for r0 in range(0, GH, 512):
        ys = cmy0 - (np.arange(r0, min(GH, r0 + 512)) - AP) * PX
        MXg, MYg = np.meshgrid(xs, ys)
        E, N = to_lv.transform(MXg, MYg)
        col, row = (E - e0) / 2.0 - 0.5, (n1 - N) / 2.0 - 0.5        # GeoTIFF pixels are cell centres
        fine[r0:r0 + len(ys)] = map_coordinates(alti, [row, col], order=1, mode='nearest')
    # towards the edge of the core, run into the far grid, so that the two meet without a step
    xs = cmx0 + (np.arange(GW) - AP) * PX; ys = cmy0 - (np.arange(GH) - AP) * PX
    dxe = np.minimum(np.arange(GW) - AP, NX * 256 - (np.arange(GW) - AP)); dye = np.minimum(np.arange(GH) - AP, NY * 256 - (np.arange(GH) - AP))
    d = np.minimum(dxe[None, :], dye[:, None]).astype(np.float32) * PX * K           # metres from the core's edge
    w = np.clip(d / 450.0, 0, 1); w = w * w * (3 - 2 * w)
    for r0 in range(0, GH, 512):
        sl = slice(r0, min(GH, r0 + 512))
        if w[sl].min() < 1:
            MXg, MYg = np.meshgrid(xs, ys[sl])
            fine[sl] = far_at(MXg, MYg) * (1 - w[sl]) + fine[sl] * w[sl]
    if RESERVOIR:
        from reservoir import draw_down
        at = dict((n, (E, N)) for n, E, N in SPOTS)
        def rc(E, N):
            mx, my = to_merc.transform(E, N)
            return (cmy0 - my) / PX + AP, (mx - cmx0) / PX + AP
        y0, y, old, wat = draw_down(fine, rc, PX * K, RESERVOIR['at'], [at[n] for n in RESERVOIR['dam']], RESERVOIR['drop'], RESERVOIR['slope'])
        np.savez_compressed(os.path.join(cache, 'reservoir.npz'), y0=y0, y=y, old=old, water=wat)
        print('reservoir: level', round(y0, 2), '->', round(y, 2), '| lake', round(float(old.sum()) * (PX * K) ** 2 / 1e6, 2), '->', round(float(wat.sum()) * (PX * K) ** 2 / 1e6, 2), 'km2')
    np.save(fine_p, fine)
fine = np.load(fine_p, mmap_mode='r')
if CARVE:
    from PIL import ImageDraw
    fine = np.array(fine)
    for poly, cy in CARVE:
        P = np.array([((x / K + MX0 - cmx0) / PX + AP, (cmy0 - (MY0 - z / K)) / PX + AP) for x, z in poly])   # columns, rows
        c0, r0 = np.floor(P.min(0)).astype(int) - 1; c1, r1 = np.ceil(P.max(0)).astype(int) + 2
        m = Image.new('L', (c1 - c0, r1 - r0)); ImageDraw.Draw(m).polygon([(c - c0, r - r0) for c, r in P], fill=1, outline=1)
        ins = np.asarray(m) > 0
        blk = fine[r0:r1, c0:c1]
        n = int((ins & (blk > cy)).sum()); blk[ins] = np.minimum(blk[ins], cy)
        print('carve: %d samples down to %.1f m' % (n, cy))
RES = np.load(os.path.join(cache, 'reservoir.npz')) if RESERVOIR else None
print('fine grid', fine.shape, 'min', float(fine.min()), 'max', float(fine.max()))

DM = lambda a: np.clip(np.round(np.asarray(a) * 10), 0, 65535).astype(np.uint16)

# ---------------------------------------------------------------- canopy heights (vegetation height model, WMS)
VHM = 'ch.bafu.landesforstinventar-vegetationshoehenmodell'
CN = 128


def canopy(tx, ty):
    x0, y0 = tile_origin(ZF, tx, ty)
    url = (f'https://wms.geo.admin.ch/?SERVICE=WMS&VERSION=1.3.0&REQUEST=GetMap&LAYERS={VHM}&STYLES=&CRS=EPSG:3857'
           f'&BBOX={x0},{y0 - SF},{x0 + SF},{y0}&WIDTH=512&HEIGHT=512&FORMAT=image/png&TRANSPARENT=false')
    b = cached(os.path.join(cache, 'vhm'), f'{tx}_{ty}.png', url)
    if not b:
        return np.zeros((CN, CN), np.uint8)
    a = np.asarray(Image.open(io.BytesIO(b)).convert('RGB')).astype(np.int32)
    r, g, bl = a[..., 0], a[..., 1], a[..., 2]
    # colour ramp of the layer: white (nothing) - yellow-green - green - teal - blue (tall)
    hgt = np.zeros(r.shape, np.float32)
    veg = (r < 235) | (bl < 200)
    yel = veg & (r >= 140) & (bl < 120)                       # low growth: shrubs, young trees
    lgr = veg & (r >= 60) & (r < 140) & (bl < 120)
    grn = veg & (r < 60) & (bl < 90)
    tea = veg & (r < 60) & (bl >= 90) & (g >= 110)
    blu = veg & (r < 80) & (g < 110) & (bl >= 90)
    hgt[yel] = 5; hgt[lgr] = 11; hgt[grn] = 17; hgt[tea] = 25; hgt[blu] = 33
    h4 = hgt.reshape(CN, 4, CN, 4)
    mx = h4.max((1, 3)); cover = (h4 > 0).mean((1, 3))
    mx[cover < 0.2] = 0                                        # a few stray pixels are not a tree
    return np.round(mx * 4).astype(np.uint8)                   # quarter metres


# ---------------------------------------------------------------- write the fine tiles
tiles = []
if want('tiles'):
    def one(k):
        i, j = k
        tx, ty = tx_lo + i, ty_lo + j
        h = DM(fine[j * 256 + AP - 1:j * 256 + AP + 258, i * 256 + AP - 1:i * 256 + AP + 258])   # 259 x 259
        c = canopy(tx, ty)
        raw = pack16(h) + c.tobytes()
        z = zlib.compress(raw, 9)
        with open(os.path.join(out, 't', f'{ZF}_{tx}_{ty}.bin'), 'wb') as f:
            f.write(z)
        return len(z), int(h.min()), int(h.max()), int((c > 0).sum())
    with cf.ThreadPoolExecutor(6) as ex:
        res = list(ex.map(one, [(i, j) for j in range(NY) for i in range(NX)]))
    print('fine tiles', len(res), 'bytes', sum(r[0] for r in res), 'avg', sum(r[0] for r in res) // len(res), 'tree cells', sum(r[3] for r in res))

# ---------------------------------------------------------------- mid grid: every 4th fine sample, tent filtered
MW, MH = NX * 64 + 1, NY * 64 + 1
if want('grids'):
    f = np.asarray(fine, np.float32)
    k = np.array([1, 2, 3, 4, 3, 2, 1], np.float32); k /= k.sum()
    from scipy.ndimage import convolve1d
    sm = convolve1d(convolve1d(f, k, axis=0, mode='nearest'), k, axis=1, mode='nearest')
    mid = sm[AP::4, AP::4][:MH, :MW]
    # the outermost ring must equal the far grid exactly (it was blended to it above, the filter disturbs it a little)
    mid[0, :] = f[AP, AP::4][:MW]; mid[-1, :] = f[AP + NY * 256, AP::4][:MW]; mid[:, 0] = f[AP::4, AP][:MH]; mid[:, -1] = f[AP::4, AP + NX * 256][:MH]
    if RES is not None:
        from reservoir import lower_far
        lower_far(far, f, int(round((cmx0 - fmx0) / FPX)), int(round((fmy0 - cmy0) / FPX)), AP, RES['old'])
    for name, g in (('mid', mid), ('far', far)):
        z = zlib.compress(pack16(DM(g)), 9)
        open(os.path.join(out, name + '.bin'), 'wb').write(z)
        print(name, g.shape, len(z), 'bytes')

# ---------------------------------------------------------------- base photo of the far square
if want('base'):
    big = Image.new('RGB', (RN * 256, RN * 256), (90, 110, 90))
    def bt(k):
        i, j = k
        return i, j, cached(os.path.join(cache, 'img'), f'{ZR}/{ctx0 + i}/{cty0 + j}.jpg', wmts_url(ZR, ctx0 + i, cty0 + j))
    with cf.ThreadPoolExecutor(6) as ex:
        for i, j, b in ex.map(bt, [(i, j) for i in range(RN) for j in range(RN)]):
            if b: big.paste(Image.open(io.BytesIO(b)), (i * 256, j * 256))
    big.save(os.path.join(out, 'base.jpg'), quality=86, optimize=True)
    print('base.jpg', big.size, os.path.getsize(os.path.join(out, 'base.jpg')))

# ---------------------------------------------------------------- meta
def spot(E, N):
    mx, my = to_merc.transform(E, N)
    x, z = world(mx, my)
    return round(x, 1), round(z, 1)


rx, rz = world(*tile_origin(ZR, ctx0, cty0))
meta = {
    'k': K, 'mx0': MX0, 'my0': MY0, 'lat0': LAT0, 'lon0': LON0,
    'root': {'z': ZR, 'tx': ctx0, 'ty': cty0, 'n': RN, 'x': rx, 'z0': rz, 'size': tile_size(ZR) * K},
    'far': {'w': FW, 'h': FW},
    'core': {'z': ZF, 'tx': tx_lo, 'ty': ty_lo, 'nx': NX, 'ny': NY},
    'mid': {'w': MW, 'h': MH},
    'canopy': CN,
    'wmts': 'https://wmts.geo.admin.ch/1.0.0/ch.swisstopo.swissimage/default/current/3857/{z}/{x}/{y}.jpeg',
    'spots': {},
}
for name, E, N in SPOTS:
    meta['spots'][name] = spot(E, N)
if RES is not None:
    rr, cc = np.nonzero(RES['old'])
    wx = lambda c: round((cmx0 + (c - AP) * PX - MX0) * K, 1); wz = lambda r: round((MY0 - (cmy0 - (r - AP) * PX)) * K, 1)
    meta['reservoir'] = {'y': round(float(RES['y']), 2), 'y0': round(float(RES['y0']), 2), 'box': [wx(cc.min()), wz(rr.min()), wx(cc.max()), wz(rr.max())], 'dam': list(RESERVOIR['dam'])}
json.dump(meta, open(os.path.join(out, 'meta.json'), 'w'), indent=1)
print(json.dumps(meta['spots']))
