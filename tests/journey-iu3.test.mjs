// P12: кафедра ИУ3 (южное крыло, лист 122, 5 этаж, сборка 9105) по .studio/nav-ref/p12/iu3.md.
// Поправка Astra: 518.1ю, 518.2ю и развилка 518ю — на y=3121 (не 3106).
// Проверки: реальный индекс, 48 поисковых запросов, общая лестница В (s:121:se → s:122:bar),
// обратные шаги, номера с/без «ю», 506ю с двух сторон, вложенные 507аю/бю через 507ю,
// поправка 518, отсутствие ложной подмены северных 506/507/522 и p:25.
// Запуск: node --test tests/journey-iu3.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildJourneyIndex, planJourney, searchJourney } from '../public/js/journey.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const NET = path.join(root, 'public', 'network');
const ORDER = ['guk', 'tower', 'ulk', 'street', 'other', 'access', 'palace', 'links', 'halls', 'extra', 'upper', 'rooms', 'letters'];
const chunks = ORDER.map((name) => JSON.parse(fs.readFileSync(path.join(NET, `${name}.json`), 'utf8')));
const atlas = JSON.parse(fs.readFileSync(path.join(root, 'public', 'atlas', 'index.json'), 'utf8'));
const composites = JSON.parse(fs.readFileSync(path.join(root, 'public', 'data', 'composites.json'), 'utf8'));
const index = buildJourneyIndex(chunks, atlas, composites);

const SPEC = {
  '502аю': [457, 2250], '503ю': [616, 2428], '503аю': [1016, 2888], '503бю': [1072, 2888],
  '503а.1ю': [990, 2776], '503а.2ю': [1017, 2750],
  '504аю': [479, 2634], '504.1ю': [436, 2683], '504.2ю': [436, 2598], '505ю': [1487, 2882],
  '506ю': [1859, 2969], '507ю': [1938, 2884], '507аю': [1962, 2768], '507бю': [1854, 2798],
  '508ю': [501, 2935], '508аю': [389, 3042], '510ю': [811, 3041], '511ю': [2400, 2603],
  '512ю': [1191, 3043], '514ю': [1377, 3039], '514аю': [1656, 3039], '516ю': [1952, 3031],
  '518ю': [2233, 3040], '518.1ю': [2196, 3121], '518.2ю': [2271, 3121],
  '520ю': [2476, 2930], '522ю': [2400, 2803],
  'Б': [745, 2630], 'В': [2270, 2700],
};
const EXTRA_DOOR = { '506ю': [608, 2876], '510ю': [617, 3041] };
const CENTERS = {
  '506ю': [1337, 2958],
  '518ю': [2228, 3088],
  '522ю': [2225, 2923],
};
const VIA = {
  '507ю': ['507аю', '507бю'],
  '518ю': ['518.1ю', '518.2ю'],
  '503аю': ['503а.1ю', '503а.2ю'],
  '504аю': ['504.1ю', '504.2ю'],
  '508ю': ['508аю'],
};
const ORIGIN = {
  'Б': 's:122:corner', 'В': 's:122:bar', 'КПП': 'gate:1', 'ГУК': 'b:19', '319': 'p:111:319',
};
const EXTERNAL = ['417ю', '415ю', '427ю', '403ю', '319', 'КПП', 'ГУК'];
const LOCAL_LABELS = Object.keys(SPEC);
const ROOM_LABELS = LOCAL_LABELS.filter((label) => !(label in ORIGIN));
const nodeId = (label) => ORIGIN[label] || (/^4/.test(label) ? 'p:121:' : 'p:122:') + label;

const dist = (a, b) => (a && b ? Math.hypot(a[0] - b[0], a[1] - b[1]) : Infinity);
const near = (a, b) => dist(a, b) < 0.05;
const hasPoint = (pts, p) => pts.some((q) => near(q, p));
const uniqPoints = (pts) => pts.filter((p, i) => !i || !near(pts[i - 1], p));
const samePath = (a, b) => a.length === b.length && a.every((p, i) => near(p, b[i]));

