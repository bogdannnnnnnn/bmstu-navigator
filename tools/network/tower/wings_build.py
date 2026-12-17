#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Build wings.json for GUK tower wings (sheets 118,119,120,122 -> building 22;
109,106,104,102 -> building 21). Coordinates are pixels of navigator/public/atlas/<sheet>.webp."""
import json, os, sys

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, 'wings.json')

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

# ============================== SHEET 119 (building 22, 2 этаж) ==============================
S = 119; B = 22
# --- corridor junctions: left vertical arm + bottom horizontal arm ---
v1 = junc(S, 'v1', (428, 1100))
v2 = junc(S, 'v2', (455, 1500))
v3 = junc(S, 'v3', (470, 1800))
v4 = junc(S, 'v4', (487, 2100))
v5 = junc(S, 'v5', (510, 2400))
v6 = junc(S, 'v6', (524, 2600))
v7 = junc(S, 'v7', (545, 2870))
v8 = junc(S, 'v8', (560, 2990))
c0 = junc(S, 'c0', (590, 3072))
c1 = junc(S, 'c1', (900, 3072))
c2 = junc(S, 'c2', (1200, 3072))
c3 = junc(S, 'c3', (1500, 3072))
c4 = junc(S, 'c4', (1800, 3072))
c5 = junc(S, 'c5', (2050, 3072))
walk(v1, v2, [[442, 1300]])
walk(v2, v3, [[462, 1650]])
walk(v3, v4, [[478, 1950]])
walk(v4, v5, [[498, 2250]])
walk(v5, v6, [[517, 2500]])
walk(v6, v7, [[535, 2730]])
walk(v7, v8)
walk(v8, c0, [[575, 3030]])
walk(c0, c1)
walk(c1, c2)
walk(c2, c3)
walk(c3, c4)
walk(c4, c5)

# --- stairs ---
s_end = stairs(S, 'end', (620, 885), 'Лестница в торце крыла (у 200а.5ю)')
s_mid = stairs(S, 'mid', (775, 2795), 'Лестница у 207аю')
s_arc = stairs(S, 'arc', (3400, 1520), 'Лестница у примыкания к высотке (у 227ю)')
s_top = stairs(S, 'top', (3528, 180), 'Лестница в правом блоке у высотки')
walk(s_end, v1, [[575, 975], [440, 1020]])
walk(s_mid, v7, [[775, 2920], [650, 2925], [580, 2900]])

# --- left column rooms (doors on right wall facing vertical corridor) ---
r = room(S, '202ю', (215, 1110), (352, 1059), B, 'door')
walk(r, v1, [[425, 1059]])
r = room(S, '202аю', (245, 1620), (385, 1568), B, 'door')
walk(r, v2, [[462, 1568]])
r = room(S, '210ю', (285, 1840), (408, 1848), B, 'door')
walk(r, v3, [[473, 1848]])
r = room(S, '206аю', (290, 2065), (419, 2000), B, 'door')
walk(r, v4, [[487, 2000]])
room(S, '206б', (300, 2250), building=B)
r = room(S, '206ю', (270, 2440), (447, 2388), B, 'door')
walk(r, v5, [[508, 2388]])
r = room(S, '208ю', (310, 2700), (472, 2777), B, 'door')
walk(r, v6, [[528, 2777]])
room(S, '208аю', (320, 2870), building=B)
room(S, '212ю', (330, 3055), building=B)
room(S, '212аю', (330, 3225), building=B)
# --- right column rooms (doors on left wall facing vertical corridor) ---
r = room(S, '201вю', (620, 1110), (497, 1211), B, 'door')
walk(r, v1, [[434, 1211]])
r = room(S, '201бю', (630, 1375), (509, 1373), B, 'door')
walk(r, v2, [[449, 1373]])
r = room(S, '201аю', (635, 1465), (517, 1493), B, 'door')
walk(r, v2)
r = room(S, '201ю', (630, 1615), (531, 1679), B, 'door')
walk(r, v3, [[471, 1679]])
room(S, '203аю', (650, 1825), building=B)
r = room(S, '203ю', (650, 2060), (532, 1994), B, 'door')
walk(r, v4, [[490, 1994]])
r = room(S, '205ю', (710, 2385), (561, 2381), B, 'door')
walk(r, v5, [[515, 2381]])
room(S, '207ю', (700, 2600), building=B)
r = room(S, '207аю', (630, 2770), (626, 2872), B, 'door')
walk(r, v7, [[626, 2935], [590, 2915]])
room(S, '239.1ю', (920, 2775), building=B)
room(S, '239.2ю', (1020, 2775), building=B)
room(S, '239ю', (995, 2905), building=B)
room(S, '209аю', (1050, 2905), building=B)
# --- top cluster at end of left arm ---
for num, c in [('200а.1ю', (190, 715)), ('200а.2ю', (255, 590)), ('200а.3ю', (610, 580)),
               ('200а.4ю', (640, 705)), ('200а.5ю', (400, 725)), ('200аю', (510, 740))]:
    room(S, num, c, building=B)
# --- bottom horizontal arm: top row ---
r = room(S, '209ю', (1310, 2920), (1335, 3000), B, 'door')
walk(r, c2, [[1335, 3072]])
walk(r, c3, [[1335, 3072]])
r = room(S, '211.1ю', (1630, 2890), (1638, 3000), B, 'door')
walk(r, c3, [[1638, 3072]])
walk(r, c4, [[1638, 3072]])
r = room(S, '211ю', (1860, 2890), (1930, 3000), B, 'door')
walk(r, c4, [[1930, 3072]])
walk(r, c5, [[1930, 3072]])
room(S, '225аю', (2145, 2960), building=B)
room(S, '225ю', (2280, 2962), building=B)
# --- bottom horizontal arm: bottom row ---
r = room(S, '214ю', (595, 3270), (588, 3150), B, 'door')
walk(r, c0)
r = room(S, '216ю', (798, 3274), (845, 3150), B, 'door')
walk(r, c1, [[845, 3072]])
r = room(S, '216аю', (1017, 3279), (1021, 3150), B, 'door')
walk(r, c1, [[1021, 3072]])
r = room(S, '218ю', (1265, 3290), (1184, 3150), B, 'door')
walk(r, c2)
r = room(S, '220ю', (1485, 3195), (1470, 3150), B, 'door')
walk(r, c3)
room(S, '220аю', (1495, 3320), building=B)
r = room(S, '222ю', (1715, 3300), (1765, 3150), B, 'door')
walk(r, c4)
r = room(S, '222аю', (1875, 3300), (1896, 3150), B, 'door')
walk(r, c4)
room(S, '224ю', (2080, 3295), building=B)
room(S, '226ю', (2280, 3290), building=B)
# --- arc and right block (labels read from overview, no proven corridor path) ---
for num, c in [('213.1ю', (2205, 2641)), ('213.2ю', (2209, 2473)), ('213.3ю', (2321, 2427)),
               ('213ю', (2385, 2450)), ('221аю', (2523, 2695)), ('219ю', (2775, 1655)),
               ('217ю', (2440, 1800)), ('215ю', (2410, 2100)), ('227аю', (2962, 1485)),
               ('227ю', (3134, 1559)), ('223ю', (3465, 1600)), ('296', (3696, 1600)),
               ('296.1', (3900, 1600)), ('296а.2', (3487, 1032)), ('296а.3', (3715, 1056)),
               ('296а.1', (3506, 1175)), ('296а', (3682, 1235)), ('230ю', (2605, 2886)),
               ('228.4ю', (2623, 3095)), ('228.1ю', (2536, 3155)), ('228.2ю', (2523, 3295)),
               ('228.3ю', (2664, 3291))]:
    room(S, num, c, building=B)

# ============================== SHEET 118 (building 22, 1 этаж) ==============================
S = 118; B = 22
v1 = junc(S, 'v1', (531, 1150)); v2 = junc(S, 'v2', (531, 1500)); v3 = junc(S, 'v3', (531, 1800))
v4 = junc(S, 'v4', (531, 2100)); v5 = junc(S, 'v5', (531, 2400)); v6 = junc(S, 'v6', (531, 2700))
v7 = junc(S, 'v7', (545, 2900)); c0 = junc(S, 'c0', (600, 3020)); c1 = junc(S, 'c1', (900, 3020))
c2 = junc(S, 'c2', (1200, 3020)); c3 = junc(S, 'c3', (1500, 3020)); c4 = junc(S, 'c4', (1800, 3020))
c5 = junc(S, 'c5', (2100, 3020)); c6 = junc(S, 'c6', (2400, 3020)); c7 = junc(S, 'c7', (2620, 3020))
for a, b in [(v1,v2),(v2,v3),(v3,v4),(v4,v5),(v5,v6),(v6,v7),(v7,c0),(c0,c1),(c1,c2),(c2,c3),(c3,c4),(c4,c5),(c5,c6),(c6,c7)]:
    walk(a, b)
s_end = stairs(S, 'end', (660, 890), 'Лестница в торце крыла (у 100.1ю)')
s_mid = stairs(S, 'mid', (850, 2830), 'Лестница у 104ю')
s_arc = stairs(S, 'arc', (3400, 1450), 'Лестница у примыкания к высотке (у 192.4)')
s_top = stairs(S, 'top', (3520, 180), 'Лестница в правом блоке у высотки')
walk(s_end, v1, [[620, 970], [540, 1040]])
walk(s_mid, c1, [[800, 2975], [870, 3015]])
for num, c in [
 ('100.1ю',(300,1100)),('100.2ю',(260,1640)),('100.3ю',(450,1630)),('102.5аю',(235,1835)),
 ('102.5ю',(235,1955)),('102.4ю',(250,2250)),('105ю',(270,2720)),('104ю',(330,2890)),
 ('106ю',(240,3070)),('107ю',(270,3250)),
 ('100ю',(650,1130)),('100.6ю',(810,1130)),('100.4ю',(650,1560)),('100.5ю',(850,1580)),
 ('100.3аю',(560,1630)),('101ю',(880,1900)),('102ю',(670,2170)),('102.3ю',(590,2320)),('103ю',(650,2470)),
 ('122ю',(1190,2590)),('115.2ю',(1250,2830)),('115.1ю',(1650,2820)),('111ю',(2010,2940)),
 ('120ю',(2210,2845)),('120.1ю',(2240,2895)),
 ('109.1ю',(900,3060)),('109ю',(920,3300)),('108ю',(690,3270)),('110.1ю',(1060,3070)),
 ('110.2аю',(1250,3070)),('118ю',(1500,3220)),('119ю',(1350,3080)),('117ю',(1830,3230)),
 ('116ю',(2060,3230)),('114ю',(2240,3230)),('113ю',(2400,3230)),('112ю',(2570,3250)),
 ('112.2ю',(2640,3210)),('112.1ю',(2310,3010)),
 ('121.4ю',(2510,1900)),('121.3ю',(2450,2190)),('121.1ю',(2870,2240)),('121.2ю',(2440,2600)),
 ('121.2аю',(2830,2360)),('192.4',(2960,1740)),('192.3',(2980,1950)),('192.2',(3200,1815)),
 ('192.1',(3190,1760)),('191.1',(3520,1770)),('191',(3760,1780)),('189а',(3880,1790)),
 ('192.5',(3850,1440)),('194',(3420,980)),('194.4',(3800,640)),('194.3',(3790,760)),
 ('194.2а',(3800,860)),('194.2',(3780,975)),('194.1',(3780,1090))]:
    room(S, num, c, building=B)

DOC = {"nodes": NODES, "edges": EDGES}

def validate(doc):
    ids = [n['id'] for n in doc['nodes']]
    assert len(ids) == len(set(ids)), 'duplicate ids'
    idset = set(ids)
    for n in doc['nodes']:
        assert ' ' not in n['id']
        if n['kind'] == 'room':
            assert 'center' in n and isinstance(n['building'], int)
            assert n['access'] in ('door', 'plan')
    for e in doc['edges']:
        assert e['a'] in idset and e['b'] in idset, e
        assert e['kind'] == 'walk'
        for p in e.get('via', []):
            assert len(p) == 2
    # sheets allowed
    for n in doc['nodes']:
        assert n['sheet'] not in (121, 103)

if __name__ == '__main__':
    validate(DOC)
    with open(OUT, 'w', encoding='utf-8') as f:
        json.dump(DOC, f, ensure_ascii=False, indent=1)
    print('wrote', OUT, len(NODES), 'nodes', len(EDGES), 'edges')
