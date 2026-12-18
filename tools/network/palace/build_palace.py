#!/usr/bin/env python3
"""Layer `palace`: Слободской дворец (листы 62/64/111) и Клубный корпус (лист 67).

Собирает navigator/public/network/palace.json из ручных обмеров по исходным webp
(нативные пиксели webp, x вправо, y вниз; листы 62/64/111 в атласе лежат в
естественной читаемой ориентации).

Привязки контракта (.studio/nav-ref/p2/contract.md) даны в «rot»-сетке neck*.jpg,
которая получается поворотом исходного webp на 180°:
    raw = [4096 - x_rot, h - y_rot]
    h(62)=1636, h(64)=1644, h(111)=1629, h(67)=1347 (67 не поворачивается).
В этом файле все координаты уже в исходных webp-пикселях:
    e:62:right  rot (1724, 870) -> [2372, 766]
    e:62:left   rot (2418, 870) -> [1678, 766]
    s:62:E      rot (1690, 805) -> [2406, 839]
    s:62:V      rot (2447, 805) -> [1649, 839]
    j:64:toSouth rot x=1660, y=900..1485 -> x=2436, y=744..159
    j:64:toNorth rot x=2452, y=900..1480 -> x=1644, y=744..164

Решения:
  * подъёмы В и Е подтверждены на 62/64/111 и связывают 62<->64<->111;
    лестница И связывает 64<->111 в восточном торце (box x 3879..4009, y 733..803);
  * буква «Б» на листах не читается подтверждённо — не выдумываем;
  * 111, правое крыло: сквозного коридора над 314/323а/323/312 на плане НЕТ
    (y≈724..738 — наружная стена с окнами); коридор 3 этажа — вертикальный x≈2434
    (двери 316, 318, 319) и холл 79 у лестницы Е (двери 314 и через вестибюль 82 —
    западная дверь 323 x2750 y756). 323а — план без двери. 312 — справа, из холла
    у лестницы И: подъём 64->111 по И и словесный guide (РК3, правый вход x3695 y860);
  * 111, западное крыло: коридор x≈277 (y 765..1460) прослежен отдельным фрагментом
    (без связи с лестницами В/Е); пороги 326 (патч) и ЛКС-комнат 329, 330..338;
    добавлены комнаты 314, 329, 323а, 330..336, 338, 340, 340а, 340.1, 340.2
    (337 и 339 не выдумываем); 317б отдельной двери в коридор не имеет — plan;
  * 64<->67 — только текстовый guide по ФН-4 («После столовых поверните направо,
    в сторону Дома физики» / «Выйдите из Дома физики в коридор дворца, к столовым»),
    начинается в конце подтверждённой оси коридора (405, 772); без линии сквозь стены
    и без прохода через кухню 22в. Поперечный коридор 19 (261/262) — локальный фрагмент;
    опора на маятник Фуко — в подписи узла кольца у POI, а не в тексте перехода;
  * пороги 64: 241, 243, 245, 219, 225, 246, 255, 260 (патчи) и 261, 262
    (локальный фрагмент 19); центры комнат из other.json не меняются;
  * 62: только входы с площади и лестницы (общий коридор — второй этаж);
  * 111: лестница В — ветка к 341г; лестница Е — вертикальный коридор x≈2434
    (316, 318, 319) и холл 79 (314, 323 через вестибюль 82); лестница И — 312
    (guide по правому входу); западное крыло x≈277 — отдельный фрагмент с порогами;
  * 67: коридор от входа (2960, 680) до круглого зала и poi:67:dom-fiziki.

Запуск: .studio/atlas/venv/bin/python navigator/tools/network/palace/build_palace.py
"""
import json
import os

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, '..', '..', '..', '..'))
OUT = os.path.join(ROOT, 'navigator', 'public', 'network', 'palace.json')
OTHER = os.path.join(ROOT, 'navigator', 'public', 'network', 'other.json')
TOWER = os.path.join(ROOT, 'navigator', 'public', 'network', 'tower.json')

