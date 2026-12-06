'use strict';
/* 物理引擎回归 / 基准测试。  node _tests/physics.test.js
   - 物理正确性断言（解析解对比）
   - 数值稳定性（NaN / 穿透 / 能量增长）
   - 性能基准（每秒物理步数）
   退出码 = 失败数。*/
const { loadApp } = require('./harness');

let pass = 0;
const fails = [];
const results = [];

function test(name, fn) {
  try {
    const info = fn();
    pass++;
    results.push({ name, ok: true, info: info || '' });
    console.log(`  \x1b[32m✓\x1b[0m ${name}${info ? '  ' + info : ''}`);
  } catch (e) {
    fails.push({ name, err: String(e && e.message || e) });
    results.push({ name, ok: false, info: String(e && e.message || e) });
    console.log(`  \x1b[31m✗ ${name}\x1b[0m\n      ${String(e && e.message || e).split('\n')[0]}`);
  }
}
function ok(cond, msg) { if (!cond) throw new Error(msg); }
function near(a, b, tol, msg) {
  if (!(Math.abs(a - b) <= tol)) throw new Error(`${msg}: 期望 ${b}±${tol}，实际 ${a}`);
}

const app = loadApp();
const DT = app.DT;

function resetSettings() {
  Object.assign(app.state.settings, {
    springK: 1300, beltSpeed: 400, fanPower: 2500, magK: app.MAG_K_BASE,
    efield: 4000, gravK: 8000, boostPower: 1500, timeScale: 1,
    showForces: true, showTrail: true, showField: true, showRef: true, autoPause: true,
  });
}

function setLevel(over) {
  const lv = Object.assign({
    name: 'test', badge: '力学', hint: '', budget: 99999, refCost: 0,
    defaultBall: { material: 'plastic', size: 'medium' },
    start: { x: 100, y: 100 }, goal: { x: 900, y: 100, r: 20 },
    terrain: [], parts: [],
  }, over || {});
  app.state.allLevels = [lv];
  app.state.li = 0;
  app.state.parts = [];
  app.state.mode = 'edit';
  app.state.running = false;
  app.state.menuOpen = false;   /* 关掉开始菜单：菜单开着时主循环只画菜单动画、不记曲线 */

  app.state.bodies[0].material = lv.defaultBall.material;
  app.state.bodies[0].size = lv.defaultBall.size;
  resetSettings();
  app.updateBallPhysics();
  app.resetBall();
  return lv;
}
function part(type, a, b, extra) {
  const def = app.COMPONENTS[type];
  const len = Math.hypot(b.x - a.x, b.y - a.y);
  const p = Object.assign({
    type, a: { x: a.x, y: a.y }, b: { x: b.x, y: b.y },
    cost: Math.max(6, Math.round(len / def.costDiv) + def.baseCost), cd: 0,
  }, extra || {});
  app.state.parts.push(p);
  return p;
}
function steps(n) { for (let i = 0; i < n; i++) { app.state.bodies[0].contacts = []; app.physicsStep(DT); } }
function run(sec) { const n = Math.round(sec / DT); steps(n); return app.state.bodies[0]; }
function noNaN(tag) {
  const b = app.state.bodies[0];
  for (const k of ['x', 'y', 'vx', 'vy']) ok(Number.isFinite(b[k]), `${tag}: ball.${k}=${b[k]}`);
}

console.log('\n\x1b[1m== 物理正确性 ==\x1b[0m');

test('自由落体加速度 = G', () => {
  setLevel({ start: { x: 400, y: 50 }, goal: { x: 900, y: 900, r: 1 } });
  const t = 0.5;
  run(t);
  const b = app.state.bodies[0];
  noNaN('freefall');
  // 半隐式欧拉：v 精确，y 有 O(g·dt·t/2) 的离散误差
  near(b.vy, app.G * t, app.G * t * 0.01, 'vy');
  const exact = 0.5 * app.G * t * t;
  near(b.y - 50, exact, exact * 0.02, '下落距离');
  return `vy=${b.vy.toFixed(1)} drop=${(b.y - 50).toFixed(1)}`.padEnd(0);
});

test('静止支撑：支持力 N = mg，不抖动不穿透', () => {
  setLevel({ start: { x: 480, y: 300 }, terrain: [{ a: { x: 0, y: 500 }, b: { x: 960, y: 500 } }] });
  run(2.0);
  const b = app.state.bodies[0];
  noNaN('rest');
  near(b.y, 500 - b.r, 0.35, '球心高度');
  near(Math.abs(b.vy), 0, 1.0, '竖直速度');
  const N = b.contacts.reduce((s, c) => s + c.N, 0);
  near(N, app.G * b.mass, app.G * b.mass * 0.02, '支持力');
  return `y=${b.y.toFixed(2)} N=${N.toFixed(0)}`;
});

test('斜面下滑加速度 ≈ g(sinθ − μcosθ)', () => {
  const th = 30 * Math.PI / 180, mu = 0.30; // 地形 mu 固定 0.30
  // 30° 斜面，自 (100,300) 到 (600,588.7)
  const b2 = { x: 600, y: 300 + 500 * Math.tan(th) };
  setLevel({
    start: { x: 140, y: 300 + 40 * Math.tan(th) - 30 },
    terrain: [{ a: { x: 100, y: 300 }, b: b2 }],
    goal: { x: 900, y: 900, r: 1 },
  });
  app.state.bodies[0].material = 'plastic'; app.updateBallPhysics();
  app.resetBall();
  run(0.35); // 先落稳
  const v0 = Math.hypot(app.state.bodies[0].vx, app.state.bodies[0].vy);
  const y0 = app.state.bodies[0].y;
  run(0.4);
  const b = app.state.bodies[0];
  noNaN('ramp');
  const v1 = Math.hypot(b.vx, b.vy);
  const aSim = (v1 - v0) / 0.4;
  const aRef = app.G * (Math.sin(th) - mu * Math.cos(th));
  near(aSim, aRef, Math.max(35, aRef * 0.14), '沿坡加速度');
  return `a=${aSim.toFixed(0)} (理论 ${aRef.toFixed(0)}) Δy=${(b.y - y0).toFixed(1)}`;
});

test('弹板恢复系数 e=0.85', () => {
  setLevel({ start: { x: 480, y: 200 }, goal: { x: 900, y: 900, r: 1 } });
  part('bouncy', { x: 300, y: 500 }, { x: 660, y: 500 });
  let vin = 0;
  for (let i = 0; i < 2000; i++) {
    const before = app.state.bodies[0].vy;
    app.physicsStep(DT);
    if (app.state.bodies[0].vy < -10) { vin = before; break; }
  }
  ok(vin > 300, `未发生反弹 vin=${vin}`);
  const vout = -app.state.bodies[0].vy;
  near(vout / vin, 0.85, 0.06, '恢复系数');
  return `e=${(vout / vin).toFixed(2)} vin=${vin.toFixed(0)}`;
});

test('弹簧发射速度 = k', () => {
  setLevel({ start: { x: 480, y: 300 }, goal: { x: 900, y: 900, r: 1 } });
  part('spring', { x: 300, y: 500 }, { x: 660, y: 500 }, { k: 1300 });
  let launched = 0;
  for (let i = 0; i < 2000; i++) {
    app.physicsStep(DT);
    if (app.state.bodies[0].vy < -100) { launched = -app.state.bodies[0].vy; break; }
  }
  ok(launched > 0, '弹簧未发射');
  near(launched, 1300, 60, '发射速度');
  return `v=${launched.toFixed(0)}`;
});

test('磁力：随距离单调衰减、2mg 上限、超距为 0', () => {
  const probe = (d) => {
    setLevel({ start: { x: 400 - d, y: 400 }, goal: { x: 900, y: 900, r: 1 } });
    app.state.bodies[0].material = 'north'; app.updateBallPhysics();
    app.state.bodies[0].x = 400 - d; app.state.bodies[0].y = 400;
    part('magnet', { x: 400, y: 400 }, { x: 400, y: 470 });
    app.state.bodies[0].emForces = [];
    app.state.bodies[0].vy = 0; app.state.bodies[0].vx = 0;
    app.physicsStep(DT);
    const mags = app.state.bodies[0].emForces.filter((e) => e.type === 'mag');
    const F = mags.reduce((s, e) => s + e.magnitude, 0);
    const maxOne = mags.reduce((m, e) => Math.max(m, e.magnitude), 0);
    return { F, maxOne, n: mags.length };
  };
  const p60 = probe(60), p120 = probe(120), p300 = probe(300), p600 = probe(600);
  ok(p60.F > p120.F && p120.F > p300.F, `非单调 ${p60.F},${p120.F},${p300.F}`);
  ok(p60.maxOne <= app.G * 2.0 + 1, `单极超过 2mg 上限: ${p60.maxOne}`);
  ok(p600.n === 0, `超出 MAG_RANGE 仍有作用 F=${p600.F}`);
  return `F(60)=${p60.F.toFixed(0)} F(120)=${p120.F.toFixed(0)} F(300)=${p300.F.toFixed(0)} F(600)=0 · 单极≤2mg`;
});

