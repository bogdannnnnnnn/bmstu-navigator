// Проверки геометрии кампуса v2 (кровли, портик, проходные, двор, мост УЛК, камера, подписи).
// Запуск: node --test navigator/tests/campus-geometry.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as G from '../public/js/campus-geometry.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const publicDir = path.resolve(here, '..', 'public');
const readJson = (rel) => JSON.parse(fs.readFileSync(path.join(publicDir, rel), 'utf8'));
const site = readJson('data/site-layout.json');
const osm = readJson('data/osm-context.json');
const scene = readJson('data/campus-scene.json');

const partsOf = (b) => (Array.isArray(b.parts) && b.parts.length ? b.parts : [{ outer: b.outer, holes: b.holes || [] }]).filter((p) => p && p.outer && p.outer.length >= 3);
const building = (id) => site.buildings.find((b) => b.atlasId === id);

/* ---------------- проходные и ворота ---------------- */

test('Ворота: 3 проходные, центры домиков совпадают с OSM-полигонами', () => {
  assert.deepEqual(G.GATE_LABELS.map((g) => g.text), ['КПП № 1', 'КПП № 2', 'Портал']);
  assert.equal(G.GATEHOUSE_OSM['gate:1'].osmWay, 32341958);
  assert.equal(G.GATEHOUSE_OSM['gate:2'].osmWay, 98180832);
  assert.equal(G.GATEHOUSE_OSM['gate:1'].outer.length, 4);
  assert.equal(G.GATEHOUSE_OSM['gate:2'].outer.length, 6);
  for (const id of ['gate:1', 'gate:2']) {
    const poly = G.GATEHOUSE_OSM[id].outer;
    const c = G.polyCentroid(G.normRing(poly));
    assert.ok(Math.hypot(c[0] - G.GATES[id].x, c[1] - G.GATES[id].z) < 1e-6);
    assert.ok(G.pointInRing(G.GATES[id].x, G.GATES[id].z, poly), `${id}: центр внутри контура домика`);
    // красные маркеры north.png (uv) рядом с центром домика (< 2 м)
    assert.ok(Math.hypot(G.GATES[id].marker[0] - G.GATES[id].x, G.GATES[id].marker[1] - G.GATES[id].z) < 2.2);
  }
  assert.deepEqual([G.GATES['gate:portal'].x, G.GATES['gate:portal'].z], [51.82, 27.34]);
  // портал лежит на ребре Высотки со стороны Яузы
  const tower = G.normRing(building(19).outer);
  const onEdge = tower.some((p, i) => {
    const q = tower[(i + 1) % tower.length];
    return G.distPointSeg(G.PORTAL.x, G.PORTAL.z, p, q) < 0.05;
  });
  assert.ok(onEdge, 'портал на ребре контура Высотки');
});

test('Окружение OSM не дублирует домики проходных', () => {
  let found = 0;
  for (const b of osm.buildings) {
    const poly = b.poly || b.outer || [];
    if (poly.length < 3) continue;
    const c = G.polyCentroid(G.normRing(poly));
    const nearGate = ['gate:1', 'gate:2'].some((id) => Math.hypot(c[0] - G.GATES[id].x, c[1] - G.GATES[id].z) < 4.5);
    if (nearGate) {
      found++;
      assert.equal(G.isGatehouseContextPolygon(poly), true, 'домик проходной распознан и исключается из контекста');
    }
  }
  assert.equal(found, 2, 'в osm-context ровно 2 домика проходных');
  assert.equal(G.isGatehouseContextPolygon([[-211, -95], [-200, -95], [-200, -80], [-211, -80]]), false);
});

/* ---------------- двор: фонтан, памятник, дорожки, деревья ---------------- */

