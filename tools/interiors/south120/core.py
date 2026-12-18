#!/usr/bin/env python3
"""south120/core.py — shared authoring primitives for sheet 120 (3rd floor, south wing, GUK).

Coordinates: sheet frame 4096 x 3512, x right / y down (as in .studio/nav-ref/p3/drawing.md).
Authoring rule: every number from drawing.md is a WALL AXIS unless the text says "грань"/"ломаная".
Rooms are always clipped to inner wall faces. Walls are polylines/quads WITHOUT holes;
real gaps for doors and windows are produced by `wall()` / `wall_arc()` (solid pieces only).
"""
import json
import math
import os

W, H = 4096, 3512
UNIT = 40.3

# wall thickness classes, px (TZ: outer 21-24, structural 15-19, inner 7-10, auxiliary 5-7)
T_OUT = 22.0
T_STR = 17.0
T_IN = 8.0
T_AUX = 6.0
T_COR = 21.0   # capital corridor walls along the long galleries (A–B: a=±68; B–V: y=2972,3110)

WEST_K = 0.052
ARC_C = (3480.0, 2710.0)

# --------------------------------------------------------------------------- sheet 120 corrections (Astra, 19.12)
# Canonical teaching-room names (43 assignments) keyed by the preserved technical node number N
# (nodeId stays 'u:120:N', gaps are allowed; names are applied once in assemble.py).
ROOM_NAMES = {
    3: '300аю', 6: '300ю', 8: '302ю', 9: '304ю', 10: '306ю', 11: '308ю', 12: '310ю', 13: '312ю',
    15: '316ю', 16: 'Столовая', 19: '301ю', 20: '303ю', 21: '303аю', 23: '305ю', 24: '307ю',
    26: '309ю', 27: '311ю', 62: 'Ж', 63: '313юа', 29: '313ю', 30: '315ю', 31: '317ю', 32: '319ю',
    33: '321ю', 34: '323ю', 35: '318ю', 38: '320ю', 40: '320.1ю', 41: '328ю', 42: '330ю',
    43: '330юа', 46: '336ю', 48: '325ю', 49: '325юв', 50: '327ю', 51: '329ю', 52: '331ю',
    53: '333ю', 54: '335ю', 55: '337ю', 56: '339ю', 58: '339аю', 59: '345',
}
# Remaining old polygons (merged/removed rooms are gone; u62/u63 are the two narrow rooms over x=925/990;
# u57 is an open gallery = free floor, u49 is only the upper compartment above the new split wall).
ROOM_ZONE_IDS = {
    'west': [1, 2, 3, 4, 5, 6, 8, 9, 10, 11, 12, 13, 14, 15, 16, 19, 20, 21, 22, 23, 24, 25, 26, 27],
    'lower': [28, 29, 30, 31, 32, 33, 34, 35, 38, 40, 41, 42, 43, 44, 45, 46, 47, 62, 63],
    'east': [48, 49, 50, 51, 52, 53, 54, 55, 56, 58, 59, 60, 61],
}
EXPECTED_NODE_IDS = sorted((f'u:120:{n}' for z in ('west', 'lower', 'east') for n in ROOM_ZONE_IDS[z]),
                           key=lambda s: int(s.split(':')[-1]))
NAMED_NODE_IDS = [f'u:120:{n}' for n in sorted(ROOM_NAMES)]
NODE_ZONE = {f'u:120:{n}': z for z, ns in ROOM_ZONE_IDS.items() for n in ns}


# --------------------------------------------------------------------------- bases
def P(a, t):
    """West-wing orthogonal basis P(a,t) = (370 + 0.052*(t-720) + a, t - 0.052*a)."""
    return (370.0 + WEST_K * (t - 720.0) + a, t - WEST_K * a)


def P_rect(a0, a1, t0, t1):
    """Axis-aligned rectangle in the west-wing basis (a0..a1, t0..t1)."""
    return [P(a0, t0), P(a1, t0), P(a1, t1), P(a0, t1)]


