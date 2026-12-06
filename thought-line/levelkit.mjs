/**
 * 关卡工具：校验 / 自愈 / 试跑。
 * 复用游戏自己的引擎（_tests/harness.js 用 vm 加载 app.js），所以判断标准
 * 和玩家看到的完全一致——不是另一套近似规则。
 */
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const { loadApp } = require(join(ROOT, '_tests', 'harness.js'));

export const W = 960, H = 600, MIN_LEN = 40, FLOOR_Y = 560;

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const pt = (p) => ({ x: clamp(Number(p && p.x) || 0, 0, W), y: clamp(Number(p && p.y) || 0, 0, H) });
const len = (p) => Math.hypot(p.b.x - p.a.x, p.b.y - p.a.y);

/** 所有地形在 x 处的最高（y 最小）表面 */
export function surfaceY(level, x) {
  let best = null;
  for (const t of level.terrain || []) {
    const x1 = Math.min(t.a.x, t.b.x), x2 = Math.max(t.a.x, t.b.x);
    if (x < x1 - 1 || x > x2 + 1) continue;
    const dx = t.b.x - t.a.x;
    const y = Math.abs(dx) < 1e-6 ? (t.a.y + t.b.y) / 2 : t.a.y + (t.b.y - t.a.y) * ((x - t.a.x) / dx);
    best = best === null ? y : Math.min(best, y);
  }
  return best;
}

/** 几何清洗：坐标夹紧、短线丢弃、补地板、球与终点落位 */
/** 模型经常换字段名，先统一：end→goal、objects/parts→props、radius→r */
function normalizeAliases(src) {
  const lv = src || {};
  if (!lv.goal && lv.end) lv.goal = lv.end;
  if (!lv.goal && lv.target) lv.goal = lv.target;
  if (lv.goal && lv.goal.r === undefined && lv.goal.radius !== undefined) lv.goal.r = lv.goal.radius;
  if (!lv.props && Array.isArray(lv.objects)) lv.props = lv.objects;
  if (!lv.props && Array.isArray(lv.parts)) lv.props = lv.parts;
  if (!lv.terrain && Array.isArray(lv.ground)) lv.terrain = lv.ground;
  if (!lv.start && lv.spawn) lv.start = lv.spawn;
  return lv;
}

export function repair(raw) {
  const lv = JSON.parse(JSON.stringify(normalizeAliases(raw) || {}));
  lv.name = lv.name || 'AI 建模';
  lv.badge = lv.badge || '力学';
  lv.hint = lv.hint || '由 AI 根据题目生成的场景';
  lv.budget = Number.isFinite(lv.budget) ? lv.budget : 9999;
  lv.refCost = Number.isFinite(lv.refCost) ? lv.refCost : 9999;
  lv.defaultBall = Object.assign({ material: 'plastic', size: 'medium' }, lv.defaultBall || {});
  lv.terrain = (lv.terrain || []).map((t) => ({ a: pt(t.a), b: pt(t.b) })).filter((t) => len(t) >= MIN_LEN);
  lv.props = (lv.props || [])
    .filter((p) => p && p.type)
    .map((p) => Object.assign({}, p, { a: pt(p.a), b: pt(p.b) }))
    .filter((p) => len(p) >= MIN_LEN);

  const hasFloor = lv.terrain.some((t) => Math.abs(t.a.y - t.b.y) < 24 && Math.max(t.a.y, t.b.y) > FLOOR_Y - 60);
  if (!hasFloor) lv.terrain.push({ a: { x: 0, y: FLOOR_Y }, b: { x: W, y: FLOOR_Y } });

  /* 悬空/埋进地里的器件：贴回地表，不丢——丢了模型的意图就没了 */
  lv.props = lv.props.map((p) => {
    const mid = (p.a.x + p.b.x) / 2;
    const top = surfaceY(lv, mid);
    if (top === null) return p;
    const lowest = Math.max(p.a.y, p.b.y);
    if (lowest > top + 10) {                    /* 埋进地下 → 整体抬到地表以上 */
      const dy = top - 6 - lowest;
      return Object.assign({}, p, { a: { x: p.a.x, y: p.a.y + dy }, b: { x: p.b.x, y: p.b.y + dy } });
    }
    return p;
  });

  if (!lv.start) lv.start = { x: 60, y: 120 };
  if (!lv.goal) lv.goal = { x: 900, y: 520, r: 28 };
  /* 方块：夹尺寸/摩擦，太靠下就抬到地表以上 */
  lv.bodies = (lv.bodies || []).map((b) => {
    const box = {
      x: clamp(Number(b.x) || 0, 0, W), y: clamp(Number(b.y) || 0, 0, H),
      w: clamp(Number(b.w) || 36, 16, 160), h: clamp(Number(b.h) || 36, 16, 160),
      angle: Number(b.angle) || 0, mu: clamp(Number(b.mu) || 0.35, 0, 1),
    };
    const top = surfaceY(lv, box.x);
    if (top !== null && box.y + box.h / 2 > top) box.y = Math.max(box.h / 2, top - box.h / 2 - 4);
    return box;
  });
  lv.start = pt(lv.start);
  const sTop = surfaceY(lv, lv.start.x);
  if (sTop !== null && (lv.start.y > sTop - 16 || lv.start.y < sTop - 360)) lv.start.y = Math.max(40, sTop - 70);

  const goalR = clamp(Number(lv.goal && (lv.goal.r ?? lv.goal.radius)) || 28, 20, 40);
  lv.goal = pt(lv.goal);
  lv.goal.r = goalR;      /* pt() 只保留 x/y，半径单独带过来 */
  const gTop = surfaceY(lv, lv.goal.x);
  if (gTop !== null && lv.goal.y > gTop + 30) lv.goal.y = Math.max(40, gTop - 40);
  return lv;
}

