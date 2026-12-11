"""Shared helpers for the bake scripts: the Web-Mercator tile frame of the game world and cached downloads."""
import os, math, time, urllib.request
import numpy as np

R_EARTH = 6378137.0
WORLD = 2 * math.pi * R_EARTH
UA = {'User-Agent': 'Mozilla/5.0 (compatible; terrain-tool)'}

# the maps: LV95 box of the high-resolution core (km), origin of the game world (x = east, z = south, ground metres),
# and named places (LV95) that end up in meta.json. Choose one with the environment variable MAP.
MAPS = {
    'jungfrau': {
        'core': (2628, 1150, 2648, 1167), 'origin': (46.5935, 7.9090),          # Lauterbrunnen
        'spots': [('jungfrau', 2640260, 1154440), ('eiger', 2643130, 1158650), ('lz_tal', 2636250, 1158900), ('lauterbrunnen', 2635950, 1160300),
                  ('wengen', 2637250, 1161600), ('muerren', 2634700, 1156500), ('grindelwald', 2645700, 1163700), ('eigergipfel', 2643440, 1158640),
                  ('moench', 2642830, 1156510), ('jungfraugipfel', 2640190, 1154070)],
    },
    'engadin': {
        'core': (2787, 1155, 2799, 1171), 'origin': (46.6025, 9.9597),          # Zuoz
        'spots': [('mezzaun', 2793611, 1160836), ('zuoz', 2793270, 1164217), ('s-chanf', 2795318, 1165366), ('lapunt', 2790900, 1161600), ('madulain', 2791500, 1162600)],
        # Zuoz as it is built: the solids of swissBUILDINGS3D 2.0 (its tiles) inside this box (world metres: west, north, east, south)
        'models': {'tiles': ('2023-11_1237-24', '2023-11_1237-42'), 'box': (-900, -900, 1100, 1000)},
    },
    'walensee': {
        'core': (2735, 1217, 2747, 1229), 'origin': (47.1239, 9.3136),          # Walenstadt
        # Sputnik: the exit on the rim of the Hinterrugg; the Crack: the gorge of the Schattenbach through the wall below (its bed, from the
        # step at the top to where it opens); Sennhof: the BASE jumpers' field; lz_see: the landing circle on the meadow by the lake
        'spots': [('hinterrugg', 2741518, 1224192), ('chaeserrugg', 2742090, 1224380), ('sputnik', 2741443, 1224166),
                  ('sennhof', 2742062, 1221722), ('lz_see', 2741381, 1220744), ('walenstadt', 2742260, 1220900), ('amsee', 2741435, 1221337)],
    },
    'dixence': {
        'core': (2595, 1095, 2603, 1110), 'origin': (46.0806, 7.4039),          # the Grande Dixence dam
        # the crest of the dam from the end of its western wing to the east abutment; Le Chargeur at its foot
        'spots': [('dam0', 2596883, 1103202), ('dam1', 2596961, 1103256), ('dam2', 2597066, 1103258.5), ('dam3', 2597441, 1103203.5), ('dam4', 2597573, 1103200.5),
                  ('chargeur', 2597450, 1103650), ('pralong', 2596700, 1106700)],
        # the Lac des Dix as in spring, before the melt has filled it: 42 m below the crest (the elevation model has it full)
        'reservoir': {'at': (2597006, 1100571), 'dam': ('dam0', 'dam1', 'dam2', 'dam3', 'dam4'), 'drop': 42, 'slope': 0.7},
    },
    'matterhorn': {
        'core': (2614, 1085, 2630, 1100), 'origin': (46.0207, 7.7476),          # Zermatt
        # south of the Matterhorn the core reaches into Italy, where swissALTI3D has no tiles: the bake fills it from the
        # terrain tiles of AWS (coarser), see fill_gaps in bake.py
        'spots': [('matterhorn', 2617049, 1091673), ('kleinmatterhorn', 2622535, 1087467), ('trockenersteg', 2621915, 1091147), ('schwarzsee', 2620942, 1093431),
                  ('furi', 2622737, 1094502), ('gornergrat', 2626920, 1092470)],
        'models': {'tiles': ('2024-05_1348-11', '2024-05_1348-12'), 'box': (-900, -1200, 1100, 1300)},
        # cable cars (all of swissTLM3D in the map) and the Gornergrat railway: from its station in Zermatt to the top
        'lifts': {'rail': {'name': 'Gornergratbahn', 'rack': '2', 'from': (2624420, 1096230), 'to': (2626930, 1092460)}},
    },
    'landwasser': {
        'core': (2766, 1166, 2778, 1178), 'origin': (46.68086, 9.67598),          # the Landwasser viaduct
        # the viaduct (its ends: on the abutment by Schmitten, at the portal of the Landwasser tunnel in the cliff), the villages
        'spots': [('viadukt', 2771154, 1172400), ('via0', 2771090, 1172411), ('via1', 2771205, 1172368), ('filisur', 2771945, 1171548),
                  ('schmitten', 2770908, 1173031), ('wiesen', 2773744, 1175003), ('muchetta', 2775467, 1176499)],
        # the Albula line from Filisur station westwards over the viaduct to the edge of the map (bake_rail.py). The viaduct:
        # the three corners of its pieces in swissTLM3D (on the abutment, on the curve, at the portal), the south portal of the
        # Landwasser tunnel; how far the curve is kept into the tunnel and on towards Schmitten, where its ends stand (metres
        # from the corners: the abutment's face west of the first, the cliff at the last)
        'rail': {'from': (2771700, 1171800), 'to': (2767150, 1170700), 'via': [(2771154, 1172410)],
                 'viaduct': {'pts': [(2771090.0, 1172411.0), (2771154.0, 1172410.0), (2771205.0, 1172368.0)], 'south': (2771147, 1172174),
                             'into': 40, 'before': 12, 'abut': 3, 'cliff': 1, 'abut_ground': 6}},
    },
    'saentis': {
        'core': (2740, 1229, 2756, 1243), 'origin': (47.28334, 9.41427),          # the Äscher under the Ebenalp cliff
        # the summit of the Säntis (its restaurant, the top station of the cable car), the guesthouse Äscher and the Wildkirchli
        # caves in the wall below the Ebenalp, the cable cars' stations, Seealpsee, the summits of the three chains (swissNAMES3D)
        'spots': [('saentis', 2744171, 1234917), ('saentis_rest', 2744114, 1234896), ('saentis_bahn', 2744085, 1234902), ('schwaegalp', 2742224, 1235648),
                  ('aescher', 2749451, 1238820), ('wildkirchli', 2749509, 1238931), ('ebenalp', 2749251, 1238963), ('ebenalp_gh', 2749257, 1238804),
                  ('wasserauen', 2750531, 1239088), ('wasserauen_bahn', 2750517, 1239214), ('seealpsee', 2748471, 1237114), ('seealp_rest', 2748508, 1237269),
                  ('schaefler', 2747660, 1237962), ('altenalptuerm', 2746829, 1237374), ('altmann', 2746340, 1233872), ('rotsteinpass', 2745862, 1234221),
                  ('meglisalp', 2747348, 1235699), ('marwees', 2748733, 1236351), ('hundstein', 2748610, 1235365), ('kreuzberge', 2749530, 1233830),
                  ('hoherkasten', 2754802, 1238996), ('bollenwees', 2750320, 1235476), ('saemtisersee', 2752787, 1237531), ('weissbad', 2751003, 1241883)],
        # the solids of swissBUILDINGS3D 2.0 from the summit of the Säntis to Wasserauen: the summit station, the Äscher, the inns
        'models': {'tiles': ('2021-05_1115-12', '2021-05_1115-14', '2021-05_1115-31'), 'box': (-5700, -700, 1500, 3950)},
        # the cable cars (Säntis, Ebenalp, Hoher Kasten, Alp Sigel): all of swissTLM3D in the map
        'lifts': {},
        # the Äscher stands under the overhang of the Ebenalp wall: the terrain model fills that hollow with rock, so the
        # ground under its outline (world metres, from the solids of models.bin, 2 m around) is cut down to its terrace
        'carve': [([(14.3, -15.2), (17.1, -8.4), (-14.8, 19.8), (-20.6, 13.4), (-12.6, -0.6), (-1.0, -8.6), (3.0, -10.6)], 1469.0)],
    },
    'zuerich': {
        'core': (2675, 1239, 2691, 1255), 'origin': (47.37020, 8.54405),          # the Grossmünster
        # the churches and towers of the old town, the station, the high-rises of Zürich-West, the Uetliberg, the lake front
        # (the landing fields: the Blatterwiese at the Zürichhorn and the Sechseläutenplatz in front of the opera house)
        'spots': [('grossmuenster', 2683492, 1247183), ('fraumuenster', 2683271, 1247130), ('stpeter', 2683245, 1247302), ('hb', 2683188, 1248049),
                  ('primetower', 2681442, 1248931), ('utokulm', 2679541, 1244806), ('zuerichhorn', 2684117, 1245446), ('sechselaeuten', 2683654, 1246682),
                  ('swissmill', 2682504, 1248949), ('eth', 2683756, 1247871), ('lindenhof', 2683259, 1247489), ('opernhaus', 2683702, 1246610),
                  ('bellevue', 2683568, 1246840), ('letzigrund', 2680447, 1248540), ('hallenstadion', 2683981, 1251815), ('zoo', 2685760, 1248850),
                  ('landiwiese', 2683021, 1245487)],
        # every building of the city (sheet 1091 of the survey: from Höngg to Witikon, from Affoltern to Wollishofen), light (bake_city.py)
        'city': {'tiles': ['1091-41', '1091-23', '1091-42', '1091-24', '1091-32', '1091-14', '1091-43', '1091-21', '1091-44', '1091-34', '1091-22', '1091-12']},
    },
}
MAP = os.environ.get('MAP', 'jungfrau')
CORE = MAPS[MAP]['core']
SPOTS = MAPS[MAP]['spots']
RESERVOIR = MAPS[MAP].get('reservoir')
MODELS = MAPS[MAP].get('models')
CARVE = MAPS[MAP].get('carve', [])
LAT0, LON0 = MAPS[MAP]['origin']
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
