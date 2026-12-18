#!/usr/bin/env python3
"""south120/west — западное крыло листа 120 (ГЗ юг, 3 этаж): торец, коридор, лестницы А и Б, угол.

Вся геометрия крыла — в базисе P(a,t) из core.py; угловой холл — по внешней ломаной в координатах листа.
build() -> Region('west').result(); CLI пишет region.json и preview_west.png рядом со скриптом.

Правила стыков (чтобы union_polys из core.py давал чистый контур без коллинеарных наложений):
  * Т-стык: торец стены приходит на ОСЬ соседней стены (торец строго внутри её полосы), ext=0.
  * Угол: одна стена перекрывает полосу соседней на 0.25 px (BD), соседняя начинается на 0.25 px внутри неё.
  * Комнаты/свободные полы заходят в стены на 0.3–0.5 px (невидимо, зато без щелей и без совпадения граней).
"""
import math
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
PARENT = os.path.dirname(HERE)
if PARENT not in sys.path:
    sys.path.insert(0, PARENT)

from core import (  # noqa: E402
    P, P_rect, inset_poly, wall, Region, union_polys, dump_json, poly_area, rect,
    T_OUT, T_STR, T_IN, T_AUX, T_COR, point_in_poly,
)

OV = 0.3                                   # rooms enter walls by 0.3 px
BD = 0.25                                  # wall corner overlap, px
K = math.sqrt(1.0 + 0.052 ** 2)            # |dP/da| = |dP/dt| (basis metric factor)
F = 1.0 / K                                # perpendicular px -> basis units
HO, HS, HI, HA, HC = (t / 2.0 * F for t in (T_OUT, T_STR, T_IN, T_AUX, T_COR))  # half thicknesses, basis
COR_OV = HC - 0.3                          # room inset from corridor wall axis (10.5 - 0.3, basis)
COR_EXT = HC + BD                          # transverse wall extension across corridor wall (+0.25 lip)


# --------------------------------------------------------------------------- helpers
def pc(a0, a1, t0, t1, ha0, ha1, ht0, ht1, ov=OV):
    """Room/free cell in P-basis clipped to wall inner faces (ha*/ht* = half wall thickness, px)."""
    return inset_poly(P_rect(a0, a1, t0, t1),
                      [ht0 - ov, ha1 - ov, ht1 - ov, ha0 - ov])


def ex(d):
    """Euclidean extension along a wall axis that shifts its end face by d basis units (a or t)."""
    return d * K


def hwall(t, a0, a1, th, openings=(), ext0=0.0, ext1=0.0, name=''):
    """Wall along P a-direction at t=const from a0 to a1; ext0/ext1 are BASIS a-shifts."""
    return wall(P(a0, t), P(a1, t), th, openings=openings,
                ext0=ex(ext0), ext1=ex(ext1), name=name)


def vwall(a, t0, t1, th, openings=(), ext0=0.0, ext1=0.0, name=''):
    """Wall along P t-direction at a=const from t0 to t1; ext0/ext1 are BASIS t-shifts."""
    return wall(P(a, t0), P(a, t1), th, openings=openings,
                ext0=ex(ext0), ext1=ex(ext1), name=name)


def norm(v):
    L = math.hypot(v[0], v[1])
    return (v[0] / L, v[1] / L)


def line_inter(p1, p2, p3, p4):
    x1, y1 = p1; x2, y2 = p2; x3, y3 = p3; x4, y4 = p4
    d = (x1 - x2) * (y3 - y4) - (y1 - y2) * (x3 - x4)
    assert abs(d) > 1e-12, 'parallel lines'
    px = ((x1 * y2 - y1 * x2) * (x3 - x4) - (x1 - x2) * (x3 * y4 - y3 * x4)) / d
    py = ((x1 * y2 - y1 * x2) * (y3 - y4) - (y1 - y2) * (x3 * y4 - y3 * x4)) / d
    return (px, py)


def offset_line(p0, p1, d):
    """Line p0->p1 shifted inward (interior on the right of E0->E4) by d px."""
    ux, uy = norm((p1[0] - p0[0], p1[1] - p0[1]))
    nx, ny = uy, -ux
    return ((p0[0] + nx * d, p0[1] + ny * d), (p1[0] + nx * d, p1[1] + ny * d))


def miter_ext(u, v, h):
    dot = max(-1.0, min(1.0, u[0] * v[0] + u[1] * v[1]))
    return h * math.tan(math.acos(dot) / 2.0)


def r3(poly):
    return [[round(float(p[0]), 3), round(float(p[1]), 3)] for p in poly]


def poly_simple(poly, eps=1e-9):
    """Strict simple-polygon test (same conventions as assemble._is_simple)."""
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
            if ((o1 > eps and o2 < -eps) or (o1 < -eps and o2 > eps)) and ((o3 > eps and o4 < -eps) or (o3 < -eps and o4 > eps)):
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


