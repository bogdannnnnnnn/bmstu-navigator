// journey-map-geometry.js — чистая геометрия для SVG-рендерера карты пути.
// Без DOM, сети и внешних зависимостей. Импортируется journey-map.js и тестами.
// Контракт: .studio/nav-ref/p2/contract.md (разделы «ГУК», «Оформление и поведение»).

const DEG = Math.PI / 180;

function num(v) {
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? n : NaN;
}

function validPt(p) {
  return Array.isArray(p) && p.length >= 2 && Number.isFinite(num(p[0])) && Number.isFinite(num(p[1]));
}

function dist(a, b) {
  return Math.hypot(a[0] - b[0], a[1] - b[1]);
}

// ── Виды шагов ──────────────────────────────────────────────────────────────
// Неграфические шаги: линия маршрута НИКОГДА не проводится (тем более сквозь стену).
export const NEVER_LINE_KINDS = new Set(['stairs', 'lift', 'exit', 'guide', 'gap', 'stop']);

export function isNonGraphicKind(kind) {
  return NEVER_LINE_KINDS.has(String(kind == null ? '' : kind));
}

export function isLineKind(kind) {
  return !isNonGraphicKind(kind);
}

// ── Склейки: поворот частей (rotate в градусах по часовой стрелке) ───────────
export function normalizeRotate(v) {
  const r = num(v);
  if (!Number.isFinite(r)) return 0;
  const q = Math.round(r / 90) * 90;
  const m = ((q % 360) + 360) % 360;
  return m === 90 || m === 180 || m === 270 ? m : 0;
}

// Геометрия части склейки: offset — угол ограничивающего прямоугольника ПОСЛЕ поворота.
// dims — размеры исходного листа webp {w,h}. Возвращает всё в координатах склейки.
export function compositePartLayout(part, dims) {
  const p = part && typeof part === 'object' ? part : {};
  const scRaw = num(p.scale);
  const scale = Number.isFinite(scRaw) && scRaw > 0 ? scRaw : 1;
  const rotate = normalizeRotate(p.rotate);
  const offset = validPt(p.offset) ? [num(p.offset[0]), num(p.offset[1])] : [0, 0];
  const w = dims && Number.isFinite(num(dims.w)) && num(dims.w) > 0 ? num(dims.w) : 0;
  const h = dims && Number.isFinite(num(dims.h)) && num(dims.h) > 0 ? num(dims.h) : 0;
  const sw = w * scale;
  const sh = h * scale;
  const rotW = rotate === 90 || rotate === 270 ? sh : sw;
  const rotH = rotate === 90 || rotate === 270 ? sw : sh;
  const cx = offset[0] + rotW / 2;
  const cy = offset[1] + rotH / 2;
  let clip = null;
  if (validPt(p.clip) && p.clip.length >= 4) {
    const cw = num(p.clip[2]);
    const ch = num(p.clip[3]);
    if (Number.isFinite(cw) && Number.isFinite(ch) && cw > 0 && ch > 0) {
      clip = { x: num(p.clip[0]), y: num(p.clip[1]), w: cw, h: ch };
    }
  }
  return {
    rotate, scale, offset, w, h, sw, sh, rotW, rotH, cx, cy,
    clip: clip || { x: offset[0], y: offset[1], w: rotW, h: rotH },
  };
}

// Точка исходного листа webp → координаты склейки (та же формула, что для journey.js).
export function compositePointFromSheet(point, part, dims) {
  const lay = compositePartLayout(part, dims);
  const x = num(point && point[0]);
  const y = num(point && point[1]);
  if (!Number.isFinite(x) || !Number.isFinite(y) || !(lay.w > 0) || !(lay.h > 0)) {
    return [NaN, NaN];
  }
  const lx = x * lay.scale;
  const ly = y * lay.scale;
  const W = lay.sw;
  const H = lay.sh;
  let rx;
  let ry;
  if (lay.rotate === 90) { rx = H - ly; ry = lx; }
  else if (lay.rotate === 180) { rx = W - lx; ry = H - ly; }
  else if (lay.rotate === 270) { rx = ly; ry = W - lx; }
  else { rx = lx; ry = ly; }
  return [lay.offset[0] + rx, lay.offset[1] + ry];
}

