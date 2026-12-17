#!/usr/bin/env python3
"""Hand-built parametric authoring of level 103 (4th floor, NORTH wing of GUK, bld.21).
Generates navigator/tools/interiors/sheets/103.json in the 1220-frame (y down).
Geometry is authored at wall faces: rooms stop at wall faces, free zones fill corridors/halls/
landings/stairwells, slab minus cells gives walls. Curved wing geometry is polar around the
fitted arc center C=(161.3,745.9); outer/inner wall radii are taken from the atlas slab outline.
"""
import json
import math
import os

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, '..', '..', '..'))
ATLAS = os.path.join(ROOT, 'navigator', 'public', 'atlas', '103.json')
OUT = os.path.join(HERE, 'sheets', '103.json')

# ---------------------------------------------------------------- helpers
def rect(x0, y0, x1, y1):
    return [[x0, y0], [x1, y0], [x1, y1], [x0, y1]]

def r2(p):
    return [round(float(p[0]), 2), round(float(p[1]), 2)]

# ---------------------------------------------------------------- east wing
# outer wall faces measured from the scan
L_IN = 989.0      # inner face of left outer wall (slab 979.3)
R_IN = 1162.8     # inner face of right outer wall (slab 1172.6)
E_TOP = 60.5      # inner face of top outer wall (slab 51.8)
E_BOT = 935.0     # inner face of bottom outer wall (south row)
XG_L0, XG_L1 = 1056.2, 1059.5   # gallery left wall faces (center 1057.85)
XG_R0, XG_R1 = 1094.0, 1098.8   # gallery right wall faces (center 1096.4)
XL0, XL1 = 989.0, 1056.2        # left column room x-range
XR0, XR1 = 1098.8, 1162.8       # right column room x-range
E_CORR_TOP = 115.0              # rooms 400/401v top face

def er(name, x0, x1, y0, y1):
    return {"name": name, "polygon": rect(x0, y0, x1, y1)}

rooms = []
# --- top service zone (between y=E_TOP and 108.1)
rooms += [
    er("17а", 1059.5, 1094.0, 60.5, 82.2),
    er("17", 1059.5, 1094.0, 85.2, 108.1),
    er("25.5", 1098.8, 1162.8, 60.5, 108.1),
]
# --- left column
rooms += [
    er("400", XL0, XL1, 115.0, 157.6),
    er("402", XL0, XL1, 160.8, 289.5),
    er("404", XL0, XL1, 292.5, 421.5),
    er("406", XL0, XL1, 425.5, 506.5),
    er("408", XL0, XL1, 513.2, 599.0),
    # WC block 606..624.5 (cubicles 11/10/9 left as service walls)
    er("12", XL0, XL1, 606.0, 624.5),
]
# --- right column
rooms += [
    er("401в", XR0, XR1, 115.0, 159.4),
    er("401б", XR0, XR1, 162.3, 200.5),
    er("401а", XR0, XR1, 203.4, 244.5),
    er("401", XR0, XR1, 247.5, 289.5),
    er("403.1", XR0, XR1, 292.5, 332.5),
    er("403", XR0, XR1, 336.0, 373.0),
    er("403.2", XR0, XR1, 376.2, 419.0),
    er("405", XR0, XR1, 422.0, 506.5),
    er("407.1", XR0, XR1, 512.7, 547.5),
    er("407", XR0, XR1, 550.0, 598.5),
    er("409", XR0, XR1, 601.5, 643.5),
    er("411", XR0, XR1, 646.0, 685.5),
    er("413", XR0, XR1, 692.0, 761.0),
    er("415", XR0, XR1, 767.5, 794.5),
    {"name": "417", "polygon": [[1093.6, 797.5], [1162.8, 797.5], [1162.8, 884.0], [1118.0, 936.0], [1016.7, 935.0], [1016.7, 874.0]]},
]

