#!/usr/bin/env python3
"""GUK 4th floor network group (sheets 78 / 103 / 121) -> navigator/public/network/guk.json.

Idempotent: deterministic ordering, fixed rounding, no timestamps. Coordinates are authored in
the calibrated 1220-wide working frame (see .studio/nav-ref/rooms.md) and written in the pixel
space of each sheet webp (uniform scale w/1220 on both axes), except seam anchors derived from
the verified alignment in .studio/nav-ref/layout.md / public/data/composites.json.
"""
import json
import math
import os

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, '..', '..', '..', '..'))
OUT = os.path.join(ROOT, 'navigator', 'public', 'network', 'guk.json')
W = {78: 3281, 103: 4096, 121: 4096}
H = {78: 1626, 103: 3299, 121: 3198}
BUILDING = {78: 19, 103: 21, 121: 22}
S = {k: W[k] / 1220.0 for k in W}


def a103(x, y):
    """Атласные px листа 103 -> рабочий кадр 1220 (перед xy())."""
    return (x / S[103], y / S[103])

nodes = {}
edges = []


def xy(lid, p):
    return [round(p[0] * S[lid], 1), round(p[1] * S[lid], 1)]


def add_node(nid, lid, kind, p, label=None, center=None, aliases=None, access=None, note=None, atlas=False, building=True):
    if nid in nodes:
        raise ValueError('duplicate node ' + nid)
    n = {'id': nid, 'sheet': lid, 'point': ([round(p[0], 1), round(p[1], 1)] if atlas else xy(lid, p)), 'kind': kind}
    if building and lid in BUILDING:
        n['building'] = BUILDING[lid]
    if label is not None:
        n['label'] = label
    if center is not None:
        n['center'] = xy(lid, center)
    if aliases:
        n['aliases'] = list(aliases)
    if access is not None:
        n['access'] = access
    if note:
        n['note'] = note
    nodes[nid] = n
    return nid


def add_edge(a, b, kind='walk', via=None, text=None, back=None, note=None, doorPoint=None):
    if a not in nodes or b not in nodes:
        raise KeyError((a, b))
    e = {'a': a, 'b': b, 'kind': kind}
    if via:
        e['via'] = via
    if text is not None:
        e['text'] = text
        e['back'] = back
    if note:
        e['note'] = note
    if doorPoint is not None:
        e['doorPoint'] = [round(doorPoint[0], 1), round(doorPoint[1], 1)]
    edges.append(e)


def j(lid, name, p, note=None):
    return add_node(f'j:{lid}:{name}', lid, 'junction', p, note=note)


def room78(name, thr, center, aliases=None, note=None):
    al = ['ауд. ' + name] + (aliases or [])
    return add_node(f'p:78:{name}', 78, 'room', thr, label=name, center=center, aliases=al, access='door', note=note)


def room103(name, thr, center, aliases=None, note=None):
    al = ['ауд. ' + name] + (aliases or [])
    return add_node(f'p:103:{name}', 103, 'room', thr, label=name, center=center, aliases=al, access='door', note=note)


def room121(name, thr, center, aliases=None, note=None):
    al = ['ауд. ' + name] + (aliases or [])
    return add_node(f'p:121:{name}', 121, 'room', thr, label=name, center=center, aliases=al, access='door', note=note)


def plan_room(lid, name, center, aliases=None, note=None):
    al = ['ауд. ' + name] + (aliases or [])
    return add_node(f'p:{lid}:{name}', lid, 'room', center, label=name, center=center, aliases=al, access='plan', note=note)


# ---------------------------------------------------------------- seam anchors (layout.md, floor 4)
# 121 A=(4009,1210) -> tower anchor (102,785), sA=1.720
# 103 B=(101,1463)  -> tower anchor (3184,785), sB=1.714
seam121_atlas = [round(1194 * S[121], 1), round(360 * S[121], 1)]          # (4008.7, 1208.7)
seam78w_atlas = [round(102 + (seam121_atlas[0] - 4009) * 1.720, 1),
                 round(785 + (seam121_atlas[1] - 1210) * 1.720, 1)]
seam78e_atlas = [3184.0, 785.0]
seam103_frame = [101.0 / S[103], 1463.0 / S[103]]


