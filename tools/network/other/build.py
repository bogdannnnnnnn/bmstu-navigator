#!/usr/bin/env python3
"""Сборка navigator/public/network/other.json из ручных таблиц data/b*.py.

Запуск из корня проекта:
  .studio/atlas/venv/bin/python navigator/tools/network/other/build.py [--dry-run] [--no-overlays] [--report FILE]

Источник — только ручные таблицы data/bNN.py (SHEETS; координаты в нативных пикселях
листа webp = координаты atlas/index.json w×h, они же координаты resampled raw).
Скрипт ничего не «угадывает»: сериализует перечисленные людьми узлы/рёбра и применяет
политику выпуска (см. POLICY ниже):
  * обычный номер аудитории: aliases = ['ауд. <label>'] (+ '<label><код корпуса>' для
    чисто цифровых номеров известных корпусов Э/М/БМ/К/Х);
  * плановое обозначение помещения (кружки/инвентарные индексы, без подтверждения
    официальной расшифровки): node.notation = 'sheet', БЕЗ aliases «ауд.» и без
    синтетических суффиксов корпуса;
  * исключённые корпуса (b45 — неподтверждённые восьмиугольники): таблица разработчика
    сохраняется, но узлы НЕ выпускаются в other.json до дополнительных доказательств;
    сам корпус на карте кампуса остаётся (site-layout).
Overlay-кадры рендерятся по ОРИГИНАЛАМ .studio/atlas/raw.
"""
import glob
import importlib.util
import json
import os
import re
import sys
from collections import defaultdict

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, '..', '..', '..', '..'))
NAV = os.path.join(ROOT, 'navigator')
ATLAS = os.path.join(NAV, 'public', 'atlas')
OUT_JSON = os.path.join(NAV, 'public', 'network', 'other.json')
OVERLAYS = os.path.join(ROOT, '.studio', 'qa', 'navigator', 'net', 'other', 'overlays')

# ---- ПОЛИТИКА ВЫПУСКА ------------------------------------------------------
# Согласованные внешние вершины улицы (группа street), см. .studio/nav-ref/network.md
EXTERNAL_STREET = {'b:12', 'b:7', 'b:28', 'b:45', 'b:47'}
# Псевдоним-суффикс корпуса по правилам МГТУ (directory.json suffixCodes): только известные корпуса
SUFFIX_CODE = {12: 'э', 7: 'м', 28: 'бм', 29: 'к', 38: 'х'}
# Корпуса, чьи комнаты НЕ выпускаются без дополнительных доказательств (таблица сохраняется).
EXCLUDED_BUILDINGS = {
    45: 'b45: малочитаемые восьмиугольники — инвентарные метки без подтверждения '
        '(engineer/b45/notes.md, final_verify_0.jpg); нужны доп. доказательства. '
        'Корпус 45 остаётся на карте кампуса (site-layout), в other.json его узлов нет.',
}
# Корпуса, где ВСЕ комнаты — чёткие плановые обозначения (кружки/зоны), не номера расписания:
SHEET_ONLY_BUILDINGS = {47, 38}
# Корпус 39: явные префиксы Л/С перед цифрами (лаборатории/спецпомещения) — обычные номера;
# остальные обозначения — notation:'sheet'.
PREFIX_NORMAL_BUILDINGS = {39}
PREFIX_NORMAL_RE = re.compile(r'^[ЛС]\d')
# Корпуса 3, 4, 13: обозначения плана вида '19-23', '20-2', 'а20-1', '33-1' — это НЕ учебные комнаты
# с корпусным суффиксом (через дефис), а плановые индексы помещений → notation:'sheet'.
PLAN_CODE_BUILDINGS = {3, 4, 13}
PLAN_CODE_RE = re.compile(r'^[А-Яа-яA-Za-z]?\d+-\d+(?:\.\d+)*$')
# Корпус 10: низкие вспомогательные номера (1…9, 001…016 с подномерами) — notation:'sheet'.
LOW_AUX_BUILDINGS = {10}
LOW_AUX_RE = re.compile(r'^0*\d{1,2}(?:\.\d+)*$')
NOTATION_SHEET = 'sheet'

