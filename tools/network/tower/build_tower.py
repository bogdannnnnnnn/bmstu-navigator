#!/usr/bin/env python3
"""Build navigator/public/network/tower.json from hand-authored sources.

Sources (all in this directory, merged by default):
  tower.source.json  -- tower floors 75-77, 79-87 (side stairs Б/В 79-86, lifts 75-85; + POI, external links)
  wings.json         -- south wing 118, 119 (building 22), approved
  wings_south.json   -- south wing 120 (stairs only, no rooms), 122 (building 22), approved
  wings_north.json   -- north wing 109, 106, 104, 102 (building 21)

Wing files are owned by other authors and are never modified here. While merging,
structurally invalid wing edges are dropped from the OUTPUT (and reported):
  * non-adjacent vertical edges (e.g. 3rd floor 104 -> 5th floor 102 without a
    landing on 4th floor 103);
  * cross-sheet walk/street/seam edges;
  * unknown endpoints / bad kinds / vertical edges without text+back / via on
    non-walk edges.
All other nodes and edges of the three wing files are preserved.

Coordinates are pixels of navigator/public/atlas/<sheet>.webp (x right, y down).
Only own nodes and explicitly agreed external IDs are allowed in edges:
  b:19 (street), s:78:main, l:78:lift_w, l:78:lift_e (guk),
  s:121:arc, s:103:arc (guk).
"""
import json
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.dirname(HERE))))
ATLAS_INDEX = os.path.join(ROOT, 'navigator', 'public', 'atlas', 'index.json')
OUT = os.path.join(ROOT, 'navigator', 'public', 'network', 'tower.json')
REPORT = os.path.join(ROOT, '.studio', 'qa', 'navigator', 'p5', 'tower', 'build_report.json')

WING_FILES = ['wings.json', 'wings_south.json', 'wings_north.json']
WING_SHEETS = {118, 119, 120, 122, 109, 106, 104, 102}

BUILDING_BY_SHEET = {75: 19, 76: 19, 77: 19, 79: 19, 80: 19, 81: 19, 82: 19, 83: 19,
                     84: 19, 85: 19, 86: 19, 87: 19, 67: 17, 78: 19,
                     118: 22, 119: 22, 120: 22, 121: 22, 122: 22,
                     109: 21, 106: 21, 104: 21, 103: 21, 102: 21}
EXTERNAL = {'b:19', 's:78:main', 's:121:arc', 's:103:arc', 'l:78:lift_w', 'l:78:lift_e'}
# floor number *within its building*: sheet IDs are not consecutive by floor!
FLOOR_BY_SHEET = {
    75: 1, 76: 2, 77: 3, 78: 4, 79: 5, 80: 6, 81: 7, 82: 8, 83: 9, 84: 10, 85: 11, 86: 12, 87: 13,
    109: 1, 106: 2, 104: 3, 103: 4, 102: 5,
    118: 1, 119: 2, 120: 3, 121: 4, 122: 5,
    67: 2,
}
NODE_KINDS = {'room', 'building', 'poi', 'junction', 'stairs', 'lift', 'entrance'}
EDGE_KINDS = {'walk', 'street', 'seam', 'stairs', 'lift', 'exit', 'guide', 'gap'}
VERTICAL = {'stairs', 'lift', 'exit', 'guide', 'gap'}
EXT_SHEET = {'s:78:main': 78, 'l:78:lift_w': 78, 'l:78:lift_e': 78, 's:121:arc': 121, 's:103:arc': 103}


def sheet_sizes():
    with open(ATLAS_INDEX, encoding='utf-8') as f:
        idx = json.load(f)
    sizes = {}
    for b in idx['buildings']:
        for l in b['levels']:
            sizes[l['id']] = (l['w'], l['h'])
    return sizes


def load(path):
    with open(path, encoding='utf-8') as f:
        return json.load(f)