# ---------------------------------------------------------------- south rows
# upper row 416..410a (y 769..838)
UP_T, UP_B = 769.0, 838.0
rooms += [
    er("416", 524.0, 585.0, UP_T, UP_B),
    er("416А", 588.0, 662.0, UP_T, UP_B),
    er("414", 665.0, 705.0, UP_T, UP_B),
    er("412а", 708.0, 746.0, UP_T, UP_B),
    er("412", 749.0, 792.0, UP_T, UP_B),
    er("410", 795.0, 905.0, UP_T, UP_B),
    er("410а", 908.0, 962.0, UP_T, UP_B),
]
# lower row (y 884.5..935)
LW_T, LW_B = 873.5, 935.0    # top wall: corridor face 870.3, room face 873.5 (wall centre 871.9 ≈ atlas y 2927.6)
rooms += [
    er("429", 474.5, 568.0, LW_T, LW_B),
    er("427", 571.0, 652.9, LW_T, LW_B),
    er("425", 659.5, 743.2, LW_T, LW_B),
    {"name": "423", "polygon": [[745.8, LW_T], [837.0, LW_T], [828.5, LW_B], [745.8, LW_B]]},
    {"name": "423б", "polygon": [[840.0, LW_T], [877.5, LW_T], [877.5, LW_B], [831.5, LW_B]]},
    er("421", 926.0, 967.4, LW_T, LW_B),
    er("419", 970.1, 1010.9, LW_T, LW_B),
    # far left vestibule rooms + 418.1 (unchanged block; its own wall stays at y≈883)
    er("418.1", 432.0, 462.0, 884.0, 930.0),
]

# ---------------------------------------------------------------- curved wing
atlas = json.load(open(ATLAS, encoding='utf-8'))
SCALE = atlas['w'] / 1220.0
SLAB = [[p[0] / SCALE, p[1] / SCALE] for p in atlas['slabs'][0]]
C = (161.3, 745.9)

def ray_crossings(theta):
    dx, dy = math.cos(theta), math.sin(theta)
    ts = []
    n = len(SLAB)
    for i in range(n):
        ax, ay = SLAB[i]
        bx, by = SLAB[(i + 1) % n]
        ex, ey = bx - ax, by - ay
        den = dx * ey - dy * ex
        if abs(den) < 1e-12:
            continue
        # C + t*d = A + u*e
        px, py = ax - C[0], ay - C[1]
        t = (px * ey - py * ex) / den
        u = (px * dy - py * dx) / den
        if 1e-9 < u < 1 - 1e-9 and t > 0:
            ts.append(t)
    return sorted(ts)

def slab_radii(theta):
    ts = ray_crossings(theta)
    if not ts:
        return None, None
    if len(ts) == 1:
        return ts[0], ts[0]
    return ts[0], ts[1]

def pt(theta_deg, r):
    a = math.radians(theta_deg)
    return [C[0] + r * math.cos(a), C[1] + r * math.sin(a)]

R_ROOM_IN = 307.5
R_CORR_OUT = 304.2
R_CORR_IN_MARGIN = 4.5   # inner glazed wall thickness
R_OUTER_WALL = 9.5
PART = [-57.3, -48.4, -37.9, -27.45, -14.9, -5.1]
HALF = 0.28

def r_out(theta_deg):
    _, tmax = slab_radii(math.radians(theta_deg))
    return min(tmax, 406.0) - R_OUTER_WALL

def r_in_slab(theta_deg):
    tmin, _ = slab_radii(math.radians(theta_deg))
    return tmin

def arc_pts(theta0, theta1, rfun, step=1.2):
    n = max(1, int(math.ceil(abs(theta1 - theta0) / step)))
    out = []
    for i in range(n + 1):
        th = theta0 + (theta1 - theta0) * i / n
        out.append(r2(pt(th, rfun(th) if callable(rfun) else rfun)))
    return out

def curved_room(a, b):
    n = max(2, int(math.ceil(abs(b - a) / 1.2)))
    inner = [r2(pt(a + (b - a) * i / n, R_ROOM_IN)) for i in range(n + 1)]
    outer = [r2(pt(b + (a - b) * i / n, r_out(b + (a - b) * i / n))) for i in range(n + 1)]
    return {"name": "", "polygon": inner + outer}

# 432: left edge is vertical wall x=269
X432 = 269.0
y432_in = C[1] - math.sqrt(R_ROOM_IN ** 2 - (X432 - C[0]) ** 2)
th432 = math.degrees(math.atan2(-math.sqrt(max(1.0, 1 - ((X432 - C[0]) / 397.0) ** 2)), (X432 - C[0]) / 397.0))
# iterate outer radius at left-edge angle
thL = math.degrees(math.atan2(y432_in - C[1], X432 - C[0]))
for _ in range(4):
    ro = r_out(thL)
    yo = C[1] - math.sqrt(ro ** 2 - (X432 - C[0]) ** 2)
    thL = math.degrees(math.atan2(yo - C[1], X432 - C[0]))
