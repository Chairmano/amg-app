(()=>{
'use strict';
const $=id=>document.getElementById(id);
const W=18,H=11,TOTAL_LEVELS=20,LEVELS_PER_PACK=5;
const DIFFICULTIES=['easy','medium','hard','challenging'];
const difficultyStart={easy:0,medium:5,hard:10,challenging:15};
const dirs={up:[0,-1],down:[0,1],left:[-1,0],right:[1,0]};
const directions=Object.values(dirs);
const goalLayouts=[
 [{x:4,y:3},{x:13,y:3},{x:4,y:7},{x:13,y:7}],
 [{x:3,y:2},{x:14,y:2},{x:3,y:8},{x:14,y:8}],
 [{x:5,y:2},{x:12,y:3},{x:4,y:7},{x:13,y:8}],
 [{x:3,y:4},{x:14,y:4},{x:5,y:7},{x:12,y:7}],
 [{x:4,y:2},{x:13,y:2},{x:4,y:8},{x:13,y:8}]
];
let difficulty='easy',level=0,player={x:9,y:8},boxes=[],goals=[],walls=new Set(),moves=0,history=[],complete=false,paused=false;
const p=(x,y)=>({x,y}),key=o=>o.x+','+o.y;
const inside=(o)=>o.x>0&&o.x<W-1&&o.y>0&&o.y<H-1;
const safeCell=(o)=>o.x>=2&&o.x<=W-3&&o.y>=2&&o.y<=H-3;
function randomFor(seed){
 let state=(seed>>>0)||1;
 return ()=>((state=(Math.imul(state,1664525)+1013904223)>>>0)/4294967296);
}
function canWalk(start,target,blockedWalls,blockedBoxes){
 const targetKey=key(target),queue=[start],seen=new Set([key(start)]);
 for(let i=0;i<queue.length;i++){
  const current=queue[i],currentKey=key(current);
  if(currentKey===targetKey)return true;
  for(const [dx,dy] of directions){
   const next=p(current.x+dx,current.y+dy),nextKey=key(next);
   if(!inside(next)||blockedWalls.has(nextKey)||blockedBoxes.has(nextKey)||seen.has(nextKey))continue;
   seen.add(nextKey);queue.push(next);
  }
 }
 return false;
}
function makeLevel(index){
 const pack=Math.floor(index/LEVELS_PER_PACK);
 const variant=index%LEVELS_PER_PACK;
 const rng=randomFor(0xA6D31+index*7919);
 const goals=goalLayouts[variant].slice(0,pack+1).map(g=>p(g.x,g.y));
 const walls=new Set();
 for(let x=0;x<W;x++){walls.add(key(p(x,0)));walls.add(key(p(x,H-1)))}
 for(let y=0;y<H;y++){walls.add(key(p(0,y)));walls.add(key(p(W-1,y)))}
 const spawn=p(9,8),protectedCells=new Set([...goals.map(key),key(spawn)]);
 const candidates=[];
 for(let y=2;y<=H-3;y++)for(let x=2;x<=W-3;x++){
  const cell=p(x,y),k=key(cell);
  if(!protectedCells.has(k))candidates.push(cell);
 }
 for(let i=candidates.length-1;i>0;i--){
  const j=Math.floor(rng()*(i+1));[candidates[i],candidates[j]]=[candidates[j],candidates[i]];
 }
 const wallTarget=2+pack*3+variant*2;
 let wallCount=0;
 for(const cell of candidates){
  if(wallCount>=wallTarget)break;
  const k=key(cell);walls.add(k);
  if(goals.every(goal=>canWalk(spawn,goal,walls,new Set())))wallCount++;
  else walls.delete(k);
 }
 let boxes=goals.map(g=>p(g.x,g.y));
 let player=p(spawn.x,spawn.y);
 const scrambleTarget=5+pack*4+variant*2;
 let scrambled=0,lastPull=null;
 for(let attempt=0;attempt<scrambleTarget*100&&scrambled<scrambleTarget;attempt++){
  const boxIndex=Math.floor(rng()*boxes.length);
  const order=directions.slice();
  for(let i=order.length-1;i>0;i--){
   const j=Math.floor(rng()*(i+1));[order[i],order[j]]=[order[j],order[i]];
  }
  let moved=false;
  for(const [dx,dy] of order){
   const box=boxes[boxIndex];
   const destination=p(box.x-dx,box.y-dy);
   const behind=p(box.x-2*dx,box.y-2*dy);
   if(!safeCell(destination)||!safeCell(behind))continue;
   const destinationKey=key(destination),behindKey=key(behind);
   if(walls.has(destinationKey)||walls.has(behindKey))continue;
   if(boxes.some((other,i)=>i!==boxIndex&&(key(other)===destinationKey||key(other)===behindKey)))continue;
   if(lastPull&&lastPull.box===boxIndex&&lastPull.dx===-dx&&lastPull.dy===-dy)continue;
   if(!canWalk(player,destination,walls,new Set(boxes.map(key))))continue;
   boxes[boxIndex]=destination;
   player=behind;
   lastPull={box:boxIndex,dx,dy};
   scrambled++;moved=true;break;
  }
  if(!moved&&attempt>scrambleTarget*30)break;
 }
 return {player,boxes,goals,walls,scrambled};
}
function load(){
 const data=makeLevel(level);
 player=data.player;boxes=data.boxes;goals=data.goals;walls=data.walls;
 history=[];moves=0;complete=false;paused=false;
 const pack=DIFFICULTIES[Math.floor(level/LEVELS_PER_PACK)];
 $('sokoMoves').textContent='0';
 $('sokoLevel').textContent=pack.toUpperCase()+' · LEVEL '+(level+1)+' / '+TOTAL_LEVELS;
 $('sokoNext').disabled=true;
 $('sokoMessage').textContent='Push every crate onto a target. Crates can be pushed but never pulled. Each cleared puzzle unlocks the next challenge.';
 render();
}
function render(){
 const board=$('sokoBoard');board.innerHTML='';
 board.style.gridTemplateColumns='repeat('+W+',minmax(0,1fr))';
 const boxSet=new Set(boxes.map(key)),goalSet=new Set(goals.map(key)),playerKey=key(player);
 for(let y=0;y<H;y++)for(let x=0;x<W;x++){
  const cellKey=x+','+y,el=document.createElement('div');el.className='soko-tile';
  if(walls.has(cellKey))el.classList.add('wall');
  else if(boxSet.has(cellKey)){el.classList.add(goalSet.has(cellKey)?'complete':'box');el.textContent='▧'}
  else if(cellKey===playerKey){
   el.classList.add('player');
   el.innerHTML='<svg viewBox="0 0 40 40" aria-hidden="true"><circle cx="20" cy="7.5" r="5" fill="#fff0c8"/><path d="M12 18c0-3 3-5 8-5s8 2 8 5v8H12z" fill="#174b68"/><path d="M13 21 7 28m20-7 6 7M16 26l-2 10m10-10 2 10" stroke="#fff0c8" stroke-width="3.3" stroke-linecap="round"/><path d="M15 18h10" stroke="#f3c451" stroke-width="2.4" stroke-linecap="round"/></svg>';
  }else if(goalSet.has(cellKey)){el.classList.add('goal');el.textContent='●'}
  else el.classList.add('floor');
  board.appendChild(el);
 }
}
function save(){
 history.push({player:p(player.x,player.y),boxes:boxes.map(b=>p(b.x,b.y)),moves});
 if(history.length>500)history.shift();
}
function move(name){
 if(complete||paused)return;
 const [dx,dy]=dirs[name]||[];
 if(dx===undefined)return;
 const next=p(player.x+dx,player.y+dy),nextKey=key(next);
 if(walls.has(nextKey))return;
 const boxIndex=boxes.findIndex(box=>key(box)===nextKey);
 let pushed=false;
 if(boxIndex>=0){
  const destination=p(next.x+dx,next.y+dy),destinationKey=key(destination);
  if(walls.has(destinationKey)||boxes.some((box,i)=>i!==boxIndex&&key(box)===destinationKey))return;
  save();boxes=boxes.map((box,i)=>i===boxIndex?destination:box);pushed=true;
 }else save();
 player=next;moves++;
 $('sokoMoves').textContent=String(moves);render();
 if(window.AMGGameSounds){if(pushed)AMGGameSounds.push();else AMGGameSounds.move()}
 if(boxes.every(box=>goals.some(goal=>key(goal)===key(box)))){
  complete=true;$('sokoNext').disabled=false;
  $('sokoMessage').textContent='Puzzle cleared! All crates are on their targets. Continue to the next challenge.';
  if(window.AMGGameSounds)AMGGameSounds.win();
 }
}
function undo(){
 if(paused||!history.length)return;
 const state=history.pop();player=state.player;boxes=state.boxes;moves=state.moves;complete=false;
 $('sokoMoves').textContent=String(moves);$('sokoNext').disabled=true;
 $('sokoMessage').textContent='Move undone. Plan your next push carefully.';render();
}
$('sokoUndo').addEventListener('click',undo);
$('sokoReset').addEventListener('click',load);
if(window.AMGGameSounds)$('sokoSoundToggle').textContent=AMGGameSounds.isEnabled()?'Sound: On':'Sound: Off';
$('sokoSoundToggle').addEventListener('click',()=>{
 $('sokoSoundToggle').textContent=window.AMGGameSounds&&AMGGameSounds.toggle()?'Sound: On':'Sound: Off';
});
$('sokoNext').addEventListener('click',()=>{
 if(!complete)return;
 if(level<TOTAL_LEVELS-1){level++;load()}
 else{$('sokoMessage').textContent='You cleared all 20 Sokoban challenge levels. Outstanding work!';$('sokoNext').disabled=true}
});
document.querySelectorAll('[data-move]').forEach(button=>button.addEventListener('click',()=>move(button.dataset.move)));
const board=$('sokoBoard');let swipeStart=null;
board.addEventListener('pointerdown',event=>{swipeStart={x:event.clientX,y:event.clientY}});
board.addEventListener('pointerup',event=>{
 if(!swipeStart)return;
 const dx=event.clientX-swipeStart.x,dy=event.clientY-swipeStart.y;swipeStart=null;
 if(Math.max(Math.abs(dx),Math.abs(dy))<18)return;
 move(Math.abs(dx)>Math.abs(dy)?(dx>0?'right':'left'):(dy>0?'down':'up'));
});
board.addEventListener('pointercancel',()=>{swipeStart=null});
window.addEventListener('keydown',event=>{
 const direction={ArrowUp:'up',ArrowDown:'down',ArrowLeft:'left',ArrowRight:'right'}[event.key];
 if(direction&&!event.target.closest('input,textarea,select')){event.preventDefault();move(direction)}
});
document.addEventListener('amg:game-pause',()=>{paused=true});
document.addEventListener('amg:game-resume',()=>{paused=false});
document.addEventListener('amg:game-difficulty',event=>{
 const selected=event.detail?.difficulty;
 if(Object.prototype.hasOwnProperty.call(difficultyStart,selected)){
  difficulty=selected;level=difficultyStart[selected];load();
 }
});
load();
})();