test('Двор: фонтан r=5, памятник, дорожки к дверям и КПП обходят фонтан', () => {
  assert.equal(G.FOUNTAIN.r, 5.0);
  const fm = G.yardToUV(G.FOUNTAIN.x, G.FOUNTAIN.z), mm = G.yardToUV(G.MONUMENT.x, G.MONUMENT.z);
  assert.ok(Math.abs(fm[0] - 534.6) < 1 && Math.abs(fm[1] - 293.2) < 1);
  assert.ok(Math.abs(mm[0] - 530.7) < 1 && Math.abs(mm[1] - 353.8) < 1);
  // маршруты: 2 от КПП + 2 к дверям + связка
  assert.equal(G.YARD_PATHS.length, 5);
  const [p1, p2, pR, pL] = G.YARD_PATHS;
  assert.ok(Math.hypot(p1[0][0] - G.GATES['gate:1'].x, p1[0][1] - G.GATES['gate:1'].z) < 1.5);
  assert.ok(Math.hypot(p2[0][0] - G.GATES['gate:2'].x, p2[0][1] - G.GATES['gate:2'].z) < 1.5);
  // концы дорожек к боковым дверям — в точках контракта (uv 428,450 и 664,450)
  const dR = G.yardUV(428, 450), dL = G.yardUV(664, 450);
  assert.ok(Math.hypot(pR[pR.length - 1][0] - dR[0], pR[pR.length - 1][1] - dR[1]) < 0.05);
  assert.ok(Math.hypot(pL[pL.length - 1][0] - dL[0], pL[pL.length - 1][1] - dL[1]) < 0.05);
  // подходы через uv 440,397 / 652,397
  const aR = G.yardUV(440, 397), aL = G.yardUV(652, 397);
  assert.ok(pR.some((p) => Math.hypot(p[0] - aR[0], p[1] - aR[1]) < 0.05));
  assert.ok(pL.some((p) => Math.hypot(p[0] - aL[0], p[1] - aL[1]) < 0.05));
  // ни одна дорожка (включая связку) не заходит в чашу фонтана; основные идут с запасом
  const minFountainDist = (pts) => { let d = Infinity; for (let i = 0; i < pts.length - 1; i++) d = Math.min(d, G.distPointSeg(G.FOUNTAIN.x, G.FOUNTAIN.z, pts[i], pts[i + 1])); return d; };
  for (const pts of [p1, p2, pR, pL, ...G.YARD_PATHS.slice(4)]) assert.ok(minFountainDist(pts) >= G.FOUNTAIN.r + 0.2, `дорожка заходит в фонтан: ${minFountainDist(pts).toFixed(2)} м`);
  for (const pts of [p1, p2]) assert.ok(minFountainDist(pts) >= G.FOUNTAIN.r + 1.4);
  // в створе фонтана (|Δu| < 180) дорожки от КПП проходят ниже него (v больше v фонтана + 20 uv = 5 м)
  const below = [p1, p2].every((pts) => pts.every((p) => { const [u, v] = G.yardToUV(p[0], p[1]); return Math.abs(u - fm[0]) >= 180 || v > fm[1] + 20; }));
  assert.ok(below, 'обход фонтана снизу (v больше v фонтана)');
  // кольцо вокруг памятника — радиус 6.5 м
  for (const p of G.MONUMENT_RING) assert.ok(Math.abs(Math.hypot(p[0] - G.MONUMENT.x, p[1] - G.MONUMENT.z) - 6.5) < 1e-6);
});

test('Деревья не сажаются на дорожки, фонтан, памятник, домики и портал', () => {
  for (const p of [G.FOUNTAIN, G.MONUMENT, G.GATES['gate:1'], G.GATES['gate:2'], G.PORTAL]) {
    assert.equal(G.yardBlocksTree(p.x, p.z), true);
  }
  for (const pts of G.YARD_PATHS) {
    for (let i = 0; i < pts.length - 1; i++) {
      const mx = (pts[i][0] + pts[i + 1][0]) / 2, mz = (pts[i][1] + pts[i + 1][1]) / 2;
      assert.equal(G.yardBlocksTree(mx, mz), true, 'дерево на середине дорожки запрещено');
    }
  }
  assert.equal(G.yardBlocksTree(300, -300), false);
  assert.equal(G.yardBlocksTree(-400, 400), false);
});

/* ---------------- портик Дворца ---------------- */