const comp9105 = composites.composites.find((c) => Number(c.id) === 9105);
const part122 = comp9105.parts.find((p) => Number(p.level) === 122);
const rawPoint = (p) => p.map((v, i) => +((v - part122.offset[i]) / part122.scale).toFixed(3));
const rawLine = (steps) => {
  const pts = [];
  for (const st of steps || []) {
    if (st.kind !== 'walk' || st.level !== 9105) continue;
    const fromSheet = String(st.from || '').split(':')[1];
    const toSheet = String(st.to || '').split(':')[1];
    if (fromSheet !== '122' || toSheet !== '122') continue;
    for (const p of st.points || []) pts.push(rawPoint(p));
  }
  return uniqPoints(pts);
};
const pointOnSegment = (a, b, p, tol = 0.05) => {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const len2 = dx * dx + dy * dy;
  if (!len2) return near(a, p);
  const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len2));
  return dist([a[0] + t * dx, a[1] + t * dy], p) <= tol;
};
// x=1859 — граница 506/522: пересекать можно только внутри 507ю (y<2884)
// или через точку порога 506ю [1859,2969].
const wallCrossingAllowed = (a, b) => {
  const [x, y] = a;
  const [u, v] = b;
  const strict = (x < 1859 && u > 1859) || (x > 1859 && u < 1859);
  if (!strict) return true;
  return Math.max(y, v) < 2884 || pointOnSegment(a, b, [1859, 2969]);
};

const QUERIES = {};
for (const label of ROOM_LABELS) QUERIES[label] = nodeId(label);
for (const q of ['ИУ3', 'ИУ-3', 'ИУ 3', 'кафедра ИУ3', 'кафедра ИУ-3', 'IU3', '522Ю']) QUERIES[q] = nodeId('522ю');
for (const c of ['а', 'б']) {
  for (const q of [`507${c}`, `507.${c}`, `507.${c}ю`, `507ю ${c}`]) QUERIES[q] = nodeId(`507${c}ю`);
}
Object.assign(QUERIES, {
  '504ю': nodeId('504аю'),
  '506': 'p:102:506',
  '507': 'p:102:507',
  '522': 'p:102:522',
  '507.1': 'p:25:507.1',
  '507.2': 'p:25:507.2',
});

test('ИУ3: реальный индекс без дефектов; двери, пороги и центры листа 122; поправка 518 y3121', () => {
  assert.equal(index.defects.length, 0, JSON.stringify(index.defects.slice(0, 5)));
  for (const [label, expected] of Object.entries(SPEC)) {
    if (label in ORIGIN) continue;
    const id = nodeId(label);
    const n = index.byId.get(id);
    assert.ok(n, `${id}: узел отсутствует в сети`);
    assert.equal(n.kind, 'room', `${label}: kind=${n.kind}`);
    assert.equal(n.access, 'door', `${label}: access=${n.access}`);
    assert.equal(n.sheet, 122, `${label}: sheet=${n.sheet}`);
    assert.equal(n.building, 22, `${label}: building=${n.building}`);
    assert.ok(near(n.point, expected), `${label}: порог [${n.point}] ≠ [${expected}]`);
    if (CENTERS[label]) {
      assert.ok(near(n.center, CENTERS[label]), `${label}: center [${n.center}] ≠ [${CENTERS[label]}]`);
    }
  }
  const r522 = index.byId.get('p:122:522ю');
  assert.ok(r522, 'p:122:522ю отсутствует');
  assert.equal(r522.label, '522ю', 'короткий label 522ю');
  assert.equal(typeof r522.roomTitle, 'string');
  assert.equal(r522.roomTitle.trim(), 'кафедра ИУ3', 'roomTitle 522ю');

  // Поправка: 518.1ю/518.2ю и развилка 518ю — на y=3121, а не 3106.
  assert.ok(near(index.byId.get('p:122:518.1ю').point, [2196, 3121]), '518.1ю должен быть на y=3121');
  assert.ok(near(index.byId.get('p:122:518.2ю').point, [2271, 3121]), '518.2ю должен быть на y=3121');
  const fork518 = [...index.byId.values()].find((n) => n.sheet === 122 && n.kind === 'junction' && near(n.point, [2233, 3121]));
  assert.ok(fork518, 'развилка 518ю [2233,3121] отсутствует');
});