# ================================================================ LEVEL 78 (tower, bld. 19)
j78w = add_node('j:78:seam_w', 78, 'junction', seam78w_atlas, atlas=True)
j78e = add_node('j:78:seam_e', 78, 'junction', seam78e_atlas, atlas=True)
CY78 = 292.0
c78 = {}
for x in (127, 262, 272, 387, 430, 613, 729, 784, 793, 837, 1094, 1100):
    c78[x] = j(78, f'c{x}', (x, CY78))
chain78 = [j78w] + [c78[x] for x in (127, 262, 272, 387, 430, 613, 729, 784, 793, 837, 1094, 1100)] + [j78e]
for a, b in zip(chain78, chain78[1:]):
    add_edge(a, b, 'walk')

# main stair landing (open hall in front of the three-flight stair; not on axis x613 as a door)
s78main = add_node('s:78:main', 78, 'stairs', (613, 210), label='Центральная лестница',
                   note='Площадка/холл перед трёхмаршевой лестницей x471–752,y40–187; не порог по оси x613.')
add_edge(s78main, c78[613], 'walk')
# lift halls in front of the two shafts (no vertical lift edges on this floor)
l78w = add_node('l:78:lift_w', 78, 'lift', (428, 258), label='Лифтовой холл у 438а/440',
                note='Шахта слева от центральной лестницы (≈x428,y200); лифтовой холл на коридоре, этажность не заявляется.')
add_edge(l78w, c78[430], 'walk')
l78e = add_node('l:78:lift_e', 78, 'lift', (793, 258), label='Лифтовой холл у 436',
                note='Шахта справа от центральной лестницы (≈x793,y200); лифтовой холл на коридоре, этажность не заявляется.')
add_edge(l78e, c78[793], 'walk')

# direct corridor doors (rooms.md anchors)
room78('440', (262, 234.8), (243, 139)); add_edge('p:78:440', c78[262], 'walk')
room78('438', (387, 234.8), (383, 199)); add_edge('p:78:438', c78[387], 'walk')
room78('436', (837, 234.8), (838, 198)); add_edge('p:78:436', c78[837], 'walk')
room78('434', (1094, 234.8), (1100, 139)); add_edge('p:78:434', c78[1094], 'walk')
room78('435а', (127, 348.8), (123, 440), aliases=['ауд. 435a']); add_edge('p:78:435а', c78[127], 'walk')
room78('435', (272, 348.8), (247, 387)); add_edge('p:78:435', c78[272], 'walk')
room78('433', (430, 348.8), (555, 450),
       note='Два подтверждённых порога: западный (430,348.8) и восточный (729,348.8). Оба входа — отдельные рёбра к одной вершине; сквозной проход через 433 запрещён.')
add_edge('p:78:433', c78[430], 'walk')
add_edge(c78[729], 'p:78:433', 'walk', doorPoint=xy(78, (729, 348.8)),
         note='Второй вход 433 (восточный порог 729,348.8) через отдельное ребро; точка ребра doorPoint — восточный порог в px листа; point вершины остаётся западным порогом; не транзит через аудиторию.')
room78('433а', (784, 348.8), (808, 450), aliases=['ауд. 433a']); add_edge('p:78:433а', c78[784], 'walk')
room78('431', (1100, 348.8), (1105, 390)); add_edge('p:78:431', c78[1100], 'walk')

# internal entrances confirmed by plan/rooms.md (лестничные/внутренние двери)
room78('440.1', (197, 131), (123, 139), note='Вход из 440 около (197,131); штриховка x108–146 не проход.')
add_edge('p:78:440', 'p:78:440.1', 'walk', note='Вход в 440.1 через 440.')
room78('438.1', (382, 164.5), (412, 105), note='Вход из 438 (внутренняя дверь).')
add_edge('p:78:438', 'p:78:438.1', 'walk', note='Вход в 438.1 через 438.')
room78('436.1', (838, 163.8), (811, 105), note='Вход из 436 (внутренняя дверь).')
add_edge('p:78:436', 'p:78:436.1', 'walk', note='Вход в 436.1 через 436.')
room78('431.1', (1118.6, 405.3), (1122, 447), note='Вход из 431 через диагональную стену.')
add_edge('p:78:431', 'p:78:431.1', 'walk', note='Вход в 431.1 через 431.')
room78('431.2', (1028, 440), (945, 448), note='Боковой вход из 431 около (1030,440); дверь прямо в коридор не подтверждена.')
add_edge('p:78:431', 'p:78:431.2', 'walk', note='Вход в 431.2 через 431.')


