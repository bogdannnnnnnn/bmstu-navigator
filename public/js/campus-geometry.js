// Чистая геометрия кампуса v2: кровли, портик Дворца, проходные, двор, мост УЛК,
// камера (привязка к земле), экранная проекция и раскладка подписей.
// Без DOM и three.js — используется campus3d.js, campus.js и тестом campus-geometry.test.mjs.
// Координаты — метры site-layout (x вправо, z = y схемы). Привязка к north.png:
//   (u, v) = 4·(143 + .353·x − .936·z, 155 + .936·x + .353·z)  — из contract.md (проверено наложением).

/* ================================================================== */
/* Двор, проходные, фонтан, памятник, портал                           */
/* ================================================================== */

/** Обратный поворот north.png: (u,v) пиксели → метры site-layout. */
export function yardUV(u, v) {
  const D = 0.353 * 0.353 + 0.936 * 0.936;
  const a = u / 4 - 143, b = v / 4 - 155;
  return [round3((0.353 * a + 0.936 * b) / D), round3((-0.936 * a + 0.353 * b) / D)];
}
export function yardToUV(x, z) {
  return [4 * (143 + 0.353 * x - 0.936 * z), 4 * (155 + 0.936 * x + 0.353 * z)];
}
function round3(v) { return Math.round(v * 1000) / 1000; }

// Два каменных домика проходных — реальные многоугольники OSM (way 32341958, way 98180832),
// спроецированные в метры site-layout (y = −(lat−lat0)·ky).
export const GATEHOUSE_OSM = {
  'gate:1': { osmWay: 32341958, name: 'Проходная №1 МГТУ им Н.Э.Баумана', outer: [[-66.3, -98.9], [-58.3, -96.1], [-62.9, -82.7], [-71.0, -85.4]] },
  'gate:2': { osmWay: 98180832, name: 'Проходная №2 МГТУ им Н.Э.Баумана', outer: [[-119.6, 39.9], [-117.1, 33.7], [-109.1, 37.7], [-111.7, 43.4], [-114.0, 42.4], [-117.1, 41.0]] },
};

// Точки north.png (красные маркеры) → метры.
const YARD_DOTS = {
  gate1: [821.9, 245.5], gate2: [266.0, 245.6], fountain: [534.6, 293.2], monument: [530.7, 353.8],
  portal: [544.0, 850.4], // совпадает с контрактной точкой [51.82, 27.34]
  doorRight: [428, 450], rightApproach: [440, 397], rightInner: [440, 450],
  doorLeft: [664, 450], leftApproach: [652, 397], leftInner: [652, 450],
  in1: [822, 289], in2: [266, 289],
};

/** Фонтан r=5 м; малая чаша шалфейно-синяя. */
export const FOUNTAIN = (() => {
  const [x, z] = yardUV(...YARD_DOTS.fountain);
  return { x, z, r: 5.0, bowlR: 2.1 };
})();

/** Памятник: бронзовая миниатюра на граните (у площади, спиной к нему — правый вход к южному крылу). */
export const MONUMENT = (() => {
  const [x, z] = yardUV(...YARD_DOTS.monument);
  return { x, z, baseR: 1.9 };
})();

/** Портал на фасаде Высотки со стороны Яузы (контракт: точно [51.82, 27.34]). */
export const PORTAL = { x: 51.82, z: 27.34, edgeA: [44.2, 46.0], edgeB: [59.6, 8.3] };

export const GATES = (() => {
  const out = {};
  for (const id of ['gate:1', 'gate:2']) {
    const g = GATEHOUSE_OSM[id];
    const c = polyCentroid(g.outer);
    const [dx, dz] = yardUV(...YARD_DOTS[id === 'gate:1' ? 'gate1' : 'gate2']);
    out[id] = { id, label: id === 'gate:1' ? 'КПП № 1' : 'КПП № 2', x: c[0], z: c[1], marker: [dx, dz], polygon: g.outer, osmWay: g.osmWay };
  }
  out['gate:portal'] = { id: 'gate:portal', label: 'Портал', x: PORTAL.x, z: PORTAL.z, polygon: null };
  return out;
})();

export const GATE_LABELS = [
  { id: 'gate:1', text: 'КПП № 1' },
  { id: 'gate:2', text: 'КПП № 2' },
  { id: 'gate:portal', text: 'Портал' },
];

// Дорожки двора по north.png (uv) → метры. Проходные: зайти на территорию по u до v≈289,
// к памятнику, обходя фонтан по дорожке снизу, обойти монумент, разойтись к боковым дверям.
const YARD_PATHS_UV = [
  // КПП №1 → памятник (обход фонтана снизу)
  [[822, 246], [822, 289], [780, 303], [720, 320], [652, 338], [596, 350], [556, 361]],
  // КПП №2 → памятник (обход фонтана снизу)
  [[266, 246], [266, 289], [312, 303], [372, 322], [432, 341], [486, 355], [506, 360]],
  // Памятник → правая (меньший u) боковая дверь
  [[500, 365], [468, 379], [440, 397], [440, 450], [428, 450]],
  // Памятник → левая боковая дверь
  [[562, 365], [598, 380], [652, 397], [652, 450], [664, 450]],
  // Связка «фонтан — кольцо памятника»
  [[534.6, 314.2], [531.6, 327.6]],
];
export const YARD_PATHS = YARD_PATHS_UV.map((pts) => pts.map(([u, v]) => yardUV(u, v)));

