# Интеграция /atlas (комплект этажей из ZIP) · контракт

Комплект `/atlas/…` генерирует **другая сессия lead** в `navigator/public/atlas/` (её же
`navigator/tools/atlas/`, `navigator/tests/atlas/`, `.studio/atlas/`). Мы эти пути **не правим и не
дублируем** — только читаем по контракту. Исходный ZIP и документы нам недоступны.

## 1. Данные (read-only)

- `GET /atlas/index.json`:
  ```jsonc
  { "buildings": [ { "id": 2, "block": "B02", "name": "…", "address": "…",
      "levels": [ { "id": 9, "label": "2 этаж", "w": 4067, "h": 3722 }, … ] }, … ] }
  ```
  `id` — числовой идентификатор здания (`B##` → число, не код-строка). `levels[].id` — уникальный
  числовой id уровня; `w`, `h` — размеры **подслоя** в пикселях. Одноимённые этажи разных зданий
  различаются только `id` — ключи всегда по `level.id`.
- `GET /atlas/{level_id}.webp` — подслой (чистый план с номерами).
- `GET /atlas/{level_id}.json`:
  ```jsonc
  { "w": 4067, "h": 3722,
    "walls": [ [[x,y],[x,y],…], … ],   // независимые ЗАПОЛНЕННЫЕ простые полигоны без дыр
    "slabs": [ [[x,y],[x,y],…], … ] }  // то же, плиты
  ```
  Координаты — пиксели относительно верхнего левого угла подслоя, `y` вниз.
- `GET /atlas/shapes.json` — `{ "<building_id>": { "w":…, "h":…, "slabs":[…] }, … }` по
  репрезентативным этажам (для превью/силуэтов зданий).
- Ошибка/отсутствие файла — честное сообщение в UI, без подстановки чужих данных.

## 2. Рендер этажа (`public/js/floor3d.js`)

```js
export function isFloorWebGLSupported(): boolean
export function createFloorViewer(container, opts = {}): FloorViewer
// opts: { reducedMotion?: () => boolean,
//         onError?: (err: {code:string, message:string}) => void,
//         onReady?: (info: {id:number, width:number, height:number, walls:number, slabs:number}) => void }
```

`FloorViewer`:
- `async loadLevel(level, { signal } = {}) → { ok:boolean, superseded?:boolean, error?:{code,message} }`
  `level = { id, label, w, h, walls, slabs, imageUrl }`. Внутри: токен загрузки (новая загрузка/clear/
  dispose отменяет старую → `{ok:false, superseded:true}`), `signal`, освобождение прошлых
  геометрий/текстур/материалов. Ошибка картинки/данных → `onError({code,message})`, `{ok:false,error}`.
- `clear()`, `setMode('3d'|'2d')`, `setAzimuth(deg)`, `setTilt(deg)`, `orbitBy(dAz, dTilt)`,
  `zoomBy(f)`, `fit()`, `resetView()`, `getView() → {az, tilt, zoom}`, `setView({az, tilt, zoom})`,
  `resize()`, `isFallback()`, `dispose()`.
- 3D (WebGL, three.js r180 из `../assets/vendor/three/three.module.min.js`): матовая тёпло-белая
  плита (только полигоны `slabs`, без прямоугольника всего листа), поверх — чистый подслой
  (`MeshBasicMaterial`/`map`, UV = пиксели плана → 0..1, `SRGBColorSpace`, `anisotropy`), выдавленные
  стенки `walls` (высота ~3–4% длинной стороны, чтобы не закрывать номера), мягкие тени,
  перспективная/ортографическая камера, свободный азимут (360°) и наклон (22°..80°), pan, wheel/pinch.
- 2D — ортографическая проекция сверху (без наклона), pan/zoom/pinch.
- Fallback без WebGL — Canvas2D, та же ортографическая 2D-сцена (плиты, подслой, стенки, pan/zoom),
  тот же API, `isFallback() === true`, те же ошибки/гонки.
- `dispose()` снимает слушатели, освобождает GPU-ресурсы и DOM.

## 3. Интеграция в приложение (app.js)

- Кампус (3D/2D) → выбор корпуса (каталог, карта, поиск) → выбор этажа (все уровни из
  `index.json`) → `floor3d.loadLevel(...)` без перезагрузки страницы; назад — к кампусу.
- URL: `?mode=campus&building=<id>&level=<level_id>&view=3d|2d&az=…&tilt=…&zoom=…` (плюс
  позиция камеры кампуса). Положение и этаж восстанавливаются из ссылки.
- `/atlas/index.json` может отсутствовать (комплект ещё не собран) — приложение показывает
  честное сообщение и остаётся работоспособным (кампус, каталог по `campus.json`, вкладка «Маршрут»).