test('Портик Дворца: строго по ребру фасада, центр [-36,-8.45], смотрит на памятник', () => {
  const spec = G.porticoSpec(building(15).outer);
  assert.ok(spec, 'ребро (-42.8,9.5)→(-29.2,-26.4) найдено в контуре Дворца');
  assert.ok(Math.hypot(spec.center[0] - G.PALACE_PORTICO.center[0], spec.center[1] - G.PALACE_PORTICO.center[1]) < 1e-6);
  assert.ok(Math.abs(spec.length - 38.39) < 0.02);
  assert.equal(spec.columns, 6);
  // нормаль направлена к памятнику
  const toMon = [G.MONUMENT.x - spec.center[0], G.MONUMENT.z - spec.center[1]];
  const dot = spec.normal[0] * toMon[0] + spec.normal[1] * toMon[1];
  assert.ok(dot > 0, 'портик смотрит на площадь к памятнику');
  // нормаль перпендикулярна фасаду, yaw согласован с нормалью (локальная +X → наружу)
  assert.ok(Math.abs(spec.normal[0] * spec.tangent[0] + spec.normal[1] * spec.tangent[1]) < 1e-9);
  assert.ok(Math.abs(Math.cos(spec.yaw) - spec.normal[0]) < 1e-9 && Math.abs(-Math.sin(spec.yaw) - spec.normal[1]) < 1e-9);
  // портик не шире фасада и не «чрезмерный»
  assert.ok(spec.width <= spec.length && spec.width > spec.length - 1.5);
  assert.ok(spec.depth >= 2 && spec.depth <= 4.5);
  // фронтон не выше верха кровли Дворца (3 этажа + 0.6 + парапет 0.9 + скос 1.0)
  const roofTop = 3 * 3.5 + 0.6 + 0.9 + 1.0;
  const pedTop = G.PALACE_PORTICO.podiumH + 0.32 + G.PALACE_PORTICO.colHeight + 0.42 + G.PALACE_PORTICO.entablatureH + G.PALACE_PORTICO.pedimentH;
  assert.ok(pedTop <= roofTop + 0.4, `верх фронтона ${pedTop.toFixed(2)} vs кровля ${roofTop.toFixed(2)}`);
  // чужой контур не даёт портика
  assert.equal(G.porticoSpec(building(21).outer), null);
});

/* ---------------- кровли: внутриконтурные скосы, фолбэк, без вылетов в небо ---------------- */

test('Кровли всех корпусов: скос внутри контура (0.4…1.6 м), крыша замкнута, в двор не вылетает', () => {
  let checked = 0, skosParts = 0;
  for (const b of site.buildings) {
    if (b.archive) continue;
    for (const part of partsOf(b)) {
      const pl = G.planPartRoof(part);
      const orig = G.normRing(part.outer);
      checked++;
      assert.equal(pl.mode, 'skos', `${b.atlasId}: ${b.name} — внутриконтурный скос возможен`);
      assert.ok(pl.d >= 0.4 && pl.d <= 1.6, `отступ ${pl.d} в диапазоне 0.4…1.6`);
      skosParts++;
      // верхняя площадка строго внутри исходного контура
      assert.ok(G.ringInsideRing(orig, pl.capOuter, 0.3), `${b.atlasId}: capOuter внутри контура`);
      assert.ok(G.ringIsSimple(pl.capOuter));
      assert.ok(G.ringArea(pl.capOuter) > 0.3 * G.ringArea(orig));
      for (const v of pl.capOuter) {
        assert.equal(G.pointInRing(v[0], v[1], orig), true, `${b.atlasId}: вершина скоса не выходит за контур`);
      }
      // дыры (если есть) расширяются и остаются внутри верхней площадки
      assert.equal(pl.capHoles.length, (part.holes || []).length);
      pl.capHoles.forEach((h) => assert.ok(G.ringInsideRing(pl.capOuter, h, 0)));
      // скат даёт замкнутую геометрию с нормалями вверх
      const sk = G.skirtData(pl.outer, pl.capOuter, 10, 10.9);
      assert.ok(sk && sk.pos.length === pl.outer.length * 6 * 3);
      for (let i = 1; i < sk.nor.length; i += 3) assert.ok(sk.nor[i] > 0, 'нормаль ската вверх');
      assert.ok(sk.uv.every((u) => Number.isFinite(u)));
    }
  }
  assert.ok(checked >= 26 && skosParts === checked);
});

