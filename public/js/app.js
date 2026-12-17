// Навигатор по Бауманке · оболочка приложения: кампус 3D/2D, этажи /atlas, маршрут по ГУК.
import * as core from './core.js';
import { icon, logomark } from './icons.js';
import { mountCampus } from './campus.js';
import * as journey from './journey.js';
import { loadAtlasIndex, loadLevelGeometry, levelImageUrl, AtlasError, loadInteriorsIndex, loadInterior } from './atlas-api.js';

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const FAV_KEY = 'navigator.favorites.v1';
const ARCHIVE_ATLAS_IDS = new Set([6, 9]); // снесённые здания из ZIP: только каталог/архивный план, не на карту
const WING = { north: 'Северное крыло', south: 'Южное крыло', central: 'Центральный корпус' };

let plan = null, directory = null, campusData = null, meta = null, siteData = null, osmData = null;
let scene = null, sceneModuleId = null, sceneFallback = false, sceneModeApplied = null;
let campus = null;                 // 2D-ортография / fallback без WebGL (SVG, campus.js)
let c3d = null, c3dFailed = false, campus3dModule = null;
let floorViewer = null, floor3dModule = null, floorViewerFailed = false;
let floorLoadToken = 0, floorAbort = null;
let floorState = { loading: false, error: null, level: null, item: null };
// ручной разбор интерьеров (/interiors/): index — какие листы есть; ID.json грузим лениво при открытии этажа
const interiors = { set: new Set(), cache: new Map(), loading: new Map() };
let toastTimer = null, lastFocusBeforePopover = null, urlTimer = null, campusNotice = null;
let campusSwitchSeq = 0, campusActionSeq = 0; // campusActionSeq — последнее явное действие пользователя в кампусе побеждает стартовые загрузки
let levelLabels = {};
const composites = { list: [], byId: new Map(), sheets: [], compBySheet: new Map(), anchors: { left: [102, 785], right: [3184, 785] }, raw: null };
const NET_FILES = ['guk', 'tower', 'ulk', 'street', 'other'];
const net = { index: null, chunks: [], missing: [], defects: [], error: null };
let journeyMap = null, journeyMapLoading = null;
let campusScene = null;
const atlas = { index: null, error: null, items: [], byKey: new Map(), byLevel: new Map(), totalLevels: 0 };
const GUK_ORDER = [15, 19, 21, 22, 17, 2, 5, 8, 13, 14, 3, 4];

const S = {
  scene: 'b', mode: 'campus', mapMode: '3d', floor: '4',
  origin: null, dest: null,
  fromText: '', toText: '',
  fromNotice: null, toNotice: null,
  route: null, jroute: null, via: [], legacy: { origin: null, dest: null }, preferLift: false, activeStep: -1,
  sheet: 'collapsed',
  favs: [],
  lb: null,
  campus: {
    view: 'map', cview: '3d', buildingKey: null, levelId: null,
    cam: { az: null, el: null, zoom: null },
    fcam: { az: null, tilt: null, zoom: null },
    q: '', lb: null,
  },
};

const ui = {};
const reducedMotion = () => !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);

/* ------------------------------------------------------------------ */
/* Загрузка                                                            */
/* ------------------------------------------------------------------ */

async function boot() {
  try {
    if (new URLSearchParams(location.search).get('fallback') === '1') window.__NAV_FORCE_FALLBACK__ = true;
    const opt = (u) => fetch(u).then((r) => (r.ok ? r.json() : null)).catch(() => null);
    const [p, d, c, m, sl, osm, ll, cmp, cs] = await Promise.all([
      fetch('data/plan.json').then((r) => r.json()),
      fetch('data/directory.json').then((r) => r.json()),
      fetch('data/campus.json').then((r) => r.json()),
      fetch('data/meta.json').then((r) => r.json()),
      opt('data/site-layout.json'), opt('data/osm-context.json'), opt('data/level-labels.json'),
      opt('data/composites.json'), opt('data/campus-scene.json'),
    ]);
    plan = p; directory = d; campusData = c; meta = m; siteData = sl; osmData = osm; campusScene = cs;
    levelLabels = (ll && ll.labels) || {};
    if (cmp && Array.isArray(cmp.composites)) {
      composites.raw = cmp;
      composites.list = cmp.composites.slice().sort((a, b) => a.floor - b.floor);
      composites.byId = new Map(composites.list.map((x) => [x.id, x]));
      composites.sheets = Array.isArray(cmp.sheets) ? cmp.sheets : [];
      composites.compBySheet = new Map();
      if (cmp.anchors) composites.anchors = cmp.anchors;
      composites.sheets.forEach((sh) => {
        [['south', sh.south], ['tower', sh.tower], ['north', sh.north]].forEach(([role, lid]) => composites.compBySheet.set(lid, { floor: sh.floor, compositeId: sh.composite, role }));
      });
    }
  } catch (err) {
    $('#loading').textContent = 'Не удалось загрузить данные навигатора';
    console.error(err);
    return;
  }
  // Комплект этажей /atlas — необязателен для запуска; при отсутствии честно сообщаем.
  try {
    atlas.index = await loadAtlasIndex();
    atlas.error = null;
    // клиентская нормализация подписей уровней (конфликты описи с надписями на планах; сам index не меняем)
    atlas.index.buildings.forEach((b) => b.levels.forEach((l) => {
      const ov = levelLabels[String(l.id)];
      if (ov != null) { l.rawLabel = l.label; l.label = String(ov); }
    }));
  } catch (err) {
    atlas.index = null;
    atlas.error = {
      code: (err && err.code) || 'NO_ATLAS',
      message: err && err.code === 'NOT_FOUND' ? 'Каталог этажей ещё не собран.' : ((err && err.message) || 'Комплект этажей пока недоступен.'),
    };
  }
  try {
    const iidx = await loadInteriorsIndex();
    interiors.set = new Set(iidx.levels);
  } catch (e) {
    interiors.set = new Set();
  }
  // Сеть маршрутов: 5 независимых JSON (guk, tower, ulk, street, other); отсутствие любого не ломает UI
  try {
    const chunks = await Promise.all(NET_FILES.map((name) => fetch(`network/${name}.json`, { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null)).catch(() => null)));
    net.chunks = chunks;
    net.missing = NET_FILES.filter((_, i) => !chunks[i]);
    net.index = journey.buildJourneyIndex(chunks, atlas.index, composites.raw);
    net.defects = (net.index && net.index.defects) || [];
    if (net.index && net.index.byId) for (const n of net.index.byId.values()) n.__net = true;
  } catch (e) {
    console.warn('network index:', e);
    net.error = e && e.message ? e.message : String(e);
    net.index = null;
  }
  buildCatalog();
  S.favs = loadFavs();
  initStaticDom();
  bindEvents();
  applyUrl(location.search, { initial: true });
  renderAll();
  if (S.mode === 'campus') {
    await enterCampus({ initial: true });
  } else {
    await loadScene(S.scene);
    syncScene({ route: true, instant: true });
  }
  $('#loading').classList.add('is-hidden');
  updateUrl();
  window.addEventListener('popstate', onPopState);
  window.__NAV__ = { S, atlas, app, net, journey, getScene: () => scene, getPlan: () => plan, getC3D: () => c3d, getFloorViewer: () => floorViewer, getCampus: () => campus, getJourneyMap: () => journeyMap };
}

function loadFavs() {
  try {
    const arr = JSON.parse(localStorage.getItem(FAV_KEY) || '[]');
    return Array.isArray(arr) ? arr.filter((f) => f && f.from && f.to) : [];
  } catch { return []; }
}
function saveFavs() {
  try { localStorage.setItem(FAV_KEY, JSON.stringify(S.favs)); } catch { /* приватный режим */ }
}

/* ------------------------------------------------------------------ */
/* Статическая разметка                                                */
/* ------------------------------------------------------------------ */

function initStaticDom() {
  Object.assign(ui, {
    app: $('#app'), tabRoute: $('#tab-route'), tabCampus: $('#tab-campus'),
    panel: $('#panel'), atlasControls: $('#atlas-controls'),
    sceneRoot: $('#scene-root'), campusRoot: $('#campus-root'), campus3dRoot: $('#campus3d-root'),
    floorRoot: $('#floor-root'), floorNote: $('#floor-note'),
    campusPanel: $('#campus-panel'), campusControls: $('#campus-controls'),
    campusQ: $('#campus-q'), campusListbox: $('#campus-listbox'), campusQCear: $('#campus-q-clear'),
    inputFrom: $('#input-from'), inputTo: $('#input-to'), listbox: $('#listbox'),
    journeyRoot: $('#journey-root'), viaRow: $('#via-row'), viaChips: $('#via-chips'), viaField: $('#via-field'),
    btnViaAdd: $('#btn-via-add'), inputVia: $('#input-via'), viaFieldClear: $('#via-field-clear'), routeOpts: $('#route-opts'),
    noticeSlot: $('#notice-slot'), summarySlot: $('#summary-slot'), stepsSlot: $('#steps-slot'),
    actionsSlot: $('#actions-slot'), sourceLine: $('#source-line'), floorGroup: $('#floor-group'),
    btnSave: $('#btn-save'), btnShare: $('#btn-share'), btnBuilding: $('#btn-building'),
    cRotateGroup: $('#campus-rotate-group'),
  });
  $('#logo-slot').innerHTML = logomark(32);
  $('#tab-route').insertAdjacentHTML('afterbegin', icon('route', '', 19));
  $('#tab-campus').insertAdjacentHTML('afterbegin', icon('campus', '', 19));
  $('#btn-fav').insertAdjacentHTML('afterbegin', icon('bookmark', '', 19));
  $('#btn-help').innerHTML = icon('help', '', 20);
  $('#btn-save').innerHTML = icon('bookmark', '', 19);
  $('#btn-share').innerHTML = icon('share', '', 19);
  $('#btn-swap').innerHTML = icon('swap', '', 19);
  $('#btn-building').innerHTML = `${icon('building', '', 18)}<span id="building-label">Главный учебный корпус</span>${icon('chevronDown', 'chev', 16)}`;
  $('#btn-zoom-in').innerHTML = icon('plus', '', 19);
  $('#btn-zoom-out').innerHTML = icon('minus', '', 19);
  $('#btn-fit').innerHTML = icon('fit', '', 19);
  $('#c-zoom-in').innerHTML = icon('plus', '', 19);
  $('#c-zoom-out').innerHTML = icon('minus', '', 19);
  $('#c-fit').innerHTML = icon('fit', '', 19);
  $('#c-rot-l').innerHTML = icon('rotate-left', '', 19);
  $('#c-rot-r').innerHTML = icon('rotate-right', '', 19);
  $('#btn-campus-route').innerHTML = icon('route', '', 19);
  $('#campus-search-ico').innerHTML = icon('search', '', 18);
  $('#campus-q-clear').innerHTML = icon('close', '', 13);
  $('#sheet-chev').innerHTML = icon('chevronDown', 'chev', 18);
  $$('.field-clear[data-side]').forEach((b) => { b.innerHTML = icon('close', '', 13); });
  $('#campus-source-line').innerHTML = sourceLineHtml(false, true);
  buildHelpPopover();
}

function sourceLineHtml(withIu, campusMode) {
  if (campusMode) {
    return `<span>Геометрия кампуса: <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">© OpenStreetMap contributors</a> (ODbL 1.0)</span><span class="sep">·</span><a href="https://bmstu.ru/bachelor/bauman-map" target="_blank" rel="noopener noreferrer">Карта МГТУ</a><span class="sep">·</span><span>миниатюры условные</span>`;
  }
  let h = `<a href="https://bmstu.ru/for-students/navigation" target="_blank" rel="noopener noreferrer">Схема · bmstu.ru</a>`;
  if (withIu) h += `<span class="sep">·</span><a href="https://itbmstu.ru/contacts/" target="_blank" rel="noopener noreferrer">ИУ3 · itbmstu.ru</a>`;
  return h;
}

function buildHelpPopover() {
  const acc = Object.entries(plan.provenance.accuracyLevels);
  const src = plan.provenance.sources.map((s) => `<li><a href="${esc(s.url)}" target="_blank" rel="noopener noreferrer">${esc(s.title)}</a></li>`).join('');
  const lim = (meta.limitations || []).map((l) => `<li>${esc(l)}</li>`).join('');
  $('#popover-help').innerHTML = `
    <div class="pop-head"><h2 class="pop-title">Как читать навигатор</h2><button class="pop-close" type="button" data-close-pop aria-label="Закрыть">${icon('close', '', 16)}</button></div>
    <p><b>Кампус</b> — объёмная карта МГТУ: 27 корпусов и 153 плана, Яуза, улицы, парки и кварталы. Нажмите корпус на карте или выберите в каталоге/поиске — откроются его этажи. Кнопка 3D/2D переключает объём и плоский план. Здания №6 и №9 — архивные (снесены) и на карту не выносятся.</p>
    <p><b>Маршрут</b> — поиск по номерам, корпусам и ориентирам; путь по размеченным проходам на настоящих планах и карте кампуса. Можно добавить остановку «Через» и включить «Предпочесть лифт» (только там, где лифт есть в данных; его работа не гарантируется). Неразмеченные участки показываются как разрывы — маршрут не считается проверенным целиком. Для номеров «Только на плане» доступно «Показать на плане». GPS не используется: шаги переключаются кнопками «Назад / Дальше / Завершить».</p>
    <p><b>Управление:</b> перетаскивание — сдвиг/поворот, колесо или щипок — масштаб, клик по корпусу или номеру — выбрать. Клавиатура: <b>Tab</b>, <b>↑ ↓</b> по подсказкам, <b>Enter</b> — выбрать, <b>Esc</b> — закрыть.</p>
    <h3>Точность</h3>
    <div class="acc">${acc.map(([k, v], i) => `<span class="${i === 0 ? 'key' : ''}" title="${esc(v)}">${esc(k)}</span>`).join('')}</div>
    <p>${esc(plan.provenance.accuracyLevels['привязка'])}</p>
    <h3>Источники</h3><ul>${src}</ul>
    <p>Геометрия кампуса: <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">© OpenStreetMap contributors</a>, ODbL 1.0. Поэтажные планы — комплект <code>/atlas</code> (производные данные исходных планов).</p>
    <h3>Ограничения</h3><ul>${lim}</ul>
    <div class="help-foot">${esc(meta.status)} Данные: ${esc(meta.version)}.</div>`;
}

/* ------------------------------------------------------------------ */
/* URL                                                                 */
/* ------------------------------------------------------------------ */

function urlState() {
  if (S.mode === 'campus') {
    const c = S.campus;
    return {
      scene: S.scene, mode: 'campus', mapMode: '3d',
      campus: {
        view: c.cview, building: c.buildingKey || null, level: c.view === 'floor' ? c.levelId : null,
        az: c.cam.az, el: c.cam.el, zoom: c.cam.zoom, d: c.cam.d,
        faz: c.fcam.az, ftilt: c.fcam.tilt, fzoom: c.fcam.zoom,
      },
    };
  }
  const fromRef = S.origin ? refForUrl(S.origin)
    : (S.fromNotice && S.fromNotice.kind === 'decoded' ? S.fromNotice.info.code : null);
  const toRef = S.dest ? refForUrl(S.dest)
    : (S.toNotice && S.toNotice.kind === 'decoded' ? S.toNotice.info.code : null);
  return {
    scene: S.scene, mode: 'route', mapMode: S.mapMode,
    fromRef, toRef,
    via: S.via.map(refForUrl),
    floor: S.route && S.route.ok ? S.floor : (S.floor || null),
    step: S.activeStep >= 0 ? S.activeStep : null,
  };
}
function updateUrl() {
  if (urlTimer) { clearTimeout(urlTimer); urlTimer = null; }
  let qs = core.buildSearchString(urlState());
  if (S.mode === 'route' && S.via.length) {
    qs += `${qs.includes('?') ? '&' : '?'}via=${encodeURIComponent(S.via.map(refForUrl).join(','))}`;
  }
  if (S.mode === 'route' && S.preferLift) {
    qs += `${qs.includes('?') ? '&' : '?'}lift=1`;
  }
  try { history.replaceState(null, '', qs); } catch (e) { /* file:// */ }
}
function scheduleUrl() {
  if (urlTimer) clearTimeout(urlTimer);
  urlTimer = setTimeout(() => { urlTimer = null; updateUrl(); }, 280);
}

/* ------------------------------------------------------------------ */
/* Сеть маршрутов (network/*.json + journey.js)                        */
/* ------------------------------------------------------------------ */

