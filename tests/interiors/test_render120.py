#!/usr/bin/env python3
"""Contract tests for tools/interiors/render_south120.py (stdlib only, app-dir agnostic).

Sheet 120 technical ink sheet, p5 + p9 (`120.md`) contract:
  * pure black-and-white local vector, no raster/<text>/external resources, title+desc;
  * layers (bottom -> top): grid, masks, stairs, details, walls, windows, doors,
    dimensions, room-labels, academic-labels, landing-letters; --print appends
    area-schedule, notes;
  * academic room names are read from source room.name (exactly the 43 p9 assignments:
    41 numbers + Столовая + Ж), drawn as the primary inscription in stroke glyphs with
    default weight 2.5 (> inventory 1.55, < wall pen 3.2): normal 24..29, small
    313юа/325юв 16..18, 345/Столовая larger; registered in <g id="academic-labels"> as
    <g data-label data-x data-y data-size data-weight> (data-x/y = centre of the
    cap-height box, same anchor as text_item);
  * the legacy inventory fraction goes below the academic name only when the contour is
    unchanged (38 names); merged / cut / open-gallery records are removed (u6, u16, u35,
    u38, u49, u57; numbers 65, 55, 54, 52, 49, 48, 47, 46, 45, 21, 35, 66, 53, 51, 50);
    u62 (Ж) / u63 (313юа) keep number-only fractions 11 / 12; no collisions in screen or
    print; if a fraction cannot be placed it is dropped, never the academic name;
  * masks layer right after the grid: white bboxes (+5) of every letter, academic name,
    fraction, dimension text and (print) the whole explication + comment, BEFORE all
    drawing layers so grid never crosses lettering and walls/openings are never whitened;
  * profile B (main 3.2 / thin 1.25 / grid 1.0) is the default; profile A is 2.4/1.0/0.8
    on exactly the same geometry; deterministic output;
  * print profile: mm dimensions, number-only inventory fractions, academic names kept,
    area schedule grounded under the arc (x 2820..3960, y 2380..3150), 4 column pairs,
    step 31.5, 2-line comment ending <= 3220.
"""
import contextlib
import io
import json
import math
import os
import re
import subprocess
import sys
import tempfile
import unittest
from collections import Counter
from unittest import mock

HERE = os.path.dirname(os.path.abspath(__file__))
APP_DIR = os.path.abspath(os.path.join(HERE, '..', '..'))
ROOT = os.path.abspath(os.path.join(APP_DIR, '..'))
TOOLS = os.path.join(APP_DIR, 'tools', 'interiors')
if TOOLS not in sys.path:
    sys.path.insert(0, TOOLS)

import render_south120 as render  # noqa: E402
import ink120_glyphs as glyphs  # noqa: E402
import ink120_marks as marks  # noqa: E402

RENDER = os.path.join(TOOLS, 'render_south120.py')
SRC_120 = os.environ.get('NAV120_SRC') or os.path.join(APP_DIR, 'public', 'interiors', '120.json')
PUBLIC_120 = os.path.join(APP_DIR, 'public', 'plans', '120.svg')

PRINT_ORDER = list(render.GROUP_ORDER) + list(render.PRINT_GROUP_ORDER)
SCREEN_ORDER = list(render.GROUP_ORDER)

FORBIDDEN_LITERALS = (
    '<image', '<script', '<text', '<foreignObject', 'href=', '<style',
    '@font-face', '<use ', 'opacity=', 'filter=', 'gradient', 'u:120',
)

# p9 120.md: 41 numbers + Столовая + Ж = 43 assignments, exact node -> name mapping.
P9_NODE_NAMES = {
    3: '300аю', 6: '300ю', 8: '302ю', 9: '304ю', 10: '306ю', 11: '308ю', 12: '310ю',
    13: '312ю', 15: '316ю', 16: 'Столовая', 19: '301ю', 20: '303ю', 21: '303аю',
    23: '305ю', 24: '307ю', 26: '309ю', 27: '311ю', 62: 'Ж', 63: '313юа', 29: '313ю',
    30: '315ю', 31: '317ю', 32: '319ю', 33: '321ю', 34: '323ю', 35: '318ю', 38: '320ю',
    40: '320.1ю', 41: '328ю', 42: '330ю', 43: '330юа', 46: '336ю', 48: '325ю',
    49: '325юв', 50: '327ю', 51: '329ю', 52: '331ю', 53: '333ю', 54: '335ю',
    55: '337ю', 56: '339ю', 58: '339аю', 59: '345',
}
P9_NAMES = list(P9_NODE_NAMES.values())
# merged / cut / removed contours and open gallery: no legacy fraction under the name
P9_NO_FRACTION = {'300ю', 'Столовая', '318ю', '320ю', '325юв'}
P9_SMALL = {'313юа', '325юв'}          # 16..18
P9_LARGE = {'345', 'Столовая'}         # larger than 29
P9_INVALID_NODES = {6, 7, 16, 17, 18, 35, 36, 37, 38, 39, 49, 57}
P9_INVALID_NUMBERS = {'65', '55', '54', '52', '49', '48', '47', '46', '45', '21', '35',
                      '66', '53', '51', '50'}
P9_REMOVED_DIM_VALUE_TAGS = ('u6:', 'u7:', 'u16:', 'u17:', 'u18:', 'u35:', 'u36:', 'u37:',
                             'u38:', 'u39:', 'u49:', 'u57:', 'aux53:', 'aux51:',
                             'hall_B_width', 'below_u18', 'corner_west', 'corner_bevel',
                             'corner_south')
ACADEMIC_WEIGHT = 2.5

# module-level cache shared by test classes so each real build runs once
_CACHE = {}


def built(variant='B', print_mode=False, academic_weight=None):
    key = (variant, print_mode, academic_weight)
    if key not in _CACHE:
        doc = load_doc()
        svg, stats = render.build_svg(doc, variant=variant, print_mode=print_mode,
                                      academic_weight=academic_weight)
        _CACHE[key] = (svg, stats)
    return _CACHE[key]


def load_doc():
    return render.load_source(SRC_120)


def order_for(svg):
    return PRINT_ORDER if '<g id="area-schedule">' in svg else SCREEN_ORDER


def group_section(svg, name):
    """Text of one top-level group (using the fixed group order in the contract)."""
    order = order_for(svg)
    start = svg.index('<g id="%s">' % name)
    k = order.index(name)
    if k + 1 < len(order) and ('<g id="%s">' % order[k + 1]) in svg:
        end = svg.index('<g id="%s">' % order[k + 1])
    else:
        end = svg.index('</svg>')
    return svg[start:end]


def paths_in(text):
    return re.findall(r'<path\b[^>]*/>', text)


def path_d(path_tag):
    m = re.search(r'\bd="([^"]*)"', path_tag)
    return m.group(1) if m else ''


def parse_first_seg(d):
    m = re.match(r'M(-?[\d.]+) (-?[\d.]+) L(-?[\d.]+) (-?[\d.]+)', d)
    if not m:
        return None
    x1, y1, x2, y2 = [float(v) for v in m.groups()]
    return x1, y1, x2, y2


def overlap(a, b, eps=0.01):
    return (min(a[2], b[2]) - max(a[0], b[0]) > eps and
            min(a[3], b[3]) - max(a[1], b[1]) > eps)


def named_rooms(doc):
    return [r for r in doc['rooms'] if str(r.get('name') or '').strip()]


def nearest_unnamed_room(doc, center):
    room = None
    best = None
    for r in doc['rooms']:
        if r.get('node') is not None:
            continue
        c = r.get('center')
        if not c:
            continue
        dist = math.hypot(c[0] - center[0], c[1] - center[1])
        if best is None or dist < best:
            best = dist
            room = r
    if room is None or best > 12.0:
        return None
    return room


def expected_marks(doc):
    """(keys, numbers, with_area, named_fraction_names) that the p9 tables allow for doc."""
    keys, nums, named_frac = [], [], []
    with_area = 0
    for r in doc['rooms']:
        node = r.get('node')
        if node is None or node not in marks.ROOM_MARKS:
            continue
        m = marks.ROOM_MARKS[node]
        if m['number'] is None:
            continue
        keys.append('u%d' % node)
        nums.append(m['number'])
        if m['area'] is not None:
            with_area += 1
        if str(r.get('name') or '').strip():
            named_frac.append(str(r['name']).strip())
    for aux in marks.AUX_MARKS:
        if aux.get('number') is None:
            continue
        if nearest_unnamed_room(doc, aux['center']) is None:
            continue
        keys.append('aux:%s' % aux['number'])
        nums.append(aux['number'])
        if aux.get('area') is not None:
            with_area += 1
    for fl in marks.FREE_LABELS:
        keys.append(fl['id'])
        nums.append(fl['number'])
        if fl.get('area') is not None:
            with_area += 1
    return keys, nums, with_area, named_frac


def expected_dims(doc):
    total = len(render.build_free_dim_specs(doc, False))
    for r in doc['rooms']:
        node = r.get('node')
        if node is not None and node in marks.ROOM_MARKS:
            total += len(marks.ROOM_MARKS[node]['dims'])
    for aux in marks.AUX_MARKS:
        if aux.get('dims') and nearest_unnamed_room(doc, aux['center']) is not None:
            total += len(aux['dims'])
    return total


