#!/usr/bin/env node
/*
 * 把 promo/deck.html（单文件演示层）校验后放到 publish/。
 *
 *   node promo/build.mjs
 *   → promo.html（项目根目录，和 index.html 并排）
 *
 * 这一版交付物里只有：文字、Canvas/SVG 图形、CSS 动画。
 * 没有物理引擎、没有 iframe、没有 app.js、没有任何外链。
 * 构建是确定性的：同样的输入 → 逐字节相同的输出。
 */
import { readFileSync, writeFileSync, mkdirSync, statSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..');
const SRC = join(HERE, 'deck.html');
const OUT = join(ROOT, 'promo.html');

const fail = (m) => { console.error('\x1b[31m[build] ' + m + '\x1b[0m'); process.exit(1); };
const kb = (n) => (n / 1024).toFixed(1) + 'KB';

let html = readFileSync(SRC, 'utf8');
if (!html.trimStart().startsWith('<!DOCTYPE html>')) fail('deck.html 不是完整 HTML');

/* ---- 1. 必须无外链（SVG 命名空间除外） ---- */
const body = html.replace(/<!--[\s\S]*?-->/g, '');
const urls = [...body.matchAll(/https?:\/\/[^\s"'<>)]+/g)].map((m) => m[0]);
const external = urls.filter((u) => !u.startsWith('http://www.w3.org/'));
if (external.length) fail('产物有外链：' + external.slice(0, 3).join(', '));
if (/<(script|link|img)[^>]+(src|href)=["']/i.test(body)) fail('产物引用了外部资源');

/* ---- 2. 必须没有引擎痕迹 ---- */
for (const [re, label] of [
  [/<iframe/i, 'iframe'],
  [/\bapp\.js\b/, 'app.js'],
  [/physicsStep|stepSimulation/, '物理引擎代码'],
]) {
  if (re.test(body)) fail('产物里出现了不该有的东西：' + label);
}

/* ---- 3. 结构自检 ---- */
const scenes = [...body.matchAll(/data-step="(\d+)"/g)].map((m) => Number(m[1]));
if (scenes.length < 8) fail('场景太少：' + scenes.length);
if (!/addEventListener\('keydown'/.test(body)) fail('缺少键盘推进');
if (!/addEventListener\('click'/.test(body)) fail('缺少点击推进');
const total = Number((body.match(/var TOTAL=(\d+)/) || [])[1]);
if (total !== scenes.length) fail('TOTAL 与场景数不一致：' + total + ' vs ' + scenes.length);

/* ---- 4. 写盘 ---- */
mkdirSync(dirname(OUT), { recursive: true });
writeFileSync(OUT, html, 'utf8');
const size = statSync(OUT).size;
console.log([
  '\x1b[32m[build] ok\x1b[0m ' + relative(ROOT, OUT),
  '  体积 ' + kb(size),
  '  ' + scenes.length + ' 幕：' + scenes.join(', '),
  '  内容：文字 + Canvas/SVG 图形 + CSS 动画（无引擎 / 无 iframe / 无外链）',
  '  入口：双击 promo.html；最后一幕可直接跳回 index.html',
  '  产物 sha256 ' + createHash('sha256').update(html).digest('hex').slice(0, 16),
].join('\n'));