function isNet(x) { return !!(x && x.__net); }
function refLabel(x) {
  if (!x) return '';
  if (isNet(x)) {
    if (Number(x.building) === 17 && x.kind === 'poi') return 'Дом физики · Клубный корпус';
    return x.label || x.title || x.id;
  }
  return x.number || x.short || x.title || x.id;
}
function refForUrl(x) {
  if (!x) return '';
  if (isNet(x)) return x.id;
  return core.refForEntry(x);
}
/** Точка — узел сети? (для legacy-входа ищем парный узел сети по подписи/алиасам). */
function legacyNetNode(entry) {
  if (!entry || !net.index) return isNet(entry) ? entry : null;
  if (isNet(entry)) return entry;
  const labels = [entry.number, entry.short, entry.title].filter(Boolean).map((v) => normLite(v));
  if (!labels.length) return null;
  const wantKind = entry.isPlace ? 'poi' : 'room';
  const cands = [];
  for (const n of net.index.byId.values()) {
    if (!['room', 'poi', 'building'].includes(n.kind)) continue;
    const nl = normLite(n.label || '');
    const als = (n.aliases || []).map(normLite);
    if (labels.includes(nl) || labels.some((l) => als.includes(l))) cands.push(n);
  }
  if (!cands.length) return null;
  cands.sort((a, b) => (a.kind === wantKind ? 0 : 1) - (b.kind === wantKind ? 0 : 1));
  return cands[0];
}
/** Узел сети → старая запись плана (только если номер/место есть в старой схеме ГУК). */
function netLegacyEntry(node) {
  if (!node) return null;
  if (!isNet(node)) return node;
  if (node.kind === 'building') return null;
  const qs = [node.label, ...(node.aliases || [])].filter(Boolean);
  for (const q of qs) {
    try {
      const r = core.resolveRef(q, plan, directory);
      if (r && r.entry && r.entry.routable) return r.entry;
    } catch (e) { /* ignore */ }
  }
  return null;
}
function toLegacyEntry(x) {
  if (!x) return null;
  if (!isNet(x)) return x;
  return netLegacyEntry(x);
}
function toNetNode(x) {
  if (!x) return null;
  if (isNet(x)) return x;
  if (x.__catalog) return null;
  return legacyNetNode(x);
}
/** Строка URL/поля ввода → { entry: legacyEntry | netNode } | { decoded } | { raw }. */
function resolveRouteInput(str) {
  if (str == null) return null;
  const s = String(str).trim();
  if (!s) return null;
  if (net.index) {
    if (net.index.byId.has(s)) { const n = net.index.byId.get(s); if (isNet(n)) return { entry: n }; }
    if (/:/.test(s)) {
      const n = net.index.byId.get(s);
      if (n) return { entry: n };
    }
  }
  const old = core.resolveRef(s, plan, directory);
  if (old && old.entry) return old;
  if (net.index) {
    const found = journey.searchJourney(net.index, s, 4);
    if (found.length) {
      const exact = found.find((n) => normLite(n.label) === normLite(s)) || found[0];
      return { entry: exact };
    }
  }
  return old || { raw: s };
}
/** Единый список поиска: узлы сети + старые записи плана + (при необходимости) расшифровка. */
function buildingNameById(id) {
  if (id == null) return '';
  if (Number(id) === 17) return 'Клубный корпус · Дом физики';
  const b = ((siteData && siteData.buildings) || []).find((x) => Number(x.atlasId) === Number(id));
  if (b && b.name) return b.name;
  const a = atlas.index && Array.isArray(atlas.index.buildings) ? atlas.index.buildings.find((x) => Number(x.id) === Number(id)) : null;
  return a && a.name ? a.name : '';
}
function floorLabelText(lab) {
  const v = String(lab == null ? '' : lab).trim();
  if (!v) return '';
  if (/^-?\d+$/.test(v)) return `${v} этаж`;
  if (/этаж/i.test(v)) return v;
  return v;
}
function sheetFloorText(sheet) {
  if (sheet == null) return '';
  const n = Number(sheet);
  if (n === 0) return '';
  const found = atlas.byLevel.get(n);
  if (found) return floorLabelText(found.level.label);
  const comp = composites.byId.get(n);
  if (comp) return `${comp.floor} этаж · 3 секции`;
  return '';
}
/** Адрес для выдачи/выбора: «Фанагорийские казармы · 1 этаж», без дубля имени и тех. путей. */
function netAddress(n) {
  if (!n) return '';
  if (Number(n.sheet) === 0) {
    if (n.kind === 'building') return 'Корпус · кампус';
    if (n.kind === 'entrance') return 'Вход · кампус';
    return 'Ориентир · кампус';
  }
  const parts = [];
  if (n.kind === 'poi' && [19, 21, 22].includes(Number(n.building))) parts.push('ГУК');
  else {
    const bn = buildingNameById(n.building);
    if (bn) parts.push(bn);
  }
  const ft = sheetFloorText(n.sheet) || floorLabelText(n.floor);
  if (ft && !parts.includes(ft)) parts.push(ft);
  return parts.join(' · ');
}
function netKindWord(n) {
  if (!n) return '';
  if (n.notation === 'sheet') return 'Метка на чертеже';
  if (n.kind === 'building') return 'Корпус';
  if (n.kind === 'poi') return 'Ориентир';
  if (n.kind === 'entrance') return 'Вход';
  return '';
}
function netBadges(n) {
  const out = [];
  if (n.notation === 'sheet') out.push('<span class="lb-badge">Метка на чертеже</span>');
  if (n.access === 'plan' && n.notation !== 'sheet') out.push('<span class="lb-badge warn">Только на плане</span>');
  if (n.kind === 'building') out.push('<span class="lb-badge ok">Корпус</span>');
  else if (n.kind === 'poi') out.push('<span class="lb-badge iu">Ориентир</span>');
  else if (n.kind === 'entrance') out.push('<span class="lb-badge ok">Вход</span>');
  return out.join('');
}
function netSubtitle(node) {
  return netAddress(node);
}
function levelTitle(level) {
  if (level == null) return '';
  if (Number(level) === 0) return 'Кампус и улицы';
  const comp = composites.byId.get(Number(level));
  if (comp) return `ГУК · ${comp.floor} этаж · 3 секции`;
  const found = atlas.byLevel.get(Number(level));
  if (found) return `${found.item.name} · ${floorLabelText(found.level.label)}`;
  return 'План';
}
/** Единый список поиска: узлы сети (с адресом и пометками) + старые записи плана ГУК. */
function unifiedItems(raw, limit = 10) {
  const q = String(raw || '').trim();
  const items = [];
  const pushNet = (n) => { if (n && !items.some((x) => x.type === 'net' && x.node.id === n.id)) items.push({ type: 'net', node: n }); };
  if (!q) {
    const popIds = ['p:103:420', 'p:121:427ю', 'p:78:433', 'b:19', 'b:20'];
    if (net.index) popIds.forEach((id) => pushNet(net.index.byId.get(id)));
    for (const e of popularEntries()) {
      const lab = normLite(refLabel(e.entry));
      if (items.some((x) => x.type === 'net' && normLite(refLabel(x.node)) === lab)) continue;
      items.push(e);
    }
    return items.slice(0, limit);
  }
  if (net.index) for (const n of journey.searchJourney(net.index, q, limit + 4)) pushNet(n);
  const res = core.searchEntries(q, plan, directory, { limit: 8 });
  for (const e of res.entries) {
    const lab = normLite(refLabel(e.entry));
    if (items.some((x) => x.type === 'net' && normLite(refLabel(x.node)) === lab)) continue;
    items.push({ type: 'entry', entry: e.entry });
  }
  if (res.decoded && !items.length) items.push({ type: 'decoded', info: res.decoded });
  return items.slice(0, limit);
}
/** Кнопки «Показать на плане» для концов маршрута (в т.ч. когда маршрута нет). */
function showOnPlanNodes() {
  const out = [];
  for (const x of [S.origin, S.dest]) {
    const n = toNetNode(x);
    if (!n || n.sheet == null) continue;
    if (!(Array.isArray(n.center) || Array.isArray(n.point))) continue;
    if (!out.some((u) => u.id === n.id)) out.push(n);
  }
  return out;
}
function planButtonsHtml() {
  const nodes = showOnPlanNodes();
  if (!nodes.length) return '';
  return `<div class="plan-only-actions">${nodes.map((n) => `<button class="cc-btn soft" type="button" data-show-on-plan="${esc(n.id)}">${icon('layers', '', 15)}Показать на плане: ${esc(refLabel(n))}</button>`).join('')}</div>`;
}

/** Бейджи концов «Только на плане» / «Метка на чертеже» в панели маршрута. */
function planBadgesHtml() {
  const parts = [];
  const seen = new Set();
  for (const x of [S.origin, S.dest]) {
    const n = toNetNode(x);
    if (!n || seen.has(n.id)) continue;
    seen.add(n.id);
    if (n.notation === 'sheet') parts.push(`<span class="end-badge"><span class="lb-badge">Метка на чертеже</span> ${esc(refLabel(n))}</span>`);
    else if (n.access === 'plan') parts.push(`<span class="end-badge"><span class="lb-badge warn">Только на плане</span> ${esc(refLabel(n))}</span>`);
  }
  return parts.length ? `<div class="end-badges">${parts.join('')}</div>` : '';
}
/** Открыть лист с точкой на плане (2D) и, если можно, центрировать номер. */
/** Синхронизировать нативный селектор номера на ручном плане с выбранным id. */
function syncRoomPick(roomId) {
  const sel = document.getElementById('floor-room-pick');
  if (!sel || roomId == null) return;
  const id = String(roomId);
  const opts = Array.from(sel.options || []);
  if (opts.some((o) => o.value === id)) { sel.value = id; return; }
  if (floorViewer && typeof floorViewer.getRooms === 'function') {
    const rooms = floorViewer.getRooms() || [];
    const rr = rooms.find((x) => String(x.id) === id || String(x.name) === id);
    if (rr) {
      const m = opts.find((o) => o.value === String(rr.id)) || opts.find((o) => o.textContent === rr.name);
      if (m) sel.value = m.value;
    }
  }
}
async function showNodeOnPlan(id) {
  const node = net.index && net.index.byId.get(id);
  if (!node) return;
  const act = ++campusActionSeq;
  const jp = journey.journeyPoint(net.index, node);
  let levelId = jp && jp.level != null ? jp.level : null;
  if (levelId == null) levelId = Number(node.sheet);
  if (levelId == null || !atlas.byLevel.has(levelId)) {
    if (node.sheet != null && atlas.byLevel.has(Number(node.sheet))) levelId = Number(node.sheet);
    else { showToast('План этого листа недоступен в атласе'); return; }
  }
  closePopovers(); closeListbox();
  if (S.mode !== 'campus') await switchMode('campus');
  S.campus.cview = '2d';
  updateCampusControls();
  const found = atlas.byLevel.get(levelId);
  if (found && found.item) S.campus.buildingKey = found.item.key;
  const loaded = await openLevelById(levelId, {});
  if (loaded !== true || act !== campusActionSeq || S.mode !== 'campus') return;
  try {
    if (floorViewer && typeof floorViewer.showRoom === 'function') {
      const r = floorViewer.showRoom(node.id);
      if (r && r.ok) { syncRoomPick(r.id || node.id); setTimeout(() => syncFloorCam(), 380); }
    }
  } catch (e) { /* ignore */ }
}
function setSideFromResolved(side, resolved) {
  if (!resolved) {
    if (side === 'from') { S.origin = null; S.fromText = ''; S.fromNotice = null; }
    else { S.dest = null; S.toText = ''; S.toNotice = null; }
    return;
  }
  if (resolved.entry) {
    const e = resolved.entry;
    const lab = refLabel(e);
    const notice = isNet(e) ? null : (e.routable ? null : { kind: 'unroutable', entry: e });
    if (side === 'from') { S.origin = e; S.fromText = lab; S.fromNotice = notice; }
    else { S.dest = e; S.toText = lab; S.toNotice = notice; }
  } else if (resolved.decoded) {
    const info = resolved.decoded;
    if (side === 'from') { S.origin = null; S.fromText = info.code; S.fromNotice = { kind: 'decoded', info }; }
    else { S.dest = null; S.toText = info.code; S.toNotice = { kind: 'decoded', info }; }
  } else {
    const raw = resolved.raw || '';
    if (side === 'from') { S.origin = null; S.fromText = raw; S.fromNotice = null; }
    else { S.dest = null; S.toText = raw; S.toNotice = null; }
  }
}

function applyUrl(search, { initial = false } = {}) {
  const u = core.parseUrlState(search, plan, directory);
  const q = new URLSearchParams(search || '');
  S.scene = 'b';
  S.mapMode = u.mapMode;
  const hasRouteParams = !!(u.from || u.to || u.step != null);
  const explicitMode = q.get('mode');
  const sceneParam = q.get('scene');
  if (explicitMode === 'campus') S.mode = 'campus';
  else if (explicitMode === 'route') S.mode = 'route';
  else if (sceneParam === 'a' || sceneParam === 'b') S.mode = 'route';
  else if (hasRouteParams) S.mode = 'route';
  else S.mode = 'campus';
  // маршрут
  S.via = [];
  if (u.from || u.to) {
    setSideFromResolved('from', u.from ? resolveRouteInput(u.from) : null);
    setSideFromResolved('to', u.to ? resolveRouteInput(u.to) : null);
  } else if (initial) {
    S.origin = core.entryById(plan, 'r:420');
    S.dest = core.entryById(plan, 'r:427ю');
    S.fromText = '420'; S.toText = '427ю'; S.fromNotice = null; S.toNotice = null;
  }
  S.preferLift = q.get('lift') === '1';
  const viaParam = q.get('via');
  if (viaParam && net.index) {
    viaParam.split(',').map((x) => x.trim()).filter(Boolean).forEach((str) => {
      const r = resolveRouteInput(str);
      if (r && r.entry && isNet(r.entry) && !S.via.some((v) => v.id === r.entry.id) && S.via.length < 3) S.via.push(r.entry);
    });
  }
  S.activeStep = u.step != null ? u.step : -1;
  recompute({ keepStep: true, floorOverride: u.floor });
  if (u.floor && plan.floors[u.floor]) S.floor = u.floor;
  else if (S.route && S.route.ok) S.floor = S.route.floors[0];
  else if (!S.floor || !plan.floors[String(S.floor)]) S.floor = '4';
  if (S.route && S.route.ok) {
    if (S.activeStep >= S.route.steps.length) S.activeStep = -1;
    if (S.activeStep >= 0 && S.route.steps[S.activeStep]) S.floor = S.route.steps[S.activeStep].floor;
  } else S.activeStep = -1;
  S.sheet = 'collapsed';
  // кампус
  const c = S.campus;
  c.view = 'map'; c.levelId = null; c.q = ''; c.lb = null;
  c.cview = q.get('view') === '2d' ? '2d' : '3d';
  let bKey = q.get('building') || null;
  if (bKey && !atlas.byKey.has(bKey)) {
    const low = String(bKey).toLowerCase();
    const bk = atlas.items.find((it) => String(it.block).toLowerCase() === low || (it.atlas && String(it.atlas.id) === String(bKey)) || String(it.code).toLowerCase() === low);
    bKey = bk ? bk.key : null;
  }
  c.buildingKey = bKey;
  const lvl = q.get('level');
  if (lvl != null && /^\d+$/.test(lvl)) {
    const found = atlas.byLevel.get(parseInt(lvl, 10));
    if (found) { c.levelId = found.level.id; c.buildingKey = found.item.key; c.view = 'floor'; }
  }
  const num = (k) => { const v = q.get(k); return v != null && v !== '' && Number.isFinite(+v) ? +v : null; };
  c.cam = { az: num('az'), el: num('el'), zoom: num('zoom'), d: num('d') };
  c.fcam = { az: num('faz'), tilt: num('ftilt'), zoom: num('fzoom') };
  campusNotice = null;
}

async function onPopState() {
  applyUrl(location.search, { initial: false });
  closePopovers();
  S.lb = null;
  renderAll();
  if (S.mode === 'campus') {
    await enterCampus({ initial: true, fromPop: true });
  } else {
    await loadScene(S.scene);
    syncScene(S.activeStep >= 0 ? { step: true, instant: true } : { route: true, instant: true });
  }
}

/* ------------------------------------------------------------------ */
/* Маршрут                                                             */
/* ------------------------------------------------------------------ */

function recompute({ keepStep = false, floorOverride = null } = {}) {
  S.route = null; S.jroute = null; S.legacy = { origin: null, dest: null };
  const o = S.origin, d = S.dest;
  let legacyFail = null;
  // 1) Старая схема ГУК: ровно 2 конца, без «Через», обе точки есть в старом плане, и старый маршрут строится.
  if (!S.via.length && o && d) {
    const lo = toLegacyEntry(o), ld = toLegacyEntry(d);
    if (lo && ld) {
      let lr = null;
      try { lr = core.buildRoute(plan, lo, ld); } catch (e) { lr = null; }
      if (lr && lr.ok) { S.route = lr; S.legacy = { origin: lo, dest: ld }; }
      else if (lr) legacyFail = lr;
    }
  }
  if (S.route && S.route.ok) {
    if (!keepStep) S.activeStep = -1;
    if (floorOverride && plan.floors[floorOverride]) S.floor = floorOverride;
    else if (!keepStep) S.floor = S.route.floors[0];
    if (S.activeStep >= S.route.steps.length) S.activeStep = -1;
    return;
  }
  // 2) Новая сеть (настоящий граф): любые пары, корпуса, улица, «Через», одиночные и сборные листы.
  if (o && d) {
    if (net.index) {
      const ro = toNetNode(o), rd = toNetNode(d);
      const viaN = S.via.map(toNetNode);
      if (ro && rd && viaN.every(Boolean)) {
        try {
          S.jroute = journey.planJourney(net.index, [ro.id, ...viaN.map((n) => n.id), rd.id], { preferLift: !!S.preferLift });
        } catch (e) {
          S.jroute = { status: 'none', steps: [], message: 'Не удалось построить маршрут по сети: ' + (e && e.message ? e.message : 'ошибка') };
        }
      } else {
        S.jroute = { status: 'none', steps: [], message: 'Для этой точки пока нет размеченного прохода — маршрут не строится.' };
      }
    } else {
      S.jroute = { status: 'none', steps: [], message: 'Данные для маршрута пока недоступны.' };
    }
  }
  if (legacyFail && !(S.jroute && (S.jroute.status === 'ok' || S.jroute.status === 'partial'))) S.route = legacyFail;
  if (journeyActive()) {
    if (!keepStep) S.activeStep = -1;
    if (S.activeStep >= S.jroute.steps.length) S.activeStep = -1;
    return;
  }
  if (S.route && !S.route.ok) {
    S.activeStep = -1;
    const e = S.dest || S.origin;
    const le = e ? toLegacyEntry(e) : null;
    if (le && plan.floors[String(le.floor)]) S.floor = String(le.floor);
  } else if (!keepStep) S.activeStep = -1;
}

function journeyActive() {
  return !(S.route && S.route.ok) && !!(S.jroute && (S.jroute.status === 'ok' || S.jroute.status === 'partial') && Array.isArray(S.jroute.steps) && S.jroute.steps.length);
}
/** Нет связи между точками: показываем целевой лист в карте пути без линии (вместо старой схемы ГУК). */
function journeyPlanFallback() {
  if (journeyActive() || !net.index || !S.jroute || S.jroute.status !== 'none') return null;
  if (S.route && S.route.ok) return null;
  for (const x of [S.dest, S.origin]) {
    if (!isNet(x)) continue;
    if (x.sheet == null) continue;
    const jp = journey.journeyPoint(net.index, x);
    let level = jp && jp.level != null ? jp.level : null;
    if (level == null) level = Number(x.sheet);
    if (level == null) continue;
    if (level === 0 || atlas.byLevel.has(level) || composites.byId.has(level)) return { level, node: x };
  }
  return null;
}
function journeyStageActive() { return journeyActive() || !!journeyPlanFallback(); }
function activeSteps() {
  if (S.route && S.route.ok) return S.route.steps;
  if (journeyActive()) return S.jroute.steps;
  return [];
}
function hasActiveRoute() {
  return !!((S.route && S.route.ok) || journeyActive());
}
function routeStepCount() { return activeSteps().length; }

function routeOnFloor(floor = S.floor) {
  return !!(S.route && S.route.ok && S.route.segments.some((s) => s.floor === String(floor)));
}

function sceneState() {
  const av = new Set(['2', '3', '4']);
  if (S.route && S.route.ok) S.route.floors.forEach((f) => av.add(String(f)));
  if (String(S.floor) === '5') av.add('5');
  return {
    scene: S.scene, mode: S.mode, mapMode: S.mapMode, floor: String(S.floor),
    floorsAvailable: [...av].sort(),
    origin: S.origin, dest: S.dest, activeStep: S.activeStep,
    route: S.route ? (S.route.ok ? S.route : { ok: false, reason: S.route.reason, message: S.route.message }) : null,
  };
}

