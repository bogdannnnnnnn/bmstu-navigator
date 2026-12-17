#!/usr/bin/env python3
"""VIVA interiors builder: converts hand-authored sheet data (1220-px authoring frame)
into /interiors/{id}.json in pixels of the matching atlas webp.

Contract of /interiors/{id}.json:
  {id, w, h, slabs:[poly...], walls:[poly...],
   rooms:[{name, center:[x,y], polygon:poly}...],
   doors:[[x1,y1,x2,y2]...], windows:[[x1,y1,x2,y2]...],
   stairs:[{polygon:[[x,y]x4], steps:int}...], unit: number}

Source: navigator/tools/interiors/sheets/{id}.json (authoring frame: width 1220,
same aspect as atlas webp; y down; coordinates taken from calibrated fragments/grids):
{
  "id": 78, "unit1220": 28.3,          # approx metres->px in 1220 frame -> output unit = unit1220 * (w/1220)
  "rooms":  [{"name": "440.1", "polygon": [[x,y],...]}, ...],   # fill areas up to wall faces
  "free":   [[[x,y],...], ...],        # corridors, halls, vestibules, tambours (free floor, not in rooms)
  "stairs": [{"polygon": [[x0,y0],[x1,y1],[x2,y2],[x3,y3]], "steps": 18}, ...],
                                         # p0->p1 along step edge, steps climb toward edge p2-p3
  "doors":  [[x1,y1,x2,y2], ...],      # jamb-to-jamb threshold segments (cut out of walls)
  "windows":[[x1,y1,x2,y2], ...],      # jamb-to-jamb sill segments in outer walls (cut out of walls)
  "door_depth_m": 0.65, "window_depth_m": 0.65,
  "eps": 0.9                           # polygon simplification epsilon, atlas px
}

Walls are derived as slab minus (rooms + free + stairs) minus door/window cut rectangles;
holes are bridged so every wall polygon is a simple filled polygon without holes.

Usage: python build_interiors.py 78 [103 121] [--no-preview]
"""
import argparse
import json
import math
import os
import sys

import cv2
import numpy as np
from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, '..', '..', '..'))
SHEETS = os.path.join(HERE, 'sheets')
ATLAS = os.path.join(ROOT, 'navigator', 'public', 'atlas')
OUT = os.path.join(ROOT, 'navigator', 'public', 'interiors')
STUDIO = os.path.join(ROOT, '.studio', 'atlas', 'interiors')
AUTHOR_W = 1220.0


def poly_area(pts):
    pts = np.asarray(pts, dtype=np.float64)
    x = pts[:, 0]; y = pts[:, 1]
    return 0.5 * float(np.dot(x, np.roll(y, -1)) - np.dot(y, np.roll(x, -1)))


def clean_poly(pts, nd=1):
    pts = np.asarray(pts, dtype=np.float64)
    if len(pts) == 0:
        return pts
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


def bridge_hole(outer, hole):
    """Splice a hole ring into outer ring with a zero-width bridge (simple polygon, no holes)."""
    outer = [tuple(map(float, p)) for p in outer]
    hole = [tuple(map(float, p)) for p in hole]
    hi = max(range(len(hole)), key=lambda i: (hole[i][0], hole[i][1]))
    hx, hy = hole[hi]
    best = None
    n = len(outer)
    for k in range(n):
        ax, ay = outer[k]; bx, by = outer[(k + 1) % n]
        if (ay > hy) != (by > hy):
            t = (hy - ay) / (by - ay)
            xi = ax + t * (bx - ax)
            if xi >= hx - 1e-9:
                if best is None or xi < best[0]:
                    best = (xi, k)
    if best is None:
        # fallback: nearest outer vertex (leftward ray)
        k = min(range(n), key=lambda i: (outer[i][0] - hx) ** 2 + (outer[i][1] - hy) ** 2)
        ix, iy = outer[k]
        # insert bridge at vertex k
        hole_seq = hole[hi:] + hole[:hi + 1]
        return np.array(outer[:k + 1] + hole_seq + [(ix, iy)] + outer[k + 1:], dtype=np.float64)
    xi, k = best
    pt = (xi, hy)
    hole_seq = hole[hi:] + hole[:hi + 1]  # starts and ends at hole[hi]
    new = outer[:k + 1] + [pt] + hole_seq + [pt] + outer[k + 1:]
    return np.array(new, dtype=np.float64)


def simplify_ring(pts, eps, min_pts=3):
    arr = np.asarray(pts, dtype=np.float32).reshape(-1, 1, 2)
    ap = cv2.approxPolyDP(arr, eps, True).reshape(-1, 2).astype(np.float64)
    return ap if len(ap) >= min_pts else np.asarray(pts, dtype=np.float64)


def transform_poly(poly, s):
    return [[round(float(x) * s, 1), round(float(y) * s, 1)] for x, y in poly]