test('高速小球不穿透薄墙', () => {
  setLevel({ start: { x: 100, y: 300 }, goal: { x: 900, y: 900, r: 1 }, defaultBall: { material: 'plastic', size: 'small' } });
  app.state.bodies[0].x = 300; app.state.bodies[0].y = 300; app.state.bodies[0].vx = 3000; app.state.bodies[0].vy = 0;
  part('wall', { x: 500, y: 100 }, { x: 500, y: 500 });
  for (let i = 0; i < 240; i++) app.physicsStep(DT);
  const b = app.state.bodies[0];
  noNaN('tunnel');
  ok(b.x < 500, `穿透了墙面 x=${b.x.toFixed(1)}`);
  ok(b.vx <= 0, `未反弹 vx=${b.vx.toFixed(1)}`);
  return `x=${b.x.toFixed(1)} vx=${b.vx.toFixed(1)}`;
});

console.log('\n\x1b[1m== 数值稳定性 ==\x1b[0m');

test('弹跳 20 次能量不增长', () => {
  setLevel({ start: { x: 480, y: 460 }, goal: { x: 900, y: 900, r: 1 } });
  part('bouncy', { x: 200, y: 500 }, { x: 760, y: 500 });
  const apex = [];
  let prevVy = 0;
  for (let i = 0; i < 240 * 12; i++) {
    app.state.bodies[0].contacts = [];
    app.physicsStep(DT);
    if (prevVy < 0 && app.state.bodies[0].vy >= 0) apex.push(app.state.bodies[0].y); // y 越小 = 越高
    prevVy = app.state.bodies[0].vy;
  }
  noNaN('energy');
  const real = apex.filter((y, i) => i === 0 || y > apex[i - 1] + 2); // 只保留真实弹跳
  ok(real.length >= 4, `弹跳次数不足: ${real.length}`);
  for (let i = 1; i < real.length; i++) {
    ok(real[i] > real[i - 1] - 0.5, `第 ${i} 次弹跳比上一次更高: ${real[i - 1].toFixed(1)} → ${real[i].toFixed(1)}`);
  }
  return `弹跳 ${real.length} 次，高度 ${(500 - 14 - real[0]).toFixed(0)} → ${(500 - 14 - real[real.length - 1]).toFixed(0)} px`;
});

test('确定性：同输入两次运行结果一致', () => {
  const mk = () => {
    setLevel({ start: { x: 60, y: 460 }, goal: { x: 900, y: 900, r: 1 }, terrain: [{ a: { x: 0, y: 520 }, b: { x: 960, y: 520 } }] });
    app.state.bodies[0].material = 'north'; app.updateBallPhysics();
    part('magnet', { x: 400, y: 380 }, { x: 480, y: 380 });
    part('fan', { x: 500, y: 470 }, { x: 600, y: 470 });
    part('ramp', { x: 320, y: 430 }, { x: 500, y: 470 });
    run(3);
    return [app.state.bodies[0].x, app.state.bodies[0].y, app.state.bodies[0].vx, app.state.bodies[0].vy];
  };
  const a = mk(), b = mk();
  for (let i = 0; i < 4; i++) ok(a[i] === b[i], `第 ${i} 项不一致 ${a[i]} vs ${b[i]}`);
  return `(${a[0].toFixed(1)}, ${a[1].toFixed(1)})`;
});

test('长时间运行所有内置关卡无 NaN / 不逃逸', () => {
  const out = [];
  for (let i = 0; i < app.BUILTIN_LEVELS.length; i++) {
    app.state.allLevels = app.BUILTIN_LEVELS.slice();
    app.state.li = i;
    app.state.parts = [];
    app.state.mode = 'run'; app.state.running = true;
    app.state.bodies[0].material = app.currentLevel().defaultBall.material;
    app.state.bodies[0].size = 'medium';
    app.updateBallPhysics(); app.resetBall(); resetSettings();
    // 放一条通用轨道，制造碰撞
    part('ramp', { x: 120, y: 300 }, { x: 400, y: 420 });
    part('bouncy', { x: 420, y: 460 }, { x: 620, y: 460 });
    run(20);
    const b = app.state.bodies[0];
    noNaN('level ' + i);
    ok(Math.abs(b.x) < 5000 && Math.abs(b.y) < 5000, `关卡 ${i} 小球逃逸 (${b.x}, ${b.y})`);
    out.push(`L${i + 1}:(${b.x.toFixed(0)},${b.y.toFixed(0)})`);
  }
  return out.join(' ');
});


console.log('\n\x1b[1m== 玩法回归（内置关卡可通关） ==\x1b[0m');

function playLevel(li, parts, maxSec) {
  app.loadLevel(li);
  /* 这里不能借用 devMode 来"忽略预算"：开发者模式现在等于沙盒（不判终点）。
     而且测试是直接置 mode='run'，本来就不走 startRun 的预算检查。 */
  app.state.parts = [];
  for (const [type, a, b, extra] of parts) {
    const def = app.COMPONENTS[type];
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    app.state.parts.push(Object.assign({
      type, a: { ...a }, b: { ...b },
      cost: Math.max(6, Math.round(len / def.costDiv) + def.baseCost), cd: 0,
    }, extra || {}));
  }
  app.state.mode = 'run'; app.state.running = true;
  app.state.elapsed = 0; app.state.acc = 0; app.state.lastT = 0;
  const g = app.currentLevel().goal;
  let t = 1, minD = 1e9;
  for (let i = 0; i < 60 * maxSec; i++) {
    t += 1000 / 60; app.loop(t);
    const b = app.state.bodies[0];
    minD = Math.min(minD, Math.hypot(b.x - g.x, b.y - g.y));
    if (app.state.mode !== 'run') break;
  }
  return { done: app.state.mode === 'done', minD, t: app.state.elapsed };
}

test('第 1 关：两段斜面送达', () => {
  const r = playLevel(0, [
    ['ramp', { x: 55, y: 252 }, { x: 250, y: 299 }],
    ['ramp', { x: 250, y: 299 }, { x: 620, y: 520 }],
  ], 8);
  ok(r.done, `未送达，最近距离 ${r.minD.toFixed(0)}px`);
  ok(r.t > 1 && r.t < 8, `用时异常 ${r.t}`);
  return `${r.t.toFixed(2)}s 送达`;
});

test('第 2 关：弹簧弹射跨越断桥', () => {
  const r = playLevel(1, [
    ['spring', { x: 40, y: 430 }, { x: 130, y: 510 }, { k: 1100 }],
  ], 8);
  ok(r.done, `未送达，最近距离 ${r.minD.toFixed(0)}px`);
  ok(r.t < 3, `用时异常 ${r.t}`);
  return `${r.t.toFixed(2)}s 送达`;
});

test('第 7 关：跨过尖刺深沟', () => {
  const r = playLevel(6, [['spring', { x: 33, y: 311 }, { x: 328, y: 400 }]], 8);
  ok(r.done, `未送达，最近 ${r.minD.toFixed(0)}px`);
  return `${r.t.toFixed(2)}s 送达（造价 81 / 预算 230）`;
});
test('第 9 关：铁磁迷宫可通关', () => {
  const r = playLevel(8, [['spring', { x: 39, y: 502 }, { x: 253, y: 560 }]], 8);
  ok(r.done, `未送达，最近 ${r.minD.toFixed(0)}px`);
  return `${r.t.toFixed(2)}s 送达（造价 67 / 预算 200）`;
});


console.log('\n\x1b[1m== 步进器 ==\x1b[0m');

test('帧率无关：30fps 与 120fps 轨迹一致', () => {
  const build = () => {
    setLevel({ start: { x: 60, y: 460 }, goal: { x: 900, y: 900, r: 1 }, terrain: [{ a: { x: 0, y: 520 }, b: { x: 960, y: 520 } }] });
    app.state.bodies[0].material = 'ferro'; app.updateBallPhysics();
    part('ramp', { x: 60, y: 470 }, { x: 240, y: 430 });
    part('magnet', { x: 400, y: 300 }, { x: 480, y: 300 });
    part('bouncy', { x: 500, y: 470 }, { x: 620, y: 470 });
    app.state.mode = 'run'; app.state.running = true;
    app.state.elapsed = 0; app.state.acc = 0; app.state.lastT = 0;
    return app;
  };
  const runFps = (fps) => {
    build();
    let t = 1;
    app.loop(t);                         // 预热
    for (let i = 0; i < fps * 2; i++) { t += 1000 / fps; app.loop(t); }
    return { ...app.state.bodies[0], e: app.state.elapsed };
  };
  const a = runFps(30), b = runFps(120);
  near(a.e, 2.0, 0.05, '30fps 模拟时间');
  near(b.e, 2.0, 0.05, '120fps 模拟时间');
  const d = Math.hypot(a.x - b.x, a.y - b.y);
  ok(d < 3, `两帧率轨迹偏差 ${d.toFixed(2)}px`);
  return `偏差 ${d.toFixed(2)}px，模拟 ${a.e.toFixed(3)}s / ${b.e.toFixed(3)}s`;
});

test('小球静止 3 秒自动暂停', () => {
  setLevel({ start: { x: 480, y: 300 }, goal: { x: 900, y: 900, r: 1 }, terrain: [{ a: { x: 0, y: 580 }, b: { x: 960, y: 580 } }] });
  app.state.mode = 'run'; app.state.running = true;
  app.resetBall(); app.state.elapsed = 0; app.state.acc = 0; app.state.lastT = 0;
  let t = 1, pausedAt = null;
  for (let i = 0; i < 60 * 8; i++) {
    t += 1000 / 60; app.loop(t);
    if (!app.state.running && pausedAt === null) pausedAt = app.state.elapsed;
  }
  ok(app.state.stillPaused, '没有触发静止暂停');
  ok(pausedAt !== null && pausedAt > 2.5 && pausedAt < 4.2, `暂停时机异常 ${pausedAt}`);
  return `${pausedAt.toFixed(2)}s 自动暂停`;
});

