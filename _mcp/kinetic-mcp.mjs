#!/usr/bin/env node
/**
 * Kinetic Courier MCP 服务（stdio JSON-RPC 2.0，零依赖）
 *
 * 分工：模型负责「读懂题目、写关卡」，本服务负责「模型做不了的那部分」——
 * 用真实的物理引擎把关卡跑一遍，告诉模型球有没有到、花了多少钱、有没有出界。
 * 模型据此改，直到校验通过，再把最终 JSON 交给页面导入。
 */
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..');
const { loadApp } = require(join(ROOT, '_tests', 'harness.js'));

const PROTOCOL = '2024-11-05';

/* ---------- 引擎适配 ---------- */
function makeApp() { return loadApp(); }

function normalizeLevel(level) {
  const lv = JSON.parse(JSON.stringify(level || {}));
  lv.name = lv.name || '模型生成关卡';
  lv.badge = lv.badge || '力学';
  lv.hint = lv.hint || '';
  lv.budget = Number.isFinite(lv.budget) ? lv.budget : 9999;
  lv.refCost = Number.isFinite(lv.refCost) ? lv.refCost : lv.budget;
  lv.defaultBall = lv.defaultBall || { material: 'plastic', size: 'medium' };
  lv.terrain = Array.isArray(lv.terrain) ? lv.terrain : [];
  lv.props = Array.isArray(lv.props) ? lv.props : [];
  return lv;
}

function loadLevelInto(app, level) {
  const lv = normalizeLevel(level);
  app.state.allLevels = [lv];
  app.state.li = 0;
  app.state.parts = lv.props.map((p) => Object.assign({}, p, {
    a: { ...p.a }, b: { ...p.b }, fixed: true, cost: 0, cd: 0,
  }));
  app.state.parts.forEach((p) => { if (p.motion) app.eval('partSyncOrigin(' + JSON.stringify(p) + ')'); });
  /* 不要用 devMode 来跳过预算：开发者模式现在等于沙盒（不判定终点） */
  app.state.devMode = false;
  app.state.mode = 'edit';
  lv.defaultBall = lv.defaultBall || { material: 'plastic', size: 'medium' };
  app.eval('updateBallPhysics()');
  app.eval('resetBall()');
  return lv;
}

/* ---------- 工具实现 ---------- */
function listComponents() {
  const app = makeApp();
  const nonSolid = app.eval('NON_SOLID') || {};
  return Object.entries(app.COMPONENTS).map(([type, d]) => ({
    type, name: d.name, cat: d.cat, desc: d.desc,
    cost: { base: d.baseCost, perPixel: d.costDiv ? +(1 / d.costDiv).toFixed(4) : 0 },
    solid: !nonSolid[type],
  }));
}

function levelSchema() {
  return {
    level: {
      name: 'string', badge: '力学|电磁|工程', hint: 'string',
      budget: 'number（玩家可用预算）', refCost: 'number（三星线）',
      defaultBall: { material: Object.keys(makeApp().BALL_MATERIALS), size: Object.keys(makeApp().BALL_SIZES) },
      start: { x: '0..960', y: '0..600' },
      goal: { x: '0..960', y: '0..600', r: '18..40' },
      terrain: '[{a:{x,y}, b:{x,y}}]  静态地形，线段',
      props: '[{type, a, b, ...参数}]  固定障碍，不计预算',
      solution: '[{type, a, b, ...}]  参考答案（可留空，用 search_solution 求）',
    },
    world: { width: 960, height: 600, gravity: 1500 },
    learnProblem: {
      id: 'string', tag: '力学|电磁|工程', title: 'string',
      keywords: 'string[]', prompt: '题目原文', given: 'string[]',
      answer: '结论（含数字）', demo: { sec: '演示秒数' },
      level: '上面的 level',
      steps: '[{t: 秒, title, text, formula}]  t 必须递增且在 demo.sec 内',
    },
  };
}

function validateLevel({ level }) {
  const issues = [];
  const lv = normalizeLevel(level);
  const warn = (m) => issues.push({ level: 'warn', message: m });
  const bad = (m) => issues.push({ level: 'error', message: m });
  const inWorld = (p, n) => {
    if (p.x < 0 || p.x > 960 || p.y < 0 || p.y > 600) bad(`${n} 超出画布 (${p.x},${p.y})`);
  };
  inWorld(lv.start, 'start'); inWorld(lv.goal, 'start');
  if (!(lv.goal.r >= 10)) bad('goal.r 太小，球碰不到');
  if (!lv.terrain.length && !lv.props.length) warn('关卡是空的：没有地形也没有固定障碍');
  const app = makeApp();
  const minLen = app.MIN_LEN;
  const walk = (list, tag) => {
    for (const p of list) {
      if (!app.COMPONENTS[p.type]) { bad(`${tag} 里出现未知装置 ${p.type}`); continue; }
      const len = Math.hypot(p.b.x - p.a.x, p.b.y - p.a.y);
      if (len < minLen - 5) warn(`${tag} 的 ${p.type} 太短（${len.toFixed(0)} < ${minLen}）`);
      if (len > 340) warn(`${tag} 的 ${p.type} 超过最大长度 340`);
      inWorld(p.a, `${tag}.${p.type}.a`); inWorld(p.b, `${tag}.${p.type}.b`);
    }
  };
  walk(lv.props || [], 'props'); walk(lv.solution || [], 'solution');
  if ((lv.props || []).some((p) => p.type === 'spike') && !lv.terrain.length) warn('尖刺下面没有地形');
  return { ok: !issues.some((i) => i.level === 'error'), issues };
}

