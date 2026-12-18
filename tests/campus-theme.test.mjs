// Профильные проверки темы 3D «Вечер на Яузе»: таймлайн, раскладка рядов, AST1, палитра и контракт campus3d.js.
// Запуск: node --test navigator/tests/campus-theme.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as L from '../public/js/campus-light.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');
const c3dSrc = read('public/js/campus3d.js');
const lightSrc = read('public/js/campus-light.js');

/* ── таймлайн темы ────────────────────────────────────────────────── */
test('Таймлайн: 920 мс (слабое устройство 420 мс), кривая cubic-bezier(.42,0,.24,1)', () => {
  assert.equal(L.THEME_MS, 920);
  assert.equal(L.THEME_MS_LOW, 420);
  assert.deepEqual(L.THEME_EASE, [0.42, 0, 0.24, 1]);
  assert.equal(L.cubicBezierEase(0), 0);
  assert.equal(L.cubicBezierEase(1), 1);
  let prev = -1;
  for (let i = 0; i <= 46; i++) {
    const v = L.cubicBezierEase(i / 46);
    assert.ok(v >= prev - 1e-9, 'кривая неубывающая');
    assert.ok(v >= 0 && v <= 1);
    prev = v;
  }
  assert.ok(L.cubicBezierEase(0.25) > 0.12 && L.cubicBezierEase(0.25) < 0.30, 'плавный разгон');
  assert.ok(L.cubicBezierEase(0.5) > 0.65 && L.cubicBezierEase(0.5) < 0.82, 'основная смена в середине');
  assert.ok(L.cubicBezierEase(0.75) > 0.9, 'плавное завершение');
});

test('Ночность и последовательность окон: ночь 0→1, день — обратная, без очереди', () => {
  assert.equal(L.themeNightness('night', 0), 0);
  assert.equal(L.themeNightness('night', 920), 1);
  assert.equal(L.themeNightness('day', 0), 1);
  assert.equal(L.themeNightness('day', 920), 0);
  for (let t = 0; t <= 920; t += 40) {
    const n = L.themeNightness('night', t), d = L.themeNightness('day', t);
    assert.ok(Math.abs(n + d - 1) < 1e-9, 'день — зеркальная последовательность ночи');
    assert.ok(Math.abs(L.themeSeq('night', t) - t / 920) < 1e-9, 'окна идут по линейной доле кадра');
    assert.ok(Math.abs(L.themeSeq('day', t) + t / 920 - 1) < 1e-9);
  }
  assert.equal(L.themeNightness('night', 99999), 1, 'перелёт за край — конечный кадр');
});

test('Окна: группы 2–5, окно 28–92% кадра, доля света 30–42%, первые этажи живее', () => {
  const W = L.WINDOW_SEQ;
  assert.equal(W.from, 0.28);
  assert.equal(W.to, 0.92);
  assert.equal(W.groupMin, 2);
  assert.equal(W.groupMax, 5);
  assert.ok(W.to - W.ramp <= W.to && W.from + W.ramp <= W.to);
  assert.ok(W.pBase >= 0.30 && W.pBase <= 0.42, 'базовая доля света в целевом коридоре 30–42%');
  assert.ok(W.pGround > W.pBase && W.pGround <= 0.6, 'первые этажи живее, но не сплошняком');
  assert.ok(W.litShare[0] === 0.30 && W.litShare[1] === 0.42);
  assert.ok(W.ringProb > 0 && W.ringProb < 0.7, 'у 4 объёмов кольца свет реже (~20%)');
  const pRing = W.pBase * W.ringProb;
  assert.ok(pRing >= 0.15 && pRing <= 0.25, `доля света у кольца ≈20% (${pRing.toFixed(2)})`);
});

