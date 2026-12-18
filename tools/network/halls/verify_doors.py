#!/usr/bin/env python3
"""Проверка порогов слоя halls по сканам public/atlas/{98,100}.webp (±2 px).

Для каждой записи DOORS (разметка Astra, .studio/nav-ref/p2/units{98,100}-*.png):
  * горизонтальная стена ('h') — ищем вертикальный штрих-полотно, непрерывно пересекающий
    полосу стены (run: начало ≤ y−7, конец ≥ y+7, длина ≥ 20 px) в окне x±6; центр штриха
    должен совпасть с заданным x в пределах ±2 px;
  * вертикальная стена ('v') — то же для горизонтального штриха в окне y±6, центр по y ±2 px;
  * Т-подход (room → via → узел оси): после первых 24 px от порога (полоса стены и полотно)
    и до 4 px у узла не должно быть тёмных протяжённых пробегов (>10 px) — стен на пути нет;
    осевые штрихпунктирные линии и размерные подписи дают короткие пробеги и отмечаются.
Для CLOSED (закрытые/неразличимые пороги) проверяем, что пересекающего полотна НЕТ.

Запуск: .studio/atlas/venv/bin/python tools/network/halls/verify_doors.py
Пишет: .studio/qa/navigator/p2/halls/door_check.json и door_check.md; код 1 при расхождении.
"""
import json
import os
import sys
from PIL import Image
import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, '..', '..', '..', '..'))
ATLAS = os.path.join(ROOT, 'navigator', 'public', 'atlas')
QA = os.path.join(ROOT, '.studio', 'qa', 'navigator', 'p2', 'halls')
sys.path.insert(0, HERE)
import build_halls as B  # noqa: E402

TOL = 2.0
MIN_RUN = 20.0
MAX_CLEAR_RUN = 10.0

_imgs = {}
_NODE_POINTS = {}


def node_point(nid):
    if not _NODE_POINTS:
        with open(B.OUT, encoding='utf-8') as f:
            for n in json.load(f)['nodes']:
                _NODE_POINTS[n['id']] = n['point']
    return _NODE_POINTS[nid]


def gray(sheet):
    if sheet not in _imgs:
        _imgs[sheet] = np.array(Image.open(os.path.join(ATLAS, f'{sheet}.webp')).convert('L')).astype(int)
    return _imgs[sheet]


def runs_in(arr):
    out = []
    for i, v in enumerate(arr):
        if v:
            if out and i - out[-1][-1] <= 1:
                out[-1].append(i)
            else:
                out.append([i])
    return [(r[0], r[-1]) for r in out]


def measure_stroke(sheet, wall, point, around=6, span=26):
    """Ищем штрих-полотно, пересекающий стену. Возвращает (center, maxlen) или (None, 0)."""
    im = gray(sheet)
    H, W = im.shape
    px, py = int(round(point[0])), int(round(point[1]))
    if wall == 'h':
        y0, y1 = max(0, py - span), min(H, py + span + 1)
        cols, lens = [], []
        for cx in range(px - around, px + around + 1):
            L = 0
            for a, b in runs_in(im[y0:y1, cx] < 140):
                ga, gb = a + y0, b + y0
                if ga <= py - 7 and gb >= py + 7:
                    L = max(L, gb - ga + 1)
            cols.append(cx)
            lens.append(L)
        mx = max(lens)
        if mx < MIN_RUN:
            return None, mx
        sel = [(c, l) for c, l in zip(cols, lens) if l >= mx - 2]
        w = np.array([l for _, l in sel], float)
        xs = np.array([c for c, _ in sel], float)
        return float(np.average(xs, weights=w)), float(mx)
    x0, x1 = max(0, px - span), min(W, px + span + 1)
    rows, lens = [], []
    for cy in range(py - around, py + around + 1):
        L = 0
        for a, b in runs_in(im[cy, x0:x1] < 140):
            ga, gb = a + x0, b + x0
            if ga <= px - 7 and gb >= px + 7:
                L = max(L, gb - ga + 1)
        rows.append(cy)
        lens.append(L)
    mx = max(lens)
    if mx < MIN_RUN:
        return None, mx
    sel = [(c, l) for c, l in zip(rows, lens) if l >= mx - 2]
    w = np.array([l for _, l in sel], float)
    xs = np.array([c for c, _ in sel], float)
    return float(np.average(xs, weights=w)), float(mx)