test('ИУ3: поиск — ровно 48 запросов; алиасы 522ю/507 и без подмены северных 506/507/522 и p:25', () => {
  assert.equal(Object.keys(QUERIES).length, 48, 'ожидается 48 поисковых запросов');
  for (const [q, expected] of Object.entries(QUERIES)) {
    const found = searchJourney(index, q, 5).map((n) => n.id);
    assert.ok(found.length > 0, `поиск «${q}»: пусто`);
    assert.equal(found[0], expected, `поиск «${q}»: ожидался ${expected}, получено ${found.slice(0, 3).join(', ')}`);
  }
  // Числа без «ю» и номера листа 25 не должны подменяться комнатами ГУК.
  for (const [q, wrong] of [
    ['506', 'p:122:506ю'], ['506', 'p:122:522ю'],
    ['507', 'p:122:507ю'], ['507', 'p:122:507аю'], ['507', 'p:122:507бю'],
    ['522', 'p:122:522ю'],
    ['507.1', 'p:122:507аю'], ['507.1', 'p:122:507бю'],
    ['507.2', 'p:122:507аю'], ['507.2', 'p:122:507бю'],
  ]) {
    const found = searchJourney(index, q, 5).map((n) => n.id);
    assert.notEqual(found[0], wrong, `поиск «${q}» подменился на ${wrong}`);
  }
  assert.equal(QUERIES['506'], 'p:102:506');
  assert.equal(QUERIES['507'], 'p:102:507');
  assert.equal(QUERIES['522'], 'p:102:522');
  assert.equal(QUERIES['507.1'], 'p:25:507.1');
  assert.equal(QUERIES['507.2'], 'p:25:507.2');
  assert.equal(QUERIES['504ю'], 'p:122:504аю');
});

test('ИУ3: общая лестница В (s:121:se → s:122:bar) от 417ю/внешних к 511ю и 522ю в обе стороны', () => {
  for (const lift of [false, true]) {
    const opt = { preferLift: lift };
    const label = lift ? 'preferLift' : 'без лифта';
    for (const ext of EXTERNAL) {
      for (const room of ['511ю', '522ю']) {
        for (const inward of [true, false]) {
          const a = inward ? ext : room;
          const b = inward ? room : ext;
          const r = planJourney(index, [nodeId(a), nodeId(b)], opt);
          const tag = `${a}→${b} (${label})`;
          assert.equal(r.status, 'ok', `${tag}: ${r.message}`);
          const steps = r.steps || [];
          assert.equal(steps[0]?.from, nodeId(a), `${tag}: старт`);
          assert.equal(steps.at(-1)?.to, nodeId(b), `${tag}: финиш`);
          const stairsSteps = steps.filter((s) => s.kind === 'stairs');
          const stair = inward ? stairsSteps.at(-1) : stairsSteps[0];
          const stairPair = inward ? 's:121:se/s:122:bar' : 's:122:bar/s:121:se';
          assert.ok(stair && stair.kind === 'stairs' && `${stair.from}/${stair.to}` === stairPair,
            `${tag}: последняя лестница ${stair ? `${stair.from}/${stair.to}` : 'нет'}`);
          assert.ok(!steps.some((s) => s.kind === 'stairs' && [s.from, s.to].includes('s:122:corner')),
            `${tag}: не должна идти через Б`);
          const pts = rawLine(steps);
          const expected = [SPEC['В'], [2325, 2700], [2400, 2700], SPEC[room]];
          assert.ok(samePath(inward ? pts : [...pts].reverse(), expected),
            `${tag}: путь через общий тамбур В не совпал`);
          if (inward && room === '522ю') {
            const end = steps.at(-1);
            const txt = `${end.title} ${end.detail}`;
            assert.match(txt, /ИУ-?3/iu, `${tag}: ориентир кафедры ИУ3`);
            assert.match(txt, /511ю/u, `${tag}: ориентир напротив 511ю`);
            assert.match(txt, /522ю/u, `${tag}: номер 522ю`);
          }
          if (!inward && room === '522ю') {
            assert.ok(!hasPoint(pts, SPEC['511ю']), `${tag}: обратно из 522ю не заходить в 511ю`);
          }
        }
      }
    }
  }
});

