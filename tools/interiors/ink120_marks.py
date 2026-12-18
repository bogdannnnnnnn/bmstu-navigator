"""Marks and dimensions for sheet 120 (p5 decode + p9 corrections by Astra).

Only data lives here: inventory numbers, areas (as written in the source table, dot decimal),
dimension records per face (t/b/l/r in the room's local frame, o/i/a/z on the arc: outer /
inner arc, first radial edge from V, next radial edge) and free-space labels/dimensions.
Node ids (u:120:N) are NOT stored and never printed.  Values are strings to keep trailing zeros.

p9 (`.studio/nav-ref/p9/120.md`): academic room names are NOT stored here either - they are
read from `interiors/120.json` room.name.  This module only keeps typography rules for them
(size classes, weight probes) and the legacy inventory fractions/dimensions that remain valid.

Legacy records removed because the contour was merged / cut / changed (p9):
  rooms 6 (u6+7), 16 (u16+17+18 + two closets), 35 (u35+36+37), 38 (u38+39);
  room 49 (old 21: cut into the new 325юв compartment over the thin wall, the rest is a free
  vestibule); room 57 (open gallery, not an auditorium); old u47 keeps only its dimensions
  (tambour, no inventory number); old u7/u17/u18/u36/u37/u39 no longer exist.
  small closets 11 and 12 become rooms u62 (Ж) and u63 (313юа) and keep their number-only
  fractions; closet marks 53 and 51 are merged into u16 (Столовая).
Free-space records removed: corner hall 50/90.6 and its corner dims (now part of Столовая),
hall_B_width / below_u18 (contour of the corner hall changed).
"""

# Per-name academic label sizes (px, cap height) - p9 visual rules:
#   normal 24..29, small 313юа / 325юв 16..18, 345 and Столовая larger.
ACADEMIC_SIZE_DEFAULT = 26.0
ACADEMIC_SIZE_SMALL = {'313юа': 17.0, '325юв': 17.0}
ACADEMIC_SIZE_LARGE = {'345': 32.0, 'Столовая': 32.0}
ACADEMIC_GAP = 6.0          # vertical air between academic name and legacy fraction
ACADEMIC_TRACK = 0.085      # same tracking as inventory digits
# Lettering (stroke) weight: must be heavier than inventory TEXT_DIGIT = 1.55.
# Approved by Astra after comparing probes 2.0 / 2.5: 2.5 is the single default
# (stronger than the secondary fraction, lighter than the 3.2 wall pen, letters read well).
ACADEMIC_WEIGHT_DEFAULT = 2.5


def academic_size(name):
    """Return cap height for an academic room label name."""
    name = str(name)
    if name in ACADEMIC_SIZE_SMALL:
        return ACADEMIC_SIZE_SMALL[name]
    if name in ACADEMIC_SIZE_LARGE:
        return ACADEMIC_SIZE_LARGE[name]
    return ACADEMIC_SIZE_DEFAULT


