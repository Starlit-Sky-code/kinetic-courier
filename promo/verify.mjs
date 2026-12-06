#!/usr/bin/env node
/*
 * 网页短片校验器（零依赖：Node 原生 WebSocket 直连 Chrome DevTools Protocol）
 *
 *   node promo/verify.mjs [--stills DIR]
 *
 * 这一版交付物只有文字 + Canvas/SVG 图形 + CSS 动画，所以检查的是：
 *   1) 产物无外链、无引擎、幕数正确          （静态）
 *   2) 14 幕逐幕渲染：无脚本异常、画面非空      （真实等待入场动画结束后截图）
 *   3) Canvas 后备缓冲 = 布局尺寸 × DPR        （不然放大到 1920 会糊）
 *   4) 当前幕的文字不出 1920×1080 画框          （逐元素量矩形）
 *   5) 点击 / 空格 / → / ← / R 真按键推进       （真实输入事件）
 */
import { spawn, spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdirSync, rmSync, existsSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..');
const PAGE = join(ROOT, 'promo.html');
const OUT = (() => {
  const i = process.argv.indexOf('--stills');
  return i > 0 ? process.argv[i + 1] : join(tmpdir(), 'kc-deck');
})();

const C = { ok: (s) => '\x1b[32m' + s + '\x1b[0m', bad: (s) => '\x1b[31m' + s + '\x1b[0m', dim: (s) => '\x1b[90m' + s + '\x1b[0m', b: (s) => '\x1b[1m' + s + '\x1b[0m' };
let failures = 0;
const line = (ok, label, detail) => {
  if (!ok) failures++;
  console.log((ok ? C.ok('  ✓ ') : C.bad('  ✗ ')) + label + (detail ? '  ' + C.dim(detail) : ''));
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function launch() {
  const dir = join(OUT, 'profile');
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  const proc = spawn('google-chrome', [
    '--headless=new', '--disable-gpu', '--no-sandbox', '--hide-scrollbars', '--no-first-run',
    '--disable-extensions', '--disable-background-networking',
    '--remote-debugging-port=0', '--user-data-dir=' + dir, 'about:blank',
  ], { stdio: 'ignore' });
  const pf = join(dir, 'DevToolsActivePort');
  let port = 0;
  for (let i = 0; i < 150 && !port; i++) {
    await sleep(60);
    if (existsSync(pf)) port = parseInt(readFileSync(pf, 'utf8').trim().split('\n')[0], 10) || 0;
  }
  if (!port) throw new Error('Chrome 没起来');
  let targets = [];
  for (let i = 0; i < 60; i++) {
    try { targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json(); if (targets.length) break; } catch (e) {}
    await sleep(60);
  }
  const ws = new WebSocket(targets.find((t) => t.type === 'page').webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  let id = 0;
  const pending = new Map();
  const errors = [];
  ws.onmessage = (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) {
      const p = pending.get(m.id); pending.delete(m.id);
      m.error ? p.rej(new Error(m.error.message)) : p.res(m.result);
    } else if (m.method === 'Runtime.exceptionThrown') {
      errors.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text);
    }
  };
  const send = (method, params = {}) => new Promise((res, rej) => {
    const n = ++id; pending.set(n, { res, rej }); ws.send(JSON.stringify({ id: n, method, params }));
  });
  const evalx = async (expr) => {
    const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
    return r.result.value;
  };
  const key = async (k, code, vk) => {
    await send('Input.dispatchKeyEvent', { type: 'keyDown', key: k, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk });
    await send('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk });
    await sleep(260);
  };
  const click = async (x, y) => {
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 });
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 });
    await sleep(260);
  };
  const shot = async (p) => {
    const r = await send('Page.captureScreenshot', { format: 'png' });
    writeFileSync(p, Buffer.from(r.data, 'base64'));
    return statSync(p).size;
  };
  return { send, evalx, key, click, shot, errors, kill: () => { try { proc.kill('SIGKILL'); } catch (e) {} } };
}

