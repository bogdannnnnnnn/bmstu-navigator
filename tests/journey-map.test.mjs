// Тесты SVG-рендерера карты пути (navigator/public/js/journey-map.js) и его чистой
// геометрии (journey-map-geometry.js). Запуск: node --test navigator/tests/journey-map.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  NEVER_LINE_KINDS,
  isNonGraphicKind,
  normalizeRotate,
  compositePartLayout,
  compositePointFromSheet,
  analyzeStepPath,
  planChevrons,
  findTunnelPath,
  northUvToStreet,
  streetToNorthUv,
  GUK_GATES,
  GUK_LANDMARKS,
  YARD_UV,
  resolveYardModel,
} from '../public/js/journey-map-geometry.js';
import { mountJourneyMap } from '../public/js/journey-map.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');

// ── Минимальный DOM-шим (без jsdom): только то, что использует journey-map.js ──
class FakeClassList {
  constructor(el) { this.el = el; }
  add(...cls) {
    const cur = new Set(String(this.el.className || '').split(/\s+/).filter(Boolean));
    for (const c of cls) cur.add(c);
    this.el.className = [...cur].join(' ');
  }
  remove(...cls) {
    const cur = new Set(String(this.el.className || '').split(/\s+/).filter(Boolean));
    for (const c of cls) cur.delete(c);
    this.el.className = [...cur].join(' ');
  }
  toggle(c, force) {
    const has = this.contains(c);
    const on = force === undefined ? !has : !!force;
    if (on) this.add(c); else this.remove(c);
    return on;
  }
  contains(c) { return String(this.el.className || '').split(/\s+/).includes(c); }
}

class FakeEl {
  constructor(tag, ns) {
    this.tagName = String(tag);
    this.namespace = ns || null;
    this.attributes = new Map();
    this.children = [];
    this.parentNode = null;
    this.style = {};
    this.classList = new FakeClassList(this);
    this.listeners = new Map();
    this._text = '';
    this._html = '';
    this.clientWidth = 0;
    this.clientHeight = 0;
    this._rect = null;
  }
  setAttribute(k, v) {
    if (v === undefined || v === null) return;
    this.attributes.set(k, String(v));
    if (k === 'style') this.style.cssText = String(v);
  }
  getAttribute(k) { return this.attributes.has(k) ? this.attributes.get(k) : null; }
  hasAttribute(k) { return this.attributes.has(k); }
  removeAttribute(k) { this.attributes.delete(k); }
  appendChild(ch) { ch.parentNode = this; this.children.push(ch); return ch; }
  insertBefore(ch, ref) {
    const i = this.children.indexOf(ref);
    ch.parentNode = this;
    if (i < 0) this.children.push(ch); else this.children.splice(i, 0, ch);
    return ch;
  }
  removeChild(ch) {
    const i = this.children.indexOf(ch);
    if (i >= 0) this.children.splice(i, 1);
    ch.parentNode = null;
    return ch;
  }
  addEventListener(t, fn) {
    if (!this.listeners.has(t)) this.listeners.set(t, []);
    this.listeners.get(t).push(fn);
  }
  removeEventListener(t, fn) {
    const arr = this.listeners.get(t);
    if (!arr) return;
    const i = arr.indexOf(fn);
    if (i >= 0) arr.splice(i, 1);
  }
  dispatch(t, ev) {
    for (const fn of this.listeners.get(t) || []) fn(ev);
  }
  set innerHTML(v) {
    if (v === '') {
      for (const c of this.children) c.parentNode = null;
      this.children = [];
      this._text = '';
    }
    this._html = String(v);
  }
  get innerHTML() { return this._html; }
  set textContent(v) { this._text = String(v); this.children.forEach((c) => { c.parentNode = null; }); this.children = []; }
  get textContent() { return this._text + this.children.map((c) => c.textContent).join(''); }
  get childNodes() { return this.children; }
  get firstChild() { return this.children[0] || null; }
  set className(v) { this.attributes.set('class', String(v)); }
  get className() { return this.attributes.get('class') || ''; }
  setPointerCapture() {}
  releasePointerCapture() {}
  getBoundingClientRect() {
    if (this._rect) return { ...this._rect };
    return { left: 0, top: 0, width: this.clientWidth || 0, height: this.clientHeight || 0 };
  }
}

function installDom() {
  const doc = {
    createElement(tag) { return new FakeEl(tag); },
    createElementNS(ns, tag) { return new FakeEl(tag, ns); },
  };
  globalThis.document = doc;
  globalThis.window = {
    matchMedia: () => ({ matches: true }),
    addEventListener() {},
    removeEventListener() {},
  };
  globalThis.requestAnimationFrame = () => 1;
  globalThis.cancelAnimationFrame = () => {};
}

function mountWith(opts = {}, size = { w: 1200, h: 700 }) {
  installDom();
  const container = new FakeEl('div');
  container.clientWidth = size.w;
  container.clientHeight = size.h;
  const map = mountJourneyMap(container, {
    reducedMotion: () => true,
    fetch: false,
    ...opts,
  });
  return { container, map };
}

function walk(node, fn, out = []) {
  if (!node) return out;
  if (fn(node)) out.push(node);
  for (const c of node.children || []) walk(c, fn, out);
  return out;
}

function byClass(rootEl, cls) {
  return walk(rootEl, (n) => String(n.className || '').split(/\s+/).includes(cls));
}

function rootOf(container) {
  return container.children[0];
}

function parseTranslate(el) {
  const m = String(el.getAttribute('transform') || '').match(/translate\(([-0-9.eE]+)\s+([-0-9.eE]+)\)(?:\s+rotate\(([-0-9.eE]+)\))?/);
  if (!m) return null;
  return { x: Number(m[1]), y: Number(m[2]), ang: m[3] !== undefined ? Number(m[3]) : null };
}

function chevronsOf(container) {
  return byClass(rootOf(container), 'jmap-chevron').map((el) => parseTranslate(el));
}

function attrNum(el, name) {
  return Number(el.getAttribute(name));
}

function dPoints(d) {
  const pts = [];
  const re = /[-+]?\d*\.?\d+(?:e[-+]?\d+)?/gi;
  const nums = String(d).match(re) || [];
  for (let i = 0; i + 1 < nums.length; i += 2) pts.push([Number(nums[i]), Number(nums[i + 1])]);
  return pts;
}

// ── Справочник листов для синтетических тестов ──────────────────────────────
const A = {
  buildings: [
    { id: 19, name: 'Высотка', levels: [{ id: 78, label: '4', w: 1000, h: 1000 }] },
    { id: 22, name: 'Южное крыло', levels: [{ id: 121, label: '4', w: 500, h: 400 }, { id: 118, label: '1', w: 1000, h: 800 }] },
    { id: 21, name: 'Северное крыло', levels: [{ id: 106, label: '2', w: 500, h: 500 }, { id: 109, label: '1', w: 1000, h: 800 }] },
    { id: 15, name: 'Дворец', levels: [{ id: 62, label: '1', w: 1000, h: 500 }] },
    { id: 17, name: 'Клуб', levels: [{ id: 66, label: '1', w: 800, h: 400 }] },
  ],
};
const ANCHORS = { left: [100, 500], right: [900, 500] };

// Классическая 3-частная склейка (без rotate)
const COMP3 = {
  id: 9104, floor: 4, label: '4 этаж · 3 части', w: 3000, h: 1100,
  parts: [
    { role: 'south', title: 'Южное крыло', level: 121, scale: 2, offset: [0, 100] },
    { role: 'tower', title: 'Высотка', level: 78, scale: 1, offset: [1000, 100] },
    { role: 'north', title: 'Северное крыло', level: 106, scale: 2, offset: [2000, 100] },
  ],
};
// 5-частная склейка: старые три + дворец (180°) и клуб (270°); w/h не заданы — считаем сами
const COMP5 = {
  id: 9201, floor: 1, label: '1 этаж · 5 частей',
  parts: [
    { role: 'south', title: 'Южное крыло', level: 118, scale: 1.5, offset: [0, 600] },
    { role: 'tower', title: 'Высотка', level: 78, scale: 1, offset: [1500, 600] },
    { role: 'north', title: 'Северное крыло', level: 109, scale: 1, offset: [2400, 600] },
    { role: 'palace', title: 'Слободской дворец', level: 62, scale: 2, rotate: 180, offset: [100, 0] },
    { role: 'club', title: 'Дом физики · Клубный корпус', level: 66, scale: 1.5, rotate: 270, offset: [3300, 1100] },
  ],
};

