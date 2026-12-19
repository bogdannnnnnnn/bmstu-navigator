// Навигатор по Бауманке · оболочка приложения: кампус 3D/2D, этажи /atlas, маршрут по ГУК.
import * as core from './core.js';
import { icon, logomark } from './icons.js';
import { initTheme, getTheme } from './theme.js';
import { mountCampus } from './campus.js';
import * as journey from './journey.js';
import * as gateUi from './gate-ui.js';
import {
  CAMPUS_ROUTE_TITLE, CAMPUS_ROUTE_PLACEHOLDER, ULK_ENTRANCE_PASS_NOTE, campusRouteVisible, bothEndpointsChosen, sheetAfterCampusPick,
  isCompleteInternalRoute, hasUlkEntranceGuide, isSelectableEntranceNode, planLabelForNode, liveUlkEntrances, ulkEntranceFull,
} from './campus-route.js';
import {
  loadAtlasIndex, loadLevelGeometry, sheetImageUrl, AtlasError, loadInteriorsIndex, loadInterior,
  isSchemeSheet, sheetPlanUrl, sheetArchivePhotoUrl, shouldProbeFullScan,
} from './atlas-api.js';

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
// Постоянная справка floorOnly над картой/планом: { id, kind:'sheet'|'hint', text, levelId }
let floorOnlyNote = null;
// ручной разбор интерьеров (/interiors/): index — какие листы есть; ID.json грузим лениво при открытии этажа
const interiors = { set: new Set(), cache: new Map(), loading: new Map() };
let toastTimer = null, urlTimer = null, campusNotice = null;
let campusSwitchSeq = 0, campusActionSeq = 0; // campusActionSeq — последнее явное действие пользователя в кампусе побеждает стартовые загрузки
let levelLabels = {};
const composites = { list: [], byId: new Map(), sheets: [], compBySheet: new Map(), anchors: { left: [102, 785], right: [3184, 785] }, raw: null };
// Порядок слоёв сети: базовые пять, затем восемь независимых слоёв контракта p2 (недоступный не ломает остальные).
const NET_FILES = ['guk', 'tower', 'ulk', 'street', 'other', 'access', 'palace', 'links', 'halls', 'extra', 'upper', 'rooms', 'letters'];
const net = { index: null, chunks: [], missing: [], defects: [], error: null };
let journeyMap = null, journeyMapLoading = null;
// Что сейчас показано на SVG-карте маршрута: смена только activeStep на том же уровне
// и составе шагов идёт через setActiveStep (переход 320ms), а повторный syncScene не
// сбрасывает камеру после ручного pan.
const journeyMapShown = { level: undefined, steps: null, mode: null, activeStep: null };
const JOURNEY_EMPTY_STEPS = [];
let campusScene = null;
const atlas = { index: null, error: null, items: [], byKey: new Map(), byLevel: new Map(), totalLevels: 0 };
// ГУК — единый комплекс только из пяти частей: 15 дворец, 17 клубный (Дом физики), 19 высотка, 21 север, 22 юг.
const GUK_ORDER = [15, 19, 21, 22, 17];
const GUK_COMPLEX_IDS = new Set([15, 17, 19, 21, 22]);
// Известные буквы/коды ЛКС (letters.json / room-codes.js) для бейджа корпуса в каталоге.
const LKS_BUILDING_CODES = { 7: 'М', 8: 'МТ', 11: 'C1', 12: 'Э', 20: 'Л', 28: 'БМ', 38: 'Х', 39: 'B9', 45: 'B4', 47: 'B2' };
const BUILDING_DISPLAY = {
  8: { name: 'ИБМ · Учебное здание на 2-й Бауманской, 7', full: 'Учебный корпус ИБМ' },
};
/** Блок корпуса без ошибочной метки «ГУК» у строений, не входящих в комплекс 15/17/19/21/22. */
function cleanBlockLabel(block, isGuk) {
  const s = String(block || '').trim();
  if (!s) return '';
  if (!isGuk && /(^|\s)ГУК(\s|$)/i.test(s)) return s.replace(/(^|\s)ГУК(\s|$)/gi, ' ').replace(/\s+/g, ' ').trim();
  return s;
}

