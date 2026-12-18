"""Monoline vector stroke font for technical black-and-white plans.

Pure stdlib, no font files, no SVG ``<text>``, no external libraries.
``text_strokes(text, size)`` returns centreline polylines in pixels with the
origin at the left edge of the first glyph and the top of the cap height;
+y grows down, the baseline is y = size and the cap height equals ``size``.
Glyph outlines are authored in a unit box (cap height 1.0) and every curve is
flattened to Bezier samples, so the result is deterministic and smooth at
19-21 px as well as at overview sizes.  Strokes are meant to be drawn with
``fill="none" stroke="#000"`` and round caps/joins; closed loops have an
explicit repeated first point.
"""

__all__ = ["CHARS", "text_strokes"]

_KAPPA = 0.5522847498307936  # cubic circle/ellipse constant

_DIGIT_ADV = 0.56
_LETTER_ADV = 0.60
_NARROW_ADV = 0.24
_COMMA_ADV = 0.26
_SPACE_ADV = 0.34


def _quad(p0, p1, p2, n=10):
    """Sample a quadratic Bezier at n+1 positions (endpoints included)."""
    out = []
    for i in range(n + 1):
        t = i / n
        m = 1.0 - t
        out.append((
            m * m * p0[0] + 2.0 * m * t * p1[0] + t * t * p2[0],
            m * m * p0[1] + 2.0 * m * t * p1[1] + t * t * p2[1],
        ))
    return out


def _cubic(p0, p1, p2, p3, n=10):
    """Sample a cubic Bezier at n+1 positions (endpoints included)."""
    out = []
    for i in range(n + 1):
        t = i / n
        m = 1.0 - t
        out.append((
            m ** 3 * p0[0] + 3.0 * m * m * t * p1[0]
            + 3.0 * m * t * t * p2[0] + t ** 3 * p3[0],
            m ** 3 * p0[1] + 3.0 * m * m * t * p1[1]
            + 3.0 * m * t * t * p2[1] + t ** 3 * p3[1],
        ))
    return out


def _ellipse(cx, cy, rx, ry, n=10):
    """Closed oval centreline: last point is exactly the first point."""
    k = _KAPPA
    pts = []
    pts.extend(_cubic((cx, cy - ry), (cx + k * rx, cy - ry),
                      (cx + rx, cy - k * ry), (cx + rx, cy), n))
    pts.extend(_cubic((cx + rx, cy), (cx + rx, cy + k * ry),
                      (cx + k * rx, cy + ry), (cx, cy + ry), n)[1:])
    pts.extend(_cubic((cx, cy + ry), (cx - k * rx, cy + ry),
                      (cx - rx, cy + k * ry), (cx - rx, cy), n)[1:])
    pts.extend(_cubic((cx - rx, cy), (cx - rx, cy - k * ry),
                      (cx - k * rx, cy - ry), (cx, cy - ry), n)[1:])
    if pts[-1] != pts[0]:
        pts.append(pts[0])
    return pts


class _Path:
    """Tiny fluent builder joining straight and curved segments."""

    __slots__ = ("pts",)

    def __init__(self, start):
        self.pts = [(float(start[0]), float(start[1]))]

    def line(self, p):
        self.pts.append((float(p[0]), float(p[1])))
        return self

    def quad(self, ctrl, end, n=10):
        self.pts.extend(_quad(self.pts[-1], ctrl, end, n)[1:])
        return self

    def cubic(self, c1, c2, end, n=10):
        self.pts.extend(_cubic(self.pts[-1], c1, c2, end, n)[1:])
        return self

    def done(self):
        return self.pts


