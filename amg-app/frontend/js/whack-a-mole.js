
(()=>{
'use strict';
const $=id=>document.getElementById(id),holes=[...document.querySelectorAll('[data-hole]')],bestKey='amg_whack_best';
let score=0,time=30,active=-1,gameTimer=null,moleTimer=null,running=false;
let best=Number(localStorage.getItem(bestKey)||0);$('moleBest').textContent=best;
function paint(){holes.forEach((hole,i)=>{const show=running&&i===active;hole.classList.toggle('active',show);hole.disabled=!show;});}
function pop(){const choices=holes.map((_,i)=>i).filter(i=>i!==active);active=choices[Math.floor(Math.random()*choices.length)];paint();}
function finish(){
 running=false;clearInterval(gameTimer);clearInterval(moleTimer);gameTimer=moleTimer=null;active=-1;paint();
 holes.forEach(h=>h.disabled=true);$('moleStart').disabled=false;$('moleStart').textContent='Play again';
 $('moleMessage').textContent="Time's up! You scored "+score+". "+(score>0?'Nice work!':'Give it another try!');
 if(window.AMGGameSounds)AMGGameSounds.win();
}
function start(){
 if(running)return;clearInterval(gameTimer);clearInterval(moleTimer);score=0;time=30;running=true;active=-1;
 $('moleScore').textContent='0';$('moleTime').textContent='30';$('moleMessage').textContent='Go! Tap the mole.';
 $('moleStart').disabled=true;$('moleStart').textContent='Playing…';holes.forEach(h=>h.disabled=false);
 pop();moleTimer=setInterval(pop,720);
 gameTimer=setInterval(()=>{time--;$('moleTime').textContent=String(time);if(time<=0)finish();},1000);
}
holes.forEach(hole=>hole.addEventListener('click',()=>{
 if(!running||Number(hole.dataset.hole)!==active)return;
 score++;$('moleScore').textContent=String(score);
 if(score>best){best=score;$('moleBest').textContent=String(best);try{localStorage.setItem(bestKey,String(best));}catch(error){}}
 if(window.AMGGameSounds)AMGGameSounds.collect();pop();
}));
$('moleStart').addEventListener('click',start);
if(window.AMGGameSounds)$('moleSoundToggle').textContent=AMGGameSounds.isEnabled()?'Sound: On':'Sound: Off';
$('moleSoundToggle').addEventListener('click',()=>{const on=window.AMGGameSounds?AMGGameSounds.toggle():false;$('moleSoundToggle').textContent=on?'Sound: On':'Sound: Off';});
paint();
})();