def arc_pt(alpha_deg, R):
    """Circle center (3480,2710); alpha measured from the left radius upward."""
    a = math.radians(alpha_deg)
    return (ARC_C[0] - R * math.cos(a), ARC_C[1] - R * math.sin(a))


def arc_pts(a0, a1, R, step=1.0):
    """Arc polyline from a0 to a1 (deg) with angular step <= `step` (TZ: 3D <= 1.4 deg)."""
    span = a1 - a0
    n = max(1, int(math.ceil(abs(span) / step - 1e-9)))
    return [list(arc_pt(a0 + span * i / n, R)) for i in range(n + 1)]


# --------------------------------------------------------------------------- basic 2D
def rect(x0, y0, x1, y1):
    return [[x0, y0], [x1, y0], [x1, y1], [x0, y1]]


def quad(a, b, c, d):
    return [[a[0], a[1]], [b[0], b[1]], [c[0], c[1]], [d[0], d[1]]]


def signed_area(poly):
    s = 0.0
    n = len(poly)
    for i in range(n):
        x1, y1 = poly[i][0], poly[i][1]
        x2, y2 = poly[(i + 1) % n][0], poly[(i + 1) % n][1]
        s += x1 * y2 - x2 * y1
    return 0.5 * s


def poly_area(poly):
    return abs(signed_area(poly))


def centroid(poly):
    a = signed_area(poly)
    if abs(a) < 1e-12:
        xs = [p[0] for p in poly]
        ys = [p[1] for p in poly]
        return (sum(xs) / len(xs), sum(ys) / len(ys))
    cx = cy = 0.0
    n = len(poly)
    for i in range(n):
        x1, y1 = poly[i][0], poly[i][1]
        x2, y2 = poly[(i + 1) % n][0], poly[(i + 1) % n][1]
        cr = x1 * y2 - x2 * y1
        cx += (x1 + x2) * cr
        cy += (y1 + y2) * cr
    return (cx / (6.0 * a), cy / (6.0 * a))


def point_in_poly(x, y, poly, eps=0.0):
    """Even-odd test; with eps=0 standard (boundary may be either)."""
    inside = False
    n = len(poly)
    j = n - 1
    for i in range(n):
        xi, yi = poly[i][0], poly[i][1]
        xj, yj = poly[j][0], poly[j][1]
        if (yi > y) != (yj > y):
            xin = (xj - xi) * (y - yi) / (yj - yi) + xi
            if x < xin:
                inside = not inside
        j = i
    return inside


def dist_point_seg(px, py, ax, ay, bx, by):
    dx, dy = bx - ax, by - ay
    L2 = dx * dx + dy * dy
    if L2 < 1e-12:
        return math.hypot(px - ax, py - ay)
    t = max(0.0, min(1.0, ((px - ax) * dx + (py - ay) * dy) / L2))
    return math.hypot(px - (ax + t * dx), py - (ay + t * dy))


def _line_inter(p1, p2, p3, p4):
    """Intersection of infinite lines p1p2 and p3p4; returns None if parallel."""
    x1, y1 = p1; x2, y2 = p2; x3, y3 = p3; x4, y4 = p4
    d = (x1 - x2) * (y3 - y4) - (y1 - y2) * (x3 - x4)
    if abs(d) < 1e-12:
        return None
    px = ((x1 * y2 - y1 * x2) * (x3 - x4) - (x1 - x2) * (x3 * y4 - y3 * x4)) / d
    py = ((x1 * y2 - y1 * x2) * (y3 - y4) - (y1 - y2) * (x3 * y4 - y3 * x4)) / d
    return (px, py)


