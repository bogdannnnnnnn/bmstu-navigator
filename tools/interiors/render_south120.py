#!/usr/bin/env python3
"""Reproducible technical ink sheet for the south-wing 2D plan (sheet 120 -> plans/120.svg).

Spec: .studio/nav-ref/p5/spec.md (Astra decode) and .studio/nav-ref/p9/120.md (p9 corrections).
Pure local vector, pure stdlib: white paper, pure black ink only (#000000 / #FFFFFF), no
raster, no scripts, no <text>, no external fonts/resources.  The only lettering is drawn
from an internal stroke font (ink120_glyphs.py) and the explicit mark table
(ink120_marks.py); academic room names come from source room.name.

Profiles:
  --variant B   main 3.2 / thin 1.25 / grid 1.0  (default, approved final ink)
  --variant A   main 2.4 / thin 1.0 / grid 0.8   (trial weights, same geometry)
  --academic-weight W  stroke weight of academic room names (default 2.5, approved by Astra:
                stronger than inventory 1.55, lighter than the 3.2 wall pen)
  --print       print profile: dimension records in mm, inventory fractions number-only,
                academic room names kept, titled area schedule (x 2820..3960,
                y 2380..3150, 4 column pairs, step 31.5) + 2-line comment ending <= y 3220.

Layers (bottom -> top): paper, grid, masks, stairs, details, walls, windows, doors,
dimensions, room-labels, academic-labels, landing-letters; --print appends area-schedule,
notes.  Academic names are the primary room inscription; the legacy inventory fraction sits
below in a smaller size when it still belongs to the same contour.
`masks` holds white rectangles (text/label/letter/schedule bboxes +5 units) emitted right
after the grid and BEFORE all drawing layers, so grid never crosses lettering and never
whitens walls/openings.
"""
import argparse
import json
import math
import os
import re
import sys
from xml.sax.saxutils import escape as _xml_escape

HERE = os.path.dirname(os.path.abspath(__file__))
if HERE not in sys.path:
    sys.path.insert(0, HERE)

import ink120_glyphs as G  # noqa: E402
import ink120_marks as M  # noqa: E402

APP_DIR = os.path.abspath(os.path.join(HERE, '..', '..'))
ROOT = os.path.abspath(os.path.join(APP_DIR, '..'))
DEFAULT_SRC = os.path.join(APP_DIR, 'public', 'interiors', '120.json')
DEFAULT_OUT = os.path.join(APP_DIR, 'public', 'plans', '120.svg')

PAGE_W, PAGE_H = 4096, 3512
SHEET_120 = 120
INK = '#000000'
PAPER = '#FFFFFF'
ARC_C = (3480.0, 2710.0)
GRID_STEP = 604.5
GRID_DASH = '42 9 2 9'

# Trial weights A/B: main (wall section) / thin (all secondary) / grid.
INK_PROFILES = {
    'A': {'main': 2.4, 'thin': 1.0, 'grid': 0.8},
    'B': {'main': 3.2, 'thin': 1.25, 'grid': 1.0},
}
# Lettering weights are equal in both A/B probes (only main/thin/grid differ).
TEXT_DIGIT = 1.55
TEXT_DIM = 1.35
TEXT_LETTER = 2.45
TEXT_SCHEDULE = 1.3
TEXT_NOTE = 1.15
DIGIT_SIZE = 19.0
DIM_SIZE = 16.0
LETTER_SIZE = 29.0
SCHEDULE_SIZE = 18.0
SCHEDULE_TITLE_SIZE = 20.0
SCHEDULE_COMMENT_SIZE = 15.5
SCHEDULE_ROW_STEP = 31.5
SCHEDULE_TITLE = 'ПЛОЩАДИ ПОМЕЩЕНИЙ'
SCHEDULE_HEADERS = ('№', 'М²')
SCHEDULE_REGION = (2820.0, 2380.0, 3960.0, 3150.0)
SCHEDULE_COMMENT_MAX_Y = 3220.0
SCHEDULE_TEXT = 1.3
NOTE_SIZE = 13.8
NOTE_TRACK = 0.085
LIGHT_WEIGHT = 0.8
MASK_PAD = 5.0
MARK_RULE_PAD = 6.0
DIM_TRACK = 0.09
MARK_TRACK = 0.085
DOOR_TICK_EXT = 14.0
DIM_LINE_OFF = 20.0
DIM_NEAR_TEXT = 24.0
DEFAULT_VARIANT = 'B'

ACADEMIC_TRACK = M.ACADEMIC_TRACK
ACADEMIC_GAP = M.ACADEMIC_GAP
ACADEMIC_WEIGHT_DEFAULT = M.ACADEMIC_WEIGHT_DEFAULT
ACADEMIC_WEIGHT_MIN = 1.6
ACADEMIC_WEIGHT_MAX = 3.2

# Readability: dimension records read from below or right, never upside down.
GROUP_ORDER = ['grid', 'masks', 'stairs', 'details', 'walls', 'windows', 'doors',
               'dimensions', 'room-labels', 'academic-labels', 'landing-letters']
PRINT_GROUP_ORDER = ['area-schedule', 'notes']
VERBATIM_GROUP_ORDER = GROUP_ORDER


# ---------------------------------------------------------------------------------------------
# Small numeric / geometry helpers (pure stdlib)
# ---------------------------------------------------------------------------------------------
def fmt(v, nd=1):
    r = round(float(v), nd)
    if abs(r) < 0.5 * (10 ** -nd):
        return '0'
    s = ('%.' + str(nd) + 'f') % r
    if '.' in s:
        s = s.rstrip('0').rstrip('.')
    return '0' if s in ('-0', '') else s


def fmt_w(v):
    """Stroke widths: keep two decimals (1.25 stays 1.25, not 1.2); strip trailing zeros."""
    r = round(float(v), 2)
    if abs(r) < 1e-9:
        return '0'
    s = ('%.2f' % r).rstrip('0').rstrip('.')
    return '0' if s in ('-0', '') else s


def comma_num(v):
    """Source decimal string with dot -> comma, trailing zeros preserved."""
    return str(v).replace('.', ',')


def mm_num(v):
    """Metres (string, dot decimal) -> integer millimetres (string)."""
    return str(int(round(float(v) * 1000.0)))


def _area(poly):
    s = 0.0
    n = len(poly)
    for i in range(n):
        x1, y1 = poly[i]
        x2, y2 = poly[(i + 1) % n]
        s += x1 * y2 - x2 * y1
    return 0.5 * s


def area_centroid(poly):
    a = _area(poly)
    if abs(a) < 1e-9:
        n = len(poly)
        return (sum(p[0] for p in poly) / n, sum(p[1] for p in poly) / n)
    cx = cy = 0.0
    n = len(poly)
    for i in range(n):
        x1, y1 = poly[i]
        x2, y2 = poly[(i + 1) % n]
        cr = x1 * y2 - x2 * y1
        cx += (x1 + x2) * cr
        cy += (y1 + y2) * cr
    return (cx / (6.0 * a), cy / (6.0 * a))


def point_in_poly(x, y, poly):
    inside = False
    n = len(poly)
    j = n - 1
    for i in range(n):
        xi, yi = poly[i]
        xj, yj = poly[j]
        if (yi > y) != (yj > y) and x < (xj - xi) * (y - yi) / (yj - yi) + xi:
            inside = not inside
        j = i
    return inside


def poly_d(poly, close=True):
    pts = poly
    out = ['M' + fmt(pts[0][0]) + ' ' + fmt(pts[0][1])]
    for p in pts[1:]:
        out.append('L' + fmt(p[0]) + ' ' + fmt(p[1]))
    if close:
        out.append('Z')
    return ' '.join(out)


def polys_d(polys):
    return ' '.join(poly_d(p) for p in polys if len(p) >= 3)


def seg_d(x1, y1, x2, y2):
    return 'M' + fmt(x1) + ' ' + fmt(y1) + ' L' + fmt(x2) + ' ' + fmt(y2)


def polylines_d(polys, close=False):
    parts = []
    for pl in polys:
        if len(pl) < 2:
            continue
        s = 'M' + fmt(pl[0][0]) + ' ' + fmt(pl[0][1])
        for p in pl[1:]:
            s += ' L' + fmt(p[0]) + ' ' + fmt(p[1])
        if close:
            s += ' Z'
        parts.append(s)
    return ' '.join(parts)


class PolyIndex:
    """Grid-bucketed union of simple filled polygons for fast 'is point inside any' queries."""

    def __init__(self, polys, cell=96.0):
        self.cell = float(cell)
        self.polys = []
        self.grid = {}
        for poly in polys:
            if len(poly) < 3:
                continue
            idx = len(self.polys)
            self.polys.append(poly)
            xs = [p[0] for p in poly]
            ys = [p[1] for p in poly]
            ix0 = int(math.floor(min(xs) / self.cell))
            ix1 = int(math.floor(max(xs) / self.cell))
            iy0 = int(math.floor(min(ys) / self.cell))
            iy1 = int(math.floor(max(ys) / self.cell))
            for ix in range(ix0, ix1 + 1):
                for iy in range(iy0, iy1 + 1):
                    self.grid.setdefault((ix, iy), []).append(idx)

    def contains(self, x, y):
        key = (int(math.floor(x / self.cell)), int(math.floor(y / self.cell)))
        ids = self.grid.get(key)
        if not ids:
            return False
        for i in ids:
            if point_in_poly(x, y, self.polys[i]):
                return True
        return False


def _union_outline(polys, eps=0.02):
    """Exact 2D union outline (list of rings) of filled simple polygons, pure stdlib."""
    segs = []
    for pi, poly in enumerate(polys):
        n = len(poly)
        for k in range(n):
            ax, ay = poly[k]
            bx, by = poly[(k + 1) % n]
            if math.hypot(bx - ax, by - ay) > 1e-9:
                segs.append((ax, ay, bx, by, pi))
    m = len(segs)
    if m == 0:
        return []
    splits = [[] for _ in range(m)]
    boxes = [(min(s[0], s[2]), min(s[1], s[3]), max(s[0], s[2]), max(s[1], s[3])) for s in segs]
    for i in range(m):
        ax, ay, bx, by, _ = segs[i]
        bix = boxes[i]
        rx, ry = bx - ax, by - ay
        li = math.hypot(rx, ry)
        for j in range(i + 1, m):
            if segs[i][4] == segs[j][4]:
                continue
            bjx = boxes[j]
            if bix[2] < bjx[0] - eps or bjx[2] < bix[0] - eps or bix[3] < bjx[1] - eps or bjx[3] < bix[1] - eps:
                continue
            cx, cy, dx, dy, _ = segs[j]
            sx, sy = dx - cx, dy - cy
            den = rx * sy - ry * sx
            if abs(den) < 1e-12:
                continue
            qx, qy = cx - ax, cy - ay
            t = (qx * sy - qy * sx) / den
            u = (qx * ry - qy * rx) / den
            if t * li > eps * 0.25 and (1.0 - t) * li > eps * 0.25:
                lj = math.hypot(sx, sy)
                if u * lj > eps * 0.25 and (1.0 - u) * lj > eps * 0.25:
                    splits[i].append(t)
                    splits[j].append(u)
    verts = set()
    for s in segs:
        verts.add((s[0], s[1]))
        verts.add((s[2], s[3]))
    vlist = list(verts)
    for i in range(m):
        ax, ay, bx, by, _ = segs[i]
        rx, ry = bx - ax, by - ay
        l2 = rx * rx + ry * ry
        li = math.sqrt(l2)
        ux, uy = rx / li, ry / li
        x0, y0, x1, y1 = boxes[i]
        for vx, vy in vlist:
            if vx < x0 - eps or vx > x1 + eps or vy < y0 - eps or vy > y1 + eps:
                continue
            pr = (vx - ax) * ux + (vy - ay) * uy
            if pr <= eps or pr >= li - eps:
                continue
            if abs((vx - ax) * (-uy) + (vy - ay) * ux) <= eps:
                splits[i].append(pr / li)

    def qkey(x, y):
        return (int(round(x * 100.0)), int(round(y * 100.0)))

    elem = {}
    for i in range(m):
        ax, ay, bx, by, _ = segs[i]
        li = math.hypot(bx - ax, by - ay)
        ts = sorted(splits[i])
        cuts = [0.0]
        for t in ts:
            if (t - cuts[-1]) * li > 1e-4:
                cuts.append(t)
        if (1.0 - cuts[-1]) * li > 1e-4:
            cuts.append(1.0)
        else:
            cuts[-1] = 1.0
        for k in range(len(cuts) - 1):
            t0, t1 = cuts[k], cuts[k + 1]
            if (t1 - t0) * li <= 1e-4:
                continue
            p = (ax + (bx - ax) * t0, ay + (by - ay) * t0)
            q = (ax + (bx - ax) * t1, ay + (by - ay) * t1)
            kp, kq = qkey(*p), qkey(*q)
            if kp == kq:
                continue
            if kp < kq:
                key, pq = (kp, kq), (p, q)
            else:
                key, pq = (kq, kp), (q, p)
            if key not in elem:
                elem[key] = pq
    if not elem:
        return []
    idx = PolyIndex(polys)
    delta = 0.03
    directed = []
    for key, (p, q) in elem.items():
        mx, my = 0.5 * (p[0] + q[0]), 0.5 * (p[1] + q[1])
        dx, dy = q[0] - p[0], q[1] - p[1]
        ll = math.hypot(dx, dy)
        nx, ny = -dy / ll, dx / ll
        plus = idx.contains(mx + nx * delta, my + ny * delta)
        minus = idx.contains(mx - nx * delta, my - ny * delta)
        if plus and not minus:
            directed.append((key[0], key[1]))
        elif minus and not plus:
            directed.append((key[1], key[0]))
    directed.sort()
    out = {}
    pts = {}
    for s, t in directed:
        out.setdefault(s, []).append(t)
        pts[s] = s
        pts[t] = t
    keypt = {}
    for key, (p, q) in elem.items():
        keypt.setdefault(key[0], p)
        keypt.setdefault(key[1], q)

    def ang(u, v):
        return math.atan2(v[1] - u[1], v[0] - u[0])

    rings = []
    used = set()
    for s0, t0 in directed:
        if (s0, t0) in used:
            continue
        ring = [s0]
        cur_s, cur_t = s0, t0
        guard = 0
        while True:
            used.add((cur_s, cur_t))
            ring.append(cur_t)
            if cur_t == s0:
                break
            guard += 1
            if guard > len(directed) + 5:
                ring = None
                break
            cands = out.get(cur_t, [])
            if len(cands) == 1:
                nxt = cands[0]
            else:
                u = keypt[cur_s]
                v = keypt[cur_t]
                a_rev = ang(v, u)
                best = None
                for cand in cands:
                    if (cur_t, cand) in used and len(cands) > 1:
                        continue
                    a_out = ang(v, keypt[cand])
                    diff = (a_rev - a_out) % (2.0 * math.pi)
                    if diff < 1e-12:
                        diff = 2.0 * math.pi
                    if best is None or diff < best[0]:
                        best = (diff, cand)
                if best is None:
                    ring = None
                    break
                nxt = best[1]
            cur_s, cur_t = cur_t, nxt
        if not ring or len(ring) < 4:
            continue
        ring_pts = [keypt[k] for k in ring[:-1]]
        rings.append(ring_pts)
    result = []
    for ring in rings:
        pts2 = ring[:]
        changed = True
        while changed and len(pts2) >= 3:
            changed = False
            out2 = []
            n = len(pts2)
            for k in range(n):
                a = pts2[(k - 1) % n]
                b = pts2[k]
                c = pts2[(k + 1) % n]
                cr = (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0])
                dt = (b[0] - a[0]) * (c[0] - b[0]) + (b[1] - a[1]) * (c[1] - b[1])
                if abs(cr) < 1e-5 and dt > 0:
                    changed = True
                    continue
                out2.append(b)
            pts2 = out2
        if len(pts2) >= 3 and abs(_area(pts2)) > 0.5:
            result.append([(round(x, 2), round(y, 2)) for x, y in pts2])
    return result


