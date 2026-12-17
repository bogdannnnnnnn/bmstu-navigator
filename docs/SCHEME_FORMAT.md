# Как добавлять схемы, аудитории и переходы

Данные отделены от представления: сцены A/B и `floor3d.js` читают только JSON, приложение — `core.js`.
Никаких растров официальных схем в поставке нет — только факты (номера, топология, привязка).

## 1. Схема ГУК (`public/data/plan.json`, `navigator.plan/1`)

Собирается скриптом `tools/build_plan.py` (правьте его и пересобирайте — не редактируйте JSON руками).

- **Новая аудитория.** В `build()` добавьте `b.add_rect_room(...)` (прямоугольная) или включите номер в
  `NORTH4`/`SOUTH4`/`NORTH3` (дуговые комнаты циркулей). Для маршрутизируемой комнаты:
  `routable=True` + `entry` (точка у двери) + узел графа (`self.node(...)` или авто для `add_rect_room`) +
  ребро `kind="door"` от комнаты к коридорному узлу. Координаты `entry` обязаны лежать в `poly` (допуск 14 ед.).
- **Новый переход/лестница.** Узел `kind="corridor|landing"` + рёбра `kind="corridor"` с `leg="<id>"`.
  Вертикальный переход: `kind="stairs_access"` (площадка↔лестница) + `kind="stairs"` c `stairs:{fromFloor,toFloor}`;
  для нестандартной формулировки шага — `labelFwd/labelRev/landmark`.
- **Указания.** Добавьте запись в `legs`: `baseFwd/baseRev`, `iconFwd/iconRev` (см. `core.js`:
  `straight, turn-left, turn-right, curve-left, curve-right, stairs-up, stairs-down, finish, door`),
  `landmarkFwd/landmarkRev`, `viaRooms` (подстановка «мимо 422–432»), `suffixFwd/suffixRev`
  (добавляется только при полном прохождении участка), `firstPrefixFwd`.
- **Точность.** Каждой комнате/месту — `accuracy` (`схема`, `схема (силуэт)`, `схема (ИУ3)`, `привязка`) и
  `provenance`; в `provenance.sources` — источник с URL. Если дверь/проход не подтверждены схемой, комната
  остаётся `routable=false` (показывается, но маршрут к ней не строится).
- **Запрещено:** придумывать двери, комнаты, проходы и доступность; соединять этажи «по догадке»;
  подставлять номер из похожего (404 ≠ 404ю).

После правок:

```bash
cd navigator
python3 tools/build_plan.py
python3 tools/validate_plan.py
python3 -m unittest discover -s tests -p 'test_plan.py'
node tools/make_fixture.mjs
node --test tests/core.test.mjs
```

`validate_plan.py` проверяет ids, полигоны, дуги, связность, легенды, достижимость и эталонные маршруты
(420→427ю, 420→384, 420→219, ent:bauman→iu:3, 435→406ю, отсутствие маршрута к столовой).

## 2. Правила номеров (`public/data/directory.json`)

`prefixCodes` (К, КХ), `suffixCodes` (МТ, БМ, КК, Т, Э, М, Л, Х, Ю, К, B2…C3), `knownNotes`
(501ю/502ю/513ю/515ю), `extraAliases`. Расшифровка — `core.decodeRoomNumber`; для номеров без плана
показывается «По номеру … нет плана этажа» + этаж/корпус/аудитория, без маршрута.

## 3. Кампус (`site-layout.json` v2 + `osm-context.json`) и этажи (`/atlas`)

См. `docs/SITE_DATA.md` и `docs/ATLAS_INTEGRATION.md`. Каталог и посадка связываются по `atlasId`
(числовой id здания из `index.json`). Архивные здания (№6, №9) в `site-layout` не входят — приложение
помечает их «Архив» по списку `ARCHIVE_ATLAS_IDS` в `app.js` и не выводит на карту.