/** Кольцо вокруг памятника (радиус 6.5 м) — чтобы обойти монумент. */
export const MONUMENT_RING = (() => {
  const pts = [];
  const R = 6.5;
  for (let i = 0; i <= 20; i++) {
    const a = (i / 20) * Math.PI * 2;
    pts.push([MONUMENT.x + Math.cos(a) * R, MONUMENT.z + Math.sin(a) * R]);
  }
  return pts;
})();

/** Домашняя точка якоря подписи ворот в 3D: центр домика / портал. */
export const GATE_ANCHORS = {
  'gate:1': [GATES['gate:1'].x, 0, GATES['gate:1'].z],
  'gate:2': [GATES['gate:2'].x, 0, GATES['gate:2'].z],
  'gate:portal': [PORTAL.x, 0, PORTAL.z],
};

/* ================================================================== */
/* Мост у УЛК: реальная пешеходная ломаная way=1217994895             */
/* ================================================================== */

export const ULK_BRIDGE = {
  osmWay: 1217994895,
  name: 'Пешеходный переход у УЛК',
  points: [
    [479.1, -510.9], [489.8, -526.7], [498.5, -543.5], [524.4, -607.1], [528.4, -611.9],
    [531.8, -614.4], [535.7, -616.2], [540.2, -617.4], [544.3, -617.5], [564.8, -612.3],
    [600.0, -604.2], [608.8, -602.0], [622.1, -598.8], [656.3, -589.9], [658.8, -588.3],
    [660.1, -585.8], [661.4, -581.8], [661.2, -578.6], [659.6, -573.8], [656.2, -570.5],
    [652.4, -569.3], [648.4, -569.5], [622.5, -586.9], [619.2, -591.1], [618.5, -594.1],
  ],
  width: 3.4,
  deckY: 1.25,
  bankClear: 19,
  // Пролёт над водой (между точками 9, 10) — опор в воде нет.
  waterSpan: [9, 10],
};

/** Дуговая координата s (м от начала) для каждой вершины ломаной моста. */
export const ULK_BRIDGE_ARC = (() => {
  const P = ULK_BRIDGE.points, S = [0];
  for (let i = 1; i < P.length; i++) S.push(S[i - 1] + Math.hypot(P[i][0] - P[i - 1][0], P[i][1] - P[i - 1][1]));
  return S;
})();

/**
 * Профиль настила моста у УЛК (спецификация Astra):
 * 4.8–5.0 м в центре над водой и пересекающими набережными дорогами; плавные спуски к земле
 * на участках за дорогами (s 54→136 подъём, 136→197 верхняя площадка, 197→241 спуск);
 * сухопутная петля и подход у УЛК — низкий настил 1.02 м; концы съезжают до 0.86 м (края не висят).
 * Опоры: только на суше вне проезжей части и вне воды; над водой и дорогами — чистый пролёт
 * от s=103 (западный берег) до s=203 (восточный берег).
 */
export const ULK_BRIDGE_PROFILE = {
  ground: 1.02, high: 4.9, taper: 0.86, endLen: 2.6,
  rampUp: [54, 136], rampDown: [197, 241],
  waterS: [149, 189],
  roadCrossS: [119.1, 129.4, 130.7, 144.7, 193.6, 207.6, 210.2],
  pierS: [8.5, 17, 26, 35, 44, 52, 58.5, 66, 73.5, 81, 88.5, 96, 103, 203, 217, 226, 234, 240.5, 250, 258, 266, 274, 282, 290, 297.5, 304.5, 310],
};
export function smooth01(t) { t = clamp(t, 0, 1); return t * t * (3 - 2 * t); }
/** Высота настила моста у УЛК на дуговой координате s. */
export function ulkBridgeDeckY(s) {
  const P = ULK_BRIDGE_PROFILE, S = ULK_BRIDGE_ARC, total = S[S.length - 1];
  if (s < P.endLen) return P.taper + (P.ground - P.taper) * smooth01(s / P.endLen);
  if (total - s < P.endLen) return P.taper + (P.ground - P.taper) * smooth01((total - s) / P.endLen);
  if (s <= P.rampUp[0] || s >= P.rampDown[1]) return P.ground;
  if (s < P.rampUp[1]) return P.ground + (P.high - P.ground) * smooth01((s - P.rampUp[0]) / (P.rampUp[1] - P.rampUp[0]));
  if (s <= P.rampDown[0]) return P.high;
  return P.ground + (P.high - P.ground) * smooth01((P.rampDown[1] - s) / (P.rampDown[1] - P.rampDown[0]));
}
/** Точка и касательная на ломаной моста по дуговой координате s. */
export function ulkBridgeAt(s) {
  const P = ULK_BRIDGE.points, S = ULK_BRIDGE_ARC, total = S[S.length - 1];
  const sv = clamp(s, 0, total);
  let i = 0; while (i < P.length - 2 && S[i + 1] < sv) i++;
  const t = (sv - S[i]) / Math.max(1e-9, S[i + 1] - S[i]);
  const a = P[i], b = P[i + 1], l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
  return { x: a[0] + (b[0] - a[0]) * t, z: a[1] + (b[1] - a[1]) * t, tx: (b[0] - a[0]) / l, tz: (b[1] - a[1]) / l, s: sv };
}
/** Передискретизация ломаной моста с шагом ≤ step: [x, z, s, tx, tz] — для профилированных лент и бортов. */
export function ulkBridgeResample(step = 2) {
  const total = ULK_BRIDGE_ARC[ULK_BRIDGE_ARC.length - 1];
  const out = [];
  for (let s = 0; s < total; s += step) { const p = ulkBridgeAt(s); out.push([p.x, p.z, s, p.tx, p.tz]); }
  const e = ulkBridgeAt(total); out.push([e.x, e.z, total, e.tx, e.tz]);
  return out;
}