def clean_poly(poly, min_area=1.0):
    pts = []
    for p in poly or []:
        if not (isinstance(p, (list, tuple)) and len(p) >= 2):
            continue
        x, y = float(p[0]), float(p[1])
        if math.isfinite(x) and math.isfinite(y):
            pts.append((x, y))
    out = []
    for p in pts:
        if not out or abs(p[0] - out[-1][0]) > 1e-6 or abs(p[1] - out[-1][1]) > 1e-6:
            out.append(p)
    if len(out) > 1 and abs(out[0][0] - out[-1][0]) < 1e-6 and abs(out[0][1] - out[-1][1]) < 1e-6:
        out.pop()
    if len(out) < 3 or abs(_area(out)) < min_area:
        return None
    if _area(out) < 0:
        out.reverse()
    return out


def load_source(path):
    with open(path, encoding='utf-8') as f:
        raw = json.load(f)
    if not isinstance(raw, dict):
        raise ValueError('source must be a JSON object')
    docs = {}
    for key in ('slabs', 'walls'):
        docs[key] = [p for p in (clean_poly(q) for q in raw.get(key, [])) if p]
    if not docs['walls']:
        raise ValueError('source has no walls')
    rooms = []
    for r in raw.get('rooms', []):
        poly = clean_poly(r.get('polygon'))
        if not poly:
            continue
        c = r.get('center')
        center = (float(c[0]), float(c[1])) if isinstance(c, (list, tuple)) and len(c) >= 2 else None
        node = None
        nid = str(r.get('nodeId', '') or '')
        m = re.search(r'(\d+)$', nid)
        if m:
            node = int(m.group(1))
        rooms.append({'nodeId': nid, 'node': node, 'name': str(r.get('name', '') or ''),
                      'role': str(r.get('role', '') or ''), 'zone': str(r.get('zone', '') or ''),
                      'center': center, 'polygon': poly})
    docs['rooms'] = rooms
    for key in ('doors', 'windows'):
        segs = []
        for s in raw.get(key, []):
            if not (isinstance(s, (list, tuple)) and len(s) >= 4):
                continue
            x1, y1, x2, y2 = (float(s[0]), float(s[1]), float(s[2]), float(s[3]))
            if all(math.isfinite(v) for v in (x1, y1, x2, y2)) and math.hypot(x2 - x1, y2 - y1) >= 1.0:
                segs.append((x1, y1, x2, y2))
        docs[key] = segs
    stairs = []
    for st in raw.get('stairs', []):
        poly = clean_poly(st.get('polygon'), min_area=4.0)
        if not poly or len(poly) != 4:
            continue
        try:
            steps = int(st.get('steps', 10))
        except (TypeError, ValueError):
            steps = 10
        flight = None
        fl = st.get('flight')
        if isinstance(fl, (list, tuple)) and len(fl) >= 4:
            try:
                fx = [float(fl[0]), float(fl[1]), float(fl[2]), float(fl[3])]
            except (TypeError, ValueError):
                fx = None
            if fx and all(math.isfinite(v) for v in fx) and math.hypot(fx[2] - fx[0], fx[3] - fx[1]) >= 1.0:
                flight = fx
        stairs.append({'polygon': poly, 'steps': max(1, min(80, steps)), 'flight': flight,
                       'name': str(st.get('name', '') or '')})
    docs['stairs'] = stairs
    docs['details'] = raw.get('details') if isinstance(raw.get('details'), dict) else {}
    free = []
    for f in raw.get('free', []):
        if not isinstance(f, dict):
            continue
        p = clean_poly(f.get('polygon'))
        if not p:
            continue
        free.append({'polygon': p, 'role': str(f.get('role', '') or ''),
                     'zone': str(f.get('zone', '') or '')})
    docs['free'] = free
    docs['plan_labels'] = raw.get('plan_labels') or []
    docs['id'] = int(raw.get('id', SHEET_120))
    docs['w'] = float(raw.get('w', PAGE_W))
    docs['h'] = float(raw.get('h', PAGE_H))
    docs['unit'] = float(raw.get('unit', 40.3))
    if not (docs['unit'] > 0):
        raise ValueError('source unit must be positive')
    return docs


# ---------------------------------------------------------------------------------------------
# Collision primitives
# ---------------------------------------------------------------------------------------------
def _seg_intersects_rect(ax, ay, bx, by, x0, y0, x1, y1):
    if max(ax, bx) < x0 or min(ax, bx) > x1 or max(ay, by) < y0 or min(ay, by) > y1:
        return False
    if (x0 <= ax <= x1 and y0 <= ay <= y1) or (x0 <= bx <= x1 and y0 <= by <= y1):
        return True
    dx, dy = bx - ax, by - ay
    t0, t1 = 0.0, 1.0
    for p, q in ((-dx, ax - x0), (dx, x1 - ax), (-dy, ay - y0), (dy, y1 - ay)):
        if abs(p) < 1e-12:
            if q < 0:
                return False
        else:
            t = q / p
            if p < 0:
                if t > t1:
                    return False
                if t > t0:
                    t0 = t
            else:
                if t < t0:
                    return False
                if t < t1:
                    t1 = t
    return t0 <= t1


def _seg_intersection(a, b):
    """Return (x, y, t, u) for proper intersection of segments a=(x1,y1,x2,y2), b=(x3,y3,x4,y4)."""
    x1, y1, x2, y2 = a
    x3, y3, x4, y4 = b
    den = (x2 - x1) * (y4 - y3) - (y2 - y1) * (x4 - x3)
    if abs(den) < 1e-9:
        return None
    t = ((x3 - x1) * (y4 - y3) - (y3 - y1) * (x4 - x3)) / den
    u = ((x3 - x1) * (y2 - y1) - (y3 - y1) * (x2 - x1)) / den
    if -1e-9 <= t <= 1.0 + 1e-9 and -1e-9 <= u <= 1.0 + 1e-9:
        return (x1 + t * (x2 - x1), y1 + t * (y2 - y1), t, u)
    return None


class SegGrid:
    def __init__(self, segs, cell=64.0):
        self.cell = float(cell)
        self.segs = []
        self.grid = {}
        for s in segs:
            ax, ay, bx, by = s
            if math.hypot(bx - ax, by - ay) < 1e-6:
                continue
            idx = len(self.segs)
            self.segs.append((ax, ay, bx, by))
            ix0 = int(math.floor(min(ax, bx) / self.cell))
            ix1 = int(math.floor(max(ax, bx) / self.cell))
            iy0 = int(math.floor(min(ay, by) / self.cell))
            iy1 = int(math.floor(max(ay, by) / self.cell))
            for ix in range(ix0, ix1 + 1):
                for iy in range(iy0, iy1 + 1):
                    self.grid.setdefault((ix, iy), []).append(idx)

    def query_rect(self, x0, y0, x1, y1):
        cell = self.cell
        ix0 = int(math.floor(x0 / cell))
        ix1 = int(math.floor(x1 / cell))
        iy0 = int(math.floor(y0 / cell))
        iy1 = int(math.floor(y1 / cell))
        ids = set()
        grid = self.grid
        for ix in range(ix0, ix1 + 1):
            for iy in range(iy0, iy1 + 1):
                lst = grid.get((ix, iy))
                if lst:
                    ids.update(lst)
        return [self.segs[i] for i in ids]


class CollisionContext:
    """Keeps all graphic obstacles plus placed lettering boxes and dimension lines."""

    def __init__(self, doc, openings, detail_polylines):
        segs = []

        def add_poly_edges(poly):
            n = len(poly)
            for i in range(n):
                a, b = poly[i], poly[(i + 1) % n]
                segs.append((a[0], a[1], b[0], b[1]))

        for poly in doc['walls']:
            add_poly_edges(poly)
        for r in doc['rooms']:
            add_poly_edges(r['polygon'])
        for op in openings:
            if op['kind'] == 'door':
                p1 = op_pt(op, 0.0, op['b0'] - DOOR_TICK_EXT)
                p2 = op_pt(op, 0.0, op['b1'] + DOOR_TICK_EXT)
                segs.append((p1[0], p1[1], p2[0], p2[1]))
        for st in doc['stairs']:
            add_poly_edges(st['polygon'])
        for pl in detail_polylines:
            for i in range(len(pl) - 1):
                segs.append((pl[i][0], pl[i][1], pl[i + 1][0], pl[i + 1][1]))
        for f in doc['free']:
            if f['role'] != 'threshold':
                add_poly_edges(f['polygon'])
        self.grid = SegGrid(segs)
        self.wall_idx = PolyIndex(doc['walls'])
        self.room_idx = PolyIndex([r['polygon'] for r in doc['rooms']])
        self.stair_idx = PolyIndex([s['polygon'] for s in doc['stairs']])
        self.boxes = []   # (x0, y0, x1, y1, tag)
        self.lines = []   # (x1, y1, x2, y2, owner)

    def add_box(self, rect, tag):
        self.boxes.append((rect[0], rect[1], rect[2], rect[3], tag))

    def box_hit(self, rect, pad=3.0, ignore=None):
        x0, y0, x1, y1 = rect
        x0 -= pad
        y0 -= pad
        x1 += pad
        y1 += pad
        for bx0, by0, bx1, by1, tag in self.boxes:
            if ignore is not None and tag == ignore:
                continue
            if x0 < bx1 and x1 > bx0 and y0 < by1 and y1 > by0:
                return True
        return False

    def seg_hit(self, rect, pad=2.0):
        x0, y0, x1, y1 = rect[0] - pad, rect[1] - pad, rect[2] + pad, rect[3] + pad
        if self.grid.query_rect(x0, y0, x1, y1) is None:
            return False
        for ax, ay, bx, by in self.grid.query_rect(x0, y0, x1, y1):
            if _seg_intersects_rect(ax, ay, bx, by, x0, y0, x1, y1):
                return True
        return False

    def wall_hit(self, rect, samples=3):
        x0, y0, x1, y1 = rect
        for i in range(samples):
            for j in range(samples):
                px = x0 + (x1 - x0) * (i / float(samples - 1) if samples > 1 else 0.5)
                py = y0 + (y1 - y0) * (j / float(samples - 1) if samples > 1 else 0.5)
                if self.wall_idx.contains(px, py):
                    return True
        return False

    def boxes_line_hit(self, seg, pad=1.5):
        x1, y1, x2, y2 = seg
        x0, y0 = min(x1, x2) - pad, min(y1, y2) - pad
        xr, yr = max(x1, x2) + pad, max(y1, y2) + pad
        for bx0, by0, bx1, by1, tag in self.boxes:
            if xr < bx0 or x0 > bx1 or yr < by0 or y0 > by1:
                continue
            if _seg_intersects_rect(x1, y1, x2, y2, bx0 - pad, by0 - pad, bx1 + pad, by1 + pad):
                return True
        return False

    def lines_conflict(self, new_segs, tol=28.0):
        for seg in new_segs:
            ax, ay, bx, by = seg
            d1 = math.hypot(bx - ax, by - ay)
            if d1 < 1e-6:
                continue
            for ex1, ey1, ex2, ey2, owner in self.lines:
                ix = _seg_intersection(seg, (ex1, ey1, ex2, ey2))
                if ix is None:
                    continue
                x, y, t, u = ix
                d2 = math.hypot(ex2 - ex1, ey2 - ey1)
                near_own = min(t, 1.0 - t) * d1 <= tol
                near_other = min(u, 1.0 - u) * d2 <= tol
                if near_own and near_other:
                    continue
                return True
        return False

    def add_lines(self, segs, owner):
        for x1, y1, x2, y2 in segs:
            self.lines.append((x1, y1, x2, y2, owner))

    def lines_hit_rect(self, rect, pad=2.0):
        x0, y0, x1, y1 = rect[0] - pad, rect[1] - pad, rect[2] + pad, rect[3] + pad
        for ax, ay, bx, by, owner in self.lines:
            if _seg_intersects_rect(ax, ay, bx, by, x0, y0, x1, y1):
                return True
        return False


def _rect_inside_poly(rect, poly, margin=1.0):
    x0, y0, x1, y1 = rect
    pts = ((x0, y0), (x1, y0), (x1, y1), (x0, y1),
           ((x0 + x1) * 0.5, y0), ((x0 + x1) * 0.5, y1),
           (x0, (y0 + y1) * 0.5), (x1, (y0 + y1) * 0.5),
           ((x0 + x1) * 0.5, (y0 + y1) * 0.5))
    for px, py in pts:
        if not point_in_poly(px, py, poly):
            return False
    if margin > 0:
        ex0, ey0, ex1, ey1 = x0 - margin, y0 - margin, x1 + margin, y1 + margin
        n = len(poly)
        for i in range(n):
            a, b = poly[i], poly[(i + 1) % n]
            if _seg_intersects_rect(a[0], a[1], b[0], b[1], ex0, ey0, ex1, ey1):
                return False
    return True


def _rects_overlap(a, b, pad=0.0):
    return not (a[2] + pad < b[0] or a[0] - pad > b[2] or a[3] + pad < b[1] or a[1] - pad > b[3])


def _move_rect(rect, dx, dy):
    return (rect[0] + dx, rect[1] + dy, rect[2] + dx, rect[3] + dy)


def _inflate_rect(rect, pad):
    return (rect[0] - pad, rect[1] - pad, rect[2] + pad, rect[3] + pad)


def _union_rects(rects):
    rects = [r for r in rects if r is not None]
    if not rects:
        return None
    return (min(r[0] for r in rects), min(r[1] for r in rects),
            max(r[2] for r in rects), max(r[3] for r in rects))


# ---------------------------------------------------------------------------------------------
# Text / stroke helpers
# ---------------------------------------------------------------------------------------------
def text_width(text, size, tracking=0.085):
    return G.text_strokes(text, size, tracking)[0]


def readable_angle(deg):
    a = deg % 360.0
    if a > 180.0:
        a -= 360.0
    if a > 90.0:
        a -= 180.0
    elif a <= -90.0:
        a += 180.0
    # steep downward baselines read upward from the right instead
    if a > 75.0:
        a -= 180.0
    return a


def text_item(text, cx, cy, size, rot_deg=0.0, tracking=0.085, stroke=1.5):
    """Vector text centred at (cx, cy) on the cap-height box; top-left origin glyph box."""
    w, polys = G.text_strokes(text, size, tracking)
    rad = math.radians(rot_deg)
    ca, sa = math.cos(rad), math.sin(rad)
    out = []
    xs = []
    ys = []
    for pl in polys:
        q = []
        for px, py in pl:
            lx = px - w * 0.5
            ly = py - size * 0.5
            X = cx + lx * ca - ly * sa
            Y = cy + lx * sa + ly * ca
            q.append((X, Y))
            xs.append(X)
            ys.append(Y)
        out.append(q)
    if not xs:
        return {'d': '', 'bbox': (cx, cy, cx, cy), 'w': w, 'h': size, 'points': []}
    h = stroke * 0.5
    return {'d': polylines_d(out), 'bbox': (min(xs) - h, min(ys) - h, max(xs) + h, max(ys) + h),
            'w': w, 'h': size, 'points': out}


def text_left_item(text, x, cy, size, tracking=0.085, stroke=1.3):
    """Vector text with left edge at x, cap-height centred at cy."""
    w, _ = G.text_strokes(text, size, tracking)
    return text_item(text, x + w * 0.5, cy, size, 0.0, tracking, stroke), w