test('Дворец и крылья: кровля не масштабируется к центру объёма и не накрывает двор', () => {
  const palace = building(15);
  const part = partsOf(palace)[0];
  const pl = G.planPartRoof(part);
  const orig = G.normRing(part.outer);
  // точка внутреннего двора перед портиком (между монументом и фасадом) — снаружи контура и снаружи кровли
  const yard = [-55, -6];
  assert.equal(G.pointInRing(yard[0], yard[1], orig), false, 'двор снаружи контура Дворца');
  assert.equal(G.pointInRing(yard[0], yard[1], pl.capOuter), false, 'верхняя площадка кровли не заходит во двор');
  // «старое» масштабирование 0.955 к центру bbox вытягивало кольцо в двор (точка [-55,5] — карман у фасада)
  const bb = G.polyBBox(orig);
  const cx = (bb.x0 + bb.x1) / 2, cz = (bb.y0 + bb.y1) / 2;
  const oldScaled = orig.map((p) => [cx + (p[0] - cx) * 0.955, cz + (p[1] - cz) * 0.955]);
  assert.equal(G.pointInRing(-55, 5, orig), false);
  assert.equal(G.pointInRing(-55, 5, oldScaled), true, 'контроль: старая схема действительно накрывала двор');
  assert.equal(G.pointInRing(-55, 5, pl.capOuter), false, 'новая кровля двор не накрывает');
  // все вершины новой кровли лежат в исходном контуре (никаких вылетов)
  for (const p of pl.capOuter) assert.ok(G.pointInRing(p[0], p[1], orig));
  // Северное крыло (его кровля используется для подсветки Дома физики): старое масштабирование 0.955
  // вылезало за контур в точке (0.2,−95), новая кровля — строго внутри
  const wing = partsOf(building(21))[0];
  const wingOrig = G.normRing(wing.outer);
  const wbb = G.polyBBox(wingOrig), wx = (wbb.x0 + wbb.x1) / 2, wz = (wbb.y0 + wbb.y1) / 2;
  const wingOld = wingOrig.map((p) => [wx + (p[0] - wx) * 0.955, wz + (p[1] - wz) * 0.955]);
  assert.equal(G.pointInRing(0.2, -95, wingOrig), false);
  assert.equal(G.pointInRing(0.2, -95, wingOld), true, 'контроль: старое крыло вылетало за контур');
  const wp = G.planPartRoof(wing);
  assert.equal(wp.mode, 'skos');
  assert.ok(G.ringInsideRing(wingOrig, wp.capOuter, 0.3));
  assert.equal(G.pointInRing(0.2, -95, wp.capOuter), false);
});

test('Фолбэк кровли: при невозможности отступа — закрытая плоская кровля по исходному контуру с фальцем', () => {
  // узкий контур шириной 1.0 м: скос 0.4+0.22 не помещается
  const narrow = { outer: [[0, 0], [12, 0], [12, 1.0], [0, 1.0]], holes: [] };
  const pl = G.planPartRoof(narrow);
  assert.equal(pl.mode, 'flat');
  assert.ok(pl.capOuter === null);
  assert.ok(G.ringArea(pl.outer) === 12, 'плоская кровля по исходному контуру (закрыта)');
  // контур с узким пером 1.2 м при больших габаритах: скос невозможен, фальц возможен
  const withWing = { outer: [[0, 0], [40, 0], [40, 40], [20.6, 40], [20.6, 52], [19.4, 52], [19.4, 40], [0, 40]], holes: [] };
  const pl2 = G.planPartRoof(withWing);
  assert.equal(pl2.mode, 'flat');
  assert.ok(G.ringArea(pl2.outer) > 0);
  if (pl2.seam) {
    assert.ok(G.ringInsideRing(pl2.outer, pl2.seam.outer, 0.2));
    assert.ok(G.ringInsideRing(pl2.seam.outer, pl2.seam.inner, 0));
    // фальц узкий: ширина ~0.22 м
    const a = Math.abs(G.ringArea(pl2.seam.outer)) - Math.abs(G.ringArea(pl2.seam.inner));
    const per = pl2.seam.outer.reduce((s, p, i) => s + Math.hypot(pl2.seam.outer[(i + 1) % pl2.seam.outer.length][0] - p[0], pl2.seam.outer[(i + 1) % pl2.seam.outer.length][1] - p[1]), 0);
    assert.ok(a / per > 0.15 && a / per < 0.3, 'узкий тёмный фальц ~0.22 м');
  }
  // corridor 1.5 м: отступ 0.4 проходит, 1.6 — нет (выбирается допустимый из 0.4…1.6)
  const corridor = { outer: [[0, 0], [30, 0], [30, 20], [15.75, 20], [15.75, 34], [14.25, 34], [14.25, 20], [0, 20]], holes: [] };
  const pl3 = G.planPartRoof(corridor);
  assert.equal(pl3.mode, 'skos');
  assert.ok(pl3.d >= 0.4 && pl3.d <= 4.0);
});

test('План кровли: rise и per-part решения, дыры сохраняются', () => {
  const holey = { outer: [[0, 0], [30, 0], [30, 30], [0, 30]], holes: [[[10, 10], [20, 10], [20, 20], [10, 20]]] };
  const plan = G.planRoof([holey], { rise: 0.9 });
  assert.equal(plan.plans[0].mode, 'skos');
  assert.equal(plan.plans[0].capHoles.length, 1);
  assert.ok(G.ringInsideRing(plan.plans[0].capOuter, plan.plans[0].capHoles[0], 0));
  assert.equal(plan.rise, 0.9);
  const multi = G.planRoof(partsOf(building(22)));
  assert.equal(multi.plans.length, 2);
  assert.ok(multi.plans.every((p) => p.mode === 'skos'));
});

