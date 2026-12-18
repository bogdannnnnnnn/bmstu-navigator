// Выбор КПП Главного корпуса (ГУК): названия, ориентиры и правило показа карточки.
// Чистый ES-модуль без DOM и сети. Контракт: .studio/nav-ref/p2/contract.md.
// Справочник названий — единый для полей маршрута, карточки КПП, кампуса и избранного.

export const GATE_IDS = ['gate:1', 'gate:2', 'gate:portal'];

const GATES = {
  'gate:1': {
    id: 'gate:1',
    short: 'КПП № 1',
    title: 'КПП № 1 · 2-я Бауманская',
    landmark: 'со стороны метро и 2-й Бауманской',
    sideNote: 'северный подход · 2-я Бауманская',
  },
  'gate:2': {
    id: 'gate:2',
    short: 'КПП № 2',
    title: 'КПП № 2 · у Бригадирского',
    landmark: 'со стороны Бригадирского переулка и Квантум Парка',
    sideNote: 'южный подход · Бригадирский',
  },
  'gate:portal': {
    id: 'gate:portal',
    short: 'Портал',
    title: 'Портал · набережная Яузы',
    landmark: 'с набережной Яузы, у высотки',
    sideNote: 'со стороны Яузы · у высотки',
  },
};

/** Привести значение URL/атрибута к каноническому id КПП (null — автовыбор/неизвестно). */
export function normalizeGateId(value) {
  if (value == null) return null;
  const s = String(value).trim();
  if (!s) return null;
  if (GATES[s]) return s;
  const low = s.toLowerCase();
  if (low === '1' || low === 'gate1' || low === 'gate-1' || low === 'кпп 1' || low === 'кпп № 1' || low === 'кпп1') return 'gate:1';
  if (low === '2' || low === 'gate2' || low === 'gate-2' || low === 'кпп 2' || low === 'кпп № 2' || low === 'кпп2') return 'gate:2';
  if (low === 'portal' || low === 'портал' || low === 'gate-портал') return 'gate:portal';
  return null;
}

export function isGateId(id) { return !!(id && GATES[id]); }
export function gateMeta(id) { return GATES[id] || null; }
export function isGateNode(node) { return !!(node && (node.gate === true || GATES[node.id])); }

/** Отображаемое имя КПП: канон Астры, для чужих узлов — displayLabel/label. */
export function gateTitle(nodeOrId) {
  const id = typeof nodeOrId === 'string' ? nodeOrId : nodeOrId && nodeOrId.id;
  if (GATES[id]) return GATES[id].title;
  if (nodeOrId && typeof nodeOrId === 'object') return nodeOrId.displayLabel || nodeOrId.label || 'КПП';
  return 'КПП';
}

export function gateShort(nodeOrId) {
  const id = typeof nodeOrId === 'string' ? nodeOrId : nodeOrId && nodeOrId.id;
  if (GATES[id]) return GATES[id].short;
  return gateTitle(nodeOrId);
}

/** Ориентир у входа (подпись в списке и в строке явной проходной). */
export function gateLandmark(nodeOrId) {
  const id = typeof nodeOrId === 'string' ? nodeOrId : nodeOrId && nodeOrId.id;
  if (GATES[id]) return GATES[id].landmark;
  if (nodeOrId && typeof nodeOrId === 'object') return nodeOrId.landmark || nodeOrId.note || '';
  return '';
}

// ГУК — единый комплекс: 15 дворец, 17 клубный (Дом физики), 19 высотка, 21 северное крыло, 22 южное крыло.
const GUK_BUILDINGS = new Set([15, 17, 19, 21, 22]);
// Листы частей ГУК (дворец 62/64/111, клубный 67, высотка 75–87, крылья 102–104/106/109/118–125, сборные 9101–9105).
const GUK_SHEETS = new Set([
  62, 64, 67, 111,
  75, 76, 77, 78, 79, 80, 81, 82, 83, 84, 85, 86, 87,
  102, 103, 104, 106, 109,
  118, 119, 120, 121, 122, 123, 124, 125,
  9101, 9102, 9103, 9104, 9105,
]);

/** Точка относится к комплексу ГУК (проходные — граница, не «внутри»). */
export function nodeInGukComplex(node) {
  if (!node || isGateNode(node)) return false;
  const b = Number(node.building);
  if (Number.isFinite(b) && GUK_BUILDINGS.has(b)) return true;
  const sh = Number(node.sheet);
  if (Number.isFinite(sh) && GUK_SHEETS.has(sh)) return true;
  return false;
}

/**
 * Направление КПП по концам маршрута:
 * 'in' — вход в ГУК (финиш внутри ГУК, старт снаружи);
 * 'out' — выход из ГУК (старт внутри ГУК, финиш снаружи);
 * null — внутренний маршрут или маршрут без ГУК.
 */
export function gateSideFor({ origin, dest }) {
  const oIn = nodeInGukComplex(origin);
  const dIn = nodeInGukComplex(dest);
  if (dIn && !oIn) return 'in';
  if (oIn && !dIn) return 'out';
  return null;
}

export const GATE_SIDE_TEXT = { in: 'Вход в ГУК', out: 'Выход из ГУК' };
