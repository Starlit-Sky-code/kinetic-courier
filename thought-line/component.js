(function (global) {
'use strict';
const STYLE = `.tl-wrap{margin:6px 0 20px}
.tl-live{display:flex;align-items:center;gap:8px;margin-bottom:8px}
.tl-live .dot{width:7px;height:7px;border-radius:50%;background:var(--tl-accent,#6c8cff);box-shadow:0 0 0 3px rgba(108,140,255,.16);animation:tlPulse 1.8s ease-in-out infinite}
@keyframes tlPulse{0%,100%{box-shadow:0 0 0 3px rgba(108,140,255,.16)}50%{box-shadow:0 0 0 6px rgba(108,140,255,.05)}}
.tl-live b{font-weight:600;font-size:13.5px;color:var(--tl-tx,#e8e8ea)}
.tl-clock{font-variant-numeric:tabular-nums;font-size:12.5px;color:var(--tl-accent,#6c8cff)}
.tl-rail{position:relative;padding-left:22px}
.tl-rail::before{content:'';position:absolute;left:7px;top:9px;bottom:12px;width:1.5px;
  background:linear-gradient(180deg,rgba(108,140,255,.9),rgba(108,140,255,.1))}
.tl-step{position:relative;padding:4px 0;font-size:13px;color:var(--tl-dim,#8b8d93);display:flex;gap:7px;animation:tlIn .22s ease-out}
@keyframes tlIn{from{opacity:0;transform:translateY(-2px)}to{opacity:1;transform:none}}
.tl-step::before{content:'';position:absolute;left:-19px;top:12px;width:7px;height:7px;border-radius:50%;
  background:var(--tl-bg,#1b1c1f);border:1.5px solid var(--tl-accent,#6c8cff);z-index:1}
.tl-step.done::before{background:var(--accent)}
.tl-step .k{color:var(--tl-tx,#e8e8ea);opacity:.86;white-space:nowrap}
.tl-step .v{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.tl-step .v.typing{white-space:normal}
.tl-fold[hidden]{display:none}
.tl-live[hidden]{display:none}
.tl-fold{display:flex;align-items:center;gap:6px;font-size:13px;color:var(--tl-dim,#8b8d93);margin-top:12px;
  background:none;border:0;font-family:inherit;cursor:pointer;padding:4px 0}
.tl-fold .tick{color:var(--tl-ok,#3fbf7f);font-weight:700}
.tl-fold b{color:var(--tl-tx,#e8e8ea);font-weight:600}
.tl-fold .chev{color:var(--tl-faint,#6b6d73);font-size:11px;transition:transform .18s ease}
.tl-wrap[data-open="false"] .tl-rail{display:none}
.tl-wrap[data-open="true"] .tl-fold .chev{transform:rotate(180deg)}`;
function ensureStyle() {
  if (document.getElementById('tl-style')) return;
  const el = document.createElement('style');
  el.id = 'tl-style';
  el.textContent = STYLE;
  document.head.appendChild(el);
}
/* ThoughtLine · 独立组件
   用法：const tl = createThoughtLine(host); tl.start() → tl.reasoning(d) → tl.finish()
   样式随组件一起注入，不需要外部 CSS。 */
function createThoughtLine(host) {
  const wrap = document.createElement('div');
  wrap.className = 'tl-wrap';
  wrap.dataset.open = 'true';
  wrap.innerHTML = `
    <div class="tl-live"><span class="dot"></span><b class="live-label">思考中</b><span class="tl-clock">0:00</span></div>
    <div class="tl-rail"></div>
    <button class="tl-fold" hidden><span class="tick">✓</span> 已完成 <b>·</b> 用时 <span class="tl-dur"></span> <span class="chev">⌄</span></button>`;
  host.appendChild(wrap);

  const rail = wrap.querySelector('.tl-rail');
  const live = wrap.querySelector('.tl-live');
  const clock = wrap.querySelector('.tl-clock');
  const fold = wrap.querySelector('.tl-fold');
  const dur = wrap.querySelector('.tl-dur');
  const label = wrap.querySelector('.live-label');

  let t0 = 0, timer = 0, step = null, steps = [];

  const mmss = (ms) => {
    const s = Math.floor(ms / 1000);
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  };
  const tick = () => { clock.textContent = mmss(Date.now() - t0); };
  const newStep = (kind, text) => {
    if (step) step.el.classList.add('done');
    const el = document.createElement('div');
    el.className = 'tl-step';
    el.innerHTML = `<span class="k">${kind}</span><span class="v typing"></span>`;
    el.querySelector('.v').textContent = text || '';
    rail.appendChild(el);
    step = { el, v: el.querySelector('.v'), buf: text || '', kind };
    steps.push(step);
    return step;
  };

  fold.addEventListener('click', () => {
    wrap.dataset.open = wrap.dataset.open === 'true' ? 'false' : 'true';
  });

  return {
    start() {
      t0 = Date.now(); tick();
      clearInterval(timer); timer = setInterval(tick, 250);
      rail.innerHTML = ''; steps = []; step = null;
      wrap.dataset.open = 'true'; fold.hidden = true;
      live.hidden = false; label.textContent = '思考中';
      newStep('读题', '解析问题…');
    },
    reasoning(text) {
      /* 跨进新的思考段：上一段是"读题"或已经太长，就另起一步 */
      if (!step || step.kind !== '思考' || step.buf.length > 90) newStep('思考', '');
      step.buf += text;
      step.v.textContent = step.buf;
    },
    tool(name, detail) {
      newStep('调用工具', `${name} ${detail || ''}`.trim());
      step.el.classList.add('done');
      step = null;
    },
    finish() {
      clearInterval(timer);
      const ms = Math.max(1000, Date.now() - t0);
      if (step) { step.el.classList.add('done'); step = null; }
      live.hidden = true;
      fold.hidden = false;
      dur.textContent = ms >= 60000 ? `${Math.floor(ms / 60000)} 分 ${Math.round(ms % 60000 / 1000)} 秒` : `${Math.round(ms / 1000)} 秒`;
      wrap.dataset.open = 'false';
    },
    stop() { clearInterval(timer); live.hidden = true; },
  };
}
ensureStyle();
global.createThoughtLine = createThoughtLine;
})(typeof window !== 'undefined' ? window : globalThis);
