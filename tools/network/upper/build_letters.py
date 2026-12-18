#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Обновление public/network/letters.json под новые комнаты листа 120 (слой upper).

Что делает (идемпотентно, 501 пара ЛКС и источники не меняются):
  * 8 прежних floorOnly `l:22:<номер>` (300аю, 306ю, 309ю, 329ю, 330аю, 331ю, 333ю, 335ю)
    теперь закрыты настоящими комнатами upper (лист 120, 3 этаж): удаляем их из
    `floorOnly[]` и `nodes[]`, добавляем в `inlineMatched[]` (как 600а.1ю/600аю листа 123);
  * `330аю` — пара ЛКС для комнаты с подписью «330юа» (id `l:22:330аю`): в inlineMatched
    room=330аю, displayLabel=330юа; самостоятельной комнаты 330аю нет;
  * `300а.2ю` остаётся floorOnly (на плане листа 120 такой комнаты нет);
  * пересчитываем счетчики schedule: matchedExistingInline, matchedOnPlan, floorOnly.

Запуск: python3 navigator/tools/network/upper/build_letters.py
"""
import json
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
NAV = os.path.dirname(os.path.dirname(os.path.dirname(HERE)))  # корень repo navigator/
UPPER = os.path.join(NAV, 'public', 'network', 'upper.json')
LETTERS = os.path.join(NAV, 'public', 'network', 'letters.json')
VERSION = '2026-12-19.1'
UPDATED = '2026-12-19'

INLINE_120_NOTE = ('Существующая комната слоя upper (лист 120, 3 этаж, корпус 22); '
                   'расписание закреплено на ней, floorOnly не создаётся.')
INLINE_120_NOTE_VARIANT = ('Существующая комната слоя upper (лист 120, 3 этаж, корпус 22): подпись на плане '
                           '«330юа», в ЛКС пара записана как «330аю» (одно и то же помещение, не дубль); '
                           'расписание закреплено на комнате l:22:330аю, floorOnly не создаётся.')


def load(path):
    with open(path, encoding='utf-8') as f:
        return json.load(f)


def inline_120_from_upper(upper, schedule_pairs):
    pairs_by_key = {(p['building'], p['room']): p for p in schedule_pairs}
    out = []
    for n in upper['nodes']:
        nid = n.get('id', '')
        if n.get('sheet') != 120 or not nid.startswith('l:22:'):
            continue
        room = nid.split(':', 2)[2]
        pair = pairs_by_key.get((22, room))
        if pair is None:
            raise ValueError(f'upper: для {nid} нет пары ЛКС 22:{room}')
        if n.get('label') != room and not (room == '330аю' and n.get('label') == '330юа'):
            raise ValueError(f'upper: {nid} подпись {n.get("label")!r} не совпадает с парой ЛКС {room!r}')
        out.append({
            'room': room,
            'building': 22,
            'sheet': 120,
            'layer': 'upper',
            'id': nid,
            'displayLabel': n.get('label'),
            'count': pair['count'],
            'floor': 3,
            'note': INLINE_120_NOTE_VARIANT if room == '330аю' else INLINE_120_NOTE,
        })
    out.sort(key=lambda e: e['room'])
    return out


def build(upper=None, base=None):
    upper = upper if upper is not None else load(UPPER)
    base = base if base is not None else load(LETTERS)
    doc = json.loads(json.dumps(base, ensure_ascii=False))  # копия без мутаций входа
    pairs = doc['schedule']['pairs']
    if len(pairs) != 501:
        raise ValueError(f'letters: ожидалось 501 пара ЛКС, в файле {len(pairs)}')

    inline_120 = inline_120_from_upper(upper, pairs)
    if len(inline_120) != 8:
        raise ValueError(f'upper: ожидалось 8 комнат l:22:* на листе 120, найдено {len(inline_120)}')
    inline_123 = [e for e in base.get('inlineMatched', []) if e.get('sheet') != 120]
    if len(inline_123) != 2:
        raise ValueError(f'letters: ожидалось 2 inline-комнаты листа 123, найдено {len(inline_123)}')
    inline = inline_120 + inline_123
    drop_ids = {e['id'] for e in inline_120}

    base_fo_ids = {f['id'] for f in base['floorOnly']}
    already_inline = {e['id'] for e in base.get('inlineMatched', []) if e.get('sheet') == 120}
    present_drop = drop_ids & base_fo_ids
    for nid in sorted(drop_ids - present_drop):
        if nid not in already_inline:
            raise ValueError(f'letters: inline-комната {nid} не найдена ни в floorOnly, ни в inlineMatched')
    floor_only = [f for f in base['floorOnly'] if f['id'] not in drop_ids]
    nodes = [n for n in base['nodes'] if n['id'] not in drop_ids]
    if {f['id'] for f in floor_only} != {n['id'] for n in nodes}:
        raise ValueError('letters: nodes и floorOnly разошлись после удаления inline-комнат')
    if len(floor_only) != len(base['floorOnly']) - len(present_drop):
        raise ValueError('letters: часть inline-комнат отсутствовала в floorOnly')

    doc['inlineMatched'] = inline
    doc['floorOnly'] = floor_only
    doc['nodes'] = nodes
    sch = doc['schedule']
    sch['matchedExistingInline'] = len(inline)
    sch['matchedOnPlan'] = (sch['matchedBasePlan'] + sch['matchedRoomsLayer'] +
                            sch['matchedPalaceLayer'] + sch['matchedExistingInline'])
    sch['floorOnly'] = len(floor_only)
    if (sch['matchedOnPlan'] + sch['floorOnly'] != sch['distinctRoomBuildingPairs']):
        raise ValueError('letters: баланс 501 нарушен')
    doc['version'] = VERSION
    doc['updated'] = UPDATED

    # Пояснение для 8 inline-комнат листа 120 (заменяем прежнюю запись при повторной сборке).
    unresolved = [u for u in doc.get('unresolved', []) if u.get('id') != 'inline-120-upper']
    unresolved.append({
        'id': 'inline-120-upper',
        'topic': 'Южное крыло 22/120: 8 комнат листа 120 (upper)',
        'question': ('На листе 120 появились именованные комнаты upper: l:22:300аю, l:22:306ю, l:22:309ю, '
                     'l:22:329ю, l:22:330аю (подпись 330юа), l:22:331ю, l:22:333ю, l:22:335ю; прежние floorOnly '
                     'их дублировали.'),
        'status': 'inline-matched',
        'rule': ('floorOnly удалены; расписание закреплено на комнатах upper (scheduleSource buildingId 22). '
                 '330юа — подпись плана, 330аю — вариант написания из ЛКС для той же комнаты l:22:330аю, '
                 'не вторая комната; поиск по «330аю» ведёт на неё. 300а.2ю на плане отсутствует — '
                 'остаётся floorOnly (строго только этаж).'),
    })
    doc['unresolved'] = unresolved

    # Контроль: все 9 пар 22:120 учтены ровно один раз (8 inline + 300а.2ю floorOnly).
    fo_keys = {(f.get('scheduleBuildingId') if f.get('scheduleBuildingId') is not None else f.get('building'), f['room'])
               for f in floor_only}
    in_keys = {(e['building'], e['room']) for e in inline}
    pairs_22_120 = sorted(p['room'] for p in pairs if p['building'] == 22 and p['room'].startswith('3'))
    expect_22_120 = ['300а.2ю', '300аю', '306ю', '309ю', '329ю', '330аю', '331ю', '333ю', '335ю']
    if pairs_22_120 != expect_22_120:
        raise ValueError(f'letters: изменился состав пар 22:120: {pairs_22_120}')
    for room in expect_22_120:
        key = (22, room)
        buckets = [key in fo_keys, key in in_keys]
        if sum(buckets) != 1:
            raise ValueError(f'letters: пара 22:{room} должна быть ровно в одном месте (floorOnly/inline)')
    if (22, '300а.2ю') not in fo_keys:
        raise ValueError('letters: 300а.2ю должно остаться floorOnly')
    return doc


def main():
    doc = build()
    with open(LETTERS, 'w', encoding='utf-8') as f:
        json.dump(doc, f, ensure_ascii=False, indent=1)
        f.write('\n')
    sch = doc['schedule']
    print('wrote', LETTERS, 'pairs', len(sch['pairs']),
          'inlineMatched', len(doc['inlineMatched']),
          'floorOnly', sch['floorOnly'], 'matchedOnPlan', sch['matchedOnPlan'])
    return doc


if __name__ == '__main__':
    main()