/* ── выравнивание рядов фасада ────────────────────────────────────── */
test('Ряды фасада: 4 ряда в тайле 14 м; верх на границе тайла, низ на границе ряда', () => {
  assert.equal(L.TILE, 14);
  assert.equal(L.FLOOR_H, 3.5);
  assert.equal(L.ROWS_PER_TILE, 4);
  for (const rows of [2, 3, 4, 5, 6, 8, 9, 12, 14, 16]) {
    const h = rows * L.FLOOR_H;
    const lay = L.facadeRowLayout(h);
    assert.ok(lay, `${rows} рядов → раскладка есть`);
    assert.equal(lay.rows, rows);
    assert.ok(Math.abs(lay.v1 - Math.round(lay.v1)) < 1e-9, `${rows}: верх y=${h} на границе тайла (v1=${lay.v1})`);
    assert.ok(Math.abs(lay.v0 * 4 - Math.round(lay.v0 * 4)) < 1e-9, `${rows}: низ на границе ряда (v0=${lay.v0})`);
    assert.ok(lay.v0 >= 0 && lay.v0 < 1 && lay.v1 > lay.v0);
    const span = lay.v1 - lay.v0;
    assert.ok(Math.abs(span - rows / 4) < 1e-9, 'высота стены = rows/4 тайла');
  }
  // 4 и 8 рядов — ровно целые тайлы без смещения
  assert.equal(L.facadeRowLayout(4 * 3.5).v0, 0);
  assert.equal(L.facadeRowLayout(4 * 3.5).v1, 1);
  assert.equal(L.facadeRowLayout(8 * 3.5).v1, 2);
  // некруглые высоты (старые 15=11.1, 19 верх=13.2, проходные 4.5) — старый UV
  for (const h of [11.1, 13.2, 4.5, 4.2, 2.6, 0]) assert.equal(L.facadeRowLayout(h), null, `${h} м — не кратно этажу`);
});

/* ── AST1 ─────────────────────────────────────────────────────────── */
function buildAstra(quads) {
  const buf = new ArrayBuffer(8 + quads.length * 28);
  const u8 = new Uint8Array(buf); const dv = new DataView(buf);
  'AST1'.split('').forEach((ch, i) => { u8[i] = ch.charCodeAt(0); });
  dv.setUint32(4, quads.length, true);
  quads.forEach((q, i) => {
    const o = 8 + i * 28;
    u8[o] = q.type; u8[o + 1] = q.rgb[0]; u8[o + 2] = q.rgb[1]; u8[o + 3] = q.rgb[2];
    q.pts.forEach((p, k) => {
      dv.setInt16(o + 4 + k * 6, Math.round(p[0] * 40), true);
      dv.setInt16(o + 6 + k * 6, Math.round(p[1] * 40), true);
      dv.setInt16(o + 8 + k * 6, Math.round(p[2] * 40), true);
    });
  });
  return buf;
}

test('AST1: заголовок, /40, плоские нормали, вырожденный второй треугольник, линейные цвета', () => {
  const quad = { type: 0, rgb: [255, 128, 0], pts: [[0, 0, 0], [10, 0, 0], [10, 0, 10], [0, 0, 0]] }; // ACD вырожден (A==D)
  const quad2 = { type: 3, rgb: [128, 128, 128], pts: [[1, 2, 3], [1, 4, 3], [1, 4, 6], [1, 2, 6]] }; // вертикальный, x=1
  const bad = { type: 9, rgb: [1, 2, 3], pts: [[0, 0, 0], [1, 0, 0], [1, 0, 1], [0, 0, 1]] };
  const parsed = L.parseAstraMesh(buildAstra([quad, quad2, bad]));
  assert.equal(parsed.magic, 'AST1');
  assert.equal(parsed.count, 3);
  assert.equal(parsed.unknown, 1);
  const g0 = parsed.groups[0], g3 = parsed.groups[3];
  assert.equal(g0.vertices, 3, 'вырожденный ACD пропущен — один треугольник');
  assert.equal(g3.vertices, 6, 'оба треугольника вертикального квада');
  assert.equal(parsed.triangles, 3);
  // мировые метры = int16 / 40
  assert.ok(Math.abs(g0.positions[3] - 10) < 1e-6, 'B.x = 400/40 = 10 м');
  assert.ok(Math.abs(g3.positions[1] - 2) < 1e-6, 'A.y = 80/40 = 2 м');
  // плоская нормаль единичной длины, перпендикулярна рёбрам
  const n = [g0.normals[0], g0.normals[1], g0.normals[2]];
  assert.ok(Math.abs(Math.hypot(...n) - 1) < 1e-5);
  assert.ok(Math.abs(n[0] * 10) < 1e-5 && Math.abs(n[2] * 10) < 1e-5 && Math.abs(n[1]) > 0.99, 'нормаль горизонтального квада вертикальна');
  // sRGB→linear: 255→1, 128→~0.216, 0→0
  assert.ok(Math.abs(g0.colors[0] - 1) < 1e-6);
  assert.ok(Math.abs(g0.colors[1] - L.srgbByteToLinear(128)) < 1e-6 && g0.colors[1] > 0.2 && g0.colors[1] < 0.23);
  assert.equal(g0.colors[2], 0);
  // ошибки
  assert.throws(() => L.parseAstraMesh(new ArrayBuffer(4)), /короче/);
  const badMagic = new Uint8Array(buildAstra([quad])); badMagic[0] = 0x42;
  assert.throws(() => L.parseAstraMesh(badMagic.buffer), /AST1/);
  // усечённый файл читается по фактическому числу записей, без выхода за буфер
  const trunc = buildAstra([quad, quad2]).slice(0, 8 + 28 + 10);
  assert.equal(L.parseAstraMesh(trunc).count, 1);
});

