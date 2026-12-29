(()=>{
'use strict';
const $=id=>document.getElementById(id);
const levels=[
  ['########','#......#','#G.....#','#......#','#...$..#','#..@...#','##..#..#','########'],
  ['########','#G....##','#...$..#','##.....#','#...#..#','#......#','#.#@...#','########'],
  ['########','#......#','##.#...#','##G....#','#.#.#$.#','#......#','#@.....#','########'],
  ['########','#......#','#.....##','##...G@#','#.$....#','#......#','#......#','########'],
  ['########','#.$.G#.#','#....@.#','#......#','#..$G..#','#......#','#......#','########'],
  ['########','#......#','#G.G...#','#......#','#..$$..#','#...@..#','#...#..#','########'],
  ['########','#@.....#','#...G..#','#......#','#..$$..#','#...G..#','#.....##','########'],
  ['########','#@.....#','#..G...#','#...$..#','#.$....#','#G#....#','#......#','########'],
  ['########','#.#.G..#','#..$...#','#..$.@.#','#......#','#.G....#','#......#','########'],
  ['########','#.#....#','#...$#.#','#..#...#','#....$.#','#...G.@#','#G.....#','########'],
  ['########','#.G...G#','#......#','#......#','#......#','#..$#$.#','##@....#','########'],
  ['########','#...#..#','#.@....#','#.#....#','#....#G#','#..G$$.#','#......#','########']
];
let levelIndex=0,player={x:0,y:0},boxes=[],goals=[],walls=new Set(),moves=0,history=[],complete=false;
const dirs={up:[0,-1],down:[0,1],left:[-1,0],right:[1,0]};
function point(x,y){return {x,y}}
function positionKey(p){return p.x+','+p.y}
function loadLevel(){
  const map=levels[levelIndex];player=point(0,0);boxes=[];goals=[];walls=new Set();moves=0;history=[];complete=false;
  map.forEach((row,y)=>[...row].forEach((cell,x)=>{
    if(cell==='#')walls.add(positionKey(point(x,y)));
    if(cell==='$')boxes.push(point(x,y));
    if(cell==='@')player=point(x,y);
    if(cell==='G')goals.push(point(x,y));
  }));
  $('sokoMoves').textContent='0';$('sokoLevel').textContent='LEVEL '+(levelIndex+1)+' / '+levels.length;
  $('sokoNext').disabled=true;$('sokoMessage').textContent='Move to the crate and push it onto the glowing target.';
  render();
}
function render(){
  const board=$('sokoBoard');board.innerHTML='';
  const boxSet=new Set(boxes.map(positionKey)),goalSet=new Set(goals.map(positionKey)),playerKey=positionKey(player);
  for(let y=0;y<8;y++)for(let x=0;x<8;x++){
    const p=point(x,y),key=positionKey(p),tile=document.createElement('div');
    tile.className='soko-tile';
    if(walls.has(key)){tile.classList.add('wall');tile.textContent='';}
    else if(boxSet.has(key)){tile.classList.add(goalSet.has(key)?'complete':'box');tile.textContent=goalSet.has(key)?'✓':'◆';}
    else if(key===playerKey){
      tile.classList.add('player');
      tile.innerHTML='<svg viewBox="0 0 40 40" aria-hidden="true" focusable="false"><circle cx="20" cy="7.5" r="5" fill="#fff0c8"/><path d="M12 18c0-3 3-5 8-5s8 2 8 5v8H12z" fill="#174b68"/><path d="M13 21 7 28m20-7 6 7M16 26l-2 10m10-10 2 10" stroke="#fff0c8" stroke-width="3.3" stroke-linecap="round"/><path d="M15 18h10" stroke="#f3c451" stroke-width="2.4" stroke-linecap="round"/></svg>';
    }
    else if(goalSet.has(key)){tile.classList.add('goal');tile.textContent='◎';}
    else tile.textContent='';
    board.appendChild(tile);
  }
}
function saveHistory(){history.push({player:point(player.x,player.y),boxes:boxes.map(b=>point(b.x,b.y)),moves});if(history.length>120)history.shift()}
function move(name){
  if(complete)return;
  const [dx,dy]=dirs[name]||[];if(dx===undefined)return;
  const next=point(player.x+dx,player.y+dy),key=positionKey(next);
  if(walls.has(key))return;
  const boxIndex=boxes.findIndex(b=>positionKey(b)===key);
  let nextBoxes=boxes,pushed=false;
  if(boxIndex>=0){
    const beyond=point(next.x+dx,next.y+dy),beyondKey=positionKey(beyond);
    if(walls.has(beyondKey)||boxes.some((box,i)=>i!==boxIndex&&positionKey(box)===beyondKey))return;
    saveHistory();nextBoxes=boxes.map((box,i)=>i===boxIndex?beyond:box);pushed=true;
  }else saveHistory();
  player=next;boxes=nextBoxes;moves++;$('sokoMoves').textContent=String(moves);render();
  if(window.AMGGameSounds){if(pushed)AMGGameSounds.push();else AMGGameSounds.move();}
  if(boxes.length===goals.length&&boxes.every(box=>goals.some(goal=>positionKey(goal)===positionKey(box)))){
    complete=true;if(window.AMGGameSounds)AMGGameSounds.win();$('sokoNext').disabled=false;
    $('sokoMessage').textContent=levelIndex===levels.length-1?'Excellent! You cleared every level.':'Level complete! Great work. You can move to the next level.';
  }
}
function undo(){
  const prev=history.pop();if(!prev)return;
  player=prev.player;boxes=prev.boxes;moves=prev.moves;complete=false;
  $('sokoMoves').textContent=String(moves);$('sokoNext').disabled=true;
  $('sokoMessage').textContent='Move undone. Keep guiding each crate onto a target.';render();
  if(window.AMGGameSounds)AMGGameSounds.tap();
}
$('sokoUndo').addEventListener('click',undo);
if(window.AMGGameSounds)$('sokoSoundToggle').textContent=AMGGameSounds.isEnabled()?'Sound: On':'Sound: Off';
$('sokoSoundToggle').addEventListener('click',()=>{
 const on=window.AMGGameSounds?AMGGameSounds.toggle():false;
 $('sokoSoundToggle').textContent=on?'Sound: On':'Sound: Off';
});
$('sokoReset').addEventListener('click',loadLevel);
$('sokoNext').addEventListener('click',()=>{
  if(!complete)return;
  if(levelIndex<levels.length-1){levelIndex++;loadLevel()}
  else $('sokoMessage').textContent='You completed all AMG Sokoban levels. Congratulations!';
});
document.querySelectorAll('[data-move]').forEach(button=>button.addEventListener('click',()=>move(button.dataset.move)));
window.addEventListener('keydown',event=>{
  const map={ArrowUp:'up',ArrowDown:'down',ArrowLeft:'left',ArrowRight:'right'};
  if(map[event.key]&&!event.target.closest('input,textarea,select')){event.preventDefault();move(map[event.key]);}
});
loadLevel();
})();