/* ---------------- мост у УЛК ---------------- */

test('Мост у УЛК: реальная ломаная way=1217994895, вода только на пролёте, опоры на земле', () => {
  const B = G.ULK_BRIDGE;
  assert.equal(B.osmWay, 1217994895);
  assert.equal(B.points.length, 25);
  assert.deepEqual(B.points[0], [479.1, -510.9]);
  assert.deepEqual(B.points[B.points.length - 1], [618.5, -594.1]);
  assert.ok(B.deckY > 0.52 && B.deckY < 2.2, 'настил выше воды и не парит');
  const axis = scene.river.axis, W = scene.river.width;
  const riverDist = (p) => { let d = Infinity; for (let i = 0; i < axis.length - 1; i++) d = Math.min(d, G.distPointSeg(p[0], p[1], axis[i], axis[i + 1])); return d; };
  // концы и опоры на суше (не оторван от берега)
  assert.ok(riverDist(B.points[0]) > W / 2 + 20, 'начало на суше у УЛК');
  assert.ok(riverDist(B.points[B.points.length - 1]) > W / 2 + 15, 'конец на другом берегу');
  const [i0, i1] = B.waterSpan;
  assert.ok(riverDist(B.points[i0]) < W / 2 + 1.5 && riverDist(B.points[i1]) < W / 2 + 1.5, 'пролёт над водой');
  // береговые точки пролёта — у самой воды
  assert.ok(riverDist(B.points[i0 - 1]) > W / 2 && riverDist(B.points[i1 + 1]) > W / 2);
  // ломаная локальная у УЛК и не является путём ГУК→УЛК
  for (const p of B.points) assert.ok(p[0] > 470 && p[0] < 670 && p[1] > -625 && p[1] < -505);
  // шаг опор ≤ 9.5 м по всей ломаной (каждая опора от y=0 до настила)
  for (let i = 0; i < B.points.length - 1; i++) {
    const seg = Math.hypot(B.points[i + 1][0] - B.points[i][0], B.points[i + 1][1] - B.points[i][1]);
    assert.ok(Math.ceil(seg / 9.5) >= 1 && seg / Math.ceil(seg / 9.5) <= 9.5 + 1e-9);
  }
});

