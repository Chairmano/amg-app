(()=>{
'use strict';
const $=id=>document.getElementById(id);
const W=15,H=15,TOTAL_LEVELS=30,LEVELS_PER_PACK=10;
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
const inside=o=>o.x>=1&&o.x<=W-2&&o.y>=1&&o.y<=H-2;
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
function findWalkPath(start,target,blockedWalls,blockedBoxes){
  const startKey=key(start),targetKey=key(target);
  if(startKey===targetKey)return [];
  if(blockedWalls.has(targetKey)||blockedBoxes.has(targetKey))return null;
  const queue=[start],previous=new Map([[startKey,null]]);
  for(let i=0;i<queue.length;i++){
    const current=queue[i];
    for(const [dx,dy] of directions){
      const next=point(current.x+dx,current.y+dy),nextKey=key(next);
      if(!inside(next)||blockedWalls.has(nextKey)||blockedBoxes.has(nextKey)||previous.has(nextKey))continue;
      previous.set(nextKey,key(current));
      if(nextKey===targetKey){
        const path=[];let at=targetKey;
        while(at!==startKey){
          const [x,y]=at.split(',').map(Number);
          path.unshift(point(x,y));
          at=previous.get(at);
        }
        return path;
      }
      queue.push(next);
    }
  }
  return null;
}
function shuffle(items,rng){
  const out=items.slice();
  for(let i=out.length-1;i>0;i--){
    const j=Math.floor(rng()*(i+1));[out[i],out[j]]=[out[j],out[i]];
  }
  return out;
}
function validateGeneratedSolution(generated,reverseSteps,walls,spawn,goals){
  const testBoxes=generated.boxes.map(box=>point(box.x,box.y));
  let testPlayer=point(generated.player.x,generated.player.y);
  for(let stepIndex=reverseSteps.length-1;stepIndex>=0;stepIndex--){
    const step=reverseSteps[stepIndex];
    if(key(testPlayer)!==key(step.playerPrevious))return false;
    const boxIndex=testBoxes.findIndex(box=>key(box)===key(step.cratePrevious));
    if(boxIndex<0)return false;
    const destination=point(step.cratePrevious.x+step.dx,step.cratePrevious.y+step.dy);
    if(key(destination)!==key(step.boxAt))return false;
    if(walls.has(key(destination)))return false;
    if(testBoxes.some((box,index)=>index!==boxIndex&&key(box)===key(destination)))return false;
    testBoxes[boxIndex]=destination;
    testPlayer=point(step.cratePrevious.x,step.cratePrevious.y);
    const returnPath=step.walkPath.slice(0,-1).reverse().concat([step.playerAtStart]);
    for(const cell of returnPath){
      if(Math.abs(cell.x-testPlayer.x)+Math.abs(cell.y-testPlayer.y)!==1)return false;
      if(walls.has(key(cell))||testBoxes.some(box=>key(box)===key(cell)))return false;
      testPlayer=point(cell.x,cell.y);
    }
    if(key(testPlayer)!==key(step.playerAtStart))return false;
  }
  const goalSet=new Set(goals.map(key));
  return key(testPlayer)===key(spawn)&&testBoxes.every(box=>goalSet.has(key(box)))&&goalSet.size===testBoxes.length;
}
function makeLevel(index){
  const stage=Math.floor(index/10);
  // Crate count rises gradually: level 1 starts at three, level 30 reaches twenty.
  const crateCount=3+Math.round(index*17/(TOTAL_LEVELS-1));
  const goalLocations=[
    point(2,2),point(5,2),point(8,2),point(11,2),
    point(2,4),point(5,4),point(8,4),point(11,4),
    point(2,7),point(5,7),point(8,7),point(11,7),
    point(2,10),point(5,10),point(8,10),point(11,10),
    point(2,12),point(5,12),point(8,12),point(11,12)
  ];
  const goals=goalLocations.slice(0,crateCount).map(g=>point(g.x,g.y));
  const spawnOptions=[point(7,7),point(7,8),point(8,8),point(6,7),point(7,6),point(8,6),point(6,8),point(8,9),point(6,9)];
  const spawn=spawnOptions.find(candidate=>!goals.some(goal=>key(goal)===key(candidate)))||point(6,6);
  const seedBase=0xA6D31+index*7919;
  const targetRounds=5+Math.floor(index/3);
  let accepted=null;
  for(let attempt=0;attempt<24&&!accepted;attempt++){
    const rng=rngFor(seedBase+attempt*104729);
    const walls=new Set();
    const protectedCells=new Set([key(spawn),...goals.map(key)]);
    for(const goal of goals){
      for(const [dx,dy] of directions){
        protectedCells.add(key(point(goal.x+dx,goal.y+dy)));
        protectedCells.add(key(point(goal.x-dx,goal.y-dy)));
      }
    }
    for(const [dx,dy] of directions)protectedCells.add(key(point(spawn.x+dx,spawn.y+dy)));
    const candidates=[];
    for(let y=1;y<=H-2;y++)for(let x=1;x<=W-2;x++){
      const cell=point(x,y);
      if(!protectedCells.has(key(cell)))candidates.push(cell);
    }
    const wallTarget=attempt>=8?0:Math.min(10,1+Math.floor(index/3));
    for(const cell of shuffle(candidates,rng)){
      if(walls.size>=wallTarget)break;
      const cellKey=key(cell);walls.add(cellKey);
      const allGoalsReachable=goals.every(goal=>directions.some(([dx,dy])=>{
        const cratePrevious=point(goal.x-dx,goal.y-dy);
        const playerPrevious=point(goal.x-2*dx,goal.y-2*dy);
        return inside(cratePrevious)&&inside(playerPrevious)&&
          !walls.has(key(cratePrevious))&&!walls.has(key(playerPrevious))&&
          canWalk(spawn,cratePrevious,walls,new Set());
      }));
      if(!allGoalsReachable)walls.delete(cellKey);
    }

    let boxes=goals.map(goal=>point(goal.x,goal.y));
    let player=point(spawn.x,spawn.y);
    const boxMoves=Array(boxes.length).fill(0);
    const reverseSteps=[];
    const goalSet=new Set(goals.map(key));
    function reversePush(boxIndex){
      const box=boxes[boxIndex],occupied=new Set(boxes.map(key));
      for(const [dx,dy] of shuffle(directions,rng)){
        const cratePrevious=point(box.x-dx,box.y-dy);
        const playerPrevious=point(box.x-2*dx,box.y-2*dy);
        const cratePreviousKey=key(cratePrevious),playerPreviousKey=key(playerPrevious);
        if(!inside(cratePrevious)||!inside(playerPrevious))continue;
        if(walls.has(cratePreviousKey)||walls.has(playerPreviousKey))continue;
        if(occupied.has(cratePreviousKey)||occupied.has(playerPreviousKey))continue;
        if(goalSet.has(cratePreviousKey))continue;
        const walkPath=findWalkPath(player,cratePrevious,walls,occupied);
        if(!walkPath)continue;
        reverseSteps.push({
          boxAt:point(box.x,box.y),
          cratePrevious:point(cratePrevious.x,cratePrevious.y),
          playerPrevious:point(playerPrevious.x,playerPrevious.y),
          playerAtStart:point(player.x,player.y),
          walkPath:walkPath.map(cell=>point(cell.x,cell.y)),
          dx,dy
        });
        boxes[boxIndex]=cratePrevious;
        player=playerPrevious;
        boxMoves[boxIndex]++;
        return true;
      }
      return false;
    }
    for(let round=0;round<targetRounds;round++){
      for(let boxIndex=0;boxIndex<boxes.length;boxIndex++){
        for(let tries=0;tries<32;tries++)if(reversePush(boxIndex))break;
      }
    }
    const generated={player,boxes,goals,walls,boxMoves,crateCount};
    const allBoxesMoved=boxMoves.every(count=>count>=2);
    const noBoxesOnGoals=boxes.every(box=>!goalSet.has(key(box)));
    const solvedByReversePath=allBoxesMoved&&noBoxesOnGoals&&
      validateGeneratedSolution(generated,reverseSteps,walls,spawn,goals);
    if(solvedByReversePath){
      accepted={...generated,stage,solutionPushes:reverseSteps.length};
    }
  }
  if(!accepted){
    // Last-resort open-board generation: preserve the crate challenge, never publish a broken board.
    throw new Error('Could not generate a verified solvable Sokoban level '+(index+1));
  }
  return accepted;
}
function load(){
  const data=makeLevel(level);
  player=data.player;boxes=data.boxes;goals=data.goals;walls=data.walls;
  history=[];moves=0;complete=false;paused=false;
  const pack=DIFFICULTIES[Math.floor(level/LEVELS_PER_PACK)]||'ELITE';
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