def inset_poly(poly, dists, nd=3):
    """Offset every edge of a polygon inward by dists[i] (per edge i: poly[i]->poly[i+1]).
    Works for convex polygons (quads, grid cells, convex pentagons). Positive = inward."""
    n = len(poly)
    if isinstance(dists, (int, float)):
        dists = [float(dists)] * n
    assert len(dists) == n, 'inset_poly: dists length mismatch'
    s = 1.0 if signed_area(poly) >= 0 else -1.0
    lines = []
    for i in range(n):
        a = poly[i]; b = poly[(i + 1) % n]
        dx, dy = b[0] - a[0], b[1] - a[1]
        L = math.hypot(dx, dy)
        assert L > 1e-9, 'inset_poly: zero edge'
        nx, ny = -dy / L * s * dists[i], dx / L * s * dists[i]
        lines.append(((a[0] + nx, a[1] + ny), (b[0] + nx, b[1] + ny)))
    out = []
    for i in range(n):
        l_prev = lines[(i - 1) % n]
        l_cur = lines[i]
        p = _line_inter(l_prev[0], l_prev[1], l_cur[0], l_cur[1])
        if p is None:
            # collinear edges: shift the shared vertex
            out.append(l_cur[0])
        else:
            out.append(p)
    return [[round(p[0], nd), round(p[1], nd)] for p in out]


def poly_bbox(poly):
    xs = [p[0] for p in poly]; ys = [p[1] for p in poly]
    return (min(xs), min(ys), max(xs), max(ys))


def simplify_collinear(poly, tol=1e-4, nd=3):
    """Drop redundant collinear vertices and closing duplicate."""
    pts = [[float(p[0]), float(p[1])] for p in poly]
    if len(pts) > 1 and abs(pts[0][0] - pts[-1][0]) < 1e-9 and abs(pts[0][1] - pts[-1][1]) < 1e-9:
        pts.pop()
    changed = True
    while changed and len(pts) > 3:
        changed = False
        out = []
        n = len(pts)
        for i in range(n):
            a = pts[(i - 1) % n]; b = pts[i]; c = pts[(i + 1) % n]
            ux, uy = b[0] - a[0], b[1] - a[1]
            vx, vy = c[0] - b[0], c[1] - b[1]
            lu, lv = math.hypot(ux, uy), math.hypot(vx, vy)
            if lu < 1e-9 or lv < 1e-9:
                changed = True
                continue
            cross = (ux * vy - uy * vx) / (lu * lv)
            if abs(cross) < tol and (ux * vx + uy * vy) > 0:
                changed = True
                continue
            out.append(b)
        if len(out) >= 3:
            pts = out
        else:
            break
    return [[round(p[0], nd), round(p[1], nd)] for p in pts]


