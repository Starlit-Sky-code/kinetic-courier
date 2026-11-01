'use strict';
/* A/B 基准：同一进程内交替测量"旧引擎"与"新引擎"，取中位数。
   node _tests/bench.js <baseline.js>
*/
const { loadApp } = require('./harness');
const BASE = process.argv[2];
if (!BASE) { console.error('用法: node _tests/bench.js /tmp/app.baseline.js'); process.exit(2); }

const SCENE = {
  material: 'ferro', size: 'large',
  start: { x: 60, y: 460 },
  terrain: [{ a: { x: 0, y: 520 }, b: { x: 960, y: 520 } }],
  parts: [
    ['ramp', { x: 120, y: 380 }, { x: 300, y: 470 }],
    ['spring', { x: 300, y: 470 }, { x: 380, y: 470 }],
    ['belt', { x: 380, y: 470 }, { x: 500, y: 470 }],
    ['bouncy', { x: 500, y: 470 }, { x: 560, y: 470 }],
    ['wall', { x: 600, y: 380 }, { x: 600, y: 470 }],
    ['lever', { x: 640, y: 470 }, { x: 720, y: 470 }],
    ['fan', { x: 400, y: 460 }, { x: 500, y: 460 }],
    ['magnet', { x: 700, y: 380 }, { x: 780, y: 380 }],
    ['coil', { x: 300, y: 300 }, { x: 360, y: 300 }, { active: true }],
    ['efield', { x: 200, y: 350 }, { x: 260, y: 350 }, { efieldDir: 'attract' }],
    ['gravity', { x: 500, y: 300 }, { x: 540, y: 300 }],
    ['booster', { x: 560, y: 450 }, { x: 640, y: 450 }],
  ],
};

function setup(path) {
  const app = loadApp(path);
  app.state.allLevels = [{
    name: 'bench', badge: '', budget: 1e9, refCost: 0,
    defaultBall: { material: SCENE.material, size: SCENE.size },
    start: SCENE.start, goal: { x: 5000, y: 5000, r: 1 }, terrain: SCENE.terrain, parts: [],
  }];
  app.state.li = 0; app.state.parts = []; app.state.mode = 'run'; app.state.running = true;
  app.state.ball.material = SCENE.material; app.state.ball.size = SCENE.size;
  app.updateBallPhysics(); app.resetBall();
  for (const [type, a, b, extra] of SCENE.parts) {
    const def = app.COMPONENTS[type];
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    app.state.parts.push(Object.assign({
      type, a: { ...a }, b: { ...b }, cost: Math.max(6, Math.round(len / def.costDiv) + def.baseCost), cd: 0,
    }, extra || {}));
  }
  return app;
}

function timeit(fn, rounds = 3) {
  const out = [];
  for (let r = 0; r < rounds; r++) {
    const t0 = process.hrtime.bigint();
    fn();
    out.push(Number(process.hrtime.bigint() - t0) / 1e6);
  }
  out.sort((a, b) => a - b);
  return out[Math.floor(out.length / 2)];
}

const oldApp = setup(BASE);
const newApp = setup(undefined);
const STEPS = 15000;

// --- 1. 单元级：每步自带线段重建（同 API 对比） ---
function benchSteps(app) {
  return timeit(() => {
    for (let i = 0; i < STEPS; i++) { app.state.ball.contacts = []; app.physicsStep(app.DT); }
  });
}
const oldStep = benchSteps(oldApp);
const newStep = benchSteps(newApp);

// --- 2. 帧级：60fps 一帧 4 步（新引擎每帧只建一次线段表） ---
const FRAMES = 3000;
function benchFramesOld() {
  // 旧引擎的真实循环里，每步由 loop() 清空 contacts，这里照做
  for (let f = 0; f < FRAMES; f++) for (let i = 0; i < 4; i++) { oldApp.state.ball.contacts = []; oldApp.physicsStep(oldApp.DT); }
}
function benchFramesNew() {
  for (let f = 0; f < FRAMES; f++) {
    const segs = newApp.getSegments();
    for (let i = 0; i < 4; i++) newApp.physicsStep(newApp.DT, segs);
  }
}
const oldFrame = timeit(benchFramesOld, 3) / FRAMES * 1000;  // µs/帧
const newFrame = timeit(benchFramesNew, 3) / FRAMES * 1000;

// --- 3. 渲染：每帧 getComputedStyle（浏览器里会强制样式重算）次数 ---
function benchFont(app) {
  app.state.mode = 'run'; app.state.running = true;
  app.state.selected = app.state.parts[0];
  app.state.ball.contacts = [];              // 与真实帧一致，避免历史遗留数据
  app.render();
  app.resetGcs();
  for (let i = 0; i < 30; i++) app.render();
  return app.gcsCalls() / 30;
}
const oldFont = benchFont(oldApp);
const newFont = benchFont(newApp);

const pct = (a, b) => (((a - b) / a) * 100).toFixed(0) + '%';
console.log('\n场景：12 个装置（全部类型）+ 铁磁大球，' + STEPS + ' 步\n');
console.log(`物理步（每次自带线段重建）  旧 ${(oldStep * 1000 / STEPS).toFixed(2)}µs/步   新 ${(newStep * 1000 / STEPS).toFixed(2)}µs/步   ↓ ${pct(oldStep, newStep)}`);
console.log(`  → 吞吐                      旧 ${Math.round(STEPS / (oldStep / 1000)).toLocaleString()} 步/s     新 ${Math.round(STEPS / (newStep / 1000)).toLocaleString()} 步/s`);
console.log(`帧物理（60fps，4 步/帧）    旧 ${oldFrame.toFixed(1)}µs/帧   新 ${newFrame.toFixed(1)}µs/帧   ↓ ${pct(oldFrame, newFrame)}`);
console.log(`渲染 getComputedStyle       旧 ${oldFont.toFixed(1)} 次/帧  新 ${newFont.toFixed(1)} 次/帧`);
console.log('');
