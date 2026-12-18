#!/usr/bin/env python3
"""Проверки слоя `access` (navigator/public/network/access.json).

Запуск из корня проекта:
  python3 -m unittest discover -s navigator/tests/network/access -v
  python3 navigator/tests/network/access/test_access.py
  .studio/atlas/venv/bin/python navigator/tests/network/access/test_access.py

Проверяется отдельно от остальных слоёв:
  * схема {nodes,edges,patches,removeEdges}, id, рёбра, zone:"yard", text/back;
  * три реальных КПП (gate:1, gate:2, gate:portal) и только они;
  * привязки к точкам north.png (u,v) ↔ метры улицы и к street.json/tower.json;
  * геометрия двора: за КПП по u до v≈289, дорожка ниже фонтана, обход
    памятника, тамбуры 440,397→440,450→428,450 и 652,397→652,450→664,450,
    тоннель 544,420→570 и арка (610,570), выход из Портала по нормали фасада;
  * отсутствие пересечений синих стен north.png вне согласованных проёмов
    (КПП, двери, арка), фонтана и точки монумента;
  * маршруты внутри слоя (Дейкстра), достижимость дверей от каждого КПП,
    guide к e:109:yard с текстом «Э10», exit-рёбра, patches/removeEdges.
"""
from __future__ import annotations

import heapq
import json
import math
import re
import shutil
import subprocess
import unittest
from collections import defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parents[4]
ACCESS_PATH = ROOT / "navigator" / "public" / "network" / "access.json"
STREET_PATH = ROOT / "navigator" / "public" / "network" / "street.json"
TOWER_PATH = ROOT / "navigator" / "public" / "network" / "tower.json"
OSM_PATH = ROOT / ".studio" / "nav-ref" / "osm.json"
NORTH_PATH = ROOT / ".studio" / "nav-ref" / "p2" / "north.png"

DEN = 0.353 ** 2 + 0.936 ** 2

GUK_LINKS = [
    "https://t.me/bmstu1830/14227",
    "https://t.me/bmstu1830/14677",
    "https://guimc.bmstu.ru/contacts/",
    "https://czarnowski.bmstu.ru/venue/",
    "https://e10.bmstu.ru/contacts",
    "https://itbmstu.ru/contacts/",
    "https://www.bmstu.ru/for-students/navigation",
]

EXTERNAL_IDS = {
    "b:19", "j:0:0299", "j:0:0332",
    "e:62:right", "e:62:left", "e:75:main", "e:109:yard",
}
EXTERNAL_ONLY = {"e:62:right", "e:62:left", "e:75:main", "e:109:yard"}
STREET_BASE_IDS = ["b:19", "j:0:0299", "j:0:0332"]
STREET_XY = {"b:19": (-73.5, -92.3), "j:0:0299": (-122.3, 43.7), "j:0:0332": (89.3, 3.4)}

# Алиасы поиска, добавленные по замечанию Astra (18.12).
REQUIRED_ALIASES = {
    "gate:portal": ["Яуза", "вход с Яузы", "вход с набережной", "Лефортовская набережная",
                    "вход со стороны Яузы", "со стороны Яузы"],
    "gate:2": ["Бригадирский", "Бригадирский переулок", "проходная у Бригадирского",
               "КПП у Квантум Парка"],
    "gate:1": ["главная проходная", "проходная со стороны метро", "КПП у метро"],
    "yard:left": ["дворец", "Слободской дворец", "вход во дворец"],
    "yard:right": ["дворец", "Слободской дворец", "вход во дворец"],
    "yard:north": ["Э10", "Э-10", "вход Э10", "арка Э10"],
}
SEARCH_QUERIES = {
    "gate:portal": ["Яуза", "вход с Яузы", "вход с набережной", "Лефортовская набережная",
                    "вход со стороны Яузы", "со стороны Яузы"],
    "gate:2": ["Бригадирский", "Бригадирский переулок", "проходная у Бригадирского",
               "КПП у Квантум Парка"],
    "gate:1": ["главная проходная", "проходная со стороны метро", "КПП у метро"],
    "yard:left+right": ["дворец", "Слободской дворец", "вход во дворец"],
}

# Точные точки контракта: id узла / ключ via -> (u, v) северной схемы.
CONTRACT_NODES_UV = {
    "gate:1": (821, 248),
    "gate:2": (266, 248),
    "j:0:acc-g1-in": (821, 289),
    "j:0:acc-g2-in": (266, 289),
    "poi:0:fountain": (531, 297),
    "poi:0:monument": (530, 356),
    "j:0:acc-lower-c": (544, 383),
    "j:0:acc-tunnel-n": (544, 420),
    "j:0:acc-tunnel-s": (544, 570),
    "yard:north": (610, 570),
    "j:0:acc-yard-r1": (440, 397),
    "j:0:acc-yard-r2": (440, 450),
    "yard:right": (428, 450),
    "j:0:acc-yard-l1": (652, 397),
    "j:0:acc-yard-l2": (652, 450),
    "yard:left": (664, 450),
}

# Точные (не схематичные) дворовые рёбра — по контрольным точкам контракта.
EXACT_YARD_PAIRS = {
    ("gate:1", "j:0:acc-g1-in"),
    ("gate:2", "j:0:acc-g2-in"),
    ("j:0:acc-yard-r1", "j:0:acc-yard-r2"),
    ("j:0:acc-yard-r2", "yard:right"),
    ("j:0:acc-yard-l1", "j:0:acc-yard-l2"),
    ("j:0:acc-yard-l2", "yard:left"),
}

# Согласованные проёмы в синих стенах north.png (u0,u1,v0,v1):
# створы КПП, тамбуры дверей, тоннель, арка.
OPENINGS = [
    ("gate1", 790, 852, 225, 291),
    ("gate2", 250, 280, 225, 291),
    ("right-entry", 425, 445, 419, 455),
    ("left-entry", 648, 668, 419, 455),
    ("tunnel", 538, 550, 415, 575),
    ("arch", 585, 615, 563, 575),
]


def uv(u, v):
    up = u / 4.0 - 143.0
    vp = v / 4.0 - 155.0
    return ((0.353 * up + 0.936 * vp) / DEN, (-0.936 * up + 0.353 * vp) / DEN)


def xy_to_uv(x, y):
    return (4.0 * (143.0 + 0.353 * x - 0.936 * y), 4.0 * (155.0 + 0.936 * x + 0.353 * y))


def dist(a, b):
    return math.hypot(a[0] - b[0], a[1] - b[1])


def seg_point_dist(p, q, c):
    dx, dy = q[0] - p[0], q[1] - p[1]
    den = dx * dx + dy * dy
    if den == 0.0:
        return dist(p, c), 0.0
    t = ((c[0] - p[0]) * dx + (c[1] - p[1]) * dy) / den
    t = max(0.0, min(1.0, t))
    return math.hypot(p[0] + dx * t - c[0], p[1] + dy * t - c[1]), t


def proper_cross(p1, p2, p3, p4):
    """(t, u) пересечения отрезков p1p2 и p3p4 (внутри обоих), иначе None."""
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
        return t, u
    return None


