#!/usr/bin/env python3
"""Сборка navigator/public/network/halls.json (слой halls, УЛК, верхние этажи).

Контракт: .studio/nav-ref/p2/contract.md, п.4 — «верхнее продолжение маршрутов УЛК,
отдельные пороги на 98,100 по аналогии 97/99, нижние и остальные уровни по факту чертежей».

Слой НЕ дублирует существующие узлы ulk.json: комнаты и площадки 98/100/101 уже есть в
ulk.json. Здесь только:
  * nodes  — служебные узлы j:98:* / j:100:* (коридорная сеть, обходы, ядра, точки Т-подходов);
  * edges  — walk-рёбра по листам 98 (9 этаж) и 100 (11 этаж) + Т-подходы к порогам;
  * patches — пороги существующих комнат 98/100 (access:"door", point:[x,y] по разметке Astra),
              точка лифта l:98:left в холле 51 (шахты 98 открываются вниз),
              notation:"sheet" техническим меткам листа 101;
  * removeEdges — ошибочные прямые walk s:*:left <-> l:*:left (сквозь шахты/без холла).

Пороги (разметка Astra по сканам .studio/nav-ref/p2/units{98,100}-*.png, axes*, confirm*):
каждая запись DOORS проверяется verify_doors.py на точное совпадение поперечного штриха
(±2 px, штрих пересекает полосу стены) — неподтверждённое не соединяется.
Т-подход: ребро room -> J(ближайший узел ТОЙ ЖЕ оси/коридора) с via=[(x, y оси)] для
горизонтальной стены или via=[(x оси, y)] для вертикальной: перпендикуляр от стенки до оси,
далее вдоль оси. Сегменты проверены на отсутствие стен (verify_doors.py, clearance).
Закрытые/неразличимые пороги перечислены в CLOSED и остаются plan-only.

Запуск: python3 tools/network/halls/build_halls.py
"""
import json
import os

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, '..', '..', '..', '..'))
OUT = os.path.join(ROOT, 'navigator', 'public', 'network', 'halls.json')
ULK = os.path.join(ROOT, 'navigator', 'public', 'network', 'ulk.json')

NODES = []
EDGES = []
PATCHES = []
REMOVE_EDGES = []
_ids = set()

# Узлы ulk.json, к которым подключается слой (только чтение).
ULK_EXTERNAL = {
    # 98
    's:98:left', 'l:98:left', 's:98:core', 's:98:right', 'l:98:right',
    # 100
    's:100:left', 'l:100:left', 's:100:core', 's:100:right', 'l:100:right',
}

# ---------------------------------------------------------------------------
# Разметка порогов Astra (открывающиеся пороги; x — середина поперечного штриха).
# wall: 'h' — горизонтальная стена (штрих вертикальный, подход по x от оси коридора);
#       'v' — вертикальная стена (штрих горизонтальный, подход по y от оси).
# via  — точка на оси коридора (x, y_оси) / (x_оси, y); to — ближайший узел той же оси.
# group — ось/коридор для проверки «ближайшей точки»:
#   main98/main100 — западный+основной коридор (y=532 / y=538);
#   c12 — коридор 12 правого блока (y=534); gal98/gal100 — нижняя галерея;
#   bypass98/bypass100 — нижний обход под залом 944/1144; branch98/branch100 — ветка к ядру P;
#   turn98/turn100 — вертикальная ось поворота у зала 26/24 (x=3250 / x=3246).
# ---------------------------------------------------------------------------

def D(nid, sheet, wall, point, via, to, group, doorPoint=None):
    return {'id': nid, 'sheet': sheet, 'wall': wall, 'point': list(point), 'via': list(via),
            'to': to, 'group': group, 'doorPoint': list(doorPoint) if doorPoint else None}


