(()=>{
'use strict';
const $=id=>document.getElementById(id),faces=['🚀','🎧','🎮','💎','🌟','🦉','🎯','⚡','🎲','🏆','🧩','🛸','🎹','🌈','⚽','🔥'];
let cards=[],first=null,lock=false,moves=0,matches=0,ticker=null,elapsed=0,paused=false,targetPairs=8,roundFinished=false;
function shuffle(a){for(let i=a.length-1;i>0;i--){const j=Math.floor(Math.random()*(i+1));[a[i],a[j]]=[a[j],a[i]]}return a}
function timeText(s){return Math.floor(s/60)+':'+String(s%60).padStart(2,'0')}
function render(){
 const board=$('board');board.innerHTML='';
 cards.forEach((card,index)=>{const b=document.createElement('button');b.type='button';b.className='memory-card'+(card.open?' flipped':'')+(card.matched?' matched':'');b.textContent=card.open||card.matched?card.face:'?';b.setAttribute('aria-label',card.matched?'Matched card':card.open?card.face:'Hidden card');b.disabled=paused||card.matched;b.addEventListener('click',()=>flip(index));board.appendChild(b)});
 $('pairs').textContent=matches+' / '+targetPairs;$('moves').textContent=moves;$('time').textContent=timeText(elapsed);
}
function startClock(){if(ticker||roundFinished||paused)return;ticker=setInterval(()=>{elapsed++;$('time').textContent=timeText(elapsed)},1000)}
function flip(i){
 const card=cards[i];if(paused||lock||card.open||card.matched||roundFinished)return;if(!ticker)startClock();
 card.open=true;render();if(first===null){first=i;return}moves++;const other=cards[first];
 if(other.face===card.face){other.matched=true;card.matched=true;matches++;first=null;$('message').textContent='A match! Keep going.';
  if(matches===targetPairs){roundFinished=true;clearInterval(ticker);ticker=null;$('state').textContent='COMPLETE';$('message').textContent='🏆 Brilliant! You found every pair in '+moves+' moves.'}
 }else{lock=true;$('message').textContent='Not a match. Try to remember those cards.';const previous=first;first=null;setTimeout(()=>{if(paused){const wait=setInterval(()=>{if(!paused){clearInterval(wait);cards[previous].open=false;cards[i].open=false;lock=false;render()}},150)}else{cards[previous].open=false;cards[i].open=false;lock=false;render()}},850)}
 render();
}
function reset(){
 clearInterval(ticker);ticker=null;cards=shuffle(faces.slice(0,targetPairs).concat(faces.slice(0,targetPairs)).map((face,id)=>({face,id,open:false,matched:false})));
 first=null;lock=false;moves=0;matches=0;elapsed=0;roundFinished=false;$('state').textContent='READY';$('message').textContent='Choose any two cards to begin.';render();
}
$('restart').addEventListener('click',reset);
document.addEventListener('amg:game-pause',()=>{paused=true;if(ticker){clearInterval(ticker);ticker=null}render()});
document.addEventListener('amg:game-resume',()=>{paused=false;startClock();render()});
document.addEventListener('amg:game-difficulty',e=>{const d=e.detail?.difficulty||'medium';targetPairs={easy:4,medium:8,hard:12,challenging:16}[d]||8;reset()});
reset();
})();