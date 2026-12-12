'use strict';
/* ============ 常量 ============ */
const W=960,H=600,G=1500,DT=1/240,MAX_LEN=340,MIN_LEN=45,FAN_RANGE=90;
const MAG_RANGE=480,MAG_C=5000,MAG_K_BASE=20000000,MAG_F_MAX_MULT=2.0;
const EFIELD_HALF=80;
const EFIELD_RANGE=520, EFIELD_K=90000, EFIELD_C=24000;   /* 单点吸引：F=q·E·K/(d²+C)，作用半径 520 */

const EFIELD_BUFFER=15;              
const EFIELD_MIN_LEN=80;             
const GRAV_C=2000;
const BOOSTER_RANGE=50;
const PORTAL_RADIUS=24,PORTAL_CD=0.3;
const ARROW_MAX_LEN=80,LABEL_OFFSET=14;
/* 时间步预算：单帧最多推进 0.1s 真实时间，最高 2× 倍率 → 最多 0.2s 模拟时间。
   48 步 = 0.2/DT。旧值 12 步在 30fps + 2× 时会丢掉 25% 的模拟时间。 */
const MAX_FRAME_SIM=.1, MAX_TIME_SCALE=2, MAX_SUBSTEP=Math.ceil(MAX_FRAME_SIM*MAX_TIME_SCALE/DT);
const MAX_SPEED=3000;            // 3000*DT = 12.5px < 2×最小球半径(20px)，不会穿透线段
const MIN_BOUNCE_V=12;           // 低于此法向速度不再反弹，消除静止时的微弹跳
const STILL_SPEED=6, STILL_TIME=3;   // 小球连续静止 3s 自动暂停
const TRAIL_MAX_AGE=.9, TRAIL_BANDS=18;  // 拖尾存活秒数 / 分层数（越靠尾越细越淡）

/* 碰撞震屏：多个来源取 max 不相加（否则连续撞击会抖成癫痫），
   两轴用不同频率（同频会画圆，读成晃动而不是冲击），幅度线性衰减到 0。 */
const SHAKE={amp:0,end:0,dur:1};
const _perfNow=(typeof performance!=='undefined'&&performance.now)?()=>performance.now():()=>Date.now();
function addShake(amp,dur){
  if(REDUCE_MOTION.matches||state.mode!=='run')return;
  const now=_perfNow(),end=now+dur*1000;
  if(amp>SHAKE.amp)SHAKE.amp=amp;
  if(end>SHAKE.end){SHAKE.end=end;SHAKE.dur=dur*1000;}
}
function shakeOffset(now){
  if(SHAKE.amp<=0)return null;
  if(now>SHAKE.end){SHAKE.amp=0;return null;}
  const e=(SHAKE.end-now)/SHAKE.dur,t=now/1000;
  return {x:Math.sin(t*47)*SHAKE.amp*e,y:Math.sin(t*31+1.3)*SHAKE.amp*e};
}
const HIST_MAX=1800, CHART_WINDOW=10; // 曲线历史点数 / 显示窗口（秒）

const C={bg:'#e8ecf3',grid:'#dde2eb',gridBold:'#d2d9e4',terrain:'#c2cad8',terrainHi:'#dde3ec',terrainLo:'#aab4c4',goal:'#c8a040',start:'#8fa8d0',text:'#3a4553',textDim:'#6e7b8e',fG:'#d84848',fN:'#3a70c8',fF:'#c08018',fS:'#c04878',fV:'#3a9858',fM:'#b85a9e',fE:'#3a80a0',fGr:'#7a5aa8',sel:'#6c8cff',magN:'#e05a5a',magS:'#4a70c8',grav:'#7a5aa8',portal:'#9a6ac8',boost:'#3a8a6a'};

/* ============ 材质 ============ */
const BALL_MATERIALS={
  plastic:{name:'塑料',icon:'<circle cx="12" cy="12" r="8"/>',mass:1,charge:0,mag:0,bounce:.4,color:'#c0c8d8',colorHi:'#e8ecf3',colorLo:'#8a94a8',desc:'轻质绝缘，无电磁响应'},
  wood:{name:'木球',icon:'<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="4"/>',mass:2,charge:0,mag:0,bounce:.2,color:'#c8a878',colorHi:'#e8d0b0',colorLo:'#8a6a40',desc:'中等质量，无电磁响应'},
  metal:{name:'金属球',icon:'<circle cx="12" cy="12" r="8"/><path d="M8 10c2-2 6-2 8 0"/>',mass:4,charge:0,mag:0,bounce:.3,color:'#9098a8',colorHi:'#c8d0e0',colorLo:'#5a6272',desc:'质量大，非铁磁'},
  positive:{name:'正电荷',icon:'<circle cx="12" cy="12" r="8"/><path d="M9 12h6M12 9v6"/>',mass:1,charge:1,mag:0,bounce:.3,color:'#e05050',colorHi:'#f09090',colorLo:'#a02828',desc:'受电场力 F=+qE'},
  negative:{name:'负电荷',icon:'<circle cx="12" cy="12" r="8"/><path d="M9 12h6"/>',mass:1,charge:-1,mag:0,bounce:.3,color:'#5080e0',colorHi:'#90b0f0',colorLo:'#2050a0',desc:'受电场力 F=−qE'},
  north:{name:'N 极球',icon:'<circle cx="12" cy="12" r="8"/><path d="M8 14h8"/><path d="M12 8v4"/>',mass:1,charge:0,mag:1,bounce:.3,color:'#e05a5a',colorHi:'#f09090',colorLo:'#a03030',desc:'被 S 极吸引'},
  south:{name:'S 极球',icon:'<circle cx="12" cy="12" r="8"/><path d="M8 10h8"/><path d="M12 12v4"/>',mass:1,charge:0,mag:-1,bounce:.3,color:'#4a70c8',colorHi:'#90b0f0',colorLo:'#204090',desc:'被 N 极吸引'},
  ferro:{name:'铁磁球',icon:'<circle cx="12" cy="12" r="8"/><path d="M8 10l4 4 4-4"/>',mass:3,charge:0,mag:2,bounce:.2,color:'#6a7288',colorHi:'#a8b0c0',colorLo:'#3a4258',desc:'被任何磁极吸引'},
};
const BALL_SIZES={small:{name:'小',r:10,massMul:.5},medium:{name:'中',r:14,massMul:1},large:{name:'大',r:20,massMul:2}};

/* ============ 装置 ============ */
const COMPONENTS={
  ramp:{name:'斜面',cat:'mech',mu:.15,e:0,costDiv:4,baseCost:0,color:'#8fa8d0',hi:'#b4c6e4',icon:'<path d="M3 20L21 20L21 8"/><path d="M21 8L3 20"/>',desc:'重力分量下滑'},
  spring:{name:'弹簧',cat:'mech',mu:.30,e:0,costDiv:6,baseCost:30,color:'#c39ab4',hi:'#e0c3d5',icon:'<path d="M3 12h3l1.5-4 2 8 2-8 2 8 2-8 1.5 4h3"/>',desc:'F = k·Δx'},
  belt:{name:'传送带',cat:'mech',mu:.90,e:0,costDiv:6,baseCost:20,color:'#8fb89f',hi:'#b8d4c2',icon:'<rect x="2" y="9" width="20" height="6" rx="3"/><circle cx="6" cy="12" r="1.5"/><circle cx="18" cy="12" r="1.5"/><path d="M9 12h6"/>',desc:'摩擦牵引'},
  bouncy:{name:'弹板',cat:'mech',mu:.20,e:.85,costDiv:5,baseCost:25,color:'#e0a050',hi:'#f5d090',icon:'<path d="M3 16c3-6 6 6 9 0s6-6 9 0"/>',desc:'e = 0.85'},
  wall:{name:'挡板',cat:'mech',mu:.80,e:0,costDiv:8,baseCost:15,color:'#98a2b0',hi:'#bcc4d0',icon:'<rect x="10" y="3" width="4" height="18" rx="1"/><path d="M5 7l3 3M5 13l3 3M5 19l3 3"/>',desc:'高摩擦障碍'},
  fan:{name:'风扇',cat:'mech',mu:0,e:0,costDiv:6,baseCost:40,color:'#7ab0c0',hi:'#a8d0e0',icon:'<circle cx="12" cy="12" r="2"/><path d="M12 10V4a3 3 0 0 1 3 3c0 2-3 3-3 3zM14 12h6a3 3 0 0 1-3 3c-2 0-3-3-3-3zM12 14v6a3 3 0 0 1-3-3c0-2 3-3 3-3zM10 12H4a3 3 0 0 1 3-3c2 0 3 3 3 3z"/>',desc:'垂直推力'},
  lever:{name:'杠杆',cat:'mech',mu:.20,e:0,costDiv:5,baseCost:20,color:'#a090c0',hi:'#c4b4e0',icon:'<path d="M2 14h20"/><path d="M12 14l-2 6h4z"/>',desc:'支点撬动'},
  rotor:{name:'旋转杆',cat:'mech',mu:.35,e:.15,costDiv:6,baseCost:45,color:'#c06a8a',hi:'#eaa8c2',icon:'<circle cx="12" cy="12" r="2.2"/><path d="M12 3.5v5.5M12 15v5.5M3.5 12H9M15 12h5.5"/>',desc:'绕中心旋转的风车'},
  spike:{name:'尖刺',cat:'mech',mu:.60,e:0,costDiv:10,baseCost:18,color:'#9a4646',hi:'#e09090',icon:'<path d="M2 20h20"/><path d="m4 20 2.5-8 2.5 8M9.5 20 12 9l2.5 11M15 20l2.5-7 2.5 7"/>',desc:'碰到即失败'},
  piston:{name:'活塞',cat:'mech',mu:.40,e:.20,costDiv:6,baseCost:45,color:'#587a99',hi:'#9cbcd4',icon:'<rect x="3" y="9" width="13" height="6" rx="2"/><path d="M16 12h5M6 6v12"/><path d="M3 6l3 3-3 3"/>',desc:'往复推动小球'},
  rope:{name:'轻绳',cat:'mech',mu:0,e:0,costDiv:10,baseCost:10,color:'#8a7a5a',hi:'#c8b894',icon:'<circle cx="12" cy="5" r="2"/><path d="M12 7v10"/><circle cx="12" cy="19" r="2.6"/>',desc:'只能拉不能推'},
  magnet:{name:'磁铁',cat:'em',mu:.30,e:0,costDiv:6,baseCost:35,color:'#e05a5a',hi:'#f09090',icon:'<path d="M6 4v10a6 6 0 0 0 12 0V4"/><path d="M6 4h4M14 4h4"/>',desc:'N/S 双极'},
  efield:{name:'电场区',cat:'em',mu:.30,e:0,costDiv:5,baseCost:30,color:'#3a80a0',hi:'#70b0cc',icon:'<rect x="3" y="7" width="18" height="10" rx="1"/><path d="M7 12h8M13 9l3 3-3 3"/>',desc:'全场吸引 / 矩形推力'},
  coil:{name:'电磁铁',cat:'em',mu:.30,e:0,costDiv:6,baseCost:45,color:'#b85a9e',hi:'#e090c8',icon:'<path d="M5 6c2 0 2 4 0 4s-2 4 0 4 2 4 0 4"/><path d="M9 6c2 0 2 4 0 4s-2 4 0 4 2 4 0 4"/><path d="M13 6c2 0 2 4 0 4s-2 4 0 4 2 4 0 4"/><path d="M17 12h4"/>',desc:'可开关磁力源'},
  battery:{name:'电池',cat:'circ',mu:0,e:0,costDiv:900,baseCost:40,color:'#c8892a',hi:'#f0c070',icon:'<rect x="2" y="7" width="16" height="10" rx="2"/><path d="M18 10h4v4h-4"/><path d="M8 12h4"/>',desc:'供电 · 两端接成回路'},
  wire:{name:'导线',cat:'circ',mu:0,e:0,costDiv:8,baseCost:8,color:'#b0703a',hi:'#e0a870',icon:'<path d="M2 12c4-6 8 6 12 0s6-2 8 0"/>',desc:'把两端接起来'},
  switch:{name:'开关',cat:'circ',mu:0,e:0,costDiv:900,baseCost:20,color:'#6a7c8e',hi:'#a0b4c4',icon:'<path d="M3 16h5"/><circle cx="8" cy="16" r="2"/><path d="M10 15l7-5"/><circle cx="18" cy="10" r="2"/><path d="M20 10v6"/>',desc:'点一下开/关'},
  lamp:{name:'电灯',cat:'circ',mu:0,e:0,costDiv:900,baseCost:15,color:'#c8b03a',hi:'#f8e880',icon:'<circle cx="12" cy="10" r="4"/><path d="M9 16h6M10 19h4"/>',desc:'通电就亮'},
  door:{name:'闸门',cat:'circ',mu:.6,e:0,costDiv:900,baseCost:50,color:'#7a6a5a',hi:'#b0a090',icon:'<rect x="6" y="3" width="12" height="18" rx="1"/><circle cx="15" cy="12" r="1"/>',desc:'通电才打开'},
};
const MECH_PARTS=['ramp','spring','belt','bouncy','wall','fan','lever','rotor','spike','piston','rope'];
const EM_PARTS=['magnet','efield','coil'];
const CIRC_PARTS=['battery','wire','switch','lamp','door'];
const CIRC_SNAP=16;          /* 端点吸附半径：小于 16px 视为接上了 */

/* ============ 关卡 ============ */
const BUILTIN_LEVELS=[
  {name:'第 1 关 · 跨越',badge:'力学',hint:'拖拽画出斜面，让小球滑到终点。',budget:175,refCost:112,defaultBall:{material:'plastic',size:'medium'},start:{x:70,y:250},goal:{x:860,y:480,r:28},terrain:[{a:{x:0,y:300},b:{x:250,y:300}},{a:{x:620,y:520},b:{x:960,y:520}}],
   solution:[{type:'ramp',a:{x:55,y:252},b:{x:250,y:299}},{type:'ramp',a:{x:250,y:299},b:{x:620,y:520}}]},
  {name:'第 2 关 · 断桥',badge:'力学',hint:'弹簧弹射 + 弹板反弹。',budget:130,refCost:118,defaultBall:{material:'plastic',size:'medium'},start:{x:70,y:410},goal:{x:870,y:420,r:28},terrain:[{a:{x:0,y:460},b:{x:220,y:460}},{a:{x:700,y:460},b:{x:960,y:460}}],
   solution:[{type:'spring',a:{x:40,y:430},b:{x:130,y:510},k:1100}]},
  {name:'第 3 关 · 磁力隧道',badge:'电磁',hint:'N 极球被磁铁吸引/排斥。',budget:220,refCost:180,defaultBall:{material:'north',size:'medium'},start:{x:60,y:460},goal:{x:900,y:460,r:28},terrain:[{a:{x:0,y:520},b:{x:960,y:520}}],
   solution:[{type:'spring',a:{x:55,y:480},b:{x:151,y:498}},{type:'ramp',a:{x:453,y:286},b:{x:743,y:384}},{type:'magnet',a:{x:83,y:208},b:{x:246,y:217},magK:2e7}]},
  {name:'第 4 关 · 电场跳跃',badge:'电磁',hint:'电场区默认「单点吸引」：以电场中心为引力源，越近拉力越大（520px 之外无效）。',budget:240,refCost:200,defaultBall:{material:'positive',size:'medium'},start:{x:60,y:520},goal:{x:900,y:280,r:28},terrain:[{a:{x:0,y:580},b:{x:960,y:580}}],
   solution:[{type:'efield',efieldDir:'attract',a:{x:400,y:300},b:{x:500,y:300}},{type:'efield',efieldDir:'attract',a:{x:820,y:250},b:{x:880,y:250}}]},
  {name:'第 5 关 · 铁磁吸引',badge:'电磁',hint:'铁磁球被任何磁极吸引，力更强。',budget:260,refCost:210,defaultBall:{material:'ferro',size:'medium'},start:{x:60,y:400},goal:{x:900,y:418,r:28},terrain:[{a:{x:0,y:460},b:{x:200,y:460}},{a:{x:760,y:460},b:{x:960,y:460}}],
   solution:[{type:'ramp',a:{x:20,y:425},b:{x:200,y:455}},{type:'belt',a:{x:200,y:458},b:{x:540,y:458}},{type:'belt',a:{x:540,y:458},b:{x:760,y:458}}]},

  /* ---- 新关卡：引入旋转杆 / 尖刺 / 活塞 ---- */
  {name:'第 6 关 · 风车走廊',badge:'力学',hint:'两根旋转杆会把小球拨回去，等它们抬起来再过。',
   budget:200,refCost:150,defaultBall:{material:'plastic',size:'medium'},
   start:{x:60,y:300},goal:{x:880,y:470,r:28},
   terrain:[{a:{x:0,y:520},b:{x:960,y:520}},{a:{x:300,y:340},b:{x:940,y:340}}],
   props:[
     {type:'rotor',motion:'spin',spin:1.1,a:{x:400,y:540},b:{x:400,y:320}},
     {type:'rotor',motion:'spin',spin:-1.1,a:{x:660,y:540},b:{x:660,y:320}},
   ],
   solution:[{type:'ramp',a:{x:46,y:324},b:{x:305,y:374}},{type:'ramp',a:{x:355,y:457},b:{x:508,y:490}},{type:'belt',a:{x:664,y:471},b:{x:885,y:560}}]},

  {name:'第 7 关 · 尖刺深沟',badge:'力学',hint:'沟底全是尖刺，掉下去就重来。想办法从上面跨过去。',
   budget:230,refCost:175,defaultBall:{material:'plastic',size:'medium'},
   start:{x:70,y:280},goal:{x:880,y:412,r:28},
   terrain:[{a:{x:0,y:380},b:{x:230,y:380}},{a:{x:700,y:440},b:{x:960,y:440}},{a:{x:0,y:560},b:{x:960,y:560}}],
   props:[{type:'spike',a:{x:0,y:552},b:{x:960,y:552}}],
   solution:[{type:'spring',a:{x:55,y:342},b:{x:379,y:345}},{type:'ramp',a:{x:55,y:205},b:{x:254,y:141}},{type:'spring',a:{x:61,y:297},b:{x:257,y:430}}]},

  {name:'第 8 关 · 活塞闸门',badge:'力学',hint:'走廊很矮，活塞落下来就过不去——要么掐时间，要么把它撞开。',
   budget:210,refCost:165,defaultBall:{material:'plastic',size:'medium'},
   start:{x:60,y:470},goal:{x:900,y:470,r:28},
   terrain:[{a:{x:0,y:520},b:{x:960,y:520}},{a:{x:300,y:380},b:{x:960,y:380}}],
   props:[
     {type:'piston',motion:'slide',amp:50,freq:.6,a:{x:380,y:470},b:{x:520,y:470}},
     {type:'piston',motion:'slide',amp:50,freq:.6,a:{x:660,y:470},b:{x:800,y:470}},
   ],
   solution:[{type:'bouncy',a:{x:35,y:467},b:{x:221,y:430}},{type:'spring',a:{x:51,y:505},b:{x:159,y:560}}]},

  {name:'第 9 关 · 铁磁迷宫',badge:'电磁',hint:'铁磁球会被磁铁拖着走，注意别被拽进尖刺。',
   budget:200,refCost:150,defaultBall:{material:'ferro',size:'medium'},
   start:{x:60,y:250},goal:{x:880,y:300,r:28},
   terrain:[{a:{x:0,y:560},b:{x:960,y:560}},{a:{x:640,y:420},b:{x:960,y:420}}],
   props:[
     {type:'spike',a:{x:260,y:552},b:{x:640,y:552}},
     {type:'rotor',motion:'spin',spin:-1.5,a:{x:480,y:520},b:{x:480,y:300}},
     {type:'magnet',magK:2.4e7,a:{x:700,y:220},b:{x:790,y:220}},
   ],
   solution:[{type:'spring',a:{x:39,y:502},b:{x:253,y:560}}]},

  /* ---- 新关卡：电路 / 工程 ---- */
  {name:'第 10 关 · 通电闸门',badge:'工程',hint:'闸门挡死走廊，通电能开：电池、开关、导线把门的两极接成回路。',
   budget:200,refCost:170,defaultBall:{material:'plastic',size:'medium'},
   start:{x:60,y:400},goal:{x:900,y:470,r:28},friction:.05,
   terrain:[{a:{x:0,y:430},b:{x:300,y:520}},{a:{x:300,y:520},b:{x:952,y:520}},{a:{x:400,y:330},b:{x:660,y:330}},{a:{x:952,y:380},b:{x:952,y:520}}],
   props:[{type:'door',a:{x:520,y:360},b:{x:520,y:520}}],
   solution:[
     {type:'battery',a:{x:150,y:470},b:{x:230,y:470},volt:9},
     {type:'switch',a:{x:255,y:470},b:{x:320,y:470},closed:true},
     {type:'wire',a:{x:230,y:470},b:{x:255,y:470}},
     {type:'wire',a:{x:320,y:470},b:{x:520,y:360}},
     {type:'wire',a:{x:520,y:520},b:{x:150,y:470}},
   ]},
];

/* ============ 状态 ============ */
const state={li:3,mode:'edit',running:false,devMode:false,parts:[],undoStack:[],redoStack:[],selected:null,selBody:null,dragBody:null,dragHandle:null,dragPart:null,drawing:null,pendingTerrain:null,editMode:'place',tool:'ramp',elapsed:0,acc:0,lastT:0,
  stillT:0,stillPaused:false,charts:[{y:'v',x:'t'}],hist:null,menuOpen:false,solutionPlay:false,
  settings:{springK:1300,beltSpeed:400,fanPower:2500,magK:MAG_K_BASE,efield:4000,gravK:8000,boostPower:1500,timeScale:1,showForces:true,showBodyForces:true,showTrail:true,showField:true,showRef:true,autoPause:true},
  customLevels:[],allLevels:[],bestMap:{},bodies:[]};

/* ============ Canvas ============ */
const $=id=>document.getElementById(id);
const cv=$('cv');
let ctx=cv.getContext('2d');   /* 预览绘制会临时换到别的画布，所以不能是 const */
const DPR=Math.min(window.devicePixelRatio||1,2);
/* 画布按 CSS 实际尺寸放大后备分辨率，避免在宽屏上把 960×600 拉伸糊掉 */
let _cvScale=1;
function fitCanvas(){
  const rect=cv.getBoundingClientRect();
  const cssW=rect.width||W;
  const scale=cssW/W;
  const px=Math.round(W*scale*DPR);
  if(cv.width===px)return;
  _cvScale=scale;
  cv.width=px;cv.height=Math.round(H*scale*DPR);
  ctx.setTransform(px/W,0,0,px/W,0,0);
  /* 改尺寸会清空画布，立刻补一帧，避免暂停/切曲线时闪白 */
  if(state.allLevels&&state.allLevels.length){try{render();}catch(e){}}
}
fitCanvas();

/* ============ 整体布局：画布多大，先算清楚 ============
   以前是把画布居中塞进一个 flex:1 的列里，再靠 --chrome-h 猜可用高度，
   宽屏上两侧就会各剩一条空白带（而且随窗口变宽而变宽）。
   现在按"真实可用高度 / 可用宽度"一起算：横竖哪个先卡住用哪个，
   剩下的空间全部交给两侧面板和底部托盘，画布两边不再有缝。 */
const STAGE_ASPECT=960/600;
function layoutFrame(){
  const app=document.querySelector('.app'),main=document.querySelector('.main');
  if(!app||!main)return;
  /* 假 DOM（单元测试）里没有布局引擎，量不出尺寸就别算 */
  const rootStyle=document.documentElement&&document.documentElement.style;
  if(!rootStyle||typeof rootStyle.setProperty!=='function')return;
  const dock=$('dock'),rail=document.querySelector('.status-rail'),data=$('dataRail');
  const cs=getComputedStyle(app);
  const gapY=parseFloat(cs.rowGap)||0,gapX=parseFloat(cs.columnGap)||0;
  const vis=el=>el&&getComputedStyle(el).display!=='none';
  const px=(el,prop,fallback)=>el?(parseFloat(getComputedStyle(el)[prop])||fallback):fallback;
  const dockOn=vis(dock),railOn=vis(rail),dataOn=vis(data);
  const railMin=railOn?px(rail,'minWidth',0):0;
  const dataMin=dataOn?px(data,'minWidth',0):0;
  const appH=app.clientHeight,appW=app.clientWidth;
  /* 顶栏、工具栏这类固定行先量掉，主行吃掉剩下的高度 */
  let headH=0,rows=0;
  for(const el of app.children){
    if(getComputedStyle(el).display==='none')continue;
    rows++;
    if(el===main||el===dock)continue;
    headH+=el.getBoundingClientRect().height;
  }
  const gaps=gapY*Math.max(0,rows-1);
  const PAD_STAGE=7;                       /* .stage 的 7px 内边距要一起算 */
  let dockH=dockOn?(dock.getBoundingClientRect().height||0):0;
  const availW=Math.max(320,appW-railMin-dataMin-gapX*2-PAD_STAGE*2);
  let mainH=Math.max(200,appH-headH-dockH-gaps-PAD_STAGE*2);
  let h=Math.min(mainH,availW/STAGE_ASPECT);
  /* 高度用不完（窗口很宽很扁）就把多余的给底部托盘：两边都不留死白 */
  const slack=mainH-h;
  if(dockOn&&slack>28){
    const grown=Math.min(300,Math.round(dockH+slack));
    if(grown>dockH+1){
      dockH=grown;dock.style.height=dockH+'px';
      mainH=Math.max(200,appH-headH-dockH-gaps-PAD_STAGE*2);
      h=Math.min(mainH,availW/STAGE_ASPECT);
    }
  }
  const sh=Math.max(240,Math.round(h));
  rootStyle.setProperty('--stage-h',sh+'px');
  rootStyle.setProperty('--stage-w',Math.round(sh*STAGE_ASPECT)+'px');
  if(dockOn&&!dock.style.height)dock.style.height=Math.round(dockH)+'px';
}
layoutFrame();

/* ============ 工具 ============ */
let _bodyFont='';
function bodyFont(){if(!_bodyFont)_bodyFont=getComputedStyle(document.body).fontFamily||'sans-serif';return _bodyFont;}
const dist=(ax,ay,bx,by)=>Math.hypot(bx-ax,by-ay);
const clamp=(v,a,b)=>v<a?a:v>b?b:v;
function roundRectPath(x,y,w,h,r){ctx.beginPath();ctx.moveTo(x+r,y);ctx.arcTo(x+w,y,x+w,y+h,r);ctx.arcTo(x+w,y+h,x,y+h,r);ctx.arcTo(x,y+h,x,y,r);ctx.arcTo(x,y,x+w,y,r);ctx.closePath();}
function closestOnSeg(px,py,ax,ay,bx,by){const abx=bx-ax,aby=by-ay;const l2=abx*abx+aby*aby;let t=l2>0?((px-ax)*abx+(py-ay)*aby)/l2:0;t=clamp(t,0,1);return{x:ax+abx*t,y:ay+aby*t,t};}
function rampAngle(p){const dx=Math.abs(p.b.x-p.a.x),dy=Math.abs(p.b.y-p.a.y);return Math.atan2(dy,dx)*180/Math.PI;}

/* ============ 小球属性 ============ */
function updateBallPhysics(){
  for(let i=0;i<state.bodies.length;i++)refreshBodyDims(state.bodies[i]);
}

/* ============ 关卡 ============ */
function loadCustomLevels(){try{return JSON.parse(localStorage.getItem('lxkd_custom_v20')||'[]');}catch(e){return[];}}
function saveCustomLevels(){
  /* 存盘前把方块上的运行态字段（vx/onGround/法线…）剥掉，只留关卡数据 */
  const clean=state.customLevels.map(function(lv){
    const bl=(lv.bodies||[]).map(function(b){
      return {x:Math.round(b.ox!=null?b.ox:b.x),y:Math.round(b.oy!=null?b.oy:b.y),w:b.w,h:b.h,mu:b.mu,angle:b.angle,
        shape:b.shape,material:b.material,size:b.size};
    });
    return Object.assign({},lv,{bodies:bl});
  });
  localStorage.setItem('lxkd_custom_v20',JSON.stringify(clean));
}
function refreshLevels(){state.allLevels=[...BUILTIN_LEVELS,...state.customLevels];}
function currentLevel(){return (state.learnOn&&state.learnLevel)?state.learnLevel:state.allLevels[state.li];}
/* 没有主角。要"看"某个物体时：选中的那个，否则物体表里的第一个 */
function focusBody(){return state.selBody||state.bodies[0]||null;}
function loadLevel(i){
  refreshLevels();state.li=((i%state.allLevels.length)+state.allLevels.length)%state.allLevels.length;
  const lvPre=currentLevel();
  state.parts=(lvPre.props||[]).map(p=>Object.assign({},p,{a:{...p.a},b:{...p.b},fixed:true,cost:0,cd:0}));
  state.parts.forEach(p=>{if(p.motion)partSyncOrigin(p);});
  state.selected=null;state.selBody=null;state.drawing=null;state.dragHandle=null;state.dragPart=null;state.dragBody=null;
  state.undoStack=[];state.redoStack=[];state.mode='edit';state.running=false;state.elapsed=0;state.acc=0;state.solutionPlay=false;
  resetBall();      /* 关卡没有物体时，ensureBodies 按 defaultBall 在起点造一个 */hideModal();refreshBallTab();refreshEMStatus();refreshProps();refreshBodyList();refreshLevelList();syncUI();updateUndoRedo();
}
function newHist(){return{t:[],x:[],y:[],v:[],ek:[],n:[],fe:[],fm:[],fg:[],f:[]};}
function resetBall(){const lv=currentLevel();
  state.parts.forEach(function(p){if(p.type==='rope'){p.captured=false;p._a=null;p._b=null;}});
  resetBodies();
  state.stillT=0;state.stillPaused=false;state.hist=newHist();resetMovingParts();}
function startRun(){if(!state.devMode&&totalCost()>currentLevel().budget)return;resetBall();state.elapsed=0;state.acc=0;state.mode='run';state.running=true;state.stillT=0;state.stillPaused=false;state.solutionPlay=false;syncUI();}
function stopRun(){state.mode='edit';state.running=false;state.stillPaused=false;resetBall();syncUI();}
function finish(){
  if(state.learnOn){state.running=false;return;}   /* 学习模式不结算 */
  state.running=false;state.mode='done';const cost=totalCost();const lv=currentLevel();const key='lv'+state.li;const prev=state.bestMap[key];
  const isNew=!state.solutionPlay&&(!prev||cost<prev.cost||(cost===prev.cost&&state.elapsed<prev.time));
  if(isNew)state.bestMap[key]={cost,time:+state.elapsed.toFixed(2)};
  localStorage.setItem('lxkd_best_v20',JSON.stringify(state.bestMap));
  let stars=1;if(cost<=lv.refCost*1.15)stars=2;if(cost<=lv.refCost*.9)stars=3;
  showModal(stars,cost,state.elapsed,state.bestMap[key]||null);syncUI();
}
function partCost(type,len){const def=COMPONENTS[type];if(!def)return 10;return Math.max(6,Math.round(len/def.costDiv)+def.baseCost);}
/* 玩家新增的方块按面积计造价；关卡自带的方块（没有 added 标记）算场景，不计价 */
function bodyCost(b){return Math.max(6,Math.round((b.w||44)*(b.h||44)/600)+8);}
function totalCost(){
  let s=state.parts.reduce((a,p)=>a+(p.fixed?0:p.cost),0);
  const lv=currentLevel();
  if(lv&&Array.isArray(lv.bodies))for(let i=0;i<lv.bodies.length;i++){const b=lv.bodies[i];if(b.added)s+=bodyCost(b);}
  return s;
}

/* 载入本关参考答案（成绩不计入最佳） */
function loadSolution(){
  const lv=currentLevel();
  const sol=lv&&lv.solution;
  if(!sol||!sol.length){toast('这一关还没有参考答案');return;}
  if(state.mode!=='edit')stopRun();
  pushUndo();
  state.parts=state.parts.filter(p=>p.fixed);
  for(const sp of sol){
    const len=dist(sp.a.x,sp.a.y,sp.b.x,sp.b.y);
    const p={type:sp.type,a:{x:sp.a.x,y:sp.a.y},b:{x:sp.b.x,y:sp.b.y},cost:partCost(sp.type,len),cd:0};
    if(sp.k!==undefined)p.k=sp.k;
    if(sp.speed!==undefined)p.speed=sp.speed;
    if(sp.boostPower!==undefined)p.boostPower=sp.boostPower;
    if(sp.fanPower!==undefined)p.fanPower=sp.fanPower;
    if(sp.efieldDir){p.efieldDir=sp.efieldDir;p.efield=sp.efield||state.settings.efield;}
    if(sp.spin!==undefined)setPartMotion(p,'spin',{spin:sp.spin});
    if(sp.amp!==undefined)setPartMotion(p,'slide',{amp:sp.amp,freq:sp.freq||.6});
    if(sp.volt!==undefined)p.volt=sp.volt;
    if(sp.closed!==undefined)p.closed=sp.closed;
    state.parts.push(p);
  }
  state.selected=null;refreshProps();syncUI();
  startRun();
  state.solutionPlay=true;
  toast('已载入参考答案 · 本次成绩不计入最佳',3200);
}

/* ============ 撤销 ============ */
/* 快照同时带上方块：加块 / 移块 / 改 μ 也要能撤回 */
function worldSnapshot(){
  const bodies=(currentLevel().bodies||[]).map(b=>({x:b.ox!=null?b.ox:b.x,y:b.oy!=null?b.oy:b.y,w:b.w,h:b.h,mu:b.mu,angle:b.angle,added:!!b.added,
    shape:b.shape,material:b.material,size:b.size}));
  return JSON.stringify({p:state.parts,b:bodies});
}
function restoreWorld(s){
  if(!s)return;
  let o;try{o=JSON.parse(s);}catch(e){return;}
  if(Array.isArray(o)){state.parts=o;return;}     /* 旧格式只存了装置 */
  state.parts=o.p||[];
  const lv=currentLevel();
  lv.bodies=(o.b||[]).map(b=>bodyNorm({x:b.x,y:b.y,w:b.w,h:b.h,mu:b.mu,angle:b.angle,added:!!b.added,
    shape:b.shape,material:b.material,size:b.size}));
  syncBodiesFromLevel();
  if(state.selBody&&state.bodies.indexOf(state.selBody)<0)state.selBody=null;
}
function pushUndo(){state.undoStack.push(worldSnapshot());if(state.undoStack.length>40)state.undoStack.shift();state.redoStack=[];updateUndoRedo();}
function undo(){if(!state.undoStack.length)return;state.redoStack.push(worldSnapshot());restoreWorld(state.undoStack.pop());state.selected=null;refreshProps();refreshBodyList();syncUI();updateUndoRedo();}
function redo(){if(!state.redoStack.length)return;state.undoStack.push(worldSnapshot());restoreWorld(state.redoStack.pop());state.selected=null;refreshProps();refreshBodyList();syncUI();updateUndoRedo();}
function updateUndoRedo(){$('btnUndo').disabled=state.undoStack.length===0;$('btnRedo').disabled=state.redoStack.length===0;}

/* ============ 动态障碍（旋转杆 / 活塞） ============ */
/* 记录"原始几何"，运行时从它出发算动画，reset 时能回到初始姿态 */
function partSyncOrigin(p){p.ox1=p.a.x;p.oy1=p.a.y;p.ox2=p.b.x;p.oy2=p.b.y;}
function setPartMotion(p,kind,cfg){
  p.motion=kind;p.phase=0;p.svn=0;
  if(cfg)Object.assign(p,cfg);
  partSyncOrigin(p);
}
function advancePart(p,dt){
  if(!p.motion)return;
  if(p.ox1===undefined)partSyncOrigin(p);
  p.phase=(p.phase||0)+dt;
  if(p.motion==='spin'){
    const mx=(p.ox1+p.ox2)/2,my=(p.oy1+p.oy2)/2;
    const a=(p.spin||2)*p.phase,co=Math.cos(a),si=Math.sin(a);
    let dx=p.ox1-mx,dy=p.oy1-my;
    p.a.x=mx+dx*co-dy*si;p.a.y=my+dx*si+dy*co;
    dx=p.ox2-mx;dy=p.oy2-my;
    p.b.x=mx+dx*co-dy*si;p.b.y=my+dx*si+dy*co;
    p.svn=0;
  }else if(p.motion==='slide'){
    const dx=p.ox2-p.ox1,dy=p.oy2-p.oy1,len=Math.hypot(dx,dy)||1;
    const nx=dy/len,ny=-dx/len;
    const w=Math.PI*2*(p.freq||.6),amp=p.amp||40;
    const off=amp*Math.sin(w*p.phase);
    p.a.x=p.ox1+nx*off;p.a.y=p.oy1+ny*off;
    p.b.x=p.ox2+nx*off;p.b.y=p.oy2+ny*off;
    p.svn=amp*w*Math.cos(w*p.phase);   /* 沿法线的表面速度 */
  }
}
function resetMovingParts(){
  for(const p of state.parts){if(p.motion){p.phase=0;advancePart(p,0);}}
}

/* ============ 物理 ============ */
/* 不参与线段碰撞的装置类型（查表比 7 次字符串比较快） */
const NON_SOLID={fan:1,magnet:1,efield:1,coil:1,battery:1,wire:1,switch:1,lamp:1,rope:1};

/* 线段记录：附带 AABB，供碰撞粗筛。整个线段表每帧只构建一次，所有子步共用
   （旧实现每个子步都重建一遍，240 次/秒的数组与对象分配）。 */
function segRecord(a,b,type,ref,mu,e,power,speed){
  return {a,b,type,ref,mu,e,power,speed,vn:(ref&&ref.svn)||0,dyn:!!(ref&&ref.motion),
    minX:a.x<b.x?a.x:b.x,maxX:a.x<b.x?b.x:a.x,
    minY:a.y<b.y?a.y:b.y,maxY:a.y<b.y?b.y:a.y};
}
function syncSegBox(s){
  const a=s.a,b=s.b;
  s.minX=a.x<b.x?a.x:b.x;s.maxX=a.x<b.x?b.x:a.x;
  s.minY=a.y<b.y?a.y:b.y;s.maxY=a.y<b.y?b.y:a.y;
  s.vn=(s.ref&&s.ref.svn)||0;
}
/* 电路：端点按 CIRC_SNAP 吸附成节点，并查集合并；
   电池两极落在同一连通块 = 闭合回路。每帧重算，不做增量。 */