function simulateLevel({ level, seconds }) {
  const app = makeApp();
  const lv = loadLevelInto(app, level);
  const secs = Math.min(Math.max(Number(seconds) || 8, 0.5), 20);
  app.eval('startRun()');
  if (app.state.mode !== 'run') return { ok: false, error: '关卡无法开始运行' };
  let minY = 1e9, maxY = -1e9, minX = 1e9, maxX = -1e9, reachedAt = null;
  const frames = Math.round(secs * 60);
  for (let i = 0; i < frames; i++) {
    app.eval('stepSimulation(1/60)');
    const b = app.state.bodies[0] || { x: 0, y: 0 };
    minY = Math.min(minY, b.y); maxY = Math.max(maxY, b.y);
    minX = Math.min(minX, b.x); maxX = Math.max(maxX, b.x);
    if (app.state.mode === 'done') { reachedAt = app.state.elapsed; break; }
    if (app.state.mode !== 'run') break;
  }
  return {
    ok: true,
    reachedGoal: app.state.mode === 'done',
    elapsed: +app.state.elapsed.toFixed(2),
    reachedAt: reachedAt === null ? null : +reachedAt.toFixed(2),
    cost: app.totalCost(),
    budget: lv.budget,
    overBudget: app.totalCost() > lv.budget,
    ball: app.state.bodies[0] ? { x: +app.state.bodies[0].x.toFixed(1), y: +app.state.bodies[0].y.toFixed(1) } : null,
    bounds: { minX: +minX.toFixed(0), maxX: +maxX.toFixed(0), minY: +minY.toFixed(0), maxY: +maxY.toFixed(0) },
    offscreen: minY < -8 || maxY > 608 || minX < -60 || maxX > 1020,
  };
}

function searchSolution({ level, seconds, iterations }) {
  const maxIter = Math.min(Math.max(Number(iterations) || 400, 20), 4000);
  const app = makeApp();
  const lv = normalizeLevel(level);
  const pick = (a) => a[Math.floor(Math.random() * a.length)];
  const rr = (a, b) => a + Math.random() * (b - a);
  const cost = (t, len) => Math.max(6, Math.round(len / app.COMPONENTS[t].costDiv) + app.COMPONENTS[t].baseCost);
  const types = ['ramp', 'ramp', 'ramp', 'bouncy', 'spring', 'belt', 'fan', 'wall'];
  if (['north', 'south', 'ferro', 'positive', 'negative'].includes(lv.defaultBall.material)) {
    types.push('magnet', 'magnet', 'efield', 'coil');
  }
  let best = null;
  for (let it = 0; it < maxIter; it++) {
    const n = 1 + Math.floor(Math.random() * 3);
    const list = [];
    let total = 0;
    for (let i = 0; i < n; i++) {
      const t = pick(types);
      const ax = rr(30, 780), ay = rr(120, 540);
      const len = rr(90, 300), ang = rr(-0.4, 0.8);
      const b = { x: Math.min(920, ax + Math.cos(ang) * len), y: Math.min(560, ay + Math.sin(ang) * len) };
      const c = cost(t, Math.hypot(b.x - ax, b.y - ay));
      if (total + c > lv.budget) break;
      total += c;
      list.push({ type: t, a: { x: +ax.toFixed(0), y: +ay.toFixed(0) }, b: { x: +b.x.toFixed(0), y: +b.y.toFixed(0) } });
    }
    if (!list.length) continue;
    const res = simulateLevel({ level: Object.assign({}, lv, { props: lv.props }), seconds: seconds || 8 });
    /* simulateLevel 用的是关卡自带 solution；这里改成逐候选试跑 */
    const app2 = makeApp();
    const full = Object.assign({}, lv, { props: (lv.props || []).concat(list.map((p) => Object.assign({}, p, { fixed: true, cost: 0 }))) });
    const r2 = simulateLevel({ level: full, seconds: seconds || 8 });
    if (r2.reachedGoal && !r2.offscreen) {
      if (!best || total < best.cost) best = { cost: total, parts: list, elapsed: r2.elapsed };
      if (total <= lv.budget * 0.6) break;
    }
    void res;
  }
  return best ? { found: true, ...best } : { found: false, hint: '试了 ' + maxIter + ' 组都没到终点，建议放宽预算、加大坡度或缩短距离' };
}

