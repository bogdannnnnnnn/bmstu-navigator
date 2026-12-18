// Правила пары «Откуда / Куда» на первой странице кампуса.
// Только состояние и подписи; поиск, узлы и маршруты остаются в unifiedItems/journey.js.

export const CAMPUS_ROUTE_TITLE = 'Маршрут по кампусу';
export const CAMPUS_ROUTE_PLACEHOLDER = 'кабинет или корпус';
export const ULK_ENTRANCE_PASS_NOTE = 'Для входа в УЛК нужен пропуск. Уточните, открыт ли вход.';

/** В карточке каталога/карты пара видна, на карточке этажа — нет (не перекрывает её). */
export function campusRouteVisible(view) {
  return view !== 'floor';
}

/** Сторона считается выбранной только после явного выбора подсказки (текст или decoded-оповещение). */
export function endpointChosen(text, notice) {
  return !!(String(text == null ? '' : text).trim() || notice);
}

export function bothEndpointsChosen({ fromText, toText, fromNotice, toNotice } = {}) {
  return endpointChosen(fromText, fromNotice) && endpointChosen(toText, toNotice);
}

/** Шаги внешнего участка или предупреждения: такой маршрут не сворачиваем на первом экране. */
export const EXTERNAL_OR_WARNING_STEP_KINDS = Object.freeze(['stop', 'street', 'yard', 'gate', 'exit', 'gap']);

/** Реальный узел индекса по id или объекту узла (без доверия тексту шага). */
function resolveIndexNode(index, nodeOrId) {
  const byId = index && index.byId instanceof Map ? index.byId : null;
  if (!byId || nodeOrId == null) return null;
  const id = typeof nodeOrId === 'object' ? nodeOrId.id : nodeOrId;
  if (id == null) return null;
  return byId.get(String(id)) || null;
}

/** Реальный sheet узла из индекса сети: 0 — наружный конец, 89/97/… — лист внутри. */
export function endpointSheetInIndex(index, nodeOrId) {
  const node = resolveIndexNode(index, nodeOrId);
  if (!node) return null;
  const raw = node.sheet;
  if (raw == null || raw === '') return null;
  const sheet = Number(raw);
  return Number.isFinite(sheet) ? sheet : null;
}

/** Оба конца — внутренние точки своих листов (sheet ≠ 0); вход с листа 89/97 — полноценный внутренний конец. */
export function bothEndpointsInternalInIndex(index, origin, dest) {
  const a = endpointSheetInIndex(index, origin);
  const b = endpointSheetInIndex(index, dest);
  return a != null && b != null && a !== 0 && b !== 0;
}

/**
 * Полный внутренний сетевой маршрут без внешнего участка/предупреждения и без выбора входа:
 * status ok, оба конца — сетевые точки с реальным листом (sheet ≠ 0; внешний конец sheet=0 не сворачиваем),
 * нет «Через», активного шага, КПП/карточки входа, все шаги на этажах (не уровень 0) и среди них нет
 * внешних/предупреждающих видов. В отличие от старого правила, допускает несколько этажей (319 → 511ю).
 * Наружный конец определяется по sheet узла в индексе, а не по локальным id или тексту шага:
 * у b:20 (sheet=0) первый guide к e:89:west может иметь level=89, но маршрут всё равно не внутренний.
 */
export function isCompleteInternalRoute({
  jroute, index = null, origin = null, dest = null,
  via = [], fromNotice = null, toNotice = null, activeStep = -1, gateChoice = false,
} = {}) {
  if (!(jroute && jroute.status === 'ok')) return false;
  const steps = jroute.steps;
  if (!Array.isArray(steps) || !steps.length) return false;
  if (activeStep >= 0) return false;
  if (!bothEndpointsInternalInIndex(index, origin, dest)) return false;
  if (fromNotice || toNotice) return false;
  if (Array.isArray(via) && via.length) return false;
  if (gateChoice) return false;
  if (Array.isArray(jroute.gateIds) && jroute.gateIds.length) return false;
  if (steps.some((st) => !st || EXTERNAL_OR_WARNING_STEP_KINDS.includes(st.kind))) return false;
  return steps.every((st) => st.level != null && String(st.level) !== '0');
}