function updateCircuit(dt){
  const parts=state.parts||[];
  const nodes=[],parent=[];
  const find=i=>{while(parent[i]!==i){parent[i]=parent[parent[i]];i=parent[i];}return i;};
  const union=(a,b)=>{a=find(a);b=find(b);if(a!==b)parent[b]=a;};
  const nodeFor=(x,y)=>{
    for(let i=0;i<nodes.length;i++){const n=nodes[i];
      if(Math.abs(n.x-x)<=CIRC_SNAP&&Math.abs(n.y-y)<=CIRC_SNAP)return i;}
    nodes.push({x,y});parent.push(nodes.length-1);return nodes.length-1;
  };
  for(const p of parts){
    /* 电池是电源不是导线：它的两极必须靠外部回路连通，否则自己把自己短接了 */
    const cond=p.type==='wire'||p.type==='lamp'||p.type==='door'||(p.type==='switch'&&p.closed);
    if(!cond)continue;
    union(nodeFor(p.a.x,p.a.y),nodeFor(p.b.x,p.b.y));
  }
  const hot=new Set();
  for(const p of parts){
    if(p.type!=='battery')continue;
    if(find(nodeFor(p.a.x,p.a.y))===find(nodeFor(p.b.x,p.b.y)))hot.add(find(nodeFor(p.a.x,p.a.y)));
  }
  for(const p of parts){
    if(p.type==='lamp'||p.type==='door'||p.type==='wire'){
      p.powered=hot.has(find(nodeFor(p.a.x,p.a.y)));
    }
  }
  refreshCircStatus();
  /* 门的开合与灯的亮度是有方向的补间：开门快、关门慢一点，读起来才像机械 */
  const k=dt>0?1-Math.exp(-9*dt):1;
  for(const p of parts){
    if(p.type==='door'){const t=p.powered?1:0;p.openT=(p.openT===undefined?t:p.openT)+(t-(p.openT===undefined?t:p.openT))*k;}
    if(p.type==='lamp'){const t=p.powered?1:0;p.litT=(p.litT===undefined?t:p.litT)+(t-(p.litT===undefined?t:p.litT))*k;}
  }
}
let _circTxt='';
function refreshCircStatus(){
  const box=document.getElementById('circStatus');if(!box)return;
  const parts=state.parts||[];
  const nB=parts.filter(p=>p.type==='battery').length;
  const wires=parts.filter(p=>p.type==='wire');
  const onW=wires.filter(p=>p.powered).length;
  const doors=parts.filter(p=>p.type==='door');
  const openD=doors.filter(p=>p.powered).length;
  const txt='<div><span class="k">电池</span><span class="v">'+nB+'</span></div>'+
    '<div><span class="k">导线通电</span><span class="v">'+onW+'/'+wires.length+'</span></div>'+
    '<div><span class="k">闸门</span><span class="'+(openD?'ok':'warn')+'">'+(doors.length?openD+'/'+doors.length+' 开':'—')+'</span></div>';
  if(txt!==_circTxt){_circTxt=txt;box.innerHTML=txt;}
}
function getSegments(){
  const lv=currentLevel(),out=[],parts=state.parts,st=state.settings;
  const tmu=lv.friction!==undefined?lv.friction:.30;
  for(let i=0;i<lv.terrain.length;i++){const t=lv.terrain[i];out.push(segRecord(t.a,t.b,'solid',null,tmu,0,0,0));}
  for(let i=0;i<parts.length;i++){
    const p=parts[i];
    if(NON_SOLID[p.type])continue;
    if(p.type==='door'&&p.powered)continue;      /* 通电的门让开 */
    const def=COMPONENTS[p.type];
    out.push(segRecord(p.a,p.b,p.type,p,def?def.mu:.3,def?def.e:0,p.k||st.springK,p.speed||st.beltSpeed));
  }
  out._dyn=out.filter(s=>s.dyn);
  return out;
}

function collide(ball,s,dt){
  /* 粗筛：球心落在 AABB 外扩一个半径之外时，到线段的距离必然 > r */
  if(ball.x<s.minX-ball.r||ball.x>s.maxX+ball.r||ball.y<s.minY-ball.r||ball.y>s.maxY+ball.r)return;
  const cp=closestOnSeg(ball.x,ball.y,s.a.x,s.a.y,s.b.x,s.b.y);
  let dx=ball.x-cp.x,dy=ball.y-cp.y,d2=dx*dx+dy*dy;
  if(d2>ball.r*ball.r)return;                 // 先比平方，命中才开方
  let d=Math.sqrt(d2);
  if(d<1e-4){const sx=s.b.x-s.a.x,sy=s.b.y-s.a.y,sl=Math.hypot(sx,sy)||1;dx=-sy/sl;dy=sx/sl;d=1e-4;}
  const nx=dx/d,ny=dy/d;const pen=ball.r-d;ball.x+=nx*pen;ball.y+=ny*pen;
  let vn=ball.vx*nx+ball.vy*ny;const tx=-ny,ty=nx;let vt=ball.vx*tx+ball.vy*ty;
  if(s.type==='spike')ball.stabbed=true;
  if(s.type==='spring'&&s.ref&&s.ref.cd<=0&&vn<-50){vn=s.power;s.ref.cd=.28;ball.vx=nx*vn+tx*vt;ball.vy=ny*vn+ty*vt;ball.contacts.push({nx,ny,tx,ty,N:s.power*ball.mass*12,fric:0,vt,vn,type:'spring',mu:0,label:'弹簧'});return;}
  const sVn=s.vn||0;                       /* 活塞等运动表面的法向速度 */
  const vrel=vn-sVn;
  /* 只有真正的撞击才震：静止接触的 vrel 接近 0，被阈值挡掉 */
  if(vrel<-120)addShake(Math.min(7,(Math.abs(vrel)-120)*.012),.10+Math.min(.2,Math.abs(vrel)*.0002));
  if(vrel<0){
    /* 恢复系数带阈值：低于 MIN_BOUNCE_V 直接吸收，避免静止时无休止微弹跳 */
    if(s.e>0&&vrel<-MIN_BOUNCE_V)vn=sVn-vrel*Math.max(s.e,ball.bounce*.5);
    else vn=sVn;
  }
  const N=G*ball.mass*Math.abs(ny);const aFric=s.mu*(N/ball.mass)*dt;
  const vt0=vt;
  if(s.type==='belt'){
    const dx2=s.b.x-s.a.x,dy2=s.b.y-s.a.y,dl=Math.hypot(dx2,dy2)||1;
    const bvt=(dx2/dl*s.speed)*tx+(dy2/dl*s.speed)*ty;const rel=vt-bvt;
    if(Math.abs(rel)<=aFric)vt=bvt;else vt-=Math.sign(rel)*aFric;
  }else{
    if(Math.abs(vt)<=aFric)vt=0;else vt-=Math.sign(vt)*aFric;
    /* 位置是在碰撞前积分的，这一步已经多走了 (vt-vt0)·dt 的切向位移。
       把摩擦冲量按"积分前生效"补回来，否则静止在斜面上会以 g·dt²·sinθ 缓慢蠕动。 */
    const dvt=vt-vt0;
    if(dvt!==0){ball.x+=tx*dvt*dt;ball.y+=ty*dvt*dt;}
  }
  ball.vx=nx*vn+tx*vt;ball.vy=ny*vn+ty*vt;
  const tl={ramp:'斜面',belt:'传送带',spring:'弹簧',wall:'挡板',bouncy:'弹板',lever:'杠杆'}[s.type]||'地面';
  /* fric 记录本步真实施加的摩擦力（静止支撑时为 0），与受力分析箭头一致 */
  const fricF=Math.abs(vt-vt0)*ball.mass/dt;
  ball.contacts.push({nx,ny,tx,ty,N,fric:fricF,vt,vn,type:s.type,mu:s.mu,label:tl});
}

/* ---- 力：单次遍历 state.parts 分发（旧实现是 5 个独立循环 + 每个子步重建线段表） ---- */
function applyPoleForce(ball,px,py,poleSign,ballMag,isFerro,magK,dt,poleName){
  const dx=ball.x-px,dy=ball.y-py,d2=dx*dx+dy*dy;
  if(d2>MAG_RANGE*MAG_RANGE||d2<4)return;
  const d=Math.sqrt(d2);
  let F=magK/(d2+MAG_C);if(isFerro)F*=1.6;
  const F_MAX=G*ball.mass*MAG_F_MAX_MULT;if(F>F_MAX)F=F_MAX;
  let dirSign;if(isFerro)dirSign=-1;else{const prod=poleSign*ballMag;dirSign=prod>0?1:-1;}
  const a=F/ball.mass,ux=dx/d,uy=dy/d;
  ball.vx+=dirSign*ux*a*dt;ball.vy+=dirSign*uy*a*dt;
  ball.emForces.push({x:px,y:py,fx:dirSign*ux*F,fy:dirSign*uy*F,magnitude:F,accel:a,type:'mag',label:'F磁',pole:poleName,poleSign,dist:d,isAttract:dirSign<0});
}
function applyEFieldForce(ball,p,dt){
  /* 返回小球是否处于该电场内 */
  const a=p.a,b=p.b;
  const dx=b.x-a.x,dy=b.y-a.y,len=Math.hypot(dx,dy)||1;
  const mode=p.efieldDir||'attract';
  const E=p.efield||state.settings.efield;
  const F=ball.charge*E;
  if(mode==='attract'){
    /* 单点吸引：以电场中心这一个点为引力源 */
    const cx=(a.x+b.x)/2,cy=(a.y+b.y)/2;
    const adx=cx-ball.x,ady=cy-ball.y,d2=adx*adx+ady*ady;
    if(d2>EFIELD_RANGE*EFIELD_RANGE||d2<16)return false;
    const d=Math.sqrt(d2),fx=adx/d,fy=ady/d;
    const F_MAX=G*ball.mass*4;
    let F_actual=ball.charge*E*EFIELD_K/(d2+EFIELD_C);   /* 带符号：负电荷被推开 */
    if(Math.abs(F_actual)>F_MAX)F_actual=Math.sign(F_actual)*F_MAX;
    ball.vx+=fx*(F_actual/ball.mass)*dt;ball.vy+=fy*(F_actual/ball.mass)*dt;
    ball.emForces.push({x:cx,y:cy,fx:fx*F_actual,fy:fy*F_actual,magnitude:Math.abs(F_actual),accel:Math.abs(F_actual/ball.mass),type:'efield',label:'F电',charge:ball.charge,dirMode:mode,dist:d});
    return true;
  }
  const ux=dx/len,uy=dy/len,nx=-uy,ny=ux;
  const px=ball.x-a.x,py=ball.y-a.y;
  const projX=px*ux+py*uy,projY=px*nx+py*ny;
  if(projX<-EFIELD_BUFFER||projX>len+EFIELD_BUFFER||Math.abs(projY)>EFIELD_HALF+EFIELD_BUFFER)return false;
  let fx=0,fy=0;
  if(mode==='push'){fx=ux;fy=uy;}
  else if(mode==='pull'){fx=-ux;fy=-uy;}
  else if(mode==='perp'){const sign=projY>=0?1:-1;fx=nx*sign;fy=ny*sign;}
  ball.vx+=fx*(F/ball.mass)*dt;ball.vy+=fy*(F/ball.mass)*dt;
  ball.emForces.push({x:ball.x,y:ball.y,fx:fx*F,fy:fy*F,magnitude:Math.abs(F),accel:Math.abs(F/ball.mass),type:'efield',label:'F电',charge:ball.charge,dirMode:mode});
  return true;
}
function applyFanForce(ball,p,dt){
  const cp=closestOnSeg(ball.x,ball.y,p.a.x,p.a.y,p.b.x,p.b.y);
  const d=dist(ball.x,ball.y,cp.x,cp.y);if(d>FAN_RANGE)return;
  const dx=p.b.x-p.a.x,dy=p.b.y-p.a.y,dl=Math.hypot(dx,dy)||1;
  let nx=-dy/dl,ny=dx/dl;
  const side=(ball.x-cp.x)*nx+(ball.y-cp.y)*ny;if(side<0){nx=-nx;ny=-ny;}
  const power=p.fanPower||state.settings.fanPower;const F=power*(1-d/FAN_RANGE);
  ball.vx+=nx*F*dt;ball.vy+=ny*F*dt;
  ball.emForces.push({x:cp.x,y:cp.y,fx:nx*F*ball.mass,fy:ny*F*ball.mass,magnitude:F*ball.mass,accel:F,type:'fan',label:'F风'});
}
function applyForces(ball,dt){
  const ballMag=ball.mag,charge=ball.charge;
  const isFerro=ballMag!==0&&Math.abs(ballMag)===2;
  const st=state.settings,parts=state.parts;
  let inEField=false;
  for(let i=0;i<parts.length;i++){
    const p=parts[i];
    switch(p.type){
      case 'magnet':
        if(ballMag!==0){const mk=p.magK||st.magK;
          applyPoleForce(ball,p.a.x,p.a.y,+1,ballMag,isFerro,mk,dt,'N');
          applyPoleForce(ball,p.b.x,p.b.y,-1,ballMag,isFerro,mk,dt,'S');}
        break;
      case 'coil':
        if(ballMag!==0&&p.active){const mk=p.magK||st.magK;
          applyPoleForce(ball,p.a.x,p.a.y,+1,ballMag,isFerro,mk,dt,'N');
          applyPoleForce(ball,p.b.x,p.b.y,-1,ballMag,isFerro,mk,dt,'S');}
        break;
      case 'efield':
        if(charge!==0&&applyEFieldForce(ball,p,dt))inEField=true;
        break;
      case 'fan': applyFanForce(ball,p,dt);break;
    }
  }
  ball.inEField=inEField;
}

/* ============ 方块刚体 ============
   简化模型：方块只平移、不翻转（没有角动量）。碰撞按四个角点对线段做，
   每个角点独立做位置修正 + 法向冲量 + 该方块自己的摩擦。
   这样"物块在斜面上是否下滑"完全由 tanθ 与 μ 决定，和课本一致。
   状态里的 state.bodies 直接引用关卡的 lv.bodies：
   编辑时拖动就是改关卡数据，运行时改动一律由 resetBodies() 从 (ox,oy) 还原。 */
const BODY_DEFAULT={w:44,h:44,mu:.35,angle:0};
function bodyName(i){return '物体 '+String.fromCharCode(65+(i%26));}
function bodySyncOrigin(b){b.ox=b.x;b.oy=b.y;}
/* 物体 = 圆形或方形的刚体，材质决定质量 / 电荷 / 磁性 / 弹性。
   没有主角：所有物体地位相同，任何一个进终点都算通关。 */
function bodyShape(b){return b&&b.shape==='circle'?'circle':'box';}
function refreshBodyDims(b){
  const mat=BALL_MATERIALS[b.material]||BALL_MATERIALS.plastic;
  b.charge=mat.charge;b.mag=mat.mag;b.bounce=mat.bounce;
  if(bodyShape(b)==='circle'){
    const sz=BALL_SIZES[b.size]||BALL_SIZES.medium;
    b.r=sz.r;b.mass=mat.mass*sz.massMul;
  }else{
    if(typeof b.w!=='number')b.w=BODY_DEFAULT.w;
    if(typeof b.h!=='number')b.h=b.w;
    b.mass=mat.mass*((b.w*b.h)/1936);
    b.r=Math.max(b.w,b.h)/2;
  }
  return b;
}
function bodyMass(b){return b&&b.mass>0?b.mass:refreshBodyDims(b).mass;}
function bodyNorm(b){
  if(b.shape!=='circle')b.shape='box';
  if(!b.material)b.material='plastic';
  if(bodyShape(b)==='circle'){if(!b.size)b.size='medium';}
  else{
    if(typeof b.w!=='number')b.w=BODY_DEFAULT.w;
    if(typeof b.h!=='number')b.h=b.w;
    if(b.angle==null)b.angle=0;
  }
  if(b.mu==null)b.mu=BODY_DEFAULT.mu;
  if(b.ox==null)b.ox=b.x;
  if(b.oy==null)b.oy=b.y;
  if(!b.contacts)b.contacts=[];
  if(!b.emForces)b.emForces=[];
  if(!b.trail)b.trail=[];
  if(typeof b.vx!=='number')b.vx=0;
  if(typeof b.vy!=='number')b.vy=0;
  refreshBodyDims(b);
  return b;
}
function syncBodiesFromLevel(){
  const lv=currentLevel();
  if(!Array.isArray(lv.bodies))lv.bodies=[];
  state.bodies=lv.bodies.map(bodyNorm);
}
/* 关卡至少要有一个物体，否则没东西可跑；没有就用关卡的小球配置在起点造一个 */
function ensureBodies(){
  const lv=currentLevel();
  if(!Array.isArray(lv.bodies))lv.bodies=[];
  if(!lv.bodies.length){
    const db=lv.defaultBall||{};
    lv.bodies.push({shape:'circle',material:db.material||'plastic',size:db.size||'medium',mu:0,
      x:lv.start.x,y:lv.start.y,ox:lv.start.x,oy:lv.start.y});
  }
  return lv.bodies.map(bodyNorm);
}
function resetBodies(){
  const lv=currentLevel();
  ensureBodies();
  syncBodiesFromLevel();
  state.bodies.forEach(function(b){
    b.x=b.ox;b.y=b.oy;b.vx=0;b.vy=0;b.onGround=false;b.gnx=0;b.gny=0;b.touching=0;
    b.contacts.length=0;b.emForces.length=0;b.trail.length=0;b.stabbed=false;b.inEField=false;
  });
  if(state.selBody&&state.bodies.indexOf(state.selBody)<0)state.selBody=null;
}
function boxCorners(b){
  const hw=b.w/2,hh=b.h/2,a=b.angle||0,ca=Math.cos(a),sa=Math.sin(a);
  return [[-hw,-hh],[hw,-hh],[hw,hh],[-hw,hh]].map(function(p){
    return {x:b.x+p[0]*ca-p[1]*sa,y:b.y+p[0]*sa+p[1]*ca};
  });
}
function segSignedAt(p,s){
  const dx=s.b.x-s.a.x,dy=s.b.y-s.a.y,L2=dx*dx+dy*dy;if(L2<1e-6)return null;
  const t=((p.x-s.a.x)*dx+(p.y-s.a.y)*dy)/L2;
  if(t<0||t>1)return null;
  const L=Math.sqrt(L2),nx=-dy/L,ny=dx/L;
  const px=s.a.x+dx*t,py=s.a.y+dy*t;
  return {sd:(p.x-px)*nx+(p.y-py)*ny,nx,ny};
}
/* 接触记录：这一步每个物体最后碰到的那个面（法线 + 表面切向速度）。
   摩擦在所有角点处理完之后统一施加一次——按角点各加一次会变成 2~4 倍的 μg。 */
function bodyContact(b,gnx,gny,svx,svy){
  b.gnx=gnx;b.gny=gny;b.svx=svx||0;b.svy=svy||0;b.onGround=true;b.touching=(b.touching||0)+1;
}
function collideBodySeg(b,s,dt){
  const center=segSignedAt(b,s);
  if(!center)return;                       /* 方块中心不在线段跨度内 */
  const cs=boxCorners(b);
  const cdir=center.sd>0?-1:1;             /* 从表面指向物体那一侧（用中心定，稳定） */
  for(let i=0;i<4;i++){
    const c=cs[i];
    const r=segSignedAt(c,s);
    if(!r)continue;
    const pen=Math.abs(r.sd);
    const sameSide=(r.sd>=0)===(center.sd>=0);
    const gnx=-r.nx*cdir,gny=-r.ny*cdir;
    let svx=0,svy=0;
    if(s.type==='belt'&&s.ref){
      const dx=s.b.x-s.a.x,dy=s.b.y-s.a.y,dl=Math.hypot(dx,dy)||1;
      svx=dx/dl*(s.speed||0);svy=dy/dl*(s.speed||0);   /* 表面速度是矢量，切向分量由各自基去投影 */
    }
    if(sameSide){
      /* 同侧但贴得很近（≤2px）：算"贴着"。只记接触面，不做位置修正。
         传送带常常和地面画在同一条线上，没有这一条物体会一直踩在地面上、永远吃不到带速。 */
      if(pen>2)continue;
      bodyContact(b,gnx,gny,svx,svy);
      continue;
    }
    if(pen>14)continue;                    /* 太深：不是这一步穿进去的 */
    b.x-=r.nx*r.sd;b.y-=r.ny*r.sd;         /* 沿法线推回表面，sd 符号自动定方向 */
    const vn=b.vx*r.nx+b.vy*r.ny;
    if(vn*cdir>0){b.vx-=vn*r.nx;b.vy-=vn*r.ny;}   /* 只取消"往里钻"的那部分速度 */
    bodyContact(b,gnx,gny,svx,svy);
  }
}
/* 单个物体、单次摩擦：把切向速度往"表面速度"拉，最多 μg·dt。
   平地/斜面表面速度为 0（就是普通摩擦）；传送带表面速度是带速，所以物体会被带走。 */
function applyBodyFriction(b,dt){
  if(!b.onGround||(!b.gnx&&!b.gny))return;
  const mu=(b.mu==null?BODY_DEFAULT.mu:b.mu);
  const tx=-b.gny,ty=b.gnx;                 /* 切向 */
  const vt=b.vx*tx+b.vy*ty;
  const svt=(b.svx||0)*tx+(b.svy||0)*ty;
  const aFric=mu*G*dt;
  const rel=vt-svt;
  const nvt=Math.abs(rel)<=aFric?svt:vt-Math.sign(rel)*aFric;
  b.vx+=(nvt-vt)*tx;b.vy+=(nvt-vt)*ty;
}
/* 支撑面探测：不依赖碰撞求解器"这一帧有没有接触"（它会一步接触一步悬空地抖），
   而是几何地找"贴着脚下"的那条线段，返回向外法线。 */
function supportFromEdge(b,cs,s,best){
  const cen=segSignedAt(b,s);
  if(!cen)return best;                        /* 方块中心不在这条边的跨度内 */
  const dx=s.b.x-s.a.x,dy=s.b.y-s.a.y,L=Math.hypot(dx,dy)||1;
  let nx=-dy/L,ny=dx/L;
  if(cen.sd<0){nx=-nx;ny=-ny;}                /* 法线指向方块所在的那一侧 */
  if(ny>-0.2)return best;                     /* 只认从下往上的支撑，侧墙不算 */
  for(let k=0;k<4;k++){
    const c=cs[k];
    const cp=closestOnSeg(c.x,c.y,s.a.x,s.a.y,s.b.x,s.b.y);
    const d=Math.hypot(c.x-cp.x,c.y-cp.y);
    if(d>2)continue;
    if(!best||d<best.pen)best={pen:d,nx:nx,ny:ny};
  }
  return best;
}
function bodySupport(b,segs){
  const cs=boxCorners(b);
  let best=null;
  const list=segs||getSegments();
  for(let i=0;i<list.length;i++)best=supportFromEdge(b,cs,list[i],best);
  /* 别的方块顶面也算支撑面：叠在一起时上面那块不该被当成"悬空" */
  const others=state.bodies||[];
  for(let i=0;i<others.length;i++){
    const o=others[i];
    if(o===b||bodyShape(o)!=='box')continue;      /* 圆形没有"边"，不能当支撑面 */
    const oc=boxCorners(o);
    for(let k=0;k<4;k++)best=supportFromEdge(b,cs,{a:oc[k],b:oc[(k+1)%4]},best);
  }
  return best;
}
/* 单块受力（重力分解模型）：
   由支撑面法线算出倾角 θ，N = mg·cosθ，f ≤ μN，
   切向加速度由 g·sinθ 与摩擦竞争得出——"物块会不会下滑"和课本一致。
   注意：这是重力+支撑的静力分析，球和绳的额外推挤不并入（球几乎无质量、绳只在该块被拴上时才拉）。 */
function bodyStatics(b,segs){
  const mu=(b.mu==null?BODY_DEFAULT.mu:b.mu);
  const mg=G*bodyMass(b);
  if(bodyShape(b)==='circle'){
    /* 圆形物体没有"四角贴面"的重力分解，直接用这一步的接触冲量估算 N / f */
    let N=0,f=0;
    const cs=b.contacts||[];
    for(let i=0;i<cs.length;i++){N+=cs[i].N;f+=cs[i].fric;}
    return {circle:true,air:N<=0,mg:mg,N:N,f:f,a:0,net:0,theta:0,tanT:0,mu:mu,vt:0,slide:false,tx:0,ty:1,gt:0,nx:0,ny:-1};
  }
  const sup=bodySupport(b,segs);
  if(!sup||!isFinite(sup.nx)||!isFinite(sup.ny)){
    return {air:true,mg:mg,N:0,f:0,a:G,net:mg,theta:0,tanT:0,mu:mu,vt:0,slide:true,tx:0,ty:1,gt:G};
  }
  const nx=sup.nx,ny=sup.ny;
  const cosT=clamp(-ny,-1,1);
  const sinT=Math.abs(nx);
  const theta=Math.acos(cosT)*180/Math.PI;
  const tanT=sinT/Math.max(cosT,1e-6);
  const N=mg*cosT;
  const tx=ny,ty=-nx;                          /* 切向基：与法线垂直 */
  const gt=mg*ty;                              /* 重力在切向的分量（带符号） */
  const fmax=mu*N;
  const m=bodyMass(b);
  const vt=b.vx*tx+b.vy*ty;                    /* 切向速度 */
  const svt=(b.svx||0)*tx+(b.svy||0)*ty;       /* 表面速度在同一组切向基上的分量 */
  const rel=vt-svt;                            /* 真正决定摩擦的是"相对表面"的速度 */
  let f=0,a=0;
  if(Math.abs(rel)>6){                         /* 相对滑动：动摩擦，方向与相对速度相反 */
    f=fmax;a=(gt-Math.sign(rel)*fmax)/m;
  }else if(Math.abs(gt)<=fmax){                /* 静摩擦顶得住：相对静止 */
    f=Math.abs(gt);a=0;
  }else{                                       /* 超过最大静摩擦：开始下滑 */
    f=fmax;a=(gt-Math.sign(gt)*fmax)/m;
  }
  return {air:false,mg:mg,N:N,f:f,a:Math.abs(a),net:Math.abs(a),theta:theta,tanT:tanT,mu:mu,vt:vt,svt:svt,slide:Math.abs(a)>1,tx:tx,ty:ty,gt:gt,nx:nx,ny:ny};
}
/* 每个方块的一句策略 */
function bodyAdvice(b,st){
  const mu=st.mu;
  if(!st.air&&Math.abs(st.svt||0)>1){
    const rel=(st.vt||0)-(st.svt||0);
    if(Math.abs(rel)<6)return `被传送带带着走：带速 ${st.svt.toFixed(0)}，物体和带面相对静止，摩擦力为 0。<br>想让它在带上打滑，把 μ 调小。`;
    return `在传送带上打滑：带速 ${st.svt.toFixed(0)}，物体 ${st.vt.toFixed(0)}，相对速度 ${rel.toFixed(0)}，动摩擦 f=${st.f.toFixed(0)} 正把它往带速上拽。`;
  }
  if(st.circle)return '圆形物体：N / f 来自这一步的接触冲量；滚动时摩擦做功，停下靠的是地面摩擦与形变损耗。';
  if(st.air)return '悬空：没有支撑面，只受重力，a = g = '+G+'，做抛体运动。';
  if(st.slide&&st.tanT<=1e-3)return `水平面上滑行：没有下滑力，静摩擦用不上，动摩擦 f=μN=${st.f.toFixed(0)} 让它减速，|a| = μg = ${st.a.toFixed(0)}。`;
  if(st.slide)return `正在下滑：a = g(sinθ − μcosθ) = ${st.a.toFixed(0)}。<br>想让它停住：把 μ 提到 ${st.tanT.toFixed(2)} 以上，或把倾角压到 ${(Math.atan(mu)*180/Math.PI).toFixed(1)}° 以下。`;
  if(st.tanT<=1e-3)return '水平面上：倾角 0°，重力没有切向分量，静摩擦为 0，方块保持静止。';
  if(mu>=st.tanT)return `摩擦足够：μ=${mu.toFixed(2)} ≥ tanθ=${st.tanT.toFixed(2)}（临界值），方块静止。<br>想让它滑下来：把 μ 调到 ${st.tanT.toFixed(2)} 以下，或把倾斜面调陡。`;
  return '即将开始下滑：静摩擦刚好顶住，再加一点倾角就会动。';
}
function stepBodies(dt,segs){
  const list=state.bodies;if(!list||!list.length)return;
  /* 1) 每个物体都算力（电磁/风/引力）→ 加重力 → 积分。圆形和方形走同一条路 */
  for(let i=0;i<list.length;i++){
    const b=list[i];
    b.onGround=false;b.gnx=0;b.gny=0;b.svx=0;b.svy=0;b.touching=0;
    applyForces(b,dt);
    b.vy+=G*dt;
    const sp=Math.hypot(b.vx,b.vy);
    if(sp>MAX_SPEED){const k=MAX_SPEED/sp;b.vx*=k;b.vy*=k;}
    b.x+=b.vx*dt;b.y+=b.vy*dt;
  }
  /* 2) 与场景线段：圆形按圆心距离，方形按四角 */
  for(let i=0;i<list.length;i++){
    const b=list[i];
    if(bodyShape(b)==='circle'){for(let j=0;j<segs.length;j++)collide(b,segs[j],dt);}
    else{
      for(let j=0;j<segs.length;j++)collideBodySeg(b,segs[j],dt);
      applyBodyFriction(b,dt);              /* 摩擦只算一次，避免按角点翻倍 */
    }
    if(b.onGround)b.vx*=0.999;
    if(b.y>H+200){b.vx=0;b.vy=0;b.y=H+200;}
  }
}
/* 圆 vs 圆：位置按逆质量分，冲量 e=0 */
function collideCircleCircle(A,B,dt){
  const dx=B.x-A.x,dy=B.y-A.y;
  const d=Math.hypot(dx,dy)||1e-4,pen=A.r+B.r-d;
  if(pen<=0)return;
  const nx=dx/d,ny=dy/d;
  const w1=1/(A.mass||1),w2=1/(B.mass||1),sum=w1+w2;
  A.x-=nx*pen*w1/sum;A.y-=ny*pen*w1/sum;
  B.x+=nx*pen*w2/sum;B.y+=ny*pen*w2/sum;
  const rvx=B.vx-A.vx,rvy=B.vy-A.vy;
  const vn=rvx*nx+rvy*ny;
  if(vn<0){
    const imp=-vn/sum;
    A.vx-=nx*imp*w1;A.vy-=ny*imp*w1;
    B.vx+=nx*imp*w2;B.vy+=ny*imp*w2;
    A.contacts.push({nx:-nx,ny:-ny,tx:ny,ty:-nx,N:imp/(dt||DT),fric:0,vt:0,vn:0,type:'body',mu:0,label:'物体'});
  }
}
/* 任意两个物体之间：按形状分派 */
function collidePairs(dt){
  const list=state.bodies;
  for(let i=0;i<list.length;i++)for(let j=i+1;j<list.length;j++){
    const A=list[i],B=list[j],sa=bodyShape(A)==='circle',sb=bodyShape(B)==='circle';
    if(sa&&sb)collideCircleCircle(A,B,dt);
    else if(sa)collideBallBody(A,B,dt);
    else if(sb)collideBallBody(B,A,dt);
    else collideBoxBox(A,B);
  }
}
/* 小球 vs 方块：两边都是动态刚体，冲量与位置修正按质量分配。
   小球和方块是同一量级的东西（44×44 的方块质量 ≈ 1，和塑料中球相当），
   所以球能推动方块、方块也能把球顶开；方块只平移不转，接触点的相对速度就是两者速度差。 */
function bodyMass(b){return Math.max(0.25,(b.w||44)*(b.h||44)/1936);}   /* 44×44 = 1 */
function collideBallBody(ball,b,dt){
  const hw=b.w/2,hh=b.h/2,a=b.angle||0;
  const ca=Math.cos(-a),sa=Math.sin(-a);
  const rx=ball.x-b.x,ry=ball.y-b.y;
  const lx=rx*ca-ry*sa,ly=rx*sa+ry*ca;
  const cx=clamp(lx,-hw,hw),cy=clamp(ly,-hh,hh);
  const dx=lx-cx,dy=ly-cy,d2=dx*dx+dy*dy;
  if(d2>ball.r*ball.r)return;
  const d=Math.sqrt(d2);
  let nx,ny;
  if(d<1e-4){
    const ox=hw-Math.abs(lx),oy=hh-Math.abs(ly);
    if(ox<oy){nx=Math.sign(lx)||1;ny=0;}else{nx=0;ny=Math.sign(ly)||1;}
  }else{nx=dx/d;ny=dy/d;}
  const wx=nx*Math.cos(a)-ny*Math.sin(a),wy=nx*Math.sin(a)+ny*Math.cos(a);
  const pen=ball.r-d;
  const m1=ball.mass||1,m2=bodyMass(b);
  const w1=1/m1,w2=1/m2,sum=w1+w2;
  const mu=(b.mu==null?BODY_DEFAULT.mu:b.mu);
  const tx=-wy,ty=wx;
  /* 1) 先按逆质量把重叠推开：谁轻谁让得多 */
  ball.x+=wx*pen*w1/sum;ball.y+=wy*pen*w1/sum;
  b.x-=wx*pen*w2/sum;b.y-=wy*pen*w2/sum;
  /* 2) 相对速度 → 法向冲量（带恢复系数）+ 切向摩擦冲量 */
  const bvx=b.vx||0,bvy=b.vy||0;
  const rvx=ball.vx-bvx,rvy=ball.vy-bvy;
  const vn=rvx*wx+rvy*wy;
  if(vn<0){
    const e=(vn<-MIN_BOUNCE_V)?Math.max(0,ball.bounce)*.8:0;  /* 慢速接触不弹，免得静止时抖 */
    const j=-(1+e)*vn/sum;
    ball.vx+=wx*j*w1;ball.vy+=wy*j*w1;
    b.vx=bvx-wx*j*w2;b.vy=bvy-wy*j*w2;
    let jt=-(rvx*tx+rvy*ty)/sum;
    const maxJ=mu*j;                       /* 库仑摩擦：切向冲量不超过 μ·法向冲量 */
    if(jt>maxJ)jt=maxJ;else if(jt<-maxJ)jt=-maxJ;
    ball.vx+=tx*jt*w1;ball.vy+=ty*jt*w1;
    b.vx-=tx*jt*w2;b.vy-=ty*jt*w2;
    ball.contacts.push({nx:wx,ny:wy,tx,ty,N:j/(dt||DT),fric:Math.abs(jt)/(dt||DT),vt:rvx*tx+rvy*ty,vn,type:'box',mu,label:'方块'});
  }else{
    ball.contacts.push({nx:wx,ny:wy,tx,ty,N:0,fric:0,vt:rvx*tx+rvy*ty,vn,type:'box',mu,label:'方块'});
  }
}
/* 方块 vs 方块：两个矩形做 SAT（4 条轴），取最小重叠轴分离。
   只平移不转，所以轴是固定的；冲量同样按逆质量分配，方块之间不弹（e=0）。 */
function boxAxes(b){
  const a=b.angle||0,c=Math.cos(a),s=Math.sin(a);
  return [{x:c,y:s},{x:-s,y:c}];
}
function boxProj(b,ax){
  const hw=b.w/2,hh=b.h/2,a=b.angle||0,c=Math.cos(a),s=Math.sin(a);
  const e=Math.abs(ax.x*c+ax.y*s)*hw+Math.abs(-ax.x*s+ax.y*c)*hh;
  const d=b.x*ax.x+b.y*ax.y;
  return [d-e,d+e];
}
function collideBoxBox(A,B){
  const axes=boxAxes(A).concat(boxAxes(B));
  let best=null;
  for(let k=0;k<4;k++){
    const ax=axes[k];
    const pa=boxProj(A,ax),pb=boxProj(B,ax);
    const ov=Math.min(pa[1],pb[1])-Math.max(pa[0],pb[0]);
    if(ov<=0){best=null;break;}
    if(!best||ov<best.ov)best={ov:ov,nx:ax.x,ny:ax.y};
  }
  if(!best)return;
  let nx=best.nx,ny=best.ny;
  if((A.x-B.x)*nx+(A.y-B.y)*ny<0){nx=-nx;ny=-ny;}   /* 法线从 B 指向 A */
  const m1=bodyMass(A),m2=bodyMass(B);
  const w1=1/m1,w2=1/m2,sum=w1+w2,pen=best.ov;
  A.x+=nx*pen*w1/sum;A.y+=ny*pen*w1/sum;
  B.x-=nx*pen*w2/sum;B.y-=ny*pen*w2/sum;
  const rvx=(A.vx||0)-(B.vx||0),rvy=(A.vy||0)-(B.vy||0);
  const vn=rvx*nx+rvy*ny;
  if(vn<0){
    const imp=-vn/sum;
    A.vx=(A.vx||0)+nx*imp*w1;A.vy=(A.vy||0)+ny*imp*w1;
    B.vx=(B.vx||0)-nx*imp*w2;B.vy=(B.vy||0)-ny*imp*w2;
    const tx=-ny,ty=nx;
    let jt=-(rvx*tx+rvy*ty)/sum;
    const mu=Math.min(A.mu==null?BODY_DEFAULT.mu:A.mu,B.mu==null?BODY_DEFAULT.mu:B.mu);
    const maxJ=mu*imp;
    if(jt>maxJ)jt=maxJ;else if(jt<-maxJ)jt=-maxJ;
    A.vx+=tx*jt*w1;A.vy+=ty*jt*w1;
    B.vx-=tx*jt*w2;B.vy-=ty*jt*w2;
  }
}

/* 轻绳 = 距离约束。两端各吸附到一个"锚"：小球 / 方块 / 固定点。
   绳子绷紧（实际距离 > 绳长）时，按质量把两端拉回，并消掉相互分离的速度。
   吸附结果缓存在 p._a / p._b，避免运行时来回跳。 */
function ropeAnchorAt(pt){
  const list=state.bodies||[];
  let best=null,bestD=1e9;
  for(let i=0;i<list.length;i++){
    const b=list[i];
    const reach=(bodyShape(b)==='circle'?b.r:Math.max(b.w||30,b.h||30)/2)+26;
    const d=Math.hypot(b.x-pt.x,b.y-pt.y);
    if(d<reach&&d<bestD){best=b;bestD=d;}
  }
  if(best){
    return {kind:'body',
      get:function(){return [best.x,best.y];},
      shift:function(dx,dy){best.x+=dx;best.y+=dy;},
      vel:function(){return [best.vx||0,best.vy||0];},
      addVel:function(dx,dy){best.vx=(best.vx||0)+dx;best.vy=(best.vy||0)+dy;},
      w:1/(best.mass||1)};
  }
  return {kind:'point',
    get:function(){return [pt.x,pt.y];},
    shift:function(){},vel:function(){return [0,0];},addVel:function(){},w:0};
}
function ropeEnds(p){
  if(!p._a)p._a=ropeAnchorAt(p.a);
  if(!p._b)p._b=ropeAnchorAt(p.b);
  return [p._a,p._b];
}
function ropeConstraint(p){
  const L=Math.hypot(p.b.x-p.a.x,p.b.y-p.a.y)||1;
  const ends=ropeEnds(p);
  const A=ends[0],B=ends[1];
  if(A.kind==='point'&&B.kind==='point')return;      /* 两端都没接东西：只是装饰 */
  const a=A.get(),b=B.get();
  const dx=b[0]-a[0],dy=b[1]-a[1];
  const d=Math.hypot(dx,dy)||1;
  if(d<=L)return;                                     /* 松弛 */
  const nx=dx/d,ny=dy/d,pen=d-L;
  const sum=(A.w+B.w)||1;
  A.shift(nx*pen*A.w/sum,ny*pen*A.w/sum);
  B.shift(-nx*pen*B.w/sum,-ny*pen*B.w/sum);
  const va=A.vel(),vb=B.vel();
  const rel=(vb[0]-va[0])*nx+(vb[1]-va[1])*ny;
  if(rel>0){                                          /* 只消掉相互远离的速度 */
    const imp=rel/sum;
    A.addVel(nx*imp*A.w,ny*imp*A.w);
    B.addVel(-nx*imp*B.w,-ny*imp*B.w);
  }
  p.taut=true;
}
function physicsStep(dt,segs){
  const parts=state.parts,bodies=state.bodies;
  if(!bodies.length)return;
  for(let i=0;i<bodies.length;i++){bodies[i].contacts.length=0;bodies[i].emForces.length=0;}
  for(let i=0;i<parts.length;i++){const p=parts[i];if(p.cd>0)p.cd-=dt;}
  const sg=segs||getSegments();
  if(sg._dyn&&sg._dyn.length){
    for(let i=0;i<sg._dyn.length;i++){const s=sg._dyn[i];advancePart(s.ref,dt);syncSegBox(s);}
  }
  stepBodies(dt,sg);
  collidePairs(dt);
  for(let i=0;i<parts.length;i++){if(parts[i].type==='rope')ropeConstraint(parts[i]);}
  /* 每个物体各记各的拖尾 */
  if(state.settings.showTrail){
    for(let i=0;i<bodies.length;i++){
      const b=bodies[i],tr=b.trail,last=tr[tr.length-1];
      if(!last||dist(last.x,last.y,b.x,b.y)>6){tr.push({x:b.x,y:b.y,t:state.elapsed});if(tr.length>160)tr.shift();}
      while(tr.length&&state.elapsed-tr[0].t>TRAIL_MAX_AGE)tr.shift();
    }
  }else{
    for(let i=0;i<bodies.length;i++)if(bodies[i].trail.length)bodies[i].trail.length=0;
  }
}