// Синтетическая уличная сеть с переходом под Госпитальным
const STREET_DOC = {
  nodes: [
    { id: 'e:0:tunnel_w', kind: 'entrance', point: [274, -552.5] },
    { id: 'j:a', kind: 'junction', point: [276.2, -550.3] },
    { id: 'j:b', kind: 'junction', point: [284.6, -541.6] },
    { id: 'j:c', kind: 'junction', point: [322.2, -541] },
    { id: 'e:0:tunnel_e', kind: 'entrance', point: [322.2, -541] },
    { id: 'x', kind: 'junction', point: [0, 0] },
    { id: 'y', kind: 'junction', point: [100, 0] },
  ],
  edges: [
    { a: 'e:0:tunnel_w', b: 'j:a', kind: 'street' },
    { a: 'j:a', b: 'j:b', kind: 'street' },
    { a: 'j:b', b: 'j:c', kind: 'street' },
    { a: 'j:c', b: 'e:0:tunnel_e', kind: 'street' },
  ],
};
// Отдельный документ с меткой way id на ребре (приоритет у рёбер с меткой)
const WAY_DOC = {
  nodes: STREET_DOC.nodes,
  edges: [
    { a: 'e:0:tunnel_w', b: 'j:a', kind: 'street' },
    { a: 'x', b: 'y', kind: 'street', wayId: 316603147 },
  ],
};
// Синтетический слой access: точки КПП и рёбра zone:"yard"
const ACCESS_DOC = {
  nodes: [
    { id: 'gate:1', kind: 'poi', label: 'КПП №1', point: [-65.03, -91.03] },
    { id: 'gate:2', kind: 'poi', label: 'КПП №2', point: [-113.97, 38.75] },
    { id: 'gate:portal', kind: 'poi', label: 'Портал', point: [51.82, 27.34] },
    { id: 'poi:0:monument', kind: 'poi', label: 'Памятник во дворе ГУК', point: [-65.44, -13.46] },
    { id: 'poi:0:fountain', kind: 'poi', label: 'Фонтан во дворе ГУК', point: [-79.14, -18.9] },
    { id: 'j:y1', kind: 'junction', point: [-55.44, -87.42] },
    { id: 'j:y2', kind: 'junction', point: [-65.44, -13.46] },
  ],
  edges: [
    { a: 'gate:1', b: 'j:y1', kind: 'street', zone: 'yard' },
    { a: 'j:y1', b: 'j:y2', kind: 'street', zone: 'yard', via: [[-70, -55], [-75, -30]] },
  ],
};
const SITE = {
  buildings: [
    { atlasId: 15, group: 'guk', name: 'Слободской дворец', outer: [[-70, 88], [-129, 90], [-119, 64], [-55, 5], [-29, -26], [-14, -104], [4, -117], [-7, 0]], holes: null, archive: false },
    { atlasId: 19, group: 'guk', name: 'Высотка', outer: [[59, 8], [44, 46], [19, 36], [35, -1]], holes: null, archive: false },
    { atlasId: 20, group: null, name: 'УЛК', outer: [[410, -508], [347, -557], [503, -704], [545, -701]], holes: null, archive: false },
  ],
};

// ═════════════════════════════ Чистая геометрия ═════════════════════════════

test('geometry: неграфические шаги — никогда линия (guide/gap/stairs/lift/exit/stop)', () => {
  for (const k of ['guide', 'gap', 'stairs', 'lift', 'exit', 'stop']) {
    assert.equal(isNonGraphicKind(k), true, k);
    assert.ok(NEVER_LINE_KINDS.has(k));
  }
  for (const k of ['walk', 'street', 'yard', 'gate', undefined, '']) assert.equal(isNonGraphicKind(k), false, String(k));
});

test('geometry: северная схема → улица; КПП, портал, памятник, фонтан из контракта', () => {
  const g1 = northUvToStreet(821, 248);
  const g2 = northUvToStreet(266, 248);
  assert.ok(Math.abs(g1[0] - (-65.03)) < 0.05 && Math.abs(g1[1] - (-91.03)) < 0.05, JSON.stringify(g1));
  assert.ok(Math.abs(g2[0] - (-113.97)) < 0.05 && Math.abs(g2[1] - 38.75) < 0.05, JSON.stringify(g2));
  // обратное преобразование
  const uv = streetToNorthUv(...g1);
  assert.ok(Math.abs(uv[0] - 821) < 1e-6 && Math.abs(uv[1] - 248) < 1e-6);
  // портал — точные координаты контракта, не нумеруется
  assert.deepEqual(GUK_GATES.map((g) => g.id), ['gate:1', 'gate:2', 'gate:portal']);
  assert.deepEqual(GUK_GATES.map((g) => g.label), ['КПП №1', 'КПП №2', 'Портал']);
  assert.deepEqual(GUK_GATES[2].point, [51.82, 27.34]);
  // памятник и фонтан
  const mon = GUK_LANDMARKS.monument.point;
  const fon = GUK_LANDMARKS.fountain.point;
  assert.ok(Math.abs(mon[0] - (-65.44)) < 0.05 && Math.abs(mon[1] - (-13.46)) < 0.05);
  assert.ok(Math.abs(fon[0] - (-79.14)) < 0.05 && Math.abs(fon[1] - (-18.9)) < 0.05);
  // фонтан выше памятника по v (v фонтана 297 < v памятника 356) — дорожка к памятнику идёт ниже фонтана
  const path1 = resolveYardModel(null).paths.gate1.map((p) => streetToNorthUv(p[0], p[1]));
  const afterFountain = path1.filter((p) => p[0] > 560 && p[0] < 660);
  assert.ok(afterFountain.length > 0 && afterFountain.every((p) => p[1] > YARD_UV.fountain[1]), 'дорожка к памятнику обходит фонтан снизу');
});

test('geometry: resolveYardModel использует access (точки КПП, ориентиры, рёбра zone:"yard")', () => {
  const base = resolveYardModel(null);
  assert.equal(base.source, 'contract');
  assert.equal(base.accessPaths.length, 0);
  assert.ok(base.paths.gate1.length >= 2 && base.paths.doorRight.length >= 2);
  const withAccess = resolveYardModel(ACCESS_DOC);
  assert.equal(withAccess.source, 'access+contract');
  assert.equal(withAccess.accessPaths.length, 2);
  assert.deepEqual(withAccess.accessPaths[1][0], [-55.44, -87.42]);
  assert.ok(withAccess.accessPaths[1].length >= 4, 'via-точки ребра сохранены');
  assert.deepEqual(withAccess.landmarks.monument.point, [-65.44, -13.46]);
  assert.equal(withAccess.landmarks.monument.label, 'Памятник');
});

test('geometry: поворот частей склейки (90/180/270 CW), offset после поворота, scale', () => {
  assert.equal(normalizeRotate(90), 90);
  assert.equal(normalizeRotate('270'), 270);
  assert.equal(normalizeRotate(-90), 270);
  assert.equal(normalizeRotate(360), 0);
  assert.equal(normalizeRotate(null), 0);
  const dims = { w: 1000, h: 600 };
  const lay90 = compositePartLayout({ scale: 1.5, rotate: 90, offset: [100, 200] }, dims);
  assert.equal(lay90.rotW, 900);
  assert.equal(lay90.rotH, 1500);
  assert.equal(lay90.cx, 100 + 450);
  assert.equal(lay90.cy, 200 + 750);
  const pt90 = (p) => compositePointFromSheet(p, { scale: 1.5, rotate: 90, offset: [100, 200] }, dims).map((v) => +v.toFixed(3));
  assert.deepEqual(pt90([0, 0]), [1000, 200]); // левый верх исходного → правый верх повёрнутого
  assert.deepEqual(pt90([1000, 0]), [1000, 1700]);
  assert.deepEqual(pt90([0, 600]), [100, 200]);
  const pt180 = (p) => compositePointFromSheet(p, { scale: 1, rotate: 180, offset: [50, 0] }, dims).map((v) => +v.toFixed(3));
  assert.deepEqual(pt180([0, 0]), [1050, 600]);
  assert.deepEqual(pt180([1000, 600]), [50, 0]);
  const pt270 = (p) => compositePointFromSheet(p, { scale: 2, rotate: 270, offset: [300, 400] }, dims).map((v) => +v.toFixed(3));
  assert.deepEqual(pt270([0, 0]), [300, 2400]);
  assert.deepEqual(pt270([1000, 0]), [300, 400]);
  assert.deepEqual(pt270([0, 600]), [1500, 2400]);
});

