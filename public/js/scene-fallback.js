// Резервная сцена (SVG, плоский план) — используется, если модуль сцены A/B не загрузился.
// Реализует тот же контракт, что и scenes/<id>/scene.js.

const NS = 'http://www.w3.org/2000/svg';
const C = {
  bg: '#E9EFF6', river: '#C9DFF4', bank: '#DDEBF8', path: '#F7FAFD', lawn: '#DCEBDA', court: '#EDF3EA',
  mass: '#FFFFFF', massStroke: '#C9D6E8', massEnd: '#B7C7DB', corridor: '#EEF4FA',
  room: '#FBFCFE', roomStroke: '#7E97B8', roomHi: '#D9E6FF', stair: '#DCE8F6', stairStroke: '#7E97B8',
  text: '#152037', sub: '#5B6B82', accent: '#255FF5', warm: '#EF5B3F', tree: '#8FBF9B',
};

function el(tag, attrs = {}, parent) {
  const n = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) if (v != null) n.setAttribute(k, v);
  if (parent) parent.appendChild(n);
  return n;
}
const pts = (poly) => poly.map((p) => p.join(',')).join(' ');

export function mount(root, api) {
  const plan = api.getPlan();
  root.innerHTML = '';
  const svg = el('svg', { class: 'fallback-scene', width: '100%', height: '100%' }, root);
  svg.style.display = 'block';
  svg.style.background = C.bg;
  const defs = el('defs', {}, svg);
  const g = el('g', {}, svg);
  let state = null;
  let cam = { k: 0.8, tx: 0, ty: 0 };
  let size = { w: root.clientWidth || 1200, h: root.clientHeight || 800 };
  let lastBox = null;

  function applyCam() {
    g.setAttribute('transform', `translate(${cam.tx} ${cam.ty}) scale(${cam.k})`);
  }
  let insets = { top: 0, right: 0, bottom: 0, left: 0 };
  function fitBox(box, pad = 0.86) {
    const bw = Math.max(box.x1 - box.x0, 60), bh = Math.max(box.y1 - box.y0, 60);
    const ax = insets.left || 0, ay = insets.top || 0;
    const aw = Math.max(120, size.w - ax - (insets.right || 0)), ah = Math.max(120, size.h - ay - (insets.bottom || 0));
    const k = Math.min(aw / bw, ah / bh) * pad;
    cam.k = k;
    cam.tx = ax + (aw - bw * k) / 2 - box.x0 * k;
    cam.ty = ay + (ah - bh * k) / 2 - box.y0 * k;
    applyCam();
  }
  function floorBox(floor) {
    const fl = plan.floors[String(floor)];
    if (!fl) return { x0: 0, y0: 0, x1: 1200, y1: 800 };
    let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
    const add = (poly) => poly.forEach(([x, y]) => { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); });
    fl.zones.mass.forEach((m) => add(m.poly));
    if (floor === '4' || floor === '5') { add(plan.context.river.poly); }
    return { x0: x0 - 30, y0: y0 - 40, x1: x1 + 30, y1: y1 + (floor === '4' ? 10 : 30) };
  }
  function setCam(k, tx, ty) { cam = { k, tx, ty }; applyCam(); }

  function render() {
    if (!state) return;
    g.innerHTML = '';
    const floor = String(state.floor);
    const fl = plan.floors[floor];
    const ctx = plan.context;
    // фон и контекст
    el('rect', { x: -4000, y: -4000, width: 9200, height: 8800, fill: C.bg }, g);
    const ctxG = el('g', { opacity: 0.95 }, g);
    ctx.trees.forEach((t) => el('circle', { cx: t.x, cy: t.y, r: t.r, fill: C.tree, opacity: 0.55 }, ctxG));
    if (floor === '4' || floor === '5') {
      el('polygon', { points: pts(ctx.river.bank), fill: C.bank }, ctxG);
      el('polygon', { points: pts(ctx.river.poly), fill: C.river }, ctxG);
    }
    (ctx.paths || []).forEach((p) => el('polygon', { points: pts(p.poly), fill: C.path, stroke: '#DCE6F2' }, ctxG));
    (ctx.blocks || []).forEach((b) => el('polygon', { points: pts(b.poly), fill: '#F4F8FC', stroke: '#CFDBEA' }, ctxG));
    if (!fl) { return; }
    // дворы
    (fl.zones.courtyards || []).forEach((y) => el('polygon', { points: pts(y.poly), fill: y.kind === 'lawn' ? C.lawn : C.court }, g));
    // массив
    (fl.zones.mass || []).forEach((m) => el('polygon', { points: pts(m.poly), fill: C.mass, stroke: C.massStroke, 'stroke-width': 2.2, 'stroke-linejoin': 'round' }, g));
    // коридоры
    (fl.zones.corridors || []).forEach((c) => el('polygon', { points: pts(c.poly), fill: C.corridor, stroke: '#D3DFEE', 'stroke-width': 1.2 }, g));
    // лестницы
    (fl.zones.stairs || []).forEach((s) => {
      el('polygon', { points: pts(s.poly), fill: C.stair, stroke: C.stairStroke, 'stroke-width': 1.5 }, g);
      const [x0, y0] = s.poly[0]; const [x1, y1] = s.poly[2];
      if (s.treads === 'y') for (let yy = y0 + 7; yy < y1; yy += 7) el('line', { x1: x0 + 3, y1: yy, x2: x1 - 3, y2: yy, stroke: C.stairStroke, 'stroke-width': 1 }, g);
      else for (let xx = x0 + 7; xx < x1; xx += 7) el('line', { x1: xx, y1: y0 + 3, x2: xx, y2: y1 - 3, stroke: C.stairStroke, 'stroke-width': 1 }, g);
    });
    // комнаты
    const rooms = plan.rooms.filter((r) => String(r.floor) === floor);
    const places = (plan.places || []).filter((p) => String(p.floor) === floor);
    const origin = state.origin, dest = state.dest;
    places.forEach((p) => { if (p.poly) el('polygon', { points: pts(p.poly), fill: '#DCE8F8', stroke: '#B9CDE8', 'stroke-width': 1.2, 'data-room': p.id }, g); });
    rooms.forEach((r) => {
      const isO = origin && r.id === origin.id, isD = dest && r.id === dest.id;
      const hover = state._hover === r.id;
      el('polygon', {
        points: pts(r.poly), fill: isD ? '#FFE3DA' : (isO ? C.roomHi : (hover ? '#EAF1FF' : C.room)),
        stroke: isD ? '#D9553C' : (isO ? C.accent : C.roomStroke), 'stroke-width': r.routable ? 1.7 : 1.2,
        'stroke-dasharray': r.routable ? null : '4 3', 'data-room': r.id, style: 'cursor:pointer',
      }, g);
      const lb = r.label;
      const t = el('text', { x: lb.x, y: lb.y, 'text-anchor': 'middle', 'dominant-baseline': 'middle', 'font-size': lb.size === 'sm' ? 11 : 12.5, 'font-weight': 700, fill: C.text, transform: `rotate(${lb.angle || 0} ${lb.x} ${lb.y})`, 'pointer-events': 'none', style: 'font-family:Onest,system-ui,sans-serif' }, g);
      t.textContent = r.short;
    });
    // подписи этажа и контекста
    const label = (lb, fill = C.sub, size = lb.size === 'sm' ? 11 : 14, weight = 600, anchor = 'middle') => {
      const t = el('text', { x: lb.x, y: lb.y, 'text-anchor': anchor, 'font-size': size, 'font-weight': weight, fill, 'letter-spacing': lb.kind === 'wing' ? '0.08em' : '0', transform: lb.angle ? `rotate(${lb.angle} ${lb.x} ${lb.y})` : null, style: 'font-family:Onest,system-ui,sans-serif', 'pointer-events': 'none' }, g);
      t.textContent = lb.text;
    };
    (ctx.labels || []).forEach((lb) => label(lb, lb.kind === 'river' || lb.kind === 'street' ? '#6C87AB' : C.sub, lb.size === 'sm' ? 11 : 13, 600));
    (fl.labels || []).forEach((lb) => label(lb, lb.kind === 'wing' ? '#46566E' : C.sub, lb.kind === 'wing' ? 15 : 11.5, lb.kind === 'wing' ? 700 : 600, lb.align === 'left' ? 'start' : (lb.align === 'right' ? 'end' : 'middle')));
    // маршрут
    const route = state.route;
    if (route && route.ok) {
      const segs = route.segments.filter((s) => s.floor === floor);
      segs.forEach((seg) => {
        const d = seg.points.map((p, i) => `${i ? 'L' : 'M'}${p[0]} ${p[1]}`).join(' ');
        el('path', { d, fill: 'none', stroke: '#fff', 'stroke-width': 9, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', opacity: 0.92 }, g);
        el('path', { d, fill: 'none', stroke: C.accent, 'stroke-width': 4.6, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }, g);
      });
      const steps = route.steps;
      if (state.activeStep >= 0 && steps[state.activeStep] && steps[state.activeStep].floor === floor) {
        const sp = steps[state.activeStep].points;
        if (sp.length > 1) {
          const d = sp.map((p, i) => `${i ? 'L' : 'M'}${p[0]} ${p[1]}`).join(' ');
          el('path', { d, fill: 'none', stroke: '#FFD25E', 'stroke-width': 7, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', opacity: 0.85 }, g);
        }
      }
      const corners = () => {
        if (String(route.fromFloor) === floor && origin && origin.entry) {
          const cx = origin.entry.x, cy = origin.entry.y;
          el('circle', { cx, cy, r: 13, fill: C.accent, stroke: '#fff', 'stroke-width': 4 }, g);
          plate(origin.short, cx + 20, cy - 26, C.accent);
        }
        if (String(route.toFloor) === floor && dest && dest.entry) {
          const cx = dest.entry.x, cy = dest.entry.y;
          el('path', { d: `M${cx} ${cy} c-4 -12 -14 -16 -14 -29 a14 14 0 1 1 28 0 c0 13 -10 17 -14 29z`, fill: C.warm, stroke: '#fff', 'stroke-width': 3 }, g);
          el('circle', { cx, cy: cy - 29, r: 5, fill: '#fff' }, g);
          plate(dest.short, cx + 22, cy - 46, C.warm, true);
        }
      };
      function plate(text, x, y, bg, warm = false) {
        const w = Math.max(46, String(text).length * 9 + 20);
        el('rect', { x, y: y - 15, width: w, height: 30, rx: 15, fill: '#fff', stroke: warm ? '#F3C4B7' : '#CFE0FF', 'stroke-width': 1.5 }, g);
        const t = el('text', { x: x + w / 2, y: y + 1, 'text-anchor': 'middle', 'dominant-baseline': 'middle', 'font-size': 14, 'font-weight': 700, fill: warm ? '#B53A22' : C.text, style: 'font-family:Onest,system-ui,sans-serif' }, g);
        t.textContent = text;
      }
      corners();
    } else if (dest && String(dest.floor) === floor && dest.entry) {
      el('circle', { cx: dest.entry.x, cy: dest.entry.y, r: 11, fill: 'none', stroke: C.warm, 'stroke-width': 3 }, g);
    }
  }

  // взаимодействие
  let drag = null;
  svg.addEventListener('pointerdown', (e) => {
    const roomEl = e.target.closest && e.target.closest('[data-room]');
    drag = { x: e.clientX, y: e.clientY, tx: cam.tx, ty: cam.ty, moved: false, room: roomEl ? roomEl.getAttribute('data-room') : null };
    svg.setPointerCapture(e.pointerId);
  });
  svg.addEventListener('pointermove', (e) => {
    if (drag) {
      const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
      if (Math.hypot(dx, dy) > 4) drag.moved = true;
      if (drag.moved) { cam.tx = drag.tx + dx; cam.ty = drag.ty + dy; applyCam(); svg.style.cursor = 'grabbing'; }
      return;
    }
    const roomEl = e.target.closest && e.target.closest('[data-room]');
    const id = roomEl ? roomEl.getAttribute('data-room') : null;
    if ((state._hover || null) !== id) { state._hover = id; render(); svg.style.cursor = id ? 'pointer' : 'grab'; }
  });
  svg.addEventListener('pointerup', (e) => {
    if (drag && !drag.moved && drag.room) api.onRoomClick(drag.room);
    drag = null; svg.style.cursor = 'grab';
  });
  svg.addEventListener('wheel', (e) => {
    e.preventDefault();
    const rect = svg.getBoundingClientRect();
    const mx = e.clientX - rect.left, my = e.clientY - rect.top;
    const f = Math.exp(-e.deltaY * 0.0015);
    const k2 = Math.min(6, Math.max(0.3, cam.k * f));
    cam.tx = mx - (mx - cam.tx) * (k2 / cam.k); cam.ty = my - (my - cam.ty) * (k2 / cam.k); cam.k = k2;
    applyCam();
  }, { passive: false });

  const ro = new ResizeObserver(() => {
    size = { w: root.clientWidth || size.w, h: root.clientHeight || size.h };
    if (lastBox) fitBox(lastBox); else resizeDefault();
  });
  ro.observe(root);
  function resizeDefault() { fitBox(floorBox(state ? state.floor : '4')); }

  return {
    setState(s) {
      state = s;
      render();
      lastBox = floorBox(s.floor);
    },
    focus(target) {
      const t = target || { mode: 'floor' };
      if (t.insets) insets = t.insets;
      if (t.mode === 'step' && state && state.route && state.route.ok && state.route.steps[t.step] && state.route.steps[t.step].bounds) {
        lastBox = state.route.steps[t.step].bounds; fitBox(lastBox, 0.72);
      } else if (t.mode === 'route' && state && state.route && state.route.ok) {
        const segs = state.route.segments.filter((s) => s.floor === String(state.floor));
        let box = state.route.bounds;
        if (segs.length) {
          let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
          segs.forEach((s) => s.points.forEach(([x, y]) => { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }));
          box = { x0: x0 - 70, y0: y0 - 70, x1: x1 + 70, y1: y1 + 70 };
        }
        lastBox = box; fitBox(box, 0.82);
      } else {
        lastBox = floorBox(state ? state.floor : '4'); fitBox(lastBox, 0.86);
      }
    },
    zoomBy(f) {
      const cx = size.w / 2, cy = size.h / 2;
      const k2 = Math.min(6, Math.max(0.3, cam.k * f));
      cam.tx = cx - (cx - cam.tx) * (k2 / cam.k); cam.ty = cy - (cy - cam.ty) * (k2 / cam.k); cam.k = k2;
      applyCam();
    },
    fit() { if (lastBox) fitBox(lastBox, 0.84); },
    setMode() {},
    resize() { size = { w: root.clientWidth || size.w, h: root.clientHeight || size.h }; if (lastBox) fitBox(lastBox); },
    destroy() { ro.disconnect(); root.innerHTML = ''; },
  };
}
