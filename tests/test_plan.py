"""Тесты данных и валидатора схемы ГУК (python3 -m unittest discover -s tests -p 'test_plan.py')."""
import copy
import json
import math
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "tools"))
from validate_plan import validate  # noqa: E402

PLAN = json.loads((ROOT / "public" / "data" / "plan.json").read_text(encoding="utf-8"))


class PlanTests(unittest.TestCase):
    def test_real_plan_valid(self):
        self.assertEqual(validate(PLAN), [])

    def test_plan_has_archive_and_required_rooms(self):
        nums = {r["number"] for r in PLAN["rooms"] if r["number"]}
        for n in ["420", "422", "424", "426", "428", "430", "432", "417ю", "419ю", "421ю", "423ю", "425ю", "427ю", "429ю", "406ю", "413ю", "424ю", "435"]:
            self.assertIn(n, nums, f"нет аудитории {n}")
        self.assertNotIn(404, [r["floor"] for r in PLAN["rooms"] if r["number"] == "404"])

    def _mut(self, fn):
        p = copy.deepcopy(PLAN)
        fn(p)
        return validate(p)

    def test_detects_broken_arc(self):
        def f(p):
            for e in p["graph"]["edges"]:
                if e["geom"].get("type") == "arc":
                    e["geom"]["a1"] += 25
                    break
        errs = self._mut(f)
        self.assertTrue(any("дуги" in e for e in errs), errs)

    def test_detects_unknown_leg(self):
        def f(p):
            p["graph"]["edges"][0]["leg"] = "no_such_leg"
        errs = self._mut(f)
        self.assertTrue(any("легенда" in e for e in errs), errs)

    def test_detects_duplicate_room_number(self):
        def f(p):
            r = copy.deepcopy(p["rooms"][0])
            r["id"] = "r:dup"
            p["rooms"].append(r)
        errs = self._mut(f)
        self.assertTrue(any("дубль номера" in e for e in errs), errs)

    def test_detects_unroutable_bridge_route(self):
        def f(p):
            p["graph"]["edges"] = [e for e in p["graph"]["edges"] if e["id"] != "e:s:90-429"]
        errs = self._mut(f)
        self.assertTrue(any("420→427ю" in e for e in errs), errs)

    def test_detects_bad_weight_and_orphan_node(self):
        def f(p):
            p["graph"]["edges"][0]["weight"] = 0
            p["graph"]["nodes"].append({"id": "x:orphan", "x": 10, "y": 10, "floor": 4, "kind": "corridor"})
        errs = self._mut(f)
        self.assertTrue(any("weight" in e for e in errs), errs)
        self.assertTrue(any("несвязен" in e for e in errs), errs)

    def test_detects_routable_room_without_node(self):
        def f(p):
            for r in p["rooms"]:
                if r["number"] == "420":
                    r["node"] = "r:missing"
        errs = self._mut(f)
        self.assertTrue(any("420" in e and "node" in e for e in errs), errs)

    def test_detects_missing_iu3_transition(self):
        def f(p):
            p["graph"]["edges"] = [e for e in p["graph"]["edges"] if e["id"] != "e:iu:4-5"]
        errs = self._mut(f)
        self.assertTrue(any("iu:3" in e for e in errs), errs)

    # ---- южная дуга 90→180°, подъёмы 2→4 у 429ю и 4→5 у 417ю ----

    def _nodes(self):
        return {n["id"]: n for n in PLAN["graph"]["nodes"]}

    def test_south_arc_geometry_90_180(self):
        nodes = self._nodes()
        cx, cy = 300.0, 596.0
        prev = None
        for num in ["429ю", "427ю", "425ю", "423ю", "421ю", "419ю", "417ю"]:
            n = nodes[f"c:s:{num}"]
            self.assertAlmostEqual(math.hypot(n["x"] - cx, n["y"] - cy), 74.0, delta=1.5, msg=num)
            ang = math.degrees(math.atan2(cy - n["y"], n["x"] - cx))
            self.assertTrue(90.0 <= ang <= 180.0, f"{num}: угол {ang:.1f}°")
            if prev is not None:
                self.assertGreater(ang, prev, f"порядок углов нарушен на {num}")
            prev = ang
        n429, n417 = nodes["c:s:429ю"], nodes["c:s:417ю"]
        a429 = math.degrees(math.atan2(cy - n429["y"], n429["x"] - cx))
        a417 = math.degrees(math.atan2(cy - n417["y"], n417["x"] - cx))
        self.assertLess(a429, 110.0, "429ю — у лестницы сверху справа")
        self.assertGreater(a417, 160.0, "417ю — у конца галереи внизу слева")
        self.assertLess(n429["y"], n417["y"] - 10)
        self.assertGreater(n429["x"], n417["x"] + 10)
        self.assertEqual((nodes["s:arc90"]["x"], nodes["s:arc90"]["y"]), (300.0, 522.0))
        self.assertEqual((nodes["s:arc180"]["x"], nodes["s:arc180"]["y"]), (226.0, 596.0))
        arcs = [e["geom"] for e in PLAN["graph"]["edges"] if e.get("leg") == "s_arc"]
        self.assertAlmostEqual(arcs[0]["a0"], 90.0, delta=0.5)
        self.assertAlmostEqual(arcs[-1]["a1"], 180.0, delta=0.5)
        for g in arcs:
            self.assertEqual(g["type"], "arc")
            self.assertLess(g["a0"], g["a1"])
            self.assertLessEqual(g["a0"], 180.0)
            self.assertGreaterEqual(g["a1"], 90.0)

    def test_flipped_south_arc_is_detected(self):
        def f(p):
            # разворот дуги: меняем местами a0/a1 и подменяем координаты узлов c:s:* (как было при 0→90°)
            for e in p["graph"]["edges"]:
                if e.get("leg") == "s_arc" and e["geom"].get("type") == "arc":
                    e["geom"]["a0"], e["geom"]["a1"] = e["geom"]["a1"], e["geom"]["a0"]
        errs = self._mut(f)
        self.assertTrue(any("s_arc" in e or "южная дуга" in e for e in errs), errs)

    def test_iu3_stairs_at_429_and_417(self):
        nodes = self._nodes()
        e24 = next(e for e in PLAN["graph"]["edges"] if e["id"] == "e:iu:2-4")
        e45 = next(e for e in PLAN["graph"]["edges"] if e["id"] == "e:iu:4-5")
        self.assertEqual((nodes[e24["from"]]["floor"], nodes[e24["to"]]["floor"]), (2, 4))
        self.assertEqual((nodes[e45["from"]]["floor"], nodes[e45["to"]]["floor"]), (4, 5))
        self.assertLess(math.hypot(nodes[e24["to"]]["x"] - nodes["c:s:429ю"]["x"], nodes[e24["to"]]["y"] - nodes["c:s:429ю"]["y"]), 25)
        self.assertLess(math.hypot(nodes[e45["from"]]["x"] - nodes["c:s:417ю"]["x"], nodes[e45["from"]]["y"] - nodes["c:s:417ю"]["y"]), 25)
        # мутация: перенос подъёма 4→5 к 429ю должен ловиться валидатором
        def f(p):
            nn = {n["id"]: n for n in p["graph"]["nodes"]}
            for e in p["graph"]["edges"]:
                if e["id"] == "e:iu:4-5":
                    e["from"] = "s:arc90"
        errs = self._mut(f)
        self.assertTrue(any("4→5" in e or "e:iu:4-5" in e for e in errs), errs)

    def test_texts_and_coverage(self):
        legs = {l["id"]: l for l in PLAN["legs"]}
        for lid, l in legs.items():
            for k in ("baseFwd", "baseRev", "suffixFwd", "suffixRev", "firstPrefixFwd", "landmarkFwd", "landmarkRev"):
                txt = (l.get(k) or "").lower()
                self.assertNotIn("поверните налево", txt, f"{lid}.{k}")
                self.assertNotIn("поверните направо", txt, f"{lid}.{k}")
                self.assertNotIn("войдите в", txt, f"{lid}.{k}")
        for e in PLAN["graph"]["edges"]:
            st = e.get("stairs") or {}
            for k in ("labelFwd", "labelRev", "landmark"):
                self.assertNotIn("войдите в", (st.get(k) or "").lower(), f"{e['id']}.{k}")
        self.assertIn("18 аудиторий", PLAN["floors"]["4"]["coverage"]["summary"])
        r427 = next(r for r in PLAN["rooms"] if r["number"] == "427ю")
        self.assertNotEqual(r427.get("dept"), "ИУ")
        # валидатор ловит запрещённую формулировку
        def f(p):
            p["legs"][0]["baseFwd"] = "поверните налево и войдите в 420"
        errs = self._mut(f)
        self.assertTrue(any("поверните налево" in e for e in errs), errs)
        self.assertTrue(any("войдите в" in e for e in errs), errs)

    def test_directory_501_502_special_ascent(self):
        d = json.loads((ROOT / "public" / "data" / "directory.json").read_text(encoding="utf-8"))
        for code in ("501ю", "502ю"):
            txt = d["knownNotes"][code]["text"]
            self.assertIn("501ю и 502ю", txt)
            self.assertIn("не через лестницу ИУ3", txt)
            self.assertIn("особый подъём", txt)

    def test_route_geometry_has_no_hooks(self):
        # маршрут 420→427ю проходит 429ю → 427ю и не заходит в южный двор; 2→4 у 429ю, 4→5 у 417ю
        sys.path.insert(0, str(ROOT / "tools"))
        from validate_plan import _dijkstra  # noqa: E402
        edges = {e["id"]: e for e in PLAN["graph"]["edges"]}
        nodes = self._nodes()
        r = _dijkstra(PLAN, "ent:bauman", "iu:3")
        self.assertIsNotNone(r)
        _, es, ns = r
        seq = [(edges[e]["stairs"]["fromFloor"], edges[e]["stairs"]["toFloor"]) for e in es if edges[e].get("kind") == "stairs"]
        self.assertEqual(seq, [(2, 4), (4, 5)])
        i429, i417 = ns.index("c:s:429ю"), ns.index("c:s:417ю")
        self.assertLess(i429, i417)
        self.assertEqual(ns[ns.index("iu:5stair") - 0], "iu:5stair")
        # 4→5 выходит из узла у 417ю, а не из s:arc90
        e45 = edges["e:iu:4-5"]
        self.assertLess(math.hypot(nodes[e45["from"]]["x"] - nodes["c:s:417ю"]["x"], nodes[e45["from"]]["y"] - nodes["c:s:417ю"]["y"]), 25)


if __name__ == "__main__":
    unittest.main()