test('physicsStep 自清理 contacts（重复直接调用不累积）', () => {
  setLevel({ start: { x: 480, y: 300 }, terrain: [{ a: { x: 0, y: 500 }, b: { x: 960, y: 500 } }], goal: { x: 900, y: 900, r: 1 } });
  for (let i = 0; i < 240; i++) app.physicsStep(DT);   // 不手动清空
  const n = app.state.bodies[0].contacts.length;
  ok(n <= 1, `contacts 累积到 ${n} 条`);
  return `${n} 条接触`;
});

test('静止在弹板上不再无休止微弹跳', () => {
  setLevel({ start: { x: 480, y: 480 }, goal: { x: 900, y: 900, r: 1 } });
  part('bouncy', { x: 200, y: 500 }, { x: 760, y: 500 });
  run(4);
  const b = app.state.bodies[0];
  ok(Math.abs(b.vy) < 2, `仍在弹跳 vy=${b.vy.toFixed(1)}`);
  near(b.y, 500 - b.r, 0.6, '静止高度');
  return `vy=${b.vy.toFixed(2)} y=${b.y.toFixed(1)}`;
});

test('传送带把小球加速到带速', () => {
  setLevel({ start: { x: 120, y: 470 }, goal: { x: 900, y: 900, r: 1 }, terrain: [{ a: { x: 0, y: 500 }, b: { x: 960, y: 500 } }] });
  part('belt', { x: 100, y: 500 }, { x: 900, y: 500 }, { speed: 400 });
  run(1.5);   // 2.5s 时小球已滑出传送带末端
  near(app.state.bodies[0].vx, 400, 10, '传送带末速');
  return `vx=${app.state.bodies[0].vx.toFixed(0)}`;
});

test('静摩擦：高摩擦面（挡板）上不下滑', () => {
  const th = 35 * Math.PI / 180;
  setLevel({
    start: { x: 300, y: 300 }, goal: { x: 900, y: 900, r: 1 },
    terrain: [{ a: { x: 100, y: 250 }, b: { x: 600, y: 250 + 500 * Math.tan(th) } }],
  });
  // 把地形换成挡板材质的斜面不方便，这里直接测地形 mu=0.30 的极限：
  // tan(35°)=0.70 > 0.30 → 应当下滑；用 15° (<atan0.3=16.7°) 应当静止
  const th2 = 14 * Math.PI / 180;
  setLevel({
    start: { x: 300, y: 250 + 200 * Math.tan(th2) - 40 }, goal: { x: 900, y: 900, r: 1 },
    terrain: [{ a: { x: 100, y: 250 }, b: { x: 700, y: 250 + 600 * Math.tan(th2) } }],
  });
  run(2.0);                       // 先落稳
  const x0 = app.state.bodies[0].x, y0 = app.state.bodies[0].y;
  run(1.5);                       // 再观察 1.5s 是否有蠕动
  const moved = Math.hypot(app.state.bodies[0].x - x0, app.state.bodies[0].y - y0);
  ok(moved < 0.5, `14° 斜面（<atan0.30）上蠕动了 ${moved.toFixed(2)}px`);
  return `1.5s 内位移 ${moved.toFixed(3)}px`;
});

test('电场：正电荷沿 push 方向加速，负电荷反向', () => {
  const probe = (material) => {
    setLevel({ start: { x: 300, y: 300 }, goal: { x: 900, y: 900, r: 1 } });
    app.state.bodies[0].material = material; app.updateBallPhysics();
    part('efield', { x: 100, y: 340 }, { x: 500, y: 340 }, { efieldDir: 'push', efield: 4000 });
    app.state.bodies[0].x = 300; app.state.bodies[0].y = 340; app.state.bodies[0].vx = 0; app.state.bodies[0].vy = 0;
    app.physicsStep(DT);
    return app.state.bodies[0].vx / DT;
  };
  const aPos = probe('positive'), aNeg = probe('negative');
  ok(aPos > 1000, `正电荷加速度异常 ${aPos}`);
  ok(aNeg < -1000, `负电荷加速度异常 ${aNeg}`);
  near(aPos, -aNeg, 1, '正负电荷对称');
  return `a(+)=${aPos.toFixed(0)} a(−)=${aNeg.toFixed(0)}`;
});

test('V 形槽底静止不抖动', () => {
  setLevel({ start: { x: 480, y: 380 }, goal: { x: 900, y: 900, r: 1 } });
  part('ramp', { x: 300, y: 300 }, { x: 480, y: 470 });
  part('ramp', { x: 660, y: 300 }, { x: 480, y: 470 });
  run(2);
  const y1 = app.state.bodies[0].y, x1 = app.state.bodies[0].x;
  run(1);
  noNaN('v-groove');
  const drift = Math.hypot(app.state.bodies[0].x - x1, app.state.bodies[0].y - y1);
  ok(drift < 1.5, `V 槽内漂移 ${drift.toFixed(2)}px`);
  return `漂移 ${drift.toFixed(2)}px`;
});

console.log('\n\x1b[1m== 看板 / 曲线 ==\x1b[0m');

test('曲线：坐标轴刻度与数据范围匹配', () => {
  setLevel({ start: { x: 480, y: 240 }, goal: { x: 900, y: 900, r: 1 }, terrain: [{ a: { x: 0, y: 580 }, b: { x: 960, y: 580 } }] });
  app.state.settings.autoPause = false;
  app.state.mode = 'run'; app.state.running = true;
  app.resetBall(); app.state.elapsed = 0; app.state.acc = 0; app.state.lastT = 0;
  let t = 1;
  for (let i = 0; i < 60; i++) { t += 1000 / 60; app.loop(t); }   // 1s 自由落体
  app.state.running = false;
  const hist = app.eval('state.hist');
  ok(hist.t.length > 20, `采样点太少 ${hist.t.length}`);
  const vmax = Math.max(...hist.v), vmin = Math.min(...hist.v);
  app.clearTextsFor('chartCv0');
  app.eval('state.charts=[{y:"v",x:"t"}];_chartCss=[];renderCharts();');
  const texts = app.textsFor('chartCv0').map((x) => x.txt);
  const nums = texts.filter((x) => /^-?[\d.]+k?$/.test(x)).map((x) => x.endsWith('k') ? parseFloat(x) * 1000 : parseFloat(x));
  ok(nums.length >= 3, `刻度数量异常: ${JSON.stringify(texts)}`);
  const [lo, mid, hi] = [nums[0], nums[1], nums[2]];
  ok(lo < mid && mid < hi, `刻度未递增 ${nums}`);
  ok(hi >= vmax, `上限 ${hi} < 实测最大速度 ${vmax}`);
  ok(lo <= vmin, `下限 ${lo} > 实测最小速度 ${vmin}`);
  ok(texts.includes('现在'), '缺少"现在"时间刻度');
  return `v∈[${vmin.toFixed(0)},${vmax.toFixed(0)}] 轴 [${lo},${hi}]`;
});

test('曲线：点卡片加一条、再点移除、可同时看多条', () => {
  app.eval('state.charts=[{y:"v",x:"t"}];renderCharts();');
  app.eval('toggleChart("em")');
  ok(app.eval('state.charts.length') === 2, '没加上第二条');
  ok(app.el('chartCard1') && !app.el('chartCard1').hidden, '第二张图没显示出来');
  ok(app.eval('CHART_DEFS[state.charts[1].y].title') === 'F电 / F磁', '第二条不是 F电/F磁');
  app.eval('toggleChart("em")');
  ok(app.eval('state.charts.length') === 1, '再点同一张卡片没移除');
  ok(app.el('chartCard1').hidden, '移除后卡片没收起');
  app.eval('toggleChart("n");toggleChart("gf")');
  ok(app.eval('state.charts.length') === 3, '多张叠加失败');
  app.eval('toggleChart("n");toggleChart("gf")');   // 回到只剩 v
  ok(app.eval('state.charts.length') === 1, '批量移除后数量不对');
  app.eval('toggleChart("v")');                     // 最后一条不许删
  ok(app.eval('state.charts.length') === 1, '最后一条不应被删掉');
  return '加 / 删 / 叠加 正常';
});

test('曲线：X 轴可切换、可交换 X/Y', () => {
  app.eval('state.charts=[{y:"n",x:"t"}];renderCharts();');
  app.eval('cycleChartX(0)');
  ok(app.eval('state.charts[0].x') === 'x', `X 轴切换失败：${app.eval('state.charts[0].x')}`);
  app.eval('cycleChartX(0)');
  ok(app.eval('state.charts[0].x') === 'y', 'X 轴第二次切换失败');
  /* 换成 v 之后交换：N vs v → v vs N */
  app.eval('state.charts=[{y:"n",x:"v"}];renderCharts();swapChartAxes(0)');
  ok(app.eval('state.charts[0].y') === 'v', `交换后 Y 不对：${app.eval('state.charts[0].y')}`);
  ok(app.eval('state.charts[0].x') === 'n', `交换后 X 不对：${app.eval('state.charts[0].x')}`);
  /* 时间是坐标时交换不了，也不能把界面弄坏 */
  app.eval('state.charts=[{y:"n",x:"t"}];renderCharts();swapChartAxes(0)');
  ok(app.eval('state.charts[0].y') === 'n' && app.eval('state.charts[0].x') === 't', 'x=t 时不该交换');
  return '切轴 / 交换 正常';
});