# Legacy inventory fractions + dimensions that still belong to the same (unchanged) contour.
ROOM_MARKS = {
    1: {'number': '69', 'area': '20.2', 'dims': [('b', '6.25')]},
    2: {'number': '68', 'area': '20.0', 'dims': [('t', '6.25'), ('r', '3.20')]},
    3: {'number': '72', 'area': '28.1', 'dims': [('t', '4.25'), ('l', '6.62')]},
    4: {'number': '70', 'area': '19.8', 'dims': [('l', '3.23')]},
    5: {'number': '71', 'area': '20.3', 'dims': [('t', '6.25'), ('l', '3.25')]},
    # 6 merged (u6+7): fraction 65/13.7 removed
    8: {'number': '64', 'area': '20.7', 'dims': [('t', '5.40'), ('l', '3.66')]},
    9: {'number': '63', 'area': '21.9', 'dims': [('t', '5.45'), ('l', '3.86')]},
    10: {'number': '62', 'area': '54.9', 'dims': [('t', '5.78'), ('l', '9.60')]},
    11: {'number': '60', 'area': '22.4', 'dims': [('t', '5.94'), ('b', '5.96'), ('l', '3.78')]},
    12: {'number': '59', 'area': '46.6', 'dims': [('t', '5.98'), ('b', '5.95'), ('l', '7.80')]},
    13: {'number': '57', 'area': '16.6', 'dims': [('t', '3.74'), ('l', '4.43')]},
    14: {'number': '58', 'area': '9.4', 'dims': [('t', '2.12')]},
    15: {'number': '56', 'area': '17.0', 'dims': [('b', '5.78'), ('l', '3.02')]},
    # 16 merged (u16+17+18 + closets 337,2722 / 342,2826): fraction 55/11.3 removed
    19: {'number': '1', 'area': '21.6', 'dims': [('t', '5.98'), ('r', '3.63')]},
    20: {'number': '2', 'area': '15.9', 'dims': [('b', '5.20'), ('r', '3.12')]},
    21: {'number': '3', 'area': '25.1', 'dims': [('t', '5.86'), ('r', '4.28')]},
    22: {'number': '4', 'area': '17.8', 'dims': [('t', '5.61'), ('r', '3.18')]},
    23: {'number': '5', 'area': '24.2', 'dims': [('b', '5.90'), ('r', '4.29')]},
    24: {'number': '6', 'area': '43.4', 'dims': [('b', '5.87')]},
    25: {'number': '7', 'area': '19.8', 'dims': [('b', '6.07')]},
    26: {'number': '8', 'area': '51.3', 'dims': [('b', '6.05')]},
    27: {'number': '9', 'area': '19.2', 'dims': [('b', '6.00'), ('r', '3.20')]},
    28: {'number': '10', 'area': '10.0', 'dims': [('t', '2.63')]},
    29: {'number': '14', 'area': '21.3', 'dims': [('t', '3.57'), ('l', '5.96')]},
    30: {'number': '15', 'area': '21.7', 'dims': [('t', '3.62'), ('l', '5.98')]},
    31: {'number': '16', 'area': '22.6', 'dims': [('t', '3.78'), ('l', '6.00'), ('r', '5.98')]},
    32: {'number': '17', 'area': '21.1', 'dims': [('t', '3.71'), ('l', '6.00')]},
    33: {'number': '18', 'area': '22.2', 'dims': [('t', '3.72'), ('l', '5.96')]},
    34: {'number': '19', 'area': '21.1', 'dims': [('t', '3.54'), ('r', '5.95')]},
    # 35 merged (u35+36+37): fraction 49/34.6 removed
    # 38 merged (u38+39): fraction 46/19.0 removed
    40: {'number': '44', 'area': '18.8', 'dims': [('b', '3.62'), ('r', '5.20')]},
    41: {'number': '43', 'area': '19.5', 'dims': [('b', '3.60'), ('r', '5.14')]},
    42: {'number': '42', 'area': '18.9', 'dims': [('b', '3.47'), ('r', '5.15')]},
    43: {'number': '41', 'area': '67.0', 'dims': [('b', '11.32'), ('l', '5.94'), ('r', '5.93')]},
    44: {'number': '40', 'area': '20.3', 'dims': [('b', '3.79'), ('l', '5.34')]},
    45: {'number': '39', 'area': '18.4', 'dims': [('b', '3.77'), ('l', '4.78')]},
    46: {'number': '38', 'area': '20.1', 'dims': [('t', '3.77'), ('r', '5.32'), ('b', '3.78')]},
    # u47 tambour: no inventory number (never invented), dimensions still belong to the contour.
    47: {'number': None, 'area': None, 'dims': [('t', '3.37'), ('l', '4.10')]},
    48: {'number': '20', 'area': '30.4', 'dims': [('t', '5.77'), ('l', '5.60'), ('b', '5.73')]},
    # 49 (old 21) cut: invalid fraction + dims removed; new 325юв compartment gets no old fraction
    50: {'number': '22', 'area': '42.5', 'dims': [('o', '5.88'), ('a', '8.41'), ('z', '8.42'), ('i', '4.23')]},
    51: {'number': '23', 'area': '46.8', 'dims': [('o', '6.36'), ('a', '8.42'), ('z', '8.40')]},
    52: {'number': '24', 'area': '40.7', 'dims': [('o', '6.26')]},
    53: {'number': '25', 'area': '37.9', 'dims': [('o', '5.11'), ('a', '8.42'), ('z', '8.45'), ('i', '3.84')]},
    54: {'number': '26', 'area': '46.7', 'dims': [('o', '6.17'), ('a', '8.35'), ('i', '5.03')]},
    55: {'number': '27', 'area': '45.1', 'dims': [('o', '6.07'), ('a', '8.25'), ('i', '4.25')]},
    56: {'number': '28', 'area': '47.4', 'dims': [('o', '6.96'), ('a', '8.21'), ('z', '8.26'), ('i', '4.24')]},
    # 57 open gallery (former auditorium): fraction 35/42.0 removed
    58: {'number': '34', 'area': '17.0', 'dims': [('b', '4.05')]},
    59: {'number': '29', 'area': '299.1', 'dims': [('t', '14.23'), ('l', '20.60')]},
    60: {'number': '30', 'area': '65.8', 'dims': [('b', '9.88'), ('l', '6.66')]},
    61: {'number': '32', 'area': '20.9', 'dims': [('t', '3.13'), ('r', '6.66')]},
    # former small closets 11 / 12 above doors x925 / x990: now named rooms u62 (Ж), u63 (313юа)
    62: {'number': '11', 'area': None, 'dims': []},
    63: {'number': '12', 'area': None, 'dims': []},
}

