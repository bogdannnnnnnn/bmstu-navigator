#!/usr/bin/env python3
"""Сборка public/data/osm-context.json — статический слой окружения кампуса из OSM.

Вход:  .studio/nav-ref/osm.json (локальный снимок OpenStreetMap; © OpenStreetMap contributors, ODbL 1.0)
Выход: public/data/osm-context.json — только геометрия + минимум для стилизации (kind, name).
       Координаты в проекции layout.md Astra:
           x = (lon - 37.685) * 62770
           y = (55.766 - lat) * 111320   (метры, x восток, y юг)
       Никаких OSM id, тегов, авторов/метаданных и таймстемпов в выходном файле нет.
       Атрибуция «© OpenStreetMap contributors» выводится в UI карты, ODbL 1.0 — в docs/SITE_DATA.md.

Только стандартная библиотека Python 3.9.
"""
from __future__ import annotations

import argparse
import json
import math
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OSM = ROOT.parent / ".studio" / "nav-ref" / "osm.json"
OUT = ROOT / "public" / "data" / "osm-context.json"

# Проекция layout.md Astra (общая с build_site.py)
PROJ_LAT0 = 55.766
PROJ_LON0 = 37.685
PROJ_KX = 62770.0
PROJ_KY = 111320.0

MIN_X, MIN_Y, MAX_X, MAX_Y = -1000.0, -1000.0, 1000.0, 1000.0
BOX = (MIN_X, MIN_Y, MAX_X, MAX_Y)

TOL_WATER = 2.5
TOL_PARK = 3.0
TOL_ROAD = 2.0
TOL_BUILDING = 4.0
TOL_CAMPUS = 0.4
MIN_AREA = 1.0
MIN_LINE_LEN = 1.0

RIVER_NAME = "Яуза"
RIVER_WIDTH = 38.0
RIVER_WAYS = (46421650, 312777194)
# Осевая линия Яузы по layout.md Astra (используется как страховка/ориентир отсечения)
RIVER_AXIS_REF = [
    (642.0, -727.0), (572.0, -562.0), (519.0, -455.0), (452.0, -388.0),
    (338.0, -276.0), (254.0, -197.0), (216.0, -126.0), (144.0, 33.0),
    (70.0, 188.0), (46.0, 255.0), (47.0, 299.0),
]

# Корпуса кампуса и части ГУК — исключаются из контекстных зданий (они в site-layout v2).
# 6 и 9 (снесённые, архив) в site-layout не входят и отдельными context-зданиями не выдаются.
EXCLUDED_CAMPUS_WAYS = {
    496979293, 496979289, 496979290, 496979291, 496979292,  # части ГУК (r64496 не заливаем)
    32341960, 131182228, 131182284, 98180828, 34319626,
    1196709581, 1196709582, 131182234, 1196709580, 131182237,
    28748557, 756547560, 41143610, 28450053,
}
EXCLUDED_CAMPUS_RELATIONS = {64496, 14987148, 14987147}

# Мосты у Яузы, которые layout.md просит выделить
GOSPITAL_BRIDGE_WAY = 160151800
FOOTBRIDGE_WAY = 1217994895
FOOTBRIDGE_NAME = "Пешеходный переход у УЛК"

MAJOR_ROADS = [
    "motorway", "trunk", "primary", "secondary", "tertiary", "residential", "unclassified",
    "motorway_link", "trunk_link", "primary_link", "secondary_link", "tertiary_link",
    "living_street",
]
MINOR_ROADS = ["service", "footway", "pedestrian", "path", "steps", "cycleway"]

PARK_KINDS = {
    ("leisure", "park"): "park",
    ("leisure", "garden"): "garden",
    ("natural", "wood"): "forest",
    ("landuse", "grass"): "grass",
    ("landuse", "meadow"): "grass",
    ("landuse", "recreation_ground"): "grass",
    ("landuse", "village_green"): "grass",
    ("leisure", "pitch"): "pitch",
    ("leisure", "stadium"): "stadium",
    ("leisure", "playground"): "playground",
}

BOM_RE = re.compile(r"[\u00a0\u202f]")


def norm_text(v):
    if v is None:
        return ""
    return BOM_RE.sub(" ", str(v)).strip()


# ----------------------------------------------------------------------------
# геометрия (импортируется также в build_site.py)
# ----------------------------------------------------------------------------