async function main() {
  mkdirSync(OUT, { recursive: true });
  const stills = join(OUT, 'stills');
  mkdirSync(stills, { recursive: true });

  console.log(C.b('== 构建 =='));
  const b = spawnSync(process.execPath, [join(HERE, 'build.mjs')], { encoding: 'utf8' });
  process.stdout.write(b.stdout || '');
  if (b.status !== 0) { console.error(b.stderr); process.exit(1); }

  const cdp = await launch();
  await cdp.send('Page.enable');
  await cdp.send('Runtime.enable');
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1920, height: 1080, deviceScaleFactor: 1, mobile: false });

  const url = 'file://' + PAGE;
  await cdp.send('Page.navigate', { url });
  await sleep(1200);
  const total = await cdp.evalx('TOTAL');
  console.log(C.b('\n== 规格 ==') + `  ${total} 幕 / 单文件 ${Math.round(statSync(PAGE).size / 1024)}KB`);
  line(total === 11, '幕数 = 11', String(total));

  console.log(C.b('\n== 逐幕渲染 =='));
  const sizes = [];
  for (let s = 0; s < total; s++) {
    await cdp.send('Page.navigate', { url: `${url}?step=${s}&freeze=1` });
    await sleep(2600); /* 等入场动画跑完（最慢的延迟 1.4s + 1.6s 时长） */
    const before = cdp.errors.length;
    const audit = await cdp.evalx(`(()=>{
      const sc=document.querySelector('.scene.active');
      if(!sc) return {ok:false,why:'没有 active 场景'};
      const sr=document.querySelector('#stage-frame').getBoundingClientRect();
      const texts=[],small=[],outside=[];
      sc.querySelectorAll('*').forEach(e=>{
        const txt=(e.textContent||'').trim();
        if(!txt||e.children.length) return;
        const c=getComputedStyle(e);
        if(+c.opacity<=0.05||c.visibility==='hidden'||c.display==='none') return;
        const r=e.getBoundingClientRect();
        if(r.width<=0||r.height<=0) return;
        const fs=Math.round(parseFloat(c.fontSize));
        texts.push(txt.slice(0,16));
        if(fs<18) small.push(fs+'px:'+txt.slice(0,10));
        if(r.left<sr.left-1||r.top<sr.top-1||r.right>sr.right+1||r.bottom>sr.bottom+1)
          outside.push(txt.slice(0,10)+'@'+Math.round(r.left)+','+Math.round(r.top));
      });
      const cv=sc.querySelector('canvas');
      return {ok:true,n:texts.length,small,outside,
        canvas:cv?{w:cv.width,h:cv.height,ow:cv.offsetWidth,oh:cv.offsetHeight}:null};
    })()`);
    const png = join(stills, String(s).padStart(2, '0') + '.png');
    const bytes = await cdp.shot(png);
    sizes.push(bytes);
    const cvBad = audit.canvas && (Math.abs(audit.canvas.w - audit.canvas.ow) > 1 || Math.abs(audit.canvas.h - audit.canvas.oh) > 1);
    const okScene = audit.ok && !cvBad && cdp.errors.length === before && audit.outside.length === 0 && bytes > 60000;
    const bits = [`文本 ${audit.n || 0}`, `截图 ${Math.round(bytes / 1024)}KB`];
    if (audit.small && audit.small.length) bits.push(`<18px ${audit.small.length}`);
    if (audit.canvas) bits.push(`canvas ${audit.canvas.w}×${audit.canvas.h}${cvBad ? ' ≠ 布局 ' + audit.canvas.ow + '×' + audit.canvas.oh : ' = 布局尺寸'}`);
    if (!audit.ok) bits.push(audit.why);
    if (audit.outside && audit.outside.length) bits.push('越界 ' + audit.outside.slice(0, 2).join(' '));
    if (cdp.errors.length > before) bits.push('脚本异常 ' + cdp.errors.slice(before).join(' '));
    line(okScene, `第 ${String(s + 1).padStart(2, '0')} 幕`, bits.join(' · '));
  }

  console.log(C.b('\n== 交互（真实键鼠事件）=='));
  await cdp.send('Page.navigate', { url });
  await sleep(900);
  const steps = [];
  steps.push(['初始', await cdp.evalx('step'), 0]);
  await cdp.click(960, 540);
  steps.push(['点击', await cdp.evalx('step'), 1]);
  await cdp.key(' ', 'Space', 32);
  steps.push(['空格', await cdp.evalx('step'), 2]);
  await cdp.key('ArrowRight', 'ArrowRight', 39);
  steps.push(['→', await cdp.evalx('step'), 3]);
  await cdp.key('ArrowDown', 'ArrowDown', 40);
  steps.push(['↓', await cdp.evalx('step'), 4]);
  await cdp.key('ArrowUp', 'ArrowUp', 38);
  steps.push(['↑', await cdp.evalx('step'), 3]);
  await cdp.key('ArrowLeft', 'ArrowLeft', 37);
  steps.push(['←', await cdp.evalx('step'), 2]);
  await cdp.key('r', 'KeyR', 82);
  steps.push(['R 重播', await cdp.evalx('step'), 0]);
  for (const [name, got, exp] of steps) line(got === exp, name, `第 ${exp} 幕（实际 ${got}）`);

  console.log(C.b('\n== 现场演示 =='));
  await cdp.send('Page.navigate', { url: `${url}?step=7&freeze=1` });
  await sleep(1600);
  const dm = await cdp.evalx(`(()=>{const a=document.querySelector('.scene.active .dm-btn');return a?{href:a.getAttribute('href'),text:a.textContent.trim()}:'没有演示按钮';})()`);
  line(!!dm && dm.href === 'index.html', '第 8 幕有「打开力学快递」按钮', dm ? `${dm.text} → ${dm.href}` : '');

  console.log(C.b('\n== 收尾跳转 =='));
  await cdp.send('Page.navigate', { url: `${url}?step=${total - 1}&freeze=0` });
  await sleep(1500);
  const cta = await cdp.evalx(`(()=>{const a=document.querySelector('.scene.active .cta-btn');return a?{href:a.getAttribute('href'),text:a.textContent.trim()}:'没有入口按钮';})()`);
  line(!!cta && cta.href === 'index.html', '收尾幕有「进入力学快递」按钮', cta ? `${cta.text} → ${cta.href}` : '');
  await cdp.key('Enter', 'Enter', 13);
  await sleep(900);
  const loc = await cdp.evalx('location.href');
  line(/index\.html$/.test(loc), '最后一幕按 Enter 会跳回 index.html', decodeURIComponent(loc.split('/').pop()));

  console.log(C.b('\n== 自包含 =='));
  const html = readFileSync(PAGE, 'utf8');
  const body = html.replace(/<!--[\s\S]*?-->/g, '');
  const urls = [...body.matchAll(/https?:\/\/[^\s"'<>)]+/g)].map((m) => m[0]).filter((u) => !u.startsWith('http://www.w3.org/'));
  line(urls.length === 0, '无外部链接', urls.length + ' 处');
  line(!/<iframe/i.test(body), '无 iframe', '');
  line(!/\bapp\.js\b|stepSimulation|physicsStep/.test(body), '无引擎代码', '');
  line(statSync(PAGE).size < 200 * 1024, '单文件 < 200KB', Math.round(statSync(PAGE).size / 1024) + 'KB');
  line(cdp.errors.length === 0, '全流程无脚本异常', String(cdp.errors.length));

  cdp.kill();
  console.log(failures ? C.bad(`\n结果：${failures} 项失败`) : C.ok('\n结果：全部通过'));
  console.log(C.dim('截图：' + stills));
  process.exit(failures ? 1 : 0);
}

main().catch((e) => { console.error(C.bad('\n校验器异常：' + e.message)); process.exit(1); });
