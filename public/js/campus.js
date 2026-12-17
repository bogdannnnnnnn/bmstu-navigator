// 2D-ортогональная карта кампуса (SVG) — режим 2D и рабочий fallback без WebGL.
// Данные: site-layout.json v2 (корпуса, метры) + osm-context.json (Яуза, улицы, парки, кварталы)
// либо запасная схема campus.json (v1). © OpenStreetMap contributors, ODbL 1.0.

const NS = 'http://www.w3.org/2000/svg';
function el(tag, attrs = {}, parent) {
  const n = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) if (v != null) n.setAttribute(k, v);
  if (parent) parent.appendChild(n);
  return n;
}
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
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
function buildModel(data) {
  // → { mode:'real'|'legacy', buildings:[{key, atlasId, name, label, priority, group, parts:[poly], bbox, archive}], osm }
  const { campus, site, osm } = data || {};
  const isReal = site && site.schema === 'navigator.site-layout/2' && osm && osm.schema === 'navigator.osm-context/1';
  if (isReal) {
    const buildings = site.buildings.filter((b) => !b.archive).map((b) => {
      const parts = (Array.isArray(b.parts) && b.parts.length ? b.parts : [{ outer: b.outer, holes: b.holes }]).filter((p) => p && p.outer && p.outer.length >= 3).map((p) => p.outer);
      return { key: b.key || `atlas:${b.atlasId}`, atlasId: b.atlasId, name: b.name, label: b.label, priority: b.priority || 3, group: b.group || null, parts, bbox: polyBBox(parts[0]) };
    });
    // объединяем bbox по всем частям
    buildings.forEach((b) => {
      let bb = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
      b.parts.forEach((p) => { const q = polyBBox(p); bb.x0 = Math.min(bb.x0, q.x0); bb.y0 = Math.min(bb.y0, q.y0); bb.x1 = Math.max(bb.x1, q.x1); bb.y1 = Math.max(bb.y1, q.y1); });
      b.bbox = bb;
      b.anchor = b.atlasId === 17 ? CLUB_ANCHOR.slice() : interiorPoint(b.parts); // внутренняя точка реального контура (не bbox!)
    });
    const guk = buildings.filter((b) => b.group === 'guk');
    const groups = (site.groups || []).filter((g) => g.key === 'guk' && guk.length).map((g) => ({ ...g, keys: guk.map((b) => b.key) }));
    return { mode: 'real', buildings, groups, osm, scene: data.scene || null };
  }
  // запасная схема campus.json (v1)
  const cx = 650, cy = 380;
  const conv = (x, y) => [x - cx, y - cy];
  const buildings = ((site && site.buildings) || []).map((b) => {
    const [x, y] = conv(b.x, b.y);
    const w = b.w, d = b.d, rot = ((b.rot || 0) * Math.PI) / 180, c = Math.cos(rot), s = Math.sin(rot);
    const poly = [[-w / 2, -d / 2], [w / 2, -d / 2], [w / 2, d / 2], [-w / 2, d / 2]].map(([px, pz]) => [x + px * c - pz * s, y + px * s + pz * c]);
    return { key: String(b.key), atlasId: null, name: b.name, label: b.label, priority: b.priority || 3, group: b.kind === 'guk' ? 'guk' : null, parts: [poly], bbox: polyBBox(poly), anchor: interiorPoint([poly]) };
  });
  const guk = buildings.filter((b) => b.group === 'guk');
  const groups = guk.length ? [{ key: 'guk', label: 'ГУК', priority: 1, keys: guk.map((b) => b.key) }] : [];
  const riverPts = ((campus.river && campus.river.path) || []).map((p) => conv(p[0], p[1]));
  const roads = { major: ((campus.roads || []).map((r) => ({ points: (r.points || []).map((p) => conv(p[0], p[1])) }))), minor: [], rail: [] };
  const parks = (campus.greens || []).map((z) => { const [x0, y0] = conv(z.x, z.y), [x1, y1] = conv(z.x + z.w, z.y + z.h); return { kind: 'park', poly: [[x0, y0], [x1, y0], [x1, y1], [x0, y1]] }; });
  return { mode: 'legacy', buildings, groups, osm: { water: { river: { points: riverPts, width: 46 } }, roads, parks, buildings: [] } };
}