BUILDING_NAMES = {
    2: 'МТ-6', 3: 'Э-1 (стр. 19)', 4: 'Э-1 (стр. 20)', 5: 'Сварочный корпус',
    7: 'М · Машиностроение', 8: 'Учебное здание (2-я Бауманская, 7)', 10: 'Учебно-административное',
    11: 'Медицинский центр', 12: 'Э · Энергомашиностроение', 13: 'Мастерская СМ-9',
    14: 'Административный корпус ОЗ', 15: 'Слободской дворец', 17: 'Клубный корпус', 18: 'Стилобат',
    28: 'БМ · Биомед', 29: 'НТС', 37: 'B3 Фанагорийские казармы', 38: 'B1 ХимЛаб', 39: 'B9 ПИШ',
    45: 'B4/B4K Конгресс-холл', 47: 'B2 Квантум Парк',
}
EXIT_TEXT = {
    12: ('Выйдите из корпуса Э на улицу.', 'Войдите в корпус Э с улицы.'),
    7: ('Выйдите из корпуса М на улицу.', 'Войдите в корпус М с улицы.'),
    28: ('Выйдите из корпуса БМ на улицу.', 'Войдите в корпус БМ с улицы.'),
    45: ('Выйдите из корпуса B4 (Конгресс-холл) на улицу.', 'Войдите в корпус B4 (Конгресс-холл) с улицы.'),
    47: ('Выйдите из корпуса B2 (Квантум Парк) на улицу.', 'Войдите в корпус B2 (Квантум Парк) с улицы.'),
}
NUMERIC_RE = re.compile(r'^\d+(?:\.\d+)*$')


def _load_index():
    with open(os.path.join(ATLAS, 'index.json'), encoding='utf-8') as f:
        idx = json.load(f)
    meta = {}
    for b in idx['buildings']:
        for l in b['levels']:
            meta[l['id']] = (b['id'], l)
    return meta


LEVEL_META = _load_index()


def norm_ref(sh, ref):
    """Ссылка на узел: 'c2' -> 'j:<sheet>:c2'; 'j:..' / 's:..' / 'e:..' остаются как есть."""
    if ref is None:
        return None
    ref = str(ref)
    if ':' in ref:
        return ref
    return f'j:{sh}:{ref}'


def room_notation(label, building):
    """'sheet' — плановое обозначение помещения; иначе None (обычный номер аудитории)."""
    label = str(label)
    b = int(building)
    if b in SHEET_ONLY_BUILDINGS:
        return NOTATION_SHEET
    if b in PREFIX_NORMAL_BUILDINGS:
        return None if PREFIX_NORMAL_RE.match(label) else NOTATION_SHEET
    if b in LOW_AUX_BUILDINGS:
        return NOTATION_SHEET if LOW_AUX_RE.match(label) else None
    if b in PLAN_CODE_BUILDINGS and PLAN_CODE_RE.match(label):
        return NOTATION_SHEET
    return None


def room_aliases(label, building):
    """Псевдонимы ТОЛЬКО обычного номера: 'ауд. X' (+ 'Xэ/Xм/Xбм/Xк/Xх' для чисто цифровых)."""
    label = str(label)
    out = [f'ауд. {label}']
    code = SUFFIX_CODE.get(int(building))
    if code and NUMERIC_RE.match(label):
        out.append(f'{label}{code}')
    return out


LOAD_ISSUES = []


def table_files():
    """Все таблицы data/b*.py (автоматический выбор, без ручных списков)."""
    return sorted(glob.glob(os.path.join(HERE, 'data', 'b*.py')))