function journeyView() {
  const steps = (S.jroute && S.jroute.steps) || [];
  const valid = (st) => st && st.level != null;
  const i = S.activeStep;
  let level = null;
  if (i >= 0 && valid(steps[i])) level = steps[i].level;
  if (level == null && i >= 0) { for (let k = i - 1; k >= 0; k--) if (valid(steps[k])) { level = steps[k].level; break; } }
  if (level == null) { for (let k = Math.max(0, i + 1); k < steps.length; k++) if (valid(steps[k])) { level = steps[k].level; break; } }
  if (level == null) { const f = steps.find(valid); level = f ? f.level : 0; }
  return { level, activeStep: i };
}
async function ensureJourneyMap() {
  if (journeyMap) return journeyMap;
  if (journeyMapLoading) return journeyMapLoading;
  journeyMapLoading = (async () => {
    try {
      const mod = await import('./journey-map.js');
      journeyMap = mod.mountJourneyMap(ui.journeyRoot, {
        atlas: { index: atlas.index }, composites, siteData, osmData, campusScene, reducedMotion,
        labelFor: (id) => { const n = net.index && net.index.byId.get(id); return n ? refLabel(n) : ''; },
        onPanZoom: () => {},
      });
      if (journeyMap && typeof journeyMap.setInsets === 'function') {
        try { journeyMap.setInsets(sceneInsets()); } catch (e) { /* ignore */ }
      }
      return journeyMap;
    } catch (e) {
      console.warn('journey-map:', e);
      journeyMapLoading = null;
      return null;
    }
  })();
  return journeyMapLoading;
}
function setJourneyVisible(on) {
  if (ui.journeyRoot) ui.journeyRoot.hidden = !on;
  if (ui.sceneRoot) ui.sceneRoot.style.visibility = on ? 'hidden' : '';
}
function syncScene(focus, { instant = false } = {}) {
  if (S.mode !== 'route') return;
  if (journeyStageActive()) {
    setJourneyVisible(true);
    ensureJourneyMap().then((jm) => {
      if (!jm || S.mode !== 'route') return;
      const act = journeyActive();
      const fb = act ? null : journeyPlanFallback();
      if (!act && !fb) return;
      const level = act ? journeyView().level : fb.level;
      if (typeof jm.setInsets === 'function') { try { jm.setInsets(sceneInsets()); } catch (e) { /* ignore */ } }
      try {
        jm.show({ level, steps: act ? S.jroute.steps : [], activeStep: act ? S.activeStep : -1, mode: S.mapMode });
      } catch (e) { console.warn('journey map show:', e); }
    });
    return;
  }
  setJourneyVisible(false);
  if (!scene) return;
  try {
    if (sceneModeApplied !== S.mapMode) { scene.setMode(S.mapMode); sceneModeApplied = S.mapMode; }
    scene.setState(sceneState());
    if (focus) {
      const ins = { instant: !!(focus.instant || instant), insets: sceneInsets() };
      if (S.route && S.route.ok && S.activeStep >= 0 && S.route.steps[S.activeStep]) {
        scene.focus({ mode: 'step', step: S.activeStep, ...ins });
      } else if (S.route && S.route.ok && routeOnFloor()) {
        scene.focus({ mode: 'route', ...ins });
      } else {
        scene.focus({ mode: 'floor', ...ins });
      }
    }
  } catch (err) { console.error('scene sync failed', err); }
}

/* ------------------------------------------------------------------ */
/* Загрузка сцены A/B                                                  */
/* ------------------------------------------------------------------ */

async function loadScene(id) {
  const root = $('#scene-root');
  if (scene) { try { scene.destroy(); } catch { /* noop */ } scene = null; }
  root.innerHTML = '';
  $$('link[data-scene-css]').forEach((l) => l.remove());
  const link = document.createElement('link');
  link.rel = 'stylesheet'; link.href = `scenes/${id}/scene.css`; link.dataset.sceneCss = id;
  document.head.appendChild(link);
  const api = {
    getState: () => sceneState(),
    getPlan: () => plan,
    onRoomClick: (roomId) => handleRoomClick(roomId),
    reducedMotion: () => !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches),
  };
  let mod = null;
  if (!window.__NAV_FORCE_FALLBACK__) {
    try { mod = await import(`../scenes/${id}/scene.js`); }
    catch (err) { console.warn(`Сцена ${id} недоступна, используется резервная:`, err && err.message); }
  }
  if (mod && typeof mod.mount === 'function') {
    try { scene = mod.mount(root, api); sceneFallback = false; }
    catch (err) { console.error('Не удалось смонтировать сцену, используется резервная', err); scene = null; }
  }
  if (!scene) {
    const fb = await import('./scene-fallback.js');
    scene = fb.mount(root, api);
    sceneFallback = true;
  }
  sceneModuleId = id;
  sceneModeApplied = null;
  try { scene.setMode(S.mapMode); sceneModeApplied = S.mapMode; } catch { /* noop */ }
  $('#loading').classList.add('is-hidden');
  document.documentElement.dataset.scene = id;
  document.documentElement.dataset.sceneFallback = sceneFallback ? '1' : '0';
}

async function switchScene(id) {
  if (id === S.scene && scene && sceneModuleId === id) return;
  S.scene = id;
  await loadScene(id);
  renderAll();
  syncScene({ route: true, instant: true });
}

function handleRoomClick(roomId) {
  if (S.mode !== 'route' || journeyActive()) return;
  const entry = core.entryById(plan, roomId);
  if (!entry) return;
  if (S.dest && S.dest.id === entry.id) { showToast(`«${entry.short}» уже выбран как «Куда»`); return; }
  S.dest = entry;
  S.toText = entry.number || entry.short;
  S.toNotice = entry.routable ? null : { kind: 'unroutable', entry };
  closeListbox();
  recompute({ keepStep: false });
  renderAll();
  syncScene(S.route && S.route.ok ? { route: true } : { route: true });
  updateUrl();
  showToast(`«Куда»: ${entry.short}`);
  if (entry.routable) {
    // на мобильном сворачиваем лист, чтобы был виден маршрут
    if (isMobile()) { S.sheet = 'collapsed'; renderSheet(); }
  }
}

/* ------------------------------------------------------------------ */
/* Поиск / список подсказок                                            */
/* ------------------------------------------------------------------ */

function listboxInput(side) {
  return side === 'from' ? ui.inputFrom : side === 'to' ? ui.inputTo : ui.inputVia;
}
function openListbox(side) {
  const input = listboxInput(side);
  if (!input) return;
  const q = input.value;
  const items = unifiedItems(q, 10);
  S.lb = { side, items, active: items.length ? 0 : -1, query: q };
  renderListbox();
}

function popularEntries() {
  const ids = ['r:420', 'r:427ю', 'r:iu3', 'pl:entrance_bauman', 'r:435', 'r:384', 'r:219', 'pl:red_square'];
  return ids.map((id) => ({ type: 'entry', entry: core.entryById(plan, id) })).filter((x) => x.entry);
}

function closeListbox() {
  if (!S.lb) return;
  S.lb = null;
  renderListbox();
}

function entrySubtitle(e) {
  if (e.isPlace && e.kind === 'entrance') return `Старт маршрута ИУ3 · 2-я Бауманская · 2 этаж`;
  const parts = [];
  if (e.dept) parts.push(e.dept);
  parts.push(`${e.floor} этаж`);
  if (WING[e.wing]) parts.push(WING[e.wing]);
  if (e.kind === 'hall') parts.push('ориентир');
  return parts.join(' · ');
}

function renderListbox() {
  const box = ui.listbox;
  const lb = S.lb;
  if (!lb) {
    box.hidden = true;
    box.innerHTML = '';
    ui.inputFrom.setAttribute('aria-expanded', 'false');
    ui.inputTo.setAttribute('aria-expanded', 'false');
    return;
  }
  const input = listboxInput(lb.side);
  if (input) input.setAttribute('aria-expanded', 'true');
  if (!lb.items.length) {
    box.innerHTML = `<li class="lb-empty" role="presentation">Ничего не найдено. Введите номер на плане (например, 420, 427ю или 1015л), корпус («ГУК», «УЛК») или название места.</li>`;
  } else {
    box.innerHTML = lb.items.map((it, i) => {
      const act = i === lb.active ? ' is-active' : '';
      if (it.type === 'net') {
        const n = it.node;
        return `<li class="lb-item${act}" role="option" aria-selected="${i === lb.active}" data-idx="${i}" data-kind="net">
          <span class="lb-ico${lb.side === 'to' ? ' is-dest' : ''}">${icon(n.kind === 'building' ? 'building' : n.kind === 'poi' ? 'star' : 'door', '', 16)}</span>
          <span class="lb-body"><span class="lb-main"><b>${esc(refLabel(n))}</b>${netBadges(n)}</span><span class="lb-sub">${esc(netAddress(n))}</span></span>
        </li>`;
      }
      if (it.type === 'entry') {
        const e = it.entry;
        const badges = [];
        if (e.accuracy && /ИУ3/.test(e.accuracy)) badges.push('<span class="lb-badge iu">схема ИУ3</span>');
        if (e.kind === 'place' || e.kind === 'entrance') badges.push('<span class="lb-badge ok">место</span>');
        if (!e.routable) badges.push('<span class="lb-badge warn">без маршрута</span>');
        const soft = e.number ? e.title.replace(/^\s*Аудитория\s+\S+\s*/i, '').trim() : e.title;
        const main = e.number ? `<b>${esc(e.number)}</b>${soft ? `<span class="lb-soft">${esc(soft)}</span>` : ''}` : `<b>${esc(e.short)}</b>${e.title !== e.short ? `<span class="lb-soft">${esc(e.title)}</span>` : ''}`;
        return `<li class="lb-item${act}" role="option" aria-selected="${i === lb.active}" data-idx="${i}" data-kind="entry">
          <span class="lb-ico${lb.side === 'to' ? ' is-dest' : ''}">${icon(lb.side === 'to' ? 'pin' : 'dot', '', 16)}</span>
          <span class="lb-body"><span class="lb-main">${main}${badges.join('')}</span><span class="lb-sub">${esc(entrySubtitle(e))}</span></span>
        </li>`;
      }
      const info = it.info;
      return `<li class="lb-item is-decoded${act}" role="option" aria-selected="${i === lb.active}" data-idx="${i}" data-kind="decoded">
        <span class="lb-ico">${icon('info', '', 16)}</span>
        <span class="lb-body"><span class="lb-main"><b>${esc(info.label || `По номеру ${info.code} нет плана этажа`)}</b><span class="lb-badge">нет плана этажа</span></span>
        <span class="lb-sub">${esc(info.detail || '')}${info.note ? ' · ' + esc(info.note) : ''}</span></span>
      </li>`;
    }).join('');
  }
  box.hidden = false;
  const actEl = box.querySelector('.is-active');
  if (actEl && actEl.scrollIntoView) actEl.scrollIntoView({ block: 'nearest' });
}

function chooseItem(idx) {
  if (!S.lb || idx < 0 || idx >= S.lb.items.length) return;
  const side = S.lb.side;
  const item = S.lb.items[idx];
  const input = listboxInput(side);
  if (side === 'via') {
    if (item.type === 'net') {
      const n = item.node;
      if (S.via.length >= 3) showToast('Можно добавить не больше трёх остановок «Через»');
      else if (S.via.some((v) => v.id === n.id)) showToast('Эта остановка уже добавлена');
      else S.via.push(n);
    } else if (item.type === 'entry') {
      const n = legacyNetNode(item.entry);
      if (n) { if (S.via.length < 3 && !S.via.some((v) => v.id === n.id)) S.via.push(n); }
      else showToast('Эта точка пока не размечена в сети — как остановка «Через» недоступна');
    }
    S.lb = null;
    if (ui.inputVia) ui.inputVia.value = '';
    if (ui.viaField) ui.viaField.hidden = true;
    if (input) input.blur();
    recompute({ keepStep: false });
    renderAll();
    syncScene({ route: true });
    updateUrl();
    return;
  }
  if (item.type === 'net') {
    const n = item.node;
    if (side === 'from') { S.origin = n; S.fromText = refLabel(n); S.fromNotice = null; }
    else { S.dest = n; S.toText = refLabel(n); S.toNotice = null; }
  } else if (item.type === 'entry') {
    const e = item.entry;
    const notice = e.routable ? null : { kind: 'unroutable', entry: e };
    if (side === 'from') { S.origin = e; S.fromText = e.number || e.short; S.fromNotice = notice; }
    else { S.dest = e; S.toText = e.number || e.short; S.toNotice = notice; }
  } else {
    const info = item.info;
    if (side === 'from') { S.origin = null; S.fromText = info.code; S.fromNotice = { kind: 'decoded', info }; }
    else { S.dest = null; S.toText = info.code; S.toNotice = { kind: 'decoded', info }; }
  }
  S.lb = null;
  if (input) input.blur();
  recompute({ keepStep: false });
  renderAll();
  syncScene({ route: true });
  updateUrl();
}

/* ------------------------------------------------------------------ */
/* Отрисовка                                                           */
/* ------------------------------------------------------------------ */

function renderAll() {
  renderChrome();
  if (S.mode === 'route') {
    renderPanel();
    renderControls();
    renderSheet();
  } else {
    renderCampusPanel();
    updateCampusControls();
  }
}

function renderChrome() {
  ui.app.dataset.mode = S.mode;
  ui.app.dataset.scene = S.scene;
  ui.tabRoute.setAttribute('aria-selected', String(S.mode === 'route'));
  ui.tabCampus.setAttribute('aria-selected', String(S.mode === 'campus'));
  ui.panel.hidden = S.mode !== 'route';
  ui.atlasControls.hidden = S.mode !== 'route';
  ui.campusPanel.hidden = S.mode !== 'campus';
  const ja = S.mode === 'route' && journeyStageActive();
  if (ui.journeyRoot) ui.journeyRoot.hidden = !ja;
  if (ui.sceneRoot) ui.sceneRoot.style.visibility = ja ? 'hidden' : '';
  applyCampusLayers();
}

function renderSheet() {
  ui.app.dataset.sheet = isMobile() ? S.sheet : 'expanded';
  const st = $('#sheet-toggle');
  st.setAttribute('aria-expanded', String(S.sheet === 'expanded'));
  const o = S.origin, d = S.dest;
  const routeTxt = (o || d) ? `${o ? refLabel(o) : '…'} → ${d ? refLabel(d) : '…'}`
    : (S.fromNotice || S.toNotice ? 'Нет плана этажа' : 'Выберите маршрут');
  $('#sheet-route').textContent = routeTxt;
  if (hasActiveRoute()) {
    const n = routeStepCount();
    let f = '';
    if (journeyActive()) {
      const lv = [...new Set(S.jroute.steps.map((st) => st.level).filter((l) => l != null))];
      f = lv.length === 1 ? levelTitle(lv[0]) : (lv.length > 1 ? `${lv.length} лист.` : '');
    } else {
      f = S.route.floors.length === 1 ? `${S.route.floors[0]} этаж` : S.route.floors.join('→') + ' эт.';
    }
    $('#sheet-sub').textContent = `${f ? f + ' · ' : ''}${n} ${plural(n, ['шаг', 'шага', 'шагов'])}`;
  } else if (S.fromNotice || S.toNotice) {
    $('#sheet-sub').textContent = 'без маршрута';
  } else {
    $('#sheet-sub').textContent = 'выберите точки';
  }
}

function plural(n, forms) {
  const a = Math.abs(n) % 100, b = a % 10;
  if (a > 10 && a < 20) return forms[2];
  if (b === 1) return forms[0];
  if (b >= 2 && b <= 4) return forms[1];
  return forms[2];
}

function setInput(el, val) {
  if (document.activeElement === el) return;
  if (el.value !== val) el.value = val;
}

function renderVia() {
  if (!ui.viaRow) return;
  ui.viaRow.hidden = false;
  if (ui.viaChips) {
    ui.viaChips.innerHTML = S.via.map((n, i) => `<span class="via-chip"><span class="via-chip-t">${esc(refLabel(n))}</span><button type="button" class="via-del" data-via-del="${i}" aria-label="Убрать остановку ${esc(refLabel(n))}">×</button></span>`).join('');
  }
  if (ui.btnViaAdd) ui.btnViaAdd.hidden = S.via.length >= 3 || !!(ui.viaField && !ui.viaField.hidden);
}

function renderRouteOpts() {
  const box = ui.routeOpts;
  if (!box) return;
  const steps = activeSteps();
  const levels = new Set(steps.map((st) => st.level).filter((l) => l != null));
  const hasVertical = steps.some((st) => st.kind === 'stairs' || st.kind === 'lift');
  if (!journeyActive() || (levels.size < 2 && !hasVertical)) { box.innerHTML = ''; box.hidden = true; return; }
  box.hidden = false;
  box.innerHTML = `<label class="opt-lift"><input type="checkbox" id="prefer-lift" ${S.preferLift ? 'checked' : ''}><span>Предпочесть лифт</span></label><span class="opt-note">Только там, где в данных есть подтверждённый лифт; его работа не гарантируется.</span>`;
}

function renderPanel() {
  setInput(ui.inputFrom, S.fromText);
  setInput(ui.inputTo, S.toText);
  renderVia();
  renderRouteOpts();
  $$('.field-clear').forEach((b) => {
    const side = b.dataset.side;
    const has = side === 'from' ? !!(S.fromText || S.origin || S.fromNotice) : !!(S.toText || S.dest || S.toNotice);
    b.hidden = !has;
  });
  renderNotice();
  renderSummary();
  renderSteps();
  renderActions();
  renderSaveButton();
  renderSourceLine();
  renderListbox();
}

function noticeHtml(side, notice) {
  if (!notice) return '';
  if (notice.kind === 'decoded') {
    const i = notice.info;
    return `<div class="notice" role="status">
      <span class="n-ic">${icon('info', '', 18)}</span>
      <span><b>${esc(i.label || `По номеру ${i.code} нет плана этажа`)}</b>
      <span class="n-detail">${esc(i.detail || '')}</span>
      ${i.note ? `<div class="n-note">${esc(i.note)}</div>` : ''}
      ${i.extra ? `<div class="n-extra">${esc(i.extra)}</div>` : ''}
      <div class="n-extra">Маршрут по этому номеру не строится: в навигаторе нет плана этого этажа или корпуса.</div></span>
    </div>`;
  }
  if (notice.kind === 'unroutable') {
    const e = notice.entry;
    return `<div class="notice info" role="status">
      <span class="n-ic">${icon('info', '', 18)}</span>
      <span><b>${esc(e.title)} · ${e.floor} этаж${WING[e.wing] ? ' · ' + WING[e.wing] : ''}</b>
      ${e.note ? `<div class="n-note">${esc(e.note)}</div>` : ''}
      <div class="n-extra">Маршрут к этой точке не строится: открытая схема не подтверждает вход.</div></span>
    </div>`;
  }
  return '';
}