poly432 = [[X432, round(y432_in, 2)], [X432, round(yo, 2)]]
poly432 += arc_pts(thL, -57.3 - HALF, r_out, 1.0)
poly432 += [[round(v, 2) for v in pt(-57.3 - HALF, R_ROOM_IN)]]
for i in range(1, 7):
    th = (-57.3 - HALF) + ((thL) - (-57.3 - HALF)) * i / 6
    poly432.append(r2(pt(th, R_ROOM_IN)))
# replace last point with exact vertical-edge point
poly432[-1] = [X432, round(y432_in, 2)]
# drop duplicate closing point if any
if abs(poly432[0][0] - poly432[-1][0]) < 1e-6 and abs(poly432[0][1] - poly432[-1][1]) < 1e-6:
    poly432.pop()
rooms.append({"name": "432", "polygon": [[round(v, 2) for v in p] for p in poly432]})

names_curved = [("430", -57.3 + HALF, -48.4 - HALF),
                ("428", -48.4 + HALF, -37.9 - HALF),
                ("426", -37.9 + HALF, -27.45 - HALF),
                ("424", -27.45 + HALF, -14.9 - HALF),
                ("422", -14.9 + HALF, -5.1 - HALF),
                ("420", -5.1 + HALF, 0.5)]
for nm, a, b in names_curved:
    cr = curved_room(a, b)
    cr["name"] = nm
    rooms.append(cr)

# 431a small vestibule room at far west
rooms.append(er("431а", 33.0, 64.0, 462.5, 493.0))

# ---------------------------------------------------------------- free floor
free = []
# gallery of the east wing
free.append([[1059.5, 115.0], [1094.0, 115.0], [1094.0, 794.4], [1059.5, 828.7]])  # east gallery, lower end follows 417 diagonal (x_L(y)=1078.3-1.005*(y-810))
# top stair hall A (left of 17a/17)
free.append(rect(989.0, 60.5, 1052.3, 108.1))
# stair B / lift hall pieces around the lift shaft (shaft 1016..1046 x 710..744 stays wall)
free.append(rect(989.0, 692.0, 1016.0, 761.5))
free.append(rect(1016.0, 692.0, 1056.2, 710.0))
free.append(rect(1016.0, 744.0, 1056.2, 761.5))
free.append(rect(1046.0, 710.0, 1056.2, 744.0))
# lower gallery / hall 41
free.append([[462.0, 841.0], [1047.1, 841.0], [1017.6, 870.3], [462.0, 870.3]])   # south corridor, bottom face = wall 870.3, right end follows diagonal
free.append([[965.0, 767.5], [1094.0, 767.5], [1094.0, 794.4], [1047.1, 841.0], [965.0, 841.0]])  # hall 41 up to 417 diagonal
# stair V well (south row west)
free.append(rect(462.0, 765.0, 521.0, 841.0))
# west: horizontal corridor, landing, hall (central gallery) split around two columns
free.append(rect(64.0, 461.5, 259.0, 500.0))
free.append([[33, 445], [171, 445], [171, 461.5], [64, 461.5], [64, 459.5], [33, 459.5]])
free.append(rect(33.0, 350.0, 113.0, 445.0))
free.append(rect(124.0, 350.0, 171.0, 445.0))
free.append(rect(113.0, 350.0, 124.0, 377.0))
free.append(rect(113.0, 398.0, 124.0, 412.0))
free.append(rect(113.0, 433.0, 124.0, 445.0))
# stair 431a zone + curved corridor sector
free.append(rect(171.0, 352.0, 265.0, 462.5))
# curved corridor: annular sector between slab-inner glazed wall and rooms (follow slab inner radius)
th_c0, th_c1 = -71.5, 2.0
nseg = 64
inner_f = []
outer_f = []
for i in range(nseg + 1):
    th = th_c0 + (th_c1 - th_c0) * i / nseg
    ri = r_in_slab(th) + R_CORR_IN_MARGIN
    inner_f.append(r2(pt(th, min(ri, 290.0))))
    outer_f.append(r2(pt(th, R_CORR_OUT)))
free.append(inner_f + outer_f[::-1])

