#!/usr/bin/env python3
"""Hand-authored ULK interiors, floor 8 (id 97) and floor 10 (id 99).

All coordinates are natively in pixels of navigator/public/atlas/{97,99}.webp
(4096 px wide, ~20.8 px per metre). Geometry is authored explicitly from measured
wall faces (see .studio/nav-ref/rooms.md and the calibration crops in
.studio/atlas/ulk/ref/). No stroke tracing: rooms/free/stairs/doors/windows are
declared by hand; walls are derived by build_ulk.py as slab minus cells minus cuts.

Contract of output JSON:
  {id, w, h, slabs:[poly...], walls:[poly...],
   rooms:[{name, center:[x,y], polygon:poly}...],
   doors:[[x1,y1,x2,y2]...], windows:[[x1,y1,x2,y2]...],
   stairs:[{polygon:[[x,y]x4], steps:int}...], unit: number}
"""
import json
import os

HERE = os.path.dirname(os.path.abspath(__file__))

# ---------------------------------------------------------------- helpers


def rect(x0, y0, x1, y1):
    return [[x0, y0], [x1, y0], [x1, y1], [x0, y1]]


def hseg(cx, y, w=17.0):
    return [round(cx - w / 2, 1), round(y, 1), round(cx + w / 2, 1), round(y, 1)]


def vseg(x, cy, w=17.0):
    return [round(x, 1), round(cy - w / 2, 1), round(x, 1), round(cy + w / 2, 1)]


def R(name, x0, y0, x1, y1):
    return {'name': name, 'polygon': rect(x0, y0, x1, y1)}


def P(name, *pts):
    return {'name': name, 'polygon': [list(p) for p in pts]}


def poly(*pts):
    return [list(p) for p in pts]


def stair(p0, p1, p2, p3, steps):
    return {'polygon': [list(p0), list(p1), list(p2), list(p3)], 'steps': int(steps)}


def room_windows(x0, x1, y, n=2, margin=9.0, gap=6.0):
    """n window segments jamb-to-jamb inside [x0+margin, x1-margin], split by piers."""
    a, b = x0 + margin, x1 - margin
    if b - a < 16:
        return []
    seg = (b - a - gap * (n - 1)) / n
    while n > 1 and seg < 18.0:
        n -= 1
        seg = (b - a - gap * (n - 1)) / n
    if seg < 12.0:
        return []
    out = []
    for k in range(n):
        s = a + k * (seg + gap)
        out.append([round(s, 1), round(y, 1), round(s + seg, 1), round(y, 1)])
    return out


# ---------------------------------------------------------------- floor 97 (8 этаж)