// ── Полилинии ───────────────────────────────────────────────────────────────
export function polylineLength(pts) {
  if (!Array.isArray(pts) || pts.length < 2) return 0;
  let total = 0;
  for (let i = 0; i < pts.length - 1; i++) {
    if (validPt(pts[i]) && validPt(pts[i + 1])) total += dist(pts[i], pts[i + 1]);
  }
  return total;
}

function buildSegments(pts, scale) {
  const k = Number.isFinite(scale) && scale > 0 ? scale : 1;
  const segs = [];
  let total = 0;
  const cum = [0];
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i];
    const b = pts[i + 1];
    const dx = (b[0] - a[0]) * k;
    const dy = (b[1] - a[1]) * k;
    const len = Math.hypot(dx, dy);
    if (len < 1e-9) {
      cum.push(total);
      continue;
    }
    segs.push({ i, x0: a[0] * k, y0: a[1] * k, dx, dy, len, ux: dx / len, uy: dy / len, s0: total, s1: total + len });
    total += len;
    cum.push(total);
  }
  return { segs, total, cum, k };
}

// Точка и направление на расстоянии s (в единицах scale) от начала полилинии.
function pointAtScreen(segs, s) {
  if (!segs.length) return null;
  const first = segs[0];
  const last = segs[segs.length - 1];
  if (s <= first.s0) return { x: first.x0, y: first.y0, ang: Math.atan2(first.dy, first.dx) };
  for (const sg of segs) {
    if (s <= sg.s1 + 1e-9) {
      const t = Math.max(0, Math.min(1, (s - sg.s0) / sg.len));
      return { x: sg.x0 + sg.dx * t, y: sg.y0 + sg.dy * t, ang: Math.atan2(sg.dy, sg.dx) };
    }
  }
  return { x: last.x0 + last.dx, y: last.y0 + last.dy, ang: Math.atan2(last.dy, last.dx) };
}

// Вырезает из полилинии участок [from, to] по длине (в единицах scale).
function sliceRange(segs, from, to) {
  const a = Math.max(0, from);
  const b = to;
  if (!(b - a > 1e-6) || !segs.length) return null;
  const out = [];
  const push = (x, y) => {
    const last = out[out.length - 1];
    if (last && Math.hypot(last[0] - x, last[1] - y) < 1e-9) return;
    out.push([x, y]);
  };
  for (const sg of segs) {
    if (sg.s1 <= a + 1e-9) continue;
    if (sg.s0 >= b - 1e-9) break;
    const lo = Math.max(a, sg.s0);
    const hi = Math.min(b, sg.s1);
    if (hi - lo < 1e-9) continue;
    const t0 = (lo - sg.s0) / sg.len;
    const t1 = (hi - sg.s0) / sg.len;
    push(sg.x0 + sg.dx * t0, sg.y0 + sg.dy * t0);
    push(sg.x0 + sg.dx * t1, sg.y0 + sg.dy * t1);
  }
  return out.length >= 2 ? out : null;
}

function nearestVertexIndex(pts, target) {
  let best = -1;
  let bestD = Infinity;
  for (let i = 0; i < pts.length; i++) {
    const d = dist(pts[i], target);
    if (d < bestD) { bestD = d; best = i; }
  }
  return { index: best, d: bestD };
}

