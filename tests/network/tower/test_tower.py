#!/usr/bin/env python3
"""Contract + regression tests for navigator/public/network/tower.json (tower group)."""
import collections
import copy
import json
import os
import sys
import unittest

# Пути — от корня repo navigator/ (без обязательного .studio).
NAV = os.path.dirname(os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))))
NET = os.path.join(NAV, 'public', 'network', 'tower.json')
IDX = os.path.join(NAV, 'public', 'atlas', 'index.json')
TODAY_DIR = os.path.join(NAV, 'tools', 'network', 'tower')
EXTERNAL = {'b:19', 's:78:main', 's:121:arc', 's:103:arc', 'l:78:lift_w', 'l:78:lift_e'}
VERTICAL = {'stairs', 'lift', 'exit', 'guide', 'gap'}
TOWER_SHEETS = {75, 76, 77, 79, 80, 81, 82, 83, 84, 85, 86, 87}
WING_FILES = ['wings.json', 'wings_south.json', 'wings_north.json']
WING_SHEETS = {118, 119, 120, 122, 109, 106, 104, 102}
DOM_POI = 'poi:67:dom-fiziki'
DOM_NOTE = ('Клубный корпус · стр. 2. Ориентир на втором этаже между помещениями 249.3–249.6. '
            'Точное положение маятника на плане не подписано')

sys.path.insert(0, TODAY_DIR)
import build_tower as bt  # noqa: E402


def load(path):
    with open(path, encoding='utf-8') as f:
        return json.load(f)


class TowerNetworkTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.doc = load(NET)
        cls.nodes = {n['id']: n for n in cls.doc['nodes']}
        cls.sizes = bt.sheet_sizes()
        cls.g = collections.defaultdict(list)
        for e in cls.doc['edges']:
            cls.g[e['a']].append((e['b'], e))
            cls.g[e['b']].append((e['a'], e))

    def reach(self, starts):
        own = set(self.nodes) | EXTERNAL
        seen = set(starts)
        q = collections.deque(seen)
        while q:
            u = q.popleft()
            for v, _ in self.g[u]:
                if v not in seen and v in own:
                    seen.add(v)
                    q.append(v)
        return seen

    def path(self, start, goal, kinds=None):
        q = collections.deque([start])
        prev = {start: None}
        while q:
            u = q.popleft()
            if u == goal:
                break
            for v, e in self.g[u]:
                if kinds and e['kind'] not in kinds:
                    continue
                if v not in prev:
                    prev[v] = (u, e)
                    q.append(v)
        if goal not in prev:
            return None
        out = []
        cur = goal
        while prev[cur] is not None:
            u, e = prev[cur]
            out.append((u, cur, e))
            cur = u
        return list(reversed(out))

    # ---------------- core contract ----------------
    def test_json_shape_and_unique_ids(self):
        self.assertEqual(len(self.nodes), len(self.doc['nodes']), 'duplicate node ids')
        for n in self.doc['nodes']:
            self.assertNotIn(' ', n['id'])
            self.assertIn(n['kind'], {'room', 'building', 'poi', 'junction', 'stairs', 'lift', 'entrance'})
            self.assertIn(n['sheet'], self.sizes)
            w, h = self.sizes[n['sheet']]
            for key in ('point', 'center'):
                if key in n:
                    x, y = n[key]
                    self.assertTrue(0 <= x <= w and 0 <= y <= h, f'{n["id"]} {key} out of bounds')
            if n['kind'] == 'room':
                self.assertIn('center', n)
                self.assertIsInstance(n['building'], int)
                self.assertIn(n.get('access'), ('door', 'plan'))
                if n['access'] == 'plan':
                    self.assertEqual(n['point'], n['center'])

    def test_sheets_scope(self):
        own_sheets = {n['sheet'] for n in self.doc['nodes']}
        allowed = TOWER_SHEETS | WING_SHEETS | {67}
        self.assertTrue(own_sheets.issubset(allowed), own_sheets - allowed)
        self.assertNotIn(78, own_sheets, 'sheet 78 nodes belong to guk')
        self.assertNotIn(121, own_sheets, 'sheet 121 nodes belong to guk')
        self.assertNotIn(103, own_sheets, 'sheet 103 nodes belong to guk')
        self.assertNotIn('b:19', self.nodes, 'b:19 is owned by street')
        nodes67 = [n for n in self.doc['nodes'] if n['sheet'] == 67]
        self.assertEqual([n['id'] for n in nodes67], [DOM_POI], 'sheet 67 may only carry the Дом физики POI')

    def test_buildings_match_sheets(self):
        for n in self.doc['nodes']:
            if n['kind'] == 'room':
                sh = n['sheet']
                if sh in TOWER_SHEETS:
                    self.assertEqual(n['building'], 19, n['id'])
                elif sh in (118, 119, 120, 122):
                    self.assertEqual(n['building'], 22, n['id'])
                elif sh in (109, 106, 104, 102):
                    self.assertEqual(n['building'], 21, n['id'])

    def test_edges_endpoints_and_vertical_text(self):
        for e in self.doc['edges']:
            self.assertNotEqual(e['a'], e['b'])
            for end in (e['a'], e['b']):
                self.assertTrue(end in self.nodes or end in EXTERNAL, f'unknown endpoint {end}')
            self.assertIn(e['kind'], {'walk', 'street', 'seam', 'stairs', 'lift', 'exit', 'guide', 'gap'})
            if e['kind'] in VERTICAL:
                self.assertTrue(e.get('text') and e.get('back'), f'{e["a"]}<->{e["b"]} missing text/back')
            if e['kind'] in ('stairs', 'lift'):
                for end in (e['a'], e['b']):
                    if end == 's:78:main':
                        self.assertEqual(e['kind'], 'stairs')
                    elif end in ('l:78:lift_w', 'l:78:lift_e'):
                        self.assertEqual(e['kind'], 'lift')
                    else:
                        self.assertIn(end, self.nodes, f'vertical endpoint missing: {end}')
            if 'via' in e:
                self.assertIn(e['kind'], ('walk', 'street'))

    def test_no_cross_sheet_walk(self):
        for e in self.doc['edges']:
            if e['kind'] in ('walk', 'street', 'seam') and e['a'] in self.nodes and e['b'] in self.nodes:
                self.assertEqual(self.nodes[e['a']]['sheet'], self.nodes[e['b']]['sheet'], f'{e["a"]}->{e["b"]}')

    def test_no_unverified_vertical_skips(self):
        sheet_of = {nid: n['sheet'] for nid, n in self.nodes.items()}
        sheet_of.update({'s:78:main': 78, 'l:78:lift_w': 78, 'l:78:lift_e': 78})
        for e in self.doc['edges']:
            if e['kind'] not in ('stairs', 'lift'):
                continue
            sa, sb = sheet_of[e['a']], sheet_of[e['b']]
            self.assertEqual(bt.BUILDING_BY_SHEET[sa], bt.BUILDING_BY_SHEET[sb], f'{e["a"]}<->{e["b"]} cross-building')
            self.assertEqual(abs(bt.FLOOR_BY_SHEET[sa] - bt.FLOOR_BY_SHEET[sb]), 1,
                             f'{e["a"]} (sheet {sa}) -> {e["b"]} (sheet {sb}) skips a floor')
        # the specific 3rd -> 5th North link must not be in output
        self.assertFalse(any({e['a'], e['b']} & {'s:104:A', 's:104:B', 's:104:V', 's:104:G'} and
                             {e['a'], e['b']} & {'s:102:A', 's:102:B', 's:102:V', 's:102:G'}
                             for e in self.doc['edges']), '104<->102 vertical edges must be absent')

    def test_sanitizer_drops_3_to_5_north_and_keeps_1_to_3(self):
        nm = dict(self.nodes)
        fake = {'edges': [
            {'a': 's:104:A', 'b': 's:102:A', 'kind': 'stairs', 'text': 'x', 'back': 'y'},
            {'a': 's:106:A', 'b': 's:104:A', 'kind': 'stairs', 'text': 'x', 'back': 'y'},
            {'a': 's:109:A', 'b': 's:106:A', 'kind': 'stairs', 'text': 'x', 'back': 'y'},
            {'a': 'p:104:337', 'b': 'p:102:526', 'kind': 'walk'},
            {'a': 's:106:B', 'b': 's:104:B', 'kind': 'stairs'},
        ]}
        kept, dropped = bt.sanitize_wing_edges('test', copy.deepcopy(fake), nm, self.sizes)
        self.assertEqual(len(kept), 2)
        self.assertEqual({(e['a'], e['b']) for e in kept},
                         {('s:106:A', 's:104:A'), ('s:109:A', 's:106:A')})
        self.assertEqual(len(dropped), 3)
        reasons = ' | '.join(d['reason'] for d in dropped)
        self.assertIn('non-adjacent floors', reasons)
        self.assertIn('cross-sheet walk', reasons)
        self.assertIn('without text/back', reasons)

    def test_required_tower_stairs_and_external_s78(self):
        for sh in (75, 76, 77, 79):
            self.assertIn(f's:{sh}:main', self.nodes)
        linked = [e for e in self.doc['edges'] if 's:78:main' in (e['a'], e['b'])]
        self.assertGreaterEqual(len(linked), 2)
        self.assertTrue(all(e['kind'] == 'stairs' and e.get('text') and e.get('back') for e in linked))
        pairs = {(e['a'], e['b']) for e in linked}
        self.assertIn(('s:77:main', 's:78:main'), pairs)
        self.assertIn(('s:78:main', 's:79:main'), pairs)

    def test_vertical_chain_78_to_exit_and_b19_both_ways(self):
        p_down = self.path('s:78:main', 'b:19')
        self.assertIsNotNone(p_down, 'no path s:78:main -> b:19')
        kinds = [e['kind'] for _, _, e in p_down]
        self.assertIn('stairs', kinds)
        self.assertEqual(kinds[-1], 'gap', 'last step to b:19 must be an explicit gap')
        gap = p_down[-1][2]
        self.assertIn('пробел', gap['text'])
        self.assertIn('не проверен', gap['text'])
        self.assertTrue(any(s in gap['back'] for s in ('пробел', 'не размечен')))
        stairs = [(u, v) for u, v, e in p_down if e['kind'] == 'stairs']
        for pair in [('s:78:main', 's:77:main'), ('s:77:main', 's:76:main'), ('s:76:main', 's:75:main')]:
            self.assertIn(pair, stairs)
        p_up = self.path('b:19', 's:78:main')
        self.assertIsNotNone(p_up)
        self.assertEqual(p_up[0][2]['kind'], 'gap')
        # all access:"door" rooms on tower sheets are reachable from s:78:main
        seen_tower = self.reach({'s:78:main'})
        by_sheet = collections.defaultdict(set)
        for nid, n in self.nodes.items():
            by_sheet[n['sheet']].add(nid)
        for n in self.doc['nodes']:
            if n['kind'] == 'room' and n.get('access') == 'door':
                if n['sheet'] in TOWER_SHEETS:
                    self.assertTrue(n['id'] in seen_tower, f'tower door room not connected: {n["id"]}')
                else:
                    wing_seen = self.reach(by_sheet[n['sheet']])
                    self.assertTrue(n['id'] in wing_seen, f'wing door room not connected on sheet: {n["id"]}')

    def test_lift_chain_through_guk_78_halls(self):
        sheet_of = {nid: n['sheet'] for nid, n in self.nodes.items()}
        sheet_of.update({'l:78:lift_w': 78, 'l:78:lift_e': 78})
        for e in self.doc['edges']:
            if e['kind'] == 'lift':
                self.assertLessEqual(abs(sheet_of[e['a']] - sheet_of[e['b']]), 1, (e['a'], e['b']))
        for side, ext in (('left', 'l:78:lift_w'), ('right', 'l:78:lift_e')):
            p = self.path(f'l:75:{side}', f'l:85:{side}', kinds={'lift'})
            self.assertIsNotNone(p, f'lift chain broken for {side}')
            ids = [u for u, _, _ in p] + [p[-1][1]]
            self.assertIn(ext, ids)
            self.assertEqual(len(p), 10)
            # 12th floor (sheet 86) has no lift shafts: no lift nodes/edges on 86, no 85 -> 86 lift
            self.assertNotIn(f'l:86:{side}', self.nodes)
            self.assertFalse(any(e['kind'] == 'lift' and (
                self.nodes.get(e['a'], {}).get('sheet') == 86 or self.nodes.get(e['b'], {}).get('sheet') == 86)
                for e in self.doc['edges']))

    # ---------------- Дом физики (P0 fix) ----------------
    def test_dom_fiziki_single_poi_on_club_corpus_sheet_67(self):
        pois = [n for n in self.doc['nodes'] if 'Дом физики' in (n.get('label') or '')]
        self.assertEqual(len(pois), 1)
        p = pois[0]
        self.assertEqual(p['id'], DOM_POI)
        self.assertEqual(p['kind'], 'poi')
        self.assertEqual(p['sheet'], 67)
        self.assertEqual(p['building'], 17)
        self.assertEqual(p['label'], 'Дом физики')
        self.assertEqual(p['point'], [2145, 680])
        self.assertEqual(p['center'], [2145, 680])
        self.assertEqual(p['access'], 'plan')
        self.assertEqual(set(p['aliases']), {'Клубный корпус', 'Дом физики ГУК', 'ФН-4', 'маятник Фуко'})
        self.assertEqual(p['note'], DOM_NOTE)
        # no edges may be attached to the landmark
        self.assertFalse(any(DOM_POI in (e['a'], e['b']) for e in self.doc['edges']))
        # the wrong point in the tower on sheet 76 is gone
        self.assertNotIn('poi:76:dom-fiziki', self.nodes)
        self.assertFalse([n for n in self.doc['nodes'] if n['sheet'] == 76 and DOM_POI in (n.get('aliases') or [])])
        self.assertFalse(any(n['kind'] == 'building' and 'Дом физики' in (n.get('label') or '')
                             for n in self.doc['nodes']))
        # old id nowhere referenced
        self.assertFalse(any('poi:76:dom-fiziki' in (e['a'], e['b']) for e in self.doc['edges']))

    def test_no_letter_l_suffix_in_tower_labels(self):
        for n in self.doc['nodes']:
            if n['sheet'] in TOWER_SHEETS and n['kind'] == 'room':
                self.assertFalse(n['label'].endswith('л'), n['id'])

    # ---------------- wing integration ----------------
    def test_all_three_wing_files_integrated_without_losing_markers(self):
        total_nodes = 0
        total_valid_edges = 0
        for fn in WING_FILES:
            w = load(os.path.join(TODAY_DIR, fn))
            total_nodes += len(w['nodes'])
            ids = {n['id'] for n in w['nodes']}
            self.assertEqual(len(ids), len(w['nodes']), f'{fn}: duplicate ids')
            for n in w['nodes']:
                self.assertIn(n['id'], self.nodes, f'{fn}: node lost in build: {n["id"]}')
                self.assertEqual(self.nodes[n['id']], n, f'{fn}: node changed in build: {n["id"]}')
            nm = {n['id']: n for n in self.doc['nodes']}
            kept, dropped = bt.sanitize_wing_edges(fn, w, nm, self.sizes)
            total_valid_edges += len(kept)
            doc_edge_keys = collections.Counter(
                (e['a'], e['b'], e['kind'], json.dumps(e.get('via', []), ensure_ascii=False)) for e in self.doc['edges'])
            for e in kept:
                key = (e['a'], e['b'], e['kind'], json.dumps(e.get('via', []), ensure_ascii=False))
                self.assertIn(key, doc_edge_keys, f'{fn}: valid edge lost: {e["a"]}<->{e["b"]} {e["kind"]}')
            for d in dropped:
                bad = d
                self.assertFalse(any((e['a'], e['b'], e['kind']) == (bad['a'], bad['b'], bad['kind'])
                                     for e in self.doc['edges']), f'{fn}: invalid edge kept: {bad}')
        src = load(os.path.join(TODAY_DIR, 'tower.source.json'))
        self.assertEqual(len(self.doc['nodes']), len(src['nodes']) + total_nodes, 'node count mismatch after merge')
        self.assertEqual(len(self.doc['edges']), len(src['edges']) + total_valid_edges, 'edge count mismatch after merge')
        # sheets present and 120 has no rooms (no study numbers invented)
        self.assertTrue(WING_SHEETS.issubset({n['sheet'] for n in self.doc['nodes']}))
        self.assertEqual(sum(1 for n in self.doc['nodes'] if n['sheet'] == 120 and n['kind'] == 'room'), 0)
        self.assertEqual([n['kind'] for n in self.doc['nodes'] if n['sheet'] == 120], ['stairs'] * 4)
        # north 1-3 confirmed stairs kept, 5th floor rooms kept
        for pair in [('s:109:A', 's:106:A'), ('s:106:A', 's:104:A'), ('s:106:B', 's:104:B'),
                     ('s:109:V', 's:106:V'), ('s:106:V', 's:104:V'),
                     ('s:109:G', 's:106:G'), ('s:106:G', 's:104:G')]:
            self.assertTrue(any({e['a'], e['b']} == set(pair) and e['kind'] == 'stairs' for e in self.doc['edges']),
                            f'missing confirmed stairs {pair}')
        n102 = [n for n in self.doc['nodes'] if n['sheet'] == 102 and n['kind'] == 'room']
        self.assertGreater(len(n102), 0, '5th floor North rooms must not be lost')
        # 5th floor North is not vertically linked to 3rd without a confirmed landing on 103
        for n in self.doc['nodes']:
            if n['sheet'] == 102 and n['kind'] == 'stairs':
                self.assertFalse(any(n['id'] in (e['a'], e['b']) and e['kind'] in ('stairs', 'lift')
                                     for e in self.doc['edges']), f'{n["id"]} must not have unverified vertical edge')

    def test_501_tip_link_check_not_invented(self):
        self.assertIn('s:122:tip', self.nodes)
        # tip serves 501ю lobby only; no invented vertical edge to 121 and no edge to 502ю
        tip_edges = [e for e in self.doc['edges'] if 's:122:tip' in (e['a'], e['b'])]
        self.assertEqual(len(tip_edges), 1)
        self.assertEqual(tip_edges[0]['kind'], 'walk')
        self.assertEqual({tip_edges[0]['a'], tip_edges[0]['b']}, {'s:122:tip', 'j:122:lobby'})
        self.assertFalse(any('s:121:' in (e['a'], e['b']) and ('s:122:tip' in (e['a'], e['b']) or 'p:122:501ю' in (e['a'], e['b']))
                             for e in self.doc['edges']))
        self.assertFalse(any('s:122:tip' in (e['a'], e['b']) and 'p:122:502' in (e['a'], e['b']) for e in self.doc['edges']))
        # 501ю reachable from the special staircase via lobby
        p = self.path('s:122:tip', 'p:122:501ю', kinds={'walk'})
        self.assertIsNotNone(p, '501ю must be reachable from s:122:tip via lobby')
        # 502ю goes through 502аю corridor, not through tip
        self.assertTrue(any({e['a'], e['b']} == {'p:122:502ю', 'p:122:502аю'} and e['kind'] == 'walk'
                            for e in self.doc['edges']))
        self.assertFalse(any({e['a'], e['b']} == {'p:122:501ю', 'p:122:502ю'} for e in self.doc['edges']))
        # no new nodes on sheet 121 were created by tower
        self.assertFalse([n for n in self.doc['nodes'] if n['sheet'] == 121])

    def test_no_stairs_or_lifts_or_tech_rooms_as_classrooms(self):
        room_labels = collections.defaultdict(set)
        for n in self.doc['nodes']:
            if n['kind'] == 'room':
                room_labels[n['sheet']].add(n['label'])
        # 1100 is corridor/hall on 85, 1301 is tech floor room on 87 — never classrooms
        self.assertNotIn('1100', room_labels.get(85, set()))
        self.assertNotIn('1301', room_labels.get(87, set()))
        self.assertFalse(any(n['kind'] == 'room' and n['sheet'] == 87 for n in self.doc['nodes']))
        self.assertFalse(any(n['kind'] == 'room' and n['sheet'] == 120 for n in self.doc['nodes']))
        for n in self.doc['nodes']:
            if n['kind'] in ('stairs', 'lift'):
                self.assertNotEqual(n['kind'], 'room')
                self.assertFalse(n['id'].startswith('p:'), n['id'])
            # no adjacency/lift/stair node was re-labelled as a classroom
            if n['kind'] == 'room':
                self.assertNotIn('лестниц', n.get('label', '').lower())
                self.assertNotIn('лифт', n.get('label', '').lower())
                self.assertNotIn('техэтаж', n.get('label', '').lower())

    # ---------------- tower regressions from review ----------------
    def test_tower_data_regressions(self):
        labels = collections.defaultdict(set)
        for n in self.doc['nodes']:
            if n['kind'] == 'room':
                labels[n['sheet']].add(n['label'])
        self.assertNotIn(1200, labels.get(86, set()))
        self.assertNotIn(601, labels.get(80, set()))
        self.assertFalse({'707', '700'} & labels.get(81, set()))
        self.assertNotIn(808, labels.get(82, set()))
        self.assertEqual(self.nodes['p:75:192а.2']['center'], [375, 352])
        self.assertEqual(self.nodes['p:75:192а.1']['center'], [462, 590])
        self.assertEqual(self.nodes['p:75:192а']['center'], [280, 515])
        self.assertEqual(self.nodes['p:75:192а.3']['center'], [220, 250])
        self.assertEqual(self.nodes['p:75:190.1']['access'], 'plan')
        self.assertEqual(self.nodes['p:75:190.1']['point'], self.nodes['p:75:190.1']['center'])
        self.assertEqual(self.nodes['p:75:190']['access'], 'door')
        self.assertTrue(any('p:75:190' in (e['a'], e['b']) for e in self.doc['edges'] if e['kind'] == 'walk'))
        self.assertFalse(any('p:75:190.1' in (e['a'], e['b']) for e in self.doc['edges']))
        behind = ['p:76:294а.1', 'p:77:398а.1', 'p:77:396а.1', 'p:81:702а', 'p:81:704.1',
                  'p:82:806.2', 'p:82:802.2', 'p:83:902.1', 'p:84:1010', 'p:84:1015', 'p:85:1104.1']
        for rid in behind:
            self.assertEqual(self.nodes[rid]['access'], 'plan', rid)
            self.assertEqual(self.nodes[rid]['point'], self.nodes[rid]['center'], rid)
            self.assertFalse(any(rid in (e['a'], e['b']) for e in self.doc['edges']), rid)
        self.assertEqual(self.nodes['p:77:398а']['access'], 'door')
        self.assertEqual(self.nodes['p:77:398а']['point'], [704, 651])
        wall_y = {75: (651, 937), 76: (651, 937), 77: (651, 937), 79: (651, 937), 80: (651, 937),
                  81: (651, 937), 82: (651, 935), 83: (651, 935), 84: (651, 935), 85: (651, 935), 86: (651, 935)}
        for n in self.doc['nodes']:
            if n['kind'] == 'room' and n.get('access') == 'door' and n['sheet'] in TOWER_SHEETS:
                self.assertIn(n['point'][1], wall_y[n['sheet']], n['id'])
                self.assertNotEqual(n['point'], n['center'], n['id'])

    # ---------------- neighbours contract (names unchanged) ----------------
    def test_neighbour_groups_previous_names_still_valid(self):
        net_dir = os.path.join(NAV, 'public', 'network')
        guk = load(os.path.join(net_dir, 'guk.json'))
        street = load(os.path.join(net_dir, 'street.json'))
        guk_ids = {n['id'] for n in guk['nodes']}
        street_ids = {n['id'] for n in street['nodes']}
        for nid in ('s:78:main', 'l:78:lift_w', 'l:78:lift_e'):
            self.assertIn(nid, guk_ids, f'guk.json lost agreed id {nid}')
        self.assertIn('b:19', street_ids, 'street.json lost agreed id b:19')
        # agreed 78 nodes still match by position / kind
        gmap = {n['id']: n for n in guk['nodes']}
        self.assertEqual(gmap['s:78:main']['kind'], 'stairs')
        self.assertEqual(gmap['l:78:lift_w']['kind'], 'lift')
        self.assertEqual(gmap['l:78:lift_e']['kind'], 'lift')
        self.assertEqual(gmap['l:78:lift_w']['point'], [1151.0, 693.9])
        self.assertEqual(gmap['l:78:lift_e']['point'], [2132.7, 693.9])
        # no id collisions with current neighbour chunks
        for fn in ('guk', 'street', 'other', 'ulk'):
            p = os.path.join(net_dir, fn + '.json')
            if not os.path.exists(p):
                continue
            d = load(p)
            ids = {n['id'] for n in d['nodes']}
            inter = ids & set(self.nodes)
            self.assertFalse(inter, f'id collision with {fn}.json: {sorted(inter)[:5]}')

    # ---------------- лист 120: оси p3 (.studio/nav-ref/p3/drawing.md) ----------------
    def test_120_stairs_new_axes_and_generator_reproducible(self):
        # площадка А — P(122,810) базиса P(a,t) = (370 + 0.052·(t−720) + a, t − 0.052·a)
        p_tip = [round(370 + 0.052 * (810 - 720) + 122, 1), round(810 - 0.052 * 122, 1)]
        self.assertEqual(p_tip, [496.7, 803.7])
        self.assertEqual(self.nodes['s:120:tip']['point'], p_tip)
        self.assertEqual(self.nodes['s:120:corner']['point'], [645, 2888])
        self.assertEqual(self.nodes['s:120:bar']['point'], [2170, 2813])
        self.assertEqual(self.nodes['s:120:right']['point'], [3518, 1454])
        ids120 = {n['id'] for n in self.doc['nodes'] if n['sheet'] == 120}
        self.assertEqual(ids120, {'s:120:tip', 's:120:corner', 's:120:bar', 's:120:right'},
                         'состав узлов листа 120 в tower прежний: 4 лестницы, без комнат')
        self.assertEqual([n['kind'] for n in self.doc['nodes'] if n['sheet'] == 120], ['stairs'] * 4)
        # генератор wings_south.py воспроизводит wings_south.json (чтение, без записи)
        import wings_south as wsm
        self.assertEqual(wsm.DOC, load(os.path.join(TODAY_DIR, 'wings_south.json')),
                         'wings_south.py != wings_south.json — пересоберите генератор')


if __name__ == '__main__':
    unittest.main()