test('geometry: analyzeStepPath — обрезка под пинами зависит от k, пунктир по тоннелю', () => {
  const line = [[0, 0], [400, 0]];
  const a1 = analyzeStepPath(line, { k: 1, trimStartPx: 12, trimEndPx: 14.5 });
  assert.equal(a1.solid.length, 1);
  assert.equal(a1.dashed.length, 0);
  assert.ok(Math.abs(a1.visiblePx - (400 - 12 - 14.5)) < 1e-6);
  assert.deepEqual(a1.solid[0][0].map((v) => +v.toFixed(3)), [12, 0]);
  assert.deepEqual(a1.solid[0][1].map((v) => +v.toFixed(3)), [385.5, 0]);
  // при зуме x2 отсечка в мировых единицах вдвое меньше, в экранных px — та же
  const a2 = analyzeStepPath(line, { k: 2, trimStartPx: 12, trimEndPx: 14.5 });
  assert.ok(Math.abs(a2.solid[0][0][0] * 2 - 12) < 1e-6);
  assert.ok(Math.abs((400 - a2.solid[0][1][0]) * 2 - 14.5) < 1e-6);
  assert.ok(Math.abs(a1.visiblePx - (400 - 12 - 14.5)) < 1e-6, 'видимая длина = длина − отсечки, экранные px');
  assert.ok(Math.abs(a2.visiblePx - (800 - 12 - 14.5)) < 1e-6, 'при зуме x2 экранная длина растёт, отсечки те же 12/14.5 px');
  // слишком короткий шаг — линии нет (пины перекрываются)
  const tiny = analyzeStepPath([[0, 0], [10, 0]], { k: 1, trimStartPx: 12, trimEndPx: 14.5 });
  assert.equal(tiny.solid.length, 0);
  assert.equal(tiny.visiblePx, 0);
  // тоннель: средний участок уходит в dashed, до и после — solid
  const tunnel = [[20, 0], [60, 0]];
  const pts = [[0, 0], [20, 0], [60, 0], [100, 0]];
  const at = analyzeStepPath(pts, { k: 1, tunnel });
  assert.equal(at.dashed.length, 1);
  assert.deepEqual(at.dashed[0][0], [20, 0]);
  assert.deepEqual(at.dashed[0][at.dashed[0].length - 1], [60, 0]);
  assert.ok(at.solid.length === 2);
  assert.deepEqual(at.solid[0][at.solid[0].length - 1], [20, 0]);
  assert.deepEqual(at.solid[1][0], [60, 0]);
  // с обрезкой под пинами пунктир остаётся внутри видимого окна
  const atTrim = analyzeStepPath([[20, 0], [60, 0]], { k: 1, tunnel, trimStartPx: 5, trimEndPx: 5 });
  assert.equal(atTrim.dashed.length, 1);
  assert.deepEqual(atTrim.dashed[0][0], [25, 0]);
  assert.deepEqual(atTrim.dashed[0][1], [55, 0]);
  assert.equal(atTrim.solid.length, 0);
});

test('geometry: findTunnelPath — метка way id и путь между устьями e:0:tunnel_w/e', () => {
  const byBfs = findTunnelPath(STREET_DOC);
  assert.equal(byBfs.length, 4);
  assert.deepEqual(byBfs[0], [274, -552.5]);
  assert.deepEqual(byBfs[byBfs.length - 1], [322.2, -541]);
  const byWay = findTunnelPath(WAY_DOC);
  // рёбра с меткой way имеют приоритет: цепочка x—y
  assert.equal(byWay.length, 2);
  assert.deepEqual(byWay[0], [0, 0]);
  assert.deepEqual(byWay[1], [100, 0]);
  // без тоннеля — null
  assert.equal(findTunnelPath({ nodes: [{ id: 'a', point: [0, 0] }], edges: [] }), null);
});

test('geometry: planChevrons — шаг 52–68 px, после поворотов, короткие отрезки, обратный путь, пины', () => {
  const gapsOf = (list, k) => {
    const out = [];
    for (let i = 1; i < list.length; i++) out.push(Math.hypot(list[i].x - list[i - 1].x, list[i].y - list[i - 1].y) * k);
    return out;
  };
  // прямая: все промежутки 52–68 px при любом масштабе
  for (const k of [0.5, 1, 2, 3.7]) {
    const pts = [[0, 0], [400, 0]];
    const list = planChevrons(pts, { k });
    assert.ok(list.length >= 3, `k=${k}`);
    const gaps = gapsOf(list, k);
    for (const g of gaps) assert.ok(g >= 52 - 1e-6 && g <= 68 + 1e-6, `k=${k} gap=${g}`);
  }
  // свойство по длинам прямой: >=22 px — хотя бы один, <22 — ни одного
  for (let L = 10; L <= 420; L += 7) {
    const list = planChevrons([[0, 0], [L, 0]], { k: 1 });
    if (L < 22) {
      assert.equal(list.length, 0, `L=${L}`);
      continue;
    }
    assert.ok(list.length >= 1, `L=${L} должен получить стрелку`);
    for (const c of list) assert.ok(c.ang === 0 || Math.abs(c.ang) < 1e-9);
    if (list.length === 1) {
      assert.ok(Math.abs(list[0].sPx - L / 2) < 1e-6, `L=${L}: одна в центре`);
    } else {
      const gaps = gapsOf(list, 1);
      for (const g of gaps) assert.ok(g >= 52 - 1e-6 && g <= 68 + 1e-6, `L=${L} gap=${g}`);
    }
  }
  // L-поворот: стрелка после поворота и шаг через поворот 52–68
  const L = [[0, 0], [300, 0], [300, 300]];
  const listL = planChevrons(L, { k: 1 });
  const onFirst = listL.filter((c) => Math.abs(c.ang) < 1e-9);
  const onSecond = listL.filter((c) => Math.abs(c.ang - Math.PI / 2) < 1e-9);
  assert.ok(onFirst.length > 0 && onSecond.length > 0);
  const firstAfterTurn = onSecond[0];
  assert.ok(firstAfterTurn.sPx - 300 <= 34 + 1e-6, 'стрелка сразу после поворота');
  assert.ok(firstAfterTurn.sPx - 300 >= 26 - 1e-6);
  const lastBeforeTurn = onFirst[onFirst.length - 1];
  assert.ok(lastBeforeTurn.sPx <= 300 - 26 + 1e-6, 'последняя до поворота не вплотную');
  const crossGap = (300 - lastBeforeTurn.sPx) + (firstAfterTurn.sPx - 300);
  assert.ok(crossGap >= 52 - 1e-6 && crossGap <= 68 + 1e-6, `crossGap=${crossGap}`);
  // короткий отрезок 40 px между поворотами — ровно одна стрелка в центре
  const short40 = planChevrons([[0, 0], [300, 0], [300, 40], [600, 40]], { k: 1 });
  const mid = short40.filter((c) => Math.abs(c.ang - Math.PI / 2) < 1e-9);
  assert.equal(mid.length, 1);
  assert.ok(Math.abs(mid[0].sPx - (300 + 20)) < 1e-6);
  // совсем короткий 18 px — стрелки нет
  const short18 = planChevrons([[0, 0], [300, 0], [300, 18], [600, 18]], { k: 1 });
  assert.equal(short18.filter((c) => Math.abs(c.ang - Math.PI / 2) < 1e-9).length, 0);
  // обратный путь: направление по порядку точек start→end
  const rev = [[300, 300], [300, 0], [0, 0]];
  const listR = planChevrons(rev, { k: 1 });
  const r1 = listR.filter((c) => Math.abs(c.ang + Math.PI / 2) < 1e-9); // вверх (-90°)
  const r2 = listR.filter((c) => Math.abs(Math.abs(c.ang) - Math.PI) < 1e-9); // влево (180°)
  assert.ok(r1.length > 0 && r2.length > 0, 'разметка обратного пути следует start→end');
  // пины: под стартом и финишем стрелок нет
  const pinned = planChevrons(L, { k: 1, markers: [{ x: 0, y: 0, r: 40 }, { x: 300, y: 300, r: 40 }] });
  for (const c of pinned) {
    assert.ok(Math.hypot(c.x - 0, c.y - 0) >= 40 - 1e-6, 'не под стартовым пином');
    assert.ok(Math.hypot(c.x - 300, c.y - 300) >= 40 - 1e-6, 'не под финишным пином');
  }
});

// ═════════════════════════════ DOM: линия, шевроны, склейки, двор ═════════════════════════════

