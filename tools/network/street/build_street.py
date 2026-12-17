#!/usr/bin/env python3
"""Сборка уличной пешеходной сети кампуса: navigator/public/network/street.json.

Источники (только локальные):
  .studio/nav-ref/osm.json            — снимок OpenStreetMap (© OpenStreetMap contributors, ODbL 1.0)
  navigator/public/data/site-layout.json — контуры и названия корпусов (atlasId)
  .studio/nav-ref/layout.md, network.md  — проекция, опорные точки подходов

Правила:
  * только публичные пешеходные пути OSM: highway in (footway, steps, path, pedestrian)
    или тег footway; access=private|no исключаются;
  * берётся одна связная компонента в локальной области кампуса (bbox AREA);
  * рёбра — вдоль подтверждённых OSM-линий, без «прямых через стены/проезжие части»;
  * пешеходный мост через Яузу w1217994895 и неполный переход w1002324895 не включаются;
  * тоннель под Госпитальной улицей у Госпитального переулка (w316603147 + ступени/подходы)
    включается как есть; его устья помечаются узлами kind=entrance с подписями;
  * 15 корпусных узлов b:* привязываются к ближайшей публичной точке сети (без стен);
    устья тоннеля и короткий стык у выхода тоннеля (3.2 м, в OSM — через служебный проезд
    w972531253) добавляются явно.

Запуск: python3 navigator/tools/network/street/build_street.py
"""
from __future__ import annotations

import json
import math
from collections import defaultdict, deque
from pathlib import Path

ROOT = Path(__file__).resolve().parents[4]
OSM_PATH = ROOT / ".studio" / "nav-ref" / "osm.json"
SITE_PATH = ROOT / "navigator" / "public" / "data" / "site-layout.json"
OUT_PATH = ROOT / "navigator" / "public" / "network" / "street.json"

LAT0, LON0, KX, KY = 55.766, 37.685, 62770.0, 111320.0
# Локальная область кампуса и ближайших улиц (метры, x восток, y юг).
AREA = (-350.0, 600.0, -930.0, 210.0)

EXCLUDED_WAYS = {
    1217994895: "пешеходный мост через Яузу на восточный берег (не ведёт к УЛК)",
    1002324895: "неполный переход: второй конец на проезжей части без продолжения",
}

# Корпусные узлы: id -> (label, aliases, режим привязки, ref)
# mode: 'ref' — ближайшая точка сети к опорной точке layout.md;
#       'edge' — ближайшая точка сети к контуру корпуса;
#       'center' — ближайшая точка сети к центру корпуса (вне контура).
BUILDINGS = {
    5: ("Сварочный", ["Сварочный корпус"], "edge", None),
    7: ("Спецмашиностроение", ["Машиностроение", "М", "D2"], "edge", None),
    8: ("Учебное здание на 2-й Бауманской, 7", ["Учебное здание", "2-я Бауманская, 7"], "edge", None),
    11: ("Медицинский центр", ["Медцентр", "C1"], "center", None),
    12: ("Энергомашиностроение", ["Э", "Энергомаш", "D1"], "ref", (280.0, -294.0)),
    18: ("Стилобат", ["D3/D4", "Стилобат D3/D4"], "edge", None),
    19: ("ГУК", ["Главный учебный корпус", "проходная №1", "ГУК, проходная №1"], "ref", (-70.0, -91.0)),
    20: ("УЛК", ["Учебно-лабораторный корпус"], "ref", (370.0, -547.0)),
    28: ("Биомед", ["Центр биомедицинских систем и технологий", "C2"], "edge", None),
    29: ("НТС", ["Инжиниринговый центр", "C6"], "edge", None),
    37: ("Фанагорийские казармы", ["B3"], "edge", None),
    38: ("Химлаборатория", ["Химлаб", "ХимЛаб", "B1"], "edge", None),
    39: ("ПИШ", ["B9", "Передовая инженерная школа"], "edge", None),
    45: ("Конгресс-холл", ["B4", "B4К", "Конгресс-центр"], "ref", (-239.0, -69.0)),
    47: ("Квантум Парк", ["B2", "Квантум"], "edge", None),
}

TUNNEL_W = (274.0, -552.5)   # устье со стороны кампуса (OSM node 3227355192)
TUNNEL_E = (322.2, -541.0)   # устье у УЛК / выход к тротуару (OSM node 3227355188)
TUNNEL_LINK_A = (319.6, -539.2)  # узел 1316495870 (стык у выхода тоннеля)

