#!/usr/bin/env python3
"""Hand-authored source for interior sheet 121 (4th floor, SOUTH wing, 1220-frame, y down).

v2 (P0 fix): curved wing rooms 417ю..429ю rebuilt from owner anchors/partitions in rooms.md,
rooms reach the outer wall, corridor follows the real curved gallery, inner-arc (courtyard)
glazed wall carries windows, junction stair block (x≈978..1072, y≈286..384) sits above the
corridor, courtyard slab wedge between 415ю and 417ю is trimmed (slab_trim), 417ю/417аю share
a real tambour. Straight wings (crown, west/east galleries, bottom rows, right block) kept.
"""
import json, math, os

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, 'sheets', '121.json')


def rect(x0, y0, x1, y1):
    return [[x0, y0], [x1, y0], [x1, y1], [x0, y1]]


def quad(a, b, c, d):
    return [[a[0], a[1]], [b[0], b[1]], [c[0], c[1]], [d[0], d[1]]]


rooms = []
def R(name, poly):
    rooms.append({'name': name, 'polygon': poly})

# ---------------- crown row (top-left) ----------------
R('400а.5ю', quad((35, 49), (88, 44), (89, 84), (36, 86)))
R('400а.3ю', rect(91, 44, 144, 81))
R('400а.2ю', rect(146, 41, 214, 78))
R('400а.6ю', quad((36, 90), (94, 88), (95, 121), (37, 122)))
R('400а.4ю', rect(97, 86, 127, 120))
R('400аю', rect(129, 84, 157, 119))
R('400а.1ю', rect(160, 81, 216, 118))

# ---------------- left gallery west column ----------------
R('', rect(36, 137, 99, 181))
R('', rect(38, 185, 102, 236))
R('404ю', rect(40, 255, 100, 326))
R('51', rect(42, 329, 71, 362))
R('52', rect(73, 329, 105, 362))
R('406ю', rect(42, 365, 107, 413))
R('408ю', rect(46, 418, 116, 468))
R('410ю', rect(50, 471, 120, 558))
R('412ю', rect(55, 561, 127, 648))
R('414аю', rect(61, 651, 133, 693))
R('414ю', quad((62, 696), (136, 696), (137, 769), (64, 769)))
R('43', rect(68, 773, 104, 795))
R('42', rect(106, 773, 138, 795))

# ---------------- left gallery east column ----------------
R('401ю', quad((146, 182), (223, 180), (224, 255), (151, 255)))
R('401аю', quad((152, 259), (228, 257), (230, 351), (162, 351)))
R('403ю', quad((166, 356), (232, 354), (234, 412), (166, 413)))
R('405ю', quad((169, 416), (237, 415), (238, 556), (167, 557)))
R('407ю', quad((165, 560), (241, 558), (243, 646), (174, 646)))
R('409ю', quad((176, 650), (244, 648), (246, 690), (176, 690)))

# ---------------- bottom-left / lower row ----------------
R('416бю', [[72, 835], [143, 835], [143, 893], [120, 893], [100, 872], [74, 850]])
R('416аю', rect(146, 837, 188, 907))
R('416ю', rect(191, 838, 336, 907))
R('418ю', rect(340, 838, 426, 907))
R('420ю', rect(430, 838, 471, 907))
R('422ю', rect(475, 838, 609, 907))
R('424ю', rect(613, 838, 740, 907))

# ---------------- bottom upper row ----------------
R('411ю', rect(340, 718, 459, 788))
R('413ю', rect(463, 718, 551, 788))
R('415ю', rect(555, 718, 598, 788))

# ---------------- right block ----------------
R('426.1ю', rect(744, 718, 788, 772))
R('426ю', rect(745, 797, 788, 834))
R('426бю', rect(744, 838, 788, 907))
R('437', rect(1122, 386, 1178, 432))

# WC cubicles bottom-left block (unlabeled -> '')
R('', rect(288, 718, 320, 742))
R('', rect(288, 746, 320, 766))
R('', rect(288, 770, 320, 790))