# ================================================================ LEVEL 103 (north wing, bld. 21)
j103seam = j(103, 'seam', seam103_frame)
s103arc = add_node('s:103:arc', 103, 'stairs', (155, 435), label='Лестница у 432',
                   note='Площадка слева от лестницы x171–231,y360–452; две колонны у площадки; проём x90–113,y456 без среднего штриха. Узел — ветка от площадки, не транзит по коридору.')
j103land = j(103, 'land', (102, 436))
land431 = j(103, 'land431a', (53, 435))
j103pass = j(103, 'west_pass', (102, 456))
j103w = j(103, 'wcorr', (102, 480))
# clean T on the landing: west seam -> hall centre -> ticked passage -> corridor;
# 431a and the stair vertex are side branches, so seam->corridor does not go via s:103:arc
add_edge(j103seam, j103land, 'walk')
add_edge(j103land, land431, 'walk')
add_edge(j103land, j103pass, 'walk')
add_edge(j103pass, j103w, 'walk')
add_edge(j103land, s103arc, 'walk')
room103('431а', (53, 456), (48, 477), aliases=['ауд. 431a'], note='Вход с площадки у (53,456), не из циркуля сквозь торец.')
add_edge('p:103:431а', land431, 'walk')

# curved wing: rooms 432..420, thresholds from rooms.md
C103 = (161.3, 745.9)
R_ARC = 292.0

def arc_node(lid, name, theta_deg, r=R_ARC):
    a = math.radians(theta_deg)
    return j(lid, name, (C103[0] + r * math.cos(a), C103[1] + r * math.sin(a)))

# entry into annular corridor at theta=-71.5
j103_arc_w = arc_node(103, 'arc_w', -71.5)
add_edge(j103w, j103_arc_w, 'walk', via=[xy(103, (180, 478))])
curved = [
    ('432', (299, 475), (301, 413)),
    ('430', (345, 502), (380, 454)),
    ('428', (384, 535), (422, 497)),
    ('426', (416, 579), (463, 557)),
    ('424', (443, 634), (490, 615)),
    ('422', (461, 692), (509, 683)),
    ('420', (467, 749), (518, 740)),
]
prev = j103_arc_w
for i, (nm, thr, ctr) in enumerate(curved):
    th = math.degrees(math.atan2(thr[1] - C103[1], thr[0] - C103[0]))
    cn = arc_node(103, f'arc_{nm}', th)
    room103(nm, thr, ctr)
    add_edge(prev, cn, 'walk')
    add_edge(cn, f'p:103:{nm}', 'walk')
    prev = cn
j103_arc_420 = prev

# transition from the curved gallery to the south gallery: free passage LEFT of stair V block
# (stair V block x462–516,y772–832; curved corridor descends left of it to the horizontal gallery)
j103_arc_exit = j(103, 'arc_exit', (440, 800))
add_edge(j103_arc_420, j103_arc_exit, 'walk')
# south gallery y=855, thresholds: lower y=872, upper y=838 (rooms.md)
# The gallery ends at hall 41 near x≈1013; it does NOT continue straight into room 417.
CY103 = 855.0
sx = [452, 490, 500, 547, 633, 679, 723, 729, 768, 808, 858, 947, 990]
s103 = {x: j(103, f's{x}', (x, CY103)) for x in sx}
add_edge(j103_arc_exit, s103[452], 'walk')
# В на 103: ось галереи y=855 (атлас 2870.6) проходит через открытое сечение №43 x1562…1591,y≈2866;
# вставляем узел [1616,2870.6] в s452→s490, к нему — площадка В [1616,2770] через порог [1616,2809].
j103_sv = j(103, 's481', a103(1616, 2870.6),
            note='Ось южной галереи у лестницы В (атлас [1616,2870.6]); сечение №43 x1562…1591 открыто, идём по оси без задетых косяков.')