def build_level(lid, verbose=True):
    src = json.load(open(os.path.join(SHEETS, f'{lid}.json'), encoding='utf-8'))
    atlas = json.load(open(os.path.join(ATLAS, f'{lid}.json'), encoding='utf-8'))
    w, h = atlas['w'], atlas['h']
    s = w / AUTHOR_W
    unit_out = round(float(src.get('unit1220', 13.4)) * s, 1)
    SS = 2
    W2, H2 = w * SS, h * SS

    def fill(poly, val, canvas, k):
        pts = np.round(np.asarray(poly, dtype=np.float64) * k).astype(np.int32).reshape(-1, 1, 2)
        cv2.fillPoly(canvas, [pts], val, lineType=cv2.LINE_8)

    slab_mask = np.zeros((H2, W2), np.uint8)
    for sl in atlas['slabs']:
        fill(sl, 255, slab_mask, SS)          # atlas slabs are already in atlas pixels
    # optional manual correction of the atlas slab outline (e.g. trim a courtyard bridge):
    # list of polygons in the 1220 authoring frame to subtract from the slab
    for tp in src.get('slab_trim', []):
        tmask = np.zeros((H2, W2), np.uint8)
        fill(tp, 255, tmask, s * SS)
        slab_mask[tmask > 0] = 0
    cells = np.zeros((H2, W2), np.uint8)
    for r in src['rooms']:
        fill(r['polygon'], 255, cells, s * SS)
    for f in src.get('free', []):
        fill(f, 255, cells, s * SS)
    for st in src.get('stairs', []):
        fill(st['polygon'], 255, cells, s * SS)
    cells = np.minimum(cells, slab_mask)

    carve = np.zeros((H2, W2), np.uint8)
    depth_door = float(src.get('door_depth_m', 0.65)) * unit_out * SS
    depth_win = float(src.get('window_depth_m', 0.65)) * unit_out * SS

    def carve_segments(segs, halfdepth):
        for seg in segs:
            x1, y1, x2, y2 = [float(v) * s * SS for v in seg]
            dx, dy = x2 - x1, y2 - y1
            L = math.hypot(dx, dy)
            if L < 1e-6:
                continue
            nx, ny = -dy / L * halfdepth, dx / L * halfdepth
            # slight extension along the segment (0.06 m) ensures clean jamb cut despite rasterisation
            ex, ey = dx / L * 0.08 * unit_out * SS, dy / L * 0.08 * unit_out * SS
            quad = [[x1 - ex + nx, y1 - ey + ny], [x2 + ex + nx, y2 + ey + ny],
                    [x2 + ex - nx, y2 + ey - ny], [x1 - ex - nx, y1 - ey - ny]]
            pts = np.round(np.asarray(quad)).astype(np.int32).reshape(-1, 1, 2)
            cv2.fillPoly(carve, [pts], 255, lineType=cv2.LINE_8)

    carve_segments(src.get('doors', []), depth_door)
    carve_segments(src.get('windows', []), depth_win)

    walls_mask = slab_mask & (~cells) & (~carve)
    # remove 1-px raster specks
    walls_mask = cv2.morphologyEx(walls_mask, cv2.MORPH_OPEN, np.ones((2, 2), np.uint8)) if False else walls_mask

    # ---- make wall topology hole-free: carve a narrow channel from every enclosed free region
    # to any already exterior-connected free region; re-check physical connectivity after each cut.
    walls_mask = (walls_mask > 0).astype(np.uint8) * 255
    guard = 0
    while True:
        guard += 1
        if guard > 400:
            break
        nfree, lab_free = cv2.connectedComponents((walls_mask == 0).astype(np.uint8), 4)
        border_lbls = set(np.unique(np.r_[lab_free[0, :], lab_free[-1, :], lab_free[:, 0], lab_free[:, -1]]).tolist())
        border_lbls.discard(0)
        enclosed = [r for r in range(1, nfree) if r not in border_lbls]
        if not enclosed:
            break
        # process the smallest enclosed region first
        sizes = np.bincount(lab_free.ravel(), minlength=nfree)
        rid = min(enclosed, key=lambda r: sizes[r])
        ys, xs = np.nonzero(lab_free == rid)
        i = int(np.argmax(xs))
        yy, xx = int(ys[i]), int(xs[i])
        # walk right, carving a 15-px (2x) channel until we touch any free pixel
        while xx + 1 < W2:
            xx += 1
            if walls_mask[yy, xx] > 0:
                walls_mask[max(0, yy - 7):min(H2, yy + 8), xx] = 0
            else:
                break

    # ---- vectorize walls (hole-free simple contours)
    def raster_clean(outer_raw, eps0):
        """Fallback: rasterise raw contour, open 1 px pinches, re-extract outer contour."""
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

    cnts, hier = cv2.findContours(walls_mask, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_NONE)
    eps2 = float(src.get('eps', 0.9)) * SS
    walls = []
    dropped = 0
    for c in cnts:
        outer_raw = c.reshape(-1, 2).astype(np.float64) / SS
        poly = None
        for mult in (1.0, 1.5, 2.2, 3.2):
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
    # sort walls deterministically (largest first)
    walls.sort(key=lambda p: -abs(poly_area(p)))

    # ---- rooms
    rooms_out = []
    hh, ww = h, w
    for r in src['rooms']:
        poly = clean_poly(np.array(transform_poly(r['polygon'], s), dtype=np.float64), 1)
        # center = pole of inaccessibility (deepest interior point) on raster mask
        pad = 2
        x0 = max(0, int(math.floor(min(p[0] for p in poly)))) - pad
        y0 = max(0, int(math.floor(min(p[1] for p in poly)))) - pad
        x1 = min(ww, int(math.ceil(max(p[0] for p in poly))) + 1 + pad)
        y1 = min(hh, int(math.ceil(max(p[1] for p in poly))) + 1 + pad)
        sub = np.zeros((max(1, y1 - y0), max(1, x1 - x0)), np.uint8)
        pts = np.round((poly - [x0, y0]) * 16).astype(np.int32).reshape(-1, 1, 2)
        cv2.fillPoly(sub, [pts], 255, shift=4)
        cgiven = r.get('center_1220') or r.get('center_author')
        c_ok = False
        if cgiven is not None:
            cx, cy = float(cgiven[0]) * s, float(cgiven[1]) * s
            # point must lie strictly inside the room polygon (ray casting)
            inside = False
            n = len(poly)
            j = n - 1
            for i in range(n):
                xi, yi = poly[i]; xj, yj = poly[j]
                if ((yi > cy) != (yj > cy)) and (cx < (xj - xi) * (cy - yi) / (yj - yi + 1e-30) + xi):
                    inside = not inside
                j = i
            if inside:
                center = [round(cx, 1), round(cy, 1)]
                c_ok = True
        if not c_ok:
            if sub.any():
                dt = cv2.distanceTransform(sub, cv2.DIST_L2, 5)
                iy, ix = np.unravel_index(int(np.argmax(dt)), dt.shape)
                center = [round(float(x0 + ix + 0.5), 1), round(float(y0 + iy + 0.5), 1)]
            else:
                center = [round(float(np.mean(poly[:, 0])), 1), round(float(np.mean(poly[:, 1])), 1)]
        rooms_out.append({'name': r['name'], 'center': center, 'polygon': transform_poly(poly, 1.0)})

    def seg_out(segs):
        out = []
        for x1, y1, x2, y2 in segs:
            out.append([round(float(x1) * s, 1), round(float(y1) * s, 1), round(float(x2) * s, 1), round(float(y2) * s, 1)])
        return out

    stairs_out = []
    for st in src.get('stairs', []):
        if len(st['polygon']) != 4:
            raise ValueError(f'level {lid}: stair polygon must have 4 points, got {len(st["polygon"])}')
        stairs_out.append({'polygon': transform_poly(st['polygon'], s), 'steps': int(st['steps'])})

    if src.get('slab_trim'):
        # re-extract the trimmed slab outline as simple polygons (atlas px)
        scnts, _ = cv2.findContours(slab_mask, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_NONE)
        slabs_out = []
        for c in scnts:
            if cv2.contourArea(c) < 50 * SS * SS:
                continue
            ring = c.reshape(-1, 2).astype(np.float64) / SS
            ring = simplify_ring(ring, 0.8, 3)
            ring = clean_poly(ring, 1)
            if len(ring) >= 3 and abs(poly_area(ring)) > 50.0:
                if not is_simple([tuple(q) for q in ring]):
                    ring = clean_poly(simplify_ring(c.reshape(-1, 2).astype(np.float64) / SS, 1.6, 3), 1)
                if is_simple([tuple(q) for q in ring]):
                    if poly_area(ring) < 0:
                        ring = ring[::-1]
                    slabs_out.append([[round(float(x), 1), round(float(y), 1)] for x, y in ring])
        slabs_out.sort(key=lambda pp: -abs(poly_area(np.asarray(pp))))
    else:
        slabs_out = atlas['slabs']

    doc = {
        'id': int(lid), 'w': w, 'h': h,
        'slabs': slabs_out,
        'walls': [[[round(float(x), 1), round(float(y), 1)] for x, y in p] for p in walls],
        'rooms': rooms_out,
        'doors': seg_out(src.get('doors', [])),
        'windows': seg_out(src.get('windows', [])),
        'stairs': stairs_out,
        'unit': unit_out,
    }
    os.makedirs(OUT, exist_ok=True)
    with open(os.path.join(OUT, f'{lid}.json'), 'w', encoding='utf-8') as f:
        json.dump(doc, f, ensure_ascii=False, separators=(',', ':'))
    if verbose:
        print(f'level {lid}: {w}x{h} walls={len(doc["walls"])} rooms={len(doc["rooms"])} '
              f'doors={len(doc["doors"])} windows={len(doc["windows"])} stairs={len(doc["stairs"])} unit={unit_out}')
    return doc


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('ids', nargs='*', type=int)
    ap.add_argument('--no-preview', action='store_true')
    args = ap.parse_args()
    ids = args.ids or sorted(int(f[:-5]) for f in os.listdir(SHEETS) if f.endswith('.json'))
    for lid in ids:
        build_level(lid)
        if not args.no_preview:
            try:
                import render_interiors as RI
                RI.render_level(lid)
            except Exception as e:
                print('preview skipped:', e)


if __name__ == '__main__':
    main()
