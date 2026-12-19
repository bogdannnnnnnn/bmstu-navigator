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
import { buildJourneyIndex, searchJourney, planJourney } from '../public/js/journey.js';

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

test('DOM: маршрутные ссылки 120 — plans/120.svg в одиночном листе и в сборке 9103; чужой клип не затирает 120', () => {
  const realComp = JSON.parse(fs.readFileSync(path.join(root, 'public/data/composites.json'), 'utf8'));
  const realAtlas = JSON.parse(fs.readFileSync(path.join(root, 'public/atlas/index.json'), 'utf8'));
  const byId = new Map(realComp.composites.map((c) => [Number(c.id), c]));
  const real = mountWith({
    atlas: { index: realAtlas },
    composites: { byId, list: realComp.composites, anchors: realComp.anchors },
  });
  const allImages = (r) => walk(r, (n) => n.tagName === 'image');
  // 1) Одиночный лист 120: везде plans/120.svg, архива/фото atlas/120.webp нет.
  real.map.show({ level: 120, steps: [], activeStep: -1 });
  let rEl = rootOf(real.container);
  const single = byClass(rEl, 'jmap-sheet-img');
  assert.equal(single.length, 1);
  assert.equal(single[0].getAttribute('href'), 'plans/120.svg', 'одиночный маршрут 120 использует plans/120.svg');
  assert.ok(!allImages(rEl).some((im) => /atlas\/120\.webp/.test(String(im.getAttribute('href')))), 'фото 120 в маршруте не используется');
  assert.equal(single[0].getAttribute('data-level'), '120');

  // 2) Составной 9103: южная часть 120 — plans/120.svg, остальные — прежние atlas/{id}.webp.
  real.map.show({ level: 9103, steps: [], activeStep: -1 });
  rEl = rootOf(real.container);
  const parts = byClass(rEl, 'jmap-part');
  assert.equal(parts.length, 5);
  const partByLevel = new Map(parts.map((p) => [p.getAttribute('data-level'), p]));
  const southPart = partByLevel.get('120');
  assert.ok(southPart, 'часть 120 в сборке 9103');
  assert.match(southPart.getAttribute('clip-path'), /-clip-south\)$/);
  const southClipId = (String(southPart.getAttribute('clip-path')).match(/#([^)]+)/) || [])[1];
  const southImg = walk(southPart, (n) => n.tagName === 'image')[0];
  assert.equal(southImg.getAttribute('href'), 'plans/120.svg', 'в сборке 9103 лист 120 — plans/120.svg');
  const towerImg = walk(partByLevel.get('77'), (n) => n.tagName === 'image')[0];
  assert.equal(towerImg.getAttribute('href'), 'atlas/77.webp', 'остальные части — прежние webp');
  assert.ok(!allImages(rEl).some((im) => /atlas\/120\.webp/.test(String(im.getAttribute('href')))), 'фото 120 не протекает в сборку');
  // Клип дворца 111: вычтены только два занятых прямоугольника 120; стена 313 слева вверху остаётся.
  const palacePart = partByLevel.get('111');
  const clipRef = String(palacePart.getAttribute('clip-path') || '');
  const clipId = (clipRef.match(/#([^)]+)/) || [])[1];
  assert.ok(clipId, 'у дворца есть pclip');
  const defs = walk(rEl, (n) => n.tagName === 'defs')[0];
  const clipEl = walk(defs, (n) => n.tagName === 'clipPath' && n.getAttribute('id') === clipId)[0];
  assert.ok(clipEl, 'clipPath дворца найден');
  const rects = walk(clipEl, (n) => n.tagName === 'rect').map((el) => ({
    x: attrNum(el, 'x'), y: attrNum(el, 'y'), w: attrNum(el, 'width'), h: attrNum(el, 'height'),
  }));
  assert.equal(rects.length, 3, 'дворец разрезан на 3 куска (вычтены узел Д и смежная полоса выступа 120)');
  const area = (r) => Math.max(0, r.w) * Math.max(0, r.h);
  const covers = (r, px, py) => px >= r.x - 1e-3 && px <= r.x + r.w + 1e-3 && py >= r.y - 1e-3 && py <= r.y + r.h + 1e-3;
  // Клип южного крыла 120 в 9103: верхняя полоса выступа (до x=7011.8, y<8029.42) + низ по шву XL.
  const southClip = walk(defs, (n) => n.tagName === 'clipPath' && n.getAttribute('id') === southClipId)[0];
  assert.ok(southClip, 'clipPath южного крыла 120 найден');
  const sRects = walk(southClip, (n) => n.tagName === 'rect').map((el) => ({
    x: attrNum(el, 'x'), y: attrNum(el, 'y'), w: attrNum(el, 'width'), h: attrNum(el, 'height'),
  }));
  assert.equal(sRects.length, 2, 'клип 120: полоса выступа сверху + шовная часть снизу');
  assert.ok(sRects.some((r) => covers(r, 6975, 6600)), 'полоса выступа 120 (x≈6975, y≈6600) видна в маршруте 9103');
  assert.ok(!sRects.some((r) => covers(r, 6975, 8100)), 'ниже y≈8029 действует шов X=6944.56');
  assert.ok(sRects.some((r) => covers(r, 6940, 8100)), 'основная часть 120 до шва видна');
  assert.ok(rects.some((r) => covers(r, 1000, 6600)), 'стена 313 (x≈1000, y≈6600) не обрезана');
  assert.ok(!rects.some((r) => covers(r, 6000, 6600)), 'узел Д 120 (x≈6000, y≈6600) исключён из дворца');
  assert.ok(!rects.some((r) => covers(r, 6975, 6600)), 'полоса выступа 120 (x≈6975, y≈6600) исключена из дворца');
  // Пересечение дворца с узлом Д и полосой выступа 120 ограничено высотой дворца (y 6471.42..6711.48).
  const removed = (((3954 - 3180) + (3995 - 3954)) * 1.64) * (6711.48 - 6471.42);
  const full = 4096 * 4.12 * 1629 * 4.12;
  // координаты rect в SVG округлены до 0.01 — допуск на округление (не на потерю части дворца).
  assert.ok(Math.abs(rects.reduce((s, r) => s + area(r), 0) - (full - removed)) < 600, 'площадь дворца без лишней обрезки');
  // 3) 9104 не меняется: у клуба 69 один прямоугольный клип.
  real.map.show({ level: 9104, steps: [], activeStep: -1 });
  rEl = rootOf(real.container);
  const parts4 = byClass(rEl, 'jmap-part');
  const club4 = parts4.find((p) => p.getAttribute('data-level') === '69');
  const clubClipId = (String(club4.getAttribute('clip-path')).match(/#([^)]+)/) || [])[1];
  const clubClip = walk(rEl, (n) => n.tagName === 'clipPath' && n.getAttribute('id') === clubClipId)[0];
  assert.equal(walk(clubClip, (n) => n.tagName === 'rect').length, 1, '9104: клип клуба 69 прежний');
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

// ═════════════════════════════ stairs/lift → следующий walk, обзор, камера, анимация ═════════════════════════════

const LBL_V = {
  's:77:arr': 'Лестница А · 4 этаж',
  's:78:up': 'Лестница А · 3 этаж',
  'p:78:door': '101',
  's:121:down': 'Лестница В · 2 этаж',
  's:121:up': 'Лестница В · 3 этаж',
  'p:121:door': '533',
  'l:77:x': 'Лифт · 4 этаж',
  'l:78:lift': 'Лифт · 3 этаж',
  'p:78:lift-door': '202',
  'j:78:j1': 'Поворот',
};

function mountLabeled(opts = {}, size = { w: 1200, h: 700 }) {
  return mountWith({
    atlas: { index: A },
    labelFor: (id) => LBL_V[id] || '',
    ...opts,
  }, size);
}

function verticalCaseFwd() {
  return [
    { kind: 'stairs', level: 78, points: [[300, 300]], from: 's:77:arr', to: 's:78:up' },
    { kind: 'walk', level: 78, points: [[300, 300], [300, 200], [600, 200], [600, 120]], from: 's:78:up', to: 'p:78:door' },
  ];
}

test('DOM: активный stairs сразу рисует следующий соединённый walk активной линией, стрелкой, финишем и подписью двери', () => {
  const { container, map } = mountLabeled();
  map.show({ level: 78, steps: verticalCaseFwd(), activeStep: 0 });
  const rootEl = rootOf(container);
  // сама лестница не чертится линией; следующий walk — активная синяя линия 6px, белый ореол 9px, is-next
  const lines = byClass(rootEl, 'jmap-step-line');
  const activeLines = lines.filter((l) => l.getAttribute('data-active') === '1');
  assert.deepEqual(activeLines.map((l) => l.getAttribute('data-step-index')), ['1']);
  assert.equal(lines.filter((l) => l.getAttribute('data-step-index') === '0').length, 0, 'stairs не чертится');
  const line = activeLines[0];
  assert.equal(line.getAttribute('stroke'), '#255FF5');
  assert.equal(line.getAttribute('stroke-width'), '6');
  assert.equal(line.getAttribute('vector-effect'), 'non-scaling-stroke');
  assert.ok(line.classList.contains('is-next'));
  assert.equal(line.getAttribute('opacity'), '0.72');
  const halo = byClass(rootEl, 'jmap-step-halo').find((h) => h.getAttribute('data-step-index') === '1');
  assert.ok(halo && halo.classList.contains('is-active') && halo.classList.contains('is-next'));
  assert.equal(halo.getAttribute('stroke'), '#FFFFFF');
  assert.equal(halo.getAttribute('stroke-width'), '9');
  assert.equal(halo.getAttribute('opacity'), '0.95');
  // стрелки направления на следующем walk
  const chev = byClass(rootEl, 'jmap-chevron');
  assert.ok(chev.length >= 1, 'есть стрелки направления');
  for (const c of chev) {
    assert.equal(c.getAttribute('data-step-index'), '1');
    assert.ok(c.classList.contains('is-next'));
  }
  const angs = chevronsOf(container).map((c) => Math.round(c.ang));
  assert.ok(angs.includes(-90) && angs.includes(0), `направление стрелок по ходу walk: ${angs}`);
  // у площадки один маркер лестницы (kind/stairs) и одна подпись площадки; в конце — красный финиш + подпись двери
  const markers = byClass(rootEl, 'jmap-marker');
  const kinds = markers.filter((m) => m.getAttribute('data-marker') === 'kind');
  assert.equal(kinds.length, 1, 'ровно один маркер лестницы');
  assert.equal(kinds[0].getAttribute('data-kind'), 'stairs');
  assert.deepEqual([parseTranslate(kinds[0]).x, parseTranslate(kinds[0]).y], [300, 300]);
  assert.equal(markers.filter((m) => ['start', 'route-start'].includes(m.getAttribute('data-marker'))).length, 0, 'нет дубля старта на площадке');
  const endM = markers.filter((m) => m.getAttribute('data-marker') === 'end');
  assert.equal(endM.length, 1);
  assert.equal(markers.length, 2);
  assert.deepEqual([parseTranslate(endM[0]).x, parseTranslate(endM[0]).y], [600, 120]);
  const endCircle = endM[0].children.find((c) => c.tagName === 'circle' && c.getAttribute('fill') === '#EF5B3F');
  assert.ok(endCircle, 'красный финиш');
  const labels = byClass(rootEl, 'jmap-end-label').map((g) => ({
    kind: g.getAttribute('data-label-kind'), id: g.getAttribute('data-for-id'), text: g.textContent,
  }));
  const endLabel = labels.filter((l) => l.kind === 'end' && l.id === 'p:78:door');
  assert.equal(endLabel.length, 1);
  assert.equal(endLabel[0].text, '101');
  const ptLabels = labels.filter((l) => l.kind === 'point' && l.id === 's:78:up');
  assert.equal(ptLabels.length, 1);
  assert.equal(ptLabels[0].text, 'Лестница А · 3 этаж');
  assert.equal(labels.filter((l) => l.id === 's:78:up').length, 1, 'подпись площадки без дублей');
  // линия обрезана под маркерами площадки и двери
  const d = dPoints(line.getAttribute('d'));
  assert.ok(Math.hypot(d[0][0] - 300, d[0][1] - 300) > 1e-3, 'начало обрезано под маркером площадки');
  assert.ok(Math.hypot(d[d.length - 1][0] - 600, d[d.length - 1][1] - 120) > 1e-3, 'конец обрезан под финишем');
  // сам walk при выборе — обычная отрисовка (start/end, без is-next)
  map.show({ level: 78, steps: verticalCaseFwd(), activeStep: 1 });
  const root2 = rootOf(container);
  const lines2 = byClass(root2, 'jmap-step-line').filter((l) => l.getAttribute('data-active') === '1');
  assert.deepEqual(lines2.map((l) => l.getAttribute('data-step-index')), ['1']);
  assert.equal(lines2[0].classList.contains('is-next'), false);
  assert.equal(lines2[0].getAttribute('opacity'), '1');
  assert.deepEqual(byClass(root2, 'jmap-marker').map((m) => m.getAttribute('data-marker')).sort(), ['end', 'start']);
});

test('DOM: обратное направление stairs→walk; ID и координаты площадки обязательны, вариант без ID учитывается', () => {
  const steps = [
    { kind: 'stairs', level: 121, points: [[100, 100]], from: 's:78:up', to: 's:121:down' },
    { kind: 'walk', level: 121, points: [[100, 100], [100, 300], [400, 300]], from: 's:121:down', to: 'p:121:door' },
  ];
  const { container, map } = mountLabeled();
  map.show({ level: 121, steps, activeStep: 0 });
  let rootEl = rootOf(container);
  const active = byClass(rootEl, 'jmap-step-line').filter((l) => l.getAttribute('data-active') === '1');
  assert.deepEqual(active.map((l) => l.getAttribute('data-step-index')), ['1']);
  assert.equal(active[0].getAttribute('stroke'), '#255FF5');
  assert.equal(active[0].getAttribute('stroke-width'), '6');
  const angs = chevronsOf(container).map((c) => Math.round(c.ang));
  assert.ok(angs.includes(90) && angs.includes(0), `обратное направление стрелок: ${angs}`);
  const markers = byClass(rootEl, 'jmap-marker');
  assert.equal(markers.filter((m) => m.getAttribute('data-marker') === 'kind').length, 1);
  const endM = markers.find((m) => m.getAttribute('data-marker') === 'end');
  assert.deepEqual([parseTranslate(endM).x, parseTranslate(endM).y], [400, 300]);
  const endLbl = byClass(rootEl, 'jmap-end-label').find((g) => g.getAttribute('data-label-kind') === 'end');
  assert.equal(endLbl.getAttribute('data-for-id'), 'p:121:door');
  assert.equal(endLbl.textContent, '533');
  // вариант без ID (только координаты) — соединение по совпадению площадки
  const noIds = [
    { kind: 'stairs', level: 121, points: [[100, 100]], kindExtra: true },
    { kind: 'walk', level: 121, points: [[100, 100], [400, 100]] },
  ];
  map.show({ level: 121, steps: noIds, activeStep: 0 });
  rootEl = rootOf(container);
  assert.equal(byClass(rootEl, 'jmap-step-line').filter((l) => l.getAttribute('data-active') === '1').length, 1);
  // ID совпал, координаты разошлись → не соединяем
  const badPt = [
    { kind: 'stairs', level: 121, points: [[100, 100]], from: 's:78:up', to: 's:121:down' },
    { kind: 'walk', level: 121, points: [[104, 100], [400, 100]], from: 's:121:down', to: 'p:121:door' },
  ];
  map.show({ level: 121, steps: badPt, activeStep: 0 });
  rootEl = rootOf(container);
  assert.equal(byClass(rootEl, 'jmap-step-line').filter((l) => l.getAttribute('data-active') === '1').length, 0, 'разные координаты не соединяются');
  assert.equal(byClass(rootEl, 'jmap-chevron').length, 0);
  // координаты совпали, ID разные → не соединяем
  const badId = [
    { kind: 'stairs', level: 121, points: [[100, 100]], from: 's:78:up', to: 's:121:down' },
    { kind: 'walk', level: 121, points: [[100, 100], [400, 100]], from: 's:121:other', to: 'p:121:door' },
  ];
  map.show({ level: 121, steps: badId, activeStep: 0 });
  rootEl = rootOf(container);
  assert.equal(byClass(rootEl, 'jmap-step-line').filter((l) => l.getAttribute('data-active') === '1').length, 0, 'разные ID площадки не соединяются');
  // разные уровни → не соединяем
  const otherLevel = [
    { kind: 'stairs', level: 121, points: [[100, 100]], from: 's:78:up', to: 's:121:down' },
    { kind: 'walk', level: 78, points: [[100, 100], [400, 100]], from: 's:121:down', to: 'p:121:door' },
  ];
  map.show({ level: 121, steps: otherLevel, activeStep: 0 });
  rootEl = rootOf(container);
  assert.equal(byClass(rootEl, 'jmap-step-line').length, 0, 'другой этаж не соединяется');
  assert.equal(byClass(rootEl, 'jmap-chevron').length, 0);
});

test('DOM: disconnected stairs и «нет следующего» — без линии и без чужих маркеров', () => {
  const { container, map } = mountLabeled();
  // disconnected: следующий walk на том же уровне, но другая площадка
  const disconnected = [
    { kind: 'stairs', level: 78, points: [[300, 300]], from: 's:77:arr', to: 's:78:up' },
    { kind: 'walk', level: 78, points: [[500, 500], [700, 500]], from: 's:78:other', to: 'p:78:door' },
  ];
  map.show({ level: 78, steps: disconnected, activeStep: 0 });
  let rootEl = rootOf(container);
  const active1 = byClass(rootEl, 'jmap-step-line').filter((l) => l.getAttribute('data-active') === '1');
  assert.equal(active1.length, 0, 'несвязный walk не подсвечивается');
  assert.equal(byClass(rootEl, 'jmap-chevron').length, 0);
  const inactiveWalk = byClass(rootEl, 'jmap-step-line').filter((l) => l.getAttribute('data-step-index') === '1');
  assert.equal(inactiveWalk.length, 1, 'walk остаётся обычной неактивной линией');
  assert.equal(inactiveWalk[0].getAttribute('data-active'), '0');
  const markers = byClass(rootEl, 'jmap-marker');
  assert.equal(markers.length, 1);
  assert.equal(markers[0].getAttribute('data-marker'), 'kind');
  assert.equal(buildMarkerCount(rootEl, 'end'), 0);
  // нет следующего: stairs последний шаг
  map.show({ level: 78, steps: [{ kind: 'stairs', level: 78, points: [[300, 300]], from: 's:77:arr', to: 's:78:up' }], activeStep: 0 });
  rootEl = rootOf(container);
  assert.equal(byClass(rootEl, 'jmap-step-line').length, 0);
  assert.equal(byClass(rootEl, 'jmap-step-halo').length, 0);
  assert.equal(byClass(rootEl, 'jmap-chevron').length, 0);
  const m2 = byClass(rootEl, 'jmap-marker');
  assert.equal(m2.length, 1);
  assert.equal(m2[0].getAttribute('data-marker'), 'kind');
  assert.equal(m2[0].getAttribute('data-kind'), 'stairs');
  const lbl = byClass(rootEl, 'jmap-end-label');
  assert.equal(lbl.length, 1);
  assert.equal(lbl[0].getAttribute('data-label-kind'), 'point');
  assert.equal(lbl[0].getAttribute('data-for-id'), 's:78:up');
});

function buildMarkerCount(rootEl, type) {
  return byClass(rootEl, 'jmap-marker').filter((m) => m.getAttribute('data-marker') === type).length;
}

test('DOM: guide/gap после stairs не соединяются; семантика активных guide/gap и gate/улицы не меняется', () => {
  const { container, map } = mountLabeled();
  for (const kind of ['guide', 'gap', 'exit', 'stop']) {
    const steps = [
      { kind: 'stairs', level: 78, points: [[300, 300]], from: 's:77:arr', to: 's:78:up' },
      { kind, level: 78, points: [[300, 300]], from: 's:78:up', to: 'j:78:j1' },
      { kind: 'walk', level: 78, points: [[300, 300], [500, 300]], from: 'j:78:j1', to: 'p:78:door' },
    ];
    map.show({ level: 78, steps, activeStep: 0 });
    let rootEl = rootOf(container);
    assert.equal(byClass(rootEl, 'jmap-step-line').filter((l) => l.getAttribute('data-active') === '1').length, 0, `${kind}: нет подсветки через разрыв/указатель`);
    assert.equal(byClass(rootEl, 'jmap-chevron').length, 0, `${kind}: нет стрелок`);
    assert.equal(buildMarkerCount(rootEl, 'kind'), 1);
    // активный guide/gap — прежняя семантика: только маркер прибытия, без линии
    map.show({ level: 78, steps, activeStep: 1 });
    rootEl = rootOf(container);
    assert.equal(byClass(rootEl, 'jmap-step-line').filter((l) => l.getAttribute('data-active') === '1').length, 0, `${kind} сам не чертится`);
    const mk = byClass(rootEl, 'jmap-marker');
    assert.equal(mk.length, 1);
    assert.equal(mk[0].getAttribute('data-marker'), kind === 'gap' ? 'gap' : 'kind');
    assert.equal(mk[0].getAttribute('data-kind'), kind);
  }
  // gap не соединяет и в обратную сторону: walk → gap → walk на улице покрыт тестом улицы; здесь лист:
  const gapThenWalk = [
    { kind: 'stairs', level: 78, points: [[300, 300]], from: 's:77:arr', to: 's:78:up' },
    { kind: 'gap', level: 78, points: [[300, 300]], from: 's:78:up', to: 'j:78:gap' },
    { kind: 'walk', level: 78, points: [[300, 300], [700, 300]], from: 'j:78:gap', to: 'p:78:door' },
  ];
  map.show({ level: 78, steps: gapThenWalk, activeStep: 0 });
  const rootEl = rootOf(container);
  assert.equal(byClass(rootEl, 'jmap-step-line').filter((l) => l.getAttribute('data-active') === '1').length, 0);
});

test('DOM: активный lift показывает следующий соединённый walk; маркер лифта один, с подписью площадки', () => {
  const steps = [
    { kind: 'lift', level: 78, points: [[300, 300]], from: 'l:77:x', to: 'l:78:lift' },
    { kind: 'walk', level: 78, points: [[300, 300], [500, 300]], from: 'l:78:lift', to: 'p:78:lift-door' },
  ];
  const { container, map } = mountLabeled();
  map.show({ level: 78, steps, activeStep: 0 });
  const rootEl = rootOf(container);
  const active = byClass(rootEl, 'jmap-step-line').filter((l) => l.getAttribute('data-active') === '1');
  assert.deepEqual(active.map((l) => l.getAttribute('data-step-index')), ['1']);
  assert.equal(active[0].getAttribute('stroke-width'), '6');
  assert.equal(byClass(rootEl, 'jmap-step-halo').filter((h) => h.getAttribute('data-active') === '1').length, 1);
  assert.ok(byClass(rootEl, 'jmap-chevron').length >= 1);
  const markers = byClass(rootEl, 'jmap-marker');
  const kinds = markers.filter((m) => m.getAttribute('data-marker') === 'kind');
  assert.equal(kinds.length, 1);
  assert.equal(kinds[0].getAttribute('data-kind'), 'lift');
  assert.deepEqual([parseTranslate(kinds[0]).x, parseTranslate(kinds[0]).y], [300, 300]);
  assert.equal(markers.filter((m) => m.getAttribute('data-marker') === 'end').length, 1);
  const labels = byClass(rootEl, 'jmap-end-label');
  assert.ok(labels.some((g) => g.getAttribute('data-label-kind') === 'point' && g.getAttribute('data-for-id') === 'l:78:lift' && g.textContent === 'Лифт · 3 этаж'));
  assert.ok(labels.some((g) => g.getAttribute('data-label-kind') === 'end' && g.getAttribute('data-for-id') === 'p:78:lift-door' && g.textContent === '202'));
});

test('DOM: обзор этажа — первый видимый stairs/lift показывает площадку и следующий walk, без дублей', () => {
  // первый видимый шаг на уровне 78 — stairs (индекс 1), перед ним шаг с другого этажа
  const steps = [
    { kind: 'walk', level: 121, points: [[10, 10], [90, 10]], from: 'p:121:door', to: 'j:121:x' },
    { kind: 'stairs', level: 78, points: [[300, 300]], from: 's:77:arr', to: 's:78:up' },
    { kind: 'walk', level: 78, points: [[300, 300], [300, 200], [650, 200]], from: 's:78:up', to: 'p:78:door' },
  ];
  const { container, map } = mountLabeled();
  map.show({ level: 78, steps, activeStep: -1 });
  const rootEl = rootOf(container);
  const active = byClass(rootEl, 'jmap-step-line').filter((l) => l.getAttribute('data-active') === '1');
  assert.deepEqual(active.map((l) => l.getAttribute('data-step-index')), ['2'], 'подсвечен следующий walk, не stairs');
  assert.equal(active[0].getAttribute('stroke-width'), '6');
  assert.equal(active[0].getAttribute('stroke'), '#255FF5');
  assert.ok(active[0].classList.contains('is-next'));
  const halo = byClass(rootEl, 'jmap-step-halo').find((h) => h.getAttribute('data-active') === '1');
  assert.equal(halo.getAttribute('stroke'), '#FFFFFF');
  assert.equal(halo.getAttribute('stroke-width'), '9');
  const chev = byClass(rootEl, 'jmap-chevron');
  assert.ok(chev.length >= 1);
  assert.ok(chev.every((c) => c.getAttribute('data-step-index') === '2' && c.classList.contains('is-next')));
  const markers = byClass(rootEl, 'jmap-marker');
  assert.equal(markers.length, 2, 'маркер площадки + красный финиш, без дублей');
  const kindM = markers.filter((m) => m.getAttribute('data-marker') === 'kind');
  assert.equal(kindM.length, 1);
  assert.equal(kindM[0].getAttribute('data-kind'), 'stairs');
  assert.deepEqual([parseTranslate(kindM[0]).x, parseTranslate(kindM[0]).y], [300, 300]);
  assert.equal(markers.filter((m) => ['start', 'route-start'].includes(m.getAttribute('data-marker'))).length, 0);
  const endM = markers.filter((m) => m.getAttribute('data-marker') === 'route-end');
  assert.equal(endM.length, 1);
  assert.deepEqual([parseTranslate(endM[0]).x, parseTranslate(endM[0]).y], [650, 200]);
  const labels = byClass(rootEl, 'jmap-end-label').map((g) => ({
    kind: g.getAttribute('data-label-kind'), id: g.getAttribute('data-for-id'), text: g.textContent,
  }));
  assert.equal(labels.filter((l) => l.kind === 'point' && l.id === 's:78:up').length, 1);
  assert.equal(labels.filter((l) => l.id === 's:78:up').length, 1, 'нет подписи от s:77:arr и дублей');
  assert.equal(labels.filter((l) => l.kind === 'end' && l.id === 'p:78:door').length, 1);
  assert.equal(labels.filter((l) => l.id === 'p:78:door').length, 1);
  // lift в обзоре — то же поведение
  const liftSteps = [
    { kind: 'lift', level: 78, points: [[300, 300]], from: 'l:77:x', to: 'l:78:lift' },
    { kind: 'walk', level: 78, points: [[300, 300], [500, 300]], from: 'l:78:lift', to: 'p:78:lift-door' },
  ];
  map.show({ level: 78, steps: liftSteps, activeStep: -1 });
  const rootL = rootOf(container);
  assert.deepEqual(byClass(rootL, 'jmap-step-line').filter((l) => l.getAttribute('data-active') === '1').map((l) => l.getAttribute('data-step-index')), ['1']);
  assert.equal(buildMarkerCount(rootL, 'kind'), 1);
  assert.equal(byClass(rootL, 'jmap-marker').find((m) => m.getAttribute('data-marker') === 'kind').getAttribute('data-kind'), 'lift');
  assert.equal(buildMarkerCount(rootL, 'route-end'), 1);
  // обзор: следующий walk не последний (дальше guide на другом уровне) — без красного финиша и его подписи
  const notFinal = [
    { kind: 'stairs', level: 78, points: [[300, 300]], from: 's:77:arr', to: 's:78:up' },
    { kind: 'walk', level: 78, points: [[300, 300], [500, 300]], from: 's:78:up', to: 'j:78:j1' },
    { kind: 'guide', level: 121, points: [[10, 10]], from: 'j:78:j1', to: 'j:121:x' },
  ];
  map.show({ level: 78, steps: notFinal, activeStep: -1 });
  const rootN = rootOf(container);
  assert.equal(buildMarkerCount(rootN, 'kind'), 1);
  assert.equal(buildMarkerCount(rootN, 'route-end'), 0);
  assert.equal(buildMarkerCount(rootN, 'end'), 0);
  assert.deepEqual(byClass(rootN, 'jmap-step-line').filter((l) => l.getAttribute('data-active') === '1').map((l) => l.getAttribute('data-step-index')), ['1']);
  // обзор: первый видимый stairs без следующего — один маркер и одна подпись площадки, без линий
  map.show({ level: 78, steps: [{ kind: 'stairs', level: 78, points: [[300, 300]], from: 's:77:arr', to: 's:78:up' }], activeStep: -1 });
  const rootS = rootOf(container);
  assert.equal(byClass(rootS, 'jmap-step-line').length, 0);
  assert.equal(byClass(rootS, 'jmap-marker').length, 1);
  assert.equal(byClass(rootS, 'jmap-marker')[0].getAttribute('data-marker'), 'kind');
  const lblS = byClass(rootS, 'jmap-end-label');
  assert.equal(lblS.length, 1);
  assert.equal(lblS[0].getAttribute('data-for-id'), 's:78:up');
});

test('DOM: камера stairs/lift охватывает площадку + следующий walk (в обе стороны), 390×662 inset, minSpan 4% составного ГУК', () => {
  const COMP_G = { ...COMP5, id: 9302, floor: 3, label: '3 этаж · 5 частей', w: 16924, h: 12232 };
  const opts = {
    atlas: { index: A },
    composites: { byId: new Map([[COMP_G.id, COMP_G]]), list: [COMP_G], anchors: ANCHORS },
    labelFor: (id) => LBL_V[id] || (id === 'p:9302:door' ? '511ю' : ''),
  };
  // 390×844: карта над нижним листом 128px → root 390×662, поля как sceneInsets() на мобильном
  const { container, map } = mountWith(opts, { w: 390, h: 662 });
  map.setInsets({ top: 54, right: 8, bottom: 8, left: 8 });
  const landing = [6900, 3500];
  const door = [7300, 3500];
  const mkSteps = (a, b) => [
    { kind: 'stairs', level: COMP_G.id, points: [landing], from: 's:122:right', to: 's:9302:down' },
    { kind: 'walk', level: COMP_G.id, points: [landing, [(a[0] + b[0]) / 2, 3430], b], from: 's:9302:down', to: 'p:9302:door' },
  ];
  const check = (label) => {
    const st = map.getState();
    const pL = { x: st.tx + landing[0] * st.k, y: st.ty + landing[1] * st.k };
    const pD = { x: st.tx + door[0] * st.k, y: st.ty + door[1] * st.k };
    const len = Math.hypot(pD.x - pL.x, pD.y - pL.y);
    assert.ok(len >= 120 && len <= 175, `${label}: маршрут ~400 ед. занимает ${len.toFixed(1)}px (ожидалось 120–175)`);
    // 3.5–4.5% baseSpan с учётом availW=254 (390−16−120): k в полосе 0.3335…0.4289
    assert.ok(st.k >= 0.333 && st.k <= 0.430, `${label}: k=${st.k}`);
    // площадка и конец walk помещаются с маркерами (радиус ~11.5) в контейнере с учётом inset
    for (const p of [pL, pD]) {
      assert.ok(p.x >= 8 + 11.5 && p.x <= 390 - 8 - 11.5, `${label}: x=${p.x}`);
      assert.ok(p.y >= 54 + 11.5 && p.y <= 662 - 8 - 11.5, `${label}: y=${p.y}`);
    }
    // центр объединённого bbox (площадка + точки walk) — в центре availRect
    assert.ok(Math.abs((pL.x + pD.x) / 2 - 195) < 1.5, `${label}: центр по X ${(pL.x + pD.x) / 2}`);
    const cyBBox = (Math.min(landing[1], door[1], 3430) + Math.max(landing[1], door[1], 3430)) / 2;
    assert.ok(Math.abs(st.ty + cyBBox * st.k - (54 + 600 / 2)) < 1e-6, `${label}: центр по Y bbox в availRect`);
  };
  map.show({ level: COMP_G.id, steps: mkSteps(landing, door), activeStep: 0 });
  check('прямое');
  // обратное направление/геометрия: площадка та же, walk уходит в другую сторону
  map.show({ level: COMP_G.id, steps: mkSteps(landing, [6500, 3500]), activeStep: 0 });
  const stR = map.getState();
  const pLr = { x: stR.tx + landing[0] * stR.k, y: stR.ty + landing[1] * stR.k };
  const pDr = { x: stR.tx + 6500 * stR.k, y: stR.ty + 3500 * stR.k };
  assert.ok(Math.abs(pLr.x - pDr.x) >= 120 && Math.abs(pLr.x - pDr.x) <= 175, 'обратное направление: та же читаемость');
  assert.ok(pLr.x >= 8 + 11.5 && pDr.x >= 8 + 11.5 && pLr.x <= 390 - 8 - 11.5 && pDr.x <= 390 - 8 - 11.5);
  // короткий walk сам по себе на составном этаже — тот же масштаб
  map.show({ level: COMP_G.id, steps: [{ kind: 'walk', level: COMP_G.id, points: [landing, door], from: 's:9302:down', to: 'p:9302:door' }], activeStep: 0 });
  const stW = map.getState();
  const lenW = Math.abs(door[0] - landing[0]) * stW.k;
  assert.ok(lenW >= 120 && lenW <= 175, `короткий walk на сборке: ${lenW.toFixed(1)}px`);
  // обзор этажа с той же парой шагов — тоже читаемо
  map.show({ level: COMP_G.id, steps: mkSteps(landing, door), activeStep: -1 });
  const stO = map.getState();
  const lenO = Math.abs(door[0] - landing[0]) * stO.k;
  assert.ok(lenO >= 120 && lenO <= 175, `обзор сборки: ${lenO.toFixed(1)}px`);
  // одиночный лист сохраняет прежний minSpan 12% (не 4%): короткий walk не приближается втрое сильнее
  const single = mountWith({ atlas: { index: A }, labelFor: (id) => LBL_V[id] || '' });
  single.map.show({ level: 78, steps: [{ kind: 'walk', level: 78, points: [[100, 100], [200, 100]], from: 'a', to: 'b' }], activeStep: 0 });
  const kSingle = single.map.getState().k;
  assert.ok(kSingle < 6, `одиночный лист: k=${kSingle} (ожидалось ≈4.83 по minSpan 12%, без нового 4%)`);
});

test('DOM: выбор шага — 320ms по текущей кривой, reduced motion/без анимации сразу, pan не сбрасывается', () => {
  const origPerf = Object.getOwnPropertyDescriptor(globalThis, 'performance');
  const origRaf = globalThis.requestAnimationFrame;
  const origCaf = globalThis.cancelAnimationFrame;
  let now = 1000;
  let rafQ = new Map();
  let rafSeq = 0;
  const flush = (dt) => {
    now += dt;
    const q = [...rafQ.entries()];
    rafQ.clear();
    for (const [, cb] of q) cb(now);
  };
  try {
    installDom();
    Object.defineProperty(globalThis, 'performance', { value: { now: () => now }, configurable: true });
    globalThis.requestAnimationFrame = (cb) => { const id = ++rafSeq; rafQ.set(id, cb); return id; };
    globalThis.cancelAnimationFrame = (id) => { rafQ.delete(id); };
    const container = new FakeEl('div');
    container.clientWidth = 1200;
    container.clientHeight = 700;
    const map = mountJourneyMap(container, {
      atlas: { index: A },
      labelFor: (id) => LBL_V[id] || '',
      reducedMotion: () => false,
      fetch: false,
    });
    const steps = [
      { kind: 'walk', level: 78, points: [[100, 100], [900, 100]], from: 'a', to: 'b' },
      { kind: 'walk', level: 78, points: [[100, 700], [300, 700]], from: 'b', to: 'c' },
    ];
    map.show({ level: 78, steps, activeStep: 0 });
    const start = { ...map.getState() };
    assert.equal(rafQ.size, 0, 'show без анимации');
    map.setActiveStep(1);
    // отклик DOM сразу: активная линия и пины шага 1 уже в разметке, камера ещё стартует
    const rootEl = rootOf(container);
    assert.deepEqual(byClass(rootEl, 'jmap-step-line').filter((l) => l.getAttribute('data-active') === '1').map((l) => l.getAttribute('data-step-index')), ['1']);
    assert.equal(rafQ.size, 1, 'запущен кадр перехода');
    // одинаковые insets/размер не прерывают переход
    map.setInsets({ top: 0, right: 0, bottom: 0, left: 0 });
    map.resize();
    assert.equal(rafQ.size, 1, 'анимация не сброшена resize/setInsets без изменений');
    const beforeFrame = { ...map.getState() };
    assert.deepEqual(beforeFrame, start, 'до кадра камера не прыгает');
    flush(160);
    const mid = { ...map.getState() };
    assert.equal(rafQ.size, 1, 'второй кадр запланирован');
    flush(160);
    const end = { ...map.getState() };
    assert.equal(rafQ.size, 0, 'переход завершён за 320ms');
    const ease = 1 - Math.pow(1 - 0.5, 3);
    assert.ok(Math.abs(mid.k - (start.k + (end.k - start.k) * ease)) < 1e-9, 'текущая кривая easeOutCubic на середине');
    assert.ok(Math.abs(mid.tx - (start.tx + (end.tx - start.tx) * ease)) < 1e-9);
    assert.ok(Math.abs(mid.ty - (start.ty + (end.ty - start.ty) * ease)) < 1e-9);
    assert.ok(Math.abs(end.k - start.k) > 1e-6 && Math.abs(mid.k - end.k) > 1e-6);
    // animate:false — мгновенно
    map.setActiveStep(0, { animate: false });
    assert.equal(rafQ.size, 0);
    const instantBack = { ...map.getState() };
    assert.ok(Math.abs(instantBack.k - start.k) < 1e-6 && Math.abs(instantBack.tx - start.tx) < 1e-6);
    // pan не сбрасывается resize/setInsets с теми же полями
    const svg = walk(rootEl, (n) => n.classList.contains('jmap-svg'))[0];
    const beforePan = { ...map.getState() };
    svg.dispatch('pointerdown', { pointerId: 7, pointerType: 'touch', button: 0, clientX: 400, clientY: 300 });
    svg.dispatch('pointermove', { pointerId: 7, pointerType: 'touch', clientX: 452, clientY: 333 });
    svg.dispatch('pointerup', { pointerId: 7, pointerType: 'touch', clientX: 452, clientY: 333 });
    const afterPan = { ...map.getState() };
    assert.ok(Math.abs(afterPan.tx - beforePan.tx - 52) < 1e-6 && Math.abs(afterPan.ty - beforePan.ty - 33) < 1e-6, 'pan применился');
    map.resize();
    map.setInsets({ top: 0, right: 0, bottom: 0, left: 0 });
    const afterPan2 = { ...map.getState() };
    assert.ok(Math.abs(afterPan2.tx - afterPan.tx) < 1e-6 && Math.abs(afterPan2.ty - afterPan.ty) < 1e-6 && Math.abs(afterPan2.k - afterPan.k) < 1e-6, 'камера после pan сохранена');
    map.destroy();

    // reduced motion: выбор шага мгновенно, без кадров анимации
    installDom();
    globalThis.requestAnimationFrame = (cb) => { const id = ++rafSeq; rafQ.set(id, cb); return id; };
    globalThis.cancelAnimationFrame = (id) => { rafQ.delete(id); };
    const c2 = new FakeEl('div');
    c2.clientWidth = 1200;
    c2.clientHeight = 700;
    const map2 = mountJourneyMap(c2, {
      atlas: { index: A },
      labelFor: (id) => LBL_V[id] || '',
      reducedMotion: () => true,
      fetch: false,
    });
    map2.show({ level: 78, steps: verticalCaseFwd(), activeStep: -1 });
    assert.equal(rafQ.size, 0);
    map2.setActiveStep(0);
    assert.equal(rafQ.size, 0, 'reduced motion: без анимации');
    // отклик сразу: линия следующего walk и маркер площадки уже на месте, камера сразу в цели
    const root2 = rootOf(c2);
    assert.deepEqual(byClass(root2, 'jmap-step-line').filter((l) => l.getAttribute('data-active') === '1').map((l) => l.getAttribute('data-step-index')), ['1']);
    assert.equal(buildMarkerCount(root2, 'kind'), 1);
    const st2 = map2.getState();
    const expectedK = Math.min((1200 - 120) / (600 - 300 + 120), (700 - 120) / (300 - 120 + 120));
    // bbox площадки (300,300) и walk (300,300..600,120): bw=300, bh=180; minSpan листа 120 => bw=max(300,120)=300, bh=max(180,120)=180
    const expK = Math.min(1080 / 300, 580 / 180);
    void expectedK;
    assert.ok(Math.abs(st2.k - expK) < 1e-9, `камера сразу в цели: ${st2.k} vs ${expK}`);
    map2.destroy();
  } finally {
    Object.defineProperty(globalThis, 'performance', origPerf);
    globalThis.requestAnimationFrame = origRaf;
    globalThis.cancelAnimationFrame = origCaf;
  }
});

// ═════════════════════════════ guide между двумя walk: «Отсюда» / «Продолжение» ═════════════════════════════

const COMP_GUIDE = { ...COMP5, id: 9303, floor: 3, label: '3 этаж · 5 частей', w: 16924, h: 12232 };
const LBL_GUIDE = {
  's:9303:a': 'Старт',
  's:9303:b': 'Финиш',
  'g:from': 'Начало перехода',
  'g:to': 'Ориентир',
  'g:other': 'Другое место',
};

function guideMount(size) {
  return mountWith({
    atlas: { index: A },
    composites: { byId: new Map([[COMP_GUIDE.id, COMP_GUIDE]]), list: [COMP_GUIDE], anchors: ANCHORS },
    labelFor: (id) => LBL_GUIDE[id] || '',
  }, size);
}

function guidePairSteps() {
  return [
    { kind: 'walk', level: 9303, points: [[6850, 5884], [6850, 6014.7]], from: 's:9303:a', to: 'g:from' },
    { kind: 'guide', level: 9303, points: [[6620, 6692.62]], from: 'g:from', to: 'g:to' },
    { kind: 'walk', level: 9303, points: [[6620, 6692.62], [6100, 8500]], from: 'g:to', to: 's:9303:b' },
  ];
}

function guideLabelRects(container, map) {
  const rootEl = rootOf(container);
  const st = map.getState();
  return byClass(rootEl, 'jmap-end-label').map((g) => {
    const tr = parseTranslate(g);
    const m = String(g.getAttribute('transform') || '').match(/translate\([^)]*\)\s+scale\(([^)]+)\)\s+translate\(([-0-9.eE]+)\s+([-0-9.eE]+)\)/);
    const r = g.children.find((c) => c.tagName === 'rect');
    const w = Number(r.getAttribute('width'));
    const h = Number(r.getAttribute('height'));
    const dx = m ? Number(m[2]) : 0;
    const dy = m ? Number(m[3]) : 0;
    return {
      x: st.tx + tr.x * st.k + dx,
      y: st.ty + tr.y * st.k + dy,
      w, h,
      text: g.textContent,
      kind: g.getAttribute('data-label-kind'),
      id: g.getAttribute('data-for-id'),
      ax: tr.x, ay: tr.y,
      visible: g.style.display !== 'none',
    };
  });
}

function assertLabelRectsClean(rects, avail, name) {
  assert.equal(rects.length, 2, `${name}: две подписи`);
  for (const r of rects) {
    assert.ok(r.visible, `${name}: подпись «${r.text}» видима`);
    assert.ok(r.x >= avail.x + 3.5 && r.y >= avail.y + 3.5 && r.x + r.w <= avail.x + avail.w - 3.5 && r.y + r.h <= avail.y + avail.h - 3.5,
      `${name}: подпись «${r.text}» внутри свободной области без прижатия к краю: ${JSON.stringify(r)}`);
  }
  for (let i = 0; i < rects.length; i++) {
    for (let j = i + 1; j < rects.length; j++) {
      const a = rects[i]; const b = rects[j];
      const overlap = !(a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y);
      assert.equal(overlap, false, `${name}: подписи «${a.text}» и «${b.text}» не налезают`);
    }
  }
}

test('DOM: выбранный guide между двумя walk — два спокойных пина i, «Отсюда» и «Продолжение», без линии/стрелок через пробел', () => {
  const steps = guidePairSteps();
  const A = [6850, 6014.7];
  const B = [6620, 6692.62];

  // 390×844: карта над нижним листом → 390×662, мобильные поля
  const { container, map } = guideMount({ w: 390, h: 662 });
  map.setInsets({ top: 54, right: 8, bottom: 8, left: 8 });
  map.show({ level: 9303, steps, activeStep: 1 });
  let rootEl = rootOf(container);
  // два спокойных маркера-пина i в точках «Отсюда» (конец прошлого walk) и «Продолжение» (guide/старт следующего)
  const markers = byClass(rootEl, 'jmap-marker');
  assert.equal(markers.length, 2, 'два маркера, без дубля и без старого одиночного');
  for (const m of markers) {
    assert.equal(m.getAttribute('data-marker'), 'kind');
    assert.equal(m.getAttribute('data-kind'), 'guide');
    assert.equal(m.getAttribute('data-step-index'), '1');
    assert.ok(m.children.some((c) => c.tagName === 'text' && c.textContent === 'i'), 'в стиле пина i');
  }
  const mPts = markers.map(parseTranslate).map((t) => [t.x, t.y]);
  assert.ok(mPts.some((p) => Math.hypot(p[0] - A[0], p[1] - A[1]) < 1e-6), 'маркер «Отсюда» в конце предыдущего walk');
  assert.ok(mPts.some((p) => Math.hypot(p[0] - B[0], p[1] - B[1]) < 1e-6), 'маркер «Продолжение» в точке guide/старте следующего');
  // семантика guide: сам guide линией не чертится; между точками нет активной линии и стрелок поперёк пробела
  const activeLines = byClass(rootEl, 'jmap-step-line').filter((l) => l.getAttribute('data-active') === '1');
  assert.equal(activeLines.length, 0, 'нет активной линии через guide-пробел');
  assert.equal(byClass(rootEl, 'jmap-chevron').length, 0, 'нет стрелок поперёк пробела');
  assert.equal(byClass(rootEl, 'jmap-step-line').filter((l) => l.getAttribute('data-step-index') === '1').length, 0, 'guide не чертится');
  assert.deepEqual(byClass(rootEl, 'jmap-step-line').map((l) => l.getAttribute('data-step-index')).sort(), ['0', '2'], 'walk остаются обычными неактивными линиями');
  // подписи в стиле текущих: jmap-end-label, спокойные, с текстами «Отсюда» / «Продолжение», без «Ориентир»
  const rects = guideLabelRects(container, map);
  assert.equal(rects.length, 2);
  const lFrom = rects.find((r) => r.text === 'Отсюда');
  const lTo = rects.find((r) => r.text === 'Продолжение');
  assert.ok(lFrom && lTo, `тексты подписей: ${rects.map((r) => r.text)}`);
  assert.ok(!rects.some((r) => r.text === 'Ориентир'), 'старая подпись не дублируется');
  assert.ok(Math.hypot(lFrom.ax - A[0], lFrom.ay - A[1]) < 1e-6, '«Отсюда» привязана к концу прошлого walk');
  assert.ok(Math.hypot(lTo.ax - B[0], lTo.ay - B[1]) < 1e-6, '«Продолжение» привязана к точке guide');
  for (const r of rects) {
    assert.equal(r.kind, 'point');
    assert.equal(r.id, r.text === 'Отсюда' ? 'g:from' : 'g:to');
  }
  assertLabelRectsClean(rects, { x: 8, y: 54, w: 374, h: 600 }, '390');
  // камера кадрирует ОДНОВРЕМЕННО обе точки: обе в свободной области, без прижатия к краям, центр bbox — в центре
  const st = map.getState();
  const sA = { x: st.tx + A[0] * st.k, y: st.ty + A[1] * st.k };
  const sB = { x: st.tx + B[0] * st.k, y: st.ty + B[1] * st.k };
  for (const [name, sp] of [['Отсюда', sA], ['Продолжение', sB]]) {
    assert.ok(sp.x >= 8 + 20 && sp.x <= 382 - 20 && sp.y >= 54 + 20 && sp.y <= 654 - 20, `${name} в кадре с запасом: ${sp.x.toFixed(1)}, ${sp.y.toFixed(1)}`);
  }
  assert.ok(Math.abs((sA.x + sB.x) / 2 - 195) < 1.5, 'центр кадра по X — середина пары');
  assert.ok(Math.abs((sA.y + sB.y) / 2 - (54 + 300)) < 1.5, 'центр кадра по Y — середина пары');
  // маркеры не налезают на подписи
  for (const r of rects) {
    for (const sp of [sA, sB]) {
      const nx = Math.max(r.x, Math.min(sp.x, r.x + r.w));
      const ny = Math.max(r.y, Math.min(sp.y, r.y + r.h));
      assert.ok(Math.hypot(sp.x - nx, sp.y - ny) >= 9.5 + 1.5, `подпись «${r.text}» не налезает на пин`);
    }
  }

  // крупный масштаб (1440×846, панель слева ~418): точки не прижаты к краям, подписи обе видны и не налезают
  const big = guideMount({ w: 1440, h: 846 });
  big.map.setInsets({ top: 14, right: 18, bottom: 14, left: 418 });
  big.map.show({ level: 9303, steps, activeStep: 1 });
  const availBig = { x: 418, y: 14, w: 1440 - 418 - 18, h: 846 - 14 - 14 };
  const rectsBig = guideLabelRects(big.container, big.map);
  assertLabelRectsClean(rectsBig, availBig, '1440');
  const stBig = big.map.getState();
  const bA = { x: stBig.tx + A[0] * stBig.k, y: stBig.ty + A[1] * stBig.k };
  const bB = { x: stBig.tx + B[0] * stBig.k, y: stBig.ty + B[1] * stBig.k };
  for (const sp of [bA, bB]) {
    assert.ok(sp.x >= availBig.x + 40 && sp.x <= availBig.x + availBig.w - 40 && sp.y >= availBig.y + 40 && sp.y <= availBig.y + availBig.h - 40,
      `крупный масштаб: пин не прижат к краям: ${sp.x.toFixed(1)}, ${sp.y.toFixed(1)}`);
  }
  // при увеличении (zoom) подписи не прибиваются к краям: либо внутри свободной области, либо скрыты
  big.map.zoomBy(1.6);
  const rectsZoom = guideLabelRects(big.container, big.map);
  for (const r of rectsZoom) {
    if (!r.visible) continue;
    assert.ok(r.x >= availBig.x && r.y >= availBig.y && r.x + r.w <= availBig.x + availBig.w && r.y + r.h <= availBig.y + availBig.h, 'после зума подпись не выходит за поля');
  }
});

test('DOM: guide — обратное направление, несовпадения from/to/уровня и короткий «в упор» дают прежнее поведение', () => {
  const A = [6850, 6014.7];
  const B = [6620, 6692.62];
  const { container, map } = guideMount({ w: 390, h: 662 });
  map.setInsets({ top: 54, right: 8, bottom: 8, left: 8 });
  const fallbackCheck = (label) => {
    const rootEl = rootOf(container);
    const markers = byClass(rootEl, 'jmap-marker');
    assert.equal(markers.length, 1, `${label}: один прежний маркер`);
    assert.equal(markers[0].getAttribute('data-marker'), 'kind');
    assert.equal(markers[0].getAttribute('data-kind'), 'guide');
    const tr = parseTranslate(markers[0]);
    assert.ok(Math.hypot(tr.x - B[0], tr.y - B[1]) < 1e-6, `${label}: маркер в точке guide`);
    const labels = guideLabelRects(container, map);
    assert.equal(labels.length, 1, `${label}: одна прежняя подпись`);
    assert.equal(labels[0].text, 'Ориентир', `${label}: текущая подпись`);
    assert.ok(!labels.some((l) => l.text === 'Отсюда' || l.text === 'Продолжение'));
    assert.equal(byClass(rootEl, 'jmap-step-line').filter((l) => l.getAttribute('data-active') === '1').length, 0, `${label}: guide не чертится`);
    assert.equal(byClass(rootEl, 'jmap-chevron').length, 0);
  };

  // обратное направление: Отсюда — конец предыдущего walk (здесь бывший «to»), Продолжение — guide/старт следующего
  const rev = [
    { kind: 'walk', level: 9303, points: [[6100, 8500], [6620, 6692.62]], from: 's:9303:b', to: 'g:to' },
    { kind: 'guide', level: 9303, points: [[6850, 6014.7]], from: 'g:to', to: 'g:from' },
    { kind: 'walk', level: 9303, points: [[6850, 6014.7], [6850, 5884]], from: 'g:from', to: 's:9303:a' },
  ];
  map.show({ level: 9303, steps: rev, activeStep: 1 });
  let rects = guideLabelRects(container, map);
  let lFrom = rects.find((r) => r.text === 'Отсюда');
  let lTo = rects.find((r) => r.text === 'Продолжение');
  assert.ok(lFrom && lTo, 'обратное направление: обе подписи');
  assert.ok(Math.hypot(lFrom.ax - B[0], lFrom.ay - B[1]) < 1e-6, 'обратное: «Отсюда» в конце предыдущего walk');
  assert.ok(Math.hypot(lTo.ax - A[0], lTo.ay - A[1]) < 1e-6, 'обратное: «Продолжение» в точке guide');
  assertLabelRectsClean(rects, { x: 8, y: 54, w: 374, h: 600 }, '390 обратное');

  // несовпадение prev.to !== guide.from
  const badPrev = guidePairSteps();
  badPrev[0] = { ...badPrev[0], to: 'g:other' };
  map.show({ level: 9303, steps: badPrev, activeStep: 1 });
  fallbackCheck('prev.to ≠ guide.from');
  // несовпадение guide.to !== next.from
  const badNext = guidePairSteps();
  badNext[2] = { ...badNext[2], from: 'g:other' };
  map.show({ level: 9303, steps: badNext, activeStep: 1 });
  fallbackCheck('guide.to ≠ next.from');
  // другой уровень у предыдущего/следующего walk
  const badLvl = guidePairSteps();
  badLvl[0] = { ...badLvl[0], level: 78 };
  map.show({ level: 9303, steps: badLvl, activeStep: 1 });
  fallbackCheck('прошлый walk с другого уровня');
  const badLvl2 = guidePairSteps();
  badLvl2[2] = { ...badLvl2[2], level: 78 };
  map.show({ level: 9303, steps: badLvl2, activeStep: 1 });
  fallbackCheck('следующий walk с другого уровня');
  // следующий шаг не walk (gap) — связь не строится
  const badGap = guidePairSteps();
  badGap[2] = { kind: 'gap', level: 9303, points: [[6620, 6692.62]], from: 'g:to', to: 's:9303:b' };
  map.show({ level: 9303, steps: badGap, activeStep: 1 });
  fallbackCheck('после guide gap');
  // нет предыдущего/следующего
  map.show({ level: 9303, steps: [guidePairSteps()[1]], activeStep: 0 });
  fallbackCheck('одиночный guide');

  // короткий guide «в упор» (точки рядом): на 390 нет места — прежнее поведение, без пары подписей и налезаний
  const shortSteps = (d) => [
    { kind: 'walk', level: 9303, points: [[6850, 5900], [6850, 6000]], from: 's:9303:a', to: 'g:from' },
    { kind: 'guide', level: 9303, points: [[6850, 6000 + d]], from: 'g:from', to: 'g:to' },
    { kind: 'walk', level: 9303, points: [[6850, 6000 + d], [6100, 8500]], from: 'g:to', to: 's:9303:b' },
  ];
  const shortB = [6850, 6004];
  const checkShortFallback = (label) => {
    const rootEl = rootOf(container);
    const markers = byClass(rootEl, 'jmap-marker');
    assert.equal(markers.length, 1, `${label}: один маркер`);
    const tr = parseTranslate(markers[0]);
    assert.ok(Math.hypot(tr.x - shortB[0], tr.y - shortB[1]) < 1e-6);
    const labels = guideLabelRects(container, map);
    assert.equal(labels.length, 1, `${label}: одна подпись`);
    assert.equal(labels[0].text, 'Ориентир');
    assert.equal(byClass(rootEl, 'jmap-chevron').length, 0);
  };
  map.show({ level: 9303, steps: shortSteps(4), activeStep: 1 });
  checkShortFallback('короткий guide 4 ед. на 390');
  // тот же короткий guide на крупном экране: места хватает (масштаб больше) — показываем пару без прижатия к краям
  const big = guideMount({ w: 1440, h: 846 });
  big.map.setInsets({ top: 14, right: 18, bottom: 14, left: 418 });
  big.map.show({ level: 9303, steps: shortSteps(40), activeStep: 1 });
  const availBig = { x: 418, y: 14, w: 1440 - 418 - 18, h: 846 - 14 - 14 };
  const bigRects = guideLabelRects(big.container, big.map);
  const bigMarkers = byClass(rootOf(big.container), 'jmap-marker');
  assert.equal(bigMarkers.length, 2, 'крупный масштаб: короткому guide 40 ед. хватает места для пары');
  assertLabelRectsClean(bigRects, availBig, '1440 короткий guide');
  const stBig = big.map.getState();
  for (const p of [[6850, 6000], [6850, 6040]]) {
    const sx = stBig.tx + p[0] * stBig.k;
    const sy = stBig.ty + p[1] * stBig.k;
    assert.ok(sx >= availBig.x + 40 && sx <= availBig.x + availBig.w - 40 && sy >= availBig.y + 40 && sy <= availBig.y + availBig.h - 40, 'короткий guide на крупном экране не прижат к краям');
  }
});

// ── Реальная сеть: новые стыки 9102 без guide (смежные walk) и оставшиеся guide/gap ──
const REAL_NET = (() => {
  const pub = path.join(root, 'public');
  const netFiles = ['guk', 'tower', 'ulk', 'street', 'other', 'access', 'palace', 'links', 'halls', 'extra', 'upper', 'rooms', 'letters'];
  const paths = netFiles.map((n) => path.join(pub, 'network', `${n}.json`));
  if (!paths.every((f) => fs.existsSync(f))) return null;
  const chunks = paths.map((f) => JSON.parse(fs.readFileSync(f, 'utf8')));
  const atlasReal = JSON.parse(fs.readFileSync(path.join(pub, 'atlas', 'index.json'), 'utf8'));
  const compRaw = JSON.parse(fs.readFileSync(path.join(pub, 'data', 'composites.json'), 'utf8'));
  const index = buildJourneyIndex(chunks, atlasReal, compRaw);
  const compList = compRaw.composites.slice().sort((a, b) => a.floor - b.floor);
  const compById = new Map(compList.map((c) => [c.id, c]));
  const labelFor = (id) => {
    const n = index.byId.get(id);
    return n ? (n.displayLabel || n.label || 'Ориентир') : '';
  };
  const plan = (a, b) => {
    const fa = searchJourney(index, a, 5).find((x) => x.kind === 'room');
    const fb = searchJourney(index, b, 5).find((x) => x.kind === 'room');
    assert.ok(fa && fb, `поиск ${a}/${b}`);
    return planJourney(index, [fa.id, fb.id], {});
  };
  // Точный маршрут по id узлов сети (без поисковой подмены): для проверки конкретных guide/gap.
  const planIds = (aId, bId) => {
    assert.ok(index.byId.has(aId), `узел ${aId}`);
    assert.ok(index.byId.has(bId), `узел ${bId}`);
    return planJourney(index, [aId, bId], {});
  };
  const mount = (size) => mountWith({
    atlas: { index: atlasReal },
    composites: { byId: compById, list: compList, anchors: compRaw.anchors },
    labelFor,
  }, size);
  return { plan, planIds, mount };
})();

function linesByActive(rootEl) {
  const lines = byClass(rootEl, 'jmap-step-line');
  const act = lines.filter((l) => l.getAttribute('data-active') === '1');
  const inact = lines.filter((l) => l.getAttribute('data-active') === '0');
  return { lines, act, inact };
}

function trimArcPx(pts, trimmedPt, k, fromEnd = false) {
  const P = fromEnd ? pts.slice().reverse() : pts;
  let total = 0;
  let best = Infinity;
  for (let i = 0; i < P.length - 1; i++) {
    const a = P[i]; const b = P[i + 1];
    const dx = b[0] - a[0]; const dy = b[1] - a[1];
    const L = Math.hypot(dx, dy);
    if (L < 1e-9) continue;
    const t = Math.max(0, Math.min(1, ((trimmedPt[0] - a[0]) * dx + (trimmedPt[1] - a[1]) * dy) / (L * L)));
    const q = [a[0] + dx * t, a[1] + dy * t];
    if (Math.hypot(trimmedPt[0] - q[0], trimmedPt[1] - q[1]) * k < 0.3) best = Math.min(best, (total + L * t) * k);
    total += L;
  }
  return best;
}

function assertBrightWithArrows(rootEl, idxList, label, opts = {}) {
  const { act, inact } = linesByActive(rootEl);
  assert.deepEqual(act.map((l) => l.getAttribute('data-step-index')).sort(), idxList.map(String).sort(), `${label}: яркие линии ${idxList}`);
  if (opts.allowInactive) assert.ok(inact.every((l) => l.getAttribute('opacity') === '0.34'), `${label}: остальные линии обычные неактивные`);
  else assert.equal(inact.length, 0, `${label}: неактивных/выцветших линий нет`);
  for (const l of act) {
    assert.equal(l.getAttribute('stroke'), '#255FF5', `${label}: синий трек`);
    assert.equal(l.getAttribute('stroke-width'), '6');
    assert.equal(l.getAttribute('opacity'), '1', `${label}: 100% без выцветания`);
    assert.equal(l.classList.contains('is-next'), false, `${label}: не мягкий следующий`);
    const halo = byClass(rootEl, 'jmap-step-halo').find((h) => h.getAttribute('data-step-index') === l.getAttribute('data-step-index'));
    assert.ok(halo && halo.classList.contains('is-active'), `${label}: белый ореол на каждом шаге цепочки`);
    assert.equal(halo.getAttribute('stroke'), '#FFFFFF');
    assert.equal(halo.getAttribute('stroke-width'), '9');
    assert.equal(halo.getAttribute('opacity'), '1');
  }
  const chev = byClass(rootEl, 'jmap-chevron');
  const chevIdx = new Set(chev.map((c) => c.getAttribute('data-step-index')));
  for (const idx of idxList) assert.ok(chevIdx.has(String(idx)), `${label}: стрелки на шаге ${idx}`);
  assert.ok(chev.every((c) => idxList.map(String).includes(c.getAttribute('data-step-index')) && !c.classList.contains('is-next')), `${label}: стрелки только на цепочке и не мягкие`);
}

function assertNoTransferLabels(container, map, label) {
  const labels = liveEndLabels(container, map);
  for (const l of labels) {
    assert.ok(!/Переход · шаг|Продолжение|Отсюда/.test(l.text), `${label}: нет ложной подписи пересадки «${l.text}»`);
  }
  return labels;
}

function seamUntrimmed(rootEl, aIdx, bIdx, seam, k, label) {
  const dA = dPoints(byClass(rootEl, 'jmap-step-line').find((l) => l.getAttribute('data-step-index') === String(aIdx)).getAttribute('d'));
  const dB = dPoints(byClass(rootEl, 'jmap-step-line').find((l) => l.getAttribute('data-step-index') === String(bIdx)).getAttribute('d'));
  const la = dA[dA.length - 1];
  const fb = dB[0];
  assert.ok(Math.hypot(la[0] - seam[0], la[1] - seam[1]) * k < 0.35, `${label}: линия шага ${aIdx} доходит до шва без обрезки`);
  assert.ok(Math.hypot(fb[0] - seam[0], fb[1] - seam[1]) * k < 0.35, `${label}: линия шага ${bIdx} начинается в шве без обрезки`);
}

test('DOM: 319 ↔ 511ю — новый маршрут 8 шагов без guide: обзор 9102 — оба смежных walk яркие 100% со стрелками, без ложных пинов (реальная сеть)', () => {
  if (!REAL_NET) return;
  const fwd = REAL_NET.plan('319', '511ю');
  const rev = REAL_NET.plan('511ю', '319');
  assert.equal(fwd.status, 'ok', fwd.message);
  assert.equal(rev.status, 'ok', rev.message);
  assert.equal(fwd.steps.length, 8, '319→511ю: 8 шагов');
  assert.equal(rev.steps.length, 8, '511ю→319: 8 шагов');
  assert.deepEqual(fwd.steps.map((s) => s.kind), ['walk', 'stairs', 'walk', 'walk', 'stairs', 'walk', 'stairs', 'walk']);
  assert.deepEqual(rev.steps.map((s) => s.kind), ['walk', 'stairs', 'walk', 'stairs', 'walk', 'walk', 'stairs', 'walk']);
  assert.ok(!fwd.steps.some((s) => s.kind === 'guide') && !rev.steps.some((s) => s.kind === 'guide'), 'guide на стыках больше нет');
  // 9102: лестница прихода + два смежных walk с общим швом, затем лестница на другой этаж
  for (const [steps, sIdx, w1, w2, nxt] of [[fwd.steps, 1, 2, 3, 4], [rev.steps, 3, 4, 5, 6]]) {
    assert.equal(steps[sIdx].kind, 'stairs');
    assert.equal(steps[sIdx].level, steps[w1].level, 'площадка и walk на 9102');
    assert.equal(steps[w1].level, steps[w2].level);
    assert.equal(steps[nxt].kind, 'stairs');
    assert.equal(steps[nxt].level !== steps[w1].level, true, 'следующая вертикаль уже на другом этаже');
    const pa = steps[w1].points; const pb = steps[w2].points;
    const seam = [pa[pa.length - 1][0], pa[pa.length - 1][1]];
    assert.ok(Math.hypot(seam[0] - pb[0][0], seam[1] - pb[0][1]) <= 1, 'общий конец смежных walk');
    assert.deepEqual([seam[0], seam[1]], [pb[0][0], pb[0][1]]);
  }
  const size = { w: 390, h: 662 };
  const ins = { top: 54, right: 8, bottom: 8, left: 8 };
  for (const [label, steps, sIdx, w1, w2, nxt] of [['319→511ю', fwd.steps, 1, 2, 3, 4], ['511ю→319', rev.steps, 3, 4, 5, 6]]) {
    const m = REAL_NET.mount(size);
    m.map.setInsets(ins);
    const level = steps[w1].level;
    assert.equal(level, 9102);
    // 1) обзор этажа 9102: серия смежных walk после лестницы — целиком 100% с ореолом и стрелками
    m.map.show({ level, steps, activeStep: -1 });
    let rootEl = rootOf(m.container);
    assertBrightWithArrows(rootEl, [w1, w2], `${label} обзор 9102`);
    const markers = byClass(rootEl, 'jmap-marker');
    assert.equal(markers.filter((k) => k.getAttribute('data-marker') === 'kind' && k.getAttribute('data-kind') === 'guide').length, 0, `${label}: без пинов пересадки`);
    const kindM = markers.filter((k) => k.getAttribute('data-marker') === 'kind');
    assert.equal(kindM.length, 1, `${label}: только маркер площадки лестницы`);
    assert.equal(kindM[0].getAttribute('data-kind'), 'stairs');
    const stairsPts = steps[sIdx].points;
    const sp = stairsPts[stairsPts.length - 1];
    const kt = parseTranslate(kindM[0]);
    assert.ok(Math.hypot(kt.x - sp[0], kt.y - sp[1]) < 1e-3, `${label}: маркер на площадке прихода`);
    assert.equal(markers.filter((k) => ['route-end', 'end', 'start', 'route-start'].includes(k.getAttribute('data-marker'))).length, 0, `${label}: промежуточный этаж без финишных пинов`);
    const labels = assertNoTransferLabels(m.container, m.map, label);
    assert.equal(labels.length, 1, `${label}: одна подпись площадки`);
    assert.equal(labels[0].id, steps[sIdx].to);
    assert.equal(labels[0].kind, 'point');
    // линия непрерывна на шве и подрезана под маркером площадки
    const st = m.map.getState();
    const seam = steps[w2].points[0];
    seamUntrimmed(rootEl, w1, w2, seam, st.k, `${label} обзор`);
    const dW1 = dPoints(byClass(rootEl, 'jmap-step-line').find((l) => l.getAttribute('data-step-index') === String(w1)).getAttribute('d'));
    assert.ok(Math.abs(trimArcPx(steps[w1].points, dW1[0], st.k) - 12) < 0.3, `${label}: старт подрезан под маркером площадки (12px по линии)`);
    // 2) активный отдельный шаг walk: только он яркий, второй — 0.34 без стрелок
    m.map.show({ level, steps, activeStep: w2 });
    rootEl = rootOf(m.container);
    let la = linesByActive(rootEl);
    assert.deepEqual(la.act.map((l) => l.getAttribute('data-step-index')), [String(w2)]);
    assert.equal(la.act[0].getAttribute('opacity'), '1');
    assert.equal(la.act[0].classList.contains('is-next'), false);
    assert.equal(la.inact.length, 1);
    assert.equal(la.inact[0].getAttribute('data-step-index'), String(w1));
    assert.equal(la.inact[0].getAttribute('opacity'), '0.34');
    assert.ok(byClass(rootEl, 'jmap-chevron').every((c) => c.getAttribute('data-step-index') === String(w2)), `${label}: активный walk без чужих стрелок`);
    // 3) выбранная лестница прихода: следующий walk мягко (0.72, is-next), как раньше; второй — 0.34
    m.map.show({ level, steps, activeStep: sIdx });
    rootEl = rootOf(m.container);
    la = linesByActive(rootEl);
    assert.deepEqual(la.act.map((l) => l.getAttribute('data-step-index')), [String(w1)]);
    assert.equal(la.act[0].getAttribute('opacity'), '0.72');
    assert.ok(la.act[0].classList.contains('is-next'));
    assert.deepEqual(la.inact.map((l) => l.getAttribute('data-step-index')), [String(w2)]);
    assert.equal(la.inact[0].getAttribute('opacity'), '0.34');
    assert.ok(byClass(rootEl, 'jmap-chevron').every((c) => c.getAttribute('data-step-index') === String(w1) && c.classList.contains('is-next')));
    m.map.destroy();
  }
});

test('DOM: 253 ↔ 279 — два walk 9102 без guide: обзор — непрерывная яркая линия 100% со стрелками, только два пина и подписи концов (реальная сеть)', () => {
  if (!REAL_NET) return;
  const fwd = REAL_NET.plan('253', '279');
  const rev = REAL_NET.plan('279', '253');
  assert.equal(fwd.status, 'ok', fwd.message);
  assert.equal(rev.status, 'ok', rev.message);
  assert.deepEqual(fwd.steps.map((s) => s.kind), ['walk', 'walk'], '253→279: два walk');
  assert.deepEqual(rev.steps.map((s) => s.kind), ['walk', 'walk'], '279→253: два walk');
  const size = { w: 390, h: 662 };
  const ins = { top: 54, right: 8, bottom: 8, left: 8 };
  for (const [label, steps, startText, endText] of [['253→279', fwd.steps, '253', '279'], ['279→253', rev.steps, '279', '253']]) {
    assert.equal(steps[0].level, 9102);
    assert.equal(steps[1].level, 9102);
    const seam = steps[0].points[steps[0].points.length - 1];
    assert.ok(Math.hypot(seam[0] - steps[1].points[0][0], seam[1] - steps[1].points[0][1]) <= 1, `${label}: общий шов`);
    const m = REAL_NET.mount(size);
    m.map.setInsets(ins);
    m.map.show({ level: 9102, steps, activeStep: -1 });
    const rootEl = rootOf(m.container);
    assertBrightWithArrows(rootEl, [0, 1], `${label} обзор`);
    const markers = byClass(rootEl, 'jmap-marker');
    assert.deepEqual(markers.map((k) => k.getAttribute('data-marker')).sort(), ['route-end', 'route-start'], `${label}: только два пина настоящих концов`);
    const rs = markers.find((k) => k.getAttribute('data-marker') === 'route-start');
    const re = markers.find((k) => k.getAttribute('data-marker') === 'route-end');
    const p0 = steps[0].points[0];
    const p1 = steps[1].points[steps[1].points.length - 1];
    assert.deepEqual([parseTranslate(rs).x, parseTranslate(rs).y], [p0[0], p0[1]]);
    assert.deepEqual([parseTranslate(re).x, parseTranslate(re).y], [p1[0], p1[1]]);
    const labels = assertNoTransferLabels(m.container, m.map, label);
    assert.equal(labels.length, 2, `${label}: две подписи настоящих концов`);
    const lS = labels.find((l) => l.text === startText);
    const lE = labels.find((l) => l.text === endText);
    assert.ok(lS && lE, `${label}: подписи ${startText}/${endText}: ${labels.map((l) => l.text)}`);
    assert.equal(lS.kind, 'start'); assert.equal(lE.kind, 'end');
    assert.deepEqual([lS.ax, lS.ay], p0);
    assert.deepEqual([lE.ax, lE.ay], p1);
    // линия непрерывна на шве (стык не отмечен и не подрезан), подрезаны только настоящие концы
    const st = m.map.getState();
    seamUntrimmed(rootEl, 0, 1, seam, st.k, `${label} обзор`);
    const d0 = dPoints(byClass(rootEl, 'jmap-step-line').find((l) => l.getAttribute('data-step-index') === '0').getAttribute('d'));
    const d1 = dPoints(byClass(rootEl, 'jmap-step-line').find((l) => l.getAttribute('data-step-index') === '1').getAttribute('d'));
    assert.ok(Math.abs(trimArcPx(steps[0].points, d0[0], st.k) - 12) < 0.3, `${label}: старт подрезан под пином (12px по линии)`);
    assert.ok(Math.abs(trimArcPx(steps[1].points, d1[d1.length - 1], st.k, true) - 14.5) < 0.3, `${label}: финиш подрезан под пином (14.5px по линии)`);
    // активный отдельный шаг: только он 100%, второй 0.34 и без стрелок
    for (const actIdx of [0, 1]) {
      m.map.show({ level: 9102, steps, activeStep: actIdx });
      const r2 = rootOf(m.container);
      const la = linesByActive(r2);
      assert.deepEqual(la.act.map((l) => l.getAttribute('data-step-index')), [String(actIdx)], `${label}: активен ровно шаг ${actIdx}`);
      assert.equal(la.act[0].getAttribute('opacity'), '1');
      assert.equal(la.act[0].classList.contains('is-next'), false);
      assert.deepEqual(la.inact.map((l) => l.getAttribute('data-step-index')), [String(1 - actIdx)]);
      assert.equal(la.inact[0].getAttribute('opacity'), '0.34');
      assert.deepEqual(byClass(r2, 'jmap-marker').map((k) => k.getAttribute('data-marker')).sort(), ['end', 'start'], `${label}: у активного walk свои start/end`);
      assert.ok(byClass(r2, 'jmap-chevron').every((c) => c.getAttribute('data-step-index') === String(actIdx)), `${label}: стрелки только на активном шаге`);
    }
    m.map.destroy();
  }
});

test('DOM: обзор — непрерывная цепочка смежных walk (2 и 3 шага, после лестницы): 100% с ореолом, стрелки на каждом, без отметки стыка', () => {
  const LBL_CH = { 'p:a': 'A', 'p:b': 'B', 'p:c': 'C', 's:78:up': 'Лестница 78', 'g:s1': 'Стык 1', 'g:s2': 'Стык 2' };
  const mountCh = (size) => mountWith({ atlas: { index: A }, labelFor: (id) => LBL_CH[id] || '' }, size);
  const ins = { top: 54, right: 8, bottom: 8, left: 8 };
  const size = { w: 390, h: 662 };

  // 2 смежных walk: обзор — одна непрерывная яркая линия, два пина/подписи, стрелки на обоих
  const two = [
    { kind: 'walk', level: 78, points: [[100, 120], [320, 120], [320, 320]], from: 'p:a', to: 'g:s1' },
    { kind: 'walk', level: 78, points: [[320, 320], [600, 320], [600, 620]], from: 'g:s1', to: 'p:b' },
  ];
  {
    const m = mountCh(size);
    m.map.setInsets(ins);
    m.map.show({ level: 78, steps: two, activeStep: -1 });
    const rootEl = rootOf(m.container);
    assertBrightWithArrows(rootEl, [0, 1], '2 walk');
    const markers = byClass(rootEl, 'jmap-marker');
    assert.deepEqual(markers.map((k) => k.getAttribute('data-marker')).sort(), ['route-end', 'route-start'], 'только два пина концов, без пина стыка');
    const labels = assertNoTransferLabels(m.container, m.map, '2 walk');
    assert.deepEqual(labels.map((l) => l.text).sort(), ['A', 'B'], 'подписи только настоящих концов');
    assert.equal(labels.find((l) => l.text === 'A').kind, 'start');
    assert.equal(labels.find((l) => l.text === 'B').kind, 'end');
    const st = m.map.getState();
    seamUntrimmed(rootEl, 0, 1, [320, 320], st.k, '2 walk');
    m.map.destroy();
  }

  // 3 смежных walk: вся непрерывная линия 100%, стрелки на всех трёх, пин/подписи только на концах
  const three = [
    { kind: 'walk', level: 78, points: [[100, 120], [320, 120], [320, 320]], from: 'p:a', to: 'g:s1' },
    { kind: 'walk', level: 78, points: [[320, 320], [600, 320], [600, 520]], from: 'g:s1', to: 'g:s2' },
    { kind: 'walk', level: 78, points: [[600, 520], [600, 640], [820, 640]], from: 'g:s2', to: 'p:c' },
  ];
  {
    const m = mountCh(size);
    m.map.setInsets(ins);
    m.map.show({ level: 78, steps: three, activeStep: -1 });
    const rootEl = rootOf(m.container);
    assertBrightWithArrows(rootEl, [0, 1, 2], '3 walk');
    assert.deepEqual(byClass(rootEl, 'jmap-marker').map((k) => k.getAttribute('data-marker')).sort(), ['route-end', 'route-start']);
    assert.deepEqual(assertNoTransferLabels(m.container, m.map, '3 walk').map((l) => l.text).sort(), ['A', 'C']);
    const st = m.map.getState();
    seamUntrimmed(rootEl, 0, 1, [320, 320], st.k, '3 walk стык 1');
    seamUntrimmed(rootEl, 1, 2, [600, 520], st.k, '3 walk стык 2');
    m.map.destroy();
  }

  // этаж, куда пришли по лестнице: после неё серия смежных walk в одно плечо до следующей вертикали —
  // без выцветания (оба walk 100% с ореолом и стрелками), маркер площадки один, стык не отмечен
  const afterStairs = [
    { kind: 'walk', level: 121, points: [[10, 10], [90, 10]], from: 'p:x', to: 'j:x' },
    { kind: 'stairs', level: 78, points: [[100, 120]], from: 's:77:down', to: 's:78:up' },
    { kind: 'walk', level: 78, points: [[100, 120], [320, 120], [320, 320]], from: 's:78:up', to: 'g:s1' },
    { kind: 'walk', level: 78, points: [[320, 320], [600, 320], [600, 520]], from: 'g:s1', to: 'g:s2' },
    { kind: 'stairs', level: 79, points: [[600, 520]], from: 's:78:down', to: 's:79:up' },
  ];
  {
    const m = mountCh(size);
    m.map.setInsets(ins);
    m.map.show({ level: 78, steps: afterStairs, activeStep: -1 });
    const rootEl = rootOf(m.container);
    assertBrightWithArrows(rootEl, [2, 3], 'после лестницы');
    const markers = byClass(rootEl, 'jmap-marker');
    assert.equal(markers.length, 1, 'один маркер площадки, без пинов стыка/финиша чужого этажа');
    assert.equal(markers[0].getAttribute('data-marker'), 'kind');
    assert.equal(markers[0].getAttribute('data-kind'), 'stairs');
    const kt = parseTranslate(markers[0]);
    assert.deepEqual([kt.x, kt.y], [100, 120]);
    const labels = assertNoTransferLabels(m.container, m.map, 'после лестницы');
    assert.equal(labels.length, 1);
    assert.equal(labels[0].id, 's:78:up');
    const st = m.map.getState();
    seamUntrimmed(rootEl, 2, 3, [320, 320], st.k, 'после лестницы');
    const d2 = dPoints(byClass(rootEl, 'jmap-step-line').find((l) => l.getAttribute('data-step-index') === '2').getAttribute('d'));
    assert.ok(Math.abs(trimArcPx(afterStairs[2].points, d2[0], st.k) - 12) < 0.3, 'старт цепочки подрезан под маркером площадки (12px по линии)');
    // тот же маршрут, но цепочка завершает маршрут: красный финиш только в конце цепочки
    const endsHere = afterStairs.slice(0, 4);
    m.map.show({ level: 78, steps: endsHere, activeStep: -1 });
    const rEnd = rootOf(m.container);
    assertBrightWithArrows(rEnd, [2, 3], 'после лестницы до конца');
    const mEnd = byClass(rEnd, 'jmap-marker');
    assert.deepEqual(mEnd.map((k) => k.getAttribute('data-marker')).sort(), ['kind', 'route-end']);
    const re = mEnd.find((k) => k.getAttribute('data-marker') === 'route-end');
    const rt = parseTranslate(re);
    assert.deepEqual([rt.x, rt.y], [600, 520]);
    const lEnd = liveEndLabels(m.container, m.map);
    assert.ok(lEnd.some((l) => l.kind === 'end' && l.id === 'g:s2'), 'подпись финиша цепочки');
    // активные состояния не потеряны: выбранный walk — только он 100%, выбранная лестница — мягкий следующий
    m.map.show({ level: 78, steps: afterStairs, activeStep: 2 });
    const rAct = rootOf(m.container);
    let la = linesByActive(rAct);
    assert.deepEqual(la.act.map((l) => l.getAttribute('data-step-index')), ['2']);
    assert.equal(la.act[0].getAttribute('opacity'), '1');
    assert.deepEqual(la.inact.map((l) => l.getAttribute('data-step-index')), ['3']);
    assert.equal(la.inact[0].getAttribute('opacity'), '0.34');
    m.map.show({ level: 78, steps: afterStairs, activeStep: 1 });
    const rSt = rootOf(m.container);
    la = linesByActive(rSt);
    assert.deepEqual(la.act.map((l) => l.getAttribute('data-step-index')), ['2']);
    assert.equal(la.act[0].getAttribute('opacity'), '0.72');
    assert.ok(la.act[0].classList.contains('is-next'));
    assert.deepEqual(la.inact.map((l) => l.getAttribute('data-step-index')), ['3']);
    m.map.destroy();
  }
});

test('DOM: обзор — несмежные walk, разные концы/ID, guide и gap не тянутся цепочкой; чужие этажи не участвуют', () => {
  const LBL_CH = { 'p:a': 'A', 'p:b': 'B', 'g:s1': 'Стык 1', 'g:s2': 'Стык 2', 'g:other': 'Другое' };
  const mountCh = (size) => mountWith({ atlas: { index: A }, labelFor: (id) => LBL_CH[id] || '' }, size);
  const m = mountCh({ w: 390, h: 662 });
  m.map.setInsets({ top: 54, right: 8, bottom: 8, left: 8 });
  const checkNotChained = (steps, label, actIdx = ['0'], inactIdx = ['1']) => {
    m.map.show({ level: 78, steps, activeStep: -1 });
    const rootEl = rootOf(m.container);
    const la = linesByActive(rootEl);
    assert.deepEqual(la.act.map((l) => l.getAttribute('data-step-index')), actIdx, `${label}: яркая только первая часть`);
    assert.deepEqual(la.inact.map((l) => l.getAttribute('data-step-index')), inactIdx, `${label}: вторая часть неактивна`);
    assert.ok(la.inact.every((l) => l.getAttribute('opacity') === '0.34' && !l.classList.contains('is-next')), `${label}: без выцветания-подсветки`);
    const chevIdx = new Set(byClass(rootEl, 'jmap-chevron').map((c) => c.getAttribute('data-step-index')));
    for (const idx of inactIdx) assert.ok(!chevIdx.has(idx), `${label}: стрелок на не-цепочке нет`);
  };
  // несмежные (разрыв 5 ед. > 1.0)
  checkNotChained([
    { kind: 'walk', level: 78, points: [[100, 120], [300, 300]], from: 'p:a', to: 'g:s1' },
    { kind: 'walk', level: 78, points: [[305, 300], [500, 300]], from: 'g:s1', to: 'p:b' },
  ], 'разрыв 5 ед.');
  // координаты совпали, но ID площадки разные
  checkNotChained([
    { kind: 'walk', level: 78, points: [[100, 120], [300, 300]], from: 'p:a', to: 'g:s1' },
    { kind: 'walk', level: 78, points: [[300, 300], [500, 300]], from: 'g:other', to: 'p:b' },
  ], 'разные ID');
  // guide между walk (без bridge-пинов из-за gap в маршруте): линия не тянется через guide
  const withGuide = [
    { kind: 'walk', level: 78, points: [[100, 120], [300, 300]], from: 'p:a', to: 'g:s1' },
    { kind: 'guide', level: 78, points: [[300, 300]], from: 'g:s1', to: 'g:s2' },
    { kind: 'walk', level: 78, points: [[300, 300], [500, 300]], from: 'g:s2', to: 'p:b' },
    { kind: 'gap', level: 78, points: [[500, 300]], from: 'p:b', to: 'p:c' },
  ];
  checkNotChained(withGuide, 'guide между walk', ['0'], ['2']);
  // gap между координатно смежными walk: цепочка рвётся
  const withGap = [
    { kind: 'walk', level: 78, points: [[100, 120], [300, 300]], from: 'p:a', to: 'g:s1' },
    { kind: 'gap', level: 78, points: [[300, 300]], from: 'g:s1', to: 'g:s2' },
    { kind: 'walk', level: 78, points: [[300, 300], [500, 300]], from: 'g:s2', to: 'p:b' },
  ];
  checkNotChained(withGap, 'gap между walk', ['0'], ['2']);
  // шаги на другом уровне не участвуют в цепочке этого этажа
  const otherLevel = [
    { kind: 'walk', level: 78, points: [[100, 120], [300, 300]], from: 'p:a', to: 'g:s1' },
    { kind: 'walk', level: 79, points: [[300, 300], [500, 300]], from: 'g:s1', to: 'p:b' },
  ];
  m.map.show({ level: 78, steps: otherLevel, activeStep: -1 });
  let rootEl = rootOf(m.container);
  let la = linesByActive(rootEl);
  assert.deepEqual(la.act.map((l) => l.getAttribute('data-step-index')), ['0'], 'другой этаж не в цепочке');
  assert.equal(la.inact.length, 0, 'лист другого этажа не рисуется');
  m.map.show({ level: 79, steps: otherLevel, activeStep: -1 });
  rootEl = rootOf(m.container);
  la = linesByActive(rootEl);
  assert.deepEqual(la.act.map((l) => l.getAttribute('data-step-index')), ['1']);
  m.map.destroy();
});

test('DOM: реальная сеть — 294→202ю через 120 без guide (обзор 9102), оставшийся guide (p:106:294→s:119:arc) и gap (511ю↔513ю) не рисуются линией и сохраняют маркеры', () => {
  if (!REAL_NET) return;
  const m = REAL_NET.mount({ w: 390, h: 662 });
  m.map.setInsets({ top: 54, right: 8, bottom: 8, left: 8 });
  // 294 → 202ю (p:106:294 → p:119:202ю): теперь ok и без guide — проход через 120 (9103) соединил части.
  const rOk = REAL_NET.plan('294', '202ю');
  assert.equal(rOk.status, 'ok', rOk.message);
  assert.ok(!rOk.steps.some((s) => s.kind === 'guide'), '294→202ю: guide больше нет');
  assert.ok(!rOk.steps.some((s) => s.kind === 'gap'), '294→202ю: разрывов нет');
  assert.equal(rOk.steps[0].from, 'p:106:294', 'старт — комната 294 (p:106:294)');
  assert.equal(rOk.steps[rOk.steps.length - 1].to, 'p:119:202ю', 'финиш — комната 202ю (p:119:202ю)');
  assert.ok(rOk.steps.some((s) => s.level === 9103), 'путь проходит через лист 120 в сборке 9103');
  // Обзор 9102: смежные walk 0,1 яркие 100%, дальний walk 6 на 9102 неактивен; пинов guide нет.
  m.map.show({ level: 9102, steps: rOk.steps, activeStep: -1 });
  let rootEl = rootOf(m.container);
  {
    const la = linesByActive(rootEl);
    assert.deepEqual(la.act.map((l) => l.getAttribute('data-step-index')).sort(), ['0', '1'], '294→202ю: оба смежных walk 9102 яркие 100%');
    assert.ok(la.act.every((l) => l.getAttribute('opacity') === '1' && !l.classList.contains('is-next')), 'без выцветания');
    assert.deepEqual(la.inact.map((l) => l.getAttribute('data-step-index')), ['6'], 'дальний walk 9102 (s:119:bar → 202ю) неактивен');
    assert.ok(la.inact.every((l) => l.getAttribute('opacity') === '0.34' && !l.classList.contains('is-next')), 'дальний walk обычный неактивный');
    assert.ok(byClass(rootEl, 'jmap-chevron').every((c) => ['0', '1'].includes(c.getAttribute('data-step-index'))), 'стрелки только на цепочке обзора (короткий шаг 0 может быть без стрелки при обзорном масштабе)');
    assert.equal(byClass(rootEl, 'jmap-marker').filter((k) => k.getAttribute('data-marker') === 'kind' && k.getAttribute('data-kind') === 'guide').length, 0, '294→202ю: пинов guide нет');
  }
  // Оставшийся guide: точный p:106:294 → s:119:arc — walk→walk→guide на 9102, портал тот же (s:119:arc).
  const rG = REAL_NET.planIds('p:106:294', 's:119:arc');
  assert.equal(rG.status, 'ok', rG.message);
  assert.deepEqual(rG.steps.map((s) => s.kind), ['walk', 'walk', 'guide'], 'p:106:294→s:119:arc: walk→walk→guide');
  assert.ok(rG.steps.every((s) => s.level === 9102), 'все шаги на 9102');
  assert.equal(rG.steps[0].from, 'p:106:294');
  assert.equal(rG.steps[2].to, 's:119:arc', 'guide ведёт к порталу s:119:arc');
  const gIdx = rG.steps.findIndex((s) => s.kind === 'guide');
  assert.equal(gIdx, 2, 'guide — шаг 2');
  m.map.show({ level: rG.steps[gIdx].level, steps: rG.steps, activeStep: gIdx });
  rootEl = rootOf(m.container);
  assert.equal(byClass(rootEl, 'jmap-step-line').filter((l) => l.getAttribute('data-active') === '1').length, 0, 'guide не чертится линией');
  assert.equal(byClass(rootEl, 'jmap-chevron').length, 0, 'стрелок через guide нет');
  let markers = byClass(rootEl, 'jmap-marker');
  assert.equal(markers.length, 1, 'один маркер ориентира guide');
  assert.equal(markers[0].getAttribute('data-marker'), 'kind');
  assert.equal(markers[0].getAttribute('data-kind'), 'guide');
  const gPts = rG.steps[gIdx].points;
  const gp = gPts[gPts.length - 1];
  const gt = parseTranslate(markers[0]);
  assert.ok(Math.hypot(gt.x - gp[0], gt.y - gp[1]) < 1e-3, 'маркер в точке guide');
  let labels = liveEndLabels(m.container, m.map);
  assert.equal(labels.length, 1);
  assert.equal(labels[0].id, rG.steps[gIdx].to);
  // обзор 9102 того же маршрута: [walk, walk, guide] — guide не тянет цепочку и не даёт пинов пересадки
  m.map.show({ level: 9102, steps: rG.steps, activeStep: -1 });
  rootEl = rootOf(m.container);
  {
    const la = linesByActive(rootEl);
    assert.deepEqual(la.act.map((l) => l.getAttribute('data-step-index')).sort(), ['0', '1'], 'оба смежных walk яркие 100%');
    assert.ok(la.act.every((l) => l.getAttribute('opacity') === '1' && !l.classList.contains('is-next')), 'без выцветания');
    assert.ok(la.inact.every((l) => l.getAttribute('opacity') === '0.34'), 'дальний walk этого этажа обычный неактивный');
    assert.ok(byClass(rootEl, 'jmap-chevron').every((c) => ['0', '1'].includes(c.getAttribute('data-step-index'))), 'стрелки только на цепочке (короткий шаг 0 может быть без стрелки при обзорном масштабе)');
  }
  {
    // guide — последний шаг до портала s:119:arc: в обзоре виден только его финишный пин
    // в точке портала (guide не тянет цепочку и не даёт пинов-пересадок «Переход · шаг»/«Продолжение»).
    const gMarkers = byClass(rootEl, 'jmap-marker').filter((k) => k.getAttribute('data-kind') === 'guide');
    assert.equal(gMarkers.length, 1, 'один финишный пин guide в точке портала');
    assert.equal(gMarkers[0].getAttribute('data-marker'), 'kind');
    const gm = parseTranslate(gMarkers[0]);
    assert.ok(Math.hypot(gm.x - gp[0], gm.y - gp[1]) < 1e-3, 'финишный пин guide — в точке портала s:119:arc');
    assertNoTransferLabels(m.container, m.map, 'обзор walk→walk→guide');
  }
  // 511ю ↔ 513ю: gap (маршрут partial) — линия обрывается до gap, сам gap не чертится
  const rGap = REAL_NET.plan('511ю', '513ю');
  assert.notEqual(rGap.status, 'ok', 'маршрут с gap не ok');
  const gapIdx = rGap.steps.findIndex((s) => s.kind === 'gap');
  assert.ok(gapIdx > 0, 'gap в маршруте есть');
  const lvl = rGap.steps[0].level;
  m.map.show({ level: lvl, steps: rGap.steps, activeStep: -1 });
  rootEl = rootOf(m.container);
  const la = linesByActive(rootEl);
  assert.deepEqual(la.act.map((l) => l.getAttribute('data-step-index')), ['0'], 'яркая только часть до gap');
  assert.equal(byClass(rootEl, 'jmap-step-line').filter((l) => l.getAttribute('data-step-index') === String(gapIdx)).length, 0, 'gap не чертится');
  assert.ok(byClass(rootEl, 'jmap-chevron').every((c) => c.getAttribute('data-step-index') === '0'), 'стрелки только до gap');
  assert.equal(byClass(rootEl, 'jmap-marker').filter((k) => k.getAttribute('data-marker') === 'gap').length, 1, 'маркер gap на месте');
  m.map.show({ level: lvl, steps: rGap.steps, activeStep: gapIdx });
  rootEl = rootOf(m.container);
  assert.equal(byClass(rootEl, 'jmap-step-line').filter((l) => l.getAttribute('data-active') === '1').length, 0, 'выбранный gap не чертится линией');
  assert.equal(byClass(rootEl, 'jmap-marker').filter((k) => k.getAttribute('data-marker') === 'gap').length, 1);
  m.map.destroy();
});

test('DOM: склейка 9102 берёт производные plans/9102/{64,106,119}.webp; одиночные листы и другие сборки — прежние atlas/*.webp', () => {
  const pub = path.join(root, 'public');
  const compRaw = JSON.parse(fs.readFileSync(path.join(pub, 'data', 'composites.json'), 'utf8'));
  const atlasReal = JSON.parse(fs.readFileSync(path.join(pub, 'atlas', 'index.json'), 'utf8'));
  const compList = compRaw.composites.slice().sort((a, b) => a.floor - b.floor);
  const compById = new Map(compList.map((c) => [c.id, c]));
  const m = mountWith({
    atlas: { index: atlasReal },
    composites: { byId: compById, list: compList, anchors: compRaw.anchors },
    labelFor: () => '',
  }, { w: 390, h: 662 });
  const hrefsOf = () => byClass(rootOf(m.container), 'jmap-part-img').map((im) => [Number(im.getAttribute('data-level')), im.getAttribute('href')]);
  // 9102: три листа стыков — производные; высотка и клуб — прежние
  m.map.show({ level: 9102, steps: [], activeStep: -1 });
  const h9102 = new Map(hrefsOf());
  assert.equal(h9102.get(64), 'plans/9102/64.webp');
  assert.equal(h9102.get(106), 'plans/9102/106.webp');
  assert.equal(h9102.get(119), 'plans/9102/119.webp');
  assert.equal(h9102.get(76), 'atlas/76.webp');
  assert.equal(h9102.get(67), 'atlas/67.webp');
  assert.equal(hrefsOf().length, 5, 'все пять частей 9102 на месте');
  // одиночный лист 64 (и 106/119) — оригинал atlas/{id}.webp, не производная
  for (const lvl of [64, 106, 119]) {
    m.map.show({ level: lvl, steps: [], activeStep: -1 });
    const img = byClass(rootOf(m.container), 'jmap-sheet-img');
    assert.equal(img.length, 1);
    assert.equal(img[0].getAttribute('href'), `atlas/${lvl}.webp`, `одиночный лист ${lvl} — оригинал`);
  }
  // другая сборка (9101) с теми же листами 64/106/119 — только atlas/*.webp
  m.map.show({ level: 9101, steps: [], activeStep: -1 });
  for (const [lvl, href] of hrefsOf()) {
    assert.equal(href, `atlas/${lvl}.webp`, `9101: лист ${lvl} без производных 9102`);
  }
  m.map.destroy();
});

test('DOM: 9101–9103 — растровые .jmap-part (включая дворец с clip) с multiply внутри .jmap-parts; 120, оверлей и 9104/9105 не затронуты', () => {
  const pub = path.join(root, 'public');
  const compRaw = JSON.parse(fs.readFileSync(path.join(pub, 'data', 'composites.json'), 'utf8'));
  const atlasReal = JSON.parse(fs.readFileSync(path.join(pub, 'atlas', 'index.json'), 'utf8'));
  const compList = compRaw.composites.slice().sort((a, b) => a.floor - b.floor);
  const compById = new Map(compList.map((c) => [c.id, c]));
  const m = mountWith({
    atlas: { index: atlasReal },
    composites: { byId: compById, list: compList, anchors: compRaw.anchors },
    labelFor: () => '',
  }, { w: 390, h: 662 });
  m.map.show({ level: 9102, steps: [], activeStep: -1 });
  const rootEl = rootOf(m.container);
  const partsG = byClass(rootEl, 'jmap-parts');
  assert.equal(partsG.length, 1);
  assert.ok(String(partsG[0].getAttribute('style')).includes('mix-blend-mode:multiply') && String(partsG[0].getAttribute('style')).includes('isolation:isolate'), '.jmap-parts — изолированная multiply-группа');
  const parts = byClass(rootEl, 'jmap-part');
  assert.deepEqual(parts.map((p) => p.getAttribute('data-level')), ['119', '76', '106', '64', '67'], 'порядок частей 9102 прежний: дворец 64 после 106/119');
  for (const p of parts) {
    assert.equal(p.getAttribute('style'), 'mix-blend-mode:multiply', `часть ${p.getAttribute('data-level')}: multiply на wrapper`);
    assert.equal(p.parentNode, partsG[0], `часть ${p.getAttribute('data-level')}: внутри .jmap-parts`);
    assert.ok(p.getAttribute('clip-path'), `часть ${p.getAttribute('data-level')}: clip сохранён`);
  }
  const palace = parts.find((p) => p.getAttribute('data-level') === '64');
  assert.ok(palace && String(palace.getAttribute('clip-path')).startsWith('url(#'), 'wrapper дворца 64 с clip тоже multiply');
  assert.ok(palace.children.some((c) => c.tagName === 'image' && c.getAttribute('href') === 'plans/9102/64.webp'), 'дворец 64 — производная 9102');

  // 9101: все пять растровых частей (включая дворец 62 с clip) — multiply, север 109 идёт до дворца.
  m.map.show({ level: 9101, steps: [], activeStep: -1 });
  const root9101 = rootOf(m.container);
  const group9101 = byClass(root9101, 'jmap-parts')[0];
  const parts9101 = byClass(root9101, 'jmap-part');
  assert.deepEqual(parts9101.map((p) => p.getAttribute('data-level')), ['118', '75', '109', '62', '66'], '9101: порядок частей прежний');
  for (const p of parts9101) {
    assert.equal(p.getAttribute('style'), 'mix-blend-mode:multiply', `9101: часть ${p.getAttribute('data-level')} — multiply`);
    assert.equal(p.parentNode, group9101, `9101: часть ${p.getAttribute('data-level')} внутри .jmap-parts`);
    assert.ok(p.getAttribute('clip-path'), `9101: clip части ${p.getAttribute('data-level')} сохранён`);
  }
  const north9101 = parts9101.find((p) => p.getAttribute('data-level') === '109');
  const palace9101 = parts9101.find((p) => p.getAttribute('data-level') === '62');
  assert.ok(palace9101 && String(palace9101.getAttribute('clip-path')).startsWith('url(#'), '9101: дворец 62 с pclip тоже multiply');
  assert.ok(north9101.children.some((c) => c.tagName === 'image' && c.getAttribute('href') === 'atlas/109.webp'), '9101: лист 109 присутствует в SVG');
  assert.ok(palace9101.children.some((c) => c.tagName === 'image' && c.getAttribute('href') === 'atlas/62.webp'), '9101: лист 62 присутствует в SVG');
  assert.ok(parts9101.indexOf(north9101) < parts9101.indexOf(palace9101), '9101: север 109 рисуется до белой бумаги дворца 62');

  // 9103: растровые части (77, 104, 111, 68) — multiply; ручная схема 120 не тронута.
  m.map.show({ level: 9103, steps: [], activeStep: -1 });
  const root9103 = rootOf(m.container);
  const group9103 = byClass(root9103, 'jmap-parts')[0];
  const parts9103 = byClass(root9103, 'jmap-part');
  assert.deepEqual(parts9103.map((p) => p.getAttribute('data-level')), ['120', '77', '104', '111', '68'], '9103: порядок частей прежний');
  const south120 = parts9103.find((p) => p.getAttribute('data-level') === '120');
  for (const p of parts9103) {
    const lvl = p.getAttribute('data-level');
    assert.equal(p.parentNode, group9103, `9103: часть ${lvl} внутри .jmap-parts`);
    assert.ok(p.getAttribute('clip-path'), `9103: clip части ${lvl} сохранён`);
    if (lvl === '120') {
      assert.ok(!String(p.getAttribute('style') || '').includes('blend'), '9103: ручная схема 120 без multiply');
      assert.match(String(p.getAttribute('clip-path')), /-clip-south\)$/);
    } else {
      assert.equal(p.getAttribute('style'), 'mix-blend-mode:multiply', `9103: растровая часть ${lvl} — multiply`);
    }
  }
  assert.ok(south120.children.some((c) => c.tagName === 'image' && c.getAttribute('href') === 'plans/120.svg'), '9103: ручная схема 120 на месте');
  const north9103 = parts9103.find((p) => p.getAttribute('data-level') === '104');
  const palace9103 = parts9103.find((p) => p.getAttribute('data-level') === '111');
  assert.ok(north9103.children.some((c) => c.tagName === 'image' && c.getAttribute('href') === 'atlas/104.webp'), '9103: лист 104 присутствует в SVG');
  assert.ok(palace9103.children.some((c) => c.tagName === 'image' && c.getAttribute('href') === 'atlas/111.webp'), '9103: лист 111 присутствует в SVG');
  assert.ok(palace9103 && String(palace9103.getAttribute('clip-path')).startsWith('url(#'), '9103: дворец 111 с pclip тоже multiply');
  assert.ok(parts9103.indexOf(north9103) < parts9103.indexOf(palace9103), '9103: север 104 рисуется до белой бумаги дворца 111');

  // треки, стрелки, маркеры, подписи — вне .jmap-parts, без blend-режима
  for (const cls of ['jmap-paper', 'jmap-lines-active', 'jmap-lines-inactive', 'jmap-chevrons', 'jmap-markers', 'jmap-end-labels']) {
    for (const el of byClass(rootEl, cls)) {
      assert.ok(!String(el.getAttribute('style') || '').includes('blend'), `${cls}: без mix-blend-mode`);
      assert.notEqual(el.parentNode && el.parentNode.className && String(el.parentNode.className).includes('jmap-parts'), true, `${cls}: не внутри .jmap-parts`);
    }
  }
  // 9104/9105 не изменены: ни один .jmap-part не получает mix-blend-mode
  for (const other of [9104, 9105]) {
    m.map.show({ level: other, steps: [], activeStep: -1 });
    const r2 = rootOf(m.container);
    const ps = byClass(r2, 'jmap-part');
    assert.ok(ps.length >= 4, `${other}: части есть`);
    for (const p of ps) assert.ok(!String(p.getAttribute('style') || '').includes('blend'), `${other}: часть ${p.getAttribute('data-level')} без multiply`);
  }
  m.map.destroy();
});

// ═════════════════════════════ обзор walk↔guide↔walk на одном уровне ═════════════════════════════

const LBL_OV = {
  'p:78:253': '253',
  'p:78:279': '279',
  'g:a': 'Ориентир',
  'g:b': 'Ориентир',
};

function overviewPairSteps() {
  return [
    { kind: 'walk', level: 78, points: [[700, 150], [600, 150], [600, 350]], from: 'p:78:253', to: 'g:a' },
    { kind: 'guide', level: 78, points: [[500, 600]], from: 'g:a', to: 'g:b' },
    { kind: 'walk', level: 78, points: [[500, 600], [400, 600], [400, 850], [850, 850]], from: 'g:b', to: 'p:78:279' },
  ];
}

function overviewMount(size) {
  return mountWith({
    atlas: { index: A },
    labelFor: (id) => LBL_OV[id] || '',
  }, size);
}

function assertAllLabelsClean(rects, avail, name) {
  for (const r of rects) {
    assert.ok(r.display !== 'none', `${name}: подпись «${r.text}» видима`);
    assert.ok(r.rect.x >= avail.x + 3.5 && r.rect.y >= avail.y + 3.5
      && r.rect.x + r.rect.width <= avail.x + avail.w - 3.5
      && r.rect.y + r.rect.height <= avail.y + avail.h - 3.5,
    `${name}: подпись «${r.text}» внутри свободной области: ${JSON.stringify(r.rect)}`);
  }
  for (let i = 0; i < rects.length; i++) {
    for (let j = i + 1; j < rects.length; j++) {
      const a = rects[i].rect; const b = rects[j].rect;
      const overlap = !(a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y);
      assert.equal(overlap, false, `${name}: подписи «${rects[i].text}» и «${rects[j].text}» не налезают`);
    }
  }
}

function liveEndLabels(container, map) {
  const rootEl = rootOf(container);
  const st = map.getState();
  return byClass(rootEl, 'jmap-end-label').map((g) => {
    const tr = parseTranslate(g);
    const m = String(g.getAttribute('transform') || '').match(/translate\([^)]*\)\s+scale\(([^)]+)\)\s+translate\(([-0-9.eE]+)\s+([-0-9.eE]+)\)/);
    const r = g.children.find((c) => c.tagName === 'rect');
    const w = Number(r.getAttribute('width'));
    const h = Number(r.getAttribute('height'));
    const dx = m ? Number(m[2]) : 0;
    const dy = m ? Number(m[3]) : 0;
    return {
      text: g.textContent,
      kind: g.getAttribute('data-label-kind'),
      id: g.getAttribute('data-for-id'),
      display: g.style.display,
      ax: tr.x, ay: tr.y,
      rect: { x: st.tx + tr.x * st.k + dx, y: st.ty + tr.y * st.k + dy, width: w, height: h },
    };
  });
}

test('DOM: обзор 253↔279 (walk↔guide↔walk) — все walk синие 100% со стрелками, пины «Переход · шаг 2»/«Продолжение», подрезка и без линии через guide', () => {
  const checkPair = (steps, opts) => {
    const { label, size, insets, avail, fromPt, contPt, startPt, endPt, startText, endText, idxGuide } = opts;
    const m = overviewMount(size);
    m.map.setInsets(insets);
    m.map.show({ level: 78, steps, activeStep: -1 });
    const rootEl = rootOf(m.container);
    // обе линии walk — активный синий 100% с существующим белым ореолом; guide не чертится
    const allLines = byClass(rootEl, 'jmap-step-line');
    const active = allLines.filter((l) => l.getAttribute('data-active') === '1');
    assert.deepEqual(active.map((l) => l.getAttribute('data-step-index')).sort(), ['0', '2'], `${label}: оба walk активны`);
    assert.equal(allLines.length, 2, `${label}: неактивных линий и линии guide нет`);
    for (const l of active) {
      assert.equal(l.getAttribute('stroke'), '#255FF5');
      assert.equal(l.getAttribute('stroke-width'), '6');
      assert.equal(l.getAttribute('opacity'), '1');
      assert.equal(l.classList.contains('is-next'), false);
      const halo = byClass(rootEl, 'jmap-step-halo').find((h) => h.getAttribute('data-step-index') === l.getAttribute('data-step-index'));
      assert.ok(halo && halo.classList.contains('is-active'));
      assert.equal(halo.getAttribute('stroke'), '#FFFFFF');
      assert.equal(halo.getAttribute('stroke-width'), '9');
      assert.equal(halo.getAttribute('opacity'), '1');
    }
    // стрелки по направлению движения на обоих walk; на guide стрелок нет
    const chev = byClass(rootEl, 'jmap-chevron');
    assert.ok(chev.length >= 2, `${label}: есть стрелки`);
    assert.ok(chev.every((c) => !c.classList.contains('is-next')));
    const chevIdx = chev.map((c) => c.getAttribute('data-step-index'));
    assert.ok(chevIdx.includes('0') && chevIdx.includes('2'), `${label}: стрелки на обоих walk`);
    assert.ok(!chevIdx.includes(String(idxGuide)), `${label}: на guide стрелок нет`);
    const angs = (idx) => chev.filter((c) => c.getAttribute('data-step-index') === String(idx)).map((c) => Math.round(parseTranslate(c).ang));
    assert.ok(angs(0).some((a) => Math.abs(a) === 90 || Math.abs(a) === 180), `${label}: стрелки первого walk по ходу`);
    assert.ok(angs(2).some((a) => Math.abs(a) === 0 || Math.abs(a) === 90), `${label}: стрелки второго walk по ходу`);
    // маркеры: старт у двери и финиш сохранены; два нейтральных пина i на внутренних концах
    const markers = byClass(rootEl, 'jmap-marker');
    assert.equal(markers.length, 4, `${label}: 2 маркера концов + 2 пина перехода`);
    const startM = markers.find((k) => k.getAttribute('data-marker') === 'route-start');
    const endM = markers.find((k) => k.getAttribute('data-marker') === 'route-end');
    assert.ok(startM && endM);
    assert.deepEqual([parseTranslate(startM).x, parseTranslate(startM).y], startPt);
    assert.deepEqual([parseTranslate(endM).x, parseTranslate(endM).y], endPt);
    const kindM = markers.filter((k) => k.getAttribute('data-marker') === 'kind');
    assert.equal(kindM.length, 2);
    for (const k of kindM) {
      assert.equal(k.getAttribute('data-kind'), 'guide');
      assert.equal(k.getAttribute('data-step-index'), String(idxGuide));
      assert.ok(k.children.some((c) => c.tagName === 'text' && c.textContent === 'i'), 'нейтральный пин i');
    }
    const kPts = kindM.map(parseTranslate).map((t) => [t.x, t.y]);
    assert.ok(kPts.some((p) => Math.hypot(p[0] - fromPt[0], p[1] - fromPt[1]) < 1e-6), `${label}: пин у исходной точки`);
    assert.ok(kPts.some((p) => Math.hypot(p[0] - contPt[0], p[1] - contPt[1]) < 1e-6), `${label}: пин у принимающей точки`);
    // подписи: номера начала/конца + «Переход · шаг 2» у исходной + «Продолжение» у принимающей; без «Ориентир»
    const labels = liveEndLabels(m.container, m.map);
    assert.equal(labels.length, 4, `${label}: все четыре подписи размещены`);
    const lStart = labels.find((l) => l.text === startText);
    const lEnd = labels.find((l) => l.text === endText);
    const lFrom = labels.find((l) => l.text === `Переход · шаг ${idxGuide + 1}`);
    const lCont = labels.find((l) => l.text === 'Продолжение');
    assert.ok(lStart && lEnd && lFrom && lCont, `${label}: состав подписей ${labels.map((l) => l.text)}`);
    assert.equal(lStart.kind, 'start'); assert.equal(lEnd.kind, 'end');
    assert.deepEqual([lStart.ax, lStart.ay], startPt);
    assert.deepEqual([lEnd.ax, lEnd.ay], endPt);
    assert.deepEqual([lFrom.ax, lFrom.ay], fromPt);
    assert.deepEqual([lCont.ax, lCont.ay], contPt);
    assert.ok(!labels.some((l) => l.text === 'Ориентир'), `${label}: лишней подписи guide нет`);
    assertAllLabelsClean(labels, avail, label);
    // подрезка линий под маркерами: старт 12px, финиш 14.5px, пины перехода 12px
    const st = m.map.getState();
    const d0 = dPoints(active.find((l) => l.getAttribute('data-step-index') === '0').getAttribute('d'));
    const d2 = dPoints(active.find((l) => l.getAttribute('data-step-index') === '2').getAttribute('d'));
    const sDist = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1]) * st.k;
    assert.ok(Math.abs(sDist(d0[0], startPt) - 12) < 0.3, `${label}: старт подрезан под маркером`);
    assert.ok(Math.abs(sDist(d0[d0.length - 1], fromPt) - 12) < 0.3, `${label}: конец 1-го walk подрезан под пином`);
    assert.ok(Math.abs(sDist(d2[0], contPt) - 12) < 0.3, `${label}: начало 2-го walk подрезано под пином`);
    assert.ok(Math.abs(sDist(d2[d2.length - 1], endPt) - 14.5) < 0.3, `${label}: финиш подрезан под маркером`);
    // никакой линии через пустоту между fromPt и contPt: конец 1-го walk у fromPt, начало 2-го у contPt
    assert.ok(sDist(d0[d0.length - 1], contPt) > 5, `${label}: линия не идёт через guide`);
    assert.ok(sDist(d2[0], fromPt) > 5, `${label}: вторая линия не начинается в исходной точке перехода`);
    m.map.destroy();
  };

  // Прямое 253→279: 390 и 1440 (как в приёмке)
  const fwd = overviewPairSteps();
  checkPair(fwd, {
    label: '390 прямое', size: { w: 390, h: 662 },
    insets: { top: 54, right: 8, bottom: 8, left: 8 },
    avail: { x: 8, y: 54, w: 374, h: 600 },
    fromPt: [600, 350], contPt: [500, 600], startPt: [700, 150], endPt: [850, 850],
    startText: '253', endText: '279', idxGuide: 1,
  });
  checkPair(fwd, {
    label: '1440 прямое', size: { w: 1440, h: 846 },
    insets: { top: 14, right: 18, bottom: 14, left: 418 },
    avail: { x: 418, y: 14, w: 1004, h: 818 },
    fromPt: [600, 350], contPt: [500, 600], startPt: [700, 150], endPt: [850, 850],
    startText: '253', endText: '279', idxGuide: 1,
  });
  // Обратное 279→253
  const rev = [
    { kind: 'walk', level: 78, points: [[850, 850], [400, 850], [400, 600], [500, 600]], from: 'p:78:279', to: 'g:b' },
    { kind: 'guide', level: 78, points: [[600, 350]], from: 'g:b', to: 'g:a' },
    { kind: 'walk', level: 78, points: [[600, 350], [600, 150], [700, 150]], from: 'g:a', to: 'p:78:253' },
  ];
  checkPair(rev, {
    label: '390 обратное', size: { w: 390, h: 662 },
    insets: { top: 54, right: 8, bottom: 8, left: 8 },
    avail: { x: 8, y: 54, w: 374, h: 600 },
    fromPt: [500, 600], contPt: [600, 350], startPt: [850, 850], endPt: [700, 150],
    startText: '279', endText: '253', idxGuide: 1,
  });
});