function renderNotice() {
  if (journeyActive()) { ui.noticeSlot.innerHTML = ''; return; }
  if (S.jroute && (S.jroute.status === 'none' || S.jroute.status === 'same') && !(S.route && !S.route.ok)) {
    const jr = S.jroute;
    ui.noticeSlot.innerHTML = `<div class="notice info" role="status"><span class="n-ic">${icon('info', '', 18)}</span><span><b>${jr.status === 'same' ? 'Начало и конец совпадают' : 'Маршрут не построен'}</b><div class="n-note">${esc(jr.message || '')}</div></span></div>`;
    return;
  }
  let html = noticeHtml('to', S.toNotice) + noticeHtml('from', S.fromNotice);
  if (!html && S.route && !S.route.ok && S.route.reason && S.route.reason !== 'incomplete') {
    if (S.route.reason === 'no-path' || S.route.reason === 'unroutable') {
      html = `<div class="notice info" role="status"><span class="n-ic">${icon('info', '', 18)}</span><span><b>Маршрут не построен</b><div class="n-note">${esc(S.route.message)}</div></span></div>`;
    } else if (S.route.reason === 'same') {
      html = `<div class="notice info" role="status"><span class="n-ic">${icon('info', '', 18)}</span><span><b>Начало и конец совпадают</b><div class="n-note">Поменяйте точки местами или выберите другую точку.</div></span></div>`;
    }
  }
  ui.noticeSlot.innerHTML = html;
}

function renderSummary() {
  const fl = plan.floors[String(S.floor)];
  if (S.jroute && !(S.route && S.route.ok) && (journeyActive() || S.jroute.status === 'none' || S.jroute.status === 'same')) {
    const jr = S.jroute;
    const via = S.via.length ? ` · через ${S.via.map(refLabel).join(', ')}` : '';
    if (journeyActive()) {
      const n = jr.steps.length;
      const chip = `${n} ${plural(n, ['шаг', 'шага', 'шагов'])}`;
      let html = `<div class="summary"><div class="summary-main">${esc(`${refLabel(S.origin)} → ${refLabel(S.dest)}${via}`)}</div><span class="summary-chip">${esc(chip)}</span></div>`;
      html += `<div class="overlap-note${jr.status === 'partial' ? ' is-warn' : ''}">${icon(jr.status === 'partial' ? 'info' : 'route', '', 15)}<span>${esc(jr.message || '')}</span></div>`;
      html += planBadgesHtml();
      html += planButtonsHtml();
      ui.summarySlot.innerHTML = html;
      return;
    }
    ui.summarySlot.innerHTML = `<div class="summary"><div class="summary-main is-muted">${esc(`${S.origin ? refLabel(S.origin) : '…'} → ${S.dest ? refLabel(S.dest) : '…'}${via}`)}</div></div>${planBadgesHtml()}${planButtonsHtml()}`;
    return;
  }
  if (S.route && S.route.ok) {
    const sum = core.routeSummary(S.route, plan);
    const chip = `${S.route.steps.length} ${plural(S.route.steps.length, ['шаг', 'шага', 'шагов'])}`;
    let html = `<div class="summary"><div class="summary-main">${esc(sum.replace(/ · \d+ шаг(а|ов)?$/, ''))}</div><span class="summary-chip">${esc(chip)}</span></div>`;
    if (S.route.overlap) {
      html += `<div class="overlap-note">${icon('route', '', 15)}<span>Совпадает с маршрутом ${esc(S.route.overlap.with)}: ${esc(S.route.overlap.text)}</span></div>`;
    }
    ui.summarySlot.innerHTML = html;
    return;
  }
  if (S.fromNotice || S.toNotice) { ui.summarySlot.innerHTML = ''; return; }
  let text;
  if (!S.origin || !S.dest) {
    if (!S.origin && !S.dest) text = 'Выберите «Откуда» и «Куда»';
    else if (!S.origin) text = 'Выберите, откуда начать';
    else text = 'Выберите, куда идти';
  } else text = (S.route && S.route.message) || 'Маршрут не построен';
  ui.summarySlot.innerHTML = `<div class="summary"><div class="summary-main is-muted">${esc(text)}</div></div>${planBadgesHtml()}${planButtonsHtml()}`;
}

const JSTEP_ICON = { walk: 'walk', street: 'walk', stairs: 'stairs-up', lift: 'navigation', exit: 'external', guide: 'info', gap: 'info', stop: 'pin' };

function renderSteps() {
  if (journeyActive()) {
    const steps = S.jroute.steps;
    ui.stepsSlot.innerHTML = `<ol class="steps" aria-label="Шаги маршрута">${steps.map((st, i) => {
      const cls = i === S.activeStep ? ' is-active' : (S.activeStep >= 0 && i < S.activeStep ? ' is-done' : '');
      const ic = JSTEP_ICON[st.kind] || 'straight';
      const lvl = st.level != null ? `<span class="step-floor">${esc(levelTitle(st.level))}</span>` : '';
      const warn = st.kind === 'gap' ? '<span class="step-acc is-warn">не размечено</span>' : '';
      return `<li><button class="step${cls}${st.kind === 'gap' ? ' is-gap' : ''}" type="button" data-step="${i}" ${i === S.activeStep ? 'aria-current="step"' : ''}>
        <span class="step-ico">${icon(ic, '', 19)}</span>
        <span class="step-body"><span class="step-text">${esc(st.title || '')}</span><span class="step-meta">${lvl}<span>${esc(st.detail || '')}</span>${warn}</span></span>
      </button></li>`;
    }).join('')}</ol>`;
    return;
  }
  if (!S.route || !S.route.ok) { ui.stepsSlot.innerHTML = ''; return; }
  const multi = S.route.multiFloor;
  ui.stepsSlot.innerHTML = `<ol class="steps" aria-label="Шаги маршрута">${S.route.steps.map((st, i) => {
    const cls = i === S.activeStep ? ' is-active' : (S.activeStep >= 0 && i < S.activeStep ? ' is-done' : '');
    const floorChip = multi ? `<span class="step-floor">${esc(st.floor)} этаж</span>` : '';
    const accChip = st.accuracy ? `<span class="step-acc">${esc(st.accuracy)}</span>` : '';
    return `<li><button class="step${cls}" type="button" data-step="${i}" ${i === S.activeStep ? 'aria-current="step"' : ''}>
      <span class="step-ico">${icon(st.icon, '', 19)}</span>
      <span class="step-body"><span class="step-text">${esc(st.text)}</span><span class="step-meta">${floorChip}<span>${esc(st.landmark || '')}</span>${accChip}</span></span>
    </button></li>`;
  }).join('')}</ol>`;
}

function renderActions() {
  const slot = ui.actionsSlot;
  if (!hasActiveRoute()) {
    slot.innerHTML = `<button class="btn-primary" type="button" disabled>${icon('navigation', '', 19)}Начать маршрут</button>`;
    return;
  }
  const n = routeStepCount();
  if (S.activeStep < 0) {
    slot.innerHTML = `<button class="btn-primary" type="button" id="btn-start">${icon('navigation', '', 19)}Начать маршрут</button>`;
    return;
  }
  const last = S.activeStep >= n - 1;
  slot.innerHTML = `<div class="nav-actions">
    <button class="btn btn-ghost" type="button" id="btn-prev" ${S.activeStep === 0 ? 'disabled' : ''}>${icon('arrowLeft', '', 18)}Назад</button>
    <button class="btn ${last ? 'btn-ghost' : 'btn-primary'}" type="button" id="btn-next" ${last ? 'disabled' : ''}>Дальше${icon('arrowRight', '', 18)}</button>
    <button class="btn ${last ? 'btn-primary' : 'btn-ghost'}" type="button" id="btn-finish">${icon('flag', '', 17)}Завершить</button>
  </div>`;
}

function renderSaveButton() {
  const btn = ui.btnSave;
  const ref = favRef();
  const sameFav = (f) => !!ref && f.from === ref.from && f.to === ref.to && JSON.stringify(f.via || []) === JSON.stringify(ref.via || []);
  const saved = !!ref && S.favs.some(sameFav);
  btn.disabled = !hasActiveRoute();
  btn.setAttribute('aria-pressed', String(saved));
  btn.title = saved ? 'Убрать из избранного' : 'Сохранить маршрут в избранное';
  btn.setAttribute('aria-label', btn.title);
  btn.innerHTML = icon(saved ? 'bookmarkFill' : 'bookmark', '', 19);
}

function renderSourceLine() {
  if (journeyActive() || (S.jroute && S.jroute.status !== undefined && !(S.route && S.route.ok))) {
    ui.sourceLine.innerHTML = `<a href="https://bmstu.ru/for-students/navigation" target="_blank" rel="noopener noreferrer">Схема · bmstu.ru</a><span class="sep">·</span><a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">© OpenStreetMap contributors</a>`;
    return;
  }
  const iu = (S.route && S.route.ok && (S.route.floors.includes('5') || S.origin && S.origin.id === 'r:iu3' || S.dest && S.dest.id === 'r:iu3'));
  ui.sourceLine.innerHTML = sourceLineHtml(!!iu);
}

function renderControls() {
  const jm = journeyStageActive();
  const pick = $('#btn-building') && $('#btn-building').closest('.building-pick');
  if (pick) pick.hidden = jm;
  const proj = $('.seg[data-view]') && $('.seg[data-view]').closest('.ctrl-group');
  if (proj) proj.hidden = jm;
  if (ui.floorGroup) ui.floorGroup.hidden = jm;
  if (jm) { ui.floorGroup.innerHTML = ''; return; }
  // этажи
  const av = ['2', '3', '4'];
  if (S.route && S.route.ok && S.route.floors.includes('5')) av.push('5');
  if (String(S.floor) === '5' && !av.includes('5')) av.push('5');
  ui.floorGroup.innerHTML = av.map((f) => {
    const active = String(S.floor) === f;
    const extra = f === '5' ? ' is-extra' : '';
    const title = f === '5' ? '5 этаж · только схема кафедры ИУ3' : plan.floors[f].coverage.title;
    return `<button type="button" class="${active ? 'is-active' : ''}${extra}" data-floor="${f}" aria-pressed="${active}" title="${esc(title)}" aria-label="${esc(title)}">${f}</button>`;
  }).join('');
  // 2D/3D
  $$('.seg[data-view]').forEach((b) => {
    const on = b.dataset.view === S.mapMode;
    b.classList.toggle('is-active', on);
    b.setAttribute('aria-pressed', String(on));
  });
  // выбор корпуса
  const lbl = $('#building-label');
  if (lbl) lbl.textContent = S.mode === 'campus' ? 'Кампус МГТУ' : 'Главный учебный корпус';
}

/* ------------------------------------------------------------------ */
/* Избранное                                                           */
/* ------------------------------------------------------------------ */

function favRef() {
  if (!S.origin || !S.dest) return null;
  return { from: refForUrl(S.origin), to: refForUrl(S.dest), via: S.via.map(refForUrl) };
}

function toggleFav() {
  if (!hasActiveRoute()) return;
  const ref = favRef();
  if (!ref) return;
  const sameFav = (f) => f.from === ref.from && f.to === ref.to && JSON.stringify(f.via || []) === JSON.stringify(ref.via || []);
  const idx = S.favs.findIndex(sameFav);
  if (idx >= 0) {
    S.favs.splice(idx, 1);
    showToast('Маршрут убран из избранного');
  } else {
    const n = routeStepCount();
    const sub = journeyActive()
      ? `${n} ${plural(n, ['шаг', 'шага', 'шагов'])}${S.jroute.status === 'partial' ? ' · не полностью размечен' : ''}${S.via.length ? ' · через ' + S.via.map(refLabel).join(', ') : ''}`
      : core.routeSummary(S.route, plan);
    S.favs.unshift({ from: ref.from, to: ref.to, via: ref.via, label: `${refLabel(S.origin)} → ${refLabel(S.dest)}`, sub, ts: Date.now() });
    showToast('Маршрут сохранён в избранном');
  }
  saveFavs();
  renderSaveButton();
  renderFavPopover();
}

function renderFavPopover() {
  const pop = $('#popover-fav');
  const list = S.favs.length
    ? `<ul class="fav-list">${S.favs.map((f, i) => `<li class="fav-item">
        <button class="fav-open" type="button" data-fav="${i}"><span class="fav-ico">${icon('route', '', 17)}</span><span class="fav-text"><span class="fav-route">${esc(f.label || `${f.from} → ${f.to}`)}</span><span class="fav-sub">${esc(f.sub || 'Маршрут')}</span></span></button>
        <button class="fav-del" type="button" data-favdel="${i}" aria-label="Удалить маршрут из избранного" title="Удалить">${icon('trash', '', 16)}</button>
      </li>`).join('')}</ul>`
    : `<div class="fav-empty">Пока пусто. Откройте маршрут и нажмите закладку рядом с заголовком «Маршрут» — он появится здесь и сохранится в этом браузере.</div>`;
  pop.innerHTML = `<div class="pop-head"><h2 class="pop-title">Избранные маршруты</h2><button class="pop-close" type="button" data-close-pop aria-label="Закрыть">${icon('close', '', 16)}</button></div>${list}`;
}

function openFavorite(i) {
  const f = S.favs[i];
  if (!f) return;
  setSideFromResolved('from', resolveRouteInput(f.from) || { raw: f.from });
  setSideFromResolved('to', resolveRouteInput(f.to) || { raw: f.to });
  S.via = [];
  if (Array.isArray(f.via)) f.via.forEach((str) => {
    const r = resolveRouteInput(str);
    if (r && r.entry && isNet(r.entry) && S.via.length < 3 && !S.via.some((v) => v.id === r.entry.id)) S.via.push(r.entry);
  });
  closePopovers();
  if (S.mode !== 'route') switchMode('route');
  recompute({ keepStep: false });
  renderAll();
  syncScene({ route: true });
  updateUrl();
}

/* ------------------------------------------------------------------ */
/* Кампус: каталог, 3D/2D-карта, этажи /atlas                          */
/* ------------------------------------------------------------------ */

function normLite(s) { return String(s || '').toLowerCase().replace(/ё/g, 'е').replace(/[^a-zа-я0-9]+/g, ' ').trim(); }

function buildCatalog() {
  const items = [];
  const atlasB = atlas.index ? atlas.index.buildings : [];
  const used = new Set();
  const siteBuildings = (siteData && siteData.buildings) || [];
  for (const b of siteBuildings) {
    let ab = null;
    if (b.archive) continue;
    if (atlasB.length && b.atlasId != null) {
      ab = atlasB.find((x) => x.id === b.atlasId && !ARCHIVE_ATLAS_IDS.has(x.id)) || null;
    }
    if (atlasB.length && !ab) {
      ab = atlasB.find((x) => !used.has(x.id) && !ARCHIVE_ATLAS_IDS.has(x.id) && (
        (b.block && x.block && normLite(b.block) === normLite(x.block)) ||
        String(x.id) === String(b.key) ||
        normLite(x.name) === normLite(b.name) || normLite(x.name) === normLite(b.full) || normLite(x.name) === normLite(b.label)
      ));
    }
    if (ab) used.add(ab.id);
    const blockFull = ab ? String(ab.block || '').trim() : '';
    const blockCode = blockFull ? blockFull.split(/[\s,]+/)[0] : (b.code || b.key);
    const letter = (blockCode[0] || '').toUpperCase();
    const isGuk = b.group === 'guk' || b.group === 'e1' || /^A1\b/i.test(blockFull) || GUK_ORDER.includes(b.atlasId);
    const isUlk = !isGuk && (b.atlasId === 20 || /^E1\b/i.test(blockFull));
    const cluster = isGuk ? 'guk' : isUlk ? 'ulk' : (['A', 'B', 'C', 'D', 'E', 'F', 'G'].includes(letter) ? letter : (b.cluster || 'atlas'));
    const siteCode = isGuk ? 'ГУК' : isUlk ? 'УЛК' : blockCode;
    const rank = isGuk ? GUK_ORDER.indexOf(b.atlasId) : (b.atlasId || 999);
    items.push({
      key: String(b.key), code: b.code || siteCode, block: blockFull || b.block || b.key,
      name: Number(b.atlasId) === 17 ? 'Клубный корпус · Дом физики' : b.name,
      full: Number(b.atlasId) === 17 ? 'Клубный корпус · Дом физики' : ((ab && ab.name) || b.full || b.name), cluster, rank,
      group: isGuk ? 'guk' : (isUlk ? 'ulk' : null), site: b, atlas: ab || null, levels: ab ? ab.levels : [], unplaced: false,
      address: (ab && ab.address) || (b.addressConfirmed ? '' : ''), addressConfirmed: !!b.addressConfirmed,
      yandex: b.yandex || null, howTo: b.howTo || '', note: b.note || '', plan: b.plan || null,
    });
  }
  for (const ab of atlasB) {
    if (used.has(ab.id)) continue;
    const archive = ARCHIVE_ATLAS_IDS.has(ab.id);
    const blk = String(ab.block || '').trim();
    const bcode = blk ? blk.split(/[\s,]+/)[0] : `B${String(ab.id).padStart(2, '0')}`;
    const blett = (bcode[0] || '').toUpperCase();
    items.push({
      key: `atlas:${ab.id}`, code: bcode, block: blk || bcode,
      name: Number(ab.id) === 17 ? 'Клубный корпус · Дом физики' : ab.name, full: Number(ab.id) === 17 ? 'Клубный корпус · Дом физики' : ab.name, cluster: archive ? null : (['A', 'B', 'C', 'D', 'E', 'F', 'G'].includes(blett) ? blett : 'atlas'), site: null, atlas: ab, levels: ab.levels, unplaced: !archive, archive,
      address: ab.address || '', addressConfirmed: false, yandex: null, howTo: '', note: '', plan: null,
    });
  }
  atlas.items = items;
  atlas.byKey = new Map(items.map((it) => [it.key, it]));
  atlas.byLevel = new Map();
  items.forEach((it) => it.levels.forEach((l) => atlas.byLevel.set(l.id, { item: it, level: l })));
  atlas.totalLevels = items.reduce((sum, it) => sum + it.levels.length, 0);
  // Собранный ГУК · 3 секции (Высотка и оба крыла) — 5 композитных уровней (id 9101–9105)
  if (composites.list.length) {
    const levels = composites.list.map((c) => ({ id: c.id, label: String(c.floor), composite: true, w: c.w, h: c.h }));
    const item = {
      key: 'guk3', code: 'ГУК', block: 'A1 ГУК', name: 'ГУК · 3 секции', full: 'Высотка и оба крыла · собранные листы',
      cluster: 'guk', rank: -1, group: 'guk', site: null, atlas: { id: null, block: 'A1 ГУК', name: 'ГУК · 3 секции' },
      levels, unplaced: false, archive: false, composite: true,
      address: '', addressConfirmed: false, yandex: null, howTo: '',
      note: 'Собранные листы трёх секций (Высотка и оба крыла). 4 этаж: 437 — слева от центральной части, 431а — справа. Дворец и клубный корпус в сборку не входят.',
      plan: null,
    };
    items.unshift(item);
    atlas.byKey = new Map(items.map((it) => [it.key, it]));
    levels.forEach((l) => atlas.byLevel.set(l.id, { item, level: l }));
  }
}

function webglAvailable() {
  try {
    const c = document.createElement('canvas');
    return !!(window.WebGLRenderingContext && (c.getContext('webgl2') || c.getContext('webgl')));
  } catch (e) { return false; }
}

