/**
 * floor-transform.js — чистая геометрия поворота частей составного плана и правила меток
 * для floor3d.js. Модуль без DOM/three.js, импортируется и в браузере, и в node:test.
 *
 * ── rp.rotate (часть составного этажа, level.parts[]) ─────────────────────────
 * Допустимо 0 | 90 | 180 | 270 (число или числовая строка; null/undefined = поле не задано).
 * Поворот — ПО ЧАСОВОЙ в осях плана X→ (вправо), Y↓ (вниз) вокруг начала координат,
 * затем перенос в положительный квадрант:
 *   0   → (x, y)                 размеры (w, h)
 *   90  → (h - y, x)  [+h, 0]    размеры (h, w)
 *   180 → (w - x, h - y) [+w,+h] размеры (w, h)
 *   270 → (y, w - x)  [0, +w]    размеры (h, w)
 * После поворота применяются rp.scale (s) и rp.offset (ox, oy):
 *   common = (ox + px' * s, oy + py' * s).
 * Это совпадает с transformPoint в journey.js (id/координаты сети).
 *
 * ──netRooms[] (метки листа в исходных координатах webp) ──────────────────────
 *   name / displayLabel / label — видимое имя: displayLabel || name || label;
 *      (app.js уже передаёт name = displayLabel || label; модуль не фильтрует
 *      комнаты по совпадению букв с другими слоями — id + sheet задаёт app.js).
 *   center | point — [x, y] в пикселях исходного листа; поворачивается вместе с rp.rotate.
 *   id, sheet — идентичность узла сети (переносятся как есть; sheet числом или null).
 *   aliases — необязательные варианты названия из сети (для сопоставления с комнатой
 *      ручного макета, когда id сети не совпадает с техническим nodeId полигона).
 *   uncertain: true — номер не подтверждён: неинтерактивная серая «?»,
 *      доступный текст «Номер не подтверждён», маршрут не строится.
 *   inferred: true — гипотеза: приглушённый цвет и «≈» перед номером (честное отличие).
 */

export const ROTATIONS = Object.freeze([0, 90, 180, 270]);
export const UNCERTAIN_LABEL = 'Номер не подтверждён';

const clampN = (v, a, b) => (v < a ? a : v > b ? b : v);

/** Разбор rp.rotate: null/undefined → 0 (поле отсутствует), иначе только 0/90/180/270, иначе NaN. */
export function parseRotate(v) {
  if (v == null) return 0;
  if (typeof v !== 'number' && typeof v !== 'string') return NaN;
  if (typeof v === 'string' && v.trim() === '') return NaN;
  const n = Number(v);
  return Number.isInteger(n) && ROTATIONS.includes(n) ? n : NaN;
}

/** Размеры листа после поворота в локальной (повёрнутой) системе части. */
export function rotatedSize(w, h, rot) {
  return rot === 90 || rot === 270 ? [h, w] : [w, h];
}

/**
 * Пиксель исходного листа (x, y) [0..w]×[0..h] → пиксель повёрнутой части.
 * Поворот по часовой в осях X→, Y↓ + перенос в положительный квадрант.
 */
export function rotatePoint(x, y, w, h, rot) {
  if (rot === 90) return [h - y, x];
  if (rot === 180) return [w - x, h - y];
  if (rot === 270) return [y, w - x];
  return [x, y];
}

/** Обратное отображение: пиксель повёрнутой части → исходный пиксель листа (u, v). */
export function toOriginal(px, py, w, h, rot) {
  if (rot === 90) return [py, h - px];
  if (rot === 180) return [w - px, h - py];
  if (rot === 270) return [w - py, px];
  return [px, py];
}

/**
 * Аффинное отображение пикселя исходного растра (u, v) в локальные px повёрнутой части:
 *   px' = a*u + c*v + e
 *   py' = b*u + d*v + f
 * (w, h — исходный лист webp). Используется для UV в three.js и CTM в Canvas2D.
 */
export function rasterAffine(w, h, rot) {
  if (rot === 90) return { a: 0, b: 1, c: -1, d: 0, e: h, f: 0 };
  if (rot === 180) return { a: -1, b: 0, c: 0, d: -1, e: w, f: h };
  if (rot === 270) return { a: 0, b: -1, c: 1, d: 0, e: 0, f: w };
  return { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 };
}

