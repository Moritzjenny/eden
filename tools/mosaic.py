#!/usr/bin/env python3
"""Stitch the cached swissALTI3D 2 m tiles into one array: mosaic.py <cache_dir>  ->  <cache_dir>/../alti.npy"""
import sys, os
import numpy as np, rasterio
from geo import CORE

cache = sys.argv[1]
e0, n0, e1, n1 = CORE
W, H = (e1 - e0) * 500, (n1 - n0) * 500
out = np.lib.format.open_memmap(os.path.join(cache, '..', 'alti.npy'), 'w+', np.float32, (H, W))
out[:] = np.nan
for e in range(e0, e1):
    for n in range(n0, n1):
        p = os.path.join(cache, f'alti_{e - 2000}_{n - 1000}.tif')
        with rasterio.open(p) as ds:
            a = ds.read(1)
            assert a.shape == (500, 500), a.shape
            b = ds.bounds
            assert abs(b.left - e * 1000) < 1 and abs(b.bottom - n * 1000) < 1, b
            if ds.nodata is not None:
                a = np.where(a == ds.nodata, np.nan, a)
        r0 = (n1 - n - 1) * 500          # row 0 = north
        out[r0:r0 + 500, (e - e0) * 500:(e - e0 + 1) * 500] = a
print('mosaic', out.shape, 'min', float(np.nanmin(out)), 'max', float(np.nanmax(out)), 'nan', int(np.isnan(out).sum()))
out.flush()
