#!/usr/bin/env node
/** 自测：把 MCP 服务当成真正的客户端来驱动，六个工具全部跑一遍。 */
import { spawn } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const proc = spawn('node', [join(HERE, 'kinetic-mcp.mjs')], { cwd: join(HERE, '..') });
let buf = '';
const pending = new Map();
let seq = 0;
proc.stdout.on('data', (d) => {
  buf += d;
  let i;
  while ((i = buf.indexOf('\n')) >= 0) {
    const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
    if (!line) continue;
    const msg = JSON.parse(line);
    const done = pending.get(msg.id);
    if (done) { pending.delete(msg.id); done(msg); }
  }
});
const rpc = (method, params) => new Promise((res) => {
  const id = ++seq; pending.set(id, res);
  proc.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
});
const call = async (name, args) => {
  const r = await rpc('tools/call', { name, arguments: args });
  if (r.result && r.result.isError) throw new Error(r.result.content[0].text);
  return JSON.parse(r.result.content[0].text);
};

let pass = 0, fail = 0;
const ok = (cond, label, extra = '') => {
  if (cond) { pass++; console.log('  ✓ ' + label + (extra ? '  ' + extra : '')); }
  else { fail++; console.log('  ✗ ' + label + '  ' + extra); }
};

const LEVEL = {
  name: '自测 · 斜面', badge: '力学', hint: '', budget: 120, refCost: 100,
  defaultBall: { material: 'plastic', size: 'medium' },
  start: { x: 60, y: 120 }, goal: { x: 880, y: 480, r: 28 },
  terrain: [{ a: { x: 40, y: 160 }, b: { x: 420, y: 480 } }, { a: { x: 420, y: 480 }, b: { x: 940, y: 480 } }],
};

await rpc('initialize', { protocolVersion: '2024-11-05' });
const init = await rpc('ping', {});
ok(!!init, 'initialize / ping');

const tools = await rpc('tools/list', {});
ok(tools.result.tools.length === 6, 'tools/list', tools.result.tools.map((t) => t.name).join(','));

const comps = await call('list_components', {});
ok(comps.length === 18, 'list_components', `${comps.length} 种装置`);
ok(comps.some((c) => c.type === 'door' && c.solid), '闸门是实体');

const schema = await call('level_schema', {});
ok(schema.world.width === 960 && typeof schema.level.terrain === 'string', 'level_schema');

const bad = await call('validate_level', { level: { ...LEVEL, start: { x: -50, y: 900 } } });
ok(!bad.ok && bad.issues.length, 'validate_level 能抓到越界', bad.issues[0].message);

const good = await call('validate_level', { level: LEVEL });
ok(good.ok, 'validate_level 通过正常关卡');

const sim = await call('simulate_level', { level: LEVEL, seconds: 6 });
ok(sim.ok && sim.reachedGoal, 'simulate_level 到达终点', `${sim.reachedAt}s / ${sim.cost} 造价`);

const dead = await call('simulate_level', { level: { ...LEVEL, terrain: [] }, seconds: 4 });
ok(dead.ok && !dead.reachedGoal, 'simulate_level 判定没到');

const sol = await call('search_solution', { level: { ...LEVEL, budget: 200, goal: { x: 880, y: 300, r: 40 } }, iterations: 200 });
ok(sol.found || sol.hint, 'search_solution 有结论', sol.found ? `${sol.cost} 造价` : '未找到（有提示）');

const problem = {
  id: 'selftest', tag: '力学', title: '自测题', keywords: ['斜面'],
  prompt: '题目原文', given: ['m=1kg'], answer: 'v=3 m/s', demo: { sec: 3 },
  level: LEVEL,
  steps: [{ t: 0, title: '第一步', text: '受力分析', formula: 'N=mg cosθ' },
          { t: 1.5, title: '第二步', text: '列方程', formula: 'ma=mg sinθ-f' }],
};
const vp = await call('validate_learn_problem', { problem });
ok(vp.ok && vp.simulation && vp.simulation.reachedGoal, 'validate_learn_problem 通过', `演示 ${vp.simulation.elapsed}s`);

const badProblem = { ...problem, steps: [{ t: 5, title: 'x', text: 'y' }] };
const vp2 = await call('validate_learn_problem', { problem: badProblem });
ok(!vp2.ok, 'validate_learn_problem 抓到步骤越界', vp2.issues.find((i) => /demo/.test(i.message))?.message || '');

proc.kill();
console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
process.exit(fail ? 1 : 0);
