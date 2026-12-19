// journey-map.js — независимый SVG-рендерер карты пути для сети навигатора.
// Без внешних зависимостей, чистый SVG/DOM. Контракт: .studio/nav-ref/network.md.
//
// Экспорт:
//   mountJourneyMap(container, opts) -> {
//     show({ level, steps, activeStep, mode }),
//     setActiveStep(activeStep, { animate } = {}),
//     zoomBy(factor),
//     fit(),
//     setInsets({ top, right, bottom, left }),
//     resize(),
//     getState() -> { level, k, tx, ty },
//     destroy(),
//   }
//
// Координаты: x вправо, y вниз. Для этажей/композитов — пиксели листов webp,
// для улицы (level === 0) — метры (site-layout.json / osm-context.json / campus-scene.json).

import {
  isNonGraphicKind,
  compositePartLayout,
  analyzeStepPath,
  planChevrons,
  findTunnelPath,
  resolveYardModel,
  GUK_GROUP_ATLAS_IDS,
} from './journey-map-geometry.js';
import {
  sheetImageUrl, isSchemeSheet, scheme120FootprintCommon, SCHEME120_TOP_X, SCHEME120_TOP_Y,
} from './atlas-api.js';

const SVG_NS = 'http://www.w3.org/2000/svg';

let instanceSeq = 0;

// Единый стиль линии маршрута: белый кант 9px, синий трек 5–6px (экранные px,
// не зависят от масштаба), обрезка концов под пинами.
const LINE_STYLE = {
  haloWidth: 9,
  trackWidth: 6,
  trackWidthInactive: 5.5,
  haloOpacityInactive: 0.8,
  trackOpacityInactive: 0.34,
  trimStartPx: 12,
  trimEndPx: 14.5,
  dashPx: 10,
  dashGapPx: 7,
  chevronSpacingMin: 52,
  chevronSpacingMax: 68,
  chevronShortMin: 22,
  chevronTurnDeg: 18,
};

const COL = {
  bg: '#E9EFF6',
  streetBg: '#E3EAF3',
  park: '#B4DBA8',
  wood: '#9FD0A4',
  pitch: '#C3E2AE',
  water: '#84D3D6',
  waterHi: '#B4E7E2',
  waterEdge: '#D6E7F9',
  embank: '#63AFC0',
  roadCase: '#C9D6E6',
  roadMajor: '#FFFFFF',
  roadMinor: '#F1F5FA',
  rail: '#BAC7D8',
  ctx: '#D9D5CC',
  ctxStroke: '#C9C4BA',
  bld: '#F8F4EC',
  bldStroke: '#B9C6D8',
  route: '#255FF5',
  start: '#255FF5',
  end: '#EF5B3F',
  gap: '#9C8864',
  sheetBg: '#FFFFFF',
  frame: '#C9D5E6',
  unavailableBg: '#E4E9F0',
  grid: '#CBD5E3',
  ink: '#152037',
  yardStroke: '#9C8864',
  yardFill: 'rgba(214,199,171,.20)',
  yardPath: '#B39A6E',
  yardTunnel: '#6E7F9A',
  gateMuted: '#3E4E66',
  gateBorder: '#C3CEDD',
};

const LABELS_BY_ATLAS = {
  20: 'УЛК',
  19: 'ГУК',
  12: 'Э',
  47: 'Квантум Парк',
  45: 'Конгресс-холл',
  38: 'Химлаб',
};

const SINGLE_POINT_KINDS = new Set(['stairs', 'lift', 'exit', 'guide', 'gap', 'stop']);
const STROKE_KINDS = new Set(['stairs', 'lift', 'exit', 'guide', 'gap', 'stop']);

function svgEl(tag, attrs, parent) {
  const el = document.createElementNS(SVG_NS, tag);
  if (attrs) {
    for (const k in attrs) {
      const v = attrs[k];
      if (v !== undefined && v !== null) el.setAttribute(k, String(v));
    }
  }
  if (parent) parent.appendChild(el);
  return el;
}

function clamp(v, a, b) {
  return Math.max(a, Math.min(b, v));
}

function isFiniteNum(v) {
  return typeof v === 'number' && Number.isFinite(v);
}

function numLike(v) {
  if (typeof v === 'number') return Number.isFinite(v) ? v : NaN;
  if (typeof v === 'string' && v.trim() !== '') return Number(v);
  return NaN;
}

function validPoint(p) {
  return Array.isArray(p) && p.length >= 2 && isFiniteNum(numLike(p[0])) && isFiniteNum(numLike(p[1]));
}

function normPoint(p) {
  return [numLike(p[0]), numLike(p[1])];
}

function pointsOf(step) {
  if (!step || !Array.isArray(step.points)) return [];
  const out = [];
  for (const p of step.points) {
    if (!validPoint(p)) continue;
    const q = normPoint(p);
    const last = out[out.length - 1];
    if (last && Math.abs(last[0] - q[0]) < 1e-6 && Math.abs(last[1] - q[1]) < 1e-6) continue;
    out.push(q);
  }
  return out;
}

function sameLevel(a, b) {
  if (a === null || a === undefined || b === null || b === undefined) return a === b;
  const na = numLike(a);
  const nb = numLike(b);
  if (Number.isFinite(na) && Number.isFinite(nb)) return na === nb;
  return String(a) === String(b);
}

function polylineD(pts, close) {
  let d = '';
  for (let i = 0; i < pts.length; i++) {
    d += `${i ? 'L' : 'M'}${pts[i][0].toFixed(1)} ${pts[i][1].toFixed(1)}`;
  }
  return d + (close ? ' Z' : '');
}

// Линия маршрута: 2 знака после запятой в мировых единицах — точки отсечки под
// пинами не «дрожат» на большом зуме (0.01·k px вместо 0.1·k px).
function polylineDPrecise(pts, close) {
  let d = '';
  for (let i = 0; i < pts.length; i++) {
    d += `${i ? 'L' : 'M'}${pts[i][0].toFixed(2)} ${pts[i][1].toFixed(2)}`;
  }
  return d + (close ? ' Z' : '');
}

function polyPath(poly, holes) {
  if (!Array.isArray(poly) || poly.length < 3) return '';
  let d = polylineD(poly, true);
  if (Array.isArray(holes)) {
    for (const h of holes) {
      if (Array.isArray(h) && h.length >= 3) d += ' ' + polylineD(h, true);
    }
  }
  return d;
}

function bboxOfPoints(pts) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const p of pts) {
    if (p[0] < x0) x0 = p[0];
    if (p[0] > x1) x1 = p[0];
    if (p[1] < y0) y0 = p[1];
    if (p[1] > y1) y1 = p[1];
  }
  if (!Number.isFinite(x0)) return null;
  return { x0, y0, x1, y1 };
}

function niceStep(raw) {
  if (!(raw > 0) || !Number.isFinite(raw)) return 100;
  const pow = Math.pow(10, Math.floor(Math.log10(raw)));
  const f = raw / pow;
  const m = f < 1.5 ? 1 : f < 3.5 ? 2 : f < 7.5 ? 5 : 10;
  return m * pow;
}

/** Вычитание прямоугольников {x,y,w,h} из набора прямоугольников (без пустых кусков). */
function subtractRectSet(rects, holes) {
  const eps = 1e-6;
  let cur = rects.map((r) => ({ ...r }));
  for (const h of holes) {
    const hx1 = h.x + h.w, hy1 = h.y + h.h;
    const next = [];
    for (const r of cur) {
      const rx1 = r.x + r.w, ry1 = r.y + r.h;
      const ox = Math.min(rx1, hx1) - Math.max(r.x, h.x);
      const oy = Math.min(ry1, hy1) - Math.max(r.y, h.y);
      if (ox <= eps || oy <= eps) { next.push(r); continue; }
      const topH = Math.min(ry1, h.y) - r.y;
      if (topH > eps) next.push({ x: r.x, y: r.y, w: r.w, h: topH });
      const botY = Math.max(r.y, hy1);
      if (ry1 - botY > eps) next.push({ x: r.x, y: botY, w: r.w, h: ry1 - botY });
      const my0 = Math.max(r.y, h.y), my1 = Math.min(ry1, hy1);
      if (my1 - my0 > eps) {
        if (h.x - r.x > eps) next.push({ x: r.x, y: my0, w: Math.max(0, Math.min(rx1, h.x) - r.x), h: my1 - my0 });
        if (rx1 - hx1 > eps) next.push({ x: Math.max(r.x, hx1), y: my0, w: Math.max(0, rx1 - Math.max(r.x, hx1)), h: my1 - my0 });
      }
    }
    cur = next.filter((r) => r.w > eps && r.h > eps);
  }
  return cur;
}

/**
 * mountJourneyMap(container, opts)
 * opts: { atlas:{index}, composites:{byId,list,anchors}, siteData, osmData, campusScene, reducedMotion:()=>boolean }
 */