test('ИУ3: локальные маршруты 122 — только walk 9105, обратный путь совпадает, без стен/крюков', () => {
  const reverse = new Map();
  for (const lift of [false, true]) {
    for (const a of LOCAL_LABELS) {
      for (const b of LOCAL_LABELS) {
        if (a === b) continue;
        const tag = `${a}→${b}${lift ? ' (preferLift)' : ''}`;
        const r = planJourney(index, [nodeId(a), nodeId(b)], { preferLift: lift });
        assert.equal(r.status, 'ok', `${tag}: ${r.message}`);
        const steps = r.steps || [];
        assert.equal(steps[0]?.from, nodeId(a), `${tag}: старт`);
        assert.equal(steps.at(-1)?.to, nodeId(b), `${tag}: финиш`);
        for (const st of steps) {
          assert.ok(st.kind === 'walk' && st.level === 9105 && Array.isArray(st.points) && st.points.length > 1,
            `${tag}: лишний вид/этаж ${st.kind}/${st.level} (${st.title})`);
        }
        for (let i = 1; i < steps.length; i++) {
          assert.ok(near(steps[i - 1].points.at(-1), steps[i].points[0]), `${tag}: разрыв линии`);
        }
        const pts = rawLine(steps);
        assert.ok(pts.length >= 2, `${tag}: пустая линия 122`);
        assert.ok(near(pts[0], SPEC[a]) || near(pts[0], EXTRA_DOOR[a]),
          `${tag}: старт не у порога ${a}: ${JSON.stringify(pts[0])}`);
        assert.ok(near(pts.at(-1), SPEC[b]) || near(pts.at(-1), EXTRA_DOOR[b]),
          `${tag}: финиш не у порога ${b}: ${JSON.stringify(pts.at(-1))}`);

        const rev = reverse.get([b, a, lift].join('|'));
        if (rev) assert.ok(samePath(pts, [...rev].reverse()), `${tag}: обратный путь не совпал`);
        reverse.set([a, b, lift].join('|'), pts);

        for (let i = 1; i < pts.length; i++) {
          const [x, y] = pts[i - 1];
          const [u, v] = pts[i];
          assert.ok(wallCrossingAllowed(pts[i - 1], pts[i]),
            `${tag}: пересечение x=1859 вне 507ю/порога [1859,2969] (${x},${y})→(${u},${v})`);
          if (i > 1) {
            const [mx, my] = pts[i - 2];
            const cos = ((x - mx) * (u - x) + (y - my) * (v - y)) / (dist(pts[i - 2], pts[i - 1]) * dist(pts[i - 1], pts[i]));
            assert.ok(cos > -0.9, `${tag}: разворот на линии`);
          }
          assert.ok(!hasPoint(pts.slice(0, i), pts[i]), `${tag}: повторный проход точки ${JSON.stringify(pts[i])}`);
        }
        for (const [front, inside] of Object.entries(VIA)) {
          if (!inside.includes(a) && !inside.includes(b)) continue;
          const within = inside.includes(a) && inside.includes(b);
          assert.equal(hasPoint(pts, SPEC[front]), !within,
            `${tag}: ${within ? 'выход за входной порог' : 'нет прохода через порог'} ${front}`);
        }
        if (![a, b].includes('520ю')) {
          assert.ok(!hasPoint(pts, [2440, 2930]), `${tag}: крюк к 520ю`);
        }
        if ((a === '511ю' && b === '522ю') || (a === '522ю' && b === '511ю')) {
          const expected = a === '511ю'
            ? [SPEC['511ю'], [2400, 2700], SPEC['522ю']]
            : [SPEC['522ю'], [2400, 2700], SPEC['511ю']];
          assert.equal(steps.length, 1, `${tag}: 511ю↔522ю одним шагом`);
          assert.ok(samePath(pts, expected), `${tag}: не прямо через тамбур`);
        }
        if (a === '506ю' && ['Б', 'В', '507ю', '507аю', '507бю', '522ю'].includes(b)) {
          assert.ok(near(pts[0], b === 'Б' ? EXTRA_DOOR['506ю'] : SPEC['506ю']), `${tag}: не тот вход 506ю`);
        }
      }
    }
  }
});

