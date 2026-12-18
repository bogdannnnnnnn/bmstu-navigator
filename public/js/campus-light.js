// «Вечер на Яузе» — тема (день/ночь), таймлайн перехода, палитры и чистые разборщики материалов river/.
// Модуль без three и DOM: импортируется campus3d.js в браузере и тестами node:test.

/* ------------------------------------------------------------------ */
/* Константы раскладки и ассетов                                       */
/* ------------------------------------------------------------------ */

export const FLOOR_H = 3.5;          // высота этажа, м
export const TILE = 14;               // тайл фасада: 4 этажа × 4 модуля, 14×14 м
export const ROOF_TILE = 10;          // тайл кровли, м
export const ROWS_PER_TILE = 4;       // TILE / FLOOR_H

// Материалы river/*.webp: фасады с alpha-маской стекла и кровли без свечения.
export const RIVER_FACADES = ['tower', 'arcade', 'palace', 'brick', 'glass', 'ulk', 'quantum', 'lab', 'stone', 'amber', 'slab', 'civic'];
export const RIVER_ROOFS = ['zinc', 'verdigris', 'gravel'];
export const ASTRA_PATH = 'river/astra.bin';
export const ASTRA_MAGIC = 'AST1';
export const ASTRA_STRIDE = 28;        // байт на четырёхугольник
export const ASTRA_SCALE = 40;        // мировые метры = int16 / 40
export const ASTRA_TYPES = ['matte', 'metal', 'glass', 'glow', 'membrane'];

/* ------------------------------------------------------------------ */
/* Таймлайн темы                                                       */
/* ------------------------------------------------------------------ */

export const THEME_MS = 920;           // полный переход в кадре, мс
export const THEME_MS_LOW = 420;       // слабое устройство, мс
export const THEME_EASE = [0.42, 0, 0.24, 1]; // cubic-bezier(.42,0,.24,1) для света

// Окна: детерминированные группы 2–5 по этажу и номеру пролёта/здания.
// from..to — окно последовательности (доля кадра 28–92%), ramp — мягкое включение.
export const WINDOW_SEQ = {
  from: 0.28, to: 0.92, ramp: 0.06,
  groupMin: 2, groupMax: 5,
  pBase: 0.32, pGround: 0.52,          // доля светящихся групп: обычные этажи / первые этажи
  ringProb: 0.55,                      // 4 учебных объёма у кольца: реже, ~20% групп
  litShare: [0.30, 0.42],              // целевая доля помещений со светом по ТЗ
};

export function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
export function lerp(a, b, t) { return a + (b - a) * t; }
export function smoothstep(a, b, x) { const t = clamp((x - a) / (b - a || 1e-9), 0, 1); return t * t * (3 - 2 * t); }

/** Кубическая кривая Безье y(x) для x∈[0,1] (Ньютон + бисекция при вырожденной производной). */
export function cubicBezierEase(x, x1 = THEME_EASE[0], y1 = THEME_EASE[1], x2 = THEME_EASE[2], y2 = THEME_EASE[3]) {
  const t = clamp(x, 0, 1);
  if (t === 0 || t === 1) return t;
  const cx = 3 * x1, bx = 3 * (x2 - x1) - cx, ax = 1 - cx - bx;
  const cy = 3 * y1, by = 3 * (y2 - y1) - cy, ay = 1 - cy - by;
  const fx = (u) => ((ax * u + bx) * u + cx) * u;
  const dfx = (u) => (3 * ax * u + 2 * bx) * u + cx;
  const fy = (u) => ((ay * u + by) * u + cy) * u;
  let u = t;
  for (let i = 0; i < 6; i++) {
    const e = fx(u) - t;
    if (Math.abs(e) < 1e-5) break;
    const d = dfx(u);
    if (Math.abs(d) < 1e-6) break;
    u -= e / d;
  }
  if (!(u >= 0 && u <= 1)) {
    let lo = 0, hi = 1; u = t;
    for (let i = 0; i < 24; i++) {
      const e = fx(u) - t;
      if (Math.abs(e) < 1e-5) break;
      if (e < 0) lo = u; else hi = u;
      u = (lo + hi) / 2;
    }
  }
  return clamp(fy(u), 0, 1);
}

