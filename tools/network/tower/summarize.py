#!/usr/bin/env python3
"""Dry summary + control paths for the tower network -> .studio/qa/navigator/p5/tower/SUMMARY.md."""
import collections
import json
import os

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.dirname(HERE))))
NET = os.path.join(ROOT, 'navigator', 'public', 'network', 'tower.json')
OUT_DIR = os.path.join(ROOT, '.studio', 'qa', 'navigator', 'p5', 'tower')
OUT = os.path.join(OUT_DIR, 'SUMMARY.md')
CHECKS = os.path.join(OUT_DIR, 'checks.json')
FLOOR = {75: '1', 76: '2', 77: '3', 79: '5', 80: '6', 81: '7', 82: '8', 83: '9',
         84: '10', 85: '11', 86: '12', 87: '13 (техэтаж)',
         67: '2 (Клубный корпус, POI)',
         118: '1 (южное крыло)', 119: '2 (южное крыло)', 120: '3 (южное крыло, только лестницы)',
         122: '5 (южное крыло)',
         109: '1 (северное крыло)', 106: '2 (северное крыло)', 104: '3 (северное крыло)',
         102: '5 (северное крыло)'}
SIDE = {'left': 'Б', 'right': 'В'}
# measured door ticks on the corridor wall y=651 (webp coords of each sheet)
THRESHOLD = {
    79: {'left': 784, 'right': 2537}, 80: {'left': 784, 'right': 2536},
    81: {'left': 784, 'right': 2536}, 82: {'left': 784, 'right': 2536},
    83: {'left': 784, 'right': 2535}, 84: {'left': 423, 'right': 2175},
    85: {'left': 423, 'right': 2175}, 86: {'left': 395, 'right': 2172},
}


def bfs(doc, start, goal, kinds=None):
    g = collections.defaultdict(list)
    for e in doc['edges']:
        g[e['a']].append((e['b'], e, 'fwd'))
        g[e['b']].append((e['a'], e, 'rev'))
    q = collections.deque([start])
    prev = {start: None}
    while q:
        u = q.popleft()
        if u == goal:
            break
        for v, e, d in g[u]:
            if kinds and e['kind'] not in kinds:
                continue
            if v not in prev:
                prev[v] = (u, e, d)
                q.append(v)
    if goal not in prev:
        return None
    out = []
    cur = goal
    while prev[cur] is not None:
        u, e, d = prev[cur]
        out.append((u, cur, e, d))
        cur = u
    return list(reversed(out))


