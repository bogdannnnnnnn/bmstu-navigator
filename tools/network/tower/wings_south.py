#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Build wings_south.json for the SOUTH wing of GUK (sheets 120 = 3 этаж, 122 = 5 этаж, building 22).
Coordinates are pixels of navigator/public/atlas/<sheet>.webp (colour-restored underlay).

Sheet 120 is an old BTI inventory plan: its numbers 1..72 with areas are inventory/technical
numbers, NOT classroom numbers -> no room nodes, only stair landing nodes (no vertical edges).
Sheet 122 is the modern 5th-floor plan; only clearly readable classroom labels are kept
(with «ю»); 506ю and 522ю are corridors and are modelled as junctions, not rooms.
No vertical edge 120 <-> 122: the 4th floor (sheet 121) is intentionally not bypassed.
"""
import json, os

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, 'wings_south.json')

NODES = []
EDGES = []

def room(sheet, num, center, point=None, building=22, access='plan', alias=None):
    nid = f'p:{sheet}:{num}'
    n = {"id": nid, "sheet": sheet, "point": list(point if point else center),
         "kind": "room", "label": num, "center": list(center),
         "building": building, "aliases": [alias or f'ауд. {num}'], "access": access}
    NODES.append(n)
    return nid

def junc(sheet, name, point):
    nid = f'j:{sheet}:{name}'
    NODES.append({"id": nid, "sheet": sheet, "point": list(point), "kind": "junction"})
    return nid

def stairs(sheet, name, point, label):
    nid = f's:{sheet}:{name}'
    NODES.append({"id": nid, "sheet": sheet, "point": list(point), "kind": "stairs", "label": label})
    return nid

def walk(a, b, via=None):
    EDGES.append({"a": a, "b": b, "kind": "walk", "via": [list(p) for p in (via or [])]})

# ============================== SHEET 122 (building 22, 5 этаж) ==============================
S = 122; B = 22

# --- confirmed classroom labels (exact lettering, 530а/530б/539 have no «ю» on the sheet) ---
# top-left cluster 500а.* (tiny/unclear 500а.6ю excluded)
room(S, '500а.3ю', (200, 160), building=B)
room(S, '500а.4ю', (365, 155), building=B)
room(S, '500а.1ю', (600, 145), building=B)
room(S, '500а.5ю', (185, 310), building=B)
room(S, '500аю',   (415, 295), building=B)
room(S, '500а.2ю', (640, 285), building=B)
# tip cluster: 501аю, 501вю directly below it, big 501ю hall (separate entrance)
room(S, '501аю', (205, 495), building=B)
room(S, '501вю', (225, 675), building=B)
room(S, '501ю',  (520, 1300), building=B)
# 502ю hall — other end of the wing; entered from its own vestibule 502аю
room(S, '502ю',  (465, 1720), building=B)
room(S, '502аю', (350, 2280), building=B)
# left wing lower cluster
room(S, '504.2ю', (325, 2470), building=B)
room(S, '504.1ю', (325, 2735), building=B)
room(S, '504аю',  (445, 2635), building=B)
room(S, '503ю',   (730, 2425), building=B)
room(S, '503а.1ю', (940, 2685), building=B)
room(S, '503а.2ю', (1055, 2675), building=B)
room(S, '503аю',  (1030, 2820), building=B)
room(S, '503бю',  (1078, 2820), building=B)
room(S, '508ю',   (355, 2945), building=B)
room(S, '508аю',  (355, 3150), building=B)
# bottom bar
room(S, '510ю',   (800, 3220), building=B)
room(S, '512ю',   (1210, 3235), building=B)
room(S, '514ю',   (1410, 3200), building=B)
room(S, '514аю',  (1720, 3195), building=B)
room(S, '516ю',   (1915, 3195), building=B)
room(S, '518.1ю', (2025, 3185), building=B)
room(S, '518.2ю', (2280, 3180), building=B)
# middle-left / bottom-centre (506ю and 522ю are corridors -> junctions, not rooms)
room(S, '505ю',   (1320, 2715), point=(1487, 2882), access='door')
room(S, '507бю',  (1700, 2745), building=B)
room(S, '507аю',  (1915, 2695), building=B)
room(S, '507ю',   (1930, 2805), point=(1938, 2884), access='door')
room(S, '520ю',   (2555, 3010), building=B)
room(S, '511ю',   (2320, 2470), building=B)
room(S, '513ю',   (2620, 1910), building=B)
room(S, '515ю',   (2830, 1560), building=B)
room(S, '517ю',   (3085, 1200), building=B)
# right (tower junction) block: printed WITHOUT «ю» — keep exact labels, access only on plan
room(S, '530б',   (3720, 1045), building=B)
room(S, '530а',   (3905, 1125), building=B)
room(S, '539',    (3810, 1475), building=B)

# stairs on 122 (no vertical edge to 120 without the 4th floor)
s_tip = stairs(S, 'tip', (650, 500), 'Особая лестница к 501ю и 502ю (у 501аю)')
s_corner = stairs(S, 'corner', (745, 2630), 'Лестница у 503аю (поворот крыла)')
s_bar = stairs(S, 'bar', (2140, 2700), 'Лестница у 507аю и 511ю')
s_right = stairs(S, 'right', (3380, 1150), 'Лестница в блоке у высотки')

# junctions: tip lobby + corridor system of the lower (502ю) end
lobby = junc(S, 'lobby', (420, 520))
h1t = junc(S, 'h1t', (545, 2390))   # top of vertical hall between 502аю / 503ю
h1m = junc(S, 'h1m', (545, 2680))   # vertical hall at 504аю
h1b = junc(S, 'h1b', (600, 2845))   # before doorway into 506ю (wall y≈2876)
c1a = junc(S, 'c1a', (640, 2955))   # corridor 506ю (left)
c1b = junc(S, 'c1b', (1160, 2955))  # corridor 506ю (middle)
c1c = junc(S, 'c1c', (1487, 2955))  # at 505ю
c1d = junc(S, 'c1d', (1690, 2955))  # at 507бю
c2a = junc(S, 'c2a', (1938, 2940))  # corridor 522ю (left, at 507ю)
c2b = junc(S, 'c2b', (2250, 2930))  # corridor 522ю (middle)
c2c = junc(S, 'c2c', (2440, 2930))  # corridor 522ю (right)

# --- confirmed thresholds / walk links ---
# 501 cluster: 501аю and 501вю open into the tip lobby; 501ю opens at the lobby's lower end
r = room  # noqa (documented below)
NODES[[n['id'] for n in NODES].index('p:122:501аю')].update(point=[342, 486], access='door')
NODES[[n['id'] for n in NODES].index('p:122:501вю')].update(point=[350, 674], access='door')
NODES[[n['id'] for n in NODES].index('p:122:501ю')].update(point=[690, 752], access='door')
walk('p:122:501аю', lobby)
walk('p:122:501вю', lobby, [[380, 650], [405, 580]])
# 501ю: actual opening at the right edge of the vestibule near the windows (x≈690,y≈752);
# approach goes through the hall to the right of the wall protrusion (484..506,718..768), not via 501вю
walk('p:122:501ю', lobby, [[640, 735], [560, 710], [480, 675], [430, 610]])
walk(s_tip, lobby, [[560, 498], [482, 504]])

# 502 cluster: corridor H1 -> 502аю (door at 458,2255) -> 502ю (door at 300,2200)
NODES[[n['id'] for n in NODES].index('p:122:502аю')].update(point=[457, 2250], access='door')
NODES[[n['id'] for n in NODES].index('p:122:502ю')].update(point=[300, 2197], access='door')
walk('p:122:502аю', h1t, [[475, 2270], [500, 2340]])
walk('p:122:502ю', 'p:122:502аю')
# 503ю door (left wall) and 504аю door (corridor wall)
NODES[[n['id'] for n in NODES].index('p:122:503ю')].update(point=[616, 2428], access='door')
NODES[[n['id'] for n in NODES].index('p:122:504аю')].update(point=[480, 2631], access='door')
walk('p:122:503ю', h1t)
walk('p:122:504аю', h1m, [[500, 2640], [520, 2665]])

# corridors (open floor, no classrooms crossed)
walk(h1t, h1m, [[545, 2535]])
walk(h1m, h1b, [[550, 2750], [555, 2800]])
walk(h1b, c1a, [[608, 2876], [612, 2940]])
walk(c1a, c1b, [[900, 2955]])
walk(c1b, c1c)
walk(c1c, c1d)
walk(c1d, c2a, [[1800, 2945]])
walk(c2a, c2b, [[2080, 2935]])
walk(c2b, c2c)
# 505ю, 507бю, 507ю doors onto the corridor
walk('p:122:505ю', c1c)
walk('p:122:507ю', c2a)

# ============================== SHEET 120 (building 22, 3 этаж) ==============================
S = 120; B = 22
# Old BTI inventory plan: inventory numbers 1..72 + areas are NOT classrooms -> no room nodes.
# p3: точки лестниц по новым осям .studio/nav-ref/p3/drawing.md
# (А — площадка P(122,810) базиса P(a,t) торца А; Б — нижняя площадка; В — нижняя площадка;
#  I — ровная площадка рядом с маршами; шов с высоткой [3954,1570] в links остаётся guide).
stairs(S, 'tip', (496.7, 803.7), 'Лестница А в торце крыла (3 этаж)')
stairs(S, 'corner', (645, 2888), 'Лестница Б на повороте крыла (3 этаж)')
stairs(S, 'bar', (2170, 2813), 'Лестница В в нижней галерее (3 этаж)')
stairs(S, 'right', (3518, 1454), 'Лестница I в блоке у высотки (3 этаж)')

DOC = {"nodes": NODES, "edges": EDGES}

def validate(doc):
    ids = [n['id'] for n in doc['nodes']]
    assert len(ids) == len(set(ids)), 'duplicate ids'
    idset = set(ids)
    for n in doc['nodes']:
        assert ' ' not in n['id']
        assert n['sheet'] in (120, 122)
        if n['kind'] == 'room':
            assert 'center' in n and isinstance(n['building'], int)
            assert n['access'] in ('door', 'plan')
            if n['access'] == 'plan':
                assert n['point'] == n['center']
    for e in doc['edges']:
        assert e['a'] in idset and e['b'] in idset, e
        assert e['kind'] in ('walk', 'stairs', 'lift')
        assert all(isinstance(p, list) and len(p) == 2 for p in e.get('via', []))
        if e['kind'] == 'stairs':
            assert e.get('text') and e.get('back')
    sheet = {n['id']: n['sheet'] for n in doc['nodes']}
    for e in doc['edges']:
        assert sheet[e['a']] == sheet[e['b']], 'cross-sheet edge without vertical proof: %r' % e
    # no 120<->122 edge, no rooms on 120
    assert not any(e['kind'] == 'stairs' for e in doc['edges']), 'no vertical edge yet (4 этаж не обходим)'
    assert not any(n['sheet'] == 120 and n['kind'] == 'room' for n in doc['nodes'])
    # excluded corridor-like labels are not rooms
    labels = {n.get('label') for n in doc['nodes'] if n['kind'] == 'room'}
    for bad in ('506ю', '522ю', '500а.6ю', '517аю', '518ю'):
        assert bad not in labels, bad

if __name__ == '__main__':
    validate(DOC)
    with open(OUT, 'w', encoding='utf-8') as f:
        json.dump(DOC, f, ensure_ascii=False, indent=1)
    print('wrote', OUT, len(NODES), 'nodes', len(EDGES), 'edges')
