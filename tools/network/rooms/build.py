#!/usr/bin/env python3
"""Сборка слоя `rooms` (navigator/public/network/rooms.json) из ручной таблицы data/rooms.py.

Запуск из корня проекта:
  .studio/atlas/venv/bin/python navigator/tools/network/rooms/build.py [--dry-run] [--no-overlays] [--no-qa]

Что делает:
  * читает data/rooms.py (SHEETS: rooms + study_rooms + uncertain по листам);
  * `rooms`        → узлы `kind:"room"`, notation:"sheet", access:"plan", point==center, id `p:<sheet>:<label>`
                     (плановые метки, без aliases);
  * `study_rooms`  → узлы `kind:"room"` (учебные номера с суффиксом «к», сверенные с ЛКС и сканом), БЕЗ notation,
                     access:"plan", point==center, с полем `note` о совпадении обозначения на плане и в расписании
                     (без утверждений про дверь/открытость), без aliases и без рёбер;
  * `uncertain`    → узлы `kind:"poi"`, uncertain:true, access:"plan", label «Номер не подтверждён»,
                     без номера в label/aliases/id, id `u:<sheet>:<n>` (ref из таблицы в JSON НЕ попадает);
  * пишет navigator/public/network/rooms.json ({nodes, edges:[], patches:[], removeEdges:[]});
  * если не --no-qa: пишет QA-таблицу соответствий `.studio/qa/navigator/p2/rooms/b4_map.md`/`.csv`
    (честная сверка B4 220–225: учебные номера ↔ uncertain ↔ координаты) и `qa_table.md` по всем листам;
  * если не --no-overlays: рендерит оверлеи `.studio/qa/navigator/p2/rooms/overlays/ov_<sheet>.jpg`
    на сырых сканах (подписи: для B4 uncertain — номер ведомости b45, для room/study — label).
"""
import csv
import importlib.util
import json
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, '..', '..', '..', '..'))
NAV = os.path.join(ROOT, 'navigator')
ATLAS = os.path.join(NAV, 'public', 'atlas')
OUT_JSON = os.path.join(NAV, 'public', 'network', 'rooms.json')
QA_DIR = os.path.join(ROOT, '.studio', 'qa', 'navigator', 'p2', 'rooms')
OVERLAYS = os.path.join(QA_DIR, 'overlays')
DATA_PY = os.path.join(HERE, 'data', 'rooms.py')
LEVEL_LABELS = os.path.join(NAV, 'public', 'data', 'level-labels.json')
B4_SHEETS = {220, 221, 222, 223, 224, 225}
ALLOWED_SHEETS = B4_SHEETS | {6, 7, 8, 9, 130, 30, 31, 49, 53, 54, 57, 151, 156, 234}
FORBIDDEN_BUILDINGS = {6, 9, 19, 20, 21, 22}  # архивные 6/9 и ГУК/УЛК — не наша область
UNCERTAIN_LABEL = 'Номер не подтверждён'

sys.path.insert(0, HERE)
from render import load_meta, render  # noqa: E402


def study_room_note(label, sheet, floor, building):
    """Пометка к учебному номеру: совпадение обозначения на плане и в расписании; без утверждений про дверь/открытость."""
    return (f'Обозначение «{label}» совпадает на плане (лист {sheet}, {floor} этаж) и в расписании ЛКС '
            f'(корпус {building}); размечено только по плану (access:plan), дверь и режим доступа не подтверждены.')


def load_data():
    spec = importlib.util.spec_from_file_location('rooms_data', DATA_PY)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod.SHEETS


def norm_floor(sheet, meta):
    try:
        with open(LEVEL_LABELS, encoding='utf-8') as f:
            ll = json.load(f).get('labels', {})
    except Exception:
        ll = {}
    return ll.get(str(sheet), meta[sheet]['label'])


