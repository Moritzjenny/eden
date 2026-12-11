"""swissBUILDINGS3D 2.0 (DXF, one polyface mesh per building): read the solids of a tile.

  read(path) -> list of (layer, vertices [n, 3] float64 (E, N, H in LV95 / LN02), faces [list of index tuples])
  stream(path) -> the same, one solid at a time (a city tile is some 700 MB of text: it is not held in memory)
"""
import numpy as np


def stream(path):
    with open(path, encoding='latin-1') as f:
        for l in f:
            if l.strip() == 'ENTITIES':
                break
        cur = None; ent = None; rec = {}

        def flush():
            nonlocal cur
            if ent == 'POLYLINE':
                cur = [rec.get('8', ''), [], []]
            elif ent == 'VERTEX' and cur is not None:
                fl = int(rec.get('70', '0'))
                if fl & 128 and not fl & 64:
                    idx = [abs(int(rec[c])) for c in ('71', '72', '73', '74') if c in rec and int(rec[c]) != 0]
                    cur[2].append(tuple(v - 1 for v in idx))
                else:
                    cur[1].append((float(rec['10']), float(rec['20']), float(rec['30'])))
            elif ent == 'SEQEND' and cur is not None:
                s = (cur[0].encode('latin-1').decode('utf-8', 'replace'), np.array(cur[1]), cur[2]); cur = None
                return s
            return None

        it = iter(f)
        for c in it:
            c = c.strip(); v = next(it).strip()
            if c == '0':
                s = flush()
                if s is not None:
                    yield s
                ent = v; rec = {}
                if v == 'ENDSEC':
                    break
            else:
                rec[c] = v


def read(path):
    return list(stream(path))
