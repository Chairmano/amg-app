(()=>{
'use strict';
const $=id=>document.getElementById(id),canvas=$('ludoBoard'),ctx=canvas.getContext('2d');
const SIZE=640,CELL=40,colors=['#3977d5','#e65b5b','#3cb78b','#efc64f'],names=['BLUE','RED','GREEN','YELLOW'],safe=[0,13,26,39];
const route=[];
for(let x=1;x<=14;x++)route.push([x,1]);for(let y=2;y<=14;y++)route.push([14,y]);for(let x=13;x>=1;x--)route.push([x,14]);for(let y=13;y>=2;y--)route.push([1,y]);
let players=[],turn=0,dice=0,rolled=false,paused=false,finished=false,difficulty='medium',timer=null;
function pointOnTrack(player,progress){return route[(safe[player]+progress)%52]}
function homeSlots(player,index){const bases=[[[2,2],[4,2],[2,4],[4,4]],[[11,2],[13,2],[11,4],[13,4]],[[11,11],[13,11],[11,13],[13,13]],[[2,11],[4,11],[2,13],[4,13]]];return bases[player][index]}
function draw(){
 ctx.clearRect(0,0,SIZE,SIZE);ctx.fillStyle='#09172b';ctx.fillRect(0,0,SIZE,SIZE);
 const homes=[[0,0],[10,0],[10,10],[0,10]];
 homes.forEach(([gx,gy],i)=>{ctx.fillStyle=colors[i];ctx.globalAlpha=.2;ctx.fillRect((gx+1)*CELL,(gy+1)*CELL,5*CELL,5*CELL);ctx.globalAlpha=1;ctx.fillStyle=colors[i];ctx.fillRect((gx+1.2)*CELL,(gy+1.2)*CELL,4.6*CELL,4.6*CELL);ctx.fillStyle='#f7f9ff';ctx.fillRect((gx+1.65)*CELL,(gy+1.65)*CELL,3.7*CELL,3.7*CELL);});
 route.forEach(([x,y],i)=>{ctx.fillStyle='#e6eaf1';ctx.fillRect(x*CELL+3,y*CELL+3,CELL-6,CELL-6);ctx.strokeStyle='#aeb9c8';ctx.strokeRect(x*CELL+3,y*CELL+3,CELL-6,CELL-6);if(safe.includes(i)){ctx.fillStyle='#d3b44d';ctx.beginPath();ctx.arc((x+.5)*CELL,(y+.5)*CELL,7,0,Math.PI*2);ctx.fill()}});
 // Finish lanes
 for(let i=0;i<4;i++){const lane=[[7,2],[13,7],[7,13],[2,7]][i];ctx.fillStyle=colors[i];for(let k=0;k<5;k++){const x=lane[0]+(i===1?0:i===3?0:(k%2?0:0)),y=lane[1]+(i===0?k:i===2?-k:0);if(i===0||i===2)ctx.fillRect(x*CELL+4,y*CELL+4,CELL-8,CELL-8);}}
 ctx.fillStyle='#162c4a';ctx.beginPath();ctx.moveTo(7*CELL,7*CELL);ctx.lineTo(9*CELL,7*CELL);ctx.lineTo(8*CELL,8*CELL);ctx.closePath();ctx.fill();
 players.forEach((pl,pi)=>pl.tokens.forEach((progress,ti)=>{
  let x,y;if(progress<0){[x,y]=homeSlots(pi,ti);x=(x+.5)*CELL;y=(y+.5)*CELL}
  else if(progress<52){const [tx,ty]=pointOnTrack(pi,progress);x=(tx+.5)*CELL;y=(ty+.5)*CELL}
  else{const base=[[7,2],[13,7],[7,13],[2,7]][pi];x=(base[0]+.5+(pi===1?-(progress-52)*.35:pi===3?(progress-52)*.35:0))*CELL;y=(base[1]+.5+(pi===0?(progress-52)*.35:pi===2?-(progress-52)*.35:0))*CELL}
  ctx.fillStyle=colors[pi];ctx.beginPath();ctx.arc(x,y,12,0,Math.PI*2);ctx.fill();ctx.strokeStyle='#fff';ctx.lineWidth=2;ctx.stroke();ctx.fillStyle='#10213d';ctx.font='bold 11px Inter';ctx.textAlign='center';ctx.textBaseline='middle';ctx.fillText(String(ti+1),x,y);
 }));
}
function legalTokens(pi=turn){return players[pi].tokens.map((v,i)=>({v,i})).filter(({v})=>v<57&&(v>=0||dice===6))}
function setButtons(){document.querySelectorAll('[data-piece]').forEach(b=>{const idx=Number(b.dataset.piece);b.disabled=paused||finished||turn!==0||!rolled||!legalTokens(0).some(x=>x.i===idx);b.textContent='Move Piece '+(idx+1)+(players[0].tokens[idx]===-1?' · Yard':'')})}
function setMessage(s){$('ludoMessage').textContent=s}
function updateUi(){$('ludoTurn').textContent=finished?'GAME COMPLETE':paused?'PAUSED':names[turn]+' TURN'+(turn===0?' · YOU':' · CPU');$('ludoDice').textContent=dice||'—';$('ludoHome').textContent=players[0].tokens.filter(v=>v>=57).length+' / 4';$('ludoRoll').disabled=paused||finished||rolled||turn!==0;setButtons();draw()}
function nextTurn(extra=false){if(finished)return;if(!extra)turn=(turn+1)%4;rolled=false;dice=0;updateUi();if(turn!==0&&!paused){clearTimeout(timer);timer=setTimeout(cpuTurn,550)}}
function capture(pi,tokenIndex){const p=players[pi].tokens[tokenIndex];if(p<0||p>=52||safe.includes((safe[pi]+p)%52))return;const track=pointOnTrack(pi,p);players.forEach((opp,oi)=>{if(oi===pi)return;opp.tokens.forEach((v,vi)=>{if(v<52&&v>=0){const pos=pointOnTrack(oi,v);if(pos[0]===track[0]&&pos[1]===track[1]){opp.tokens[vi]=-1;if(pi===0)setMessage('Captured a rival piece!');}}})})}
function makeMove(index){if(paused||finished||!rolled)return;const token=players[turn].tokens[index];if(token===undefined||token>=57||token<0&&dice!==6)return;
 if(token<0)players[turn].tokens[index]=0;else players[turn].tokens[index]=Math.min(57,token+dice);
 capture(turn,index);const done=players[turn].tokens.every(v=>v>=57);if(done){finished=true;setMessage(turn===0?'🏆 You brought all four pieces home. You win!':names[turn]+' wins this game.');updateUi();return}
 const again=dice===6;setMessage(again?'A six! Take another turn after moving.':names[turn]+' moved.');nextTurn(again)
}
function roll(){if(paused||finished||rolled||turn!==0)return;dice=1+Math.floor(Math.random()*6);rolled=true;$('ludoDice').textContent=String(dice);const legal=legalTokens();setButtons();draw();if(!legal.length){setMessage(dice===6?'No legal move; your six gives you another roll.':'No legal piece. Your turn is over.');nextTurn(dice===6);return}setMessage('You rolled '+dice+'. Choose a highlighted piece.')}
function cpuTurn(){
 if(paused||finished||turn===0)return;dice=1+Math.floor(Math.random()*6);rolled=true;const legal=legalTokens();if(!legal.length){nextTurn(dice===6);return}
 let choice=legal[Math.floor(Math.random()*legal.length)].i;
 const difficultyRank={easy:0,medium:1,hard:2,challenging:3}[difficulty]||1;
 const furthest=legal.slice().sort((a,b)=>b.v-a.v)[0];
 if(difficultyRank===1)choice=furthest.i;
 if(difficultyRank>=2){
  const captureChoice=legal.find(({v})=>v>=0&&v<52&&players.some((pl,pi)=>pi!==turn&&pl.tokens.some(op=>op>=0&&op<52&&(()=>{const a=pointOnTrack(turn,v+dice),b=pointOnTrack(pi,op);return a&&b&&a[0]===b[0]&&a[1]===b[1]})())));
  choice=captureChoice?captureChoice.i:furthest.i;
 }
 if(difficulty==='challenging'){const finish=legal.find(({v})=>v+dice>=57);if(finish)choice=finish.i}
 makeMove(choice);
}
$('ludoRoll').addEventListener('click',roll);document.querySelectorAll('[data-piece]').forEach(b=>b.addEventListener('click',()=>makeMove(Number(b.dataset.piece))));
$('ludoReset').addEventListener('click',init);function init(){clearTimeout(timer);players=names.map(()=>({tokens:[-1,-1,-1,-1]}));turn=0;dice=0;rolled=false;paused=false;finished=false;setMessage('Roll a six to move a piece out of the yard.');updateUi()}
if(window.AMGGameSounds)$('ludoSound').textContent=AMGGameSounds.isEnabled()?'Sound: On':'Sound: Off';
$('ludoSound').addEventListener('click',()=>{$('ludoSound').textContent=window.AMGGameSounds&&AMGGameSounds.toggle()?'Sound: On':'Sound: Off'});
document.addEventListener('amg:game-pause',()=>{paused=true;clearTimeout(timer);updateUi()});
document.addEventListener('amg:game-resume',()=>{paused=false;updateUi();if(turn!==0&&!finished)timer=setTimeout(cpuTurn,250)});
document.addEventListener('amg:game-difficulty',e=>{difficulty=e.detail?.difficulty||'medium'});
init();
})();