def build(sheets=None, meta=None):
    meta = meta or load_meta()
    sheets = load_data() if sheets is None else sheets
    nodes, edges, qa_rows = [], [], []
    for s in sheets:
        sh = int(s['sheet'])
        if sh not in meta:
            raise ValueError(f'лист {sh} отсутствует в atlas/index.json')
        if sh not in ALLOWED_SHEETS:
            raise ValueError(f'лист {sh} вне области слоя rooms')
        bld = int(s['building'])
        if bld != meta[sh]['building']:
            raise ValueError(f'лист {sh}: building={bld}, в атласе {meta[sh]["building"]}')
        if bld in FORBIDDEN_BUILDINGS:
            raise ValueError(f'лист {sh}: корпус {bld} запрещён (архив/ГУК/УЛК)')
        floor = s.get('floor') or norm_floor(sh, meta)
        w, h = meta[sh]['w'], meta[sh]['h']

        def check_pt(kind, name, cx, cy):
            if not (0 <= cx <= w and 0 <= cy <= h):
                raise ValueError(f'{kind} {name}: точка ({cx},{cy}) вне листа {w}x{h}')

        for rec in s.get('rooms', []) or []:
            label, cx, cy = str(rec[0]), rec[1], rec[2]
            check_pt(f'p:{sh}:', label, cx, cy)
            if any(ch.isspace() for ch in label) or ':' in label:
                raise ValueError(f'p:{sh}:{label}: недопустимый label')
            node = {
                'id': f'p:{sh}:{label}', 'sheet': sh, 'floor': floor,
                'point': [cx, cy], 'center': [cx, cy], 'kind': 'room', 'label': label,
                'building': bld, 'notation': 'sheet', 'access': 'plan',
            }
            nodes.append(node)
            qa_rows.append({'sheet': sh, 'building': bld, 'floor': floor, 'id': node['id'],
                            'type': 'room', 'ref': label, 'x': cx, 'y': cy, 'tag': label,
                            'note': ''})
        for rec in s.get('study_rooms', []) or []:
            label, cx, cy = str(rec[0]), rec[1], rec[2]
            check_pt(f'p:{sh}:', label, cx, cy)
            if any(ch.isspace() for ch in label) or ':' in label:
                raise ValueError(f'p:{sh}:{label}: недопустимый label')
            if not label.endswith('к'):
                raise ValueError(f'p:{sh}:{label}: учебный номер B4 должен иметь суффикс «к»')
            note = study_room_note(label, sh, floor, bld)
            node = {
                'id': f'p:{sh}:{label}', 'sheet': sh, 'floor': floor,
                'point': [cx, cy], 'center': [cx, cy], 'kind': 'room', 'label': label,
                'building': bld, 'access': 'plan', 'note': note,
            }
            nodes.append(node)
            qa_rows.append({'sheet': sh, 'building': bld, 'floor': floor, 'id': node['id'],
                            'type': 'study', 'ref': label, 'x': cx, 'y': cy, 'tag': label,
                            'note': ''})
        n_unc = 0
        for rec in s.get('uncertain', []) or []:
            ref, cx, cy = str(rec[0]), rec[1], rec[2]
            check_pt(f'u:{sh}:', ref, cx, cy)
            n_unc += 1
            nid = f'u:{sh}:{n_unc}'
            node = {
                'id': nid, 'sheet': sh, 'floor': floor,
                'point': [cx, cy], 'center': [cx, cy], 'kind': 'poi',
                'label': UNCERTAIN_LABEL, 'uncertain': True, 'building': bld, 'access': 'plan',
            }
            nodes.append(node)
            qa_rows.append({'sheet': sh, 'building': bld, 'floor': floor, 'id': nid,
                            'type': 'uncertain', 'ref': ref, 'x': cx, 'y': cy,
                            'tag': (ref if sh in B4_SHEETS else str(n_unc)), 'note': ''})
    doc = {'nodes': nodes, 'edges': edges, 'patches': [], 'removeEdges': []}
    return doc, qa_rows


# Честная сверка B4: что было в базовой таблице b45 (85 точек), что сверено по сканам и ЛКС 18.12.
B4_STUDY = {
    (224, '522к'): ('522', 'скан+ЛКС: подтверждено; b45 читал 522'),
    (224, '513к'): ('513', 'скан+ЛКС: подтверждено; b45 читал 513'),
    (224, '534к'): ('534', 'скан+ЛКС: подтверждено; b45 читал 534'),
    (224, '535к'): ('525', 'скан+ЛКС: 535к, НЕ 525; b45 читал 525 (исправлено)'),
    (224, '539к'): ('535', 'скан+ЛКС: 539к, НЕ 535; b45 читал 535 (исправлено)'),
    (224, '541к'): ('541', 'скан+ЛКС: подтверждено; b45 читал 541'),
    (224, '536к'): (None, 'скан+ЛКС: новый учебный номер; в 85 точках b45 отсутствовал'),
    (225, '609к'): ('609', 'скан+ЛКС: подтверждено; b45 читал 609'),
    (225, '617к'): ('617', 'скан+ЛКС: подтверждено; b45 читал 617'),
    (225, '637к'): (None, 'скан+ЛКС: новый учебный номер; в 85 точках b45 отсутствовал'),
}
B4_UNCERTAIN_NOTES = {
    (225, '636'): 'малый холл у служебных умывальных; 636к — подтверждение только этажа (ЛКС), к цифре НЕ привязан; '
                  'оставлено безымянной uncertain-точкой',
}
B4_FLOOR_ONLY = ('525к и 636к: подтверждение только этажа (ЛКС), к цифрам на плане НЕ привязаны. '
                 '525к узлом не добавлен (точка [3141,696] — это 535к); 636 остаётся безымянной uncertain-точкой малого холла.')


