#!/usr/bin/env python3
"""Dry summary + control path for the tower network -> .studio/qa/navigator/net/tower/SUMMARY.md"""
import collections
import json
import os

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.dirname(HERE))))
NET = os.path.join(ROOT, 'navigator', 'public', 'network', 'tower.json')
OUT = os.path.join(ROOT, '.studio', 'qa', 'navigator', 'net', 'tower', 'SUMMARY.md')
FLOOR = {75: '1', 76: '2', 77: '3', 79: '5', 80: '6', 81: '7', 82: '8', 83: '9',
         84: '10 (в атласе ошибочно «-1», см. check84)', 85: '11', 86: '12', 87: '13 (техэтаж)',
         67: '2 (Клубный корпус, POI)',
         118: '1 (южное крыло)', 119: '2 (южное крыло)', 120: '3 (южное крыло, только лестницы)',
         122: '5 (южное крыло)',
         109: '1 (северное крыло)', 106: '2 (северное крыло)', 104: '3 (северное крыло)',
         102: '5 (северное крыло)'}
EDGE_RU = {'walk': 'пешком', 'stairs': 'лестница', 'lift': 'лифт', 'guide': 'ориентир/текст', 'gap': 'неразмеченный участок (gap)',
           'exit': 'выход', 'street': 'улица'}


def bfs(doc, start, goal):
    g = collections.defaultdict(list)
    for e in doc['edges']:
        g[e['a']].append((e['b'], e, 'fwd'))
        g[e['b']].append((e['a'], e, 'rev'))
    q = collections.deque([start]); prev = {start: None}
    while q:
        u = q.popleft()
        if u == goal:
            break
        for v, e, d in g[u]:
            if v not in prev:
                prev[v] = (u, e, d); q.append(v)
    if goal not in prev:
        return None
    out = []; cur = goal
    while prev[cur] is not None:
        u, e, d = prev[cur]
        out.append((u, cur, e, d)); cur = u
    return list(reversed(out))