# --------------------------------------------------------------------------- walls
def wall(p0, p1, t, openings=(), ext0=0.0, ext1=0.0, name=''):
    """Straight wall run from p0 to p1 (axis), thickness t, with real openings.

    openings: iterable of (pos, width, kind):
      pos   = distance in px from p0 along p0->p1 (float), OR point (x,y) projected onto the axis;
      width = clear opening width in px (jambs are perpendicular to the axis);
      kind  = 'door' | 'portal' | 'window'.
    ext0/ext1: extend the solid run beyond p0/p1 by that many px (for clean corner joins).
    Returns dict: pieces (solid wall quads, real gaps at openings), doors/windows (jamb-to-jamb
    axis segments [x1,y1,x2,y2]), openings (full records), p0/p1/thickness/name.
    """
    dx, dy = p1[0] - p0[0], p1[1] - p0[1]
    L = math.hypot(dx, dy)
    assert L > 1e-9, f'wall {name}: zero length'
    ux, uy = dx / L, dy / L
    ax, ay = p0[0] - ux * ext0, p0[1] - uy * ext0
    Lt = L + ext0 + ext1
    ops = []
    for op in openings:
        pos, w, kind = op
        assert kind in ('door', 'portal', 'window'), f'wall {name}: bad kind {kind}'
        if isinstance(pos, (tuple, list)):
            s = (pos[0] - p0[0]) * ux + (pos[1] - p0[1]) * uy
        else:
            s = float(pos)
        s += ext0
        w = float(w)
        if s - w / 2 < -1e-6 or s + w / 2 > Lt + 1e-6:
            raise ValueError(f'wall {name}: opening {kind} at {s:.2f} w={w} outside [0,{Lt:.2f}]')
        ops.append((s, w, kind))
    ops.sort(key=lambda o: o[0])
    for i in range(1, len(ops)):
        if ops[i][0] - ops[i][1] / 2 < ops[i - 1][0] + ops[i - 1][1] / 2 - 1e-6:
            raise ValueError(f'wall {name}: overlapping openings at {ops[i-1]} / {ops[i]}')
    h = t / 2.0
    nx, ny = -uy * h, ux * h

    def at(u):
        return (ax + ux * u, ay + uy * u)

    def solid(u0, u1, nd=6):
        A = at(u0); B = at(u1)
        return [[round(A[0] + nx, nd), round(A[1] + ny, nd)],
                [round(B[0] + nx, nd), round(B[1] + ny, nd)],
                [round(B[0] - nx, nd), round(B[1] - ny, nd)],
                [round(A[0] - nx, nd), round(A[1] - ny, nd)]]

    pieces = []
    doors = []
    windows = []
    recs = []
    cur = 0.0
    for s, w, kind in ops:
        u0, u1 = s - w / 2.0, s + w / 2.0
        if u0 - cur > 1e-6:
            pieces.append(solid(cur, u0))
        A = at(u0); B = at(u1)
        seg = [round(A[0], 6), round(A[1], 6), round(B[0], 6), round(B[1], 6)]
        if kind == 'window':
            windows.append(seg)
        else:
            doors.append(seg)
        recs.append({'kind': kind, 'width': w, 'seg': seg, 'center': [round((A[0] + B[0]) / 2, 3), round((A[1] + B[1]) / 2, 3)], 'thickness': t})
        cur = u1
    if Lt - cur > 1e-6:
        pieces.append(solid(cur, Lt))
    return {'name': name, 'pieces': pieces, 'doors': doors, 'windows': windows, 'openings': recs,
            'p0': [round(p0[0], 6), round(p0[1], 6)], 'p1': [round(p1[0], 6), round(p1[1], 6)],
            'thickness': t, 'length': round(L, 3)}


def arc_band(R0, R1, a0, a1, step=1.0, nd=6):
    """Annular sector polygon (R0..R1, angles a0..a1 deg) sampled with <= step deg."""
    outer = [[round(p[0], nd), round(p[1], nd)] for p in arc_pts(a0, a1, R1, step)]
    inner = [[round(p[0], nd), round(p[1], nd)] for p in arc_pts(a1, a0, R0, step)]
    return outer + inner


def wall_arc(R, t, a0, a1, openings=(), step=1.0, name=''):
    """Curved wall on circle radius R (axis), thickness t, angles a0..a1 deg, real openings.
    openings: iterable of (alpha_center_deg, width_px, kind); widths are arc lengths along radius R.
    Opening records use the chord between the two jamb points on the axis."""
    ops = []
    for pos, w, kind in openings:
        assert kind in ('door', 'portal', 'window'), f'arc wall {name}: bad kind {kind}'
        half = math.degrees((w / 2.0) / R)
        s0, s1 = pos - half, pos + half
        if s0 < a0 - 1e-6 or s1 > a1 + 1e-6:
            raise ValueError(f'arc wall {name}: opening {kind} at {pos} w={w} outside [{a0},{a1}]')
        ops.append((s0, s1, float(pos), w, kind))
    ops.sort(key=lambda o: o[0])
    for i in range(1, len(ops)):
        if ops[i][0] < ops[i - 1][1] - 1e-7:
            raise ValueError(f'arc wall {name}: overlapping openings')
    pieces = []
    doors = []
    windows = []
    recs = []
    cur = a0
    R0, R1 = R - t / 2.0, R + t / 2.0
    for s0, s1, c, w, kind in ops:
        if s0 - cur > 1e-6:
            pieces.append(arc_band(R0, R1, cur, s0, step))
        A = arc_pt(s0, R); B = arc_pt(s1, R)
        seg = [round(A[0], 6), round(A[1], 6), round(B[0], 6), round(B[1], 6)]
        if kind == 'window':
            windows.append(seg)
        else:
            doors.append(seg)
        C = arc_pt(c, R)
        recs.append({'kind': kind, 'width': w, 'seg': seg, 'center': [round(C[0], 3), round(C[1], 3)], 'thickness': t, 'alpha': c})
        cur = s1
    if a1 - cur > 1e-6:
        pieces.append(arc_band(R0, R1, cur, a1, step))
    return {'name': name, 'pieces': pieces, 'doors': doors, 'windows': windows, 'openings': recs,
            'radius': R, 'a0': a0, 'a1': a1, 'thickness': t}