def project_latlon(lat, lon):
    """Проекция layout.md Astra: x восток, y юг, метры."""
    return ((lon - PROJ_LON0) * PROJ_KX, (PROJ_LAT0 - lat) * PROJ_KY)


def dist2(a, b):
    dx = a[0] - b[0]
    dy = a[1] - b[1]
    return dx * dx + dy * dy


def dedupe(pts, eps=0.05):
    out = []
    for p in pts:
        if not out or dist2(p, out[-1]) > eps * eps:
            out.append(p)
    return out


def clean_ring(pts, eps=0.05):
    out = dedupe(pts, eps)
    if len(out) > 1 and dist2(out[0], out[-1]) <= eps * eps:
        out.pop()
    return out


def ring_area(pts):
    s = 0.0
    for i in range(len(pts) - 1):
        s += pts[i][0] * pts[i + 1][1] - pts[i + 1][0] * pts[i][1]
    return s / 2.0


def polyline_length(pts):
    total = 0.0
    for i in range(len(pts) - 1):
        total += math.hypot(pts[i + 1][0] - pts[i][0], pts[i + 1][1] - pts[i][1])
    return total


def dp_simplify(pts, tol):
    n = len(pts)
    if n <= 2:
        return list(pts)
    keep = [False] * n
    keep[0] = keep[-1] = True
    stack = [(0, n - 1)]
    while stack:
        a, b = stack.pop()
        if b - a < 2:
            continue
        ax, ay = pts[a]
        bx, by = pts[b]
        dx, dy = bx - ax, by - ay
        den = math.hypot(dx, dy)
        maxd = -1.0
        idx = -1
        for i in range(a + 1, b):
            px, py = pts[i]
            if den > 1e-9:
                d = abs(dx * (ay - py) - dy * (ax - px)) / den
            elif i == a + 1:
                d = math.hypot(px - ax, py - ay)
            else:
                d = 0.0
            if d > maxd:
                maxd = d
                idx = i
        if maxd > tol and idx > a:
            keep[idx] = True
            stack.append((a, idx))
            stack.append((idx, b))
    return [p for p, k in zip(pts, keep) if k]


def simplify_ring(pts, tol):
    """Упрощение замкнутого кольца; возвращает замкнутое кольцо или None."""
    r = clean_ring(pts)
    if len(r) < 3:
        return None
    far = max(range(1, len(r)), key=lambda i: dist2(r[i], r[0]))
    a = dp_simplify(r[: far + 1], tol)
    b = dp_simplify(r[far:] + [r[0]], tol)
    res = clean_ring(a[:-1] + b[:-1])
    if len(res) < 3:
        return None
    res.append(res[0])
    return res


def simplify_line(pts, tol):
    p = dedupe(pts)
    if len(p) < 2:
        return None
    if len(p) > 2:
        p = dp_simplify(p, tol)
    if len(p) < 2:
        return None
    return p


def clip_polygon(pts, box):
    """Отсечение многоугольника прямоугольником (Сазерленд–Ходжман), pts — открытое кольцо."""
    x0, y0, x1, y1 = box

    def clip_edge(poly, inside, intersect):
        if not poly:
            return []
        out = []
        prev = poly[-1]
        pin = inside(prev)
        for cur in poly:
            cin = inside(cur)
            if cin:
                if not pin:
                    out.append(intersect(prev, cur))
                out.append(cur)
            elif pin:
                out.append(intersect(prev, cur))
            prev, pin = cur, cin
        return out

    def ix(c):
        return lambda p, q: (c, p[1] + (q[1] - p[1]) * ((c - p[0]) / (q[0] - p[0])) if q[0] != p[0] else p[1])

    def iy(c):
        return lambda p, q: (p[0] + (q[0] - p[0]) * ((c - p[1]) / (q[1] - p[1])) if q[1] != p[1] else p[0], c)

    poly = list(pts)
    poly = clip_edge(poly, lambda p: p[0] >= x0, ix(x0))
    poly = clip_edge(poly, lambda p: p[0] <= x1, ix(x1))
    poly = clip_edge(poly, lambda p: p[1] >= y0, iy(y0))
    poly = clip_edge(poly, lambda p: p[1] <= y1, iy(y1))
    return poly