# ---------------- curved radial block (rebuilt from rooms.md anchors) ----------------
def shifted(A, B, toward, d):
    """Shift segment A-B sideways by d toward point `toward`."""
    dx, dy = B[0] - A[0], B[1] - A[1]
    L = math.hypot(dx, dy) or 1.0
    nx, ny = -dy / L, dx / L
    mx, my = (A[0] + B[0]) / 2, (A[1] + B[1]) / 2
    if (toward[0] - mx) * nx + (toward[1] - my) * ny < 0:
        nx, ny = -nx, -ny
    return ([round(A[0] + nx * d, 1), round(A[1] + ny * d, 1)], [round(B[0] + nx * d, 1), round(B[1] + ny * d, 1)])


# radial partitions: outer end (outer wall inner face) -> inner end (room/corridor wall face)
P0 = ((644, 612), (740, 632))   # 417/419
P1 = ((680, 510), (769, 555))   # 419/421
P2 = ((726, 444), (801, 508))   # 421/423
P3 = ((770, 395), (834, 471))   # 423/425
P4 = ((820, 356), (870, 442))   # 425/427
P5 = ((891, 317), (922, 413))   # 427/429
T = 2.6                          # half partition wall thickness


def room_arc(outer_pts, inner_pts, left_part, right_part, mid):
    """Polygon between two radial partitions (partitions are centerlines of 2*T walls)."""
    lA, lB = shifted(left_part[0], left_part[1], mid, T)
    rA, rB = shifted(right_part[0], right_part[1], mid, T)
    pts = [lA] + outer_pts + [rA]
    # inner arc right -> left
    pts += [rB] + list(reversed(inner_pts)) + [lB]
    return [[round(x, 1), round(y, 1)] for x, y in pts]


R('417ю', [[630, 711], [630, 662], [640, 618], [698, 640], [702, 646], [702, 711]])
R('417аю', [[705, 634], [740, 636], [741, 676], [705, 677]])
R('419ю', room_arc([(660, 562)], [], P0, P1, (700, 575)) if False else
  room_arc([(660, 562)], [(740, 632), (769, 555)], P0, P1, (700, 575)))
# build 419 explicitly: left partition P0, right P1, outer mid (660,562), inner endpoints P0[1],P1[1]
def make_room(outer_mid, left_part, right_part, mid, extra_outer=None):
    lA, lB = shifted(left_part[0], left_part[1], mid, T)
    rA, rB = shifted(right_part[0], right_part[1], mid, T)
    pts = [lA] + (outer_mid or []) + [rA, rB] + [lB]
    return [[round(x, 1), round(y, 1)] for x, y in pts]

# replace 419 with clean explicit construction
rooms = [r for r in rooms if r['name'] != '419ю']
R('419ю', make_room([(660, 562)], P0, P1, (705, 575)))
R('421ю', make_room([(700, 475)], P1, P2, (745, 480)))
R('423ю', make_room([(746, 418)], P2, P3, (790, 420)))
R('425ю', make_room([(794, 374)], P3, P4, (835, 385)))
R('427ю', make_room([(854, 334)], P4, P5, (880, 370)))
# 429ю: left partition P5, outer wall arc to junction, right wall x~966, inner wall (958,400)-(922,413)
lA, lB = shifted(P5[0], P5[1], (930, 355), T)
R('429ю', [[lA[0], lA[1]], [915, 300], [945, 290], [960, 292], [966, 394], [958, 400], [lB[0], lB[1]]])

# courtyard-side wall: outer face K (on slab edge) and corridor face KIN (shifted inward by wall thickness)
K_OUT = [(1035, 431), (1000, 441), (960, 459), (920, 487), (882, 521), (850, 561), (822, 605), (796, 651), (776, 690)]
CL_REF = [(960, 403), (922, 415), (872, 446), (836, 475), (803, 512), (771, 559), (744, 636)]
def _nearest_ref(pt):
    return min(CL_REF, key=lambda q: (q[0] - pt[0]) ** 2 + (q[1] - pt[1]) ** 2)