/* ================================================================== */
/* Портик Слободского дворца                                           */
/* ================================================================== */

export const PALACE_PORTICO = {
  a: [-42.8, 9.5],
  b: [-29.2, -26.4],
  center: [-36, -8.45],
  width: 38.39,
  depth: 3.4,
  podiumH: 1.25,
  columns: 6,
  colDiameter: 1.35,
  colHeight: 7.6,
  entablatureH: 1.15,
  pedimentH: 2.5,
  toward: [MONUMENT.x, MONUMENT.z],
};

/** Проверяет, что отрезок A→B — реальное ребро контура, и считает ориентацию портика. */
export function porticoSpec(outerRing) {
  const ring = cleanRing(outerRing);
  const A = PALACE_PORTICO.a, B = PALACE_PORTICO.b;
  let found = null;
  for (let i = 0; i < ring.length; i++) {
    const p = ring[i], q = ring[(i + 1) % ring.length];
    const d1 = Math.hypot(p[0] - A[0], p[1] - A[1]), d2 = Math.hypot(q[0] - B[0], q[1] - B[1]);
    const e1 = Math.hypot(p[0] - B[0], p[1] - B[1]), e2 = Math.hypot(q[0] - A[0], q[1] - A[1]);
    if (d1 < 0.05 && d2 < 0.05) { found = { p, q, flip: false }; break; }
    if (e1 < 0.05 && e2 < 0.05) { found = { p, q, flip: true }; break; }
  }
  if (!found) return null;
  const p = found.flip ? found.q : found.p, q = found.flip ? found.p : found.q;
  const tx = q[0] - p[0], tz = q[1] - p[1], len = Math.hypot(tx, tz);
  const t = [tx / len, tz / len];
  let n = [t[1], -t[0]];
  const cx = (p[0] + q[0]) / 2, cz = (p[1] + q[1]) / 2;
  const toward = PALACE_PORTICO.toward;
  if (n[0] * (toward[0] - cx) + n[1] * (toward[1] - cz) < 0) n = [-n[0], -n[1]];
  const yaw = Math.atan2(-n[1], n[0]); // локальная +X группы → наружу (на площадь к памятнику)
  return {
    p, q, center: [cx, cz], length: len, tangent: t, normal: n, yaw,
    width: len - 0.6, depth: PALACE_PORTICO.depth, columns: PALACE_PORTICO.columns,
  };
}

/* ================================================================== */
/* Камера: проекция, привязка к земле, zoom/pinch/pan                  */
/* ================================================================== */

export const GROUND_Y = 0;
export const GUK_FOCUS = { az: -111, el: 57, pad: 0.9 };
export const CAMERA_LIMITS = { minDist: 70, maxDist: 3800 };

export function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }

export function viewportInfo(W, H, insets = {}) {
  const l = insets.left || 0, r = insets.right || 0, t = insets.top || 0, b = insets.bottom || 0;
  const aw = Math.max(1, W - l - r), ah = Math.max(1, H - t - b);
  return { W, H, x0: l, y0: t, x1: W - r, y1: H - b, aw, ah, cx: l + aw / 2, cy: t + ah / 2 };
}

export function cameraBasis(view) {
  const az = (view.az * Math.PI) / 180, el = (view.el * Math.PI) / 180;
  const ce = Math.cos(el), se = Math.sin(el);
  const pos = { x: view.x + view.dist * ce * Math.sin(az), y: view.y + view.dist * se, z: view.z + view.dist * ce * Math.cos(az) };
  const f = { x: -ce * Math.sin(az), y: -se, z: -ce * Math.cos(az) };
  const r = { x: Math.cos(az), y: 0, z: -Math.sin(az) };
  const u = { x: -se * Math.sin(az), y: ce, z: -se * Math.cos(az) };
  return { pos, f, r, u };
}

/** Экранная проекция точки мира (px от левого верхнего угла канваса); учитывает вложения UI. */
export function projectPoint(view, vp, fov, P) {
  const B = cameraBasis(view);
  const vx = P[0] - B.pos.x, vy = P[1] - B.pos.y, vz = P[2] - B.pos.z;
  const d = vx * B.f.x + vy * B.f.y + vz * B.f.z;
  const xc = vx * B.r.x + vy * B.r.y + vz * B.r.z;
  const yc = vx * B.u.x + vy * B.u.y + vz * B.u.z;
  const focal = vp.H / (2 * Math.tan((fov * Math.PI) / 360));
  const dd = Math.max(d, 1e-3);
  return { x: vp.cx + (xc / dd) * focal, y: vp.cy - (yc / dd) * focal, depth: d, ok: d > 1e-3 };
}

export function rayAtScreen(view, vp, fov, sx, sy) {
  const B = cameraBasis(view);
  const focal = vp.H / (2 * Math.tan((fov * Math.PI) / 360));
  const rx = (sx - vp.cx) / focal, ry = -(sy - vp.cy) / focal;
  let dx = B.f.x + B.r.x * rx + B.u.x * ry;
  let dy = B.f.y + B.r.y * rx + B.u.y * ry;
  let dz = B.f.z + B.r.z * rx + B.u.z * ry;
  const l = Math.hypot(dx, dy, dz) || 1;
  return [dx / l, dy / l, dz / l];
}