ROADS = {
    "motorway", "trunk", "primary", "secondary", "tertiary", "residential",
    "unclassified", "living_street", "motorway_link", "trunk_link", "primary_link",
    "secondary_link", "tertiary_link", "service",
}


def project(lat, lon):
    return ((lon - LON0) * KX, (LAT0 - lat) * KY)


def dist(a, b):
    return math.hypot(a[0] - b[0], a[1] - b[1])


def is_walk_public(tags):
    hw = tags.get("highway")
    if not (hw in ("footway", "steps", "path", "pedestrian") or tags.get("footway")):
        return False
    if tags.get("access") in ("private", "no"):
        return False
    return True


def in_area(p):
    return AREA[0] <= p[0] <= AREA[1] and AREA[2] <= p[1] <= AREA[3]


def point_seg_closest(p, a, b):
    """(distance, t, closest_point) for point p to segment a-b."""
    ax, ay = a
    bx, by = b
    dx, dy = bx - ax, by - ay
    den = dx * dx + dy * dy
    if den == 0.0:
        return dist(p, a), 0.0, a
    t = ((p[0] - ax) * dx + (p[1] - ay) * dy) / den
    t = max(0.0, min(1.0, t))
    q = (ax + t * dx, ay + t * dy)
    return dist(p, q), t, q


def seg_intersection(p1, p2, p3, p4):
    x1, y1 = p1
    x2, y2 = p2
    x3, y3 = p3
    x4, y4 = p4
    d = (x2 - x1) * (y4 - y3) - (y2 - y1) * (x4 - x3)
    if abs(d) < 1e-12:
        return None
    t = ((x3 - x1) * (y4 - y3) - (y3 - y1) * (x4 - x3)) / d
    u = ((x3 - x1) * (y2 - y1) - (y3 - y1) * (x2 - x1)) / d
    if 0.0 <= t <= 1.0 and 0.0 <= u <= 1.0:
        return (x1 + t * (x2 - x1), y1 + t * (y2 - y1))
    return None


def seg_seg_closest(a, b, c, d):
    """Возвращает (distance, point_on_cd) для двух отрезков (2D)."""
    inter = seg_intersection(a, b, c, d)
    if inter is not None:
        return 0.0, inter
    best = None
    for p in (a, b):
        dd, _, q = point_seg_closest(p, c, d)
        if best is None or dd < best[0]:
            best = (dd, q)
    for p in (c, d):
        dd, _, _ = point_seg_closest(p, a, b)
        if best is None or dd < best[0]:
            best = (dd, p)
    return best


def ring_segments(ring):
    return [(ring[i], ring[(i + 1) % len(ring)]) for i in range(len(ring))]


def building_rings(b):
    rings = [b["outer"]]
    for part in (b.get("parts") or []):
        if isinstance(part, dict) and part.get("outer"):
            rings.append(part["outer"])
    return [r for r in rings if len(r) >= 3]


def point_in_rings(p, rings):
    x, y = p
    inside = False
    for poly in rings:
        n = len(poly)
        for i in range(n):
            x1, y1 = poly[i]
            x2, y2 = poly[(i + 1) % n]
            if (y1 > y) != (y2 > y):
                xi = x1 + (y - y1) * (x2 - x1) / (y2 - y1)
                if x < xi:
                    inside = not inside
    return inside


