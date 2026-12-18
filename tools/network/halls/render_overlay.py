#!/usr/bin/env python3
"""Оверлеи слоя halls (УЛК, 98/100/101) поверх листов public/atlas/{sheet}.webp.

Симулирует стык слоёв по контракту (.studio/nav-ref/p2/contract.md):
  * берёт сырой ulk.json, применяет patches (по id, без дубля узлов, центр сохраняется,
    aliases объединяются), затем removeEdges (пара в обоих направлениях), затем рёбра halls;
  * рисует поверх исходного webp: рёбра halls (синим), точки via, узлы j:* (оранжевые),
    пороги/патчи (красное кольцо), plan-only комнаты (серые), лестницы/лифты (фиолет/бирюза),
    стволы шахт (красный пунктир), зону второго света/аудитории (пурпурный пунктир).

Запуск: .studio/atlas/venv/bin/python tools/network/halls/render_overlay.py
Результат: .studio/qa/navigator/p2/halls/overlay_{98,100}_{L,R}.jpg, overlay_101_{L,R}.jpg.
"""
import json
import os
import sys
from PIL import Image, ImageDraw, ImageFont

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, '..', '..', '..', '..'))
NET = os.path.join(ROOT, 'navigator', 'public', 'network')
ATLAS = os.path.join(ROOT, 'navigator', 'public', 'atlas')
QA = os.path.join(ROOT, '.studio', 'qa', 'navigator', 'p2', 'halls')
sys.path.insert(0, HERE)
import build_halls as BH  # noqa: E402

ROOM_FILL = (22, 163, 74)
PLAN_FILL = (120, 120, 130)
JUNCTION_FILL = (234, 88, 12)
HALL_EDGE = (37, 99, 235)
ULK_EDGE = (150, 165, 190)
VIA_FILL = (56, 189, 248)
SHAFT = (220, 38, 38)
VOID = (192, 38, 211)
PATCH = (220, 38, 38)

# Зоны, которые нельзя пересекать (второй свет на 97/99; на 98/100 — аудитория/зал 944/1144):
BLOCKED = {
    98: (3280, 390, 3630, 630),
    100: (3280, 390, 3630, 630),
}
SHAFTS = {
    98: [(310, 357, 392, 409), (3718, 374, 3800, 411)],
    100: [(305, 370, 400, 418), (3718, 374, 3800, 411)],
}


def font(size):
    for p in ('/System/Library/Fonts/Supplemental/Arial.ttf',
              '/System/Library/Fonts/Supplemental/Arial Bold.ttf',
              '/Library/Fonts/Arial.ttf'):
        if os.path.exists(p):
            try:
                return ImageFont.truetype(p, size)
            except Exception:
                pass
    return ImageFont.load_default()


def merge():
    with open(os.path.join(NET, 'ulk.json'), encoding='utf-8') as f:
        base = json.load(f)
    with open(os.path.join(NET, 'halls.json'), encoding='utf-8') as f:
        halls = json.load(f)
    nodes = [dict(n) for n in base['nodes']]
    by_id = {n['id']: n for n in nodes}
    for p in halls.get('patches', []):
        n = by_id[p['id']]
        for k, v in p.items():
            if k in ('id', 'sheet', 'kind'):
                continue
            if k == 'aliases':
                al = list(n.get('aliases', []))
                for a in v:
                    if a not in al:
                        al.append(a)
                n['aliases'] = al
            else:
                n[k] = v
    removed = {tuple(sorted(pair)) for pair in halls.get('removeEdges', [])}
    edges = [e for e in base['edges'] if tuple(sorted((e['a'], e['b']))) not in removed]
    for n in halls.get('nodes', []):
        if n['id'] not in by_id:
            nodes.append(dict(n))
            by_id[n['id']] = nodes[-1]
    base_edge_keys = {(e['a'], e['b'], e['kind'], tuple(map(tuple, e.get('via', [])))) for e in edges}
    hall_edges = []
    for e in halls.get('edges', []):
        key = (e['a'], e['b'], e['kind'], tuple(map(tuple, e.get('via', []))))
        if key in base_edge_keys:
            continue
        edges.append(dict(e))
        hall_edges.append(e)
    return nodes, by_id, edges, hall_edges, halls