s103v = add_node('s:103:stairV', 103, 'stairs', a103(1616, 2770), label='Лестница у 429',
                 note='Лестница В на нижней правой площадке [1616,2770] (не вне клетки); порог [1616,2809] в ось галереи [1616,2870.6].')
add_edge(s103v, j103_sv, 'walk', via=[xy(103, a103(1616, 2809))])
for a, b in zip(sx, sx[1:]):
    if (a, b) == (452, 490):
        add_edge(s103[452], j103_sv, 'walk')
        add_edge(j103_sv, s103[490], 'walk')
        continue
    add_edge(s103[a], s103[b], 'walk')

# hall 41: from s990 into the open hall left of the diagonal wall and pillar (x≈1013,y≈854),
# then up to y≈786 and through the frameless opening at x≈1076 (jambs x≈1064..1087,
# double lines y≈760–770 without a middle leaf stroke) to stair B landing. No route via 417.
j103_h41 = j(103, 'hall41_s', (1013, 854),
             note='Холл 41 слева от диагональной стены 417 (x+y≈1890) и столба; выход из южной галереи, точка ≈x3400,y2867 в px атласа.')
j103_h41n = j(103, 'hall41_n', (1076, 786),
              note='Северная часть холла 41 ближе к y≈2640 px атласа; дверь 415 и подход к проёму у лестницы Б.')
j103_passB = j(103, 'passB', (1076, 765),
               note='Проём без полотна между холлом 41 и площадкой лестницы Б: двойные линии с косяками x≈1064 и x≈1087, y≈760–770, без среднего штриха; центр x≈1076 (атлас ≈3612, запрос ≈3618).')
add_edge(s103[990], j103_h41, 'walk')
add_edge(j103_h41, j103_h41n, 'walk')
add_edge(j103_h41n, j103_passB, 'walk')

lower103 = [
    ('429', (500, 872), (505, 905)), ('427', (633, 872), (601, 905)),
    ('425', (723, 872), (702, 905)), ('423', (768, 872), (790, 905)),
    ('423б', (858, 872), (852, 910)), ('421', (947, 872), (946, 905)),
    ('419', (990, 872), (1004, 905)),
]
upper103 = [
    ('416', (547, 838), (555, 802)), ('416А', (633, 838), (625, 802), ['416а', 'ауд. 416а']),
    ('414', (679, 838), (686, 802)), ('412а', (729, 838), (727, 802), ['ауд. 412a']),
    ('412', (768, 838), (770, 802)), ('410', (808, 838), (850, 802)),
]
for nm, thr, ctr in lower103:
    room103(nm, thr, ctr)
    add_edge(f'p:103:{nm}', s103[thr[0]], 'walk')
for item in upper103:
    nm, thr, ctr = item[:3]
    room103(nm, thr, ctr, aliases=item[3] if len(item) > 3 else None)
    add_edge(f'p:103:{nm}', s103[thr[0]], 'walk')
plan_room(103, '410а', (935, 802), aliases=['ауд. 410a'], note='Порог в rooms.md не подтверждён; показана без ребра.')

# east wing gallery x=1078 from y=139 down to landing of stair B (y=755); it connects to
# hall 41 only through the frameless opening passB (x≈1076, y≈760–770), not through 417.
GX103 = 1078.0
gy = [139, 181, 183, 226, 268, 270, 313, 355, 443, 536, 580, 625, 669.5, 720, 729, 755]
g103 = {y: j(103, f'g{y}', (GX103, y)) for y in gy}
gchain = [g103[y] for y in gy]
for a, b in zip(gchain, gchain[1:]):
    add_edge(a, b, 'walk')
add_edge(j103_passB, g103[755], 'walk')

# left column x=1058 doors
left103 = [
    ('400', 139, (1023, 137)), ('402', 183, (1023, 225)), ('404', 313, (1023, 356)),
    ('406', 443, (1023, 466)), ('408', 536, (1023, 554)),
]
for nm, y, ctr in left103:
    room103(nm, (1058, y), ctr)
    add_edge(f'p:103:{nm}', g103[y], 'walk')