/** Точка на плоскости земли (y = groundY) под экранной точкой (sx, sy). */
export function groundPointAtScreen(view, vp, fov, sx, sy, groundY = GROUND_Y) {
  const [dx, dy, dz] = rayAtScreen(view, vp, fov, sx, sy);
  if (dy > -1e-5) return null;
  const B = cameraBasis(view);
  const t = (groundY - B.pos.y) / dy;
  if (t <= 0) return null;
  return [B.pos.x + dx * t, groundY, B.pos.z + dz * t];
}

/**
 * Масштабирование с якорем в плоскости земли: точка земли под курсором (sx,sy) не двигается,
 * высота цели (view.y) постоянна. factor = прежний_масштаб / новый (dist = dist / factor).
 */
export function zoomAtGround(view, vp, fov, sx, sy, factor, { minD = CAMERA_LIMITS.minDist, maxD = CAMERA_LIMITS.maxDist, groundY = GROUND_Y } = {}) {
  const g0 = groundPointAtScreen(view, vp, fov, sx, sy, groundY);
  const dist = clamp(view.dist / (factor || 1), minD, maxD);
  const v2 = { ...view, dist };
  if (!g0) return v2;
  const g1 = groundPointAtScreen(v2, vp, fov, sx, sy, groundY);
  if (!g1) return v2;
  return { ...v2, x: view.x + (g0[0] - g1[0]), z: view.z + (g0[2] - g1[2]) };
}

/** Сдвиг цели по земле: точка земли под (ax,ay) переезжает в (ax+dx, ay+dy). */
export function panGround(view, vp, fov, dx, dy, ax, ay, { groundY = GROUND_Y } = {}) {
  const sx = ax == null ? vp.cx : ax, sy = ay == null ? vp.cy : ay;
  const g0 = groundPointAtScreen(view, vp, fov, sx, sy, groundY);
  const g1 = groundPointAtScreen(view, vp, fov, sx + dx, sy + dy, groundY);
  if (!g0 || !g1) return { ...view };
  return { ...view, x: view.x + (g0[0] - g1[0]), z: view.z + (g0[2] - g1[2]) };
}

/**
 * Один шаг pinch: prev/next = {cx, cy, d} — середина и расстояние между пальцами на прошлом/новом кадре.
 * Инкрементально (без накопления дрейфа от начального центра): масштаб вокруг прежней середины,
 * затем перенос цели по земле так, чтобы зажатая точка земли оказалась под новой серединой.
 */
export function pinchStep(view, vp, fov, prev, next, opts = {}) {
  const { minD = CAMERA_LIMITS.minDist, maxD = CAMERA_LIMITS.maxDist, groundY = GROUND_Y } = opts;
  const factor = (next.d || 1) / Math.max(1, prev.d || 1);
  let v = zoomAtGround(view, vp, fov, prev.cx, prev.cy, factor, { minD, maxD, groundY });
  const g0 = groundPointAtScreen(v, vp, fov, prev.cx, prev.cy, groundY);
  const g1 = groundPointAtScreen(v, vp, fov, next.cx, next.cy, groundY);
  if (g0 && g1) v = { ...v, x: v.x + (g0[0] - g1[0]), z: v.z + (g0[2] - g1[2]) };
  return v;
}

/**
 * Вписать точки мира в свободную область (вложения UI) при фиксированной высоте цели y.
 * Возвращает {x,y,z,az,el,dist}; цель перемещается только по плоскости земли.
 */
export function fitViewToPoints(pts, { az, el, fov = 30, vp, pad = 0.94, y = GROUND_Y, minD = 40, maxD = 5200 }) {
  let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
  for (const p of pts) { x0 = Math.min(x0, p[0]); x1 = Math.max(x1, p[0]); z0 = Math.min(z0, p[2]); z1 = Math.max(z1, p[2]); }
  let tx = (x0 + x1) / 2, tz = (z0 + z1) / 2, dist = 900;
  const azr = (az * Math.PI) / 180, elr = (el * Math.PI) / 180;
  const focalDummy = 1;
  const r = { x: Math.cos(azr), z: -Math.sin(azr) }, fh = { x: Math.sin(azr), z: Math.cos(azr) };
  for (let it = 0; it < 12; it++) {
    const view = { x: tx, y, z: tz, az, el, dist };
    let sx0 = Infinity, sx1 = -Infinity, sy0 = Infinity, sy1 = -Infinity;
    for (const p of pts) {
      const q = projectPoint(view, vp, fov, p);
      sx0 = Math.min(sx0, q.x); sx1 = Math.max(sx1, q.x); sy0 = Math.min(sy0, q.y); sy1 = Math.max(sy1, q.y);
    }
    const need = Math.max((sx1 - sx0) / (vp.aw * pad), (sy1 - sy0) / (vp.ah * pad));
    dist = clamp(dist * need, minD, maxD);
    // после смены dist точки масштабируются вокруг (vp.cx, vp.cy) — пересчитать центр
    const view2 = { ...view, dist };
    let ax0 = Infinity, ax1 = -Infinity, ay0 = Infinity, ay1 = -Infinity;
    for (const p of pts) {
      const q = projectPoint(view2, vp, fov, p);
      ax0 = Math.min(ax0, q.x); ax1 = Math.max(ax1, q.x); ay0 = Math.min(ay0, q.y); ay1 = Math.max(ay1, q.y);
    }
    const cxs = (ax0 + ax1) / 2, cys = (ay0 + ay1) / 2;
    const focal = vp.H / (2 * Math.tan((fov * Math.PI) / 360));
    // сдвиг цели по земле: проекция bbox-центра переезжает из (cxs,cys) в центр свободной области (vp.cx,vp.cy)
    const tR = ((cxs - vp.cx) * dist) / focal;
    const tF = ((cys - vp.cy) * dist) / (focal * Math.max(0.25, Math.sin(elr)));
    tx += tR * r.x + tF * fh.x;
    tz += tR * r.z + tF * fh.z;
    void focalDummy;
  }
  return { x: tx, y, z: tz, az, el, dist };
}