test('AST1: реальный river/astra.bin (если поставлен) согласован с форматом', () => {
  const p = path.join(root, 'public/materials/river/astra.bin');
  if (!fs.existsSync(p)) return; // поставка ассетов может идти отдельно
  const buf = fs.readFileSync(p);
  assert.equal(buf.toString('ascii', 0, 4), 'AST1');
  const count = buf.readUInt32LE(4);
  assert.equal(buf.length, 8 + 28 * count, 'размер = 8 + 28 × число квадов');
  const parsed = L.parseAstraMesh(buf);
  assert.equal(parsed.declared, count);
  assert.equal(parsed.unknown, 0);
  assert.ok(parsed.triangles >= count, 'не менее одного треугольника на квад');
  assert.ok(parsed.triangles <= count * 2);
  for (const g of parsed.groups) {
    assert.equal(g.positions.length, g.vertices * 3);
    assert.equal(g.normals.length, g.vertices * 3);
    assert.equal(g.colors.length, g.vertices * 3);
  }
  assert.ok(parsed.groups.every((g) => g.vertices > 0), 'присутствуют все 5 типов декора');
  assert.ok(parsed.bounds.minX > -500 && parsed.bounds.maxX < 800 && parsed.bounds.minY >= -0.01 && parsed.bounds.maxY < 80);
});

/* ── утверждённая ночная палитра (вид glow) ───────────────────────── */
test('GLASS: утверждённые значения glow, без выбора A/B', () => {
  assert.equal(L.GLASS.nightLow, '#223b68');
  assert.equal(L.GLASS.nightHigh, '#557fbd');
  assert.equal(L.GLASS.nightStrip, '#355c94');
  assert.equal(L.GLASS.nightGain, 1.32);
  assert.equal(L.GLASS.towerNightGain, 0.55, 'в высотке отражение ниже');
  assert.deepEqual(L.GLASS.wins, ['#ffd89a', '#ffb866', '#ffe9bd']);
  assert.deepEqual(L.GLASS.curtain, ['glass', 'quantum', 'slab', 'amber']);
  assert.equal(L.LOOKS, undefined, 'выбор A/B удалён — один продукт');
  assert.ok(!/\bLOOKS\b|setLook|getLook|applyLook/.test(lightSrc), 'в campus-light нет вариантов выбора');
  assert.ok(!/setLook|getLook|applyLook|looks:/.test(c3dSrc), 'в campus3d нет переключателя A/B');
});