CORNER_LAP = 2.0   # перехлёст на вогнутом стыке (внешние грани пересекаются под ~0.5°)


def corner_geometry():
    """Угол холла: внешняя ломаная (грань) -> оси стен: offset inward 11 на C0..C2, низ — ось y=3375.

    Стыки стен считаются по пересечению ВНЕШНИХ граней X: если стык выпуклый (X впереди по обеим осям) —
    обе стены удлиняются до X; если вогнутый (внешние грани пересекаются «до» осей) — обе стены заводятся
    за X на CORNER_LAP, и тогда их торцы лежат внутри соседней стены (без щелей и без выступов).
    """
    # E0 — точно на внешней грани стены a=-316 (P-линия a=-326.985 при t=2894), стык без ступеньки
    E0 = P(-316.0 - (T_OUT / 2.0) * F, 2894.0)
    E1 = (167.0, 3165.0)
    E2 = (377.0, 3364.0)
    E3 = (470.0, 3375.0)
    E4 = (642.0, 3375.0)

    L0 = offset_line(E0, E1, 11.0)              # ось C0
    L1 = offset_line(E1, E2, 11.0)              # ось C1
    L2 = offset_line(E2, E3, 11.0)              # ось C2
    # внешние грани сегментов ломаной (E0..E4 уже заданы по внешней грани; без доп. сдвига)
    O0 = (E0, E1)
    O1 = (E1, E2)
    O2 = (E2, E3)

    uW = norm((P(-316, 2895)[0] - P(-316, 2894)[0], P(-316, 2895)[1] - P(-316, 2894)[1]))
    W0 = P(-316, 2894)
    W1 = (W0[0] + uW[0] * 100, W0[1] + uW[1] * 100)
    Wout = (P(-316.0 - (T_OUT / 2.0) * F, 0.0), P(-316.0 - (T_OUT / 2.0) * F, 1000.0))

    A0 = line_inter(W0, W1, L0[0], L0[1])
    A1 = line_inter(L0[0], L0[1], L1[0], L1[1])
    A2 = line_inter(L1[0], L1[1], L2[0], L2[1])
    A3 = line_inter(L2[0], L2[1], (0.0, 3375.0), (1.0, 3375.0))

    u0 = norm((E1[0] - E0[0], E1[1] - E0[1]))
    u1 = norm((E2[0] - E1[0], E2[1] - E1[1]))
    u2 = norm((E3[0] - E2[0], E3[1] - E2[1]))

    def bend(prev_out, next_out, A, up, un):
        X = line_inter(prev_out[0], prev_out[1], next_out[0], next_out[1])
        sp = (X[0] - A[0]) * up[0] + (X[1] - A[1]) * up[1]      # X вдоль предыдущей оси
        sn = (X[0] - A[0]) * un[0] + (X[1] - A[1]) * un[1]      # X вдоль следующей оси
        ext_prev = sp if sp > 0 else CORNER_LAP                  # удлинение конца предыдущей стены
        ext_next = -sn if sn < 0 else CORNER_LAP                 # удлинение начала следующей стены
        return ext_prev, ext_next

    ext_west, c0_ext0 = bend(Wout, O0, A0, uW, u0)
    c0_ext1, c1_ext0 = bend(O0, O1, A1, u0, u1)
    c1_ext1, c2_ext0 = bend(O1, O2, A2, u1, u2)

    # внутренние грани для свободного пола: входят в стену на 0.5 px (offset 21.5 внутрь от ломаной)
    I0 = offset_line(E0, E1, T_OUT - 0.5)
    I1 = offset_line(E1, E2, T_OUT - 0.5)
    I2 = offset_line(E2, E3, T_OUT - 0.5)
    y_bot = 3375.0 - T_OUT / 2.0 + 0.5          # 3364.5 — пол входит в нижнюю стену на 0.5
    V_bot = line_inter(I2[0], I2[1], (0.0, y_bot), (1.0, y_bot))
    V_12 = line_inter(I1[0], I1[1], I2[0], I2[1])
    V_01 = line_inter(I0[0], I0[1], I1[0], I1[1])

    # внутренняя грань наружной стены a=-316; пол входит в стену на 0.5 px (a=-305.515)
    a_fr = -316.0 + (T_OUT / 2.0) * F - 0.5
    Win = (P(a_fr, 2800.0), P(a_fr, 3000.0))
    V_0w = line_inter(I0[0], I0[1], Win[0], Win[1])

    return {
        'E': [E0, E1, E2, E3, E4],
        'A0': A0, 'A1': A1, 'A2': A2, 'A3': A3,
        'ext_west': ext_west,
        'c0': (c0_ext0, c0_ext1), 'c1': (c1_ext0, c1_ext1), 'c2': (c2_ext0, 0.0),
        'u': [u0, u1, u2],
        'a_fr': a_fr,
        'free_inner': [V_bot, V_12, V_01, V_0w],
    }


