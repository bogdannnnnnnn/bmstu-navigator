/**
 * floor3d.js — просмотр одного этажа «Навигатора по Бауманке» (контракт /atlas).
 *
 * Экспорт:
 *   isFloorWebGLSupported(): boolean
 *   createFloorViewer(container, opts = {}): FloorViewer
 *   normalizeLevel(level): { norm, urls, counts, manual } | { error } — чистая нормализация (для тестов)
 *
 * WebGL-рендер на локальном three.js r180 (динамический импорт внутри try/catch),
 * при отсутствии WebGL/модуля — Canvas2D-fallback с тем же API (только 2D сверху).
 * Данные этажа: { id, label, w, h, walls, slabs, imageUrl } (см. docs/ATLAS_INTEGRATION.md).
 *
 * Составной этаж (level.parts[]) и поворот частей:
 *   rp.rotate ∈ {0, 90, 180, 270} — по часовой в осях X→, Y↓ вокруг начала, затем перенос
 *   в положительный квадрант (+h,0 / +w,+h / 0,+w), затем rp.scale и rp.offset. Поворот
 *   применяется одновременно к подложке (UV/CTM), плитам/стенам (slabs/walls), bbox и netRooms.
 *   Для частей, где поле rotate задано (в т.ч. rotate:0), — только растр/плита и метки, без
 *   interior; части без rotate (ручные 3D-планы и прежние склейки) не меняются.
 *   netRooms[].uncertain → неинтерактивная серая «?» («Номер не подтверждён», без маршрута);
 *   inferred → приглушённый цвет и «≈» перед номером. Математика — floor-transform.js,
 *   назначение полей — .studio/qa/navigator/p2/floor/README.md.
 */

import {
  parseRotate,
  rotatedSize,
  rotatePoint,
  toOriginal,
  rasterAffine,
  rasterScreenMatrix,
  normalizeNetRooms,
  roomDisplay,
} from './floor-transform.js';
import {
  isSchemeSheet, scheme120FootprintCommon, SCHEME120_TOP_X, SCHEME120_TOP_Y,
} from './atlas-api.js';

const THREE_URL = '../assets/vendor/three/three.module.min.js';

const DEG = Math.PI / 180;
const FOV = 34; // вертикальный угол перспективной камеры, градусы
const DEFAULTS = { az: -20, tilt: 52, zoom: 1 };
const TILT_MIN = 22;
const TILT_MAX = 80;
const ZOOM_MIN = 0.55;
const ZOOM_MAX = 6;
const ZOOM_MAX_INTERIOR = 24; // ручной разбор: zoom до 20+
const MANUAL_VIEW = { az: -11, tilt: 61 }; // свободный вид разреза 58–64°, az -11
const ANIM_MS = 320;
const FIT_MARGIN = 0.085; // поле с каждой стороны (доля половины кадра)
const SLAB_DEPTH = 1.4; // мировые единицы (длинная сторона плана = 100)
const WALL_HEIGHT = 4.0;
const OVERLAY_LIFT = 0.045;
const PAD = 72; // половина ортокамеры тени
// ручной премиум-макет (метры; unit из /interiors/ID.json)
const M_SLAB = 0.35;   // тонкое основание, торец индиго-серый
const M_WALL = 1.3;    // невысокие стены 1.15–1.45 м
const M_SILL = 0.16;   // подоконник
const M_WINDOW = 0.82; // окно ниже стен
const M_DOOR = 0.3;    // толщина порога
const M_STAIR = 1.05;  // высота лестничного марша
const TABLET_SLAB = 0.9; // тонкий планшет авто-листа (нормированные единицы)

const CSS_BG = 'radial-gradient(120% 100% at 50% 38%, #F3F7FB 0%, #E9EFF6 52%, #DCE5F0 100%)';

/* ───────────────────────────── утилиты ───────────────────────────── */

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);

/**
 * Видимость оверлейной метки листа 120 (сам лист и южная часть 9103).
 * В 2D учебные номера уже нанесены на чёрно-белый чертёж, поэтому на обзоре оверлей
 * не дублирует их вовсе. Вблизи (зум ≥ 2 и комната на экране ≥ 30 px) появляются
 * доступные нажимаемые кнопки; выбранный номер виден и подсвечен при любом масштабе.
 * В 3D (объёмный макет) действует прежнее общее правило размера и коллизий.
 */
export const SCHEME120_NEAR_ZOOM = 2;
export const SCHEME120_NEAR_PX = 30;
export function scheme120LabelVisible(zoom, sizePx, mode, active) {
  if (active) return true;
  if (mode !== '2d') return true;
  return Number.isFinite(zoom) && zoom >= SCHEME120_NEAR_ZOOM
    && Number.isFinite(sizePx) && sizePx >= SCHEME120_NEAR_PX;
}

/**
 * 2D листа 120: оверлей привязан к напечатанной подписи из plans/120.svg
 * (#academic-labels [data-label] → data-x/data-y/data-size), а не к центроиду полигона.
 * Если напечатанный номер на экране читаем (высота ≥ 12 CSS px) — над ним прозрачная
 * кнопка-область с доступным текстом (без второго видимого номера), лёгкий синий
 * контур/тинт на hover, фокусе и выбранном. Если мельче — одиночная компактная
 * полностью непрозрачная метка ровно на нём. 3D и прочие листы не затрагиваются.
 */
export const SCHEME120_READABLE_PX = 12;
export function scheme120LabelMode(printHeightPx) {
  return Number.isFinite(printHeightPx) && printHeightPx >= SCHEME120_READABLE_PX ? 'hotspot' : 'small';
}

const decodeXmlAttr = (s) => String(s || '')
  .replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>')
  .replace(/&amp;/g, '&');

/**
 * Разбор реального 120.svg: координаты и кегль напечатанных учебных номеров из группы
 * #academic-labels ([data-label] с data-x/data-y/data-size). Чистая функция без DOM.
 * Возвращает Map: нормализованное имя → { label, x, y, size } в пикселях листа.
 */
export function parseAcademicLabels(svgText) {
  const out = new Map();
  const text = String(svgText || '');
  const idAt = text.indexOf('id="academic-labels"');
  if (idAt < 0) return out;
  const open = text.lastIndexOf('<', idAt);
  if (open < 0) return out;
  const rest = text.slice(open);
  // Группа заканчивается перед следующей группой верхнего уровня (<g id="...">) или концом текста.
  const nextRel = rest.slice(1).search(/<g\s+id="/);
  const seg = nextRel >= 0 ? rest.slice(0, nextRel + 1) : rest;
  const tagRe = /<g\b([^>]*)>/g;
  let m;
  while ((m = tagRe.exec(seg))) {
    const attrs = m[1];
    if (!/\bdata-label\s*=/.test(attrs)) continue;
    const attr = (name) => {
      const r = new RegExp('\\b' + name + '\\s*=\\s*"([^"]*)"').exec(attrs);
      return r ? r[1] : null;
    };
    const label = decodeXmlAttr(attr('data-label')).trim();
    const x = Number(attr('data-x'));
    const y = Number(attr('data-y'));
    const size = Number(attr('data-size'));
    if (!label || !Number.isFinite(x) || !Number.isFinite(y) || !(size > 0)) continue;
    out.set(String(label).trim().toLowerCase().replace(/\s+/g, ' '), { label, x, y, size });
  }
  return out;
}

/** Ширина напечатанного номера в долях data-size (калибровано по реальному 120.svg). */
export function academicLabelWidthFactor(label) {
  let sum = 0;
  for (const ch of String(label || '')) {
    if (ch === '.' || ch === ' ') sum += 0.30;
    else if (ch === 'Ж' || ch === 'ж') sum += 0.45;
    else sum += 0.60;
  }
  return sum > 0 ? sum : 1;
}
/** строгий разбор числа: null/undefined/пустая строка/мусор → NaN (игнорируются) */
const toNum = (v) => {
  if (typeof v === 'number') return Number.isFinite(v) ? v : NaN;
  if (typeof v === 'string' && v.trim() !== '') {
    const n = Number(v);
    return Number.isFinite(n) ? n : NaN;
  }
  return NaN;
};
const normDeg = (d) => {
  let x = d % 360;
  if (x > 180) x -= 360;
  if (x <= -180) x += 360;
  return x;
};
const shortestDelta = (from, to) => normDeg(normDeg(to) - normDeg(from));
const cross = (a, b) => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];

/** cubic-bezier(.2,.8,.2,1) */
function easeCubic(x) {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  const bx = (t) => 3 * (1 - t) * (1 - t) * t * 0.2 + 3 * (1 - t) * t * t * 0.2 + t * t * t;
  const by = (t) => 3 * (1 - t) * (1 - t) * t * 0.8 + 3 * (1 - t) * t * t * 1.0 + t * t * t;
  let lo = 0;
  let hi = 1;
  for (let i = 0; i < 22; i++) {
    const mid = (lo + hi) / 2;
    if (bx(mid) < x) lo = mid;
    else hi = mid;
  }
  return by((lo + hi) / 2);
}

/* ─────────────────────── проверка WebGL ─────────────────────── */

export function isFloorWebGLSupported() {
  if (typeof window === 'undefined' || typeof document === 'undefined') return false;
  const hasCtor =
    typeof window.WebGLRenderingContext !== 'undefined' ||
    typeof window.WebGL2RenderingContext !== 'undefined';
  if (!hasCtor) return false;
  try {
    const c = document.createElement('canvas');
    const gl = c.getContext('webgl2') || c.getContext('webgl') || c.getContext('experimental-webgl');
    if (!gl) return false;
    try {
      const ext = gl.getExtension('WEBGL_lose_context');
      if (ext) ext.loseContext();
    } catch (e) {
      /* ignore */
    }
    return true;
  } catch (e) {
    return false;
  }
}

/* ─────────────────────── геометрия и камера (чистая математика) ─────────────────────── */

function cleanPolys(list, w, h) {
  if (!Array.isArray(list)) return [];
  const out = [];
  for (const poly of list) {
    if (!Array.isArray(poly) || poly.length < 3) continue;
    const pts = [];
    for (const p of poly) {
      if (!Array.isArray(p) || p.length < 2) continue;
      const x = Number(p[0]);
      const y = Number(p[1]);
      if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
      pts.push([clamp(x, 0, w), clamp(y, 0, h)]);
    }
    if (pts.length > 2 && pts[0][0] === pts[pts.length - 1][0] && pts[0][1] === pts[pts.length - 1][1]) pts.pop();
    const dedup = [];
    for (const p of pts) {
      const q = dedup[dedup.length - 1];
      if (!q || q[0] !== p[0] || q[1] !== p[1]) dedup.push(p);
    }
    if (dedup.length < 3) continue;
    // единая ориентация (по часовой в координатах плана), чтобы nonzero-объединение
    // перекрывающихся полигонов работало и в Canvas2D, и в 3D
    let area = 0;
    for (let i = 0; i < dedup.length; i++) {
      const a = dedup[i];
      const b = dedup[(i + 1) % dedup.length];
      area += a[0] * b[1] - b[0] * a[1];
    }
    if (area < 0) dedup.reverse();
    out.push(dedup);
  }
  return out;
}

function computeBBox(norm) {
  let x0 = Infinity;
  let x1 = -Infinity;
  let z0 = Infinity;
  let z1 = -Infinity;
  if (norm.meters) {
    const U = norm.U || 1;
    for (const part of norm.parts) {
      const polys = part.interior ? part.interior.slabs : part.slabs;
      for (const poly of polys) {
        for (const [px, py] of poly) {
          const X = ((part.ox + px * part.s) - norm.W / 2) / U;
          const Z = ((part.oy + py * part.s) - norm.H / 2) / U;
          if (X < x0) x0 = X;
          if (X > x1) x1 = X;
          if (Z < z0) z0 = Z;
          if (Z > z1) z1 = Z;
        }
      }
    }
    if (!Number.isFinite(x0)) return { x0: -50, x1: 50, z0: -50, z1: 50, y1: M_WALL };
    return { x0, x1, z0, z1, y1: M_WALL };
  }
  // Одиночный лист (скан не обрезан): границы камеры и основания — по целому прямоугольнику листа
  if (norm.parts.length === 1 && !norm.parts[0].interior) {
    const p = norm.parts[0];
    const x0 = (p.ox - norm.W / 2) * norm.SW;
    const x1 = ((p.ox + p.w * p.s) - norm.W / 2) * norm.SW;
    const z0 = (p.oy - norm.H / 2) * norm.SW;
    const z1 = ((p.oy + p.h * p.s) - norm.H / 2) * norm.SW;
    return { x0, x1, z0, z1, y1: TABLET_SLAB };
  }
  let hasWalls = false;
  for (const part of norm.parts) {
    if (part.walls.length) hasWalls = true;
    const grow = (polys) => {
      for (const poly of polys) {
        for (const [px, py] of poly) {
          const lx = part.ox + px * part.s;
          const ly = part.oy + py * part.s;
          const X = (lx - norm.W / 2) * norm.SW;
          const Z = (ly - norm.H / 2) * norm.SW;
          if (X < x0) x0 = X;
          if (X > x1) x1 = X;
          if (Z < z0) z0 = Z;
          if (Z > z1) z1 = Z;
        }
      }
    };
    grow(part.slabs);
    grow(part.walls);
  }
  if (!Number.isFinite(x0)) return { x0: -50, x1: 50, z0: -50, z1: 50, y1: SLAB_DEPTH };
  return { x0, x1, z0, z1, y1: TABLET_SLAB };
}

const normLabelName = (v) => String(v == null ? '' : v).trim().toLowerCase().replace(/\s+/g, ' ');

/**
 * Экранные метки уровня: ТОЛЬКО узлы сети данного листа (netRooms) с идентичностью id + sheet
 * (отбор делает app.js). Каждая метка сопоставляется с комнатой ручного макета по
 * стабильному nodeId, затем по точному имени (у листа 120 id сети отличается от
 * технического u:120:N, а имя комнаты точно совпадает с номером на карте), затем по
 * алиасам сети. Геометрия комнаты важнее center сети; суффиксы (ю/л) сохраняются как
 * есть. Для повёрнутых частей (без interior) метка ставится по повёрнутому center;
 * uncertain → «?» без маршрута, inferred → «≈имя». В метке сохраняются id сети,
 * найденный nodeId полигона и способ сопоставления (match).
 */
export function collectLabels(norm) {
  const meters = !!norm.meters;
  const U = norm.U || 1;
  const wf = meters ? 1 / U : norm.SW;
  const world = (part, px, py) => [((part.ox + px * part.s) - norm.W / 2) * wf, ((part.oy + py * part.s) - norm.H / 2) * wf];
  // Единый контроль меток сборки (9104: ручные 78/103/121 + клуб 69): в метрах габарит сборки
  // ~227 м, поэтому реальные размеры комнат (2–4 м) давали бы <13 px и прореживались. Для
  // составного метрического этажа берём ту же относительную величину 3.4% длинной стороны,
  // что и у растровых сборок (100-единичный мир), — метки всех частей сортируются/ставятся едино.
  const compositeMeters = meters && norm.parts.length > 1;
  const uniformSize = compositeMeters ? (Math.max(norm.W, norm.H) / U) * 0.034 : null;
  const labels = [];
  for (let pi = 0; pi < norm.parts.length; pi++) {
    const part = norm.parts[pi];
    if (!Array.isArray(part.netRooms) || !part.netRooms.length) continue;
    const interRooms = part.interior ? part.interior.rooms : [];
    const usedRooms = new Set();
    const matched = new Map(); // ri -> { k, match }
    const partIs120 = !!(part.interior && isSchemeSheet(part.interior.id));
    // Проход 1: стабильный nodeId (ручные листы, где id сети совпадает с полигоном), затем
    // точное имя комнаты (лист 120: сеть l:22:/p:120:/poi:120: ↔ полигон u:120:N).
    for (let ri = 0; ri < part.netRooms.length; ri++) {
      const r = part.netRooms[ri];
      if (!r) continue;
      const nameL = normLabelName(r.name);
      let hit = -1;
      if (r.id) {
        for (let k = 0; k < interRooms.length; k++) {
          if (usedRooms.has(k)) continue;
          if (interRooms[k].nodeId && String(interRooms[k].nodeId) === String(r.id)) { hit = k; break; }
        }
        if (hit >= 0) { usedRooms.add(hit); matched.set(ri, { k: hit, match: 'nodeId' }); continue; }
      }
      if (nameL && !r.uncertain) {
        for (let k = 0; k < interRooms.length; k++) {
          if (usedRooms.has(k)) continue;
          if (normLabelName(interRooms[k].name) === nameL) { hit = k; break; }
        }
        if (hit >= 0) { usedRooms.add(hit); matched.set(ri, { k: hit, match: 'name' }); }
      }
    }
    // Проход 2: алиасы сети (например «330аю» → комната «330юа») — только для ещё не
    // сопоставленных именованных меток и только на свободную комнату.
    for (let ri = 0; ri < part.netRooms.length; ri++) {
      const r = part.netRooms[ri];
      if (!r || r.uncertain || matched.has(ri) || !Array.isArray(r.aliases) || !r.aliases.length) continue;
      for (const alias of r.aliases) {
        const an = normLabelName(alias);
        if (!an) continue;
        let hit = -1;
        for (let k = 0; k < interRooms.length; k++) {
          if (usedRooms.has(k)) continue;
          if (normLabelName(interRooms[k].name) === an) { hit = k; break; }
        }
        if (hit >= 0) { usedRooms.add(hit); matched.set(ri, { k: hit, match: 'alias' }); break; }
      }
    }
    for (let ri = 0; ri < part.netRooms.length; ri++) {
      const r = part.netRooms[ri];
      if (!r) continue;
      const m = matched.get(ri) || null;
      const arch = m ? interRooms[m.k] : null;
      let wx, wz, size;
      if (arch) {
        [wx, wz] = world(part, arch.center[0], arch.center[1]);
        let rx0 = Infinity, rx1 = -Infinity, rz0 = Infinity, rz1 = -Infinity;
        for (const [px, py] of arch.polygon) { const [X, Z] = world(part, px, py); if (X < rx0) rx0 = X; if (X > rx1) rx1 = X; if (Z < rz0) rz0 = Z; if (Z > rz1) rz1 = Z; }
        size = Math.max(1.2, Math.min(rx1 - rx0, rz1 - rz0));
      } else {
        [wx, wz] = world(part, r.center[0], r.center[1]);
        size = meters ? 2.8 : 3.4;
      }
      // В составной метрической сборке (9103/9104) единый размер применяется к подтверждённым
      // подписям (в сборке 120 с 43 именованными комнатами — ко всем им).
      if (uniformSize != null && !r.uncertain) size = uniformSize;
      const y = part.interior ? M_SLAB + 0.02 : (meters ? 0.02 : TABLET_SLAB + 0.03);
      labels.push({
        key: r.id ? `n:${r.id}` : `n:${pi}:${ri}:${r.name || '?'}`,
        id: r.id || null,
        name: r.name,
        sheet: r.sheet != null ? r.sheet : null,
        uncertain: !!r.uncertain,
        inferred: !!r.inferred,
        scheme120: partIs120,
        nodeId: arch && arch.nodeId ? String(arch.nodeId) : null,
        match: m ? m.match : null,
        x: wx, z: wz, y, size,
      });
    }
  }
  return labels;
}