test('Тона ночи: вода, окантовка, цинк, фасады, фоновые стены и мягкая эмиссия', () => {
  const t = L.THEME_TONE;
  assert.deepEqual(t.tints.water, [0.145, 0.61, 0.89]);
  assert.deepEqual(t.tints.waterPond, [0.145, 0.61, 0.89]);
  assert.deepEqual(t.tints.waterEdge, [0.4, 0.8, 0.9]);
  assert.deepEqual(t.tints.pondEdge, [0.4, 0.8, 0.9]);
  assert.deepEqual(t.tints.zinc, [0.82, 1.1, 1.36]);
  assert.deepEqual(t.tints.facadeNight, [0.14, 0.27, 0.56]);
  assert.deepEqual(t.tints.facadeNightCtx, [0.14, 0.28, 0.57]);
  assert.deepEqual(t.tints.contextWall, [0.42, 0.67, 0.87]);
  assert.equal(t.facadeEmissive, '#192740');
  assert.equal(t.contextWallEmissive, '#19293c');
  // Ночные цели заказчика (sRGB) — вода бирюзовее земли, тени не угольные
  assert.equal(L.NIGHT_TARGETS.ground, '#30435d');
  assert.equal(L.NIGHT_TARGETS.shadowFloor, '#24364e');
  assert.equal(L.NIGHT_TARGETS.river, '#205777');
});

test('Свет: день — тёплый ключ + холодное заполнение, ночь — синие сумерки без общей экспозиции', () => {
  const { day, night } = L.THEME_TONE;
  assert.ok(day.sunIntensity > day.fillIntensity && day.sunIntensity > 2);
  assert.ok(night.fillIntensity > 0.5, 'лунный боковой ключ умеренный, но заметный');
  assert.ok(night.sunIntensity === 0, 'дневной ключ ночью погашен');
  assert.equal(day.clear, '#e6e5e0');
  assert.notEqual(day.clear, night.clear);
  assert.ok(!/toneMappingExposure\s*=/.test(c3dSrc), 'общая экспозиция не меняется');
});

