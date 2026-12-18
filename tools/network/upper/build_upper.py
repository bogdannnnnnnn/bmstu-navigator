#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Слой `upper` для public/network/upper.json (путь от корня repo navigator/).

Контракт: .studio/nav-ref/p2/contract.md (п.6) и корректурный лист 120 от 19.12.2026.

Что кладём в слой:
  * лист 120 (3 этаж южного крыла, building 22) — ТОЛЬКО 43 именованные комнаты
    (`kind:"room"`, `access:"door"`, `floor:3`):
      - `center` — центр полигона комнаты строго из public/interiors/120.json
        (связь по `name`, запасная связь по прежнему техническому `nodeId="u:120:N"`);
      - `point` — центр реального открытого проёма: точное среднее концов отрезка
        из `doors` public/interiors/120.json (для Столовой — открытый вход [423,2928]);
      - ID по контракту: 8 прежних `l:22:<номер>` из расписания ЛКС, `poi:120:339ю`
        (теперь настоящая комната 339ю), `p:120:cafe` (Столовая), `p:120:wc` (Ж)
        и `p:120:<имя>` для остальных.
      - Прежние серые маркеры `u:120:1..61` и POI-ориентир у лестницы I удалены:
        неназванное в поиск не попадает.
      - Узлы 339ю и 330юа сохраняют ссылку на публичную схему/ЛКС в `source`/алиасах;
        «330юа» — подпись плана, «330аю» — вариант написания из ЛКС (та же комната).
    Инвентарные номера и площади листа 120 в label/aliases не попадают.
  * лист 123 (6 этаж южного крыла, building 22): читаемые подписи 6xxю, `access:"plan"`,
    без рёбер; «2-й свет» — не помещения и не включается.
  * листы 108 (антресоль 1 этажа, building 21), 124 (1-я антресоль, building 22),
    125 (2-я антресоль, building 22): отдельные маркеры читаемых обозначений (`access:"plan"`).
  * листы 105, 107, 110, 117, 87 — только аудит, узлов нет.

Рёбер (edges), patches и removeEdges в слое нет: слой только задаёт комнаты/точки,
все рёбра сети листа 120 строит слой links.

Запуск:
  python3 navigator/tools/network/upper/build_upper.py