# ---------------------------------------------------------------------------------------------
# Openings / stairs / details geometry
# ---------------------------------------------------------------------------------------------
def op_pt(op, a, b):
    cx, cy = op['c']
    ux, uy = op['u']
    nx, ny = op['n']
    return (cx + a * ux + b * nx, cy + a * uy + b * ny)


def build_openings(doc):
    dops = (doc.get('details') or {}).get('openings') or []
    out = []
    for kind, segs in (('door', doc['doors']), ('window', doc['windows'])):
        for seg in segs:
            x1, y1, x2, y2 = seg
            L = math.hypot(x2 - x1, y2 - y1)
            ux, uy = (x2 - x1) / L, (y2 - y1) / L
            nx, ny = -uy, ux
            cx, cy = 0.5 * (x1 + x2), 0.5 * (y1 + y2)
            best = None
            for o in dops:
                okind = o.get('kind')
                if kind == 'window' and okind != 'window':
                    continue
                if kind == 'door' and okind not in ('door', 'portal'):
                    continue
                try:
                    oc = o.get('center')
                    ow = float(o.get('width', 0.0))
                    d = math.hypot(float(oc[0]) - cx, float(oc[1]) - cy) + abs(ow - L) * 0.25
                except (TypeError, ValueError, IndexError):
                    continue
                if best is None or d < best[0]:
                    best = (d, o)
            thick = 12.0
            wall_name = ''
            okind = 'door' if kind == 'door' else 'window'
            if best is not None and best[0] < 8.0:
                try:
                    thick = float(best[1].get('thickness', thick))
                except (TypeError, ValueError):
                    pass
                wall_name = str(best[1].get('wall', '') or '')
                okind = str(best[1].get('kind', okind))
            out.append({'kind': kind, 'subkind': okind, 'c': (cx, cy), 'u': (ux, uy), 'n': (nx, ny),
                        'a0': -L * 0.5, 'a1': L * 0.5, 'b0': -thick * 0.5, 'b1': thick * 0.5,
                        'len': L, 'thickness': thick, 'wall': wall_name})
    return out


def build_stairs(doc):
    out = []
    for st in doc['stairs']:
        poly = st['polygon']
        p0, p1, p2, p3 = poly
        n = int(st['steps'])
        fl = st.get('flight')
        steps = []
        arrow = None
        if fl is not None:
            sx, sy, ex, ey = fl
            flen = math.hypot(ex - sx, ey - sy)
            ux, uy = (ex - sx) / flen, (ey - sy) / flen
            vx, vy = -uy, ux
            a_proj = [p[0] * ux + p[1] * uy for p in poly]
            b_proj = [p[0] * vx + p[1] * vy for p in poly]
            amin, amax = min(a_proj), max(a_proj)
            bmin, bmax = min(b_proj), max(b_proj)
            alen = amax - amin
            across = bmax - bmin

            def _pt(a, b):
                return (a * ux + b * vx, a * uy + b * vy)

            if n > 1 and alen > 1.0:
                for k in range(1, n):
                    a = amin + alen * k / float(n)
                    steps.append((_pt(a, bmin), _pt(a, bmax)))
            if alen > 20.0 and across > 1.0:
                sign = 1.0 if (ex * ux + ey * uy) >= (sx * ux + sy * uy) else -1.0
                inset = min(0.16 * alen, max(5.0, 0.09 * alen))
                b_mid = 0.5 * (bmin + bmax)
                if sign > 0:
                    a_tail, a_head = amin + inset, amax - inset * 0.9
                    dux, duy = ux, uy
                else:
                    a_tail, a_head = amax - inset, amin + inset * 0.9
                    dux, duy = -ux, -uy
                tx, ty = _pt(a_tail, b_mid)
                hx, hy = _pt(a_head, b_mid)
                arrow = (tx, ty, hx, hy, dux, duy, across)
        out.append({'polygon': poly, 'steps': n, 'step_lines': steps, 'arrow': arrow,
                    'name': st.get('name', '')})
    return out


def build_details(doc):
    """Thin detail geometry from 120.json['details'] (no double wall drawing)."""
    det = doc.get('details') or {}
    polylines = []
    boxes = []

    # cubicles (WC): union outline of the 3 cubicle boxes (covers cubicle_lines + outer sides)
    cubs = []
    for c in det.get('cubicles') or []:
        p = clean_poly(c.get('polygon') if isinstance(c, dict) else c)
        if p:
            cubs.append(p)
    if cubs:
        for ring in _union_outline(cubs):
            rp = [(p[0], p[1]) for p in ring]
            rp.append(rp[0])
            polylines.append(rp)
        xs = [p[0] for p in cubs[0]]
        ys = [p[1] for p in cubs[0]]
        for p in cubs:
            xs += [q[0] for q in p]
            ys += [q[1] for q in p]
        boxes.append((min(xs), min(ys), max(xs), max(ys)))
    # cabinets (thin outlines)
    for c in det.get('cabinets') or []:
        p = clean_poly(c.get('polygon') if isinstance(c, dict) else c)
        if p:
            rp = [(q[0], q[1]) for q in p]
            rp.append(rp[0])
            polylines.append(rp)
            xs = [q[0] for q in p]
            ys = [q[1] for q in p]
            boxes.append((min(xs), min(ys), max(xs), max(ys)))
    # short steps near stair I
    for s in det.get('steps_short') or []:
        if isinstance(s, (list, tuple)) and len(s) >= 4:
            polylines.append([(float(s[0]), float(s[1])), (float(s[2]), float(s[3]))])
    # tapered jamb near passage x=1915
    for s in det.get('taper_jamb') or []:
        if isinstance(s, (list, tuple)) and len(s) >= 2:
            a, b = s[0], s[1]
            polylines.append([(float(a[0]), float(a[1])), (float(b[0]), float(b[1]))])
    # shaft cross
    for sh in det.get('shafts') or []:
        p = clean_poly(sh.get('polygon') if isinstance(sh, dict) else sh)
        if p and len(p) >= 4:
            cx, cy = area_centroid(p)
            cp = [(cx + (q[0] - cx) * 0.86, cy + (q[1] - cy) * 0.86) for q in p]
            polylines.append([cp[0], cp[2]])
            polylines.append([cp[1], cp[3]])
            boxes.append((min(q[0] for q in cp), min(q[1] for q in cp),
                          max(q[0] for q in cp), max(q[1] for q in cp)))
    return {'polylines': polylines, 'boxes': boxes}


# ---------------------------------------------------------------------------------------------
# Face geometry (room local frame t/b/l/r; arc o/i/a/z)
# ---------------------------------------------------------------------------------------------
WEST_THETA = -2.98   # atan(0.052) deg
SECTOR_THETA = 8.7   # local frame of the first arc sector (u48/u49)


def _face_geo_straight(poly, theta_deg, face, override=None):
    """Return {'p1','p2','span','along','inward'} for a local-frame face of a room polygon."""
    th = math.radians(theta_deg)
    u = (math.cos(th), math.sin(th))
    v = (-math.sin(th), math.cos(th))
    cx, cy = area_centroid(poly)
    cats = {k: {} for k in 'tblr'}
    n = len(poly)
    for i in range(n):
        a, b = poly[i], poly[(i + 1) % n]
        ex, ey = b[0] - a[0], b[1] - a[1]
        L = math.hypot(ex, ey)
        if L < 1e-6:
            continue
        nx, ny = -ey / L, ex / L
        mx, my = (a[0] + b[0]) * 0.5, (a[1] + b[1]) * 0.5
        if nx * (mx - cx) + ny * (my - cy) < 0:
            nx, ny = -nx, -ny
        scores = {'t': -(nx * v[0] + ny * v[1]), 'b': (nx * v[0] + ny * v[1]),
                  'l': -(nx * u[0] + ny * u[1]), 'r': (nx * u[0] + ny * u[1])}
        cat = max(scores, key=scores.get)
        if scores[cat] < 0.55:
            continue
        along = u if cat in 'tb' else v
        axis = v if cat in 'tb' else u
        off = mx * axis[0] + my * axis[1]
        s1 = a[0] * along[0] + a[1] * along[1]
        s2 = b[0] * along[0] + b[1] * along[1]
        key = round(off * 2.0) / 2.0
        cats[cat].setdefault(key, []).append((s1, s2))
    if face not in cats or not cats[face]:
        return None
    clusters = []
    for off, segs in cats[face].items():
        smin = min(min(s1, s2) for s1, s2 in segs)
        smax = max(max(s1, s2) for s1, s2 in segs)
        clusters.append((smax - smin, off, smin, smax))
    span, off, smin, smax = max(clusters)
    along = u if face in 'tb' else v
    axis = v if face in 'tb' else u
    p1 = (along[0] * smin + axis[0] * off, along[1] * smin + axis[1] * off)
    p2 = (along[0] * smax + axis[0] * off, along[1] * smax + axis[1] * off)
    inward = {'t': v, 'b': (-v[0], -v[1]), 'l': u, 'r': (-u[0], -u[1])}[face]
    return {'p1': p1, 'p2': p2, 'span': span, 'along': along, 'inward': inward}


def _chord_geo(p1, p2, inward):
    d = (p2[0] - p1[0], p2[1] - p1[1])
    span = math.hypot(d[0], d[1])
    along = (d[0] / span, d[1] / span)
    return {'p1': p1, 'p2': p2, 'span': span, 'along': along, 'inward': inward}


def _sector_face_override(poly, node, face):
    """u48/u49 special faces (arc sides approximated by their chord in the sector frame)."""
    if node == 48:
        if face == 't':
            return _chord_geo((2046.4, 2486.1), (2276.5, 2521.3), (-0.0815, 0.9967))
        if face == 'b':
            return _chord_geo((2029.0, 2699.0), (2257.2, 2699.0), (0.0, -1.0))
        if face == 'l':
            return _chord_geo((2029.0, 2699.0), (2046.4, 2486.1), (0.994, 0.081))
        if face == 'r':
            return _chord_geo((2276.5, 2521.3), (2257.2, 2699.0), (-0.994, -0.106))
    if node == 49:
        if face == 't':
            return _chord_geo((2283.4, 2531.5), (2383.1, 2546.7), (0.148, 0.989))
        if face == 'b':
            return _chord_geo((2265.2, 2699.0), (2371.1, 2699.0), (0.0, -1.0))
        if face == 'r':
            return _chord_geo((2371.1, 2699.0), (2383.1, 2546.7), (-0.994, 0.079))
        if face == 'l':
            return _chord_geo((2283.4, 2531.5), (2265.2, 2699.0), (0.997, 0.079))
    return None


def arc_faces(poly):
    cx, cy = ARC_C
    n = len(poly)
    radii = [math.hypot(p[0] - cx, p[1] - cy) for p in poly]
    rad_edges = []
    arc_pts = {'o': [], 'i': []}
    for i in range(n):
        a, b = poly[i], poly[(i + 1) % n]
        L = math.hypot(b[0] - a[0], b[1] - a[1])
        if L > 80.0:
            ra, rb = radii[i], radii[(i + 1) % n]
            if ra <= rb:
                inner, outer = a, b
            else:
                inner, outer = b, a
            aa = math.atan2(cy - a[1], cx - a[0])
            ab = math.atan2(cy - b[1], cx - b[0])
            rad_edges.append({'key': min(aa, ab), 'alpha': (aa + ab) * 0.5,
                              'inner': inner, 'outer': outer})
        else:
            rmid = 0.5 * (radii[i] + radii[(i + 1) % n])
            key = 'o' if rmid > 1280.0 else 'i'
            arc_pts[key].extend([a, b])
    arcs = {}
    for key in ('o', 'i'):
        pts = arc_pts[key]
        if not pts:
            arcs[key] = None
            continue
        al = [math.atan2(cy - p[1], cx - p[0]) for p in pts]
        rs = [math.hypot(p[0] - cx, p[1] - cy) for p in pts]
        arcs[key] = {'a0': min(al), 'a1': max(al), 'R': sum(rs) / len(rs)}
    rad_edges.sort(key=lambda d: d['key'])
    arcs['rads'] = rad_edges
    return arcs


def arc_pt(R, alpha):
    return (ARC_C[0] - R * math.cos(alpha), ARC_C[1] - R * math.sin(alpha))


# ---------------------------------------------------------------------------------------------
# Marks (room labels) placement
# ---------------------------------------------------------------------------------------------
def mark_rel_rect(number, area, print_mode):
    size = DIGIT_SIZE
    nw = text_width(number, size, MARK_TRACK)
    if print_mode or not area:
        return (-nw * 0.5 - 2.5, -12.5, nw * 0.5 + 2.5, 12.5)
    aw = text_width(comma_num(area), size, MARK_TRACK)
    rule_w = max(nw, aw) + 2.0 * MARK_RULE_PAD
    half = rule_w * 0.5 + 2.5
    return (-half, -26.5, half, 29.0)


def build_mark(cx, cy, number, area, print_mode, prof):
    """Vector paths for one inventory mark (screen: number/rule/area; print: number).

    White exclusion masks are NOT emitted here: they live in the separate `masks` layer
    right after the grid (see compute_layout / build_svg).
    """
    size = DIGIT_SIZE
    out = []
    if print_mode or not area:
        t = text_item(number, cx, cy, size, 0.0, MARK_TRACK, TEXT_DIGIT)
        out.append('<path d="%s" fill="none" stroke="%s" stroke-width="%s" stroke-linecap="round" '
                   'stroke-linejoin="round"/>' % (t['d'], INK, fmt_w(TEXT_DIGIT)))
        return out, {'number': t}
    nw = text_width(number, size, MARK_TRACK)
    aw = text_width(comma_num(area), size, MARK_TRACK)
    rule_w = max(nw, aw) + 2.0 * MARK_RULE_PAD
    tn = text_item(number, cx, cy - 14.5, size, 0.0, MARK_TRACK, TEXT_DIGIT)
    ta = text_item(comma_num(area), cx, cy + 14.5, size, 0.0, MARK_TRACK, TEXT_DIGIT)
    out.append('<path d="%s" fill="none" stroke="%s" stroke-width="%s" stroke-linecap="round" '
               'stroke-linejoin="round"/>' % (tn['d'], INK, fmt_w(TEXT_DIGIT)))
    out.append('<path d="%s" fill="none" stroke="%s" stroke-width="%s" stroke-linecap="butt"/>'
               % (seg_d(cx - rule_w * 0.5, cy, cx + rule_w * 0.5, cy), INK, fmt_w(prof['thin'])))
    out.append('<path d="%s" fill="none" stroke="%s" stroke-width="%s" stroke-linecap="round" '
               'stroke-linejoin="round"/>' % (ta['d'], INK, fmt_w(TEXT_DIGIT)))
    return out, {'number': tn, 'area': ta}


def _candidate_offsets(limit_x=60, limit_y=60, step=4):
    pts = [(0, 0)]
    r = step
    while r <= max(limit_x, limit_y):
        ring = []
        for dx in range(-r, r + 1, step):
            ring.append((dx, -r))
            ring.append((dx, r))
        for dy in range(-r + step, r, step):
            ring.append((-r, dy))
            ring.append((r, dy))
        ring.sort(key=lambda d: d[0] * d[0] + d[1] * d[1])
        pts.extend(ring)
        r += step
    return pts