test('DOM: линия — белый кант 9px + синий трек 6px (не зависят от масштаба), без mid-маркеров', () => {
  const { container, map } = mountWith({ atlas: { index: A } });
  map.show({
    level: 78,
    activeStep: 0,
    steps: [{ kind: 'walk', level: 78, points: [[100, 900], [100, 600], [800, 600], [800, 300]], from: 'a', to: 'b' }],
  });
  const rootEl = rootOf(container);
  const halo = byClass(rootEl, 'jmap-step-halo').find((e) => e.classList.contains('is-active'));
  const line = byClass(rootEl, 'jmap-step-line').find((e) => e.classList.contains('is-active'));
  assert.ok(halo && line);
  assert.equal(halo.getAttribute('stroke'), '#FFFFFF');
  assert.equal(halo.getAttribute('stroke-width'), '9');
  assert.equal(halo.getAttribute('vector-effect'), 'non-scaling-stroke');
  assert.equal(line.getAttribute('stroke'), '#255FF5');
  assert.equal(line.getAttribute('stroke-width'), '6');
  assert.equal(line.getAttribute('vector-effect'), 'non-scaling-stroke');
  assert.equal(line.getAttribute('stroke-linecap'), 'round');
  // mid-маркеров нет, только start/end
  const markers = byClass(rootEl, 'jmap-marker').map((m) => m.getAttribute('data-marker'));
  assert.deepEqual(markers, ['start', 'end']);
  // после зума толщины не меняются (non-scaling-stroke), число шевронов растёт
  const n0 = chevronsOf(container).length;
  const k0 = map.getState().k;
  map.zoomBy(2);
  assert.ok(Math.abs(map.getState().k - k0 * 2) < 1e-6);
  const halo2 = byClass(rootOf(container), 'jmap-step-halo').find((e) => e.classList.contains('is-active'));
  const line2 = byClass(rootOf(container), 'jmap-step-line').find((e) => e.classList.contains('is-active'));
  assert.equal(halo2.getAttribute('stroke-width'), '9');
  assert.equal(line2.getAttribute('stroke-width'), '6');
  assert.ok(chevronsOf(container).length > n0, 'на увеличении стрелок больше');
});

test('DOM: стрелки — синие треугольники с белой обводкой; после поворотов; не под пинами; обратный путь', () => {
  const { container, map } = mountWith({ atlas: { index: A } });
  const pts = [[100, 900], [100, 600], [800, 600], [800, 300]];
  map.show({ level: 78, activeStep: 0, steps: [{ kind: 'walk', level: 78, points: pts, from: 'a', to: 'b' }] });
  const rootEl = rootOf(container);
  const shapes = byClass(rootEl, 'jmap-chevron-shape');
  assert.ok(shapes.length >= 5);
  for (const s of shapes) {
    assert.equal(s.getAttribute('fill'), '#255FF5');
    assert.equal(s.getAttribute('stroke'), '#FFFFFF');
    assert.match(s.getAttribute('d'), /Z$/);
    assert.equal(s.getAttribute('stroke-linejoin'), 'round');
  }
  const chev = chevronsOf(container);
  const chevEls = byClass(rootEl, 'jmap-chevron');
  for (const el of chevEls) assert.equal(el.getAttribute('data-chevron-style'), 'triangle');
  const k = map.getState().k;
  // направления: вверх (-90), вправо (0), снова вверх (-90)
  const angs = chev.map((c) => Math.round(c.ang));
  assert.ok(angs.includes(-90) && angs.includes(0));
  // после каждого поворота есть стрелка нового направления
  const idxTurn1 = chev.findIndex((c) => Math.abs(c.ang) < 1);
  assert.ok(idxTurn1 > 0 && Math.abs(chev[idxTurn1].ang) < 1);
  const afterTurn2 = chev.slice(idxTurn1).find((c) => Math.abs(c.ang + 90) < 1);
  assert.ok(afterTurn2, 'после второго поворота стрелка снова вверх');
  // стрелок под пинами нет: центры не ближе радиуса отсечки
  const start = pts[0];
  const end = pts[pts.length - 1];
  for (const c of chev) {
    const dStart = Math.hypot(c.x - start[0], c.y - start[1]) * k;
    const dEnd = Math.hypot(c.x - end[0], c.y - end[1]) * k;
    assert.ok(dStart >= 12 - 1e-6, `chevron под стартовым пином: ${dStart}`);
    assert.ok(dEnd >= 14.5 - 1e-6, `chevron под финишным пином: ${dEnd}`);
  }
  // обратный маршрут: те же точки в обратном порядке → углы противоположны
  map.show({ level: 78, activeStep: 0, steps: [{ kind: 'walk', level: 78, points: pts.slice().reverse(), from: 'b', to: 'a' }] });
  const rev = chevronsOf(container).map((c) => Math.round(c.ang));
  assert.ok(rev.includes(90) && rev.some((a) => Math.abs(Math.abs(a) - 180) < 1), `обратный путь: ${rev}`);
  assert.ok(!rev.includes(0), 'на обратном пути нет стрелок вправо');
});

test('DOM: короткий отрезок >=22px получает одну стрелку; <22px — ни одной', () => {
  const { container, map } = mountWith({ atlas: { index: A } });
  // при fit k≈1.62 короткая ножка 20 world ≈ 32.4 px (>=22), 12 world ≈ 19.4 px (<22)
  const long = [[100, 100], [300, 100], [300, 120], [700, 120]];
  map.show({ level: 78, activeStep: 0, steps: [{ kind: 'walk', level: 78, points: long, from: 'a', to: 'b' }] });
  let chev = chevronsOf(container);
  const mid = chev.filter((c) => Math.abs(c.ang - 90) < 1e-6 || Math.abs(c.ang + 90) < 1e-6);
  assert.equal(mid.length, 1, 'одна стрелка на коротком отрезке');
  const short = [[100, 100], [300, 100], [300, 112], [700, 112]];
  map.show({ level: 78, activeStep: 0, steps: [{ kind: 'walk', level: 78, points: short, from: 'a', to: 'b' }] });
  chev = chevronsOf(container);
  const mid2 = chev.filter((c) => Math.abs(Math.abs(c.ang) - 90) < 1e-6);
  assert.equal(mid2.length, 0, 'на отрезке <22px стрелки нет');
  assert.ok(chev.length >= 2, 'на длинных участках стрелки остались');
});

test('DOM: точки отсечки обновляются при зуме и совпадают с пинами на плане', () => {
  const { container, map } = mountWith({ atlas: { index: A } });
  const pts = [[100, 900], [100, 600], [800, 600], [800, 300]];
  map.show({ level: 78, activeStep: 0, steps: [{ kind: 'walk', level: 78, points: pts, from: 'a', to: 'b' }] });
  const dOf = () => byClass(rootOf(container), 'jmap-step-line').find((e) => e.classList.contains('is-active')).getAttribute('d');
  const k1 = map.getState().k;
  const p1 = dPoints(dOf());
  const first1 = p1[0];
  const last1 = p1[p1.length - 1];
  assert.ok(Math.abs((first1[1] - 900) * k1 + 12) < 0.05, 'старт обрезан на 12 экранных px');
  assert.ok(Math.abs((300 - last1[1]) * k1 + 14.5) < 0.05, 'финиш обрезан на 14.5 экранных px');
  const before = dOf();
  map.zoomBy(1.8);
  const k2 = map.getState().k;
  const p2 = dPoints(dOf());
  assert.notEqual(dOf(), before, 'd пересчитан при смене масштаба');
  const first2 = p2[0];
  const last2 = p2[p2.length - 1];
  assert.ok(Math.abs((first2[1] - 900) * k2 + 12) < 0.05, 'после зума отсечка снова 12 px от пина');
  assert.ok(Math.abs((300 - last2[1]) * k2 + 14.5) < 0.05, 'после зума отсечка снова 14.5 px от пина');
  // линия и пин в одной мировой системе: экранные координаты пина и конца линии сходятся
  const markerStart = parseTranslate(byClass(rootOf(container), 'jmap-marker').find((m) => m.getAttribute('data-marker') === 'start'));
  assert.ok(Math.abs(markerStart.x - 100) < 1e-6 && Math.abs(markerStart.y - 900) < 1e-6);
});

test('DOM: guide/gap/exit/stairs никогда не рисуют линию (даже если точек несколько)', () => {
  for (const kind of ['guide', 'gap', 'exit', 'stairs']) {
    const { container, map } = mountWith({ atlas: { index: A } });
    map.show({
      level: 78,
      activeStep: 0,
      steps: [{ kind, level: 78, points: [[100, 100], [500, 500], [900, 900]], from: 'a', to: 'b' }],
    });
    const rootEl = rootOf(container);
    assert.equal(byClass(rootEl, 'jmap-step-line').length, 0, `${kind}: линия не рисуется`);
    assert.equal(byClass(rootEl, 'jmap-step-halo').length, 0);
    assert.equal(byClass(rootEl, 'jmap-chevron').length, 0);
    const markers = byClass(rootEl, 'jmap-marker');
    assert.equal(markers.length, 1, kind);
    assert.equal(markers[0].getAttribute('data-marker'), kind === 'gap' ? 'gap' : 'kind');
    assert.equal(markers[0].getAttribute('data-kind'), kind);
    // маркер — в точке прибытия (последняя точка), а не в начале
    const tr = parseTranslate(markers[0]);
    assert.deepEqual([tr.x, tr.y], [900, 900]);
  }
});

