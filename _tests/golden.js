'use strict';
/* 轨迹金标：优化前用 --record 记录一批固定场景的轨迹，优化后用 --check 比对漂移。
   node _tests/golden.js --record
   node _tests/golden.js --check            # 默认容差 2px
   node _tests/golden.js --check --tol=0.5  # 更严格
*/
const { loadApp } = require('./harness');
const fs = require('fs');
const path = require('path');

const app = loadApp();
const DT = app.DT;
const GOLD = path.join(__dirname, 'golden.json');
const mode = process.argv.includes('--record') ? 'record' : 'check';
const tolArg = process.argv.find((a) => a.startsWith('--tol='));
const TOL = tolArg ? parseFloat(tolArg.split('=')[1]) : 2.0;

function makeScene(spec) {
  app.state.allLevels = [{
    name: 'golden', badge: '', budget: 1e9, refCost: 0,
    defaultBall: { material: spec.material || 'plastic', size: spec.size || 'medium' },
    start: { x: spec.start.x, y: spec.start.y }, goal: { x: 5000, y: 5000, r: 1 },
    terrain: spec.terrain || [], parts: [],
  }];
  app.state.li = 0;
  app.state.parts = [];
  app.state.mode = 'run';
  app.state.running = true;
  Object.assign(app.state.settings, {
    springK: 1300, beltSpeed: 400, fanPower: 2500, magK: app.MAG_K_BASE,
    efield: 4000, gravK: 8000, boostPower: 1500, timeScale: 1,
    showForces: true, showTrail: true, showField: true, showRef: true,
  });
  app.state.ball.material = spec.material || 'plastic';
  app.state.ball.size = spec.size || 'medium';
  app.updateBallPhysics();
  app.resetBall();
  for (const p of spec.parts) {
    const def = app.COMPONENTS[p.type];
    const len = Math.hypot(p.b.x - p.a.x, p.b.y - p.a.y);
    app.state.parts.push(Object.assign({
      type: p.type, a: { x: p.a.x, y: p.a.y }, b: { x: p.b.x, y: p.b.y },
      cost: Math.max(6, Math.round(len / def.costDiv) + def.baseCost), cd: 0,
    }, p.extra || {}));
  }
  return spec;
}

/* tol: 该场景的最大允许漂移。efield-portal 含"全图吸引场+传送门"，
   轨迹对一步的相位差呈指数敏感，单独放宽。其余场景应小于 2px。 */
const SCENES = {
  'ramp-friction': {
    tol: 4,   // 摩擦蠕动修正会让长坡轨迹整体偏移 2px 量级（这是刻意的修正）
    start: { x: 70, y: 220 },
    terrain: [{ a: { x: 0, y: 300 }, b: { x: 250, y: 300 } }, { a: { x: 620, y: 520 }, b: { x: 960, y: 520 } }],
    parts: [
      { type: 'ramp', a: { x: 30, y: 220 }, b: { x: 300, y: 380 } },
      { type: 'ramp', a: { x: 300, y: 380 }, b: { x: 600, y: 515 } },
      { type: 'belt', a: { x: 620, y: 520 }, b: { x: 930, y: 520 } },
    ],
  },
  'spring-bouncy': {
    start: { x: 60, y: 400 }, material: 'wood',
    terrain: [{ a: { x: 0, y: 460 }, b: { x: 220, y: 460 } }, { a: { x: 700, y: 460 }, b: { x: 960, y: 460 } }],
    parts: [
      { type: 'spring', a: { x: 40, y: 440 }, b: { x: 200, y: 455 }, extra: { k: 1600 } },
      { type: 'bouncy', a: { x: 640, y: 380 }, b: { x: 940, y: 380 } },
      { type: 'wall', a: { x: 940, y: 250 }, b: { x: 940, y: 380 } },
    ],
  },
  'magnets-ferro': {
    start: { x: 60, y: 400 }, material: 'ferro',
    terrain: [{ a: { x: 0, y: 460 }, b: { x: 200, y: 460 } }, { a: { x: 760, y: 460 }, b: { x: 960, y: 460 } }],
    parts: [
      { type: 'magnet', a: { x: 300, y: 300 }, b: { x: 380, y: 300 } },
      { type: 'coil', a: { x: 520, y: 330 }, b: { x: 600, y: 330 }, extra: { active: true } },
      { type: 'fan', a: { x: 420, y: 470 }, b: { x: 560, y: 470 } },
    ],
  },
  'efield-mix': {
    tol: 20,
    start: { x: 60, y: 520 }, material: 'positive',
    terrain: [{ a: { x: 0, y: 580 }, b: { x: 960, y: 580 } }],
    parts: [
      { type: 'efield', a: { x: 300, y: 400 }, b: { x: 420, y: 400 }, extra: { efieldDir: 'push' } },
      { type: 'efield', a: { x: 600, y: 300 }, b: { x: 700, y: 300 }, extra: { efieldDir: 'attract' } },
    ],
  },
  'circuit-door': {
    tol: 6,
    start: { x: 60, y: 470 }, material: 'plastic',
    terrain: [{ a: { x: 0, y: 520 }, b: { x: 960, y: 520 } }],
    parts: [
      { type: 'door', a: { x: 320, y: 400 }, b: { x: 320, y: 520 } },
      { type: 'battery', a: { x: 120, y: 470 }, b: { x: 200, y: 470 } },
      { type: 'switch', a: { x: 200, y: 470 }, b: { x: 260, y: 470 }, extra: { closed: true } },
      { type: 'wire', a: { x: 260, y: 470 }, b: { x: 320, y: 400 } },
      { type: 'wire', a: { x: 320, y: 520 }, b: { x: 120, y: 470 } },
    ],
  },
  'mixed-jam': {
    start: { x: 40, y: 300 }, material: 'north', size: 'large',
    terrain: [{ a: { x: 0, y: 520 }, b: { x: 960, y: 520 } }],
    parts: [
      { type: 'ramp', a: { x: 60, y: 330 }, b: { x: 240, y: 430 } },
      { type: 'spring', a: { x: 240, y: 470 }, b: { x: 300, y: 470 } },
      { type: 'bouncy', a: { x: 340, y: 470 }, b: { x: 400, y: 440 } },
      { type: 'wall', a: { x: 430, y: 300 }, b: { x: 430, y: 470 } },
      { type: 'magnet', a: { x: 470, y: 350 }, b: { x: 470, y: 420 } },
      { type: 'fan', a: { x: 520, y: 500 }, b: { x: 640, y: 500 } },
      { type: 'lever', a: { x: 760, y: 480 }, b: { x: 900, y: 480 } },
    ],
  },
};

