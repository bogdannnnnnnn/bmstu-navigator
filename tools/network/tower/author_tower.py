#!/usr/bin/env python3
"""Compact hand-authored source for the tower group -> tower.source.json.

Coordinates: pixels of navigator/public/atlas/<sheet>.webp (x right, y down).
Rooms table: (label, centre_x, centre_y, door_x, side)
  side 'U' = upper corridor wall, 'L' = lower corridor wall, None = access:"plan".
door_x is the x of the visible door-leaf tick on the corridor wall band.
"""
import json
import os

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, 'tower.source.json')

# sheet -> (axis_y, upper_wall_y, lower_wall_y, corridor_stations)
# stations: list of (x, role) where role in liftL/liftR/main/left/right/center.
# Side stairs (left = Б, right = В) enter the gallery through the visible door
# tick on the corridor wall (y=651):
#   sheets 79-83: x=784 left / 2535..2537 right (crop x=380; raw 1164 / 2916)
#   sheets 84-85: x=423 / 2175 (crop x=741; raw 1164 / 2916)
#   sheet 86:     x=395 / 2172 (crop x=741; ticks shifted on the 12th-floor plan)
# Sheet 86 (12th floor) has no lift shafts: no lift nodes/stations there; lifts stop at 85.
FLOORS = {
    75: (789, 651, 937, [(1644, 'main'), (1157, 'liftL'), (2133, 'liftR')]),
    76: (789, 651, 937, [(1644, 'main'), (1157, 'liftL'), (2133, 'liftR')]),
    77: (789, 651, 937, [(1644, 'main'), (1157, 'liftL'), (2133, 'liftR')]),
    79: (789, 651, 937, [(1644, 'main'), (1157, 'liftL'), (2133, 'liftR'), (784, 'left'), (2537, 'right')]),
    80: (789, 651, 937, [(1157, 'liftL'), (2133, 'liftR'), (784, 'left'), (2536, 'right')]),
    81: (789, 651, 937, [(1157, 'liftL'), (2133, 'liftR'), (784, 'left'), (2536, 'right')]),
    82: (786, 651, 935, [(1157, 'liftL'), (2133, 'liftR'), (784, 'left'), (2536, 'right')]),
    83: (786, 651, 935, [(1157, 'liftL'), (2133, 'liftR'), (784, 'left'), (2535, 'right')]),
    84: (786, 651, 935, [(796, 'liftL'), (1772, 'liftR'), (423, 'left'), (2175, 'right'), (1279, 'center')]),
    85: (786, 651, 935, [(796, 'liftL'), (1772, 'liftR'), (423, 'left'), (2175, 'right'), (1279, 'center')]),
    86: (786, 651, 935, [(395, 'left'), (2172, 'right'), (1279, 'center')]),
}

# Floor numbers of the tower side stairs (sheets 79..86) and side metadata.
SIDE_FLOOR = {79: 5, 80: 6, 81: 7, 82: 8, 83: 9, 84: 10, 85: 11, 86: 12}
SIDE_LETTER = {'left': 'Б', 'right': 'В'}
SIDE_ADJ = {'left': 'левой', 'right': 'правой'}
SIDE_WORD = {'left': 'левая', 'right': 'правая'}


def _side_threshold(sh, role):
    for x, r in FLOORS[sh][3]:
        if r == role:
            return x
    raise KeyError((sh, role))