def floor97(atlas):
    top_in = 366.5
    urb = 499.5
    cor_top = 517.5
    cor_bot = 560.0
    lrb_top = 579.0
    lrb_bot = 712.5
    y_cor_up = (urb + cor_top) / 2.0      # 508.5
    y_cor_lo = (cor_bot + lrb_top) / 2.0  # 569.5

    rooms = []
    free = []
    stairs = []
    doors = []
    windows = []

    # ---- left wing (x 54..433): 802/804, 801/803/807, tower P, 55, 44, 806, 2nd light, 810/810a
    rooms += [
        P('802', (82.5, 359.5), (162, 359.5), (162, 495.5), (60.7, 495.5)),
        R('804', 167, 359.5, 299, 495.5),
        P('801', (59.7, 576), (162, 576), (162, 712.5), (80, 712.5), (80, 690), (76.5, 660)),
        R('803', 167, 576, 298.5, 712.5),
        R('807', 303.5, 576, 365, 712.5),
        # hall 55: west corridor + vertical branch + passage to lift lobby
        P('55', (64, 514), (395, 514), (395, 417), (426, 417), (426, 712.5),
          (369.5, 712.5), (369.5, 559.5), (64, 559.5)),
        # left tower P block
        R('51', 305, 330, 426, 363),
        R('', 317, 372, 352, 417),      # lift shaft
        R('', 357, 372, 392, 417),      # lift shaft
        R('52', 395, 372, 426, 417),
        R('53а', 305, 422, 327, 460),
        R('53', 331, 422, 395, 460),
        R('54', 305, 465, 380, 512),
        R('55г', 380, 483, 395, 512),
        R('806', 433, 373, 564, 629.5),
        R('810', 793, 373, 840, 504.5),
        R('810а', 793, 512, 840, 625.5),
        R('44', 433, 648.5, 845, 712.5),
    ]
    free += [
        # stair P hall (flights sit inside)
        rect(298, 262, 445, 330),
    ]
    stairs += [
        stair((345, 262), (345, 289), (405, 289), (405, 262), 11),
        stair((345, 291), (345, 318), (405, 318), (405, 291), 11),
    ]

    # ---- hall 61 + central tower O/H (x 846..1205, y 62..455)
    rooms += [
        P('61', (846, 455), (970, 455), (970, 330), (1085, 330), (1085, 455), (1205, 455),
          (1205, 560), (966, 560), (966, 712.5), (852, 712.5), (852, 648.5), (846, 648.5)),
        R('59', 956, 84, 1080, 330),
        R('59а', 946, 385, 968, 410),
        R('59б', 1088, 365, 1100, 380),
        R('59в', 1086, 388, 1098, 403),
        R('59г', 1086, 404, 1098, 420),
        R('60', 1088, 428, 1125, 445),
    ]
    # lift shafts of tower O/H (simplified rectangles along both banks)
    for y0 in (95, 140, 185, 230):
        rooms.append(R('', 918, y0, 956, y0 + 38))
    for y0 in (95, 140, 185, 230):
        rooms.append(R('', 1080, y0, 1118, y0 + 38))
    free += [
        poly((860, 300), (956, 300), (985, 455), (860, 455)),      # stair hall O
        poly((1080, 300), (1180, 300), (1180, 455), (1050, 455)),  # stair hall H
    ]
    stairs += [
        stair((878, 342), (910, 342), (914, 425), (882, 425), 11),
        stair((915, 348), (947, 348), (951, 430), (919, 430), 11),
        stair((1105, 342), (1137, 342), (1133, 430), (1101, 430), 11),
        stair((1142, 342), (1174, 342), (1170, 430), (1138, 430), 11),
    ]

    # ---- main strip upper row 818..824 (y 366.5..499.5)
    up = [('818', 1381, 1512), ('820', 1518, 1646), ('822', 1652, 1780.5), ('824', 1786, 1915.5)]
    for nm, x0, x1 in up:
        rooms.append(R(nm, x0, top_in, x1, urb))
    # ---- block 69/70/71/72/73 (x 1922..2182, y 371..560)
    rooms += [
        R('69', 1922, 371, 2002, 405),
        R('70', 1922, 411, 1985, 461),
        R('', 1989, 411, 2125, 455),
        R('72', 2120, 371, 2182, 405),
        R('71', 2125, 411, 2182, 461),
        R('73', 1922, 466, 2182, 560),
    ]
    free += [rect(1988, 258, 2128, 371)]     # mid-right stair hall
    stairs += [
        stair((2005, 300), (2040, 292), (2070, 355), (2035, 363), 12),
        stair((2075, 292), (2110, 300), (2080, 363), (2045, 355), 12),
    ]
    # ---- upper row 830..836 + WC block
    for nm, x0, x1 in [('830', 2187, 2318), ('832', 2323, 2454), ('834', 2459.5, 2588), ('836', 2593, 2721)]:
        rooms.append(R(nm, x0, top_in, x1, urb))
    rooms += [
        R('20', 2731, 371, 2862, 470),
        R('18', 2731, 474, 2795, 499.5),
        R('19', 2799, 474, 2862, 499.5),
    ]
    # ---- lower row 811..831
    low = [('811', 971.5, 1103.5), ('813', 1109, 1171.5), ('815', 1176.5, 1375),
           ('817', 1380, 1509.5), ('819', 1514.5, 1713), ('821', 1716, 1779),
           ('823', 1784.5, 1913.5), ('825', 1918.5, 2049), ('827', 2054, 2183.5),
           ('829', 2188.5, 2315.5), ('831', 2321, 2453.5)]
    for nm, x0, x1 in low:
        rooms.append(R(nm, x0, lrb_top, x1, lrb_bot))
    # ---- block 833/29/30/31 + 835 + small rooms 24/25/23 + 837 + 15/17/16
    rooms += [
        R('833', 2458.5, lrb_top, 2501.5, 628.5),
        R('29', 2505, lrb_top, 2587.5, 628.5),
        R('31', 2458.5, 628.5, 2542.5, lrb_bot),
        R('30', 2552, 628.5, 2588, lrb_bot),
        R('835', 2593, lrb_top, 2646.5, lrb_bot),
        R('24', 2651.5, lrb_top, 2717.5, 602),
        R('25', 2651.5, 602, 2688, 638),
        R('23', 2689, 602, 2717.5, 638),
        R('837', 2722.5, lrb_top, 2751, 661),
        R('', 2756, lrb_top, 2784.5, 637),
        R('15', 2722.5, 665, 2784.5, lrb_bot),
        R('17', 2789.5, lrb_top, 2857.5, 637),
        R('16', 2789.5, 642, 2857.5, lrb_bot),
    ]
    # ---- 839(839а) + hall 22
    rooms += [
        R('839', 2894, 578.5, 3130, 703.5),
        P('22', (2894, 453), (3256.5, 453), (3256.5, 712.5), (3136, 712.5), (3136, 560), (2894, 560)),
    ]

    # ---- right tower D/E (x 2935..3228, y 80..453)
    rooms += [
        R('1', 3018, 92, 3108, 422),
        R('2', 3142, 92, 3186, 118),
        R('3', 3142, 122, 3186, 142),
        R('21', 3052, 426, 3090, 453),
    ]
    for y0 in (98, 145, 190, 235):
        rooms.append(R('', 2952, y0, 2998, y0 + 38))
    for y0 in (145, 190, 235):
        rooms.append(R('', 3142, y0, 3186, y0 + 38))
    free += [
        poly((2935, 300), (3018, 300), (3018, 453), (2935, 453)),   # stair hall D
        poly((3108, 300), (3225, 300), (3228, 453), (3108, 453)),   # stair hall E
    ]
    stairs += [
        stair((2952, 335), (2985, 335), (2990, 435), (2957, 435), 12),
        stair((2992, 338), (3025, 338), (3030, 438), (2997, 438), 12),
        stair((3120, 335), (3152, 335), (3148, 435), (3116, 435), 12),
        stair((3158, 338), (3190, 338), (3186, 438), (3154, 438), 12),
    ]

    # ---- right 2nd light 744(844), 846, tower K, hall 12, corridor east, 848/850/847/849
    # (2nd light void x 3262..3620, y 382..628 excluded from rooms and slab)
    rooms += [
        R('846', 3625, 382, 3672, 642),
        # tower K
        R('6', 3685, 338, 3818, 368),
        R('5', 3680, 383, 3727, 425),
        R('', 3732, 382, 3767, 422),
        R('', 3772, 382, 3800, 422),
        R('7', 3732, 427, 3800, 462),
        # hall 12 = bypass strip under 2nd light + lobby at tower K + East corridor entry
        P('12', (3262, 642), (3677, 642), (3677, 465), (3806.5, 465), (3806.5, 519),
          (3741, 519), (3741, 712.5), (3262, 712.5)),
        R('848', 3806.5, 369, 3933.5, 504.5),
        P('850', (3939.5, 369), (4012, 369), (4034, 504.5), (3939.5, 504.5)),
        R('847', 3741, 581.5, 3933.5, 712.5),
        P('849', (3939.5, 581.5), (4035.5, 581.5), (4011.6, 712.5), (3939.5, 712.5)),
    ]
    free += [
        rect(3670, 268, 3830, 338),              # stair hall K
        rect(3741, 519, 4031, 562.5),            # east corridor
    ]
    stairs += [
        stair((3712, 301), (3712, 322), (3769, 322), (3769, 301), 10),
        stair((3712, 278), (3712, 298), (3769, 298), (3769, 278), 10),
    ]

    # ---- main corridor free floor (west part, east part)
    free += [
        rect(1205, cor_top, 1922, cor_bot),
        rect(2182, cor_top, 2894, cor_bot),
    ]

    # ---------------------------------------------------------------- doors (97)
    # upper corridor row (anchors rooms.md)
    for cx in (1482, 1612, 1746, 1884, 2280, 2417, 2548, 2681):
        doors.append(hseg(cx, y_cor_up))
    # lower corridor row (anchors rooms.md; 835 placed on its jambs)
    for cx in (1086, 1122, 1353, 1396, 1522, 1745, 1799, 1929, 2141, 2195, 2328, 2468, 2606):
        doors.append(hseg(cx, y_cor_lo))
    # left wing corridor doors + tower
    doors += [
        hseg(150, 504.75), hseg(262, 504.75),          # 802, 804
        hseg(150, 567.75), hseg(283.5, 567.75, 16), vseg(367.25, 673, 16),  # 801, 803 (leaf 283.5), 807 east wall (tick y=673, below axis)
        vseg(429.5, 521.5, 16),                        # 55 -> 806 (leaf 521.5, jambs 513.5/529.5)
        vseg(843, 470.5, 17),                          # 810 -> 61
        vseg(843, 575.5, 17),                          # 810a -> 61
        vseg(848.5, 679.5, 17),                        # 44 -> 61
        hseg(410, 367.5, 16),                          # 51 -> 52 (lobby)
    ]
    # mid block 69..73 and WC 18/19
    doors += [
        hseg(1954, 463.5, 15),                         # 70 -> 73
        hseg(2750, y_cor_up, 16), hseg(2822, y_cor_up, 16),   # 18, 19 from corridor
    ]
    # lower small rooms from corridor
    doors += [
        hseg(2736, y_cor_lo, 16),                      # 837
        hseg(2770, y_cor_lo, 14),                      # unnamed room next to 837
        hseg(2823, y_cor_lo, 16),                      # 17
        hseg(2740, 663, 14),                           # 837 -> 15
        vseg(2787, 690, 14),                           # 15 -> 16
        hseg(2823, 639.5, 14),                         # 16 -> 17
        hseg(2950, y_cor_lo, 17),                      # 839
    ]
    # right part doors
    doors += [
        hseg(3830, 511.75, 17), hseg(3960, 511.75, 17),        # 848, 850
        hseg(3823, 572.0, 14), hseg(3972, 572.0, 17),          # 847 (leaf 3823, gap 3817..3830), 849
        vseg(3676, 607, 16),                                   # 846 -> 12 (niche y599..615, leaf ~607)
        vseg(3259.5, 676, 18),                                 # 22 <-> 12 (bypass strip)
        hseg(3702, 375.5, 14),                                 # 6 -> 5
        hseg(3766, 463.5, 14),                                 # 7 -> 12
    ]

    # ---------------------------------------------------------------- windows (97)
    # top facade of auditorium rows (thin band y 361.5..366.5, centreline 364)
    for nm, x0, x1 in up + [('830', 2187, 2318), ('832', 2323, 2454), ('834', 2459.5, 2588), ('836', 2593, 2721)]:
        windows += room_windows(x0, x1, 364.0, n=3, margin=7, gap=6)
    # left wing top (band 354..359.5)
    windows += room_windows(82.5, 162, 356.75, n=2, margin=6)
    windows += room_windows(167, 299, 356.75, n=3, margin=8)
    # thick top band of 806 / 2nd light / 810 (y 355..373, centreline 364)
    windows += [[455, 364, 545, 364], [600, 364, 660, 364], [680, 364, 750, 364]]
    # right 2nd light top band y 364..382 centerline 373
    windows += [[3300, 373, 3400, 373], [3430, 373, 3530, 373]]
    # right top 848/850 (band 364..369)
    windows += room_windows(3806.5, 3933.5, 366.5, n=2, margin=12)
    windows += [[3958, 366.5, 4002, 366.5]]
    # bottom facade (band 712.5..718.5, centreline 715.5)
    for nm, x0, x1 in low + [('833', 2458.5, 2501.5), ('835', 2593, 2646.5)]:
        windows += room_windows(x0, x1, 715.5, n=2, margin=8, gap=9)
    windows += room_windows(167, 298.5, 715.5, n=3, margin=8)
    windows += room_windows(303.5, 365, 715.5, n=2, margin=6)
    windows += [[96, 715.5, 156, 715.5]]
    windows += [[455, 715.5, 520, 715.5], [590, 715.5, 650, 715.5], [690, 715.5, 760, 715.5], [790, 715.5, 830, 715.5]]
    windows += [[3300, 715.5, 3400, 715.5], [3450, 715.5, 3550, 715.5]]
    windows += room_windows(3741, 3933.5, 715.5, n=3, margin=12, gap=10)
    windows += [[3956, 715.5, 3992, 715.5]]

    # ---------------------------------------------------------------- slabs (2 simple pieces around 2nd lights)
    voids = [(570, 373, 786, 629.5), (3262, 382, 3620, 628)]
    slabs = split_slab(atlas, voids, y_cut=503.0)

    doc = {
        'id': 97, 'w': atlas['w'], 'h': atlas['h'],
        'slabs': slabs,
        'rooms': rooms,
        'free': free,
        'stairs': stairs,
        'doors': doors,
        'windows': windows,
        'unit': 20.8,
        'door_depth_m': 0.9,
        'window_depth_m': 0.9,
        'eps': 0.8,
    }
    return doc