DOORS = [
    # ---- 98 · верхний ряд, стена y=499, ось коридора y=532
    D('p:98:902л', 98, 'h', (150, 499), (150, 532), 'j:98:w150', 'main98'),
    D('p:98:904л', 98, 'h', (282, 499), (282, 532), 'j:98:w283', 'main98'),
    D('p:98:918л', 98, 'h', (1492, 499), (1492, 532), 'j:98:m1485', 'main98'),
    D('p:98:922л', 98, 'h', (1762, 499), (1762, 532), 'j:98:m1748', 'main98'),
    D('p:98:924л', 98, 'h', (1898, 499), (1898, 532), 'j:98:m1887', 'main98'),
    D('p:98:930л', 98, 'h', (2238, 499), (2238, 532), 'j:98:m2198', 'main98'),
    D('p:98:930ал', 98, 'h', (2296, 499), (2296, 532), 'j:98:m2281', 'main98'),
    D('p:98:932л', 98, 'h', (2434, 499), (2434, 532), 'j:98:m2418', 'main98'),
    D('p:98:934л', 98, 'h', (2568, 499), (2568, 532), 'j:98:m2549', 'main98'),
    D('p:98:936л', 98, 'h', (2702, 499), (2702, 532), 'j:98:m2682', 'main98'),
    # ---- 98 · нижний ряд, стена y=563, ось коридора y=532
    D('p:98:901л', 98, 'h', (150, 563), (150, 532), 'j:98:w150', 'main98'),
    D('p:98:903л', 98, 'h', (286, 563), (286, 532), 'j:98:w283', 'main98'),
    D('p:98:911л', 98, 'h', (1093, 563), (1093, 532), 'j:98:m1090', 'main98'),
    D('p:98:913л', 98, 'h', (1226, 563), (1226, 532), 'j:98:m1126', 'main98'),
    D('p:98:915л', 98, 'h', (1362, 563), (1362, 532), 'j:98:m1357', 'main98'),
    D('p:98:923л', 98, 'h', (1812, 563), (1812, 532), 'j:98:m1802', 'main98'),
    D('p:98:925л', 98, 'h', (1945, 563), (1945, 532), 'j:98:m1932', 'main98'),
    D('p:98:927л', 98, 'h', (2162, 563), (2162, 532), 'j:98:m2144', 'main98'),
    D('p:98:929л', 98, 'h', (2211, 563), (2211, 532), 'j:98:m2198', 'main98'),
    D('p:98:931л', 98, 'h', (2344, 563), (2344, 532), 'j:98:m2331', 'main98'),
    D('p:98:935л', 98, 'h', (2610, 563), (2610, 532), 'j:98:m2594', 'main98'),
    D('p:98:937л', 98, 'h', (2740, 563), (2740, 532), 'j:98:m2682', 'main98'),
    D('p:98:939л', 98, 'h', (2965, 563), (2965, 532), 'j:98:m3100', 'main98'),
    # ---- 98 · низ: галерея, восточная стена 907, зал 942/942а, 944, правый блок
    D('p:98:908л', 98, 'h', (732, 631), (732, 663), 'j:98:g908', 'gal98'),
    D('p:98:907л', 98, 'v', (370, 667), (405, 667), 'j:98:gal1', 'branch98'),
    D('p:98:942л', 98, 'v', (3259, 489), (3250, 489), 'j:98:m3250', 'turn98'),
    D('p:98:942ал', 98, 'v', (3259, 591), (3250, 591), 'j:98:m3250', 'turn98'),
    D('p:98:944л', 98, 'h', (3567, 631), (3567, 674), 'j:98:r_g', 'bypass98'),
    D('p:98:948л', 98, 'h', (3834, 509), (3834, 534), 'j:98:h847', 'c12'),
    D('p:98:950л', 98, 'h', (3956, 509), (3956, 534), 'j:98:h849', 'c12'),
    D('p:98:947л', 98, 'h', (3823, 569), (3823, 534), 'j:98:h847', 'c12'),
    D('p:98:949л', 98, 'h', (3955, 569), (3955, 534), 'j:98:h849', 'c12'),
    # ---- 100 · верхний ряд, стена y=510, ось коридора y=538
    D('p:100:1120л', 100, 'h', (1623, 510), (1623, 538), 'j:100:m1614', 'main100'),
    D('p:100:1122л', 100, 'h', (1760, 510), (1760, 538), 'j:100:m1748', 'main100'),
    D('p:100:1124л', 100, 'h', (1810, 510), (1810, 538), 'j:100:m1801', 'main100'),
    D('p:100:1130л', 100, 'h', (2295, 510), (2295, 538), 'j:100:m2280', 'main100'),
    D('p:100:1134л', 100, 'h', (2482, 510), (2482, 538), 'j:100:m2417', 'main100'),
    # 1136 — две двери: основной порог 2568, вторая дверь 2702 через doorPoint
    D('p:100:1136л', 100, 'h', (2568, 510), (2568, 538), 'j:100:m2550', 'main100'),
    D('p:100:1136л', 100, 'h', (2702, 510), (2702, 538), 'j:100:m2800', 'main100',
      doorPoint=(2702, 510)),
    # ---- 100 · нижний ряд, стена y=572, ось коридора y=538
    D('p:100:1101л', 100, 'h', (148, 572), (148, 538), 'j:100:w150', 'main100'),
    D('p:100:1103л', 100, 'h', (286, 572), (286, 538), 'j:100:w283', 'main100'),
    D('p:100:1111л', 100, 'h', (1092, 572), (1092, 538), 'j:100:m1091', 'main100'),
    D('p:100:1113л', 100, 'h', (1222, 572), (1222, 538), 'j:100:m1223', 'main100'),
    D('p:100:1115л', 100, 'h', (1360, 572), (1360, 538), 'j:100:m1357', 'main100'),
    D('p:100:1117л', 100, 'h', (1404, 572), (1404, 538), 'j:100:m1357', 'main100'),
    D('p:100:1121л', 100, 'h', (1764, 572), (1764, 538), 'j:100:m1748', 'main100'),
    D('p:100:1123л', 100, 'h', (1811, 572), (1811, 538), 'j:100:m1801', 'main100'),
    D('p:100:1125л', 100, 'h', (1943, 572), (1943, 538), 'j:100:m1931', 'main100'),
    D('p:100:1127л', 100, 'h', (2074, 572), (2074, 538), 'j:100:m2148', 'main100'),
    D('p:100:1131л', 100, 'h', (2344, 572), (2344, 538), 'j:100:m2327', 'main100'),
    D('p:100:1133л', 100, 'h', (2484, 572), (2484, 538), 'j:100:m2550', 'main100'),
    D('p:100:1135л', 100, 'h', (2610, 572), (2610, 538), 'j:100:m2590', 'main100'),
    D('p:100:1137л', 100, 'h', (2740, 572), (2740, 538), 'j:100:m2800', 'main100'),
    D('p:100:1139л', 100, 'h', (2962, 572), (2962, 538), 'j:100:m3100', 'main100'),
    D('p:100:1141л', 100, 'h', (3020, 572), (3020, 538), 'j:100:m3100', 'main100'),
    # ---- 100 · низ: 1107, 1108, 1142/1142а, 1144, 1147, 1149
    D('p:100:1107л', 100, 'v', (370, 681), (411, 681), 'j:100:gal1', 'branch100'),
    D('p:100:1108л', 100, 'h', (741, 642), (741, 673.6), 'j:100:g1108', 'gal100'),
    D('p:100:1142л', 100, 'v', (3259, 490), (3246, 490), 'j:100:m3246', 'turn100'),
    D('p:100:1142ал', 100, 'v', (3259, 593), (3246, 593), 'j:100:m3246', 'turn100'),
    D('p:100:1144л', 100, 'h', (3552, 630), (3552, 676), 'j:100:r_g', 'bypass100'),
    D('p:100:1147л', 100, 'h', (3824, 568), (3824, 534), 'j:100:h847', 'c12'),
    D('p:100:1149л', 100, 'h', (3955, 568), (3955, 534), 'j:100:h849', 'c12'),
]

