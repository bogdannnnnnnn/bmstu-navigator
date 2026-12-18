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

## Лист 120 и сборка 9103

- Изображение листа 120 во всех режимах (атлас 2D/3D, Canvas-fallback, одиночные и составные маршруты) задаёт `sheetImageUrl(levelId)`: для 120 — `plans/120.svg`, для остальных — `atlas/{id}.webp`. `atlas/full/120.webp` — только явная ссылка «Исходное фото ↗»; фоновый HEAD архива для 120 не выполняется (`shouldProbeFullScan`). Явные ссылки «Чертёж ↗», «PDF А1 ↗» (`plans/120.pdf`, готовится отдельно) и «Исходное фото ↗» — область нажатия от 36 px, в один ряд.
- `interiors/120.json`: 43 именованных помещения (41 номер + «Ж» и «Столовая») + подсобки; у оставшихся старых полигонов сохранены технические `nodeId: u:120:N` (с пропусками; `u62`/`u63` — «Ж» и «313юа») и `name` точно как на карте. Сеть листа 120 — 43 полноценных `kind:room, access:door` с реальными id (`l:22:300аю`, `l:22:306ю`, `l:22:309ю`, `l:22:329ю`, `l:22:330аю`↔подпись «330юа» и алиас «330аю», `l:22:331ю`, `l:22:333ю`, `l:22:335ю`, `poi:120:339ю` — комната 339ю с алиасом «Студенческий совет», остальные `p:120:<имя>`, `p:120:cafe`, `p:120:wc`); `center` — из полигона комнаты, `point` — реальный порог из `doors` (у Столовой — открытый вход [423,2928], не дверь из `doors`). Валидаторы и обрезка сохраняют `nodeId`; `collectLabels` сопоставляет метку с комнатой по `nodeId` → точному имени → алиасам сети (второй проход; в метке остаются id сети, `nodeId` и `match`). Старые `u:120:N`-заглушки, «?» и выдуманные номера на 120 запрещены; `300а.2ю` остаётся только этажом (`floorOnly`).
- 9103: 120 — ручная объёмная часть (`.clip.x1 = 6944.56`, локальный шов 3954, масштаб 1.64), остальные четыре части — растры. Из их растра и из белого растра 120 в сборке вычитаются три непересекающихся прямоугольника 120 (`SCHEME120_FOOTPRINT`: `[0,380,3954,3512]`, `[3180,0,3954,380]`, `[3954,0,3995,950]` в локальных px) в WebGL, Canvas-fallback и SVG маршрута; верхний левый угол 120 не перекрывает стену 313. Геометрия 120 в 9103: ниже y=950 — шов X=3954, выше y=950 край сохраняется до X=3995 (77 начинается с y≈1091), у сплошной плиты верхние вершины сохраняются без растяжения. 9104 не изменяется.
- В 2D-плане (включая Canvas-fallback и 9103) оверлей 120 привязан к напечатанным подписям реального `plans/120.svg` (`#academic-labels [data-label]`: `data-x`/`data-y`/`data-size`), а не к центроиду. Читаемый напечатанный номер (высота ≥ 12 px, `scheme120LabelMode`) получает прозрачную кнопку-область min-height 24 px с доступным текстом без второго видимого номера (лёгкий синий контур/тинт на hover, фокусе и выбранном); мелкий — одиночную компактную полностью непрозрачную метку ровно на нём (выбранная синяя). Коллизии прореживают соседние метки, область попапа зарезервирована; выбранный номер виден всегда и приоритетен, последний закрытый (×) — приоритет коллизии на том же кадре без активной окраски и попапа, сбрасывается камерой/режимом и не действует на общем виде. `scheme120LabelVisible`/`.is-near` (зум ≥ 2, 30 px) — только резерв при неразобранном SVG. «?» на 120 не выводятся ни в 2D, ни в 3D; в 3D имена, клики, сцена и масштабирование — по прежним общим правилам, чужие листы не меняются. `plans/120.svg` (width=4096, height=3512, viewBox) растрируется на белый canvas 4096×3512 только для `.svg`-URL, без новых зависимостей.
- Карточка 120: «Южное крыло · 3 этаж», легенда «Крупно — номера аудиторий. Дробь — инвентарный номер и площадь. Размеры в метрах.» (без обещания, что подписаны все комнаты), выбор «Номер на плане» + «Показать» (значения — реальные id сети), подсказка «Клик по номеру: «Отсюда» / «Сюда».» и ссылки «Чертёж ↗» / «PDF А1 ↗» / «Исходное фото ↗». Карточка 9103: один блок «Южное крыло» с теми же ссылками и легендой; выбор номера — в `planLegend` без повтора легенды; счётчик `netRoomCount` — только подтверждённые метки. «Отсюда»/«Сюда» работают только по реальному id сети.