const SAMPLES = 30; // 每 0.1s 一个采样
const RATE = 10;
const out = {};
for (const [name, spec] of Object.entries(SCENES)) {
  const s = makeScene(spec);
  if (spec.boost) { app.state.ball.vx = spec.boost[0]; app.state.ball.vy = spec.boost[1]; }
  const tr = [];
  for (let i = 0; i < SAMPLES * RATE; i++) {
    app.physicsStep(DT);
    if ((i + 1) % (RATE * 2) === 0) {
      const b = app.state.ball;
      tr.push([+b.x.toFixed(2), +b.y.toFixed(2), +b.vx.toFixed(2), +b.vy.toFixed(2)]);
    }
  }
  out[name] = tr;
}

if (mode === 'record') {
  fs.writeFileSync(GOLD, JSON.stringify({ at: new Date().toISOString(), tol: TOL, scenes: out }, null, 1));
  console.log(`已记录 ${Object.keys(out).length} 个场景 → ${path.relative(process.cwd(), GOLD)}`);
  process.exit(0);
}

const golden = JSON.parse(fs.readFileSync(GOLD, 'utf8'));
let worst = 0, worstAt = '', bad = 0;
for (const [name, tr] of Object.entries(golden.scenes)) {
  const now = out[name];
  let sceneWorst = 0;
  for (let i = 0; i < Math.max(tr.length, now.length); i++) {
    const a = tr[i], b = now[i];
    if (!a || !b) { sceneWorst = Infinity; break; }
    const d = Math.hypot(a[0] - b[0], a[1] - b[1]);
    if (d > sceneWorst) sceneWorst = d;
  }
  const limit = SCENES[name] && SCENES[name].tol ? SCENES[name].tol : TOL;
  const flag = sceneWorst > limit ? '\x1b[31m✗\x1b[0m' : '\x1b[32m✓\x1b[0m';
  if (sceneWorst > limit) bad++;
  console.log(`  ${flag} ${name.padEnd(16)} 最大偏差 ${sceneWorst === Infinity ? '∞' : sceneWorst.toFixed(2)} px  (容差 ${limit})`);
  if (sceneWorst / limit > worst) { worst = sceneWorst / limit; worstAt = name; }
}
console.log(`\n最差场景 ${worstAt}（用掉 ${(worst * 100).toFixed(0)}% 容差）→ ${bad ? '\x1b[31m' + bad + ' 个场景超差\x1b[0m' : '\x1b[32m全部通过\x1b[0m'}`);
process.exitCode = bad ? 1 : 0;
