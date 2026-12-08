#!/usr/bin/env python3
"""Water of a map: lakes and rivers as swisstopo's maps draw them, baked into a distance field that the game
shades as water and tests the pilot's feet against.

  MAP=<name> bake_water.py <cache_dir> <out_dir>      (out_dir holds meta.json; cache_dir holds fine.npy of bake.py)

core  the map drawn from swissTLM3D (WMS, 1.6 m per pixel), one picture per zoom-15 tile: lakes and rivers have
      fills of their own. Brooks that are only a line on the map are left out.
far   the lakes of VECTOR25 (BAFU) over the whole far square.

water.bin (zlib): uint16 cw, ch, fw, fh, then cw * ch and fw * fh bytes, rows from north to south:
  the distance to the shore, 128 = on the shore, larger = water; one step is STEP_C metres (core) / STEP_F metres (far)
  for a reservoir drawn down, cw * ch more bytes: the bed that has come out of the water (255 = bed)
meta.json gets "water": {cw, ch, fw, fh, stepC, stepF} and "lakes": the larger ones with their place and level.
"""
import sys, os, io, json, zlib, struct
import concurrent.futures as cf
import numpy as np
from PIL import Image
from scipy import ndimage as ndi
from geo import *

cache, out = sys.argv[1], sys.argv[2]
meta = json.load(open(os.path.join(out, 'meta.json')))
C = meta['core']; ZF = C['z']; NX, NY = C['nx'], C['ny']; SF = tile_size(ZF)
N = 512                               # pixels of a tile as fetched
PXM = SF / N * K                      # ground metres per pixel
CW, CH = NX * 128, NY * 128           # the baked field: 128 samples per tile (6.6 m)
STEP_C, STEP_F = 0.5, 6.0
LAKE, RIVER = np.array([211, 238, 255]), np.array([157, 213, 248])
TLM = 'ch.swisstopo.swisstlm3d-karte-farbe'


def tile(k):
    i, j = k
    tx, ty = C['tx'] + i, C['ty'] + j
    x0, y0 = tile_origin(ZF, tx, ty)
    url = (f'https://wms.geo.admin.ch/?SERVICE=WMS&VERSION=1.3.0&REQUEST=GetMap&LAYERS={TLM}&STYLES=&CRS=EPSG:3857'
           f'&BBOX={x0},{y0 - SF},{x0 + SF},{y0}&WIDTH={N}&HEIGHT={N}&FORMAT=image/png&TRANSPARENT=FALSE')
    b = cached(os.path.join(cache, 'tlm'), f'{tx}_{ty}.png', url)
    if not b:
        return i, j, None, None
    a = np.asarray(Image.open(io.BytesIO(b)).convert('RGB')).astype(np.int16)
    return i, j, np.abs(a - LAKE).max(2) <= 6, np.abs(a - RIVER).max(2) <= 6


lake = np.zeros((NY * N, NX * N), bool); river = np.zeros_like(lake)
with cf.ThreadPoolExecutor(6) as ex:
    for i, j, l, r in ex.map(tile, [(i, j) for j in range(NY) for i in range(NX)]):
        if l is not None:
            lake[j * N:(j + 1) * N, i * N:(i + 1) * N] = l; river[j * N:(j + 1) * N, i * N:(i + 1) * N] = r
print('map pixels: lake', int(lake.sum()), 'river', int(river.sum()), '| px', round(PXM, 2), 'm')

disk = lambda r: (lambda y, x: x * x + y * y <= r * r + 0.5)(*np.ogrid[-r:r + 1, -r:r + 1])
# lettering, depth lines and the blue line of a brook running into it leave gaps in the fill: close them,
# and fill the small holes that remain (a letter's bowl); islands smaller than that go under
w = ndi.binary_closing(lake | river, disk(3), border_value=0)
holes, n = ndi.label(~w)
if n:
    size = ndi.sum(np.ones_like(holes, np.uint8), holes, np.arange(1, n + 1))
    small = np.concatenate([[False], size * PXM * PXM < 350])
    w |= small[holes]
