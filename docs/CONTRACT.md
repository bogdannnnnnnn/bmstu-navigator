# Навигатор по Бауманке · контракт данных и сцен

Версия: `2026-12-16.1`. Владелец контракта — lead. Сцены A и B меняют только свои каталоги
`public/scenes/a/` и `public/scenes/b/` и не трогают общие файлы.

## 1. Файлы

```
navigator/
  server.py                      # статический сервер только для public/, 127.0.0.1:8787
  public/
    index.html, css/app.css, js/{core.js,app.js,icons.js,campus.js}
    data/plan.json               # схема ГУК: геометрия, аудитории, граф, легенды шагов
    data/directory.json          # правила номеров аудиторий, алиасы, внeплановые пометки
    data/campus.json             # векторная схема кампуса
    data/meta.json               # источники, покрытие, ограничения
    scenes/a/scene.js (+scene.css, dev.html)   # сцена A — изометрическая аксонометрия
    scenes/b/scene.js (+scene.css, dev.html)   # сцена B — ортогональный план с 3D-высотой
    assets/fonts/onest/*.ttf + OFL.txt
  tools/{build_plan.py,validate_plan.py}
  tests/                         # node:test для core.js + python unittest для данных
  docs/CONTRACT.md, docs/SCHEME_FORMAT.md
```

## 2. plan.json (схема `navigator.plan/1`)

Система координат плана: `x` вправо, `y` вниз, поле `1200×800`, единицы условные (не метры).
Ориентация исходника: **Северное крыло справа, Южное слева**, Яуза внизу.

- `space`, `view` (`rotationDeg -16`, `isoRotationDeg -22`, `isoTiltDeg 54`, `orthoTiltDeg 64`) — рекомендации для сцены.
- `context`: `river {poly, bank}`, `paths[]`, `blocks[]` (2-я/1-я проходная + тихие соседние объёмы), `trees[] {x,y,r,tone}`, `labels[] {text,x,y,kind,size}`.
- `floors["2"|"3"|"4"|"5"]`:
  - `label`, `coverage {level,title,summary,missing}`, `schematic?`
  - `zones.mass[] {id,kind,wing,poly,label?}` — массив зданий (крылья, центральный корпус, лифты, нижний блок).
  - `zones.corridors[] {id,kind,poly,note?}` — проходимые зоны (`gallery|landing|arc|lane`).
  - `zones.stairs[] {id,poly,treads:"x"|"y",label,routable,node?}` — лестницы; `treads:"y"` — ступени поперёк оси Y (горизонтальные линии).
  - `zones.courtyards[] {id,kind:"lawn"|"court",poly}`.
  - `labels[] {text,x,y,kind,size,align?}` — подписи крыльев, дворов, мест.
- `rooms[]`: `{id, floor, number|null, title, short, dept|null, wing:"north"|"south"|"central", kind:"room"|"hall"|"dept"|"landmark", poly[[x,y]...], label{x,y,angle,size}, entry{x,y}, node, routable, accuracy, provenance, note?, aliases?, arc?}`.
  - `label.angle` — поворот текста в градусах (по часовой стрелке на экране плана; для дуговых аудиторий текст идёт по радиусу).
  - `routable:false` — аудитория показана, но маршрут к ней не строится (нет подтверждённого входа).
- `places[]`: как комнаты, но без `poly` (может быть `null`): «Красная площадь», «Вход ГУК · 2-я Бауманская».
- `graph.nodes[] {id,x,y,floor,kind,room?,label?}`, `graph.edges[] {id,from,to,floor,kind:"corridor"|"door"|"stairs"|"stairs_access",weight,leg?,geom:{type:"line"}|{type:"arc",center,r,a0,a1},stairs?}`.
  - Дуги: углы в градусах, математическая ориентация (0° = вправо, 90° = вверх); точка `(cx + r·cos a, cy − r·sin a)`.
  - `stairs`-ребро: `{fromFloor,toFloor,labelFwd?,labelRev?,landmark?}`.
- `legs[]`: `{id,floor,baseFwd,baseRev,iconFwd,iconRev,landmarkFwd,landmarkRev,viaRooms?,suffixFwd?,suffixRev?,firstPrefixFwd?,accuracy?}` — шаблоны указаний; прямой текст = `baseFwd` + (` мимо {via}` для `viaRooms`) + `suffixFwd` (если участок пройден целиком).

Уровни точности (`accuracy`): `схема` → `схема (силуэт)` → `схема (ИУ3)` → `привязка`. Подробно — в `provenance.accuracyLevels`.

## 3. State, который приложение передаёт сцене

```jsonc
{
  "scene": "a",                  // 'a' | 'b'
  "mode": "route",               // 'route' | 'campus' (сцена видна только в 'route')
  "mapMode": "3d",               // '3d' | '2d'
  "floor": "4",                  // активный этаж: '2'|'3'|'4'|'5'
  "floorsAvailable": ["2","3","4"],  // + "5" если маршрут ведёт к ИУ3
  "origin": RoomLite | null,
  "dest": RoomLite | null,
  "activeStep": -1,              // -1 — режим обзора; 0..n-1 — активный шаг ведения
  "route": Route | null
}
```

`RoomLite`: `{id, floor:"4", number:"420"|null, title, short, dept, wing, kind, node, routable, entry:{x,y}, label:{...}, note?}`.

