#!/usr/bin/env python3
"""south120/render_preview.py — preview of the assembled sheet 120 purely from public JSON data.
Usage: python render_preview.py <doc.json> [out_dir]
Renders colour + neutral full previews, crops, SVG and copies of QA evidence.
"""
import json
import math
import os
import sys

from PIL import Image, ImageDraw, ImageFont

W, H = 4096, 3512

COL = {
    'bg': (252, 253, 255),
    'slab': (236, 240, 245),
    'room': (250, 251, 253),
    'aux': (240, 243, 247),
    'free': (226, 238, 252),
    'stair_fill': (246, 239, 227),
    'wall': (49, 70, 92),          # #31465C
    'wall_thin': (82, 101, 121),   # #526579
    'glass_fill': (234, 246, 252), # #BADFF2 light
    'glass_line': (86, 150, 186),
    'sill': (200, 135, 60),        # #C8873C
    'jamb': (32, 51, 68),
    'step': (140, 124, 100),
    'arrow': (49, 70, 92),
    'detail': (137, 150, 166),
    'marker': (24, 92, 190),
    'marker_text': (20, 64, 132),
    'text': (60, 76, 94),
}

NEUTRAL = {
    'bg': (255, 255, 255),
    'slab': (250, 250, 250),
    'room': (255, 255, 255),
    'aux': (249, 249, 249),
    'free': (255, 255, 255),
    'stair_fill': (250, 250, 250),
    'wall': (74, 82, 92),
    'wall_thin': (110, 118, 128),
    'glass_fill': (255, 255, 255),
    'glass_line': (150, 160, 170),
    'sill': (196, 172, 140),
    'jamb': (90, 98, 108),
    'step': (150, 150, 150),
    'arrow': (100, 108, 118),
    'detail': (170, 176, 184),
    'marker': (90, 100, 112),
    'marker_text': (90, 100, 112),
    'text': (100, 108, 118),
}


def _font(size):
    try:
        return ImageFont.truetype('/System/Library/Fonts/Supplemental/Arial.ttf', size)
    except Exception:
        try:
            return ImageFont.load_default(size=size)
        except Exception:
            return ImageFont.load_default()


def _opening_index(doc):
    out = []
    for op in (doc.get('details') or {}).get('openings', []) or []:
        try:
            out.append((op['center'][0], op['center'][1], op['width'], op['thickness'], op['kind']))
        except Exception:
            pass
    return out


def _find_thickness(idx, seg, kind):
    cx, cy = (seg[0] + seg[2]) / 2.0, (seg[1] + seg[3]) / 2.0
    L = math.hypot(seg[2] - seg[0], seg[3] - seg[1])
    best = None
    for ox, oy, w, t, k in idx:
        if k != kind:
            continue
        d = math.hypot(ox - cx, oy - cy) + abs(w - L) * 0.25
        if best is None or d < best[0]:
            best = (d, t)
    if best is not None and best[0] < 6.0:
        return best[1]
    return 12.0