def clip_segment_param(p, q, box):
    """Лианг–Барски: (t0, t1) или None."""
    x0, y0, x1, y1 = box
    dx = q[0] - p[0]
    dy = q[1] - p[1]
    t0, t1 = 0.0, 1.0
    for pk, qk in ((-dx, p[0] - x0), (dx, x1 - p[0]), (-dy, p[1] - y0), (dy, y1 - p[1])):
        if abs(pk) < 1e-12:
            if qk < 0:
                return None
            continue
        r = qk / pk
        if pk < 0:
            if r > t1:
                return None
            if r > t0:
                t0 = r
        else:
            if r < t0:
                return None
            if r < t1:
                t1 = r
    return (t0, t1)


def clip_polyline(pts, box):
    out = []
    cur = []
    for i in range(len(pts) - 1):
        p, q = pts[i], pts[i + 1]
        res = clip_segment_param(p, q, box)
        if res is None:
            if len(cur) >= 2:
                out.append(cur)
            cur = []
            continue
        t0, t1 = res
        a = (p[0] + (q[0] - p[0]) * t0, p[1] + (q[1] - p[1]) * t0)
        b = (p[0] + (q[0] - p[0]) * t1, p[1] + (q[1] - p[1]) * t1)
        if cur and dist2(cur[-1], a) <= 0.25:
            cur.append(b)
        else:
            if len(cur) >= 2:
                out.append(cur)
            cur = [a, b]
    if len(cur) >= 2:
        out.append(cur)
    return out


def round_pt(p):
    x = round(p[0], 1) + 0.0
    y = round(p[1], 1) + 0.0
    if x == 0:
        x = 0.0
    if y == 0:
        y = 0.0
    return [x, y]


def finish_ring(pts, min_area=MIN_AREA):
    r = clean_ring(pts)
    if len(r) < 3:
        return None
    closed = list(r) + [r[0]]
    if abs(ring_area(closed)) < min_area:
        return None
    res = [round_pt(p) for p in closed]
    a = ring_area(res)
    if abs(a) < min_area * 0.5:
        return None
    if len({(p[0], p[1]) for p in res}) < 3:
        return None
    if a < 0:
        res.reverse()  # внешние кольца — против часовой стрелки (положительная площадь)
    return res


def finish_line(pts, tol, min_len=MIN_LINE_LEN):
    p = simplify_line(pts, tol)
    if not p:
        return None
    out = []
    for x in p:
        q = round_pt(x)
        if not out or out[-1] != q:
            out.append(q)
    if len(out) < 2:
        return None
    if polyline_length(out) < min_len:
        return None
    return out


def point_in_ring(pt, ring):
    """Точка внутри кольца (ray casting). ring — замкнутый или открытый."""
    x, y = pt
    inside = False
    n = len(ring)
    j = n - 1
    for i in range(n):
        xi, yi = ring[i]
        xj, yj = ring[j]
        if ((yi > y) != (yj > y)) and (x < (xj - xi) * (y - yi) / (yj - yi + 1e-30) + xi):
            inside = not inside
        j = i
    return inside


def polygon_centroid(ring):
    """Центроид кольца (замкнутого или открытого); при вырождении — среднее вершин."""
    r = clean_ring(ring)
    if not r:
        return [0.0, 0.0]
    n = len(r)
    a = 0.0
    cx = 0.0
    cy = 0.0
    for i in range(n):
        x1, y1 = r[i]
        x2, y2 = r[(i + 1) % n]
        cr = x1 * y2 - x2 * y1
        a += cr
        cx += (x1 + x2) * cr
        cy += (y1 + y2) * cr
    if abs(a) < 1e-6:
        return [sum(p[0] for p in r) / n, sum(p[1] for p in r) / n]
    cx /= 3.0 * a
    cy /= 3.0 * a
    return [cx, cy]


def parse_number(v):
    if v is None:
        return None
    s = BOM_RE.sub(" ", str(v)).strip().replace(",", ".")
    m = re.search(r"-?\d+(?:\.\d+)?", s)
    if not m:
        return None
    try:
        return float(m.group(0))
    except ValueError:
        return None


def clean_num(v):
    if v is None:
        return None
    if isinstance(v, float) and v.is_integer():
        return int(v)
    return v


# ----------------------------------------------------------------------------
# OSM
# ----------------------------------------------------------------------------