```jsonc
Route = {
  "ok": true,
  "fromFloor": "4", "toFloor": "4",
  "floors": ["4"],               // этажи в порядке посещения
  "segments": [{"floor":"4", "points":[[x,y],...]}],   // полилиния по каждому этажу
  "steps": [Step...],
  "bounds": {"x0":..,"y0":..,"x1":..,"y1":..}
}
Step = {
  "index": 0, "text": "Выйдите из 420 и идите по Северному циркулю мимо 422–432 к лестнице у 432",
  "icon": "curve-left",          // straight | turn-left | turn-right | curve-left | curve-right | stairs-up | stairs-down | door | finish | walk
  "floor": "4", "floors": ["4"], "landmark": "Лестница у 432",
  "kind": "move" | "stairs" | "finish",
  "points": [[x,y],...],         // линия шага на его этаже (может быть пустой)
  "bounds": {"x0":..,"y0":..,"x1":..,"y1":..}   // bbox для фокуса камеры на шаге
}
```

## 4. API сцены

`public/scenes/<id>/scene.js` — ES-модуль без внешних импортов (никаких сетевых запросов):

```js
export function mount(root, api) {
  // root — пустой <div class="scene-root">, занимает весь атлас (position:absolute; inset:0).
  // api: {
  //   getState(): State,
  //   onRoomClick(roomId: string): void,   // клик/тап по аудитории
  //   reducedMotion(): boolean,
  // }
  return {
    setState(state) {},          // полная перерисовка/обновление; вызывается до первого focus
    focus(target) {},            // {mode:'route'|'step'|'floor', step?:number, instant?:boolean, insets?:{top,right,bottom,left}}
    zoomBy(factor) {},           // >1 приблизить, <1 отдалить (кнопки +/−)
    fit() {},                    // вписать текущий контекст (маршрут, иначе этаж)
    setMode('2d'|'3d') {},
    resize() {},
    destroy() {},
  };
}
```

Правила:
- Сцена рисует **только** `state.floor` (данные `plan.floors[floor]`, комнаты `plan.rooms.filter(r => String(r.floor) === floor)`, `plan.places` для этого этажа).
- Маркеры маршрута: старт — синий круг с белым ободком и плашкой `origin.short`; финиш — единственная тёплая киноварная/коралловая объёмная геометка с плашкой `dest.short`. Маркер рисуется только на своём этаже (старт — на `route.fromFloor`, финиш — на `route.toFloor`).
- Линия маршрута: белая подложка + ультрамарин `#255FF5`, указатели-стрелки по направлению; при `activeStep >= 0` участок шага выделяется, остальная линия приглушается.
- Подписи: «Южное крыло» слева, «Северное крыло» справа (из `labels`), номера соседних аудиторий, «Лестница», дворы, Яуза. Без налезания друг на друга и на маркеры; на дугах подписи аудиторий повёрнуты по радиусу (`label.angle`).
- Светлая база: фон `#E9EFF6`, архитектура тёплый белый, сине-серые торцы, акцент `#255FF5`, текст `#152037`. Шрифт `'Onest'`.
- Мышь/тач: pan + wheel/pinch zoom; клик по комнате → `api.onRoomClick(id)`; hover 140ms; переходы камеры 320ms `cubic-bezier(.2,.8,.2,1)`; при `api.reducedMotion()` — без анимаций.
- `focus({mode:'route'})` — вписать маршрут (все его этажи/сегменты); `focus({mode:'step', step})` — вписать `steps[step].bounds` (если шаг на другом этаже, приложение уже переключило `state.floor`); `focus({mode:'floor'})` — вписать этаж целиком. Необязательное поле `insets: {top,right,bottom,left}` (в px экрана) — безопасные поля: вписывать бокс в прямоугольник root, уменьшенный на эти отступы (слева плавающая панель, справа контролы). Если `insets` не переданы — поля 0.
- Клики/жесты не должны всплывать как прокрутка страницы; страница полноэкранная, скролла нет.
- Сцена не добавляет глобальных переменных, кроме `export`, и убирает за собой в `destroy()`.

## 5. Проверка

- `python3 server.py` → `http://127.0.0.1:8787/?scene=a` и `?scene=b`.
- Автономно: `scenes/a/dev.html` (и `b/dev.html`) — открывает сцену с `scenes/fixture.json` (реальные состояния, собранные `core.js`).
- `node --test tests/` — ядро; `python3 -m unittest discover -s tests` — данные и валидатор.


## Дополнение 2026-12-16.4

- Сцена маршрута одна — **B** (`public/scenes/b/`); `?scene=a|b` считается legacy-входом в режим маршрута.
- Главная — кампус (`mode=campus`): `js/campus3d.js` (v3, WebGL) + `js/campus.js` (2D SVG / fallback).
  Данные: `site-layout.json` v2 + `campus-scene.json` + `materials/*.webp` (4×4 пролёта ≈14×14 м, кровли ≈10 м).
- Этажи `/atlas`: `js/floor3d.js` (`loadLevel` одиночный лист или `parts[]` с `offset/scale/clip`, `setInsets`).
  Композиты — `public/data/composites.json` (9101–9105, «ГУК · 3 секции»). Подписи уровней — `level-labels.json`
  (клиентская нормализация, `index.json` не меняется).
- Кампус → этаж: `openLevelById(levelId)` в `app.js`; URL: `mode, view, building, level, az, el, zoom, d, faz, ftilt, fzoom`.
