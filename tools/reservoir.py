"""A reservoir drawn down. The elevation model has the lake full, level with the crest of its dam; the game wants the
water lower, so that there is a wall to climb over. Inside the lake the ground becomes a bed that falls away from the
old shore (the banks of the valley carried on under the water), down to the new level, which is the new lake. Towards
the dam nothing falls away: its wall stands upright in the water."""
import numpy as np
from scipy import ndimage as ndi


def draw_down(fine, rc, pxm, at, dam, drop, slope):
    """fine: heights of the fine grid, changed in place. rc(E, N): row and column of an LV95 point. at: a point on the
    lake; dam: its crest as a line of points; drop: metres the level falls; slope: of the bed below the old shore.
    Returns the old level, the new one, the old lake and the new one (masks of the grid)."""
    r0, c0 = (int(round(v)) for v in rc(*at))
    L = float(fine[r0, c0])
    lab, _ = ndi.label(np.abs(fine - L) < 0.2)
    lake = lab == lab[r0, c0]
    del lab
    pad = int(250 / pxm)
    sl = tuple(slice(max(0, s.start - pad), min(n, s.stop + pad)) for s, n in zip(ndi.find_objects(lake.astype(np.uint8))[0], fine.shape))
    lk, h = lake[sl], fine[sl]
    R, C = np.mgrid[sl[0], sl[1]].astype(np.float32)
    # the dam is no shore, and neither is what lies behind it: for every point the nearest piece of the crest,
    # how far it is and on which side
    P = np.array([rc(*p) for p in dam], np.float32)
    best = np.full(lk.shape, 1e9, np.float32); inner = np.zeros(lk.shape, bool); side = np.zeros(lk.shape, np.float32)
    for k in range(len(P) - 1):
        a, ab = P[k], P[k + 1] - P[k]
        t = ((R - a[0]) * ab[0] + (C - a[1]) * ab[1]) / float(ab @ ab)
        tc = np.clip(t, 0, 1)
        d = np.hypot(R - a[0] - tc * ab[0], C - a[1] - tc * ab[1])
        m = d < best
        best[m] = d[m]; side[m] = ((R - a[0]) * ab[1] - (C - a[1]) * ab[0])[m]
        inner[m] = (((t > 0) | (k > 0)) & ((t < 1) | (k < len(P) - 2)))[m]          # not beyond the two ends of the crest
    lake_side = np.sign(np.median(side[lk & inner & (best * pxm < 300)]))
    behind = inner & (best * pxm < 500) & ((np.sign(side) != lake_side) | (best * pxm < 22))
    dist = ndi.distance_transform_edt(lk | behind).astype(np.float32) * pxm
    # the banks are not all alike: steeper here, flatter there
    nz = ndi.gaussian_filter(np.random.default_rng(7).standard_normal(lk.shape).astype(np.float32), 110 / pxm)
    nz /= float(np.abs(nz).max())
    new = np.maximum(L - dist * slope * (1 + 0.3 * nz), L - drop)
    h[lk] = new[lk]
    water = np.zeros_like(lake); water[sl] = lk & (new <= L - drop + 1e-3)
    return L, L - drop, lake, water


def lower_far(far, fine, i0, j0, ap, old):
    """the far grid (16 fine samples per step, sample [j0, i0] at fine sample [ap, ap]) follows where the lake was"""
    rr, cc = np.nonzero(old)
    for j in range((rr.min() - ap) // 16 - 1, (rr.max() - ap) // 16 + 3):
        for i in range((cc.min() - ap) // 16 - 1, (cc.max() - ap) // 16 + 3):
            r, c = j * 16 + ap, i * 16 + ap
            if r < 8 or c < 8 or r + 9 > fine.shape[0] or c + 9 > fine.shape[1]:
                continue
            if old[r - 8:r + 9, c - 8:c + 9].any():
                far[j0 + j, i0 + i] = float(fine[r - 8:r + 9, c - 8:c + 9].mean())