/** Привязка меток 120 к напечатанным подписям из 120.svg (мировые координаты и размеры). */
function applyScheme120Academic(labels, norm, acadMap) {
  if (!Array.isArray(labels) || !acadMap || !acadMap.size || !norm || !Array.isArray(norm.parts)) return 0;
  const pi = norm.parts.findIndex((p) => p.interior && isSchemeSheet(p.interior.id) && p.rot === 0);
  if (pi < 0) return 0;
  const part = norm.parts[pi];
  const wf = 1 / (norm.U || 1);
  const unitWorld = part.s * wf;
  let n = 0;
  for (const lab of labels) {
    if (!lab || !lab.scheme120) continue;
    const a = acadMap.get(normLabelName(lab.name));
    if (!a) continue;
    lab.academic = {
      x: ((part.ox + a.x * part.s) - norm.W / 2) * wf,
      z: ((part.oy + a.y * part.s) - norm.H / 2) * wf,
      size: a.size * unitWorld,
      w: a.size * academicLabelWidthFactor(lab.name) * unitWorld,
    };
    n++;
  }
  return n;
}

/** Текст 120.svg для привязки оверлея 2D к реальным data-* напечатанных подписей. */
async function fetchScheme120Academic(norm, urls, signal) {
  if (typeof fetch !== 'function' || !norm || !Array.isArray(norm.parts)) return null;
  const pi = norm.parts.findIndex((p) => p.interior && isSchemeSheet(p.interior.id) && p.rot === 0);
  if (pi < 0) return null;
  const url = urls && urls[pi];
  if (!url || !/\.svg(?:[?#]|$)/i.test(String(url))) return null;
  try {
    const res = await fetch(url, { signal });
    if (!res || !res.ok) return null;
    return parseAcademicLabels(await res.text());
  } catch (e) {
    return null;
  }
}

/** Разбор опционального clip части: {x0?,x1?,y0?,y1?} в общих координатах уровня. */
function parseClip(v) {
  if (v == null) return null;
  if (typeof v !== 'object' || Array.isArray(v)) return { error: true };
  const out = { x0: -Infinity, y0: -Infinity, x1: Infinity, y1: Infinity };
  let any = false;
  for (const k of ['x0', 'x1', 'y0', 'y1']) {
    if (v[k] == null) continue;
    const n = toNum(v[k]);
    if (!Number.isFinite(n)) return { error: true };
    out[k] = n;
    any = true;
  }
  if (!any) return null;
  if (out.x0 > out.x1 || out.y0 > out.y1) return { error: true };
  return out;
}

/** Отсечение простого полигона прямоугольником (Сазерленд–Ходжман); null — если пусто. */
function clipPolyRect(poly, c) {
  let pts = poly;
  const cut = (inPts, inside, inter) => {
    const out = [];
    const n = inPts.length;
    for (let i = 0; i < n; i++) {
      const a = inPts[i];
      const b = inPts[(i + 1) % n];
      const ia = inside(a);
      const ib = inside(b);
      if (ia) out.push(a);
      if (ia !== ib) out.push(inter(a, b));
    }
    return out;
  };
  if (Number.isFinite(c.x0)) {
    pts = cut(pts, (p) => p[0] >= c.x0, (a, b) => {
      const t = (c.x0 - a[0]) / (b[0] - a[0]);
      return [c.x0, a[1] + (b[1] - a[1]) * t];
    });
    if (pts.length < 3) return null;
  }
  if (Number.isFinite(c.x1)) {
    pts = cut(pts, (p) => p[0] <= c.x1, (a, b) => {
      const t = (c.x1 - a[0]) / (b[0] - a[0]);
      return [c.x1, a[1] + (b[1] - a[1]) * t];
    });
    if (pts.length < 3) return null;
  }
  if (Number.isFinite(c.y0)) {
    pts = cut(pts, (p) => p[1] >= c.y0, (a, b) => {
      const t = (c.y0 - a[1]) / (b[1] - a[1]);
      return [a[0] + (b[0] - a[0]) * t, c.y0];
    });
    if (pts.length < 3) return null;
  }
  if (Number.isFinite(c.y1)) {
    pts = cut(pts, (p) => p[1] <= c.y1, (a, b) => {
      const t = (c.y1 - a[1]) / (b[1] - a[1]);
      return [a[0] + (b[0] - a[0]) * t, c.y1];
    });
    if (pts.length < 3) return null;
  }
  const ded = [];
  const same = (p, q) => Math.abs(p[0] - q[0]) <= 1e-9 && Math.abs(p[1] - q[1]) <= 1e-9;
  for (const p of pts) {
    const q = ded[ded.length - 1];
    if (!q || !same(q, p)) ded.push(p);
  }
  while (ded.length > 1 && same(ded[0], ded[ded.length - 1])) ded.pop();
  if (ded.length < 3) return null;
  let area = 0;
  for (let i = 0; i < ded.length; i++) {
    const a = ded[i];
    const b = ded[(i + 1) % ded.length];
    area += a[0] * b[1] - b[0] * a[1];
  }
  if (Math.abs(area) < 1e-6) return null;
  if (area < 0) ded.reverse();
  return ded;
}

/** Обрезка slabs/walls части по clip в общих координатах (с возвратом в локальные px части). */
function applyPartClip(part, clip) {
  const toLocal = (p) => [(p[0] - part.ox) / part.s, (p[1] - part.oy) / part.s];
  const clipPolys = (polys) => {
    const res = [];
    for (const poly of polys) {
      const common = poly.map((p) => [part.ox + p[0] * part.s, part.oy + p[1] * part.s]);
      const clipped = clipPolyRect(common, clip);
      if (clipped) res.push(clipped.map(toLocal));
    }
    return res;
  };
  part.slabs = clipPolys(part.slabs);
  part.walls = clipPolys(part.walls);
  if (part.interior) {
    const inter = part.interior;
    const lc = {
      x0: Number.isFinite(clip.x0) ? (clip.x0 - part.ox) / part.s : -Infinity,
      x1: Number.isFinite(clip.x1) ? (clip.x1 - part.ox) / part.s : Infinity,
      y0: Number.isFinite(clip.y0) ? (clip.y0 - part.oy) / part.s : -Infinity,
      y1: Number.isFinite(clip.y1) ? (clip.y1 - part.oy) / part.s : Infinity,
    };
    // Лист 120 в сборке 9103: ниже y=950 — прежний шов X=3954; выше y=950 край не режем
    // (полоса выступа до X=3995; высотка 77 начинается только с y≈1091). Полигон целиком
    // поверх линии сохраняет вершины, пересекающий линию делится на две точные части без
    // излома/растяжения; у сплошной плиты верхние вершины сохраняются.
    const schemeL = isSchemeSheet(inter.id) && Number.isFinite(lc.x1);
    const seamX = lc.x1;
    const topX = Math.max(seamX, SCHEME120_TOP_X);
    const topY = SCHEME120_TOP_Y;
    const clipPolyScheme = (poly) => {
      let maxX = -Infinity, minY = Infinity, maxY = -Infinity;
      for (const [x, y] of poly) { if (x > maxX) maxX = x; if (y < minY) minY = y; if (y > maxY) maxY = y; }
      if (maxX <= seamX + 1e-9) return [poly]; // весь полигон в пределах шва — не трогаем
      if (maxY <= topY + 1e-9) {
        if (maxX <= topX + 1e-9) return [poly]; // целиком поверх y=950: край X>3954 сохраняется
        const cTop = clipPolyRect(poly, { x0: lc.x0, x1: topX, y0: lc.y0, y1: topY });
        return cTop ? [cTop] : [];
      }
      if (minY >= topY - 1e-9) {
        const cBot = clipPolyRect(poly, { x0: lc.x0, x1: seamX, y0: topY, y1: lc.y1 });
        return cBot ? [cBot] : [];
      }
      const out = [];
      const cTop = clipPolyRect(poly, { x0: lc.x0, x1: topX, y0: lc.y0, y1: topY });
      if (cTop) out.push(cTop);
      const cBot = clipPolyRect(poly, { x0: lc.x0, x1: seamX, y0: topY, y1: lc.y1 });
      if (cBot) out.push(cBot);
      return out;
    };
    const polyArea = (poly) => {
      let s = 0;
      for (let i = 0; i < poly.length; i++) { const a = poly[i], b = poly[(i + 1) % poly.length]; s += a[0] * b[1] - b[0] * a[1]; }
      return Math.abs(s) / 2;
    };
    const clipP = (polys) => {
      const out = [];
      if (schemeL) {
        for (const poly of polys) out.push(...clipPolyScheme(poly));
        return out;
      }
      for (const poly of polys) { const c = clipPolyRect(poly, lc); if (c) out.push(c); }
      return out;
    };
    inter.slabs = clipP(inter.slabs);
    inter.walls = clipP(inter.walls);
    const rooms = [];
    for (const r of inter.rooms) {
      let c;
      if (schemeL) {
        const pieces = clipPolyScheme(r.polygon);
        if (!pieces.length) continue;
        c = pieces.length === 1 ? pieces[0] : pieces.reduce((best, cur) => (polyArea(cur) > polyArea(best) ? cur : best), pieces[0]);
      } else {
        c = clipPolyRect(r.polygon, lc);
        if (!c) continue;
      }
      let cx = r.center[0], cy = r.center[1];
      if (!schemeL && !(cx >= lc.x0 && cx <= lc.x1 && cy >= lc.y0 && cy <= lc.y1)) {
        let sx = 0, sy = 0; c.forEach((q) => { sx += q[0]; sy += q[1]; }); cx = sx / c.length; cy = sy / c.length;
      }
      const room = { name: r.name, center: [cx, cy], polygon: c };
      if (r.nodeId) room.nodeId = r.nodeId;
      rooms.push(room);
    }
    inter.rooms = rooms;
    inter.stairs = inter.stairs.map((st) => {
      if (schemeL) {
        const pieces = clipPolyScheme(st.polygon);
        const c = pieces.length === 1 ? pieces[0] : null;
        return c && c.length === 4 ? { ...st, polygon: c } : null;
      }
      const c = clipPolyRect(st.polygon, lc);
      return c && c.length === 4 ? { ...st, polygon: c } : null;
    }).filter(Boolean);
    const clipSegIn = (sg, bx) => {
      const [x1, y1, x2, y2] = sg;
      let t0 = 0, t1 = 1;
      const dx = x2 - x1, dy = y2 - y1;
      const p = [-dx, dx, -dy, dy], q = [x1 - bx.x0, bx.x1 - x1, y1 - bx.y0, bx.y1 - y1];
      for (let k = 0; k < 4; k++) {
        if (p[k] === 0) { if (q[k] < 0) return null; continue; }
        const r = q[k] / p[k];
        if (p[k] < 0) { if (r > t1) return null; if (r > t0) t0 = r; }
        else { if (r < t0) return null; if (r < t1) t1 = r; }
      }
      return [x1 + dx * t0, y1 + dy * t0, x1 + dx * t1, y1 + dy * t1];
    };
    if (schemeL) {
      const clipSegL = (sg) => {
        if (Math.max(sg[0], sg[2]) <= seamX + 1e-9) return [sg];
        const out = [];
        const top = clipSegIn(sg, { x0: lc.x0, x1: topX, y0: lc.y0, y1: topY });
        if (top) out.push(top);
        const bot = clipSegIn(sg, { x0: lc.x0, x1: seamX, y0: topY, y1: lc.y1 });
        if (bot) out.push(bot);
        return out;
      };
      inter.doors = inter.doors.flatMap(clipSegL);
      inter.windows = inter.windows.flatMap(clipSegL);
    } else {
      inter.doors = inter.doors.map((sg) => clipSegIn(sg, lc)).filter(Boolean);
      inter.windows = inter.windows.map((sg) => clipSegIn(sg, lc)).filter(Boolean);
    }
  }
  if (Array.isArray(part.netRooms) && part.netRooms.length) {
    const lc = {
      x0: Number.isFinite(clip.x0) ? (clip.x0 - part.ox) / part.s : -Infinity,
      x1: Number.isFinite(clip.x1) ? (clip.x1 - part.ox) / part.s : Infinity,
      y0: Number.isFinite(clip.y0) ? (clip.y0 - part.oy) / part.s : -Infinity,
      y1: Number.isFinite(clip.y1) ? (clip.y1 - part.oy) / part.s : Infinity,
    };
    part.netRooms = part.netRooms.filter((r) => r.center[0] >= lc.x0 && r.center[0] <= lc.x1 && r.center[1] >= lc.y0 && r.center[1] <= lc.y1);
  }
}

/** Проверка/нормализация ручного разбора листа (см. docs/CONTRACT.md, /interiors/ID.json). */
export function sheetMaskPolicy(partsCount, hasInterior) {
  // одиночные листы — скан целиком без маски slab; составные — маска только для перекрытий; ручные 3D — без скана
  return { maskScan: partsCount > 1, fullRect: partsCount === 1, manual3d: hasInterior };
}

export function validateInteriorData(raw) {
  const err = (message) => ({ error: { code: 'BAD_INTERIOR', message } });
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return err('Данные ручного разбора не объект');
  const w = Number(raw.w), h = Number(raw.h), unit = Number(raw.unit);
  if (!(w > 0) || !(h > 0) || !(unit > 0) || !Number.isFinite(w) || !Number.isFinite(h) || !Number.isFinite(unit)) {
    return err('Неверные размеры или unit ручного разбора');
  }
  const okPoly = (p) => Array.isArray(p) && p.length >= 3 && p.every((q) => Array.isArray(q) && q.length >= 2 && Number.isFinite(Number(q[0])) && Number.isFinite(Number(q[1])));
  const clampPoly = (p) => p.map((q) => [clamp(Number(q[0]), 0, w), clamp(Number(q[1]), 0, h)]);
  const slabs = (Array.isArray(raw.slabs) ? raw.slabs : []).filter(okPoly).map(clampPoly);
  if (!slabs.length) return err('В ручном разборе нет плит');
  const walls = (Array.isArray(raw.walls) ? raw.walls : []).filter(okPoly).map(clampPoly);
  const rooms = [];
  (Array.isArray(raw.rooms) ? raw.rooms : []).forEach((r) => {
    if (!r || !okPoly(r.polygon)) return;
    const polygon = clampPoly(r.polygon);
    let cx = r.center && Number(r.center[0]), cy = r.center && Number(r.center[1]);
    if (!Number.isFinite(cx) || !Number.isFinite(cy)) {
      let sx = 0, sy = 0; polygon.forEach((q) => { sx += q[0]; sy += q[1]; }); cx = sx / polygon.length; cy = sy / polygon.length;
    }
    const room = { name: String(r.name == null ? '' : r.name).trim(), center: [clamp(cx, 0, w), clamp(cy, 0, h)], polygon };
    if (r.nodeId != null && String(r.nodeId).trim()) room.nodeId = String(r.nodeId).trim();
    rooms.push(room);
  });
  const okSeg = (sg) => Array.isArray(sg) && sg.length >= 4 && [0, 1, 2, 3].every((k) => Number.isFinite(Number(sg[k])));
  const doors = (Array.isArray(raw.doors) ? raw.doors : []).filter(okSeg).map((sg) => [Number(sg[0]), Number(sg[1]), Number(sg[2]), Number(sg[3])]);
  const windows = (Array.isArray(raw.windows) ? raw.windows : []).filter(okSeg).map((sg) => [Number(sg[0]), Number(sg[1]), Number(sg[2]), Number(sg[3])]);
  const stairs = [];
  (Array.isArray(raw.stairs) ? raw.stairs : []).forEach((st) => {
    if (!st || !okPoly(st.polygon) || st.polygon.length !== 4) return;
    const steps = Math.round(Number(st.steps));
    if (!(steps >= 1)) return;
    stairs.push({ polygon: clampPoly(st.polygon), steps: Math.min(80, steps) });
  });
  const id = raw.id != null && Number.isFinite(Number(raw.id)) ? Number(raw.id) : null;
  return { interior: { id, w, h, unit, slabs, walls, rooms, doors, windows, stairs } };
}

/** Вычитание набора прямоугольников (holes) из прямоугольника r: возвращает непересекающиеся куски. */
function subtractRects(r, holes) {
  let rects = [{ x0: r.x0, y0: r.y0, x1: r.x1, y1: r.y1 }];
  const eps = 1e-6;
  for (const h of holes) {
    const next = [];
    for (const cur of rects) {
      const ox = Math.min(cur.x1, h.x1) - Math.max(cur.x0, h.x0);
      const oy = Math.min(cur.y1, h.y1) - Math.max(cur.y0, h.y0);
      if (ox <= eps || oy <= eps) { next.push(cur); continue; }
      if (h.y0 > cur.y0 + eps) next.push({ x0: cur.x0, x1: cur.x1, y0: cur.y0, y1: Math.min(cur.y1, h.y0) });
      if (h.y1 < cur.y1 - eps) next.push({ x0: cur.x0, x1: cur.x1, y0: Math.max(cur.y0, h.y1), y1: cur.y1 });
      const my0 = Math.max(cur.y0, h.y0), my1 = Math.min(cur.y1, h.y1);
      if (my1 > my0 + eps) {
        if (h.x0 > cur.x0 + eps) next.push({ x0: cur.x0, x1: Math.min(cur.x1, h.x0), y0: my0, y1: my1 });
        if (h.x1 < cur.x1 - eps) next.push({ x0: Math.max(cur.x0, h.x1), x1: cur.x1, y0: my0, y1: my1 });
      }
    }
    rects = next.filter((v) => v.x1 - v.x0 > eps && v.y1 - v.y0 > eps);
  }
  return rects;
}

/**
 * Приводит вход уровня к единому виду: { W, H, SW, parts:[{w,h,ox,oy,s,slabs,walls}] }.
 * Поддерживает одиночный лист {w,h,walls,slabs,imageUrl} и мульти-формат {w,h,parts:[...]}.
 * У части мульти-формата опционально: offset, scale и clip {x0?,x1?,y0?,y1?} в общих координатах.
 */
export function normalizeLevel(level) {
  if (!level || typeof level !== 'object') {
    return { error: { code: 'INVALID_LEVEL', message: 'Некорректные данные этажа' } };
  }
  const isMulti = Array.isArray(level.parts);
  const rawParts = isMulti ? level.parts : [level];
  if (!rawParts.length) return { error: { code: 'EMPTY_LEVEL', message: 'В уровне нет плит и стен' } };
  const parts = [];
  const urls = [];
  let totalSlabs = 0;
  let totalWalls = 0;
  let emptySlabParts = 0;
  let derivedW = 0;
  let derivedH = 0;
  for (const rp of rawParts) {
    if (!rp || typeof rp !== 'object') {
      return { error: { code: 'INVALID_LEVEL', message: isMulti ? 'Некорректные данные части этажа' : 'Некорректные данные этажа' } };
    }
    const pw = Number(rp.w);
    const ph = Number(rp.h);
    if (!(pw > 0) || !(ph > 0) || !Number.isFinite(pw) || !Number.isFinite(ph)) {
      return {
        error: {
          code: 'INVALID_LEVEL',
          message: isMulti ? 'Некорректные размеры части этажа' : 'Некорректные размеры этажа',
        },
      };
    }
    let ox = 0;
    let oy = 0;
    let sc = 1;
    let rot = 0;
    if (isMulti) {
      if (rp.offset != null) {
        if (!Array.isArray(rp.offset) || rp.offset.length < 2) {
          return { error: { code: 'INVALID_LEVEL', message: 'Некорректное смещение части этажа' } };
        }
        ox = Number(rp.offset[0]);
        oy = Number(rp.offset[1]);
        if (!Number.isFinite(ox) || !Number.isFinite(oy)) {
          return { error: { code: 'INVALID_LEVEL', message: 'Некорректное смещение части этажа' } };
        }
      }
      if (rp.scale != null) {
        sc = Number(rp.scale);
        if (!(sc > 0) || !Number.isFinite(sc)) {
          return { error: { code: 'INVALID_LEVEL', message: 'Некорректный масштаб части этажа' } };
        }
      }
      // rp.rotate: 0/90/180/270° по часовой (X→, Y↓) вокруг начала, перенос в +квадрант,
      // затем scale и offset. interior сохраняется только при повороте 0 (ручные 3D-планы
      // 78/103/121 в сборке 9104); повёрнутые части (90/180/270, напр. клуб 69) — растр/плита + метки.
      if (rp.rotate != null) {
        rot = parseRotate(rp.rotate);
        if (!Number.isFinite(rot)) {
          return { error: { code: 'INVALID_LEVEL', message: 'Некорректный поворот части этажа' } };
        }
      }
    }
    const [pwRot, phRot] = rotatedSize(pw, ph, rot); // размеры листа в локальной системе части
    let slabs = cleanPolys(rp.slabs, pw, ph);
    let walls = cleanPolys(rp.walls, pw, ph);
    if (!isMulti && !slabs.length) return { error: { code: 'EMPTY_LEVEL', message: 'В уровне нет плит и стен' } };
    if (rot !== 0) {
      slabs = slabs.map((poly) => poly.map(([px, py]) => rotatePoint(px, py, pw, ph, rot)));
      walls = walls.map((poly) => poly.map(([px, py]) => rotatePoint(px, py, pw, ph, rot)));
    }
    if (!rp.imageUrl || typeof rp.imageUrl !== 'string') {
      return { error: { code: 'IMAGE_LOAD_FAILED', message: 'Не удалось загрузить подслой этажа' } };
    }
    // w/h — размеры в повёрнутой локальной системе (slabs/walls/netRooms, world());
    // rw/rh — исходный лист webp (обратный маппинг растра и UV).
    const part = { w: pwRot, h: phRot, rw: pw, rh: ph, rot, ox, oy, s: sc, slabs, walls, netRooms: [] };
    part.netRooms = normalizeNetRooms(rp.netRooms, pw, ph, rot);
    if (rp.interior != null && rot === 0) {
      // Ручные 3D-планы (одиночные листы и части 78/103/121 сборки 9104, у которых rotate=0)
      // сохраняют объёмные стены/пороги; у повёрнутых частей (69, rotate 270 и т.п.) interior
      // отбрасывается — только растр/плита и метки.
      const vi = validateInteriorData(rp.interior);
      if (vi.interior && vi.interior.w === pw && vi.interior.h === ph) part.interior = vi.interior;
    }
    if (isMulti && rp.clip != null) {
      const clip = parseClip(rp.clip);
      if (clip && clip.error) {
        return { error: { code: 'INVALID_LEVEL', message: 'Некорректная обрезка части этажа' } };
      }
      if (clip) {
        applyPartClip(part, clip);
        if (!part.slabs.length) {
          return { error: { code: 'INVALID_LEVEL', message: 'Обрезка части этажа не оставила плит' } };
        }
        // Явный шов joints.md (clip) сохраняем отдельно: им режется растр полного листа
        // (в общих координатах), тогда как автостены/slabs растр не обрезают.
        part.clip = { x0: clip.x0, y0: clip.y0, x1: clip.x1, y1: clip.y1 };
        const lc = {
          x0: Number.isFinite(clip.x0) ? (clip.x0 - ox) / sc : -Infinity,
          x1: Number.isFinite(clip.x1) ? (clip.x1 - ox) / sc : Infinity,
          y0: Number.isFinite(clip.y0) ? (clip.y0 - oy) / sc : -Infinity,
          y1: Number.isFinite(clip.y1) ? (clip.y1 - oy) / sc : Infinity,
        };
        part.rasterClip = clipPolyRect([[0, 0], [pwRot, 0], [pwRot, phRot], [0, phRot]], lc);
      }
    }
    slabs = part.slabs;
    walls = part.walls;
    if (!slabs.length) emptySlabParts++;
    totalSlabs += slabs.length;
    totalWalls += walls.length;
    urls.push(rp.imageUrl);
    parts.push(part);
    if (ox + pwRot * sc > derivedW) derivedW = ox + pwRot * sc;
    if (oy + phRot * sc > derivedH) derivedH = oy + phRot * sc;
  }
  if (totalSlabs === 0) return { error: { code: 'EMPTY_LEVEL', message: 'В уровне нет плит и стен' } };
  if (emptySlabParts > 0) return { error: { code: 'INVALID_LEVEL', message: 'Некорректные данные части этажа' } };
  // Смешанная сборка с ручным листом 120 (9103): чужие растровые части (дворец 111 и др.)
  // не должны рисовать белые прямоугольники/сканы поверх схемы 120. У 120 вычитаются ТОЛЬКО
  // два занятых прямоугольника листа ([0,380,3954,3512] и [3180,0,3954,380] в локальных px),
  // а не весь bbox: верхняя левая часть листа пуста, и там проходит стена 313 дворца.
  // 9104 и прочие сборки без 120 не затрагиваются (rasterClips не добавляется).
  if (isMulti && parts.some((p) => p.interior && isSchemeSheet(p.interior.id)) && parts.some((p) => !p.interior)) {
    const bboxLocal = (poly) => {
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (const [px, py] of poly) { if (px < x0) x0 = px; if (px > x1) x1 = px; if (py < y0) y0 = py; if (py > y1) y1 = py; }
      return { x0, y0, x1, y1 };
    };
    const partCommonRect = (part, localRect) => ({
      x0: part.ox + localRect.x0 * part.s, x1: part.ox + localRect.x1 * part.s,
      y0: part.oy + localRect.y0 * part.s, y1: part.oy + localRect.y1 * part.s,
    });
    const manualRects = [];
    for (const p of parts) {
      if (!p.interior || !isSchemeSheet(p.interior.id)) continue;
      manualRects.push(...scheme120FootprintCommon({ ox: p.ox, oy: p.oy, scale: p.s }));
      // Белый растр самой 120 в сборке режем по тем же трём непересекающимся прямоугольникам
      // листа (тело, верх Д до шва, узкая полоса выступа x=3954..3995 / y=0..950):
      // верхний левый угол пуст и не перекрывает стену 313 дворца 111 (2D/fallback).
      const own = scheme120FootprintCommon({ ox: p.ox, oy: p.oy, scale: p.s }).map((rc) => ({
        x0: Math.max(0, (rc.x0 - p.ox) / p.s), x1: Math.min(p.w, (rc.x1 - p.ox) / p.s),
        y0: Math.max(0, (rc.y0 - p.oy) / p.s), y1: Math.min(p.h, (rc.y1 - p.oy) / p.s),
      })).filter((rc) => rc.x1 - rc.x0 > 1e-6 && rc.y1 - rc.y0 > 1e-6);
      p.rasterClips = own.map((rc) => [[rc.x0, rc.y0], [rc.x1, rc.y0], [rc.x1, rc.y1], [rc.x0, rc.y1]]);
    }
    for (const p of parts) {
      if (p.interior) continue;
      const baseLocal = p.rasterClip && p.rasterClip.length >= 3 ? bboxLocal(p.rasterClip) : { x0: 0, y0: 0, x1: p.w, y1: p.h };
      const allowed = partCommonRect(p, baseLocal);
      const pieces = subtractRects(allowed, manualRects);
      p.rasterClips = pieces.map((rc) => [
        [(rc.x0 - p.ox) / p.s, (rc.y0 - p.oy) / p.s],
        [(rc.x1 - p.ox) / p.s, (rc.y0 - p.oy) / p.s],
        [(rc.x1 - p.ox) / p.s, (rc.y1 - p.oy) / p.s],
        [(rc.x0 - p.ox) / p.s, (rc.y1 - p.oy) / p.s],
      ]);
    }
  }
  let W = Number(level.w);
  let H = Number(level.h);
  if (!isMulti) {
    if (!(W > 0) || !(H > 0) || !Number.isFinite(W) || !Number.isFinite(H)) {
      return { error: { code: 'INVALID_LEVEL', message: 'Некорректные размеры этажа' } };
    }
  } else {
    if (!(W > 0) || !Number.isFinite(W)) W = derivedW;
    if (!(H > 0) || !Number.isFinite(H)) H = derivedH;
    if (!(W > 0) || !(H > 0)) {
      return { error: { code: 'INVALID_LEVEL', message: 'Некорректные размеры этажа' } };
    }
  }
  const manualPart = parts.find((p) => p.interior);
  const manual = !!manualPart;
  let U = 1;
  if (manual) {
    U = manualPart.s * manualPart.interior.unit;
    if (!(U > 0) || !Number.isFinite(U)) U = manualPart.interior.unit;
  }
  return {
    norm: { W, H, SW: 100 / Math.max(W, H), parts, meters: manual, U },
    urls,
    counts: { walls: totalWalls, slabs: totalSlabs, parts: parts.length, manualParts: parts.filter((p) => p.interior).length, rasterParts: parts.filter((p) => !p.interior).length },
    manual,
  };
}

function camDir(azDeg, tiltDeg) {
  const az = azDeg * DEG;
  const tilt = tiltDeg * DEG;
  const ct = Math.cos(tilt);
  return [Math.sin(az) * ct, Math.sin(tilt), Math.cos(az) * ct];
}

function camBasis(azDeg, tiltDeg) {
  const az = azDeg * DEG;
  const tilt = tiltDeg * DEG;
  const r = [Math.cos(az), 0, -Math.sin(az)];
  const f = [-Math.sin(az) * Math.cos(tilt), -Math.sin(tilt), -Math.cos(az) * Math.cos(tilt)];
  const u = cross(r, f);
  return { r, f, u };
}

/**
 * Вписывание в перспективу (fov FOV). ins — {ox, oy, limitX, limitY}:
 * центр и полуразмеры свободной области в NDC (с учётом insets).
 * Возвращает {tx, tz, D0} — цель камеры и дистанцию при zoom=1.
 */
function computeFit3(bbox, az, tilt, aspect, ins) {
  const I = ins || { ox: 0, oy: 0, limitX: 1 - 2 * FIT_MARGIN, limitY: 1 - 2 * FIT_MARGIN };
  const tanHalf = Math.tan((FOV * DEG) / 2);
  const a = Math.max(aspect, 1e-4);
  const st = Math.max(Math.sin(tilt * DEG), 0.05);
  let tx = (bbox.x0 + bbox.x1) / 2;
  let tz = (bbox.z0 + bbox.z1) / 2;
  const corners = [];
  for (const x of [bbox.x0, bbox.x1]) {
    for (const y of [0, bbox.y1]) {
      for (const z of [bbox.z0, bbox.z1]) corners.push([x, y, z]);
    }
  }
  const dir = camDir(az, tilt);
  let D = 200;
  let last = null;
  for (let outer = 0; outer < 3; outer++) {
    for (let i = 0; i < 14; i++) {
      const b = camBasis(az, tilt);
      const P = [tx + dir[0] * D, dir[1] * D, tz + dir[2] * D];
      let maxAbs = 0;
      let minX = Infinity;
      let maxX = -Infinity;
      let minY = Infinity;
      let maxY = -Infinity;
      let behind = false;
      for (const c of corners) {
        const dx = c[0] - P[0];
        const dy = c[1] - P[1];
        const dz = c[2] - P[2];
        const xc = dx * b.r[0] + dy * b.r[1] + dz * b.r[2];
        const yc = dx * b.u[0] + dy * b.u[1] + dz * b.u[2];
        const zc = dx * b.f[0] + dy * b.f[1] + dz * b.f[2];
        if (zc < 0.25) {
          behind = true;
          break;
        }
        const nx = xc / (zc * tanHalf * a);
        const ny = yc / (zc * tanHalf);
        if (nx < minX) minX = nx;
        if (nx > maxX) maxX = nx;
        if (ny < minY) minY = ny;
        if (ny > maxY) maxY = ny;
        const m = Math.max(Math.abs(nx), Math.abs(ny));
        if (m > maxAbs) maxAbs = m;
      }
      if (behind) {
        last = null;
        D = clamp(D * 1.8, 1, 1e6);
        continue;
      }
      last = { minX, maxX, minY, maxY };
      void maxAbs;
      const fx = Math.abs(minX - I.ox) > Math.abs(maxX - I.ox) ? Math.abs(minX - I.ox) : Math.abs(maxX - I.ox);
      const fy = Math.abs(minY - I.oy) > Math.abs(maxY - I.oy) ? Math.abs(minY - I.oy) : Math.abs(maxY - I.oy);
      const f = Math.max(fx / I.limitX, fy / I.limitY);
      if (!Number.isFinite(f)) break;
      if (Math.abs(f - 1) < 0.0015) break;
      D = clamp(D * clamp(f, 0.2, 5), 1, 1e6);
    }
    if (!last) break;
    const midX = (last.minX + last.maxX) / 2;
    const midY = (last.minY + last.maxY) / 2;
    if (!Number.isFinite(midX) || !Number.isFinite(midY)) break;
    const dxN = midX - I.ox;
    const dyN = midY - I.oy;
    if (Math.abs(midX) < 0.001 && Math.abs(midY) < 0.001) break;
    const halfH = D * tanHalf;
    const halfW = halfH * a;
    const b = camBasis(az, tilt);
    const fl = Math.hypot(b.f[0], b.f[2]) || 1;
    const fhx = b.f[0] / fl;
    const fhz = b.f[2] / fl;
    tx += b.r[0] * dxN * halfW + fhx * ((dyN * halfH) / st);
    tz += b.r[2] * dxN * halfW + fhz * ((dyN * halfH) / st);
  }
  return { tx, tz, D0: D };
}

/**
 * Вписывание в ортографический вид сверху: H0 — высота кадра в мировых единицах при zoom=1.
 * ins — {ox, oy, limitX, limitY} свободной области в NDC (с учётом insets).
 */
function computeFit2(bbox, aspect, ins) {
  const I = ins || { ox: 0, oy: 0, limitX: 1 - 2 * FIT_MARGIN, limitY: 1 - 2 * FIT_MARGIN };
  const a = Math.max(aspect, 1e-4);
  const bw = Math.max(bbox.x1 - bbox.x0, 1e-3);
  const bh = Math.max(bbox.z1 - bbox.z0, 1e-3);
  const H0 = Math.max(bh / I.limitY, bw / (a * I.limitX));
  const bcx = (bbox.x0 + bbox.x1) / 2;
  const bcz = (bbox.z0 + bbox.z1) / 2;
  return {
    tx: bcx - (I.ox * H0 * a) / 2,
    tz: bcz + (I.oy * H0) / 2,
    H0,
  };
}

/** insets контейнера (px) → область в NDC: центр (ox, oy) и полуразмеры (limitX, limitY). */
function insetsToNDC(ins, w, h) {
  const W = Math.max(w, 1);
  const H = Math.max(h, 1);
  const freeW = Math.max(1, W - ins.left - ins.right);
  const freeH = Math.max(1, H - ins.top - ins.bottom);
  return {
    ox: (ins.left - ins.right) / W,
    oy: (ins.bottom - ins.top) / H,
    limitX: Math.max(0.05, (freeW / W) * (1 - 2 * FIT_MARGIN)),
    limitY: Math.max(0.05, (freeH / H) * (1 - 2 * FIT_MARGIN)),
  };
}

function sanitizeInsets(v) {
  const num = (x) => {
    const n = Number(x);
    return Number.isFinite(n) && n > 0 ? n : 0;
  };
  if (!v || typeof v !== 'object') return { top: 0, right: 0, bottom: 0, left: 0 };
  return { top: num(v.top), right: num(v.right), bottom: num(v.bottom), left: num(v.left) };
}

/** Точка пола (y=0) под пикселем (sx, sy) в CSS-пикселях канваса. */
function screenToGround3D(sx, sy, size, view3, bbox, ins) {
  const aspect = size.aspect;
  const fit = computeFit3(bbox, view3.az, view3.tilt, aspect, ins);
  const D = fit.D0 / view3.zoom;
  const tanHalf = Math.tan((FOV * DEG) / 2);
  const dir = camDir(view3.az, view3.tilt);
  const b = camBasis(view3.az, view3.tilt);
  const P = [view3.tx + dir[0] * D, dir[1] * D, view3.tz + dir[2] * D];
  const nx = (sx / size.w) * 2 - 1;
  const ny = -((sy / size.h) * 2 - 1);
  const rx = b.f[0] + b.r[0] * nx * tanHalf * aspect + b.u[0] * ny * tanHalf;
  const ry = b.f[1] + b.r[1] * nx * tanHalf * aspect + b.u[1] * ny * tanHalf;
  const rz = b.f[2] + b.r[2] * nx * tanHalf * aspect + b.u[2] * ny * tanHalf;
  if (Math.abs(ry) < 1e-6) return null;
  const t = -P[1] / ry;
  if (t <= 0) return null;
  return { x: P[0] + rx * t, z: P[2] + rz * t };
}

function screenToGround2D(sx, sy, size, view2, H0) {
  const wpp = H0 / view2.zoom / Math.max(size.h, 1);
  return {
    x: view2.tx + (sx - size.w / 2) * wpp,
    z: view2.tz + (sy - size.h / 2) * wpp,
  };
}

/* ─────────────────────── загрузка картинки подслоя ─────────────────────── */

function loadImageElement(url, signal) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const img = new Image();
    img.decoding = 'async';
    const cleanup = () => {
      img.onload = null;
      img.onerror = null;
      if (signal) signal.removeEventListener('abort', onAbort);
    };
    const finish = (ok, val) => {
      if (settled) return;
      settled = true;
      cleanup();
      if (ok) resolve(val);
      else reject(val);
    };
    const onAbort = () => {
      try {
        img.src = '';
      } catch (e) {
        /* ignore */
      }
      finish(false, { aborted: true });
    };
    if (signal) {
      if (signal.aborted) {
        finish(false, { aborted: true });
        return;
      }
      signal.addEventListener('abort', onAbort, { once: true });
    }
    img.onload = async () => {
      try {
        if (typeof img.decode === 'function') await img.decode();
      } catch (e) {
        /* decode может не поддерживаться — достаточно onload */
      }
      if (!img.naturalWidth || !img.naturalHeight) {
        finish(false, { failed: true });
        return;
      }
      finish(true, img);
    };
    img.onerror = () => finish(false, { failed: true });
    img.src = url;
  });
}

