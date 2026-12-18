// Поворот частей составного плана (rp.rotate) и правила меток netRooms для floor3d.js.
// Запуск: node --test navigator/tests/floor-transform.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  ROTATIONS,
  UNCERTAIN_LABEL,
  parseRotate,
  rotatedSize,
  rotatePoint,
  toOriginal,
  rasterAffine,
  rasterScreenMatrix,
  normalizeNetRooms,
  roomDisplay,
} from '../public/js/floor-transform.js';
import { normalizeLevel, sheetMaskPolicy, collectLabels } from '../public/js/floor3d.js';
import { scheme120FootprintCommon, SCHEME120_FOOTPRINT } from '../public/js/atlas-api.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const readJson = (rel) => JSON.parse(fs.readFileSync(path.join(root, rel), 'utf8'));

const approx = (a, b, eps = 1e-9) => Math.abs(a - b) <= eps;
const approxPt = (p, q, eps = 1e-9) => approx(p[0], q[0], eps) && approx(p[1], q[1], eps);
function pointInPoly(pt, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i][0], yi = poly[i][1], xj = poly[j][0], yj = poly[j][1];
    if (((yi > pt[1]) !== (yj > pt[1])) && pt[0] < ((xj - xi) * (pt[1] - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
function polyArea(poly) {
  let s = 0;
  for (let i = 0; i < poly.length; i++) { const a = poly[i], b = poly[(i + 1) % poly.length]; s += a[0] * b[1] - b[0] * a[1]; }
  return Math.abs(s) / 2;
}

function rect(w, h) {
  // прямоугольник по часовой в осях X→, Y↓ (как cleanPolys)
  return [[0, 0], [w, 0], [w, h], [0, h]];
}

function interiorFor(w, h, roomName = '420') {
  return {
    id: 1, w, h, unit: 10,
    slabs: [rect(w, h)],
    walls: [],
    rooms: [{ name: roomName, center: [Math.min(20, w / 2), Math.min(20, h / 2)], polygon: [[0, 0], [w, 0], [w, h], [0, h]] }],
    doors: [], windows: [], stairs: [],
  };
}

function part(over = {}) {
  const w = over.w || 100;
  const h = over.h || 50;
  return {
    w, h,
    slabs: [rect(w, h)],
    walls: [],
    imageUrl: `atlas/${over.level || 1}.webp`,
    ...over,
  };
}

/* ─────────────────────────── чистая математика поворота ─────────────────────────── */

test('parseRotate: только 0/90/180/270; null/undefined — поле не задано (0), мусор — NaN', () => {
  assert.deepEqual([...ROTATIONS], [0, 90, 180, 270]);
  assert.equal(parseRotate(null), 0);
  assert.equal(parseRotate(undefined), 0);
  for (const r of [0, 90, 180, 270]) {
    assert.equal(parseRotate(r), r);
    assert.equal(parseRotate(String(r)), r);
  }
  for (const bad of [45, -90, 360, 90.5, '90.5', '', '  ', 'abc', NaN, {}, [], true]) {
    assert.ok(Number.isNaN(parseRotate(bad)), `должно быть NaN: ${JSON.stringify(bad)}`);
  }
});

test('rotatePoint: по часовой X→, Y↓ вокруг начала + перенос в положительный квадрант', () => {
  const w = 400, h = 300;
  // 90°: (x,y) → (h-y, x), размеры (h,w); [+h, 0]
  assert.deepEqual(rotatedSize(w, h, 90), [h, w]);
  assert.deepEqual(rotatePoint(0, 0, w, h, 90), [h, 0]);       // верх-лево листа → верх-право повёрнутого
  assert.deepEqual(rotatePoint(w, 0, w, h, 90), [h, w]);
  assert.deepEqual(rotatePoint(w, h, w, h, 90), [0, w]);
  assert.deepEqual(rotatePoint(0, h, w, h, 90), [0, 0]);
  // 180°: (x,y) → (w-x, h-y), размеры (w,h); [+w, +h]
  assert.deepEqual(rotatedSize(w, h, 180), [w, h]);
  assert.deepEqual(rotatePoint(0, 0, w, h, 180), [w, h]);
  assert.deepEqual(rotatePoint(w, 0, w, h, 180), [0, h]);
  assert.deepEqual(rotatePoint(w, h, w, h, 180), [0, 0]);
  assert.deepEqual(rotatePoint(0, h, w, h, 180), [w, 0]);
  // 270°: (x,y) → (y, w-x), размеры (h,w); [0, +w]
  assert.deepEqual(rotatedSize(w, h, 270), [h, w]);
  assert.deepEqual(rotatePoint(0, 0, w, h, 270), [0, w]);
  assert.deepEqual(rotatePoint(w, 0, w, h, 270), [0, 0]);
  assert.deepEqual(rotatePoint(w, h, w, h, 270), [h, 0]);
  assert.deepEqual(rotatePoint(0, h, w, h, 270), [h, w]);
  // 0° — тождество
  assert.deepEqual(rotatedSize(w, h, 0), [w, h]);
  assert.deepEqual(rotatePoint(17, 23, w, h, 0), [17, 23]);

  // все углы и произвольные точки остаются в положительном квадранте [0,w']×[0,h']
  for (const rot of ROTATIONS) {
    const [rw, rh] = rotatedSize(w, h, rot);
    for (const [x, y] of [[0, 0], [w, 0], [w, h], [0, h], [123.4, 56.7], [399.9, 0.2]]) {
      const [px, py] = rotatePoint(x, y, w, h, rot);
      assert.ok(px >= -1e-9 && px <= rw + 1e-9 && py >= -1e-9 && py <= rh + 1e-9, `rot ${rot}: (${x},${y}) → (${px},${py})`);
      // обратное отображение возвращает исходный пиксель листа
      assert.ok(approxPt(toOriginal(px, py, w, h, rot), [x, y], 1e-9), `toOriginal rot ${rot}`);
      // центр листа остаётся центром повёрнутого листа
      assert.ok(approxPt(rotatePoint(w / 2, h / 2, w, h, rot), [rw / 2, rh / 2], 1e-9));
    }
  }
});

test('rasterAffine / rasterScreenMatrix: пиксель исходного webp попадает точно в повёрнутую часть', () => {
  const w = 200, h = 100;
  const ppu = 2.5, cx = 140, cy = -35;
  for (const rot of ROTATIONS) {
    const aff = rasterAffine(w, h, rot);
    const m = rasterScreenMatrix(aff, ppu, cx, cy);
    for (const [u, v] of [[0, 0], [w, 0], [w, h], [0, h], [37, 81]]) {
      const [px, py] = rotatePoint(u, v, w, h, rot);
      // аффинное отображение = rotatePoint
      assert.ok(approx(aff.a * u + aff.c * v + aff.e, px), `aff x rot ${rot}`);
      assert.ok(approx(aff.b * u + aff.d * v + aff.f, py), `aff y rot ${rot}`);
      // CTM Canvas2D: пиксель растра (u,v) → та же экранная точка, что и локальный (px,py) части
      const sx = m.a * u + m.c * v + m.e;
      const sy = m.b * u + m.d * v + m.f;
      assert.ok(approx(sx, cx + ppu * px), `screen x rot ${rot}: ${sx} vs ${cx + ppu * px}`);
      assert.ok(approx(sy, cy + ppu * py), `screen y rot ${rot}: ${sy} vs ${cy + ppu * py}`);
    }
    // UV-путь three.js использует toOriginal: точка повёрнутой части → пиксель листа
    const [lx, ly] = [73.5, 19.25];
    const [ou, ov] = toOriginal(lx, ly, w, h, rot);
    const [backX, backY] = rotatePoint(ou, ov, w, h, rot);
    assert.ok(approxPt([backX, backY], [lx, ly]), `UV roundtrip rot ${rot}`);
  }
});

/* ─────────────────────────── netRooms: имена, флаги, поворот ─────────────────────────── */

test('normalizeNetRooms: name = displayLabel || name || label, поворот center, без фильтра по буквам', () => {
  const rooms = normalizeNetRooms([
    { id: 'r:420', name: '420', center: [10, 20] },
    { id: 'r:420u', displayLabel: '420ю', label: '420 (старое)', center: [10, 20], sheet: 118 },
    { id: 'r:label', label: '1015л', point: [200, 100] },
    { id: 'r:letter', name: '427Ю', center: [0, 0] }, // буква в другом регистре — не повод отбрасывать
    { id: 'r:suffix', displayLabel: '431а', name: '431a', label: '431a', center: [50, 25], inferred: true },
  ], 200, 100, 90);
  assert.equal(rooms.length, 5);
  assert.deepEqual(rooms[0], { id: 'r:420', name: '420', center: [80, 10], uncertain: false, inferred: false, sheet: null });
  assert.equal(rooms[1].name, '420ю');
  assert.equal(rooms[1].sheet, 118);
  assert.deepEqual(rooms[1].center, [80, 10]);
  assert.equal(rooms[2].name, '1015л');
  assert.deepEqual(rooms[2].center, [0, 200]); // (200,100) → (h-y=0, x=200)
  assert.equal(rooms[3].name, '427Ю');
  assert.equal(rooms[4].name, '431а');
  assert.equal(rooms[4].inferred, true);
  assert.equal(rooms[4].center !== undefined, true);
});

test('normalizeNetRooms: uncertain (без имени можно) и inferred; мусорные записи отбрасываются', () => {
  const rooms = normalizeNetRooms([
    { id: 'u:1', uncertain: true, center: [5, 5], inferred: true }, // флаги вместе → uncertain старше
    { id: 'u:2', uncertain: true, name: '???', label: '?', point: [100, 50] },
    { id: 'i:1', name: '420', inferred: true, center: [10, 20] },
    { id: 'bad:1', name: '', center: [1, 1] },        // не uncertain и без имени — нельзя подписать
    { id: 'bad:2', name: '420', center: ['x', 1] },   // нечисловой центр
    { id: 'bad:3', name: '420' },                      // нет center/point
    null, 'строка', 42,
  ], 100, 50, 180);
  assert.equal(rooms.length, 3);
  assert.deepEqual(rooms[0], { id: 'u:1', name: '', center: [95, 45], uncertain: true, inferred: false, sheet: null });
  assert.equal(rooms[1].uncertain, true);
  assert.equal(rooms[1].inferred, false);
  assert.deepEqual(rooms[1].center, [0, 0]);
  assert.equal(rooms[2].inferred, true);
  assert.equal(rooms[2].uncertain, false);
  assert.deepEqual(rooms[2].center, [90, 30]);
});

test('roomDisplay: «?» с доступным текстом «Номер не подтверждён» vs приглушённое «≈номер»', () => {
  const u = roomDisplay({ name: '', uncertain: true });
  assert.deepEqual(u, {
    text: '?',
    ariaLabel: UNCERTAIN_LABEL,
    title: 'Номер не подтверждён',
    interactive: false,
    uncertain: true,
    inferred: false,
    muted: true,
  });
  assert.equal(UNCERTAIN_LABEL, 'Номер не подтверждён');

  const plain = roomDisplay({ name: '420' });
  assert.equal(plain.text, '420');
  assert.equal(plain.interactive, true);
  assert.equal(plain.inferred, false);
  assert.equal(plain.muted, false);
  assert.equal(plain.ariaLabel, 'Номер 420: показать на плане');

  const inf = roomDisplay({ name: '431а', inferred: true });
  assert.equal(inf.text, '≈431а');
  assert.equal(inf.interactive, true);
  assert.equal(inf.inferred, true);
  assert.equal(inf.muted, true);
  assert.match(inf.ariaLabel, /предположительно/);
  assert.match(inf.title, /Предположительно/);

  // уже стоящий «≈» не удваиваем
  assert.equal(roomDisplay({ name: '≈431а', inferred: true }).text, '≈431а');
  assert.equal(roomDisplay(null), null);
  assert.equal(roomDisplay({ name: '   ' }), null);
});

test('normalizeNetRooms: алиасы сохраняются только непустые (для сопоставления с комнатой по имени)', () => {
  const rooms = normalizeNetRooms([
    { id: 'l:22:330аю', name: '330юа', center: [10, 20], aliases: ['330аю', ' 330юа ', '', 5, null] },
    { id: 'p:120:345', name: '345', center: [10, 20], aliases: [] },
    { id: 'p:120:300', name: '300', center: [10, 20] },
  ], 100, 50, 0);
  assert.equal(rooms.length, 3);
  assert.deepEqual(rooms[0].aliases, ['330аю', '330юа']);
  assert.equal('aliases' in rooms[1], false, 'пустые алиасы не добавляют поле');
  assert.equal('aliases' in rooms[2], false);
  assert.deepEqual({ ...rooms[0], aliases: undefined }, { id: 'l:22:330аю', name: '330юа', center: [10, 20], uncertain: false, inferred: false, sheet: null, aliases: undefined });
});

test('collectLabels: id сети ≠ nodeId полигона — сопоставление по имени, похожие номера не путаются, алиасы — второй проход', () => {
  const mkRoom = (nodeId, name, x, y, half = 20) => ({
    nodeId, name, center: [x, y],
    polygon: [[x - half, y - half], [x + half, y - half], [x + half, y + half], [x - half, y + half]],
  });
  const interior = {
    id: 120, w: 2000, h: 1000, unit: 40,
    slabs: [[[0, 0], [2000, 0], [2000, 1000], [0, 1000]]], walls: [], doors: [], windows: [], stairs: [],
    rooms: [
      mkRoom('u:120:3', '300аю', 300, 300),
      mkRoom('u:120:32', '319ю', 600, 300),
      mkRoom('u:120:42', '330ю', 900, 300),
      mkRoom('u:120:43', '330юа', 1200, 300),
      mkRoom('u:120:56', '339ю', 300, 700),
      mkRoom('u:120:58', '339аю', 600, 700),
      mkRoom('u:120:59', '345', 900, 700),
      mkRoom('u:120:48', '325ю', 1200, 700),
      mkRoom('u:120:49', '325юв', 1500, 700, 12),
      mkRoom('u:120:62', 'Ж', 1700, 300, 10),
    ],
  };
  const netRooms = [
    { id: 'l:22:300аю', name: '300аю', center: [1, 1], sheet: 120 },
    { id: 'p:120:319', name: '319', center: [1, 1], sheet: 120 },          // дворцовый 319 — не 319ю
    { id: 'p:120:330', name: '330', center: [1, 1], sheet: 120 },          // дворцовый 330 — не 330ю
    { id: 'l:22:330аю', name: '330юа', center: [1, 1], sheet: 120, aliases: ['330аю', '330юа'] },
    { id: 'poi:120:339ю', name: '339ю', center: [1, 1], sheet: 120, aliases: ['Студенческий совет'] },
    { id: 'p:120:339аю', name: '339юа', center: [1, 1], sheet: 120, aliases: ['339аю'] }, // алиас → 339аю
    { id: 'p:120:345', name: '345', center: [1, 1], sheet: 120, aliases: ['345 ГУК', '345ю', 'читальный зал'] },
    { id: 'p:120:345э', name: '345э', center: [1, 1], sheet: 120 },        // 345э — не 345
    { id: 'p:120:325ю', name: '325ю', center: [1, 1], sheet: 120 },
    { id: 'p:120:325юв', name: '325юв', center: [1, 1], sheet: 120, aliases: ['325вю'] },
    { id: 'p:120:wc', name: 'Ж', center: [1, 1], sheet: 120, aliases: ['женский туалет', 'санузел Ж'] },
    { id: 'p:120:stol', name: 'Столовая', center: [1, 1], sheet: 120, aliases: ['столовая южного крыла'] },
  ];
  const res = normalizeLevel({
    id: 120, label: '3', w: 2000, h: 1000, walls: [],
    slabs: [[[0, 0], [2000, 0], [2000, 1000], [0, 1000]]], imageUrl: 'plans/120.svg',
    interior, netRooms,
  });
  assert.ok(res.norm, JSON.stringify(res.error));
  const labels = collectLabels(res.norm);
  const byId = new Map(labels.map((l) => [l.id, l]));
  const [U, cx, cy] = [res.norm.U, 1000, 500];
  const at = (x, y) => [(x - cx) / U, (y - cy) / U];
  const expectHit = (id, nodeId, match, x, y) => {
    const l = byId.get(id);
    assert.ok(l, `метка ${id}`);
    assert.equal(l.uncertain, false);
    assert.equal(l.scheme120, true);
    assert.equal(l.nodeId, nodeId, `${id} → ${nodeId}`);
    assert.equal(l.match, match, `${id}: способ ${match}`);
    const [wx, wz] = at(x, y);
    assert.ok(approx(l.x, wx, 1e-9) && approx(l.z, wz, 1e-9), `${id}: центр комнаты (${x},${y})`);
  };
  expectHit('l:22:300аю', 'u:120:3', 'name', 300, 300);
  expectHit('l:22:330аю', 'u:120:43', 'name', 1200, 300);     // 330юа, не 330ю
  expectHit('poi:120:339ю', 'u:120:56', 'name', 300, 700);    // 339ю, не 339аю
  expectHit('p:120:339аю', 'u:120:58', 'alias', 600, 700);    // по алиасу, не по чужому имени
  expectHit('p:120:345', 'u:120:59', 'name', 900, 700);
  expectHit('p:120:325ю', 'u:120:48', 'name', 1200, 700);
  expectHit('p:120:325юв', 'u:120:49', 'name', 1500, 700);
  expectHit('p:120:wc', 'u:120:62', 'name', 1700, 300);
  // Номера, которых нет на листе 120 (319, 330, 345э), и «Столовая» без полигона остаются без комнаты:
  // метка берёт center сети, а не чужой полигон.
  for (const id of ['p:120:319', 'p:120:330', 'p:120:345э', 'p:120:stol']) {
    const l = byId.get(id);
    assert.ok(l, `метка ${id}`);
    assert.equal(l.nodeId, null, `${id}: не привязана к чужому полигону`);
    assert.equal(l.match, null);
    const [wx, wz] = at(1, 1);
    assert.ok(approx(l.x, wx, 1e-9) && approx(l.z, wz, 1e-9), `${id}: запасной center сети`);
  }
  // Каждая комната использована не более одного раза; 319ю и 330ю не получили меток-двойников.
  const used = labels.map((l) => l.nodeId).filter(Boolean);
  assert.equal(new Set(used).size, used.length, 'полигоны не переиспользуются');
  assert.ok(!labels.some((l) => l.name === '319' && l.nodeId === 'u:120:32'), '319 не подменяет 319ю');
  assert.ok(!labels.some((l) => l.name === '330' && l.nodeId === 'u:120:42'), '330 не подменяет 330ю');
});

/* ─────────────────────────── normalizeLevel: составной план с rotate ─────────────────────────── */

test('normalizeLevel: rotate 90/180/270 применяется к slabs, netRooms, bbox; interior только при rotate 0', () => {
  const level = {
    id: 9101,
    label: '1 этаж · синтетика',
    // w/h не заданы — должны вывестись из повёрнутых частей: ox + w'*scale
    parts: [
      part({
        level: 118, w: 200, h: 100, rotate: 90, scale: 2, offset: [50, 30],
        netRooms: [
          { id: 'r:1', displayLabel: '101', label: '101-старое', center: [10, 20] },
          { id: 'u:1', uncertain: true, center: [200, 100], inferred: true },
        ],
        interior: { broken: true }, // у повёрнутой части (90°) interior игнорируется целиком
      }),
      part({
        level: 75, w: 120, h: 60, rotate: 180, scale: 1, offset: [500, 0],
        netRooms: [{ id: 'r:2', name: '202', center: [5, 7] }],
        interior: interiorFor(120, 60, '202'), // тоже отбрасывается: поворот 180°
      }),
      part({
        level: 109, w: 80, h: 40, rotate: 270, scale: 1.5, offset: [700, 10],
        netRooms: [{ id: 'r:3', name: '303', point: [10, 5] }],
      }),
      part({
        level: 21, w: 50, h: 20, rotate: 0, scale: 1, offset: [900, 0],
        netRooms: [{ id: 'r:4', name: '404', center: [1, 2], sheet: 21 }],
        interior: interiorFor(50, 20, '404'), // rotate 0 — ручная 3D-часть сохраняет interior (как 78/103/121 в 9104)
      }),
    ],
  };
  const res = normalizeLevel(level);
  assert.ok(res.norm, JSON.stringify(res.error));
  const { norm, counts, manual } = res;
  assert.equal(manual, true, 'часть с rotate 0 и interior остаётся ручной 3D-геометрией');
  assert.equal(counts.parts, 4);
  assert.equal(counts.manualParts, 1);
  assert.equal(counts.rasterParts, 3);
  assert.equal(norm.meters, true);
  assert.equal(norm.U, 10); // d.s * interior.unit = 1 * 10
  assert.equal(norm.W, 950);  // max(50+100*2, 500+120, 700+40*1.5, 900+50)
  assert.equal(norm.H, 430);  // max(30+200*2, 0+60, 10+80*1.5, 20)

  const [a, b, c, d] = norm.parts;
  // ── часть A: rotate 90, исходный лист 200×100 → локальные 100×200
  assert.equal(a.rot, 90);
  assert.deepEqual([a.w, a.h, a.rw, a.rh], [100, 200, 200, 100]);
  assert.deepEqual([a.ox, a.oy, a.s], [50, 30, 2]);
  assert.equal(a.interior, undefined);
  // slabs повёрнуты: (0,0),(200,0),(200,100),(0,100) → (100,0),(100,200),(0,200),(0,0)
  assert.ok(approxPt(a.slabs[0][0], [100, 0]) && approxPt(a.slabs[0][1], [100, 200]) && approxPt(a.slabs[0][2], [0, 200]) && approxPt(a.slabs[0][3], [0, 0]));
  assert.deepEqual(a.netRooms[0], { id: 'r:1', name: '101', center: [80, 10], uncertain: false, inferred: false, sheet: null });
  assert.deepEqual(a.netRooms[1], { id: 'u:1', name: '', center: [0, 200], uncertain: true, inferred: false, sheet: null });

  // ── часть B: rotate 180
  assert.equal(b.rot, 180);
  assert.deepEqual([b.w, b.h, b.rw, b.rh], [120, 60, 120, 60]);
  assert.equal(b.interior, undefined);
  assert.deepEqual(b.slabs[0], [[120, 60], [0, 60], [0, 0], [120, 0]]);
  assert.deepEqual(b.netRooms[0].center, [115, 53]);

  // ── часть C: rotate 270, исходный лист 80×40 → локальные 40×80
  assert.equal(c.rot, 270);
  assert.deepEqual([c.w, c.h, c.rw, c.rh], [40, 80, 80, 40]);
  assert.deepEqual(c.slabs[0], [[0, 80], [0, 0], [40, 0], [40, 80]]);
  assert.deepEqual(c.netRooms[0].center, [5, 70]); // (10,5) → (y=5, w-x=70)

  // ── часть D: rotate 0 — interior СОХРАНЯЕТСЯ (ручная 3D-часть), не повёрнута
  assert.equal(d.rot, 0);
  assert.ok(d.interior && d.interior.rooms.length === 1 && d.interior.rooms[0].name === '404');
  assert.deepEqual([d.w, d.h, d.rw, d.rh], [50, 20, 50, 20]);
  assert.deepEqual(d.netRooms[0], { id: 'r:4', name: '404', center: [1, 2], uncertain: false, inferred: false, sheet: 21 });
});

test('normalizeLevel: rotate принимает числовую строку, мусор — INVALID_LEVEL', () => {
  const mk = (rotate) => ({ id: 1, label: 'x', w: 300, h: 200, parts: [part({ level: 1, w: 100, h: 50, rotate, offset: [0, 0], scale: 1 })] });
  const okRes = normalizeLevel(mk('270'));
  assert.ok(okRes.norm, JSON.stringify(okRes.error));
  assert.equal(okRes.norm.parts[0].rot, 270);
  assert.deepEqual([okRes.norm.parts[0].w, okRes.norm.parts[0].h], [50, 100]);
  for (const bad of [45, -90, 360, 90.5, 'abc', '', true]) {
    const r = normalizeLevel(mk(bad));
    assert.ok(r.error, `rotate=${JSON.stringify(bad)} должен быть ошибкой`);
    assert.equal(r.error.code, 'INVALID_LEVEL');
    assert.equal(r.error.message, 'Некорректный поворот части этажа');
  }
});

test('normalizeLevel: clip задаётся в общих координатах уровня и применяется ПОСЛЕ поворота/scale/offset', () => {
  // лист 200×100, rotate 90 → локальные 100×200; scale 2, offset [50, 30]
  // общие координаты плиты: x 50..250, y 30..430; clip [60..160]×[100..300] → локальные x' 5..55, y' 35..135
  const res = normalizeLevel({
    id: 1, label: 'clip', w: 300, h: 500,
    parts: [part({
      level: 118, w: 200, h: 100, rotate: 90, scale: 2, offset: [50, 30],
      clip: { x0: 60, x1: 160, y0: 100, y1: 300 },
      netRooms: [
        { id: 'in', name: 'внутри', center: [50, 50] },   // → лок. (50, 50) → общ. (150, 130) — внутри clip
        { id: 'out', name: 'снаружи', center: [0, 0] },   // → лок. (100, 0) → общ. (250, 30) — вне clip
      ],
    })],
  });
  assert.ok(res.norm, JSON.stringify(res.error));
  const p = res.norm.parts[0];
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (const [x, y] of p.slabs[0]) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
  assert.ok(approxPt([x0, y0], [5, 35], 1e-6), `bbox ${x0},${y0}`);
  assert.ok(approxPt([x1, y1], [55, 135], 1e-6), `bbox ${x1},${y1}`);
  assert.equal(p.netRooms.length, 1);
  assert.equal(p.netRooms[0].id, 'in');
  assert.deepEqual(p.netRooms[0].center, [50, 50]); // координата остаётся в локальной (повёрнутой) системе
  // явный шов сохранён отдельно: полный прямоугольник листа, обрезанный ТОЛЬКО clip (без автостен)
  assert.deepEqual(p.clip, { x0: 60, y0: 100, x1: 160, y1: 300 });
  assert.ok(Array.isArray(p.rasterClip) && p.rasterClip.length === 4, 'rasterClip — прямоугольник полного листа по шву');
  let rx0 = Infinity, rx1 = -Infinity, ry0 = Infinity, ry1 = -Infinity;
  for (const [x, y] of p.rasterClip) { rx0 = Math.min(rx0, x); rx1 = Math.max(rx1, x); ry0 = Math.min(ry0, y); ry1 = Math.max(ry1, y); }
  assert.ok(approxPt([rx0, ry0], [5, 35], 1e-6) && approxPt([rx1, ry1], [55, 135], 1e-6), 'rasterClip совпадает с локальными границами шва');
});

test('normalizeLevel: ручные 3D-планы и прежние склейки без rotate не меняются', () => {
  // одиночный ручной лист
  const single = normalizeLevel({
    id: 121, label: '4', w: 80, h: 40,
    slabs: [rect(80, 40)], walls: [], imageUrl: 'atlas/121.webp',
    interior: interiorFor(80, 40, '420'),
    netRooms: [{ id: 'r:420', name: '420', center: [20, 20] }],
  });
  assert.ok(single.norm, JSON.stringify(single.error));
  assert.equal(single.manual, true);
  const sp = single.norm.parts[0];
  assert.equal(sp.rot, 0);
  assert.deepEqual([sp.w, sp.h, sp.rw, sp.rh], [80, 40, 80, 40]);
  assert.ok(sp.interior && sp.interior.rooms.length === 1);
  assert.deepEqual(sp.netRooms[0].center, [20, 20]);

  // прежняя склейка: у части нет поля rotate → interior сохраняется
  const legacy = normalizeLevel({
    id: 9104, label: '4 этаж', w: 400, h: 200,
    parts: [
      { ...part({ level: 121, w: 100, h: 50, rotate: undefined, offset: [0, 0], scale: 2 }), interior: interiorFor(100, 50, '420') },
      part({ level: 103, w: 100, h: 50, offset: [200, 0], scale: 1 }),
    ],
  });
  // rotate: undefined в объекте — поле фактически отсутствует (как в старом composites.json)
  assert.ok(legacy.norm, JSON.stringify(legacy.error));
  assert.equal(legacy.manual, true);
  assert.equal(legacy.norm.parts[0].interior !== undefined, true);
  assert.equal(legacy.norm.parts[0].rot, 0);
  assert.equal(legacy.norm.parts[0].interior.rooms[0].name, '420');
});

test('normalizeLevel: реальные части composites.json (ГУК 1–5) нормализуются; rotate учитывается', () => {
  const comps = readJson('public/data/composites.json');
  const atlas = readJson('public/atlas/index.json');
  const dims = new Map();
  for (const b of atlas.buildings) for (const l of b.levels) dims.set(l.id, [l.w, l.h]);
  assert.ok(comps.composites.length >= 3);
  for (const comp of comps.composites.slice(0, 3)) {
    const parts = comp.parts.map((p) => {
      const [w, h] = dims.get(p.level) || [comp.w, comp.h];
      return part({
        level: p.level, w, h, offset: p.offset, scale: p.scale,
        ...(p.rotate != null ? { rotate: p.rotate } : {}),
      });
    });
    const res = normalizeLevel({ id: comp.id, label: comp.label, w: comp.w, h: comp.h, parts });
    assert.ok(res.norm, `composite ${comp.id}: ${JSON.stringify(res.error)}`);
    assert.equal(res.manual, false);
    assert.equal(res.norm.parts.length, comp.parts.length);
    for (let i = 0; i < parts.length; i++) {
      const rot = Number(comp.parts[i].rotate) || 0;
      const [ew, eh] = rotatedSize(parts[i].w, parts[i].h, rot);
      assert.deepEqual([res.norm.parts[i].w, res.norm.parts[i].h], [ew, eh]);
      assert.deepEqual([res.norm.parts[i].rw, res.norm.parts[i].rh], [parts[i].w, parts[i].h]);
      assert.equal(res.norm.parts[i].rot, rot);
    }
  }
});

test('normalizeLevel 9104: ручные 3D-части 78+103+121 сохраняют interior, клуб 69 (rotate 270) — растр; швы joints.md', () => {
  const comps = readJson('public/data/composites.json');
  const atlas = readJson('public/atlas/index.json');
  const dims = new Map();
  for (const b of atlas.buildings) for (const l of b.levels) dims.set(l.id, [l.w, l.h]);
  const comp = comps.composites.find((c) => c.id === 9104);
  const tower = comp.parts.find((p) => p.role === 'tower');
  const XL = tower.offset[0] + comps.anchors.left[0];
  const XR = tower.offset[0] + comps.anchors.right[0];
  const inter = new Map([121, 78, 103].map((id) => [id, readJson(`public/interiors/${id}.json`)]));
  const clipFor = (role) => (role === 'south' ? { x1: XL } : role === 'tower' ? { x0: XL, x1: XR } : role === 'north' ? { x0: XR } : undefined);
  // как app.js: rotate передаётся числом (0 для старых трёх), clip — швы joints.md, interior — из /interiors/
  const parts = comp.parts.map((p) => {
    const [w, h] = dims.get(p.level);
    return part({
      level: p.level, w, h, slabs: [rect(w, h)], walls: [], offset: p.offset, scale: p.scale,
      rotate: Number.isFinite(Number(p.rotate)) ? Number(p.rotate) : 0,
      clip: clipFor(p.role),
      interior: inter.get(p.level),
    });
  });
  const res = normalizeLevel({ id: comp.id, label: comp.label, w: comp.w, h: comp.h, parts });
  assert.ok(res.norm, JSON.stringify(res.error));
  assert.equal(res.manual, true, '4 этаж снова ручной 3D-план (объёмные стены/пороги)');
  assert.equal(res.counts.parts, 4);
  assert.equal(res.counts.manualParts, 3);
  assert.equal(res.counts.rasterParts, 1);
  const [south, towerP, north, club] = res.norm.parts;
  for (const p of [south, towerP, north]) {
    assert.equal(p.rot, 0);
    assert.ok(p.interior && p.interior.walls.length > 0 && p.interior.rooms.length > 0, `ручная геометрия листа ${p.rw}×${p.rh} на месте`);
    assert.ok(Array.isArray(p.rasterClip) && p.rasterClip.length === 4, 'растр части режется только явным швом joints.md');
  }
  assert.equal(club.rot, 270);
  assert.equal(club.interior, undefined);
  assert.equal(club.rasterClip, undefined);
  assert.deepEqual([club.ox, club.oy], [15930, 0]);
  assert.ok(approx(res.norm.U, south.s * south.interior.unit, 1e-9), 'U — общий масштаб метров (высотка листа 121)');
  // внутренние плиты ручных частей обрезаны швами joints.md (XL/XR), как и растр
  const commonX = (p, lx) => p.ox + lx * p.s;
  let maxS = -Infinity;
  for (const poly of south.interior.slabs) for (const [x] of poly) maxS = Math.max(maxS, commonX(south, x));
  assert.ok(maxS <= XL + 1e-6, `south interior slab ≤ XL (${maxS} ≤ ${XL})`);
  let minN = Infinity;
  for (const poly of north.interior.slabs) for (const [x] of poly) minN = Math.min(minN, commonX(north, x));
  assert.ok(minN >= XR - 1e-6, `north interior slab ≥ XR (${minN} ≥ ${XR})`);
  // та же сборка без rotate-числа у старых частей (rotate отсутствует) тоже manual
  const partsNoRot = comp.parts.map((p) => {
    const [w, h] = dims.get(p.level);
    return part({ level: p.level, w, h, slabs: [rect(w, h)], walls: [], offset: p.offset, scale: p.scale, ...(p.rotate != null ? { rotate: p.rotate } : {}), clip: clipFor(p.role), interior: inter.get(p.level) });
  });
  const res2 = normalizeLevel({ id: comp.id, label: comp.label, w: comp.w, h: comp.h, parts: partsNoRot });
  assert.ok(res2.norm && res2.manual && res2.counts.manualParts === 3 && res2.counts.rasterParts === 1);
});

test('9103/120: ручное крыло сохраняет clip-шов X=6944.56, у дворца 111 вычитаются только 3 занятых прямоугольника 120', () => {
  // Локальные прямоугольники 120 (x0,y0,x1,y1): тело, узел Д до шва и узкая полоса
  // выступа x=3954..3995 / y=0..950; верх слева пуст.
  assert.deepEqual(SCHEME120_FOOTPRINT.map((r) => [...r]), [[0, 380, 3954, 3512], [3180, 0, 3954, 380], [3954, 0, 3995, 950]]);
  const rect4096 = [[0, 0], [4096, 0], [4096, 3512], [0, 3512]];
  const interior120 = {
    id: 120, w: 4096, h: 3512, unit: 40.3,
    slabs: [rect4096],
    walls: [],
    rooms: [{ name: '', nodeId: 'u:120:1', center: [500, 900], polygon: [[450, 850], [550, 850], [550, 950], [450, 950]] }],
    doors: [], windows: [], stairs: [],
  };
  const XL = 6944.56;
  const mk = (over) => ({
    w: over.w, h: over.h, slabs: [rect(over.w, over.h)], walls: [],
    imageUrl: `atlas/${over.level}.webp`, ...over,
  });
  const partsSynthetic = [
    mk({ level: 120, w: 4096, h: 3512, rotate: 0, offset: [460, 6471.42], scale: 1.64, clip: { x1: XL }, interior: interior120, imageUrl: 'plans/120.svg', netRooms: [{ id: 'u:120:1', uncertain: true, center: [3900, 100], sheet: 120 }] }),
    mk({ level: 77, w: 3281, h: 2107, rotate: 0, offset: [6842.56, 8261.22], scale: 1, clip: { x0: XL, x1: 10026.56 } }),
    mk({ level: 111, w: 4096, h: 1629, rotate: 180, offset: [47.56, 0], scale: 4.12 }),
  ];
  const res = normalizeLevel({ id: 9103, label: '3 этаж · 5 частей', w: 16924, h: 12232, parts: partsSynthetic });
  assert.ok(res.norm, JSON.stringify(res.error));
  assert.equal(res.manual, true);
  assert.equal(res.counts.manualParts, 1);
  assert.equal(res.counts.rasterParts, 2);
  const [south, tower, palace] = res.norm.parts;
  // Шов с 77 — строго X=6944.56 и у ручной части .clip (не только .rasterClip), и у растра башни.
  assert.equal(south.rot, 0);
  assert.ok(south.clip && south.clip.x1 === XL, 'у ручной 120 .clip.x1 = 6944.56');
  assert.ok(approx(south.ox + 3954 * south.s, XL, 1e-9), 'локальный шов 3954·1.64+460 = 6944.56');
  assert.ok(approx(tower.ox + 102 * tower.s, XL, 1e-9), 'шов башни 102+6842.56 = 6944.56');
  assert.ok(tower.clip && tower.clip.x0 === XL);
  const boxOf = (poly) => {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const [x, y] of poly) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
    return { x0, y0, x1, y1 };
  };
  // Ручная часть обрезана по шву: rasterClip и interior.slabs не правее 3954 (локально).
  const sBox = boxOf(south.rasterClip);
  assert.ok(approx(sBox.x1, 3954, 1e-6) && approx(sBox.x0, 0, 1e-6), 'rasterClip 120 обрезан по 3954');
  // Геометрия 120 в сборке: ниже y=950 — прежний шов 3954, выше — край сохраняется до 3995.
  let maxTop = -Infinity, maxBottom = -Infinity;
  for (const poly of south.interior.slabs) for (const [x, y] of poly) {
    if (y > 950 + 1e-6) maxBottom = Math.max(maxBottom, x);
    if (y <= 950 + 1e-6) maxTop = Math.max(maxTop, x);
  }
  assert.ok(maxBottom <= 3954 + 1e-6, `interior.slabs 120 ниже y=950 ≤ 3954 (${maxBottom})`);
  assert.ok(maxTop <= 3995 + 1e-6, `interior.slabs 120 выше y=950 ≤ 3995 (${maxTop})`);
  const slabCovers = (x, y) => south.interior.slabs.some((poly) => pointInPoly([x, y], poly));
  assert.ok(slabCovers(3971, 125), 'плита 120 сохраняет выступ X3971, Y=125');
  assert.ok(slabCovers(3953.9, 1570), 'плита 120 доходит до замка шва X=3954, Y=1570');
  assert.ok(!slabCovers(3954.1, 1570), 'плита 120 не заходит за шов X=3954, Y=1570');
  assert.ok(!slabCovers(3960, 1200), 'плита 120 обрезана по шву 3954 ниже y=950');
  // nodeId комнаты сохраняется после applyPartClip.
  assert.equal(south.interior.rooms[0].nodeId, 'u:120:1');
  // Белый растр 120 в 9103 (2D/fallback) режется по трём занятым прямоугольникам:
  // верхний левый угол пуст и не перекрывает стену 313 дворца 111.
  assert.ok(Array.isArray(south.rasterClips) && south.rasterClips.length === 3, 'растр 120 в сборке — 3 занятых прямоугольника');
  const southBoxes = south.rasterClips.map((poly) => boxOf(poly.map(([lx, ly]) => [south.ox + lx * south.s, south.oy + ly * south.s])));
  const southCovers = (x, y) => southBoxes.some((r) => x >= r.x0 - 1e-6 && x <= r.x1 + 1e-6 && y >= r.y0 - 1e-6 && y <= r.y1 + 1e-6);
  assert.ok(!southCovers(1000, 6600), 'верхний левый угол 120 не в белом растре сборки');
  assert.ok(southCovers(1000, 8000) && southCovers(6000, 6600), 'тело и узел Д 120 в растре сохранены');
  assert.ok(southCovers(6975, 6600), 'полоса выступа 120 (x 3954..3995, y 0..950) в растре сохранена');
  const stripBox = southBoxes.find((r) => r.x0 >= XL - 1e-6);
  assert.ok(stripBox && approx(stripBox.x1, 460 + 3995 * 1.64, 1e-6) && approx(stripBox.y1, 6471.42 + 950 * 1.64, 1e-6), 'границы полосы выступа в общих координатах');
  for (const r of southBoxes.filter((b) => b !== stripBox)) assert.ok(r.x1 <= XL + 1e-6, `тело/верх 120 не правее шва ${XL} (${r.x1})`);
  // Башня 77 не пересекает 120: единственный кусок растра — прежний полный (x 102..3184).
  assert.equal(tower.rasterClips.length, 1);
  const tBox = boxOf(tower.rasterClips[0]);
  assert.ok(approx(tBox.x0, 102, 1e-6) && approx(tBox.x1, 3184, 1e-6) && approx(tBox.y0, 0, 1e-6) && approx(tBox.y1, 2107, 1e-6));
  // Дворец 111: вычтены ровно три прямоугольника 120 в общих координатах, не весь bbox.
  assert.ok(palace.rasterClips.length >= 2, 'у дворца несколько кусков после вычитания');
  const holes = scheme120FootprintCommon({ ox: 460, oy: 6471.42, scale: 1.64 });
  assert.equal(holes.length, 3);
  const commonRects = palace.rasterClips.map((poly) => boxOf(poly.map(([lx, ly]) => [palace.ox + lx * palace.s, palace.oy + ly * palace.s])));
  const area = (r) => Math.max(0, r.x1 - r.x0) * Math.max(0, r.y1 - r.y0);
  const overlapArea = (a, b) => area({ x0: Math.max(a.x0, b.x0), x1: Math.min(a.x1, b.x1), y0: Math.max(a.y0, b.y0), y1: Math.min(a.y1, b.y1) });
  for (const cr of commonRects) for (const h of holes) assert.ok(overlapArea(cr, h) < 1e-4, 'кусок дворца не пересекает занятые прямоугольники 120');
  const fullPalace = { x0: 47.56, x1: 47.56 + 4096 * 4.12, y0: 0, y1: 1629 * 4.12 };
  const removed = holes.reduce((s, h) => s + overlapArea(fullPalace, h), 0);
  const sum = commonRects.reduce((s, r) => s + area(r), 0);
  assert.ok(approx(sum, area(fullPalace) - removed, 1e-3), `площадь дворца сохраняется без лишней обрезки: ${sum} vs ${area(fullPalace) - removed}`);
  // Точка стены 313 слева вверху (x≈1000, y≈6600) НЕ вычтена; точка узла Д (x≈6000, y≈6600) — вычтена.
  const covers = (r, x, y) => x >= r.x0 - 1e-6 && x <= r.x1 + 1e-6 && y >= r.y0 - 1e-6 && y <= r.y1 + 1e-6;
  assert.ok(commonRects.some((r) => covers(r, 1000, 6600)), 'верхняя левая часть дворца (стена 313) остаётся');
  assert.ok(!commonRects.some((r) => covers(r, 6000, 6600)), 'узел Д 120 вычтен из дворца');
  assert.ok(!commonRects.some((r) => covers(r, 6975, 6600)), 'полоса выступа 120 (x 3954..3995) вычтена из дворца');
  // collectLabels: «?» u:120:1 берёт центр из комнаты по nodeId, а не из сети.
  const lab = collectLabels(res.norm).find((l) => l.id === 'u:120:1');
  const U = res.norm.U;
  const wx = ((south.ox + 500 * south.s) - res.norm.W / 2) / U;
  const wz = ((south.oy + 900 * south.s) - res.norm.H / 2) / U;
  assert.ok(lab && approx(lab.x, wx, 1e-9) && approx(lab.z, wz, 1e-9), 'метка u:120:1 привязана к комнате по nodeId, а не к center сети');
  assert.equal(lab.uncertain, true, 'флаг uncertain сохраняется');
  assert.equal(lab.scheme120, true, 'метка ручной части 120 помечена scheme120 (щадящий режим «?»)');
  // Чужой лист (без ручной части 120): метка не получает scheme120.
  const res224 = normalizeLevel({
    id: 224, label: '2', w: 100, h: 100, walls: [], slabs: [rect(100, 100)], imageUrl: 'atlas/224.webp',
    netRooms: [{ id: 'u:224:1', uncertain: true, center: [50, 50] }],
  });
  assert.ok(res224.norm);
  const l224 = collectLabels(res224.norm).find((l) => l.id === 'u:224:1');
  assert.ok(l224 && l224.uncertain === true && l224.scheme120 === false, 'чужой лист не помечается scheme120');
  // 9104 не меняется: у клуба 69 rasterClips не появляется.
  const comps = readJson('public/data/composites.json');
  const atlas = readJson('public/atlas/index.json');
  const dims = new Map();
  for (const b of atlas.buildings) for (const l of b.levels) dims.set(l.id, [l.w, l.h]);
  const comp4 = comps.composites.find((c) => c.id === 9104);
  const tower4 = comp4.parts.find((p) => p.role === 'tower');
  const XL4 = tower4.offset[0] + comps.anchors.left[0];
  const XR4 = tower4.offset[0] + comps.anchors.right[0];
  const inter4 = new Map([121, 78, 103].map((id) => [id, readJson(`public/interiors/${id}.json`)]));
  const clip4 = (role) => (role === 'south' ? { x1: XL4 } : role === 'tower' ? { x0: XL4, x1: XR4 } : role === 'north' ? { x0: XR4 } : undefined);
  const parts4 = comp4.parts.map((p) => {
    const [w, h] = dims.get(p.level);
    return part({ level: p.level, w, h, offset: p.offset, scale: p.scale, rotate: Number.isFinite(Number(p.rotate)) ? Number(p.rotate) : 0, clip: clip4(p.role), interior: inter4.get(p.level) });
  });
  const res4 = normalizeLevel({ id: 9104, label: comp4.label, w: comp4.w, h: comp4.h, parts: parts4 });
  assert.ok(res4.norm);
  for (const p of res4.norm.parts) assert.equal(p.rasterClips, undefined, '9104: rasterClips не добавляется');
});

test('9103/120: L-срез геометрии — верхние вершины X>3954 сохранены, шов 3954 ниже y=950, замок (3954,1570) держит', () => {
  const XL = 6944.56;
  const topWall = [[3900, 100], [3980, 100], [3980, 300], [3900, 300]];
  const stripWall = [[3960, 400], [3985, 400], [3985, 900], [3960, 900]];
  const lowWall = [[3930, 1100], [3970, 1100], [3970, 1200], [3930, 1200]];
  const slab = [[0, 0], [3990, 0], [3990, 3512], [0, 3512]];
  const interior120 = {
    id: 120, w: 4096, h: 3512, unit: 40.3,
    slabs: [slab], walls: [topWall, stripWall, lowWall],
    rooms: [{ name: '', nodeId: 'u:120:1', center: [3900, 1300], polygon: [[3850, 1250], [3940, 1250], [3940, 1350], [3850, 1350]] }],
    doors: [[3940, 1500, 3980, 1500]], windows: [[3956, 500, 3990, 500]],
    stairs: [],
  };
  const mk = (over) => ({ w: over.w, h: over.h, slabs: [rect(over.w, over.h)], walls: [], imageUrl: `atlas/${over.level}.webp`, ...over });
  const res = normalizeLevel({
    id: 9103, label: '3 этаж · 5 частей', w: 16924, h: 12232,
    parts: [
      mk({ level: 120, w: 4096, h: 3512, rotate: 0, offset: [460, 6471.42], scale: 1.64, clip: { x1: XL }, interior: interior120, imageUrl: 'plans/120.svg' }),
      mk({ level: 77, w: 3281, h: 2107, rotate: 0, offset: [6842.56, 8261.22], scale: 1, clip: { x0: XL, x1: 10026.56 } }),
    ],
  });
  assert.ok(res.norm, JSON.stringify(res.error));
  const south = res.norm.parts[0];
  assert.ok(south.clip && south.clip.x1 === XL, '.clip.x1 = 6944.56 (шов внизу не изменён)');
  const inter = south.interior;
  // Полигоны целиком поверх y=950 (maxY<=950): край X>3954 не обрезается, вершины целы.
  const keptTop = inter.walls.find((w) => w.some(([x, y]) => approx(x, 3980) && approx(y, 100)));
  assert.ok(keptTop, 'верхняя стена с выступом X=3980 сохранена');
  assert.ok(approx(polyArea(keptTop), 16000, 1e-6), 'площадь верхней стены не искажена');
  assert.ok(keptTop.some(([x, y]) => approx(x, 3980) && approx(y, 300)), 'верхние вершины выступа на месте');
  assert.ok(inter.walls.some((w) => w.some(([x, y]) => approx(x, 3985) && approx(y, 900))), 'полоса X=3985 (y=400..900) сохранена');
  // Стена ниже y=950 обрезана прежним швом 3954 без растяжения (ширина 40 → 24).
  const lowKept = inter.walls.find((w) => w.some(([x, y]) => y >= 1100 && y <= 1200 && x > 3935));
  assert.ok(lowKept, 'нижняя стена после среза на месте');
  let lowMaxX = -Infinity;
  for (const [x, y] of lowKept) { lowMaxX = Math.max(lowMaxX, x); assert.ok(y >= 1099 && y <= 1201, 'вершины нижней стены не растянуты по Y'); }
  assert.ok(lowMaxX <= 3954 + 1e-6 && polyArea(lowKept) > 0, `нижняя стена ≤ 3954 (${lowMaxX})`);
  // Сплошная плита: верхние вершины сохранены, нижняя часть — по шву; площадь = точное сечение L.
  const areaSum = inter.slabs.reduce((s, p) => s + polyArea(p), 0);
  const expectArea = 3990 * 950 + 3954 * (3512 - 950);
  assert.ok(approx(areaSum, expectArea, 1e-3), `площадь плиты после L-среза без излома/растяжения: ${areaSum} vs ${expectArea}`);
  const slabCover = (x, y) => inter.slabs.some((p) => pointInPoly([x, y], p));
  assert.ok(slabCover(3971, 125), 'синтетическая точка X3971, Y=125 внутри плиты 120');
  assert.ok(slabCover(3953.5, 1570), 'замок шва X=3954, Y=1570: плита доходит до шва слева');
  assert.ok(!slabCover(3954.5, 1570), 'замок шва X=3954, Y=1570: плита не заходит за шов справа');
  assert.ok(!slabCover(3965, 1200), 'ниже y=950 выступ X>3954 срезан');
  assert.ok(slabCover(3988, 940), 'верхняя часть плиты до X=3988 сохранена');
  assert.ok(!slabCover(3988, 960), 'граница среза плиты по y=950');
  // Комната (целиком в пределах шва) не изменилась; nodeId сохранён.
  const room = inter.rooms.find((r) => r.nodeId === 'u:120:1');
  assert.ok(room && room.polygon.length === 4 && room.polygon.every(([x]) => x <= 3954 + 1e-6));
  // Окно в верхней полосе сохраняет X>3954; дверь ниже y=950 обрезана швом 3954.
  const win = inter.windows[0];
  assert.ok(win && approx(Math.max(win[0], win[2]), 3990, 1e-6), 'окно верхней полосы сохраняет X=3990');
  const door = inter.doors[0];
  assert.ok(door && approx(Math.max(door[0], door[2]), 3954, 1e-6), 'дверь ниже y=950 обрезана швом 3954');
  // Белый растр 120: три непересекающихся прямоугольника, включая полосу 3954..3995 / y 0..950.
  const boxes = south.rasterClips.map((poly) => {
    const xs = poly.map(([x]) => x), ys = poly.map(([, y]) => y);
    return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)].map((v) => Number(v.toFixed(6)));
  }).sort((a, b) => a[0] - b[0]);
  assert.deepEqual(boxes, [[0, 380, 3954, 3512], [3180, 0, 3954, 380], [3954, 0, 3995, 950]]);
});

