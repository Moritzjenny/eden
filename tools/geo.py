"""Shared helpers for the bake scripts: the Web-Mercator tile frame of the game world and cached downloads."""
import os, math, time, urllib.request
import numpy as np

R_EARTH = 6378137.0
WORLD = 2 * math.pi * R_EARTH
UA = {'User-Agent': 'Mozilla/5.0 (compatible; terrain-tool)'}

# the area: LV95 box of the high-resolution core (km), and the origin of the game world
CORE = (2628, 1150, 2648, 1167)
LAT0, LON0 = 46.5935, 7.9090          # Lauterbrunnen; world x = east, z = south, in ground metres
K = math.cos(math.radians(LAT0))      # ground metres per mercator metre


def merc(lon, lat):
    return (np.radians(lon) * R_EARTH, np.log(np.tan(np.pi / 4 + np.radians(lat) / 2)) * R_EARTH)


def unmerc(mx, my):
    return (np.degrees(mx / R_EARTH), np.degrees(2 * np.arctan(np.exp(my / R_EARTH)) - np.pi / 2))


MX0, MY0 = [float(v) for v in merc(LON0, LAT0)]


def tile_size(z):          # mercator metres
    return WORLD / (1 << z)


def tile_origin(z, tx, ty):  # mercator coordinates of the north-west corner
    s = tile_size(z)
    return (-WORLD / 2 + tx * s, WORLD / 2 - ty * s)


def tile_of(z, mx, my):
    s = tile_size(z)
    return (int((mx + WORLD / 2) // s), int((WORLD / 2 - my) // s))


def get(url, tries=4, timeout=90):
    for i in range(tries):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=timeout) as r:
                return r.read()
        except urllib.error.HTTPError as e:
            if e.code in (400, 404):
                return None
            if i == tries - 1:
                raise
        except Exception:
            if i == tries - 1:
                raise
        time.sleep(1.5 ** i)


def cached(cache, name, url):
    p = os.path.join(cache, name)
    if os.path.exists(p):
        return open(p, 'rb').read() if os.path.getsize(p) else None
    os.makedirs(os.path.dirname(p), exist_ok=True)
    b = get(url)
    with open(p + '.part', 'wb') as f:
        f.write(b or b'')
    os.replace(p + '.part', p)
    return b


def wmts_url(z, x, y, layer='ch.swisstopo.swissimage'):
    return f'https://wmts.geo.admin.ch/1.0.0/{layer}/default/current/3857/{z}/{x}/{y}.jpeg'