def find_place(rel_rect, poly, prefer, ctx, box_pad=4.0, seg_pad=3.0, margin=4.0,
               avoid_rooms=False, retreat_stair=False, offsets=None):
    """Find the first collision-free centre near `prefer` inside `poly`."""
    pcx, pcy = prefer
    for dx, dy in (offsets if offsets is not None else _candidate_offsets()):
        cx, cy = pcx + dx, pcy + dy
        rect = (cx + rel_rect[0], cy + rel_rect[1], cx + rel_rect[2], cy + rel_rect[3])
        if not _rect_inside_poly(rect, poly, margin):
            continue
        if ctx.box_hit(rect, box_pad):
            continue
        if ctx.wall_hit(rect):
            continue
        if ctx.seg_hit(rect, seg_pad):
            continue
        if ctx.lines_hit_rect(rect, 1.5):
            continue
        if avoid_rooms and ctx.room_idx.contains(cx, cy):
            continue
        if retreat_stair and ctx.stair_idx.contains(cx, cy):
            continue
        return (cx, cy, rect)
    return None


# ---------------------------------------------------------------------------------------------
# Academic room labels (p9: room.name from interiors/120.json, primary inscription)
# ---------------------------------------------------------------------------------------------
def academic_size(name):
    return M.academic_size(name)


def academic_text_item(name, cx, cy, size, weight):
    """Stroke path + bbox for one academic room name centred at (cx, cy) (cap-height box)."""
    return text_item(name, cx, cy, size, 0.0, ACADEMIC_TRACK, weight)


def academic_block_rel(name, size, weight, mark, print_mode):
    """Relative geometry of the academic name with the optional legacy fraction below it.

    Returns rel rects for collision tests (block centre at 0,0) and vertical offsets of the
    academic anchor (dy_a) and fraction centre (dy_f) from that block centre.
    """
    probe = text_item(name, 0.0, 0.0, size, 0.0, ACADEMIC_TRACK, weight)
    ab = probe['bbox']
    a_rect0 = _inflate_rect(ab, 2.0)
    if not mark or mark.get('number') is None:
        return {'rel': a_rect0, 'acad_rel': a_rect0, 'frac_rel': None,
                'dy_a': 0.0, 'dy_f': None}
    fr = mark_rel_rect(mark['number'], mark['area'], print_mode)
    dy_f = ab[3] + ACADEMIC_GAP - fr[1]
    shift = -0.5 * (ab[1] + dy_f + fr[3])
    dy_a = shift
    dy_f += shift
    a_rect = _move_rect(a_rect0, 0.0, dy_a)
    f_rect = _move_rect(fr, 0.0, dy_f)
    union = (min(a_rect[0], f_rect[0]), min(a_rect[1], f_rect[1]),
             max(a_rect[2], f_rect[2]), max(a_rect[3], f_rect[3]))
    return {'rel': union, 'acad_rel': a_rect, 'frac_rel': f_rect,
            'dy_a': dy_a, 'dy_f': dy_f}


def _room_prefer(room):
    poly = room['polygon']
    c = room.get('center')
    if c and point_in_poly(c[0], c[1], poly):
        return (float(c[0]), float(c[1]))
    return area_centroid(poly)


def _place_block_in_room(rel, poly, pref, ctx):
    """Place a label block near the room centre: tight->wide search, then relaxed paddings."""
    attempts = (
        (4.0, 3.0, 5.0, None),
        (4.0, 3.0, 5.0, _candidate_offsets(96, 96, 4)),
        (2.5, 1.5, 1.5, _candidate_offsets(180, 180, 3)),
    )
    for box_pad, seg_pad, margin, offsets in attempts:
        res = find_place(rel, poly, pref, ctx, box_pad=box_pad, seg_pad=seg_pad, margin=margin,
                         offsets=offsets)
        if res is not None:
            return res
    return None


def place_academic(doc, ctx, print_mode, prof, weight):
    """Place every room.name as the primary label; legacy fraction below when still valid.

    Returns (academic, marks, warnings, dropped_fractions).  The academic name is never
    dropped: if the paired fraction does not fit, the fraction is dropped instead.
    """
    placed = []
    marks = []
    warnings = []
    dropped = []
    for r in doc['rooms']:
        name = str(r.get('name') or '').strip()
        if not name:
            continue
        node = r.get('node')
        if node is None:
            warnings.append('academic label %s has no nodeId' % name)
            continue
        for ch in name:
            if ch != ' ' and ch not in G.CHARS:
                raise ValueError('academic label %r: unsupported glyph %r' % (name, ch))
        poly = r['polygon']
        size = academic_size(name)
        mark = M.ROOM_MARKS.get(node)
        if mark is not None and mark.get('number') is None:
            mark = None
        pref = _room_prefer(r)
        block = academic_block_rel(name, size, weight, mark, print_mode)
        used_mark = mark is not None
        res = _place_block_in_room(block['rel'], poly, pref, ctx)
        if res is None and mark is not None:
            used_mark = False
            block = academic_block_rel(name, size, weight, None, print_mode)
            res = _place_block_in_room(block['rel'], poly, pref, ctx)
            if res is not None:
                dropped.append({'name': name, 'number': mark['number']})
        if res is None:
            cx, cy = pref
            rect = _move_rect(block['rel'], cx, cy)
            warnings.append('academic label %s has no collision-free place' % name)
            res = (cx, cy, rect)
        cx, cy, _ = res
        ax, ay = cx, cy + block['dy_a']
        t = academic_text_item(name, ax, ay, size, weight)
        ac_rect = _inflate_rect(t['bbox'], 2.0)
        entry = {'name': name, 'node': node, 'cx': ax, 'cy': ay, 'size': size,
                 'weight': weight, 'item': t, 'bbox': t['bbox'], 'rect': ac_rect,
                 'mask_rect': _inflate_rect(t['bbox'], MASK_PAD),
                 'has_fraction': False, 'fraction_dropped': bool(mark is not None and not used_mark)}
        ctx.add_box(ac_rect, 'academic:' + name)
        if used_mark:
            fcx, fcy = cx, cy + block['dy_f']
            f_rect = _move_rect(block['frac_rel'], cx, cy)
            parts, items = build_mark(fcx, fcy, mark['number'], mark['area'], print_mode, prof)
            ctx.add_box(f_rect, 'mark:' + str(mark['number']))
            marks.append({'key': 'u%d' % node, 'cx': fcx, 'cy': fcy, 'rect': f_rect,
                          'mask': f_rect, 'mask_rect': _inflate_rect(f_rect, 3.0),
                          'parts': parts, 'number': mark['number'], 'area': mark['area'],
                          'has_area': mark['area'] is not None, 'academic': name})
            entry['has_fraction'] = True
        placed.append(entry)
    return placed, marks, warnings, dropped


# ---------------------------------------------------------------------------------------------
# Dimension solving
# ---------------------------------------------------------------------------------------------
def _dim_value(value, print_mode):
    return mm_num(value) if print_mode else comma_num(value)


def _dim_text_candidate(value_str, center, rot, ctx, poly, box_pad=3.0):
    t = text_item(value_str, center[0], center[1], DIM_SIZE, rot, DIM_TRACK, TEXT_DIM)
    rect = t['bbox']
    if ctx.box_hit(rect, box_pad):
        return None
    if ctx.wall_hit(rect):
        return None
    if ctx.seg_hit(rect, 2.0):
        return None
    if poly is not None and not _rect_inside_poly(rect, poly, 0.8):
        return None
    return t


def _tick_seg(center, along, inward, half=4.2):
    # 45-degree tick relative to the dimension line
    dx = (along[0] + inward[0]) * 0.70710678
    dy = (along[1] + inward[1]) * 0.70710678
    return (center[0] - dx * half, center[1] - dy * half,
            center[0] + dx * half, center[1] + dy * half)


def solve_straight_dim(spec, ctx, prof, print_mode):
    """Face-parallel dimension record (text + optional thin dim line with 45-deg ticks)."""
    val = _dim_value(spec['value'], print_mode)
    value_str = val
    p1, p2 = spec['p1'], spec['p2']
    inward = spec['inward']
    poly = spec.get('poly')
    L = math.hypot(p2[0] - p1[0], p2[1] - p1[1])
    if L < 12.0:
        return None
    along = ((p2[0] - p1[0]) / L, (p2[1] - p1[1]) / L)
    mid = (0.5 * (p1[0] + p2[0]), 0.5 * (p1[1] + p2[1]))
    tw = text_width(value_str, DIM_SIZE, DIM_TRACK)
    rot = readable_angle(math.degrees(math.atan2(along[1], along[0])))
    allow_line = bool(spec.get('allow_line', True)) and L >= max(200.0, tw + 46.0)
    styles = ['line', 'text'] if allow_line else ['text']
    max_shift = max(0.0, (L - tw) * 0.5 - 4.0)
    shifts = [0.0]
    k = 8.0
    while k <= max_shift + 1e-6:
        shifts.extend([-k, k])
        k += 8.0
    for style in styles:
        if style == 'line':
            combos = [(DIM_NEAR_TEXT, 0.0)]
        else:
            combos = [(off, 0.0) for off in (18.0, 21.0, 24.0, 26.0)]
        for near, _ in combos:
            perp = near + DIM_SIZE * 0.5
            for sh in shifts:
                center = (mid[0] + along[0] * sh + inward[0] * perp,
                          mid[1] + along[1] * sh + inward[1] * perp)
                t = _dim_text_candidate(value_str, center, rot, ctx, poly)
                if t is None:
                    continue
                if style == 'text':
                    ctx.add_box(t['bbox'], spec.get('owner', 'dim'))
                    return {'text': t, 'segs': [], 'value': value_str, 'style': 'text',
                            'tag': spec.get('tag', '')}
                # line style
                off = DIM_LINE_OFF
                f1 = (p1[0] + inward[0] * off, p1[1] + inward[1] * off)
                f2 = (p2[0] + inward[0] * off, p2[1] + inward[1] * off)
                e1 = (p1[0] + inward[0] * (off + 2.0), p1[1] + inward[1] * (off + 2.0))
                e2 = (p2[0] + inward[0] * (off + 2.0), p2[1] + inward[1] * (off + 2.0))
                tick1 = _tick_seg(f1, along, inward)
                tick2 = _tick_seg(f2, along, inward)
                segs = [(f1[0], f1[1], f2[0], f2[1]),
                        (p1[0], p1[1], e1[0], e1[1]),
                        (p2[0], p2[1], e2[0], e2[1]),
                        tick1, tick2]
                # line must sit inside the room/free spot
                ok = True
                for px, py in (f1, f2, ((f1[0] + f2[0]) * 0.5, (f1[1] + f2[1]) * 0.5)):
                    if poly is not None and not point_in_poly(px, py, poly):
                        ok = False
                        break
                    if ctx.wall_idx.contains(px, py):
                        ok = False
                        break
                if not ok:
                    continue
                # keep the dim line off the labels / texts and other dim lines
                if ctx.boxes_line_hit((f1[0], f1[1], f2[0], f2[1]), 1.0):
                    continue
                if ctx.lines_conflict(segs):
                    continue
                # ticks/extension lines must not run through labels
                bad = False
                for sg in segs[1:]:
                    if ctx.boxes_line_hit(sg, 1.0):
                        bad = True
                        break
                if bad:
                    continue
                ctx.add_lines(segs, spec.get('tag', 'dim'))
                ctx.add_box(t['bbox'], spec.get('owner', 'dim'))
                return {'text': t, 'segs': segs, 'value': value_str, 'style': 'line',
                        'tag': spec.get('tag', '')}
    return None


def solve_cross_dim(spec, ctx, prof, print_mode):
    """Free-space width dimension: dimension line directly between two faces + ticks."""
    val = _dim_value(spec['value'], print_mode)
    p1, p2 = spec['p1'], spec['p2']
    poly = spec.get('poly')
    L = math.hypot(p2[0] - p1[0], p2[1] - p1[1])
    if L < 12.0:
        return None
    along = ((p2[0] - p1[0]) / L, (p2[1] - p1[1]) / L)
    mid = (0.5 * (p1[0] + p2[0]), 0.5 * (p1[1] + p2[1]))
    side = spec['text_side']
    rot = readable_angle(math.degrees(math.atan2(along[1], along[0])))
    tw = text_width(val, DIM_SIZE, DIM_TRACK)
    for use_side in (side, (-side[0], -side[1])):
        for sh in (0.0, -10.0, 10.0, -20.0, 20.0):
            center = (mid[0] + along[0] * sh + use_side[0] * (4.0 + DIM_SIZE * 0.5),
                      mid[1] + along[1] * sh + use_side[1] * (4.0 + DIM_SIZE * 0.5))
            t = _dim_text_candidate(val, center, rot, ctx, poly)
            if t is None:
                continue
            inward = use_side
            tick1 = _tick_seg(p1, along, inward)
            tick2 = _tick_seg(p2, along, inward)
            segs = [(p1[0], p1[1], p2[0], p2[1]), tick1, tick2]
            ok = True
            for tt in (0.12, 0.5, 0.88):
                px = p1[0] + (p2[0] - p1[0]) * tt
                py = p1[1] + (p2[1] - p1[1]) * tt
                if poly is not None and not point_in_poly(px, py, poly):
                    ok = False
                    break
                if ctx.wall_idx.contains(px, py):
                    ok = False
                    break
            if not ok:
                continue
            if ctx.boxes_line_hit((p1[0], p1[1], p2[0], p2[1]), 1.0):
                continue
            if ctx.lines_conflict(segs):
                continue
            ctx.add_lines(segs, spec.get('tag', 'dim'))
            ctx.add_box(t['bbox'], spec.get('owner', 'dim'))
            return {'text': t, 'segs': segs, 'value': val, 'style': 'line',
                    'tag': spec.get('tag', '')}
    return None


def solve_free_line_dim(spec, ctx, prof, print_mode):
    val = _dim_value(spec['value'], print_mode)
    p1, p2 = spec['p1'], spec['p2']
    poly = spec.get('poly')
    side = spec['text_side']
    L = math.hypot(p2[0] - p1[0], p2[1] - p1[1])
    along = ((p2[0] - p1[0]) / L, (p2[1] - p1[1]) / L)
    mid = (0.5 * (p1[0] + p2[0]), 0.5 * (p1[1] + p2[1]))
    rot = readable_angle(math.degrees(math.atan2(along[1], along[0])))
    tw = text_width(val, DIM_SIZE, DIM_TRACK)
    for use_side in (side, (-side[0], -side[1])):
        for sh in (0.0, -8.0, 8.0, -16.0, 16.0):
            center = (mid[0] + along[0] * sh + use_side[0] * (4.0 + DIM_SIZE * 0.5),
                      mid[1] + along[1] * sh + use_side[1] * (4.0 + DIM_SIZE * 0.5))
            t = _dim_text_candidate(val, center, rot, ctx, poly)
            if t is None:
                continue
            tick1 = _tick_seg(p1, along, use_side)
            tick2 = _tick_seg(p2, along, use_side)
            segs = [(p1[0], p1[1], p2[0], p2[1]), tick1, tick2]
            if ctx.boxes_line_hit((p1[0], p1[1], p2[0], p2[1]), 1.0):
                continue
            if ctx.lines_conflict(segs):
                continue
            ctx.add_lines(segs, spec.get('tag', 'dim'))
            ctx.add_box(t['bbox'], spec.get('owner', 'dim'))
            return {'text': t, 'segs': segs, 'value': val, 'style': 'line',
                    'tag': spec.get('tag', '')}
    return None


def solve_text_dim(spec, ctx, prof, print_mode):
    val = _dim_value(spec['value'], print_mode)
    poly = spec.get('poly')
    cx, cy = spec['center']
    rot = spec.get('rot', 0.0)
    for dx, dy in [(0, 0)] + [(d * 4, 0) for d in (-1, 1, -2, 2)] + [(0, d * 4) for d in (-1, 1)]:
        t = _dim_text_candidate(val, (cx + dx, cy + dy), rot, ctx, poly)
        if t is not None:
            ctx.add_box(t['bbox'], spec.get('owner', 'dim'))
            return {'text': t, 'segs': [], 'value': val, 'style': 'text',
                    'tag': spec.get('tag', '')}
    return None


