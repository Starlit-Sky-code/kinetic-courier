# Thought Line

一个可独立运行的「推理轨迹」组件：**竖线串步骤 + 实时计时 + 完成后折叠成一行**，数据直接来自模型的流式推理。

```bash
node server.mjs          # → http://127.0.0.1:8899
```

## 结构

| 文件 | 作用 |
|---|---|
| `index.html` | 组件本体（`createThoughtLine(host)`）+ 一个 demo 页面，零依赖、无构建 |
| `server.mjs` | 本地服务：静态页 + `POST /api/ask` 把 DeepSeek 流式转发成 SSE |

## 模型接入

`server.mjs` 调 `https://api.deepseek.com/chat/completions`（`deepseek-reasoner`，`stream: true`），
把 `delta.reasoning_content` 逐段转成 `reasoning` 事件，`delta.content` 转成 `answer` 事件。

密钥来源，按优先级：

1. 环境变量 `DEEPSEEK_API_KEY`
2. `~/.dsh/.credentials.yaml` 里的 `DEEPSEEK_API_KEY`（不落盘到本项目）

换模型：`MODEL=deepseek-chat node server.mjs`。

## 组件 API

```js
const tl = createThoughtLine(document.getElementById('host'));
tl.start();                    // 开始，计时器走起，插入「读题」步
tl.reasoning(deltaText);       // 追加推理；跨段自动另起一步
tl.tool(name, detail);         // 插入一个「调用工具」步
tl.finish();                   // 停表、折叠、显示总用时
tl.stop();                     // 出错时停表
```

状态用 `data-open` 挂在根节点上（`true` 展开 / `false` 折叠），折叠按钮可点开重看。

## 静态截图态

`?demo=live` / `?demo=folded` 会不联网直接渲染两个状态，方便截图和看效果。

## 嵌进游戏页面

游戏的学习模式右侧有「🤖 让 AI 讲解这道题」按钮：

- 组件通过 `<script src="thought-line/component.js">` 引入，挂在 `#lpAI` 上
- 点一下 → `POST /api/ask`，把当前题目 + 它的答案发给模型
- 推理流实时长进 Thought Line，结论接在下面
- 服务没起时页面会提示「先运行 node thought-line/server.mjs」，不会静默失败

跨域：`server.mjs` 对 `/api/ask` 回了 `access-control-allow-origin: *` 并处理了 OPTIONS，
所以 `file://` 直接双击打开的页面也能调。