function loadInto(app, level) {
  app.state.allLevels = [level];
  app.state.li = 0;
  app.state.learnOn = false;
  app.state.parts = (level.props || []).map((p) => Object.assign({}, p, {
    a: { ...p.a }, b: { ...p.b }, fixed: true, cost: 0, cd: 0,
  }));
  app.state.parts.forEach((p) => { if (p.motion) app.eval('partSyncOrigin(' + JSON.stringify(p) + ')'); });
  /* 开发者模式现在=沙盒（不判终点）；这里要的是"能不能跑到终点"，所以不能开 */
  app.state.devMode = false;
  app.state.mode = 'edit';
  const b = level.defaultBall || {};
  level.defaultBall = { material: b.material || 'plastic', size: b.size || 'medium' };
  app.eval('updateBallPhysics()');
  app.eval('resetBall()');
}

/** 用真实引擎跑一遍，看球会不会掉出画面/卡死 */
export function simulate(level, seconds = 4) {
  const app = loadApp();
  loadInto(app, level);
  app.eval('startRun()');
  if (app.state.mode !== 'run') return { ran: false, fellOut: true, reason: '关卡无法开始' };
  let minY = 1e9, maxY = -1e9;
  for (let i = 0; i < Math.round(seconds * 60); i++) {
    app.eval('stepSimulation(1/60)');
    const b = app.state.bodies[0] || {};
    minY = Math.min(minY, b.y); maxY = Math.max(maxY, b.y);
    if (app.state.mode === 'done') break;
    if (app.state.mode !== 'run') break;
  }
  const fellOut = maxY > H + 40 || (app.state.bodies[0] && app.state.bodies[0].y > H + 40);
  return {
    ran: true,
    fellOut,
    reachedGoal: app.state.mode === 'done',
    elapsed: +app.state.elapsed.toFixed(2),
    ball: app.state.bodies[0] ? { x: +app.state.bodies[0].x.toFixed(0), y: +app.state.bodies[0].y.toFixed(0) } : null,
    bounds: { minY: +minY.toFixed(0), maxY: +maxY.toFixed(0) },
  };
}

/** 完整校验：结构 + 试跑 */
export function check(raw) {
  const src = normalizeAliases(JSON.parse(JSON.stringify(raw || {})));
  /* warnings 记录模型漏了什么（自愈能补），blockers 才是真的不能用 */
  const warnings = [];
  if (!Array.isArray(src.terrain) || src.terrain.length === 0) warnings.push('没有地形（已补地板）');
  if (!src.start) warnings.push('缺少起点（已补）');
  if (!src.goal) warnings.push('缺少终点（已补）');
  const lv = repair(src);
  const sim = simulate(lv, 4);
  const blockers = [];
  if (!sim.ran) blockers.push('关卡无法开始运行');
  if (sim.fellOut) blockers.push('小球会掉出画面');
  /* 只剩一条自动补的地板 = 模型其实什么都没画，别假装建模成功 */
  const userTerrain = (src.terrain || []).filter((t) => len({ a: pt(t.a), b: pt(t.b) }) >= MIN_LEN).length;
  const userProps = (src.props || src.objects || src.parts || []).length;
  const empty = userTerrain === 0 && userProps === 0;
  if (empty) blockers.push('模型没有给出可演示的场景');
  return { level: lv, sim, warnings, blockers, empty, issues: [...warnings, ...blockers], ok: blockers.length === 0 };
}