def _sample(pts, step=0.5):
    out = []
    for (ax, ay), (bx, by) in zip(pts, pts[1:]):
        L = max(1e-9, ((bx - ax) ** 2 + (by - ay) ** 2) ** 0.5)
        n = max(1, int(L / step))
        for i in range(n + 1):
            t = i / n
            out.append((ax + (bx - ax) * t, ay + (by - ay) * t))
    return out


def clearance(sheet, door, foot, target, skip_door=24.0, skip_end=4.0, step=0.5):
    """Максимальный непрерывный тёмный пробег вдоль Т-подхода вне полосы порога и узла."""
    im = gray(sheet)
    H, W = im.shape
    pts = [tuple(door), tuple(foot), tuple(target)]
    smp = _sample(pts, step)
    total = sum(((b[0] - a[0]) ** 2 + (b[1] - a[1]) ** 2) ** 0.5 for a, b in zip(pts, pts[1:]))
    max_run = 0.0
    cur = 0.0
    prev = None
    dist = 0.0
    hits = []
    for (x, y) in smp:
        if prev is not None:
            dist += ((x - prev[0]) ** 2 + (y - prev[1]) ** 2) ** 0.5
        prev = (x, y)
        if dist < skip_door or dist > total - skip_end:
            continue
        xi, yi = int(round(x)), int(round(y))
        dark = 0 <= yi < H and 0 <= xi < W and im[yi, xi] < 110
        if dark:
            cur += step
            if cur > max_run:
                max_run = cur
            if cur == step:
                hits.append((round(x, 1), round(y, 1)))
        else:
            cur = 0.0
    return {'max_run': round(max_run, 1), 'hits': hits, 'length': round(total, 1)}


def verify_all():
    rows, closed_rows, problems = [], [], []
    for d in B.DOORS:
        wall, pt = d['wall'], d['point']
        center, mx = measure_stroke(d['sheet'], wall, pt)
        coord_given = pt[0] if wall == 'h' else pt[1]
        delta = None if center is None else round(center - coord_given, 2)
        ok = center is not None and abs(delta) <= TOL
        cl = clearance(d['sheet'], pt, d['via'], node_point(d['to'])) if center is not None else None
        # для gallery-точек (via == to) длина=0; проверяем отдельно вертикальный/горизонтальный отрезок
        row = {
            'id': d['id'], 'sheet': d['sheet'], 'wall': wall,
            'given': list(pt), 'measured': None if center is None else round(center, 2),
            'delta': delta, 'stroke_len': mx, 'matched': bool(ok),
            'via': list(d['via']), 'to': d['to'], 'group': d['group'],
            'doorPoint': d['doorPoint'],
            'clearance': cl,
        }
        if d.get('doorPoint'):
            row['door'] = 'second'
        rows.append(row)
        if not ok:
            problems.append(f'{d["id"]} {pt}: штрих не найден/смещён (center={center}, delta={delta}, len={mx})')
        elif cl is not None and cl['max_run'] > MAX_CLEAR_RUN:
            problems.append(f'{d["id"]} {pt}: Т-подход пересекает препятствие (run={cl["max_run"]} px у {cl["hits"][:3]})')
    for c in B.CLOSED:
        center, mx = measure_stroke(c['sheet'], c['wall'], c['point'])
        row = {
            'id': c['id'], 'sheet': c['sheet'], 'wall': c['wall'], 'given': list(c['point']),
            'measured': None if center is None else round(center, 2), 'stroke_len': mx,
            'status': 'closed' if center is None else 'HAS_STROKE',
        }
        closed_rows.append(row)
        if center is not None and mx >= MIN_RUN:
            problems.append(f'{c["id"]}: найден штрих-полотно ({center}, len={mx}) — перепроверить статус closed')
    # группы
    groups = {}
    for d in B.DOORS:
        g = set(groups.setdefault(d['group'], []))
        g.add(d['id'])
        groups[d['group']] = sorted(g)
    # ближайший узел той же оси
    for d in B.DOORS:
        to_pt = node_point(d['to'])
        via = d['via']
        if d['wall'] == 'h':
            dist = round(abs(via[0] - to_pt[0]), 1)
            same_axis = abs(via[1] - to_pt[1]) <= 1.7
        else:
            dist = round(abs(via[1] - to_pt[1]), 1)
            same_axis = abs(via[0] - to_pt[0]) <= 0.01
        if not same_axis:
            problems.append(f'{d["id"]}: via {via} не на оси узла {d["to"]} {to_pt}')
    return rows, closed_rows, groups, problems


