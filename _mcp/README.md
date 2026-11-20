# Kinetic Courier MCP

给**模型**用的工具服务（stdio JSON-RPC，零依赖）。模型负责读懂题目、写关卡；这里负责模型做不了的确定性校验。

```bash
node _mcp/selftest.mjs      # 12 项自检
```

## 工具

| 工具 | 作用 |
|---|---|
| `list_components` | 18 种装置的分类、造价规则、是否参与碰撞 |
| `level_schema` | 关卡 / 学习题目的 JSON 结构与字段约束 |
| `validate_level` | 静态校验：越界、未知装置、线段过短、目标半径 |
| `simulate_level` | **用真实引擎跑一遍**：是否到终点、用时、造价、是否出界 |
| `search_solution` | 随机搜索一份能通关的装置方案 |
| `validate_learn_problem` | 整套题目（题干+步骤+关卡）校验 + 仿真 |

## 闭环

1. 模型读题（文字或图片，图片靠模型自己的视觉能力，网页不做 OCR）
2. 调 `list_components` + `level_schema` 了解约束
3. 写 level → `simulate_level` 检查 → 不通过就改，直到 `reachedGoal: true`
4. 调 `validate_learn_problem` 出最终 JSON
5. 把 JSON 粘进网页学习模式的输入框 → 自动导入并选中

## 注册

已在 `~/.dsh/profiles/web/cordis.patch.yml` 里挂到 `mcp-manager`：

```yaml
- id: mcp-manager
  config:
    servers:
      kinetic-courier:
        transport: stdio
        command: node
        args: ['/home/azusa/项目/Kinetic Courier/_mcp/kinetic-mcp.mjs']
```