function campusInsets() {
  const root = (ui.campus3dRoot && !ui.campus3dRoot.hidden ? ui.campus3dRoot : (ui.floorRoot && !ui.floorRoot.hidden ? ui.floorRoot : ui.campusRoot));
  const r = root ? root.getBoundingClientRect() : { width: 0, left: 0, right: 0 };
  if (isMobile() || !r.width) return { top: 58, right: 8, bottom: 8, left: 8 };
  const panel = ui.campusPanel.hidden ? null : ui.campusPanel.getBoundingClientRect();
  let left = 16;
  if (panel && panel.width) left = Math.max(16, Math.round(panel.right - r.left + 14));
  return { top: 16, right: 148, bottom: 16, left };
}

function floorInsets() {
  const r = ui.floorRoot.getBoundingClientRect();
  if (isMobile() || !r.width) return { top: 58, right: 8, bottom: 8, left: 8 };
  const panel = ui.campusPanel.hidden ? null : ui.campusPanel.getBoundingClientRect();
  let left = 16;
  if (panel && panel.width) left = Math.max(16, Math.round(panel.right - r.left + 14));
  return { top: 14, right: 148, bottom: 14, left };
}

function applyCampusLayers() {
  const inCampus = S.mode === 'campus';
  const c = S.campus;
  const floorMode = inCampus && c.view === 'floor';
  const show3d = inCampus && !floorMode && c.cview === '3d' && !!c3d && !c3dFailed;
  ui.campus3dRoot.hidden = !show3d;
  ui.campusRoot.hidden = !(inCampus && !floorMode && !show3d);
  ui.floorRoot.hidden = !floorMode;
  ui.campusControls.hidden = !inCampus;
  ui.cRotateGroup.hidden = !inCampus || !(c.cview === '3d' || (floorMode && c.cview === '3d'));
  $$('.seg[data-cview]').forEach((b) => {
    const on = b.dataset.cview === c.cview;
    b.classList.toggle('is-active', on);
    b.setAttribute('aria-pressed', String(on));
  });
}

function updateCampusControls() {
  const c = S.campus;
  $$('.seg[data-cview]').forEach((b) => {
    const on = b.dataset.cview === c.cview;
    b.classList.toggle('is-active', on);
    b.setAttribute('aria-pressed', String(on));
  });
  ui.cRotateGroup.hidden = !(c.cview === '3d');
}

async function ensureCampus3D() {
  if (c3d) return c3d;
  if (c3dFailed) return null;
  if (!webglAvailable() || !siteData) { c3dFailed = true; return null; }
  try {
    if (!campus3dModule) campus3dModule = await import('./campus3d.js');
    if (!campus3dModule.isCampusWebGLAvailable()) { c3dFailed = true; return null; }
    ui.campus3dRoot.hidden = false;
    c3d = campus3dModule.createCampus3D(ui.campus3dRoot, {
      campus: campusData, site: siteData, osm: osmData, scene: campusScene, materialsBase: 'materials/', reducedMotion,
      onSelect: (key) => selectCampusBuilding(key, { fromMap: true }),
      onViewChange: (v) => { S.campus.cam = { az: v.az, el: v.el, zoom: v.zoom, d: v.d }; scheduleUrl(); },
    });
    if (!c3d) { c3dFailed = true; return null; }
    c3d.setInsets(campusInsets());
    const c = S.campus;
    if (c.buildingKey && atlas.byKey.get(c.buildingKey)?.site) c3d.setSelected(c.buildingKey);
    const cam = c.cam;
    if (cam.az != null || cam.el != null || cam.zoom != null || cam.d != null) {
      c3d.setView({ az: cam.az != null ? cam.az : undefined, el: cam.el != null ? cam.el : undefined, zoom: cam.zoom != null ? cam.zoom : undefined, d: cam.d != null ? cam.d : undefined });
    }
  } catch (err) {
    console.error('campus3d:', err);
    c3dFailed = true; c3d = null;
  }
  return c3d;
}

async function enterCampus({ initial = false, fromPop = false } = {}) {
  const seq = ++campusSwitchSeq;
  const actSeq = campusActionSeq;
  renderChrome();
  const c = S.campus;
  if (c.cview === '3d' && !c3dFailed) {
    const inst = await ensureCampus3D();
    if (seq !== campusSwitchSeq || actSeq !== campusActionSeq) return;
    if (!inst) {
      c.cview = '2d';
      showToast('WebGL недоступен — включён 2D-режим');
    }
  }
  if (!campus) {
    campus = mountCampus(ui.campusRoot, { campus: campusData, site: siteData, osm: osmData, scene: campusScene }, {
      onSelect: (key) => selectCampusBuilding(key, { fromMap: true }),
    });
  }
  applyCampusLayers();
  const use3d = c.cview === '3d' && !!c3d;
  if (c.view === 'floor' && c.levelId != null) {
    const found = atlas.byLevel.get(c.levelId);
    if (found) c.buildingKey = found.item.key;
    await openLevelById(c.levelId, { instant: initial });
    return;
  }
  if (use3d) {
    c3d.setInsets(campusInsets());
    c3d.resize();
    const hasSite = c.buildingKey && atlas.byKey.get(c.buildingKey) && atlas.byKey.get(c.buildingKey).site;
    c3d.setSelected(hasSite ? c.buildingKey : null);
    const cam = c.cam;
    if (cam.az != null || cam.el != null || cam.zoom != null || cam.d != null) {
      c3d.setView({ az: cam.az != null ? cam.az : undefined, el: cam.el != null ? cam.el : undefined, zoom: cam.zoom != null ? cam.zoom : undefined, d: cam.d != null ? cam.d : undefined });
    } else if (!c3d._navEntered) {
      c3d._navEntered = true;
      if (typeof c3d.heroView === 'function') c3d.heroView({ instant: true }); else c3d.overview({ instant: true });
    }
  } else {
    campus.setInsets(campusInsets());
    campus.resize();
    const item = c.buildingKey ? atlas.byKey.get(c.buildingKey) : null;
    const selKey = item && !item.archive && !item.unplaced ? item.key : null;
    campus.overview(selKey);
  }
  renderCampusPanel();
  updateCampusControls();
}

async function switchMode(mode) {
  if (mode === S.mode) return;
  closePopovers();
  closeListbox();
  closeCampusListbox();
  S.mode = mode;
  S.sheet = 'collapsed';
  if (mode === 'campus') {
    await enterCampus({ initial: false });
  } else {
    if (!scene || sceneModuleId !== S.scene) await loadScene(S.scene);
    renderChrome();
    renderPanel();
    renderControls();
    renderSheet();
    if (scene) { try { scene.resize(); } catch (e) { /* noop */ } }
    syncScene({ route: true });
  }
  updateUrl();
}

function selectCampusBuilding(key, { fromMap = false, focus = true } = {}) {
  campusActionSeq++;
  if (String(key).startsWith('group:')) {
    const g = String(key).slice(6).toLowerCase();
    const cand = atlas.items.find((x) => (x.group && String(x.group).toLowerCase() === g) || (x.site && x.site.group && String(x.site.group).toLowerCase() === g));
    if (!cand) return;
    key = cand.key;
  }
  const it = atlas.byKey.get(key);
  if (!it) return;
  if (S.campus.view === 'floor') closeFloor({ silent: true });
  S.campus.buildingKey = key;
  S.campus.levelId = null;
  S.campus.view = 'map';
  campusNotice = null;
  applyCampusLayers();
  if (c3d && !ui.campus3dRoot.hidden) {
    if (it.site) {
      c3d.setSelected(key);
      if (focus) c3d.focusBuilding(key, {});
    } else {
      c3d.setSelected(null);
      if (it.archive) showToast('Архив: здание снесено — на действующую карту не выносится');
      else showToast('Корпус есть в атласе этажей; посадка на 3D-карту ещё не передана');
    }
  } else if (campus && !ui.campusRoot.hidden) {
    if (it.site) {
      campus.overview(null);
      campus.selectBuilding(key, { focus, animate: true });
    }
  }
  renderCampusPanel();
  updateCampusControls();
  updateUrl();
}

function campusNoticeHtml() {
  if (!campusNotice) return '';
  const n = campusNotice;
  if (n.kind === 'decoded') {
    const i = n.info;
    let extra = 'Плана этого этажа в подключённом атласе нет — маршрут и двери не выдумываются.';
    if (n.hint && n.hint.item && !n.hint.level) {
      extra = `Корпус найден в каталоге (${esc(n.hint.item.name)}), но этаж «${esc(i.floor)} этаж» в его уровнях не указан.`;
    }
    return `<div class="notice" role="status">
      <span class="n-ic">${icon('info', '', 18)}</span>
      <span><b>${esc(i.label || `По номеру ${i.code} нет плана этажа`)}</b>
      <span class="n-detail">${esc(i.detail || '')}</span>
      ${i.note ? `<div class="n-note">${esc(i.note)}</div>` : ''}
      ${i.extra ? `<div class="n-extra">${esc(i.extra)}</div>` : ''}
      <div class="n-extra">${extra}</div></span>
    </div>`;
  }
  return '';
}

function levelChips(it, activeId) {
  if (!it.levels.length) return '';
  const counts = {};
  it.levels.forEach((l) => { counts[l.label] = (counts[l.label] || 0) + 1; });
  return `<div class="level-chips">${it.levels.map((l) => {
    const dup = counts[l.label] > 1;
    const active = activeId === l.id;
    return `<button class="level-chip${active ? ' is-active' : ''}" type="button" data-level="${l.id}" aria-pressed="${active}" title="Уровень ${l.id}${it.atlas ? ' · корпус ' + esc(it.atlas.block) : ''}">${esc(l.label)}${dup ? ` <span class="lvl-id">${l.id}</span>` : ''}</button>`;
  }).join('')}</div>`;
}

function campusCardHtml(it, { floorMode = false } = {}) {
  const addr = (it.address || it.addressConfirmed)
    ? `<div class="cc-row">${icon('pin', '', 17)}<span><b>Адрес:</b> ${esc(it.address || 'уточняется на официальной карте')}</span></div>`
    : `<div class="cc-row">${icon('info', '', 17)}<span>Адрес корпуса не подтверждён в открытых источниках — уточняйте на официальной карте кампуса.</span></div>`;
  const yandex = it.yandex ? `<a class="cc-btn link" href="${esc(it.yandex)}" target="_blank" rel="noopener noreferrer">${icon('external', '', 15)}Яндекс Карты</a>` : '';
  const routeBtn = '';
  const official = `<a class="cc-btn soft" href="https://bmstu.ru/bachelor/bauman-map" target="_blank" rel="noopener noreferrer">${icon('external', '', 15)}Официальная карта</a>`;
  const archiveNote = it.archive
    ? `<div class="notice archive-note" role="note"><span class="n-ic">${icon('info', '', 18)}</span><span><b>Архив · ${esc(it.code)}</b><div class="n-note">Здание снесено. На действующую карту кампуса не выносится; доступны только архивные планы этажей из комплекта.</div></span></div>`
    : '';
  let levelsBlock = '';
  if (it.atlas && it.levels.length) {
    levelsBlock = `<div class="cc-label">${floorMode ? 'Уровень · переключение' : (it.archive ? 'Архивные планы' : 'Уровни')} <span class="cc-count">${it.levels.length}</span></div>${levelChips(it, floorMode ? S.campus.levelId : null)}`;
  } else if (it.atlas) {
    levelsBlock = `<div class="cc-note">У этого корпуса пока нет уровней.</div>`;
  } else if (it.unplaced) {
    levelsBlock = `<div class="cc-note">Корпус есть в атласе этажей; посадка на 3D-карту ещё не передана (ждём схему привязок).</div>`;
  } else {
    levelsBlock = `<div class="cc-note">Поэтажный план этого корпуса ещё не подключён к атласу.</div>`;
  }
  const how = it.howTo ? `<div class="cc-label">Как дойти</div><div class="cc-row">${icon('walk', '', 17)}<span>${esc(it.howTo)}</span></div>` : '';
  return `<div class="campus-card${it.archive ? ' is-archive' : ''}">
    <div class="cc-head"><span class="cc-code${it.archive ? ' is-archive' : ''}">${esc(it.code)}</span><div><div class="cc-title">${esc(it.name)}${it.archive ? ' <span class="lb-badge warn">Архив</span>' : ''}</div>${it.full && it.full !== it.name ? `<div class="cc-full">${esc(it.full)}</div>` : ''}</div></div>
    ${archiveNote}
    ${it.key === 'atlas:17' ? `<div class="cc-note">Между Северным крылом и Слободским дворцом. Ориентир на втором этаже — круглый холл рядом с 249.3–249.6.</div>` : ''}
    ${it.archive ? '' : addr}
    ${it.archive ? '' : how}
    ${!floorMode ? levelsBlock : ''}
    ${it.note && it.plan === 'guk' ? `<div class="cc-note">${esc(it.note)}</div>` : ''}
    ${!floorMode ? `<div class="cc-actions">${routeBtn}${it.archive ? '' : `<button class="cc-btn soft" type="button" data-bld-route="from" data-bid-route="${esc(it.key)}">Отсюда</button><button class="cc-btn soft" type="button" data-bld-route="to" data-bid-route="${esc(it.key)}">Сюда</button>`}${it.archive ? '' : yandex}${it.plan === 'guk' ? official : ''}</div>` : ''}
  </div>`;
}

function renderCampusPanel() {
  const c = S.campus;
  const items = atlas.items;
  $('#campus-title').textContent = c.view === 'floor' ? 'Этаж' : 'Кампус';
  const realCount = items.filter((x) => !x.composite && !x.archive).length + items.filter((x) => x.archive).length;
  $('#campus-sub').textContent = atlas.index
    ? `${realCount} ${plural(realCount, ['корпус', 'корпуса', 'корпусов'])} · ${atlas.totalLevels} ${plural(atlas.totalLevels, ['план', 'плана', 'планов'])}`
    : `${items.length} ${plural(items.length, ['корпус', 'корпуса', 'корпусов'])} · схема кампуса`;
  if (ui.campusQ && document.activeElement !== ui.campusQ) ui.campusQ.value = c.q || '';
  if (ui.campusQCear) ui.campusQCear.hidden = !(c.q || '').trim();
  const body = $('#campus-panel-body');
  if (c.view === 'floor') {
    const f = floorState;
    const it = f.item || (c.buildingKey ? atlas.byKey.get(c.buildingKey) : null);
    let html = '';
    const singleSheetView = !(f.level && f.level.composite);
    const fullBtn = singleSheetView ? (f.fullOk === false
      ? `<button class="cc-btn soft" type="button" disabled title="Файл ${esc(fullScanUrl(c.levelId))} ещё не восстановлен в комплекте">Весь чертёж ↗</button>`
      : `<a class="cc-btn soft" href="${esc(fullScanUrl(c.levelId))}" target="_blank" rel="noopener noreferrer" title="Открыть оригинал листа целиком в новой вкладке браузера (масштаб — средствами браузера)">Весь чертёж ↗</a>`) : '';
    html += `<div class="floor-bar"><button class="cc-btn soft" type="button" data-close-floor>${icon('arrowLeft', '', 16)}К кампусу</button>
      <button class="cc-btn soft" type="button" data-bld-route="from" data-bid-route="${esc(it ? it.key : '')}">${icon('route', '', 16)}Отсюда</button>${fullBtn}</div>`;
    const comp = composites.byId.get(c.levelId);
    const sheetOf = composites.compBySheet.get(c.levelId);
    let compHtml = '';
    if (comp) {
      const sheet = composites.sheets.find((x) => x.composite === comp.id);
      if (sheet) {
        const lab = (lid) => (atlas.byLevel.get(lid) && atlas.byLevel.get(lid).level.label) || String(lid);
        compHtml = `<div class="cc-label">Секции · отдельные листы</div><div class="level-chips comp-chips">
          <button class="level-chip is-active" type="button" aria-pressed="true" disabled>Этаж целиком · 3 секции</button>
          <button class="level-chip" type="button" data-level="${sheet.south}">Южное крыло · ${esc(lab(sheet.south))}</button>
          <button class="level-chip" type="button" data-level="${sheet.tower}">Высотка · ${esc(lab(sheet.tower))}</button>
          <button class="level-chip" type="button" data-level="${sheet.north}">Северное крыло · ${esc(lab(sheet.north))}</button>
        </div>
        <div class="cc-note">Собрано по проверенной привязке 15 листов (3 секции × 5 этажей). Дворец и клубный корпус в сборку не входят.</div>`;
      }
    } else if (sheetOf && composites.byId.has(sheetOf.compositeId)) {
      compHtml = `<div class="cc-label">Сборка</div><div class="level-chips comp-chips"><button class="level-chip" type="button" data-level="${sheetOf.compositeId}">Собрать весь этаж · 3 секции</button></div>`;
    }
    const note4 = (comp && comp.floor === 4)
      ? `<div class="notice info comp-note" role="note"><span class="n-ic">${icon('info', '', 18)}</span><span><b>4 этаж</b><div class="n-note">437 — слева от центральной части, 431а — справа. 420 и 420ю не взаимозаменяемы. <button class="link-btn" type="button" data-open-route-420>Открыть маршрут 420 → 427ю</button></div></span></div>`
      : '';
    let planLegend = '';
    if (!f.loading && !f.error) {
      if (f.manual) {
        const rooms = ((floorViewer && floorViewer.getRooms && floorViewer.getRooms()) || []).slice().sort((a, b) => a.name.localeCompare(b.name, 'ru', { numeric: true }));
        const roomOpts = rooms.map((r) => `<option value="${esc(r.id)}">${esc(r.name)}</option>`).join('');
        planLegend = `<div class="cc-label">Ручной макет</div>
          <div class="cc-note">Коридор — голубой, помещения — светлые, окна — голубые с подоконником, двери — охра. Клик по номеру: «Отсюда» / «Сюда».</div>
          ${rooms.length ? `<div class="room-pick-row"><select class="room-pick" id="floor-room-pick" aria-label="Номер на плане">${roomOpts}</select><button class="cc-btn soft" type="button" data-show-room-pick>Показать</button></div>` : ''}${f.netRooms ? `<div class="cc-note">На плане есть номера (${f.netRooms}) — клик по номеру: «Отсюда» / «Сюда».</div>` : ''}`;
      } else {
        planLegend = `<div class="cc-label">План с чертежа</div>`;
      }
    }
    if (it) {
      html += `<div class="campus-card floor-card">
        <div class="cc-head"><span class="cc-code${it.archive ? ' is-archive' : ''}">${esc(it.code)}</span><div><div class="cc-title">${esc(it.composite ? `${it.name.replace(/ · 3 секции$/, '')} · ${f.level ? f.level.label + ' этаж' : ''}` : (f.level ? `${f.level.label} · ${it.name}` : it.name))}${it.archive ? ' <span class="lb-badge warn">Архив</span>' : ''}</div>${it.full && it.full !== it.name ? `<div class="cc-full">${esc(it.full)}</div>` : ''}</div></div>
        <div class="cc-label">Уровень · переключение</div>${levelChips(it, c.levelId)}
        ${compHtml}
        ${note4}
        ${planLegend}
        ${f.loading ? `<div class="floor-status" role="status">${icon('clock', '', 16)}Загрузка этажа…</div>` : ''}
        ${f.error ? `<div class="notice"><span class="n-ic">${icon('info', '', 18)}</span><span><b>Не удалось открыть этаж</b><div class="n-note">${esc(f.error.message || 'Ошибка загрузки')}</div><div class="n-extra">Файлы плана для этого уровня недоступны.</div></span></div>` : ''}
        ${floorViewer && floorViewer.isFallback && floorViewer.isFallback() ? '<div class="cc-note">Упрощённый 2D-режим.</div>' : ''}
      </div>`;
    } else {
      html += `<div class="notice info"><b>Этаж не выбран</b><div class="n-note">Вернитесь к каталогу и выберите корпус и этаж.</div></div>`;
    }
    body.innerHTML = html;
    try {
      const pickSel = document.getElementById('floor-room-pick');
      if (pickSel && floorViewer && typeof floorViewer.getSelectedRoom === 'function') {
        const cur = floorViewer.getSelectedRoom();
        if (cur) syncRoomPick(cur);
      }
    } catch (e) { /* ignore */ }
    return;
  }
  // режим карты
  let html = '';
  html += campusNoticeHtml();
  if (atlas.error && !atlas.index) {
    html += `<div class="notice info" role="status"><span class="n-ic">${icon('info', '', 18)}</span><span><b>Комплект этажей ещё не подключён</b><div class="n-note">${esc(atlas.error.message || 'Каталог этажей недоступен.')} Пока работают объёмная карта кампуса, каталог корпусов и маршруты по ГУК.</div></span></div>`;
  }
  const it = c.buildingKey ? atlas.byKey.get(c.buildingKey) : null;
  if (it) html += campusCardHtml(it, { floorMode: false });
  // каталог
  const groups = new Map();
  const clusterOrder = ['guk', 'ulk', 'A', 'B', 'C', 'D', 'E', 'F', 'G'];
  for (const x of items) {
    const g = x.archive ? 'archive' : x.unplaced ? 'atlas' : `cluster:${String(x.cluster || '—').toLowerCase()}`;
    if (!groups.has(g)) groups.set(g, []);
    groups.get(g).push(x);
  }
  const gRank = (k) => {
    if (k === 'atlas') return 0.85;
    if (k === 'archive') return 2;
    const c = k.replace('cluster:', '');
    const idx = clusterOrder.indexOf(c);
    return idx >= 0 ? 0.1 + idx / 100 : 0.8;
  };
  groups.forEach((arr) => arr.sort((a, b) => (a.rank ?? 999) - (b.rank ?? 999) || String(a.name).localeCompare(String(b.name), 'ru')));
  const order = [...groups.keys()].sort((a, b) => gRank(a) - gRank(b) || a.localeCompare(b, 'ru'));
  html += `<div class="campus-list-cap">Каталог корпусов</div>`;
  const groupLabel = (g) => {
    if (g === 'atlas') return 'Корпуса из атласа этажей';
    if (g === 'archive') return 'Архив · снесённые здания';
    const c = g.replace('cluster:', '');
    if (c === 'guk') return 'ГУК · Главный учебный корпус';
    if (c === 'ulk') return 'УЛК · Учебно-лабораторный корпус';
    return `Корпуса · ${c.toUpperCase()}`;
  };
  for (const g of order) {
    const arr = groups.get(g);
    html += `<div class="campus-group-cap">${esc(groupLabel(g))} <span>${arr.length}</span></div><ul class="campus-list">${arr.map((x) => catalogItemHtml(x)).join('')}</ul>`;
  }
  if (campusData.offmap && campusData.offmap.length) {
    html += `<div class="campus-list-cap">Отраслевые факультеты · за пределами кампуса</div><div class="offmap">${campusData.offmap.map((o) => `<span class="offmap-chip"><b>${esc(o.code)}</b>${esc(o.place)}</span>`).join('')}</div>`;
  }
  body.innerHTML = html;
}

