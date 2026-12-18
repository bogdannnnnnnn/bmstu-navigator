#!/usr/bin/env python3
"""Contract tests for the single atlas label correction: building 19, level 84 is «10» (not «-1»).

The source metadata and all drawings stay untouched; every other atlas label keeps the
original plans_meta.json caption. The generator itself applies the same single exception
when building the public index/shapes.
"""
import importlib.util
import json
import os
import sys
import tempfile
import types
import unittest

NAV = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
ROOT = os.path.dirname(NAV)
PUBLIC = os.path.join(NAV, 'public', 'atlas')
STUDIO = os.path.join(ROOT, '.studio', 'atlas')
META_PATH = os.path.join(STUDIO, 'plans_meta.json')
GEN_PATH = os.path.join(NAV, 'tools', 'atlas', 'build_atlas.py')


def load(path):
    with open(path, encoding='utf-8') as f:
        return json.load(f)


class Level84LabelTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.index = load(os.path.join(PUBLIC, 'index.json'))
        cls.levels = {}
        for b in cls.index['buildings']:
            for l in b['levels']:
                cls.levels[l['id']] = (b['id'], l)

    def test_index_only_exception_is_19_84_and_other_labels_match_original(self):
        self.assertEqual(self.levels[84][0], 19)
        lv84 = self.levels[84][1]
        self.assertEqual(lv84['label'], '10')
        # geometry/entry of level 84 itself was not touched, only its caption
        self.assertEqual((lv84['w'], lv84['h'], lv84['crop'], lv84['size']),
                         (2558, 1630, [741, 534, 3299, 2164], [3726, 3374]))
        b19 = next(b for b in self.index['buildings'] if b['id'] == 19)
        by_id = {l['id']: l for l in b19['levels']}
        self.assertEqual([by_id[i]['label'] for i in sorted(by_id)], [str(i) for i in range(1, 14)])
        self.assertEqual([by_id[i]['label'] for i in range(79, 87)], [str(i - 74) for i in range(79, 87)])
        if os.path.exists(META_PATH):
            meta = {m['level_id']: m for m in load(META_PATH)}
            self.assertEqual(meta[84]['building_id'], 19)
            self.assertEqual(meta[84]['level_name'], '-1', 'source plans_meta.json must stay untouched')
            diffs = []
            for b in self.index['buildings']:
                for l in b['levels']:
                    m = meta[l['id']]
                    if l['label'] != m['level_name']:
                        diffs.append((b['id'], l['id'], m['level_name'], l['label']))
            self.assertEqual(diffs, [(19, 84, '-1', '10')],
                             'only 19:84 may differ from the original metadata; all other labels must match')
        # drawings of the tower floors stay in place (files themselves are not edited by this test)
        for lid in (79, 80, 81, 82, 83, 84, 85, 86):
            self.assertEqual(self.levels[lid][0], 19)
            for rel in (f'{lid}.webp', os.path.join('full', f'{lid}.webp')):
                self.assertTrue(os.path.exists(os.path.join(PUBLIC, rel)), f'missing atlas drawing {rel}')

    def test_generator_applies_exactly_the_19_84_exception(self):
        added = []
        try:
            try:
                import cv2  # noqa: F401
            except Exception:
                fake = types.ModuleType('cv2')
                sys.modules['cv2'] = fake
                added.append('cv2')
            try:
                import skimage.morphology  # noqa: F401
            except Exception:
                sk = types.ModuleType('skimage')
                skm = types.ModuleType('skimage.morphology')
                skm.skeletonize = lambda *a, **k: None
                sk.morphology = skm
                sys.modules['skimage'] = sk
                sys.modules['skimage.morphology'] = skm
                added += ['skimage', 'skimage.morphology']
            spec = importlib.util.spec_from_file_location('build_atlas_contract_test', GEN_PATH)
            gen = importlib.util.module_from_spec(spec)
            spec.loader.exec_module(gen)
        finally:
            for name in added:
                sys.modules.pop(name, None)
        with tempfile.TemporaryDirectory() as td:
            for lid in (84, 85):
                with open(os.path.join(td, f'{lid}.json'), 'w', encoding='utf-8') as f:
                    json.dump({'w': 100, 'h': 50, 'walls': [],
                               'slabs': [[[0, 0], [100, 0], [100, 50], [0, 50]]]}, f)
            gen.PUBLIC = td
            meta_list = [
                {'level_id': 84, 'building_id': 19, 'block': 'A1 ГУК', 'building_name': 'Высотка',
                 'address': 'a', 'level_name': '-1'},
                {'level_id': 85, 'building_id': 19, 'block': 'A1 ГУК', 'building_name': 'Высотка',
                 'address': 'a', 'level_name': '11'},
                # same level id in another building must keep its original caption
                {'level_id': 84, 'building_id': 21, 'block': 'A1 ГУК', 'building_name': 'Крыло',
                 'address': 'a', 'level_name': '-1'},
            ]
            report = {
                84: {'ok': True, 'w': 100, 'h': 50, 'crop': [0, 0, 100, 50], 'size': [100, 50],
                     'slab_area_px': 100, 'slab_area_pct': 2.0},
                85: {'ok': True, 'w': 100, 'h': 50, 'crop': [0, 0, 100, 50], 'size': [100, 50],
                     'slab_area_px': 400, 'slab_area_pct': 8.0},
            }
            gen.write_index_and_shapes(meta_list, report)
            with open(os.path.join(td, 'index.json'), encoding='utf-8') as f:
                out = json.load(f)
            got = {(b['id'], l['id']): l['label'] for b in out['buildings'] for l in b['levels']}
            self.assertEqual(got[(19, 84)], '10')
            self.assertEqual(got[(19, 85)], '11')
            self.assertEqual(got[(21, 84)], '-1',
                             'the correction must apply only to building 19, level 84')


if __name__ == '__main__':
    unittest.main()