# Группы узлов одной оси/коридора для правила «ближайшая точка той же стороны»:
# подход цепляется только к ближайшему узлу своей оси (не к противоположному ряду/коридору).
GROUPS = {
    'main98': ['w93', 'w150', 'w283', 'w370', 'br', 'core'] +
              ['m1090', 'm1126', 'm1357', 'm1399', 'm1485', 'm1525', 'm1615', 'm1748', 'm1802',
               'm1887', 'm1932', 'm2144', 'm2198', 'm2281', 'm2331', 'm2418', 'm2471', 'm2549',
               'm2594', 'm2682', 'm2800', 'm3100', 'm3250'],
    'main100': ['w78', 'w150', 'w283', 'w370', 'br', 'core'] +
               ['m1091', 'm1223', 'm1357', 'm1483', 'm1528', 'm1614', 'm1748', 'm1801', 'm1884',
                'm1931', 'm2148', 'm2198', 'm2280', 'm2327', 'm2417', 'm2550', 'm2590', 'm2800',
                'm3100', 'm3246'],
    'c12_98': ['r_mid', 'h847', 'h848', 'h849'],
    'c12_100': ['r_mid', 'h847', 'h848', 'h849'],
    'gal98': ['gal1', 'g908', 'gal2'],
    'gal100': ['gal1', 'g1108', 'gal2'],
    'bypass98': ['g22', 'r_g'],
    'bypass100': ['g22', 'r_g'],
    'branch98': ['gal1'],
    'branch100': ['gal1'],
    'turn98': ['m3250'],
    'turn100': ['m3246'],
}
_GROUP_SHEET = {'main98': 98, 'c12_98': 98, 'gal98': 98, 'bypass98': 98, 'branch98': 98, 'turn98': 98,
                'main100': 100, 'c12_100': 100, 'gal100': 100, 'bypass100': 100, 'branch100': 100,
                'turn100': 100}

