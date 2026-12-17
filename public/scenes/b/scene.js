/* Сцена B · «Почти сверху» — ортогональный атлас ГУК с деликатной 3D-высотой.
   Canvas2D, без внешних зависимостей, сетевых запросов и WebGL.
   Рисует только то, что есть в plan: mass, corridors, stairs, courtyards, rooms, context, labels. */

const FONT = "Onest, 'Helvetica Neue', Arial, sans-serif";
const TAU = Math.PI * 2;
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const lerp = (a, b, t) => a + (b - a) * t;
const nowMs = () => performance.now();

/* cubic-bezier(.2,.8,.2,1) */
const EASE = (() => {
  const x1 = 0.2, y1 = 0.8, x2 = 0.2, y2 = 1;
  const cx = 3 * x1, bx = 3 * (x2 - x1) - cx, ax = 1 - cx - bx;
  const cy = 3 * y1, by = 3 * (y2 - y1) - cy, ay = 1 - cy - by;
  const sx = (t) => ((ax * t + bx) * t + cx) * t;
  const sy = (t) => ((ay * t + by) * t + cy) * t;
  return (x) => {
    if (x <= 0) return 0;
    if (x >= 1) return 1;
    let lo = 0, hi = 1, t = x;
    for (let i = 0; i < 10; i++) {
      const v = sx(t);
      if (Math.abs(v - x) < 1e-4) break;
      if (v < x) lo = t; else hi = t;
      t = (lo + hi) / 2;
    }
    return sy(t);
  };
})();

/* Палитра */
const C = {
  ink: '#152037',
  ink2: '#5B6B82',
  accent: '#255FF5',
  accentRgb: [37, 95, 245],
  coral: '#EF5B3F',
  coralLight: '#F2654A',
  coralDeep: '#B93C25',
  white: '#FFFFFF',
  massTop: '#FAFBFE',
  massTopSchematic: '#F4F7FB',
  roomTop: '#FFFFFF',
  roomMuted: '#EFF3F8',
  corrTop: '#EEF4FA',
  stairTop: '#E4ECF6',
  courtTop: '#E7EEF6',
  lawn: '#DCEBDA',
  river: '#C9DFF4',
  bank: '#D9E3EF',
  pathProm: '#EEF2F7',
  pathLane: '#F5F8FC',
  outline: '#C9D6E8',
  outlineRoom: '#BCCDE3',
  outlineMuted: '#D2DCE9',
  outlineCorr: '#C5D3E4',
  courtText: '#4B7663',
  riverText: '#3F7AAE',
  treeA: '#7FB08F', treeAHi: '#9FCAAB',
  treeB: '#95C29F', treeBHi: '#B5D8B8',
};

const SIDE_DARK = [140, 163, 193];
const SIDE_LIGHT = [211, 223, 237];
const SIDE_SOFT_DARK = [160, 178, 203];
const SIDE_SOFT_LIGHT = [203, 215, 230];
const LIGHT = { x: -0.5, y: -0.866 }; // направление НА источник света (верх-лево)

/* Высоты в единицах плана (умножаются на масштаб и hf) */
const ZC = {
  mass: 17,
  annex: 12,
  lift: 22,
  corr: 5,
  stair: 6.5,
  court: 2.5,
  roomOnMass: 27,
  roomFree: 21,
  gate: 11,
  quiet: 7,
};

const MIN_S = 0.16;
const MAX_S = 2.6;

/* ---------- геометрические утилиты ---------- */

function signedArea(pts) {
  let a = 0;
  for (let i = 0, n = pts.length; i < n; i++) {
    const p = pts[i], q = pts[(i + 1) % n];
    a += p[0] * q[1] - q[0] * p[1];
  }
  return a;
}

function distToSeg(px, py, ax, ay, bx, by) {
  const dx = bx - ax, dy = by - ay;
  const l2 = dx * dx + dy * dy;
  let t = l2 > 0 ? ((px - ax) * dx + (py - ay) * dy) / l2 : 0;
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  return Math.hypot(px - (ax + dx * t), py - (ay + dy * t));
}

function pointInPoly(x, y, poly, eps) {
  const e = eps || 0;
  let inside = false;
  for (let i = 0, n = poly.length, j = n - 1; i < n; j = i++) {
    const xi = poly[i][0], yi = poly[i][1], xj = poly[j][0], yj = poly[j][1];
    if (e > 0 && distToSeg(x, y, xi, yi, xj, yj) <= e) return true;
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

function polyInsidePoly(inner, outer) {
  for (let i = 0; i < inner.length; i++) {
    if (!pointInPoly(inner[i][0], inner[i][1], outer, 0.9)) return false;
  }
  return true;
}

function bboxOf(pts) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const p of pts) {
    if (p[0] < x0) x0 = p[0];
    if (p[0] > x1) x1 = p[0];
    if (p[1] < y0) y0 = p[1];
    if (p[1] > y1) y1 = p[1];
  }
  return [x0, y0, x1, y1];
}

