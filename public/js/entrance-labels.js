// Общие данные, геометрия и стили выносок входов УЛК (2D SVG и 3D HTML/SVG).
// Модуль без DOM и three.js: используется campus.js, campus3d.js и тестом.

export const ULK_ATLAS_ID = 20;

export const ENTRANCE_COLORS = Object.freeze({
  blue: '#255FF5',
  blueDark: '#1C4EDB',
  white: '#FFFFFF',
  cardStroke: 'rgba(37,95,245,.28)',
  haloStroke: 'rgba(21,32,55,.18)',
});

export const ENTRANCE_LABEL = Object.freeze({
  fontFamily: "'Onest', system-ui, sans-serif",
  fontSize: 12.5,
  fontWeight: 600,
  height: 26,
  paddingX: 10,
  radius: 9,
  frameOffset: 2.5,
  frameRadius: 11.5,
  pointerBase: 4.2,
  pointerLen: 6,
  lineWidth: 1.4,
  dotR: 4.1,
  haloR: 6.7,
  prio: -95,
  gap: 20,
  off: 7,
});

/** Выбран именно корпус УЛК (atlasId 20), а не группа/другой корпус. */
export function isUlkAtlasId(atlasId) {
  return atlasId != null && Number(atlasId) === ULK_ATLAS_ID;
}

/**
 * Безопасно читает опцию getEntrances(): массив {id, text, campusPoint:[x,z]}.
 * Возвращает новые объекты только с валидными полями; без опции/при ошибке — [].
 */
export function readEntrances(getEntrances) {
  if (typeof getEntrances !== 'function') return [];
  let raw;
  try { raw = getEntrances(); } catch (e) { return []; }
  if (!Array.isArray(raw)) return [];
  const seen = new Set();
  const out = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const id = item.id != null ? String(item.id).trim() : '';
    const text = typeof item.text === 'string' ? item.text.trim() : '';
    const p = item.campusPoint;
    if (!id || !text || seen.has(id) || !Array.isArray(p) || p.length < 2) continue;
    const x = Number(p[0]), z = Number(p[1]);
    if (!Number.isFinite(x) || !Number.isFinite(z)) continue;
    seen.add(id);
    out.push({ id, text, campusPoint: [x, z] });
  }
  return out;
}

/** Экранный размер плашки в 2D; в 3D — запасной, если offsetWidth/Height ещё не посчитаны. */
export function entranceLabelSize(text) {
  const s = text == null ? '' : String(text);
  const w = Math.max(64, Math.ceil(s.length * (ENTRANCE_LABEL.fontSize * 0.54) + ENTRANCE_LABEL.paddingX * 2));
  return { w, h: ENTRANCE_LABEL.height };
}

export function entranceLayoutId(id) {
  return `entrance:${id}`;
}

/** Точка входа в мировых координатах 3D: строго у основания (y = GROUND_Y), не на кровле. */
export function entranceGroundPoint(campusPoint, y = 0) {
  return [Number(campusPoint[0]), y, Number(campusPoint[1])];
}

/** Элемент для общего layoutLabels: обязательный, с приоритетом выше подписей корпусов. */
export function makeEntranceLayoutItem(entrance, index, ax, ay) {
  const size = entranceLabelSize(entrance.text);
  return {
    id: entranceLayoutId(entrance.id),
    ax, ay,
    w: size.w, h: size.h,
    prio: ENTRANCE_LABEL.prio + (Number.isFinite(index) ? index : 0),
    must: true,
    gap: ENTRANCE_LABEL.gap,
    off: ENTRANCE_LABEL.off,
  };
}

/**
 * Геометрия короткой выноски: ближайшая точка плашки → короткий синий указатель-треугольник,
 * затем тонкая линия к синему маркеру с белым ободком (линия останавливается у ободка).
 */