def write_qa(qa_rows, doc):
    os.makedirs(QA_DIR, exist_ok=True)
    # --- B4: честная сверка «номер ↔ узел ↔ координаты» ---
    b4 = [r for r in qa_rows if r['sheet'] in B4_SHEETS]
    with open(os.path.join(QA_DIR, 'b4_map.csv'), 'w', encoding='utf-8', newline='') as f:
        wr = csv.writer(f)
        wr.writerow(['sheet', 'floor', 'building', 'node_id', 'kind', 'designation', 'x', 'y', 'note'])
        for r in b4:
            note = ''
            if r['type'] == 'study':
                _, note = B4_STUDY[(r['sheet'], r['ref'])]
            elif r['type'] == 'uncertain':
                note = B4_UNCERTAIN_NOTES.get((r['sheet'], r['ref']), '')
            wr.writerow([r['sheet'], r['floor'], r['building'], r['id'], r['type'], r['ref'], r['x'], r['y'], note])
    lines = ['# B4 (220–225) · честная сверка «номер → узел → координаты»', '',
             'Координаты — нативные пиксели webp/raw (x вправо, y вниз). Таблица без персональных данных. '
             'Машинная копия: `b4_map.csv`. Оверлеи: `overlays/ov_220.jpg … ov_225.jpg` '
             '(подписи на оверлеях B4: для учебных номеров — `522к` и т.п., для uncertain — номер ведомости b45, для холла 636 — «?», без привязки к цифре).', '',
             '## Что изменилось после сверки Astra со сканами и ЛКС (18.12)', '',
             '- База: 85 `uncertain`-точек из проверенной таблицы `other/data/b45.py` (октагоны — инвентарные метки).',
             '- **Добавлены 10 учебных номеров `kind:"room"`** (label с суффиксом «к», `access:"plan"`, без рёбер, '
             'с `note` о совпадении обозначения на плане и в расписании ЛКС; без утверждений про дверь/открытость).',
             '- **Снято 8 совпадающих `uncertain`** (6 на 224, 2 на 225) — на их координатах теперь учебные номера; '
             'ещё 2 учебных номера (`536к`, `637к`) добавлены на новых точках.',
             '- Все 10 сверенных пар (лист, номер, координаты, что было в b45):', '',
             '| Лист | Учебный номер | node id | x | y | Было в b45 / примечание |', '|---|---|---|---:|---:|---|']
    for r in b4:
        if r['type'] == 'study':
            old, note = B4_STUDY[(r['sheet'], r['ref'])]
            lines.append(f'| {r["sheet"]} | **{r["ref"]}** | `{r["id"]}` | {r["x"]} | {r["y"]} | '
                         f'{"b45: " + old if old else "—"} · {note} |')
    lines += ['', f'- **{B4_FLOOR_ONLY}**', '',
              '- Прочие `uncertain` на 224 и 225 (13 и 17) проверены по увеличенным кропам сырых сканов '
              '(`crops/chk_224.jpg`, `chk_225.jpg`, `w224_mid.jpg`, `w224_top.jpg`, `w225_636.jpg`, `w225_637.jpg`): '
              'ни одна не стоит в шахте или вне помещений/контура — все оставлены. '
              'У `636` (225; 1194,698) — малый холл у служебных умывальных, номер не привязан.', '']
    by_sheet = {}
    for r in b4:
        by_sheet.setdefault(r['sheet'], []).append(r)
    for sh in sorted(by_sheet):
        rows = by_sheet[sh]
        n_st = sum(1 for r in rows if r['type'] == 'study')
        n_un = sum(1 for r in rows if r['type'] == 'uncertain')
        lines.append(f'## Лист {sh} · этаж {rows[0]["floor"]} · корпус {rows[0]["building"]} · '
                     f'study {n_st} + uncertain {n_un} = {len(rows)}')
        lines.append('')
        lines.append('| Тип | Номер/обозначение | node id | x | y | примечание |')
        lines.append('|---|---|---|---:|---:|---|')
        for r in sorted(rows, key=lambda z: (0 if z['type'] == 'study' else 1, z['ref'])):
            if r['type'] == 'study':
                _, note = B4_STUDY[(sh, r['ref'])]
                lab = f'**{r["ref"]}**'
            else:
                note = B4_UNCERTAIN_NOTES.get((sh, r['ref']), '')
                lab = f'инв. {r["ref"]}'
            lines.append(f'| {r["type"]} | {lab} | `{r["id"]}` | {r["x"]} | {r["y"]} | {note} |')
        lines.append('')
    with open(os.path.join(QA_DIR, 'b4_map.md'), 'w', encoding='utf-8') as f:
        f.write('\n'.join(lines) + '\n')
    # --- сводная QA-таблица по всем листам ---
    by_sh = {}
    for n in doc['nodes']:
        key = 'study' if (n['kind'] == 'room' and 'note' in n) else ('room' if n['kind'] == 'room' else 'uncertain')
        by_sh.setdefault(n['sheet'], {'room': 0, 'study': 0, 'uncertain': 0, 'b': n['building'], 'f': n['floor']})
        by_sh[n['sheet']][key] += 1
    tot = {k: sum(x[k] for x in by_sh.values()) for k in ('room', 'study', 'uncertain')}
    all_lines = ['# `rooms` · таблица разметки по листам', '',
                 f'Всего узлов: {len(doc["nodes"])} (room плановые: {tot["room"]}, учебные study: {tot["study"]}, '
                 f'uncertain: {tot["uncertain"]}).', '',
                 '| Лист | Корпус | Этаж | room (плановые метки) | study (учебные номера) | uncertain |',
                 '|---:|---:|---|---:|---:|---:|']
    for sh in sorted(by_sh):
        x = by_sh[sh]
        all_lines.append(f'| {sh} | {x["b"]} | {x["f"]} | {x["room"]} | {x["study"]} | {x["uncertain"]} |')
    with open(os.path.join(QA_DIR, 'qa_table.md'), 'w', encoding='utf-8') as f:
        f.write('\n'.join(all_lines) + '\n')