def _arc_polyline(R, a0, a1, n=18):
    return [arc_pt(R, a0 + (a1 - a0) * i / float(n)) for i in range(n + 1)]


def solve_arc_dim(spec, ctx, prof, print_mode):
    val = _dim_value(spec['value'], print_mode)
    face = spec['face']
    poly = spec['poly']
    arcs = spec['arcs']
    allow_line = True
    tw = text_width(val, DIM_SIZE, DIM_TRACK)
    if face in ('o', 'i'):
        arc = arcs.get(face)
        if not arc:
            return None
        a0, a1, Rf = arc['a0'], arc['a1'], arc['R']
        am = 0.5 * (a0 + a1)
        if face == 'o':
            sgn = -1.0
            Rdim = Rf - DIM_LINE_OFF
            Rcenter = Rf - (DIM_NEAR_TEXT + DIM_SIZE * 0.5)
        else:
            sgn = 1.0
            Rdim = Rf + DIM_LINE_OFF
            Rcenter = Rf + (DIM_NEAR_TEXT + DIM_SIZE * 0.5)
        tangent_deg = math.degrees(am) - 90.0
        rot = readable_angle(tangent_deg)
        # text-only candidates at hand-placed offsets 18,21,24,26 (near edge), with small angular shift
        arc_len = abs(a1 - a0) * Rf
        max_shift = max(0.0, (arc_len - tw) * 0.5 - 4.0)
        shifts = [0.0, -6.0, 6.0, -12.0, 12.0]
        for style in (['line', 'text'] if allow_line and arc_len >= max(150.0, tw + 44.0) else ['text']):
            offsets = [DIM_NEAR_TEXT + DIM_SIZE * 0.5] if style == 'line' else \
                [o + DIM_SIZE * 0.5 for o in (18.0, 21.0, 24.0, 26.0)]
            for rcenter in offsets:
                # rcenter here is radial distance from face to text centre
                if face == 'o':
                    Rt = Rf - rcenter
                else:
                    Rt = Rf + rcenter
                for sh in shifts:
                    dam = sh / max(Rf, 1.0)
                    p = arc_pt(Rt, am + dam)
                    t = _dim_text_candidate(val, p, rot, ctx, poly)
                    if t is None:
                        continue
                    if style == 'text':
                        ctx.add_box(t['bbox'], spec.get('owner', 'dim'))
                        return {'text': t, 'segs': [], 'value': val, 'style': 'text',
                                'tag': spec.get('tag', '')}
                    line_pts = _arc_polyline(Rdim, a0 + dam, a1 + dam)
                    f0, f1 = line_pts[0], line_pts[-1]
                    # radial extension lines
                    if face == 'o':
                        e0 = arc_pt(Rdim - 2.0, a0 + dam)
                        e1 = arc_pt(Rdim - 2.0, a1 + dam)
                        face0 = arc_pt(Rf, a0 + dam)
                        face1 = arc_pt(Rf, a1 + dam)
                    else:
                        e0 = arc_pt(Rdim + 2.0, a0 + dam)
                        e1 = arc_pt(Rdim + 2.0, a1 + dam)
                        face0 = arc_pt(Rf, a0 + dam)
                        face1 = arc_pt(Rf, a1 + dam)
                    # tangent at ends, tick at 45 deg to tangent
                    segs = []
                    for i in range(len(line_pts) - 1):
                        segs.append((line_pts[i][0], line_pts[i][1], line_pts[i + 1][0], line_pts[i + 1][1]))
                    segs.append((face0[0], face0[1], e0[0], e0[1]))
                    segs.append((face1[0], face1[1], e1[0], e1[1]))
                    for (fp, ang) in ((f0, a0 + dam), (f1, a1 + dam)):
                        tx, ty = math.sin(ang), -math.cos(ang)
                        rx, ry = -math.cos(ang), -math.sin(ang)
                        if face == 'o':
                            rx, ry = -rx, -ry
                        dx = (tx + rx) * 0.70710678
                        dy = (ty + ry) * 0.70710678
                        segs.append((fp[0] - dx * 4.2, fp[1] - dy * 4.2, fp[0] + dx * 4.2, fp[1] + dy * 4.2))
                    ok = True
                    for px, py in line_pts:
                        if not point_in_poly(px, py, poly) or ctx.wall_idx.contains(px, py):
                            ok = False
                            break
                    if not ok:
                        continue
                    if ctx.boxes_line_hit((f0[0], f0[1], f1[0], f1[1]), 1.0):
                        continue
                    if ctx.lines_conflict(segs):
                        continue
                    bad = False
                    for sg in segs[len(line_pts) - 1:]:
                        if ctx.boxes_line_hit(sg, 1.0):
                            bad = True
                            break
                    if bad:
                        continue
                    ctx.add_lines(segs, spec.get('tag', 'dim'))
                    ctx.add_box(t['bbox'], spec.get('owner', 'dim'))
                    return {'text': t, 'segs': segs, 'value': val, 'style': 'line',
                            'tag': spec.get('tag', '')}
        return None
    if face in ('a', 'z'):
        rads = arcs.get('rads') or []
        idx = 0 if face == 'a' else 1
        if len(rads) <= idx:
            return None
        re = rads[idx]
        inner, outer = re['inner'], re['outer']
        dx, dy = outer[0] - inner[0], outer[1] - inner[1]
        L = math.hypot(dx, dy)
        along = (dx / L, dy / L)
        # inward normal toward room centroid
        cx, cy = area_centroid(poly)
        mid = (0.5 * (inner[0] + outer[0]), 0.5 * (inner[1] + outer[1]))
        nx, ny = -dy / L, dx / L
        if nx * (cx - mid[0]) + ny * (cy - mid[1]) < 0:
            nx, ny = -nx, -ny
        inward = (nx, ny)
        rot = readable_angle(math.degrees(math.atan2(dy, dx)))
        allow_line = L >= 260.0
        max_shift = max(0.0, (L - tw) * 0.5 - 4.0)
        shifts = [0.0, -8.0, 8.0, -16.0, 16.0]
        for style in (['line', 'text'] if allow_line else ['text']):
            offsets = [DIM_NEAR_TEXT + DIM_SIZE * 0.5] if style == 'line' else \
                [o + DIM_SIZE * 0.5 for o in (18.0, 21.0, 24.0, 26.0)]
            for perp in offsets:
                for sh in shifts:
                    center = (mid[0] + along[0] * sh + inward[0] * perp,
                              mid[1] + along[1] * sh + inward[1] * perp)
                    t = _dim_text_candidate(val, center, rot, ctx, poly)
                    if t is None:
                        continue
                    if style == 'text':
                        ctx.add_box(t['bbox'], spec.get('owner', 'dim'))
                        return {'text': t, 'segs': [], 'value': val, 'style': 'text',
                                'tag': spec.get('tag', '')}
                    off = DIM_LINE_OFF
                    f1 = (inner[0] + inward[0] * off, inner[1] + inward[1] * off)
                    f2 = (outer[0] + inward[0] * off, outer[1] + inward[1] * off)
                    e1 = (inner[0] + inward[0] * (off + 2.0), inner[1] + inward[1] * (off + 2.0))
                    e2 = (outer[0] + inward[0] * (off + 2.0), outer[1] + inward[1] * (off + 2.0))
                    segs = [(f1[0], f1[1], f2[0], f2[1]),
                            (inner[0], inner[1], e1[0], e1[1]),
                            (outer[0], outer[1], e2[0], e2[1]),
                            _tick_seg(f1, along, inward), _tick_seg(f2, along, inward)]
                    ok = True
                    for px, py in (f1, f2, ((f1[0] + f2[0]) * 0.5, (f1[1] + f2[1]) * 0.5)):
                        if not point_in_poly(px, py, poly) or ctx.wall_idx.contains(px, py):
                            ok = False
                            break
                    if not ok:
                        continue
                    if ctx.boxes_line_hit((f1[0], f1[1], f2[0], f2[1]), 1.0):
                        continue
                    if ctx.lines_conflict(segs):
                        continue
                    bada = False
                    for sg in segs[1:]:
                        if ctx.boxes_line_hit(sg, 1.0):
                            bada = True
                            break
                    if bada:
                        continue
                    ctx.add_lines(segs, spec.get('tag', 'dim'))
                    ctx.add_box(t['bbox'], spec.get('owner', 'dim'))
                    return {'text': t, 'segs': segs, 'value': val, 'style': 'line',
                            'tag': spec.get('tag', '')}
        return None
    return None


# ---------------------------------------------------------------------------------------------
# Free-space dimensions (spec line 86) and landing letters
# ---------------------------------------------------------------------------------------------
def _free(doc, role, zone=None):
    for f in doc['free']:
        if f['role'] == role and (zone is None or f['zone'] == zone):
            return f['polygon']
    return None


def _poly_x_at_y(poly, y):
    """Intersections of a horizontal line with a polygon -> sorted x list."""
    xs = []
    n = len(poly)
    for i in range(n):
        a, b = poly[i], poly[(i + 1) % n]
        if (a[1] > y) != (b[1] > y):
            t = (y - a[1]) / (b[1] - a[1])
            xs.append(a[0] + t * (b[0] - a[0]))
    return sorted(xs)


def _face_segment_from_poly(poly, p1, p2):
    """Inward unit normal for edge p1->p2 pointing to polygon centroid."""
    cx, cy = area_centroid(poly)
    dx, dy = p2[0] - p1[0], p2[1] - p1[1]
    L = math.hypot(dx, dy)
    nx, ny = -dy / L, dx / L
    mx, my = (p1[0] + p2[0]) * 0.5, (p1[1] + p2[1]) * 0.5
    if nx * (cx - mx) + ny * (cy - my) < 0:
        nx, ny = -nx, -ny
    return (nx, ny)


def build_free_dim_specs(doc, print_mode):
    specs = []
    V = M.FREE_DIM_VALUES
    corr_w = _free(doc, 'corridor', 'west')
    corr_low = _free(doc, 'corridor', 'lower')
    hall_low = _free(doc, 'hall', 'lower')
    stair_v = _free(doc, 'stair_V', 'lower')
    stair_b = _free(doc, 'stair_B', 'west')
    stair_d = _free(doc, 'hall_D', 'east')
    hall_i = _free(doc, 'hall_I', 'east')

    def owner(tag):
        return 'free_dim:' + tag

    def base(tag):
        return {'tag': tag, 'owner': owner(tag), 'value': V[tag]}

    # corridor widths at A / before B + long wall (guarded: free polygons may be edited)
    if corr_w is not None:
        for tag, y in (('corr_A_width', 900.0), ('before_B_1', 2450.0), ('before_B_2', 2610.0)):
            xs = _poly_x_at_y(corr_w, y)
            if len(xs) >= 2:
                s = base(tag)
                s.update({'type': 'cross', 'p1': (xs[0], y), 'p2': (xs[-1], y),
                          'text_side': (0.0, -1.0), 'poly': corr_w})
                specs.append(s)
        # hall_B_width / below_u18 / corner dims (corner hall 50/90.6) were removed in p9:
        # that corner contour is merged into Столовая (u16), so its records are not valid here.
        # along the long east wall of the west gallery (24.15 m = 973 px span, centred)
        if len(corr_w) >= 3:
            A = corr_w[1]
            B = corr_w[2]
            Ledge = math.hypot(B[0] - A[0], B[1] - A[1])
            if Ledge > 1.0:
                d = ((B[0] - A[0]) / Ledge, (B[1] - A[1]) / Ledge)
                span = 24.15 * doc['unit']
                t0 = (Ledge - span) * 0.5 / Ledge
                t1 = (Ledge + span) * 0.5 / Ledge
                q1 = (A[0] + (B[0] - A[0]) * t0, A[1] + (B[1] - A[1]) * t0)
                q2 = (A[0] + (B[0] - A[0]) * t1, A[1] + (B[1] - A[1]) * t1)
                inward = (-d[1], d[0])
                if inward[0] > 0:
                    inward = (-inward[0], -inward[1])
                if point_in_poly(q1[0] + inward[0] * 20, q1[1] + inward[1] * 20, corr_w):
                    s = base('long_wall')
                    s.update({'type': 'straight', 'p1': q1, 'p2': q2, 'inward': inward,
                              'poly': corr_w, 'allow_line': True})
                    specs.append(s)
    # horizontal gallery (lower): 33.09 along bottom, 2.94 across width at right end
    if corr_low is not None:
        s = base('lower_gallery_len')
        s.update({'type': 'straight', 'p1': (815.0, 3099.5), 'p2': (1880.0, 3099.5),
                  'inward': (0.0, -1.0), 'poly': corr_low, 'allow_line': True})
        specs.append(s)
        s = base('lower_gallery_w')
        s.update({'type': 'cross', 'p1': (1902.0, 2982.5), 'p2': (1902.0, 3099.5),
                  'text_side': (-1.0, 0.0), 'poly': corr_low})
        specs.append(s)
    # landing below stair V (hall lower): t/b/l/r
    if hall_low is not None:
        for tag, a, b in (('landing_top', (1915.0, 2914.5), (2369.5, 2914.5)),
                          ('landing_bottom', (1915.0, 3099.5), (2369.5, 3099.5)),
                          ('landing_left', (1915.0, 2914.5), (1915.0, 3099.5)),
                          ('landing_right', (2369.5, 2914.5), (2369.5, 3099.5))):
            inw = _face_segment_from_poly(hall_low, a, b)
            s = base(tag)
            s.update({'type': 'straight', 'p1': a, 'p2': b, 'inward': inw, 'poly': hall_low,
                      'allow_line': True})
            specs.append(s)
    # stair V: left 4.07 (line + text), bottom 7.50 (text in right landing)
    if stair_v is not None:
        s = base('stairV_left')
        s.update({'type': 'straight', 'p1': (1923.5, 2721.0), 'p2': (1923.5, 2897.5),
                  'inward': (1.0, 0.0), 'poly': stair_v, 'allow_line': False})
        specs.append(s)
        s = base('stairV_bottom')
        s.update({'type': 'text', 'center': (2172.0, 2871.0), 'rot': 0.0, 'poly': stair_v})
        specs.append(s)
    # stair B width 4.03 across the lower landing
    if stair_b is not None:
        s = base('stairB_width')
        s.update({'type': 'cross', 'p1': (613.4, 2852.0), 'p2': (787.0, 2852.0),
                  'text_side': (0.0, 1.0), 'poly': stair_b})
        specs.append(s)
    # hall I: 8.35 horizontal, 8.18 vertical (free lines in the upper/left part)
    if hall_i is not None:
        s = base('hallI_835')
        s.update({'type': 'free_line', 'p1': (3498.0, 1302.0), 'p2': (3834.5, 1302.0),
                  'text_side': (0.0, 1.0), 'poly': hall_i})
        specs.append(s)
        s = base('hallI_818')
        s.update({'type': 'free_line', 'p1': (3498.0, 1302.0), 'p2': (3498.0, 1632.0),
                  'text_side': (1.0, 0.0), 'poly': hall_i})
        specs.append(s)
    # stair D: left 3.07 vertical, bottom 7.99 horizontal in the left landing
    if stair_d is not None:
        s = base('stairD_left')
        s.update({'type': 'text', 'center': (3357.0, 58.0), 'rot': -90.0, 'poly': stair_d})
        specs.append(s)
        s = base('stairD_bottom')
        s.update({'type': 'text', 'center': (3370.0, 120.5), 'rot': 0.0, 'poly': stair_d})
        specs.append(s)
    return specs


