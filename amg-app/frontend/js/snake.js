(()=> {
'use strict';
const $=id=>document.getElementById(id);
const canvas=$('snakeBoard');
if(!canvas) return;
const ctx=canvas.getContext('2d');
const COLS=20,ROWS=20,SIZE=600,CELL=SIZE/COLS;
canvas.width=SIZE;canvas.height=SIZE;
const BEST_KEY='amg_snake_best';
const SPEEDS={easy:175,medium:135,hard:100,challenging:72};
let snake=[],direction={x:1,y:0},queued={x:1,y:0},food={x:14,y:10};
let score=0,best=0,timer=null,running=false,ended=false,pausedByShell=false,moveInterval=135;
try{best=Number(localStorage.getItem(BEST_KEY)||0)||0}catch{}
$('snakeBest').textContent=best;
const COLORS={bg:'#1a1a2e',grid:'#26334f',head:'#72f59a',body:'#2ecc71',food:'#ef5350',text:'#fff',muted:'rgba(255,255,255,.56)'};
function placeFood(){
 let attempts=0;
 do{food={x:Math.floor(Math.random()*COLS),y:Math.floor(Math.random()*ROWS)};attempts++}
 while(snake.some(p=>p.x===food.x&&p.y===food.y)&&attempts<COLS*ROWS*2);
}
function cell(x,y,color,inset=2){
 ctx.fillStyle=color;
 const px=x*CELL+inset,py=y*CELL+inset,size=CELL-inset*2,r=Math.min(7,size*.22);
 ctx.beginPath();ctx.roundRect(px,py,size,size,r);ctx.fill();
}
function draw(){
 ctx.fillStyle=COLORS.bg;ctx.fillRect(0,0,SIZE,SIZE);
 ctx.strokeStyle=COLORS.grid;ctx.lineWidth=1;
 for(let n=0;n<=COLS;n++){
  const p=n*CELL+.5;ctx.beginPath();ctx.moveTo(p,0);ctx.lineTo(p,SIZE);ctx.stroke();
  ctx.beginPath();ctx.moveTo(0,p);ctx.lineTo(SIZE,p);ctx.stroke();
 }
 // Food: vivid red arcade pellet with a soft glow.
 const fx=(food.x+.5)*CELL,fy=(food.y+.5)*CELL;
 ctx.save();ctx.fillStyle=COLORS.food;ctx.shadowColor='rgba(239,83,80,.7)';ctx.shadowBlur=16;
 ctx.beginPath();ctx.arc(fx,fy,CELL*.34,0,Math.PI*2);ctx.fill();ctx.restore();
 ctx.fillStyle='rgba(255,255,255,.55)';ctx.beginPath();ctx.arc(fx-CELL*.09,fy-CELL*.11,CELL*.09,0,Math.PI*2);ctx.fill();
 // Rounded, continuous green body.
 snake.forEach((part,i)=>{
  const color=i===0?COLORS.head:(i%2?COLORS.body:'#27bd68');
  cell(part.x,part.y,color,i===0?1:2);
 });
 // Head eyes face the current travel direction.
 if(snake.length){
  const h=snake[0],cx=(h.x+.5)*CELL,cy=(h.y+.5)*CELL;
  const side={x:-direction.y,y:direction.x};
  for(const sign of [-1,1]){
   const ex=cx+direction.x*CELL*.19+side.x*CELL*.19*sign;
   const ey=cy+direction.y*CELL*.19+side.y*CELL*.19*sign;
   ctx.fillStyle='#123a2b';ctx.beginPath();ctx.arc(ex,ey,CELL*.075,0,Math.PI*2);ctx.fill();
   ctx.fillStyle='#fff';ctx.beginPath();ctx.arc(ex-direction.x*1.2,ey-direction.y*1.2,CELL*.025,0,Math.PI*2);ctx.fill();
  }
 }
 // Compact score in the top-right, like the supplied arcade reference.
 ctx.textAlign='right';ctx.fillStyle='rgba(255,255,255,.72)';
 ctx.font='800 27px ui-monospace, SFMono-Regular, Menlo, monospace';
 ctx.fillText(String(score),SIZE-CELL*.55,CELL*1.15);
 if(best){ctx.fillStyle=COLORS.muted;ctx.font='600 15px ui-monospace, monospace';ctx.fillText('BEST '+best,SIZE-CELL*.55,CELL*1.85)}
 ctx.textAlign='left';
 if(!running){
  if(ended) drawOverlay('GAME OVER','Score '+score+'  ·  Tap Play Again');
  else if(!score) drawOverlay('SNAKE','Swipe or use the arrows to start');
 }
 if(pausedByShell)drawOverlay('PAUSED','Resume when you are ready');
}
function drawOverlay(title,subtitle){
 ctx.fillStyle='rgba(0,0,0,.58)';ctx.fillRect(0,0,SIZE,SIZE);
 ctx.textAlign='center';ctx.fillStyle=COLORS.text;
 ctx.font='800 43px ui-monospace,monospace';ctx.fillText(title,SIZE/2,SIZE/2-12);
 ctx.fillStyle=COLORS.muted;ctx.font='600 16px ui-monospace,monospace';
 ctx.fillText(subtitle,SIZE/2,SIZE/2+27);ctx.textAlign='left';
}
function updateScore(){
 $('snakeScore').textContent=score;
 if(score>best){best=score;$('snakeBest').textContent=best;try{localStorage.setItem(BEST_KEY,String(best))}catch{}}
}
function setState(value){$('snakeState').textContent=value}
function reset(){
 clearInterval(timer);timer=null;running=false;ended=false;pausedByShell=false;score=0;
 snake=[{x:10,y:10},{x:9,y:10},{x:8,y:10}];
 direction={x:1,y:0};queued={x:1,y:0};placeFood();updateScore();
 setState('READY');$('snakePause').disabled=true;$('snakePause').textContent='Pause';
 $('snakeStart').textContent='Start game';$('snakeMessage').textContent='Ready when you are.';draw();
}
function finish(){
 clearInterval(timer);timer=null;running=false;ended=true;setState('GAME OVER');
 $('snakePause').disabled=true;$('snakeMessage').textContent='Game over. Final score: '+score+'.';
 $('snakeStart').textContent='Play again';draw();
}
function tick(){
 direction=queued;
 const head={x:(snake[0].x+direction.x+COLS)%COLS,y:(snake[0].y+direction.y+ROWS)%ROWS};
 const eating=head.x===food.x&&head.y===food.y;
 // Moving into the cell just vacated by the tail is legal when not eating.
 const collisionBody=eating?snake:snake.slice(0,-1);
 if(collisionBody.some(p=>p.x===head.x&&p.y===head.y)){finish();return}
 snake.unshift(head);
 if(eating){score+=1;updateScore();placeFood();if(window.AMGGameSounds)AMGGameSounds.collect()}
 else snake.pop();
 draw();
}
function start(){
 if(running||pausedByShell)return;
 if(ended||!snake.length)reset();
 running=true;ended=false;setState('PLAYING');$('snakePause').disabled=false;
 $('snakeStart').textContent='Running';$('snakeMessage').textContent='Collect the red food and avoid your tail.';
 timer=setInterval(tick,moveInterval);draw();
}
function pause(){
 if(running){clearInterval(timer);timer=null;running=false;setState('PAUSED');$('snakePause').textContent='Resume';$('snakeMessage').textContent='Game paused.';draw()}
 else if(!ended&&!pausedByShell){start();$('snakePause').textContent='Pause'}
}
function steer(name){
 if(pausedByShell)return;
 const map={up:{x:0,y:-1},down:{x:0,y:1},left:{x:-1,y:0},right:{x:1,y:0}};
 const next=map[name];if(!next)return;
 if(next.x===-direction.x&&next.y===-direction.y)return;
 queued=next;
 if(!running&&!ended)start();
}
document.querySelectorAll('[data-dir]').forEach(button=>button.addEventListener('click',()=>steer(button.dataset.dir)));
$('snakeStart').addEventListener('click',start);
$('snakePause').addEventListener('click',pause);
$('snakeReset').addEventListener('click',reset);
if(window.AMGGameSounds)$('snakeSoundToggle').textContent=AMGGameSounds.isEnabled()?'Sound: On':'Sound: Off';
$('snakeSoundToggle').addEventListener('click',()=>{
 const on=window.AMGGameSounds?AMGGameSounds.toggle():false;
 $('snakeSoundToggle').textContent=on?'Sound: On':'Sound: Off';
});
const keyMap={ArrowUp:'up',ArrowDown:'down',ArrowLeft:'left',ArrowRight:'right',37:'left',38:'up',39:'right',40:'down'};
window.addEventListener('keydown',event=>{
 const action=keyMap[event.key]||keyMap[event.keyCode];
 if(action&&!event.target.closest('input,textarea,select')){event.preventDefault();steer(action)}
});
let touchStart=null;
canvas.addEventListener('touchstart',event=>{
 if(event.touches.length!==1)return;
 const t=event.touches[0];touchStart={x:t.clientX,y:t.clientY};
},{passive:true});
canvas.addEventListener('touchend',event=>{
 if(!touchStart)return;
 const t=event.changedTouches[0],dx=t.clientX-touchStart.x,dy=t.clientY-touchStart.y;touchStart=null;
 if(Math.abs(dx)<12&&Math.abs(dy)<12){if(!running&&!ended)start();return}
 if(Math.abs(dx)>Math.abs(dy))steer(dx>0?'right':'left');else steer(dy>0?'down':'up');
},{passive:true});
canvas.addEventListener('contextmenu',event=>event.preventDefault());
document.addEventListener('amg:game-pause',()=>{
 if(running){pausedByShell=true;clearInterval(timer);timer=null;running=false;setState('PAUSED');draw()}
});
document.addEventListener('amg:game-resume',()=>{
 if(pausedByShell){pausedByShell=false;running=true;timer=setInterval(tick,moveInterval);setState('PLAYING');draw()}
});
document.addEventListener('amg:game-difficulty',event=>{
 moveInterval=SPEEDS[event.detail?.difficulty]||SPEEDS.medium;
 if(running&&!pausedByShell){clearInterval(timer);timer=setInterval(tick,moveInterval)}
});
reset();
})();