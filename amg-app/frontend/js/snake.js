(()=>{
'use strict';
const $=id=>document.getElementById(id);
const canvas=$('snakeBoard'),ctx=canvas.getContext('2d');
const SIZE=420,CELLS=21,CELL=SIZE/CELLS;
let snake=[],direction={x:1,y:0},queued={x:1,y:0},food={x:15,y:10},score=0,timer=null,running=false,ended=false,pausedByShell=false,moveInterval=135;
const storageKey='amg_snake_best';
let best=Number(localStorage.getItem(storageKey)||0);
$('snakeBest').textContent=best;
function randomFood(){
  let p;
  do{p={x:Math.floor(Math.random()*CELLS),y:Math.floor(Math.random()*CELLS)}}
  while(snake.some(s=>s.x===p.x&&s.y===p.y));
  return p;
}
function draw(){
  ctx.clearRect(0,0,SIZE,SIZE);
  ctx.fillStyle='#07162b';ctx.fillRect(0,0,SIZE,SIZE);
  ctx.strokeStyle='rgba(121,164,204,.075)';ctx.lineWidth=1;
  for(let n=0;n<=CELLS;n++){
    const p=n*CELL;ctx.beginPath();ctx.moveTo(p,0);ctx.lineTo(p,SIZE);ctx.stroke();ctx.beginPath();ctx.moveTo(0,p);ctx.lineTo(SIZE,p);ctx.stroke();
  }
  ctx.fillStyle='#f3c451';ctx.shadowColor='rgba(243,196,81,.7)';ctx.shadowBlur=13;
  ctx.beginPath();ctx.arc((food.x+.5)*CELL,(food.y+.5)*CELL,CELL*.28,0,Math.PI*2);ctx.fill();ctx.shadowBlur=0;
  // Join body segments into one continuous, rounded snake before adding scale details.
  if(snake.length>1){
    ctx.strokeStyle='#49b99f';ctx.lineWidth=CELL*.72;ctx.lineCap='round';ctx.lineJoin='round';
    ctx.beginPath();ctx.moveTo((snake[0].x+.5)*CELL,(snake[0].y+.5)*CELL);
    snake.slice(1).forEach(part=>ctx.lineTo((part.x+.5)*CELL,(part.y+.5)*CELL));ctx.stroke();
  }
  // Draw a continuous, rounded snake with a distinct head and animated-looking scales.
  snake.forEach((part,index)=>{
    const cx=(part.x+.5)*CELL,cy=(part.y+.5)*CELL;
    const radius=index===0?CELL*.47:CELL*.43;
    ctx.fillStyle=index===0?'#b9f5e2':(index%2?'#43b99c':'#55c9a8');
    ctx.shadowColor=index===0?'rgba(151,244,218,.45)':'transparent';
    ctx.shadowBlur=index===0?9:0;
    ctx.beginPath();ctx.arc(cx,cy,radius,0,Math.PI*2);ctx.fill();
    ctx.shadowBlur=0;
    if(index>0&&index%3===0){
      ctx.fillStyle='rgba(9,55,61,.24)';ctx.beginPath();ctx.arc(cx,cy,CELL*.12,0,Math.PI*2);ctx.fill();
    }
  });
  // Head eyes sit on the leading edge and turn with the snake.
  if(snake.length){
    const head=snake[0],cx=(head.x+.5)*CELL,cy=(head.y+.5)*CELL;
    const forward=direction,side={x:-forward.y,y:forward.x};
    for(const offset of [-1,1]){
      const ex=cx+forward.x*CELL*.19+side.x*CELL*.19*offset;
      const ey=cy+forward.y*CELL*.19+side.y*CELL*.19*offset;
      ctx.fillStyle='#083344';ctx.beginPath();ctx.arc(ex,ey,CELL*.075,0,Math.PI*2);ctx.fill();
      ctx.fillStyle='#fff';ctx.beginPath();ctx.arc(ex-forward.x*1.2,ey-forward.y*1.2,CELL*.025,0,Math.PI*2);ctx.fill();
    }
  }
}
function updateScore(){
  $('snakeScore').textContent=score;
  if(score>best){best=score;$('snakeBest').textContent=best;try{localStorage.setItem(storageKey,String(best))}catch{}}
}
function setState(text){$('snakeState').textContent=text}
function reset(){
  clearInterval(timer);timer=null;running=false;ended=false;score=0;
  snake=[{x:8,y:10},{x:7,y:10},{x:6,y:10}];direction={x:1,y:0};queued={x:1,y:0};food=randomFood();
  updateScore();setState('READY');$('snakePause').disabled=true;$('snakePause').textContent='Pause';$('snakeStart').textContent='Start game';$('snakeMessage').textContent='Ready when you are.';draw();
}
function finish(){
  clearInterval(timer);timer=null;running=false;ended=true;setState('GAME OVER');
  $('snakePause').disabled=true;$('snakeMessage').textContent='Game over. Final score: '+score+'. Press Start game to play again.';
  $('snakeStart').textContent='Play again';
}
function tick(){
  direction=queued;
  const head={x:snake[0].x+direction.x,y:snake[0].y+direction.y};
  const eating=head.x===food.x&&head.y===food.y;
  const body=eating?snake:snake.slice(0,-1);
  if(head.x<0||head.y<0||head.x>=CELLS||head.y>=CELLS||body.some(p=>p.x===head.x&&p.y===head.y)){finish();return;}
  snake.unshift(head);
  if(eating){score+=10;updateScore();food=randomFood();if(window.AMGGameSounds)AMGGameSounds.collect()}else snake.pop();
  draw();
}
function start(){
  if(running)return;
  if(ended||!snake.length)reset();
  running=true;ended=false;setState('PLAYING');$('snakePause').disabled=false;$('snakeStart').textContent='Running';$('snakeMessage').textContent='Use the arrow pad to steer.';
  timer=setInterval(tick,moveInterval);
}
function pause(){
  if(running){clearInterval(timer);timer=null;running=false;setState('PAUSED');$('snakePause').textContent='Resume';$('snakeMessage').textContent='Game paused. Resume when ready.'}
  else if(!ended&&snake.length){start();$('snakePause').textContent='Pause'}
}
function steer(name){
  if(pausedByShell)return;
  const map={up:{x:0,y:-1},down:{x:0,y:1},left:{x:-1,y:0},right:{x:1,y:0}};
  const next=map[name];if(!next)return;
  if(next.x===-direction.x&&next.y===-direction.y)return;
  queued=next;if(window.AMGGameSounds)AMGGameSounds.move();
}
document.querySelectorAll('[data-dir]').forEach(button=>button.addEventListener('click',()=>steer(button.dataset.dir)));
$('snakeStart').addEventListener('click',start);$('snakePause').addEventListener('click',pause);$('snakeReset').addEventListener('click',reset);
if(window.AMGGameSounds)$('snakeSoundToggle').textContent=AMGGameSounds.isEnabled()?'Sound: On':'Sound: Off';
$('snakeSoundToggle').addEventListener('click',()=>{
 const on=window.AMGGameSounds?AMGGameSounds.toggle():false;
 $('snakeSoundToggle').textContent=on?'Sound: On':'Sound: Off';
});
window.addEventListener('keydown',event=>{
  const map={ArrowUp:'up',ArrowDown:'down',ArrowLeft:'left',ArrowRight:'right'};
  if(map[event.key]&&!event.target.closest('input,textarea,select')){event.preventDefault();steer(map[event.key]);}
});
canvas.addEventListener('gesturestart',event=>event.preventDefault(),{passive:false});
canvas.addEventListener('contextmenu',event=>event.preventDefault());
document.addEventListener('amg:game-pause',()=>{if(running){pausedByShell=true;clearInterval(timer);timer=null;setState('PAUSED')}});
document.addEventListener('amg:game-resume',()=>{if(pausedByShell){pausedByShell=false;if(running)timer=setInterval(tick,moveInterval);setState('PLAYING')}});
document.addEventListener('amg:game-difficulty',e=>{const speeds={easy:165,medium:135,hard:105,challenging:78};moveInterval=speeds[e.detail?.difficulty]||135;if(running&&!pausedByShell){clearInterval(timer);timer=setInterval(tick,moveInterval)}});
reset();
})();