# --------------------------------------------------------------------------- union engine
def _split_pair(a, b, c, d):
    """Return (ts, us): params on AB and CD where they touch/intersect/overlap."""
    rx, ry = b[0] - a[0], b[1] - a[1]
    sx, sy = d[0] - c[0], d[1] - c[1]
    qx, qy = c[0] - a[0], c[1] - a[1]
    rxs = rx * sy - ry * sx
    Lr = math.hypot(rx, ry); Ls = math.hypot(sx, sy)
    ts, us = [], []
    if abs(rxs) > 1e-10 * Lr * Ls:
        t = (qx * sy - qy * sx) / rxs
        u = (qx * ry - qy * rx) / rxs
        if -1e-9 <= t <= 1 + 1e-9 and -1e-9 <= u <= 1 + 1e-9:
            ts.append(min(1.0, max(0.0, t)))
            us.append(min(1.0, max(0.0, u)))
        return ts, us
    # parallel: collinear?
    if abs(qx * ry - qy * rx) > 1e-8 * max(1.0, Lr * math.hypot(qx, qy)):
        return ts, us
    rr = rx * rx + ry * ry
    ss = sx * sx + sy * sy
    tc = ((c[0] - a[0]) * rx + (c[1] - a[1]) * ry) / rr
    td = ((d[0] - a[0]) * rx + (d[1] - a[1]) * ry) / rr
    ua = ((a[0] - c[0]) * sx + (a[1] - c[1]) * sy) / ss
    ub = ((b[0] - c[0]) * sx + (b[1] - c[1]) * sy) / ss
    for t in (tc, td):
        if 1e-9 < t < 1 - 1e-9:
            ts.append(t)
    for u in (ua, ub):
        if 1e-9 < u < 1 - 1e-9:
            us.append(u)
    return ts, us