# Пороги, которые НЕ соединяются (остаются plan-only):
#  * 1129 — в створе x≈2211 на стене y=572 нет штриха-полотна: там проходит осевая
#    штрихпунктирная линия здания и квадрат-пилон; порог закрыт/не читается (см. door_check).
#  * 917, 919, 921, 1119, 1122.1 — по разметке Astra нет различимого порога с коридора.
#  * 1147а — у 1147 и 1147а нет перегородки, правая метка без двери.
#  * 910/910а (мои прежние догадки) — в разметке Astra отсутствуют; 910 не совпал со штрихом
#    (реальный штрих на стене x≈846, y≈467), сняты до подтверждения.
CLOSED = [
    {'id': 'p:100:1129л', 'sheet': 100, 'wall': 'h', 'point': (2211, 572), 'status': 'closed',
     'note': 'проём не подтверждён'},
]
NOT_CONNECTED = ['p:98:917л', 'p:98:919л', 'p:98:921л', 'p:100:1119л', 'p:100:1122.1л',
                 'p:100:1147ал', 'p:98:910л', 'p:98:910ал']


def J(sheet, name, point):
    nid = f'j:{sheet}:{name}'
    assert nid not in _ids, nid
    _ids.add(nid)
    NODES.append({'id': nid, 'sheet': sheet,
                  'point': [round(float(point[0]), 1), round(float(point[1]), 1)],
                  'kind': 'junction'})
    return nid


def edge(a, b, via=None, doorPoint=None):
    assert a != b, (a, b)
    for x in (a, b):
        assert x in _ids or x in ULK_EXTERNAL or x.startswith('p:'), x
    e = {'a': a, 'b': b, 'kind': 'walk'}
    if via:
        e['via'] = [[round(float(p[0]), 1), round(float(p[1]), 1)] for p in via]
    if doorPoint is not None:
        e['doorPoint'] = [round(float(doorPoint[0]), 1), round(float(doorPoint[1]), 1)]
    EDGES.append(e)
    return e


def patch(nid, **fields):
    assert nid not in _ids, nid
    PATCHES.append({'id': nid, **fields})


def spine(sheet, start, xs, y):
    prev = start
    for x in xs:
        j = J(sheet, f'm{x}', (x, y))
        edge(prev, j)
        prev = j
    return prev


