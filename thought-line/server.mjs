#!/usr/bin/env node
/**
 * Thought Line demo server：把 DeepSeek 的推理流接到前端组件上。
 *   GET  /             → 组件页面
 *   POST /api/ask      → SSE：reasoning / step / answer / done / error
 * 密钥从 ~/.dsh/.credentials.yaml 或环境变量 DEEPSEEK_API_KEY 读取，不写死。
 */
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { check } from './levelkit.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 8899);

function cred(name) {
  const env = process.env[name];
  if (env) return env;
  try {
    const yml = readFileSync(join(homedir(), '.dsh', '.credentials.yaml'), 'utf8');
    const m = yml.match(new RegExp(name + ':\\s*["\']?([A-Za-z0-9_\\-]+)["\']?'));
    if (m) return m[1];
  } catch {}
  return '';
}
const apiKey = () => cred('DEEPSEEK_API_KEY');

function extractLevelJson(text) {
  const re = /```(?:json)?\s*([\s\S]*?)```/g;
  const hits = [...String(text || '').matchAll(re)];
  for (let i = hits.length - 1; i >= 0; i--) {
    try {
      const o = JSON.parse(hits[i][1]);
      if (o && (o.terrain || o.props)) return { level: o, raw: hits[i][0] };
    } catch {}
  }
  return null;
}

/** 场景跑不通时，把具体问题回喂给模型，请它只输出修正后的 JSON */
async function askForFix({ prompt, key, endpoint, model, answerText, issues }) {
  try {
    const r = await fetch(endpoint, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` },
      body: JSON.stringify({
        model,
        stream: false,
        messages: [
          { role: 'user', content: prompt },
          { role: 'assistant', content: String(answerText).slice(-4000) },
          { role: 'user', content: `上面返回的关卡 JSON 有以下问题：${issues.join('；')}。` +
            '请只输出修正后的 ```json 代码块，坐标必须完整落在 0-960 × 0-600 内，' +
            '必须有横贯底部的平台，小球起点要在平台上方的空中。' },
        ],
      }),
    });
    if (!r.ok) return null;
    const j = await r.json();
    const text = j.choices?.[0]?.message?.content || '';
    return extractLevelJson(text)?.level || null;
  } catch { return null; }
}

function sse(res, event, data) {
  res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
}