let _circLast=0;
let _toastTimer=0;
function toast(msg,ms){
  const el=$('alertToast');if(!el)return;
  el.textContent=msg;el.classList.add('show');
  clearTimeout(_toastTimer);_toastTimer=setTimeout(()=>el.classList.remove('show'),ms||2600);
}

/* ============ 绘制辅助 ============ */
/* 标签避让：本帧已经占用的标签矩形，后画的标签会找空位，找不到就画在原位 */
const _lblBoxes=[];
function resetLabelBoxes(){_lblBoxes.length=0;}
function _boxFree(r){for(let i=0;i<_lblBoxes.length;i++){const b=_lblBoxes[i];if(r.x<b.x+b.w&&r.x+r.w>b.x&&r.y<b.y+b.h&&r.y+r.h>b.y)return false;}return true;}
function placeChip(cx,cy,w,h,fixed){
  const tries=fixed?[[0,0]]:[[0,0],[0,-17],[0,17],[0,-34],[0,34],[-26,0],[26,0],[-26,-17],[26,-17],[-26,17],[26,17],[-44,0],[44,0]];
  for(let i=0;i<tries.length;i++){
    const x=clamp(cx+tries[i][0]-w/2,4,W-w-4),y=clamp(cy+tries[i][1]-h/2,4,H-h-4),r={x,y,w,h};
    if(_boxFree(r)){_lblBoxes.push(r);return r;}
  }
  const x=clamp(cx-w/2,4,W-w-4),y=clamp(cy-h/2,4,H-h-4),r={x,y,w,h};_lblBoxes.push(r);return r;
}
function drawLabel(x,y,text,color){
  ctx.save();ctx.font='bold 11px '+bodyFont();
  const w=ctx.measureText(text).width+14,h=18;
  const r=placeChip(x,y,w,h,true);
  x=r.x+w/2;y=r.y+h/2;
  ctx.shadowColor='rgba(163,177,198,.55)';ctx.shadowBlur=4;ctx.shadowOffsetX=2;ctx.shadowOffsetY=2;
  ctx.fillStyle=C.bg;roundRectPath(x-w/2,y-h/2,w,h,9);ctx.fill();
  ctx.shadowColor='transparent';ctx.shadowBlur=0;ctx.shadowOffsetX=0;ctx.shadowOffsetY=0;
  ctx.fillStyle=color;ctx.textAlign='center';ctx.textBaseline='middle';ctx.fillText(text,x,y+.5);
  ctx.restore();
}
function drawArrow(x1,y1,x2,y2,color,label,value){
  const dx=x2-x1,dy=y2-y1,len=Math.hypot(dx,dy);if(len<4)return;
  const ux=dx/len,uy=dy/len,headLen=Math.min(9,len*.5);
  ctx.save();ctx.shadowColor='rgba(163,177,198,.35)';ctx.shadowBlur=3;ctx.shadowOffsetY=1;
  ctx.strokeStyle=color;ctx.fillStyle=color;ctx.lineWidth=2.6;ctx.lineCap='round';
  ctx.beginPath();ctx.moveTo(x1,y1);ctx.lineTo(x2-ux*headLen,y2-uy*headLen);ctx.stroke();
  ctx.beginPath();ctx.moveTo(x2,y2);ctx.lineTo(x2-ux*headLen-uy*headLen*.5,y2-uy*headLen+ux*headLen*.5);ctx.lineTo(x2-ux*headLen+uy*headLen*.5,y2-uy*headLen-ux*headLen*.5);ctx.closePath();ctx.fill();
  ctx.restore();
  if(label){
    ctx.save();ctx.font='bold 10px '+bodyFont();ctx.textAlign='center';ctx.textBaseline='middle';
    const txt=value!==undefined?`${label}=${Math.round(value)}`:label;
    const tw=ctx.measureText(txt).width+8,th=14;
    const r=placeChip(x2+ux*LABEL_OFFSET,y2+uy*LABEL_OFFSET,tw,th);
    const tx=r.x+tw/2,ty=r.y+th/2;
    ctx.fillStyle='rgba(232,236,243,.94)';roundRectPath(r.x,r.y,tw,th,4);ctx.fill();
    ctx.fillStyle=color;ctx.fillText(txt,tx,ty);ctx.restore();
  }
}

/* ============ 场景 ============ */
function drawGrid(g){
  g=g||ctx;
  g.fillStyle=C.bg;g.fillRect(0,0,W,H);
  g.strokeStyle=C.grid;g.lineWidth=1;g.beginPath();
  for(let x=0;x<=W;x+=40){g.moveTo(x,0);g.lineTo(x,H);}for(let y=0;y<=H;y+=40){g.moveTo(0,y);g.lineTo(W,y);}g.stroke();
  g.strokeStyle=C.gridBold;g.beginPath();
  for(let x=0;x<=W;x+=200){g.moveTo(x,0);g.lineTo(x,H);}for(let y=0;y<=H;y+=200){g.moveTo(0,y);g.lineTo(W,y);}g.stroke();
}
function drawTerrain(g){
  g=g||ctx;
  const lv=currentLevel();g.lineCap='round';
  g.save();g.shadowColor='rgba(163,177,198,.7)';g.shadowBlur=8;g.shadowOffsetY=5;
  for(const t of lv.terrain){g.strokeStyle=C.bg;g.lineWidth=18;g.beginPath();g.moveTo(t.a.x,t.a.y);g.lineTo(t.b.x,t.b.y);g.stroke();}
  g.restore();
  for(const t of lv.terrain){
    g.strokeStyle=C.terrain;g.lineWidth=16;g.beginPath();g.moveTo(t.a.x,t.a.y);g.lineTo(t.b.x,t.b.y);g.stroke();
    g.strokeStyle=C.terrainHi;g.lineWidth=4;g.beginPath();g.moveTo(t.a.x,t.a.y-4);g.lineTo(t.b.x,t.b.y-4);g.stroke();
    g.strokeStyle=C.terrainLo;g.lineWidth=3;g.beginPath();g.moveTo(t.a.x,t.a.y+6);g.lineTo(t.b.x,t.b.y+6);g.stroke();
  }
}
/* ---- 静态图层缓存：网格每帧都一样，地形只在编辑时变 ----
   每帧铺一遍 960×600 的线和阴影是纯浪费，缓存成离屏画布后只剩一次 drawImage。 */
const _gridH={c:null,key:''},_terrH={c:null,key:''};
function ensureLayer(holder,key,draw){
  let c=holder.c;
  const w=cv.width||W,h=cv.height||H;
  if(!c){try{c=document.createElement('canvas');}catch(e){return null;}holder.c=c;}
  if(c.width!==w||c.height!==h){c.width=w;c.height=h;holder.key='';}
  if(holder.key===key)return c;
  const g=c.getContext&&c.getContext('2d');if(!g)return null;
  g.setTransform(w/W,0,0,w/W,0,0);
  g.clearRect(0,0,W,H);
  draw(g);
  holder.key=key;
  return c;
}
function gridLayer(){return ensureLayer(_gridH,'g'+cv.width+'x'+cv.height,drawGrid);}
function terrainLayer(){
  const lv=currentLevel();
  let key='t'+cv.width+'x'+cv.height;
  for(let i=0;i<lv.terrain.length;i++){const t=lv.terrain[i];key+='|'+Math.round(t.a.x)+','+Math.round(t.a.y)+','+Math.round(t.b.x)+','+Math.round(t.b.y);}
  return ensureLayer(_terrH,key,drawTerrain);
}
function drawGoal(){
  if(state.devMode)return;                 /* 开发者模式 / 沙盒：不判终点，也就不画终点 */
  const g=currentLevel().goal,t=performance.now()/500,pulse=1+Math.sin(t)*.06;
  ctx.save();ctx.shadowColor='rgba(200,160,64,.45)';ctx.shadowBlur=16;ctx.beginPath();ctx.arc(g.x,g.y,g.r*pulse,0,Math.PI*2);ctx.fillStyle='rgba(200,160,64,.14)';ctx.fill();ctx.restore();
  ctx.save();ctx.setLineDash([8,7]);ctx.strokeStyle=C.goal;ctx.lineWidth=3;ctx.beginPath();ctx.arc(g.x,g.y,g.r*pulse,0,Math.PI*2);ctx.stroke();ctx.restore();
  ctx.fillStyle=C.goal;ctx.font='bold 15px '+bodyFont();ctx.textAlign='center';ctx.textBaseline='middle';ctx.fillText('终',g.x,g.y+1);
}
function drawStart(){
  const s=currentLevel().start;
  ctx.save();ctx.shadowColor='rgba(143,168,208,.5)';ctx.shadowBlur=6;ctx.beginPath();ctx.arc(s.x,s.y,6,0,Math.PI*2);ctx.fillStyle=C.start;ctx.fill();ctx.restore();
  let near=false;
  for(let i=0;i<state.bodies.length;i++){const b=state.bodies[i];if(Math.hypot(b.x-s.x,b.y-s.y)<=b.r+12){near=true;break;}}
  if(!near){ctx.fillStyle=C.start;ctx.font='bold 11px '+bodyFont();ctx.textAlign='center';ctx.textBaseline='middle';ctx.fillText('起点',s.x,s.y-14);}
}
function drawAngleReferences(p){
  if(!state.settings.showRef||p.type!=='ramp')return;
  const a=p.a,b=p.b;
  if(Math.abs(a.y-b.y)<3)return;
  const lower=a.y>b.y?a:b,upper=a.y>b.y?b:a;
  const dirX=upper.x>=lower.x?1:-1;
  const dx=upper.x-lower.x,dy=upper.y-lower.y;
  const len=Math.hypot(dx,dy)||1;
  const radius=clamp(len*.42,30,52);
  ctx.save();
  /* 水平 + 竖直参考线，组成直角三角形 */
  ctx.setLineDash([6,5]);ctx.strokeStyle='rgba(110,125,145,.7)';ctx.lineWidth=1.4;ctx.lineCap='butt';
  ctx.beginPath();ctx.moveTo(lower.x,lower.y);ctx.lineTo(lower.x+dirX*(Math.abs(dx)+46),lower.y);ctx.stroke();
  ctx.beginPath();ctx.moveTo(upper.x,upper.y);ctx.lineTo(upper.x,lower.y);ctx.stroke();
  ctx.setLineDash([]);
  /* 直角标记 */
  ctx.strokeStyle='rgba(90,105,125,.9)';ctx.lineWidth=1.8;
  ctx.beginPath();
  ctx.moveTo(upper.x+dirX*13,lower.y);
  ctx.lineTo(upper.x+dirX*13,lower.y-13*Math.sign(dy||1));
  ctx.lineTo(upper.x,lower.y-13*Math.sign(dy||1));
  ctx.stroke();
  /* 角度弧（在坡面之上画，不会被坡体盖住） */
  const ang0=dirX>0?0:Math.PI;
  const ang1=Math.atan2(dy,dx);
  let diff=ang1-ang0;
  while(diff>Math.PI)diff-=2*Math.PI;
  while(diff<-Math.PI)diff+=2*Math.PI;
  const arc=(r,style,width)=>{
    ctx.strokeStyle=style;ctx.lineWidth=width;ctx.beginPath();
    for(let i=0;i<=32;i++){const ang=ang0+diff*i/32,x=lower.x+Math.cos(ang)*r,y=lower.y+Math.sin(ang)*r;if(i===0)ctx.moveTo(x,y);else ctx.lineTo(x,y);}
    ctx.stroke();
  };
  ctx.lineCap='round';
  arc(radius,'rgba(143,168,208,.32)',7);
  arc(radius,C.ramp,2.2);
  /* 弧两端的小刻度 */
  ctx.strokeStyle='rgba(143,168,208,.8)';ctx.lineWidth=1.6;
  for(const ang of [ang0,ang0+diff]){
    const c=Math.cos(ang),s2=Math.sin(ang);
    ctx.beginPath();ctx.moveTo(lower.x+c*(radius-4),lower.y+s2*(radius-4));ctx.lineTo(lower.x+c*(radius+5),lower.y+s2*(radius+5));ctx.stroke();
  }
  ctx.restore();
}

/* ============ 场可视化 ============ */
function drawFieldVisualization(p){
  if(!state.settings.showField)return;
  if(p.type==='magnet'||p.type==='coil'){if(p.type==='coil'&&!p.active)return;drawMagneticFieldLines(p);}
  if(p.type==='efield')drawElectricFieldLines(p);
}
function drawMagneticFieldLines(p){
  const nPole=p.a,sPole=p.b;const dx=sPole.x-nPole.x,dy=sPole.y-nPole.y,dl=Math.hypot(dx,dy)||1;
  const nx=-dy/dl,ny=dx/dl;ctx.save();
  const alpha=p.type==='coil'?.5:.35;const offsets=[-70,-25,25,70];
  for(const off of offsets){
    const sx=nPole.x+nx*off*.5,sy=nPole.y+ny*off*.5,ex=sPole.x+nx*off*.5,ey=sPole.y+ny*off*.5;
    const cx=(sx+ex)/2+nx*off,cy=(sy+ey)/2+ny*off;
    const grad=ctx.createLinearGradient(sx,sy,ex,ey);
    grad.addColorStop(0,`rgba(224,90,90,${alpha})`);grad.addColorStop(.5,`rgba(184,90,158,${alpha*.7})`);grad.addColorStop(1,`rgba(74,112,200,${alpha})`);
    ctx.strokeStyle=grad;ctx.lineWidth=1.6;ctx.beginPath();ctx.moveTo(sx,sy);ctx.quadraticCurveTo(cx,cy,ex,ey);ctx.stroke();
  }
  ctx.restore();
}

function drawElectricFieldLines(p){
  const dx=p.b.x-p.a.x,dy=p.b.y-p.a.y,dl=Math.hypot(dx,dy)||1;
  if(dl<EFIELD_MIN_LEN){
    ctx.save();ctx.strokeStyle='rgba(200,80,80,.7)';ctx.lineWidth=2;ctx.setLineDash([4,4]);
    ctx.beginPath();ctx.moveTo(p.a.x,p.a.y);ctx.lineTo(p.b.x,p.b.y);ctx.stroke();ctx.restore();
    drawLabel((p.a.x+p.b.x)/2,(p.a.y+p.b.y)/2-20,'⚠ 太短','#c85050');return;
  }
  const mode=p.efieldDir||'attract';
  const H=EFIELD_HALF;
  
  if(mode==='attract'){
    /* 单点吸引：核心光晕 + 同心环 + 向内箭头 */
    const cx=(p.a.x+p.b.x)/2,cy=(p.a.y+p.b.y)/2;
    const t=performance.now()/1000;
    const ballInside=state.bodies.some(b=>b.inEField)&&state.mode==='run';
    const pulse=1+Math.sin(t*2)*.05;
    const g=ctx.createRadialGradient(cx,cy,2,cx,cy,90);
    g.addColorStop(0,ballInside?'rgba(58,128,160,.30)':'rgba(58,128,160,.18)');
    g.addColorStop(.55,'rgba(58,128,160,.07)');
    g.addColorStop(1,'rgba(58,128,160,0)');
    ctx.save();ctx.fillStyle=g;ctx.beginPath();ctx.arc(cx,cy,90,0,Math.PI*2);ctx.fill();ctx.restore();
    ctx.save();
    ctx.strokeStyle='rgba(58,128,160,.45)';ctx.lineWidth=1.4;
    for(let i=0;i<3;i++){
      const r=(26+i*22)*pulse;
      ctx.setLineDash([6,6]);ctx.lineDashOffset=-(t*16+i*6);
      ctx.beginPath();ctx.arc(cx,cy,r,0,Math.PI*2);ctx.stroke();
    }
    ctx.setLineDash([]);
    /* 向内的箭头 */
    for(let i=0;i<8;i++){
      const ang=i/8*Math.PI*2,r0=86,r1=68;
      const sx=cx+Math.cos(ang)*r0,sy=cy+Math.sin(ang)*r0;
      const ex=cx+Math.cos(ang)*r1,ey=cy+Math.sin(ang)*r1;
      ctx.strokeStyle='rgba(58,128,160,.5)';ctx.lineWidth=1.6;
      ctx.beginPath();ctx.moveTo(sx,sy);ctx.lineTo(ex,ey);ctx.stroke();
      ctx.fillStyle='rgba(58,128,160,.6)';
      ctx.beginPath();
      ctx.moveTo(ex+Math.cos(ang)*4,ey+Math.sin(ang)*4);
      ctx.lineTo(ex+Math.cos(ang+2.4)*7,ey+Math.sin(ang+2.4)*7);
      ctx.lineTo(ex+Math.cos(ang-2.4)*7,ey+Math.sin(ang-2.4)*7);
      ctx.closePath();ctx.fill();
    }
    /* 核心 */
    ctx.beginPath();ctx.arc(cx,cy,9,0,Math.PI*2);
    ctx.fillStyle='#3a80a0';ctx.fill();
    ctx.strokeStyle='rgba(255,255,255,.9)';ctx.lineWidth=2;ctx.stroke();
    ctx.beginPath();ctx.arc(cx,cy,3.2,0,Math.PI*2);ctx.fillStyle='rgba(255,255,255,.95)';ctx.fill();
    ctx.restore();
    drawLabel(cx,cy-96,'电场点 E='+(p.efield||state.settings.efield),C.fE);
    return;
  }
  
  // 矩形模式
  const ux=dx/dl,uy=dy/dl,nx=-uy,ny=ux;
  const corners=[
    {x:p.a.x+nx*H,y:p.a.y+ny*H},{x:p.b.x+nx*H,y:p.b.y+ny*H},
    {x:p.b.x-nx*H,y:p.b.y-ny*H},{x:p.a.x-nx*H,y:p.a.y-ny*H},
  ];
  ctx.save();
  const ballInside=state.bodies.some(b=>b.inEField)&&state.mode==='run';
  ctx.fillStyle=ballInside?'rgba(58,128,160,.22)':'rgba(58,128,160,.12)';
  ctx.beginPath();ctx.moveTo(corners[0].x,corners[0].y);
  for(let i=1;i<4;i++)ctx.lineTo(corners[i].x,corners[i].y);
  ctx.closePath();ctx.fill();
  
  ctx.strokeStyle=ballInside?'rgba(58,128,160,.95)':'rgba(58,128,160,.6)';
  ctx.lineWidth=ballInside?3:2;
  ctx.beginPath();ctx.moveTo(corners[0].x,corners[0].y);
  for(let i=1;i<4;i++)ctx.lineTo(corners[i].x,corners[i].y);
  ctx.closePath();ctx.stroke();
  
  ctx.strokeStyle='rgba(58,128,160,.35)';ctx.lineWidth=1;ctx.setLineDash([4,4]);
  ctx.beginPath();ctx.moveTo(p.a.x,p.a.y);ctx.lineTo(p.b.x,p.b.y);ctx.stroke();
  ctx.setLineDash([]);
  
  const centerX=(p.a.x+p.b.x)/2, centerY=(p.a.y+p.b.y)/2;
  if(mode==='perp'){
    const cols=Math.max(3,Math.floor(dl/60));
    for(let i=0;i<cols;i++){
      const t=(i+.5)/cols;const cx=p.a.x+dx*t,cy=p.a.y+dy*t;
      for(const sign of [1,-1]){
        const ex=cx+nx*H*sign*.9,ey=cy+ny*H*sign*.9;
        ctx.strokeStyle='rgba(58,128,160,.5)';ctx.lineWidth=1.5;
        ctx.beginPath();ctx.moveTo(cx,cy);ctx.lineTo(ex,ey);ctx.stroke();
        ctx.fillStyle='rgba(58,128,160,.7)';
        ctx.beginPath();ctx.moveTo(ex,ey);ctx.lineTo(ex-nx*sign*6-ux*4,ey-ny*sign*6-uy*4);ctx.lineTo(ex-nx*sign*6+ux*4,ey-ny*sign*6+uy*4);ctx.closePath();ctx.fill();
      }
    }
  } else {
    const dirX= mode==='pull'?-ux:ux; const dirY= mode==='pull'?-uy:uy;
    const cols=Math.max(3,Math.floor(dl/70)); const rows=3;
    for(let i=0;i<cols;i++){
      for(let j=0;j<rows;j++){
        const t=(i+.5)/cols; const perpOff=(j/(rows-1)-.5)*H*1.4;
        const cxp=p.a.x+dx*t+nx*perpOff; const cyp=p.a.y+dy*t+ny*perpOff;
        const len=22; const ex=cxp+dirX*len,ey=cyp+dirY*len;
        ctx.strokeStyle='rgba(58,128,160,.5)';ctx.lineWidth=1.5;
        ctx.beginPath();ctx.moveTo(cxp,cyp);ctx.lineTo(ex-dirX*5,ey-dirY*5);ctx.stroke();
        ctx.fillStyle='rgba(58,128,160,.75)';
        const px2=-dirY,py2=dirX;
        ctx.beginPath();ctx.moveTo(ex,ey);
        ctx.lineTo(ex-dirX*6+px2*4,ey-dirY*6+py2*4);
        ctx.lineTo(ex-dirX*6-px2*4,ey-dirY*6-py2*4);
        ctx.closePath();ctx.fill();
      }
    }
  }
  
  ctx.font='bold 14px '+bodyFont();
  ctx.textAlign='center';ctx.textBaseline='middle';
  const p1={x:p.a.x+nx*(H+16),y:p.a.y+ny*(H+16)};
  const p2={x:p.b.x-nx*(H+16),y:p.b.y-ny*(H+16)};
  if(mode==='push'||mode==='pull'){
    ctx.fillStyle='#3a70c8';ctx.fillText('−',mode==='push'?p1.x:p2.x,mode==='push'?p1.y:p2.y);
    ctx.fillStyle='#d84848';ctx.fillText('+',mode==='push'?p2.x:p1.x,mode==='push'?p2.y:p1.y);
  }
  ctx.restore();
}

/* ============ 装置绘制 ============ */
function drawPart(p,isSel){
  const def=COMPONENTS[p.type];if(!def)return;
  drawFieldVisualization(p);
  if(p.type==='magnet')return drawMagnet(p,isSel);
  if(p.type==='efield')return drawEField(p,isSel);
  if(p.type==='coil')return drawCoil(p,isSel);
  if(p.type==='rotor')return drawRotor(p,isSel);
  if(p.type==='spike')return drawSpike(p,isSel);
  if(p.type==='rope')return drawRope(p,isSel);
  if(p.type==='piston')return drawPiston(p,isSel);
  if(p.type==='battery')return drawBattery(p,isSel);
  if(p.type==='wire')return drawWire(p,isSel);
  if(p.type==='switch')return drawSwitch(p,isSel);
  if(p.type==='lamp')return drawLamp(p,isSel);
  if(p.type==='door')return drawDoor(p,isSel);
  if(p.type==='spring')return drawSpring(p,isSel);
  if(p.type==='fan')return drawFan(p,isSel);
  const col=def.color,hi=def.hi;ctx.lineCap='round';
  if(isSel){ctx.save();ctx.shadowColor='rgba(108,140,255,.5)';ctx.shadowBlur=14;ctx.strokeStyle='rgba(108,140,255,.25)';ctx.lineWidth=22;ctx.beginPath();ctx.moveTo(p.a.x,p.a.y);ctx.lineTo(p.b.x,p.b.y);ctx.stroke();ctx.restore();}
  ctx.save();ctx.shadowColor='rgba(163,177,198,.7)';ctx.shadowBlur=7;ctx.shadowOffsetY=4;ctx.strokeStyle=col;ctx.lineWidth=p.type==='wall'?16:12;ctx.beginPath();ctx.moveTo(p.a.x,p.a.y);ctx.lineTo(p.b.x,p.b.y);ctx.stroke();ctx.restore();
  ctx.strokeStyle=col;ctx.lineWidth=p.type==='wall'?14:11;ctx.beginPath();ctx.moveTo(p.a.x,p.a.y);ctx.lineTo(p.b.x,p.b.y);ctx.stroke();
  const dx=p.b.x-p.a.x,dy=p.b.y-p.a.y,L=Math.hypot(dx,dy)||1,px=-dy/L,py=dx/L;
  ctx.strokeStyle=hi;ctx.lineWidth=3;ctx.beginPath();ctx.moveTo(p.a.x+px*3,p.a.y+py*3);ctx.lineTo(p.b.x+px*3,p.b.y+py*3);ctx.stroke();
  const ux=dx/L,uy=dy/L;
  if(p.type==='belt'){
    /* 箭头顺着带子流动：方向与速度一眼可读，而不是一排静止的箭头 */
    const n=Math.max(2,Math.floor(L/52)),ph=(performance.now()/1000)*(REDUCE_MOTION.matches?0:.55);
    ctx.strokeStyle='rgba(255,255,255,.85)';ctx.lineWidth=2.5;
    for(let i=0;i<n;i++){
      const t=((i/n)+ph)%1,cx=p.a.x+dx*t,cy=p.a.y+dy*t;
      ctx.beginPath();ctx.moveTo(cx-ux*6+px*5,cy-uy*6+py*5);ctx.lineTo(cx+ux*6,cy+uy*6);ctx.lineTo(cx-ux*6-px*5,cy-uy*6-py*5);ctx.stroke();
    }
  }
  if(p.type==='spring'){ctx.strokeStyle='rgba(255,255,255,.9)';ctx.lineWidth=2;ctx.beginPath();const coils=Math.max(3,Math.floor(L/18));for(let i=0;i<=coils;i++){const t=i/coils,cx=p.a.x+dx*t,cy=p.a.y+dy*t,off=(i%2===0?1:-1)*5,xx=cx+px*off,yy=cy+py*off;if(i===0)ctx.moveTo(xx,yy);else ctx.lineTo(xx,yy);}ctx.stroke();}
  if(p.type==='wall'){ctx.strokeStyle='rgba(255,255,255,.5)';ctx.lineWidth=2;const n=Math.max(3,Math.floor(L/24));for(let i=1;i<n;i++){const t=i/n,cx=p.a.x+dx*t,cy=p.a.y+dy*t;ctx.beginPath();ctx.moveTo(cx-px*6,cy-py*6);ctx.lineTo(cx+px*6,cy+py*6);ctx.stroke();}}
  if(p.type==='bouncy'){ctx.strokeStyle='rgba(255,255,255,.9)';ctx.lineWidth=2;ctx.beginPath();const n=Math.max(4,Math.floor(L/20));for(let i=0;i<=n;i++){const t=i/n,cx=p.a.x+dx*t,cy=p.a.y+dy*t,off=Math.sin(t*Math.PI*4)*4,xx=cx+px*off,yy=cy+py*off;if(i===0)ctx.moveTo(xx,yy);else ctx.lineTo(xx,yy);}ctx.stroke();}
  if(p.type==='fan'){ctx.strokeStyle='rgba(255,255,255,.9)';ctx.lineWidth=2.5;for(let i=0;i<3;i++){const t=(i+1)/4,cx=p.a.x+dx*t,cy=p.a.y+dy*t,len=16+i*4;ctx.beginPath();ctx.moveTo(cx,cy);ctx.lineTo(cx+px*len,cy+py*len);ctx.stroke();ctx.beginPath();ctx.moveTo(cx+px*len,cy+py*len);ctx.lineTo(cx+px*len-ux*5-px*5,cy+py*len-uy*5-py*5);ctx.moveTo(cx+px*len,cy+py*len);ctx.lineTo(cx+px*len+ux*5-px*5,cy+py*len+uy*5-py*5);ctx.stroke();}}
  if(p.type==='lever'){const mx=(p.a.x+p.b.x)/2,my=(p.a.y+p.b.y)/2,bx=mx+px*16,by=my+py*16;ctx.fillStyle=hi;ctx.beginPath();ctx.moveTo(bx+ux*10,by+uy*10);ctx.lineTo(bx-ux*10,by-uy*10);ctx.lineTo(bx,by+px*14);ctx.closePath();ctx.fill();ctx.strokeStyle=col;ctx.lineWidth=2;ctx.stroke();}
  const mx=(p.a.x+p.b.x)/2,my=(p.a.y+p.b.y)/2;
  if(p.type==='ramp'&&isSel)drawAngleReferences(p);
  if(isSel)drawHandles(p);
  if(p.type==='ramp')drawLabel(mx+px*24,my+py*24,'θ='+rampAngle(p).toFixed(1)+'°',col);
  else if(p.type==='spring')drawLabel(mx,my-26,'k='+(p.k||state.settings.springK),col);
  else if(p.type==='belt')drawLabel(mx,my-26,'v='+(p.speed||state.settings.beltSpeed),col);
  else if(p.type==='fan')drawLabel(mx,my-26,'F='+(p.fanPower||state.settings.fanPower),col);
}
function drawHandles(p){
  for(const h of [p.a,p.b]){
    ctx.save();ctx.shadowColor='rgba(163,177,198,.8)';ctx.shadowBlur=5;ctx.shadowOffsetY=2;ctx.fillStyle=C.bg;ctx.beginPath();ctx.arc(h.x,h.y,9,0,Math.PI*2);ctx.fill();ctx.restore();
    ctx.strokeStyle=C.sel;ctx.lineWidth=2.5;ctx.beginPath();ctx.arc(h.x,h.y,9,0,Math.PI*2);ctx.stroke();
    ctx.fillStyle=C.sel;ctx.beginPath();ctx.arc(h.x,h.y,3,0,Math.PI*2);ctx.fill();
  }
}
function drawMagnet(p,isSel){
  const mx=(p.a.x+p.b.x)/2,my=(p.a.y+p.b.y)/2,dx=p.b.x-p.a.x,dy=p.b.y-p.a.y,L=Math.hypot(dx,dy)||1;
  const barL=Math.max(44,L),barW=24;   /* 条长跟随拉伸，不再固定 100 */
  if(isSel){
    ctx.save();
    const g1=ctx.createRadialGradient(p.a.x,p.a.y,0,p.a.x,p.a.y,MAG_RANGE);
    g1.addColorStop(0,'rgba(224,90,90,.12)');g1.addColorStop(.4,'rgba(224,90,90,.05)');g1.addColorStop(1,'rgba(224,90,90,0)');
    ctx.fillStyle=g1;ctx.beginPath();ctx.arc(p.a.x,p.a.y,MAG_RANGE,0,Math.PI*2);ctx.fill();
    const g2=ctx.createRadialGradient(p.b.x,p.b.y,0,p.b.x,p.b.y,MAG_RANGE);
    g2.addColorStop(0,'rgba(74,112,200,.12)');g2.addColorStop(.4,'rgba(74,112,200,.05)');g2.addColorStop(1,'rgba(74,112,200,0)');
    ctx.fillStyle=g2;ctx.beginPath();ctx.arc(p.b.x,p.b.y,MAG_RANGE,0,Math.PI*2);ctx.fill();
    ctx.setLineDash([6,6]);ctx.strokeStyle='rgba(184,90,158,.4)';ctx.lineWidth=1.5;
    ctx.beginPath();ctx.arc(p.a.x,p.a.y,MAG_RANGE,0,Math.PI*2);ctx.stroke();
    ctx.beginPath();ctx.arc(p.b.x,p.b.y,MAG_RANGE,0,Math.PI*2);ctx.stroke();
    ctx.restore();
  }
  ctx.save();ctx.translate(mx,my);ctx.rotate(Math.atan2(dy,dx));
  if(isSel){ctx.shadowColor='rgba(184,90,158,.5)';ctx.shadowBlur=16;ctx.fillStyle='rgba(184,90,158,.2)';roundRectPath(-barL/2-6,-barW/2-6,barL+12,barW+12,12);ctx.fill();ctx.shadowColor='transparent';}
  ctx.shadowColor='rgba(163,177,198,.7)';ctx.shadowBlur=6;ctx.shadowOffsetY=3;
  ctx.fillStyle=C.magN;ctx.beginPath();ctx.moveTo(-barL/2,-barW/2);ctx.lineTo(0,-barW/2);ctx.lineTo(0,barW/2);ctx.lineTo(-barL/2,barW/2);ctx.closePath();ctx.fill();
  ctx.fillStyle=C.magS;ctx.beginPath();ctx.moveTo(0,-barW/2);ctx.lineTo(barL/2,-barW/2);ctx.lineTo(barL/2,barW/2);ctx.lineTo(0,barW/2);ctx.closePath();ctx.fill();
  ctx.shadowColor='transparent';ctx.shadowBlur=0;ctx.shadowOffsetY=0;
  ctx.strokeStyle='rgba(255,255,255,.7)';ctx.lineWidth=1.5;roundRectPath(-barL/2,-barW/2,barL,barW,4);ctx.stroke();
  ctx.fillStyle='#fff';ctx.font='bold 14px '+bodyFont();ctx.textAlign='center';ctx.textBaseline='middle';
  ctx.fillText('N',-barL/4,0);ctx.fillText('S',barL/4,0);
  ctx.restore();
  drawLabel(mx,my-30,'磁铁',C.magN);
  if(isSel)drawHandles(p);
}
function drawEField(p,isSel){
  if(isSel){
    const mode=p.efieldDir||'attract';
    if(mode!=='attract'){
      const dx=p.b.x-p.a.x,dy=p.b.y-p.a.y,L=Math.hypot(dx,dy)||1,ux=dx/L,uy=dy/L,px=-uy,py=ux;
      ctx.save();ctx.strokeStyle='rgba(58,128,160,.9)';ctx.lineWidth=2.5;ctx.setLineDash([6,5]);
      const ax1=p.a.x+px*EFIELD_HALF,ay1=p.a.y+py*EFIELD_HALF,ax2=p.b.x+px*EFIELD_HALF,ay2=p.b.y+py*EFIELD_HALF;
      const bx2=p.b.x-px*EFIELD_HALF,by2=p.b.y-py*EFIELD_HALF,bx1=p.a.x-px*EFIELD_HALF,by1=p.a.y-py*EFIELD_HALF;
      ctx.beginPath();ctx.moveTo(ax1,ay1);ctx.lineTo(ax2,ay2);ctx.lineTo(bx2,by2);ctx.lineTo(bx1,by1);ctx.closePath();ctx.stroke();ctx.restore();
    }
  }
  const mx=(p.a.x+p.b.x)/2,my=(p.a.y+p.b.y)/2;
  const mode=p.efieldDir||'attract';
  if(mode!=='attract'){   /* 吸引模式的标签由场可视化统一画在力心上方 */
    const modeTxt={push:'推力',pull:'拉力',perp:'垂直'}[mode];
    drawLabel(mx,my-30-EFIELD_HALF,'E='+(p.efield||state.settings.efield)+' '+modeTxt,C.fE);
  }
  if(isSel)drawHandles(p);
}
function drawCoil(p,isSel){
  const mx=(p.a.x+p.b.x)/2,my=(p.a.y+p.b.y)/2,dx=p.b.x-p.a.x,dy=p.b.y-p.a.y,L=Math.hypot(dx,dy)||1;
  const isActive=p.active!==false;const barL=Math.max(44,L),barW=24;
  if(isSel&&isActive){ctx.save();ctx.setLineDash([6,6]);ctx.strokeStyle='rgba(184,90,158,.35)';ctx.lineWidth=1.5;ctx.beginPath();ctx.arc(p.a.x,p.a.y,MAG_RANGE,0,Math.PI*2);ctx.stroke();ctx.beginPath();ctx.arc(p.b.x,p.b.y,MAG_RANGE,0,Math.PI*2);ctx.stroke();ctx.restore();}
  ctx.save();ctx.translate(mx,my);ctx.rotate(Math.atan2(dy,dx));
  if(isSel){ctx.shadowColor='rgba(184,90,158,.5)';ctx.shadowBlur=16;ctx.fillStyle='rgba(184,90,158,.15)';roundRectPath(-barL/2-6,-barW/2-6,barL+12,barW+12,12);ctx.fill();ctx.shadowColor='transparent';}
  ctx.fillStyle=isActive?'#6a5a7a':'#8a8a90';ctx.beginPath();ctx.moveTo(-barL/2,-barW/2);ctx.lineTo(barL/2,-barW/2);ctx.lineTo(barL/2,barW/2);ctx.lineTo(-barL/2,barW/2);ctx.closePath();ctx.fill();
  ctx.strokeStyle=isActive?'#e09030':'#a0a0a0';ctx.lineWidth=3;ctx.lineCap='round';
  const coils=6;for(let i=0;i<coils;i++){const t=(i+.5)/coils,cx=-barL/2+barL*t;ctx.beginPath();ctx.moveTo(cx-5,-barW/2-2);ctx.lineTo(cx+5,-barW/2-2);ctx.stroke();ctx.beginPath();ctx.moveTo(cx-5,barW/2+2);ctx.lineTo(cx+5,barW/2+2);ctx.stroke();}
  if(isActive){
    const t=performance.now()/800,pulse=.85+Math.sin(t*Math.PI*2)*.15;
    ctx.shadowColor='rgba(184,90,158,'+(.5*pulse)+')';ctx.shadowBlur=20;ctx.fillStyle='rgba(184,90,158,'+(.25*pulse)+')';
    roundRectPath(-barL/2-4,-barW/2-4,barL+8,barW+8,8);ctx.fill();ctx.shadowColor='transparent';ctx.shadowBlur=0;
    ctx.fillStyle='#fff';ctx.font='bold 12px '+bodyFont();ctx.textAlign='center';ctx.textBaseline='middle';
    ctx.fillText('N',-barL/4,0);ctx.fillText('S',barL/4,0);
  }
  ctx.restore();
  drawLabel(mx,my-30,isActive?'电磁铁 ON':'电磁铁 OFF',isActive?'#b85a9e':'#8494a8');
  if(isSel)drawHandles(p);
}