def validate(doc, sizes):
    errs = []
    nodes, edges = doc.get('nodes', []), doc.get('edges', [])
    ids = {}
    for n in nodes:
        nid = n.get('id')
        if not nid or not isinstance(nid, str) or ' ' in nid:
            errs.append(f'bad node id: {nid!r}')
            continue
        if nid in ids:
            errs.append(f'duplicate node id: {nid}')
        ids[nid] = n
        sh = n.get('sheet')
        if sh not in sizes:
            errs.append(f'{nid}: unknown sheet {sh}')
            continue
        w, h = sizes[sh]
        for key in ('point', 'center'):
            if key in n:
                p = n[key]
                if not (isinstance(p, list) and len(p) == 2 and all(isinstance(v, (int, float)) for v in p)):
                    errs.append(f'{nid}: bad {key} {p!r}')
                elif not (0 <= p[0] <= w and 0 <= p[1] <= h):
                    errs.append(f'{nid}: {key} out of sheet {sh} bounds {w}x{h}: {p}')
        if n.get('kind') not in NODE_KINDS:
            errs.append(f'{nid}: bad kind {n.get("kind")!r}')
        if n.get('kind') == 'room':
            if 'center' not in n:
                errs.append(f'{nid}: room without center')
            if not isinstance(n.get('building'), int):
                errs.append(f'{nid}: room without numeric building')
            if n.get('building') != BUILDING_BY_SHEET.get(sh):
                errs.append(f'{nid}: building {n.get("building")} != expected {BUILDING_BY_SHEET.get(sh)} for sheet {sh}')
            if not n.get('label'):
                errs.append(f'{nid}: room without label')
        if 'building' in n and not isinstance(n['building'], int):
            errs.append(f'{nid}: building must be number')
    seen = set()
    for i, e in enumerate(edges):
        a, b = e.get('a'), e.get('b')
        if a == b:
            errs.append(f'edge {i}: self loop {a}')
        for end in (a, b):
            if end not in ids and end not in EXTERNAL:
                errs.append(f'edge {i}: unknown endpoint {end!r}')
        key = tuple(sorted([str(a), str(b)])) + (e.get('kind'),)
        if key in seen:
            errs.append(f'edge {i}: duplicate {a}<->{b} {e.get("kind")}')
        seen.add(key)
        k = e.get('kind')
        if k not in EDGE_KINDS:
            errs.append(f'edge {i}: bad kind {k!r}')
        if k in VERTICAL:
            if not e.get('text') or not e.get('back'):
                errs.append(f'edge {i} {a}<->{b} {k}: text/back required')
        if k in ('walk', 'street'):
            for p in (e.get('via') or []):
                if not (isinstance(p, list) and len(p) == 2):
                    errs.append(f'edge {i}: bad via point {p!r}')
                elif a in ids:
                    w, h = sizes[ids[a]['sheet']]
                    if not (0 <= p[0] <= w and 0 <= p[1] <= h):
                        errs.append(f'edge {i}: via {p} outside sheet {ids[a]["sheet"]}')
        if 'via' in e and k not in ('walk', 'street'):
            errs.append(f'edge {i}: via only allowed for walk/street')
        if a in ids and b in ids and k in ('walk', 'street', 'seam') and ids[a]['sheet'] != ids[b]['sheet']:
            errs.append(f'edge {i}: {k} between different sheets {ids[a]["sheet"]}/{ids[b]["sheet"]}')
        if k in ('stairs', 'lift'):
            sa = ids[a]['sheet'] if a in ids else EXT_SHEET.get(a)
            sb = ids[b]['sheet'] if b in ids else EXT_SHEET.get(b)
            if sa in FLOOR_BY_SHEET and sb in FLOOR_BY_SHEET:
                if BUILDING_BY_SHEET.get(sa) != BUILDING_BY_SHEET.get(sb):
                    errs.append(f'edge {i}: {k} between different buildings ({a}/{b})')
                elif abs(FLOOR_BY_SHEET[sa] - FLOOR_BY_SHEET[sb]) != 1:
                    errs.append(f'edge {i}: non-adjacent {k} ({a} sheet {sa} -> {b} sheet {sb}); no landing on intermediate floor')
    return errs


def sanitize_wing_edges(source, doc, node_by_id, sizes):
    """Drop structurally invalid edges from an external wing chunk (returns kept, dropped)."""
    kept, dropped = [], []
    for e in doc.get('edges', []):
        a, b, k = e.get('a'), e.get('b'), e.get('kind')
        reason = None
        if a not in node_by_id or b not in node_by_id:
            reason = 'unknown endpoint'
        elif a == b:
            reason = 'self loop'
        elif k not in EDGE_KINDS:
            reason = f'bad kind {k!r}'
        else:
            na, nb = node_by_id[a], node_by_id[b]
            sa, sb = na.get('sheet'), nb.get('sheet')
            if k in ('walk', 'street', 'seam') and sa != sb:
                reason = f'cross-sheet {k} ({sa}->{sb})'
            elif k in ('stairs', 'lift'):
                if sa not in sizes or sb not in sizes:
                    reason = 'unknown sheet'
                elif BUILDING_BY_SHEET.get(sa) != BUILDING_BY_SHEET.get(sb):
                    reason = f'{k} between different buildings ({sa}->{sb})'
                elif sa in FLOOR_BY_SHEET and sb in FLOOR_BY_SHEET and abs(FLOOR_BY_SHEET[sa] - FLOOR_BY_SHEET[sb]) != 1:
                    reason = (f'non-adjacent floors {k} ({sa} floor {FLOOR_BY_SHEET[sa]} -> {sb} floor '
                              f'{FLOOR_BY_SHEET[sb]}); no landing on intermediate floor')
            if reason is None and k in VERTICAL and (not e.get('text') or not e.get('back')):
                reason = 'vertical edge without text/back'
            if reason is None and 'via' in e and k not in ('walk', 'street'):
                reason = 'via on non-walk edge'
            if reason is None and k in ('walk', 'street'):
                for p in (e.get('via') or []):
                    if not (isinstance(p, list) and len(p) == 2):
                        reason = f'bad via point {p!r}'
                        break
                    w, h = sizes.get(sa, (0, 0))
                    if not (0 <= p[0] <= w and 0 <= p[1] <= h):
                        reason = f'via point outside sheet {sa}'
                        break
        if reason:
            dropped.append({'source': source, 'a': a, 'b': b, 'kind': k, 'reason': reason,
                            'text': e.get('text')})
        else:
            kept.append(e)
    return kept, dropped