ROOMS = {
    75: [
        ('192а', 280, 515, None, None), ('192а.1', 462, 590, None, None),
        ('192а.2', 375, 352, None, None), ('192а.3', 220, 250, None, None),
        ('192.1', 1080, 280, None, None),
        ('190.1', 2170, 290, None, None), ('190', 2240, 535, 2250, 'U'),
        ('186.2', 2960, 195, None, None), ('186', 2990, 470, 2942, 'U'),
        ('189', 260, 1120, 342, 'L'), ('187', 2900, 1000, 2956, 'L'),
        ('187.1', 2965, 1180, None, None), ('187.2', 3120, 1000, None, None),
    ],
    76: [
        ('298', 315, 525, 341, 'U'), ('294', 1010, 530, 1040, 'U'),
        ('294г.1', 1120, 330, None, None), ('294а.1', 2170, 345, None, None),
        ('294б', 2580, 345, 2610, 'U'), ('294в', 2990, 345, 2942, 'U'),
        ('297в', 330, 1270, 342, 'L'), ('297б', 680, 1270, 733, 'L'),
        ('297б.1', 975, 1060, 975, 'L'), ('297а', 1205, 1080, 1194, 'L'),
        ('297б.2', 1215, 1250, None, None), ('297', 1850, 1230, 2108, 'L'),
        ('299б.3', 2360, 1010, None, None), ('299б', 2540, 1005, 2524, 'L'),
        ('299б.1', 2700, 1010, None, None), ('299б.2', 2610, 1230, None, None),
        ('299аб', 2985, 1230, 2958, 'L'),
    ],
    77: [
        ('398', 300, 345, None, None), ('398а.1', 655, 330, None, None),
        ('398а', 650, 555, 704, 'U'), ('398б', 900, 560, None, None),
        ('398б.1', 830, 330, None, None), ('396.1', 1110, 320, None, None),
        ('396', 1010, 540, 1040, 'U'), ('396а.1', 2170, 330, None, None),
        ('396б.1', 2450, 330, None, None), ('396б', 2700, 350, 2610, 'U'),
        ('394а', 2990, 350, 2942, 'U'),
        ('399', 300, 1275, 342, 'L'), ('397а', 665, 1275, 733, 'L'),
        ('397', 1400, 1265, 1194, 'L'), ('393', 1970, 1270, 2108, 'L'),
        ('391б', 2480, 1270, 2524, 'L'), ('391а', 2960, 1270, None, None),
    ],
    79: [
        ('530', 300, 350, 342, 'U'), ('528', 2950, 380, 2942, 'U'),
        ('537', 300, 1270, 342, 'L'), ('535', 700, 1270, 754, 'L'),
        ('533', 1400, 1230, 1135, 'L'), ('531', 2040, 1230, 2120, 'L'),
        ('531.1', 2465, 1035, None, None), ('531.2', 2470, 1310, None, None),
        ('529', 2950, 1015, 2958, 'L'),
    ],
    80: [
        ('601.2', 300, 350, 186, 'U'), ('610.1', 1190, 360, None, None),
        ('610', 1320, 500, None, None), ('608', 1565, 385, None, None),
        ('609', 2085, 400, None, None), ('607', 1945, 525, None, None),
        ('606', 2250, 530, 2250, 'U'), ('605', 3010, 385, 2818, 'U'),
        ('601.1', 300, 1200, None, None), ('602', 680, 1200, 754, 'L'),
        ('603', 1570, 1205, 1135, 'L'), ('603а', 1880, 1210, 2120, 'L'),
        ('604', 2390, 1210, 2533, 'L'), ('605.1', 3000, 1210, 2958, 'L'),
    ],
    81: [
        ('707.2', 300, 350, 342, 'U'), ('702а', 1200, 340, None, None),
        ('704', 1510, 340, None, None), ('704.1', 2100, 340, None, None),
        ('700а', 2990, 350, 2942, 'U'),
        ('707.1', 300, 1200, 342, 'L'), ('706', 670, 1200, 754, 'L'),
        ('705', 1160, 1200, 1135, 'L'), ('703в', 1560, 1210, None, None),
        ('703б', 2060, 1210, 2120, 'L'), ('703а', 2600, 1210, 2519, 'L'),
        ('701', 2980, 1210, 2958, 'L'),
    ],
    82: [
        ('808.1', 300, 350, 342, 'U'), ('806.3', 1140, 215, None, None),
        ('806.2', 1110, 350, None, None), ('806.1', 1320, 350, None, None),
        ('806', 1330, 530, None, None), ('804', 1560, 340, None, None),
        ('802.1', 1940, 340, None, None), ('802.2', 2165, 340, None, None),
        ('802', 1950, 520, None, None), ('800', 2985, 350, 2942, 'U'),
        ('809', 300, 1200, 342, 'L'), ('807', 670, 1200, 754, 'L'),
        ('805', 1450, 1200, 1135, 'L'), ('803', 2540, 1200, 2120, 'L'),
        ('801', 2985, 1200, 2958, 'L'),
    ],
    83: [
        ('906.2', 1110, 320, None, None), ('906.3', 1315, 205, None, None),
        ('906.1', 1320, 375, None, None), ('906', 1330, 530, 1391, 'U'),
        ('904.1', 1515, 345, None, None), ('904', 1550, 455, None, None),
        ('904.2', 1740, 555, None, None), ('902', 1930, 555, 1880, 'U'),
        ('902.1', 2110, 330, None, None),
        ('907', 670, 1120, 754, 'L'), ('905', 1160, 1120, 1135, 'L'),
        ('903.3', 1560, 1120, None, None), ('903', 2000, 1000, None, None),
        ('903.2', 1975, 1230, None, None), ('903.1', 2210, 1230, None, None),
        ('901', 2555, 1130, 2519, 'L'), ('901.1', 2555, 1340, None, None),
    ],
    84: [
        ('1010', 720, 230, None, None), ('1016', 1005, 220, None, None),
        ('1009', 1335, 200, None, None), ('1015', 1715, 220, None, None),
        ('1017', 1070, 530, None, None), ('1008', 1520, 475, None, None),
        ('1007', 1520, 560, None, None),
        ('1013', 240, 790, None, None),
        ('1001', 270, 1120, 424, 'L'), ('1001.1', 320, 1330, None, None),
        ('1002', 700, 1120, 836, 'L'), ('1003', 1010, 1120, None, None),
        ('1004', 1600, 1120, 1732, 'L'), ('1005', 2050, 1120, 2158, 'L'),
    ],
    85: [
        ('1106.1', 760, 300, None, None), ('1106', 965, 300, None, None),
        ('1104', 1160, 300, None, None), ('1104.1', 1700, 330, None, None),
        ('1105', 675, 515, 678, 'U'),
        ('1100.6', 220, 810, None, None),
        ('1107', 300, 1240, 393, 'L'), ('1105.2', 750, 1240, 836, 'L'),
        ('1105.1', 970, 1185, None, None), ('1103', 1170, 1240, None, None),
        ('1101', 1740, 1010, 1732, 'L'), ('1101.1', 1665, 1230, None, None),
        ('1101.2', 2220, 1240, 2158, 'L'),
        ('1100.1', 1915, 845, None, None), ('1100.2', 2220, 840, None, None),
    ],
    86: [
        ('1206.2', 840, 300, None, None), ('1206.1', 1010, 255, None, None),
        ('1206.3', 1245, 290, None, None), ('1206.4', 1640, 300, None, None),
        ('1206', 1000, 500, None, None), ('1207', 1520, 500, None, None),
        ('1200.1', 275, 800, None, None),
        ('1201', 2250, 800, None, None),
        ('1204.3', 300, 1210, None, None), ('1204.2', 650, 1210, None, None),
        ('1204', 660, 1030, None, None), ('1204.1', 1010, 1210, None, None),
        ('1203', 1600, 1110, None, None), ('1203.1', 1610, 1270, None, None),
        ('1202', 2215, 1200, None, None),
    ],
    87: [],
}