FLOOR = {62: '1', 64: '2', 111: '3', 67: '2'}
BUILDING = {62: 15, 64: 15, 111: 15, 67: 17}

nodes = []
edges = []
patches = []
remove_edges = []
_node_ids = set()


def pt(x, y):
    x = round(float(x), 1)
    y = round(float(y), 1)
    return [int(x) if x == int(x) else x, int(y) if y == int(y) else y]


def node(nid, sheet, kind, p, label=None, aliases=None, note=None, access=None, center=None):
    if nid in _node_ids:
        raise ValueError('duplicate node ' + nid)
    n = {
        'id': nid,
        'sheet': sheet,
        'floor': FLOOR[sheet],
        'point': pt(*p),
        'kind': kind,
        'building': BUILDING[sheet],
    }
    if access is not None:
        n['access'] = access
    if label is not None:
        n['label'] = label
    if aliases:
        n['aliases'] = list(aliases)
    if center is not None:
        n['center'] = pt(*center)
    if note:
        n['note'] = note
    _node_ids.add(nid)
    nodes.append(n)
    return nid


def junction(sheet, name, x, y, note=None):
    return node(f'j:{sheet}:{name}', sheet, 'junction', (x, y), note=note)


def edge(a, b, kind='walk', via=None, text=None, back=None, note=None):
    e = {'a': a, 'b': b, 'kind': kind}
    if via:
        e['via'] = [pt(*p) for p in via]
    if text is not None:
        e['text'] = text
        e['back'] = back
    if note:
        e['note'] = note
    edges.append(e)
    return e


def chain(ids, kind='walk', **kw):
    for a, b in zip(ids, ids[1:]):
        edge(a, b, kind, **kw)


def patch(room_id, x, y, note=None):
    p = {'id': room_id, 'access': 'door', 'point': pt(x, y)}
    if note:
        p['note'] = note
    patches.append(p)
    return room_id


# ============================================================ 62 · 1 этаж, входы и лестницы
node('e:62:right', 62, 'entrance', (2372, 766),
     label='Правый вход с площади',
     aliases=['Правый вход', 'Вход с площади у лестницы Е'],
     note='Договорная точка входа e:62:right: rot (1724, 870) -> raw [2372, 766]. Ведёт в вестибюль лестницы Е.')
node('e:62:left', 62, 'entrance', (1678, 766),
     label='Левый вход с площади',
     aliases=['Левый вход', 'Вход с площади у лестницы В'],
     note='Договорная точка входа e:62:left: rot (2418, 870) -> raw [1678, 766]. Ведёт в вестибюль лестницы В.')
node('s:62:V', 62, 'stairs', (1649, 839), label='Лестница В · 1 этаж',
     note='Лестница В у левого входа; rot (2447, 805) -> raw [1649, 839].')
node('s:62:E', 62, 'stairs', (2406, 839), label='Лестница Е · 1 этаж',
     note='Лестница Е у правого входа; rot (1690, 805) -> raw [2406, 839].')

edge('e:62:right', 's:62:E', 'walk', via=[(2390, 780)],
     note='От правого входа с площади через вестибюль к лестнице Е.')
edge('e:62:left', 's:62:V', 'walk', via=[(1668, 782), (1655, 806)],
     note='От левого входа с площади через вестибюль к лестнице В.')

# ============================================================ 64 · 2 этаж, общий коридор
node('s:64:V', 64, 'stairs', (1645, 800), label='Лестница В · 2 этаж',
     note='Лестница В, площадка у 219.1/219.2 и коридора 220…242.')
node('s:64:E', 64, 'stairs', (2430, 800), label='Лестница Е · 2 этаж',
     note='Лестница Е, площадка у 245а и коридора 241…247.')