/* ================================================================== */
/* Кольца, отступы, кровли                                             */
/* ================================================================== */

export function cleanRing(ring, eps = 0.05) {
  const out = [];
  for (const p of ring || []) {
    const l = out[out.length - 1];
    if (!l || Math.hypot(l[0] - p[0], l[1] - p[1]) > eps) out.push([p[0], p[1]]);
  }
  while (out.length > 1 && Math.hypot(out[0][0] - out[out.length - 1][0], out[0][1] - out[out.length - 1][1]) <= eps) out.pop();
  return out;
}
export function ringArea(ring) {
  let a = 0;
  for (let i = 0; i < ring.length; i++) { const p = ring[i], q = ring[(i + 1) % ring.length]; a += p[0] * q[1] - q[0] * p[1]; }
  return a / 2;
}
export function signedArea(ring) { return ringArea(ring); }
export function normRing(ring) {
  const r = cleanRing(ring);
  if (r.length < 3) return r;
  return ringArea(r) < 0 ? r.slice().reverse() : r;
}
export function polyCentroid(ring) {
  let a = 0, cx = 0, cy = 0;
  for (let i = 0; i < ring.length; i++) {
    const p = ring[i], q = ring[(i + 1) % ring.length];
    const f = p[0] * q[1] - q[0] * p[1];
    a += f; cx += (p[0] + q[0]) * f; cy += (p[1] + q[1]) * f;
  }
  if (Math.abs(a) < 1e-9) { const b = ring.reduce((s, p) => [s[0] + p[0], s[1] + p[1]], [0, 0]); return [b[0] / ring.length, b[1] / ring.length]; }
  return [cx / (3 * a), cy / (3 * a)];
}
export function polyBBox(poly) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const p of poly) { if (p[0] < x0) x0 = p[0]; if (p[0] > x1) x1 = p[0]; if (p[1] < y0) y0 = p[1]; if (p[1] > y1) y1 = p[1]; }
  return { x0, y0, x1, y1 };
}
export function pointInRing(x, z, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0], zi = ring[i][1], xj = ring[j][0], zj = ring[j][1];
    if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}
export function distPointSeg(px, pz, a, b) {
  const dx = b[0] - a[0], dz = b[1] - a[1];
  const l2 = dx * dx + dz * dz || 1e-9;
  const t = clamp(((px - a[0]) * dx + (pz - a[1]) * dz) / l2, 0, 1);
  return Math.hypot(px - (a[0] + dx * t), pz - (a[1] + dz * t));
}
export function pointToRingDist(px, pz, ring) {
  let d = Infinity;
  for (let i = 0; i < ring.length; i++) d = Math.min(d, distPointSeg(px, pz, ring[i], ring[(i + 1) % ring.length]));
  return d;
}

/**
 * Смещение кольца по нормали: dist > 0 — наружу, dist < 0 — внутрь (для кольца с положительной площадью;
 * для отрицательного ориентация учитывается автоматически). Углы — митер с ограничением.
 */
export function offsetRing(ringRaw, dist) {
  const ring = cleanRing(ringRaw);
  const n = ring.length;
  if (n < 3) return [];
  const ccw = ringArea(ring) > 0;
  const out = [];
  for (let i = 0; i < n; i++) {
    const p = ring[(i - 1 + n) % n], c = ring[i], q = ring[(i + 1) % n];
    let e1x = c[0] - p[0], e1y = c[1] - p[1], e2x = q[0] - c[0], e2y = q[1] - c[1];
    const l1 = Math.hypot(e1x, e1y) || 1, l2 = Math.hypot(e2x, e2y) || 1;
    e1x /= l1; e1y /= l1; e2x /= l2; e2y /= l2;
    let n1x = e1y, n1y = -e1x, n2x = e2y, n2y = -e2x;
    if (!ccw) { n1x = -n1x; n1y = -n1y; n2x = -n2x; n2y = -n2y; }
    let mx = n1x + n2x, my = n1y + n2y;
    const ml = Math.hypot(mx, my);
    if (ml < 1e-6) { // разворот на 180° — берём нормаль первого ребра
      out.push([c[0] + n1x * dist, c[1] + n1y * dist]);
      continue;
    }
    mx /= ml; my /= ml;
    const cosHalf = Math.max(0.45, mx * n1x + my * n1y);
    const d = dist / cosHalf;
    out.push([c[0] + mx * d, c[1] + my * d]);
  }
  return out;
}