class Canvas:
    def __init__(self, doc, box, scale, mode='color', labels=True, title=None):
        self.doc = doc
        self.box = box
        self.s = scale
        self.labels = labels
        self.title = title
        self.c = COL if mode == 'color' else NEUTRAL
        x0, y0, x1, y1 = box
        self.w = int(math.ceil((x1 - x0) * scale))
        self.h = int(math.ceil((y1 - y0) * scale))
        self.im = Image.new('RGB', (self.w, self.h), self.c['bg'])
        self.d = ImageDraw.Draw(self.im)
        self.oidx = _opening_index(doc)

    def pt(self, p):
        return ((p[0] - self.box[0]) * self.s, (p[1] - self.box[1]) * self.s)

    def pts(self, poly):
        return [self.pt(p) for p in poly]

    def poly(self, poly, fill=None, outline=None, width=1):
        if len(poly) < 3:
            return
        pts = self.pts(poly)
        if fill is not None:
            self.d.polygon(pts, fill=fill)
        if outline is not None:
            self.d.line(pts + [pts[0]], fill=outline, width=max(1, int(round(width))), joint='curve')

    def line(self, a, b, fill, width=1.0):
        self.d.line([self.pt(a), self.pt(b)], fill=fill, width=max(1, int(round(width * max(0.8, self.s)))))

    def circle(self, c, r, fill=None, outline=None, width=1.0):
        x, y = self.pt(c)
        rr = r * self.s
        self.d.ellipse([x - rr, y - rr, x + rr, y + rr], fill=fill, outline=outline, width=max(1, int(round(width))))

    def text(self, p, txt, fill, size, anchor='mm'):
        x, y = self.pt(p)
        self.d.text((x, y), txt, fill=fill, font=_font(max(8, int(size))), anchor=anchor)

    def render(self):
        doc, c, s = self.doc, self.c, self.s
        wmax = max(1, int(round(1.0 * max(0.8, s))))
        # 1. slab
        for p in doc.get('slabs', []):
            self.poly(p, fill=c['slab'])
        # 2. free floor
        for f in doc.get('free', []):
            self.poly(f['polygon'], fill=c['free'])
        # 3. rooms (numbered + aux)
        for r in doc.get('rooms', []):
            nid = r.get('nodeId')
            role = r.get('role', 'room')
            if nid:
                fill = c['room']
                if role == 'tambour':
                    fill = (244, 248, 252) if c is COL else (252, 252, 252)
            else:
                fill = c['aux']
            self.poly(r['polygon'], fill=fill)
        # 4. stairs fill
        for st in doc.get('stairs', []):
            self.poly(st['polygon'], fill=c['stair_fill'])
        # 5. secondary details (fills) before walls
        det = doc.get('details') or {}
        for key in ('cabinets', 'columns', 'pylons', 'shafts', 'risalits'):
            for it in det.get(key, []) or []:
                poly = None
                if isinstance(it, dict):
                    poly = it.get('polygon') or it.get('outer')
                elif isinstance(it, list) and it and isinstance(it[0], (list, tuple)):
                    poly = it
                if poly and len(poly) >= 3:
                    self.poly(poly, fill=c['detail'] if key in ('cabinets',) else None,
                              outline=c['wall_thin'] if key in ('cabinets',) else c['detail'], width=1.0)
        # cubicles: dict list with polygon
        for it in det.get('cubicles', []) or []:
            if isinstance(it, dict) and it.get('polygon'):
                self.poly(it['polygon'], outline=c['detail'], width=1.0)
        # 6. walls
        for p in doc.get('walls', []):
            self.poly(p, fill=c['wall'], outline=c['wall'], width=0.6)
        # rounded facade pylons are exported as real wall polygons (drawn above) — no second pass here
        for col in det.get('columns', []) or []:
            if isinstance(col, dict) and col.get('center'):
                self.circle(col['center'], col.get('r', 8), fill=c['wall'])
        # 7. detail lines
        for key in ('cubicle_lines', 'steps_short', 'taper_jamb', 'detail_lines'):
            for ln in det.get(key, []) or []:
                if isinstance(ln, dict):
                    ln = ln.get('line') or ln.get('seg')
                if not ln or len(ln) != 2:
                    continue
                a, b = ln[0], ln[1]
                if isinstance(a, (int, float)):
                    a, b = [ln[0], ln[1]], [ln[2], ln[3]]
                self.line(a, b, c['detail'], 1.2)
        # joints (free seam ticks) — short double strokes
        for j in det.get('joints', []) or []:
            if isinstance(j, dict):
                j = j.get('seg')
            if j and len(j) == 4:
                a, b = [j[0], j[1]], [j[2], j[3]]
                self.line(a, b, c['detail'], 1.4)
        # 8. openings: thresholds / glass (real gaps already in walls)
        def paint_opening(seg, kind):
            x1, y1, x2, y2 = seg
            dx, dy = x2 - x1, y2 - y1
            L = math.hypot(dx, dy) or 1.0
            ux, uy = dx / L, dy / L
            nx, ny = -uy, ux
            t = _find_thickness(self.oidx, seg, kind)
            if kind == 'window':
                # light gap + two parallel glass lines + dark jamb ticks
                h = t / 2.0 - 1.0
                quad = [[x1 + nx * h, y1 + ny * h], [x2 + nx * h, y2 + ny * h], [x2 - nx * h, y2 - ny * h], [x1 - nx * h, y1 - ny * h]]
                self.poly(quad, fill=c['glass_fill'])
                for off in (-t * 0.16, t * 0.16):
                    self.line([x1 + nx * off, y1 + ny * off], [x2 + nx * off, y2 + ny * off], c['glass_line'], 1.4)
                for (px, py) in ((x1, y1), (x2, y2)):
                    self.line([px + nx * (t / 2 + 1), py + ny * (t / 2 + 1)], [px - nx * (t / 2 + 1), py - ny * (t / 2 + 1)], c['jamb'], 1.6)
            else:
                h = max(2.0, t / 2.0 - 1.5)
                quad = [[x1 + nx * h, y1 + ny * h], [x2 + nx * h, y2 + ny * h], [x2 - nx * h, y2 - ny * h], [x1 - nx * h, y1 - ny * h]]
                self.poly(quad, fill=c['sill'])
                for (px, py) in ((x1, y1), (x2, y2)):
                    self.line([px + nx * (t / 2 + 1.5), py + ny * (t / 2 + 1.5)], [px - nx * (t / 2 + 1.5), py - ny * (t / 2 + 1.5)], c['jamb'], 1.8)
        for seg in doc.get('doors', []):
            paint_opening(seg, 'door')
        for seg in doc.get('windows', []):
            paint_opening(seg, 'window')
        wms = det.get('window_mullions') or []
        if isinstance(wms, dict):
            wms = [wms]
        for wm in wms:
            ct = wm['center']; mx = wm.get('mullion_x'); span = wm.get('span', [ct[0] - 10, ct[0] + 10])
            t = 22.0
            self.line([mx, ct[1] - t / 2 - 1], [mx, ct[1] + t / 2 + 1], c['jamb'], 1.6)
        # 9. stair steps & arrows (from stairs[])
        for st in doc.get('stairs', []):
            self._paint_stair(st)
        # 10. markers + labels of numbered rooms
        if self.labels:
            n = 0
            for r in doc.get('rooms', []):
                nid = r.get('nodeId')
                if not nid:
                    continue
                n += 1
                cx, cy = r['center']
                rr = max(1.6, 2.4 * max(0.55, self.s))
                self.circle([cx, cy], rr, fill=c['marker'])
                fs = max(8, int(11.0 * max(0.62, self.s)))
                x, y = self.pt([cx, cy])
                self.d.text((x + rr + 1.5, y - fs * 0.55), nid.split(':')[-1], fill=c['marker_text'], font=_font(fs))
        if self.title:
            fs = max(11, int(13 * max(0.8, min(1.5, self.s + 0.3))))
            self.d.text((10, 8), self.title, fill=c['text'], font=_font(fs))
        # frame
        self.d.rectangle([0, 0, self.w - 1, self.h - 1], outline=(210, 216, 224), width=1)
        return self.im

    def _paint_stair(self, st):
        c, s = self.c, self.s
        poly = st['polygon']
        flight = st.get('flight')
        steps = int(st.get('steps', 8))
        if not flight:
            xs = [p[0] for p in poly]; ys = [p[1] for p in poly]
            if (max(xs) - min(xs)) >= (max(ys) - min(ys)):
                flight = [min(xs), (min(ys) + max(ys)) / 2, max(xs), (min(ys) + max(ys)) / 2]
            else:
                flight = [(min(xs) + max(xs)) / 2, min(ys), (min(xs) + max(xs)) / 2, max(ys)]
        x0, y0, x1, y1 = flight
        dx, dy = x1 - x0, y1 - y0
        L = math.hypot(dx, dy) or 1.0
        ux, uy = dx / L, dy / L
        nx, ny = -uy, ux
        cx, cy = (x0 + x1) / 2, (y0 + y1) / 2
        # projections of polygon corners onto axis and normal
        ts = [(p[0] - cx) * ux + (p[1] - cy) * uy for p in poly]
        ws = [(p[0] - cx) * nx + (p[1] - cy) * ny for p in poly]
        t0, t1 = min(ts), max(ts)
        w0, w1 = min(ws), max(ws)
        for k in range(1, steps):
            q = t0 + (t1 - t0) * k / steps
            a = [cx + ux * q + nx * w0, cy + uy * q + ny * w0]
            b = [cx + ux * q + nx * w1, cy + uy * q + ny * w1]
            self.line(a, b, c['step'], 0.9)
        # arrow along the axis (bottom -> top)
        a0 = t0 + (t1 - t0) * 0.16
        a1 = t0 + (t1 - t0) * 0.84
        p0 = [cx + ux * a0, cy + uy * a0]
        p1 = [cx + ux * a1, cy + uy * a1]
        self.line(p0, p1, c['arrow'], 1.5)
        ah = max(4.0, 6.0 / max(self.s, 0.4)) * 0.55
        h1 = [p1[0] - ux * ah + nx * ah * 0.55, p1[1] - uy * ah + ny * ah * 0.55]
        h2 = [p1[0] - ux * ah - nx * ah * 0.55, p1[1] - uy * ah - ny * ah * 0.55]
        self.line(p1, h1, c['arrow'], 1.5)
        self.line(p1, h2, c['arrow'], 1.5)