LETTER_SPECS = [
    # letter, role, zone, preferred centre, size
    ('А', 'stair_A', 'west', (736.0, 793.0), 29.0),
    ('Б', 'stair_B', 'west', (700.0, 2906.0), 29.0),
    ('В', 'stair_V', 'lower', (2170.0, 2818.0), 29.0),
    ('I', 'hall_I', 'east', (3259.0, 1459.0), 29.0),
    ('Д', 'hall_D', 'east', (3382.0, 82.0), 28.0),
]


def place_letters(doc, ctx, extra_labels=None):
    placed = []
    warnings = []
    specs = []
    if extra_labels:
        for raw_spec in extra_labels:
            text, x, y, size = normalize_label_spec(raw_spec)
            poly = None
            for role in ('stair_A', 'stair_B', 'stair_V', 'hall_I', 'hall_D'):
                for f in doc['free']:
                    if f['role'] == role and point_in_poly(x, y, f['polygon']):
                        poly = f['polygon']
                        break
                if poly is not None:
                    break
            specs.append((text, poly, (x, y), size))
    else:
        for text, role, zone, pref, size in LETTER_SPECS:
            poly = _free(doc, role, zone)
            if poly is None:
                poly = _free(doc, role)
            specs.append((text, poly, pref, size))
    for text, poly, pref, size in specs:
        probe = text_item(text, pref[0], pref[1], size, 0.0, 0.085, TEXT_LETTER)
        bx = probe['bbox']
        rel = (bx[0] - pref[0] - 2.0, bx[1] - pref[1] - 2.0, bx[2] - pref[0] + 2.0, bx[3] - pref[1] + 2.0)
        if poly is None:
            # fall back to a small search in all free polygons
            found = None
            for f in doc['free']:
                if f['role'] == 'threshold':
                    continue
                res = find_place(rel, f['polygon'], pref, ctx, box_pad=5.0, seg_pad=4.0, margin=4.0,
                                 avoid_rooms=True, retreat_stair=True,
                                 offsets=_candidate_offsets(30, 30, 4))
                if res:
                    found = res
                    poly = f['polygon']
                    break
            if not found:
                warnings.append('landing letter %s not placed' % text)
                continue
        else:
            res = find_place(rel, poly, pref, ctx, box_pad=5.0, seg_pad=4.0, margin=4.0,
                             avoid_rooms=True, retreat_stair=True,
                             offsets=_candidate_offsets(28, 28, 4))
            if res is None:
                warnings.append('landing letter %s collides at preferred spot' % text)
                continue
        cx, cy, rect = res
        t = text_item(text, cx, cy, size, 0.0, 0.085, TEXT_LETTER)
        ctx.add_box(t['bbox'], 'letter:' + text)
        placed.append({'text': text, 'cx': cx, 'cy': cy, 'size': size, 'item': t,
                       'rect': rect, 'mask_rect': _inflate_rect(rect, 3.0)})
    return placed, warnings


def place_marks(doc, ctx, print_mode, prof, only_free=False, skip_free=False, skip_nodes=None):
    """Place legacy inventory fractions for rooms without an academic name, aux and free marks."""
    placed = []
    warnings = []
    skip_nodes = skip_nodes or set()
    # node rooms (old u:120:N indices; only rooms present in the source)
    for r in ([] if only_free else doc['rooms']):
        node = r.get('node')
        if node is None or node not in M.ROOM_MARKS or node in skip_nodes:
            continue
        if str(r.get('name') or '').strip():
            continue
        mark = M.ROOM_MARKS[node]
        if mark['number'] is None:
            continue
        poly = r['polygon']
        rel = mark_rel_rect(mark['number'], mark['area'], print_mode)
        c = r.get('center')
        pref = c if (c and point_in_poly(c[0], c[1], poly)) else area_centroid(poly)
        res = find_place(rel, poly, pref, ctx, box_pad=4.0, seg_pad=3.0, margin=5.0)
        if res is None:
            # tight rooms: allow a narrower clearance, search step 3 around the centre
            for pref2 in (pref, area_centroid(poly)):
                res = find_place(rel, poly, pref2, ctx, box_pad=2.5, seg_pad=1.0, margin=1.0,
                                 offsets=_candidate_offsets(90, 90, 3))
                if res is not None:
                    break
        if res is None:
            cx, cy = pref
            rect = (cx + rel[0], cy + rel[1], cx + rel[2], cy + rel[3])
            warnings.append('room mark %s (u%d) has no collision-free place' % (mark['number'], node))
            res = (cx, cy, rect)
        cx, cy, rect = res
        parts, items = build_mark(cx, cy, mark['number'], mark['area'], print_mode, prof)
        ctx.add_box(rect, 'mark:' + mark['number'])
        placed.append({'key': 'u%d' % node, 'cx': cx, 'cy': cy, 'rect': rect, 'mask': rect,
                       'mask_rect': _inflate_rect(rect, 3.0), 'parts': parts,
                       'number': mark['number'], 'area': mark['area'],
                       'has_area': mark['area'] is not None})
    # auxiliary marks (skip shaft cross / unnamed)
    for aux in ([] if only_free else M.AUX_MARKS):
        if aux.get('kind') == 'shaft_cross' or aux.get('number') is None:
            continue
        ac = aux['center']
        room = None
        best = None
        for r in doc['rooms']:
            if r.get('node') is not None:
                continue
            c = r.get('center')
            if not c:
                continue
            d = math.hypot(c[0] - ac[0], c[1] - ac[1])
            if best is None or d < best:
                best = d
                room = r
        if room is None or best > 12.0:
            warnings.append('aux mark %s has no room' % aux.get('number'))
            continue
        poly = room['polygon']
        rel = mark_rel_rect(aux['number'], aux['area'], print_mode)
        res = find_place(rel, poly, ac, ctx, box_pad=3.0, seg_pad=2.0, margin=2.0)
        if res is None:
            res = find_place(rel, poly, area_centroid(poly), ctx, box_pad=3.0, seg_pad=2.0,
                             margin=1.2, offsets=_candidate_offsets(40, 40, 4))
        if res is None:
            cx, cy = ac
            rect = (cx + rel[0], cy + rel[1], cx + rel[2], cy + rel[3])
            warnings.append('aux mark %s has no collision-free place' % aux.get('number'))
            res = (cx, cy, rect)
        cx, cy, rect = res
        parts, items = build_mark(cx, cy, aux['number'], aux['area'], print_mode, prof)
        ctx.add_box(rect, 'mark:' + aux['number'])
        placed.append({'key': 'aux:%s' % aux['number'], 'cx': cx, 'cy': cy, 'rect': rect,
                       'mask': rect, 'mask_rect': _inflate_rect(rect, 3.0), 'parts': parts,
                       'number': aux['number'], 'area': aux['area'],
                       'has_area': aux['area'] is not None})
    # free-space labels (halls, corner, arc corridor)
    for fl in ([] if skip_free else M.FREE_LABELS):
        poly = _free(doc, fl['role'], fl.get('zone'))
        if poly is None:
            warnings.append('free label %s: no polygon' % fl['id'])
            continue
        rel = mark_rel_rect(fl['number'], fl['area'], print_mode)
        pref = fl.get('prefer') or area_centroid(poly)
        if not point_in_poly(pref[0], pref[1], poly):
            pref = area_centroid(poly)
        res = find_place(rel, poly, pref, ctx, box_pad=4.0, seg_pad=3.0, margin=4.0,
                         avoid_rooms=True)
        if res is None:
            res = find_place(rel, poly, pref, ctx, box_pad=4.0, seg_pad=3.0, margin=3.0,
                             avoid_rooms=True, offsets=_candidate_offsets(160, 160, 4))
        if res is None:
            cx, cy = pref
            rect = (cx + rel[0], cy + rel[1], cx + rel[2], cy + rel[3])
            warnings.append('free label %s has no collision-free place' % fl['id'])
            res = (cx, cy, rect)
        cx, cy, rect = res
        parts, items = build_mark(cx, cy, fl['number'], fl['area'], print_mode, prof)
        ctx.add_box(rect, 'mark:' + fl['number'])
        placed.append({'key': fl['id'], 'cx': cx, 'cy': cy, 'rect': rect, 'mask': rect,
                       'mask_rect': _inflate_rect(rect, 3.0), 'parts': parts,
                       'number': fl['number'], 'area': fl['area'],
                       'has_area': fl['area'] is not None})
    return placed, warnings


# ---------------------------------------------------------------------------------------------
# Layout assembly: openings, letters, labels, dimensions, grid base, print schedule
# ---------------------------------------------------------------------------------------------
def resolve_academic_weight(weight=None):
    w = ACADEMIC_WEIGHT_DEFAULT if weight is None else float(weight)
    if not math.isfinite(w) or not (ACADEMIC_WEIGHT_MIN <= w <= ACADEMIC_WEIGHT_MAX):
        raise ValueError('academic weight %r out of range %.1f..%.1f'
                         % (weight, ACADEMIC_WEIGHT_MIN, ACADEMIC_WEIGHT_MAX))
    return w


def compute_layout(doc, print_mode=False, extra_labels=None, prof=None, academic_weight=None):
    if prof is None:
        prof = INK_PROFILES[DEFAULT_VARIANT]  # geometry/layout is independent of A/B weights
    weight = resolve_academic_weight(academic_weight)
    openings = build_openings(doc)
    details = build_details(doc)
    ctx = CollisionContext(doc, openings, details['polylines'])
    for b in details['boxes']:
        ctx.add_box(b, 'detail')
    letters, letter_warnings = place_letters(doc, ctx, extra_labels)
    free_marks, mark_warnings = place_marks(doc, ctx, print_mode, prof, only_free=True)

    # academic room names are the primary room inscription and are placed before every
    # secondary record (legacy fractions below them are part of the same block; dimensions
    # and unnamed-room fractions must avoid them).
    academic, acad_marks, acad_warnings, frac_dropped = place_academic(
        doc, ctx, print_mode, prof, weight)

    # free-space dims first (they are primary on galleries/corner/hall)
    dims = []
    skipped = []
    free_specs = build_free_dim_specs(doc, print_mode)
    for spec in free_specs:
        t = spec.get('type')
        if t == 'straight':
            res = solve_straight_dim(spec, ctx, prof, print_mode)
        elif t == 'cross':
            res = solve_cross_dim(spec, ctx, prof, print_mode)
        elif t == 'free_line':
            res = solve_free_line_dim(spec, ctx, prof, print_mode)
        elif t == 'text':
            res = solve_text_dim(spec, ctx, prof, print_mode)
        else:
            res = None
        if res is None:
            skipped.append({'id': spec.get('tag'), 'value': spec.get('value'), 'face': spec.get('type'),
                            'reason': 'collision'})
        else:
            dims.append(res)

    # room dimension records
    room_specs = []
    rooms = list(doc['rooms'])
    # node rooms
    for r in rooms:
        node = r.get('node')
        if node is None or node not in M.ROOM_MARKS:
            continue
        mark = M.ROOM_MARKS[node]
        for face, val in mark['dims']:
            spec = {'owner': 'dim:u%d:%s' % (node, face), 'tag': 'u%d:%s' % (node, face),
                    'value': val, 'poly': r['polygon'], 'room_number': mark['number']}
            if 50 <= node <= 56 and face in ('o', 'i', 'a', 'z'):
                spec.update({'type': 'arc', 'face': face, 'arcs': arc_faces(r['polygon']),
                             'priority': 400.0 if face in ('o', 'i') else 300.0})
                room_specs.append(spec)
            else:
                zone = r.get('zone')
                if node in (48, 49):
                    g = _sector_face_override(r['polygon'], node, face)
                    theta = SECTOR_THETA
                else:
                    theta = WEST_THETA if zone == 'west' else 0.0
                    g = None
                if g is None:
                    g = _face_geo_straight(r['polygon'], theta, face)
                if g is None:
                    skipped.append({'id': spec['tag'], 'value': val, 'face': face,
                                    'reason': 'no-face'})
                    continue
                spec.update({'type': 'straight', 'p1': g['p1'], 'p2': g['p2'],
                             'inward': g['inward'], 'allow_line': True, 'priority': g['span']})
                room_specs.append(spec)
    # auxiliary rooms marks dims
    for aux in M.AUX_MARKS:
        if not aux.get('dims'):
            continue
        ac = aux['center']
        room = None
        best = None
        for r in rooms:
            if r.get('node') is not None:
                continue
            c = r.get('center')
            if not c:
                continue
            d = math.hypot(c[0] - ac[0], c[1] - ac[1])
            if best is None or d < best:
                best = d
                room = r
        if room is None or best > 12.0:
            continue
        label = aux.get('number') or ('tech' if aux.get('kind') == 'tech_unnamed' else 'aux')
        for face, val in aux['dims']:
            g = _face_geo_straight(room['polygon'], 0.0, face)
            if g is None:
                skipped.append({'id': 'aux%s:%s' % (label, face), 'value': val, 'face': face,
                                'reason': 'no-face'})
                continue
            room_specs.append({'owner': 'dim:aux%s:%s' % (label, face),
                               'tag': 'aux%s:%s' % (label, face), 'value': val,
                               'poly': room['polygon'], 'type': 'straight',
                               'p1': g['p1'], 'p2': g['p2'], 'inward': g['inward'],
                               'allow_line': True, 'priority': g['span'],
                               'room_number': aux.get('number') or 'tech'})
    # larger faces first (lines on large hall / long walls get priority)
    room_specs.sort(key=lambda s: -s.get('priority', 0.0))
    for spec in room_specs:
        if spec.get('type') == 'arc':
            res = solve_arc_dim(spec, ctx, prof, print_mode)
        else:
            res = solve_straight_dim(spec, ctx, prof, print_mode)
        if res is None:
            skipped.append({'id': spec.get('tag'), 'value': spec.get('value'),
                            'face': spec.get('face', ''), 'reason': 'collision'})
        else:
            res['owner'] = spec.get('owner', '')
            res['label'] = spec.get('tag', '')
            dims.append(res)

    # remaining (unnamed) room marks are placed after the dimension records so they avoid
    # dim texts and lines; named rooms already got their legacy fraction under the name.
    named_nodes = set(a['node'] for a in academic)
    room_marks, room_mark_warnings = place_marks(doc, ctx, print_mode, prof, skip_free=True,
                                                 skip_nodes=named_nodes)
    mark_warnings = mark_warnings + room_mark_warnings
    marks = acad_marks + room_marks + free_marks

    # grid base selection avoiding all lettering boxes
    grid = choose_grid_base(ctx.boxes)

    # print extras
    schedule = None
    notes = None
    if print_mode:
        schedule = build_schedule_geometry(doc, prof, marks)
        notes = build_note_geometry(prof)

    # white exclusion masks: every letter, academic name, mark/fraction, dimension text and
    # (print) the whole explication + comment, by their extents +4..6 units.  Emitted right
    # after the grid, BEFORE stairs/details/walls/openings, so they never whiten drawing geometry.
    masks = []
    for lt in letters:
        masks.append(_inflate_rect(lt['item']['bbox'], MASK_PAD))
    for mk in marks:
        masks.append(mk['mask_rect'])
    for ac in academic:
        masks.append(ac['mask_rect'])
    for dm in dims:
        dm['mask_rect'] = _inflate_rect(dm['text']['bbox'], MASK_PAD)
        masks.append(dm['mask_rect'])
    if print_mode:
        for r in schedule.get('mask_rects', []):
            masks.append(r)
        for r in notes.get('mask_rects', []):
            masks.append(r)

    layout = {
        'openings': openings, 'details': details, 'letters': letters, 'marks': marks,
        'academic': academic, 'academic_weight': weight, 'dims': dims, 'skipped': skipped,
        'grid': grid, 'masks': masks,
        'letter_warnings': letter_warnings, 'mark_warnings': mark_warnings,
        'academic_warnings': acad_warnings, 'fraction_dropped': frac_dropped,
        'schedule': schedule, 'notes': notes, 'ctx': ctx,
    }
    return layout


