#!/usr/bin/env python3
"""Overlay renderer for the `rooms` layer (navigator/public/network/rooms.json).

Usage:
  .studio/atlas/venv/bin/python navigator/tools/network/rooms/render.py NETWORK.json SHEET OUT.jpg [scale=0.6] [crop x0,y0,x1,y1] [--webp] [--no-tags]

Source of truth is the RAW scan (.studio/atlas/raw/<sheet>) resampled to the atlas sheet
coordinates (navigator/public/atlas/index.json), unless --webp is passed.
- labeled plan rooms (`kind:"room"`, `notation:"sheet"`) — red dot/ring + label;
- uncertain rooms (`kind:"poi"`, `uncertain:true`) — violet ring + index + caption «?»;
- service nodes (`junction`, etc.) — blue dot.
"""
import json
import os
import sys

from PIL import Image, ImageDraw, ImageFont

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, '..', '..', '..', '..'))
ATLAS = os.path.join(ROOT, 'navigator', 'public', 'atlas')
RAW = os.path.join(ROOT, '.studio', 'atlas', 'raw')


def load_meta():
    with open(os.path.join(ATLAS, 'index.json'), encoding='utf-8') as f:
        idx = json.load(f)
    meta = {}
    for b in idx['buildings']:
        for l in b['levels']:
            meta[l['id']] = {'building': b['id'], 'w': l['w'], 'h': l['h'], 'label': l['label'], 'crop': l.get('crop')}
    return meta


def resampled_raw(sheet):
    meta = load_meta()[sheet]
    path = None
    for ext in ('jpg', 'png'):
        p = os.path.join(RAW, f'{sheet}.{ext}')
        if os.path.exists(p):
            path = p
            break
    if path is None:
        raise FileNotFoundError(f'raw for sheet {sheet}')
    im = Image.open(path)
    if im.mode in ('RGBA', 'LA', 'P'):
        im = im.convert('RGBA')
        bg = Image.new('RGBA', im.size, (255, 255, 255, 255))
        im = Image.alpha_composite(bg, im).convert('RGB')
    else:
        im = im.convert('RGB')
    crop = meta['crop'] or [0, 0, im.width, im.height]
    x0, y0, x1, y1 = crop
    w, h = meta['w'], meta['h']
    if (x0, y0, x1, y1) == (0, 0, w, h) and im.size == (w, h):
        return im
    sx = (x1 - x0) / w
    sy = (y1 - y0) / h
    return im.transform((w, h), Image.AFFINE, (sx, 0, x0, 0, sy, y0), resample=Image.BICUBIC)


def _font(size, bold=False):
    for p in ('/System/Library/Fonts/Supplemental/Arial Bold.ttf' if bold else '/System/Library/Fonts/Supplemental/Arial.ttf',
              '/System/Library/Fonts/Helvetica.ttc'):
        try:
            return ImageFont.truetype(p, size)
        except Exception:
            continue
    return ImageFont.load_default()


def render(doc, sheet, out, scale=0.6, crop=None, raw=True, tags=True, points=None):
    """Render nodes of `sheet` from `doc` onto the sheet (raw scan by default).

    `points` — optional list of (x, y, text, color) extra debug marks.
    """
    nodes = [n for n in doc['nodes'] if n.get('sheet') == sheet]
    im = resampled_raw(sheet).convert('RGB') if raw else Image.open(
        os.path.join(ATLAS, f'{sheet}.webp')).convert('RGB')
    w, h = im.size
    x0, y0, x1, y1 = crop if crop else (0, 0, w, h)
    x0 = max(0.0, x0); y0 = max(0.0, y0); x1 = min(float(w), x1); y1 = min(float(h), y1)
    im = im.crop((int(x0), int(y0), int(x1), int(y1)))
    im = im.resize((max(1, int(im.width * scale)), max(1, int(im.height * scale))), Image.LANCZOS).convert('RGBA')
    ov = Image.new('RGBA', im.size, (0, 0, 0, 0))
    d = ImageDraw.Draw(ov)
    f_small = _font(11, bold=True)
    f_label = _font(12, bold=False)
    n_lbl = 0

    def P(pt):
        return ((pt[0] - x0) * scale, (pt[1] - y0) * scale)

    if points:
        for x, y, txt, col in points:
            px, py = P((x, y))
            d.ellipse([px - 3, py - 3, px + 3, py + 3], outline=col, width=2)
            if txt:
                d.text((px + 5, py - 12), txt, fill=col, font=f_small)

    uncertain_i = 0
    for n in nodes:
        if not isinstance(n.get('point'), list) or len(n['point']) != 2:
            continue
        x, y = P(n['point'])
        kind = n.get('kind')
        if kind == 'poi' and n.get('uncertain'):
            uncertain_i += 1
            r = 5
            d.ellipse([x - r, y - r, x + r, y + r], fill=(110, 0, 180, 60), outline=(110, 0, 180, 255), width=2)
            d.line([(x - 2, y), (x + 2, y)], fill=(110, 0, 180, 255), width=1)
            if tags:
                t = str(n.get('_tag') or uncertain_i)
                bb = d.textbbox((x + 6, y - 13), t, font=f_small)
                d.rectangle([bb[0] - 1, bb[1] - 1, bb[2] + 1, bb[3] + 1], fill=(255, 255, 255, 215))
                d.text((x + 6, y - 13), t, fill=(80, 0, 140, 255), font=f_small)
        elif kind == 'room':
            n_lbl += 1
            r = 5
            d.ellipse([x - r, y - r, x + r, y + r], fill=(220, 0, 0, 200), outline=(255, 255, 255, 255), width=1)
            if tags:
                t = str(n.get('label') or n.get('id'))
                if n.get('access') == 'plan':
                    tx, ty = x + 7, y - 7
                else:
                    tx, ty = x + 7, y - 7
                bb = d.textbbox((tx, ty), t, font=f_label)
                d.rectangle([bb[0] - 1, bb[1] - 1, bb[2] + 1, bb[3] + 1], fill=(255, 255, 255, 225))
                d.text((tx, ty), t, fill=(150, 0, 0, 255), font=f_label)
        else:
            r = 4
            d.ellipse([x - r, y - r, x + r, y + r], fill=(0, 120, 200, 255), outline=(255, 255, 255, 255), width=1)

    out_im = Image.alpha_composite(im, ov).convert('RGB')
    os.makedirs(os.path.dirname(os.path.abspath(out)), exist_ok=True)
    out_im.save(out, quality=90)
    return out, {'sheet': sheet, 'rooms': n_lbl, 'uncertain': uncertain_i}


def main():
    args = [a for a in sys.argv[1:] if not a.startswith('--')]
    flags = {a for a in sys.argv[1:] if a.startswith('--')}
    network, sheet, out = args[0], int(args[1]), args[2]
    scale = float(args[3]) if len(args) > 3 else 0.6
    crop = None
    raw = True
    if len(args) > 5 and args[4] == 'crop':
        crop = tuple(float(v) for v in args[5].split(','))
    if '--webp' in flags:
        raw = False
    with open(network, encoding='utf-8') as f:
        doc = json.load(f)
    p, info = render(doc, sheet, out, scale=scale, crop=crop, raw=raw, tags='--no-tags' not in flags)
    print('saved', p, info)


if __name__ == '__main__':
    main()
