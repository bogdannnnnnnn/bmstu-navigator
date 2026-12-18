// Проверки выносок двух входов УЛК (2D/3D): общий контракт, раскладка, стили, 2D-монтирование.
// Запуск: node --test navigator/tests/entrance-labels.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { layoutLabels } from '../public/js/campus-geometry.js';
import {
  ULK_ATLAS_ID, ENTRANCE_COLORS, ENTRANCE_LABEL, ENTRANCE_C3D_CSS,
  isUlkAtlasId, readEntrances, entranceLabelSize, entranceLayoutId,
  entranceGroundPoint, makeEntranceLayoutItem, entranceLeaderGeometry,
} from '../public/js/entrance-labels.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');
const readJson = (rel) => JSON.parse(read(rel));

const ENTRANCES = [
  { id: 'e:89:west', text: 'Госпитальный пер.', campusPoint: [370.47, -546.8] },
  { id: 'e:89:main', text: 'Набережная', campusPoint: [502.41, -647.1] },
];

/* ---------------- общий контракт и чистая геометрия ---------------- */

test('ULK atlasId 20: распознаётся только сам корпус, не группа и не другие id', () => {
  assert.equal(ULK_ATLAS_ID, 20);
  for (const v of [20, '20']) assert.equal(isUlkAtlasId(v), true);
  for (const v of [19, 21, 0, 20.5, null, undefined, 'group:guk', 'atlas:20']) assert.equal(isUlkAtlasId(v), false);
});

test('readEntrances: без опции/при сбое пусто; валидные точки сохраняются, мусор и дубли отбрасываются', () => {
  assert.deepEqual(readEntrances(undefined), []);
  assert.deepEqual(readEntrances(null), []);
  assert.deepEqual(readEntrances(() => { throw new Error('нет данных'); }), []);
  assert.deepEqual(readEntrances(() => ({ not: 'array' })), []);
  const noisy = [
    ...ENTRANCES,
    { id: 'e:89:west', text: 'Дубль', campusPoint: [1, 2] },
    { id: '', text: 'Без id', campusPoint: [1, 2] },
    { id: 'bad:text', text: '   ', campusPoint: [1, 2] },
    { id: 'bad:point', text: 'Точка', campusPoint: [1, NaN] },
    { id: 'bad:point2', text: 'Точка', campusPoint: ['x', 2] },
    { id: 'bad:point3', text: 'Точка', campusPoint: [1] },
    null,
  ];
  const out = readEntrances(() => noisy);
  assert.deepEqual(out, ENTRANCES);
  assert.notEqual(out[0], ENTRANCES[0]);
  assert.notEqual(out[0].campusPoint, ENTRANCES[0].campusPoint);
  // исходные данные не мутируются
  assert.deepEqual(ENTRANCES.map((e) => e.id), ['e:89:west', 'e:89:main']);
});

test('Размер плашки: Onest 12.5 semibold (12…13), высота 26, ширина вмещает оба текста', () => {
  assert.ok(ENTRANCE_LABEL.fontSize >= 12 && ENTRANCE_LABEL.fontSize <= 13);
  assert.equal(ENTRANCE_LABEL.fontWeight, 600);
  assert.match(ENTRANCE_LABEL.fontFamily, /Onest/);
  const west = entranceLabelSize(ENTRANCES[0].text), main = entranceLabelSize(ENTRANCES[1].text);
  assert.equal(west.h, 26);
  assert.equal(main.h, 26);
  assert.ok(west.w > main.w && main.w >= 64, 'длинный текст получает более широкую плашку');
  assert.equal(entranceLayoutId('e:89:west'), 'entrance:e:89:west');
});

test('3D-точка входа привязана к основанию (GROUND_Y = 0), а не к кровле или центру корпуса', () => {
  for (const e of ENTRANCES) {
    const p = entranceGroundPoint(e.campusPoint, 0);
    assert.deepEqual(p, [e.campusPoint[0], 0, e.campusPoint[1]]);
    assert.ok(Math.abs(p[1]) < 1, 'высота у земли');
    assert.notEqual(p[1], 46);
    assert.ok(Math.abs(p[0] - e.campusPoint[0]) < 1e-9 && Math.abs(p[2] - e.campusPoint[1]) < 1e-9);
  }
  // По умолчанию также основание, а не переданная высота кровли.
  assert.deepEqual(entranceGroundPoint(ENTRANCES[0].campusPoint), [370.47, 0, -546.8]);
});