// Разбивает шаг на сплошные и пунктирные (подземный переход) куски и обрезает концы
// под пинами (start/end) в экранных пикселях. Всё считается заново при смене k.
// opts: { k, tunnel:[[x,y]...], trimStartPx, trimEndPx, tunnelTol }
export function analyzeStepPath(pts, opts = {}) {
  const k = Number.isFinite(num(opts.k)) && num(opts.k) > 0 ? num(opts.k) : 1;
  const trimStartPx = Math.max(0, num(opts.trimStartPx) || 0);
  const trimEndPx = Math.max(0, num(opts.trimEndPx) || 0);
  const tunnel = Array.isArray(opts.tunnel) && opts.tunnel.length >= 2 ? opts.tunnel : null;
  const res = { solid: [], dashed: [], totalPx: 0, visiblePx: 0, tunnelFromPx: null, tunnelToPx: null };
  if (!Array.isArray(pts) || pts.length < 2) return res;
  const { segs, total, cum } = buildSegments(pts, 1);
  if (!segs.length || !(total > 0)) return res;

  let tFrom = null;
  let tTo = null;
  if (tunnel) {
    const tol = Number.isFinite(num(opts.tunnelTol)) ? num(opts.tunnelTol) : 1.2;
    const a = nearestVertexIndex(pts, tunnel[0]);
    const b = nearestVertexIndex(pts, tunnel[tunnel.length - 1]);
    if (a.index >= 0 && b.index >= 0 && a.index !== b.index && a.d <= tol && b.d <= tol) {
      const ca = cum[a.index];
      const cb = cum[b.index];
      tFrom = Math.min(ca, cb);
      tTo = Math.max(ca, cb);
    }
  }

  const w0 = trimStartPx / k;
  const w1 = total - trimEndPx / k;
  res.totalPx = total * k;
  if (!(w1 - w0 > 1e-6)) {
    res.visiblePx = 0;
    return res;
  }
  res.visiblePx = (w1 - w0) * k;

  if (tFrom !== null && tTo !== null) {
    const d0 = Math.max(w0, tFrom);
    const d1 = Math.min(w1, tTo);
    if (d1 - d0 > 1e-6) {
      const piece = sliceRange(segs, d0, d1);
      if (piece) {
        res.dashed.push(piece);
        res.tunnelFromPx = (d0 - w0) * k;
        res.tunnelToPx = (d1 - w0) * k;
      }
    }
    const before = sliceRange(segs, w0, Math.min(w1, tFrom));
    if (before) res.solid.push(before);
    const after = sliceRange(segs, Math.max(w0, tTo), w1);
    if (after) res.solid.push(after);
  } else {
    const only = sliceRange(segs, w0, w1);
    if (only) res.solid.push(only);
  }
  return res;
}

// ── Шевроны направления ─────────────────────────────────────────────────────
// Расставляет стрелки в экранных пикселях: шаг 52–68 px (номинал 60), после каждого
// заметного поворота — своя стрелка, короткий отрезок (>=22 px) получает одну в центре.
// Направление всегда по порядку точек (start→end), в т.ч. на обратном маршруте.
// opts: { k, spacingMax=68, spacingMin=52, shortMin=22, turnDeg=18, markers:[{x,y,r}] }
// markers.x/y — мировые координаты, r — радиус исключения в экранных px (пины).
export function planChevrons(pts, opts = {}) {
  const k = Number.isFinite(num(opts.k)) && num(opts.k) > 0 ? num(opts.k) : 1;
  const spacingMin = Number.isFinite(num(opts.spacingMin)) ? num(opts.spacingMin) : 52;
  const spacingMax = Number.isFinite(num(opts.spacingMax)) ? num(opts.spacingMax) : 68;
  const shortMin = Number.isFinite(num(opts.shortMin)) ? num(opts.shortMin) : 22;
  const turnDeg = Number.isFinite(num(opts.turnDeg)) ? num(opts.turnDeg) : 18;
  const markers = Array.isArray(opts.markers) ? opts.markers : [];
  if (!Array.isArray(pts) || pts.length < 2) return [];

  const { segs, total } = buildSegments(pts, k);
  if (!segs.length || !(total > 1e-6)) return [];

  // Границы секций: начало, концы заметных поворотов, конец.
  const bounds = [0];
  for (let i = 1; i < segs.length; i++) {
    const a = segs[i - 1];
    const b = segs[i];
    const dot = Math.max(-1, Math.min(1, a.ux * b.ux + a.uy * b.uy));
    const ang = Math.acos(dot) / DEG;
    if (ang >= turnDeg) bounds.push(a.s1);
  }
  bounds.push(total);

  const out = [];
  const pinHit = (sx, sy) => {
    for (const m of markers) {
      if (!m || !Number.isFinite(m.x) || !Number.isFinite(m.y)) continue;
      const dx = sx - m.x * k;
      const dy = sy - m.y * k;
      if (Math.hypot(dx, dy) < (Number.isFinite(m.r) ? m.r : 0)) return true;
    }
    return false;
  };

  for (let bi = 0; bi < bounds.length - 1; bi++) {
    const s0 = bounds[bi];
    const s1 = bounds[bi + 1];
    const L = s1 - s0;
    if (!(L >= shortMin - 1e-9)) continue;
    let positions = [];
    if (L < spacingMin) {
      positions = [s0 + L / 2];
    } else {
      let n = Math.max(1, Math.ceil(L / spacingMax));
      let sp = L / n;
      if (sp < spacingMin && n > 1) {
        n -= 1;
        sp = L / n;
      }
      if (sp > spacingMax) sp = spacingMax;
      const used = sp * n;
      const off = (L - used) / 2;
      for (let i = 0; i < n; i++) positions.push(s0 + off + sp * (i + 0.5));
    }
    for (const s of positions) {
      const p = pointAtScreen(segs, s);
      if (!p) continue;
      if (pinHit(p.x, p.y)) continue;
      // округление координат до 1e-4 мировой единицы достаточно для DOM
      out.push({ x: p.x / k, y: p.y / k, ang: p.ang, sPx: s });
    }
  }
  return out;
}