/* ---- 弹簧 / 风扇（专用外观） ---- */
function drawSpring(p,isSel){
  const def=COMPONENTS.spring,col=def.color,hi=def.hi;
  const dx=p.b.x-p.a.x,dy=p.b.y-p.a.y,L=Math.hypot(dx,dy)||1;
  const ux=dx/L,uy=dy/L,nx=-uy,ny=ux;
  if(isSel){
    ctx.save();ctx.shadowColor='rgba(108,140,255,.45)';ctx.shadowBlur=14;
    ctx.strokeStyle='rgba(108,140,255,.22)';ctx.lineWidth=26;ctx.lineCap='round';
    ctx.beginPath();ctx.moveTo(p.a.x,p.a.y);ctx.lineTo(p.b.x,p.b.y);ctx.stroke();ctx.restore();
  }
  const coils=Math.max(4,Math.round(L/22)),amp=Math.min(7,3.5+L*.012);
  const zig=()=>{
    ctx.beginPath();ctx.moveTo(p.a.x,p.a.y);
    for(let i=0;i<=coils;i++){
      const t=i/coils;
      const off=(i===0||i===coils)?0:(i%2?amp:-amp);
      ctx.lineTo(p.a.x+dx*t+nx*off,p.a.y+dy*t+ny*off);
    }
  };
  ctx.save();ctx.lineCap='round';ctx.lineJoin='round';
  ctx.shadowColor='rgba(163,177,198,.75)';ctx.shadowBlur=7;ctx.shadowOffsetY=4;
  zig();ctx.strokeStyle=col;ctx.lineWidth=5.5;ctx.stroke();
  ctx.shadowColor='transparent';ctx.shadowBlur=0;ctx.shadowOffsetY=0;
  zig();ctx.strokeStyle=hi;ctx.lineWidth=1.8;ctx.stroke();
  /* 两端压板 */
  ctx.strokeStyle=col;ctx.lineWidth=5;
  for(const e of [p.a,p.b]){
    ctx.beginPath();ctx.moveTo(e.x-nx*8,e.y-ny*8);ctx.lineTo(e.x+nx*8,e.y+ny*8);ctx.stroke();
  }
  ctx.restore();
  if(isSel)drawHandles(p);
  const mx=(p.a.x+p.b.x)/2,my=(p.a.y+p.b.y)/2;
  drawLabel(mx+nx*24,my+ny*24,'k='+(p.k||state.settings.springK),col);
}
function drawFan(p,isSel){
  const def=COMPONENTS.fan,col=def.color;
  const mx=(p.a.x+p.b.x)/2,my=(p.a.y+p.b.y)/2;
  const dx=p.b.x-p.a.x,dy=p.b.y-p.a.y,L=Math.hypot(dx,dy)||1;
  const ux=dx/L,uy=dy/L,nx=-uy,ny=ux;
  const t=performance.now()/1000;
  if(isSel){
    ctx.save();ctx.shadowColor='rgba(108,140,255,.45)';ctx.shadowBlur=14;
    ctx.strokeStyle='rgba(108,140,255,.22)';ctx.lineWidth=26;ctx.lineCap='round';
    ctx.beginPath();ctx.moveTo(p.a.x,p.a.y);ctx.lineTo(p.b.x,p.b.y);ctx.stroke();ctx.restore();
  }
  /* 底座滑杆 */
  ctx.save();ctx.lineCap='round';
  ctx.strokeStyle='rgba(122,176,192,.30)';ctx.lineWidth=11;
  ctx.beginPath();ctx.moveTo(p.a.x,p.a.y);ctx.lineTo(p.b.x,p.b.y);ctx.stroke();
  ctx.strokeStyle='rgba(122,176,192,.8)';ctx.lineWidth=2;
  ctx.beginPath();ctx.moveTo(p.a.x,p.a.y);ctx.lineTo(p.b.x,p.b.y);ctx.stroke();
  /* 风带（法线方向） */
  for(let k=1;k<=3;k++){
    const d=R_FAN(k),w=L*.32;
    ctx.strokeStyle='rgba(122,176,192,'+(.28-k*.06).toFixed(2)+')';
    ctx.lineWidth=2.4;ctx.setLineDash([7,7]);ctx.lineDashOffset=-(t*30+k*7);
    ctx.beginPath();
    ctx.moveTo(mx-ux*w+nx*d,my-uy*w+ny*d);
    ctx.lineTo(mx+ux*w+nx*d,my+uy*w+ny*d);
    ctx.stroke();
  }
  ctx.setLineDash([]);ctx.restore();
  /* 叶轮 */
  const R=Math.min(24,Math.max(14,L*.3));
  ctx.save();ctx.translate(mx,my);
  ctx.beginPath();ctx.arc(0,0,R*1.45,0,Math.PI*2);
  ctx.fillStyle='rgba(232,236,243,.85)';ctx.fill();
  ctx.strokeStyle='rgba(122,176,192,.55)';ctx.lineWidth=2;ctx.stroke();
  ctx.rotate(t*7);
  for(let i=0;i<4;i++){
    ctx.rotate(Math.PI/2);
    ctx.beginPath();
    ctx.moveTo(2,0);
    ctx.quadraticCurveTo(R*.55,-R*.8,R*1.3,-R*.4);
    ctx.quadraticCurveTo(R*.7,R*.4,2,2);
    ctx.closePath();
    ctx.fillStyle=i%2?'#a8d0e0':'#7ab0c0';ctx.fill();
    ctx.strokeStyle='rgba(255,255,255,.65)';ctx.lineWidth=1.2;ctx.stroke();
  }
  ctx.restore();
  ctx.save();ctx.beginPath();ctx.arc(mx,my,5,0,Math.PI*2);ctx.fillStyle='#487a8b';ctx.fill();
  ctx.strokeStyle='rgba(255,255,255,.7)';ctx.lineWidth=1.2;ctx.stroke();ctx.restore();
  if(isSel)drawHandles(p);
  drawLabel(mx+nx*(R+28),my+ny*(R+28),'F='+(p.fanPower||state.settings.fanPower),def.color);
}
function R_FAN(k){return 12+k*15;}

/* ---- 动态障碍 ---- */
function drawRotor(p,isSel){
  const def=COMPONENTS.rotor,col=def.color,hi=def.hi;
  const mx=(p.a.x+p.b.x)/2,my=(p.a.y+p.b.y)/2;
  const L=Math.hypot(p.b.x-p.a.x,p.b.y-p.a.y)||1;
  const spin=(p.spin||2)>=0?1:-1;
  if(isSel){
    ctx.save();ctx.setLineDash([5,6]);ctx.strokeStyle='rgba(192,106,138,.35)';ctx.lineWidth=1.5;
    ctx.beginPath();ctx.arc(mx,my,L/2,0,Math.PI*2);ctx.stroke();ctx.restore();
  }
  ctx.save();ctx.lineCap='round';
  ctx.shadowColor='rgba(163,177,198,.7)';ctx.shadowBlur=7;ctx.shadowOffsetY=4;
  ctx.strokeStyle=col;ctx.lineWidth=15;ctx.beginPath();ctx.moveTo(p.a.x,p.a.y);ctx.lineTo(p.b.x,p.b.y);ctx.stroke();
  ctx.restore();
  ctx.strokeStyle=hi;ctx.lineWidth=3;ctx.beginPath();ctx.moveTo(p.a.x,p.a.y);ctx.lineTo(p.b.x,p.b.y);ctx.stroke();
  ctx.save();
  /* 轴心与转向 */
  ctx.fillStyle=C.bg;ctx.beginPath();ctx.arc(mx,my,9,0,Math.PI*2);ctx.fill();
  ctx.strokeStyle=col;ctx.lineWidth=2.5;ctx.stroke();
  ctx.fillStyle=col;ctx.beginPath();ctx.arc(mx,my,3,0,Math.PI*2);ctx.fill();
  ctx.strokeStyle='rgba(192,106,138,.85)';ctx.lineWidth=2;ctx.lineCap='round';
  const a0=spin>0?-2.5:-0.7,a1=spin>0?-0.7:-2.5;
  ctx.beginPath();ctx.arc(mx,my,15,a0,a1,spin<0);ctx.stroke();
  const ex=mx+Math.cos(a1)*15,ey=my+Math.sin(a1)*15;
  const dir=spin>0?1:-1,tx2=-Math.sin(a1)*dir,ty2=Math.cos(a1)*dir;
  const rx=Math.cos(a1),ry=Math.sin(a1);
  ctx.beginPath();
  ctx.moveTo(ex+tx2*1.5,ey+ty2*1.5);
  ctx.lineTo(ex-tx2*4+rx*3.5,ey-ty2*4+ry*3.5);
  ctx.lineTo(ex-tx2*4-rx*3.5,ey-ty2*4-ry*3.5);
  ctx.closePath();ctx.fillStyle='rgba(192,106,138,.85)';ctx.fill();
  ctx.restore();
  if(isSel)drawHandles(p);
  drawLabel(mx,my-L/2-16,'旋转 ω='+(p.spin||2).toFixed(1),col);
}
function drawSpike(p,isSel){
  const def=COMPONENTS.spike,col=def.color,hi=def.hi;
  const dx=p.b.x-p.a.x,dy=p.b.y-p.a.y,L=Math.hypot(dx,dy)||1;
  const ux=dx/L,uy=dy/L,nx=uy,ny=-ux;          /* 尖刺朝绘制方向的左手侧 */
  if(isSel){
    ctx.save();ctx.shadowColor='rgba(154,70,70,.4)';ctx.shadowBlur=12;
    ctx.strokeStyle='rgba(154,70,70,.25)';ctx.lineWidth=20;
    ctx.beginPath();ctx.moveTo(p.a.x,p.a.y);ctx.lineTo(p.b.x,p.b.y);ctx.stroke();ctx.restore();
  }
  ctx.save();ctx.lineCap='round';
  ctx.strokeStyle=col;ctx.lineWidth=6;ctx.beginPath();ctx.moveTo(p.a.x,p.a.y);ctx.lineTo(p.b.x,p.b.y);ctx.stroke();
  ctx.restore();
  const n=Math.max(2,Math.round(L/18)),step=L/n,h=Math.max(9,Math.min(16,step*1.1));
  ctx.fillStyle=hi;
  for(let i=0;i<n;i++){
    const t0=(i+.12)*step/L,t1=(i+.5)*step/L,t2=(i+.88)*step/L;
    const x0=p.a.x+dx*t0,y0=p.a.y+dy*t0;
    const x1=p.a.x+dx*t1,y1=p.a.y+dy*t1;
    const x2=p.a.x+dx*t2,y2=p.a.y+dy*t2;
    ctx.beginPath();ctx.moveTo(x0,y0);ctx.lineTo(x1+nx*h,y1+ny*h);ctx.lineTo(x2,y2);ctx.closePath();ctx.fill();
  }
  ctx.strokeStyle='rgba(255,255,255,.55)';ctx.lineWidth=1;ctx.beginPath();ctx.moveTo(p.a.x,p.a.y);ctx.lineTo(p.b.x,p.b.y);ctx.stroke();
  if(isSel)drawHandles(p);
}
function drawPiston(p,isSel){
  const def=COMPONENTS.piston,col=def.color,hi=def.hi;
  const ox1=p.ox1!==undefined?p.ox1:p.a.x,oy1=p.oy1!==undefined?p.oy1:p.a.y;
  const ox2=p.ox2!==undefined?p.ox2:p.b.x,oy2=p.oy2!==undefined?p.oy2:p.b.y;
  const bx=(ox1+ox2)/2,by=(oy1+oy2)/2;
  const cx=(p.a.x+p.b.x)/2,cy=(p.a.y+p.b.y)/2;
  const dx=ox2-ox1,dy=oy2-oy1,L=Math.hypot(dx,dy)||1,nx=dy/L,ny=-dx/L;
  ctx.save();
  /* 行程虚线 */
  ctx.setLineDash([4,5]);ctx.strokeStyle='rgba(88,122,153,.4)';ctx.lineWidth=1.4;
  const amp=p.amp||40;
  ctx.beginPath();ctx.moveTo(bx+nx*amp,by+ny*amp);ctx.lineTo(bx-nx*amp,by-ny*amp);ctx.stroke();
  for(const sgn of [1,-1]){
    const x=bx+nx*amp*sgn,y=by+ny*amp*sgn;
    ctx.beginPath();ctx.moveTo(x,y);ctx.lineTo(x-nx*5*sgn-ny*4,y-ny*5*sgn+nx*4);ctx.moveTo(x,y);ctx.lineTo(x-nx*5*sgn+ny*4,y-ny*5*sgn-nx*4);ctx.stroke();
  }
  ctx.setLineDash([]);
  /* 连杆 */
  ctx.strokeStyle='rgba(88,122,153,.55)';ctx.lineWidth=3;
  ctx.beginPath();ctx.moveTo(bx,by);ctx.lineTo(cx,cy);ctx.stroke();
  ctx.restore();
  ctx.save();ctx.lineCap='round';
  ctx.shadowColor='rgba(163,177,198,.7)';ctx.shadowBlur=7;ctx.shadowOffsetY=4;
  ctx.strokeStyle=col;ctx.lineWidth=16;ctx.beginPath();ctx.moveTo(p.a.x,p.a.y);ctx.lineTo(p.b.x,p.b.y);ctx.stroke();
  ctx.restore();
  ctx.strokeStyle=hi;ctx.lineWidth=3;ctx.beginPath();ctx.moveTo(p.a.x,p.a.y);ctx.lineTo(p.b.x,p.b.y);ctx.stroke();
  if(isSel)drawHandles(p);
  drawLabel(cx+nx*34,cy+ny*34,'活塞 A='+(p.amp||40),col);
}

/* ============ 电路元件的绘制 ============ */
function segFrame(p){
  const dx=p.b.x-p.a.x,dy=p.b.y-p.a.y,L=Math.hypot(dx,dy)||1;
  return {dx,dy,L,ux:dx/L,uy:dy/L,nx:-dy/L,ny:dx/L,mx:(p.a.x+p.b.x)/2,my:(p.a.y+p.b.y)/2};
}
function drawBattery(p,isSel){
  const f=segFrame(p),W=46,H=22;
  ctx.save();ctx.translate(f.mx,f.my);ctx.rotate(Math.atan2(f.uy,f.ux));
  ctx.shadowColor='rgba(163,177,198,.7)';ctx.shadowBlur=7;ctx.shadowOffsetY=4;
  ctx.fillStyle='#c8892a';roundRectPath(-W/2,-H/2,W,H,6);ctx.fill();
  ctx.shadowColor='transparent';ctx.shadowOffsetY=0;
  ctx.fillStyle='#f0c070';roundRectPath(-W/2+3.5,-H/2+3.5,W-7,6,3);ctx.fill();
  ctx.fillStyle='rgba(255,255,255,.95)';ctx.font='bold 13px '+bodyFont();
  ctx.textAlign='center';ctx.textBaseline='middle';
  ctx.fillText('+',-W/2+10,1);ctx.fillText('−',W/2-10,1);
  /* 电量条：电压越高越满 */
  const v=Math.max(0,Math.min(1,((p.volt||9)-3)/21));
  ctx.fillStyle='rgba(255,255,255,.35)';roundRectPath(-W/2+7,H/2-9,(W-14),4,2);ctx.fill();
  ctx.fillStyle='rgba(255,255,255,.9)';roundRectPath(-W/2+7,H/2-9,(W-14)*v,4,2);ctx.fill();
  ctx.restore();
  if(isSel)drawHandles(p);
  drawLabel(f.mx,f.my-24,'V='+(p.volt||9)+'V','#c8892a');
}
function drawWire(p,isSel){
  const f=segFrame(p);
  ctx.save();ctx.lineCap='round';
  ctx.strokeStyle='rgba(163,177,198,.6)';ctx.lineWidth=6;
  ctx.beginPath();ctx.moveTo(p.a.x,p.a.y);ctx.lineTo(p.b.x,p.b.y);ctx.stroke();
  ctx.strokeStyle=p.powered?'#d08a3a':'#9a6531';ctx.lineWidth=3;
  ctx.beginPath();ctx.moveTo(p.a.x,p.a.y);ctx.lineTo(p.b.x,p.b.y);ctx.stroke();
  if(p.powered&&!REDUCE_MOTION.matches){
    /* 通电时电子沿导线流动：方向 = 电池正极 → 回路 */
    const ph=(performance.now()/1000)*.9,n=Math.max(2,Math.floor(f.L/34));
    ctx.fillStyle='rgba(255,236,180,.95)';
    for(let i=0;i<n;i++){const t=((i/n)+ph)%1;
      ctx.beginPath();ctx.arc(p.a.x+f.dx*t,p.a.y+f.dy*t,2.2,0,Math.PI*2);ctx.fill();}
  }
  ctx.restore();
  if(isSel)drawHandles(p);
}
function drawSwitch(p,isSel){
  const f=segFrame(p),closed=!!p.closed;
  const armLen=f.L*.62;
  ctx.save();ctx.lineCap='round';
  /* 底座 */
  ctx.strokeStyle='#6a7c8e';ctx.lineWidth=4;
  ctx.beginPath();ctx.moveTo(p.a.x,p.a.y);ctx.lineTo(p.a.x+f.ux*6,p.a.y+f.uy*6);ctx.stroke();
  ctx.beginPath();ctx.moveTo(p.b.x-f.ux*6,p.b.y-f.uy*6);ctx.lineTo(p.b.x,p.b.y);ctx.stroke();
  for(const e of [p.a,p.b]){ctx.beginPath();ctx.arc(e.x,e.y,3.4,0,Math.PI*2);ctx.fillStyle='#cfe0ea';ctx.fill();ctx.strokeStyle='#6a7c8e';ctx.lineWidth=1.5;ctx.stroke();}
  /* 刀闸：闭合贴轴，断开抬起 42° */
  const ang=Math.atan2(f.uy,f.ux)+(closed?0:-0.73);
  const bx=p.a.x+f.ux*6,by=p.a.y+f.uy*6;
  ctx.strokeStyle=closed?'#3a8a5c':'#8a6a4a';ctx.lineWidth=5;
  ctx.beginPath();ctx.moveTo(bx,by);ctx.lineTo(bx+Math.cos(ang)*armLen,by+Math.sin(ang)*armLen);ctx.stroke();
  ctx.strokeStyle='rgba(255,255,255,.55)';ctx.lineWidth=1.6;
  ctx.beginPath();ctx.moveTo(bx,by);ctx.lineTo(bx+Math.cos(ang)*armLen,by+Math.sin(ang)*armLen);ctx.stroke();
  ctx.restore();
  if(isSel)drawHandles(p);
  drawLabel(f.mx,f.my-24,closed?'闭合':'断开',closed?'#3a8a5c':'#8a6a4a');
}
function drawLamp(p,isSel){
  const f=segFrame(p),lit=p.litT||0,R=11;
  if(lit>0.01){
    const g=ctx.createRadialGradient(f.mx,f.my,0,f.mx,f.my,R*4.2);
    g.addColorStop(0,'rgba(255,232,120,'+(0.55*lit).toFixed(3)+')');
    g.addColorStop(1,'rgba(255,232,120,0)');
    ctx.fillStyle=g;ctx.beginPath();ctx.arc(f.mx,f.my,R*4.2,0,Math.PI*2);ctx.fill();
  }
  ctx.save();
  ctx.beginPath();ctx.arc(f.mx,f.my,R,0,Math.PI*2);
  ctx.fillStyle=lit>0.5?'#f8e07a':'#cfd2c4';ctx.fill();
  ctx.strokeStyle='rgba(122,134,150,.8)';ctx.lineWidth=1.6;ctx.stroke();
  ctx.strokeStyle='rgba(255,255,255,.75)';ctx.lineWidth=1.2;
  ctx.beginPath();ctx.arc(f.mx-3,f.my-3,R*.42,0,Math.PI*2);ctx.stroke();
  /* 灯座 */
  ctx.strokeStyle='#7a8698';ctx.lineWidth=3;
  ctx.beginPath();ctx.moveTo(f.mx,f.my+R);ctx.lineTo(f.mx,f.my+R+6);ctx.stroke();
  ctx.restore();
  if(isSel)drawHandles(p);
}
function drawDoor(p,isSel){
  const f=segFrame(p),open=p.openT||0;
  const half=f.L/2;
  ctx.save();
  /* 门框 */
  ctx.strokeStyle='rgba(122,106,90,.55)';ctx.lineWidth=8;
  for(const e of [p.a,p.b]){
    const s=e===p.a?1:-1;
    ctx.beginPath();ctx.moveTo(e.x-f.nx*13,e.y-f.ny*13);ctx.lineTo(e.x+f.nx*13,e.y+f.ny*13);ctx.stroke();
  }
  /* 两扇门板：通电时沿轴向收回 */
  const slide=open*half*0.92;
  for(const sgn of [1,-1]){
    const cx=f.mx+f.ux*half*0.5*sgn*(1-slide/half*0.5)-f.ux*slide*sgn*0;
    const w=half*(1-open*0.86);   /* 全开也留一截，玩家仍能看见门框在哪 */
    if(w<2)continue;
    const px=f.mx+sgn*(f.ux*(slide)+f.ux*w/2),py=f.my+sgn*(f.uy*(slide)+f.uy*w/2);
    ctx.strokeStyle=sgn>0?'#8a7a68':'#7a6a5a';ctx.lineWidth=13;ctx.lineCap='butt';
    ctx.beginPath();ctx.moveTo(px-f.ux*w/2,py-f.uy*w/2);ctx.lineTo(px+f.ux*w/2,py+f.uy*w/2);ctx.stroke();
    ctx.strokeStyle='rgba(255,255,255,.32)';ctx.lineWidth=2;
    ctx.beginPath();ctx.moveTo(px-f.ux*w/2-f.nx*4,py-f.uy*w/2-f.ny*4);ctx.lineTo(px+f.ux*w/2-f.nx*4,py+f.uy*w/2-f.ny*4);ctx.stroke();
  }
  /* 指示灯 */
  const lit=p.powered?1:0;
  ctx.beginPath();ctx.arc(f.mx+f.nx*20,f.my+f.ny*20,4,0,Math.PI*2);
  ctx.fillStyle=lit?'#3a8a5c':'#b04a4a';ctx.fill();
  ctx.strokeStyle='rgba(255,255,255,.7)';ctx.lineWidth=1.2;ctx.stroke();
  ctx.restore();
  if(isSel)drawHandles(p);
}

function drawRope(p,isSel){
  const def=COMPONENTS.rope;
  const A=p._a&&p._a.kind!=='point'?p._a:null,B=p._b&&p._b.kind!=='point'?p._b:null;
  const ax=A?A.get()[0]:p.a.x,ay=A?A.get()[1]:p.a.y;
  const bx=B?B.get()[0]:p.b.x,by=B?B.get()[1]:p.b.y;
  const taut=Math.hypot(bx-ax,by-ay)>=Math.hypot(p.b.x-p.a.x,p.b.y-p.a.y)-.5;
  ctx.save();ctx.lineCap='round';
  ctx.strokeStyle='rgba(138,122,90,.85)';ctx.lineWidth=2.2;
  ctx.setLineDash(taut?[]:[5,5]);
  ctx.beginPath();ctx.moveTo(ax,ay);ctx.lineTo(bx,by);ctx.stroke();
  ctx.setLineDash([]);
  ctx.beginPath();ctx.arc(ax,ay,5,0,Math.PI*2);ctx.fillStyle='#8a7a5a';ctx.fill();
  ctx.beginPath();ctx.arc(bx,by,5,0,Math.PI*2);ctx.fillStyle='#8a7a5a';ctx.fill();
  if(isSel){ctx.strokeStyle='rgba(108,140,255,.8)';ctx.lineWidth=1.6;ctx.beginPath();ctx.arc(ax,ay,8,0,Math.PI*2);ctx.stroke();ctx.beginPath();ctx.arc(bx,by,8,0,Math.PI*2);ctx.stroke();}
  const mid={x:(ax+bx)/2,y:(ay+by)/2};
  drawLabel(mid.x,mid.y,'L='+Math.round(Math.hypot(p.b.x-p.a.x,p.b.y-p.a.y)),'#8a7a5a');
  ctx.restore();
}

/* ============ 力可视化 ============ */
function drawMagnetForceLines(){
  if(!state.running&&state.mode!=='run')return;if(!state.settings.showForces)return;
  const ball=focusBody();if(!ball||ball.mag===0)return;
  for(const ef of ball.emForces){
    if(ef.type!=='mag')continue;
    const isAttract=ef.isAttract;const poleColor=ef.poleSign>0?'rgba(224,90,90,.75)':'rgba(74,112,200,.75)';
    const label=isAttract?'吸':'斥';
    ctx.save();ctx.setLineDash([5,4]);ctx.strokeStyle=poleColor;ctx.lineWidth=1.5;ctx.beginPath();ctx.moveTo(ef.x,ef.y);ctx.lineTo(ball.x,ball.y);ctx.stroke();ctx.restore();
    const mx=(ef.x+ball.x)/2,my=(ef.y+ball.y)/2;
    ctx.save();ctx.font='bold 9px '+bodyFont();
    const txt=ef.pole+'·'+label,tw=ctx.measureText(txt).width+8;
    const r=placeChip(mx,my,tw,14);
    ctx.fillStyle=poleColor;roundRectPath(r.x,r.y,tw,14,4);ctx.fill();
    ctx.fillStyle='#fff';ctx.textAlign='center';ctx.textBaseline='middle';ctx.fillText(txt,r.x+tw/2,r.y+7);ctx.restore();
  }
}
function drawElectricPushArrow(){
  if(!state.settings.showForces)return;
  if(!state.running&&state.mode!=='run')return;
  const ball=focusBody();if(!ball||ball.charge===0)return;
  for(const ef of ball.emForces){
    if(ef.type!=='efield')continue;
    const mag=Math.hypot(ef.fx,ef.fy);if(mag<1)continue;
    const ux=ef.fx/mag,uy=ef.fy/mag;
    ctx.save();ctx.strokeStyle=C.fE;ctx.fillStyle=C.fE;ctx.lineWidth=4;ctx.lineCap='round';
    const sx=ball.x+ux*(ball.r+4),sy=ball.y+uy*(ball.r+4);
    const len=Math.min(70,30+Math.sqrt(mag)*.7);
    const ex=sx+ux*len,ey=sy+uy*len;
    ctx.beginPath();ctx.moveTo(sx,sy);ctx.lineTo(ex-ux*8,ey-uy*8);ctx.stroke();
    ctx.beginPath();ctx.moveTo(ex,ey);ctx.lineTo(ex-ux*11-uy*6,ey-uy*11+ux*6);ctx.lineTo(ex-ux*11+uy*6,ey-uy*11-ux*6);ctx.closePath();ctx.fill();
    ctx.font='bold 10px '+bodyFont();
    const txt='F电='+Math.round(mag);const tw=ctx.measureText(txt).width+8;
    const r=placeChip(ex+ux*16,ey+uy*16,tw,16);
    ctx.fillStyle=C.fE;roundRectPath(r.x,r.y,tw,16,4);ctx.fill();
    ctx.fillStyle='#fff';ctx.textAlign='center';ctx.textBaseline='middle';
    ctx.fillText(txt,r.x+tw/2,r.y+8);ctx.restore();
  }
}
function drawForceAnalysis(){
  if(!state.settings.showForces)return;if(state.mode==='edit'&&!state.running)return;
  const focus=focusBody();
  for(let i=0;i<state.bodies.length;i++){
    const b=state.bodies[i];
    if(bodyShape(b)==='circle')drawForceAnalysisFor(b,b===focus);
  }
}
function drawForceAnalysisFor(ball,emph){
  const cx=ball.x,cy=ball.y;const forces=[];
  const Fg=G*ball.mass;forces.push({fx:0,fy:Fg,color:C.fG,label:'mg',value:Fg});
  for(const c of ball.contacts){
    if(c.N>1)forces.push({fx:c.nx*c.N,fy:c.ny*c.N,color:C.fN,label:'N',value:c.N});
    if(c.fric>1&&Math.abs(c.vt)>1){const dir=c.vt>0?-1:1;forces.push({fx:c.tx*dir*c.fric,fy:c.ty*dir*c.fric,color:C.fF,label:'f',value:c.fric});}
    if(c.type==='spring'&&c.vn>0){const sv=c.vn*ball.mass*12;forces.push({fx:c.nx*sv,fy:c.ny*sv,color:C.fS,label:'F弹',value:sv});}
  }
  let fex=0,fey=0,fmx=0,fmy=0,fgx=0,fgy=0,fwx=0,fwy=0;
  for(const ef of ball.emForces){
    if(ef.type==='efield'){fex+=ef.fx;fey+=ef.fy;}
    else if(ef.type==='mag'){fmx+=ef.fx;fmy+=ef.fy;}
    else if(ef.type==='fan'){fwx+=ef.fx;fwy+=ef.fy;}
  }
  if(Math.hypot(fex,fey)>1)forces.push({fx:fex,fy:fey,color:C.fE,label:'F电',value:Math.hypot(fex,fey)});
  if(Math.hypot(fmx,fmy)>1)forces.push({fx:fmx,fy:fmy,color:C.fM,label:'F磁',value:Math.hypot(fmx,fmy)});
  if(Math.hypot(fgx,fgy)>1)forces.push({fx:fgx,fy:fgy,color:C.fGr,label:'F引',value:Math.hypot(fgx,fgy)});
  if(Math.hypot(fwx,fwy)>1)forces.push({fx:fwx,fy:fwy,color:C.boost,label:'F风',value:Math.hypot(fwx,fwy)});
  let maxMag=0;for(const f of forces){const m=Math.hypot(f.fx,f.fy);if(m>maxMag)maxMag=m;}
  if(maxMag<1)return;
  /* 箭头从球面出发，避免压住小球本体 */
  const r0=ball.r+3;
  for(const f of forces){
    const mag=Math.hypot(f.fx,f.fy);if(mag<1)continue;
    const ux=f.fx/mag,uy=f.fy/mag,ratio=Math.sqrt(mag/maxMag);
    const len=Math.max(12,ARROW_MAX_LEN*ratio);
    drawArrow(cx+ux*r0,cy+uy*r0,cx+ux*(r0+len),cy+uy*(r0+len),f.color,emph?f.label:null,emph?f.value:undefined);
  }
  const sp=Math.hypot(ball.vx,ball.vy);
  if(sp>8){const vLen=Math.min(60,20+sp*.04),ux=ball.vx/sp,uy=ball.vy/sp;
    drawArrow(cx+ux*(r0+.5),cy+uy*(r0+.5),cx+ux*(r0+vLen),cy+uy*(r0+vLen),C.fV,emph?'v':null,emph?sp:undefined);}
}

/* 小球飞出画面时，在边缘给出方向与距离提示 */
function drawOffscreenHint(){
  if(state.mode!=='run')return;
  const b=focusBody();if(!b)return;
  if(b.x>-b.r&&b.x<W+b.r&&b.y>-b.r&&b.y<H+b.r)return;
  const px=clamp(b.x,22,W-22),py=clamp(b.y,22,H-22);
  const dx=b.x-px,dy=b.y-py,dl=Math.hypot(dx,dy)||1,ux=dx/dl,uy=dy/dl;
  const dist=Math.round(dl);
  ctx.save();
  const g=ctx.createRadialGradient(px,py,0,px,py,34);
  g.addColorStop(0,'rgba(224,90,90,.22)');g.addColorStop(1,'rgba(224,90,90,0)');
  ctx.fillStyle=g;ctx.beginPath();ctx.arc(px,py,34,0,Math.PI*2);ctx.fill();
  ctx.strokeStyle='rgba(224,90,90,.9)';ctx.fillStyle='rgba(224,90,90,.9)';ctx.lineWidth=2.4;ctx.lineCap='round';
  const sx=px+ux*10,sy=py+uy*10,ex=px+ux*26,ey=py+uy*26;
  ctx.beginPath();ctx.moveTo(sx,sy);ctx.lineTo(ex,ey);ctx.stroke();
  const nx=-uy,ny=ux;
  ctx.beginPath();ctx.moveTo(ex+ux*5,ey+uy*5);
  ctx.lineTo(ex-ux*3+nx*5,ey-uy*3+ny*5);
  ctx.lineTo(ex-ux*3-nx*5,ey-uy*3-ny*5);
  ctx.closePath();ctx.fill();
  ctx.beginPath();ctx.arc(px,py,4.5,0,Math.PI*2);ctx.fillStyle='#e05050';ctx.fill();
  ctx.strokeStyle='rgba(255,255,255,.9)';ctx.lineWidth=1.6;ctx.stroke();
  ctx.restore();
  const txt='球在画面外 '+dist+'px';
  ctx.save();ctx.font='bold 10px '+bodyFont();
  const tw=ctx.measureText(txt).width+12;
  const tx=clamp(px+ux*34-tw/2,6,W-tw-6),ty=clamp(py+uy*34-8,6,H-22);
  ctx.fillStyle='rgba(232,236,243,.95)';roundRectPath(tx,ty,tw,16,5);ctx.fill();
  ctx.fillStyle='#c04848';ctx.textAlign='center';ctx.textBaseline='middle';
  ctx.fillText(txt,tx+tw/2,ty+8);
  ctx.restore();
}

/* ============ 小球 ============ */
/* 拖尾：按年龄分 TRAIL_BANDS 段描边，越靠尾越细越淡；整体亮度再乘速度项。
   单条 polyline 的等宽等透明度读不出"运动"，分段才像速度的残余。 */
function drawTrail(body){
  const b=body;if(!b)return;
  const tr=b.trail;if(!tr||tr.length<2)return;
  const n=tr.length,sp=Math.hypot(b.vx,b.vy);
  const gain=.5+.5*Math.min(1,sp/700);
  ctx.save();ctx.lineCap='round';ctx.lineJoin='round';
  for(let b=0;b<TRAIL_BANDS;b++){
    const i0=Math.floor(b*n/TRAIL_BANDS);
    const i1=Math.min(n-1,Math.floor((b+1)*n/TRAIL_BANDS));
    if(i1<=i0)continue;
    const u=(i0+i1)/(2*Math.max(1,n-1));            /* 0=尾 1=头 */
    const a=(.05+Math.pow(u,1.7)*.58)*gain;
    const s0=Math.max(0,i0-1);                      /* 多带一点，段与段之间不留缝 */
    ctx.beginPath();ctx.moveTo(tr[s0].x,tr[s0].y);
    for(let i=i0;i<=i1;i++)ctx.lineTo(tr[i].x,tr[i].y);
    ctx.strokeStyle='rgba(224,160,80,'+a.toFixed(3)+')';
    ctx.lineWidth=1+u*3.1;ctx.stroke();
  }
  ctx.restore();
}
/* 圆形物体统一由 drawBodies 画，这里只保留入口（历史调用点用） */
function drawBall(){
  for(let i=0;i<state.bodies.length;i++){
    const b=state.bodies[i];
    if(bodyShape(b)==='circle')drawCircleBody(b,b===state.selBody,i);
  }
}

/* ============ 编辑预览 ============ */
function drawDrawingPreview(){
  if(!state.drawing)return;
  ctx.save();ctx.setLineDash([8,6]);ctx.strokeStyle='rgba(108,140,255,.55)';ctx.lineWidth=6;ctx.lineCap='round';
  ctx.beginPath();ctx.moveTo(state.drawing.ax,state.drawing.ay);ctx.lineTo(state.drawing.bx,state.drawing.by);ctx.stroke();ctx.restore();
  const len=dist(state.drawing.ax,state.drawing.ay,state.drawing.bx,state.drawing.by);
  if(len>=MIN_LEN){
    const c=partCost(state.tool,Math.min(len,MAX_LEN));
    let warn='';
    if(state.tool==='efield'&&len<EFIELD_MIN_LEN)warn=' ⚠太短';
    drawLabel((state.drawing.ax+state.drawing.bx)/2,(state.drawing.ay+state.drawing.by)/2-20,'¥'+c+warn,C.sel);
  }
}
function drawEditOverlay(){
  if(state.mode!=='edit')return;
  if(state.editMode==='terrain'){ctx.save();ctx.strokeStyle='rgba(200,140,60,.6)';ctx.lineWidth=2;ctx.setLineDash([10,6]);ctx.strokeRect(6,6,W-12,H-12);ctx.restore();drawLabel(W/2,30,'地形绘制模式','#8a6418');}
  else if(state.editMode==='start')drawLabel(W/2,30,'点击设置起点','#3a70c8');
  else if(state.editMode==='goal'&&!state.devMode)drawLabel(W/2,30,'点击设置终点','#8a6418');
  if(state.pendingTerrain){ctx.save();ctx.strokeStyle='rgba(200,140,60,.75)';ctx.lineWidth=12;ctx.lineCap='round';ctx.beginPath();ctx.moveTo(state.pendingTerrain.ax,state.pendingTerrain.ay);ctx.lineTo(state.pendingTerrain.bx,state.pendingTerrain.by);ctx.stroke();ctx.restore();}
}