/* ── контракт campus3d.js ─────────────────────────────────────────── */
test('campus3d: публичный setTheme, opts.theme/html[data-theme], один rAF без постоянного цикла', () => {
  assert.match(c3dSrc, /function setTheme\(name, \{ instant = false \} = \{\}\)/);
  assert.match(c3dSrc, /setTheme,\n\s+getTheme: \(\) => theme\.target,/);
  assert.match(c3dSrc, /opts\.theme != null \? opts\.theme : htmlTheme\(\)/);
  assert.match(c3dSrc, /getAttribute\('data-theme'\) === 'night' \? 'night' : 'day'/);
  assert.match(c3dSrc, /new MutationObserver\(\(\) => \{ const want = htmlTheme\(\); if \(want !== theme\.target\) setTheme\(want\); \}\)/);
  assert.match(c3dSrc, /Math\.abs\(fromN - to\) < 1e-4 && Math\.abs\(fromS - to\) < 1e-4/, 'повторный вызов на месте — без анимации');
  assert.match(c3dSrc, /const dur = lowPower\(\) \? THEME_MS_LOW : THEME_MS;/);
  assert.match(c3dSrc, /if \(instant \|\| reduced\(\) \|\| theme\.contextLost\) \{ finishThemeNow\(\); return tgt; \}/);
  assert.match(c3dSrc, /canvasHidden\(\)\) \{ finishThemeNow\(false\); return; \}/, 'скрытая вкладка/канвас — стоп на конечном кадре');
  assert.match(c3dSrc, /addEventListener\('webglcontextlost'/);
  assert.match(c3dSrc, /addEventListener\('webglcontextrestored'/);
  // нет постоянного цикла: rAF только в requestRender / animateView / анимации темы; setInterval отсутствует
  assert.ok(!/setInterval\(/.test(c3dSrc), 'нет постоянного таймера');
  assert.ok(!/requestAnimationFrame\(renderLoop\)|function tick\(|function frame\(/.test(c3dSrc), 'нет постоянного rAF-цикла');
  // теневой кеш: autoUpdate=false и один needsUpdate при загрузке декора/восстановлении контекста
  assert.match(c3dSrc, /renderer\.shadowMap\.autoUpdate = false;/);
  assert.ok((c3dSrc.match(/shadowMap\.needsUpdate = true/g) || []).length >= 3, 'тень пересчитывается по событию, не каждый кадр');
  assert.match(c3dSrc, /renderer\.setClearColor\(_themeClear, 1\)/, 'фон/clear в тон сцены без шва');
});

test('campus3d: нормали стен согласованы с обходом (исправление тени на фасадах)', () => {
  assert.match(c3dSrc, /if \(ccw\) this\.quad\(a, d, c, b, n, n, n, n, \[u0, v0\], \[u0, v1\], \[u1, v1\], \[u1, v0\]\);/);
  assert.match(c3dSrc, /else this\.quad\(b, c, d, a, n, n, n, n, \[u1, v0\], \[u1, v1\], \[u0, v1\], \[u0, v0\]\);/);
  // солнце правее камеры; заполнение тоже с тенью (лунный ключ ночью)
  assert.match(c3dSrc, /sun\.position\.set\(620, 470, 90\);/);
  assert.match(c3dSrc, /configShadowLight\(sun\);/);
  assert.match(c3dSrc, /configShadowLight\(fill\);/);
});

test('campus3d: ассеты только river/*, без старых корневых webp и без .studio', () => {
  assert.ok(!c3dSrc.includes('.studio'), 'приложение не обращается к .studio');
  assert.match(c3dSrc, /const riverBase = `\$\{MAT_BASE\}river\/`;/);
  assert.ok(!c3dSrc.includes('${MAT_BASE}${name}.webp'), 'старые корневые webp не грузятся одновременно с новыми');
  assert.match(c3dSrc, /texLoader\.load\(`\$\{riverBase\}\$\{name\}\.webp`/);
  assert.match(c3dSrc, /RIVER_FACADES\.includes\(name\) \? fallbackFacade\(name\) : fallbackRoof\(name\)/, 'при отказе картинки — процедурная подложка');
  assert.match(c3dSrc, /fetch\(`\$\{MAT_BASE\}\$\{ASTRA_PATH\}`, \{ signal: ctrl\.signal \}\)/, 'astra.bin грузится один раз и отменяем');
  assert.match(c3dSrc, /if \(destroyed\) return;\n\s+const parsed = parseAstraMesh\(buf\);/);
  assert.match(c3dSrc, /mesh\.userData\.decor = true;/, 'декор не попадает в pickables');
});

test('campus3d: шейдер стекла — маска alpha, френель днём и ночью, без решётки каждые 16 м', () => {
  assert.match(c3dSrc, /float cov = clamp\(\(1\.0 - a\) \* 1\.16, 0\.0, 1\.0\) \* flatMask;/);
  assert.match(c3dSrc, /float fresD = pow\(1\.0 - ndv, uDayFresnel\);/);
  assert.match(c3dSrc, /float fresN = mix\(uNightFresnelMin, 1\.0, pow\(1\.0 - ndv, uNightFresnel\)\);/);
  assert.match(c3dSrc, /totalEmissiveRadiance \+= reflD \* cov \* \(1\.0 - uNight\);/);
  assert.match(c3dSrc, /totalEmissiveRadiance \+= reflN \* cov \* uNight;/);
  assert.match(c3dSrc, /smoothstep\(0\.55, 0\.80, abs\(N\.y\)\)/, 'горизонтальные торцы (крышка зала УЛК) не светятся');
  assert.match(c3dSrc, /alongM \* 0\.081/, 'крупная вариация ~78 м');
  assert.match(c3dSrc, /alongM \* 0\.163/, 'крупная вариация ~39 м');
  assert.match(c3dSrc, /gl_FrontFacing/, 'нормаль в шейдере согласована со стороной');
  assert.ok(!/alongM \* 4\.5|every 16/.test(c3dSrc));
  assert.match(c3dSrc, /emissive: new THREE\.Color\(THEME_TONE\.facadeEmissive\), emissiveIntensity: 0 \}\);\n\s+themeEmissive\.push\(\{ m, day: 0, night: 1 \}\);/);
  assert.match(c3dSrc, /emissive: new THREE\.Color\(THEME_TONE\.contextWallEmissive\), emissiveIntensity: 0 \}\)\);\n\s+themeEmissive\.push\(\{ m: ctxWallMat, day: 0, night: 1 \}\);/);
  // окна: группы 2–5, каскад 28–92%, вероятность × uProb (у кольца реже)
  assert.match(c3dSrc, /float prob = mix\(\$\{WS\.pBase\.toFixed\(2\)\}, \$\{WS\.pGround\.toFixed\(2\)\}, ground\) \* uProb;/);
  assert.match(c3dSrc, /float start = mix\(\$\{WS\.from\.toFixed\(2\)\}, \$\{\(WS\.to - WS\.ramp\)\.toFixed\(2\)\}, hStart\);/);
  assert.match(c3dSrc, /makeFacadeMat\('glass', \{ lit: true, prob: WINDOW_SEQ\.ringProb \}\)/, '4 объёма у кольца — учебные, свет реже');
  assert.match(c3dSrc, /makeFacadeMat\('stone', \{ lit: false \}\)/, 'общежития — контекст без свечения');
});