def point_in_ring(p, ring):
    x, y = p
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


def in_opening(u, v):
    for name, u0, u1, v0, v1 in OPENINGS:
        if u0 <= u <= u1 and v0 <= v <= v1:
            return name
    return None


class Base(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.doc = json.loads(ACCESS_PATH.read_text(encoding="utf-8"))
        cls.nodes = {n["id"]: n for n in cls.doc["nodes"]}
        cls.edges = cls.doc["edges"]
        cls.by_pair = {}
        for e in cls.edges:
            cls.by_pair[frozenset((e["a"], e["b"]))] = e
        cls.street = json.loads(STREET_PATH.read_text(encoding="utf-8"))
        cls.street_nodes = {n["id"]: n for n in cls.street["nodes"]}
        cls.street_adj = defaultdict(set)
        for e in cls.street["edges"]:
            cls.street_adj[e["a"]].add(e["b"])
            cls.street_adj[e["b"]].add(e["a"])

    def own(self, nid):
        return nid in self.nodes

    def edge(self, a, b):
        return self.by_pair.get(frozenset((a, b)))

    def point_xy(self, nid):
        if nid in self.nodes:
            return tuple(self.nodes[nid]["point"])
        if nid in self.street_nodes:
            return tuple(self.street_nodes[nid]["point"])
        raise KeyError(nid)

    def polyline_xy(self, e):
        return [self.point_xy(e["a"])] + [tuple(p) for p in e.get("via", [])] + [self.point_xy(e["b"])]

    def polyline_uv(self, e):
        return [xy_to_uv(*p) for p in self.polyline_xy(e)]

    def access_graph(self, include_street=False):
        g = defaultdict(list)
        for e in self.edges:
            if e["a"] in self.nodes or e["b"] in self.nodes:
                g[e["a"]].append(e["b"])
                g[e["b"]].append(e["a"])
        if include_street:
            for a, nbrs in self.street_adj.items():
                for b in nbrs:
                    g[a].append(b)
                    g[b].append(a)
        return g

    def coord(self, nid):
        if nid in self.nodes:
            return tuple(self.nodes[nid]["point"])
        if nid in self.street_nodes:
            return tuple(self.street_nodes[nid]["point"])
        return None

    def shortest(self, start, goal, graph=None):
        g = graph or self.access_graph()
        distv = {start: 0.0}
        prev = {}
        pq = [(0.0, start)]
        while pq:
            d, u = heapq.heappop(pq)
            if d > distv.get(u, 1e18):
                continue
            if u == goal:
                break
            for v in g.get(u, []):
                cu, cv = self.coord(u), self.coord(v)
                w = dist(cu, cv) if (cu is not None and cv is not None) else 1.0
                w = max(w, 0.1)
                nd = d + w
                if nd < distv.get(v, 1e18):
                    distv[v] = nd
                    prev[v] = u
                    heapq.heappush(pq, (nd, v))
        if goal not in distv:
            return None
        path = [goal]
        while path[-1] != start:
            path.append(prev[path[-1]])
        path.reverse()
        return path


class TestAccessSchema(Base):
    def test_top_level(self):
        self.assertEqual(set(self.doc.keys()), {"nodes", "edges", "patches", "removeEdges"})
        for key in ("nodes", "edges", "patches", "removeEdges"):
            self.assertIsInstance(self.doc[key], list, key)
        self.assertGreater(len(self.doc["nodes"]), 10)
        self.assertGreater(len(self.doc["edges"]), 10)

    def test_nodes(self):
        ids = [n["id"] for n in self.doc["nodes"]]
        self.assertEqual(len(ids), len(set(ids)), "duplicate node ids")
        for n in self.doc["nodes"]:
            nid = n["id"]
            self.assertNotRegex(nid, r"\s", f"space in id {nid}")
            self.assertNotIn(nid, EXTERNAL_IDS, f"own node duplicates external {nid}")
            self.assertEqual(n["sheet"], 0, nid)
            self.assertIn(n["kind"], {"poi", "junction", "entrance"}, nid)
            self.assertEqual(len(n["point"]), 2, nid)
            for v in n["point"]:
                self.assertIsInstance(v, (int, float), nid)
                self.assertTrue(math.isfinite(v), nid)
            if n["kind"] != "junction":
                self.assertTrue(n.get("label"), f"{nid}: label required for {n['kind']}")

    def test_edges(self):
        seen = set()
        for e in self.edges:
            a, b = e["a"], e["b"]
            self.assertNotEqual(a, b)
            self.assertIn(e["kind"], {"street", "exit", "guide"}, (a, b))
            for end in (a, b):
                self.assertTrue(end in self.nodes or end in EXTERNAL_IDS, f"unknown endpoint {end} in {a}–{b}")
            self.assertFalse(a in EXTERNAL_ONLY and b in EXTERNAL_ONLY, f"external-only edge {a}–{b}")
            key = frozenset((a, b))
            self.assertNotIn(key, seen, f"duplicate edge pair {a}–{b}")
            seen.add(key)
            if "via" in e:
                self.assertEqual(e["kind"], "street", (a, b))
                self.assertIsInstance(e["via"], list)
                for p in e["via"]:
                    self.assertEqual(len(p), 2)
                    self.assertTrue(all(isinstance(v, (int, float)) and math.isfinite(v) for v in p))
            if "zone" in e:
                self.assertEqual(e["kind"], "street", (a, b))
                self.assertEqual(e["zone"], "yard", (a, b))
            if e.get("zone") == "yard":
                self.assertTrue(isinstance(e.get("text"), str) and e["text"].strip(), f"{a}–{b}: yard text")
                self.assertTrue(isinstance(e.get("back"), str) and e["back"].strip(), f"{a}–{b}: yard back")
                self.assertNotEqual(e["text"], e["back"], f"{a}–{b}: directed text/back must differ")
                self.assertIs(e.get("schematic"), True, f"{a}–{b}: yard edge must carry schematic:true")
            else:
                self.assertNotIn("schematic", e, f"{a}–{b}: schematic only on yard edges")
            if e["kind"] == "street" and e.get("zone") != "yard":
                # снаружи — обычный street без text/back, чтобы сливаться с уличным шагом
                self.assertNotIn("text", e)
                self.assertNotIn("back", e)
            if e["kind"] in ("exit", "guide"):
                self.assertNotIn("via", e)
                self.assertNotIn("zone", e)
                self.assertNotIn("schematic", e)
                self.assertTrue(isinstance(e.get("text"), str) and e["text"].strip(), f"{a}–{b}: {e['kind']} text")
                self.assertTrue(isinstance(e.get("back"), str) and e["back"].strip(), f"{a}–{b}: {e['kind']} back")
                self.assertNotEqual(e["text"], e["back"])

    def test_patches_and_remove_edges(self):
        self.assertEqual(self.doc["patches"], [{"id": "e:75:main", "label": "Портал · вестибюль высотки"}])
        patch = self.doc["patches"][0]
        self.assertEqual(set(patch.keys()), {"id", "label"},
                         "патч не должен менять id/sheet/kind/point/center")
        self.assertEqual(self.doc["removeEdges"], [["e:75:main", "b:19"]])
        # патч и удаление ссылаются на реально существующий узел и старое ребро tower.json
        tower = json.loads(TOWER_PATH.read_text(encoding="utf-8"))
        tnodes = {n["id"]: n for n in tower["nodes"]}
        self.assertIn("e:75:main", tnodes)
        self.assertEqual(tnodes["e:75:main"]["sheet"], 75)
        self.assertEqual(tnodes["e:75:main"]["kind"], "entrance")
        old_gap = [e for e in tower["edges"]
                   if {e["a"], e["b"]} == {"e:75:main", "b:19"}]
        self.assertEqual(len(old_gap), 1, "в tower.json должен быть старый gap e:75:main ↔ b:19")
        self.assertEqual(old_gap[0]["kind"], "gap")


class TestGates(Base):
    def test_three_gate_nodes_only(self):
        gates = [n for n in self.doc["nodes"] if n.get("gate")]
        self.assertEqual(sorted(n["id"] for n in gates), ["gate:1", "gate:2", "gate:portal"])
        for n in gates:
            self.assertEqual(n["kind"], "poi")
            self.assertEqual(n["sheet"], 0)
            self.assertEqual(n["building"], 19)
            self.assertIs(n["gate"], True)
        for n in self.doc["nodes"]:
            if n["id"] not in ("gate:1", "gate:2", "gate:portal"):
                self.assertNotIn("gate", n, f"{n['id']} must not be a gate")

    def test_names_and_portal_without_number(self):
        self.assertEqual(self.nodes["gate:1"]["label"], "КПП №1")
        self.assertEqual(self.nodes["gate:2"]["label"], "КПП №2")
        portal = self.nodes["gate:portal"]
        self.assertEqual(portal["label"], "Портал")
        for text in [portal["label"], portal["side"], portal["pass"]] + portal["aliases"]:
            self.assertNotRegex(text, r"\d", f"Портал без номера: {text!r}")
        self.assertNotIn("№", " ".join(portal["aliases"]))

    def test_prokhodnaya_alias_only_on_gates(self):
        for gid in ("gate:1", "gate:2", "gate:portal"):
            vals = [self.nodes[gid]["label"].lower()] + [a.lower() for a in self.nodes[gid]["aliases"]]
            self.assertTrue(any("проходная" in v for v in vals), f"{gid}: alias «проходная»")
        for n in self.doc["nodes"]:
            if n["id"] in ("gate:1", "gate:2", "gate:portal"):
                continue
            words = [n.get("label", "")] + list(n.get("aliases", []))
            self.assertFalse(any("проходная" in w.lower() for w in words), f"{n['id']} не должен искаться как проходная")

    def test_side_pass_and_links(self):
        for gid, needles in {
            "gate:1": ["2-я Бауманская", "северн", "метро"],
            "gate:2": ["2-я Бауманская", "южн", "Бригадирск", "Квантум"],
            "gate:portal": ["Лефортовск", "Яуз"],
        }.items():
            n = self.nodes[gid]
            self.assertTrue(n.get("side"), gid)
            for needle in needles:
                self.assertIn(needle.lower(), n["side"].lower(), f"{gid} side: {needle}")
            self.assertIn("пропуск", n["pass"].lower(), gid)
            self.assertIn("не гарантируется", n["note"].lower(), gid)
            self.assertEqual(n["links"], GUK_LINKS, gid)

    def test_gate_points(self):
        self.assertEqual(self.nodes["gate:portal"]["point"], [51.82, 27.34])
        for gid, (u, v) in (("gate:1", (821, 248)), ("gate:2", (266, 248))):
            p = self.nodes[gid]["point"]
            exp = uv(u, v)
            self.assertLess(dist(p, exp), 0.02, f"{gid}: {p} vs {exp}")

    def test_search_aliases_added(self):
        for nid, required in REQUIRED_ALIASES.items():
            aliases = self.nodes[nid]["aliases"]
            for a in required:
                self.assertIn(a, aliases, f"{nid}: нет алиаса {a!r}")
        # старые алиасы сохранены
        for a in ["КПП 1", "проходная", "проходная №1"]:
            self.assertIn(a, self.nodes["gate:1"]["aliases"])
        for a in ["КПП 2", "проходная", "проходная №2"]:
            self.assertIn(a, self.nodes["gate:2"]["aliases"])
        for a in ["проходная", "вестибюль высотки"]:
            self.assertIn(a, self.nodes["gate:portal"]["aliases"])
        # Порталу не приписываем номера №3 и №4 (и вообще цифры)
        portal = self.nodes["gate:portal"]
        for text in [portal["label"], portal["side"], portal["pass"]] + portal["aliases"]:
            self.assertNotRegex(text, r"\d", f"Портал без номера: {text!r}")
            self.assertNotIn("№", text, f"Портал без номера: {text!r}")
        # обе двери ищутся одновременно: kind poi (searchJourney ищет room/building/poi)
        for nid in ("yard:left", "yard:right"):
            self.assertEqual(self.nodes[nid]["kind"], "poi", f"{nid}: kind poi обязателен для поиска")
            self.assertIn("вход во дворец", self.nodes[nid]["aliases"])
        # yard:north — ориентир входа с табличкой «Э10» (не привязка помещений кафедры)
        north = self.nodes["yard:north"]
        self.assertEqual(north["kind"], "poi", "yard:north: kind poi обязателен для поиска Э10/Э-10")
        for a in ("Э10", "Э-10", "вход Э10", "арка Э10"):
            self.assertIn(a, north["aliases"], f"yard:north: нет алиаса {a!r}")
        self.assertIn("Э10", north["note"])
        self.assertIn("не привязка помещений", north["note"].lower())
        # номера 194/195 — омонимы на чертежах, в алиасы слоя не добавляем
        for n in self.doc["nodes"]:
            for a in n.get("aliases", []):
                self.assertNotIn("194", a, f"{n['id']}: алиас {a!r} не должен трогать 194")
                self.assertNotIn("195", a, f"{n['id']}: алиас {a!r} не должен трогать 195")
        # новые алиасы не сделали служебные узлы «проходной»
        for nid in ("yard:left", "yard:right", "yard:north", "poi:0:monument", "poi:0:fountain"):
            for a in self.nodes[nid]["aliases"]:
                self.assertNotIn("проходная", a.lower(), f"{nid}: {a!r}")

    def test_street_approaches_and_no_transit(self):
        # Снаружи каждый КПП привязан ровно к одной точке street.json и не связан с другими КПП напрямую.
        expected_outside = {"gate:1": {"b:19"}, "gate:2": {"j:0:0299"}, "gate:portal": {"j:0:0332"}}
        for gid, outs in expected_outside.items():
            outside = set()
            for e in self.edges:
                if gid in (e["a"], e["b"]):
                    other = e["b"] if e["a"] == gid else e["a"]
                    if other in STREET_BASE_IDS or (other.startswith("j:0:") and other in self.street_nodes):
                        outside.add(other)
            self.assertEqual(outside, outs, gid)
        # среди рёбер слоя нет пар КПП–КПП и нет рёбер между внешними уличными узлами
        for e in self.edges:
            pair = {e["a"], e["b"]}
            gates_in = pair & {"gate:1", "gate:2", "gate:portal"}
            self.assertLessEqual(len(gates_in), 1, f"edge between gates: {e['a']}–{e['b']}")
            self.assertFalse(len(pair & set(STREET_BASE_IDS)) == 2, f"shortcut between street nodes: {e['a']}–{e['b']}")
        # без КПП двор не связан с уличной сетью: из двора нельзя выйти наружу,
        # не пройдя через узел КПП gate:1 / gate:2
        g = self.access_graph()
        gates = {"gate:1", "gate:2", "gate:portal"}
        start = "yard:right"
        seen2 = {start}
        st = [start]
        while st:
            u = st.pop()
            for v in g.get(u, []):
                if v in gates or v in EXTERNAL_ONLY or v in STREET_BASE_IDS or (
                        v.startswith("j:0:") and not v.startswith("j:0:acc-")):
                    continue
                if v not in seen2:
                    seen2.add(v)
                    st.append(v)
        self.assertNotIn("gate:1", seen2)
        self.assertNotIn("gate:2", seen2)
        self.assertNotIn("gate:portal", seen2)
        # единственные входы с улицы во двор — рёбра от КПП
        yard_only = set(self.nodes) - gates
        boundary = [(e["a"], e["b"]) for e in self.edges
                    if (e["a"] in yard_only) != (e["b"] in yard_only)]
        for a, b in boundary:
            other = a if b in yard_only else b
            if other in EXTERNAL_ONLY:
                continue
            self.assertIn(other, gates, f"у двора есть выход мимо КПП: {a}–{b}")


class TestGeometryContract(Base):
    def test_contract_uv_points(self):
        for nid, (u, v) in CONTRACT_NODES_UV.items():
            p = self.nodes[nid]["point"]
            exp = uv(u, v)
            self.assertLess(dist(p, exp), 0.02, f"{nid}: {p} vs uv{(u, v)}→{exp}")

    def test_uv_roundtrip(self):
        for nid, n in self.nodes.items():
            x, y = n["point"]
            u, v = xy_to_uv(x, y)
            back = uv(u, v)
            self.assertLess(dist(back, (x, y)), 0.02, nid)

    def test_behind_gates_along_u(self):
        for gid, jid, (u, v_gate, v_in) in (
            ("gate:1", "j:0:acc-g1-in", (821, 248, 289)),
            ("gate:2", "j:0:acc-g2-in", (266, 248, 289)),
        ):
            e = self.edge(gid, jid)
            self.assertIsNotNone(e, f"нет ребра {gid}–{jid}")
            self.assertEqual(e.get("zone"), "yard")
            gu, gv = xy_to_uv(*self.nodes[gid]["point"])
            iu, iv = xy_to_uv(*self.nodes[jid]["point"])
            self.assertAlmostEqual(gu, u, delta=0.3)
            self.assertAlmostEqual(gv, v_gate, delta=0.3)
            self.assertAlmostEqual(iu, u, delta=0.3)
            self.assertAlmostEqual(iv, v_in, delta=0.3)

    def test_doors_in_side_walls_with_recess(self):
        # правый вход: 440,397 → 440,450 → 428,450 (дверь в боковой стенке, меньший u)
        for side, ids, expected in (
            ("r", ("j:0:acc-yard-r1", "j:0:acc-yard-r2", "yard:right"), ((440, 397), (440, 450), (428, 450))),
            ("l", ("j:0:acc-yard-l1", "j:0:acc-yard-l2", "yard:left"), ((652, 397), (652, 450), (664, 450))),
        ):
            for nid, (u, v) in zip(ids, expected):
                pu, pv = xy_to_uv(*self.nodes[nid]["point"])
                self.assertAlmostEqual(pu, u, delta=0.3, msg=f"{nid} u")
                self.assertAlmostEqual(pv, v, delta=0.3, msg=f"{nid} v")
            e1 = self.edge(ids[0], ids[1])
            e2 = self.edge(ids[1], ids[2])
            self.assertIsNotNone(e1, f"{side}: нет прохода в тамбур")
            self.assertIsNotNone(e2, f"{side}: нет ребра к двери")
            self.assertEqual(e1.get("zone"), "yard")
            self.assertEqual(e2.get("zone"), "yard")
            # дверь смещена по u относительно оси тамбура (в боковой стенке), а не на фасаде
            self.assertNotEqual(expected[0][0], expected[2][0])
            self.assertEqual(expected[1][1], expected[2][1])

    def test_lower_path_below_fountain_and_monument(self):
        # Пути от КПП к центру идут по дорожке снизу (v≈383–386), ниже фонтана (v=297) и памятника (v=356).
        for a, b in (("j:0:acc-g1-in", "j:0:acc-lower-c"), ("j:0:acc-g2-in", "j:0:acc-mon-s")):
            e = self.edge(a, b)
            self.assertIsNotNone(e)
            uvs = [xy_to_uv(*p) for p in self.polyline_xy(e)]
            self.assertGreater(len(uvs), 5, f"{a}–{b}: полилиния должна повторять дорожку")
            # в центральной части двора (под фонтаном и памятником) путь идёт по дорожке снизу
            central = [(u, v) for u, v in uvs if 480.0 <= u <= 580.0]
            self.assertTrue(central, f"{a}–{b}: нет точек в центральной части")
            for u, v in central:
                self.assertGreater(v, 370.0, f"{a}–{b}: точка ({u:.1f},{v:.1f}) не по дорожке снизу")
                self.assertLess(v, 395.0, f"{a}–{b}: точка ({u:.1f},{v:.1f}) слишком далеко от дорожки")
            # у фонтана (u≈531) линия проходит по дорожке v≈383–386
            near_f = min(uvs, key=lambda p: abs(p[0] - 531))
            self.assertGreater(near_f[1], 378.0)
            self.assertLess(near_f[1], 390.0)
            # ниже фонтана (v=297) и примерно на уровне низа памятника (v=356)
            for u, v in uvs:
                if v < 370.0:
                    self.assertFalse(480.0 <= u <= 580.0, f"{a}–{b}: срез выше фонтана ({u:.1f},{v:.1f})")
        # никакое ребро двора не пересекает фонтан
        fx, fy = uv(531, 297)
        for e in self.edges:
            if e["a"] not in self.nodes or e["b"] not in self.nodes:
                continue
            pts = self.polyline_xy(e)
            for p, q in zip(pts, pts[1:]):
                d, _ = seg_point_dist(p, q, (fx, fy))
                self.assertGreater(d, 10.0, f"{e['a']}–{e['b']} слишком близко к фонтану: {d:.1f} м")

    def test_monument_bypass_without_crossing_point(self):
        mx, my = uv(530, 356)
        e_poi = self.edge("j:0:acc-mon-c", "poi:0:monument")
        self.assertIsNotNone(e_poi)
        self.assertEqual(e_poi.get("zone"), "yard")
        for e in self.edges:
            if e["a"] not in self.nodes or e["b"] not in self.nodes:
                continue
            pts = self.polyline_xy(e)
            for p, q in zip(pts, pts[1:]):
                d, t = seg_point_dist(p, q, (mx, my))
                if frozenset((e["a"], e["b"])) == frozenset(("j:0:acc-mon-c", "poi:0:monument")):
                    # единственное касание монумента — конец ветки к самому POI
                    self.assertLess(d, 0.02)
                else:
                    self.assertGreater(d, 2.8, f"{e['a']}–{e['b']}: линия проходит в {d:.2f} м от монумента")
                    if 0.02 < t < 0.98 and d < 3.0:
                        self.fail(f"{e['a']}–{e['b']}: отрезок проходит сквозь монумент (d={d:.2f}, t={t:.2f})")
        # сквозной обход существует без POI: mon-r ↔ mon-c ↔ mon-l
        route = self.shortest("j:0:acc-mon-r", "j:0:acc-mon-l")
        self.assertEqual(route, ["j:0:acc-mon-r", "j:0:acc-mon-c", "j:0:acc-mon-l"])
        self.assertNotIn("poi:0:monument", route)
        # фонтан — ориентир без рёбер
        for e in self.edges:
            self.assertNotIn("poi:0:fountain", (e["a"], e["b"]))

    def test_portal_approach_along_facade_normal(self):
        e = self.edge("gate:portal", "j:0:0332")
        self.assertIsNotNone(e, "нет подхода от Портала к j:0:0332")
        self.assertEqual(e["kind"], "street")
        self.assertNotIn("zone", e)
        self.assertEqual(self.nodes["gate:portal"]["point"], [51.82, 27.34])
        portal = self.nodes["gate:portal"]["point"]
        pts = self.polyline_xy(e)
        self.assertEqual(tuple(pts[-1]), STREET_XY["j:0:0332"])
        self.assertGreaterEqual(len(e.get("via", [])), 2)
        v1 = pts[1]
        vec = (v1[0] - portal[0], v1[1] - portal[1])
        along = dist(v1, portal)
        self.assertTrue(6.0 <= along <= 16.0, f"до тротуара по нормали: {along:.2f} м")
        normal = (0.927, 0.375)
        dot = (vec[0] * normal[0] + vec[1] * normal[1]) / along
        self.assertGreater(dot, 0.99, "первый отрезок должен идти по нормали фасада")
        # маршрут не идёт вдоль самой стены фасада: все точки после выхода из дверей
        # отстоят от линии фасада (нормаль 0.927, 0.375) не меньше чем на 6 м
        normal = (0.927, 0.375)
        for p in pts[1:]:
            d_norm = (p[0] - portal[0]) * normal[0] + (p[1] - portal[1]) * normal[1]
            self.assertGreater(d_norm, 6.0, f"точка {p} идёт вдоль фасада (d={d_norm:.2f} м)")
        # и путь не является прямой от дверей к узлу: сначала нормаль, потом поворот на тротуар
        v2 = pts[2]
        L1 = dist(v1, v2)
        self.assertGreater(L1, 10.0)
        direct = (STREET_XY["j:0:0332"][0] - portal[0], STREET_XY["j:0:0332"][1] - portal[1])
        dl = math.hypot(*direct)
        self.assertLess((direct[0] * normal[0] + direct[1] * normal[1]) / dl, 0.9,
                        "прямая от Портала к узлу не должна совпадать с нормалью фасада")
        # не пересекает фасад/здание 19 (высотку) и здание 21 (северное крыло)
        osm = json.loads(OSM_PATH.read_text(encoding="utf-8"))
        onodes = {el["id"]: el for el in osm["elements"] if el["type"] == "node"}
        oways = {el["id"]: el for el in osm["elements"] if el["type"] == "way"}
        LAT0, LON0, KX, KY = 55.766, 37.685, 62770.0, 111320.0

        def proj(n):
            return ((n["lon"] - LON0) * KX, (LAT0 - n["lat"]) * KY)

        for wid, name in ((496979289, "высотка 19"), (496979290, "северное крыло 21")):
            ring = [proj(onodes[n]) for n in oways[wid]["nodes"] if n in onodes]
            for i in range(len(ring)):
                a, b = ring[i], ring[(i + 1) % len(ring)]
                for p, q in zip(pts, pts[1:]):
                    it = proper_cross(p, q, a, b)
                    if it is None:
                        continue
                    t, uu = it
                    # касание в самом Портале (вершина контура высотки) при выходе наружу допустимо
                    if t < 0.001 and dist(p, (51.82, 27.34)) < 0.05:
                        continue
                    if 0.001 < t < 0.999 and 0.001 < uu < 0.999:
                        self.fail(f"подход Портала пересекает {name} ({wid}) в {p}–{q} (t={t:.3f})")
            for p in pts[1:]:
                self.assertFalse(point_in_ring(p, ring), f"точка подхода {p} внутри {name}")
        # последний участок заканчивается в j:0:0332 на той же стороне реки (западнее русла)
        self.assertLess(STREET_XY["j:0:0332"][0], 143.6)


class TestYardGraph(Base):
    def test_exits_and_guide(self):
        exits = {frozenset((e["a"], e["b"])): e for e in self.edges if e["kind"] == "exit"}
        self.assertEqual(set(exits), {
            frozenset(("yard:right", "e:62:right")),
            frozenset(("yard:left", "e:62:left")),
            frozenset(("gate:portal", "e:75:main")),
        })
        guides = [e for e in self.edges if e["kind"] == "guide"]
        self.assertEqual(len(guides), 1)
        g = guides[0]
        self.assertEqual({g["a"], g["b"]}, {"yard:north", "e:109:yard"})
        for s in (g["text"], g["back"]):
            self.assertIn("Э10", s)
            self.assertIn("табличк", s.lower())
            self.assertIn("северн", s.lower())
        # направленные тексты exit (пропуск — только в шаге gate, в текстах рёбер его нет)
        r = exits[frozenset(("yard:right", "e:62:right"))]
        self.assertIn("южное крыло", r["text"])
        self.assertIn("правый вход", r["text"])
        self.assertIn("южного крыла", r["back"])
        l = exits[frozenset(("yard:left", "e:62:left"))]
        self.assertIn("северное крыло", l["text"])
        self.assertIn("левый вход", l["text"])
        self.assertIn("северного крыла", l["back"])
        p = exits[frozenset(("gate:portal", "e:75:main"))]
        self.assertIn("Портал", p["text"])
        self.assertIn("вестибюль высотки", p["text"])
        self.assertIn("Лефортовскую набережную", p["back"])
        for e in list(exits.values()) + guides:
            self.assertNotIn("пропуск", (e["text"] + e["back"]).lower(),
                             "пропускной режим отмечен шагом gate, не в каждой фразе")
        for gid in ("gate:1", "gate:2", "gate:portal"):
            self.assertIn("пропуск", self.nodes[gid]["pass"].lower())
        # тексты направлены: text идёт от a к b
        self.assertEqual(p["a"], "gate:portal")
        self.assertIn("Войдите", p["text"])
        self.assertIn("Выйдите", p["back"])
        self.assertEqual(g["a"], "yard:north")
        self.assertEqual(g["text"], "Войдите в северное крыло через дверь с табличкой «Э10».")
        self.assertEqual(g["back"], "Выйдите из северного крыла через дверь с табличкой «Э10».")

    def test_schematic_flag_not_repeated_in_text(self):
        # «Двор показан схематично» ставит маршрутизатор в detail один раз;
        # в текстах рёбер слова «схематично» нет, флаг schematic:true есть у всех дворовых рёбер.
        for e in self.edges:
            if e.get("zone") == "yard":
                self.assertIs(e.get("schematic"), True, f"{e['a']}–{e['b']}")
            for field in ("text", "back"):
                if field in e:
                    self.assertNotIn("схематич", e[field].lower(), f"{e['a']}–{e['b']}: {field}")

    def test_gate_to_all_doors_and_north_yard(self):
        for gid in ("gate:1", "gate:2"):
            for target, must in (
                ("yard:right", ["j:0:acc-yard-r1", "j:0:acc-yard-r2", "yard:right"]),
                ("yard:left", ["j:0:acc-yard-l1", "j:0:acc-yard-l2", "yard:left"]),
                ("yard:north", ["j:0:acc-tunnel-n", "j:0:acc-tunnel-s", "yard:north"]),
                ("poi:0:monument", ["poi:0:monument"]),
            ):
                path = self.shortest(gid, target)
                self.assertIsNotNone(path, f"{gid} → {target}")
                for nid in must:
                    self.assertIn(nid, path, f"{gid} → {target}: нет {nid}")
                self.assertNotIn("poi:0:fountain", path)
                if target == "poi:0:monument":
                    self.assertEqual(path[-1], "poi:0:monument", f"{gid}: маршрут к памятнику должен заканчиваться на нём")
                else:
                    self.assertNotIn("poi:0:monument", path, f"{gid} → {target}: сквозь POI монумента")
                if target in ("yard:right", "yard:left"):
                    self.assertIn("j:0:acc-mon-c", path, f"{gid} → {target}: обход памятника")
                    # не выходит на улицу
                    for nid in path:
                        self.assertFalse(nid in STREET_BASE_IDS or nid in EXTERNAL_IDS, f"{gid} → {target}: улица {nid}")
        # путь к северному двору идёт по оси тоннеля и через арку, без среза
        for gid in ("gate:1", "gate:2"):
            path = self.shortest(gid, "yard:north")
            i1 = path.index("j:0:acc-tunnel-n")
            i2 = path.index("j:0:acc-tunnel-s")
            i3 = path.index("yard:north")
            self.assertLess(i1, i2)
            self.assertLess(i2, i3)
        p = self.shortest("yard:north", "e:109:yard")
        self.assertEqual(p, ["yard:north", "e:109:yard"])
        p2 = self.shortest("gate:portal", "e:75:main")
        self.assertEqual(p2, ["gate:portal", "e:75:main"])

    def test_door_to_door_inside_yard(self):
        path = self.shortest("yard:right", "yard:left")
        self.assertIsNotNone(path)
        self.assertIn("j:0:acc-mon-c", path, "переход между входами идёт через обход памятника")
        self.assertNotIn("poi:0:monument", path)
        for nid in path:
            self.assertNotIn(nid, STREET_BASE_IDS)
            self.assertFalse(nid in EXTERNAL_IDS)
        self.assertEqual(path[0], "yard:right")
        self.assertEqual(path[-1], "yard:left")

    def test_all_nodes_connected(self):
        g = self.access_graph()
        seen = {"gate:1"}
        st = ["gate:1"]
        while st:
            u = st.pop()
            for v in g[u]:
                if v not in self.nodes or v in seen:
                    continue
                seen.add(v)
                st.append(v)
        expected = set(self.nodes) - {"poi:0:fountain", "gate:portal"}
        self.assertEqual(seen, expected,
                         "все узлы двора, кроме фонтана, должны быть связаны с КПП №1; Портал стоит снаружи")
        self.assertEqual(len(g["poi:0:fountain"]), 0)
        self.assertEqual(len(g["poi:0:monument"]), 1)
        # Портал связан с улицей (j:0:0332) и вестибюлем высотки (e:75:main)
        self.assertEqual(sorted(g["gate:portal"]), ["e:75:main", "j:0:0332"])

    def test_portal_reachable_via_street_network(self):
        # с учётом street.json Портал достижим от КПП №1 и КПП №2 по улице
        g = self.access_graph(include_street=True)
        for gid in ("gate:1", "gate:2"):
            path = self.shortest(gid, "gate:portal", graph=g)
            self.assertIsNotNone(path, f"{gid} → gate:portal по улице")
            self.assertIn("j:0:0332", path)
            self.assertEqual(path[-1], "gate:portal")

    def test_base_anchors_consistent(self):
        for sid, xy in STREET_XY.items():
            self.assertIn(sid, self.street_nodes)
            self.assertEqual(tuple(self.street_nodes[sid]["point"]), xy)
        refs = {end for e in self.edges for end in (e["a"], e["b"]) if end in STREET_BASE_IDS}
        self.assertEqual(refs, set(STREET_BASE_IDS))


def _norm(v):
    l = math.hypot(v[0], v[1])
    return (v[0] / l, v[1] / l) if l else (0.0, 0.0)


def _vec(a, b):
    return (b[0] - a[0], b[1] - a[1])


def _cross(a, b):
    """Знак поворота в координатах (x — восток, y — юг): >0 — направо, <0 — налево."""
    return a[0] * b[1] - a[1] * b[0]


class TestUserText(Base):
    """Тексты для пользователя: без служебных терминов, направленные и без повторов."""

    FORBIDDEN = [
        (r"рост", "в сторону роста u"),
        (r"\bоси\b", "по оси"),
        (r"по оси", "по оси"),
        (r"\bобходя\b", "обходя снизу"),
        (r"снизу", "снизу"),
        (r"ризалит", "ризалит"),
        (r"апсид", "апсида"),
        (r"точк", "точка"),
        (r"схем", "северная схема"),
        (r"схематич", "Схематично"),
        (r"корпус\s*21", "корпус 21"),
        (r"в сторону", "в сторону роста u"),
        (r"\bguide\b", "служебное guide"),
        (r"\bexit\b", "служебное exit"),
        (r"\byard\b", "служебный id"),
        (r"e:\d", "служебный id e:*"),
        (r"j:0:", "служебный id j:0:*"),
        (r"\bu\b", "служебная координата u"),
    ]

    def user_strings(self):
        out = []
        for n in self.doc["nodes"]:
            for key in ("label", "side", "note"):
                if isinstance(n.get(key), str):
                    out.append((f"{n['id']}.{key}", n[key]))
            for a in n.get("aliases", []):
                out.append((f"{n['id']}.aliases", a))
        for e in self.edges:
            for key in ("text", "back"):
                if isinstance(e.get(key), str):
                    out.append((f"{e['a']}–{e['b']}.{key}", e[key]))
        return out

    def test_no_service_words_in_user_texts(self):
        bad = []
        for where, txt in self.user_strings():
            low = txt.lower()
            for pat, why in self.FORBIDDEN:
                if re.search(pat, low):
                    bad.append(f"{where}: «{txt}» ({why})")
        self.assertEqual(bad, [], "служебные слова в текстах:\n  " + "\n  ".join(bad))

    def test_no_pass_word_in_texts(self):
        # «Нужен пропуск» — только в pass у КПП (шаг gate), не в каждой фразе маршрута
        for where, txt in self.user_strings():
            self.assertNotIn("пропуск", txt.lower(), f"{where}: «{txt}»")
        for gid in ("gate:1", "gate:2", "gate:portal"):
            self.assertIn("пропуск", self.nodes[gid]["pass"].lower())
        for e in self.edges:
            if e["kind"] in ("exit", "guide"):
                self.assertNotIn("пропуск", (e["text"] + e["back"]).lower(), f"{e['a']}–{e['b']}")

    def test_requested_landmarks_present(self):
        expect = {
            ("j:0:acc-g1-in", "j:0:acc-lower-c"): "Поверните направо и идите по аллее к фонтану.",
            ("j:0:acc-g2-in", "j:0:acc-mon-s"): "Поверните налево и идите по аллее к фонтану.",
            ("j:0:acc-mon-s", "j:0:acc-lower-c"): "Обогните фонтан со стороны памятника.",
            ("j:0:acc-mon-s", "j:0:acc-mon-c"): "Встаньте спиной к памятнику.",
            ("j:0:acc-mon-c", "j:0:acc-mon-r"): "Справа — вход в южное крыло.",
            ("j:0:acc-mon-c", "j:0:acc-mon-l"): "Слева — вход в северное крыло.",
            ("j:0:acc-lower-c", "j:0:acc-tunnel-n"): "Пройдите в тоннель под центром дворца.",
            ("j:0:acc-tunnel-s", "yard:north"): "За тоннелем поверните налево и пройдите через арку.",
        }
        for (a, b), text in expect.items():
            e = self.edge(a, b)
            self.assertIsNotNone(e, f"нет ребра {a}–{b}")
            self.assertEqual(e["text"], text, f"{a}–{b}: text идёт от a к b")
        g = next(e for e in self.edges if e["kind"] == "guide")
        self.assertEqual(g["text"], "Войдите в северное крыло через дверь с табличкой «Э10».")
        self.assertEqual(g["back"], "Выйдите из северного крыла через дверь с табличкой «Э10».")

    def test_node_notes_human_readable(self):
        self.assertEqual(self.nodes["gate:portal"]["label"], "Портал")
        self.assertIn("Лефортовская набережная", self.nodes["gate:portal"]["side"])
        self.assertIn("справа", self.nodes["yard:right"]["note"].lower())
        self.assertIn("южное крыло", self.nodes["yard:right"]["note"].lower())
        self.assertIn("слева", self.nodes["yard:left"]["note"].lower())
        self.assertIn("северное крыло", self.nodes["yard:left"]["note"].lower())
        self.assertIn("Э10", self.nodes["yard:north"]["note"])


class TestDirectionsByMovement(Base):
    """Стороны поворотов проверяются по реальному движению в метрах (x восток, y юг),
    а не по экрану north.png (там для идущего к ГУК спиной к 2-й Бауманской
    право — к меньшим u, лево — к большим u)."""

    def test_gate_turns_right_left(self):
        # КПП №1: вход вглубь двора (+v схемы) → аллея уходит направо (к меньшим u)
        e1 = self.edge("gate:1", "j:0:acc-g1-in")
        alley1 = self.edge("j:0:acc-g1-in", "j:0:acc-lower-c")
        v1 = alley1["via"]
        u0, v0 = xy_to_uv(*self.street_nodes["b:19"]["point"])
        g1 = self.nodes["gate:1"]["point"]
        g1_in = self.nodes["j:0:acc-g1-in"]["point"]
        head_in = _norm(_vec(g1, g1_in))
        alley_dir = _norm(_vec(tuple(v1[0]), tuple(v1[1])))
        self.assertGreater(_cross(head_in, alley_dir), 0.3, "от КПП №1 аллея уходит направо")
        self.assertIn("Поверните направо", alley1["text"])
        self.assertIn("налево", alley1["back"])
        # обратно: аллея к КПП №1, затем поворот налево к выходу на улицу
        back_dir = _norm(_vec(tuple(v1[1]), tuple(v1[0])))
        head_out = _norm(_vec(g1_in, g1))
        self.assertLess(_cross(back_dir, head_out), -0.3, "обратно к КПП №1 — поворот налево")
        # в схеме (u,v): направо = меньшие u
        u_a, v_a = xy_to_uv(*v1[0])
        u_b, v_b = xy_to_uv(*v1[1])
        self.assertLess(u_b, u_a, "на north.png направо — к меньшим u")
        self.assertIn("КПП №1", e1["text"])
        self.assertIn("КПП №1", e1["back"])

        # КПП №2: вход вглубь двора → аллея уходит налево (к большим u)
        e2 = self.edge("gate:2", "j:0:acc-g2-in")
        alley2 = self.edge("j:0:acc-g2-in", "j:0:acc-mon-s")
        v2 = alley2["via"]
        g2 = self.nodes["gate:2"]["point"]
        g2_in = self.nodes["j:0:acc-g2-in"]["point"]
        head_in2 = _norm(_vec(g2, g2_in))
        alley_dir2 = _norm(_vec(tuple(v2[0]), tuple(v2[1])))
        self.assertLess(_cross(head_in2, alley_dir2), -0.3, "от КПП №2 аллея уходит налево")
        self.assertIn("Поверните налево", alley2["text"])
        self.assertIn("направо", alley2["back"])
        back_dir2 = _norm(_vec(tuple(v2[1]), tuple(v2[0])))
        head_out2 = _norm(_vec(g2_in, g2))
        self.assertGreater(_cross(back_dir2, head_out2), 0.3, "обратно к КПП №2 — поворот направо")
        u_a2, _ = xy_to_uv(*v2[0])
        u_b2, _ = xy_to_uv(*v2[1])
        self.assertGreater(u_b2, u_a2, "на north.png налево — к большим u")
        self.assertIn("КПП №2", e2["text"])
        self.assertIn("КПП №2", e2["back"])

    def test_monument_right_is_south_wing_left_is_north(self):
        # Стоим спиной к памятнику: смотрим от монумента на развилку mon-c
        mon = tuple(self.nodes["poi:0:monument"]["point"])
        mon_c = tuple(self.nodes["j:0:acc-mon-c"]["point"])
        face = _norm(_vec(mon, mon_c))
        to_r = _norm(_vec(mon_c, tuple(self.nodes["yard:right"]["point"])))
        to_l = _norm(_vec(mon_c, tuple(self.nodes["yard:left"]["point"])))
        self.assertGreater(_cross(face, to_r), 0.1, "правый вход (южное крыло) — справа от памятника")
        self.assertLess(_cross(face, to_l), -0.1, "левый вход (северное крыло) — слева от памятника")
        er = self.edge("j:0:acc-mon-c", "j:0:acc-mon-r")
        el = self.edge("j:0:acc-mon-c", "j:0:acc-mon-l")
        self.assertEqual(er["text"], "Справа — вход в южное крыло.")
        self.assertEqual(el["text"], "Слева — вход в северное крыло.")
        # правый вход ведёт в южное крыло, левый — в северное
        e_er = self.edge("yard:right", "e:62:right")
        e_el = self.edge("yard:left", "e:62:left")
        self.assertEqual(e_er["kind"], "exit")
        self.assertEqual(e_el["kind"], "exit")
        self.assertIn("южное крыло", e_er["text"])
        self.assertIn("северное крыло", e_el["text"])

    def test_tunnel_left_turn_to_arch_and_mirror(self):
        tn = tuple(self.nodes["j:0:acc-tunnel-n"]["point"])
        ts = tuple(self.nodes["j:0:acc-tunnel-s"]["point"])
        arch = tuple(self.nodes["yard:north"]["point"])
        e = self.edge("j:0:acc-tunnel-s", "yard:north")
        f = _norm(_vec(tn, ts))           # идём по тоннелю
        a = _norm(_vec(ts, arch))         # после тоннеля — к арке
        self.assertLess(_cross(f, a), -0.5, "за тоннелем поворот налево (растёт u схемы)")
        self.assertIn("За тоннелем поверните налево и пройдите через арку", e["text"])
        rf = _norm(_vec(arch, ts))        # обратно: от арки к тоннелю
        ra = _norm(_vec(ts, tn))          # затем в тоннель
        self.assertGreater(_cross(rf, ra), 0.5, "обратно: поворот направо к тоннелю")
        self.assertIn("поверните направо", e["back"])
        self.assertIn("арку", e["back"])
        # вход в тоннель — с аллеи, до поворота налево
        e_in = self.edge("j:0:acc-lower-c", "j:0:acc-tunnel-n")
        self.assertEqual(e_in["text"], "Пройдите в тоннель под центром дворца.")


class TestRealSearchJourney(Base):
    """Проверка через реальный navigator/public/js/journey.js (searchJourney)."""

    def test_search_check_script(self):
        script = Path(__file__).resolve().parent / "search_check.mjs"
        self.assertTrue(script.exists(), f"нет {script}")
        node = shutil.which("node")
        if not node:
            self.skipTest("node недоступен")
        net_dir = ACCESS_PATH.parent
        needed = ["street.json", "tower.json", "access.json"]
        if not all((net_dir / name).exists() for name in needed):
            self.skipTest("нет базовых слоёв сети")
        proc = subprocess.run([node, str(script)], cwd=str(ROOT), capture_output=True, text=True, timeout=60)
        self.assertEqual(proc.returncode, 0, f"search_check.mjs:\nSTDOUT:\n{proc.stdout}\nSTDERR:\n{proc.stderr}")
        self.assertIn("searchJourney OK", proc.stdout)


class TestSchemeWalls(Base):
    """Сверка с north.png: линии слоя не пересекают синие стены вне проёмов."""

    @classmethod
    def setUpClass(cls):
        super().setUpClass()
        try:
            from PIL import Image
        except Exception as exc:  # pragma: no cover
            raise unittest.SkipTest(f"PIL недоступен: {exc}")
        im = Image.open(NORTH_PATH).convert("RGB")
        w, h = im.size
        px = im.load()
        cls.walls = []
        for y in range(h):
            for x in range(w):
                r, g, b = px[x, y]
                if b > r + 20 and r < 110 and b < 180 and g < 110:
                    cls.walls.append((x, y))
        cls.wall_grid = defaultdict(list)
        for x, y in cls.walls:
            cls.wall_grid[(x // 8, y // 8)].append((x, y))
        cls.image_size = (w, h)

    def wall_dist(self, u, v):
        best = 9.0
        gx, gy = int(u // 8), int(v // 8)
        for dx in (-1, 0, 1):
            for dy in (-1, 0, 1):
                for x, y in self.wall_grid.get((gx + dx, gy + dy), ()):
                    d = math.hypot(x - u, y - v)
                    if d < best:
                        best = d
        return best

    def test_walls_present(self):
        self.assertGreater(len(self.walls), 15000, "не удалось прочитать синие стены north.png")

    def test_edges_avoid_walls_except_openings(self):
        for e in self.edges:
            if e["a"] not in self.nodes or e["b"] not in self.nodes:
                continue  # подходы снаружи — на street.json, не на схеме двора
            pts = self.polyline_uv(e)
            touch_zones = set()
            clear = 99.0
            for p, q in zip(pts, pts[1:]):
                L = dist(p, q)
                steps = max(2, int(L / 0.2))
                for k in range(steps + 1):
                    t = k / steps
                    u = p[0] + (q[0] - p[0]) * t
                    v = p[1] + (q[1] - p[1]) * t
                    self.assertTrue(-1 <= u <= 1261 and -1 <= v <= 1041,
                                    f"{e['a']}–{e['b']}: точка вне схемы ({u:.1f},{v:.1f})")
                    d = self.wall_dist(u, v)
                    zone = in_opening(u, v)
                    if d <= 0.6:
                        self.assertIsNotNone(zone, f"{e['a']}–{e['b']} пересекает стену north.png в ({u:.1f},{v:.1f})")
                        touch_zones.add(zone)
                    elif zone is None:
                        clear = min(clear, d)
            # вне проёмов линия проходит не вплотную к стенам (зазор не меньше 0.5 м)
            self.assertGreater(clear, 2.0, f"{e['a']}–{e['b']}: зазор до стены {clear:.2f}px")

    def test_expected_openings_used(self):
        crossings = {}
        for e in self.edges:
            if e["a"] not in self.nodes or e["b"] not in self.nodes:
                continue
            pts = self.polyline_uv(e)
            zones = set()
            for p, q in zip(pts, pts[1:]):
                L = dist(p, q)
                steps = max(2, int(L / 0.2))
                for k in range(steps + 1):
                    t = k / steps
                    u = p[0] + (q[0] - p[0]) * t
                    v = p[1] + (q[1] - p[1]) * t
                    if self.wall_dist(u, v) <= 0.6:
                        zones.add(in_opening(u, v))
            crossings[frozenset((e["a"], e["b"]))] = zones - {None}
        self.assertEqual(crossings[frozenset(("gate:1", "j:0:acc-g1-in"))], {"gate1"})
        self.assertEqual(crossings[frozenset(("gate:2", "j:0:acc-g2-in"))], {"gate2"})
        self.assertEqual(crossings[frozenset(("j:0:acc-yard-r1", "j:0:acc-yard-r2"))], {"right-entry"})
        self.assertEqual(crossings[frozenset(("j:0:acc-yard-l1", "j:0:acc-yard-l2"))], {"left-entry"})
        # у тоннеля на схеме есть проём в стене ризалита (u=544–545): стена не пробивается
        self.assertEqual(crossings[frozenset(("j:0:acc-tunnel-n", "j:0:acc-tunnel-s"))], set())
        self.assertEqual(crossings[frozenset(("j:0:acc-tunnel-s", "yard:north"))], {"arch"})


if __name__ == "__main__":
    unittest.main(verbosity=2)