def choose_grid_base(boxes):
    step = GRID_STEP
    xs = [i * 1.5 for i in range(0, int(step / 1.5) + 1)]
    ys = [i * 1.5 for i in range(0, int(step / 1.5) + 1)]
    # include boundary near step
    xs.append(step)
    ys.append(step)
    bx = [(b[0], b[2]) for b in boxes]
    by = [(b[1], b[3]) for b in boxes]

    def score(off, intervals):
        vals = []
        v = off
        while v <= PAGE_W + step:
            vals.append(v)
            v += step
        cost = 0
        mind = 1e9
        for v in vals:
            if v < -20 or v > PAGE_W + 20:
                continue
            for a, b in intervals:
                if b < 0 or a > PAGE_W:
                    continue
                if a - 3.0 <= v <= b + 3.0:
                    cost += 1
                    mind = 0.0
                else:
                    mind = min(mind, abs(v - a), abs(v - b))
        return (cost, -mind, off)

    bx_fit = [(b[0], b[2]) for b in boxes if b[2] >= 0 and b[0] <= PAGE_W]
    by_fit = [(b[1], b[3]) for b in boxes if b[3] >= 0 and b[1] <= PAGE_H]
    best_x = min(xs, key=lambda o: score(o, bx_fit))
    # y candidate scoring must use page height for line generation
    def score_y(off):
        vals = []
        v = off
        while v <= PAGE_H + step:
            vals.append(v)
            v += step
        cost = 0
        mind = 1e9
        for v in vals:
            if v < -20 or v > PAGE_H + 20:
                continue
            for a, b in by_fit:
                if a - 3.0 <= v <= b + 3.0:
                    cost += 1
                    mind = 0.0
                else:
                    mind = min(mind, abs(v - a), abs(v - b))
        return (cost, -mind, off)

    best_y = min(ys, key=score_y)
    # actual line positions
    gx = []
    v = best_x
    while v <= PAGE_W + 1e-6:
        if v >= 0:
            gx.append(round(v, 2))
        v += step
    gy = []
    v = best_y
    while v <= PAGE_H + 1e-6:
        if v >= 0:
            gy.append(round(v, 2))
        v += step
    return {'x0': round(best_x, 2), 'y0': round(best_y, 2), 'step': step,
            'xs': gx, 'ys': gy}


def schedule_entries(marks=None):
    """Area schedule entries: from placed marks when given, else from the static tables."""
    entries = []
    if marks is not None:
        for mk in marks:
            if mk.get('number') is not None and mk.get('area') is not None:
                entries.append((mk['number'], mk['area']))
    else:
        for node in sorted(M.ROOM_MARKS):
            m = M.ROOM_MARKS[node]
            if m['number'] is not None and m['area'] is not None:
                entries.append((m['number'], m['area']))
        for aux in M.AUX_MARKS:
            if aux.get('number') is not None and aux.get('area') is not None:
                entries.append((aux['number'], aux['area']))
        for fl in M.FREE_LABELS:
            if fl.get('number') is not None and fl.get('area') is not None:
                entries.append((fl['number'], fl['area']))
    # numeric ascending by inventory number
    seen = {}
    for num, area in entries:
        seen.setdefault(int(num), (num, area))
    return [seen[k] for k in sorted(seen)]


def build_schedule_geometry(doc, prof, marks=None):
    """Print explication: title, 4 column pairs (headers № / М²), rows, step 31.5.

    Lives in the white field under the arc: x 2820..3960, y 2380..3150 (A1 frame stamp
    starts at sheet x~3893, y~3252), with underlined areas and light separators.
    """
    entries = schedule_entries(marks)
    cols = 4
    rows = int(math.ceil(len(entries) / float(cols)))
    size = SCHEDULE_SIZE
    step = SCHEDULE_ROW_STEP
    region_x0, region_y0, region_x1, region_y1 = SCHEDULE_REGION
    pair_w = 230.0
    gap = 40.0
    total_w = cols * pair_w + (cols - 1) * gap
    center_x = 0.5 * (region_x0 + region_x1)
    x_start = center_x - total_w * 0.5
    x_end = x_start + total_w
    title_cy = 2402.0
    header_cy = 2458.0
    header_rule_y = 2478.0
    body_y0 = 2508.0
    body_y1 = body_y0 + (rows - 1) * step

    title_item = text_item(SCHEDULE_TITLE, center_x, title_cy, SCHEDULE_TITLE_SIZE, 0.0, 0.10,
                           SCHEDULE_TEXT)
    items = [title_item]
    header_items = []
    underlines = []
    separators = []
    # light rule under the header row (full table width)
    separators.append((x_start - 10.0, header_rule_y, x_end + 10.0, header_rule_y))
    # light vertical dividers between the paired column blocks
    for col in range(1, cols):
        sx = x_start + col * pair_w + (col - 0.5) * gap
        separators.append((sx, header_cy - 9.0, sx, body_y1 + 14.0))
    for col in range(cols):
        px = x_start + col * (pair_w + gap)
        num_cx = px + 24.0
        area_x = px + 70.0
        area_mid = area_x + 27.0
        h_num = text_item(SCHEDULE_HEADERS[0], num_cx, header_cy, size, 0.0, 0.085, SCHEDULE_TEXT)
        h_area = text_item(SCHEDULE_HEADERS[1], area_mid, header_cy, size, 0.0, 0.085, SCHEDULE_TEXT)
        header_items.extend([h_num, h_area])
        items.extend([h_num, h_area])
        for r in range(rows):
            idx = col * rows + r
            if idx >= len(entries):
                break
            num, area = entries[idx]
            cy = body_y0 + r * step
            t_num = text_item(num, num_cx, cy, size, 0.0, 0.085, SCHEDULE_TEXT)
            area_txt = comma_num(area)
            t_area = text_item(area_txt, 0.0, 0.0, size, 0.0, 0.085, SCHEDULE_TEXT)
            aw = t_area['w']
            # left-align the area digits in the area sub-column
            t_area = text_item(area_txt, area_x + aw * 0.5, cy, size, 0.0, 0.085, SCHEDULE_TEXT)
            items.append(t_num)
            items.append(t_area)
            uy = cy + size * 0.5 + 3.4
            underlines.append((area_x - 1.5, uy, area_x + aw + 1.5, uy))
    rects = [it['bbox'] for it in items]
    bounds = _union_rects(rects)
    if separators:
        sx0 = min(bounds[0], min(min(a, c) for a, b, c, d in separators))
        sy0 = min(bounds[1], min(min(b, d) for a, b, c, d in separators))
        sx1 = max(bounds[2], max(max(a, c) for a, b, c, d in separators))
        sy1 = max(bounds[3], max(max(b, d) for a, b, c, d in separators))
        bounds = (sx0, sy0, sx1, sy1)
    mask_rects = [_inflate_rect(bounds, MASK_PAD)]
    return {'items': items, 'title': title_item, 'headers': header_items,
            'underlines': underlines, 'separators': separators, 'cols': cols, 'rows': rows,
            'bounds': bounds, 'mask_rects': mask_rects, 'region': SCHEDULE_REGION,
            'row_step': step, 'size': size}


def build_note_geometry(prof):
    """Short 2-line print comment at the end of the explication (ends <= y 3220)."""
    lines = M.PRINT_NOTE_LINES
    size = SCHEDULE_COMMENT_SIZE
    x = 2870.0
    y0 = 3036.0
    ystep = 26.0
    items = []
    for i, ln in enumerate(lines):
        t, w = text_left_item(ln, x, y0 + i * ystep, size, NOTE_TRACK, TEXT_NOTE)
        items.append(t)
    bounds = _union_rects([it['bbox'] for it in items])
    mask_rects = [_inflate_rect(bounds, MASK_PAD)]
    return {'items': items, 'x': x, 'y': y0, 'size': size, 'bounds': bounds,
            'mask_rects': mask_rects}


# ---------------------------------------------------------------------------------------------
# SVG emission
# ---------------------------------------------------------------------------------------------
LABEL_GLYPHS = ('А', 'Б', 'В', 'I', 'Д')


def normalize_label_spec(spec, default_size=LETTER_SIZE):
    """Accept {'text','at','size'} or (text, x, y[, size]); reject unknown/non-allowed marks."""
    if isinstance(spec, dict):
        text = str(spec.get('text', ''))
        at = spec.get('at') or spec.get('pos') or spec.get('xy')
        size = float(spec.get('size', default_size))
        if not (isinstance(at, (list, tuple)) and len(at) >= 2):
            raise ValueError('plan label needs at:[x,y]: %r' % (spec,))
        x, y = float(at[0]), float(at[1])
    elif isinstance(spec, (list, tuple)) and len(spec) >= 3:
        text = str(spec[0])
        x, y = float(spec[1]), float(spec[2])
        size = float(spec[3]) if len(spec) >= 4 else default_size
    else:
        raise ValueError('bad plan label: %r' % (spec,))
    if text not in LABEL_GLYPHS:
        raise ValueError('plan label %r is not an allowed landing letter (А, Б, В, I, Д)' % (text,))
    if not (math.isfinite(x) and math.isfinite(y)):
        raise ValueError('bad plan label coordinates: %r' % (spec,))
    return (text, x, y, max(16.0, min(80.0, size)))


def resolve_labels(doc, extra_labels=None):
    if extra_labels:
        return [normalize_label_spec(s) for s in extra_labels]
    out = []
    for text, role, zone, pref, size in LETTER_SPECS:
        out.append((text, pref[0], pref[1], size))
    return out


def _op_quad_d(op, a0=None, a1=None, b0=None, b1=None):
    a0 = op['a0'] if a0 is None else a0
    a1 = op['a1'] if a1 is None else a1
    b0 = op['b0'] if b0 is None else b0
    b1 = op['b1'] if b1 is None else b1
    quad = [op_pt(op, a0, b0), op_pt(op, a1, b0), op_pt(op, a1, b1), op_pt(op, a0, b1)]
    return poly_d(quad)


def _svg_stairs(doc, prof):
    thin = prof['thin']
    A = []
    for st in build_stairs(doc):
        A.append('<g>')
        A.append('<path d="%s" fill="%s" stroke="%s" stroke-width="%s" stroke-linejoin="miter"/>'
                 % (poly_d(st['polygon']), PAPER, INK, fmt_w(thin)))
        if st['step_lines']:
            d = ' '.join(seg_d(a[0], a[1], b[0], b[1]) for a, b in st['step_lines'])
            A.append('<path d="%s" fill="none" stroke="%s" stroke-width="%s" stroke-linecap="butt"/>'
                     % (d, INK, fmt_w(thin)))
        arr = st['arrow']
        if arr is not None:
            tx, ty, hx, hy, ux, uy, across = arr
            arm = max(8.0, min(13.0, 0.11 * across))
            ang = math.radians(24.0)
            ca, sa = math.cos(ang), math.sin(ang)
            lx = hx - arm * (ux * ca - uy * sa)
            ly = hy - arm * (uy * ca + ux * sa)
            rx = hx - arm * (ux * ca + uy * sa)
            ry = hy - arm * (uy * ca - ux * sa)
            d = '%s M%s %s L%s %s L%s %s' % (seg_d(tx, ty, hx, hy),
                                              fmt(lx), fmt(ly), fmt(hx), fmt(hy), fmt(rx), fmt(ry))
            A.append('<path d="%s" fill="none" stroke="%s" stroke-width="%s" stroke-linecap="round" '
                     'stroke-linejoin="round"/>' % (d, INK, fmt_w(thin)))
        A.append('</g>')
    return '\n'.join(A)


def _svg_windows(doc, layout, prof):
    thin = prof['thin']
    A = []
    mullions = [(doc.get('details') or {}).get('window_mullions') or []][0]
    mullion_centers = []
    for wm in mullions:
        try:
            c = wm.get('center')
            if c:
                mullion_centers.append((float(c[0]), float(c[1])))
        except (TypeError, ValueError):
            pass
    for op in layout['openings']:
        if op['kind'] != 'window':
            continue
        a0, a1, b0, b1 = op['a0'], op['a1'], op['b0'], op['b1']
        A.append('<g>')
        A.append('<path d="%s" fill="%s" stroke="none"/>' % (_op_quad_d(op), PAPER))
        lines = []
        for frac in (0.26, 0.50, 0.74):
            b = b0 + (b1 - b0) * frac
            p1 = op_pt(op, a0, b)
            p2 = op_pt(op, a1, b)
            lines.append(seg_d(p1[0], p1[1], p2[0], p2[1]))
        # mullion of the wide double window (u35): two transverse lines at the centre
        for mc in mullion_centers:
            if math.hypot(mc[0] - op['c'][0], mc[1] - op['c'][1]) < 6.0:
                am = (mc[0] - op['c'][0]) * op['u'][0] + (mc[1] - op['c'][1]) * op['u'][1]
                if a0 + 4.0 < am < a1 - 4.0:
                    for da in (-2.2, 2.2):
                        p1 = op_pt(op, am + da, b0)
                        p2 = op_pt(op, am + da, b1)
                        lines.append(seg_d(p1[0], p1[1], p2[0], p2[1]))
        A.append('<path d="%s" fill="none" stroke="%s" stroke-width="%s" stroke-linecap="butt"/>'
                 % (' '.join(lines), INK, fmt_w(thin)))
        A.append('</g>')
    return '\n'.join(A)


def _svg_doors(doc, layout, prof):
    thin = prof['thin']
    main = prof['main']
    A = []
    for op in layout['openings']:
        if op['kind'] != 'door':
            continue
        a0, a1, b0, b1 = op['a0'], op['a1'], op['b0'], op['b1']
        A.append('<g>')
        A.append('<path d="%s" fill="%s" stroke="none"/>' % (_op_quad_d(op), PAPER))
        # continuation of the two wall faces through the opening (thin) + long transverse tick (main)
        fl = []
        for b in (b0, b1):
            p1 = op_pt(op, a0, b)
            p2 = op_pt(op, a1, b)
            fl.append(seg_d(p1[0], p1[1], p2[0], p2[1]))
        A.append('<path d="%s" fill="none" stroke="%s" stroke-width="%s" stroke-linecap="butt"/>'
                 % (' '.join(fl), INK, fmt_w(thin)))
        t1 = op_pt(op, 0.0, b0 - DOOR_TICK_EXT)
        t2 = op_pt(op, 0.0, b1 + DOOR_TICK_EXT)
        A.append('<path d="%s" fill="none" stroke="%s" stroke-width="%s" stroke-linecap="butt"/>'
                 % (seg_d(t1[0], t1[1], t2[0], t2[1]), INK, fmt_w(main)))
        A.append('</g>')
    return '\n'.join(A)


def _svg_dimensions(layout, prof):
    thin = prof['thin']
    A = []
    for dm in layout['dims']:
        A.append('<g>')
        if dm['segs']:
            d = ' '.join(seg_d(*sg) for sg in dm['segs'])
            A.append('<path d="%s" fill="none" stroke="%s" stroke-width="%s" stroke-linecap="butt" '
                     'stroke-linejoin="miter"/>' % (d, INK, fmt_w(thin)))
        A.append('<path d="%s" fill="none" stroke="%s" stroke-width="%s" stroke-linecap="round" '
                 'stroke-linejoin="round"/>' % (dm['text']['d'], INK, fmt_w(TEXT_DIM)))
        A.append('</g>')
    return '\n'.join(A)