# second confirmed doors of 402 and 408 (rooms.md: 402 y183 & 270; 408 y536 & 580)
add_edge(g103[270], 'p:103:402', 'walk', note='Второй подтверждённый порог 402 (1058,270).')
add_edge(g103[580], 'p:103:408', 'walk', note='Второй подтверждённый порог 408 (1058,580).')
# right column x=1097 doors confirmed in rooms.md
right103 = [
    ('401в', 139, (1130, 137), ['401в']), ('401б', 181, (1130, 181), None),
    ('401а', 226, (1130, 226), None), ('401', 268, (1130, 268), None),
    ('403', 355, (1130, 354), None), ('409', 625, (1130, 622), None),
]
for nm, y, ctr, al in right103:
    room103(nm, (1097, y), ctr, aliases=al)
    add_edge(f'p:103:{nm}', g103[y], 'walk')
# visible doors on the right wall at zoom (perpendicular strokes across the wall):
# 407 y≈579.5, 411 y≈669.5, 413 y≈729 (from gallery/stair B landing)
room103('407', (1097, 579.5), (1130, 574), note='Видимая дверь на правой стене галереи, штрих поперёк стены y≈579.5.')
add_edge('p:103:407', g103[580], 'walk')
room103('411', (1097, 669.5), (1130, 667), note='Видимая дверь на правой стене галереи, штрих поперёк стены y≈669.5.')
add_edge('p:103:411', g103[669.5], 'walk')
room103('413', (1097, 729), (1130, 735), note='Видимая дверь на левой стене 413 со стороны площадки лестницы Б, штрих y≈729.')
add_edge('p:103:413', g103[729], 'walk')
# 415: door on left wall x=1097,y≈781 opens from hall 41 (below the y760–770 wall band)
room103('415', (1097, 781), (1130, 786), note='Видимая дверь на левой стене 415, штрих y≈781; вход из холла 41.')
add_edge('p:103:415', j103_h41n, 'walk')
# 417: two thresholds on the real diagonal wall x+y≈1890 (sync_103_south_fixed / interiors/103.json):
# lower (1034.42,855.0) next to 419 is the vertex point; upper (1078.0,811.63) is a separate edge
# with doorPoint. Both edges approach from hall 41 on the OUTER side of the diagonal; no transit via 417.
room103('417', (1034.42, 855.0), (1095, 875),
        note='Два входа 417 на диагональной стене x+y≈1890: нижний (1034.42,855.0) рядом с 419 — точка вершины, верхний (1078.0,811.63) — отдельное ребро с doorPoint; оба со стороны холла 41 (внешняя сторона диагонали), сквозного прохода через 417 нет.')
add_edge('p:103:417', j103_h41, 'walk')
add_edge(j103_h41n, 'p:103:417', 'walk', doorPoint=xy(103, (1078.0, 811.63)),
         note='Второй (верхний) вход 417 на диагонали, порог 1078.0,811.63 в px листа 103; отдельное ребро к той же вершине, не транзит через аудиторию.')

# lift hall + stair B beside east gallery (shaft x1016–1046,y710–744)
l103 = add_node('l:103:lift', 103, 'lift', (GX103, 720), label='Лифтовой холл у 413',
                note='Шахта x1016–1046,y710–744; холл на галерее, вертикальная пара площадок не заявляется.')
add_edge(l103, g103[720], 'walk', note='Точка холла совпадает с узлом галереи g720.')
s103b = add_node('s:103:stairB', 103, 'stairs', (GX103, 755), label='Лестница у 413',
                 note='Лестничный блок B (x990–1052,y703–770) примыкает к галерее сверху; проём в холл 41 — двойные линии с косяками x≈1064–1087,y≈760–770 без среднего штриха (центр x≈1076).')
add_edge(s103b, g103[755], 'walk')

# clearly labelled rooms without confirmed threshold/visible door -> access:"plan", no edges
for nm, ctr in [('403.1', (1130, 311)), ('403.2', (1130, 389)), ('405', (1130, 456)),
                ('407.1', (1130, 529))]:
    plan_room(103, nm, ctr, note='Номер читается на плане; подтверждённый порог в rooms.md отсутствует.')


# ================================================================ LEVEL 121 (south wing, bld. 22)
def a121(x, y):
    """Атласные px листа 121 -> рабочий кадр 1220 (перед xy())."""
    return (x / S[121], y / S[121])