test('composites.json: 23 листа в 5 сборках, привязки joints.md (dx=460, dy, rotate 180/270), без «секций»', () => {
  const comps = readJson('public/data/composites.json');
  const atlas = readJson('public/atlas/index.json');
  const atlasIds = new Set();
  for (const b of atlas.buildings) for (const l of b.levels) atlasIds.add(l.id);
  // эталон из .studio/nav-ref/p2/joints.md: [role, level, rotate, scale, offset]
  const EXPECT = {
    9101: [1, 17157, 12598, [
      ['south', 118, 0, 1.63, [460, 6495.74]], ['tower', 75, 0, 1, [6882.89, 8295.92]],
      ['north', 109, 0, 1.775, [9885.84, 5980]], ['palace', 62, 180, 4.115, [51.95, 0]],
      ['club', 66, 270, 0.917, [15455, 3725]],
    ]],
    9102: [2, 16778, 12193, [
      ['south', 119, 0, 1.6, [460, 6420.62]], ['tower', 76, 0, 1, [6756.4, 8261.22]],
      ['north', 106, 0, 1.69, [9766.33, 5940]], ['palace', 64, 180, 4.075, [86.25, 0]],
      ['club', 67, 270, 0.924, [15296, 3704]],
    ]],
    9103: [3, 16924, 12232, [
      ['south', 120, 0, 1.64, [460, 6471.42]], ['tower', 77, 0, 1, [6842.56, 8261.22]],
      ['north', 104, 0, 1.69, [9852.49, 5940]], ['palace', 111, 180, 4.12, [47.56, 0]],
      ['club', 68, 270, 0.919, [15347, 3710]],
    ]],
    9104: [4, 17285, 8447, [
      ['south', 121, 0, 1.72, [460, 2946.38]], ['tower', 78, 0, 1, [7253.48, 4242.58]],
      ['north', 103, 0, 1.714, [10264.37, 2520]], ['club', 69, 270, 0.89, [15930, 0]],
    ]],
    9105: [5, 16910, 8592, [
      ['south', 122, 0, 1.63, [460, 2951.93]], ['tower', 79, 0, 1, [6878, 4212.58]],
      ['north', 102, 0, 1.714, [9888.89, 2490]], ['club', 70, 270, 0.89, [15545, 0]],
    ]],
  };
  assert.equal(comps.composites.length, 5);
  const allLevels = [];
  for (const comp of comps.composites) {
    const [floor, W, H, expParts] = EXPECT[comp.id];
    assert.equal(comp.floor, floor);
    assert.equal(comp.w, W, `${comp.id} w`);
    assert.equal(comp.h, H, `${comp.id} h`);
    assert.equal(comp.parts.length, expParts.length, `${comp.id}: частей ${comp.parts.length}`);
    assert.equal(comp.parts.length, floor <= 3 ? 5 : 4, '1–3 этажи — 5 частей, 4–5 — 4 части');
    comp.parts.forEach((p, i) => {
      const [role, level, rotate, scale, offset] = expParts[i];
      assert.equal(p.role, role, `${comp.id}[${i}].role`);
      assert.equal(p.level, level, `${comp.id}[${i}].level`);
      assert.equal(p.rotate || 0, rotate, `${comp.id}[${i}].rotate`);
      assert.ok(approx(p.scale, scale, 1e-12), `${comp.id}[${i}].scale ${p.scale}`);
      assert.deepEqual(p.offset, offset, `${comp.id}[${i}].offset`);
      assert.ok(atlasIds.has(p.level), `лист ${p.level} есть в atlas/index.json`);
      allLevels.push(p.level);
    });
  }
  // охват: 23 листа, все уникальны, ни один не склеен сам с собой / дважды
  assert.equal(allLevels.length, 23);
  assert.equal(new Set(allLevels).size, 23);
  const txt = JSON.stringify(comps);
  assert.ok(!/секц/i.test(txt), 'в composites.json не должно быть названий старых «секций»');
  assert.ok(!/3 секции/i.test(txt));
  // старые три части сохранили взаимное положение: к прежним offset (база main 4703f1e)
  // добавлены dx=460 и dy этажа; проверяем, что разности координат не изменились
  const OLD = {
    9101: { dy: 5980, sx: 0, sy: 515.74, tx: 6422.89, ty: 2315.92, nx: 9425.84, ny: 0 },
    9102: { dy: 5940, sx: 0, sy: 480.62, tx: 6296.4, ty: 2321.22, nx: 9306.33, ny: 0 },
    9103: { dy: 5940, sx: 0, sy: 531.42, tx: 6382.56, ty: 2321.22, nx: 9392.49, ny: 0 },
    9104: { dy: 2520, sx: 0, sy: 426.38, tx: 6793.48, ty: 1722.58, nx: 9804.37, ny: 0 },
    9105: { dy: 2490, sx: 0, sy: 461.93, tx: 6418.0, ty: 1722.58, nx: 9428.89, ny: 0 },
  };
  for (const comp of comps.composites) {
    const [s, t, n] = comp.parts;
    const o = OLD[comp.id];
    assert.ok(approx(s.offset[0], o.sx + 460) && approx(s.offset[1], o.sy + o.dy), `${comp.id} south = old + [460, dy]`);
    assert.ok(approx(t.offset[0], o.tx + 460) && approx(t.offset[1], o.ty + o.dy), `${comp.id} tower = old + [460, dy]`);
    assert.ok(approx(n.offset[0], o.nx + 460) && approx(n.offset[1], o.ny + o.dy), `${comp.id} north = old + [460, dy]`);
    assert.ok(approx(t.offset[0] - s.offset[0], o.tx - o.sx), `${comp.id} tower.x − south.x не изменился`);
    assert.ok(approx(n.offset[0] - s.offset[0], o.nx - o.sx), `${comp.id} north.x − south.x не изменился`);
    assert.ok(approx(t.offset[1] - s.offset[1], o.ty - o.sy), `${comp.id} tower.y − south.y не изменился`);
    assert.ok(approx(n.offset[1] - s.offset[1], o.ny - o.sy), `${comp.id} north.y − south.y не изменился`);
  }
});

test('sheetMaskPolicy не изменён; floor3d.js экспортирует normalizeLevel и использует floor-transform.js', () => {
  assert.deepEqual(sheetMaskPolicy(1, false), { maskScan: false, fullRect: true, manual3d: false });
  assert.deepEqual(sheetMaskPolicy(1, true), { maskScan: false, fullRect: true, manual3d: true });
  assert.deepEqual(sheetMaskPolicy(3, true), { maskScan: true, fullRect: false, manual3d: true });
  assert.equal(typeof normalizeLevel, 'function');
  const src = fs.readFileSync(path.join(root, 'public/js/floor3d.js'), 'utf8');
  for (const frag of ["from './floor-transform.js'", 'drawRotatedImage', 'rasterScreenMatrix', 'normalizeNetRooms', 'roomDisplay', 'function clearLabelEls()']) {
    assert.ok(src.includes(frag), `floor3d.js: нет ${frag}`);
  }
});