test('ИУ3: 506ю с двух сторон — западный порог от Б, восточный от В и к 507/522', () => {
  for (const lift of [false, true]) {
    const opt = { preferLift: lift };
    const tag = lift ? '(preferLift)' : '';
    // От/к Б — западный порог 506ю [608,2876].
    for (const [a, b] of [['Б', '506ю'], ['506ю', 'Б']]) {
      const r = planJourney(index, [nodeId(a), nodeId(b)], opt);
      assert.equal(r.status, 'ok', `${a}→${b} ${tag}: ${r.message}`);
      const pts = rawLine(r.steps);
      const end = a === 'Б' ? pts.at(-1) : pts[0];
      assert.ok(near(end, EXTRA_DOOR['506ю']), `${a}→${b} ${tag}: должен быть западный порог 506ю, получено ${JSON.stringify(end)}`);
    }
    // От/к В — восточный порог 506ю [1859,2969].
    for (const [a, b] of [['В', '506ю'], ['506ю', 'В']]) {
      const r = planJourney(index, [nodeId(a), nodeId(b)], opt);
      assert.equal(r.status, 'ok', `${a}→${b} ${tag}: ${r.message}`);
      const pts = rawLine(r.steps);
      const end = a === 'В' ? pts.at(-1) : pts[0];
      assert.ok(near(end, SPEC['506ю']), `${a}→${b} ${tag}: должен быть восточный порог 506ю, получено ${JSON.stringify(end)}`);
    }
    // Дополнительный западный порог 510ю [617,3041] — от/к Б; от/к В — основной [811,3041].
    for (const [a, b] of [['Б', '510ю'], ['510ю', 'Б']]) {
      const r = planJourney(index, [nodeId(a), nodeId(b)], opt);
      assert.equal(r.status, 'ok', `${a}→${b} ${tag}: ${r.message}`);
      const pts = rawLine(r.steps);
      const end = a === 'Б' ? pts.at(-1) : pts[0];
      assert.ok(near(end, EXTRA_DOOR['510ю']), `${a}→${b} ${tag}: должен быть западный порог 510ю [617,3041], получено ${JSON.stringify(end)}`);
    }
    for (const [a, b] of [['В', '510ю'], ['510ю', 'В']]) {
      const r = planJourney(index, [nodeId(a), nodeId(b)], opt);
      assert.equal(r.status, 'ok', `${a}→${b} ${tag}: ${r.message}`);
      const pts = rawLine(r.steps);
      const end = a === 'В' ? pts.at(-1) : pts[0];
      assert.ok(near(end, SPEC['510ю']), `${a}→${b} ${tag}: должен быть основной порог 510ю [811,3041], получено ${JSON.stringify(end)}`);
    }
  }
});

test('ИУ3: 507аю↔507бю внутри 507ю без выхода за порог и без повтора Вход/Выход', () => {
  for (const [a, b] of [['507аю', '507бю'], ['507бю', '507аю']]) {
    const r = planJourney(index, [nodeId(a), nodeId(b)]);
    assert.equal(r.status, 'ok', `${a}→${b}: ${r.message}`);
    assert.equal(r.steps.length, 1, `${a}→${b}: один внутренний walk-шаг`);
    const st = r.steps[0];
    assert.equal(st.kind, 'walk');
    assert.equal(st.level, 9105);
    assert.equal(st.title, `Пройдите к внутренней двери ${b}`, `${a}→${b}: заголовок`);
    assert.equal(st.detail, 'Обе двери внутри 507ю. В коридор выходить не нужно.', `${a}→${b}: деталь`);
    assert.doesNotMatch(`${st.title} ${st.detail}`, /Выход из|Вход в/iu, `${a}→${b}: без повторных Выход/Вход`);
    const pts = rawLine(r.steps);
    assert.ok(!hasPoint(pts, SPEC['507ю']), `${a}→${b}: не выходить за входной порог 507ю`);
    assert.ok(hasPoint(pts, [1938, 2798]) || hasPoint(pts, [1962, 2798]) || hasPoint(pts, [1854, 2798]),
      `${a}→${b}: линия должна идти внутри 507ю`);
  }
  // Внешний вход в 507аю/507бю — через порог 507ю, 506ю→507бю не сквозь стену.
  for (const target of ['507аю', '507бю']) {
    const r = planJourney(index, ['p:122:506ю', nodeId(target)]);
    assert.equal(r.status, 'ok', `506ю→${target}: ${r.message}`);
    const pts = rawLine(r.steps);
    assert.ok(hasPoint(pts, SPEC['507ю']), `506ю→${target}: вход через 507ю`);
    for (let i = 1; i < pts.length; i++) {
      assert.ok(wallCrossingAllowed(pts[i - 1], pts[i]),
        `506ю→${target}: пересечение x=1859 вне 507ю/порога [1859,2969]`);
    }
  }
  // Остальные формы вложенности сохранены: 507ю ↔ 507аю.
  const to507a = planJourney(index, ['p:122:507ю', nodeId('507аю')]);
  assert.equal(to507a.status, 'ok');
  const lastTo = to507a.steps.at(-1);
  assert.equal(lastTo.title, 'Пройдите к внутренней двери 507аю');
  assert.equal(lastTo.detail, 'Вход в 507аю — через 507ю. В коридор выходить не нужно.');
  const from507a = planJourney(index, [nodeId('507аю'), 'p:122:507ю']);
  assert.equal(from507a.status, 'ok');
  const firstFrom = from507a.steps[0];
  assert.equal(firstFrom.title, 'Выйдите в 507ю');
  assert.equal(firstFrom.detail, 'Выход из 507аю — через 507ю. В коридор выходить не нужно.');
});