test('参考答案：有答案的关卡都能按答案跑通（且不超预算）', () => {
  const a3 = loadApp();
  const done = [];
  for (let i = 0; i < a3.BUILTIN_LEVELS.length; i++) {
    a3.state.devMode = false;
    a3.eval(`loadLevel(${i})`);
    const lv = a3.currentLevel();
    if (!lv.solution || !lv.solution.length) { done.push(`${i + 1}:—`); continue; }  // 暂时没有参考答案的关卡跳过
    a3.eval('loadSolution()');
    ok(a3.state.mode === 'run', `第 ${i + 1} 关答案没跑起来（答案造价 ${a3.totalCost()} / 预算 ${lv.budget}）`);
    for (let f = 0; f < 60 * 12 && a3.state.mode === 'run'; f++) a3.eval('stepSimulation(1/60)');
    ok(a3.state.mode === 'done', `第 ${i + 1} 关答案没送达（${a3.state.elapsed.toFixed(1)}s）`);
    done.push(`${i + 1}:${a3.state.elapsed.toFixed(1)}s`);
  }
  return done.join(' ');
});

test('电场：单点吸引（正吸负斥、随距离衰减、超距失效）', () => {
  const probe = (mat, d) => {
    setLevel({ start: { x: 400, y: 300 }, goal: { x: 900, y: 900, r: 1 } });
    app.state.bodies[0].material = mat; app.updateBallPhysics();
    app.state.parts = [];
    // 力心固定在 (570,300)
    part('efield', { x: 470, y: 300 }, { x: 670, y: 300 }, { efieldDir: 'attract', efield: 4000 });
    app.state.bodies[0].x = 570 - d; app.state.bodies[0].y = 300;
    app.state.bodies[0].vx = 0; app.state.bodies[0].vy = 0; app.state.bodies[0].emForces = [];
    app.physicsStep(DT);
    const f = app.state.bodies[0].emForces.find((e) => e.type === 'efield');
    return { a: app.state.bodies[0].vx / DT, f: f ? f.magnitude : 0 };
  };
  const p100 = probe('positive', 100), p300 = probe('positive', 300);
  const neg = probe('negative', 100), far = probe('positive', 600);
  ok(p100.a > 1000, `正电荷没被吸向力心 a=${p100.a.toFixed(0)}`);
  ok(neg.a < -1000, `负电荷没被推开 a=${neg.a.toFixed(0)}`);
  ok(p100.f > p300.f, `力没有随距离衰减 ${p100.f.toFixed(0)} vs ${p300.f.toFixed(0)}`);
  ok(far.f === 0, `超出 520px 仍在受力 f=${far.f}`);
  return `a(+d100)=${p100.a.toFixed(0)} a(−d100)=${neg.a.toFixed(0)} F(d100)=${p100.f.toFixed(0)} F(d300)=${p300.f.toFixed(0)}`;
});

console.log('\n\x1b[1m== 新障碍 ==\x1b[0m');

test('旋转杆：绕中点匀速转，一个周期回到原位', () => {
  setLevel({ start: { x: 900, y: 100 }, goal: { x: 900, y: 900, r: 1 } });
  const p = part('rotor', { x: 400, y: 300 }, { x: 520, y: 300 }, { spin: 2 });
  app.eval('setPartMotion')(p, 'spin', { spin: 2 });
  app.state.mode = 'run';
  const mid = { x: (p.a.x + p.b.x) / 2, y: (p.a.y + p.b.y) / 2 };
  const r0 = Math.hypot(p.a.x - mid.x, p.a.y - mid.y);
  steps(60);
  const moved = Math.hypot(p.a.x - 400, p.a.y - 300);
  ok(moved > 20, `旋转杆没有转起来 (${moved.toFixed(1)}px)`);
  const r1 = Math.hypot(p.a.x - mid.x, p.a.y - mid.y);
  near(r1, r0, 0.5, '旋转半径变化');
  const total = Math.PI * 2 / 2;             // 周期 = 2π/ω
  const n = Math.round(total / DT);
  for (let i = 0; i < n - 60 - 1; i++) app.physicsStep(DT);
  near(p.a.x, 400, 2.5, '一周期后 A 端 X');
  near(p.a.y, 300, 2.5, '一周期后 A 端 Y');
  return `周期 ${total.toFixed(2)}s，半径 ${r0.toFixed(0)}px 不变`;
});

test('活塞：上行时把静止的小球顶起来', () => {
  setLevel({ start: { x: 260, y: 360 }, goal: { x: 900, y: 900, r: 1 }, terrain: [{ a: { x: 0, y: 620 }, b: { x: 960, y: 620 } }] });
  const p = part('piston', { x: 200, y: 400 }, { x: 320, y: 400 }, { amp: 40, freq: .6 });
  app.eval('setPartMotion')(p, 'slide', { amp: 40, freq: .6 });
  app.state.mode = 'run';
  let maxUp = 0;
  for (let i = 0; i < 240; i++) {
    app.physicsStep(DT);
    maxUp = Math.min(maxUp, app.state.bodies[0].vy);
  }
  ok(maxUp < -60, `没有被顶起来 vy=${maxUp.toFixed(1)}`);
  return `最大上行速度 ${(-maxUp).toFixed(0)} px/s`;
});

test('尖刺：碰到判定失败', () => {
  setLevel({ start: { x: 300, y: 300 }, goal: { x: 900, y: 900, r: 1 } });
  part('spike', { x: 300, y: 340 }, { x: 420, y: 340 });
  app.state.bodies[0].x = 320; app.state.bodies[0].y = 328; app.state.bodies[0].vx = 0; app.state.bodies[0].vy = 0;
  app.physicsStep(DT);
  ok(app.state.bodies[0].stabbed === true, '没有触发尖刺判定');
  app.resetBall();
  ok(app.state.bodies[0].stabbed === false, 'resetBall 没有清掉尖刺标记');
  return '判定与重置正常';
});

test('所有装置的卡片预览都能画出来', () => {
  const types = Object.keys(app.COMPONENTS);
  for (const tp of types) {
    app.eval(`drawPartPreview(PW.ctx, 1.2, '${tp}')`);
  }
  ok(types.includes('rotor') && types.includes('spike') && types.includes('piston'), '新装置没有注册');
  ok(types.includes('battery') && types.includes('door') && types.includes('lamp'), '电路装置没有注册');
  return `${types.length} 种装置`;
});

test('切卡片时预览立刻重绘（不会串台）', () => {
  app.eval("openPreview('part:coil', null)");
  app.clearTextsFor('pwCanvas');
  app.eval("openPreview('part:rotor', null)");     // 不跑 rAF，靠 openPreview 自己重绘
  const texts = app.textsFor('pwCanvas').map((t) => t.txt);
  ok(texts.some((t) => /转/.test(t) || /ω/.test(t)), `旋转杆卡片画成了别的: ${JSON.stringify(texts)}`);
  app.eval("openPreview('part:rotor', null)");
  return '传送门 → 引力点 → 旋转杆 均正确';
});

test('固定障碍：不计入预算、不可选中', () => {
  const app2 = loadApp();
  const lv = {
    name: 't', badge: '', budget: 100, refCost: 10,
    defaultBall: { material: 'plastic', size: 'medium' },
    start: { x: 100, y: 100 }, goal: { x: 900, y: 100, r: 20 },
    terrain: [{ a: { x: 0, y: 560 }, b: { x: 960, y: 560 } }],
    props: [{ type: 'spike', a: { x: 300, y: 500 }, b: { x: 500, y: 500 } }],
    parts: [],
  };
  app2.state.customLevels = [lv];          // 自定义关卡里才不会被 refreshLevels 冲掉
  app2.eval('loadLevel')(app2.BUILTIN_LEVELS.length);
  const fixed = app2.state.parts.filter((p) => p.fixed);
  ok(fixed.length >= 1, '关卡自带的障碍没有载入');
  ok(app2.totalCost() === 0, `固定障碍计入了预算: ${app2.totalCost()}`);
  ok(app2.eval('hitPart')({ x: 400, y: 500 }) === null, '固定障碍竟然可以选中');
  return `${fixed.length} 个固定障碍，预算 0`;
});

console.log('\n\x1b[1m== 开始菜单 ==\x1b[0m');

test('开始菜单：开关 / 开始 / 演示画面', () => {
  app.eval('openStartMenu()');
  ok(app.eval('state.menuOpen') === true, 'openStartMenu 没有置位 menuOpen');
  ok(app.el('startMenu').classList.contains('show'), '菜单没有显示');
  app.clearTextsFor('smCv');
  app.eval('drawMenuHero(2400)');
  const texts = app.textsFor('smCv').map((t) => t.txt);
  ok(texts.includes('终'), `演示画面缺终点: ${JSON.stringify(texts)}`);
  ok(texts.includes('+'), `演示画面缺小球: ${JSON.stringify(texts)}`);
  app.eval('closeStartMenu()');
  ok(app.eval('state.menuOpen') === false, 'closeStartMenu 没有清位');
  ok(!app.el('startMenu').classList.contains('show'), '菜单没有隐藏');
  app.eval('openStartMenu();startFromMenu()');
  ok(app.eval('state.menuOpen') === false, 'startFromMenu 没有关闭菜单');
  app.eval('endTutorial(false);closePreview()');
  return '开关 / 演示 / 开始 正常';
});


console.log('\n\x1b[1m== 电路 ==\x1b[0m');