const S = {
  scene: 'b', mode: 'campus', mapMode: '3d', floor: '4',
  origin: null, dest: null,
  fromText: '', toText: '',
  fromNotice: null, toNotice: null,
  route: null, jroute: null, via: [], legacy: { origin: null, dest: null }, preferLift: false, activeStep: -1,
  gateId: null, gateOpen: false, destPicked: false,
  sheet: 'collapsed',
  favs: [],
  lb: null,
  campus: {
    view: 'map', cview: '3d', buildingKey: null, levelId: null,
    cam: { az: null, el: null, zoom: null },
    fcam: { az: null, tilt: null, zoom: null },
    q: '', lb: null, routeLb: null,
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
      // части сборок — основной источник (любое число частей и ролей), sheets — совместимый запасной
      const mapPart = (lid, info) => { if (lid != null) composites.compBySheet.set(Number(lid), info); };
      composites.list.forEach((c) => {
        (Array.isArray(c.parts) ? c.parts : []).forEach((p) => { if (p && p.level != null) mapPart(p.level, { floor: c.floor, compositeId: c.id, role: p.role || null }); });
      });
      composites.sheets.forEach((sh) => {
        [['south', sh.south], ['tower', sh.tower], ['north', sh.north], ['palace', sh.palace], ['club', sh.club], ['physics', sh.physics]].forEach(([role, lid]) => {
          if (lid != null && !composites.compBySheet.has(Number(lid))) mapPart(lid, { floor: sh.floor, compositeId: sh.composite, role });
        });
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
  // Сеть маршрутов: 13 независимых JSON в порядке контракта (5 базовых + 8 слоёв p2); отсутствие любого не ломает UI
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
  scheduleRevealActiveStep({ onlyFar: true });
  window.addEventListener('popstate', onPopState);
  window.__NAV__ = { S, atlas, app, net, journey, gateUi, getScene: () => scene, getPlan: () => plan, getC3D: () => c3d, getFloorViewer: () => floorViewer, getCampus: () => campus, getJourneyMap: () => journeyMap };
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
    campusRoute: $('#campus-route'), campusFrom: $('#campus-from'), campusTo: $('#campus-to'),
    campusRouteListbox: $('#campus-route-listbox'), campusSwap: $('#campus-btn-swap'),
    campusSelected: $('#campus-selected'), campusSelectedName: $('#campus-selected-name'),
    campusBack: $('#btn-campus-back'), campusSelectedRoute: $('#btn-campus-selected-route'),
    campusToast: $('#campus-toast'), routeToast: $('#route-toast'),
    inputFrom: $('#input-from'), inputTo: $('#input-to'), listbox: $('#listbox'),
    journeyRoot: $('#journey-root'), viaRow: $('#via-row'), viaChips: $('#via-chips'), viaField: $('#via-field'),
    btnViaAdd: $('#btn-via-add'), inputVia: $('#input-via'), viaFieldClear: $('#via-field-clear'), routeOpts: $('#route-opts'),
    gateSlot: $('#gate-slot'), noticeSlot: $('#notice-slot'), summarySlot: $('#summary-slot'), stepsSlot: $('#steps-slot'),
    actionsSlot: $('#actions-slot'), sourceLine: $('#source-line'), floorGroup: $('#floor-group'),
    btnSave: $('#btn-save'), btnShare: $('#btn-share'), btnBuilding: $('#btn-building'),
    cRotateGroup: $('#campus-rotate-group'),
  });
  // Слот для подсказки о пропуске УЛК у верха прокручиваемой панели (только невысокий телефон, раскрытый обзор).
  let passSlot = $('#panel-pass-slot');
  if (!passSlot) {
    const panelBody = $('#panel-body'), od = $('#od');
    if (panelBody && od) {
      passSlot = document.createElement('div');
      passSlot.id = 'panel-pass-slot';
      passSlot.className = 'panel-pass-slot';
      passSlot.hidden = true;
      panelBody.insertBefore(passSlot, od);
    }
  }
  ui.passSlot = passSlot || null;
  $('#logo-slot').innerHTML = logomark(32);
  $('#tab-route').insertAdjacentHTML('afterbegin', icon('route', '', 19));
  $('#tab-campus').insertAdjacentHTML('afterbegin', icon('campus', '', 19));
  $('#btn-fav').insertAdjacentHTML('afterbegin', icon('bookmark', '', 19));
  $('#btn-help').innerHTML = icon('help', '', 20);
  initTheme({ getC3D: () => c3d });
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
  const crTitle = $('#campus-route-title');
  if (crTitle) crTitle.textContent = CAMPUS_ROUTE_TITLE;
  [ui.campusFrom, ui.campusTo].forEach((inp) => { if (inp) inp.placeholder = CAMPUS_ROUTE_PLACEHOLDER; });
  if (ui.campusSwap) ui.campusSwap.innerHTML = icon('swap', '', 19);
  const backIco = $('#campus-back-ico');
  if (backIco) backIco.innerHTML = icon('arrowLeft', '', 15);
  $$('.campus-route-clear').forEach((b) => { b.innerHTML = `<span class="crc-ico">${icon('close', '', 13)}</span>`; });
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
    <p><b>Маршрут</b> — поиск по номерам, корпусам, КПП и ориентирам; путь по размеченным проходам на настоящих планах и карте кампуса. На подходе к Главному корпусу карточка после полей показывает КПП («Вход в ГУК» или «Выход из ГУК»): можно выбрать № 1, № 2, Портал или довериться автовыбору. Для входа нужен пропуск; режим прохода не гарантируется. Внутреннему маршруту по ГУК КПП не подставляется. Можно добавить остановку «Через» и включить «Предпочесть лифт» (только там, где лифт есть в данных; его работа не гарантируется). Неразмеченные участки показываются как разрывы — маршрут не считается проверенным целиком. Для номеров «Только на плане» доступно «Показать на плане». Если у номера стоит пометка «Точное место не подтверждено», показаны сам номер с буквой, корпус и этаж (если известен), а лист этажа открывается только там, где он действительно есть; маршрут ведётся максимум до ориентира корпуса, не к двери. Точки «Номер не подтверждён» на плане не ищутся и не маршрутизируются. GPS не используется: шаги переключаются кнопками «Назад / Дальше / Завершить».</p>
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
    gate: gateUi.normalizeGateId(S.gateId) || null,
    floor: S.route && S.route.ok ? S.floor : (S.floor || null),
    step: S.activeStep >= 0 ? S.activeStep : null,
  };
}
function updateUrl() {
  if (urlTimer) { clearTimeout(urlTimer); urlTimer = null; }
  let qs = core.buildSearchString(urlState());
  const addParam = (k, v) => { qs += `${qs.includes('?') ? '&' : '?'}${k}=${encodeURIComponent(v)}`; };
  if (S.mode === 'route' && S.via.length) addParam('via', S.via.map(refForUrl).join(','));
  if (S.mode === 'route' && S.preferLift) addParam('lift', '1');
  if (S.mode === 'route' && gateUi.normalizeGateId(S.gateId)) addParam('gate', gateUi.normalizeGateId(S.gateId));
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
/** Поиск по сети: uncertain не ищутся; floorOnly не дублирует реальную точку с тем же номером в том же корпусе. */
function searchNet(q, limit = 12) {
  if (!net.index) return [];
  let list;
  try { list = journey.searchJourney(net.index, q, limit + 8) || []; } catch (e) { return []; }
  list = list.filter((n) => n && !n.uncertain);
  const realKeys = new Set();
  for (const n of list) {
    if (n.floorOnly) continue;
    const lab = normLite(n.displayLabel || n.label || '');
    const bid = Number(n.building);
    if (lab && n.building != null && Number.isFinite(bid)) realKeys.add(`${lab}|${bid}`);
  }
  const out = [];
  const seen = new Set();
  for (const n of list) {
    if (n.floorOnly && n.building != null) {
      const lab = normLite(n.displayLabel || n.label || '');
      const bid = Number(n.building);
      if (lab && Number.isFinite(bid) && realKeys.has(`${lab}|${bid}`)) continue;
    }
    if (seen.has(n.id)) continue;
    seen.add(n.id);
    out.push(n);
  }
  return out.slice(0, limit);
}
function netNodeLabels(n) {
  if (!n) return [];
  return [n.displayLabel, n.label, ...(Array.isArray(n.aliases) ? n.aliases : [])]
    .filter((v) => typeof v === 'string' && v.trim())
    .map((v) => normLite(v));
}
/** Отображаемое имя: displayLabel (канон letters) важнее исходного label; у КПП — единые названия. */
function refLabel(x) {
  if (!x) return '';
  if (isNet(x)) {
    if (gateUi.isGateNode(x)) return gateUi.gateTitle(x);
    if (x.uncertain) return 'Номер не подтверждён';
    const dl = typeof x.displayLabel === 'string' ? x.displayLabel.trim() : '';
    const base = dl || (typeof x.label === 'string' ? x.label.trim() : '') || x.title || 'Ориентир';
    if (x.kind === 'room' && typeof x.roomTitle === 'string') {
      const title = x.roomTitle.trim();
      if (title) {
        const norm = (s) => s.toLowerCase().replace(/ё/g, 'е');
        if (!norm(base).includes(norm(title))) return `${base} · ${title}`;
      }
    }
    if (Number(x.building) === 17 && x.kind === 'poi') return 'Дом физики · Клубный корпус';
    return base;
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
    if (n.uncertain || n.floorOnly || gateUi.isGateNode(n)) continue;
    const nl = netNodeLabels(n);
    if (labels.some((l) => nl.includes(l))) cands.push(n);
  }
  if (!cands.length) return null;
  cands.sort((a, b) => (a.kind === wantKind ? 0 : 1) - (b.kind === wantKind ? 0 : 1));
  return cands[0];
}
/** Узел сети → старая запись плана (только если номер/место есть в старой схеме ГУК). */
function netLegacyEntry(node) {
  if (!node) return null;
  if (!isNet(node)) return node;
  if (node.kind === 'building' || node.uncertain || node.floorOnly || gateUi.isGateNode(node)) return null;
  const qs = [node.displayLabel, node.label, ...(node.aliases || [])].filter(Boolean);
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
  }
  // Сначала настоящая сеть: точное совпадение по displayLabel/label/aliases, затем старая схема.
  const found = net.index ? searchNet(s, 6) : [];
  if (found.length) {
    const qn = normLite(s);
    const exact = found.find((n) => netNodeLabels(n).includes(qn));
    if (exact) return { entry: exact };
  }
  const old = core.resolveRef(s, plan, directory);
  if (old && old.entry) return old;
  if (found.length) return { entry: found[0] };
  if (net.index && net.index.byId.has(s)) { const n = net.index.byId.get(s); if (n) return { entry: n }; }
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
/* ---- Сборные листы ГУК: число частей берём из composites.json, без старых подписей секций ---- */
// Легенда листа 120 (и его части в сборке 9103): без обещания «все комнаты подписаны».
const SCHEME120_LEGEND = 'Крупно — номера аудиторий. Дробь — инвентарный номер и площадь. Размеры в метрах.';
const ROLE_TITLES = { south: 'Южное крыло', tower: 'Высотка', north: 'Северное крыло', palace: 'Слободской дворец', club: 'Клубный корпус · Дом физики', physics: 'Клубный корпус · Дом физики' };
function partTitle(p) {
  if (!p) return 'Часть этажа';
  const t = typeof p.title === 'string' ? p.title.trim() : '';
  if (t) return t;
  return ROLE_TITLES[p.role] || 'Часть этажа';
}
function compositePartCount(comp) { return comp && Array.isArray(comp.parts) ? comp.parts.length : 0; }
function partsWord(n) { return `${n} ${plural(n, ['часть', 'части', 'частей'])}`; }
function partsWordTitle(n) {
  const words = ['Ноль', 'Одна', 'Две', 'Три', 'Четыре', 'Пять', 'Шесть', 'Семь', 'Восемь', 'Девять', 'Десять', 'Одиннадцать', 'Двенадцать'];
  return `${words[n] || String(n)} ${plural(n, ['часть', 'части', 'частей'])}`;
}
function compositesMaxParts() { return composites.list.reduce((m, c) => Math.max(m, compositePartCount(c)), 0); }
function compositeName() {
  const n = compositesMaxParts();
  return n ? `Главный корпус · ${partsWordTitle(n)}` : 'Главный корпус';
}
function floorsRangeLabel(floors) {
  const nums = [...new Set(floors.map(Number).filter(Number.isFinite))].sort((a, b) => a - b);
  if (!nums.length) return '';
  const parts = [];
  let a = nums[0], b = nums[0];
  for (let i = 1; i <= nums.length; i++) {
    if (nums[i] === b + 1) { b = nums[i]; continue; }
    parts.push(a === b ? `${a} этаж` : `${a}–${b} этажи`);
    a = nums[i]; b = nums[i];
  }
  return parts.join(', ');
}
function compositeSummaryText() {
  const by = new Map();
  composites.list.forEach((c) => { const n = compositePartCount(c); if (!n) return; if (!by.has(n)) by.set(n, []); by.get(n).push(c.floor); });
  if (!by.size) return '';
  return [...by.entries()].sort((x, y) => Math.min(...x[1]) - Math.min(...y[1]))
    .map(([n, floors]) => `${floorsRangeLabel(floors)} — ${partsWord(n)}`)
    .join('; ');
}
function compNote(comp) {
  const parts = Array.isArray(comp.parts) ? comp.parts : [];
  let s = `Собрано по проверенной привязке: ${partsWord(parts.length)} на одном листе.`;
  const allTitles = [...new Set(composites.list.flatMap((c) => (Array.isArray(c.parts) ? c.parts : []).map(partTitle)))];
  const here = new Set(parts.map(partTitle));
  const missing = allTitles.filter((t) => !here.has(t));
  if (missing.length) s += ` В эту сборку не входят: ${missing.join(', ')}.`;
  return s;
}
function sheetFloorText(sheet) {
  if (sheet == null) return '';
  const n = Number(sheet);
  if (n === 0) return '';
  const found = atlas.byLevel.get(n);
  if (found) return floorLabelText(found.level.label);
  const comp = composites.byId.get(n);
  if (comp) return `${comp.floor} этаж · ${partsWord(compositePartCount(comp))}`;
  return '';
}
/** Корпус в атласе для floorOnly (по номеру корпуса), иначе null. */
function floorOnlyAtlasBuilding(n) {
  const bid = Number(n && n.building);
  if (!n || n.building == null || !Number.isFinite(bid) || !atlas.index || !Array.isArray(atlas.index.buildings)) return null;
  return atlas.index.buildings.find((b) => Number(b.id) === bid) || null;
}
/** Реально существующий лист этажа для floorOnly (К 525к — 224, 306ю — 120); иначе null (без выдуманных ссылок). */
function floorOnlySheetLevel(n) {
  if (!n || !n.floorOnly) return null;
  if (n.hasPoint === false && n.building == null) return null; // корпус вне атласа (Т, корпус 27)
  const b = floorOnlyAtlasBuilding(n);
  if (!b || !Array.isArray(b.levels)) return null;
  const normFloor = (s) => String(s == null ? '' : s).toLowerCase().replace(/ё/g, 'е').replace(/этаж/g, '').replace(/\s+/g, ' ').trim();
  const want = normFloor(n.floor);
  if (!want) return null;
  const lv = b.levels.find((l) => normFloor(l.label) === want);
  if (!lv) return null;
  return atlas.byLevel.has(lv.id) ? lv.id : null;
}
/** Название корпуса для floorOnly: из атласа, а для корпуса вне атласа (Т, 27) — из канона без служебных id. */
function floorOnlyBuildingName(n) {
  if (!n) return '';
  if (n.building != null) {
    const bn = buildingNameById(n.building);
    if (bn) return bn;
  }
  const schedRaw = n.scheduleBuildingId != null ? n.scheduleBuildingId : n.canonScheduleBuildingId;
  if (schedRaw != null && Number.isFinite(Number(schedRaw))) {
    const schedNo = Number(schedRaw);
    let name = typeof n.scheduleBuildingName === 'string' ? n.scheduleBuildingName.trim() : '';
    if (!name) {
      const note = typeof n.canonNote === 'string' ? n.canonNote : '';
      const m = note.match(/([А-ЯЁ][а-яё]+(?:\s+[а-яё]+)*\s+корпус)/) || note.match(/^([^(:]+?)\s*\(/);
      if (m) name = m[1].trim();
    }
    if (!name) return `Корпус ${schedNo} (в атласе нет)`;
    return /корпус/i.test(name) ? `${name} (№ ${schedNo}, в атласе нет)` : `${name} · корпус ${schedNo} (в атласе нет)`;
  }
  return '';
}
/** Подпись floorOnly: номер с буквой (в заголовке), корпус, этаж если известен. */
function floorOnlyPlaceText(n) {
  if (!n) return '';
  const parts = [];
  const bn = floorOnlyBuildingName(n);
  if (bn) parts.push(bn);
  const fl = floorLabelText(n.floor);
  if (fl) parts.push(fl);
  return parts.join(' · ');
}
/** Имя корпуса для постоянной справки floorOnly — без технических оговорок в скобках. */
function floorOnlyBuildingPlain(n) {
  if (!n) return '';
  if (n.building != null) {
    const bn = buildingNameById(n.building);
    if (bn) return bn;
  }
  if (typeof n.scheduleBuildingName === 'string' && n.scheduleBuildingName.trim()) return n.scheduleBuildingName.trim();
  return floorOnlyBuildingName(n).replace(/\s*\([^)]*в атласе нет[^)]*\)\s*$/i, '').trim();
}
/** Строка над планом для floorOnly с реально существующим листом: «525к · 5 этаж. Точное место не подтверждено». */
function floorOnlySheetNoteText(n) {
  const fl = floorLabelText(n.floor);
  return `${refLabel(n)}${fl ? ` · ${fl}` : ''}. Точное место не подтверждено`;
}
/** Постоянная справка для floorOnly без листа/с hintOnly: «525т · Технологический корпус · 5 этаж. В атласе нет плана этого корпуса». */
function floorOnlyHintNoteText(n) {
  const place = [floorOnlyBuildingPlain(n), floorLabelText(n.floor)].filter(Boolean).join(' · ');
  const b = floorOnlyAtlasBuilding(n);
  const tail = (n.hintOnly === true || n.building == null || !b)
    ? 'В атласе нет плана этого корпуса'
    : 'В атласе нет плана этого этажа';
  return `${refLabel(n)}${place ? ` · ${place}` : ''}. ${tail}`;
}
function clearFloorOnlyNote() {
  floorOnlyNote = null;
  hideFloorNote();
}
function showFloorOnlyBanner() {
  const el = ui.floorNote;
  if (!el || !floorOnlyNote) return;
  el.hidden = false;
  el.className = `floor-note ${floorOnlyNote.kind === 'sheet' ? 'is-info' : 'is-flooronly'}`;
  el.innerHTML = `${icon(floorOnlyNote.kind === 'sheet' ? 'info' : 'layers', '', 16)}<span>${esc(floorOnlyNote.text)}</span>`;
  el.dataset.floorOnly = floorOnlyNote.id || '';
}
/** Корпус и этаж точки — для ориентиров этажа, сообщений и адресов (без служебных id). */
function netPlaceText(n) {
  if (!n) return '';
  if (n.floorOnly) return floorOnlyPlaceText(n);
  const parts = [];
  const bn = buildingNameById(n.building);
  if (bn) parts.push(bn);
  let fl = floorLabelText(n.floor);
  if (!fl) {
    const found = atlas.byLevel.get(Number(n.sheet));
    if (found) fl = floorLabelText(found.level.label);
    else {
      const comp = composites.byId.get(Number(n.sheet));
      if (comp) fl = `${comp.floor} этаж`;
    }
  }
  if (fl && !parts.includes(fl)) parts.push(fl);
  return parts.join(' · ');
}
/** Адрес для выдачи/выбора: «Фанагорийские казармы · 1 этаж», без дубля имени и тех. путей. */
function netAddress(n) {
  if (!n) return '';
  if (gateUi.isGateNode(n)) {
    // У КПП всегда видим сторону/адрес и пропуск (без обещаний режима)
    const meta = gateUi.gateMeta(n.id);
    const side = (typeof n.side === 'string' && n.side.trim()) || (meta ? meta.landmark : '');
    const pass = typeof n.pass === 'string' && n.pass.trim() ? n.pass.trim() : '';
    return [side, pass].filter(Boolean).join(' · ');
  }
  if (n.floorOnly) {
    // «Ориентир · кампус» для floorOnly запрещён: корпус и этаж (номер с буквой — в заголовке, пометка — в бейдже)
    return floorOnlyPlaceText(n) || 'Точное место не подтверждено';
  }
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
  if (gateUi.isGateNode(n)) return 'КПП';
  if (n.floorOnly) return 'Точное место не подтверждено';
  if (n.notation === 'sheet') return 'Метка на чертеже';
  if (n.kind === 'building') return 'Корпус';
  if (n.kind === 'poi') return 'Ориентир';
  if (n.kind === 'entrance') return 'Вход';
  return '';
}
function netBadges(n) {
  const out = [];
  if (gateUi.isGateNode(n)) return '<span class="lb-badge iu">КПП</span>';
  if (n.uncertain) out.push('<span class="lb-badge warn">Номер не подтверждён</span>');
  if (n.notation === 'sheet') out.push('<span class="lb-badge">Метка на чертеже</span>');
  if (n.inferred) out.push('<span class="lb-badge warn" title="Положение на плане указано приблизительно">Метка неточная</span>');
  if (n.floorOnly) out.push('<span class="lb-badge warn" title="Известны номер, корпус и этаж; точное место в корпусе не подтверждено">Точное место не подтверждено</span>');
  else if (n.access === 'plan' && n.notation !== 'sheet' && !n.uncertain) out.push('<span class="lb-badge warn">Только на плане</span>');
  if (gateUi.isGateNode(n)) out.push('<span class="lb-badge iu">КПП</span>');
  else if (!n.floorOnly) {
    if (n.kind === 'building') out.push('<span class="lb-badge ok">Корпус</span>');
    else if (n.kind === 'poi') out.push('<span class="lb-badge iu">Ориентир</span>');
    else if (n.kind === 'entrance') out.push('<span class="lb-badge ok">Вход</span>');
  }
  return out.join('');
}
function netSubtitle(node) {
  return netAddress(node);
}
function levelTitle(level) {
  if (level == null) return '';
  if (Number(level) === 0) return 'Кампус и улицы';
  const comp = composites.byId.get(Number(level));
  if (comp) return `Главный корпус · ${comp.floor} этаж · ${partsWord(compositePartCount(comp))}`;
  const found = atlas.byLevel.get(Number(level));
  if (found) return `${found.item.name} · ${floorLabelText(found.level.label)}`;
  return 'План';
}
/** Единый список поиска: узлы сети (с адресом и пометками) + старые записи плана ГУК. */
function unifiedItems(raw, limit = 10) {
  const q = String(raw || '').trim();
  const items = [];
  const pushNet = (n) => { if (n && !n.uncertain && !items.some((x) => x.type === 'net' && x.node.id === n.id)) items.push({ type: 'net', node: n }); };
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
  // displayLabel/aliases важнее старой схемы: сетевые подсказки идут первыми, старые дубли не добавляются
  for (const n of searchNet(q, limit + 4)) pushNet(n);
  const res = core.searchEntries(q, plan, directory, { limit: 8 });
  for (const e of res.entries) {
    const nn = legacyNetNode(e.entry);
    if (nn) { pushNet(nn); continue; }
    const lab = normLite(refLabel(e.entry));
    if (items.some((x) => x.type === 'net' && (normLite(refLabel(x.node)) === lab || netNodeLabels(x.node).includes(lab)))) continue;
    if (items.some((x) => x.type === 'entry' && x.entry.id === e.entry.id)) continue;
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
    if (!n || n.sheet == null || gateUi.isGateNode(n)) continue; // КПП точкой на плане не показываем
    if (n.floorOnly) {
      // floorOnly: ссылка на лист этажа только если он реально есть в атласе (525к → 224, 306ю → 120)
      if (floorOnlySheetLevel(n) == null) continue;
      if (!out.some((u) => u.id === n.id)) out.push(n);
      continue;
    }
    if (!(Array.isArray(n.center) || Array.isArray(n.point))) continue;
    if (!out.some((u) => u.id === n.id)) out.push(n);
  }
  return out;
}
function planButtonsHtml() {
  const nodes = showOnPlanNodes();
  if (!nodes.length) return '';
  return `<div class="plan-only-actions">${nodes.map((n) => {
    if (n.floorOnly) {
      const fl = floorLabelText(n.floor) || 'план этажа';
      return `<button class="cc-btn soft" type="button" data-show-on-plan="${esc(n.id)}">${icon('layers', '', 15)}Открыть лист этажа: ${esc(fl)}</button>`;
    }
    return `<button class="cc-btn soft" type="button" data-show-on-plan="${esc(n.id)}">${icon('layers', '', 15)}Показать на плане: ${esc(n.uncertain ? '?' : refLabel(n))}</button>`;
  }).join('')}</div>`;
}

/** Бейджи концов: «Только на плане» / «Метка на чертеже» / неуверенная метка / floorOnly. */
function planBadgesHtml() {
  const parts = [];
  const seen = new Set();
  for (const x of [S.origin, S.dest]) {
    const n = toNetNode(x);
    if (!n || seen.has(n.id)) continue;
    seen.add(n.id);
    if (gateUi.isGateNode(n)) continue; // проходная показана отдельной строкой КПП
    if (n.uncertain) { parts.push('<span class="end-badge"><span class="lb-badge warn">Номер не подтверждён</span></span>'); continue; }
    if (n.floorOnly) {
      const place = floorOnlyPlaceText(n);
      parts.push(`<span class="end-badge"><span class="lb-badge warn">Точное место не подтверждено</span> ${esc(refLabel(n))}${place ? ` · ${esc(place)}` : ''}</span>`);
      continue;
    }
    if (n.notation === 'sheet') parts.push(`<span class="end-badge"><span class="lb-badge">Метка на чертеже</span> ${esc(refLabel(n))}</span>`);
    else if (n.access === 'plan') parts.push(`<span class="end-badge"><span class="lb-badge warn">Только на плане</span> ${esc(refLabel(n))}</span>`);
    if (n.inferred) parts.push(`<span class="end-badge"><span class="lb-badge warn">Метка неточная</span> ${esc(refLabel(n))}</span>`);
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
  clearToast(); // новый выбор точки — старый связанный toast убираем
  closeCampusRouteListbox({ revert: true });
  if (gateUi.isGateNode(node)) { handleCampusGate(node.id); return; }
  const act = ++campusActionSeq;
  // floorOnly — ориентир этажа: лист открываем только если он реально есть (525к → 224, 306ю → 120),
  // без точки и showRoom; если листа нет (525т, hintOnly) — карта без чужого фокуса и постоянная справка.
  if (node.floorOnly) {
    const foLevel = floorOnlySheetLevel(node);
    if (foLevel == null) {
      closePopovers(); closeListbox();
      if (S.mode !== 'campus') await switchMode('campus');
      if (S.campus.view === 'floor') closeFloor({ silent: true });
      // Убираем прежний план, выбранный корпус/маркер и фокус (например, оставшиеся от 535к и листа 224)
      S.campus.view = 'map'; S.campus.levelId = null; S.campus.buildingKey = null;
      S.campus.cam = { az: null, el: null, zoom: null, d: null };
      S.campus.fcam = { az: null, tilt: null, zoom: null };
      campusNotice = null;
      applyCampusLayers();
      if (c3d && !ui.campus3dRoot.hidden) {
        try { c3d.setSelected(null); c3d.overview({ instant: true }); } catch (e) { /* ignore */ }
      }
      if (campus && !ui.campusRoot.hidden) {
        try { campus.setInsets(campusInsets()); campus.resize(); campus.overview(null); } catch (e) { /* ignore */ }
      }
      floorOnlyNote = { id: node.id, kind: 'hint', text: floorOnlyHintNoteText(node), levelId: null };
      renderCampusPanel();
      updateCampusControls();
      updateUrl();
      showFloorOnlyBanner();
      return;
    }
    closePopovers(); closeListbox();
    if (S.mode !== 'campus') await switchMode('campus');
    S.campus.cview = '2d';
    updateCampusControls();
    const foundFo = atlas.byLevel.get(foLevel);
    if (foundFo && foundFo.item) S.campus.buildingKey = foundFo.item.key;
    floorOnlyNote = { id: node.id, kind: 'sheet', text: floorOnlySheetNoteText(node), levelId: foLevel };
    const loaded = await openLevelById(foLevel, { floorOnlyId: node.id });
    if (loaded !== true || act !== campusActionSeq || S.mode !== 'campus') return;
    if (floorOnlyNote && floorOnlyNote.id === node.id) {
      // Прежний выбор/pin (например, 535к) не должен оставаться на листе
      try { if (floorViewer && typeof floorViewer.selectRoom === 'function') floorViewer.selectRoom(null); } catch (e) { /* ignore */ }
      showFloorOnlyBanner(); // постоянная строка над планом; отдельный toast не нужен
    }
    return;
  }
  floorOnlyNote = null; // обычная точка — прежнюю справку floorOnly убираем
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
    if (isNet(e) && gateUi.isGateNode(e)) S.gateId = null; // явная проходная как конец маршрута — без выбора КПП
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
  } else if (initial && S.mode === 'route') {
    // Демо только у явно открытой вкладки «Маршрут» без параметров; первая страница кампуса — пустые поля.
    const r420 = resolveRouteInput('420'), r427 = resolveRouteInput('427ю');
    const e420 = r420 && r420.entry ? r420.entry : core.entryById(plan, 'r:420');
    const e427 = r427 && r427.entry ? r427.entry : core.entryById(plan, 'r:427ю');
    setSideFromResolved('from', e420 ? { entry: e420 } : null);
    setSideFromResolved('to', e427 ? { entry: e427 } : null);
  } else {
    // campus без from/to (и popstate на пустой URL): не заполняем демо и не держим старые концы.
    setSideFromResolved('from', null);
    setSideFromResolved('to', null);
  }
  // «Действительный финиш» = выбран пользователем или пришёл из ссылки/избранного (а не стартовое демо 420→427ю).
  S.destPicked = !!(u.to && S.dest && S.dest.id != null && (isNet(S.dest) ? !(S.dest.uncertain || S.dest.floorOnly) : S.dest.routable !== false));
  S.preferLift = q.get('lift') === '1';
  S.gateId = gateUi.normalizeGateId(q.get('gate'));
  S.gateOpen = false;
  const viaParam = q.get('via');
  if (viaParam && net.index) {
    viaParam.split(',').map((x) => x.trim()).filter(Boolean).forEach((str) => {
      const r = resolveRouteInput(str);
      if (r && r.entry && isNet(r.entry) && !S.via.some((v) => v.id === r.entry.id) && S.via.length < 3) S.via.push(r.entry);
    });
  }
  S.activeStep = u.step != null ? u.step : -1;
  recompute({ keepStep: true, floorOverride: u.floor });
  // Границы выделенной инструкции — по активному маршруту (сеть S.jroute или старая схема S.route):
  // иначе шаг сбрасывался, когда работает S.jroute, а не S.route.
  const stepsActive = activeSteps();
  if (S.activeStep >= stepsActive.length || S.activeStep < 0) S.activeStep = -1;
  if (u.floor && plan.floors[u.floor]) S.floor = u.floor;
  else if (S.route && S.route.ok) S.floor = S.route.floors[0];
  else if (!S.floor || !plan.floors[String(S.floor)]) S.floor = '4';
  if (S.activeStep >= 0 && stepsActive[S.activeStep]) {
    if (S.route && S.route.ok) S.floor = stepsActive[S.activeStep].floor;
  } else S.activeStep = -1;
  S.sheet = 'collapsed';
  // кампус
  const c = S.campus;
  c.view = 'map'; c.levelId = null; c.q = ''; c.lb = null; c.routeLb = null;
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
  clearFloorOnlyNote();
  closeCampusRouteListbox();
  applyUrl(location.search, { initial: false });
  closePopovers();
  S.lb = null;
  renderAll();
  if (S.mode === 'campus') {
    await enterCampus({ initial: true, fromPop: true });
  } else {
    await loadScene(S.scene);
    syncScene(S.activeStep >= 0 ? { step: true, instant: true } : { route: true, instant: true });
    scheduleRevealActiveStep({ onlyFar: true });
  }
}

/* ------------------------------------------------------------------ */
/* Маршрут                                                             */
/* ------------------------------------------------------------------ */

function recompute({ keepStep = false, floorOverride = null } = {}) {
  S.route = null; S.jroute = null; S.legacy = { origin: null, dest: null };
  const o = S.origin, d = S.dest;
  let legacyFail = null;
  const ro = o ? toNetNode(o) : null;
  const rd = d ? toNetNode(d) : null;
  const viaN = S.via.map(toNetNode);
  const netRefsOk = !!(o && d && net.index && ro && rd && viaN.every(Boolean));

  // 1) Настоящая сеть (реальные планы) — приоритетнее старой схемы, в т.ч. для 420→427ю.
  if (o && d) {
    if (net.index) {
      if (netRefsOk) {
        // uncertain не маршрутизируется вовсе; floorOnly обрабатывает journey.js (только до ориентира корпуса, без двери и фиктивных точек)
        const blocked = [ro, ...viaN, rd].find((n) => n && n.uncertain);
        if (blocked) {
          S.jroute = { status: 'none', steps: [], message: 'Номер не подтверждён — маршрут к этой точке не строится.' };
        } else {
          // КПП передаём только для внешнего подхода к ГУК; внутреннему маршруту КПП не подставляем.
          const hasGateEnd = [ro, ...viaN, rd].some((n) => n && gateUi.isGateNode(n));
          const side = gateUi.gateSideFor({ origin: ro, dest: rd });
          const gateOpt = (!hasGateEnd && side && gateUi.isGateId(S.gateId)) ? S.gateId : null;
          try {
            S.jroute = journey.planJourney(net.index, [ro.id, ...viaN.map((n) => n.id), rd.id], { preferLift: !!S.preferLift, gateId: gateOpt });
          } catch (e) {
            S.jroute = { status: 'none', steps: [], message: 'Не удалось построить маршрут по сети: ' + (e && e.message ? e.message : 'ошибка') };
          }
        }
      } else {
        S.jroute = { status: 'none', steps: [], message: 'Для этой точки пока нет размеченного прохода — маршрут не строится.' };
      }
    } else {
      S.jroute = { status: 'none', steps: [], message: 'Данные для маршрута пока недоступны.' };
    }
  }
  if (journeyActive()) {
    if (!keepStep) S.activeStep = -1;
    if (S.activeStep >= S.jroute.steps.length) S.activeStep = -1;
    return;
  }
  // 2) Старая схема ГУК — только запасной путь, если сеть не дала маршрута и это не пара сетевых точек
  //    (старое демо не подменяет реальные планы, когда обе сетевые комнаты уже есть).
  const bothNetPoints = !!(ro && rd && !['building', 'entrance'].includes(ro.kind) && !['building', 'entrance'].includes(rd.kind));
  if (!S.via.length && o && d && !bothNetPoints) {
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
  if (legacyFail) S.route = legacyFail;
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
/** Один явный КПП без второй точки: показываем улицу/двор (level 0) с одиночной меткой КПП, без маршрута. */
function singleGateFallback() {
  const o = S.origin, d = S.dest;
  if (o && d) return null;
  const one = o || d;
  if (!one || !isNet(one) || !gateUi.isGateNode(one)) return null;
  if (S.via && S.via.length) return null;
  return { level: 0, node: one, gateOnly: true };
}
function journeyPlanFallback() {
  const sg = singleGateFallback();
  if (sg) return sg;
  if (journeyActive() || !net.index || !S.jroute || S.jroute.status !== 'none') return null;
  if (S.route && S.route.ok) return null;
  for (const x of [S.dest, S.origin]) {
    if (!isNet(x) || gateUi.isGateNode(x)) continue;
    if (x.sheet == null) continue;
    let level = null;
    if (x.floorOnly) {
      // ориентир этажа: только реально существующий лист этажа (525к → 224, 306ю → 120), без координаты и journeyPoint
      level = floorOnlySheetLevel(x);
    } else {
      const jp = journey.journeyPoint(net.index, x);
      level = jp && jp.level != null ? jp.level : null;
      if (level == null) level = Number(x.sheet);
    }
    if (level == null) continue;
    if (level === 0 || atlas.byLevel.has(level) || composites.byId.has(level)) return { level, node: x };
  }
  return null;
}
/** Состояние карточки КПП для текущего маршрута (null — карточку не показываем). */
function gateUiState() {
  const o = toNetNode(S.origin), d = toNetNode(S.dest);
  if (!o && !d) return null;
  if (!o || !d) {
    // Одна явная проходная без второй точки — та же статичная строка с ориентиром, без списка
    const one = o || d;
    if (!isNet(one) || !gateUi.isGateNode(one)) return null;
    return { kind: 'explicit', gateId: one.id, side: 'in', title: gateUi.gateTitle(one), landmark: gateUi.gateLandmark(one) };
  }
  const oGate = isNet(o) && gateUi.isGateNode(o);
  const dGate = isNet(d) && gateUi.isGateNode(d);
  if (oGate || dGate) {
    // Явная проходная как начало или конец — та же строка с ориентиром, без списка.
    const gate = dGate ? d : o;
    const other = dGate ? o : d;
    // Если вторая точка ещё не выбрана, старт/финиш у КПП трактуем как вход в ГУК (не «выход»)
    const side = dGate
      ? (gateUi.nodeInGukComplex(other) ? 'out' : 'in')
      : (other ? (gateUi.nodeInGukComplex(other) ? 'in' : 'out') : 'in');
    return { kind: 'explicit', gateId: gate.id, side, title: gateUi.gateTitle(gate), landmark: gateUi.gateLandmark(gate) };
  }
  if (!S.jroute || S.jroute.status === 'same') return null;
  const side = gateUi.gateSideFor({ origin: o, dest: d });
  if (!side) return null; // внутренний маршрут по ГУК или маршрут без ГУК — КПП не подставляем
  const jr = S.jroute;
  const gateIds = Array.isArray(jr.gateIds) ? jr.gateIds.filter((g) => gateUi.isGateId(g)) : [];
  const explicit = gateUi.normalizeGateId(S.gateId);
  const autoId = gateIds[0] || null;
  // Если явно выбранный КПП не дал пути, journey.js подставил другой и вернул его в gateIds[0]:
  // показываем фактический КПП (пометка о замене есть в сообщении маршрута), а не переназначенный втихую.
  const fellBack = !!(explicit && autoId && autoId !== explicit);
  const shownId = fellBack ? autoId : (explicit || autoId);
  if (!shownId) return null;
  return { kind: 'select', side, selectedId: shownId, autoId: shownId, isAuto: !explicit || fellBack };
}
function renderGate() {
  const slot = ui.gateSlot;
  if (!slot) return;
  const gs = gateUiState();
  if (!gs) {
    S.gateOpen = false;
    if (slot.innerHTML) slot.innerHTML = '';
    slot.hidden = true;
    return;
  }
  slot.hidden = false;
  const sideText = gateUi.GATE_SIDE_TEXT[gs.side] || '';
  if (gs.kind === 'explicit') {
    S.gateOpen = false;
    slot.innerHTML = `<div class="gate-card is-static">
      <div class="gate-row">
        <span class="gate-ico" aria-hidden="true">${icon('door', '', 20)}</span>
        <span class="gate-main">
          <span class="gate-kicker">${esc(sideText)}</span>
          <span class="gate-title">${esc(gs.title)}</span>
          <span class="gate-sub">${esc(gs.landmark || '')}</span>
        </span>
      </div>
    </div>`;
    return;
  }
  const meta = gateUi.gateMeta(gs.selectedId);
  const open = !!S.gateOpen;
  const options = [
    { id: '', title: 'Автовыбор', sub: 'Подберём удобный вход по маршруту' },
    ...gateUi.GATE_IDS.map((id) => { const m = gateUi.gateMeta(id); return { id, title: m.title, sub: m.landmark }; }),
  ];
  slot.innerHTML = `<div class="gate-card${open ? ' is-open' : ''}">
    <button class="gate-row" type="button" id="gate-toggle" aria-expanded="${open}" aria-controls="gate-list" aria-label="${esc(`${sideText}: ${meta.title}. Изменить КПП`)}">
      <span class="gate-ico" aria-hidden="true">${icon('door', '', 20)}</span>
      <span class="gate-main">
        <span class="gate-kicker">${esc(sideText)}</span>
        <span class="gate-title">${esc(meta.title)}</span>
      </span>
      <span class="gate-chev" aria-hidden="true">${icon('chevronDown', '', 18)}</span>
    </button>
    <div class="gate-list-wrap" id="gate-list" role="radiogroup" aria-label="Проходная в ГУК"${open ? '' : ' inert'} aria-hidden="${open ? 'false' : 'true'}">
      <div class="gate-list-inner"><div class="gate-list">
        ${options.map((o) => {
          const checked = gs.isAuto ? o.id === '' : o.id === gs.selectedId;
          return `<label class="gate-opt${checked ? ' is-checked' : ''}">
            <input class="gate-radio" type="radio" name="gate-choice" value="${esc(o.id)}"${checked ? ' checked' : ''}>
            <span class="gate-radio-dot" aria-hidden="true"></span>
            <span class="gate-opt-body"><span class="gate-opt-title">${esc(o.title)}</span>${o.sub ? `<span class="gate-opt-sub">${esc(o.sub)}</span>` : ''}</span>
          </label>`;
        }).join('')}
      </div></div>
    </div>
  </div>`;
}
/** Раскрытый список КПП прокручиваем внутри листа к первой строке выбора: №2 и Портал не прячутся под CTA. */
function revealGateList() {
  const body = $('#panel-body');
  const card = ui.gateSlot && ui.gateSlot.querySelector('.gate-card');
  if (!body || !card) return;
  const opts = Array.from(card.querySelectorAll('.gate-opt'));
  if (!opts.length) return;
  const br = body.getBoundingClientRect();
  const first = opts[0].getBoundingClientRect();
  const last = opts[opts.length - 1].getBoundingClientRect();
  const pad = 8;
  const listH = last.bottom - first.top;
  const visibleH = br.height - pad * 2;
  const maxScroll = Math.max(0, body.scrollHeight - body.clientHeight);
  // A — первая строка выбора у верха видимой области; B — последняя строка у низа (над CTA)
  const A = body.scrollTop + (first.top - br.top) - pad;
  const B = body.scrollTop + (last.bottom - (br.bottom - pad));
  let target = listH <= visibleH ? Math.max(A, B) : A;
  target = Math.max(0, Math.min(maxScroll, target));
  if (Math.abs(target - body.scrollTop) > 1) {
    try { body.scrollTo({ top: target, behavior: reducedMotion() ? 'auto' : 'smooth' }); }
    catch (e) { body.scrollTop = target; }
  }
}
/** Фокус на актуальную кнопку ведения (Дальше → Завершить → Начать маршрут), не на body. */
function focusGuidance() {
  for (const sel of ['#btn-next', '#btn-finish', '#btn-start', '#btn-prev']) {
    const el = $(sel);
    if (!el || el.disabled) continue;
    if (!el.getClientRects().length) continue;
    try { el.focus({ preventScroll: true }); } catch (e) { try { el.focus(); } catch (e2) { /* ignore */ } }
    return;
  }
}
function applyGateChoice(rawValue) {
  const val = gateUi.normalizeGateId(rawValue);
  S.gateId = val || null;
  S.gateOpen = false;
  recompute({ keepStep: false });
  renderAll();
  syncScene({ route: true });
  updateUrl();
  const btn = $('#gate-toggle');
  if (btn) btn.focus({ preventScroll: true });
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
let gateMarkerRaf = 0;
function ensureSingleGateMarker() {
  if (!ui.journeyRoot) return null;
  let el = document.getElementById('gate-single-marker');
  if (!el) {
    el = document.createElement('div');
    el.id = 'gate-single-marker';
    el.className = 'gate-single-marker';
    el.hidden = true;
    ui.journeyRoot.appendChild(el);
  }
  return el;
}
/** Одиночная визуальная метка выбранного КПП на улице/дворе (level 0), без шагов маршрута. */
function updateSingleGateMarker() {
  const el = ensureSingleGateMarker();
  if (!el) return;
  const fb = S.mode === 'route' && !journeyActive() ? singleGateFallback() : null;
  if (!fb || !journeyMap || typeof journeyMap.getState !== 'function') { el.hidden = true; return; }
  const st = journeyMap.getState();
  if (!st || st.level !== 0) { el.hidden = true; return; }
  const node = fb.node;
  const jp = journey.journeyPoint(net.index, node);
  const pt = jp && Array.isArray(jp.point) ? jp.point : node.point;
  if (!pt || !Number.isFinite(pt[0]) || !Number.isFinite(pt[1])) { el.hidden = true; return; }
  const meta = gateUi.gateMeta(node.id);
  const title = meta ? meta.title : gateUi.gateTitle(node);
  el.hidden = false;
  el.dataset.gate = node.id;
  el.style.left = `${(st.tx + pt[0] * st.k).toFixed(1)}px`;
  el.style.top = `${(st.ty + pt[1] * st.k).toFixed(1)}px`;
  if (el.dataset.title !== title) {
    el.dataset.title = title;
    el.innerHTML = `<span class="gsm-label">${esc(title)}</span><span class="gsm-pin">${icon('door', '', 18)}</span>`;
  }
}
function scheduleSingleGateMarker() {
  if (gateMarkerRaf) return;
  const raf = typeof requestAnimationFrame === 'function' ? requestAnimationFrame : (fn) => setTimeout(fn, 16);
  gateMarkerRaf = raf(() => { gateMarkerRaf = 0; updateSingleGateMarker(); });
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
        onPanZoom: () => scheduleSingleGateMarker(),
      });
      ensureSingleGateMarker();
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
      const steps = act ? S.jroute.steps : JOURNEY_EMPTY_STEPS;
      const activeStep = act ? S.activeStep : -1;
      if (typeof jm.setInsets === 'function') { try { jm.setInsets(sceneInsets()); } catch (e) { /* ignore */ } }
      const prev = journeyMapShown;
      const sameView = prev.steps === steps && prev.level === level && prev.mode === S.mapMode;
      try {
        if (sameView && prev.activeStep === activeStep) {
          // тот же шаг и уровень: не перерисовываем базу и не трогаем камеру (pan сохраняется)
        } else if (sameView && typeof jm.setActiveStep === 'function') {
          jm.setActiveStep(activeStep, { animate: !instant });
        } else {
          jm.show({ level, steps, activeStep, mode: S.mapMode });
        }
      } catch (e) { console.warn('journey map show:', e); }
      journeyMapShown.level = level;
      journeyMapShown.steps = steps;
      journeyMapShown.mode = S.mapMode;
      journeyMapShown.activeStep = activeStep;
      updateSingleGateMarker();
      scheduleSingleGateMarker();
    });
    return;
  }
  setJourneyVisible(false);
  updateSingleGateMarker();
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
  clearToast();
  if (S.dest && S.dest.id === entry.id) { showToast(`«${entry.short}» уже выбран как «Куда»`); return; }
  S.dest = entry;
  S.destPicked = true;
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