j121seam = add_node('j:121:seam', 121, 'junction', seam121_atlas, atlas=True)
j121_437c = j(121, 'by437', (1160, 362))
j121_lcorr = j(121, 'lcorr', (1150, 360))
j121_land = j(121, 'land_e', (1118, 355))
s121arc = add_node('s:121:arc', 121, 'stairs', (1062, 350), label='Лестница у 429ю',
                   note='Лестничный блок x977–1046,y284–384; площадка справа от него; проход к дуге через зазор x1097–1123,y383.')
add_edge(j121seam, j121_lcorr, 'walk')
add_edge(j121_lcorr, j121_land, 'walk')
j121_gap = j(121, 'arc_gap', (1110, 383))
# Пилон x3620–3640,y1150–1200 и второй около y1260: от площадки s:121:arc [3565.5,1175]
# обход по y1220..1230 к [3726.7,1285.9] (arc_gap) и в холл; прямой диагонали через пилон нет.
add_edge(s121arc, j121_gap, 'walk',
         via=[xy(121, a121(3576, 1225)), xy(121, a121(3650, 1227))])
add_edge(j121_land, j121_gap, 'walk')
room121('437', (1160, 382), (1164, 409), note='Порог 437 (1160,382) в коридор над 437; примыкание к высотке огибает 437 сверху.')
add_edge('p:121:437', j121_437c, 'walk')
add_edge(j121_437c, j121_lcorr, 'walk')

# radial arc corridor: centreline nodes inside the annular gallery (midway between room-side
# wall/threshold line and courtyard-side wall), thresholds from rooms.md
j121_corr_e = j(121, 'corr_e', (1105, 405))
j121_corr_mid = j(121, 'corr_mid', (1050, 411))
add_edge(j121_gap, j121_corr_e, 'walk')
add_edge(j121_corr_e, j121_corr_mid, 'walk')
radial = [
    ('429ю', (950, 402), (960.5, 425.2), (930.64, 328.38)),
    ('427ю', (898, 424), (914.6, 448.5), (868.39, 365.91)),
    ('425ю', (854, 459), (873.8, 481.1), (810.01, 397.19)),
    ('423ю', (819, 491), (843.4, 510.5), (766.22, 437.99)),
    ('421ю', (789, 531), (815.2, 547.7), (728.99, 493.99)),
    ('419ю', (762, 577), (788.4, 591.9), (703.67, 576.49)),
]
prev = j121_corr_mid
arc_corr_nodes = []
for nm, thr, corr, ctr in radial:
    cn = j(121, 'arc_' + nm.replace('ю', ''), corr)
    arc_corr_nodes.append((nm, thr, cn))
    add_edge(prev, cn, 'walk')
    room121(nm, thr, ctr)
    add_edge(f'p:121:{nm}', cn, 'walk')
    prev = cn
# continue along arc centreline to the tambour/417 rooms
j121_arc_t1 = j(121, 'arc_t1', (775, 632))
j121_arc_t2 = j(121, 'arc_t2', (762, 664))
j121_arc_t = j(121, 'arc_tamb', (758, 692))
j121_tamb = j(121, 'tambour', (718, 698))
add_edge(prev, j121_arc_t1, 'walk')
add_edge(j121_arc_t1, j121_arc_t2, 'walk')
add_edge(j121_arc_t2, j121_arc_t, 'walk')
# Арка ↔ тамбур: через дверную отметку в стене x≈2456..2482 [2468,2332] (не напрямую сквозь стену).
add_edge(j121_arc_t, j121_tamb, 'walk', via=[xy(121, a121(2468, 2332))])
room121('417ю', (700, 689), (670, 670), note='Вход из тамбура (≈718,692), не два входа из общего коридора.')
room121('417аю', (717, 674), (722, 645), note='Вход из тамбура (≈718,692), не из общего коридора.')
add_edge('p:121:417ю', j121_tamb, 'walk')
add_edge('p:121:417аю', j121_tamb, 'walk')