export function mountCampus(root, data, { onSelect } = {}) {
  root.innerHTML = '';
  const model = buildModel(data);
  const osm = model.osm || {};
  const svg = el('svg', { class: 'campus-svg', width: '100%', height: '100%', 'aria-label': 'Ортогональная карта кампуса МГУ им. Н.Э. Баумана' }, root);
  svg.style.display = 'block';
  let size = { w: root.clientWidth || 1200, h: root.clientHeight || 800 };
  let insets = { top: 0, right: 0, bottom: 0, left: 0 };
  let cam = { k: 1, tx: 0, ty: 0 };
  let selected = null;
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
  /**
   * Экранный слой подписей: та же проекция, что и у зданий (translate(tx,ty) scale(k)), но текст/пилюли
   * не масштабируются; якорь — внутренняя точка реального контура; при коллизии — выноска или скрытие;
   * выбранный корпус не прячется (в т.ч. на мобильном) и зажимается в свободную область.
   */
  function layoutLabels() {
    labelsLayer.innerHTML = '';
    const av = avail();
    const minX = av.x + 6, maxX = av.x + av.w - 6, minY = av.y + 6, maxY = av.y + av.h - 6;
    const ovK = overviewCam().k || 1;
    const zoomK = cam.k / ovK;
    const mobile = size.w < 760;
    const items = [];
    for (const d of labelDefs) {
      const isSel = !!d.selected;
      if (!isSel) {
        if (mobile) { if (d.p > 1) continue; }
        else if (!(d.p === 0 || d.p === 1 || (d.p === 2 && zoomK > 1.25) || (d.p >= 3 && zoomK > 1.7))) continue;
      }
      const sx = cam.tx + d.ax * cam.k;
      const sy = cam.ty + d.ay * cam.k;
      if (!isSel && (sx < av.x - 30 || sx > av.x + av.w + 30 || sy < av.y - 30 || sy > av.y + av.h + 30)) continue;
      const w = d.text.length * 6.6 + 26;
      const h = 19;
      items.push({ d, sx, sy, w, h, isSel, prio: isSel ? 0 : (d.group ? -1 : d.p) });
    }
    items.sort((a, b) => a.prio - b.prio || a.d.text.localeCompare(b.d.text, 'ru'));
    const placed = [];
    const dots = [];
    const mkRc = (x, y, w, h, pad = 2) => ({ x0: x - pad, y0: y - pad, x1: x + w + pad, y1: y + h + pad });
    const hit = (rc, arr) => arr.some((p) => !(rc.x1 < p.x0 || rc.x0 > p.x1 || rc.y1 < p.y0 || rc.y0 > p.y1));
    const clampN = (v, a, b) => Math.max(a, Math.min(b, v));
    for (const it of items) {
      const { d, sx, sy, w, h } = it;
      const gap = 10, off = 8;
      const cands = [
        [sx - w / 2, sy - h - gap],
        [sx + off, sy - h - off],
        [sx - w - off, sy - h - off],
        [sx + gap, sy - h / 2],
        [sx - w - gap, sy - h / 2],
        [sx - w / 2, sy + gap],
        [sx + off + 12, sy + off + 8],
        [sx - w - off - 12, sy + off + 8],
        [sx - w / 2, sy - h - 34],
        [sx - w / 2, sy + h + 30],
        [sx + 34, sy - h - 30],
        [sx - w - 34, sy - h - 30],
        [sx + 64, sy - h - 46],
        [sx - w - 64, sy - h - 46],
        [sx - w / 2, sy - h - 68],
        [sx + 92, sy - h / 2],
        [sx - w - 92, sy - h / 2],
      ];
      let pos = null;
      for (const [x, y] of cands) {
        if (x < minX || x + w > maxX || y < minY || y + h > maxY) continue;
        const rc = mkRc(x, y, w, h);
        if (hit(rc, placed) || hit(rc, dots)) continue;
        pos = [x, y]; break;
      }
      if (!pos) {
        if (!it.isSel) continue; // коллизия → прячем (кроме выбранного)
        let x = clampN(sx - w / 2, minX, maxX - w);
        let y = clampN(sy - h - gap, minY, maxY - h);
        const free = (xx, yy) => !hit(mkRc(xx, yy, w, h), placed);
        if (!free(x, y)) {
          let best = null, bd = Infinity;
          for (let yy = minY; yy <= maxY - h; yy += 8) {
            for (let xx = minX; xx <= maxX - w; xx += 8) {
              if (!free(xx, yy)) continue;
              const dd = Math.hypot(xx - x, yy - y);
              if (dd < bd) { bd = dd; best = [xx, yy]; }
            }
          }
          pos = best || [x, y];
        } else pos = [x, y];
      }
      placed.push(mkRc(pos[0], pos[1], w, h));
      dots.push({ x0: sx - 7, y0: sy - 7, x1: sx + 7, y1: sy + 7 });
      const px = clampN(sx, pos[0], pos[0] + w), py = clampN(sy, pos[1], pos[1] + h);
      const dist = Math.hypot(px - sx, py - sy);
      // выноска и точка-якорь — в экранных координатах (та же проекция, что и у здания)
      if (dist > 2.5) {
        el('line', {
          x1: sx.toFixed(1), y1: sy.toFixed(1), x2: px.toFixed(1), y2: py.toFixed(1),
          stroke: it.isSel ? '#255FF5' : '#7C93B3', 'stroke-width': dist > 24 ? 1.3 : 1,
          'stroke-dasharray': dist > 46 ? '3 3' : null, opacity: dist > 24 ? 0.95 : 0.6, 'stroke-linecap': 'round',
        }, labelsLayer);
      }
      if (d.addressPoint) {
        el('circle', { cx: sx.toFixed(1), cy: sy.toFixed(1), r: 7.5, fill: 'rgba(239,91,63,.16)', stroke: '#EF5B3F', 'stroke-width': 1.6 }, labelsLayer);
        el('circle', { cx: sx.toFixed(1), cy: sy.toFixed(1), r: 4, fill: '#EF5B3F', stroke: '#fff', 'stroke-width': 1.8 }, labelsLayer);
      } else {
        el('circle', { cx: sx.toFixed(1), cy: sy.toFixed(1), r: 3, fill: it.isSel ? '#255FF5' : (d.group ? '#255FF5' : '#7CA4EA'), stroke: '#fff', 'stroke-width': 1.5 }, labelsLayer);
      }
      const grp = el('g', { class: 'campus-lbl' + (it.isSel ? ' is-selected' : '') + (d.group ? ' is-group' : ''), transform: `translate(${pos[0].toFixed(1)} ${pos[1].toFixed(1)})` }, labelsLayer);
      if (d.groupKey) grp.setAttribute('data-gsel', '1');
      if (d.key) grp.setAttribute('data-ksel', d.key);
      const target = d.groupKey || d.key;
      if (target) {
        grp.style.cursor = 'pointer';
        grp.addEventListener('pointerdown', (ev) => ev.stopPropagation());
        grp.addEventListener('click', (ev) => { ev.stopPropagation(); if (onSelect) onSelect(target); });
      }
      el('rect', { x: 0, y: 0, width: w, height: h, rx: 9.5, fill: it.isSel ? '#255FF5' : 'rgba(255,255,255,0.95)', stroke: it.isSel ? '#255FF5' : (d.group ? '#B8CCF5' : '#D5E0EE'), 'stroke-width': 1 }, grp);
      const t = el('text', { x: w / 2, y: h / 2 + 4, 'text-anchor': 'middle', 'font-size': 11.5, 'font-weight': 600, fill: it.isSel ? '#fff' : '#152037', style: "font-family:'Onest',system-ui,sans-serif;pointer-events:none" }, grp);
      t.textContent = d.text;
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
    el('rect', { x: -6000, y: -6000, width: 14000, height: 14000, fill: COL.bg }, g);
    // парки
    (osm.parks || []).forEach((p) => {
      if (!p.poly || p.poly.length < 3) return;
      const c = (p.kind === 'pitch' || p.kind === 'stadium' || p.kind === 'grass' || p.kind === 'playground') ? COL.pitch : ((p.kind === 'forest' || p.kind === 'wood') ? COL.wood : COL.park);
      el('path', { d: pathOf(p.poly), fill: c, stroke: 'rgba(140,180,150,.35)', 'stroke-width': 0.8 }, g);
    });
    // дороги
    const roads = osm.roads || {};
    const drawLines = (arr, width, color, cap = 'round') => {
      (arr || []).forEach((r) => { const pts = r.points || r; if (!pts || pts.length < 2) return; el('path', { d: pathOf(pts, false), fill: 'none', stroke: color, 'stroke-width': width, 'stroke-linecap': cap, 'stroke-linejoin': 'round' }, g); });
    };
    drawLines(roads.major, 11, COL.roadCase);
    drawLines(roads.major, 8.4, COL.roadMajor);
    drawLines(roads.minor, 3.2, COL.roadMinor);
    drawLines(roads.rail, 2.0, '#BAC7D8');
    // вода
    const water = osm.water || {};
    const axis = water.river && water.river.points ? water.river.points : (water.axis || null);
    const riverW = (water.river && water.river.width) || water.width || 38;
    (water.polygons || []).forEach((poly) => { if (poly && poly.length >= 3) el('path', { d: pathOf(poly), fill: COL.water, stroke: 'none' }, g); });
    if (axis && axis.length > 1) {
      el('path', { d: pathOf(axis, false), fill: 'none', stroke: '#D6E7F9', 'stroke-width': riverW + 10, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }, g);
      el('path', { d: pathOf(axis, false), fill: 'none', stroke: COL.water, 'stroke-width': riverW, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }, g);
      el('path', { d: pathOf(axis, false), fill: 'none', stroke: COL.waterHi, 'stroke-width': riverW * 0.42, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }, g);
      el('path', { d: pathOf(axis, false), fill: 'none', stroke: COL.embank, 'stroke-width': 2.4, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', transform: `translate(${-(riverW / 2 + 1.4)} ${-(riverW / 2 + 1.4)})`, opacity: 0.55 }, g);
    }
    (osm.bridges || []).forEach((b) => {
      const pts = b.points || [];
      if (pts.length < 2) return;
      const isFoot = b.kind === 'footbridge' || b.kind === 'foot';
      el('path', { d: pathOf(pts, false), fill: 'none', stroke: '#FBF8F2', 'stroke-width': isFoot ? 5.5 : 11, 'stroke-linecap': 'butt', 'stroke-linejoin': 'round', 'data-bridge': '1' }, g);
    });
    // деревья кампуса (из campus-scene.json) — мягкие кроны трёх оттенков
    const sceneTrees = (model.scene && model.scene.trees) || [];
    if (sceneTrees.length) {
      const TC = { a: '#5F9C74', b: '#78B584', c: '#93C892', d: '#AFD7A2' };
      const gt = el('g', { 'data-trees': '1', opacity: 0.88 }, g);
      sceneTrees.forEach((t) => {
        el('circle', { cx: t.x.toFixed(1), cy: t.y.toFixed(1), r: ((t.r || 4.6) * 0.78).toFixed(1), fill: TC[t.tone] || TC.a }, gt);
      });
    }
    // контекстные здания
    (osm.buildings || []).forEach((b) => {
      const poly = b.poly || b.outer;
      if (!poly || poly.length < 3) return;
      el('path', { d: pathOf(poly), fill: COL.ctx, stroke: '#C9C4BA', 'stroke-width': 0.7 }, g);
    });
    // корпуса кампуса
    const defs = model.buildings;
    defs.forEach((b) => {
      if (b.atlasId === 17) return; // Клубный корпус — часть ГУК (внутри Северного крыла), отдельным контуром не рисуем
      const isSel = selected && selected.key === b.key;
      const isHov = hover === b.key;
      const grp = el('g', { 'data-key': b.key, style: 'cursor:pointer' }, g);
      b.parts.forEach((poly) => {
        el('path', { d: pathOf(poly), fill: isSel ? COL.selFill : (isHov ? '#EEF4FF' : COL.bld), stroke: isSel ? COL.sel : COL.bldStroke, 'stroke-width': isSel ? 2.4 : 1.3, 'stroke-linejoin': 'round' }, grp);
      });
    });
    // выбранный Клубный корпус · Дом физики: плоская голубая подсветка участка кровли поверх Северного крыла
    if (selected && selected.atlasId === 17) {
      el('path', { d: pathOf(CLUB_ROOF_QUAD), fill: 'rgba(47,107,242,.30)', stroke: '#255FF5', 'stroke-width': 2, 'stroke-linejoin': 'round', 'vector-effect': 'non-scaling-stroke', 'data-club-roof': '1' }, g);
    }
    // подписи: якоря — внутренние точки реальных контуров; раскладка в экранном слое (layoutLabels)
    labelDefs = [];
    model.groups.forEach((gr) => {
      if (selected && selected.atlasId === 17) return; // выбран Клубный корпус: одна совместная подпись, без «ГУК» сверху
      const parts = model.buildings.filter((b) => b.group === 'guk');
      const tower = parts.find((b) => b.atlasId === 19) || parts.find((b) => b.atlasId === 21) || parts[0];
      const anchor = tower ? tower.anchor : (gr.labelAt || [0, 0]);
      labelDefs.push({ text: gr.label || 'ГУК', ax: anchor[0], ay: anchor[1], p: gr.priority || 1, group: true, groupKey: 'group:guk' });
    });
    defs.forEach((b) => {
      const isSel = selected && selected.key === b.key;
      if (b.group === 'guk') {
        if (isSel) labelDefs.push({ text: b.atlasId === 17 ? 'Дом физики · Клубный корпус' : b.name, ax: b.anchor[0], ay: b.anchor[1], p: 0, key: b.key, selected: true });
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
  function onDown(e) {
    drag = { x: e.clientX, y: e.clientY, tx: cam.tx, ty: cam.ty, moved: false };
    svg.setPointerCapture(e.pointerId);
  }
  function onClick(e) {
    const r = svg.getBoundingClientRect();
    const [wx, wy] = toWorld(e.clientX - r.left, e.clientY - r.top);
    for (const b of model.buildings) {
      if (b.atlasId === 17) continue;
      if (wx >= b.bbox.x0 && wx <= b.bbox.x1 && wy >= b.bbox.y0 && wy <= b.bbox.y1) {
        if (b.group === 'guk' && onSelect) { onSelect('group:guk'); return; }
        if (onSelect) onSelect(b.key);
        return;
      }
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
      const hit = model.buildings.find((b) => b.atlasId !== 17 && wx >= b.bbox.x0 && wx <= b.bbox.x1 && wy >= b.bbox.y0 && wy <= b.bbox.y1);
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
    userMoved = false;
    cam = overviewCam();
    applyCam(); render();
  }

  render();
  cam = overviewCam();
  applyCam();

  return {
    setInsets(next) {
      if (!next) return;
      insets = { top: next.top || 0, right: next.right || 0, bottom: next.bottom || 0, left: next.left || 0 };
      layoutLabels();
    },
    overview,
    selectBuilding(key, { focus = true, animate = true } = {}) {
      if (String(key).startsWith('group:')) { overview(null); return; }
      const b = model.buildings.find((x) => x.key === key);
      if (!b) return;
      selected = b; userMoved = true; render();
      if (focus) animateTo(focusCam(b), animate ? 320 : 0);
    },
    fit(animate = true) { userMoved = false; render(); animateTo(overviewCam(), animate ? 320 : 0); },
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
      ro.disconnect();
      svg.removeEventListener('pointerdown', onDown);
      svg.removeEventListener('pointermove', onMove);
      svg.removeEventListener('pointerup', onUp);
      svg.removeEventListener('wheel', onWheel);
      root.innerHTML = '';
    },
  };
}