def build(include_wings=True):
    sizes = sheet_sizes()
    src = load(os.path.join(HERE, 'tower.source.json'))
    nodes = []
    edges = list(src['edges'])
    report = {'sources': [], 'dropped_edges': []}
    node_ids = set()

    def add_source(name, doc, external=False):
        added_ids = set()
        for n in doc.get('nodes', []):
            nid = n.get('id')
            if nid in node_ids:
                raise SystemExit(f'duplicate node id {nid!r} while merging {name}')
            nodes.append(n)
            node_ids.add(nid)
            added_ids.add(nid)
        report['sources'].append({'file': name, 'nodes': len(doc.get('nodes', [])),
                                  'edges_in': len(doc.get('edges', [])), 'external': external})
        return added_ids

    add_source('tower.source.json', src)
    wing_files_used = []
    if include_wings:
        for fn in WING_FILES:
            path = os.path.join(HERE, fn)
            if not os.path.exists(path):
                print(f'WARN: {fn} missing; skipped', file=sys.stderr)
                report['sources'].append({'file': fn, 'missing': True})
                continue
            doc = load(path)
            if not isinstance(doc.get('nodes'), list) or not isinstance(doc.get('edges'), list):
                raise SystemExit(f'{fn}: bad JSON shape')
            add_source(fn, doc, external=True)
            wing_files_used.append((fn, doc))
        # sanitize wing edges against the full merged node map
        node_by_id = {n['id']: n for n in nodes}
        for fn, doc in wing_files_used:
            kept, dropped = sanitize_wing_edges(fn, doc, node_by_id, sizes)
            edges.extend(kept)
            report['dropped_edges'].extend(dropped)
            report['sources'][[s['file'] for s in report['sources']].index(fn)]['edges_kept'] = len(kept)
            report['sources'][[s['file'] for s in report['sources']].index(fn)]['edges_dropped'] = len(dropped)
            for d in dropped:
                print(f'WARN dropped {fn}: {d["a"]} <-> {d["b"]} [{d["kind"]}]: {d["reason"]}', file=sys.stderr)

    doc = {'nodes': nodes, 'edges': edges}
    errs = validate(doc, sizes)
    if errs:
        for e in errs[:80]:
            print('ERR', e, file=sys.stderr)
        raise SystemExit(f'validation failed: {len(errs)} error(s)')
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    with open(OUT, 'w', encoding='utf-8') as f:
        json.dump(doc, f, ensure_ascii=False, separators=(',', ':'))
        f.write('\n')
    rooms = [n for n in nodes if n.get('kind') == 'room']
    door = [n for n in rooms if n.get('access') == 'door']
    plan = [n for n in rooms if n.get('access') == 'plan']
    linked = set()
    for e in edges:
        linked.add(e['a']); linked.add(e['b'])
    door_no_edge = [n['id'] for n in door if n['id'] not in linked]
    summary = {'nodes': len(nodes), 'edges': len(edges), 'rooms': len(rooms),
               'door': len(door), 'plan': len(plan), 'door_without_edge': door_no_edge}
    report['result'] = summary
    os.makedirs(os.path.dirname(REPORT), exist_ok=True)
    with open(REPORT, 'w', encoding='utf-8') as f:
        json.dump(report, f, ensure_ascii=False, indent=1)
        f.write('\n')
    print(f'wrote {os.path.relpath(OUT, ROOT)}: nodes={len(nodes)} edges={len(edges)} '
          f'rooms={len(rooms)} door={len(door)} plan={len(plan)} door_without_edge={door_no_edge} '
          f'dropped_wing_edges={len(report["dropped_edges"])}')
    return doc


if __name__ == '__main__':
    if '--no-wings' in sys.argv:
        build(include_wings=False)
    else:
        # all three wing files are merged by default; --with-wings is kept as a no-op alias
        build(include_wings=True)
