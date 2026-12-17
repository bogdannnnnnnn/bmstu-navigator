#!/usr/bin/env python3
"""Проверки уличной пешеходной сети street.json (без внешних зависимостей).

Запуск из корня проекта:
  python3 -m unittest discover -s navigator/tests/network/street -v
  python3 navigator/tests/network/street/test_street.py
"""
from __future__ import annotations

import heapq
import json
import math
import unittest
from collections import defaultdict, deque
from pathlib import Path

ROOT = Path(__file__).resolve().parents[4]
NET_PATH = ROOT / "navigator" / "public" / "network" / "street.json"
OSM_PATH = ROOT / ".studio" / "nav-ref" / "osm.json"
SITE_PATH = ROOT / "navigator" / "public" / "data" / "site-layout.json"

LAT0, LON0, KX, KY = 55.766, 37.685, 62770.0, 111320.0

EXCLUDED_WAYS = {1217994895, 1002324895}
PRIVATE_EXCLUDED_WAYS = {444774810, 524929732, 1537921131, 1537921140, 460170598, 1346330994}
ROAD_HW = {
    "motorway", "trunk", "primary", "secondary", "tertiary", "residential",
    "unclassified", "living_street", "motorway_link", "trunk_link", "primary_link",
    "secondary_link", "tertiary_link", "service",
}
REQUIRED_BUILDINGS = [5, 7, 8, 11, 12, 18, 19, 20, 28, 29, 37, 38, 39, 45, 47]
PRIORITY = [19, 20, 12, 7, 28, 45, 47]


def project(lat, lon):
    return ((lon - LON0) * KX, (LAT0 - lat) * KY)


def pdist(a, b):
    return math.hypot(a[0] - b[0], a[1] - b[1])


def point_seg(p, a, b):
    ax, ay = a
    bx, by = b
    dx, dy = bx - ax, by - ay
    den = dx * dx + dy * dy
    if den == 0.0:
        return pdist(p, a), 0.0
    t = ((p[0] - ax) * dx + (p[1] - ay) * dy) / den
    t = max(0.0, min(1.0, t))
    q = (ax + t * dx, ay + t * dy)
    return pdist(p, q), t


def proper_interior_cross(p1, p2, p3, p4):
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
        return (t, u, (x1 + t * (x2 - x1), y1 + t * (y2 - y1)))
    return None


def point_in_ring(x, y, ring):
    inside = False
    n = len(ring)
    for i in range(n):
        x1, y1 = ring[i]
        x2, y2 = ring[(i + 1) % n]
        if (y1 > y) != (y2 > y):
            xi = x1 + (y - y1) * (x2 - x1) / (y2 - y1)
            if x < xi:
                inside = not inside
    return inside