test('ИУ3: 518 — вход через 518ю, внутренний путь через развилку y3121, без выхода в коридор', () => {
  const inner = planJourney(index, [nodeId('518.1ю'), nodeId('518.2ю')]);
  assert.equal(inner.status, 'ok', inner.message);
  const innerPts = rawLine(inner.steps);
  assert.ok(hasPoint(innerPts, [2233, 3121]), '518.1ю→518.2ю: путь через развилку [2233,3121]');
  assert.ok(!hasPoint(innerPts, SPEC['518ю']), '518.1ю→518.2ю: не выходить за порог 518ю');
  const outer = planJourney(index, ['p:122:516ю', nodeId('518.1ю')]);
  assert.equal(outer.status, 'ok', outer.message);
  const outerPts = rawLine(outer.steps);
  assert.ok(hasPoint(outerPts, SPEC['518ю']), '516ю→518.1ю: вход через порог 518ю');
  assert.ok(hasPoint(outerPts, [2233, 3121]), '516ю→518.1ю: далее через развилку [2233,3121]');
});

test('ИУ3: 501ю/501аю/501вю — путь 5→4→5 с floorPolicy: к 511ю и 522ю один марш через В', () => {
  for (const source of ['501ю', '501аю', '501вю']) {
    for (const lift of [false, true]) {
      for (const forward of [true, false]) {
        const tag = `${source}${forward ? '→' : '←'}511ю/522ю${lift ? ' (preferLift)' : ''}`;
        const routes = [];
        for (const target of ['511ю', '522ю']) {
          const ids = forward ? [nodeId(source), nodeId(target)] : [nodeId(target), nodeId(source)];
          const r = planJourney(index, ids, { preferLift: lift });
          assert.equal(r.status, 'ok', `${tag} [${target}]: ${r.message}`);
          const stairs = r.steps.filter((s) => s.kind === 'stairs').map((s) => `${s.from}→${s.to}`);
          const expected = forward
            ? ['s:122:tip→s:121:tip', 's:121:se→s:122:bar']
            : ['s:122:bar→s:121:se', 's:121:tip→s:122:tip'];
          assert.deepEqual(stairs, expected, `${tag} [${target}]: межэтажный марш должен идти через В, не Б`);
          routes.push(r);
        }
        // Один и тот же подход к В и посадка в общий тамбур для обеих целей.
        if (forward) {
          assert.deepEqual(routes[0].steps[0].points, routes[1].steps[0].points, `${tag}: разный подход к лестнице`);
          assert.ok(samePath(routes[0].steps.at(-1).points.slice(0, -1), routes[1].steps.at(-1).points.slice(0, -1)),
            `${tag}: разный тамбур В`);
        } else {
          assert.ok(samePath(routes[0].steps[0].points.slice(1), routes[1].steps[0].points.slice(1)),
            `${tag}: разный выход из тамбура В`);
          assert.deepEqual(routes[0].steps.at(-1).points, routes[1].steps.at(-1).points, `${tag}: разный финальный подход`);
        }
      }
    }
  }
});

