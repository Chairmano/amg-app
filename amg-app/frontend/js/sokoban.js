(()=>{
'use strict';
const $=id=>document.getElementById(id);
const W=9,H=9,TOTAL_LEVELS=30,LEVELS_PER_PACK=10;
const DIFFICULTIES=['easy','medium','hard'];
const difficultyStart={easy:0,medium:10,hard:20,challenging:20};
const directions=[[0,-1],[0,1],[-1,0],[1,0]];
const directionNames={ArrowUp:'up',ArrowDown:'down',ArrowLeft:'left',ArrowRight:'right'};
const goalLayouts=[
  [{x:2,y:2},{x:6,y:2},{x:2,y:6},{x:6,y:6},{x:4,y:3}],
  [{x:2,y:3},{x:6,y:3},{x:2,y:5},{x:6,y:5},{x:4,y:2}],
  [{x:3,y:2},{x:5,y:2},{x:3,y:6},{x:5,y:6},{x:4,y:5}],
  [{x:2,y:4},{x:6,y:4},{x:3,y:2},{x:5,y:6},{x:4,y:3}],
  [{x:2,y:2},{x:6,y:6},{x:2,y:6},{x:6,y:2},{x:4,y:5}],
  [{x:3,y:3},{x:5,y:3},{x:3,y:5},{x:5,y:5},{x:4,y:2}],
  [{x:2,y:3},{x:6,y:3},{x:3,y:6},{x:5,y:6},{x:4,y:4}],
  [{x:2,y:2},{x:6,y:2},{x:4,y:6},{x:2,y:5},{x:6,y:5}],
  [{x:2,y:4},{x:6,y:4},{x:3,y:2},{x:5,y:2},{x:4,y:6}],
  [{x:2,y:3},{x:6,y:3},{x:2,y:6},{x:6,y:6},{x:4,y:2}]
];
let level=0,player={x:4,y:4},boxes=[],goals=[],walls=new Set(),moves=0,history=[],complete=false,paused=false;
const point=(x,y)=>({x,y}),key=o=>o.x+','+o.y;
const inside=o=>o.x>=1&&o.x<=7&&o.y>=1&&o.y<=7;
const rngFor=seed=>{
  let value=seed>>>0;
  return ()=>((value=(Math.imul(value,1664525)+1013904223)>>>0)/4294967296);
};
function canWalk(start,target,blockedWalls,blockedBoxes){
  const targetKey=key(target),queue=[start],seen=new Set([key(start)]);
  if(blockedWalls.has(targetKey)||blockedBoxes.has(targetKey))return false;
  for(let i=0;i<queue.length;i++){
    const current=queue[i];
    if(key(current)===targetKey)return true;
    for(const [dx,dy] of directions){
      const next=point(current.x+dx,current.y+dy),nextKey=key(next);
      if(!inside(next)||blockedWalls.has(nextKey)||blockedBoxes.has(nextKey)||seen.has(nextKey))continue;
      seen.add(nextKey);queue.push(next);
    }
  }
  return false;
}
function shuffle(items,rng){
  const out=items.slice();
  for(let i=out.length-1;i>0;i--){
    const j=Math.floor(rng()*(i+1));[out[i],out[j]]=[out[j],out[i]];
  }
  return out;
}
function makeLevel(index){
  const pack=Math.floor(index/LEVELS_PER_PACK);
  const variant=index%goalLayouts.length;
  const crateCount=3+pack;
  const goals=goalLayouts[variant].slice(0,crateCount).map(g=>point(g.x,g.y));
  const rng=rngFor(0xA6D31+index*7919);
  const spawnOptions=[point(4,4),point(4,5),point(5,4),point(3,4),point(4,3),point(3,3),point(5,5)];
  const spawn=spawnOptions.find(s=>!goals.some(g=>key(g)===key(s)))||point(4,4);
  const protectedCells=new Set([key(spawn),...goals.map(key)]);
  for(const target of goals){
    for(const [dx,dy] of directions)protectedCells.add(key(point(target.x+dx,target.y+dy)));
  }
  for(const [dx,dy] of directions)protectedCells.add(key(point(spawn.x+dx,spawn.y+dy)));
  const candidates=[];
  for(let y=1;y<=7;y++)for(let x=1;x<=7;x++){
    const cell=point(x,y);
    if(!protectedCells.has(key(cell)))candidates.push(cell);
  }
  const walls=new Set();
  const canApproachGoals=blockedWalls=>goals.every(goal=>{
    return directions.some(([dx,dy])=>{
      const stand=point(goal.x+dx,goal.y+dy),destination=point(goal.x-dx,goal.y-dy);
      return inside(stand)&&inside(destination)&&!blockedWalls.has(key(destination))&&canWalk(spawn,stand,blockedWalls,new Set());
    });
  });
  const wallTarget=Math.min(8,Math.floor((index%10)/2)+pack);
  for(const cell of shuffle(candidates,rng)){
    if(walls.size>=wallTarget)break;
    const cellKey=key(cell);walls.add(cellKey);
    if(!canApproachGoals(walls))walls.delete(cellKey);
  }
  function scramble(activeWalls){
    let nextBoxes=goals.map(g=>point(g.x,g.y));
    let nextPlayer=point(spawn.x,spawn.y);
    const boxMoves=Array(nextBoxes.length).fill(0);
    const goalSet=new Set(goals.map(key));
    const targetMoves=5+pack*2+Math.floor((index%10)/3);
    function reversePush(boxIndex){
      const box=nextBoxes[boxIndex],occupied=new Set(nextBoxes.map(key));
      for(const [dx,dy] of shuffle(directions,rng)){
        // Reverse a forward push: player reaches the crate's current cell,
        // crate steps back, and player steps behind its previous position.
        const cratePrevious=point(box.x-dx,box.y-dy);
        const playerPrevious=point(box.x-2*dx,box.y-2*dy);
        const cratePreviousKey=key(cratePrevious),playerPreviousKey=key(playerPrevious);
        if(!inside(cratePrevious)||!inside(playerPrevious))continue;
        if(activeWalls.has(cratePreviousKey)||activeWalls.has(playerPreviousKey))continue;
        if(occupied.has(cratePreviousKey)||occupied.has(playerPreviousKey))continue;
        if(goalSet.has(cratePreviousKey))continue;
        if(!canWalk(nextPlayer,cratePrevious,activeWalls,occupied))continue;
        nextBoxes[boxIndex]=cratePrevious;
        nextPlayer=playerPrevious;
        boxMoves[boxIndex]++;
        return true;
      }
      return false;
    }
    for(let round=0;round<targetMoves;round++){
      for(let boxIndex=0;boxIndex<nextBoxes.length;boxIndex++){
        for(let attempt=0;attempt<24;attempt++)if(reversePush(boxIndex))break;
      }
    }
    return {boxes:nextBoxes,player:nextPlayer,boxMoves};
  }
  let generated=scramble(walls);
  if(generated.boxMoves.some(count=>count<2)){
    walls.clear();
    generated=scramble(walls);
  }
  return {player:generated.player,boxes:generated.boxes,goals,walls,boxMoves:generated.boxMoves,crateCount};
}
function load(){
  const data=makeLevel(level);
  player=data.player;boxes=data.boxes;goals=data.goals;walls=data.walls;
  history=[];moves=0;complete=false;paused=false;
  const pack=DIFFICULTIES[Math.floor(level/LEVELS_PER_PACK)];
  $('sokoMoves').textContent='0';
  $('sokoLevel').textContent=pack.toUpperCase()+' · LEVEL '+(level+1)+' / '+TOTAL_LEVELS+' · '+data.crateCount+' CRATES';
  $('sokoNext').disabled=true;
  $('sokoMessage').textContent='Push every wooden crate onto a blue target. You can push, but never pull. Use Undo to rethink a move.';
  render();
}
function playerSprite(){
  return '<svg viewBox="0 0 40 40" aria-hidden="true"><path d="M7 17c0-9 5-14 13-14s13 5 13 14H7Z" fill="#236b35" stroke="#103d25" stroke-width="2"/><path d="M9 15c2-6 6-9 11-9s9 3 11 9H9Z" fill="#51a844"/><path d="M10 17h20v10c0 7-5 11-10 11S10 34 10 27V17Z" fill="#d8a36a" stroke="#70472d" stroke-width="1.5"/><path d="M15 24h2m7 0h2" stroke="#1e281e" stroke-width="2" stroke-linecap="round"/><path d="M16 31q4 3 8 0" fill="none" stroke="#7b3c2b" stroke-width="1.8" stroke-linecap="round"/><path d="M5 17h30" stroke="#183e25" stroke-width="3" stroke-linecap="round"/></svg>';
}
function render(){
  const board=$('sokoBoard');board.innerHTML='';
  board.style.gridTemplateColumns='repeat('+W+',minmax(0,1fr))';
  board.style.gridTemplateRows='repeat('+H+',minmax(0,1fr))';
  const boxSet=new Set(boxes.map(key)),goalSet=new Set(goals.map(key)),playerKey=key(player);
  for(let y=0;y<H;y++)for(let x=0;x<W;x++){
    const cell=point(x,y),cellKey=key(cell),tile=document.createElement('div');
    tile.className='soko-tile';
    if(x===0||x===W-1||y===0||y===H-1)tile.classList.add('forest');
    else if(walls.has(cellKey))tile.classList.add('wall');
    else if(boxSet.has(cellKey)){
      tile.classList.add(goalSet.has(cellKey)?'complete':'box');
      tile.setAttribute('aria-label',goalSet.has(cellKey)?'Crate on target':'Wooden crate');
    }else if(cellKey===playerKey){
      tile.classList.add('player');tile.innerHTML=playerSprite();
    }else if(goalSet.has(cellKey)){
      tile.classList.add('goal');tile.setAttribute('aria-label','Blue target');
    }else tile.classList.add('floor');
    board.appendChild(tile);
  }
}
function save(){
  history.push({player:point(player.x,player.y),boxes:boxes.map(b=>point(b.x,b.y)),moves});
  if(history.length>500)history.shift();
}
function move(name){
  if(complete||paused)return;
  const directionsByName={up:[0,-1],down:[0,1],left:[-1,0],right:[1,0]};
  const vector=directionsByName[name];
  if(!vector)return;
  const [dx,dy]=vector,next=point(player.x+dx,player.y+dy),nextKey=key(next);
  if(!inside(next)||walls.has(nextKey))return;
  const boxIndex=boxes.findIndex(box=>key(box)===nextKey);
  if(boxIndex>=0){
    const destination=point(next.x+dx,next.y+dy),destinationKey=key(destination);
    if(!inside(destination)||walls.has(destinationKey)||boxes.some((box,i)=>i!==boxIndex&&key(box)===destinationKey))return;
    save();boxes=boxes.map((box,i)=>i===boxIndex?destination:box);
  }else save();
  player=next;moves++;
  $('sokoMoves').textContent=String(moves);render();
  if(window.AMGGameSounds)window.AMGGameSounds.move();
  if(boxes.every(box=>goals.some(goal=>key(goal)===key(box)))){
    complete=true;$('sokoNext').disabled=false;
    $('sokoMessage').textContent='Level cleared! Every crate is on a blue target. Continue to the next level.';
    if(window.AMGGameSounds)window.AMGGameSounds.win();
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
  else{$('sokoMessage').textContent='You cleared all 30 Sokoban levels. Outstanding work!';$('sokoNext').disabled=true}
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
  const direction=directionNames[event.key];
  if(direction&&!event.target.closest('input,textarea,select')){event.preventDefault();move(direction)}
});
document.addEventListener('amg:game-pause',()=>{paused=true});
document.addEventListener('amg:game-resume',()=>{paused=false});
document.addEventListener('amg:game-difficulty',event=>{
  const selected=event.detail?.difficulty;
  if(Object.prototype.hasOwnProperty.call(difficultyStart,selected)){level=difficultyStart[selected];load()}
});
load();
})();