/* ============ 主循环 ============ */
function drawBodies(segs){
  const list=state.bodies;if(!list||!list.length)return;
  for(let i=0;i<list.length;i++){
    const b=list[i],sel=b===state.selBody;
    if(bodyShape(b)==='circle'){
      if(state.settings.showTrail)drawTrail(b);
      drawCircleBody(b,sel,i);
      continue;
    }
    const hw=b.w/2,hh=b.h/2,a=b.angle||0;
    ctx.save();
    ctx.translate(b.x,b.y);ctx.rotate(a);
    if(sel){ctx.shadowColor='rgba(108,140,255,.6)';ctx.shadowBlur=12;}
    else{ctx.shadowColor='rgba(163,177,198,.75)';ctx.shadowBlur=8;ctx.shadowOffsetY=5;}
    const mat=BALL_MATERIALS[b.material]||BALL_MATERIALS.plastic;
    ctx.fillStyle=b===state.selBody?'#9db4dc':'#8fa8d0';
    roundRectPath(-hw,-hh,b.w,b.h,4);ctx.fill();
    ctx.shadowColor='transparent';ctx.shadowBlur=0;ctx.shadowOffsetY=0;
    ctx.strokeStyle=sel?'rgba(108,140,255,.9)':'rgba(255,255,255,.7)';ctx.lineWidth=2;
    roundRectPath(-hw+3,-hh+3,b.w-6,b.h-6,3);ctx.stroke();
    ctx.fillStyle='rgba(255,255,255,.92)';
    ctx.font='bold 9px '+bodyFont();ctx.textAlign='center';ctx.textBaseline='middle';
    if(b.charge===1)ctx.fillText('+',0,0);else if(b.charge===-1)ctx.fillText('−',0,0);
    else if(b.mag===1)ctx.fillText('N',0,0);else if(b.mag===-1)ctx.fillText('S',0,0);
    else ctx.fillText('μ='+(b.mu==null?BODY_DEFAULT.mu:b.mu),0,0);
    ctx.restore();
    const st=state.mode==='run'?bodyStatics(b,segs):null;
    let tag=bodyName(i);
    if(st)tag+=st.air?' · 悬空':(st.slide?' · 滑动':' · 静止');
    ctx.save();ctx.font='bold 10px '+bodyFont();
    const tw=ctx.measureText(tag).width+10;
    const r=placeChip(b.x,b.y-hh-12,tw,15,false);
    ctx.fillStyle=sel?'rgba(108,140,255,.16)':'rgba(232,236,243,.95)';
    roundRectPath(r.x,r.y,tw,15,5);ctx.fill();
    ctx.fillStyle=sel?'#4a6ad0':'#5a6577';ctx.textAlign='center';ctx.textBaseline='middle';
    ctx.fillText(tag,r.x+tw/2,r.y+7.5);
    ctx.restore();
  }
}
/* 圆形物体 */
function drawCircleBody(b,sel,i){
  if(b.inEField&&state.mode==='run'){
    const pulse=.6+Math.sin(performance.now()/150)*.4;
    ctx.save();ctx.strokeStyle=`rgba(58,128,160,${.5*pulse})`;ctx.lineWidth=4;
    ctx.beginPath();ctx.arc(b.x,b.y,b.r+8,0,Math.PI*2);ctx.stroke();ctx.restore();
  }
  const mat=BALL_MATERIALS[b.material]||BALL_MATERIALS.plastic;
  ctx.save();
  ctx.shadowColor=sel?'rgba(108,140,255,.6)':'rgba(163,177,198,.7)';ctx.shadowBlur=sel?12:7;ctx.shadowOffsetY=sel?0:4;
  ctx.beginPath();ctx.arc(b.x,b.y,b.r,0,Math.PI*2);ctx.fillStyle=mat.color;ctx.fill();
  ctx.restore();
  const g=ctx.createRadialGradient(b.x-b.r/3,b.y-b.r/3,1,b.x,b.y,b.r);
  g.addColorStop(0,mat.colorHi);g.addColorStop(1,mat.color);
  ctx.beginPath();ctx.arc(b.x,b.y,b.r,0,Math.PI*2);ctx.fillStyle=g;ctx.fill();
  if(sel){ctx.save();ctx.strokeStyle='rgba(108,140,255,.9)';ctx.lineWidth=2;ctx.beginPath();ctx.arc(b.x,b.y,b.r+3,0,Math.PI*2);ctx.stroke();ctx.restore();}
  ctx.fillStyle='rgba(255,255,255,.95)';ctx.font=`bold ${Math.max(9,b.r*.7)}px `+bodyFont();
  ctx.textAlign='center';ctx.textBaseline='middle';
  if(b.charge===1)ctx.fillText('+',b.x,b.y);else if(b.charge===-1)ctx.fillText('−',b.x,b.y);
  else if(b.mag===1)ctx.fillText('N',b.x,b.y);else if(b.mag===-1)ctx.fillText('S',b.x,b.y);
  ctx.font='bold 10px '+bodyFont();
  const tag='物体 '+String.fromCharCode(65+(i%26));
  const tw=ctx.measureText(tag).width+10;
  const r=placeChip(b.x,b.y-b.r-12,tw,15,false);
  ctx.fillStyle=sel?'rgba(108,140,255,.16)':'rgba(232,236,243,.95)';
  roundRectPath(r.x,r.y,tw,15,5);ctx.fill();
  ctx.fillStyle=sel?'#4a6ad0':'#5a6577';ctx.textAlign='center';ctx.textBaseline='middle';
  ctx.fillText(tag,r.x+tw/2,r.y+7.5);
}
/* 方块受力箭头：选中的那块画全（mg / N / f / 合力），其余只画一条合力 */
function drawBodyForces(segs){
  if(!state.settings.showBodyForces)return;
  if(state.mode!=='run')return;
  const list=state.bodies;if(!list||!list.length)return;
  for(let i=0;i<list.length;i++){
    const b=list[i];
    if(bodyShape(b)==='circle')continue;      /* 圆形的力箭头由 drawForceAnalysis 负责 */
    const st=bodyStatics(b,segs),sel=b===state.selBody;
    const scale=(sel?70:38)/Math.max(st.mg,1);
    const half=Math.max(b.w,b.h)/2+4;
    const arrow=(fx,fy,color,label,val)=>{
      const mag=Math.hypot(fx,fy);if(mag<1)return;
      const ux=fx/mag,uy=fy/mag;
      const x1=b.x+ux*half,y1=b.y+uy*half;
      const len=Math.min(90,mag*scale);
      drawArrow(x1,y1,x1+ux*len,y1+uy*len,color,label,val);
    };
    /* 重力永远有 */
    arrow(0,st.mg,C.fG,sel?'mg':null,st.mg);
    if(!st.air){
      arrow(st.nx*st.N,st.ny*st.N,C.fN,sel?'N':null,st.N);
      /* 摩擦：与切向速度/下滑趋势相反 */
      const sgn=st.slide?(st.vt!==0?-Math.sign(st.vt):-Math.sign(st.gt)):0;
      if(st.f>1&&sgn!==0)arrow(st.tx*sgn*st.f,st.ty*sgn*st.f,C.fF,sel?'f':null,st.f);
      /* 合力只画选中的那块，避免一堆方块时糊成一片 */
      if(sel&&st.net>1){
        const at=st.gt-(st.slide?Math.sign(st.vt)*st.f:Math.sign(st.gt)*st.f);
        arrow(st.tx*at,st.ty*at,'#7a5aa8','F合',st.net);
      }
    }else if(sel){
      drawLabel(b.x,b.y+half+16,'悬空 a=g','#8a6418');
    }
  }
}
function render(){
  resetLabelBoxes();
  const sh=shakeOffset(_perfNow());
  ctx.save();if(sh)ctx.translate(sh.x,sh.y);
  const gl=gridLayer();if(gl)ctx.drawImage(gl,0,0,W,H);else drawGrid();
  const tl=terrainLayer();if(tl)ctx.drawImage(tl,0,0,W,H);else drawTerrain();
  drawStart();drawGoal();
  for(const p of state.parts)drawPart(p,p===state.selected);
  /* 只有画方块时才需要线段表；没有方块的关卡省掉这次重建 */
  const wsegs=(state.bodies&&state.bodies.length)?getSegments():null;
  drawDrawingPreview();drawBodies(wsegs);drawMagnetForceLines();drawElectricPushArrow();drawForceAnalysis();drawBodyForces(wsegs);drawOffscreenHint();drawEditOverlay();
  ctx.restore();
}
/* 固定时间步推进：把帧时间累加到 acc，按 DT 逐步模拟。
   - 每帧只构建一次线段表，供本帧所有子步共用
   - 积压超过 MAX_SUBSTEP 时丢弃（防螺旋死亡），否则永远保留余数，不丢时间 */
function stepSimulation(frameDt){
  const st=state.settings;
  let dt=frameDt*(st.timeScale||1);
  if(dt>MAX_FRAME_SIM)dt=MAX_FRAME_SIM;
  state.acc+=dt;
  const cap=MAX_FRAME_SIM*MAX_TIME_SCALE;
  if(state.acc>cap)state.acc=cap;
  updateCircuit(dt);
  const segs=getSegments(),g=currentLevel().goal,bodies=state.bodies;
  let steps=0;
  while(state.acc>=DT&&steps<MAX_SUBSTEP){
    physicsStep(DT,segs);
    state.acc-=DT;state.elapsed+=DT;steps++;
    let done=false,stabbed=false,alive=false;
    for(let i=0;i<bodies.length;i++){
      const b=bodies[i];
      if(!state.devMode&&dist(b.x,b.y,g.x,g.y)<g.r+(b.r||12)){done=true;break;}
      if(b.stabbed){stabbed=true;break;}
      if(!(b.y>H+120||b.x<-300||b.x>W+300))alive=true;
    }
    if(done){finish();break;}
    if(stabbed){state.running=false;state.mode='edit';toast('碰到尖刺，本次尝试失败');resetBall();syncUI();break;}
    if(!alive||state.elapsed>20){
      if(state.learnOn){state.running=false;break;}   /* 学习模式：停住保留画面，不重置 */
      state.running=false;state.mode='edit';resetBall();syncUI();break;}
  }
  if(steps>=MAX_SUBSTEP)state.acc=0;
  /* 所有物体都几乎不动 → 自动暂停 */
  if(state.settings.autoPause&&state.running&&state.mode==='run'){
    let slow=true;
    for(let i=0;i<bodies.length;i++){if(Math.hypot(bodies[i].vx,bodies[i].vy)>=STILL_SPEED){slow=false;break;}}
    if(slow)state.stillT+=steps*DT;else state.stillT=0;
    if(state.stillT>=STILL_TIME){
      state.running=false;state.stillPaused=true;
      toast(`物体已静止 ${STILL_TIME} 秒，已自动暂停`);
      syncUI();
    }
  }
  return steps;
}
function loop(t){
  requestAnimationFrame(loop);if(!state.lastT)state.lastT=t;
  let dt=(t-state.lastT)/1000;state.lastT=t;
  if(dt<0)dt=0;if(dt>.1)dt=.1;
  /* 菜单盖住画面时游戏侧整个停摆：只画菜单小动画。
     背后的画布保留上一帧，被 CSS 的 backdrop-filter 糊住，看起来没区别，
     但省掉整张 960×600 的场景重绘，也不会每帧触发一次背景模糊。 */
  if(state.mode==='run'&&state.running){stepSimulation(dt);updateStatusText();}
  else if(!state.menuOpen)updateCircuit(dt);    /* 菜单开着就别做电路/DOM 的活了 */
  if(state.menuOpen){drawMenuHero(t);return;}   /* 菜单盖住了：只画小动画，场景不重绘 */
  render();
  if(state.mode==='run')updateDetailPanel();
  if(PW.open)drawPreviewFrame(t);
}
function stepOnce(){if(state.mode!=='run')return;state.running=false;physicsStep(DT);state.elapsed+=DT;updateStatusText();updateDetailPanel();syncUI();}

/* ============ 交互 ============ */
function toWorld(e){const r=cv.getBoundingClientRect();return{x:(e.clientX-r.left)*(W/r.width),y:(e.clientY-r.top)*(H/r.height)};}
function hitPart(pt){for(let i=state.parts.length-1;i>=0;i--){const p=state.parts[i];if(p.fixed&&!state.devMode)continue;   /* 沙盒里关卡自带的装置也能选/删 */const c=closestOnSeg(pt.x,pt.y,p.a.x,p.a.y,p.b.x,p.b.y);if(dist(pt.x,pt.y,c.x,c.y)<22)return p;}return null;}
function hitHandle(pt){if(!state.selected)return null;if(dist(pt.x,pt.y,state.selected.a.x,state.selected.a.y)<18)return'a';if(dist(pt.x,pt.y,state.selected.b.x,state.selected.b.y)<18)return'b';return null;}
function hitBody(pt){
  const list=state.bodies||[];
  for(let i=list.length-1;i>=0;i--){
    const b=list[i];
    if(bodyShape(b)==='circle'){if(Math.hypot(pt.x-b.x,pt.y-b.y)<=b.r+4)return b;continue;}
    const hw=b.w/2+3,hh=b.h/2+3,a=-(b.angle||0);
    const rx=pt.x-b.x,ry=pt.y-b.y;
    const lx=rx*Math.cos(a)-ry*Math.sin(a),ly=rx*Math.sin(a)+ry*Math.cos(a);
    if(Math.abs(lx)<=hw&&Math.abs(ly)<=hh)return b;
  }
  return null;
}
function deletePart(p){
  if(!p)return;
  if(p.fixed&&!state.devMode)return;          /* 普通关卡里关卡自带的装置删不掉 */
  pushUndo();
  state.parts=state.parts.filter(x=>x!==p);
  if(state.selected===p)state.selected=null;
  refreshProps();syncUI();
}
function selectBody(b){state.selBody=b;state.selected=null;refreshProps();refreshBodyList();refreshObjPanel();syncUI();}
function deleteBody(b){
  const lv=currentLevel();
  pushUndo();
  lv.bodies=(lv.bodies||[]).filter(x=>x!==b);
  syncBodiesFromLevel();
  if(state.selBody===b)state.selBody=null;
  refreshProps();refreshBodyList();syncUI();
}
function addBodyAt(x,y,shape){
  const lv=currentLevel();
  if(!Array.isArray(lv.bodies))lv.bodies=[];
  const isCircle=shape==='circle';
  const b=bodyNorm({shape:isCircle?'circle':'box',material:'plastic',
    x:Math.round(x),y:Math.round(y),mu:BODY_DEFAULT.mu,added:true,
    ...(isCircle?{size:'medium'}:{w:BODY_DEFAULT.w,h:BODY_DEFAULT.h,angle:0}),
    vx:0,vy:0,onGround:false,gnx:0,gny:0,touching:0});
  lv.bodies.push(b);
  syncBodiesFromLevel();
  state.selBody=b;state.selected=null;
  refreshProps();refreshBodyList();refreshObjPanel();
  return b;
}

cv.addEventListener('pointerdown',e=>{
  if(state.mode!=='edit')return;const pt=toWorld(e);
  try{cv.setPointerCapture(e.pointerId);}catch(err){}   /* 合成事件没有真实 pointerId */
  if(state.editMode==='start'){currentLevel().start={x:pt.x,y:pt.y};state.editMode='place';syncEditorUI();return;}
  if(state.editMode==='goal'){
    if(state.devMode){toast('开发者模式不判定终点：这里不需要终点');state.editMode='place';syncEditorUI();return;}
    currentLevel().goal.x=pt.x;currentLevel().goal.y=pt.y;state.editMode='place';syncEditorUI();return;
  }
  if(state.editMode==='terrain'){state.pendingTerrain={ax:pt.x,ay:pt.y,bx:pt.x,by:pt.y};return;}
  const h=hitHandle(pt);if(h){state.dragHandle=h;return;}
  /* 方块优先：它画在装置上层 */
  const hb=hitBody(pt);
  if(hb){pushUndo();selectBody(hb);state.dragBody={b:hb,dx:hb.x-pt.x,dy:hb.y-pt.y};return;}
  if(state.tool==='block'||state.tool==='circle'){
    pushUndo();
    const nb=addBodyAt(pt.x,pt.y,state.tool==='circle'?'circle':'box');
    state.dragBody={b:nb,dx:0,dy:0};
    return;
  }
  const p=hitPart(pt);
  if(p){
    if(p.type==='coil'&&state.selected===p){p.active=!p.active;return;}
    if(p.type==='switch'&&state.selected===p){p.closed=!p.closed;updateCircuit(1);refreshProps();return;}
    state.selected=p;state.selBody=null;
    state.dragPart={part:p,offsetAX:p.a.x-pt.x,offsetAY:p.a.y-pt.y,offsetBX:p.b.x-pt.x,offsetBY:p.b.y-pt.y};
    refreshProps();return;
  }
  state.selected=null;state.selBody=null;refreshProps();refreshBodyList();
  state.drawing={ax:pt.x,ay:pt.y,bx:pt.x,by:pt.y};
});
cv.addEventListener('pointermove',e=>{
  if(state.mode!=='edit')return;const pt=toWorld(e);
  if(state.editMode==='terrain'&&state.pendingTerrain){state.pendingTerrain.bx=pt.x;state.pendingTerrain.by=pt.y;return;}
  if(state.dragBody){const b=state.dragBody.b;b.x=pt.x+state.dragBody.dx;b.y=pt.y+state.dragBody.dy;bodySyncOrigin(b);return;}
  if(state.dragHandle&&state.selected){
    let nx=pt.x,ny=pt.y;const sel=state.selected,other=state.dragHandle==='a'?sel.b:sel.a;
    let len=dist(nx,ny,other.x,other.y);
    if(len>MAX_LEN){const k=MAX_LEN/len;nx=other.x+(nx-other.x)*k;ny=other.y+(ny-other.y)*k;len=MAX_LEN;}
    if(len<MIN_LEN)return;
    sel[state.dragHandle].x=nx;sel[state.dragHandle].y=ny;sel.cost=partCost(sel.type,len);refreshProps();syncUI();return;
  }
  if(state.dragPart){const dp=state.dragPart,p=dp.part;p.a.x=pt.x+dp.offsetAX;p.a.y=pt.y+dp.offsetAY;p.b.x=pt.x+dp.offsetBX;p.b.y=pt.y+dp.offsetBY;syncUI();return;}
  if(state.drawing){
    state.drawing.bx=pt.x;state.drawing.by=pt.y;
    const len=dist(state.drawing.ax,state.drawing.ay,state.drawing.bx,state.drawing.by);
    if(len>MAX_LEN){const k=MAX_LEN/len;state.drawing.bx=state.drawing.ax+(state.drawing.bx-state.drawing.ax)*k;state.drawing.by=state.drawing.ay+(state.drawing.by-state.drawing.ay)*k;}
  }
});
cv.addEventListener('pointerup',e=>{
  if(state.mode!=='edit')return;
  if(state.editMode==='terrain'&&state.pendingTerrain){
    const len=dist(state.pendingTerrain.ax,state.pendingTerrain.ay,state.pendingTerrain.bx,state.pendingTerrain.by);
    if(len>=20)currentLevel().terrain.push({a:{x:state.pendingTerrain.ax,y:state.pendingTerrain.ay},b:{x:state.pendingTerrain.bx,y:state.pendingTerrain.by}});
    state.pendingTerrain=null;return;
  }
  if(state.dragHandle){
    if(state.selected&&state.selected.motion)partSyncOrigin(state.selected);
    state.dragHandle=null;syncUI();return;
  }
  if(state.dragBody){
    bodySyncOrigin(state.dragBody.b);
    state.dragBody=null;refreshProps();refreshBodyList();syncUI();return;
  }
  if(state.dragPart){
    const dp=state.dragPart.part;if(dp&&dp.motion)partSyncOrigin(dp);
    pushUndo();state.dragPart=null;syncUI();return;
  }
  if(state.drawing){
    const len=dist(state.drawing.ax,state.drawing.ay,state.drawing.bx,state.drawing.by);
    if(len>=MIN_LEN){
      if(state.tool==='efield'&&len<EFIELD_MIN_LEN){
        $('alertToast').textContent='电场区太短！至少需要 '+EFIELD_MIN_LEN+'px 才能生效。';
        $('alertToast').classList.add('show');
        setTimeout(()=>$('alertToast').classList.remove('show'),2500);
        state.drawing=null;syncUI();return;
      }
      pushUndo();
      const np={type:state.tool,a:{x:state.drawing.ax,y:state.drawing.ay},b:{x:state.drawing.bx,y:state.drawing.by},cost:partCost(state.tool,len),cd:0};
      if(state.tool==='spring')np.k=state.settings.springK;
      if(state.tool==='belt')np.speed=state.settings.beltSpeed;
      if(state.tool==='fan')np.fanPower=state.settings.fanPower;
      if(state.tool==='magnet')np.magK=state.settings.magK;
      if(state.tool==='efield'){np.efield=state.settings.efield;np.efieldDir='attract';}
      if(state.tool==='coil'){np.magK=state.settings.magK;np.active=true;}
      if(state.tool==='rotor')setPartMotion(np,'spin',{spin:2});
      if(state.tool==='piston')setPartMotion(np,'slide',{amp:40,freq:.6});
      state.parts.push(np);state.selected=np;refreshProps();
    }
    state.drawing=null;syncUI();
  }
});
window.addEventListener('keydown',e=>{
  if(state.menuOpen&&e.key==='Enter'){e.preventDefault();startFromMenu();return;}
  if((e.key==='Delete'||e.key==='Backspace')&&state.mode==='edit'&&state.editMode==='place'){
    if(state.selBody){deleteBody(state.selBody);return;}
    if(!state.selected)return;
    deletePart(state.selected);
  }
  if(e.key===' '&&state.mode==='run'){e.preventDefault();state.running=!state.running;if(state.running){state.stillT=0;state.stillPaused=false;}syncUI();}
  if((e.ctrlKey||e.metaKey)&&e.key==='z'){e.preventDefault();if(e.shiftKey)redo();else undo();}
  if(e.key==='Escape'){
    if(settingsOpen()){closeSettings();return;}
    if(tutLayer.classList.contains('show')){endTutorial();return;}
    if($('startMenu').classList.contains('show')){closeStartMenu();return;}
    if(PW.open){closePreview();return;}
    if($('modal').classList.contains('show'))hideModal();
    else if(state.editMode!=='place'){state.editMode='place';syncEditorUI();}
  }
});

/* ============ UI ============ */
document.querySelectorAll('.tab').forEach(t=>{
  t.addEventListener('click',()=>{
    document.querySelectorAll('.tab').forEach(x=>x.classList.remove('on'));
    document.querySelectorAll('.tab-panel').forEach(x=>x.classList.remove('show'));
    t.classList.add('on');$(t.dataset.panel).classList.add('show');
    tabRailSync(false);
  });
});

/* 标签软垫滑块：指数跟随（1-exp(-k·dt)），滑过去、到点即停。
   这里刻意不用弹簧——它属于"跟随"而不是"落地"，过冲会读成故障。 */
const REDUCE_MOTION=(window.matchMedia?window.matchMedia('(prefers-reduced-motion: reduce)'):{matches:false});
const TABRAIL={x:0,y:0,raf:0,last:0};
function tabRailActive(){
  const t=document.querySelector('.tab.on');
  return t?{x:t.offsetLeft,y:t.offsetTop,w:t.offsetWidth,h:t.offsetHeight}:null;
}
function tabRailPaint(x,y,w,h){
  const r=$('tabRail');if(!r)return;
  r.style.width=w+'px';r.style.height=h+'px';
  r.style.transform='translate3d('+x+'px,'+y+'px,0)';
}
function tabRailStop(){if(TABRAIL.raf){cancelAnimationFrame(TABRAIL.raf);TABRAIL.raf=0;}}
function tabRailSync(snap){
  const g=tabRailActive(),r=$('tabRail');if(!g||!r||!g.w)return;
  if(snap||REDUCE_MOTION.matches){
    tabRailStop();TABRAIL.x=g.x;TABRAIL.y=g.y;tabRailPaint(g.x,g.y,g.w,g.h);return;
  }
  TABRAIL.y=g.y;tabRailPaint(TABRAIL.x,TABRAIL.y,g.w,g.h);
  if(!TABRAIL.raf){TABRAIL.last=performance.now();TABRAIL.raf=requestAnimationFrame(tabRailTick);}
}
function tabRailTick(now){
  const g=tabRailActive(),r=$('tabRail');
  if(!r||!g){TABRAIL.raf=0;return;}
  const dt=Math.min(1/30,(now-TABRAIL.last)/1000)||1/60;TABRAIL.last=now;
  TABRAIL.x+=(g.x-TABRAIL.x)*(1-Math.exp(-24*dt));
  TABRAIL.y=g.y;
  if(Math.abs(g.x-TABRAIL.x)<0.2){TABRAIL.x=g.x;tabRailPaint(g.x,g.y,g.w,g.h);TABRAIL.raf=0;return;}
  tabRailPaint(TABRAIL.x,g.y,g.w,g.h);
  TABRAIL.raf=requestAnimationFrame(tabRailTick);
}
function currentObj(){return state.selBody||state.bodies[0]||null;}
function buildBallMaterials(){
  const grid=$('ballMaterials');grid.innerHTML='';
  Object.entries(BALL_MATERIALS).forEach(([key,mat])=>{
    const btn=document.createElement('button');
    btn.className='card ball';btn.dataset.mat=key;
    btn.innerHTML=`<span class="ico"><svg viewBox="0 0 24 24">${mat.icon}</svg></span><span>${mat.name}</span><span class="sub">m=${mat.mass}</span>`;
    btn.title=mat.desc;
    btn.addEventListener('click',()=>{
      const b=currentObj();if(!b)return;
      b.material=key;refreshBodyDims(b);
      refreshBodyList();refreshObjPanel();refreshEMStatus();refreshProps();syncUI();
      openPreview('mat:'+key,btn);
    });
    grid.appendChild(btn);
  });
}
function buildBallSizes(){
  const grid=$('ballSizes');grid.innerHTML='';
  Object.entries(BALL_SIZES).forEach(([key,sz])=>{
    const btn=document.createElement('button');
    btn.className='card ball';btn.dataset.size=key;
    const rr=key==='small'?5:key==='medium'?7:9;
    btn.innerHTML=`<span class="ico"><svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="${rr}"/></svg></span><span>${sz.name}</span>`;
    btn.addEventListener('click',()=>{
      const b=currentObj();if(!b)return;
      if(bodyShape(b)!=='circle'){toast('方形物体用「边长」调大小');return;}
      b.size=key;refreshBodyDims(b);
      refreshBodyList();refreshObjPanel();refreshEMStatus();refreshProps();syncUI();
      openPreview('size:'+key,btn);
    });
    grid.appendChild(btn);
  });
}
function refreshObjPanel(){
  const b=currentObj();if(!b)return;
  const shape=bodyShape(b);
  document.querySelectorAll('#objShape .seg').forEach(el=>el.classList.toggle('on',el.dataset.shape===shape));
  document.querySelectorAll('#ballMaterials .card').forEach(el=>el.classList.toggle('on',el.dataset.mat===b.material));
  document.querySelectorAll('#ballSizes .card').forEach(el=>{
    el.classList.toggle('on',el.dataset.size===b.size&&shape==='circle');
    el.style.opacity=shape==='circle'?'':'0.45';
  });
  const circle=shape==='circle';
  /* 圆形只看直径（大小），方形才看边长和摩擦：不相关的行直接收起，面板不至于太长 */
  const sizes=$('ballSizes');
  if(sizes){
    sizes.style.display=circle?'':'none';
    const st=sizes.previousElementSibling;
    /* 标题一直留着，否则方块模式下这一列没有抬头 */
    if(st&&st.classList&&st.classList.contains('section-title'))st.style.display='';
  }
  const w=$('obj_w');
  if(w){w.value=Math.round(b.w||BODY_DEFAULT.w);const t=$('obj_w_v');if(t)t.textContent=Math.round(b.w||BODY_DEFAULT.w)+'px';if(w.parentElement)w.parentElement.style.display=circle?'none':'';}
  const mu=$('obj_mu');
  if(mu){const m=(b.mu==null?BODY_DEFAULT.mu:b.mu);mu.value=m;const t=$('obj_mu_v');if(t)t.textContent=m.toFixed(2);if(mu.parentElement)mu.parentElement.style.display=circle?'none':'';}
}
function refreshBallTab(){refreshObjPanel();}
function refreshEMStatus(){
  const ball=currentObj();if(!ball)return;
  const magLine=ball.mag!==0?`<div><span class="k">磁力</span> <span class="ok">✓（${ball.mag===1?'N 极':ball.mag===-1?'S 极':'铁磁'}）</span></div>`:`<div><span class="k">磁力</span> <span class="warn">✗ 无磁性</span></div>`;
  const eLine=ball.charge!==0?`<div><span class="k">电场</span> <span class="ok">✓（q=${ball.charge>0?'+1':'−1'}）</span></div>`:`<div><span class="k">电场</span> <span class="warn">✗ 无电荷</span></div>`;
  $('emStatus').innerHTML=magLine+eLine;
}
function setDockHint(){
  const el=$('dockHint');if(!el)return;
  const t=state.tool;
  if(t==='circle'||t==='block'){
    el.innerHTML='当前工具：<b>'+(t==='circle'?'圆形物体':'方形物体')+'</b> · 点画布连续放置，点已有物体可拖动';
  }else if(COMPONENTS[t]){
    el.innerHTML='当前工具：<b>'+COMPONENTS[t].name+'</b> · 在画布上按住拖动放置';
  }else{
    el.textContent='选一个装置，然后在画布上按住拖动放置';
  }
}
function buildPartsGrid(){
  const mech=$('partsMech'),em=$('partsEM'),circ=$('partsCirc');
  mech.innerHTML='';em.innerHTML='';if(circ)circ.innerHTML='';
  function makeBtn(type,cls){
    const def=COMPONENTS[type];const btn=document.createElement('button');
    btn.className='card '+(cls||'')+(type===state.tool?' on':'');btn.dataset.type=type;
    btn.innerHTML=`<span class="ico"><svg viewBox="0 0 24 24">${def.icon}</svg></span><span>${def.name}</span>`;
    btn.title=def.desc;
    btn.addEventListener('click',()=>{
      document.querySelectorAll('.card[data-type]').forEach(x=>x.classList.remove('on'));
      btn.classList.add('on');state.tool=type;setDockHint();
      openPreview('part:'+type,btn);
      if(type==='efield' && (!currentObj()||currentObj().charge===0)){
        $('alertToast').textContent='注意：当前小球无电荷，不受电场力！请到“小球”标签切换为正/负电荷。';
        $('alertToast').classList.add('show');
        setTimeout(()=>$('alertToast').classList.remove('show'),4000);
      }
    });
    return btn;
  }
  MECH_PARTS.forEach(t=>mech.appendChild(makeBtn(t,'')));
  EM_PARTS.forEach(t=>em.appendChild(makeBtn(t,'mag')));
  if(circ)CIRC_PARTS.forEach(t=>circ.appendChild(makeBtn(t,'dev')));
  buildBodyGrid();
}
$('btnToggleForce').addEventListener('click',()=>{state.settings.showForces=!state.settings.showForces;$('btnToggleForce').classList.toggle('on',state.settings.showForces);});
$('btnToggleBodyForce').addEventListener('click',()=>{state.settings.showBodyForces=!state.settings.showBodyForces;$('btnToggleBodyForce').classList.toggle('on',state.settings.showBodyForces);});
$('btnToggleField').addEventListener('click',()=>{state.settings.showField=!state.settings.showField;$('btnToggleField').classList.toggle('on',state.settings.showField);});
$('btnToggleTrail').addEventListener('click',()=>{state.settings.showTrail=!state.settings.showTrail;$('btnToggleTrail').classList.toggle('on',state.settings.showTrail);});
$('btnToggleRef').addEventListener('click',()=>{state.settings.showRef=!state.settings.showRef;$('btnToggleRef').classList.toggle('on',state.settings.showRef);});
$('btnToggleAutoPause').addEventListener('click',()=>{state.settings.autoPause=!state.settings.autoPause;$('btnToggleAutoPause').classList.toggle('on',state.settings.autoPause);});
$('btnResetBall').addEventListener('click',()=>{
  const lv=currentLevel(),db=lv.defaultBall||{};
  const p=currentObj();if(!p)return;
  pushUndo();
  p.shape='circle';p.material=db.material||'plastic';p.size=db.size||'medium';
  refreshBodyDims(p);
  refreshBodyList();refreshObjPanel();refreshEMStatus();refreshProps();syncUI();
});
/* 形状切换：圆形 ↔ 方形，任何物体都能换 */
document.querySelectorAll('#objShape .seg').forEach(seg=>{
  seg.addEventListener('click',()=>{
    const b=currentObj();if(!b)return;
    const shape=seg.dataset.shape;
    if(bodyShape(b)===shape)return;
    pushUndo();
    b.shape=shape;
    if(shape==='box'){if(!b.w)b.w=BODY_DEFAULT.w;if(!b.h)b.h=b.w;if(b.angle==null)b.angle=0;}
    else{if(!b.size)b.size='medium';}
    refreshBodyDims(b);
    refreshBodyList();refreshObjPanel();refreshProps();syncUI();
    toast(shape==='circle'?'已换成圆形物体':'已换成方形物体');
  });
});
$('obj_w').addEventListener('input',e=>{
  const b=currentObj();if(!b)return;
  const v=+e.target.value;
  b.w=v;b.h=v;b.ox=b.x;b.oy=b.y;
  refreshBodyDims(b);
  $('obj_w_v').textContent=v+'px';
  refreshProps();syncUI();
});
$('obj_mu').addEventListener('input',e=>{
  const b=currentObj();if(!b)return;
  b.mu=+e.target.value;
  $('obj_mu_v').textContent=(+e.target.value).toFixed(2);
  /* 摩擦是方块属性；圆形物体贴地时用的是场景摩擦，这里只是存着备用 */
  if(bodyShape(b)==='box')b.mu=+e.target.value;
  refreshProps();syncUI();
});
/* 没有主角可设：任何物体进终点都算通关 */
$('btnUndo').addEventListener('click',undo);
$('btnUndo').addEventListener('click',undo);
$('btnRedo').addEventListener('click',redo);
$('btnClearAll').addEventListener('click',()=>{
  if(state.mode!=='edit')return;
  pushUndo();
  state.parts=state.devMode?[]:state.parts.filter(p=>p.fixed);   /* 沙盒里连关卡自带装置一起清掉 */
  state.selected=null;refreshProps();syncUI();
});

const bindSlider=(id,prop,vid,transform=v=>v)=>{$(id).addEventListener('input',e=>{state.settings[prop]=+e.target.value;$(vid).textContent=transform(+e.target.value);});};
bindSlider('g_k','springK','g_k_v');
bindSlider('g_v','beltSpeed','g_v_v');
bindSlider('g_f','fanPower','g_f_v');
bindSlider('em_magK','magK','em_magK_v',v=>Math.round(v/1000000)+'M');
bindSlider('em_E','efield','em_E_v');

/* 属性面板刷新（重做） */
/* ============ 方块面板 ============ */
const BOX_ICON='<rect x="4" y="4" width="16" height="16" rx="2"/><path d="M4 12h16M12 4v16"/>';
function buildBodyGrid(){
  const grid=$('partsBody');if(!grid)return;
  grid.innerHTML='';
  const mk=(tool,icon,label,sub,tip)=>{
    const btn=document.createElement('button');
    btn.className='card'+(state.tool===tool?' on':'');
    btn.dataset.type=tool;
    btn.innerHTML=`<span class="ico"><svg viewBox="0 0 24 24">${icon}</svg></span><span>${label}</span><span class="sub">${sub}</span>`;
    btn.title=tip;
    btn.addEventListener('click',()=>{
      document.querySelectorAll('.card[data-type]').forEach(x=>x.classList.remove('on'));
      btn.classList.add('on');
      state.tool=tool;setDockHint();
      toast('点画布放置物体，可连续放多个；点已有的物体可以拖动');
    });
    grid.appendChild(btn);
  };
  mk('circle','<circle cx="12" cy="12" r="7"/>','放置圆形','球 · 滚','放一个圆形物体');
  mk('block',BOX_ICON,'放置方形','块 · 滑','放一个方形物体');
}

function forceBars(st){
  const mx=Math.max(st.mg,st.N,st.f,st.net,1);
  const bar=(n,v,c)=>`<div class="bx-force"><span>${n}</span><span class="sbar"><i style="width:${Math.min(100,v/mx*100)}%;background:${c}"></i></span><b>${v.toFixed(0)}</b></div>`;
  return bar('mg',st.mg,C.fG)+bar('N',st.N,C.fN)+bar('f',st.f,C.fF)+bar('F合',st.net,'#7a5aa8');
}
function bodyLabel(b){return bodyName(state.bodies.indexOf(b));}
function refreshBodyList(){
  const list=$('bodyList'),info=$('bodyInfo');
  if(!list)return;
  const bodies=state.bodies||[];
  let bcost=0;for(const b of bodies)if(b.added)bcost+=bodyCost(b);
  if(info)info.innerHTML=`<div><span class="k">物体</span><span class="v">${bodies.length} 个</span></div>`+
    (bcost?`<div><span class="k">造价</span><span class="v">${bcost}</span></div>`:'')+
    `<div><span class="k">选中</span><span class="v">${state.selBody?bodyLabel(state.selBody):'—'}</span></div>`;
  list.innerHTML='';
  if(!bodies.length){
    const e=document.createElement('div');e.className='body-empty';
    e.textContent='这个关卡还没有物体。用上面的「放置圆形 / 方形」放一个。';
    list.appendChild(e);return;
  }
  bodies.forEach((b,i)=>{
    const mat=(BALL_MATERIALS[b.material]||BALL_MATERIALS.plastic).name;
    const shape=bodyShape(b)==='circle'?'●':'■';
    const row=document.createElement('div');
    row.className='body-row'+(b===state.selBody?' on':'');
    row.innerHTML=`<b>${String.fromCharCode(65+(i%26))}</b><span>${shape} ${mat}</span><span class="bl-v" id="blV${i}">—</span>`;
    row.addEventListener('click',()=>selectBody(b));
    list.appendChild(row);
  });
  updateBodyRows();
  refreshObjPanel();
}
function updateBodyRows(){
  const bodies=state.bodies||[];
  if(!bodies.length)return;
  const segs=state.mode==='run'?getSegments():null;   /* 一次构建，别每块各建一遍 */
  for(let i=0;i<bodies.length;i++){
    const el=$('blV'+i);if(!el)continue;
    if(state.mode!=='run'){el.textContent='—';el.removeAttribute&&el.removeAttribute('data-st');continue;}
    const st=bodyStatics(bodies[i],segs);
    el.textContent=st.air?'悬空 a=g':`N${Math.round(st.N)} f${Math.round(st.f)} a${Math.round(st.a)}`;
    el.dataset.st=st.air?'air':(st.slide?'slide':'rest');
  }
}

function updateBodyRows(){
  const bodies=state.bodies||[];
  if(!bodies.length)return;
  const segs=state.mode==='run'?getSegments():null;   /* 一次构建，别每块各建一遍 */
  for(let i=0;i<bodies.length;i++){
    const el=$('blV'+i);if(!el)continue;
    if(state.mode!=='run'){el.textContent='—';el.removeAttribute&&el.removeAttribute('data-st');continue;}
    const st=bodyStatics(bodies[i],segs);
    /* 每块单独一行读数：静止/滑动 + N / f / a */
    el.textContent=st.air?'悬空 a=g':`N${Math.round(st.N)} f${Math.round(st.f)} a${Math.round(st.a)}`;
    el.dataset.st=st.air?'air':(st.slide?'slide':'rest');
  }
}
function refreshBodyLive(){
  const b=state.selBody;if(!b)return;
  if(bodyShape(b)==='circle'){
    const pos=$('bx_pos');if(pos)pos.textContent=Math.round(b.x)+','+Math.round(b.y);
    return;
  }
  const st=state.mode==='run'?bodyStatics(b):null;
  const ana=$('bx_ana');
  if(ana)ana.innerHTML=st?`θ=${st.theta.toFixed(1)}° · tanθ=${st.tanT.toFixed(2)} · μ=${st.mu.toFixed(2)}<br>N=${st.N.toFixed(0)} · f=${st.f.toFixed(0)} · a=${st.a.toFixed(0)}`:'运行后显示这块的受力分解';
  const fb=$('bxForces');if(fb)fb.innerHTML=st?forceBars(st):'';
  const tip=$('bxTip');if(tip)tip.innerHTML=st?bodyAdvice(b,st):'点运行，这里会算出支撑力 N、摩擦 f 和加速度 a。';
  const pos=$('bx_pos');if(pos)pos.textContent=Math.round(b.x)+','+Math.round(b.y);
  const mm=$('bx_mass');
  if(mm)mm.textContent=bodyMass(b).toFixed(2);
}
function renderBodyProps(b){
  const panel=$('propPanel'),content=$('propContent');
  panel.classList.add('show');
  const i=state.bodies.indexOf(b);
  const mu=(b.mu==null?BODY_DEFAULT.mu:b.mu);
  if(bodyShape(b)==='circle'){
    const mat=BALL_MATERIALS[b.material]||BALL_MATERIALS.plastic;
    $('propTitle').textContent=bodyName(i)+' · 圆形';
    let h='';
    h+=`<div class="formula-box"><div class="eq">m = ${b.mass.toFixed(2)} · r = ${b.r}</div><div class="ex">${mat.desc}</div></div>`;
    h+=`<div class="field"><label>电荷</label><span class="pval">${b.charge===0?'0':(b.charge>0?'+1':'−1')}</span></div>`;
    h+=`<div class="field"><label>磁性</label><span class="pval">${b.mag===0?'无':b.mag===1?'N':b.mag===-1?'S':'铁磁'}</span></div>`;
    h+=`<div class="field"><label>位置</label><span class="pval" id="bx_pos">${Math.round(b.x)},${Math.round(b.y)}</span></div>`;
    h+=`<div class="seg-tip">材质 / 大小 / 形状在「物体」页调，这里只做快速查看。</div>`;
    h+=`<div class="btn-row" style="margin-top:6px"><button class="sm danger" id="bx_del2">删除</button></div>`;
    content.innerHTML=h;
    const dl=$('bx_del2');if(dl)dl.addEventListener('click',()=>deleteBody(b));
    return;
  }
  $('propTitle').textContent=bodyName(i)+' · 方形';
  let html='';
  html+=`<div class="formula-box"><div class="eq">N = mg·cosθ　f ≤ μN</div><div class="ex" id="bx_ana">运行后显示这块的受力分解</div></div>`;
  html+=`<div id="bxForces"></div>`;
  html+=`<div class="seg-tip" id="bxTip">点运行，这里会算出支撑力 N、摩擦 f 和加速度 a。</div>`;
  html+=`<div class="field"><label>边长</label><input type="range" id="bx_size" min="24" max="120" step="4" value="${Math.round(b.w)}"><span class="pval" id="bx_size_v">${Math.round(b.w)}px</span></div>`;
  html+=`<div class="field"><label>旋转</label><input type="range" id="bx_angle" min="-45" max="45" step="1" value="${Math.round(b.angle||0)}"><span class="pval" id="bx_angle_v">${Math.round(b.angle||0)}°</span></div>`;
  html+=`<div class="field"><label>摩擦 μ</label><input type="range" id="bx_mu" min="0" max="1" step="0.05" value="${mu}"><span class="pval" id="bx_mu_v">${mu.toFixed(2)}</span></div>`;
  html+=`<div class="field"><label>质量 m</label><span class="pval" id="bx_mass">${bodyMass(b).toFixed(2)}</span></div>`;
  html+=`<div class="field"><label>位置</label><span class="pval" id="bx_pos">${Math.round(b.x)},${Math.round(b.y)}</span></div>`;
  html+=`<div class="btn-row" style="margin-top:6px"><button class="sm" id="bx_copy">复制一块</button><button class="sm danger" id="bx_del">删除</button></div>`;
  content.innerHTML=html;
  const bind=(id,fn)=>{const el=$(id);if(el)el.addEventListener('input',e=>{fn(+e.target.value);refreshBodyLive();syncUI();});};
  bind('bx_size',v=>{b.w=v;b.h=v;const t=$('bx_size_v');if(t)t.textContent=Math.round(v)+'px';refreshBodyList();});
  bind('bx_angle',v=>{b.angle=v;const t=$('bx_angle_v');if(t)t.textContent=Math.round(v)+'°';});
  bind('bx_mu',v=>{b.mu=v;const t=$('bx_mu_v');if(t)t.textContent=v.toFixed(2);refreshBodyList();});
  const cp=$('bx_copy');
  if(cp)cp.addEventListener('click',()=>{
    const lv=currentLevel();pushUndo();
    const nb=bodyNorm({x:b.x+Math.round(b.w*.8),y:b.y,w:b.w,h:b.h,mu:b.mu,angle:b.angle,added:true,vx:0,vy:0,onGround:false,gnx:0,gny:0,touching:0});
    lv.bodies.push(nb);syncBodiesFromLevel();
    state.selBody=nb;refreshBodyList();refreshProps();syncUI();
  });
  const del=$('bx_del');if(del)del.addEventListener('click',()=>deleteBody(b));
  refreshBodyLive();
}

