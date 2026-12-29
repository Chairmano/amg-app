(()=>{'use strict';
const $=id=>document.getElementById(id),N=4,BEST='amg_2048_best';
let board,score=0,best=Number(localStorage.getItem(BEST)||0),undoState=null,won=false,over=false;
$('best').textContent=best;
const clone=b=>b.map(row=>row.slice());
function emptyCells(){const a=[];for(let r=0;r<N;r++)for(let c=0;c<N;c++)if(!board[r][c])a.push([r,c]);return a}
function spawn(){const cells=emptyCells();if(!cells.length)return;const [r,c]=cells[Math.floor(Math.random()*cells.length)];board[r][c]=Math.random()<.9?2:4}
function render(){const el=$('board');el.innerHTML='';for(let r=0;r<N;r++)for(let c=0;c<N;c++){const tile=document.createElement('div'),v=board[r][c];tile.className='tile-2048';tile.dataset.value=v||0;tile.textContent=v||'';tile.setAttribute('role','gridcell');tile.setAttribute('aria-label',v?String(v):'empty');el.appendChild(tile)}$('score').textContent=score;$('best').textContent=best;$('undo').disabled=!undoState}
function reset(){board=Array.from({length:N},()=>Array(N).fill(0));score=0;undoState=null;won=false;over=false;spawn();spawn();$('message').textContent='Use the arrows or swipe to move all tiles.';render()}
function lineCoords(dir,index){const a=[];for(let i=0;i<N;i++){if(dir==='left')a.push([index,i]);if(dir==='right')a.push([index,N-1-i]);if(dir==='up')a.push([i,index]);if(dir==='down')a.push([N-1-i,index])}return a}
function move(dir){if(over)return;const before=clone(board),oldScore=score;let changed=false;
 for(let i=0;i<N;i++){const coords=lineCoords(dir,i),values=coords.map(([r,c])=>board[r][c]).filter(Boolean),merged=[];
  for(let j=0;j<values.length;j++){if(values[j]===values[j+1]){const v=values[j]*2;merged.push(v);score+=v;j++}else merged.push(values[j])}
  while(merged.length<N)merged.push(0);
  coords.forEach(([r,c],j)=>{if(board[r][c]!==merged[j])changed=true;board[r][c]=merged[j]});
 }
 if(!changed){score=oldScore;return}
 undoState={board:before,score:oldScore};spawn();
 if(score>best){best=score;try{localStorage.setItem(BEST,String(best))}catch{}}
 if(!won&&board.some(row=>row.includes(2048))){won=true;$('message').textContent='🎉 2048 reached! Keep playing for a higher score.'}else $('message').textContent='Nice move — keep combining tiles.';
 over=emptyCells().length===0&&!canMove();
 if(over)$('message').textContent='No moves left. Start a new game to play again.';
 render()
}
function canMove(){for(let r=0;r<N;r++)for(let c=0;c<N;c++){if(!board[r][c])return true;if(c<N-1&&board[r][c]===board[r][c+1])return true;if(r<N-1&&board[r][c]===board[r+1][c])return true}return false}
function undo(){if(!undoState)return;board=undoState.board;score=undoState.score;undoState=null;over=false;$('message').textContent='Last move undone.';render()}
$('newGame').addEventListener('click',reset);$('undo').addEventListener('click',undo);document.querySelectorAll('[data-dir]').forEach(b=>b.addEventListener('click',()=>move(b.dataset.dir)));
const keymap={ArrowUp:'up',ArrowDown:'down',ArrowLeft:'left',ArrowRight:'right'};window.addEventListener('keydown',e=>{if(keymap[e.key]&&!e.target.closest('input,textarea,select')){e.preventDefault();move(keymap[e.key])}});
let touch=null;const el=$('board');el.addEventListener('touchstart',e=>{const t=e.touches[0];touch=[t.clientX,t.clientY]},{passive:true});el.addEventListener('touchend',e=>{if(!touch)return;const t=e.changedTouches[0],dx=t.clientX-touch[0],dy=t.clientY-touch[1];if(Math.max(Math.abs(dx),Math.abs(dy))>24)move(Math.abs(dx)>Math.abs(dy)?(dx>0?'right':'left'):(dy>0?'down':'up'));touch=null},{passive:true});
reset()
})();