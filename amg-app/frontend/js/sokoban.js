(()=>{
'use strict';
const $=id=>document.getElementById(id),W=18,H=11;
const config={
 easy:{xs:[4,13],walls:[2,3,14,15],start:9},
 medium:{xs:[3,8,14],walls:[2,6,12,15],start:9},
 hard:{xs:[2,6,11,15],walls:[4,8,9,13],start:8},
 challenging:{xs:[2,5,8,12,15],walls:[3,7,10,13],start:9}
};
const variants=[{boxY:7,goalY:2,shift:0,wallY:4},{boxY:6,goalY:3,shift:1,wallY:5},{boxY:7,goalY:1,shift:-1,wallY:4},{boxY:6,goalY:2,shift:0,wallY:6}];
let difficulty='easy',level=0,player={x:9,y:9},boxes=[],goals=[],walls=new Set(),moves=0,history=[],complete=false,paused=false;
const dirs={up:[0,-1],down:[0,1],left:[-1,0],right:[1,0]},p=(x,y)=>({x,y}),key=o=>o.x+','+o.y;
function load(){
 const d=config[difficulty],v=variants[level];walls=new Set();boxes=[];goals=[];history=[];moves=0;complete=false;paused=false;
 for(let x=0;x<W;x++){walls.add(key(p(x,0)));walls.add(key(p(x,H-1)))}
 for(let y=0;y<H;y++){walls.add(key(p(0,y)));walls.add(key(p(W-1,y)))}
 const xs=d.xs.map(x=>x+v.shift).filter(x=>x>1&&x<W-2);
 xs.forEach(x=>{boxes.push(p(x,v.boxY));goals.push(p(x,v.goalY))});
 d.walls.forEach(x=>{if(!xs.includes(x))walls.add(key(p(x,v.wallY)))});
 player=p(d.start,9);for(let x=1;x<W-1;x++)walls.delete(key(p(x,8)));
 $('sokoMoves').textContent='0';$('sokoLevel').textContent=difficulty.toUpperCase()+' · LEVEL '+(level+1)+' / 4';$('sokoNext').disabled=true;
 $('sokoMessage').textContent='Push every wooden crate onto a pink target. You can push but never pull a crate. Use Undo to recover.';render();
}
function render(){
 const board=$('sokoBoard');board.innerHTML='';board.style.gridTemplateColumns='repeat('+W+',minmax(0,1fr))';
 const bs=new Set(boxes.map(key)),gs=new Set(goals.map(key)),pk=key(player);
 for(let y=0;y<H;y++)for(let x=0;x<W;x++){
  const k=x+','+y,el=document.createElement('div');el.className='soko-tile';
  if(walls.has(k))el.classList.add('wall');
  else if(bs.has(k)){el.classList.add(gs.has(k)?'complete':'box');el.textContent='▧'}
  else if(k===pk){el.classList.add('player');el.innerHTML='<svg viewBox="0 0 40 40" aria-hidden="true"><circle cx="20" cy="7.5" r="5" fill="#fff0c8"/><path d="M12 18c0-3 3-5 8-5s8 2 8 5v8H12z" fill="#174b68"/><path d="M13 21 7 28m20-7 6 7M16 26l-2 10m10-10 2 10" stroke="#fff0c8" stroke-width="3.3" stroke-linecap="round"/><path d="M15 18h10" stroke="#f3c451" stroke-width="2.4" stroke-linecap="round"/></svg>'}
  else if(gs.has(k)){el.classList.add('goal');el.textContent='●'}else el.classList.add('floor');
  board.appendChild(el);
 }
}
function save(){history.push({player:p(player.x,player.y),boxes:boxes.map(b=>p(b.x,b.y)),moves});if(history.length>300)history.shift()}
function move(name){
 if(complete||paused)return;const [dx,dy]=dirs[name]||[];if(dx===undefined)return;
 const n=p(player.x+dx,player.y+dy),nk=key(n);if(walls.has(nk))return;
 const i=boxes.findIndex(b=>key(b)===nk);let pushed=false;
 if(i>=0){const to=p(n.x+dx,n.y+dy),tk=key(to);if(walls.has(tk)||boxes.some((b,j)=>j!==i&&key(b)===tk))return;save();boxes=boxes.map((b,j)=>j===i?to:b);pushed=true}else save();
 player=n;moves++;$('sokoMoves').textContent=String(moves);render();
 if(window.AMGGameSounds){if(pushed)AMGGameSounds.push();else AMGGameSounds.move()}
 if(boxes.every(b=>goals.some(g=>key(g)===key(b)))){complete=true;$('sokoNext').disabled=false;$('sokoMessage').textContent='Level cleared! All crates are on their pink targets.';if(window.AMGGameSounds)AMGGameSounds.win()}
}
function undo(){if(paused||!history.length)return;const h=history.pop();player=h.player;boxes=h.boxes;moves=h.moves;complete=false;$('sokoMoves').textContent=moves;$('sokoNext').disabled=true;$('sokoMessage').textContent='Move undone.';render()}
$('sokoUndo').addEventListener('click',undo);$('sokoReset').addEventListener('click',load);
if(window.AMGGameSounds)$('sokoSoundToggle').textContent=AMGGameSounds.isEnabled()?'Sound: On':'Sound: Off';
$('sokoSoundToggle').addEventListener('click',()=>{$('sokoSoundToggle').textContent=window.AMGGameSounds&&AMGGameSounds.toggle()?'Sound: On':'Sound: Off'});
$('sokoNext').addEventListener('click',()=>{if(!complete)return;if(level<3){level++;load()}else{$('sokoMessage').textContent='You cleared all four '+difficulty+' levels. Choose a higher difficulty to continue.';$('sokoNext').disabled=true}});
document.querySelectorAll('[data-move]').forEach(b=>b.addEventListener('click',()=>move(b.dataset.move)));
const board=$('sokoBoard');let swipeStart=null;
board.addEventListener('pointerdown',e=>{swipeStart={x:e.clientX,y:e.clientY}});
board.addEventListener('pointerup',e=>{if(!swipeStart)return;const dx=e.clientX-swipeStart.x,dy=e.clientY-swipeStart.y;swipeStart=null;if(Math.max(Math.abs(dx),Math.abs(dy))<18)return;move(Math.abs(dx)>Math.abs(dy)?(dx>0?'right':'left'):(dy>0?'down':'up'))});
board.addEventListener('pointercancel',()=>{swipeStart=null});
window.addEventListener('keydown',e=>{const d={ArrowUp:'up',ArrowDown:'down',ArrowLeft:'left',ArrowRight:'right'}[e.key];if(d&&!e.target.closest('input,textarea,select')){e.preventDefault();move(d)}});
document.addEventListener('amg:game-pause',()=>{paused=true});document.addEventListener('amg:game-resume',()=>{paused=false});
document.addEventListener('amg:game-difficulty',e=>{const d=e.detail?.difficulty;if(config[d]){difficulty=d;level=0;load()}});
load();
})();