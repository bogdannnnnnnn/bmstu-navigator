#!/usr/bin/env python3
"""south120/lower/build_lower.py — НИЖНЯЯ ПОЛОСА (Б–В) листа 120: комнаты u28..u47, лестница V,
тамбур u47, блок u44–u46, коридор/холл. Оси — строго X/Y по drawing.md (строки 21–25).
Швы: запад — лицо a=327 стены WEST (x=660.4442+0.052*y); восток — радиальная стена EAST y=2710
(её южная грань y=2721 — северная грань блоков V/u47/u46), R=1462 стартует в (2018,2710).
"""
import json
import math
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(HERE))
import core  # noqa: E402
from core import Region, wall, rect, P, T_OUT, T_STR, T_IN, T_COR  # noqa: E402

T_SLAB = 22.0
T_STR = 17.0
T_IN = 8.0
# T_COR = 21.0 (из core): капитальные стены вдоль длинных галерей y=2972 и y=3110; оси не смещать.
# Внутренние грани: y=2972 -> 2961.5/2982.5; y=3110 -> 3099.5/3120.5; просвет 117 px = 2.90 м.


def xface(y):
    """x of the west-wing outer face a=327 at global y (inner face of LOWER block's west boundary)."""
    return P(327.0, y + 0.052 * 327.0)[0]


def H(x0, x1, y, t, ops=(), name='', ext0=0.0, ext1=0.0):
    """Horizontal wall run x0..x1 at axis y; ops = [(center_abs_x, width, kind)]."""
    return wall((x0, y), (x1, y), t, openings=[(c - x0, w, k) for (c, w, k) in ops], name=name, ext0=ext0, ext1=ext1)


def V(y0, y1, x, t, ops=(), name='', ext0=0.0, ext1=0.0):
    """Vertical wall run y0..y1 at axis x; ops = [(center_abs_y, width, kind)]."""
    return wall((x, y0), (x, y1), t, openings=[(c - y0, w, k) for (c, w, k) in ops], name=name, ext0=ext0, ext1=ext1)


