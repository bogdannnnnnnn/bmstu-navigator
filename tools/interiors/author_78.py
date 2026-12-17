#!/usr/bin/env python3
"""Hand-authored sheet 78 (4th floor of the GUK high-rise, building 19).

Coordinates are in the 1220-wide authoring frame, calibrated against clean profiles of
navigator/public/atlas/78.webp, .studio/nav-ref/rooms.md (mid.jpg, mida.jpg anchors) and
grid78.png. Clean parametric geometry (no ink skeletonisation): rooms are fill areas up to
wall faces, corridor / stair hall / stairwell are free floor; walls are derived by
build_interiors.py as slab minus cells minus door/window cut rectangles.
"""
import json
import os

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, 'sheets', '78.json')


def rect(x0, y0, x1, y1):
    return [[x0, y0], [x1, y0], [x1, y1], [x0, y1]]


def hseg(cx, y, width):
    return [round(cx - width / 2, 1), round(y, 1), round(cx + width / 2, 1), round(y, 1)]


def vseg(x, cy, width):
    return [round(x, 1), round(cy - width / 2, 1), round(x, 1), round(cy + width / 2, 1)]


ROOMS = [
    # ---------------- upper (north) block — wall faces measured on the scan
    {'name': '440.1', 'polygon': rect(56.2, 48.5, 190, 229.5)},
    {'name': '440', 'polygon': rect(205.5, 48.5, 280, 229.5)},
    {'name': '440.2', 'polygon': rect(284.5, 48.5, 354, 186)},
    {'name': '440.3', 'polygon': rect(284.5, 190.5, 354, 229.5)},
    {'name': '438.1', 'polygon': rect(370, 48.5, 455, 161)},
    {'name': '438', 'polygon': rect(370, 168, 395.5, 229.5)},
    {'name': '436.1', 'polygon': rect(769.5, 48.5, 853.5, 160.5)},
    {'name': '436', 'polygon': rect(822, 167, 853.5, 229.5)},
    # WC block: upper row 24 / 25, lower row 23 / 27 / 26
    {'name': '24', 'polygon': rect(870, 48.5, 942, 185)},
    {'name': '25', 'polygon': rect(947, 48.5, 1019, 185)},
    {'name': '23', 'polygon': rect(870, 190, 928, 227.5)},
    {'name': '27', 'polygon': rect(931, 190, 989, 227.5)},
    {'name': '26', 'polygon': rect(993, 190, 1019, 227.5)},
    {'name': '434', 'polygon': rect(1034.5, 48.5, 1166, 229.5)},
    # ---------------- lower (south) block
    {'name': '435а', 'polygon': rect(56.2, 357.5, 190, 521.5)},
    {'name': '435', 'polygon': rect(205.5, 357.5, 289, 416.8)},
    {'name': '435.2', 'polygon': rect(205.5, 421.8, 289, 463.2)},
    {'name': '435.4', 'polygon': rect(205.5, 468, 289, 539)},
    {'name': '435.1', 'polygon': rect(292.8, 357.5, 351.5, 403.6)},
    {'name': '435.3', 'polygon': rect(292.8, 408.8, 351.5, 539)},
    {'name': '433', 'polygon': rect(355.5, 357.5, 754.5, 544)},
    {'name': '433а', 'polygon': rect(759, 357.5, 856.5, 544)},
    {'name': '431.2', 'polygon': rect(860.5, 357.5, 1019, 539)},
    # 431 wraps above and to the left of 431.1; diagonal partition (1085.5,428.5)-(1148,377.5)
    {'name': '431', 'polygon': [[1034.5, 357.5], [1166, 357.5], [1166, 377.5], [1148, 377.5],
                                [1085.5, 428.5], [1085.5, 521.5], [1034.5, 521.5]]},
    {'name': '431.1', 'polygon': [[1151.8, 382.2], [1166, 382.2], [1166, 521.5], [1089.3, 521.5], [1089.3, 433.0]]},
]

FREE = [
    rect(39, 240, 1183, 340),          # open corridor between wings, edge to edge (owner: y≈248–337 open)
    rect(471, 190, 752.5, 240),        # open hall "A" in front of the stair
    rect(471, 42, 752.5, 190),         # stairwell floor (flights listed in stairs[])
]