def dashed_rect(d, box, color, width=3, dash=14, gap=10):
    x0, y0, x1, y1 = box
    for (ax, ay, bx, by) in [(x0, y0, x1, y0), (x1, y0, x1, y1), (x1, y1, x0, y1), (x0, y1, x0, y0)]:
        L = max(1, int(((bx - ax) ** 2 + (by - ay) ** 2) ** 0.5))
        t = 0
        while t < L:
            t2 = min(L, t + dash)
            d.line([(ax + (bx - ax) * t / L, ay + (by - ay) * t / L),
                    (ax + (bx - ax) * t2 / L, ay + (by - ay) * t2 / L)], fill=color, width=width)
            t += dash + gap


def seq_points(e, by_id, forward=True):
    pa, pb = by_id[e['a']]['point'], by_id[e['b']]['point']
    via = [list(p) for p in e.get('via', [])]
    return [pa] + via + [pb] if forward else [pb] + via[::-1] + [pa]


def render_sheet(sheet, parts, nodes, by_id, edges, hall_edges, halls, title):
    patched = {p['id']: p for p in halls.get('patches', [])}
    hall_id_set = {n['id'] for n in halls.get('nodes', [])}
    src = Image.open(os.path.join(ATLAS, f'{sheet}.webp')).convert('RGB')
    W, H = src.size
    f_small = font(13)
    f_mid = font(16)
    f_big = font(22)
    outs = []
    for idx, (x0, x1) in enumerate(parts):
        crop = src.crop((x0, 0, x1, H))
        d = ImageDraw.Draw(crop)
        ox = x0

        def P(p):
            return (p[0] - ox, p[1])

        # зоны, которые нельзя пересекать
        if sheet in BLOCKED:
            bx = BLOCKED[sheet]
            dashed_rect(d, (bx[0] - ox, bx[1], bx[2] - ox, bx[3]), VOID, 3)
        for b in SHAFTS.get(sheet, []):
            dashed_rect(d, (b[0] - ox, b[1], b[2] - ox, b[3]), SHAFT, 3)

        # базовые и новые рёбра
        hall_set = {(e['a'], e['b'], tuple(map(tuple, e.get('via', [])))) for e in hall_edges}
        for e in edges:
            if e.get('kind') != 'walk':
                continue
            na, nb = by_id.get(e['a']), by_id.get(e['b'])
            if not na or not nb or na['sheet'] != sheet or nb['sheet'] != sheet:
                continue
            pts = [P(p) for p in seq_points(e, by_id)]
            is_hall = (e['a'], e['b'], tuple(map(tuple, e.get('via', [])))) in hall_set
            d.line(pts, fill=HALL_EDGE if is_hall else ULK_EDGE, width=5 if is_hall else 2)
            if is_hall:
                for v in e.get('via', []):
                    x, y = P(v)
                    d.ellipse([x - 4, y - 4, x + 4, y + 4], fill=VIA_FILL, outline=(15, 23, 42))

        # узлы
        for n in nodes:
            if n.get('sheet') != sheet:
                continue
            x, y = P(n['point'])
            if not (-40 <= x <= (x1 - x0) + 40):
                continue
            kind = n['kind']
            if kind == 'room':
                if n.get('access') == 'door':
                    d.ellipse([x - 7, y - 7, x + 7, y + 7], fill=ROOM_FILL, outline=(255, 255, 255), width=2)
                else:
                    d.ellipse([x - 5, y - 5, x + 5, y + 5], fill=(255, 255, 255), outline=PLAN_FILL, width=2)
            elif kind == 'stairs':
                d.rectangle([x - 7, y - 7, x + 7, y + 7], fill=(109, 40, 217), outline=(255, 255, 255), width=2)
            elif kind == 'lift':
                d.polygon([(x, y - 9), (x + 9, y + 7), (x - 9, y + 7)], fill=(13, 148, 136), outline=(255, 255, 255))
            elif kind == 'junction':
                if n['id'] in hall_id_set:
                    d.ellipse([x - 4, y - 4, x + 4, y + 4], fill=JUNCTION_FILL, outline=(255, 255, 255))

        # подписи патчей: пороги комнат — компактно (номер у кольца), служебные — с точкой
        for pid, p in patched.items():
            n = by_id.get(pid)
            if not n or n.get('sheet') != sheet:
                continue
            x, y = P(n['point'])
            if not (-30 <= x <= (x1 - x0) + 30):
                continue
            d.ellipse([x - 10, y - 10, x + 10, y + 10], outline=PATCH, width=2)
            if p.get('access') == 'door':
                txt = n.get('label', pid)
                px, py = p['point']
                if px == 370:
                    tx, ty = x - 48, y - 8
                elif px == 3259:
                    tx, ty = x + 13, y - 8
                elif py < 530:
                    tx, ty = x - 13, y - 27
                else:
                    tx, ty = x - 13, y + 12
                d.rectangle([tx - 1, ty, tx + 5 + 7 * len(txt), ty + 15], fill=(255, 255, 255))
                d.text((tx, ty), txt, fill=(20, 83, 45), font=f_small)
                continue
            d.ellipse([x - 13, y - 13, x + 13, y + 13], outline=PATCH, width=3)
            txt = f'{pid.replace("p:", "").replace("l:", "лифт ")}'
            if 'point' in p:
                txt += f' → ({p["point"][0]:.0f},{p["point"][1]:.0f})'
            if 'notation' in p:
                txt += ' notation:sheet'
            ty = max(2, y - 30)
            d.rectangle([x - 2, ty - 2, x + 10 + 7 * len(txt), ty + 16], fill=(255, 255, 255))
            d.text((x + 2, ty), txt, fill=PATCH, font=f_small)
        # закрытые/неподтверждённые пороги (CLOSED): серый крест, комнаты остаются plan
        for c in BH.CLOSED:
            if c['sheet'] != sheet:
                continue
            cx, cy = P(c['point'])
            if not (-20 <= cx <= (x1 - x0) + 20):
                continue
            d.line([(cx - 9, cy - 9), (cx + 9, cy + 9)], fill=(75, 85, 99), width=3)
            d.line([(cx - 9, cy + 9), (cx + 9, cy - 9)], fill=(75, 85, 99), width=3)
            cnote = c.get('note', 'проём не подтверждён')
            txt = '%s: %s' % (c['id'].split(':')[-1].rstrip('л'), cnote)
            ty = cy + 12
            d.rectangle([cx - 13, ty, cx - 8 + 7 * len(txt), ty + 15], fill=(255, 255, 255))
            d.text((cx - 11, ty), txt, fill=(55, 65, 81), font=f_small)

        # заголовок и легенда
        legend = [
            'синий — рёбра halls (walk), голубые точки — via; оранжевые — узлы j:*',
            'зелёный — комната с порогом (door), серое кольцо — plan-only, красное кольцо — патч-порог',
            'серый крест — проём не подтверждён (1129, остаётся plan), красные кольца без линии — техметки/лифт',
            'фиолетовый квадрат — лестница, бирюзовый треугольник — лифт; красный пунктир — шахты',
            'пурпурный пунктир — зона, которую нельзя пересекать (второй свет / зал 944–1144)',
        ]
        d.rectangle([0, 0, x1 - x0, 66], fill=(255, 255, 255))
        d.text((8, 4), title, fill=(15, 23, 42), font=f_big)
        for i, line in enumerate(legend):
            d.text((8 + (i % 2) * ((x1 - x0) // 2), 30 + (i // 2) * 17), line, fill=(30, 41, 59), font=f_small)
        # координатная линейка по краям
        for x in range((x0 // 100) * 100, x1 + 1, 100):
            if x < x0:
                continue
            px = x - ox
            d.line([(px, 66), (px, 74)], fill=(200, 0, 0), width=1)
            d.text((px + 2, 76), str(x), fill=(200, 0, 0), font=f_small)
        name = f'overlay_{sheet}_{"L" if idx == 0 else "R"}.jpg'
        path = os.path.join(QA, name)
        crop.save(path, quality=90)
        outs.append(path)
        print('saved', path, crop.size)
    return outs


def main():
    os.makedirs(QA, exist_ok=True)
    nodes, by_id, edges, hall_edges, halls = merge()
    render_sheet(98, [(0, 2050), (2040, 4096)], nodes, by_id, edges, hall_edges, halls,
                 'УЛК · лист 98 (9 этаж) · слой halls поверх ulk.json')
    render_sheet(100, [(0, 2050), (2040, 4096)], nodes, by_id, edges, hall_edges, halls,
                 'УЛК · лист 100 (11 этаж) · слой halls поверх ulk.json')
    render_sheet(101, [(0, 2050), (2040, 4096)], nodes, by_id, edges, hall_edges, halls,
                 'УЛК · лист 101 (12 этаж, технический) · только notation:sheet, 2-й свет не комната')


if __name__ == '__main__':
    main()
