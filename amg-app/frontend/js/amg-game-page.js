(()=>{
'use strict';
const shell=document.querySelector('.games-shell');if(!shell||document.getElementById('amgGameTopbar')||shell.querySelector('.amg-game-topbar'))return;
const back=shell.querySelector('.games-back');if(back){back.textContent='← Exit game';back.setAttribute('aria-label','Exit game and return to all games')}
let saved='medium';try{saved=localStorage.getItem('amg_game_difficulty')||'medium'}catch{}
const top=document.createElement('div');top.id='amgGameTopbar';top.className='amg-game-topbar';
top.innerHTML='<label class="amg-difficulty-label" for="amgGameDifficulty">DIFFICULTY<select id="amgGameDifficulty"><option value="easy">Easy</option><option value="medium">Medium</option><option value="hard">Hard</option><option value="challenging">Challenging</option></select></label><button type="button" id="amgGamePause" class="game-btn amg-pause-btn" aria-pressed="false">Ⅱ Pause</button>';
if(back)back.insertAdjacentElement('afterend',top);else shell.prepend(top);
const selector=top.querySelector('select');selector.value=['easy','medium','hard','challenging'].includes(saved)?saved:'medium';
const overlay=document.createElement('div');overlay.id='amgGamePauseOverlay';overlay.innerHTML='<div class="amg-pause-card"><span class="amg-pause-icon">Ⅱ</span><strong>Game paused</strong><p>Take a breath. Your game remains right here.</p><button type="button" class="game-btn primary" id="amgGameResume">Resume game</button></div>';document.body.appendChild(overlay);
let paused=false;const button=top.querySelector('#amgGamePause');
function pause(){if(paused)return;paused=true;overlay.classList.add('open');button.textContent='▶ Resume';button.setAttribute('aria-pressed','true');document.dispatchEvent(new CustomEvent('amg:game-pause'))}
function resume(){if(!paused)return;paused=false;overlay.classList.remove('open');button.textContent='Ⅱ Pause';button.setAttribute('aria-pressed','false');document.dispatchEvent(new CustomEvent('amg:game-resume'))}
button.addEventListener('click',()=>paused?resume():pause());overlay.querySelector('#amgGameResume').addEventListener('click',resume);
selector.addEventListener('change',()=>{try{localStorage.setItem('amg_game_difficulty',selector.value)}catch{}document.dispatchEvent(new CustomEvent('amg:game-difficulty',{detail:{difficulty:selector.value}}))});
document.addEventListener('keydown',e=>{if(e.key==='Escape'){e.preventDefault();paused?resume():pause()}});
window.AMGGamePage={pause,resume,isPaused:()=>paused,getDifficulty:()=>selector.value};
document.dispatchEvent(new CustomEvent('amg:game-difficulty',{detail:{difficulty:selector.value}}));
})();