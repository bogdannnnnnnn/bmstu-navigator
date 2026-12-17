#!/usr/bin/env python3
"""Routing helper data for ULK 97/99: corridor spines, stair connections from both
corridors, and per-room door/center points usable for path building.

Writes .studio/atlas/ulk/routing.json (coordinates in native webp px of each sheet).
"""
import json
import math
import os

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, '..', '..', '..', '..'))
INT = os.path.join(ROOT, 'navigator', 'public', 'interiors')
STUDIO = os.path.join(ROOT, '.studio', 'atlas', 'ulk')

STAIR_LINKS = {
    97: [
        {'stair': 'P', 'hall_point': [370, 300], 'corridor': 'west (55)', 'corridor_point': [250, 537],
         'via': [[400, 500], [410, 390], [370, 345]], 'note': 'западный коридор 55 -> проход -> холл 52 -> 51 -> лестница P'},
        {'stair': 'O', 'hall_point': [900, 400], 'corridor': 'main', 'corridor_point': [900, 539],
         'via': [[900, 500]], 'note': 'основной коридор -> зал 61 -> лестничная клетка O'},
        {'stair': 'H', 'hall_point': [1130, 400], 'corridor': 'main', 'corridor_point': [1130, 539],
         'via': [[1130, 500]], 'note': 'основной коридор -> зал 61 -> лестничная клетка H'},
        {'stair': 'H-mid', 'hall_point': [2055, 320], 'corridor': 'main', 'corridor_point': [2055, 539],
         'via': [[2055, 490], [2055, 430]], 'note': 'основной коридор -> зал 73 -> площадка между 69/72 -> лестница'},
        {'stair': 'D', 'hall_point': [2970, 400], 'corridor': 'main', 'corridor_point': [2700, 539],
         'via': [[2900, 520], [2960, 460]], 'note': 'основной коридор -> холл 22 -> лестничная клетка D'},
        {'stair': 'E', 'hall_point': [3165, 400], 'corridor': 'main', 'corridor_point': [2860, 539],
         'via': [[3200, 520]], 'note': 'основной коридор -> холл 22 -> лестничная клетка E'},
        {'stair': 'K', 'hall_point': [3720, 300], 'corridor': 'east/bypass', 'corridor_point': [3800, 540],
         'via': [[3720, 480], [3702, 375]], 'note': 'восточный коридор (y540) / обход 12 -> холл 12 -> блок K -> лестница'},
    ],
    99: [
        {'stair': 'P', 'hall_point': [370, 302], 'corridor': 'west (52)', 'corridor_point': [250, 539],
         'via': [[415, 500], [415, 425], [420, 373]], 'note': 'западный коридор 52 -> проход -> 49 -> 48 -> лестница P'},
        {'stair': 'O', 'hall_point': [900, 400], 'corridor': 'main', 'corridor_point': [900, 540],
         'via': [[900, 500]], 'note': 'основной коридор -> зал 58 -> лестничная клетка O'},
        {'stair': 'H', 'hall_point': [1130, 400], 'corridor': 'main', 'corridor_point': [1130, 540],
         'via': [[1130, 500]], 'note': 'основной коридор -> зал 58 -> лестничная клетка H'},
        {'stair': 'H-mid', 'hall_point': [2065, 322], 'corridor': 'main', 'corridor_point': [2065, 540],
         'via': [[2065, 495], [2065, 430]], 'note': 'основной коридор -> зал 71 -> площадка -> лестница'},
        {'stair': 'D', 'hall_point': [2970, 400], 'corridor': 'main', 'corridor_point': [2700, 540],
         'via': [[2900, 520], [2960, 460]], 'note': 'основной коридор -> холл 22 -> лестничная клетка D'},
        {'stair': 'E', 'hall_point': [3165, 400], 'corridor': 'main', 'corridor_point': [2860, 540],
         'via': [[3200, 520]], 'note': 'основной коридор -> холл 22 -> лестничная клетка E'},
        {'stair': 'K', 'hall_point': [3720, 300], 'corridor': 'east/bypass', 'corridor_point': [3800, 540],
         'via': [[3720, 480], [3702, 375]], 'note': 'восточный коридор (y540) / обход 12 -> холл 12 -> блок K -> лестница'},
    ],
}