// ── Улица: пешеходный переход под Госпитальным (way w316603147) ─────────────
export const STREET_TUNNEL_WAY_ID = 316603147;

function wayTokens(obj) {
  const out = [];
  if (!obj || typeof obj !== 'object') return out;
  const keys = ['way', 'wayId', 'way_id', 'osmWay', 'osm_way', 'osmId', 'osm_id', 'w', 'ref', 'id'];
  for (const key of keys) {
    const v = obj[key];
    if (v != null) out.push(String(v));
  }
  if (obj.tags && typeof obj.tags === 'object') {
    for (const key of ['way', 'wayId', 'osm', 'ref']) {
      if (obj.tags[key] != null) out.push(String(obj.tags[key]));
    }
  }
  if (Array.isArray(obj.ways)) for (const v of obj.ways) out.push(String(v));
  return out;
}

function taggedWithWay(obj, wayId) {
  const id = String(wayId);
  const re = new RegExp(`(^|[^0-9])${id}([^0-9]|$)`);
  return wayTokens(obj).some((t) => re.test(t));
}

function expandEdge(edge, fromId, pts, toId) {
  // pts — точки via в порядке a→b
  if (edge.a === fromId) {
    return { next: edge.b, pts: [...pts, edge.b] };
  }
  return { next: edge.a, pts: [...pts.slice().reverse(), edge.a] };
}

function bfsPath(byId, edges, fromId, toId, filter) {
  if (!byId.has(fromId) || !byId.has(toId)) return null;
  const adj = new Map();
  for (const e of edges) {
    if (filter && !filter(e)) continue;
    if (!e || !byId.has(e.a) || !byId.has(e.b)) continue;
    if (!adj.has(e.a)) adj.set(e.a, []);
    if (!adj.has(e.b)) adj.set(e.b, []);
    adj.get(e.a).push(e);
    adj.get(e.b).push(e);
  }
  const prev = new Map();
  prev.set(fromId, null);
  const queue = [fromId];
  let head = 0;
  let found = false;
  while (head < queue.length) {
    const cur = queue[head++];
    if (cur === toId) { found = true; break; }
    for (const e of adj.get(cur) || []) {
      const next = e.a === cur ? e.b : e.a;
      if (prev.has(next)) continue;
      prev.set(next, { cur, edge: e });
      queue.push(next);
    }
  }
  if (!found) return null;
  const hops = [];
  let cur = toId;
  while (prev.get(cur)) {
    const { cur: from, edge } = prev.get(cur);
    hops.push({ edge, from, to: cur });
    cur = from;
  }
  hops.reverse();
  const pts = [];
  const push = (p) => {
    if (!validPt(p)) return;
    const q = [num(p[0]), num(p[1])];
    const last = pts[pts.length - 1];
    if (last && Math.hypot(last[0] - q[0], last[1] - q[1]) < 1e-9) return;
    pts.push(q);
  };
  push(byId.get(fromId).point);
  for (const hop of hops) {
    const via = Array.isArray(hop.edge.via) ? hop.edge.via : [];
    const seq = hop.edge.a === hop.from ? via : via.slice().reverse();
    for (const p of seq) push(p);
    push(byId.get(hop.to).point);
  }
  return pts.length >= 2 ? pts : null;
}