# ---------------------------------------------------------------- floor 99 (10 этаж)

def floor99(atlas):
    top_in = 369.0
    urb = 501.0
    cor_top = 519.0
    cor_bot = 561.5
    lrb_top = 580.5
    lrb_bot = 713.5
    y_cor_up = (urb + cor_top) / 2.0      # 510
    y_cor_lo = (cor_bot + lrb_top) / 2.0  # 571

    rooms = []
    free = []
    stairs = []
    doors = []
    windows = []

    # ---- left wing 99
    rooms += [
        P('1002', (98, 364), (178.5, 364), (178.5, 499.5), (74.4, 499.5)),
        R('1004', 183.5, 364, 314, 499.5),
        P('1001', (73.5, 579.5), (178.5, 579.5), (178.5, 716.5), (103, 716.5), (99, 695), (90, 650)),
        R('1003', 183.5, 579.5, 314, 716.5),
        R('1007', 318.5, 579.5, 379.5, 716.5),
        # hall 52: west corridor + vertical branch + passage to lifts
        P('52', (68, 517.5), (398, 517.5), (398, 425), (440, 425), (440, 716.5),
          (385, 716.5), (385, 563.5), (68, 563.5)),
        # left tower P block
        R('48', 320, 334, 440, 368),
        R('', 323, 378, 358, 420),
        R('', 363, 378, 398, 420),
        R('49', 402, 378, 440, 420),
        R('50а', 318, 425, 345, 468),
        R('50', 349, 425, 398, 468),
        R('51', 318, 472, 383, 515),
        R('52д', 383, 480, 398, 515),
        R('1006', 447, 376, 578.5, 628.5),
        R('1010', 805.5, 376, 853.5, 508),
        R('1010а', 805.5, 515, 853.5, 628.5),
        R('41', 447, 651.5, 848.5, 716.5),
    ]
    free += [rect(316, 265, 448, 334)]
    stairs += [
        stair((345, 268), (345, 295), (405, 295), (405, 268), 11),
        stair((345, 298), (345, 326), (405, 326), (405, 298), 11),
    ]

    # ---- hall 58 + central tower O/H
    rooms += [
        P('58', (859.5, 455), (975, 455), (975, 332), (1090, 332), (1090, 455), (1215, 455),
          (1215, 561.5), (984.5, 561.5), (984.5, 713.5), (859.5, 713.5)),
        R('56', 958, 86, 1082, 330),
        R('56а', 946, 387, 970, 412),
        R('56б', 1092, 367, 1104, 382),
        R('56в', 1092, 390, 1104, 405),
        R('56г', 1092, 406, 1104, 422),
        R('57', 1090, 430, 1127, 447),
    ]
    for y0 in (97, 142, 187, 232):
        rooms.append(R('', 920, y0, 958, y0 + 38))
    for y0 in (97, 142, 187, 232):
        rooms.append(R('', 1082, y0, 1120, y0 + 38))
    free += [
        poly((862, 302), (958, 302), (987, 455), (862, 455)),
        poly((1082, 302), (1182, 302), (1182, 455), (1052, 455)),
    ]
    stairs += [
        stair((880, 344), (912, 344), (916, 427), (884, 427), 11),
        stair((917, 350), (949, 350), (953, 432), (921, 432), 11),
        stair((1107, 344), (1139, 344), (1135, 432), (1103, 432), 11),
        stair((1144, 344), (1176, 344), (1172, 432), (1140, 432), 11),
    ]

    # ---- upper row 1018..1024
    for nm, x0, x1 in [('1018', 1392.5, 1523.5), ('1020', 1528, 1656.5),
                       ('1022', 1661.5, 1790.5), ('1024', 1796, 1925.5)]:
        rooms.append(R(nm, x0, top_in, x1, urb))
    # ---- mid block 68/67/69/70/71
    rooms += [
        R('68', 1930, 374, 2010, 408),
        R('67', 1930, 412, 1993, 461),
        R('', 1997, 412, 2133, 455),
        R('69', 2128, 374, 2189, 408),
        R('70', 2133, 412, 2189, 461),
        R('71', 1930, 466, 2189, 561.5),
    ]
    free += [rect(1996, 260, 2136, 374)]
    stairs += [
        stair((2013, 302), (2048, 294), (2078, 357), (2043, 365), 12),
        stair((2083, 294), (2118, 302), (2088, 365), (2053, 357), 12),
    ]
    # ---- upper row 1030..1036 + WC 60/61/62
    for nm, x0, x1 in [('1030', 2194.5, 2324.5), ('1032', 2329.5, 2459.5), ('1034', 2464.5, 2593),
                       ('1036.1', 2598, 2661), ('1036', 2665, 2726.5)]:
        rooms.append(R(nm, x0, top_in, x1, urb))
    rooms += [
        R('20', 2731.5, 371, 2862, 470),
        R('18', 2731.5, 474, 2800, 501),
        R('19', 2804, 474, 2862, 501),
        # left WC block (between 1011 and 1018)
        R('60', 1264, 371, 1383, 470),
        R('61', 1264, 474, 1320, 501),
        R('62', 1324, 474, 1383, 501),
    ]

    # ---- lower row 1011..1031
    low = [('1011', 984.5, 1116.5), ('1013', 1121.5, 1250.5), ('1015', 1255.5, 1386.5),
           ('1017', 1392, 1520.5), ('1019', 1526, 1653.5), ('1021', 1658.5, 1789.5),
           ('1023', 1794.5, 1923.5), ('1025', 1928.5, 2058), ('1027.1', 2063.5, 2134),
           ('1027', 2138, 2191), ('1029', 2196, 2322.5), ('1031', 2327.5, 2459),
           ('1035', 2464.5, 2655)]
    for nm, x0, x1 in low:
        rooms.append(R(nm, x0, lrb_top, x1, lrb_bot))
    # ---- 1037 block + 1039/1039a + hall 22
    rooms += [
        R('1037.3', 2658, lrb_top, 2723.5, lrb_bot),
        R('16', 2728.5, lrb_top, 2789.5, 636),
        R('1037.2', 2728.5, 640, 2789.5, lrb_bot),
        R('1037.1', 2794.5, lrb_top, 2861.5, 660),
        R('', 2794.5, 664, 2861.5, lrb_bot),
        R('1039', 2866.5, lrb_top, 2995.5, 703.5),
        R('1039а', 3000.5, lrb_top, 3130, 703.5),
        P('22', (2866.5, 453.5), (3256.5, 453.5), (3256.5, 713.5), (3136, 713.5), (3136, 561.5), (2866.5, 561.5)),
    ]

    # ---- right tower D/E
    rooms += [
        R('1', 3018, 92, 3108, 422),
        R('2', 3142, 92, 3186, 118),
        R('3', 3142, 122, 3186, 142),
        R('21', 3052, 426, 3090, 453),
    ]
    for y0 in (98, 145, 190, 235):
        rooms.append(R('', 2952, y0, 2998, y0 + 38))
    for y0 in (145, 190, 235):
        rooms.append(R('', 3142, y0, 3186, y0 + 38))
    free += [
        poly((2935, 300), (3018, 300), (3018, 453), (2935, 453)),
        poly((3108, 300), (3225, 300), (3228, 453), (3108, 453)),
    ]
    stairs += [
        stair((2952, 335), (2985, 335), (2990, 435), (2957, 435), 12),
        stair((2992, 338), (3025, 338), (3030, 438), (2997, 438), 12),
        stair((3120, 335), (3152, 335), (3148, 435), (3116, 435), 12),
        stair((3158, 338), (3190, 338), (3186, 438), (3154, 438), 12),
    ]

    # ---- right 2nd light 944(1044) x 3265..3616.5 y 380..630.5; 1046; tower K; hall 12; 1048/1050/1047/1049
    rooms += [
        R('1046', 3621.5, 380, 3673, 642),
        R('6', 3685, 338, 3818, 368),
        R('5', 3680, 383, 3727, 425),
        R('', 3732, 382, 3767, 422),
        R('', 3772, 382, 3800, 422),
        R('7', 3732, 427, 3800, 462),
        P('12', (3265, 642), (3677, 642), (3677, 465), (3806.5, 465), (3806.5, 517.5),
          (3742, 517.5), (3742, 713.5), (3265, 713.5)),
        R('1048', 3806.5, 369, 3933.5, 502.5),
        P('1050', (3939.5, 369), (4013, 369), (4034, 502.5), (3939.5, 502.5)),
        R('1047', 3742, 580.5, 3933.5, 713.5),
        P('1049', (3939.5, 580.5), (4035.5, 580.5), (4011.6, 713.5), (3939.5, 713.5)),
    ]
    free += [
        rect(3670, 268, 3830, 338),
        rect(3742, 517.5, 4031, 560.5),
    ]
    stairs += [
        stair((3712, 301), (3712, 322), (3769, 322), (3769, 301), 10),
        stair((3712, 278), (3712, 298), (3769, 298), (3769, 278), 10),
    ]

    # ---- main corridor free floor
    free += [
        rect(1215, cor_top, 1930, cor_bot),
        rect(2189, cor_top, 2866.5, cor_bot),
    ]

    # ---------------------------------------------------------------- doors (99)
    for cx in (1493, 1623, 1759, 1892, 2287, 2423, 2556, 2689):
        doors.append(hseg(cx, y_cor_up))
    for cx in (1099, 1231, 1365, 1536, 1756, 1809, 1939, 2156, 2206, 2335, 2598):
        doors.append(hseg(cx, y_cor_lo))
    doors += [
        hseg(150, 508.5), hseg(295, 508.5, 17),             # 1002, 1004 (leaf 294.5)
        hseg(150, 571.5), hseg(298.5, 571.5, 17), vseg(382.25, 676, 16),  # 1001, 1003 (leaf 299), 1007 east wall (tick y=676, below axis)
        vseg(443.5, 587.5, 16),                             # 52 -> 1006 (leaf 587.5)
        vseg(856.5, 470.5, 17),                             # 1010 -> 58
        vseg(856.5, 575.5, 17),                             # 1010a -> 58
        vseg(854, 679.5, 17),                               # 41 -> 58
        hseg(420, 373, 16),                                 # 48 -> 49
        hseg(420, 422.5, 15),                               # 49 -> passage of 52
        hseg(1962, 463.5, 15),                              # 67 -> 71
        hseg(2630, y_cor_up, 16),                           # 1036.1
        hseg(1290, y_cor_up, 16), hseg(1350, y_cor_up, 16), # 61, 62 (left WC block)
        hseg(2750, y_cor_up, 16), hseg(2822, y_cor_up, 16), # 18, 19 (right WC block)
        hseg(2690, y_cor_lo, 16),                           # 1037.3
        hseg(2760, y_cor_lo, 14),                           # 16 / 1037 block
        hseg(2828, y_cor_lo, 16),                           # 1037.1
        hseg(2930, y_cor_lo, 17), hseg(3062, y_cor_lo, 17), # 1039, 1039a
        hseg(3830, 510, 17), hseg(3960, 510, 17),           # 1048, 1050
        hseg(3823, 570.5, 14), hseg(3972, 570.5, 17),       # 1047 (leaf 3824, gap 3818..3831), 1049
        vseg(3676, 606, 16),                                # 1046 -> 12 (niche y598..614, leaf ~606)
        vseg(3259.5, 676, 18),                              # 22 <-> 12 bypass
        hseg(3702, 375.5, 14), hseg(3766, 463.5, 14),
    ]

    # ---------------------------------------------------------------- windows (99)
    for nm, x0, x1 in [('1018', 1392.5, 1523.5), ('1020', 1528, 1656.5), ('1022', 1661.5, 1790.5),
                       ('1024', 1796, 1925.5), ('1030', 2194.5, 2324.5), ('1032', 2329.5, 2459.5),
                       ('1034', 2464.5, 2593), ('1036.1', 2598, 2661), ('1036', 2665, 2726.5)]:
        windows += room_windows(x0, x1, 366.0, n=3 if x1 - x0 > 90 else 1, margin=8, gap=9)
    windows += room_windows(98, 178.5, 361.0, n=2, margin=6)
    windows += room_windows(183.5, 314, 361.0, n=3, margin=8)
    windows += [[470, 366, 555, 366], [615, 366, 675, 366], [695, 366, 765, 366]]
    windows += [[3300, 370, 3400, 370], [3430, 370, 3530, 370]]
    windows += room_windows(3806.5, 3933.5, 366.0, n=2, margin=12)
    windows += [[3958, 366.0, 4002, 366.0]]
    for nm, x0, x1 in low + [('1039', 2866.5, 2995.5), ('1039а', 3000.5, 3130)]:
        windows += room_windows(x0, x1, 716.5, n=2, margin=8, gap=9)
    windows += room_windows(183.5, 314, 717.5, n=3, margin=8)
    windows += room_windows(318.5, 379.5, 717.5, n=2, margin=6)
    windows += [[112, 717.5, 172, 717.5]]
    windows += [[460, 717.5, 530, 717.5], [600, 717.5, 660, 717.5], [700, 717.5, 770, 717.5], [790, 717.5, 835, 717.5]]
    windows += [[3300, 716.5, 3400, 716.5], [3450, 716.5, 3550, 716.5]]
    windows += room_windows(3742, 3933.5, 716.5, n=3, margin=12, gap=10)

    voids = [(584.5, 376, 799.5, 628.5), (3265, 380, 3616.5, 630.5)]
    slabs = split_slab(atlas, voids, y_cut=503.0)

    doc = {
        'id': 99, 'w': atlas['w'], 'h': atlas['h'],
        'slabs': slabs,
        'rooms': rooms,
        'free': free,
        'stairs': stairs,
        'doors': doors,
        'windows': windows,
        'unit': 20.8,
        'door_depth_m': 0.9,
        'window_depth_m': 0.9,
        'eps': 0.8,
    }
    return doc


