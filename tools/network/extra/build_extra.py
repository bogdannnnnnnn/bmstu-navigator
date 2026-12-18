#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Build navigator/public/network/extra.json — layer `extra` (GUK wings 106/104/119/122).

Contract: .studio/nav-ref/p2/contract.md (section extra).
- New nodes: junctions with prefix `j:<sheet>:ex-...` (plus only service ids).
- Edges: walk only (no vertical changes: stairs/lifts/exit/guide/gap are NOT touched).
- patches: confirmed door thresholds for existing tower room nodes:
  106: 294, 292, 290; 104: 394, 390; 119: 215ю.
- Existing tower junction ids and stair ids are used as anchors:
  s:106:G, s:104:G, s:119:arc, s:122:right, s:122:corner, s:122:bar;
  corridor axes already digitised in tower (j:106:cg*, j:106:low*, j:106:275*,
  j:104:cg*, j:104:sg*, j:104:cor26*, j:119:c*, j:122:c1*/c2*).
- links layer attaches from the high-rise/palace side to s:106:G, s:104:G,
  s:119:arc, s:122:right (see .studio/qa/navigator/p2/extra/REPORT.md).

Run: .studio/atlas/venv/bin/python navigator/tools/network/extra/build_extra.py
"""
import json
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.dirname(HERE))))
NET = os.path.join(ROOT, 'navigator', 'public', 'network')
OUT = os.path.join(NET, 'extra.json')
TOWER = os.path.join(NET, 'tower.json')
ATLAS = os.path.join(ROOT, 'navigator', 'public', 'atlas')

SHEETS = (106, 104, 119, 122)

NODES = []
EDGES = []
PATCHES = []


def junc(sheet, name, x, y):
    nid = f'j:{sheet}:ex-{name}'
    NODES.append({'id': nid, 'sheet': sheet, 'point': [x, y], 'kind': 'junction'})
    return nid


def walk(a, b, via=None):
    EDGES.append({'a': a, 'b': b, 'kind': 'walk', 'via': [[int(round(x)), int(round(y))] for x, y in (via or [])]})


# ---------------------------------------------------------------------------
# 106 · 2 этаж северного крыла (building 21)
# ---------------------------------------------------------------------------
# s:106:G -> hall 59 (opening in stair G left wall at y~1652..1680) -> door tick
# x=383 in hall bottom wall (y~1890..1920) -> corridor cg0.
walk('s:106:G', 'j:106:cg0',
     [[620, 1663], [555, 1665], [495, 1712], [482, 1840], [405, 1882], [383, 1908], [383, 1975]])

# arc end cg5 -> turn around stair V -> bottom corridor lowA (turn at the start of far corridors)
walk('j:106:cg5', 'j:106:lowA',
     [[1508, 3010], [1513, 3090], [1516, 3170], [1520, 3222], [1585, 3268], [1700, 3268]])

# right wing: lowE -> junction with vertical corridor 275 -> through lift hall 45 -> 275c
j106_rj = junc(106, 'rjunc', 3652, 3268)
walk('j:106:lowE', j106_rj, [[3420, 3268], [3560, 3268]])
walk(j106_rj, 'j:106:275c',
     [[3652, 3180], [3650, 3080], [3650, 3010], [3652, 2950], [3655, 2880], [3658, 2780], [3660, 2700], [3662, 2620]])

# confirmed thresholds 294 / 292 (on the arc corridor wall), 290 stays as in tower
PATCHES += [
    {'id': 'p:106:294', 'access': 'door', 'point': [858, 1920]},
    {'id': 'p:106:292', 'access': 'door', 'point': [1165, 2048]},
    {'id': 'p:106:290', 'access': 'door', 'point': [1297, 2163]},
]
j106_294 = junc(106, 'd294', 860, 2010)   # on cg0-cg1 axis
j106_292 = junc(106, 'd292', 1097, 2119)  # perpendicular foot on corridor axis
walk('p:106:294', j106_294, [])
walk('p:106:292', j106_292, [])
walk('j:106:cg0', j106_294, [[560, 1992], [680, 1992], [780, 2000]])
walk(j106_294, j106_292, [[930, 2028], [1000, 2060]])
walk(j106_292, 'j:106:cg1', [[1148, 2150], [1208, 2200]])

# ---------------------------------------------------------------------------
# 104 · 3 этаж северного крыла (building 21)
# ---------------------------------------------------------------------------
# s:104:G -> hall 72 -> door tick x=383 -> corridor cg0 (curved gallery)
walk('s:104:G', 'j:104:cg0',
     [[625, 1660], [555, 1662], [495, 1710], [482, 1840], [405, 1882], [383, 1908], [383, 1975]])

# straight gallery (sg) - vertical corridor 26 - lift hall 54 - corridor top at stair A
j104_rj = junc(104, 'rjunc', 3662, 3265)
j104_top = junc(104, 'c26top', 3662, 790)
walk('j:104:sg12', j104_rj, [])
walk(j104_rj, 'j:104:cor26c',
     [[3660, 3180], [3658, 3080], [3658, 3000], [3660, 2900], [3662, 2780], [3662, 2680]])
walk('j:104:cor26a', j104_top,
     [[3662, 2000], [3662, 1850], [3662, 1700], [3662, 1550], [3662, 1400], [3662, 1250], [3662, 1100], [3662, 950]])
# corridor 26 top turns to stair A (north end of the wing)
walk('s:104:A', j104_top, [[3460, 700], [3515, 748], [3580, 764], [3635, 782]])

PATCHES += [
    {'id': 'p:104:394', 'access': 'door', 'point': [876, 1927]},
    {'id': 'p:104:390', 'access': 'door', 'point': [1175, 2058]},
]

# ---------------------------------------------------------------------------
# 119 · 2 этаж южного крыла (building 22)
# ---------------------------------------------------------------------------
# c5 -> corner turn (x~2372) -> arc corridor (white band between the room-side
# wall with door ticks and the courtyard row of windows) -> up into s:119:arc.
# NO cut through 227ю: the corridor stays in the band and enters the stair
# through its bottom-left corner opening (x~3288..3310, y~1694..1720).
j119_turn = junc(119, 'turn', 2372, 3078)
j119_221 = junc(119, 'd221', 2535, 2550)   # corridor axis near 221аю door
j119_215 = junc(119, 'd215', 2695, 2250)   # corridor axis near 215ю door
j119_217 = junc(119, 'd217', 2816, 2100)   # corridor axis near 217ю door
j119_219 = junc(119, 'd219', 2912, 2000)   # corridor axis near 219ю door
j119_227 = junc(119, 'd227', 3200, 1873)   # corridor axis near 227ю door
j119_223 = junc(119, 'd223', 3260, 1854)   # corridor axis near 223ю door
walk('j:119:c5', j119_turn, [[2200, 3086], [2320, 3084]])
walk(j119_turn, j119_221,
     [[2372, 3000], [2372, 2900], [2372, 2820], [2378, 2760], [2390, 2700], [2392, 2630],
      [2418, 2596], [2478, 2574]])
walk(j119_221, j119_215,
     [[2565, 2525], [2579, 2500], [2596, 2450], [2615, 2400], [2637, 2350], [2664, 2300]])
walk(j119_215, j119_217, [[2732, 2200], [2768, 2150]])
walk(j119_217, j119_219, [[2876, 2050]])
walk(j119_219, j119_227,
     [[2962, 1975], [3018, 1955], [3070, 1932], [3140, 1898]])
walk(j119_227, j119_223, [[3255, 1855]])
walk(j119_223, 's:119:arc',
     [[3290, 1845], [3298, 1815], [3300, 1785], [3300, 1750], [3306, 1724], [3318, 1698],
      [3340, 1665], [3360, 1630], [3380, 1580], [3392, 1545]])

# thresholds on the room-side corridor wall (confirmed door ticks)
PATCHES += [
    {'id': 'p:119:215ю', 'access': 'door', 'point': [2628, 2190]},
    {'id': 'p:119:217ю', 'access': 'door', 'point': [2751, 2039]},
    {'id': 'p:119:219ю', 'access': 'door', 'point': [2862, 1942]},
    {'id': 'p:119:221аю', 'access': 'door', 'point': [2561, 2605]},
    {'id': 'p:119:223ю', 'access': 'door', 'point': [3320, 1837]},
    {'id': 'p:119:227ю', 'access': 'door', 'point': [3196, 1753]},
]
walk('p:119:215ю', j119_215, [])
walk('p:119:217ю', j119_217, [])
walk('p:119:219ю', j119_219, [])
walk('p:119:221аю', j119_221, [])
walk('p:119:223ю', j119_223, [])
walk('p:119:227ю', j119_227, [])

# ---------------------------------------------------------------------------
# 122 · 5 этаж южного крыла (building 22)
# ---------------------------------------------------------------------------
# s:122:corner -> main corridor 506ю (stair block bottom open into corridor)
walk('s:122:corner', 'j:122:c1a', [[720, 2740], [735, 2860], [745, 2935], [700, 2955]])

# s:122:bar -> lobby -> main corridor 522ю (opening in top wall x~2031..2483)
j122_bar = junc(122, 'bar', 2160, 2958)
walk('s:122:bar', j122_bar, [[2150, 2740], [2165, 2790], [2170, 2870], [2168, 2925]])
walk(j122_bar, 'j:122:c2b', [])

# 513ю: the only entrance [2568,2413] — from the small tambour (x2560,y2500),
# reached by 3 steps from the 522ю/bar side. NO transit through 513ю.
j122_513f = junc(122, 'f513', 2558, 2958)   # on the 522ю corridor axis (foot)
j122_513t = junc(122, 't513', 2560, 2505)   # tambour below 513ю
walk(j122_bar, j122_513f, [[2300, 2958], [2400, 2958], [2500, 2960]])
walk(j122_513f, 'j:122:c2c', [[2500, 2948], [2465, 2940]])
walk(j122_513f, j122_513t,
     [[2558, 2880], [2558, 2780], [2558, 2680], [2558, 2625], [2560, 2598], [2560, 2545]])
PATCHES.append({'id': 'p:122:513ю', 'access': 'door', 'point': [2568, 2413]})
walk('p:122:513ю', j122_513t, [[2565, 2440]])

# 515ю: the only entrance [3191,1548] — from the small tambour near 517ю / s:122:right.
# From the stair along its own side (NOT through 517ю) to (3320,1569) and through
# the real threshold [3321,1532].
j122_515 = junc(122, 'tamb515', 3320, 1569)
walk('s:122:right', j122_515,
     [[3322, 1130], [3316, 1220], [3308, 1310], [3298, 1365], [3302, 1440], [3321, 1532], [3324, 1555]])
PATCHES.append({'id': 'p:122:515ю', 'access': 'door', 'point': [3191, 1548]})
walk('p:122:515ю', j122_515, [[3235, 1558]])

# 122 arc: NO walk along 515ю/513ю/511ю — the arc is closed; there is no
# confirmed corridor there. links handles vertical/4th floor detours.

# ---------------------------------------------------------------------------
# 102 · north5 module (prepared separately, connected as is — do not rewrite)
# ---------------------------------------------------------------------------
if HERE not in sys.path:
    sys.path.insert(0, HERE)
import north5  # noqa: E402

N5 = north5.build_north5()
NODES += N5['nodes']
EDGES += N5['edges']
PATCHES += N5['patches']
REMOVE = N5['removeEdges']

DOC = {'nodes': NODES, 'edges': EDGES, 'patches': PATCHES, 'removeEdges': REMOVE}

# Door/tick crossing points allowed for the raster wall check (inside walls on the plan).
DOOR_CROSS = {
    ('s:106:G', 'j:106:cg0'): [(383, 1908)],
    ('s:104:G', 'j:104:cg0'): [(383, 1908)],
}


def _sheet_sizes():
    idx = json.load(open(os.path.join(ATLAS, 'index.json'), encoding='utf-8'))
    return {l['id']: (l['w'], l['h']) for b in idx['buildings'] for l in b['levels']}


def validate(doc):
    sizes = _sheet_sizes()
    tower = json.load(open(TOWER, encoding='utf-8'))
    tids = {n['id'] for n in tower['nodes']}
    own = {n['id'] for n in doc['nodes']}
    assert len(own) == len(doc['nodes']), 'duplicate node ids'
    assert not (own & tids), 'own ids collide with tower'
    for n in doc['nodes']:
        ok_prefix = n['id'].startswith(f'j:{n["sheet"]}:ex-') or n['id'].startswith('j:102:n5-')
        assert ok_prefix, n['id']
        w, h = sizes[n['sheet']]
        x, y = n['point']
        assert n['sheet'] in (SHEETS + (102,)) and 0 <= x <= w and 0 <= y <= h, n
        assert n['kind'] == 'junction'
    for p in doc['patches']:
        assert p['id'] in tids, p
        sh = int(p['id'].split(':')[1])
        assert sh in (SHEETS + (102,))
        w, h = sizes[sh]
        x, y = p['point']
        assert 0 <= x <= w and 0 <= y <= h, p
        if 'access' in p:
            assert p['access'] == 'door', p
    tsheet = {n['id']: n['sheet'] for n in tower['nodes']}
    osheet = {n['id']: n['sheet'] for n in doc['nodes']}

    def sheet_of(nid):
        return osheet.get(nid, tsheet.get(nid))

    for e in doc['edges']:
        assert e['kind'] in ('walk', 'gap'), e
        for end in (e['a'], e['b']):
            assert end in own or end in tids, f'unknown endpoint {end}'
        for p in e.get('via', []):
            assert 0 <= p[0] <= 4096, e
        if e['kind'] == 'gap':
            assert sheet_of(e['a']) == 102 and sheet_of(e['b']) == 102, e
            assert e.get('text') and e.get('back'), e
            assert not e.get('via'), e
        else:
            assert sheet_of(e['a']) == sheet_of(e['b']), e
    assert doc['removeEdges'] == [['j:102:cg0', 'j:102:cg1']]
    return sizes, tower


def diagnose():
    """Raster check: report samples of extra walk polylines that touch ink (walls)."""
    try:
        from PIL import Image
    except Exception as exc:  # pragma: no cover
        print('PIL unavailable:', exc)
        return
    tower_nodes = {n['id']: n for n in json.load(open(TOWER, encoding='utf-8'))['nodes']}
    own_nodes = {n['id']: n for n in NODES}
    patches = {p['id']: p for p in PATCHES}

    def node_point(nid):
        if nid in own_nodes:
            return own_nodes[nid]['sheet'], own_nodes[nid]['point']
        n = tower_nodes[nid]
        if nid in patches:
            return n['sheet'], patches[nid]['point']
        return n['sheet'], n['point']

    imgs = {}
    bad_total = 0
    for e in EDGES:
        sa, pa = node_point(e['a'])
        sb, pb = node_point(e['b'])
        if sa == 102:
            continue  # north5 is verified by its own author; only extra's 106/104/119/122 are checked here
        if sa != sb:
            print('CROSS-SHEET', e['a'], e['b'])
            continue
        if sa not in imgs:
            imgs[sa] = Image.open(os.path.join(ATLAS, f'{sa}.webp')).convert('L')
        im = imgs[sa]
        W, H = im.size
        px = im.load()
        pts = [tuple(pa)] + [tuple(q) for q in e.get('via', [])] + [tuple(pb)]
        allow = list(DOOR_CROSS.get((e['a'], e['b']), [])) + list(DOOR_CROSS.get((e['b'], e['a']), []))
        patch_pts = [tuple(p['point']) for p in PATCHES]
        # also allow door threshold points themselves (ends of room approach edges)
        hits = []

        def near(pt, arr, r):
            return any((pt[0] - q[0]) ** 2 + (pt[1] - q[1]) ** 2 <= r * r for q in arr)

        for (x1, y1), (x2, y2) in zip(pts, pts[1:]):
            L = max(1, int(((x2 - x1) ** 2 + (y2 - y1) ** 2) ** 0.5))
            for k in range(0, L + 1, 3):
                t = k / L
                x, y = x1 + (x2 - x1) * t, y1 + (y2 - y1) * t
                if near((x, y), [pts[0], pts[-1]], 13) or near((x, y), allow, 17):
                    continue
                if near((x, y), patch_pts, 15):
                    continue
                ink = False
                for dx in (-2, -1, 0, 1, 2):
                    for dy in (-2, -1, 0, 1, 2):
                        xx, yy = int(x + dx), int(y + dy)
                        if 0 <= xx < W and 0 <= yy < H and px[xx, yy] < 150:
                            ink = True
                            break
                    if ink:
                        break
                if ink:
                    hits.append((int(x), int(y)))
        # cluster hits
        cl = []
        for h in hits:
            if not cl or (h[0] - cl[-1][-1][0]) ** 2 + (h[1] - cl[-1][-1][1]) ** 2 > 400:
                cl.append([h])
            else:
                cl[-1].append(h)
        if cl:
            bad_total += len(cl)
            print(f'HIT {e["a"]} <-> {e["b"]}:', [c[0] for c in cl])
    print('diagnose done; hit clusters:', bad_total)


def main():
    sizes, tower = validate(DOC)
    with open(OUT, 'w', encoding='utf-8') as f:
        json.dump(DOC, f, ensure_ascii=False, indent=1)
    door_rooms = sorted({p['id'] for p in PATCHES
                         if 'access' in p and tower_nodes_is_room(tower, p['id'])})
    print(f'wrote {OUT}: nodes={len(NODES)} edges={len(EDGES)} patches={len(PATCHES)} '
          f'rooms_with_door_patch={len(door_rooms)} removeEdges={len(DOC["removeEdges"])}')
    print('door rooms:', ', '.join(door_rooms))
    if '--diag' in sys.argv:
        diagnose()


def tower_nodes_is_room(tower, nid):
    for n in tower['nodes']:
        if n['id'] == nid:
            return n.get('kind') == 'room'
    return False


if __name__ == '__main__':
    main()