// Возвращает реальную полилинию перехода под Госпитальным из street.json:
// 1) рёбра с меткой way id; 2) кратчайший путь между e:0:tunnel_w и e:0:tunnel_e.
export function findTunnelPath(streetDoc, opts = {}) {
  if (!streetDoc || !Array.isArray(streetDoc.nodes) || !Array.isArray(streetDoc.edges)) return null;
  const wayId = opts.wayId != null ? opts.wayId : STREET_TUNNEL_WAY_ID;
  const byId = new Map();
  for (const n of streetDoc.nodes) {
    if (!n || typeof n.id !== 'string' || !validPt(n.point)) continue;
    byId.set(n.id, { point: [num(n.point[0]), num(n.point[1])], raw: n });
  }
  const edges = streetDoc.edges.filter((e) => e && typeof e === 'object');
  const fromId = opts.from || 'e:0:tunnel_w';
  const toId = opts.to || 'e:0:tunnel_e';

  const taggedEdges = edges.filter((e) => taggedWithWay(e, wayId)
    || taggedWithWay(byId.get(e.a) && byId.get(e.a).raw, wayId)
    || taggedWithWay(byId.get(e.b) && byId.get(e.b).raw, wayId));
  if (taggedEdges.length) {
    // путь по рёбрам с меткой way id (между крайними узлами цепочки)
    const adj = new Map();
    for (const e of taggedEdges) {
      if (!byId.has(e.a) || !byId.has(e.b)) continue;
      if (!adj.has(e.a)) adj.set(e.a, []);
      if (!adj.has(e.b)) adj.set(e.b, []);
      adj.get(e.a).push(e);
      adj.get(e.b).push(e);
    }
    const deg = (id) => (adj.get(id) || []).length;
    const ends = [...adj.keys()].filter((id) => deg(id) === 1);
    let start = null;
    let end = null;
    if (ends.includes(fromId) && ends.includes(toId)) { start = fromId; end = toId; }
    else if (ends.length >= 2) {
      // самая длинная цепочка: перебор пар концов
      let best = null;
      for (const a of ends) {
        for (const b of ends) {
          if (a === b) continue;
          const p = bfsPath(byId, taggedEdges, a, b, null);
          if (p && (!best || polylineLength(p) > polylineLength(best))) best = p;
        }
      }
      if (best) return best;
    } else if (adj.size === 2) {
      start = [...adj.keys()][0];
      end = [...adj.keys()][1];
    }
    if (start && end) {
      const p = bfsPath(byId, taggedEdges, start, end, null);
      if (p) return p;
    }
  }
  const viaIds = bfsPath(byId, edges, fromId, toId, null);
  if (viaIds) return viaIds;
  return null;
}

// ── Двор ГУК: северная схема → улица (метры) ─────────────────────────────────
// По контракту: (u,v) = 4·(143 + .353·x − .936·y, 155 + .936·x + .353·y).
export const NORTH_DENOM = 0.353 * 0.353 + 0.936 * 0.936;

export function northUvToStreet(u, v) {
  const dx = num(u) / 4 - 143;
  const dy = num(v) / 4 - 155;
  return [
    (0.353 * dx + 0.936 * dy) / NORTH_DENOM,
    (-0.936 * dx + 0.353 * dy) / NORTH_DENOM,
  ];
}

export function streetToNorthUv(x, y) {
  return [
    4 * (143 + 0.353 * num(x) - 0.936 * num(y)),
    4 * (155 + 0.936 * num(x) + 0.353 * num(y)),
  ];
}

// Узловые точки контракта в пикселях северной схемы (u,v).
export const YARD_UV = {
  gate1: [821, 248],
  gate2: [266, 248],
  gate1In: [821, 289],
  gate2In: [266, 289],
  monument: [530, 356],
  fountain: [531, 297],
  doorRight: [428, 450],
  viaRight: [440, 397],
  viaRight2: [440, 450],
  doorLeft: [664, 450],
  viaLeft: [652, 397],
  viaLeft2: [652, 450],
  tunnel: [[544, 420], [544, 570], [610, 570]],
};

// Схематичные дорожки двора (северная схема, u,v). Памятник обходится по кольцу,
// к монументу идут по дорожке НИЖЕ фонтана (v > 297).
export const YARD_PATHS_UV = {
  gate1: [[821, 248], [821, 289], [780, 312], [725, 330], [670, 342], [610, 350], [565, 354], [530, 356]],
  gate2: [[266, 248], [266, 289], [310, 320], [355, 334], [405, 344], [460, 352], [500, 355], [530, 356]],
  doorRight: [[530, 356], [505, 372], [480, 384], [460, 390], [440, 397], [440, 450], [428, 450]],
  doorLeft: [[530, 356], [558, 374], [590, 386], [620, 392], [652, 397], [652, 450], [664, 450]],
  tunnel: [[544, 420], [544, 570], [610, 570]],
};

export const PORTAL_POINT = [51.82, 27.34];