def build_svg(doc, variant=DEFAULT_VARIANT, print_mode=False, extra_labels=None,
              academic_weight=None):
    if variant not in INK_PROFILES:
        raise ValueError('unknown variant %r (choose A or B)' % (variant,))
    prof = INK_PROFILES[variant]
    sid = int(doc['id'])
    if '_wall_rings' in doc:
        wall_rings = doc['_wall_rings']
    else:
        wall_rings = _union_outline(doc['walls'], eps=0.02)
        doc['_wall_rings'] = wall_rings
    layout = compute_layout(doc, print_mode=print_mode, extra_labels=extra_labels, prof=prof,
                            academic_weight=academic_weight)
    out = []
    A = out.append

    title = 'План %d · ГУК, юг, 3 этаж · техническая перерисовка' % sid
    desc = ('Навигационная реконструкция по фотообмеру листа %d (ГУК, юг, 3 этаж). '
            'Единицы листа: 4096×3512 px, 40,3 px/м; %s. Не рабочая документация.'
            % (sid, 'размерные записи в миллиметрах, площади в м²' if print_mode
               else 'размерные записи в метрах, площади в м²'))
    A('<?xml version="1.0" encoding="UTF-8"?>')
    A('<svg xmlns="http://www.w3.org/2000/svg" width="%d" height="%d" viewBox="0 0 %d %d" '
      'style="max-width:100vw;max-height:100vh" shape-rendering="geometricPrecision">'
      % (PAGE_W, PAGE_H, PAGE_W, PAGE_H))
    A('<title>%s</title>' % _xml_escape(title))
    A('<desc>%s</desc>' % _xml_escape(desc))
    A('<!-- technical ink sheet · generated by tools/interiors/render_south120.py · '
      'source interiors/%d.json · variant %s · %s · local vector paths only -->'
      % (sid, variant, 'print' if print_mode else 'screen'))
    A('<rect id="paper" x="0" y="0" width="%d" height="%d" fill="%s"/>' % (PAGE_W, PAGE_H, PAPER))

    # 1. coordinate grid: dash-dot 42/9/2/9, step 604.5, behind graphics, interrupted by masks
    grid = layout['grid']
    A('<g id="grid">')
    glines = []
    for x in grid['xs']:
        glines.append(seg_d(x, 0, x, PAGE_H))
    for y in grid['ys']:
        glines.append(seg_d(0, y, PAGE_W, y))
    A('<path d="%s" fill="none" stroke="%s" stroke-width="%s" stroke-dasharray="%s" '
      'stroke-linecap="butt"/>' % (' '.join(glines), INK, fmt_w(prof['grid']), GRID_DASH))
    A('</g>')

    # 1b. masks: white rectangles (text/label/letter/explication bboxes +5) right after the
    #     grid and before all drawing layers, so the grid never crosses lettering and walls or
    #     openings are never whitened.
    A('<g id="masks">')
    for r in layout['masks']:
        A('<rect x="%s" y="%s" width="%s" height="%s" fill="%s"/>'
          % (fmt(r[0]), fmt(r[1]), fmt(r[2] - r[0]), fmt(r[3] - r[1]), PAPER))
    A('</g>')

    # 2. stairs: visible contour, actual steps, long axis with open arrowhead
    A('<g id="stairs">')
    A(_svg_stairs(doc, prof))
    A('</g>')

    # 3. details from details (thin only)
    A('<g id="details">')
    if layout['details']['polylines']:
        A('<path d="%s" fill="none" stroke="%s" stroke-width="%s" stroke-linecap="butt" '
          'stroke-linejoin="miter"/>'
          % (polylines_d(layout['details']['polylines']), INK, fmt_w(prof['thin'])))
    A('</g>')

    # 4. walls: union outline, white middle, two visible faces (main weight)
    A('<g id="walls">')
    walls_d = polys_d(wall_rings) if wall_rings else polys_d(doc['walls'])
    A('<path d="%s" fill="%s" stroke="%s" stroke-width="%s" stroke-linejoin="miter" '
      'stroke-miterlimit="6" fill-rule="nonzero"/>'
      % (walls_d, PAPER, INK, fmt_w(prof['main'])))
    A('</g>')

    # 5. windows: 3 parallel glazing lines tangent in the opening + mullion of wide window
    A('<g id="windows">')
    A(_svg_windows(doc, layout, prof))
    A('</g>')

    # 6. doors / portals: face continuation thin + long transverse tick, real wall reveals
    A('<g id="doors">')
    A(_svg_doors(doc, layout, prof))
    A('</g>')

    # 7. dimension records (metres on screen, millimetres in print)
    A('<g id="dimensions">')
    A(_svg_dimensions(layout, prof))
    A('</g>')

    # 8. legacy inventory fractions (number over thin rule, area below; horizontal)
    A('<g id="room-labels">')
    for mk in layout['marks']:
        A(''.join(mk['parts']))
    A('</g>')

    # 9. academic room names (primary room inscription; p9, room.name from the source).
    #    Each label is registered with data-label + anchor centre (data-x, data-y: centre of
    #    the cap-height box, same anchor as text_item), data-size (cap height) and data-weight
    #    (stroke width); the path inside holds the stroke glyphs in absolute sheet coordinates.
    A('<g id="academic-labels">')
    for ac in layout['academic']:
        A('<g data-label="%s" data-x="%s" data-y="%s" data-size="%s" data-weight="%s">'
          % (_xml_escape(ac['name'], {'"': '&quot;'}), fmt(ac['cx'], 2), fmt(ac['cy'], 2),
             fmt(ac['size'], 2), fmt_w(ac['weight'])))
        A('<path d="%s" fill="none" stroke="%s" stroke-width="%s" stroke-linecap="round" '
          'stroke-linejoin="round"/>' % (ac['item']['d'], INK, fmt_w(ac['weight'])))
        A('</g>')
    A('</g>')

    # 10. landing letters (vector glyphs, no frames)
    A('<g id="landing-letters">')
    for lt in layout['letters']:
        A('<path d="%s" fill="none" stroke="%s" stroke-width="%s" stroke-linecap="round" '
          'stroke-linejoin="round"/>' % (lt['item']['d'], INK, fmt_w(TEXT_LETTER)))
    A('</g>')

    if print_mode:
        sch = layout['schedule']
        A('<g id="area-schedule">')
        d = ' '.join(it['d'] for it in sch['items'])
        A('<path d="%s" fill="none" stroke="%s" stroke-width="%s" stroke-linecap="round" '
          'stroke-linejoin="round"/>' % (d, INK, fmt_w(SCHEDULE_TEXT)))
        ul = ' '.join(seg_d(a, b, c, e) for a, b, c, e in sch['underlines'])
        A('<path d="%s" fill="none" stroke="%s" stroke-width="%s" stroke-linecap="butt"/>'
          % (ul, INK, fmt_w(LIGHT_WEIGHT)))
        sp = ' '.join(seg_d(a, b, c, e) for a, b, c, e in sch['separators'])
        A('<path d="%s" fill="none" stroke="%s" stroke-width="%s" stroke-linecap="butt"/>'
          % (sp, INK, fmt_w(LIGHT_WEIGHT)))
        A('</g>')
        nt = layout['notes']
        A('<g id="notes">')
        d = ' '.join(it['d'] for it in nt['items'])
        A('<path d="%s" fill="none" stroke="%s" stroke-width="%s" stroke-linecap="round" '
          'stroke-linejoin="round"/>' % (d, INK, fmt_w(TEXT_NOTE)))
        A('</g>')
    A('</svg>')
    stats = {
        'id': sid, 'variant': variant, 'print': bool(print_mode),
        'main': prof['main'], 'thin': prof['thin'], 'grid': prof['grid'],
        'grid_width': prof['grid'],
        'rooms': len(doc['rooms']), 'walls': len(doc['walls']), 'slabs': len(doc['slabs']),
        'doors': len(doc['doors']), 'windows': len(doc['windows']), 'stairs': len(doc['stairs']),
        'wall_union_rings': len(wall_rings),
        'wall_union_vertices': sum(len(r) for r in wall_rings),
        'labels': [lt['text'] for lt in layout['letters']],
        'label_warnings': layout['letter_warnings'] + layout['mark_warnings'],
        'academic_placed': len(layout['academic']),
        'academic_names': [ac['name'] for ac in layout['academic']],
        'academic_weight': layout['academic_weight'],
        'academic_sizes': {ac['name']: ac['size'] for ac in layout['academic']},
        'academic_with_fraction': sum(1 for ac in layout['academic'] if ac['has_fraction']),
        'academic_warnings': layout['academic_warnings'],
        'academic_fractions_dropped': layout['fraction_dropped'],
        'marks_placed': len(layout['marks']),
        'dims_placed': len(layout['dims']),
        'dims_skipped': layout['skipped'],
        'grid': {'x0': grid['x0'], 'y0': grid['y0'], 'step': grid['step'],
                 'x_lines': grid['xs'], 'y_lines': grid['ys']},
        'masks': len(layout['masks']),
    }
    if print_mode:
        sch = layout['schedule']
        stats['schedule_entries'] = len(sch['underlines'])
        stats['schedule_title'] = SCHEDULE_TITLE
        stats['schedule_headers'] = list(SCHEDULE_HEADERS)
        stats['schedule_bounds'] = [round(v, 2) for v in sch['bounds']]
        stats['schedule_row_step'] = sch['row_step']
        stats['schedule_size'] = sch['size']
        stats['note_bounds'] = [round(v, 2) for v in layout['notes']['bounds']]
    stats['layers'] = list(GROUP_ORDER) + (PRINT_GROUP_ORDER if print_mode else [])
    return '\n'.join(out) + '\n', stats


def write_svg(doc, out_path, variant=DEFAULT_VARIANT, print_mode=False, extra_labels=None,
              academic_weight=None):
    svg, stats = build_svg(doc, variant=variant, print_mode=print_mode, extra_labels=extra_labels,
                           academic_weight=academic_weight)
    out_dir = os.path.dirname(os.path.abspath(out_path))
    if out_dir:
        os.makedirs(out_dir, exist_ok=True)
    tmp = out_path + '.tmp'
    with open(tmp, 'w', encoding='utf-8', newline='\n') as f:
        f.write(svg)
    os.replace(tmp, out_path)
    stats['out'] = os.path.abspath(out_path)
    stats['bytes'] = len(svg.encode('utf-8'))
    return stats


def parse_academic_labels(svg):
    """Extract registered academic labels (data-label + anchor/size/weight) from SVG text."""
    out = []
    pat = (r'<g data-label="([^"]*)" data-x="([^"]*)" data-y="([^"]*)" '
           r'data-size="([^"]*)" data-weight="([^"]*)">')
    for m in re.finditer(pat, svg):
        out.append({'label': m.group(1), 'x': float(m.group(2)), 'y': float(m.group(3)),
                    'size': float(m.group(4)), 'weight': float(m.group(5))})
    return out


def check_svg_text(svg):
    """Contract check on the generated text; returns list of violations (empty = ok)."""
    errs = []
    if not re.search(r'<svg[^>]*\bwidth="%d"[^>]*\bheight="%d"[^>]*\bviewBox="0 0 %d %d"' %
                     (PAGE_W, PAGE_H, PAGE_W, PAGE_H), svg):
        errs.append('root width/height/viewBox mismatch')
    for bad in ('<image', '<script', '<text', '<foreignObject', 'href=', 'url(http', '@font-face',
                '<iframe', '<style', '<use ', 'opacity=', 'filter=', 'gradient', 'u:120'):
        if bad in svg:
            errs.append('forbidden construct: ' + bad)
    if re.search(r'url\((?!#)', svg):
        errs.append('non-local url() reference')
    if '<rect id="paper"' not in svg or 'fill="#FFFFFF"' not in svg:
        errs.append('white paper rect missing')
    if '<title>' not in svg or '<desc>' not in svg:
        errs.append('title/desc missing')
    for col in set(re.findall(r'#[0-9A-Fa-f]{6}', svg)):
        if col.upper() not in ('#000000', '#FFFFFF'):
            errs.append('non-ink colour: ' + col)
    for col in re.findall(r'#[0-9A-Fa-f]{3}\b', svg):
        if col.upper() not in ('#000', '#FFF'):
            errs.append('non-ink colour: ' + col)
    if '<g id="academic-labels">' not in svg:
        errs.append('academic-labels group missing')
    for tag in re.findall(r'<g\b[^>]*\bdata-label="[^"]*"[^>]*>', svg):
        for attr in ('data-x=', 'data-y=', 'data-size=', 'data-weight='):
            if attr not in tag:
                errs.append('academic label tag lacks ' + attr[:-1])
                break
    return errs


# ---------------------------------------------------------------------------------------------
# CLI
# ---------------------------------------------------------------------------------------------
def parse_label_arg(s):
    parts = s.split(':')
    if len(parts) not in (3, 4):
        raise argparse.ArgumentTypeError('label must be TEXT:X:Y[:SIZE]')
    try:
        x, y = float(parts[1]), float(parts[2])
        size = float(parts[3]) if len(parts) == 4 else LETTER_SIZE
    except ValueError:
        raise argparse.ArgumentTypeError('label coordinates must be numbers')
    return (parts[0], x, y, size)


def main(argv=None):
    ap = argparse.ArgumentParser(description='Render south-wing technical ink plan SVG from interiors JSON')
    ap.add_argument('--src', default=DEFAULT_SRC, help='source interiors JSON (default: 120.json)')
    ap.add_argument('--out', default=DEFAULT_OUT, help='output SVG (default: public/plans/120.svg)')
    ap.add_argument('--variant', choices=sorted(INK_PROFILES.keys()), default=DEFAULT_VARIANT,
                    help="ink weight profile: B (default) or A")
    ap.add_argument('--print', dest='print_profile', action='store_true',
                    help='print profile: mm dimensions, number-only inventory fractions, '
                         'underlined areas + note')
    ap.add_argument('--academic-weight', type=float, default=None,
                    help='stroke weight of academic room names (default %.1f)'
                         % ACADEMIC_WEIGHT_DEFAULT)
    ap.add_argument('--label', action='append', type=parse_label_arg, default=None,
                    help='override landing letter: TEXT:X:Y[:SIZE] (TEXT in А, Б, В, I, Д); repeatable')
    ap.add_argument('--stats', action='store_true', help='print JSON stats')
    ap.add_argument('--check', action='store_true', help='validate output SVG contract (exit 1 on errors)')
    args = ap.parse_args(argv)

    if not os.path.exists(args.src):
        ap.error('source not found: %s' % args.src)
    doc = load_source(args.src)
    extra = None
    if args.label:
        try:
            extra = [normalize_label_spec(s) for s in args.label]
        except ValueError as e:
            ap.error(str(e))
    try:
        stats = write_svg(doc, args.out, variant=args.variant, print_mode=args.print_profile,
                          extra_labels=extra, academic_weight=args.academic_weight)
    except ValueError as e:
        ap.error(str(e))
    errors = []
    if args.check:
        with open(args.out, encoding='utf-8') as f:
            errors = check_svg_text(f.read())
        stats['check_errors'] = errors
    if args.stats or args.check:
        print(json.dumps(stats, ensure_ascii=False))
    else:
        print('%s -> %s (%d bytes, variant=%s, academic=%s%s)' %
              (os.path.relpath(args.src, APP_DIR), os.path.relpath(args.out, APP_DIR),
               stats['bytes'], args.variant, fmt_w(stats['academic_weight']),
               ', print' if args.print_profile else ''))
    if errors:
        return 1
    return 0


if __name__ == '__main__':
    sys.exit(main())
