#!/usr/bin/env python3
"""Render `palace` layer overlay on ORIGINAL atlas webp sheets (natural orientation).

Outputs to .studio/qa/navigator/p12/palace/:
  overlay_{62,64,111,67}.png  — full-resolution sheet with nodes/edges/portals
  crop_{sheet}_{name}.png     — zoomed QA crops (max 1500 px wide)
Guide edges are drawn WITHOUT a connecting line (only ring markers), because they are
verbal links and must not paint a line across walls/service rooms.
"""
import json
import os
from PIL import Image, ImageDraw, ImageFont

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, '..', '..', '..', '..'))
NET = os.path.join(ROOT, 'navigator', 'public', 'network')
ATLAS = os.path.join(ROOT, 'navigator', 'public', 'atlas')
OUT = os.path.join(ROOT, '.studio', 'qa', 'navigator', 'p12', 'palace')
os.makedirs(OUT, exist_ok=True)


def load(name):
    with open(os.path.join(NET, name), encoding='utf-8') as f:
        return json.load(f)


palace = load('palace.json')
other = load('other.json')
tower = load('tower.json')

# merged view: base raw nodes + patches (point/access only; center preserved) + palace nodes
base = {}
for doc in (other, tower):
    for n in doc.get('nodes', []):
        base.setdefault(n['id'], dict(n))
for p in palace.get('patches', []):
    n = base.get(p['id'])
    if n is not None:
        if 'access' in p:
            n['access'] = p['access']
        if 'point' in p:
            n['point'] = list(p['point'])
nodes = {n['id']: n for n in base.values()}
for n in palace['nodes']:
    nodes[n['id']] = dict(n)

door_rooms = {n['id'] for n in palace['nodes'] if n['kind'] == 'room' and n.get('access') == 'door'}
door_rooms |= {p['id'] for p in palace.get('patches', [])}
palace_plan_rooms = {n['id'] for n in palace['nodes'] if n['kind'] == 'room' and n.get('access') == 'plan'}

# ring label per guide endpoint
guide_ring = {}
for e in palace['edges']:
    if e['kind'] != 'guide':
        continue
    sa, sb = nodes[e['a']]['sheet'], nodes[e['b']]['sheet']
    if {sa, sb} == {64, 67}:
        guide_ring[e['a']] = ('guide ФН-4 → 67', 'la')
        guide_ring[e['b']] = ('guide ФН-4 ← 64', 'ra')
    elif sa == 111 and sb == 111:
        guide_ring[e['a']] = ('guide → 312', 'ra')
        guide_ring[e['b']] = ('guide ← И', 'la')

try:
    FONT = ImageFont.truetype('/System/Library/Fonts/Supplemental/Arial.ttf', 18)
    FONT_S = ImageFont.truetype('/System/Library/Fonts/Supplemental/Arial.ttf', 14)
    FONT_B = ImageFont.truetype('/System/Library/Fonts/Supplemental/Arial Bold.ttf', 24)
except Exception:
    FONT = FONT_S = FONT_B = ImageFont.load_default()

KEY_J = {'toSouth', 'toNorth', 'pal-corner', 'pal-east-end', 'pal-N-end', 'pal-S-end',
         'pal-to67', 'pal-entry', 'pal-V', 'pal-E', 'pal-Ec', 'pal-Ecorr', 'pal-96',
         'pal-79', 'pal-82', 'pal-vestibule', 'pal-hall-end', 'pal-I', 'pal-V-left',
         'pal-LW-780', 'pal-LW-end', 'pal-LW-930', 'pal-LW-1075', 'pal-LW-1270',
         'pal-326', 'pal-330-329', 'pal-332-331', 'pal-334-333', 'pal-336', 'pal-335', 'pal-338'}
SHEETS = (62, 64, 111, 113, 115, 67, 68, 66, 71)
CROPS = {
    62: [('entrances', (1500, 640, 2780, 1020)),
         ('A', (140, 1380, 440, 1600)), ('K', (3660, 1300, 4030, 1600))],
    64: [('canteen', (40, 680, 700, 1090)),
         ('center', (1330, 130, 2720, 1020)),
         ('right', (2380, 130, 3720, 1020)),
         ('farE', (3550, 690, 4090, 980)),
         ('A', (110, 1360, 450, 1600)), ('K', (3650, 1330, 4030, 1600)),
         ('EE', (3600, 700, 4040, 1000)), ('mid', (3600, 990, 3900, 1300)),
         ('Kmid', (3600, 1300, 4040, 1600))],
    111: [('blockE', (2250, 440, 3040, 1000)),
          ('wing', (2620, 660, 3760, 1000)),
          ('farE', (3600, 620, 4090, 1000)),
          ('leftwing', (60, 720, 720, 1580)),
          ('north', (1400, 150, 2700, 770)),
          ('v341', (740, 700, 1730, 960)),
          ('west340', (100, 1440, 470, 1600)),
          ('I96K', (3680, 720, 4040, 1000)),
          ('corr108', (3680, 980, 4040, 1340)),
          ('K109', (3680, 1340, 4040, 1600))],
    113: [('gallery219', (1410, 400, 1670, 680))],
    115: [('312a', (3000, 720, 3280, 950)), ('i450', (3680, 480, 4040, 830))],
    67: [('entry', (2300, 420, 3068, 950)),
         ('hall', (1280, 520, 2460, 880)),
         ('west', (560, 560, 1640, 820)),
         ('club249', (1650, 540, 2050, 820))],
    68: [('club349N', (600, 240, 1400, 760)), ('club349S', (600, 640, 1400, 1120)),
         ('club349E', (2560, 240, 2900, 1140)),
         ('club349W', (1150, 240, 1420, 1100))],
    66: [('club178', (2500, 150, 2980, 1120))],
    71: [('antr178', (2580, 120, 2980, 1250))],
}