test('DOM: склейка с поворотами — X-clip первых трёх, свой clip новых, multiply, имена, рамка ceil', () => {
  const { container, map } = mountWith({
    atlas: { index: A },
    composites: { byId: new Map([[COMP5.id, COMP5]]), list: [COMP5], anchors: ANCHORS },
  });
  map.show({ level: COMP5.id, steps: [], activeStep: -1 });
  const rootEl = rootOf(container);
  const st = map.getState();
  assert.equal(st.level, COMP5.id);
  // рамка посчитана по повёрнутым габаритам: max right = 3300+600=3900, max bottom = 1100+1200=2300
  const info = map.getState();
  assert.ok(info);
  const bg = byClass(rootEl, 'jmap-sheet-bg')[0];
  assert.equal(bg.getAttribute('width'), '3900');
  assert.equal(bg.getAttribute('height'), '2300');
  // подпись из composites
  const badge = byClass(rootEl, 'jmap-badge')[0];
  assert.equal(badge.textContent, '1 этаж · 5 частей');
  // 5 частей, повороты
  const parts = byClass(rootEl, 'jmap-part');
  assert.equal(parts.length, 5);
  assert.deepEqual(parts.map((p) => p.getAttribute('data-level')), ['118', '78', '109', '62', '66']);
  assert.deepEqual(parts.map((p) => p.getAttribute('data-part-rotate')), ['0', '0', '0', '180', '270']);
  assert.deepEqual(parts.map((p) => p.getAttribute('data-part-title')),
    ['Южное крыло', 'Высотка', 'Северное крыло', 'Слободской дворец', 'Дом физики · Клубный корпус']);
  // первые три — старые X-швы, новые — собственный clip
  const clipIds = byClass(rootEl, 'jmap-part').map((p) => String(p.getAttribute('clip-path') || ''));
  assert.match(clipIds[0], /-clip-south\)$/);
  assert.match(clipIds[1], /-clip-tower\)$/);
  assert.match(clipIds[2], /-clip-north\)$/);
  assert.match(clipIds[3], /-pclip-3\)$/);
  assert.match(clipIds[4], /-pclip-4\)$/);
  // clipPath для трёх старых секций всё ещё по X-швам XL=1600, XR=2400
  const clips = walk(rootEl, (n) => n.tagName === 'clipPath');
  assert.equal(clips.length, 5);
  const cpTower = clips.find((c) => /-clip-tower$/.test(c.getAttribute('id')));
  assert.equal(cpTower.children[0].getAttribute('x'), '1600.00');
  assert.equal(cpTower.children[0].getAttribute('width'), '800.00');
  // поворот и transform картинок
  const imgs = byClass(rootEl, 'jmap-part-img');
  assert.match(imgs[3].getAttribute('transform'), /rotate\(180\)/);
  assert.match(imgs[4].getAttribute('transform'), /rotate\(270\)/);
  assert.equal(imgs[4].getAttribute('data-part-rotate'), '270');
  // multiply в изолированной группе, белый лист под ней
  const partsG = byClass(rootEl, 'jmap-parts')[0];
  const paper = byClass(rootEl, 'jmap-paper')[0];
  assert.match(partsG.getAttribute('style'), /mix-blend-mode\s*:\s*multiply/);
  assert.match(partsG.getAttribute('style'), /isolation\s*:\s*isolate/);
  assert.match(paper.getAttribute('style'), /isolation\s*:\s*isolate/);
  assert.ok(paper.children.includes(partsG), 'группа планов внутри изолированного листа');
  assert.ok(partsG.children.includes(byClass(rootEl, 'jmap-sheet-bg')[0]) === false);
});

test('DOM: 4- и 5-частные этажи — подпись из composites, без старой «3 секции»', () => {
  // синтетика без label: нейтральный этаж, без «3 секции»
  const comp4 = {
    id: 9202, floor: 4, parts: [
      { role: 'south', level: 118, scale: 1, offset: [0, 100] },
      { role: 'tower', level: 78, scale: 1, offset: [1000, 100] },
      { role: 'north', level: 109, scale: 1, offset: [2000, 100] },
      { role: 'club', level: 66, scale: 1.5, rotate: 270, offset: [3200, 200] },
    ],
  };
  const { container, map } = mountWith({
    atlas: { index: A },
    composites: { byId: new Map([[comp4.id, comp4]]), list: [comp4], anchors: ANCHORS },
  });
  map.show({ level: comp4.id, steps: [], activeStep: -1 });
  const badge = byClass(rootOf(container), 'jmap-badge')[0].textContent;
  assert.equal(badge, '4 этаж');
  assert.ok(!/3\s*секц/i.test(badge));
  // реальные composites.json: 1–3 этажи — 5 частей, 4–5 — 4 части
  const realComp = JSON.parse(fs.readFileSync(path.join(root, 'public/data/composites.json'), 'utf8'));
  const realAtlas = JSON.parse(fs.readFileSync(path.join(root, 'public/atlas/index.json'), 'utf8'));
  const byId = new Map(realComp.composites.map((c) => [Number(c.id), c]));
  const real = mountWith({
    atlas: { index: realAtlas },
    composites: { byId, list: realComp.composites, anchors: realComp.anchors },
  });
  const expect = { 9101: [5, '1 этаж · 5 частей'], 9102: [5, '2 этаж · 5 частей'], 9103: [5, '3 этаж · 5 частей'], 9104: [4, '4 этаж · 4 части'], 9105: [4, '5 этаж · 4 части'] };
  for (const [lid, [count, label]] of Object.entries(expect)) {
    real.map.show({ level: Number(lid), steps: [], activeStep: -1 });
    const rEl = rootOf(real.container);
    const bText = byClass(rEl, 'jmap-badge')[0].textContent;
    assert.equal(bText, label, `бейдж ${lid}`);
    assert.ok(!/3\s*секц/i.test(bText));
    const parts = byClass(rEl, 'jmap-part');
    assert.equal(parts.length, count, `частей ${lid}`);
    const rots = parts.map((p) => p.getAttribute('data-part-rotate'));
    if (count === 5) assert.deepEqual(rots, ['0', '0', '0', '180', '270'], `повороты ${lid}`);
    else assert.deepEqual(rots, ['0', '0', '0', '270'], `повороты ${lid}`);
    // старые три всегда на X-клипе
    assert.match(parts[0].getAttribute('clip-path'), /-clip-south\)$/);
    assert.match(parts[1].getAttribute('clip-path'), /-clip-tower\)$/);
    assert.match(parts[2].getAttribute('clip-path'), /-clip-north\)$/);
  }
  real.map.destroy();
});