# --------------------------------------------------------------------------- build
def build():
    r = Region('west')

    def add_wall(res):
        r.add_wall(res)
        return res

    # corner facade geometry is needed early: u16 dining and hall_corner share its inner face
    cg = corner_geometry()
    A0, A1, A2, A3 = cg['A0'], cg['A1'], cg['A2'], cg['A3']
    ext_west = cg['ext_west']
    c0x0, c0x1 = cg['c0']
    c1x0, c1x1 = cg['c1']
    c2x0, c2x1 = cg['c2']
    E0, E1, E2, E3, E4 = cg['E']
    u0, u1, u2 = cg['u']
    V_bot, V_12, V_01, V_0w = cg['free_inner']
    G = line_inter(V_12, V_bot, (511.0, 0.0), (511.0, 1.0))
    C_din = P(-78.2, 2894.0 + HI - BD)

    # ====================================================================== UPPER BLOCK t=439..720
    add_wall(hwall(439, -334, 352, T_OUT, ext0=HO + BD, ext1=HO + BD, name='north_439'))
    add_wall(vwall(-334, 439 + HO - BD, 897 + HO - BD, T_OUT, name='west_-334'))
    add_wall(vwall(352, 439 + HO - BD, 720, T_OUT, name='east_352'))
    add_wall(hwall(720, -334, 413, T_STR, openings=[(P(0, 720), 70, 'portal')],
                   ext0=0, ext1=HO + BD, name='wall_720'))
    add_wall(vwall(-92, 439, 720, T_IN,
                   openings=[(P(-92, 526), 46, 'door'), (P(-92, 610), 46, 'door')], name='part_-92'))
    add_wall(vwall(92, 439, 720, T_IN,
                   openings=[(P(92, 535), 46, 'door'), (P(92, 610), 46, 'door')], name='part_92'))
    add_wall(hwall(580, -334, -92, T_IN, name='part_580_L'))
    add_wall(hwall(580, 92, 352, T_IN, name='part_580_R'))

    # rooms u1..u5
    r.add_room('u:120:1', pc(-334, -92, 439, 580, 11, 4, 11, 4))
    r.add_room('u:120:2', pc(-334, -92, 580, 720, 11, 4, 4, 8.5))
    r.add_room('u:120:3', pc(-92, 92, 439, 720, 4, 4, 11, 8.5))
    r.add_room('u:120:4', pc(92, 352, 439, 580, 4, 11, 11, 4))
    r.add_room('u:120:5', pc(92, 352, 580, 720, 4, 11, 4, 8.5))

    # ====================================================================== LEFT OF CORRIDOR t=720..897 (u6 = former u6+u7)
    add_wall(hwall(897, -334, -68, T_OUT, ext0=HO + BD, ext1=COR_EXT, name='wall_897_L'))
    r.add_room('u:120:6', pc(-334, -68, 720, 897, 11, 10.5, 8.5, 11))

    # ====================================================================== CORRIDOR WALLS (T_COR=21, оси a=±68 не смещены)
    add_wall(vwall(-68, 720, 2894 + HI - BD, T_COR,
                   openings=[(P(-68, t), 46, 'door') for t in
                             (773, 978, 1137, 1489, 1777, 1930, 2248, 2424, 2717)], name='corridor_W'))
    add_wall(vwall(68, 720, 2628 + HS - BD, T_COR,
                   openings=[(P(68, 810), 50, 'door')] +
                             [(P(68, t), 46, 'door') for t in
                              (977, 1135, 1244, 1613, 1927, 2254, 2560)], name='corridor_E'))

    # ====================================================================== STAIR A (a=68..413, t=720..897)
    add_wall(vwall(413, 720 + HS - BD, 897 + HS - BD, T_OUT,
                   openings=[(P(413, 808.5), 86, 'window')], name='stairA_east_413'))
    add_wall(hwall(897, 68, 413, T_STR, ext0=COR_EXT, ext1=HO + BD, name='wall_897_stairA'))
    r.add_free(pc(68, 413, 720, 897, 10.5, 11, 8.5, 8.5), role='stair_A')
    # screen directions (spec p5 line 11, photo 120-A): upper flight left (-x), lower flight right (+x)
    r.add_stair(P_rect(177, 310, 732, 795), 10, 'stair_A_1',
                flight=[*P(310, 763.5), *P(177, 763.5)])
    r.add_stair(P_rect(177, 310, 818, 884), 10, 'stair_A_2',
                flight=[*P(177, 851.0), *P(310, 851.0)])

    # ====================================================================== LEFT WING t=897..2894
    add_wall(hwall(1059, -316, -68, T_IN, ext0=0, ext1=COR_EXT, name='part_1059'))
    add_wall(hwall(1215, -316, -68, T_IN, ext0=0, ext1=COR_EXT, name='part_1215'))
    add_wall(hwall(1614, -316, -68, T_IN,
                   openings=[(P(-190, 1614), 42, 'door')], ext0=0, ext1=COR_EXT, name='part_1614'))
    add_wall(hwall(1692, -316, -68, T_STR, ext0=0, ext1=COR_EXT, name='wall_1692_L'))
    add_wall(hwall(1857, -316, -68, T_IN, ext0=0, ext1=COR_EXT, name='part_1857'))
    add_wall(hwall(2168, -316, -68, T_IN, ext0=0, ext1=COR_EXT, name='part_2168'))
    add_wall(vwall(-170, 2168, 2360, T_IN,
                   openings=[(P(-170, 2248), 46, 'door')], name='part_-170'))
    add_wall(hwall(2360, -316, -68, T_IN,
                   openings=[(P(-235, 2360), 46, 'door')], ext0=0, ext1=COR_EXT, name='part_2360'))
    add_wall(hwall(2490, -316, -68, T_STR, ext0=0, ext1=COR_EXT, name='wall_2490_L'))

    r.add_room('u:120:8', pc(-316, -68, 897, 1059, 11, 10.5, 11, 4))
    r.add_room('u:120:9', pc(-316, -68, 1059, 1215, 11, 10.5, 4, 4))
    r.add_room('u:120:10', pc(-316, -68, 1215, 1614, 11, 10.5, 4, 4))
    r.add_aux(pc(-316, -68, 1614, 1692, 11, 10.5, 4, 8.5), role='closet')
    r.add_room('u:120:11', pc(-316, -68, 1692, 1857, 11, 10.5, 8.5, 4))
    r.add_room('u:120:12', pc(-316, -68, 1857, 2168, 11, 10.5, 4, 4))
    # пара t=2168..2360: u13 — у наружного окна (a=-316..-170), u14 — у коридора (a=-170..-68)
    r.add_room('u:120:13', pc(-316, -170, 2168, 2360, 11, 4, 4, 4))
    r.add_room('u:120:14', pc(-170, -68, 2168, 2360, 4, 10.5, 4, 4))
    r.add_room('u:120:15', pc(-316, -68, 2360, 2490, 11, 10.5, 4, 8.5))
    # u16 dining: former u16+u17+u18 and both aux closets merged, open corner towards the hall
    dining = r3([
        P(-305.3, 2498.2),
        P(-78.2, 2498.2),
        C_din,
        (452.0, 3018.0),
        (452.0, 3074.0),
        (511.0, 3074.0),
        G,
        V_12,
        V_01,
        V_0w,
    ])
    r.add_room('u:120:16', dining, role='dining')

    # ====================================================================== RIGHT WING u19..u27 (a=68..316)
    # t=897 for the right wing is the stair A south wall (68..413, T_STR)
    add_wall(hwall(1046, 68, 316, T_IN, ext0=COR_EXT, name='part_1046_R'))
    add_wall(hwall(1184, 68, 316, T_IN, ext0=COR_EXT, name='part_1184_R'))
    add_wall(hwall(1368, 68, 316, T_IN, ext0=COR_EXT, name='part_1368_R'))
    add_wall(hwall(1509, 68, 316, T_IN, openings=[(P(188, 1509), 46, 'door')], ext0=COR_EXT,
                   name='part_1509_R'))
    add_wall(hwall(1692, 68, 316, T_STR, ext0=COR_EXT, name='wall_1692_R'))
    add_wall(hwall(1995, 68, 316, T_IN, ext0=COR_EXT, name='part_1995_R'))
    add_wall(hwall(2127, 68, 316, T_IN, openings=[(P(188, 2127), 46, 'door')], ext0=COR_EXT,
                   name='part_2127_R'))
    add_wall(hwall(2490, 68, 316, T_STR, ext0=COR_EXT, name='wall_2490_R'))
    # север лестницы Б/холла: от западной грани коридорной стены (a=57.5) до наружной стены
    add_wall(hwall(2628, 57.5, 316, T_STR, ext0=0, ext1=HO + BD, name='wall_2628'))

    for i, (t0, t1, ht0, ht1) in enumerate((
        (897, 1046, 8.5, 4), (1046, 1184, 4, 4), (1184, 1368, 4, 4), (1368, 1509, 4, 4),
        (1509, 1692, 4, 8.5), (1692, 1995, 8.5, 4), (1995, 2127, 4, 4), (2127, 2490, 4, 8.5),
        (2490, 2628, 8.5, 8.5),
    ), start=19):
        r.add_room(f'u:120:{i}', pc(68, 316, t0, t1, 10.5, 11, ht0, ht1))

    # ====================================================================== OUTER WALLS + CORNER
    add_wall(wall(P(-316, 897 + HO - BD), A0, T_OUT,
                  openings=[(P(-316, t), 86, 'window') for t in
                            (1768, 1926, 2082, 2246, 2408, 2563, 2722)],
                  ext0=0, ext1=ext_west, name='outer_west_-316'))
    add_wall(vwall(316, 897 + HS - BD, 2988.435, T_OUT,
                   openings=[(P(316, t), 86, 'window') for t in
                             (980, 1134, 1297, 1455, 1603, 1768, 1926, 2082, 2246, 2408, 2563)],
                   name='outer_east_316'))

    # ====================================================================== STAIR B (a=124..316, t=2628..2965)
    add_wall(vwall(124, 2628, 2965, T_STR,
                   openings=[(P(124, 2900), 50, 'door')], name='stairB_west_124'))
    add_wall(hwall(2965, 124, 316, T_STR, ext0=HS + BD, ext1=HO + BD, name='stairB_south_2965'))
    r.add_free(pc(124, 316, 2628, 2965, 8.5, 11, 8.5, 8.5), role='stair_B')
    # screen directions (spec p5 line 11, photo 120-B): left flight down (+y), right flight up (-y)
    r.add_stair(P_rect(140, 215, 2695, 2842), 11, 'stair_B_1',
                flight=[*P(177.5, 2695), *P(177.5, 2842)])
    r.add_stair(P_rect(223, 298, 2695, 2842), 11, 'stair_B_2',
                flight=[*P(260.5, 2842), *P(260.5, 2695)])

    # ====================================================================== CORRIDOR + HALL + CORNER FREE
    # просвет коридора: a=-57.5..57.5 (136-21=115 px), стены коридора входят в заливку на 0.3
    r.add_free(P_rect(-57.8, 57.8, 720 + 8.5 * F - 0.3, 2636.5), role='corridor')

    a_wB = 124.0 - HS + 0.5          # hall enters stair B west wall by 0.5
    a_eB = 316.0 - HO + 0.5          # hall enters outer east wall by 0.5
    t_sB = 2965.0 + HS - 0.5         # hall enters stair B south wall by 0.5
    t_nH = 2628.0 + HS - 0.5         # hall enters wall_2628 by 0.5
    t_sW = 2894.0 + HI - 0.5         # hall meets corridor_W end / dining edge
    a_cW = -68.0 + HC - 0.5          # hall enters corridor west wall by 0.5 (-58.015)

    hall = r3([
        P(a_cW, t_nH),                                  # NW (inside corridor wall / wall_2628)
        P(a_wB, t_nH),                                  # NE (inside wall_2628)
        P(a_wB, t_sB),                                  # stair B SW inner
        P(a_eB, t_sB),                                  # stair B south face, to outer wall
        P(316.0 + HO - 0.5, 2988.435 - 0.5),            # inside outer wall near its end (326.485)
        P(316.0 + HO, 2988.435),                        # outer corner of outer wall end (326.985)
        (815.0, 2972.0),
        (815.0, 3110.0),
        (638.0, 3110.0),
        (638.0, 3364.5),
        V_bot,
        G,
        (511.0, 3074.0),
        (452.0, 3074.0),
        (452.0, 3018.0),
        C_din,
        P(a_cW, t_sW),
    ])
    r.add_free(hall, role='hall_corner')

    # ====================================================================== CORNER FACADE + SOUTH WALL
    L1 = math.hypot(A2[0] - A1[0], A2[1] - A1[1])

    def along_C1(s):
        return (A1[0] + u1[0] * s, A1[1] + u1[1] * s)

    risalit_centers = [23.0, L1 - 23.0]                # width 34, at both sides of C1
    win_w = 86.0
    span0, span1 = 42.0, L1 - 42.0
    gap = 14.0
    margin = (span1 - span0 - 2 * win_w - gap) / 2.0
    assert margin >= 5.0, f'C1 window margin too small: {margin}'
    c1_centers = [span0 + margin + win_w / 2.0,
                  span0 + margin + win_w + gap + win_w / 2.0]

    add_wall(wall(A0, A1, T_OUT, ext0=c0x0, ext1=c0x1, name='corner_c0'))
    add_wall(wall(A1, A2, T_OUT, openings=[(along_C1(c), win_w, 'window') for c in c1_centers],
                  ext0=c1x0, ext1=c1x1, name='corner_c1'))
    add_wall(wall(A2, A3, T_OUT, ext0=c2x0, ext1=c2x1, name='corner_c2'))
    # окно нижней грани сдвинуто к востоку: центр x=598, ширина 58 (569..627), свободно от corner_c2
    add_wall(wall(E3, E4, T_OUT, openings=[((598.0, 3375.0), 58, 'window')],
                  ext0=0, ext1=0, name='corner_south_3375'))

    # L-shaped corner wall: one solid 6-gon (no hole in the elbow); passage to the lower corridor is east of it
    corner_L = [[452.0, 3018.0], [460.0, 3018.0], [460.0, 3066.0],
                [511.0, 3066.0], [511.0, 3074.0], [452.0, 3074.0]]
    add_wall({'name': 'corner_L', 'pieces': [r3(corner_L)], 'doors': [], 'windows': [], 'openings': []})

    # ====================================================================== DETAILS
    # corridor pylons 15 (into corridor from the new faces ±57.5) x 12 at t=1692, 2490
    for t in (1692, 2490):
        r.detail('pylons', {'kind': 'corridor_pylon', 'side': 'W', 't': t,
                            'polygon': r3(P_rect(-78.5, -42.5, t - 6, t + 6))})
        r.detail('pylons', {'kind': 'corridor_pylon', 'side': 'E', 't': t,
                            'polygon': r3(P_rect(42.5, 78.5, t - 6, t + 6))})

    # corner column ~16x16 near (460,3100)
    col_poly = r3(rect(460 - 8, 3100 - 8, 460 + 8, 3100 + 8))
    r.detail('columns', {'center': [460.0, 3100.0], 'polygon': col_poly})
    r.detail('pylons', {'kind': 'corner_column', 'center': [460.0, 3100.0], 'polygon': col_poly})

    # u22 cabinets: two narrow projections along the walls (not doors); u22 starts at a≈78.2
    r.detail('cabinets', {'room': 'u:120:22', 'polygon': r3(P_rect(80, 154, 1372, 1387))})
    r.detail('cabinets', {'room': 'u:120:22', 'polygon': r3(P_rect(230, 302, 1490, 1505))})

    # risalits on C1: small rectangular projections outward (depth 14) with glazing
    n1 = (u1[1], -u1[0])            # inward normal on C1

    def pt_C1(s, d):
        return (A1[0] + u1[0] * s + n1[0] * d, A1[1] + u1[1] * s + n1[1] * d)

    for c in risalit_centers:
        d0, d1 = -T_OUT / 2.0, -T_OUT / 2.0 - 14.0
        poly = [pt_C1(c - 17.0, d0), pt_C1(c + 17.0, d0), pt_C1(c + 17.0, d1), pt_C1(c - 17.0, d1)]
        g0, g1 = pt_C1(c - 11.0, d1), pt_C1(c + 11.0, d1)
        r.detail('risalits', {
            'polygon': r3(poly),
            'glass': [round(g0[0], 3), round(g0[1], 3), round(g1[0], 3), round(g1[1], 3)],
        })

    r.meta = {
        'zone': 'west',
        'sheet': [4096, 3512],
        'basis': 'P(a,t)=(370+0.052*(t-720)+a, t-0.052*a)',
        'corner_exterior_polyline': [[round(x, 2), round(y, 2)] for x, y in cg['E']],
        'corner_axis': {'A0': [round(v, 3) for v in A0], 'A1': [round(v, 3) for v in A1],
                        'A2': [round(v, 3) for v in A2], 'A3': [round(v, 3) for v in A3]},
        'seams': {'fold_outer_a327_to_t': 2988.435, 'seam_x_2972_3110': 815.0, 'corner_free_east_x': 638.0},
        'correction_20261219': {
            'merged_rooms': 'u6+u7 -> u6; u16+u17+u18 + 2 aux closets -> u16 (dining)',
            'removed_walls': ['part_-161', 'part_-198', 'part_2656', 'part_2685', 'part_2745',
                              'wall_2894', 'corner_baffle'],
            'added_walls': ['corner_L'],
            'door_corridor_W_added_t': 2424,
        },
    }
    return r.result()


