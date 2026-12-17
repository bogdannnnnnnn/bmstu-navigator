#!/usr/bin/env python3
"""Сборка public/data/site-layout.json — посадочные данные для объёмной миниатюры кампуса.

Пока используется схематическая раскладка из campus.json (кластеры A–G).
Когда Astra пришлёт таблицу .studio/nav-ref/layout.md (x восток, y юг, метры от центра
кампуса), этот файл заменяется/обновляется ею; campus3d.js читает только site-layout.json
(+ campus.json для реки, дорог, парков и деревьев).
"""
from __future__ import annotations

import json
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
CAMPUS = ROOT / "public" / "data" / "campus.json"
OUT = ROOT / "public" / "data" / "site-layout.json"

# высота (в единицах схемы), тип, короткая подпись, приоритет подписи (1 — всегда, 2 — при приближении, 3 — на крупном плане)
PROFILE = {
    "A1": {"height": 22, "kind": "guk", "label": "ГУК", "priority": 1},
    "A2": {"height": 18, "kind": "edu", "label": "МТ", "priority": 2},
    "A3": {"height": 17, "kind": "edu", "label": "ИБМ", "priority": 2},
    "B1": {"height": 16, "kind": "edu", "label": "Химлаб", "priority": 2},
    "B2": {"height": 15, "kind": "edu", "label": "Квантум Парк", "priority": 2},
    "B3": {"height": 14, "kind": "edu", "label": "Фанагорийский дворец", "priority": 3},
    "B4": {"height": 16, "kind": "edu", "label": "Конгресс-холл", "priority": 2},
    "B5": {"height": 15, "kind": "edu", "label": "Технологии защиты природы", "priority": 3},
    "B6": {"height": 14, "kind": "edu", "label": "Цифровое материаловедение", "priority": 3},
    "B7": {"height": 15, "kind": "edu", "label": "ИТ-кластер", "priority": 3},
    "B8": {"height": 16, "kind": "edu", "label": "ФИЦ", "priority": 3},
    "B9": {"height": 15, "kind": "edu", "label": "ПИШ", "priority": 2},
    "C1": {"height": 13, "kind": "edu", "label": "Медицинский центр", "priority": 3},
    "C2": {"height": 14, "kind": "edu", "label": "БМТ", "priority": 3},
    "C3": {"height": 15, "kind": "edu", "label": "Роботоцентр", "priority": 2},
    "C4": {"height": 24, "kind": "dorm", "label": "Общежитие №1", "priority": 2},
    "C5": {"height": 20, "kind": "edu", "label": "Липгарт", "priority": 3},
    "C6": {"height": 18, "kind": "edu", "label": "НТС", "priority": 3},
    "D1": {"height": 18, "kind": "edu", "label": "Энерго", "priority": 2},
    "D2": {"height": 18, "kind": "edu", "label": "СМ", "priority": 2},
    "D3": {"height": 24, "kind": "dorm", "label": "Общ. №10", "priority": 3},
    "D4": {"height": 24, "kind": "dorm", "label": "Общ. №11", "priority": 3},
    "E1": {"height": 30, "kind": "edu", "label": "УЛК", "priority": 1},
    "E2": {"height": 26, "kind": "dorm", "label": "Общ. №16", "priority": 3},
    "E3": {"height": 26, "kind": "dorm", "label": "Общ. №17", "priority": 3},
    "E4": {"height": 26, "kind": "dorm", "label": "Общ. №18", "priority": 3},
    "F1": {"height": 24, "kind": "dorm", "label": "Спектр", "priority": 2},
    "F2": {"height": 24, "kind": "dorm", "label": "Парус", "priority": 2},
    "F3": {"height": 18, "kind": "edu", "label": "СК", "priority": 2},
    "F4": {"height": 24, "kind": "dorm", "label": "Общ. №2", "priority": 3},
    "G": {"height": 9, "kind": "sport", "label": "Стадион «Металлург»", "priority": 1},
}


def main():
    campus = json.loads(CAMPUS.read_text(encoding="utf-8"))
    buildings = []
    for b in campus["buildings"]:
        prof = PROFILE.get(b["id"], {"height": 15, "kind": "edu", "label": b["name"], "priority": 3})
        buildings.append({
            "key": b["id"], "block": b.get("block", b["id"]), "code": b["code"],
            "name": b["name"], "full": b["full"], "cluster": b["cluster"],
            "x": b["cx"], "y": b["cy"], "w": b["w"], "d": b["h"], "rot": b["rot"],
            "address": b.get("address"), "addressConfirmed": bool(b.get("addressConfirmed")),
            "yandex": b.get("yandex"), "howTo": b.get("howTo") or "", "note": b.get("note") or "",
            "plan": b.get("plan"),
            **prof,
        })
    out = {
        "schema": "navigator.site-layout/1",
        "source": "Схематическая раскладка по официальной карте кампуса (campus.json). Заменяется таблицей layout.md от Astra (x восток, y юг, метры от центра кампуса).",
        "units": "site",
        "center": {"x": 650, "y": 380},
        "buildings": buildings,
    }
    OUT.write_text(json.dumps(out, ensure_ascii=False, indent=1), encoding="utf-8")
    print("site-layout.json:", len(buildings), "buildings,", OUT.stat().st_size, "bytes")


if __name__ == "__main__":
    main()