test('DOM: уличная карта — тоннель пунктиром на реальном участке, двор, КПП, активная табличка в кадре', () => {
  const { container, map } = mountWith({
    atlas: { index: A },
    siteData: SITE,
    streetData: STREET_DOC,
    accessData: ACCESS_DOC,
  }, { w: 1100, h: 700 });
  // маршрут проходит по тоннелю: участок e:0:tunnel_w → … → e:0:tunnel_e
  const pts = [[100, -400], [274, -552.5], [276.2, -550.3], [284.6, -541.6], [322.2, -541], [400, -450]];
  map.show({ level: 0, activeStep: 0, steps: [
    { kind: 'street', level: 0, points: pts, from: 'b:20', to: 'gate:2' },
    { kind: 'yard', level: 0, points: [[-150, 40], [-113.97, 38.75]], from: 'gate:2', to: 'gate:2' },
  ] });
  let rootEl = rootOf(container);
  // контуры ГУК из site-layout
  const contours = byClass(rootEl, 'jmap-yard-contour');
  assert.equal(contours.length, 2);
  assert.deepEqual(contours.map((c) => c.getAttribute('data-atlas-id')), ['15', '19']);
  // КПП: иконки и именные таблички
  assert.equal(byClass(rootEl, 'jmap-yard-gate-icon').length, 3);
  const gateLabels = byClass(rootEl, 'jmap-gate-label');
  assert.equal(gateLabels.length, 3);
  assert.deepEqual(gateLabels.map((g) => g.children.find((c) => c.tagName === 'text').textContent), ['КПП №1', 'КПП №2', 'Портал']);
  // используется только gate:2 → его табличка активна (синяя), остальные сдержанные
  const g2 = gateLabels.find((g) => g.getAttribute('data-gate-label') === 'gate:2');
  const g1 = gateLabels.find((g) => g.getAttribute('data-gate-label') === 'gate:1');
  assert.equal(g2.getAttribute('data-state'), 'active');
  assert.equal(g1.getAttribute('data-state'), 'idle');
  const g2ActiveRect = g2.children.find((c) => c.classList.contains('jmap-gate-plate-active'));
  assert.equal(g2ActiveRect.getAttribute('display'), '');
  assert.equal(g2ActiveRect.getAttribute('fill'), '#255FF5');
  assert.equal(g2.children.find((c) => c.tagName === 'text').getAttribute('fill'), '#FFFFFF');
  const g1Rest = g1.children.find((c) => c.classList.contains('jmap-gate-plate-rest'));
  assert.equal(g1Rest.getAttribute('display'), '');
  // пунктир тоннеля в слое маршрута: сплошной d имеет 2 подпути, пунктирный — участок тоннеля
  const solid = byClass(rootEl, 'jmap-step-line').find((e) => e.getAttribute('data-active') === '1');
  const dash = byClass(rootEl, 'jmap-step-tunnel-line').find((e) => e.classList.contains('is-active'));
  assert.equal((solid.getAttribute('d').match(/M/g) || []).length, 2, 'сплошная линия разорвана на участки до/после тоннеля');
  assert.equal(dash.getAttribute('display'), null);
  assert.ok(dash.getAttribute('d').includes('274.00 -552.50') && dash.getAttribute('d').includes('322.20 -541.00'));
  assert.ok(dash.getAttribute('stroke-dasharray'), 'пунктир задан');
  assert.equal(dash.getAttribute('stroke-width'), '6');
  // подложка тоннеля не дублируется, когда маршрут идёт по нему
  assert.equal(byClass(rootEl, 'jmap-street-tunnel').length, 0);
  // без маршрута по тоннелю — сдержанный пунктир на подложке
  map.show({ level: 0, activeStep: 0, steps: [{ kind: 'street', level: 0, points: [[0, 0], [100, 0]], from: 'x', to: 'y' }] });
  rootEl = rootOf(container);
  assert.equal(byClass(rootEl, 'jmap-street-tunnel').length, 1);
  assert.equal(byClass(rootEl, 'jmap-street-tunnel')[0].getAttribute('stroke-dasharray'), '6 5');
  // активная табличка КПП всегда читается в кадре: уводим камеру далеко, табличка остаётся в availRect
  map.show({ level: 0, activeStep: 0, steps: [{ kind: 'street', level: 0, points: [[-66, -92], [-55, -87]], from: 'b:19', to: 'gate:1' }] });
  rootEl = rootOf(container);
  map.zoomBy(5);
  const k = map.getState().k;
  const { tx, ty } = map.getState();
  const activeLabel = byClass(rootEl, 'jmap-gate-label').find((g) => g.getAttribute('data-state') === 'active');
  assert.ok(activeLabel, 'активная табличка есть');
  const tr = parseTranslate(activeLabel);
  const cx = tx + tr.x * k;
  const cy = ty + tr.y * k;
  const rectA = activeLabel.children.find((c) => c.classList.contains('jmap-gate-plate-active'));
  const w = attrNum(rectA, 'width');
  const h = attrNum(rectA, 'height');
  assert.ok(cx - w / 2 >= -1 && cy - h / 2 >= -1 && cx + w / 2 <= 1101 && cy + h / 2 <= 701,
    `активная табличка внутри кадра: ${JSON.stringify({ cx, cy, w, h, tx, ty, k })}`);
  assert.notEqual(activeLabel.style.display, 'none');
});

// Экранный прямоугольник таблички двора/КПП (в координатах контейнера).
function yardRect(map, g) {
  const st = map.getState();
  const tr = parseTranslate(g);
  const r = g.children.find((c) => c.tagName === 'rect' && c.getAttribute('display') !== 'none');
  const w = attrNum(r, 'width');
  const h = attrNum(r, 'height');
  return { x: st.tx + tr.x * st.k - w / 2, y: st.ty + tr.y * st.k - h / 2, w, h, id: g.getAttribute('data-gate-label') || g.getAttribute('data-yard-label') };
}
function visibleYardLabels(rootEl) {
  return byClass(rootEl, 'jmap-yard-label').filter((g) => g.style.display !== 'none' && g.getAttribute('display') !== 'none');
}
function circleHitsRectT(cx, cy, r, rect) {
  const nx = Math.max(rect.x, Math.min(cx, rect.x + rect.w));
  const ny = Math.max(rect.y, Math.min(cy, rect.y + rect.h));
  return Math.hypot(cx - nx, cy - ny) < r;
}
function segHitsRectT(x1, y1, x2, y2, rect) {
  let t0 = 0; let t1 = 1;
  const dx = x2 - x1; const dy = y2 - y1;
  const p = [-dx, dx, -dy, dy];
  const q = [x1 - rect.x, rect.x + rect.w - x1, y1 - rect.y, rect.y + rect.h - y1];
  for (let i = 0; i < 4; i++) {
    if (Math.abs(p[i]) < 1e-9) { if (q[i] < 0) return false; continue; }
    const r = q[i] / p[i];
    if (p[i] < 0) { if (r > t1) return false; if (r > t0) t0 = r; }
    else { if (r < t0) return false; if (r < t1) t1 = r; }
  }
  return t0 <= t1;
}
function screenSegmentsOf(steps, st) {
  const segs = [];
  for (const s of steps) {
    if (!s || isNonGraphicTest(s.kind)) continue;
    const pts = s.points || [];
    for (let i = 0; i < pts.length - 1; i++) {
      segs.push([st.tx + pts[i][0] * st.k, st.ty + pts[i][1] * st.k, st.tx + pts[i + 1][0] * st.k, st.ty + pts[i + 1][1] * st.k]);
    }
  }
  return segs;
}
function isNonGraphicTest(kind) { return ['stairs', 'lift', 'exit', 'guide', 'gap', 'stop'].includes(kind); }
function markersScreen(map, rootEl) {
  const st = map.getState();
  return byClass(rootEl, 'jmap-marker').map((m) => {
    const tr = parseTranslate(m);
    const type = m.getAttribute('data-marker');
    const r = (type === 'end' || type === 'route-end') ? 10.5 : type === 'start' || type === 'route-start' ? 8.25 : 9.5;
    return { type, x: st.tx + tr.x * st.k, y: st.ty + tr.y * st.k, r };
  });
}
function assertNoOverlaps(rootEl, map) {
  const labels = visibleYardLabels(rootEl);
  const rects = labels.map((g) => yardRect(map, g));
  for (let i = 0; i < rects.length; i++) {
    for (let j = i + 1; j < rects.length; j++) {
      const a = rects[i]; const b = rects[j];
      const ov = !(a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y);
      assert.equal(ov, false, `перекрытие подписей ${a.id} и ${b.id}`);
    }
  }
  return rects;
}

test('DOM: подписи двора без перекрытий; во дворике видны все КПП и ориентиры; при тесноте активная и ориентир', () => {
  const { container, map } = mountWith({
    atlas: { index: A }, siteData: SITE, streetData: STREET_DOC, accessData: ACCESS_DOC,
  }, { w: 390, h: 662 });
  // двор целиком в кадре (390): КПП №2 → Портал через памятник; зум ~1.6
  const yardStep = { kind: 'street', level: 0, points: [[-113.97, 38.75], [-85, -5], [-65.44, -13.46], [-20, 5], [51.82, 27.34]], from: 'gate:2', to: 'gate:portal' };
  map.show({ level: 0, activeStep: 0, steps: [yardStep] });
  let rootEl = rootOf(container);
  let rects = assertNoOverlaps(rootEl, map);
  const ids = rects.map((r) => r.id);
  for (const need of ['gate:1', 'gate:2', 'gate:portal', 'monument', 'fountain']) {
    assert.ok(ids.includes(need), `во дворике видна подпись ${need}: ${ids}`);
  }
  assert.equal(byClass(rootEl, 'jmap-gate-label').find((g) => g.getAttribute('data-gate-label') === 'gate:2').getAttribute('data-state'), 'active');
  // у табличек Onest и #152037 (неактивные подписи)
  for (const t of byClass(rootEl, 'jmap-yard-chip-text')) {
    assert.equal(t.getAttribute('font-family'), "'Onest',system-ui,sans-serif");
    assert.equal(t.getAttribute('fill'), '#152037');
  }
  // низкий зум: далёкий маршрут через весь кампус — активная табличка остаётся в кадре,
  // перекрытий между видимыми подписями нет; лишние соседние могут скрываться
  map.show({ level: 0, activeStep: 0, steps: [{ kind: 'street', level: 0, points: [[-420, -480], [300, 420], [-113.97, 38.75]], from: 'b:20', to: 'gate:2' }] });
  rootEl = rootOf(container);
  rects = assertNoOverlaps(rootEl, map);
  const active = byClass(rootEl, 'jmap-gate-label').find((g) => g.getAttribute('data-state') === 'active');
  assert.ok(active && active.style.display !== 'none', 'активная табличка видна на низком зуме');
  const ar = yardRect(map, active);
  assert.ok(ar.x >= -1 && ar.y >= -1 && ar.x + ar.w <= 391 && ar.y + ar.h <= 663, 'активная табличка вжата в кадр 390');
});