class OsmSnapshot:
    def __init__(self, path):
        data = json.loads(Path(path).read_text(encoding="utf-8"))
        self.elements = data.get("elements", [])
        self.nodes = {}
        self.ways = {}
        self.relations = {}
        self.relation_list = []
        for e in self.elements:
            t = e.get("type")
            if t == "node":
                self.nodes[e["id"]] = (e["lat"], e["lon"])
            elif t == "way":
                self.ways[e["id"]] = e
            elif t == "relation":
                self.relations[e["id"]] = e
                self.relation_list.append(e)

    def way_points(self, wid):
        w = self.ways.get(wid)
        if not w:
            return None
        pts = []
        for nid in w.get("nodes", []):
            ll = self.nodes.get(nid)
            if ll is None:
                return None
            pts.append(project_latlon(ll[0], ll[1]))
        return pts

    def way_node_refs(self, wid):
        w = self.ways.get(wid)
        return list(w.get("nodes", [])) if w else []


def stitch_chains(pieces):
    """Сшивает куски (списки node id) в цепи/кольца. Возвращает (closed_rings, open_chains)."""
    remaining = [list(p) for p in pieces if len(p) >= 2]
    rings = []
    opens = []
    while remaining:
        chain = remaining.pop(0)
        changed = True
        while changed:
            changed = False
            if len(chain) >= 4 and chain[0] == chain[-1]:
                break
            for i, pc in enumerate(remaining):
                if chain[-1] == pc[0]:
                    chain.extend(pc[1:])
                elif chain[-1] == pc[-1]:
                    chain.extend(reversed(pc[:-1]))
                elif chain[0] == pc[-1]:
                    chain = pc[:-1] + chain
                elif chain[0] == pc[0]:
                    chain = list(reversed(pc[1:])) + chain
                else:
                    continue
                remaining.pop(i)
                changed = True
                break
        if len(chain) >= 4 and chain[0] == chain[-1] and len(set(chain)) >= 3:
            rings.append(chain)
        else:
            opens.append(chain)
    return rings, opens


def relation_rings(rel, snap):
    """Собирает outer/inner кольца мультиполигона/здания. Возвращает (outers, inners, incomplete)."""
    members = rel.get("members", [])
    way_members = [m for m in members if m.get("type") == "way" and m.get("ref") in snap.ways]
    if not way_members:
        return [], [], True
    rtype = rel.get("tags", {}).get("type")
    if rtype == "building":
        outlines = [m for m in way_members if m.get("role") == "outline"]
        outer_m = outlines if outlines else [m for m in way_members if m.get("role") in (None, "", "outer")]
        inner_m = []
    else:
        outer_m = [m for m in way_members if m.get("role") in (None, "", "outer")]
        inner_m = [m for m in way_members if m.get("role") == "inner"]
    outer_pieces = [snap.way_node_refs(m["ref"]) for m in outer_m]
    inner_pieces = [snap.way_node_refs(m["ref"]) for m in inner_m]
    outer_rings, outer_open = stitch_chains(outer_pieces)
    inner_rings, inner_open = stitch_chains(inner_pieces)
    incomplete = bool(outer_open) or (len(outer_pieces) == 0)
    return outer_rings, inner_rings, incomplete


def is_closed_way(way):
    refs = way.get("nodes", [])
    tags = way.get("tags", {})
    if len(refs) < 4:
        return False
    if tags.get("area") == "yes":
        return True
    return refs[0] == refs[-1]


def classify_context_building(tags):
    b = (tags.get("building") or "").lower()
    amenity = (tags.get("amenity") or "").lower()
    if b == "dormitory" or amenity == "dormitory":
        return "dormitory"
    if b in ("university", "college") or amenity == "university":
        return "university"
    if b in ("school", "kindergarten") or amenity == "school":
        return "school"
    if b in ("hospital", "clinic") or amenity in ("hospital", "clinic"):
        return "hospital"
    if b in ("apartments", "residential", "house", "detached", "terrace",
             "semidetached_house", "bungalow", "hut"):
        return "residential"
    if b in ("retail", "commercial", "office", "supermarket", "kiosk", "hotel", "mall"):
        return "commercial"
    if b in ("industrial", "warehouse", "manufacture", "garages", "garage", "hangar"):
        return "industrial"
    if b in ("service", "public", "civic", "roof", "construction", "ruins", "yes", ""):
        return "other"
    return "other"