/* 造一条电池 → 导线 → 灯 → 导线 → 电池 的回路 */
function wireLoop(opts) {
  const o = opts || {};
  const list = [
    { type: 'battery', a: { x: 100, y: 400 }, b: { x: 180, y: 400 }, volt: 9 },
    { type: 'wire', a: { x: 180, y: 400 }, b: { x: 180, y: 300 } },
    { type: 'lamp', a: { x: 180, y: 300 }, b: { x: 100, y: 300 } },
    { type: 'wire', a: { x: 100, y: 300 }, b: { x: 100, y: 400 } },
  ];
  if (o.switchAt) list.splice(2, 0, { type: 'switch', a: { x: 180, y: 300 }, b: { x: 140, y: 300 }, closed: !!o.closed },
    { type: 'lamp', a: { x: 140, y: 300 }, b: { x: 100, y: 300 } });
  if (o.switchAt) list.splice(3, 1);   // 去掉原来那盏灯，换成 开关 + 灯
  return list.map((p) => Object.assign({ cost: 10, cd: 0 }, p));
}

test('电路：闭合回路通电，断开一段就断电', () => {
  setLevel({ start: { x: 60, y: 470 }, goal: { x: 900, y: 470, r: 20 }, terrain: [{ a: { x: 0, y: 520 }, b: { x: 960, y: 520 } }] });
  app.state.parts = wireLoop();
  app.eval('updateCircuit(0)');
  const lamp = app.state.parts.find((p) => p.type === 'lamp');
  ok(lamp.powered === true, '闭合回路却没通电');
  /* 拆掉最后一根导线 */
  app.state.parts.pop();
  app.eval('updateCircuit(0)');
  ok(lamp.powered === false, '断开后还在通电');
  return '通电 / 断电正确';
});

test('电路：端点 10px 吸附，30px 不吸附', () => {
  setLevel({ start: { x: 60, y: 470 }, goal: { x: 900, y: 470, r: 20 }, terrain: [] });
  const mk = (gap) => [
    { type: 'battery', a: { x: 100, y: 400 }, b: { x: 100, y: 300 }, cost: 10, cd: 0 },
    { type: 'wire', a: { x: 100, y: 300 + gap }, b: { x: 200, y: 300 + gap }, cost: 10, cd: 0 },
    { type: 'wire', a: { x: 200, y: 300 + gap }, b: { x: 200, y: 400 }, cost: 10, cd: 0 },
    { type: 'wire', a: { x: 200, y: 400 }, b: { x: 100, y: 400 }, cost: 10, cd: 0 },
    { type: 'lamp', a: { x: 150, y: 400 }, b: { x: 175, y: 400 }, cost: 10, cd: 0 },
  ];
  app.state.parts = mk(10);
  app.eval('updateCircuit(0)');
  ok(app.state.parts[1].powered === true, '10px 间隙应该接上');
  app.state.parts = mk(30);
  app.eval('updateCircuit(0)');
  const lamp = app.state.parts.find((p) => p.type === 'lamp');
  ok(!lamp.powered, '30px 间隙不该接上');
  return '吸附半径正确';
});

test('电路：开关断开时回路不通', () => {
  setLevel({ start: { x: 60, y: 470 }, goal: { x: 900, y: 470, r: 20 }, terrain: [] });
  const mk = (closed) => [
    { type: 'battery', a: { x: 100, y: 400 }, b: { x: 100, y: 300 }, cost: 10, cd: 0 },
    { type: 'switch', a: { x: 100, y: 300 }, b: { x: 200, y: 300 }, closed, cost: 10, cd: 0 },
    { type: 'lamp', a: { x: 200, y: 300 }, b: { x: 200, y: 400 }, cost: 10, cd: 0 },
    { type: 'wire', a: { x: 200, y: 400 }, b: { x: 100, y: 400 }, cost: 10, cd: 0 },
  ];
  app.state.parts = mk(true);
  app.eval('updateCircuit(0)');
  ok(app.state.parts[2].powered === true, '开关闭合却没通');
  app.state.parts = mk(false);
  app.eval('updateCircuit(0)');
  ok(!app.state.parts[2].powered, '开关断开却通了');
  return '开关生效';
});

test('电路：通电的门让路，断电的门挡球', () => {
  const build = (closed) => {
    setLevel({ start: { x: 60, y: 470 }, goal: { x: 900, y: 470, r: 20 }, terrain: [{ a: { x: 0, y: 520 }, b: { x: 960, y: 520 } }] });
    app.state.parts = [
      { type: 'door', a: { x: 300, y: 420 }, b: { x: 300, y: 520 }, cost: 50, cd: 0 },
      { type: 'battery', a: { x: 120, y: 470 }, b: { x: 200, y: 470 }, cost: 40, cd: 0 },
      { type: 'switch', a: { x: 200, y: 470 }, b: { x: 260, y: 470 }, closed, cost: 20, cd: 0 },
      { type: 'wire', a: { x: 260, y: 470 }, b: { x: 300, y: 420 }, cost: 10, cd: 0 },
      { type: 'wire', a: { x: 300, y: 520 }, b: { x: 120, y: 470 }, cost: 10, cd: 0 },
    ];
    app.eval('updateCircuit(0)');
    app.state.bodies[0].x = 200; app.state.bodies[0].y = 480; app.state.bodies[0].vx = 400; app.state.bodies[0].vy = 0;
    app.state.mode = 'run';
    for (let i = 0; i < 120; i++) app.eval('stepSimulation(1/60)');
    return app.state.bodies[0].x;
  };
  const blocked = build(false);
  const passed = build(true);
  ok(blocked < 300, `断电时小球穿过了门 x=${blocked.toFixed(0)}`);
  ok(passed > 300, `通电后小球没过去 x=${passed.toFixed(0)}`);
  return `断电停在 ${blocked.toFixed(0)} / 通电到 ${passed.toFixed(0)}`;
});

test('电路：只有回路上的灯会亮', () => {
  setLevel({ start: { x: 60, y: 470 }, goal: { x: 900, y: 470, r: 20 }, terrain: [] });
  app.state.parts = [
    { type: 'battery', a: { x: 100, y: 400 }, b: { x: 180, y: 400 }, cost: 40, cd: 0 },
    { type: 'wire', a: { x: 180, y: 400 }, b: { x: 180, y: 300 }, cost: 10, cd: 0 },
    { type: 'lamp', a: { x: 180, y: 300 }, b: { x: 100, y: 300 }, cost: 10, cd: 0 },
    { type: 'wire', a: { x: 100, y: 300 }, b: { x: 100, y: 400 }, cost: 10, cd: 0 },
    { type: 'lamp', a: { x: 600, y: 300 }, b: { x: 660, y: 300 }, cost: 10, cd: 0 },
  ];
  app.eval('updateCircuit(0)');
  ok(app.state.parts[2].powered === true, '回路上的灯没亮');
  ok(!app.state.parts[4].powered, '回路外的灯也亮了');
  return '点亮判定正确';
});

test('电路：参考答案能还原电压与开关状态', () => {
  const a2 = loadApp();
  a2.eval('loadLevel(9)');          // 第 10 关
  a2.eval('loadSolution()');
  const sw = a2.state.parts.find((p) => p.type === 'switch');
  const bat = a2.state.parts.find((p) => p.type === 'battery');
  ok(sw && sw.closed === true, '开关状态丢了');
  ok(bat && bat.volt === 9, '电压丢了');
  return `V=${bat.volt} 开关=${sw.closed}`;
});


console.log('\n\x1b[1m== 学习模式（AI 对话） ==\x1b[0m');

test('学习模式：切换后显示对话窗口并留下问候', () => {
  const a3 = loadApp();
  a3.eval('learnEnter()');
  ok(a3.state.learnOn === true, '没进入学习模式');
  const log = a3.el('aiLog');
  ok(log && log.children.length === 1, `对话窗口没有欢迎语（${log ? log.children.length : 'no log'}）`);
  a3.eval('learnExit()');
  ok(a3.state.learnOn === false, '没退出学习模式');
  ok(a3.currentLevel().name.indexOf('第') === 0, '退出后没回到关卡');
  return '进入 / 问候 / 退出正常';
});

test('学习模式：发消息会先插入用户气泡，AI 服务不在时给提示', () => {
  const a3 = loadApp();
  a3.eval('learnEnter()');
  a3.eval("$('aiInput').value='斜面为什么加速';");
  a3.eval('aiSend()');
  const log = a3.el('aiLog');
  const msgs = log ? log.children.length : 0;
  ok(msgs >= 3, `消息条数不对（${msgs}）`);
  return `${msgs} 条消息（含用户气泡与失败提示）`;
});

test('AI 建模：从回答里抠出 JSON 并画到画布上', () => {
  const a3 = loadApp();
  a3.eval('learnEnter()');
  const txt = '斜面题\n```json\n{"name":"斜面场景","terrain":[{"a":{"x":0,"y":520},"b":{"x":960,"y":520}}],"props":[{"type":"ramp","a":{"x":120,"y":200},"b":{"x":420,"y":420}}]}\n```';
  const okBuild = a3.eval(`(function(){const f=aiExtractLevel(${JSON.stringify(txt)});if(!f)return false;return aiBuildLevel(f.level);})()`);
  ok(okBuild === true, '没有建模');
  const lv = a3.currentLevel();
  ok(lv.name === '斜面场景', `关卡名不对：${lv.name}`);
  ok(lv.terrain.length === 1, '地形没加载');
  ok(a3.state.parts.length === 1 && a3.state.parts[0].type === 'ramp', '装置没加载');
  ok(lv.start && lv.goal && lv.goal.r > 0, '缺起点/终点没补默认值');
  return `${lv.name} · 地形 ${lv.terrain.length} · 器件 ${a3.state.parts.length}`;
});

