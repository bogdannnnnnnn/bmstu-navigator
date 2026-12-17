#!/usr/bin/env python3
"""Contract tests for navigator/public/atlas (public atlas data is read-only here).

Run:  .studio/atlas/venv/bin/python -m unittest discover -s navigator/tests/atlas -p 'test_atlas.py' -v
      (works with system python3 as well; only numpy + Pillow + stdlib are used)
"""
import json
import math
import os
import unittest

import numpy as np
from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))))
PUBLIC = os.path.join(ROOT, 'navigator', 'public', 'atlas')
STUDIO = os.path.join(ROOT, '.studio', 'atlas')
ARCHIVED_IDS = {6, 9}
MAX_POLYS = 3000


def poly_area(pts):
    n = len(pts)
    s = 0.0
    for i in range(n):
        x1, y1 = pts[i]
        x2, y2 = pts[(i + 1) % n]
        s += x1 * y2 - x2 * y1
    return 0.5 * s


def _orient(a, b, c):
    return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])


def _onseg(a, b, c, eps=1e-9):
    return (min(a[0], b[0]) - eps <= c[0] <= max(a[0], b[0]) + eps and
            min(a[1], b[1]) - eps <= c[1] <= max(a[1], b[1]) + eps)


def seg_intersect(a, b, c, d, eps=1e-9):
    o1 = _orient(a, b, c); o2 = _orient(a, b, d)
    o3 = _orient(c, d, a); o4 = _orient(c, d, b)
    if ((o1 > eps and o2 < -eps) or (o1 < -eps and o2 > eps)) and ((o3 > eps and o4 < -eps) or (o3 < -eps and o4 > eps)):
        return True
    if abs(o1) <= eps and _onseg(a, b, c): return True
    if abs(o2) <= eps and _onseg(a, b, d): return True
    if abs(o3) <= eps and _onseg(c, d, a): return True
    if abs(o4) <= eps and _onseg(c, d, b): return True
    return False


def is_simple(poly):
    """Closed ring, no duplicate consecutive vertices, no self-intersections, non-zero area."""
    n = len(poly)
    if n < 3 or abs(poly_area(poly)) < 1e-6:
        return False
    for i in range(n):
        if poly[i] == poly[(i + 1) % n]:
            return False
    for i in range(n):
        a = poly[i]; b = poly[(i + 1) % n]
        for j in range(i + 1, n):
            if j == i or (j + 1) % n == i or (i + 1) % n == j:
                continue
            if seg_intersect(a, b, poly[j], poly[(j + 1) % n]):
                return False
    return True


class GeometryHelpersTest(unittest.TestCase):
    def test_square_simple(self):
        self.assertTrue(is_simple([(0, 0), (10, 0), (10, 10), (0, 10)]))
        self.assertAlmostEqual(abs(poly_area([(0, 0), (10, 0), (10, 10), (0, 10)])), 100.0)

    def test_bowtie_not_simple(self):
        self.assertFalse(is_simple([(0, 0), (10, 10), (10, 0), (0, 10)]))

    def test_degenerate_not_simple(self):
        self.assertFalse(is_simple([(0, 0), (5, 0), (10, 0)]))
        self.assertFalse(is_simple([(0, 0), (5, 0), (5, 0), (0, 5)]))

    def test_mapping_math(self):
        # underlay px -> raw px via crop/size contract: raw = crop0 + u * (crop1-crop0)/w
        crop = [100, 50, 1100, 550]; w, h = 500, 250
        self.assertAlmostEqual(crop[0] + 0.0 * (crop[2] - crop[0]) / w, 100)
        self.assertAlmostEqual(crop[0] + w * (crop[2] - crop[0]) / w, 1100)
        self.assertAlmostEqual(crop[1] + h * (crop[3] - crop[1]) / h, 550)


class AtlasContractTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.index = json.load(open(os.path.join(PUBLIC, 'index.json'), encoding='utf-8'))
        cls.shapes = json.load(open(os.path.join(PUBLIC, 'shapes.json'), encoding='utf-8'))
        cls.files = sorted(os.listdir(PUBLIC))
        cls.buildings = cls.index['buildings']
        cls.levels = {}
        for b in cls.buildings:
            for L in b['levels']:
                cls.levels[L['id']] = (b['id'], L)
        cls.meta = None
        mp = os.path.join(STUDIO, 'plans_meta.json')
        if os.path.exists(mp):
            cls.meta = json.load(open(mp, encoding='utf-8'))
        cls.docs = {}

    def doc(self, lid):
        if lid not in self.docs:
            with open(os.path.join(PUBLIC, f'{lid}.json'), encoding='utf-8') as f:
                self.docs[lid] = json.load(f)
        return self.docs[lid]

    def test_exact_file_set(self):
        expected = {'index.json', 'shapes.json', 'full'}
        for lid in self.levels:
            expected.add(f'{lid}.webp'); expected.add(f'{lid}.json')
        self.assertEqual(set(self.files), expected, 'public/atlas must contain only index/shapes/level files + full/')
        self.assertEqual(len(self.files), 2 + 2 * 153 + 1)
        full = sorted(os.listdir(os.path.join(PUBLIC, 'full')))
        self.assertEqual(len(full), 153, 'public/atlas/full must contain exactly 153 webp sheets')
        self.assertTrue(all(f.endswith('.webp') for f in full))

    def test_index_counts_ids_archived(self):
        self.assertEqual(len(self.buildings), 27)
        self.assertEqual(len(self.levels), 153)
        self.assertEqual(sum(len(b['levels']) for b in self.buildings), 153)
        bids = [b['id'] for b in self.buildings]
        self.assertEqual(len(bids), len(set(bids)))
        self.assertEqual(sorted(bids), sorted({int(k) for k in self.shapes.keys()}))
        archived = {b['id'] for b in self.buildings if b.get('archived') is True}
        self.assertEqual(archived, ARCHIVED_IDS)
        for b in self.buildings:
            self.assertIsInstance(b['id'], int)
            for f in ('block', 'name', 'address'):
                self.assertIsInstance(b[f], str)
            self.assertTrue(b['name'], f'building {b["id"]}: empty name')
            self.assertTrue(b['address'], f'building {b["id"]}: empty address')
            self.assertNotIn('снесено', b['address'].lower(), 'service note must be stripped from address')
            self.assertIsInstance(b.get('archived'), bool)
            self.assertTrue(b['levels'])
            for L in b['levels']:
                self.assertIsInstance(L['id'], int)
                self.assertIsInstance(L['label'], str)
                self.assertIsInstance(L['w'], int); self.assertIsInstance(L['h'], int)
                self.assertGreater(L['w'], 0); self.assertGreater(L['h'], 0)
                crop, size = L['crop'], L['size']
                self.assertEqual(len(crop), 4); self.assertEqual(len(size), 2)
                self.assertTrue(all(isinstance(v, int) for v in crop + size))
                x0, y0, x1, y1 = crop; W, H = size
                self.assertTrue(0 <= x0 < x1 <= W and 0 <= y0 < y1 <= H, f'level {L["id"]}: bad crop {crop} vs {size}')
                # underlay aspect must match crop aspect (uniform scaling)
                aspect_crop = (x1 - x0) / (y1 - y0)
                aspect_under = L['w'] / L['h']
                self.assertLess(abs(aspect_crop - aspect_under) / aspect_crop, 0.01, f'level {L["id"]}: aspect mismatch')
                self.assertGreaterEqual(max(L['w'], L['h']), 940, f'level {L["id"]}: underlay too small')
                self.assertLessEqual(max(L['w'], L['h']), 4096, f'level {L["id"]}: underlay too big')

    def test_full_sheets(self):
        """full/{id}.webp = uncropped original sheet, alpha on white, max side <= 6000, aspect == original."""
        for lid, (bid, L) in self.levels.items():
            p = os.path.join(PUBLIC, 'full', f'{lid}.webp')
            self.assertTrue(os.path.exists(p), f'full/{lid}.webp missing')
            with Image.open(p) as im:
                self.assertEqual(im.format, 'WEBP')
                fw, fh = im.size
                W, H = L['size']
                self.assertLessEqual(max(fw, fh), 6000, f'full/{lid}: max side > 6000')
                if max(W, H) <= 6000:
                    self.assertEqual((fw, fh), (W, H), f'full/{lid}: small original must stay native')
                else:
                    self.assertEqual(max(fw, fh), 6000, f'full/{lid}: large original must be downscaled to 6000')
                self.assertLess(abs((fw / fh) - (W / H)) / (W / H), 0.01, f'full/{lid}: aspect changed')

    def test_duplicate_labels_preserved(self):
        # two "-1" plans of building 7 and two "2 антр" plans of building 12 must all be present with distinct ids
        b7 = next(b for b in self.buildings if b['id'] == 7)
        negatives = [L for L in b7['levels'] if L['label'] == '-1']
        self.assertEqual(len(negatives), 2)
        self.assertEqual(len({L['id'] for L in negatives}), 2)
        b12 = next(b for b in self.buildings if b['id'] == 12)
        antres = [L for L in b12['levels'] if L['label'] == '2 антр']
        self.assertEqual(len(antres), 2)
        self.assertEqual(len({L['id'] for L in antres}), 2)

    def test_inventory_coverage(self):
        if self.meta is None:
            self.skipTest('plans_meta.json not available')
        self.assertEqual(len(self.meta), 153)
        self.assertEqual({m['level_id'] for m in self.meta}, set(self.levels.keys()))
        for m in self.meta:
            bid, _ = self.levels[m['level_id']]
            self.assertEqual(bid, m['building_id'])
            self.assertGreater(m['level_id'], 0)

    def test_webp_dimensions(self):
        for lid, (bid, L) in self.levels.items():
            p = os.path.join(PUBLIC, f'{lid}.webp')
            with Image.open(p) as im:
                self.assertEqual(im.format, 'WEBP')
                self.assertEqual(im.size, (L['w'], L['h']), f'level {lid}: webp size != index')

    def test_level_json_and_polygons(self):
        total_walls = 0
        for lid, (bid, L) in self.levels.items():
            doc = self.doc(lid)
            self.assertEqual(set(doc.keys()), {'w', 'h', 'walls', 'slabs'}, f'level {lid}: keys')
            self.assertEqual((doc['w'], doc['h']), (L['w'], L['h']), f'level {lid}: w/h')
            w, h = doc['w'], doc['h']
            self.assertIsInstance(doc['walls'], list); self.assertIsInstance(doc['slabs'], list)
            self.assertTrue(doc['walls'], f'level {lid}: empty walls')
            self.assertTrue(doc['slabs'], f'level {lid}: empty slabs')
            n_poly = len(doc['walls']) + len(doc['slabs'])
            self.assertLessEqual(n_poly, MAX_POLYS, f'level {lid}: {n_poly} polygons')
            total_walls += len(doc['walls'])
            # walls: simple quads/polygons inside bounds
            for k, p in enumerate(doc['walls']):
                self.assertGreaterEqual(len(p), 3, f'level {lid} wall[{k}]')
                self.assertLessEqual(len(p), 16, f'level {lid} wall[{k}] too many vertices')
                for x, y in p:
                    self.assertTrue(-0.05 <= x <= w + 0.05 and -0.05 <= y <= h + 0.05, f'level {lid} wall[{k}] out of bounds')
                self.assertTrue(is_simple([tuple(q) for q in p]), f'level {lid} wall[{k}] not simple')
                self.assertGreater(abs(poly_area(p)), 0.3, f'level {lid} wall[{k}] degenerate')
            # slabs: simple polygons, no holes, inside bounds
            for k, p in enumerate(doc['slabs']):
                self.assertGreaterEqual(len(p), 3)
                self.assertLessEqual(len(p), 600)
                for x, y in p:
                    self.assertTrue(-0.05 <= x <= w + 0.05 and -0.05 <= y <= h + 0.05, f'level {lid} slab[{k}] out of bounds')
                self.assertTrue(is_simple([tuple(q) for q in p]), f'level {lid} slab[{k}] not simple')
                self.assertGreater(abs(poly_area(p)), 4.0, f'level {lid} slab[{k}] too small')
        self.assertGreater(total_walls, 100000)

    def test_shapes_contract(self):
        self.assertEqual(len(self.shapes), 27)
        self.assertEqual(set(self.shapes.keys()), {str(b['id']) for b in self.buildings})
        for k, v in self.shapes.items():
            self.assertNotIn('walls', v, f'shapes[{k}] must not contain walls')
            self.assertTrue({'w', 'h', 'slabs'} <= set(v.keys()))
            self.assertIsInstance(v['w'], int); self.assertIsInstance(v['h'], int)
            self.assertTrue(v['slabs'])
            lid = v.get('level')
            doc = self.doc(lid)
            self.assertEqual((v['w'], v['h']), (doc['w'], doc['h']), f'shapes[{k}] w/h != level {lid}')
            self.assertEqual(v['slabs'], doc['slabs'], f'shapes[{k}] slabs != level {lid}')
            for i, p in enumerate(v['slabs']):
                self.assertTrue(is_simple([tuple(q) for q in p]), f'shapes[{k}] slab[{i}] not simple')
            # representative floor should not be an antresol/t-obrazny floor if normal floors exist
            b = next(b for b in self.buildings if b['id'] == int(k))
            lab = next(L['label'] for L in b['levels'] if L['id'] == lid).lower()
            self.assertNotIn('антр', lab)

    def test_no_service_leaks(self):
        tokens = ('source_url', 'http://', 'https://', 'bmstu_chertezhi', '.zip', 'doc_id', 'doc_number', 'uuid', 'okved')
        texts = [open(os.path.join(PUBLIC, 'index.json'), encoding='utf-8').read(),
                 open(os.path.join(PUBLIC, 'shapes.json'), encoding='utf-8').read()]
        for lid in (78, 103, 121, 92):
            texts.append(open(os.path.join(PUBLIC, f'{lid}.json'), encoding='utf-8').read())
        for t in texts:
            for bad in tokens:
                self.assertNotIn(bad, t, f'forbidden service token {bad!r} leaked into public atlas')


if __name__ == '__main__':
    unittest.main()