test('DOM 390: активная табличка КПП не пересекает линию и пин; нет дублей Портал/КПП; слои', () => {
  const mk = () => mountWith({
    atlas: { index: A }, siteData: SITE, streetData: STREET_DOC, accessData: ACCESS_DOC,
  }, { w: 390, h: 662 });

  // (1) КПП №2 — как после «Начать маршрут»: улица подходит сверху, двор уходит вверх-вправо
  let { container, map } = mk();
  const stepsG2 = [
    { kind: 'street', level: 0, points: [[80, -120], [-20, -60], [-90, -10], [-113.97, 38.75]], from: 'b:20', to: 'gate:2' },
    { kind: 'yard', level: 0, points: [[-113.97, 38.75], [-104.38, 42.36], [-95.55, 40.89], [-79.32, 26.18]], from: 'gate:2', to: 'j:y1' },
  ];
  map.show({ level: 0, activeStep: 0, steps: stepsG2 });
  let rootEl = rootOf(container);
  let st = map.getState();
  let active = byClass(rootEl, 'jmap-gate-label').find((g) => g.getAttribute('data-state') === 'active');
  assert.equal(active.getAttribute('data-gate-label'), 'gate:2');
  let rect = yardRect(map, active);
  assert.ok(rect.x >= 0 && rect.y >= 0 && rect.x + rect.w <= 390 && rect.y + rect.h <= 662, 'активная табличка в кадре');
  const segs = screenSegmentsOf(stepsG2, st);
  for (const s of segs) {
    assert.equal(segHitsRectT(s[0], s[1], s[2], s[3], { x: rect.x - 2, y: rect.y - 2, w: rect.w + 4, h: rect.h + 4 }), false,
      'активная табличка КПП №2 не пересекает линию маршрута');
  }
  for (const pin of markersScreen(map, rootEl)) {
    assert.equal(circleHitsRectT(pin.x, pin.y, pin.r + 1.5, rect), false, `табличка не закрывает пин ${pin.type}`);
    // и пин не закрывает табличку: точка пина вне прямоугольника таблички с запасом
    assert.ok(!(pin.x > rect.x && pin.x < rect.x + rect.w && pin.y > rect.y && pin.y < rect.y + rect.h));
  }
  // нет дубля подписи финиша для gate:2
  const endForGate = byClass(rootEl, 'jmap-end-label').filter((e) => e.getAttribute('data-for-id') === 'gate:2' || /КПП/i.test(e.textContent));
  assert.equal(endForGate.length, 0, 'подпись конца не дублирует именную табличку КПП');
  // значок КПП №2 не закрыт линией: слой иконок выше слоя линий, но ниже слоя маркеров (пинов),
  // а слой табличек — выше всего
  const world = walk(rootEl, (n) => n.classList.contains('jmap-world'))[0];
  const order = world.children.map((c) => c.className);
  const iYard = order.findIndex((c) => c.includes('jmap-yard-layer'));
  const iIcons = order.findIndex((c) => c.includes('jmap-yard-icons-layer'));
  const iOverlay = order.findIndex((c) => c.includes('jmap-overlay'));
  const iLabels = order.findIndex((c) => c.includes('jmap-yard-labels-layer'));
  assert.ok(iYard < iIcons && iIcons < iOverlay && iOverlay < iLabels, `порядок слоёв: ${order.join(' | ')}`);
  assert.ok(byClass(rootEl, 'jmap-yard-gate-icon').length === 3, 'иконки КПП на месте');

  // (2) Портал (маршрут без gate=...): активная табличка «Портал» без дубля «Портал · …»
  const t2 = mk();
  const stepsPortal = [{ kind: 'street', level: 0, points: [[60, -80], [55, -20], [51.82, 27.34]], from: 'b:20', to: 'gate:portal' }];
  t2.map.show({ level: 0, activeStep: 0, steps: stepsPortal });
  const root2 = rootOf(t2.container);
  const st2 = t2.map.getState();
  const actP = byClass(root2, 'jmap-gate-label').find((g) => g.getAttribute('data-state') === 'active');
  assert.equal(actP.getAttribute('data-gate-label'), 'gate:portal');
  const rectP = yardRect(t2.map, actP);
  assert.ok(rectP.x >= 0 && rectP.y >= 0 && rectP.x + rectP.w <= 390 && rectP.y + rectP.h <= 662, 'табличка Портала в кадре');
  for (const s of screenSegmentsOf(stepsPortal, st2)) {
    assert.equal(segHitsRectT(s[0], s[1], s[2], s[3], { x: rectP.x - 2, y: rectP.y - 2, w: rectP.w + 4, h: rectP.h + 4 }), false,
      'табличка Портала не пересекает линию');
  }
  for (const pin of markersScreen(t2.map, root2)) {
    assert.equal(circleHitsRectT(pin.x, pin.y, pin.r + 1.5, rectP), false, 'табличка Портала не закрывает пин');
  }
  const dup = byClass(root2, 'jmap-end-label').filter((e) => /Портал/i.test(e.textContent) || e.getAttribute('data-for-id') === 'gate:portal');
  assert.equal(dup.length, 0, 'нет дубля «Портал» и «Портал · вестибюль»');
  assert.equal(byClass(root2, 'jmap-gate-label').find((g) => g.getAttribute('data-gate-label') === 'gate:portal').getAttribute('data-state'), 'active');
});

test('DOM: yard-шаг — вся полилиния (с разворотом 180°) и обновление данных маршрута', () => {
  const { container, map } = mountWith({
    atlas: { index: A }, siteData: SITE, streetData: STREET_DOC, accessData: ACCESS_DOC,
  }, { w: 1100, h: 700 });
  // длинная дворовая полилиния: вперёд, разворот на 180° назад, снова вперёд
  const yardPts = [[-120, 40], [-100, 20], [-80, 0], [-65.44, -13.46], [-80, 0], [-100, 20], [-113.97, 38.75]];
  map.show({ level: 0, activeStep: 0, steps: [
    { kind: 'yard', level: 0, points: yardPts, from: 'gate:2', to: 'gate:2' },
  ] });
  let rootEl = rootOf(container);
  const line = byClass(rootEl, 'jmap-step-line').find((e) => e.classList.contains('is-active'));
  const pts = dPoints(line.getAttribute('d'));
  assert.ok(pts.length >= 5, 'вся полилиния yard в d, не только концы');
  // на развороте 180° стрелки меняют направление на противоположное (≈ −44° ↔ ≈ +136°)
  const angs = chevronsOf(container).map((c) => Math.round(c.ang));
  const fwd = angs.filter((a) => Math.abs(a - (-44)) <= 12);
  const rev = angs.filter((a) => Math.abs(a - 136) <= 12);
  assert.ok(fwd.length >= 1, `есть стрелки прямого хода: ${angs}`);
  assert.ok(rev.length >= 1, `есть стрелки после разворота: ${angs}`);
  const before = line.getAttribute('d');
  // обновление данных маршрута: та же полилиния в обратную сторону перерисовывается
  map.show({ level: 0, activeStep: 0, steps: [
    { kind: 'yard', level: 0, points: yardPts.slice().reverse(), from: 'gate:2', to: 'gate:2' },
  ] });
  rootEl = rootOf(container);
  const line2 = byClass(rootEl, 'jmap-step-line').find((e) => e.classList.contains('is-active'));
  assert.notEqual(line2.getAttribute('d'), before, 'd пересчитан после обновления шагов');
  const revPts = dPoints(line2.getAttribute('d'));
  assert.ok(revPts[0][0] > revPts[revPts.length - 1][0], 'направление линии следует новым данным');
  assert.ok(byClass(rootEl, 'jmap-step-line').length === 1, 'старая линия не осталась');
});