# --- крыло столовых (253…260): подтверждённая ось коридора y≈772 идёт от лестницы В
#     до стены служ. 22в (кухня) у x≈400. Сквозного прохода через кухню к вестибюлю 2.48
#     и поперечному коридору 19 нет; там словесный шаг guide начинается в конце оси.
j_to67 = junction(64, 'pal-to67', 405, 772,
                  note='Конец подтверждённой оси коридора крыла столовых у поворота направо; отсюда только словесный guide, без линии через кухню (22в).')
j_corner = junction(64, 'pal-corner', 420, 772,
                    note='Поворот крыла столовых; ось коридора 253…260 заканчивается у стены 22в (кухня).')
j_260 = junction(64, 'pal-260', 478, 772)
j_560 = junction(64, 'pal-560', 560, 772)
j_255 = junction(64, 'pal-255', 872, 772)
j_1100 = junction(64, 'pal-1100', 1100, 772)
j_1400 = junction(64, 'pal-1400', 1400, 772)
j_V = junction(64, 'pal-V', 1645, 772,
               note='Узел у лестницы В: крыло столовых, северный коридор и переход к центральному коридору.')
chain([j_to67, j_corner, j_260, j_560, j_255, j_1100, j_1400, j_V])

# Локальный фрагмент поперечного коридора 19 (вестибюль 2.48 -> 261 -> 262 -> низ коридора):
# пороги 261/262 отмечены, но к крылу столовых этот фрагмент не подключается — проход через 22в не подтверждён.
j_vest = junction(64, 'pal-vestibule', 236, 772,
                  note='Вестибюль 2.48 над поперечным коридором 19; локальный фрагмент у 261/262, ход из крыла столовых через кухню 22в не проводится.')
j_261 = junction(64, 'pal-261', 236, 845)
j_262 = junction(64, 'pal-262', 236, 940)
j_hall_end = junction(64, 'pal-hall-end', 236, 990,
                      note='Поперечный коридор 19 ниже 262; помещения 263…273 не размечаются.')
chain([j_vest, j_261, j_262, j_hall_end])

# --- северный коридор (к 106) вдоль 219, 219.5
j_toNorth = junction(64, 'toNorth', 1644, 744,
                     note='Начало северного коридора к 106 вдоль 219, 219.5; rot (2452, 900) -> raw [1644, 744].')
j_N680 = junction(64, 'pal-N-680', 1644, 680)
j_N600 = junction(64, 'pal-N-600', 1644, 600)
j_219_225 = junction(64, 'pal-219-225', 1644, 500,
                     note='Коридор напротив дверей 219 (справа) и 225 (слева).')
j_N410 = junction(64, 'pal-N-410', 1644, 410)
j_N310 = junction(64, 'pal-N-310', 1644, 310)
j_N220 = junction(64, 'pal-N-220', 1644, 220)
j_Nend = junction(64, 'pal-N-end', 1644, 168,
                  note='Конец северного коридора в сторону 106 (стык к links).')
chain([j_V, j_toNorth, j_N680, j_N600, j_219_225, j_N410, j_N310, j_N220, j_Nend])
edge(j_V, 's:64:V', 'walk')

# --- центральный коридор под 225/227/246 к лестнице Е
j_cW = junction(64, 'pal-cW', 1720, 728)
j_c225 = junction(64, 'pal-c225', 1830, 728)
j_c227 = junction(64, 'pal-c227', 2040, 728,
                  note='Коридор проходит южнее апсиды 227; зал 227 не пересекается.')
j_246 = junction(64, 'pal-246', 2320, 728)
j_cE = junction(64, 'pal-cE', 2400, 728)
edge(j_V, j_cW, 'walk', via=[(1685, 760), (1702, 742)])
j_toSouth = junction(64, 'toSouth', 2436, 744,
                     note='Начало южного коридора к 119 вдоль 241, 243, 247; rot (1660, 900) -> raw [2436, 744].')
chain([j_cW, j_c225, j_c227, j_246, j_cE, j_toSouth])
edge(j_toSouth, 's:64:E', 'walk',
     note='Площадка лестницы Е примыкает к узлу toSouth.')