export function mountJourneyMap(container, opts = {}) {
  if (!container || typeof container.appendChild !== 'function') {
    throw new Error('mountJourneyMap: не передан контейнер');
  }
  opts = opts || {};
  const uid = `jmap${++instanceSeq}`;

  // ── данные ────────────────────────────────────────────────────────────────
  let atlasIndex = null;
  if (opts.atlas && opts.atlas.index) atlasIndex = opts.atlas.index;
  else if (opts.atlas && Array.isArray(opts.atlas.buildings)) atlasIndex = opts.atlas;

  const sheets = new Map();
  if (atlasIndex && Array.isArray(atlasIndex.buildings)) {
    for (const b of atlasIndex.buildings) {
      if (!b || typeof b !== 'object') continue;
      const levels = Array.isArray(b.levels) ? b.levels : [];
      for (const l of levels) {
        if (!l || l.id === null || l.id === undefined) continue;
        const id = numLike(l.id);
        if (!Number.isFinite(id) || sheets.has(id)) continue;
        const w = numLike(l.w);
        const h = numLike(l.h);
        sheets.set(id, {
          id,
          label: l.label != null ? String(l.label) : '',
          w: Number.isFinite(w) && w > 0 ? w : 0,
          h: Number.isFinite(h) && h > 0 ? h : 0,
          buildingId: b.id,
          buildingName: typeof b.name === 'string' ? b.name : '',
          block: typeof b.block === 'string' ? b.block : '',
        });
      }
    }
  }

  const compById = new Map();
  let anchors = { left: [102, 785], right: [3184, 785] };
  const cOpt = opts.composites;
  if (cOpt && typeof cOpt === 'object') {
    if (cOpt.byId instanceof Map) {
      for (const [k, v] of cOpt.byId) {
        const id = numLike(k);
        if (Number.isFinite(id) && v) compById.set(id, v);
      }
    } else if (cOpt.byId && typeof cOpt.byId === 'object') {
      for (const k of Object.keys(cOpt.byId)) {
        const id = numLike(k);
        if (Number.isFinite(id) && cOpt.byId[k]) compById.set(id, cOpt.byId[k]);
      }
    }
    if (Array.isArray(cOpt.list)) {
      for (const c of cOpt.list) {
        if (!c) continue;
        const id = numLike(c.id);
        if (Number.isFinite(id) && !compById.has(id)) compById.set(id, c);
      }
    }
    if (cOpt.anchors && Array.isArray(cOpt.anchors.left) && Array.isArray(cOpt.anchors.right)) {
      anchors = cOpt.anchors;
    }
  }

  const siteData = opts.siteData && typeof opts.siteData === 'object' ? opts.siteData : null;
  const osmData = opts.osmData && typeof opts.osmData === 'object' ? opts.osmData : null;
  const campusScene = opts.campusScene && typeof opts.campusScene === 'object' ? opts.campusScene : null;

  // Слои улицы: переход под Госпитальным (street.json) и двор ГУК (access.json).
  // Необязательные данные: недоступность не ломает остальные слои.
  const allowFetch = opts.fetch !== false && typeof fetch === 'function';
  let streetDoc = opts.streetData && typeof opts.streetData === 'object' ? opts.streetData : null;
  let streetLoadStarted = false;
  let accessDoc = opts.accessData && typeof opts.accessData === 'object' ? opts.accessData : null;
  let accessLoadStarted = false;
  let streetTunnelPts = Array.isArray(opts.tunnel) && opts.tunnel.length >= 2 ? opts.tunnel : null;
  let yardModel = resolveYardModel(accessDoc);

  function refreshTunnel() {
    if (Array.isArray(opts.tunnel) && opts.tunnel.length >= 2) {
      streetTunnelPts = opts.tunnel;
      return;
    }
    streetTunnelPts = streetDoc ? findTunnelPath(streetDoc) : null;
  }
  refreshTunnel();

  function refreshYardModel() {
    yardModel = resolveYardModel(accessDoc);
  }

  const prefersReduced = () => {
    try {
      return typeof window !== 'undefined' && typeof window.matchMedia === 'function'
        && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    } catch (_e) {
      return false;
    }
  };
  const reducedMotion = typeof opts.reducedMotion === 'function' ? opts.reducedMotion : prefersReduced;
  const labelFor = typeof opts.labelFor === 'function' ? opts.labelFor : null;

  function getLabel(id) {
    if (!labelFor || id === null || id === undefined || id === '') return '';
    try {
      const v = labelFor(id);
      return typeof v === 'string' ? v.trim() : (v == null ? '' : String(v).trim());
    } catch (_e) {
      return '';
    }
  }

  const raf = typeof requestAnimationFrame === 'function'
    ? (cb) => requestAnimationFrame(cb)
    : (cb) => setTimeout(() => cb(Date.now()), 16);
  const caf = typeof cancelAnimationFrame === 'function'
    ? (id) => cancelAnimationFrame(id)
    : (id) => clearTimeout(id);

  // ── DOM ───────────────────────────────────────────────────────────────────
  const root = document.createElement('div');
  root.className = 'jmap';
  root.setAttribute('data-jmap', uid);
  root.style.cssText = 'position:absolute;inset:0;overflow:hidden;background:#E9EFF6;'
    + "font-family:'Onest',system-ui,sans-serif;";

  const style = document.createElement('style');
  style.textContent = `
.jmap .jmap-svg{display:block;width:100%;height:100%;touch-action:none;cursor:grab;user-select:none;-webkit-user-select:none;outline:none}
.jmap.is-dragging .jmap-svg{cursor:grabbing}
.jmap .jmap-badge{position:absolute;left:12px;top:12px;z-index:2;pointer-events:none;max-width:72%;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;background:rgba(255,255,255,.93);border:1px solid #D5E0EE;border-radius:9px;padding:5px 10px;font:600 12px/1.25 'Onest',system-ui,sans-serif;color:#152037;box-shadow:0 2px 8px rgba(16,28,52,.10)}
.jmap .jmap-note{position:absolute;left:12px;bottom:12px;z-index:2;pointer-events:none;max-width:78%;background:rgba(255,255,255,.90);border:1px solid #E1D6C2;border-radius:8px;padding:4px 9px;font:500 11.5px/1.3 'Onest',system-ui,sans-serif;color:#5A4B30}
.jmap .jmap-note:empty{display:none}
.jmap .jmap-lbl{pointer-events:none;user-select:none}
`;
  root.appendChild(style);

  const svg = svgEl('svg', {
    class: 'jmap-svg',
    width: '100%',
    height: '100%',
    role: 'img',
    'aria-label': 'Карта маршрута',
  }, root);
  const defs = svgEl('defs', {}, svg);
  const world = svgEl('g', { class: 'jmap-world' }, svg);
  const baseG = svgEl('g', { class: 'jmap-base' }, world);
  // лёгкая белая wash-подложка поверх базовой карты, под линией/маркерами
  const washG = svgEl('g', { class: 'jmap-wash-layer', 'pointer-events': 'none', style: 'pointer-events:none' }, world);
  // подписи корпусов — под слоем двора и маршрута, чтобы таблички КПП читались поверх
  const labelsG = svgEl('g', {
    class: 'jmap-labels',
    'pointer-events': 'none',
    style: 'pointer-events:none',
  }, world);
  // двор ГУК на уличной схеме: контуры и дорожки (под маршрутом), иконки КПП и
  // ориентиров (над линией, под пинами), таблички (над линией и пинами — с проверкой
  // пересечений с пинами и линиями в updateYardCam)
  const yardG = svgEl('g', { class: 'jmap-yard-layer', 'pointer-events': 'none', style: 'pointer-events:none' }, world);
  const yardIconsG = svgEl('g', { class: 'jmap-yard-icons-layer', 'pointer-events': 'none', style: 'pointer-events:none' }, world);
  const overlayG = svgEl('g', {
    class: 'jmap-overlay',
    'pointer-events': 'none',
    style: 'pointer-events:none',
  }, world);
  const yardLabelsG = svgEl('g', { class: 'jmap-yard-labels-layer', 'pointer-events': 'none', style: 'pointer-events:none' }, world);

  const badge = document.createElement('div');
  badge.className = 'jmap-badge';
  root.appendChild(badge);
  const note = document.createElement('div');
  note.className = 'jmap-note';
  root.appendChild(note);

  container.appendChild(root);

  // ── состояние ─────────────────────────────────────────────────────────────
  const state = {
    level: null,
    steps: [],
    activeStep: -1,
    mode: '2d',
    W: 800,
    H: 600,
    k: 1,
    tx: 0,
    ty: 0,
    minK: 0.001,
    maxK: 1000,
    levelInfo: null,
    userMoved: false,
    hasShown: false,
    insets: { top: 0, right: 0, bottom: 0, left: 0 },
  };
  let destroyed = false;
  let animId = 0;
  let markers = []; // { el, x, y, type, r }
  let labels = []; // { el, x, y } — подписи корпусов на улице
  // оверлей: слои и данные шевронов/подписей концов
  let overlayLayers = null;
  let chevrons = []; // { el, x, y, ang }
  let chevronDatas = []; // [{ pts, index, soft? }] — стрелки на всех выделенных ломаных
  let lastChevronK = 0;
  let lineDescs = []; // { pts, step, index, highlighted, haloSolid, trackSolid, haloDash, trackDash, trimStartPx, trimEndPx }
  let lastTrimK = 0;
  let endLabelSpecs = []; // { kind, id, text, x, y }
  let endLabelEls = []; // { el, x, y, dx, dy, w, h, kind }
  let lastLabelK = 0;
  let streetBgRect = null;
  // двор ГУК / КПП / переход под Госпитальным
  let yardLayers = null; // { anchors:[{el,x,y}], labels:[...], gates:[...], iconByGate:Map }
  let yardActive = { activeId: null, used: new Set() };
  let yardLabelK = 0;

  const dimCache = new Map(); // levelId -> {w,h} | null
  const dimPending = new Map(); // levelId -> Promise

  function measure() {
    if (destroyed) return;
    const cw = container.clientWidth || 0;
    const ch = container.clientHeight || 0;
    if (cw > 0 && ch > 0) {
      state.W = cw;
      state.H = ch;
      return;
    }
    let r = { width: 0, height: 0 };
    try { r = svg.getBoundingClientRect(); } catch (_e) { /* ignore */ }
    const w = r.width || cw || 800;
    const h = r.height || ch || 600;
    state.W = Math.max(1, w);
    state.H = Math.max(1, h);
  }

  function availRect() {
    const W = state.W || 800;
    const H = state.H || 600;
    const ins = state.insets;
    const l = clamp(ins.left || 0, 0, Math.max(0, W - 40));
    const t = clamp(ins.top || 0, 0, Math.max(0, H - 40));
    const r = clamp(ins.right || 0, 0, Math.max(0, W - l - 40));
    const b = clamp(ins.bottom || 0, 0, Math.max(0, H - t - 40));
    return { x: l, y: t, w: Math.max(20, W - l - r), h: Math.max(20, H - t - b) };
  }

  function applyInsetsDom() {
    const ins = state.insets;
    badge.style.left = `${(ins.left || 0) + 12}px`;
    badge.style.top = `${(ins.top || 0) + 12}px`;
    badge.style.right = 'auto';
    badge.style.bottom = 'auto';
    note.style.left = `${(ins.left || 0) + 12}px`;
    note.style.bottom = `${(ins.bottom || 0) + 12}px`;
    note.style.right = 'auto';
    note.style.top = 'auto';
  }

  function applyCam() {
    world.setAttribute(
      'transform',
      `translate(${state.tx.toFixed(2)} ${state.ty.toFixed(2)}) scale(${state.k.toFixed(5)})`,
    );
    const inv = 1 / (state.k || 1);
    const sc = `scale(${inv.toFixed(5)})`;
    for (const m of markers) {
      m.el.setAttribute('transform', `translate(${m.x.toFixed(2)} ${m.y.toFixed(2)}) ${sc}`);
    }
    for (const l of labels) {
      l.el.setAttribute('transform', `translate(${l.x.toFixed(2)} ${l.y.toFixed(2)}) ${sc}`);
    }
    // шевроны: постоянный экранный шаг/размер — пересобираем при заметной смене масштаба
    if (overlayLayers && chevronDatas.length) {
      const k = state.k || 1;
      if (Math.abs(k - lastChevronK) > Math.max(1e-9, lastChevronK * 0.012)) {
        updateChevrons(true);
      }
    }
    if (chevrons.length) {
      const k = state.k || 1;
      const invStr = `scale(${(1 / k).toFixed(5)})`;
      for (const c of chevrons) {
        c.el.setAttribute(
          'transform',
          `translate(${c.x.toFixed(2)} ${c.y.toFixed(2)}) rotate(${(c.ang * 180 / Math.PI).toFixed(2)}) ${invStr}`,
        );
      }
    }
    // точки отсечки линии под пинами: пересчитываем при смене масштаба, чтобы
    // конец линии всегда совпадал с пином на плане (не «уплывал» при зуме)
    if (lineDescs.length) updateTrimPaths(false);
    // двор ГУК: иконки/таблички КПП и ориентиров (экранный размер, активная табличка в кадре)
    if (yardLayers) updateYardCam();
    // подписи концов: постоянный экранный размер; при смене масштаба пересчитываем раскладку
    if (overlayLayers && endLabelSpecs.length) {
      const k = state.k || 1;
      let missing = 0;
      let textCount = 0;
      for (const s of endLabelSpecs) if (s.text) textCount++;
      missing = textCount - endLabelEls.length;
      let near = false;
      if (missing > 0) {
        const a = availRect();
        for (const spec of endLabelSpecs) {
          if (!spec.text) continue;
          const sx = state.tx + spec.x * k;
          const sy = state.ty + spec.y * k;
          if (sx > a.x - 140 && sx < a.x + a.w + 140 && sy > a.y - 140 && sy < a.y + a.h + 140) { near = true; break; }
        }
      }
      if (Math.abs(k - lastLabelK) > Math.max(1e-9, lastLabelK * 0.03) || (missing > 0 && near)) {
        layoutEndLabels();
      } else {
        updateEndLabels();
      }
    }
  }

  function cancelAnim() {
    if (animId) {
      caf(animId);
      animId = 0;
    }
  }

  function animateTo(target, ms) {
    cancelAnim();
    if (!ms || reducedMotion()) {
      state.k = target.k;
      state.tx = target.tx;
      state.ty = target.ty;
      applyCam();
      return;
    }
    const from = { k: state.k, tx: state.tx, ty: state.ty };
    const t0 = (typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now());
    const nowFn = () => (typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now());
    const ease = (t) => 1 - Math.pow(1 - t, 3);
    const step = (nowArg) => {
      if (destroyed) { animId = 0; return; }
      const now = typeof nowArg === 'number' ? nowArg : nowFn();
      const t = Math.min(1, Math.max(0, (now - t0) / ms));
      const e = ease(t);
      state.k = from.k + (target.k - from.k) * e;
      state.tx = from.tx + (target.tx - from.tx) * e;
      state.ty = from.ty + (target.ty - from.ty) * e;
      applyCam();
      if (t < 1) {
        animId = raf(step);
      } else {
        animId = 0;
        state.k = target.k;
        state.tx = target.tx;
        state.ty = target.ty;
        applyCam();
      }
    };
    animId = raf(step);
  }

  // ── геометрия уровня / камеры ─────────────────────────────────────────────
  function stepsForLevel(level) {
    const out = [];
    for (let i = 0; i < state.steps.length; i++) {
      const st = state.steps[i];
      if (st && sameLevel(st.level, level)) out.push({ step: st, index: i });
    }
    return out;
  }

  function stepsBBox(level) {
    const all = [];
    for (const { step } of stepsForLevel(level)) {
      for (const p of pointsOf(step)) all.push(p);
    }
    return bboxOfPoints(all);
  }

  function activeStepOnLevel() {
    const i = state.activeStep;
    if (i < 0 || i >= state.steps.length) return null;
    const st = state.steps[i];
    if (!st || !sameLevel(st.level, state.level)) return null;
    return st;
  }

  function isVerticalKind(kind) {
    return kind === 'stairs' || kind === 'lift';
  }

  // Следующий за stairs/lift соединённый walk: тот же уровень, площадка совпадает
  // по ID (from следующего walk = to лестницы) и по координатам (начало walk = точка площадки).
  // Если в данных нет одного из ID — достаточно совпадения координат (варианты фикстур);
  // при наличии обоих ID они обязаны совпасть. Через guide/gap/этаж/другой kind не соединяем.
  function connectedNextWalkIndex(idx) {
    const cur = state.steps && state.steps[idx];
    if (!cur || !isVerticalKind(cur.kind)) return -1;
    const ni = idx + 1;
    if (ni < 0 || ni >= state.steps.length) return -1;
    const ns = state.steps[ni];
    if (!ns || ns.kind !== 'walk') return -1;
    if (!sameLevel(ns.level, cur.level)) return -1;
    const cp = pointsOf(cur);
    const np = pointsOf(ns);
    if (!cp.length || np.length < 2) return -1;
    const lp = cp[cp.length - 1];
    const byPt = Math.hypot(np[0][0] - lp[0], np[0][1] - lp[1]) <= 1.0;
    if (!byPt) return -1;
    const curTo = cur.to === null || cur.to === undefined ? '' : String(cur.to).trim();
    const nextFrom = ns.from === null || ns.from === undefined ? '' : String(ns.from).trim();
    if (curTo && nextFrom && curTo !== nextFrom) return -1;
    return ni;
  }

  function stepId(v) {
    return v === null || v === undefined ? '' : String(v).trim();
  }

  // Два последовательных walk одного уровня — полностью смежные: конец предыдущего и начало
  // следующего совпадают (расстояние ≤1.0), ID площадки не противоречат друг другу.
  // Через guide/gap/другой этаж/другой kind не соединяем.
  function walksAdjacent(a, b) {
    if (!a || !b || a.kind !== 'walk' || b.kind !== 'walk') return false;
    if (!sameLevel(a.level, b.level)) return false;
    const ap = pointsOf(a);
    const bp = pointsOf(b);
    if (!ap.length || !bp.length) return false;
    const al = ap[ap.length - 1];
    if (Math.hypot(bp[0][0] - al[0], bp[0][1] - al[1]) > 1.0) return false;
    const aTo = stepId(a.to);
    const bFrom = stepId(b.from);
    if (aTo && bFrom && aTo !== bFrom) return false;
    return true;
  }

  // Выбранный guide между двумя примыкающими walk того же уровня: from/to совпадают
  // (prev.to = guide.from, guide.to = next.from), а площадки разные (последняя точка
  // предыдущего walk и точка guide/старт следующего не в одном месте). Иначе — null и
  // прежнее поведение guide.
  function guideBridge(idx) {
    const g = state.steps && state.steps[idx];
    if (!g || g.kind !== 'guide') return null;
    const pi = idx - 1;
    const ni = idx + 1;
    if (pi < 0 || ni >= state.steps.length) return null;
    const prev = state.steps[pi];
    const next = state.steps[ni];
    if (!prev || prev.kind !== 'walk' || !next || next.kind !== 'walk') return null;
    if (!sameLevel(prev.level, g.level) || !sameLevel(next.level, g.level)) return null;
    const gFrom = stepId(g.from);
    const gTo = stepId(g.to);
    if (!gFrom || !gTo) return null;
    if (stepId(prev.to) !== gFrom) return null;
    if (stepId(next.from) !== gTo) return null;
    const prevPts = pointsOf(prev);
    const nextPts = pointsOf(next);
    const gPts = pointsOf(g);
    if (prevPts.length < 2 || nextPts.length < 2 || !gPts.length) return null;
    const fromPt = prevPts[prevPts.length - 1];
    const contPt = gPts[gPts.length - 1];
    const nextStart = nextPts[0];
    // Точка guide и старт следующего walk — одно место (допуск как у связности).
    if (Math.hypot(contPt[0] - nextStart[0], contPt[1] - nextStart[1]) > 1.0) return null;
    // Разные места: иначе это короткий guide «в упор» — текущее поведение.
    if (Math.hypot(contPt[0] - fromPt[0], contPt[1] - fromPt[1]) <= 1.0) return null;
    return { prevIdx: pi, nextIdx: ni, fromIdx: idx, fromPt, contPt, nextStart, fromId: gFrom, toId: gTo };
  }

  function guideBridgeBox(br) {
    return bboxOfPoints([br.fromPt, br.contPt, br.nextStart]);
  }

  // Хватает ли места для двух маркеров-пинов «i» и подписей при целевом масштабе
  // (учитывает inset, minSpan, maxK, линии walk, уже стоящие маркеры и подписи).
  // opts: { target, extraMarkers:[{x,y,r}], reservedLabels:[{text,x,y,kind}], fromText, toText }.
  // Нет места (короткий guide в упор) → false, и работает прежнее поведение.
  function guideBridgeHasRoom(br, opts) {
    opts = opts || {};
    if (!br) return false;
    const box = guideBridgeBox(br);
    if (!box) return false;
    const target = opts.target || fitTargetForBox(box);
    const k = target.k;
    if (!Number.isFinite(k) || k <= 0) return false;
    const sx = (px) => target.tx + px * k;
    const sy = (py) => target.ty + py * k;
    const fromS = { x: sx(br.fromPt[0]), y: sy(br.fromPt[1]) };
    const contS = { x: sx(br.contPt[0]), y: sy(br.contPt[1]) };
    if (Math.hypot(contS.x - fromS.x, contS.y - fromS.y) < 30) return false; // пины 9.5 не должны налезать
    const a = availRect();
    const segs = [];
    for (const { step } of stepsForLevel(state.level)) {
      if (isNonGraphicKind(step.kind)) continue;
      const pts = pointsOf(step);
      if (pts.length < 2) continue;
      for (let i = 0; i < pts.length - 1; i++) {
        segs.push([sx(pts[i][0]), sy(pts[i][1]), sx(pts[i + 1][0]), sy(pts[i + 1][1])]);
      }
    }
    const markerS = [];
    for (const m of (Array.isArray(opts.extraMarkers) ? opts.extraMarkers : [])) {
      if (!m || !Number.isFinite(m.x) || !Number.isFinite(m.y)) continue;
      const mx = sx(m.x);
      const my = sy(m.y);
      const mr = Number.isFinite(m.r) ? m.r : 9.5;
      if (Math.hypot(mx - fromS.x, my - fromS.y) < 9.5 + mr + 2) return false;
      if (Math.hypot(mx - contS.x, my - contS.y) < 9.5 + mr + 2) return false;
      markerS.push({ x: mx, y: my, r: mr });
    }
    markerS.push({ x: fromS.x, y: fromS.y, r: 9.5 }, { x: contS.x, y: contS.y, r: 9.5 });
    const placed = [];
    const H = 20;
    const gap = 6;
    const tryPlace = (text, mx, my, kind) => {
      const w = Math.max(30, Math.round(text.length * 6.2 + 14));
      const R = kind === 'end' ? 8 : 7;
      const cands = [
        [-w / 2, -(R + gap + H)],
        [R + gap, -H / 2],
        [-w / 2, R + gap],
        [-(R + gap + w), -H / 2],
        [R + 3, -(R + 4 + H)],
        [-w - R - 3, -(R + 4 + H)],
        [R + 3, R + 3],
        [-w - R - 3, R + 3],
      ];
      for (const [dx, dy] of cands) {
        const rx = mx + dx;
        const ry = my + dy;
        if (rx < a.x + 4 || ry < a.y + 4 || rx + w > a.x + a.w - 4 || ry + H > a.y + a.h - 4) continue;
        let bad = false;
        for (const m of markerS) {
          const nx = clamp(m.x, rx, rx + w);
          const ny = clamp(m.y, ry, ry + H);
          if (Math.hypot(m.x - nx, m.y - ny) < m.r + 2) { bad = true; break; }
        }
        if (bad) continue;
        for (const p of placed) {
          if (!(rx >= p.x + p.w + 2 || rx + w <= p.x - 2 || ry >= p.y + p.h + 2 || ry + H <= p.y - 2)) { bad = true; break; }
        }
        if (bad) continue;
        for (const sg of segs) {
          if (segIntersectsRect(sg[0], sg[1], sg[2], sg[3], rx - 2, ry - 2, w + 4, H + 4)) { bad = true; break; }
        }
        if (bad) continue;
        placed.push({ x: rx, y: ry, w, h: H });
        return true;
      }
      return false;
    };
    // При тесноте сначала сохраняем уже заказанные подписи (в обзоре — номера начала/конца):
    // если добавление пинов ломает их размещение, мост не показываем.
    if (Array.isArray(opts.reservedLabels)) {
      for (const rl of opts.reservedLabels) {
        if (!rl || !rl.text) continue;
        if (!tryPlace(String(rl.text), sx(rl.x), sy(rl.y), rl.kind || 'point')) return false;
      }
    }
    if (!tryPlace(opts.fromText || 'Отсюда', fromS.x, fromS.y, 'point')) return false;
    if (!tryPlace(opts.toText || 'Продолжение', contS.x, contS.y, 'point')) return false;
    return true;
  }

  function activeBBox() {
    const i = state.activeStep;
    const st = activeStepOnLevel();
    if (!st) return null;
    const pts = pointsOf(st);
    // Камера выбранной лестницы/лифта охватывает площадку и сразу следующий связный walk.
    if (isVerticalKind(st.kind)) {
      const ni = connectedNextWalkIndex(i);
      if (ni >= 0) {
        for (const p of pointsOf(state.steps[ni])) pts.push(p);
      }
    }
    // Выбранный guide между двумя walk: одновременно кадрируем «Отсюда» и «Продолжение».
    if (st.kind === 'guide') {
      const br = guideBridge(i);
      if (br && guideBridgeHasRoom(br)) return guideBridgeBox(br);
    }
    return bboxOfPoints(pts);
  }

  function streetBounds() {
    const xs = [];
    const ys = [];
    const pushRect = (x0, y0, x1, y1) => {
      if (Number.isFinite(x0) && Number.isFinite(x1) && Number.isFinite(y0) && Number.isFinite(y1)) {
        xs.push(x0, x1);
        ys.push(y0, y1);
      }
    };
    if (siteData && Array.isArray(siteData.buildings)) {
      for (const b of siteData.buildings) {
        if (!b || b.archive) continue;
        if (Array.isArray(b.outer)) {
          for (const p of b.outer) {
            if (validPoint(p)) {
              xs.push(numLike(p[0]));
              ys.push(numLike(p[1]));
            }
          }
        }
      }
    }
    if (!xs.length && osmData && osmData.bbox && typeof osmData.bbox === 'object') {
      const bb = osmData.bbox;
      pushRect(numLike(bb.x0), numLike(bb.y0), numLike(bb.x1), numLike(bb.y1));
    }
    if (!xs.length) {
      pushRect(-700, -800, 700, 800);
    }
    let x0 = Math.min(...xs), x1 = Math.max(...xs);
    let y0 = Math.min(...ys), y1 = Math.max(...ys);
    if (!Number.isFinite(x0) || !Number.isFinite(y0) || !Number.isFinite(x1) || !Number.isFinite(y1)) {
      return { x0: -700, y0: -800, x1: 700, y1: 800 };
    }
    const span = Math.max(x1 - x0, y1 - y0, 100);
    const pad = Math.max(60, span * 0.12);
    return { x0: x0 - pad, y0: y0 - pad, x1: x1 + pad, y1: y1 + pad };
  }

  function levelBounds() {
    const li = state.levelInfo;
    if (!li) return null;
    if (li.kind === 'street') return li.bounds || streetBounds();
    if ((li.kind === 'sheet' || li.kind === 'composite') && li.w > 0 && li.h > 0) {
      return { x0: 0, y0: 0, x1: li.w, y1: li.h };
    }
    if (li.bounds) return li.bounds;
    return null;
  }

  function syncZoomLimits() {
    const b = levelBounds();
    const a = availRect();
    let baseK = 1;
    if (b) {
      const bw = Math.max(1e-6, b.x1 - b.x0);
      const bh = Math.max(1e-6, b.y1 - b.y0);
      baseK = Math.min(a.w / bw, a.h / bh);
      if (!Number.isFinite(baseK) || baseK <= 0) baseK = 1;
    }
    state.minK = baseK * 0.3;
    state.maxK = baseK * 30;
  }

  function fitTargetForBox(box) {
    const a = availRect();
    const lb = levelBounds();
    let baseSpan = 1000;
    if (lb) {
      baseSpan = Math.max(1, lb.x1 - lb.x0, lb.y1 - lb.y0);
    }
    if (!box) {
      box = stepsBBox(state.level);
    }
    if (!box && lb) box = { x0: lb.x0, y0: lb.y0, x1: lb.x1, y1: lb.y1 };
    if (!box) box = { x0: 0, y0: 0, x1: 1000, y1: 1000 };

    const cx = (box.x0 + box.x1) / 2;
    const cy = (box.y0 + box.y1) / 2;
    let bw = Math.max(0, box.x1 - box.x0);
    let bh = Math.max(0, box.y1 - box.y0);
    // На составных этажах ГУК короткие walk/площадки не раздуваем до 12% огромной
    // сборки: 4% (≈676–692 ед. для 9103–9105) дают читаемый масштаб короткого фрагмента
    // (на 390×844 маршрут ~400 ед. занимает ~150 px) с учётом inset и maxK ниже.
    const isCompositeLevel = !!(state.levelInfo && state.levelInfo.kind === 'composite');
    const minSpanFrac = isCompositeLevel ? 0.04 : 0.12;
    const minSpan = Math.max(baseSpan * minSpanFrac, 1e-3);
    if (bw < minSpan) bw = minSpan;
    if (bh < minSpan) bh = minSpan;

    let pad = 60;
    if (a.w - pad * 2 < 40 || a.h - pad * 2 < 40) pad = Math.min(a.w, a.h) / 4;
    const availW = Math.max(20, a.w - pad * 2);
    const availH = Math.max(20, a.h - pad * 2);
    syncZoomLimits();
    let k = Math.min(availW / bw, availH / bh);
    if (!Number.isFinite(k) || k <= 0) k = 1;
    k = clamp(k, state.minK, state.maxK);
    const tx = a.x + a.w / 2 - cx * k;
    const ty = a.y + a.h / 2 - cy * k;
    return { k, tx, ty };
  }

  function computeFitTarget() {
    let box = activeBBox();
    if (!box) box = stepsBBox(state.level);
    return fitTargetForBox(box);
  }

  function fitTo(shouldAnimate) {
    if (!state.hasShown) return;
    measure();
    const target = computeFitTarget();
    state.userMoved = false;
    const ms = shouldAnimate && !reducedMotion() ? 320 : 0;
    animateTo(target, ms);
  }

  // ── загрузка недостающих размеров листа ───────────────────────────────────
  function requestDims(id) {
    const key = numLike(id);
    if (!Number.isFinite(key)) return Promise.resolve(null);
    // Без атласа (atlas.index === null) не угадываем размеры: честный серый фон «лист недоступен».
    if (!atlasIndex) return Promise.resolve(null);
    if (dimCache.has(key)) return Promise.resolve(dimCache.get(key));
    if (dimPending.has(key)) return dimPending.get(key);
    if (typeof fetch !== 'function') {
      dimCache.set(key, null);
      return Promise.resolve(null);
    }
    const p = fetch(`atlas/${encodeURIComponent(String(key))}.json`, { cache: 'no-store' })
      .then((r) => (r && r.ok ? r.json() : null))
      .then((j) => {
        const w = numLike(j && j.w);
        const h = numLike(j && j.h);
        const res = Number.isFinite(w) && Number.isFinite(h) && w > 0 && h > 0 ? { w, h } : null;
        dimCache.set(key, res);
        dimPending.delete(key);
        if (res && !destroyed) onDimsReady(key);
        return res;
      })
      .catch(() => {
        dimCache.set(key, null);
        dimPending.delete(key);
        return null;
      });
    dimPending.set(key, p);
    return p;
  }

  function onDimsReady(id) {
    if (destroyed) return;
    const li = state.levelInfo;
    let affects = false;
    if (li) {
      if (li.kind === 'sheet' && sameLevel(li.id, id)) affects = true;
      else if (li.kind === 'unavailable' && sameLevel(state.level, id)) affects = true;
      else if (li.kind === 'composite' && li.comp && Array.isArray(li.comp.parts)) {
        affects = li.comp.parts.some((p) => p && sameLevel(p.level, id));
      }
    }
    if (!affects) return;
    renderBase(state.level);
    renderOverlay();
    applyCam();
    if (!state.userMoved) fitTo(false);
  }

  function sheetMeta(id) {
    const key = numLike(id);
    const sh = sheets.get(key) || null;
    const cached = dimCache.get(key) || null;
    if (sh && sh.w > 0 && sh.h > 0) return { ...sh, w: sh.w, h: sh.h };
    if (cached) {
      return {
        id: key,
        label: sh ? sh.label : '',
        buildingId: sh ? sh.buildingId : null,
        buildingName: sh ? sh.buildingName : '',
        block: sh ? sh.block : '',
        w: cached.w,
        h: cached.h,
      };
    }
    if (sh) return { ...sh };
    return null;
  }

  // ── необязательные слои улицы: street.json (переход) и access.json (двор) ──
  function isStreetLevel(level) {
    return sameLevel(level, 0);
  }

  function onStreetDecorReady() {
    if (destroyed || !state.hasShown) return;
    if (!isStreetLevel(state.level)) return;
    renderBase(state.level);
    renderOverlay();
  }

  function ensureStreetDoc() {
    if (streetDoc || streetLoadStarted || !allowFetch) return;
    streetLoadStarted = true;
    try {
      fetch('network/street.json', { cache: 'no-store' })
        .then((r) => (r && r.ok ? r.json() : null))
        .then((j) => {
          streetLoadStarted = false;
          if (destroyed || !j || !Array.isArray(j.nodes) || !Array.isArray(j.edges)) return;
          streetDoc = j;
          refreshTunnel();
          onStreetDecorReady();
        })
        .catch(() => { streetLoadStarted = false; });
    } catch (_e) { streetLoadStarted = false; }
  }

  function ensureAccessDoc() {
    if (accessDoc || accessLoadStarted || !allowFetch) return;
    accessLoadStarted = true;
    try {
      fetch('network/access.json', { cache: 'no-store' })
        .then((r) => (r && r.ok ? r.json() : null))
        .then((j) => {
          accessLoadStarted = false;
          if (destroyed || !j || !Array.isArray(j.nodes)) return;
          accessDoc = j;
          refreshYardModel();
          onStreetDecorReady();
        })
        .catch(() => { accessLoadStarted = false; });
    } catch (_e) { accessLoadStarted = false; }
  }

  // ── базовая карта: улица ──────────────────────────────────────────────────
  function renderStreet() {
    const bounds = streetBounds();
    const bg = { x0: bounds.x0 - (bounds.x1 - bounds.x0) * 2, y0: bounds.y0 - (bounds.y1 - bounds.y0) * 2 };
    const bw = (bounds.x1 - bounds.x0) * 5;
    const bh = (bounds.y1 - bounds.y0) * 5;
    streetBgRect = { x0: bg.x0, y0: bg.y0, w: bw, h: bh };

    svgEl('rect', {
      class: 'jmap-street-bg', x: bg.x0.toFixed(1), y: bg.y0.toFixed(1), width: bw.toFixed(1), height: bh.toFixed(1),
      fill: COL.streetBg,
    }, baseG);

    const scene = campusScene || {};
    const osm = osmData || {};
    const roads = (osm.roads && (Array.isArray(osm.roads.major) || Array.isArray(osm.roads.minor) || Array.isArray(osm.roads.rail)))
      ? osm.roads
      : (scene.roads || {});
    const parks = (Array.isArray(osm.parks) && osm.parks.length) ? osm.parks : (Array.isArray(scene.parks) ? scene.parks : []);
    const waterPolys = (Array.isArray(scene.waterPolygons) && scene.waterPolygons.length)
      ? scene.waterPolygons
      : (osm.water && Array.isArray(osm.water.polygons) ? osm.water.polygons : []);

    // парки
    const gp = svgEl('g', { class: 'jmap-street-parks' }, baseG);
    for (const p of parks) {
      const poly = p && (p.poly || p.polygon);
      if (!Array.isArray(poly) || poly.length < 3) continue;
      const kind = String((p && p.kind) || '');
      const fill = (kind === 'pitch' || kind === 'stadium' || kind === 'grass' || kind === 'playground')
        ? COL.pitch
        : ((kind === 'forest' || kind === 'wood') ? COL.wood : COL.park);
      svgEl('path', {
        d: polyPath(poly), fill, stroke: 'rgba(140,180,150,.35)', 'stroke-width': 0.8,
      }, gp);
    }

    // дороги
    const gRoads = svgEl('g', { class: 'jmap-street-roads' }, baseG);
    const drawLines = (arr, width, color) => {
      if (!Array.isArray(arr)) return;
      for (const r of arr) {
        const pts = Array.isArray(r) ? r : (r && (r.points || r.line));
        if (!Array.isArray(pts) || pts.length < 2) continue;
        const good = pts.filter(validPoint).map(normPoint);
        if (good.length < 2) continue;
        svgEl('path', {
          d: polylineD(good, false), fill: 'none', stroke: color, 'stroke-width': width,
          'stroke-linecap': 'round', 'stroke-linejoin': 'round',
        }, gRoads);
      }
    };
    drawLines(roads.major, 11, COL.roadCase);
    drawLines(roads.major, 8.4, COL.roadMajor);
    drawLines(roads.minor, 3.2, COL.roadMinor);
    drawLines(roads.rail, 2.0, COL.rail);

    // вода
    const gWater = svgEl('g', { class: 'jmap-street-water' }, baseG);
    for (const poly of waterPolys) {
      if (!Array.isArray(poly) || poly.length < 3) continue;
      svgEl('path', { d: polyPath(poly), fill: COL.water, stroke: 'none' }, gWater);
    }
    let axis = null;
    let riverW = 38;
    if (scene.river && Array.isArray(scene.river.axis) && scene.river.axis.length > 1) {
      axis = scene.river.axis;
      const w = numLike(scene.river.width);
      if (Number.isFinite(w) && w > 0) riverW = w;
    } else if (osm.water && osm.water.river && Array.isArray(osm.water.river.points) && osm.water.river.points.length > 1) {
      axis = osm.water.river.points;
      const w = numLike(osm.water.river.width);
      if (Number.isFinite(w) && w > 0) riverW = w;
    }
    if (axis) {
      const good = axis.filter(validPoint).map(normPoint);
      if (good.length > 1) {
        const d = polylineD(good, false);
        svgEl('path', {
          d, fill: 'none', stroke: COL.waterEdge, 'stroke-width': riverW + 10,
          'stroke-linecap': 'round', 'stroke-linejoin': 'round',
        }, gWater);
        svgEl('path', {
          d, fill: 'none', stroke: COL.water, 'stroke-width': riverW,
          'stroke-linecap': 'round', 'stroke-linejoin': 'round',
        }, gWater);
        svgEl('path', {
          d, fill: 'none', stroke: COL.waterHi, 'stroke-width': riverW * 0.42,
          'stroke-linecap': 'round', 'stroke-linejoin': 'round',
        }, gWater);
      }
    }

    // мосты
    const bridges = Array.isArray(osm.bridges) && osm.bridges.length ? osm.bridges : (Array.isArray(scene.bridges) ? scene.bridges : []);
    const gBridges = svgEl('g', { class: 'jmap-street-bridges' }, baseG);
    for (const b of bridges) {
      const pts = b && b.points;
      if (!Array.isArray(pts) || pts.length < 2) continue;
      const good = pts.filter(validPoint).map(normPoint);
      if (good.length < 2) continue;
      const isFoot = b.kind === 'footbridge' || b.kind === 'foot';
      svgEl('path', {
        d: polylineD(good, false), fill: 'none', stroke: '#FBF8F2', 'stroke-width': isFoot ? 5.5 : 11,
        'stroke-linecap': 'butt', 'stroke-linejoin': 'round',
      }, gBridges);
    }

    // деревья
    const trees = Array.isArray(scene.trees) ? scene.trees : [];
    if (trees.length) {
      const tones = { a: '#5F9C74', b: '#78B584', c: '#93C892', d: '#AFD7A2' };
      const gt = svgEl('g', { class: 'jmap-street-trees', opacity: 0.88 }, baseG);
      for (const t of trees) {
        if (!t || !isFiniteNum(numLike(t.x)) || !isFiniteNum(numLike(t.y))) continue;
        svgEl('circle', {
          cx: numLike(t.x).toFixed(1), cy: numLike(t.y).toFixed(1),
          r: ((numLike(t.r) || 4.6) * 0.78).toFixed(1),
          fill: tones[t.tone] || tones.a,
        }, gt);
      }
    }

    // контекстные здания OSM
    const ctxBuildings = Array.isArray(osm.buildings) ? osm.buildings : [];
    if (ctxBuildings.length) {
      const gctx = svgEl('g', { class: 'jmap-street-ctx' }, baseG);
      for (const b of ctxBuildings) {
        const poly = b && (b.poly || b.outer);
        if (!Array.isArray(poly) || poly.length < 3) continue;
        svgEl('path', {
          d: polyPath(poly, b.holes), fill: COL.ctx, stroke: COL.ctxStroke, 'stroke-width': 0.7,
          'fill-rule': 'evenodd',
        }, gctx);
      }
    }

    // корпуса кампуса
    const siteBuildings = siteData && Array.isArray(siteData.buildings)
      ? siteData.buildings.filter((b) => b && !b.archive && Array.isArray(b.outer) && b.outer.length >= 3)
      : [];
    if (siteBuildings.length) {
      const gb = svgEl('g', { class: 'jmap-street-buildings' }, baseG);
      for (const b of siteBuildings) {
        svgEl('path', {
          class: 'jmap-street-building',
          'data-atlas-id': b.atlasId != null ? b.atlasId : '',
          d: polyPath(b.outer, b.holes),
          fill: COL.bld,
          stroke: COL.bldStroke,
          'stroke-width': 1.3,
          'stroke-linejoin': 'round',
          'vector-effect': 'non-scaling-stroke',
          'fill-rule': 'evenodd',
        }, gb);
      }
      // подписи крупных корпусов (экранного размера, не масштабируются)
      const seen = new Set();
      for (const b of siteBuildings) {
        const text = LABELS_BY_ATLAS[b.atlasId];
        if (!text || seen.has(text)) continue;
        let x = NaN;
        let y = NaN;
        if (validPoint(b.center)) {
          x = numLike(b.center[0]);
          y = numLike(b.center[1]);
        } else {
          const bb = bboxOfPoints((b.outer || []).filter(validPoint).map(normPoint));
          if (!bb) continue;
          x = (bb.x0 + bb.x1) / 2;
          y = (bb.y0 + bb.y1) / 2;
        }
        seen.add(text);
        addLabel(x, y, text);
      }
    }

    const emptyScene = !osmData && !siteData && !campusScene;
    state.levelInfo = {
      kind: 'street',
      id: 0,
      bounds,
      w: null,
      h: null,
    };
    badge.textContent = 'Схема кампуса';
    note.textContent = emptyScene ? 'данные кампуса недоступны — показана только сетка' : '';
    if (emptyScene) drawGridOnly(bounds, '#F3F6FA');

    // двор ГУК (контуры site-layout, ориентиры, дорожки, КПП) и переход под Госпитальным
    buildYardLayer();
    ensureStreetDoc();
    ensureAccessDoc();
  }

  function drawGridOnly(bounds, fill) {
    const x0 = bounds.x0 - 200;
    const y0 = bounds.y0 - 200;
    const x1 = bounds.x1 + 200;
    const y1 = bounds.y1 + 200;
    svgEl('rect', {
      class: 'jmap-grid-bg', x: x0.toFixed(1), y: y0.toFixed(1),
      width: (x1 - x0).toFixed(1), height: (y1 - y0).toFixed(1), fill,
    }, baseG);
    const span = Math.max(x1 - x0, y1 - y0);
    const step = niceStep(span / 12);
    const g = svgEl('g', { class: 'jmap-grid' }, baseG);
    let count = 0;
    for (let x = Math.ceil(x0 / step) * step; x <= x1 && count < 120; x += step, count++) {
      svgEl('line', {
        x1: x.toFixed(1), y1: y0.toFixed(1), x2: x.toFixed(1), y2: y1.toFixed(1),
        stroke: COL.grid, 'stroke-width': 1, 'vector-effect': 'non-scaling-stroke', opacity: 0.55,
      }, g);
    }
    count = 0;
    for (let y = Math.ceil(y0 / step) * step; y <= y1 && count < 120; y += step, count++) {
      svgEl('line', {
        x1: x0.toFixed(1), y1: y.toFixed(1), x2: x1.toFixed(1), y2: y.toFixed(1),
        stroke: COL.grid, 'stroke-width': 1, 'vector-effect': 'non-scaling-stroke', opacity: 0.55,
      }, g);
    }
  }

  function addLabel(x, y, text) {
    const g = svgEl('g', { class: 'jmap-lbl' }, labelsG);
    const t = svgEl('text', {
      x: 0, y: 0,
      'text-anchor': 'middle',
      'dominant-baseline': 'central',
      'font-size': 11,
      'font-weight': 600,
      'font-family': "'Onest',system-ui,sans-serif",
      fill: '#3D5374',
      stroke: 'rgba(255,255,255,.86)',
      'stroke-width': 3,
      'paint-order': 'stroke',
      'stroke-linejoin': 'round',
      style: 'pointer-events:none;user-select:none',
    }, g);
    t.textContent = text;
    labels.push({ el: g, x, y });
  }

  // ── базовая карта: одиночный лист ─────────────────────────────────────────
  function renderSheet(meta, level) {
    const w = meta.w;
    const h = meta.h;
    state.levelInfo = { kind: 'sheet', id: Number(level), w, h, meta };

    svgEl('rect', {
      class: 'jmap-sheet-bg', x: 0, y: 0, width: w, height: h, fill: COL.sheetBg,
      stroke: COL.frame, 'stroke-width': 1, 'vector-effect': 'non-scaling-stroke',
    }, baseG);
    const img = svgEl('image', {
      class: 'jmap-img jmap-sheet-img',
      href: sheetImageUrl(level),
      x: 0, y: 0, width: w, height: h,
      preserveAspectRatio: 'none',
      'data-level': level,
    }, baseG);
    img.addEventListener('error', () => {
      if (destroyed) return;
      note.textContent = `план листа ${level} не загружен (${sheetImageUrl(level)} недоступен)`;
    });
    svgEl('rect', {
      class: 'jmap-frame', x: 0, y: 0, width: w, height: h, fill: 'none',
      stroke: COL.frame, 'stroke-width': 2, 'vector-effect': 'non-scaling-stroke',
    }, baseG);

    let b = '';
    if (meta.buildingName && meta.label) b = `${meta.buildingName} · ${meta.label} этаж`;
    else if (meta.label) b = `${meta.label} этаж · лист ${level}`;
    else b = `Лист ${level}`;
    badge.textContent = b;
    note.textContent = '';
  }

  // ── базовая карта: композит ───────────────────────────────────────────────
  function renderComposite(comp, level) {
    const parts = Array.isArray(comp.parts) ? comp.parts.filter((p) => p && typeof p === 'object') : [];
    if (!parts.length) {
      renderUnavailable(level, comp, 'у склейки нет частей');
      return;
    }
    const towerPart = parts.find((p) => p.role === 'tower') || parts[0];
    const tox = validPoint(towerPart.offset) ? numLike(towerPart.offset[0]) : 0;
    const leftAnchor = validPoint(anchors.left) ? numLike(anchors.left[0]) : 102;
    const rightAnchor = validPoint(anchors.right) ? numLike(anchors.right[0]) : 3184;
    const XL = tox + leftAnchor;
    const XR = tox + rightAnchor;

    let compW = numLike(comp.w);
    let compH = numLike(comp.h);
    if (!(Number.isFinite(compW) && compW > 0)) compW = 0;
    if (!(Number.isFinite(compH) && compH > 0)) compH = 0;
    const hasRotate = parts.some((p) => compositePartLayout(p, null).rotate !== 0);

    // размеры частей: индекс атласа → кэш → геометрический резерв (по offset/scale/швам).
    // offset — угол ограничивающего прямоугольника ПОСЛЕ поворота rotate (90/180/270 CW).
    const partInfos = parts.map((p) => {
      const levelId = numLike(p.level);
      const meta = sheetMeta(levelId);
      let dims = meta && meta.w > 0 && meta.h > 0 ? { w: meta.w, h: meta.h } : null;
      const cached = dimCache.get(levelId);
      if (!dims && cached && cached.w > 0 && cached.h > 0) dims = cached;
      if (!dims) {
        const sc0 = numLike(p.scale) > 0 ? numLike(p.scale) : 1;
        let ew = 0;
        let eh = 0;
        if (compH > 0) eh = compH / sc0;
        if (compW > 0) {
          if (p.role === 'south') ew = XL / sc0;
          else if (p.role === 'tower') ew = (XR - XL) / sc0;
          else if (p.role === 'north') ew = (compW - XR) / sc0;
          else ew = compW / sc0;
        }
        dims = { w: ew, h: eh };
        requestDims(levelId);
      }
      const lay = compositePartLayout(p, dims);
      return {
        part: p, level: levelId, role: p.role,
        title: p.title != null ? String(p.title) : (p.role ? String(p.role) : ''),
        rotate: lay.rotate, scale: lay.scale, offset: lay.offset,
        w: lay.w, h: lay.h, sw: lay.sw, sh: lay.sh, rotW: lay.rotW, rotH: lay.rotH,
        cx: lay.cx, cy: lay.cy, clip: lay.clip, meta,
      };
    });

    if (!compW || !compH) {
      // оценим габарит склейки по частям (у повёрнутых частей — размеры после поворота)
      let maxX = 0, maxY = 0;
      for (const pi of partInfos) {
        if (pi.rotW > 0) maxX = Math.max(maxX, pi.offset[0] + pi.rotW);
        if (pi.rotH > 0) maxY = Math.max(maxY, pi.offset[1] + pi.rotH);
      }
      if (!compW) compW = Math.ceil(maxX) || 10000;
      if (!compH) compH = Math.ceil(maxY) || 6000;
    }

    state.levelInfo = { kind: 'composite', id: Number(level), comp, w: compW, h: compH, rotated: hasRotate };

    // clipPath: первые три секции (south/tower/north, без поворота) всегда режутся по X-швам
    // XL/XR, сколько бы новых частей ни добавили (дворец, клуб, …). Новые и повёрнутые части —
    // по собственному прямоугольнику после поворота (offset — его левый верхний угол).
    defs.innerHTML = '';
    const clipRects = {
      south: { x: -10000, width: XL + 10000 },
      tower: { x: XL, width: Math.max(0, XR - XL) },
      north: { x: XR, width: Math.max(0, compW + 10000 - XR) },
    };
    const isLegacyRole = (pi) => (pi.role === 'south' || pi.role === 'tower' || pi.role === 'north') && pi.rotate === 0;
    // Южное крыло 120 в 9103: сверху (y<950 листа) край выступа сохраняется до X=3995,
    // ниже действует прежний шов XL; сечение — два непересекающихся прямоугольника.
    const south120 = partInfos.find((pi) => pi.role === 'south' && pi.rotate === 0 && isSchemeSheet(pi.level));
    let southTopExt = null;
    if (south120) {
      const offX = validPoint(south120.offset) ? (numLike(south120.offset[0]) || 0) : 0;
      const offY = validPoint(south120.offset) ? (numLike(south120.offset[1]) || 0) : 0;
      const topX = offX + SCHEME120_TOP_X * south120.scale;
      const topY = offY + SCHEME120_TOP_Y * south120.scale;
      if (topX > XL + 1e-6 && topY > 1e-6) southTopExt = { x: -10000, width: topX + 10000, height: topY };
    }
    const needRoleClipped = partInfos.some((pi) => isLegacyRole(pi) && clipRects[pi.role].width > 0);
    if (needRoleClipped) {
      for (const role of ['south', 'tower', 'north']) {
        const cr = clipRects[role];
        if (!(cr.width > 0)) continue;
        const cp = svgEl('clipPath', { id: `${uid}-clip-${role}`, clipPathUnits: 'userSpaceOnUse' }, defs);
        if (role === 'south' && southTopExt) {
          svgEl('rect', {
            x: southTopExt.x.toFixed(2), y: 0, width: southTopExt.width.toFixed(2), height: southTopExt.height.toFixed(2),
          }, cp);
          const hRest = Math.max(0, compH - southTopExt.height);
          if (hRest > 1e-6) {
            svgEl('rect', {
              x: cr.x.toFixed(2), y: southTopExt.height.toFixed(2), width: cr.width.toFixed(2), height: hRest.toFixed(2),
            }, cp);
          }
        } else {
          svgEl('rect', {
            x: cr.x.toFixed(2), y: 0, width: cr.width.toFixed(2), height: compH.toFixed(2),
          }, cp);
        }
      }
    }
    // 120 (ручная схема) занимает три непересекающихся прямоугольника листа; у остальных
    // растровых частей (дворец 111 и др.) вычитаем ТОЛЬКО их, а не весь bbox южного крыла, —
    // стена 313 и остальные чужие штрихи вне занятой части 120 остаются видны. Для 9104
    // (нет 120) список пуст — прежние клипы не меняются.
    const manualRects = [];
    for (const pi of partInfos) {
      if (!isSchemeSheet(pi.level) || pi.rotate !== 0) continue;
      const offX = validPoint(pi.offset) ? (numLike(pi.offset[0]) || 0) : 0;
      const offY = validPoint(pi.offset) ? (numLike(pi.offset[1]) || 0) : 0;
      manualRects.push(...scheme120FootprintCommon({ ox: offX, oy: offY, scale: pi.scale }));
    }
    const manualHoles = manualRects.map((r) => ({ x: r.x0, y: r.y0, w: r.x1 - r.x0, h: r.y1 - r.y0 }));
    partInfos.forEach((pi, idx) => {
      if (isLegacyRole(pi) && clipRects[pi.role].width > 0) return;
      if (!(pi.clip.w > 0) || !(pi.clip.h > 0)) return;
      const base = [{ x: pi.clip.x, y: pi.clip.y, w: pi.clip.w, h: pi.clip.h }];
      const rects = manualHoles.length ? subtractRectSet(base, manualHoles) : base;
      const cp = svgEl('clipPath', { id: `${uid}-pclip-${idx}`, clipPathUnits: 'userSpaceOnUse' }, defs);
      for (const r of rects) {
        svgEl('rect', {
          x: r.x.toFixed(2), y: r.y.toFixed(2),
          width: r.w.toFixed(2), height: r.h.toFixed(2),
        }, cp);
      }
    });

    // Белый лист + группа планов с mix-blend-mode:multiply в изолированном контексте:
    // белые подложки растров не затирают дворец, клуб и крылья друг друга.
    const paper = svgEl('g', { class: 'jmap-paper', style: 'isolation:isolate' }, baseG);
    svgEl('rect', {
      class: 'jmap-sheet-bg', x: 0, y: 0, width: compW, height: compH, fill: COL.sheetBg,
      stroke: COL.frame, 'stroke-width': 1, 'vector-effect': 'non-scaling-stroke',
    }, paper);
    const partsG = svgEl('g', {
      class: 'jmap-parts',
      style: 'mix-blend-mode:multiply;isolation:isolate',
    }, paper);
    const compIdForBlend = Number(comp.id != null ? comp.id : level);
    // 9101–9103: растровые листы (включая повёрнутый дворец) умножаются на соседние
    // внутри изолированной группы .jmap-parts, поэтому белая бумага дворца не стирает
    // штрихи 109/62 (9101), 106/119 (9102), 104/111 (9103). Ручная схема 120 (9103),
    // 9104/9105 и остальные сборки сохраняют прежний режим.
    const multiplyRasterParts = compIdForBlend === 9101 || compIdForBlend === 9102 || compIdForBlend === 9103;

    partInfos.forEach((pi, idx) => {
      if (!(pi.w > 0) || !(pi.h > 0)) return;
      let clip = null;
      if (isLegacyRole(pi) && clipRects[pi.role].width > 0) {
        clip = `url(#${uid}-clip-${pi.role})`;
      } else {
        clip = `url(#${uid}-pclip-${idx})`;
      }
      const wrap = svgEl('g', {
        class: 'jmap-part',
        'data-level': String(pi.level),
        'data-part-role': pi.role || '',
        'data-part-title': pi.title,
        'data-part-rotate': String(pi.rotate),
        'clip-path': clip,
        // 9101–9103: каждый raster-лист, включая повёрнутый дворец с его clip, накладывается
        // на соседние через multiply внутри изолированной группы .jmap-parts — белый низ
        // дворца не стирает чужие штрихи на перекрытии. Ручная схема 120 (9103) не трогается;
        // маршрутные треки/подписи — вне группы.
        style: multiplyRasterParts && !isSchemeSheet(pi.level) ? 'mix-blend-mode:multiply' : null,
      }, partsG);
      const ttl = svgEl('title', {}, wrap);
      ttl.textContent = `${pi.title || pi.role || 'часть'} · лист ${pi.level}`;
      const img = svgEl('image', {
        class: 'jmap-img jmap-part-img',
        href: sheetImageUrl(pi.level, comp.id != null ? comp.id : level),
        x: '0',
        y: '0',
        width: pi.sw.toFixed(2),
        height: pi.sh.toFixed(2),
        preserveAspectRatio: 'none',
        'data-level': pi.level,
        'data-part-role': pi.role || '',
        'data-part-title': pi.title,
        'data-part-rotate': String(pi.rotate),
        transform: `translate(${pi.cx.toFixed(2)} ${pi.cy.toFixed(2)}) rotate(${pi.rotate}) translate(${(-pi.sw / 2).toFixed(2)} ${(-pi.sh / 2).toFixed(2)})`,
      }, wrap);
      img.addEventListener('error', () => {
        if (destroyed) return;
        const msg = `часть листа ${pi.level} не загружена`;
        note.textContent = note.textContent ? `${note.textContent}; ${msg}` : msg;
      });
    });

    svgEl('rect', {
      class: 'jmap-frame', x: 0, y: 0, width: compW, height: compH, fill: 'none',
      stroke: COL.frame, 'stroke-width': 2, 'vector-effect': 'non-scaling-stroke',
    }, baseG);

    // подпись склейки (число частей/этаж) приходит из composites.json; без неё —
    // нейтральный этаж, без устаревших «3 секции» на 4- и 5-частных этажах
    badge.textContent = comp.label
      ? String(comp.label)
      : (comp.floor != null ? `${comp.floor} этаж` : `Склейка ${level}`);
    note.textContent = '';
    drawWash(0, 0, compW, compH, 0.32);
  }

  // ── базовая карта: лист недоступен / пусто ────────────────────────────────
  function fallbackLevelBounds(level) {
    const bb = stepsBBox(level);
    if (bb) {
      const cx = (bb.x0 + bb.x1) / 2;
      const cy = (bb.y0 + bb.y1) / 2;
      const span = Math.max(bb.x1 - bb.x0, bb.y1 - bb.y0, 200);
      const half = Math.max(span * 0.6, 320);
      return { x0: cx - half, y0: cy - half, x1: cx + half, y1: cy + half };
    }
    return { x0: 0, y0: 0, x1: 1000, y1: 1000 };
  }

  function renderUnavailable(level, comp, reasonText) {
    const bounds = fallbackLevelBounds(level);
    state.levelInfo = {
      kind: 'unavailable',
      id: level,
      comp: comp || null,
      bounds,
      w: null,
      h: null,
      reason: reasonText || '',
    };
    drawGridOnly(bounds, COL.unavailableBg);
    badge.textContent = level === null || level === undefined
      ? 'Уровень не указан'
      : `Лист ${level} недоступен`;
    note.textContent = reasonText
      ? `лист недоступен (${reasonText}) — шаги показаны в координатах листа`
      : 'лист недоступен — показаны только координаты шагов маршрута';
  }

  // ── двор ГУК на уличной схеме: контуры, ориентиры, дорожки, КПП ───────────
  const YARD_FONT = "'Onest',system-ui,sans-serif";

  function estimateTextW(text, size, pad) {
    return Math.max(28, Math.ceil(String(text || '').length * size * 0.62) + pad);
  }

  function rectsOverlap(a, b, gap) {
    const g = gap || 0;
    return !(a.x + a.w + g <= b.x || b.x + b.w + g <= a.x || a.y + a.h + g <= b.y || b.y + b.h + g <= a.y);
  }

  function midpointOfPolyline(pts) {
    if (!Array.isArray(pts) || !pts.length) return [0, 0];
    if (pts.length === 1) return [pts[0][0], pts[0][1]];
    let total = 0;
    for (let i = 0; i < pts.length - 1; i++) total += Math.hypot(pts[i + 1][0] - pts[i][0], pts[i + 1][1] - pts[i][1]);
    let target = total / 2;
    for (let i = 0; i < pts.length - 1; i++) {
      const dx = pts[i + 1][0] - pts[i][0];
      const dy = pts[i + 1][1] - pts[i][1];
      const len = Math.hypot(dx, dy);
      if (len < 1e-9) continue;
      if (target <= len) {
        const t = target / len;
        return [pts[i][0] + dx * t, pts[i][1] + dy * t];
      }
      target -= len;
    }
    const last = pts[pts.length - 1];
    return [last[0], last[1]];
  }

  // Активный КПП и использованные входы по шагам маршрута текущего уровня/маршрута.
  function detectGateUsage(activeIdx) {
    const gates = (yardModel && yardModel.gates) || [];
    const used = new Set();
    const norm = (s) => String(s || '').toLowerCase().replace(/№/g, ' ').replace(/\s+/g, ' ').trim();
    const mentions = (step) => {
      const txt = norm(`${step.title || ''} ${step.detail || ''} ${step.text || ''}`);
      if (!txt) return null;
      for (const g of gates) {
        const lbl = norm(g.label);
        if (lbl && txt.includes(lbl)) return g.id;
        if (g.id === 'gate:1' && /проходн\w*\s*(№\s*)?1\b/.test(txt)) return g.id;
        if (g.id === 'gate:2' && /проходн\w*\s*(№\s*)?2\b/.test(txt)) return g.id;
        if (g.id === 'gate:portal' && /портал/.test(txt)) return g.id;
      }
      return null;
    };
    const gateOfStep = (step) => {
      if (!step) return null;
      for (const key of ['from', 'to', 'gate', 'gateId', 'entry', 'entryGate', 'exitGate']) {
        const v = step[key];
        if (typeof v !== 'string') continue;
        const g = gates.find((x) => x.id === v);
        if (g) return g.id;
      }
      const byText = mentions(step);
      if (byText) return byText;
      if (isStreetLevel(step.level)) {
        const pts = pointsOf(step);
        if (pts.length) {
          const cand = isNonGraphicKind(step.kind) ? [pts[pts.length - 1]] : pts;
          for (const p of cand) {
            for (const g of gates) {
              if (Math.hypot(p[0] - g.point[0], p[1] - g.point[1]) <= 2.6) return g.id;
            }
          }
        }
      }
      return null;
    };
    const steps = state.steps || [];
    let activeIdxGate = null;
    for (let i = 0; i < steps.length; i++) {
      const gid = gateOfStep(steps[i]);
      if (!gid) continue;
      used.add(gid);
      if (i === activeIdx) activeIdxGate = gid;
    }
    let activeGate = null;
    if (activeIdx >= 0 && activeIdxGate) activeGate = activeIdxGate;
    else if (used.size === 1) activeGate = [...used][0];
    else if (used.size > 1 && activeIdx >= 0) {
      // активный шаг не на улице — подсвечиваем КПП ближайшего по номеру шага
      let best = -1;
      for (let i = 0; i < steps.length; i++) {
        if (gateOfStep(steps[i]) && (best < 0 || Math.abs(i - activeIdx) < Math.abs(best - activeIdx))) best = i;
      }
      if (best >= 0) activeGate = gateOfStep(steps[best]);
    }
    return { activeId: activeGate, used };
  }

  function addYardPath(parent, pts, cls, stroke, width, dash, extra) {
    if (!Array.isArray(pts) || pts.length < 2) return null;
    return svgEl('path', {
      class: cls,
      d: polylineD(pts, false),
      fill: 'none',
      stroke,
      'stroke-width': width,
      'stroke-linecap': 'round',
      'stroke-linejoin': 'round',
      'stroke-dasharray': dash || null,
      'vector-effect': 'non-scaling-stroke',
      'pointer-events': 'none',
      ...(extra || {}),
    }, parent);
  }

  function buildYardLayer() {
    yardG.innerHTML = '';
    yardIconsG.innerHTML = '';
    yardLabelsG.innerHTML = '';
    yardLayers = null;
    yardLabelK = 0;
    const anchors = [];
    const iconByGate = new Map();

    // 1) Контуры ГУК из site-layout (дворец, клубный, высотка, крылья; части южного крыла)
    const contoursG = svgEl('g', { class: 'jmap-yard-contours' }, yardG);
    const shapeOf = (b, outer, holes) => {
      if (!Array.isArray(outer) || outer.length < 3) return;
      const p = svgEl('path', {
        class: 'jmap-yard-contour',
        'data-atlas-id': b.atlasId != null ? String(b.atlasId) : '',
        d: polyPath(outer, holes),
        fill: COL.yardFill,
        stroke: COL.yardStroke,
        'stroke-width': 1.7,
        'stroke-linejoin': 'round',
        'vector-effect': 'non-scaling-stroke',
        'fill-rule': 'evenodd',
      }, contoursG);
      const t = svgEl('title', {}, p);
      t.textContent = `${b.name || 'ГУК'} — контур из site-layout`;
    };
    if (siteData && Array.isArray(siteData.buildings)) {
      for (const b of siteData.buildings) {
        if (!b || b.archive) continue;
        const isGuk = b.group === 'guk' || GUK_GROUP_ATLAS_IDS.has(numLike(b.atlasId));
        if (!isGuk) continue;
        shapeOf(b, b.outer, b.holes);
        if (Array.isArray(b.parts)) for (const part of b.parts) if (part) shapeOf(b, part.outer, part.holes);
      }
    }

    // 2) Дорожки двора (схематично) + рёбра zone:"yard" из access, если слой пришёл
    const pathsG = svgEl('g', { class: 'jmap-yard-paths' }, yardG);
    const P = (yardModel && yardModel.paths) || {};
    const accessPolys = (yardModel && yardModel.accessPaths) || [];
    if (accessPolys.length) {
      // рёбра zone:"yard" слоя access (те же координаты контракта, с плавными via)
      for (const poly of accessPolys) {
        addYardPath(pathsG, poly, 'jmap-yard-path jmap-yard-path-access', COL.yardPath, 1.8, '5 4');
      }
    } else {
      for (const key of ['gate1', 'gate2', 'doorRight', 'doorLeft']) {
        addYardPath(pathsG, P[key], 'jmap-yard-path', COL.yardPath, 1.8, '5 4');
      }
      addYardPath(pathsG, P.tunnel, 'jmap-yard-tunnel', COL.yardTunnel, 2.2, '5 4');
    }
    addYardPath(pathsG, P.monumentRing, 'jmap-yard-ring', COL.yardPath, 1.5, '3 3');
    if (pathsG.childNodes.length) {
      const pt = svgEl('title', {}, pathsG);
      pt.textContent = 'Двор ГУК: схема проходов (пунктир — схематичные дорожки и тоннель)';
    }

    // 2б) Пешеходный переход под Госпитальным на реальном участке street.json.
    // Если маршрут сам идёт по нему, пунктир рисуется в слое маршрута (белый кант + синий трек).
    let routeUsesTunnel = false;
    if (streetTunnelPts && streetTunnelPts.length >= 2) {
      routeUsesTunnel = (state.steps || []).some((st) => {
        if (!st || !isStreetLevel(st.level) || isNonGraphicKind(st.kind)) return false;
        const pts = pointsOf(st);
        if (pts.length < 2) return false;
        return analyzeStepPath(pts, { k: 1, tunnel: streetTunnelPts }).dashed.length > 0;
      });
      const tunnelG = svgEl('g', { class: 'jmap-street-tunnel-group' }, yardG);
      const tt = svgEl('title', {}, tunnelG);
      tt.textContent = 'Пешеходный переход под Госпитальным переулком';
      if (!routeUsesTunnel) {
        addYardPath(tunnelG, streetTunnelPts, 'jmap-street-tunnel-casing', '#FFFFFF', 6, null);
        addYardPath(tunnelG, streetTunnelPts, 'jmap-street-tunnel', '#5F7393', 2.6, '6 5', { 'data-tunnel': '1' });
      }
    }

    // 3) Иконки ориентиров и КПП (экранный размер, привязаны к мировым координатам)
    const iconsG = svgEl('g', { class: 'jmap-yard-icons' }, yardIconsG);
    const lm = (yardModel && yardModel.landmarks) || {};
    if (lm.monument) {
      const g = svgEl('g', { class: 'jmap-yard-icon jmap-yard-icon-monument', 'data-yard-icon': 'monument', 'pointer-events': 'none' }, iconsG);
      svgEl('circle', { cx: 0, cy: 0, r: 5.4, fill: '#F6EBD2', stroke: '#8A6A3B', 'stroke-width': 1.6 }, g);
      svgEl('circle', { cx: 0, cy: 0, r: 1.9, fill: '#8A6A3B' }, g);
      const t = svgEl('title', {}, g); t.textContent = 'Памятник во дворе ГУК';
      anchors.push({ el: g, x: lm.monument.point[0], y: lm.monument.point[1] });
    }
    if (lm.fountain) {
      const g = svgEl('g', { class: 'jmap-yard-icon jmap-yard-icon-fountain', 'data-yard-icon': 'fountain', 'pointer-events': 'none' }, iconsG);
      svgEl('circle', { cx: 0, cy: 0, r: 6.2, fill: '#BCE4F2', stroke: '#3F93B8', 'stroke-width': 1.6 }, g);
      svgEl('circle', { cx: 0, cy: 0, r: 2.6, fill: 'none', stroke: '#3F93B8', 'stroke-width': 1.1 }, g);
      svgEl('circle', { cx: 0, cy: 0, r: 0.9, fill: '#3F93B8' }, g);
      const t = svgEl('title', {}, g); t.textContent = 'Фонтан во дворе ГУК';
      anchors.push({ el: g, x: lm.fountain.point[0], y: lm.fountain.point[1] });
    }
    for (const gate of (yardModel.gates || [])) {
      const g = svgEl('g', {
        class: 'jmap-yard-gate-icon',
        'data-gate': gate.id,
        'data-yard-gate-icon': '1',
        'pointer-events': 'none',
      }, iconsG);
      const bg = svgEl('rect', {
        x: -7, y: -7, width: 14, height: 14, rx: 4,
        fill: '#FFFFFF', stroke: '#7C8BA3', 'stroke-width': 1.6,
      }, g);
      const glyph = svgEl('path', {
        d: 'M-3.4 3.5 V-2.4 M3.4 3.5 V-2.4 M-4.2 -3.2 H4.2',
        fill: 'none', stroke: '#4A5A72', 'stroke-width': 1.7,
        'stroke-linecap': 'round', 'stroke-linejoin': 'round',
      }, g);
      const t = svgEl('title', {}, g);
      t.textContent = `${gate.label} — вход на территорию ГУК`;
      anchors.push({ el: g, x: gate.point[0], y: gate.point[1] });
      iconByGate.set(gate.id, { bg, glyph, id: gate.id });
    }

    // 4) Экранные таблички: у каждого КПП именная, ориентиры, подписи переходов
    const labelsHost = svgEl('g', { class: 'jmap-yard-labels', 'pointer-events': 'none' }, yardLabelsG);
    const labels = [];
    for (const gate of (yardModel.gates || [])) {
      const text = gate.label;
      const wRest = estimateTextW(text, 10.5, 16);
      const hRest = 19;
      const wActive = estimateTextW(text, 12, 22);
      const hActive = 23;
      const el = svgEl('g', {
        class: 'jmap-yard-label jmap-gate-label',
        'data-gate-label': gate.id,
        'pointer-events': 'none',
      }, labelsHost);
      const rectRest = svgEl('rect', {
        class: 'jmap-gate-plate jmap-gate-plate-rest',
        x: (-wRest / 2).toFixed(1), y: (-hRest / 2).toFixed(1), width: wRest, height: hRest, rx: 9.5,
        fill: 'rgba(255,255,255,.95)', stroke: COL.gateBorder, 'stroke-width': 1,
      }, el);
      const rectUsed = svgEl('rect', {
        class: 'jmap-gate-plate jmap-gate-plate-used',
        x: (-wRest / 2).toFixed(1), y: (-hRest / 2).toFixed(1), width: wRest, height: hRest, rx: 9.5,
        fill: '#EEF3FF', stroke: COL.route, 'stroke-width': 1.3, display: 'none',
      }, el);
      const rectActive = svgEl('rect', {
        class: 'jmap-gate-plate jmap-gate-plate-active',
        x: (-wActive / 2).toFixed(1), y: (-hActive / 2).toFixed(1), width: wActive, height: hActive, rx: 11.5,
        fill: COL.route, stroke: '#FFFFFF', 'stroke-width': 1.5, display: 'none',
      }, el);
      const t = svgEl('text', {
        class: 'jmap-gate-text', x: 0, y: 0.5,
        'text-anchor': 'middle', 'dominant-baseline': 'central',
        'font-family': YARD_FONT, 'font-size': 10.5, 'font-weight': 600, fill: COL.ink,
      }, el);
      t.textContent = text;
      labels.push({
        kind: 'gate', id: gate.id, text, x: gate.point[0], y: gate.point[1], dx: 0, dy: -24,
        el, rectRest, rectUsed, rectActive, textEl: t, wRest, hRest, wActive, hActive,
      });
    }
    const addChip = (kind, id, text, x, y, dx, dy, minK, priority) => {
      const w = estimateTextW(text, 10.5, 14);
      const h = 18;
      const el = svgEl('g', {
        class: `jmap-yard-label jmap-yard-label-${kind}`,
        'data-yard-label': id,
        'pointer-events': 'none',
      }, labelsHost);
      svgEl('rect', {
        class: 'jmap-yard-chip', x: (-w / 2).toFixed(1), y: (-h / 2).toFixed(1), width: w, height: h, rx: 9,
        fill: 'rgba(255,255,255,.93)', stroke: '#D5DEEA', 'stroke-width': 1,
      }, el);
      const t = svgEl('text', {
        class: 'jmap-yard-chip-text', x: 0, y: 0.5,
        'text-anchor': 'middle', 'dominant-baseline': 'central',
        'font-family': YARD_FONT, 'font-size': 10.5, 'font-weight': 600, fill: COL.ink,
      }, el);
      t.textContent = text;
      labels.push({ kind, id, text, x, y, dx, dy, minK, priority, w, h, el });
    };
    if (lm.monument) addChip('landmark', 'monument', lm.monument.label || 'Памятник', lm.monument.point[0], lm.monument.point[1], 0, -23, 1.5, 1);
    if (lm.fountain) addChip('landmark', 'fountain', lm.fountain.label || 'Фонтан', lm.fountain.point[0], lm.fountain.point[1], 0, 21, 1.5, 2);
    if (P.tunnel && P.tunnel.length >= 2) {
      const mid = midpointOfPolyline(P.tunnel);
      addChip('minor', 'yard-tunnel', 'Тоннель', mid[0], mid[1], 0, 15, 2.3, 3);
    }
    if (streetTunnelPts && streetTunnelPts.length >= 2) {
      const mid = midpointOfPolyline(streetTunnelPts);
      addChip('minor', 'street-tunnel', 'Подземный переход', mid[0], mid[1], 0, 18, 2.0, 4);
    }

    yardLayers = { anchors, iconByGate, labels };
    updateYardCam();
  }

  function styleYardGate(e, active, used) {
    e.rectRest.setAttribute('display', active || used ? 'none' : '');
    e.rectUsed.setAttribute('display', !active && used ? '' : 'none');
    e.rectActive.setAttribute('display', active ? '' : 'none');
    e.textEl.setAttribute('fill', active ? '#FFFFFF' : COL.ink);
    e.textEl.setAttribute('font-size', active ? '12' : (used ? '11' : '10.5'));
    e.textEl.setAttribute('font-weight', active ? '700' : '600');
    e.el.setAttribute('data-state', active ? 'active' : (used ? 'used' : 'idle'));
  }

  function styleYardIcons() {
    if (!yardLayers) return;
    for (const [id, icon] of yardLayers.iconByGate) {
      const active = yardActive.activeId === id;
      const used = !!(yardActive.used && yardActive.used.has(id));
      icon.bg.setAttribute('fill', active ? COL.route : (used ? '#EEF3FF' : '#FFFFFF'));
      icon.bg.setAttribute('stroke', active ? '#FFFFFF' : (used ? COL.route : '#7C8BA3'));
      icon.glyph.setAttribute('stroke', active ? '#FFFFFF' : (used ? '#1B49C8' : '#4A5A72'));
    }
  }

  // Пины (точки старта/финиша/маркеры) — таблички и иконки не должны их закрывать.
  function pinLabelExclusion(type) {
    if (type === 'end' || type === 'route-end') return 13.5;
    if (type === 'start' || type === 'route-start') return 11.5;
    if (type === 'gap') return 12.5;
    if (type === 'kind') return 11.5;
    return 6;
  }

  function circleHitsRect(cx, cy, r, rect) {
    const nx = clamp(cx, rect.x, rect.x + rect.w);
    const ny = clamp(cy, rect.y, rect.y + rect.h);
    return Math.hypot(cx - nx, cy - ny) < r;
  }

  // Экранные отрезки всех линий маршрута текущего уровня (активной и неактивных).
  function routeScreenSegments() {
    const segs = [];
    const k = state.k || 1;
    const tx = state.tx;
    const ty = state.ty;
    for (const d of lineDescs) {
      const pts = d.pts;
      if (!Array.isArray(pts) || pts.length < 2) continue;
      for (let i = 0; i < pts.length - 1; i++) {
        segs.push([tx + pts[i][0] * k, ty + pts[i][1] * k, tx + pts[i + 1][0] * k, ty + pts[i + 1][1] * k]);
      }
    }
    return segs;
  }

  function countLineHits(rect, segs, pad) {
    let hits = 0;
    const rx = rect.x - pad;
    const ry = rect.y - pad;
    const rw = rect.w + pad * 2;
    const rh = rect.h + pad * 2;
    for (const s of segs) {
      if (segIntersectsRect(s[0], s[1], s[2], s[3], rx, ry, rw, rh)) hits++;
    }
    return hits;
  }

  function gateLabelCandidates(w, h) {
    const dx = w / 2 + 24;
    const dy = h / 2 + 24;
    const ddx = w / 2 + 15;
    const ddy = h / 2 + 15;
    return [
      { dx: 0, dy: -dy }, // сверху
      { dx: 0, dy }, // снизу
      { dx: -dx, dy: 0 }, // слева
      { dx, dy: 0 }, // справа
      { dx: -ddx, dy: -ddy },
      { dx: ddx, dy: -ddy },
      { dx: -ddx, dy: ddy },
      { dx: ddx, dy: ddy },
      { dx: 0, dy: -(h / 2 + 50) },
    ];
  }

  // Раскладка табличек в экранных px: активная табличка КПП всегда в кадре, смещается
  // в свободную от линий и пинов сторону; ориентиры (памятник, фонтан) остаются;
  // остальные КПП/подписи при нехватке места (линия, пин, другая табличка, край кадра)
  // скрываются на низком зуме и показываются все, когда двор в кадре.
  function updateYardCam() {
    if (!yardLayers) return;
    const k = state.k || 1;
    const inv = 1 / k;
    const invStr = `scale(${inv.toFixed(5)})`;
    for (const a of yardLayers.anchors) {
      a.el.setAttribute('transform', `translate(${a.x.toFixed(2)} ${a.y.toFixed(2)}) ${invStr}`);
    }
    styleYardIcons();
    const a = availRect();
    const tx = state.tx;
    const ty = state.ty;
    const placed = [];
    const segs = routeScreenSegments();
    const pins = markers.map((m) => ({ x: tx + m.x * k, y: ty + m.y * k, r: pinLabelExclusion(m.type) }));
    const gates = yardLayers.labels.filter((e) => e.kind === 'gate');
    const activeEntry = gates.find((e) => e.id === yardActive.activeId) || null;
    const landmarks = yardLayers.labels.filter((e) => e.kind === 'landmark').sort((p, q) => (p.priority || 0) - (q.priority || 0));
    const minors = yardLayers.labels.filter((e) => e.kind === 'minor').sort((p, q) => (p.priority || 0) - (q.priority || 0));
    const restGates = gates.filter((e) => e !== activeEntry).sort((p, q) => {
      const up = yardActive.used && yardActive.used.has(p.id) ? 0 : 1;
      const uq = yardActive.used && yardActive.used.has(q.id) ? 0 : 1;
      return up - uq;
    });

    const hide = (e) => { e.el.style.display = 'none'; e.el.setAttribute('display', 'none'); };
    const show = (e, cx, cy) => {
      e.el.style.display = '';
      e.el.removeAttribute('display');
      e.el.setAttribute('transform', `translate(${((cx - tx) * inv).toFixed(4)} ${((cy - ty) * inv).toFixed(4)}) ${invStr}`);
    };
    const hitsPinOrLabel = (rect, gap) => {
      for (const p of pins) if (circleHitsRect(p.x, p.y, p.r, rect)) return true;
      for (const q of placed) if (rectsOverlap(rect, q, gap)) return true;
      return false;
    };

    for (const e of gates) {
      const active = activeEntry === e;
      const used = !!(yardActive.used && yardActive.used.has(e.id));
      styleYardGate(e, active, used);
    }

    // 1) активный КПП — всегда в кадре; выбираем сторону без пинов/табличек и с минимумом линий
    if (activeEntry) {
      const e = activeEntry;
      const w = e.wActive;
      const h = e.hActive;
      const cands = gateLabelCandidates(w, h).map((c) => {
        let cx = tx + e.x * k + c.dx;
        let cy = ty + e.y * k + c.dy;
        const m = 6;
        cx = w + 2 * m <= a.w ? clamp(cx, a.x + m + w / 2, a.x + a.w - m - w / 2) : a.x + a.w / 2;
        cy = h + 2 * m <= a.h ? clamp(cy, a.y + m + h / 2, a.y + a.h - m - h / 2) : a.y + a.h / 2;
        const rect = { x: cx - w / 2, y: cy - h / 2, w, h };
        return { cx, cy, rect, pinHit: hitsPinOrLabel(rect, 3), lineHits: countLineHits(rect, segs, 6.5) };
      });
      const clean = cands.filter((v) => !v.pinHit);
      const pool = clean.length ? clean : cands;
      let best = pool[0];
      for (const v of pool) if (v.lineHits < best.lineHits) best = v;
      show(e, best.cx, best.cy);
      placed.push(best.rect);
    }

    // 2) ориентиры (памятник, фонтан) — предпочитаем сторону без линии и без пинов,
    // при тесноте ориентир всё равно остаётся (если есть место в кадре)
    const tryPlaceChip = (e, gap, requireCleanLine) => {
      const cands = [{ dx: e.dx, dy: e.dy }];
      const rx = e.w / 2 + 15;
      const ry = e.h / 2 + 13;
      cands.push({ dx: e.dx - rx, dy: 0 }, { dx: e.dx + rx, dy: 0 }, { dx: 0, dy: -ry }, { dx: 0, dy: ry });
      cands.push({ dx: e.dx, dy: e.dy - 21 }, { dx: e.dx, dy: e.dy + 21 });
      let best = null;
      for (const c of cands) {
        const cx = tx + e.x * k + c.dx;
        const cy = ty + e.y * k + c.dy;
        const rect = { x: cx - e.w / 2, y: cy - e.h / 2, w: e.w, h: e.h };
        const inside = rect.x >= a.x + 2 && rect.y >= a.y + 2 && rect.x + e.w <= a.x + a.w - 2 && rect.y + e.h <= a.y + a.h - 2;
        if (!inside) continue;
        if (hitsPinOrLabel(rect, gap)) continue;
        const lineHits = countLineHits(rect, segs, 6.5);
        if (requireCleanLine && lineHits > 0) continue;
        if (!best || lineHits < best.lineHits) best = { cx, cy, rect, lineHits };
        if (lineHits === 0) break;
      }
      return best;
    };
    for (const e of landmarks) {
      if (k < (e.minK || 0)) { hide(e); continue; }
      const pos = tryPlaceChip(e, 2, false);
      if (!pos) { hide(e); continue; }
      show(e, pos.cx, pos.cy);
      placed.push(pos.rect);
    }
    // 3) остальные КПП: сдержанные; только в свободном месте (без линии, пина, чужой таблички);
    // на низком зуме при тесноте скрываются, во дворике (зум) остаются все
    for (const e of restGates) {
      const w = e.wRest;
      const h = e.hRest;
      const cands = gateLabelCandidates(w, h);
      let chosen = null;
      for (const c of cands) {
        const cx = tx + e.x * k + c.dx;
        const cy = ty + e.y * k + c.dy;
        const rect = { x: cx - w / 2, y: cy - h / 2, w, h };
        const inside = rect.x >= a.x + 2 && rect.y >= a.y + 2 && rect.x + w <= a.x + a.w - 2 && rect.y + h <= a.y + a.h - 2;
        if (!inside) continue;
        if (hitsPinOrLabel(rect, 3)) continue;
        if (countLineHits(rect, segs, 6.5) > 0) continue;
        chosen = { cx, cy, rect };
        break;
      }
      if (!chosen) { hide(e); continue; }
      show(e, chosen.cx, chosen.cy);
      placed.push(chosen.rect);
    }
    // 4) второстепенные подписи (тоннели) — только в свободном месте
    for (const e of minors) {
      if (k < (e.minK || 0)) { hide(e); continue; }
      const pos = tryPlaceChip(e, 2, true);
      if (!pos) { hide(e); continue; }
      show(e, pos.cx, pos.cy);
      placed.push(pos.rect);
    }
    // занятые табличками двора области (экранные px) — для раскладки подписей концов
    yardLayers.screenPlaced = placed;
  }

  // ── рендер базовой карты ──────────────────────────────────────────────────
  function drawWash(x, y, w, h, opacity) {
    if (!(w > 0) || !(h > 0)) return;
    svgEl('rect', {
      class: 'jmap-wash',
      x: Number(x).toFixed(1), y: Number(y).toFixed(1),
      width: Number(w).toFixed(1), height: Number(h).toFixed(1),
      fill: `rgba(255,255,255,${opacity})`,
      'pointer-events': 'none',
    }, washG);
  }

  function renderBase(level) {
    baseG.innerHTML = '';
    washG.innerHTML = '';
    yardG.innerHTML = '';
    yardIconsG.innerHTML = '';
    yardLabelsG.innerHTML = '';
    yardLayers = null;
    yardLabelK = 0;
    lineDescs = [];
    lastTrimK = 0;
    defs.innerHTML = '';
    labelsG.innerHTML = '';
    labels = [];
    note.textContent = '';

    if (level === null || level === undefined) {
      renderUnavailable(null, null, 'уровень не передан');
      return;
    }
    if (sameLevel(level, 0)) {
      renderStreet();
      if (streetBgRect) drawWash(streetBgRect.x0, streetBgRect.y0, streetBgRect.w, streetBgRect.h, 0.28);
      return;
    }
    const lid = numLike(level);
    if (Number.isFinite(lid)) {
      const comp = compById.get(lid);
      if (comp) {
        renderComposite(comp, level);
        return;
      }
      const meta = sheetMeta(lid);
      if (meta && meta.w > 0 && meta.h > 0) {
        renderSheet(meta, level);
        drawWash(0, 0, meta.w, meta.h, 0.32);
        return;
      }
      // индекс не дал размеров — пробуем atlas/{id}.json; пока честный серый фон
      renderUnavailable(level, null, meta ? 'не указаны размеры листа' : 'лист отсутствует в атласе');
      requestDims(lid);
      return;
    }
    renderUnavailable(level, null, 'неизвестный идентификатор уровня');
  }

  // ── оверлей пути ──────────────────────────────────────────────────────────
  function markerRadius(type) {
    if (type === 'end' || type === 'route-end') return 8;
    if (type === 'start' || type === 'route-start') return 7;
    if (type === 'mid') return 3;
    if (type === 'gap') return 10;
    if (type === 'kind') return 9.5;
    return 4;
  }

  function addMarker(x, y, type, stepIndex, opts) {
    opts = opts || {};
    const parent = (overlayLayers && overlayLayers.markersG) || overlayG;
    const g = svgEl('g', {
      class: `jmap-marker jmap-marker-${type}`,
      'data-marker': type,
      'data-step-index': stepIndex == null ? '' : String(stepIndex),
      'data-kind': opts.kind || '',
      'pointer-events': 'none',
      transform: `translate(${x.toFixed(2)} ${y.toFixed(2)}) scale(${(1 / (state.k || 1)).toFixed(5)})`,
    }, parent);
    markers.push({ el: g, x, y, type, r: markerRadius(type) });

    const addCircle = (r, fill, stroke, sw, extra) => svgEl('circle', {
      cx: 0, cy: 0, r, fill, stroke, 'stroke-width': sw, ...(extra || {}),
    }, g);

    if (type === 'start' || type === 'route-start') {
      addCircle(10.5, 'rgba(37,95,245,.16)', 'none', 0);
      addCircle(7, COL.start, '#FFFFFF', 2.5);
    } else if (type === 'end' || type === 'route-end') {
      addCircle(11.5, 'rgba(239,91,63,.16)', 'none', 0);
      addCircle(8, COL.end, '#FFFFFF', 2.5);
    } else if (type === 'mid') {
      addCircle(3, '#FFFFFF', COL.route, 2);
    } else if (type === 'gap') {
      addCircle(10, 'rgba(255,255,255,.88)', COL.gap, 2.5, { 'stroke-dasharray': '4 3' });
      addCircle(2.4, COL.gap, 'none', 0);
    } else if (type === 'kind') {
      const kind = opts.kind || '';
      addCircle(9.5, '#FFFFFF', COL.route, 2.5);
      if (kind === 'stairs') {
        svgEl('path', {
          d: 'M-4.5 4 H-1.5 V1 H1.5 V-2 H4.5', fill: 'none', stroke: COL.route,
          'stroke-width': 1.8, 'stroke-linecap': 'round', 'stroke-linejoin': 'round',
        }, g);
      } else if (kind === 'exit') {
        svgEl('path', {
          d: 'M-4.5 0 H4 M1 -3.5 L4.5 0 L1 3.5', fill: 'none', stroke: COL.route,
          'stroke-width': 1.8, 'stroke-linecap': 'round', 'stroke-linejoin': 'round',
        }, g);
      } else if (kind === 'gate') {
        // КПП: створки прохода
        svgEl('path', {
          d: 'M-4 3.6 V-2.6 M4 3.6 V-2.6 M-5 -3.4 H5',
          fill: 'none', stroke: COL.route, 'stroke-width': 1.8,
          'stroke-linecap': 'round', 'stroke-linejoin': 'round',
        }, g);
      } else if (kind === 'stop') {
        addCircle(3, COL.route, 'none', 0);
      } else {
        const glyph = kind === 'lift' ? 'Л' : kind === 'guide' ? 'i' : '•';
        const t = svgEl('text', {
          x: 0, y: 0.5, 'text-anchor': 'middle', 'dominant-baseline': 'central',
          'font-size': 11, 'font-weight': 700, 'font-family': "'Onest',system-ui,sans-serif",
          fill: COL.route,
        }, g);
        t.textContent = glyph;
      }
    } else {
      addCircle(4, COL.route, '#FFFFFF', 2);
    }
    return g;
  }

  // Радиус запрета для шевронов (экранные px): под пинами и маркерами стрелок нет.
  function markerExclusionPx(type) {
    if (type === 'end' || type === 'route-end') return LINE_STYLE.trimEndPx;
    if (type === 'start' || type === 'route-start') return LINE_STYLE.trimStartPx;
    if (type === 'gap') return 12;
    if (type === 'kind') return 11.5;
    return 4;
  }

  // Финальный стиль указателя направления (выбран B в A/B): синий треугольник
  // с белой обводкой поверх синего трека; размер постоянный в экранных px.
  const CHEVRON_STYLE = 'triangle';

  function chevronShape(parent) {
    return svgEl('path', {
      class: 'jmap-chevron-shape',
      d: 'M5.4 0 L-4.4 -5.4 L-4.4 5.4 Z',
      fill: COL.route,
      stroke: '#FFFFFF',
      'stroke-width': 2.1,
      'stroke-linejoin': 'round',
      'pointer-events': 'none',
    }, parent);
  }

  function drawStepLine(step, index, highlighted) {
    // guide/gap/stairs/lift/exit/stop — без линии (никогда не ведём черту сквозь стену)
    if (isNonGraphicKind(step.kind)) return null;
    const pts = pointsOf(step);
    if (pts.length < 2) return null;
    const d = polylineDPrecise(pts, false);
    const parent = highlighted
      ? ((overlayLayers && overlayLayers.linesActiveG) || overlayG)
      : ((overlayLayers && overlayLayers.linesInactiveG) || overlayG);
    const haloW = LINE_STYLE.haloWidth;
    const trackW = highlighted ? LINE_STYLE.trackWidth : LINE_STYLE.trackWidthInactive;
    const haloOp = highlighted ? 1 : LINE_STYLE.haloOpacityInactive;
    const trackOp = highlighted ? 1 : LINE_STYLE.trackOpacityInactive;
    const baseAttrs = {
      'data-step-index': String(index),
      'data-active': highlighted ? '1' : '0',
      'data-kind': step.kind || '',
      'data-zone': step.zone || '',
      d,
      fill: 'none',
      'vector-effect': 'non-scaling-stroke',
      'stroke-linejoin': 'round',
      'stroke-linecap': 'round',
      'pointer-events': 'none',
    };
    const zoneCls = (step.zone === 'yard' || step.kind === 'yard') ? ' jmap-step-yard' : '';
    // белый кант 9px под синим треком 6px (5.5px у неактивных) — экранные px
    const haloSolid = svgEl('path', {
      class: 'jmap-step-halo' + zoneCls + (highlighted ? ' is-active' : ''),
      ...baseAttrs,
      stroke: '#FFFFFF',
      'stroke-width': haloW,
      opacity: haloOp,
    }, parent);
    const trackSolid = svgEl('path', {
      class: 'jmap-step-line' + zoneCls + (highlighted ? ' is-active' : ''),
      ...baseAttrs,
      stroke: COL.route,
      'stroke-width': trackW,
      opacity: trackOp,
    }, parent);
    // пунктирные части (переход под Госпитальным) — те же кант/трек, пунктиром
    const haloDash = svgEl('path', {
      class: 'jmap-step-tunnel-halo' + (highlighted ? ' is-active' : ''),
      ...baseAttrs,
      'data-tunnel': '1',
      d: '',
      stroke: '#FFFFFF',
      'stroke-width': haloW,
      opacity: haloOp,
      display: 'none',
    }, parent);
    const trackDash = svgEl('path', {
      class: 'jmap-step-tunnel-line' + (highlighted ? ' is-active' : ''),
      ...baseAttrs,
      'data-tunnel': '1',
      d: '',
      stroke: COL.route,
      'stroke-width': trackW,
      opacity: trackOp,
      display: 'none',
    }, parent);
    const desc = {
      step, index, highlighted, pts,
      haloSolid, trackSolid, haloDash, trackDash,
      trimStartPx: 0, trimEndPx: 0,
    };
    lineDescs.push(desc);
    return desc;
  }

  function polylinesToD(polys) {
    let d = '';
    if (!Array.isArray(polys)) return d;
    for (const p of polys) {
      if (Array.isArray(p) && p.length >= 2) d += (d ? ' ' : '') + polylineDPrecise(p, false);
    }
    return d;
  }

  // Точки отсечки и пунктир пересчитываются из мировых точек при каждом изменении масштаба:
  // линия всегда упирается в пин на плане и не расходится с полом.
  function updateTrimPaths(force) {
    if (!lineDescs.length) return;
    const k = state.k || 1;
    if (!force && Math.abs(k - lastTrimK) <= 1e-9) return;
    lastTrimK = k;
    const dash = `${(LINE_STYLE.dashPx / k).toFixed(4)} ${(LINE_STYLE.dashGapPx / k).toFixed(4)}`;
    for (const d of lineDescs) {
      const useTunnel = isStreetLevel(d.step && d.step.level) ? streetTunnelPts : null;
      const info = analyzeStepPath(d.pts, {
        k,
        tunnel: useTunnel,
        trimStartPx: d.trimStartPx,
        trimEndPx: d.trimEndPx,
      });
      const solidD = polylinesToD(info.solid);
      const dashD = polylinesToD(info.dashed);
      for (const el of [d.haloSolid, d.trackSolid]) {
        el.setAttribute('d', solidD);
        if (solidD) el.removeAttribute('display');
        else el.setAttribute('display', 'none');
      }
      for (const el of [d.haloDash, d.trackDash]) {
        el.setAttribute('d', dashD);
        if (dashD) {
          el.removeAttribute('display');
          el.setAttribute('stroke-dasharray', dash);
        } else {
          el.setAttribute('display', 'none');
        }
      }
    }
  }

  function drawActiveMarkers(step, index) {
    const pts = pointsOf(step);
    if (!pts.length) return;
    // неграфический шаг (guide/gap/лестница/…) — только маркер точки прибытия
    if (isNonGraphicKind(step.kind) || pts.length === 1) {
      const p = pts[pts.length - 1];
      const kind = step.kind || '';
      if (kind === 'gap') addMarker(p[0], p[1], 'gap', index, { kind });
      else addMarker(p[0], p[1], 'kind', index, { kind });
      return;
    }
    addMarker(pts[0][0], pts[0][1], 'start', index, { kind: step.kind });
    const last = pts[pts.length - 1];
    addMarker(last[0], last[1], 'end', index, { kind: step.kind });
  }

  // Шевроны направления на выделенной (активной) линии: экранный шаг 52–68 px,
  // после поворотов, коротким отрезкам >=22px — один в центре, под пинами стрелок нет.
  function updateChevrons(force) {
    if (!overlayLayers) return;
    const g = overlayLayers.chevronsG;
    const list0 = chevronDatas || [];
    if (!list0.length) {
      g.innerHTML = '';
      chevrons = [];
      lastChevronK = state.k || 1;
      return;
    }
    const k = state.k || 1;
    if (!force && Math.abs(k - lastChevronK) <= Math.max(1e-9, lastChevronK * 0.012)) return;
    lastChevronK = k;
    g.innerHTML = '';
    chevrons = [];
    const pins = markers.map((m) => ({ x: m.x, y: m.y, r: markerExclusionPx(m.type) }));
    for (const item of list0) {
      const pts = item && item.pts;
      if (!pts || pts.length < 2) continue;
      const list = planChevrons(pts, {
        k,
        spacingMin: LINE_STYLE.chevronSpacingMin,
        spacingMax: LINE_STYLE.chevronSpacingMax,
        shortMin: LINE_STYLE.chevronShortMin,
        turnDeg: LINE_STYLE.chevronTurnDeg,
        markers: pins,
      });
      for (const p of list) {
        const cg = svgEl('g', {
          class: 'jmap-chevron' + (item.soft ? ' is-next' : ''),
          'data-chevron': '1',
          'data-chevron-style': CHEVRON_STYLE,
          'data-step-index': String(item.index),
          'pointer-events': 'none',
          opacity: item.soft ? '0.92' : null,
          transform: `translate(${p.x.toFixed(2)} ${p.y.toFixed(2)}) rotate(${(p.ang * 180 / Math.PI).toFixed(2)}) scale(${(1 / k).toFixed(5)})`,
        }, g);
        chevronShape(cg);
        chevrons.push({ el: cg, x: p.x, y: p.y, ang: p.ang });
      }
    }
  }

  // пересечение отрезка с прямоугольником (Liang–Barsky)
  function segIntersectsRect(x1, y1, x2, y2, rx, ry, rw, rh) {
    if (Math.max(x1, x2) < rx || Math.min(x1, x2) > rx + rw
      || Math.max(y1, y2) < ry || Math.min(y1, y2) > ry + rh) return false;
    let t0 = 0;
    let t1 = 1;
    const dx = x2 - x1;
    const dy = y2 - y1;
    const p = [-dx, dx, -dy, dy];
    const q = [x1 - rx, rx + rw - x1, y1 - ry, ry + rh - y1];
    for (let i = 0; i < 4; i++) {
      if (Math.abs(p[i]) < 1e-9) {
        if (q[i] < 0) return false;
        continue;
      }
      const r = q[i] / p[i];
      if (p[i] < 0) {
        if (r > t1) return false;
        if (r > t0) t0 = r;
      } else {
        if (r < t0) return false;
        if (r < t1) t1 = r;
      }
    }
    return t0 <= t1;
  }

  function collectLineScreenSegments() {
    const segs = [];
    const k = state.k || 1;
    const tx = state.tx;
    const ty = state.ty;
    for (const { step } of stepsForLevel(state.level)) {
      if (isNonGraphicKind(step.kind)) continue;
      const pts = pointsOf(step);
      if (pts.length < 2) continue;
      for (let i = 0; i < pts.length - 1; i++) {
        segs.push([
          tx + pts[i][0] * k, ty + pts[i][1] * k,
          tx + pts[i + 1][0] * k, ty + pts[i + 1][1] * k,
        ]);
      }
    }
    return segs;
  }

  function layoutEndLabels() {
    if (!overlayLayers) return;
    const g = overlayLayers.endLabelsG;
    g.innerHTML = '';
    endLabelEls = [];
    lastLabelK = state.k || 1;
    if (!endLabelSpecs.length) return;
    const k = state.k || 1;
    const tx = state.tx;
    const ty = state.ty;
    const inv = 1 / k;
    const a = availRect();
    const segs = collectLineScreenSegments();
    const placed = [];
    if (yardLayers && Array.isArray(yardLayers.screenPlaced)) {
      for (const r of yardLayers.screenPlaced) placed.push({ x: r.x, y: r.y, w: r.w, h: r.h });
    }
    const H = 20;
    for (const spec of endLabelSpecs) {
      const text = spec.text;
      if (!text) continue;
      const w = Math.max(30, Math.round(text.length * 6.2 + 14));
      const mx = tx + spec.x * k;
      const my = ty + spec.y * k;
      const R = spec.kind === 'end' ? 8 : 7;
      const gap = 6;
      const cands = [
        [-w / 2, -(R + gap + H)],
        [R + gap, -H / 2],
        [-w / 2, R + gap],
        [-(R + gap + w), -H / 2],
        [R + 3, -(R + 4 + H)],
        [-w - R - 3, -(R + 4 + H)],
        [R + 3, R + 3],
        [-w - R - 3, R + 3],
      ];
      let chosen = null;
      for (const [dx, dy] of cands) {
        const rx = mx + dx;
        const ry = my + dy;
        if (rx < a.x + 4 || ry < a.y + 4 || rx + w > a.x + a.w - 4 || ry + H > a.y + a.h - 4) continue;
        let bad = false;
        for (const p of placed) {
          if (!(rx >= p.x + p.w + 2 || rx + w <= p.x - 2 || ry >= p.y + p.h + 2 || ry + H <= p.y - 2)) { bad = true; break; }
        }
        if (bad) continue;
        for (const m of markers) {
          const msx = tx + m.x * k;
          const msy = ty + m.y * k;
          const nx = clamp(msx, rx, rx + w);
          const ny = clamp(msy, ry, ry + H);
          if (Math.hypot(msx - nx, msy - ny) < (m.r || 4) + 2) { bad = true; break; }
        }
        if (bad) continue;
        for (const sg of segs) {
          if (segIntersectsRect(sg[0], sg[1], sg[2], sg[3], rx - 2, ry - 2, w + 4, H + 4)) { bad = true; break; }
        }
        if (bad) continue;
        chosen = { dx, dy, rx, ry };
        break;
      }
      if (!chosen) continue;
      const el = svgEl('g', {
        class: 'jmap-end-label',
        'data-label-kind': spec.kind,
        'data-for-id': spec.id || '',
        'pointer-events': 'none',
        transform: `translate(${spec.x.toFixed(2)} ${spec.y.toFixed(2)}) scale(${inv.toFixed(5)}) translate(${chosen.dx.toFixed(2)} ${chosen.dy.toFixed(2)})`,
      }, g);
      svgEl('rect', {
        x: 0, y: 0, width: w, height: H, rx: 9.5,
        fill: 'rgba(255,255,255,.94)', stroke: '#D5E0EE', 'stroke-width': 1,
      }, el);
      const t = svgEl('text', {
        x: w / 2, y: H / 2 + 0.5, 'text-anchor': 'middle', 'dominant-baseline': 'central',
        'font-size': 11, 'font-weight': 600, 'font-family': "'Onest',system-ui,sans-serif",
        fill: '#152037',
      }, el);
      t.textContent = text;
      endLabelEls.push({ el, x: spec.x, y: spec.y, dx: chosen.dx, dy: chosen.dy, w, h: H, kind: spec.kind });
      placed.push({ x: chosen.rx, y: chosen.ry, w, h: H });
    }
    updateEndLabels();
  }

  function updateEndLabels() {
    const k = state.k || 1;
    const inv = 1 / k;
    const a = availRect();
    for (const lbl of endLabelEls) {
      lbl.el.setAttribute(
        'transform',
        `translate(${lbl.x.toFixed(2)} ${lbl.y.toFixed(2)}) scale(${inv.toFixed(5)}) translate(${lbl.dx.toFixed(2)} ${lbl.dy.toFixed(2)})`,
      );
      // подпись скрываем, если она выходит за свободную область (insets)
      const sx = state.tx + lbl.x * k + lbl.dx;
      const sy = state.ty + lbl.y * k + lbl.dy;
      const inside = sx >= a.x + 1 && sy >= a.y + 1 && sx + lbl.w <= a.x + a.w - 1 && sy + lbl.h <= a.y + a.h - 1;
      lbl.el.style.display = inside ? '' : 'none';
    }
  }

  // Связная улично-дворовая цепочка первого плеча маршрута для первого экрана (active < 0):
  // шаги уровня 0 от старта до двери/конца. Обрывается на листах, на gap/guide/лестницах
  // и при несвязных концах — разные концы через gap не соединяются.
  function buildStreetYardChain() {
    const steps = state.steps || [];
    if (!steps.length) return null;
    const first = steps[0];
    if (!first || !isStreetLevel(first.level)) return null;
    const items = [];
    let prevTo = null;
    let prevEndPt = null;
    for (let i = 0; i < steps.length; i++) {
      const st = steps[i];
      if (!st || !isStreetLevel(st.level)) break; // не протягивать к листам
      const kind = st.kind || '';
      if (isNonGraphicKind(kind)) break; // gap/guide/exit/stairs/lift/stop — не соединяем
      const pts = pointsOf(st);
      if (!pts.length) break;
      if (i > 0) {
        const byId = prevTo != null && st.from != null && st.from === prevTo;
        const byPt = Math.hypot(pts[0][0] - prevEndPt[0], pts[0][1] - prevEndPt[1]) <= 1.0;
        if (!byId && !byPt) break; // другой конец — не соединяем
      }
      items.push({ step: st, index: i, pts });
      prevTo = st.to != null ? st.to : null;
      prevEndPt = pts[pts.length - 1];
    }
    const lineSteps = items.filter((it) => !isNonGraphicKind(it.step.kind) && it.pts.length >= 2);
    if (!lineSteps.length) return null;
    const lastItem = items[items.length - 1];
    return {
      items,
      lineSteps,
      startIndex: items[0].index,
      endIndex: lastItem.index,
      startPt: items[0].pts[0],
      endPt: lastItem.pts[lastItem.pts.length - 1],
      firstLineIdx: lineSteps[0].index,
      lastLineIdx: lineSteps[lineSteps.length - 1].index,
      lastKind: lastItem.step.kind || '',
    };
  }

  function renderOverlay() {
    overlayG.innerHTML = '';
    markers = [];
    chevrons = [];
    chevronDatas = [];
    endLabelSpecs = [];
    endLabelEls = [];
    lineDescs = [];
    lastChevronK = 0;
    lastLabelK = 0;
    lastTrimK = 0;
    const level = state.level;
    const active = state.activeStep;
    const visible = stepsForLevel(level);
    const activeOnLevel = active >= 0 && active < state.steps.length
      && state.steps[active] && sameLevel(state.steps[active].level, level);

    // Первый экран (шаг не выбран) на улице: выделяем весь связный улично-дворовый
    // путь плеча до двери, стрелки на каждой ломаной, красная точка на конце.
    const streetChain = (active < 0 && isStreetLevel(level)) ? buildStreetYardChain() : null;

    // Момент «КПП» (шаг выбран): слегка подсвечиваем следующий идущий от него участок.
    // Для active stairs/lift — так же сразу подсвечиваем следующий соединённый walk.
    let softNextIdx = -1;
    let softNextKind = '';
    if (activeOnLevel) {
      const cur = state.steps[active];
      if (cur && cur.kind === 'gate' && active + 1 < state.steps.length) {
        const ns = state.steps[active + 1];
        if (ns && sameLevel(ns.level, level) && !isNonGraphicKind(ns.kind)) {
          const np = pointsOf(ns);
          const gp = pointsOf(cur);
          const connected = (ns.from && cur.to && ns.from === cur.to)
            || (np.length && gp.length && Math.hypot(np[0][0] - gp[gp.length - 1][0], np[0][1] - gp[gp.length - 1][1]) <= 1.0);
          if (connected && np.length >= 2) { softNextIdx = active + 1; softNextKind = 'gate'; }
        }
      } else if (cur && isVerticalKind(cur.kind)) {
        const ni = connectedNextWalkIndex(active);
        if (ni >= 0) { softNextIdx = ni; softNextKind = 'vertical'; }
      }
    }

    const chainIdx = streetChain ? new Set(streetChain.lineSteps.map((it) => it.index)) : new Set();
    // при activeStep < 0: на улице — вся цепочка, на листах — первый видимый шаг (как раньше)
    let highlightedIdx = -1;
    if (activeOnLevel) highlightedIdx = active;
    else if (active < 0 && visible.length && !streetChain) highlightedIdx = visible[0].index;

    // Обзор этажа (шаг не выбран): если первый видимый шаг — stairs/lift, сразу показываем
    // следующий соединённый walk; площадка получает один маркер с подписью.
    let verticalOverviewIdx = -1;
    if (!activeOnLevel && active < 0 && highlightedIdx >= 0 && !streetChain) {
      const hs = state.steps[highlightedIdx];
      if (hs && isVerticalKind(hs.kind)) {
        verticalOverviewIdx = highlightedIdx;
        const ni = connectedNextWalkIndex(highlightedIdx);
        if (ni >= 0) { softNextIdx = ni; softNextKind = 'vertical'; }
      }
    }

    // Обзор (шаг не выбран) связного маршрута на одном внутреннем уровне из walk и
    // соединяющих их guide: все walk — одной активной синей линией 100%, стрелками по ходу;
    // у каждого связного guideBridge — два пина «i» с подписями шага и «Продолжение»
    // (если хватает места; номера начала/конца в приоритете). Без линий/стрелок через guide.
    let overviewGuide = null;
    if (!activeOnLevel && active < 0 && !streetChain && !isStreetLevel(level) && state.steps.length >= 3) {
      const allSameLevelWG = state.steps.every((st) => st
        && sameLevel(st.level, level) && (st.kind === 'walk' || st.kind === 'guide'));
      if (allSameLevelWG) {
        const bridges = [];
        for (let i = 0; i < state.steps.length; i++) {
          if (state.steps[i].kind !== 'guide') continue;
          const br = guideBridge(i);
          if (br) bridges.push({ idx: i, br });
        }
        if (bridges.length) {
          const walkIdx = [];
          for (let i = 0; i < state.steps.length; i++) if (state.steps[i].kind === 'walk') walkIdx.push(i);
          overviewGuide = { walkIdx, walkSet: new Set(walkIdx), bridges };
        }
      }
    }

    // Обзор одного внутреннего этажа (шаг не выбран): непрерывная цепочка полностью смежных
    // walk (общие концы, расстояние ≤1.0) рисуется ЦЕЛИКОМ яркой линией 100% с ореолом и
    // стрелками от начала до финиша — только два пина/подписи настоящих концов, без отметки
    // стыка. Этаж, куда пришли по лестнице/лифту: так же без выцветания выделяется серия
    // смежных walk после площадки (одно плечо до следующей вертикали/конца). Активный шаг,
    // guide/gap, несмежные линии, другие этажи и улица не затрагиваются.
    let overviewChain = null;
    if (!overviewGuide && !activeOnLevel && active < 0 && !streetChain && !isStreetLevel(level)) {
      const buildWalkRun = (startIdx) => {
        const first = state.steps[startIdx];
        if (!first || first.kind !== 'walk' || !sameLevel(first.level, level)) return null;
        const idxs = [startIdx];
        for (let i = startIdx + 1; i < state.steps.length; i++) {
          const cur = state.steps[i];
          if (!cur || !sameLevel(cur.level, level)) break;
          if (!walksAdjacent(state.steps[idxs[idxs.length - 1]], cur)) break;
          idxs.push(i);
        }
        return idxs.length >= 2 ? idxs : null;
      };
      if (verticalOverviewIdx >= 0) {
        const ni = connectedNextWalkIndex(verticalOverviewIdx);
        if (ni >= 0) {
          const idxs = buildWalkRun(ni);
          if (idxs) overviewChain = { idxs, idxSet: new Set(idxs), startIdx: ni, afterVertical: true };
        }
      } else if (highlightedIdx >= 0) {
        const idxs = buildWalkRun(highlightedIdx);
        if (idxs) overviewChain = { idxs, idxSet: new Set(idxs), startIdx: highlightedIdx, afterVertical: false };
      }
    }

    const linesInactiveG = svgEl('g', { class: 'jmap-lines-inactive' }, overlayG);
    const linesActiveG = svgEl('g', { class: 'jmap-lines-active' }, overlayG);
    const chevronsG = svgEl('g', { class: 'jmap-chevrons', 'pointer-events': 'none' }, overlayG);
    const markersG = svgEl('g', { class: 'jmap-markers', 'pointer-events': 'none' }, overlayG);
    const endLabelsG = svgEl('g', { class: 'jmap-end-labels', 'pointer-events': 'none' }, overlayG);
    overlayLayers = { linesInactiveG, linesActiveG, chevronsG, markersG, endLabelsG };

    const descByIndex = new Map();
    for (const { step, index } of visible) {
      if (index === highlightedIdx || chainIdx.has(index) || index === softNextIdx) continue;
      if (overviewGuide && overviewGuide.walkSet.has(index)) continue;
      if (overviewChain && overviewChain.idxSet.has(index)) continue;
      const desc = drawStepLine(step, index, false);
      if (desc) descByIndex.set(index, desc);
    }
    const activeDrawIdx = [];
    if (overviewGuide) {
      for (const wi of overviewGuide.walkIdx) activeDrawIdx.push(wi);
    } else if (streetChain) {
      for (const it of streetChain.lineSteps) activeDrawIdx.push(it.index);
    } else if (overviewChain) {
      for (const wi of overviewChain.idxs) activeDrawIdx.push(wi);
    } else if (highlightedIdx >= 0) {
      activeDrawIdx.push(highlightedIdx);
    }
    for (const idx of activeDrawIdx) {
      const step = state.steps[idx];
      if (!step) continue;
      const desc = drawStepLine(step, idx, true);
      if (desc) descByIndex.set(idx, desc);
    }
    const softInChain = !!(overviewChain && softNextIdx >= 0 && overviewChain.idxSet.has(softNextIdx));
    if (softNextIdx >= 0 && !softInChain) {
      const ns = state.steps[softNextIdx];
      const desc = drawStepLine(ns, softNextIdx, true);
      if (desc) {
        desc.soft = true;
        desc.trackSolid.setAttribute('opacity', '0.72');
        desc.haloSolid.setAttribute('opacity', '0.95');
        desc.trackSolid.classList.add('is-next');
        desc.haloSolid.classList.add('is-next');
        descByIndex.set(softNextIdx, desc);
      }
    }

    // Именная табличка КПП уже показывает имя входа на карте — подпись конца с тем же
    // id (например «Портал · вестибюль» рядом с «Портал») не дублируется.
    const gateNames = new Set(((yardModel && yardModel.gates) || []).map((g) => g.id));
    const pushEndLabel = (kind, id, x, y) => {
      if (id && gateNames.has(id)) return;
      endLabelSpecs.push({ kind, id, text: getLabel(id), x, y });
    };
    const pushFixedLabel = (kind, id, text, x, y) => {
      if (id && gateNames.has(id)) return;
      endLabelSpecs.push({ kind, id, text, x, y });
    };

    if (activeOnLevel) {
      const step = state.steps[active];
      const guidePair = step.kind === 'guide' ? guideBridge(active) : null;
      const guidePairOn = guidePair && guideBridgeHasRoom(guidePair) ? guidePair : null;
      const pts = pointsOf(step);
      const nonGraphic = isNonGraphicKind(step.kind);
      const highlightedDesc = descByIndex.get(active) || null;
      if (guidePairOn) {
        // guide между двумя walk: два спокойных пина «i» и подписи «Отсюда» / «Продолжение»,
        // без линии и стрелок через пробел; площадка guide — точка «Продолжение».
        addMarker(guidePairOn.fromPt[0], guidePairOn.fromPt[1], 'kind', active, { kind: step.kind });
        addMarker(guidePairOn.contPt[0], guidePairOn.contPt[1], 'kind', active, { kind: step.kind });
        pushFixedLabel('point', guidePairOn.fromId, 'Отсюда', guidePairOn.fromPt[0], guidePairOn.fromPt[1]);
        pushFixedLabel('point', guidePairOn.toId, 'Продолжение', guidePairOn.contPt[0], guidePairOn.contPt[1]);
      } else {
        drawActiveMarkers(step, active);
        if (!nonGraphic && pts.length >= 2) {
          chevronDatas.push({ pts, index: active });
          const first = pts[0];
          const last = pts[pts.length - 1];
          pushEndLabel('start', step.from, first[0], first[1]);
          pushEndLabel('end', step.to, last[0], last[1]);
          if (highlightedDesc) {
            // линия обрезается под пинами старта и финиша (пересчёт по масштабу в updateTrimPaths)
            highlightedDesc.trimStartPx = LINE_STYLE.trimStartPx;
            highlightedDesc.trimEndPx = LINE_STYLE.trimEndPx;
          }
        } else if (pts.length) {
          const p = pts[pts.length - 1];
          const id = step.to || step.from;
          pushEndLabel('point', id, p[0], p[1]);
        }
      }
      // шаг «КПП» выбран: следующий участок подсвечен мягко, со стрелками направления.
      // stairs/lift выбран: сразу следующий связный walk; если он завершает маршрут —
      // красный финиш у двери и короткая подпись конца (без второго маркера площадки).
      if (softNextIdx >= 0) {
        const ns = state.steps[softNextIdx];
        const np = pointsOf(ns);
        const nd = descByIndex.get(softNextIdx) || null;
        if (np.length >= 2) chevronDatas.push({ pts: np, index: softNextIdx, soft: true });
        if (nd) nd.trimStartPx = LINE_STYLE.trimStartPx;
        if (softNextKind === 'vertical' && np.length >= 2 && softNextIdx === state.steps.length - 1) {
          const lp = np[np.length - 1];
          addMarker(lp[0], lp[1], 'end', softNextIdx, { kind: ns.kind });
          pushEndLabel('end', ns.to, lp[0], lp[1]);
          if (nd) nd.trimEndPx = LINE_STYLE.trimEndPx;
        }
      }
    } else if (streetChain) {
      // Первый экран, улица: весь связный улично-дворовый путь плеча до двери.
      // Старт — синий пин в начале цепочки; финиш — красный пин именно в конце (дверь),
      // а не на промежуточном повороте.
      const firstStep = state.steps[streetChain.startIndex];
      addMarker(streetChain.startPt[0], streetChain.startPt[1], 'route-start', streetChain.startIndex, { kind: firstStep.kind || '' });
      pushEndLabel('start', firstStep.from, streetChain.startPt[0], streetChain.startPt[1]);
      addMarker(streetChain.endPt[0], streetChain.endPt[1], 'route-end', streetChain.endIndex, { kind: streetChain.lastKind });
      if (streetChain.endIndex === state.steps.length - 1) {
        const lastStep = state.steps[streetChain.endIndex];
        pushEndLabel('end', lastStep.to, streetChain.endPt[0], streetChain.endPt[1]);
      }
      for (const it of streetChain.lineSteps) {
        chevronDatas.push({ pts: it.pts, index: it.index });
        const d = descByIndex.get(it.index) || null;
        if (!d) continue;
        if (it.index === streetChain.firstLineIdx) d.trimStartPx = LINE_STYLE.trimStartPx;
        if (it.index === streetChain.lastLineIdx) d.trimEndPx = LINE_STYLE.trimEndPx;
      }
    } else {
      // лист/склейка (или улица без связной цепочки): прежнее поведение первого экрана
      const highlightedDesc = highlightedIdx >= 0 ? descByIndex.get(highlightedIdx) || null : null;
      const coveredFirst = new Set();
      const coveredLast = new Set();
      if (overviewGuide) {
        // Все walk связной цепочки: стрелки по направлению движения; концы под маркерами
        // начала/конца и пинов переходов подрезаются (сам guide линий/стрелок не получает).
        for (const wi of overviewGuide.walkIdx) {
          const ws = state.steps[wi];
          const wpts = ws ? pointsOf(ws) : [];
          const wdesc = descByIndex.get(wi) || null;
          if (!wpts.length || wpts.length < 2) continue;
          chevronDatas.push({ pts: wpts, index: wi });
          if (!wdesc) continue;
          if (wi === 0) wdesc.trimStartPx = LINE_STYLE.trimStartPx;
          if (wi === state.steps.length - 1) wdesc.trimEndPx = LINE_STYLE.trimEndPx;
        }
      } else if (overviewChain) {
        // Непрерывная цепочка смежных walk: стрелки по ходу на каждом шаге цепочки; подрезка
        // только у настоящих концов (пин старта/площадки и финиша), стыки не отмечаются.
        for (const wi of overviewChain.idxs) {
          const ws = state.steps[wi];
          const wpts = ws ? pointsOf(ws) : [];
          const wdesc = descByIndex.get(wi) || null;
          if (wpts.length >= 2) chevronDatas.push({ pts: wpts, index: wi });
          if (!wdesc) continue;
          if (wi === overviewChain.startIdx && (overviewChain.afterVertical || wi === 0)) {
            wdesc.trimStartPx = LINE_STYLE.trimStartPx;
          }
          if (wi === state.steps.length - 1) wdesc.trimEndPx = LINE_STYLE.trimEndPx;
        }
      } else if (highlightedIdx >= 0) {
        const step = state.steps[highlightedIdx];
        const pts = step ? pointsOf(step) : [];
        if (step && !isNonGraphicKind(step.kind) && pts.length >= 2) {
          chevronDatas.push({ pts, index: highlightedIdx });
          if (highlightedDesc && highlightedIdx === 0) {
            highlightedDesc.trimStartPx = LINE_STYLE.trimStartPx;
            if (state.steps.length === 1 && sameLevel(state.steps[state.steps.length - 1].level, level)) {
              highlightedDesc.trimEndPx = LINE_STYLE.trimEndPx;
            }
          }
        }
      }
      // Обзор этажа, первый видимый шаг — stairs/lift: один маркер площадки с подписью
      // (без дублей) и сразу следующий связный walk; красный финиш — только если это конец.
      if (verticalOverviewIdx >= 0) {
        const vs = state.steps[verticalOverviewIdx];
        const vp = pointsOf(vs);
        if (vp.length) {
          const lp = vp[vp.length - 1];
          addMarker(lp[0], lp[1], 'kind', verticalOverviewIdx, { kind: vs.kind });
          pushEndLabel('point', vs.to || vs.from, lp[0], lp[1]);
          coveredFirst.add(verticalOverviewIdx);
          coveredLast.add(verticalOverviewIdx);
        }
        if (softNextIdx >= 0 && softNextKind === 'vertical' && !softInChain) {
          const ns = state.steps[softNextIdx];
          const np = pointsOf(ns);
          const nd = descByIndex.get(softNextIdx) || null;
          if (np.length >= 2) chevronDatas.push({ pts: np, index: softNextIdx, soft: true });
          if (nd) nd.trimStartPx = LINE_STYLE.trimStartPx;
          if (np.length >= 2 && softNextIdx === state.steps.length - 1) {
            const lp = np[np.length - 1];
            addMarker(lp[0], lp[1], 'route-end', softNextIdx, { kind: ns.kind });
            pushEndLabel('end', ns.to, lp[0], lp[1]);
            if (nd) nd.trimEndPx = LINE_STYLE.trimEndPx;
            coveredLast.add(softNextIdx);
          }
        }
      }
      // маркеры и подписи начала/конца маршрута, если они на этом уровне
      if (state.steps.length) {
        const first = state.steps[0];
        const last = state.steps[state.steps.length - 1];
        if (first && sameLevel(first.level, level) && !coveredFirst.has(0)) {
          const pts = pointsOf(first);
          if (pts.length) {
            if (isNonGraphicKind(first.kind)) {
              const p = pts[pts.length - 1];
              const kind = first.kind || '';
              addMarker(p[0], p[1], kind === 'gap' ? 'gap' : 'kind', 0, { kind });
            } else {
              addMarker(pts[0][0], pts[0][1], 'route-start', 0, { kind: first.kind });
            }
            pushEndLabel('start', first.from, pts[0][0], pts[0][1]);
          }
        }
        const lastIndex = state.steps.length - 1;
        if (last && sameLevel(last.level, level) && !coveredLast.has(lastIndex)) {
          const pts = pointsOf(last);
          if (pts.length) {
            const p = pts[pts.length - 1];
            if (isNonGraphicKind(last.kind)) {
              const kind = last.kind || '';
              addMarker(p[0], p[1], kind === 'gap' ? 'gap' : 'kind', lastIndex, { kind });
            } else {
              addMarker(p[0], p[1], 'route-end', lastIndex, { kind: last.kind });
            }
            pushEndLabel('end', last.to, p[0], p[1]);
          }
        }
      }
      // Обзор: пины и подписи переходов на обоих внутренних концах каждого связного
      // guideBridge. Масштаб — фактический обзорный (не приближенный к паре); подписи
      // начала/конца уже заказаны выше и имеют приоритет при тесноте.
      if (overviewGuide) {
        const target = fitTargetForBox(stepsBBox(level));
        for (const item of overviewGuide.bridges) {
          const br = item.br;
          const reserved = endLabelSpecs
            .filter((sp) => sp && sp.text)
            .map((sp) => ({ text: sp.text, x: sp.x, y: sp.y, kind: sp.kind }));
          const extraMarkers = markers.map((m) => ({ x: m.x, y: m.y, r: m.r || 4 }));
          const stepNo = item.idx + 1;
          const fit = guideBridgeHasRoom(br, {
            target,
            extraMarkers,
            reservedLabels: reserved,
            fromText: `Переход · шаг ${stepNo}`,
            toText: 'Продолжение',
          });
          if (!fit) continue;
          const prevDesc = descByIndex.get(br.prevIdx) || null;
          const nextDesc = descByIndex.get(br.nextIdx) || null;
          if (prevDesc) prevDesc.trimEndPx = LINE_STYLE.trimStartPx;
          if (nextDesc) nextDesc.trimStartPx = LINE_STYLE.trimStartPx;
          addMarker(br.fromPt[0], br.fromPt[1], 'kind', item.idx, { kind: 'guide' });
          addMarker(br.contPt[0], br.contPt[1], 'kind', item.idx, { kind: 'guide' });
          pushFixedLabel('point', br.fromId, `Переход · шаг ${stepNo}`, br.fromPt[0], br.fromPt[1]);
          pushFixedLabel('point', br.toId, 'Продолжение', br.contPt[0], br.contPt[1]);
        }
      }
    }

    yardActive = detectGateUsage(active);
    if (chevronDatas.length) updateChevrons(true);
    updateTrimPaths(true);
    if (yardLayers) updateYardCam();
    layoutEndLabels();
    applyCam();
  }

  // ── взаимодействие: pan / zoom / pinch / dblclick ─────────────────────────
  function zoomAt(px, py, factor) {
    const k2 = clamp(state.k * factor, state.minK, state.maxK);
    if (!Number.isFinite(k2) || k2 === state.k) return false;
    const ratio = k2 / state.k;
    state.tx = px - (px - state.tx) * ratio;
    state.ty = py - (py - state.ty) * ratio;
    state.k = k2;
    applyCam();
    return true;
  }

  function onWheel(e) {
    if (destroyed) return;
    e.preventDefault();
    cancelAnim();
    const r = svg.getBoundingClientRect();
    const mx = e.clientX - r.left;
    const my = e.clientY - r.top;
    const mult = e.deltaMode === 1 ? 16 : (e.deltaMode === 2 ? 400 : 1);
    const dy = clamp((e.deltaY || 0) * mult, -240, 240);
    // колесо «от себя» (deltaY < 0) — приближение, «на себя» — отдаление
    const f = Math.exp(-dy * 0.0014);
    if (zoomAt(mx, my, f)) state.userMoved = true;
  }

  const pointers = new Map();
  let drag = null;
  let pinch = null;

  function onPointerDown(e) {
    if (destroyed) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    cancelAnim();
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    try { svg.setPointerCapture(e.pointerId); } catch (_err) { /* ignore */ }
    if (pointers.size === 1) {
      drag = { x: e.clientX, y: e.clientY, tx: state.tx, ty: state.ty };
      pinch = null;
      root.classList.add('is-dragging');
    } else if (pointers.size === 2) {
      drag = null;
      const pts = Array.from(pointers.values());
      const rect = svg.getBoundingClientRect();
      const dist = Math.max(1, Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y));
      const midX = (pts[0].x + pts[1].x) / 2 - rect.left;
      const midY = (pts[0].y + pts[1].y) / 2 - rect.top;
      pinch = { dist, k: state.k, tx: state.tx, ty: state.ty, mx: midX, my: midY };
      root.classList.add('is-dragging');
    }
  }

  function onPointerMove(e) {
    if (destroyed) return;
    if (!pointers.has(e.pointerId)) return;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.size === 2 && pinch) {
      const pts = Array.from(pointers.values());
      const rect = svg.getBoundingClientRect();
      const dist = Math.max(1, Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y));
      const midX = (pts[0].x + pts[1].x) / 2 - rect.left;
      const midY = (pts[0].y + pts[1].y) / 2 - rect.top;
      const k2 = clamp(pinch.k * (dist / pinch.dist), state.minK, state.maxK);
      const wx = (pinch.mx - pinch.tx) / pinch.k;
      const wy = (pinch.my - pinch.ty) / pinch.k;
      state.k = k2;
      state.tx = midX - wx * k2;
      state.ty = midY - wy * k2;
      state.userMoved = true;
      applyCam();
    } else if (pointers.size === 1 && drag) {
      const dx = e.clientX - drag.x;
      const dy = e.clientY - drag.y;
      state.tx = drag.tx + dx;
      state.ty = drag.ty + dy;
      state.userMoved = true;
      applyCam();
    }
  }

  function endPointer(e) {
    if (!pointers.has(e.pointerId)) return;
    pointers.delete(e.pointerId);
    try { svg.releasePointerCapture(e.pointerId); } catch (_err) { /* ignore */ }
    if (pointers.size === 1) {
      const rest = Array.from(pointers.values())[0];
      drag = { x: rest.x, y: rest.y, tx: state.tx, ty: state.ty };
      pinch = null;
    } else if (pointers.size === 0) {
      drag = null;
      pinch = null;
      root.classList.remove('is-dragging');
    }
  }

  function onDblClick(e) {
    if (destroyed) return;
    e.preventDefault();
    fit();
  }

  svg.addEventListener('wheel', onWheel, { passive: false });
  svg.addEventListener('pointerdown', onPointerDown);
  svg.addEventListener('pointermove', onPointerMove);
  svg.addEventListener('pointerup', endPointer);
  svg.addEventListener('pointercancel', endPointer);
  svg.addEventListener('dblclick', onDblClick);

  // ── ResizeObserver ────────────────────────────────────────────────────────
  let ro = null;
  function onWinResize() {
    if (destroyed) return;
    resize();
  }
  if (typeof ResizeObserver === 'function') {
    ro = new ResizeObserver(() => {
      if (destroyed) return;
      resize();
    });
    try { ro.observe(container); } catch (_err) { ro = null; }
  }
  if (typeof window !== 'undefined') window.addEventListener('resize', onWinResize);

  // ── публичные методы ──────────────────────────────────────────────────────
  function show(params) {
    if (destroyed) return;
    params = params || {};
    cancelAnim();
    const level = params.level === undefined ? null : params.level;
    const steps = Array.isArray(params.steps) ? params.steps.slice() : [];
    let activeStep = numLike(params.activeStep);
    activeStep = Number.isFinite(activeStep) ? Math.trunc(activeStep) : -1;
    if (activeStep < 0 || activeStep >= steps.length) activeStep = -1;

    state.level = level;
    state.steps = steps;
    state.activeStep = activeStep;
    state.mode = params.mode === '3d' ? '3d' : '2d';
    state.userMoved = false;
    state.hasShown = true;
    measure();
    renderBase(level);
    renderOverlay();
    fitTo(false);
    root.setAttribute('data-level', level === null || level === undefined ? '' : String(level));
  }

  function setActiveStep(activeStep, options) {
    if (destroyed) return;
    options = options || {};
    let idx = numLike(activeStep);
    idx = Number.isFinite(idx) ? Math.trunc(idx) : -1;
    state.activeStep = idx >= 0 && idx < state.steps.length ? idx : -1;
    renderOverlay();
    const shouldAnimate = options.animate === false ? false : true;
    fitTo(shouldAnimate);
  }

  function zoomBy(factor) {
    if (destroyed) return;
    const f = numLike(factor);
    if (!Number.isFinite(f) || f <= 0) return;
    cancelAnim();
    measure();
    const a = availRect();
    const cx = a.x + a.w / 2;
    const cy = a.y + a.h / 2;
    syncZoomLimits();
    const k2 = clamp(state.k * f, state.minK, state.maxK);
    const ratio = k2 / state.k;
    const target = {
      k: k2,
      tx: cx - (cx - state.tx) * ratio,
      ty: cy - (cy - state.ty) * ratio,
    };
    state.userMoved = true;
    const ms = reducedMotion() ? 0 : 140;
    animateTo(target, ms);
  }

  function fit() {
    if (destroyed) return;
    fitTo(true);
  }

  function setInsets(patch) {
    if (destroyed) return;
    patch = patch || {};
    const cur = state.insets;
    const pick = (key) => {
      if (!(key in patch)) return cur[key] || 0;
      const v = numLike(patch[key]);
      return Number.isFinite(v) && v > 0 ? v : 0;
    };
    const next = { top: pick('top'), right: pick('right'), bottom: pick('bottom'), left: pick('left') };
    const changed = next.top !== cur.top || next.right !== cur.right
      || next.bottom !== cur.bottom || next.left !== cur.left;
    state.insets = next;
    applyInsetsDom();
    measure();
    if (!changed) return; // те же поля не сбрасывают камеру и не прерывают анимацию/pan
    if (state.hasShown && !state.userMoved) fitTo(false);
    else applyCam();
  }

  function resize() {
    if (destroyed) return;
    const prevW = state.W;
    const prevH = state.H;
    measure();
    applyInsetsDom();
    if (!state.hasShown) return;
    // Размер не изменился — не пересчитываем камеру (иначе прерывается переход 320ms
    // и сбрасывается позиция после ручного pan).
    if (prevW === state.W && prevH === state.H) return;
    if (!state.userMoved) {
      fitTo(false);
    } else {
      const dw = state.W - prevW;
      const dh = state.H - prevH;
      if (dw || dh) {
        state.tx += dw / 2;
        state.ty += dh / 2;
      }
      syncZoomLimits();
      state.k = clamp(state.k, state.minK, state.maxK);
      applyCam();
    }
  }

  function getState() {
    return { level: state.level, k: state.k, tx: state.tx, ty: state.ty };
  }

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    cancelAnim();
    if (ro) {
      try { ro.disconnect(); } catch (_err) { /* ignore */ }
      ro = null;
    }
    if (typeof window !== 'undefined') window.removeEventListener('resize', onWinResize);
    svg.removeEventListener('wheel', onWheel);
    svg.removeEventListener('pointerdown', onPointerDown);
    svg.removeEventListener('pointermove', onPointerMove);
    svg.removeEventListener('pointerup', endPointer);
    svg.removeEventListener('pointercancel', endPointer);
    svg.removeEventListener('dblclick', onDblClick);
    pointers.clear();
    markers = [];
    labels = [];
    if (root.parentNode) root.parentNode.removeChild(root);
  }

  // начальная инициализация камеры
  measure();
  applyInsetsDom();
  applyCam();

  return {
    show,
    setActiveStep,
    zoomBy,
    fit,
    setInsets,
    resize,
    getState,
    destroy,
  };
}