# Auxiliary volumes placed by their centres: still unnamed rooms only.
AUX_MARKS = [
    {'center': (227, 1661), 'number': '61', 'area': '9.6', 'dims': []},
    {'center': (970, 2786), 'number': '13', 'area': None, 'dims': [('t', '2.95')]},
    {'center': (854, 2910), 'number': None, 'area': None, 'dims': [], 'kind': 'shaft_cross'},
    {'center': (3730, 90), 'number': None, 'area': None, 'dims': [('b', '5.92'), ('l', '3.03')],
     'kind': 'tech_unnamed'},
]

# Halls / galleries / arc corridor marks (spec line 86 of p5; corner 50/90.6 removed in p9).
FREE_LABELS = [
    {'id': 'hall_B', 'number': '67', 'area': '361.2', 'role': 'hall_corner', 'zone': 'west',
     'prefer': (510, 2790)},
    {'id': 'arc_corridor', 'number': '36', 'area': '121.5', 'role': 'corridor', 'zone': 'east',
     'prefer': (2578, 2246)},
    {'id': 'hall_I', 'number': '33', 'area': '65.5', 'role': 'hall_I', 'zone': 'east',
     'prefer': (3730, 1472)},
]

# Free-space dimension records, metres as in the source (corner 50/90.6 records removed in p9).
FREE_DIM_VALUES = {
    'corr_A_width': '2.83',
    'before_B_1': '2.84',
    'before_B_2': '2.92',
    'long_wall': '24.15',
    'lower_gallery_len': '33.09',
    'lower_gallery_w': '2.94',
    'landing_top': '11.29',
    'landing_bottom': '11.24',
    'landing_left': '4.80',
    'landing_right': '4.70',
    'stairV_left': '4.07',
    'stairV_bottom': '7.50',
    'stairB_width': '4.03',
    'hallI_835': '8.35',
    'hallI_818': '8.18',
    'stairD_left': '3.07',
    'stairD_bottom': '7.99',
}

# Print profile comment (2 lines, uppercase monoline glyphs only; no fonts, no <text>).
# It only clarifies the photo-marked areas 33/36 and red lines; source/accuracy notes live
# in the author's A1 frame and are not duplicated here.
PRINT_NOTE_LINES = [
    'ПРИМЕЧАНИЕ. ПЛОЩАДИ № 33 (65,5) И № 36 (121,5) - ПО ПОМЕТКАМ НА ФОТО.',
    'СТРОКИ 33А И 36А, КРАСНЫЕ ПЕРЕГОРОДКИ НЕ ВОССТАНОВЛЕНЫ.',
]