export const GUK_GATES = [
  { id: 'gate:1', key: 'gate1', label: 'КПП №1', point: northUvToStreet(YARD_UV.gate1[0], YARD_UV.gate1[1]) },
  { id: 'gate:2', key: 'gate2', label: 'КПП №2', point: northUvToStreet(YARD_UV.gate2[0], YARD_UV.gate2[1]) },
  { id: 'gate:portal', key: 'portal', label: 'Портал', point: PORTAL_POINT.slice() },
];

export const GUK_LANDMARKS = {
  monument: { id: 'yard:monument', label: 'Памятник', point: northUvToStreet(YARD_UV.monument[0], YARD_UV.monument[1]) },
  fountain: { id: 'yard:fountain', label: 'Фонтан', point: northUvToStreet(YARD_UV.fountain[0], YARD_UV.fountain[1]) },
};

export const GUK_GROUP_ATLAS_IDS = new Set([15, 17, 19, 21, 22]);

function ringUv(u, v, radiusU, radiusV, steps = 14) {
  const out = [];
  const n = Math.max(6, steps);
  for (let i = 0; i <= n; i++) {
    const a = (i % n) * (2 * Math.PI / n);
    out.push([u + Math.cos(a) * radiusU, v + Math.sin(a) * radiusV]);
  }
  return out;
}

export function uvPathToStreet(uvPath) {
  if (!Array.isArray(uvPath)) return [];
  return uvPath.filter((p) => Array.isArray(p) && p.length >= 2)
    .map((p) => northUvToStreet(p[0], p[1]));
}

function polyOfEdge(edge, byId) {
  if (!edge) return null;
  const a = byId.get(edge.a);
  const b = byId.get(edge.b);
  if (!a || !b) return null;
  const pts = [a.slice()];
  if (Array.isArray(edge.via)) {
    for (const p of edge.via) {
      if (validPt(p)) pts.push([num(p[0]), num(p[1])]);
    }
  }
  pts.push(b.slice());
  return pts;
}

// Собирает модель двора: КПП, ориентиры и дорожки. Если передан слой access
// (network/access.json), его точки КПП/ориентиров и рёбра zone:"yard" уточняют схему.
export function resolveYardModel(accessDoc) {
  const gates = GUK_GATES.map((g) => ({ ...g, point: g.point.slice() }));
  const landmarks = {
    monument: { ...GUK_LANDMARKS.monument, point: GUK_LANDMARKS.monument.point.slice() },
    fountain: { ...GUK_LANDMARKS.fountain, point: GUK_LANDMARKS.fountain.point.slice() },
  };
  const schematic = {
    gate1: uvPathToStreet(YARD_PATHS_UV.gate1),
    gate2: uvPathToStreet(YARD_PATHS_UV.gate2),
    doorRight: uvPathToStreet(YARD_PATHS_UV.doorRight),
    doorLeft: uvPathToStreet(YARD_PATHS_UV.doorLeft),
    monumentRing: uvPathToStreet(ringUv(YARD_UV.monument[0], YARD_UV.monument[1], 15, 15)),
    tunnel: uvPathToStreet(YARD_PATHS_UV.tunnel),
  };
  let accessPaths = [];

  if (accessDoc && Array.isArray(accessDoc.nodes)) {
    const nodeById = new Map();
    for (const n of accessDoc.nodes) {
      if (!n || typeof n.id !== 'string' || !validPt(n.point)) continue;
      const pt = [num(n.point[0]), num(n.point[1])];
      nodeById.set(n.id, pt);
      const g = gates.find((x) => x.id === n.id);
      if (g) {
        g.point = pt;
        continue;
      }
      const text = `${n.id || ''} ${n.label || ''}`.toLowerCase();
      if (/памятник|монумент/.test(text) && !landmarks.monument._fromData) {
        landmarks.monument.point = pt;
        landmarks.monument._fromData = true;
      } else if (/фонтан/.test(text) && !landmarks.fountain._fromData) {
        landmarks.fountain.point = pt;
        landmarks.fountain._fromData = true;
      }
    }
    if (Array.isArray(accessDoc.edges)) {
      for (const e of accessDoc.edges) {
        if (!e || e.zone !== 'yard') continue;
        const poly = polyOfEdge(e, nodeById);
        if (poly && poly.length >= 2) accessPaths.push(poly);
      }
    }
  }

  return {
    gates,
    landmarks,
    paths: schematic,
    accessPaths,
    source: accessPaths.length ? 'access+contract' : 'contract',
  };
}
