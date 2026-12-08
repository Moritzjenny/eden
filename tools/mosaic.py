#!/usr/bin/env python3
"""Stitch the cached swissALTI3D 2 m tiles into one array: mosaic.py <cache_dir>  ->  <cache_dir>/../alti.npy

swissALTI3D ends at the border. Where the core reaches abroad (Matterhorn south face) the missing tiles are
filled from the AWS terrain tiles (zoom 13, about 13 m, EU-DEM/SRTM), shifted so that they meet the Swiss data
without a step: the difference at the edge of the Swiss data fades out over FADE metres.
"""
import sys, os, io
import numpy as np, rasterio
from PIL import Image
from pyproj import Transformer
from scipy.ndimage import map_coordinates, distance_transform_edt, gaussian_filter
from geo import CORE, cached, tile_of, tile_origin, tile_size

FADE = 600.0

cache = sys.argv[1]
e0, n0, e1, n1 = CORE
W, H = (e1 - e0) * 500, (n1 - n0) * 500
out = np.lib.format.open_memmap(os.path.join(cache, '..', 'alti.npy'), 'w+', np.float32, (H, W))
out[:] = np.nan
missing = []
for e in range(e0, e1):
    for n in range(n0, n1):
        p = os.path.join(cache, f'alti_{e - 2000}_{n - 1000}.tif')
        if not os.path.exists(p):
            missing.append((e, n))
            continue
        with rasterio.open(p) as ds:
            a = ds.read(1)
            assert a.shape == (500, 500), a.shape
            b = ds.bounds
            assert abs(b.left - e * 1000) < 1 and abs(b.bottom - n * 1000) < 1, b
            if ds.nodata is not None:
                a = np.where(a == ds.nodata, np.nan, a)
        r0 = (n1 - n - 1) * 500          # row 0 = north
        out[r0:r0 + 500, (e - e0) * 500:(e - e0 + 1) * 500] = a


def fill(out):
    """fill the NaN of out (2 m LV95 grid, row 0 = north) from the terrarium tiles"""
    Z = 13
    to_merc = Transformer.from_crs(2056, 3857, always_xy=True)
    S = 4                                                  # work on an 8 m grid, then upsample the offsets
    hole = np.isnan(out[::S, ::S])
    rr, cc = np.nonzero(hole)
    E = e0 * 1000 + (cc * S + 0.5) * 2; N = n1 * 1000 - (rr * S + 0.5) * 2
    mx, my = to_merc.transform(E, N)
    # terrarium tiles covering the holes plus the fade band
    pad = FADE / 0.69
    tx0, ty0 = tile_of(Z, mx.min() - pad, my.max() + pad); tx1, ty1 = tile_of(Z, mx.max() + pad, my.min() - pad)
    A = np.zeros(((ty1 - ty0 + 1) * 256, (tx1 - tx0 + 1) * 256), np.float32)
    for tx in range(tx0, tx1 + 1):
        for ty in range(ty0, ty1 + 1):
            b = cached(os.path.join(cache, '..', 'terr'), f'{Z}/{tx}/{ty}.png', f'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{Z}/{tx}/{ty}.png')
            a = np.asarray(Image.open(io.BytesIO(b)).convert('RGB')).astype(np.float32)
            A[(ty - ty0) * 256:(ty - ty0 + 1) * 256, (tx - tx0) * 256:(tx - tx0 + 1) * 256] = a[..., 0] * 256 + a[..., 1] + a[..., 2] / 256 - 32768
    A = gaussian_filter(A, 0.8)                             # the tiles carry faint row stripes
    ox, oy = tile_origin(Z, tx0, ty0); px = tile_size(Z) / 256
    def terr(mx, my):                                       # pixel centres
        return map_coordinates(A, [(oy - my) / px - 0.5, (mx - ox) / px - 0.5], order=1, mode='nearest')
    # coarse grid: terrain from both sources, offset = swiss - terrarium where swiss exists, spread into the hole
    H8, W8 = hole.shape
    R, C = np.mgrid[0:H8, 0:W8]
    EE = e0 * 1000 + (C * S + 0.5) * 2; NN = n1 * 1000 - (R * S + 0.5) * 2
    MX, MY = to_merc.transform(EE, NN)
    T8 = terr(MX, MY).astype(np.float32)
    sw = np.where(hole, np.nan, out[::S, ::S])
    diff = sw - T8
    # smooth the difference along the seam (both sources are noisy at the 10 m scale)
    m = (~hole).astype(np.float32); d0 = np.where(hole, 0, diff)
    ds = gaussian_filter(d0, 6) / np.maximum(gaussian_filter(m, 6), 1e-3)
    dist, (ir, ic) = distance_transform_edt(hole, return_indices=True)
    off = ds[ir, ic]
    w = np.clip(1 - dist * S * 2 / FADE, 0, 1); w = w * w * (3 - 2 * w)
    off8 = np.where(hole, off * w, ds).astype(np.float32)       # outside the hole: the seam difference itself (for interpolation)
    seam = hole & (dist < 3)
    print('fill: hole', round(float(hole.sum()) * (2 * S) ** 2 / 1e6, 2), 'km2; offset at the seam median', round(float(np.median(off[seam])), 1),
          'm, p95 |offset|', round(float(np.percentile(np.abs(off[seam]), 95)), 1), 'm')
    # full resolution, row band by row band
    Hh, Ww = out.shape
    for r0 in range(0, Hh, 500):
        band = out[r0:r0 + 500]
        nan = np.isnan(band)
        if not nan.any():
            continue
        r, c = np.nonzero(nan)
        r = r + r0
        Ef = e0 * 1000 + (c + 0.5) * 2; Nf = n1 * 1000 - (r + 0.5) * 2
        mx, my = to_merc.transform(Ef, Nf)
        o = map_coordinates(off8, [r / S, c / S], order=1, mode='nearest')
        band[nan] = terr(mx, my) + o
        out[r0:r0 + 500] = band


if missing:
    print('missing tiles (abroad):', len(missing))
    fill(out)
print('mosaic', out.shape, 'min', float(np.nanmin(out)), 'max', float(np.nanmax(out)), 'nan', int(np.isnan(out).sum()))
out.flush()
