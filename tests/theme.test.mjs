// Регрессия темы оболочки (день/ночь): контракт, безопасное хранилище, обратимость, палитра «синий час».
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');

const theme = await import('../public/js/theme.js');
const { getTheme, readStoredTheme, applyTheme, toggleTheme, initTheme, THEME_KEY } = theme;

/* ── минимальный DOM для theme.js ─────────────────────────────────── */
class FakeClassList {
  constructor() { this.set = new Set(); }
  add(c) { this.set.add(c); }
  remove(c) { this.set.delete(c); }
  contains(c) { return this.set.has(c); }
}
class FakeEl {
  constructor(tag = 'div') {
    this.tagName = tag.toUpperCase(); this.attrs = {}; this.dataset = {}; this.classList = new FakeClassList();
    this.listeners = {}; this.offsetWidth = 40;
  }
  setAttribute(k, v) { this.attrs[k] = String(v); }
  getAttribute(k) { return Object.prototype.hasOwnProperty.call(this.attrs, k) ? this.attrs[k] : null; }
  addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn); }
  click() { for (const fn of this.listeners.click || []) fn({ currentTarget: this, target: this }); }
}
function installDom({ stored = null, throwStorage = false, reduced = false, initialTheme = '' } = {}) {
  const html = new FakeEl('html'); html.dataset.theme = initialTheme;
  const btn = new FakeEl('button'); const meta = new FakeEl('meta');
  const store = new Map(); if (stored != null) store.set(THEME_KEY, stored);
  globalThis.document = {
    documentElement: html,
    getElementById: (id) => (id === 'btn-theme' ? btn : null),
    querySelector: (sel) => (sel === 'meta[name="theme-color"]' ? meta : null),
  };
  globalThis.window = { matchMedia: () => ({ matches: reduced }) };
  globalThis.localStorage = {
    getItem(k) { if (throwStorage) throw new Error('blocked'); return store.has(k) ? store.get(k) : null; },
    setItem(k, v) { if (throwStorage) throw new Error('blocked'); store.set(k, String(v)); },
  };
  return { html, btn, meta, store };
}
function fakeC3D() {
  const calls = [];
  return { calls, setTheme: (t, o) => calls.push([t, o]) };
}