function refreshProps(){
  const panel=$('propPanel'),content=$('propContent');
  if(state.selBody){renderBodyProps(state.selBody);return;}
  if(!state.selected){panel.classList.remove('show');return;}
  panel.classList.add('show');
  const p=state.selected,def=COMPONENTS[p.type],len=dist(p.a.x,p.a.y,p.b.x,p.b.y);
  $('propTitle').textContent=def.name;
  
  let html='';
  if(p.type==='magnet'||p.type==='coil'){
    const m=p.magK||state.settings.magK;
    const fb=currentObj()||{};
    const bs=fb.mag===1?'N':fb.mag===-1?'S':fb.mag===2?'铁磁':'无磁性';
    const can=fb.mag!==0;
    html+=`<div class="formula-box"><div class="eq">F = k·m₁m₂/r²</div><div class="ex">小球：<b>${bs}</b> ${can?'<span style="color:green">✓</span>':'<span style="color:red">✗ 不受磁力</span>'}</div></div>`;
    html+=`<div class="field"><label>磁力 k</label><input type="range" id="p_m" min="5000000" max="60000000" step="1000000" value="${m}"><span class="pval" id="p_m_v">${Math.round(m/1000000)}M</span></div>`;
    if(p.type==='coil')html+=`<button class="full ${p.active?'magnet':''}" id="p_toggle" style="margin-top:6px">${p.active?'关闭电磁铁':'开启电磁铁'}</button>`;
  }else if(p.type==='efield'){
    const E=p.efield||state.settings.efield,q=(currentObj()||{}).charge||0,F=q*E,a=F/((currentObj()||{}).mass||1);
    const mode=p.efieldDir||'attract';
    const tooShort = len<EFIELD_MIN_LEN;
    const dirStr = q===0 ? '<span style="color:red">✗ 无电荷</span>' : (q>0?'朝向力心':'背离力心');
    const MODES=[
      ['attract','吸引','单点引力源'],
      ['push','推力','沿场推出去'],
      ['pull','拉力','逆场拉回来'],
      ['perp','垂直','侧向偏转'],
    ];
    const MODE_TIP={
      attract:'以电场中心为唯一引力源，距离越近拉力越大（520px 之外无效）。正电荷被吸向中心，负电荷被推开。',
      push:'在矩形范围内把电荷沿电场方向推出，适合做“电风扇”。',
      pull:'在矩形范围内把电荷逆着电场方向拉回，适合做“电吸盘”。',
      perp:'在矩形范围内把电荷推离中轴线，用来把球偏到另一条轨道。',
    };
    html+=`<div class="formula-box"><div class="eq">F = q·E</div><div class="ex">q=${q>=0?'+':''}${q} · E=${E} · m=${((currentObj()||{}).mass||1).toFixed(1)}<br>→ |F|=${Math.abs(F)} · |a|=${Math.abs(a).toFixed(0)} · ${dirStr}</div></div>`;
    if(tooShort)html+=`<div class="pinfo" style="background:rgba(200,80,80,.15);border-left:3px solid var(--red-deep)"><span class="warn">⚠ 长度 ${len.toFixed(0)}px < ${EFIELD_MIN_LEN}px，无法生效！</span></div>`;
    html+=`<div class="field"><label>电场 E</label><input type="range" id="p_e" min="1000" max="8000" step="100" value="${E}"><span class="pval" id="p_e_v">${E}</span></div>`;
    html+=`<div class="seg-grid">`+MODES.map(([m,name,hint])=>`<button class="seg ${mode===m?'on':''}" data-dir="${m}"><b>${name}</b><i>${hint}</i></button>`).join('')+`</div>`;
    html+=`<div class="seg-tip">${MODE_TIP[mode]||''}</div>`;
  }else if(p.type==='ramp'){
    const ang=rampAngle(p),rad=ang*Math.PI/180,sin=Math.sin(rad),cos=Math.cos(rad),m=(currentObj()||{}).mass||1;
    html+=`<div class="formula-box"><div class="eq">mg·sinθ vs μ·mg·cosθ</div><div class="ex">θ=${ang.toFixed(1)}° · 下滑 ${(G*m*sin).toFixed(0)} · 摩擦 ${(def.mu*G*m*cos).toFixed(0)}</div></div>`;
  }else if(p.type==='spring'){
    const k=p.k||state.settings.springK;
    html+=`<div class="formula-box"><div class="eq">F = k·Δx</div></div>`;
    html+=`<div class="field"><label>弹力 k</label><input type="range" id="p_k" min="600" max="2600" step="50" value="${k}"><span class="pval" id="p_k_v">${k}</span></div>`;
  }else if(p.type==='belt'){
    const v=p.speed||state.settings.beltSpeed;
    html+=`<div class="field"><label>速度 v</label><input type="range" id="p_v" min="100" max="700" step="20" value="${v}"><span class="pval" id="p_v_v">${v}</span></div>`;
  }else if(p.type==='fan'){
    const f=p.fanPower||state.settings.fanPower;
    html+=`<div class="field"><label>风力 F</label><input type="range" id="p_f" min="800" max="5000" step="100" value="${f}"><span class="pval" id="p_f_v">${f}</span></div>`;
  }else if(p.type==='rotor'){
    const sp=p.spin||2;
    html+=`<div class="formula-box"><div class="eq">绕中心匀速旋转</div><div class="ex">半径 ${(len/2).toFixed(0)}px · ${sp>=0?'逆时针':'顺时针'} · 周期 ${(Math.PI*2/Math.abs(sp||1)).toFixed(2)}s</div></div>`;
    html+=`<div class="field"><label>转速 ω</label><input type="range" id="p_spin" min="-6" max="6" step="0.5" value="${sp}"><span class="pval" id="p_spin_v">${sp.toFixed(1)}</span></div>`;
  }else if(p.type==='piston'){
    const amp=p.amp||40,fq=p.freq||.6;
    html+=`<div class="formula-box"><div class="eq">沿法线往复</div><div class="ex">幅度 ${amp}px · 频率 ${fq.toFixed(1)}Hz · 行程 ${amp*2}px</div></div>`;
    html+=`<div class="field"><label>幅度</label><input type="range" id="p_amp" min="10" max="80" step="5" value="${amp}"><span class="pval" id="p_amp_v">${amp}</span></div>`;
    html+=`<div class="field"><label>频率</label><input type="range" id="p_freq" min="0.2" max="1.5" step="0.1" value="${fq}"><span class="pval" id="p_freq_v">${fq.toFixed(1)}</span></div>`;
  }else if(p.type==='spike'){
    html+=`<div class="formula-box"><div class="eq">⚠ 尖刺</div><div class="ex">小球碰到即判定失败，本次尝试作废。<br>用来封住捷径，逼玩家另找出路。</div></div>`;
  }else if(p.type==='battery'){
    const v=p.volt||9;
    html+=`<div class="formula-box"><div class="eq">电动势 V</div><div class="ex">两端是正负极，接成闭合回路才供电</div></div>`;
    html+=`<div class="field"><label>电压</label><input type="range" id="p_volt" min="3" max="24" step="1" value="${v}"><span class="pval" id="p_volt_v">${v}V</span></div>`;
  }else if(p.type==='switch'){
    html+=`<div class="formula-box"><div class="eq">${p.closed?'闭合':'断开'}</div><div class="ex">画布上点一下也能切换</div></div>`;
    html+=`<button class="full ${p.closed?'primary':''}" id="p_sw">${p.closed?'断开开关':'闭合开关'}</button>`;
  }else if(p.type==='lamp'){
    html+=`<div class="formula-box"><div class="eq">${p.powered?'💡 亮着':'不亮'}</div><div class="ex">接在回路里就会亮</div></div>`;
  }else if(p.type==='door'){
    html+=`<div class="formula-box"><div class="eq">${p.powered?'🔓 已打开':'🔒 关闭'}</div><div class="ex">两端接成回路才会打开</div></div>`;
  }else if(p.type==='wire'){
    html+=`<div class="formula-box"><div class="eq">${p.powered?'有电':'没电'}</div><div class="ex">铜线：把两个接线柱连起来</div></div>`;
  }
  html+=`<button class="full danger" id="p_delete" style="margin-top:8px">删除</button>`;
  content.innerHTML=html;
  
  const bind=(id,prop,vid,transform=v=>v)=>{const el=$(id);if(el)el.addEventListener('input',e=>{p[prop]=+e.target.value;if(vid)$(vid).textContent=transform(+e.target.value);refreshProps();});};
  bind('p_k','k','p_k_v');bind('p_v','speed','p_v_v');bind('p_f','fanPower','p_f_v');
  bind('p_m','magK','p_m_v',v=>Math.round(v/1000000)+'M');
  bind('p_e','efield','p_e_v');
  bind('p_g','gravK','p_g_v',v=>Math.round(v/1000)+'k');
  bind('p_b','boostPower','p_b_v');
  bind('p_spin','spin','p_spin_v',v=>v.toFixed(1));
  bind('p_amp','amp','p_amp_v');
  bind('p_freq','freq','p_freq_v',v=>v.toFixed(1));
  bind('p_volt','volt','p_volt_v',v=>v+'V');
  const sw=$('p_sw');if(sw)sw.addEventListener('click',()=>{p.closed=!p.closed;updateCircuit(1);refreshProps();});
  const tg=$('p_toggle');if(tg)tg.addEventListener('click',()=>{p.active=!p.active;refreshProps();});
  content.querySelectorAll('[data-dir]').forEach(btn=>{btn.addEventListener('click',()=>{p.efieldDir=btn.dataset.dir;refreshProps();});});
  const del=$('p_delete');if(del)del.addEventListener('click',()=>{if(state.mode!=='edit')return;deletePart(p);});
}
$('propClose').addEventListener('click',()=>{state.selected=null;state.selBody=null;refreshProps();refreshBodyList();});

$('btnRun').addEventListener('click',()=>{if(state.mode==='edit')startRun();else if(state.mode==='run'){state.running=!state.running;if(state.running){state.stillT=0;state.stillPaused=false;}syncUI();}});
$('btnStep').addEventListener('click',stepOnce);
$('btnSolution').addEventListener('click',loadSolution);
$('srSolution').addEventListener('click',loadSolution);
/* 沙盒里的「重置」= 清空整块画布：地形、装置、方块全清，球回到起点
   （普通关卡还是原来的"球回起点"）。清空也会进撤销栈，Ctrl+Z 能救回来。 */
function clearSandbox(){
  const lv=currentLevel();
  pushUndo();
  lv.terrain=[];lv.bodies=[];
  state.parts=[];state.selected=null;state.selBody=null;state.dragBody=null;
  state.mode='edit';state.running=false;
  syncBodiesFromLevel();resetBall();
  refreshBodyList();refreshProps();syncEditorUI();syncUI();
  toast('沙盒已清空（Ctrl+Z 可撤销）',3000);
}
$('btnReset').addEventListener('click',()=>{
  if(state.devMode){clearSandbox();return;}
  stopRun();
});
$('btnPrev').addEventListener('click',()=>loadLevel(state.li-1));
$('btnNext').addEventListener('click',()=>loadLevel(state.li+1));
$('mRetry').addEventListener('click',()=>{hideModal();stopRun();});
$('mNext').addEventListener('click',()=>{hideModal();loadLevel(state.li+1);});
document.querySelectorAll('.speed').forEach(el=>{
  el.addEventListener('click',()=>{document.querySelectorAll('.speed').forEach(x=>x.classList.remove('on'));el.classList.add('on');state.settings.timeScale=parseFloat(el.dataset.speed);});
});

/* ============ 开发者模式 ============ */
function refreshDevUI(){
  const on=state.devMode;
  $('btnDev').classList.toggle('on',on);
  $('btnDevToggle').classList.toggle('magnet',on);
  $('btnDevToggle').textContent=on?'关闭开发者模式':'开启开发者模式';
  $('devStatus').innerHTML=on
    ?`<div><span class="k">状态</span> <span class="ok">✓ 已开启</span></div><div style="margin-top:5px;color:var(--text-mute);font-size:10px">无限预算 · 不判定终点 · 可加方块/轻绳 · 可导出导入</div>`
    :`<div><span class="k">状态</span> <span class="warn">✗ 已关闭</span></div><div style="margin-top:5px;color:var(--text-mute);font-size:10px">开启后：无预算、无终点判定、自由道具</div>`;
  const sb=$('sandboxInfo');
  if(sb){
    const lv=currentLevel();
    sb.innerHTML=on
      ?`<div><span class="k">地形</span> <span class="v">${lv.terrain.length} 条</span></div><div><span class="k">装置</span> <span class="v">${state.parts.filter(p=>!p.fixed).length} 个</span></div><div><span class="k">方块</span> <span class="v">${(lv.bodies||[]).length} 块</span></div>`
      :`<div><span class="k">沙盒</span> <span class="warn">需先开启开发者模式</span></div>`;
  }
  const bar=$('bar');bar.classList.toggle('dev',on);
  if(on)bar.querySelector('i').style.width='100%';
  /* 沙盒里「重置」变成「清空」：一键清掉地形/装置/方块，而不是只把球放回起点 */
  const rst=$('btnReset');
  if(rst){
    rst.textContent=on?'清空':'重置';
    rst.title=on?'清空沙盒里的地形、装置和方块（Ctrl+Z 可撤销）':'让小球回到起点';
  }
}
$('btnDev').addEventListener('click',()=>{state.devMode=!state.devMode;if(state.devMode&&state.editMode==='goal')state.editMode='place';refreshDevUI();syncEditorUI();syncUI();});
$('btnDevToggle').addEventListener('click',()=>{state.devMode=!state.devMode;if(state.devMode&&state.editMode==='goal')state.editMode='place';refreshDevUI();syncEditorUI();syncUI();});

function levelToJSON(lv){
  const bodies=(lv.bodies||[]).map(b=>({x:Math.round(b.ox!=null?b.ox:b.x),y:Math.round(b.oy!=null?b.oy:b.y),
    w:b.w,h:b.h,mu:b.mu,angle:b.angle,shape:b.shape,material:b.material,size:b.size}));
  return JSON.stringify({name:lv.name,hint:lv.hint||'',badge:lv.badge||'力学',budget:lv.budget,refCost:lv.refCost,defaultBall:lv.defaultBall,start:lv.start,goal:lv.goal,terrain:lv.terrain,bodies:bodies,props:lv.props||[],parts:lv.parts||[]},null,2);
}
$('btnDevExport').addEventListener('click',()=>{
  const lv=currentLevel();
  const exportLv={...lv,parts:state.parts.map(p=>({...p,cost:partCost(p.type,dist(p.a.x,p.a.y,p.b.x,p.b.y))}))};
  const json=levelToJSON(exportLv);
  $('devData').value=json;
  navigator.clipboard?.writeText(json).then(()=>alert('已导出并复制！')).catch(()=>alert('已导出到文本框，请手动复制。'));
});
$('btnDevExportAll').addEventListener('click',()=>{
  const all={builtin:BUILTIN_LEVELS,custom:state.customLevels};
  const json=JSON.stringify(all,null,2);
  $('devData').value=json;
  navigator.clipboard?.writeText(json).then(()=>alert('已导出全部并复制！')).catch(()=>alert('已导出到文本框。'));
});
$('btnDevImport').addEventListener('click',()=>{
  const txt=$('devData').value.trim();
  if(!txt){alert('请先在文本框粘贴 JSON');return;}
  try{
    const data=JSON.parse(txt);
    if(data.start&&data.goal){
      const newLv={...data,parts:data.parts||[]};
      state.customLevels.push(newLv);saveCustomLevels();refreshLevels();
      state.li=state.allLevels.length-1;loadLevel(state.li);
      if(newLv.parts&&newLv.parts.length){
        state.parts=newLv.parts.map(p=>({...p,cost:partCost(p.type,dist(p.a.x,p.a.y,p.b.x,p.b.y))}));
        state.undoStack=[];state.redoStack=[];updateUndoRedo();refreshProps();syncUI();
      }
      alert('关卡已导入！');
    }else if(data.custom){
      state.customLevels=[...state.customLevels,...data.custom];
      saveCustomLevels();refreshLevels();refreshLevelList();
      alert('已导入 '+data.custom.length+' 个关卡');
    }else alert('无法识别的格式');
  }catch(e){alert('JSON 解析失败：'+e.message);}
});
$('btnDevClear').addEventListener('click',()=>{
  if(!confirm('清空当前关卡的所有装置和方块？'))return;
  pushUndo();
  state.parts=[];state.selected=null;state.selBody=null;
  currentLevel().bodies=[];syncBodiesFromLevel();
  refreshProps();refreshBodyList();syncUI();
});
/* ============ 沙盒 ============ */
$('btnSandbox').addEventListener('click',()=>{
  /* 已经在一个沙盒里就直接清空它，免得每次点都往关卡列表里塞新条目 */
  const cur=currentLevel();
  if(cur&&cur.badge==='沙盒'){
    cur.terrain=[{a:{x:0,y:540},b:{x:960,y:540}}];
    cur.bodies=[];cur.start={x:110,y:260};
    state.parts=[];state.selected=null;state.selBody=null;
    syncBodiesFromLevel();resetBall();
    refreshBodyList();refreshProps();syncEditorUI();syncUI();
    toast('沙盒已清空：画地形 / 放装置 / 放方块，然后点运行');
    return;
  }
  const lv={
    name:'沙盒 · '+String(state.customLevels.length+1).padStart(2,'0'),
    badge:'沙盒',hint:'开发者模式：无限预算 · 不判定终点',
    budget:9999,refCost:999,
    defaultBall:{material:'plastic',size:'medium'},
    start:{x:110,y:260},
    goal:{x:860,y:480,r:28},          /* 留着兼容字段，开发者模式里不画也不判 */
    terrain:[{a:{x:0,y:540},b:{x:960,y:540}}],
    parts:[],props:[],bodies:[]
  };
  state.customLevels.push(lv);saveCustomLevels();refreshLevels();
  state.li=state.allLevels.length-1;
  state.devMode=true;
  loadLevel(state.li);
  refreshDevUI();refreshBodyList();syncEditorUI();syncUI();
  toast('沙盒已建好：画地形 / 放装置 / 放方块，点「运行」自由测试',3600);
});
$('btnDevClearCanvas').addEventListener('click',()=>{
  if(!confirm('清空当前关卡的地形、装置和方块？'))return;
  const lv=currentLevel();
  pushUndo();
  lv.terrain=[];lv.bodies=[];
  state.parts=[];state.selected=null;state.selBody=null;state.dragBody=null;
  syncBodiesFromLevel();
  refreshBodyList();refreshProps();syncEditorUI();syncUI();
  toast('已清空地形 / 装置 / 方块');
});
$('btnDevSample').addEventListener('click',()=>{
  const sample={name:'示例 · 引力传送',badge:'电磁',hint:'引力点+传送门+加速器+电场',budget:9999,refCost:999,defaultBall:{material:'plastic',size:'medium'},start:{x:80,y:300},goal:{x:880,y:300,r:28},terrain:[{a:{x:0,y:520},b:{x:960,y:520}}],parts:[
    {type:'magnet',a:{x:400,y:200},b:{x:480,y:200},magK:2e7,cost:40,cd:0},
    {type:'coil',a:{x:640,y:200},b:{x:820,y:200},active:true,cost:50,cd:0},
    {type:'fan',a:{x:200,y:500},b:{x:400,y:500},fanPower:2500,cost:35,cd:0},
    {type:'efield',a:{x:500,y:450},b:{x:700,y:450},efield:3500,efieldDir:'push',cost:30,cd:0},
  ]};
  state.customLevels.push(sample);saveCustomLevels();refreshLevels();
  state.li=state.allLevels.length-1;loadLevel(state.li);
  if(sample.parts){state.parts=sample.parts.map(p=>({...p,cost:partCost(p.type,dist(p.a.x,p.a.y,p.b.x,p.b.y))}));state.undoStack=[];state.redoStack=[];updateUndoRedo();refreshProps();syncUI();}
  state.devMode=true;refreshDevUI();
  alert('示例关卡已载入！点"运行"测试。');
});
$('btnDevTestE').addEventListener('click',()=>{
  const sample={name:'电场测试场',badge:'电磁',hint:'默认吸引模式',budget:9999,refCost:999,defaultBall:{material:'positive',size:'medium'},start:{x:60,y:200},goal:{x:900,y:200,r:28},terrain:[{a:{x:0,y:520},b:{x:960,y:520}}],parts:[
    {type:'efield',a:{x:400,y:250},b:{x:600,y:250},efield:4000,efieldDir:'attract',cost:30,cd:0}
  ]};
  state.customLevels.push(sample);saveCustomLevels();refreshLevels();
  state.li=state.allLevels.length-1;loadLevel(state.li);
  if(sample.parts){state.parts=sample.parts.map(p=>({...p,cost:partCost(p.type,dist(p.a.x,p.a.y,p.b.x,p.b.y))}));state.undoStack=[];state.redoStack=[];updateUndoRedo();refreshProps();syncUI();}
  state.devMode=true;refreshDevUI();
  alert('电场测试场已载入！正电荷球会被中间的电厂吸引过去。');
});

/* ============ 关卡列表 ============ */
function refreshLevelList(){
  const list=$('levelList');if(!list)return;list.innerHTML='';
  state.allLevels.forEach((lv,i)=>{
    const btn=document.createElement('button');
    btn.className='sm full';btn.style.justifyContent='space-between';
    const isCustom=i>=BUILTIN_LEVELS.length;
    btn.innerHTML=`<span>${i+1}. ${lv.name}${isCustom?' ✦':''}</span>`;
    if(i===state.li)btn.style.boxShadow='var(--sh-is)';
    btn.addEventListener('click',()=>loadLevel(i));
    list.appendChild(btn);
  });
}
function setEditorOpen(open){
  const panel=$('editorPanel');if(!panel)return;
  panel.classList.toggle('show',!!open);
  const btn=$('btnToggleEditor');if(btn)btn.textContent=open?'关闭编辑器':'✎ 关卡编辑器';
  if(open)startEditing();
}
$('btnToggleEditor').addEventListener('click',()=>{
  setEditorOpen(!$('editorPanel').classList.contains('show'));
});
if($('epClose'))$('epClose').addEventListener('click',()=>setEditorOpen(false));
function startEditing(){const lv=currentLevel();$('ed_name').value=lv.name;$('ed_hint').value=lv.hint||'';$('ed_budget').value=lv.budget;$('ed_refCost').value=lv.refCost;state.editMode='place';syncEditorUI();}
function syncEditorUI(){
  const lv=currentLevel(),info1=$('ed_markerInfo'),info2=$('ed_terrainInfo');
  if(info1)info1.innerHTML=state.devMode
    ?`<span class="k">起点</span> <span class="v">(${lv.start.x.toFixed(0)},${lv.start.y.toFixed(0)})</span> · <span class="k">终点</span> <span class="warn">未启用（开发者模式不判定）</span>`
    :`<span class="k">起点</span> <span class="v">(${lv.start.x.toFixed(0)},${lv.start.y.toFixed(0)})</span> · <span class="k">终点</span> <span class="v">(${lv.goal.x.toFixed(0)},${lv.goal.y.toFixed(0)})</span>`;
  if(info2)info2.innerHTML=`<span class="k">地形线段</span> <span class="v">${lv.terrain.length}</span> 条 · <span class="k">方块</span> <span class="v">${(lv.bodies||[]).length}</span> 块`;
}
$('ed_setStart').addEventListener('click',()=>{state.editMode='start';});
$('ed_setGoal').addEventListener('click',()=>{
  if(state.devMode){toast('开发者模式不判定终点：沙盒里不需要设终点');return;}
  state.editMode='goal';
});
$('ed_drawTerrain').addEventListener('click',()=>{state.editMode=state.editMode==='terrain'?'place':'terrain';$('ed_drawTerrain').style.boxShadow=state.editMode==='terrain'?'var(--sh-is)':'var(--sh-rs)';});
$('ed_clearTerrain').addEventListener('click',()=>{currentLevel().terrain=[];syncEditorUI();});
$('ed_save').addEventListener('click',()=>{
  const lv=currentLevel();
  lv.name=$('ed_name').value||'未命名';lv.hint=$('ed_hint').value||'';
  lv.budget=Math.max(50,+$('ed_budget').value||200);lv.refCost=Math.max(50,+$('ed_refCost').value||150);
  if(state.li>=BUILTIN_LEVELS.length){const ci=state.li-BUILTIN_LEVELS.length;if(ci<state.customLevels.length)state.customLevels[ci]=lv;}
  else{state.customLevels.push(JSON.parse(JSON.stringify(lv)));state.li=state.allLevels.length-1;}
  saveCustomLevels();refreshLevels();refreshLevelList();syncUI();syncEditorUI();alert('关卡已保存！');
});
$('ed_delete').addEventListener('click',()=>{
  if(state.li<BUILTIN_LEVELS.length){alert('内置关卡无法删除');return;}
  if(!confirm('确认删除？'))return;
  const ci=state.li-BUILTIN_LEVELS.length;state.customLevels.splice(ci,1);saveCustomLevels();refreshLevels();
  state.li=Math.min(state.li,state.allLevels.length-1);loadLevel(state.li);
  setEditorOpen(false);
});
$('ed_cancel').addEventListener('click',()=>{setEditorOpen(false);state.editMode='place';});

/* ============ 左侧状态栏 ============ */
let _srBallKey='',_srRows=null;
function drawRailBall(body){
  const cv=$('srBallCv');if(!cv)return;
  const b=body||focusBody();if(!b)return;
  const mat=BALL_MATERIALS[b.material];if(!mat)return;
  const c=cv.getContext('2d'),W=cv.width,H=cv.height;
  c.clearRect(0,0,W,H);
  const cx=W/2,cy=H/2,r=Math.min(W,H)*.33,isBox=bodyShape(b)==='box';
  c.save();c.globalAlpha=.16;c.fillStyle='#40506a';
  c.beginPath();c.ellipse(cx,cy+r+11,r*.82,7,0,0,Math.PI*2);c.fill();c.restore();
  if(mat.charge!==0){
    const col=mat.charge>0?'224,80,80':'80,128,224';
    c.save();c.strokeStyle='rgba('+col+',.55)';c.lineWidth=2;c.lineCap='round';
    for(let i=0;i<8;i++){
      const a=i/8*Math.PI*2+Math.PI/8;
      c.beginPath();c.moveTo(cx+Math.cos(a)*(r+7),cy+Math.sin(a)*(r+7));
      c.lineTo(cx+Math.cos(a)*(r+15),cy+Math.sin(a)*(r+15));c.stroke();
    }
    c.restore();
  }
  if(isBox){
    const h=r*.92;
    c.save();c.shadowColor='rgba(163,177,198,.7)';c.shadowBlur=8;c.shadowOffsetY=5;
    c.fillStyle=mat.color;
    c.beginPath();c.roundRect?c.roundRect(cx-h,cy-h,h*2,h*2,6):c.rect(cx-h,cy-h,h*2,h*2);c.fill();c.restore();
    c.strokeStyle='rgba(255,255,255,.7)';c.lineWidth=2;
    c.beginPath();c.roundRect?c.roundRect(cx-h+3,cy-h+3,h*2-6,h*2-6,4):c.rect(cx-h+3,cy-h+3,h*2-6,h*2-6);c.stroke();
    c.fillStyle='rgba(255,255,255,.95)';c.font='bold '+Math.round(r*.7)+'px sans-serif';
    c.textAlign='center';c.textBaseline='middle';
    if(mat.charge===1)c.fillText('+',cx,cy);else if(mat.charge===-1)c.fillText('−',cx,cy);
    else if(mat.mag===1)c.fillText('N',cx,cy);else if(mat.mag===-1)c.fillText('S',cx,cy);
    return;
  }
  const g=c.createRadialGradient(cx-r*.35,cy-r*.35,2,cx,cy,r);
  g.addColorStop(0,mat.colorHi);g.addColorStop(1,mat.color);
  c.beginPath();c.arc(cx,cy,r,0,Math.PI*2);c.fillStyle=g;c.fill();
  c.beginPath();c.arc(cx-r*.3,cy-r*.32,r*.3,0,Math.PI*2);c.fillStyle='rgba(255,255,255,.42)';c.fill();
  const sym=mat.charge===1?'+':mat.charge===-1?'−':mat.mag===1?'N':mat.mag===-1?'S':mat.mag===2?'铁':'';
  if(sym){
    c.fillStyle='rgba(255,255,255,.95)';c.font='800 '+Math.round(r*.95)+'px '+bodyFont();
    c.textAlign='center';c.textBaseline='middle';c.fillText(sym,cx,cy+1);
  }
}
function buildSrForces(){
  const box=$('srForces');if(!box)return;
  const defs=[['mg',C.fG],['N',C.fN],['f',C.fF],['F电',C.fE],['F磁',C.fM]];
  box.innerHTML=defs.map((d,i)=>`<div class="sr-force"><span>${d[0]}</span><span class="sbar"><i id="srBar${i}" style="background:${d[1]}"></i></span><b id="srVal${i}">0</b></div>`).join('');
  _srRows=defs.map((d,i)=>({bar:$('srBar'+i),val:$('srVal'+i)}));
}
function refreshStatusRail(){
  if(!$('statusRail'))return;
  const ball=state.selBody||state.bodies[0];
  if(!ball)return;
  const mat=BALL_MATERIALS[ball.material],sz=BALL_SIZES[ball.size]||BALL_SIZES.medium;
  if(!mat)return;
  const key=ball.material+'|'+ball.size+'|'+bodyShape(ball)+'|'+ball.r+'|'+ball.mass.toFixed(2);
  if(key!==_srBallKey){
    _srBallKey=key;drawRailBall(ball);
    $('srName').textContent=mat.name;
    $('srSub').textContent=bodyShape(ball)==='circle'
      ? `${sz.name} · r=${ball.r} · ${ball.mass.toFixed(1)}kg`
      : `${Math.round(ball.w)}×${Math.round(ball.h)} · ${ball.mass.toFixed(1)}kg`;
    const q=ball.charge>0?'q=+1':ball.charge<0?'q=−1':'q=0';
    const mag=ball.mag===1?'磁性 N':ball.mag===-1?'磁性 S':ball.mag===2?'铁磁':'无磁性';
    $('srChips').innerHTML=[q,mag,'弹性 '+ball.bounce.toFixed(2)].map(t=>`<span class="sr-chip">${t}</span>`).join('');
  }
  $('srState').textContent=state.mode==='edit'?'编辑中':state.mode==='done'?'已完成':(state.running?'运行中':(state.stillPaused?'静止暂停':'已暂停'));
  const stEl=$('srStateWrap');
  if(stEl)stEl.dataset.state=state.mode==='edit'?'edit':state.mode==='done'?'done':state.running?'run':(state.stillPaused?'still':'pause');

  let contact='—';
  if(state.mode==='run'){
    if(bodyShape(ball)==='box'){
      const st=bodyStatics(ball);
      contact=st.air?'悬空':(st.theta>1?`斜面 ${st.theta.toFixed(0)}°`:'地面');
    }else if(ball.contacts.length){contact=[...new Set(ball.contacts.map(c=>c.label))].join('/');}
    else contact='悬空';
  }
  $('srContact').textContent=contact;

  let env=[];
  if(state.mode==='run'){
    if(ball.inEField)env.push('电场');
    if(ball.emForces.some(e=>e.type==='mag'))env.push('磁场');
    if(ball.emForces.some(e=>e.type==='fan'))env.push('风');
  }
  $('srEnv').textContent=env.length?env.join(' · '):'—';
  $('srLevel').textContent=(state.li+1)+'/'+state.allLevels.length;
  $('srBudget').textContent=state.devMode?totalCost()+'/∞':totalCost()+'/'+currentLevel().budget;
  $('srTime').textContent=state.elapsed.toFixed(2)+'s';
  const best=state.bestMap['lv'+state.li];
  $('srBest').textContent=best?`${best.cost}(${best.time}s)`:'—';

  if(!_srRows)buildSrForces();
  let N=0,f=0,fe=0,fm=0,fg=0;
  for(const c of ball.contacts){N+=c.N;f+=c.fric;}
  if(bodyShape(ball)==='box'&&state.mode==='run'){const st=bodyStatics(ball);N=st.N;f=st.f;}
  for(const e of ball.emForces){
    if(e.type==='efield')fe+=Math.hypot(e.fx,e.fy);
    else if(e.type==='mag')fm+=Math.hypot(e.fx,e.fy);
  }
  const mg=G*ball.mass;
  const vals=[mg,N,f,fe,fm,fg];
  /* 固定的参考量 2.5·mg：柱子不会因为某一帧冒出个大力就整体缩放，
     而且不同时刻的柱子可以直接横向比较 */
  const mx=Math.max(mg*2.5,1);
  for(let i=0;i<_srRows.length;i++){
    const r=_srRows[i];
    r.bar.style.width=Math.min(100,vals[i]/mx*100)+'%';
    r.val.textContent=vals[i]>=1000?Math.round(vals[i]/100)/10+'k':Math.round(vals[i]);
  }
}

/* ============ 数据看板 + 实时曲线 ============ */
let _bodyReadT=0,_hudTick=0;
function updateDetailPanel(){
  /* 运行中数字按 15Hz 刷 DOM 就够：每帧重写十几个节点会逼浏览器排版。
     非运行态只在 syncUI 时被调用，必须立刻写（否则切关卡后侧栏是空的）。
     曲线采样仍然每帧跑，图不会掉点。 */
  const write=state.mode!=='run'||(_hudTick=(_hudTick+1)%4)===0;
  if(state.mode!=='run'){
    if(write){
      $('d_pos').textContent='—';$('d_v').textContent='—';$('d_ek').textContent='—';
      $('d_n').textContent='—';$('d_fe').textContent='—';$('d_fm').textContent='—';
      $('d_f').textContent='—';
      refreshStatusRail();
    }
    drawCharts();
    return;
  }
  const ball=focusBody();if(!ball)return;
  const v=Math.hypot(ball.vx,ball.vy),Ek=.5*ball.mass*v*v;
  let nS=0,fS=0;
  for(const c of ball.contacts){nS+=c.N;fS+=c.fric;}
  let fex=0,fey=0,fmx=0,fmy=0;
  for(const ef of ball.emForces){
    if(ef.type==='efield'){fex+=ef.fx;fey+=ef.fy;}
    else if(ef.type==='mag'){fmx+=ef.fx;fmy+=ef.fy;}
  }
  const feM=Math.hypot(fex,fey),fmM=Math.hypot(fmx,fmy),fgM=0;
  if(write){
    $('d_pos').textContent=`${ball.x.toFixed(0)},${ball.y.toFixed(0)}`;
    $('d_v').textContent=v.toFixed(0);
    $('d_ek').textContent=Ek.toFixed(0);
    $('d_n').textContent=nS.toFixed(0);$('d_f').textContent=fS.toFixed(0);
    $('d_fe').textContent=feM.toFixed(0);
    $('d_fm').textContent=fmM.toFixed(0);
    refreshStatusRail();
    _bodyReadT+=1;
    if(_bodyReadT%3===0){updateBodyRows();if(state.selBody)refreshBodyLive();}
  }
  pushSample(ball,v,Ek,nS,fS,feM,fmM,fgM);
  drawCharts();
}

/* 采样：同一时刻只记一个点（暂停时不会灌进重复数据） */
function pushSample(ball,v,ek,n,f,fe,fm,fg){
  const h=state.hist;if(!h)return;
  if(h.t.length&&h.t[h.t.length-1]===state.elapsed)return;
  h.t.push(state.elapsed);h.x.push(ball.x);h.y.push(ball.y);
  h.v.push(v);h.ek.push(ek);h.n.push(n);h.f.push(f);
  h.fe.push(fe);h.fm.push(fm);h.fg.push(fg);
  const over=h.t.length-HIST_MAX;
  if(over>0)for(const k in h)h[k].splice(0,over);
}

const CHART_DEFS={
  pos:{title:'坐标 (x, y)',series:[{k:'x',c:'#3a70c8',n:'x'},{k:'y',c:'#c08018',n:'y'}]},
  v:{title:'速度 |v|',series:[{k:'v',c:'#3a9858',n:'|v|'}]},
  ek:{title:'动能 Ek',series:[{k:'ek',c:'#8a3a72',n:'Ek'}]},
  n:{title:'支持力 N',series:[{k:'n',c:'#3a70c8',n:'N'}]},
  em:{title:'F电 / F磁',series:[{k:'fe',c:'#3a80a0',n:'F电'},{k:'fm',c:'#b85a9e',n:'F磁'}]},
  gf:{title:'摩擦力 f',series:[{k:'f',c:'#c08018',n:'摩擦'}]},
};
/* X 轴可选的量（都来自历史采样）；默认时间 */
const CHART_X_AXES=['t','x','y','v','ek','n','f'];
const AXIS_NAME={t:'t',x:'x',y:'y',v:'v',ek:'Ek',n:'N',f:'f'};
const KEY2METRIC={x:'pos',y:'pos',v:'v',ek:'ek',n:'n',f:'gf'};
const CHART_MAX=4;
let _chartCtx=[],_chartCss=[];

function chartCtxAt(i){
  if(!_chartCtx[i]){const cv=$('chartCv'+i);if(!cv)return null;_chartCtx[i]=cv.getContext('2d');}
  return _chartCtx[i];
}
/* 每张曲线画布的位图跟着它自己的 CSS 尺寸走 */
function fitChartAt(i){
  const cv=$('chartCv'+i);if(!cv)return null;
  const rect=cv.getBoundingClientRect();
  if(rect.width<60||rect.height<40)return null;
  const w=Math.round(rect.width),h=Math.round(rect.height);
  const px=Math.round(w*DPR),py=Math.round(h*DPR);
  _chartCss[i]={w,h};
  if(cv.width!==px||cv.height!==py){cv.width=px;cv.height=py;}
  const c=chartCtxAt(i);if(!c)return null;
  c.setTransform(px/w,0,0,px/w,0,0);
  return c;
}
function fitChart(){for(let i=0;i<CHART_MAX;i++)fitChartAt(i);}

