// 2D-ортогональная карта кампуса (SVG) — режим 2D и рабочий fallback без WebGL.
// Данные: site-layout.json v2 (корпуса, метры) + osm-context.json (Яуза, улицы, парки, кварталы)
// либо запасная схема campus.json (v1). © OpenStreetMap contributors, ODbL 1.0.

import {
  GATES, GATE_LABELS, FOUNTAIN, MONUMENT, MONUMENT_RING, YARD_PATHS, GATEHOUSE_OSM, PORTAL, ULK_BRIDGE,
  layoutLabels as layoutLabelItems, leaderAnchor, isGatehouseContextPolygon, yardBlocksTree, pointInRing,
} from './campus-geometry.js';
import {
  ENTRANCE_COLORS, ENTRANCE_LABEL, isUlkAtlasId, readEntrances, makeEntranceLayoutItem, entranceLeaderGeometry,
} from './entrance-labels.js';

const NS = 'http://www.w3.org/2000/svg';
function el(tag, attrs = {}, parent) {
  const n = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) if (v != null) n.setAttribute(k, v);
  if (parent) parent.appendChild(n);
  return n;
}
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const GATE_PRIO = { 'gate:1': -100, 'gate:2': -99, 'gate:portal': -98 };
const GATE_ZOOM = 1.32;
const GUK_PART_LABELS = [
  { atlasId: 15, text: 'Слободской дворец', prio: -50 },
  { atlasId: 19, text: 'Высотка', prio: -49 },
  { atlasId: 21, text: 'Северное крыло', prio: -48 },
  { atlasId: 22, text: 'Южное крыло', prio: -47 },
  { atlasId: 17, text: 'Дом физики · Клубный корпус', prio: -46 },
  { atlasId: 3, text: 'Э-1, стр. 19', prio: -45 },
  { atlasId: 4, text: 'Э-1, стр. 20', prio: -44 },
];

/** Подключает стили SVG-табличек КПП (campus-nav.css), не трогая app.css. */
function ensureCampusNavCss() {
  if (typeof document === 'undefined' || !document.head) return;
  if (document.querySelector('link[data-campus-nav-css]')) return;
  const link = document.createElement('link');
  link.rel = 'stylesheet';
  link.href = new URL('../css/campus-nav.css', import.meta.url).href;
  link.dataset.campusNavCss = '1';
  document.head.appendChild(link);
}
const LABELS_BY_ATLAS = {
  20: { text: 'УЛК', p: 1 }, 38: { text: 'Химлаборатория', p: 1 }, 47: { text: 'Квантум Парк', p: 1 },
  45: { text: 'Конгресс-холл', p: 1 }, 12: { text: 'Энергомашиностроение', p: 1 }, 11: { text: 'Медицинский центр', p: 1 },
  39: { text: 'ПИШ', p: 1 }, 37: { text: 'Фанагорийские казармы', p: 2 }, 7: { text: 'Спецмашиностроение', p: 2 },
  18: { text: 'Стилобат', p: 2 }, 28: { text: 'Биомед', p: 2 }, 29: { text: 'НТС', p: 2 },
};
// Дом физики · Клубный корпус (стр. 2): участок общей кровли на существующей поверхности, без второго контура.
const CLUB_ROOF_QUAD = [[4.5, -117], [52.7, -100.45], [45.3, -78.5], [-3.1, -96.7]];
const CLUB_ANCHOR = [24, -95]; // приближение (не вход и не парковка)
const COL = {
  bg: '#E3EAF3', park: '#B4DBA8', wood: '#9FD0A4', pitch: '#C3E2AE',
  water: '#84D3D6', waterHi: '#B4E7E2', embank: '#63AFC0',
  roadCase: '#C9D6E6', roadMajor: '#FFFFFF', roadMinor: '#F1F5FA',
  ctx: '#D9D5CC', bld: '#F8F4EC', bldStroke: '#B9C6D8', sel: '#255FF5', selFill: '#DCE7FF',
};