class Base(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.net = json.loads(NET_PATH.read_text(encoding="utf-8"))
        cls.osm = json.loads(OSM_PATH.read_text(encoding="utf-8"))
        cls.site = json.loads(SITE_PATH.read_text(encoding="utf-8"))
        cls.nodes = {n["id"]: n for n in cls.net["nodes"]}
        cls.edges = cls.net["edges"]
        cls.site_b = {b["atlasId"]: b for b in cls.site["buildings"]}
        els = cls.osm["elements"]
        cls.onodes = {e["id"]: e for e in els if e["type"] == "node"}
        cls.oways = {e["id"]: e for e in els if e["type"] == "way"}
        cls.P = {nid: project(n["lat"], n["lon"]) for nid, n in cls.onodes.items()}
        cls.geom = {}
        for i, e in enumerate(cls.edges):
            cls.geom[i] = [tuple(cls.nodes[e["a"]]["point"])] + [tuple(p) for p in e.get("via", [])] + [tuple(cls.nodes[e["b"]]["point"])]

    def walk_segments(self, include_excluded=False):
        segs = []
        for wid, w in self.oways.items():
            if not include_excluded and wid in EXCLUDED_WAYS:
                continue
            t = w.get("tags", {})
            hw = t.get("highway")
            if not (hw in ("footway", "steps", "path", "pedestrian") or t.get("footway")):
                continue
            if t.get("access") in ("private", "no"):
                continue
            ns = [n for n in w["nodes"] if n in self.onodes]
            for a, b in zip(ns, ns[1:]):
                segs.append((self.P[a], self.P[b], wid, t))
        return segs

    def edge_list(self):
        return list(enumerate(self.edges))


class TestStreetSchema(Base):
    def test_top_level_and_ids(self):
        self.assertEqual(set(self.net.keys()), {"nodes", "edges"})
        self.assertGreater(len(self.nodes), 500)
        self.assertGreater(len(self.edges), 500)
        ids = [n["id"] for n in self.net["nodes"]]
        self.assertEqual(len(ids), len(set(ids)), "duplicate node ids")
        for n in self.net["nodes"]:
            self.assertNotRegex(n["id"], r"\s", f"space in id {n['id']}")
            self.assertEqual(n["sheet"], 0)
            self.assertIn(n["kind"], {"building", "junction", "entrance"})
            self.assertEqual(len(n["point"]), 2)
            for v in n["point"]:
                self.assertIsInstance(v, (int, float))
                self.assertTrue(math.isfinite(v))
            x, y = n["point"]
            self.assertTrue(-350.01 <= x <= 600.01 and -930.01 <= y <= 210.01, f"node out of area: {n['id']} {n['point']}")

    def test_edges_schema(self):
        seen = set()
        for e in self.edges:
            self.assertEqual(set(e.keys()), {"a", "b", "kind", "via"})
            self.assertEqual(e["kind"], "street")
            self.assertIn(e["a"], self.nodes)
            self.assertIn(e["b"], self.nodes)
            self.assertNotEqual(e["a"], e["b"])
            key = tuple(sorted((e["a"], e["b"])))
            self.assertNotIn(key, seen, f"duplicate edge {key}")
            seen.add(key)
            self.assertIsInstance(e["via"], list)
            for p in e["via"]:
                self.assertEqual(len(p), 2)
                self.assertTrue(all(isinstance(v, (int, float)) and math.isfinite(v) for v in p))
            L = sum(pdist(p, q) for p, q in zip(self.geom[self.edges.index(e)], self.geom[self.edges.index(e)][1:]))
            self.assertGreater(L, 0.05, f"zero-length edge {e}")

    def test_buildings(self):
        bnodes = {n["building"]: n for n in self.net["nodes"] if n["kind"] == "building"}
        self.assertEqual(sorted(bnodes), REQUIRED_BUILDINGS)
        for bid in REQUIRED_BUILDINGS:
            n = bnodes[bid]
            self.assertEqual(n["id"], f"b:{bid}")
            b = self.site_b[bid]
            expected_label = "ГУК" if bid == 19 else b["name"]
            self.assertEqual(n["label"], expected_label, f"b:{bid} label")
            self.assertIsInstance(n["aliases"], list)
            self.assertTrue(n["label"])
        for prio in PRIORITY:
            self.assertIn(f"b:{prio}", self.nodes)
            self.assertEqual(self.nodes[f"b:{prio}"]["kind"], "building")
        # Архивные 6 и 9 не представлены.
        self.assertNotIn("b:6", self.nodes)
        self.assertNotIn("b:9", self.nodes)

    def test_tunnel_entrances(self):
        w = self.nodes["e:0:tunnel_w"]
        e = self.nodes["e:0:tunnel_e"]
        self.assertEqual(w["kind"], "entrance")
        self.assertEqual(e["kind"], "entrance")
        self.assertEqual(w["point"], [274.0, -552.5])
        self.assertEqual(e["point"], [322.2, -541.0])
        for n in (w, e):
            self.assertIn("Подземный переход", n["label"])
            self.assertIn("Госпитальн", n["label"])
            self.assertIn("тоннель", n["aliases"])

    def test_building_names_match_site_layout(self):
        # для b:19 в site-layout имя части «Высотка», но уличный узел по ТЗ — ГУК
        for n in self.net["nodes"]:
            if n["kind"] == "building" and n["building"] != 19:
                self.assertEqual(n["label"], self.site_b[n["building"]]["name"])


class TestStreetGeometry(Base):
    def test_connected(self):
        g = defaultdict(set)
        for e in self.edges:
            g[e["a"]].add(e["b"])
            g[e["b"]].add(e["a"])
        start = next(iter(self.nodes))
        seen = {start}
        q = deque([start])
        while q:
            u = q.popleft()
            for v in g[u]:
                if v not in seen:
                    seen.add(v)
                    q.append(v)
        self.assertEqual(len(seen), len(self.nodes), "street network must be single connected component")
        self.assertTrue(all(len(g[n]) >= 1 for n in self.nodes))

    def test_edges_on_public_walkways(self):
        walk = self.walk_segments(include_excluded=False)
        service_link = None
        w = self.oways[972531253]
        ns = [n for n in w["nodes"] if n in self.onodes]
        for a, b in zip(ns, ns[1:]):
            pa, pb = self.P[a], self.P[b]
            if (abs(pa[0] - 319.6) < 0.2 and abs(pa[1] + 539.2) < 0.2 and
                    abs(pb[0] - 322.2) < 0.2 and abs(pb[1] + 541.0) < 0.2):
                service_link = (pa, pb)
        self.assertIsNotNone(service_link, "service link segment not found in OSM way 972531253")
        for i, e in enumerate(self.edges):
            pts = self.geom[i]
            is_link = (
                (e["a"] == "e:0:tunnel_e" or e["b"] == "e:0:tunnel_e") and
                sorted([tuple(self.nodes[e["a"]]["point"]), tuple(self.nodes[e["b"]]["point"])]) ==
                sorted([(319.6, -539.2), (322.2, -541.0)])
            )
            for p, q in zip(pts, pts[1:]):
                for k in range(5):
                    t = k / 4.0
                    s = (p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t)
                    d = min(point_seg(s, a, b)[0] for a, b, _, _ in walk)
                    if d > 0.35 and is_link:
                        d = point_seg(s, *service_link)[0]
                    self.assertLessEqual(d, 0.35, f"edge {e['a']}–{e['b']} not on public walkway (d={d:.2f})")

    def test_tunnel_link_is_only_service_exception(self):
        # Ровно один стык у выхода тоннеля (319.6,-539.2)-(322.2,-541.0) (3.2 м).
        link_edges = []
        for e in self.edges:
            pa = tuple(self.nodes[e["a"]]["point"])
            pb = tuple(self.nodes[e["b"]]["point"])
            if sorted([pa, pb]) == sorted([(319.6, -539.2), (322.2, -541.0)]):
                link_edges.append(e)
        self.assertEqual(len(link_edges), 1)
        self.assertIn("e:0:tunnel_e", (link_edges[0]["a"], link_edges[0]["b"]))

    def test_no_nodes_or_edges_in_site_buildings(self):
        # Ни одна точка сети не внутри контура корпусов; рёбра не пересекают стены.
        rings = []
        for bid, b in self.site_b.items():
            rs = [b["outer"]]
            for part in (b.get("parts") or []):
                if isinstance(part, dict) and part.get("outer"):
                    rs.append(part["outer"])
            for r in rs:
                if len(r) >= 3:
                    rings.append((bid, r))
        for n in self.net["nodes"]:
            x, y = n["point"]
            for bid, ring in rings:
                self.assertFalse(point_in_ring(x, y, ring), f"node {n['id']} inside building {bid}")
        for i, e in enumerate(self.edges):
            pts = self.geom[i]
            for p, q in zip(pts, pts[1:]):
                mid = ((p[0] + q[0]) / 2, (p[1] + q[1]) / 2)
                for bid, ring in rings:
                    self.assertFalse(point_in_ring(mid[0], mid[1], ring),
                                     f"edge {e['a']}–{e['b']} inside building {bid}")
                    for j in range(len(ring)):
                        a, c = ring[j], ring[(j + 1) % len(ring)]
                        it = proper_interior_cross(p, q, a, c)
                        if it is not None:
                            t, u, _ = it
                            if 0.0 < t < 1.0 and 0.0 < u < 1.0:
                                self.fail(f"edge {e['a']}–{e['b']} crosses wall of building {bid}")

    def test_no_road_crossings_outside_crossings_or_tunnel(self):
        # Дорожные сегменты на поверхности (без подземного ТТК).
        roads = []
        for wid, w in self.oways.items():
            t = w.get("tags", {})
            hw = t.get("highway")
            if hw in ROAD_HW and t.get("area") != "yes":
                if t.get("tunnel") == "yes" or (t.get("layer") and float(t.get("layer")) < 0):
                    continue
                ns = [n for n in w["nodes"] if n in self.onodes]
                for a, b in zip(ns, ns[1:]):
                    roads.append((self.P[a], self.P[b], wid, hw))
        walk = self.walk_segments(include_excluded=False)
        for i, e in enumerate(self.edges):
            pts = self.geom[i]
            # теги покрывающих walk-way (по 5 выборкам)
            cover_tags = []
            for p, q in zip(pts, pts[1:]):
                for k in range(1, 5):
                    t = k / 5.0
                    s = (p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t)
                    best = min(((point_seg(s, a, b)[0], tg) for a, b, _, tg in walk), key=lambda r: r[0])
                    if best[0] < 0.4:
                        cover_tags.append(best[1])
            allowed_tag = any(
                tg.get("footway") == "crossing" or tg.get("highway") == "pedestrian" or
                tg.get("tunnel") in ("yes", "building_passage") or tg.get("bridge") == "yes"
                for tg in cover_tags
            )
            is_link = (
                "e:0:tunnel_e" in (e["a"], e["b"]) and
                sorted([tuple(self.nodes[e["a"]]["point"]), tuple(self.nodes[e["b"]]["point"])]) ==
                sorted([(319.6, -539.2), (322.2, -541.0)])
            )
            if allowed_tag or is_link:
                continue
            for p, q in zip(pts, pts[1:]):
                for a, b, wid, hw in roads:
                    it = proper_interior_cross(p, q, a, b)
                    if it is None:
                        continue
                    t, u, pt = it
                    d_end = min(pdist(pt, p), pdist(pt, q))
                    if d_end < 0.8:
                        continue  # касание/стык у конца ребра (угол, округление 0.1 м)
                    self.fail(f"edge {e['a']}–{e['b']} crosses surface road w{wid} ({hw}) at {pt}")

    def test_tunnel_edge_under_gospitalnaya(self):
        # Ребро тоннеля пересекает Госпитальную улицу (w45510862) в точке ~(296.6,-548.1)
        # и покрыто OSM way 316603147 (tunnel=yes).
        road = []
        for w in self.oways.values():
            t = w.get("tags", {})
            if t.get("highway") == "secondary" and t.get("name") == "Госпитальная улица":
                ns = [n for n in w["nodes"] if n in self.onodes]
                for a, b in zip(ns, ns[1:]):
                    road.append((self.P[a], self.P[b]))
        walk = self.walk_segments()
        found = []
        for i, e in enumerate(self.edges):
            pts = self.geom[i]
            for p, q in zip(pts, pts[1:]):
                for a, b in road:
                    it = proper_interior_cross(p, q, a, b)
                    if it is None:
                        continue
                    t, u, pt = it
                    if 0.001 < t < 0.999 and 0.001 < u < 0.999:
                        # проверяем, каким OSM walk-way покрыто ребро
                        cover = set()
                        for k in range(5):
                            s = (p[0] + (q[0] - p[0]) * (0.1 + 0.2 * k), p[1] + (q[1] - p[1]) * (0.1 + 0.2 * k))
                            best = min(((point_seg(s, wa, wb)[0], wid) for wa, wb, wid, _ in walk), key=lambda r: r[0])
                            if best[0] < 0.35:
                                cover.add(best[1])
                        if 316603147 in cover:
                            found.append((e["a"], e["b"], pt, cover))
        self.assertEqual(len(found), 1, f"expected exactly one tunnel crossing of Госпитальная улица by w316603147, got {found}")
        a, b, pt, cover = found[0]
        self.assertIn(316603147, cover, "crossing must be the mapped tunnel way 316603147")
        self.assertAlmostEqual(pt[0], 296.6, delta=1.0)
        self.assertAlmostEqual(pt[1], -548.1, delta=1.0)

    def test_bridge_and_incomplete_crossing_excluded(self):
        # Пешеходный мост через Яузу (w1217994895) не входит в сеть.
        bw = self.oways[1217994895]
        bridge_pts = [self.P[n] for n in bw["nodes"] if n in self.onodes]
        # узлы моста, не принадлежащие никаким другим публичным walk-way, не должны встречаться в сети
        bridge_unique = []
        for nid in bw["nodes"]:
            if nid not in self.onodes:
                continue
            others = [w for w in self.oways.values()
                      if nid in w["nodes"] and w["id"] != 1217994895 and
                      ((w.get("tags", {}).get("highway") in ("footway", "steps", "path", "pedestrian")) or
                       w.get("tags", {}).get("footway")) and
                      w.get("tags", {}).get("access") not in ("private", "no")]
            if not others:
                bridge_unique.append(self.P[nid])
        self.assertGreater(len(bridge_unique), 5)
        for n in self.net["nodes"]:
            for p in bridge_unique:
                self.assertGreater(pdist(n["point"], p), 0.5,
                                   f"node {n['id']} lies on excluded bridge")
        # ни одно ребро сети не идёт вдоль полотна моста
        for i, e in enumerate(self.edges):
            pts = self.geom[i]
            for p, q in zip(pts, pts[1:]):
                for k in (0.25, 0.5, 0.75):
                    s = (p[0] + (q[0] - p[0]) * k, p[1] + (q[1] - p[1]) * k)
                    d = min(point_seg(s, a, b)[0] for a, b in zip(bridge_pts, bridge_pts[1:]))
                    self.assertGreater(d, 0.5, f"edge {e['a']}–{e['b']} follows excluded bridge")
        # Неполный переход w1002324895 (конец на проезжей части) отсутствует.
        for n in self.net["nodes"]:
            self.assertGreater(pdist(n["point"], (-15.4, -499.6)), 0.4,
                               f"node {n['id']} at incomplete crossing endpoint on roadway")

    def test_private_ways_excluded(self):
        priv_segs = []
        for wid in PRIVATE_EXCLUDED_WAYS:
            w = self.oways.get(wid)
            if not w:
                continue
            ns = [n for n in w["nodes"] if n in self.onodes]
            for a, b in zip(ns, ns[1:]):
                priv_segs.append((self.P[a], self.P[b]))
        self.assertTrue(priv_segs)
        # ни одно ребро сети не идёт вдоль приватных путей (допустимо касание общего узла с публичным тротуаром)
        for i, e in enumerate(self.edges):
            pts = self.geom[i]
            for p, q in zip(pts, pts[1:]):
                for k in (0.25, 0.5, 0.75):
                    s = (p[0] + (q[0] - p[0]) * k, p[1] + (q[1] - p[1]) * k)
                    d = min(point_seg(s, a, b)[0] for a, b in priv_segs)
                    self.assertGreater(d, 0.35, f"edge {e['a']}–{e['b']} follows private way")
        # b:20 привязан к публичному тротуару 1316495870, не к воротам.
        b20 = self.nodes["b:20"]["point"]
        self.assertLess(pdist(b20, (337.8, -518.9)), 0.15)
        self.assertGreater(pdist(b20, (351.4, -522.8)), 10.0)
        self.assertGreater(min(point_seg(b20, a, b)[0] for a, b in priv_segs), 5.0)


class TestStreetRoutes(Base):
    def setUp(self):
        self.adj = defaultdict(list)
        for e in self.edges:
            pa = tuple(self.nodes[e["a"]]["point"])
            pb = tuple(self.nodes[e["b"]]["point"])
            w = pdist(pa, pb)
            self.adj[e["a"]].append((e["b"], w))
            self.adj[e["b"]].append((e["a"], w))

    def shortest(self, s, t):
        dist = {s: 0.0}
        prev = {}
        pq = [(0.0, s)]
        while pq:
            d, u = heapq.heappop(pq)
            if d > dist.get(u, 1e18):
                continue
            if u == t:
                break
            for v, w in self.adj[u]:
                nd = d + w
                if nd < dist.get(v, 1e18):
                    dist[v] = nd
                    prev[v] = u
                    heapq.heappush(pq, (nd, v))
        if t not in dist:
            return None, None
        path = [t]
        while path[-1] != s:
            path.append(prev[path[-1]])
        path.reverse()
        return dist[t], path

    def test_all_buildings_reachable_and_symmetric(self):
        for bid in REQUIRED_BUILDINGS:
            d, path = self.shortest("b:19", f"b:{bid}")
            self.assertIsNotNone(d, f"b:{bid} unreachable")
            if bid == 19:
                self.assertEqual(d, 0.0)
            else:
                self.assertGreater(d, 0.0)
            if bid != 19:
                d2, _ = self.shortest(f"b:{bid}", "b:19")
                self.assertAlmostEqual(d, d2, places=6)
        for s, t in [("b:47", "b:45"), ("b:47", "b:28"), ("b:12", "b:7"),
                     ("b:47", "b:20"), ("b:38", "b:45"), ("b:39", "b:18")]:
            d1, _ = self.shortest(s, t)
            d2, _ = self.shortest(t, s)
            self.assertIsNotNone(d1)
            self.assertAlmostEqual(d1, d2, places=6)

    def test_guk_to_ulk_via_tunnel(self):
        d, path = self.shortest("b:19", "b:20")
        self.assertIsNotNone(d)
        self.assertLess(d, 1000.0)
        self.assertGreater(d, 500.0)
        self.assertIn("e:0:tunnel_w", path)
        self.assertIn("e:0:tunnel_e", path)
        pts = [tuple(self.nodes[n]["point"]) for n in path]
        # ключевые точки тоннеля w316603147 и ступеней w316603144/145
        for key in [(274.0, -552.5), (276.2, -550.3), (284.6, -541.6), (308.2, -554.6), (316.8, -545.9), (322.2, -541.0)]:
            self.assertTrue(any(pdist(p, key) < 0.15 for p in pts), f"tunnel point {key} missing in GUK→ULK path")
        # порядок прохождения: западное устье раньше восточного
        iw = path.index("e:0:tunnel_w")
        ie = path.index("e:0:tunnel_e")
        self.assertLess(iw, ie)
        # маршрут не идёт по мосту w1217994895
        bw = self.oways[1217994895]
        bridge_pts = [self.P[n] for n in bw["nodes"] if n in self.onodes]
        for n in path:
            p = tuple(self.nodes[n]["point"])
            for q in bridge_pts[1:]:
                self.assertGreater(pdist(p, q), 0.5, f"GUK→ULK path uses bridge node {q}")

    def test_guk_to_ulk_reverse(self):
        d, path = self.shortest("b:20", "b:19")
        self.assertIsNotNone(d)
        pts = [tuple(self.nodes[n]["point"]) for n in path]
        self.assertTrue(any(pdist(p, (296.6, -548.1)) < 15.0 for p in pts))
        self.assertLess(path.index("e:0:tunnel_e"), path.index("e:0:tunnel_w"))

    def test_quantum_park_to_guk_via_w1432097320(self):
        d, path = self.shortest("b:47", "b:19")
        self.assertIsNotNone(d)
        self.assertLess(d, 400.0)
        pts = [tuple(self.nodes[n]["point"]) for n in path]
        for key in [(-113.4, -38.8), (-104.7, -35.3), (-95.3, -31.5)]:
            self.assertTrue(any(pdist(p, key) < 0.15 for p in pts), f"crossing point {key} missing in B2→ГУК path")
        # переход пройден именно в направлении площади B → ГУК
        i1 = next(i for i, n in enumerate(path) if pdist(self.nodes[n]["point"], (-113.4, -38.8)) < 0.15)
        i2 = next(i for i, n in enumerate(path) if pdist(self.nodes[n]["point"], (-95.3, -31.5)) < 0.15)
        self.assertLess(i1, i2)

    def test_quantum_park_guk_ulk_chain(self):
        d1, p1 = self.shortest("b:47", "b:19")
        d2, p2 = self.shortest("b:19", "b:20")
        self.assertIsNotNone(d1)
        self.assertIsNotNone(d2)
        self.assertAlmostEqual(d1 + d2, 1074.1, delta=1.0)
        # обратная цепочка
        d3, p3 = self.shortest("b:20", "b:19")
        d4, p4 = self.shortest("b:19", "b:47")
        self.assertAlmostEqual(d3 + d4, d1 + d2, places=5)
        # в прямом и обратном пути есть оба ключевых перехода
        for path, keys in [(p1, [(-104.7, -35.3)]), (p2, [(284.6, -541.6), (308.2, -554.6)]),
                           (p3, [(284.6, -541.6), (308.2, -554.6)]), (p4, [(-104.7, -35.3)])]:
            pts = [tuple(self.nodes[n]["point"]) for n in path]
            for key in keys:
                self.assertTrue(any(pdist(p, key) < 0.15 for p in pts))

    def test_other_anchor_routes(self):
        cases = [
            ("b:19", "b:12", 400, 700),
            ("b:19", "b:7", 500, 800),
            ("b:12", "b:7", 90, 105),
            ("b:47", "b:45", 200, 400),
            ("b:47", "b:28", 250, 450),
            ("b:19", "b:38", 100, 200),
            ("b:19", "b:39", 350, 500),
        ]
        for s, t, lo, hi in cases:
            d, path = self.shortest(s, t)
            self.assertIsNotNone(d, f"{s}→{t} unreachable")
            self.assertGreater(d, lo, f"{s}→{t} too short: {d}")
            self.assertLess(d, hi, f"{s}→{t} too long: {d}")
            self.assertEqual(path[0], s)
            self.assertEqual(path[-1], t)


if __name__ == "__main__":
    unittest.main(verbosity=2)