/* ---- 曲线上要展示哪几个量：点一张卡片加一条，再点同一张移除 ---- */
function toggleChart(key){
  if(!CHART_DEFS[key])return;
  const idx=state.charts.findIndex(c=>c.y===key);
  if(idx>=0){
    if(state.charts.length<=1){toast('至少留一条曲线，点「⇄」可以换轴');return;}
    state.charts.splice(idx,1);
  }else{
    if(state.charts.length>=CHART_MAX){
      state.charts.shift();
      toast('最多同时看 '+CHART_MAX+' 条，最早的那条被顶掉了');
    }
    state.charts.push({y:key,x:'t'});
  }
  renderCharts();
}
/* 旧名字留着：外部脚本/测试还在调 */
function openChart(key){toggleChart(key);}
function closeChart(){
  state.charts=[{y:'v',x:'t'}];
  renderCharts();
}
function cycleChartX(i){
  const ch=state.charts[i];if(!ch)return;
  const k=CHART_X_AXES.indexOf(ch.x);
  ch.x=CHART_X_AXES[(k+1)%CHART_X_AXES.length];
  renderCharts();
}
function swapChartAxes(i){
  const ch=state.charts[i];if(!ch)return;
  const def=CHART_DEFS[ch.y];if(!def)return;
  if(def.series.length!==1){toast('这条曲线有两条线，换不了轴');return;}
  const ny=KEY2METRIC[ch.x];
  if(!ny){toast('X 轴是时间，先把 X 换成某个量再交换');return;}
  if(ny===ch.y){toast('X 和 Y 是同一个量，换不换一样');return;}
  const oldX=def.series[0].k;
  ch.y=ny;ch.x=oldX;
  renderCharts();
}
function renderCharts(){
  const charts=state.charts||[];
  for(let i=0;i<CHART_MAX;i++){
    const card=$('chartCard'+i);if(!card)continue;
    const ch=charts[i];
    if(!ch){card.hidden=true;continue;}
    card.hidden=false;
    const def=CHART_DEFS[ch.y];if(!def)continue;
    $('chartTitle'+i).textContent=def.title;
    const xb=$('chartX'+i);
    if(xb)xb.textContent='x: '+AXIS_NAME[ch.x];
    const lg=$('chartLegend'+i);
    if(lg){
      /* 单系列的图，标题已经写了量名，再列一遍图例只是占地方 */
      lg.innerHTML=def.series.length>1
        ?def.series.map(s=>`<span><i style="background:${s.c}"></i>${s.n}</span>`).join('')
        :'';
    }
  }
  document.querySelectorAll('#dashboard .dash-item').forEach(b=>{
    b.classList.toggle('on',charts.some(c=>c.y===b.dataset.metric));
  });
  _chartCss=[];          /* 增删曲线会改卡片高度，尺寸缓存作废 */
  drawCharts();
}

function drawCharts(){
  const charts=state.charts||[];
  for(let i=0;i<CHART_MAX;i++)drawChartAt(i);
}

/* 一张图：X 轴可以是时间，也可以是任意一个量（v-N、N-x 这种相图） */
function drawChartAt(i){
  const ch=(state.charts||[])[i];if(!ch)return;
  const cv=$('chartCv'+i);if(!cv)return;
  const def=CHART_DEFS[ch.y];if(!def)return;
  if(!_chartCss[i])fitChartAt(i);   /* 每帧量 4 次 rect 太浪费，只在缓存失效时量 */
  if(!_chartCss[i])_chartCss[i]={w:cv.width||640,h:cv.height||300};
  const c=chartCtxAt(i);if(!c)return;
  const w=_chartCss[i].w,h=_chartCss[i].h;
  c.clearRect(0,0,w,h);
  const hist=state.hist;
  const PADL=40,PADR=12,PADT=10,PADB=18;
  const iw=w-PADL-PADR,ih=h-PADT-PADB;
  const tArr=(hist&&hist.t)||[];
  const n=tArr.length;
  /* 只取最近 CHART_WINDOW 秒的采样点 */
  let i0=0;
  if(n){const tEnd=tArr[n-1],t0=Math.max(0,tEnd-CHART_WINDOW);while(i0<n&&tArr[i0]<t0)i0++;}
  const cnt=n-i0;
  const xk=ch.x;
  const emptyEl=$('chartEmpty'+i);
  if(emptyEl)emptyEl.classList.toggle('hide',cnt>1);
  /* 范围 */
  let xlo=Infinity,xhi=-Infinity,ylo=Infinity,yhi=-Infinity;
  if(cnt>0){
    for(let k=i0;k<n;k++){
      const xv=hist[xk]?hist[xk][k]:0;
      if(xv<xlo)xlo=xv;if(xv>xhi)xhi=xv;
      for(const sr of def.series){const yv=hist[sr.k]?hist[sr.k][k]:0;if(yv<ylo)ylo=yv;if(yv>yhi)yhi=yv;}
    }
  }
  if(!isFinite(xlo)){xlo=0;xhi=1;}
  if(!isFinite(ylo)){ylo=0;yhi=1;}
  if(xhi-xlo<1e-6){const m=Math.max(1,Math.abs(xhi)*.5);xlo-=m;xhi+=m;}
  if(yhi-ylo<1e-6){const m=Math.max(1,Math.abs(yhi)*.5);ylo-=m;yhi+=m;}
  const px=(xhi-xlo)*.06,py=(yhi-ylo)*.10;
  xlo-=px;xhi+=px;ylo-=py;yhi+=py;
  const X=v=>PADL+(v-xlo)/(xhi-xlo)*iw;
  const Y=v=>PADT+ih-(v-ylo)/(yhi-ylo)*ih;
  /* 网格 + 刻度 */
  c.save();
  c.strokeStyle='rgba(163,177,198,.45)';c.lineWidth=1;
  c.font='10px '+bodyFont();c.fillStyle=C.textDim;c.textAlign='right';c.textBaseline='middle';
  for(let k=0;k<=2;k++){
    const val=ylo+(yhi-ylo)*(k/2),y=Math.round(Y(val))+.5;
    c.beginPath();c.moveTo(PADL,y);c.lineTo(w-PADR,y);c.stroke();
    c.fillText(fmtTick(val),PADL-7,y);
  }
  c.textAlign='center';c.textBaseline='top';
  const xTicks=4;
  for(let k=0;k<=xTicks;k++){
    const val=xlo+(xhi-xlo)*(k/xTicks),x=Math.round(X(val))+.5;
    c.strokeStyle='rgba(163,177,198,.22)';c.beginPath();c.moveTo(x,PADT);c.lineTo(x,PADT+ih);c.stroke();
    if(cnt>1){
      c.fillStyle=C.textMute||C.textDim;
      let lab;
      if(xk==='t'){const back=xhi-val;lab=(k===xTicks)?'现在':(back<0.05?'0s':`-${back.toFixed(1)}s`);}
      else lab=fmtTick(val);
      c.fillText(lab,x,PADT+ih+5);
    }
  }
  c.restore();
  /* 折线 */
  if(cnt>1){
    for(const sr of def.series){
      c.save();c.strokeStyle=sr.c;c.lineWidth=2;c.lineJoin='round';c.lineCap='round';
      c.beginPath();
      for(let k=i0;k<n;k++){
        const xv=X(hist[xk]?hist[xk][k]:0),yv=Y(hist[sr.k]?hist[sr.k][k]:0);
        if(k===i0)c.moveTo(xv,yv);else c.lineTo(xv,yv);
      }
      c.stroke();
      const last=n-1;
      c.beginPath();c.arc(X(hist[xk]?hist[xk][last]:0),Y(hist[sr.k]?hist[sr.k][last]:0),3,0,Math.PI*2);
      c.fillStyle=sr.c;c.fill();
      c.restore();
    }
  }
  /* 当前值 */
  const st=$('chartStat'+i);
  if(st){
    if(n){
      const last=n-1;
      st.textContent=def.series.map(sr=>`${sr.n}=${fmtTick(hist[sr.k]?hist[sr.k][last]:0)}`).join('  ');
    }else st.textContent='';
  }
}
/* 兼容旧调用 */
function drawChart(){drawCharts();}
function fmtTick(v){
  const a=Math.abs(v);
  if(a>=1000)return (v/1000).toFixed(1)+'k';
  if(a>=100)return v.toFixed(0);
  if(a>=10)return v.toFixed(1);
  return v.toFixed(2);
}
document.querySelectorAll('#dashboard .dash-item').forEach(btn=>{
  btn.addEventListener('click',()=>toggleChart(btn.dataset.metric));
});
/* 图上的小按钮：换 X 轴 / 交换轴 / 关掉这张 */
if($('chartStack')){
  $('chartStack').addEventListener('click',e=>{
    const b=e.target.closest('button');if(!b)return;
    const card=b.closest('.chart-card');if(!card)return;
    const i=+card.dataset.i;
    if(b.dataset.act==='x')cycleChartX(i);
    else if(b.dataset.act==='swap')swapChartAxes(i);
    else if(b.dataset.act==='del'){
      if(state.charts.length<=1){toast('至少留一条曲线');return;}
      state.charts.splice(i,1);renderCharts();
    }
  });
}

function syncUI(){
  const lv=currentLevel();$('lvName').textContent=lv.name;
  const badge=$('lvBadge');
  if(state.devMode){
    badge.textContent='沙盒';badge.classList.remove('em');
    $('lvHint').textContent='开发者模式：无限预算 · 不判定终点 · 自由搭场景';
  }else{
    badge.textContent=lv.badge||'力学';badge.classList.toggle('em',lv.badge==='电磁');
    $('lvHint').textContent=lv.hint||'';
  }
  const cost=totalCost(),over=!state.devMode&&cost>lv.budget;
  const bar=$('bar');bar.classList.toggle('over',over);
  if(state.devMode){bar.querySelector('i').style.width='100%';$('costTxt').textContent=cost+'/∞';}
  else{bar.querySelector('i').style.width=Math.min(100,cost/lv.budget*100)+'%';$('costTxt').textContent=cost+'/'+lv.budget;}
  const btnRun=$('btnRun');btnRun.disabled=(state.mode==='done')||over;
  const label=$('btnRunLabel'),svg=btnRun.querySelector('svg');
  if(state.mode==='run'){
    if(state.running){svg.innerHTML='<rect x="6" y="4" width="4" height="16" rx="1" fill="currentColor" stroke="none"/><rect x="14" y="4" width="4" height="16" rx="1" fill="currentColor" stroke="none"/>';label.textContent='暂停';}
    else{svg.innerHTML='<polygon points="6 4 20 12 6 20 6 4" fill="currentColor" stroke="none"/>';label.textContent='继续';}
  }else{svg.innerHTML='<polygon points="6 4 20 12 6 20 6 4" fill="currentColor" stroke="none"/>';label.textContent='运行';}
  $('btnStep').disabled=state.mode!=='run'||state.running;
  const best=state.bestMap['lv'+state.li];$('bestTxt').textContent=best?`${best.cost}(${best.time}s)`:'—';
  $('stTxt').textContent=state.mode==='edit'?'编辑中':state.mode==='run'?(state.running?'运行中':(state.stillPaused?'静止暂停':'已暂停')):'已完成';
  $('tmTxt').textContent=state.elapsed.toFixed(2)+'s';
  updateDetailPanel();
}
function updateStatusText(){
  $('stTxt').textContent=state.mode==='edit'?'编辑中':state.mode==='run'?(state.running?'运行中':(state.stillPaused?'静止暂停':'已暂停')):'已完成';
  const st=$('stTxt');
  if(st)st.dataset.state=state.mode==='edit'?'edit':state.mode==='done'?'done':state.running?'run':(state.stillPaused?'still':'pause');
  $('tmTxt').textContent=state.elapsed.toFixed(2)+'s';
}
function showModal(stars,cost,time,best){
  const sol=state.solutionPlay;
  $('mTitle').textContent=sol?'参考答案送达':(stars===3?'完美送达！':stars===2?'顺利送达！':'送达成功');
  $('mStars').innerHTML=[0,1,2].map(i=>`<span class="${i<stars?'on':'off'}" style="--i:${i}">${i<stars?'★':'☆'}</span>`).join('');
  $('mCost').textContent=cost;$('mTime').textContent=time.toFixed(2)+'s';
  $('mBest').textContent=sol?'不计入最佳':(best?`${best.cost}（${best.time}s）`:'—');
  $('modal').classList.add('show');
}
function hideModal(){$('modal').classList.remove('show');}

/* ============ 卡片预览浮窗（可拖动） ============ */
const PW={W:352,H:190,dpr:Math.min(window.devicePixelRatio||1,2),ctx:null,key:null,open:false,drag:null};
const pwWin=$('previewWin'),pwHead=$('pwHead'),pwCvEl=$('pwCanvas');
PW.ctx=pwCvEl.getContext('2d');
pwCvEl.width=PW.W*PW.dpr;pwCvEl.height=PW.H*PW.dpr;PW.ctx.scale(PW.dpr,PW.dpr);
const PW_FONT='-apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif';

function pwRect(c,x,y,w,h,r){c.beginPath();c.moveTo(x+r,y);c.arcTo(x+w,y,x+w,y+h,r);c.arcTo(x+w,y+h,x,y+h,r);c.arcTo(x,y+h,x,y,r);c.arcTo(x,y,x+w,y,r);c.closePath();}
function pwText(c,txt,x,y,color,size,weight){c.save();c.font=(weight||'700')+' '+(size||12)+'px '+PW_FONT;c.fillStyle=color;c.textAlign='center';c.textBaseline='middle';c.fillText(txt,x,y);c.restore();}
function pwBg(c){
  const W=PW.W,H=PW.H;
  const g=c.createLinearGradient(0,0,0,H);g.addColorStop(0,'#f1f5fb');g.addColorStop(1,'#dee5f0');
  c.fillStyle=g;c.fillRect(0,0,W,H);
  c.strokeStyle='rgba(163,177,198,.32)';c.lineWidth=1;c.beginPath();
  for(let x=0;x<=W;x+=20){c.moveTo(x+.5,0);c.lineTo(x+.5,H);}
  for(let y=0;y<=H;y+=20){c.moveTo(0,y+.5);c.lineTo(W,y+.5);}
  c.stroke();
}
function pwBall(c,x,y,r,color,hi){
  c.save();c.shadowColor='rgba(110,126,150,.45)';c.shadowBlur=10;c.shadowOffsetY=5;
  c.beginPath();c.arc(x,y,r,0,Math.PI*2);c.fillStyle=color;c.fill();c.restore();
  const g=c.createRadialGradient(x-r*.35,y-r*.35,r*.1,x,y,r);
  g.addColorStop(0,hi||'#ffffff');g.addColorStop(.55,color);g.addColorStop(1,color);
  c.beginPath();c.arc(x,y,r,0,Math.PI*2);c.fillStyle=g;c.fill();
  c.beginPath();c.arc(x-r*.33,y-r*.35,r*.26,0,Math.PI*2);c.fillStyle='rgba(255,255,255,.55)';c.fill();
}

/* --- 小球材质 --- */
function drawMatPreview(c,t,mat){
  pwBg(c);
  const W=PW.W,H=PW.H,cx=W/2,cy=H/2+8,r=40,bob=Math.sin(t*2.1)*5,yy=cy+bob;
  c.save();c.globalAlpha=.16;c.fillStyle='#40506a';c.beginPath();c.ellipse(cx,cy+r+24,r*.78,8,0,0,Math.PI*2);c.fill();c.restore();
  if(mat.charge!==0){
    const col=mat.charge>0?'224,80,80':'80,128,224',s=mat.charge>0?1:-1;
    c.save();c.strokeStyle='rgba('+col+',.6)';c.fillStyle='rgba('+col+',.8)';c.lineWidth=2;c.lineCap='round';
    for(let i=0;i<12;i++){
      const a=i/12*Math.PI*2,r1=r+15,r2=r+34+Math.sin(t*3+i)*4;
      const ux=Math.cos(a),uy=Math.sin(a);
      const ix=cx+ux*r1,iy=yy+uy*r1,ox=cx+ux*r2,oy=yy+uy*r2;
      const sx=s>0?ix:ox,sy=s>0?iy:oy,ex=s>0?ox:ix,ey=s>0?oy:iy;
      const dxu=ux*s,dyu=uy*s;
      c.beginPath();c.moveTo(sx,sy);c.lineTo(ex,ey);c.stroke();
      c.beginPath();c.moveTo(ex+dxu*4,ey+dyu*4);
      c.lineTo(ex-dxu*7-dyu*4,ey-dyu*7+dxu*4);
      c.lineTo(ex-dxu*7+dyu*4,ey-dyu*7-dxu*4);
      c.closePath();c.fill();
    }
    c.restore();
  }else if(mat.mag!==0){
    c.save();c.strokeStyle='rgba(184,90,158,.5)';c.lineWidth=1.6;
    for(let k=-2;k<=2;k++){
      c.beginPath();c.ellipse(cx,yy,r+34+Math.abs(k)*13,17+Math.abs(k)*9,0,0,Math.PI*2);c.stroke();
    }
    c.restore();
  }else{
    c.save();c.strokeStyle='rgba(140,152,170,.55)';c.setLineDash([5,5]);c.lineWidth=1.5;
    c.beginPath();c.arc(cx,yy,r+26,0,Math.PI*2);c.stroke();c.restore();
    pwText(c,'无电磁响应',cx,cy+r+34,'rgba(110,125,145,.9)',10,'600');
  }
  pwBall(c,cx,yy,r,mat.color,mat.colorHi);
  c.save();c.beginPath();c.arc(cx,yy,r,0,Math.PI*2);c.clip();
  if(mat.name.indexOf('木')>=0){
    c.strokeStyle='rgba(120,84,40,.45)';c.lineWidth=1.6;
    for(let i=1;i<=4;i++){c.beginPath();c.arc(cx-r*.2,yy-r*.2,i*9,0,Math.PI*2);c.stroke();}
  }else if(mat.name.indexOf('金属')>=0||mat.name.indexOf('铁磁')>=0){
    c.strokeStyle='rgba(255,255,255,.45)';c.lineWidth=6;
    c.beginPath();c.moveTo(cx-r*1.3,yy+r*.6);c.lineTo(cx+r*.5,yy-r*1.2);c.stroke();
    c.strokeStyle='rgba(60,70,90,.25)';c.lineWidth=5;
    c.beginPath();c.moveTo(cx-r*.4,yy+r*1.3);c.lineTo(cx+r*1.4,yy-r*.4);c.stroke();
  }
  c.restore();
  const sym=mat.charge===1?'+':mat.charge===-1?'−':mat.mag===1?'N':mat.mag===-1?'S':mat.mag===2?'铁':'';
  if(sym)pwText(c,sym,cx,yy,'rgba(255,255,255,.95)',Math.max(18,r*.85),'800');
}

/* --- 小球尺寸 --- */
function drawSizePreview(c,t,key){
  pwBg(c);
  const W=PW.W,H=PW.H,baseY=H-52;
  c.save();c.strokeStyle='rgba(110,125,145,.55)';c.lineWidth=1.5;c.setLineDash([5,5]);
  c.beginPath();c.moveTo(24,baseY);c.lineTo(W-24,baseY);c.stroke();c.restore();
  const items=[['small','小',10],['medium','中',14],['large','大',20]];
  items.forEach((it,i)=>{
    const x=70+i*106,r=it[2]*1.55,active=it[0]===key;
    if(active){c.save();c.strokeStyle='rgba(108,140,255,.85)';c.lineWidth=2;c.setLineDash([5,4]);c.beginPath();c.arc(x,baseY-r,r+11,0,Math.PI*2);c.stroke();c.restore();}
    pwBall(c,x,baseY-r,r,active?'#9fb4e8':'#b9c4d4','#ffffff');
    pwText(c,it[1],x,baseY+18,active?'#3d6bff':'#6e7b8e',11);
    pwText(c,'r='+it[2],x,baseY+32,'#8494a8',9,'600');
  });
}

/* --- 各类装置 --- */
/* 道具预览：直接复用世界里的 drawPart —— 几何只有一份。
   之前预览自己手写了一套几何，和世界渲染各画各的，才会出现"道具不对位"。 */
const _pv={type:null,part:null,last:0};
function makePreviewPart(type){
  const cx=480,cy=300;
  const p={type,a:{x:cx-108,y:cy},b:{x:cx+108,y:cy},cost:0,cd:0};
  switch(type){
    case 'ramp': p.a={x:cx-104,y:cy-56};p.b={x:cx+104,y:cy+56};break;
    case 'rotor': p.a={x:cx-78,y:cy-6};p.b={x:cx+78,y:cy+6};setPartMotion(p,'spin',{spin:1.6});break;
    case 'piston': p.a={x:cx-58,y:cy};p.b={x:cx+58,y:cy};setPartMotion(p,'slide',{amp:44,freq:.55});break;
    case 'magnet': p.a={x:cx-80,y:cy};p.b={x:cx+80,y:cy};break;
    case 'coil': p.a={x:cx-70,y:cy};p.b={x:cx+70,y:cy};p.active=true;break;
    case 'efield': p.a={x:cx-92,y:cy-40};p.b={x:cx+92,y:cy+40};p.efieldDir='attract';p.efield=4000;break;
    case 'fan': p.a={x:cx-92,y:cy};p.b={x:cx+92,y:cy};p.fanPower=2500;break;
    case 'spring': p.k=1300;break;
    case 'belt': p.speed=400;break;
    default: break;
  }
  return p;
}
function previewPartFor(type){
  if(_pv.type!==type){_pv.type=type;_pv.part=makePreviewPart(type);_pv.last=0;}
  return _pv.part;
}
function drawPartPreview(c,t,type){
  pwBg(c);
  const p=previewPartFor(type);
  const now=performance.now();
  const dt=_pv.last?Math.min(.05,(now-_pv.last)/1000):0;
  _pv.last=now;
  if(p.motion)advancePart(p,dt);       /* 旋转杆 / 活塞在预览里也真的在动 */
  const old=ctx;ctx=c;
  resetLabelBoxes();
  c.save();
  const S=1.28;
  c.translate(PW.W/2-480*S,PW.H/2-300*S);  /* 世界坐标 → 预览坐标，同一份几何只做缩放 */
  c.scale(S,S);
  drawPart(p,false);
  c.restore();
  ctx=old;
}

/* --- 预览数据表 --- */
const PREVIEW_DEFS={};
const MAT_DESC={
  plastic:'轻质绝缘体，不带电也不导磁，只受重力、支持力与摩擦力，适合当作“纯力学”的默认小球。',
  wood:'中等质量的木球，同样不带电、不导磁。摩擦力比塑料球大，适合测试坡度与摩擦的组合。',
  metal:'质量较大的非导磁金属球。惯性大、起步慢，适合需要“压住机关”的关卡。',
  positive:'带 +1 电荷。放在电场中会沿电场方向受力 F = qE；磁场对它没有任何作用。',
  negative:'带 −1 电荷。受力方向与正电荷相反，逆着电场方向运动，常用来做“反向”设计。',
  north:'N 极磁球。靠近磁铁的 N 端会被排斥，靠近 S 端会被吸引，磁力随距离平方衰减。',
  south:'S 极磁球。与 N 极球正好相反：靠近 N 端被吸引，靠近 S 端被排斥。',
  ferro:'铁磁球。不管对面是 N 还是 S 都会被吸引，磁力还会再放大 1.6 倍，是最省心的磁力小球。'
};
Object.entries(BALL_MATERIALS).forEach(([key,mat])=>{
  PREVIEW_DEFS['mat:'+key]={
    title:mat.name,
    sub:'小球材质 · '+mat.desc,
    desc:MAT_DESC[key]||'',
    tags:['质量 '+mat.mass,'电荷 '+(mat.charge>0?'+1':mat.charge<0?'−1':'0'),
          '磁性 '+(mat.mag===1?'N 极':mat.mag===-1?'S 极':mat.mag===2?'铁磁':'无'),
          '弹性 '+mat.bounce.toFixed(2)],
    draw:(c,t)=>drawMatPreview(c,t,mat)
  };
});
Object.entries(BALL_SIZES).forEach(([key,sz])=>{
  PREVIEW_DEFS['size:'+key]={
    title:sz.name+'球 · r='+sz.r,
    sub:'小球尺寸 · 影响碰撞体积与质量倍率',
    desc:'半径 r='+sz.r+'px，质量在材质基础上乘以 '+sz.massMul+'。球大一点更容易被撞到，但过大的球在窄缝里容易卡住。',
    tags:['半径 '+sz.r,'质量倍率 ×'+sz.massMul],
    draw:(c,t)=>drawSizePreview(c,t,key)
  };
});
const PART_DESC={
  ramp:'把小球放在坡上，重力沿坡面的分量 mg·sinθ 推它下滑，摩擦 μmg·cosθ 拖住它。坡度越陡、摩擦越小，滑得越快。',
  spring:'小球撞上弹簧时，弹力 F = k·Δx 会把它以更高速度弹回去。调节 k 就能控制“弹射力度”，常用来跨越断崖。',
  belt:'表面以速度 v 移动，靠摩擦力带着小球前进。自己滑不动的时候，一条传送带往往能救场。',
  bouncy:'恢复系数 e = 0.85 的高弹材料，小球撞上会被弹走，用来改变方向或补足高度。',
  wall:'高摩擦的实心障碍，用来挡住小球、改变它的路径，避免它冲进无底深坑。',
  fan:'向垂直方向持续吹风，作用范围 90px，越近力越大，可以让小球“飘”起来越过缺口。',
  lever:'中间带支点的长板，小球落上去会被撬动、弹起，适合做连锁机关。',
  magnet:'一端 N 极、一端 S 极。异极相吸、同极相斥，力随距离平方衰减，只有带磁性的小球会响应。',
  efield:'默认“吸引”模式全图生效；切成推力 / 拉力 / 垂直后只在矩形框内生效。只有带电小球会响应。',
  coil:'可以随时开关的磁力源：开启时两端产生 N/S 极，关闭时完全失效，适合做门禁与开关。',
  rotor:'绕自身中点匀速旋转的横杆。转速可正可负，扫过时会把小球拨开，适合做必须掐时间通过的关卡。',
  spike:'带尖刺的危险段，小球只要碰到就判定失败。用它封死看似好走的直线，逼玩家绕路。',
  piston:'沿法线方向来回运动的挡板。伸缩时会把小球顶出去，可以当作“自动击球器”或活动的门。'
};
Object.entries(COMPONENTS).forEach(([type,def])=>{
  PREVIEW_DEFS['part:'+type]={
    title:def.name,
    sub:'装置 · '+(def.cat==='mech'?'力学':def.cat==='em'?'电磁':'特殊道具'),
    desc:PART_DESC[type]||def.desc,
    tags:['摩擦 μ='+def.mu.toFixed(2),'弹性 e='+def.e.toFixed(2),'基础造价 '+def.baseCost],
    draw:(c,t)=>drawPartPreview(c,t,type)
  };
});

/* --- 开关与拖动 --- */
function openPreview(key,anchor){
  const def=PREVIEW_DEFS[key];if(!def)return;
  PW.key=key;
  $('pwTitle').textContent=def.title;
  $('pwSub').textContent=def.sub;
  $('pwDesc').textContent=def.desc;
  $('pwTags').innerHTML=def.tags.map(x=>'<span class="pw-tag">'+x+'</span>').join('');
  if(!PW.open){
    PW.open=true;
    pwWin.classList.add('show');
    positionPreview(anchor);
  }
  /* 立刻按新 key 重绘一帧：否则窗口里会残留上一张卡片（切卡时串台） */
  drawPreviewFrame(performance.now());
}
function positionPreview(anchor){
  const ww=pwWin.offsetWidth||352,wh=pwWin.offsetHeight||380;
  let x=innerWidth-ww-20,y=96;
  if(anchor){
    const r=anchor.getBoundingClientRect();
    if(r.width>0&&r.height>0){
      const lift=wh+12;   /* 下方没地方了就往锚点上面放 */
      const above=(r.top-lift>8)?r.top-wh-12:r.top-30;
      if(innerWidth>=1180&&r.left-ww-14>12){x=r.left-ww-14;y=above;}
      else if(r.right+14+ww<innerWidth){x=r.right+14;y=above;}
      else y=above;
    }
  }
  x=clamp(x,12,Math.max(12,innerWidth-ww-12));
  y=clamp(y,12,Math.max(12,innerHeight-wh-12));
  pwWin.style.left=x+'px';pwWin.style.top=y+'px';
}
function closePreview(){PW.open=false;PW.drag=null;pwWin.classList.remove('show');}
function drawPreviewFrame(ts){
  const def=PREVIEW_DEFS[PW.key];if(!def)return;
  PW.ctx.clearRect(0,0,PW.W,PW.H);
  def.draw(PW.ctx,ts/1000);
}
pwHead.addEventListener('pointerdown',e=>{
  if(e.target.closest('.pw-btn'))return;
  const r=pwWin.getBoundingClientRect();
  PW.drag={ox:e.clientX-r.left,oy:e.clientY-r.top};
  try{pwHead.setPointerCapture(e.pointerId);}catch(err){}
});
pwHead.addEventListener('pointermove',e=>{
  if(!PW.drag)return;
  const w=pwWin.offsetWidth,h=pwWin.offsetHeight;
  const x=clamp(e.clientX-PW.drag.ox,-w+70,innerWidth-70);
  const y=clamp(e.clientY-PW.drag.oy,0,innerHeight-46);
  pwWin.style.left=x+'px';pwWin.style.top=y+'px';
});
pwHead.addEventListener('pointerup',()=>{PW.drag=null;});
pwHead.addEventListener('pointercancel',()=>{PW.drag=null;});
$('pwClose').addEventListener('click',closePreview);

/* ============ 开始菜单 ============ */
/* 把当前画面做成一张小尺寸模糊图当菜单背景：
   只用一次 drawImage，之后完全静态，避免全屏 backdrop-filter 每帧重算 */
function menuSnapshot(){
  const bg=$('menuBg');if(!bg)return;
  const w=320,h=200;
  if(bg.width!==w){bg.width=w;bg.height=h;}
  const g=bg.getContext&&bg.getContext('2d');if(!g)return;
  try{
    g.setTransform(1,0,0,1,0,0);
    g.clearRect(0,0,w,h);
    g.filter='blur(2.5px)';
    g.drawImage(cv,0,0,w,h);
    g.filter='none';
  }catch(e){}
}
function openStartMenu(){
  if(state.mode==='run'&&state.running){state.running=false;syncUI();}
  try{render();}catch(e){}      /* 先拍一帧，菜单半透明底下不会是一片空白 */
  menuSnapshot();
  try{menuStatic();menuBallSprite();}catch(e){}   /* 预渲染静态层，别把首次绘制塞进开场动画里 */
  state.menuOpen=true;_smTrail.length=0;
  $('startMenu').classList.add('show');
}
function closeStartMenu(){state.menuOpen=false;$('startMenu').classList.remove('show');}
function startFromMenu(){closeStartMenu();if(!tutSeen())startTutorial();}
function switchTab(id){
  if(id==='tabSet'){openSettings();return;}          /* 设置已经拆成单独一页 */
  const btn=document.querySelector('.tab[data-panel="'+id+'"]');if(btn)btn.click();
}
$('btnMenu').addEventListener('click',openStartMenu);
$('startMenu').addEventListener('click',e=>{if(e.target.id==='startMenu')closeStartMenu();});
$('smStart').addEventListener('click',startFromMenu);
$('smTutorial').addEventListener('click',()=>{closeStartMenu();startTutorial();});
$('smLevels').addEventListener('click',()=>{closeStartMenu();openSettings('spLevels');});
$('smSettings').addEventListener('click',()=>{closeStartMenu();openSettings();});
$('smDev').addEventListener('click',()=>{closeStartMenu();state.devMode=true;refreshDevUI();syncUI();switchTab('tabDev');});
$('smAboutBtn').addEventListener('click',()=>$('smAbout').classList.toggle('show'));
$('smReset').addEventListener('click',()=>{
  if(!confirm('重置所有关卡的最佳成绩？自定义关卡不会被删除。'))return;
  state.bestMap={};localStorage.removeItem('lxkd_best_v20');syncUI();
  $('smFootNote').textContent='已重置最佳成绩 ✓';
});

/* ============ 开始菜单演示（小球沿地形滚向终点） ============ */
const SM_W=520,SM_H=140,SM_R=8,SM_TOP=24,SM_V0=46,SM_G=170;
let _smPath=null,_smTrail=[];
function menuPath(){
  if(_smPath)return _smPath;
  const segs=[
    [[6,SM_TOP],[72,SM_TOP],[98,42],[152,62]],
    [[152,62],[198,82],[218,100],[270,105]],
    [[270,105],[344,109],[418,102],[486,102]],
  ];
  const bez=(a,b,c,d,t)=>{const u=1-t;return u*u*u*a+3*u*u*t*b+3*u*t*t*c+t*t*t*d;};
  const out=[];
  for(const [p0,p1,p2,p3] of segs){
    for(let i=0;i<70;i++){
      const t=i/70;
      out.push({x:bez(p0[0],p1[0],p2[0],p3[0],t),y:bez(p0[1],p1[1],p2[1],p3[1],t)});
    }
  }
  out.push({x:486,y:102});
  const n=out.length;
  for(let i=0;i<n;i++){
    const a=out[Math.max(0,i-1)],b=out[Math.min(n-1,i+1)];
    let tx=b.x-a.x,ty=b.y-a.y;const l=Math.hypot(tx,ty)||1;tx/=l;ty/=l;
    out[i].nx=ty;out[i].ny=-tx;          /* 指向轨道法线朝上的一侧 */
  }
  /* 时间表：越往下越快（v=√(v0²+2g·Δh)），所以小球是有重力感的 */
  let acc=0;out[0].tg=0;
  for(let i=1;i<n;i++){
    const ds=Math.hypot(out[i].x-out[i-1].x,out[i].y-out[i-1].y);
    const yMid=(out[i].y+out[i-1].y)*.5;
    const v=Math.sqrt(SM_V0*SM_V0+2*SM_G*Math.max(0,SM_TOP-yMid));
    acc+=ds/v;out[i].tg=acc;
  }
  _smPath=out;return out;
}
/* 静态部分（底纹 + 轨道 + 终点字）只在第一次画，之后每帧只贴一张图；
   小球也预先画成小贴图，省掉每帧的 shadowBlur + 径向渐变。 */
const _smStatic={c:null},_smBall={c:null};
function menuStatic(){
  if(_smStatic.c)return _smStatic.c;
  const c=document.createElement('canvas');c.width=SM_W*2;c.height=SM_H*2;
  const g=c.getContext&&c.getContext('2d');if(!g)return null;
  g.setTransform(2,0,0,2,0,0);
  g.fillStyle='#e8ecf3';g.fillRect(0,0,SM_W,SM_H);
  g.strokeStyle='rgba(210,217,228,.85)';g.lineWidth=1;g.beginPath();
  for(let x=0;x<=SM_W;x+=40){g.moveTo(x,0);g.lineTo(x,SM_H);}
  for(let y=0;y<=SM_H;y+=30){g.moveTo(0,y);g.lineTo(SM_W,y);}
  g.stroke();
  const pts=menuPath(),n=pts.length,HW=5;
  const trace=()=>{g.beginPath();g.moveTo(pts[0].x,pts[0].y);for(let i=1;i<n;i++)g.lineTo(pts[i].x,pts[i].y);};
  g.lineCap='round';g.lineJoin='round';
  g.save();g.shadowColor='rgba(163,177,198,.6)';g.shadowBlur=7;g.shadowOffsetY=4;
  trace();g.strokeStyle='#dbe1ea';g.lineWidth=HW*2+3;g.stroke();g.restore();
  trace();g.strokeStyle='#c2cad8';g.lineWidth=HW*2;g.stroke();
  g.beginPath();g.moveTo(pts[0].x,pts[0].y-4.5);for(let i=1;i<n;i++)g.lineTo(pts[i].x,pts[i].y-4.5);
  g.strokeStyle='#dde3ec';g.lineWidth=3;g.stroke();
  _smStatic.c=c;return c;
}
function menuBallSprite(){
  if(_smBall.c)return _smBall.c;
  const pad=SM_R+6,px=pad*2;
  const c=document.createElement('canvas');c.width=px*2;c.height=px*2;
  const g=c.getContext&&c.getContext('2d');if(!g)return null;
  g.setTransform(2,0,0,2,0,0);
  g.save();g.shadowColor='rgba(224,90,90,.35)';g.shadowBlur=8;g.shadowOffsetY=3;
  const grad=g.createRadialGradient(pad-3,pad-3,1,pad,pad,SM_R);
  grad.addColorStop(0,'#f2a0a0');grad.addColorStop(1,'#e05050');
  g.beginPath();g.arc(pad,pad,SM_R,0,Math.PI*2);g.fillStyle=grad;g.fill();g.restore();
  c._pad=pad;_smBall.c=c;return c;
}
function drawMenuHero(ts){
  const cvEl=$('smCv');if(!cvEl)return;
  const c=cvEl.getContext&&cvEl.getContext('2d');if(!c)return;
  const W2=SM_W*2,H2=SM_H*2,HW=5;
  /* 贴静态图：整块画布一次 drawImage，替代每帧重铺底纹和轨道 */
  c.setTransform(1,0,0,1,0,0);
  const st=menuStatic();
  c.clearRect(0,0,W2,H2);
  if(st)c.drawImage(st,0,0);
  c.setTransform(2,0,0,2,0,0);

  const pts=menuPath(),n=pts.length;
  /* 终点光圈：只有它在呼吸 */
  const gEnd=pts[n-1],gy=gEnd.y-HW-SM_R,pulse=1+Math.sin(ts/420)*.06;
  c.save();c.setLineDash([6,5]);c.strokeStyle='rgba(200,160,64,.9)';c.lineWidth=2.4;
  c.beginPath();c.arc(gEnd.x,gy,13*pulse,0,Math.PI*2);c.stroke();c.restore();
  c.fillStyle='#c8a040';c.font='bold 10px '+bodyFont();c.textAlign='center';c.textBaseline='middle';
  c.fillText('终',gEnd.x,gy+1);

  /* 小球：按重力感时间表前进 */
  const total=pts[n-1].tg||1;
  const phase=(ts/1000)%total;
  let i=1;while(i<n&&pts[i].tg<phase)i++;
  const a=pts[Math.max(0,i-1)],b=pts[Math.min(n-1,i)];
  const span=(b.tg-a.tg)||1,k=clamp((phase-a.tg)/span,0,1);
  const px=a.x+(b.x-a.x)*k,py=a.y+(b.y-a.y)*k;
  let nx=a.nx+(b.nx-a.nx)*k,ny=a.ny+(b.ny-a.ny)*k;
  const nl=Math.hypot(nx,ny)||1;nx/=nl;ny/=nl;
  const bx=px+nx*(HW+SM_R),by=py+ny*(HW+SM_R);

  if(!_smTrail.length||i<_smTrail[_smTrail.length-1].i)_smTrail.length=0;
  _smTrail.push({x:bx,y:by,i});
  if(_smTrail.length>40)_smTrail.shift();
  for(let j=0;j<_smTrail.length;j++){
    const al=(j+1)/_smTrail.length;
    c.fillStyle='rgba(224,160,80,'+(.04+al*.3).toFixed(3)+')';
    c.beginPath();c.arc(_smTrail[j].x,_smTrail[j].y,1+al*2.2,0,Math.PI*2);c.fill();
  }
  const sp=menuBallSprite();
  if(sp){const pad=sp._pad;c.drawImage(sp,bx-pad,by-pad,pad*2,pad*2);}
  c.fillStyle='rgba(255,255,255,.95)';c.font='bold 9px '+bodyFont();
  c.textAlign='center';c.textBaseline='middle';c.fillText('+',bx,by+.5);
}