def build_98():
    S = 98
    Y = 532                                   # ось западного и основного коридоров
    w93 = J(S, 'w93', (93, Y))
    w150 = J(S, 'w150', (150, Y))
    w283 = J(S, 'w283', (283, Y))
    w370 = J(S, 'w370', (370, Y))
    br = J(S, 'br', (405, Y))                 # перекрёсток: ветка 54 к холлам и вниз к галерее
    edge(w93, w150); edge(w150, w283); edge(w283, w370); edge(w370, br)
    br3 = J(S, 'br3', (406, 430))
    edge(br, br3, via=[[405, 480]])
    # 53 — проходная комната справа от шахт: дверь из ветки (412,402), дверь в лобби 52 (412,357)
    lob52 = J(S, 'lob52', (365, 337))         # лобби 52 (10.4) над шахтами, выход на лестницу P
    edge(br3, lob52, via=[[412, 420], [412, 402], [412, 380], [412, 357], [398, 348]])
    edge(lob52, 's:98:left', via=[[335, 330]])
    # 51 — лифтовый холл ПОД шахтами (в 98 шахты открываются вниз): дверь из ветки (392,432)
    edge(br3, 'l:98:left', via=[[392, 432]])
    # нижняя галерея под 906а/908/910а; узел g908 — Т-точка порога 908 (732,631) на оси галереи
    gal1 = J(S, 'gal1', (405, 663))
    edge(br, gal1, via=[[405, 597]])
    g908 = J(S, 'g908', (732, 663))
    gal2 = J(S, 'gal2', (841, 662))
    edge(gal1, g908, via=[[500, 664], [650, 663]])
    edge(g908, gal2, via=[[780, 662]])
    # ядро у лестницы башни O–P и зал 60
    core = J(S, 'core', (1013, Y))
    edge(gal2, core, via=[[885, 655], [960, 600], [1000, 545]])
    edge(core, 's:98:core', via=[[1030, 500]])
    # основной коридор y=532 до поворота на нижний обход
    m_end = spine(S, core, [1090, 1126, 1357, 1399, 1485, 1525, 1615, 1748, 1802, 1887, 1932,
                            2144, 2198, 2281, 2331, 2418, 2471, 2549, 2594, 2682, 2800, 3100,
                            3250], Y)
    g22 = J(S, 'g22', (3245, 674))
    edge(m_end, g22, via=[[3248, 560], [3246, 600], [3245, 660]])
    r_g = J(S, 'r_g', (3705, 674))
    edge(g22, r_g, via=[[3330, 674], [3440, 674], [3550, 674], [3660, 674]])
    # правое ядро K
    r1 = J(S, 'r1', (3705, 598))
    r_mid = J(S, 'r_mid', (3705, 534))
    r5 = J(S, 'r5', (3693, 436))
    k5 = J(S, 'k5', (3693, 394))
    k6 = J(S, 'k6', (3700, 351))
    k7 = J(S, 'k7', (3735, 436))
    edge(r_g, r1)
    edge(r1, r_mid, via=[[3705, 570]])
    edge(r_mid, r5, via=[[3699, 486]])
    edge(r5, k5, via=[[3691, 419]])
    edge(k5, k6, via=[[3696, 372]])
    edge(k6, 's:98:right', via=[[3784, 348]])
    edge(r5, k7, via=[[3716, 436]])
    edge(k7, 'l:98:right')
    h847 = J(S, 'h847', (3823, 534))
    h848 = J(S, 'h848', (3849, 534))
    h849 = J(S, 'h849', (3955, 534))
    edge(r_mid, h847, via=[[3760, 534]])
    edge(h847, h848)
    edge(h848, h849)


def build_100():
    S = 100
    Y = 538
    w78 = J(S, 'w78', (78, Y))
    w150 = J(S, 'w150', (150, Y))
    w283 = J(S, 'w283', (283, Y))
    w370 = J(S, 'w370', (370, Y))
    br = J(S, 'br', (411, Y))
    edge(w78, w150); edge(w150, w283); edge(w283, w370); edge(w370, br)
    r49 = J(S, 'r49', (410, 396))             # проходная комната 49 под шахтами
    edge(br, r49, via=[[410, 422]])
    lob45 = J(S, 'lob45', (405, 354))         # лобби 45 (6.31) над шахтами: лестница P и лифты
    edge(r49, lob45, via=[[410, 374]])
    edge(lob45, 'l:100:left')
    edge(lob45, 's:100:left', via=[[370, 347], [337, 336]])
    # нижняя галерея; g1108 — Т-точка порога 1108 (741,642) на оси галереи
    gal1 = J(S, 'gal1', (411, 646))
    edge(br, gal1, via=[[411, 594]])
    g1108 = J(S, 'g1108', (741, 673.6))
    gal2 = J(S, 'gal2', (828, 672))
    edge(gal1, g1108, via=[[500, 675], [650, 675]])
    edge(g1108, gal2, via=[[780, 673]])
    core = J(S, 'core', (1000, Y))
    edge(gal2, core, via=[[875, 662], [935, 600], [985, 548]])
    edge(core, 's:100:core', via=[[1020, 500]])
    # основной коридор y=538 до поворота на нижний обход
    m_end = spine(S, core, [1091, 1223, 1357, 1483, 1528, 1614, 1748, 1801, 1884, 1931,
                            2148, 2198, 2280, 2327, 2417, 2550, 2590, 2800, 3100, 3246], Y)
    g22 = J(S, 'g22', (3242, 677))
    edge(m_end, g22, via=[[3243, 560], [3242, 600], [3241, 660]])
    r_g = J(S, 'r_g', (3704, 675))
    edge(g22, r_g, via=[[3324, 677], [3435, 676], [3547, 676], [3658, 676]])
    # правое ядро K
    r1 = J(S, 'r1', (3704, 598))
    r_mid = J(S, 'r_mid', (3704, 534))
    r5 = J(S, 'r5', (3692, 436))
    k5 = J(S, 'k5', (3692, 394))
    k6 = J(S, 'k6', (3699, 351))
    k7 = J(S, 'k7', (3734, 436))
    edge(r_g, r1)
    edge(r1, r_mid, via=[[3704, 570]])
    edge(r_mid, r5, via=[[3698, 486]])
    edge(r5, k5, via=[[3690, 419]])
    edge(k5, k6, via=[[3695, 372]])
    edge(k6, 's:100:right', via=[[3784, 348]])
    edge(r5, k7, via=[[3715, 436]])
    edge(k7, 'l:100:right')
    h847 = J(S, 'h847', (3822, 534))
    h848 = J(S, 'h848', (3848, 534))
    h849 = J(S, 'h849', (3953, 534))
    edge(r_mid, h847, via=[[3760, 534]])
    edge(h847, h848)
    edge(h848, h849)


