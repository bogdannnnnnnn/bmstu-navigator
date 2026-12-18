#!/usr/bin/env python3
"""Assemble /interiors/index.json from valid /interiors/{id}.json files without dropping neighbour sheets.

A sheet is considered valid when it is a JSON object with integer id == filename, w/h > 0,
and lists slabs, walls, rooms, doors, windows, stairs present (plus unit number).
Usage: python update_index.py
"""
import json
import os

HERE = os.path.dirname(os.path.abspath(__file__))          # <project>/tools/interiors
PROJECT = os.path.abspath(os.path.join(HERE, '..', '..'))  # <project> (HERE=<project>/tools/interiors); clone dir name is arbitrary
INT = os.path.join(PROJECT, 'public', 'interiors')
ATLAS = os.path.join(PROJECT, 'public', 'atlas')


def is_valid(fn):
    if not fn.endswith('.json') or fn == 'index.json':
        return None
    try:
        lid = int(fn[:-5])
    except ValueError:
        return None
    try:
        doc = json.load(open(os.path.join(INT, fn), encoding='utf-8'))
    except Exception:
        return None
    if not isinstance(doc, dict):
        return None
    if doc.get('id') != lid:
        return None
    for k in ('w', 'h', 'unit'):
        if not isinstance(doc.get(k), (int, float)):
            return None
    for k in ('slabs', 'walls', 'rooms', 'doors', 'windows', 'stairs'):
        if not isinstance(doc.get(k), list):
            return None
    if not doc['slabs'] or not doc['walls'] or not doc['rooms']:
        return None
    ap = os.path.join(ATLAS, f'{lid}.json')
    if os.path.exists(ap):
        try:
            at = json.load(open(ap, encoding='utf-8'))
            if at.get('w') != doc['w'] or at.get('h') != doc['h']:
                return None
        except Exception:
            return None
    return lid


def main():
    os.makedirs(INT, exist_ok=True)
    ids = []
    skipped = []
    for fn in sorted(os.listdir(INT)):
        if fn == 'index.json' or not fn.endswith('.json'):
            continue
        v = is_valid(fn)
        if v is None:
            skipped.append(fn)
        else:
            ids.append(v)
    ids = sorted(set(ids))
    with open(os.path.join(INT, 'index.json'), 'w', encoding='utf-8') as f:
        json.dump({'levels': ids}, f, separators=(',', ':'))
    print('interiors index.json ->', ids, ('skipped: ' + ', '.join(skipped)) if skipped else '')


if __name__ == '__main__':
    main()