def make_synthetic_raw():
    """Kept small fixture for cheap geometry-independent unit checks (no layout build)."""
    return {
        'id': 120, 'w': 4096, 'h': 3512, 'unit': 40.3,
        'slabs': [[[222, 222], [878, 222], [878, 678], [222, 678]]],
        'walls': [[[200, 200], [900, 200], [900, 222], [200, 222]]],
        'rooms': [], 'doors': [], 'windows': [], 'stairs': [],
    }


def write_json(path, data):
    with open(path, 'w', encoding='utf-8') as f:
        json.dump(data, f, ensure_ascii=False)
    return path


class Render120ConstantsTest(unittest.TestCase):
    def test_page_and_profiles_constants(self):
        self.assertEqual(render.PAGE_W, 4096)
        self.assertEqual(render.PAGE_H, 3512)
        self.assertEqual(render.DEFAULT_VARIANT, 'B')
        self.assertEqual(set(render.INK_PROFILES.keys()), {'A', 'B'})
        self.assertEqual(render.INK_PROFILES['A'], {'main': 2.4, 'thin': 1.0, 'grid': 0.8})
        self.assertEqual(render.INK_PROFILES['B'], {'main': 3.2, 'thin': 1.25, 'grid': 1.0})
        self.assertEqual(render.SCHEDULE_TITLE, 'ПЛОЩАДИ ПОМЕЩЕНИЙ')
        self.assertEqual(tuple(render.SCHEDULE_HEADERS), ('№', 'М²'))
        self.assertEqual(render.SCHEDULE_ROW_STEP, 31.5)
        self.assertEqual(render.SCHEDULE_SIZE, 18.0)
        self.assertEqual(render.SCHEDULE_REGION, (2820.0, 2380.0, 3960.0, 3150.0))
        self.assertEqual(render.SCHEDULE_COMMENT_MAX_Y, 3220.0)
        self.assertIsInstance(render.GROUP_ORDER, list)
        self.assertEqual(render.GROUP_ORDER[:3], ['grid', 'masks', 'stairs'])
        order = render.GROUP_ORDER
        self.assertLess(order.index('room-labels'), order.index('academic-labels'))
        self.assertLess(order.index('academic-labels'), order.index('landing-letters'))
        for later in ('walls', 'windows', 'doors', 'dimensions', 'room-labels',
                      'academic-labels', 'landing-letters'):
            self.assertLess(order.index('masks'), order.index(later))
        self.assertEqual(render.PRINT_GROUP_ORDER, ['area-schedule', 'notes'])

    def test_academic_typography_constants(self):
        # Astra's approved weight: 2.5 is the single default (chosen between probes 2.0/2.5)
        self.assertEqual(render.ACADEMIC_WEIGHT_DEFAULT, 2.5)
        self.assertEqual(marks.ACADEMIC_WEIGHT_DEFAULT, 2.5)
        self.assertEqual(render.ACADEMIC_GAP, 6.0)
        self.assertEqual(render.ACADEMIC_TRACK, 0.085)
        self.assertGreater(render.ACADEMIC_WEIGHT_DEFAULT, render.TEXT_DIGIT)
        self.assertEqual(render.TEXT_DIGIT, 1.55)
        self.assertLess(render.ACADEMIC_WEIGHT_DEFAULT, render.INK_PROFILES['B']['main'])
        # size classes: small 16..18, normal 24..29, 345 & Столовая larger than 29
        for name in P9_NAMES:
            size = marks.academic_size(name)
            if name in P9_SMALL:
                self.assertTrue(16.0 <= size <= 18.0, (name, size))
            elif name in P9_LARGE:
                self.assertGreater(size, 29.0, name)
            else:
                self.assertTrue(24.0 <= size <= 29.0, (name, size))
        self.assertNotIn('300а.2ю', P9_NAMES)
        self.assertEqual(len(P9_NAMES), 43)
        self.assertEqual(len(set(P9_NAMES)), 43)
        self.assertEqual(sorted(render.resolve_labels(load_doc(), None)[i][0] for i in range(5)),
                         sorted(['А', 'Б', 'В', 'I', 'Д']))

    def test_print_note_lines_and_glyph_coverage(self):
        lines = marks.PRINT_NOTE_LINES
        self.assertGreaterEqual(len(lines), 1)
        self.assertLessEqual(len(lines), 2)
        joined = ' '.join(lines)
        self.assertIn('33', joined)
        self.assertIn('36', joined)
        self.assertIn('ФОТО', joined)
        self.assertNotIn('М2', joined)
        self.assertNotIn('/', joined)
        supported = set(glyphs.CHARS)
        missing = sorted(set(''.join(lines)) - supported)
        self.assertEqual(missing, [], 'unsupported glyphs in PRINT_NOTE_LINES: %r' % missing)
        for ch in render.SCHEDULE_TITLE + ''.join(render.SCHEDULE_HEADERS) + '0123456789,.':
            self.assertIn(ch, supported, ch)
        # every character of all 43 academic names (incl. lowercase ю, а, в, т, о, л, я)
        missing = sorted(set(''.join(P9_NAMES)) - supported)
        self.assertEqual(missing, [], 'unsupported glyphs in p9 room names: %r' % missing)
        for ch in 'аовтляю':
            self.assertIn(ch, supported, ch)
        for name in ('Столовая', '313юа', '325юв', '320.1ю', '339ю', 'Ж'):
            w, polys = glyphs.text_strokes(name, 26.0, render.ACADEMIC_TRACK)
            self.assertGreater(w, 0.0, name)
            self.assertTrue(polys, name)

    def test_glyph_be_open_top_single_lower_bowl_and_ve_unchanged(self):
        # «Б» must not look like «В»: open straight top shelf, no upper bowl, one lower bowl.
        w_b, polys_b = glyphs.text_strokes('Б', 100.0, 0.0)
        w_v, polys_v = glyphs.text_strokes('В', 100.0, 0.0)
        self.assertAlmostEqual(w_b, w_v)
        self.assertEqual(len(polys_b), 3)   # vertical stem + open shelf + one lower bowl
        stem, shelf, lower = polys_b
        self.assertEqual(len(stem), 2)
        self.assertAlmostEqual(stem[0][0], 6.0)
        self.assertAlmostEqual(stem[0][1], 0.0)
        self.assertAlmostEqual(stem[1][0], 6.0)
        self.assertAlmostEqual(stem[1][1], 100.0)
        # open top: straight horizontal segment (0.06,0.02) -> (0.50,0.02), exactly two points
        self.assertEqual(len(shelf), 2)
        self.assertAlmostEqual(shelf[0][0], 6.0)
        self.assertAlmostEqual(shelf[0][1], 2.0)
        self.assertAlmostEqual(shelf[1][0], 50.0)
        self.assertAlmostEqual(shelf[1][1], 2.0)
        # the only curved stroke of «Б» is the lower bowl (nothing curved in the upper half)
        self.assertGreater(len(lower), 10)
        self.assertGreaterEqual(min(p[1] for p in lower), 49.5)
        self.assertGreater(max(p[1] for p in lower), 97.0)
        # «В» keeps two curved bowls (upper + lower) and has no straight top shelf
        self.assertEqual(len(polys_v), 3)
        curved_v = [p for p in polys_v if len(p) > 10]
        self.assertEqual(len(curved_v), 2)
        self.assertLess(min(p[1] for p in curved_v[0]), 10.0)
        self.assertGreater(max(p[1] for p in curved_v[1]), 97.0)
        self.assertFalse(any(len(p) == 2 and abs(p[0][1] - 2.0) < 1e-9 and
                             abs(p[1][1] - 2.0) < 1e-9 for p in polys_v[1:]))
        self.assertEqual(polys_b, glyphs.text_strokes('Б', 100.0, 0.0)[1])
        self.assertNotEqual(polys_b, polys_v)

    def test_p9_marks_table_keeps_only_valid_records(self):
        for node in sorted(P9_INVALID_NODES):
            self.assertNotIn(node, marks.ROOM_MARKS, node)
        self.assertEqual(marks.ROOM_MARKS[62], {'number': '11', 'area': None, 'dims': []})
        self.assertEqual(marks.ROOM_MARKS[63], {'number': '12', 'area': None, 'dims': []})
        self.assertIsNone(marks.ROOM_MARKS[47]['number'])
        self.assertEqual([('t', '3.37'), ('l', '4.10')], marks.ROOM_MARKS[47]['dims'])
        # merged / cut records are gone (not summed or re-invented)
        self.assertNotIn(49, marks.ROOM_MARKS)
        self.assertNotIn(57, marks.ROOM_MARKS)
        self.assertNotIn(6, marks.ROOM_MARKS)
        self.assertNotIn(16, marks.ROOM_MARKS)
        self.assertNotIn(35, marks.ROOM_MARKS)
        self.assertNotIn(38, marks.ROOM_MARKS)
        # auxiliary marks: only unchanged unnamed rooms (61 closet, 13 wc) + cross + tech
        aux_nums = [a.get('number') for a in marks.AUX_MARKS]
        self.assertEqual(aux_nums, ['61', '13', None, None])
        self.assertEqual([a.get('kind') for a in marks.AUX_MARKS if a.get('kind')],
                         ['shaft_cross', 'tech_unnamed'])
        self.assertEqual([fl['id'] for fl in marks.FREE_LABELS],
                         ['hall_B', 'arc_corridor', 'hall_I'])
        self.assertNotIn('corner', [fl['id'] for fl in marks.FREE_LABELS])
        for gone in ('hall_B_width', 'below_u18', 'corner_west', 'corner_bevel', 'corner_south'):
            self.assertNotIn(gone, marks.FREE_DIM_VALUES)
        for kept in ('corr_A_width', 'before_B_1', 'before_B_2', 'long_wall', 'lower_gallery_len',
                     'lower_gallery_w', 'landing_top', 'landing_bottom', 'landing_left',
                     'landing_right', 'stairV_left', 'stairV_bottom', 'stairB_width',
                     'hallI_835', 'hallI_818', 'stairD_left', 'stairD_bottom'):
            self.assertIn(kept, marks.FREE_DIM_VALUES)
        self.assertEqual(len(marks.FREE_DIM_VALUES), 17)
        # static table entries: 52 underlined areas (48 rooms + 61 + 3 free labels)
        entries = render.schedule_entries()
        self.assertEqual(len(entries), 52)
        nums = [n for n, _ in entries]
        self.assertEqual(nums, sorted(nums, key=int))
        self.assertEqual(len(set(nums)), 52)
        for bad in P9_INVALID_NUMBERS:
            self.assertNotIn(bad, nums)

    def test_default_paths(self):
        src = os.path.normpath(render.DEFAULT_SRC)
        out = os.path.normpath(render.DEFAULT_OUT)
        self.assertEqual(src, os.path.normpath(os.path.join(APP_DIR, 'public', 'interiors', '120.json')))
        self.assertEqual(out, os.path.normpath(os.path.join(APP_DIR, 'public', 'plans', '120.svg')))
        self.assertTrue(src.endswith(os.path.join('public', 'interiors', '120.json')), src)
        self.assertTrue(out.endswith(os.path.join('public', 'plans', '120.svg')), out)

    def test_callable_contract(self):
        for name in ('load_source', 'build_svg', 'write_svg', 'check_svg_text',
                     'normalize_label_spec', 'resolve_labels', 'compute_layout',
                     'build_openings', 'build_details', 'schedule_entries', 'main',
                     'place_academic', 'academic_size', 'academic_block_rel',
                     'parse_academic_labels', 'resolve_academic_weight'):
            self.assertTrue(callable(getattr(render, name)), name)
        doc = render.load_source(write_json(
            os.path.join(tempfile.mkdtemp(prefix='r120-syn-'), 'synthetic.json'),
            make_synthetic_raw()))
        self.assertEqual(doc['id'], 120)
        self.assertEqual(doc['unit'], 40.3)
        self.assertEqual(render.parse_academic_labels(''), [])
        self.assertEqual(render.resolve_academic_weight(None), 2.5)
        self.assertEqual(render.resolve_academic_weight(2.0), 2.0)
        for bad in (1.0, 3.5, float('nan')):
            with self.assertRaises(ValueError):
                render.resolve_academic_weight(bad)
        self.assertEqual(render.academic_size('345'), marks.ACADEMIC_SIZE_LARGE['345'])
        self.assertEqual(render.academic_size('313юа'), marks.ACADEMIC_SIZE_SMALL['313юа'])
        self.assertEqual(render.academic_size('300аю'), marks.ACADEMIC_SIZE_DEFAULT)