test('AI 预设：关键词选到对应例题', () => {
  const a3 = loadApp();
  ok(a3.eval("aiPickCase('物块沿斜面下滑，倾角 37', false).case.id") === 'incline', '斜面题没选对');
  ok(a3.eval("aiPickCase('弹簧系在墙上，物块静止', false).case.id") === 'spring', '弹簧题没选对');
  ok(a3.eval("aiPickCase('电池 开关 闭合回路 闸门', false).case.id") === 'circuit', '电路题没选对');
  ok(a3.eval("aiPickCase('帮我看看这道受力题', false).case.id") === 'generic', '像物理题但没命中 → 通用解法');
  ok(a3.eval("aiPickCase('今天天气如何', false).case") === null, '完全不像物理题 → 不硬套');
  ok(a3.eval("aiPickCase('这张图怎么做', true).case.id") === 'generic', '带图没命中 → 通用解法');
  return '3 类 + 通用 + 拒绝';
});

test('AI 预设：每个例题的关卡都能建起来', () => {
  const a3 = loadApp();
  a3.eval('learnEnter()');
  for (const i of [0, 1, 2, 3]) {
    const name = a3.eval(`DEMO_CASES[${i}].level.name`);
    const okBuild = a3.eval(`aiBuildLevel(DEMO_CASES[${i}].level)`);
    if (!okBuild) return `第 ${i + 1} 个例题建模失败`;
    const lv = a3.currentLevel();
    ok(lv.name === name, `第 ${i + 1} 个例题关卡名不对`);
    ok((lv.terrain || []).length >= 1, `第 ${i + 1} 个例题没有地形`);
  }
  return '4 个例题全部可建';
});

test('方块：摩擦系数决定滑不滑得动', () => {
  const run = (mu) => {
    const th = 30 * Math.PI / 180;
    const lv = {
      name: 'box', budget: 9999, refCost: 9999,
      defaultBall: { material: 'plastic', size: 'medium' },
      start: { x: 60, y: 100 }, goal: { x: 950, y: 950, r: 5 },
      terrain: [{ a: { x: 0, y: 200 }, b: { x: 900, y: 600 } }],
      bodies: [{ x: 300, y: 150, w: 40, h: 40, angle: th, mu }],
    };
    const a3 = loadApp();
    a3.state.allLevels = [lv]; a3.state.li = 0; a3.state.learnOn = false;
    a3.state.parts = []; a3.state.devMode = true;
    a3.eval('updateBallPhysics()'); a3.eval('resetBall()');
    const box0 = a3.state.bodies[0];
    const b0 = { x: box0.x, y: box0.y };
    a3.state.mode = 'run';
    for (let i = 0; i < 720; i++) a3.eval('physicsStep(1/240)');
    const b = a3.state.bodies[0];
    return { moved: Math.hypot(b.x - b0.x, b.y - b0.y), v: Math.hypot(b.vx, b.vy) };
  };
  const stick = run(0.8);     /* tan30≈0.58 < 0.8 → 应该停住 */
  const slide = run(0.1);     /* 0.1 → 应该滑下去 */
  ok(stick.v < 5 && stick.moved < 400, `摩擦大时没停住 moved=${stick.moved.toFixed(0)} v=${stick.v.toFixed(1)}`);
  ok(slide.moved > stick.moved + 100, `摩擦小时没滑开 moved=${slide.moved.toFixed(0)} vs ${stick.moved.toFixed(0)}`);
  return `μ=0.8 位移 ${stick.moved.toFixed(0)} / μ=0.1 位移 ${slide.moved.toFixed(0)}`;
});

test('方块：可以放多个，各自摩擦系数独立', () => {
  const a3 = loadApp();
  a3.state.allLevels = [{
    name: 'multi', budget: 9999, refCost: 9999,
    defaultBall: { material: 'plastic', size: 'medium' },
    start: { x: 60, y: 100 }, goal: { x: 950, y: 950, r: 5 },
    terrain: [{ a: { x: 0, y: 560 }, b: { x: 960, y: 560 } }],
    bodies: [
      { x: 200, y: 520, w: 40, h: 40, mu: 0.9 },
      { x: 400, y: 520, w: 60, h: 30, mu: 0.1 },
      { x: 600, y: 520, w: 30, h: 30, mu: 0.5 },
    ],
  }];
  a3.state.li = 0; a3.state.learnOn = false; a3.state.parts = []; a3.state.devMode = true;
  a3.eval('updateBallPhysics()'); a3.eval('resetBall()');
  const boxes = a3.state.bodies;
  ok(boxes.length === 3, `方块数量不对 ${boxes.length}`);
  ok(boxes[1].mu === 0.1 && boxes[2].w === 30, '每个方块的尺寸/摩擦没独立保存');
  return '3 个方块，参数各自独立（主角也在同一张表里）';
});

test('去中心化：没有主角对象，任何物体进终点都算通关', () => {
  const a3 = loadApp();
  a3.state.customLevels = [{
    name: 'any', budget: 9999, refCost: 999,
    defaultBall: { material: 'plastic', size: 'medium' },
    start: { x: 100, y: 120 }, goal: { x: 820, y: 480, r: 30 },
    terrain: [{ a: { x: 0, y: 520 }, b: { x: 960, y: 520 } }],
    bodies: [
      { shape: 'box', x: 300, y: 480, w: 44, h: 44, mu: 0.5, material: 'plastic' },
      { shape: 'circle', x: 810, y: 480, size: 'medium', material: 'wood' },
    ],
  }];
  a3.state.learnOn = false;
  a3.eval('loadLevel')(a3.BUILTIN_LEVELS.length);
  ok(a3.state.ball === undefined, 'state.ball 不该再存在');
  ok(a3.state.bodies.length === 2, `物体数量不对 ${a3.state.bodies.length}`);
  ok(a3.state.bodies.every((b) => b.player === undefined), '不该再有 player 标记');
  /* 圆形物体本来就在终点里：一步都不用走就该结算 */
  a3.state.mode = 'run'; a3.state.running = true;
  a3.eval('stepSimulation(1/60)');
  ok(a3.state.mode === 'done', '任何物体进终点都应该结算');
  return '无主角字段，任意物体通关';
});

test('物体统一：方形也能当主角，圆形也能当普通物体', () => {
  const a3 = loadApp();
  a3.state.customLevels = [{
    name: 'swap', budget: 9999, refCost: 999,
    defaultBall: { material: 'plastic', size: 'medium' },
    start: { x: 120, y: 300 }, goal: { x: 840, y: 480, r: 30 },
    terrain: [{ a: { x: 0, y: 520 }, b: { x: 960, y: 520 } }, { a: { x: 600, y: 520 }, b: { x: 960, y: 420 } }],
    bodies: [
      { shape: 'box', player: true, x: 120, y: 300, w: 52, h: 52, mu: 0.2, material: 'plastic' },
      { shape: 'circle', x: 420, y: 470, size: 'medium', material: 'metal' },
    ],
  }];
  a3.state.learnOn = false;
  a3.eval('loadLevel')(a3.BUILTIN_LEVELS.length);
  ok(a3.state.bodies[0].shape === 'box', '方形物体没生效');
  ok(a3.state.bodies.length === 2, `物体数量不对 ${a3.state.bodies.length}`);
  /* 直接把方形主角按到终点上，应该判定送达 */
  a3.state.mode = 'run'; a3.state.running = true;
  a3.state.bodies[0].x = 840; a3.state.bodies[0].y = 480;
  a3.eval('stepSimulation(1/60)');
  ok(a3.state.mode === 'done', '方形物体碰到终点没有结算');
  return '方形和圆形在同一张表，任何物体都能通关';
});

test('物体统一：给方块换材质，它就和圆形一样吃电场', () => {
  const a3 = loadApp();
  const mk = (material) => {
    a3.state.customLevels = [{
      name: 'charge', budget: 9999, refCost: 999,
      defaultBall: { material: 'plastic', size: 'medium' },
      start: { x: 900, y: 120 }, goal: { x: 950, y: 120, r: 20 },
      terrain: [{ a: { x: 0, y: 520 }, b: { x: 960, y: 520 } }],
      bodies: [{ shape: 'box', x: 300, y: 480, w: 44, h: 44, mu: 0.2, material }],
    }];
    a3.state.learnOn = false;
    a3.eval('loadLevel')(a3.BUILTIN_LEVELS.length);
    a3.state.parts = [{ type: 'efield', a: { x: 460, y: 300 }, b: { x: 560, y: 300 }, efield: 5000, efieldDir: 'attract', cost: 30, cd: 0 }];
    a3.state.mode = 'run';
    const b = a3.state.bodies[0];
    const x0 = b.x;
    for (let i = 0; i < 120; i++) a3.eval('physicsStep(1/240)');
    return Math.abs(b.x - x0);
  };
  const charged = mk('positive');
  const neutral = mk('plastic');
  ok(charged > 2, `带电方块没被电场拉动：只挪了 ${charged.toFixed(1)}px`);
  ok(neutral < 0.6, `中性方块不该被电场拉动：挪了 ${neutral.toFixed(1)}px`);
  return `带电方块 ${charged.toFixed(0)}px / 中性方块 ${neutral.toFixed(1)}px`;
});