# ---------------------------------------------------------------- stairs
stairs = [
    {"polygon": [[1004, 104], [1040, 104], [1040, 62], [1004, 62]], "steps": 18},     # A (top)
    {"polygon": [[990, 770], [1014, 770], [1014, 703], [990, 703]], "steps": 12},       # B
    {"polygon": [[1018, 770], [1052, 770], [1052, 746], [1018, 746]], "steps": 8},      # B2
    {"polygon": [[175, 392], [218, 392], [218, 364], [175, 364]], "steps": 10},         # W1
    {"polygon": [[218, 398], [175, 398], [175, 424], [218, 424]], "steps": 9},          # W2
    {"polygon": [[175, 450], [218, 450], [218, 428], [175, 428]], "steps": 8},          # W3
    {"polygon": [[470, 832], [492, 832], [492, 772], [470, 772]], "steps": 14},         # V1
    {"polygon": [[516, 772], [494, 772], [494, 832], [516, 832]], "steps": 14},         # V2
]

# ---------------------------------------------------------------- doors
doors = []
def dv(x, y, L=15.5):   # vertical door segment (on a vertical wall) centered at (x,y)
    doors.append([round(x, 2), round(y - L / 2, 2), round(x, 2), round(y + L / 2, 2)])
def dh(x, y, L=15.0):   # horizontal door segment (on a horizontal wall) centered at (x,y)
    doors.append([round(x - L / 2, 2), round(y, 2), round(x + L / 2, 2), round(y, 2)])

# curved rooms thresholds: owner anchors, tangent to the door-wall circle
for (x, y) in [(299, 475), (345, 502), (384, 535), (416, 579), (443, 634), (461, 692), (467, 749)]:
    vx, vy = x - C[0], y - C[1]
    rr = math.hypot(vx, vy)
    tx, ty = -vy / rr, vx / rr
    h = 7.75
    doors.append([round(x - tx * h, 2), round(y - ty * h, 2), round(x + tx * h, 2), round(y + ty * h, 2)])
# 431a from landing
dh(53.0, 461.0, 15.0)
# lower row (wall centerline y=883)
for x in (500, 633, 723, 768, 858, 947, 990):
    dh(x, 872.0, 15.0)
dh(451.0, 883.0, 15.0)   # 418.1 (unchanged block)
# two thresholds on the real diagonal wall to 417 (X marks in the scan): crossings of network lines x=1078 and y=855
# diagonal wall centreline x_c(y)=1079.65-1.005*(y-810), unit direction (-0.7087, 0.7052), half-width 7.5
for ft in (0.0, -0.405, 0.405):
    pass
for (cx, cy) in ((1078.0, 811.64), (1034.43, 855.0)):
    doors.append([round(cx + 5.315, 2), round(cy - 5.289, 2), round(cx - 5.315, 2), round(cy + 5.289, 2)])
# upper row (wall centerline y=839.5)
for x in (547, 633, 679, 729, 768, 808, 940):
    dh(x, 839.5, 15.0)
# east wing gallery walls
for y in (139, 183, 270, 313, 443, 536, 580):
    dv(1057.85, y, 15.5)
for y in (139, 181, 226, 268, 355, 389, 456, 529, 574, 625, 667, 730, 786):
    dv(1096.4, y, 15.5)
# service rooms 17 (top)
dh(1075.0, 111.5, 15.0)

# ---------------------------------------------------------------- windows
windows = []
def wv(x, y, L=20.0):
    windows.append([round(x, 2), round(y - L / 2, 2), round(x, 2), round(y + L / 2, 2)])
def wh(x, y, L=20.0):
    windows.append([round(x - L / 2, 2), round(y, 2), round(x + L / 2, 2), round(y, 2)])

# east wing outer walls
for (yc, L) in [(128, 18), (180, 20), (245, 20), (320, 20), (360, 18), (402, 18), (430, 16), (480, 20), (530, 20), (575, 20)]:
    wv(984.0, yc, L)
for (yc, L) in [(85, 20), (137, 18), (181, 18), (224, 18), (268, 18), (302, 16), (345, 18), (375, 14), (410, 18), (432, 16), (475, 20), (500, 14), (530, 20), (575, 20), (630, 20), (705, 20), (740, 20), (788, 14), (850, 20)]:
    wv(1167.7, yc, L)
# east wing top wall
wh(1020.0, 56.2, 24.0)
wh(1120.0, 56.2, 20.0)
# south row bottom outer wall
for (xc, L) in [(490, 18), (520, 18), (585, 22), (620, 16), (700, 26), (785, 26), (949, 16), (1005, 28)]:
    wh(xc, 940.5, L)
