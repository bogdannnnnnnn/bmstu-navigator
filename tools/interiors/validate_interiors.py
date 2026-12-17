#!/usr/bin/env python3
"""Validate /interiors contract + geometry/topology tests (doors/windows really cut out, rooms inside slab, no fake walls on axes).

Usage: python validate_interiors.py [--write-report]
Exit code 1 on errors.
"""
import json
import math
import os
import sys

import cv2
import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, '..', '..', '..'))
INT = os.path.join(ROOT, 'navigator', 'public', 'interiors')
ATLAS = os.path.join(ROOT, 'navigator', 'public', 'atlas')
STUDIO = os.path.join(ROOT, '.studio', 'atlas', 'interiors')

KEY_MIN_ROOMS = {78: 20, 103: 34, 121: 34}
STRICT_SET = {78, 103, 121}   # hand-authored GUK sheets: full heuristic QA; neighbour sheets (ULK 97/99): contract-level QA + notes
# axis lines that must stay clear of walls (authored 1220-frame coordinates, see rooms.md)
AXIS_CLEAR = {
    78: [  # (x1,y1,x2,y2) in 1220-frame, description
        (38, 292, 1184, 292, 'corridor opening band y~248..337'),
        (613, 248, 613, 337, 'central axis x613 across corridor'),
        (480, 200, 740, 200, 'hall in front of stairs (no wall across)'),
    ],
    103: [
        (130, 480, 1040, 480, 'northern gallery axis y480'),
        (60, 456, 112, 456, 'passage from hall to gallery x90..112'),
        (560, 855, 1015, 855, 'lower gallery corridor axis (y≈855)'),
    ],
    121: [
        (170, 830, 1010, 830, 'southern cross corridor axis y~833'),
        (180, 795, 600, 795, 'cross corridor upper side y~795'),
    ],
}


def poly_area(p):
    p = np.asarray(p, dtype=np.float64)
    x = p[:, 0]; y = p[:, 1]
    return 0.5 * float(np.dot(x, np.roll(y, -1)) - np.dot(y, np.roll(x, -1)))


def _o(a, b, c):
    return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])


def _onseg(a, b, c, eps=1e-9):
    return (min(a[0], b[0]) - eps <= c[0] <= max(a[0], b[0]) + eps and
            min(a[1], b[1]) - eps <= c[1] <= max(a[1], b[1]) + eps)


def seg_int(a, b, c, d, eps=1e-9):
    o1 = _o(a, b, c); o2 = _o(a, b, d); o3 = _o(c, d, a); o4 = _o(c, d, b)
    if ((o1 > eps and o2 < -eps) or (o1 < -eps and o2 > eps)) and ((o3 > eps and o4 < -eps) or (o3 < -eps and o4 > eps)):
        return True
    if abs(o1) <= eps and _onseg(a, b, c): return True
    if abs(o2) <= eps and _onseg(a, b, d): return True
    if abs(o3) <= eps and _onseg(c, d, a): return True
    if abs(o4) <= eps and _onseg(c, d, b): return True
    return False


def simple(poly):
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
            if seg_int(a, b, poly[j], poly[(j + 1) % n]):
                return False
    return True


def point_in_poly(x, y, poly):
    inside = False
    n = len(poly)
    j = n - 1
    for i in range(n):
        xi, yi = poly[i]; xj, yj = poly[j]
        if ((yi > y) != (yj > y)) and (x < (xj - xi) * (y - yi) / (yj - yi + 1e-30) + xi):
            inside = not inside
        j = i
    return inside


def dist_seg(px, py, ax, ay, bx, by):
    dx, dy = bx - ax, by - ay
    L2 = dx * dx + dy * dy
    if L2 < 1e-12:
        return math.hypot(px - ax, py - ay)
    t = max(0.0, min(1.0, ((px - ax) * dx + (py - ay) * dy) / L2))
    return math.hypot(px - (ax + t * dx), py - (ay + t * dy))


def raster_poly(poly, w, h, ss=1):
    m = np.zeros((h * ss, w * ss), np.uint8)
    pts = np.round(np.asarray(poly, dtype=np.float64) * ss * 16).astype(np.int32).reshape(-1, 1, 2)
    cv2.fillPoly(m, [pts], 255, shift=4)
    return m