function catalogItemHtml(it) {
  const active = it.key === S.campus.buildingKey;
  const lv = it.levels.length;
  const sub = [];
  if (it.key === 'atlas:17') sub.push('стр. 2 · Дом физики · часть ГУК');
  if (lv) sub.push(`${lv} ${plural(lv, ['уровень', 'уровня', 'уровней'])}`);
  if (it.atlas && it.atlas.block && it.atlas.block !== it.code) sub.push(it.atlas.block);
  if (!lv && it.unplaced) sub.push('в атласе этажей');
  if (it.archive) sub.push('архив · снесено');
  if (!lv && !it.unplaced && !it.archive && it.full && it.full !== it.name) sub.push(it.full);
  return `<li><button class="campus-item${active ? ' is-active' : ''}${it.archive ? ' is-archive' : ''}" type="button" data-bid="${esc(it.key)}" aria-pressed="${active}">
    <span class="ci-code${it.archive ? ' is-archive' : ''}">${esc(it.code)}</span>
    <span class="ci-body"><span class="ci-name">${esc(it.name)}${it.archive ? ' <span class="lb-badge warn">Архив</span>' : ''}</span>${sub.length ? `<span class="ci-sub">${esc(sub.join(' · '))}</span>` : ''}</span>
  </button></li>`;
}

/* ---------- поиск по кампусу ---------- */

const DECODED_RULES = [
  { test: (i) => i.suffix === 'Л', re: /\(УЛК\)|\bУЛК\b/i },
  { test: (i) => i.suffix === 'Х', re: /ХимЛаб|Химическ/i },
  { test: (i) => i.suffix === 'Э', re: /Энергомаш/i },
  { test: (i) => i.suffix === 'М', re: /Спецмашиностроение|Специальное машиностроение/i },
  { test: (i) => i.suffix === 'МТ', re: /Инженерный бизнес|\bИБМ\b/i },
  { test: (i) => i.suffix === 'Т', re: /Технологическ/i },
  { test: (i) => i.suffix === 'К', re: /Инжиниринг/i },
];

function findAtlasForDecoded(info) {
  if (!atlas.index || !info) return null;
  // ГУК — комплекс из нескольких корпусов с разными id: не угадываем часть по номеру аудитории
  if (info.wingKind === 'guk-south' || info.wingKind === 'guk-central' || info.suffix === 'Ю') return null;
  const rule = DECODED_RULES.find((r) => r.test(info));
  if (!rule) return null;
  const item = atlas.items.find((it) => it.atlas && rule.re.test(it.atlas.name || '')) || atlas.items.find((it) => it.atlas && rule.re.test(it.name || ''));
  if (!item) return null;
  const level = item.levels.find((l) => new RegExp(`(^|\\D)${info.floor}(\\D|$)`).test(l.label)) || null;
  return { item, level };
}

function campusSearch(raw) {
  const q = core.cleanQuery(raw);
  if (!q) return { net: [], items: [], decoded: null, hint: null };
  const qn = core.normText(q);
  const qc = core.normCompact(q);
  const out = [];
  const rl = core.roomLike(q);
  const netItems = () => (net.index ? journey.searchJourney(net.index, q, 8).map((n) => ({ type: 'net', node: n })) : []);
  const netFloorLabel = (n) => {
    const found = atlas.byLevel.get(Number(n.sheet));
    return found ? String(found.level.label) : (n.floor != null ? String(n.floor) : '');
  };
  const legacyWingBuilding = (wing) => (wing === 'north' ? 21 : wing === 'south' ? 22 : wing === 'central' ? 19 : null);
  const legacyDupOfNet = (entry, nodes) => {
    if (!entry || entry.kind !== 'room') return false;
    const lab = normLite(entry.number || '');
    const bid = legacyWingBuilding(entry.wing);
    const fl = String(entry.floor != null ? entry.floor : '');
    return nodes.some((n) => n.kind === 'room' && normLite(n.label || '') === lab
      && (bid == null || Number(n.building) === bid) && (!fl || netFloorLabel(n) === fl));
  };
  if (rl) {
    // 1) новая база (размеченная сеть) + старая схема ГУК; старые дубли того же номера/этажа/корпуса скрываем
    const nItems = netItems();
    const nNodes = nItems.map((x) => x.node);
    const res = core.searchEntries(q, plan, directory, { limit: 6 });
    const legacyItems = res.entries.map((e) => e.entry).filter((e) => !legacyDupOfNet(e, nNodes));
    if (nItems.length || legacyItems.length) {
      return { net: nItems, items: legacyItems.map((entry) => ({ type: 'guk', entry })), decoded: null, hint: null };
    }
    const info = core.decodeRoomNumber(q, directory);
    if (info && info.kind === 'decoded') return { net: [], items: [], decoded: info, hint: findAtlasForDecoded(info) };
    return { net: [], items: [], decoded: null, hint: null };
  }
  const qEsc = qn.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const scored = [];
  for (const it of atlas.items) {
    const parts = [it.name, it.full, it.code, it.block, it.address, it.unplaced ? '' : (it.site && it.site.label) || ''];
    const hay = normLite(parts.join(' '));
    const compact = hay.replace(/\s+/g, '');
    let sc = 0;
    if (core.normCompact(it.code) === qc || core.normCompact(it.block) === qc) sc = 100;
    else if (core.normText(it.name).startsWith(qn) || compact.startsWith(qc)) sc = 82;
    else if (new RegExp(`(^|\\s)${qEsc}`).test(hay)) sc = 66;
    else if (hay.includes(qn) || compact.includes(qc)) sc = 48;
    if (!sc) continue;
    if (it.levels.length) sc += 4;
    scored.push({ it, sc });
  }
  scored.sort((a, b) => b.sc - a.sc);
  scored.slice(0, 10).forEach(({ it }) => out.push({ type: 'building', item: it }));
  // известные места/аудитории ГУК (Актовый зал, Профком, Красная площадь, 420…)
  if (out.length < 6) {
    const res = core.searchEntries(q, plan, directory, { limit: 5 });
    for (const e of res.entries) if (!out.some((o) => o.type === 'guk' && o.entry.id === e.entry.id)) out.push({ type: 'guk', entry: e.entry });
  }
  return { net: netItems(), items: out, decoded: null, hint: null };
}

function closeCampusListbox() {
  if (!S.campus.lb) return;
  S.campus.lb = null;
  renderCampusListbox();
}

function renderCampusListbox() {
  const box = ui.campusListbox;
  const lb = S.campus.lb;
  if (!lb) {
    box.hidden = true; box.innerHTML = '';
    ui.campusQ.setAttribute('aria-expanded', 'false');
    return;
  }
  const res = lb.res;
  const netItems = res.net || [];
  const items = res.items || [];
  let html = '';
  let idx = 0;
  netItems.forEach((it) => {
    const n = it.node;
    const act = idx === lb.active ? ' is-active' : '';
    html += `<li class="lb-item${act}" role="option" aria-selected="${idx === lb.active}" data-cidx="${idx}" data-kind="net">
      <span class="lb-ico">${icon(n.kind === 'building' ? 'building' : n.kind === 'poi' ? 'star' : 'door', '', 16)}</span>
      <span class="lb-body"><span class="lb-main"><b>${esc(refLabel(n))}</b>${netBadges(n)}</span>
      <span class="lb-sub">${esc(netAddress(n))}</span></span></li>`;
    idx++;
  });
  const base = idx;
  items.forEach((it, i) => {
    const gi = base + i;
    const act = gi === lb.active ? ' is-active' : '';
    if (it.type === 'building') {
      const x = it.item;
      const lv = x.levels.length;
      const badges = [];
      if (lv) badges.push(`<span class="lb-badge ok">${lv} ${plural(lv, ['уровень', 'уровня', 'уровней'])}</span>`);
      if (x.archive) badges.push('<span class="lb-badge warn">Архив</span>');
      else if (x.unplaced) badges.push('<span class="lb-badge iu">атлас этажей</span>');
      html += `<li class="lb-item${act}" role="option" aria-selected="${gi === lb.active}" data-cidx="${gi}" data-kind="building">
        <span class="lb-ico">${icon('building', '', 16)}</span>
        <span class="lb-body"><span class="lb-main"><b>${esc(x.code)}</b><span class="lb-soft">${esc(x.name)}</span>${badges.join('')}</span>
        <span class="lb-sub">${esc([x.atlas ? x.atlas.block : '', x.address].filter(Boolean).join(' · ') || 'Кампус МГТУ')}</span></span></li>`;
    } else if (it.type === 'guk') {
      const e = it.entry;
      html += `<li class="lb-item${act}" role="option" aria-selected="${gi === lb.active}" data-cidx="${gi}" data-kind="guk">
        <span class="lb-ico">${icon('route', '', 16)}</span>
        <span class="lb-body"><span class="lb-main"><b>${esc(e.short)}</b><span class="lb-soft">${esc(e.title)}</span><span class="lb-badge iu">маршрут ГУК</span></span>
        <span class="lb-sub">${esc(entrySubtitle(e))}</span></span></li>`;
    }
  });
  idx = base + items.length;
  if (res.decoded) {
    const i = res.decoded;
    const act = lb.active === idx ? ' is-active' : '';
    html += `<li class="lb-item is-decoded${act}" role="option" aria-selected="${lb.active === idx}" data-cidx="${idx}" data-kind="decoded">
      <span class="lb-ico">${icon('info', '', 16)}</span>
      <span class="lb-body"><span class="lb-main"><b>${esc(i.label || `По номеру ${i.code} нет плана этажа`)}</b><span class="lb-badge">нет плана этажа</span></span>
      <span class="lb-sub">${esc(i.detail || '')}${res.hint && res.hint.item ? ' · корпус в каталоге: ' + esc(res.hint.item.name) : ''}</span></span></li>`;
  }
  if (!html) html = `<li class="lb-empty" role="presentation">Ничего не найдено. Введите название или код корпуса, адрес или номер на плане (например, 427ю, 433 или 1015л).</li>`;
  box.innerHTML = html;
  box.hidden = false;
  ui.campusQ.setAttribute('aria-expanded', 'true');
  const actEl = box.querySelector('.is-active');
  if (actEl && actEl.scrollIntoView) actEl.scrollIntoView({ block: 'nearest' });
}

function campusTotalResults(res) { return (res.net ? res.net.length : 0) + res.items.length + (res.decoded ? 1 : 0); }

function openCampusSearch() {
  const q = ui.campusQ.value;
  S.campus.q = q;
  const res = campusSearch(q);
  S.campus.lb = { res, active: campusTotalResults(res) ? 0 : -1 };
  renderCampusListbox();
}

/** Сетевой узел-здание → карточка/выбор соответствующего корпуса в каталоге кампуса. */
function catalogItemForNetBuilding(n) {
  if (!n || n.kind !== 'building') return null;
  const bid = Number(n.building);
  const cands = atlas.items.filter((it) => !it.archive && !it.composite);
  const byAtlas = cands.find((it) => it.atlas && Number(it.atlas.id) === bid);
  if (byAtlas) return byAtlas;
  const bySite = cands.find((it) => it.site && Number(it.site.atlasId) === bid);
  if (bySite) return bySite;
  const qn = normLite(n.label || '');
  if (!qn) return null;
  return cands.find((it) => normLite(it.name) === qn || normLite(it.full) === qn || normLite(it.atlas && it.atlas.name) === qn) || null;
}
function chooseCampusItem(idx) {
  const lb = S.campus.lb;
  if (!lb) return;
  const res = lb.res;
  const netItems = res.net || [];
  if (idx < 0) return;
  campusActionSeq++;
  if (idx < netItems.length) {
    const n = netItems[idx].node;
    closeCampusListbox();
    ui.campusQ.blur();
    // В режиме «Кампус» сетевой номер/ориентир сразу открывает свой лист (фокус/подсветка номера, «Отсюда/Сюда»),
    // сетевое здание — карточку и выбор корпуса на карте; маршрут без просьбы не строится.
    if (n.kind === 'room' || n.kind === 'poi') { showNodeOnPlan(n.id); return; }
    if (n.kind === 'building') {
      const it = catalogItemForNetBuilding(n);
      if (it) selectCampusBuilding(it.key, { focus: true });
      else showToast('Корпус пока не выбран на карте кампуса');
      return;
    }
    // прочие точки (входы/переходы): если есть лист — показать на плане, иначе оставить прежний путь выбора
    if (n.sheet != null && Number(n.sheet) !== 0 && atlas.byLevel.has(Number(n.sheet))) { showNodeOnPlan(n.id); return; }
    S.dest = n;
    S.toText = refLabel(n);
    S.toNotice = null;
    recompute({ keepStep: false });
    switchMode('route');
    return;
  }
  idx -= netItems.length;
  const items = res.items;
  if (idx < items.length) {
    const it = items[idx];
    closeCampusListbox();
    ui.campusQ.blur();
    if (it.type === 'building') {
      selectCampusBuilding(it.item.key, { focus: true });
    } else if (it.type === 'guk') {
      const e = it.entry;
      S.dest = e;
      S.toText = e.number || e.short;
      S.toNotice = e.routable ? null : { kind: 'unroutable', entry: e };
      recompute({ keepStep: false });
      switchMode('route');
    }
    return;
  }
  if (res.decoded) {
    const info = res.decoded;
    const hint = res.hint;
    closeCampusListbox();
    ui.campusQ.blur();
    campusNotice = { kind: 'decoded', info, hint };
    if (hint && hint.item && hint.level) {
      S.campus.buildingKey = hint.item.key;
      campusNotice = { kind: 'decoded', info, hint };
      openLevelById(hint.level.id, {});
      return;
    }
    if (hint && hint.item) {
      selectCampusBuilding(hint.item.key, { focus: true });
      campusNotice = { kind: 'decoded', info, hint };
      renderCampusPanel();
      return;
    }
    renderCampusPanel();
  }
}

/** Ленивая загрузка ручного разбора листа (null — если листа нет в /interiors/index.json или ошибка). */
function getInterior(sheetId, signal) {
  const id = Number(sheetId);
  if (!Number.isFinite(id) || !interiors.set.has(id)) return Promise.resolve(null);
  if (interiors.cache.has(id)) return Promise.resolve(interiors.cache.get(id));
  if (interiors.loading.has(id)) return interiors.loading.get(id);
  const pr = loadInterior(id, { signal })
    .then((inter) => { interiors.cache.set(id, inter); interiors.loading.delete(id); return inter; })
    .catch((err) => {
      interiors.loading.delete(id);
      if (err && err.name === 'AbortError') throw err;
      console.warn('interior', id, err && err.message);
      return null;
    });
  interiors.loading.set(id, pr);
  return pr;
}

const fullScanCache = new Map(); // levelId -> Promise<boolean> (есть ли /atlas/full/ID.webp)
function fullScanUrl(levelId) { return `atlas/full/${encodeURIComponent(levelId)}.webp`; }
function checkFullScan(levelId) {
  if (fullScanCache.has(levelId)) return fullScanCache.get(levelId);
  const pr = fetch(fullScanUrl(levelId), { method: 'HEAD', cache: 'no-store' }).then((r) => !!(r && r.ok)).catch(() => false);
  fullScanCache.set(levelId, pr);
  return pr;
}