Сборка идёт строго по реальному public/interiors/120.json: в нём должны быть все 43 комнаты
с финальными `name` (и пороги в `doors`); иначе скрипт завершается ошибкой и ничего не пишет.
"""
import json
import os
import re
import sys
from decimal import Decimal

HERE = os.path.dirname(os.path.abspath(__file__))
NAV = os.path.dirname(os.path.dirname(os.path.dirname(HERE)))  # корень repo navigator/
OUT = os.path.join(NAV, 'public', 'network', 'upper.json')
INTERIORS_120 = os.path.join(NAV, 'public', 'interiors', '120.json')

SCHEME_GLAV = ('public-scheme:64b94b0caf42c (Главное здание; 3 этаж — оранжевый; '
               'указатель «Студенческий совет 339ю» у дуги/лестницы южного крыла)')
SCHEME_ADM = ('public-scheme:64999195a920c (Карта МГТУ, вкладка «3 этаж»: 345 ЦОД, 323, 341г МТ8, '
              'МЗДК, «2-ой отдел»; номера 4xxю/4xx на дугах относятся к 4 этажу)')

# ============================ ЛИСТ 120 · 3 этаж южного крыла ============================
S = 120
B = 22
FLOOR_120 = 3
SOURCE_120 = 'План южного крыла, 3 этаж'
SOURCE_120_ROOM = 'sheet:120 (план южного крыла, 3 этаж; учебные обозначения по корректурному листу 19.12.2026)'
SOURCE_120_339 = SCHEME_GLAV + '; ' + SOURCE_120_ROOM
OPEN_POINT_CAFE = [423, 2928]  # открытый вход Столовой (на месте демонтированного короткого скоса у Б)
DOOR_MATCH_TOL = 12.0          # px: насколько центр двери может отстоять от округлённого порога листа

# Восемь прежних floorOnly-ID из расписания ЛКС (building 22), теперь это настоящие комнаты.
SCHEDULE_ROOM_IDS = {
    '300аю': 'l:22:300аю',
    '306ю': 'l:22:306ю',
    '309ю': 'l:22:309ю',
    '329ю': 'l:22:329ю',
    '330юа': 'l:22:330аю',   # подпись плана 330юа; в ЛКС пара называется 330аю (24 встречи)
    '331ю': 'l:22:331ю',
    '333ю': 'l:22:333ю',
    '335ю': 'l:22:335ю',
}


def P120(a, t):
    """Базис западного торца А: P(a,t) = (370 + 0.052·(t−720) + a, t − 0.052·a)."""
    return (round(370 + 0.052 * (t - 720) + a, 3), round(t - 0.052 * a, 3))


# 43 назначения листа 120 (41 номер + 2 обозначения) — ровно как в корректурном листе 120.md.
# old   — прежний технический ключ u:120:old (связь с полигоном/дверьми в interiors/120.json);
# name  — подпись комнаты (она же name в interiors/120.json и label узла upper);
# probe — округлённый центр порога из корректурного листа (для выбора двери в doors);
# open_point — точка открытого входа, если порог не является дверью (Столовая).
# id    — ID узла: 8 бывших l:22:, poi:120:339ю, p:120:cafe, p:120:wc, иначе p:120:<имя>.
ROOM_120_SPECS = [
    {'old': 3,  'name': '300аю',   'probe': (370, 720)},
    {'old': 6,  'name': '300ю',    'probe': (305, 777)},
    {'old': 8,  'name': '302ю',    'probe': (315, 982)},
    {'old': 9,  'name': '304ю',    'probe': (324, 1141)},
    {'old': 10, 'name': '306ю',    'probe': (342, 1493)},
    {'old': 11, 'name': '308ю',    'probe': (357, 1781)},
    {'old': 12, 'name': '310ю',    'probe': (365, 1934)},
    {'old': 13, 'name': '312ю',    'probe': (279, 2257),
     'note': 'Вход из коридора через тамбур и внутренний порог; порог комнаты — центр дверного проёма.'},
    {'old': 15, 'name': '316ю',    'probe': P120(-68, 2424),
     'note': 'Новый проём 46 по t=2424 на стене коридора; внутренняя дверь между 312 и 316 сохранена.'},
    {'old': 16, 'name': 'Столовая', 'probe': (423, 2928), 'open_point': OPEN_POINT_CAFE,
     'id': 'p:120:cafe', 'aliases': ['столовая южного крыла'],
     'note': 'Столовая южного крыла: открытый вход [423,2928] на месте демонтированного короткого скоса у Б; выбираемая цель, не транзит.'},
    {'old': 19, 'name': '301ю',    'probe': (451, 973)},
    {'old': 20, 'name': '303ю',    'probe': (460, 1131)},
    {'old': 21, 'name': '303аю',   'probe': (465, 1240)},
    {'old': 23, 'name': '305ю',    'probe': (484, 1609)},
    {'old': 24, 'name': '307ю',    'probe': (501, 1923)},
    {'old': 26, 'name': '309ю',    'probe': (518, 2250)},
    {'old': 27, 'name': '311ю',    'probe': (534, 2556)},
    {'old': 62, 'name': 'Ж',       'probe': (925, 2972), 'id': 'p:120:wc',
     'aliases': ['женский туалет', 'санузел Ж'],
     'note': 'Женский санузел (Ж) в узкой подсобке над дверью x=925; выбираемая цель.'},
    {'old': 63, 'name': '313юа',   'probe': (990, 2972),
     'aliases': ['313аю', 'ауд. 313аю'],
     'note': 'Небольшое помещение 313юа над дверью x=990; «313аю» — поисковый вариант написания.'},
    {'old': 29, 'name': '313ю',    'probe': (1108, 2972)},
    {'old': 30, 'name': '315ю',    'probe': (1258, 2972)},
    {'old': 31, 'name': '317ю',    'probe': (1406, 2972)},
    {'old': 32, 'name': '319ю',    'probe': (1553, 2972)},
    {'old': 33, 'name': '321ю',    'probe': (1699, 2972)},
    {'old': 34, 'name': '323ю',    'probe': (1845, 2972)},
    {'old': 35, 'name': '318ю',    'probe': (961, 3110)},
    {'old': 38, 'name': '320ю',    'probe': (1406, 3110)},
    {'old': 40, 'name': '320.1ю',  'probe': (1481, 3180),
     'note': 'Доступ только через 320ю: общий порог [1406,3110], затем [1406,3180] и боковая дверь [1481,3180].'},
    {'old': 41, 'name': '328ю',    'probe': (1699, 3110)},
    {'old': 42, 'name': '330ю',    'probe': (1845, 3110)},
    {'old': 43, 'name': '330юа',   'probe': (2304, 3110),
     'aliases': ['330аю', '330 аю', 'ауд. 330аю'],
     'note': 'На плане 330юа; в ЛКС та же комната записана как 330аю (корпус 22) — вариант написания, не второе помещение.'},
    {'old': 46, 'name': '336ю',    'probe': (2378, 2808),
     'note': 'Новый проём на x=2378 (y=2808) шириной 52.'},
    {'old': 48, 'name': '325ю',    'probe': (2265.5, 2660),
     'note': 'Проём на наклонной оси делителя при y=2660 (старый y=2600 заполнен).'},
    {'old': 49, 'name': '325юв',   'probe': (2327.5, 2586),
     'aliases': ['325вю', 'ауд. 325вю'],
     'note': 'Отсек 325юв над новой косой перегородкой: дверь в середине стены; «325вю» — поисковый вариант написания.'},
    {'old': 50, 'name': '327ю',    'probe': (2410, 2455)},
    {'old': 51, 'name': '329ю',    'probe': (2470, 2275)},
    {'old': 52, 'name': '331ю',    'probe': (2566, 2098)},
    {'old': 53, 'name': '333ю',    'probe': (2678, 1957)},
    {'old': 54, 'name': '335ю',    'probe': (2809, 1839)},
    {'old': 55, 'name': '337ю',    'probe': (2970, 1735)},
    {'old': 56, 'name': '339ю',    'probe': (3153, 1660), 'id': 'poi:120:339ю',
     'aliases': ['Студенческий совет'],
     'note': 'Комната 339ю (Студенческий совет) у дуги и лестницы I; прежний id ориентира стал настоящей комнатой.',
     'source': SOURCE_120_339},
    {'old': 58, 'name': '339аю',   'probe': (3764, 1720),
     'aliases': ['339юа', 'ауд. 339юа'],
     'note': 'Небольшое помещение 339аю у холла I; «339юа» — поисковый вариант написания.'},
    {'old': 59, 'name': '345',     'probe': (3660, 1271),
     'aliases': ['читальный зал', '345 ГУК', 'ГУК 345', '345ю'],
     'note': 'Читальный зал над холлом I; подпись строго «345» (не путать с 345э — корпус 12).'},
]
assert len(ROOM_120_SPECS) == 43
assert len({s['old'] for s in ROOM_120_SPECS}) == 43
assert len({s['name'] for s in ROOM_120_SPECS}) == 43


def room_120_id(spec):
    if 'id' in spec:
        return spec['id']
    return SCHEDULE_ROOM_IDS.get(spec['name'], f'p:120:{spec["name"]}')


def _expected_ids():
    return {room_120_id(s) for s in ROOM_120_SPECS}


def _is_num(v):
    return isinstance(v, (int, float)) and not isinstance(v, bool)


def _dec_mid(a, b):
    """Точное среднее двух чисел (через Decimal, чтобы не тащить двоичный шум в JSON)."""
    return float((Decimal(str(a)) + Decimal(str(b))) / Decimal(2))


def door_midpoint(seg):
    return [_dec_mid(seg[0], seg[2]), _dec_mid(seg[1], seg[3])]


def _valid_polygon(poly):
    return (isinstance(poly, list) and len(poly) >= 3 and
            all(isinstance(p, list) and len(p) == 2 and all(_is_num(v) for v in p) for p in poly))


def load_interiors_120(path=INTERIORS_120):
    """Геометрия листа 120 из public/interiors/120.json: комнаты (name/nodeId/center/polygon) и двери.

    Возвращает {'rooms': [...], 'doors': [[x1,y1,x2,y2], ...], 'path': path}.
    Отсутствие файла/списка комнат или дверей — явная ошибка (точки не выдумываются).
    """
    if not os.path.exists(path):
        raise FileNotFoundError(
            'build_upper: нет %s — геометрия комнат и порогов листа 120 недоступна (БТИ/interiors/120.json); '
            'узлы upper без неё не строятся' % os.path.relpath(path, NAV))
    with open(path, encoding='utf-8') as f:
        doc = json.load(f)
    if not isinstance(doc, dict):
        raise ValueError(f'{path}: ожидался объект interiors/120.json')
    raw_rooms = doc.get('rooms')
    if not isinstance(raw_rooms, list):
        raise ValueError(f'{path}: нет списка rooms (геометрия комнат недоступна)')
    rooms = []
    for i, room in enumerate(raw_rooms):
        if not isinstance(room, dict):
            raise ValueError(f'{path}: rooms[{i}] не объект')
        nid = room.get('nodeId')
        if nid is not None and not isinstance(nid, str):
            raise ValueError(f'{path}: rooms[{i}].nodeId некорректен: {nid!r}')
        name = room.get('name')
        if name is None:
            name = ''
        if not isinstance(name, str):
            raise ValueError(f'{path}: rooms[{i}].name некорректен: {name!r}')
        center = room.get('center')
        polygon = room.get('polygon')
        if not (isinstance(center, list) and len(center) == 2 and all(_is_num(v) for v in center)):
            raise ValueError(f'{path}: rooms[{i}] ({nid or name or "?"}): некорректный center {center!r}')
        if not _valid_polygon(polygon):
            raise ValueError(f'{path}: rooms[{i}] ({nid or name or "?"}): некорректный polygon')
        rooms.append({'nodeId': nid, 'name': name.strip(), 'center': [center[0], center[1]],
                      'polygon': [[p[0], p[1]] for p in polygon]})
    raw_doors = doc.get('doors')
    if not isinstance(raw_doors, list):
        raise ValueError(f'{path}: нет списка doors (пороги недоступны)')
    doors = []
    for i, seg in enumerate(raw_doors):
        if not (isinstance(seg, list) and len(seg) == 4 and all(_is_num(v) for v in seg)):
            raise ValueError(f'{path}: doors[{i}] некорректен: {seg!r}')
        doors.append([seg[0], seg[1], seg[2], seg[3]])
    return {'rooms': rooms, 'doors': doors, 'path': path}


def resolve_room_120(rooms, spec):
    """Комната листа 120 для назначения: по name (основная связь), иначе по старому nodeId u:120:N."""
    by_name = [r for r in rooms if r['name'] == spec['name']]
    if len(by_name) > 1:
        raise ValueError(f'interiors/120.json: name «{spec["name"]}» встречается {len(by_name)} раз')
    if len(by_name) == 1:
        return by_name[0]
    old_nid = f'u:120:{spec["old"]}'
    by_old = [r for r in rooms if r['nodeId'] == old_nid]
    if len(by_old) > 1:
        raise ValueError(f'interiors/120.json: повтор nodeId {old_nid}')
    if len(by_old) == 1:
        return by_old[0]
    raise ValueError(
        f'interiors/120.json: нет комнаты для «{spec["name"]}» (name или {old_nid}) — '
        'обновлённая геометрия листа 120 ещё не готова')


def _dist(p, q):
    return ((p[0] - q[0]) ** 2 + (p[1] - q[1]) ** 2) ** 0.5


def match_door_120(doors, probe, tol=DOOR_MATCH_TOL):
    """Ближайшая дверь к округлённому порогу листа; возвращает (index, midpoint, distance)."""
    best = None
    for i, seg in enumerate(doors):
        mid = door_midpoint(seg)
        d = _dist(mid, probe)
        if best is None or d < best[2]:
            best = (i, mid, d)
    if best is None:
        return None
    if best[2] > tol:
        raise ValueError(
            'interiors/120.json: нет двери в пределах %.1f px от порога %s (ближайшая дверь %s, %.2f px)' %
            (tol, list(probe), best[1], best[2]))
    return best


def _on_segment(p, a, b, eps=1e-9):
    cross = (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0])
    span = abs(b[0] - a[0]) + abs(b[1] - a[1])
    if abs(cross) > eps * max(1.0, span):
        return False
    return (min(a[0], b[0]) - eps <= p[0] <= max(a[0], b[0]) + eps and
            min(a[1], b[1]) - eps <= p[1] <= max(a[1], b[1]) + eps)


def point_in_polygon(pt, polygon):
    """Точка внутри простого полигона (граница включительно), правило чёт-нечет."""
    x, y = float(pt[0]), float(pt[1])
    inside = False
    n = len(polygon)
    for i in range(n):
        a, b = polygon[i], polygon[(i + 1) % n]
        if _on_segment((x, y), (float(a[0]), float(a[1])), (float(b[0]), float(b[1]))):
            return True
        x1, y1 = float(a[0]), float(a[1])
        x2, y2 = float(b[0]), float(b[1])
        if (y1 > y) != (y2 > y):
            xi = x1 + (y - y1) * (x2 - x1) / (y2 - y1)
            if x < xi:
                inside = not inside
    return inside


def room_120_nodes(interiors, used_doors=None, used_centers=None):
    """43 именованные комнаты листа 120: point — порог из doors, center — центр полигона."""
    rooms = interiors['rooms']
    doors = interiors['doors']
    if used_doors is None:
        used_doors = {}
    if used_centers is None:
        used_centers = {}
    out = []
    for spec in ROOM_120_SPECS:
        name = spec['name']
        room = resolve_room_120(rooms, spec)
        center = list(room['center'])
        if not point_in_polygon(center, room['polygon']):
            raise ValueError(f'interiors/120.json: center комнаты «{name}» вне её polygon')
        ckey = (center[0], center[1])
        if ckey in used_centers:
            raise ValueError(f'дубль center {center} у комнат «{used_centers[ckey]}» и «{name}»')
        used_centers[ckey] = name
        if 'open_point' in spec:
            point = list(spec['open_point'])
            door_idx = None
        else:
            try:
                door_idx, point, _ = match_door_120(doors, spec['probe'])
            except ValueError as exc:
                raise ValueError(f'комната «{name}» (старый u:120:{spec["old"]}): {exc}') from exc
            if door_idx in used_doors:
                raise ValueError(
                    f'дверь #{door_idx} ({point}) выбрана для «{used_doors[door_idx]}» и «{name}» — '
                    'пороги должны быть разными')
            used_doors[door_idx] = name
        nid = room_120_id(spec)
        aliases = []
        seen = set()

        def _add_alias(a):
            k = a.strip().lower()
            if a and k not in seen:
                seen.add(k)
                aliases.append(a)

        if spec.get('aliases'):
            for a in spec['aliases']:
                _add_alias(a)
        if name not in ('Столовая', 'Ж'):
            _add_alias(f'ауд. {name}')
        for extra in spec.get('alias_extra', []):
            _add_alias(extra)
        node = {
            'id': nid,
            'sheet': 120,
            'point': point,
            'center': center,
            'kind': 'room',
            'label': name,
            'aliases': aliases,
            'building': B,
            'floor': FLOOR_120,
            'access': 'door',
            'source': spec.get('source', SOURCE_120_ROOM),
            'confidence': 'high',
        }
        if spec.get('note'):
            node['note'] = spec['note']
        out.append(node)
    return out


# ============================ остальные листы слоя upper ============================
OTHER_NODES = []

# ЛИСТ 123 · 6 этаж южного крыла
S = 123
ROOMS_123 = [
    ('600а.1ю', (330, 270)), ('600а.2ю', (574, 145)), ('600аю', (860, 250)),
    ('600ю', (548, 520)), ('600.1ю', (313, 635)), ('600.2ю', (556, 724)),
    ('600.3ю', (826, 670)),
    ('603ю', (713, 2539)), ('604ю', (461, 2687)), ('605ю', (948, 2535)),
    ('606ю', (826, 2817)), ('607ю', (1218, 2814)),
    ('610ю', (1545, 2841)), ('611ю', (1773, 2841)), ('612ю', (1982, 2850)),
    ('613ю', (2155, 2841)), ('614ю', (2418, 2859)),
    ('615ю', (1082, 3128)), ('616ю', (2418, 3132)),
    ('617ю', (435, 3048)), ('618ю', (1973, 3277)), ('618.1ю', (426, 3283)),
    ('619ю', (3073, 2945)), ('620ю', (3145, 2786)), ('621ю', (3345, 2786)),
    ('622ю', (3518, 2923)), ('623ю', (3336, 3064)),
]
for num, pt in ROOMS_123:
    OTHER_NODES.append({
        'id': f'p:123:{num}', 'sheet': S, 'point': list(pt), 'center': list(pt),
        'kind': 'room', 'label': num, 'aliases': [f'ауд. {num}'],
        'building': 22, 'access': 'plan', 'floor': 6,
        'source': 'sheet:123 (план 6 этажа южного крыла, подпись читается)',
        'confidence': 'high',
        'note': 'Отдельный маркер по листу 123; дверь и маршрут не размечены.',
    })

# ЛИСТ 108 · антресоль 1 этажа (север)
S = 108
MARKERS_108 = [
    ('178.а3', (3905, 650)), ('188.а2', (3886, 731)), ('188.а5', (3362, 810)),
    ('188.а4', (3350, 940)), ('188.а3', (3350, 1179)), ('188.а1', (3802, 1179)),
    ('185.а6', (3802, 1564)), ('185.а5', (3362, 1731)), ('185.а4', (3779, 1731)),
    ('185.а3', (3362, 1833)), ('185.а2', (3814, 1838)), ('185.а1', (3362, 1905)),
    ('186.а1', (3790, 2112)), ('187.а2', (3790, 2421)), ('187.а6', (3457, 2540)),
    ('187а1', (3648, 2505)), ('187.а5', (3457, 2619)), ('187.а3', (3802, 2595)),
    ('187.а4', (3481, 2738)), ('184.а1', (3210, 2398)), ('117.А', (3210, 2595)),
]
for num, pt in MARKERS_108:
    OTHER_NODES.append({
        'id': f'p:108:{num}', 'sheet': S, 'point': list(pt), 'center': list(pt),
        'kind': 'room', 'label': num, 'aliases': [f'ауд. {num}'],
        'building': 21, 'access': 'plan', 'floor': '1 антресоль',
        'source': 'sheet:108 (план «1 этаж Антресоль», северное крыло; подпись читается)',
        'confidence': 'medium',
        'note': 'Отдельный маркер антресоли; не полный разбор листа, маршрут не строится.',
    })

# ЛИСТ 124 · 1-я антресоль (юг)
S = 124
MARKERS_124 = [
    ('101.а1ю', (250, 236)), ('101.а2ю', (264, 500)), ('101.а3ю', (240, 720)),
    ('101.а4ю', (236, 877)), ('101.а5ю', (230, 1300)),
    ('102.а1ю', (470, 2730)), ('103.а1ю', (1230, 2765)), ('103.а2ю', (1700, 2765)),
    ('105.а5ю', (2795, 2364)),
]
for num, pt in MARKERS_124:
    OTHER_NODES.append({
        'id': f'p:124:{num}', 'sheet': S, 'point': list(pt), 'center': list(pt),
        'kind': 'room', 'label': num, 'aliases': [f'ауд. {num}'],
        'building': 22, 'access': 'plan', 'floor': '1 антресоль',
        'source': 'sheet:124 (план «1 антр», южное крыло; подпись читается)',
        'confidence': 'medium',
        'note': 'Отдельный маркер антресоли; не полный разбор листа, маршрут не строится.',
    })

# ЛИСТ 125 · 2-я антресоль (юг)
S = 125
MARKERS_125 = [('232ю', (2527, 2700)), ('235ю', (2323, 2367))]
for num, pt in MARKERS_125:
    OTHER_NODES.append({
        'id': f'p:125:{num}', 'sheet': S, 'point': list(pt), 'center': list(pt),
        'kind': 'room', 'label': num, 'aliases': [f'ауд. {num}'],
        'building': 22, 'access': 'plan', 'floor': '2 антресоль',
        'source': 'sheet:125 (план «2 антр», южное крыло; подпись читается)',
        'confidence': 'medium',
        'note': 'Отдельный маркер антресоли; не полный разбор листа, маршрут не строится.',
    })
# мелкий кластер 125 (230/231/233…) не читается полностью -> один серый маркер
OTHER_NODES.append({
    'id': 'u:125:1', 'sheet': 125, 'point': [2290, 2620], 'center': [2290, 2620],
    'kind': 'poi', 'label': 'Номер не подтверждён', 'uncertain': True,
    'access': 'plan', 'building': 22, 'floor': '2 антресоль',
    'source': 'sheet:125 (подписи мелкого кластера у дуги не читаются полностью)',
    'confidence': 'low',
    'note': 'Мелкий кластер 230/231/233… у дуги: обозначения не подтверждены.',
})

META = {
    'layer': 'upper',
    'contract': 'contract.md (п.6) + корректурный лист 120 от 19.12.2026',
    'sources': [
        SCHEME_GLAV, SCHEME_ADM,
        'public/interiors/120.json (план южного крыла, 3 этаж: 43 комнаты — center/polygon, пороги — doors)',
        SOURCE_120 + ' (лист 120: 43 именованные комнаты; 8 id из расписания ЛКС, 339ю — комната, Столовая и Ж — выбираемые цели)',
        'sheet:123 (6 этаж южного крыла)',
        'sheet:108 (1 этаж Антресоль, северное крыло)',
        'sheet:124 (1 антр, южное крыло)',
        'sheet:125 (2 антр, южное крыло)',
    ],
    'excluded_sheets_audit_only': [105, 107, 110, 117, 87],
    'rules': [
        'Лист 120: только 43 именованные комнаты kind:room, access:door (включая выбираемые цели Столовая и Ж); старые серые u:120:* и POI-ориентир удалены.',
        'center комнаты — центр её полигона из public/interiors/120.json (связь по name или старому nodeId u:120:N), не дверной проём.',
        'point — центр реального открытого проёма: точное среднее концов отрезка из doors public/interiors/120.json; у Столовой — открытый вход [423,2928].',
        'Инвентарные номера и площади листа 120 не являются учебными номерами и не попадают в label/aliases.',
        'ID: 8 бывших floorOnly l:22:* из расписания ЛКС, poi:120:339ю (комната 339ю), p:120:cafe (Столовая), p:120:wc (Ж), остальные p:120:<имя>.',
        '330юа — подпись плана; «330аю» — вариант написания из ЛКС для той же комнаты l:22:330аю. Самостоятельной комнаты 330аю нет.',
        'Слой не содержит рёбер (edges=[]): все рёбра листа 120 строит links; у остальных листов только маркеры access:plan.',
    ],
}


def missing_named_rooms_120(interiors):
    """Имена из контракта, которых нет среди rooms (финальные 43 names ещё не готовы)."""
    names = {r['name'] for r in interiors['rooms'] if r['name']}
    return [s['name'] for s in ROOM_120_SPECS if s['name'] not in names]


def build(interiors_path=INTERIORS_120, interiors=None):
    if interiors is None:
        interiors = load_interiors_120(interiors_path)
    nodes = room_120_nodes(interiors) + OTHER_NODES
    return {
        'nodes': nodes,
        'edges': [],
        'patches': [],
        'removeEdges': [],
        'meta': META,
    }


def validate(doc, interiors=None):
    if interiors is None:
        interiors = load_interiors_120()
    if isinstance(interiors, str):
        interiors = load_interiors_120(interiors)
    ids = [n['id'] for n in doc['nodes']]
    assert len(ids) == len(set(ids)), 'duplicate ids'
    assert doc['edges'] == [] and doc['patches'] == [] and doc['removeEdges'] == []
    sheets = {n['sheet'] for n in doc['nodes']}
    assert sheets <= {120, 123, 108, 124, 125}, sheets
    assert not (sheets & {105, 107, 110, 117, 87})
    for n in doc['nodes']:
        assert ' ' not in n['id']
        assert n['kind'] in ('room', 'poi')
        assert n.get('source') and n.get('confidence') in ('low', 'medium', 'high')
        assert isinstance(n.get('building'), int)
        assert len(n['point']) == 2 and len(n['center']) == 2
        if n['sheet'] != 120:
            assert n.get('access') == 'plan', n['id']
            assert n['point'] == n['center'], 'plan points must be point==center'
            if n.get('uncertain'):
                assert n['kind'] == 'poi'
                assert n['label'] == 'Номер не подтверждён'
                assert not n.get('aliases'), 'uncertain must not carry aliases/numbers'
            else:
                assert n['label'] and 'Номер не подтверждён' != n['label']
                assert n.get('aliases'), n['id']
    # ---------------- лист 120: 43 именованные комнаты ----------------
    r120 = [n for n in doc['nodes'] if n['sheet'] == 120]
    assert len(r120) == 43, len(r120)
    assert {n['id'] for n in r120} == _expected_ids(), 'id комнат 120 не совпадают с контрактом'
    assert not any(n.get('uncertain') for n in r120), 'серые u:120:* удалены'
    assert not any(re.fullmatch(r'u:120:\d+', n['id']) for n in doc['nodes']), 'старые u:120:* удалены'
    assert len({n['label'] for n in r120}) == 43, 'подписи комнат 120 уникальны'
    assert len({(n['center'][0], n['center'][1]) for n in r120}) == 43, 'center комнат 120 не дублируются'
    assert len({(n['point'][0], n['point'][1]) for n in r120}) == 43, 'пороги комнат 120 не дублируются'
    spec_by_id = {room_120_id(s): s for s in ROOM_120_SPECS}
    used_doors = {}
    for n in r120:
        spec = spec_by_id[n['id']]
        name = spec['name']
        assert n['kind'] == 'room', n['id']
        assert n.get('access') == 'door', n['id']
        assert n['label'] == name, (n['id'], n['label'])
        assert n['building'] == 22 and n['floor'] == 3, n['id']
        room = resolve_room_120(interiors['rooms'], spec)
        assert n['center'] == room['center'], f'{n["id"]}: center != полигон interiors/120.json'
        assert point_in_polygon(n['center'], room['polygon']), f'{n["id"]}: center вне polygon'
        assert n['point'] != n['center'], f'{n["id"]}: point не должен быть центром комнаты'
        if 'open_point' in spec:
            assert n['point'] == spec['open_point'] == OPEN_POINT_CAFE, n['id']
        else:
            idx, mid, _ = match_door_120(interiors['doors'], spec['probe'])
            assert n['point'] == mid, f'{n["id"]}: point != точное среднее концов двери {mid}'
            assert idx not in used_doors, f'{n["id"]}: та же дверь, что у {used_doors.get(idx)}'
            used_doors[idx] = n['id']
        aliases = n.get('aliases') or []
        for a in spec.get('aliases', []):
            assert a in aliases, f'{n["id"]}: нет обязательного алиаса «{a}»'
        if name not in ('Столовая', 'Ж'):
            assert f'ауд. {name}' in aliases, f'{n["id"]}: нет алиаса ауд.'
        # человекочитаемые поля: без приватных путей/артефактов
        for text in [n.get('note', ''), n.get('source', ''), n.get('label', ''), ' '.join(aliases)]:
            assert '.studio' not in text and 'overlay' not in text.lower(), n['id']
    by_id = {n['id']: n for n in r120}
    # контрольные id/алиасы из контракта
    assert by_id['poi:120:339ю']['label'] == '339ю'
    assert 'Студенческий совет' in by_id['poi:120:339ю']['aliases']
    assert by_id['l:22:330аю']['label'] == '330юа'
    assert '330аю' in by_id['l:22:330аю']['aliases']
    assert by_id['p:120:330ю']['label'] == '330ю'
    assert by_id['p:120:345']['label'] == '345'
    for a in ('читальный зал', '345 ГУК', '345ю'):
        assert a in by_id['p:120:345']['aliases'], a
    for nid in SCHEDULE_ROOM_IDS.values():
        assert nid in by_id, nid
    assert 'l:22:300а.2ю' not in by_id, '300а.2ю — только этаж (letters), не комната upper'
    assert by_id['p:120:cafe']['label'] == 'Столовая' and by_id['p:120:cafe']['point'] == OPEN_POINT_CAFE
    assert by_id['p:120:wc']['label'] == 'Ж'
    for a in ('женский туалет', 'санузел Ж'):
        assert a in by_id['p:120:wc']['aliases'], a
    assert 'столовая южного крыла' in by_id['p:120:cafe']['aliases']
    for nid, a in [('p:120:313юа', '313аю'), ('p:120:325юв', '325вю'), ('p:120:339аю', '339юа')]:
        assert a in by_id[nid]['aliases'], (nid, a)
    # остальные листы не изменились по составу
    labels123 = [n['label'] for n in doc['nodes'] if n['sheet'] == 123]
    assert len(labels123) == 27 and all(l.startswith('6') and l.endswith('ю') for l in labels123)
    assert not any('свет' in l.lower() for l in labels123)
    assert len([n for n in doc['nodes'] if n['sheet'] == 108]) == 21
    assert len([n for n in doc['nodes'] if n['sheet'] == 124]) == 9
    assert len([n for n in doc['nodes'] if n['sheet'] == 125]) == 3
    # инвентарные номера не стали подписями
    for n in r120:
        assert not re.fullmatch(r'\d{1,2}(\.\d+)?', n['label']), n['id']
        assert 'свет' not in n['label'].lower()


def main(argv=None):
    argv = list(sys.argv[1:] if argv is None else argv)
    path = argv[0] if argv else INTERIORS_120
    interiors = load_interiors_120(path)
    missing = missing_named_rooms_120(interiors)
    if missing:
        raise ValueError(
            'interiors/120.json: нет финальных 43 names — отсутствуют %s; сборка upper не запускалась'
            % ', '.join(missing))
    doc = build(path, interiors=interiors)
    validate(doc, interiors)
    with open(OUT, 'w', encoding='utf-8') as f:
        json.dump(doc, f, ensure_ascii=False, indent=1)
        f.write('\n')
    print('wrote', OUT, len(doc['nodes']), 'nodes; лист 120: 43 комнаты (по реальному interiors/120.json)')
    return doc


if __name__ == '__main__':
    main()
