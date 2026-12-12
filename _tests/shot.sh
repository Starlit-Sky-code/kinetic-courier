#!/usr/bin/env bash
# 用法: _tests/shot.sh <输出名> [查询串] [宽x高]
# 例:   _tests/shot.sh ui1 "?scene=idle" 1920x1080
set -euo pipefail
cd "$(dirname "$0")/.."
NAME="${1:-shot}"; QS="${2:-}"; SIZE="${3:-1920x1080}"
OUT="_tests/shots/${NAME}.png"
DIR="/tmp/kc-shots"
rm -rf "$DIR"; mkdir -p "$DIR"
cp style.css app.js "$DIR"/
cp -r thought-line "$DIR"/ 2>/dev/null || true
# 注入：立刻关掉开始菜单、禁用动画，并按查询串摆场景，保证截图可复现
python3 - "$DIR" <<'PY'
import sys, io, os
d = sys.argv[1]
html = open('index.html', encoding='utf-8').read()
inject = """
<script>
(function(){
  const q=new URLSearchParams(location.search);
  const st=document.createElement('style');
  st.textContent='*{animation:none!important;transition:none!important}'+(q.get('menu')?'':'#startMenu{display:none!important}')+(q.get('modal')?'':'#modal{display:none!important}')+'.tut-layer{display:none!important}';
  document.head.appendChild(st);
  function showErr(msg){
    let d=document.getElementById('__err');
    if(!d){d=document.createElement('div');d.id='__err';
      d.style.cssText='position:fixed;left:0;bottom:0;z-index:9999;background:#c0392b;color:#fff;font:12px/1.4 monospace;padding:6px 10px;max-width:100%;white-space:pre-wrap';
      document.body.appendChild(d);}
    d.textContent=(d.textContent?d.textContent+String.fromCharCode(10):'')+msg;
  }
  window.addEventListener('error',function(e){ showErr('JS ERROR: '+(e.message||e.error)); });
  window.addEventListener('unhandledrejection',function(e){ showErr('REJECT: '+e.reason); });
  window.addEventListener('load',function(){
    if(!q.get('menu')){try{ closeStartMenu(); }catch(e){}}
    try{ localStorage.clear(); }catch(e){}
    const scene=q.get('scene')||'idle';
    function runFrames(sec){
      state.mode='run';state.running=true;state.elapsed=0;state.acc=0;state.lastT=0;
      let t=1;const n=Math.round(60*sec);
      for(let i=0;i<n;i++){t+=1000/60;loop(t);}
      state.running=false;syncUI();
    }
    if(scene==='rest'||scene==='chart'||scene==='forces'){
      const lv=currentLevel();
      lv.terrain=[{a:{x:0,y:520},b:{x:960,y:520}}];
      lv.start={x:560,y:300};lv.goal={x:900,y:120,r:28};
      state.parts=[];resetBall();state.bodies[0].material='plastic';updateBallPhysics();resetBall();
      if(scene==='forces'){
        state.bodies[0].material='ferro';updateBallPhysics();
        state.parts.push({type:'magnet',a:{x:300,y:360},b:{x:380,y:360},cost:60,cd:0,magK:2e7});
        state.parts.push({type:'gravity',a:{x:700,y:300},b:{x:720,y:300},cost:40,cd:0,gravK:20000});
        state.parts.push({type:'fan',a:{x:360,y:500},b:{x:520,y:500},cost:40,cd:0,fanPower:2600});
        state.settings.autoPause=false;
      }
      runFrames(1.8);
      lv.goal={x:600,y:480,r:28};   // 跑完再挪到小球旁边，复现"终点圈压小球"
      state.mode='run';state.running=false;syncUI();render();
    }
    if(scene==='trail'){
      const lv=currentLevel();
      lv.terrain=[{a:{x:0,y:520},b:{x:960,y:520}}];
      lv.start={x:150,y:150};lv.goal={x:900,y:120,r:28};
      state.parts=[];resetBall();state.bodies[0].material='plastic';updateBallPhysics();resetBall();
      state.bodies[0].vx=430;state.bodies[0].vy=-200;
      runFrames(0.55);
      render();
    }
    if(scene==='efield'){
      state.parts=[];
      state.parts.push({type:'efield',a:{x:420,y:300},b:{x:620,y:300},cost:40,cd:0,efield:4000,efieldDir:'attract'});
      state.parts.push({type:'efield',a:{x:300,y:470},b:{x:420,y:470},cost:40,cd:0,efield:4000,efieldDir:'push'});
      state.selected=state.parts[0];refreshProps();syncUI();render();
    }
    if(scene==='looks2'){
      state.parts=[];
      state.parts.push({type:'ramp',a:{x:300,y:180},b:{x:120,y:400},cost:60,cd:0});
      state.parts.push({type:'ramp',a:{x:520,y:180},b:{x:800,y:400},cost:60,cd:0});
      state.selected=state.parts[0];refreshProps();syncUI();render();
    }
    if(scene==='looks'){
      state.parts=[];
      state.parts.push({type:'spring',a:{x:120,y:250},b:{x:360,y:250},cost:50,cd:0,k:1300});
      state.parts.push({type:'fan',a:{x:120,y:430},b:{x:360,y:430},cost:50,cd:0,fanPower:2500});
      state.parts.push({type:'ramp',a:{x:520,y:200},b:{x:820,y:420},cost:60,cd:0});
      state.selected=state.parts[2];refreshProps();syncUI();render();
    }
    if(scene==='magnet'){
      state.parts=[];
      const a={x:180,y:320},b={x:520,y:320};
      state.parts.push({type:'magnet',a,b,cost:60,cd:0,magK:2e7});
      state.parts.push({type:'coil',a:{x:700,y:300},b:{x:880,y:300},cost:60,cd:0,active:true,magK:2e7});
      state.selected=state.parts[0];refreshProps();syncUI();render();
    }
    if(scene==='select'){
      state.parts=[];
      const a={x:320,y:300},b={x:420,y:360};
      state.parts.push({type:'magnet',a,b,cost:60,cd:0,magK:2e7});
      state.selected=state.parts[0];refreshProps();syncUI();render();
    }
    if(scene==='still'){
      const lv=currentLevel();
      lv.terrain=[{a:{x:0,y:520},b:{x:960,y:520}}];
      lv.start={x:420,y:260};lv.goal={x:900,y:120,r:28};
      state.parts=[];resetBall();state.bodies[0].material='plastic';updateBallPhysics();resetBall();
      state.settings.autoPause=true;
      state.mode='run';state.running=true;state.elapsed=0;state.acc=0;state.lastT=0;
      let t=1;for(let i=0;i<60*5;i++){t+=1000/60;loop(t);}
      render();
    }
    if(scene==='flow'){
      state.devMode=true;loadLevel(0);state.parts=[];
      const P=(t,a,b)=>{const d=COMPONENTS[t];const len=Math.hypot(b.x-a.x,b.y-a.y);
        state.parts.push({type:t,a,b,cost:Math.max(6,Math.round(len/d.costDiv)+d.baseCost),cd:0});};
      P('ramp',{x:55,y:252},{x:250,y:299});
      P('ramp',{x:250,y:299},{x:620,y:520});
      runFrames(1.35);
      render();
    }
    if(scene==='boxes'||scene==='bodyprop'){
      const lv=currentLevel();
      lv.terrain=[{a:{x:0,y:520},b:{x:960,y:520}}];
      lv.start={x:80,y:120};lv.goal={x:900,y:120,r:28};
      lv.bodies=[
        {x:260,y:330,w:44,h:44,mu:0.6},
        {x:470,y:300,w:60,h:60,mu:0.2},
        {x:690,y:340,w:44,h:44,mu:0.9}
      ];
      state.parts=[];resetBall();state.bodies[0].material='plastic';updateBallPhysics();resetBall();
      state.settings.autoPause=false;
      runFrames(1.0);
      state.selBody=state.bodies[1];
      refreshBodyList();refreshProps();
      state.mode='run';state.running=false;syncUI();render();
    }
    if(scene==='charts'){
      /* 多张曲线：跑一段 → 点三张卡片 → 其中一张换成 N-v 相图 */
      state.settings.autoPause=false;
      runFrames(1.6);
      state.mode='run';state.running=false;
      toggleChart('n');toggleChart('gf');toggleChart('em');
      state.charts[1].x='v';
      renderCharts();syncUI();render();
    }
    if(scene==='belt'){
      /* 传送带和地面同一条线：拖动摩擦不同，被带走的速度也不同 */
      const lv=currentLevel();
      lv.terrain=[{a:{x:0,y:520},b:{x:960,y:520}}];
      lv.start={x:60,y:120};lv.goal={x:930,y:120,r:28};
      lv.bodies=[
        {shape:'box',x:180,y:498,w:44,h:44,mu:0.9},
        {shape:'box',x:400,y:498,w:44,h:44,mu:0.1},
        {shape:'circle',x:640,y:506,size:'medium',material:'metal'}
      ];
      state.parts=[{type:'belt',a:{x:120,y:520},b:{x:880,y:520},speed:400,cost:30,cd:0}];
      resetBall();
      state.settings.autoPause=false;
      state.mode='run';state.running=true;state.elapsed=0;state.acc=0;state.lastT=0;
      let tb=1;for(let i=0;i<80;i++){tb+=1000/60;loop(tb);}
      state.running=false;refreshBodyList();
      state.selBody=state.bodies[0];refreshProps();syncUI();render();
    }
    if(scene==='charged'){
      /* 同一套机制：方形和圆形都吃电场，材质决定谁动谁不动 */
      const lv=currentLevel();
      lv.terrain=[{a:{x:0,y:520},b:{x:960,y:520}}];
      lv.start={x:880,y:120};lv.goal={x:930,y:120,r:28};
      lv.bodies=[
        {shape:'box',x:300,y:490,w:44,h:44,mu:0.4,material:'positive'},
        {shape:'box',x:700,y:490,w:44,h:44,mu:0.4,material:'plastic'},
        {shape:'circle',x:500,y:300,size:'medium',material:'negative'}
      ];
      state.parts=[];
      state.parts.push({type:'efield',a:{x:460,y:400},b:{x:560,y:400},efield:5000,efieldDir:'attract',cost:30,cd:0});
      resetBall();
      state.settings.autoPause=false;
      state.mode='run';state.running=true;state.elapsed=0;state.acc=0;state.lastT=0;
      let tc=1;for(let i=0;i<60;i++){tc+=1000/60;loop(tc);}
      state.running=false;refreshBodyList();
      state.selBody=state.bodies[0];refreshProps();syncUI();render();
    }
    if(scene==='swap'){
      /* 主角换成方形，原本的球变成普通圆形物体：两者可以直接互换 */
      const lv=currentLevel();
      lv.terrain=[{a:{x:0,y:520},b:{x:960,y:520}}];
      lv.start={x:120,y:300};lv.goal={x:860,y:480,r:28};
      lv.bodies=[
        {shape:'box',player:true,x:120,y:300,w:52,h:52,mu:0.2,material:'plastic'},
        {shape:'circle',x:420,y:470,size:'medium',material:'metal'},
        {shape:'circle',x:620,y:470,size:'small',material:'negative'}
      ];
      state.parts=[];
      resetBall();
      state.settings.autoPause=false;
      state.mode='run';state.running=true;state.elapsed=0;state.acc=0;state.lastT=0;
      let ts2=1;for(let i=0;i<45;i++){ts2+=1000/60;loop(ts2);}
      state.running=false;refreshBodyList();state.selBody=state.bodies[1];refreshProps();syncUI();render();
    }
    if(scene==='push'){
      const lv=currentLevel();
      lv.terrain=[{a:{x:0,y:520},b:{x:960,y:520}}];
      lv.start={x:80,y:450};lv.goal={x:920,y:120,r:28};
      lv.bodies=[
        {x:320,y:490,w:44,h:44,mu:0.35},
        {x:470,y:490,w:44,h:44,mu:0.35},
        {x:620,y:470,w:60,h:60,mu:0.5}
      ];
      state.parts=[];resetBall();state.bodies[0].material='metal';updateBallPhysics();resetBall();
      state.bodies[0].vx=560;
      state.settings.autoPause=false;
      state.mode='run';state.running=true;state.elapsed=0;state.acc=0;state.lastT=0;
      let tp=1;for(let i=0;i<78;i++){tp+=1000/60;loop(tp);}
      state.running=false;refreshBodyList();
      state.selBody=state.bodies[1];refreshProps();syncUI();render();
    }
    if(scene==='boxeslope'){
      const lv=currentLevel();
      const th=Math.atan2(300,800);
      lv.terrain=[{a:{x:0,y:220},b:{x:800,y:520}},{a:{x:800,y:520},b:{x:960,y:520}}];
      lv.start={x:60,y:120};lv.goal={x:920,y:470,r:28};
      const put=(x,mu)=>{const sy=220+x*300/800;return {x:x+20*Math.sin(th),y:sy-20*Math.cos(th),w:40,h:40,angle:th,mu};};
      lv.bodies=[put(220,0.9),put(420,0.45),put(620,0.05)];
      state.parts=[];resetBall();state.bodies[0].material='plastic';updateBallPhysics();resetBall();
      state.settings.autoPause=false;
      state.mode='run';state.running=true;state.elapsed=0;state.acc=0;state.lastT=0;
      let tt2=1;for(let i=0;i<26;i++){tt2+=1000/60;loop(tt2);}
      state.running=false;state.selBody=state.bodies[2];
      refreshBodyList();refreshProps();syncUI();render();
    }
    if(scene==='place'){
      /* 真点一遍：选「放置方块」→ 在画布上点三下 → 跑一会儿 */
      const cvEl=document.getElementById('cv');
      const rr=cvEl.getBoundingClientRect();
      const pe=(type,x,y)=>{const e=new PointerEvent(type,{clientX:rr.left+x*rr.width/960,clientY:rr.top+y*rr.height/600,bubbles:true,pointerId:1});cvEl.dispatchEvent(e);};
      const card=document.querySelector('#partsBody .card');
      if(card)card.click();
      [[200,430],[380,420],[560,440]].forEach(function(p){pe('pointerdown',p[0],p[1]);pe('pointerup',p[0],p[1]);});
      state.settings.autoPause=false;
      state.mode='run';state.running=true;state.elapsed=0;state.acc=0;state.lastT=0;
      let tt=1;for(let i=0;i<90;i++){tt+=1000/60;loop(tt);}
      state.running=false;state.mode='edit';refreshBodyList();refreshProps();syncUI();render();
    }
    if(scene==='sandbox'){
      state.devMode=true;
      const lv=currentLevel();
      lv.terrain=[{a:{x:0,y:540},b:{x:960,y:540}}];
      lv.bodies=[{x:300,y:480,w:44,h:44,mu:0.35},{x:520,y:460,w:60,h:60,mu:0.5}];
      state.parts=[];
      state.parts.push({type:'ramp',a:{x:120,y:300},b:{x:280,y:470},cost:40,cd:0});
      state.parts.push({type:'rope',a:{x:400,y:200},b:{x:520,y:440},cost:20,cd:0});
      state.settings.autoPause=false;
      resetBall();state.selected=null;state.selBody=null;
      refreshBodyList();refreshDevUI();syncEditorUI();syncUI();render();
    }
    if(q.get('perf')){
      /* 帧耗时探针：?perf=edit|menu|run  结果写进 #perfOut，用 --dump-dom 读 */
      const mode=q.get('perf');
      if(mode==='menu'){ openStartMenu(); }
      else if(mode==='run'){ loadLevel(0); startRun(); }
      else { state.mode='edit'; }
      /* getImageData 强制把 2D 命令真正光栅化，否则只测到命令记录、测不到绘制开销 */
      const flush=()=>{try{
        const c2=(mode==='menu')?document.getElementById('smCv'):document.getElementById('cv');
        if(c2)c2.getContext('2d').getImageData(0,0,1,1);
      }catch(e){}};
      const N=240, t0=performance.now();
      if(mode==='menu'){
        let td=0,tf=0;
        for(let i=0;i<N;i++){
          const a0=performance.now(); drawMenuHero(i*16.7); const a1=performance.now();
          flush(); const a2=performance.now();
          td+=a1-a0;tf+=a2-a1;
        }
        const d3=document.createElement('div');d3.id='perfParts';
        d3.textContent=(td/N).toFixed(2)+' / '+(tf/N).toFixed(2);
        document.body.appendChild(d3);
      }
      if(mode==='run'){
        /* 拆分：物理 / 绘制 / 读回，看看时间花在哪 */
        let ts=0,tr=0,tf=0;
        for(let i=0;i<N;i++){
          const a0=performance.now(); stepSimulation(1/60); const a1=performance.now();
          render(); const a2=performance.now();
          flush(); const a3=performance.now();
          ts+=a1-a0;tr+=a2-a1;tf+=a3-a2;
        }
        const d2=document.createElement('div');d2.id='perfParts';
        d2.textContent=(ts/N).toFixed(2)+' / '+(tr/N).toFixed(2)+' / '+(tf/N).toFixed(2);
        document.body.appendChild(d2);
      }
      for(let i=0;i<N;i++){ loop(1000+i*16.7); flush(); }
      const ms=(performance.now()-t0)/N;
      const d=document.createElement('div');d.id='perfOut';d.textContent=ms.toFixed(2);
      document.body.appendChild(d);
      document.title='perf '+ms.toFixed(2);
    }
    if(q.get('tab')){ try{ switchTab(q.get('tab')); tabRailSync(true); }catch(e){} }
    if(q.get('settings')){ try{ openSettings(q.get('settings')); }catch(e){} }
    if(q.get('level')){
      try{ state.devMode=true; loadLevel(+q.get('level')-1); state.selected=null; refreshProps(); syncUI(); render(); }catch(e){}
    }
    if(q.get('answer')){
      try{
        loadSolution();
        for(let i=0;i<72;i++) stepSimulation(1/60);
        state.running=false; syncUI(); render();
      }catch(e){}
    }
    const ck=q.get('chart');
    if(ck){ try{ openChart(ck); }catch(e){ console.error(e); } }
    try{ fitCanvas(); }catch(e){}
    render();
    if(q.get('menu')){
      /* 画一帧后停掉菜单动画，截图才可复现（否则会被页面的 rAF 覆盖） */
      try{ state.menuOpen=false; drawMenuHero(+(q.get('hmenusec')||2400)); }catch(e){}
    }
    if(q.get('about')){ try{ $('smAbout').classList.add('show'); }catch(e){} }
    if(q.get('learn')){
      try{
        learnEnter();
        if(q.get('lprob'))learnSelect(+q.get('lprob'));
        if(q.get('lstep'))learnStepTo(+q.get('lstep'));
        render();
      }catch(e){ console.error('learn',e); }
    }
    if(q.get('chatdemo')){
      try{
        learnEnter();
        const m=aiBubble('me');aiText(m,'这道斜面弹簧题怎么做？');
        const b2=aiBubble('bot');
        const ans=document.createElement('div');ans.className='ai-text';b2.appendChild(ans);
        ans.textContent='1. **受力分解**：重力 \\(G=mg=20\\,\\text{N}\\)，沿斜面分量 \\(G_x=12\\text{N}\\)。\\n\\n2. **弹簧性质**：只能是压力，沿斜面向上 \\(N=16+F\\)。\\n\\n3. **选项判断**：\\n- **A** 物块受 4 个力，错误\\n- **B** \\(F\\ge 8\\text{N}\\)，不一定等于 8N，错误';
        ans.innerHTML=aiFormat(ans.textContent);
        const tag=document.createElement('div');tag.className='ai-build';tag.textContent='已在左侧建模：斜面弹簧平衡';
        b2.appendChild(tag);
        aiBuildLevel({name:'斜面弹簧平衡',terrain:[{a:{x:60,y:560},b:{x:960,y:560}},{a:{x:180,y:200},b:{x:820,y:520}}],
          props:[{type:'spring',a:{x:150,y:150},b:{x:420,y:420}}],defaultBall:{material:'plastic',size:'medium'}});
        render();
      }catch(e){console.error('chatdemo',e);}
    }
    if(q.get('pv')){ try{ openPreview(q.get('pv'), document.querySelector('.dashboard')); }catch(e){ console.error('pv',e); } }
    if(q.get('modal')){ try{ showModal(2,120,4.5,{cost:110,time:4.2}); }catch(e){} }
  });
})();
</script>
"""
html = html.replace('</body>', inject + '</body>')
open(os.path.join(d, 'index.html'), 'w', encoding='utf-8').write(html)
PY
W="${SIZE%x*}"; HG="${SIZE#*x}"
CHROME="$(command -v google-chrome || command -v chromium || command -v chromium-browser || true)"
PROF="$(mktemp -d /tmp/kcprof.XXXXXX)"
if [ -n "$CHROME" ]; then
  timeout 90 "$CHROME" --headless=new --disable-gpu --no-sandbox --hide-scrollbars \
    --user-data-dir="$PROF" --window-size="$W,$HG" --force-device-scale-factor=1 \
    --screenshot="$PWD/$OUT" \
    "file://$DIR/index.html${QS}" >/dev/null 2>&1 || true
elif command -v firefox >/dev/null; then
  timeout 90 firefox --headless --profile "$PROF" --window-size="$W,$HG" \
    --screenshot="$PWD/$OUT" "file://$DIR/index.html${QS}" >/dev/null 2>&1 || true
fi
rm -rf "$PROF"
[ -f "$OUT" ] || echo "截图失败：没有可用浏览器" >&2
echo "$OUT"