def render_png(doc, path, box=(0, 0, W, H), scale=0.5, mode='color', labels=True, title=None):
    cv = Canvas(doc, box, scale, mode=mode, labels=labels, title=title)
    im = cv.render()
    os.makedirs(os.path.dirname(os.path.abspath(path)), exist_ok=True)
    im.save(path)
    return im.size


def render_svg(doc, path):
    """Simple vector preview (same data) for zooming."""
    c = COL
    out = [f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {W} {H}" width="{W}" height="{H}">']
    out.append(f'<rect width="{W}" height="{H}" fill="rgb{c["bg"]}"/>')

    def pstr(poly):
        return ' '.join(f'{p[0]:.2f},{p[1]:.2f}' for p in poly)

    for p in doc.get('slabs', []):
        out.append(f'<polygon points="{pstr(p)}" fill="rgb{c["slab"]}"/>')
    for f in doc.get('free', []):
        out.append(f'<polygon points="{pstr(f["polygon"])}" fill="rgb{c["free"]}"/>')
    for r in doc.get('rooms', []):
        fill = c['room'] if r.get('nodeId') else c['aux']
        out.append(f'<polygon points="{pstr(r["polygon"])}" fill="rgb{fill}"/>')
    for st in doc.get('stairs', []):
        out.append(f'<polygon points="{pstr(st["polygon"])}" fill="rgb{c["stair_fill"]}"/>')
    for p in doc.get('walls', []):
        out.append(f'<polygon points="{pstr(p)}" fill="rgb{c["wall"]}"/>')
    det = doc.get('details') or {}
    # rounded facade pylons are part of walls polygons (already emitted above)
    # openings
    oidx = _opening_index(doc)

    def op_svg(seg, kind):
        x1, y1, x2, y2 = seg
        dx, dy = x2 - x1, y2 - y1
        L = math.hypot(dx, dy) or 1.0
        ux, uy = dx / L, dy / L
        nx, ny = -uy, ux
        t = _find_thickness(oidx, seg, kind)
        if kind == 'window':
            h = t / 2 - 1
            quad = [[x1 + nx * h, y1 + ny * h], [x2 + nx * h, y2 + ny * h], [x2 - nx * h, y2 - ny * h], [x1 - nx * h, y1 - ny * h]]
            out.append(f'<polygon points="{pstr(quad)}" fill="rgb{c["glass_fill"]}"/>')
            for off in (-t * 0.16, t * 0.16):
                out.append(f'<line x1="{x1 + nx * off:.2f}" y1="{y1 + ny * off:.2f}" x2="{x2 + nx * off:.2f}" y2="{y2 + ny * off:.2f}" stroke="rgb{c["glass_line"]}" stroke-width="1.4"/>')
            for (px, py) in ((x1, y1), (x2, y2)):
                out.append(f'<line x1="{px + nx * (t / 2 + 1):.2f}" y1="{py + ny * (t / 2 + 1):.2f}" x2="{px - nx * (t / 2 + 1):.2f}" y2="{py - ny * (t / 2 + 1):.2f}" stroke="rgb{c["jamb"]}" stroke-width="1.6"/>')
        else:
            h = max(2, t / 2 - 1.5)
            quad = [[x1 + nx * h, y1 + ny * h], [x2 + nx * h, y2 + ny * h], [x2 - nx * h, y2 - ny * h], [x1 - nx * h, y1 - ny * h]]
            out.append(f'<polygon points="{pstr(quad)}" fill="rgb{c["sill"]}"/>')
            for (px, py) in ((x1, y1), (x2, y2)):
                out.append(f'<line x1="{px + nx * (t / 2 + 1.5):.2f}" y1="{py + ny * (t / 2 + 1.5):.2f}" x2="{px - nx * (t / 2 + 1.5):.2f}" y2="{py - ny * (t / 2 + 1.5):.2f}" stroke="rgb{c["jamb"]}" stroke-width="1.8"/>')

    for seg in doc.get('doors', []):
        op_svg(seg, 'door')
    for seg in doc.get('windows', []):
        op_svg(seg, 'window')
    # stairs
    for st in doc.get('stairs', []):
        tmp = Canvas(doc, (0, 0, W, H), 1.0)
        # reuse step math in absolute coords
        poly = st['polygon']; flight = st.get('flight'); steps = int(st.get('steps', 8))
        if not flight:
            xs = [p[0] for p in poly]; ys = [p[1] for p in poly]
            flight = [min(xs), (min(ys) + max(ys)) / 2, max(xs), (min(ys) + max(ys)) / 2] if (max(xs) - min(xs)) >= (max(ys) - min(ys)) else [(min(xs) + max(xs)) / 2, min(ys), (min(xs) + max(xs)) / 2, max(ys)]
        x0, y0, x1, y1 = flight
        dx, dy = x1 - x0, y1 - y0
        L = math.hypot(dx, dy) or 1.0
        ux, uy = dx / L, dy / L
        nx, ny = -uy, ux
        cx, cy = (x0 + x1) / 2, (y0 + y1) / 2
        ts = [(p[0] - cx) * ux + (p[1] - cy) * uy for p in poly]
        ws = [(p[0] - cx) * nx + (p[1] - cy) * ny for p in poly]
        t0, t1 = min(ts), max(ts); w0, w1 = min(ws), max(ws)
        for k in range(1, steps):
            q = t0 + (t1 - t0) * k / steps
            out.append(f'<line x1="{cx + ux * q + nx * w0:.2f}" y1="{cy + uy * q + ny * w0:.2f}" x2="{cx + ux * q + nx * w1:.2f}" y2="{cy + uy * q + ny * w1:.2f}" stroke="rgb{c["step"]}" stroke-width="0.9"/>')
        a0 = t0 + (t1 - t0) * 0.16; a1 = t0 + (t1 - t0) * 0.84
        p0 = (cx + ux * a0, cy + uy * a0); p1 = (cx + ux * a1, cy + uy * a1)
        out.append(f'<line x1="{p0[0]:.2f}" y1="{p0[1]:.2f}" x2="{p1[0]:.2f}" y2="{p1[1]:.2f}" stroke="rgb{c["arrow"]}" stroke-width="1.5"/>')
    for r in doc.get('rooms', []):
        nid = r.get('nodeId')
        if not nid:
            continue
        cx, cy = r['center']
        out.append(f'<circle cx="{cx:.2f}" cy="{cy:.2f}" r="2.4" fill="rgb{c["marker"]}"/>')
        out.append(f'<text x="{cx + 4:.2f}" y="{cy - 1:.2f}" font-family="Arial, sans-serif" font-size="11" fill="rgb{c["marker_text"]}">{nid.split(":")[-1]}</text>')
    out.append('</svg>')
    os.makedirs(os.path.dirname(os.path.abspath(path)), exist_ok=True)
    with open(path, 'w', encoding='utf-8') as f:
        f.write('\n'.join(out))


CROPS = {
    'crop_west_north': (0, 400, 900, 1600, 1.25),
    'crop_west_south': (0, 1560, 950, 3050, 1.2),
    'crop_corner': (100, 2560, 950, 3480, 1.35),
    'crop_lower': (600, 2620, 2650, 3480, 0.95),
    'crop_junction_BV': (1580, 2400, 2700, 3200, 1.35),
    'crop_arc': (1950, 1250, 3350, 2860, 1.0),
    'crop_tower': (3150, 0, 4096, 1900, 1.0),
}


def render_all(doc, out_dir, crops=True):
    os.makedirs(out_dir, exist_ok=True)
    render_png(doc, os.path.join(out_dir, '120_build_preview.png'), scale=0.5, mode='color', labels=True,
               title=f'Лист 120 · юг, 3 этаж · сборка из public/interiors/120.json · комнат {len(doc["rooms"])} · unit {doc["unit"]}')
    render_png(doc, os.path.join(out_dir, '120_build_preview_neutral.png'), scale=0.5, mode='neutral', labels=False,
               title='Лист 120 · нейтральное сечение (та же геометрия)')
    render_svg(doc, os.path.join(out_dir, '120_build.svg'))
    if crops:
        for name, (x0, y0, x1, y1, sc) in CROPS.items():
            render_png(doc, os.path.join(out_dir, name + '.png'), box=(x0, y0, x1, y1), scale=sc, mode='color', labels=True)
    return True


if __name__ == '__main__':
    doc_path = sys.argv[1]
    out_dir = sys.argv[2] if len(sys.argv) > 2 else os.path.dirname(os.path.abspath(doc_path))
    doc = json.load(open(doc_path, encoding='utf-8'))
    render_all(doc, out_dir)
    print('previews ->', out_dir)