/**
 * plans/120.svg — статический вектор с обязательными width=4096, height=3512 и viewBox
 * (проверяется тестом итогового файла): для THREE.Texture и Canvas2D достаточно растрировать
 * его на белый холст размеров листа. Применяется только к .svg-URL (лист 120), остальные
 * листы — прежний webp.
 */
function rasterizeSvgToCanvas(img, width, height) {
  const w = Math.max(1, Math.round(Number(width) || img.naturalWidth || 4096));
  const h = Math.max(1, Math.round(Number(height) || img.naturalHeight || 3512));
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw { failed: true };
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, w, h);
  try { ctx.drawImage(img, 0, 0, w, h); } catch (e) { throw { failed: true }; }
  return canvas;
}

function loadImage(url, signal, width, height) {
  const pr = loadImageElement(url, signal);
  if (!/\.svg(?:[?#]|$)/i.test(String(url || ''))) return pr;
  return pr.then((img) => {
    if (signal && signal.aborted) throw { aborted: true };
    return rasterizeSvgToCanvas(img, width, height);
  });
}

/** Ч/б лист 120 (самостоятельно или ручная часть 9103) — единственный, для кого
 *  действуют локальные поправки контраста при минификации; прочие листы не трогаем. */
function isScheme120Part(part, singleSheet, levelArg) {
  if (part && part.interior && isSchemeSheet(part.interior.id)) return true;
  if (singleSheet && levelArg && isSchemeSheet(levelArg.id)) return true;
  return false;
}

/** WebGL-материал только для текстуры 120: при минификации (mipmaps) линейное
 *  усреднение ч/б штрихов осветляет их; локально возвращаем контраст гаммой 2.2
 *  в шейдере материала. LOD 0 (полный масштаб/увеличение) не изменяется. */
function applyScheme120MinContrast(THREE, mat, texW, texH) {
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uScheme120Size = { value: new THREE.Vector2(Number(texW) || 4096, Number(texH) || 3512) };
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform vec2 uScheme120Size;')
      .replace('#include <map_fragment>', `#ifdef USE_MAP
	vec4 sampledDiffuseColor = texture2D( map, vMapUv );
	#ifdef DECODE_VIDEO_TEXTURE
		sampledDiffuseColor = sRGBTransferEOTF( sampledDiffuseColor );
	#endif
	vec2 s120Dx = dFdx( vMapUv ) * uScheme120Size;
	vec2 s120Dy = dFdy( vMapUv ) * uScheme120Size;
	float s120Foot = max( length( s120Dx ), length( s120Dy ) );
	float s120K = smoothstep( 1.0, 2.0, s120Foot );
	if ( s120K > 0.0 ) {
		sampledDiffuseColor.rgb = mix( sampledDiffuseColor.rgb, pow( max( sampledDiffuseColor.rgb, vec3( 0.0 ) ), vec3( 2.2 ) ), s120K );
	}
	diffuseColor *= sampledDiffuseColor;
#endif`);
  };
  mat.customProgramCacheKey = () => 'scheme120-min-contrast-v1';
}

/** Canvas fallback: ровное уменьшение только для 120 при сильной минификации.
 *  Кэш ступеней ×1/2 (без привязки к устройству: цель — фактический размер в
 *  пикселях канвы с учётом dpr); каждая отрисовка берёт ступень не мельче цели,
 *  поэтому drawImage уменьшает не более чем ~2× и не рассыпает штрихи в точки. */
const scheme120MipCache = typeof WeakMap === 'function' ? new WeakMap() : null;
function scheme120DrawSource(img, targetPx, dpr) {
  if (!img || !scheme120MipCache) return img;
  const sw = Number(img.width || img.naturalWidth || 0);
  const sh = Number(img.height || img.naturalHeight || 0);
  const target = Math.abs(Number(targetPx) || 0) * (Number(dpr) || 1);
  if (!(sw > 0) || !(sh > 0) || !(target > 0) || target >= sw * 0.75) return img;
  let levels = scheme120MipCache.get(img);
  if (!levels) {
    levels = [{ w: sw, h: sh, src: img }];
    scheme120MipCache.set(img, levels);
  }
  while (levels[levels.length - 1].w > target && levels[levels.length - 1].w > 16) {
    const cur = levels[levels.length - 1];
    const nw = Math.max(1, Math.round(cur.w / 2));
    const nh = Math.max(1, Math.round(cur.h / 2));
    let c = null;
    try {
      c = document.createElement('canvas');
      c.width = nw;
      c.height = nh;
      const cx = c.getContext('2d');
      if (cx) {
        cx.imageSmoothingEnabled = true;
        cx.imageSmoothingQuality = 'high';
        cx.drawImage(cur.src, 0, 0, cur.w, cur.h, 0, 0, nw, nh);
      } else c = null;
    } catch (e) { c = null; }
    if (!c) break;
    levels.push({ w: nw, h: nh, src: c });
  }
  let pick = levels[levels.length - 1];
  for (const lv of levels) if (lv.w >= target) pick = lv; // последняя (самая мелкая) из достаточных
  return pick.src;
}

/* ─────────────────────── Canvas2D-fallback ─────────────────────── */

function styleCanvas(canvas) {
  const s = canvas.style;
  s.position = 'absolute';
  s.left = '0';
  s.top = '0';
  s.width = '100%';
  s.height = '100%';
  s.display = 'block';
  s.touchAction = 'none';
  s.userSelect = 'none';
  s.webkitUserSelect = 'none';
  s.cursor = 'grab';
  s.background = CSS_BG;
  s.outline = 'none';
  canvas.setAttribute('aria-hidden', 'true');
}

function createCanvasBackend(container) {
  const canvas = document.createElement('canvas');
  canvas.className = 'floor3d-canvas floor3d-fallback';
  styleCanvas(canvas);
  container.appendChild(canvas);
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    canvas.remove();
    throw new Error('Canvas2D unavailable');
  }
  let cw = 1;
  let ch = 1;
  let dpr = 1;
  let level = null;
  let lastFrame = null; // { k, tx, tz, cw, ch } последнего отрисованного кадра (для projectPoint меток)

  /** Рисует исходный растр части с учётом rp.rotate: CTM переводит пиксель листа сразу в CSS-px экрана. */
  function drawRotatedImage(part, img, norm, k, tx, tz) {
    const rw = part.rw || part.w;
    const rh = part.rh || part.h;
    const wf = norm.meters ? 1 / (norm.U || 1) : norm.SW; // мировая единица: метры (ручной разбор) или SW
    const ppu = part.s * wf * k; // CSS-px на локальный пиксель повёрнутой части
    const cx = cw / 2 + (((part.ox - norm.W / 2) * wf) - tx) * k;
    const cy = ch / 2 + (((part.oy - norm.H / 2) * wf) - tz) * k;
    const m = rasterScreenMatrix(rasterAffine(rw, rh, part.rot || 0), ppu, cx, cy);
    ctx.save();
    ctx.transform(m.a, m.b, m.c, m.d, m.e, m.f);
    try { ctx.drawImage(img, 0, 0, rw, rh); } catch (e) { /* ignore */ }
    ctx.restore();
  }

  function resize(w, h, d) {
    cw = Math.max(1, w);
    ch = Math.max(1, h);
    dpr = Math.max(1, d);
    canvas.width = Math.round(cw * dpr);
    canvas.height = Math.round(ch * dpr);
  }

  function buildLevel(norm, imgs, levelArg) {
    // метки те же, что в WebGL: collectLabels даёт мировые координаты под projectPoint Canvas2D
    const singleSheet = norm.parts.length === 1;
    const is120 = norm.parts.map((p) => isScheme120Part(p, singleSheet, levelArg));
    return { norm, imgs, labels: collectLabels(norm), is120 };
  }

  function commitLevel(res) {
    level = res;
  }

  function disposeLevel() {
    /* нет GPU-ресурсов */
  }

  function clearLevel() {
    level = null;
  }

  function buildPath(norm, pick, k, tx, tz) {
    const p = new Path2D();
    const wf = norm.meters ? 1 / (norm.U || 1) : norm.SW;
    for (const part of norm.parts) {
      const polys = pick(part);
      for (const poly of polys) {
        for (let i = 0; i < poly.length; i++) {
          const wx = ((part.ox + poly[i][0] * part.s) - norm.W / 2) * wf;
          const wz = ((part.oy + poly[i][1] * part.s) - norm.H / 2) * wf;
          const sx = cw / 2 + (wx - tx) * k;
          const sy = ch / 2 + (wz - tz) * k;
          if (i === 0) p.moveTo(sx, sy);
          else p.lineTo(sx, sy);
        }
        p.closePath();
      }
    }
    return p;
  }

  function render(fr) {
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, cw, ch);
    const g = ctx.createRadialGradient(
      cw * 0.5,
      ch * 0.36,
      Math.min(cw, ch) * 0.08,
      cw * 0.5,
      ch * 0.5,
      Math.max(cw, ch) * 0.78
    );
    g.addColorStop(0, '#F3F7FB');
    g.addColorStop(0.52, '#E9EFF6');
    g.addColorStop(1, '#DCE5F0');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, cw, ch);
    if (!level) { lastFrame = null; return; }
    const { norm, imgs } = level;
    const k = ch / ((fr.H0 || 100) / (fr.zoom || 1)); // CSS-пикселей на мировую единицу
    const tx = fr.tx;
    const tz = fr.tz;
    const wf = norm.meters ? 1 / (norm.U || 1) : norm.SW; // ручной разбор — метры (как в WebGL), иначе SW
    lastFrame = { k, tx, tz, cw, ch };

    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    if (norm.parts.length === 1) {
      /* Одиночный лист: скан целиком на тонком основании/окантовке — маску slab НЕ применяем */
      const part = norm.parts[0];
      const img = imgs[0];
      const px0 = (part.ox - norm.W / 2) * wf;
      const pz0 = (part.oy - norm.H / 2) * wf;
      const ix0 = cw / 2 + (px0 - tx) * k;
      const iy0 = ch / 2 + (pz0 - tz) * k;
      const iw = part.w * part.s * wf * k;
      const ih = part.h * part.s * wf * k;
      ctx.save();
      ctx.shadowColor = 'rgba(21,32,55,0.24)';
      ctx.shadowBlur = 22 * dpr;
      ctx.shadowOffsetX = 3 * dpr;
      ctx.shadowOffsetY = 9 * dpr;
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(ix0, iy0, iw, ih);
      ctx.restore();
      if (img) {
        if (part.rot) drawRotatedImage(part, img, norm, k, tx, tz);
        else {
          const src = (level.is120 && level.is120[0]) ? scheme120DrawSource(img, iw, dpr) : img;
          try { ctx.drawImage(src, ix0, iy0, iw, ih); } catch (e) { /* ignore */ }
        }
      }
      ctx.save();
      ctx.strokeStyle = 'rgba(70,85,112,0.38)';
      ctx.lineWidth = Math.max(1, Math.min(2, 0.14 * k));
      ctx.strokeRect(ix0, iy0, iw, ih);
      ctx.restore();
      return;
    }
    /* Составной уровень (склейка): без .clip по контурам автостен — печатный штрих не режется.
       Белый лист на весь габарит + растры частей целиком, белое складывается через multiply
       (как jmap-parts в journey-map.js): подложки не затирают дворец, клуб и крылья друг друга. */
    const fx0 = cw / 2 + ((norm.W / 2) * -wf - tx) * k;
    const fy0 = ch / 2 + ((norm.H / 2) * -wf - tz) * k;
    const fw = norm.W * wf * k;
    const fh = norm.H * wf * k;
    ctx.save();
    ctx.shadowColor = 'rgba(21,32,55,0.24)';
    ctx.shadowBlur = 22 * dpr;
    ctx.shadowOffsetX = 3 * dpr;
    ctx.shadowOffsetY = 9 * dpr;
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(fx0, fy0, fw, fh);
    ctx.restore();
    for (let i = 0; i < norm.parts.length; i++) {
      const part = norm.parts[i];
      const img = imgs[i];
      if (!img) continue;
      ctx.save();
      // Явный шов joints.md (clip из composites.json/app.js) + исключение габаритов ручных
      // частей (rasterClips в смешанной сборке): чужие белые прямоугольники/сканы не затирают 120.
      const clipPolys = Array.isArray(part.rasterClips) && part.rasterClips.length
        ? part.rasterClips
        : (Array.isArray(part.rasterClip) && part.rasterClip.length >= 3 ? [part.rasterClip] : null);
      if (clipPolys) {
        const cp = new Path2D();
        for (const poly of clipPolys) {
          poly.forEach(([lx, ly], j) => {
            const wx = ((part.ox + lx * part.s) - norm.W / 2) * wf;
            const wz = ((part.oy + ly * part.s) - norm.H / 2) * wf;
            const sx = cw / 2 + (wx - tx) * k;
            const sy = ch / 2 + (wz - tz) * k;
            if (j === 0) cp.moveTo(sx, sy); else cp.lineTo(sx, sy);
          });
          cp.closePath();
        }
        ctx.clip(cp, 'nonzero');
      }
      ctx.globalCompositeOperation = 'multiply';
      try {
        if (part.rot) {
          // повёрнутая часть: исходный растр целиком через CTM (та же математика rasterScreenMatrix)
          drawRotatedImage(part, img, norm, k, tx, tz);
        } else {
          const px0 = (part.ox - norm.W / 2) * wf;
          const pz0 = (part.oy - norm.H / 2) * wf;
          const ix0 = cw / 2 + (px0 - tx) * k;
          const iy0 = ch / 2 + (pz0 - tz) * k;
          const iw = part.w * part.s * wf * k;
          const ih = part.h * part.s * wf * k;
          const src = (level.is120 && level.is120[i]) ? scheme120DrawSource(img, iw, dpr) : img;
          ctx.drawImage(src, ix0, iy0, iw, ih);
        }
      } catch (e) { /* ignore */ }
      ctx.restore();
    }
    ctx.save();
    ctx.strokeStyle = 'rgba(70,85,112,0.34)';
    ctx.lineWidth = Math.max(1, Math.min(2, 0.14 * k));
    ctx.lineJoin = 'round';
    ctx.strokeRect(fx0, fy0, fw, fh);
    ctx.restore();
  }

  function dispose() {
    level = null;
    try {
      canvas.remove();
    } catch (e) {
      /* ignore */
    }
  }

  return {
    kind: 'canvas',
    canvas,
    stats() {
      return { triangles: 0, calls: 0, meshes: 0, geometries: 0, textures: 0 };
    },
    resize,
    buildLevel,
    commitLevel,
    disposeLevel,
    clearLevel,
    render,
    projectPoint(x, y, z, w, h) {
      if (!lastFrame) return { x: 0, y: 0, z: 2 };
      return {
        x: (w || lastFrame.cw) / 2 + (x - lastFrame.tx) * lastFrame.k,
        y: (h || lastFrame.ch) / 2 + (z - lastFrame.tz) * lastFrame.k,
        z: 0,
      };
    },
    dispose,
  };
}