STAIRS = [
    # main three-flight stair: p0->p1 along the step edge, climbing toward p2-p3
    {'polygon': [[471, 187], [515.5, 187], [515.5, 94], [471, 94]], 'steps': 11},     # left flight
    {'polygon': [[557, 187], [668, 187], [668, 94], [557, 94]], 'steps': 11},         # middle flight
    {'polygon': [[708, 187], [752.5, 187], [752.5, 94], [708, 94]], 'steps': 11},     # right flight
    {'polygon': [[556, 94], [556, 46], [521.4, 46], [521.4, 94]], 'steps': 4},        # upper-left short flight
    {'polygon': [[668.3, 94], [668.3, 46], [708, 46], [708, 94]], 'steps': 5},        # upper-right short flight
]

# corridor wall centerlines: upper (rooms bottom 229.5 / corridor top 240) -> y=234.8; lower -> y=348.8
YU = 234.8
YL = 348.8
DOORS = [
    # upper corridor row — owner anchors (rooms.md): 440:x262, 438:x387, 436:x837, hall x971, 434:x1094
    hseg(262, YU, 28),
    hseg(387, YU, 28),
    hseg(837, YU, 28),
    hseg(971, YU, 28),
    hseg(1094, YU, 28),
    hseg(899, YU, 28),     # WC room 23 opening from corridor
    # lower corridor row — owner anchors: 435а:127, 435:272, 433:430 & 729, 433а:784, 431:1100
    hseg(127, YL, 28),
    hseg(272, YL, 28),
    hseg(430, YL, 28),
    hseg(729, YL, 28),
    hseg(784, YL, 28),
    hseg(1100, YL, 28),
    # 431.2 side entrance from 431 at (1030,440) — wall centerline x=1026.8
    vseg(1026.8, 440, 28),
    # 440.1 entrance from 440 at (197,131) — wall centerline x=197.8
    vseg(197.8, 131, 28),
    # internal doors (visible thresholds / to avoid sealed islands)
    hseg(244, 419.3, 24),      # 435 -> 435.2
    hseg(244, 465.6, 24),      # 435.2 -> 435.4
    vseg(290.9, 495, 24),      # 435.4 -> 435.3
    hseg(322, 406.2, 24),      # 435.3 -> 435.1
    hseg(320, 188.2, 22),      # 440.2 -> 440.3
    hseg(382, 164.5, 22),      # 438.1 -> 438
    hseg(838, 163.8, 22),      # 436.1 -> 436
    hseg(900, 187.5, 22),      # 24 -> 23
    hseg(958, 187.5, 22),      # 25 -> 27
    hseg(1006, 187.5, 22),     # 25 -> 26
    [1110.1, 412.3, 1127.2, 398.4],  # 431 -> 431.1 across the diagonal wall
]

WINDOWS = [
    # top facade outer wall (centerline y=40; stair block wall band is y≈34..42 -> y=38)
    [100, 40, 128, 40], [138, 40, 166, 40],
    [212, 40, 238, 40], [246, 40, 272, 40],
    [290, 40, 314, 40], [322, 40, 346, 40],
    [376, 40, 400, 40], [406, 40, 430, 40],
    [572, 38, 610, 38], [620, 38, 658, 38],
    [778, 40, 803, 40], [811, 40, 838, 40],
    [912, 40, 940, 40], [948, 40, 976, 40],
    [1060, 40, 1090, 40], [1100, 40, 1136, 40],
    # bottom facade outer wall — centerline follows each room's wall band
    [64, 531, 98, 531],                                   # 435а (bay part)
    [110, 531, 146, 531],                                 # 435а
    [212, 548, 240, 548], [248, 548, 276, 548],           # 435.4
    [300, 548, 344, 548],                                 # 435.3
    [382, 553, 438, 553], [450, 553, 508, 553], [524, 553, 594, 553],
    [610, 553, 670, 553], [682, 553, 738, 553],           # 433
    [766, 553, 810, 553], [820, 553, 848, 553],           # 433а
    [872, 548, 920, 548], [932, 548, 985, 548],           # 431.2
    [1040, 530, 1076, 530],                               # 431 strip
    [1098, 530, 1128, 530], [1138, 530, 1160, 530],       # 431.1
]

doc = {
    'id': 78,
    'unit1220': 28.3,
    'rooms': ROOMS,
    'free': FREE,
    'stairs': STAIRS,
    'doors': DOORS,
    'windows': WINDOWS,
    'door_depth_m': 0.65,
    'window_depth_m': 0.65,
    'eps': 0.9,
}

if __name__ == '__main__':
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    json.dump(doc, open(OUT, 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
    print('wrote', OUT, 'rooms', len(ROOMS), 'doors', len(DOORS), 'windows', len(WINDOWS), 'stairs', len(STAIRS))