def union_polys(polys, eps=1e-3, nd=6, verbose=False):
    """Union of simple polygons (may overlap / share edges). Returns boundary polygons without holes
    (holes, if any, are bridged with a zero-width cut). Straight edges only."""
    polys = [[(float(p[0]), float(p[1])) for p in poly] for poly in polys if len(poly) >= 3 and poly_area(poly) > 1e-9]
    if not polys:
        return []
    segs = []
    for poly in polys:
        n = len(poly)
        for i in range(n):
            a = poly[i]; b = poly[(i + 1) % n]
            if abs(a[0] - b[0]) + abs(a[1] - b[1]) > 1e-9:
                segs.append((a, b))
    ns = len(segs)
    bbs = [(min(a[0], b[0]), min(a[1], b[1]), max(a[0], b[0]), max(a[1], b[1])) for a, b in segs]
    params = [[0.0, 1.0] for _ in range(ns)]
    for i in range(ns):
        ai, bi = segs[i]; bi_ = bbs[i]
        for j in range(i + 1, ns):
            bj_ = bbs[j]
            if bi_[0] > bj_[2] + 1e-9 or bj_[0] > bi_[2] + 1e-9 or bi_[1] > bj_[3] + 1e-9 or bj_[1] > bi_[3] + 1e-9:
                continue
            ts, us = _split_pair(ai, bi, segs[j][0], segs[j][1])
            if ts:
                params[i].extend(ts)
            if us:
                params[j].extend(us)
    # spatial grid of polygon bboxes
    cell = 64.0
    grid = {}
    pbbs = []
    for k, poly in enumerate(polys):
        x0, y0, x1, y1 = poly_bbox(poly)
        pbbs.append((x0, y0, x1, y1))
        for gx in range(int(math.floor(x0 / cell)), int(math.floor(x1 / cell)) + 1):
            for gy in range(int(math.floor(y0 / cell)), int(math.floor(y1 / cell)) + 1):
                grid.setdefault((gx, gy), []).append(k)

    def inside_union(x, y):
        cand = grid.get((int(math.floor(x / cell)), int(math.floor(y / cell))), ())
        for k in cand:
            bx0, by0, bx1, by1 = pbbs[k]
            if bx0 - 1e-6 <= x <= bx1 + 1e-6 and by0 - 1e-6 <= y <= by1 + 1e-6:
                if point_in_poly(x, y, polys[k]):
                    return True
        return False

    kept = {}
    for i, (a, b) in enumerate(segs):
        ts = sorted(params[i])
        uniq = [ts[0]]
        for t in ts[1:]:
            if t - uniq[-1] > 1e-9:
                uniq.append(t)
        for k in range(len(uniq) - 1):
            t0, t1 = uniq[k], uniq[k + 1]
            if t1 - t0 < 1e-12:
                continue
            A = (a[0] + (b[0] - a[0]) * t0, a[1] + (b[1] - a[1]) * t0)
            B = (a[0] + (b[0] - a[0]) * t1, a[1] + (b[1] - a[1]) * t1)
            L = math.hypot(B[0] - A[0], B[1] - A[1])
            if L < 1e-7:
                continue
            mx, my = (A[0] + B[0]) / 2, (A[1] + B[1]) / 2
            nx, ny = -(B[1] - A[1]) / L, (B[0] - A[0]) / L
            inL = inside_union(mx + nx * eps, my + ny * eps)
            inR = inside_union(mx - nx * eps, my - ny * eps)
            if inL and not inR:
                P0, P1 = A, B
            elif inR and not inL:
                P0, P1 = B, A
            else:
                continue
            ka = (round(P0[0], 4), round(P0[1], 4)); kb = (round(P1[0], 4), round(P1[1], 4))
            if ka == kb:
                continue
            kept[(ka, kb)] = (P0, P1)

    # chain boundary edges into loops
    vmap = {}
    verts = []

    def vid(p):
        key = (round(p[0], 3), round(p[1], 3))
        v = vmap.get(key)
        if v is None:
            v = len(verts)
            vmap[key] = v
            verts.append(key)
        return v

    edges = []
    for P0, P1 in kept.values():
        va, vb = vid(P0), vid(P1)
        if va != vb:
            edges.append((va, vb))
    out = {}
    for ei, (va, vb) in enumerate(edges):
        out.setdefault(va, []).append(ei)
    used = [False] * len(edges)
    loops = []
    for start in range(len(edges)):
        if used[start]:
            continue
        loop = []
        ei = start
        guard = 0
        while True:
            used[ei] = True
            va, vb = edges[ei]
            loop.append(va)
            cand = [e for e in out.get(vb, ()) if not used[e]]
            if not cand:
                # close if back at loop start
                if vb == loop[0]:
                    break
                # try to snap: find any vertex key equal
                break
            if len(cand) == 1:
                ei = cand[0]
            else:
                ax, ay = verts[va]
                bx, by = verts[vb]
                ang_rev = math.atan2(ay - by, ax - bx)

                def cw_delta(e):
                    vx, vy = verts[edges[e][1]]
                    ang = math.atan2(vy - by, vx - bx)
                    d = (ang_rev - ang) % (2 * math.pi)
                    return d if d > 1e-12 else 2 * math.pi

                ei = min(cand, key=cw_delta)
            guard += 1
            if guard > len(edges) + 5:
                break
        pts = [[verts[v][0], verts[v][1]] for v in loop]
        if len(pts) >= 3:
            pts = simplify_collinear(pts, tol=2e-3, nd=nd)
            if len(pts) >= 3 and poly_area(pts) > 1.0:
                loops.append(pts)
    # orient outer loops positively; bridge holes (negative) into nearest outer loop
    outers = [l for l in loops if signed_area(l) > 0]
    holes = [l for l in loops if signed_area(l) < 0]
    for hole in holes:
        if not outers:
            outers.append(list(reversed(hole)))
            continue
        # attach hole to the outer loop with nearest vertex
        hi = max(range(len(hole)), key=lambda i: (hole[i][0], hole[i][1]))
        hx, hy = hole[hi]
        best = None
        for oi, outer in enumerate(outers):
            for k, p in enumerate(outer):
                d = (p[0] - hx) ** 2 + (p[1] - hy) ** 2
                if best is None or d < best[0]:
                    best = (d, oi, k)
        _, oi, k = best
        outer = outers[oi]
        hseq = hole[hi:] + hole[:hi + 1]
        outers[oi] = outer[:k + 1] + hseq + [outer[k]] + outer[k + 1:]
    if verbose:
        print(f'union_polys: {len(polys)} polys -> {len(outers)} loops ({len(holes)} holes bridged), segs={len(segs)}, kept={len(kept)}')
    return outers