/**
 * Матрица для ctx.transform(a,b,c,d,e,f) (после setTransform(dpr,…)), чтобы
 * ctx.drawImage(img, 0, 0, origW, origH) лёг на повёрнутую часть:
 *   ppu — CSS-пикселей на локальный пиксель части (s * SW * k),
 *   (cx, cy) — экранная позиция локального начала (0, 0) повёрнутой части.
 * Матрица переводит пиксель исходного растра (u, v) сразу в CSS-пиксели экрана.
 */
export function rasterScreenMatrix(affine, ppu, cx, cy) {
  return {
    a: ppu * affine.a,
    b: ppu * affine.b,
    c: ppu * affine.c,
    d: ppu * affine.d,
    e: cx + ppu * affine.e,
    f: cy + ppu * affine.f,
  };
}

/**
 * Нормализация netRooms части листа: имя (displayLabel || name || label), центр
 * (исходный лист → clamp → поворот), флаги uncertain/inferred, id и sheet.
 * Не отбрасывает комнаты из-за «буквы» в имени: единственный обязательный
 * геометрический критерий — конечный center/point; uncertain допускает пустое имя
 * (визуально это «?»). inferred при uncertain сбрасывается (uncertain старше).
 */
export function normalizeNetRooms(list, w, h, rot = 0) {
  if (!Array.isArray(list)) return [];
  const [rw, rh] = rotatedSize(w, h, rot);
  const str = (v) => (typeof v === 'string' ? v.trim() : '');
  const out = [];
  for (const raw of list) {
    if (!raw || typeof raw !== 'object') continue;
    const uncertain = raw.uncertain === true;
    const inferred = raw.inferred === true && !uncertain;
    const name = str(raw.displayLabel) || str(raw.name) || str(raw.label);
    if (!name && !uncertain) continue;
    const c = raw.center || raw.point;
    if (!Array.isArray(c) || c.length < 2) continue;
    const x0 = Number(c[0]);
    const y0 = Number(c[1]);
    if (!Number.isFinite(x0) || !Number.isFinite(y0)) continue;
    const p = rotatePoint(clampN(x0, 0, w), clampN(y0, 0, h), w, h, rot);
    const sheetN = raw.sheet != null && raw.sheet !== '' ? Number(raw.sheet) : NaN;
    const item = {
      id: raw.id != null && raw.id !== '' ? String(raw.id) : null,
      name,
      center: [clampN(p[0], 0, rw), clampN(p[1], 0, rh)],
      uncertain,
      inferred,
      sheet: Number.isFinite(sheetN) ? sheetN : null,
    };
    const aliases = Array.isArray(raw.aliases)
      ? raw.aliases.filter((a) => typeof a === 'string' && a.trim()).map((a) => a.trim())
      : [];
    if (aliases.length) item.aliases = aliases;
    out.push(item);
  }
  return out;
}

/**
 * Модель экранной метки по элементу netRooms (после normalizeNetRooms или из res.labels):
 *   uncertain → { text:'?', ariaLabel:'Номер не подтверждён', interactive:false, muted:true }
 *   inferred  → { text:'≈420', interactive:true, inferred:true, muted:true, title:… }
 *   обычная   → { text:'420', interactive:true, inferred:false, muted:false }
 */
export function roomDisplay(r) {
  if (!r || typeof r !== 'object') return null;
  if (r.uncertain === true) {
    return {
      text: '?',
      ariaLabel: UNCERTAIN_LABEL,
      title: UNCERTAIN_LABEL,
      interactive: false,
      uncertain: true,
      inferred: false,
      muted: true,
    };
  }
  const base = String(r.name == null ? '' : r.name).trim();
  if (!base) return null;
  const approx = /^≈/.test(base) ? base : `≈${base}`;
  const inferred = r.inferred === true;
  return {
    text: inferred ? approx : base,
    ariaLabel: inferred ? `Номер ${base} (предположительно): показать на плане` : `Номер ${base}: показать на плане`,
    title: inferred ? `Предположительно ${base}: номер требует подтверждения` : '',
    interactive: true,
    uncertain: false,
    inferred,
    muted: inferred,
  };
}
