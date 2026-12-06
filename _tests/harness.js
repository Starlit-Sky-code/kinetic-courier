'use strict';
/* 无头物理测试床：用 vm + 假 DOM 加载 app.js，只跑物理，不跑渲染。
   用法：
     const {app} = require('./harness');
     app.loadLevel(0); app.state.parts.push(...); app.state.parts[...].cost=10;
     for (let i=0;i<240;i++) app.physicsStep(app.DT);
*/
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const APP_PATH = path.join(__dirname, '..', 'app.js');

function makeCtxStub() {
  const target = { __texts: [] };
  const dummy = () => undefined;
  return new Proxy(target, {
    get(t, p) {
      if (p in t) return t[p];
      if (p === 'fillText') return (txt, x, y) => { t.__texts.push({ txt, x, y }); };
      if (p === 'measureText') return () => ({ width: 10 });
      if (p === 'createRadialGradient' || p === 'createLinearGradient') {
        return () => ({ addColorStop() {} });
      }
      if (p === 'canvas') return { width: 960, height: 600 };
      return dummy;
    },
    set(t, p, v) { t[p] = v; return true; },
    has() { return true; },
  });
}

function makeClassList() {
  const set = new Set();
  return {
    add: (...c) => c.forEach((x) => set.add(x)),
    remove: (...c) => c.forEach((x) => set.delete(x)),
    toggle: (c, force) => {
      const on = force === undefined ? !set.has(c) : !!force;
      on ? set.add(c) : set.delete(c);
      return on;
    },
    contains: (c) => set.has(c),
    get length() { return set.size; },
    _set: set,
  };
}

class El {
  constructor(tag = 'div', id = '') {
    this.tagName = (tag || 'div').toUpperCase();
    this.id = id;
    this.className = '';
    this.dataset = {};
    this.style = {};
    this.children = [];
    this.classList = makeClassList();
    this.innerHTML = '';
    this.textContent = '';
    this.value = '';
    this.disabled = false;
    this.checked = false;
    this.offsetWidth = 100;
    this.offsetHeight = 40;
    this.width = 960;
    this.height = 600;
  }
  addEventListener() {}
  removeEventListener() {}
  appendChild(c) { this.children.push(c); return c; }
  insertBefore(c) { this.children.push(c); return c; }
  removeChild(c) { this.children = this.children.filter((x) => x !== c); return c; }
  remove() {}
  querySelector(sel) {
    this._q = this._q || new Map();
    if (!this._q.has(sel)) this._q.set(sel, new El('div', sel));
    return this._q.get(sel);
  }
  querySelectorAll() { return []; }
  getBoundingClientRect() { return { left: 0, top: 0, right: 960, bottom: 600, width: 960, height: 600, x: 0, y: 0 }; }
  getContext() { if (!this._ctx) this._ctx = makeCtxStub(); return this._ctx; }
  setPointerCapture() {}
  releasePointerCapture() {}
  focus() {}
  blur() {}
  click() {}
  scrollIntoView() {}
  setAttribute() {}
  getAttribute() { return null; }
  get firstChild() { return this.children[0] || null; }
  get parentNode() { return null; }
}

function loadApp(appPath) {
  const src = fs.readFileSync(appPath || APP_PATH, 'utf8');
  const els = new Map();
  const el = (id) => {
    if (!els.has(id)) els.set(id, new El('div', id));
    return els.get(id);
  };
  const store = Object.create(null);
  const sandbox = {
    console,
    setTimeout: (fn) => { if (typeof fn === 'function') fn(); return 0; },
    clearTimeout: () => {},
    setInterval: () => 0,
    clearInterval: () => {},
    requestAnimationFrame: () => 0,
    cancelAnimationFrame: () => {},
    confirm: () => false,
    alert: () => {},
    performance: { now: () => Number(process.hrtime.bigint() / 1000n) / 1000 },
    localStorage: {
      getItem: (k) => (k in store ? store[k] : null),
      setItem: (k, v) => { store[k] = String(v); },
      removeItem: (k) => { delete store[k]; },
      clear: () => { for (const k in store) delete store[k]; },
    },
    document: {
      getElementById: el,
      createElement: (t) => new El(t),
      querySelector: () => new El('div'),
      querySelectorAll: () => [],
      addEventListener() {},
      body: new El('body'),
      documentElement: new El('html'),
    },
    getComputedStyle: () => {
      sandbox.__gcs = (sandbox.__gcs || 0) + 1;
      return { fontFamily: 'sans-serif', getPropertyValue: () => '' };
    },
    innerWidth: 1280,
    innerHeight: 800,
    devicePixelRatio: 1,
    Image: class {},
    URL: { createObjectURL: () => '', revokeObjectURL: () => {} },
    Blob: class {},
    navigator: { userAgent: 'node' },
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  sandbox.window.addEventListener = () => {};
  sandbox.window.removeEventListener = () => {};

  const context = vm.createContext(sandbox);
  vm.runInContext(src, context, { filename: 'app.js' });

  const names = [
    'state', 'physicsStep', 'collide', 'getSegments', 'resetBall', 'loadLevel',
    'currentLevel', 'updateBallPhysics', 'startRun', 'stopRun', 'finish',
    'totalCost', 'partCost', 'refreshLevels', 'clamp', 'dist', 'closestOnSeg',
    'applyMagnetForces', 'applyEFieldForces', 'applyGravityForces',
    'applyBoosterForces', 'applyFanForces', 'checkPortals', 'applyPoleForce',
    'loop', 'render', 'stepOnce', 'updateDetailPanel', 'syncUI', 'refreshProps',
    'stepSimulation', 'bodyStatics', 'bodyAdvice', 'bodyName', 'bodyNorm', 'bodyMass',
    'syncBodiesFromLevel', 'resetBodies', 'addBodyAt', 'deleteBody',
    'pushUndo', 'undo', 'redo', 'refreshBodyList', 'hitBody', 'worldSnapshot',
    'deletePart', 'clearSandbox', 'hitPart', 'makePlayer', 'bodyShape',
  ];
  const expr = '({' + names.map((n) => `${n}: typeof ${n} === 'undefined' ? undefined : ${n}`).join(',') +
    ',G,DT,W,H,MAX_SUBSTEP,COMPONENTS,BUILTIN_LEVELS,MAG_RANGE,MAG_C,MAG_K_BASE,EFIELD_HALF,EFIELD_BUFFER,EFIELD_MIN_LEN,GRAV_C,BOOSTER_RANGE,PORTAL_RADIUS,PORTAL_CD,FAN_RANGE,MAX_LEN,MIN_LEN,BALL_MATERIALS,BALL_SIZES,ARROW_MAX_LEN})';
  const api = vm.runInContext(expr, context);
  api.ctx = context;
  api.el = el;
  api.store = store;
  api.eval = (code) => vm.runInContext(code, context);
  api.gcsCalls = () => sandbox.__gcs || 0;
  api.resetGcs = () => { sandbox.__gcs = 0; };
  api.texts = () => vm.runInContext('ctx.__texts', context);
  api.clearTexts = () => vm.runInContext('ctx.__texts.length=0', context);
  api.textsFor = (id) => { const e = els.get(id); return e && e._ctx ? e._ctx.__texts : []; };
  api.clearTextsFor = (id) => { const e = els.get(id); if (e && e._ctx) e._ctx.__texts.length = 0; };
  return api;
}

module.exports = { loadApp, APP_PATH, El };