# --- южный коридор (к 119) вдоль 241, 243, 247
j_S650 = junction(64, 'pal-S-650', 2436, 650)
j_241 = junction(64, 'pal-241', 2436, 568)
j_S470 = junction(64, 'pal-S-470', 2436, 470)
j_243 = junction(64, 'pal-243', 2436, 377)
j_S280 = junction(64, 'pal-S-280', 2436, 280)
j_S200 = junction(64, 'pal-S-200', 2436, 200)
j_Send = junction(64, 'pal-S-end', 2436, 168,
                  note='Конец южного коридора в сторону 119 (стык к links).')
chain([j_toSouth, j_S650, j_241, j_S470, j_243, j_S280, j_S200, j_Send])

# --- правый коридор 245…220
j_R2520 = junction(64, 'pal-R-2520', 2520, 772)
j_245 = junction(64, 'pal-245', 2587, 772)
j_R2680 = junction(64, 'pal-R-2680', 2680, 772)
j_R2900 = junction(64, 'pal-R-2900', 2900, 772)
j_R3200 = junction(64, 'pal-R-3200', 3200, 772)
j_R3450 = junction(64, 'pal-R-3450', 3450, 772)
j_Rend = junction(64, 'pal-east-end', 3640, 772,
                  note='Конец правого коридора 245…220 (стык к links).')
edge(j_toSouth, j_R2520, 'walk', via=[(2455, 762), (2482, 772)])
chain([j_R2520, j_245, j_R2680, j_R2900, j_R3200, j_R3450, j_Rend])

# --- пороги 64 (патчи поверх other.json; center не меняем)
patch('p:64:260', 478, 796, note='Порог 260 из коридора крыла столовых (верхняя стена).')
edge('p:64:260', j_260, 'walk')
patch('p:64:255', 872, 798, note='Порог 255 из коридора крыла столовых (верхняя стена).')
edge('p:64:255', j_255, 'walk')
patch('p:64:219', 1614, 500, note='Порог 219 из северного коридора (правая стена).')
edge('p:64:219', j_219_225, 'walk')
patch('p:64:225', 1687, 500, note='Порог 225 из северного коридора (левая стена).')
edge('p:64:225', j_219_225, 'walk')
patch('p:64:246', 2320, 700, note='Порог 246 из центрального коридора (южная стена).')
edge('p:64:246', j_246, 'walk')
patch('p:64:241', 2445, 568, note='Порог 241 из южного коридора (левая стена).')
edge('p:64:241', j_241, 'walk')
patch('p:64:243', 2448, 377, note='Порог 243 из южного коридора (левая стена).')
edge('p:64:243', j_243, 'walk')
patch('p:64:245', 2587, 800, note='Порог 245 из правого коридора (верхняя стена).')
edge('p:64:245', j_245, 'walk')
patch('p:64:261', 204, 845, note='Порог 261 из поперечного коридора 19 (правая стена).')
edge('p:64:261', j_261, 'walk')
patch('p:64:262', 264, 942, note='Порог 262 из поперечного коридора 19 (левая стена).')
edge('p:64:262', j_262, 'walk')

# ============================================================ 64 · восточный торец: холл 96 и лестница И
node('s:64:I', 64, 'stairs', (3955, 770), label='Лестница И · 2 этаж',
     note='Лестница И в восточном торце 2 этажа (box x 3879..4009, y 741..803); та же шахта, что s:111:I.')
j64_96 = junction(64, 'pal-96', 3750, 776,
                  note='Холл 96 (x 3687..3809, y 743..799) между коридором 220 и лестницей И.')
j64_Ecorr = junction(64, 'pal-Ecorr', 3843, 776,
                     note='Проход у лестницы И (x 3830..3860, y 743..803).')
edge(j_Rend, j64_96, 'walk')
edge(j64_96, j64_Ecorr, 'walk')
edge(j64_Ecorr, 's:64:I', 'walk')