test('контракт: раннее чтение темы, кнопка между избранным и справкой, night.css и стык с 3D', () => {
  const html = read('public/index.html');
  const app = read('public/js/app.js');
  const themeSrc = read('public/js/theme.js');
  const nightCss = read('public/css/night.css');
  const navCss = read('public/css/campus-nav.css');
  // ранний inline-скрипт до app.css: безопасное чтение, по умолчанию day
  const head = html.slice(0, html.indexOf('</head>'));
  const inline = head.indexOf('navigator.theme.v1');
  assert.ok(inline > 0 && head.indexOf('css/app.css') > inline, 'тема читается до подключения стилей (без белой вспышки)');
  assert.match(head, /try \{ if \(localStorage\.getItem\('navigator\.theme\.v1'\) === 'night'\) t = 'night'; \} catch \(e\) \{\}/);
  assert.ok(head.includes("document.documentElement.dataset.theme = t;"));
  // meta theme-color: холодный вход в ночь сразу даёт #1B2A3E (шапка ночи), старый #0E1929 нигде не остался
  assert.ok(head.includes(`if (t === 'night') { var m = document.querySelector('meta[name="theme-color"]'); if (m) m.setAttribute('content', '#1B2A3E'); }`), 'раннее восстановление синхронизирует meta theme-color');
  const metaSync = head.indexOf("document.querySelector('meta[name=\"theme-color\"]')");
  assert.ok(metaSync > inline && metaSync < head.length, 'meta theme-color синхронизируется в том же раннем скрипте');
  assert.ok(themeSrc.includes("night: '#1B2A3E'"), 'theme.js: ночной theme-color = #1B2A3E');
  assert.ok(!/#0E1929/i.test(themeSrc + html + nightCss), 'старый почти чёрный #0E1929 не используется');
  // кнопка #btn-theme строго между #btn-fav и #btn-help, с aria-pressed и двумя символами 20×20, stroke-width 1.8
  const iFav = html.indexOf('id="btn-fav"'), iTheme = html.indexOf('id="btn-theme"'), iHelp = html.indexOf('id="btn-help"');
  assert.ok(iFav > 0 && iFav < iTheme && iTheme < iHelp, '#btn-theme между избранным и справкой');
  const btnHtml = html.slice(iTheme, iHelp);
  assert.ok(btnHtml.includes('aria-pressed="false"') && btnHtml.includes('aria-label="Включить ночную тему"'));
  assert.equal((btnHtml.match(/width="20" height="20"/g) || []).length, 2, 'луна и солнце 20×20');
  assert.equal((btnHtml.match(/stroke-width="1\.8"/g) || []).length, 2, 'штрих 1.8');
  assert.ok(head.includes('href="css/night.css"') && head.includes('href="css/campus-nav.css" data-campus-nav-css="1"'));
  // app.js: инициализация темы и opts.theme в createCampus3D
  assert.ok(app.includes("import { initTheme, getTheme } from './theme.js';"));
  assert.ok(app.includes('initTheme({ getC3D: () => c3d });'));
  assert.match(app, /createCampus3D\(ui\.campus3dRoot, \{[\s\S]{0,400}?theme: getTheme\(\),/);
  // theme.js: контракт переключения 3D, без отладочного глобала
  assert.ok(themeSrc.includes('inst.setTheme(theme, { instant: false })'));
  assert.ok(!themeSrc.includes('__VIVA_THEME__'), 'ненужный window.__VIVA_THEME__ удалён');
  // ночная палитра «синий час» и мягкая тень контролов
  for (const s of ['--ice: #1d2c40', '--paper: #23354a', '--soft: #2c415a', '--line: #455c75', '--ink: #eaf0f8', '.topbar { background: #1b2a3e;', 'background: rgba(35, 53, 74, .95)', '.ctrl-pill {', '0 6px 16px rgba(8, 16, 28, .24)']) {
    assert.ok(nightCss.includes(s), `night.css: ${s}`);
  }
  assert.ok(nightCss.includes('.journey-root .jmap { background: #1d2c40 !important; }'), 'пустое поле маршрута темнеет, чертёж светлый');
  assert.match(nightCss, /@media \(min-width: 380px\) and \(max-width: 760px\) \{\s*#btn-help\.round \{ width: 38px; height: 38px; \}/);
  // 2D: земля/дороги/река/контекст/зелень/учебные; выделение прежнее
  for (const s of ['.cn-bg { fill: #2d4057; }', '.cn-road { stroke: #4e6680; }', '.cn-road-minor { stroke: #405873; }', '.cn-water-poly { fill: #205979;', '.cn-ctx { fill: #384f6a; stroke: #445d79; }', '.cn-park { fill: #244849;', '.cn-bld { fill: #456384; stroke: #7994af; }', '.cn-bld.is-sel { fill: #2860d8; stroke: #a8ceff; }']) {
    assert.ok(navCss.includes(s), `campus-nav.css: ${s}`);
  }
  // мобильный поиск #campus-listbox и воздух над панелью
  const app2 = read('public/js/app.js');
  assert.ok(app2.includes("ui.campusPanel.classList.add('is-search-open')") && app2.includes("ui.campusPanel.classList.remove('is-search-open')"));
  assert.equal((app2.match(/return \{ top: 58, right: 8, bottom: 18, left: 8 \};/g) || []).length, 2, 'campusInsets/floorInsets: +10px воздуха над нижним листом');
  assert.ok(read('public/css/app.css').includes('.panel-campus.is-search-open .campus-listbox'));
});

test('theme.js: день по умолчанию, переключение обратимо, 3D получает setTheme(theme,{instant:false})', () => {
  const { html, btn, meta, store } = installDom();
  const c3d = fakeC3D();
  initTheme({ getC3D: () => c3d });
  assert.equal(getTheme(), 'day');
  assert.equal(html.dataset.theme, 'day');
  assert.equal(btn.getAttribute('aria-label'), 'Включить ночную тему');
  assert.equal(btn.getAttribute('title'), 'Включить ночную тему');
  assert.equal(btn.getAttribute('aria-pressed'), 'false');
  assert.equal(meta.getAttribute('content'), '#E9EFF6');

  btn.click();
  assert.equal(html.dataset.theme, 'night');
  assert.equal(getTheme(), 'night');
  assert.equal(btn.getAttribute('aria-label'), 'Включить дневную тему');
  assert.equal(btn.getAttribute('aria-pressed'), 'true');
  assert.equal(meta.getAttribute('content'), '#1B2A3E');
  assert.equal(store.get(THEME_KEY), 'night');
  assert.deepEqual(c3d.calls, [['night', { instant: false }]]);
  assert.ok(html.classList.contains('theme-switch'), 'окно 320-мс перехода оболочки');
  assert.ok(btn.classList.contains('is-switching'), 'подсветка кнопки 140 мс');

  // повторное применение той же темы идемпотентно: без анимации и без вызова 3D
  applyTheme('night', { getC3D: () => c3d });
  assert.equal(c3d.calls.length, 1);

  // обратный клик возвращает день
  btn.click();
  assert.equal(html.dataset.theme, 'day');
  assert.equal(getTheme(), 'day');
  assert.equal(btn.getAttribute('aria-label'), 'Включить ночную тему');
  assert.equal(btn.getAttribute('aria-pressed'), 'false');
  assert.equal(store.get(THEME_KEY), 'day');
  assert.deepEqual(c3d.calls.map((c) => c[0]), ['night', 'day']);
  assert.ok(c3d.calls.every((c) => c[1].instant === false));
});

test('theme.js: восстановление из html[data-theme] без записи в хранилище и без вызова 3D', () => {
  const { btn, meta, store } = installDom({ initialTheme: 'night', stored: 'day' });
  const c3d = fakeC3D();
  initTheme({ getC3D: () => c3d });
  assert.equal(getTheme(), 'night');
  assert.equal(btn.getAttribute('aria-label'), 'Включить дневную тему');
  assert.equal(btn.getAttribute('aria-pressed'), 'true');
  assert.equal(meta.getAttribute('content'), '#1B2A3E');
  assert.equal(store.get('navigator.theme.v1'), 'day', 'инициализация не перезаписывает предпочтение');
  assert.equal(c3d.calls.length, 0);
  assert.ok(!btn.classList.contains('is-switching'), 'при восстановлении без анимации');
});

test('theme.js: безопасное хранилище (отказ → день) и работа переключателя без хранилища', () => {
  const { html, btn, store } = installDom({ throwStorage: true });
  assert.equal(readStoredTheme(), 'day', 'недоступное хранилище → день');
  const c3d = fakeC3D();
  initTheme({ getC3D: () => c3d });
  assert.equal(html.dataset.theme, 'day');
  btn.click(); // toggleTheme → persist внутри try/catch
  assert.equal(html.dataset.theme, 'night');
  assert.deepEqual(c3d.calls, [['night', { instant: false }]]);
  btn.click();
  assert.equal(html.dataset.theme, 'day');
  assert.equal(store.size, 0);
});

test('theme.js: reduced motion — без классов анимации; два быстрых клика возвращают исходную тему', () => {
  const { html, btn } = installDom({ reduced: true });
  const c3d = fakeC3D();
  initTheme({ getC3D: () => c3d });
  btn.click();
  assert.equal(html.dataset.theme, 'night');
  assert.ok(!html.classList.contains('theme-switch'), 'reduced motion: без перехода цветов');
  assert.ok(!btn.classList.contains('is-switching'), 'reduced motion: без подсветки');
  assert.deepEqual(c3d.calls, [['night', { instant: false }]]);

  // быстрый двойной клик: второй считается от фактического состояния html
  toggleTheme({ getC3D: () => c3d });
  toggleTheme({ getC3D: () => c3d });
  assert.equal(html.dataset.theme, 'night', 'два переключения возвращают night');
  assert.deepEqual(c3d.calls.map((c) => c[0]), ['night', 'day', 'night']);
});

test('theme.js: 3D может отсутствовать или не иметь setTheme — оболочка переключается', () => {
  const { html } = installDom();
  initTheme({ getC3D: () => null });
  applyTheme('night', { getC3D: () => null });
  assert.equal(html.dataset.theme, 'night');
  applyTheme('day', { getC3D: () => ({}) });
  assert.equal(html.dataset.theme, 'day');
});