# south row top outer wall
for (xc, L) in [(492, 22), (560, 22), (625, 24), (688, 20), (728, 14), (770, 18), (830, 24), (880, 24), (935, 20)]:
    wh(xc, 763.0, L)
# west horizontal corridor outer walls
for (xc, L) in [(90, 22), (125, 22), (160, 22), (200, 22), (230, 14), (477, 16)]:
    wh(xc, 505.5, L)
for (yc, L) in [(375, 24), (415, 18), (455, 14)]:
    wv(28.0, yc, L)
# curved outer facade windows (tangent at r_out-4.5)
def w_arc(theta_c, r_off, L):
    th = math.radians(theta_c)
    r = r_out(theta_c) - r_off
    cx, cy = C[0] + r * math.cos(th), C[1] + r * math.sin(th)
    tx, ty = -math.sin(th), math.cos(th)
    h = L / 2.0
    windows.append([round(cx - tx * h, 2), round(cy - ty * h, 2), round(cx + tx * h, 2), round(cy + ty * h, 2)])

for th in ():
    w_arc(th, R_OUTER_WALL / 2.0, 15.0)
# inner glazed arc windows (corridor inner wall)
def w_inner(theta_c, L=15.0):
    th = math.radians(theta_c)
    r = r_in_slab(theta_c) + R_CORR_IN_MARGIN / 2.0
    cx, cy = C[0] + r * math.cos(th), C[1] + r * math.sin(th)
    tx, ty = -math.sin(th), math.cos(th)
    h = L / 2.0
    windows.append([round(cx - tx * h, 2), round(cy - ty * h, 2), round(cx + tx * h, 2), round(cy + ty * h, 2)])

for th in ():
    w_inner(th, 15.0)



_DROP_COORDS = [['w', 719.0, 763.0, 737.0, 763.0], ['w', 224.0, 505.5, 246.0, 505.5]]
windows = [w for w in windows if ['w'] + w not in _DROP_COORDS]
doors = [d for d in doors if ['d'] + d not in _DROP_COORDS]


_DROP_COORDS = [['w', 189.0, 505.5, 211.0, 505.5]]
windows = [w for w in windows if ['w'] + w not in _DROP_COORDS]
doors = [d for d in doors if ['d'] + d not in _DROP_COORDS]

# ---------------------------------------------------------------- owner room centres (rooms.md "В комнате" / network/guk.json)
CENTERS = {
    "400": (1023, 137), "401": (1130, 268), "401а": (1130, 226), "401б": (1130, 181), "401в": (1130, 137),
    "402": (1023, 225), "403": (1130, 354), "403.1": (1130, 311), "403.2": (1130, 389), "404": (1023, 356),
    "405": (1130, 456), "406": (1023, 466), "407": (1130, 574), "407.1": (1130, 529), "408": (1023, 554),
    "409": (1130, 622), "410": (850, 802), "410а": (935, 802), "411": (1130, 667), "412": (770, 802),
    "412а": (727, 802), "413": (1130, 735), "414": (686, 802), "415": (1130, 786), "416": (555, 802),
    "416А": (625, 802), "417": (1095, 875), "419": (1004, 905), "420": (518, 740), "421": (946, 905),
    "422": (509, 683), "423": (790, 905), "423б": (852, 910), "424": (490, 615), "425": (702, 905),
    "426": (463, 557), "427": (601, 905), "428": (422, 497), "429": (505, 905), "430": (380, 454),
    "431а": (48, 477), "432": (301, 413),
}
for _r in rooms:
    if _r["name"] in CENTERS:
        _r["center_1220"] = list(CENTERS[_r["name"]])

# ---------------------------------------------------------------- write
doc = {
    "id": 103,
    "unit1220": 13.4,
    "rooms": rooms,
    "free": free,
    "stairs": stairs,
    "doors": doors,
    "windows": windows,
    "door_depth_m": 0.65,
    "window_depth_m": 0.65,
    "eps": 0.25,
}
os.makedirs(os.path.dirname(OUT), exist_ok=True)
with open(OUT, 'w', encoding='utf-8') as f:
    json.dump(doc, f, ensure_ascii=False, indent=1)
print(f'author_103: rooms={len(rooms)} named={sum(1 for r in rooms if r["name"])} free={len(free)} '
      f'stairs={len(stairs)} doors={len(doors)} windows={len(windows)}')