def make_context_building(poly_open, holes_open, tags):
    """poly_open — кольцо без повтора последней точки (сырые метры); holes_open — список таких же."""
    clipped = clip_polygon(poly_open, BOX)
    if len(clipped) < 3:
        return None
    simp = simplify_ring(clipped + [clipped[0]], TOL_BUILDING)
    if not simp:
        return None
    ring = finish_ring(simp, min_area=4.0)
    if not ring:
        return None
    holes_out = []
    for h in holes_open:
        hc = clip_polygon(h, BOX)
        if len(hc) < 3:
            continue
        hs = simplify_ring(hc + [hc[0]], TOL_BUILDING)
        hr = finish_ring(hs, min_area=4.0) if hs else None
        if hr and point_in_ring(hr[0], ring[:-1]):
            if ring_area(hr) > 0:
                hr.reverse()  # дыры — по часовой стрелке
            holes_out.append(hr)
    rec = {"poly": ring}
    if holes_out:
        rec["holes"] = holes_out
    rec["kind"] = classify_context_building(tags)
    levels = clean_num(parse_number(tags.get("building:levels")))
    height = clean_num(parse_number(tags.get("height")))
    if height is None:
        height = clean_num(parse_number(tags.get("building:height")))
    name = norm_text(tags.get("name"))
    if levels is not None:
        rec["levels"] = levels
    if height is not None:
        rec["height"] = height
    if name:
        rec["name"] = name
    return rec


# ----------------------------------------------------------------------------
# сборка
# ----------------------------------------------------------------------------