def main():
    osm = json.loads(OSM_PATH.read_text(encoding="utf-8"))
    site = json.loads(SITE_PATH.read_text(encoding="utf-8"))
    elements = osm["elements"]
    onodes = {e["id"]: e for e in elements if e["type"] == "node"}
    oways = {e["id"]: e for e in elements if e["type"] == "way"}
    P = {nid: project(n["lat"], n["lon"]) for nid, n in onodes.items()}
    buildings = {b["atlasId"]: b for b in site["buildings"]}

    # 1. Отбор публичных walk-way и рёбер внутри локальной области.
    raw_edges = []  # (u, v, way_id)
    seen_pairs = set()
    for wid in sorted(oways):
        if wid in EXCLUDED_WAYS:
            continue
        w = oways[wid]
        t = w.get("tags", {})
        if not is_walk_public(t):
            continue
        ns = [n for n in w["nodes"] if n in onodes]
        for u, v in zip(ns, ns[1:]):
            if u == v:
                continue
            if not (in_area(P[u]) and in_area(P[v])):
                continue
            key = (min(u, v), max(u, v))
            if key in seen_pairs:
                continue
            seen_pairs.add(key)
            raw_edges.append((u, v, wid))

    # 2. Компоненты связности; оставить наибольшую.
    adj = defaultdict(set)
    for u, v, _ in raw_edges:
        adj[u].add(v)
        adj[v].add(u)
    seen = set()
    comps = []
    for n in sorted(adj):
        if n in seen:
            continue
        q = deque([n])
        seen.add(n)
        comp = set()
        while q:
            cur = q.popleft()
            comp.add(cur)
            for nb in adj[cur]:
                if nb not in seen:
                    seen.add(nb)
                    q.append(nb)
        comps.append(comp)
    comps.sort(key=len, reverse=True)
    main_comp = comps[0]
    edges0 = [(u, v, wid) for u, v, wid in raw_edges if u in main_comp and v in main_comp]
    segs = [(P[u], P[v], i) for i, (u, v, _) in enumerate(edges0)]
    print(f"walk edges in main comp: {len(edges0)}, nodes: {len(main_comp)}, components: {len(comps)}")

    # 3. Привязка корпусных узлов.
    anchors = {}
    for bid in sorted(BUILDINGS):
        label, aliases, mode, ref = BUILDINGS[bid]
        rings = building_rings(buildings[bid])
        if mode == "ref":
            p = ref
            best = None
            for a, b, idx in segs:
                dd, tt, q = point_seg_closest(p, a, b)
                if best is None or dd < best[0]:
                    best = (dd, idx, tt, q)
            dist0, eidx, tt, q = best
            anchor = {"point": q, "edge": eidx, "t": tt, "dist": dist0, "mode": mode}
        elif mode == "center":
            p = tuple(buildings[bid]["center"])
            best = None
            for a, b, idx in segs:
                dd, tt, q = point_seg_closest(p, a, b)
                if point_in_rings(q, rings):
                    dd += 1e6
                if best is None or dd < best[0]:
                    best = (dd, idx, tt, q)
            dist0, eidx, tt, q = best
            anchor = {"point": q, "edge": eidx, "t": tt, "dist": dist0, "mode": mode}
        else:
            best = None
            for ring in rings:
                for a, b in ring_segments(ring):
                    for c, d, idx in segs:
                        dd, q = seg_seg_closest(a, b, c, d)
                        if best is None or dd < best[0]:
                            best = (dd, idx, q)
            dist0, eidx, q = best
            u, v, _ = edges0[eidx]
            _, tt, _ = point_seg_closest(q, P[u], P[v])
            anchor = {"point": q, "edge": eidx, "t": tt, "dist": dist0, "mode": mode}
        u, v, _ = edges0[anchor["edge"]]
        if dist(anchor["point"], P[u]) < 0.15:
            anchor["vertex"] = u
        elif dist(anchor["point"], P[v]) < 0.15:
            anchor["vertex"] = v
        else:
            anchor["vertex"] = None
        anchors[bid] = anchor
        vin = f"vertex {anchor['vertex']}" if anchor["vertex"] is not None else f"edge {anchor['edge']} t={anchor['t']:.3f}"
        print(f"  b:{bid:<2} {label:<34} ({anchor['point'][0]:7.1f},{anchor['point'][1]:7.1f}) "
              f"mode={anchor['mode']:<6} dist={anchor['dist']:5.1f}m -> {vin}")

    # 4. Специальные узлы тоннеля и стык у выхода.
    def find_vertex(coord, tol=0.15):
        best = None
        for n in main_comp:
            dd = dist(P[n], coord)
            if dd <= tol and (best is None or dd < best[0]):
                best = (dd, n)
        return best[1] if best else None

    v_tw = find_vertex(TUNNEL_W)
    v_te = find_vertex(TUNNEL_E)
    v_la = find_vertex(TUNNEL_LINK_A)
    assert v_tw is not None and v_te is not None and v_la is not None, "tunnel vertices not found"
    special_vertex_ids = {v_tw: "tunnel_w", v_te: "tunnel_e"}

    vertex_owner = {}
    for bid, a in anchors.items():
        if a["vertex"] is not None:
            v = a["vertex"]
            assert v not in special_vertex_ids, f"b:{bid} conflicts with special vertex"
            assert v not in vertex_owner, f"b:{bid} conflicts with b:{vertex_owner.get(v)}"
            vertex_owner[v] = bid

    # 5. Финальные рёбра (с разрезами под якоря) в терминах ключей узлов.
    edge_anchors = defaultdict(list)
    for bid, a in anchors.items():
        if a["vertex"] is None:
            edge_anchors[a["edge"]].append((a["t"], ("b", bid)))

    final_edges = []
    for idx, (u, v, wid) in enumerate(edges0):
        chain = [("v", u)]
        for t, key in sorted(edge_anchors.get(idx, [])):
            chain.append(key)
        chain.append(("v", v))
        for ka, kb in zip(chain, chain[1:]):
            if ka != kb:
                final_edges.append((ka, kb))

    # короткий стык у выхода тоннеля: (319.6,-539.2) <-> (322.2,-541.0)
    final_edges.append((("v", v_la), ("v", v_te)))

    # 6. ID и координаты узлов.
    def key_point(key):
        if key[0] == "v":
            return P[key[1]]
        if key[0] == "b":
            return anchors[key[1]]["point"]
        if key[0] == "e":
            return TUNNEL_W if key[1] == "tunnel_w" else TUNNEL_E
        raise ValueError(key)

    used_v = set()
    for ka, kb in final_edges:
        for k in (ka, kb):
            if k[0] == "v":
                used_v.add(k[1])
    v_to_key = {}
    for bid, a in anchors.items():
        if a["vertex"] is not None:
            v_to_key[a["vertex"]] = ("b", bid)
    for v, name in special_vertex_ids.items():
        v_to_key[v] = ("e", name)
    junction_vs = sorted([v for v in used_v if v not in v_to_key])
    v_to_key.update({v: ("j", i + 1) for i, v in enumerate(junction_vs)})

    def node_id(key):
        if key[0] == "v":
            key = v_to_key[key[1]]
        if key[0] == "b":
            return f"b:{key[1]}"
        if key[0] == "e":
            return f"e:0:{key[1]}"
        if key[0] == "j":
            return f"j:0:{key[1]:04d}"
        raise ValueError(key)

    def rnd(p):
        return [round(p[0], 1), round(p[1], 1)]

    nodes = []
    for bid in sorted(BUILDINGS):
        label, aliases, mode, ref = BUILDINGS[bid]
        nodes.append({
            "id": f"b:{bid}", "sheet": 0, "point": rnd(anchors[bid]["point"]), "kind": "building",
            "building": bid, "label": label, "aliases": aliases,
        })
    tunnel_label = "Подземный переход под Госпитальной улицей у Госпитального переулка"
    nodes.append({
        "id": "e:0:tunnel_w", "sheet": 0, "point": rnd(TUNNEL_W), "kind": "entrance",
        "label": tunnel_label + " (вход со стороны кампуса)",
        "aliases": ["тоннель", "подземный переход", "подход к УЛК"],
    })
    nodes.append({
        "id": "e:0:tunnel_e", "sheet": 0, "point": rnd(TUNNEL_E), "kind": "entrance",
        "label": tunnel_label + " (выход к УЛК)",
        "aliases": ["тоннель", "подземный переход", "выход к УЛК"],
    })
    for v in junction_vs:
        nodes.append({"id": node_id(("v", v)), "sheet": 0, "point": rnd(P[v]), "kind": "junction"})

    # 7. Финальные рёбра: ID, дедупликация, ориентация.
    edge_out = []
    seen_e = set()
    for ka, kb in final_edges:
        na, nb = node_id(ka), node_id(kb)
        if na == nb:
            continue
        key = (na, nb) if na < nb else (nb, na)
        if key in seen_e:
            continue
        seen_e.add(key)
        edge_out.append({"a": key[0], "b": key[1], "kind": "street", "via": []})
    edge_out.sort(key=lambda e: (e["a"], e["b"]))
    nodes.sort(key=lambda n: (0 if n["kind"] == "building" else 1 if n["kind"] == "entrance" else 2, n["id"]))

    doc = {"nodes": nodes, "edges": edge_out}
    OUT_PATH.parent.mkdir(parents=True, exist_ok=True)
    OUT_PATH.write_text(json.dumps(doc, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"written {OUT_PATH.relative_to(ROOT)}: {len(nodes)} nodes, {len(edge_out)} edges")

    # 8. Самопроверка связности.
    g = defaultdict(set)
    ids = {n["id"] for n in nodes}
    for e in edge_out:
        assert e["a"] in ids and e["b"] in ids
        g[e["a"]].add(e["b"])
        g[e["b"]].add(e["a"])
    q = deque([nodes[0]["id"]])
    vis = {nodes[0]["id"]}
    while q:
        u = q.popleft()
        for v in g[u]:
            if v not in vis:
                vis.add(v)
                q.append(v)
    assert len(vis) == len(nodes), f"network disconnected: {len(vis)}/{len(nodes)}"
    print("connectivity: ok; junctions:", sum(1 for n in nodes if n["kind"] == "junction"))


if __name__ == "__main__":
    main()