/** Ночночность кадра (0 день … 1 ночь) по прошедшему времени: к ночи 0→1, к дню обратная последовательность. */
export function themeNightness(target, elapsedMs, duration = THEME_MS) {
  const u = clamp(elapsedMs / Math.max(1, duration), 0, 1);
  const e = cubicBezierEase(u);
  return target === 'night' ? e : 1 - e;
}

/** Доля кадра для последовательности окон: растёт к ночи и убывает к дню (обратный порядок групп). */
export function themeSeq(target, elapsedMs, duration = THEME_MS) {
  const u = clamp(elapsedMs / Math.max(1, duration), 0, 1);
  return target === 'night' ? u : 1 - u;
}

/* ------------------------------------------------------------------ */
/* Выравнивание рядов фасада                                           */
/* ------------------------------------------------------------------ */

/**
 * Раскладка вертикальных UV стены высотой height: целое число рядов по 3.5 м,
 * верхняя кромка приходится на границу тайла (без резаных полуокон), нижняя — на границу ряда.
 * Возвращает { rows, v0, v1 } или null, если высота не кратна этажу (тогда работает старый UV).
 */
export function facadeRowLayout(height, tile = TILE, rowH = FLOOR_H) {
  const rows = Math.round(height / rowH);
  if (!(rows >= 1) || Math.abs(height - rows * rowH) > 0.021) return null;
  const rpt = Math.round(tile / rowH); // 4 ряда в тайле
  const k = ((rpt - (rows % rpt)) % rpt) / rpt;
  return { rows, v0: k, v1: k + rows / rpt };
}

/* ------------------------------------------------------------------ */
/* AST1: авторский меш декора (river/astra.bin)                        */
/* ------------------------------------------------------------------ */

/** sRGB-байт → линейное значение (для вершинных цветов three). */
export function srgbByteToLinear(v) {
  const c = clamp(v, 0, 255) / 255;
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

/**
 * Разбор AST1: «AST1», uint32 LE — число квадов, далее 28 байт на квад:
 * [тип:u8, R:u8, G:u8, B:u8 (sRGB)] + 4×[x,y,z] int16 LE (метры = значение/40).
 * Два треугольника ABC и ACD; вырожденные треугольники пропускаются, нормали плоские (на треугольник).
 * Возвращает группы по типам 0..4 с готовыми Float32Array (positions/normals/colors, linear RGB).
 */
export function parseAstraMesh(buffer, scale = ASTRA_SCALE) {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  if (bytes.byteLength < 8) throw new Error('astra.bin: файл короче заголовка');
  const magic = String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3]);
  if (magic !== ASTRA_MAGIC) throw new Error('astra.bin: ожидался заголовок AST1');
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const declared = dv.getUint32(4, true);
  const fit = Math.floor((bytes.byteLength - 8) / ASTRA_STRIDE);
  const count = Math.min(declared, fit);
  const perType = [0, 0, 0, 0, 0, 0]; // 5 — неизвестный тип
  for (let i = 0; i < count; i++) {
    const t = bytes[8 + i * ASTRA_STRIDE];
    perType[t < 5 ? t : 5]++;
  }
  const cap = perType.slice(0, 5).map((c) => c * 6);
  const P = cap.map((c) => new Float32Array(c * 3));
  const N = cap.map((c) => new Float32Array(c * 3));
  const C = cap.map((c) => new Float32Array(c * 3));
  const at = [0, 0, 0, 0, 0];
  const v = [[0, 0, 0], [0, 0, 0], [0, 0, 0], [0, 0, 0]];
  let skipped = 0, triangles = 0, unknown = 0;
  let minY = Infinity, maxY = -Infinity, minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (let i = 0; i < count; i++) {
    const o = 8 + i * ASTRA_STRIDE;
    const type = bytes[o];
    if (type > 4) { unknown++; skipped++; continue; }
    const cr = srgbByteToLinear(bytes[o + 1]), cg = srgbByteToLinear(bytes[o + 2]), cb = srgbByteToLinear(bytes[o + 3]);
    for (let k = 0; k < 4; k++) {
      const q = o + 4 + k * 6;
      const x = dv.getInt16(q, true) / scale, y = dv.getInt16(q + 2, true) / scale, z = dv.getInt16(q + 4, true) / scale;
      v[k][0] = x; v[k][1] = y; v[k][2] = z;
      if (x < minX) minX = x; if (x > maxX) maxX = x;
      if (y < minY) minY = y; if (y > maxY) maxY = y;
      if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
    }
    const addTri = (ia, ib, ic) => {
      const A = v[ia], B = v[ib], D = v[ic];
      const ux = B[0] - A[0], uy = B[1] - A[1], uz = B[2] - A[2];
      const wx = D[0] - A[0], wy = D[1] - A[1], wz = D[2] - A[2];
      const nx = uy * wz - uz * wy, ny = uz * wx - ux * wz, nz = ux * wy - uy * wx;
      const l = Math.hypot(nx, ny, nz);
      if (!(l > 1e-9)) return false;
      const p = P[type], n = N[type], c = C[type];
      let w = at[type];
      for (const pt of [A, B, D]) {
        p[w * 3] = pt[0]; p[w * 3 + 1] = pt[1]; p[w * 3 + 2] = pt[2];
        n[w * 3] = nx / l; n[w * 3 + 1] = ny / l; n[w * 3 + 2] = nz / l;
        c[w * 3] = cr; c[w * 3 + 1] = cg; c[w * 3 + 2] = cb;
        w++;
      }
      at[type] = w; triangles++;
      return true;
    };
    let added = 0;
    if (addTri(0, 1, 2)) added++;
    if (addTri(0, 2, 3)) added++;
    if (!added) skipped++;
  }
  const groups = [];
  for (let t = 0; t < 5; t++) {
    groups.push({
      type: t, name: ASTRA_TYPES[t], vertices: at[t],
      positions: P[t].subarray(0, at[t] * 3),
      normals: N[t].subarray(0, at[t] * 3),
      colors: C[t].subarray(0, at[t] * 3),
    });
  }
  return {
    magic, declared, count, skipped, unknown, triangles, groups, scale,
    bounds: { minX, maxX, minY, maxY, minZ, maxZ },
  };
}