# vertical left gallery: corridor centreline estimated between walls (rooms.md/se.jpg)
def cx121(y):
    # piecewise centres from author corridor bounds (LB/RB in 1220 frame)
    LB = [(132, 98), (253, 104), (388, 119), (429, 121), (489, 125), (578, 132), (621, 135), (680, 141), (795, 143)]
    RB = [(128, 136), (388, 165), (438, 169), (530, 163), (621, 171), (680, 175), (795, 176)]
    def interp(lst, yy):
        for k in range(len(lst) - 1):
            y0, x0 = lst[k]; y1, x1 = lst[k + 1]
            if yy <= y1 or k == len(lst) - 2:
                f = max(0.0, min(1.0, (yy - y0) / max(1e-9, y1 - y0)))
                return x0 + (x1 - x0) * f
        return lst[-1][1]
    return (interp(LB, y) + interp(RB, y)) / 2.0

vy = [132, 253, 388, 429, 438, 489, 530, 578, 621, 668, 700, 745, 795]
v121 = {y: j(121, f'v{y}', (cx121(y), y)) for y in vy}
for a, b in zip(vy, vy[1:]):
    if (a, b) == (745, 795):
        continue  # вместо прямого v745→v795 вклиниваем узел выхода Б [535,2584]
    add_edge(v121[a], v121[b], 'walk')
j121_v770 = j(121, 'v770', a121(535, 2584),
              note='Коридор слева от клетки Б: узел [535,2584] в разрыве v745→v795; из него влево через порог [680,2584] к s:121:sw.')
add_edge(v121[745], j121_v770, 'walk')
add_edge(j121_v770, v121[795], 'walk')

# west (left) column thresholds: 404ю, 408ю, 410ю, 412ю
for nm, thr, vyv, ctr in [
    ('404ю', (102, 253), 253, (70, 291)), ('408ю', (119, 429), 429, (81, 443)),
    ('410ю', (123, 489), 489, (85, 514)), ('412ю', (130, 578), 578, (91, 604)),
]:
    room121(nm, thr, ctr)
    add_edge(f'p:121:{nm}', v121[vyv], 'walk')
# east (right) column thresholds: 403ю, 405ю, 407ю, 409ю
for nm, thr, vyv, ctr, al, note in [
    ('403ю', (165, 388), 388, (198, 382), None, None),
    ('405ю', (169, 438), 438, (202, 486), None, 'Второй возможный порог (163,530) из rooms.md не подтверждён; ребро от верхнего порога.'),
    ('407ю', (171, 621), 621, (204, 602), None, None),
    ('409ю', (174, 668), 668, (210, 669), None, None),
]:
    room121(nm, thr, ctr, aliases=al, note=note)
    add_edge(f'p:121:{nm}', v121[vyv], 'walk')

# Лестница Б у 414ю: клетка s:121:sw [772.2,2585.2]; единственный выход в коридор слева —
# через середину порога [680,2584] к узлу [535,2584]; вниз через v795→b175 и нижний ряд.
# Лифт: порог шахты [864,2615] справа от клетки через hall_sw [814,2615]; вертикалей лифта нет.
s121sw = add_node('s:121:sw', 121, 'stairs', (230, 770), label='Лестница и лифт у 414ю',
                  note='Клетка Б [772.2,2585.2]: выход влево через порог [680,2584] к [535,2584]; лифтовый холл справа [814,2615] и порог шахты [864,2615].')
l121 = add_node('l:121:lift', 121, 'lift', a121(864, 2615), label='Лифтовой холл у 414ю',
                note='Порог шахты [864,2615] справа от клетки Б; вертикальные рёбра лифта не заявляются.')
j121_hall_sw = j(121, 'hall_sw', a121(814, 2615),
                 note='Холл лифта справа от клетки Б [814,2615]; из s:121:sw, не через туалет.')
add_edge(s121sw, j121_v770, 'walk', via=[xy(121, a121(680, 2584))])
add_edge(s121sw, j121_hall_sw, 'walk')
add_edge(j121_hall_sw, l121, 'walk')

CY121 = 815.0
bx = [169, 175, 235, 300, 348, 402, 437, 485, 531, 573, 671, 700, 725]
b121 = {x: j(121, f'b{x}', (x, CY121)) for x in bx}
for a, b in zip(bx, bx[1:]):
    add_edge(b121[a], b121[b], 'walk')
add_edge(v121[795], b121[175], 'walk')
# lower row rooms y=834
for nm, x, ctr in [
    ('416аю', 169, (167, 872)), ('416ю', 235, (263, 872)), ('418ю', 348, (383, 872)),
    ('420ю', 437, (450, 872)), ('422ю', 531, (542, 872)), ('424ю', 671, (676, 872)),
]:
    room121(nm, (x, 834), ctr)
    add_edge(f'p:121:{nm}', b121[x], 'walk')