# --------------------------------------------------------------------------- preview
def render_preview(res, path):
    from PIL import Image, ImageDraw, ImageFont
    polys = [p for room in res['rooms'] for p in room['polygon']]
    xs = [p[0] for p in polys]; ys = [p[1] for p in polys]
    minx, maxx, miny, maxy = min(xs), max(xs), min(ys), max(ys)
    S = 0.75
    pad = 18
    Wp = int((maxx - minx) * S) + 2 * pad
    Hp = int((maxy - miny) * S) + 2 * pad
    img = Image.new('RGB', (Wp, Hp), (255, 255, 255))
    dr = ImageDraw.Draw(img, 'RGBA')

    def T(pt):
        return ((pt[0] - minx) * S + pad, (pt[1] - miny) * S + pad)

    def fill(poly, color, outline=None, width=1):
        pts = [T(p) for p in poly]
        dr.polygon(pts, fill=color)
        if outline:
            dr.line(pts + [pts[0]], fill=outline, width=width)

    try:
        font = ImageFont.truetype('/System/Library/Fonts/Supplemental/Arial.ttf', 11)
        font_b = ImageFont.truetype('/System/Library/Fonts/Supplemental/Arial Bold.ttf', 11)
    except Exception:
        font = font_b = ImageFont.load_default()

    for f in res['free']:
        col = {'corridor': (216, 233, 251), 'stair_A': (226, 240, 252),
               'stair_B': (226, 240, 252), 'hall_corner': (205, 228, 248)}.get(f['role'], (220, 235, 250))
        fill(f['polygon'], col, outline=(170, 200, 230), width=1)
    for a in res['aux']:
        fill(a['polygon'], (246, 238, 222), outline=(210, 190, 150), width=1)
    for room in res['rooms']:
        fill(room['polygon'], (237, 242, 249), outline=(190, 200, 215), width=1)

    for st in res['stairs']:
        fill(st['polygon'], (248, 244, 232), outline=(82, 101, 121), width=2)
        poly = st['polygon']
        fl = st.get('flight')
        if fl:
            p0, p1 = (fl[0], fl[1]), (fl[2], fl[3])
            dx, dy = p1[0] - p0[0], p1[1] - p0[1]
            L = math.hypot(dx, dy)
            ux, uy = dx / L, dy / L
            ss = [(p[0] - p0[0]) * ux + (p[1] - p0[1]) * uy for p in poly]
            s0, s1 = min(ss), max(ss)
            px_, py_ = -uy, ux
            tt = [(p[0] - p0[0]) * px_ + (p[1] - p0[1]) * py_ for p in poly]
            t0, t1 = min(tt), max(tt)
            n = st['steps']
            for k in range(1, n):
                s = s0 + (s1 - s0) * k / n
                a_ = T((p0[0] + ux * s + px_ * t0, p0[1] + uy * s + py_ * t0))
                b_ = T((p0[0] + ux * s + px_ * t1, p0[1] + uy * s + py_ * t1))
                dr.line([a_, b_], fill=(120, 130, 145), width=1)
            tm = (t0 + t1) / 2.0
            pa = (p0[0] + ux * (s0 + 4) + px_ * tm, p0[1] + uy * (s0 + 4) + py_ * tm)
            pb = (p0[0] + ux * (s1 - 4) + px_ * tm, p0[1] + uy * (s1 - 4) + py_ * tm)
            dr.line([T(pa), T(pb)], fill=(60, 80, 105), width=2)
            ah = 7
            p1_ = (pb[0] - ux * ah + px_ * ah * 0.55, pb[1] - uy * ah + py_ * ah * 0.55)
            p2_ = (pb[0] - ux * ah - px_ * ah * 0.55, pb[1] - uy * ah - py_ * ah * 0.55)
            dr.polygon([T(pb), T(p1_), T(p2_)], fill=(60, 80, 105))

    for it in res['details'].get('cabinets', []):
        fill(it['polygon'], (200, 210, 225, 160), outline=(82, 101, 121, 235), width=2)
    for it in res['details'].get('risalits', []):
        fill(it['polygon'], (250, 250, 250), outline=(70, 90, 112), width=3)
        g = it['glass']
        dr.line([T((g[0], g[1])), T((g[2], g[3]))], fill=(95, 175, 215), width=4)
    for it in res['details'].get('pylons', []):
        if it.get('kind') == 'corridor_pylon':
            fill(it['polygon'], (49, 70, 92), outline=(49, 70, 92), width=1)
    for it in res['details'].get('columns', []):
        fill(it['polygon'], (49, 70, 92), outline=(30, 45, 60), width=1)

    for wpoly in res['walls_raw']:
        fill(wpoly, (49, 70, 92), outline=(35, 52, 70), width=1)

    for d in res['doors']:
        dr.line([T((d[0], d[1])), T((d[2], d[3]))], fill=(200, 135, 60), width=5)
    for wseg in res['windows']:
        a_ = (wseg[0], wseg[1]); b_ = (wseg[2], wseg[3])
        dr.line([T(a_), T(b_)], fill=(120, 195, 232), width=6)
        dr.line([T(a_), T(b_)], fill=(60, 130, 170), width=1)

    for room in res['rooms']:
        n = room['nodeId'].split(':')[-1]
        tp = T(room['center'])
        dr.text((tp[0] - 6, tp[1] - 6), n, fill=(55, 90, 150), font=font_b)
    for f in res['free']:
        poly = f['polygon']
        cx = sum(p[0] for p in poly) / len(poly); cy = sum(p[1] for p in poly) / len(poly)
        tp = T((cx, cy))
        lab = {'corridor': 'corr', 'stair_A': 'A', 'stair_B': 'B', 'hall_corner': 'hall'}.get(f['role'], f['role'])
        dr.text((tp[0] - 8, tp[1] - 5), lab, fill=(110, 130, 160), font=font)
    for i, a in enumerate(res['aux']):
        tp = T(a['center'])
        dr.text((tp[0] - 12, tp[1] - 5), f'aux{i + 1}', fill=(150, 120, 70), font=font)

    img.save(path)