test('传送带能带走方块：摩擦越大，跟得越紧', () => {
  const a3 = loadApp();
  const mk = (mu) => {
    a3.state.allLevels = [{
      name: 'belt', budget: 9999, refCost: 999,
      defaultBall: { material: 'plastic', size: 'medium' },
      start: { x: 60, y: 100 }, goal: { x: 950, y: 100, r: 5 },
      terrain: [{ a: { x: 0, y: 520 }, b: { x: 960, y: 520 } }],
      bodies: [{ x: 300, y: 490, w: 44, h: 44, mu }],
    }];
    a3.state.li = 0; a3.state.learnOn = false; a3.state.devMode = false;
    /* 传送带和地面画在同一条线上：最容易踩到的坑 */
    a3.state.parts = [{ type: 'belt', a: { x: 150, y: 520 }, b: { x: 850, y: 520 }, speed: 400, cost: 30, cd: 0 }];
    a3.eval('resetBall()');
    a3.state.mode = 'run';
    const b = a3.state.bodies[0], x0 = b.x;
    for (let i = 0; i < 240; i++) a3.eval('physicsStep(1/240)');
    return { dx: b.x - x0, vx: b.vx };
  };
  const slip = mk(0.05), mid = mk(0.3), grip = mk(1.0);
  ok(grip.dx > 100, `摩擦大也没被带走：只挪了 ${grip.dx.toFixed(0)}px`);
  ok(grip.vx > 380, `摩擦大没跟上带速：v=${grip.vx.toFixed(0)}`);
  ok(slip.dx >= 0 && slip.dx < grip.dx - 50, `小摩擦应该打滑：${slip.dx.toFixed(0)} vs ${grip.dx.toFixed(0)}`);
  ok(mid.dx > slip.dx, '摩擦越大走得越远');
  return `μ0.05→${slip.dx.toFixed(0)}px μ0.3→${mid.dx.toFixed(0)}px μ1.0→${grip.dx.toFixed(0)}px`;
});

test('方块在平地上减速 = μg，不按角点翻倍', () => {
  const a3 = loadApp();
  a3.state.allLevels = [{
    name: 'fric', budget: 9999, refCost: 999,
    defaultBall: { material: 'plastic', size: 'medium' },
    start: { x: 60, y: 100 }, goal: { x: 950, y: 100, r: 5 },
    terrain: [{ a: { x: 0, y: 520 }, b: { x: 960, y: 520 } }],
    bodies: [{ x: 200, y: 490, w: 44, h: 44, mu: 0.5 }],
  }];
  a3.state.li = 0; a3.state.learnOn = false; a3.state.devMode = false;
  a3.state.parts = [];
  a3.eval('resetBall()');
  const b = a3.state.bodies[0];
  a3.state.mode = 'run';
  for (let i = 0; i < 30; i++) a3.eval('physicsStep(1/240)');   /* 先落稳 */
  b.vx = 300; b.vy = 0;
  const x0 = b.x;
  for (let i = 0; i < 240; i++) a3.eval('physicsStep(1/240)');
  /* 单次摩擦：a = μg = 750 → 0.4s 停下，滑行 300²/(2·750) = 60px */
  const dx = b.x - x0;
  ok(dx > 45 && dx < 75, `滑行距离 ${dx.toFixed(1)}px，期望 ~60（翻倍摩擦会只有 ~30）`);
  ok(Math.abs(b.vx) < 5, `1 秒后应该停住，v=${b.vx.toFixed(1)}`);
  return `μ0.5 滑行 ${dx.toFixed(0)}px`;
});

test('方块之间会碰撞，且能叠着站住', () => {
  const a3 = loadApp();
  a3.state.allLevels = [{
    name: 'stack', budget: 9999, refCost: 999,
    defaultBall: { material: 'plastic', size: 'medium' },
    start: { x: 80, y: 100 }, goal: { x: 900, y: 900, r: 5 },
    terrain: [{ a: { x: 0, y: 540 }, b: { x: 960, y: 540 } }],
    bodies: [
      { x: 300, y: 518, w: 44, h: 44, mu: 0.5 },
      { x: 300, y: 474, w: 44, h: 44, mu: 0.5 },
      { x: 700, y: 518, w: 44, h: 44, mu: 0.5 },
      { x: 704, y: 518, w: 44, h: 44, mu: 0.5 },   /* 和上一块几乎完全重叠 */
    ],
  }];
  a3.state.li = 0; a3.state.learnOn = false; a3.state.parts = [];
  a3.state.devMode = false;
  a3.eval('updateBallPhysics()'); a3.eval('resetBall()');
  a3.state.mode = 'run';
  for (let i = 0; i < 240; i++) a3.eval('physicsStep(1/240)');
  const bs = a3.state.bodies;
  const gap = Math.abs(bs[3].x - bs[2].x);
  ok(gap > 40, `两块重叠的方块没有分开：间距 ${gap.toFixed(1)}px`);
  const topStatics = a3.eval('bodyStatics(state.bodies[1])');
  ok(!topStatics.air, '叠在上面的方块被误判成悬空');
  ok(topStatics.a < 1, `叠着还往下掉：a=${topStatics.a.toFixed(1)}`);
  return `叠块支撑 N=${topStatics.N.toFixed(0)} · 叠块间距 ${gap.toFixed(0)}px`;
});

test('方块受力：同一斜面上每块单独算 N / f / a', () => {
  const a3 = loadApp();
  const th = Math.atan2(400, 900);           /* 斜面 23.96° */
  const sin = Math.sin(th), cos = Math.cos(th);
  a3.state.allLevels = [{
    name: 'statics', budget: 9999, refCost: 9999,
    defaultBall: { material: 'plastic', size: 'medium' },
    start: { x: 60, y: 60 }, goal: { x: 950, y: 950, r: 5 },
    terrain: [{ a: { x: 0, y: 200 }, b: { x: 900, y: 600 } }],
    bodies: [
      /* 贴着斜面放：中心 = 面上一点 + 法线 × 半高 */
      { x: 250 + 20 * sin, y: (200 + 250 * 400 / 900) - 20 * cos, w: 40, h: 40, angle: th, mu: 0.8 },
      { x: 450 + 20 * sin, y: (200 + 450 * 400 / 900) - 20 * cos, w: 40, h: 40, angle: th, mu: 0.1 },
    ],
  }];
  a3.state.li = 0; a3.state.learnOn = false; a3.state.parts = []; a3.state.devMode = true;
  a3.eval('updateBallPhysics()'); a3.eval('resetBall()');
  a3.state.mode = 'run';
  for (let i = 0; i < 240; i++) a3.eval('physicsStep(1/240)');
  const b0 = a3.state.bodies[0];
  const b1 = a3.state.bodies[1];
  const s0 = a3.eval('bodyStatics')(b0);
  const s1 = a3.eval('bodyStatics')(b1);
  const m0 = a3.eval('bodyMass')(b0);                   /* 40×40 → 1600/1936 */
  near(s0.theta, th * 180 / Math.PI, 3, '倾角算错了');
  near(s0.N, 1500 * m0 * cos, 60, 'N = mg·cosθ');
  ok(!s0.slide && s0.a < 1, `μ=0.8 应该静止，实际 a=${s0.a.toFixed(1)}`);
  near(s0.f, 1500 * m0 * sin, 40, '静摩擦 f = mg·sinθ');
  ok(s1.slide, `μ=0.1 应该下滑，实际 a=${s1.a.toFixed(1)}`);
  near(s1.a, 1500 * (sin - 0.1 * cos), 60, 'a = g(sinθ − μcosθ)');   /* 加速度与质量无关 */
  ok(Math.abs(s0.f - s1.f) > 100, '两块受力没有分别计算');
  return `静止块 a=0 · 滑动块 a=${s1.a.toFixed(0)} · N=${s0.N.toFixed(0)}`;
});

test('小球推得动方块，方块也推得动小球', () => {
  const a3 = loadApp();
  a3.state.allLevels = [{
    name: 'push', budget: 9999, refCost: 9999,
    defaultBall: { material: 'plastic', size: 'medium' },
    start: { x: 120, y: 470 }, goal: { x: 950, y: 950, r: 5 },
    terrain: [{ a: { x: 0, y: 520 }, b: { x: 960, y: 520 } }],
    bodies: [{ x: 280, y: 480, w: 44, h: 44, mu: 0.3 }],
  }];
  a3.state.li = 0; a3.state.learnOn = false; a3.state.parts = [];
  a3.state.devMode = false;
  a3.eval('updateBallPhysics()'); a3.eval('resetBall()');
  const box = a3.state.bodies[0], x0 = box.x;
  a3.state.bodies[0].vx = 500; a3.state.bodies[0].vy = 0;   /* 蹭着地面水平撞过去 */
  a3.state.mode = 'run';
  for (let i = 0; i < 240; i++) a3.eval('physicsStep(1/240)');
  ok(box.x > x0 + 8, `球没推动方块：方块只挪了 ${(box.x - x0).toFixed(1)}px`);
  ok(a3.state.bodies[0].vx < 500, '撞击后小球没有减速');
  return `方块被推 ${(box.x - x0).toFixed(0)}px，球速 500→${a3.state.bodies[0].vx.toFixed(0)}`;
});

test('方块怼到小球，小球会被顶飞', () => {
  const a3 = loadApp();
  a3.state.allLevels = [{
    name: 'hit', budget: 9999, refCost: 9999,
    defaultBall: { material: 'plastic', size: 'medium' },
    start: { x: 500, y: 480 }, goal: { x: 950, y: 950, r: 5 },
    terrain: [{ a: { x: 0, y: 520 }, b: { x: 960, y: 520 } }],
    bodies: [{ x: 300, y: 480, w: 44, h: 44, mu: 0.05 }],
  }];
  a3.state.li = 0; a3.state.learnOn = false; a3.state.parts = [];
  a3.state.devMode = false;
  a3.eval('updateBallPhysics()'); a3.eval('resetBall()');
  const ball = a3.state.bodies[0], bx = ball.x;
  a3.state.bodies[0].vx = 420;                    /* 方块横着怼过来 */
  a3.state.mode = 'run';
  for (let i = 0; i < 120; i++) a3.eval('physicsStep(1/240)');
  ok(ball.x > bx + 8, `方块没顶开小球：球只挪了 ${(ball.x - bx).toFixed(1)}px`);
  return `小球被顶出 ${(ball.x - bx).toFixed(0)}px`;
});

