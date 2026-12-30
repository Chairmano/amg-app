(()=> {
'use strict';
const $=id=>document.getElementById(id);
const canvas=$('mazeBoard');
if(!canvas)return;
const ctx=canvas.getContext('2d');
const W=380,H=420,CELL=20,ROWS=21,COLS=19;
const MAP=[
'###################',
'#........#........#',
'#o##.###.#.###.##o#',
'#.................#',
'#.##.#.#####.#.##.#',
'#....#...#...#....#',
'####.### # ###.####',
'   #.#       #.#   ',
'####.# ##-## #.####',
'    .  #   #  .    ',
'####.# ##### #.####',
'   #.#       #.#   ',
'####.# ##### #.####',
'#........#........#',
'#.##.###.#.###.##.#',
'#o.#.....P.....#.o#',
'##.#.#.#####.#.#.##',
'#....#...#...#....#',
'#.######.#.######.#',
'#.................#',
'###################'
];
const DIRS={up:[0,-1],down:[0,1],left:[-1,0],right:[1,0]};
const OPP={up:'down',down:'up',left:'right',right:'left'};
const COLORS=['#ff4d61','#ff9bd1','#39d9ed','#ffb84d'];
const BEST_KEY='amg_maze_muncher_best';
const $score=$('mazeScore'),$best=$('mazeBest'),$level=$('mazeLevel'),$lives=$('mazeLives'),$state=$('mazeState'),$message=$('mazeMessage');
const SPEEDS={easy:{player:5.8,ghost:4.35},medium:{player:6.5,ghost:5.6},hard:{player:7.1,ghost:6.25},challenging:{player:7.7,ghost:6.8}};
let grid=[],dots=0,player=null,ghosts=[],score=0,lives=3,level=1,best=0,state='ready',scared=0,clock=0,modeTimer=0,chase=false,flash=0,last=0,raf=0,paused=false,difficulty='medium',playerSpeed=6.5,ghostSpeed=5.6,eatChain=0;
try{best=Number(localStorage.getItem(BEST_KEY)||0)||0}catch{}
$best.textContent=best;
const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
const wrap=x=>(x+COLS)%COLS;
const cell=(x,y)=>y<0||y>=ROWS?'#':grid[y][wrap(x)];
const open=(x,y,ghost=false)=>{const c=cell(x,y);return c!=='#'&&(c!=='-'||ghost)};
function sync(){
 $score.textContent=score;$best.textContent=best;$level.textContent=level;$lives.textContent='♥'.repeat(Math.max(0,lives))||'–';
 $state.textContent=state.toUpperCase();
}
function message(t){$message.textContent=t}
function actor(x,y,dir){return{x,y,dir,next:dir,t:0,stopped:dir}}
function resetActors(){
 const py=MAP.findIndex(r=>r.includes('P')),px=MAP[py].indexOf('P');
 player=actor(px,py,'left');
 const house={x:9,y:9},exit={x:9,y:7};
 ghosts=COLORS.map((color,i)=>({
  ...actor(i===0?exit.x:house.x-1+i%3,i===0?exit.y:house.y,'left'),
  color,mode:i===0?'free':'home',home:i===0?0:i*2.6,
  corner:[[17,1],[1,1],[17,19],[1,19]][i]
 }));
 scared=0;eatChain=0;modeTimer=0;chase=false;
}
function newLevel(){
 grid=MAP.map(r=>r.split(''));
 dots=grid.flat().filter(c=>c==='.'||c==='o').length;
 resetActors();
}
function newGame(){
 score=0;lives=3;level=1;newLevel();state='ready';flash=0;sync();message('Eat every dot. Power pellets let you catch the ghosts.');
 draw();
}
function saveBest(){if(score>best){best=score;try{localStorage.setItem(BEST_KEY,String(best))}catch{}}}
function addScore(n){score+=n;saveBest();sync()}
function eat(x,y){
 const c=grid[y]?.[wrap(x)];
 if(c!=='.'&&c!=='o')return;
 grid[y][wrap(x)]=' ';dots--;addScore(c==='o'?50:10);
 if(c==='o'){
  scared=Math.max(2,7-(level-1)*.45);eatChain=0;
  ghosts.forEach(g=>{if(g.mode==='free')g.dir=OPP[g.dir]||'left'});
 }
 if(dots<=0){state='clear';flash=1.5;message('Level cleared! Get ready for the next maze.');sync()}
}
function dist(x,y,d,t){const v=DIRS[d];return(x+v[0]-t.x)**2+(y+v[1]-t.y)**2}
function playerChoose(){
 if(open(player.x+DIRS[player.next][0],player.y+DIRS[player.next][1]))player.dir=player.next;
 if(!open(player.x+DIRS[player.dir][0],player.y+DIRS[player.dir][1]))player.dir=null;
 eat(player.x,player.y);
}
function target(g,i){
 if(g.mode==='eyes')return{x:9,y:9};
 if(g.mode==='out')return{x:9,y:7};
 if(!chase)return{x:g.corner[0],y:g.corner[1]};
 const d=DIRS[player.dir||player.stopped]||[0,0];
 if(i===1)return{x:player.x+d[0]*4,y:player.y+d[1]*4};
 if(i===2)return{x:player.x*2-ghosts[0].x,y:player.y*2-ghosts[0].y};
 if(i===3&&Math.hypot(g.x-player.x,g.y-player.y)<7)return{x:g.corner[0],y:g.corner[1]};
 return{x:player.x,y:player.y};
}
function ghostChoose(g){
 const i=ghosts.indexOf(g);
 if(g.mode==='eyes'&&g.x===9&&g.y===9)g.mode='out';
 if(g.mode==='out'&&g.x===9&&g.y===7)g.mode='free';
 const door=g.mode==='eyes'||g.mode==='out';
 let opts=Object.keys(DIRS).filter(d=>d!==OPP[g.dir]&&open(g.x+DIRS[d][0],g.y+DIRS[d][1],door));
 if(!opts.length)opts=[OPP[g.dir]];
 if(scared>0&&g.mode==='free'){g.dir=opts[Math.floor(Math.random()*opts.length)];return}
 const t=target(g,i);
 opts.sort((a,b)=>dist(g.x,g.y,a,t)-dist(g.x,g.y,b,t));
 g.dir=opts[0];
}
function step(a,speed,dt,choose){
 if(!a.dir)return;
 a.t+=speed*dt;
 while(a.t>=1){
  a.t-=1;
  const d=DIRS[a.dir];a.x=wrap(a.x+d[0]);a.y+=d[1];
  choose(a);
  if(!a.dir){a.t=0;break}
 }
}
function loseLife(){
 lives--;sync();state='dying';flash=1.2;message(lives?'Caught! Watch the ghosts.':'Game over. Start again to play another round.');
}
function finish(){
 state='over';saveBest();sync();message('Game over. You scored '+score+' and reached level '+level+'. Press Play again.');
}
function update(dt){
 clock+=dt;
 if(state==='clear'){flash-=dt;if(flash<=0){level++;newLevel();state='play';message('Level '+level+' — the ghosts are faster.');sync()}return}
 if(state==='dying'){flash-=dt;if(flash<=0){if(lives>0){resetActors();state='play';sync()}else finish()}return}
 if(state!=='play'||paused)return;
 if(scared>0)scared=Math.max(0,scared-dt);
 modeTimer+=dt;
 if(modeTimer>(chase?20:7)){modeTimer=0;chase=!chase;ghosts.forEach(g=>{if(g.mode==='free')g.dir=OPP[g.dir]||g.dir})}
 if(player.dir&&player.next===OPP[player.dir]){
  const d=DIRS[player.dir];player.x=wrap(player.x+d[0]);player.y+=d[1];player.t=1-player.t;player.dir=player.next;
 }
 if(player.dir)step(player,playerSpeed,dt,playerChoose);
 else if(open(player.x+DIRS[player.next][0],player.y+DIRS[player.next][1]))player.dir=player.next;
 const px=player.x+(player.dir?DIRS[player.dir][0]*player.t:0),py=player.y+(player.dir?DIRS[player.dir][1]*player.t:0);
 ghosts.forEach(g=>{
  if(state!=='play')return;
  if(g.mode==='home'){g.home-=dt;if(g.home<=0){g.mode='out';g.x=9;g.y=9;g.t=0;g.dir='up'}return}
  const tunnel=g.y===9&&(g.x<4||g.x>COLS-5);
  const gs=g.mode==='eyes'?ghostSpeed*1.8:scared>0&&g.mode==='free'?ghostSpeed*.55:tunnel?ghostSpeed*.55:ghostSpeed;
  step(g,gs,dt,ghostChoose);
  const gx=g.x+DIRS[g.dir][0]*g.t,gy=g.y+DIRS[g.dir][1]*g.t;
  if(g.mode!=='eyes'&&Math.abs(px-gx)<.58&&Math.abs(py-gy)<.58){
   if(scared>0&&g.mode==='free'){g.mode='eyes';eatChain++;addScore(100*2**eatChain)}
   else if(g.mode==='free')loseLife();
  }
 });
}
function pos(a){const d=DIRS[a.dir]||[0,0];return[(a.x+d[0]*a.t+.5)*CELL,(a.y+d[1]*a.t+.5)*CELL]}
function drawPlayer(){
 const [x,y]=pos(player),dir=player.dir||player.stopped||'left';
 const angle={right:0,down:Math.PI/2,left:Math.PI,up:-Math.PI/2}[dir];
 const mouth=state==='dying'?clamp((1.2-flash)*2.7,0,Math.PI):Math.abs(Math.sin(clock*12))*.72+.06;
 if(state==='dying'&&flash<.12)return;
 ctx.fillStyle='#ffd23f';ctx.beginPath();ctx.moveTo(x,y);ctx.arc(x,y,9,angle+mouth/2,angle+Math.PI*2-mouth/2);ctx.closePath();ctx.fill();
}
function drawGhost(g){
 if(state==='dying')return;
 const [x,y]=pos(g),r=9,blue=scared>0&&g.mode==='free',blink=blue&&scared<2&&Math.floor(clock*6)%2;
 if(g.mode!=='eyes'){
  ctx.fillStyle=blue?(blink?'#fff':'#293cff'):g.color;
  ctx.beginPath();ctx.arc(x,y-1,r,Math.PI,0);ctx.lineTo(x+r,y+r);
  for(let k=0;k<4;k++)ctx.lineTo(x+r-(k+.5)*r/2,y+r-(k%2?0:4));
  ctx.lineTo(x-r,y+r);ctx.closePath();ctx.fill();
 }
 if(blue){ctx.fillStyle='#ffd9a8';ctx.fillRect(x-5,y-3,3,3);ctx.fillRect(x+2,y-3,3,3);return}
 const d=DIRS[g.dir]||[-1,0];
 [-4,4].forEach(o=>{ctx.fillStyle='#fff';ctx.beginPath();ctx.arc(x+o,y-3,3.4,0,Math.PI*2);ctx.fill();ctx.fillStyle='#1d2bd6';ctx.beginPath();ctx.arc(x+o+d[0]*1.4,y-3+d[1]*1.4,1.7,0,Math.PI*2);ctx.fill()});
}
function draw(){
 ctx.fillStyle='#03030d';ctx.fillRect(0,0,W,H);
 ctx.lineJoin='round';ctx.lineCap='round';
 for(let y=0;y<ROWS;y++)for(let x=0;x<COLS;x++){
  const c=grid[y]?.[x],X=x*CELL,Y=y*CELL;
  if(c==='#'){
   ctx.strokeStyle='#263dff';ctx.lineWidth=2.4;ctx.strokeRect(X+2,Y+2,CELL-4,CELL-4);
   ctx.fillStyle='rgba(35,47,180,.11)';ctx.fillRect(X+4,Y+4,CELL-8,CELL-8);
  }else if(c==='-'){ctx.fillStyle='#ffb8ff';ctx.fillRect(X,Y+8,CELL,4)}
  else if(c==='.'){ctx.fillStyle='#ffd9a8';ctx.fillRect(X+8,Y+8,4,4)}
  else if(c==='o'&&Math.floor(clock*4)%2){ctx.fillStyle='#ffd9a8';ctx.beginPath();ctx.arc(X+10,Y+10,6,0,Math.PI*2);ctx.fill()}
 }
 ghosts.forEach(drawGhost);drawPlayer();
 if(state==='ready'||state==='over'||state==='paused'||state==='clear'){
  ctx.fillStyle='rgba(3,3,18,.65)';ctx.fillRect(0,0,W,H);
  ctx.textAlign='center';ctx.fillStyle='#ffd23f';ctx.font='900 24px system-ui';
  const title=state==='ready'?'MAZE MUNCHER':state==='over'?'GAME OVER':state==='clear'?'LEVEL CLEAR!':'PAUSED';
  ctx.fillText(title,W/2,190);ctx.fillStyle='#fff';ctx.font='600 12px system-ui';
  ctx.fillText(state==='ready'?'Press Start or tap the maze':state==='over'?'Press Play again':state==='clear'?'Get ready for the next maze':'Resume when ready',W/2,215);
 }
}
function loop(t){
 const dt=Math.min(.05,(t-(last||t))/1000);last=t;update(dt);draw();raf=requestAnimationFrame(loop);
}
function start(){
 if(state==='over'||state==='clear'||state==='dying')newGame();
 state='play';paused=false;sync();message('Use arrows, WASD, swipe or the direction pad.');draw();
}
function turn(d){
 if(!DIRS[d]||paused||state==='over')return;
 player.next=d;
 if(state==='ready')start();
}
function setDifficulty(v){
 difficulty=SPEEDS[v]?v:'medium';playerSpeed=SPEEDS[difficulty].player;ghostSpeed=SPEEDS[difficulty].ghost;
}
document.querySelectorAll('[data-maze-dir]').forEach(b=>b.addEventListener('pointerdown',e=>{e.preventDefault();turn(b.dataset.mazeDir)},{passive:false}));
$('mazeStart').addEventListener('click',start);
$('mazeReset').addEventListener('click',()=>{newGame()});
$('mazeSound').addEventListener('click',()=>{
 const s=window.AMGGameSounds,enabled=s?s.toggle():false;
 $('mazeSound').textContent=enabled?'Sound: On':'Sound: Off';
});
if(window.AMGGameSounds)$('mazeSound').textContent=AMGGameSounds.isEnabled()?'Sound: On':'Sound: Off';
const keymap={ArrowUp:'up',ArrowDown:'down',ArrowLeft:'left',ArrowRight:'right',w:'up',s:'down',a:'left',d:'right'};
window.addEventListener('keydown',e=>{
 const d=keymap[e.key];if(d&&!e.target.closest('input,textarea,select,button')){e.preventDefault();turn(d)}
});
let touch=null;
canvas.addEventListener('touchstart',e=>{if(e.touches.length===1)touch={x:e.touches[0].clientX,y:e.touches[0].clientY}},{passive:true});
canvas.addEventListener('touchend',e=>{
 if(!touch)return;const dx=e.changedTouches[0].clientX-touch.x,dy=e.changedTouches[0].clientY-touch.y;touch=null;
 if(Math.max(Math.abs(dx),Math.abs(dy))>14)turn(Math.abs(dx)>Math.abs(dy)?(dx>0?'right':'left'):(dy>0?'down':'up'));
},{passive:true});
document.addEventListener('amg:game-pause',()=>{if(state==='play'){paused=true;state='paused';sync();draw()}});
document.addEventListener('amg:game-resume',()=>{if(paused){paused=false;state='play';sync();draw()}});
document.addEventListener('amg:game-difficulty',e=>setDifficulty(e.detail?.difficulty));
setDifficulty('medium');newGame();raf=requestAnimationFrame(loop);
})();