# upper row rooms y=794
for nm, x, ctr in [('411ю', 402, (400, 753)), ('413ю', 485, (507, 753)), ('415ю', 573, (576, 753))]:
    room121(nm, (x, 794), ctr)
    add_edge(f'p:121:{nm}', b121[x], 'walk')

# right block 426.1ю / 426ю (thresholds at x=743; 426бю without confirmed direct door -> plan)
room121('426.1ю', (743, 745), (766, 745))
room121('426ю', (743, 815), (766, 815))
add_edge('p:121:426.1ю', b121[725], 'walk', via=[xy(121, (725, 745))])
add_edge('p:121:426ю', b121[725], 'walk')

# Тамбур у лестницы В: площадка [2260,2493] за порогом [2320,2493], тамбур [2405,2493],
# вход из нижней галереи [2405,2585] и сверху от дуги [2405,2400]; подводы галереи — через просвет.
j121_hall_e = j(121, 'hall_e', a121(2405, 2493))
j121_low_e = j(121, 'low_e', a121(2405, 2585))
j121_up_e = j(121, 'up_e', a121(2405, 2400))
s121se = add_node('s:121:se', 121, 'stairs', a121(2260, 2493), label='Лестница у 415ю',
                  note='Лестница В нижней галереи: реальная правая площадка [2260,2493], не под стеной.')
add_edge(s121se, j121_hall_e, 'walk', via=[xy(121, a121(2320, 2493))])
add_edge(j121_hall_e, j121_low_e, 'walk')
add_edge(j121_hall_e, j121_up_e, 'walk')
add_edge(j121_up_e, j121_tamb, 'walk')
add_edge(j121_low_e, b121[671], 'walk')
add_edge(j121_low_e, b121[725], 'walk')

# crown row / top stair: rooms without confirmed thresholds -> plan-only
for nm, ctr in [('400а.5ю', (62, 64)), ('400а.3ю', (118, 62)), ('400а.2ю', (183, 62)),
                ('400а.6ю', (65, 105)), ('400а.4ю', (112, 104)), ('400аю', (143, 102)),
                ('400а.1ю', (188, 101)), ('401ю', (184, 218)), ('401аю', (190, 305)),
                ('406ю', (75, 389)), ('414аю', (97, 670)), ('414ю', (100, 732)),
                ('416бю', (107, 864)), ('426бю', (766, 872))]:
    plan_room(121, nm, ctr, note='Номер читается на плане; подтверждённый порог в rooms.md отсутствует.')

# ---------------------------------------------------------------- seam edges (always no via)
add_edge('j:121:seam', 'j:78:seam_w', 'seam')
add_edge('j:78:seam_e', 'j:103:seam', 'seam')


# ---------------------------------------------------------------- deterministic output
def node_sort_key(n):
    lid = n['sheet']
    order = {78: 0, 103: 1, 121: 2}.get(lid, 9)
    return (order, n['kind'], n['id'])


def edge_key(e):
    return (e['a'], e['b'], e['kind'])


node_list = sorted(nodes.values(), key=node_sort_key)
# dedupe identical undirected edges and sort deterministically
seen = set()
edge_list = []
for e in sorted(edges, key=edge_key):
    key = (e['a'], e['b'], e['kind'], tuple(tuple(p) for p in e.get('via', [])))
    if key in seen:
        continue
    seen.add(key)
    edge_list.append(e)

doc = {'nodes': node_list, 'edges': edge_list}
os.makedirs(os.path.dirname(OUT), exist_ok=True)
with open(OUT, 'w', encoding='utf-8') as f:
    json.dump(doc, f, ensure_ascii=False, separators=(',', ':'))
    f.write('\n')
print(f'wrote {OUT}: nodes={len(node_list)} edges={len(edge_list)} '
      f'rooms={sum(1 for n in node_list if n["kind"] == "room")} '
      f'(door={sum(1 for n in node_list if n["kind"] == "room" and n.get("access") == "door")}, '
      f'plan={sum(1 for n in node_list if n["kind"] == "room" and n.get("access") == "plan")})')
