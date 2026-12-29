
(()=>{
'use strict';
const $=id=>document.getElementById(id),cells=[...document.querySelectorAll('[data-cell]')];
const wins=[[0,1,2],[3,4,5],[6,7,8],[0,3,6],[1,4,7],[2,5,8],[0,4,8],[2,4,6]];
let board=Array(9).fill(''),turn='X',locked=false,xScore=0,oScore=0;
function update(){
 cells.forEach((cell,i)=>{
  cell.textContent=board[i];cell.classList.toggle('x',board[i]==='X');cell.classList.toggle('o',board[i]==='O');
  cell.disabled=locked||Boolean(board[i]);cell.setAttribute('aria-label',board[i]?'Square '+(i+1)+': '+board[i]:'Empty square '+(i+1));
 });
 $('tttTurn').textContent=locked?'ROUND COMPLETE':turn+' TO PLAY';$('tttXScore').textContent=xScore;$('tttOScore').textContent=oScore;
}
function play(index){
 if(locked||board[index])return;
 board[index]=turn;
 const winner=wins.find(line=>line.every(i=>board[i]===turn));
 if(winner){locked=true;if(turn==='X')xScore++;else oScore++;$('tttMessage').textContent='Player '+turn+' wins this round!';if(window.AMGGameSounds)AMGGameSounds.win();}
 else if(board.every(Boolean)){locked=true;$('tttMessage').textContent="It's a draw. Start a new round!";if(window.AMGGameSounds)AMGGameSounds.tap();}
 else{turn=turn==='X'?'O':'X';$('tttMessage').textContent='Player '+turn+' — your turn.';if(window.AMGGameSounds)AMGGameSounds.tap();}
 update();
}
function reset(){board=Array(9).fill('');turn='X';locked=false;$('tttMessage').textContent='Player X starts. Tap any square.';update();}
cells.forEach(cell=>cell.addEventListener('click',()=>play(Number(cell.dataset.cell))));
$('tttReset').addEventListener('click',reset);
$('tttClear').addEventListener('click',()=>{xScore=0;oScore=0;reset();});
if(window.AMGGameSounds)$('tttSoundToggle').textContent=AMGGameSounds.isEnabled()?'Sound: On':'Sound: Off';
$('tttSoundToggle').addEventListener('click',()=>{const on=window.AMGGameSounds?AMGGameSounds.toggle():false;$('tttSoundToggle').textContent=on?'Sound: On':'Sound: Off';});
reset();
})();