test('Профиль моста у УЛК: 4.9 м в центре, ≥4 м над дорогами, плавные спуски, опоры не в воде и не на дорогах', () => {
  const P = G.ULK_BRIDGE_PROFILE, total = G.ULK_BRIDGE_ARC[G.ULK_BRIDGE_ARC.length - 1];
  assert.ok(Math.abs(total - 316.2) < 0.2);
  // центр над водой (s≈169) — 4.8…5.0 м
  const centerY = G.ulkBridgeDeckY((P.waterS[0] + P.waterS[1]) / 2);
  assert.ok(centerY >= 4.8 && centerY <= 5.0, `высота в центре ${centerY}`);
  // на всех пересечениях с набережными дорогами — минимум 4.0 м (запас > 3 м над полотном 0.82)
  for (const s of P.roadCrossS) assert.ok(G.ulkBridgeDeckY(s) >= 4.0, `просвет над дорогой на s=${s}: ${G.ulkBridgeDeckY(s).toFixed(2)}`);
  // крайние точки съездов и низкий настил петли — у земли, края не висят
  assert.ok(Math.abs(G.ulkBridgeDeckY(0) - P.taper) < 1e-9 && Math.abs(G.ulkBridgeDeckY(total) - P.taper) < 1e-9);
  assert.ok(Math.abs(G.ulkBridgeDeckY(P.rampUp[0]) - P.ground) < 1e-9 && Math.abs(G.ulkBridgeDeckY(P.rampDown[1]) - P.ground) < 1e-9);
  assert.ok(Math.abs(G.ulkBridgeDeckY(262) - P.ground) < 1e-9, 'петля на земле');
  // плавность: продольный уклон ≤ 14% на профилированной части, монотонность подъёма/спуска
  let prev = G.ulkBridgeDeckY(0), maxSlope = 0;
  const line = G.ulkBridgeResample(1);
  for (let i = 1; i < line.length; i++) {
    const y = G.ulkBridgeDeckY(line[i][2]);
    maxSlope = Math.max(maxSlope, Math.abs(y - prev) / Math.max(1e-6, line[i][2] - line[i - 1][2]));
    prev = y;
  }
  assert.ok(maxSlope <= 0.14, `макс. уклон ${(maxSlope * 100).toFixed(1)}%`);
  for (let s = P.rampUp[0] + 2; s <= P.rampUp[1]; s += 2) assert.ok(G.ulkBridgeDeckY(s) >= G.ulkBridgeDeckY(s - 2) - 1e-9, 'подъём монотонный');
  for (let s = P.rampDown[0] + 2; s <= P.rampDown[1]; s += 2) assert.ok(G.ulkBridgeDeckY(s) <= G.ulkBridgeDeckY(s - 2) + 1e-9, 'спуск монотонный');
  // опоры: ни одной в воде и ни одной на проезжей части; над водой и дорогами — чистый пролёт
  const axis = scene.river.axis, W = scene.river.width;
  const riverDist = (p) => { let d = Infinity; for (let i = 0; i < axis.length - 1; i++) d = Math.min(d, G.distPointSeg(p[0], p[1], axis[i], axis[i + 1])); return d; };
  const roadPts = [];
  for (const kind of ['major', 'minor']) {
    for (const r of scene.roads[kind]) {
      const pts = r.points || r;
      if (!pts || pts.length < 2) continue;
      // дубль самого моста (way 1217994895) в roads.minor не считается дорогой
      let nearPts = 0;
      for (const p of pts) { let d = Infinity; for (let i = 0; i < G.ULK_BRIDGE.points.length - 1; i++) d = Math.min(d, G.distPointSeg(p[0], p[1], G.ULK_BRIDGE.points[i], G.ULK_BRIDGE.points[i + 1])); if (d < 5.5) nearPts++; }
      if (nearPts >= 2 && nearPts >= Math.ceil(pts.length * 0.6)) continue;
      roadPts.push({ pts, half: kind === 'major' ? 6.3 : 1.5 });
    }
  }
  for (const s of P.pierS) {
    const a = G.ulkBridgeAt(s);
    assert.ok(riverDist([a.x, a.z]) >= W / 2 + 1.2, `опора s=${s} не в воде`);
    assert.ok(!(s > P.waterS[0] - 1 && s < P.waterS[1] + 1), `опора s=${s} вне пролёта над водой`);
    let minClear = Infinity;
    for (const r of roadPts) {
      let d = Infinity;
      for (let i = 0; i < r.pts.length - 1; i++) d = Math.min(d, G.distPointSeg(a.x, a.z, r.pts[i], r.pts[i + 1]));
      minClear = Math.min(minClear, d - r.half);
    }
    assert.ok(minClear >= 0.5, `опора s=${s} не на проезжей части (зазор ${minClear.toFixed(2)} м)`);
  }
  // чистый пролёт над водой и набережными дорогами: между западным и восточным береговыми опорами опор нет
  const between = P.pierS.filter((s) => s > 103.5 && s < 202.5);
  assert.equal(between.length, 0, `нет промежуточных опор над водой/дорогами: ${between}`);
  assert.ok(P.pierS.includes(103) && P.pierS.includes(203), 'береговые опоры по краям пролёта');
});

/* ---------------- камера: земля, постоянная высота цели, якорь под курсором ---------------- */

const vpDesk = G.viewportInfo(1440, 900, { top: 58, left: 424, right: 148, bottom: 16 });

test('Камера ГУК: az≈-111°, el=57°, Яуза сверху, площадь снизу, все три КПП в кадре', () => {
  assert.deepEqual([G.GUK_FOCUS.az, G.GUK_FOCUS.el], [-111, 57]);
  const pts = [];
  for (const b of site.buildings) {
    if (b.group !== 'guk' || b.atlasId === 17) continue;
    for (const p of partsOf(b)) for (const q of p.outer) { pts.push([q[0], 0, q[1]]); pts.push([q[0], 25, q[1]]); }
  }
  for (const id of ['gate:1', 'gate:2', 'gate:portal']) { const g = G.GATES[id]; pts.push([g.x, 0, g.z], [g.x, 5, g.z]); }
  const fit = G.fitViewToPoints(pts, { az: -111, el: 57, fov: 30, vp: vpDesk, pad: 0.9, y: 2 });
  assert.equal(fit.az, -111); assert.equal(fit.el, 57);
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (const p of pts) {
    const q = G.projectPoint(fit, vpDesk, 30, p);
    assert.ok(q.ok && q.depth > 0);
    x0 = Math.min(x0, q.x); x1 = Math.max(x1, q.x); y0 = Math.min(y0, q.y); y1 = Math.max(y1, q.y);
  }
  assert.ok(x0 >= vpDesk.x0 && x1 <= vpDesk.x1 && y0 >= vpDesk.y0 && y1 <= vpDesk.y1, 'ГУК и КПП вписались в свободную область (вложения UI учтены)');
  assert.ok(Math.abs((x0 + x1) / 2 - vpDesk.cx) < 4 && Math.abs((y0 + y1) / 2 - vpDesk.cy) < 4, 'центр кадра — центр свободной области');
  // Яуза сверху, площадь/2-я Бауманская снизу
  const river = G.projectPoint(fit, vpDesk, 30, [151, 0, 17]);
  const square = G.projectPoint(fit, vpDesk, 30, [G.MONUMENT.x, 0, G.MONUMENT.z]);
  const street = G.projectPoint(fit, vpDesk, 30, [-57.5, 0, -164.6]);
  assert.ok(river.y < square.y, 'Яуза выше площади на экране');
  assert.ok(street.y > square.y, '2-я Бауманская ниже площади на экране');
  // все три КПП проецируются внутри свободной области
  for (const id of ['gate:1', 'gate:2', 'gate:portal']) {
    const g = G.GATES[id];
    const q = G.projectPoint(fit, vpDesk, 30, [g.x, 4, g.z]);
    assert.ok(q.ok && q.x > vpDesk.x0 && q.x < vpDesk.x1 && q.y > vpDesk.y0 && q.y < vpDesk.y1, `${id} в кадре`);
  }
});