# ============================================================ 111 · 3 этаж
node('s:111:V', 111, 'stairs', (1650, 800), label='Лестница В · 3 этаж',
     note='Лестница В у 341г/341; площадка над коридором y≈728.')
node('s:111:E', 111, 'stairs', (2448, 800), label='Лестница Е · 3 этаж',
     note='Лестница Е у 314/315 (box x 2420..2488, y 783..945); выход в вестибюль 2.50 и холл 79.')
node('s:111:I', 111, 'stairs', (3950, 765), label='Лестница И · 3 этаж',
     note='Лестница И в восточном торце 3 этажа (box x 3883..4009, y 733..794); та же шахта, что s:64:I.')


def lks_door(sheet, label, center, threshold, node_to, note):
    nid = node(f'p:{sheet}:{label}', sheet, 'room', threshold, label=label,
               center=center, aliases=['ауд. ' + label], access='door', note=note)
    edge(nid, node_to, 'walk')
    return nid


def lks_plan(sheet, label, center, note=None):
    return node(f'p:{sheet}:{label}', sheet, 'room', center, label=label,
                center=center, aliases=['ауд. ' + label], access='plan', note=note)


# --- западное крыло (x≈100..450): коридор x≈277 прослежен от y≈765 до 1400+;
#     к лестницам В/Е не подключается — отдельный фрагмент, пороги вдоль коридора.
j111_lw780 = junction(111, 'pal-LW-780', 277, 780,
                      note='Верх коридора западного крыла (вестибюль 16; 2.60).')
j111_326 = junction(111, 'pal-326', 277, 845)
j111_lw930 = junction(111, 'pal-LW-930', 277, 930)
j111_330_329 = junction(111, 'pal-330-329', 277, 1010)
j111_lw1075 = junction(111, 'pal-LW-1075', 277, 1075)
j111_332_331 = junction(111, 'pal-332-331', 277, 1135)
j111_334_333 = junction(111, 'pal-334-333', 277, 1210)
j111_lw1270 = junction(111, 'pal-LW-1270', 277, 1270)
j111_336 = junction(111, 'pal-336', 277, 1321)
j111_335 = junction(111, 'pal-335', 277, 1365)
j111_338 = junction(111, 'pal-338', 277, 1428)
j111_lwend = junction(111, 'pal-LW-end', 277, 1460,
                      note='Низ коридора западного крыла (y≈1460); 340/340а/340.1/340.2 — план без порогов.')
chain([j111_lw780, j111_326, j111_lw930, j111_330_329, j111_lw1075, j111_332_331,
       j111_334_333, j111_lw1270, j111_336, j111_335, j111_338, j111_lwend])

patch('p:111:326', 250, 844, note='Порог 326 из коридора западного крыла x≈277 (правая стена).')
edge('p:111:326', j111_326, 'walk')
# ЛКС-комнаты западного крыла (добавлены в palace.nodes; 337 и 339 не выдумываем)
lks_door(111, '329', (374, 1010), (308, 1010), j111_330_329, 'Порог 329 из коридора западного крыла (левая стена).')
lks_door(111, '330', (182, 1010), (250, 1010), j111_330_329, 'Порог 330 из коридора западного крыла (правая стена).')
lks_door(111, '331', (374, 1137), (308, 1137), j111_332_331, 'Порог 331 из коридора западного крыла (левая стена).')
lks_door(111, '332', (181, 1133), (250, 1133), j111_332_331, 'Порог 332 из коридора западного крыла (правая стена).')
lks_door(111, '333', (375, 1209), (308, 1209), j111_334_333, 'Порог 333 из коридора западного крыла (левая стена).')
lks_door(111, '334', (186, 1211), (250, 1211), j111_334_333, 'Порог 334 из коридора западного крыла (правая стена).')
lks_door(111, '335', (375, 1365), (308, 1365), j111_335, 'Порог 335 из коридора западного крыла (левая стена).')
lks_door(111, '336', (185, 1321), (250, 1321), j111_336, 'Порог 336 из коридора западного крыла (правая стена).')
lks_door(111, '338', (185, 1428), (250, 1428), j111_338, 'Порог 338 из коридора западного крыла (правая стена).')
lks_plan(111, '323а', (2680, 861), note='ЛКС 323а; отдельная дверь на плане не подтверждена — план без порога.')
lks_plan(111, '340', (175, 1544))
lks_plan(111, '340а', (282, 1544))
lks_plan(111, '340.1', (137, 1499))
lks_plan(111, '340.2', (190, 1499))

