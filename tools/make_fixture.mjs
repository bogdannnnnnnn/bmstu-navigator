// Генерация public/scenes/fixture.json — реальные состояния для автономной разработки сцен.
// Запуск: node tools/make_fixture.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as core from '../public/js/core.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');
const plan = JSON.parse(fs.readFileSync(path.join(root, 'public/data/plan.json'), 'utf8'));
const directory = JSON.parse(fs.readFileSync(path.join(root, 'public/data/directory.json'), 'utf8'));

const E = (id) => core.entryById(plan, id);

function state({ scene = 'a', floor = '4', from, to, activeStep = -1, mapMode = '3d' }) {
  const origin = from ? E(from) : null;
  const dest = to ? E(to) : null;
  const route = origin && dest ? core.buildRoute(plan, origin, dest) : null;
  const floors = new Set(['2', '3', '4']);
  if (route && route.ok) route.floors.forEach((f) => floors.add(f));
  return {
    scene,
    mode: 'route',
    mapMode,
    floor: String(floor),
    floorsAvailable: [...floors].sort(),
    origin,
    dest,
    activeStep,
    route: route && route.ok ? route : (route && !route.ok ? { ...route } : null),
  };
}

const states = {
  overview: state({ from: 'r:420', to: 'r:427ю', floor: '4', activeStep: -1 }),
  step0: state({ from: 'r:420', to: 'r:427ю', floor: '4', activeStep: 0 }),
  step2: state({ from: 'r:420', to: 'r:427ю', floor: '4', activeStep: 2 }),
  step4: state({ from: 'r:420', to: 'r:427ю', floor: '4', activeStep: 4 }),
  reverse: state({ from: 'r:427ю', to: 'r:420', floor: '4', activeStep: -1 }),
  floor4_only: state({ floor: '4', from: null, to: null }),
  floor3_only: state({ floor: '3', from: null, to: null }),
  floor2_only: state({ floor: '2', from: null, to: null }),
  floor5_only: state({ floor: '5', from: null, to: null }),
  stairs_to_3: state({ from: 'r:420', to: 'r:384', floor: '3', activeStep: 2 }),
  stairs_to_2: state({ from: 'r:420', to: 'r:219', floor: '2', activeStep: 2 }),
  iu3_overview: state({ from: 'pl:entrance_bauman', to: 'r:iu3', floor: '4', activeStep: -1 }),
  iu3_step0: state({ from: 'pl:entrance_bauman', to: 'r:iu3', floor: '2', activeStep: 0 }),
  iu3_step3: state({ from: 'pl:entrance_bauman', to: 'r:iu3', floor: '4', activeStep: 3 }),
  iu3_step4: state({ from: 'pl:entrance_bauman', to: 'r:iu3', floor: '5', activeStep: 4 }),
  iu3_step5: state({ from: 'pl:entrance_bauman', to: 'r:iu3', floor: '5', activeStep: 5 }),
  // состояние с выбранной, но не маршрутизируемой аудиторией (Столовая) — route = {ok:false}
  unroutable: state({ from: 'r:420', to: 'r:stolovaya_a', floor: '2', activeStep: -1 }),
};

const fixture = {
  generatedAt: new Date().toISOString(),
  note: 'Снимок реальных состояний из core.js. Для разработки сцен A/B; в продакшене состояния собирает app.js.',
  plan,
  directory,
  states,
};
fs.writeFileSync(path.join(root, 'public/scenes/fixture.json'), JSON.stringify(fixture));
console.log('fixture.json:', Object.keys(states).length, 'states,', fs.statSync(path.join(root, 'public/scenes/fixture.json')).size, 'bytes');
for (const [k, s] of Object.entries(states)) {
  console.log(' ', k.padEnd(14), 'floor', s.floor, s.route && s.route.ok ? `route ${s.route.steps.length} steps` : (s.route ? 'route-fail' : 'no-route'));
}