test('Колёсико/зум: точка земли под курсором не двигается, высота цели постоянна', () => {
  const v0 = { x: -20, y: 2, z: -15, az: -111, el: 57, dist: 520 };
  for (const [sx, sy, f] of [[vpDesk.cx + 80, vpDesk.cy - 40, 1.35], [vpDesk.cx - 200, vpDesk.cy + 120, 0.8], [vpDesk.x0 + 10, vpDesk.y0 + 5, 1.6]]) {
    const g0 = G.groundPointAtScreen(v0, vpDesk, 30, sx, sy, 0);
    assert.ok(g0);
    const v1 = G.zoomAtGround(v0, vpDesk, 30, sx, sy, f);
    assert.equal(v1.y, 2, 'высота цели не изменилась');
    assert.ok(Math.abs(v1.dist - v0.dist / f) < 1e-9);
    const p1 = G.projectPoint(v1, vpDesk, 30, g0);
    assert.ok(Math.abs(p1.x - sx) < 1e-6 && Math.abs(p1.y - sy) < 1e-6, 'якорь под курсором на месте');
    // обратный зум возвращает исходную цель (x,z) и дистанцию
    const v2 = G.zoomAtGround(v1, vpDesk, 30, sx, sy, 1 / f);
    assert.ok(Math.abs(v2.x - v0.x) < 1e-6 && Math.abs(v2.z - v0.z) < 1e-6 && Math.abs(v2.dist - v0.dist) < 1e-9);
  }
});

test('Панорама: точка земли следует за пальцем/курсором, цель не меняет высоту', () => {
  const v0 = { x: 10, y: 2, z: -30, az: 38, el: 40, dist: 600 };
  const ax = vpDesk.cx - 50, ay = vpDesk.cy + 30, dx = 95, dy = -60;
  const g0 = G.groundPointAtScreen(v0, vpDesk, 30, ax, ay, 0);
  const v1 = G.panGround(v0, vpDesk, 30, dx, dy, ax, ay, { groundY: 0 });
  assert.equal(v1.y, 2);
  const p = G.projectPoint(v1, vpDesk, 30, g0);
  assert.ok(Math.abs(p.x - (ax + dx)) < 1e-6 && Math.abs(p.y - (ay + dy)) < 1e-6);
  assert.ok(v1.x !== v0.x && v1.z !== v0.z);
});

test('Pinch: инкрементальные шаги без дрейфа от начального центра, зажатая точка земли держит середину', () => {
  let v = { x: -40, y: 2, z: 10, az: -111, el: 57, dist: 480 };
  const gAnchor = G.groundPointAtScreen(v, vpDesk, 30, 600, 420, 0);
  // 12 кадров: пальцы расходятся и середина ползёт вправо-вниз
  let prev = { cx: 600, cy: 420, d: 100 };
  for (let k = 1; k <= 12; k++) {
    const next = { cx: 600 + k * 9, cy: 420 + k * 4, d: 100 + k * 8 };
    v = G.pinchStep(v, vpDesk, 30, prev, next);
    prev = next;
    assert.equal(v.y, 2);
  }
  // зажатая в начале точка земли должна оказаться ровно под финальной серединой
  const p = G.projectPoint(v, vpDesk, 30, gAnchor);
  assert.ok(Math.abs(p.x - prev.cx) < 1e-6 && Math.abs(p.y - prev.cy) < 1e-6, `якорь ${p.x.toFixed(3)},${p.y.toFixed(3)} vs середина ${prev.cx},${prev.cy}`);
  // дренаж: при неподвижных пальцах (d и середина те же) состояние не меняется вовсе
  const same = G.pinchStep(v, vpDesk, 30, prev, { ...prev });
  assert.ok(Math.abs(same.x - v.x) < 1e-9 && Math.abs(same.z - v.z) < 1e-9 && Math.abs(same.dist - v.dist) < 1e-9 && same.y === 2);
});