del holes
# a brook a few metres wide would only be a broken line in the game's field: water starts at about 7 m of width
w = ndi.binary_opening(w, disk(2))
# a reservoir drawn down (bake.py has lowered its bed): the map's full lake goes, the lower one comes; the bed that
# has come out of the water is kept as a mask, for the photo still shows water there
bed = None
if RESERVOIR:
    res = np.load(os.path.join(cache, 'reservoir.npz'))
    up = lambda m: np.repeat(np.repeat(m[2:2 + NY * 256, 2:2 + NX * 256], N // 256, 0), N // 256, 1)
    old = up(res['old'])
    w = (w & ~ndi.binary_dilation(old, disk(12))) | up(res['water'])
    bed = ndi.binary_dilation(old, disk(5))
    del old
lab, n = ndi.label(w)
print('pieces', n)

# what the elevation model says: a lake is level. A light-blue patch of the map that is not (a pale glacier, a tint)
# is thrown out; the level of every lake is kept for the game.
fine = np.load(os.path.join(cache, 'fine.npy'), mmap_mode='r'); AP = 2
elev = np.asarray(fine[AP:AP + NY * 256, AP:AP + NX * 256], np.float32)        # 256 per tile: every second pixel
lakes = []
if n:
    idx = np.arange(1, n + 1)
    area = ndi.sum(np.ones_like(lab, np.uint8), lab, idx) * PXM * PXM
    lakey = ndi.sum(lake, lab, idx) / np.maximum(1, ndi.sum(lake | river, lab, idx))    # share of lake colour in the piece
    keep = np.ones(n + 1, bool); keep[0] = False
    lab2 = lab[::2, ::2]
    objs = ndi.find_objects(lab2)
    com = ndi.center_of_mass(w, lab, idx)
    for k in range(n):
        if area[k] < 150 or (lakey[k] <= 0.7 and area[k] < 1500):          # specks, and the beads a brook leaves where it is just wide enough
            keep[k + 1] = False; continue
        sl = objs[k]
        if sl is None:
            continue
        h = elev[sl][lab2[sl] == k + 1]
        if not len(h):
            continue
        lo, md, hi = np.percentile(h, [5, 50, 95])
        if lakey[k] > 0.7:
            if hi - lo > 12:
                keep[k + 1] = False; print('  dropped a lake-coloured piece that is not level:', round(float(area[k])), 'm2, heights', round(float(lo)), '…', round(float(hi)))
                continue
            if area[k] > 2500:
                cy, cx = com[k]
                mx, my = tile_origin(ZF, C['tx'], C['ty'])
                x, z = ((mx + cx / N * SF) - MX0) * K, (MY0 - (my - cy / N * SF)) * K
                lakes.append({'x': round(float(x), 1), 'z': round(float(z), 1), 'y': round(float(md), 1), 'area': int(area[k]), 'range': round(float(hi - lo), 1)})
    w = keep[lab]
del lab
print('water', round(float(w.sum()) * PXM * PXM / 1e6, 3), 'km2 |', len(lakes), 'lakes:', sorted(lakes, key=lambda l: -l['area'])[:12])


def field(mask, px, step, f):
    """signed distance to the shore in metres (positive in the water), averaged down by f, as bytes"""
    d = ndi.distance_transform_edt(mask).astype(np.float32) - ndi.distance_transform_edt(~mask).astype(np.float32)
    d -= np.where(mask, 0.5, -0.5)                      # the shore runs between the pixels
    d *= px
    H, W = d.shape
    d = d.reshape(H // f, f, W // f, f).mean((1, 3))
    return np.clip(np.round(128 + d / step), 0, 255).astype(np.uint8)


core = field(w, PXM, STEP_C, N // 128)
assert core.shape == (CH, CW), core.shape

# ---------------------------------------------------------------- far: the lakes of the whole square
R = meta['root']; RN = R['n']; SR = tile_size(R['z'])
fx0, fy0 = tile_origin(R['z'], R['tx'], R['ty'])
FN, FQ = 1024, 4                                        # the baked far field, and how much finer it is drawn
big = np.zeros((FN * FQ, FN * FQ), bool)
PART = FN * FQ // 2
for qj in range(2):
    for qi in range(2):
        x0, y0 = fx0 + qi * RN * SR / 2, fy0 - qj * RN * SR / 2
        url = (f'https://wms.geo.admin.ch/?SERVICE=WMS&VERSION=1.3.0&REQUEST=GetMap&LAYERS=ch.bafu.vec25-seen&STYLES=&CRS=EPSG:3857'
               f'&BBOX={x0},{y0 - RN * SR / 2},{x0 + RN * SR / 2},{y0}&WIDTH={PART}&HEIGHT={PART}&FORMAT=image/png&TRANSPARENT=FALSE')
        b = cached(os.path.join(cache, 'seen'), f'{qi}_{qj}.png', url)
        a = np.asarray(Image.open(io.BytesIO(b)).convert('RGB')).astype(np.int16)
        big[qj * PART:(qj + 1) * PART, qi * PART:(qi + 1) * PART] = (a[..., 2] > 200) & (a[..., 0] < 200)
big = ndi.binary_closing(big, disk(2))
FPX = RN * SR / (FN * FQ) * K
# inside the core the fine field knows better (and knows the rivers): put it into the far one, so that the two agree
cx0, cy0 = tile_origin(ZF, C['tx'], C['ty'])
u0, v0 = (cx0 - fx0) / (RN * SR) * FN * FQ, (fy0 - cy0) / (RN * SR) * FN * FQ
u1, v1 = u0 + NX * SF / (RN * SR) * FN * FQ, v0 + NY * SF / (RN * SR) * FN * FQ
iu0, iv0, iu1, iv1 = int(np.ceil(u0)), int(np.ceil(v0)), int(np.floor(u1)), int(np.floor(v1))
uu = ((np.arange(iu0, iu1) + 0.5 - u0) / (u1 - u0) * w.shape[1]).astype(int).clip(0, w.shape[1] - 1)
vv = ((np.arange(iv0, iv1) + 0.5 - v0) / (v1 - v0) * w.shape[0]).astype(int).clip(0, w.shape[0] - 1)
big[iv0:iv1, iu0:iu1] = w[np.ix_(vv, uu)]
far = field(big, FPX, STEP_F, FQ)
print('far lakes', round(float(big.sum()) * FPX * FPX / 1e6, 1), 'km2')

raw = struct.pack('<4H', CW, CH, FN, FN) + core.tobytes() + far.tobytes()
if bed is not None:
    f = N // 128
    raw += np.round(ndi.gaussian_filter(bed.astype(np.float32), 2).reshape(CH, f, CW, f).mean((1, 3)) * 255).astype(np.uint8).tobytes()
z = zlib.compress(raw, 9)
open(os.path.join(out, 'water.bin'), 'wb').write(z)
meta['water'] = {'cw': CW, 'ch': CH, 'fw': FN, 'fh': FN, 'stepC': STEP_C, 'stepF': STEP_F}
if bed is not None:
    meta['water']['bed'] = 1
meta['lakes'] = sorted(lakes, key=lambda l: -l['area'])[:40]
json.dump(meta, open(os.path.join(out, 'meta.json'), 'w'), indent=1)
print('water.bin', len(z), 'bytes (raw', len(raw), ')')
Image.fromarray(core).save(os.path.join(cache, 'water_core.png'))
Image.fromarray(far).save(os.path.join(cache, 'water_far.png'))