def _inward_normal(pt, ref):
    dx, dy = ref[0] - pt[0], ref[1] - pt[1]
    L = math.hypot(dx, dy) or 1.0
    return dx / L, dy / L
KIN = []
for pt in K_OUT:
    nx, ny = _inward_normal(pt, _nearest_ref(pt))
    KIN.append([round(pt[0] + nx * 5.5, 1), round(pt[1] + ny * 5.5, 1)])

# ---------------- free floor ----------------
free = []
def F(poly):
    free.append(poly)

# crown corridor + top stair hall
F(quad((36, 124), (218, 122), (218, 133), (36, 135)))
F(quad((150, 124), (220, 122), (220, 180), (150, 180)))
# vertical gallery corridor (piecewise, walls centered on owner anchors)
LB = [(132, 98), (253, 104), (388, 119), (429, 121), (489, 125), (578, 132), (621, 135), (680, 141), (795, 143)]
RB = [(128, 136), (388, 165), (438, 169), (530, 163), (621, 171), (680, 175), (795, 176)]
def interp(lst, y):
    for k in range(len(lst) - 1):
        (y0, x0), (y1, x1) = lst[k], lst[k + 1]
        if y <= y1 or k == len(lst) - 2:
            f = (y - y0) / max(1e-9, y1 - y0)
            f = max(0.0, min(1.0, f))
            return x0 + (x1 - x0) * f
ys = [132, 182, 253, 326, 388, 429, 489, 530, 578, 621, 680, 700, 750, 795]
for y0, y1 in zip(ys, ys[1:]):
    F(quad((interp(LB, y0) + 2, y0), (interp(RB, y0) - 2, y0), (interp(RB, y1) - 2, y1), (interp(LB, y1) + 2, y1)))
# bottom-left hall/stair zone (lift shaft left as wall block)
F(rect(143, 690, 205, 795))
F(rect(205, 690, 252, 795))
F(rect(255, 690, 290, 775))
F(rect(285, 790, 340, 795))
F(rect(285, 690, 340, 714))
# bottom cross corridor
F(rect(143, 793, 738, 833))
# stair В block (bottom wing, x 600..688, y 720..770): stairwell floor + hall below
F(rect(600, 720, 688, 770))
F(rect(600, 774, 694, 795))
# curved corridor + vertical strip between stair В block (x<=688) and 426.1ю block (x>=744)
F([(694, 795), (694, 718), (750, 718), (750, 632), (773, 560), (805, 513), (838, 476),
   (874, 447), (926, 418), (962, 405), (972, 397), (972, 390), (1090, 390), (1090, 378),
   (1118, 378), (1118, 432), (1045, 432)] + KIN +
  [(760, 710), (744, 716), (738, 720), (738, 795)])
# junction stairwell floor and landing (stair block x≈978..1072, y≈286..384; landing x≈1082..1188)
F(rect(978, 286, 1072, 384))
F(rect(1082, 286, 1188, 378))
# tambour near (718,692)
F([[708, 681], [746, 683], [746, 712], [708, 712]])

# ---------------- stairs ----------------
stairs = [
    {'polygon': quad((158, 132), (200, 132), (200, 174), (158, 174)), 'steps': 16},
    {'polygon': quad((208, 718), (252, 718), (252, 758), (208, 758)), 'steps': 16},
    # stair В (bottom wing): two flights, step edges vertical
    {'polygon': [[620, 744], [620, 722], [660, 722], [660, 744]], 'steps': 6},
    {'polygon': [[660, 768], [660, 748], [620, 748], [620, 768]], 'steps': 6},
    # junction stair block (x≈978..1072, y≈286..384): left vertical, middle/upper/lower horizontal
    {'polygon': [[982, 380], [1006, 380], [1006, 300], [982, 300]], 'steps': 10},
    {'polygon': [[1012, 366], [1012, 322], [1052, 322], [1052, 366]], 'steps': 10},
    {'polygon': [[1002, 304], [1002, 288], [1046, 288], [1046, 304]], 'steps': 8},
    {'polygon': [[1046, 382], [1046, 366], [1002, 366], [1002, 382]], 'steps': 6},
]