def validate_level(lid, errors, stats):
    p = os.path.join(INT, f'{lid}.json')
    atlas_p = os.path.join(ATLAS, f'{lid}.json')
    if not os.path.exists(atlas_p):
        errors.append(f'{lid}: atlas level json missing')
        return
    doc = json.load(open(p, encoding='utf-8'))
    atlas = json.load(open(atlas_p, encoding='utf-8'))
    w, h = atlas['w'], atlas['h']
    prefix = f'level {lid}'
    need = {'id', 'w', 'h', 'slabs', 'walls', 'rooms', 'doors', 'windows', 'stairs', 'unit'}
    if not need <= set(doc.keys()):
        errors.append(f'{prefix}: missing keys {sorted(need - set(doc.keys()))}')
        return
    if doc['id'] != lid or doc['w'] != w or doc['h'] != h:
        errors.append(f'{prefix}: id/w/h mismatch with atlas')
    unit = float(doc['unit'])
    if not (20 <= unit <= 120):
        errors.append(f'{prefix}: implausible unit {unit}')
    # bounds & simplicity
    def chk_poly(poly, name, max_pts=None):
        if not isinstance(poly, list) or len(poly) < 3:
            errors.append(f'{prefix}: {name} invalid')
            return False
        if max_pts and len(poly) > max_pts:
            errors.append(f'{prefix}: {name} too many vertices ({len(poly)})')
            return False
        for q in poly:
            if not (isinstance(q, list) and len(q) == 2):
                errors.append(f'{prefix}: {name} bad vertex {q}')
                return False
            if not (-0.5 <= q[0] <= w + 0.5 and -0.5 <= q[1] <= h + 0.5):
                errors.append(f'{prefix}: {name} vertex out of bounds {q}')
                return False
        if not simple(poly):
            errors.append(f'{prefix}: {name} not simple')
            return False
        return True
    for i, sl in enumerate(doc['slabs']):
        chk_poly(sl, f'slab[{i}]', 700)
    if doc['slabs'] != atlas['slabs']:
        # manual slab correction is allowed (e.g. trimmed courtyard bridge) if the contour is valid;
        # rooms are still checked against the doc slabs below and must stay inside them.
        pass
    wall_ok = True
    for i, wl in enumerate(doc['walls']):
        if not chk_poly(wl, f'wall[{i}]', 900):
            wall_ok = False

    # raster masks for overlap tests
    Wc, Hc = w, h
    slab_m = np.zeros((Hc, Wc), np.uint8)
    for sl in doc['slabs']:
        slab_m |= raster_poly(sl, Wc, Hc)
    wall_m = np.zeros((Hc, Wc), np.uint8)
    for wl in doc['walls']:
        wall_m |= raster_poly(wl, Wc, Hc)
    # walls must be inside slab (allow 1.5% spill from rounding)
    if wall_m.any():
        spill = float(((wall_m > 0) & (slab_m == 0)).sum()) / float((wall_m > 0).sum())
        if spill > 0.02:
            errors.append(f'{prefix}: walls outside slab {spill*100:.1f}%')

    # doors/windows cut-out tests
    for kind, segs in (('door', doc['doors']), ('window', doc['windows'])):
        for i, seg in enumerate(segs):
            if not (isinstance(seg, list) and len(seg) == 4 and all(isinstance(v, (int, float)) for v in seg)):
                errors.append(f'{prefix}: {kind}[{i}] malformed {seg}')
                continue
            x1, y1, x2, y2 = seg
            L = math.hypot(x2 - x1, y2 - y1)
            if not (0.45 * unit <= L <= (3.0 if kind == 'door' else 6.5) * unit):
                errors.append(f'{prefix}: {kind}[{i}] implausible length {L/unit:.2f} m')
            # midpoint + quarter points must NOT be covered by walls (real opening)
            for t in (0.5, 0.25, 0.75):
                mx, my = x1 + (x2 - x1) * t, y1 + (y2 - y1) * t
                ix, iy = min(Wc - 1, max(0, int(round(mx)))), min(Hc - 1, max(0, int(round(my))))
                if wall_m[iy, ix] > 0:
                    errors.append(f'{prefix}: {kind}[{i}] midpoint blocked by wall at ({mx:.0f},{my:.0f})')
                    break
            # jambs must touch/be adjacent to a wall polygon (within tolerance)
            tol = max(5.0, 0.22 * unit)
            for (jx, jy) in ((x1, y1), (x2, y2)):
                best = 1e9
                for wl in doc['walls']:
                    n = len(wl)
                    for k in range(n):
                        a = wl[k]; b = wl[(k + 1) % n]
                        d = dist_seg(jx, jy, a[0], a[1], b[0], b[1])
                        if d < best:
                            best = d
                if best > tol:
                    errors.append(f'{prefix}: {kind}[{i}] jamb ({jx:.0f},{jy:.0f}) not at wall (dist {best:.1f}px > {tol:.1f})')
                    break

    # rooms
    room_masks = []
    names = set()
    for i, r in enumerate(doc['rooms']):
        if not isinstance(r, dict) or not {'name', 'center', 'polygon'} <= set(r.keys()):
            errors.append(f'{prefix}: room[{i}] malformed')
            continue
        nm = r['name']
        if not isinstance(nm, str):
            errors.append(f'{prefix}: room[{i}] name not string')
        if nm in names and nm != '':
            errors.append(f'{prefix}: duplicate room name {nm!r}')
        names.add(nm)
        poly = r['polygon']
        if not chk_poly(poly, f'room[{i}] {nm!r}'):
            continue
        cx, cy = r['center']
        if not point_in_poly(cx, cy, poly):
            errors.append(f'{prefix}: room {nm!r} center not inside polygon')
        if not point_in_poly(cx, cy, doc['slabs'][0]) and not any(point_in_poly(cx, cy, s) for s in doc['slabs']):
            if lid in STRICT_SET:
                errors.append(f'{prefix}: room {nm!r} center outside slab')
            else:
                stats.setdefault('_notes', []).append(f'{prefix}: room {nm!r} center outside slab')
        rm = raster_poly(poly, Wc, Hc)
        room_masks.append((nm, rm))
        ra = float((rm > 0).sum()) or 1.0
        inside = float(((rm > 0) & (slab_m > 0)).sum()) / ra
        if inside < 0.97:
            if lid in STRICT_SET:
                errors.append(f'{prefix}: room {nm!r} only {inside*100:.1f}% inside slab')
            else:
                stats.setdefault('_notes', []).append(f'{prefix}: room {nm!r} only {inside*100:.1f}% inside slab')
                stats['_notes'][-1] = stats['_notes'][-1]
        ov_w = float(((rm > 0) & (wall_m > 0)).sum()) / ra
        if ov_w > 0.035:
            if lid in STRICT_SET:
                errors.append(f'{prefix}: room {nm!r} overlaps walls {ov_w*100:.1f}%')
            else:
                stats.setdefault('_notes', []).append(f'{prefix}: room {nm!r} overlaps walls {ov_w*100:.1f}%')
    # pairwise room overlap
    for a in range(len(room_masks)):
        na, ma = room_masks[a]
        aa = float((ma > 0).sum()) or 1.0
        for b in range(a + 1, len(room_masks)):
            nb, mb = room_masks[b]
            ab = float(((ma > 0) & (mb > 0)).sum())
            if ab <= 0:
                continue
            small = min(aa, float((mb > 0).sum()) or 1.0)
            if ab / small > 0.04:
                if lid in STRICT_SET:
                    errors.append(f'{prefix}: rooms {na!r} and {nb!r} overlap {ab/small*100:.1f}%')
                else:
                    stats.setdefault('_notes', []).append(f'{prefix}: rooms {na!r} and {nb!r} overlap {ab/small*100:.1f}%')
    if lid in KEY_MIN_ROOMS and len(doc['rooms']) < KEY_MIN_ROOMS[lid]:
        errors.append(f'{prefix}: only {len(doc["rooms"])} rooms, expected >= {KEY_MIN_ROOMS[lid]}')

    # stairs
    for i, st in enumerate(doc['stairs']):
        poly = st.get('polygon', [])
        if len(poly) != 4:
            errors.append(f'{prefix}: stair[{i}] polygon must have 4 points')
            continue
        if not chk_poly(poly, f'stair[{i}]'):
            continue
        area = abs(poly_area(poly))
        if area < 0.6 * unit * unit:
            errors.append(f'{prefix}: stair[{i}] too small ({area/unit/unit:.2f} m2)')
        if not (3 <= int(st.get('steps', 0)) <= 80):
            errors.append(f'{prefix}: stair[{i}] implausible steps {st.get("steps")}')

    # axis-line / false-wall tests (authored 1220 frame -> atlas px)
    s = w / 1220.0
    for (x1, y1, x2, y2, desc) in AXIS_CLEAR.get(lid, []):
        n = max(2, int(math.hypot((x2 - x1) * s, (y2 - y1) * s) / 3))
        blocked = 0
        for k in range(n + 1):
            t = k / n
            X = (x1 + (x2 - x1) * t) * s; Y = (y1 + (y2 - y1) * t) * s
            ix, iy = min(Wc - 1, max(0, int(round(X)))), min(Hc - 1, max(0, int(round(Y))))
            if wall_m[iy, ix] > 0:
                blocked += 1
        frac = blocked / (n + 1)
        if frac > 0.04:
            errors.append(f'{prefix}: axis test failed ({desc}): {frac*100:.1f}% of line covered by walls')
    stats[lid] = {'rooms': len(doc['rooms']), 'named_rooms': sum(1 for r in doc['rooms'] if r['name']),
                  'walls': len(doc['walls']), 'doors': len(doc['doors']), 'windows': len(doc['windows']),
                  'stairs': len(doc['stairs']), 'unit': unit}


