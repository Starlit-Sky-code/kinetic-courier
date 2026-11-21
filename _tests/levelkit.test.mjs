/** 关卡自愈与校验。 node _tests/levelkit.test.mjs */
import { repair, check, surfaceY } from '../thought-line/levelkit.mjs';

let pass = 0, fail = 0;
const ok = (cond, label, extra = '') => {
  if (cond) { pass++; console.log('  ✓ ' + label + (extra ? '  ' + extra : '')); }
  else { fail++; console.log('  ✗ ' + label + '  ' + extra); }
};

console.log('\n== 关卡自愈 ==');

{
  const lv = repair({ terrain: [{ a: { x: 0, y: 300 }, b: { x: 900, y: 520 } }], start: { x: 60, y: 120 } });
  ok(lv.terrain.some((t) => Math.abs(t.a.y - t.b.y) < 5 && t.a.y > 500), '没有地板时补一条', `${lv.terrain.length} 段`);
  ok(surfaceY(lv, lv.start.x) !== null, '球的正下方一定有面', `y=${Math.round(lv.start.y)} / 地面 ${Math.round(surfaceY(lv, lv.start.x))}`);
  ok(lv.goal && lv.goal.r === 28, '缺终点时补一个');
}

{
  const lv = repair({ terrain: [{ a: { x: 0, y: 560 }, b: { x: 960, y: 560 } }], start: { x: 60, y: 600 } });
  ok(lv.start.y < 540, '埋进地里的球被抬起来', `y=${Math.round(lv.start.y)}`);
}

{
  const lv = repair({ terrain: [{ a: { x: 0, y: 560 }, b: { x: 960, y: 560 } }], start: { x: 60, y: 100 }, end: { x: 900, y: 300, radius: 33 } });
  ok(lv.goal && lv.goal.x === 900 && lv.goal.r === 33, 'end/radius 别名被识别', JSON.stringify(lv.goal));
}

{
  const lv = repair({ terrain: [{ a: { x: 0, y: 560 }, b: { x: 960, y: 560 } }], objects: [{ type: 'ramp', a: { x: 100, y: 200 }, b: { x: 300, y: 400 } }] });
  ok(lv.props.length === 1 && lv.props[0].type === 'ramp', 'objects 别名被识别');
}

{
  const lv = repair({ terrain: [{ a: { x: 0, y: 560 }, b: { x: 960, y: 560 } }], props: [{ type: 'ramp', a: { x: 100, y: 200 }, b: { x: 105, y: 203 } }] });
  ok(lv.props.length === 0, '太短的线段被丢掉');
}

{
  const lv = repair({ terrain: [{ a: { x: -90, y: 900 }, b: { x: 2000, y: 560 } }] });
  ok(lv.terrain.every((t) => t.a.x >= 0 && t.a.x <= 960 && t.b.y >= 0 && t.b.y <= 600), '越界坐标被夹回画布');
}

{
  const once = repair({ terrain: [{ a: { x: 200, y: 300 }, b: { x: 900, y: 520 } }], start: { x: 60, y: 120 } });
  const twice = repair(once);
  ok(JSON.stringify(once) === JSON.stringify(twice), 'repair 幂等');
}

console.log('\n== 完整校验 ==');
{
  const r = check({ terrain: [{ a: { x: 0, y: 560 }, b: { x: 960, y: 560 } }], start: { x: 60, y: 100 }, goal: { x: 900, y: 520, r: 28 } });
  ok(r.ok, '正常关卡通过');
  ok(r.sim.ran && !r.sim.fellOut, '试跑没有掉出画面', `球停在 (${r.sim.ball.x},${r.sim.ball.y})`);
}
{
  const r = check({});
  ok(r.empty === true && !r.ok, '空关卡被标记为「无法演示」', r.blockers.join(' / '));
  ok(r.level.terrain.length >= 1, '仍然给出可渲染的地面');
  ok(r.warnings.length >= 2, '记录补了什么', r.warnings.join(' / '));
}
{
  const r = check({ terrain: [{ a: { x: 200, y: 300 }, b: { x: 900, y: 400 } }], start: { x: 60, y: 120 } });
  ok(r.ok, '斜面无地板也能救回来');
}

console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
process.exit(fail ? 1 : 0);