test('Короткий указатель направлен к точке входа; тонкая линия заканчивается у белого ободка', () => {
  const rect = { x: 100, y: 100, w: 120, h: 26 };
  const below = entranceLeaderGeometry(rect, 160, 200);
  assert.equal(below.hasLeader, true);
  assert.equal(below.hasLine, true);
  assert.equal(below.px, 160);
  assert.equal(below.py, 126);
  assert.ok(Math.abs(below.ux) < 1e-9 && Math.abs(below.uy - 1) < 1e-9);
  assert.ok(below.tipY > below.py && below.tipY - below.py <= ENTRANCE_LABEL.pointerLen + 1e-9, 'указатель короткий');
  assert.ok(below.base1X < below.px && below.base2X > below.px, 'основание указателя поперёк направления');
  assert.ok(Math.abs(below.lineX1 - below.tipX) < 1e-9 && Math.abs(below.lineY1 - below.tipY) < 1e-9);
  assert.ok(Math.abs(below.lineY2 - (200 - (ENTRANCE_LABEL.haloR + 1))) < 1e-9, 'линия не заходит на ободок');
  assert.equal(below.pointerPoints.trim().split(/\s+/).length, 3, 'треугольный указатель');

  const above = entranceLeaderGeometry(rect, 160, 40);
  assert.ok(above.uy < -0.99 && above.tipY < above.py);
  const right = entranceLeaderGeometry(rect, 300, 113);
  assert.ok(right.ux > 0.99 && Math.abs(right.uy) < 1e-9 && right.tipX > right.px);

  // Точка внутри плашки — без выноски; слишком близко — указатель без линии.
  assert.equal(entranceLeaderGeometry(rect, 160, 113).hasLeader, false);
  const near = entranceLeaderGeometry(rect, 160, 131);
  assert.equal(near.hasLeader, true);
  assert.equal(near.hasLine, false);
});

test('Общая раскладка layoutLabels: обе выноски обязательны, внутри экрана и не перекрывают «УЛК»', () => {
  const check = (bounds, anchors, dims) => {
    const items = ENTRANCES.map((e, i) => {
      const it = makeEntranceLayoutItem(e, i, anchors[i][0], anchors[i][1]);
      if (dims && dims[i]) { it.w = dims[i][0]; it.h = dims[i][1]; }
      return it;
    });
    const ulk = { id: 'atlas:20', ax: (anchors[0][0] + anchors[1][0]) / 2, ay: (anchors[0][1] + anchors[1][1]) / 2 - 60, w: 48, h: 24, prio: -5 };
    items.push(ulk);
    const placed = layoutLabels(items, bounds, { pad: 2, dotPad: 8 });
    const west = placed.get('entrance:e:89:west'), main = placed.get('entrance:e:89:main'), name = placed.get('atlas:20');
    assert.ok(west && main, 'обе выноски входов поставлены');
    assert.ok(name, 'название корпуса тоже остаётся на экране');
    for (const r of [west, main, name]) {
      assert.ok(r.x >= bounds.x0 && r.y >= bounds.y0 && r.x + r.w <= bounds.x1 && r.y + r.h <= bounds.y1, 'не выходит за экран');
    }
    const rects = [west, main, name];
    for (let i = 0; i < rects.length; i++) for (let j = i + 1; j < rects.length; j++) {
      const a = rects[i], b = rects[j];
      const overlap = !(a.x + a.w + 2 <= b.x || b.x + b.w + 2 <= a.x || a.y + a.h + 2 <= b.y || b.y + b.h + 2 <= a.y);
      assert.equal(overlap, false, `плашки ${i} и ${j} не перекрываются`);
    }
  };
  check({ x0: 6, y0: 6, x1: 1194, y1: 794 }, [[446, 536], [712, 334]]);
  check({ x0: 6, y0: 6, x1: 1194, y1: 794 }, [[446, 536], [712, 334]], [[135, 26], [88, 26]]);
  // Узкий мобильный экран: обе обязательные выноски и название всё ещё помещаются.
  check({ x0: 14, y0: 64, x1: 376, y1: 788 }, [[47, 466], [268, 467]], [[135, 26], [88, 26]]);
});