test('DOM: обзор пары при тесноте и несвязном guide — без перехлёстов, номера начала/конца в приоритете; активные состояния не изменились', () => {
  // Короткий guide «в упор» в обзоре: места для пары пинов/подписей нет — остаются только
  // активные walk и номера начала/конца (без налезаний и без пинов перехода).
  const tight = [
    { kind: 'walk', level: 78, points: [[700, 150], [600, 150], [600, 350]], from: 'p:78:253', to: 'g:a' },
    { kind: 'guide', level: 78, points: [[603, 350]], from: 'g:a', to: 'g:b' },
    { kind: 'walk', level: 78, points: [[603, 350], [400, 600], [400, 850], [850, 850]], from: 'g:b', to: 'p:78:279' },
  ];
  const m = overviewMount({ w: 390, h: 662 });
  m.map.setInsets({ top: 54, right: 8, bottom: 8, left: 8 });
  m.map.show({ level: 78, steps: tight, activeStep: -1 });
  let rootEl = rootOf(m.container);
  assert.deepEqual(byClass(rootEl, 'jmap-step-line').filter((l) => l.getAttribute('data-active') === '1').map((l) => l.getAttribute('data-step-index')).sort(), ['0', '2'], 'оба walk всё равно яркие');
  assert.deepEqual(byClass(rootEl, 'jmap-marker').map((k) => k.getAttribute('data-marker')).sort(), ['route-end', 'route-start'], 'только старт/финиш, без тесных пинов');
  const tightLabels = liveEndLabels(m.container, m.map);
  assert.deepEqual(tightLabels.map((l) => l.text).sort(), ['253', '279'], 'номера начала и конца сохранены');
  assertAllLabelsClean(tightLabels, { x: 8, y: 54, w: 374, h: 600 }, '390 теснота');

  // Несвязный guide (from/to не совпадают): обзор ведёт себя как раньше — только первый walk активен
  const broken = overviewPairSteps();
  // убираем связь prev.to → guide.from, сохраняя все точки
  const mis = [
    { kind: 'walk', level: 78, points: [[700, 150], [600, 150], [600, 350]], from: 'p:78:253', to: 'g:other' },
    broken[1],
    broken[2],
  ];
  m.map.show({ level: 78, steps: mis, activeStep: -1 });
  rootEl = rootOf(m.container);
  const activeMis = byClass(rootEl, 'jmap-step-line').filter((l) => l.getAttribute('data-active') === '1');
  assert.deepEqual(activeMis.map((l) => l.getAttribute('data-step-index')), ['0'], 'несвязный guide не включает обзор всей цепочки');
  const inactiveMis = byClass(rootEl, 'jmap-step-line').filter((l) => l.getAttribute('data-active') === '0');
  assert.deepEqual(inactiveMis.map((l) => l.getAttribute('data-step-index')), ['2'], 'второй walk остаётся неактивным');
  assert.equal(byClass(rootEl, 'jmap-marker').filter((k) => k.getAttribute('data-marker') === 'kind').length, 0);
  assert.equal(byClass(rootEl, 'jmap-chevron').filter((c) => c.getAttribute('data-step-index') === '2').length, 0, 'у неактивного walk стрелок нет');

  // Активные состояния той же пары не изменились
  const steps = overviewPairSteps();
  // active 0 (walk): только он активен, обычные start/end пины и подписи, guide не тронут
  m.map.show({ level: 78, steps, activeStep: 0 });
  rootEl = rootOf(m.container);
  let act = byClass(rootEl, 'jmap-step-line').filter((l) => l.getAttribute('data-active') === '1');
  assert.deepEqual(act.map((l) => l.getAttribute('data-step-index')), ['0']);
  assert.equal(act[0].getAttribute('opacity'), '1');
  let inact = byClass(rootEl, 'jmap-step-line').filter((l) => l.getAttribute('data-active') === '0');
  assert.deepEqual(inact.map((l) => l.getAttribute('data-step-index')), ['2']);
  assert.equal(inact[0].getAttribute('opacity'), '0.34');
  assert.deepEqual(byClass(rootEl, 'jmap-marker').map((k) => k.getAttribute('data-marker')).sort(), ['end', 'start']);
  let chev = byClass(rootEl, 'jmap-chevron');
  assert.ok(chev.length >= 1 && chev.every((c) => c.getAttribute('data-step-index') === '0'));
  let labels = liveEndLabels(m.container, m.map);
  assert.deepEqual(labels.map((l) => l.text).sort(), ['253', 'Ориентир']);
  // active 1 (guide): прежняя пара пинов «Отсюда»/«Продолжение», без линий и стрелок
  m.map.show({ level: 78, steps, activeStep: 1 });
  rootEl = rootOf(m.container);
  assert.equal(byClass(rootEl, 'jmap-step-line').filter((l) => l.getAttribute('data-active') === '1').length, 0);
  assert.deepEqual(byClass(rootEl, 'jmap-step-line').filter((l) => l.getAttribute('data-active') === '0').map((l) => l.getAttribute('data-step-index')).sort(), ['0', '2']);
  assert.equal(byClass(rootEl, 'jmap-chevron').length, 0);
  const kinds = byClass(rootEl, 'jmap-marker').filter((k) => k.getAttribute('data-marker') === 'kind');
  assert.equal(kinds.length, 2);
  labels = liveEndLabels(m.container, m.map);
  assert.deepEqual(labels.map((l) => l.text).sort(), ['Отсюда', 'Продолжение']);
  // active 2 (walk): только второй walk активен, обычные start/end у его концов
  m.map.show({ level: 78, steps, activeStep: 2 });
  rootEl = rootOf(m.container);
  act = byClass(rootEl, 'jmap-step-line').filter((l) => l.getAttribute('data-active') === '1');
  assert.deepEqual(act.map((l) => l.getAttribute('data-step-index')), ['2']);
  inact = byClass(rootEl, 'jmap-step-line').filter((l) => l.getAttribute('data-active') === '0');
  assert.deepEqual(inact.map((l) => l.getAttribute('data-step-index')), ['0']);
  assert.deepEqual(byClass(rootEl, 'jmap-marker').map((k) => k.getAttribute('data-marker')).sort(), ['end', 'start']);
  chev = byClass(rootEl, 'jmap-chevron');
  assert.ok(chev.length >= 1 && chev.every((c) => c.getAttribute('data-step-index') === '2'));
  labels = liveEndLabels(m.container, m.map);
  assert.deepEqual(labels.map((l) => l.text).sort(), ['279', 'Ориентир']);
  m.map.destroy();
});