# ---------------- doors ----------------
doors = []
def D(x1, y1, x2, y2):
    doors.append([round(x1, 1), round(y1, 1), round(x2, 1), round(y2, 1)])
def Dv(x, y, w=15):
    D(x, y - w / 2, x, y + w / 2)
def Dh(x, y, w=15):
    D(x - w / 2, y, x + w / 2, y)

# curved radial thresholds: owner anchors on the corridor-side wall centerline CL
CL = [(744, 636), (771, 559), (803, 512), (836, 475), (872, 446), (922, 415), (960, 403), (974, 398)]
def snap_door(pt, half=7.5):
    best = None
    for k in range(len(CL) - 1):
        a, b = CL[k], CL[k + 1]
        vx, vy = b[0] - a[0], b[1] - a[1]
        l2 = vx * vx + vy * vy
        t = max(0.0, min(1.0, ((pt[0] - a[0]) * vx + (pt[1] - a[1]) * vy) / l2))
        px, py = a[0] + vx * t, a[1] + vy * t
        d = math.hypot(pt[0] - px, pt[1] - py)
        if best is None or d < best[0]:
            l = math.sqrt(l2)
            best = (d, px, py, vx / l, vy / l)
    _, px, py, tx, ty = best
    D(px - tx * half, py - ty * half, px + tx * half, py + ty * half)

for pt in [(762, 577), (789, 531), (819, 491), (854, 459), (898, 424), (950, 402)]:
    snap_door(pt)
# 417ю -> tambour (wall band x 702..708, centerline 705); 417аю -> tambour (band y 677..681)
D(705, 681.5, 705, 696.5)     # owner anchor (700,689)
Dh(717, 679, 14)              # owner anchor (717,674)
Dv(749, 694, 14)              # tambour -> corridor (wall 746..752)

# straight gallery owner thresholds (vertical walls)
for x, y in [(102, 253), (119, 429), (123, 489), (130, 578)]:
    Dv(x, y)
for y in [388, 438, 530, 621, 668]:
    Dv(interp(RB, y), y)
Dv(interp(RB, 255), 255); Dv(interp(RB, 351), 351)
Dv(interp(RB, 215), 215); Dv(155, 310)
# bottom cross corridor lower row (y~833) and upper row (y~795)
for x in [169, 235, 348, 437, 531, 671]:
    Dh(x, 834)
for x in [402, 485, 573]:
    Dh(x, 794)
# right block doors (wall band x 738..744 -> centerline 741)
Dv(741, 745); Dv(741, 815); Dv(741, 872)
# 437 entrance from hall above: wall band y 378..386 -> centerline 382 (owner anchor 1160,382)
Dh(1160, 382, 16)
# high-rise junction threshold at (1194,360) on right outer wall (landing 1188..outer)
D(1193, 352, 1193, 368)
# stairwell <-> landing door (wall x 1072..1082)
Dv(1077, 334, 15)
# narrow passage under stair В block? opening via hall at bottom already free
# crown row bottom doors into crown corridor
Dh(70, 122.3); Dh(110, 121.6)
# WC / misc
Dh(92, 774); Dh(122, 774)

# ---------------- windows ----------------
windows = []
def W(x1, y1, x2, y2):
    windows.append([round(x1, 1), round(y1, 1), round(x2, 1), round(y2, 1)])
# crown outer top
for x0, x1, y in [(42, 60, 31), (100, 118, 29), (150, 168, 27), (196, 214, 27)]:
    W(x0, y, x1, y - 1)
# west outer wall
for (x, y0, y1) in [(36, 142, 164), (34, 192, 214), (36, 270, 292), (42, 352, 374), (46, 478, 500),
                    (51, 582, 606), (58, 680, 700), (70, 838, 858)]:
    W(x, y0, x + 1.5, y1)
