#!/usr/bin/env python3
"""p5 contract tests for the GUK tower high-rise floors 5-12 (sheets 79-86).

Covers only the built network/atlas contracts:
  * both side stairs Б/В are linked 79..86 (5..12 floors) and enter the gallery
    through the visible door ticks at y=651 (not through the old wall piers);
  * sheet 84 is the 10th floor (atlas label «10», not «-1»), other labels stay
    as in the original plans metadata;
  * lifts go only up to the 11th floor (sheet 85); the 12th floor (sheet 86)
    has both stairs but no lift shafts/nodes/edges;
  * there is no vertical transition from sheet 86 (12th) to 87 (tech floor, 13th).
"""
import collections
import json
import os
import unittest

from PIL import Image
import numpy as np

NAV = os.path.dirname(os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))))
ROOT = os.path.dirname(NAV)
NET = os.path.join(NAV, 'public', 'network', 'tower.json')
IDX = os.path.join(NAV, 'public', 'atlas', 'index.json')
ATLAS = os.path.join(NAV, 'public', 'atlas')
META = os.path.join(ROOT, '.studio', 'atlas', 'plans_meta.json')

SIDE_LETTER = {'left': 'Б', 'right': 'В'}
SIDE_FLOOR = {79: 5, 80: 6, 81: 7, 82: 8, 83: 9, 84: 10, 85: 11, 86: 12}
# visible transverse door ticks on the corridor wall y=651 (webp px of each sheet)
THRESHOLD = {
    79: {'left': 784, 'right': 2537}, 80: {'left': 784, 'right': 2536},
    81: {'left': 784, 'right': 2536}, 82: {'left': 784, 'right': 2536},
    83: {'left': 784, 'right': 2535}, 84: {'left': 423, 'right': 2175},
    85: {'left': 423, 'right': 2175}, 86: {'left': 395, 'right': 2172},
}
CROP_X = {sh: (380 if sh <= 83 else 741) for sh in range(79, 87)}
# aligned raw tick x after accounting for the atlas crop (x=380 for 79-83, 741 for 84-86)
RAW_TICK = {
    **{sh: {'left': 1164, 'right': 2916} for sh in range(79, 86)},
    86: {'left': 1136, 'right': 2913},
}
# observed webp x ranges of the visible thresholds (per sheet group)
OBSERVED_RANGE = {
    79: {'left': (775, 795), 'right': (2528, 2545)}, 80: {'left': (775, 795), 'right': (2528, 2545)},
    81: {'left': (775, 795), 'right': (2528, 2545)}, 82: {'left': (775, 795), 'right': (2528, 2545)},
    83: {'left': (775, 795), 'right': (2528, 2545)},
    84: {'left': (418, 430), 'right': (2170, 2179)}, 85: {'left': (418, 430), 'right': (2170, 2179)},
    86: {'left': (390, 400), 'right': (2168, 2176)},
}
# old approximate corridor stations (wall piers); the entrance must not cross there
OLD_PIER_X = {
    79: {'left': 873, 'right': 2440}, 80: {'left': 700, 'right': 2440},
    81: {'left': 873, 'right': 2440}, 82: {'left': 873, 'right': 2440},
    83: {'left': 873, 'right': 2440}, 84: {'left': 610, 'right': 1955},
    85: {'left': 610, 'right': 1955}, 86: {'left': 610, 'right': 1955},
}
TOWER_SHEETS = set(range(75, 88))
EXTERNAL_78 = {'s:78:main', 'l:78:lift_w', 'l:78:lift_e'}


def load(path):
    with open(path, encoding='utf-8') as f:
        return json.load(f)


def crossings_y(points, y0=651.0):
    out = []
    for (x1, y1), (x2, y2) in zip(points, points[1:]):
        if y1 == y2:
            continue
        if (y1 - y0) * (y2 - y0) <= 0:
            t = (y0 - y1) / (y2 - y1)
            if -1e-9 <= t <= 1 + 1e-9:
                out.append(x1 + (x2 - x1) * t)
    return out


class TowerHighTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.doc = load(NET)
        cls.nodes = {n['id']: n for n in cls.doc['nodes']}
        cls.edges = cls.doc['edges']
        cls.index = load(IDX)
        cls.levels = {}
        for b in cls.index['buildings']:
            for l in b['levels']:
                cls.levels[l['id']] = (b['id'], l)
        cls.adj = collections.defaultdict(list)
        for e in cls.edges:
            cls.adj[e['a']].append((e['b'], e))
            cls.adj[e['b']].append((e['a'], e))
        cls.sheet_of = {nid: n['sheet'] for nid, n in cls.nodes.items()}
        cls.sheet_of.update({'s:78:main': 78, 'l:78:lift_w': 78, 'l:78:lift_e': 78})

    def path(self, start, goal, kinds=None):
        if start not in self.adj:
            return None
        q = collections.deque([start])
        prev = {start: None}
        while q:
            u = q.popleft()
            if u == goal:
                break
            for v, e in self.adj[u]:
                if kinds is not None and e['kind'] not in kinds:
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

    # ---------------- side stairs Б/В: floors 5..12 (sheets 79..86) ----------------
    def test_side_stairs_link_floors_5_to_12_both_sides(self):
        for side, letter in SIDE_LETTER.items():
            for sh in range(79, 87):
                nid = f's:{sh}:{side}'
                self.assertIn(nid, self.nodes, f'missing stair node {nid}')
                n = self.nodes[nid]
                self.assertEqual(n['kind'], 'stairs')
                self.assertEqual(n['sheet'], sh)
                self.assertIn(letter, n['label'])
                self.assertLess(n['point'][1], 651, f'{nid}: landing must be above corridor wall')
            for lo in range(79, 86):
                hi = lo + 1
                pair = {f's:{lo}:{side}', f's:{hi}:{side}'}
                cand = [e for e in self.edges if e['kind'] == 'stairs' and {e['a'], e['b']} == pair]
                self.assertEqual(len(cand), 1, f'missing stairs edge {pair}')
                e = cand[0]
                self.assertTrue(e.get('text') and e.get('back'), f'{pair}: text/back required')
                up, down = ((e['text'], e['back']) if e['a'] == f's:{lo}:{side}'
                            else (e['back'], e['text']))
                self.assertIn('Поднимитесь', up)
                self.assertIn('Спуститесь', down)
                self.assertIn(letter, up)
                self.assertIn(letter, down)
                self.assertIn(f'с {SIDE_FLOOR[lo]} на {SIDE_FLOOR[hi]}', up)
                self.assertIn(f'с {SIDE_FLOOR[hi]} на {SIDE_FLOOR[lo]}', down)
            # verified routes 83 -> 86 both ways using only walks and stairs
            for a, b in ((f's:83:{side}', f's:86:{side}'), (f's:86:{side}', f's:83:{side}')):
                p = self.path(a, b, {'walk', 'stairs'})
                self.assertIsNotNone(p, f'{a} -> {b}: no route')
                st = {frozenset((u, v)) for u, v, e in p if e['kind'] == 'stairs'}
                want = {frozenset((f's:{s}:{side}', f's:{s + 1}:{side}')) for s in range(83, 86)}
                self.assertEqual(st, want, f'{a} -> {b}: unexpected stairs {st}')
                self.assertFalse(any(e['kind'] == 'lift' for _, _, e in p))

    def test_gallery_entry_through_visible_thresholds_y651(self):
        for sh in range(79, 87):
            crop_expected = 380 if sh <= 83 else 741
            self.assertEqual(self.levels[sh][0], 19)
            self.assertEqual(self.levels[sh][1]['crop'][0], crop_expected,
                             f'sheet {sh}: crop x changed; axes/thresholds must be rechecked')
            self.assertEqual(CROP_X[sh], crop_expected)
            with Image.open(os.path.join(ATLAS, f'{sh}.webp')) as im:
                gray = np.asarray(im.convert('L'))
            dark = gray < 128
            for side in ('left', 'right'):
                nid = f's:{sh}:{side}'
                inc = [e for e in self.edges if e['kind'] == 'walk' and nid in (e['a'], e['b'])]
                self.assertEqual(len(inc), 1, f'{nid}: expected one walk edge into gallery')
                e = inc[0]
                other = e['b'] if e['a'] == nid else e['a']
                self.assertIn(other, self.nodes)
                self.assertEqual(self.nodes[other]['sheet'], sh)
                self.assertEqual(self.nodes[other]['kind'], 'junction')
                pts = [self.nodes[nid]['point']] + list(e.get('via') or []) + [self.nodes[other]['point']]
                xs = sorted({round(x, 3) for x in crossings_y(pts, 651)})
                self.assertEqual(len(xs), 1, f'{nid}: gallery entry must cross y=651 once, got {xs}')
                x = xs[0]
                exp = THRESHOLD[sh][side]
                self.assertAlmostEqual(x, exp, delta=2.0, msg=f'{nid}: crosses y=651 at x={x}, expected ~{exp}')
                lo_r, hi_r = OBSERVED_RANGE[sh][side]
                self.assertTrue(lo_r <= x <= hi_r, f'{nid}: x={x} outside visible threshold range {lo_r}..{hi_r}')
                # after accounting for the crop shift the axes/thresholds align in raw sheet coordinates
                self.assertAlmostEqual(x + CROP_X[sh], RAW_TICK[sh][side], delta=2.0,
                                       msg=f'{nid}: raw tick x={x + CROP_X[sh]} != {RAW_TICK[sh][side]}')
                self.assertNotAlmostEqual(x, OLD_PIER_X[sh][side], delta=5.0,
                                          msg=f'{nid}: entrance still goes through old pier x={OLD_PIER_X[sh][side]}')
                self.assertGreater(self.nodes[other]['point'][1], 651, f'{nid}: corridor junction must be in gallery')
                # the visible tick is really drawn on the plan around y=651
                xi = int(round(exp))
                def tick_strength(xx):
                    return int(dark[644:662, xx - 1:xx + 2].any(axis=1).sum())
                center = tick_strength(xi)
                self.assertGreaterEqual(center, 12, f'sheet {sh} {side}: no visible tick near x={xi}')
                self.assertGreater(center, tick_strength(xi - 6), f'sheet {sh} {side}: tick is not distinct')
                self.assertGreater(center, tick_strength(xi + 6), f'sheet {sh} {side}: tick is not distinct')

    # ---------------- 84 = 10th floor (not -1); other labels untouched ----------------
    def test_sheet_84_is_tenth_floor_and_other_labels_match_original(self):
        b19 = next(b for b in self.index['buildings'] if b['id'] == 19)
        by_id = {l['id']: l for l in b19['levels']}
        self.assertEqual(by_id[84]['label'], '10')
        self.assertEqual(by_id[85]['label'], '11')
        self.assertEqual(by_id[86]['label'], '12')
        self.assertEqual([by_id[i]['label'] for i in sorted(by_id)], [str(i) for i in range(1, 14)])
        self.assertEqual((by_id[84]['w'], by_id[84]['h'], by_id[84]['crop'], by_id[84]['size']),
                         (2558, 1630, [741, 534, 3299, 2164], [3726, 3374]))
        if os.path.exists(META):
            metas = {m['level_id']: m for m in load(META)}
            diffs = []
            for b in self.index['buildings']:
                for l in b['levels']:
                    m = metas[l['id']]
                    if l['label'] != m['level_name']:
                        diffs.append((b['id'], l['id'], m['level_name'], l['label']))
            self.assertEqual(diffs, [(19, 84, '-1', '10')],
                             'only 19:84 may differ from the original plans metadata')
        # network texts describe 10th floor correctly: 9 -> 10 -> 11
        for side in ('left', 'right'):
            e1 = next(e for e in self.edges if e['kind'] == 'stairs' and
                      {e['a'], e['b']} == {f's:83:{side}', f's:84:{side}'})
            e2 = next(e for e in self.edges if e['kind'] == 'stairs' and
                      {e['a'], e['b']} == {f's:84:{side}', f's:85:{side}'})
            self.assertIn('9', e1['text'] + e1['back'])
            self.assertIn('10', e1['text'] + e1['back'])
            self.assertIn('10', e2['text'] + e2['back'])
            self.assertIn('11', e2['text'] + e2['back'])
            self.assertNotIn('-1', e1['text'] + e1['back'] + e2['text'] + e2['back'])

    # ---------------- lifts up to 11th floor (85), no lifts on 12th (86) ----------------
    def test_lifts_stop_at_85_and_absent_on_86(self):
        for sh in (75, 76, 77, 79, 80, 81, 82, 83, 84, 85):
            for side in ('left', 'right'):
                nid = f'l:{sh}:{side}'
                self.assertIn(nid, self.nodes, f'missing lift node {nid}')
                self.assertEqual(self.nodes[nid]['kind'], 'lift')
                self.assertEqual(self.nodes[nid]['sheet'], sh)
        for side in ('left', 'right'):
            self.assertNotIn(f'l:86:{side}', self.nodes)
        self.assertFalse([n for n in self.doc['nodes'] if n['sheet'] == 86 and n['kind'] == 'lift'])
        self.assertFalse([n for n in self.doc['nodes'] if n['sheet'] == 87 and n['kind'] == 'lift'])
        for e in self.edges:
            if e['kind'] != 'lift':
                continue
            for end in (e['a'], e['b']):
                self.assertNotIn(self.sheet_of[end], (86, 87), f'lift edge reaches 12/13 floor: {e["a"]}<->{e["b"]}')
            self.assertIn('работа лифта не проверялась', (e.get('text') or '') + ' ' + (e.get('back') or ''))
        for side, ext in (('left', 'l:78:lift_w'), ('right', 'l:78:lift_e')):
            p = self.path(f'l:79:{side}', f'l:85:{side}', {'lift'})
            self.assertIsNotNone(p, f'lift chain broken 79..85 for {side}')
            self.assertEqual(len(p), 6)
            p = self.path(f'l:75:{side}', f'l:85:{side}', {'lift'})
            self.assertIsNotNone(p, f'lift chain broken 75..85 for {side}')
            self.assertEqual(len(p), 10)
            ids = [u for u, _, _ in p] + [p[-1][1]]
            self.assertIn(ext, ids)
            self.assertIsNone(self.path(f'l:85:{side}', f'l:86:{side}', {'lift'}))

    # ---------------- no vertical transition 12th -> 13th (86 -> 87) ----------------
    def test_no_vertical_transition_from_12_to_13(self):
        self.assertIn('s:87:left', self.nodes)
        self.assertEqual(self.nodes['s:87:left']['kind'], 'stairs')
        self.assertFalse([e for e in self.edges if 's:87:left' in (e['a'], e['b'])],
                         'tech floor 87 must not be connected vertically from 86')
        for e in self.edges:
            if e['kind'] not in ('stairs', 'lift', 'exit', 'guide', 'gap'):
                continue
            sa, sb = self.sheet_of.get(e['a']), self.sheet_of.get(e['b'])
            self.assertNotEqual({sa, sb}, {86, 87}, f'vertical edge 86<->87: {e["a"]}<->{e["b"]}')
        self.assertFalse([n for n in self.doc['nodes'] if n['sheet'] == 87 and n['kind'] in ('lift', 'room')])

    def test_tower_instruction_texts_clean(self):
        bad = ('chain', 'guk', 'по левая', 'по правая', 'группы')
        def tower_edge(e):
            for end in (e['a'], e['b']):
                if end in EXTERNAL_78:
                    continue
                n = self.nodes.get(end)
                if n is None or n['sheet'] not in TOWER_SHEETS:
                    return False
            return True
        for e in self.edges:
            if not tower_edge(e):
                continue
            for key in ('text', 'back'):
                v = e.get(key)
                if v:
                    low = v.lower()
                    for word in bad:
                        self.assertNotIn(word, low, f'{e["a"]}<->{e["b"]} {key}: {v}')


if __name__ == '__main__':
    unittest.main()