# --------------------------------------------------------------------------- region accumulator
class Region:
    def __init__(self, name):
        self.name = name
        self.rooms = []
        self.aux = []
        self.free = []
        self.walls_raw = []
        self.doors = []
        self.windows = []
        self.stairs = []
        self.openings_fill = []
        self.details = {}
        self.meta = {}

    # ---- cells
    def _check_poly(self, polygon, what):
        poly = [[round(float(p[0]), 6), round(float(p[1]), 6)] for p in polygon]
        assert len(poly) >= 3, f'{self.name}: {what} polygon too short'
        assert poly_area(poly) > 1.0, f'{self.name}: {what} degenerate polygon'
        for p in poly:
            assert -0.5 <= p[0] <= W + 0.5 and -0.5 <= p[1] <= H + 0.5, f'{self.name}: {what} vertex out of sheet {p}'
        return poly

    def add_room(self, node_id, polygon, role='room'):
        """Node room (preserved technical nodeId 'u:120:N'); name is applied in assemble.py from ROOM_NAMES.
        Center = polygon centroid, inside polygon."""
        assert isinstance(node_id, str) and node_id.startswith('u:120:'), f'bad nodeId {node_id}'
        assert all(r['nodeId'] != node_id for r in self.rooms), f'duplicate nodeId {node_id}'
        poly = self._check_poly(polygon, node_id)
        cx, cy = centroid(poly)
        if not point_in_poly(cx, cy, poly):
            raise AssertionError(f'{self.name}: {node_id} centroid not inside polygon')
        self.rooms.append({'nodeId': node_id, 'name': '', 'polygon': poly,
                           'center': [round(cx, 3), round(cy, 3)], 'role': role})

    def add_aux(self, polygon, role='aux'):
        """Auxiliary technical volume: NO nodeId, empty name."""
        poly = self._check_poly(polygon, f'aux({role})')
        cx, cy = centroid(poly)
        if not point_in_poly(cx, cy, poly):
            raise AssertionError(f'{self.name}: aux({role}) centroid not inside polygon')
        self.aux.append({'name': '', 'polygon': poly, 'center': [round(cx, 3), round(cy, 3)], 'role': role})

    def add_free(self, polygon, role='corridor'):
        """Free floor (corridor / hall / stair hall / landing): not a room, no marker."""
        poly = self._check_poly(polygon, f'free({role})')
        self.free.append({'polygon': poly, 'role': role})

    def add_stair(self, polygon, steps, name, flight=None):
        """Straight flight: 4-point polygon + steps (3..80) + optional axis [x0,y0,x1,y1] bottom->top + lane."""
        poly = self._check_poly(polygon, f'stair {name}')
        assert len(poly) == 4, f'{self.name}: stair {name} polygon must have 4 points'
        steps = int(steps)
        assert 3 <= steps <= 80, f'{self.name}: stair {name} steps {steps}'
        rec = {'polygon': poly, 'steps': steps, 'name': name}
        if flight is not None:
            rec['flight'] = [round(float(v), 3) for v in flight]
        self.stairs.append(rec)

    def add_wall(self, res):
        """Register a wall()/wall_arc() result: solid pieces + openings (doors/windows lists)."""
        assert res['pieces'], f'{self.name}: wall {res.get("name")} has no solid pieces'
        for p in res['pieces']:
            self._check_poly(p, f'wall {res.get("name")}')
        self.walls_raw.extend(res['pieces'])
        self.doors.extend(res['doors'])
        self.windows.extend(res['windows'])
        for op in res['openings']:
            # floor bridge across the opening (wall thickness x clear width) — for the slab union only
            x1, y1, x2, y2 = op['seg']
            dx, dy = x2 - x1, y2 - y1
            L = math.hypot(dx, dy) or 1.0
            h = op['thickness'] / 2.0
            nx, ny = -dy / L * h, dx / L * h
            self.openings_fill.append([[round(x1 + nx, 6), round(y1 + ny, 6)], [round(x2 + nx, 6), round(y2 + ny, 6)],
                                       [round(x2 - nx, 6), round(y2 - ny, 6)], [round(x1 - nx, 6), round(y1 - ny, 6)]])
            self.details.setdefault('openings', []).append({
                'wall': res.get('name', ''), 'kind': op['kind'], 'width': op['width'],
                'center': op['center'], 'thickness': op['thickness'], 'seg': op['seg']})

    def detail(self, kind, item):
        self.details.setdefault(kind, []).append(item)

    def result(self):
        return {'id': self.name, 'rooms': self.rooms, 'aux': self.aux, 'free': self.free,
                'walls_raw': self.walls_raw, 'doors': self.doors, 'windows': self.windows,
                'stairs': self.stairs, 'openings_fill': self.openings_fill,
                'details': self.details, 'meta': self.meta}