# Vertical links (own nodes; s:78:main is external, agreed ID).
STAIR_TEXT = {
    ('75', '76'): ('Поднимитесь на 2 этаж по главной лестнице высотки (холл A).', 'Спуститесь на 1 этаж по главной лестнице высотки (холл A).'),
    ('76', '77'): ('Поднимитесь на 3 этаж по главной лестнице высотки (холл A).', 'Спуститесь на 2 этаж по главной лестнице высотки (холл A).'),
    ('77', '78'): ('Поднимитесь на 4 этаж по главной лестнице высотки (холл A).', 'Спуститесь на 3 этаж по главной лестнице высотки (холл A).'),
    ('78', '79'): ('Поднимитесь на 5 этаж по главной лестнице высотки (холл A).', 'Спуститесь на 4 этаж по главной лестнице высотки (холл A).'),
}


def build_source():
    nodes, edges = [], []
    nid = set()

    def add(n):
        assert n['id'] not in nid, n['id']
        nid.add(n['id']); nodes.append(n)

    def edge(a, b, kind='walk', via=None, **kw):
        e = {'a': a, 'b': b, 'kind': kind}
        if via:
            e['via'] = via
        e.update(kw)
        edges.append(e)

    # ---- central main stairs
    for sh in (75, 76, 77, 79):
        floor = {75: '1', 76: '2', 77: '3', 79: '5'}[sh]
        add({'id': f's:{sh}:main', 'sheet': sh, 'point': [1644, 560], 'kind': 'stairs',
             'label': f'Главная лестница высотки (холл A), {floor} этаж'})
    for (lo, hi) in [('75', '76'), ('76', '77'), ('77', '78'), ('78', '79')]:
        text, back = STAIR_TEXT[(lo, hi)]
        edge(f's:{lo}:main', f's:{hi}:main', kind='stairs', text=text, back=back)

    # ---- side stairs (Б left / В right), floors 5..12 (sheets 79..86)
    for sh in range(79, 87):
        y = 560 if sh <= 83 else 540
        for role in ('left', 'right'):
            x = _side_threshold(sh, role)
            add({'id': f's:{sh}:{role}', 'sheet': sh, 'point': [x, y], 'kind': 'stairs',
                 'label': f'Лестница {SIDE_LETTER[role]} ({SIDE_WORD[role]})'})
    for role in ('left', 'right'):
        letter, adj = SIDE_LETTER[role], SIDE_ADJ[role]
        for lo in range(79, 86):
            hi = lo + 1
            edge(f's:{lo}:{role}', f's:{hi}:{role}', kind='stairs',
                 text=f'Поднимитесь с {SIDE_FLOOR[lo]} на {SIDE_FLOOR[hi]} этаж по {adj} лестнице ({letter}).',
                 back=f'Спуститесь с {SIDE_FLOOR[hi]} на {SIDE_FLOOR[lo]} этаж по {adj} лестнице ({letter}).')
    add({'id': 's:87:left', 'sheet': 87, 'point': [430, 650], 'kind': 'stairs', 'label': 'Лестница Б (техэтаж)'})

    # ---- lifts (two shafts on wide floors 75-83, same shafts in raw coords on narrow 84-85; no shafts on 86)
    for sh in (75, 76, 77, 79, 80, 81, 82, 83):
        add({'id': f'l:{sh}:left', 'sheet': sh, 'point': [1157, 720], 'kind': 'lift', 'label': 'Лифт, левая шахта'})
        add({'id': f'l:{sh}:right', 'sheet': sh, 'point': [2133, 720], 'kind': 'lift', 'label': 'Лифт, правая шахта'})
    for sh in (84, 85):
        add({'id': f'l:{sh}:left', 'sheet': sh, 'point': [796, 720], 'kind': 'lift', 'label': 'Лифт, левая шахта'})
        add({'id': f'l:{sh}:right', 'sheet': sh, 'point': [1772, 720], 'kind': 'lift', 'label': 'Лифт, правая шахта'})
    # Lift chains: 1-3 floors (75-77) and 5-11 floors (79-85); 12th floor (86) has no lift shafts.
    for chain in ((75, 76, 77), (79, 80, 81, 82, 83, 84, 85)):
        for side, adj in (('left', 'левой'), ('right', 'правой')):
            for a, b in zip(chain, chain[1:]):
                edge(f'l:{a}:{side}', f'l:{b}:{side}', kind='lift',
                     text=f'Лифт: поднимитесь на следующий этаж по {adj} шахте (по планам это та же шахта; работа лифта не проверялась).',
                     back=f'Лифт: спуститесь на предыдущий этаж по {adj} шахте (по планам это та же шахта; работа лифта не проверялась).')
    # 4th floor (sheet 78) lift halls are owned by guk: l:78:lift_w (left, 1151.0/693.9) and l:78:lift_e (right, 2132.7/693.9).
    # Our l:77/l:79 points (1157/2133, 720) coincide with those shafts (same corridor wall, same x within 6 px).
    for side, ext, hall, adj in (('left', 'l:78:lift_w', 'у 438а/440', 'левой'),
                                 ('right', 'l:78:lift_e', 'у 436', 'правой')):
        edge(f'l:77:{side}', ext, kind='lift',
             text=f'Лифт: поднимитесь на 4 этаж к холлу {hall} по {adj} шахте (по планам это та же шахта; работа лифта не проверялась).',
             back=f'Лифт: спуститесь на 3 этаж по {adj} шахте (по планам это та же шахта; работа лифта не проверялась).')
        edge(ext, f'l:79:{side}', kind='lift',
             text=f'Лифт: поднимитесь на 5 этаж по {adj} шахте (по планам это та же шахта; работа лифта не проверялась).',
             back=f'Лифт: спуститесь на 4 этаж к холлу {hall} по {adj} шахте (по планам это та же шахта; работа лифта не проверялась).')

    # ---- corridor chains, stations and rooms
    for sh, (axis, yU, yL, stations) in FLOORS.items():
        st = sorted(stations)
        # stations nodes: reuse lift/stairs nodes where applicable; otherwise junctions
        station_ids = {}
        for x, role in st:
            if role in ('liftL', 'liftR'):
                station_ids[(x, role)] = f'l:{sh}:{"left" if role == "liftL" else "right"}'
            elif role == 'main':
                station_ids[(x, role)] = f's:{sh}:main'
            elif role in ('left', 'right'):
                station_ids[(x, role)] = f's:{sh}:{role}'
            else:
                jid = f'j:{sh}:c'
                add({'id': jid, 'sheet': sh, 'point': [x, axis], 'kind': 'junction'})
                station_ids[(x, role)] = jid
        # corridor junction at every station x (junctions on the corridor axis)
        corr = {}
        for x, role in st:
            jid = f'j:{sh}:x{x}'
            add({'id': jid, 'sheet': sh, 'point': [x, axis], 'kind': 'junction'})
            corr[x] = jid
        xs = sorted(corr)
        for xa, xb in zip(xs, xs[1:]):
            edge(corr[xa], corr[xb], 'walk')
        # connect non-junction station nodes to their corridor junction
        for x, role in st:
            sid = station_ids[(x, role)]
            if sid == corr[x]:
                continue
            if role == 'main':
                edge(sid, corr[x], 'walk', via=[[1644, 650]])
            elif role in ('left', 'right'):
                # cross the corridor wall only at the visible door tick (y=651)
                edge(sid, corr[x], 'walk', via=[[x, 651]])
            elif role in ('liftL', 'liftR'):
                edge(sid, corr[x], 'walk')
        # rooms
        for i, (label, cx, cy, dx, side) in enumerate(ROOMS.get(sh, [])):
            rid = f'p:{sh}:{label}'
            n = {'id': rid, 'sheet': sh, 'point': [cx, cy], 'kind': 'room', 'label': label,
                 'center': [cx, cy], 'building': 19, 'aliases': [f'ауд. {label}']}
            if dx is not None:
                y = yU if side == 'U' else yL
                jid = f'j:{sh}:d{i}'
                add({'id': jid, 'sheet': sh, 'point': [dx, axis], 'kind': 'junction'})
                n['point'] = [dx, y]
                n['access'] = 'door'
                add(n)
                edge(rid, jid, 'walk')
                # attach the door junction to the corridor chain (split nearest segment)
                _attach(edges, corr, jid, dx)
            else:
                n['access'] = 'plan'
                add(n)

    # ---- sheet 87 (tech floor): only readable room 1301, access plan (no proven route)
    for label, cx, cy, dx, side in ROOMS.get(87, []):
        add({'id': f'p:87:{label}', 'sheet': 87, 'point': [cx, cy], 'kind': 'room', 'label': label,
             'center': [cx, cy], 'building': 19, 'aliases': [f'ауд. {label}'], 'access': 'plan'})

    # ---- floor 75 exit and honest guide to b:19 (no geometry of street segment)
    add({'id': 'e:75:main', 'sheet': 75, 'point': [1620, 1420], 'kind': 'entrance',
         'label': 'Выход из высотки на 1 этаже (южный портик, тамбур 23)'})
    add({'id': 'j:75:south', 'sheet': 75, 'point': [1640, 1000], 'kind': 'junction'})
    # attach south junction between corridor and hall (open area of 1st floor)
    corr75 = [f'j:75:x{x}' for x in sorted([1157, 1644, 2133])]
    # corridor chain for 75 is 1157 - 1644 - 2133; we add a branch from x=1644 south
    edge('j:75:x1644', 'j:75:south', 'walk')
    edge('j:75:south', 'e:75:main', 'walk', via=[[1640, 1200], [1628, 1360]])
    edge('e:75:main', 'b:19', kind='gap',
         text='Неразмеченный участок: выход из высотки на 1 этаже и подход к проходной №1 ГУК (2-я Бауманская). '
              'Уличный участок, двор и подъём со стороны 2-й Бауманской в этой сети не размечены — пробел; '
              'для прохода нужен пропуск. Маршрут не проверен целиком.',
         back='Неразмеченный участок: вход в ГУК через проходную №1 (2-я Бауманская), двор и подъём к высотке. '
              'Геометрия подхода в этой сети не размечена — пробел; для прохода нужен пропуск. Маршрут не проверен целиком.')

    # ---- Дом физики: единственный POI Клубного корпуса (building 17, лист 67 = 2 этаж).
    # P0-исправление: ошибочная точка в центре высотки (лист 76) удалена.
    add({'id': 'poi:67:dom-fiziki', 'sheet': 67, 'point': [2145, 680], 'center': [2145, 680],
         'kind': 'poi', 'label': 'Дом физики', 'building': 17, 'access': 'plan',
         'aliases': ['Клубный корпус', 'Дом физики ГУК', 'ФН-4', 'маятник Фуко'],
         'note': 'Клубный корпус · стр. 2. Ориентир на втором этаже между помещениями 249.3–249.6. '
                 'Точное положение маятника на плане не подписано'})

    doc = {'nodes': nodes, 'edges': edges}
    with open(OUT, 'w', encoding='utf-8') as f:
        json.dump(doc, f, ensure_ascii=False, indent=1)
        f.write('\n')
    print('wrote', OUT, 'nodes', len(nodes), 'edges', len(edges))


def _attach(edges, corr, jid, dx):
    """Split corridor segment containing dx and insert jid (junction order preserved)."""
    xs = sorted(corr)
    left = max([x for x in xs if x <= dx], default=None)
    right = min([x for x in xs if x >= dx], default=None)
    if left is None:
        edges.append({'a': jid, 'b': corr[right], 'kind': 'walk'})
        return
    if right is None:
        edges.append({'a': corr[left], 'b': jid, 'kind': 'walk'})
        return
    if left == right:
        edges.append({'a': corr[left], 'b': jid, 'kind': 'walk'})
        return
    # remove edge between corr[left] and corr[right] if present, then rewire
    a, b = corr[left], corr[right]
    for e in list(edges):
        if {e.get('a'), e.get('b')} == {a, b} and e.get('kind') == 'walk':
            edges.remove(e)
            break
    edges.append({'a': a, 'b': jid, 'kind': 'walk'})
    edges.append({'a': jid, 'b': b, 'kind': 'walk'})


if __name__ == '__main__':
    build_source()
