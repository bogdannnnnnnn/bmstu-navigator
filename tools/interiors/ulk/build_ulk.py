#!/usr/bin/env python3
"""ULK builder: author_{id}.json (native webp px) -> navigator/public/interiors/{id}.json.

Walls are derived as slab minus (rooms + free + stairs) minus door/window cut
rectangles; hole-free simple wall polygons are vectorised at 2x supersampling.
Slabs come explicitly from the author file (two simple pieces with the '2-й свет'
voids cut out), never from the raw atlas contour.

Usage: python build_ulk.py [97 99]
"""
import json
import math
import os
import sys

import cv2
import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, '..', '..', '..', '..'))
OUT = os.path.join(ROOT, 'navigator', 'public', 'interiors')


def poly_area(pts):
    pts = np.asarray(pts, dtype=np.float64)
    x = pts[:, 0]; y = pts[:, 1]
    return 0.5 * float(np.dot(x, np.roll(y, -1)) - np.dot(y, np.roll(x, -1)))


def clean_poly(pts, nd=1):
    pts = np.asarray(pts, dtype=np.float64)
    out = [pts[0]]
    for p in pts[1:]:
        if abs(p[0] - out[-1][0]) > 1e-9 or abs(p[1] - out[-1][1]) > 1e-9:
            out.append(p)
    if len(out) > 1 and abs(out[0][0] - out[-1][0]) < 1e-9 and abs(out[0][1] - out[-1][1]) < 1e-9:
        out.pop()
    return np.round(np.array(out, dtype=np.float64), nd)


def _orient(a, b, c):
    return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])


def _onseg(a, b, c, eps=1e-9):
    return (min(a[0], b[0]) - eps <= c[0] <= max(a[0], b[0]) + eps and
            min(a[1], b[1]) - eps <= c[1] <= max(a[1], b[1]) + eps)


def seg_intersect(a, b, c, d, eps=1e-9):
    o1 = _orient(a, b, c); o2 = _orient(a, b, d)
    o3 = _orient(c, d, a); o4 = _orient(c, d, b)
    if ((o1 > eps and o2 < -eps) or (o1 < -eps and o2 > eps)) and ((o3 > eps and o4 < -eps) or (o3 < -eps and o4 > eps)):
        return True
    if abs(o1) <= eps and _onseg(a, b, c): return True
    if abs(o2) <= eps and _onseg(a, b, d): return True
    if abs(o3) <= eps and _onseg(c, d, a): return True
    if abs(o4) <= eps and _onseg(c, d, b): return True
    return False


def is_simple(poly):
    n = len(poly)
    if n < 3 or abs(poly_area(poly)) < 1e-6:
        return False
    for i in range(n):
        if tuple(poly[i]) == tuple(poly[(i + 1) % n]):
            return False
    for i in range(n):
        a = poly[i]; b = poly[(i + 1) % n]
        for j in range(i + 1, n):
            if j == i or (j + 1) % n == i or (i + 1) % n == j:
                continue
            if seg_intersect(a, b, poly[j], poly[(j + 1) % n]):
                return False
    return True


def simplify_ring(pts, eps, min_pts=3):
    arr = np.asarray(pts, dtype=np.float32).reshape(-1, 1, 2)
    ap = cv2.approxPolyDP(arr, eps, True).reshape(-1, 2).astype(np.float64)
    return ap if len(ap) >= min_pts else np.asarray(pts, dtype=np.float64)