def main():
    os.makedirs(QA, exist_ok=True)
    rows, closed_rows, groups, problems = verify_all()
    data = {'tolerance_px': TOL, 'doors': rows, 'closed': closed_rows,
            'not_connected': B.NOT_CONNECTED, 'groups': groups, 'problems': problems}
    with open(os.path.join(QA, 'door_check.json'), 'w', encoding='utf-8') as f:
        json.dump(data, f, ensure_ascii=False, indent=1)
    # таблица markdown
    lines = ['# Проверка порогов УЛК 98/100 по сканам (atlas webp, ±2 px)', '',
             'Столбец «штрих» — центр поперечного штриха-полотна, пересекающего полосу стены '
             '(длина пробега ≥ 20 px). «Δ» — отклонение от разметки Astra. '
             '«Т-подход» — максимальный тёмный пробег на пути от стенки к оси вне полосы порога '
             f'(порог {MAX_CLEAR_RUN} px; осевые штрихпунктирные линии и подписи дают короткие пробеги).', '']
    cur = None
    for r in rows:
        if r['sheet'] != cur:
            cur = r['sheet']
            lines += ['', f'## Лист {cur}', '',
                      '| № | стена | задано (x,y) | штрих | Δ | длина | статус | Т-подход (run) | via → узел |',
                      '|---|---|---|---|---|---|---|---|---|']
        label = r['id'].split(':', 2)[-1] + (' (2-я дверь)' if r.get('door') == 'second' else '')
        cl = r['clearance']
        cl_txt = f'{cl["max_run"]:.1f} px' + (' (штрихпунктир/подпись)' if cl['max_run'] > 0 else '')
        if cl is None:
            cl_txt = '—'
        status = 'ок' if r['matched'] and (cl is None or cl['max_run'] <= MAX_CLEAR_RUN) else 'ПРОБЛЕМА'
        lines.append('| {lab} | {wall} | ({gx}, {gy}) | {m} | {d} | {ln:.0f} | {st} | {cl} | {via} → {to} |'.format(
            lab=label, wall=r['wall'], gx=r['given'][0], gy=r['given'][1],
            m='—' if r['measured'] is None else r['measured'],
            d='—' if r['delta'] is None else f'{r["delta"]:+.2f}',
            ln=r['stroke_len'], st=status, cl=cl_txt,
            via=r['via'], to=r['to'].replace('j:', '')))
    lines += ['', '## Закрытые / неразличимые пороги (не соединяются)', '',
              '| № | лист | задано | штрих-полотно | статус |', '|---|---|---|---|---|']
    for c in closed_rows:
        st = 'закрыт: штриха-полотна нет' if c['status'] == 'closed' else 'НАЙДЕН ШТРИХ — перепроверить'
        lines.append(f'| {c["id"].split(":", 2)[-1]} | {c["sheet"]} | ({c["given"][0]}, {c["given"][1]}) | '
                     f'{c["measured"] if c["measured"] is not None else "нет"} (len={c["stroke_len"]:.0f}) | {st} |')
    lines += ['', '## Не соединяются (plan-only по разметке)', '',
              '917л, 919л, 921л (98); 1119л, 1122.1л (100) — нет различимого порога с коридора; '
              '1147ал (100) — правая метка без двери (перегородки между 1147 и 1147а нет); '
              '910л, 910ал (98) — вне разметки Astra, прежние догадки сняты.', '']
    lines += ['## Итог', '',
              f'Проверено порогов: {len(rows)} (98: {sum(1 for r in rows if r["sheet"] == 98)}, '
              f'100: {sum(1 for r in rows if r["sheet"] == 100)}); '
              f'совпало в пределах ±{TOL:.0f} px: {sum(1 for r in rows if r["matched"])}; '
              f'проблем: {len(problems)}.', '']
    for p in problems:
        lines.append(f'* {p}')
    with open(os.path.join(QA, 'door_check.md'), 'w', encoding='utf-8') as f:
        f.write('\n'.join(lines) + '\n')
    ok = sum(1 for r in rows if r['matched'])
    print(f'doors checked: {len(rows)}, matched ±{TOL:.0f}px: {ok}, problems: {len(problems)}')
    for p in problems:
        print('  PROBLEM:', p)
    for r in rows:
        if r['clearance'] and r['clearance']['max_run'] > 0:
            print(f'  note: {r["id"]} clearance dark run {r["clearance"]["max_run"]} px at {r["clearance"]["hits"][:2]}')
    for c in closed_rows:
        print(f'  closed: {c["id"]} at {c["given"]} -> {c["status"]} (len={c["stroke_len"]:.0f})')
    return 0 if not problems else 1


if __name__ == '__main__':
    sys.exit(main())
