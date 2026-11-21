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
      state.parts=[];state.ball.material='plastic';updateBallPhysics();resetBall();
      if(scene==='forces'){
        state.ball.material='ferro';updateBallPhysics();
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
      state.parts=[];state.ball.material='plastic';updateBallPhysics();resetBall();
      state.ball.vx=430;state.ball.vy=-200;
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
      state.parts=[];state.ball.material='plastic';updateBallPhysics();resetBall();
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
    if(q.get('tab')){ try{ document.querySelector('.tab[data-panel="'+q.get('tab')+'"]').click(); tabRailSync(true); }catch(e){} }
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
        ans.textContent='1. **受力分解**：重力 \\(G=mg=20\\,\\text{N}\\)，沿斜面分量 \\(G_x=12\\text{N}\\)。\n\n2. **弹簧性质**：只能是压力，沿斜面向上 \\(N=16+F\\)。\n\n3. **选项判断**：\n- **A** 物块受 4 个力，错误\n- **B** \\(F\\ge 8\\text{N}\\)，不一定等于 8N，错误';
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
PROF="$(mktemp -d /tmp/ffprof.XXXXXX)"
timeout 90 firefox --headless --profile "$PROF" --window-size="${SIZE/x/,}" --screenshot="$PWD/$OUT" "file://$DIR/index.html${QS}" >/dev/null 2>&1 || true
rm -rf "$PROF"
echo "$OUT"
