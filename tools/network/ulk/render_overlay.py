#!/usr/bin/env python3
"""Оверлей графа ulk.json поверх листов атласа и контрольные кадры маршрута.

Usage: render_overlay.py [sheet ...]
Пишет в .studio/qa/navigator/net/ulk/overlay_<sheet>.jpg (весь лист) и
route_1015_822.jpg (цепочка шагов 1015л -> 822л с подписями).
"""
import json
import os
import sys
from collections import defaultdict, deque

from PIL import Image, ImageDraw, ImageFont

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, '..', '..', '..', '..'))
ATLAS = os.path.join(ROOT, 'navigator', 'public', 'atlas')
NET = os.path.join(ROOT, 'navigator', 'public', 'network', 'ulk.json')
OUT = os.path.join(ROOT, '.studio', 'qa', 'navigator', 'net', 'ulk')
FONT = '/System/Library/Fonts/Supplemental/Arial.ttf'

COL = {
    'walk': (37, 99, 235),
    'stairs': (220, 38, 38),
    'lift': (147, 51, 234),
    'guide': (217, 119, 6),
}


def font(sz):
    try:
        return ImageFont.truetype(FONT, sz)
    except Exception:
        return ImageFont.load_default()


def graph():
    d = json.load(open(NET, encoding='utf-8'))
    return d, {n['id']: n for n in d['nodes']}, d['nodes'], d['edges']


def find_path(nodes, edges, a, b, allowed_kinds=None):
    g = defaultdict(list)
    for e in edges:
        if allowed_kinds and e['kind'] not in allowed_kinds:
            continue
        g[e['a']].append((e['b'], e))
        g[e['b']].append((e['a'], e))
    q = deque([a]); prev = {a: None}
    while q:
        u = q.popleft()
        if u == b:
            break
        for v, e in g[u]:
            if v not in prev:
                prev[v] = (u, e)
                q.append(v)
    if b not in prev:
        return None
    steps = []
    cur = b
    while prev[cur] is not None:
        u, e = prev[cur]
        steps.append((u, cur, e))
        cur = u
    return steps[::-1]


def seg_points(nby, e, forward=True):
    a, b = e['a'], e['b']
    pa, pb = nby[a]['point'], nby[b]['point']
    via = e.get('via', [])
    pts = [pa] + via + [pb] if forward else [pb] + via[::-1] + [pa]
    return pts