export function entranceLeaderGeometry(rect, ax, ay, opts = {}) {
  const pointerLen = opts.pointerLen != null ? opts.pointerLen : ENTRANCE_LABEL.pointerLen;
  const baseHalf = opts.pointerBase != null ? opts.pointerBase : ENTRANCE_LABEL.pointerBase;
  const dotGap = opts.dotGap != null ? opts.dotGap : ENTRANCE_LABEL.haloR + 1;
  const minDist = opts.minDistance != null ? opts.minDistance : 3.5;
  const px = Math.max(rect.x, Math.min(rect.x + rect.w, ax));
  const py = Math.max(rect.y, Math.min(rect.y + rect.h, ay));
  const dx = ax - px, dy = ay - py, dist = Math.hypot(dx, dy);
  const empty = {
    px, py, ux: 0, uy: 0, dist, hasLeader: false, hasLine: false,
    tipX: px, tipY: py, base1X: px, base1Y: py, base2X: px, base2Y: py,
    lineX1: px, lineY1: py, lineX2: ax, lineY2: ay, pointerPoints: '',
  };
  if (!(dist > minDist)) return empty;
  const ux = dx / dist, uy = dy / dist;
  const nx = -uy, ny = ux;
  const plen = Math.min(pointerLen, dist * 0.45);
  const tipX = px + ux * plen, tipY = py + uy * plen;
  const b1x = px + nx * baseHalf, b1y = py + ny * baseHalf;
  const b2x = px - nx * baseHalf, b2y = py - ny * baseHalf;
  const lineX2 = ax - ux * dotGap, lineY2 = ay - uy * dotGap;
  const hasLine = (dist - dotGap) > plen + 0.75;
  const fmt = (v) => Math.round(v * 100) / 100;
  return {
    px, py, ux, uy, dist, hasLeader: true, hasLine,
    tipX, tipY, base1X: b1x, base1Y: b1y, base2X: b2x, base2Y: b2y,
    lineX1: tipX, lineY1: tipY, lineX2, lineY2,
    pointerPoints: `${fmt(tipX)},${fmt(tipY)} ${fmt(b1x)},${fmt(b1y)} ${fmt(b2x)},${fmt(b2y)}`,
  };
}

/**
 * Компактные стили 3D-кнопки входа. Подключаются программно в root 3D-сцены,
 * чтобы не менять общий CSS; базовый класс кнопки и pointer-events уже даёт campus-nav.css.
 */
export const ENTRANCE_C3D_CSS = `
.c3d-labels > .c3d-gate[data-entrance] {
  height: 26px; padding: 0 10px; border-radius: 9px; background: #fff; color: #255ff5;
  font-family: 'Onest', system-ui, sans-serif; font-size: 12.5px; font-weight: 600; line-height: 1; letter-spacing: .005em;
  box-shadow: 0 0 0 1px rgba(37,95,245,.22), 0 4px 12px rgba(21,32,55,.16);
  touch-action: manipulation; -webkit-tap-highlight-color: transparent;
  transition: color .14s cubic-bezier(.2,.8,.2,1), box-shadow .14s cubic-bezier(.2,.8,.2,1), background .14s;
}
.c3d-labels > .c3d-gate[data-entrance]:hover {
  color: #255ff5;
  box-shadow: 0 0 0 1.5px rgba(37,95,245,.72), 0 6px 15px rgba(37,95,245,.24);
}
.c3d-labels > .c3d-gate[data-entrance]:focus-visible {
  color: #255ff5; outline: 2px solid #255ff5; outline-offset: 3px;
  box-shadow: 0 0 0 2px #fff, 0 0 0 4px #255ff5, 0 6px 16px rgba(37,95,245,.28);
}
.c3d-labels > .c3d-gate[data-entrance]:active { transform: translateY(1px); }
@media (max-width: 760px) {
  .c3d-labels > .c3d-gate[data-entrance] { height: 26px; padding: 0 9px; font-size: 12px; }
}
@media (pointer: coarse) {
  .c3d-labels > .c3d-gate[data-entrance] { min-height: 32px; padding-left: 12px; padding-right: 12px; }
}
`;