/**
 * Состояние нижнего листа маршрута на телефоне после выбора пары в кампусе:
 * любой полный внутренний маршрут (в т.ч. многоэтажный 319 → 511ю) сворачивается до
 * «Начать маршрут», чтобы карта была видна; partial/внешние/требующие входа — раскрыты.
 * На десктопе лист не управляется.
 */
export function sheetAfterCampusPick({ mobile = false, completeInternal = false } = {}) {
  if (!mobile) return null;
  return completeInternal ? 'collapsed' : 'expanded';
}

/* ── УЛК: два входа (только живые узлы сети с entranceSelectable:true) ── */

export const ULK_ENTRANCE_IDS = Object.freeze(['e:89:west', 'e:89:main']);
export const ULK_ENTRANCE_SHORT = Object.freeze({
  'e:89:west': 'Госпитальный пер.',
  'e:89:main': 'Набережная',
});
export const ULK_ENTRANCE_FULL = Object.freeze({
  'e:89:west': 'УЛК · Госпитальный переулок',
  'e:89:main': 'УЛК · Рубцовская набережная',
});

export function ulkEntranceShort(id) {
  return ULK_ENTRANCE_SHORT[String(id == null ? '' : id)] || '';
}
export function ulkEntranceFull(id) {
  return ULK_ENTRANCE_FULL[String(id == null ? '' : id)] || '';
}

/**
 * Вход, который рисуется/подписывается как выбираемая точка плана: только kind='entrance'
 * с явным флагом entranceSelectable:true. Без флага (и уличный b:20) не подменяем.
 */
export function isSelectableEntranceNode(n) {
  return !!(n && n.kind === 'entrance' && n.entranceSelectable === true && Number(n.sheet) !== 0);
}

/** Короткая подпись входа для метки на плане; для остальных узлов — прежний displayLabel/label. */
export function planLabelForNode(n) {
  if (!n) return '';
  if (isSelectableEntranceNode(n)) {
    const short = ulkEntranceShort(n.id);
    if (short) return short;
  }
  const dl = typeof n.displayLabel === 'string' ? n.displayLabel.trim() : '';
  return dl || String(n.label || n.title || '').trim();
}

/**
 * Живой список входов УЛК для карт (getEntrances): только актуальные узлы индекса с флагом,
 * в порядке west → main. Нет данных — пустой массив, без выдуманных точек.
 */
export function liveUlkEntrances(index) {
  const byId = index && index.byId instanceof Map ? index.byId : null;
  if (!byId) return [];
  const out = [];
  for (const id of ULK_ENTRANCE_IDS) {
    const n = byId.get(id);
    if (!n || n.kind !== 'entrance' || n.entranceSelectable !== true) continue;
    if (Number(n.building) !== 20 || Number(n.sheet) !== 89) continue;
    const cp = n.campusPoint;
    if (!Array.isArray(cp) || cp.length < 2) continue;
    const x = Number(cp[0]), z = Number(cp[1]);
    if (!Number.isFinite(x) || !Number.isFinite(z)) continue;
    out.push({ id, text: ULK_ENTRANCE_SHORT[id], campusPoint: [x, z] });
  }
  return out;
}

/** Выбираемый вход УЛК (лист 89, building=20, флаг entranceSelectable) — реальный узел индекса. */
export function isSelectableUlkEntranceNode(n) {
  return !!(isSelectableEntranceNode(n) && Number(n.building) === 20 && Number(n.sheet) === 89 && ulkEntranceShort(n.id));
}

/**
 * В ok-маршруте есть guide через выбираемый вход УЛК между улицей и корпусом:
 * реальные from/to шага — sheet=0 ↔ вход УЛК (в любом направлении). Важные предупреждения
 * partial/не-ok и внутренние маршруты (вход листа 89 без улицы) сюда не попадают.
 */
export function hasUlkEntranceGuide({ jroute, index = null } = {}) {
  if (!(jroute && jroute.status === 'ok' && Array.isArray(jroute.steps))) return false;
  return jroute.steps.some((st) => {
    if (!st || st.kind !== 'guide') return false;
    const a = resolveIndexNode(index, st.from);
    const b = resolveIndexNode(index, st.to);
    if (!a || !b) return false;
    return (Number(a.sheet) === 0 && isSelectableUlkEntranceNode(b))
      || (Number(b.sheet) === 0 && isSelectableUlkEntranceNode(a));
  });
}