# --- лестница В: ветка к 341г; сквозного коридора вдоль фасада к лестнице Е нет.
j111_V = junction(111, 'pal-V', 1650, 728,
                  note='Площадка лестницы В у коридора 341г; сквозного хода вдоль фасада к лестнице Е нет.')
j111_Vleft = junction(111, 'pal-V-left', 1520, 728,
                      note='Коридор блока 341г слева от лестницы В; 341г.* северной части — план (входы изнутри блока).')
edge('s:111:V', j111_V, 'walk')
edge(j111_V, j111_Vleft, 'walk')

# --- лестница Е: вертикальный коридор x≈2434 (316, 318, 319), холл 79 (314) и вестибюль 82 (323)
j111_Ec = junction(111, 'pal-Ec', 2434, 780,
                   note='Низ вертикального коридора у лестницы Е; дверь в холл 79 при x≈2472, y≈781.')
j111_316 = junction(111, 'pal-316', 2434, 652)
j111_316a = junction(111, 'pal-316a', 2434, 616)
j111_316b = junction(111, 'pal-316b', 2434, 495)
j111_Nend = junction(111, 'pal-N-end', 2434, 300,
                     note='Верх вертикального коридора у 317в (y≈300); у 317б отдельной двери в коридор нет (вход через 317в/317а), оставлен plan.')
edge('s:111:E', j111_Ec, 'walk')
chain([j111_Ec, j111_316, j111_316a, j111_316b, j111_Nend])

j111_79 = junction(111, 'pal-79', 2550, 775,
                   note='Холл 79 перед лестницей Е (35.7 м²): двери к 314, в вестибюль 82 и в галерею 9.45.')
j111_82 = junction(111, 'pal-82', 2690, 757,
                   note='Вестибюль 82 (x 2641..2744, y 738..773) между холлом 79 и западной дверью 323.')
edge(j111_Ec, j111_79, 'walk', via=[(2472, 781)])
edge(j111_79, j111_82, 'walk', via=[(2627, 757), (2641, 757)])

patch('p:111:316', 2394, 650, note='Порог 316 из вертикального коридора у лестницы Е (правая стена).')
edge('p:111:316', j111_316, 'walk')
patch('p:111:318', 2467, 616, note='Порог 318 из коридора x≈2434 (левая стена).')
edge('p:111:318', j111_316a, 'walk')
patch('p:111:319', 2414, 495, note='Порог 319 из коридора x≈2434 (правая стена).')
edge('p:111:319', j111_316b, 'walk')
patch('p:111:323', 2750, 756, note='Порог 323 — западная дверь x2750 y756 из вестибюля 82; не через 323а и не по коридору над 323.')
edge('p:111:323', j111_82, 'walk')
lks_door(111, '314', (2568, 854), (2599, 801), j111_79, 'Порог 314 из холла 79 у лестницы Е (вход x2599 y801).')

# --- лестница И и 312: правый вход x3695 y860; точная геометрия служебных холлов 2.59/96/88
#     не подтверждена, поэтому только словесный guide от площадки И (без линии через 323/312).
j111_I = junction(111, 'pal-I', 3895, 765,
                  note='Площадка лестницы И на 3 этаже; далее к 312 — только guide по правому входу.')