/* ------------------------------------------------------------------ */
/* Стекло и окна (единый продукт, один утверждённый вид glow)         */
/* ------------------------------------------------------------------ */

export const GLASS = {
  // Ночное стекло: глубокое синее (утверждённый вид glow: blue glass); в высотке отражение сдержаннее,
  // изменчивость на масштабе 35–80 м; тёплый свет окон выделяется на фоне синих стёкол.
  // Утверждённые значения (цветопроба glow): синие окна-стёкла.
  nightLow: '#223b68', nightHigh: '#557fbd', nightStrip: '#355c94', nightGain: 1.32,
  towerNightGain: 0.55,               // 19 (tower) — отражение ещё сдержаннее
  nightFresnel: 3.0, nightFresnelMin: 0.70,
  // Дневное отражение неба: мягкий широкий нерегулярный градиент по высоте и фасаду + френель (не полоска).
  dayLow: '#8fa9cf', dayHigh: '#eef3fc', dayGainCurtain: 0.42, dayGainWall: 0.13, dayFresnel: 0.75,
  curtain: ['glass', 'quantum', 'slab', 'amber'], // тонированные витражи: дневной блик ярче, ночью полосы заметнее
  // Тёплые окна (бывшая палитра B): #ffe2aa, #ffc57e, #fff1cd и медовее.
  wins: ['#ffd89a', '#ffb866', '#ffe9bd'], winGain: 1.06,
  winProb: { base: 0.32, ground: 0.52 },
};

// Целевые цвета ночи из ТЗ и уточнения заказчика (sRGB hex) — для настройки тонов и проверок.
export const NIGHT_TARGETS = {
  ground: '#30435d', shadowFloor: '#24364e', roads: '#495f78', paths: ['#364e69', '#405670'],
  river: '#205777', ctxWalls: '#293d57', roofs: '#415672', trees: '#214244',
  warmA: '#ffe2aa', warmB: '#ffc57e', warmC: '#fff1cd', bridgeRail: '#dcc292',
};

/* ------------------------------------------------------------------ */
/* Тон сцены: свет дня/ночи, clear, ночные множители material.color    */
/* (множители — линейные RGB; >1 допустимо. Финальный пиксель =        */
/*  albedo × свет × множитель + эмиссия.)                               */
/* ------------------------------------------------------------------ */

