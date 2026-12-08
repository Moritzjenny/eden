"""swissBUILDINGS3D 2.0 (DXF, one polyface mesh per building): read the solids of a tile.

  read(path) -> list of (layer, vertices [n, 3] float64 (E, N, H in LV95 / LN02), faces [list of index tuples])
"""
import numpy as np


def read(path):
    with open(path, encoding='latin-1') as f:
        lines = [l.strip() for l in f]
    k = lines.index('ENTITIES')
    out = []; cur = None
    i = k + 1; n = len(lines) - 1
    ent = None; rec = {}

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
            out.append((cur[0].encode('latin-1').decode('utf-8', 'replace'), np.array(cur[1]), cur[2])); cur = None

    while i < n:
        c, v = lines[i], lines[i + 1]; i += 2
        if c == '0':
            flush(); ent = v; rec = {}
            if v == 'ENDSEC':
                break
        else:
            rec[c] = v
    return out