# east outer wall
for (x, y0, y1) in [(227, 300, 322), (233, 372, 394), (240, 482, 504), (245, 592, 614), (250, 656, 678)]:
    W(x, y0, x + 1.5, y1)
# bottom outer wall
for x in [152, 198, 252, 302, 350, 384, 438, 494, 530, 582, 638, 680]:
    W(x, 915, x + 22, 915)
# right block outer walls (426.x east wall band 788..796 -> x=792)
for y0, y1 in [(732, 752), (805, 825), (852, 880)]:
    W(792, y0, 792, y1)
# junction top wall (slab y2..286) and right outer wall near 437
W(1004, 283, 1030, 283); W(1046, 283, 1070, 283); W(1120, 283, 1150, 283)
W(1185, 404, 1185, 426)
# right block north wall (426.1ю top wall band y≈714..718 -> 716) skip (corridor above)

# ---- helper: ray exit distance to slab boundary (atlas slab in 1220 frame)
ATLAS = json.load(open(os.path.join(HERE, '..', '..', '..', 'navigator', 'public', 'atlas', '121.json'), encoding='utf-8'))
_S = ATLAS['w'] / 1220.0
SLAB = [(x / _S, y / _S) for x, y in ATLAS['slabs'][0]]
def ray_exit(x, y, dx, dy):
    L = math.hypot(dx, dy) or 1.0
    ux, uy = dx / L, dy / L
    best = None
    n = len(SLAB)
    for i in range(n):
        ax, ay = SLAB[i]; bx, by = SLAB[(i + 1) % n]
        ex, ey = bx - ax, by - ay
        den = ux * ey - uy * ex
        if abs(den) < 1e-9:
            continue
        t = ((ax - x) * ey - (ay - y) * ex) / den
        u = ((ax - x) * uy - (ay - y) * ux) / den
        if t > 0.05 and -0.001 <= u <= 1.001:
            if best is None or t < best:
                best = t
    return best

def wall_window_on_edge(P, n_out, half=5.5, frac=0.5):
    """Place a window segment on wall band starting at outer-wall inner-face point P,
    going outward along n_out to slab boundary: centre at frac of band thickness."""
    r = ray_exit(P[0], P[1], n_out[0], n_out[1])
    if r is None or r < 1.5 or r > 40:
        return False
    d = max(1.2, min(r - 1.0, r * frac))
    cx, cy = P[0] + n_out[0] * d, P[1] + n_out[1] * d
    L = math.hypot(n_out[0], n_out[1]) or 1.0
    tx, ty = -n_out[1] / L, n_out[0] / L
    W(cx - tx * half, cy - ty * half, cx + tx * half, cy + ty * half)
    return True

# outer arc windows of 419..429: midpoint of each room's outer edge, normal away from room centre
for nm in ('419ю', '421ю', '423ю', '425ю', '427ю', '429ю'):
    poly = next(r['polygon'] for r in rooms if r['name'] == nm)
    # outer edge = first three points (lA, [outer_mid], rA) for 419..427; for 429 use points 0..3
    if nm == '429ю':
        A = poly[0]; B = poly[1]; C = poly[2]; Dp = poly[3]
        # use two samples: mid(A,B) and mid(C,Dp) with outward normals pointing up/right
        for (P, Q) in (((A[0] + Dp[0]) / 2, (A[1] + Dp[1]) / 2),):
            pass
        # normal of segment A->C roughly up-left; choose outward via centroid
        cen = (sum(p[0] for p in poly) / len(poly), sum(p[1] for p in poly) / len(poly))
        mid = ((A[0] + Dp[0]) / 2, (A[1] + Dp[1]) / 2)
        # outward normal for segment from lA -> Dp? use edge A->B and C->D
        for (U, V) in ((A, B), (C, Dp)):
            mx, my = (U[0] + V[0]) / 2, (U[1] + V[1]) / 2
            nx, ny = -(V[1] - U[1]), (V[0] - U[0])
            L = math.hypot(nx, ny) or 1
            nx, ny = nx / L, ny / L
            if (mx - cen[0]) * nx + (my - cen[1]) * ny < 0:
                nx, ny = -nx, -ny
            wall_window_on_edge((mx, my), (nx, ny), half=7.0)
        continue
    cen = (sum(p[0] for p in poly) / len(poly), sum(p[1] for p in poly) / len(poly))
    # outer boundary vertices = indices 1..len(outer)-2; for 3-point outer (lA, mid, rA): edges lA->mid, mid->rA
    p_l, p_m, p_r = poly[0], poly[1], poly[2]
    for (U, V) in ((p_l, p_m), (p_m, p_r)):
        mx, my = (U[0] + V[0]) / 2, (U[1] + V[1]) / 2
        nx, ny = -(V[1] - U[1]), (V[0] - U[0])
        L = math.hypot(nx, ny) or 1
        nx, ny = nx / L, ny / L
        if (mx - cen[0]) * nx + (my - cen[1]) * ny < 0:
            nx, ny = -nx, -ny
        wall_window_on_edge((mx, my), (nx, ny), half=6.5)