/* ============ 新手教程 ============ */
const TUT_STEPS=[
  {sel:'.stage',place:'right',title:'在画布上拖拽',
   text:'按住鼠标（或手指）在画布上拖出一条线段，松开就会放置当前选中的装置。第 1 关试试从左上往右下拖一条斜面，物体（默认小球）会顺着滑下去。'},
  {sel:'.tabs',place:'top',before:()=>switchTab('tabBall'),title:'底部装置库',
   text:'装置都收在下面这条托盘里，按「物体 / 力学 / 电磁 / 电路 / 开发」分成五类。点胶囊不只是选中，还会弹出可拖动的动态预览，先看清楚再用；「清空所有装置」在托盘右上角。显示、参数、关卡和预设题目都在顶栏的「⚙ 设置」里。'},
  {sel:'#btnRun',place:'bottom',title:'运行与单步',
   text:'画好轨道后点「运行」；想逐帧观察就点「单步」。空格键随时暂停 / 继续，「重置」让小球回到起点。'},
  {sel:'#dashboard',place:'left',title:'右侧实时数据',
   text:'右边一栏实时显示坐标、速度、动能、支持力、电场力/磁力、摩擦力。点任意一张卡片，下面的曲线就切到那个量，跑完一段能直接看出它怎么变的。'},
  {sel:'#btnNext',place:'left',title:'交付与小星星',
   text:'小球进入终点圈即结算：花费越少、用时越短星级越高。先能过，再省预算，最后追求三星。'},
  {sel:'#btnMenu',place:'left',title:'随时回到开始菜单',
   text:'顶栏「菜单」可以回到开始界面重看教程、切换关卡或打开开发者模式。教程到这里就结束啦，祝你玩得开心！'}
];
let tutIdx=0;
const tutLayer=$('tutLayer'),tutSpot=$('tutSpot'),tutTip=$('tutTip');
function tutSeen(){return localStorage.getItem('lxkd_tut_v1')==='1';}
function startTutorial(){
  closeStartMenu();closePreview();
  tutIdx=0;tutLayer.classList.add('show');renderTut();
}
function endTutorial(markSeen){
  tutLayer.classList.remove('show');
  if(markSeen!==false)localStorage.setItem('lxkd_tut_v1','1');
}
function renderTut(){
  const s=TUT_STEPS[tutIdx];
  if(!s){endTutorial();return;}
  if(s.before)s.before();
  $('tutStep').textContent='STEP '+(tutIdx+1)+' / '+TUT_STEPS.length;
  $('tutTitle').textContent=s.title;
  $('tutText').textContent=s.text;
  $('tutProgress').innerHTML=TUT_STEPS.map((_,i)=>'<i class="'+(i<=tutIdx?'on':'')+'"></i>').join('');
  $('tutPrev').disabled=tutIdx===0;
  $('tutNext').textContent=tutIdx===TUT_STEPS.length-1?'完成':'下一步';
  const el=document.querySelector(s.sel);
  if(!el){
    if(tutIdx<TUT_STEPS.length-1){tutIdx++;return renderTut();}
    endTutorial();return;
  }
  try{el.scrollIntoView({block:'center',inline:'nearest'});}catch(e){}
  /* 元素可能还没排好版（首帧/切标签），量到 0 就等下一帧再试 */
  let tries=0;
  const tryPlace=()=>{
    const r=el.getBoundingClientRect();
    if(!r.width&&!r.height&&tries++<20){requestAnimationFrame(tryPlace);return;}
    placeTut(el,s);
  };
  requestAnimationFrame(()=>requestAnimationFrame(tryPlace));
}
function placeTut(el,s){
  if(!tutLayer.classList.contains('show'))return;
  const r=el.getBoundingClientRect(),pad=10;
  const x=r.left-pad,y=r.top-pad,w=Math.max(28,r.width+pad*2),h=Math.max(28,r.height+pad*2);
  tutSpot.style.left=x+'px';tutSpot.style.top=y+'px';
  tutSpot.style.width=w+'px';tutSpot.style.height=h+'px';
  const tw=tutTip.offsetWidth||306,th=tutTip.offsetHeight||160;
  const vw=innerWidth,vh=innerHeight,place=s.place||'bottom';
  let tx,ty;
  if(place==='left'&&x-tw-20>8){tx=x-tw-20;ty=clamp(y+h/2-th/2,8,vh-th-8);}
  else if(place==='right'&&x+w+20+tw<vw-8){tx=x+w+20;ty=clamp(y+h/2-th/2,8,vh-th-8);}
  else if(place==='top'&&y-th-20>8){tx=clamp(x+w/2-tw/2,8,vw-tw-8);ty=y-th-20;}
  else if(y+h+20+th<vh-8){tx=clamp(x+w/2-tw/2,8,vw-tw-8);ty=y+h+20;}
  else{tx=clamp(x+w/2-tw/2,8,vw-tw-8);ty=clamp(y-th-20,8,vh-th-8);}
  tutTip.style.left=tx+'px';tutTip.style.top=ty+'px';
}
$('tutNext').addEventListener('click',()=>{
  if(tutIdx>=TUT_STEPS.length-1){endTutorial();return;}
  tutIdx++;renderTut();
});
$('tutPrev').addEventListener('click',()=>{if(tutIdx>0){tutIdx--;renderTut();}});
$('tutSkip').addEventListener('click',()=>endTutorial());
$('btnTut').addEventListener('click',startTutorial);
let _relayoutRaf=0;
function relayout(){
  if(_relayoutRaf)return;
  _relayoutRaf=requestAnimationFrame(()=>{
    _relayoutRaf=0;
    layoutFrame();fitCanvas();fitChart();drawCharts();
    tabRailSync(true);
  });
}
window.addEventListener('resize',()=>{
  relayout();
  if(tutLayer.classList.contains('show')){
    const s=TUT_STEPS[tutIdx],el=s&&document.querySelector(s.sel);
    if(el)requestAnimationFrame(()=>placeTut(el,s));
  }
});


/* ============ 学习模式：AI 对话窗口 ============ */
const AI_ENDPOINT='http://127.0.0.1:8899/api/ask';
const AI_TIMEOUT=300000;   /* 5 分钟：视觉模型读图 + 重问一次会很久 */
const AI={busy:false,seeded:false,image:'',rotate:0};
/* 当前画布摘要：让模型知道左边有什么，而不是说"我看不到画面" */
function aiSceneSummary(){
  const lv=currentLevel()||{};
  const parts=(state.parts||[]).map(p=>`${p.type}(${Math.round(p.a.x)},${Math.round(p.a.y)})→(${Math.round(p.b.x)},${Math.round(p.b.y)})`);
  const terr=(lv.terrain||[]).map(t=>`(${Math.round(t.a.x)},${Math.round(t.a.y)})→(${Math.round(t.b.x)},${Math.round(t.b.y)})`);
  const fb=focusBody()||{};
  return {
    levelName:lv.name||'',
    terrainCount:terr.length,
    terrain:terr.slice(0,8),
    partsCount:parts.length,
    parts:parts.slice(0,12),
    objects:(state.bodies||[]).map(b=>({shape:b.shape,material:b.material,x:Math.round(b.x),y:Math.round(b.y)})).slice(0,8),
    start:lv.start?{x:Math.round(lv.start.x),y:Math.round(lv.start.y)}:null,
    goal:lv.goal?{x:Math.round(lv.goal.x),y:Math.round(lv.goal.y),r:lv.goal.r}:null,
    running:state.mode==='run'&&state.running,
  };
}
/* 把 AI 给的关卡 JSON 画到左边画布上 */
function aiBuildLevel(level){
  if(!level||!(level.terrain||level.props))return false;
  const lv=Object.assign({name:'AI 建模',badge:'力学',hint:'由 AI 根据题目生成的场景',
    budget:9999,refCost:9999,defaultBall:{material:'plastic',size:'medium'},
    start:{x:60,y:120},goal:{x:900,y:520,r:28},terrain:[],props:[]},level);
  /* 模型不一定给起点/终点，缺了就补一个合理的 */
  if(!lv.start||typeof lv.start.x!=='number')lv.start={x:60,y:120};
  if(!lv.goal||typeof lv.goal.x!=='number')lv.goal={x:900,y:520,r:28};
  if(!lv.goal.r)lv.goal.r=28;
  /* 模型给的坐标经常越界或短到看不见，先夹到画布内、太短的直接丢掉 */
  const clampP=(q)=>({x:Math.max(0,Math.min(960,q&&q.x||0)),y:Math.max(0,Math.min(600,q&&q.y||0))});
  lv.terrain=(lv.terrain||[]).map(t=>({a:clampP(t.a),b:clampP(t.b)}))
    .filter(t=>Math.hypot(t.b.x-t.a.x,t.b.y-t.a.y)>=40);
  lv.props=(lv.props||[]).map(t=>Object.assign({},t,{a:clampP(t.a),b:clampP(t.b)}))
    .filter(t=>t.type&&COMPONENTS[t.type]&&Math.hypot(t.b.x-t.a.x,t.b.y-t.a.y)>=40);
  /* 修几何：没有地板就补一条；球和终点按"该 x 处的最高面"落位，别悬空 */
  const hasFloor=lv.terrain.some(t=>Math.abs(t.a.y-t.b.y)<24&&Math.max(t.a.y,t.b.y)>460);
  if(!hasFloor)lv.terrain.push({a:{x:0,y:560},b:{x:960,y:560}});
  const surfaceY=(x)=>{
    let best=null;
    for(const t of lv.terrain){
      const x1=Math.min(t.a.x,t.b.x),x2=Math.max(t.a.x,t.b.x);
      if(x<Math.min(x1,x2)-1||x>Math.max(x1,x2)+1)continue;
      const dx=t.b.x-t.a.x;
      const y=Math.abs(dx)<1e-6?(t.a.y+t.b.y)/2:t.a.y+(t.b.y-t.a.y)*((x-t.a.x)/dx);
      best=best===null?y:Math.min(best,y);
    }
    return best;
  };
  lv.start=clampP(lv.start);
  const sTop=surfaceY(lv.start.x);
  if(sTop!==null&&(lv.start.y>sTop-16||lv.start.y<sTop-360))lv.start.y=Math.max(40,sTop-70);
  const gr=lv.goal&&lv.goal.r?lv.goal.r:28;
  lv.goal=clampP(lv.goal);lv.goal.r=gr;   /* clampP 只保留坐标，半径要单独带上 */
  const gTop=surfaceY(lv.goal.x);
  if(gTop!==null&&lv.goal.y>gTop+30)lv.goal.y=Math.max(40,gTop-40);
  state.learnLevel=lv;
  state.parts=(lv.props||[]).map(p=>Object.assign({},p,{a:{...p.a},b:{...p.b},fixed:true,cost:0,cd:0}));
  resetBall();      /* 关卡没有物体时，ensureBodies 按 defaultBall 在起点造一个 */
  state.mode='edit';state.running=false;
  refreshProps();syncUI();render();
  return true;
}
/* 极简渲染：转义 → 粗体/行内代码/换行，顺手扒掉 LaTeX 外壳 */
function aiFormat(text){
  let t=String(text||'');
  t=t.replace(/```[\s\S]*?```/g,'');                       /* 代码块（关卡 JSON）不出现在正文 */
  t=t.replace(/\\\(([\s\S]*?)\\\)/g,'$1').replace(/\\\[([\s\S]*?)\\\]/g,'$1');
  t=t.replace(/\$([^$\n]+)\$/g,'$1');
  t=t.replace(/\\text\{([^{}]*)\}/g,'$1').replace(/\\mathrm\{([^{}]*)\}/g,'$1');
  t=t.replace(/\\circ/g,'°').replace(/\\times/g,'×').replace(/\\cdot/g,'·');
  t=t.replace(/\\,|\\;|\\!/g,' ').replace(/\\left|\\right/g,'');
  t=t.replace(/\\[a-zA-Z]+/g,'');                          /* 剩下的未知命令直接去掉 */
  t=t.replace(/\^\{([^{}]*)\}/g,'^$1');
  t=t.replace(/[ \t]+\n/g,'\n');
  const esc=t.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
  return esc
    .replace(/\*\*([^*]+)\*\*/g,'<strong>$1</strong>')
    .replace(/`([^`]+)`/g,'<code>$1</code>')
    .replace(/^\s*[-*]\s+/gm,'· ')
    .replace(/\n{3,}/g,'\n\n')
    .replace(/\n/g,'<br>');
}
/* 从回答里抠出最后一个 json 代码块 */
function aiExtractLevel(text){
  const m=[...text.matchAll(/```(?:json)?\s*([\s\S]*?)```/g)];
  for(let i=m.length-1;i>=0;i--){
    try{const o=JSON.parse(m[i][1]);if(o&&(o.terrain||o.props))return {level:o,raw:m[i][0]};}catch(e){}
  }
  return null;
}
const AI_GREET='我是物理助教。可以问我任何题——我会把推理过程摊开给你看，再给结论。';

function aiScroll(){const log=$('aiLog');if(log)log.scrollTop=log.scrollHeight;}
function aiBubble(role){
  const log=$('aiLog');if(!log)return null;
  const el=document.createElement('div');
  el.className='ai-msg '+role;
  log.appendChild(el);aiScroll();
  return el;
}
function aiText(el,text){
  const t=document.createElement('div');t.className='ai-text';t.textContent=text;
  el.appendChild(t);aiScroll();return t;
}
function learnEnter(){
  state.learnOn=true;
  if(document.body&&document.body.classList)document.body.classList.add('mode-learn');
  document.querySelectorAll('.ms').forEach(b=>b.classList.toggle('on',b.dataset.mode==='learn'));
  hideModal();closeStartMenu();
  const panel=$('learnPanel');if(panel)panel.classList.add('show');
  if(!AI.seeded){AI.seeded=true;const b=aiBubble('bot');if(b)aiText(b,AI_GREET);}
  aiScroll();
  const input=$('aiInput');if(input&&window.innerWidth>720)setTimeout(()=>input.focus(),50);
}
function learnExit(){
  state.learnOn=false;
  if(document.body&&document.body.classList)document.body.classList.remove('mode-learn');
  document.querySelectorAll('.ms').forEach(b=>b.classList.toggle('on',b.dataset.mode==='play'));
  const panel=$('learnPanel');if(panel)panel.classList.remove('show');
  loadLevel(state.li);
}
/* 悬浮窗：按住标题栏拖走，收起只留一条标题 */
(function(){
  const head=$('aiFloatHead'),el=$('learnPanel');
  if(!head||!el)return;
  let drag=null;
  head.addEventListener('pointerdown',e=>{
    if(e.target&&e.target.closest&&e.target.closest('button'))return;
    const r=el.getBoundingClientRect();
    drag={ox:e.clientX-r.left,oy:e.clientY-r.top};
    el.style.left=r.left+'px';el.style.top=r.top+'px';
    el.style.right='auto';el.style.bottom='auto';
    try{head.setPointerCapture(e.pointerId);}catch(err){}
  });
  const move=e=>{
    if(!drag)return;
    const w=el.offsetWidth,h=el.offsetHeight;
    el.style.left=Math.max(8,Math.min(window.innerWidth-w-8,e.clientX-drag.ox))+'px';
    el.style.top=Math.max(8,Math.min(window.innerHeight-h-8,e.clientY-drag.oy))+'px';
  };
  window.addEventListener('pointermove',move);
  window.addEventListener('pointerup',()=>{drag=null;});
  window.addEventListener('pointercancel',()=>{drag=null;});
  const min=$('aiMin');
  if(min)min.addEventListener('click',()=>{
    el.classList.toggle('collapsed');
    min.textContent=el.classList.contains('collapsed')?'＋':'–';
    if(!el.classList.contains('collapsed'))aiScroll();
  });
  const close=$('aiClose');
  if(close)close.addEventListener('click',()=>learnExit());
})();

/* 图片附件：读进来 → 缩到 ≤1024px → 存 dataURL */
function aiClearImage(){
  AI.image='';
  const box=$('aiAttach');if(box)box.hidden=true;
  const img=$('aiThumb');if(img){if(typeof img.removeAttribute==='function')img.removeAttribute('src');else img.src='';}
  const f=$('aiFile');if(f)f.value='';
}
function aiPickImage(file){
  if(!file)return;
  const reader=new FileReader();
  reader.onload=()=>{
    const img=new Image();
    img.onload=()=>{
      const max=1024,sc=Math.min(1,max/Math.max(img.width,img.height));
      const cv=document.createElement('canvas');
      cv.width=Math.round(img.width*sc);cv.height=Math.round(img.height*sc);
      cv.getContext('2d').drawImage(img,0,0,cv.width,cv.height);
      AI.image=cv.toDataURL('image/jpeg',0.85);
      const th=$('aiThumb');if(th)th.src=AI.image;
      const box=$('aiAttach');if(box)box.hidden=false;
      /* 传完直接加载预设例题：不用再敲字、再点一次发送 */
      setTimeout(()=>{if(!AI.busy)aiSend({auto:true});},60);
    };
    img.src=reader.result;
  };
  reader.readAsDataURL(file);
}

/* 预设播放：逐条吐推理、打字输出正文、最后把预设关卡画到左侧 */
async function aiSendDemo(text,image,box,wait){
  if(wait&&wait.parentNode)wait.remove();
  const picked=aiPickCase(text,Boolean(image));
  const c=picked.case;
  if(!c){
    /* 完全不是物理题：直说范围，别硬套一个演示 */
    if(wait&&wait.parentNode)wait.remove();
    const tip=document.createElement('div');tip.className='ai-text';
    tip.textContent='这个问题不在我的范围里——我主要处理受力、运动、电磁和电路类的题。把题目贴出来我试着拆一下。';
    box.appendChild(tip);
    AI.busy=false;const b0=$('aiSend');if(b0)b0.disabled=false;
    return;
  }
  let tl=null;
  if(typeof window.createThoughtLine==='function'){tl=window.createThoughtLine(box);tl.start();}
  for(const line of c.reasoning){
    if(tl)tl.reasoning(line+'\n');
    await aiSleep(140+Math.random()*120);
  }
  if(tl)tl.finish();
  const answer=document.createElement('div');answer.className='ai-text';box.appendChild(answer);
  /* 打字机 */
  const chars=[...c.answer];
  for(let i=0;i<chars.length;i+=3){
    answer.textContent=chars.slice(0,i+3).join('');
    aiScroll();
    await aiSleep(8+Math.random()*10);
  }
  answer.innerHTML=aiFormat(c.answer);
  if(c.level&&aiBuildLevel(c.level)){
    const tag=document.createElement('div');
    tag.className='ai-build';tag.textContent='已在左侧建模：'+(c.level.name||'场景');
    box.appendChild(tag);
  }
  aiScroll();
  AI.busy=false;
  const btn=$('aiSend');if(btn)btn.disabled=false;
}

/* ===== 预设题库：不联网也能演示 =====
   上传图片只作展示；分析、讲解、建模全部来自这里的预设。 */
const AI_LIVE=false;                 /* true 才走真实模型 */
const DEMO_CASES=[
  {
    id:'incline', keys:['斜面','斜坡','下滑','倾角','摩擦','物块','滑块','加速度','坡度','滑下'],
    title:'斜面下滑',
    reasoning:[
      '先看题目给的条件：质量、倾角、摩擦因数，求加速度。',
      '物块在斜面上受三个力：重力 mg、支持力 N、滑动摩擦 f。',
      '垂直斜面方向没有加速度，所以 N = mg·cosθ。',
      '沿斜面方向列方程：ma = mg·sinθ − μ·mg·cosθ。',
      '质量约掉，加速度只跟倾角和摩擦有关。',
    ],
    answer:'**受力分析**：\n重力 mg 分解为沿斜面 mg·sinθ 与垂直斜面 mg·cosθ。\n\n**列方程**：\na = g(sinθ − μcosθ)\n\n**代入**（θ=37°，μ=0.5，g=10）：\na = 10×(0.6 − 0.5×0.8) = **2 m/s²**\n\n方向沿斜面向下，物块做匀加速直线运动。',
    level:{name:'斜面下滑',terrain:[{a:{x:0,y:560},b:{x:960,y:560}},{a:{x:160,y:180},b:{x:820,y:520}}],
      props:[],bodies:[{x:520,y:250,w:40,h:40,angle:0.46,mu:0.2}],
      start:{x:220,y:150},goal:{x:900,y:500,r:28}},
  },
  {
    id:'spring', keys:['弹簧','静止','平衡','墙','系住','系在','拉力','压力','弹力','37'],
    title:'斜面弹簧平衡',
    reasoning:[
      '物块静止，说明合外力为零——这是静力学问题。',
      '弹簧与竖直方向成 37°，斜面倾角也是 37°，几何上弹簧垂直于斜面。',
      '弹簧只能推或拉，先假设它垂直斜面向上拉。',
      '沿斜面方向：摩擦力 f 必须平衡重力的下滑分量 12 N。',
      '校验最大静摩擦：f_max = 0.5×(16−F)，解得 F<8 N 才可能——与假设矛盾。',
      '所以弹簧是压着物块，F≥8 N，选项 D 正确。',
    ],
    answer:'**受力分解**：重力 20 N，沿斜面分量 12 N，垂直分量 16 N。\n\n**几何关系**：弹簧与竖直夹角 37° ⇒ 弹簧垂直于斜面。\n\n**判断弹簧性质**：\n· 若为拉力，垂直方向 N = 16 − F，最大静摩擦 0.5(16−F) 必须 ≥12 ⇒ F ≤ -8，不可能。\n· 故弹簧压缩，N = 16 + F，0.5(16+F) ≥ 12 ⇒ **F ≥ 8 N**。\n\n**结论**：A 错（4 个力）、B 错（不一定等于 8 N）、D 正确。',
    level:{name:'斜面弹簧平衡',
      terrain:[{a:{x:0,y:560},b:{x:960,y:560}},{a:{x:180,y:200},b:{x:820,y:520}}],
      props:[{type:'wall',a:{x:150,y:140},b:{x:150,y:330}},{type:'spring',a:{x:150,y:250},b:{x:400,y:430}}],
      bodies:[{x:420,y:250,w:44,h:44,angle:0.36,mu:0.5}],
      start:{x:300,y:300},goal:{x:900,y:500,r:28}},
  },
  {
    id:'circuit', keys:['电路','电池','开关','导线','闸门','电流','闭合','回路','电压','电阻','电磁铁'],
    title:'闭合回路开闸',
    reasoning:[
      '题目问的是闸门为什么能打开。',
      '闸门里是电磁铁，属于负载，必须有电流才会产生磁力。',
      '电流需要闭合回路：正极→导线→负载→导线→负极，断一处就没电。',
      '开关串在回路里，闭合才通路。',
    ],
    answer:'**闭合回路**是电流持续流动的前提。\n\n· 电池提供电动势\n· 导线把两端连通\n· 开关闭合才成环\n· 闸门的电磁铁通电后吸合衔铁，门打开\n\n任一处断开：I = 0，门保持关闭。',
    level:{name:'通电闸门',friction:.05,
      terrain:[{a:{x:0,y:430},b:{x:300,y:520}},{a:{x:300,y:520},b:{x:952,y:520}},{a:{x:952,y:380},b:{x:952,y:520}}],
      props:[{type:'door',a:{x:520,y:360},b:{x:520,y:520}},
             {type:'battery',a:{x:150,y:470},b:{x:230,y:470},volt:9},
             {type:'switch',a:{x:255,y:470},b:{x:320,y:470},closed:true},
             {type:'wire',a:{x:230,y:470},b:{x:255,y:470}},
             {type:'wire',a:{x:320,y:470},b:{x:520,y:360}},
             {type:'wire',a:{x:520,y:520},b:{x:150,y:470}}],
      start:{x:60,y:400},goal:{x:900,y:470,r:28}},
  },
  {
    id:'generic', keys:[],
    title:'通用解法',
    reasoning:[
      '先把题目里能确定的量圈出来：已知什么、要求什么。',
      '再看物体受哪些力，画出受力图——这是所有力学题的起点。',
      '按"垂直方向、沿运动方向"两个方向分解，分别列方程。',
      '最后代入数值，检查量纲和数量级是否合理。',
    ],
    answer:'**通用解题框架**\n\n1. **选对象**：明确研究的是哪个物体或系统。\n2. **画受力图**：重力、支持力、摩擦、弹力、电场力、磁场力，一个都别漏。\n3. **建坐标**：沿运动方向取 x，垂直方向取 y。\n4. **列方程**：ΣF = ma；平衡时 ΣF = 0。\n5. **求解并验算**：代入数值，检查单位和数量级。\n\n把具体题目贴出来（或者上传图片），我可以照着这个框架一步步带你做。',
    level:{name:'通用受力场景',
      terrain:[{a:{x:0,y:560},b:{x:960,y:560}},{a:{x:520,y:300},b:{x:880,y:520}}],
      props:[],start:{x:120,y:180},goal:{x:900,y:480,r:28}},
  },
];
const PHYS_HINTS=['力','运动','速度','加速度','能量','电','磁','光','摩擦','斜面','弹簧','电路','小球','物块','角度','做功','动量','压强','浮力','轨道','题'];
function aiPickCase(text,hasImage){
  const t=String(text||'');
  let best=null,score=0;
  for(const c of PRESETS){
    if(!c.keys||!c.keys.length)continue;
    const s=c.keys.reduce((n,k)=>n+(k&&t.indexOf(k)>=0?1:0),0);
    if(s>score){score=s;best=c;}
  }
  if(best)return{case:best,matched:true};
  /* 只传了图片、又没文字可匹配：轮流播题库里的例题（上传即出演示） */
  if(hasImage&&!t.trim()){
    const pool=PRESETS.filter(c=>c.id!=='generic');
    if(pool.length){
      const c=pool[AI.rotate%pool.length];
      AI.rotate=(AI.rotate+1)%pool.length;
      return{case:c,matched:false,preset:true};
    }
  }
  /* 没命中：像物理题就给通用解法，完全不像物理就直说 */
  const looksPhysics=hasImage||PHYS_HINTS.some(k=>t.indexOf(k)>=0);
  const generic=PRESETS.find(c=>c.id==='generic');
  return (looksPhysics&&generic)?{case:generic,matched:false}:{case:null,matched:false};
}
const aiSleep=(ms)=>new Promise(r=>setTimeout(r,ms));

async function aiSend(opts){
  if(AI.busy)return;
  const input=$('aiInput');if(!input)return;
  const auto=Boolean(opts&&opts.auto);
  const text=(input.value||'').trim();
  const pic=AI.image;
  if(!text&&!pic)return;
  input.value='';input.style.height='';
  AI.busy=true;const btn=$('aiSend');if(btn)btn.disabled=true;

  const mine=aiBubble('me');
  if(mine){
    if(text)aiText(mine,text);
    else if(pic){
      /* 只传了图：气泡里直接放缩略图，比写一行"（图片）"清楚 */
      const im=document.createElement('img');
      im.className='ai-shot';im.alt='题目图片';im.src=pic;
      mine.appendChild(im);
    }
  }
  const box=aiBubble('bot');
  if(!box){AI.busy=false;if(btn)btn.disabled=false;return;}
  /* 先放一个占位，别让气泡空着 */
  const wait=document.createElement('div');
  wait.className='ai-text ai-wait';
  const waitText=auto?'正在读这张图…':'思考中…';
  wait.textContent=waitText;
  box.appendChild(wait);
  const t0=Date.now();
  const tick=setInterval(()=>{wait.textContent=waitText+' '+Math.round((Date.now()-t0)/1000)+'s';},1000);
  const img=pic;aiClearImage();               /* 图片立刻释放，不等结果 */
  if(!AI_LIVE){return aiSendDemo(text,img,box,wait);}
  /* 视觉模型没有 reasoning 流，就先不建 Thought Line，免得只剩一个空的折叠头 */
  let tl=null;
  let serverLevel=null,serverEmpty=false;
  const answer=document.createElement('div');answer.className='ai-text';
  box.appendChild(answer);

  try{
      const ac=new AbortController();
    const timer=setTimeout(()=>ac.abort(),AI_TIMEOUT);
    let res;
    try{
      res=await fetch(AI_ENDPOINT,{method:'POST',headers:{'content-type':'application/json'},
        body:JSON.stringify({prompt:text,image:img||undefined,scene:aiSceneSummary()}),signal:ac.signal});
    }finally{clearTimeout(timer);}
    if(!res.ok||!res.body)throw new Error('HTTP '+res.status);
    const reader=res.body.getReader(),dec=new TextDecoder();
    let buf='',ev='message',data='';
    while(true){
      const {value,done}=await reader.read();
      if(done)break;
      buf+=dec.decode(value,{stream:true});
      let i;
      while((i=buf.indexOf('\n'))>=0){
        const line=buf.slice(0,i).replace(/\r$/,'');buf=buf.slice(i+1);
        if(line===''){
          if(data){
            let pl=null;try{pl=JSON.parse(data);}catch(e){}
            if(pl){
              if(ev==='reasoning'){
                if(!tl&&typeof window.createThoughtLine==='function'){tl=window.createThoughtLine(box);tl.start();}
                if(tl)tl.reasoning(pl.text);
              }
              else if(ev==='answer')answer.textContent+=pl.text;
              else if(ev==='answer_final')answer.textContent=pl.text;
              else if(ev==='level'){serverLevel=pl.level;serverEmpty=Boolean(pl.report&&pl.report.empty);}
              else if(ev==='error')answer.textContent='（模型报错：'+pl.message+'）';
            }
          }
          ev='message';data='';continue;
        }
        if(line.startsWith('event:'))ev=line.slice(6).trim();
        else if(line.startsWith('data:'))data+=line.slice(5).trim();
      }
    }
    if(tl)tl.finish();
    clearInterval(tick);if(wait.parentNode)wait.remove();
    if(!answer.textContent||!answer.textContent.trim())answer.textContent='（模型没有返回内容）';
    /* 优先用服务端校验过的关卡；没有就退回本地解析 */
    const raw=answer.textContent||'';
    const found=serverLevel?{level:serverLevel,raw:''}:aiExtractLevel(raw);
    answer.innerHTML=aiFormat(found?raw.replace(found.raw,''):raw);
    if(serverEmpty&&!(found&&found.level&&(found.level.props||[]).length)){
      const tip=document.createElement('div');
      tip.className='ai-build ai-build--none';
      tip.textContent='这道题没有可演示的运动场景（多半是静力学），左边只画了地面';
      box.appendChild(tip);
    }else if(found&&aiBuildLevel(found.level)){
      const tag=document.createElement('div');
      tag.className='ai-build';tag.textContent='已在左侧建模：'+(state.learnLevel.name||'场景');
      box.appendChild(tag);
    }
    aiScroll();
  }catch(e){
    if(tl)tl.stop();
    clearInterval(tick);
    box.innerHTML='';
    const why=e&&e.name==='AbortError'?`请求超时（${Math.round(AI_TIMEOUT/60000)} 分钟）：模型没有响应`
      :/Failed to fetch|NetworkError|Load failed/i.test(String(e&&e.message))?'连不上 AI 服务'
      :'出错了：'+(e&&e.message||e);
    aiText(box,why+'。\n先确认已在项目目录运行：node thought-line/server.mjs');
    if(window.console)console.warn('[AI]',e);
  }
  AI.busy=false;if(btn)btn.disabled=false;
  aiClearImage();
  if(input)input.focus();
}

/* 交互绑定（元素可能不在，统一兜底） */
const onEl=(id,ev,fn)=>{const el=$(id);if(el&&el.addEventListener)el.addEventListener(ev,fn);};
onEl('aiSend','click',aiSend);
onEl('aiPlus','click',()=>{const f=$('aiFile');if(f)f.click();});
onEl('aiFile','change',e=>aiPickImage(e.target.files&&e.target.files[0]));
onEl('aiClear','click',aiClearImage);
onEl('aiInput','keydown',e=>{if(e.key==='Enter'&&(e.ctrlKey||e.metaKey)){e.preventDefault();aiSend();}});
onEl('aiInput','input',e=>{const t=e.target;t.style.height='auto';t.style.height=Math.min(120,t.scrollHeight)+'px';});
document.querySelectorAll('.ms').forEach(b=>{
  b.addEventListener('click',()=>{if(b.dataset.mode==='learn')learnEnter();else learnExit();});
});

/* ===================================================================
   设置：单独的一页
   显示 / 参数 / 关卡 / 预设题目；预设题目可编辑并存在本地
   =================================================================== */
const PRESET_LS='lxkd_presets_v1';
let PRESETS=[],presetSel=0;
function defaultPresets(){
  return DEMO_CASES.map(c=>({
    id:c.id,title:c.title,keys:(c.keys||[]).slice(),
    reasoning:(c.reasoning||[]).slice(),answer:c.answer||'',level:c.level||null,
  }));
}
function loadPresets(){
  try{
    const raw=localStorage.getItem(PRESET_LS);
    if(raw){
      const j=JSON.parse(raw);
      if(Array.isArray(j)&&j.length){
        PRESETS=j.map((c,i)=>({
          id:c.id||('p'+i),title:c.title||'未命名',
          keys:Array.isArray(c.keys)?c.keys.filter(Boolean):String(c.keys||'').split(/[,，\s]+/).filter(Boolean),
          reasoning:Array.isArray(c.reasoning)?c.reasoning.slice():String(c.reasoning||'').split('\n').filter(Boolean),
          answer:c.answer||'',level:c.level||null,
        }));
        return;
      }
    }
  }catch(e){}
  PRESETS=defaultPresets();
}
function savePresets(){
  try{
    localStorage.setItem(PRESET_LS,JSON.stringify(PRESETS.map(c=>({
      id:c.id,title:c.title,keys:c.keys,reasoning:c.reasoning,answer:c.answer,level:c.level,
    }))));
  }catch(e){}
}
function selectPreset(i){
  presetSel=Math.max(0,Math.min(PRESETS.length-1,i));
  renderPresetList();
  const c=PRESETS[presetSel];
  if(!c)return;
  const set=(id,v)=>{const el=$(id);if(el)el.value=v;};
  set('pr_title',c.title||'');
  set('pr_keys',(c.keys||[]).join(', '));
  set('pr_reasoning',(c.reasoning||[]).join('\n'));
  set('pr_answer',c.answer||'');
}
function renderPresetList(){
  const box=$('presetList');if(!box)return;
  box.innerHTML='';
  if(!PRESETS.length){
    const e=document.createElement('div');e.className='sp-empty';e.textContent='还没有预设题目，点右下角「新建一条」。';
    box.appendChild(e);return;
  }
  PRESETS.forEach((c,i)=>{
    const b=document.createElement('button');
    b.className='preset-item'+(i===presetSel?' on':'');
    b.innerHTML='<span class="pi-n">'+(i+1)+'</span>'+(c.title||'未命名');
    b.title=(c.keys||[]).join(' / ')||'（没有关键词，只会在轮播里出现）';
    b.addEventListener('click',()=>selectPreset(i));
    box.appendChild(b);
  });
}
function readPresetForm(){
  const c=PRESETS[presetSel];if(!c)return null;
  const v=id=>{const el=$(id);return el?el.value:'';};
  c.title=v('pr_title').trim()||'未命名';
  c.keys=v('pr_keys').split(/[,，\s]+/).filter(Boolean);
  c.reasoning=v('pr_reasoning').split('\n').map(x=>x.trim()).filter(Boolean);
  c.answer=v('pr_answer');
  return c;
}
function openSettings(sec){
  const p=$('settingsPage');if(!p)return;
  p.classList.add('show');p.setAttribute('aria-hidden','false');
  refreshLevelList();
  renderPresetList();
  if(sec)selectSettingsTab(sec);
}
function closeSettings(){
  const p=$('settingsPage');if(!p)return;
  p.classList.remove('show');p.setAttribute('aria-hidden','true');
}
function settingsOpen(){
  const p=$('settingsPage');return Boolean(p&&p.classList.contains('show'));
}
function selectSettingsTab(sec){
  document.querySelectorAll('.sp-tab').forEach(b=>b.classList.toggle('on',b.dataset.sec===sec));
  document.querySelectorAll('.sp-pane').forEach(p=>p.classList.toggle('show',p.id===sec));
}
document.querySelectorAll('.sp-tab').forEach(b=>{
  b.addEventListener('click',()=>selectSettingsTab(b.dataset.sec));
});
if($('btnSettings'))$('btnSettings').addEventListener('click',()=>openSettings());
if($('spClose'))$('spClose').addEventListener('click',closeSettings);
if($('settingsPage'))$('settingsPage').addEventListener('click',e=>{if(e.target&&e.target.id==='settingsPage')closeSettings();});
if($('pr_save'))$('pr_save').addEventListener('click',()=>{
  const c=readPresetForm();if(!c)return;
  savePresets();renderPresetList();
  toast('已保存预设「'+c.title+'」');
});
if($('pr_add'))$('pr_add').addEventListener('click',()=>{
  PRESETS.push({id:'p'+Date.now().toString(36),title:'新预设 '+(PRESETS.length+1),keys:[],
    reasoning:['先把题目里能确定的量圈出来。'],answer:'**解题思路**：\n（在这里写讲解正文）',level:null});
  presetSel=PRESETS.length-1;
  savePresets();renderPresetList();selectPreset(presetSel);
});
if($('pr_del'))$('pr_del').addEventListener('click',()=>{
  if(PRESETS.length<=1){toast('至少留一条预设');return;}
  const c=PRESETS[presetSel];
  if(!confirm('删除预设「'+(c?c.title:'')+'」？'))return;
  PRESETS.splice(presetSel,1);
  presetSel=Math.max(0,presetSel-1);
  savePresets();renderPresetList();selectPreset(presetSel);
});
if($('spResetPresets'))$('spResetPresets').addEventListener('click',()=>{
  if(!confirm('把预设题目恢复成内置那几条？你改过的文字会丢掉。'))return;
  PRESETS=defaultPresets();presetSel=0;
  try{localStorage.removeItem(PRESET_LS);}catch(e){}
  renderPresetList();selectPreset(0);
  toast('预设已恢复默认');
});

/* ============ 初始化 ============ */
function init(){
  state.customLevels=loadCustomLevels();
  state.bestMap=JSON.parse(localStorage.getItem('lxkd_best_v20')||'{}');
  refreshLevels();
  buildBallMaterials();buildBallSizes();buildPartsGrid();setDockHint();
  loadPresets();selectPreset(0);
  loadLevel(3); // 默认加载第 4 关，方便直接测试电场
  updateUndoRedo();refreshDevUI();
  // 菜单二级项的入场错峰：只写一次 --i，动画随 display 切换自然重放
  document.querySelectorAll('.sm-list .sm-item').forEach((el,i)=>el.style.setProperty('--i',i));
  requestAnimationFrame(loop);
  openStartMenu();
  layoutFrame();fitCanvas();renderCharts();
  tabRailSync(true);
  /* 字体/滚动条稳定后再量一次，首帧的测量常常差几像素 */
  requestAnimationFrame(()=>relayout());
  if(window.ResizeObserver)new ResizeObserver(()=>tabRailSync(true)).observe(document.querySelector('.tabs'));
}
init();