test('Стили: белая скруглённая подложка, синий текст Onest 600 12.5, фокус, тач; без оранжевого', () => {
  assert.equal(ENTRANCE_COLORS.blue, '#255FF5');
  assert.equal(ENTRANCE_COLORS.white, '#FFFFFF');
  assert.match(ENTRANCE_C3D_CSS, /\.c3d-labels > \.c3d-gate\[data-entrance\]/);
  assert.match(ENTRANCE_C3D_CSS, /background:\s*#fff/);
  assert.match(ENTRANCE_C3D_CSS, /border-radius:\s*9px/);
  assert.match(ENTRANCE_C3D_CSS, /color:\s*#255ff5/);
  assert.match(ENTRANCE_C3D_CSS, /'Onest'/);
  assert.match(ENTRANCE_C3D_CSS, /font-size:\s*12\.5px/);
  assert.match(ENTRANCE_C3D_CSS, /font-weight:\s*600/);
  assert.match(ENTRANCE_C3D_CSS, /:focus-visible[\s\S]{0,160}outline:\s*2px solid #255ff5/);
  assert.match(ENTRANCE_C3D_CSS, /touch-action:\s*manipulation/);
  assert.match(ENTRANCE_C3D_CSS, /@media \(max-width: 760px\)[\s\S]{0,180}font-size:\s*12px/);
  assert.match(ENTRANCE_C3D_CSS, /@media \(pointer: coarse\)[\s\S]{0,160}min-height:\s*32px/);
  assert.ok(!/orange|#EF5B3F|#f59e0b|#f97316/i.test(ENTRANCE_C3D_CSS), 'никаких оранжевых пропусков');
});

test('Статический контракт campus.js / campus3d.js: опции, ULK=20, data-entrance, основание, без общего CSS', () => {
  const c2 = read('public/js/campus.js');
  const c3 = read('public/js/campus3d.js');
  for (const [name, src] of [['campus.js', c2], ['campus3d.js', c3]]) {
    assert.match(src, /from '\.\/entrance-labels\.js'/);
    assert.match(src, /getEntrances/);
    assert.match(src, /onEntrance/);
    assert.match(src, /data-entrance/);
    assert.ok(!/entry\.css|entrance-labels\.css/.test(src), `${name}: общий CSS не подключается`);
  }
  assert.match(c2, /export function mountCampus\(root, data, \{ onSelect, onGate, getEntrances, onEntrance \} = \{\}\)/);
  assert.match(c2, /selected && isUlkAtlasId\(selected\.atlasId\)/);
  assert.match(c2, /readEntrances\(getEntrances\)/);
  assert.match(c2, /function drawEntranceLabel/);
  assert.match(c2, /entranceLeaderGeometry/);
  assert.match(c2, /ev\.key === 'Enter' \|\| ev\.key === ' ' \|\| ev\.key === 'Spacebar'/);
  assert.match(c2, /data-entrance-decor/);
  assert.match(c2, /const decor = el\('g', \{[\s\S]{0,200}'pointer-events': 'none'[\s\S]{0,100}\}, labelsLayer\)/);
  assert.match(c2, /const ulk = !!\(b && isUlkAtlasId\(b\.atlasId\)\);\s*userMoved = ulk;\s*cam = ulk \? focusCam\(b\) : overviewCam\(\);/);
  const draw2d = c2.slice(c2.indexOf('function drawEntranceLabel'), c2.indexOf('function drawLabel'));
  assert.ok(!/data-gate|['"]gate['"]/.test(draw2d), '2D-выноска входа не использует gate');

  assert.match(c3, /ENTRANCE_C3D_CSS/);
  assert.match(c3, /entranceStyle\.dataset\.entranceStyles = '1'/);
  assert.match(c3, /if \(def\.entrance\) return entranceGroundPoint\(def\.entrance\.campusPoint, GROUND_Y\);/);
  assert.match(c3, /isUlkAtlasId\(selRec\.atlasId\)/);
  assert.match(c3, /readEntrances\(opts\.getEntrances\)/);
  assert.match(c3, /opts\.onEntrance\(def\.entrance\.id\)/);
  assert.match(c3, /btn\.className = 'c3d-gate';\s*btn\.dataset\.entrance = def\.entrance\.id;/);
  assert.match(c3, /makeEntranceLayoutItem\(def\.entrance, def\.idx, pr\.x, pr\.y\)/);
  assert.match(c3, /entranceLeaderGeometry\(geomRect, ax, ay\)/);
  const entranceBranch3d = c3.slice(c3.indexOf('if (def.entrance) {\n        // Существующий класс'), c3.indexOf('} else if (def.gate) {', c3.indexOf('if (def.entrance) {\n        // Существующий класс')));
  assert.ok(entranceBranch3d.length > 50 && !/dataset\.gate/.test(entranceBranch3d), '3D-кнопка входа не помечается data-gate');
});

/* ---------------- 2D-монтирование (лёгкий fake DOM) ---------------- */

class FakeClassList {
  constructor(node) { this.node = node; }
  _set() { return new Set(String(this.node.attrs.class || '').split(/\s+/).filter(Boolean)); }
  _write(set) { this.node.attrs.class = [...set].join(' '); }
  add(...xs) { const s = this._set(); xs.forEach((x) => s.add(x)); this._write(s); }
  remove(...xs) { const s = this._set(); xs.forEach((x) => s.delete(x)); this._write(s); }
  contains(x) { return this._set().has(x); }
  toggle(x, on) { const s = this._set(); const v = on === undefined ? !s.has(x) : !!on; if (v) s.add(x); else s.delete(x); this._write(s); return v; }
}

class FakeNode {
  constructor(tag, ns = null) {
    this.tagName = tag; this.namespace = ns; this.attrs = {}; this.children = []; this.parentNode = null;
    this.listeners = new Map(); this.style = {}; this.dataset = {}; this._text = '';
    this.classList = new FakeClassList(this);
    this.clientWidth = 1200; this.clientHeight = 800; this.offsetWidth = 0; this.offsetHeight = 0;
  }
  setAttribute(k, v) { this.attrs[k] = String(v); if (k === 'class') this.classList._write(new Set(String(v).split(/\s+/).filter(Boolean))); }
  getAttribute(k) { return Object.prototype.hasOwnProperty.call(this.attrs, k) ? this.attrs[k] : null; }
  appendChild(c) { if (c.parentNode) c.parentNode.removeChild(c); c.parentNode = this; this.children.push(c); return c; }
  removeChild(c) { const i = this.children.indexOf(c); if (i >= 0) { this.children.splice(i, 1); c.parentNode = null; } return c; }
  get firstChild() { return this.children[0] || null; }
  set innerHTML(v) { this.children.forEach((c) => { c.parentNode = null; }); this.children = []; this._text = ''; }
  get innerHTML() { return this._text; }
  set textContent(v) { this.children.forEach((c) => { c.parentNode = null; }); this.children = []; this._text = String(v); }
  get textContent() { return this._text + this.children.map((c) => c.textContent).join(''); }
  addEventListener(type, fn) { if (!this.listeners.has(type)) this.listeners.set(type, []); this.listeners.get(type).push(fn); }
  removeEventListener(type, fn) { const a = this.listeners.get(type); if (a) { const i = a.indexOf(fn); if (i >= 0) a.splice(i, 1); } }
  dispatchEvent(ev) {
    ev.target = ev.target || this;
    let n = this;
    while (n) {
      for (const fn of (n.listeners.get(ev.type) || []).slice()) fn.call(n, ev);
      if (ev._stopped) break;
      n = n.parentNode;
    }
    return !ev.defaultPrevented;
  }
  getBoundingClientRect() { return { left: 0, top: 0, right: 1200, bottom: 800, width: 1200, height: 800 }; }
  setPointerCapture() {}
}

function fakeEvent(type, props = {}) {
  return {
    type, defaultPrevented: false, _stopped: false,
    stopPropagation() { this._stopped = true; },
    preventDefault() { this.defaultPrevented = true; },
    ...props,
  };
}

function installFakeDom() {
  globalThis.document = {
    head: new FakeNode('head'),
    createElement: (tag) => new FakeNode(tag),
    createElementNS: (ns, tag) => new FakeNode(tag, ns),
    querySelector: () => null,
  };
  globalThis.window = { matchMedia: () => ({ matches: true }), devicePixelRatio: 1 };
  globalThis.ResizeObserver = class { observe() {} disconnect() {} };
  globalThis.requestAnimationFrame = () => 0;
  globalThis.cancelAnimationFrame = () => {};
}

function findAll(node, pred, out = []) {
  if (pred(node)) out.push(node);
  for (const c of node.children || []) findAll(c, pred, out);
  return out;
}
const byClass = (node, cls) => findAll(node, (n) => n.classList && n.classList.contains(cls));
const byAttr = (node, attr, val) => findAll(node, (n) => n.attrs && Object.prototype.hasOwnProperty.call(n.attrs, attr) && (val === undefined || n.attrs[attr] === val));
const roundRect = (attrs) => ({ x: Number(attrs.x), y: Number(attrs.y), w: Number(attrs.width), h: Number(attrs.height) });

test('2D mountCampus: выноски только при выбранном УЛК, координаты входов, фокус, клавиатура и тач', async () => {
  installFakeDom();
  const { mountCampus } = await import('../public/js/campus.js');
  const data = {
    campus: readJson('public/data/campus.json'),
    site: readJson('public/data/site-layout.json'),
    osm: readJson('public/data/osm-context.json'),
    scene: readJson('public/data/campus-scene.json'),
  };

  // Без опций ничего не появляется и не ломается.
  const plainRoot = new FakeNode('div');
  const plain = mountCampus(plainRoot, data, { onSelect() {} });
  plain.selectBuilding('atlas:20', { focus: true, animate: false });
  assert.equal(byAttr(plainRoot, 'data-entrance').length, 0);

  const rootEl = new FakeNode('div');
  const selected = [], entered = [];
  const campus = mountCampus(rootEl, data, {
    getEntrances: () => ENTRANCES,
    onEntrance: (id) => entered.push(id),
    onSelect: (key) => selected.push(key),
    onGate: () => {},
  });

  // Общий план без выбранного УЛК — выносок нет.
  assert.equal(byAttr(rootEl, 'data-entrance').length, 0);
  campus.overview(null);
  assert.equal(byAttr(rootEl, 'data-entrance').length, 0);

  // Выбран УЛК — ровно две интерактивные выноски в геопозициях входов.
  campus.selectBuilding('atlas:20', { focus: true, animate: false });
  const groups = byAttr(rootEl, 'data-entrance');
  assert.equal(groups.length, 2);
  assert.deepEqual(groups.map((g) => g.attrs['data-entrance']), ['e:89:west', 'e:89:main']);
  assert.deepEqual(groups.map((g) => g.attrs['aria-label']), ['Госпитальный пер.', 'Набережная']);
  const labelsLayer = groups[0].parentNode;
  const centers = [];
  for (const [i, g] of groups.entries()) {
    const id = g.attrs['data-entrance'];
    assert.ok(g.classList.contains('campus-entrance-lbl'));
    assert.ok(!g.classList.contains('campus-gate-lbl'));
    assert.equal(g.getAttribute('data-gate'), null);
    assert.equal(g.attrs.tabindex, '0');
    assert.equal(g.attrs.role, 'button');
    assert.match(g.attrs.style, /touch-action:manipulation/);
    // Вся геометрия выноски (линия, указатель, кружки) — вне интерактивного g, decor некликабелен.
    const decor = byAttr(rootEl, 'data-entrance-decor', id)[0];
    assert.ok(decor && decor !== g && decor.parentNode === labelsLayer, 'декор лежит в том же слое, но отдельной группой');
    assert.equal(decor.attrs['data-entrance'], undefined, 'data-entrance только у интерактивной группы');
    assert.equal(decor.attrs['aria-hidden'], 'true');
    assert.equal(decor.attrs['pointer-events'], 'none');
    assert.match(decor.attrs.style, /pointer-events:\s*none/);
    for (const cls of ['cel-line', 'cel-line-case', 'cel-pointer', 'cel-halo', 'cel-dot']) {
      assert.equal(byClass(g, cls).length, 0, `${cls} не входит в интерактивный g`);
      for (const n of byClass(decor, cls)) assert.equal(n.attrs['pointer-events'], 'none');
    }
    assert.deepEqual(g.children.map((c) => c.tagName), ['rect', 'rect', 'text', 'rect'], 'в g только рамка, плашка, текст и hit');
    const text = byClass(g, 'cel-text')[0];
    assert.equal(text.textContent, ENTRANCES[i].text);
    assert.equal(Number(text.attrs['font-size']), 12.5);
    assert.equal(Number(text.attrs['font-weight']), 600);
    assert.equal(text.attrs.fill, '#255FF5');
    assert.match(text.attrs['font-family'], /Onest/);
    const card = byClass(g, 'cel-card')[0];
    assert.equal(Number(card.attrs.rx), 9);
    assert.equal(card.attrs.fill, '#FFFFFF');
    const pointer = byClass(decor, 'cel-pointer')[0];
    assert.equal(pointer.tagName, 'polygon');
    assert.equal(pointer.attrs.fill, '#255FF5');
    assert.match(pointer.attrs.points, /^\S+ \S+ \S+$/);
    const halo = byClass(decor, 'cel-halo')[0], dot = byClass(decor, 'cel-dot')[0];
    assert.equal(halo.attrs.fill, '#FFFFFF');
    assert.equal(dot.attrs.fill, '#255FF5');
    assert.ok(Number(halo.attrs.r) > Number(dot.attrs.r), 'белый ободок вокруг синей точки');
    const hit = byClass(g, 'cel-hit')[0];
    assert.ok(Number(hit.attrs.height) >= 26 + 10 && hit.attrs['pointer-events'] === 'all', 'увеличенная зона нажатия для тача');
    // Центр bounding rect интерактивного g попадает в .cel-hit (тап по центру не в пустоту).
    const hitR = roundRect(hit.attrs);
    const geoRects = [byClass(g, 'cel-frame')[0], card, hit].map((n) => roundRect(n.attrs));
    const bbox = {
      x0: Math.min(...geoRects.map((r) => r.x)), y0: Math.min(...geoRects.map((r) => r.y)),
      x1: Math.max(...geoRects.map((r) => r.x + r.w)), y1: Math.max(...geoRects.map((r) => r.y + r.h)),
    };
    const midX = (bbox.x0 + bbox.x1) / 2, midY = (bbox.y0 + bbox.y1) / 2;
    assert.ok(midX >= hitR.x && midX <= hitR.x + hitR.w && midY >= hitR.y && midY <= hitR.y + hitR.h, 'центр g внутри .cel-hit');
    assert.deepEqual([bbox.x0, bbox.y0, bbox.x1, bbox.y1], [hitR.x, hitR.y, hitR.x + hitR.w, hitR.y + hitR.h], 'bbox g = bbox hit-прямоугольника, без декора');
    centers.push([Number(halo.attrs.cx), Number(halo.attrs.cy)]);
    const lines = byClass(decor, 'cel-line');
    assert.equal(lines.length, 1, 'в фокусе есть тонкая линия к зданию');
    assert.equal(lines[0].attrs.stroke, '#255FF5');
    assert.ok(Number(lines[0].attrs['stroke-width']) <= 1.5, 'линия к зданию тонкая');
  }
  // Обе выноски на экране; координаты — линейная проекция campusPoint (без подмены на центр кровли).
  const cards = groups.map((g) => roundRect(byClass(g, 'cel-frame')[0].attrs));
  const ulkLabel = byClass(rootEl, 'campus-lbl')[0];
  assert.ok(ulkLabel && ulkLabel.attrs['data-ksel'] === 'atlas:20', 'название выбранного УЛК осталось');
  const nameRect = (() => {
    const rect = ulkLabel.children.find((c) => c.tagName === 'rect');
    return { x: Number(ulkLabel.attrs.transform.match(/translate\(([-\d.]+) ([-\d.]+)\)/)[1]), y: Number(ulkLabel.attrs.transform.match(/translate\(([-\d.]+) ([-\d.]+)\)/)[2]), w: Number(rect.attrs.width), h: Number(rect.attrs.height) };
  })();
  for (const r of [...cards, nameRect]) assert.ok(r.x >= 0 && r.y >= 0 && r.x + r.w <= 1200 && r.y + r.h <= 800, 'плашка в пределах экрана');
  const allRects = [...cards, nameRect];
  for (let i = 0; i < allRects.length; i++) for (let j = i + 1; j < allRects.length; j++) {
    const a = allRects[i], b = allRects[j];
    const overlap = !(a.x + a.w + 2 <= b.x || b.x + b.w + 2 <= a.x || a.y + a.h + 2 <= b.y || b.y + b.h + 2 <= a.y);
    assert.equal(overlap, false, 'выноски не мешают названию и друг другу');
  }
  const kx = (centers[1][0] - centers[0][0]) / (ENTRANCES[1].campusPoint[0] - ENTRANCES[0].campusPoint[0]);
  const ky = (centers[1][1] - centers[0][1]) / (ENTRANCES[1].campusPoint[1] - ENTRANCES[0].campusPoint[1]);
  assert.ok(kx > 0 && Math.abs(kx - ky) < 1e-3, 'обе точки спроецированы одной камерой из campusPoint');

  // Тап в центр .cel-hit / Enter / Space вызывают onEntrance(id), не всплывают и не выбирают корпус карты.
  const g = groups[0];
  const hit0 = byClass(g, 'cel-hit')[0];
  const tapEv = fakeEvent('click'); hit0.dispatchEvent(tapEv); // всплывает hit → g
  assert.equal(tapEv._stopped, true);
  assert.deepEqual(entered, ['e:89:west']);
  const enterEv = fakeEvent('keydown', { key: 'Enter' }); g.dispatchEvent(enterEv);
  assert.equal(enterEv.defaultPrevented, true); assert.equal(enterEv._stopped, true);
  const spaceEv = fakeEvent('keydown', { key: ' ' }); g.dispatchEvent(spaceEv);
  assert.equal(spaceEv.defaultPrevented, true);
  const otherEv = fakeEvent('keydown', { key: 'a' }); g.dispatchEvent(otherEv);
  assert.deepEqual(entered, ['e:89:west', 'e:89:west', 'e:89:west']);
  assert.equal(selected.length, 0, 'клик по выноске не выбирает корпус/карту');
  const pdEv = fakeEvent('pointerdown'); hit0.dispatchEvent(pdEv);
  assert.equal(pdEv._stopped, true, 'pointerdown не запускает перетаскивание карты');

  // Видимый фокус и hover: синяя рамка, линия в декор-группе тоже реагирует; blur возвращает базу.
  const frame = byClass(g, 'cel-frame')[0], card0 = byClass(g, 'cel-card')[0];
  const decor0 = byAttr(rootEl, 'data-entrance-decor', 'e:89:west')[0];
  const line0 = byClass(decor0, 'cel-line')[0];
  assert.equal(frame.attrs['stroke-width'], '0');
  g.dispatchEvent(fakeEvent('focus'));
  assert.equal(frame.attrs['stroke-width'], '2.2');
  assert.equal(card0.attrs.stroke, '#255FF5');
  assert.equal(line0.attrs['stroke-width'], '1.8');
  assert.ok(g.classList.contains('is-active'));
  g.dispatchEvent(fakeEvent('blur'));
  assert.equal(frame.attrs['stroke-width'], '0');
  assert.equal(line0.attrs['stroke-width'], '1.4');
  assert.ok(!g.classList.contains('is-active'));
  g.dispatchEvent(fakeEvent('pointerenter', { pointerType: 'mouse' }));
  assert.ok(g.classList.contains('is-active'));
  assert.equal(line0.attrs['stroke-width'], '1.8');
  g.dispatchEvent(fakeEvent('pointerleave', { pointerType: 'mouse' }));
  assert.ok(!g.classList.contains('is-active'));

  // Другой корпус / группа / общий план — выносок входов нет.
  campus.overview('atlas:38');
  assert.equal(byAttr(rootEl, 'data-entrance').length, 0);
  campus.selectBuilding('atlas:20', { focus: true, animate: false });
  assert.equal(byAttr(rootEl, 'data-entrance').length, 2);
  campus.selectBuilding('group:guk', { focus: true, animate: false });
  assert.equal(byAttr(rootEl, 'data-entrance').length, 0);
  campus.overview('atlas:20');
  assert.equal(byAttr(rootEl, 'data-entrance').length, 2, 'явный выбор УЛК через overview(id) — выноски на месте');
  campus.overview(null);
  assert.equal(byAttr(rootEl, 'data-entrance').length, 0);
});

test('2D 320/390: явный выбор УЛК показывает здание крупнее, оба входа и плашки — в безопасной зоне; fit/назад целы', async () => {
  installFakeDom();
  const { mountCampus } = await import('../public/js/campus.js');
  const data = {
    campus: readJson('public/data/campus.json'),
    site: readJson('public/data/site-layout.json'),
    osm: readJson('public/data/osm-context.json'),
    scene: readJson('public/data/campus-scene.json'),
  };
  const bboxWidth = 545.7 - 347.3; // ширина контура УЛК из site-layout (для оценки масштаба кадра)
  const cases = [
    { label: '390', w: 390, h: 391.44, insets: { top: 58, right: 8, bottom: 8, left: 8 }, minPx: 140 },
    { label: '320', w: 320, h: 269.92, insets: { top: 58, right: 8, bottom: 8, left: 8 }, minPx: 85 },
  ];
  for (const c of cases) {
    const rootEl = new FakeNode('div');
    rootEl.clientWidth = c.w; rootEl.clientHeight = c.h;
    const campus = mountCampus(rootEl, data, { getEntrances: () => ENTRANCES, onEntrance() {}, onSelect() {} });
    campus.setInsets(c.insets);
    const safe = {
      x0: c.insets.left + 6, y0: c.insets.top + 6,
      x1: c.w - c.insets.right - 6, y1: c.h - c.insets.bottom - 6,
    };

    // Явный выбор УЛК (как ?mode=campus&view=2d&building=atlas%3A20): камера — штатный focusCam, а не общий план.
    campus.overview('atlas:20');
    const groups = byAttr(rootEl, 'data-entrance');
    assert.equal(groups.length, 2, `${c.label}: оба входа`);
    const centers = groups.map((g) => {
      const id = g.attrs['data-entrance'];
      const decor = byAttr(rootEl, 'data-entrance-decor', id)[0];
      const halo = byClass(decor, 'cel-halo')[0];
      const hit = roundRect(byClass(g, 'cel-hit')[0].attrs);
      // Плашка и её hit-зона целиком в безопасной зоне (ниже controls, выше листа, не у краёв).
      assert.ok(hit.x >= safe.x0 && hit.x + hit.w <= safe.x1 && hit.y >= safe.y0 && hit.y + hit.h <= safe.y1,
        `${c.label}: плашка ${id} в безопасной зоне (${JSON.stringify(hit)}, safe ${JSON.stringify(safe)})`);
      return [Number(halo.attrs.cx), Number(halo.attrs.cy)];
    });
    for (const [x, y] of centers) {
      assert.ok(x >= safe.x0 && x <= safe.x1 && y >= safe.y0 && y <= safe.y1, `${c.label}: точка входа в безопасной зоне`);
    }
    // Плашки не перекрывают друг друга и название «УЛК».
    const frames = groups.map((g) => roundRect(byClass(g, 'cel-frame')[0].attrs));
    const ulkLabel = byClass(rootEl, 'campus-lbl')[0];
    assert.ok(ulkLabel && ulkLabel.attrs['data-ksel'] === 'atlas:20');
    const m = ulkLabel.attrs.transform.match(/translate\(([-\d.]+) ([-\d.]+)\)/);
    const urname = roundRect(ulkLabel.children.find((n) => n.tagName === 'rect').attrs);
    urname.x += Number(m[1]); urname.y += Number(m[2]);
    const rects = [...frames, urname];
    for (let i = 0; i < rects.length; i++) for (let j = i + 1; j < rects.length; j++) {
      const a = rects[i], b = rects[j];
      const overlap = !(a.x + a.w + 3 <= b.x || b.x + b.w + 3 <= a.x || a.y + a.h + 3 <= b.y || b.y + b.h + 3 <= a.y);
      assert.equal(overlap, false, `${c.label}: плашки не перекрываются`);
    }
    // Масштаб кадра: расстояние между входами задаёт k; здание УЛК заметно крупнее, чем в общем плане.
    const k = Math.hypot(centers[1][0] - centers[0][0], centers[1][1] - centers[0][1])
      / Math.hypot(ENTRANCES[1].campusPoint[0] - ENTRANCES[0].campusPoint[0], ENTRANCES[1].campusPoint[1] - ENTRANCES[0].campusPoint[1]);
    assert.ok(k * bboxWidth >= c.minPx, `${c.label}: УЛК крупнее (${Math.round(k * bboxWidth)} px)`);
    const sepFocus = Math.hypot(centers[1][0] - centers[0][0], centers[1][1] - centers[0][1]);

    // fit() по-прежнему возвращает общий план (выноски остаются у выбранного УЛК, но масштаб меньше).
    campus.fit(false);
    const fitGroups = byAttr(rootEl, 'data-entrance');
    assert.equal(fitGroups.length, 2, `${c.label}: fit не убирает выбранный УЛК и его входы`);
    const fitCenters = fitGroups.map((g) => {
      const decor = byAttr(rootEl, 'data-entrance-decor', g.attrs['data-entrance'])[0];
      const halo = byClass(decor, 'cel-halo')[0];
      return [Number(halo.attrs.cx), Number(halo.attrs.cy)];
    });
    const sepFit = Math.hypot(fitCenters[1][0] - fitCenters[0][0], fitCenters[1][1] - fitCenters[0][1]);
    assert.ok(sepFit < sepFocus * 0.65, `${c.label}: fit возвращает обзор (${sepFit.toFixed(1)} < ${sepFocus.toFixed(1)})`);

    // Назад/общий план: снятие выбора убирает выноски; повторный явный выбор снова фокусирует УЛК.
    campus.overview(null);
    assert.equal(byAttr(rootEl, 'data-entrance').length, 0, `${c.label}: в общем плане без выбора выносок нет`);
    campus.overview('atlas:20');
    const backGroups = byAttr(rootEl, 'data-entrance');
    assert.equal(backGroups.length, 2, `${c.label}: возврат к выбранному УЛК`);
    const backCenters = backGroups.map((g) => {
      const decor = byAttr(rootEl, 'data-entrance-decor', g.attrs['data-entrance'])[0];
      const halo = byClass(decor, 'cel-halo')[0];
      return [Number(halo.attrs.cx), Number(halo.attrs.cy)];
    });
    const sepBack = Math.hypot(backCenters[1][0] - backCenters[0][0], backCenters[1][1] - backCenters[0][1]);
    assert.ok(Math.abs(sepBack - sepFocus) < 0.1, `${c.label}: возврат к УЛК даёт тот же крупный кадр`);
  }
});