edge('s:111:I', j111_I, 'walk')
patch('p:111:312', 3695, 860, note='Порог 312 — правый вход x3695 y860 (из холла у лестницы И); доступ словесным guide.')
edge(j111_I, 'p:111:312', 'guide',
     text='От лестницы И пройдите по холлу правого входа к аудитории 312 — её вход справа.',
     back='Выйдите из аудитории 312 в холл правого входа и вернитесь к лестнице И.',
     note='Словесный шаг по правому входу (РК3); без линии сквозь служебные холлы 2.59/96/88 и не через 323а/323.')

# ============================================================ 67 · 2 этаж, Клубный корпус / Дом физики
j67_entry = junction(67, 'pal-entry', 2960, 680,
                     note='Вход из дворца около x2960 y680 в исходной системе 67; конец коридора между 249.4 и 249.5.')
j67_e1 = junction(67, 'pal-e1', 2780, 680)
j67_e2 = junction(67, 'pal-e2', 2560, 680)
j67_rE = junction(67, 'pal-ring-E', 2370, 680)
j67_rNE = junction(67, 'pal-ring-NE', 2300, 620)
node('j:67:pal-ring-N', 67, 'junction', (2146, 590),
     label='Круглый зал · маятник Фуко',
     note='Верхняя точка обхода круглого зала над островом маятника; подпись даёт опору на маятник в шаге к Дому физики, а не в тексте перехода.')
j67_rN = 'j:67:pal-ring-N'
j67_rNW = junction(67, 'pal-ring-NW', 1990, 620)
j67_rW = junction(67, 'pal-ring-W', 1915, 680)
j67_w1 = junction(67, 'pal-w1', 1750, 680)
j67_w2 = junction(67, 'pal-w2', 1560, 680)
j67_w3 = junction(67, 'pal-w3', 1400, 680)
j67_wend = junction(67, 'pal-w-end', 1300, 680)
chain([j67_entry, j67_e1, j67_e2, j67_rE, j67_rNE, j67_rN, j67_rNW, j67_rW,
       j67_w1, j67_w2, j67_w3, j67_wend])
# круглый зал: точка Дома физики (poi:67:dom-fiziki из tower.json) остаётся на 67 и access:"plan";
# ребро делает её достижимой как конечную точку, но не транзитом (plan-узел).
edge(j67_rN, 'poi:67:dom-fiziki', 'walk',
     note='От кольца круглого зала к точке Дома физики (маятник Фуко) в центре острова; poi остаётся плановой точкой.')

# ============================================================ 64 <-> 67: только guide по ФН-4
edge(j_to67, j67_entry, 'guide',
     text='После столовых поверните направо, в сторону Дома физики',
     back='Выйдите из Дома физики в коридор дворца, к столовым',
     note='Словесная связь по ФН-4 (fn4.bmstu.ru/students): начинается в конце подтверждённой оси коридора у столовых; без линии сквозь стены и без прохода через кухню 22в.')

# ============================================================ вертикальные подъёмы В и Е
edge('s:62:V', 's:64:V', 'stairs',
     text='Поднимитесь по лестнице В на 2 этаж.',
     back='Спуститесь по лестнице В на 1 этаж.')
edge('s:64:V', 's:111:V', 'stairs',
     text='Поднимитесь по лестнице В на 3 этаж.',
     back='Спуститесь по лестнице В на 2 этаж.')
edge('s:62:E', 's:64:E', 'stairs',
     text='Поднимитесь по лестнице Е на 2 этаж.',
     back='Спуститесь по лестнице Е на 1 этаж.')
edge('s:64:E', 's:111:E', 'stairs',
     text='Поднимитесь по лестнице Е на 3 этаж.',
     back='Спуститесь по лестнице Е на 2 этаж.')
edge('s:64:I', 's:111:I', 'stairs',
     text='Поднимитесь по лестнице И на 3 этаж.',
     back='Спуститесь по лестнице И на 2 этаж.')


# ============================================================ сборка и проверка
def _load_ids(path):
    with open(path, encoding='utf-8') as f:
        d = json.load(f)
    return {n['id']: n for n in d['nodes']}