export const THEME_TONE = {
  day: {
    hemiSky: '#eef4ff', hemiGround: '#c4d2e4', hemiIntensity: 1.0,
    sunColor: '#fff2e0', sunIntensity: 2.55,
    fillColor: '#cfe0ff', fillIntensity: 0.35,
    clear: '#e6e5e0',
  },
  night: {
    // Мягкие синие сумерки: полусфера + умеренный лунный боковой ключ (fill, с направленной тенью).
    hemiSky: '#8fa8d4', hemiGround: '#3a4658', hemiIntensity: 0.42,
    sunColor: '#c7d6f2', sunIntensity: 0.0,
    fillColor: '#a9bad9', fillIntensity: 1.15,
    clear: '#2c405b',
  },
  // Мягкая ночная подсветка материалов (emissive цвет; сила 0 днём → 1 ночью, обычный переход темы).
  facadeEmissive: '#192740',        // фасады (facadeNight и facadeNightCtx)
  contextWallEmissive: '#19293c',   // фоновые стены города (contextWall)
  keyFade: [0.02, 0.60], // окно smoothstep гашения ключа по ночности кадра
  ambFade: [0.0, 0.85],  // окно smoothstep перехода заполнения/полусферы
  decor: {
    matte: 0.10, metal: 0.14,           // ночная эмиссия типов 0/1 от цвета вершины (читаемость контуров)
    glowDay: 0.10, glowNight: 1.25,     // тип 3: тёплые собственные цвета ночью, золотистый оттенок днём
    membraneDay: 0.05, membraneNight: 0.24, membraneCol: [0.72, 0.84, 1.0],
  },
  tints: {
    // фасады и фасция (умножают texture RGB); университет сохраняет одобренный ночной характер
    facadeNight: [0.14, 0.27, 0.56],
    facadeNightCtx: [0.14, 0.28, 0.57],
    zinc: [0.82, 1.1, 1.36],
    verdigris: [1.61, 1.56, 1.91],
    gravel: [0.85, 1.19, 1.53],
    frieze: [1.26, 1.47, 1.48],
    trim: [0.64, 0.82, 0.93],
    // окружение (поднято материалами, без общей экспозиции)
    ground: [0.27, 0.39, 0.52],
    park: [0.37, 0.54, 0.71],
    road: [0.60, 0.77, 0.81],
    roadMinor: [0.56, 0.74, 0.78],
    roadEdge: [0.51, 0.70, 0.75],
    rail: [0.65, 0.86, 0.89],
    water: [0.145, 0.61, 0.89],
    waterEdge: [0.4, 0.8, 0.9],
    waterPond: [0.145, 0.61, 0.89],
    pondEdge: [0.4, 0.8, 0.9],
    walkCore: [0.43, 0.62, 0.78],
    walkEdge: [0.51, 0.70, 0.83],
    bridge: [0.56, 0.75, 0.86],
    bridgeRail: [0.70, 0.88, 0.91],
    bridgePier: [0.61, 0.78, 0.80],
    railWarm: [1.20, 1.15, 1.05],
    contextWall: [0.42, 0.67, 0.87],
    contextRoof: [0.54, 0.69, 0.77],
    crown: [0.42, 0.66, 0.84],
    trunk: [0.70, 0.90, 1.10],
    leaf: [0.75, 1.05, 1.20],
    oak: [1.00, 1.10, 1.30],
    yard: [0.40, 0.62, 0.80],
    pool: [0.30, 0.85, 1.00],
    decor: [0.55, 0.65, 0.85],
    // плоские материалы без карты (день задаётся цветом материала)
    warm: [0.78, 0.87, 1.30],
    ochre: [1.20, 1.30, 1.90],
    ochreDark: [1.20, 1.30, 1.90],
    falc: [1.70, 2.10, 2.00],
    granite: [1.00, 1.05, 1.20],
    graniteDark: [1.70, 1.90, 2.15],
    sage: [0.90, 1.15, 1.35],
    door: [1.50, 1.70, 2.00],
    glassDark: [0.45, 0.60, 0.85],
    roofDark: [1.20, 1.40, 1.60],
    whiteLight: [2.00, 2.30, 2.50],
    bronze: [1.40, 1.30, 1.20],
  },
};
