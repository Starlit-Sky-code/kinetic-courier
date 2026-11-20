'use strict';
/* 关卡求解器：随机搜索可以通关的装置组合，用来验证新关卡确实可解。
   用法：node _tests/solve.js <关卡序号(1 起)> [尝试次数]
   输出：最优方案（可直接粘到测试里当回归用例）
*/
const { loadApp } = require('./harness');

const app = loadApp();
const LI = (parseInt(process.argv[2], 10) || 6) - 1;
const TRIES = parseInt(process.argv[3], 10) || 900;

let seed = 20241107;
const rnd = () => { seed = (seed * 1664525 + 1013904223) % 4294967296; return seed / 4294967296; };
const pick = (arr) => arr[Math.floor(rnd() * arr.length)];
const rr = (a, b) => a + rnd() * (b - a);

function costOf(type, a, b) {
  const def = app.COMPONENTS[type];
  const len = Math.hypot(b.x - a.x, b.y - a.y);
  return Math.max(6, Math.round(len / def.costDiv) + def.baseCost);
}

function candidate() {
  const lv = app.currentLevel();
  const emAllowed = ['north', 'south', 'ferro', 'positive', 'negative'].includes((lv.defaultBall || {}).material);
  /* 电磁关（球带磁性或电荷）才把磁铁/电场/电磁铁放进候选，否则纯属浪费搜索预算 */
  const pool = emAllowed
    ? ['magnet', 'magnet', 'efield', 'coil', 'ramp', 'ramp', 'spring', 'belt', 'fan', 'bouncy']
    : ['ramp', 'ramp', 'ramp', 'ramp', 'bouncy', 'spring', 'belt', 'fan', 'wall'];
  const type = pick(pool);
  const ax = rr(30, 780), ay = rr(120, 540);
  if (type === 'fan') {
    const len = rr(80, 300), ang = rr(-0.5, 0.5);
    const b = { x: ax + Math.cos(ang) * len, y: ay + Math.sin(ang) * len };
    return { type, a: { x: ax, y: ay }, b };
  }
  if (type === 'efield') {
    const len = rr(60, 200), ang = rr(-1.2, 1.2);
    return { type, dir: pick(['attract', 'attract', 'push']), a: { x: ax, y: ay },
             b: { x: ax + Math.cos(ang) * len, y: ay + Math.sin(ang) * len } };
  }
  if (type === 'magnet' || type === 'coil') {
    const len = rr(60, 170), ang = rr(-0.6, 0.6);
    return { type, a: { x: ax, y: ay }, b: { x: ax + Math.cos(ang) * len, y: ay + Math.sin(ang) * len } };
  }
  const len = rr(90, 330);
  const ang = rr(-0.35, 0.75);          // 多为向右下
  const b = { x: Math.min(920, ax + Math.cos(ang) * len), y: Math.min(560, ay + Math.sin(ang) * len) };
  type.length;
  return { type, a: { x: ax, y: ay }, b };
}