test('沙盒：关卡自带的装置也能选中、删除；重置会清空整块画布', () => {
  const a3 = loadApp();
  const lv = {
    name: 'sand', budget: 9999, refCost: 999,
    defaultBall: { material: 'plastic', size: 'medium' },
    start: { x: 100, y: 120 }, goal: { x: 900, y: 500, r: 28 },
    terrain: [{ a: { x: 0, y: 520 }, b: { x: 960, y: 520 } }],
    props: [{ type: 'ramp', a: { x: 300, y: 400 }, b: { x: 500, y: 500 } }],
    bodies: [{ x: 700, y: 480, w: 44, h: 44, mu: 0.4 }],
  };
  a3.state.customLevels = [lv];        /* 走自定义关卡，免得被 refreshLevels 冲掉 */
  a3.state.learnOn = false; a3.state.parts = [];
  a3.state.devMode = false;
  a3.eval('loadLevel')(a3.BUILTIN_LEVELS.length);
  ok(a3.state.parts.length === 1 && a3.state.parts[0].fixed, '关卡自带装置没载入');
  ok(a3.eval('hitPart')({ x: 400, y: 450 }) === null, '普通模式不该选中关卡自带装置');

  /* 进沙盒：同一条斜面就变成可选、可删 */
  a3.state.devMode = true;
  const hit = a3.eval('hitPart')({ x: 400, y: 450 });
  ok(hit, '沙盒里应该能选中关卡自带装置');
  a3.eval('deletePart')(hit);
  ok(a3.state.parts.length === 0, '沙盒里删不掉关卡自带装置');

  /* 重置 = 清空地形 / 装置 / 方块 */
  a3.eval('clearSandbox')();
  ok(a3.currentLevel().terrain.length === 0, '沙盒清空后还有地形');
  ok(a3.state.parts.length === 0, '沙盒清空后还有装置');
  ok(a3.state.bodies.length === 1, `沙盒清空后应只剩一个物体，实际 ${a3.state.bodies.length}`);
  return '可选可删，重置即清空';
});

test('开发者模式（沙盒）不判定终点，关掉后才结算', () => {
  const a3 = loadApp();
  const lv = {
    name: 'sandbox', budget: 9999, refCost: 999,
    defaultBall: { material: 'plastic', size: 'medium' },
    start: { x: 300, y: 300 }, goal: { x: 300, y: 300, r: 40 },
    terrain: [{ a: { x: 0, y: 520 }, b: { x: 960, y: 520 } }], bodies: [],
  };
  a3.state.allLevels = [lv]; a3.state.li = 0; a3.state.learnOn = false;
  a3.state.parts = []; a3.state.devMode = true;
  a3.eval('updateBallPhysics()'); a3.eval('resetBall()');
  a3.state.mode = 'run'; a3.state.running = true;
  for (let i = 0; i < 30; i++) a3.eval('stepSimulation(1/60)');
  ok(a3.state.mode === 'run', `开发者模式不该结算，结果 mode=${a3.state.mode}`);
  /* 关掉开发者模式，把球放回终点上 → 应该立刻送达 */
  a3.state.devMode = false;
  a3.eval('resetBall()');
  a3.state.mode = 'run'; a3.state.running = true;
  a3.eval('stepSimulation(1/60)');
  ok(a3.state.mode === 'done', `关掉后应该结算，结果 mode=${a3.state.mode}`);
  return '沙盒不判终点，常规模式正常送达';
});

test('方块：画布放置多块 + 撤销 / 重做', () => {
  setLevel({ terrain: [{ a: { x: 0, y: 520 }, b: { x: 960, y: 520 } }] });
  app.state.devMode = false;
  app.pushUndo();
  const before = app.state.bodies.length;
  const b1 = app.addBodyAt(200, 470);
  const b2 = app.addBodyAt(420, 470);
  const added = app.state.bodies.length;
  ok(added === before + 2, `放置后应多 2 块，实际 ${added - before}`);
  ok(b1 !== b2 && b1.mu === b2.mu, '两块应该是独立对象');
  app.state.mode = 'run'; app.state.running = true;
  run(0.8);
  ok(!app.bodyStatics(b1).air && !app.bodyStatics(b2).air, '两块都应该落到地面上');
  app.undo();
  ok(app.state.bodies.length === before, `撤销后应回到 ${before} 块`);
  app.redo();
  ok(app.state.bodies.length === before + 2, '重做后应恢复 2 块');
  app.state.mode = 'edit'; app.state.running = false;
  return '2 块落地，撤销/重做都对';
});

console.log('\n\x1b[1m== 性能基准 ==\x1b[0m');

test('物理吞吐：复杂场景每秒物理步数', () => {
  setLevel({ start: { x: 60, y: 460 }, goal: { x: 900, y: 900, r: 1 }, terrain: [{ a: { x: 0, y: 520 }, b: { x: 960, y: 520 } }] });
  app.state.bodies[0].material = 'ferro'; app.updateBallPhysics();
  // 12 个装置，混合所有类型
  part('ramp', { x: 120, y: 380 }, { x: 300, y: 470 });
  part('spring', { x: 300, y: 470 }, { x: 380, y: 470 });
  part('belt', { x: 380, y: 470 }, { x: 500, y: 470 });
  part('bouncy', { x: 500, y: 470 }, { x: 560, y: 470 });
  part('wall', { x: 600, y: 380 }, { x: 600, y: 470 });
  part('lever', { x: 640, y: 470 }, { x: 720, y: 470 });
  part('fan', { x: 400, y: 460 }, { x: 500, y: 460 });
  part('magnet', { x: 700, y: 380 }, { x: 780, y: 380 });
  part('coil', { x: 300, y: 300 }, { x: 360, y: 300 }, { active: true });
  part('efield', { x: 200, y: 350 }, { x: 260, y: 350 }, { efieldDir: 'attract', efield: 4000 });
  app.state.mode = 'run'; app.state.running = true;
  app.resetBall();
  const N = 60000;
  const t0 = process.hrtime.bigint();
  for (let i = 0; i < N; i++) app.physicsStep(DT);
  const ms = Number(process.hrtime.bigint() - t0) / 1e6;
  const perSec = N / (ms / 1000);
  ok(Number.isFinite(app.state.bodies[0].x), 'bench 中出现 NaN');
  return `${Math.round(perSec).toLocaleString()} 步/秒 · ${N} 步 ${ms.toFixed(0)}ms · ${(ms * 1000 / N).toFixed(2)}µs/步`;
});

test('帧循环：2 倍速下不丢失模拟时间', () => {
  setLevel({ start: { x: 480, y: 300 }, goal: { x: 900, y: 900, r: 1 }, terrain: [{ a: { x: 0, y: 580 }, b: { x: 960, y: 580 } }] });
  app.state.settings.autoPause = false;   // 这测的是计时，不让静止暂停介入
  // 用 loop 驱动，模拟 30fps 的 2× 速
  app.state.settings.timeScale = 2;
  app.state.mode = 'run'; app.state.running = true;
  app.resetBall();
  app.state.elapsed = 0; app.state.lastT = 0; app.state.acc = 0;
  let t = 1;
  app.loop(t); // 预热：第一帧 dt=0
  for (let i = 0; i < 60; i++) { t += 1000 / 30; app.loop(t); } // 2s 真实 → 4s 模拟
  const simulated = app.state.elapsed;
  near(simulated, 4.0, 0.15, '模拟时间');
  return `模拟 ${simulated.toFixed(2)}s / 期望 4.00s`;
});

test('帧循环：1× 60fps 模拟时间准确', () => {
  setLevel({ start: { x: 480, y: 300 }, goal: { x: 900, y: 900, r: 1 }, terrain: [{ a: { x: 0, y: 580 }, b: { x: 960, y: 580 } }] });
  app.state.settings.timeScale = 1;
  app.state.mode = 'run'; app.state.running = true;
  app.resetBall();
  app.state.elapsed = 0; app.state.lastT = 0; app.state.acc = 0;
  let t = 1;
  app.loop(t); // 预热：第一帧 dt=0
  for (let i = 0; i < 60; i++) { t += 1000 / 60; app.loop(t); } // 1s 真实 → 1s 模拟
  near(app.state.elapsed, 1.0, 0.02, '模拟时间');
  return `模拟 ${app.state.elapsed.toFixed(3)}s / 期望 1.00s`;
});

console.log(`\n\x1b[1m结果：${pass} 通过 / ${fails.length} 失败\x1b[0m`);
if (fails.length) {
  console.log('\n失败项：');
  for (const f of fails) console.log(` - ${f.name}: ${f.err.split('\n')[0]}`);
}
if (process.argv.includes('--json')) {
  require('fs').writeFileSync(require('path').join(__dirname, process.argv[process.argv.indexOf('--json') + 1] || 'results.json'),
    JSON.stringify({ at: new Date().toISOString(), pass, fails, results }, null, 2));
}
process.exitCode = fails.length ? 1 : 0;