function segsIntersect(a, b, c, d) {
  const o = (p, q, r) => (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]);
  const d1 = o(a, b, c), d2 = o(a, b, d), d3 = o(c, d, a), d4 = o(c, d, b);
  return ((d1 > 1e-9 && d2 < -1e-9) || (d1 < -1e-9 && d2 > 1e-9)) && ((d3 > 1e-9 && d4 < -1e-9) || (d3 < -1e-9 && d4 > 1e-9));
}
export function ringIsSimple(ringRaw) {
  const ring = cleanRing(ringRaw);
  const n = ring.length;
  if (n < 3) return false;
  for (let i = 0; i < n; i++) {
    const a = ring[i], b = ring[(i + 1) % n];
    if (Math.hypot(b[0] - a[0], b[1] - a[1]) < 1e-3) return false;
    for (let j = i + 1; j < n; j++) {
      if (j === i || (j + 1) % n === i || (i + 1) % n === j) continue;
      const c = ring[j], d = ring[(j + 1) % n];
      if (segsIntersect(a, b, c, d)) return false;
    }
  }
  return true;
}
/** Пересекаются ли рёбра двух колец. */
export function ringsCross(aRaw, bRaw) {
  const a = cleanRing(aRaw), b = cleanRing(bRaw);
  for (let i = 0; i < a.length; i++) {
    for (let j = 0; j < b.length; j++) {
      if (segsIntersect(a[i], a[(i + 1) % a.length], b[j], b[(j + 1) % b.length])) return true;
    }
  }
  return false;
}
/** Кольцо inner целиком внутри outer (вершины, середины и четверти рёбер), без пересечений границ. */
export function ringInsideRing(outerRaw, innerRaw, margin = 0) {
  const outer = cleanRing(outerRaw), inner = cleanRing(innerRaw);
  if (inner.length < 3 || outer.length < 3) return false;
  if (ringsCross(outer, inner)) return false;
  for (let i = 0; i < inner.length; i++) {
    const a = inner[i], b = inner[(i + 1) % inner.length];
    for (const t of [0, 0.25, 0.5, 0.75]) {
      const x = a[0] + (b[0] - a[0]) * t, z = a[1] + (b[1] - a[1]) * t;
      if (!pointInRing(x, z, outer)) return false;
      if (margin > 0 && pointToRingDist(x, z, outer) < margin) return false;
    }
  }
  return true;
}

/** Внутренний отступ кольца (dist > 0 — внутрь). Возвращает null, если геометрия ломается. */
export function insetRing(ringRaw, dist) {
  const ring = normRing(ringRaw);
  if (ring.length < 3) return null;
  const inset = normRing(offsetRing(ring, -dist));
  if (inset.length !== ring.length) return null;
  if (!ringIsSimple(inset)) return null;
  const a0 = ringArea(ring), a1 = ringArea(inset);
  if (!(a1 > 0) || a1 < a0 * 0.25) return null;
  for (let i = 0; i < inset.length; i++) {
    const c = inset[i];
    if (!pointInRing(c[0], c[1], ring)) return null;
    if (pointToRingDist(c[0], c[1], ring) < dist * 0.5) return null;
    const q = inset[(i + 1) % inset.length];
    for (const t of [0.5]) {
      const x = c[0] + (q[0] - c[0]) * t, z = c[1] + (q[1] - c[1]) * t;
      if (!pointInRing(x, z, ring)) return null;
      if (pointToRingDist(x, z, ring) < dist * 0.5) return null;
    }
  }
  return inset;
}

export const ROOF = { dMin: 0.4, dMax: 1.6, dTry: [1.6, 1.3, 1.0, 0.7, 0.4], seamIn: 0.35, seamW: 0.22 };

/**
 * План кровли одной части здания: внутриконтурный скос с парапетом (отступ 0.4…1.6 м)
 * либо, если отступ невозможен, закрытая плоская кровля по исходному контуру с узким тёмным фальцем.
 */
export function planPartRoof(part, opts = {}) {
  const dTry = opts.dTry || ROOF.dTry;
  const seamIn = opts.seamIn != null ? opts.seamIn : ROOF.seamIn;
  const seamW = opts.seamW != null ? opts.seamW : ROOF.seamW;
  const outer = normRing(part.outer);
  const holes = (part.holes || []).map((h) => normRing(h)).filter((h) => h.length >= 3);
  const base = { mode: 'flat', d: 0, outer, holes, capOuter: null, capHoles: [], seam: null };
  const cur = 0.22; // толщина парапетного пояса по верху
  for (const d of dTry) {
    const capOuter = insetRing(outer, d + cur);
    if (!capOuter) continue;
    const capHoles = [];
    let ok = true;
    for (const h of holes) {
      const eh = offsetRing(h, d + cur);
      if (!ringIsSimple(eh)) { ok = false; break; }
      if (!ringInsideRing(capOuter, eh, 0.02)) { ok = false; break; }
      for (const prev of capHoles) if (ringsCross(prev, eh)) { ok = false; break; }
      if (!ok) break;
      capHoles.push(eh);
    }
    if (!ok) continue;
    return { mode: 'skos', d, outer, holes, capOuter, capHoles, seam: null };
  }
  // закрытая плоская кровля по исходному контуру + узкий тёмный фальц
  const s1 = insetRing(outer, seamIn);
  const s2 = insetRing(outer, seamIn + seamW);
  if (s1 && s2) {
    let ok = true;
    for (const h of holes) {
      if (!ringInsideRing(s2, offsetRing(h, seamIn + seamW + 0.05), 0)) { ok = false; break; }
    }
    if (ok) base.seam = { outer: s1, inner: s2 };
  }
  return base;
}