/** Список подсказок не обрезается прокручиваемой частью листа: фиксируем его под полями,
 *  ограничивая высоту доступным местом до низа листа/окна (все адреса КПП видны сразу). */
function positionListbox() {
  const box = ui.listbox;
  if (!box || box.hidden) return;
  const od = box.closest('.od');
  if (!od) return;
  const r = od.getBoundingClientRect();
  const panel = ui.panel ? ui.panel.getBoundingClientRect() : null;
  const mobile = isMobile();
  const top = Math.round(r.bottom + 6);
  const bottomLimit = mobile && panel && panel.height
    ? Math.min(window.innerHeight - 8, panel.bottom - 6)
    : window.innerHeight - 16;
  const maxH = Math.max(120, Math.round(bottomLimit - top));
  box.style.position = 'fixed';
  box.style.left = `${Math.round(r.left)}px`;
  box.style.right = 'auto';
  box.style.width = `${Math.round(r.width)}px`;
  box.style.top = `${top}px`;
  box.style.maxHeight = `${Math.min(mobile ? Math.round(window.innerHeight * 0.62) : 360, maxH)}px`;
}
function resetListboxPosition() {
  const box = ui.listbox;
  if (!box) return;
  box.style.position = '';
  box.style.left = '';
  box.style.right = '';
  box.style.width = '';
  box.style.top = '';
  box.style.maxHeight = '';
}