test('ИУ3: 403ю/301ю/600ю/606ю — к 511ю и 522ю одинаковый марш в обе стороны и при preferLift', () => {
  for (const lift of [false, true]) {
    for (const forward of [true, false]) {
      const tag = `${forward ? 'туда' : 'обратно'}${lift ? ' (preferLift)' : ''}`;
      const plan = (from, to) => {
        const r = planJourney(index, [from, to], { preferLift: lift });
        assert.equal(r.status, 'ok', `${from}→${to} ${tag}: ${r.message}`);
        return r;
      };
      // 403ю: как 417ю — через В.
      for (const target of ['p:122:511ю', 'p:122:522ю']) {
        const ids = forward ? ['p:121:403ю', target] : [target, 'p:121:403ю'];
        const r = plan(ids[0], ids[1]);
        const stairs = r.steps.filter((s) => s.kind === 'stairs').map((s) => `${s.from}→${s.to}`);
        assert.deepEqual(stairs, [forward ? 's:121:se→s:122:bar' : 's:122:bar→s:121:se'], `403ю ${ids[1]} ${tag}`);
      }
      // 301ю (3→5) и 600ю (6→4→5): одна и та же последняя секция В к обеим целям.
      for (const [src, forwardChain, reverseChain] of [
        ['p:120:301ю', ['s:120:bar→s:122:bar'], ['s:122:bar→s:120:bar']],
        ['p:123:600ю', ['s:123:tip→s:121:tip', 's:121:se→s:122:bar'], ['s:122:bar→s:121:se', 's:121:tip→s:123:tip']],
      ]) {
        const chains = [];
        for (const target of ['p:122:511ю', 'p:122:522ю']) {
          const ids = forward ? [src, target] : [target, src];
          const r = plan(ids[0], ids[1]);
          const stairs = r.steps.filter((s) => s.kind === 'stairs').map((s) => `${s.from}→${s.to}`);
          assert.deepEqual(stairs, forward ? forwardChain : reverseChain, `${src} ${ids[1]} ${tag}: марш через В`);
          chains.push(stairs);
        }
        assert.deepEqual(chains[0], chains[1], `${src} ${tag}: к 511ю и 522ю разный марш`);
        assert.ok(!chains[0].some((pair) => pair.includes('s:122:corner')), `${src} ${tag}: не должен идти через Б`);
      }
      // 606ю: подход через Б к обеим целям; к 522ю — без захода на развилку и возврата от порога.
      {
        const r511 = plan(forward ? 'p:123:606ю' : 'p:122:511ю', forward ? 'p:122:511ю' : 'p:123:606ю');
        const r522 = plan(forward ? 'p:123:606ю' : 'p:122:522ю', forward ? 'p:122:522ю' : 'p:123:606ю');
        const stairPair = forward ? 's:123:corner→s:122:corner' : 's:122:corner→s:123:corner';
        for (const [r, label] of [[r511, '511ю'], [r522, '522ю']]) {
          const stairs = r.steps.filter((s) => s.kind === 'stairs').map((s) => `${s.from}→${s.to}`);
          assert.ok(stairs.includes(stairPair), `606ю↔${label} ${tag}: ожидался марш Б (${stairPair})`);
        }
        const pts522 = rawLine(r522.steps);
        // Прямой отвод ex-hall→522ю: порог 522ю встречается один раз, развилка ex-fork не посещается.
        assert.equal(pts522.filter((p) => near(p, [2400, 2803])).length, 1, `606ю↔522ю ${tag}: возврат к порогу 522ю`);
        assert.ok(!hasPoint(pts522, [2400, 2700]), `606ю↔522ю ${tag}: лишний заход на развилку ex-fork`);
      }
    }
  }
});

test('ИУ3: локальные 506↔522ю и 507ю↔511ю — прямая ось без петли', () => {
  for (const [a, b] of [['506ю', '522ю'], ['522ю', '506ю'], ['507ю', '511ю'], ['511ю', '507ю']]) {
    const r = planJourney(index, [nodeId(a), nodeId(b)]);
    assert.equal(r.status, 'ok', `${a}→${b}: ${r.message}`);
    assert.equal(r.steps.length, 1, `${a}→${b}: один локальный шаг`);
    assert.equal(r.steps[0].kind, 'walk');
    assert.equal(r.steps[0].level, 9105);
    const pts = rawLine(r.steps);
    assert.ok(near(pts[0], SPEC[a]), `${a}→${b}: старт у порога`);
    assert.ok(near(pts.at(-1), SPEC[b]), `${a}→${b}: финиш у порога`);
    assert.equal(new Set(pts.map((p) => JSON.stringify(p))).size, pts.length, `${a}→${b}: петля/повтор точки`);
    if (a === '506ю' || b === '506ю') {
      assert.ok(!hasPoint(pts, [2400, 2700]), `${a}→${b}: лишний заход к ex-fork`);
    }
    if (a === '507ю' || b === '507ю') {
      assert.ok(!hasPoint(pts, [2440, 2930]), `${a}→${b}: лишний заход к c2c/520ю`);
    }
  }
});