# inner-arc (courtyard) glazed wall windows: wall band between corridor face KIN and slab boundary
LKI = [0.0]
for a, b in zip(KIN, KIN[1:]):
    LKI.append(LKI[-1] + math.hypot(b[0] - a[0], b[1] - a[1]))
def atKIN(t):
    sdist = t * LKI[-1]
    for k in range(len(KIN) - 1):
        if sdist <= LKI[k + 1] or k == len(KIN) - 2:
            f = (sdist - LKI[k]) / max(1e-9, LKI[k + 1] - LKI[k])
            return [KIN[k][0] + (KIN[k + 1][0] - KIN[k][0]) * f, KIN[k][1] + (KIN[k + 1][1] - KIN[k][1]) * f]
for t in [0.08, 0.21, 0.49, 0.60, 0.73, 0.86, 0.95]:
    P = atKIN(t); P2 = atKIN(min(1.0, t + 0.02)); P1 = atKIN(max(0.0, t - 0.02))
    tx, ty = P2[0] - P1[0], P2[1] - P1[1]
    L = math.hypot(tx, ty) or 1.0
    tx, ty = tx / L, ty / L
    # outward = away from corridor (toward courtyard): opposite to inward normal
    ref = _nearest_ref(P)
    nx, ny = _inward_normal(P, ref)
    ox, oy = -nx, -ny
    r = ray_exit(P[0], P[1], ox, oy)
    if r is None or r < 1.2 or r > 30:
        continue
    d = r * 0.5
    cx, cy = P[0] + ox * d, P[1] + oy * d
    half = min(6.5, max(3.0, (LK_span := (P2[0] - P1[0]) ** 2 + (P2[1] - P1[1]) ** 2) ** 0.5 * 2.4))
    W(cx - tx * 6.0, cy - ty * 6.0, cx + tx * 6.0, cy + ty * 6.0)

# courtyard-side windows of 417ю outer wall (left side, facing courtyard) and bottom wing top wall
for (P, Q) in [((630, 690), (630, 650))]:
    wall_window_on_edge(((P[0] + Q[0]) / 2, (P[1] + Q[1]) / 2), (-1, 0), half=7.0)

doc = {
    'id': 121, 'unit1220': 13.2,
    'rooms': rooms, 'free': free, 'stairs': stairs, 'doors': doors, 'windows': windows,
    'door_depth_m': 0.65, 'window_depth_m': 0.65, 'eps': 0.55,
    # trim the phantom slab wedge in the courtyard between 415ю and 417ю (true courtyard void)
    'slab_trim': [[[552, 606], [632, 608], [630, 640], [628, 670], [628, 711], [552, 711]]],
}
os.makedirs(os.path.dirname(OUT), exist_ok=True)
json.dump(doc, open(OUT, 'w', encoding='utf-8'), ensure_ascii=False)
print('wrote', OUT, 'rooms', len(rooms), 'free', len(free), 'stairs', len(stairs), 'doors', len(doors), 'windows', len(windows))