/** Номера из размеченной сети для листа (координаты листа в px) — для подписей на этаже в 3D и 2D. */
function netRoomsForSheet(sheetId) {
  if (!net.index) return [];
  const id = Number(sheetId);
  const out = [];
  for (const n of net.index.byId.values()) {
    if (Number(n.sheet) !== id || !['room', 'poi'].includes(n.kind) || !n.label) continue;
    const c = n.center || n.point;
    if (!Array.isArray(c) || !Number.isFinite(Number(c[0])) || !Number.isFinite(Number(c[1]))) continue;
    out.push({ id: n.id, name: String(n.label), center: [Number(c[0]), Number(c[1])] });
  }
  return out;
}
/** «Отсюда» / «Сюда» с номера/корпуса: сначала настоящий граф сети, потом старая схема ГУК; без выдуманных маршрутов. */
function applyRouteSide(side, entry) {
  if (!entry) return;
  const lab = refLabel(entry);
  const notice = isNet(entry) ? null : (entry.routable ? null : { kind: 'unroutable', entry });
  if (side === 'from') { S.origin = entry; S.fromText = lab; S.fromNotice = notice; }
  else { S.dest = entry; S.toText = lab; S.toNotice = notice; }
  recompute({ keepStep: false });
  if (S.mode !== 'route') switchMode('route');
  else { renderAll(); syncScene({ route: true }); updateUrl(); }
}

function routeForRoom(nodeId, side) {
  // Только точная идентичность узла сети (id содержит лист/корпус): без глобального поиска по имени.
  const node = net.index && nodeId != null ? net.index.byId.get(String(nodeId)) : null;
  if (!node) {
    showToast('Эта точка не найдена в размеченных данных — маршрут не строится');
    return;
  }
  applyRouteSide(side, node);
}

function netBuildingNode(item) {
  if (!net.index || !item) return null;
  const nodes = [...net.index.byId.values()];
  const itemBid = item.atlas && item.atlas.id != null ? Number(item.atlas.id) : (item.site && item.site.atlasId != null ? Number(item.site.atlasId) : null);
  // Клубный корпус · Дом физики (17): только собственный узел, не подменять ГУК/Высоткой.
  if (itemBid === 17 || item.key === 'atlas:17') {
    const own = nodes.filter((n) => Number(n.building) === 17 && (n.kind === 'poi' || n.kind === 'building'));
    own.sort((a, b) => (a.kind === 'poi' ? 0 : 1) - (b.kind === 'poi' ? 0 : 1) || String(a.id).localeCompare(String(b.id)));
    return own[0] || null;
  }
  const isGukGroup = !!(item.site && item.site.group === 'guk');
  const ids = new Set();
  if (item.atlas && item.atlas.id != null) ids.add(Number(item.atlas.id));
  if (item.site && item.site.atlasId != null) ids.add(Number(item.site.atlasId));
  if (isGukGroup) ids.add(19);
  const mapId = (id) => (isGukGroup && [19, 21, 22].includes(Number(id)) ? 19 : Number(id));
  const want = new Set([...ids].map(mapId));
  const bNodes = nodes.filter((n) => n.kind === 'building');
  for (const n of bNodes) if (want.has(mapId(n.building))) return n;
  // Запасной путь — только точное имя/алиас и только у своего корпуса (без found[0] и чужих номеров).
  const q = item.name || item.code || '';
  const qn = normLite(q);
  if (!qn) return null;
  const fitsBuilding = (n) => {
    if (itemBid == null) return true;
    const nb = Number(n.building);
    if (nb === itemBid) return true;
    return isGukGroup && [19, 21, 22].includes(itemBid) && nb === 19;
  };
  const exact = bNodes.find((n) => fitsBuilding(n) && (normLite(n.label || '') === qn || (n.aliases || []).some((a) => normLite(a) === qn)));
  if (exact) return exact;
  for (const n of journey.searchJourney(net.index, q, 8)) {
    if (!['building', 'poi'].includes(n.kind) || !fitsBuilding(n)) continue;
    if ([n.label, ...(n.aliases || [])].map(normLite).includes(qn)) return n;
  }
  return null;
}
function routeForBuilding(key, side) {
  const item = atlas.byKey.get(key);
  if (!item) return;
  if (item.archive) { showToast('Архивный корпус: маршрут не строится'); return; }
  const node = netBuildingNode(item);
  if (node) { applyRouteSide(side, node); return; }
  const e = core.resolveRef(item.name, plan, directory);
  if (e && e.entry && e.entry.routable) { applyRouteSide(side, e.entry); return; }
  showToast(`Корпус «${item.name}»: для маршрута пока нет размеченной точки`);
}

/* ---------- этажи /atlas ---------- */

function showFloorNote(item, level, state, extra) {
  const el = ui.floorNote;
  if (!el) return;
  if (state === 'ok' && !extra) { el.hidden = true; el.textContent = ''; return; }
  el.hidden = false;
  el.className = `floor-note ${state === 'error' ? 'is-error' : state === 'loading' ? 'is-loading' : 'is-info'}`;
  el.innerHTML = state === 'loading' ? `${icon('clock', '', 16)}<span>Загрузка этажа…</span>`
    : state === 'error' ? `${icon('info', '', 16)}<span>Не удалось открыть этаж: ${esc(extra || 'ошибка загрузки')}</span>`
    : `${icon('info', '', 16)}<span>${esc(extra || '')}</span>`;
}

function hideFloorNote() { if (ui.floorNote) { ui.floorNote.hidden = true; ui.floorNote.textContent = ''; } }

async function openLevelById(levelId, { instant = false } = {}) {
  const found = atlas.byLevel.get(levelId);
  if (!found) {
    floorState = { loading: false, error: { code: 'NO_LEVEL', message: 'Этот этаж не найден в каталоге.' }, level: null, item: null };
    renderCampusPanel();
    return false;
  }
  const c = S.campus;
  c.view = 'floor'; c.levelId = levelId; c.buildingKey = found.item.key;
  const token = ++floorLoadToken;
  if (floorAbort) { try { floorAbort.abort(); } catch (e) { /* noop */ } }
  floorAbort = new AbortController();
  const isCompositeLevel = !!(found.level.composite && composites.byId.has(levelId));
  floorState = { loading: true, error: null, level: found.level, item: found.item, fullOk: isCompositeLevel ? false : null };
  campusNotice = null;
  let loadOk = false;
  applyCampusLayers();
  showFloorNote(found.item, found.level, 'loading');
  renderCampusPanel();
  updateCampusControls();
  updateUrl();
  if (c3d) c3d.setSelected(found.item.site ? found.item.key : null);
  if (!isCompositeLevel) {
    checkFullScan(levelId).then((ok) => {
      if (token !== floorLoadToken) return;
      floorState.fullOk = ok;
      renderCampusPanel();
    });
  }
  try {
    if (!floor3dModule) floor3dModule = await import('./floor3d.js');
    if (token !== floorLoadToken) return false;
    if (!floorViewer) {
      ui.floorRoot.hidden = false;
      floorViewer = floor3dModule.createFloorViewer(ui.floorRoot, {
        reducedMotion,
        forceFallback: !!window.__NAV_FORCE_FALLBACK__,
        onRoomSelect: (ref) => { syncRoomPick(ref); setTimeout(() => syncFloorCam(), 380); },
        onRoomAction: (name, side) => { routeForRoom(name, side); },
        onError: (e) => {
          if (token !== floorLoadToken) return false;
          floorState.error = e || { code: 'LOAD_FAILED', message: 'Ошибка загрузки этажа' };
          floorState.loading = false;
          showFloorNote(found.item, found.level, 'error', floorState.error.message);
          renderCampusPanel();
        },
      });
    }
    let res;
    const manualSheets = [];
    let netRoomCount = 0;
    if (found.level.composite && composites.byId.has(levelId)) {
      const comp = composites.byId.get(levelId);
      // геометрия и ручной разбор (если лист есть в /interiors/) — параллельно, лениво
      const geos = await Promise.all(comp.parts.map(async (p) => {
        const [g, inter] = await Promise.all([
          loadLevelGeometry(p.level, { signal: floorAbort.signal }),
          getInterior(p.level, floorAbort.signal),
        ]);
        return { p, g, inter };
      }));
      if (token !== floorLoadToken) return false;
      const towerPart = comp.parts.find((pp) => pp.role === 'tower') || comp.parts[0];
      const XL = towerPart.offset[0] + (composites.anchors.left ? composites.anchors.left[0] : 102);
      const XR = towerPart.offset[0] + (composites.anchors.right ? composites.anchors.right[0] : 3184);
      const parts = geos.map(({ p, g, inter }) => {
        const meta = atlas.byLevel.get(p.level);
        const pw = g.w || (meta && meta.level && meta.level.w) || 0;
        const ph = g.h || (meta && meta.level && meta.level.h) || 0;
        if (!pw || !ph) throw new AtlasError('BAD_LEVEL', `У листа ${p.level} не указаны размеры (w, h)`);
        let clip;
        if (p.role === 'south') clip = { x1: XL };
        else if (p.role === 'tower') clip = { x0: XL, x1: XR };
        else if (p.role === 'north') clip = { x0: XR };
        if (inter) manualSheets.push(p.level);
        const nr = netRoomsForSheet(p.level);
        netRoomCount += nr.length;
        return { w: pw, h: ph, walls: g.walls, slabs: g.slabs, imageUrl: levelImageUrl(p.level), offset: [p.offset[0], p.offset[1]], scale: p.scale, clip, interior: inter || undefined, netRooms: nr };
      });
      if (typeof floorViewer.setInsets === 'function') floorViewer.setInsets(floorInsets());
      floorViewer.setMode(c.cview === '2d' ? '2d' : '3d');
      res = await floorViewer.loadLevel({ id: found.level.id, label: found.level.label, w: comp.w, h: comp.h, parts });
    } else {
      const [geo, inter] = await Promise.all([
        loadLevelGeometry(levelId, { signal: floorAbort.signal }),
        getInterior(levelId, floorAbort.signal),
      ]);
      if (token !== floorLoadToken) return false;
      const w = geo.w || found.level.w, h = geo.h || found.level.h;
      if (!w || !h) throw new AtlasError('BAD_LEVEL', `У этажа «${found.level.label}» не указаны размеры подслоя (w, h)`);
      if (inter) manualSheets.push(levelId);
      if (typeof floorViewer.setInsets === 'function') floorViewer.setInsets(floorInsets());
      floorViewer.setMode(c.cview === '2d' ? '2d' : '3d');
      const nr = netRoomsForSheet(levelId);
      netRoomCount += nr.length;
      res = await floorViewer.loadLevel({ id: found.level.id, label: found.level.label, w, h, walls: geo.walls, slabs: geo.slabs, imageUrl: levelImageUrl(levelId), interior: inter || undefined, netRooms: nr });
    }
    if (token !== floorLoadToken || (res && res.superseded)) return;
    if (!res || res.ok === false) {
      const err = (res && res.error) || { code: 'LOAD_FAILED', message: 'Не удалось открыть этаж' };
      floorState.loading = false; floorState.error = err;
      showFloorNote(found.item, found.level, 'error', err.message);
      renderCampusPanel();
      return;
    }
    if (typeof floorViewer.setInsets === 'function') floorViewer.setInsets(floorInsets());
    floorViewer.resize();
    const fc = c.fcam;
    if (fc.az != null || fc.tilt != null || fc.zoom != null) {
      floorViewer.setView({ az: fc.az != null ? fc.az : undefined, tilt: fc.tilt != null ? fc.tilt : undefined, zoom: fc.zoom != null ? fc.zoom : undefined });
    }
    floorState.loading = false; floorState.error = null;
    const fstats = (floorViewer.getStats && floorViewer.getStats()) || {};
    floorState.manual = !!fstats.manual;
    floorState.manualSheets = manualSheets;
    floorState.rooms = fstats.rooms || 0;
    floorState.netRooms = netRoomCount;
    const fb = floorViewer.isFallback && floorViewer.isFallback();
    if (fb && c.cview === '3d') { c.cview = '2d'; updateCampusControls(); applyCampusLayers(); }
    showFloorNote(found.item, found.level, 'ok', fb ? 'WebGL недоступен — показан 2D-режим.' : '');
    loadOk = true;
  } catch (err) {
    if (err && err.name === 'AbortError') return false;
    if (token !== floorLoadToken) return false;
    const e = { code: (err && err.code) || 'LOAD_FAILED', message: (err && err.message) || 'Не удалось загрузить этаж' };
    floorState.loading = false; floorState.error = e;
    showFloorNote(found.item, found.level, 'error', e.message);
  }
  renderCampusPanel();
  updateCampusControls();
  return loadOk;
}

function closeFloor({ silent = false } = {}) {
  if (S.campus.view !== 'floor') return;
  floorLoadToken++;
  if (floorAbort) { try { floorAbort.abort(); } catch (e) { /* noop */ } floorAbort = null; }
  if (floorViewer) { try { floorViewer.clear(); } catch (e) { /* noop */ } }
  floorState = { loading: false, error: null, level: null, item: null };
  S.campus.view = 'map'; S.campus.levelId = null;
  hideFloorNote();
  applyCampusLayers();
  if (!silent) {
    const c = S.campus;
    const it = c.buildingKey ? atlas.byKey.get(c.buildingKey) : null;
    if (c3d && !ui.campus3dRoot.hidden && it && it.site) {
      c3d.setSelected(c.buildingKey);
      c3d.focusBuilding(c.buildingKey, {});
    } else if (campus && !ui.campusRoot.hidden && it && it.site) {
      campus.overview(c.buildingKey);
      campus.selectBuilding(c.buildingKey, { focus: true, animate: true });
    }
    renderCampusPanel();
    updateCampusControls();
    updateUrl();
  }
}

function syncFloorCam() {
  if (floorViewer && S.campus.view === 'floor' && typeof floorViewer.getView === 'function') {
    try {
      const v = floorViewer.getView();
      S.campus.fcam = { az: v.az, tilt: v.tilt, zoom: v.zoom };
      scheduleUrl();
    } catch (e) { /* noop */ }
  }
}

async function setCampusView(v) {
  const c = S.campus;
  if (v !== '3d' && v !== '2d') return;
  if (v === '3d' && c3dFailed) { showToast('WebGL недоступен — доступен 2D-режим'); return; }
  if (c.cview === v) return;
  c.cview = v;
  if (c.view === 'floor' && floorViewer) {
    try { floorViewer.setMode(v === '2d' ? '2d' : '3d'); } catch (e) { console.error(e); }
  } else {
    await enterCampus({ initial: false });
  }
  updateCampusControls();
  applyCampusLayers();
  renderCampusPanel();
  updateUrl();
}

function campusRotate(delta) {
  const c = S.campus;
  if (c.view === 'floor' && floorViewer) {
    floorViewer.orbitBy(delta, 0);
    syncFloorCam();
  } else if (c3d && !ui.campus3dRoot.hidden) {
    c3d.orbitBy(delta, 0);
    const v = c3d.getView();
    S.campus.cam = { az: v.az, el: v.el, zoom: v.zoom, d: v.d };
    scheduleUrl();
  }
}

function campusZoom(f) {
  const c = S.campus;
  if (c.view === 'floor' && floorViewer) { floorViewer.zoomBy(f); syncFloorCam(); }
  else if (c3d && !ui.campus3dRoot.hidden) { c3d.zoomBy(f); const v = c3d.getView(); S.campus.cam = { az: v.az, el: v.el, zoom: v.zoom, d: v.d }; scheduleUrl(); }
  else if (campus && !ui.campusRoot.hidden) campus.zoomBy(f);
}

function campusFit() {
  const c = S.campus;
  if (c.view === 'floor' && floorViewer) { floorViewer.fit(); syncFloorCam(); }
  else if (c3d && !ui.campus3dRoot.hidden) {
    c3d.overview({});
    const v = c3d.getView();
    S.campus.cam = { az: v.az, el: v.el, zoom: v.zoom, d: v.d };
    scheduleUrl();
  } else if (campus && !ui.campusRoot.hidden) campus.fit();
}

function campusResize() {
  if (S.mode !== 'campus') return;
  const c = S.campus;
  if (c.view === 'floor' && floorViewer) {
    try {
      if (typeof floorViewer.setInsets === 'function') floorViewer.setInsets(floorInsets());
      floorViewer.resize();
    } catch (e) { /* noop */ }
    return;
  }
  if (c3d && !ui.campus3dRoot.hidden) {
    c3d.setInsets(campusInsets());
    c3d.resize();
    if (!(c.buildingKey && atlas.byKey.get(c.buildingKey)?.site)) c3d.overview({ instant: true });
  } else if (campus) {
    campus.setInsets(campusInsets());
    campus.resize();
  }
}

function setStep(i, { instant = false } = {}) {
  const steps = activeSteps();
  if (!steps.length) return;
  const n = steps.length;
  const next = Math.max(0, Math.min(n - 1, i));
  S.activeStep = next;
  if (S.route && S.route.ok) S.floor = steps[next].floor;
  if (isMobile()) S.sheet = 'collapsed';
  renderAll();
  syncScene({ step: true, instant });
  updateUrl();
  const activeEl = ui.stepsSlot.querySelector('.step.is-active');
  if (activeEl && activeEl.scrollIntoView && !isMobile()) activeEl.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
}

function startNav() {
  const steps = activeSteps();
  if (!steps.length) return;
  S.activeStep = 0;
  if (S.route && S.route.ok) S.floor = steps[0].floor;
  if (isMobile()) S.sheet = 'collapsed';
  renderAll();
  syncScene({ step: true });
  updateUrl();
}
function finishNav() {
  if (!hasActiveRoute()) return;
  S.activeStep = -1;
  renderAll();
  syncScene({ route: true });
  updateUrl();
  showToast('Маршрут завершён');
}

function chooseFloor(f) {
  if (!plan.floors[f]) return;
  S.floor = f;
  if (S.activeStep >= 0) {
    // ручной выбор этажа во время ведения — выходим в обзор
    S.activeStep = -1;
  }
  renderAll();
  syncScene({ route: true });
  updateUrl();
}

function swapSides() {
  [S.origin, S.dest] = [S.dest, S.origin];
  [S.fromText, S.toText] = [S.toText, S.fromText];
  [S.fromNotice, S.toNotice] = [S.toNotice, S.fromNotice];
  closeListbox();
  recompute({ keepStep: false });
  renderAll();
  syncScene({ route: true });
  updateUrl();
}

function clearSide(side) {
  if (side === 'from') { S.origin = null; S.fromText = ''; S.fromNotice = null; }
  else { S.dest = null; S.toText = ''; S.toNotice = null; }
  recompute({ keepStep: false });
  renderAll();
  syncScene({ route: true });
  updateUrl();
  const input = side === 'from' ? ui.inputFrom : ui.inputTo;
  input.focus();
}

function setView(v) {
  if (v !== '2d' && v !== '3d') return;
  if (S.mapMode === v) return;
  S.mapMode = v;
  if (scene) {
    try { scene.setMode(S.mapMode); sceneModeApplied = S.mapMode; } catch { /* noop */ }
    syncScene(null);
  }
  renderControls();
  updateUrl();
}