# --------------------------------------------------------------------------- shared seams / anchors
# Seam WEST <-> LOWER (fold):
#   y 2710..2972 : west-wing outer wall face a=327 (owned by WEST, thickness T_OUT, axis a=316)
#                  from (801.36, 2710) to (815.0, 2972)
#   y 2972..3110 : free corridor, seam x=815.0
#   y 3110..3375 : u35 west wall axis x=642 owned by LOWER (faces 638/646); WEST corner free ends at x=638
SEAM_FOLD_TOP = [P(327, 2727.004), P(327, 2988.435)]

# Seam LOWER <-> EAST:
#   arc radial wall alpha=0 along y=2710, x=2018..2558, owned by EAST, thickness T_OUT
#   (south face y=2721 is the north inner face of LOWER rooms block V / u47 / u46)
#   arc outer wall R=1462 starts at (2018,2710); LOWER top wall y=2710 ends at x=2018.
SEAM_ARC_X0 = 2018.0
SEAM_ARC_Y0 = 2710.0


def dump_json(obj, path):
    os.makedirs(os.path.dirname(os.path.abspath(path)), exist_ok=True)
    with open(path, 'w', encoding='utf-8') as f:
        json.dump(obj, f, ensure_ascii=False, separators=(',', ':'))


if __name__ == '__main__':
    # self-test of the union engine
    u = union_polys([rect(0, 0, 10, 10), rect(5, 0, 15, 10)], verbose=True)
    assert len(u) == 1 and abs(poly_area(u[0]) - 150) < 1e-6, u
    u = union_polys([rect(0, 0, 10, 10), rect(10, 0, 20, 10)], verbose=True)
    assert len(u) == 1 and abs(poly_area(u[0]) - 200) < 1e-6, u
    u = union_polys([rect(0, 0, 30, 6), rect(12, 0, 18, 30)], verbose=True)
    assert len(u) == 1 and abs(poly_area(u[0]) - (180 + 180 - 36)) < 1e-6, u
    u = union_polys([rect(0, 0, 10, 10), rect(20, 0, 30, 10)], verbose=True)
    assert len(u) == 2
    u = union_polys([rect(0, 0, 10, 10)] + [rect(0, 0, 10, 10)], verbose=True)
    assert len(u) == 1 and abs(poly_area(u[0]) - 100) < 1e-6
    print('core self-test ok')
