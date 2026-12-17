#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Build wings_north.json: GUK North wing (building 21), sheets 109/106/104/102
(1, 2, 3, 5 floors). Coordinates are pixels of navigator/public/atlas/<sheet>.webp.

Contents:
- rooms (238) from sheets; all 104/106 rooms without a confirmed threshold stay access:"plan".
- confirmed thresholds (Astra review, pixel-verified on raw 104/106):
  104: 394, 392, 390, 388, 386, 384 (curved gallery) + 376, 372а, 372, 370, 368, 366, 364
       (top row of straight gallery) + 389, 389а, 387, 383, 381а, 379, 375 (bottom row).
  106: 290, 288, 286, 284 (curved gallery).
- walk axes along gallery centers only: 104 curved + straight (separate: wall x~1582-1614
  between them, no opening on the sheet), 106 curved, 102 curved (checked: no transverse wall
  across the curved gallery), plus straight corridors 109/106/104/102 without doors.
- vertical stair chains only between adjacent floors (109<->106, 106<->104). 104<->102
  (3->5, skipping 4) removed: no data from sheet 103.

Run: .studio/atlas/venv/bin/python navigator/tools/network/tower/wings_north.py
"""
import json
import os

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, 'wings_north.json')
BUILDING = 21
FLOOR = {109: '1', 106: '2', 104: '3', 102: '5'}

# (label, center_x, center_y) — webp pixels of the sheet
SHEETS = {
    109: [
        ('135', 235, 200),
        ('195.3', 218, 710), ('195.8', 405, 700), ('195.4', 216, 850), ('195.2', 506, 840),
        ('195.5', 218, 1025), ('195.1', 519, 1068), ('195.6', 215, 1377), ('195.7', 505, 1375),
        ('187б', 160, 1570), ('187а', 155, 1920),
        ('185.1', 905, 1700), ('185.2', 940, 1950), ('185.3', 1270, 1770),
        ('120.2а', 1475, 2135), ('120.1', 1320, 2260), ('120.2', 1600, 2265),
        ('120.3', 1650, 2510), ('120.4', 1655, 2700),
        ('119', 1430, 2955), ('119.2', 1450, 3220), ('119-1', 1625, 3210),
        ('118.1', 1890, 2960), ('118.3', 2240, 2955), ('118.5', 2590, 2955), ('118.6', 2880, 2960),
        ('118.2', 1900, 3210), ('118.4', 2240, 3200),
        ('117', 3210, 2850),
        ('181.5', 3365, 2915), ('181', 3465, 2915), ('181.1', 3640, 2925),
        ('181.2', 3700, 3080), ('181.3', 3660, 3170), ('181.4', 3430, 3210),
        ('182.9а', 3300, 2060), ('182.10', 3410, 2060), ('182а.1', 3620, 2060),
        ('182.9', 3300, 2180), ('182.8', 3290, 2350), ('182А', 3650, 2335), ('182.7', 3290, 2470),
        ('189.1', 3300, 750), ('189.2', 3290, 960), ('189.3', 3290, 1310),
        ('189.4', 3275, 1620), ('189.6', 3385, 1620), ('189.5', 3650, 1610),
        ('188', 3490, 640), ('188.2', 3675, 625), ('188.1', 3650, 1080),
    ],
    106: [
        ('223', 415, 400),
        ('195.А', 300, 1040), ('195.А.1', 500, 790), ('195.А.2', 500, 1000),
        ('195.А.3', 500, 1150), ('195.А.4', 500, 1300), ('195.А.5', 500, 1440),
        ('294', 890, 1755), ('292.2', 1085, 1830), ('292.1', 1010, 1950), ('292', 1200, 1915),
        ('290', 1330, 2085), ('288', 1680, 2425), ('286', 1720, 2665), ('284', 1740, 2865),
        ('282', 1930, 3080), ('280', 2160, 3080), ('278', 2390, 3080),
        ('276а', 2695, 3075), ('276', 2825, 3075),
        ('274а.2', 3030, 3060), ('274а.1', 3040, 3170), ('274а', 3190, 3060),
        ('274а.3', 3380, 3060), ('272а', 3530, 3060),
        ('299б', 1355, 3255), ('299а', 1450, 3400), ('299', 1720, 3400),
        ('295.1', 1990, 3400), ('295', 2145, 3400), ('293', 2295, 3400), ('291', 2425, 3400),
        ('289.1', 2670, 3400), ('289.2', 2580, 3435), ('289', 2920, 3400), ('287', 3055, 3400),
        ('285.2', 3150, 3350), ('285.1', 3170, 3485), ('285', 3350, 3410),
        ('283', 3500, 3350), ('283.2', 3500, 3485), ('283.1', 3650, 3430),
        ('250', 3675, 630), ('250.2', 3775, 650), ('250.3', 3885, 630), ('250.1', 3640, 1250),
        ('275.8', 3460, 1875), ('275.9', 3650, 1875), ('275.7а', 3840, 1875),
        ('275.7', 3685, 2000), ('275.7б', 3860, 2000),
        ('275.6б', 3405, 2130), ('275.6', 3530, 2130), ('275.5', 3850, 2185),
        ('275.6а', 3470, 2300), ('275.4', 3470, 2445), ('275.3', 3850, 2430),
        ('275.2', 3470, 2590), ('275.1', 3850, 2590),
        ('277', 3845, 2820), ('279', 3845, 3085), ('281', 3845, 3280), ('281.1', 3845, 3410),
    ],
    104: [
        ('337.3', 195, 200), ('337.2', 215, 420), ('337', 345, 385), ('337.1', 475, 425), ('337.4', 345, 530),
        ('395.1', 240, 800), ('395.2', 480, 800), ('395.4', 155, 1385), ('395.3', 155, 1495),
        ('395.5', 490, 1260),
        ('391', 160, 1960), ('394.1', 818, 1677), ('394.2', 918, 1714), ('394', 818, 1882),
        ('392', 1064, 1773), ('390', 1240, 1895), ('388', 1420, 2030), ('386', 1590, 2200),
        ('384', 1680, 2390), ('382', 1715, 2710),
        ('378', 1868, 3075), ('376', 2080, 3070), ('372а', 2360, 3070),
        ('372.1', 2516, 3045), ('372.2', 2516, 3165), ('372', 2616, 3070),
        ('370', 2769, 3070), ('368', 2918, 3070),
        ('350а', 3660, 630), ('350', 3845, 630), ('352', 3470, 815), ('351', 3845, 875),
        ('352.1', 3420, 970), ('352.2', 3550, 970), ('354.2', 3470, 1130),
        ('353', 3770, 1130), ('353.1', 3870, 1130),
        ('354.1', 3435, 1285), ('354', 3562, 1285), ('353.2', 3845, 1290),
        ('354а', 3470, 1450), ('355.1', 3790, 1465), ('355.3', 3895, 1460),
        ('356', 3470, 1630), ('355', 3772, 1595), ('355.2', 3890, 1615),
        ('360', 3470, 1805), ('355.5', 3788, 1760), ('355.4', 3895, 1760),
        ('360а', 3470, 2035), ('357.1', 3845, 1920), ('362', 3470, 2200), ('357', 3845, 2050),
        ('359', 3845, 2165), ('361', 3845, 2315), ('363', 3845, 2470), ('365', 3845, 2615),
        ('367', 3845, 2825), ('366', 3144, 3070), ('366.1', 3372, 3070),
        ('364б', 3514, 2995), ('364а', 3514, 3055), ('364', 3514, 3120),
        ('369', 3845, 3105), ('371', 3845, 3285), ('371.1', 3845, 3420),
        ('380', 1500, 3360), ('380.1', 1500, 3470), ('389', 1774, 3435), ('389а', 2012, 3440),
        ('387', 2158, 3440), ('383.1', 2300, 3420), ('383', 2585, 3435),
        ('381а', 2768, 3435), ('379', 2980, 3435), ('379.1', 3220, 3370), ('379.2', 3220, 3495),
        ('377', 3372, 3435), ('375.1', 3520, 3465), ('375', 3618, 3440),
    ],
    102: [
        ('528а', 235, 1295), ('526а', 395, 1250), ('529б', 190, 1595), ('526', 870, 1360),
        ('524', 1285, 1515), ('522', 1445, 1830), ('520', 1625, 2220),
        ('516', 1805, 2670), ('514', 1995, 2675), ('512', 2200, 2675), ('512.1', 2295, 2675),
        ('510а', 2430, 2660), ('510', 2730, 2675),
        ('518', 1470, 3040), ('527', 1870, 3040), ('525', 2245, 3035), ('523а', 2350, 3035),
        ('523', 2540, 3035), ('521', 2810, 3035), ('519', 3140, 3040), ('517', 3270, 3040),
        ('508', 3150, 2665), ('515а', 3290, 2665),
        ('515.5', 3560, 2885), ('515.4', 3750, 2720), ('515.3', 3820, 2840),
        ('515.2', 3760, 3040), ('515.1', 3560, 3125),
        ('500', 3612, 285), ('500-1', 3800, 285), ('501а', 3745, 450), ('501а-1', 3830, 455),
        ('502', 3400, 610), ('501', 3770, 690), ('504', 3400, 960), ('503', 3780, 960),
        ('504а', 3390, 1195), ('506а', 3400, 1460), ('505', 3780, 1460),
        ('506', 3400, 1870), ('507', 3780, 1950), ('509', 3780, 2255), ('511', 3790, 2430),
        ('513', 3800, 2625),
    ],
}

# Corridor axes: (junction_name, x, y) and walk chains between them (via optional)
# Confirmed thresholds (Astra review + own pixel check on raw 104/106; webp pixels)
# key: sheet -> label -> (threshold_x, threshold_y)
DOORS = {
    104: {
        '394': (876, 1927), '392': (1019, 1965), '390': (1175, 2058),
        '388': (1301, 2174), '386': (1415, 2324), '384': (1530, 2575),
        '376': (2154, 3210), '372а': (2309, 3210), '372': (2613, 3210),
        '370': (2750, 3210), '368': (2922, 3210), '366': (3074, 3210), '364': (3514, 3210),
        '389': (1702, 3320), '389а': (2010, 3320), '387': (2154, 3320),
        '383': (2612, 3320), '381а': (2772, 3320), '379': (3079, 3320), '375': (3514, 3320),
    },
    106: {
        '290': (1297, 2163), '288': (1405, 2312), '286': (1559, 2645), '284': (1584, 2852),
    },
}

# Straight / curved gallery axes (junctions are added on nearest polyline point for each door)
CENTERLINES = {
    104: [
        ('curve', [(420, 1992), (560, 1992), (680, 1992), (780, 2000), (860, 2010), (930, 2028),
                   (1000, 2060), (1072, 2100), (1148, 2150), (1208, 2200), (1254, 2250), (1298, 2300),
                   (1331, 2350), (1361, 2400), (1388, 2450), (1410, 2500), (1433, 2550), (1450, 2600),
                   (1464, 2650), (1476, 2700), (1486, 2750), (1493, 2800), (1498, 2850), (1501, 2900),
                   (1506, 3000), (1506, 3100), (1506, 3270)]),
        ('straight', [(1640, 3265), (3600, 3265)]),
    ],
    106: [
        ('curve', [(420, 1992), (560, 1992), (680, 1992), (780, 2000), (860, 2010), (930, 2028),
                   (1000, 2060), (1072, 2100), (1148, 2150), (1208, 2200), (1254, 2250), (1298, 2300),
                   (1331, 2350), (1361, 2400), (1388, 2450), (1410, 2500), (1433, 2550), (1450, 2600),
                   (1464, 2650), (1476, 2700), (1486, 2750), (1493, 2800), (1498, 2850), (1501, 2900),
                   (1504, 2950)]),
    ],
    102: [
        ('curve', [(820, 1590), (900, 1630), (950, 1668), (986, 1700), (1035, 1725), (1079, 1750),
                   (1110, 1775), (1145, 1800), (1172, 1825), (1199, 1850), (1222, 1875), (1244, 1900),
                   (1263, 1925), (1281, 1950), (1298, 1975), (1314, 2000), (1328, 2025), (1342, 2050),
                   (1355, 2075), (1367, 2100), (1374, 2125), (1380, 2150), (1393, 2175), (1406, 2200),
                   (1422, 2250), (1435, 2300), (1445, 2350), (1453, 2400), (1460, 2450), (1463, 2500),
                   (1464, 2540)]),
    ],
}

# Additional straight corridor axes without confirmed doors
CORRIDORS = {
    109: {
        'nodes': [
            ('118w', 1420, 3122), ('118a', 1750, 3122), ('118b', 2080, 3122), ('118c', 2400, 3122),
            ('118d', 2720, 3122), ('118e', 2985, 3122),
            ('185a', 250, 1925), ('185b', 520, 1938),
            ('182a', 3493, 2030), ('182b', 3493, 2250), ('182c', 3493, 2450),
            ('189a', 3404, 760), ('189b', 3404, 1100), ('189c', 3404, 1500),
        ],
        'walks': [
            ('118w', '118a'), ('118a', '118b'), ('118b', '118c'), ('118c', '118d'), ('118d', '118e'),
            ('185a', '185b'),
            ('182a', '182b'), ('182b', '182c'),
            ('189a', '189b'), ('189b', '189c'),
        ],
    },
    106: {
        'nodes': [
            ('275a', 3662, 2110), ('275b', 3662, 2320), ('275c', 3662, 2550),
            ('lowA', 1800, 3268), ('lowB', 2200, 3268), ('lowC', 2600, 3268), ('lowD', 3000, 3268), ('lowE', 3300, 3268),
        ],
        'walks': [
            ('275a', '275b'), ('275b', '275c'),
            ('lowA', 'lowB'), ('lowB', 'lowC'), ('lowC', 'lowD'), ('lowD', 'lowE'),
        ],
    },
    104: {
        'nodes': [
            ('cor26a', 3662, 2120), ('cor26b', 3662, 2380), ('cor26c', 3662, 2600),
        ],
        'walks': [
            ('cor26a', 'cor26b'), ('cor26b', 'cor26c'),
        ],
    },
    102: {
        'nodes': [
            ('cor16a', 3615, 520), ('cor16b', 3615, 900), ('cor16c', 3615, 1600), ('cor16d', 3615, 2100),
            ('lowA', 1700, 2872), ('lowB', 2100, 2872), ('lowC', 2500, 2872), ('lowD', 2900, 2872),
        ],
        'walks': [
            ('cor16a', 'cor16b'), ('cor16b', 'cor16c'), ('cor16c', 'cor16d'),
            ('lowA', 'lowB'), ('lowB', 'lowC'), ('lowC', 'lowD'),
        ],
    },
}

# Staircases read on sheets: name -> (x, y, letter, label)
STAIRS = {
    109: [
        ('A', 3310, 610, 'А', 'Лестница А (торец северного крыла)'),
        ('V', 1660, 2970, 'В', 'Лестница В (у 119/118)'),
        ('G', 650, 1740, 'Г', 'Лестница Г (у 185.1)'),
    ],
    106: [
        ('A', 3420, 615, 'А', 'Лестница А (торец северного крыла)'),
        ('B', 3370, 2800, 'Б', 'Лестница Б (у лифта, 275.2)'),
        ('V', 1670, 3075, 'В', 'Лестница В (у 282/299)'),
        ('G', 650, 1745, 'Г', 'Лестница Г (у 294)'),
    ],
    104: [
        ('A', 3420, 620, 'А', 'Лестница А (торец северного крыла)'),
        ('B', 3260, 2830, 'Б', 'Лестница Б (у лифта, 366)'),
        ('V', 1665, 3080, 'В', 'Лестница В (у 378/380)'),
        ('G', 650, 1745, 'Г', 'Лестница Г (у 394.1)'),
    ],
    102: [
        ('A', 3410, 250, 'А', 'Лестница А (торец северного крыла)'),
        ('B', 3250, 2420, 'Б', 'Лестница Б (у лифта, 515а/508)'),
        ('V', 1680, 2690, 'В', 'Лестница В (у 516/518)'),
        ('G', 655, 1350, 'Г', 'Лестница Г (у 526)'),
    ],
}

# Vertical chains: only adjacent floors. 104 -> 102 (3 -> 5, skipping 4) removed:
# no data from sheet 103; external reference to s:103:arc not asserted here.
CHAINS = {
    'A': [109, 106, 104],
    'B': [106, 104],
    'V': [109, 106, 104],
    'G': [109, 106, 104],
}


WALK_VIA = {('109','185a','185b'): [[350, 1925], [450, 1936]]}


def nearest_on_polyline(poly, pt):
    """Return (x, y, distance) of closest point on polyline segments (float)."""
    px, py = pt
    best = None
    for (x1, y1), (x2, y2) in zip(poly, poly[1:]):
        dx, dy = x2 - x1, y2 - y1
        L2 = dx * dx + dy * dy
        if L2 == 0:
            continue
        t = max(0.0, min(1.0, ((px - x1) * dx + (py - y1) * dy) / L2))
        qx, qy = x1 + t * dx, y1 + t * dy
        d = (qx - px) ** 2 + (qy - py) ** 2
        if best is None or d < best[2]:
            best = (qx, qy, d, (x1, y1), (x2, y2), t)
    return best


def sub_polyline(poly, cuts):
    """Split polyline at cut points (each = (x,y)); return list of pieces as point lists."""
    pts = [(float(x), float(y)) for x, y in poly]
    # locate cut parameter s (distance along polyline)
    seglen = []
    total = 0.0
    for a, b in zip(pts, pts[1:]):
        l = ((b[0] - a[0]) ** 2 + (b[1] - a[1]) ** 2) ** 0.5
        seglen.append(l)
        total += l
    def param(q):
        best_s, best_d = 0.0, None
        acc = 0.0
        for (a, b), l in zip(zip(pts, pts[1:]), seglen):
            dx, dy = b[0] - a[0], b[1] - a[1]
            if l > 0:
                t = max(0.0, min(1.0, ((q[0] - a[0]) * dx + (q[1] - a[1]) * dy) / (l * l)))
                qx, qy = a[0] + t * dx, a[1] + t * dy
                d = (qx - q[0]) ** 2 + (qy - q[1]) ** 2
                if best_d is None or d < best_d:
                    best_d, best_s = d, acc + t * l
            acc += l
        return best_s
    def point_at(s):
        acc = 0.0
        for (a, b), l in zip(zip(pts, pts[1:]), seglen):
            if s <= acc + l + 1e-9:
                t = 0.0 if l == 0 else (s - acc) / l
                return (a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1]))
            acc += l
        return pts[-1]
    cut_s = sorted(set(param(q) for q in cuts if 1e-6 < param(q) < total - 1e-6))
    stations = [0.0] + cut_s + [total]
    out = []
    for s0, s1 in zip(stations, stations[1:]):
        if s1 - s0 < 1e-6:
            continue
        piece = [point_at(s0)]
        # add original vertices strictly between s0 and s1
        acc = 0.0
        for v, l in zip(pts[1:-1], seglen[:-1]):
            acc += l
            if s0 + 1e-6 < acc < s1 - 1e-6:
                piece.append(v)
        piece.append(point_at(s1))
        out.append(piece)
    return out


def build():
    nodes, edges = [], []
    for sheet, rooms in SHEETS.items():
        for num, cx, cy in rooms:
            door = DOORS.get(sheet, {}).get(num)
            n = {
                'id': f'p:{sheet}:{num}', 'sheet': sheet,
                'point': [door[0], door[1]] if door else [cx, cy], 'kind': 'room',
                'label': num, 'center': [cx, cy], 'building': BUILDING,
                'aliases': [f'ауд. {num}'], 'access': 'door' if door else 'plan',
            }
            nodes.append(n)
        for name, x, y in CORRIDORS[sheet]['nodes']:
            nodes.append({'id': f'j:{sheet}:{name}', 'sheet': sheet, 'point': [x, y], 'kind': 'junction'})
        for a, b in CORRIDORS[sheet]['walks']:
            edges.append({'a': f'j:{sheet}:{a}', 'b': f'j:{sheet}:{b}', 'kind': 'walk', 'via': WALK_VIA.get((sheet, a, b), [])})
        for name, x, y, letter, label in STAIRS[sheet]:
            nodes.append({'id': f's:{sheet}:{name}', 'sheet': sheet, 'point': [x, y],
                          'kind': 'stairs', 'label': label})
    # centerlines + doors
    for sheet, lines in CENTERLINES.items():
        sheet_doors = DOORS.get(sheet, {})
        for name, poly in lines:
            attach = []  # (label, threshold, qx, qy)
            for label, thr in sheet_doors.items():
                q = nearest_on_polyline(poly, thr)
                if q is None:
                    continue
                # max distance from gallery axis to threshold ~ gallery width (~120 px)
                if q[2] ** 0.5 > 150:
                    continue
                attach.append((label, thr, round(q[0]), round(q[1]), q[0], q[1]))
            # dedupe cut points (within 2 px -> same station)
            cuts = []
            for item in attach:
                qx, qy = item[4], item[5]
                if not any(abs(qx - cx) <= 2 and abs(qy - cy) <= 2 for cx, cy in cuts):
                    cuts.append((qx, qy))
            pieces = sub_polyline(poly, cuts)
            # junction ids: start/end + cut points
            stations = []  # (x, y, jid)
            def addj(prefix, pt):
                for jx, jy, jid in stations:
                    if abs(jx - pt[0]) <= 2 and abs(jy - pt[1]) <= 2:
                        return jid
                key = (int(round(pt[0])), int(round(pt[1])))
                jid = f'j:{sheet}:{prefix}{len(stations)}'
                stations.append((pt[0], pt[1], jid))
                nodes.append({'id': jid, 'sheet': sheet, 'point': [key[0], key[1]], 'kind': 'junction'})
                return jid
            for piece in pieces:
                a = addj(name[0] + 'g', piece[0])
                b = addj(name[0] + 'g', piece[-1])
                via = [[int(round(x)), int(round(y))] for x, y in piece[1:-1]]
                if a != b:
                    edges.append({'a': a, 'b': b, 'kind': 'walk', 'via': via})
            for label, thr, qx, qy, qfx, qfy in attach:
                jid = addj(name[0] + 'g', (qfx, qfy))
                edges.append({'a': f'p:{sheet}:{label}', 'b': jid, 'kind': 'walk', 'via': []})
    for letter, chain in CHAINS.items():
        for lo, hi in zip(chain, chain[1:]):
            fl_lo, fl_hi = FLOOR[lo], FLOOR[hi]
            edges.append({
                'a': f's:{lo}:{letter}', 'b': f's:{hi}:{letter}', 'kind': 'stairs',
                'text': f'Поднимитесь по лестнице {letter} с {fl_lo} на {fl_hi} этаж (лист {hi}).',
                'back': f'Спуститесь по лестнице {letter} с {fl_hi} на {fl_lo} этаж (лист {lo}).',
            })
    return {'nodes': nodes, 'edges': edges}


def validate(doc, sizes):
    ids = [n['id'] for n in doc['nodes']]
    assert len(ids) == len(set(ids)), 'duplicate node ids'
    idmap = {n['id']: n for n in doc['nodes']}
    for n in doc['nodes']:
        assert ' ' not in n['id'], n['id']
        w, h = sizes[n['sheet']]
        p = n['point']
        assert 0 <= p[0] <= w and 0 <= p[1] <= h, (n['id'], p)
        if n['kind'] == 'room':
            c = n['center']
            assert 0 <= c[0] <= w and 0 <= c[1] <= h, (n['id'], c)
            assert n['building'] == BUILDING and n['access'] in ('door', 'plan')
            assert n['label'] and n['aliases']
            if n['access'] == 'door':
                assert any(e['kind'] == 'walk' and n['id'] in (e['a'], e['b']) for e in doc['edges']), n['id']
        if n['kind'] == 'stairs':
            # only adjacent-floor vertical chains are allowed: 109-106-104 (no 104-102)
            assert n['sheet'] in (109, 106, 104, 102)
    for e in doc['edges']:
        a, b = idmap.get(e['a']), idmap.get(e['b'])
        assert a and b, e
        assert e['kind'] in ('walk', 'stairs')
        if e['kind'] == 'walk':
            assert a['sheet'] == b['sheet'], e
            for p in e.get('via', []):
                w, h = sizes[a['sheet']]
                assert 0 <= p[0] <= w and 0 <= p[1] <= h, (e, p)
        else:
            assert a['kind'] == 'stairs' and b['kind'] == 'stairs', e
            assert e.get('text') and e.get('back'), e
            assert {a['sheet'], b['sheet']} in ({109, 106}, {106, 104}), ('non-adjacent vertical chain', e)


def main():
    idx = json.load(open(os.path.join(HERE, '..', '..', '..', 'public', 'atlas', 'index.json'), encoding='utf-8'))
    sizes = {l['id']: (l['w'], l['h']) for b in idx['buildings'] for l in b['levels']}
    doc = build()
    validate(doc, sizes)
    with open(OUT, 'w', encoding='utf-8') as f:
        json.dump(doc, f, ensure_ascii=False, indent=1)
    rooms = [n for n in doc['nodes'] if n['kind'] == 'room']
    door = [n for n in rooms if n['access'] == 'door']
    print(f'wrote {OUT}: nodes={len(doc["nodes"])} rooms={len(rooms)} door={len(door)} plan={len(rooms)-len(door)} edges={len(doc["edges"])}')
    for sh in SHEETS:
        print(sh, 'rooms', sum(1 for n in rooms if n['sheet'] == sh),
              'door', sum(1 for n in door if n['sheet'] == sh))


if __name__ == '__main__':
    main()
