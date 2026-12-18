#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""south120/east/build_east.py — engineer E: east zone of sheet 120 (3rd floor, south wing).

Covers:
  * compass/arc V–I (outer arc R=1462, class wall R=1100, corridor window arc R=922, radial partitions,
    rooms u48..u56, split_u49 wall + free vestibule, corridor free loop, radial α=0 wall owned by EAST);
  * high-rise at node I: stair vestibule I (free hall_I), u58, wall_y1642, open gallery (former u57, part
    of free corridor), south wall with 4 windows, right outer wall x=3954 with free joint [[3954,1510],[3954,1630]];
  * big hall u59, rooms u60/u61, stair block D with tech enclosure (aux, role 'tech').

Geometry source: .studio/nav-ref/p3/drawing.md (incl. «Окончательная калибровка окон дуги» line 35),
contract: south120/CONTRACT.md, shared primitives: south120/core.py (imported, not copied).
Everything is built from exact axes / circles of the TZ, rooms clipped to inner wall faces.
"""
import json
import math
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
PARENT = os.path.dirname(HERE)
if PARENT not in sys.path:
    sys.path.insert(0, PARENT)

from core import (ARC_C, T_AUX, T_IN, T_OUT, T_STR, W, H, Region, arc_band, arc_pt, arc_pts, centroid,
                  dist_point_seg, dump_json, point_in_poly, poly_area, rect, simplify_collinear, union_polys, wall, wall_arc)

# --------------------------------------------------------------------------- constants
CX, CY = ARC_C  # (3480, 2710)

# compass radii (axes) and faces
R_OUT = 1462.0
R_OUT_IN = R_OUT - T_OUT / 2.0     # 1451
R_OUT_EX = R_OUT + T_OUT / 2.0     # 1473
R_CLS = 1100.0
T_CLS = 18.0                       # class wall thickness (lead instruction)
R_CLS_IN = R_CLS - T_CLS / 2.0     # 1091
R_CLS_EX = R_CLS + T_CLS / 2.0     # 1109
R_WIN = 922.0
R_WIN_IN = R_WIN - T_OUT / 2.0     # 911
R_WIN_EX = R_WIN + T_OUT / 2.0     # 933

ARC_STEP_ROOM = 0.1                # room/free arc sampling (deg): sagitta < union eps, still <= 1.0°
ARC_STEP_WALL = 1.0                # wall_arc() sampling (deg), <= 1.0° per TZ

T_PART = 9.0                       # radial room partitions of the ring
H_PART = T_PART / 2.0              # 4.5
T_DIV = 8.0                        # u48/u49 divider (T_IN)
T_STR_CLASS = 18.0
W_DIV_DOOR = 40.0                  # divider u48/u49 door at y=2660
W_SPLIT_DOOR = 34.0                # split_u49 door at x=2328
W_A0_DOOR = 54.0                   # arc_alpha0 door (tambour -> vestibule) at x=2316
X_DOOR_A0 = 2316.0
X_SPLIT_DOOR = 2328.0
Y_DIV_DOOR = 2660.0
Y_SPLIT_AXIS = 2578.0

X_VER = 3220.0                     # common vertical wall (u56 | vestibule I), axis
X_VER_W = X_VER - T_STR / 2.0      # 3211.5  west face (u56)
X_VER_E = X_VER + T_STR / 2.0      # 3228.5  east face (hall I)
Y_TOP = 1271.0                     # axis wall between hall u59 and vestibule I
Y_TOP_S = Y_TOP + T_STR / 2.0      # 1279.5  south face (hall I)
Y_TOP_N = Y_TOP - T_STR / 2.0      # 1262.5  north face (u59)
Y_A0 = 2710.0                      # radial wall α=0 axis
Y_A0_N = Y_A0 - T_OUT / 2.0        # 2699 north face (u48/u49, corridor)
Y_A0_S = Y_A0 + T_OUT / 2.0        # 2721 south face (LOWER rooms)
X_RIGHT = 3954.0                   # right outer wall axis (hall I, u58)
X_RIGHT_W = X_RIGHT - T_OUT / 2.0  # 3943

# stair vestibule I / u57 / u58
Y_1642 = 1642.0
Y_1642_N = Y_1642 - T_STR / 2.0    # 1633.5 (hall I)
Y_1642_S = Y_1642 + T_STR / 2.0    # 1650.5 (u57/u58)
Y_1813 = 1813.0
Y_1813_N = Y_1813 - T_OUT / 2.0    # 1802
Y_1813_S = Y_1813 + T_OUT / 2.0    # 1824
X_3764 = 3764.0
T_PART57 = T_IN                    # 8
X_3764_W = X_3764 - T_PART57 / 2.0  # 3760
X_3764_E = X_3764 + T_PART57 / 2.0  # 3768
CORNER_I = (3265.0, 1813.0)        # junction R=922 (α=76.5°) / wing south wall

# big hall u59
X_HALL_W = 3346.0                  # shifted −5 from 3341 (TZ allows ≤8)
X_HALL_E = 3942.0
Y_HALL_T = 422.0
X_HALL_W_E = X_HALL_W + T_OUT / 2.0   # 3357 (u59 west inner face)
X_HALL_E_W = X_HALL_E - T_OUT / 2.0   # 3931 (u59 east inner face)
Y_HALL_T_S = Y_HALL_T + T_STR / 2.0   # 430.5 (u59 north inner face)

# u60 / u61
X_WING_W = 3358.0
X_WING_E = 3925.0
X_3770 = 3770.0
Y_WING_T = 155.0
Y_WING_T_S = Y_WING_T + T_STR / 2.0   # 163.5
Y_HALL_T_N = Y_HALL_T - T_STR / 2.0   # 413.5 (u60/u61 south inner face)
T_PART61 = T_IN                       # 8

# stair block D
X_D_W = 3320.0
X_D_E = 3951.0
Y_D_T = 23.0
X_TECH = 3516.0
T_TECH = T_IN                         # 8

# angles
A_OUT_END = math.degrees(math.acos((CX - X_VER) / R_OUT))      # ≈79.757° (x=3220)
A_CLS_END = math.degrees(math.acos((CX - X_VER) / R_CLS))      # ≈76.327°
ANG_XY = 76.5                                                  # end of R=922 / wing corner

ANG_PART = [8.7, 18.3, 28.1, 38.6, 47.5, 57.4, 67.1]
ANG_DOORS_CLS = [4.5, 13.4, 23.3, 33.8, 43.2, 52.4, 62.4, 72.7]   # R=1100, width 49 (8 doors)
ANG_WIN_OUT = [5.2, 12.0, 15.5, 21.9, 25.4, 31.7, 35.1, 41.3, 44.6, 51.1, 54.5, 60.6, 64.0, 70.3, 73.9]
ANG_WIN_IN = [3.5, 13.9, 23.0, 32.7, 42.6, 52.1, 62.0, 72.3]
W_WIN_OUT = 68.0
W_DOOR_ARC = 49.0
W_WIN_IN = 70.0

# openings of the wing/hall
WIN_HALL_Y = [536.5, 691.5, 846.5, 1001.5, 1156.5]  # 5 symmetric windows (step 155), clear of facade pylons y=467/600
WIN_SIDE_W = 76.0
WIN_WING_Y = [244.0, 333.0]
WIN_WING_W = 70.0
WIN_SOUTH = [(3370.0, 86.0), (3515.0, 86.0), (3655.0, 86.0), (3852.0, 80.0)]

# openings of the three arc walls (single source: used both for wall_arc() and for room/free faces)
OPEN_OUT = [(a, W_WIN_OUT, 'window') for a in ANG_WIN_OUT]
OPEN_CLS = [(a, W_DOOR_ARC, 'door') for a in ANG_DOORS_CLS]
OPEN_WIN = [(a, W_WIN_IN, 'window') for a in ANG_WIN_IN]


# --------------------------------------------------------------------------- 2D helpers
def v_sub(a, b):
    return (a[0] - b[0], a[1] - b[1])


def v_add(a, b):
    return (a[0] + b[0], a[1] + b[1])


def v_mul(a, k):
    return (a[0] * k, a[1] * k)


def v_unit(a):
    L = math.hypot(a[0], a[1])
    return (a[0] / L, a[1] / L)


def line_inter(p1, p2, p3, p4):
    """Intersection of infinite lines p1p2 and p3p4."""
    x1, y1 = p1
    x2, y2 = p2
    x3, y3 = p3
    x4, y4 = p4
    d = (x1 - x2) * (y3 - y4) - (y1 - y2) * (x3 - x4)
    assert abs(d) > 1e-12, 'line_inter: parallel'
    px = ((x1 * y2 - y1 * x2) * (x3 - x4) - (x1 - x2) * (x3 * y4 - y3 * x4)) / d
    py = ((x1 * y2 - y1 * x2) * (y3 - y4) - (y1 - y2) * (x3 * y4 - y3 * x4)) / d
    return (px, py)


def ray_circle(p, d, R):
    """First intersection of ray p + s*d (s > 0, d unit) with circle (CX,CY), radius R."""
    ox, oy = p[0] - CX, p[1] - CY
    b = ox * d[0] + oy * d[1]
    c = ox * ox + oy * oy - R * R
    disc = b * b - c
    assert disc >= 0, 'ray_circle: no intersection'
    s = -b - math.sqrt(disc)
    if s <= 0:
        s = -b + math.sqrt(disc)
    return (p[0] + d[0] * s, p[1] + d[1] * s)


def inter_y(p1, p2, y):
    """Point on infinite line p1p2 with given y."""
    t = (y - p1[1]) / (p2[1] - p1[1])
    return (p1[0] + (p2[0] - p1[0]) * t, y)


def inter_x(p1, p2, x):
    t = (x - p1[0]) / (p2[0] - p1[0])
    return (x, p1[1] + (p2[1] - p1[1]) * t)


def r3(p):
    return [round(p[0], 3), round(p[1], 3)]


def add_pts(a, b):
    return [r3(p) for p in a] + [r3(p) for p in b]


# --------------------------------------------------------------------------- wall-face arc polylines
def _seg_angles(a0, a1, step):
    span = a1 - a0
    n = max(1, int(math.ceil(abs(span) / step - 1e-9)))
    return [a0 + span * i / n for i in range(n + 1)]


def _arc_step_oriented(a0, a1, R, step):
    """Same vertex layout as core.arc_pts for a0 < a1 (or reverse)."""
    if a0 <= a1:
        angs = _seg_angles(a0, a1, step)
    else:
        angs = list(reversed(_seg_angles(a1, a0, step)))
    return [[round(p[0], 3), round(p[1], 3)] for p in (arc_pt(a, R) for a in angs)]


def wall_arc_breaks(R_wall, a0, a1, openings, step=1.0):
    """Angle breakpoints exactly as used by core.wall_arc(): endpoints + jamb angles."""
    br = [a0]
    for pos, w, kind in openings:
        half = math.degrees((w / 2.0) / R_wall)
        br.append(pos - half)
        br.append(pos + half)
    br.append(a1)
    return sorted(br)


def face_arc(R_face, a_start, a_end, R_wall, w0, w1, openings, step=1.0):
    """Polyline along circle `R_face` from a_start to a_end (deg, any order) that EXACTLY reuses the
    vertex layout of the corresponding wall_arc(R_wall, ..., w0..w1, openings) face arcs: on solid pieces
    it coincides with the wall face polyline, across openings it coincides with an arc_band() threshold.
    """
    asc = a_start <= a_end
    lo, hi = (a_start, a_end) if asc else (a_end, a_start)
    br = wall_arc_breaks(R_wall, w0, w1, openings, step)
    angs, pts = [], []
    for i in range(len(br) - 1):
        sa = _seg_angles(br[i], br[i + 1], step)
        seg = [[round(p[0], 3), round(p[1], 3)] for p in (arc_pt(a, R_face) for a in sa)]
        if i > 0:
            sa = sa[1:]
            seg = seg[1:]
        angs += sa
        pts += seg
    out = [r3(arc_pt(lo, R_face))]
    for a, p in zip(angs, pts):
        if lo + 1e-9 < a < hi - 1e-9:
            out.append(p)
    out.append(r3(arc_pt(hi, R_face)))
    if not asc:
        out.reverse()
    return out


# --------------------------------------------------------------------------- ring rooms (u48..u56)
def ring_sector(a0, a1, r_in=R_CLS_EX, r_out=R_OUT_IN, h=H_PART):
    """Curved sector room clipped to inner faces of: class wall (r_in), outer arc (r_out) and
    radial partitions at a0/a1 (thickness 2h, faces offset h perpendicular to the radial axis)."""
    lo_o = a0 + math.degrees(math.asin(h / r_out))
    hi_o = a1 - math.degrees(math.asin(h / r_out))
    hi_i = a1 - math.degrees(math.asin(h / r_in))
    lo_i = a0 + math.degrees(math.asin(h / r_in))
    pts = face_arc(r_out, lo_o, hi_o, R_OUT, 0.0, A_OUT_END, OPEN_OUT)
    pts += face_arc(r_in, hi_i, lo_i, R_CLS, 0.0, A_CLS_END, OPEN_CLS)
    return pts


def room_u56():
    """Sector 67.1° .. vertical wall X=3220, clipped to faces R=1109 / R=1451 / x=3211.5."""
    a0 = 67.1
    lo_o = a0 + math.degrees(math.asin(H_PART / R_OUT_IN))
    lo_i = a0 + math.degrees(math.asin(H_PART / R_CLS_EX))
    dx = CX - X_VER_W
    ang_o = math.degrees(math.acos(dx / R_OUT_IN))
    ang_i = math.degrees(math.acos(dx / R_CLS_EX))
    y_i = CY - math.sqrt(R_CLS_EX ** 2 - dx ** 2)
    pts = face_arc(R_OUT_IN, lo_o, ang_o, R_OUT, 0.0, A_OUT_END, OPEN_OUT)   # ends at (3211.5, y_o)
    pts.append([X_VER_W, round(y_i, 3)])
    pts += face_arc(R_CLS_EX, ang_i, lo_i, R_CLS, 0.0, A_CLS_END, OPEN_CLS)
    # drop consecutive duplicate at the vertical wall / class arc junction
    out = [pts[0]]
    for p in pts[1:]:
        if abs(p[0] - out[-1][0]) + abs(p[1] - out[-1][1]) > 1e-6:
            out.append(p)
    if abs(out[0][0] - out[-1][0]) + abs(out[0][1] - out[-1][1]) < 1e-6:
        out.pop()
    return out


def u48_u49_parts():
    """Divider axis D0=(2260,2710) -> D1=(2280,2526), thickness 8; split_u49 wall and polygons.

    Corrections Astra 19.12: divider door moved to y=2660 (width 40); new thin transverse wall
    `split_u49` from the divider axis at S=(2274.35,2578) along 8.7° to the class wall body
    (R=1108, embedded 1 px), door width 34 at x=2328; u49 = upper compartment only, vestibule =
    former lower part of u49 (free floor).
    """
    D0 = (2260.0, 2710.0)
    D1 = (2280.0, 2526.0)
    u = v_unit(v_sub(D1, D0))
    n2 = (-u[1], u[0])                     # unit normal toward u49 (inner / centre side)
    n1 = (-n2[0], -n2[1])                  # toward u48 (outer side)
    hd = T_DIV / 2.0                       # 4
    f49 = (v_add(D0, v_mul(n2, hd)), v_add(D1, v_mul(n2, hd)))   # u49 face
    f48 = (v_add(D0, v_mul(n1, hd)), v_add(D1, v_mul(n1, hd)))   # u48 face
    # radial partition at 8.7°: e_r outward, e_t along +alpha
    ar = math.radians(8.7)
    er = (-math.cos(ar), -math.sin(ar))
    et = (math.sin(ar), -math.cos(ar))
    hi0 = v_add(v_add((CX, CY), v_mul(er, R_CLS_EX)), v_mul(et, H_PART))   # +alpha face (u48)
    hi1 = v_add(v_add((CX, CY), v_mul(er, R_OUT_IN)), v_mul(et, H_PART))
    lo0 = v_add(v_add((CX, CY), v_mul(er, R_CLS_EX)), v_mul(et, -H_PART))  # −alpha face (u49)
    lo1 = v_add(v_add((CX, CY), v_mul(er, R_OUT_IN)), v_mul(et, -H_PART))

    # u48 (outer): arc R=1451 -> radial 8.7 (+alpha face) -> divider face u48 -> y=Y_A0_N -> close
    ang_a = math.degrees(math.asin((CY - Y_A0_N) / R_OUT_IN))
    ang_hi_o = 8.7 + math.degrees(math.asin(H_PART / R_OUT_IN))
    P2 = line_inter(f48[0], f48[1], hi0, hi1)
    P1 = inter_y(f48[0], f48[1], Y_A0_N)
    u48 = face_arc(R_OUT_IN, ang_a, ang_hi_o, R_OUT, 0.0, A_OUT_END, OPEN_OUT)
    u48.append([round(P2[0], 3), round(P2[1], 3)])
    u48.append([round(P1[0], 3), round(P1[1], 3)])

    # divider door centre on the divider axis at y=2660 (width 40)
    t_door = (Y_A0 - Y_DIV_DOOR) / (D0[1] - D1[1])
    door_pt = v_add(D0, v_mul(v_sub(D1, D0), t_door))

    # --- split_u49 axis: S on divider axis at y=2578, direction parallel to 8.7° upper face
    S = inter_y(D0, D1, Y_SPLIT_AXIS)
    d = (math.cos(ar), math.sin(ar))                     # along split wall toward class arc
    nn = (d[1], -d[0])                                   # north/up normal (u49 side)
    R_SPLIT_END = R_CLS_EX - 1.0                         # 1108: 1 px inside class wall body
    ox, oy = S[0] - CX, S[1] - CY
    bb = ox * d[0] + oy * d[1]
    cc = ox * ox + oy * oy - R_SPLIT_END ** 2
    s_end = -bb - math.sqrt(bb * bb - cc)
    Eend = v_add(S, v_mul(d, s_end))
    s_door = (X_SPLIT_DOOR - S[0]) / d[0]
    split_door = v_add(S, v_mul(d, s_door))

    # faces of split wall (±4 along nn)
    up0 = v_add(S, v_mul(nn, hd))
    up1 = v_add(Eend, v_mul(nn, hd))
    dn0 = v_add(S, v_mul(nn, -hd))
    dn1 = v_add(Eend, v_mul(nn, -hd))

    # u49 (upper compartment): A_up -> arc R=1109 -> Lend -> Dp -> back along f49
    A_up = line_inter(f49[0], f49[1], up0, up1)
    B_up = ray_circle(up0, d, R_CLS_EX)
    ang_b_up = math.degrees(math.atan2(CY - B_up[1], CX - B_up[0]))
    ang_hi_i = 8.7 - math.degrees(math.asin(H_PART / R_CLS_EX))
    Dp = line_inter(f49[0], f49[1], lo0, lo1)
    u49 = [r3(A_up)]
    u49 += face_arc(R_CLS_EX, ang_b_up, ang_hi_i, R_CLS, 0.0, A_CLS_END, OPEN_CLS)
    u49.append(r3(Dp))

    # vestibule (former lower part of u49, free): A0 -> A_dn -> B_dn -> arc R=1109 down -> B0 -> A0
    A0 = inter_y(f49[0], f49[1], Y_A0_N)
    A_dn = line_inter(f49[0], f49[1], dn0, dn1)
    B_dn = ray_circle(dn0, d, R_CLS_EX)
    ang_b_dn = math.degrees(math.atan2(CY - B_dn[1], CX - B_dn[0]))
    dx0 = math.sqrt(R_CLS_EX ** 2 - (CY - Y_A0_N) ** 2)
    B0 = (CX - dx0, Y_A0_N)
    ang_b0 = math.degrees(math.atan2(CY - B0[1], CX - B0[0]))
    vest = [r3(A0), r3(A_dn)]
    vest += face_arc(R_CLS_EX, ang_b0, ang_b_dn, R_CLS, 0.0, A_CLS_END, OPEN_CLS)[::-1]
    ded = [vest[0]]
    for p in vest[1:]:
        if abs(p[0] - ded[-1][0]) + abs(p[1] - ded[-1][1]) > 1e-6:
            ded.append(p)
    if abs(ded[0][0] - ded[-1][0]) + abs(ded[0][1] - ded[-1][1]) < 1e-6:
        ded.pop()
    vest = ded

    return {'D0': D0, 'D1': D1, 'u48': u48, 'u49': u49, 'vestibule': vest, 'door_pt': door_pt,
            'split': {'S': S, 'Eend': Eend, 'door_pt': split_door}}


# --------------------------------------------------------------------------- build
def build():
    R = Region('east')
    div = u48_u49_parts()
    sp = div['split']

    # ======================================================================= COMPASS (циркуль)
    # --- walls of the arc
    # arc_alpha0: tambour u47 -> vestibule door x=2316 w=54
    R.add_wall(wall((2018.0, Y_A0), (2558.0, Y_A0), T_OUT,
                    openings=[((X_DOOR_A0, Y_A0), W_A0_DOOR, 'door')],
                    ext0=11.0, ext1=11.0, name='arc_alpha0'))
    R.add_wall(wall_arc(R_OUT, T_OUT, 0.0, A_OUT_END, openings=OPEN_OUT,
                        step=ARC_STEP_WALL, name='arc_outer_R1462'))
    R.add_wall(wall_arc(R_CLS, T_CLS, 0.0, A_CLS_END, openings=OPEN_CLS,
                        step=ARC_STEP_WALL, name='arc_class_R1100'))
    R.add_wall(wall_arc(R_WIN, T_OUT, 0.0, ANG_XY, openings=OPEN_WIN,
                        step=ARC_STEP_WALL, name='arc_corridor_R922'))
    # radial partitions (thickness 9) 8.7 .. 67.1, fused into class wall and outer arc
    for a in ANG_PART:
        R.add_wall(wall(arc_pt(a, R_CLS_IN), arc_pt(a, R_OUT_EX), T_PART, name='part_%g' % a))
    # divider u48 | u49 (thickness 8, door at y=2660 width 40)
    R.add_wall(wall(div['D0'], div['D1'], T_DIV,
                    openings=[(div['door_pt'], W_DIV_DOOR, 'door')], ext1=6.0, name='div_u48_u49'))
    # thin transverse wall split_u49 (thickness 8) from divider axis S to class wall body (R=1108),
    # door width 34 at x=2328
    R.add_wall(wall(sp['S'], sp['Eend'], T_DIV,
                    openings=[(sp['door_pt'], W_SPLIT_DOOR, 'door')], name='split_u49'))

    # --- individual room u56 and vertical wall X=3220 (u56 | vestibule I)
    R.add_wall(wall((X_VER, Y_TOP), (X_VER, Y_1642), T_STR, ext0=T_STR / 2.0, ext1=0.0, name='wall_X3220'))
    R.add_room('u:120:56', room_u56(), role='room')

    # --- ring rooms u50..u55
    sec = [(8.7, 18.3, 50), (18.3, 28.1, 51), (28.1, 38.6, 52), (38.6, 47.5, 53),
           (47.5, 57.4, 54), (57.4, 67.1, 55)]
    for a0, a1, n in sec:
        R.add_room('u:120:%d' % n, ring_sector(a0, a1), role='room')
    R.add_room('u:120:48', div['u48'], role='room')
    R.add_room('u:120:49', div['u49'], role='room')
    # free vestibule = former lower part of u49 (below split_u49), through to the arc_alpha0 door
    R.add_free(div['vestibule'], role='vestibule')

    # --- free corridor of the arc (R 933..1091) merged with the open gallery at node I
    # (former u57 is no longer a room; jumper_u57 removed)
    a0_out = math.degrees(math.asin((CY - Y_A0_N) / R_WIN_EX))
    a0_in = math.degrees(math.asin((CY - Y_A0_N) / R_CLS_IN))
    corridor = []
    corridor += face_arc(R_WIN_EX, a0_out, ANG_XY, R_WIN, 0.0, ANG_XY, OPEN_WIN)
    corridor += [[3263.0, Y_1813_N], [X_3764_W, Y_1813_N], [X_3764_W, Y_1642_S]]
    corridor += face_arc(R_CLS_IN, A_CLS_END, a0_in, R_CLS, 0.0, A_CLS_END, OPEN_CLS)
    corridor = [r3(p) for p in corridor]
    # drop consecutive duplicates if any
    ded = [corridor[0]]
    for p in corridor[1:]:
        if abs(p[0] - ded[-1][0]) + abs(p[1] - ded[-1][1]) > 1e-6:
            ded.append(p)
    if abs(ded[0][0] - ded[-1][0]) + abs(ded[0][1] - ded[-1][1]) < 1e-6:
        ded.pop()
    R.add_free(ded, role='corridor')

    # ======================================================================= WING (узел I)
    # --- walls
    R.add_wall(wall((X_VER, Y_TOP), (X_RIGHT, Y_TOP), T_STR,
                    openings=[((3318.0, Y_TOP), 50.0, 'window'), ((3660.0, Y_TOP), 70.0, 'portal')],
                    name='wall_y1271'))
    # P0: free tower-joint passage 1510..1630 through x=3943..3965: two solid runs, NO door/sill
    R.add_wall(wall((X_RIGHT, Y_TOP), (X_RIGHT, 1510.0), T_OUT, ext0=T_STR / 2.0, ext1=0.0,
                    name='wing_x3954_north'))
    R.add_wall(wall((X_RIGHT, 1630.0), (X_RIGHT, Y_1813), T_OUT, ext0=0.0, ext1=T_OUT / 2.0,
                    name='wing_x3954_south'))
    # P1: two internal pylons 27x47 (centres 3587,1375 and 3587,1525) are WALLS (not rooms)
    R.add_wall(wall((3587.0, 1375.0 - 23.5), (3587.0, 1375.0 + 23.5), 27.0, name='pylon_I_1'))
    R.add_wall(wall((3587.0, 1525.0 - 23.5), (3587.0, 1525.0 + 23.5), 27.0, name='pylon_I_2'))
    # wall_y1642 extended left to x=3216 (embedded into the class wall body R 1091..1109);
    # jumper_u57 removed, former u57 is the open gallery (part of free corridor)
    R.add_wall(wall((3216.0, Y_1642), (X_RIGHT, Y_1642), T_STR,
                    openings=[((3680.0, Y_1642), 46.0, 'door')], ext1=T_OUT / 2.0, name='wall_y1642'))
    R.add_wall(wall(CORNER_I, (X_RIGHT, Y_1813), T_OUT,
                    openings=[((x, Y_1813), w, 'window') for x, w in WIN_SOUTH],
                    ext0=4.0, ext1=T_OUT / 2.0, name='wall_y1813'))
    R.add_wall(wall((X_3764, Y_1642), (X_3764, Y_1813), T_PART57,
                    openings=[((X_3764, 1720.0), 46.0, 'door')], name='part_x3764'))

    # --- hall I (vestibule, free, role 'hall_I')
    hall_I = rect(X_VER_E, Y_TOP_S, X_RIGHT_W, Y_1642_N)
    R.add_free(hall_I, role='hall_I')

    # --- u58 only (u57 removed: open gallery in free corridor)
    u58 = rect(X_3764_E, Y_1642_S, X_RIGHT_W, Y_1813_N)
    R.add_room('u:120:58', u58, role='room')

    # ======================================================================= BIG HALL u59
    R.add_wall(wall((X_HALL_W, Y_HALL_T), (X_HALL_W, Y_TOP_N), T_OUT,
                    openings=[((X_HALL_W, y), WIN_SIDE_W, 'window') for y in WIN_HALL_Y],
                    ext0=T_STR / 2.0, name='hall_x3346'))
    R.add_wall(wall((X_HALL_E, Y_HALL_T), (X_HALL_E, Y_TOP), T_OUT,
                    openings=[((X_HALL_E, y), WIN_SIDE_W, 'window') for y in WIN_HALL_Y],
                    ext0=T_STR / 2.0, name='hall_x3942'))
    R.add_wall(wall((X_HALL_W, Y_HALL_T), (X_HALL_E, Y_HALL_T), T_STR,
                    openings=[((3464.0, Y_HALL_T), 70.0, 'portal'), ((3810.0, Y_HALL_T), 70.0, 'portal')],
                    name='hall_y422'))
    R.add_room('u:120:59', rect(X_HALL_W_E, Y_HALL_T_S, X_HALL_E_W, Y_TOP_N), role='room')

    # ======================================================================= u60 / u61
    R.add_wall(wall((X_WING_W, Y_WING_T), (X_WING_W, Y_HALL_T), T_OUT,
                    openings=[((X_WING_W, y), WIN_WING_W, 'window') for y in WIN_WING_Y],
                    name='u60_x3358'))
    R.add_wall(wall((X_WING_E, Y_WING_T), (X_WING_E, Y_HALL_T), T_OUT,
                    openings=[((X_WING_E, y), WIN_WING_W, 'window') for y in WIN_WING_Y],
                    name='u61_x3925'))
    R.add_wall(wall((X_3770, Y_WING_T), (X_3770, Y_HALL_T), T_PART61,
                    openings=[((X_3770, 290.0), 46.0, 'door')], name='part_x3770'))
    u60 = rect(X_WING_W + T_OUT / 2.0, Y_WING_T_S, X_3770 - T_PART61 / 2.0, Y_HALL_T_N)
    u61 = rect(X_3770 + T_PART61 / 2.0, Y_WING_T_S, X_WING_E - T_OUT / 2.0, Y_HALL_T_N)
    R.add_room('u:120:60', u60, role='room')
    R.add_room('u:120:61', u61, role='room')

    # ======================================================================= STAIR BLOCK D
    R.add_wall(wall((X_D_W, Y_D_T), (X_D_E, Y_D_T), T_OUT, ext0=T_OUT / 2.0, ext1=T_OUT / 2.0,
                    name='D_y23'))
    R.add_wall(wall((X_D_W, Y_D_T), (X_D_W, Y_WING_T), T_OUT, name='D_x3320'))
    R.add_wall(wall((X_D_E, Y_D_T), (X_D_E, Y_WING_T), T_OUT, name='D_x3951'))
    R.add_wall(wall((X_D_W, Y_WING_T), (X_D_E, Y_WING_T), T_STR,
                    openings=[((3800.0, Y_WING_T), 46.0, 'door')],
                    ext0=T_OUT / 2.0, ext1=T_OUT / 2.0, name='wall_y155'))
    R.add_wall(wall((X_TECH, Y_D_T), (X_TECH, Y_WING_T), T_TECH,
                    openings=[((X_TECH, 120.0), 46.0, 'door')], name='tech_x3516'))

    # free landing D (left of tech partition, includes stair flights)
    landing = rect(X_D_W + T_OUT / 2.0, Y_D_T + T_OUT / 2.0, X_TECH - T_TECH / 2.0, Y_WING_T - T_STR / 2.0)
    R.add_free(landing, role='hall_D')
    # tech enclosure (aux, no nodeId)
    tech = rect(X_TECH + T_TECH / 2.0, Y_D_T + T_OUT / 2.0, X_D_E - T_OUT / 2.0, Y_WING_T - T_STR / 2.0)
    R.add_aux(tech, role='tech')

    # ======================================================================= THRESHOLDS (free floor in
    # interior door/portal openings; real wall gaps stay empty in walls_raw, thresholds only mark the
    # walkable floor strip across the wall thickness so rooms+free+walls form one contour without holes)
    for pos, w, kind in OPEN_CLS:
        half = math.degrees((w / 2.0) / R_CLS)
        R.add_free(arc_band(R_CLS_IN, R_CLS_EX, pos - half, pos + half, ARC_STEP_WALL), role='threshold')

    def sill(p0, p1, t, center, w, name=''):
        u = v_unit(v_sub(p1, p0))
        n = (-u[1], u[0])
        a = v_add(center, v_add(v_mul(u, -w / 2.0), v_mul(n, t / 2.0)))
        b = v_add(center, v_add(v_mul(u, w / 2.0), v_mul(n, t / 2.0)))
        c = v_add(center, v_add(v_mul(u, w / 2.0), v_mul(n, -t / 2.0)))
        d = v_add(center, v_add(v_mul(u, -w / 2.0), v_mul(n, -t / 2.0)))
        R.add_free([[round(p[0], 3), round(p[1], 3)] for p in (a, b, c, d)], role='threshold')

    sill(div['D0'], div['D1'], T_DIV, div['door_pt'], W_DIV_DOOR, 'div_u48_u49')
    sill(sp['S'], sp['Eend'], T_DIV, sp['door_pt'], W_SPLIT_DOOR, 'split_u49')
    sill((2018.0, Y_A0), (2558.0, Y_A0), T_OUT, (X_DOOR_A0, Y_A0), W_A0_DOOR, 'arc_alpha0')
    sill((3216.0, Y_1642), (X_RIGHT, Y_1642), T_STR, (3680.0, Y_1642), 46.0, 'wall_y1642')
    sill((X_3764, Y_1642), (X_3764, Y_1813), T_PART57, (X_3764, 1720.0), 46.0, 'part_x3764')
    sill((X_VER, Y_TOP), (X_RIGHT, Y_TOP), T_STR, (3660.0, Y_TOP), 70.0, 'wall_y1271')
    sill((X_HALL_W, Y_HALL_T), (X_HALL_E, Y_HALL_T), T_STR, (3464.0, Y_HALL_T), 70.0, 'hall_y422a')
    sill((X_HALL_W, Y_HALL_T), (X_HALL_E, Y_HALL_T), T_STR, (3810.0, Y_HALL_T), 70.0, 'hall_y422b')
    sill((X_3770, Y_WING_T), (X_3770, Y_HALL_T), T_PART61, (X_3770, 290.0), 46.0, 'part_x3770')
    sill((X_D_W, Y_WING_T), (X_D_E, Y_WING_T), T_STR, (3800.0, Y_WING_T), 46.0, 'wall_y155')
    sill((X_TECH, Y_D_T), (X_TECH, Y_WING_T), T_TECH, (X_TECH, 120.0), 46.0, 'tech_x3516')

    # ======================================================================= STAIRS
    # stair I: three horizontal flights x=3290..3470
    for nm, y0, y1, st, rev in (('I-1', 1292.0, 1354.0, 8, False), ('I-2', 1408.0, 1510.0, 11, True), ('I-3', 1568.0, 1630.0, 8, False)):
        cy = (y0 + y1) / 2.0
        R.add_stair([[3290.0, y0], [3470.0, y0], [3470.0, y1], [3290.0, y1]], st, nm,
                    flight=([3470.0, cy, 3290.0, cy] if rev else [3290.0, cy, 3470.0, cy]))
    # stair D: two counter horizontal flights in the band x=3408..3512 (up to partition face x=3516-4)
    R.add_stair([[3408.0, 35.0], [3512.0, 35.0], [3512.0, 85.0], [3408.0, 85.0]], 8, 'D-1',
                flight=[3408.0, 60.0, 3512.0, 60.0])
    R.add_stair([[3408.0, 93.0], [3512.0, 93.0], [3512.0, 145.0], [3408.0, 145.0]], 8, 'D-2',
                flight=[3512.0, 119.0, 3408.0, 119.0])

    # ======================================================================= DETAILS
    # short steps across the left strip x=3228.5..3290 near the upper and lower edges of hall I
    steps_short = []
    for k in range(7):
        ys = Y_TOP_S + 10.5 + k * 10.5            # 1290 .. 1353
        steps_short.append([X_VER_E, round(ys, 2), 3290.0, round(ys, 2)])
    for k in range(7):
        ys = Y_1642_N - 10.5 - k * 10.5           # 1623 .. 1560
        steps_short.append([X_VER_E, round(ys, 2), 3290.0, round(ys, 2)])
    R.details['steps_short'] = steps_short

    # two pylons 27×47 at x=3587, y=1350±... centres y=1375 and 1525 (details only, no marker)
    R.details['pylons'] = [rect(3587.0 - 13.5, 1375.0 - 23.5, 3587.0 + 13.5, 1375.0 + 23.5),
                           rect(3587.0 - 13.5, 1525.0 - 23.5, 3587.0 + 13.5, 1525.0 + 23.5)]
    # tower joint: clean free passage through the right wall between y=1510 and 1630 (no door, no sill)
    R.details['joints'] = [[[3954, 1510], [3954, 1630]]]
    R.details['joint_passage'] = {'x': [3943.0, 3965.0], 'y': [1510.0, 1630.0], 'axis': 3954.0}
    # rounded pylons on the outer silhouette (top / right), centers on wall axes
    # 4 symmetric pairs of semicircular facade protrusions (r=20), clear of actual windows:
    # D block: y=38,133 on x=3320 & 3951; hall u59: y=467,600 on x=3346 & 3942
    R.details['rounded_pylons'] = [
        {'center': [3320.0, 38.0], 'r': 20.0}, {'center': [3320.0, 133.0], 'r': 20.0},
        {'center': [3951.0, 38.0], 'r': 20.0}, {'center': [3951.0, 133.0], 'r': 20.0},
        {'center': [3346.0, 467.0], 'r': 20.0}, {'center': [3346.0, 600.0], 'r': 20.0},
        {'center': [3942.0, 467.0], 'r': 20.0}, {'center': [3942.0, 600.0], 'r': 20.0},
    ]
    # 2–3 thin "cabinet" lines in the corridor (photo protrusions; pure arc not distorted)
    cabs = []
    for (a_a, a_b, rr) in ((19.6, 22.1, 1066.0), (37.0, 40.5, 1066.0), (58.6, 61.0, 1066.0)):
        cabs.append([[round(p[0], 2), round(p[1], 2)] for p in arc_pts(a_a, a_b, rr, 1.0)])
    R.details['cabinets'] = cabs

    R.meta = {
        'zone': 'east',
        'sheet': 120,
        'engineer': 'E',
        'seam_point': [3954, 1570],
        'nodeIds': ['u:120:%d' % n for n in list(range(48, 57)) + list(range(58, 62))],
        'thickness': {'T_OUT': T_OUT, 'T_STR': T_STR, 'T_STR_CLASS': T_CLS, 'T_PART_RING': T_PART,
                      'T_IN': T_IN, 'T_AUX': T_AUX},
        'arc_angles_deg': {'outer_end': round(A_OUT_END, 4), 'class_end': round(A_CLS_END, 4),
                           'corridor_end': ANG_XY},
        'window_calibration': 'drawing.md line 35 (final): 15 outer / 8 inner windows',
    }
    return R.result()


# --------------------------------------------------------------------------- validation (CLI)
def _is_simple(poly, eps=1e-9):
    n = len(poly)
    if n < 3 or poly_area(poly) < 1e-9:
        return False

    def o(a, b, c):
        return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])

    def on(a, b, c):
        return (min(a[0], b[0]) - eps <= c[0] <= max(a[0], b[0]) + eps and
                min(a[1], b[1]) - eps <= c[1] <= max(a[1], b[1]) + eps)

    for i in range(n):
        a, b = poly[i], poly[(i + 1) % n]
        if abs(a[0] - b[0]) + abs(a[1] - b[1]) < eps:
            return False
        for j in range(i + 1, n):
            if j == i or (j + 1) % n == i or (i + 1) % n == j:
                continue
            c, d = poly[j], poly[(j + 1) % n]
            o1, o2, o3, o4 = o(a, b, c), o(a, b, d), o(c, d, a), o(c, d, b)
            if ((o1 > eps and o2 < -eps) or (o1 < -eps and o2 > eps)) and \
               ((o3 > eps and o4 < -eps) or (o3 < -eps and o4 > eps)):
                return False
            if abs(o1) <= eps and on(a, b, c):
                return False
            if abs(o2) <= eps and on(a, b, d):
                return False
            if abs(o3) <= eps and on(c, d, a):
                return False
            if abs(o4) <= eps and on(c, d, b):
                return False
    return True


def _strict_in_walls(x, y, walls, eps=0.02):
    for p in walls:
        if point_in_poly(x, y, p):
            n = len(p)
            d = min(dist_point_seg(x, y, p[i][0], p[i][1], p[(i + 1) % n][0], p[(i + 1) % n][1])
                    for i in range(n))
            if d > eps:
                return True
    return False


def _polys_overlap(p, q):
    """True if interiors of simple polygons p and q intersect (proper edge crossing or vertex inside)."""
    eps = 1e-9

    def o(a, b, c):
        return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])

    def proper(a, b, c, d):
        o1, o2, o3, o4 = o(a, b, c), o(a, b, d), o(c, d, a), o(c, d, b)
        return ((o1 > eps and o2 < -eps) or (o1 < -eps and o2 > eps)) and \
               ((o3 > eps and o4 < -eps) or (o3 < -eps and o4 > eps))

    def inside_strict(pt, poly):
        if not point_in_poly(pt[0], pt[1], poly):
            return False
        n = len(poly)
        d = min(dist_point_seg(pt[0], pt[1], poly[i][0], poly[i][1], poly[(i + 1) % n][0], poly[(i + 1) % n][1])
                for i in range(n))
        return d > 1e-6

    for i in range(len(p)):
        a, b = p[i], p[(i + 1) % len(p)]
        for j in range(len(q)):
            c, d = q[j], q[(j + 1) % len(q)]
            if proper(a, b, c, d):
                return True
        if inside_strict(a, q):
            return True
    for c in q:
        if inside_strict(c, p):
            return True
    return False


def validate(res):
    errs = []
    rooms = res['rooms']
    ids = sorted(r['nodeId'] for r in rooms)
    exp = sorted('u:120:%d' % n for n in list(range(48, 57)) + list(range(58, 62)))
    if ids != exp:
        errs.append('nodeIds mismatch: %s' % ids)
    if len(rooms) != 13:
        errs.append('rooms count %d != 13' % len(rooms))
    for r in rooms:
        if r['name'] != '':
            errs.append('%s name not empty' % r['nodeId'])
        if not _is_simple(r['polygon']):
            errs.append('%s polygon not simple' % r['nodeId'])
        if not point_in_poly(r['center'][0], r['center'][1], r['polygon']):
            errs.append('%s centre not inside' % r['nodeId'])
        if abs(r['center'][0] - centroid(r['polygon'])[0]) > 0.01 or abs(r['center'][1] - centroid(r['polygon'])[1]) > 0.01:
            errs.append('%s centre != centroid' % r['nodeId'])
    if len(res['aux']) != 1 or any(a.get('role') != 'tech' for a in res['aux']) or any('nodeId' in a for a in res['aux']):
        errs.append('aux must be exactly one tech volume without nodeId')
    for st in res['stairs']:
        if len(st['polygon']) != 4 or not (3 <= st['steps'] <= 80):
            errs.append('bad stair %s' % st['name'])
    if len(res['stairs']) != 5:
        errs.append('stairs count %d != 5' % len(res['stairs']))
    if len(res['windows']) != 42:
        errs.append('windows count %d != 42' % len(res['windows']))
    if len(res['doors']) != 19:
        errs.append('doors count %d != 19' % len(res['doors']))
    # expected door centres (new/critical doors)
    dc = [((s[0] + s[2]) / 2.0, (s[1] + s[3]) / 2.0) for s in res['doors']]
    for pt, nm in (((2265.435, 2660.0), 'divider u48/u49 y=2660'),
                   ((2328.0, 2586.21), 'split_u49 x=2328'),
                   ((2316.0, 2710.0), 'arc_alpha0 x=2316'),
                   ((3680.0, 1642.0), 'wall_y1642 x=3680'),
                   ((3764.0, 1720.0), 'part_x3764 y=1720')):
        if not any(abs(c[0] - pt[0]) <= 0.02 and abs(c[1] - pt[1]) <= 0.02 for c in dc):
            errs.append('missing door %s at %s' % (nm, (pt,)))
    # free floor roles
    byrole = {}
    for f in res['free']:
        byrole.setdefault(f['role'], []).append(f)
        if not _is_simple(f['polygon']):
            errs.append('free %s polygon not simple' % f['role'])
    for role, cnt in (('corridor', 1), ('vestibule', 1), ('hall_I', 1), ('hall_D', 1)):
        if len(byrole.get(role, [])) != cnt:
            errs.append('free role %s count %d != %d' % (role, len(byrole.get(role, [])), cnt))
    if len(byrole.get('threshold', [])) != len(OPEN_CLS) + 11:
        errs.append('threshold count %d != %d' % (len(byrole.get('threshold', [])), len(OPEN_CLS) + 11))
    by_id = {r['nodeId']: r for r in rooms}
    r49 = by_id.get('u:120:49')
    if r49:
        c49 = r49['center']
        if abs(c49[0] - 2330.64) > 1.0 or abs(c49[1] - 2560.59) > 1.0:
            errs.append('u49 centroid %s not near (2330.6,2560.6)' % (c49,))
        if not point_in_poly(2330.0, 2559.0, r49['polygon']):
            errs.append('u49: (2330,2559) not inside')
        if point_in_poly(2316.0, 2690.0, r49['polygon']):
            errs.append('u49: (2316,2690) inside')
    vf = byrole.get('vestibule', [])
    if len(vf) == 1:
        pv = vf[0]['polygon']
        cv = centroid(pv)
        if abs(cv[0] - 2321.1) > 1.0 or abs(cv[1] - 2645.0) > 1.0:
            errs.append('vestibule centroid %s not near (2321.1,2645.0)' % (cv,))
        if not point_in_poly(2330.0, 2650.0, pv):
            errs.append('vestibule: (2330,2650) not inside')
        if point_in_poly(2330.0, 2559.0, pv):
            errs.append('vestibule: (2330,2559) inside')
        if r49 and _polys_overlap(pv, r49['polygon']):
            errs.append('vestibule overlaps u49')
    cf = byrole.get('corridor', [])
    if len(cf) == 1:
        pc = cf[0]['polygon']
        for pt in ((3500.0, 1700.0), (3700.0, 1750.0), (3300.0, 1700.0), (3230.0, 1750.0), (3200.0, 1660.0)):
            if not point_in_poly(pt[0], pt[1], pc):
                errs.append('corridor: %s not inside' % (pt,))
            if _strict_in_walls(pt[0], pt[1], res['walls_raw']):
                errs.append('corridor point %s inside wall' % (pt,))
        if 'u:120:58' in by_id and _polys_overlap(pc, by_id['u:120:58']['polygon']):
            errs.append('corridor overlaps u58')
        if 'u:120:56' in by_id and _polys_overlap(pc, by_id['u:120:56']['polygon']):
            errs.append('corridor overlaps u56')
    hf = byrole.get('hall_I', [])
    if len(hf) == 1:
        exp_hi = [[round(p[0], 6), round(p[1], 6)] for p in rect(X_VER_E, Y_TOP_S, X_RIGHT_W, Y_1642_N)]
        if sorted(map(tuple, hf[0]['polygon'])) != sorted(map(tuple, exp_hi)):
            errs.append('hall_I polygon changed')
    # tower corner: wall_y1642 extends to x=3216 embedded into class wall, no gap at X3220 junction
    for pt in ((3235.0, 1642.0), (3260.0, 1642.0), (3285.0, 1642.0), (3225.0, 1640.0), (3225.0, 1646.0)):
        if not _strict_in_walls(pt[0], pt[1], res['walls_raw']):
            errs.append('wall coverage missing at %s' % (pt,))
    if _strict_in_walls(3680.0, 1642.0, res['walls_raw']):
        errs.append('wall_y1642 door (3680,1642) blocked')
    if (res.get('meta') or {}).get('nodeIds') != ['u:120:%d' % n for n in list(range(48, 57)) + list(range(58, 62))]:
        errs.append('meta nodeIds mismatch')
    if 'poi' in (res.get('details') or {}):
        errs.append('details.poi still present')
    # sheet bounds
    polys = []
    for r in rooms:
        polys.append(r['polygon'])
    for a in res['aux']:
        polys.append(a['polygon'])
    for f in res['free']:
        polys.append(f['polygon'])
    polys += res['walls_raw']
    for p in polys:
        for q in p:
            if not (-0.5 <= q[0] <= W + 0.5 and -0.5 <= q[1] <= H + 0.5):
                errs.append('vertex out of sheet %s' % (q,))
                break
    # union: all rooms + aux + free + walls_raw must be one solid contour without holes
    u = union_polys(polys)
    if len(u) != 1:
        errs.append('union loops = %d != 1' % len(u))
    # duplicate-vertex "bridges" indicate a hole was bridged
    holes = 0
    for loop in u:
        for i in range(len(loop)):
            a = loop[i]
            b = loop[(i + 1) % len(loop)]
            if abs(a[0] - b[0]) < 1e-6 and abs(a[1] - b[1]) < 1e-6:
                holes += 1
    if holes:
        errs.append('union has bridged holes: %d' % holes)
    return errs, u


# --------------------------------------------------------------------------- preview
def draw_preview(res, path):
    from PIL import Image, ImageDraw, ImageFont

    def font(sz):
        for fp in ('/System/Library/Fonts/Supplemental/Arial.ttf',
                   '/System/Library/Fonts/Supplemental/Arial Unicode.ttf',
                   '/System/Library/Fonts/Helvetica.ttc'):
            try:
                return ImageFont.truetype(fp, sz)
            except Exception:
                pass
        return ImageFont.load_default()

    # bbox from all geometry + pylons
    xs, ys = [], []
    for r in res['rooms']:
        for p in r['polygon']:
            xs.append(p[0]); ys.append(p[1])
    for k in ('aux', 'free'):
        for it in res[k]:
            for p in it['polygon']:
                xs.append(p[0]); ys.append(p[1])
    for p in res['walls_raw']:
        for q in p:
            xs.append(q[0]); ys.append(q[1])
    for rp in res['details'].get('rounded_pylons', []):
        xs += [rp['center'][0] - rp['r'], rp['center'][0] + rp['r']]
        ys += [rp['center'][1] - rp['r'], rp['center'][1] + rp['r']]
    bx0, bx1 = min(xs) - 30.0, max(xs) + 30.0
    by0, by1 = min(ys) - 40.0, max(ys) + 30.0
    sc = 0.56
    pad = 14
    Wp = int((bx1 - bx0) * sc) + 2 * pad
    Hp = int((by1 - by0) * sc) + 2 * pad
    img = Image.new('RGB', (Wp, Hp), (255, 255, 255))
    dr = ImageDraw.Draw(img)

    def S(p):
        return ((p[0] - bx0) * sc + pad, (p[1] - by0) * sc + pad)

    def poly(pts, fill=None, outline=None, width=1):
        dr.polygon([S(p) for p in pts], fill=fill)
        if outline:
            dr.line([S(p) for p in pts] + [S(pts[0])], fill=outline, width=width)

    # rooms
    for r in res['rooms']:
        poly(r['polygon'], fill=(250, 251, 253), outline=(170, 182, 196), width=1)
    for a in res['aux']:
        poly(a['polygon'], fill=(233, 233, 233), outline=(160, 160, 160), width=1)
    for f in res['free']:
        col = (226, 238, 252) if f['role'] == 'corridor' else (225, 240, 250)
        poly(f['polygon'], fill=col, outline=(150, 185, 220), width=1)
    # stairs
    for st in res['stairs']:
        poly(st['polygon'], fill=(244, 235, 216), outline=(140, 120, 85), width=1)
        p = st['polygon']
        # step ticks along the long direction
        x0 = min(q[0] for q in p); x1 = max(q[0] for q in p)
        y0 = min(q[1] for q in p); y1 = max(q[1] for q in p)
        n = st['steps']
        if (x1 - x0) >= (y1 - y0):
            for i in range(1, n):
                x = x0 + (x1 - x0) * i / n
                dr.line([S((x, y0)), S((x, y1))], fill=(160, 140, 100), width=1)
        else:
            for i in range(1, n):
                y = y0 + (y1 - y0) * i / n
                dr.line([S((x0, y)), S((x1, y))], fill=(160, 140, 100), width=1)
        fl = st.get('flight')
        if fl:
            dr.line([S((fl[0], fl[1])), S((fl[2], fl[3]))], fill=(120, 90, 50), width=2)
    # rounded pylons (outside silhouette)
    for rp in res['details'].get('rounded_pylons', []):
        cx, cy = rp['center']
        rr = rp['r']
        dr.ellipse([S((cx - rr, cy - rr)), S((cx + rr, cy + rr))], fill=(49, 70, 92))
    # walls
    for w in res['walls_raw']:
        poly(w, fill=(49, 70, 92), outline=None)
    # openings: doors/portals orange, windows light blue with dark jambs
    for seg in res['doors']:
        dr.line([S((seg[0], seg[1])), S((seg[2], seg[3]))], fill=(200, 135, 60), width=3)
    for seg in res['windows']:
        dr.line([S((seg[0], seg[1])), S((seg[2], seg[3]))], fill=(186, 223, 242), width=5)
        dr.line([S((seg[0], seg[1])), S((seg[2], seg[3]))], fill=(95, 150, 190), width=1)
        dx, dy = seg[2] - seg[0], seg[3] - seg[1]
        L = math.hypot(dx, dy) or 1.0
        nx, ny = -dy / L * 10.0, dx / L * 10.0
        for (px, py) in ((seg[0], seg[1]), (seg[2], seg[3])):
            dr.line([S((px - nx, py - ny)), S((px + nx, py + ny))], fill=(49, 70, 92), width=2)
    # details: pylons, steps_short, cabinets, joints
    for p in res['details'].get('pylons', []):
        poly(p, fill=(255, 255, 255), outline=(82, 101, 121), width=2)
    for seg in res['details'].get('steps_short', []):
        dr.line([S((seg[0], seg[1])), S((seg[2], seg[3]))], fill=(82, 101, 121), width=1)
    for cab in res['details'].get('cabinets', []):
        dr.line([S(p) for p in cab], fill=(82, 101, 121), width=1)
    for j in res['details'].get('joints', []):
        dr.line([S(j[0]), S(j[1])], fill=(192, 57, 43), width=2)
    f_small = font(11)
    f_mid = font(12)
    f_big = font(15)
    # labels
    for r in res['rooms']:
        num = r['nodeId'].split(':')[-1]
        c = S(r['center'])
        dr.text((c[0] - 9, c[1] - 7), 'u' + num, fill=(40, 70, 110), font=f_mid)
    for f in res['free']:
        cx, cy = centroid(f['polygon'])
        c = S((cx, cy))
        lab = {'corridor': 'corridor', 'hall_I': 'hall I', 'hall_D': 'D'}.get(f['role'], f['role'])
        dr.text((c[0] - 18, c[1] - 6), lab, fill=(70, 110, 150), font=f_small)
    for a in res['aux']:
        c = S(a['center'])
        dr.text((c[0] - 12, c[1] - 6), 'tech', fill=(100, 100, 100), font=f_small)
    # title + counts
    dr.text((pad, 2), 'south120 east · E · rooms %d aux %d free %d walls %d doors %d win %d stairs %d' % (
        len(res['rooms']), len(res['aux']), len(res['free']), len(res['walls_raw']),
        len(res['doors']), len(res['windows']), len(res['stairs'])), fill=(30, 40, 50), font=f_big)
    img.save(path)
    return path


def main():
    res = build()
    errs, u = validate(res)
    jp = pp = None
    if len(sys.argv) > 1:                 # optional QA dir for region.json + preview (not needed for reproduction)
        out_dir = os.path.abspath(sys.argv[1])
        os.makedirs(out_dir, exist_ok=True)
        jp = os.path.join(out_dir, 'east.region.json')
        pp = os.path.join(out_dir, 'preview_east.png')
        dump_json(res, jp)
        draw_preview(res, pp)
    print('rooms=%d aux=%d free=%d walls_raw=%d doors=%d windows=%d stairs=%d' % (
        len(res['rooms']), len(res['aux']), len(res['free']), len(res['walls_raw']),
        len(res['doors']), len(res['windows']), len(res['stairs'])))
    print('nodeIds:', ', '.join(sorted(r['nodeId'] for r in res['rooms'])))
    print('union loops=%d area=%.1f' % (len(u), sum(poly_area(l) for l in u)))
    if errs:
        print('VALIDATION ERRORS:')
        for e in errs:
            print('  -', e)
        raise SystemExit(1)
    print('OK' + (f' -> {jp} {pp}' if jp else ''))


if __name__ == '__main__':
    main()