async function ask(req, res) {
  res.writeHead(200, {
    'content-type': 'text/event-stream; charset=utf-8',
    'cache-control': 'no-cache',
    connection: 'keep-alive',
    'access-control-allow-origin': '*',
  });
  let body = '';
  for await (const chunk of req) body += chunk;
  let prompt = '用三句话解释什么是惯性。';
  let image = '';
  let scene = null;
  try { const j = JSON.parse(body || '{}'); prompt = j.prompt || prompt; image = j.image || ''; scene = j.scene || null; } catch {}
  const wantsVision = Boolean(image);
  const key = wantsVision ? cred('OPENROUTER_API_KEY') : apiKey();
  if (!key) { sse(res, 'error', { message: wantsVision ? '没找到 OPENROUTER_API_KEY' : '没找到 DEEPSEEK_API_KEY' }); return res.end(); }

  const endpoint = wantsVision ? 'https://openrouter.ai/api/v1/chat/completions' : 'https://api.deepseek.com/chat/completions';
  const model = wantsVision ? (process.env.VISION_MODEL || 'nvidia/nemotron-3.5-super-vl:free') : (process.env.MODEL || 'deepseek-reasoner');
  let sceneText = '';
  if (scene) {
    const parts = (scene.parts || []).join('、') || '（空）';
    const terr = (scene.terrain || []).join('、') || '（空）';
    sceneText = `\n\n【当前画布】你正处在一个 960×600 的物理沙盒里，左侧画布此刻的内容是：` +
      `关卡「${scene.levelName || '未命名'}」；地形 ${scene.terrainCount} 段：${terr}；` +
      `装置 ${scene.partsCount} 个：${parts}；小球 ${scene.ball.material}/${scene.ball.size} 在 (${scene.ball.x},${scene.ball.y})；` +
      (scene.goal ? `终点 (${scene.goal.x},${scene.goal.y})；` : '') +
      (scene.running ? '当前正在运行。' : '当前未运行。') +
      '\n用户问"左侧/画布/这个场景"时，指的就是上面这些，你可以直接据此回答，不要说你看不到画面。';
  }
  const sys = '你是「力学快递」网页里的物理助教。回答简洁，先推理再给结论。' + sceneText + '\n' +
    '如果题目里出现了斜面、滑轮、弹簧、轨道、电路这类**可以画出来**的装置，就必须在最后输出关卡 JSON，' +
    '而且要尽量把题目里的东西都摆出来（斜面用 terrain 的两条线段表示，墙用 wall，弹簧用 spring，物块用 defaultBall）。' +
    '即使是静力学题，也要用现有装置把几何摆出来：斜面用 terrain 两条线段、物块用 defaultBall、' +
    '弹簧用 spring、墙用 wall，哪怕小球不会动。**不要省略 JSON。**' +
    '例如斜面+弹簧的题，正确输出形如：' +
    '{"name":"斜面弹簧","terrain":[{"a":{"x":0,"y":560},"b":{"x":960,"y":560}},{"a":{"x":180,"y":200},"b":{"x":820,"y":520}}],' +
    '"props":[{"type":"wall","a":{"x":150,"y":140},"b":{"x":150,"y":320}},{"type":"spring","a":{"x":150,"y":240},"b":{"x":380,"y":420}}],' +
    '"start":{"x":300,"y":300},"goal":{"x":900,"y":500,"r":28},"defaultBall":{"material":"plastic","size":"medium"}}。' +
    '如果题目涉及具体物理场景，请在最后额外输出一个 json 代码块，形如：' +
    '{"name":"场景名","terrain":[{"a":{"x":0,"y":520},"b":{"x":960,"y":520}}],' +
    '"props":[{"type":"ramp","a":{"x":120,"y":200},"b":{"x":400,"y":420}}],' +
    '"defaultBall":{"material":"plastic","size":"medium"}}；坐标系 x 0-960、y 0-600，y 向下。' +
    '可用装置 type：ramp、spring、belt、bouncy、wall、fan、lever、rotor、spike、piston、magnet、efield、coil、battery、wire、switch、lamp、door。';
  const userContent = wantsVision
    ? [{ type: 'text', text: prompt }, { type: 'image_url', image_url: { url: image } }]
    : prompt;

  const ac = new AbortController();
  req.on('close', () => ac.abort());
  try {
    const r = await fetch(endpoint, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` },
      body: JSON.stringify({
        model,
        stream: true,
        messages: [
          { role: 'system', content: sys },
          { role: 'user', content: userContent },
        ],
      }),
      signal: ac.signal,
    });
    if (!r.ok || !r.body) {
      sse(res, 'error', { message: `模型返回 ${r.status}` });
      return res.end();
    }
    const reader = r.body.getReader();
    const dec = new TextDecoder();
    let buf = '';
    let answerText = '';
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i).trim();
        buf = buf.slice(i + 1);
        if (!line.startsWith('data:')) continue;
        const payload = line.slice(5).trim();
        if (payload === '[DONE]') continue;
        let json;
        try { json = JSON.parse(payload); } catch { continue; }
        const d = json.choices?.[0]?.delta || {};
        if (d.reasoning_content) sse(res, 'reasoning', { text: d.reasoning_content });
        if (d.content) { answerText += d.content; sse(res, 'answer', { text: d.content }); }
      }
    }
    /* ---- 关卡校验：解析 → 自愈 → 试跑 → 不合格再问一次 ---- */
    const found = extractLevelJson(answerText);
    let report = null;
    if (found) {
      let result = check(found);
      if (!result.ok) {
        const fixed = await askForFix({ prompt, key, endpoint, model, answerText, issues: result.issues });
        const again = fixed ? check(fixed) : null;
        if (again) { result = again; answerText = answerText.replace(found.raw, '').trim() + '\n\n（已按建议修正场景 JSON）'; }
      }
      report = { ok: result.ok, issues: result.issues, warnings: result.warnings, sim: result.sim };
      sse(res, 'level', { level: result.level, report });
      sse(res, 'answer_final', { text: answerText });
    }
    sse(res, 'done', {});
  } catch (e) {
    if (e.name !== 'AbortError') sse(res, 'error', { message: String(e.message || e) });
  }
  res.end();
}

createServer(async (req, res) => {
  const path = new URL(req.url, 'http://127.0.0.1').pathname;
  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      'access-control-allow-origin': '*',
      'access-control-allow-headers': 'content-type',
      'access-control-allow-methods': 'POST, OPTIONS',
    });
    return res.end();
  }
  if (req.method === 'POST' && path === '/api/ask') return ask(req, res);
  if (path === '/' || path === '/index.html') {
    const html = await readFile(join(HERE, 'index.html'));
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    return res.end(html);
  }
  res.writeHead(404); res.end('not found');
}).listen(PORT, '127.0.0.1', () => {
  console.log(`Thought Line demo → http://127.0.0.1:${PORT}`);
});