def load_sheets():
    """Загрузить ВСЕ data/b*.py. Ни один файл/лист не пропускается молча: проблемы копятся в LOAD_ISSUES."""
    global LOAD_ISSUES
    LOAD_ISSUES = []
    sheets = []
    for path in table_files():
        name = os.path.basename(path)[:-3]
        spec = importlib.util.spec_from_file_location(name, path)
        mod = importlib.util.module_from_spec(spec)
        try:
            spec.loader.exec_module(mod)
        except Exception as e:  # фиксируем, но не прячем
            msg = f'{name}: не загружена ({type(e).__name__}: {e})'
            LOAD_ISSUES.append({'file': name, 'error': msg})
            print('  ! ' + msg, file=sys.stderr)
            continue
        if not hasattr(mod, 'SHEETS'):
            msg = f'{name}: нет SHEETS'
            LOAD_ISSUES.append({'file': name, 'error': msg})
            print('  ! ' + msg, file=sys.stderr)
            continue
        mod_building = getattr(mod, 'BUILDING', None)
        raw_sheets = list(getattr(mod, 'SHEETS', []) or [])
        if not raw_sheets:
            msg = f'{name}: пустой SHEETS (таблица ещё не заполнена?)'
            LOAD_ISSUES.append({'file': name, 'error': msg})
            print('  ! ' + msg, file=sys.stderr)
        for s in raw_sheets:
            s = dict(s)
            sh = int(s['sheet'])
            if sh not in LEVEL_META:
                msg = f'{name}: лист {sh} отсутствует в atlas/index.json'
                LOAD_ISSUES.append({'file': name, 'sheet': sh, 'error': msg})
                print('  ! ' + msg, file=sys.stderr)
                continue
            if s.get('building') is None:
                s['building'] = mod_building
            if s.get('building') is None:
                s['building'] = LEVEL_META[sh][0]
            s['building'] = int(s['building'])
            if s.get('floor') is None:
                s['floor'] = LEVEL_META[sh][1]['label']
            s['sheet'] = sh
            s['_src'] = name
            sheets.append(s)
    return sheets


def collect_excluded(sheets):
    """Узлы, которые НЕ выпускаются в other.json (с причинами). Таблицы не меняются."""
    out = []
    for s in sheets:
        bld = int(s['building'])
        if bld not in EXCLUDED_BUILDINGS:
            continue
        reason = EXCLUDED_BUILDINGS[bld]
        sh = int(s['sheet'])
        for rec in s.get('rooms', []) or []:
            out.append({'id': f'p:{sh}:{rec[0]}', 'sheet': sh, 'building': bld,
                        'label': str(rec[0]), 'src': s.get('_src'), 'reason': reason})
        for rec in s.get('junctions', []) or []:
            out.append({'id': f'j:{sh}:{rec[0]}', 'sheet': sh, 'building': bld,
                        'label': rec[0], 'src': s.get('_src'), 'reason': reason})
    return out