/** План кровли всех частей: per-part решения + максимальная высота подъёма. */
export function planRoof(parts, opts = {}) {
  const plans = parts.map((p) => planPartRoof(p, opts));
  const rise = opts.rise != null ? opts.rise : 0.85;
  let hasSkos = false, hasFlat = false;
  for (const p of plans) { if (p.mode === 'skos') hasSkos = true; else hasFlat = true; }
  return { plans, rise, hasSkos, hasFlat };
}

/** Скошенный пояс (skirt) между нижним кольцом на yLow и верхним на yHigh. UV в метрах / ROOF_TILE(10). */
export function skirtData(ringLowRaw, ringHighRaw, yLow, yHigh) {
  const low = normRing(ringLowRaw), high = normRing(ringHighRaw);
  const n = Math.min(low.length, high.length);
  if (n < 3) return null;
  const pos = [], nor = [], uv = [];
  const tile = 10;
  let s = 0;
  const segLen = (r, i) => { const a = r[i], b = r[(i + 1) % r.length]; return Math.hypot(b[0] - a[0], b[1] - a[1]); };
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    const l0 = low[i], l1 = low[j], h0 = high[i], h1 = high[j];
    const slope = Math.hypot(Math.hypot(h0[0] - l0[0], h0[1] - l0[1]), yHigh - yLow);
    const len = segLen(low, i);
    const u0 = s / tile, u1 = (s + len) / tile;
    // нормаль грани (ориентируем вверх)
    const ax = l1[0] - l0[0], ay = l1[1] - l0[1];
    const bx = h0[0] - l0[0], by = yHigh - yLow, bz = h0[1] - l0[1];
    // вектор ребра в 3D: e1=(ax,0,ay), e2=(bx,by,bz); n = e1 × e2
    let nx = 0 * bz - ay * by, ny = ay * bx - ax * bz, nz = ax * by - 0 * bx;
    let nl = Math.hypot(nx, ny, nz) || 1;
    nx /= nl; ny /= nl; nz /= nl;
    if (ny < 0) { nx = -nx; ny = -ny; nz = -nz; }
    const P = (x, y, z) => [x, y, z];
    const pushV = (p, u, v) => { pos.push(p[0], p[1], p[2]); nor.push(nx, ny, nz); uv.push(u, v); };
    // два треугольника: (l0, l1, h1), (l0, h1, h0)
    pushV(P(l0[0], yLow, l0[1]), u0, 0); pushV(P(l1[0], yLow, l1[1]), u1, 0); pushV(P(h1[0], yHigh, h1[1]), u1, slope / tile);
    pushV(P(l0[0], yLow, l0[1]), u0, 0); pushV(P(h1[0], yHigh, h1[1]), u1, slope / tile); pushV(P(h0[0], yHigh, h0[1]), u0, slope / tile);
    s += len;
  }
  return { pos, nor, uv };
}

/* ================================================================== */
/* Двор: запрет деревьев на дорожках, фонтане, памятнике, домиках      */
/* ================================================================== */

export function isGatehouseContextPolygon(poly) {
  if (!poly || poly.length < 3) return false;
  const c = polyCentroid(normRing(poly));
  for (const id of ['gate:1', 'gate:2']) {
    const g = GATES[id];
    if (Math.hypot(c[0] - g.x, c[1] - g.z) < 4.5) {
      const bb = polyBBox(poly);
      if (bb.x1 - bb.x0 < 22 && bb.y1 - bb.y0 < 22) return true;
    }
  }
  return false;
}

export function yardBlocksTree(x, z, pad = 0) {
  // домики проходных
  for (const id of ['gate:1', 'gate:2']) {
    const poly = GATEHOUSE_OSM[id].outer;
    if (pointInRing(x, z, poly) || pointToRingDist(x, z, poly) < 3.2 + pad) return true;
  }
  // дорожки двора
  for (const path of YARD_PATHS) {
    for (let i = 0; i < path.length - 1; i++) {
      if (distPointSeg(x, z, path[i], path[i + 1]) < 3.4 + pad) return true;
    }
  }
  // кольцо памятника
  for (let i = 0; i < MONUMENT_RING.length - 1; i++) {
    if (distPointSeg(x, z, MONUMENT_RING[i], MONUMENT_RING[i + 1]) < 2.6 + pad) return true;
  }
  if (Math.hypot(x - FOUNTAIN.x, z - FOUNTAIN.z) < FOUNTAIN.r + 3.6 + pad) return true;
  if (Math.hypot(x - MONUMENT.x, z - MONUMENT.z) < 4.6 + pad) return true;
  if (Math.hypot(x - PORTAL.x, z - PORTAL.z) < 7.5 + pad) return true;
  return false;
}

/* ================================================================== */
/* Раскладка подписей (общая для 2D и 3D)                              */
/* ================================================================== */

export function rectsOverlap(a, b, pad = 0) {
  return !(a.x1 + pad < b.x0 || a.x0 - pad > b.x1 || a.y1 + pad < b.y0 || a.y0 - pad > b.y1);
}

/**
 * items: [{id, ax, ay, w, h, prio, must, gap, off}], bounds: {x0,y0,x1,y1} — куда должна поместиться плашка.
 * Возвращает Map(id → {x, y, w, h, ax, ay}). must-элементы ставятся всегда и не перекрывают друг друга;
 * остальные — по приоритету, при нехватке места отбрасываются (их нет в Map).
 */