const rgbCache = new Map();
function rgbOf(col) {
  if (Array.isArray(col)) return col;
  let v = rgbCache.get(col);
  if (!v) {
    const h = col.replace('#', '');
    v = [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
    rgbCache.set(col, v);
  }
  return v;
}
function mix(colA, colB, t) {
  const a = rgbOf(colA), b = rgbOf(colB);
  const k = clamp(t, 0, 1);
  return `rgb(${Math.round(a[0] + (b[0] - a[0]) * k)},${Math.round(a[1] + (b[1] - a[1]) * k)},${Math.round(a[2] + (b[2] - a[2]) * k)})`;
}

function normInsets(ins) {
  if (!ins) return { top: 0, right: 0, bottom: 0, left: 0 };
  const num = (v) => (typeof v === 'number' && isFinite(v) && v > 0 ? v : 0);
  return { top: num(ins.top), right: num(ins.right), bottom: num(ins.bottom), left: num(ins.left) };
}

/* ---------- сцена ---------- */

export function mount(root, api) {
  const PCX = 600, PCY = 400; // центр поля плана
  const stateApi = api || {};

  let plan = null;
  let state = { scene: 'b', mapMode: '3d', floor: '4', activeStep: -1, origin: null, dest: null, route: null };
  let floor = '4';
  let geoCache = new Map();
  let destroyed = false;
  let hasState = false;

  let W = 0, H = 0, DPR = 1;
  let canvas, ctx;

  /* вид: поворот в плоскости, сжатие по вертикали (sin tilt), фактор высоты */
  let rot3d = -16 * Math.PI / 180;
  let k3d = Math.sin(64 * Math.PI / 180);
  let mode2d = false;
  let view = { rot: rot3d, k: k3d, hf: 1 };
  let cam = { x: 0, y: 0, s: 1 };
  let lastFocus = { mode: 'floor' };
  let lastInsets = { top: 0, right: 0, bottom: 0, left: 0 };
  let userAdjusted = false;
  let rafId = null;

  /* анимации (по требованию, без постоянного цикла) */
  let camAnim = null;
  let viewAnim = null;
  let hoverAnim = null;
  let hoverCur = new Map();
  let hoverTarget = null;

  /* проекция текущего кадра */
  let cosR = 1, sinR = 0, K = 1, S = 1, HF = 1, V = 1;

  const reduced = () => {
    try { return !!(stateApi.reducedMotion && stateApi.reducedMotion()); } catch (e) { return false; }
  };

  /* ---------- проекция ---------- */

  function prepFrame() {
    cosR = Math.cos(view.rot);
    sinR = Math.sin(view.rot);
    K = view.k;
    S = cam.s;
    HF = view.hf;
    V = S * HF;
  }

  function P(x, y, z) {
    const dx = x - PCX, dy = y - PCY;
    const rx = dx * cosR - dy * sinR;
    const ry = dx * sinR + dy * cosR;
    return [cam.x + rx * S, cam.y + ry * S * K - (z || 0) * V];
  }

  /* экран → план (на плоскости z=0) */
  function inv(px, py) {
    const rx = (px - cam.x) / S;
    const ry = (py - cam.y) / (S * K);
    return [PCX + rx * cosR + ry * sinR, PCY - rx * sinR + ry * cosR];
  }

  /* ---------- геометрия этажа (кэш) ---------- */

  function geoFor(f) {
    if (geoCache.has(f)) return geoCache.get(f);
    const fd = (plan.floors && plan.floors[f]) || { zones: {}, labels: [] };
    const z = fd.zones || {};
    const schematic = !!fd.schematic;

    const masses = (z.mass || []).map((m) => {
      const kind = m.kind || 'bar';
      const zv = kind === 'lift' ? ZC.lift : kind === 'annex' ? ZC.annex : ZC.mass;
      return {
        ...m,
        z: zv,
        top: schematic ? C.massTopSchematic : kind === 'lift' ? '#EEF4FB' : C.massTop,
        stroke: schematic ? '#C4D1E3' : C.outline,
        holes: [],
        schematic,
      };
    });

    const corridorsAll = (z.corridors || []).map((k) => ({ ...k, parent: null }));
    for (const k of corridorsAll) {
      for (const m of masses) {
        if (m.kind === 'lift') continue;
        if (polyInsidePoly(k.poly, m.poly)) { k.parent = m; m.holes.push(k); break; }
      }
    }
    const looseCorridors = corridorsAll.filter((k) => !k.parent);
    const stairs = (z.stairs || []).map((s) => ({ ...s }));
    const courtyards = (z.courtyards || []).map((y) => ({ ...y }));

    const roomsRaw = plan.rooms.filter((r) => String(r.floor) === f);
    const rooms = roomsRaw.map((r) => {
      const bb = bboxOf(r.poly);
      const cx = (bb[0] + bb[2]) / 2, cy = (bb[1] + bb[3]) / 2;
      const onMass = masses.some((m) => pointInPoly(cx, cy, m.poly, 0.5));
      const zTop = onMass ? ZC.roomOnMass : ZC.roomFree;
      return {
        r, id: r.id, poly: r.poly, onMass, zBase: onMass ? ZC.mass : 0, zTop,
        arc: r.arc || null, label: r.label || null, routable: r.routable !== false,
      };
    });
    /* обычные комнаты раньше, дуговые — последними (их стенки читаются поверх) */
    rooms.sort((a, b) => (a.arc ? 1 : 0) - (b.arc ? 1 : 0));

    const geo = { fd, schematic, masses, corridorsAll, looseCorridors, stairs, courtyards, rooms };
    geoCache.set(f, geo);
    return geo;
  }

  function surfaceZAt(geo, x, y) {
    for (const rm of geo.rooms) if (pointInPoly(x, y, rm.poly, 0)) return rm.zTop;
    for (const k of geo.corridorsAll) if (pointInPoly(x, y, k.poly, 0)) return ZC.corr;
    for (const s of geo.stairs) if (pointInPoly(x, y, s.poly, 0)) return ZC.stair;
    for (const m of geo.masses) if (pointInPoly(x, y, m.poly, 0)) return m.z;
    for (const yx of geo.courtyards) if (pointInPoly(x, y, yx.poly, 0)) return ZC.court;
    return 0;
  }

  /* ---------- камера ---------- */

  function contextBounds() { return { x0: -10, y0: 0, x1: 1210, y1: 802 }; }

  function routeFitBounds() {
    const r = state && state.route;
    if (!r || !r.ok) return contextBounds();
    let b;
    if (r.bounds) b = { ...r.bounds };
    else {
      const xs = [], ys = [];
      for (const s of r.segments || []) for (const p of s.points || []) { xs.push(p[0]); ys.push(p[1]); }
      if (!xs.length) return contextBounds();
      b = { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) };
    }
    /* добавляем сами комнаты старта/финиша и небольшой запас */
    for (const lite of [state.origin, state.dest]) {
      if (!lite || !lite.id) continue;
      const rm = plan.rooms.find((x) => x.id === lite.id);
      if (rm && rm.poly) {
        const bb = bboxOf(rm.poly);
        b.x0 = Math.min(b.x0, bb[0]); b.y0 = Math.min(b.y0, bb[1]);
        b.x1 = Math.max(b.x1, bb[2]); b.y1 = Math.max(b.y1, bb[3]);
      }
    }
    b.x0 -= 16; b.y0 -= 16; b.x1 += 16; b.y1 += 16;
    return b;
  }

  function padBounds(b, m) {
    return { x0: b.x0 - m, y0: b.y0 - m, x1: b.x1 + m, y1: b.y1 + m };
  }

  /* Вписать бокс в прямоугольник root, уменьшенный на insets и поля */
  function fitCam(bounds, v, insets, fx, fy) {
    const ins = normInsets(insets);
    const ix = ins.left, iy = ins.top;
    const iw = Math.max(40, W - ins.left - ins.right);
    const ih = Math.max(40, H - ins.top - ins.bottom);
    const cs = Math.cos(v.rot), sn = Math.sin(v.rot), k = v.k;
    let minx = Infinity, miny = Infinity, maxx = -Infinity, maxy = -Infinity;
    const corners = [[bounds.x0, bounds.y0], [bounds.x1, bounds.y0], [bounds.x1, bounds.y1], [bounds.x0, bounds.y1]];
    for (const c of corners) {
      const dx = c[0] - PCX, dy = c[1] - PCY;
      const rx = dx * cs - dy * sn;
      const ry = (dx * sn + dy * cs) * k;
      if (rx < minx) minx = rx;
      if (rx > maxx) maxx = rx;
      if (ry < miny) miny = ry;
      if (ry > maxy) maxy = ry;
    }
    const rw = Math.max(1, maxx - minx), rh = Math.max(1, maxy - miny);
    const rcx = (minx + maxx) / 2, rcy = (miny + maxy) / 2;
    const px = Math.max(6, iw * fx), py = Math.max(6, ih * fy);
    const availW = Math.max(30, iw - 2 * px), availH = Math.max(30, ih - 2 * py);
    const s = clamp(Math.min(availW / rw, availH / rh), MIN_S, MAX_S);
    return {
      x: ix + iw / 2 - s * rcx,
      y: iy + ih / 2 - s * rcy,
      s,
    };
  }

  function camForTarget(target, v, insets) {
    const t = target || { mode: 'floor' };
    const ins = normInsets(insets);
    if (t.mode === 'step' && state && state.route && state.route.ok) {
      const idx = t.step != null ? t.step : state.activeStep;
      const st = state.route.steps && state.route.steps[idx];
      if (st && st.bounds) return fitCam(padBounds(st.bounds, 8), v, ins, 0.055, 0.07);
      return fitCam(routeFitBounds(), v, ins, 0.06, 0.075);
    }
    if (t.mode === 'route' && state && state.route && state.route.ok) {
      return fitCam(routeFitBounds(), v, ins, 0.06, 0.075);
    }
    return fitCam(contextBounds(), v, ins, 0.04, 0.05);
  }

  function animateCam(to, instant) {
    if (!W || !H) { cam = { ...to }; return; }
    if (instant || reduced()) {
      cam = { ...to };
      camAnim = null;
      requestDraw();
      return;
    }
    camAnim = { t0: nowMs(), dur: 320, from: { ...cam }, to: { ...to } };
    requestDraw();
  }

  /* ---------- планировщик кадров (только пока идёт анимация) ---------- */

  function requestDraw() {
    if (destroyed || rafId != null) return;
    rafId = requestAnimationFrame(frame);
  }

  function frame(ts) {
    rafId = null;
    if (destroyed) return;
    let active = false;
    if (camAnim) {
      const t = clamp((ts - camAnim.t0) / camAnim.dur, 0, 1);
      const e = EASE(t);
      cam.x = lerp(camAnim.from.x, camAnim.to.x, e);
      cam.y = lerp(camAnim.from.y, camAnim.to.y, e);
      cam.s = lerp(camAnim.from.s, camAnim.to.s, e);
      if (t >= 1) camAnim = null; else active = true;
    }
    if (viewAnim) {
      const t = clamp((ts - viewAnim.t0) / viewAnim.dur, 0, 1);
      const e = EASE(t);
      view.rot = lerp(viewAnim.from.rot, viewAnim.to.rot, e);
      view.k = lerp(viewAnim.from.k, viewAnim.to.k, e);
      view.hf = lerp(viewAnim.from.hf, viewAnim.to.hf, e);
      if (t >= 1) { view = { ...viewAnim.to }; viewAnim = null; } else active = true;
    }
    if (hoverAnim) {
      const t = clamp((ts - hoverAnim.t0) / hoverAnim.dur, 0, 1);
      const e = EASE(t);
      const next = new Map();
      const keys = new Set([...hoverAnim.from.keys(), ...hoverAnim.to.keys()]);
      for (const k of keys) {
        const a = hoverAnim.from.get(k) || 0, b = hoverAnim.to.get(k) || 0;
        const v = lerp(a, b, e);
        if (v > 0.002) next.set(k, v);
      }
      hoverCur = next;
      if (t >= 1) { hoverCur = hoverAnim.to; hoverAnim = null; } else active = true;
    }
    draw();
    if (active) requestDraw();
  }

  /* ---------- примитивы рисования ---------- */

  function tracePoly(pts, z) {
    const p0 = P(pts[0][0], pts[0][1], z);
    ctx.moveTo(p0[0], p0[1]);
    for (let i = 1; i < pts.length; i++) {
      const p = P(pts[i][0], pts[i][1], z);
      ctx.lineTo(p[0], p[1]);
    }
    ctx.closePath();
  }

  function fillPoly(pts, z, fill) {
    ctx.beginPath();
    tracePoly(pts, z);
    ctx.fillStyle = fill;
    ctx.fill();
  }

  function strokePoly(pts, z, color, lw, dash) {
    ctx.beginPath();
    tracePoly(pts, z);
    ctx.strokeStyle = color;
    ctx.lineWidth = lw || 1;
    ctx.lineJoin = 'round';
    if (dash) ctx.setLineDash(dash);
    ctx.stroke();
    if (dash) ctx.setLineDash([]);
  }

  function clipPoly(pts, z) {
    ctx.beginPath();
    tracePoly(pts, z);
    ctx.clip();
  }

  /* Боковые стенки экструзии: свет сверху-слева */
  function drawSides(poly, zBase, zTop, dark, light) {
    if (HF < 0.02) return;
    const off = (zTop - zBase) * V;
    if (off <= 0.05) return;
    const n = poly.length;
    const top = new Array(n);
    for (let i = 0; i < n; i++) top[i] = P(poly[i][0], poly[i][1], zTop);
    const area = signedArea(top);
    const sgn = area >= 0 ? 1 : -1;
    const dk = dark || SIDE_DARK, lt = light || SIDE_LIGHT;
    ctx.lineJoin = 'round';
    for (let i = 0; i < n; i++) {
      const a = top[i], b = top[(i + 1) % n];
      const ex = b[0] - a[0], ey = b[1] - a[1];
      const len = Math.hypot(ex, ey);
      if (len < 0.05) continue;
      const nx = (ey / len) * sgn, ny = (-ex / len) * sgn;
      const d = nx * LIGHT.x + ny * LIGHT.y;
      const t = clamp(0.5 + 0.58 * d, 0, 1);
      ctx.beginPath();
      ctx.moveTo(a[0], a[1]);
      ctx.lineTo(b[0], b[1]);
      ctx.lineTo(b[0], b[1] + off);
      ctx.lineTo(a[0], a[1] + off);
      ctx.closePath();
      ctx.fillStyle = mix(dk, lt, t);
      ctx.fill();
    }
  }

  function drawPrism(poly, zBase, zTop, opt) {
    drawSides(poly, zBase, zTop, opt.dark, opt.light);
    fillPoly(poly, zTop, opt.fill);
    if (opt.stroke) strokePoly(poly, zTop, opt.stroke, opt.lw || 1);
  }

  function roundRectPath(x, y, w, h, r) {
    const rr = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + rr, y);
    ctx.lineTo(x + w - rr, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + rr);
    ctx.lineTo(x + w, y + h - rr);
    ctx.quadraticCurveTo(x + w, y + h, x + w - rr, y + h);
    ctx.lineTo(x + rr, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - rr);
    ctx.lineTo(x, y + rr);
    ctx.quadraticCurveTo(x, y, x + rr, y);
    ctx.closePath();
  }

  /* ---------- фон и контекст ---------- */

  function drawBackground() {
    const g = ctx.createLinearGradient(0, 0, W * 0.35, H);
    g.addColorStop(0, '#F3F7FC');
    g.addColorStop(0.55, '#ECF2F8');
    g.addColorStop(1, '#E7EEF6');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);

    /* мягкий световой акцент в верхней части */
    const rg = ctx.createRadialGradient(W * 0.62, H * 0.1, 10, W * 0.62, H * 0.1, Math.max(W, H) * 0.75);
    rg.addColorStop(0, 'rgba(255,255,255,0.55)');
    rg.addColorStop(0.55, 'rgba(255,255,255,0.10)');
    rg.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = rg;
    ctx.fillRect(0, 0, W, H);

    /* едва заметная точечная сетка в плоскости плана */
    const r = Math.max(0.65, Math.min(1.1, S * 1.15));
    ctx.beginPath();
    for (let x = 0; x <= 1200; x += 60) {
      for (let y = 0; y <= 800; y += 60) {
        const p = P(x, y, 0);
        if (p[0] < -4 || p[0] > W + 4 || p[1] < -4 || p[1] > H + 4) continue;
        ctx.moveTo(p[0] + r, p[1]);
        ctx.arc(p[0], p[1], r, 0, TAU);
      }
    }
    ctx.fillStyle = 'rgba(122,150,190,0.30)';
    ctx.fill();
  }

  /* центральная линия реки по вертикальным сечениям */
  function riverMid(poly, x) {
    let lo = Infinity, hi = -Infinity;
    for (let i = 0, n = poly.length; i < n; i++) {
      const a = poly[i], b = poly[(i + 1) % n];
      if ((a[0] - x) * (b[0] - x) > 0) continue;
      if (a[0] === b[0]) continue;
      const t = (x - a[0]) / (b[0] - a[0]);
      const y = a[1] + (b[1] - a[1]) * t;
      if (y < lo) lo = y;
      if (y > hi) hi = y;
    }
    return (lo + hi) / 2;
  }

  function drawContext() {
    const cx = plan.context;
    if (!cx) return;

    if (cx.river && cx.river.poly) {
      if (cx.river.bank) fillPoly(cx.river.bank, 0, C.bank);
      fillPoly(cx.river.poly, 0, C.river);
      ctx.save();
      clipPoly(cx.river.poly, 0);
      ctx.strokeStyle = 'rgba(255,255,255,0.55)';
      ctx.lineWidth = 1.5;
      ctx.lineCap = 'round';
      const waves = [
        { x0: 60, x1: 380, dy: -2, amp: 2.4, ph: 0.3 },
        { x0: 380, x1: 700, dy: 4, amp: 2.2, ph: 1.4 },
        { x0: 520, x1: 880, dy: -6, amp: 1.9, ph: 2.2 },
        { x0: 840, x1: 1160, dy: 3, amp: 2.4, ph: 0.8 },
      ];
      for (const wv of waves) {
        ctx.beginPath();
        let first = true;
        for (let x = wv.x0; x <= wv.x1 + 1; x += 10) {
          const y = riverMid(cx.river.poly, x) + wv.dy + Math.sin(x / 23 + wv.ph) * wv.amp;
          const p = P(x, y, 0);
          if (first) { ctx.moveTo(p[0], p[1]); first = false; } else ctx.lineTo(p[0], p[1]);
        }
        ctx.stroke();
      }
      ctx.restore();
      strokePoly(cx.river.poly, 0, 'rgba(120,158,203,0.5)', 1);
    }

    for (const p of cx.paths || []) {
      if (p.kind === 'promenade') {
        fillPoly(p.poly, 0, C.pathProm);
        strokePoly(p.poly, 0, 'rgba(186,202,222,0.85)', 1);
      } else {
        fillPoly(p.poly, 0, C.pathLane);
        strokePoly(p.poly, 0, 'rgba(194,209,228,0.9)', 1);
      }
    }

    /* проходные и тихие соседние объёмы — лёгкая экструзия */
    for (const b of cx.blocks || []) {
      const quiet = !!b.quiet;
      const zt = quiet ? ZC.quiet : ZC.gate;
      if (HF > 0.05) {
        ctx.save();
        const [bx0, by0, bx1, by1] = bboxOf(b.poly);
        const c = P((bx0 + bx1) / 2, (by0 + by1) / 2, 0);
        ctx.beginPath();
        ctx.ellipse(c[0] + 4, c[1] + 5, Math.max(6, (bx1 - bx0) * S * 0.55), Math.max(4, (by1 - by0) * S * K * 0.55), 0, 0, TAU);
        ctx.fillStyle = 'rgba(40,62,102,0.10)';
        ctx.fill();
        ctx.restore();
      }
      drawPrism(b.poly, 0, zt, {
        fill: quiet ? '#F3F6FB' : '#FAFBFE',
        stroke: quiet ? '#CFDAE9' : '#BFCFE2',
        dark: quiet ? [176, 191, 213] : SIDE_DARK,
        light: quiet ? [216, 226, 238] : SIDE_LIGHT,
      });
    }
  }

  /* ---------- деревья ---------- */

  function drawTrees() {
    const trees = (plan.context && plan.context.trees) || [];
    for (const t of trees) {
      const p = P(t.x, t.y, 0);
      const X = p[0], Y = p[1];
      const r = t.r * S;
      if (X < -r - 24 || Y < -r - 24 || X > W + r + 24 || Y > H + r + 24) continue;
      const lift = r * 0.22 * HF;
      ctx.beginPath();
      ctx.ellipse(X + r * 0.32, Y + r * 0.36, r * 0.98, r * 0.66, 0, 0, TAU);
      ctx.fillStyle = 'rgba(40,72,64,0.13)';
      ctx.fill();
      ctx.beginPath();
      ctx.arc(X, Y - lift, r, 0, TAU);
      ctx.fillStyle = t.tone === 'b' ? C.treeB : C.treeA;
      ctx.fill();
      ctx.strokeStyle = 'rgba(62,108,84,0.38)';
      ctx.lineWidth = 0.9;
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(X - r * 0.24, Y - lift - r * 0.26, r * 0.6, 0, TAU);
      ctx.fillStyle = t.tone === 'b' ? C.treeBHi : C.treeAHi;
      ctx.fill();
      ctx.beginPath();
      ctx.arc(X - r * 0.08, Y - lift - r * 0.06, r * 0.16, 0, TAU);
      ctx.fillStyle = 'rgba(62,108,84,0.30)';
      ctx.fill();
    }
  }

  /* ---------- здание ---------- */

  function drawBuildingShadow(geo) {
    if (HF < 0.05) return;
    ctx.save();
    ctx.beginPath();
    for (const m of geo.masses) tracePoly(m.poly, 0);
    for (const rm of geo.rooms) if (!rm.onMass) tracePoly(rm.poly, 0);
    const k = clamp(S / 0.8, 0.45, 1.6);
    ctx.fillStyle = 'rgba(40,62,102,0.08)';
    ctx.shadowColor = 'rgba(40,62,102,0.22)';
    ctx.shadowBlur = 15 * k;
    ctx.shadowOffsetX = 5 * k * HF;
    ctx.shadowOffsetY = 7 * k * HF;
    ctx.fill('nonzero');
    ctx.restore();
  }

  function drawCourtyard(geo, y) {
    const lawn = y.kind === 'lawn';
    drawPrism(y.poly, 0, ZC.court, {
      fill: lawn ? C.lawn : C.courtTop,
      stroke: lawn ? '#C3DAC1' : '#C9D6E5',
      dark: lawn ? [150, 181, 152] : [164, 181, 203],
      light: lawn ? [196, 219, 193] : [208, 219, 233],
    });
    ctx.save();
    clipPoly(y.poly, ZC.court);
    if (lawn) {
      /* «стриженые» диагональные полосы газона */
      const pts = y.poly.map((q) => P(q[0], q[1], ZC.court));
      const bb = bboxOf(pts);
      const sp = clamp(S * 19, 8, 22);
      const hh = bb[3] - bb[1];
      ctx.strokeStyle = 'rgba(255,255,255,0.30)';
      ctx.lineWidth = sp;
      for (let d = bb[0] - hh * 0.55 - sp * 2; d < bb[2] + sp * 2; d += sp * 2) {
        ctx.beginPath();
        ctx.moveTo(d, bb[3]);
        ctx.lineTo(d + hh * 0.55, bb[1]);
        ctx.stroke();
      }
    } else {
      /* мощение двора */
      const [x0, y0, x1, y1] = bboxOf(y.poly);
      const step = 15;
      ctx.strokeStyle = 'rgba(160,180,206,0.30)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let x = x0 + step; x < x1; x += step) {
        const a = P(x, y0, ZC.court), b = P(x, y1, ZC.court);
        ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]);
      }
      for (let yy = y0 + step; yy < y1; yy += step) {
        const a = P(x0, yy, ZC.court), b = P(x1, yy, ZC.court);
        ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]);
      }
      ctx.stroke();
    }
    ctx.restore();
  }

  function drawLiftGlyph(m) {
    const [x0, y0, x1, y1] = bboxOf(m.poly);
    const c = P((x0 + x1) / 2, (y0 + y1) / 2, m.z);
    const X = c[0], Y = c[1];
    const s = clamp(S * 9, 4.5, 9);
    ctx.save();
    ctx.strokeStyle = 'rgba(104,128,164,0.85)';
    ctx.fillStyle = 'rgba(104,128,164,0.85)';
    ctx.lineWidth = 1.5;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(X, Y - s); ctx.lineTo(X, Y + s);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(X, Y - s - 3); ctx.lineTo(X - 3, Y - s + 0.6); ctx.lineTo(X + 3, Y - s + 0.6); ctx.closePath();
    ctx.moveTo(X, Y + s + 3); ctx.lineTo(X - 3, Y + s - 0.6); ctx.lineTo(X + 3, Y + s - 0.6); ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  function drawStair(geo, st) {
    drawPrism(st.poly, 0, ZC.stair, {
      fill: C.stairTop,
      stroke: '#9DB3D0',
      dark: SIDE_SOFT_DARK,
      light: SIDE_SOFT_LIGHT,
      lw: 1.1,
    });
    const bb = bboxOf(st.poly);
    const zt = ZC.stair;
    ctx.save();
    clipPoly(st.poly, zt);
    ctx.strokeStyle = 'rgba(120,148,184,0.78)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    const step = Math.max(4.4, 3.1 / Math.max(0.05, S));
    if (st.treads === 'x') {
      for (let x = bb[0] + step; x < bb[2] - 0.5; x += step) {
        const a = P(x, bb[1], zt), b = P(x, bb[3], zt);
        ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]);
      }
    } else {
      for (let y = bb[1] + step; y < bb[3] - 0.5; y += step) {
        const a = P(bb[0], y, zt), b = P(bb[2], y, zt);
        ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]);
      }
    }
    ctx.stroke();
    ctx.restore();
  }

  function drawBuilding(geo) {
    drawBuildingShadow(geo);

    for (const y of geo.courtyards) drawCourtyard(geo, y);

    /* объёмы */
    for (const m of geo.masses) {
      drawSides(m.poly, 0, m.z, SIDE_DARK, SIDE_LIGHT);
      if (m.holes.length) {
        /* утопленные коридоры-«щели»: стенка + пол, кровля с проёмом рисуется поверх */
        for (const h of m.holes) {
          fillPoly(h.poly, m.z, 'rgb(168,186,210)');
          fillPoly(h.poly, ZC.corr, C.corrTop);
        }
      }
      ctx.beginPath();
      tracePoly(m.poly, m.z);
      for (const h of m.holes) tracePoly(h.poly, m.z);
      ctx.fillStyle = m.top;
      ctx.fill(m.holes.length ? 'evenodd' : 'nonzero');
      ctx.lineJoin = 'round';
      ctx.lineWidth = 1;
      ctx.strokeStyle = m.stroke;
      if (m.schematic && !m.holes.length) ctx.setLineDash([5, 3.5]);
      ctx.stroke();
      ctx.setLineDash([]);
      if (m.kind === 'lift') drawLiftGlyph(m);
    }

    /* коридоры вне объёмов — низкие плиты */
    for (const k of geo.looseCorridors) {
      drawPrism(k.poly, 0, ZC.corr, {
        fill: C.corrTop,
        stroke: C.outlineCorr,
        dark: SIDE_SOFT_DARK,
        light: SIDE_SOFT_LIGHT,
      });
    }

    for (const st of geo.stairs) drawStair(geo, st);
  }

  /* ---------- комнаты ---------- */

  function hatchPoly(poly, z, color) {
    const pts = poly.map((q) => P(q[0], q[1], z));
    const bb = bboxOf(pts);
    const hh = bb[3] - bb[1];
    const sp = clamp(S * 8, 6, 11);
    ctx.save();
    clipPoly(poly, z);
    ctx.strokeStyle = color;
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let d = bb[0] - hh - sp; d < bb[2] + sp; d += sp) {
      ctx.moveTo(d, bb[3] + 2);
      ctx.lineTo(d + hh + 4, bb[1] - 2);
    }
    ctx.stroke();
    ctx.restore();
  }

  function drawRooms(geo) {
    const r = state && state.route;
    const routeOk = !!(r && r.ok);
    const originId = state.origin && state.origin.id;
    const destId = state.dest && state.dest.id;
    const hover = hoverCur;

    for (const rm of geo.rooms) {
      const hv = hover.get(rm.id) || 0;
      const isOrigin = originId === rm.id && routeOk && String(r.fromFloor) === floor;
      const isDest = destId === rm.id && routeOk && String(r.toFloor) === floor;
      const isDestLoose = destId === rm.id && !routeOk && state.dest && String(state.dest.floor) === floor;

      let fill = rm.routable ? C.roomTop : C.roomMuted;
      let stroke = rm.routable ? C.outlineRoom : C.outlineMuted;
      let lw = 1;
      if (isOrigin) { fill = '#E3ECFF'; stroke = C.accent; lw = 1.6; }
      if (isDest) { fill = '#FFE8E1'; stroke = C.coral; lw = 1.8; }
      if (isDestLoose) { fill = '#E6EEFF'; stroke = C.accent; lw = 1.6; }
      if (hv > 0.001) {
        if (!isOrigin && !isDest && !isDestLoose) {
          fill = mix(fill, [219, 232, 255], hv);
          stroke = mix(stroke, C.accentRgb, hv);
        } else {
          fill = mix(fill, [219, 232, 255], hv * 0.5);
        }
        lw = Math.max(lw, 1 + 0.8 * hv);
      }

      drawSides(rm.poly, rm.zBase, rm.zTop, SIDE_DARK, SIDE_LIGHT);
      fillPoly(rm.poly, rm.zTop, fill);
      if (!rm.routable) hatchPoly(rm.poly, rm.zTop, 'rgba(150,172,202,0.26)');
      strokePoly(rm.poly, rm.zTop, stroke, lw);
    }
  }

  /* ---------- маршрут ---------- */

  function strokePolyline(pts) {
    ctx.beginPath();
    ctx.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
  }

  function routeLength(pts) {
    let l = 0;
    for (let i = 1; i < pts.length; i++) l += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
    return l;
  }

  function walkChevrons(pts, spacing, firstOff, lastOff) {
    const out = [];
    const total = routeLength(pts);
    if (total < firstOff + lastOff + 8) return out;
    let acc = 0, next = firstOff + spacing * 0.35;
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1], b = pts[i];
      const dx = b[0] - a[0], dy = b[1] - a[1];
      const len = Math.hypot(dx, dy);
      if (len < 1e-4) continue;
      while (next <= acc + len) {
        if (next < total - lastOff) {
          const t = (next - acc) / len;
          out.push({ x: a[0] + dx * t, y: a[1] + dy * t, ux: dx / len, uy: dy / len });
        }
        next += spacing;
      }
      acc += len;
    }
    return out;
  }

  function drawChevrons(pts, spacing, alpha) {
    const list = walkChevrons(pts, spacing, 30, 24);
    ctx.save();
    ctx.strokeStyle = `rgba(255,255,255,${alpha})`;
    ctx.lineWidth = 2.1;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    for (const ch of list) {
      if (ch.x < -10 || ch.x > W + 10 || ch.y < -10 || ch.y > H + 10) continue;
      const ux = ch.ux, uy = ch.uy;
      /* ">" направленный по (ux,uy) */
      const tipX = ch.x + ux * 4.6, tipY = ch.y + uy * 4.6;
      const bx = ch.x - ux * 3.4, by = ch.y - uy * 3.4;
      const nx = -uy, ny = ux;
      ctx.moveTo(bx + nx * 4.4, by + ny * 4.4);
      ctx.lineTo(tipX, tipY);
      ctx.lineTo(bx - nx * 4.4, by - ny * 4.4);
    }
    ctx.stroke();
    ctx.restore();
  }

  function drawBrightRoute(pts) {
    ctx.save();
    strokePolyline(pts);
    ctx.strokeStyle = 'rgba(37,95,245,0.15)';
    ctx.lineWidth = 14;
    ctx.stroke();
    strokePolyline(pts);
    ctx.shadowColor = 'rgba(24,52,120,0.30)';
    ctx.shadowBlur = 7;
    ctx.shadowOffsetY = 2;
    ctx.strokeStyle = 'rgba(255,255,255,0.97)';
    ctx.lineWidth = 8.4;
    ctx.stroke();
    ctx.shadowColor = 'transparent';
    ctx.shadowBlur = 0;
    ctx.shadowOffsetY = 0;
    strokePolyline(pts);
    ctx.strokeStyle = C.accent;
    ctx.lineWidth = 4.7;
    ctx.stroke();
    ctx.restore();
  }

  function drawFocusRing(X, Y) {
    ctx.save();
    ctx.beginPath(); ctx.arc(X, Y, 24, 0, TAU); ctx.fillStyle = 'rgba(37,95,245,0.14)'; ctx.fill();
    ctx.beginPath(); ctx.arc(X, Y, 15, 0, TAU); ctx.strokeStyle = 'rgba(37,95,245,0.38)'; ctx.lineWidth = 2; ctx.stroke();
    ctx.shadowColor = 'rgba(20,40,90,0.28)'; ctx.shadowBlur = 7; ctx.shadowOffsetY = 2;
    ctx.beginPath(); ctx.arc(X, Y, 10, 0, TAU); ctx.fillStyle = '#FFFFFF'; ctx.fill();
    ctx.shadowColor = 'transparent'; ctx.shadowBlur = 0; ctx.shadowOffsetY = 0;
    ctx.beginPath(); ctx.arc(X, Y, 7.4, 0, TAU); ctx.strokeStyle = C.accent; ctx.lineWidth = 3.2; ctx.stroke();
    ctx.beginPath(); ctx.arc(X, Y, 2.6, 0, TAU); ctx.fillStyle = C.accent; ctx.fill();
    ctx.restore();
  }

  function drawRoute() {
    const r = state && state.route;
    if (!r || !r.ok) return;
    const z = ZC.corr;
    const segs = (r.segments || []).filter((s) => String(s.floor) === floor);
    let full = [];
    for (const sg of segs) {
      for (const p of sg.points || []) full.push(P(p[0], p[1], z));
    }
    if (full.length < 2) full = null;

    const activeIdx = state.activeStep != null ? state.activeStep : -1;
    const step = activeIdx >= 0 && r.steps ? r.steps[activeIdx] : null;
    const stepOnFloor = step && (String(step.floor) === floor || (step.floors || []).map(String).includes(floor));
    const stepRaw = stepOnFloor && step.points && step.points.length ? step.points : null;
    const stepPts = stepRaw ? stepRaw.map((p) => P(p[0], p[1], z)) : null;

    ctx.save();
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';

    if (!step) {
      if (full) {
        drawBrightRoute(full);
        drawChevrons(full, 52, 0.96);
      }
      ctx.restore();
      return;
    }

    /* приглушённая общая линия */
    if (full) {
      strokePolyline(full);
      ctx.strokeStyle = 'rgba(255,255,255,0.80)';
      ctx.lineWidth = 6.6;
      ctx.stroke();
      strokePolyline(full);
      ctx.strokeStyle = 'rgba(37,95,245,0.28)';
      ctx.lineWidth = 3.4;
      ctx.stroke();
      drawChevrons(full, 58, 0.5);
    }
    if (stepPts && stepPts.length >= 2) {
      drawBrightRoute(stepPts);
      drawChevrons(stepPts, 42, 0.96);
    } else if (stepPts && stepPts.length === 1) {
      drawFocusRing(stepPts[0][0], stepPts[0][1]);
    }
    ctx.restore();
  }

  /* ---------- маркеры и подписи ---------- */

  function drawStartMarker(X, Y) {
    ctx.save();
    ctx.shadowColor = 'rgba(16,36,86,0.34)';
    ctx.shadowBlur = 8;
    ctx.shadowOffsetY = 3;
    ctx.beginPath(); ctx.arc(X, Y, 11.5, 0, TAU); ctx.fillStyle = '#FFFFFF'; ctx.fill();
    ctx.restore();
    ctx.beginPath(); ctx.arc(X, Y, 8.1, 0, TAU); ctx.fillStyle = C.accent; ctx.fill();
    ctx.beginPath(); ctx.arc(X - 2.2, Y - 2.6, 3.1, 0, TAU); ctx.fillStyle = 'rgba(255,255,255,0.30)'; ctx.fill();
  }

  function makePinPath() {
    const r = 11.5, hy = -23;
    const a0 = Math.PI * 0.82, a1 = Math.PI * 2.18;
    const p = new Path2D();
    p.moveTo(Math.cos(a0) * r, hy + Math.sin(a0) * r);
    p.arc(0, hy, r, a0, a1, false);
    p.quadraticCurveTo(5, hy + 17, 0, 0);
    p.quadraticCurveTo(-5, hy + 17, Math.cos(a0) * r, hy + Math.sin(a0) * r);
    p.closePath();
    return p;
  }
  const PIN = makePinPath();

  function drawFinishMarker(X, Y) {
    /* мягкая тень на плоскости */
    ctx.save();
    ctx.shadowColor = 'rgba(40,30,40,0.28)';
    ctx.shadowBlur = 7;
    ctx.beginPath();
    ctx.ellipse(X + 2.5, Y + 1.5, 10.5, 4.6, 0, 0, TAU);
    ctx.fillStyle = 'rgba(70,50,55,0.30)';
    ctx.fill();
    ctx.restore();

    const LIFT = 9;
    ctx.save();
    /* экструзия: слои от тёмного низа к светлому верху */
    for (let k = LIFT; k >= 0; k--) {
      ctx.save();
      ctx.translate(X, Y - k);
      const t = 1 - k / LIFT;
      ctx.fillStyle = mix([140, 46, 30], [222, 78, 50], 0.35 + 0.65 * t);
      ctx.fill(PIN);
      ctx.restore();
    }
    /* верхняя грань */
    ctx.save();
    ctx.translate(X, Y - LIFT);
    const g = ctx.createLinearGradient(-11, -42, 11, -12);
    g.addColorStop(0, '#FF846B');
    g.addColorStop(0.45, C.coralLight);
    g.addColorStop(1, '#E04C32');
    ctx.fillStyle = g;
    ctx.fill(PIN);
    ctx.lineWidth = 1;
    ctx.strokeStyle = 'rgba(150,48,28,0.55)';
    ctx.stroke(PIN);
    /* блик */
    ctx.beginPath();
    ctx.ellipse(-4, -35.2, 3.6, 2.2, -0.55, 0, TAU);
    ctx.fillStyle = 'rgba(255,255,255,0.55)';
    ctx.fill();
    /* белый центр */
    ctx.beginPath();
    ctx.arc(0, -23, 4.4, 0, TAU);
    ctx.fillStyle = '#FFFFFF';
    ctx.fill();
    ctx.restore();
    ctx.restore();
  }

  function paintLabel(text, x, y, font, color, align, ls, halo, haloW) {
    ctx.save();
    ctx.font = font;
    ctx.textAlign = align || 'center';
    ctx.textBaseline = 'middle';
    if (ls) ctx.letterSpacing = ls;
    if (halo) {
      ctx.lineJoin = 'round';
      ctx.lineWidth = haloW || 3.5;
      ctx.strokeStyle = halo;
      ctx.strokeText(text, x, y);
    }
    ctx.fillStyle = color;
    ctx.fillText(text, x, y);
    ctx.restore();
  }

  function measureText(font, text, ls) {
    ctx.save();
    ctx.font = font;
    if (ls) ctx.letterSpacing = ls;
    const w = ctx.measureText(text).width;
    ctx.restore();
    return w;
  }

  function hitsAny(r, list, pad) {
    const p = pad || 0;
    for (let i = 0; i < list.length; i++) {
      const o = list[i];
      if (r.x0 < o.x1 + p && r.x1 > o.x0 - p && r.y0 < o.y1 + p && r.y1 > o.y0 - p) return true;
    }
    return false;
  }

  function makePill(text, dot) {
    const tw = measureText(`700 12.5px ${FONT}`, text);
    const padX = 9, dotW = dot ? 10.5 : 0, h = 24;
    return { text, dot, tw, padX, dotW, h, w: padX * 2 + dotW + tw };
  }

  function drawPill(p, x0, y0) {
    ctx.save();
    ctx.shadowColor = 'rgba(21,32,55,0.20)';
    ctx.shadowBlur = 9;
    ctx.shadowOffsetY = 2;
    roundRectPath(x0, y0, p.w, p.h, 8);
    ctx.fillStyle = '#FFFFFF';
    ctx.fill();
    ctx.restore();
    roundRectPath(x0 + 0.5, y0 + 0.5, p.w - 1, p.h - 1, 7.5);
    ctx.strokeStyle = 'rgba(21,32,55,0.14)';
    ctx.lineWidth = 1;
    ctx.stroke();
    if (p.dot) {
      ctx.beginPath();
      ctx.arc(x0 + p.padX + 3.4, y0 + p.h / 2, 3.4, 0, TAU);
      ctx.fillStyle = p.dot;
      ctx.fill();
    }
    ctx.save();
    ctx.font = `700 12.5px ${FONT}`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = C.ink;
    ctx.fillText(p.text, x0 + p.padX + p.dotW, y0 + p.h / 2 + 0.6);
    ctx.restore();
  }

  /* --- проверки «плашка не лезет на комнаты/маршрут» --- */

  /* отрезок против прямоугольника (Liang–Barsky) */
  function segHitsRect(ax, ay, bx, by, r) {
    let t0 = 0, t1 = 1;
    const dx = bx - ax, dy = by - ay;
    const p = [-dx, dx, -dy, dy];
    const q = [ax - r.x0, r.x1 - ax, ay - r.y0, r.y1 - ay];
    for (let i = 0; i < 4; i++) {
      if (Math.abs(p[i]) < 1e-9) { if (q[i] < 0) return false; continue; }
      const t = q[i] / p[i];
      if (p[i] < 0) { if (t > t1) return false; if (t > t0) t0 = t; }
      else { if (t < t0) return false; if (t < t1) t1 = t; }
    }
    return true;
  }

  function polylineHitsRect(pts, r) {
    if (!pts || pts.length < 2) return false;
    for (let i = 1; i < pts.length; i++) {
      if (segHitsRect(pts[i - 1][0], pts[i - 1][1], pts[i][0], pts[i][1], r)) return true;
    }
    return false;
  }

  function segsCross(ax, ay, bx, by, cx, cy, dx, dy) {
    const o = (px, py, qx, qy, rx, ry) => (qx - px) * (ry - py) - (qy - py) * (rx - px);
    const o1 = o(ax, ay, bx, by, cx, cy), o2 = o(ax, ay, bx, by, dx, dy);
    const o3 = o(cx, cy, dx, dy, ax, ay), o4 = o(cx, cy, dx, dy, bx, by);
    return (o1 > 0) !== (o2 > 0) && (o3 > 0) !== (o4 > 0);
  }

  /* пересечение экранного полигона комнаты с прямоугольником */
  function polyHitsRect(poly, r) {
    for (let i = 0; i < poly.length; i++) {
      const p = poly[i];
      if (p[0] >= r.x0 && p[0] <= r.x1 && p[1] >= r.y0 && p[1] <= r.y1) return true;
    }
    if (pointInPoly(r.x0, r.y0, poly, 0) || pointInPoly(r.x1, r.y0, poly, 0) ||
        pointInPoly(r.x1, r.y1, poly, 0) || pointInPoly(r.x0, r.y1, poly, 0)) return true;
    const rr = [[r.x0, r.y0, r.x1, r.y0], [r.x1, r.y0, r.x1, r.y1], [r.x1, r.y1, r.x0, r.y1], [r.x0, r.y1, r.x0, r.y0]];
    for (const e of rr) {
      for (let i = 0; i < poly.length; i++) {
        const a = poly[i], b = poly[(i + 1) % poly.length];
        if (segsCross(e[0], e[1], e[2], e[3], a[0], a[1], b[0], b[1])) return true;
      }
    }
    return false;
  }

  function inSafe(rect, safe) {
    return rect.x0 >= safe.x0 && rect.y0 >= safe.y0 && rect.x1 <= safe.x1 && rect.y1 <= safe.y1;
  }

  /* Кандидаты положения плашки вокруг бокса маркера.
     pref — предпочтительное направление в экранных px (например, внутрь от дуги, к её центру). */
  function pillCandidates(box, w, h, pref) {
    const cx = (box.x0 + box.x1) / 2, cy = (box.y0 + box.y1) / 2;
    const g = 9, gd = 6, gf = 16;
    const list = [
      { x0: box.x1 + g, y0: cy - h / 2 },            // справа
      { x0: box.x0 - g - w, y0: cy - h / 2 },        // слева
      { x0: cx - w / 2, y0: box.y1 + g },            // снизу
      { x0: cx - w / 2, y0: box.y0 - g - h },        // сверху
      { x0: box.x1 + gd, y0: box.y1 + gd },          // снизу-справа
      { x0: box.x0 - gd - w, y0: box.y1 + gd },      // снизу-слева
      { x0: box.x1 + gd, y0: box.y0 - gd - h },      // сверху-справа
      { x0: box.x0 - gd - w, y0: box.y0 - gd - h },  // сверху-слева
      { x0: box.x0 - g - w, y0: box.y1 - h + 2 },    // слева, по низу бокса
      { x0: box.x1 + g, y0: box.y1 - h + 2 },        // справа, по низу бокса
      { x0: box.x0 - g - w, y0: box.y0 - 2 },        // слева, по верху бокса
      { x0: box.x1 + g, y0: box.y0 - 2 },            // справа, по верху бокса
      { x0: cx - w / 2, y0: box.y1 + gf + 6 },       // ниже
      { x0: box.x0 - gf - w, y0: box.y1 + 2 },       // левее-ниже
      { x0: box.x1 + gf, y0: box.y1 + 2 },           // правее-ниже
    ];
    if (!pref) {
      const ord = [0, 2, 1, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14];
      return ord.map((i) => list[i]);
    }
    return list
      .map((c, i) => {
        const dx = (c.x0 + w / 2) - cx, dy = (c.y0 + h / 2) - cy;
        const l = Math.hypot(dx, dy) || 1;
        return { c, i, score: (dx * pref.x + dy * pref.y) / l };
      })
      .sort((a, b) => (b.score - a.score) || (a.i - b.i))
      .map((o) => o.c);
  }

  /* 1-й проход — с мягкими препятствиями (комнаты, номера дуг, линия маршрута),
     2-й — только жёсткие (маркеры и уже поставленные плашки) */
  function placePill(pill, box, hard, pref, softTest, safe) {
    const cands = pillCandidates(box, pill.w, pill.h, pref);
    for (let tier = 0; tier < 2; tier++) {
      for (const cnd of cands) {
        const rect = { x0: cnd.x0, y0: cnd.y0, x1: cnd.x0 + pill.w, y1: cnd.y0 + pill.h };
        if (!inSafe(rect, safe)) continue;
        if (hitsAny(rect, hard, 3)) continue;
        if (tier === 0 && softTest && softTest(rect)) continue;
        return { x0: cnd.x0, y0: cnd.y0, rect };
      }
    }
    return null;
  }

  /* крайний случай: зажимаем первую подходящую позицию в безопасную область */
  function clampPill(pill, box, hard, pref, safe) {
    const cands = pillCandidates(box, pill.w, pill.h, pref);
    let first = null;
    for (const cnd of cands) {
      const x0 = clamp(cnd.x0, safe.x0, Math.max(safe.x0, safe.x1 - pill.w));
      const y0 = clamp(cnd.y0, safe.y0, Math.max(safe.y0, safe.y1 - pill.h));
      const rect = { x0, y0, x1: x0 + pill.w, y1: y0 + pill.h };
      if (!first) first = { x0, y0, rect };
      if (hitsAny(rect, hard, 3)) continue;
      return { x0, y0, rect };
    }
    return first;
  }

  /* направление «внутрь от дуги» — к центру циркуля (для плашек дуговых комнат) */
  function markerPref(m, geo) {
    const rm = geo.rooms.find((x) => x.id === m.roomId);
    if (rm && rm.arc && rm.arc.center) {
      const dx = rm.arc.center[0] - m.ax, dy = rm.arc.center[1] - m.ay;
      if (Math.hypot(dx, dy) > 1) {
        const rx = dx * cosR - dy * sinR;
        const ry = (dx * sinR + dy * cosR) * K;
        const l = Math.hypot(rx, ry) || 1;
        return { x: rx / l, y: ry / l };
      }
    }
    return null;
  }

  function markerAnchor(lite, geo) {
    if (!lite) return null;
    if (lite.entry && typeof lite.entry.x === 'number') return lite.entry;
    if (lite.label && typeof lite.label.x === 'number') return lite.label;
    const rm = geo.rooms.find((x) => x.id === lite.id);
    if (rm && rm.r.entry) return rm.r.entry;
    return null;
  }

  function computeArcSpecs(geo, lod, markerRoomIds) {
    const out = [];
    for (const rm of geo.rooms) {
      if (!rm.arc || !rm.label) continue;
      const selected = markerRoomIds.has(rm.id);
      if (lod < 1 && !selected) continue;
      const text = rm.r.short || rm.r.number || '';
      if (!text) continue;
      const fpx = clamp(12.2 + (S - 0.8) * 5.2, 12.2, 16) + (selected ? 0.5 : 0);
      const fontPx = fpx / S;
      const font = `700 ${fontPx}px ${FONT}`;
      const twPlan = measureText(font, text);
      const tw = twPlan * S;
      const th = fpx * 1.06;
      const a0 = view.rot + (rm.label.angle || 0) * Math.PI / 180;
      const a = a0 > Math.PI / 2 || a0 < -Math.PI / 2 ? a0 + Math.PI : a0;
      const p = P(rm.label.x, rm.label.y, rm.zTop);
      const ca = Math.abs(Math.cos(a)), sa = Math.abs(Math.sin(a));
      const ex = (ca * tw + sa * th) / 2 + 1.5;
      const ey = (sa * K * tw + ca * K * th) / 2 + 1.5;
      out.push({
        text, font, fontPx, ax: p[0], ay: p[1], a, tw,
        rect: { x0: p[0] - ex, y0: p[1] - ey, x1: p[0] + ex, y1: p[1] + ey },
      });
    }
    return out;
  }

  function drawArcLabel(a) {
    const cA = Math.cos(a.a), sA = Math.sin(a.a);
    ctx.save();
    ctx.setTransform(
      DPR * S * cA, DPR * S * sA * K,
      -DPR * S * sA, DPR * S * cA * K,
      DPR * a.ax, DPR * a.ay
    );
    ctx.font = a.font;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    ctx.lineWidth = 3.0 / S;
    ctx.strokeStyle = 'rgba(255,255,255,0.9)';
    ctx.strokeText(a.text, 0, 0.7 / S);
    ctx.fillStyle = C.ink;
    ctx.fillText(a.text, 0, 0.7 / S);
    ctx.restore();
  }

  const OFF_DEF = [[0, 0], [0, -15], [0, 15], [0, -28], [0, 28], [-20, 0], [20, 0], [-20, -13], [20, -13], [-20, 13], [20, 13], [0, -42], [0, 42]];

  function placeLabel(sp, hard, soft, safe) {
    const p0 = P(sp.x, sp.y, sp.z || 0);
    const w = measureText(sp.font, sp.text, sp.ls);
    const h = sp.px * 1.14;
    const offs = sp.offs || OFF_DEF;
    for (let pass = 0; pass < 2; pass++) {
      for (const o of offs) {
        const cx = p0[0] + o[0], cy = p0[1] + o[1];
        let x0 = cx - w / 2;
        if (sp.align === 'left') x0 = cx;
        else if (sp.align === 'right') x0 = cx - w;
        const rect = { x0, y0: cy - h / 2, x1: x0 + w, y1: cy + h / 2 };
        if (!inSafe(rect, safe)) continue;
        if (hitsAny(rect, hard, 3)) continue;
        if (pass === 0 && hitsAny(rect, soft, 2)) continue;
        const ax = sp.align === 'left' ? rect.x0 : sp.align === 'right' ? rect.x1 : cx;
        return { rect, cx: ax, cy };
      }
    }
    /* мягкий зажим к границам безопасной зоны (root минус insets), если якорь рядом с краем */
    if (p0[0] > safe.x0 - 90 && p0[0] < safe.x1 + 90 && p0[1] > safe.y0 - 70 && p0[1] < safe.y1 + 70) {
      for (const o of [offs[0], [0, -15], [0, 15], [0, -28], [0, 28]]) {
        const cx = p0[0] + o[0], cy = p0[1] + o[1];
        let x0 = cx - w / 2;
        if (sp.align === 'left') x0 = cx;
        else if (sp.align === 'right') x0 = cx - w;
        x0 = clamp(x0, safe.x0, Math.max(safe.x0, safe.x1 - w));
        const y0 = clamp(cy - h / 2, safe.y0, Math.max(safe.y0, safe.y1 - h));
        const rect = { x0, y0, x1: x0 + w, y1: y0 + h };
        if (hitsAny(rect, hard, 3)) continue;
        if (hitsAny(rect, soft, 2)) continue;
        const ax = sp.align === 'left' ? rect.x0 : sp.align === 'right' ? rect.x1 : (rect.x0 + rect.x1) / 2;
        return { rect, cx: ax, cy: (rect.y0 + rect.y1) / 2 };
      }
    }
    return null;
  }

  function buildGeneralSpecs(geo, lod, markerRoomIds) {
    const specs = [];
    let order = 0;
    const push = (s) => { s.order = order++; specs.push(s); };
    const fd = geo.fd;
    const cx = plan.context || {};

    /* подписи этажа из данных */
    for (const L of (fd.labels || [])) {
      const z = surfaceZAt(geo, L.x, L.y);
      if (L.kind === 'wing') {
        const px = lod >= 2 ? 15 : lod === 1 ? 14 : 12;
        push({
          prio: 1, text: L.text, x: L.x, y: L.y, z,
          font: `700 ${px}px ${FONT}`, px, color: C.ink, align: L.align || 'center',
          ls: '0.01em', halo: 'rgba(255,255,255,0.82)', haloW: 4,
        });
      } else if (L.kind === 'courtyard') {
        if (lod < 1) continue;
        push({
          prio: 1, text: L.text, x: L.x, y: L.y, z,
          font: `600 12.5px ${FONT}`, px: 12.5, color: C.courtText, align: 'center',
          halo: 'rgba(246,251,246,0.85)', haloW: 3.5,
        });
      } else if (L.kind === 'place') {
        if (lod < 1) continue;
        const px = lod >= 2 ? 13 : 12;
        push({
          prio: 1, text: L.text, x: L.x, y: L.y, z,
          font: `600 ${px}px ${FONT}`, px, color: C.ink, align: 'center',
          halo: 'rgba(255,255,255,0.82)', haloW: 4,
        });
      } else if (L.kind === 'note') {
        if (lod < 2) continue;
        push({
          prio: 3, text: L.text, x: L.x, y: L.y, z,
          font: `500 11px ${FONT}`, px: 11, color: C.ink2, align: 'center',
          halo: 'rgba(255,255,255,0.82)', haloW: 3.5,
        });
      } else if (L.kind === 'poi') {
        if (lod < 2) continue;
        push({
          prio: 3, text: L.text, x: L.x, y: L.y, z,
          font: `600 11px ${FONT}`, px: 11, color: C.ink2, align: 'center',
          halo: 'rgba(255,255,255,0.85)', haloW: 3.5,
        });
      }
    }

    /* комнаты без дуг (прямоугольные, зал, кафедра) */
    for (const rm of geo.rooms) {
      if (rm.arc || !rm.label) continue;
      if (markerRoomIds.has(rm.id)) continue; // уже подписана плашкой маркера
      const sel = (state.origin && state.origin.id === rm.id) || (state.dest && state.dest.id === rm.id);
      if (lod < 1 && !sel) continue;
      const text = rm.r.short || rm.r.number || rm.r.title || '';
      if (!text) continue;
      const isNum = !!rm.r.number;
      const px = rm.label.size === 'lg' ? 15 : rm.label.size === 'md' ? 13.5 : 12.5;
      const bold = isNum || rm.label.size === 'lg';
      push({
        prio: 2, text, x: rm.label.x, y: rm.label.y, z: rm.zTop,
        font: `${bold ? 700 : 600} ${px}px ${FONT}`, px,
        color: rm.routable ? C.ink : C.ink2, align: 'center',
        halo: 'rgba(255,255,255,0.9)', haloW: 3.6,
      });
    }

    /* лестницы */
    for (const st of geo.stairs) {
      const central = st.id === 'st:central' || st.kind === 'wide';
      const lbl = central ? 'Центральная лестница' : (st.label || 'Лестница');
      if (central ? lod < 1 : lod < 2) continue;
      const bb = bboxOf(st.poly);
      const mx = (bb[0] + bb[2]) / 2, my = (bb[1] + bb[3]) / 2;
      if (central) {
        push({
          prio: 2, text: lbl, x: mx, y: bb[3], z: ZC.stair,
          font: `500 10.5px ${FONT}`, px: 10.5, color: C.ink2, align: 'center',
          halo: 'rgba(255,255,255,0.88)', haloW: 3.4,
          offs: [[0, -30], [0, 36], [0, -45], [0, 50], [-92, -30], [92, -30], [-92, 36], [92, 36]],
        });
      } else {
        push({
          prio: 3, text: lbl, x: mx, y: my, z: ZC.stair,
          font: `500 10.5px ${FONT}`, px: 10.5, color: C.ink2, align: 'center',
          halo: 'rgba(255,255,255,0.88)', haloW: 3.4,
          offs: [[0, -22], [0, 22], [0, 0], [-42, 0], [42, 0], [0, -36], [0, 36], [-42, -22], [42, -22], [-42, 22], [42, 22]],
        });
      }
    }

    /* контекст: река, улицы, Красная площадь, проходные */
    const floorTexts = new Set((fd.labels || []).map((l) => l.text));
    for (const L of (cx.labels || [])) {
      if (floorTexts.has(L.text)) continue;
      if (L.kind === 'river') {
        const px = lod >= 1 ? 13 : 11.5;
        push({
          prio: 2, text: L.text, x: L.x, y: L.y, z: 0,
          font: `600 ${px}px ${FONT}`, px, color: C.riverText, align: 'center', ls: '0.07em',
          halo: 'rgba(224,238,251,0.92)', haloW: 3.2,
        });
      } else if (L.kind === 'street') {
        if (lod < 2) continue;
        let yy = L.y;
        if (/наб\./.test(L.text)) yy = 706; /* набережная — вдоль променада, а не по воде */
        push({
          prio: 3, text: L.text, x: L.x, y: yy, z: 0,
          font: `500 10.5px ${FONT}`, px: 10.5, color: '#6B7C94', align: 'center', ls: '0.05em',
          halo: 'rgba(255,255,255,0.82)', haloW: 3.4,
        });
      } else if (L.kind === 'place') {
        if (lod < 1) continue;
        const z = surfaceZAt(geo, L.x, L.y);
        const px = lod >= 2 ? 13 : 12;
        push({
          prio: 1, text: L.text, x: L.x, y: L.y, z,
          font: `600 ${px}px ${FONT}`, px, color: C.ink, align: 'center',
          halo: 'rgba(255,255,255,0.82)', haloW: 4,
        });
      }
    }
    if (lod >= 2) {
      for (const b of (cx.blocks || [])) {
        if (!b.label) continue;
        const bb = bboxOf(b.poly);
        const at = b.labelAt || { x: (bb[0] + bb[2]) / 2, y: bb[1] - 10 };
        push({
          prio: 3, text: b.label, x: at.x, y: at.y, z: 0,
          font: `600 11px ${FONT}`, px: 11, color: C.ink2, align: 'center',
          halo: 'rgba(255,255,255,0.86)', haloW: 3.4,
        });
      }
    }

    specs.sort((a, b) => a.prio - b.prio || a.order - b.order);
    return specs;
  }

  function drawOverlay(geo) {
    const r = state && state.route;
    const routeOk = !!(r && r.ok);
    const lod = S >= 0.62 ? 2 : S >= 0.5 ? 1 : 0;

    /* безопасная зона: root минус insets (верхние контролы на мобиле, панель/контролы на десктопе) */
    const ins = normInsets(lastInsets);
    const safe = {
      x0: ins.left + 4,
      y0: ins.top + 4,
      x1: Math.max(ins.left + 44, W - ins.right - 4),
      y1: Math.max(ins.top + 44, H - ins.bottom - 4),
    };

    /* --- маркеры --- */
    const markers = [];
    const markerRoomIds = new Set();
    if (routeOk) {
      if (state.origin && String(r.fromFloor) === floor) {
        const a = markerAnchor(state.origin, geo);
        if (a) {
          markers.push({ kind: 'start', text: state.origin.short || state.origin.title || '', ax: a.x, ay: a.y, roomId: state.origin.id });
          markerRoomIds.add(state.origin.id);
        }
      }
      if (state.dest && String(r.toFloor) === floor) {
        const a = markerAnchor(state.dest, geo);
        if (a) {
          markers.push({ kind: 'finish', text: state.dest.short || state.dest.title || '', ax: a.x, ay: a.y, roomId: state.dest.id });
          markerRoomIds.add(state.dest.id);
        }
      }
    }

    for (const m of markers) {
      const p = P(m.ax, m.ay, ZC.corr);
      m.X = p[0]; m.Y = p[1];
      if (m.kind === 'start') {
        drawStartMarker(m.X, m.Y);
        m.box = { x0: m.X - 13, y0: m.Y - 13, x1: m.X + 13, y1: m.Y + 13 };
      } else {
        drawFinishMarker(m.X, m.Y);
        const hy = m.Y - 23 - 9;
        m.box = { x0: m.X - 15, y0: hy - 14, x1: m.X + 15, y1: m.Y + 2 };
      }
    }

    /* --- дуговые аудитории (радиальные номера) --- */
    const arcSpecs = computeArcSpecs(geo, lod, markerRoomIds);
    const arcRects = arcSpecs.map((a) => a.rect);

    /* мягкие препятствия для плашек: комнаты (полигоны), номера дуг и линия маршрута */
    const roomPolys = geo.rooms.map((rm) => rm.poly.map((q) => P(q[0], q[1], rm.zTop)));
    const routeScreen = (() => {
      if (!routeOk) return null;
      const pts = [];
      for (const sg of r.segments || []) {
        if (String(sg.floor) !== floor) continue;
        for (const q of sg.points || []) pts.push(P(q[0], q[1], ZC.corr));
      }
      return pts.length >= 2 ? pts : null;
    })();
    const pillSoft = (rect) => {
      const rr = { x0: rect.x0 - 2, y0: rect.y0 - 2, x1: rect.x1 + 2, y1: rect.y1 + 2 };
      for (const poly of roomPolys) if (polyHitsRect(poly, rr)) return true;
      if (hitsAny(rect, arcRects, 2)) return true;
      if (routeScreen && polylineHitsRect(routeScreen, { x0: rect.x0 - 3, y0: rect.y0 - 3, x1: rect.x1 + 3, y1: rect.y1 + 3 })) return true;
      return false;
    };

    /* --- плашки концов (высший приоритет) --- */
    const markerRects = markers.map((m) => m.box);
    const pills = [];
    for (const m of markers) {
      /* маркер вне кадра/безопасной зоны — плашку не показываем */
      const mcx = (m.box.x0 + m.box.x1) / 2, mcy = (m.box.y0 + m.box.y1) / 2;
      if (mcx < safe.x0 - 34 || mcx > safe.x1 + 34 || mcy < safe.y0 - 34 || mcy > safe.y1 + 34) continue;
      const pill = makePill(m.text, m.kind === 'start' ? C.accent : C.coral);
      const pref = markerPref(m, geo);
      const hardNow = [...markerRects, ...pills.map((q) => q.rect)];
      let pos = placePill(pill, m.box, hardNow, pref, pillSoft, safe);
      if (!pos) pos = clampPill(pill, m.box, hardNow, pref, safe);
      /* если плашку пришлось утащить далеко от маркера — тоже не показываем */
      const gapX = Math.max(pos.rect.x0 - m.box.x1, m.box.x0 - pos.rect.x1, 0);
      const gapY = Math.max(pos.rect.y0 - m.box.y1, m.box.y0 - pos.rect.y1, 0);
      if (Math.hypot(gapX, gapY) > 44) continue;
      pills.push({ pill, x0: pos.x0, y0: pos.y0, rect: pos.rect });
    }

    const hard = [...markerRects, ...pills.map((q) => q.rect)];

    /* дуговые номера: рисуем, если не пересекают маркеры/плашки */
    const occ = [...hard];
    for (const a of arcSpecs) {
      if (hitsAny(a.rect, hard, 2)) continue;
      drawArcLabel(a);
      occ.push(a.rect);
    }

    /* мягкие препятствия для текста — кроны деревьев */
    const soft = [];
    for (const t of (plan.context && plan.context.trees) || []) {
      const p = P(t.x, t.y, 0);
      const rr = t.r * S;
      if (p[0] < -rr || p[0] > W + rr || p[1] < -rr || p[1] > H + rr) continue;
      soft.push({ x0: p[0] - rr, y0: p[1] - rr * 1.15, x1: p[0] + rr, y1: p[1] + rr * 0.95 });
    }

    /* остальные подписи */
    const specs = buildGeneralSpecs(geo, lod, markerRoomIds);
    for (const sp of specs) {
      const pos = placeLabel(sp, occ, soft, safe);
      if (!pos) continue;
      paintLabel(sp.text, pos.cx, pos.cy, sp.font, sp.color, sp.align, sp.ls, sp.halo, sp.haloW);
      occ.push(pos.rect);
    }

    /* плашки поверх всего */
    for (const q of pills) drawPill(q.pill, q.x0, q.y0);
  }

  /* ---------- кадр ---------- */

  function draw() {
    if (!ctx || !W || !H || !plan) return;
    prepFrame();
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
    ctx.globalAlpha = 1;
    ctx.setLineDash([]);
    drawBackground();
    drawContext();
    const geo = geoFor(floor);
    drawBuilding(geo);
    drawTrees();
    drawRooms(geo);
    drawRoute();
    drawOverlay(geo);
  }

  /* ---------- размер / инициализация ---------- */

  function layout() {
    if (destroyed || !root) return;
    const rect = root.getBoundingClientRect ? root.getBoundingClientRect() : { width: 0, height: 0 };
    const w = Math.max(1, Math.round(rect.width || root.clientWidth || 0));
    const h = Math.max(1, Math.round(rect.height || root.clientHeight || 0));
    const nd = Math.min(window.devicePixelRatio || 1, 2);
    if (w === W && h === H && nd === DPR) return;
    const oldW = W, oldH = H;
    W = w; H = h; DPR = nd;
    canvas.width = Math.round(W * DPR);
    canvas.height = Math.round(H * DPR);
    canvas.style.width = W + 'px';
    canvas.style.height = H + 'px';
    if (!plan) return;
    if (oldW === 0) {
      cam = camForTarget(lastFocus, view, lastInsets);
    } else if (!userAdjusted && !camAnim) {
      cam = camForTarget(lastFocus, view, lastInsets);
      camAnim = null;
    } else {
      cam.x += (W - oldW) / 2;
      cam.y += (H - oldH) / 2;
    }
    requestDraw();
  }

  /* ---------- API ---------- */

  function setState(next) {
    const prevFloor = floor;
    const prevRoute = state && state.route;
    state = next || {};
    floor = String(state.floor == null ? '4' : state.floor);

    const want2d = state.mapMode === '2d';
    if (want2d !== mode2d) {
      if (!hasState) {
        mode2d = want2d;
        view = mode2d ? { rot: 0, k: 1, hf: 0 } : { rot: rot3d, k: k3d, hf: 1 };
        viewAnim = null;
      } else {
        applyMode(want2d ? '2d' : '3d', false);
      }
    }

    if (!hasState) {
      hasState = true;
      if (W && H) {
        camAnim = null;
        cam = camForTarget(lastFocus, view, lastInsets);
        userAdjusted = false;
      }
    }

    /* сброс hover при смене контента */
    if (hoverTarget || hoverCur.size) {
      hoverTarget = null;
      hoverCur = new Map();
      hoverAnim = null;
      if (canvas) canvas.classList.remove('is-pointer');
    }
    void prevFloor; void prevRoute;
    requestDraw();
  }

  function focus(target) {
    if (!plan) return;
    const t = target || {};
    const mode = t.mode || 'floor';
    const inst = !!t.instant || reduced();
    lastInsets = normInsets(t.insets);
    if (mode === 'step' && state && state.route && state.route.ok) {
      const idx = t.step != null ? t.step : state.activeStep;
      lastFocus = { mode: 'step', step: idx };
    } else if (mode === 'route') {
      lastFocus = { mode: state && state.route && state.route.ok ? 'route' : 'floor' };
    } else {
      lastFocus = { mode: 'floor' };
    }
    userAdjusted = false;
    const next = camForTarget(lastFocus, view, lastInsets);
    animateCam(next, inst);
  }

  function fit() {
    if (!plan) return;
    lastFocus = { mode: state && state.route && state.route.ok ? 'route' : 'floor' };
    userAdjusted = false;
    animateCam(camForTarget(lastFocus, view, lastInsets), reduced());
  }

  /* центр безопасной области (root минус insets) */
  function safeCenter() {
    const ins = normInsets(lastInsets);
    return [ins.left + Math.max(40, W - ins.left - ins.right) / 2, ins.top + Math.max(40, H - ins.top - ins.bottom) / 2];
  }

  function zoomTo(s, cx, cy, instant) {
    const px = cx != null ? cx : safeCenter()[0], py = cy != null ? cy : safeCenter()[1];
    const ns = clamp(s, MIN_S, MAX_S);
    /* держим точку плана под (px,py) на месте */
    prepFrame();
    const rx = (px - cam.x) / S, ry = (py - cam.y) / (S * K);
    const to = { x: px - rx * ns, y: py - ry * ns * K, s: ns };
    animateCam(to, instant || reduced());
  }

  function zoomBy(factor) {
    if (!W) return;
    const f = typeof factor === 'number' && isFinite(factor) && factor > 0 ? factor : 1;
    zoomTo(cam.s * f, null, null, reduced());
    userAdjusted = true;
  }

  function applyMode(mode, instant) {
    mode2d = mode === '2d';
    const target = mode2d ? { rot: 0, k: 1, hf: 0 } : { rot: rot3d, k: k3d, hf: 1 };
    const useInstant = !!instant || reduced();
    const targetCam = camForTarget(lastFocus, target, lastInsets);
    camAnim = null;
    if (useInstant) {
      view = { ...target };
      viewAnim = null;
      cam = targetCam;
      userAdjusted = false;
      requestDraw();
      return;
    }
    const t0 = nowMs();
    viewAnim = { t0, dur: 320, from: { ...view }, to: target };
    camAnim = { t0, dur: 320, from: { ...cam }, to: targetCam };
    userAdjusted = false;
    requestDraw();
  }

  function setMode(mode) {
    const m = mode === '2d' ? '2d' : '3d';
    if (state) state.mapMode = m;
    if ((m === '2d') === mode2d && !viewAnim) return;
    applyMode(m, false);
  }

  function resize() { layout(); }

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    if (rafId != null) { cancelAnimationFrame(rafId); rafId = null; }
    camAnim = null; viewAnim = null; hoverAnim = null;
    if (ro) { try { ro.disconnect(); } catch (e) {} ro = null; }
    window.removeEventListener('resize', layout);
    if (canvas) {
      canvas.removeEventListener('pointerdown', onPointerDown);
      canvas.removeEventListener('pointermove', onPointerMove);
      canvas.removeEventListener('pointerup', onPointerUp);
      canvas.removeEventListener('pointercancel', onPointerUp);
      canvas.removeEventListener('pointerleave', onPointerLeave);
      canvas.removeEventListener('wheel', onWheel);
      if (canvas.parentNode) canvas.parentNode.removeChild(canvas);
      canvas = null;
    }
    ctx = null;
    geoCache = new Map();
  }

  /* ---------- взаимодействие ---------- */

  const pointers = new Map();
  let dragInfo = null;
  let pinch = null;
  let rectCache = { left: 0, top: 0, width: 0, height: 0 };

  function refreshRect() {
    if (!canvas) return;
    const r = canvas.getBoundingClientRect();
    rectCache = { left: r.left, top: r.top, width: r.width, height: r.height };
  }

  function roomAtScreen(px, py) {
    if (!plan) return null;
    const geo = geoFor(floor);
    prepFrame();
    for (let i = geo.rooms.length - 1; i >= 0; i--) {
      const rm = geo.rooms[i];
      const z = rm.zTop;
      const p = inv(px, py + z * V);
      if (pointInPoly(p[0], p[1], rm.poly, 0)) return rm.r;
    }
    return null;
  }

  function setHover(id) {
    if (hoverTarget === id) return;
    hoverTarget = id;
    const to = new Map();
    if (id) to.set(id, 1);
    if (reduced()) {
      hoverCur = to;
      hoverAnim = null;
      requestDraw();
    } else {
      hoverAnim = { t0: nowMs(), dur: 140, from: new Map(hoverCur), to };
      requestDraw();
    }
    if (canvas) canvas.classList.toggle('is-pointer', !!id && !dragInfo);
  }

  function updateHover(clientX, clientY) {
    if (dragInfo || pointers.size) return;
    const room = roomAtScreen(clientX - rectCache.left, clientY - rectCache.top);
    setHover(room ? room.id : null);
  }

  function onPointerDown(e) {
    if (e.button != null && e.pointerType === 'mouse' && e.button !== 0) return;
    refreshRect();
    try { canvas.setPointerCapture(e.pointerId); } catch (err) {}
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    camAnim = null;
    if (pointers.size === 1) {
      dragInfo = { id: e.pointerId, x: e.clientX, y: e.clientY, moved: false, t0: nowMs() };
    } else if (pointers.size === 2) {
      const [a, b] = [...pointers.values()];
      pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2 };
      if (dragInfo) dragInfo.moved = true;
      setHover(null);
    }
    if (e.cancelable) e.preventDefault();
  }

  function onPointerMove(e) {
    if (!canvas) return;
    const pt = pointers.get(e.pointerId);
    if (!pt) {
      if (e.pointerType === 'mouse') updateHover(e.clientX, e.clientY);
      return;
    }
    const dx = e.clientX - pt.x, dy = e.clientY - pt.y;
    if (pointers.size === 1 && dragInfo && dragInfo.id === e.pointerId) {
      if (!dragInfo.moved && Math.hypot(e.clientX - dragInfo.x, e.clientY - dragInfo.y) > 4) {
        dragInfo.moved = true;
        canvas.classList.add('is-dragging');
        canvas.classList.remove('is-pointer');
      }
      if (dragInfo.moved) {
        cam.x += dx;
        cam.y += dy;
        userAdjusted = true;
        requestDraw();
      }
    } else if (pointers.size >= 2) {
      const [a, b] = [...pointers.values()];
      const d0 = pinch ? pinch.d : 0;
      const mx0 = pinch ? pinch.mx : 0, my0 = pinch ? pinch.my : 0;
      /* обновляем сохранённую позицию этого пальца уже после вычислений */
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (d0 === 0) return;
      const cur = [...pointers.values()];
      const a2 = cur[0], b2 = cur[1];
      const d = Math.hypot(a2.x - b2.x, a2.y - b2.y);
      const mx = (a2.x + b2.x) / 2, my = (a2.y + b2.y) / 2;
      prepFrame();
      if (d > 1) zoomAt(mx - rectCache.left, my - rectCache.top, d / d0);
      cam.x += mx - mx0;
      cam.y += my - my0;
      pinch = { d, mx, my };
      userAdjusted = true;
      requestDraw();
    }
    if (pointers.size === 1) pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (e.cancelable) e.preventDefault();
  }

  function zoomAt(px, py, factor) {
    prepFrame();
    const ns = clamp(S * factor, MIN_S, MAX_S);
    if (ns === S) return;
    const rx = (px - cam.x) / S, ry = (py - cam.y) / (S * K);
    cam.x = px - rx * ns;
    cam.y = py - ry * ns * K;
    cam.s = ns;
  }

  function onPointerUp(e) {
    if (!canvas) return;
    const wasDrag = dragInfo && dragInfo.id === e.pointerId ? dragInfo : null;
    pointers.delete(e.pointerId);
    if (wasDrag) {
      const isClick = !wasDrag.moved && e.type === 'pointerup' && nowMs() - wasDrag.t0 < 800;
      dragInfo = null;
      canvas.classList.remove('is-dragging');
      if (isClick) {
        refreshRect();
        const room = roomAtScreen(e.clientX - rectCache.left, e.clientY - rectCache.top);
        if (room && typeof stateApi.onRoomClick === 'function') {
          try { stateApi.onRoomClick(room.id); } catch (err) { /* noop */ }
        }
      }
    } else if (dragInfo && !dragInfo.moved) {
      /* второй палец ушёл — продолжаем жест как панораму */
      dragInfo.moved = true;
    }
    if (pointers.size < 2) pinch = null;
    if (pointers.size === 1) {
      const [id, p] = [...pointers.entries()][0];
      dragInfo = { id, x: p.x, y: p.y, moved: true, t0: nowMs() };
    } else if (pointers.size === 0) {
      pinch = null;
      canvas.classList.remove('is-dragging');
      if (e.pointerType === 'mouse' && e.type === 'pointerup') updateHover(e.clientX, e.clientY);
    }
  }

  function onPointerLeave(e) {
    if (pointers.size === 0 && e.pointerType === 'mouse') setHover(null);
  }

  function onWheel(e) {
    if (!canvas) return;
    e.preventDefault();
    camAnim = null;
    let dy = e.deltaY;
    if (e.deltaMode === 1) dy *= 16;
    else if (e.deltaMode === 2) dy *= H;
    dy = clamp(dy, -240, 240);
    const f = Math.exp(-dy * (e.ctrlKey ? 0.008 : 0.0016));
    refreshRect();
    zoomAt(e.clientX - rectCache.left, e.clientY - rectCache.top, f);
    userAdjusted = true;
    requestDraw();
  }

  let ro = null;

  /* ---------- старт ---------- */

  try {
    plan = typeof stateApi.getPlan === 'function' ? stateApi.getPlan() : null;
  } catch (e) { plan = null; }
  if (plan && plan.view) {
    const v = plan.view;
    if (typeof v.rotationDeg === 'number') rot3d = v.rotationDeg * Math.PI / 180;
    if (typeof v.orthoTiltDeg === 'number') k3d = Math.sin(clamp(v.orthoTiltDeg, 10, 90) * Math.PI / 180);
    view = { rot: rot3d, k: k3d, hf: 1 };
  }

  if (root) {
    if (getComputedStyle(root).position === 'static') root.style.position = 'relative';
    canvas = document.createElement('canvas');
    canvas.className = 'nb-canvas';
    canvas.setAttribute('aria-label', 'Атлас ГУК: интерактивный план этажа');
    canvas.setAttribute('role', 'img');
    const cs = canvas.style;
    cs.position = 'absolute';
    cs.left = '0'; cs.top = '0'; cs.width = '100%'; cs.height = '100%';
    cs.display = 'block';
    cs.touchAction = 'none';
    cs.userSelect = 'none';
    cs.webkitUserSelect = 'none';
    cs.outline = 'none';
    cs.cursor = 'grab';
    root.appendChild(canvas);
    ctx = canvas.getContext('2d', { alpha: false });
    refreshRect();
    canvas.addEventListener('pointerdown', onPointerDown);
    canvas.addEventListener('pointermove', onPointerMove);
    canvas.addEventListener('pointerup', onPointerUp);
    canvas.addEventListener('pointercancel', onPointerUp);
    canvas.addEventListener('pointerleave', onPointerLeave);
    canvas.addEventListener('wheel', onWheel, { passive: false });
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    window.addEventListener('resize', layout);
    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(() => layout());
      try { ro.observe(root); } catch (e) { ro = null; }
    }
    if (document.fonts && document.fonts.ready) {
      document.fonts.ready.then(() => { if (!destroyed) requestDraw(); }).catch(() => {});
      try { document.fonts.addEventListener('loadingdone', () => { if (!destroyed) requestDraw(); }); } catch (e) {}
    }
    layout();
  }

  return { setState, focus, zoomBy, fit, setMode, resize, destroy };
}