class RealSheet120Test(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.doc = load_doc()
        cls.svgA, cls.sA = built('A', False)
        cls.svgB, cls.sB = built('B', False)
        cls.svgP, cls.sP = built('B', True)
        cls.layS = render.compute_layout(cls.doc, print_mode=False, prof=render.INK_PROFILES['A'])
        cls.layP = render.compute_layout(cls.doc, print_mode=True, prof=render.INK_PROFILES['B'])
        cls.named = named_rooms(cls.doc)
        cls.by_node = {r.get('node'): r for r in cls.doc['rooms'] if r.get('node') is not None}
        cls.room_poly = {str(r['name']).strip(): r['polygon'] for r in cls.named}

    # --- page / black-and-white / forbidden constructs -------------------------------------
    def test_root_structure_order_and_forbidden_constructs(self):
        for svg in (self.svgA, self.svgB, self.svgP):
            self.assertEqual(svg.splitlines()[0], '<?xml version="1.0" encoding="UTF-8"?>')
            self.assertRegex(
                svg,
                r'<svg[^>]*\bwidth="4096"[^>]*\bheight="3512"[^>]*\bviewBox="0 0 4096 3512"',
            )
            self.assertIn('style="max-width:100vw;max-height:100vh"', svg.splitlines()[1])
            self.assertRegex(svg, r'<rect id="paper"[^>]*fill="#FFFFFF"\s*/>')
            self.assertIn('<title>', svg)
            self.assertIn('<desc>', svg)
            order = order_for(svg)
            present = [n for n in order if ('<g id="%s">' % n) in svg]
            self.assertEqual(present, order)
            positions = [svg.index('<g id="%s">' % name) for name in order]
            self.assertEqual(positions, sorted(positions))
            for bad in FORBIDDEN_LITERALS:
                self.assertNotIn(bad, svg, bad)
            for url in re.findall(r'url\([^)]*\)', svg):
                self.assertTrue(url.startswith('url(#'), url)
            body = svg.split('\n', 1)[1]
            self.assertNotIn('?', body)
            self.assertNotIn('nodeId', svg)
            self.assertEqual(render.check_svg_text(svg), [])
            # 339ю is now a legitimate academic name (exactly once), never an internal code
            self.assertEqual(svg.count('data-label="339ю"'), 1)
            self.assertEqual(svg.count('data-label="339аю"'), 1)
            self.assertEqual(svg.count('data-label="319ю"'), 1)
            self.assertEqual(svg.count('data-label="320.1ю"'), 1)
            self.assertNotIn('300а.2ю', svg)

    def test_black_and_white_only(self):
        for svg in (self.svgA, self.svgB, self.svgP):
            hexes = set(re.findall(r'#[0-9A-Fa-f]{6}', svg))
            self.assertEqual(hexes, {'#000000', '#FFFFFF'})
            self.assertNotIn('rgb(', svg)
            self.assertNotIn('hsl(', svg)
            self.assertEqual(re.findall(r'#[0-9A-Fa-f]{3}\b', svg), [])

    # --- geometry / profile B default / A-B parity -----------------------------------------
    def test_counts_and_stats(self):
        self.assertEqual(self.sB['variant'], 'B')
        self.assertFalse(self.sB['print'])
        self.assertEqual(self.sB['id'], 120)
        self.assertEqual(self.sB['walls'], len(self.doc['walls']))
        self.assertEqual(self.sB['doors'], len(self.doc['doors']))
        self.assertEqual(self.sB['windows'], len(self.doc['windows']))
        self.assertEqual(self.sB['windows'], 85)
        self.assertEqual(self.sB['stairs'], 11)
        self.assertEqual(self.sB['slabs'], 3)
        self.assertGreater(self.sB['wall_union_rings'], 0)
        self.assertGreater(self.sB['wall_union_vertices'], 500)
        self.assertEqual(self.sB['labels'], ['А', 'Б', 'В', 'I', 'Д'])
        self.assertEqual(self.sB['label_warnings'], [])
        self.assertEqual(self.sB['academic_placed'], 43)
        self.assertEqual(sorted(self.sB['academic_names']), sorted(P9_NAMES))
        self.assertEqual(len(set(self.sB['academic_names'])), 43)
        self.assertEqual(self.sB['academic_weight'], 2.5)
        self.assertEqual(self.sB['academic_warnings'], [])
        self.assertEqual(self.sB['academic_fractions_dropped'], [])
        self.assertEqual(self.sB['academic_with_fraction'], 38)
        ek, en, ea, _ = expected_marks(self.doc)
        self.assertEqual(self.sB['marks_placed'], len(ek))
        self.assertEqual(self.sB['marks_placed'], 55)
        self.assertEqual(self.sB['dims_placed'], expected_dims(self.doc))
        self.assertEqual(self.sB['dims_placed'], 124)
        self.assertEqual(self.sB['dims_skipped'], [])
        self.assertEqual(self.sB['masks'], 5 + 55 + 43 + 124)
        self.assertEqual(self.sB['masks'], 227)

    def test_default_is_B_and_actual_widths(self):
        svg_default, s_default = render.build_svg(self.doc)
        self.assertEqual(s_default['variant'], 'B')
        self.assertEqual(s_default['academic_weight'], 2.5)
        self.assertEqual(svg_default, self.svgB)
        self.assertEqual((self.sB['main'], self.sB['thin'], self.sB['grid_width']), (3.2, 1.25, 1.0))
        self.assertEqual((self.sA['main'], self.sA['thin'], self.sA['grid_width']), (2.4, 1.0, 0.8))

        def widths(svg):
            grid = group_section(svg, 'grid')
            walls = group_section(svg, 'walls')
            win = group_section(svg, 'windows')
            doors = group_section(svg, 'doors')
            stairs = group_section(svg, 'stairs')
            details = group_section(svg, 'details')
            acad = group_section(svg, 'academic-labels')
            return {
                'grid': re.search(r'stroke-width="([^"]*)"', grid).group(1),
                'walls': re.search(r'stroke-width="([^"]*)"', walls).group(1),
                'window_thin': re.search(r'stroke-width="([^"]*)"', win).group(1),
                'door_face_thin': re.search(r'stroke-width="([^"]*)"', doors).group(1),
                'stair_thin': re.search(r'stroke-width="([^"]*)"', stairs).group(1),
                'details_thin': re.search(r'stroke-width="([^"]*)"', details).group(1),
                'academic': sorted(set(re.findall(r'stroke-width="([^"]*)"', acad))),
            }

        self.assertEqual(widths(self.svgA), {'grid': '0.8', 'walls': '2.4', 'window_thin': '1',
                                             'door_face_thin': '1', 'stair_thin': '1',
                                             'details_thin': '1', 'academic': ['2.5']})
        self.assertEqual(widths(self.svgB), {'grid': '1', 'walls': '3.2', 'window_thin': '1.25',
                                             'door_face_thin': '1.25', 'stair_thin': '1.25',
                                             'details_thin': '1.25', 'academic': ['2.5']})
        tick_ws = [re.search(r'stroke-width="([^"]*)"', p).group(1)
                   for p in paths_in(group_section(self.svgB, 'doors'))[2::3]]
        self.assertEqual(set(tick_ws), {'3.2'})
        rooms = group_section(self.svgB, 'room-labels')
        self.assertIn('stroke-width="1.55"', rooms)   # inventory digits
        self.assertIn('stroke-width="1.25"', rooms)   # rule = thin
        self.assertIn('stroke-width="1.35"', group_section(self.svgB, 'dimensions'))
        self.assertIn('stroke-width="2.45"', group_section(self.svgB, 'landing-letters'))
        acad = group_section(self.svgB, 'academic-labels')
        self.assertEqual(acad.count('<g data-label='), 43)
        self.assertEqual(len(paths_in(acad)), 43)
        self.assertEqual(acad.count('stroke-width="2.5"'), 43)
        self.assertEqual(acad.count('data-weight="2.5"'), 43)

    def test_same_geometry_for_A_and_B(self):
        dA = re.findall(r'\bd="([^"]*)"', self.svgA)
        dB = re.findall(r'\bd="([^"]*)"', self.svgB)
        self.assertEqual(dA, dB)
        self.assertGreater(len(dA), 300)
        self.assertEqual(group_section(self.svgA, 'academic-labels'),
                         group_section(self.svgB, 'academic-labels'))
        for key in ('marks_placed', 'dims_placed', 'dims_skipped', 'grid', 'labels',
                    'wall_union_rings', 'masks', 'academic_placed', 'academic_names',
                    'academic_weight', 'academic_with_fraction', 'academic_warnings',
                    'academic_fractions_dropped'):
            self.assertEqual(self.sA[key], self.sB[key], key)
        self.assertIn('variant A', self.svgA)
        self.assertIn('variant B', self.svgB)
        self.assertNotIn('variant B', self.svgA)
        self.assertNotIn('variant A', self.svgB)
        self.assertNotEqual(len(self.svgA), len(self.svgB))

    def test_grid_dash_step_and_masks_layer(self):
        for svg, stats, width in ((self.svgA, self.sA, '0.8'), (self.svgB, self.sB, '1')):
            grid = group_section(svg, 'grid')
            self.assertIn('stroke-dasharray="42 9 2 9"', grid)
            self.assertIn('stroke-width="%s"' % width, grid)
            self.assertEqual(grid.count('<path'), 1)
            xs = stats['grid']['x_lines']
            ys = stats['grid']['y_lines']
            self.assertGreaterEqual(len(xs), 6)
            self.assertGreaterEqual(len(ys), 5)
            self.assertAlmostEqual(stats['grid']['step'], 604.5)
            for a, b in zip(xs, xs[1:]):
                self.assertAlmostEqual(b - a, 604.5, places=6)
            for a, b in zip(ys, ys[1:]):
                self.assertAlmostEqual(b - a, 604.5, places=6)
            order = order_for(svg)
            self.assertEqual(order[order.index('grid') + 1], 'masks')
            mi = svg.index('<g id="masks">')
            me = svg.index('</g>', mi)
            self.assertLess(svg.index('<g id="grid">'), mi)
            for later in ('stairs', 'details', 'walls', 'windows', 'doors', 'dimensions',
                          'room-labels', 'academic-labels', 'landing-letters'):
                self.assertLess(me, svg.index('<g id="%s">' % later))
                self.assertGreater(mi, svg.index('</g>', svg.index('<g id="grid">')))
            masks = group_section(svg, 'masks')
            rects = re.findall(r'<rect\b[^>]*/>', masks)
            self.assertEqual(len(rects), stats['masks'])
            self.assertEqual(len(rects), 227)
            for r in rects:
                self.assertIn('fill="#FFFFFF"', r)
                self.assertNotIn('stroke=', r)
            # no other text masks elsewhere: the only <rect> outside paper is in `masks`
            self.assertEqual(len(re.findall(r'<rect\b[^>]*/>', svg)), 1 + stats['masks'])
            self.assertEqual(group_section(svg, 'room-labels').count('<rect'), 0)
            self.assertEqual(group_section(svg, 'academic-labels').count('<rect'), 0)
            self.assertIn('fill="#FFFFFF" stroke="#000000"', group_section(svg, 'walls'))

    def test_walls_union_and_details(self):
        walls = group_section(self.svgB, 'walls')
        self.assertEqual(walls.count('<path'), 1)
        self.assertIn('fill="#FFFFFF"', walls)
        self.assertIn('stroke="#000000"', walls)
        self.assertIn('fill-rule="nonzero"', walls)
        self.assertNotIn('clipPath', self.svgB)
        self.assertNotIn('<clipPath', self.svgB)
        details = group_section(self.svgB, 'details')
        self.assertEqual(details.count('<path'), 1)
        self.assertIn('stroke="#000000"', details)
        self.assertIn('stroke-width="1.25"', details)

    def test_physical_openings_doors_and_windows(self):
        openings = render.build_openings(self.doc)
        self.assertEqual(Counter(o['kind'] for o in openings),
                         {'door': len(self.doc['doors']), 'window': len(self.doc['windows'])})
        self.assertEqual(sum(1 for o in openings if o['kind'] == 'window'), 85)
        self.assertEqual(sum(1 for o in openings if o['kind'] == 'door'), len(self.doc['doors']))
        wall_idx = render.PolyIndex(self.doc['walls'])
        for op in openings:
            self.assertFalse(wall_idx.contains(*op['c']), op['wall'])
            for a in (op['a0'] - 2.0, op['a1'] + 2.0):
                self.assertTrue(wall_idx.contains(*render.op_pt(op, a, 0.0)), op['wall'])
            self.assertGreater(op['thickness'], 0.0)
            self.assertGreater(op['a1'] - op['a0'], 20.0)

        doors = group_section(self.svgB, 'doors')
        dgroups = re.findall(r'<g>(.*?)</g>', doors, re.S)
        self.assertEqual(len(dgroups), len(self.doc['doors']))
        tick_lens = []
        for g in dgroups:
            ps = paths_in(g)
            self.assertEqual(len(ps), 3, g[:120])
            self.assertIn('fill="#FFFFFF" stroke="none"', ps[0])
            self.assertIn('stroke-width="1.25"', ps[1])
            self.assertEqual(path_d(ps[1]).count('M'), 2)
            self.assertIn('stroke-width="3.2"', ps[2])
            self.assertEqual(path_d(ps[2]).count('M'), 1)
            seg = parse_first_seg(path_d(ps[2]))
            self.assertIsNotNone(seg)
            x1, y1, x2, y2 = seg
            tick_lens.append(((x2 - x1) ** 2 + (y2 - y1) ** 2) ** 0.5)
        self.assertTrue(all(35.5 <= v <= 50.5 for v in tick_lens), (min(tick_lens), max(tick_lens)))

        windows = group_section(self.svgB, 'windows')
        wgroups = re.findall(r'<g>(.*?)</g>', windows, re.S)
        self.assertEqual(len(wgroups), 85)
        line_counts = []
        for g in wgroups:
            ps = paths_in(g)
            self.assertEqual(len(ps), 2, g[:120])
            self.assertIn('fill="#FFFFFF" stroke="none"', ps[0])
            self.assertIn('stroke-width="1.25"', ps[1])
            line_counts.append(path_d(ps[1]).count('M'))
        self.assertTrue(all(n >= 3 for n in line_counts), line_counts)
        self.assertEqual(len(line_counts), 85)
        self.assertEqual(sum(line_counts), 85 * 3 + 2)   # wide double window u35 has +2 mullion
        self.assertEqual(Counter(line_counts), {3: 84, 5: 1})

    def test_stairs_steps_and_open_arrowheads_follow_flight(self):
        stairs = group_section(self.svgB, 'stairs')
        groups = re.findall(r'<g>(.*?)</g>', stairs, re.S)
        self.assertEqual(len(groups), 11)
        steps_expected = [s['steps'] - 1 for s in self.doc['stairs']]
        step_counts = []
        arrows = []
        for g in groups:
            ps = paths_in(g)
            self.assertEqual(len(ps), 3, g[:120])
            self.assertIn('fill="#FFFFFF"', ps[0])
            step_counts.append(path_d(ps[1]).count('M'))
            ad = path_d(ps[2])
            self.assertNotIn('Z', ad)
            self.assertEqual(ad.count('M'), 2)
            self.assertEqual(ad.count('L'), 3)
            seg = parse_first_seg(ad)
            self.assertIsNotNone(seg)
            x1, y1, x2, y2 = seg
            arrows.append((x2 - x1, y2 - y1))
        self.assertEqual(step_counts, steps_expected)
        self.assertEqual(step_counts, [9, 9, 10, 10, 7, 8, 7, 10, 7, 7, 7])
        self.assertLess(arrows[0][0], -50)
        self.assertGreater(arrows[1][0], 50)
        self.assertGreater(arrows[2][1], 50)
        self.assertLess(arrows[3][1], -50)
        self.assertGreater(arrows[4][0], 50)
        self.assertLess(arrows[5][0], -50)
        self.assertGreater(arrows[6][0], 50)
        self.assertLess(arrows[7][0], -50)
        self.assertGreater(arrows[8][0], 50)
        self.assertGreater(arrows[9][0], 50)
        self.assertLess(arrows[10][0], -50)

    # --- academic labels (p9) ---------------------------------------------------------------
    def test_academic_names_come_from_source_room_name(self):
        doc_names = [str(r['name']).strip() for r in self.named]
        self.assertEqual(len(doc_names), 43)
        self.assertEqual(sorted(doc_names), sorted(P9_NAMES))
        self.assertEqual(len(set(doc_names)), 43)
        for node, name in P9_NODE_NAMES.items():
            self.assertIn(node, self.by_node, 'room u:120:%d missing' % node)
            self.assertEqual(str(self.by_node[node].get('name') or '').strip(), name, node)
        # no other node carries a name; unnamed rooms stay unnamed
        named_nodes = {r.get('node') for r in self.named}
        self.assertEqual(named_nodes, set(P9_NODE_NAMES))
        self.assertEqual([a['name'] for a in self.layS['academic']], doc_names)
        self.assertEqual([a['name'] for a in self.layP['academic']], doc_names)

    def test_academic_layer_svg_contract_screen_and_print(self):
        for svg, lay in ((self.svgB, self.layS), (self.svgP, self.layP)):
            acad = group_section(svg, 'academic-labels')
            self.assertEqual(acad.count('<g data-label='), 43)
            self.assertEqual(len(paths_in(acad)), 43)
            parsed = render.parse_academic_labels(acad)
            self.assertEqual(len(parsed), 43)
            self.assertEqual([p['label'] for p in parsed], [a['name'] for a in lay['academic']])
            self.assertEqual(len(set(p['label'] for p in parsed)), 43)
            self.assertEqual(sorted(p['label'] for p in parsed), sorted(P9_NAMES))
            for p, a in zip(parsed, lay['academic']):
                self.assertEqual(p['weight'], 2.5, p['label'])
                self.assertEqual(a['weight'], 2.5, p['label'])
                self.assertAlmostEqual(p['x'], a['cx'], delta=0.006)
                self.assertAlmostEqual(p['y'], a['cy'], delta=0.006)
                self.assertAlmostEqual(p['size'], a['size'], delta=0.006)
                # data-x/data-y = anchor centre of the cap-height box: the anchor lies inside
                # the ink bbox; vertically the cap-height box is symmetric (side bearings of
                # the first/last glyph may shift the ink bbox centre horizontally by <0.1 size)
                self.assertTrue(a['bbox'][0] < a['cx'] < a['bbox'][2], a['name'])
                self.assertTrue(a['bbox'][1] < a['cy'] < a['bbox'][3], a['name'])
                self.assertLess(abs((a['bbox'][1] + a['bbox'][3]) * 0.5 - a['cy']),
                                0.1 * a['size'] + 0.5, a['name'])
                self.assertLess(abs((a['bbox'][0] + a['bbox'][2]) * 0.5 - a['cx']),
                                0.1 * a['size'] + 0.5, a['name'])
                name = a['name']
                if name in P9_SMALL:
                    self.assertTrue(16.0 <= a['size'] <= 18.0, (name, a['size']))
                elif name in P9_LARGE:
                    self.assertGreater(a['size'], 29.0, name)
                else:
                    self.assertTrue(24.0 <= a['size'] <= 29.0, (name, a['size']))
                # normal & large academic names are bigger than the 19 px inventory digits;
                # only the two tiny rooms (313юа, 325юв) are allowed 16..18 by the p9 spec
                if name not in P9_SMALL:
                    self.assertGreater(a['size'], render.DIGIT_SIZE, name)
        self.assertEqual(group_section(self.svgB, 'academic-labels').count('transform='), 0)
        # exactly one registered label per p9 name in both profiles
        for name in P9_NAMES:
            self.assertEqual(self.svgB.count('data-label="%s"' % name), 1, name)
            self.assertEqual(self.svgP.count('data-label="%s"' % name), 1, name)

    def test_academic_placement_inside_rooms_without_collisions(self):
        for lay, is_print in ((self.layS, False), (self.layP, True)):
            self.assertEqual(lay['academic_warnings'], [])
            self.assertEqual(lay['fraction_dropped'], [])
            self.assertEqual(lay['letter_warnings'], [])
            self.assertEqual(lay['mark_warnings'], [])
            ctx = lay['ctx']
            self.assertEqual(len(lay['academic']), 43)
            for ac in lay['academic']:
                name = ac['name']
                poly = self.room_poly[name]
                # the academic name itself lies completely inside its own room polygon
                self.assertTrue(render._rect_inside_poly(ac['item']['bbox'], poly, 0.0), name)
                self.assertTrue(render._rect_inside_poly(ac['rect'], poly, 0.0), name)
                # untouched by walls, room polygon edges/opening ticks/details and placed boxes
                self.assertFalse(ctx.wall_hit(ac['rect']), name)
                self.assertFalse(ctx.seg_hit(ac['rect'], 0.0), name)
                self.assertFalse(ctx.box_hit(ac['rect'], 0.0, ignore='academic:' + name), name)
                self.assertFalse(ctx.lines_hit_rect(ac['rect'], 0.0), name)
                # mask = ink bbox + 5 units, exactly
                for side in range(4):
                    self.assertAlmostEqual(abs(ac['mask_rect'][side] - ac['bbox'][side]), 5.0,
                                           places=6)
                self.assertEqual(tuple(ac['mask_rect']) in [tuple(m) for m in lay['masks']], True,
                                 name)
                # secondary fraction only under unchanged contours
                expected_frac = name not in P9_NO_FRACTION
                self.assertEqual(ac['has_fraction'], expected_frac, name)
                self.assertFalse(ac['fraction_dropped'], name)
                if expected_frac:
                    key = 'u%d' % ac['node']
                    mk = [m for m in lay['marks'] if m['key'] == key]
                    self.assertEqual(len(mk), 1, key)
                    mk = mk[0]
                    self.assertEqual(mk['academic'], name)
                    self.assertEqual(mk['number'], marks.ROOM_MARKS[ac['node']]['number'])
                    self.assertEqual(mk['area'], marks.ROOM_MARKS[ac['node']]['area'])
                    self.assertGreater(mk['cy'], ac['cy'], name)   # fraction sits below the name
                    self.assertLessEqual(mk['cy'] - ac['size'] * 0.5, mk['cy'])
            # 38 names carry the legacy fraction, 5 do not
            self.assertEqual(sorted(a['name'] for a in lay['academic'] if a['has_fraction']),
                             sorted(set(P9_NAMES) - P9_NO_FRACTION))
            # no stale mark survives for merged / cut / gallery / removed aux records
            keys = [m['key'] for m in lay['marks']]
            nums = [m['number'] for m in lay['marks']]
            self.assertEqual(len(set(keys)), len(keys))
            for node in (6, 7, 16, 17, 18, 35, 36, 37, 38, 39, 49, 57):
                self.assertNotIn('u%d' % node, keys, node)
            for aux in ('aux:51', 'aux:53', 'aux:11', 'aux:12'):
                self.assertNotIn(aux, keys, aux)
            self.assertNotIn('corner', keys)
            for bad in P9_INVALID_NUMBERS:
                self.assertNotIn(bad, nums, bad)

    def test_no_text_collisions_screen_and_print(self):
        for lay in (self.layS, self.layP):
            rects = []
            for ac in lay['academic']:
                rects.append((ac['bbox'], 'academic:' + ac['name']))
            for mk in lay['marks']:
                rects.append((mk['rect'], 'mark:' + mk['number']))
            for lt in lay['letters']:
                rects.append((lt['item']['bbox'], 'letter:' + lt['text']))
            for dm in lay['dims']:
                rects.append((dm['text']['bbox'], 'dim:' + str(dm.get('tag', ''))))
            self.assertEqual(len(rects), 43 + len(lay['marks']) + 5 + len(lay['dims']))
            for i in range(len(rects)):
                a, na = rects[i]
                for j in range(i + 1, len(rects)):
                    b, nb = rects[j]
                    self.assertFalse(overlap(a, b), '%s overlaps %s' % (na, nb))

    def test_marks_and_schedule_only_actual(self):
        ek, en, ea, named_frac = expected_marks(self.doc)
        self.assertEqual(len(ek), 55)
        self.assertEqual(len(named_frac), 38)
        self.assertEqual(sorted(named_frac), sorted(set(P9_NAMES) - P9_NO_FRACTION))
        self.assertEqual(ea, 52)
        for lay, is_print in ((self.layS, False), (self.layP, True)):
            marks_list = lay['marks']
            self.assertEqual(len(marks_list), len(ek))
            self.assertEqual(sorted(m['key'] for m in marks_list if m['key'].startswith('u')),
                             sorted(k for k in ek if k.startswith('u')))
            self.assertEqual(sorted(m['key'] for m in marks_list if not m['key'].startswith('u')),
                             sorted(k for k in ek if not k.startswith('u')))
            self.assertEqual(sum(1 for m in marks_list if m['has_area']), ea)
            self.assertEqual(sorted(m['number'] for m in marks_list), sorted(en))
            with_acad = [m for m in marks_list if m.get('academic')]
            self.assertEqual(len(with_acad), 38)
            self.assertEqual(sorted(m['academic'] for m in with_acad), sorted(named_frac))
            # number-only legacy fractions: 11 (Ж), 12 (313юа), 13 (aux wc)
            self.assertEqual(sorted(m['number'] for m in marks_list if not m['has_area']),
                             ['11', '12', '13'])
            # every mark/fraction mask is in the masks layer: rect inflated by 3
            mask_tuples = [tuple(round(v, 6) for v in r) for r in lay['masks']]
            for mk in marks_list:
                r = mk['mask_rect']
                exp = render._inflate_rect(mk['rect'], 3.0)
                self.assertEqual(tuple(round(v, 3) for v in r), tuple(round(v, 3) for v in exp))
                self.assertIn(tuple(round(v, 6) for v in r), mask_tuples)
            self.assertEqual(len(lay['masks']),
                             5 + len(marks_list) + 43 + len(lay['dims']) + (2 if is_print else 0))

    # --- screen / print labels & dimensions ------------------------------------------------
    def test_screen_dimensions_metres(self):
        self.assertEqual(len(self.layS['dims']), expected_dims(self.doc))
        self.assertEqual(len(self.layS['dims']), 124)
        vals = [d['value'] for d in self.layS['dims']]
        for sample in ('6,25', '14,23', '20,60', '24,15', '33,09', '2,83', '8,18', '2,95',
                       '5,92'):
            self.assertIn(sample, vals, sample)
        for gone in ('6,58', '6,38', '6,40', '4,83'):
            self.assertNotIn(gone, vals, gone)
        for v in vals:
            self.assertRegex(v, r'^\d+,\d+$')
        tags = [d.get('tag', '') for d in self.layS['dims']]
        for bad in P9_REMOVED_DIM_VALUE_TAGS:
            self.assertFalse(any(t == bad or t.startswith(bad) for t in tags), bad)
        self.assertEqual(self.layS['skipped'], [])
        dims = group_section(self.svgB, 'dimensions')
        self.assertEqual(dims.count('<g>'), len(self.layS['dims']))
        tpaths = re.findall(r'<g>\s*(?:<path\b[^>]*/>\s*)?<path\b[^>]*/>\s*</g>', dims, re.S)
        self.assertTrue(any('stroke-width="1.35"' in p for p in tpaths))

    def test_print_profile_layers_marks_and_schedule(self):
        self.assertTrue(self.sP['print'])
        self.assertEqual(self.sP['variant'], 'B')
        self.assertEqual(self.sP['academic_weight'], 2.5)
        self.assertEqual(self.sP['layers'], PRINT_ORDER)
        self.assertEqual(self.sP['marks_placed'], 55)
        self.assertEqual(self.sP['dims_placed'], 124)
        self.assertEqual(self.sP['dims_skipped'], [])
        self.assertEqual(self.sP['academic_placed'], 43)
        self.assertEqual(self.sP['academic_warnings'], [])
        self.assertEqual(self.sP['academic_fractions_dropped'], [])
        self.assertEqual(self.sP['schedule_entries'], 52)
        self.assertEqual(self.sP['schedule_title'], 'ПЛОЩАДИ ПОМЕЩЕНИЙ')
        self.assertEqual(self.sP['schedule_headers'], ['№', 'М²'])
        self.assertEqual(self.sP['schedule_row_step'], 31.5)
        self.assertEqual(self.sP['schedule_size'], 18.0)
        x0, y0, x1, y1 = self.sP['schedule_bounds']
        self.assertGreaterEqual(x0, 2820.0)
        self.assertGreaterEqual(y0, 2380.0)
        self.assertLessEqual(x1, 3960.0)
        self.assertLessEqual(y1, 3150.0)
        nx0, ny0, nx1, ny1 = self.sP['note_bounds']
        self.assertLessEqual(ny1, 3220.0)
        self.assertGreaterEqual(nx0, 2820.0)
        self.assertLessEqual(nx1, 3960.0)
        self.assertLessEqual(ny1, 3150.0)
        self.assertGreater(nx0, 0.0)

        # print: inventory fractions are number-only on the plan (areas live in the schedule)
        p_marks = self.layP['marks']
        self.assertEqual(len(p_marks), 55)
        self.assertEqual(sum(1 for m in p_marks if m['has_area']), 52)
        p_labels = group_section(self.svgP, 'room-labels')
        self.assertEqual(p_labels.count('<rect'), 0)
        self.assertEqual(len(paths_in(p_labels)), 55)
        self.assertEqual(len(re.findall(r'stroke-linecap="butt"', p_labels)), 0)
        self.assertEqual(len(render.schedule_entries(p_marks)), 52)
        self.assertEqual(render.schedule_entries(p_marks), render.schedule_entries(self.layS['marks']))
        self.assertEqual(render.schedule_entries(), render.schedule_entries(p_marks))

        sch = group_section(self.svgP, 'area-schedule')
        sch_paths = paths_in(sch)
        self.assertEqual(len(sch_paths), 3)
        # text path: title (1) + 8 headers + 2*52 entries = 113 items (>= 1 subpath per item)
        self.assertIn('stroke-width="1.3"', sch_paths[0])
        self.assertGreaterEqual(path_d(sch_paths[0]).count('M'), 113)
        # 52 underlined areas, light weight; 4 light separators (1 header rule + 3 verticals)
        self.assertIn('stroke-width="0.8"', sch_paths[1])
        self.assertEqual(path_d(sch_paths[1]).count('M'), 52)
        self.assertIn('stroke-width="0.8"', sch_paths[2])
        self.assertEqual(path_d(sch_paths[2]).count('M'), 4)
        nt = group_section(self.svgP, 'notes')
        nt_paths = paths_in(nt)
        self.assertEqual(len(nt_paths), 1)
        self.assertIn('stroke-width="1.15"', nt_paths[0])
        self.assertGreaterEqual(path_d(nt_paths[0]).count('M'), 2)
        self.assertEqual(len(marks.PRINT_NOTE_LINES), 2)
        # print masks: 5 letters + 55 marks + 43 academic + 124 dims + schedule + notes = 229
        self.assertEqual(self.sP['masks'], 229)
        self.assertEqual(len(self.layP['masks']), 229)
        masks = group_section(self.svgP, 'masks')
        rects = re.findall(r'<rect\b[^>]*/>', masks)
        self.assertEqual(len(rects), 229)

        def rect_vals(tag):
            vals = {k: float(v) for k, v in re.findall(r'\b(x|y|width|height)="([\d.-]+)"', tag)}
            return vals['x'], vals['y'], vals['x'] + vals['width'], vals['y'] + vals['height']

        rsch = rect_vals(rects[-2])
        rnote = rect_vals(rects[-1])
        self.assertLessEqual(rsch[0], x0 - 4.5)
        self.assertLessEqual(rsch[1], y0 - 4.5)
        self.assertGreaterEqual(rsch[2], x1 + 4.5)
        self.assertGreaterEqual(rsch[3], y1 + 4.5)
        self.assertLessEqual(rnote[0], nx0 - 4.5)
        self.assertGreaterEqual(rnote[2], nx1 + 4.5)
        self.assertGreaterEqual(rnote[3], ny1 + 4.5)
        self.assertLessEqual(rnote[3], 3150.0)
        self.assertLess(self.svgP.index('<g id="grid">'), self.svgP.index('<g id="masks">'))
        self.assertLess(self.svgP.index('<g id="masks">'), self.svgP.index('<g id="walls">'))
        self.assertLess(self.svgP.index('<g id="academic-labels">'),
                        self.svgP.index('<g id="landing-letters">'))
        self.assertLess(self.svgP.index('<g id="landing-letters">'),
                        self.svgP.index('<g id="area-schedule">'))
        self.assertLess(self.svgP.index('<g id="area-schedule">'), self.svgP.index('<g id="notes">'))

    def test_print_dimensions_in_mm(self):
        self.assertEqual(len(self.layP['dims']), expected_dims(self.doc))
        self.assertEqual(len(self.layP['dims']), 124)
        vals = [d['value'] for d in self.layP['dims']]
        self.assertTrue(all(v.isdigit() for v in vals))
        for sample in ('6250', '14230', '20600', '24150', '33090', '2830', '8180', '2950'):
            self.assertIn(sample, vals, sample)
        self.assertNotIn('6,25', vals)
        for gone in ('6580', '6380', '6400', '4830'):
            self.assertNotIn(gone, vals, gone)
        tagsS = [d.get('tag') for d in self.layS['dims']]
        tagsP = [d.get('tag') for d in self.layP['dims']]
        self.assertEqual(tagsS, tagsP)

    def test_academic_weight_override(self):
        svg20, s20 = built('B', False, 2.0)
        self.assertEqual(s20['academic_weight'], 2.0)
        self.assertEqual(s20['academic_placed'], 43)
        self.assertEqual(s20['academic_warnings'], [])
        acad = group_section(svg20, 'academic-labels')
        self.assertEqual(acad.count('data-weight="2"'), 43)
        self.assertEqual(acad.count('stroke-width="2"'), 43)
        self.assertEqual(acad.count('data-weight="2.5"'), 0)
        self.assertEqual(acad.count('stroke-width="2.5"'), 0)
        self.assertEqual(render.parse_academic_labels(acad)[0]['weight'], 2.0)
        # only the lettering pen changes; walls stay identical and every label/fraction/dim is
        # still placed (fractions may sit 0.1-0.3 px differently because the block height
        # includes the academic stroke half-width)
        self.assertEqual(group_section(svg20, 'walls'), group_section(self.svgB, 'walls'))
        for key in ('marks_placed', 'dims_placed', 'dims_skipped', 'academic_placed',
                    'academic_names', 'academic_with_fraction', 'academic_warnings',
                    'academic_fractions_dropped', 'masks'):
            self.assertEqual(s20[key], self.sB[key], key)
        with self.assertRaises(ValueError):
            render.build_svg(self.doc, academic_weight=0.5)

    # --- determinism / release consistency --------------------------------------------------
    def test_determinism_in_memory(self):
        svg2, stats2 = render.build_svg(self.doc, variant='B')
        self.assertEqual(svg2, self.svgB)
        self.assertEqual(stats2, self.sB)
        svg3, stats3 = render.build_svg(self.doc, variant='A')
        self.assertEqual(svg3, self.svgA)
        self.assertEqual(stats3, self.sA)

    def test_write_svg_temp_determinism_and_bytes(self):
        with tempfile.TemporaryDirectory() as td:
            a = os.path.join(td, 'a.svg')
            b = os.path.join(td, 'b.svg')
            st1 = render.write_svg(self.doc, a)
            st2 = render.write_svg(self.doc, b)
            self.assertEqual(st1['bytes'], st2['bytes'])
            self.assertEqual(st1['bytes'], len(self.svgB.encode('utf-8')))
            with open(a, 'rb') as f1, open(b, 'rb') as f2:
                ba, bb = f1.read(), f2.read()
            self.assertEqual(ba, bb)
            self.assertEqual(ba.decode('utf-8'), self.svgB)
            self.assertEqual(st1['variant'], 'B')
            self.assertFalse(st1['print'])
            self.assertEqual(st1['academic_weight'], 2.5)
            self.assertEqual(render.check_svg_text(ba.decode('utf-8')), [])

    def test_public_sheet_matches_default_B_if_present(self):
        if os.environ.get('NAV120_SRC'):
            self.skipTest('NAV120_SRC override is for probe fixtures only')
        if not os.path.exists(PUBLIC_120):
            self.skipTest('public/plans/120.svg is not present')
        with open(PUBLIC_120, encoding='utf-8') as f:
            disk = f.read()
        self.assertEqual(disk, self.svgB)
        self.assertEqual(render.check_svg_text(disk), [])
        self.assertEqual(disk.count('<g id="academic-labels">'), 1)
        self.assertEqual(disk.count('data-label='), 43)


class CheckSvgTextTest(unittest.TestCase):
    BASE = (
        '<?xml version="1.0" encoding="UTF-8"?>\n'
        '<svg xmlns="http://www.w3.org/2000/svg" width="4096" height="3512" '
        'viewBox="0 0 4096 3512">'
        '<title>План 120</title><desc>Описание</desc>'
        '<rect id="paper" x="0" y="0" width="4096" height="3512" fill="#FFFFFF"/>'
        '<g id="academic-labels"></g>'
        '</svg>'
    )

    def test_base_is_valid(self):
        self.assertEqual(render.check_svg_text(self.BASE), [])
        with_label = self.BASE.replace(
            '<g id="academic-labels"></g>',
            '<g id="academic-labels"><g data-label="339ю" data-x="1" data-y="2" '
            'data-size="26" data-weight="2.5"><path d="M0 0 L1 1" fill="none" '
            'stroke="#000000" stroke-width="2.5"/></g></g>')
        self.assertEqual(render.check_svg_text(with_label), [])
        labels = render.parse_academic_labels(with_label)
        self.assertEqual(labels, [{'label': '339ю', 'x': 1.0, 'y': 2.0, 'size': 26.0,
                                   'weight': 2.5}])

    def test_local_url_is_allowed(self):
        svg = self.BASE.replace('</svg>', '<g clip-path="url(#local-id)"></g></svg>')
        self.assertEqual(render.check_svg_text(svg), [])

    def test_forbidden_constructs_detected(self):
        payloads = [
            '<image x="0" y="0"/>', '<script>1</script>', '<text>x</text>',
            '<foreignObject></foreignObject>', '<a href="x"/>',
            '<iframe/>', '<style></style>', '<use x="1"/>',
            '<path fill="url(http://example.invalid/x)"/>',
            '<path opacity="0.5"/>', '<path d="M0 0" filter="url(#f)"/>',
            '<path d="M0 0" data-x="u:120:1"/>',
        ]
        for payload in payloads:
            svg = self.BASE.replace('</svg>', payload + '</svg>')
            self.assertNotEqual(render.check_svg_text(svg), [], payload)
        svg = self.BASE.replace('</svg>', '<path d="M0 0"/>@font-face</svg>')
        self.assertNotEqual(render.check_svg_text(svg), [])

    def test_academic_registration_and_coordinates_required(self):
        no_group = self.BASE.replace('<g id="academic-labels"></g>', '')
        self.assertNotEqual(render.check_svg_text(no_group), [])
        bad = self.BASE.replace(
            '<g id="academic-labels"></g>',
            '<g id="academic-labels"><g data-label="Ж" data-x="1" data-y="2" '
            'data-size="26"><path d="M0 0 L1 1"/></g></g>')
        errs = render.check_svg_text(bad)
        self.assertTrue(any('data-weight' in e for e in errs), errs)
        bad2 = self.BASE.replace(
            '<g id="academic-labels"></g>',
            '<g id="academic-labels"><g data-label="Ж" data-y="2" data-size="26" '
            'data-weight="2.5"><path d="M0 0 L1 1"/></g></g>')
        errs2 = render.check_svg_text(bad2)
        self.assertTrue(any('data-x' in e for e in errs2), errs2)

    def test_non_ink_colour_detected(self):
        for bad in ('#31465C', '#E2EEFC', '#FF0000', '#CCCCCC'):
            for attr in ('fill', 'stroke'):
                svg = self.BASE.replace(
                    '</svg>',
                    '<path d="M0 0 L1 1" fill="none" %s="%s"/></svg>' % (attr, bad))
                self.assertNotEqual(render.check_svg_text(svg), [], (attr, bad))

    def test_root_paper_title_desc_detected(self):
        bad_root = self.BASE.replace('width="4096"', 'width="4095"', 1)
        self.assertNotEqual(render.check_svg_text(bad_root), [])
        no_paper = self.BASE.replace(
            '<rect id="paper" x="0" y="0" width="4096" height="3512" fill="#FFFFFF"/>', '')
        self.assertNotEqual(render.check_svg_text(no_paper), [])
        no_title = self.BASE.replace('<title>План 120</title>', '')
        self.assertNotEqual(render.check_svg_text(no_title), [])
        no_desc = self.BASE.replace('<desc>Описание</desc>', '')
        self.assertNotEqual(render.check_svg_text(no_desc), [])


class AcademicPlacementTest(unittest.TestCase):
    """Unit checks of the p9 primary/secondary rule on tiny synthetic rooms (no real sheet)."""

    @staticmethod
    def _doc(rooms):
        return {'walls': [], 'rooms': rooms, 'stairs': [], 'free': [], 'doors': [],
                'windows': [], 'slabs': []}

    def test_composite_puts_fraction_below_name(self):
        room = {'node': 40, 'nodeId': 'u:120:40', 'name': '320.1ю', 'center': (100.0, 100.0),
                'polygon': [(20.0, 20.0), (180.0, 20.0), (180.0, 180.0), (20.0, 180.0)],
                'role': 'room', 'zone': ''}
        doc = self._doc([room])
        ctx = render.CollisionContext(doc, [], [])
        acad, mk, warn, dropped = render.place_academic(
            doc, ctx, False, render.INK_PROFILES['B'], 2.5)
        self.assertEqual(warn, [])
        self.assertEqual(dropped, [])
        self.assertEqual(len(acad), 1)
        self.assertTrue(acad[0]['has_fraction'])
        self.assertFalse(acad[0]['fraction_dropped'])
        self.assertEqual(acad[0]['name'], '320.1ю')
        self.assertEqual(acad[0]['size'], 26.0)
        self.assertEqual(acad[0]['weight'], 2.5)
        self.assertTrue(render._rect_inside_poly(acad[0]['rect'], room['polygon'], 0.0))
        self.assertEqual(len(mk), 1)
        self.assertEqual((mk[0]['number'], mk[0]['area']), ('44', '18.8'))
        self.assertEqual(mk[0]['academic'], '320.1ю')
        self.assertGreater(mk[0]['cy'], acad[0]['cy'])   # number/rule/area goes below the name
        self.assertFalse(overlap(acad[0]['rect'], mk[0]['rect']))

    def test_tight_room_drops_fraction_never_the_name(self):
        # 100 x 40 room: '313юа' (17 px) alone fits, the paired fraction '12' does not
        room = {'node': 63, 'nodeId': 'u:120:63', 'name': '313юа', 'center': (50.0, 20.0),
                'polygon': [(0.0, 0.0), (100.0, 0.0), (100.0, 40.0), (0.0, 40.0)],
                'role': 'room', 'zone': ''}
        doc = self._doc([room])
        ctx = render.CollisionContext(doc, [], [])
        acad, mk, warn, dropped = render.place_academic(
            doc, ctx, False, render.INK_PROFILES['B'], 2.5)
        self.assertEqual(warn, [])
        self.assertEqual(len(acad), 1)
        self.assertEqual(acad[0]['name'], '313юа')
        self.assertTrue(acad[0]['fraction_dropped'])
        self.assertFalse(acad[0]['has_fraction'])
        self.assertEqual(mk, [])
        self.assertEqual(dropped, [{'name': '313юа', 'number': '12'}])
        self.assertTrue(render._rect_inside_poly(acad[0]['rect'], room['polygon'], 0.0))

    def test_unknown_glyph_raises_instead_of_tofu(self):
        room = {'node': 59, 'nodeId': 'u:120:59', 'name': '345x', 'center': (50.0, 50.0),
                'polygon': [(0.0, 0.0), (100.0, 0.0), (100.0, 100.0), (0.0, 100.0)],
                'role': 'room', 'zone': ''}
        doc = self._doc([room])
        ctx = render.CollisionContext(doc, [], [])
        with self.assertRaises(ValueError):
            render.place_academic(doc, ctx, False, render.INK_PROFILES['B'], 2.5)


class LabelsTest(unittest.TestCase):
    def setUp(self):
        self.doc = load_doc()

    def test_resolve_default_letters(self):
        got = render.resolve_labels(self.doc, None)
        self.assertEqual([g[0] for g in got], ['А', 'Б', 'В', 'I', 'Д'])
        self.assertEqual([g[0] for g in render.resolve_labels(self.doc, [('А', 100, 100)])], ['А'])

    def test_extra_labels_override_landing_letters(self):
        extra = [('А', 736, 793), ('Б', 700, 2906), ('В', 2170, 2818),
                 ('I', 3259, 1459), ('Д', 3382, 82)]
        svg, stats = render.build_svg(self.doc, extra_labels=extra)
        inner = group_section(svg, 'landing-letters')
        self.assertEqual(inner.count('<path'), 5)
        self.assertEqual(stats['labels'], ['А', 'Б', 'В', 'I', 'Д'])
        self.assertEqual(stats['label_warnings'], [])
        self.assertEqual(stats['academic_placed'], 43)
        self.assertEqual(render.check_svg_text(svg), [])

    def test_normalize_rejects_latin_digit_question(self):
        for bad in ('A', 'B', 'C', '?', '1', 'Ж'):
            with self.subTest(bad=bad):
                with self.assertRaises(ValueError):
                    render.normalize_label_spec((bad, 10, 20))
                with self.assertRaises(ValueError):
                    render.normalize_label_spec({'text': bad, 'at': [10, 20]})

    def test_normalize_accepts_cyrillic_and_I(self):
        for good in ('А', 'Б', 'В', 'I', 'Д'):
            with self.subTest(good=good):
                spec = render.normalize_label_spec((good, 10, 20))
                self.assertEqual(spec[0], good)
                self.assertEqual(spec[1], 10.0)
                self.assertEqual(spec[2], 20.0)
                self.assertGreater(spec[3], 0)
                spec2 = render.normalize_label_spec({'text': good, 'at': [30, 40]})
                self.assertEqual(spec2[0], good)
                self.assertEqual(spec2[1], 30.0)
                self.assertEqual(spec2[2], 40.0)

    def test_extra_label_outside_free_landings_warns(self):
        svg, stats = render.build_svg(self.doc, extra_labels=[('А', 3700, 2200)])
        self.assertEqual(stats['labels'], [])
        self.assertTrue(any('А' in w for w in stats['label_warnings']), stats['label_warnings'])
        inner = group_section(svg, 'landing-letters')
        self.assertNotIn('<path', inner)


class CliTest(unittest.TestCase):
    def setUp(self):
        self._td = tempfile.TemporaryDirectory()
        self.addCleanup(self._td.cleanup)
        self.dir = self._td.name

    def run_cli(self, *args):
        return subprocess.run(
            [sys.executable, RENDER] + list(args),
            cwd=ROOT, capture_output=True, text=True,
        )

    def test_cli_default_is_B_and_matches_memory(self):
        out = os.path.join(self.dir, 'out', '120.svg')
        res = self.run_cli('--src', SRC_120, '--out', out, '--stats', '--check')
        self.assertEqual(res.returncode, 0, res.stderr)
        stats = json.loads(res.stdout.strip().splitlines()[-1])
        self.assertEqual(stats['variant'], 'B')
        self.assertEqual((stats['main'], stats['thin'], stats['grid_width']), (3.2, 1.25, 1.0))
        self.assertFalse(stats['print'])
        self.assertEqual(stats['check_errors'], [])
        self.assertEqual(stats['marks_placed'], 55)
        self.assertEqual(stats['dims_placed'], 124)
        self.assertEqual(stats['dims_skipped'], [])
        self.assertEqual(stats['labels'], ['А', 'Б', 'В', 'I', 'Д'])
        self.assertEqual(stats['academic_placed'], 43)
        self.assertEqual(stats['academic_weight'], 2.5)
        self.assertEqual(stats['academic_warnings'], [])
        self.assertEqual(stats['academic_fractions_dropped'], [])
        self.assertEqual(stats['masks'], 227)
        self.assertTrue(os.path.exists(out))
        with open(out, 'rb') as f:
            raw = f.read()
        self.assertEqual(len(raw), stats['bytes'])
        self.assertEqual(raw.decode('utf-8'), built('B', False)[0])
        self.assertEqual(render.check_svg_text(raw.decode('utf-8')), [])

    def test_cli_print_to_temp(self):
        out = os.path.join(self.dir, 'print.svg')
        res = self.run_cli('--src', SRC_120, '--out', out, '--print', '--check')
        self.assertEqual(res.returncode, 0, res.stderr)
        stats = json.loads(res.stdout.strip().splitlines()[-1])
        self.assertTrue(stats['print'])
        self.assertEqual(stats['variant'], 'B')
        self.assertEqual(stats['check_errors'], [])
        self.assertEqual(stats['academic_placed'], 43)
        self.assertEqual(stats['academic_weight'], 2.5)
        self.assertEqual(stats['schedule_entries'], 52)
        self.assertEqual(stats['schedule_title'], 'ПЛОЩАДИ ПОМЕЩЕНИЙ')
        self.assertEqual(stats['schedule_headers'], ['№', 'М²'])
        self.assertEqual(stats['layers'], PRINT_ORDER)
        self.assertEqual(stats['dims_placed'], 124)
        self.assertEqual(stats['marks_placed'], 55)
        self.assertEqual(stats['masks'], 229)
        with open(out, encoding='utf-8') as f:
            svg = f.read()
        self.assertEqual(svg, built('B', True)[0])
        self.assertEqual(render.check_svg_text(svg), [])

    def test_cli_variant_A_option(self):
        out = os.path.join(self.dir, 'a.svg')
        res = self.run_cli('--src', SRC_120, '--out', out, '--variant', 'A', '--stats', '--check')
        self.assertEqual(res.returncode, 0, res.stderr)
        stats = json.loads(res.stdout.strip().splitlines()[-1])
        self.assertEqual(stats['variant'], 'A')
        self.assertEqual((stats['main'], stats['thin'], stats['grid_width']), (2.4, 1.0, 0.8))
        self.assertEqual(stats['academic_weight'], 2.5)
        self.assertEqual(stats['check_errors'], [])
        with open(out, encoding='utf-8') as f:
            self.assertEqual(f.read(), built('A', False)[0])

    def test_cli_academic_weight_option(self):
        out = os.path.join(self.dir, 'w20.svg')
        res = self.run_cli('--src', SRC_120, '--out', out, '--academic-weight', '2.0',
                           '--stats', '--check')
        self.assertEqual(res.returncode, 0, res.stderr)
        stats = json.loads(res.stdout.strip().splitlines()[-1])
        self.assertEqual(stats['academic_weight'], 2.0)
        self.assertEqual(stats['check_errors'], [])
        with open(out, encoding='utf-8') as f:
            self.assertEqual(f.read(), built('B', False, 2.0)[0])
        bad = self.run_cli('--src', SRC_120, '--out', os.path.join(self.dir, 'badw.svg'),
                           '--academic-weight', '0.4')
        self.assertNotEqual(bad.returncode, 0)
        self.assertFalse(os.path.exists(os.path.join(self.dir, 'badw.svg')))

    def test_cli_missing_src_nonzero(self):
        out = os.path.join(self.dir, 'missing.svg')
        res = self.run_cli('--src', os.path.join(self.dir, 'nope.json'), '--out', out)
        self.assertNotEqual(res.returncode, 0)
        self.assertFalse(os.path.exists(out))

    def test_cli_invalid_label_letter_nonzero(self):
        out = os.path.join(self.dir, 'bad-label.svg')
        for bad in ('A:100:100', '?:100:100', '1:100:100'):
            with self.subTest(bad=bad):
                res = self.run_cli('--src', SRC_120, '--out', out, '--label', bad)
                self.assertNotEqual(res.returncode, 0, res.stdout)

    def test_main_check_returns_one_when_check_fails(self):
        out = os.path.join(self.dir, 'mocked.svg')
        buf = io.StringIO()
        with mock.patch.object(render, 'check_svg_text', return_value=['forced error']):
            with contextlib.redirect_stdout(buf):
                rc = render.main(['--src', SRC_120, '--out', out, '--check'])
        self.assertEqual(rc, 1)
        stats = json.loads(buf.getvalue().strip().splitlines()[-1])
        self.assertEqual(stats['check_errors'], ['forced error'])
        self.assertTrue(os.path.exists(out))


if __name__ == '__main__':
    unittest.main()