def main():
    with open(NET, encoding='utf-8') as f:
        doc = json.load(f)
    nodes = {n['id']: n for n in doc['nodes']}
    edges = doc['edges']
    rooms = [n for n in doc['nodes'] if n['kind'] == 'room']
    door = [n for n in rooms if n.get('access') == 'door']
    plan = [n for n in rooms if n.get('access') == 'plan']
    checks = {'source': 'public/network/tower.json', 'routes': {}, 'vertical': {}}

    # side stairs 83 -> 86 both ways, both sides (walk + stairs only)
    for side in ('left', 'right'):
        p = bfs(doc, f's:83:{side}', f's:86:{side}', {'walk', 'stairs'})
        st = [] if not p else [(u, v) for u, v, e, _ in p if e['kind'] == 'stairs']
        checks['routes'][f'83_{side}_to_86_{side}'] = {
            'ok': p is not None and st == [(f's:{s}:{side}', f's:{s + 1}:{side}') for s in range(83, 86)],
            'stairs': [f'{u}->{v}' for u, v in st],
            'steps': 0 if not p else len(p),
        }
        pb = bfs(doc, f's:86:{side}', f's:83:{side}', {'walk', 'stairs'})
        checks['routes'][f'86_{side}_to_83_{side}'] = {'ok': pb is not None and len(pb) == (len(p) if p else 0)}

    # 84 = 10th floor: texts of stairs 83->84 / 84->85; lifts only up to 85
    e_83_84 = [e for e in edges if e['kind'] == 'stairs' and {e['a'], e['b']} == {'s:83:left', 's:84:left'}]
    e_84_85 = [e for e in edges if e['kind'] == 'stairs' and {e['a'], e['b']} == {'s:84:left', 's:85:left'}]
    checks['vertical'] = {
        'sheet84_is_10': bool(e_83_84 and 'с 9 на 10' in e_83_84[0]['text'] and 'с 10 на 9' in e_83_84[0]['back']),
        'sheet84_to_11': bool(e_84_85 and 'с 10 на 11' in e_84_85[0]['text']),
        'lift_nodes_86': sorted(n['id'] for n in doc['nodes'] if n['sheet'] == 86 and n['kind'] == 'lift'),
        'lift_edges_86': sum(1 for e in edges if e['kind'] == 'lift' and (
            nodes.get(e['a'], {}).get('sheet') == 86 or nodes.get(e['b'], {}).get('sheet') == 86)),
        'lift_75_to_85': all(bfs(doc, f'l:75:{s}', f'l:85:{s}', {'lift'}) is not None for s in ('left', 'right')),
        's87_edges': sum(1 for e in edges if 's:87:left' in (e['a'], e['b'])),
    }
    checks['routes']['s78_main_to_b19'] = bfs(doc, 's:78:main', 'b:19') is not None
    checks['routes']['b19_to_s78_main'] = bfs(doc, 'b:19', 's:78:main') is not None

    # thresholds: walk edge from every side stair crosses y=651 at the measured tick
    thr = {}
    for sh in range(79, 87):
        thr[sh] = {}
        for side in ('left', 'right'):
            nid = f's:{sh}:{side}'
            we = [e for e in edges if e['kind'] == 'walk' and nid in (e['a'], e['b'])]
            ok = False
            if len(we) == 1:
                e = we[0]
                other = e['b'] if e['a'] == nid else e['a']
                ok = bool(e.get('via') and e['via'][-1] == [THRESHOLD[sh][side], 651]
                          and nodes[other]['point'][0] == THRESHOLD[sh][side])
            thr[sh][side] = {'x': THRESHOLD[sh][side], 'ok': ok}
    checks['thresholds'] = thr

    # wings preservation (current local sources were merged by build_tower.py)
    wing_stat = {}
    for fn in ('wings.json', 'wings_south.json', 'wings_north.json'):
        fp = os.path.join(HERE, fn)
        with open(fp, encoding='utf-8') as f:
            w = json.load(f)
        src_ids = {n['id'] for n in w['nodes']}
        in_net = all(nid in nodes for nid in src_ids)
        south122 = sum(1 for n in w['nodes'] if n['sheet'] == 122 and n['kind'] == 'room')
        wing_stat[fn] = {'nodes': len(w['nodes']), 'edges': len(w['edges']), 'all_nodes_in_build': in_net,
                         'rooms_122': south122}
    checks['wings'] = wing_stat

    with open(os.path.join(OUT_DIR, 'build_report.json'), encoding='utf-8') as f:
        rep = json.load(f)
    ws = sorted({n['sheet'] for n in doc['nodes'] if n['sheet'] in {118, 119, 120, 122, 109, 106, 104, 102}})
    routes_ok = all(v.get('ok') for k, v in checks['routes'].items() if k[:2] in ('83', '86'))
    lift_ok = (not checks['vertical']['lift_nodes_86'] and checks['vertical']['lift_edges_86'] == 0
               and checks['vertical']['lift_75_to_85'] and checks['vertical']['sheet84_is_10']
               and checks['vertical']['sheet84_to_11'])
    thr_ok = all(v['ok'] for d in thr.values() for v in d.values())
    L = [
        '# tower · сводка p5 (сборка из tower.source.json + wings.json + wings_south.json + wings_north.json)',
        f'- Всего: узлов {len(doc["nodes"])}, рёбер {len(edges)}; комнат {len(rooms)}, door {len(door)}, plan {len(plan)}.',
        f'- Лестницы Б (левая) и В (правая): 79↔80↔81↔82↔83↔84↔85↔86 (5–12 этаж), вход из галереи через пороги y=651: '
        f'784/2535–2537 (79–83), 423/2175 (84–85), 395/2172 (86); проверка порогов: {"OK" if thr_ok else "FAIL"}.',
        f'- Лестницы 83↔86 по обеим сторонам (туда/обратно, только walk+stairs): {"OK" if routes_ok else "FAIL"}; '
        f'84 = 10 этаж (9→10→11 в текстах): {"OK" if checks["vertical"]["sheet84_is_10"] and checks["vertical"]["sheet84_to_11"] else "FAIL"}.',
        f'- Лифты: 75–77, 78 (внешние холлы l:78:lift_w/e), 79–85; на 86 узлов/рёбер лифта нет; l:75→l:85: {"OK" if lift_ok else "FAIL"}; '
        'работа лифта не проверялась. s:87:left без вертикальных рёбер (перехода 86↔87 нет).',
        f'- Контроль: s:78:main↔b:19: {"OK" if checks["routes"]["s78_main_to_b19"] and checks["routes"]["b19_to_s78_main"] else "FAIL"}.',
        f'- Крылья в сборке: листы {ws}; отброшено невалидных рёбер: {len(rep.get("dropped_edges", []))}. '
        f'wings.json {wing_stat["wings.json"]["nodes"]}/{wing_stat["wings.json"]["edges"]}, '
        f'wings_south.json {wing_stat["wings_south.json"]["nodes"]}/{wing_stat["wings_south.json"]["edges"]} '
        f'(122: комнат {wing_stat["wings_south.json"]["rooms_122"]}, все узлы в сборке: {wing_stat["wings_south.json"]["all_nodes_in_build"]}), '
        f'wings_north.json {wing_stat["wings_north.json"]["nodes"]}/{wing_stat["wings_north.json"]["edges"]}.',
        '- Источники: public/atlas/{79..86}.webp; .studio/nav-ref/p5/{level-10-12,level-arches,lift-equipment,tower-doors}.jpg; '
        'public/atlas/index.json (84 → «10»; источник: tools/atlas/build_atlas.py).',
        '- Ограничения: 86 — все комнаты access:"plan" (без порогов); 87 — техэтаж без перехода; лифты «по планам та же шахта; работа не проверялась».',
        f'- Подробные проверки: checks.json; отчёт сборки: build_report.json.',
    ]
    os.makedirs(OUT_DIR, exist_ok=True)
    with open(OUT, 'w', encoding='utf-8') as f:
        f.write('\n'.join(L) + '\n')
    with open(CHECKS, 'w', encoding='utf-8') as f:
        json.dump(checks, f, ensure_ascii=False, indent=1)
        f.write('\n')
    print('wrote', os.path.relpath(OUT, ROOT), 'routes_ok', routes_ok, 'lift_ok', lift_ok, 'thr_ok', thr_ok)
    if not (routes_ok and lift_ok and thr_ok):
        raise SystemExit(1)


if __name__ == '__main__':
    main()