def build():
    rb = Region('lower')
    rb.meta = {
        'zone': 'lower strip B–V (u28..u47, u62, u63)',
        'axes': 'global X/Y: Y=2710,2972,3110,3375',
        'seam_west': 'x = 660.4442 + 0.052*y (face a=327 of WEST outer wall) for y 2710..2972; corridor seam x=815; u35 wall x=642 (faces 638/646)',
        'seam_east': 'EAST radial wall axis y=2710 (x=2018..2558), its south face y=2721; outer wall R=1462 starts at (2018,2710)',
        'corridor_thickness': 'T_COR=21 for y=2972 and y=3110 (axes fixed, clear width 117 px = 2.90 m); transversal partitions stay T_IN=8',
        'risalits': 'two bottom bay risalits at u38 (c=1258) and u42 (c=1843.5), one side bay at u45 (c_y=3049); outer size 100x68, niche 78x24',
        'aux_link': 'u28 -> WC/pantry (aux, 3 cubicles) -> Z (u62, door x=925) -> corridor; 313юа (u63) has own corridor door x=990 (cubicles unchanged)',
        'corrections_19_12': 'u35 = old u35+36+37 (x=890,1040 below y3120 removed; doors 763,1108 on y3110 closed); u38 = old u38+39 (x=1330 removed with door; door x1186 y3180 closed); x1481 door stays (u40 only via u38), x1625 door closed; y3110 new opening x2304 w60 (u43); x2378: y3038 closed, y2808 w52 opened, y3192 kept',
    }

    # ============================================================ ROOMS u28..u47, u62, u63
    # --- top-left small block x 801..1040 (TZ: «Вверху от X=801 до 1040»)
    rb.add_room('u:120:28', [[xface(2721), 2721], [896, 2721], [896, 2852], [xface(2852), 2852]], role='room')
    rb.add_aux([[904, 2721], [1036, 2721], [1036, 2852], [904, 2852]], role='wc')          # санузел 3 кабины
    # Ж и 313юа — существующие узкие подсобки над дверями x=925 и x=990 (свободные u62, u63; кабинки не меняются)
    rb.add_room('u:120:62', [[904, 2860], [953, 2860], [953, 2961.5], [904, 2961.5]], role='wc')     # Ж (дверь x=925)
    rb.add_room('u:120:63', [[961, 2860], [1036, 2860], [1036, 2961.5], [961, 2961.5]], role='room')  # 313юа (дверь x=990)
    rb.add_aux([[xface(2860), 2860], [896, 2860], [896, 2961.5], [xface(2961.5), 2961.5]], role='shaft')

    # --- upper series u29..u34 (y 2721..2968)
    top_edges = [1040, 1186, 1330, 1481, 1625, 1772, 1915]
    for i in range(6):
        xa, xb = top_edges[i] + 4, top_edges[i + 1] - 4
        if top_edges[i + 1] == 1915:
            xb = 1915 - 8.5
        rb.add_room(f'u:120:{29 + i}', [[xa, 2721], [xb, 2721], [xb, 2961.5], [xa, 2961.5]], role='room')

    # --- lower series: u35 = old u35+36+37 (x 646..1182), u38 = old u38+39 (x 1190..1477, bay c=1258),
    #     u40 (1485..1621), u41 (1629..1768), u42 (1776..1906.5, bay c=1843.5); niche 78x24
    rb.add_room('u:120:35', [[646, 3120.5], [1182, 3120.5], [1182, 3364], [646, 3364]], role='room')
    rb.add_room('u:120:38', [[1190, 3120.5], [1477, 3120.5], [1477, 3364], [1297, 3364], [1297, 3388],
                             [1219, 3388], [1219, 3364], [1190, 3364]], role='room')
    rb.add_room('u:120:40', [[1485, 3120.5], [1621, 3120.5], [1621, 3364], [1485, 3364]], role='room')
    rb.add_room('u:120:41', [[1629, 3120.5], [1768, 3120.5], [1768, 3364], [1629, 3364]], role='room')
    rb.add_room('u:120:42', [[1776, 3120.5], [1906.5, 3120.5], [1906.5, 3364], [1882.5, 3364], [1882.5, 3388],
                             [1804.5, 3388], [1804.5, 3364], [1776, 3364]], role='room')

    # --- u43 [1915,3110]..[2378,3375]
    rb.add_room('u:120:43', [[1923.5, 3120.5], [2369.5, 3120.5], [2369.5, 3364], [1923.5, 3364]], role='room')

    # --- column u46,u45,u44 x 2378..2558, y 2710..3375 (side bay at u45, niche y 3006..3092, x 2547..2571)
    rb.add_room('u:120:46', [[2386.5, 2721], [2547, 2721], [2547, 2944], [2386.5, 2944]], role='room')
    rb.add_room('u:120:45', [[2386.5, 2952], [2547, 2952], [2547, 3006], [2571, 3006], [2571, 3092], [2547, 3092],
                             [2547, 3146], [2386.5, 3146]], role='room')
    rb.add_room('u:120:44', [[2386.5, 3154], [2547, 3154], [2547, 3364], [2386.5, 3364]], role='room')

    # --- tambour u47 x 2228..2378, y 2710..2906
    rb.add_room('u:120:47', [[2236.5, 2721], [2369.5, 2721], [2369.5, 2897.5], [2236.5, 2897.5]], role='tambour')

    # ============================================================ FREE FLOOR
    rb.add_free([[815, 2982.5], [1915, 2982.5], [1915, 3099.5], [815, 3099.5]], role='corridor')
    rb.add_free([[1915, 2914.5], [2369.5, 2914.5], [2369.5, 3099.5], [1915, 3099.5]], role='hall')
    rb.add_free([[1923.5, 2721], [2219.5, 2721], [2219.5, 2897.5], [1923.5, 2897.5]], role='stair_V')

    # ============================================================ STAIRS (flights)
    rb.add_stair(rect(1994, 2720, 2124, 2795), 8, 'V1', flight=[1994, 2757.5, 2124, 2757.5])
    rb.add_stair(rect(1994, 2812, 2124, 2895), 9, 'V2', flight=[2124, 2853.5, 1994, 2853.5])

    # ============================================================ OUTER WALLS
    # top wall y=2710, x 795..2018 (overlaps WEST wall on the left; meets EAST radial wall at 2018)
    rb.add_wall(H(795, 2018, 2710, T_OUT, [(1113, 84, 'window'), (1258, 84, 'window'), (1405.5, 84, 'window'),
                                            (1553, 84, 'window'), (1698.5, 84, 'window'), (1843.5, 84, 'window'),
                                            (1966, 80, 'window')], 'top_y2710'))
    # bottom wall y=3375 with two bay risalits (u38 c=1258, u42 c=1843.5), depth +24, half-width 50
    rb.add_wall(H(631, 1208, 3375, T_OUT, [(766, 128, 'window'), (965, 84, 'window'), (1113, 84, 'window')], 'bottom_A'))
    for c in (1258.0, 1843.5):
        rb.add_wall(V(3375, 3399, c - 50, T_OUT, name=f'bay_bottom_L_{c}', ext0=11, ext1=11))
        rb.add_wall(H(c - 50, c + 50, 3399, T_OUT, [(c, 64, 'window')], f'bay_bottom_front_{c}'))
        rb.add_wall(V(3375, 3399, c + 50, T_OUT, name=f'bay_bottom_R_{c}', ext0=11, ext1=11))
    rb.add_wall(H(1308, 1793.5, 3375, T_OUT, [(1405.5, 84, 'window'), (1553, 84, 'window'), (1698.5, 84, 'window')], 'bottom_B'))
    rb.add_wall(H(1893.5, 2569, 3375, T_OUT, [(1999.5, 86, 'window'), (2146.5, 86, 'window'), (2293.5, 86, 'window')], 'bottom_C'))
    # right outer wall x=2558, y 2699..3375, with side bay at u45 (c_y=3049, x 2558..2582)
    rb.add_wall(V(2699, 2999, 2558, T_OUT, [(2829, 86, 'window')], 'right_A'))
    rb.add_wall(H(2558, 2582, 2999, T_OUT, name='bay_right_T', ext0=11, ext1=11))
    rb.add_wall(V(2999, 3099, 2582, T_OUT, [(3049, 64, 'window')], 'bay_right_front'))
    rb.add_wall(H(2558, 2582, 3099, T_OUT, name='bay_right_B', ext0=11, ext1=11))
    rb.add_wall(V(3099, 3375, 2558, T_OUT, [(3262.5, 86, 'window')], 'right_B'))

    # ============================================================ INNER WALLS: top band / small block
    rb.add_wall(H(812, 1915, 2972, T_COR, [(925, 40, 'door'), (990, 40, 'door'), (1108, 46, 'door'), (1258, 46, 'door'),
                                           (1406, 46, 'door'), (1553, 46, 'door'), (1699, 46, 'door'), (1845, 46, 'door')], 'corr_north'))
    rb.add_wall(V(2710, 2972, 900, T_IN, [(2786, 44, 'door')], 'small_x900'))
    rb.add_wall(V(2856, 2972, 957, T_IN, name='small_x957'))
    rb.add_wall(V(2710, 2972, 1040, T_IN, name='small_x1040'))
    rb.add_wall(H(806, 1040, 2856, T_IN, [(926, 40, 'door')], 'small_y2856'))
    for x in (1186, 1330, 1481, 1625, 1772):
        rb.add_wall(V(2710, 2972, x, T_IN, name=f'top_x{x}'))

    # ============================================================ INNER WALLS: corridor south / bottom series
    # y=3110 doors: 961 (u35), 1406 (u38), 1699 (u41), 1845 (u42), 2304 w60 (u43, new); 763,1108 closed.
    rb.add_wall(H(638, 2378, 3110, T_COR, [(961, 46, 'door'), (1406, 46, 'door'), (1699, 46, 'door'),
                                           (1845, 46, 'door'), (2304, 60, 'door')], 'corr_south'))
    rb.add_wall(V(3099.5, 3375, 642, T_IN, name='bot_x642'))
    # x=890,1040 (y>3120) and x=1330 removed (merged u35 / u38); x1186 and x1625 doors closed; x1481 door stays.
    for x, ops in ((1186, []), (1481, [(3180, 46, 'door')]), (1625, []), (1772, [])):
        rb.add_wall(V(3110, 3375, x, T_IN, ops, f'bot_x{x}'))
    # x=1915: pier (2705..3005) + pier/u42-u43 wall (3086..3375); passage x=1915 y=3005..3086 stays open
    rb.add_wall(V(2710, 3005, 1915, T_STR, name='x1915_north'))
    rb.add_wall(V(3086, 3375, 1915, T_STR, name='x1915_south'))

    # ============================================================ BLOCK V / TAMBOUR u47 / COLUMN u44-46 walls
    rb.add_wall(V(2710, 2906, 2228, T_STR, [(2813, 48, 'door')], 'V_u47'))
    rb.add_wall(H(1915, 2378, 2906, T_STR, [(2304, 46, 'door')], 'V_south_hall'))
    # x=2378: y3038 closed, y2808 opened w52 (u46 = 336ю), y3192 kept (door 3192 unchanged)
    rb.add_wall(V(2710, 3375, 2378, T_STR, [(2808, 52, 'door'), (3192, 46, 'door')], 'col_west_x2378'))
    rb.add_wall(H(2378, 2558, 2948, T_IN, [(2460, 46, 'door')], 'col_y2948'))
    rb.add_wall(H(2378, 2558, 3150, T_IN, [(2460, 46, 'door')], 'col_y3150'))

    # ============================================================ DETAILS (subtle)
    # 3 cubicles in the WC (along the right/east wall as on the photo; no labels)
    for cy0, cy1 in ((2725, 2762), (2766, 2803), (2807, 2846)):
        rb.detail('cubicles', {'polygon': rect(994, cy0, 1036, cy1)})
    # перегородки кабин (тонкие линии)
    for ln in ([[994, 2725], [994, 2846]], [[994, 2762], [1036, 2762]], [[994, 2766], [1036, 2766]],
               [[994, 2803], [1036, 2803]], [[994, 2807], [1036, 2807]], [[994, 2846], [1036, 2846]]):
        rb.detail('cubicle_lines', ln)
    rb.detail('shafts', {'polygon': [[xface(2860), 2860], [896, 2860], [896, 2961.5], [xface(2961.5), 2961.5]], 'role': 'shaft'})
    # столб-пилон у прохода x=1915 (торцы со сужением) — тонкие линии скоса
    for ln in ([[1915, 3005], [1906.5, 3005]], [[1915, 3086], [1906.5, 3086]]):
        rb.detail('taper_jamb', ln)
    # ризалиты (внешние контуры)
    rb.detail('risalits', [{'center': [1258, 3399], 'outer': rect(1197, 3386, 1319, 3410)},
                           {'center': [1843.5, 3399], 'outer': rect(1782.5, 3386, 1904.5, 3410)},
                           {'center': [2582, 3049], 'outer': rect(2569, 2988, 2593, 3110)}])
    # широкое двухсекционное окно u35 (центр 766, длина 128): муллион посередине
    rb.detail('window_mullions', {'center': [766, 3375], 'mullion_x': 766, 'span': [702, 830], 'kind': 'wide_double'})
    return rb.result()


if __name__ == '__main__':
    res = build()
    out = None
    if len(sys.argv) > 1:                 # optional QA dir for region.json (not needed for reproduction)
        os.makedirs(sys.argv[1], exist_ok=True)
        out = os.path.join(os.path.abspath(sys.argv[1]), 'lower.region.json')
        core.dump_json(res, out)
    n_doors = len(res['doors'])
    n_win = len(res['windows'])
    print(f'lower: rooms={len(res["rooms"])} aux={len(res["aux"])} free={len(res["free"])} raw_walls={len(res["walls_raw"])} '
          f'doors={n_doors} windows={n_win} stairs={len(res["stairs"])}' + (f' -> {out}' if out else ''))