function pathOf(pts, close = true) {
  return pts.map((p, i) => `${i ? 'L' : 'M'}${p[0].toFixed(1)} ${p[1].toFixed(1)}`).join(' ') + (close ? ' Z' : '');
}
function polyBBox(poly) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const p of poly) { if (p[0] < x0) x0 = p[0]; if (p[0] > x1) x1 = p[0]; if (p[1] < y0) y0 = p[1]; if (p[1] > y1) y1 = p[1]; }
  return { x0, y0, x1, y1 };
}
function pointInPoly(x, y, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i][0], yi = poly[i][1], xj = poly[j][0], yj = poly[j][1];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
function polyArea(poly) {
  let a = 0;
  for (let i = 0; i < poly.length; i++) { const p = poly[i], q = poly[(i + 1) % poly.length]; a += p[0] * q[1] - q[0] * p[1]; }
  return a / 2;
}
function polyCentroid(poly) {
  let a = 0, cx = 0, cy = 0;
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i], q = poly[(i + 1) % poly.length];
    const f = p[0] * q[1] - q[0] * p[1];
    a += f; cx += (p[0] + q[0]) * f; cy += (p[1] + q[1]) * f;
  }
  if (Math.abs(a) < 1e-6) { const b = poly.reduce((acc, p) => [acc[0] + p[0], acc[1] + p[1]], [0, 0]); return [b[0] / poly.length, b[1] / poly.length]; }
  return [cx / (3 * a), cy / (3 * a)];
}
/** Внутренняя точка реального контура (наибольшая часть): центроид, а если он вне контура — самая «глубокая» точка сетки. */
function interiorPoint(polys) {
  let best = null, bestA = 0;
  for (const poly of polys || []) {
    if (!poly || poly.length < 3) continue;
    const a = Math.abs(polyArea(poly));
    if (a > bestA) { bestA = a; best = poly; }
  }
  if (!best) return [0, 0];
  const c = polyCentroid(best);
  if (pointInPoly(c[0], c[1], best)) return [c[0], c[1]];
  const bb = polyBBox(best);
  let fx = c[0], fy = c[1], fd = -Infinity;
  const N = 22;
  for (let i = 1; i < N; i++) {
    for (let j = 1; j < N; j++) {
      const x = bb.x0 + ((bb.x1 - bb.x0) * i) / N, y = bb.y0 + ((bb.y1 - bb.y0) * j) / N;
      if (!pointInPoly(x, y, best)) continue;
      let d = Infinity;
      for (let k = 0; k < best.length; k++) {
        const p = best[k], q = best[(k + 1) % best.length];
        const dx = q[0] - p[0], dy = q[1] - p[1], l2 = dx * dx + dy * dy || 1;
        let t = ((x - p[0]) * dx + (y - p[1]) * dy) / l2;
        t = Math.max(0, Math.min(1, t));
        d = Math.min(d, Math.hypot(x - (p[0] + dx * t), y - (p[1] + dy * t)));
      }
      const score = d - 0.015 * Math.hypot(x - c[0], y - c[1]);
      if (score > fd) { fd = score; fx = x; fy = y; }
    }
  }
  return [fx, fy];
}
/** Два внутренних якоря у противоположных концов длинной оси контура (для подписей «Э-1, стр. 19/20»). */
function e1AnchorPair(parts) {
  if (!parts || !parts.length || !parts[0] || parts[0].length < 3) return null;
  const poly = parts[0];
  const c = polyCentroid(poly);
  let sxx = 0, syy = 0, sxy = 0;
  for (const p of poly) { const dx = p[0] - c[0], dy = p[1] - c[1]; sxx += dx * dx; syy += dy * dy; sxy += dx * dy; }
  const th = 0.5 * Math.atan2(2 * sxy, sxx - syy);
  const dir = [Math.cos(th), Math.sin(th)];
  let maxP = 0, maxN = 0;
  for (const p of poly) {
    const t = (p[0] - c[0]) * dir[0] + (p[1] - c[1]) * dir[1];
    if (t > maxP) maxP = t;
    if (t < maxN) maxN = t;
  }
  const pA = [c[0] + dir[0] * maxP * 0.5, c[1] + dir[1] * maxP * 0.5];
  const pB = [c[0] + dir[0] * maxN * 0.5, c[1] + dir[1] * maxN * 0.5];
  const ip = interiorPoint(parts);
  const plus = pointInRing(pA[0], pA[1], poly) ? pA : ip.slice();
  const minus = pointInRing(pB[0], pB[1], poly) ? pB : ip.slice();
  return { plus, minus };
}
function buildModel(data) {
  // → { mode:'real'|'legacy', buildings:[{key, atlasId, name, label, priority, group, parts:[poly], bbox, archive}], osm }
  const { campus, site, osm } = data || {};
  const isReal = site && site.schema === 'navigator.site-layout/2' && osm && osm.schema === 'navigator.osm-context/1';
  if (isReal) {
    const buildings = site.buildings.filter((b) => !b.archive).map((b) => {
      const partObjs = (Array.isArray(b.parts) && b.parts.length ? b.parts : [{ outer: b.outer, holes: b.holes }]).filter((p) => p && p.outer && p.outer.length >= 3);
      const parts = partObjs.map((p) => p.outer);
      const holes = partObjs.map((p) => (p.holes || []).filter((h) => h && h.length >= 3));
      return { key: b.key || `atlas:${b.atlasId}`, atlasId: b.atlasId, name: b.name, label: b.label, priority: b.priority || 3, group: b.group || null, parts, holes, bbox: polyBBox(parts[0]) };
    });
    // объединяем bbox по всем частям
    buildings.forEach((b) => {
      let bb = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
      b.parts.forEach((p) => { const q = polyBBox(p); bb.x0 = Math.min(bb.x0, q.x0); bb.y0 = Math.min(bb.y0, q.y0); bb.x1 = Math.max(bb.x1, q.x1); bb.y1 = Math.max(bb.y1, q.y1); });
      b.bbox = bb;
      b.anchor = b.atlasId === 17 ? CLUB_ANCHOR.slice() : interiorPoint(b.parts); // внутренняя точка реального контура (не bbox!)
    });
    const e1b = buildings.find((b) => b.atlasId === 3) || buildings.find((b) => b.atlasId === 4);
    const e1pair = e1b ? e1AnchorPair(e1b.parts) : null;
    const e1Anchors = e1pair ? { 3: e1pair.minus, 4: e1pair.plus } : null;
    const guk = buildings.filter((b) => b.group === 'guk');
    const groups = (site.groups || []).filter((g) => g.key === 'guk' && guk.length).map((g) => ({ ...g, keys: guk.map((b) => b.key) }));
    return { mode: 'real', buildings, groups, osm, scene: data.scene || null, e1Anchors };
  }
  // запасная схема campus.json (v1)
  const cx = 650, cy = 380;
  const conv = (x, y) => [x - cx, y - cy];
  const buildings = ((site && site.buildings) || []).map((b) => {
    const [x, y] = conv(b.x, b.y);
    const w = b.w, d = b.d, rot = ((b.rot || 0) * Math.PI) / 180, c = Math.cos(rot), s = Math.sin(rot);
    const poly = [[-w / 2, -d / 2], [w / 2, -d / 2], [w / 2, d / 2], [-w / 2, d / 2]].map(([px, pz]) => [x + px * c - pz * s, y + px * s + pz * c]);
    return { key: String(b.key), atlasId: null, name: b.name, label: b.label, priority: b.priority || 3, group: b.kind === 'guk' ? 'guk' : null, parts: [poly], holes: [[]], bbox: polyBBox(poly), anchor: interiorPoint([poly]) };
  });
  const guk = buildings.filter((b) => b.group === 'guk');
  const groups = guk.length ? [{ key: 'guk', label: 'ГУК', priority: 1, keys: guk.map((b) => b.key) }] : [];
  const riverPts = ((campus.river && campus.river.path) || []).map((p) => conv(p[0], p[1]));
  const roads = { major: ((campus.roads || []).map((r) => ({ points: (r.points || []).map((p) => conv(p[0], p[1])) }))), minor: [], rail: [] };
  const parks = (campus.greens || []).map((z) => { const [x0, y0] = conv(z.x, z.y), [x1, y1] = conv(z.x + z.w, z.y + z.h); return { kind: 'park', poly: [[x0, y0], [x1, y0], [x1, y1], [x0, y1]] }; });
  return { mode: 'legacy', buildings, groups, osm: { water: { river: { points: riverPts, width: 46 } }, roads, parks, buildings: [] }, e1Anchors: null };
}
/** Пешеходный мост у УЛК в osm.bridges — исключается из общего цикла (рисуется по ULK_BRIDGE). */
function isUlkFootbridge(b) {
  if (!b) return false;
  const pts = b.points || [];
  if (pts.length < 2) return false;
  if (String(b.name || '').includes('УЛК')) return true;
  const isFoot = b.kind === 'footbridge' || b.kind === 'foot';
  if (!isFoot) return false;
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (const p of pts) { if (p[0] < x0) x0 = p[0]; if (p[0] > x1) x1 = p[0]; if (p[1] < y0) y0 = p[1]; if (p[1] > y1) y1 = p[1]; }
  const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
  return cx >= 550 && cx <= 670 && cy >= -620 && cy <= -560;
}

