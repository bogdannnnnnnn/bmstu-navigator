#!/usr/bin/env python3
"""Extract ONLY inventory.json and floor plans (plany_etazhey) from bmstu_chertezhi.zip.

Reads nothing else from the archive (documents and built-in HTML are never opened).
Writes raw plan images into .studio/atlas/raw/{level_id}.{jpg|png} and a sanitized
plan metadata file .studio/atlas/plans_meta.json (no source_url / doc fields).

Usage:
    python extract.py [--zip ../../bmstu_chertezhi.zip] [--out ../../../.studio/atlas]
"""
import argparse
import hashlib
import json
import os
import re
import sys
import zipfile

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, '..', '..', '..'))


def decode_name(info):
    if info.flag_bits & 0x800:
        return info.filename
    try:
        return info.filename.encode('cp437').decode('cp866')
    except Exception:
        return info.filename


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--zip', default=os.path.join(ROOT, 'bmstu_chertezhi.zip'))
    ap.add_argument('--out', default=os.path.join(ROOT, '.studio', 'atlas'))
    args = ap.parse_args()
    raw_dir = os.path.join(args.out, 'raw')
    os.makedirs(raw_dir, exist_ok=True)

    z = zipfile.ZipFile(args.zip)
    plans_entries = [i for i in z.infolist()
                     if '/plany_etazhey/' in i.filename and not i.is_dir()]
    inv_info = None
    for i in z.infolist():
        if decode_name(i).endswith('inventory.json') and i.filename.count('/') == 1:
            inv_info = i
            break
    if inv_info is None:
        sys.exit('inventory.json not found in zip')
    inv = json.loads(z.read(inv_info))
    plans = [it for it in inv.get('items', []) if it.get('kind') == 'plan']
    # sanitize: keep only plan metadata needed for the atlas
    meta = []
    seen = set()
    for it in plans:
        lid = int(it['level_id'])
        assert lid not in seen, f'duplicate level_id {lid}'
        seen.add(lid)
        meta.append({
            'level_id': lid,
            'building_id': int(it['building_id']),
            'block': (it.get('block') or '').strip(),
            'building_name': (it.get('building_name') or '').strip(),
            'address': (it.get('address') or '').strip(),
            'level_name': (it.get('level_name') or '').strip(),
        })
    # index archive entries by level suffix; never trust names, verify suffixes
    by_lid = {}
    for zi in plans_entries:
        name = decode_name(zi)
        m = re.search(r'_id(\d+)\.(jpg|jpeg|png|webp)$', name, re.IGNORECASE)
        if not m:
            continue
        by_lid.setdefault(int(m.group(1)), []).append(zi)

    manifest = []
    for m in meta:
        lid = m['level_id']
        cands = by_lid.get(lid, [])
        if len(cands) != 1:
            raise SystemExit(f'level_id {lid}: expected 1 archive entry, got {len(cands)}')
        zi = cands[0]
        data = z.read(zi)
        if data[:3] == b'\xff\xd8\xff':
            ext = '.jpg'
        elif data[:8] == b'\x89PNG\r\n\x1a\n':
            ext = '.png'
        elif data[:4] == b'RIFF' and data[8:12] == b'WEBP':
            ext = '.webp'
        else:
            raise SystemExit(f'level_id {lid}: unrecognised image signature')
        # remove stale raw files of other extensions
        for e in ('.jpg', '.jpeg', '.png', '.webp'):
            p = os.path.join(raw_dir, f'{lid}{e}')
            if e != ext and os.path.exists(p):
                os.remove(p)
        path = os.path.join(raw_dir, f'{lid}{ext}')
        with open(path, 'wb') as f:
            f.write(data)
        manifest.append({
            'level_id': lid, 'ext': ext, 'bytes': len(data),
            'sha256': hashlib.sha256(data).hexdigest(),
        })
    json.dump(meta, open(os.path.join(args.out, 'plans_meta.json'), 'w'), ensure_ascii=False, indent=1)
    json.dump(manifest, open(os.path.join(args.out, 'raw_manifest.json'), 'w'), ensure_ascii=False, indent=1)
    print(f'extracted {len(meta)} plans, {sum(m["bytes"] for m in manifest)/1e6:.1f} MB -> {raw_dir}')


if __name__ == '__main__':
    main()