def build(sheets):
    nodes, edges = [], []
    for s in sheets:
        sh = int(s['sheet'])
        fl = s.get('floor')
        bld = int(s['building'])
        if bld in EXCLUDED_BUILDINGS:
            # политика: корпус исключён из публикации до доп. доказательств (см. collect_excluded)
            continue

        def add(n):
            nodes.append(n)

        for key, x, y in s.get('junctions', []) or []:
            add({'id': f'j:{sh}:{key}', 'sheet': sh, 'floor': fl, 'point': [x, y], 'kind': 'junction'})
        for rec in s.get('stairs', []) or []:
            key, x, y, label = rec[0], rec[1], rec[2], rec[3]
            jkey = rec[4] if len(rec) > 4 else None
            via = rec[5] if len(rec) > 5 else None
            add({'id': f's:{sh}:{key}', 'sheet': sh, 'floor': fl, 'point': [x, y], 'kind': 'stairs',
                 'label': label, 'building': bld})
            if jkey:
                e = {'a': f's:{sh}:{key}', 'b': norm_ref(sh, jkey), 'kind': 'walk'}
                if via:
                    e['via'] = [list(p) for p in via]
                edges.append(e)
        for rec in s.get('entrances', []) or []:
            key, x, y, label = rec[0], rec[1], rec[2], rec[3]
            jkey = rec[4] if len(rec) > 4 else None
            via = rec[5] if len(rec) > 5 else None
            targets = rec[6] if len(rec) > 6 else []
            add({'id': f'e:{sh}:{key}', 'sheet': sh, 'floor': fl, 'point': [x, y], 'kind': 'entrance',
                 'label': label, 'building': bld})
            if jkey:
                e = {'a': f'e:{sh}:{key}', 'b': norm_ref(sh, jkey), 'kind': 'walk'}
                if via:
                    e['via'] = [list(p) for p in via]
                edges.append(e)
            for t in targets:
                t2 = t[0] if isinstance(t, (tuple, list)) else t
                txt, back = EXIT_TEXT.get(bld, (f'Выйдите из корпуса {bld} на улицу.', f'Войдите в корпус {bld} с улицы.'))
                edges.append({'a': f'e:{sh}:{key}', 'b': t2, 'kind': 'exit', 'text': txt, 'back': back})
        for rec in s.get('lifts', []) or []:
            key, x, y, label = rec[0], rec[1], rec[2], rec[3]
            jkey = rec[4] if len(rec) > 4 else None
            add({'id': f'l:{sh}:{key}', 'sheet': sh, 'floor': fl, 'point': [x, y], 'kind': 'lift',
                 'label': label, 'building': bld})
            if jkey:
                edges.append({'a': f'l:{sh}:{key}', 'b': norm_ref(sh, jkey), 'kind': 'walk'})
        for rec in s.get('rooms', []) or []:
            label, cx, cy = str(rec[0]), rec[1], rec[2]
            door = rec[3] if len(rec) > 3 else None
            jkey = rec[4] if len(rec) > 4 else None
            via = rec[5] if len(rec) > 5 else None
            nid = f'p:{sh}:{label}'
            notation = room_notation(label, bld)
            node = {'id': nid, 'sheet': sh, 'floor': fl, 'kind': 'room', 'label': label, 'building': bld}
            if notation == NOTATION_SHEET:
                node['notation'] = NOTATION_SHEET
                # без aliases «ауд.» и без синтетических суффиксов корпуса
            else:
                node['aliases'] = room_aliases(label, bld)
            if door:
                node['point'] = [door[0], door[1]]
                node['center'] = [cx, cy]
                node['access'] = 'door'
                if jkey is not None:
                    e = {'a': nid, 'b': norm_ref(sh, jkey), 'kind': 'walk'}
                    if via:
                        e['via'] = [list(p) for p in via]
                    edges.append(e)
            else:
                node['point'] = [cx, cy]
                node['center'] = [cx, cy]
                node['access'] = 'plan'
            add(node)
        for rec in s.get('corridors', []) or []:
            a, b = rec[0], rec[1]
            via = rec[2] if len(rec) > 2 else None
            e = {'a': norm_ref(sh, a), 'b': norm_ref(sh, b), 'kind': 'walk'}
            if via:
                e['via'] = [list(p) for p in via]
            edges.append(e)
        for e in s.get('edges', []) or []:
            edges.append(dict(e))
    return {'nodes': nodes, 'edges': edges}


def policy_stats(sheets, doc=None):
    if doc is None:
        doc = build(sheets)
    excluded = collect_excluded(sheets)
    normal = defaultdict(list)
    sheet_notes = defaultdict(list)
    for n in doc['nodes']:
        if n.get('kind') != 'room':
            continue
        if n.get('notation') == NOTATION_SHEET:
            sheet_notes[n['building']].append(n['id'])
        else:
            normal[n['building']].append(n['id'])
    return normal, sheet_notes, excluded