test('campus3d: маппинг фасадов и кровель, высоты рядов, фасция вместо медной решётки', () => {
  const has = (re) => assert.match(c3dSrc, re);
  has(/id === 21\) \{[\s\S]{0,260}?simple\(\{ floors: 5, mat: 'arcade', roofOut: 0\.5, roof: 'zinc', rise: 0\.85 \}\);/);
  has(/id === 22\) \{[\s\S]{0,260}?simple\(\{ floors: 6, mat: 'arcade', roofOut: 0\.5, roof: 'zinc', rise: 0\.85 \}\);/);
  has(/id === 15\) \{[\s\S]{0,600}?const Hh = 3 \* FLOOR_H; \/\/ ровно 3 ряда palace/);
  has(/const upH = 4 \* FLOOR_H; \/\/ верхний ярус — ровно 4 ряда tower/);
  has(/const plateY0 = lowRoof\.topY, plateWallH = 9 \* FLOOR_H; \/\/ пластина стоит на кровле низкого объёма: ровно 9 рядов/);
  has(/const tTop = Math\.ceil\(\(plateWallTop \+ 2\.6\) \/ FLOOR_H\) \* FLOOR_H;/);
  has(/id === 38\) \{[\s\S]{0,260}?simple\(\{ floors: 3, mat: 'lab', roofOut: 0\.45, roof: 'zinc' \}\);/);
  has(/id === 39\) \{[\s\S]{0,200}?simple\(\{ floors: 6, mat: 'slab', roofOut: 0\.5, roof: 'zinc', band: \{ h: 2\.0 \} \}\);/);
  has(/id === 37\) \{[\s\S]{0,200}?simple\(\{ floors: 2, mat: 'civic', roofOut: 0\.45, roof: 'verdigris', rise: 0\.9 \}\);/);
  has(/id === 12\) \{[\s\S]{0,200}?simple\(\{ floors: 6, mat: 'arcade', roofOut: 0\.5, roof: 'gravel' \}\);/);
  has(/id === 7\) \{[\s\S]{0,260}?simple\(\{ floors: 8, mat: 'stone', roofOut: 0\.5, roof: 'gravel' \}\);/);
  has(/id === 18\) \{[\s\S]{0,200}?simple\(\{ floors: 3, mat: 'ulk', roofOut: 0\.45, roof: 'gravel' \}\);/);
  has(/id === 45\) \{[\s\S]{0,200}?simple\(\{ floors: 5, mat: 'glass', roofOut: 0\.5, roof: 'zinc', band: \{ h: 2\.2 \} \}\);/);
  has(/id === 47\) \{[\s\S]{0,200}?simple\(\{ floors: 5, mat: 'quantum', roofOut: 0\.5, roof: 'zinc', band: \{ h: 2\.4 \} \}\);/);
  has(/id === 28\) \{[\s\S]{0,200}?simple\(\{ floors: 4, mat: 'amber', roofOut: 0\.45, roof: 'zinc', band: \{ h: 2\.0 \} \}\);/);
  has(/id === 29\) \{[\s\S]{0,200}?simple\(\{ floors: 5, mat: 'slab', roofOut: 0\.45, roof: 'gravel', band: \{ h: 1\.8 \} \}\);/);
  has(/id === 8\) \{[\s\S]{0,200}?simple\(\{ floors: 5, mat: 'civic', roofOut: 0\.5, roof: 'gravel', rise: 0\.9 \}\);/);
  has(/id === 11\) \{[\s\S]{0,200}?simple\(\{ floors: 5, mat: 'civic', roofOut: 0\.45, roof: 'zinc' \}\);/);
  has(/id === 10\) \{[\s\S]{0,200}?simple\(\{ floors: 3, mat: 'civic', roofOut: 0\.4, roof: 'gravel' \}\);/);
  has(/id === 2\) \{[\s\S]{0,200}?simple\(\{ floors: 4, mat: 'brick', roofOut: 0\.4, roof: 'zinc' \}\);/);
  has(/id === 5\) \{[\s\S]{0,200}?simple\(\{ floors: 3, mat: 'brick', roofOut: 0\.4, roof: 'zinc' \}\);/);
  has(/id === 13\) \{[\s\S]{0,200}?simple\(\{ floors: 2, mat: 'brick', roofOut: 0\.35, roof: 'gravel' \}\);/);
  has(/id === 14\) \{[\s\S]{0,200}?simple\(\{ floors: 2, mat: 'civic', roofOut: 0\.35, roof: 'gravel' \}\);/);
  // фасция вровень со стеной, старой медной решётки и купола нет
  assert.match(c3dSrc, /function friezeBand\(group, parts, y, h, key, pick = true\) \{\n\s+addMesh\(group, track\(wallsGeometry\(parts, y, y \+ h, 0\)\), matFrieze, key, pick\);/);
  assert.ok(!c3dSrc.includes('lamellaBand') && !c3dSrc.includes('mats.copper'), 'медные ламели удалены');
  assert.ok(!c3dSrc.includes('SphereGeometry(R, 44, 20') && !c3dSrc.includes('TorusGeometry(R * f'), 'старый купол со спицами не рендерится');
  assert.match(c3dSrc, /const dx = -207, dz = -94;/, 'амфитеатр и дуб — центр −207,−94');
});

test('campus3d: контекст — 4 учебных объёма у кольца, 2 общежития, ложный двор OSM отсеян', () => {
  assert.match(c3dSrc, /'Bauman Digital World': \{ kind: 'ring', floors: 5, frieze: 2\.2 \}/);
  assert.match(c3dSrc, /'Цифровое материаловедение': \{ kind: 'ring', floors: 5, frieze: 2\.2 \}/);
  assert.match(c3dSrc, /'Зелёные технологии': \{ kind: 'ring', floors: 5, frieze: 2\.2 \}/);
  assert.match(c3dSrc, /'Федеральный испытательный центр': \{ kind: 'ring', floors: 5, frieze: 2\.2 \}/);
  assert.match(c3dSrc, /nearXZ\(poly\[0\], -241\.3, -97\.2\)/, 'ложное здание OSM отсеивается по первой точке');
  assert.match(c3dSrc, /nearXZ\(poly\[0\], 127\.2, -494\.7\) \|\| nearXZ\(poly\[0\], 192\.3, -476\.2\)/, 'башни общежитий');
  assert.match(c3dSrc, /\{ kind: 'dorm', floors: 16, frieze: 0 \}/);
  assert.match(c3dSrc, /layRoof\(ctxGroup, partsC, roofBase, \{ out: 0\.5, ph: 0\.75, mat: 'zinc', rise: 0\.8, key: null, pick: false \}\)/, 'кровля и парапет как у 45, не pickable');
  // посадка деревьев: перед порталом 19 и двор под мембраной r<23 исключены
  assert.match(c3dSrc, /const portalForecourt = \(x, z\) => \{\n\s+const dx = x - 51\.9, dz = z - 27\.15;\n\s+const along = dx \* -0\.378 \+ dz \* 0\.926;\n\s+const out = dx \* 0\.926 \+ dz \* 0\.378;\n\s+return Math\.abs\(along\) <= 22 && out >= -2 && out <= 21;/);
  assert.match(c3dSrc, /const membraneCourt = \(x, z\) => Math\.hypot\(x \+ 207, z \+ 94\) < 23;/);
  assert.match(c3dSrc, /!portalForecourt\(x, z\) && !membraneCourt\(x, z\)/);
});

test('campus3d: УЛК-мостик — прежняя кривая, тёплый поручень и светлые борта; декор читаем ночью', () => {
  assert.match(c3dSrc, /addStrip\(tPos, tIdx, railMat, false\);/, 'тёплый поручень');
  assert.match(c3dSrc, /addStrip\(wPos, wIdx, edgeMat, false\);/, 'светлый борт');
  assert.match(c3dSrc, /themeEmissive\.push\(\{ m: matRailWarm, day: 0, night: 0\.82 \}\);/);
  assert.match(lightSrc, /bridgeRail: '#dcc292'/);
  assert.ok(!/ulkBridgeResample|ULK_BRIDGE_PROFILE =/.test(c3dSrc.split('const deckMat')[0].slice(-400)), 'профиль моста не переписан');
  // типы декора: 0/1 — тёплая эмиссия от цвета вершины, 4 — складки мембраны
  assert.match(c3dSrc, /if \(type === 0\) return `\\ttotalEmissiveRadiance \+= vColor\.rgb \* vec3\(1\.06, 1\.0, 0\.92\)/);
  assert.match(c3dSrc, /if \(type === 1\) return `\\ttotalEmissiveRadiance \+= vColor\.rgb \* vec3\(1\.10, 1\.0, 0\.86\)/);
  assert.match(c3dSrc, /float fold = smoothstep\(-0\.55, 0\.90, dot\(normalize\(vC3dNW\), normalize\(vec3\(0\.35, 0\.85, 0\.40\)\)\)\);/);
  assert.match(c3dSrc, /totalEmissiveRadiance \+= vColor\.rgb \* \(0\.06 \* uNight\);/);
});

test('Hero по ТЗ: x=−9, z=−16, az=42°, el=33°, кадр 408 м (узкий 420 м)', () => {
  assert.match(c3dSrc, /const HERO = \{ x: -9, z: -16, az: 42, el: 33, width: 408, widthNarrow: 420 \};/);
  assert.match(c3dSrc, /const heroWidth = \(\) => \(vpInfo\(\)\.aw < 600 \? HERO\.widthNarrow : HERO\.width\);/);
  assert.match(c3dSrc, /function heroCam\(\) \{ return \{ x: HERO\.x, y: TARGET_Y, z: HERO\.z, az: HERO\.az, el: HERO\.el, dist: distForWidth\(heroWidth\(\)\) \}; \}/);
});

/* ── поставка материалов и бюджет ─────────────────────────────────── */
test('Материалы river/: 15 webp + astra.bin в пределах прежнего бюджета 1 514 168 Б', () => {
  const dir = path.join(root, 'public/materials/river');
  if (!fs.existsSync(dir)) return;
  const files = fs.readdirSync(dir);
  for (const name of L.RIVER_FACADES.concat(L.RIVER_ROOFS)) assert.ok(files.includes(`${name}.webp`), `нет river/${name}.webp`);
  assert.equal(L.RIVER_FACADES.length, 12);
  assert.equal(L.RIVER_ROOFS.length, 3);
  assert.ok(files.includes('astra.bin'));
  const total = files.reduce((sum, f) => sum + fs.statSync(path.join(dir, f)).size, 0);
  assert.ok(total < 1514168, `материалы river/ (${total} Б) меньше прежних 1 514 168 Б`);
  // корневые webp не тронуты и не перечислены как загружаемые
  for (const old of ['arcade', 'brick', 'glass', 'gravel', 'palace', 'tower', 'ulk', 'verdigris', 'zinc']) {
    assert.ok(fs.existsSync(path.join(root, 'public/materials', `${old}.webp`)), `старый ${old}.webp на месте`);
  }
});
