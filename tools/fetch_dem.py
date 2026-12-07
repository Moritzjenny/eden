#!/usr/bin/env python3
"""Download the swissALTI3D 2 m tiles (swisstopo, open data) for an LV95 box into a cache folder.

usage: fetch_dem.py <cache_dir> E0 N0 E1 N1      (kilometres, LV95 without the leading 2/1: 628 150 648 167)
"""
import sys, os, json, time, urllib.request, concurrent.futures as cf
from pyproj import Transformer

UA = {'User-Agent': 'Mozilla/5.0 (compatible; terrain-tool)'}
STAC = 'https://data.geo.admin.ch/api/stac/v0.9/collections/ch.swisstopo.swissalti3d/items'


def get(url, tries=4):
    for i in range(tries):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=90) as r:
                return r.read()
        except Exception as e:  # noqa
            if i == tries - 1:
                raise
            time.sleep(2 ** i)


def main():
    cache = sys.argv[1]
    e0, n0, e1, n1 = [int(v) for v in sys.argv[2:6]]
    os.makedirs(cache, exist_ok=True)
    tr = Transformer.from_crs(2056, 4326, always_xy=True)
    want = {(e, n) for e in range(e0, e1) for n in range(n0, n1)}
    found = {}
    # the STAC search is by WGS84 box; ask in strips so that no answer gets too long
    for n in range(n0, n1, 4):
        lo = tr.transform(2e6 + e0 * 1000 + 50, 1e6 + n * 1000 + 50)
        hi = tr.transform(2e6 + e1 * 1000 - 50, 1e6 + min(n + 4, n1) * 1000 - 50)
        url = f'{STAC}?bbox={lo[0]:.5f},{lo[1]:.5f},{hi[0]:.5f},{hi[1]:.5f}&limit=100'
        while url:
            d = json.loads(get(url))
            for f in d['features']:
                # id: swissalti3d_2019_2635-1159
                _, year, key = f['id'].split('_')
                e, nn = [int(v) for v in key.split('-')]
                k = (e - 2000, nn - 1000)
                if k not in want:
                    continue
                href = next((a['href'] for a in f['assets'].values() if a['href'].endswith('_2_2056_5728.tif')), None)
                if href and (k not in found or found[k][0] < year):
                    found[k] = (year, href)
            url = next((l['href'] for l in d.get('links', []) if l.get('rel') == 'next'), None)
    print('tiles wanted', len(want), 'found', len(found), 'missing', sorted(want - set(found))[:10])

    def dl(item):
        k, (year, href) = item
        p = os.path.join(cache, f'alti_{k[0]}_{k[1]}.tif')
        if not os.path.exists(p) or os.path.getsize(p) < 1000:
            b = get(href)
            with open(p + '.part', 'wb') as f:
                f.write(b)
            os.replace(p + '.part', p)
        return os.path.getsize(p)

    with cf.ThreadPoolExecutor(6) as ex:
        total = sum(ex.map(dl, found.items()))
    print('done', len(found), 'tiles', round(total / 1e6, 1), 'MB')


main()