# --------------------------------------------------------------------------- CLI
if __name__ == '__main__':
    res = build()
    ids = [rm['nodeId'] for rm in res['rooms']]
    want = [f'u:120:{i}' for i in
            (1, 2, 3, 4, 5, 6, 8, 9, 10, 11, 12, 13, 14, 15, 16,
             19, 20, 21, 22, 23, 24, 25, 26, 27)]
    assert ids == want, ids
    assert len(ids) == 24
    assert all(rm['name'] == '' for rm in res['rooms'])
    assert len(res['aux']) == 1 and res['aux'][0]['role'] == 'closet'
    assert all('nodeId' not in a for a in res['aux'])
    assert len(res['stairs']) == 4 and all(len(s['polygon']) == 4 and 3 <= s['steps'] <= 80 for s in res['stairs'])
    for rm in res['rooms']:
        assert point_in_poly(rm['center'][0], rm['center'][1], rm['polygon'])
    for f in res['free']:
        assert poly_simple(f['polygon']), f['role']

    # every raw wall piece (including corner_L) must be a simple polygon
    assert all(poly_simple(p) for p in res['walls_raw'])

    # corner_L present as exact 6-gon; removed walls/baffle absent (sample points on their old axes)
    corner_L = [[452.0, 3018.0], [460.0, 3018.0], [460.0, 3066.0],
                [511.0, 3066.0], [511.0, 3074.0], [452.0, 3074.0]]
    assert r3(corner_L) in res['walls_raw']
    assert poly_simple(corner_L)
    assert point_in_poly(456, 3070, corner_L)
    assert not point_in_poly(456, 3010, corner_L) and not point_in_poly(465, 3080, corner_L)

    def in_any_wall(x, y):
        return any(point_in_poly(x, y, p) for p in res['walls_raw'])

    for nm, (ax, ay) in (
        ('part_-161', P(-161, 800)),
        ('part_-198', P(-198, 2500)),
        ('part_2656', P(-250, 2656)),
        ('part_2685', P(-130, 2685)),
        ('part_2745', P(-130, 2745)),
        ('wall_2894', P(-200, 2894)),
        ('corner_baffle', (448.0, 2928.0)),
    ):
        assert not in_any_wall(ax, ay), f'removed wall still present: {nm}'

    # corridor_W has 9 doors incl. new t=2424; old u6/u7 door t=755 is gone
    op_corr_w = [o['center'] for o in res['details']['openings']
                 if o['wall'] == 'corridor_W' and o['kind'] == 'door']
    assert len(op_corr_w) == 9, op_corr_w
    assert any(math.hypot(c[0] - P(-68, 2424)[0], c[1] - P(-68, 2424)[1]) < 0.01 for c in op_corr_w)
    assert not any(o['wall'] == 'part_-161' for o in res['details']['openings'])

    # dining u16 / hall_corner / corner_L membership checks
    dining = next(rm for rm in res['rooms'] if rm['nodeId'] == 'u:120:16')
    assert dining['role'] == 'dining'
    hall = next(f for f in res['free'] if f['role'] == 'hall_corner')
    assert len(dining['polygon']) == 10 and len(hall['polygon']) == 17
    for pt in ((302, 2955), (220, 2800)):
        assert point_in_poly(pt[0], pt[1], dining['polygon']), pt
    assert not point_in_poly(492, 3041, dining['polygon'])
    for pt in ((492, 3041), (420, 2920), (520, 3041), (600, 3000)):
        assert point_in_poly(pt[0], pt[1], hall['polygon']), pt
    for pt in ((302, 2955), (420, 3005)):
        assert not point_in_poly(pt[0], pt[1], hall['polygon']), pt

    print('counts:', {k: len(res[k]) for k in ('rooms', 'aux', 'free', 'walls_raw', 'doors', 'windows', 'stairs')})
    for nid in ('u:120:6', 'u:120:16'):
        rm = next(x for x in res['rooms'] if x['nodeId'] == nid)
        print(nid, 'center=', rm['center'], 'role=', rm['role'])
    if len(sys.argv) > 1:                 # optional QA dir for region.json + preview (not needed for reproduction)
        out_dir = os.path.abspath(sys.argv[1])
        os.makedirs(out_dir, exist_ok=True)
        dump_json(res, os.path.join(out_dir, 'west.region.json'))
        render_preview(res, os.path.join(out_dir, 'preview_west.png'))
        print('wrote', os.path.join(out_dir, 'west.region.json'), 'and preview_west.png')