test('Наклон/орбита и масштаб кнопками сохраняют постоянную высоту цели', () => {
  const v = { x: 0, y: 2, z: 0, az: -111, el: 57, dist: 500 };
  const g = G.groundPointAtScreen(v, vpDesk, 30, vpDesk.cx, vpDesk.cy, 0);
  const vz = G.zoomAtGround(v, vpDesk, 30, vpDesk.cx, vpDesk.cy, 1.25);
  assert.equal(vz.y, 2);
  // масштаб кнопками (к центру свободной области) держит центр кадра
  const g1 = G.projectPoint(vz, vpDesk, 30, g);
  assert.ok(Math.abs(g1.x - vpDesk.cx) < 1e-6 && Math.abs(g1.y - vpDesk.cy) < 1e-6);
});

/* ---------------- подписи: КПП всегда все три при фокусе ГУК, не перекрываются ---------------- */

test('Раскладка подписей: 3 КПП обязательны, не перекрываются, внутри свободной области; подчинённые уступают', () => {
  const bounds = { x0: 430, y0: 64, x1: 1286, y1: 806 };
  const gates = [
    { id: 'gate:1', ax: 720, ay: 640, w: 74, h: 26, prio: -100, must: true },
    { id: 'gate:2', ax: 760, ay: 650, w: 76, h: 26, prio: -99, must: true },
    { id: 'gate:portal', ax: 740, ay: 645, w: 66, h: 26, prio: -98, must: true },
  ];
  // намеренно «кучно» + много подчинённых подписей рядом (давка)
  const subs = [];
  for (let i = 0; i < 16; i++) subs.push({ id: 'b' + i, ax: 700 + (i % 4) * 14, ay: 620 + Math.floor(i / 4) * 12, w: 90, h: 24, prio: i });
  const placed = G.layoutLabels([...subs, ...gates], bounds, { pad: 2, dotPad: 8 });
  const rects = gates.map((g) => {
    const p = placed.get(g.id);
    assert.ok(p, `${g.id} обязательно показана`);
    assert.ok(p.x >= bounds.x0 && p.y >= bounds.y0 && p.x + p.w <= bounds.x1 && p.y + p.h <= bounds.y1, `${g.id} в границах`);
    return { x0: p.x, y0: p.y, x1: p.x + p.w, y1: p.y + p.h };
  });
  for (let i = 0; i < rects.length; i++) for (let j = i + 1; j < rects.length; j++) {
    assert.equal(G.rectsOverlap(rects[i], rects[j], 0), false, `КПП ${i} и ${j} не перекрываются`);
  }
  // подчинённые не перекрывают обязательные
  for (const s of subs) {
    const p = placed.get(s.id);
    if (!p) continue;
    const r = { x0: p.x, y0: p.y, x1: p.x + p.w, y1: p.y + p.h };
    for (const g of rects) assert.equal(G.rectsOverlap(r, g, 0), false);
  }
  // bias: плашка «Портала» уходит выше/в сторону (на сторону Яузы), а не садится на крышу
  const biased = G.layoutLabels([{ id: 'gate:portal', ax: 600, ay: 400, w: 108, h: 38, prio: -98, must: true, bias: [116, -124, 84, -150] }], bounds, { pad: 2, dotPad: 8 }).get('gate:portal');
  assert.ok(biased && biased.x === 600 + 116 && biased.y === 400 - 124, 'bias ставит плашку в предпочтительное место (выше на сторону Яузы)');
  // выноска всегда заканчивается на границе плашки (не обрывается)
  const la = G.leaderAnchor({ x: 100, y: 200, w: 80, h: 24 }, 400, 500);
  assert.deepEqual(la, [180, 224]);
  const la2 = G.leaderAnchor({ x: 100, y: 200, w: 80, h: 24 }, 120, 210);
  assert.deepEqual(la2, [120, 210]);
});