function sceneInsets() {
  const root = ui.sceneRoot.getBoundingClientRect();
  if (isMobile() || !root.width) return { top: 54, right: 8, bottom: 8, left: 8 };
  const panel = ui.panel.hidden ? null : ui.panel.getBoundingClientRect();
  let left = 18;
  if (panel && panel.width) left = Math.max(18, Math.round(panel.right - root.left + 14));
  let right = 18;
  if (!ui.atlasControls.hidden) {
    const groups = $$('.ctrl-group', ui.atlasControls);
    const maxW = groups.reduce((m, g) => Math.max(m, g.getBoundingClientRect().width), 0);
    if (maxW) right = Math.round(root.right - (root.right - 24 - maxW) + 16);
  }
  return { top: 14, right, bottom: 14, left };
}

function sceneFit() {
  if (journeyStageActive() && journeyMap && typeof journeyMap.fit === 'function') {
    try { journeyMap.fit(); } catch (e) { /* ignore */ }
    return;
  }
  if (!scene) return;
  const insets = sceneInsets();
  if (S.route && S.route.ok && routeOnFloor()) scene.focus({ mode: 'route', insets });
  else scene.focus({ mode: 'floor', insets });
}

/* ------------------------------------------------------------------ */
/* Поповеры, тосты, копирование                                        */
/* ------------------------------------------------------------------ */

function togglePopover(id, btn) {
  const pop = $(id);
  const willOpen = pop.hidden;
  closePopovers();
  if (willOpen) {
    if (id === '#popover-fav') renderFavPopover();
    pop.hidden = false;
    if (btn) btn.setAttribute('aria-expanded', 'true');
    lastFocusBeforePopover = document.activeElement;
    const first = pop.querySelector('button, a');
    if (first) first.focus({ preventScroll: true });
  }
}
function closePopovers() {
  ['#popover-fav', '#popover-help', '#building-menu'].forEach((sel) => { const p = $(sel); if (p) p.hidden = true; });
  $('#btn-fav').setAttribute('aria-expanded', 'false');
  $('#btn-help').setAttribute('aria-expanded', 'false');
  $('#btn-building').setAttribute('aria-expanded', 'false');
}

function showToast(text, ms = 2300) {
  const t = $('#toast');
  t.textContent = text;
  t.classList.add('is-visible');
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('is-visible'), ms);
}

async function copyShare() {
  updateUrl();
  const url = location.href;
  let ok = false;
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) { await navigator.clipboard.writeText(url); ok = true; }
  } catch { ok = false; }
  if (!ok) {
    try {
      const ta = document.createElement('textarea');
      ta.value = url; ta.setAttribute('readonly', ''); ta.style.position = 'fixed'; ta.style.opacity = '0';
      document.body.appendChild(ta); ta.select(); ok = document.execCommand('copy'); ta.remove();
    } catch { ok = false; }
  }
  showToast(ok ? 'Ссылка на маршрут скопирована' : 'Скопируйте ссылку из адресной строки');
}

function isMobile() { return window.matchMedia('(max-width: 760px)').matches; }

function renderBuildingMenu() {
  const menu = $('#building-menu');
  let html = `<div class="bm-cap">Схема этажей</div>
    <button class="bm-item is-current" type="button" role="option" aria-selected="true" data-bid="guk"><span class="bm-code">ГУК</span><span><span class="bm-name">Главный учебный корпус</span><span class="bm-sub">2, 3, 4 этажа · маршруты по циркулям</span></span></button>
    <div class="bm-sep"></div><div class="bm-cap">Другие корпуса — откроются в кампусе</div>`;
  html += campusData.buildings.filter((b) => b.id !== 'A1').map((b) => `<button class="bm-item" type="button" role="option" data-bid="${esc(b.id)}"><span class="bm-code">${esc(b.code)}</span><span><span class="bm-name">${esc(b.name)}</span><span class="bm-sub">Кластер ${esc(b.cluster)} · схема в кампусе</span></span></button>`).join('');
  menu.innerHTML = html;
}

/* ------------------------------------------------------------------ */
/* События                                                             */
/* ------------------------------------------------------------------ */

function bindEvents() {
  // вкладки
  $('#tab-route').addEventListener('click', () => switchMode('route'));
  $('#tab-campus').addEventListener('click', () => switchMode('campus'));

  // поповеры
  $('#btn-fav').addEventListener('click', (e) => { e.stopPropagation(); togglePopover('#popover-fav', e.currentTarget); });
  $('#btn-help').addEventListener('click', (e) => { e.stopPropagation(); togglePopover('#popover-help', e.currentTarget); });
  document.addEventListener('click', (e) => {
    if (!e.target.closest('#popover-fav') && !e.target.closest('#popover-help') && !e.target.closest('#building-menu') && !e.target.closest('#btn-building')) closePopovers();
    if (!e.target.closest('#od')) closeListbox();
    if (!e.target.closest('#campus-search')) closeCampusListbox();
    if (!e.target.closest('#popover-fav') && !e.target.closest('#popover-help') && !e.target.closest('#building-menu') && !e.target.closest('#btn-building')) closePopovers();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (S.lb) { closeListbox(); if (document.activeElement && document.activeElement.blur) document.activeElement.blur(); }
      if (S.campus.lb) { closeCampusListbox(); if (document.activeElement && document.activeElement.blur) document.activeElement.blur(); }
      closePopovers();
    }
  });
  $('#popover-fav').addEventListener('click', (e) => {
    const del = e.target.closest('[data-favdel]');
    if (del) { S.favs.splice(Number(del.dataset.favdel), 1); saveFavs(); renderFavPopover(); renderSaveButton(); return; }
    const open = e.target.closest('[data-fav]');
    if (open) { openFavorite(Number(open.dataset.fav)); return; }
    if (e.target.closest('[data-close-pop]')) closePopovers();
  });
  $('#popover-help').addEventListener('click', (e) => { if (e.target.closest('[data-close-pop]')) closePopovers(); });

  // панель: шаги, действия, закладка, поделиться
  ui.stepsSlot.addEventListener('click', (e) => {
    const b = e.target.closest('[data-step]');
    if (b) setStep(Number(b.dataset.step));
  });
  ui.actionsSlot.addEventListener('click', (e) => {
    if (e.target.closest('#btn-start')) startNav();
    else if (e.target.closest('#btn-next')) { if (S.activeStep >= 0) setStep(S.activeStep + 1); }
    else if (e.target.closest('#btn-prev')) { if (S.activeStep > 0) setStep(S.activeStep - 1); }
    else if (e.target.closest('#btn-finish')) finishNav();
  });
  ui.btnSave.addEventListener('click', toggleFav);
  ui.btnShare.addEventListener('click', copyShare);

  // «Через»: добавить/убрать остановку
  if (ui.viaChips) ui.viaChips.addEventListener('click', (e) => {
    const del = e.target.closest('[data-via-del]');
    if (!del) return;
    S.via.splice(Number(del.dataset.viaDel), 1);
    recompute({ keepStep: false });
    renderAll();
    syncScene({ route: true });
    updateUrl();
  });
  if (ui.btnViaAdd) ui.btnViaAdd.addEventListener('click', () => {
    if (S.via.length >= 3) { showToast('Можно добавить не больше трёх остановок «Через»'); return; }
    if (ui.viaField) ui.viaField.hidden = false;
    if (ui.btnViaAdd) ui.btnViaAdd.hidden = true;
    if (ui.inputVia) { ui.inputVia.value = ''; ui.inputVia.focus({ preventScroll: true }); }
    openListbox('via');
  });
  if (ui.viaFieldClear) ui.viaFieldClear.addEventListener('click', () => {
    if (ui.viaField) ui.viaField.hidden = true;
    if (ui.inputVia) ui.inputVia.value = '';
    if (ui.btnViaAdd) ui.btnViaAdd.hidden = S.via.length >= 3;
    closeListbox();
  });

  // поля Откуда/Куда (+ Через)
  [['from', ui.inputFrom], ['to', ui.inputTo], ['via', ui.inputVia]].forEach(([side, input]) => {
    if (!input) return;
    input.addEventListener('focus', () => {
      if (isMobile()) { S.sheet = 'expanded'; renderSheet(); }
      S.lb = { side, items: [], active: -1 };
      openListbox(side);
      ui.inputFrom.closest('.od').classList.add('is-open');
      setTimeout(() => { if (isMobile()) input.scrollIntoView({ block: 'nearest' }); }, 200);
    });
    input.addEventListener('input', () => {
      S.lb = { side, items: [], active: -1 };
      openListbox(side);
    });
    input.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        if (!S.lb) openListbox(side);
        if (!S.lb || !S.lb.items.length) return;
        const d = e.key === 'ArrowDown' ? 1 : -1;
        S.lb.active = (S.lb.active + d + S.lb.items.length) % S.lb.items.length;
        renderListbox();
      } else if (e.key === 'Enter') {
        e.preventDefault();
        if (S.lb && S.lb.active >= 0) chooseItem(S.lb.active);
      } else if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        closeListbox();
        input.blur();
      } else if (e.key === 'Tab') {
        closeListbox();
      }
    });
    input.addEventListener('blur', () => {
      setTimeout(() => {
        if (S.lb && S.lb.side === side && document.activeElement !== input && !$('#listbox').matches(':hover')) {
          closeListbox();
          if (side === 'via' && ui.viaField && !ui.viaField.hidden && !ui.inputVia.value.trim() && !S.via.length) { /* оставляем поле открытым */ }
        }
      }, 140);
    });
  });
  const pb = $('#panel-body');
  if (pb) pb.addEventListener('click', (e) => {
    const b = e.target.closest('[data-show-on-plan]');
    if (b) { e.preventDefault(); showNodeOnPlan(b.dataset.showOnPlan); }
  });
  if (ui.routeOpts) ui.routeOpts.addEventListener('change', (e) => {
    if (e.target && e.target.id === 'prefer-lift') {
      S.preferLift = !!e.target.checked;
      recompute({ keepStep: false });
      renderAll();
      syncScene({ route: true });
      updateUrl();
    }
  });
  ui.listbox.addEventListener('mousedown', (e) => e.preventDefault());
  ui.listbox.addEventListener('click', (e) => {
    const li = e.target.closest('[data-idx]');
    if (li) chooseItem(Number(li.dataset.idx));
  });
  $$('.field-clear').forEach((b) => b.addEventListener('click', () => clearSide(b.dataset.side)));
  $('#btn-swap').addEventListener('click', swapSides);

  // лист на мобильном
  $('#sheet-toggle').addEventListener('click', () => {
    S.sheet = S.sheet === 'expanded' ? 'collapsed' : 'expanded';
    renderSheet();
    if (journeyMap && journeyStageActive()) setTimeout(() => { try { journeyMap.resize(); } catch (e) { /* ignore */ } }, 240);
    if (S.sheet === 'expanded') ui.inputFrom.focus({ preventScroll: true });
  });

  // контролы атласа
  ui.floorGroup.addEventListener('click', (e) => {
    const b = e.target.closest('[data-floor]');
    if (b) chooseFloor(b.dataset.floor);
  });
  $$('.seg[data-view]').forEach((b) => b.addEventListener('click', () => setView(b.dataset.view)));
  $('#btn-zoom-in').addEventListener('click', () => {
    if (journeyStageActive() && journeyMap && typeof journeyMap.zoomBy === 'function') { journeyMap.zoomBy(1.3); return; }
    if (scene) scene.zoomBy(1.3);
  });
  $('#btn-zoom-out').addEventListener('click', () => {
    if (journeyStageActive() && journeyMap && typeof journeyMap.zoomBy === 'function') { journeyMap.zoomBy(0.77); return; }
    if (scene) scene.zoomBy(0.77);
  });
  $('#btn-fit').addEventListener('click', sceneFit);
  $('#btn-building').addEventListener('click', (e) => {
    e.stopPropagation();
    const menu = $('#building-menu');
    const willOpen = menu.hidden;
    closePopovers();
    if (willOpen) { renderBuildingMenu(); menu.hidden = false; $('#btn-building').setAttribute('aria-expanded', 'true'); }
  });
  $('#building-menu').addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-bid]');
    if (!btn) return;
    const id = btn.dataset.bid;
    closePopovers();
    if (id === 'guk') { showToast('Схема ГУК уже открыта'); return; }
    const target = atlas.items.find((it) => it.key === id || it.block === id || (it.atlas && String(it.atlas.id) === String(id)));
    if (!target) { showToast('Корпус не найден в каталоге кампуса'); return; }
    S.campus.buildingKey = target.key;
    S.campus.view = 'map';
    await switchMode('campus');
    selectCampusBuilding(target.key, { focus: true });
  });

  // кампус: поиск, каталог, этажи, контролы
  $('#btn-campus-route').addEventListener('click', () => switchMode('route'));
  $('#c-zoom-in').addEventListener('click', () => campusZoom(1.3));
  $('#c-zoom-out').addEventListener('click', () => campusZoom(0.77));
  $('#c-fit').addEventListener('click', campusFit);
  $('#c-rot-l').addEventListener('click', () => campusRotate(-30));
  $('#c-rot-r').addEventListener('click', () => campusRotate(30));
  $$('.seg[data-cview]').forEach((b) => b.addEventListener('click', () => setCampusView(b.dataset.cview)));

  ui.campusQ.addEventListener('focus', () => { openCampusSearch(); });
  ui.campusQ.addEventListener('input', () => { S.campus.q = ui.campusQ.value; if (ui.campusQCear) ui.campusQCear.hidden = !ui.campusQ.value.trim(); openCampusSearch(); });
  ui.campusQ.addEventListener('keydown', (e) => {
    const lb = S.campus.lb;
    const total = lb ? campusTotalResults(lb.res) : 0;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (!lb) { openCampusSearch(); return; }
      if (!total) return;
      const d = e.key === 'ArrowDown' ? 1 : -1;
      S.campus.lb.active = (lb.active + d + total) % total;
      renderCampusListbox();
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (lb && lb.active >= 0) chooseCampusItem(lb.active);
      else if (lb) { const r = campusSearch(ui.campusQ.value); if (campusTotalResults(r)) { S.campus.lb = { res: r, active: 0 }; chooseCampusItem(0); } }
    } else if (e.key === 'Escape') {
      e.preventDefault(); e.stopPropagation(); closeCampusListbox(); ui.campusQ.blur();
    } else if (e.key === 'Tab') {
      closeCampusListbox();
    }
  });
  ui.campusQ.addEventListener('blur', () => {
    setTimeout(() => {
      if (S.campus.lb && document.activeElement !== ui.campusQ && !ui.campusListbox.matches(':hover')) closeCampusListbox();
    }, 150);
  });
  ui.campusListbox.addEventListener('mousedown', (e) => e.preventDefault());
  ui.campusListbox.addEventListener('click', (e) => {
    const li = e.target.closest('[data-cidx]');
    if (li) chooseCampusItem(Number(li.dataset.cidx));
  });
  $('#campus-q-clear').addEventListener('click', () => {
    ui.campusQ.value = ''; S.campus.q = ''; closeCampusListbox();
    $('#campus-q-clear').hidden = true; ui.campusQ.focus();
  });
  $('#campus-panel-body').addEventListener('click', (e) => {
    if (e.target.closest('[data-close-floor]')) { closeFloor({}); return; }
    if (e.target.closest('[data-open-route-420]')) {
      S.origin = core.entryById(plan, 'r:420'); S.dest = core.entryById(plan, 'r:427ю');
      S.fromText = '420'; S.toText = '427ю'; S.fromNotice = null; S.toNotice = null;
      S.activeStep = -1; recompute({ keepStep: false });
      switchMode('route'); return;
    }
    const br = e.target.closest('[data-bld-route]');
    if (br) { routeForBuilding(br.dataset.bidRoute, br.dataset.bldRoute); return; }
    if (e.target.closest('[data-show-room-pick]')) {
      const sel = document.getElementById('floor-room-pick');
      if (sel && sel.value && floorViewer && typeof floorViewer.showRoom === 'function') {
        const rr = floorViewer.showRoom(sel.value);
        if (rr && rr.ok) setTimeout(() => syncFloorCam(), 380);
        else showToast('Номер не найден на этом листе');
      }
      return;
    }
    if (e.target.closest('[data-open-route]')) { switchMode('route'); return; }
    const lvl = e.target.closest('[data-level]');
    if (lvl) { campusActionSeq++; openLevelById(parseInt(lvl.dataset.level, 10), {}); return; }
    const item = e.target.closest('[data-bid]');
    if (item) { selectCampusBuilding(item.dataset.bid, { focus: true }); return; }
  });
  // камера этажа: обновляем ссылку после жестов
  ['pointerup', 'pointercancel'].forEach((ev) => ui.floorRoot.addEventListener(ev, () => syncFloorCam()));
  ui.floorRoot.addEventListener('wheel', () => { if (urlTimer) clearTimeout(urlTimer); urlTimer = setTimeout(() => { urlTimer = null; syncFloorCam(); }, 260); }, { passive: true });

  // клавиатура: +/− при открытом атласе? (ненавязчиво: только если фокус не в поле ввода)
  document.addEventListener('keydown', (e) => {
    if (e.target.matches && e.target.matches('input, textarea')) return;
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key === 'Tab') {
      // визуальный фокус обеспечивает браузер; при закрытых поповерах ничего не делаем
    }
    if (S.mode === 'route' && scene && (e.key === '+' || e.key === '=')) scene.zoomBy(1.25);
    if (S.mode === 'route' && scene && e.key === '-') scene.zoomBy(0.8);
    if (S.mode === 'route' && e.key === 'Escape') { if (S.activeStep >= 0) finishNav(); }
  });

  // мобильная клавиатура (visualViewport)
  if (window.visualViewport) {
    const vv = window.visualViewport;
    const onVv = () => {
      if (!isMobile()) { ui.app.style.removeProperty('--kb'); return; }
      const kb = Math.max(0, window.innerHeight - vv.height - vv.offsetTop);
      ui.app.style.setProperty('--kb', `${Math.round(kb)}px`);
    };
    vv.addEventListener('resize', onVv);
    vv.addEventListener('scroll', onVv);
    window.addEventListener('resize', onVv);
  }
  window.addEventListener('resize', () => {
    if (!isMobile() && S.sheet === 'collapsed') renderSheet();
    if (isMobile()) { S.sheet = 'collapsed'; renderSheet(); }
    if (journeyMap) { try { if (typeof journeyMap.setInsets === 'function') journeyMap.setInsets(sceneInsets()); journeyMap.resize(); } catch (e) { /* ignore */ } }
    campusResize();
  });
}

/* ------------------------------------------------------------------ */
/* Публичный API для отладки/QA (не используется сценами)              */
/* ------------------------------------------------------------------ */

const app = {
  state: S,
  switchScene, switchMode, chooseFloor, setStep, startNav, finishNav, setView, sceneFit,
  search: (q) => core.searchEntries(q, plan, directory),
  campusSearch: (q) => campusSearch(q),
  selectCampusBuilding, openLevelById, closeFloor, setCampusView, campusRotate, campusZoom, campusFit,
};

boot();