/** Единая разметка подсказок для полей «Маршрута» и пары в кампусе (один поиск, один вид). */
function unifiedListboxHtml(items, active, side, idPrefix = '') {
  if (!items.length) {
    return `<li class="lb-empty" role="presentation">Ничего не найдено. Введите номер на плане (например, 420, 427ю или 1015л), корпус («ГУК», «УЛК») или название места.</li>`;
  }
  const optId = (i) => (idPrefix ? ` id="${idPrefix}${i}"` : '');
  return items.map((it, i) => {
    const act = i === active ? ' is-active' : '';
    if (it.type === 'net') {
      const n = it.node;
      return `<li class="lb-item${act}"${optId(i)} role="option" aria-selected="${i === active}" data-idx="${i}" data-kind="net">
        <span class="lb-ico${side === 'to' ? ' is-dest' : ''}${gateUi.isGateNode(n) ? ' is-gate' : ''}">${icon(gateUi.isGateNode(n) ? 'door' : n.kind === 'building' ? 'building' : n.kind === 'poi' ? 'star' : 'door', '', 16)}</span>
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
      return `<li class="lb-item${act}"${optId(i)} role="option" aria-selected="${i === active}" data-idx="${i}" data-kind="entry">
        <span class="lb-ico${side === 'to' ? ' is-dest' : ''}">${icon(side === 'to' ? 'pin' : 'dot', '', 16)}</span>
        <span class="lb-body"><span class="lb-main">${main}${badges.join('')}</span><span class="lb-sub">${esc(entrySubtitle(e))}</span></span>
      </li>`;
    }
    const info = it.info;
    return `<li class="lb-item is-decoded${act}"${optId(i)} role="option" aria-selected="${i === active}" data-idx="${i}" data-kind="decoded">
      <span class="lb-ico">${icon('info', '', 16)}</span>
      <span class="lb-body"><span class="lb-main"><b>${esc(info.label || `По номеру ${info.code} нет плана этажа`)}</b><span class="lb-badge">нет плана этажа</span></span>
      <span class="lb-sub">${esc(info.detail || '')}${info.note ? ' · ' + esc(info.note) : ''}</span></span>
    </li>`;
  }).join('');
}

function renderListbox() {
  const box = ui.listbox;
  const lb = S.lb;
  if (!lb) {
    box.hidden = true;
    box.innerHTML = '';
    resetListboxPosition();
    ui.inputFrom.setAttribute('aria-expanded', 'false');
    ui.inputTo.setAttribute('aria-expanded', 'false');
    return;
  }
  const input = listboxInput(lb.side);
  if (input) input.setAttribute('aria-expanded', 'true');
  box.innerHTML = unifiedListboxHtml(lb.items, lb.active, lb.side);
  box.hidden = false;
  positionListbox();
  const actEl = box.querySelector('.is-active');
  if (actEl && actEl.scrollIntoView) actEl.scrollIntoView({ block: 'nearest' });
}

/** Завершённый корректный одноуровневый внутренний сетевой маршрут без промежуточных
 *  остановок, с обоими концами и без активного шага — лист на мобильном можно свернуть. */
function isCompleteSingleLevelInternalRoute() {
  if (!(S.jroute && S.jroute.status === 'ok')) return false;
  const steps = S.jroute.steps;
  if (!Array.isArray(steps) || !steps.length) return false;
  if (S.activeStep >= 0) return false;
  if (!S.origin || !S.dest || !isNet(S.origin) || !isNet(S.dest)) return false;
  if (S.fromNotice || S.toNotice) return false;
  if (Array.isArray(S.via) && S.via.length) return false;
  if (Array.isArray(S.jroute.gateIds) && S.jroute.gateIds.length) return false;
  if (steps.some((st) => !st || ['stop', 'street', 'yard', 'gate', 'exit'].includes(st.kind))) return false;
  const lvl = steps[0] && steps[0].level;
  if (lvl === null || lvl === undefined || String(lvl) === '0') return false;
  return steps.every((st) => st && st.level !== null && st.level !== undefined && String(st.level) === String(lvl));
}

function collapseSheetForCompleteRouteOnMobile() {
  if (!isMobile() || S.mode !== 'route') return false;
  if (!isCompleteSingleLevelInternalRoute()) return false;
  S.sheet = 'collapsed';
  return true;
}

/** Записать явный выбор подсказки в конец маршрута (общий код «Маршрута» и пары в кампусе). */
function commitEndpointChoice(side, item) {
  if (!item) return false;
  if (item.type === 'net') {
    const n = item.node;
    if (n.uncertain) { showToast('Номер не подтверждён'); return false; }
    if (gateUi.isGateNode(n)) S.gateId = null; // явная проходная как конец маршрута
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
  return true;
}

function chooseItem(idx) {
  if (!S.lb || idx < 0 || idx >= S.lb.items.length) return;
  clearToast();
  const side = S.lb.side;
  const item = S.lb.items[idx];
  const input = listboxInput(side);
  if (side === 'via') {
    if (item.type === 'net') {
      const n = item.node;
      if (n.uncertain) { showToast('Номер не подтверждён'); return; }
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
  if (!commitEndpointChoice(side, item)) return;
  S.lb = null;
  if (input) input.blur();
  if (side === 'to') S.destPicked = !!(S.dest && S.dest.id != null);
  const explicitFill = side === 'to' || (side === 'from' && S.destPicked);
  recompute({ keepStep: false });
  const autoCollapsed = explicitFill && collapseSheetForCompleteRouteOnMobile();
  renderAll();
  syncScene({ route: true });
  updateUrl();
  if (autoCollapsed) focusGuidance();
}

/* ------------------------------------------------------------------ */
/* Пара «Откуда / Куда» в карточке кампуса (тот же поиск и выбор)      */
/* ------------------------------------------------------------------ */

function campusRouteInput(side) { return side === 'from' ? ui.campusFrom : ui.campusTo; }
function campusRouteSideFilled(side) {
  return side === 'from' ? !!(S.origin || S.fromText || S.fromNotice) : !!(S.dest || S.toText || S.toNotice);
}
function syncCampusRouteField(side, { forceValue = false } = {}) {
  const input = campusRouteInput(side);
  if (!input) return;
  const stored = side === 'from' ? (S.fromText || '') : (S.toText || '');
  if (forceValue || document.activeElement !== input) {
    if (input.value !== stored) input.value = stored;
  }
  const field = input.closest('.campus-route-field');
  const showClear = !!(input.value.trim() || campusRouteSideFilled(side));
  if (field) field.classList.toggle('has-value', showClear);
  const btn = field && field.querySelector('.campus-route-clear');
  if (btn) btn.hidden = !showClear;
}
function renderCampusRouteFields() {
  if (!ui.campusFrom) return;
  syncCampusRouteField('from');
  syncCampusRouteField('to');
}
function closeCampusRouteListbox({ revert = false } = {}) {
  const lb = S.campus.routeLb;
  S.campus.routeLb = null;
  if (ui.campusRouteListbox) { ui.campusRouteListbox.hidden = true; ui.campusRouteListbox.innerHTML = ''; }
  if (ui.campusFrom) { ui.campusFrom.setAttribute('aria-expanded', 'false'); ui.campusFrom.removeAttribute('aria-activedescendant'); }
  if (ui.campusTo) { ui.campusTo.setAttribute('aria-expanded', 'false'); ui.campusTo.removeAttribute('aria-activedescendant'); }
  if (ui.campusPanel) ui.campusPanel.classList.remove('is-od-open');
  if (revert && lb) {
    const input = campusRouteInput(lb.side);
    const stored = lb.side === 'from' ? (S.fromText || '') : (S.toText || '');
    if (input) { if (input.value !== stored) input.value = stored; syncCampusRouteField(lb.side); }
  }
}
function renderCampusRouteListbox() {
  const box = ui.campusRouteListbox;
  const lb = S.campus.routeLb;
  if (!lb) { closeCampusRouteListbox(); return; }
  const input = campusRouteInput(lb.side);
  box.innerHTML = unifiedListboxHtml(lb.items, lb.active, lb.side, 'campus-route-opt-');
  box.hidden = false;
  if (ui.campusPanel) ui.campusPanel.classList.add('is-od-open');
  ui.campusFrom.setAttribute('aria-expanded', String(lb.side === 'from'));
  ui.campusTo.setAttribute('aria-expanded', String(lb.side === 'to'));
  if (input) {
    if (lb.active >= 0 && lb.items.length) input.setAttribute('aria-activedescendant', `campus-route-opt-${lb.active}`);
    else input.removeAttribute('aria-activedescendant');
  }
  const actEl = box.querySelector('.is-active');
  if (actEl && actEl.scrollIntoView) actEl.scrollIntoView({ block: 'nearest' });
}
function openCampusRouteListbox(side) {
  const input = campusRouteInput(side);
  if (!input) return;
  const q = input.value;
  const items = unifiedItems(q, 10); // тот же поиск реальных комнат и корпусов, что и в «Маршруте»
  S.campus.routeLb = { side, items, active: items.length ? 0 : -1, query: q };
  renderCampusRouteListbox();
}
function clearCampusRouteEndpoint(side) {
  if (side === 'from') { S.origin = null; S.fromText = ''; S.fromNotice = null; }
  else { S.dest = null; S.destPicked = false; S.toText = ''; S.toNotice = null; }
}
/** Полный внутренний маршрут без внешнего участка/предупреждения и без выбора входа (для сворачивания пары в кампусе). */
function isCompleteInternalRouteForCampusPick() {
  return isCompleteInternalRoute({
    jroute: S.jroute,
    index: net.index,
    origin: S.origin,
    dest: S.dest,
    via: S.via,
    fromNotice: S.fromNotice,
    toNotice: S.toNotice,
    activeStep: S.activeStep,
    gateChoice: !!gateUiState(),
  });
}
/** Перевод на вкладку «Маршрут» после явного выбора второй точки: сразу UI/URL, сцена догружается следом. */
function activateRouteFromCampus() {
  if (S.mode === 'route') return false;
  closePopovers();
  closeListbox();
  closeCampusListbox();
  closeCampusRouteListbox();
  clearFloorOnlyNote();
  S.mode = 'route';
  const complete = isCompleteInternalRouteForCampusPick();
  const sheet = sheetAfterCampusPick({ mobile: isMobile(), completeInternal: complete });
  if (sheet) S.sheet = sheet;
  const focusStart = isMobile() && complete && sheet === 'collapsed';
  const needScene = !scene || sceneModuleId !== S.scene;
  renderAll();
  syncScene({ route: true });
  updateUrl();
  if (needScene) {
    loadScene(S.scene).then(() => {
      if (S.mode !== 'route') return;
      try { if (scene) scene.resize(); } catch (e) { /* ignore */ }
      renderAll();
      syncScene({ route: true });
      if (focusStart) focusGuidance();
    }).catch(() => { /* сцена догрузится при следующем переходе */ });
  }
  if (focusStart) focusGuidance();
  return true;
}
function chooseCampusRouteItem(idx) {
  const lb = S.campus.routeLb;
  if (!lb || idx < 0 || idx >= lb.items.length) return;
  clearToast();
  const side = lb.side;
  const item = lb.items[idx];
  const input = campusRouteInput(side);
  closeCampusRouteListbox();
  if (!commitEndpointChoice(side, item)) { renderCampusRouteFields(); return; }
  if (side === 'to') S.destPicked = !!(S.dest && S.dest.id != null);
  if (input) input.blur();
  recompute({ keepStep: false });
  if (bothEndpointsChosen(S)) {
    activateRouteFromCampus();
    return;
  }
  if (S.mode === 'campus') { renderCampusRouteFields(); updateUrl(); }
}
function clearCampusRouteSide(side) {
  closeCampusRouteListbox();
  clearCampusRouteEndpoint(side);
  recompute({ keepStep: false });
  if (S.mode === 'route') {
    renderAll();
    syncScene({ route: true });
    updateUrl();
  } else {
    renderCampusRouteFields();
    updateUrl();
  }
  const input = campusRouteInput(side);
  if (input) input.focus();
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
  if (S.mode !== 'route') updateSheetSpace();
  applyCampusLayers();
}

/** Текущий шаг для свёрнутого листа: номер/всего + текст действия (заголовок и деталь). */
function currentStepInfo() {
  if (S.activeStep < 0) return null;
  const steps = activeSteps();
  if (!steps.length || S.activeStep >= steps.length) return null;
  const st = steps[S.activeStep] || {};
  const title = String(st.title || st.text || '').trim();
  let detail = String(st.detail || st.landmark || '').trim();
  // Дубли формата «A» → «B» после полного самодостаточного title не выводим в мобильном листе
  if (detail && /«[^»]*»\s*→\s*«[^»]*»/.test(detail)) detail = '';
  return { idx: S.activeStep, total: steps.length, title, detail };
}
/** Строка КПП для свёрнутого листа: «Вход: Портал · набережная Яузы» / «Выход: КПП № 2 · …». */
function sheetGateLine() {
  const gs = gateUiState();
  if (!gs) return '';
  const sideWord = gs.side === 'out' ? 'Выход' : 'Вход';
  const meta = gs.kind === 'explicit' ? null : gateUi.gateMeta(gs.selectedId);
  const title = gs.kind === 'explicit' ? gs.title : (meta ? meta.title : '');
  return title ? `${sideWord}: ${title}` : '';
}
/** На мобильном карта заканчивается выше нижнего листа: высота листа меняется — пины и стрелки не прячутся. */
function updateSheetSpace() {
  if (!ui.app) return;
  if (!isMobile() || S.mode !== 'route') { ui.app.style.removeProperty('--sheet-space'); return; }
  if (S.sheet !== 'collapsed') { ui.app.style.setProperty('--sheet-space', '128px'); return; }
  const h = Math.round((ui.panel && ui.panel.getBoundingClientRect().height) || 0);
  ui.app.style.setProperty('--sheet-space', `${Math.max(128, h + 8 + 12)}px`);
}
function renderSheet() {
  ui.app.dataset.sheet = isMobile() ? S.sheet : 'expanded';
  const st = $('#sheet-toggle');
  if (st) st.setAttribute('aria-expanded', String(S.sheet === 'expanded'));
  const routeEl = $('#sheet-route'), gateEl = $('#sheet-gate'), stepEl = $('#sheet-step'), subEl = $('#sheet-sub');
  const o = S.origin, d = S.dest;
  const stepInfo = currentStepInfo();
  if (routeEl) {
    if (stepInfo) {
      routeEl.textContent = `Шаг ${stepInfo.idx + 1} из ${stepInfo.total}`;
      routeEl.classList.add('is-step');
    } else {
      const routeTxt = (o || d) ? `${o ? refLabel(o) : '…'} → ${d ? refLabel(d) : '…'}`
        : (S.fromNotice || S.toNotice ? 'Нет плана этажа' : 'Выберите маршрут');
      routeEl.textContent = routeTxt;
      routeEl.classList.remove('is-step');
    }
  }
  if (stepEl) {
    if (stepInfo) {
      stepEl.hidden = false;
      stepEl.textContent = '';
      const t = document.createElement('span');
      t.className = 'st-step-title';
      // Точку добавляем только перед продолжением с заглавной; «от …» со строчной — без точки
      const needDot = !!(stepInfo.detail && !/[.!?…]$/.test(stepInfo.title) && /^[A-ZА-ЯЁ0-9«"(]/.test(stepInfo.detail));
      t.textContent = stepInfo.title + (needDot ? '.' : '');
      stepEl.appendChild(t);
      if (stepInfo.detail) {
        stepEl.appendChild(document.createTextNode(' '));
        const dd = document.createElement('span');
        dd.className = 'st-step-detail';
        dd.textContent = stepInfo.detail;
        stepEl.appendChild(dd);
      }
    } else { stepEl.hidden = true; stepEl.textContent = ''; }
  }
  if (gateEl) {
    const gl = stepInfo ? '' : sheetGateLine();
    if (gl) { gateEl.hidden = false; gateEl.textContent = gl; } else { gateEl.hidden = true; gateEl.textContent = ''; }
  }
  if (subEl) {
    if (stepInfo) subEl.textContent = '';
    else if (hasActiveRoute()) {
      const n = routeStepCount();
      subEl.textContent = `${n} ${plural(n, ['шаг', 'шага', 'шагов'])}`;
    } else if (S.fromNotice || S.toNotice) subEl.textContent = 'без маршрута';
    else subEl.textContent = 'выберите точки';
  }
  updateSheetSpace();
  const raf = typeof requestAnimationFrame === 'function' ? requestAnimationFrame : (fn) => setTimeout(fn, 16);
  raf(() => {
    updateSheetSpace();
    if (journeyMap && journeyStageActive()) { try { journeyMap.resize(); } catch (e) { /* ignore */ } }
    updateSingleGateMarker();
  });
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
  renderGate();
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

/** Невысокий телефон (≤740px): подсказку о пропуске УЛК ставим у верха прокручиваемой панели, перед формой. */
function passNoteToTopSlot() {
  try { return !!(window.matchMedia && window.matchMedia('(max-width: 760px) and (max-height: 740px)').matches); } catch (e) { return false; }
}
function setPanelPassNote(html) {
  if (!ui.passSlot) return;
  const next = html || '';
  if (ui.passSlot.innerHTML !== next) ui.passSlot.innerHTML = next;
  ui.passSlot.hidden = !next;
}

function renderSummary() {
  const fl = plan.floors[String(S.floor)];
  setPanelPassNote(''); // слот живёт только для подсказки о пропуске УЛК в раскрытом обзоре на невысоком телефоне
  if (S.jroute && !(S.route && S.route.ok) && (journeyActive() || S.jroute.status === 'none' || S.jroute.status === 'same')) {
    const jr = S.jroute;
    const via = S.via.length ? ` · через ${S.via.map(refLabel).join(', ')}` : '';
    if (journeyActive()) {
      const n = jr.steps.length;
      const chip = `${n} ${plural(n, ['шаг', 'шага', 'шагов'])}`;
      let html = `<div class="summary"><div class="summary-main">${esc(`${refLabel(S.origin)} → ${refLabel(S.dest)}${via}`)}</div><span class="summary-chip">${esc(chip)}</span></div>`;
      const ulkEntryPass = jr.status === 'ok'
        && (!jr.message || jr.message === 'Маршрут построен по размеченным переходам.')
        && hasUlkEntranceGuide({ jroute: jr, index: net.index });
      const overlapText = ulkEntryPass ? ULK_ENTRANCE_PASS_NOTE : (jr.message || '');
      const overlapHtml = `<div class="overlap-note${jr.status === 'partial' ? ' is-warn' : ''}">${icon(jr.status === 'partial' ? 'info' : 'route', '', 15)}<span>${esc(overlapText)}</span></div>`;
      if (ulkEntryPass && S.activeStep < 0 && passNoteToTopSlot() && ui.passSlot) {
        setPanelPassNote(overlapHtml); // один экземпляр текста: в слоте перед формой, не в summary
      } else {
        html += overlapHtml;
      }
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

const JSTEP_ICON = { walk: 'walk', street: 'walk', yard: 'walk', gate: 'door', stairs: 'stairs-up', lift: 'navigation', exit: 'external', guide: 'info', gap: 'info', stop: 'pin' };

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
  const saved = !!ref && S.favs.some((f) => sameFavAs(f, ref));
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
  return {
    from: refForUrl(S.origin), to: refForUrl(S.dest), via: S.via.map(refForUrl),
    gate: gateUi.normalizeGateId(S.gateId) || null,
  };
}
function sameFavAs(f, ref) {
  return !!f && !!ref && f.from === ref.from && f.to === ref.to
    && JSON.stringify(f.via || []) === JSON.stringify(ref.via || [])
    && (gateUi.normalizeGateId(f.gate) || null) === (gateUi.normalizeGateId(ref.gate) || null);
}

function toggleFav() {
  if (!hasActiveRoute()) return;
  const ref = favRef();
  if (!ref) return;
  const idx = S.favs.findIndex((f) => sameFavAs(f, ref));
  if (idx >= 0) {
    S.favs.splice(idx, 1);
    showToast('Маршрут убран из избранного');
  } else {
    const n = routeStepCount();
    const gateNote = ref.gate ? ` · ${gateUi.gateTitle(ref.gate)}` : '';
    const sub = journeyActive()
      ? `${n} ${plural(n, ['шаг', 'шага', 'шагов'])}${S.jroute.status === 'partial' ? ' · не полностью размечен' : ''}${S.via.length ? ' · через ' + S.via.map(refLabel).join(', ') : ''}${gateNote}`
      : `${core.routeSummary(S.route, plan)}${gateNote}`;
    S.favs.unshift({ from: ref.from, to: ref.to, via: ref.via, gate: ref.gate, label: `${refLabel(S.origin)} → ${refLabel(S.dest)}`, sub, ts: Date.now() });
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
  // выбранный КПП хранится в избранном; у явной проходной в концах маршрута список КПП не нужен
  S.gateId = gateUi.normalizeGateId(f.gate);
  if ([S.origin, S.dest].some((x) => isNet(x) && gateUi.isGateNode(x))) S.gateId = null;
  S.gateOpen = false;
  S.destPicked = !!(S.dest && S.dest.id != null && (isNet(S.dest) ? !(S.dest.uncertain || S.dest.floorOnly) : S.dest.routable !== false));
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

/** Ключ выбора на картах (2D/3D): сборный ГУК → group:guk, остальные с посадкой → ключ корпуса. */
function mapSelectionKey(it) {
  if (!it) return null;
  if (it.key === 'guk3' || (it.composite && it.group === 'guk')) return 'group:guk';
  if (it.site) return it.key;
  return null;
}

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
    const aid = Number(b.atlasId);
    // Комплекс ГУК — только 15/17/19/21/22; Сварочный (5), ИБМ (8) и другие не маркируем как ГУК.
    const isGuk = GUK_COMPLEX_IDS.has(aid) || b.group === 'guk';
    const isUlk = !isGuk && (aid === 20 || /^E1\b/i.test(blockFull));
    const cluster = isGuk ? 'guk' : isUlk ? 'ulk' : (['A', 'B', 'C', 'D', 'E', 'F', 'G'].includes(letter) ? letter : (b.cluster || 'atlas'));
    const lksCode = LKS_BUILDING_CODES[aid] || '';
    const siteCode = isGuk ? 'ГУК' : (lksCode || (isUlk ? 'УЛК' : blockCode));
    const disp = BUILDING_DISPLAY[aid] || null;
    const rank = isGuk ? GUK_ORDER.indexOf(aid) : (aid || 999);
    items.push({
      key: String(b.key), code: b.code || siteCode, block: cleanBlockLabel(blockFull || b.block || b.key, isGuk || isUlk),
      name: aid === 17 ? 'Клубный корпус · Дом физики' : (disp && disp.name ? disp.name : b.name),
      full: aid === 17 ? 'Клубный корпус · Дом физики' : (disp && disp.full ? disp.full : ((ab && ab.name) || b.full || b.name)), cluster, rank,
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
    const abIsGuk = GUK_COMPLEX_IDS.has(Number(ab.id));
    const abCode = LKS_BUILDING_CODES[Number(ab.id)] || bcode;
    items.push({
      key: `atlas:${ab.id}`, code: abCode, block: cleanBlockLabel(blk || bcode, abIsGuk),
      name: Number(ab.id) === 17 ? 'Клубный корпус · Дом физики' : ab.name, full: Number(ab.id) === 17 ? 'Клубный корпус · Дом физики' : ab.name, cluster: archive ? null : (['A', 'B', 'C', 'D', 'E', 'F', 'G'].includes(blett) ? blett : 'atlas'), site: null, atlas: ab, levels: ab.levels, unplaced: !archive, archive,
      address: ab.address || '', addressConfirmed: false, yandex: null, howTo: '', note: '', plan: null,
    });
  }
  atlas.items = items;
  atlas.byKey = new Map(items.map((it) => [it.key, it]));
  atlas.byLevel = new Map();
  items.forEach((it) => it.levels.forEach((l) => atlas.byLevel.set(l.id, { item: it, level: l })));
  atlas.totalLevels = items.reduce((sum, it) => sum + it.levels.length, 0);
  // Единый Главный корпус: сборные этажи из composites.json (число частей — по факту, без «секций»)
  if (composites.list.length) {
    const cname = compositeName();
    const summary = compositeSummaryText();
    const levels = composites.list.map((c) => ({ id: c.id, label: String(c.floor), composite: true, w: c.w, h: c.h }));
    const item = {
      key: 'guk3', code: 'ГУК', block: 'A1 ГУК', name: cname, full: 'Единый комплекс · собранные листы',
      cluster: 'guk', rank: -1, group: 'guk', site: null, atlas: { id: null, block: 'A1 ГУК', name: cname },
      levels, unplaced: false, archive: false, composite: true,
      address: '', addressConfirmed: false, yandex: null, howTo: '',
      note: summary
        ? `Собрано по проверенной привязке: ${summary}. Состав каждого этажа — в карточке этажа.`
        : 'Собранные листы комплекса. Состав каждого этажа — в карточке этажа.',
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
  // bottom 18: нижняя граница меток на 10 px выше кромки нижнего листа (карта на телефоне заходит под лист на 14 px)
  if (isMobile() || !r.width) return { top: 58, right: 8, bottom: 18, left: 8 };
  const panel = ui.campusPanel.hidden ? null : ui.campusPanel.getBoundingClientRect();
  let left = 16;
  if (panel && panel.width) left = Math.max(16, Math.round(panel.right - r.left + 14));
  return { top: 16, right: 148, bottom: 16, left };
}

function floorInsets() {
  const r = ui.floorRoot.getBoundingClientRect();
  if (isMobile() || !r.width) return { top: 58, right: 8, bottom: 18, left: 8 };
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
      theme: getTheme(),
      onSelect: (key) => selectCampusBuilding(key, { fromMap: true }),
      onGate: (id) => handleCampusGate(id),
      getEntrances: () => liveUlkEntrances(net.index),
      onEntrance: (id) => showNodeOnPlan(id),
      onViewChange: (v) => { S.campus.cam = { az: v.az, el: v.el, zoom: v.zoom, d: v.d }; scheduleUrl(); },
    });
    if (!c3d) { c3dFailed = true; return null; }
    c3d.setInsets(campusInsets());
    const c = S.campus;
    const initKey = mapSelectionKey(c.buildingKey ? atlas.byKey.get(c.buildingKey) : null);
    if (initKey) c3d.setSelected(initKey);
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
      onGate: (id) => handleCampusGate(id),
      getEntrances: () => liveUlkEntrances(net.index),
      onEntrance: (id) => showNodeOnPlan(id),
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
    const item = c.buildingKey ? atlas.byKey.get(c.buildingKey) : null;
    const mapKey = mapSelectionKey(item);
    c3d.setSelected(mapKey);
    const cam = c.cam;
    if (cam.az != null || cam.el != null || cam.zoom != null || cam.d != null) {
      c3d.setView({ az: cam.az != null ? cam.az : undefined, el: cam.el != null ? cam.el : undefined, zoom: cam.zoom != null ? cam.zoom : undefined, d: cam.d != null ? cam.d : undefined });
    } else if (mapKey) {
      // выбран ГУК (group:guk) или корпус — сразу фокус на нём, а не обзор/hero (иначе подписи КПП не видны)
      c3d._navEntered = true;
      c3d.focusBuilding(mapKey, { instant: initial });
    } else if (!c3d._navEntered) {
      c3d._navEntered = true;
      if (typeof c3d.heroView === 'function') c3d.heroView({ instant: true }); else c3d.overview({ instant: true });
    }
  } else {
    campus.setInsets(campusInsets());
    campus.resize();
    const item = c.buildingKey ? atlas.byKey.get(c.buildingKey) : null;
    const mapKey = mapSelectionKey(item);
    if (mapKey === 'group:guk') {
      campus.overview(null);
      campus.selectBuilding('group:guk', { focus: true, animate: !initial });
    } else {
      const selKey = item && !item.archive && !item.unplaced && mapKey ? mapKey : null;
      campus.overview(selKey);
    }
  }
  renderCampusPanel();
  updateCampusControls();
  resetCampusBodyScroll();
}

async function switchMode(mode) {
  if (mode === S.mode) return;
  closePopovers();
  closeListbox();
  closeCampusListbox();
  closeCampusRouteListbox({ revert: true });
  if (mode !== 'campus') clearFloorOnlyNote();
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
  clearToast();
  closeCampusRouteListbox({ revert: true });
  campusActionSeq++;
  if (String(key).startsWith('group:')) {
    const g = String(key).slice(6).toLowerCase();
    // Группа ГУК с карт ведёт строго на карточку сборного комплекса guk3, а не на первый корпус
    if (g === 'guk' && atlas.byKey.has('guk3')) key = 'guk3';
    else {
      const cand = atlas.items.find((x) => x.group && String(x.group).toLowerCase() === g);
      if (!cand) return;
      key = cand.key;
    }
  }
  const it = atlas.byKey.get(key);
  if (!it) return;
  if (S.campus.view === 'floor') closeFloor({ silent: true });
  clearFloorOnlyNote();
  S.campus.buildingKey = key;
  S.campus.levelId = null;
  S.campus.view = 'map';
  // новый выбор — камера следует за выбранным объектом (в т.ч. после переключения 2D/3D)
  S.campus.cam = { az: null, el: null, zoom: null, d: null };
  campusNotice = null;
  const mapKey = mapSelectionKey(it);
  applyCampusLayers();
  if (c3d && !ui.campus3dRoot.hidden) {
    if (mapKey) {
      // Для guk3 (it.site == null) — штатные команды группы ГУК: подсветка, фокус и три таблички КПП
      c3d.setSelected(mapKey);
      if (focus) c3d.focusBuilding(mapKey, {});
    } else {
      c3d.setSelected(null);
      if (it.archive) showToast('Архив: здание снесено — на действующую карту не выносится');
      else showToast('Корпус есть в атласе этажей; посадка на 3D-карту ещё не передана');
    }
  } else if (campus && !ui.campusRoot.hidden) {
    if (mapKey) {
      campus.overview(null);
      campus.selectBuilding(mapKey, { focus, animate: true });
    }
  }
  renderCampusPanel();
  updateCampusControls();
  updateUrl();
  resetCampusBodyScroll();
}

/** Верх карточки/каталога при новом выборе: прокрутка #campus-panel-body не должна прятать карточку. */
function resetCampusBodyScroll() {
  const body = $('#campus-panel-body');
  if (body) body.scrollTop = 0;
}

/** Возврат из карточки выбранного корпуса к каталогу (мобильная компактная шапка). */
function backToCampusCatalog() {
  if (S.campus.view === 'floor') closeFloor({ silent: true });
  clearToast();
  closeCampusRouteListbox({ revert: true });
  closeCampusListbox();
  clearFloorOnlyNote();
  campusActionSeq++;
  campusNotice = null;
  S.campus.buildingKey = null;
  S.campus.levelId = null;
  S.campus.view = 'map';
  S.campus.cam = { az: null, el: null, zoom: null, d: null };
  applyCampusLayers();
  if (c3d && !ui.campus3dRoot.hidden) {
    try { c3d.setSelected(null); c3d.overview({ instant: reducedMotion() }); } catch (e) { /* ignore */ }
  }
  if (campus && !ui.campusRoot.hidden) {
    try { campus.setInsets(campusInsets()); campus.resize(); campus.overview(null); } catch (e) { /* ignore */ }
  }
  renderCampusPanel();
  updateCampusControls();
  updateUrl();
  resetCampusBodyScroll();
}

/** Из карточки корпуса на телефоне: открыть «Маршрут» и дать доступ к полю ввода. */
async function openRouteInputFromCampus() {
  closeCampusRouteListbox({ revert: true });
  await switchMode('route');
  if (S.mode !== 'route') return;
  // на телефоне свёрнутый лист скрывает поля — раскрываем перед фокусом
  if (isMobile() && S.sheet !== 'expanded') { S.sheet = 'expanded'; renderSheet(); }
  const target = (!S.origin && !S.fromText) ? ui.inputFrom : ((!S.dest && !S.toText) ? ui.inputTo : ui.inputFrom);
  if (target) {
    try { target.focus({ preventScroll: true }); } catch (e) { try { target.focus(); } catch (e2) { /* ignore */ } }
  }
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
    return `<button class="level-chip${active ? ' is-active' : ''}" type="button" data-level="${l.id}" aria-pressed="${active}" title="Уровень ${l.id}${it.block ? ' · корпус ' + esc(it.block) : ''}">${esc(l.label)}${dup ? ` <span class="lvl-id">${l.id}</span>` : ''}</button>`;
  }).join('')}</div>`;
}

/** УЛК: два входа из живого индекса (getEntrances-контракт) перед уровнями; без данных блок не выдумываем. */
function ulkEntrancesBlockHtml(it, floorMode) {
  if (floorMode || !it) return '';
  const isUlk = it.group === 'ulk' || Number(it.atlas && it.atlas.id) === 20 || Number(it.site && it.site.atlasId) === 20;
  if (!isUlk) return '';
  const list = liveUlkEntrances(net.index);
  if (!list.length) return '';
  const buttons = list.map((e) => {
    const full = ulkEntranceFull(e.id) || `УЛК · ${e.text}`;
    return `<button class="level-chip ulk-entrance-chip" type="button" data-ulk-entrance="${esc(e.id)}" aria-label="${esc(full)}" title="${esc(full)}">${icon('door', '', 15)}${esc(e.text)}</button>`;
  }).join('');
  return `<div class="cc-label">Входы</div><div class="level-chips ulk-entrance-chips">${buttons}</div><div class="cc-note ulk-entrance-note">Нужен пропуск. Уточните, открыт ли вход.</div>`;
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
  // ГУК — единый комплекс: компактный блок «Входы» из трёх кнопок (выбор КПП как старта маршрута).
  const gukEntrances = (it.composite || it.group === 'guk') && !floorMode
    ? `<div class="cc-label">Входы</div><div class="level-chips gate-chips">${gateUi.GATE_IDS.map((g) => { const m = gateUi.gateMeta(g); return `<button class="level-chip gate-chip" type="button" data-gate="${esc(g)}" title="${esc(`${m.title} · ${m.landmark}`)}">${icon('door', '', 15)}${esc(m.short)}</button>`; }).join('')}</div>`
    : '';
  const ulkEntrances = ulkEntrancesBlockHtml(it, floorMode);
  return `<div class="campus-card${it.archive ? ' is-archive' : ''}${it.composite ? ' is-composite' : ''}">
    <div class="cc-head"><span class="cc-code${it.archive ? ' is-archive' : ''}">${esc(it.code)}</span><div><div class="cc-title">${esc(it.name)}${it.archive ? ' <span class="lb-badge warn">Архив</span>' : ''}</div>${it.full && it.full !== it.name ? `<div class="cc-full">${esc(it.full)}</div>` : ''}</div></div>
    ${archiveNote}
    ${it.key === 'atlas:17' ? `<div class="cc-note">Между Северным крылом и Слободским дворцом. Ориентир на втором этаже — круглый холл рядом с 249.3–249.6.</div>` : ''}
    ${it.archive || it.composite ? '' : addr}
    ${it.archive ? '' : how}
    ${gukEntrances}
    ${ulkEntrances}
    ${!floorMode ? levelsBlock : ''}
    ${it.note && (it.plan === 'guk' || it.composite) ? `<div class="cc-note">${esc(it.note)}</div>` : ''}
    ${!floorMode ? `<div class="cc-actions">${routeBtn}${it.archive ? '' : `<button class="cc-btn soft" type="button" data-bld-route="from" data-bid-route="${esc(it.key)}">Отсюда</button><button class="cc-btn soft" type="button" data-bld-route="to" data-bid-route="${esc(it.key)}">Сюда</button>`}${it.archive ? '' : yandex}${it.plan === 'guk' ? official : ''}</div>` : ''}
  </div>`;
}

function renderCampusPanel() {
  const c = S.campus;
  const items = atlas.items;
  const selectedItem = c.view === 'map' && c.buildingKey ? (atlas.byKey.get(c.buildingKey) || null) : null;
  if (ui.campusPanel) {
    ui.campusPanel.dataset.view = c.view;
    ui.campusPanel.classList.toggle('has-selection', !!selectedItem);
  }
  if (ui.campusSelectedName) {
    ui.campusSelectedName.textContent = selectedItem ? (selectedItem.name || selectedItem.code || '') : '';
    ui.campusSelectedName.title = selectedItem
      ? [...new Set([selectedItem.code, selectedItem.name, selectedItem.full].filter(Boolean))].join(' · ')
      : '';
  }
  if (ui.campusSelected) {
    ui.campusSelected.setAttribute('aria-label', selectedItem
      ? `Выбранный корпус: ${selectedItem.name || selectedItem.code || ''}`
      : 'Выбранный корпус');
  }
  if (ui.campusRoute) ui.campusRoute.hidden = !campusRouteVisible(c.view);
  if (c.view === 'floor' && S.campus.routeLb) closeCampusRouteListbox();
  renderCampusRouteFields();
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
    const levelNum = Number(c.levelId);
    const comp = composites.byId.get(c.levelId);
    const sheetOf = composites.compBySheet.get(c.levelId);
    const singleSheetView = !(f.level && f.level.composite);
    const singleIs120 = !comp && isSchemeSheet(levelNum);
    const compHas120 = !!(comp && Array.isArray(comp.parts) && comp.parts.some((p) => isSchemeSheet(p.level)));
    // Ссылки листа 120: чертёж (SVG) — основной, PDF А1 для печати и архивное фото — только явными ссылками.
    const schemeLinks = `<div class="cc-links-row">
      <a class="cc-link" href="${esc(sheetPlanUrl(120))}" target="_blank" rel="noopener noreferrer" title="Открыть чертёж листа 120 (SVG) в новой вкладке">Чертёж ↗</a>
      <a class="cc-link" href="plans/120.pdf" target="_blank" rel="noopener noreferrer" aria-label="План южного крыла, 3 этаж, PDF для печати на А1" title="Открыть PDF плана южного крыла для печати на А1 в новой вкладке">PDF А1 ↗</a>
      <a class="cc-link" href="${esc(sheetArchivePhotoUrl(120))}" target="_blank" rel="noopener noreferrer" title="Открыть исходное фото листа 120 (архив) в новой вкладке">Исходное фото ↗</a>
    </div>`;
    const fullBtn = (singleSheetView && !isSchemeSheet(levelNum)) ? (f.fullOk === false
      ? `<button class="cc-btn soft" type="button" disabled title="Файл ${esc(fullScanUrl(c.levelId))} ещё не восстановлен в комплекте">Весь чертёж ↗</button>`
      : `<a class="cc-btn soft" href="${esc(fullScanUrl(c.levelId))}" target="_blank" rel="noopener noreferrer" title="Открыть оригинал листа целиком в новой вкладке браузера (масштаб — средствами браузера)">Весь чертёж ↗</a>`) : '';
    html += `<div class="floor-bar"><button class="cc-btn soft" type="button" data-close-floor>${icon('arrowLeft', '', 16)}К кампусу</button>
      <button class="cc-btn soft" type="button" data-bld-route="from" data-bid-route="${esc(it ? it.key : '')}">${icon('route', '', 16)}Отсюда</button>${fullBtn}</div>`;
    let compHtml = '';
    if (comp) {
      // «Весь этаж» + отдельные части из composites.json (число частей — по факту)
      const parts = Array.isArray(comp.parts) ? comp.parts : [];
      const lab = (lid) => (atlas.byLevel.get(lid) && atlas.byLevel.get(lid).level.label) || '';
      compHtml = `<div class="cc-label">Части этажа · отдельные листы</div><div class="level-chips comp-chips">
          <button class="level-chip is-active" type="button" aria-pressed="true" disabled>Весь этаж</button>
          ${parts.map((p) => {
            const t = partTitle(p);
            const l = lab(p.level);
            return `<button class="level-chip" type="button" data-level="${esc(String(p.level))}" title="Открыть отдельный лист: ${esc(t)}">${esc(t)}${l ? ` · ${esc(l)}` : ''}</button>`;
          }).join('')}
        </div>`;
      if (compHas120) {
        compHtml += `<div class="cc-label">Южное крыло</div>${schemeLinks}<div class="cc-note">${SCHEME120_LEGEND}</div>`;
      } else {
        compHtml += `<div class="cc-note">${esc(compNote(comp))}</div>`;
      }
    } else if (sheetOf && composites.byId.has(sheetOf.compositeId)) {
      const ccomp = composites.byId.get(sheetOf.compositeId);
      compHtml = `<div class="cc-label">Сборка</div><div class="level-chips comp-chips"><button class="level-chip" type="button" data-level="${sheetOf.compositeId}">Собрать весь этаж · ${esc(partsWord(compositePartCount(ccomp)))}</button></div>`;
    }
    const note4 = (comp && comp.floor === 4)
      ? `<div class="notice info comp-note" role="note"><span class="n-ic">${icon('info', '', 18)}</span><span><b>4 этаж</b><div class="n-note">437 — слева от центральной части, 431а — справа. 420 и 420ю не взаимозаменяемы. <button class="link-btn" type="button" data-open-route-420>Открыть маршрут 420 → 427ю</button></div></span></div>`
      : '';
    let planLegend = '';
    if (!f.loading && !f.error) {
      // «Номер на плане»: список именованных помещений листа (реальные id сети в value,
      // «Показать» вызывает floorViewer.showRoom). Работает и у 120, и у сборки 9103.
      const roomsForPick = f.manual
        ? ((floorViewer && floorViewer.getRooms && floorViewer.getRooms()) || []).slice().sort((a, b) => a.name.localeCompare(b.name, 'ru', { numeric: true }))
        : [];
      const roomOpts = roomsForPick.map((r) => `<option value="${esc(r.id)}">${esc(r.name)}</option>`).join('');
      const pickRow = roomsForPick.length
        ? `<div class="room-pick-row"><select class="room-pick" id="floor-room-pick" aria-label="Номер на плане">${roomOpts}</select><button class="cc-btn soft" type="button" data-show-room-pick>Показать</button></div>`
        : '';
      if (singleIs120) {
        planLegend = `<div class="cc-note">${SCHEME120_LEGEND}</div>
          ${pickRow}
          <div class="cc-note">Клик по номеру: «Отсюда» / «Сюда».</div>
          ${schemeLinks}`;
      } else if (compHas120) {
        // 9103: блок «Южное крыло» с легендой уже в compHtml; здесь только выбор номера, без повтора легенды.
        planLegend = `${pickRow}<div class="cc-note">Клик по номеру: «Отсюда» / «Сюда».</div>`;
      } else if (f.manual) {
        planLegend = `<div class="cc-label">Ручной макет</div>
          <div class="cc-note">Коридор — голубой, помещения — светлые, окна — голубые с подоконником, двери — охра. Клик по номеру: «Отсюда» / «Сюда».</div>
          ${pickRow}${f.netRooms ? `<div class="cc-note">На плане есть номера (${f.netRooms}) — клик по номеру: «Отсюда» / «Сюда».</div>` : ''}`;
      } else {
        planLegend = `<div class="cc-label">План с чертежа</div>`;
      }
    }
    if (it) {
      const floorTitle = it.composite
        ? `Главный корпус · ${f.level ? (comp ? `${comp.floor} этаж` : f.level.label + ' этаж') : ''}`
        : (singleIs120 ? 'Южное крыло · 3 этаж' : (f.level ? `${f.level.label} · ${it.name}` : it.name));
      const restored9102 = comp && Number(comp.id) === 9102
        ? `<div class="floor-restored-note" role="note">${icon('info', '', 15)}<span>Переходы у 219 и 247 восстановлены по схеме.</span></div>`
        : '';
      const fallbackNote = floorState.fallback
        ? `<div class="floor-inline-note" role="status">${icon('info', '', 15)}<span>WebGL недоступен — показан 2D-режим.</span></div>`
        : '';
      html += `<div class="campus-card floor-card">
        <div class="cc-head"><span class="cc-code${it.archive ? ' is-archive' : ''}">${esc(it.code)}</span><div><div class="cc-title">${esc(floorTitle)}${it.archive ? ' <span class="lb-badge warn">Архив</span>' : ''}</div>${it.composite && comp ? `<div class="cc-full">${esc(partsWordTitle(compositePartCount(comp)))} · собрано по проверенной привязке</div>` : (it.full && it.full !== it.name ? `<div class="cc-full">${esc(it.full)}</div>` : '')}</div></div>
        ${fallbackNote}
        ${restored9102}
        <div class="cc-label">Уровень · переключение</div>${levelChips(it, c.levelId)}
        ${compHtml}
        ${note4}
        ${planLegend}
        ${f.loading ? `<div class="floor-status" role="status">${icon('clock', '', 16)}Загрузка этажа…</div>` : ''}
        ${f.error ? `<div class="notice"><span class="n-ic">${icon('info', '', 18)}</span><span><b>Не удалось открыть этаж</b><div class="n-note">${esc(f.error.message || 'Ошибка загрузки')}</div><div class="n-extra">Файлы плана для этого уровня недоступны.</div></span></div>` : ''}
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
  if (it.block && it.block !== it.code) sub.push(it.block);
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
  const netItems = () => searchNet(q, 8).map((n) => ({ type: 'net', node: n }));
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
    return nodes.some((n) => n.kind === 'room' && !n.uncertain && netNodeLabels(n).includes(lab)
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
    if (ui.campusPanel) ui.campusPanel.classList.remove('is-search-open');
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
      <span class="lb-ico${gateUi.isGateNode(n) ? ' is-gate' : ''}">${icon(gateUi.isGateNode(n) ? 'door' : n.kind === 'building' ? 'building' : n.kind === 'poi' ? 'star' : 'door', '', 16)}</span>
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
        <span class="lb-sub">${esc([x.block || '', x.address].filter(Boolean).join(' · ') || 'Кампус МГТУ')}</span></span></li>`;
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
  // На телефоне список занимает панель целиком под полем (лишнее свёрнуто), на десктопе класс ни на что не влияет.
  if (ui.campusPanel) ui.campusPanel.classList.add('is-search-open');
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
  clearToast();
  campusActionSeq++;
  clearFloorOnlyNote();
  if (idx < netItems.length) {
    const n = netItems[idx].node;
    closeCampusListbox();
    ui.campusQ.blur();
    if (n.uncertain) { showToast('Номер не подтверждён'); return; }
    // КПП из поиска кампуса: сразу старт у выбранной проходной, финиш — в поле «Куда».
    if (gateUi.isGateNode(n)) { handleCampusGate(n.id); return; }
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
    S.destPicked = true;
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
      S.destPicked = true;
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
/** Номера/метки сети для листа: id, name=displayLabel||label (неуверенные — «?»), center, uncertain, inferred.
 *  Плюс выбираемые входы (только kind='entrance' с entranceSelectable:true) с короткой подписью. */
function netRoomsForSheet(sheetId) {
  if (!net.index) return [];
  const id = Number(sheetId);
  const out = [];
  for (const n of net.index.byId.values()) {
    if (Number(n.sheet) !== id) continue;
    const selectableEntrance = isSelectableEntranceNode(n);
    if (!selectableEntrance && !['room', 'poi'].includes(n.kind)) continue;
    if (n.floorOnly) continue; // ориентир этажа без точной координаты — точкой на плане не показываем
    const c = n.center || n.point;
    if (!Array.isArray(c) || !Number.isFinite(Number(c[0])) || !Number.isFinite(Number(c[1]))) continue;
    const uncertain = !!n.uncertain;
    const name = uncertain ? '?' : (selectableEntrance ? planLabelForNode(n) : String(n.displayLabel || n.label || '').trim());
    if (!name) continue;
    // Алиасы/варианты написания нужны collectLabels: у листа 120 id сети (l:22:/p:120:/poi:120:)
    // не совпадает с техническим nodeId полигона u:120:N, а имя комнаты точно совпадает с картой.
    const aliases = [];
    if (!selectableEntrance) {
      for (const v of [n.label, n.displayLabel, ...(Array.isArray(n.aliases) ? n.aliases : [])]) {
        const s = typeof v === 'string' ? v.trim() : '';
        if (s && s !== '?' && !aliases.includes(s)) aliases.push(s);
      }
    }
    out.push({ id: n.id, sheet: id, name, center: [Number(c[0]), Number(c[1])], uncertain, inferred: selectableEntrance ? false : !!n.inferred, ...(aliases.length ? { aliases } : {}) });
  }
  return out;
}
/** «Отсюда» / «Сюда» с номера/корпуса: сначала настоящий граф сети, потом старая схема ГУК; без выдуманных маршрутов. */
function applyRouteSide(side, entry) {
  if (!entry) return;
  clearToast();
  if (isNet(entry)) {
    if (entry.uncertain) { showToast('Номер не подтверждён'); return; }
    if (entry.floorOnly) { const p = floorOnlyPlaceText(entry); showToast(`«${refLabel(entry)}»${p ? ` — ${p}` : ''}. Точное место не подтверждено; маршрут к двери не ведётся.`); return; }
    if (gateUi.isGateNode(entry)) S.gateId = null;
  }
  const lab = refLabel(entry);
  const notice = isNet(entry) ? null : (entry.routable ? null : { kind: 'unroutable', entry });
  if (side === 'from') { S.origin = entry; S.fromText = lab; S.fromNotice = notice; }
  else { S.dest = entry; S.destPicked = true; S.toText = lab; S.toNotice = notice; }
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
  if (node.uncertain) { showToast('Номер не подтверждён'); return; }
  if (node.floorOnly) { const p = floorOnlyPlaceText(node); showToast(`«${refLabel(node)}»${p ? ` — ${p}` : ''}. Точное место не подтверждено; маршрут к двери не ведётся.`); return; }
  applyRouteSide(side, node);
}

function netBuildingNode(item) {
  if (!net.index || !item) return null;
  const nodes = [...net.index.byId.values()].filter((n) => !n.uncertain && !n.floorOnly && !gateUi.isGateNode(n));
  const itemBid = item.atlas && item.atlas.id != null ? Number(item.atlas.id) : (item.site && item.site.atlasId != null ? Number(item.site.atlasId) : null);
  // Клубный корпус · Дом физики (17): только собственный узел, не подменять ГУК/Высоткой.
  if (itemBid === 17 || item.key === 'atlas:17') {
    const own = nodes.filter((n) => Number(n.building) === 17 && (n.kind === 'poi' || n.kind === 'building'));
    own.sort((a, b) => (a.kind === 'poi' ? 0 : 1) - (b.kind === 'poi' ? 0 : 1) || String(a.id).localeCompare(String(b.id)));
    return own[0] || null;
  }
  const isGukGroup = !!(item.composite || item.group === 'guk' || (item.site && item.site.group === 'guk'));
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
  const exact = bNodes.find((n) => fitsBuilding(n) && netNodeLabels(n).includes(qn));
  if (exact) return exact;
  for (const n of searchNet(q, 8)) {
    if (!['building', 'poi'].includes(n.kind) || !fitsBuilding(n)) continue;
    if (netNodeLabels(n).includes(qn)) return n;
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

/** КПП из кампуса («Входы» или onGate(id) карты): старт у проходной, ранее выбранный действительный финиш сохраняем. */
async function handleCampusGate(id) {
  const gid = gateUi.normalizeGateId(id);
  const node = gid && net.index ? net.index.byId.get(gid) : null;
  if (!node) { showToast('Проходная пока не размечена в данных'); return; }
  clearToast();
  campusActionSeq++;
  closeCampusListbox();
  clearFloorOnlyNote();
  const destOk = !!(S.dest && S.dest.id != null && (isNet(S.dest) ? !(S.dest.uncertain || S.dest.floorOnly) : S.dest.routable !== false));
  // Не затираем только ранее выбранный пользователем (или из ссылки/избранного) действительный финиш.
  const keepDest = S.destPicked && destOk && !(isNet(S.dest) && S.dest.id === gid);
  if (c3d && typeof c3d.selectGate === 'function') { try { c3d.selectGate(gid); } catch (e) { /* ignore */ } }
  if (campus && typeof campus.selectGate === 'function') { try { campus.selectGate(gid); } catch (e) { /* ignore */ } }
  S.origin = node;
  S.fromText = refLabel(node);
  S.fromNotice = null;
  if (!keepDest) { S.dest = null; S.destPicked = false; S.toText = ''; S.toNotice = null; }
  S.via = S.via.filter((v) => !(v && v.id === gid));
  S.gateId = null;
  S.gateOpen = false;
  S.activeStep = -1;
  recompute({ keepStep: false });
  if (S.mode !== 'route') {
    await switchMode('route');
  } else {
    renderAll();
    syncScene({ route: true });
    updateUrl();
  }
  if (!keepDest) {
    // Даём сразу ввести финиш: раскрываем лист на мобильном и фокусируем «Куда».
    S.sheet = 'expanded';
    renderSheet();
    setTimeout(() => {
      if (ui.inputTo && S.mode === 'route') {
        ui.inputTo.focus({ preventScroll: true });
        if (!S.lb) openListbox('to');
      }
    }, 60);
  }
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

/** Граница части сборного листа: явная clip из composites.json, иначе прежние швы юг/высотка/север. */
function clipForCompositePart(p, XL, XR) {
  const c = p && p.clip;
  if (c && typeof c === 'object') {
    if (Array.isArray(c)) {
      const v = c.map(Number);
      if (v.length >= 4 && v.every(Number.isFinite)) return { x0: v[0], y0: v[1], x1: v[2], y1: v[3] };
    } else {
      const out = {};
      for (const k of ['x0', 'y0', 'x1', 'y1']) { const n = Number(c[k]); if (Number.isFinite(n)) out[k] = n; }
      if (Object.keys(out).length) return out;
    }
  }
  if (p.role === 'south') return { x1: XL };
  if (p.role === 'tower') return { x0: XL, x1: XR };
  if (p.role === 'north') return { x0: XR };
  return undefined;
}

async function openLevelById(levelId, { instant = false, floorOnlyId = null } = {}) {
  closeCampusRouteListbox();
  const found = atlas.byLevel.get(levelId);
  if (!found) {
    floorState = { loading: false, error: { code: 'NO_LEVEL', message: 'Этот этаж не найден в каталоге.' }, level: null, item: null };
    renderCampusPanel();
    return false;
  }
  // Любой новый лист/этаж убирает прежнюю справку floorOnly; сохраняем её только для текущего floorOnly-листа
  if (!floorOnlyId || !floorOnlyNote || floorOnlyNote.id !== floorOnlyId) floorOnlyNote = null;
  const c = S.campus;
  c.view = 'floor'; c.levelId = levelId; c.buildingKey = found.item.key;
  const token = ++floorLoadToken;
  if (floorAbort) { try { floorAbort.abort(); } catch (e) { /* noop */ } }
  floorAbort = new AbortController();
  const isCompositeLevel = !!(found.level.composite && composites.byId.has(levelId));
  floorState = { loading: true, error: null, level: found.level, item: found.item, fullOk: isCompositeLevel ? false : null, fallback: false };
  campusNotice = null;
  let loadOk = false;
  applyCampusLayers();
  showFloorNote(found.item, found.level, 'loading');
  renderCampusPanel();
  updateCampusControls();
  updateUrl();
  resetCampusBodyScroll();
  if (c3d) c3d.setSelected(found.item.site ? found.item.key : null);
  if (shouldProbeFullScan(levelId, isCompositeLevel)) {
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
      const compParts = Array.isArray(comp.parts) ? comp.parts : [];
      // геометрия и ручной разбор (если лист есть в /interiors/) — параллельно, лениво
      const geos = await Promise.all(compParts.map(async (p) => {
        const [g, inter] = await Promise.all([
          loadLevelGeometry(p.level, { signal: floorAbort.signal }),
          getInterior(p.level, floorAbort.signal),
        ]);
        return { p, g, inter };
      }));
      if (token !== floorLoadToken) return false;
      const towerPart = compParts.find((pp) => pp.role === 'tower') || compParts[0] || { offset: [0, 0] };
      const tOff = Array.isArray(towerPart.offset) ? towerPart.offset : [0, 0];
      const XL = tOff[0] + (composites.anchors.left ? composites.anchors.left[0] : 102);
      const XR = tOff[0] + (composites.anchors.right ? composites.anchors.right[0] : 3184);
      const parts = geos.map(({ p, g, inter }) => {
        const meta = atlas.byLevel.get(p.level);
        const pw = g.w || (meta && meta.level && meta.level.w) || 0;
        const ph = g.h || (meta && meta.level && meta.level.h) || 0;
        if (!pw || !ph) throw new AtlasError('BAD_LEVEL', `У листа ${p.level} не указаны размеры (w, h)`);
        const clip = clipForCompositePart(p, XL, XR);
        const off = Array.isArray(p.offset) ? p.offset : [0, 0];
        if (inter) manualSheets.push(p.level);
        const nr = netRoomsForSheet(p.level);
        netRoomCount += nr.filter((r) => !r.uncertain).length; // «?» — не «номера на плане»
        return {
          w: pw, h: ph, walls: g.walls, slabs: g.slabs, imageUrl: sheetImageUrl(p.level, Number(comp.id)),
          offset: [off[0], off[1]], scale: Number.isFinite(Number(p.scale)) ? Number(p.scale) : 1,
          rotate: Number.isFinite(Number(p.rotate)) ? Number(p.rotate) : 0, // градусы по часовой: 0/90/180/270
          clip, interior: inter || undefined, netRooms: nr,
        };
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
      netRoomCount += nr.filter((r) => !r.uncertain).length; // «?» — не «номера на плане»
      res = await floorViewer.loadLevel({ id: found.level.id, label: found.level.label, w, h, walls: geo.walls, slabs: geo.slabs, imageUrl: sheetImageUrl(levelId), interior: inter || undefined, netRooms: nr });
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
    floorState.fallback = !!fb; // сообщение о 2D-режиме показываем в карточке, не поверх плана и controls
    const foText = (floorOnlyNote && floorOnlyNote.kind === 'sheet' && floorOnlyNote.levelId === levelId) ? floorOnlyNote.text : '';
    showFloorNote(found.item, found.level, 'ok', foText);
    if (foText && ui.floorNote) {
      ui.floorNote.classList.add('is-flooronly');
      ui.floorNote.dataset.floorOnly = floorOnlyNote ? floorOnlyNote.id : '';
    }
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
  floorOnlyNote = null;
  applyCampusLayers();
  if (!silent) {
    const c = S.campus;
    const it = c.buildingKey ? atlas.byKey.get(c.buildingKey) : null;
    const mapKey = mapSelectionKey(it); // для сборного guk3 — group:guk (фокус ГУК и три таблички КПП)
    if (mapKey) {
      S.campus.cam = { az: null, el: null, zoom: null, d: null };
      if (c3d && !ui.campus3dRoot.hidden) {
        c3d.setSelected(mapKey);
        c3d.focusBuilding(mapKey, {});
      } else if (campus && !ui.campusRoot.hidden) {
        campus.overview(null);
        campus.selectBuilding(mapKey, { focus: true, animate: true });
      }
    }
    renderCampusPanel();
    updateCampusControls();
    updateUrl();
    resetCampusBodyScroll();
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

/** Прокрутить панель (#panel-body, не страницу и не фокус) к активному шагу на десктопе. */
function revealActiveStep({ instant = false, onlyFar = false } = {}) {
  if (isMobile() || S.mode !== 'route') return false;
  const body = ui.panel && ui.panel.querySelector('.panel-body');
  const el = ui.stepsSlot && ui.stepsSlot.querySelector('.step.is-active');
  if (!body || !el) return false;
  const br = body.getBoundingClientRect();
  const er = el.getBoundingClientRect();
  if (!br.height || !er.height) return false;
  const fullyVisible = er.top >= br.top + 4 && er.bottom <= br.bottom - 4;
  if (fullyVisible) return false;
  // при первичном/popstate рендере не дёргаем панель, если шаг лишь частично у края — только если он далеко за краем
  if (onlyFar) {
    const farBelow = er.top >= br.bottom - 8;
    const farAbove = er.bottom <= br.top + 8;
    if (!farBelow && !farAbove) return false;
  }
  const pad = 12;
  const max = Math.max(0, body.scrollHeight - body.clientHeight);
  const target = Math.max(0, Math.min(max, body.scrollTop + (er.top - br.top) - pad));
  if (Math.abs(target - body.scrollTop) <= 1) return false;
  const behavior = (instant || reducedMotion()) ? 'auto' : 'smooth';
  try { body.scrollTo({ top: target, behavior }); } catch (e) { body.scrollTop = target; }
  return true;
}
/** После первичного/popstate рендера и расчёта размеров раскрытой панели: мгновенно показать активный шаг. */
function scheduleRevealActiveStep({ onlyFar = true } = {}) {
  if (isMobile() || S.mode !== 'route') return;
  const run = () => { if (!isMobile() && S.mode === 'route') revealActiveStep({ instant: true, onlyFar }); };
  const raf = typeof requestAnimationFrame === 'function' ? requestAnimationFrame : (fn) => setTimeout(fn, 16);
  raf(() => raf(() => {
    run();
    try {
      if (document.fonts && document.fonts.ready && typeof document.fonts.ready.then === 'function') {
        document.fonts.ready.then(() => run());
      }
    } catch (e) { /* ignore */ }
  }));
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
  // На десктопе активный шаг остаётся видимым; при reduced-motion — сразу, без плавной прокрутки
  revealActiveStep({ instant: instant || reducedMotion(), onlyFar: false });
  focusGuidance();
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
  revealActiveStep({ instant: reducedMotion(), onlyFar: false });
  focusGuidance();
}
function finishNav() {
  if (!hasActiveRoute()) return;
  S.activeStep = -1;
  renderAll();
  syncScene({ route: true });
  updateUrl();
  focusGuidance();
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
  clearToast();
  closeCampusRouteListbox({ revert: true });
  [S.origin, S.dest] = [S.dest, S.origin];
  [S.fromText, S.toText] = [S.toText, S.fromText];
  [S.fromNotice, S.toNotice] = [S.toNotice, S.fromNotice];
  S.destPicked = !!(S.dest && S.dest.id != null);
  closeListbox();
  recompute({ keepStep: false });
  const autoCollapsed = collapseSheetForCompleteRouteOnMobile();
  renderAll();
  syncScene({ route: true });
  updateUrl();
  if (autoCollapsed) focusGuidance();
}

function clearSide(side) {
  if (side === 'from') { S.origin = null; S.fromText = ''; S.fromNotice = null; }
  else { S.dest = null; S.destPicked = false; S.toText = ''; S.toNotice = null; }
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
    scheduleSingleGateMarker();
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

function popoverTrigger(id) {
  if (id === '#popover-fav') return $('#btn-fav');
  if (id === '#popover-help') return $('#btn-help');
  return null;
}
function togglePopover(id, btn) {
  const pop = $(id);
  const willOpen = pop.hidden;
  closePopovers();
  if (willOpen) {
    if (id === '#popover-fav') renderFavPopover();
    pop.hidden = false;
    if (btn) btn.setAttribute('aria-expanded', 'true');
    const first = pop.querySelector('button, a');
    if (first) first.focus({ preventScroll: true });
  }
}
/** Закрыть поповеры. restoreFocus — только для явного закрытия открытой «Справки»/«Избранного» (Esc, крестик):
 *  возвращает фокус на нажатую кнопку (#btn-help / #btn-fav). Клик мимо и переключение на другой поповер фокус не трогают. */
function closePopovers({ restoreFocus = false } = {}) {
  let returnTo = null;
  if (restoreFocus) {
    for (const id of ['#popover-fav', '#popover-help']) {
      const p = $(id);
      if (p && !p.hidden) { returnTo = popoverTrigger(id); break; }
    }
  }
  ['#popover-fav', '#popover-help', '#building-menu'].forEach((sel) => { const p = $(sel); if (p) p.hidden = true; });
  $('#btn-fav').setAttribute('aria-expanded', 'false');
  $('#btn-help').setAttribute('aria-expanded', 'false');
  $('#btn-building').setAttribute('aria-expanded', 'false');
  if (returnTo && typeof returnTo.focus === 'function') returnTo.focus({ preventScroll: true });
}

function hidePanelToast(host) {
  if (!host) return;
  host.classList.remove('is-visible');
  host.hidden = true;
  host.textContent = '';
}
function showToast(text, ms = 2300) {
  const t = $('#toast');
  // На телефоне сообщение показываем внутри активной карточки, а не поверх полей/controls и карты.
  const host = isMobile() ? (S.mode === 'campus' ? ui.campusToast : ui.routeToast) : null;
  if (toastTimer) { clearTimeout(toastTimer); toastTimer = null; }
  if (t) { t.classList.remove('is-visible'); t.textContent = ''; }
  if (host) {
    hidePanelToast(ui.campusToast === host ? ui.routeToast : ui.campusToast);
    host.textContent = text;
    host.hidden = false;
    host.classList.add('is-visible');
    toastTimer = setTimeout(() => { toastTimer = null; hidePanelToast(host); }, ms);
    return;
  }
  hidePanelToast(ui.campusToast);
  hidePanelToast(ui.routeToast);
  if (!t) return;
  t.textContent = text;
  t.classList.add('is-visible');
  toastTimer = setTimeout(() => { toastTimer = null; t.classList.remove('is-visible'); t.textContent = ''; }, ms);
}
/** Убрать оставшийся старый toast при выборе новой точки (чтобы текст прежнего выбора не висел 2–3 с). */
function clearToast() {
  if (toastTimer) { clearTimeout(toastTimer); toastTimer = null; }
  const t = $('#toast');
  if (t) { t.classList.remove('is-visible'); t.textContent = ''; }
  hidePanelToast(ui.campusToast);
  hidePanelToast(ui.routeToast);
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
    if (!e.target.closest('#campus-route')) closeCampusRouteListbox({ revert: true });
    if (!e.target.closest('#gate-slot') && S.gateOpen) { S.gateOpen = false; renderGate(); }
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (S.lb) { closeListbox(); if (document.activeElement && document.activeElement.blur) document.activeElement.blur(); }
      if (S.campus.lb) { closeCampusListbox(); if (document.activeElement && document.activeElement.blur) document.activeElement.blur(); }
      if (S.campus.routeLb) { closeCampusRouteListbox({ revert: true }); if (document.activeElement && document.activeElement.blur) document.activeElement.blur(); }
      if (S.gateOpen) {
        S.gateOpen = false;
        renderGate();
        const gb = $('#gate-toggle');
        if (gb) gb.focus({ preventScroll: true });
      }
      closePopovers({ restoreFocus: true });
    }
  });
  // Карточка КПП: раскрытие radio-списка, выбор (сразу пересчёт и закрытие), клик по выбранному пункту.
  if (ui.gateSlot) {
    ui.gateSlot.addEventListener('click', (e) => {
      const toggle = e.target.closest('#gate-toggle');
      if (toggle) {
        e.stopPropagation(); // перерисовка заменяет кнопку: не даём document.click принять её за клик «мимо»
        S.gateOpen = !S.gateOpen;
        renderGate();
        const btn = $('#gate-toggle');
        if (btn) btn.focus({ preventScroll: true });
        if (S.gateOpen) revealGateList();
        return;
      }
      const opt = e.target.closest('.gate-opt');
      if (opt && S.gateOpen) {
        const inp = opt.querySelector('.gate-radio');
        const gs = gateUiState();
        const curVal = gs && gs.kind === 'select' ? (gs.isAuto ? '' : gs.selectedId) : null;
        if (inp && curVal != null && inp.value === curVal) {
          // повторный клик по уже выбранному пункту — просто закрываем список
          S.gateOpen = false;
          renderGate();
          const btn = $('#gate-toggle');
          if (btn) btn.focus({ preventScroll: true });
        }
      }
    });
    ui.gateSlot.addEventListener('change', (e) => {
      const radio = e.target.closest('.gate-radio');
      if (!radio) return;
      applyGateChoice(radio.value);
    });
    // Стрелки обходят все пункты radio-списка, не закрывая его и не меняя выбор до явного Enter/Space/клика.
    ui.gateSlot.addEventListener('keydown', (e) => {
      if (!S.gateOpen) return;
      const radios = Array.from(ui.gateSlot.querySelectorAll('.gate-radio'));
      if (!radios.length) return;
      const tgt = e.target;
      if (tgt && tgt.classList && tgt.classList.contains('gate-radio')) {
        const i = radios.indexOf(tgt);
        if (i < 0) return;
        if (e.key === 'ArrowDown' || e.key === 'ArrowRight') { e.preventDefault(); e.stopPropagation(); radios[(i + 1) % radios.length].focus(); }
        else if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') { e.preventDefault(); e.stopPropagation(); radios[(i - 1 + radios.length) % radios.length].focus(); }
        else if (e.key === 'Home') { e.preventDefault(); e.stopPropagation(); radios[0].focus(); }
        else if (e.key === 'End') { e.preventDefault(); e.stopPropagation(); radios[radios.length - 1].focus(); }
        else if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); applyGateChoice(tgt.value); }
        return;
      }
      if (tgt && tgt.id === 'gate-toggle' && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
        e.preventDefault(); e.stopPropagation();
        const cur = radios.find((r) => r.checked) || radios[0];
        if (cur) cur.focus();
      }
    });
  }
  $('#popover-fav').addEventListener('click', (e) => {
    const del = e.target.closest('[data-favdel]');
    if (del) { S.favs.splice(Number(del.dataset.favdel), 1); saveFavs(); renderFavPopover(); renderSaveButton(); return; }
    const open = e.target.closest('[data-fav]');
    if (open) { openFavorite(Number(open.dataset.fav)); return; }
    if (e.target.closest('[data-close-pop]')) closePopovers({ restoreFocus: true });
  });
  $('#popover-help').addEventListener('click', (e) => { if (e.target.closest('[data-close-pop]')) closePopovers({ restoreFocus: true }); });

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
      positionListbox();
      setTimeout(() => { if (isMobile()) input.scrollIntoView({ block: 'nearest' }); positionListbox(); }, 200);
      setTimeout(positionListbox, 260);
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
  if (pb) {
    pb.addEventListener('scroll', () => positionListbox(), { passive: true });
    pb.addEventListener('click', (e) => {
      const b = e.target.closest('[data-show-on-plan]');
      if (b) { e.preventDefault(); showNodeOnPlan(b.dataset.showOnPlan); }
    });
  }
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
    if (journeyStageActive() && journeyMap && typeof journeyMap.zoomBy === 'function') { journeyMap.zoomBy(1.3); scheduleSingleGateMarker(); return; }
    if (scene) scene.zoomBy(1.3);
  });
  $('#btn-zoom-out').addEventListener('click', () => {
    if (journeyStageActive() && journeyMap && typeof journeyMap.zoomBy === 'function') { journeyMap.zoomBy(0.77); scheduleSingleGateMarker(); return; }
    if (scene) scene.zoomBy(0.77);
  });
  $('#btn-fit').addEventListener('click', sceneFit);
  // одиночная метка КПП следует за панорамированием/масштабом карты пути
  if (ui.journeyRoot) {
    ['pointermove', 'pointerup', 'pointercancel', 'wheel', 'dblclick', 'touchmove'].forEach((ev) => {
      ui.journeyRoot.addEventListener(ev, () => scheduleSingleGateMarker(), { passive: true });
    });
  }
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
  if (ui.campusBack) ui.campusBack.addEventListener('click', backToCampusCatalog);
  if (ui.campusSelectedRoute) ui.campusSelectedRoute.addEventListener('click', openRouteInputFromCampus);
  $('#c-zoom-in').addEventListener('click', () => campusZoom(1.3));
  $('#c-zoom-out').addEventListener('click', () => campusZoom(0.77));
  $('#c-fit').addEventListener('click', campusFit);
  $('#c-rot-l').addEventListener('click', () => campusRotate(-30));
  $('#c-rot-r').addEventListener('click', () => campusRotate(30));
  $$('.seg[data-cview]').forEach((b) => b.addEventListener('click', () => setCampusView(b.dataset.cview)));

  // пара «Откуда / Куда» в карточке кампуса: тот же unifiedItems, combobox, выбор в любом порядке
  [['from', ui.campusFrom], ['to', ui.campusTo]].forEach(([side, input]) => {
    if (!input) return;
    input.addEventListener('focus', () => { openCampusRouteListbox(side); });
    input.addEventListener('input', () => {
      const wasFilled = campusRouteSideFilled(side);
      if (!input.value.trim() && wasFilled) {
        clearCampusRouteEndpoint(side);
        recompute({ keepStep: false });
        if (S.mode === 'campus') updateUrl();
      }
      syncCampusRouteField(side);
      openCampusRouteListbox(side);
    });
    input.addEventListener('keydown', (e) => {
      let cur = S.campus.routeLb && S.campus.routeLb.side === side ? S.campus.routeLb : null;
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        if (!cur) { openCampusRouteListbox(side); return; }
        if (!cur.items.length) return;
        const d = e.key === 'ArrowDown' ? 1 : -1;
        cur.active = (cur.active + d + cur.items.length) % cur.items.length;
        renderCampusRouteListbox();
      } else if (e.key === 'Enter') {
        e.preventDefault();
        if (!cur) { openCampusRouteListbox(side); cur = S.campus.routeLb; }
        if (cur && cur.active >= 0) chooseCampusRouteItem(cur.active);
        else if (cur && cur.items.length) chooseCampusRouteItem(0);
      } else if (e.key === 'Escape') {
        e.preventDefault(); e.stopPropagation();
        closeCampusRouteListbox({ revert: true });
        input.blur();
      } else if (e.key === 'Tab') {
        closeCampusRouteListbox({ revert: true });
      }
    });
    input.addEventListener('blur', () => {
      setTimeout(() => {
        if (S.campus.routeLb && S.campus.routeLb.side === side && document.activeElement !== input && !ui.campusRouteListbox.matches(':hover')) {
          closeCampusRouteListbox({ revert: true });
        }
      }, 140);
    });
  });
  $$('.campus-route-clear').forEach((b) => b.addEventListener('click', (e) => { e.preventDefault(); clearCampusRouteSide(b.dataset.side); }));
  if (ui.campusSwap) ui.campusSwap.addEventListener('click', swapSides);
  if (ui.campusRouteListbox) {
    ui.campusRouteListbox.addEventListener('mousedown', (e) => e.preventDefault());
    ui.campusRouteListbox.addEventListener('click', (e) => {
      const li = e.target.closest('[data-idx]');
      if (li) chooseCampusRouteItem(Number(li.dataset.idx));
    });
  }

  ui.campusQ.addEventListener('focus', () => { openCampusSearch(); });
  ui.campusQ.addEventListener('input', () => {
    S.campus.q = ui.campusQ.value;
    if (ui.campusQCear) ui.campusQCear.hidden = !ui.campusQ.value.trim();
    if (!ui.campusQ.value.trim()) clearFloorOnlyNote(); // очистка строки поиска убирает справку floorOnly
    openCampusSearch();
  });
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
    clearFloorOnlyNote(); // очистка поиска убирает справку floorOnly
    $('#campus-q-clear').hidden = true; ui.campusQ.focus();
  });
  $('#campus-panel-body').addEventListener('click', (e) => {
    const gateBtn = e.target.closest('[data-gate]');
    if (gateBtn) { e.preventDefault(); handleCampusGate(gateBtn.dataset.gate); return; }
    const ulkEntrance = e.target.closest('[data-ulk-entrance]');
    if (ulkEntrance) { e.preventDefault(); showNodeOnPlan(ulkEntrance.dataset.ulkEntrance); return; }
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
      if (!isMobile()) {
        ui.app.style.removeProperty('--kb');
        ui.app.classList.remove('is-kb-open');
        positionListbox();
        return;
      }
      const kb = Math.max(0, window.innerHeight - vv.height - vv.offsetTop);
      ui.app.style.setProperty('--kb', `${Math.round(kb)}px`);
      ui.app.classList.toggle('is-kb-open', kb > 8);
      positionListbox();
    };
    vv.addEventListener('resize', onVv);
    vv.addEventListener('scroll', onVv);
    window.addEventListener('resize', onVv);
  }
  window.addEventListener('resize', () => {
    if (!isMobile() && S.sheet === 'collapsed') renderSheet();
    if (isMobile()) renderSheet(); // не закрываем лист повторно при resize (состояние S.sheet — за пользователем)
    if (journeyMap) { try { if (typeof journeyMap.setInsets === 'function') journeyMap.setInsets(sceneInsets()); journeyMap.resize(); } catch (e) { /* ignore */ } }
    scheduleSingleGateMarker();
    positionListbox();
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
  handleCampusGate, applyGateChoice, unifiedItems, gateUiState,
};

boot();