function validateLearnProblem({ problem }) {
  const p = problem || {};
  const issues = [];
  const bad = (m) => issues.push({ level: 'error', message: m });
  for (const k of ['title', 'prompt', 'answer']) if (!p[k]) bad(`缺少 ${k}`);
  if (!Array.isArray(p.steps) || !p.steps.length) bad('steps 不能为空');
  if (!p.level) bad('缺少 level');
  const demo = (p.demo && p.demo.sec) || 4;
  let lastT = -1;
  for (const [i, st] of (p.steps || []).entries()) {
    if (!(st.t >= 0)) bad(`steps[${i}].t 必须 >= 0`);
    if (st.t < lastT) bad(`steps[${i}].t 必须递增`);
    if (st.t > demo) bad(`steps[${i}].t 超出 demo.sec=${demo}`);
    lastT = st.t;
    if (!st.title || !st.text) bad(`steps[${i}] 缺少 title/text`);
  }
  let sim = null;
  if (p.level) {
    const v = validateLevel({ level: p.level });
    issues.push(...v.issues);
    sim = simulateLevel({ level: p.level, seconds: demo });
  }
  return { ok: !issues.some((i) => i.level === 'error'), issues, simulation: sim };
}

/* ---------- MCP 协议 ---------- */
const TOOLS = [
  {
    name: 'list_components',
    description: '列出所有装置及其分类、造价规则、是否参与碰撞。写关卡前先看这个。',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'level_schema',
    description: '返回关卡与学习题目的 JSON 结构、世界尺寸与字段约束。',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'validate_level',
    description: '静态校验关卡 JSON：坐标越界、未知装置、线段过短、目标半径过小等。',
    inputSchema: { type: 'object', properties: { level: { type: 'object' } }, required: ['level'] },
  },
  {
    name: 'simulate_level',
    description: '用真实物理引擎跑一遍关卡，返回是否到达终点、用时、造价、是否出界。改完关卡务必调它。',
    inputSchema: {
      type: 'object',
      properties: { level: { type: 'object' }, seconds: { type: 'number', description: '最多模拟多少秒，默认 8' } },
      required: ['level'],
    },
  },
  {
    name: 'search_solution',
    description: '为关卡随机搜索一份能通关的装置方案，返回可放进 solution 的零件列表。',
    inputSchema: {
      type: 'object',
      properties: { level: { type: 'object' }, seconds: { type: 'number' }, iterations: { type: 'number' } },
      required: ['level'],
    },
  },
  {
    name: 'validate_learn_problem',
    description: '校验一整套学习题目（题干+步骤+关卡），并跑仿真确认演示不会飞出画面。',
    inputSchema: { type: 'object', properties: { problem: { type: 'object' } }, required: ['problem'] },
  },
];

const HANDLERS = {
  list_components: () => listComponents(),
  level_schema: () => levelSchema(),
  validate_level: validateLevel,
  simulate_level: simulateLevel,
  search_solution: searchSolution,
  validate_learn_problem: validateLearnProblem,
};

function send(msg) {
  process.stdout.write(JSON.stringify(msg) + '\n');
}

function handle(req) {
  const { id, method, params } = req;
  if (method === 'initialize') {
    return { jsonrpc: '2.0', id, result: {
      protocolVersion: (params && params.protocolVersion) || PROTOCOL,
      capabilities: { tools: {} },
      serverInfo: { name: 'kinetic-courier', version: '1.0.0' },
    } };
  }
  if (method === 'tools/list') return { jsonrpc: '2.0', id, result: { tools: TOOLS } };
  if (method === 'tools/call') {
    const name = params && params.name;
    const args = (params && params.arguments) || {};
    const fn = HANDLERS[name];
    if (!fn) return { jsonrpc: '2.0', id, error: { code: -32601, message: 'unknown tool: ' + name } };
    try {
      const out = fn(args);
      return { jsonrpc: '2.0', id, result: { content: [{ type: 'text', text: JSON.stringify(out, null, 1) }] } };
    } catch (e) {
      return { jsonrpc: '2.0', id, result: { isError: true, content: [{ type: 'text', text: '工具执行失败：' + (e && e.message) }] } };
    }
  }
  if (method === 'ping') return { jsonrpc: '2.0', id, result: {} };
  if (id === undefined) return null;            /* notification */
  return { jsonrpc: '2.0', id, error: { code: -32601, message: 'unknown method: ' + method } };
}

let buf = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk) => {
  buf += chunk;
  let i;
  while ((i = buf.indexOf('\n')) >= 0) {
    const line = buf.slice(0, i).trim();
    buf = buf.slice(i + 1);
    if (!line) continue;
    let req;
    try { req = JSON.parse(line); } catch { continue; }
    const res = handle(req);
    if (res) send(res);
  }
});
process.stdin.on('end', () => process.exit(0));
