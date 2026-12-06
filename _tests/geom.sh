#!/usr/bin/env bash
# 布局体检：把关键元素的外框量出来，避免靠截图目测猜空隙
# 用法: _tests/geom.sh [宽x高] [查询串]
set -euo pipefail
cd "$(dirname "$0")/.."
SIZE="${1:-1920x1080}"; QS="${2:-}"
DIR="/tmp/kc-geom"
rm -rf "$DIR"; mkdir -p "$DIR"
cp style.css app.js "$DIR"/
cp -r thought-line "$DIR"/ 2>/dev/null || true
python3 - "$DIR" <<'PY'
import sys, os
d = sys.argv[1]
html = open('index.html', encoding='utf-8').read()
inject = """
<script>
(function(){
  const q=new URLSearchParams(location.search);
  const st=document.createElement('style');
  st.textContent='*{animation:none!important;transition:none!important}#startMenu{display:none!important}#modal{display:none!important}.tut-layer{display:none!important}';
  document.head.appendChild(st);
  window.addEventListener('load',function(){
    try{ localStorage.clear(); }catch(e){}
    try{ closeStartMenu(); }catch(e){}
    const lv=currentLevel();
    if(q.get('scene')==='sandbox'){
      state.devMode=true;
      lv.terrain=[{a:{x:0,y:560},b:{x:960,y:560}}];
      lv.bodies=[{shape:'box',x:300,y:500,w:44,h:44,mu:0.35},{shape:'box',x:520,y:500,w:60,h:60,mu:0.5}];
      state.parts=[{type:'ramp',a:{x:120,y:340},b:{x:300,y:520},cost:40,cd:0},
                   {type:'belt',a:{x:340,y:560},b:{x:860,y:560},speed:400,cost:30,cd:0}];
      resetBall(); state.selBody=state.bodies[0];
      refreshBodyList(); refreshProps(); syncUI(); render();
    }
    if(q.get('tab')){ try{ document.querySelector('.tab[data-panel="'+q.get('tab')+'"]').click(); tabRailSync(true); }catch(e){} }
    if(q.get('chart')){ try{ openChart(q.get('chart')); }catch(e){} }
    try{ fitCanvas(); }catch(e){}
    render();
    const sel=['.app','.topbar','.toolbar','.main','.status-rail','.stage-wrap','.stage','#cv',
               '.dashboard','.chart-panel','.legend','.sidebar','.learn-panel','.tab-content',
               '.tabs','#partsMech','#partsBody','.chart-canvas'];
    const out=[];
    out.push('viewport '+innerWidth+'x'+innerHeight+' dpr='+devicePixelRatio);
    out.push('rhythm '+'chart-open='+document.querySelector('.app').classList.contains('chart-open'));
    sel.forEach(function(s){
      const e=document.querySelector(s); if(!e) return out.push(s.padEnd(14)+' -');
      const r=e.getBoundingClientRect(); const cs=getComputedStyle(e);
      out.push((s+(cs.display==='none'?'(hidden)':'')).padEnd(22)+
        ' x='+Math.round(r.left)+' y='+Math.round(r.top)+
        ' w='+Math.round(r.width)+' h='+Math.round(r.height)+
        ' r='+Math.round(r.right)+' b='+Math.round(r.bottom));
    });
    // 主体里相邻两栏之间的空隙
    const kids=Array.prototype.slice.call(document.querySelector('.main').children)
      .filter(function(e){return getComputedStyle(e).display!=='none';});
    for(let i=1;i<kids.length;i++){
      const a=kids[i-1].getBoundingClientRect(), b=kids[i].getBoundingClientRect();
      out.push('gap '+kids[i-1].className.split(' ')[0]+' -> '+kids[i].className.split(' ')[0]+' = '+Math.round(b.left-a.right));
    }
    out.push('doc scrollH='+document.documentElement.scrollHeight+' clientH='+document.documentElement.clientHeight);
    const pre=document.createElement('pre'); pre.id='geom'; pre.textContent=out.join(String.fromCharCode(10));
    document.body.appendChild(pre);
  });
})();
</script>
"""
html = html.replace('</body>', inject + '</body>')
open(os.path.join(d, 'index.html'), 'w', encoding='utf-8').write(html)
PY
W="${SIZE%x*}"; HG="${SIZE#*x}"
CHROME="$(command -v google-chrome || command -v chromium || command -v chromium-browser || true)"
PROF="$(mktemp -d /tmp/kcgprof.XXXXXX)"
timeout 90 "$CHROME" --headless=new --disable-gpu --no-sandbox --hide-scrollbars \
  --user-data-dir="$PROF" --window-size="$W,$HG" --force-device-scale-factor=1 \
  --virtual-time-budget=1200 --dump-dom \
  "file://$DIR/index.html${QS}" 2>/dev/null \
  | python3 -c "import sys,re,html;d=sys.stdin.read();m=re.search(r'<pre id=\"geom\">(.*?)</pre>',d,re.S);print(html.unescape(m.group(1)) if m else 'no geom')"
rm -rf "$PROF"