CORRIDORS = {
    97: {
        'west': {'y': 537, 'points': [[110, 537], [250, 537], [400, 537]], 'note': 'коридор 55 (западное крыло)'},
        'main': {'y': 539, 'points': [[900, 539], [1050, 539], [1250, 539], [1500, 539], [1800, 539],
                                       [2050, 539], [2300, 539], [2550, 539], [2800, 539]],
                 'note': 'непрерывный основной коридор (y 518..560), включая зал 73 и 22'},
        'bypass': {'y': 677, 'points': [[3200, 677], [3350, 677], [3500, 677], [3650, 677], [3720, 677]],
                   'note': 'обход 2-го света 744(844) с нижней стороны (в составе холла 12)'},
        'east': {'y': 540, 'points': [[3780, 540], [3900, 540], [4000, 540]],
                 'note': 'восточный коридор между 848/850 и 847/849'},
    },
    99: {
        'west': {'y': 539, 'points': [[110, 539], [250, 539], [400, 539]], 'note': 'коридор 52 (западное крыло)'},
        'main': {'y': 540, 'points': [[900, 540], [1050, 540], [1250, 540], [1500, 540], [1800, 540],
                                       [2050, 540], [2300, 540], [2550, 540], [2800, 540]],
                 'note': 'непрерывный основной коридор (y 519..561.5), включая залы 71 и 22'},
        'bypass': {'y': 677, 'points': [[3200, 677], [3350, 677], [3500, 677], [3650, 677], [3720, 677]],
                   'note': 'обход 2-го света 944(1044) с нижней стороны (в составе холла 12)'},
        'east': {'y': 540, 'points': [[3780, 540], [3900, 540], [4000, 540]],
                 'note': 'восточный коридор между 1048/1050 и 1047/1049'},
    },
}


def dist_seg(px, py, ax, ay, bx, by):
    dx, dy = bx - ax, by - ay
    L2 = dx * dx + dy * dy
    if L2 < 1e-12:
        return math.hypot(px - ax, py - ay)
    t = max(0.0, min(1.0, ((px - ax) * dx + (py - ay) * dy) / L2))
    return math.hypot(px - (ax + t * dx), py - (ay + t * dy))


def room_doors(doc):
    out = {}
    spine = CORRIDORS[doc['id']]['main']['points']
    for r in doc['rooms']:
        nm = r['name']
        if not nm:
            continue
        cx, cy = r['center']
        poly = r['polygon']
        best = None
        for seg in doc['doors']:
            mx, my = (seg[0] + seg[2]) / 2.0, (seg[1] + seg[3]) / 2.0
            d = min(dist_seg(mx, my, poly[k][0], poly[k][1], poly[(k + 1) % len(poly)][0], poly[(k + 1) % len(poly)][1])
                    for k in range(len(poly)))
            if d <= 13.0:
                # distance from room centre to door midpoint
                dd = math.hypot(mx - cx, my - cy)
                if best is None or dd < best[0]:
                    best = (dd, [round(mx, 1), round(my, 1)])
        entry = {'center': r['center'], 'door': best[1] if best else None}
        if best:
            # nearest main-corridor spine point at the same x (round to available list / interpolate)
            mx, my = best[1]
            # corridor y at this x: main corridor 539/540, west wing 537/539, bypass 677
            f = doc['id']
            if mx < 445:
                cy_cor = 537.0 if f == 97 else 539.0
            elif mx > 3256:
                cy_cor = 677.0 if my > 600 else 540.0
            else:
                cy_cor = 539.0 if f == 97 else 540.0
            entry['corridor_point'] = [round(mx, 1), cy_cor]
        out[nm] = entry
    return out


def main():
    res = {}
    for lid in (97, 99):
        doc = json.load(open(os.path.join(INT, f'{lid}.json'), encoding='utf-8'))
        res[str(lid)] = {
            'id': lid, 'size': [doc['w'], doc['h']], 'unit': doc['unit'],
            'corridors': CORRIDORS[lid],
            'stair_links': STAIR_LINKS[lid],
            'stairs': [{'center': [round(sum(p[0] for p in st['polygon']) / 4.0, 1),
                                   round(sum(p[1] for p in st['polygon']) / 4.0, 1)],
                        'steps': st['steps']} for st in doc['stairs']],
            'rooms': room_doors(doc),
        }
    os.makedirs(STUDIO, exist_ok=True)
    out = os.path.join(STUDIO, 'routing.json')
    json.dump(res, open(out, 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
    print('wrote', out)
    for lid in ('97', '99'):
        r = res[lid]
        print(f'  {lid}: corridors={list(r["corridors"])} stair_links={len(r["stair_links"])} '
              f'rooms={len(r["rooms"])} with_door={sum(1 for v in r["rooms"].values() if v["door"])}')
    # quick check of key rooms
    for lid, nm in (('97', '822'), ('99', '1015')):
        print(' ', lid, nm, res[lid]['rooms'].get(nm))


if __name__ == '__main__':
    main()
