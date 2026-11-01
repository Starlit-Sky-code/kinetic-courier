'use strict';
/* 收敛性检验：同一步进器在不同 dt 下应互相收敛。
   |X(dt) - X(dt/4)| 越小 = 单步误差越小。比较旧引擎 vs 新引擎。
   node _tests/accuracy.js <app版本.js>
*/
const { loadApp } = require('./harness');

const SCENE = {
  start: { x: 60, y: 520 }, material: 'positive',
  terrain: [{ a: { x: 0, y: 580 }, b: { x: 960, y: 580 } }],
  parts: [
    { type: 'efield', a: { x: 300, y: 400 }, b: { x: 420, y: 400 }, efieldDir: 'push' },
    { type: 'portal', a: { x: 500, y: 480 }, b: { x: 800, y: 200 } },
    { type: 'booster', a: { x: 820, y: 240 }, b: { x: 940, y: 300 } },
    { type: 'efield', a: { x: 600, y: 300 }, b: { x: 700, y: 300 }, efieldDir: 'attract' },
  ],
};
const T = 0.8;

function trial(appPath, dt) {
  const app = loadApp(appPath);
  app.state.allLevels = [{
    name: 'acc', badge: '', budget: 1e9, refCost: 0,
    defaultBall: { material: SCENE.material, size: 'medium' },
    start: SCENE.start, goal: { x: 5000, y: 5000, r: 1 }, terrain: SCENE.terrain, parts: [],
  }];
  app.state.li = 0; app.state.parts = []; app.state.mode = 'run';
  app.state.ball.material = SCENE.material; app.state.ball.size = 'medium';
  app.updateBallPhysics(); app.resetBall();
  for (const p of SCENE.parts) {
    const def = app.COMPONENTS[p.type];
    const len = Math.hypot(p.b.x - p.a.x, p.b.y - p.a.y);
    app.state.parts.push({ type: p.type, a: { ...p.a }, b: { ...p.b }, cost: Math.max(6, Math.round(len / def.costDiv) + def.baseCost), cd: 0, efieldDir: p.efieldDir });
  }
  const n = Math.round(T / dt);
  for (let i = 0; i < n; i++) app.physicsStep(dt);
  const b = app.state.ball;
  return { x: b.x, y: b.y, vx: b.vx, vy: b.vy };
}

const D = 1 / 240;
const which = process.argv[2];
const label = which ? require('path').basename(which) : 'app.js';
for (const mul of [1, 2, 4]) {
  const dt = D / mul;
  const coarse = trial(which, D);
  const fine = trial(which, dt);
  const err = Math.hypot(coarse.x - fine.x, coarse.y - fine.y);
  console.log(`${label.padEnd(20)} dt=1/${240 * mul}  |X(dt)-X(dt/${mul})| = ${err.toFixed(3)} px  X(dt)=(${coarse.x.toFixed(1)},${coarse.y.toFixed(1)})`);
}
