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

const HERE = dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 8899);

function apiKey() {
  if (process.env.DEEPSEEK_API_KEY) return process.env.DEEPSEEK_API_KEY;
  try {
    const yml = readFileSync(join(homedir(), '.dsh', '.credentials.yaml'), 'utf8');
    const m = yml.match(/DEEPSEEK_API_KEY:\s*["']?([A-Za-z0-9_\-]+)["']?/);
    if (m) return m[1];
  } catch {}
  return '';
}

function sse(res, event, data) {
  res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
}

async function ask(req, res) {
  const key = apiKey();
  res.writeHead(200, {
    'content-type': 'text/event-stream; charset=utf-8',
    'cache-control': 'no-cache',
    connection: 'keep-alive',
    'access-control-allow-origin': '*',
  });
  if (!key) { sse(res, 'error', { message: '没找到 DEEPSEEK_API_KEY' }); return res.end(); }
  let body = '';
  for await (const chunk of req) body += chunk;
  let prompt = '用三句话解释什么是惯性。';
  try { prompt = JSON.parse(body || '{}').prompt || prompt; } catch {}

  const ac = new AbortController();
  req.on('close', () => ac.abort());
  try {
    const r = await fetch('https://api.deepseek.com/chat/completions', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` },
      body: JSON.stringify({
        model: process.env.MODEL || 'deepseek-reasoner',
        stream: true,
        messages: [
          { role: 'system', content: '你是物理老师，回答简洁，先推理再给结论。' },
          { role: 'user', content: prompt },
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
        if (d.content) sse(res, 'answer', { text: d.content });
      }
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