def validate():
    other = _load_ids(OTHER) if os.path.exists(OTHER) else {}
    tower = _load_ids(TOWER) if os.path.exists(TOWER) else {}
    known = set(_node_ids) | set(other) | set(tower)
    patched = {p['id'] for p in patches}
    if len(patched) != len(patches):
        raise ValueError('duplicate patch id')
    for p in patches:
        if other and p['id'] not in other:
            raise ValueError('patch references unknown room ' + p['id'])
        if other and other[p['id']].get('sheet') != FLOOR_INV[p['id'].split(':')[1]]:
            raise ValueError('patch sheet mismatch ' + p['id'])
        if 'center' in p or 'sheet' in p or 'kind' in p or 'id' not in p:
            raise ValueError('patch must only carry id/access/point/note: ' + p['id'])
    seen = set()
    by_id = {n['id']: n for n in nodes}
    for n in nodes:
        if n['sheet'] not in FLOOR:
            raise ValueError('bad sheet ' + n['id'])
        if n['kind'] not in ('junction', 'stairs', 'entrance', 'room'):
            raise ValueError('unexpected kind ' + n['id'])
        if n['kind'] == 'room':
            if not n.get('label') or 'center' not in n or n.get('access') not in ('door', 'plan'):
                raise ValueError('bad room node ' + n['id'])
            if n['id'] in other:
                raise ValueError('room node duplicates base room ' + n['id'])
    room_ids = {nid for nid, n in {**other, **tower}.items() if n.get('kind') == 'room'}
    for e in edges:
        a, b, kind = e['a'], e['b'], e['kind']
        if a not in known or b not in known:
            raise ValueError('unknown endpoint %s — %s' % (a, b))
        if a == b:
            raise ValueError('self edge ' + a)
        key = tuple(sorted((a, b)))
        if key in seen:
            raise ValueError('duplicate edge %s — %s' % (a, b))
        seen.add(key)
        if kind in ('stairs', 'guide') and not (e.get('text') and e.get('back')):
            raise ValueError('missing text/back ' + a + ' ' + b)
        if kind == 'guide' and e.get('via'):
            raise ValueError('guide with via')
        if kind == 'walk':
            sa = by_id[a]['sheet'] if a in by_id else (other.get(a) or tower.get(a))['sheet']
            sb = by_id[b]['sheet'] if b in by_id else (other.get(b) or tower.get(b))['sheet']
            if sa != sb:
                raise ValueError('walk cross-sheet ' + a + ' ' + b)
            for end in (a, b):
                if end in room_ids and end not in patched:
                    raise ValueError('edge touches unpatched room ' + end)
        if kind == 'stairs':
            sa = by_id[a]['sheet']
            sb = by_id[b]['sheet']
            if sa == sb or by_id[a]['building'] != by_id[b]['building']:
                raise ValueError('bad stairs ' + a + ' ' + b)
            if a.rsplit(':', 1)[1] != b.rsplit(':', 1)[1]:
                raise ValueError('stairs suffix mismatch ' + a + ' ' + b)
    for n in nodes:
        if n['kind'] != 'room':
            continue
        deg = sum(1 for e in edges if n['id'] in (e['a'], e['b']))
        if n['access'] == 'plan' and deg != 0:
            raise ValueError('plan room must not have edges ' + n['id'])
        if n['access'] == 'door' and deg != 1:
            raise ValueError('door room must have exactly one edge ' + n['id'])


FLOOR_INV = {'62': 62, '64': 64, '111': 111, '67': 67}

validate()

doc = {
    'nodes': nodes,
    'edges': edges,
    'patches': patches,
    'removeEdges': remove_edges,
}

with open(OUT, 'w', encoding='utf-8') as f:
    json.dump(doc, f, ensure_ascii=False, indent=1)
    f.write('\n')

print('wrote', os.path.relpath(OUT, ROOT), 'nodes', len(nodes), 'edges', len(edges),
      'patches', len(patches), 'removeEdges', len(remove_edges))