/* 两线段之间的最短距离 */
function segDist(a1,a2,b1,b2){
  const d=(p,q)=>Math.hypot(p.x-q.x,p.y-q.y);
  const ptSeg=(p,a,b)=>{const abx=b.x-a.x,aby=b.y-a.y;const l2=abx*abx+aby*aby;let t=l2?((p.x-a.x)*abx+(p.y-a.y)*aby)/l2:0;t=Math.max(0,Math.min(1,t));return Math.hypot(p.x-(a.x+abx*t),p.y-(a.y+aby*t));};
  const d1=ptSeg(a1,b1,b2),d2=ptSeg(a2,b1,b2),d3=ptSeg(b1,a1,a2),d4=ptSeg(b2,a1,a2);
  return Math.min(d1,d2,d3,d4);
}
function partsApart(list,minGap){
  for(let i=0;i<list.length;i++)for(let j=i+1;j<list.length;j++){
    if(segDist(list[i].a,list[i].b,list[j].a,list[j].b)<minGap)return false;
  }
  return true;
}
function evalParts(list) {
  const lv = app.currentLevel();
  app.state.parts = app.state.parts.filter((p) => p.fixed);
  let cost = 0;
  for (const c of list) {
    const def = app.COMPONENTS[c.type];
    const len = Math.hypot(c.b.x - c.a.x, c.b.y - c.a.y);
    if (len < app.MIN_LEN - 5) return { score: -1, done: false, why: 'too-short' };
    const p = { type: c.type, a: { ...c.a }, b: { ...c.b }, cost: costOf(c.type, c.a, c.b), cd: 0 };
    if (c.type === 'spring') p.k = app.state.settings.springK;
    if (c.type === 'belt') p.speed = app.state.settings.beltSpeed;
    if (c.type === 'fan') p.fanPower = app.state.settings.fanPower;
    if (c.type === 'magnet') p.magK = app.state.settings.magK;
    if (c.type === 'coil') p.active = true;
    if (c.type === 'efield') { p.efieldDir = c.dir || 'attract'; p.efield = app.state.settings.efield; }
    cost += p.cost;
    app.state.parts.push(p);
  }
  if (cost > lv.budget) return { score: -1, done: false, why: 'over-budget', cost };
  /* 走和"载入参考答案"完全一致的流程，避免两套启动方式带来的偏差 */
  app.eval('startRun()');
  if (app.state.mode !== 'run') return { score: -1, done: false, why: 'start-failed', cost };
  app.state.solutionPlay = true;
  const g = lv.goal;
  let minD = 1e9, minY = 1e9, maxY = -1e9;
  for (let i = 0; i < 60 * 12; i++) {
    app.eval('stepSimulation(1/60)');       /* 只跑物理，不渲染，快几十倍 */
    const b = app.state.ball;
    minD = Math.min(minD, Math.hypot(b.x - g.x, b.y - g.y));
    minY = Math.min(minY, b.y); maxY = Math.max(maxY, b.y);
    if (app.state.mode !== 'run') break;
  }
  const done = app.state.mode === 'done';
  /* 参考答案要"好看"：小球别飞出画面，装置之间别叠在一起 */
  const onScreen = minY > -8 && maxY < 608;
  const apart = partsApart(list, 28);
  const ok = done && onScreen && apart;
  if (done && !onScreen) return { done: false, minD, cost, why: 'off-screen', score: -minD };
  if (done && !apart) return { done: false, minD, cost, why: 'overlap', score: -minD };
  return { done: ok, minD, cost, t: app.state.elapsed, score: ok ? 1e6 - cost : -minD };
}

function fmt(list) {
  return list.map((c) => `${c.type} (${Math.round(c.a.x)},${Math.round(c.a.y)}) → (${Math.round(c.b.x)},${Math.round(c.b.y)})`).join('\n    ');
}

app.eval(`loadLevel(${LI})`);
const lv = app.currentLevel();
console.log(`关卡 ${LI + 1}：${lv.name} · 预算 ${lv.budget} · 起点 (${lv.start.x},${lv.start.y}) → 终点 (${lv.goal.x},${lv.goal.y})`);
console.log(`固定障碍 ${app.state.parts.length} 个`);

let best = null;
const scored = [];
for (let i = 0; i < TRIES; i++) {
  const one = [candidate()];
  const r = evalParts(one);
  if (r.done && (!best || r.cost < best.cost)) { best = { list: one, ...r }; break; }
  if (r.score > -1e8) scored.push({ list: one, score: r.score, minD: r.minD });
}
if (!best) {
  scored.sort((a, b) => b.score - a.score);
  const seeds = scored.slice(0, 12).map((s) => s.list[0]);
  for (let i = 0; i < TRIES; i++) {
    const one = [pick(seeds), candidate()];
    const r = evalParts(one);
    if (r.done && (!best || r.cost < best.cost)) { best = { list: one, ...r }; break; }
    if (r.score > -1e8) scored.push({ list: one, score: r.score, minD: r.minD });
  }
}
if (!best) {
  scored.sort((a, b) => b.score - a.score);
  const seeds = scored.slice(0, 10).map((s) => s.list);
  for (let i = 0; i < TRIES * 2; i++) {
    const base = pick(seeds);
    const one = [...base, candidate()];
    const r = evalParts(one);
    if (r.done && (!best || r.cost < best.cost)) { best = { list: one, ...r }; break; }
    if (r.score > -1e8) scored.push({ list: one, score: r.score, minD: r.minD });
  }
}

if (best) {
  console.log(`\n✓ 找到解法：成本 ${best.cost} / 预算 ${lv.budget}，用时 ${best.t.toFixed(2)}s`);
  console.log('    ' + fmt(best.list));
  console.log('\nJS:');
  console.log(best.list.map((c) => `    ['${c.type}', { x: ${Math.round(c.a.x)}, y: ${Math.round(c.a.y)} }, { x: ${Math.round(c.b.x)}, y: ${Math.round(c.b.y)} }],`).join('\n'));
} else {
  scored.sort((a, b) => b.score - a.score);
  console.log('\n✗ 没找到完整解法，最近距离：');
  for (const s of scored.slice(0, 3)) console.log(`   ${s.minD.toFixed(0)}px  ${fmt(s.list)}`);
  process.exitCode = 1;
}