/* ─────────────────────── WebGL (three.js) backend ─────────────────────── */

function createWebGLBackend(THREE, container) {
  const canvas = document.createElement('canvas');
  canvas.className = 'floor3d-canvas floor3d-webgl';
  styleCanvas(canvas);
  container.appendChild(canvas);

  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      alpha: true,
      preserveDrawingBuffer: false,
      powerPreference: 'high-performance',
    });
  } catch (e) {
    try {
      canvas.remove();
    } catch (e2) {
      /* ignore */
    }
    throw e;
  }

  renderer.setClearColor(0x000000, 0);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.NoToneMapping;

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(FOV, 1, 0.5, 4000);
  const orthoCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 2500);

  /* свет */
  const hemi = new THREE.HemisphereLight(0xffffff, 0xd2dceb, 1.42);
  scene.add(hemi);
  const sun = new THREE.DirectionalLight(0xfff5e8, 2.05);
  sun.position.set(-70, 140, 90);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.camera.left = -PAD;
  sun.shadow.camera.right = PAD;
  sun.shadow.camera.top = PAD;
  sun.shadow.camera.bottom = -PAD;
  sun.shadow.camera.near = 20;
  sun.shadow.camera.far = 420;
  sun.shadow.bias = -0.0005;
  sun.shadow.normalBias = 0.55;
  sun.shadow.radius = 4;
  scene.add(sun);
  scene.add(sun.target);
  sun.target.position.set(0, 0, 0);

  /* материалы (общие на просмотрщик) */
  const slabMat = new THREE.MeshStandardMaterial({ color: 0xf3efe7, roughness: 0.95, metalness: 0 });
  const wallMat = new THREE.MeshStandardMaterial({ color: 0xfbf8f2, roughness: 0.9, metalness: 0 });
  const groundMat = new THREE.ShadowMaterial({ color: 0x14213a, opacity: 0.26, transparent: true });
  const groundGeo = new THREE.PlaneGeometry(520, 520);
  const ground = new THREE.Mesh(groundGeo, groundMat);
  ground.rotation.x = -Math.PI / 2;
  ground.position.y = -0.12;
  ground.receiveShadow = true;
  scene.add(ground);

  /* «лист бумаги» под плитой: мягкое пятно контактной тени (простым градиентом на канвасе не выйдет — используем canvas-текстуру) */
  let paperShadowTex = null;
  let paperShadow = null;
  try {
    const c = document.createElement('canvas');
    c.width = 256;
    c.height = 256;
    const cx = c.getContext('2d');
    const grd = cx.createRadialGradient(128, 128, 8, 128, 128, 126);
    grd.addColorStop(0, 'rgba(21,32,55,0.22)');
    grd.addColorStop(0.5, 'rgba(21,32,55,0.10)');
    grd.addColorStop(0.78, 'rgba(21,32,55,0.025)');
    grd.addColorStop(1, 'rgba(21,32,55,0)');
    cx.fillStyle = grd;
    cx.fillRect(0, 0, 256, 256);
    paperShadowTex = new THREE.CanvasTexture(c);
    paperShadowTex.colorSpace = THREE.SRGBColorSpace;
    const pm = new THREE.MeshBasicMaterial({
      map: paperShadowTex,
      transparent: true,
      depthWrite: false,
      toneMapped: false,
      opacity: 0.72,
    });
    paperShadow = new THREE.Mesh(new THREE.PlaneGeometry(138, 138), pm);
    paperShadow.rotation.x = -Math.PI / 2;
    paperShadow.position.y = -0.2;
    paperShadow.renderOrder = -1;
    scene.add(paperShadow);
  } catch (e) {
    paperShadow = null;
  }

  let current = null;
  let lastInfo = { triangles: 0, calls: 0 };
  let lastOrtho = false;
  const _pv = new THREE.Vector3();

  function makeBoxWorld(ax, az, bx, bz, thick, h, y0) {
    const dx = bx - ax, dz = bz - az;
    const L = Math.hypot(dx, dz);
    if (L < 1e-5) return null;
    const g = new THREE.BoxGeometry(L, h, thick);
    g.rotateY(Math.atan2(-dz, dx));
    g.translate((ax + bx) / 2, y0 + h / 2, (az + bz) / 2);
    return g;
  }

  /** Склеивает список геометрий (position/normal/uv) в одну неиндексированную. */
  function mergeFactory(factories) {
    const parts = [];
    let total = 0;
    try {
      for (const make of factories) {
        const g = make();
        if (!g) continue;
        const ng = g.index ? g.toNonIndexed() : g;
        if (ng !== g) g.dispose();
        const cnt = ng.attributes.position.count;
        parts.push(ng);
        total += cnt;
      }
      const pos = new Float32Array(total * 3);
      const nor = new Float32Array(total * 3);
      const uv = new Float32Array(total * 2);
      let o = 0;
      for (const g of parts) {
        const p = g.attributes.position;
        const n = g.attributes.normal;
        const u = g.attributes.uv;
        const pc = p.count;
        pos.set(p.array.subarray(0, pc * 3), o * 3);
        if (n) nor.set(n.array.subarray(0, pc * 3), o * 3);
        if (u) uv.set(u.array.subarray(0, pc * 2), o * 2);
        o += pc;
      }
      const out = new THREE.BufferGeometry();
      out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      out.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
      out.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
      out.computeBoundingSphere();
      out.computeBoundingBox();
      return out;
    } finally {
      for (const g of parts) {
        try { g.dispose(); } catch (e) { /* ignore */ }
      }
    }
  }

  function disposeLevelRes(res) {
    if (!res) return;
    if (res.group && res.group.parent) res.group.parent.remove(res.group);
    if (res.geoms) for (const g of res.geoms) { try { g.dispose(); } catch (e) {} }
    if (res.textures) for (const t of res.textures) { try { t.dispose(); } catch (e) {} }
    if (res.mats) for (const m of res.mats) { try { m.dispose(); } catch (e) {} }
  }

  function buildLevel(norm, imgs, levelArg) {
    const res = { geoms: [], textures: [], mats: [], group: null, labels: [], scanMeshes: [] };
    try {
      const maxAniso = renderer.capabilities.getMaxAnisotropy ? renderer.capabilities.getMaxAnisotropy() : 1;
      const meters = !!norm.meters;
      const singleSheet = norm.parts.length === 1;
      // Составной растровый этаж (не одиночный лист и не ручной 3D): растры частей — целиком
      // (только явный шов joints.md), без обрезки по автостенам/slabs, белое — multiply поверх листа.
      const compositeRaster = !meters && !singleSheet;
      // Смешанная сборка (9104): ручные 3D-части (78/103/121, interior) + чертёжная подложка клуба 69.
      const mixedManual = meters && !singleSheet && norm.parts.some((p) => !!p.interior) && norm.parts.some((p) => !p.interior);
      const fullRect = (part) => [[0, 0], [part.w, 0], [part.w, part.h], [0, part.h]];
      const U = norm.U || 1;
      const world = meters
        ? (part, px, py) => [((part.ox + px * part.s) - norm.W / 2) / U, ((part.oy + py * part.s) - norm.H / 2) / U]
        : (part, px, py) => [((part.ox + px * part.s) - norm.W / 2) * norm.SW, ((part.oy + py * part.s) - norm.H / 2) * norm.SW];

      const mkStd = (opts) => { const m = new THREE.MeshStandardMaterial(opts); res.mats.push(m); return m; };
      const slabTopMat = mkStd({ color: 0xBDE2F8, roughness: 0.92, metalness: 0 });        // коридор — небесно-голубой
      const slabSideMat = mkStd({ color: 0x4A5B7E, roughness: 0.82, metalness: 0.05 });   // торец индиго-серый
      const roomMats = ['#FBF9F4', '#F5F3EE', '#F0EEE9', '#F8F6F1'].map((c) => mkStd({ color: c, roughness: 0.95, metalness: 0, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }));
      const wallMatM = mkStd({ color: 0xF7F9FC, roughness: 0.92, metalness: 0 });         // гладкие стены, матово-белый срез
      const winMat = mkStd({ color: 0x86C3F0, roughness: 0.32, metalness: 0.05, emissive: 0x2B6FA6, emissiveIntensity: 0.28 });
      const sillMat = mkStd({ color: 0xFFFFFF, roughness: 0.82, metalness: 0 });
      const ochreMat = mkStd({ color: 0xD9A055, roughness: 0.8, metalness: 0 });
      const ochreDarkMat = mkStd({ color: 0xC48842, roughness: 0.8, metalness: 0 });
      const stairMat = mkStd({ color: 0xF3EFE6, roughness: 0.92, metalness: 0 });
      const tabletMat = mkStd({ color: 0x43506B, roughness: 0.78, metalness: 0.05 });     // тёмная кайма планшета
      const baseGroup = new THREE.Group();
      const reliefGroup = new THREE.Group();
      const scanGroup = new THREE.Group();

      const addTo = (grp, geo, mat) => {
        const mesh = new THREE.Mesh(geo, mat);
        grp.add(mesh);
        res.geoms.push(geo);
        return mesh;
      };
      const extrudeW = (poly, part, depth) => {
        const shape = new THREE.Shape();
        poly.forEach(([px, py], i) => { const [X, Z] = world(part, px, py); if (i) shape.lineTo(X, -Z); else shape.moveTo(X, -Z); });
        shape.closePath();
        const g = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: false, steps: 1, curveSegments: 1 });
        g.rotateX(-Math.PI / 2);
        return g;
      };
      const flatW = (poly, part, y) => {
        const shape = new THREE.Shape();
        poly.forEach(([px, py], i) => { const [X, Z] = world(part, px, py); if (i) shape.lineTo(X, -Z); else shape.moveTo(X, -Z); });
        shape.closePath();
        const g = new THREE.ShapeGeometry(shape, 1);
        g.rotateX(-Math.PI / 2);
        g.translate(0, y, 0);
        return g;
      };

      if (compositeRaster) {
        // белый лист на весь габарит сборки — подложка под multiply-растры (как jmap-sheet-bg в journey-map.js)
        const paperShape = new THREE.Shape();
        [[0, 0], [norm.W, 0], [norm.W, norm.H], [0, norm.H]].forEach(([px, py], i) => {
          const X = (px - norm.W / 2) * norm.SW, Z = (py - norm.H / 2) * norm.SW;
          if (i) paperShape.lineTo(X, -Z); else paperShape.moveTo(X, -Z);
        });
        paperShape.closePath();
        const paperGeo = new THREE.ShapeGeometry(paperShape, 1);
        paperGeo.rotateX(-Math.PI / 2);
        paperGeo.translate(0, TABLET_SLAB + 0.015, 0);
        const paperMat = new THREE.MeshBasicMaterial({ color: 0xFFFFFF, toneMapped: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
        res.mats.push(paperMat);
        res.geoms.push(paperGeo);
        const paperMesh = new THREE.Mesh(paperGeo, paperMat);
        paperMesh.renderOrder = 0;
        scanGroup.add(paperMesh);
      }
      if (mixedManual) {
        // 2D-режим смешанной сборки: белый лист на весь габарит (виден только в 2D, в 3D — реальные стены)
        const p2Shape = new THREE.Shape();
        [[0, 0], [norm.W, 0], [norm.W, norm.H], [0, norm.H]].forEach(([px, py], i) => {
          const X = (px - norm.W / 2) / U, Z = (py - norm.H / 2) / U;
          if (i) p2Shape.lineTo(X, -Z); else p2Shape.moveTo(X, -Z);
        });
        p2Shape.closePath();
        const p2Geo = new THREE.ShapeGeometry(p2Shape, 1);
        p2Geo.rotateX(-Math.PI / 2);
        p2Geo.translate(0, 0.002, 0);
        const p2Mat = new THREE.MeshBasicMaterial({ color: 0xFFFFFF, toneMapped: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
        res.mats.push(p2Mat);
        res.geoms.push(p2Geo);
        const p2Mesh = new THREE.Mesh(p2Geo, p2Mat);
        p2Mesh.renderOrder = 1;
        p2Mesh.userData.only2d = true;
        scanGroup.add(p2Mesh);
        res.scanMeshes.push(p2Mesh);
      }

      for (let pi = 0; pi < norm.parts.length; pi++) {
        const part = norm.parts[pi];
        const img = imgs[pi];
        const inter = part.interior;
        const partIs120 = isScheme120Part(part, singleSheet, levelArg);
        const topY = meters ? 0 : TABLET_SLAB;

        if (inter) {
          /* ── ручной премиум-макет: без скана ── */
          for (const poly of inter.slabs) {
            const g = extrudeW(poly, part, M_SLAB);
            g.translate(0, -M_SLAB, 0);
            const mesh = new THREE.Mesh(g, [slabTopMat, slabSideMat]);
            mesh.castShadow = true; mesh.receiveShadow = true;
            baseGroup.add(mesh); res.geoms.push(g);
          }
          const roomBuckets = [[], [], [], []];
          inter.rooms.forEach((r, idx) => { roomBuckets[idx % 4].push(r.polygon); });
          roomBuckets.forEach((polys, bi) => {
            if (!polys.length) return;
            const geo = mergeFactory(polys.map((poly) => () => flatW(poly, part, 0.006)));
            const mesh = addTo(reliefGroup, geo, roomMats[bi]);
            mesh.receiveShadow = true;
          });
          if (inter.walls.length) {
            const wgeo = mergeFactory(inter.walls.map((poly) => () => extrudeW(poly, part, M_WALL)));
            const wm = addTo(reliefGroup, wgeo, wallMatM);
            wm.castShadow = true; wm.receiveShadow = true;
          }
          const winF = [], sillF = [];
          for (const sg of inter.windows) {
            const [X1, Z1] = world(part, sg[0], sg[1]);
            const [X2, Z2] = world(part, sg[2], sg[3]);
            winF.push(() => makeBoxWorld(X1, Z1, X2, Z2, 0.2, M_WINDOW, M_SILL + 0.015));
            sillF.push(() => makeBoxWorld(X1, Z1, X2, Z2, 0.34, M_SILL, 0));
          }
          if (winF.length) { const wm = addTo(reliefGroup, mergeFactory(winF), winMat); wm.receiveShadow = true; }
          if (sillF.length) { const sm = addTo(reliefGroup, mergeFactory(sillF), sillMat); sm.receiveShadow = true; }
          const thF = [], jambF = [];
          const capLen = 0.15;
          for (const sg of inter.doors) {
            const [X1, Z1] = world(part, sg[0], sg[1]);
            const [X2, Z2] = world(part, sg[2], sg[3]);
            const L = Math.hypot(X2 - X1, Z2 - Z1);
            if (L < 1e-4) continue;
            const ux = (X2 - X1) / L, uz = (Z2 - Z1) / L;
            thF.push(() => makeBoxWorld(X1, Z1, X2, Z2, M_DOOR, 0.035, 0.002));
            jambF.push(() => makeBoxWorld(X1, Z1, X1 + ux * capLen, Z1 + uz * capLen, M_DOOR, M_WALL, 0));
            jambF.push(() => makeBoxWorld(X2 - ux * capLen, Z2 - uz * capLen, X2, Z2, M_DOOR, M_WALL, 0));
          }
          if (thF.length) addTo(reliefGroup, mergeFactory(thF), ochreMat);
          if (jambF.length) { const jm = addTo(reliefGroup, mergeFactory(jambF), ochreDarkMat); jm.castShadow = true; jm.receiveShadow = true; }
          const stF = [];
          for (const st of inter.stairs) {
            const [p0, p1, p2, p3] = st.polygon.map(([px, py]) => world(part, px, py));
            const n = st.steps;
            const mix = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
            for (let i = 0; i < n; i++) {
              const t0 = i / n, t1 = (i + 1) / n;
              const A0 = mix(p0, p3, t0), B0 = mix(p1, p2, t0), B1 = mix(p1, p2, t1), A1 = mix(p0, p3, t1);
              const h = M_STAIR * (i + 1) / n;
              stF.push(() => {
                const shape = new THREE.Shape();
                [A0, B0, B1, A1].forEach((q, k) => { if (k) shape.lineTo(q[0], -q[1]); else shape.moveTo(q[0], -q[1]); });
                shape.closePath();
                const g = new THREE.ExtrudeGeometry(shape, { depth: h, bevelEnabled: false, steps: 1, curveSegments: 1 });
                g.rotateX(-Math.PI / 2);
                return g;
              });
            }
          }
          if (stF.length) { const sm = addTo(reliefGroup, mergeFactory(stF), stairMat); sm.castShadow = true; sm.receiveShadow = true; }
        } else if (mixedManual) {
          /* ── растровая часть смешанной сборки (9104: клуб 69; 9103: высотка/север/дворец/клуб):
                белый лист на полу в общем масштабе метров, позади/под объёмными стенами;
                у 9103 из прямоугольника части вычтены только два занятых прямоугольника 120
                (rasterClips), чтобы чужие белые поля не затирали схему и стены 120 ── */
          const paperPolys = Array.isArray(part.rasterClips) && part.rasterClips.length
            ? part.rasterClips
            : [part.rasterClip || fullRect(part)];
          const pg = mergeFactory(paperPolys.map((polyPts) => () => {
            const pShape = new THREE.Shape();
            polyPts.forEach(([px, py], i) => { const [X, Z] = world(part, px, py); if (i) pShape.lineTo(X, -Z); else pShape.moveTo(X, -Z); });
            pShape.closePath();
            const g = new THREE.ShapeGeometry(pShape, 1);
            g.rotateX(-Math.PI / 2);
            g.translate(0, 0.003, 0);
            return g;
          }));
          const pm = new THREE.MeshBasicMaterial({ color: 0xFFFFFF, toneMapped: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
          res.mats.push(pm);
          res.geoms.push(pg);
          const paperMesh = new THREE.Mesh(pg, pm);
          paperMesh.renderOrder = 1;
          scanGroup.add(paperMesh);
        } else {
          /* ── авто-лист без ручной проверки: тонкое прямоугольное основание/окантовка под целый лист ── */
          const d = meters ? M_SLAB : TABLET_SLAB;
          const basePolys = singleSheet ? [fullRect(part)] : part.slabs;
          for (const poly of basePolys) {
            const g = extrudeW(poly, part, d);
            if (meters) g.translate(0, -d, 0);
            const mesh = addTo(baseGroup, g, tabletMat);
            mesh.castShadow = true; mesh.receiveShadow = true;
          }
        }

        /* подслой-скан: в 2D — всегда полный скан; в 3D — только у авто-планшетов */
        if (img) {
          const tex = new THREE.Texture(img);
          tex.colorSpace = THREE.SRGBColorSpace;
          tex.flipY = true;
          tex.anisotropy = maxAniso;
          tex.minFilter = THREE.LinearMipmapLinearFilter;
          tex.magFilter = THREE.LinearFilter;
          tex.generateMipmaps = true;
          tex.wrapS = THREE.ClampToEdgeWrapping;
          tex.wrapT = THREE.ClampToEdgeWrapping;
          tex.needsUpdate = true;
          res.textures.push(tex);
          // Одиночный лист, составной растровый и смешанный (9104) этажи: скан целиком, без обрезки
          // по автостенам; у частей с явным швом joints.md — только этот шов (rasterClip).
          // Прежние чисто ручные склейки без шва — старая маска slab.
          const overlayPolys = (compositeRaster || mixedManual)
            ? ((mixedManual && Array.isArray(part.rasterClips) && part.rasterClips.length)
              ? part.rasterClips
              : [part.rasterClip || fullRect(part)])
            : (singleSheet ? [fullRect(part)] : (part.rasterClip ? [part.rasterClip] : part.slabs));
          const overGeo = mergeFactory(overlayPolys.map((pts) => () => {
            const shape = new THREE.Shape();
            pts.forEach(([px, py], i) => {
              const [X, Z] = world(part, px, py);
              if (i) shape.lineTo(X, -Z); else shape.moveTo(X, -Z);
            });
            shape.closePath();
            const g = new THREE.ShapeGeometry(shape, 1);
            g.rotateX(-Math.PI / 2);
            const pos = g.attributes.position;
            const uv = new Float32Array(pos.count * 2);
            const rw = part.rw || part.w, rh = part.rh || part.h, rot = part.rot || 0;
            const setUv = (i, lx, ly) => {
              // локальные px повёрнутой части → исходный лист webp (u,v) → UV (tex.flipY = true)
              const [u0, v0] = toOriginal(lx, ly, rw, rh, rot);
              uv[i * 2] = u0 / rw;
              uv[i * 2 + 1] = 1 - v0 / rh;
            };
            if (meters) {
              const Wm = norm.W / U, Hm = norm.H / U;
              for (let i = 0; i < pos.count; i++) {
                const cx = pos.getX(i) + Wm / 2, cz = pos.getZ(i) + Hm / 2;
                setUv(i, ((cx * U) - part.ox) / part.s, ((cz * U) - part.oy) / part.s);
              }
            } else {
              for (let i = 0; i < pos.count; i++) {
                setUv(i, (pos.getX(i) / norm.SW + norm.W / 2 - part.ox) / part.s, (pos.getZ(i) / norm.SW + norm.H / 2 - part.oy) / part.s);
              }
            }
            g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
            return g;
          }));
          res.geoms.push(overGeo);
          const useMultiply = compositeRaster || mixedManual;
          const matOpts = useMultiply
            ? {
                map: tex,
                color: 0xFFFFFF,
                toneMapped: false,
                transparent: true,
                premultipliedAlpha: true, // требуется three.js для MultiplyBlending
                blending: THREE.MultiplyBlending,
                depthWrite: false,
                polygonOffset: true,
                polygonOffsetFactor: -3,
                polygonOffsetUnits: -3,
              }
            : {
                map: tex,
                color: inter ? 0xFFFFFF : 0xF3F6FB,
                toneMapped: false,
                polygonOffset: true,
                polygonOffsetFactor: -3,
                polygonOffsetUnits: -3,
              };
          const mat = new THREE.MeshBasicMaterial(matOpts);
          if (partIs120) {
            applyScheme120MinContrast(THREE, mat,
              img.width || img.naturalWidth || part.rw || part.w,
              img.height || img.naturalHeight || part.rh || part.h);
          }
          res.mats.push(mat);
          let oy, renderOrder;
          if (compositeRaster) {
            oy = topY + 0.03 + pi * 0.012;
            renderOrder = 2 + pi;
          } else if (mixedManual) {
            if (inter) {
              // ручные части в 2D: полный скан по явному шву поверх 2D-листа; в 3D скрыт (объёмные стены)
              oy = 0.012 + pi * 0.002;
              renderOrder = 4 + pi;
            } else {
              // клуб 69: чертёжная подложка на полу (0.005) поверх белого листа части (0.003), видна и в 3D
              oy = 0.005 + pi * 0.0003;
              renderOrder = 2 + pi;
            }
          } else {
            oy = meters ? 0.008 + pi * 0.003 : topY + 0.03 + pi * 0.012;
            renderOrder = 1 + pi;
          }
          const overlayMesh = new THREE.Mesh(overGeo, mat);
          overlayMesh.position.y = oy;
          overlayMesh.renderOrder = renderOrder;
          overlayMesh.userData.only2d = !!inter;
          scanGroup.add(overlayMesh);
          res.scanMeshes.push(overlayMesh);
        }
      }

      // Метки листа — общая collectLabels(norm): узлы сети частей, повёрнутые center, флаги uncertain/inferred.
      res.labels = collectLabels(norm);
      const group = new THREE.Group();
      group.add(baseGroup, reliefGroup, scanGroup);
      res.baseGroup = baseGroup;
      res.reliefGroup = reliefGroup;
      res.scanGroup = scanGroup;
      res.group = group;
      res.manual = meters;
      const countMeshes = (g) => { let n = 0; g.traverse((o) => { if (o.isMesh) n++; }); return n; };
      res.layers = {
        mode: compositeRaster ? 'composite-raster' : (mixedManual ? 'mixed-manual' : (meters ? 'manual' : 'single-raster')),
        base: countMeshes(baseGroup),
        relief: countMeshes(reliefGroup),
        scan: countMeshes(scanGroup),
        paper2d: mixedManual ? 1 : 0,
        manualParts: norm.parts.filter((p) => !!p.interior).length,
        rasterParts: norm.parts.filter((p) => !p.interior).length,
      };
      return res;
    } catch (e) {
      disposeLevelRes(res);
      throw e;
    }
  }

  function commitLevel(res) {
    clearLevel();
    current = res;
    scene.add(res.group);
    const b = res.bbox || { x0: -50, x1: 50, z0: -50, z1: 50 };
    const w = Math.max(1, b.x1 - b.x0), dd = Math.max(1, b.z1 - b.z0);
    const ext = Math.max(w, dd);
    const cx = (b.x0 + b.x1) / 2, cz = (b.z0 + b.z1) / 2;
    const gy = res.manual ? -M_SLAB - 0.02 : -0.12;
    res.groundY = gy;
    if (ground) ground.position.set(cx, gy, cz);
    if (paperShadow) {
      const sc = (ext * 1.32) / 138;
      paperShadow.position.set(cx, gy - 0.02, cz);
      paperShadow.scale.set(sc, sc, 1);
    }
    const sd = Math.max(PAD, ext * 0.72);
    sun.shadow.camera.left = -sd; sun.shadow.camera.right = sd;
    sun.shadow.camera.top = sd; sun.shadow.camera.bottom = -sd;
    sun.shadow.camera.far = Math.max(420, sd * 6);
    sun.shadow.camera.updateProjectionMatrix();
    const k = sd / PAD;
    sun.position.set(cx - 70 * k, 140 * k, cz + 90 * k);
    sun.target.position.set(cx, 0, cz);
    sun.target.updateMatrixWorld();
  }

  function clearLevel() {
    if (!current) return;
    disposeLevelRes(current);
    current = null;
  }

  function resize(w, h, d) {
    renderer.setPixelRatio(clamp(d, 1, 2));
    renderer.setSize(Math.max(1, w), Math.max(1, h), false);
  }

  function applyModeVisibility(is2d) {
    if (!current) return;
    if (current.reliefGroup) current.reliefGroup.visible = !is2d;
    for (const m of current.scanMeshes || []) m.visible = is2d ? true : !m.userData.only2d;
  }

  function render(fr) {
    const is2d = fr.mode === '2d';
    lastOrtho = is2d;
    applyModeVisibility(is2d);
    if (is2d) {
      sun.castShadow = false;
      ground.visible = false;
      if (paperShadow) paperShadow.visible = true;
      const aspect = fr.aspect;
      const H0 = fr.H0;
      orthoCam.left = (-H0 * aspect) / 2;
      orthoCam.right = (H0 * aspect) / 2;
      orthoCam.top = H0 / 2;
      orthoCam.bottom = -H0 / 2;
      orthoCam.near = 0.1;
      orthoCam.far = 2500;
      orthoCam.zoom = fr.zoom;
      orthoCam.position.set(fr.tx, 800, fr.tz);
      orthoCam.up.set(0, 0, -1);
      orthoCam.lookAt(fr.tx, 0, fr.tz);
      orthoCam.updateProjectionMatrix();
      orthoCam.updateMatrixWorld(true);
      renderer.render(scene, orthoCam);
      lastInfo = { triangles: renderer.info.render.triangles, calls: renderer.info.render.calls };
      return;
    }
    sun.castShadow = true;
    ground.visible = true;
    if (paperShadow) paperShadow.visible = true;
    const { view3, bbox, aspect } = fr;
    const fit = computeFit3(bbox, view3.az, view3.tilt, aspect, fr.ins);
    const D = fit.D0 / view3.zoom;
    const dir = camDir(view3.az, view3.tilt);
    camera.fov = FOV;
    camera.aspect = aspect;
    camera.near = Math.max(0.05, D * 0.02);
    camera.far = D * 12 + 1200;
    camera.position.set(view3.tx + dir[0] * D, dir[1] * D, view3.tz + dir[2] * D);
    camera.up.set(0, 1, 0);
    camera.lookAt(view3.tx, 0, view3.tz);
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld(true);
    renderer.render(scene, camera);
    lastInfo = { triangles: renderer.info.render.triangles, calls: renderer.info.render.calls };
  }

  function projectPoint(x, y, z, w, h) {
    _pv.set(x, y, z).project(lastOrtho ? orthoCam : camera);
    return { x: (_pv.x * 0.5 + 0.5) * w, y: (1 - (_pv.y * 0.5 + 0.5)) * h, z: _pv.z };
  }

  function dispose() {
    clearLevel();
    try {
      groundGeo.dispose();
      groundMat.dispose();
      slabMat.dispose();
      wallMat.dispose();
      if (paperShadow) {
        if (paperShadow.geometry) paperShadow.geometry.dispose();
        if (paperShadow.material) paperShadow.material.dispose();
      }
      if (paperShadowTex) paperShadowTex.dispose();
    } catch (e) {
      /* ignore */
    }
    try {
      scene.clear();
    } catch (e) {
      /* ignore */
    }
    try {
      renderer.dispose();
    } catch (e) {
      /* ignore */
    }
    try {
      if (renderer.forceContextLoss) renderer.forceContextLoss();
    } catch (e) {
      /* ignore */
    }
    try {
      canvas.remove();
    } catch (e) {
      /* ignore */
    }
  }

  return {
    kind: 'webgl',
    canvas,
    stats() {
      let meshes = 0;
      scene.traverse((o) => {
        if (o.isMesh && o.visible) meshes++;
      });
      return {
        triangles: lastInfo.triangles,
        calls: lastInfo.calls,
        meshes,
        geometries: renderer.info.memory.geometries,
        textures: renderer.info.memory.textures,
      };
    },
    resize,
    buildLevel,
    commitLevel,
    disposeLevel: disposeLevelRes,
    clearLevel,
    render,
    projectPoint,
    layers() {
      return current && current.layers ? { ...current.layers } : null;
    },
    dispose,
  };
}

/* ─────────────────────── контроллер просмотрщика ─────────────────────── */

export function createFloorViewer(container, opts = {}) {
  if (!container || typeof container.appendChild !== 'function') {
    throw new TypeError('createFloorViewer: нужен DOM-элемент container');
  }
  const forceFallback = !!opts.forceFallback;
  const onError = typeof opts.onError === 'function' ? opts.onError : null;
  const onReady = typeof opts.onReady === 'function' ? opts.onReady : null;
  const reducedMotion = () => {
    try {
      return typeof opts.reducedMotion === 'function' ? !!opts.reducedMotion() : false;
    } catch (e) {
      return false;
    }
  };

  try {
    const cs = window.getComputedStyle(container);
    if (cs.position === 'static') container.style.position = 'relative';
  } catch (e) {
    /* ignore */
  }

  let disposed = false;
  let requestedMode = '3d';
  let backend = null;
  let backendIsFallback = forceFallback;
  let backendPromise = null;
  let resizeObs = null;

  const size = { w: 1, h: 1, dpr: 1, aspect: 1 };
  const view3 = { az: DEFAULTS.az, tilt: DEFAULTS.tilt, zoom: DEFAULTS.zoom, tx: 0, tz: 0 };
  const view2 = { zoom: 1, tx: 0, tz: 0 };
  let insets = { top: 0, right: 0, bottom: 0, left: 0 };
  let view3Panned = false;
  let view2Panned = false;
  let bbox = null;

  let token = 0;
  let activeAbort = null;
  let currentLevel = null;
  let currentParts = 0;
  let currentManual = false;
  let labelRooms = [];
  let selectedRoom = null;
  // Последний закрытый (×) номер: приоритет коллизии на том же кадре, без активной
  // окраски и попапа; сбрасывается при любом движении камеры/смене режима/общем виде.
  let closedPriority = null;
  const labelEls = new Map();
  const labelsEl = document.createElement('div');
  labelsEl.className = 'floor-labels';
  labelsEl.style.display = 'none';
  container.appendChild(labelsEl);
  const roomPop = document.createElement('div');
  roomPop.className = 'floor-room-pop';
  roomPop.hidden = true;
  roomPop.innerHTML = '<span class="frp-name"></span><button type="button" class="frp-btn frp-from" data-room-act="from">Отсюда</button><button type="button" class="frp-btn frp-to" data-room-act="to">Сюда</button><button type="button" class="frp-close" data-room-act="close" aria-label="Закрыть">×</button>';
  labelsEl.appendChild(roomPop);
  roomPop.addEventListener('pointerdown', (ev) => ev.stopPropagation());
  roomPop.addEventListener('click', (ev) => {
    ev.stopPropagation();
    const b = ev.target.closest('[data-room-act]');
    if (!b || !selectedRoom) return;
    const act = b.dataset.roomAct;
    if (act === 'close') { selectRoom(null); return; }
    if (typeof opts.onRoomAction === 'function') {
      try { opts.onRoomAction(selectedRoom, act); } catch (e) { /* ignore */ }
    }
  });

  /** Полная очистка экранных меток: удаляем ВСЕ кнопки (roomPop всегда первый, старые кнопки идут после него). */
  function clearLabelEls() {
    for (const el of labelEls.values()) { try { el.remove(); } catch (e) { /* ignore */ } }
    labelEls.clear();
    for (const ch of Array.from(labelsEl.children)) {
      if (ch !== roomPop) { try { labelsEl.removeChild(ch); } catch (e) { /* ignore */ } }
    }
    roomPop.hidden = true;
  }

  let renderRaf = 0;
  let animRaf = 0;
  let anim = null;
  let drag = null;
  const pointers = new Map();

  /* ── режим ── */
  function effectiveMode() {
    return backendIsFallback ? '2d' : requestedMode;
  }

  /* ── fit ── */
  function insNDC() {
    const nd = insetsToNDC(insets, size.w, size.h);
    // ручной разбор в 3D: вписываем плотнее, чтобы ширина проекции была ≥80% свободной
    if (currentManual && effectiveMode() === '3d') { nd.limitX *= 1.09; nd.limitY *= 1.09; }
    return nd;
  }
  function fit2Params() {
    if (!bbox) return { tx: 0, tz: 0, H0: 100 };
    return computeFit2(bbox, size.aspect, insNDC());
  }
  function fit3Params(az, tilt) {
    if (!bbox) return { tx: 0, tz: 0, D0: 150 };
    return computeFit3(bbox, az, tilt, size.aspect, insNDC());
  }
  function fitModeInstant(m) {
    if (m === '2d') {
      const f = fit2Params();
      view2.tx = f.tx;
      view2.tz = f.tz;
      view2.zoom = 1;
      view2Panned = false;
    } else {
      const f = fit3Params(view3.az, view3.tilt);
      view3.tx = f.tx;
      view3.tz = f.tz;
      view3.zoom = 1;
      view3Panned = false;
    }
  }
  /** центр свободной области (без insets) в CSS-пикселях контейнера */
  function freeCenter() {
    return {
      x: (insets.left + (size.w - insets.right)) / 2,
      y: (insets.top + (size.h - insets.bottom)) / 2,
    };
  }
  /**
   * Масштабирование вида с якорем в центре свободной области (insets):
   * возвращает {zoom, tx, tz} — при insets=0 это обычный zoom вокруг центра кадра.
   */
  function zoomViewAt(view, kind, nz) {
    const c = freeCenter();
    if (kind === '2d') {
      const H0 = fit2Params().H0;
      const half = Math.max(size.h, 1);
      const wppOld = H0 / view.zoom / half;
      const wppNew = H0 / nz / half;
      return {
        zoom: nz,
        tx: view.tx + (wppOld - wppNew) * (c.x - size.w / 2),
        tz: view.tz + (wppOld - wppNew) * (c.y - size.h / 2),
      };
    }
    const ins = insNDC();
    const v = { az: view.az, tilt: view.tilt, zoom: view.zoom, tx: view.tx, tz: view.tz };
    const before = screenToGround3D(c.x, c.y, size, v, bbox, ins);
    v.zoom = nz;
    const after = screenToGround3D(c.x, c.y, size, v, bbox, ins);
    if (before && after) {
      return { zoom: nz, tx: view.tx + before.x - after.x, tz: view.tz + before.z - after.z };
    }
    return { zoom: nz, tx: view.tx, tz: view.tz };
  }
  /** Вписанный вид (с учётом insets) для заданного ракурса и зума; zoom масштабирует от центра свободной области. */
  function fitViewFor(kind, az, tilt, zoom) {
    if (kind === '2d') {
      const f = fit2Params();
      const base = { zoom: 1, tx: f.tx, tz: f.tz };
      return zoom === 1 ? base : zoomViewAt(base, '2d', zoom);
    }
    const f = fit3Params(az, tilt);
    const base = { az, tilt, zoom: 1, tx: f.tx, tz: f.tz };
    return zoom === 1 ? base : zoomViewAt(base, '3d', zoom);
  }

  /* ── рендер по требованию ── */
  function buildFrame() {
    if (effectiveMode() === '2d') {
      const f = fit2Params();
      return {
        mode: '2d',
        tx: view2.tx,
        tz: view2.tz,
        zoom: view2.zoom,
        H0: f.H0,
        aspect: size.aspect,
      };
    }
    return {
      mode: '3d',
      view3: { az: view3.az, tilt: view3.tilt, zoom: view3.zoom, tx: view3.tx, tz: view3.tz },
      bbox,
      aspect: size.aspect,
      ins: insNDC(),
    };
  }
  function renderNow() {
    if (disposed || !backend) return;
    if (renderRaf) {
      cancelAnimationFrame(renderRaf);
      renderRaf = 0;
    }
    if (size.w < 1 || size.h < 1) return;
    try {
      backend.render(buildFrame());
    } catch (e) {
      /* не роняем страницу из-за кадра */
    }
    updateLabels();
  }
  function requestRender() {
    if (disposed || !backend) return;
    if (anim) return; // анимация сама рендерит каждый кадр
    if (renderRaf) return;
    renderRaf = requestAnimationFrame(() => {
      renderRaf = 0;
      renderNow();
    });
  }

  /* ── анимация вида ── */
  function cancelAnim() {
    anim = null;
    if (animRaf) {
      cancelAnimationFrame(animRaf);
      animRaf = 0;
    }
  }
  function animTick(now) {
    animRaf = 0;
    if (!anim || disposed) return;
    const t = clamp((now - anim.t0) / anim.dur, 0, 1);
    const e = easeCubic(t);
    const { from, to, kind } = anim;
    if (kind === '3d') {
      view3.az = from.az + (to.az - from.az) * e;
      view3.tilt = from.tilt + (to.tilt - from.tilt) * e;
      view3.zoom = from.zoom + (to.zoom - from.zoom) * e;
      view3.tx = from.tx + (to.tx - from.tx) * e;
      view3.tz = from.tz + (to.tz - from.tz) * e;
      if (t >= 1) view3.az = normDeg(view3.az);
    } else {
      view2.zoom = from.zoom + (to.zoom - from.zoom) * e;
      view2.tx = from.tx + (to.tx - from.tx) * e;
      view2.tz = from.tz + (to.tz - from.tz) * e;
    }
    if (t >= 1) anim = null;
    renderNow();
    if (anim) animRaf = requestAnimationFrame(animTick);
  }
  function animateView(kind, to, instant = false) {
    cancelAnim();
    if (renderRaf) {
      cancelAnimationFrame(renderRaf);
      renderRaf = 0;
    }
    const from = kind === '3d'
      ? { az: view3.az, tilt: view3.tilt, zoom: view3.zoom, tx: view3.tx, tz: view3.tz }
      : { zoom: view2.zoom, tx: view2.tx, tz: view2.tz };
    const target = { ...from, ...to };
    if (instant || reducedMotion() || !backend) {
      if (kind === '3d') {
        view3.az = normDeg(target.az);
        view3.tilt = target.tilt;
        view3.zoom = target.zoom;
        view3.tx = target.tx;
        view3.tz = target.tz;
      } else {
        view2.zoom = target.zoom;
        view2.tx = target.tx;
        view2.tz = target.tz;
      }
      renderNow();
      return;
    }
    anim = { kind, from, to: target, t0: performance.now(), dur: ANIM_MS };
    animRaf = requestAnimationFrame(animTick);
  }

  /* ── жесты: zoom/pan/orbit ── */
  function zoomMax() {
    return currentManual ? ZOOM_MAX_INTERIOR : ZOOM_MAX;
  }
  function zoomAt(factor, sx, sy) {
    closedPriority = null;
    if (!bbox) return;
    const f = clamp(factor, 0.2, 5);
    if (effectiveMode() === '2d') {
      const nz = clamp(view2.zoom * f, ZOOM_MIN, ZOOM_MAX);
      if (nz === view2.zoom) return;
      const H0 = fit2Params().H0;
      const wppOld = H0 / view2.zoom / Math.max(size.h, 1);
      const wppNew = H0 / nz / Math.max(size.h, 1);
      view2.zoom = nz;
      view2.tx += (wppOld - wppNew) * (sx - size.w / 2);
      view2.tz += (wppOld - wppNew) * (sy - size.h / 2);
    } else {
      const nz = clamp(view3.zoom * f, ZOOM_MIN, zoomMax());
      if (nz === view3.zoom) return;
      const ins = insNDC();
      const before = screenToGround3D(sx, sy, size, view3, bbox, ins);
      const old = view3.zoom;
      view3.zoom = nz;
      const after = screenToGround3D(sx, sy, size, view3, bbox, ins);
      view3.zoom = old;
      view3.zoom = nz;
      if (before && after) {
        view3.tx += before.x - after.x;
        view3.tz += before.z - after.z;
        if (before.x !== after.x || before.z !== after.z) view3Panned = true;
      }
    }
    if (effectiveMode() === '2d') view2Panned = true;
    requestRender();
  }

  function panByPixels(dx, dy) {
    if (!bbox) return;
    closedPriority = null;
    if (effectiveMode() === '2d') {
      const H0 = fit2Params().H0;
      const wpp = H0 / view2.zoom / Math.max(size.h, 1);
      view2.tx -= dx * wpp;
      view2.tz -= dy * wpp;
      view2Panned = true;
    } else {
      const fit = fit3Params(view3.az, view3.tilt);
      const D = fit.D0 / view3.zoom;
      const wpp = (2 * D * Math.tan((FOV * DEG) / 2)) / Math.max(size.h, 1);
      const az = view3.az * DEG;
      const rx = Math.cos(az);
      const rz = -Math.sin(az);
      const fx = -Math.sin(az);
      const fz = -Math.cos(az);
      view3.tx -= dx * wpp * rx;
      view3.tz -= dx * wpp * rz;
      const k = wpp / Math.max(Math.sin(view3.tilt * DEG), 0.2);
      view3.tx += dy * k * fx;
      view3.tz += dy * k * fz;
      view3Panned = true;
    }
    requestRender();
  }

  function orbitByPixels(dx, dy) {
    closedPriority = null;
    view3.az = normDeg(view3.az - dx * 0.32);
    view3.tilt = clamp(view3.tilt - dy * 0.26, TILT_MIN, TILT_MAX);
    requestRender();
  }

  /* ── события указателя / колеса ── */
  function setCursor(grab) {
    if (backend && backend.canvas) backend.canvas.style.cursor = grab ? 'grabbing' : 'grab';
  }
  function eventPos(e) {
    const r = container.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  }
  function onPointerDown(e) {
    if (disposed) return;
    if (selectedRoom && backend && e.target === backend.canvas) selectRoom(null);
    if (e.pointerType === 'mouse' && e.button !== 0 && e.button !== 2) return;
    try {
      container.setPointerCapture(e.pointerId);
    } catch (err) {
      /* ignore */
    }
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    cancelAnim();
    if (pointers.size === 1) {
      const isPan = e.button === 2 || e.shiftKey || effectiveMode() === '2d';
      drag = { mode: isPan ? 'pan' : 'orbit' };
      setCursor(true);
    } else {
      drag = null;
    }
    e.preventDefault();
  }
  function onPointerMove(e) {
    if (disposed) return;
    const p = pointers.get(e.pointerId);
    if (!p) return;
    const px = p.x;
    const py = p.y;
    p.x = e.clientX;
    p.y = e.clientY;
    if (pointers.size === 1) {
      const dx = p.x - px;
      const dy = p.y - py;
      if (!dx && !dy) return;
      if (drag && drag.mode === 'orbit' && effectiveMode() === '3d') orbitByPixels(dx, dy);
      else panByPixels(dx, dy);
    } else if (pointers.size >= 2) {
      const arr = [...pointers.values()];
      const other = arr[0] === p ? arr[1] : arr[0];
      if (!other) return;
      const prevMidX = (px + other.x) / 2;
      const prevMidY = (py + other.y) / 2;
      const midX = (p.x + other.x) / 2;
      const midY = (p.y + other.y) / 2;
      const prevD = Math.hypot(px - other.x, py - other.y);
      const newD = Math.hypot(p.x - other.x, p.y - other.y);
      const r = container.getBoundingClientRect();
      if (midX !== prevMidX || midY !== prevMidY) panByPixels(midX - prevMidX, midY - prevMidY);
      if (prevD > 12 && newD > 12) zoomAt(newD / prevD, midX - r.left, midY - r.top);
    }
    e.preventDefault();
  }
  function endPointer(e) {
    if (!pointers.has(e.pointerId)) return;
    pointers.delete(e.pointerId);
    try {
      container.releasePointerCapture(e.pointerId);
    } catch (err) {
      /* ignore */
    }
    if (pointers.size === 0) {
      drag = null;
      setCursor(false);
    } else if (pointers.size === 1) {
      drag = { mode: 'pan' };
    }
  }
  function onWheel(e) {
    if (disposed) return;
    e.preventDefault();
    cancelAnim();
    let dy = e.deltaY;
    if (e.deltaMode === 1) dy *= 16;
    else if (e.deltaMode === 2) dy *= 400;
    dy = clamp(dy, -260, 260);
    const factor = Math.exp(-dy * (e.ctrlKey ? 0.008 : 0.0016));
    const pos = eventPos(e);
    zoomAt(factor, pos.x, pos.y);
  }
  function onContextMenu(e) {
    e.preventDefault();
  }

  container.addEventListener('pointerdown', onPointerDown);
  container.addEventListener('pointermove', onPointerMove);
  container.addEventListener('pointerup', endPointer);
  container.addEventListener('pointercancel', endPointer);
  container.addEventListener('lostpointercapture', endPointer);
  container.addEventListener('wheel', onWheel, { passive: false });
  container.addEventListener('contextmenu', onContextMenu);

  /* ── размеры ── */
  function measure() {
    if (disposed) return;
    let w = 1;
    let h = 1;
    try {
      const r = container.getBoundingClientRect();
      w = Math.max(1, Math.round(r.width));
      h = Math.max(1, Math.round(r.height));
    } catch (e) {
      /* ignore */
    }
    const dpr = clamp((typeof window !== 'undefined' && window.devicePixelRatio) || 1, 1, 2);
    if (w === size.w && h === size.h && dpr === size.dpr) return;
    size.w = w;
    size.h = h;
    size.dpr = dpr;
    size.aspect = w / h;
    // свободная область изменилась из-за аспекта — пересчитать вписанный центр, если не панорамировали
    if (bbox) {
      if (!view3Panned && Math.abs(view3.zoom - 1) < 1e-6) {
        const f = fit3Params(view3.az, view3.tilt);
        view3.tx = f.tx;
        view3.tz = f.tz;
      }
      if (!view2Panned && Math.abs(view2.zoom - 1) < 1e-6) {
        const f2 = fit2Params();
        view2.tx = f2.tx;
        view2.tz = f2.tz;
      }
    }
    if (backend) {
      try {
        backend.resize(w, h, dpr);
      } catch (e) {
        /* ignore */
      }
    }
    requestRender();
  }
  function onWindowResize() {
    measure();
  }
  try {
    if (typeof ResizeObserver !== 'undefined') {
      resizeObs = new ResizeObserver(() => measure());
      resizeObs.observe(container);
    }
  } catch (e) {
    resizeObs = null;
  }
  window.addEventListener('resize', onWindowResize, { passive: true });
  measure();

  /* ── backend ── */
  function applyBackendSize() {
    if (!backend) return;
    try {
      backend.resize(size.w, size.h, size.dpr);
    } catch (e) {
      /* ignore */
    }
  }
  function useFallback() {
    if (disposed) return;
    if (backend && backend.kind === 'canvas') {
      backendIsFallback = true;
      return;
    }
    if (backend && backend.kind === 'webgl') {
      try {
        backend.dispose();
      } catch (e) {
        /* ignore */
      }
      backend = null;
    }
    try {
      backend = createCanvasBackend(container);
    } catch (e) {
      backend = null;
      return;
    }
    backendIsFallback = true;
    applyBackendSize();
    measure();
    if (currentLevel) requestRender();
  }
  function ensureBackend() {
    if (backendPromise) return backendPromise;
    if (forceFallback || !isFloorWebGLSupported()) {
      backendIsFallback = true;
      try {
        backend = createCanvasBackend(container);
      } catch (e) {
        backend = null;
      }
      applyBackendSize();
      backendPromise = Promise.resolve();
      return backendPromise;
    }
    backendPromise = (async () => {
      try {
        const mod = await import(THREE_URL);
        if (disposed) return;
        if (!mod || typeof mod.WebGLRenderer !== 'function') throw new Error('three.js module unavailable');
        if (!isFloorWebGLSupported()) throw new Error('WebGL unavailable');
        const b = createWebGLBackend(mod, container);
        backend = b;
        backendIsFallback = false;
        applyBackendSize();
        measure();
        requestRender();
      } catch (e) {
        if (disposed) return;
        useFallback();
      }
    })();
    return backendPromise;
  }
  if (forceFallback || !isFloorWebGLSupported()) {
    backendIsFallback = true;
    try {
      backend = createCanvasBackend(container);
    } catch (e) {
      backend = null;
    }
    applyBackendSize();
    backendPromise = Promise.resolve();
  } else {
    backendPromise = null;
    ensureBackend();
  }

  /* ── загрузка этажа ── */
  function reportError(code, message) {
    const err = { code, message };
    if (onError) {
      try {
        onError(err);
      } catch (e) {
        /* ignore */
      }
    }
    return { ok: false, error: err };
  }

  async function loadLevel(level, loadOpts = {}) {
    if (disposed) return { ok: false, superseded: true };
    const myToken = ++token;
    cancelAnim();

    /* отменяем предыдущую загрузку (картинку и signal) */
    const ctrl = new AbortController();
    if (activeAbort) {
      try {
        activeAbort.abort();
      } catch (e) {
        /* ignore */
      }
    }
    activeAbort = ctrl;
    const extSignal = loadOpts && loadOpts.signal;
    const onExtAbort = () => {
      try {
        ctrl.abort();
      } catch (e) {
        /* ignore */
      }
    };
    if (extSignal) {
      if (extSignal.aborted) onExtAbort();
      else extSignal.addEventListener('abort', onExtAbort, { once: true });
    }
    const cleanup = () => {
      if (extSignal) extSignal.removeEventListener('abort', onExtAbort);
      if (activeAbort === ctrl) activeAbort = null;
    };
    const stale = () => disposed || myToken !== token;
    const superseded = () => ({ ok: false, superseded: true });
    const fail = (code, message) => {
      if (stale()) return superseded();
      return reportError(code, message);
    };

    try {
      const normalized = normalizeLevel(level);
      if (normalized.error) return fail(normalized.error.code, normalized.error.message);
      const norm = normalized.norm;
      const urls = normalized.urls;
      if (stale() || ctrl.signal.aborted) return superseded();
      // Лист 120: параллельно с картинками читаем реальный SVG (data-* печатных подписей)
      // для привязки 2D-оверлея; при недоступности остаётся прежний запасной путь.
      const acadP = fetchScheme120Academic(norm, urls, ctrl.signal).catch(() => null);

      await ensureBackend();
      if (stale() || ctrl.signal.aborted) return superseded();
      if (!backend) return fail('RENDER_FAILED', 'Не удалось инициализировать просмотр этажа');

      let imgs;
      try {
        imgs = await Promise.all(urls.map((u, i) => loadImage(u, ctrl.signal, norm.parts[i] && norm.parts[i].rw, norm.parts[i] && norm.parts[i].rh)));
      } catch (e) {
        if (stale() || ctrl.signal.aborted || (e && e.aborted)) return superseded();
        return fail('IMAGE_LOAD_FAILED', 'Не удалось загрузить подслой этажа');
      }
      if (stale() || ctrl.signal.aborted) return superseded();

      norm.bbox = computeBBox(norm);

      let built;
      try {
        built = backend.buildLevel(norm, imgs, level);
      } catch (e) {
        try { console.warn('floor3d buildLevel:', e); } catch (e2) { /* ignore */ }
        return fail('INVALID_LEVEL', 'Не удалось построить геометрию этажа');
      }
      if (stale() || ctrl.signal.aborted) {
        try {
          backend.disposeLevel(built);
        } catch (e) {
          /* ignore */
        }
        return superseded();
      }

      let acadMap = null;
      try {
        acadMap = await acadP;
      } catch (e) {
        acadMap = null;
      }
      if (stale() || ctrl.signal.aborted) {
        try {
          backend.disposeLevel(built);
        } catch (e) {
          /* ignore */
        }
        return superseded();
      }
      if (acadMap && acadMap.size && built && Array.isArray(built.labels)) {
        applyScheme120Academic(built.labels, norm, acadMap);
      }
      if (built && typeof built === 'object') built.bbox = norm.bbox;
      backend.commitLevel(built);
      bbox = norm.bbox;
      const manual = !!normalized.manual;
      const wasManual = currentManual;
      currentManual = manual;
      labelRooms = (built && Array.isArray(built.labels)) ? built.labels : [];
      selectedRoom = null;
      closedPriority = null;
      clearLabelEls();
      if (manual) {
        view3.az = MANUAL_VIEW.az;
        view3.tilt = MANUAL_VIEW.tilt;
      } else if (wasManual) {
        view3.az = DEFAULTS.az;
        view3.tilt = DEFAULTS.tilt;
      }
      currentLevel = {
        id: level.id,
        width: norm.W,
        height: norm.H,
        walls: normalized.counts.walls,
        slabs: normalized.counts.slabs,
        manual,
        rooms: labelRooms.length,
        manualParts: normalized.counts.manualParts || 0,
      };
      currentParts = normalized.counts.parts;
      // оба вида — на вписанный этаж (с учётом текущих insets), чтобы переключение 3D↔2D стартовало с fit
      view3.zoom = 1;
      view2.zoom = 1;
      const f3 = fit3Params(view3.az, view3.tilt);
      view3.tx = f3.tx;
      view3.tz = f3.tz;
      const f2 = fit2Params();
      view2.tx = f2.tx;
      view2.tz = f2.tz;
      view3Panned = false;
      view2Panned = false;
      renderNow();
      if (onReady) {
        try {
          onReady({ ...currentLevel });
        } catch (e) {
          /* ignore */
        }
      }
      return { ok: true };
    } finally {
      cleanup();
    }
  }

  function getStats() {
    const st = backend && backend.stats ? backend.stats() : { triangles: 0, calls: 0, meshes: 0, geometries: 0, textures: 0 };
    return {
      ...st,
      fallback: !!backendIsFallback,
      mode: effectiveMode(),
      layers: backend && typeof backend.layers === 'function' ? backend.layers() : null,
      insets: { ...insets },
      manual: !!currentManual,
      roomLabels: labelRooms.length,
      level: currentLevel ? { ...currentLevel, parts: currentParts } : null,
    };
  }

  function clear() {
    if (disposed) return;
    token++;
    cancelAnim();
    currentParts = 0;
    if (activeAbort) {
      try {
        activeAbort.abort();
      } catch (e) {
        /* ignore */
      }
      activeAbort = null;
    }
    currentLevel = null;
    bbox = null;
    labelRooms = [];
    selectedRoom = null;
    closedPriority = null;
    clearLabelEls();
    updateLabels();
    if (backend) {
      try {
        backend.clearLevel();
      } catch (e) {
        /* ignore */
      }
    }
    renderNow();
  }

  /* ── экранные метки комнат (прямые, без наклона, с прореживанием; якорь — projectPoint) ── */
  function updateLabels() {
    if (!labelsEl) return;
    // метки работают и в WebGL (2D/3D), и в Canvas2D-fallback: оба backend дают projectPoint
    const ok = labelRooms.length && backend && typeof backend.projectPoint === 'function' && bbox;
    if (!ok) { labelsEl.style.display = 'none'; return; }
    labelsEl.style.display = 'block';
    const w = size.w, h = size.h;
    const cx = (bbox.x0 + bbox.x1) / 2, cz = (bbox.z0 + bbox.z1) / 2;
    const c0 = backend.projectPoint(cx, 0, cz, w, h);
    const c1 = backend.projectPoint(cx + 1, 0, cz, w, h);
    const k = c0 && c1 ? Math.hypot(c1.x - c0.x, c1.y - c0.y) : 0; // CSS-пикселей на единицу мира
    const items = [];
    const spare = [];
    const selRef = selectedRoom;
    const modeNow = effectiveMode();
    const is2d = modeNow === '2d';
    const curZoom = is2d ? (view2.zoom || 1) : (view3.zoom || 1);
    // Последний закрытый номер: приоритет коллизии только на том же кадре (не на общем виде,
    // не после выбора другого номера и не при смене камеры/режима).
    if (closedPriority && (selectedRoom || !(curZoom > 1.02))) closedPriority = null;
    const priRef = closedPriority ? closedPriority.ref : null;
    const sameRef = (ref, r) => !!ref && !r.uncertain && (r.id ? String(r.id) === String(ref) : r.name === ref);
    const isRoomRef = (r) => sameRef(selRef, r);
    const isPriRef = (r) => sameRef(priRef, r);
    for (const r of labelRooms) {
      const disp = roomDisplay(r);
      if (!disp) continue;
      const isActive = disp.interactive && isRoomRef(r);
      const isPriority = !isActive && disp.interactive && isPriRef(r);
      // Лист 120 (сам лист и южная часть 9103): «?» не выводим нигде.
      if (r.scheme120 && !disp.interactive) continue;
      // 2D листа 120: оверлей привязан к напечатанной подписи из 120.svg (data-x/y/size).
      // Читаемый номер (≥12 px) — прозрачная кнопка-область поверх него без второго видимого
      // текста; мелкий — одиночная компактная непрозрачная метка ровно на нём. 3D — как раньше.
      const acad = is2d && r.scheme120 && r.academic ? r.academic : null;
      if (is2d && r.scheme120 && !acad) {
        // запасной путь, если SVG не разобран: прежнее правило приближения от центра комнаты
        if (!scheme120LabelVisible(curZoom, k > 0 ? r.size * k : 0, modeNow, isActive)) continue;
      }
      const pr = backend.projectPoint(acad ? acad.x : r.x, r.y != null ? r.y : 0.05, acad ? acad.z : r.z, w, h);
      if (!pr || pr.z < -1 || pr.z > 1) continue;
      // опора вне кадра — не «прибиваем» плашку к краю: скрываем до возвращения опоры в кадр
      if (pr.x < 0 || pr.x > w || pr.y < 0 || pr.y > h) continue;
      let wl, lh;
      let hotspot = false;
      let small = false;
      let near120 = false;
      if (acad) {
        const printPx = acad.size * k; // высота напечатанного номера на экране, CSS px
        if (scheme120LabelMode(printPx) === 'hotspot') {
          hotspot = true;
          wl = Math.max(24, Math.round(acad.w * k + 2));
          lh = Math.max(24, Math.round(printPx + 2));
        } else {
          small = true;
          wl = disp.text.length * 7.2 + 12;
          lh = 17;
        }
      } else {
        near120 = is2d && r.scheme120;
        wl = near120 ? Math.max(34, disp.text.length * 7.6 + 18) : disp.text.length * 7.2 + 12;
        lh = near120 ? 24 : 17;
      }
      if (!isActive && !isPriority) {
        if (pr.x < insets.left - 24 || pr.x > w - insets.right + 24 || pr.y < insets.top - 24 || pr.y > h - insets.bottom + 24) continue;
        // прежнее правило размера для 3D и прочих листов; 2D 120 с разобранным SVG показывает
        // все подписи (hotspot/компактная метка) с прореживанием по коллизиям ниже.
        if (!acad && k > 0 && r.size * k < 13) {
          spare.push({ r, disp, x: pr.x, y: pr.y, w: wl, h: lh, active: false, priority: false, hotspot: false, small: false, near120 });
          continue;
        }
      }
      items.push({ r, disp, x: pr.x, y: pr.y, w: wl, h: lh, active: isActive, priority: isPriority, hotspot, small, near120 });
    }
    if (items.length < 4 && spare.length) {
      spare.sort((a, b) => (a.r.uncertain ? 1 : 0) - (b.r.uncertain ? 1 : 0) || b.r.size - a.r.size || a.r.name.localeCompare(b.r.name, 'ru'));
      for (const it of spare) { if (items.length >= 4) break; items.push(it); }
    }
    const rank = (it) => (it.active ? 0 : it.priority ? 1 : 2);
    items.sort((a, b) => {
      const d = rank(a) - rank(b);
      if (d) return d;
      return ((a.r.uncertain ? 1 : 0) - (b.r.uncertain ? 1 : 0)) || b.r.size - a.r.size || a.r.name.localeCompare(b.r.name, 'ru');
    });
    const placed = [];
    const live = new Set();
    let activeItem = null;
    let activePopupBox = null;
    const popupBoxFor = (ai) => {
      const pw = roomPop.offsetWidth || 200, ph = roomPop.offsetHeight || 30;
      const ax = ai.px + ai.it.w / 2;
      const minX = insets.left + 6, maxX = w - insets.right - pw - 6;
      const minY = insets.top + 6, maxY = h - insets.bottom - ph - 6;
      let left = clamp(ax - pw / 2, Math.min(minX, maxX), Math.max(minX, maxX));
      let top = ai.py - ph - 8;
      if (top < minY) top = ai.py + ai.it.h + 8;
      top = clamp(top, Math.min(minY, maxY), Math.max(minY, maxY));
      return { left: Math.round(left), top: Math.round(top), w: pw, h: ph };
    };
    for (const it of items) {
      const rc = { x0: it.x - it.w / 2 - 2, y0: it.y - it.h / 2 - 2, x1: it.x + it.w / 2 + 2, y1: it.y + it.h / 2 + 2 };
      // Активная и последняя закрытая метки не отбрасываются прореживанием; остальные — по коллизиям
      // (включая зарезервированную область попапа активного номера).
      if (!it.active && !it.priority && placed.some((p) => !(rc.x1 < p.x0 || rc.x0 > p.x1 || rc.y1 < p.y0 || rc.y0 > p.y1))) continue;
      placed.push(rc);
      let el = labelEls.get(it.r.key);
      const wantButton = it.disp.interactive;
      if (el && ((el.tagName === 'BUTTON') !== wantButton)) {
        try { el.remove(); } catch (e) { /* ignore */ }
        labelEls.delete(it.r.key);
        el = null;
      }
      if (!el) {
        if (wantButton) {
          el = document.createElement('button');
          el.type = 'button';
          el.className = 'floor-room-lbl';
          el.addEventListener('pointerdown', (ev) => ev.stopPropagation());
          el.addEventListener('click', (ev) => {
            ev.stopPropagation();
            const cur = labelRooms.find((x) => x.key === it.r.key) || it.r;
            if (cur.uncertain) return; // «?» не интерактивна и не строит маршрут
            const ref = cur.id || cur.name;
            showRoom(ref);
            if (typeof opts.onRoomSelect === 'function') {
              try { opts.onRoomSelect(ref); } catch (e) { /* ignore */ }
            }
          });
        } else {
          // uncertain: неинтерактивная серая «?» с доступным текстом «Номер не подтверждён»
          el = document.createElement('span');
          el.className = 'floor-room-lbl is-uncertain';
          el.setAttribute('role', 'img');
        }
        labelsEl.appendChild(el);
        labelEls.set(it.r.key, el);
      }
      if (wantButton) {
        if (it.hotspot) {
          // доступный текст без второго видимого номера поверх напечатанной подписи
          if (!el.firstChild || !el.firstChild.classList || !el.firstChild.classList.contains('frl-sr')) {
            el.innerHTML = '<span class="frl-sr"></span>';
          }
          el.firstChild.textContent = it.disp.text;
        } else {
          el.textContent = it.disp.text;
        }
        el.className = `floor-room-lbl${it.active ? ' is-active' : ''}${it.priority ? ' is-priority' : ''}${it.disp.inferred ? ' is-inferred' : ''}${it.hotspot ? ' is-hotspot' : ''}${it.small ? ' is-small' : ''}${it.near120 ? ' is-near' : ''}`;
        el.setAttribute('aria-label', it.disp.ariaLabel);
        if (it.disp.title) el.setAttribute('title', it.disp.title); else el.removeAttribute('title');
        const tint = it.disp.inferred && !it.active;
        el.style.color = tint ? '#66758E' : '';
        el.style.background = tint ? 'rgba(244,247,251,.9)' : '';
        el.style.borderColor = tint ? 'rgba(28,45,78,.18)' : '';
        el.style.width = it.hotspot ? `${it.w}px` : '';
        el.style.height = it.hotspot ? `${it.h}px` : '';
        el.style.pointerEvents = '';
        el.style.cursor = '';
      } else {
        el.textContent = it.disp.text;
        // uncertain (прочие листы): неинтерактивная серая «?», доступный текст «Номер не подтверждён»
        el.className = 'floor-room-lbl is-uncertain';
        el.setAttribute('aria-label', it.disp.ariaLabel);
        el.setAttribute('title', it.disp.title || it.disp.ariaLabel);
        el.style.color = '#6B7689';
        el.style.background = 'rgba(236,240,246,.92)';
        el.style.borderColor = 'rgba(107,118,137,.5)';
        el.style.width = '';
        el.style.height = '';
        el.style.pointerEvents = 'none';
        el.style.cursor = 'default';
      }
      el.style.display = 'block';
      el.style.left = `${Math.round(it.x - it.w / 2)}px`;
      el.style.top = `${Math.round(it.y - it.h / 2)}px`;
      live.add(el);
      if (it.active) {
        activeItem = { it, px: Math.round(it.x - it.w / 2), py: Math.round(it.y - it.h / 2) };
        // Попап показываем до расчёта коллизий остальных меток: соседние метки под ним не
        // выводятся и не кликабельны, пока он открыт; сам попап стоит над активной меткой.
        const nm = roomPop.querySelector('.frp-name');
        if (nm) nm.textContent = it.disp.text;
        roomPop.hidden = false;
        activePopupBox = popupBoxFor(activeItem);
        placed.push({
          x0: activePopupBox.left - 4, y0: activePopupBox.top - 4,
          x1: activePopupBox.left + activePopupBox.w + 4, y1: activePopupBox.top + activePopupBox.h + 4,
        });
      }
    }
    for (const [, el] of labelEls) if (!live.has(el)) el.style.display = 'none';
    // приоритетная плашка выбранной аудитории с действиями «Отсюда» / «Сюда»
    if (activeItem && selectedRoom && activePopupBox) {
      roomPop.style.left = `${activePopupBox.left}px`;
      roomPop.style.top = `${activePopupBox.top}px`;
    } else {
      roomPop.hidden = true;
    }
  }

  /** Выбор аудитории (без смены камеры): подсветка номера и приоритетная плашка с «Отсюда» / «Сюда». */
  function matchRoom(ref) {
    if (ref == null) return null;
    const key = String(ref).trim();
    if (!key) return null;
    // «?» (uncertain) не выбирается и не ведёт маршрут; inferred выбирается по id/имени без «≈»
    const byId = labelRooms.find((r) => !r.uncertain && r.id && String(r.id) === key);
    if (byId) return byId;
    const low = key.replace(/^≈\s*/, '').toLowerCase();
    const byName = labelRooms.filter((r) => !r.uncertain && r.name.toLowerCase() === low);
    // имя без id — только если однозначно (не подменять 420↔420ю и не искать по глобальному списку)
    return byName.length === 1 ? byName[0] : null;
  }
  /** Выбор номера на плане по точной ссылке (id узла сети; суффиксы ю/л сохраняются). */
  function selectRoom(ref) {
    if (disposed || !labelRooms.length) return { ok: false };
    if (ref == null) {
      // Закрытие (×/клик мимо): последний выбранный номер остаётся приоритетом коллизии
      // на этом же кадре, но без активной окраски и попапа; камера/режим сбросят приоритет.
      if (selectedRoom) closedPriority = { ref: selectedRoom };
      selectedRoom = null;
      updateLabels();
      return { ok: true, name: null };
    }
    const hit = matchRoom(ref);
    if (!hit) { selectedRoom = null; closedPriority = null; updateLabels(); return { ok: false }; }
    selectedRoom = hit.id || hit.name;
    closedPriority = null;
    updateLabels();
    return { ok: true, name: hit.name, id: hit.id || null };
  }
  /** Обобщённый «показать»: крупный вид на аудиторию по точному id/имени из netRooms (без глобального поиска). */
  function showRoom(ref) {
    if (disposed || !bbox) return { ok: false };
    const hit = matchRoom(ref);
    if (!hit) return { ok: false };
    selectedRoom = hit.id || hit.name;
    closedPriority = null;
    const bw = Math.max(1, bbox.x1 - bbox.x0);
    const targetVisible = Math.max(17, hit.size * 6.2);
    const z = clamp((bw * 0.9) / targetVisible, 2.2, 14);
    if (effectiveMode() === '2d') {
      view2.tx = hit.x; view2.tz = hit.z; view2.zoom = clamp(z, 1.5, ZOOM_MAX); view2Panned = true;
      animateView('2d', { tx: hit.x, tz: hit.z, zoom: view2.zoom });
      updateLabels();
    } else {
      view3Panned = true;
      animateView('3d', { tx: hit.x, tz: hit.z, zoom: z });
    }
    return { ok: true, name: hit.name, id: hit.id || null, zoom: Math.round(z * 100) / 100 };
  }
  function getRooms() {
    // «?» (uncertain) и пустые имена в список выбора/маршрутов не попадают;
    // inferred показывается с «≈»; id — реальный id узла сети.
    return labelRooms.filter((r) => !r.uncertain && r.name && r.name.trim() !== '?').map((r) => {
      const disp = roomDisplay(r);
      return { id: r.id || r.name, name: disp ? disp.text : r.name, sheet: r.sheet || null };
    });
  }
  function getSelectedRoom() {
    return selectedRoom;
  }

  /* ── публичные методы вида ── */
  function setMode(m) {
    if (disposed || (m !== '3d' && m !== '2d')) return;
    const before = effectiveMode();
    requestedMode = m;
    const after = effectiveMode();
    if (before === after) return;
    closedPriority = null;
    cancelAnim();
    fitModeInstant(after);
    renderNow();
  }
  function getMode() {
    return effectiveMode();
  }
  function setAzimuth(deg) {
    if (disposed) return;
    closedPriority = null;
    const v = toNum(deg);
    if (!Number.isFinite(v) || effectiveMode() !== '3d') return;
    animateView('3d', { az: view3.az + shortestDelta(view3.az, v) });
  }
  function setTilt(deg) {
    if (disposed) return;
    closedPriority = null;
    const v = toNum(deg);
    if (!Number.isFinite(v) || effectiveMode() !== '3d') return;
    animateView('3d', { tilt: clamp(v, TILT_MIN, TILT_MAX) });
  }
  function orbitBy(dAz, dTilt) {
    if (disposed || effectiveMode() !== '3d') return;
    closedPriority = null;
    const a = toNum(dAz);
    const t = toNum(dTilt);
    const to = {};
    if (Number.isFinite(a)) to.az = view3.az + a;
    if (Number.isFinite(t)) to.tilt = clamp(view3.tilt + t, TILT_MIN, TILT_MAX);
    if (!Object.keys(to).length) return;
    animateView('3d', to);
  }
  function zoomBy(f) {
    if (disposed) return;
    closedPriority = null;
    const v = toNum(f);
    if (!(v > 0) || !Number.isFinite(v)) return;
    if (effectiveMode() === '2d') {
      const nz = clamp(view2.zoom * v, ZOOM_MIN, ZOOM_MAX);
      if (nz === view2.zoom) return;
      const zv = zoomViewAt({ zoom: view2.zoom, tx: view2.tx, tz: view2.tz }, '2d', nz);
      animateView('2d', zv);
    } else {
      const nz = clamp(view3.zoom * v, ZOOM_MIN, zoomMax());
      if (nz === view3.zoom) return;
      const zv = zoomViewAt(
        { az: view3.az, tilt: view3.tilt, zoom: view3.zoom, tx: view3.tx, tz: view3.tz },
        '3d',
        nz
      );
      animateView('3d', { zoom: zv.zoom, tx: zv.tx, tz: zv.tz });
    }
  }
  function fit() {
    if (disposed) return;
    closedPriority = null;
    if (effectiveMode() === '2d') {
      const f = fitViewFor('2d', 0, 90, 1);
      view2Panned = false;
      animateView('2d', { tx: f.tx, tz: f.tz, zoom: 1 });
    } else {
      const f = fitViewFor('3d', view3.az, view3.tilt, 1);
      view3Panned = false;
      animateView('3d', { tx: f.tx, tz: f.tz, zoom: 1 });
    }
  }
  function resetView() {
    if (disposed) return;
    closedPriority = null;
    if (effectiveMode() === '2d') {
      const f = fitViewFor('2d', 0, 90, 1);
      view2Panned = false;
      animateView('2d', { tx: f.tx, tz: f.tz, zoom: 1 });
    } else {
      const base = currentManual ? MANUAL_VIEW : DEFAULTS;
      const f = fitViewFor('3d', base.az, base.tilt, 1);
      view3Panned = false;
      animateView('3d', {
        az: view3.az + shortestDelta(view3.az, base.az),
        tilt: base.tilt,
        zoom: 1,
        tx: f.tx,
        tz: f.tz,
      });
    }
  }
  /**
   * Безопасные поля контейнера (px): {top,right,bottom,left}. fit() и стартовый вид вписывают
   * плиту в свободный прямоугольник; pan/zoom/pinch работают по всему контейнеру.
   */
  function setInsets(v) {
    if (disposed) return;
    closedPriority = null;
    const next = sanitizeInsets(v);
    insets = next;
    if (bbox) {
      if (!view3Panned && Math.abs(view3.zoom - 1) < 1e-6) {
        const f = fit3Params(view3.az, view3.tilt);
        view3.tx = f.tx;
        view3.tz = f.tz;
      }
      if (!view2Panned && Math.abs(view2.zoom - 1) < 1e-6) {
        const f2 = fit2Params();
        view2.tx = f2.tx;
        view2.tz = f2.tz;
      }
    }
    cancelAnim();
    renderNow();
  }
  function getView() {
    if (effectiveMode() === '2d') return { az: 0, tilt: 90, zoom: view2.zoom };
    return { az: normDeg(view3.az), tilt: view3.tilt, zoom: view3.zoom };
  }
  function setView(v) {
    if (disposed || !v || typeof v !== 'object') return;
    closedPriority = null;
    const zoom = toNum(v.zoom);
    const hasZoom = Number.isFinite(zoom) && zoom > 0;
    if (effectiveMode() === '2d') {
      if (!hasZoom) return;
      const nz = clamp(zoom, ZOOM_MIN, ZOOM_MAX);
      const to = { zoom: nz };
      if (!view2Panned && nz !== 1) {
        const f = fitViewFor('2d', 0, 90, nz);
        to.tx = f.tx;
        to.tz = f.tz;
      }
      animateView('2d', to);
      return;
    }
    const to = {};
    const az = toNum(v.az);
    if (Number.isFinite(az)) to.az = view3.az + shortestDelta(view3.az, az);
    const tilt = toNum(v.tilt);
    if (Number.isFinite(tilt)) to.tilt = clamp(tilt, TILT_MIN, TILT_MAX);
    if (hasZoom) to.zoom = clamp(zoom, ZOOM_MIN, zoomMax());
    if (!Object.keys(to).length) return;
    // если пользователь не панорамировал — доводим цель до вписанного центра под новый ракурс/зум
    if (!view3Panned) {
      const nAz = to.az !== undefined ? normDeg(to.az) : view3.az;
      const nTilt = to.tilt !== undefined ? to.tilt : view3.tilt;
      const nZoom = to.zoom !== undefined ? to.zoom : view3.zoom;
      if (to.az !== undefined || to.tilt !== undefined || nZoom === 1) {
        const f = fitViewFor('3d', nAz, nTilt, nZoom);
        to.tx = f.tx;
        to.tz = f.tz;
      }
    }
    animateView('3d', to);
  }
  function resize() {
    if (disposed) return;
    measure();
    requestRender();
  }
  function isFallback() {
    return !!backendIsFallback;
  }
  function dispose() {
    if (disposed) return;
    disposed = true;
    token++;
    cancelAnim();
    if (renderRaf) {
      cancelAnimationFrame(renderRaf);
      renderRaf = 0;
    }
    if (activeAbort) {
      try {
        activeAbort.abort();
      } catch (e) {
        /* ignore */
      }
      activeAbort = null;
    }
    pointers.clear();
    drag = null;
    try {
      container.removeEventListener('pointerdown', onPointerDown);
      container.removeEventListener('pointermove', onPointerMove);
      container.removeEventListener('pointerup', endPointer);
      container.removeEventListener('pointercancel', endPointer);
      container.removeEventListener('lostpointercapture', endPointer);
      container.removeEventListener('wheel', onWheel);
      container.removeEventListener('contextmenu', onContextMenu);
      window.removeEventListener('resize', onWindowResize);
    } catch (e) {
      /* ignore */
    }
    if (resizeObs) {
      try {
        resizeObs.disconnect();
      } catch (e) {
        /* ignore */
      }
      resizeObs = null;
    }
    if (backend) {
      try {
        backend.dispose();
      } catch (e) {
        /* ignore */
      }
      backend = null;
    }
    currentLevel = null;
    bbox = null;
    labelRooms = [];
    clearLabelEls();
    try { labelsEl.remove(); } catch (e) { /* ignore */ }
  }

  return {
    loadLevel,
    clear,
    setMode,
    getMode,
    setAzimuth,
    setTilt,
    orbitBy,
    zoomBy,
    fit,
    resetView,
    getView,
    setView,
    resize,
    isFallback,
    setInsets,
    getStats,
    showRoom,
    selectRoom,
    getRooms,
    getSelectedRoom,
    dispose,
  };
}