export function mountCampus(root, data, { onSelect, onGate, getEntrances, onEntrance } = {}) {
  ensureCampusNavCss();
  root.innerHTML = '';
  const model = buildModel(data);
  const osm = model.osm || {};
  const svg = el('svg', { class: 'campus-svg', width: '100%', height: '100%', 'aria-label': 'Ортогональная карта кампуса МГТУ им. Н.Э. Баумана' }, root);
  svg.style.display = 'block';
  let size = { w: root.clientWidth || 1200, h: root.clientHeight || 800 };
  let insets = { top: 0, right: 0, bottom: 0, left: 0 };
  let cam = { k: 1, tx: 0, ty: 0 };
  let selected = null;
  let gukFocus = false;
  let selectedGate = null;
  let hover = null;
  let anim = null;
  let userMoved = false;
  const g = el('g', {}, svg);
  const labelsLayer = el('g', { class: 'campus-labels' }, svg);
  let labelDefs = [];
  const reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  const u = model.buildings.map((b) => b.bbox.x0).concat(model.buildings.map((b) => b.bbox.x1));
  const v = model.buildings.map((b) => b.bbox.y0).concat(model.buildings.map((b) => b.bbox.y1));
  const world = { x0: Math.min(...u) - 24, x1: Math.max(...u) + 24, y0: Math.min(...v) - 24, y1: Math.max(...v) + 24 };

  function avail() {
    const l = insets.left || 0, t = insets.top || 0;
    return { x: l, y: t, w: Math.max(120, size.w - l - (insets.right || 0)), h: Math.max(120, size.h - t - (insets.bottom || 0)) };
  }
  function applyCam() {
    g.setAttribute('transform', `translate(${cam.tx.toFixed(2)} ${cam.ty.toFixed(2)}) scale(${cam.k.toFixed(5)})`);
    layoutLabels();
  }
  /** Табличка КПП/Портала (SVG): белая рамка, пилюля, синее кольцо с ореолом и несгибаемая выноска. */
  function drawGateLabel(m, rc) {
    const { x, y, w, h, ax, ay } = rc;
    const id = m.id;
    const grp = el('g', { class: 'campus-gate-lbl' + (selectedGate === id ? ' is-selected' : ''), tabindex: '0', focusable: 'true', role: 'button', 'aria-label': m.text, 'data-gate': id }, labelsLayer);
    const activate = () => { selectedGate = id; layoutLabels(); if (onGate) onGate(id); };
    grp.addEventListener('pointerdown', (ev) => ev.stopPropagation());
    grp.addEventListener('click', (ev) => { ev.stopPropagation(); activate(); });
    grp.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter' || ev.key === ' ' || ev.key === 'Spacebar') {
        ev.preventDefault(); ev.stopPropagation();
        activate();
      }
    });
    const [px, py] = leaderAnchor({ x, y, w, h }, ax, ay);
    const dx = ax - px, dy = ay - py, dist = Math.hypot(dx, dy);
    if (dist > 0.01) {
      el('line', { class: 'cgl-line', x1: px.toFixed(1), y1: py.toFixed(1), x2: ax.toFixed(1), y2: ay.toFixed(1) }, grp);
    }
    el('rect', { class: 'cgl-frame', x: (x - 2.5).toFixed(1), y: (y - 2.5).toFixed(1), width: (w + 5).toFixed(1), height: (h + 5).toFixed(1), rx: 12 }, grp);
    el('rect', { class: 'cgl-pill', x: x.toFixed(1), y: y.toFixed(1), width: w.toFixed(1), height: h.toFixed(1), rx: 9.5 }, grp);
    const t = el('text', { class: 'cgl-text', x: (x + w / 2).toFixed(1), y: (y + h / 2 + 4).toFixed(1), 'text-anchor': 'middle' }, grp);
    t.textContent = m.text;
    if (dist > 0.01) {
      const step = Math.min(2.6, dist * 0.5);
      el('circle', { class: 'cgl-dot', cx: (px + (dx / dist) * step).toFixed(1), cy: (py + (dy / dist) * step).toFixed(1), r: 2.2 }, grp);
    }
    el('circle', { class: 'cgl-halo', cx: ax.toFixed(1), cy: ay.toFixed(1), r: 7.5 }, grp);
    el('circle', { class: 'cgl-ring', cx: ax.toFixed(1), cy: ay.toFixed(1), r: 5.2 }, grp);
  }

  /**
   * Выноска входа УЛК (SVG): белая скруглённая плашка, синий текст Onest 600,
   * короткий синий указатель, тонкая линия к зданию и синяя точка с белым ободком.
   */
  function drawEntranceLabel(m, rc) {
    const { x, y, w, h, ax, ay } = rc;
    const id = m.id;
    const grp = el('g', {
      class: 'campus-entrance-lbl', tabindex: '0', focusable: 'true', role: 'button',
      'aria-label': m.text, 'data-entrance': id,
      style: 'cursor:pointer;outline:none;touch-action:manipulation',
    }, labelsLayer);
    const activate = () => { if (onEntrance) onEntrance(id); };
    grp.addEventListener('pointerdown', (ev) => ev.stopPropagation());
    grp.addEventListener('click', (ev) => { ev.stopPropagation(); activate(); });
    grp.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter' || ev.key === ' ' || ev.key === 'Spacebar' || ev.code === 'Space') {
        ev.preventDefault(); ev.stopPropagation();
        activate();
      }
    });

    // Интерактивная группа — только плашка, рамка фокуса и hit-прямоугольник (его центр = центр кнопки).
    const off = ENTRANCE_LABEL.frameOffset;
    const frame = el('rect', {
      class: 'cel-frame', x: (x - off).toFixed(1), y: (y - off).toFixed(1), width: (w + off * 2).toFixed(1),
      height: (h + off * 2).toFixed(1), rx: ENTRANCE_LABEL.frameRadius, fill: ENTRANCE_COLORS.white,
      stroke: ENTRANCE_COLORS.blue, 'stroke-width': 0, 'pointer-events': 'none',
    }, grp);
    const card = el('rect', {
      class: 'cel-card', x: x.toFixed(1), y: y.toFixed(1), width: w.toFixed(1), height: h.toFixed(1),
      rx: ENTRANCE_LABEL.radius, fill: ENTRANCE_COLORS.white, stroke: ENTRANCE_COLORS.cardStroke,
      'stroke-width': 1, 'pointer-events': 'none',
    }, grp);
    const t = el('text', {
      class: 'cel-text', x: (x + w / 2).toFixed(1), y: (y + h / 2 + 4.35).toFixed(1), 'text-anchor': 'middle',
      'font-family': ENTRANCE_LABEL.fontFamily, 'font-size': ENTRANCE_LABEL.fontSize,
      'font-weight': ENTRANCE_LABEL.fontWeight, fill: ENTRANCE_COLORS.blue,
      'pointer-events': 'none', style: 'user-select:none',
    }, grp);
    t.textContent = m.text;
    // Прозрачная зона нажатия для тача (+12 px): больше рамки, поэтому bbox группы целиком кликабелен.
    el('rect', {
      class: 'cel-hit', x: (x - 6).toFixed(1), y: (y - 6).toFixed(1), width: (w + 12).toFixed(1),
      height: (h + 12).toFixed(1), rx: ENTRANCE_LABEL.frameRadius + 2, fill: 'transparent', 'pointer-events': 'all',
    }, grp);

    // Декор (указатель, линия, кружки) — вне интерактивного g и не перехватывает тапы.
    const decor = el('g', {
      class: 'campus-entrance-decor', 'data-entrance-decor': id, 'aria-hidden': 'true',
      'pointer-events': 'none', style: 'pointer-events:none',
    }, labelsLayer);
    const geo = entranceLeaderGeometry({ x, y, w, h }, ax, ay);
    let caseLine = null, line = null;
    if (geo.hasLine) {
      caseLine = el('line', {
        class: 'cel-line-case', x1: geo.lineX1.toFixed(1), y1: geo.lineY1.toFixed(1),
        x2: geo.lineX2.toFixed(1), y2: geo.lineY2.toFixed(1),
        stroke: ENTRANCE_COLORS.white, 'stroke-width': 3, 'stroke-linecap': 'round', opacity: 0.86, 'pointer-events': 'none',
      }, decor);
      line = el('line', {
        class: 'cel-line', x1: geo.lineX1.toFixed(1), y1: geo.lineY1.toFixed(1),
        x2: geo.lineX2.toFixed(1), y2: geo.lineY2.toFixed(1),
        stroke: ENTRANCE_COLORS.blue, 'stroke-width': ENTRANCE_LABEL.lineWidth, 'stroke-linecap': 'round', 'pointer-events': 'none',
      }, decor);
    }
    if (geo.hasLeader) {
      el('polygon', { class: 'cel-pointer', points: geo.pointerPoints, fill: ENTRANCE_COLORS.blue, 'pointer-events': 'none' }, decor);
    }
    el('circle', {
      class: 'cel-halo', cx: ax.toFixed(1), cy: ay.toFixed(1), r: ENTRANCE_LABEL.haloR,
      fill: ENTRANCE_COLORS.white, stroke: ENTRANCE_COLORS.haloStroke, 'stroke-width': 0.7, 'pointer-events': 'none',
    }, decor);
    el('circle', {
      class: 'cel-dot', cx: ax.toFixed(1), cy: ay.toFixed(1), r: ENTRANCE_LABEL.dotR,
      fill: ENTRANCE_COLORS.blue, 'pointer-events': 'none',
    }, decor);

    let focused = false, hovered = false;
    const paint = () => {
      const on = focused || hovered;
      grp.classList.toggle('is-active', on);
      frame.setAttribute('stroke-width', on ? '2.2' : '0');
      card.setAttribute('stroke', on ? ENTRANCE_COLORS.blue : ENTRANCE_COLORS.cardStroke);
      card.setAttribute('stroke-width', on ? '1.5' : '1');
      if (line) line.setAttribute('stroke-width', on ? 1.8 : ENTRANCE_LABEL.lineWidth);
      if (caseLine) caseLine.setAttribute('stroke-width', on ? 3.4 : 3);
    };
    grp.addEventListener('focus', () => { focused = true; paint(); });
    grp.addEventListener('blur', () => { focused = false; paint(); });
    grp.addEventListener('pointerenter', (ev) => { if (ev.pointerType !== 'touch') { hovered = true; paint(); } });
    grp.addEventListener('pointerleave', () => { hovered = false; paint(); });
  }

  /** Обычная подпись корпуса: выноска от ближайшей точки плашки (leaderAnchor) для любой длины. */
  function drawLabel(m, rc) {
    const { x, y, w, h, ax, ay } = rc;
    const d = m.d, isSel = m.isSel;
    const [px, py] = leaderAnchor({ x, y, w, h }, ax, ay);
    const dist = Math.hypot(px - ax, py - ay);
    if (dist > 2.5) {
      el('line', {
        class: 'cl-line' + (isSel ? ' is-sel' : ''),
        x1: ax.toFixed(1), y1: ay.toFixed(1), x2: px.toFixed(1), y2: py.toFixed(1),
        stroke: isSel ? '#255FF5' : '#7C93B3', 'stroke-width': isSel ? 1.5 : 1.2,
        opacity: isSel ? 0.95 : 0.8, 'stroke-linecap': 'round',
      }, labelsLayer);
    }
    if (d.addressPoint) {
      el('circle', { class: 'cl-addr-halo', cx: ax.toFixed(1), cy: ay.toFixed(1), r: 7.5, fill: 'rgba(239,91,63,.16)', stroke: '#EF5B3F', 'stroke-width': 1.6 }, labelsLayer);
      el('circle', { class: 'cl-addr-dot', cx: ax.toFixed(1), cy: ay.toFixed(1), r: 4, fill: '#EF5B3F', stroke: '#fff', 'stroke-width': 1.8 }, labelsLayer);
    } else {
      el('circle', { class: 'cl-dot' + (isSel || d.group ? ' is-key' : ''), cx: ax.toFixed(1), cy: ay.toFixed(1), r: 3, fill: isSel || d.group ? '#255FF5' : '#7CA4EA', stroke: '#fff', 'stroke-width': 1.5 }, labelsLayer);
    }
    const grp = el('g', { class: 'campus-lbl' + (isSel ? ' is-selected' : '') + (d.group ? ' is-group' : ''), transform: `translate(${x.toFixed(1)} ${y.toFixed(1)})` }, labelsLayer);
    if (d.groupKey) grp.setAttribute('data-gsel', '1');
    if (d.key) grp.setAttribute('data-ksel', d.key);
    const target = d.groupKey || d.key;
    if (target) {
      grp.style.cursor = 'pointer';
      grp.addEventListener('pointerdown', (ev) => ev.stopPropagation());
      grp.addEventListener('click', (ev) => { ev.stopPropagation(); if (onSelect) onSelect(target); });
    }
    el('rect', { class: 'cl-rect', x: 0, y: 0, width: w, height: h, rx: 9.5, fill: isSel ? '#255FF5' : 'rgba(255,255,255,0.95)', stroke: isSel ? '#255FF5' : (d.group ? '#B8CCF5' : '#D5E0EE'), 'stroke-width': 1 }, grp);
    const t = el('text', { class: 'cl-text', x: w / 2, y: h / 2 + 4, 'text-anchor': 'middle', 'font-size': 11.5, 'font-weight': 600, fill: isSel ? '#fff' : '#152037', style: "font-family:'Onest',system-ui,sans-serif;pointer-events:none" }, grp);
    t.textContent = d.text;
  }

  /**
   * Экранный слой подписей: та же проекция, что и у зданий (translate(tx,ty) scale(k)), но текст/пилюли
   * не масштабируются; якорь — внутренняя точка реального контура; раскладка — общий layoutLabels модуля
   * (ворота — высший приоритет, при фокусе ГУК обязательны; остальные — по приоритету/масштабу).
   */
  function layoutLabels() {
    labelsLayer.innerHTML = '';
    const av = avail();
    const bounds = { x0: av.x + 6, y0: av.y + 6, x1: av.x + av.w - 6, y1: av.y + av.h - 6 };
    const ovK = overviewCam().k || 1;
    const zoomK = cam.k / ovK;
    const mobile = size.w < 760;
    const items = [];
    const meta = new Map();

    // Ворота (КПП № 1, КПП № 2, Портал)
    for (const gl of GATE_LABELS) {
      const gate = GATES[gl.id];
      if (!gate) continue;
      const sx = cam.tx + gate.x * cam.k;
      const sy = cam.ty + gate.z * cam.k;
      if (!gukFocus) {
        if (!(zoomK >= GATE_ZOOM)) continue;
        if (sx < av.x || sx > av.x + av.w || sy < av.y || sy > av.y + av.h) continue;
      }
      const w = gl.text.length * 6.6 + 26, h = 19;
      items.push({ id: gl.id, ax: sx, ay: sy, w, h, prio: GATE_PRIO[gl.id] != null ? GATE_PRIO[gl.id] : -98, must: gukFocus });
      meta.set(gl.id, { kind: 'gate', id: gl.id, text: gl.text });
    }

    // Входы УЛК: только когда выбран сам корпус atlasId 20; раскладка общая с КПП и подписями.
    if (!gukFocus && selected && isUlkAtlasId(selected.atlasId)) {
      const entrances = readEntrances(getEntrances);
      entrances.forEach((ent, i) => {
        const sx = cam.tx + ent.campusPoint[0] * cam.k;
        const sy = cam.ty + ent.campusPoint[1] * cam.k;
        if (sx < av.x - 36 || sx > av.x + av.w + 36 || sy < av.y - 36 || sy > av.y + av.h + 36) return;
        const item = makeEntranceLayoutItem(ent, i, sx, sy);
        items.push(item);
        meta.set(item.id, { kind: 'entrance', id: ent.id, text: ent.text });
      });
    }

    for (const d of labelDefs) {
      const isSel = !!d.selected;
      let prio;
      if (d.gukFocusPart) {
        if (!gukFocus) continue;
        prio = d.prio != null ? d.prio : -50;
      } else if (d.e1) {
        if (gukFocus) continue;
        if (isSel) prio = -5;
        else if (zoomK > 1.5) prio = 2;
        else continue;
      } else if (gukFocus) {
        continue; // при фокусе ГУК остальные подписи подчинены табличкам КПП и фасадам ГУК
      } else if (isSel) {
        prio = -5;
      } else {
        if (mobile) { if (d.p > 1) continue; }
        else if (!(d.p === 0 || d.p === 1 || (d.p === 2 && zoomK > 1.25) || (d.p >= 3 && zoomK > 1.7))) continue;
        prio = d.group ? -1 : d.p;
      }
      const sx = cam.tx + d.ax * cam.k;
      const sy = cam.ty + d.ay * cam.k;
      if (!isSel && (sx < av.x - 30 || sx > av.x + av.w + 30 || sy < av.y - 30 || sy > av.y + av.h + 30)) continue;
      const w = d.text.length * 6.6 + 26, h = 19;
      const id = d.groupKey || d.key;
      items.push({ id, ax: sx, ay: sy, w, h, prio, must: false });
      meta.set(id, { kind: 'label', d, sx, sy, w, h, isSel });
    }

    const placed = layoutLabelItems(items, bounds);
    for (const [id, rc] of placed) {
      const m = meta.get(id);
      if (!m) continue;
      if (m.kind === 'gate') drawGateLabel(m, rc);
      else if (m.kind === 'entrance') drawEntranceLabel(m, rc);
      else drawLabel(m, rc);
    }
  }
  function fitBox(box, pad = 0.94) {
    const a = avail();
    const bw = Math.max(10, box.x1 - box.x0), bh = Math.max(10, box.y1 - box.y0);
    const k = Math.min(a.w / bw, a.h / bh) * pad;
    return { k, tx: a.x + (a.w - bw * k) / 2 - box.x0 * k, ty: a.y + (a.h - bh * k) / 2 - box.y0 * k };
  }
  function overviewCam() { return fitBox(world, 0.95); }
  function focusCam(b) {
    const pad = b.atlasId === 17 ? 58 : Math.max(b.bbox.x1 - b.bbox.x0, b.bbox.y1 - b.bbox.y0) * 0.75 + 30;
    const cx = (b.bbox.x0 + b.bbox.x1) / 2, cy = (b.bbox.y0 + b.bbox.y1) / 2;
    return fitBox({ x0: cx - pad, y0: cy - pad, x1: cx + pad, y1: cy + pad }, 0.95);
  }
  /** Камера фокуса ГУК: bbox всех корпусов group==='guk' (все части), pad 0.9. */
  function focusGukCam() {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const b of model.buildings) {
      if (b.group !== 'guk') continue;
      for (const poly of b.parts) {
        const q = polyBBox(poly);
        x0 = Math.min(x0, q.x0); y0 = Math.min(y0, q.y0);
        x1 = Math.max(x1, q.x1); y1 = Math.max(y1, q.y1);
      }
    }
    if (!isFinite(x0)) return overviewCam();
    return fitBox({ x0, y0, x1, y1 }, 0.9);
  }
  function animateTo(target, ms = 320) {
    if (anim) cancelAnimationFrame(anim);
    if (reduce || !ms) { cam = { ...target }; applyCam(); return; }
    const from = { ...cam }, t0 = performance.now();
    const ease = (t) => 1 - Math.pow(1 - t, 3);
    const step = (now) => {
      const t = Math.min(1, (now - t0) / ms), e = ease(t);
      cam = { k: from.k + (target.k - from.k) * e, tx: from.tx + (target.tx - from.tx) * e, ty: from.ty + (target.ty - from.ty) * e };
      applyCam();
      if (t < 1) anim = requestAnimationFrame(step); else anim = null;
    };
    anim = requestAnimationFrame(step);
  }

  function render() {
    g.innerHTML = '';
    el('rect', { class: 'cn-bg', x: -6000, y: -6000, width: 14000, height: 14000, fill: COL.bg }, g);
    // парки
    (osm.parks || []).forEach((p) => {
      if (!p.poly || p.poly.length < 3) return;
      const c = (p.kind === 'pitch' || p.kind === 'stadium' || p.kind === 'grass' || p.kind === 'playground') ? COL.pitch : ((p.kind === 'forest' || p.kind === 'wood') ? COL.wood : COL.park);
      const cls = c === COL.pitch ? ' cn-pitch' : (c === COL.wood ? ' cn-wood' : '');
      el('path', { class: 'cn-park' + cls, d: pathOf(p.poly), fill: c, stroke: 'rgba(140,180,150,.35)', 'stroke-width': 0.8 }, g);
    });
    // дороги
    const roads = osm.roads || {};
    const drawLines = (arr, width, color, cap = 'round', cls = '') => {
      (arr || []).forEach((r) => { const pts = r.points || r; if (!pts || pts.length < 2) return; el('path', { class: cls, d: pathOf(pts, false), fill: 'none', stroke: color, 'stroke-width': width, 'stroke-linecap': cap, 'stroke-linejoin': 'round' }, g); });
    };
    drawLines(roads.major, 11, COL.roadCase, 'round', 'cn-case');
    drawLines(roads.major, 8.4, COL.roadMajor, 'round', 'cn-road');
    drawLines(roads.minor, 3.2, COL.roadMinor, 'round', 'cn-road-minor');
    drawLines(roads.rail, 2.0, '#BAC7D8', 'round', 'cn-rail');
    // вода
    const water = osm.water || {};
    const axis = water.river && water.river.points ? water.river.points : (water.axis || null);
    const riverW = (water.river && water.river.width) || water.width || 38;
    (water.polygons || []).forEach((poly) => { if (poly && poly.length >= 3) el('path', { class: 'cn-water cn-water-poly', d: pathOf(poly), fill: COL.water, stroke: 'none' }, g); });
    if (axis && axis.length > 1) {
      // одна непрерывная бирюзовая вода с тёмной кромкой берега (без расходящихся слоёв)
      el('path', { class: 'cn-water-edge', d: pathOf(axis, false), fill: 'none', stroke: '#4E96A8', 'stroke-width': riverW + 2.6, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }, g);
      el('path', { class: 'cn-water cn-water-line', d: pathOf(axis, false), fill: 'none', stroke: COL.water, 'stroke-width': riverW, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }, g);
    }
    (osm.bridges || []).forEach((b) => {
      if (isUlkFootbridge(b)) return; // пешеходный мост у УЛК рисуется отдельной ломаной ULK_BRIDGE
      const pts = b.points || [];
      if (pts.length < 2) return;
      const isFoot = b.kind === 'footbridge' || b.kind === 'foot';
      el('path', { class: 'cn-bridge', d: pathOf(pts, false), fill: 'none', stroke: '#FBF8F2', 'stroke-width': isFoot ? 5.5 : 11, 'stroke-linecap': 'butt', 'stroke-linejoin': 'round', 'data-bridge': '1' }, g);
    });
    // мост УЛК: светлая окантовка и охра поверх
    if (ULK_BRIDGE && ULK_BRIDGE.points && ULK_BRIDGE.points.length > 1) {
      for (const [color, width] of [['#F4EEE0', 5.6], ['#C8933F', 4.4]]) {
        el('path', { class: color === '#C8933F' ? 'cn-ulk-bridge' : 'cn-ulk-bridge-case', d: pathOf(ULK_BRIDGE.points, false), fill: 'none', stroke: color, 'stroke-width': width, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'data-bridge': 'ulk' }, g);
      }
    }
    // деревья кампуса (из campus-scene.json) — мягкие кроны трёх оттенков; двор/дорожки/домики без деревьев
    const sceneTrees = (model.scene && model.scene.trees) || [];
    if (sceneTrees.length) {
      const TC = { a: '#5F9C74', b: '#78B584', c: '#93C892', d: '#AFD7A2' };
      const gt = el('g', { 'data-trees': '1', opacity: 0.88 }, g);
      sceneTrees.forEach((t) => {
        if (yardBlocksTree(t.x, t.y)) return;
        const tone = TC[t.tone] ? t.tone : 'a';
        el('circle', { class: 'cn-tree cn-tree-' + tone, cx: t.x.toFixed(1), cy: t.y.toFixed(1), r: ((t.r || 4.6) * 0.78).toFixed(1), fill: TC[t.tone] || TC.a }, gt);
      });
    }
    // контекстные здания (без домиков проходных — они рисуются по GATEHOUSE_OSM)
    (osm.buildings || []).forEach((b) => {
      const poly = b.poly || b.outer;
      if (!poly || poly.length < 3) return;
      if (isGatehouseContextPolygon(poly)) return;
      el('path', { class: 'cn-ctx', d: pathOf(poly), fill: COL.ctx, stroke: '#C9C4BA', 'stroke-width': 0.7 }, g);
    });
    // двор: дорожки, кольцо памятника, фонтан, памятник, портал (после контекста, до корпусов)
    const yardG = el('g', { 'data-yard': '1' }, g);
    const yardLine = (pts, close) => {
      const d = pathOf(pts, close);
      el('path', { class: 'cn-yard-case', d, fill: 'none', stroke: '#E4DBC8', 'stroke-width': 4.0, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }, yardG);
      el('path', { class: 'cn-yard', d, fill: 'none', stroke: '#FBF8F0', 'stroke-width': 3.2, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }, yardG);
    };
    YARD_PATHS.forEach((pts) => { if (pts && pts.length > 1) yardLine(pts, false); });
    if (MONUMENT_RING && MONUMENT_RING.length > 2) yardLine(MONUMENT_RING, true);
    if (FOUNTAIN) {
      el('circle', { class: 'cn-fountain-rim', cx: FOUNTAIN.x.toFixed(2), cy: FOUNTAIN.z.toFixed(2), r: 5, fill: '#FFFFFF', stroke: '#C9D6D8', 'stroke-width': 1.2, 'data-fountain': '1' }, yardG);
      el('circle', { class: 'cn-fountain-bowl', cx: FOUNTAIN.x.toFixed(2), cy: FOUNTAIN.z.toFixed(2), r: FOUNTAIN.bowlR || 2.1, fill: '#7FA6B0' }, yardG);
      el('circle', { class: 'cn-fountain-hi', cx: FOUNTAIN.x.toFixed(2), cy: FOUNTAIN.z.toFixed(2), r: 1.25, fill: '#A6C4CB' }, yardG);
    }
    if (MONUMENT) {
      el('circle', { class: 'cn-mon-base', cx: MONUMENT.x.toFixed(2), cy: MONUMENT.z.toFixed(2), r: MONUMENT.baseR || 1.9, fill: '#DCD8D0', stroke: '#9C9890', 'stroke-width': 1, 'data-monument': '1' }, yardG);
      el('circle', { class: 'cn-mon', cx: MONUMENT.x.toFixed(2), cy: MONUMENT.z.toFixed(2), r: 0.95, fill: '#7A5C3E' }, yardG);
    }
    if (PORTAL) {
      el('circle', { class: 'cn-portal', cx: PORTAL.x.toFixed(2), cy: PORTAL.z.toFixed(2), r: 1.0, fill: '#3E4652', stroke: '#FFFFFF', 'stroke-width': 0.9, 'data-portal': '1' }, yardG);
    }
    // домики проходных по реальным контурам OSM
    ['gate:1', 'gate:2'].forEach((id) => {
      const outer = GATEHOUSE_OSM && GATEHOUSE_OSM[id] && GATEHOUSE_OSM[id].outer;
      if (!outer || outer.length < 3) return;
      el('path', { class: 'cn-gatehouse', d: pathOf(outer), fill: '#EFE9DC', stroke: '#4A5260', 'stroke-width': 1.3, 'stroke-linejoin': 'round', 'data-gatehouse': id }, g);
    });
    // корпуса кампуса
    const defs = model.buildings;
    defs.forEach((b) => {
      if (b.atlasId === 17) return; // Клубный корпус — часть ГУК (внутри Северного крыла), отдельным контуром не рисуем
      if (b.atlasId === 4) return; // Э-1, стр. 20 — тот же контур, что и стр. 19 (atlasId 3)
      const isSel = selected && selected.key === b.key;
      const isHov = hover === b.key;
      const grp = el('g', { 'data-key': b.key, style: 'cursor:pointer' }, g);
      b.parts.forEach((poly) => {
        el('path', { class: 'cn-bld' + (isSel ? ' is-sel' : (isHov ? ' is-hov' : '')), d: pathOf(poly), fill: isSel ? COL.selFill : (isHov ? '#EEF4FF' : COL.bld), stroke: isSel ? COL.sel : COL.bldStroke, 'stroke-width': isSel ? 2.4 : 1.3, 'stroke-linejoin': 'round' }, grp);
      });
    });
    // выбранный Э-1, стр. 20: подсветка общего контура поверх (объём не дублируется)
    if (selected && selected.atlasId === 4) {
      const grp = el('g', { 'data-key': selected.key, 'data-e1-outline': '1' }, g);
      selected.parts.forEach((poly) => {
        el('path', { class: 'cn-bld is-sel', d: pathOf(poly), fill: COL.selFill, stroke: COL.sel, 'stroke-width': 2.4, 'stroke-linejoin': 'round' }, grp);
      });
    }
    // выбранный Клубный корпус · Дом физики: плоская голубая подсветка участка кровли поверх Северного крыла
    if (selected && selected.atlasId === 17) {
      el('path', { class: 'cn-club-roof', d: pathOf(CLUB_ROOF_QUAD), fill: 'rgba(47,107,242,.30)', stroke: '#255FF5', 'stroke-width': 2, 'stroke-linejoin': 'round', 'vector-effect': 'non-scaling-stroke', 'data-club-roof': '1' }, g);
    }
    // подписи: якоря — внутренние точки реальных контуров; раскладка в экранном слое (layoutLabels)
    labelDefs = [];
    if (gukFocus) {
      for (const item of GUK_PART_LABELS) {
        const b = model.buildings.find((x) => x.atlasId === item.atlasId);
        if (!b) continue;
        const anchor = (item.atlasId === 3 || item.atlasId === 4)
          ? ((model.e1Anchors && model.e1Anchors[item.atlasId]) || b.anchor)
          : b.anchor;
        labelDefs.push({ text: item.text, ax: anchor[0], ay: anchor[1], p: 0, key: b.key, gukFocusPart: true, prio: item.prio });
      }
    }
    model.groups.forEach((gr) => {
      if (gukFocus) return; // в фокусе ГУК главная подпись скрыта — показаны части
      if (selected && selected.group === 'guk') return; // выбрана часть ГУК — главная подпись скрыта
      const parts = model.buildings.filter((b) => b.group === 'guk');
      const tower = parts.find((b) => b.atlasId === 19) || parts.find((b) => b.atlasId === 21) || parts[0];
      const anchor = tower ? tower.anchor : (gr.labelAt || [0, 0]);
      labelDefs.push({ text: gr.label || 'ГУК', ax: anchor[0], ay: anchor[1], p: gr.priority || 1, group: true, groupKey: 'group:guk' });
    });
    defs.forEach((b) => {
      const isSel = selected && selected.key === b.key;
      if (b.group === 'guk') {
        if (isSel && !gukFocus) labelDefs.push({ text: b.atlasId === 17 ? 'Дом физики · Клубный корпус' : b.name, ax: b.anchor[0], ay: b.anchor[1], p: 0, key: b.key, selected: true });
        return;
      }
      if (b.atlasId === 3 || b.atlasId === 4) {
        if (gukFocus) return; // уже добавлены в блоке фокуса ГУК
        const anchor = (model.e1Anchors && model.e1Anchors[b.atlasId]) || b.anchor;
        const text = b.name || (b.atlasId === 3 ? 'Э-1, стр. 19' : 'Э-1, стр. 20');
        labelDefs.push({ text, ax: anchor[0], ay: anchor[1], p: 2, key: b.key, e1: true, selected: isSel });
        return;
      }
      const auto = b.atlasId != null ? LABELS_BY_ATLAS[b.atlasId] : null;
      const text = b.label || (auto && auto.text);
      if (text) labelDefs.push({ text, ax: b.anchor[0], ay: b.anchor[1], p: isSel ? 0 : (b.label ? (b.priority || 2) : (auto ? auto.p : 2)), key: b.key, selected: isSel });
      else if (isSel) labelDefs.push({ text: b.atlasId === 17 ? 'Дом физики · Клубный корпус' : b.name, ax: b.anchor[0], ay: b.anchor[1], p: 0, key: b.key, selected: true });
    });
    layoutLabels();
  }

  // взаимодействие
  let drag = null;
  const toWorld = (px, py) => [(px - cam.tx) / cam.k, (py - cam.ty) / cam.k];
  /** Попадание в реальный контур корпуса (по частям, с учётом дыр). */
  function hitBuilding(b, x, y) {
    for (let i = 0; i < b.parts.length; i++) {
      if (!pointInRing(x, y, b.parts[i])) continue;
      const hs = (b.holes && b.holes[i]) || [];
      if (hs.some((h) => pointInRing(x, y, h))) continue;
      return true;
    }
    return false;
  }
  function onDown(e) {
    drag = { x: e.clientX, y: e.clientY, tx: cam.tx, ty: cam.ty, moved: false };
    svg.setPointerCapture(e.pointerId);
  }
  function onClick(e) {
    const r = svg.getBoundingClientRect();
    const [wx, wy] = toWorld(e.clientX - r.left, e.clientY - r.top);
    for (const b of model.buildings) {
      if (b.atlasId === 17 || b.atlasId === 4) continue;
      if (!hitBuilding(b, wx, wy)) continue;
      if (b.group === 'guk') { if (onSelect) onSelect('group:guk'); return; }
      if (onSelect) onSelect(b.key);
      return;
    }
  }
  function onMove(e) {
    if (drag) {
      const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
      if (Math.hypot(dx, dy) > 4) drag.moved = true;
      if (drag.moved) { cam.tx = drag.tx + dx; cam.ty = drag.ty + dy; userMoved = true; applyCam(); svg.style.cursor = 'grabbing'; }
      return;
    }
    if (e.pointerType === 'mouse') {
      const r = svg.getBoundingClientRect();
      const [wx, wy] = toWorld(e.clientX - r.left, e.clientY - r.top);
      const hit = model.buildings.find((b) => b.atlasId !== 17 && b.atlasId !== 4 && hitBuilding(b, wx, wy));
      const k = hit ? hit.key : null;
      if (k !== hover) { hover = k; render(); }
      svg.style.cursor = k ? 'pointer' : 'grab';
    }
  }
  function onUp(e) {
    if (drag && !drag.moved && e.button !== 2) onClick(e);
    drag = null; svg.style.cursor = 'grab';
  }
  function onWheel(e) {
    e.preventDefault();
    const r = svg.getBoundingClientRect();
    const mx = e.clientX - r.left, my = e.clientY - r.top;
    const f = Math.exp(clamp(e.deltaY, -200, 200) * 0.0013);
    const k2 = clamp(cam.k * f, 0.1, 12);
    cam.tx = mx - (mx - cam.tx) * (k2 / cam.k); cam.ty = my - (my - cam.ty) * (k2 / cam.k); cam.k = k2;
    userMoved = true; applyCam();
  }
  svg.addEventListener('pointerdown', onDown);
  svg.addEventListener('pointermove', onMove);
  svg.addEventListener('pointerup', onUp);
  svg.addEventListener('pointercancel', () => { drag = null; });
  svg.addEventListener('wheel', onWheel, { passive: false });
  svg.addEventListener('contextmenu', (e) => e.preventDefault());

  const ro = new ResizeObserver(() => {
    const nw = root.clientWidth || size.w, nh = root.clientHeight || size.h;
    if (nw === size.w && nh === size.h) return;
    size = { w: nw, h: nh };
    if (!userMoved) { cam = overviewCam(); applyCam(); }
  });
  ro.observe(root);

  function overview(id) {
    const b = id ? model.buildings.find((x) => x.key === id) : null;
    selected = b || null;
    gukFocus = false;
    // Явно выбранный УЛК в 2D показываем крупно (штатный focusCam), чтобы оба входа были в кадре;
    // остальные корпуса и общий план (overview(null)) не меняются, fit() возвращает overviewCam().
    const ulk = !!(b && isUlkAtlasId(b.atlasId));
    userMoved = ulk;
    cam = ulk ? focusCam(b) : overviewCam();
    applyCam(); render();
  }

  render();
  cam = overviewCam();
  applyCam();

  const api = {
    setInsets(next) {
      if (!next) return;
      insets = { top: next.top || 0, right: next.right || 0, bottom: next.bottom || 0, left: next.left || 0 };
      layoutLabels();
    },
    overview,
    selectBuilding(key, { focus = true, animate = true } = {}) {
      const k = String(key);
      if (k === 'group:guk' || k === 'guk') {
        selected = null; gukFocus = true; hover = null; userMoved = true; render();
        if (focus) animateTo(focusGukCam(), animate ? 320 : 0);
        return;
      }
      if (k.startsWith('group:')) { overview(null); return; }
      const b = model.buildings.find((x) => x.key === key);
      if (!b) return;
      gukFocus = false;
      selected = b; userMoved = true; render();
      if (focus) animateTo(focusCam(b), animate ? 320 : 0);
    },
    fit(animate = true) { gukFocus = false; userMoved = false; render(); animateTo(overviewCam(), animate ? 320 : 0); },
    selectGate(id) {
      const k = id && GATES[id] ? id : null;
      selectedGate = k;
      layoutLabels();
      return !!k;
    },
    zoomBy(f) {
      const a = avail();
      const px = a.x + a.w / 2, py = a.y + a.h / 2;
      const k2 = clamp(cam.k * f, 0.1, 12);
      const target = { k: k2, tx: px - (px - cam.tx) * (k2 / cam.k), ty: py - (py - cam.ty) * (k2 / cam.k) };
      userMoved = true;
      animateTo(target, 180);
    },
    resize() {
      size = { w: root.clientWidth || size.w, h: root.clientHeight || size.h };
      if (!userMoved) { cam = overviewCam(); }
      applyCam(); render();
    },
    destroy() {
      if (anim) cancelAnimationFrame(anim);
      ro.disconnect();
      svg.removeEventListener('pointerdown', onDown);
      svg.removeEventListener('pointermove', onMove);
      svg.removeEventListener('pointerup', onUp);
      svg.removeEventListener('wheel', onWheel);
      root.innerHTML = '';
    },
  };
  if (typeof window !== 'undefined') window.__campus2d = api;
  return api;
}