def overlay_tag(r):
    if r['sheet'] in B4_SHEETS and r['type'] == 'uncertain' and (r['sheet'], r['ref']) in B4_UNCERTAIN_NOTES:
        return '?'  # 636: к цифре не привязываем — на оверлее без номера
    return r['tag']


def render_all_overlays(doc, qa_rows):
    os.makedirs(OVERLAYS, exist_ok=True)
    tag_by_id = {r['id']: overlay_tag(r) for r in qa_rows}
    rdoc = {'nodes': [dict(n, _tag=tag_by_id.get(n['id'])) for n in doc['nodes']], 'edges': doc['edges']}
    done = []
    for sh in sorted({n['sheet'] for n in doc['nodes']}):
        m = load_meta()[sh]
        scale = min(0.62, 1750.0 / m['w'])
        out = os.path.join(OVERLAYS, f'ov_{sh}.jpg')
        render(rdoc, sh, out, scale=scale, raw=True, tags=True)
        done.append(sh)
    return done


def main():
    args = sys.argv[1:]
    dry = '--dry-run' in args
    doc, qa_rows = build()
    if dry:
        print('DRY-RUN:', len(doc['nodes']), 'nodes;', len(qa_rows), 'qa rows')
    else:
        os.makedirs(os.path.dirname(OUT_JSON), exist_ok=True)
        with open(OUT_JSON, 'w', encoding='utf-8') as f:
            json.dump(doc, f, ensure_ascii=False, separators=(',', ':'))
        print('wrote', OUT_JSON, 'nodes', len(doc['nodes']))
        if '--no-qa' not in args:
            write_qa(qa_rows, doc)
            print('wrote QA tables:', os.path.join(QA_DIR, 'b4_map.md'), os.path.join(QA_DIR, 'b4_map.csv'),
                  os.path.join(QA_DIR, 'qa_table.md'))
        if '--no-overlays' not in args:
            print('overlays:', ' '.join(map(str, render_all_overlays(doc, qa_rows))))
    rooms = sum(1 for n in doc['nodes'] if n['kind'] == 'room')
    study = sum(1 for n in doc['nodes'] if n['kind'] == 'room' and 'note' in n)
    print(f'ROOMS: total={len(doc["nodes"])} room={rooms} (study={study}) uncertain={len(doc["nodes"]) - rooms}')


if __name__ == '__main__':
    main()
