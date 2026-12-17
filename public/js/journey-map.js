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

const SVG_NS = 'http://www.w3.org/2000/svg';

let instanceSeq = 0;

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
  const overlayG = svgEl('g', {
    class: 'jmap-overlay',
    'pointer-events': 'none',
    style: 'pointer-events:none',
  }, world);
  const labelsG = svgEl('g', {
    class: 'jmap-labels',
    'pointer-events': 'none',
    style: 'pointer-events:none',
  }, world);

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
  let chevronData = null; // { pts, index }
  let lastChevronK = 0;
  let endLabelSpecs = []; // { kind, id, text, x, y }
  let endLabelEls = []; // { el, x, y, dx, dy, w, h, kind }
  let lastLabelK = 0;
  let streetBgRect = null;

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
    if (overlayLayers && chevronData) {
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

  function activeBBox() {
    const st = activeStepOnLevel();
    if (!st) return null;
    return bboxOfPoints(pointsOf(st));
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

  function computeFitTarget() {
    const a = availRect();
    const lb = levelBounds();
    let baseSpan = 1000;
    if (lb) {
      baseSpan = Math.max(1, lb.x1 - lb.x0, lb.y1 - lb.y0);
    }
    let box = activeBBox();
    if (!box) {
      box = stepsBBox(state.level);
    }
    if (!box && lb) box = { x0: lb.x0, y0: lb.y0, x1: lb.x1, y1: lb.y1 };
    if (!box) box = { x0: 0, y0: 0, x1: 1000, y1: 1000 };

    const cx = (box.x0 + box.x1) / 2;
    const cy = (box.y0 + box.y1) / 2;
    let bw = Math.max(0, box.x1 - box.x0);
    let bh = Math.max(0, box.y1 - box.y0);
    const minSpan = Math.max(baseSpan * 0.12, 1e-3);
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
      href: `atlas/${encodeURIComponent(String(level))}.webp`,
      x: 0, y: 0, width: w, height: h,
      preserveAspectRatio: 'none',
      'data-level': level,
    }, baseG);
    img.addEventListener('error', () => {
      if (destroyed) return;
      note.textContent = `план листа ${level} не загружен (atlas/${level}.webp недоступен)`;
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

    // размеры частей: индекс атласа → кэш → геометрический резерв (по offset/scale/швам)
    const partInfos = parts.map((p) => {
      const levelId = numLike(p.level);
      const scale = numLike(p.scale);
      const sc = Number.isFinite(scale) && scale > 0 ? scale : 1;
      const offset = validPoint(p.offset) ? normPoint(p.offset) : [0, 0];
      const meta = sheetMeta(levelId);
      let w = meta ? meta.w : 0;
      let h = meta ? meta.h : 0;
      const needFetch = !meta || !(meta.w > 0) || !(meta.h > 0);
      if (needFetch) {
        // попробуем подтянуть atlas/{id}.json; пока геометрический резерв
        if (compH > 0) h = compH / sc;
        if (compW > 0) {
          if (p.role === 'south') w = XL / sc;
          else if (p.role === 'tower') w = (XR - XL) / sc;
          else if (p.role === 'north') w = (compW - XR) / sc;
          else w = compW / sc;
        }
        requestDims(levelId);
      }
      return { part: p, level: levelId, sc, offset, w, h, role: p.role };
    });

    if (!compW || !compH) {
      // оценим габарит склейки по частям
      let maxX = 0, maxY = 0;
      for (const pi of partInfos) {
        if (pi.w > 0) maxX = Math.max(maxX, pi.offset[0] + pi.w * pi.sc);
        if (pi.h > 0) maxY = Math.max(maxY, pi.offset[1] + pi.h * pi.sc);
      }
      if (!compW) compW = maxX || 10000;
      if (!compH) compH = maxY || 6000;
    }

    state.levelInfo = { kind: 'composite', id: Number(level), comp, w: compW, h: compH };

    // clipPath по швам: south до XL, tower XL..XR, north от XR
    defs.innerHTML = '';
    const clipRects = {
      south: { x: -10000, width: XL + 10000 },
      tower: { x: XL, width: Math.max(0, XR - XL) },
      north: { x: XR, width: Math.max(0, compW + 10000 - XR) },
    };
    for (const role of ['south', 'tower', 'north']) {
      const cr = clipRects[role];
      if (!(cr.width > 0)) continue;
      const cp = svgEl('clipPath', { id: `${uid}-clip-${role}`, clipPathUnits: 'userSpaceOnUse' }, defs);
      svgEl('rect', {
        x: cr.x.toFixed(2), y: 0, width: cr.width.toFixed(2), height: compH.toFixed(2),
      }, cp);
    }

    svgEl('rect', {
      class: 'jmap-sheet-bg', x: 0, y: 0, width: compW, height: compH, fill: COL.sheetBg,
      stroke: COL.frame, 'stroke-width': 1, 'vector-effect': 'non-scaling-stroke',
    }, baseG);

    for (const pi of partInfos) {
      if (!(pi.w > 0) || !(pi.h > 0)) continue;
      const clip = (pi.role === 'south' || pi.role === 'tower' || pi.role === 'north')
        && clipRects[pi.role].width > 0 ? `url(#${uid}-clip-${pi.role})` : null;
      const img = svgEl('image', {
        class: 'jmap-img jmap-part-img',
        href: `atlas/${encodeURIComponent(String(pi.level))}.webp`,
        x: pi.offset[0].toFixed(2),
        y: pi.offset[1].toFixed(2),
        width: (pi.w * pi.sc).toFixed(2),
        height: (pi.h * pi.sc).toFixed(2),
        preserveAspectRatio: 'none',
        'data-level': pi.level,
        'data-part-role': pi.role || '',
        'clip-path': clip,
      }, baseG);
      img.addEventListener('error', () => {
        if (destroyed) return;
        const msg = `часть листа ${pi.level} не загружена`;
        note.textContent = note.textContent ? `${note.textContent}; ${msg}` : msg;
      });
    }

    svgEl('rect', {
      class: 'jmap-frame', x: 0, y: 0, width: compW, height: compH, fill: 'none',
      stroke: COL.frame, 'stroke-width': 2, 'vector-effect': 'non-scaling-stroke',
    }, baseG);

    badge.textContent = comp.label
      ? String(comp.label)
      : (comp.floor != null ? `${comp.floor} этаж · 3 секции` : `Склейка ${level}`);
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

  function drawStepLine(step, index, highlighted) {
    const pts = pointsOf(step);
    if (pts.length < 2) return;
    const d = polylineD(pts, false);
    const parent = highlighted
      ? ((overlayLayers && overlayLayers.linesActiveG) || overlayG)
      : ((overlayLayers && overlayLayers.linesInactiveG) || overlayG);
    const baseAttrs = {
      'data-step-index': String(index),
      'data-active': highlighted ? '1' : '0',
      d,
      fill: 'none',
      'vector-effect': 'non-scaling-stroke',
      'stroke-linejoin': 'round',
      'stroke-linecap': 'round',
      'pointer-events': 'none',
    };
    // белая обводка (halo) под синей линией
    svgEl('path', {
      class: 'jmap-step-halo' + (highlighted ? ' is-active' : ''),
      ...baseAttrs,
      stroke: '#FFFFFF',
      'stroke-width': highlighted ? 8 : 5,
      opacity: highlighted ? 0.92 : 0.55,
    }, parent);
    // синяя линия
    svgEl('path', {
      class: 'jmap-step-line' + (highlighted ? ' is-active' : ''),
      ...baseAttrs,
      'data-kind': step.kind || '',
      stroke: COL.route,
      'stroke-width': highlighted ? 4.5 : 3,
      opacity: highlighted ? 1 : 0.5,
    }, parent);
  }

  function drawActiveMarkers(step, index) {
    const pts = pointsOf(step);
    if (!pts.length) return;
    if (pts.length === 1) {
      const kind = step.kind || '';
      if (kind === 'gap') addMarker(pts[0][0], pts[0][1], 'gap', index, { kind });
      else addMarker(pts[0][0], pts[0][1], 'kind', index, { kind });
      return;
    }
    addMarker(pts[0][0], pts[0][1], 'start', index, { kind: step.kind });
    for (let i = 1; i < pts.length - 1; i++) {
      addMarker(pts[i][0], pts[i][1], 'mid', index, { kind: step.kind });
    }
    const last = pts[pts.length - 1];
    addMarker(last[0], last[1], 'end', index, { kind: step.kind });
  }

  // шевроны направления на выделенной (активной) линии: постоянный экранный шаг ~80 px
  function updateChevrons(force) {
    if (!overlayLayers || !chevronData) return;
    const pts = chevronData.pts;
    const g = overlayLayers.chevronsG;
    if (!pts || pts.length < 2) {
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

    const segs = [];
    let total = 0;
    for (let i = 0; i < pts.length - 1; i++) {
      const dx = pts[i + 1][0] - pts[i][0];
      const dy = pts[i + 1][1] - pts[i][1];
      const len = Math.hypot(dx, dy);
      if (len < 1e-6) continue;
      segs.push({ x0: pts[i][0], y0: pts[i][1], dx, dy, len, start: total });
      total += len;
    }
    if (!segs.length || total <= 0) return;

    const pointAt = (distWorld) => {
      for (const s of segs) {
        if (distWorld <= s.start + s.len + 1e-9) {
          const t = clamp((distWorld - s.start) / s.len, 0, 1);
          return { x: s.x0 + s.dx * t, y: s.y0 + s.dy * t, ang: Math.atan2(s.dy, s.dx) };
        }
      }
      const s = segs[segs.length - 1];
      return { x: s.x0 + s.dx, y: s.y0 + s.dy, ang: Math.atan2(s.dy, s.dx) };
    };

    const totalPx = total * k;
    const SPACING = 80; // CSS px между шевронами (~70–90)
    const EDGE_PAD = 22; // не ставить шеврон вплотную к концам
    const maxCount = 400;
    let count = 0;
    for (let dPx = 42; dPx <= totalPx - EDGE_PAD && count < maxCount; dPx += SPACING) {
      const p = pointAt(dPx / k);
      let skip = false;
      for (const m of markers) {
        const distPx = Math.hypot((p.x - m.x) * k, (p.y - m.y) * k);
        if (distPx < (m.r || 4) + 10) { skip = true; break; }
      }
      if (skip) continue;
      const cg = svgEl('g', {
        class: 'jmap-chevron',
        'data-chevron': '1',
        'data-step-index': String(chevronData.index),
        'pointer-events': 'none',
        transform: `translate(${p.x.toFixed(2)} ${p.y.toFixed(2)}) rotate(${(p.ang * 180 / Math.PI).toFixed(2)}) scale(${(1 / k).toFixed(5)})`,
      }, g);
      svgEl('path', {
        d: 'M-3.6 -4.6 L2.6 0 L-3.6 4.6',
        fill: 'none',
        stroke: '#FFFFFF',
        'stroke-width': 2.2,
        'stroke-linecap': 'round',
        'stroke-linejoin': 'round',
        'pointer-events': 'none',
      }, cg);
      chevrons.push({ el: cg, x: p.x, y: p.y, ang: p.ang });
      count++;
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

  function renderOverlay() {
    overlayG.innerHTML = '';
    markers = [];
    chevrons = [];
    chevronData = null;
    endLabelSpecs = [];
    endLabelEls = [];
    lastChevronK = 0;
    lastLabelK = 0;
    const level = state.level;
    const active = state.activeStep;
    const visible = stepsForLevel(level);
    const activeOnLevel = active >= 0 && active < state.steps.length
      && state.steps[active] && sameLevel(state.steps[active].level, level);

    // при activeStep < 0 первый видимый шаг уровня тоже выделяем насыщенной линией
    let highlightedIdx = -1;
    if (activeOnLevel) highlightedIdx = active;
    else if (active < 0 && visible.length) highlightedIdx = visible[0].index;

    const linesInactiveG = svgEl('g', { class: 'jmap-lines-inactive' }, overlayG);
    const linesActiveG = svgEl('g', { class: 'jmap-lines-active' }, overlayG);
    const chevronsG = svgEl('g', { class: 'jmap-chevrons', 'pointer-events': 'none' }, overlayG);
    const markersG = svgEl('g', { class: 'jmap-markers', 'pointer-events': 'none' }, overlayG);
    const endLabelsG = svgEl('g', { class: 'jmap-end-labels', 'pointer-events': 'none' }, overlayG);
    overlayLayers = { linesInactiveG, linesActiveG, chevronsG, markersG, endLabelsG };

    for (const { step, index } of visible) {
      if (index === highlightedIdx) continue;
      drawStepLine(step, index, false);
    }
    if (highlightedIdx >= 0) {
      const step = state.steps[highlightedIdx];
      if (step) drawStepLine(step, highlightedIdx, true);
    }

    if (activeOnLevel) {
      const step = state.steps[active];
      drawActiveMarkers(step, active);
      const pts = pointsOf(step);
      if (pts.length >= 2) {
        chevronData = { pts, index: active };
        const first = pts[0];
        const last = pts[pts.length - 1];
        endLabelSpecs.push({ kind: 'start', id: step.from, text: getLabel(step.from), x: first[0], y: first[1] });
        endLabelSpecs.push({ kind: 'end', id: step.to, text: getLabel(step.to), x: last[0], y: last[1] });
      } else if (pts.length === 1) {
        chevronData = null;
        const id = step.to || step.from;
        endLabelSpecs.push({ kind: 'point', id, text: getLabel(id), x: pts[0][0], y: pts[0][1] });
      }
    } else {
      if (highlightedIdx >= 0) {
        const step = state.steps[highlightedIdx];
        const pts = step ? pointsOf(step) : [];
        if (pts.length >= 2) chevronData = { pts, index: highlightedIdx };
      }
      // маркеры и подписи начала/конца маршрута, если они на этом уровне
      if (state.steps.length) {
        const first = state.steps[0];
        const last = state.steps[state.steps.length - 1];
        if (first && sameLevel(first.level, level)) {
          const pts = pointsOf(first);
          if (pts.length) {
            addMarker(pts[0][0], pts[0][1], 'route-start', 0, { kind: first.kind });
            endLabelSpecs.push({ kind: 'start', id: first.from, text: getLabel(first.from), x: pts[0][0], y: pts[0][1] });
          }
        }
        const lastIndex = state.steps.length - 1;
        if (last && sameLevel(last.level, level)) {
          const pts = pointsOf(last);
          if (pts.length) {
            const p = pts[pts.length - 1];
            addMarker(p[0], p[1], 'route-end', lastIndex, { kind: last.kind });
            endLabelSpecs.push({ kind: 'end', id: last.to, text: getLabel(last.to), x: p[0], y: p[1] });
          }
        }
      }
    }

    if (chevronData) updateChevrons(true);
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
    state.insets = { top: pick('top'), right: pick('right'), bottom: pick('bottom'), left: pick('left') };
    applyInsetsDom();
    measure();
    if (state.hasShown) fitTo(false);
  }

  function resize() {
    if (destroyed) return;
    const prevW = state.W;
    const prevH = state.H;
    measure();
    applyInsetsDom();
    if (!state.hasShown) return;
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