def label(draw, xy, text, fill, font=FONT_S, anchor='la'):
    x, y = xy
    for dx, dy in ((-1, 0), (1, 0), (0, -1), (0, 1)):
        draw.text((x + dx, y + dy), text, fill=(255, 255, 255, 235), font=font, anchor=anchor)
    draw.text((x, y), text, fill=fill, font=font, anchor=anchor)


for sheet in SHEETS:
    base_img = Image.open(os.path.join(ATLAS, f'{sheet}.webp')).convert('RGBA')
    ov = Image.new('RGBA', base_img.size, (0, 0, 0, 0))
    d = ImageDraw.Draw(ov)

    # walk edges (corridors, door leads)
    for e in palace['edges']:
        if e['kind'] != 'walk':
            continue
        a, b = nodes[e['a']], nodes[e['b']]
        if a['sheet'] != sheet or b['sheet'] != sheet:
            continue
        pts = [tuple(a['point'])] + [tuple(p) for p in e.get('via', [])] + [tuple(b['point'])]
        d.line(pts, fill=(37, 95, 245, 225), width=5, joint='curve')
        for p in pts:
            d.ellipse([p[0] - 2, p[1] - 2, p[0] + 2, p[1] + 2], fill=(37, 95, 245, 255))

    # context: plan rooms (other/tower + plan rooms added in palace.nodes)
    for nid, n in nodes.items():
        if n.get('sheet') != sheet or n.get('kind') != 'room' or nid in door_rooms:
            continue
        c = n.get('center') or n.get('point')
        if c:
            d.ellipse([c[0] - 4, c[1] - 4, c[0] + 4, c[1] + 4], outline=(110, 100, 90, 150), width=2)
            if nid in palace_plan_rooms:
                label(d, (c[0] + 7, c[1] - 18), f"{n.get('label', '')} · план", (110, 90, 70, 255), FONT_S)

    # door rooms: center dot (preserved) -> threshold circle
    for nid in sorted(door_rooms):
        n = nodes.get(nid)
        if not n or n.get('sheet') != sheet:
            continue
        c = n.get('center') or n.get('point')
        t = n['point']
        d.line([tuple(c), tuple(t)], fill=(200, 40, 40, 170), width=2)
        d.ellipse([c[0] - 5, c[1] - 5, c[0] + 5, c[1] + 5], fill=(40, 40, 40, 220))
        d.ellipse([t[0] - 11, t[1] - 11, t[0] + 11, t[1] + 11], outline=(215, 30, 40, 255), width=4,
                  fill=(255, 235, 225, 190))
        label(d, (c[0] + 8, c[1] - 22), f"{n.get('label', '')} · дверь", (170, 20, 30, 255), FONT)

    # palace nodes
    for n in palace['nodes']:
        if n['sheet'] != sheet:
            continue
        kind = n['kind']
        x, y = n['point']
        if kind == 'room':
            continue
        if kind == 'junction':
            d.ellipse([x - 7, y - 7, x + 7, y + 7], fill=(37, 95, 245, 255), outline=(255, 255, 255, 255), width=2)
            short = n['id'].split(':', 2)[-1]
            if short in KEY_J or n['id'] in ('j:64:toSouth', 'j:64:toNorth'):
                label(d, (x + 10, y - 22), short, (20, 50, 150, 255), FONT_S)
            if n['id'] in guide_ring:
                txt, anchor = guide_ring[n['id']]
                d.ellipse([x - 22, y - 22, x + 22, y + 22], outline=(235, 120, 0, 255), width=4)
                if anchor == 'ra':
                    label(d, (x - 26, y - 30), txt, (170, 80, 0, 255), FONT, anchor='ra')
                else:
                    label(d, (x + 26, y - 30), txt, (170, 80, 0, 255), FONT)
            elif n.get('label'):
                label(d, (x + 26, y + 4), n['label'], (150, 80, 0, 255), FONT)
        elif kind == 'stairs':
            d.rectangle([x - 14, y - 14, x + 14, y + 14], outline=(0, 140, 90, 255), width=5,
                        fill=(210, 250, 235, 180))
            label(d, (x + 18, y - 12), n.get('label', n['id']), (0, 100, 65, 255), FONT)
        elif kind == 'entrance':
            d.polygon([(x, y - 16), (x + 16, y + 12), (x - 16, y + 12)], outline=(130, 60, 0, 255),
                      fill=(255, 220, 170, 220))
            label(d, (x + 20, y - 10), n.get('label', n['id']), (120, 55, 0, 255), FONT)

    comp = Image.alpha_composite(base_img, ov).convert('RGB')
    full = os.path.join(OUT, f'overlay_{sheet}.png')
    comp.save(full)
    print('full', os.path.relpath(full, ROOT), comp.size)
    for name, box in CROPS.get(sheet, []):
        c = comp.crop(box)
        if c.width > 1500:
            c = c.resize((1500, int(round(c.height * 1500 / c.width))), Image.LANCZOS)
        p = os.path.join(OUT, f'crop_{sheet}_{name}.png')
        c.save(p)
        print('crop', os.path.relpath(p, ROOT), c.size)
