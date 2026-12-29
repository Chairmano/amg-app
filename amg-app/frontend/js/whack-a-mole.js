(()=>{
'use strict';
const $=id=>document.getElementById(id),holes=[...document.querySelectorAll('[data-hole]')],bestKey='amg_whack_best';
let score=0,time=30,active=-1,gameTimer=null,moleTimer=null,running=false,paused=false,moleSpeed=720,roundLength=30;
let best=Number(localStorage.getItem(bestKey)||0);$('moleBest').textContent=best;
function paint(){holes.forEach((hole,i)=>{const show=running&&!paused&&i===active;hole.classList.toggle('active',show);hole.disabled=!show})}
function pop(){const choices=holes.map((_,i)=>i).filter(i=>i!==active);active=choices[Math.floor(Math.random()*choices.length)];paint()}
function stopTimers(){clearInterval(gameTimer);clearInterval(moleTimer);gameTimer=moleTimer=null}
function startTimers(){stopTimers();pop();moleTimer=setInterval(pop,moleSpeed);gameTimer=setInterval(()=>{time--;$('moleTime').textContent=String(time);if(time<=0)finish()},1000)}
function finish(){running=false;paused=false;stopTimers();active=-1;paint();$('moleStart').disabled=false;$('moleStart').textContent='Play again';$('moleMessage').textContent="Time's up! You scored "+score+". "+(score>0?'Nice work!':'Give it another try!');if(window.AMGGameSounds)AMGGameSounds.win()}
function start(){if(running&&!paused)return;stopTimers();score=0;time=roundLength;running=true;paused=false;$('moleScore').textContent='0';$('moleTime').textContent=String(time);$('moleMessage').textContent='Go! Tap the mole.';$('moleStart').disabled=true;$('moleStart').textContent='Playing…';startTimers()}
holes.forEach(hole=>hole.addEventListener('click',()=>{
 if(!running||paused||Number(hole.dataset.hole)!==active)return;
 score++;$('moleScore').textContent=String(score);if(score>best){best=score;$('moleBest').textContent=String(best);try{localStorage.setItem(bestKey,String(best))}catch{}}
 if(window.AMGGameSounds)AMGGameSounds.collect();pop();
}));
$('moleStart').addEventListener('click',start);
if(window.AMGGameSounds)$('moleSoundToggle').textContent=AMGGameSounds.isEnabled()?'Sound: On':'Sound: Off';
$('moleSoundToggle').addEventListener('click',()=>{$('moleSoundToggle').textContent=window.AMGGameSounds&&AMGGameSounds.toggle()?'Sound: On':'Sound: Off'});
document.addEventListener('amg:game-pause',()=>{if(!running||paused)return;paused=true;stopTimers();active=-1;paint();$('moleStart').disabled=true;$('moleStart').textContent='Paused'});
document.addEventListener('amg:game-resume',()=>{if(!running||!paused)return;paused=false;$('moleStart').disabled=true;$('moleStart').textContent='Playing…';startTimers()});
document.addEventListener('amg:game-difficulty',e=>{const d=e.detail?.difficulty||'medium';const setting={easy:[1120,40],medium:[720,30],hard:[490,22],challenging:[310,15]}[d]||[720,30];moleSpeed=setting[0];roundLength=setting[1];if(!running){time=roundLength;$('moleTime').textContent=String(time)}else if(!paused){stopTimers();startTimers()}});
$('moleTime').textContent='30';paint();
})();