def main():
    doc = json.load(open(NET, encoding='utf-8'))
    nodes = {n['id']: n for n in doc['nodes']}
    by_sheet = collections.defaultdict(lambda: collections.Counter())
    rooms_by_sheet = collections.defaultdict(list)
    for n in doc['nodes']:
        by_sheet[n['sheet']][n['kind']] += 1
        if n['kind'] == 'room':
            rooms_by_sheet[n['sheet']].append(n)
    L = []
    L.append('# tower · сводка сети (по состоянию сборки)\n')
    L.append('Источник: `navigator/public/network/tower.json` — сборка `navigator/tools/network/tower/build_tower.py` из `tower.source.json` + все три крыла по умолчанию: `wings.json` (118,119), `wings_south.json` (120,122), `wings_north.json` (109,106,104,102). `--no-wings` отключает крылья.\n')
    L.append(f'Всего: узлов {len(doc["nodes"])}, рёбер {len(doc["edges"])}; '
             f'комнат {sum(1 for n in doc["nodes"] if n["kind"] == "room")}, '
             f'с дверью/ребром {sum(1 for n in doc["nodes"] if n["kind"] == "room" and n.get("access") == "door")}, '
             f'только на плане (access plan) {sum(1 for n in doc["nodes"] if n["kind"] == "room" and n.get("access") == "plan")}.\n')
    L.append('## Охват по листам\n')
    L.append('| лист | этаж | узлы | комнат | door | plan | оверлей |')
    L.append('|---|---|---|---|---|---|---|')
    for sh in sorted(by_sheet):
        c = by_sheet[sh]
        r = rooms_by_sheet[sh]
        ov = f'overlays/ov_{sh}.jpg'
        L.append(f'| {sh} | {FLOOR.get(sh, "крыло")} | {sum(c.values())} | {c["room"]} | '
                 f'{sum(1 for n in r if n.get("access") == "door")} | {sum(1 for n in r if n.get("access") == "plan")} | `{ov}` |')
    L.append('\n## Вертикальные связи\n')
    L.append('- Главная лестница (холл A): `s:75:main` — `s:76:main` — `s:77:main` — `s:78:main` (внешний узел guk) — `s:79:main`.')
    L.append('- Боковые лестницы: `s:79..83:left` (Б) и `s:79..83:right` (В) — цепочки 79↔80↔81↔82↔83. На 84–86 лестницы Б/В выделены узлами без вертикальных рёбер: совпадение клеток с 83 по планам не подтверждено (другая ширина объёма).')
    L.append('- Лифты: две шахты; на 75–83 x 1157/2133, на 84–86 x 796/1772 (в сырых координатах те же 1537/2513). Единая цепочка 75↔86 через внешние холлы `guk.json`: `l:78:lift_w` (1151.0, 693.9) и `l:78:lift_e` (2132.7, 693.9) — совпадение с нашими x 1157/2133 в пределах 6 px. В тексте рёбер: работа лифта не проверялась.')
    L.append('- Лестница 87 (техэтаж) — узел `s:87:left` без вертикального ребра: выход на техэтаж по планам не подтверждён.')
    L.append('\n## Контрольный путь\n')
    for a, b in (('s:78:main', 'b:19'), ('b:19', 's:78:main')):
        p = bfs(doc, a, b)
        if not p:
            L.append(f'- `{a}` → `{b}`: НЕТ ПУТИ')
            continue
        kinds = [f'{u} → {v} [{e["kind"]}]' for u, v, e, d in p if e['kind'] != 'walk']
        walk_n = sum(1 for _, _, e, _ in p if e['kind'] == 'walk')
        L.append(f'- `{a}` → `{b}`: OK, шагов {len(p)} (из них walk {walk_n}); '
                 f'нетривиальные переходы: ' + '; '.join(kinds))
    wing_sheets = {118, 119, 120, 122, 109, 106, 104, 102}
    L.append('\n## Крылья (все три файла включены по умолчанию)\n')
    wsheets = sorted({n['sheet'] for n in doc['nodes'] if n['sheet'] in wing_sheets})
    L.append(f'- Листы крыльев в сборке: {wsheets}.')
    for fn in ('wings.json', 'wings_south.json', 'wings_north.json'):
        fpath = os.path.join(HERE, fn)
        if os.path.exists(fpath):
            w = json.load(open(fpath, encoding='utf-8'))
            ws = sorted({n['sheet'] for n in w['nodes']})
            rs = [n for n in w['nodes'] if n['kind'] == 'room']
            L.append(f'- `{fn}`: узлов {len(w["nodes"])}, рёбер {len(w["edges"])}, комнат {len(rs)} '
                     f'(door {sum(1 for n in rs if n.get("access") == "door")}, plan {sum(1 for n in rs if n.get("access") == "plan")}), листы {ws}.')
    rep_path = os.path.join(ROOT, '.studio', 'qa', 'navigator', 'net', 'tower', 'build_report.json')
    if os.path.exists(rep_path):
        rep = json.load(open(rep_path, encoding='utf-8'))
        L.append(f'- Отброшено невалидных рёбер при сборке: {len(rep.get("dropped_edges", []))} (см. `build_report.json`). '
                 'Санитайзер сборки отбрасывает вертикальные рёбра через этаж (например 104→102 без площадки на 103), cross-sheet walk, рёбра без text/back и via не у walk.')
    L.append('- Север (1–3, 5): подтверждённые лестничные цепочки 109↔106↔104 (A, B, V, G — 7 рёбер) сохранены; помещения 5 этажа (лист 102, 44 комнаты) сохранены, но вертикальных рёбер 104↔102 нет: посадка на 4 этаже (103) не подтверждена.')
    L.append('- Лист 120: учебных номеров нет — только 4 узла лестниц, комнат 0 (не домысливались).')
    L.append('- 501ю / s:122:tip: `s:122:tip` соединён только с `j:122:lobby`, оттуда walk к `p:122:501ю`, `501аю`, `501вю`; `502ю` идёт через `502аю` и к tip не привязан. Связь tip с 4 этажом (121) НЕ добавлена: лестница в конце прямой части крыла 121 (у 400а.1ю) на плане есть, но в `guk.json` для неё нет узла, а `s:121:sw/se/arc` — другие клетки; подъём к кафедре ИУ3 не затронут.')
    L.append('- Крылья не имеют выдуманных стыков с ядром башни/другими листами: крылья остаются отдельными компонентами до отдельных согласованных вертикальных привязок (ожидаются правки Севера).')
    L.append('\n## Источники и сверка\n')
    L.append('- Листы `navigator/public/atlas/{75..77,79..87,67,118..122,109..104,102}.webp` (координаты в пикселях webp); `.studio/nav-ref/rooms.md` (78 эталон, mid/mida, двери/окна/оси), `.studio/nav-ref/layout.md` (этажи, 84 = 10 этаж, объём 9–12), `.studio/nav-ref/check84.jpg`.')
    L.append('- Двери: длинные поперечные штрихи на полосе стены коридора (y≈651 верх, y≈935/937 низ), проверка — оверлеи `overlays/ov_<sheet>.jpg`. Комнаты без подтверждённого собственного порога — `access:"plan"`, без рёбер.')
    L.append('- Внешние ссылки: `s:78:main`, `l:78:lift_w`, `l:78:lift_e` (guk), `b:19` (улица). `b:19` в файле не определяется — только ребро `kind:"gap"` с text/back и явным пробелом (`docs/JOURNEY.md`: даёт статус partial, не проверено целиком).')
    L.append('- Крылья: листы 118,119,120,122 (building 22) и 109,106,104,102 (building 21); лист 67 — единственный POI Клубного корпуса (building 17).')
    L.append('\n## Пробелы и ограничения (честно)\n')
    L.append('- Улица и подход к проходной №1 ГУК (2-я Бауманская) в этой сети не размечены: ребро `e:75:main` → `b:19` — `kind:"gap"` с text/back; для прохода нужен пропуск. Схема МГТУ (подъём со 2-й Бауманской на 2 этаж через двор) не превращена в линию.')
    L.append('- Точка выхода `e:75:main` поставлена у южного портика (тамбур 23) по рисунку 75 листа; дверь тамбура на плане не подписана как конкретный выход — возможна уточняющая сверка.')
    L.append('- Лифты: отмечены как «по планам та же шахта; работа не проверялась»; узлы 4 этажа (`l:78:lift_w/e`) — внешние из `guk.json`, не дублируются.')
    L.append('- Сверка `.studio/atlas/raw/76.jpg`: подтверждено «294г.1» (не «л»). На 85 в исходнике два помещения с жирной подписью «1105» (верхнее 9/1105 и нижнее 6б/1105); в сеть включено верхнее (с порогом 678), нижнее не дублируется.\n- 84–86: большинство аудиторий имеют `access:"plan"` (пороги на планах в мелких кластерах не подтверждены однозначно); 87 — техэтаж с люком, помещение 1301 исключено, оставлена только лестница Б без ребра.')
    L.append('- `Дом физики` — ЕДИНСТВЕННЫЙ POI `poi:67:dom-fiziki`: building 17, sheet 67 (2 этаж), point=center [2145,680], `access:"plan"`, без рёбер; label «Дом физики», aliases: Клубный корпус, Дом физики ГУК, ФН-4, маятник Фуко. P0-исправление: ошибочная точка `poi:76:dom-fiziki` в центре высотки (лист 76) удалена. Note: «Клубный корпус · стр. 2. Ориентир на втором этаже между помещениями 249.3–249.6. Точное положение маятника на плане не подписано».')
    L.append('- «Цоколь не смешивать»: лист 84 (в атласе подписан «-1») трактуется как 10 этаж узкого объёма; цокольных листов высотки в разметке нет.')
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    with open(OUT, 'w', encoding='utf-8') as f:
        f.write('\n'.join(L) + '\n')
    print('wrote', os.path.relpath(OUT, ROOT))


if __name__ == '__main__':
    main()