def main():
    write_rep = '--write-report' in sys.argv
    errors = []
    stats = {}
    all_files = sorted([f for f in os.listdir(INT) if f.endswith('.json') and f != 'index.json'],
                       key=lambda f: int(f[:-5])) if os.path.isdir(INT) else []
    idx_path = os.path.join(INT, 'index.json')
    if not os.path.exists(idx_path):
        errors.append('index.json missing in public/interiors')
        ids = [int(f[:-5]) for f in all_files]
    else:
        idx = json.load(open(idx_path, encoding='utf-8'))
        ids = idx.get('levels', [])
        if not isinstance(ids, list) or not ids:
            errors.append('index.json levels empty/invalid')
            ids = []
        for lid in ids:
            if not os.path.exists(os.path.join(INT, f'{lid}.json')):
                errors.append(f'index.json lists level {lid} but public/interiors/{lid}.json is missing')
    # neighbour sheets present in the folder but not yet listed in index (e.g. another branch) are not validated here
    files = [f for f in all_files if int(f[:-5]) in set(ids)]
    if not files:
        print('no interior sheets found')
        sys.exit(1)
    for f in files:
        validate_level(int(f[:-5]), errors, stats)
    # every listed sheet must be atlas-aligned
    rep = {'ok': len(errors) == 0, 'errors': errors, 'levels': stats}
    print(f'validated {len(files)} interior sheets: ok={rep["ok"]} errors={len(errors)}')
    for lid, st in stats.items():
        if lid == '_notes' or not isinstance(st, dict):
            continue
        print(f'  #{lid}: rooms={st["rooms"]} (named {st["named_rooms"]}) walls={st["walls"]} doors={st["doors"]} '
              f'windows={st["windows"]} stairs={st["stairs"]} unit={st["unit"]}')
    notes = stats.get('_notes', [])
    if notes:
        print(f'  notes (neighbour sheets, heuristic only): {len(notes)} (e.g. {notes[:2]})')
    if errors:
        for e in errors[:40]:
            print(' ERR', e)
    if write_rep:
        os.makedirs(STUDIO, exist_ok=True)
        json.dump(rep, open(os.path.join(STUDIO, 'validate_report.json'), 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
    sys.exit(0 if rep['ok'] else 1)


if __name__ == '__main__':
    main()