test('DOM: первый экран (active<0) на улице — вся связная улично-дворовая цепочка до двери', () => {
  const { container, map } = mountWith({
    atlas: { index: A }, siteData: SITE, streetData: STREET_DOC, accessData: ACCESS_DOC,
  }, { w: 1100, h: 700 });
  const gatePt = [-113.97, 38.75];
  const mon = [-65.44, -13.46];
  const door = [-52.45, 18.68];
  const steps = [
    { kind: 'gate', level: 0, points: [gatePt.slice()], from: 'gate:2', to: 'gate:2' },
    { kind: 'yard', level: 0, points: [gatePt, [-95, 20], [-80, -5], mon], from: 'gate:2', to: 'j:mon' },
    { kind: 'yard', level: 0, points: [mon, [-60, -5], [-56, 10], door], from: 'j:mon', to: 'yard:right' },
    { kind: 'exit', level: 9101, points: [[5000, 5000]], from: 'yard:right', to: 'e:62:right' },
    { kind: 'walk', level: 9101, points: [[5000, 5000], [5100, 5000], [5200, 5050]], from: 'e:62:right', to: 'p:121:427ю' },
  ];
  map.show({ level: 0, activeStep: -1, steps });
  let rootEl = rootOf(container);
  // активны обе дворовые ломаные; других линий на уровне 0 нет
  const activeLines = byClass(rootEl, 'jmap-step-line').filter((l) => l.getAttribute('data-active') === '1');
  assert.deepEqual(activeLines.map((l) => l.getAttribute('data-step-index')), ['1', '2']);
  assert.equal(byClass(rootEl, 'jmap-step-line').filter((l) => l.getAttribute('data-active') === '0').length, 0);
  assert.ok(activeLines.every((l) => l.getAttribute('stroke-width') === '6' && l.getAttribute('opacity') === '1'));
  assert.equal(byClass(rootEl, 'jmap-step-halo').filter((l) => l.getAttribute('data-active') === '1').length, 2);
  // стрелки на обеих ломаных, направление по порядку точек start→end
  const chevOne = byClass(rootEl, 'jmap-chevron').filter((c) => c.getAttribute('data-step-index') === '1').map(parseTranslate);
  const chevTwo = byClass(rootEl, 'jmap-chevron').filter((c) => c.getAttribute('data-step-index') === '2').map(parseTranslate);
  assert.ok(chevOne.length >= 2, 'стрелки на первой ломаной');
  assert.ok(chevTwo.length >= 1, 'стрелки на второй ломаной');
  assert.ok(chevOne.some((c) => c.ang < 0), 'первая ломаная ведёт к памятнику');
  assert.ok(chevTwo.some((c) => c.ang >= 0), 'вторая ломаная ведёт от памятника к двери');
  // маркеры: синий старт в начале цепочки (КПП), красный финиш именно в конце (дверь), не на повороте
  const markers = byClass(rootEl, 'jmap-marker').map((m) => ({ type: m.getAttribute('data-marker'), ...parseTranslate(m) }));
  const startM = markers.find((m) => m.type === 'route-start');
  const endM = markers.find((m) => m.type === 'route-end');
  assert.ok(startM && endM);
  assert.ok(Math.hypot(startM.x - gatePt[0], startM.y - gatePt[1]) < 1e-6, 'старт на КПП');
  assert.ok(Math.hypot(endM.x - door[0], endM.y - door[1]) < 1e-6, 'красная точка на двери (конце цепочки)');
  assert.ok(Math.hypot(endM.x - mon[0], endM.y - mon[1]) > 1, 'красная точка не на промежуточном повороте');
  assert.equal(markers.length, 2, 'только старт и финиш цепочки');
  // обрезка под пинами на концах цепочки
  const k = map.getState().k;
  const d1 = dPoints(activeLines[0].getAttribute('d'));
  const d2 = dPoints(activeLines[1].getAttribute('d'));
  assert.ok(Math.abs(Math.hypot(d1[0][0] - gatePt[0], d1[0][1] - gatePt[1]) * k - 12) < 0.3);
  const last2 = d2[d2.length - 1];
  assert.ok(Math.abs(Math.hypot(last2[0] - door[0], last2[1] - door[1]) * k - 14.5) < 0.3);

  // выбран шаг «КПП»: мягко подсвечен следующий участок, без красной точки
  map.show({ level: 0, activeStep: 0, steps });
  rootEl = rootOf(container);
  const soft = byClass(rootEl, 'jmap-step-line').filter((l) => l.getAttribute('data-active') === '1');
  assert.deepEqual(soft.map((l) => l.getAttribute('data-step-index')), ['1']);
  assert.equal(soft[0].getAttribute('opacity'), '0.72');
  assert.ok(soft[0].classList.contains('is-next'));
  assert.equal(byClass(rootEl, 'jmap-step-line').filter((l) => l.getAttribute('data-step-index') === '2' && l.getAttribute('data-active') === '0').length, 1);
  assert.ok(byClass(rootEl, 'jmap-chevron').length >= 1);
  assert.ok(byClass(rootEl, 'jmap-chevron').every((c) => c.getAttribute('data-step-index') === '1'));
  assert.deepEqual(byClass(rootEl, 'jmap-marker').map((m) => m.getAttribute('data-marker')), ['kind']);
  assert.equal(byClass(rootEl, 'jmap-marker').filter((m) => m.getAttribute('data-marker') === 'route-end').length, 0);

  // выбран шаг 1 (двор): поведение как раньше — активен только он, пины на его концах
  map.show({ level: 0, activeStep: 1, steps });
  rootEl = rootOf(container);
  const one = byClass(rootEl, 'jmap-step-line').filter((l) => l.getAttribute('data-active') === '1');
  assert.deepEqual(one.map((l) => l.getAttribute('data-step-index')), ['1']);
  assert.equal(one[0].getAttribute('opacity'), '1');
  assert.equal(one[0].classList.contains('is-next'), false);
  assert.deepEqual(byClass(rootEl, 'jmap-marker').map((m) => m.getAttribute('data-marker')).sort(), ['end', 'start']);
});

test('DOM: первый экран — gap, разные концы и листы не соединяются; лист 9101 как раньше', () => {
  const { container, map } = mountWith({
    atlas: { index: A }, siteData: SITE, streetData: STREET_DOC, accessData: ACCESS_DOC,
  }, { w: 1100, h: 700 });
  // gap посередине: цепочка обрывается до gap, шаг после gap — неактивная линия без стрелок
  const steps = [
    { kind: 'gate', level: 0, points: [[-113.97, 38.75]], from: 'gate:2', to: 'gate:2' },
    { kind: 'yard', level: 0, points: [[-113.97, 38.75], [-90, 10], [-65.44, -13.46]], from: 'gate:2', to: 'j:mon' },
    { kind: 'gap', level: 0, points: [[-50, 0]], from: 'j:mon', to: 'j:gap' },
    { kind: 'yard', level: 0, points: [[-50, 0], [-40, 20], [-31.64, -36.5]], from: 'j:gap', to: 'yard:left' },
  ];
  map.show({ level: 0, activeStep: -1, steps });
  let rootEl = rootOf(container);
  assert.deepEqual(byClass(rootEl, 'jmap-step-line').filter((l) => l.getAttribute('data-active') === '1').map((l) => l.getAttribute('data-step-index')), ['1'], 'после gap цепочка обрывается');
  assert.deepEqual(byClass(rootEl, 'jmap-step-line').filter((l) => l.getAttribute('data-active') === '0').map((l) => l.getAttribute('data-step-index')), ['3'], 'шаг после gap не соединяется');
  assert.ok(byClass(rootEl, 'jmap-chevron').every((c) => c.getAttribute('data-step-index') === '1'));
  const endM = byClass(rootEl, 'jmap-marker').find((m) => m.getAttribute('data-marker') === 'route-end');
  const tr = parseTranslate(endM);
  assert.ok(Math.hypot(tr.x - (-65.44), tr.y - (-13.46)) < 1e-6, 'красная точка в конце связной части');
  // разные концы (id не совпадают, точки далеко) — тоже обрыв
  const steps2 = [
    { kind: 'yard', level: 0, points: [[-113.97, 38.75], [-90, 10]], from: 'gate:2', to: 'j:a' },
    { kind: 'yard', level: 0, points: [[-40, 20], [-31.64, -36.5]], from: 'j:b', to: 'yard:left' },
  ];
  map.show({ level: 0, activeStep: -1, steps: steps2 });
  rootEl = rootOf(container);
  assert.deepEqual(byClass(rootEl, 'jmap-step-line').filter((l) => l.getAttribute('data-active') === '1').map((l) => l.getAttribute('data-step-index')), ['0']);
  assert.deepEqual(byClass(rootEl, 'jmap-step-line').filter((l) => l.getAttribute('data-active') === '0').map((l) => l.getAttribute('data-step-index')), ['1']);
  // на листе 9101 первый экран работает как раньше: первый видимый шаг и красная точка в конце маршрута
  const steps3 = [
    { kind: 'exit', level: 0, points: [[-52.45, 18.68]], from: 'yard:right', to: 'e:62:right' },
    { kind: 'walk', level: 9101, points: [[5000, 5000], [5100, 5000], [5200, 5050]], from: 'e:62:right', to: 'p:121:427ю' },
  ];
  map.show({ level: 9101, activeStep: -1, steps: steps3 });
  rootEl = rootOf(container);
  assert.deepEqual(byClass(rootEl, 'jmap-step-line').filter((l) => l.getAttribute('data-active') === '1').map((l) => l.getAttribute('data-step-index')), ['1']);
  assert.ok(byClass(rootEl, 'jmap-chevron').length >= 1);
  const end9101 = byClass(rootEl, 'jmap-marker').find((m) => m.getAttribute('data-marker') === 'route-end');
  const t9101 = parseTranslate(end9101);
  assert.deepEqual([t9101.x, t9101.y], [5200, 5050]);
});

test('destroy освобождает контейнер', () => {
  const { container, map } = mountWith({ atlas: { index: A } });
  map.show({ level: 78, steps: [], activeStep: -1 });
  assert.equal(container.children.length, 1);
  map.destroy();
  assert.equal(container.children.length, 0);
});
