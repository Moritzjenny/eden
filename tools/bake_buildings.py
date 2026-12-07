"""Buildings of the core area: footprints from the official cadastral survey (WMS, grey fills), one oriented
box per building, roof colour from the aerial photo.

  bake_buildings.py <cache_dir> <out_dir>      (out_dir holds meta.json; writes buildings.bin)

File (zlib): uint16 count per zoom-15 tile (row by row), then 10 bytes per building in the same order:
  uint16 u, v     centre inside its tile (0 … 65535 = west … east, north … south)
  uint8  hx, hz   half length and half width, in 0.2 m
  uint8  angle    direction of the long side, 0 … 255 = 0 … 180 degrees (from east towards south)
  uint8  r, g, b  colour of the roof
"""
import sys, os, io, json, zlib, math
import concurrent.futures as cf
import numpy as np
from PIL import Image
from scipy import ndimage as ndi
from geo import *

cache, out = sys.argv[1], sys.argv[2]
meta = json.load(open(os.path.join(out, 'meta.json')))
C = meta['core']; ZF = C['z']; SF = tile_size(ZF)
N, M = 1024, 64                      # pixels of a tile (as the zoom-17 photo), margin around it
PXM = SF / N * K                     # ground metres per pixel
AV = 'ch.swisstopo-vd.amtliche-vermessung'
ANG = np.radians(np.arange(0, 90, 3))


def footprints(tx, ty):
    x0, y0 = tile_origin(ZF, tx, ty); m = SF * M / N
    url = (f'https://wms.geo.admin.ch/?SERVICE=WMS&VERSION=1.3.0&REQUEST=GetMap&LAYERS={AV}&STYLES=&CRS=EPSG:3857'
           f'&BBOX={x0 - m},{y0 - SF - m},{x0 + SF + m},{y0 + m}&WIDTH={N + 2 * M}&HEIGHT={N + 2 * M}&FORMAT=image/png&TRANSPARENT=FALSE')
    b = cached(os.path.join(cache, 'av'), f'{tx}_{ty}.png', url)
    if not b:
        return []
    a = np.asarray(Image.open(io.BytesIO(b)).convert('RGB')).astype(np.int16)
    g = (np.abs(a - 211).max(2) < 14)
    # the grey fringe of every black line is a pixel wide: open; lettering on a roof cuts it: close and fill
    g = ndi.binary_opening(g, np.ones((3, 3), bool))
    g = ndi.binary_closing(g, np.ones((5, 5), bool))
    g = ndi.binary_fill_holes(g)
    lab, n = ndi.label(g)
    res = []
    for k, sl in enumerate(ndi.find_objects(lab), 1):
        ys, xs = np.nonzero(lab[sl] == k)
        area = len(ys) * PXM * PXM
        if area < 14:
            continue
        ys = ys + sl[0].start; xs = xs + sl[1].start
        # the smallest rectangle around it, by trying the directions
        best = None
        for t in ANG:
            c, s = math.cos(t), math.sin(t)
            p = xs * c + ys * s; q = -xs * s + ys * c
            w, h = p.max() - p.min() + 1, q.max() - q.min() + 1
            if best is None or w * h < best[0]:
                best = (w * h, t, (p.max() + p.min()) / 2, (q.max() + q.min()) / 2, w / 2, h / 2)
        _, t, pc, qc, hw, hh = best
        c, s = math.cos(t), math.sin(t)
        cx, cy = pc * c - qc * s, pc * s + qc * c
        if not (M <= cx < M + N and M <= cy < M + N):
            continue                                            # belongs to the neighbour
        fill = len(ys) / (4 * hw * hh)
        k2 = math.sqrt(min(1.0, fill / 0.82))                   # an L or a T: a box of about its area
        hw *= k2; hh *= k2
        if hh > hw:
            hw, hh = hh, hw; t += math.pi / 2
        res.append((cx - M, cy - M, hw * PXM, hh * PXM, t % math.pi, ys - M, xs - M))
    return res


def photo(tx, ty):
    big = Image.new('RGB', (N, N), (120, 115, 105))
    for j in range(4):
        for i in range(4):
            b = cached(os.path.join(cache, 'img'), f'17/{tx * 4 + i}/{ty * 4 + j}.jpg', wmts_url(17, tx * 4 + i, ty * 4 + j))
            if b:
                big.paste(Image.open(io.BytesIO(b)), (i * 256, j * 256))
    return np.asarray(big)


def one(k):
    i, j = k
    tx, ty = C['tx'] + i, C['ty'] + j
    fp = footprints(tx, ty)
    rec = bytearray()
    if fp:
        ph = photo(tx, ty)
        for cx, cy, hw, hh, t, ys, xs in fp:
            ok = (ys >= 0) & (ys < N) & (xs >= 0) & (xs < N)
            col = np.median(ph[ys[ok], xs[ok]], 0) if ok.sum() > 3 else np.array([110, 104, 96])
            rec += int(np.clip(cx / N * 65536, 0, 65535)).to_bytes(2, 'little') + int(np.clip(cy / N * 65536, 0, 65535)).to_bytes(2, 'little')
            rec += bytes([int(np.clip(round(hw / 0.2), 1, 255)), int(np.clip(round(hh / 0.2), 1, 255)), int(t / math.pi * 256) & 255,
                          int(col[0]), int(col[1]), int(col[2])])
    return len(fp), bytes(rec)


with cf.ThreadPoolExecutor(4) as ex:
    res = list(ex.map(one, [(i, j) for j in range(C['ny']) for i in range(C['nx'])]))
counts = np.array([r[0] for r in res], np.uint16)
raw = counts.tobytes() + b''.join(r[1] for r in res)
z = zlib.compress(raw, 9)
open(os.path.join(out, 'buildings.bin'), 'wb').write(z)
print('buildings', int(counts.sum()), 'in', int((counts > 0).sum()), 'tiles, most', int(counts.max()), '-', len(z), 'bytes')