test('ИУ3: P2 — 511ю↔522ю без бессодержательного «От «…».» при самодостаточном тексте', () => {
  const fwd = planJourney(index, ['p:122:511ю', 'p:122:522ю']);
  assert.equal(fwd.status, 'ok', fwd.message);
  assert.equal(fwd.steps.length, 1);
  assert.match(fwd.steps[0].title, /Вход напротив 511ю/u);
  assert.equal(fwd.steps[0].detail, '', 'не повторять «От «511ю».»');
  assert.doesNotMatch(fwd.steps[0].detail, /От «511ю»/u);
  const back = planJourney(index, ['p:122:522ю', 'p:122:511ю']);
  assert.equal(back.status, 'ok', back.message);
  assert.equal(back.steps.length, 1);
  assert.match(back.steps[0].title, /общий тамбур у 511ю/u);
  assert.equal(back.steps[0].detail, '', 'не повторять «От «522ю».»');
  assert.doesNotMatch(back.steps[0].detail, /От «522ю»/u);
});

test('ИУ3: 320ю — прежняя форма вложенной двери и без выхода в коридор', () => {
  const direct = planJourney(index, ['p:120:320ю', 'p:120:320.1ю']);
  assert.equal(direct.status, 'ok', direct.message);
  assert.equal(direct.steps[0].title, 'Пройдите к внутренней двери 320.1ю');
  assert.equal(direct.steps[0].detail, 'Вход в 320.1ю — через 320ю. В коридор выходить не нужно.');
  const back = planJourney(index, ['p:120:320.1ю', 'p:120:320ю']);
  assert.equal(back.status, 'ok', back.message);
  assert.equal(back.steps[0].title, 'Выйдите в 320ю');
  assert.equal(back.steps[0].detail, 'Выход из 320.1ю — через 320ю. В коридор выходить не нужно.');
  const outer = planJourney(index, ['s:120:right', 'p:120:320.1ю']);
  assert.equal(outer.status, 'ok', outer.message);
  const last = outer.steps.at(-1);
  assert.equal(last.title, 'Идите к аудитории 320.1ю');
  assert.match(last.detail, /Вход в 320\.1ю — через 320ю\./);
  assert.doesNotMatch(last.detail, /В коридор выходить не нужно/);
});

test('ИУ3: app.js refLabel — «номер · название» из roomTitle без дублей', () => {
  const appSrc = fs.readFileSync(path.join(root, 'public', 'js', 'app.js'), 'utf8');
  const start = appSrc.indexOf('function refLabel(x) {');
  const end = appSrc.indexOf('\nfunction refForUrl', start);
  assert.ok(start >= 0 && end > start, 'в app.js не найдена функция refLabel');
  const fnSrc = appSrc.slice(start, end);
  const gateUi = { isGateNode: () => false, gateTitle: () => '' };
  const isNet = (x) => !!(x && x.__net);
  const refLabel = new Function('isNet', 'gateUi', `${fnSrc}\nreturn refLabel;`)(isNet, gateUi);

  assert.equal(refLabel({ __net: true, kind: 'room', label: '522ю', displayLabel: '522ю', roomTitle: 'кафедра ИУ3' }),
    '522ю · кафедра ИУ3');
  assert.equal(refLabel({ __net: true, kind: 'room', label: '522ю', displayLabel: '', roomTitle: 'кафедра ИУ3' }),
    '522ю · кафедра ИУ3');
  assert.equal(refLabel({ __net: true, kind: 'room', label: '522ю', displayLabel: '522ю · кафедра ИУ3', roomTitle: 'кафедра ИУ3' }),
    '522ю · кафедра ИУ3', 'название не дублируется');
  assert.equal(refLabel({ __net: true, kind: 'room', label: '522ю', displayLabel: '522ю', roomTitle: '  ' }), '522ю');
  assert.equal(refLabel({ __net: true, kind: 'room', label: '506ю', displayLabel: '506ю', roomTitle: 42 }), '506ю');
  assert.equal(refLabel({ __net: true, kind: 'poi', label: '522ю', displayLabel: '522ю', roomTitle: 'кафедра ИУ3' }), '522ю');
});