def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--osm", default=str(OSM))
    ap.add_argument("--out", default=str(OUT))
    args = ap.parse_args()

    snap = OsmSnapshot(args.osm)
    used_ids = set()
    relation_stats = {"used": 0, "skipped": 0}
    dropped = {"degenerate": 0, "outside": 0, "missingNodes": 0}

    water_polygons = []
    water_lines = []
    embankments = []
    water_bridges = []
    water_bridge_names = set()
    parks = []
    roads_major = []
    roads_minor = []
    roads_rail = []
    bridges = []
    context_buildings = []

    # ------------------------------------------------------------ river axis
    river_pts = []
    for wid in RIVER_WAYS:
        pts = snap.way_points(wid)
        if not pts:
            continue
        if river_pts and dist2(river_pts[-1], pts[0]) < 1.0:
            pts = pts[1:]
        river_pts.extend(pts)
    if not river_pts:
        # страховка: ось из layout.md
        river_pts = list(RIVER_AXIS_REF)
    # отсекаем далёкие точки: от окрестности (642,-727) до (47,299)
    i_start = min(range(len(river_pts)), key=lambda i: dist2(river_pts[i], RIVER_AXIS_REF[0]))
    i_end = min(range(len(river_pts)), key=lambda i: dist2(river_pts[i], RIVER_AXIS_REF[-1]))
    if i_start > i_end:
        i_start, i_end = i_end, i_start
    axis_raw = river_pts[i_start:i_end + 1]
    axis_simpl = simplify_line(axis_raw, 0.2) or axis_raw
    river_points = []
    for p in axis_simpl:
        q = round_pt(p)
        if not river_points or river_points[-1] != q:
            river_points.append(q)
    if river_points:
        used_ids.add(("way", RIVER_WAYS[0]))
        used_ids.add(("way", RIVER_WAYS[1]))

    # --------------------------------------------------------------- bridges
    def water_bridge_add(name, kind, points):
        if not points or len(points) < 2:
            return
        rec = {"name": name, "kind": kind, "points": points}
        water_bridges.append(rec)
        bridges.append(rec)
        if name:
            water_bridge_names.add(name)

    # Госпитальный мост w160151800 — площадной контур (man_made=bridge)
    gp = snap.way_points(GOSPITAL_BRIDGE_WAY)
    if gp:
        if is_closed_way(snap.ways[GOSPITAL_BRIDGE_WAY]):
            ring = clean_ring(gp)
            clipped = clip_polygon(ring, BOX)
            out = []
            for p in clipped:
                q = round_pt(p)
                if not out or out[-1] != q:
                    out.append(q)
            if len(out) >= 3:
                if out[0] != out[-1]:
                    out.append(out[0])
                water_bridge_add("Госпитальный мост", "bridge", out)
                used_ids.add(("way", GOSPITAL_BRIDGE_WAY))

    # Пешеходный переход w1217994895 — только участок через воду
    fp = snap.way_points(FOOTBRIDGE_WAY)
    if fp and river_points:
        half = RIVER_WIDTH / 2.0

        def dist_to_river(pt):
            best = 1e18
            for i in range(len(river_points) - 1):
                ax, ay = river_points[i]
                bx, by = river_points[i + 1]
                dx, dy = bx - ax, by - ay
                L = dx * dx + dy * dy
                t = 0.0 if L == 0 else max(0.0, min(1.0, ((pt[0] - ax) * dx + (pt[1] - ay) * dy) / L))
                d = math.hypot(pt[0] - (ax + t * dx), pt[1] - (ay + t * dy))
                if d < best:
                    best = d
            return best

        dists = [dist_to_river(p) for p in fp]
        runs = []
        i = 0
        while i < len(fp):
            if dists[i] <= half + 3.0:
                j = i
                while j + 1 < len(fp) and dists[j + 1] <= half + 3.0:
                    j += 1
                # только сам участок в полосе воды (без захода на берег)
                runs.append((i, j))
                i = j + 1
            else:
                i += 1
        for a, b in runs:
            seg = fp[a:b + 1]
            line = finish_line(seg, 0.5, min_len=3.0)
            if line:
                water_bridge_add(FOOTBRIDGE_NAME, "footbridge", line)
                used_ids.add(("way", FOOTBRIDGE_WAY))
    # если переход не пересекает найденную ось — не подменяем его всей ломаной

    # ---------------------------------------------------------------- ways
    for wid, way in snap.ways.items():
        tags = way.get("tags", {})
        if not tags:
            continue
        pts = snap.way_points(wid)
        if pts is None:
            if any(k in tags for k in ("building", "highway", "waterway", "natural", "leisure", "landuse", "railway", "bridge")):
                dropped["missingNodes"] += 1
            continue
        if len(pts) < 2:
            continue
        closed = is_closed_way(way)
        name = norm_text(tags.get("name"))

        # --- мосты (bridge=yes и др.) ---
        br = tags.get("bridge")
        if br and br != "no" and wid != FOOTBRIDGE_WAY and wid != GOSPITAL_BRIDGE_WAY:
            hw = tags.get("highway")
            kind = "footbridge" if hw in ("footway", "path", "pedestrian", "steps") else "bridge"
            for part in clip_polyline(pts, BOX):
                line = finish_line(part, 1.0, min_len=2.0)
                if line:
                    rec = {"name": name, "kind": kind, "points": line}
                    bridges.append(rec)
                    # если мост реально пересекает воду — дублируем в water.bridges
                    if river_points:
                        rd = clean_ring(river_points)
                        if any(point_in_ring(p, rd) or _min_dist(p, rd) <= RIVER_WIDTH / 2.0 + 2.0 for p in line[::max(1, len(line) - 1)]):
                            water_bridges.append(rec)
                            if name:
                                water_bridge_names.add(name)
                    used_ids.add(("way", wid))

        # --- вода: полигоны ---
        is_water_poly = closed and (
            tags.get("natural") == "water"
            or tags.get("waterway") == "riverbank"
            or tags.get("water") in ("river", "lake", "pond", "reservoir", "canal")
        )
        if is_water_poly and len(pts) >= 4:
            open_ring = pts[:-1] if dist2(pts[0], pts[-1]) < 0.01 else pts
            clipped = clip_polygon(open_ring, BOX)
            if len(clipped) >= 3:
                simp = simplify_ring(clipped + [clipped[0]], TOL_WATER)
                ring = finish_ring(simp, min_area=5.0) if simp else None
                if ring:
                    water_polygons.append(ring)
                    used_ids.add(("way", wid))
                    continue

        # --- вода: линии (ручьи/каналы; река идёт отдельно в water.river) ---
        ww = tags.get("waterway")
        if ww in ("stream", "canal", "drain") and not closed and wid not in RIVER_WAYS:
            width = clean_num(parse_number(tags.get("width")))
            for part in clip_polyline(pts, BOX):
                line = finish_line(part, TOL_WATER)
                if line:
                    water_lines.append({"name": name, "points": line, "width": width})
                    used_ids.add(("way", wid))

        # --- набережные ---
        is_emb = (
            tags.get("waterway") == "riverbank"
            or tags.get("embankment") == "yes"
            or tags.get("man_made") == "embankment"
            or ("набережн" in name.lower() and tags.get("highway"))
        )
        if is_emb and wid not in RIVER_WAYS:
            for part in clip_polyline(pts, BOX):
                line = finish_line(part, TOL_ROAD)
                if line:
                    embankments.append({"name": name, "points": line})
                    used_ids.add(("way", wid))

        # --- парки ---
        park_kind = None
        for (k, v), kind in PARK_KINDS.items():
            if tags.get(k) == v:
                park_kind = kind
                break
        if park_kind and closed and len(pts) >= 4:
            open_ring = pts[:-1] if dist2(pts[0], pts[-1]) < 0.01 else pts
            clipped = clip_polygon(open_ring, BOX)
            if len(clipped) >= 3:
                simp = simplify_ring(clipped + [clipped[0]], TOL_PARK)
                ring = finish_ring(simp, min_area=10.0) if simp else None
                if ring:
                    parks.append({"name": name, "poly": ring, "kind": park_kind})
                    used_ids.add(("way", wid))

        # --- дороги ---
        hw = tags.get("highway")
        if hw in MAJOR_ROADS or hw in MINOR_ROADS:
            for part in clip_polyline(pts, BOX):
                line = finish_line(part, TOL_ROAD)
                if line:
                    rec = {"name": name, "points": line}
                    if hw in MAJOR_ROADS:
                        roads_major.append((hw, wid, rec))
                    else:
                        roads_minor.append(rec)
                    used_ids.add(("way", wid))

        # --- железная дорога ---
        rw = tags.get("railway")
        if rw in ("rail", "tram"):
            for part in clip_polyline(pts, BOX):
                line = finish_line(part, TOL_ROAD)
                if line:
                    roads_rail.append({"name": name, "points": line})
                    used_ids.add(("way", wid))

        # --- контекстные здания ---
        if "building" in tags and tags.get("building") != "no":
            if wid in EXCLUDED_CAMPUS_WAYS:
                continue
            if not closed:
                dropped["degenerate"] += 1
                continue
            if "building:part" in tags and "building" not in tags:
                continue
            open_ring = pts[:-1] if dist2(pts[0], pts[-1]) < 0.01 else pts
            rec = make_context_building(open_ring, [], tags)
            if rec:
                context_buildings.append(rec)
                used_ids.add(("way", wid))
            else:
                dropped["degenerate"] += 1

    # ----------------------------------------------------------- relations
    for rel in snap.relation_list:
        rid = rel["id"]
        tags = rel.get("tags", {})
        rtype = tags.get("type")
        if rtype not in ("multipolygon", "building"):
            continue
        if rid in EXCLUDED_CAMPUS_RELATIONS:
            continue
        is_building = "building" in tags or rtype == "building"
        is_water = tags.get("natural") == "water" or tags.get("waterway") == "riverbank" or tags.get("water") in ("river", "lake", "pond", "reservoir")
        park_kind = None
        for (k, v), kind in PARK_KINDS.items():
            if tags.get(k) == v:
                park_kind = kind
                break
        if not (is_building or is_water or park_kind):
            continue
        # дубли way-зданий: если все outer-ways уже помечены building
        if is_building:
            outer_refs = [m["ref"] for m in rel.get("members", [])
                          if m.get("type") == "way" and m.get("ref") in snap.ways
                          and m.get("role") in (None, "", "outer", "outline")]
            if outer_refs and all("building" in snap.ways[r].get("tags", {}) for r in outer_refs):
                relation_stats["skipped"] += 1
                continue
        outer_node_rings, inner_node_rings, incomplete = relation_rings(rel, snap)
        if incomplete or not outer_node_rings:
            relation_stats["skipped"] += 1
            continue
        outer_rings = []
        for rm in outer_node_rings:
            coords = []
            ok = True
            for nid in rm:
                ll = snap.nodes.get(nid)
                if ll is None:
                    ok = False
                    break
                coords.append(project_latlon(ll[0], ll[1]))
            if not ok or len(coords) < 4:
                continue
            if dist2(coords[0], coords[-1]) < 0.01:
                coords = coords[:-1]
            outer_rings.append(coords)
        inner_rings = []
        for rm in inner_node_rings:
            coords = []
            ok = True
            for nid in rm:
                ll = snap.nodes.get(nid)
                if ll is None:
                    ok = False
                    break
                coords.append(project_latlon(ll[0], ll[1]))
            if not ok or len(coords) < 4:
                continue
            if dist2(coords[0], coords[-1]) < 0.01:
                coords = coords[:-1]
            inner_rings.append(coords)
        if not outer_rings:
            relation_stats["skipped"] += 1
            continue

        any_added = False
        if is_building:
            for outer in outer_rings:
                holes = [h for h in inner_rings if point_in_ring(h[0], outer)]
                rec = make_context_building(outer, holes, tags)
                if rec:
                    context_buildings.append(rec)
                    any_added = True
        elif is_water:
            for outer in outer_rings:
                clipped = clip_polygon(outer, BOX)
                if len(clipped) < 3:
                    continue
                simp = simplify_ring(clipped + [clipped[0]], TOL_WATER)
                ring = finish_ring(simp, min_area=5.0) if simp else None
                if ring:
                    water_polygons.append(ring)
                    any_added = True
        else:
            name = norm_text(tags.get("name"))
            for outer in outer_rings:
                clipped = clip_polygon(outer, BOX)
                if len(clipped) < 3:
                    continue
                simp = simplify_ring(clipped + [clipped[0]], TOL_PARK)
                ring = finish_ring(simp, min_area=10.0) if simp else None
                if ring:
                    parks.append({"name": name, "poly": ring, "kind": park_kind})
                    any_added = True
        if any_added:
            relation_stats["used"] += 1
            used_ids.add(("relation", rid))
        else:
            relation_stats["skipped"] += 1

    # ------------------------------------------------------------- сортировка
    rank = {h: i for i, h in enumerate(MAJOR_ROADS)}
    roads_major.sort(key=lambda x: rank.get(x[0], 99))
    major_out = [rec for _, _, rec in roads_major]

    # дерево/парки/вода: детерминированный порядок по размеру (крупные раньше)
    parks.sort(key=lambda p: -abs(ring_area(p["poly"])))
    water_polygons.sort(key=lambda p: -abs(ring_area(p)))
    # здания контекста: по площади убыв. (крупные фоновые первыми, мелкие поверх)
    context_buildings.sort(key=lambda b: -abs(ring_area(b["poly"])))

    out = {
        "schema": "navigator.osm-context/1",
        "projection": {"lat0": PROJ_LAT0, "lon0": PROJ_LON0, "kx": PROJ_KX, "ky": PROJ_KY},
        "bbox": {"x0": MIN_X, "y0": MIN_Y, "x1": MAX_X, "y1": MAX_Y},
        "water": {
            "riverName": RIVER_NAME,
            "river": {"name": RIVER_NAME, "points": river_points, "width": RIVER_WIDTH},
            "polygons": water_polygons,
            "lines": water_lines,
            "bridges": water_bridges,
            "embankments": embankments,
        },
        "parks": parks,
        "roads": {
            "major": major_out,
            "minor": roads_minor,
            "rail": roads_rail,
        },
        "bridges": bridges,
        "buildings": context_buildings,
        "stats": {
            "elementsUsed": len(used_ids),
            "water": len(water_polygons) + (1 if river_points else 0) + len(water_lines),
            "waterPolygons": len(water_polygons),
            "riverPoints": len(river_points),
            "parks": len(parks),
            "roads": len(major_out) + len(roads_minor) + len(roads_rail),
            "roadsMajor": len(major_out),
            "roadsMinor": len(roads_minor),
            "roadsRail": len(roads_rail),
            "bridges": len(bridges),
            "waterBridges": len(water_bridges),
            "embankments": len(embankments),
            "buildings": len(context_buildings),
            "relationsUsed": relation_stats["used"],
            "relationsSkipped": relation_stats["skipped"],
            "droppedDegenerate": dropped["degenerate"],
        },
    }

    out_path = Path(args.out)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    text = json.dumps(out, ensure_ascii=False, separators=(",", ":"))
    out_path.write_text(text, encoding="utf-8")

    st = out["stats"]
    print(f"osm-context.json: {out_path.stat().st_size} bytes")
    print(f"  river: {len(river_points)} points, width {RIVER_WIDTH}; water polygons={len(water_polygons)}, lines={len(water_lines)}, embankments={len(embankments)}")
    print(f"  parks: {len(parks)}; bridges: {len(bridges)} (water={len(water_bridges)})")
    print(f"  roads: major={len(major_out)}, minor={len(roads_minor)}, rail={len(roads_rail)}")
    print(f"  context buildings: {len(context_buildings)}")
    print(f"  stats: {json.dumps(st, ensure_ascii=False)}")


def _min_dist(pt, ring):
    best = 1e18
    n = len(ring)
    for i in range(n - 1):
        ax, ay = ring[i]
        bx, by = ring[i + 1]
        dx, dy = bx - ax, by - ay
        L = dx * dx + dy * dy
        t = 0.0 if L == 0 else max(0.0, min(1.0, ((pt[0] - ax) * dx + (pt[1] - ay) * dy) / L))
        d = math.hypot(pt[0] - (ax + t * dx), pt[1] - (ay + t * dy))
        if d < best:
            best = d
    return best


if __name__ == "__main__":
    main()