def build_level(lid, verbose=True):
    src = json.load(open(os.path.join(HERE, f'author_{lid}.json'), encoding='utf-8'))
    w, h = src['w'], src['h']
    unit = float(src.get('unit', 20.8))
    SS = 2
    W2, H2 = w * SS, h * SS

    def fill(poly, val, canvas):
        pts = np.round(np.asarray(poly, dtype=np.float64) * SS * 16).astype(np.int32).reshape(-1, 1, 2)
        cv2.fillPoly(canvas, [pts], val, shift=4)

    slab_mask = np.zeros((H2, W2), np.uint8)
    for sl in src['slabs']:
        fill(sl, 255, slab_mask)

    cells = np.zeros((H2, W2), np.uint8)
    for r in src['rooms']:
        fill(r['polygon'], 255, cells)
    for f in src.get('free', []):
        fill(f, 255, cells)
    for st in src.get('stairs', []):
        fill(st['polygon'], 255, cells)
    cells = np.minimum(cells, slab_mask)

    carve = np.zeros((H2, W2), np.uint8)

    def carve_segments(segs, depth_m):
        half = depth_m * unit * SS
        for x1, y1, x2, y2 in segs:
            x1, y1, x2, y2 = [float(v) * SS for v in (x1, y1, x2, y2)]
            dx, dy = x2 - x1, y2 - y1
            L = math.hypot(dx, dy)
            if L < 1e-6:
                continue
            nx, ny = -dy / L * half, dx / L * half
            ex, ey = dx / L * 0.06 * unit * SS, dy / L * 0.06 * unit * SS
            quad = [[x1 - ex + nx, y1 - ey + ny], [x2 + ex + nx, y2 + ey + ny],
                    [x2 + ex - nx, y2 + ey - ny], [x1 - ex - nx, y1 - ey - ny]]
            pts = np.round(np.asarray(quad)).astype(np.int32).reshape(-1, 1, 2)
            cv2.fillPoly(carve, [pts], 255, lineType=cv2.LINE_8)

    carve_segments(src.get('doors', []), float(src.get('door_depth_m', 0.9)))
    carve_segments(src.get('windows', []), float(src.get('window_depth_m', 0.9)))

    walls_mask = slab_mask & (~cells) & (~carve)
    walls_mask = (walls_mask > 0).astype(np.uint8) * 255

    # ---- slit enclosed free regions open (same approach as the GUK builder)
    nfree, lab_free = cv2.connectedComponents((walls_mask == 0).astype(np.uint8), 4)
    border_lbls = set(np.unique(np.r_[lab_free[0, :], lab_free[-1, :], lab_free[:, 0], lab_free[:, -1]]).tolist())
    border_lbls.discard(0)
    parent = list(range(nfree))

    def find(a):
        while parent[a] != a:
            parent[a] = parent[parent[a]]
            a = parent[a]
        return a

    def union(a, b):
        ra, rb = find(a), find(b)
        if ra != rb:
            parent[rb] = ra

    for b in border_lbls:
        union(0, b)
    nz_y, nz_x = np.nonzero(lab_free > 0)
    order = np.argsort(nz_x, kind='stable')
    max_x_pix = {}
    for idx in order:
        r = int(lab_free[nz_y[idx], nz_x[idx]])
        max_x_pix[r] = (int(nz_y[idx]), int(nz_x[idx]))
    guard = 0
    while True:
        guard += 1
        if guard > 10000:
            break
        todo = [r for r in range(1, nfree) if find(r) != find(0)]
        if not todo:
            break
        rid = todo[0]
        y, x = max_x_pix[rid]
        yy, xx = y, x
        hit = None
        while xx + 1 < W2:
            xx += 1
            if walls_mask[yy, xx] > 0:
                walls_mask[max(0, yy - 1):min(H2, yy + 2), xx] = 0
                continue
            r2 = int(lab_free[yy, xx])
            if r2 == rid or r2 == 0:
                continue
            hit = r2
            break
        if hit is None:
            union(0, rid)
        else:
            union(rid, hit)

    # ---- vectorise walls
    def raster_clean(outer_raw, eps0):
        Hh, Ww = walls_mask.shape
        m = np.zeros((Hh, Ww), np.uint8)
        pts = np.round(np.asarray(outer_raw) * SS * 16).astype(np.int32).reshape(-1, 1, 2)
        cv2.fillPoly(m, [pts], 255, shift=4)
        m = cv2.morphologyEx(m, cv2.MORPH_OPEN, np.ones((3, 3), np.uint8))
        cc, _ = cv2.findContours(m, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_NONE)
        if not cc:
            return None
        c = max(cc, key=cv2.contourArea).reshape(-1, 2).astype(np.float64) / SS
        for mult in (1.0, 1.6, 2.5, 4.0):
            q = clean_poly(simplify_ring(c, eps0 * mult, 3), 1)
            if len(q) >= 3 and abs(poly_area(q)) > 10.0 and is_simple([tuple(p) for p in q]):
                return q
        return None

    cnts, _ = cv2.findContours(walls_mask, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_NONE)
    eps2 = float(src.get('eps', 0.8)) * SS
    walls = []
    dropped = 0
    for c in cnts:
        outer_raw = c.reshape(-1, 2).astype(np.float64) / SS
        poly = None
        for mult in (1.0, 1.5, 2.2, 3.2, 5.0):
            q = clean_poly(simplify_ring(outer_raw, eps2 * mult, 3), 1)
            if len(q) >= 3 and abs(poly_area(q)) > 10.0 and is_simple([tuple(p) for p in q]):
                poly = q
                break
        if poly is None:
            poly = raster_clean(outer_raw, eps2)
        if poly is not None and abs(poly_area(poly)) > 10.0:
            if poly_area(poly) < 0:
                poly = poly[::-1]
            walls.append(poly)
        else:
            dropped += 1
    if verbose and dropped:
        print(f'  note: {dropped} wall contour(s) skipped as non-simple')
    walls.sort(key=lambda p: -abs(poly_area(p)))

    # ---- rooms with centers (pole of inaccessibility)
    rooms_out = []
    for r in src['rooms']:
        poly = clean_poly(np.array(r['polygon'], dtype=np.float64), 1)
        pad = 2
        x0 = max(0, int(math.floor(min(p[0] for p in poly)))) - pad
        y0 = max(0, int(math.floor(min(p[1] for p in poly)))) - pad
        x1 = min(w, int(math.ceil(max(p[0] for p in poly))) + 1 + pad)
        y1 = min(h, int(math.ceil(max(p[1] for p in poly))) + 1 + pad)
        sub = np.zeros((max(1, y1 - y0), max(1, x1 - x0)), np.uint8)
        pts = np.round((poly - [x0, y0]) * 16).astype(np.int32).reshape(-1, 1, 2)
        cv2.fillPoly(sub, [pts], 255, shift=4)
        if sub.any():
            dt = cv2.distanceTransform(sub, cv2.DIST_L2, 5)
            iy, ix = np.unravel_index(int(np.argmax(dt)), dt.shape)
            center = [round(float(x0 + ix + 0.5), 1), round(float(y0 + iy + 0.5), 1)]
        else:
            center = [round(float(np.mean(poly[:, 0])), 1), round(float(np.mean(poly[:, 1])), 1)]
        rooms_out.append({'name': r['name'], 'center': center,
                          'polygon': [[round(float(x), 1), round(float(y), 1)] for x, y in poly]})

    def segs_out(segs):
        return [[round(float(v), 1) for v in s] for s in segs]

    stairs_out = []
    for st in src.get('stairs', []):
        if len(st['polygon']) != 4:
            raise ValueError(f'level {lid}: stair polygon must have 4 points')
        stairs_out.append({'polygon': [[round(float(x), 1), round(float(y), 1)] for x, y in st['polygon']],
                           'steps': int(st['steps'])})

    doc = {
        'id': int(lid), 'w': w, 'h': h,
        'slabs': [[[round(float(x), 1), round(float(y), 1)] for x, y in p] for p in src['slabs']],
        'walls': [[[round(float(x), 1), round(float(y), 1)] for x, y in p] for p in walls],
        'rooms': rooms_out,
        'doors': segs_out(src.get('doors', [])),
        'windows': segs_out(src.get('windows', [])),
        'stairs': stairs_out,
        'unit': unit,
    }
    os.makedirs(OUT, exist_ok=True)
    with open(os.path.join(OUT, f'{lid}.json'), 'w', encoding='utf-8') as f:
        json.dump(doc, f, ensure_ascii=False, separators=(',', ':'))
    if verbose:
        print(f'level {lid}: {w}x{h} slabs={len(doc["slabs"])} walls={len(doc["walls"])} rooms={len(doc["rooms"])} '
              f'doors={len(doc["doors"])} windows={len(doc["windows"])} stairs={len(doc["stairs"])} unit={unit}')
    return doc


def main():
    ids = [int(x) for x in sys.argv[1:]] or [97, 99]
    for lid in ids:
        build_level(lid)


if __name__ == '__main__':
    main()
