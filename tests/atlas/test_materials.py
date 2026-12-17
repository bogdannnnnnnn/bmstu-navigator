#!/usr/bin/env python3
"""Contract + quality tests for procedural architectural materials (navigator/public/materials)."""
import json
import os
import unittest

import numpy as np
from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))))
MAT_DIR = os.path.join(ROOT, 'navigator', 'public', 'materials')
STUDIO = os.path.join(ROOT, '.studio', 'atlas')
EXPECTED = ['arcade', 'tower', 'palace', 'glass', 'brick', 'ulk', 'zinc', 'verdigris', 'gravel']
FACADES = ['arcade', 'tower', 'palace', 'glass', 'brick', 'ulk']
ROOFS = ['zinc', 'verdigris', 'gravel']
PALETTE_HINT = {
    'arcade': (0xea, 0xd4, 0xa6), 'tower': (0xeb, 0xdf, 0xc9), 'glass': (0x65, 0x9e, 0xaf),
    'zinc': (0x96, 0xa5, 0xb0), 'verdigris': (0x6d, 0x9d, 0x90),
}


def load(name):
    a = np.asarray(Image.open(os.path.join(MAT_DIR, f'{name}.webp')).convert('RGB'), dtype=np.float32) / 255.0
    return a


class MaterialsTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.names = sorted(os.listdir(MAT_DIR))
        cls.imgs = {n: load(n) for n in EXPECTED}
        cls.meta = None
        mp = os.path.join(STUDIO, 'materials_meta.json')
        if os.path.exists(mp):
            cls.meta = json.load(open(mp, encoding='utf-8'))

    def test_exact_files(self):
        self.assertEqual(set(self.names), {f'{n}.webp' for n in EXPECTED},
                         'public/materials must contain exactly the 9 authorized webp files')

    def test_sizes_and_format(self):
        for n in EXPECTED:
            p = os.path.join(MAT_DIR, f'{n}.webp')
            with Image.open(p) as im:
                self.assertEqual(im.format, 'WEBP')
                self.assertEqual(im.size[0], im.size[1], f'{n}: not square')
                self.assertTrue(768 <= im.size[0] <= 1024, f'{n}: size {im.size}')
                self.assertGreater(os.path.getsize(p), 15000, f'{n}: suspiciously small file')

    def test_seamless_wrap_is_consistent_with_internal_periods(self):
        """The wrap jump must match the jump at internal bay boundaries (facades) / seams (roofs)."""
        for n in EXPECTED:
            a = self.imgs[n]
            S = a.shape[1]

            def col_disc(x):
                return float(np.abs(a[:, x % S] - a[:, (x - 1) % S]).mean())

            def row_disc(y):
                return float(np.abs(a[y % S] - a[(y - 1) % S]).mean())

            if n in FACADES:
                bx = [col_disc(i * 256) for i in (1, 2, 3)]
                by = [row_disc(i * 256) for i in (1, 2, 3)]
            else:
                # standing seams / slab joints every 64 px (16 seams), slab joints at 256
                bx = [col_disc(i * 64) for i in range(1, 16)]
                by = [row_disc(i * 256) for i in (1, 2, 3)]
            wx = col_disc(0); wy = row_disc(0)
            self.assertLessEqual(wx, max(bx) * 1.45 + 0.02, f'{n}: horizontal wrap jump {wx:.4f} vs internal max {max(bx):.4f}')
            self.assertLessEqual(wy, max(by) * 1.60 + 0.02, f'{n}: vertical wrap jump {wy:.4f} vs internal max {max(by):.4f}')

    def test_no_black_crush_and_contrast(self):
        for n in EXPECTED:
            a = self.imgs[n]
            lum = 0.2126 * a[..., 0] + 0.7152 * a[..., 1] + 0.0722 * a[..., 2]
            self.assertEqual(float((a.max(axis=2) < 0.08).mean()), 0.0, f'{n}: black pixels present')
            self.assertGreater(float(np.percentile(lum, 1)), 0.10, f'{n}: too dark shadows (p1={np.percentile(lum,1):.3f})')
            self.assertGreater(float(lum.std()), 0.06, f'{n}: contrast too low (std={lum.std():.3f})')
            self.assertLess(float((lum < 0.10).mean()), 0.01, f'{n}: >1% near-black pixels')
            self.assertGreater(float((lum > 0.04).mean()), 0.99, f'{n}: crushed shadows')

    def test_palette_hints(self):
        """Median colour of the key materials must stay near the brief's reference colour."""
        for n, (r, g, b) in PALETTE_HINT.items():
            a = self.imgs[n]
            med = np.median(a.reshape(-1, 3), axis=0) * 255.0
            ref = np.array([r, g, b], np.float32)
            # compare hue: allow brightness shifts (lit facade vs base tone) up to 85 per channel / euclid 130
            dist = float(np.linalg.norm(med - ref))
            self.assertLess(dist, 135.0, f'{n}: median {med.round(0)} too far from hint {ref}')

    def test_facade_layout_spec(self):
        """Each facade tile: 4 equal window bays x 4 floors on ~14 m side; roofs: ~60 cm seams, ~10 m side."""
        if self.meta is None:
            self.skipTest('materials_meta.json not available')
        spec = self.meta['spec']
        for n in FACADES:
            self.assertEqual(spec[n]['kind'], 'facade')
            self.assertEqual(spec[n]['bays'], 4)
            self.assertEqual(spec[n]['floors'], 4)
            self.assertEqual(spec[n]['side_m'], 14)
        for n in ROOFS:
            self.assertEqual(spec[n]['kind'], 'roof')
            self.assertEqual(spec[n]['side_m'], 10)
        for n in ('zinc', 'verdigris'):
            # 16 seams across 10 m -> 0.625 m ~ 60 cm
            self.assertEqual(spec[n]['seams'], 16)
            self.assertAlmostEqual(10.0 / spec[n]['seams'], 0.625, places=3)
        self.assertEqual(spec['gravel']['slabs'], 16)

    def test_contact_sheet(self):
        p = os.path.join(STUDIO, 'materials.jpg')
        self.assertTrue(os.path.exists(p), 'contact sheet .studio/atlas/materials.jpg missing')
        with Image.open(p) as im:
            self.assertGreaterEqual(im.size[0], 1100)
            self.assertLessEqual(im.size[0], 1300)
            self.assertEqual(im.size[0], im.size[1])

    def test_generator_is_local(self):
        """Generator source must not reference network/external services."""
        p = os.path.join(ROOT, 'navigator', 'tools', 'materials', 'generate_materials.py')
        self.assertTrue(os.path.exists(p))
        src = open(p, encoding='utf-8').read()
        for bad in ('urllib', 'requests', 'http://', 'https://', 'socket'):
            self.assertNotIn(bad, src, f'generator must stay offline: found {bad}')


if __name__ == '__main__':
    unittest.main()