def build_door_edges():
    """Т-подходы: patch порога (по первому вхождению комнаты) + walk-ребро к узлу той же оси."""
    seen = set()
    for d in DOORS:
        nid, pt, via, to = d['id'], d['point'], d['via'], d['to']
        assert to in _ids, to
        # ближайший узел ТОЙ ЖЕ оси/коридора от точки via
        gname = d['group'] if d['group'] != 'c12' else 'c12_%d' % d['sheet']
        grp = ['j:%d:%s' % (_GROUP_SHEET[gname], nm) for nm in GROUPS[gname]]
        assert to in grp, (d, grp)
        dists = {g: ((_ids_point(g)[0] - via[0]) ** 2 + (_ids_point(g)[1] - via[1]) ** 2) ** 0.5 for g in grp}
        nearest = min(grp, key=lambda g: dists[g])
        assert nearest == to, (d, nearest, dists[to], dists[nearest])
        if nid not in seen:
            patch(nid, access='door', point=[float(pt[0]), float(pt[1])])
            seen.add(nid)
        edge(nid, to, via=[via], doorPoint=d['doorPoint'])
        # Т-образность: via лежит на оси (y оси для 'h', x оси для 'v') и на одной линии с to
        if d['wall'] == 'h':
            assert via[0] == pt[0], d
            assert abs(via[1] - _ids_point(to)[1]) <= 1.7, (d, _ids_point(to))
        else:
            assert via[1] == pt[1], d
            assert abs(via[0] - _ids_point(to)[0]) <= 0.01, (d, _ids_point(to))


def _ids_point(nid):
    for n in NODES:
        if n['id'] == nid:
            return n['point']
    raise KeyError(nid)


def build_patches():
    # 98: лифты левого блока открываются в комнату 51 (под шахтами) — точка лифта туда, не в лобби 52
    patch('l:98:left', point=[352.0, 432.0])
    # 101 (12 этаж, технический): 1206 и 1242 — технические метки листа, не учебные номера;
    # «(1108) 2-й свет» и зоны «2-й свет» комнатами не считаются (узлов не получают).
    patch('p:101:1206л', notation='sheet')
    patch('p:101:1242л', notation='sheet')


def merge_podium():
    """Подключить независимый фрагмент листа 90 (podium.py, только чтение, без правок).

    build_podium() -> {nodes, edges, patches, removeEdges}: ось зала y=398, Т-пороги 253–259
    на стене y=405, gap из холла 206а и gap-ориентиры перед секторами 212–228, 310л — только
    notation:"sheet" без рёбер, центры/точки комнат 90 — патчами (включая 212л [1271,143]).
    """
    import importlib.util
    fp = os.path.join(HERE, 'podium.py')
    spec = importlib.util.spec_from_file_location('halls_podium_fragment', fp)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    frag = mod.build_podium()
    counts = {k: len(frag.get(k, [])) for k in ('nodes', 'edges', 'patches', 'removeEdges')}
    # конфликты id: узлы podium — только j:90:*, не пересекаются с ulk.json и halls 98/100
    for n in frag['nodes']:
        nid = n['id']
        assert nid.startswith('j:90:'), nid
        assert nid not in _ids, f'конфликт id узла podium с halls: {nid}'
        assert nid not in ULK_EXTERNAL, nid
        _ids.add(nid)
        NODES.append(dict(n))
    pod_patch_ids = {p['id'] for p in frag['patches']}
    assert not (pod_patch_ids & {p['id'] for p in PATCHES}), 'конфликт патчей podium и halls'
    assert 'p:90:310л' in pod_patch_ids and 'p:90:212л' in pod_patch_ids
    for p in frag['patches']:
        PATCHES.append(dict(p))
    for e in frag['edges']:
        assert e['kind'] in ('walk', 'gap'), e
        EDGES.append(dict(e))
    for pair in frag.get('removeEdges', []):
        REMOVE_EDGES.append(list(pair))
    return counts


