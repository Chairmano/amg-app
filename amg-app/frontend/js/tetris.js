(()=>{
'use strict';
const $=id=>document.getElementById(id),canvas=$('tetrisBoard'),ctx=canvas.getContext('2d'),COLS=10,ROWS=20,UNIT=30;
const shapes=[[[1,1,1,1]],[[1,1],[1,1]],[[0,1,0],[1,1,1]],[[1,0,0],[1,1,1]],[[0,0,1],[1,1,1]],[[0,1,1],[1,1,0]],[[1,1,0],[0,1,1]]],palette=['#5bb7e8','#e8c45d','#a48be8','#e98c5d','#5ed2a5','#e76a79','#62c4c7'];
let grid=[],piece=null,score=0,lines=0,level=1,timer=null,running=false,paused=false,baseSpeed=550,difficulty='medium',ended=false;
function emptyGrid(){return Array.from({length:ROWS},()=>Array(COLS).fill(0))}
function newPiece(){const i=Math.floor(Math.random()*shapes.length),shape=shapes[i].map(r=>r.slice());return {shape,color:i+1,x:Math.floor((COLS-shape[0].length)/2),y:0}}
function valid(p,x=p.x,y=p.y,shape=p.shape){return shape.every((row,dy)=>row.every((v,dx)=>!v||(x+dx>=0&&x+dx<COLS&&y+dy<ROWS&&(y+dy<0||!grid[y+dy][x+dx]))))}
function draw(){
 ctx.fillStyle='#07162b';ctx.fillRect(0,0,canvas.width,canvas.height);ctx.strokeStyle='rgba(121,164,204,.12)';
 for(let y=0;y<ROWS;y++)for(let x=0;x<COLS;x++){ctx.strokeRect(x*UNIT,y*UNIT,UNIT,UNIT);if(grid[y][x])block(x,y,palette[grid[y][x]-1])}
 if(piece)piece.shape.forEach((r,y)=>r.forEach((v,x)=>{if(v&&piece.y+y>=0)block(piece.x+x,piece.y+y,palette[piece.color-1])}));
 $('tetrisScore').textContent=score;$('tetrisLines').textContent=lines;$('tetrisLevel').textContent=level;
}
function block(x,y,color){ctx.fillStyle=color;ctx.fillRect(x*UNIT+1,y*UNIT+1,UNIT-2,UNIT-2);ctx.fillStyle='rgba(255,255,255,.2)';ctx.fillRect(x*UNIT+3,y*UNIT+3,UNIT-6,3)}
function lockPiece(){piece.shape.forEach((r,y)=>r.forEach((v,x)=>{if(v&&piece.y+y>=0)grid[piece.y+y][piece.x+x]=piece.color}));let count=0;grid=grid.filter(row=>{if(row.every(Boolean)){count++;return false}return true});while(grid.length<ROWS)grid.unshift(Array(COLS).fill(0));if(count){lines+=count;score+=[0,100,300,500,800][count]*level;level=1+Math.floor(lines/10)}piece=newPiece();if(!valid(piece)){finish();return}draw()}
function tick(){if(!piece)return;if(valid(piece,piece.x,piece.y+1))piece.y++;else lockPiece();draw()}
function speed(){return Math.max(85,baseSpeed-(level-1)*38)}
function startTimer(){clearInterval(timer);if(running&&!paused)timer=setInterval(tick,speed())}
function finish(){running=false;ended=true;clearInterval(timer);timer=null;$('tetrisMessage').textContent='Game over — score '+score+'. Press Restart to play again.';$('tetrisStart').disabled=false;$('tetrisStart').textContent='Play again'}
function move(dx){if(!running||paused||!piece)return;if(valid(piece,piece.x+dx,piece.y)){piece.x+=dx;draw()}}
function rotate(){if(!running||paused||!piece)return;const shape=piece.shape[0].map((_,i)=>piece.shape.map(row=>row[i]).reverse());if(valid(piece,piece.x,piece.y,shape)){piece.shape=shape;draw()}}
function down(){if(!running||paused||!piece)return;if(valid(piece,piece.x,piece.y+1)){piece.y++;score+=1}else lockPiece();draw()}
function drop(){if(!running||paused||!piece)return;while(valid(piece,piece.x,piece.y+1))piece.y++;score+=2;lockPiece();draw()}
function start(){if(running&&!ended)return;if(ended)reset();running=true;paused=false;$('tetrisStart').disabled=true;$('tetrisStart').textContent='Playing…';$('tetrisMessage').textContent='Keep clearing rows.';startTimer()}
function reset(){clearInterval(timer);timer=null;grid=emptyGrid();score=0;lines=0;level=1;piece=newPiece();running=false;paused=false;ended=false;$('tetrisStart').disabled=false;$('tetrisStart').textContent='Start game';$('tetrisMessage').textContent='Ready. Clear complete rows to score.';draw()}
function control(cmd){if(cmd==='left')move(-1);if(cmd==='right')move(1);if(cmd==='down')down();if(cmd==='rotate')rotate();if(cmd==='drop')drop()}
document.querySelectorAll('[data-tetris]').forEach(b=>b.addEventListener('click',()=>control(b.dataset.tetris)));
$('tetrisStart').addEventListener('click',start);$('tetrisReset').addEventListener('click',reset);
window.addEventListener('keydown',e=>{if(['ArrowLeft','ArrowRight','ArrowDown','ArrowUp',' '].includes(e.key)&&!e.target.closest('button,select,input')){e.preventDefault();control(({ArrowLeft:'left',ArrowRight:'right',ArrowDown:'down',ArrowUp:'rotate',' ':'drop'})[e.key])}});
document.addEventListener('amg:game-pause',()=>{if(running){paused=true;clearInterval(timer);timer=null}});
document.addEventListener('amg:game-resume',()=>{if(running&&paused){paused=false;startTimer()}});
document.addEventListener('amg:game-difficulty',e=>{difficulty=e.detail?.difficulty||'medium';baseSpeed={easy:800,medium:550,hard:340,challenging:190}[difficulty]||550;if(running&&!paused)startTimer()});
reset();
})();