export function layoutLabels(items, bounds, opts = {}) {
  const pad = opts.pad != null ? opts.pad : 3;
  const dotPad = opts.dotPad != null ? opts.dotPad : 9;
  const out = new Map();
  const placed = [];
  const dots = [];
  const sorted = items.slice().sort((a, b) => (a.prio != null ? a.prio : 0) - (b.prio != null ? b.prio : 0) || String(a.id).localeCompare(String(b.id)));
  for (const it of sorted) if (it.must) dots.push({ x0: it.ax - dotPad, y0: it.ay - dotPad, x1: it.ax + dotPad, y1: it.ay + dotPad });
  const fits = (r) => r.x0 >= bounds.x0 && r.y0 >= bounds.y0 && r.x1 <= bounds.x1 && r.y1 <= bounds.y1;
  const rectAt = (x, y, it) => ({ x0: x, y0: y, x1: x + it.w, y1: y + it.h });
  const free = (r, ignoreDots = false) => fits(r) && !placed.some((p) => rectsOverlap(r, p, pad)) && (ignoreDots || !dots.some((d) => rectsOverlap(r, d, 0)));
  const cands = (it) => {
    const { ax, ay, w, h } = it;
    const g = it.gap != null ? it.gap : 12, off = it.off != null ? it.off : 8;
    // bias = [dx, dy, dx2?, dy2?] — предпочтительное смещение плашки от якоря (например, выше на сторону Яузы)
    const base = [];
    if (it.bias) {
      const b = it.bias, bx = b[0], by = b[1], warm = b[2] != null ? 1 : 0;
      base.push([ax + bx, ay + by]);
      if (warm) base.push([ax + b[2], ay + b[3]]);
      base.push([ax + bx * 0.72, ay + by * 0.72]);
      base.push([ax + bx + 30, ay + by - 6], [ax + bx - 30, ay + by - 6]);
      if (warm) base.push([ax + b[2] + 30, ay + b[3]], [ax + b[2] - 30, ay + b[3]]);
    }
    return base.concat([
      [ax - w / 2, ay - h - g], [ax + off, ay - h - off], [ax - w - off, ay - h - off],
      [ax + g, ay - h / 2], [ax - w - g, ay - h / 2], [ax - w / 2, ay + g + 2],
      [ax + off + 6, ay + off + 4], [ax - w - off - 6, ay + off + 4],
      [ax - w / 2, ay - h - g - 24], [ax - w / 2, ay + h + 20],
      [ax + 30, ay - h - 22], [ax - w - 30, ay - h - 22],
      [ax + 54, ay - h - 38], [ax - w - 54, ay - h - 38],
      [ax - w / 2, ay - h - g - 54], [ax + 82, ay - h / 2], [ax - w - 82, ay - h / 2],
      [ax + 26, ay - h - 78], [ax - w - 26, ay - h - 78], [ax - w / 2, ay - h - 104],
    ]);
  };
  const place = (it, x, y) => {
    placed.push(rectAt(x, y, it));
    if (!it.must) dots.push({ x0: it.ax - dotPad, y0: it.ay - dotPad, x1: it.ax + dotPad, y1: it.ay + dotPad });
    out.set(it.id, { x, y, w: it.w, h: it.h, ax: it.ax, ay: it.ay });
  };
  for (const it of sorted) {
    let pos = null;
    for (const [x, y] of cands(it)) { if (free(rectAt(x, y, it))) { pos = [x, y]; break; } }
    if (!pos && it.must) {
      // «не разъезжаться»: ищем свободное место по сетке ближе всего к якорю
      let best = null, bd = Infinity;
      for (let y = bounds.y0; y <= bounds.y1 - it.h; y += 6) {
        for (let x = bounds.x0; x <= bounds.x1 - it.w; x += 6) {
          if (!free(rectAt(x, y, it), true)) continue;
          const dd = Math.hypot(x + it.w / 2 - it.ax, y + it.h / 2 - it.ay);
          if (dd < bd) { bd = dd; best = [x, y]; }
        }
      }
      if (!best) { // крайний случай: игнорируем точки-якоря, только бы не перекрыть плашки
        for (let y = bounds.y0; y <= bounds.y1 - it.h; y += 6) {
          for (let x = bounds.x0; x <= bounds.x1 - it.w; x += 6) {
            const r = rectAt(x, y, it);
            if (!fits(r) || placed.some((p) => rectsOverlap(r, p, 1))) continue;
            const dd = Math.hypot(x + it.w / 2 - it.ax, y + it.h / 2 - it.ay);
            if (dd < bd) { bd = dd; best = [x, y]; }
          }
        }
      }
      if (best) pos = best;
      else pos = [clamp(it.ax - it.w / 2, bounds.x0, Math.max(bounds.x0, bounds.x1 - it.w)), clamp(it.ay - it.h - 12, bounds.y0, Math.max(bounds.y0, bounds.y1 - it.h))];
    }
    if (!pos) continue;
    place(it, pos[0], pos[1]);
  }
  return out;
}

/** Ближайшая точка на прямоугольнике плашки к якорю — для выноски без обрыва. */
export function leaderAnchor(rect, ax, ay) {
  return [clamp(ax, rect.x, rect.x + rect.w), clamp(ay, rect.y, rect.y + rect.h)];
}
