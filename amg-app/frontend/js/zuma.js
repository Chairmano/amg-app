(()=>{
'use strict';
const $=id=>document.getElementById(id),canvas=$('zumaBoard'),ctx=canvas.getContext('2d'),W=700,H=460,R=13,SPACE=30;
const palette=['#ed5e68','#f3c453','#5dcaa3','#5aa9e8','#b28be7'];
let marbles=[],projectiles=[],shooter={x:350,y:390},aim={x:0,y:-1},score=0,level=1,speed=.55,difficulty='medium',running=false,paused=false,ended=false,raf=null,last=0,nextColor=0;
function path(t){const x=45+610*t,y=102+104*Math.sin(t*Math.PI*1.65)+100*t;return {x,y}}
function randomColor(){return Math.floor(Math.random()*palette.length)}
function startLevel(){marbles=[];const count=13+level*2;for(let i=0;i<count;i++)marbles.push({distance:(count-i)*SPACE,color:randomColor()});projectiles=[];nextColor=randomColor();draw()}
function drawBall(x,y,color,r=R){ctx.fillStyle=palette[color];ctx.beginPath();ctx.arc(x,y,r,0,Math.PI*2);ctx.fill();ctx.strokeStyle='rgba(255,255,255,.65)';ctx.lineWidth=2;ctx.stroke();ctx.fillStyle='rgba(255,255,255,.35)';ctx.beginPath();ctx.arc(x-r*.3,y-r*.35,r*.25,0,Math.PI*2);ctx.fill()}
function draw(){
 ctx.clearRect(0,0,W,H);const grad=ctx.createLinearGradient(0,0,0,H);grad.addColorStop(0,'#0a1e35');grad.addColorStop(1,'#061224');ctx.fillStyle=grad;ctx.fillRect(0,0,W,H);
 ctx.beginPath();for(let i=0;i<=200;i++){const p=path(i/200);i?ctx.lineTo(p.x,p.y):ctx.moveTo(p.x,p.y)}ctx.strokeStyle='#263f58';ctx.lineWidth=48;ctx.lineCap='round';ctx.stroke();ctx.strokeStyle='#71839a';ctx.lineWidth=2;ctx.setLineDash([4,9]);ctx.stroke();ctx.setLineDash([]);
 marbles.forEach(m=>{const p=path(Math.max(0,Math.min(1,m.distance/1000)));drawBall(p.x,p.y,m.color)});
 projectiles.forEach(b=>drawBall(b.x,b.y,b.color,R-2));
 ctx.fillStyle='#e7c76d';ctx.beginPath();ctx.arc(shooter.x,shooter.y,24,0,Math.PI*2);ctx.fill();ctx.strokeStyle='#fff0bc';ctx.lineWidth=2;ctx.stroke();
 ctx.save();ctx.translate(shooter.x,shooter.y);ctx.rotate(Math.atan2(aim.y,aim.x));ctx.fillStyle='#e7c76d';ctx.fillRect(0,-7,42,14);ctx.restore();drawBall(shooter.x,shooter.y,nextColor,R+1);
 $('zumaScore').textContent=score;$('zumaLevel').textContent=level;$('zumaCount').textContent=marbles.length;
}
function clearAnimation(){if(raf)cancelAnimationFrame(raf);raf=null}
function start(){if(running&&!ended)return;clearAnimation();running=true;paused=false;ended=false;score=0;level=1;startLevel();$('zumaStart').disabled=true;$('zumaStart').textContent='Playing…';$('zumaMessage').textContent='Aim with a tap or click. Match three colours.';last=performance.now();raf=requestAnimationFrame(loop)}
function finish(){running=false;ended=true;clearAnimation();$('zumaStart').disabled=false;$('zumaStart').textContent='Play again';$('zumaMessage').textContent='The chain reached the finish. Final score: '+score+'. Try again!'}
function groupAt(index,color){let left=index,right=index;while(left>0&&marbles[left-1].color===color)left--;while(right<marbles.length-1&&marbles[right+1].color===color)right++;return [left,right]}
function shoot(tx,ty){if(!running||paused)return;const dx=tx-shooter.x,dy=ty-shooter.y,len=Math.hypot(dx,dy)||1;aim={x:dx/len,y:dy/len};projectiles.push({x:shooter.x+aim.x*30,y:shooter.y+aim.y*30,vx:aim.x*8,vy:aim.y*8,color:nextColor});nextColor=randomColor();draw()}
function resolveCollision(b){
 const index=marbles.findIndex(m=>{const p=path(Math.max(0,m.distance/1000));return Math.hypot(p.x-b.x,p.y-b.y)<R*1.8});
 if(index<0)return false;
 const distance=marbles[index].distance,color=b.color;
 marbles.splice(index,0,{distance,color});
 for(let k=index+1;k<marbles.length;k++)marbles[k].distance=Math.min(marbles[k].distance,marbles[k-1].distance-SPACE);
 const [left,right]=groupAt(index,color),removed=right-left+1;
 if(removed>=3){marbles.splice(left,removed);score+=removed*20;$('zumaMessage').textContent='Nice match! '+removed+' marbles cleared.';if(window.AMGGameSounds)AMGGameSounds.collect()}
 return true;
}
function loop(now){
 if(!running||paused)return;const dt=Math.min(32,now-last);last=now;
 if(marbles.length){marbles[0].distance+=speed*(dt/16);for(let i=1;i<marbles.length;i++)marbles[i].distance=Math.min(marbles[i].distance+speed*(dt/16),marbles[i-1].distance-SPACE);if(marbles[0].distance>=1000){finish();draw();return}}
 projectiles=projectiles.filter(b=>{b.x+=b.vx*(dt/16);b.y+=b.vy*(dt/16);if(b.x<-20||b.y<-20||b.x>W+20||b.y>H+20)return false;if(resolveCollision(b))return false;return true});
 if(!marbles.length){level++;$('zumaMessage').textContent='Level cleared! The next chain is longer and faster.';startLevel()}
 draw();raf=requestAnimationFrame(loop);
}
canvas.addEventListener('pointerdown',e=>{const r=canvas.getBoundingClientRect();shoot((e.clientX-r.left)*W/r.width,(e.clientY-r.top)*H/r.height)});
$('zumaStart').addEventListener('click',start);$('zumaReset').addEventListener('click',start);
if(window.AMGGameSounds)$('zumaSound').textContent=AMGGameSounds.isEnabled()?'Sound: On':'Sound: Off';
$('zumaSound').addEventListener('click',()=>{$('zumaSound').textContent=window.AMGGameSounds&&AMGGameSounds.toggle()?'Sound: On':'Sound: Off'});
document.addEventListener('amg:game-pause',()=>{if(running){paused=true;clearAnimation()}});
document.addEventListener('amg:game-resume',()=>{if(running&&paused){paused=false;last=performance.now();raf=requestAnimationFrame(loop)}});
document.addEventListener('amg:game-difficulty',e=>{difficulty=e.detail?.difficulty||'medium';speed={easy:.35,medium:.55,hard:.78,challenging:1.05}[difficulty]||.55});
startLevel();
})();