def validate(ulk_by_id):
    ulk_ids = set(ulk_by_id)
    known = ulk_ids | _ids
    seen = set()
    for e in EDGES:
        assert e['a'] in known, e
        assert e['b'] in known, e
        assert e['a'] != e['b'], e
        key = (e['a'], e['b'], tuple(map(tuple, e.get('via', []))), tuple(e.get('doorPoint') or ()))
        assert key not in seen, key
        seen.add(key)
        if e.get('doorPoint') is not None:
            ends = [x for x in (e['a'], e['b']) if x in ulk_ids and ulk_by_id[x]['kind'] == 'room']
            assert len(ends) == 1, e
    for p in PATCHES:
        assert p['id'] in ulk_ids, p
    for d in DOORS:
        assert d['id'] in ulk_ids and ulk_by_id[d['id']]['kind'] == 'room', d
    for c in CLOSED:
        assert c['id'] in ulk_ids and ulk_by_id[c['id']]['kind'] == 'room', c
    for nid in NOT_CONNECTED:
        assert nid in ulk_ids and ulk_by_id[nid]['kind'] == 'room', nid
    for pair in REMOVE_EDGES:
        assert len(pair) == 2 and pair[0] in ulk_ids and pair[1] in ulk_ids, pair
    # podium (лист 90): gap-рёбра словесные; 310л и 212л — без рёбер (310л только notation:sheet)
    for e in EDGES:
        if e['kind'] in ('gap', 'guide', 'stairs', 'lift', 'exit'):
            assert e.get('text') and e.get('back'), e
        if e['kind'] == 'walk':
            na = ulk_by_id.get(e['a']) or next(n for n in NODES if n['id'] == e['a'])
            nb = ulk_by_id.get(e['b']) or next(n for n in NODES if n['id'] == e['b'])
            assert na['sheet'] == nb['sheet'], e
        assert 'p:90:310л' not in (e['a'], e['b']), '310л: метка без рёбер'
        assert 'p:90:212л' not in (e['a'], e['b']), '212л: plan-аудитория без рёбер (только ориентир lm-212)'


def main():
    with open(ULK, encoding='utf-8') as f:
        ulk = json.load(f)
    ulk_by_id = {n['id']: n for n in ulk['nodes']}
    missing = ULK_EXTERNAL - set(ulk_by_id)
    assert not missing, f'ulk.json не содержит ожидаемых узлов: {sorted(missing)}'
    build_98()
    build_100()
    build_patches()
    build_door_edges()
    REMOVE_EDGES.extend([['s:98:left', 'l:98:left'], ['s:100:left', 'l:100:left']])
    pod = merge_podium()
    validate(ulk_by_id)
    doc = {
        'nodes': NODES,
        'edges': EDGES,
        'patches': PATCHES,
        'removeEdges': REMOVE_EDGES,
    }
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    with open(OUT, 'w', encoding='utf-8') as f:
        json.dump(doc, f, ensure_ascii=False, indent=1)
    doors_98 = sum(1 for d in DOORS if d['sheet'] == 98)
    doors_100 = sum(1 for d in DOORS if d['sheet'] == 100)
    print('halls: nodes', len(NODES), 'edges', len(EDGES), 'patches', len(PATCHES),
          'removeEdges', len(REMOVE_EDGES))
    print('doors: 98 =', doors_98, ', 100 =', doors_100,
          '(1136: 2 двери, doorPoint у второй); closed:', [c['id'] for c in CLOSED])
    print('podium (лист 90):', pod, '| всего в halls.json:',
          {k: len(doc[k]) for k in ('nodes', 'edges', 'patches', 'removeEdges')})
    print('written', OUT)


if __name__ == '__main__':
    main()