def policy_report_text(sheets, doc=None):
    if doc is None:
        doc = build(sheets)
    normal, sheet_notes, excluded = policy_stats(sheets, doc)
    lines = []
    lines.append('# other · политика выпуска узлов\n')
    lines.append('## Обычные номера аудиторий (aliases «ауд. …» + суффикс корпуса для цифровых)\n')
    total_normal = 0
    for b in sorted(normal):
        ids = normal[b]
        total_normal += len(ids)
        lines.append(f'- b{b} ({BUILDING_NAMES.get(b, "")}): {len(ids)} — {", ".join(ids)}')
    lines.append(f'\nИтого обычных номеров: {total_normal}\n')
    lines.append('## notation:\'sheet\' (плановые обозначения помещений; без «ауд.» и без суффиксов корпуса)\n')
    total_sheet = 0
    for b in sorted(sheet_notes):
        ids = sheet_notes[b]
        total_sheet += len(ids)
        lines.append(f'- b{b} ({BUILDING_NAMES.get(b, "")}): {len(ids)} — {", ".join(ids)}')
    lines.append(f'\nИтого notation:\'sheet\': {total_sheet}\n')
    lines.append('## Исключённые узлы (НЕ выпущены в public/network/other.json)\n')
    if not excluded:
        lines.append('- нет')
    for b in sorted({e['building'] for e in excluded}):
        ids = [e['id'] for e in excluded if e['building'] == b]
        lines.append(f'- b{b} ({BUILDING_NAMES.get(b, "")}): {len(ids)} узлов; причина: {EXCLUDED_BUILDINGS[b]}')
        lines.append(f'  IDs: {", ".join(ids)}')
    lines.append('\n## Итог\n')
    lines.append(f'- узлов всего в other.json: {len(doc["nodes"])}, рёбер: {len(doc["edges"])}')
    lines.append(f'- обычных комнат: {total_normal}, notation:\'sheet\': {total_sheet}, исключено: {len(excluded)}')
    return '\n'.join(lines) + '\n'


def render_overlays(doc, sheets):
    sys.path.insert(0, HERE)
    from render_overlay import render
    os.makedirs(OVERLAYS, exist_ok=True)
    done = []
    seen = set()
    for s in sheets:
        sh = int(s['sheet'])
        if sh in seen:
            continue
        if not any(n.get('sheet') == sh for n in doc['nodes']):
            continue
        seen.add(sh)
        _, meta = LEVEL_META[sh]
        w = meta['w']
        scale = min(0.62, 1500.0 / w)
        out = os.path.join(OVERLAYS, f'ov_{sh}.jpg')
        render(OUT_JSON, sh, out, scale=scale, raw=True, doc=doc)
        done.append(sh)
    return done


def main():
    args = sys.argv[1:]
    dry = '--dry-run' in args
    report_path = None
    if '--report' in args:
        i = args.index('--report')
        report_path = args[i + 1] if i + 1 < len(args) else os.path.join(
            ROOT, '.studio', 'qa', 'navigator', 'net', 'other', 'POLICY_REPORT.md')

    sheets = load_sheets()
    doc = build(sheets)
    normal, sheet_notes, excluded = policy_stats(sheets, doc)
    if dry:
        print('DRY-RUN (public/network/other.json и overlays не изменяются)')
    else:
        os.makedirs(os.path.dirname(OUT_JSON), exist_ok=True)
        with open(OUT_JSON, 'w', encoding='utf-8') as f:
            json.dump(doc, f, ensure_ascii=False, separators=(',', ':'))
        print('wrote', OUT_JSON, 'nodes', len(doc['nodes']), 'edges', len(doc['edges']),
              'tables:', ' '.join(sorted({s['_src'] for s in sheets})))
        if '--no-overlays' not in args:
            done = render_overlays(doc, sheets)
            print('overlays:', ' '.join(map(str, done)))
    print('POLICY: normal=%d sheet=%d excluded=%d' % (
        sum(len(v) for v in normal.values()), sum(len(v) for v in sheet_notes.values()), len(excluded)))
    for b in sorted(set(normal) | set(sheet_notes)):
        print(f"  b{b} {BUILDING_NAMES.get(b, '')}: normal={len(normal.get(b, []))} sheet={len(sheet_notes.get(b, []))}")
    for b in sorted({e['building'] for e in excluded}):
        ids = [e['id'] for e in excluded if e['building'] == b]
        print(f"  b{b} EXCLUDED: {len(ids)} узлов (таблица {sorted({e['src'] for e in excluded if e['building'] == b})} сохранена)")
    if report_path:
        txt = policy_report_text(sheets, doc)
        os.makedirs(os.path.dirname(os.path.abspath(report_path)), exist_ok=True)
        with open(report_path, 'w', encoding='utf-8') as f:
            f.write(txt)
        print('report:', report_path)


if __name__ == '__main__':
    main()