# ---------------------------------------------------------------- slab split

def split_slab(atlas, voids, y_cut):
    """Outer atlas slab contour -> two simple polygons (above / below y_cut) with
    rectangular notches cut where '2-й свет' voids straddle the cut line.
    Rasterised at 2x and vectorised with gentle simplification (the outer contour
    keeps its inscribed columns/bays; void notches are exact rectangles)."""
    import cv2
    import numpy as np
    w, h = atlas['w'], atlas['h']
    SS = 2
    outer = np.asarray(atlas['slabs'][0], dtype=np.float64)
    out_polys = []
    for side in ('top', 'bottom'):
        mask = np.zeros((h * SS, w * SS), np.uint8)
        pts = np.round(outer * SS * 16).astype(np.int32).reshape(-1, 1, 2)
        cv2.fillPoly(mask, [pts], 255, shift=4)
        for (x0, y0, x1, y1) in voids:
            if side == 'top':
                notch = rect(x0, y0, x1, y_cut + 2)
            else:
                notch = rect(x0, y_cut - 2, x1, y1)
            np_pts = np.round(np.asarray(notch, dtype=np.float64) * SS * 16).astype(np.int32).reshape(-1, 1, 2)
            cv2.fillPoly(mask, [np_pts], 0, shift=4)
        if side == 'top':
            mask[int(round(y_cut * SS)):, :] = 0
        else:
            mask[:int(round(y_cut * SS)), :] = 0
        cnts, _ = cv2.findContours(mask, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_NONE)
        cnts = sorted(cnts, key=cv2.contourArea, reverse=True)
        for c in cnts:
            if cv2.contourArea(c) < 500:
                continue
            raw = c.reshape(-1, 2).astype(np.float64) / SS
            ap = cv2.approxPolyDP(raw.astype(np.float32).reshape(-1, 1, 2), 0.8, True).reshape(-1, 2)
            poly = [[round(float(x), 1), round(float(y), 1)] for x, y in ap]
            if len(poly) >= 3:
                out_polys.append(poly)
    return out_polys


def main():
    root = os.path.abspath(os.path.join(HERE, '..', '..', '..', '..'))
    atlas_dir = os.path.join(root, 'navigator', 'public', 'atlas')
    for lid, fn in ((97, floor97), (99, floor99)):
        atlas = json.load(open(os.path.join(atlas_dir, f'{lid}.json'), encoding='utf-8'))
        doc = fn(atlas)
        out = os.path.join(HERE, f'author_{lid}.json')
        json.dump(doc, open(out, 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
        print('wrote', out, 'rooms', len(doc['rooms']), 'free', len(doc['free']),
              'stairs', len(doc['stairs']), 'doors', len(doc['doors']), 'windows', len(doc['windows']),
              'slabs', [len(s) for s in doc['slabs']])


if __name__ == '__main__':
    main()
