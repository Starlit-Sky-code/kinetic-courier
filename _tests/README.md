# 物理引擎测试床

不需要浏览器。`harness.js` 用 `node:vm` + 假 DOM 加载 `app.js`，只跑物理、不跑真实画布，
所以可以在命令行里断言数值、复现轨迹、量性能。

```bash
node _tests/physics.test.js              # 24 项回归 / 正确性 / 稳定性 / 性能断言
node _tests/golden.js --check            # 与 golden.json 里的基准轨迹比对（容差随场景）
node _tests/golden.js --record           # 重新录制基准轨迹（改物理后需要重录时用）
node _tests/bench.js _tests/baseline.app.js   # A/B 对比：同进程测旧/新两版引擎
node _tests/solve.js 6                        # 随机搜索某关的通关方案（验证新关卡可解）
_tests/shot.sh ui "?scene=rest" 1920x1080      # 无头 Firefox 截图（需要 /usr/bin/firefox）
```

## 覆盖内容

| 文件 | 作用 |
| --- | --- |
| `harness.js` | vm + 假 DOM/画布，导出 `state / physicsStep / loop / render …` |
| `physics.test.js` | 解析解对比（自由落体、斜面、恢复系数、弹簧）、奇点、穿透、确定性、帧率无关性、关卡可通关、吞吐基准 |
| `golden.js` | 5 个混合场景的轨迹金标，捕捉无意的行为漂移 |
| `bench.js` | 旧/新引擎同进程 A/B，输出 µs/步、µs/帧、每帧 `getComputedStyle` 次数 |
| `baseline.app.js` | 优化前的 `app.js` 快照，仅供 `bench.js` 做 A/B 对比 |
| `accuracy.js` | 同一步进器在 dt 与 dt/4 下的收敛性对比（单步误差估计） |
| `solve.js` | 关卡求解器：随机搜装置组合，输出可通关方案（用于验证新关卡并生成回归用例） |
| `shot.sh` / `shots/` | 无头 Firefox 截图：注入脚本摆场景（`scene=rest|forces|flow|still|select`）、开曲线（`chart=v`），输出到 `_tests/shots/` |

## 说明

- `physicsStep(dt)` 现在自己清空 `contacts/emForces`，测试里不必手动清。
- `loop(t)` 的 `t` 单位是毫秒，首帧 `dt=0`（`state.lastT` 未初始化时）。
- 断言闸值是按当前引擎调的；改物理参数后先跑 `--record` 再改断言。

## 注意：NODE_OPTIONS 污染

如果某个 DSH 插件往 `NODE_OPTIONS` 里塞了 `--import=<不存在的文件>`，所有 `node` 命令都会失败。
跑测试前先清掉：

```bash
NODE_OPTIONS= node _tests/physics.test.js
NODE_OPTIONS= node _tests/levelkit.test.mjs   # 关卡自愈与校验
```