def _build_glyphs():
    """Return {character: (advance, [polyline, ...])} in unit-box coords."""
    g = {}
    d, l, n, c = _DIGIT_ADV, _LETTER_ADV, _NARROW_ADV, _COMMA_ADV

    # ---- digits: condensed, open terminals, rounded bowls ----
    g["0"] = (d, [_ellipse(0.28, 0.50, 0.19, 0.50)])
    g["1"] = (d, [[(0.13, 0.20), (0.28, 0.03), (0.28, 1.00)]])
    p = _Path((0.09, 0.30)).cubic((0.10, 0.06), (0.44, 0.00), (0.47, 0.27))
    p.cubic((0.48, 0.58), (0.30, 0.96), (0.09, 0.98)).line((0.50, 0.98))
    g["2"] = (d, [p.done()])
    p = _Path((0.10, 0.20)).cubic((0.13, 0.03), (0.42, 0.01), (0.45, 0.24))
    p.cubic((0.47, 0.40), (0.30, 0.47), (0.26, 0.50))
    p.cubic((0.42, 0.54), (0.48, 0.66), (0.45, 0.78))
    p.cubic((0.42, 0.95), (0.13, 1.01), (0.09, 0.96))
    g["3"] = (d, [p.done()])
    g["4"] = (d, [[(0.31, 0.02), (0.07, 0.64), (0.51, 0.64)],
                  [(0.38, 0.02), (0.38, 1.00)]])
    p = _Path((0.46, 0.06)).line((0.11, 0.06)).line((0.11, 0.46))
    p.cubic((0.27, 0.42), (0.45, 0.48), (0.45, 0.70))
    p.cubic((0.45, 0.90), (0.27, 1.01), (0.10, 0.98))
    g["5"] = (d, [p.done()])
    tail = _Path((0.41, 0.09)).cubic((0.22, 0.04), (0.10, 0.34),
                                     (0.10, 0.72)).done()
    g["6"] = (d, [tail, _ellipse(0.29, 0.74, 0.19, 0.26)])
    g["7"] = (d, [[(0.09, 0.06), (0.49, 0.06), (0.19, 1.00)]])
    g["8"] = (d, [_ellipse(0.28, 0.26, 0.17, 0.25),
                  _ellipse(0.28, 0.74, 0.19, 0.26)])
    tail = _Path((0.47, 0.28)).cubic((0.47, 0.62), (0.32, 0.98),
                                     (0.14, 0.98)).done()
    g["9"] = (d, [_ellipse(0.28, 0.27, 0.19, 0.26), tail])

    # ---- punctuation ----
    g["."] = (n, [_ellipse(0.12, 0.95, 0.035, 0.035, 8)])
    g[","] = (c, [_Path((0.16, 0.86)).cubic((0.14, 1.02), (0.11, 1.12),
                                            (0.07, 1.14)).done()])
    g[":"] = (n, [_ellipse(0.12, 0.34, 0.035, 0.035, 8),
                  _ellipse(0.12, 0.74, 0.035, 0.035, 8)])
    g[";"] = (n, [_ellipse(0.12, 0.34, 0.035, 0.035, 8),
                  _Path((0.16, 0.74)).cubic((0.14, 0.92), (0.11, 1.08),
                                            (0.07, 1.14)).done()])
    g["-"] = (n, [[(0.03, 0.52), (0.21, 0.52)]])
    g["("] = (0.30, [_Path((0.20, 0.06)).cubic((0.04, 0.28), (0.04, 0.72),
                                               (0.20, 0.94)).done()])
    g[")"] = (0.30, [_Path((0.10, 0.06)).cubic((0.26, 0.28), (0.26, 0.72),
                                               (0.10, 0.94)).done()])
    # superscript two: same construction as '2', raised into the top half
    p = _Path((0.04, 0.20)).cubic((0.05, 0.06), (0.27, 0.02), (0.30, 0.19))
    p.cubic((0.31, 0.34), (0.18, 0.44), (0.04, 0.46)).line((0.33, 0.46))
    g["²"] = (0.34, [p.done()])
    g[" "] = (_SPACE_ADV, [])
    # Latin I: plain vertical bar (the Cyrillic І box), stair-label glyph
    g["I"] = (0.30, [[(0.15, 0.00), (0.15, 1.00)]])
    g["№"] = (0.90, [
        [(0.06, 1.00), (0.06, 0.10)],
        [(0.06, 0.10), (0.46, 1.00)],
        [(0.46, 1.00), (0.46, 0.10)],
        _ellipse(0.72, 0.20, 0.12, 0.12, 8),
    ])

    # ---- Cyrillic uppercase ----
    g["А"] = (l, [[(0.06, 1.00), (0.30, 0.00), (0.54, 1.00)],
                  [(0.16, 0.66), (0.44, 0.66)]])
    # Б: open straight top shelf (no upper bowl), one lower bowl only; В below keeps two bowls
    lo = _Path((0.06, 0.50)).line((0.34, 0.50)).cubic(
        (0.54, 0.50), (0.54, 0.98), (0.06, 0.98)).done()
    g["Б"] = (l, [[(0.06, 0.00), (0.06, 1.00)],
                  [(0.06, 0.02), (0.50, 0.02)], lo])
    up = _Path((0.06, 0.02)).cubic((0.30, 0.00), (0.48, 0.06),
                                   (0.48, 0.26)).cubic(
        (0.48, 0.42), (0.32, 0.50), (0.06, 0.50)).done()
    lo = _Path((0.06, 0.50)).line((0.32, 0.50)).cubic(
        (0.54, 0.50), (0.54, 0.98), (0.06, 0.98)).done()
    g["В"] = (l, [[(0.06, 0.00), (0.06, 1.00)], up, lo])
    g["Г"] = (l, [[(0.52, 0.02), (0.06, 0.02), (0.06, 1.00)]])
    g["Д"] = (l, [[(0.10, 1.00), (0.10, 0.86), (0.16, 0.86), (0.27, 0.04), (0.33, 0.04), (0.44, 0.86), (0.50, 0.86), (0.50, 1.00)], [(0.12, 0.86), (0.48, 0.86)]])
    g["Е"] = (l, [[(0.06, 0.00), (0.06, 1.00)],
                  [(0.06, 0.02), (0.50, 0.02)],
                  [(0.06, 0.50), (0.44, 0.50)],
                  [(0.06, 0.98), (0.50, 0.98)]])
    g["Ё"] = (l, [_ellipse(0.19, 0.05, 0.032, 0.032, 8),
                  _ellipse(0.41, 0.05, 0.032, 0.032, 8),
                  [(0.06, 0.16), (0.06, 1.00)],
                  [(0.06, 0.16), (0.50, 0.16)],
                  [(0.06, 0.56), (0.44, 0.56)],
                  [(0.06, 0.98), (0.50, 0.98)]])
    g["Ж"] = (l, [[(0.08, 0.02), (0.52, 0.98)],
                  [(0.52, 0.02), (0.08, 0.98)],
                  [(0.30, 0.00), (0.30, 1.00)]])
    p = _Path((0.08, 0.18)).cubic((0.12, 0.02), (0.46, 0.00), (0.50, 0.22))
    p.cubic((0.52, 0.38), (0.32, 0.47), (0.24, 0.50))
    p.cubic((0.40, 0.54), (0.52, 0.64), (0.50, 0.80))
    p.cubic((0.48, 0.98), (0.12, 1.00), (0.08, 0.92))
    g["З"] = (l, [p.done()])
    g["И"] = (l, [[(0.08, 0.00), (0.08, 1.00)],
                  [(0.08, 1.00), (0.52, 0.00)],
                  [(0.52, 0.00), (0.52, 1.00)]])
    breve = _Path((0.16, 0.12)).quad((0.30, 0.00), (0.44, 0.12)).done()
    g["Й"] = (l, [breve,
                  [(0.08, 0.18), (0.08, 1.00)],
                  [(0.08, 1.00), (0.52, 0.18)],
                  [(0.52, 0.18), (0.52, 1.00)]])
    g["К"] = (l, [[(0.08, 0.00), (0.08, 1.00)],
                  [(0.52, 0.02), (0.08, 0.52), (0.52, 0.98)]])
    g["Л"] = (l, [[(0.10, 1.00), (0.42, 0.02), (0.42, 1.00)]])
    g["М"] = (l, [[(0.06, 1.00), (0.06, 0.02), (0.30, 0.54),
                   (0.54, 0.02), (0.54, 1.00)]])
    g["Н"] = (l, [[(0.08, 0.00), (0.08, 1.00)],
                  [(0.52, 0.00), (0.52, 1.00)],
                  [(0.08, 0.50), (0.52, 0.50)]])
    g["О"] = (l, [_ellipse(0.30, 0.50, 0.24, 0.50)])
    g["П"] = (l, [[(0.06, 1.00), (0.06, 0.02),
                   (0.54, 0.02), (0.54, 1.00)]])
    bowl = _Path((0.08, 0.02)).line((0.30, 0.02)).cubic(
        (0.50, 0.02), (0.50, 0.50), (0.08, 0.50)).done()
    g["Р"] = (l, [[(0.08, 0.00), (0.08, 1.00)], bowl])
    cshape = _Path((0.50, 0.24)).cubic((0.44, 0.03), (0.10, 0.01),
                                       (0.10, 0.50)).cubic(
        (0.10, 0.99), (0.44, 0.97), (0.50, 0.76)).done()
    g["С"] = (l, [cshape])
    g["Т"] = (l, [[(0.04, 0.02), (0.56, 0.02)],
                  [(0.30, 0.02), (0.30, 1.00)]])
    g["У"] = (l, [[(0.06, 0.00), (0.30, 0.52), (0.54, 0.00)],
                  [(0.30, 0.52), (0.30, 1.00)]])
    g["Ф"] = (l, [_ellipse(0.30, 0.50, 0.22, 0.38),
                  [(0.30, 0.00), (0.30, 1.00)]])
    g["Х"] = (l, [[(0.06, 0.00), (0.54, 1.00)],
                  [(0.54, 0.00), (0.06, 1.00)]])
    g["Ц"] = (l, [[(0.08, 0.02), (0.08, 0.84), (0.46, 0.84), (0.46, 0.02)], [(0.46, 0.84), (0.54, 0.84), (0.54, 1.04)]])
    g["Ч"] = (l, [[(0.10, 0.02), (0.10, 0.42), (0.16, 0.50), (0.50, 0.50)], [(0.50, 0.02), (0.50, 1.00)]])
    g["Ш"] = (l, [[(0.06, 0.02), (0.06, 0.88), (0.54, 0.88), (0.54, 0.02)], [(0.30, 0.02), (0.30, 0.88)]])
    g["Щ"] = (l, [[(0.05, 0.02), (0.05, 0.88), (0.49, 0.88), (0.49, 0.02)], [(0.27, 0.02), (0.27, 0.88)], [(0.49, 0.88), (0.57, 0.88), (0.57, 1.04)]])
    g["Ъ"] = (l, [[(0.04, 0.02), (0.28, 0.02), (0.28, 1.00)], [(0.28, 0.44), (0.44, 0.44), (0.54, 0.52), (0.54, 0.72), (0.44, 0.86), (0.28, 0.86)]])
    g["Ы"] = (l, [[(0.12, 0.02), (0.12, 1.00)], [(0.12, 0.44), (0.28, 0.44), (0.38, 0.52), (0.38, 0.72), (0.28, 0.86), (0.12, 0.86)], [(0.50, 0.02), (0.50, 1.00)]])
    g["Ь"] = (l, [[(0.12, 0.02), (0.12, 1.00)], [(0.12, 0.44), (0.32, 0.44), (0.44, 0.52), (0.44, 0.72), (0.32, 0.86), (0.12, 0.86)]])
    eshape = _Path((0.48, 0.20)).cubic((0.42, 0.02), (0.10, 0.02),
                                       (0.10, 0.50)).cubic(
        (0.10, 0.98), (0.42, 0.98), (0.48, 0.80)).done()
    g["Э"] = (l, [eshape, [(0.10, 0.50), (0.48, 0.50)]])
    g["Ю"] = (l, [[(0.06, 0.02), (0.06, 1.00)], [(0.06, 0.50), (0.23, 0.50)], _ellipse(0.40, 0.50, 0.17, 0.47)])
    bowl = _Path((0.10, 0.52)).line((0.10, 0.02)).line((0.34, 0.02)).cubic(
        (0.54, 0.02), (0.54, 0.52), (0.10, 0.52)).done()
    g["Я"] = (l, [[(0.48, 0.02), (0.48, 1.00)], [(0.12, 0.48), (0.12, 0.02), (0.32, 0.02), (0.44, 0.08), (0.48, 0.18), (0.48, 0.32), (0.44, 0.42), (0.32, 0.48), (0.12, 0.48)], [(0.30, 0.48), (0.10, 1.00)]])

    # ---- Cyrillic lowercase (x-height 0.62: top y=0.38, baseline y=1.00) ----
    # Needed by academic room names (p9): 313юа, 325юв, 320.1ю, Столовая, ...
    lo = 0.56
    g["а"] = (lo, [_ellipse(0.24, 0.69, 0.20, 0.31), [(0.44, 0.38), (0.44, 1.00)]])
    g["о"] = (lo, [_ellipse(0.28, 0.69, 0.21, 0.31)])
    g["ю"] = (0.60, [[(0.05, 0.38), (0.05, 1.00)], [(0.05, 0.69), (0.20, 0.69)],
                     _ellipse(0.37, 0.69, 0.18, 0.31)])
    up = _Path((0.09, 0.40)).line((0.28, 0.40)).cubic(
        (0.46, 0.40), (0.46, 0.68), (0.28, 0.68)).line((0.09, 0.68)).done()
    lo_v = _Path((0.09, 0.68)).line((0.32, 0.68)).cubic(
        (0.50, 0.68), (0.50, 0.98), (0.32, 0.98)).line((0.09, 0.98)).done()
    g["в"] = (0.58, [[(0.10, 0.38), (0.10, 1.00)], up, lo_v])
    g["т"] = (0.56, [[(0.06, 0.40), (0.50, 0.40)], [(0.28, 0.40), (0.28, 1.00)]])
    g["л"] = (0.56, [[(0.08, 1.00), (0.36, 0.40), (0.36, 1.00)]])
    bowl = _Path((0.44, 0.40)).line((0.24, 0.40)).cubic(
        (0.08, 0.40), (0.08, 0.68), (0.24, 0.68)).line((0.44, 0.68)).done()
    g["я"] = (0.56, [[(0.46, 0.38), (0.46, 1.00)], bowl, [(0.30, 0.68), (0.08, 1.00)]])
    return g


_GLYPHS = _build_glyphs()
CHARS = frozenset(_GLYPHS)
_TOFU = [[(0.05, 0.05), (0.55, 0.05), (0.55, 0.95),
          (0.05, 0.95), (0.05, 0.05)]]


def text_strokes(text, size, tracking=0.085):
    """Lay out ``text`` and return ``(width_px, polylines)``.

    Each glyph advances by ``(advance + tracking) * size`` except the last,
    which drops the trailing tracking; ``width_px`` is that total advance.
    Coordinates are floats in pixels, origin at the first glyph's left edge
    and the cap-height top, +y down.  Unknown characters get a hollow tofu
    box and still consume a letter advance.
    """
    size = float(size)
    tracking = float(tracking)
    polylines = []
    x_off = 0.0
    width = 0.0
    last = len(text) - 1
    for i, ch in enumerate(text):
        entry = _GLYPHS.get(ch)
        if entry is None:
            advance, strokes = _LETTER_ADV, _TOFU
        else:
            advance, strokes = entry
        for poly in strokes:
            polylines.append([(x_off + px * size, py * size)
                              for px, py in poly])
        width += advance * size
        if i != last:
            width += tracking * size
        x_off += (advance + (tracking if i != last else 0.0)) * size
    return width, polylines