def draw_sheet(sheet, d, nby, path_edges=None, path_nodes=None, scale=1.0, out=None, title=None):
    im = Image.open(os.path.join(ATLAS, f'{sheet}.webp')).convert('RGB')
    W, H = im.size
    if scale != 1.0:
        im = im.resize((int(W * scale), int(H * scale)), Image.LANCZOS)
    dr = ImageDraw.Draw(im, 'RGBA')
    f = font(11)
    fb = font(14)
    # walk-рёбра (тонко)
    route_edges = set(id(e) for e in (path_edges or []))
    for e in d['edges']:
        if e['kind'] != 'walk' or id(e) in route_edges:
            continue
        if nby.get(e['a'], {}).get('sheet') != sheet or nby.get(e['b'], {}).get('sheet') != sheet:
            continue
        pts = seg_points(nby, e)
        pts = [(x * scale, y * scale) for x, y in pts]
        dr.line(pts, fill=(37, 99, 235, 95), width=2)
    # gap-рёбра (пунктир, оранжевый) — не линия прохода
    for e in d['edges']:
        if e['kind'] != 'gap':
            continue
        if nby.get(e['a'], {}).get('sheet') != sheet or nby.get(e['b'], {}).get('sheet') != sheet:
            continue
        pa = (nby[e['a']]['point'][0] * scale, nby[e['a']]['point'][1] * scale)
        pb = (nby[e['b']]['point'][0] * scale, nby[e['b']]['point'][1] * scale)
        n = max(2, int(((pb[0] - pa[0]) ** 2 + (pb[1] - pa[1]) ** 2) ** 0.5 / 10))
        for i in range(0, n, 2):
            q0 = (pa[0] + (pb[0] - pa[0]) * i / n, pa[1] + (pb[1] - pa[1]) * i / n)
            q1 = (pa[0] + (pb[0] - pa[0]) * (i + 1) / n, pa[1] + (pb[1] - pa[1]) * (i + 1) / n)
            dr.line([q0, q1], fill=(217, 119, 6, 230), width=3)
    # все узлы листа
    for n in d['nodes']:
        if n['sheet'] != sheet:
            continue
        x, y = n['point'][0] * scale, n['point'][1] * scale
        k = n['kind']
        if k == 'room':
            cx, cy = n['center'][0] * scale, n['center'][1] * scale
            col = (22, 163, 74) if n.get('access') == 'door' else (120, 113, 108)
            dr.ellipse((cx - 9, cy - 9, cx + 9, cy + 9), outline=col, width=2)
            dr.text((cx - 8, cy - 7), str(n['label']).replace('л', ''), fill=col, font=f)
            dr.ellipse((x - 4, y - 4, x + 4, y + 4), fill=col)
        elif k == 'stairs':
            dr.rectangle((x - 8, y - 8, x + 8, y + 8), fill=(220, 38, 38), outline=(255, 255, 255), width=1)
            dr.text((x - 6, y - 6), 'S', fill=(255, 255, 255), font=f)
        elif k == 'lift':
            dr.rectangle((x - 8, y - 8, x + 8, y + 8), fill=(147, 51, 234), outline=(255, 255, 255), width=1)
            dr.text((x - 4, y - 6), 'L', fill=(255, 255, 255), font=f)
        else:
            dr.ellipse((x - 3, y - 3, x + 3, y + 3), fill=(15, 23, 42))
    # маршрут
    if path_edges:
        for i, e in enumerate(path_edges):
            pts = seg_points(nby, e, True)
            if nby[e['a']]['sheet'] != sheet or nby[e['b']]['sheet'] != sheet:
                continue
            pts = [(x * scale, y * scale) for x, y in pts]
            dr.line(pts, fill=(255, 255, 255, 230), width=9)
            dr.line(pts, fill=COL.get(e['kind'], (37, 99, 235)), width=5)
            mx, my = pts[len(pts) // 2]
            dr.rectangle((mx - 9, my - 8, mx + 9, my + 8), fill=(37, 99, 235, 235))
            dr.text((mx - 5, my - 7), str(i + 1), fill=(255, 255, 255), font=f)
    if path_nodes:
        for idx, (nid, color) in enumerate(path_nodes):
            n = nby[nid]
            if n['sheet'] != sheet:
                continue
            x, y = n['point'][0] * scale, n['point'][1] * scale
            r = 11 if idx == 0 else 10
            dr.ellipse((x - r, y - r, x + r, y + r), fill=color, outline=(255, 255, 255), width=3)
            lab = n.get('label', '')
            dr.text((x - 16, y - 28), str(lab), fill=(15, 23, 42), font=fb)
    if title:
        dr.rectangle((6, 4, 6 + 11 * len(title), 22), fill=(255, 255, 255, 220))
        dr.text((10, 7), title, fill=(15, 23, 42), font=fb)
    os.makedirs(OUT, exist_ok=True)
    im.save(out, quality=90)
    return out


def main():
    d, nby, nodes, edges = graph()
    sheets = [int(a) for a in sys.argv[1:]] or sorted(set(n['sheet'] for n in nodes if n['sheet']))
    path = find_path(nodes, edges, 'p:99:1015л', 'p:97:822л')
    pe = [e for _, _, e in path] if path else []
    pn = []
    if path:
        pn = [('p:99:1015л', (22, 163, 74)), ('p:97:822л', (220, 38, 38))]
    full = {}
    for s in sheets:
        out = os.path.join(OUT, f'overlay_{s}.jpg')
        draw_sheet(s, d, nby, pe if s in (97, 99) else None, pn if s in (97, 99) else None,
                   scale=1.0, out=out, title=f'ULK лист {s}: узлы и рёбра графа')
        full[s] = out
        print('overlay', out)
    # два кадра маршрута 10->8: лист 99 и 97 (крупно коридорная часть)
    if path:
        for s, box in [(99, (60, 280, 2900, 740)), (97, (60, 280, 2900, 740))]:
            im = Image.open(full[s]).convert('RGB').crop(box)
            z = 0.95
            im = im.resize((int(im.width * z), int(im.height * z)), Image.LANCZOS)
            p = os.path.join(OUT, f'route_1015_822_s{s}.jpg')
            im.save(p, quality=91)
            print('route shot', p)
        # новый кадр обоих торцов (P и K на 99 и 97): крупно, с видимым входом на площадки
        panels = {}
        spec = [
            ('P', 97, (296, 282, 468, 620), 3.0, 'Лист 97 · лестница P: зал 55 → №52 (x≈410) → холл 51 → торец площадки (x≈323)'),
            ('K', 97, (3604, 282, 3880, 670), 2.6, 'Лист 97 · лестница K: коридор 12 → №5 → холл 6 → торец (x≈3784); лифтовый холл 7'),
            ('P', 99, (296, 282, 468, 620), 3.0, 'Лист 99 · лестница P: зал 52 → №49 (x≈423) → холл 48 → торец площадки (x≈338)'),
            ('K', 99, (3604, 282, 3880, 670), 2.6, 'Лист 99 · лестница K: коридор 12 → №5 → холл 6 → торец (x≈3784); лифтовый холл 7'),
        ]
        for key, sheet, box, z, cap in spec:
            im = Image.open(full[sheet]).convert('RGB').crop(box)
            im = im.resize((int(im.width * z), int(im.height * z)), Image.LANCZOS)
            p = os.path.join(OUT, f'end_{key}_{sheet}.jpg')
            im.save(p, quality=92)
            panels[(key, sheet)] = (im, cap)
            print('end shot', p)
        # сводный кадр 2x2: P97 | K97 / P99 | K99
        pad, cap_h, lab_h = 16, 34, 28
        cw = max(panels[('P', 97)][0].width, panels[('P', 99)][0].width)
        kw = max(panels[('K', 97)][0].width, panels[('K', 99)][0].width)
        rh = max(panels[('P', 97)][0].height, panels[('P', 99)][0].height)
        kh = max(panels[('K', 97)][0].height, panels[('K', 99)][0].height)
        W = pad * 3 + cw + kw
        H = pad * 3 + (lab_h + cap_h + rh) * 2
        board = Image.new('RGB', (W, H), (250, 249, 245))
        bd = ImageDraw.Draw(board)
        fb = font(15)
        fsm = font(13)
        pos = {('P', 97): (pad, pad), ('K', 97): (pad * 2 + cw, pad),
               ('P', 99): (pad, pad * 2 + lab_h + cap_h + rh), ('K', 99): (pad * 2 + cw, pad * 2 + lab_h + cap_h + rh)}
        for k, (x, y) in pos.items():
            im, cap = panels[k]
            bd.text((x, y + 4), f'Лист {k[1]} · лестница {"P" if k[0] == "P" else "K"}', fill=(15, 23, 42), font=fb)
            board.paste(im, (x, y + lab_h + cap_h))
            bd.text((x, y + lab_h + 6), cap.split('· ', 1)[-1], fill=(51, 65, 85), font=fsm)
        bp = os.path.join(OUT, 'ends_pk.jpg')
        board.save(bp, quality=91)
        print('ends frame', bp, board.size)
        # кадр входа 89: холл 102 / лифт / лестница P + крыльцо (если лист 89 отрисован)
        if 89 in full:
            ov = Image.open(full[89]).convert('RGB')
            spec89 = [('entrance_89_lobby.jpg', (290, 215, 540, 560), 2.6),
                      ('entrance_89_porch.jpg', (2560, 440, 3020, 860), 2.0),
                      ('entrance_89_porch_col.jpg', (2790, 640, 2990, 800), 5.2)]
            for name, box, z in spec89:
                im = ov.crop(box)
                im = im.resize((int(im.width * z), int(im.height * z)), Image.LANCZOS)
                pp = os.path.join(OUT, name)
                im.save(pp, quality=92)
                print('entrance shot', pp)
        # текстовые шаги
        lines = []
        for i, (u, v, e) in enumerate(path):
            lines.append(f'{i+1}. {u} -> {v} [{e["kind"]}]'
                         + (f' via {len(e.get("via", []))}' if e.get('via') else ''))
        open(os.path.join(OUT, 'route_1015_822_steps.txt'), 'w', encoding='utf-8').write('\n'.join(lines) + '\n')
        print('\n'.join(lines))


if __name__ == '__main__':
    main()
