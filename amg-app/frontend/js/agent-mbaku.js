(()=>{'use strict';
const $=id=>document.getElementById(id),canvas=$('mbakuCanvas'),ctx=canvas.getContext('2d');
const COLS=13,ROWS=17,SIZE=40,UNLOCK_KEY='amg_agent_mbaku_unlocked',STAR_KEY='amg_agent_mbaku_stars';
const ZONES=[
 {name:'TRAINING GROUNDS',missions:['Field Training','Silent Entry','Hunter Patrol','Supply Run','Radio Silence','Final Drill'],palette:{a:'#a9bd8d',b:'#9fb384',grid:'#71866a42',wall:'#244d34',wallTop:'#3d8051',crate:'#ad7a3c',crateTop:'#e0b36b',cover:'#397447',accent:'#d5bd59'}},
 {name:'INDUSTRIAL COMPLEX',missions:['Cargo Maze','Loading Bay','Forklift Yard','Cold Storage','Control Room','Dock Extraction'],palette:{a:'#859d9b',b:'#799390',grid:'#3c5b5a55',wall:'#344a4c',wallTop:'#587477',crate:'#a36d3c',crateTop:'#d3a36a',cover:'#3e6e61',accent:'#f2b94c'}},
 {name:'NIGHT OPERATIONS',missions:['Midnight Sweep','Blackout Protocol','Watchtower','Red Corridor','Silent Alarm','Nightfall'],palette:{a:'#42596a',b:'#3d5364',grid:'#a8c1d022',wall:'#1e303e',wallTop:'#344d61',crate:'#80613f',crateTop:'#b08a59',cover:'#315b51',accent:'#efbb58'}},
 {name:'DESERT OUTPOST',missions:['Dustline Patrol','Oasis Compound','Convoy Depot','Radar Station','Sandstorm','Desert Extraction'],palette:{a:'#c2a879',b:'#b99e70',grid:'#876d4c44',wall:'#66503a',wallTop:'#9b7950',crate:'#966332',crateTop:'#d5a05d',cover:'#58764c',accent:'#ffcf62'}},
 {name:'ARCTIC FORTRESS',missions:['Whiteout','Icebreaker','Permafrost Lab','Frozen Vault','Arctic Command','Zero Hour'],palette:{a:'#b3c8d0',b:'#a8bec9',grid:'#54798a44',wall:'#385768',wallTop:'#668ca0',crate:'#8a989b',crateTop:'#c6d3d4',cover:'#507e83',accent:'#70e0dd'}}
];
const DIFFICULTY={easy:{label:'EASY',vision:5,awareness:15,interval:1250,damage:2200},medium:{label:'MEDIUM',vision:6,awareness:23,interval:980,damage:1900},hard:{label:'HARD',vision:7,awareness:31,interval:790,damage:1600},challenging:{label:'ELITE',vision:8,awareness:39,interval:650,damage:1350}};
let unlocked=1,stars={};try{unlocked=Math.max(1,Math.min(30,Number(localStorage.getItem(UNLOCK_KEY))||1));stars=JSON.parse(localStorage.getItem(STAR_KEY)||'{}')||{}}catch{}
let level=1,zone=ZONES[0],missionName='',palette=zone.palette,player={x:1,y:15,face:{x:1,y:0}},guards=[],walls=new Set(),wallKinds=new Map(),covers=new Set(),intel=null,exitPoint=null;
let health=3,kills=0,hasIntel=false,playing=false,paused=false,crouching=false,elapsed=0,awareness=0,alarmEvents=0,cameras=[];
let gameClock=null,enemyClock=null,routeTimer=null,route=[],busy=false,lastDamageAt=0,currentDifficulty=DIFFICULTY.medium,spawnSeed=0;
const k=(x,y)=>x+','+y,inside=(x,y)=>x>=0&&x<COLS&&y>=0&&y<ROWS;
const dirs=[{x:1,y:0},{x:0,y:1},{x:-1,y:0},{x:0,y:-1}];
const add=(a,b)=>({x:a.x+b.x,y:a.y+b.y});
const manhattan=(a,b)=>Math.abs(a.x-b.x)+Math.abs(a.y-b.y);
function rngFor(seed){let state=(seed>>>0)||1;return()=>{state+=0x6D2B79F5;let t=state;t=Math.imul(t^t>>>15,t|1);t^=t+Math.imul(t^t>>>7,t|61);return((t^t>>>14)>>>0)/4294967296}}
function shuffled(list,rng){const a=list.slice();for(let i=a.length-1;i>0;i--){const j=Math.floor(rng()*(i+1));[a[i],a[j]]=[a[j],a[i]]}return a}
function wallAt(x,y){return !inside(x,y)||walls.has(k(x,y))}
function reachable(from,to){const queue=[from],seen=new Set([k(from.x,from.y)]);for(let i=0;i<queue.length;i++){const p=queue[i];if(p.x===to.x&&p.y===to.y)return true;for(const d of dirs){const q=add(p,d),id=k(q.x,q.y);if(!wallAt(q.x,q.y)&&!seen.has(id)){seen.add(id);queue.push(q)}}}return false}
function pathFrom(start,target,occupied){if(start.x===target.x&&start.y===target.y)return[];const queue=[start],previous=new Map([[k(start.x,start.y),null]]);for(let i=0;i<queue.length;i++){const p=queue[i];for(const d of dirs){const q=add(p,d),id=k(q.x,q.y);if(wallAt(q.x,q.y)||previous.has(id)||(occupied&&occupied.has(id)&&!(q.x===target.x&&q.y===target.y)))continue;previous.set(id,k(p.x,p.y));if(q.x===target.x&&q.y===target.y){const result=[];let at=id;while(at!==k(start.x,start.y)){const [x,y]=at.split(',').map(Number);result.unshift({x,y});at=previous.get(at)}return result}queue.push(q)}}return[]}
function stopClocks(){clearInterval(gameClock);clearInterval(enemyClock);gameClock=enemyClock=null}
function clearTimers(){stopClocks();clearTimeout(routeTimer);routeTimer=null}
function occupiedGuards(skip){const set=new Set();for(const g of guards)if(g.alive&&g!==skip)set.add(k(g.x,g.y));return set}
function generateMission(n){
 level=n;zone=ZONES[Math.floor((n-1)/6)];palette=zone.palette;missionName=zone.missions[(n-1)%6];spawnSeed=n*982451653+104729;
 const random=rngFor(spawnSeed),variant=(n-1)%4;
 const startOptions=[{x:1,y:15},{x:11,y:15},{x:1,y:1},{x:11,y:1}],exitOptions=[{x:11,y:1},{x:1,y:1},{x:11,y:15},{x:1,y:15}];
 const start=startOptions[variant],goal=exitOptions[variant];
 player={...start,face:{x:0,y:-1}};exitPoint={...goal};walls=new Set();wallKinds=new Map();covers=new Set();
 for(let y=0;y<ROWS;y++){walls.add(k(0,y));walls.add(k(COLS-1,y))}
 for(let x=0;x<COLS;x++){walls.add(k(x,0));walls.add(k(x,ROWS-1))}
 const reserved=[start,goal];
 const candidates=[];for(let y=2;y<ROWS-2;y++)for(let x=2;x<COLS-2;x++){const p={x,y};if(reserved.some(r=>manhattan(r,p)<3))continue;candidates.push(p)}
 for(const p of shuffled(candidates,random)){
   if(walls.size-(COLS*2+ROWS*2-4)>=12+Math.floor(n*.8))break;
   walls.add(k(p.x,p.y));
   if(!reachable(start,goal)){walls.delete(k(p.x,p.y));continue}
   const type=((p.x*7+p.y*11+n)%5===0)?'crate':'wall';wallKinds.set(k(p.x,p.y),type);
 }
 const open=[];for(let y=1;y<ROWS-1;y++)for(let x=1;x<COLS-1;x++){const p={x,y};if(!wallAt(x,y)&&manhattan(p,start)>4&&manhattan(p,goal)>4&&reachable(start,p)&&reachable(p,goal))open.push(p)}
 const intelChoices=open.filter(p=>manhattan(p,start)>7&&manhattan(p,goal)>7);
 const intelPick=intelChoices.length?intelChoices[Math.floor(random()*intelChoices.length)]:open[Math.floor(open.length/2)];
 intel={...intelPick};
 const guardCount=Math.min(7,2+Math.floor((n-1)/5));
 const guardSpawns=shuffled(open.filter(p=>manhattan(p,intel)>3),random);
 guards=[];for(const p of guardSpawns){if(guards.length>=guardCount)break;if(guards.some(g=>manhattan(g,p)<4))continue;const direction=dirs[Math.floor(random()*4)];guards.push({x:p.x,y:p.y,face:{...direction},alert:0,lastSeen:null,alive:true,patrolIndex:Math.floor(random()*4),steps:0,elite:n>=19,hp:1,commander:false});}
 if(n%6===0&&guards.length){const boss=guards[guards.length-1];boss.commander=true;boss.hp=2;}
 const cameraCount=n<7?0:Math.min(3,1+Math.floor((n-7)/8));cameras=[];const cameraWalls=shuffled([...wallKinds.keys()].map(id=>{const [x,y]=id.split(',').map(Number);return{x,y}}),random);for(const p of cameraWalls){if(cameras.length>=cameraCount)break;const openDirections=dirs.map((d,i)=>({d,i})).filter(({d})=>!wallAt(p.x+d.x,p.y+d.y));if(!openDirections.length)continue;const chosen=openDirections[Math.floor(random()*openDirections.length)].i;cameras.push({x:p.x,y:p.y,face:{...dirs[chosen]},directionIndex:chosen,turns:0})}
 const coverCandidates=shuffled(open.filter(p=>!guards.some(g=>g.x===p.x&&g.y===p.y)&&!(p.x===intel.x&&p.y===intel.y)),random);
 const coverCount=Math.min(12,4+Math.floor(n/5));for(let i=0;i<Math.min(coverCount,coverCandidates.length);i++)covers.add(k(coverCandidates[i].x,coverCandidates[i].y));
 health=3;kills=0;hasIntel=false;crouching=false;elapsed=0;awareness=0;alarmEvents=0;lastDamageAt=0;route=[];busy=false;updateHud();renderArchive();draw();$('mbakuCrouch').setAttribute('aria-pressed','false');$('mbakuCrouch').textContent='▾ Crouch: Off';objectiveText('Recover the classified intel, then reach the extraction point.');toast('Operation '+String(n).padStart(2,'0')+': secure the intel. Watch the guard sightlines.');
}
function updateHud(){
 $('mbakuMissionName').textContent=missionName;$('mbakuZone').textContent='ZONE '+String(Math.floor((level-1)/6)+1).padStart(2,'0')+' · '+zone.name;
 $('mbakuMission').textContent=String(level).padStart(2,'0')+' / 30';
 $('mbakuHealth').textContent=health?Array.from({length:3},(_,i)=>i<health?'♥':'♡').join(' '):'0 / 3';
 $('mbakuIntel').textContent=(hasIntel?'1':'0')+' / 1';$('mbakuKills').textContent=kills;
 $('mbakuTime').textContent=String(Math.floor(elapsed/60)).padStart(2,'0')+':'+String(elapsed%60).padStart(2,'0');
 $('mbakuDetectionFill').style.width=Math.max(0,Math.min(100,awareness))+'%';
 $('mbakuDetectionText').textContent=awareness>=100?'ALARM RAISED':awareness>=60?'SPOTTED':awareness>=25?'SUSPICIOUS':'UNDETECTED';
 $('mbakuDetectionText').style.color=awareness>=60?'#ff7378':awareness>=25?'#f3c451':'#7ce0c2';
 $('mbakuProgress').textContent=unlocked+' / 30 unlocked';
}
function objectiveText(text){$('mbakuObjective').lastElementChild.textContent=text}
function toast(text){$('mbakuToast').textContent=text}
function renderArchive(){
 const holder=$('mbakuLevels');holder.innerHTML='';
 for(let i=1;i<=30;i++){const button=document.createElement('button');button.type='button';button.className='mbaku-level'+(i===level?' active':'');button.disabled=i>unlocked;button.setAttribute('aria-label','Mission '+i+(i>unlocked?', locked':', unlocked'));const number=document.createElement('span');number.textContent=String(i).padStart(2,'0');button.append(number);const rank=Number(stars[i]||0);if(rank){const s=document.createElement('small');s.className='mbaku-stars';s.textContent='★'.repeat(rank);button.append(s)}button.addEventListener('click',()=>{if(i>unlocked)return;clearTimers();playing=false;paused=false;generateMission(i);startMission()});holder.append(button)}
}
function isHidden(){return crouching&&covers.has(k(player.x,player.y))}
function clearRay(from,to){let x0=from.x,y0=from.y,x1=to.x,y1=to.y,dx=Math.abs(x1-x0),sx=x0<x1?1:-1,dy=-Math.abs(y1-y0),sy=y0<y1?1:-1,err=dx+dy;while(true){if(!(x0===from.x&&y0===from.y)&&!(x0===x1&&y0===y1)&&wallAt(x0,y0))return false;if(x0===x1&&y0===y1)break;const e2=2*err;if(e2>=dy){err+=dy;x0+=sx}if(e2<=dx){err+=dx;y0+=sy}}return true}
function inVisionCone(guard,target,range){const dx=target.x-guard.x,dy=target.y-guard.y,forward=dx*guard.face.x+dy*guard.face.y,lateral=Math.abs(dx*guard.face.y-dy*guard.face.x);if(forward<1||forward>range||lateral>Math.max(1,Math.floor(forward*.62)))return false;return clearRay(guard,target)}
function guardSeesPlayer(g){return inVisionCone(g,player,currentDifficulty.vision+(g.commander?1:0)+(g.elite?1:0))&&!isHidden()}
function cameraSeesPlayer(camera){return inVisionCone(camera,player,currentDifficulty.vision+1)&&!isHidden()}
function lineToAnyGuard(){return guards.some(g=>g.alive&&guardSeesPlayer(g))}
function moveToward(g,target){const path=pathFrom(g,target,occupiedGuards(g));if(path.length){const next=path[0];g.face={x:Math.sign(next.x-g.x),y:Math.sign(next.y-g.y)};g.x=next.x;g.y=next.y;return true}return false}
function patrol(g){const order=[g.patrolIndex,(g.patrolIndex+1)%4,(g.patrolIndex+2)%4,(g.patrolIndex+3)%4];for(const index of order){const next=add(g,dirs[index]);if(!wallAt(next.x,next.y)&&!guards.some(o=>o!==g&&o.alive&&o.x===next.x&&o.y===next.y)){g.patrolIndex=index;g.face={...dirs[index]};g.x=next.x;g.y=next.y;g.steps++;if(g.steps%3===0)g.patrolIndex=(index+1)%4;return}}g.patrolIndex=(g.patrolIndex+1)%4}
function damageAgent(){
 const now=Date.now();if(now-lastDamageAt<currentDifficulty.damage)return;lastDamageAt=now;health--;awareness=Math.max(70,awareness);updateHud();toast('CONTACT! Agent hit. Break line of sight and find cover.');if(window.AMGGameSounds)AMGGameSounds.lose();if(health<=0){failMission();return true}return false;
}
function tickEnemies(){
 if(!playing||paused)return;
 for(const camera of cameras){camera.turns++;if(camera.turns%2===0){camera.directionIndex=(camera.directionIndex+1)%4;camera.face={...dirs[camera.directionIndex]}}}
 const seeing=guards.filter(g=>g.alive&&guardSeesPlayer(g)),cameraSeeing=cameras.filter(camera=>cameraSeesPlayer(camera));
 if(seeing.length||cameraSeeing.length){const factor=cameraSeeing.length?1.2:1;awareness=Math.min(100,awareness+currentDifficulty.awareness*factor*(crouching?0.55:1));for(const g of seeing)g.lastSeen={x:player.x,y:player.y};}
 else awareness=Math.max(0,awareness-(isHidden()?22:14));
 if(awareness>=100&&(seeing.length||cameraSeeing.length)){alarmEvents++;for(const g of guards)if(g.alive){g.alert=Math.max(g.alert,7);g.lastSeen={x:player.x,y:player.y}}awareness=72;toast(cameraSeeing.length?'CAMERA ALARM! Security has your location. Move to cover!':'ALARM! Guards are closing in. Escape their search pattern.');}
 for(const g of guards){if(!g.alive)continue;const distance=manhattan(g,player);if(g.alert>0){const target=g.lastSeen||player;if(distance>1)moveToward(g,target);if(g.elite&&manhattan(g,player)>2)moveToward(g,target);g.alert=Math.max(0,g.alert-1);if(manhattan(g,player)<=1){if(damageAgent())return}}
 else patrol(g)}
 updateHud();draw();
}
function pathToPlayerTarget(x,y){
 const guard=guards.find(g=>g.alive&&g.x===x&&g.y===y);
 if(guard){let bestPath=null;for(const d of dirs){const p={x:x+d.x,y:y+d.y};if(wallAt(p.x,p.y)||guards.some(g=>g!==guard&&g.alive&&g.x===p.x&&g.y===p.y))continue;const path=pathFrom(player,p,occupiedGuards());if(path.length&&(bestPath===null||path.length<bestPath.length))bestPath=path}if(bestPath){route=bestPath;toast('Move beside the guard to perform a takedown.');runRoute()}else toast('No safe approach. Find another route.');return}
 if(wallAt(x,y)){toast('Blocked. Choose another route.');return}
 const path=pathFrom(player,{x,y},occupiedGuards());if(!path.length){toast('No clear route to that location.');return}route=path;runRoute();
}
function runRoute(){if(!playing||paused||busy||!route.length)return;busy=true;const next=route.shift();if(wallAt(next.x,next.y)||guards.some(g=>g.alive&&g.x===next.x&&g.y===next.y)){route=[];busy=false;toast('Route interrupted. Reassess the patrol.');return}
 player.face={x:Math.sign(next.x-player.x),y:Math.sign(next.y-player.y)};player={...next,face:player.face};onPlayerMove();if(playing&&route.length){routeTimer=setTimeout(()=>{busy=false;runRoute()},135)}else busy=false;
}
function onPlayerMove(){
 if(intel&&player.x===intel.x&&player.y===intel.y&&!hasIntel){hasIntel=true;objectiveText('Intel recovered. Reach the gold extraction marker.');toast('INTEL SECURED. Extraction point is now active.');if(window.AMGGameSounds)AMGGameSounds.collect()}
 if(player.x===exitPoint.x&&player.y===exitPoint.y){if(!hasIntel){toast('Extraction locked. Recover the intel first.')}else{completeMission();return}}
 if(window.AMGGameSounds)AMGGameSounds.move();updateHud();draw();
}
function attackNearest(){
 if(!playing||paused)return;const adjacent=guards.find(g=>g.alive&&manhattan(g,player)===1);
 if(!adjacent){const nearest=guards.filter(g=>g.alive).sort((a,b)=>manhattan(a,player)-manhattan(b,player))[0];toast(nearest?'Move beside a guard before takedown.':'Area clear. No guards remain.');return}
 if(adjacent.commander&&adjacent.hp>1){adjacent.hp--;adjacent.alert=Math.max(adjacent.alert,5);alarmEvents++;awareness=Math.max(awareness,55);toast('COMMANDER ARMOUR DAMAGED. One more takedown!');}else{adjacent.alive=false;kills++;awareness=Math.max(0,awareness-18);toast(adjacent.commander?'COMMANDER ELIMINATED.':'Silent takedown confirmed.');}if(window.AMGGameSounds)AMGGameSounds.tap();updateHud();draw();
}
function toggleCrouch(){if(!playing||paused)return;crouching=!crouching;$('mbakuCrouch').setAttribute('aria-pressed',String(crouching));$('mbakuCrouch').textContent=crouching?'▾ Crouch: On':'▾ Crouch: Off';toast(isHidden()?'Concealed in cover. Guards cannot see you here.':crouching?'Moving low. Detection builds more slowly.':'Standing. Move carefully.');draw()}
function toggleSound(){if(!window.AMGGameSounds)return;const enabled=window.AMGGameSounds.toggle();$('mbakuSoundToggle').textContent=enabled?'Sound: On':'Sound: Off'}
function startClocks(){stopClocks();gameClock=setInterval(()=>{if(playing&&!paused){elapsed++;updateHud()}},1000);enemyClock=setInterval(tickEnemies,currentDifficulty.interval)}
function startMission(){playing=true;paused=false;busy=false;route=[];startClocks();$('mbakuModal').hidden=true;toast('Mission live. Stay low, watch patrols and secure the intel.')}
function pauseMission(){if(!playing||paused)return;paused=true;clearTimers();route=[];busy=false;toast('Mission paused. Your position is secure.')}
function resumeMission(){if(!playing||!paused)return;paused=false;startClocks();toast('Mission resumed. Check enemy sightlines.')}
function selectDifficulty(value){currentDifficulty=DIFFICULTY[value]||DIFFICULTY.medium;if(playing&&!paused)startClocks();toast('Threat profile: '+currentDifficulty.label+'.')}
function showModal(eyebrow,title,message,button,action){$('mbakuModalEyebrow').textContent=eyebrow;$('mbakuModalTitle').textContent=title;$('mbakuModalText').textContent=message;$('mbakuModalButton').textContent=button;$('mbakuModal').hidden=false;$('mbakuModalButton').onclick=action}
function completeMission(){
 clearTimers();playing=false;paused=false;const timeTarget=75+level*5;const rank=(health===3&&alarmEvents===0&&elapsed<=timeTarget)?3:(health>=2&&alarmEvents<=2)?2:1;
 stars[level]=Math.max(Number(stars[level]||0),rank);if(level<30)unlocked=Math.max(unlocked,level+1);
 try{localStorage.setItem(UNLOCK_KEY,String(unlocked));localStorage.setItem(STAR_KEY,JSON.stringify(stars))}catch{}
 renderArchive();updateHud();if(window.AMGGameSounds)AMGGameSounds.win();
 showModal('MISSION COMPLETE','Operation '+String(level).padStart(2,'0')+' cleared',rank+' star'+(rank===1?'':'s')+' earned. '+kills+' silent takedown'+(kills===1?'':'s')+'. '+(rank===3?'Flawless field work.':rank===2?'Good work, Agent.':'Mission accomplished. Improve your approach for a higher rank.'),level===30?'Replay final operation':'Next operation',()=>{if(level<30){generateMission(level+1);startMission()}else{generateMission(30);startMission()}});
}
function failMission(){clearTimers();playing=false;paused=false;if(window.AMGGameSounds)AMGGameSounds.lose();showModal('MISSION FAILED','Agent compromised','The operation ended before extraction. Use cover, watch the guard cones and try a quieter route.','Retry operation',()=>{generateMission(level);startMission()})}
function drawRounded(x,y,w,h,r,fill,stroke){const c=ctx;c.beginPath();if(typeof c.roundRect==='function')c.roundRect(x,y,w,h,r);else{const q=Math.min(r,w/2,h/2);c.moveTo(x+q,y);c.lineTo(x+w-q,y);c.quadraticCurveTo(x+w,y,x+w,y+q);c.lineTo(x+w,y+h-q);c.quadraticCurveTo(x+w,y+h,x+w-q,y+h);c.lineTo(x+q,y+h);c.quadraticCurveTo(x,y+h,x,y+h-q);c.lineTo(x,y+q);c.quadraticCurveTo(x,y,x+q,y)}c.fillStyle=fill;c.fill();if(stroke){c.strokeStyle=stroke;c.lineWidth=1;c.stroke()}}
function drawBlock(x,y,type){
 const c=ctx,px=x*SIZE,py=y*SIZE;
 if(type==='crate'){c.fillStyle='#0003';c.fillRect(px+5,py+8,30,29);drawRounded(px+4,py+4,32,31,4,palette.crate,'#332918');c.strokeStyle=palette.crateTop;c.lineWidth=3;c.beginPath();c.moveTo(px+8,py+8);c.lineTo(px+32,py+31);c.moveTo(px+32,py+8);c.lineTo(px+8,py+31);c.stroke();c.fillStyle=palette.crateTop;c.fillRect(px+6,py+6,28,3)}
 else{drawRounded(px+2,py+3,36,35,5,palette.wall,'#142b2d');drawRounded(px+5,py+5,30,10,3,palette.wallTop);c.fillStyle='#ffffff16';c.fillRect(px+7,py+18,26,2);c.fillStyle='#0003';c.fillRect(px+7,py+23,26,11)}
}
function drawCover(x,y){
 const c=ctx,px=x*SIZE,py=y*SIZE;c.fillStyle='#0003';c.beginPath();c.ellipse(px+20,py+30,15,5,0,0,Math.PI*2);c.fill();for(const [dx,dy,r] of [[10,22,8],[19,16,10],[28,22,8],[20,25,9]]){c.fillStyle=palette.cover;c.beginPath();c.arc(px+dx,py+dy,r,0,Math.PI*2);c.fill();c.fillStyle='#ffffff20';c.beginPath();c.arc(px+dx-2,py+dy-3,r*.35,0,Math.PI*2);c.fill()}c.fillStyle='#d5e5a533';c.fillRect(px+8,py+29,24,2)
}
function drawVision(g,kind='guard'){
 const c=ctx,range=currentDifficulty.vision+(g.commander?1:0)+(g.elite?1:0)+(kind==='camera'?1:0);for(let y=1;y<ROWS-1;y++)for(let x=1;x<COLS-1;x++){const p={x,y};if(inVisionCone(g,p,range)){c.fillStyle=kind==='camera'?'rgba(255,82,91,.13)':g.alert?'rgba(255,65,75,.17)':'rgba(255,225,120,.16)';c.fillRect(x*SIZE+2,y*SIZE+2,SIZE-4,SIZE-4)}}}
function drawGuard(g){
 const c=ctx,px=g.x*SIZE+20,py=g.y*SIZE+20;
 c.fillStyle='#0004';c.beginPath();c.ellipse(px,py+13,13,5,0,0,Math.PI*2);c.fill();
 c.fillStyle=g.commander?'#e2b64e':g.alert?'#e54c51':g.elite?'#5e7aa3':'#e2e8e3';c.beginPath();c.arc(px,py,13,0,Math.PI*2);c.fill();
 drawRounded(px-9,py-3,18,19,5,g.commander?'#594b2d':g.alert?'#922e39':g.elite?'#263a5b':'#3c5060');
 c.fillStyle='#dba77b';c.beginPath();c.arc(px,py-5,6,0,Math.PI*2);c.fill();
 c.fillStyle='#17232c';c.fillRect(px-7,py-11,14,4);
 c.fillStyle='#e8f1e8';c.beginPath();c.arc(px+g.face.x*12,py+g.face.y*12,2.5,0,Math.PI*2);c.fill();
 if(g.commander){c.fillStyle='#fff0ae';c.font='900 9px Inter,sans-serif';c.textAlign='center';c.fillText('★',px,py-16)}if(g.alert){c.strokeStyle='#ff5c66';c.lineWidth=2;c.beginPath();c.arc(px,py,17,-Math.PI*.85,-Math.PI*.15);c.stroke();c.fillStyle='#fff';c.font='900 12px Inter, sans-serif';c.textAlign='center';c.fillText('!',px,py-18)}
}
function drawCamera(camera){
 const c=ctx,px=camera.x*SIZE+20,py=camera.y*SIZE+20;
 c.fillStyle='#0006';c.beginPath();c.ellipse(px,py+8,13,4,0,0,Math.PI*2);c.fill();
 drawRounded(px-11,py-10,22,19,5,'#263d4b','#a9c1c6');
 c.fillStyle='#101f2d';c.beginPath();c.arc(px,py,6,0,Math.PI*2);c.fill();
 c.fillStyle='#f36b64';c.shadowColor='#ff4d58';c.shadowBlur=8;c.beginPath();c.arc(px+camera.face.x*4,py+camera.face.y*4,2.7,0,Math.PI*2);c.fill();c.shadowBlur=0;
 c.fillStyle='#dae8e7';c.fillRect(px-3,py-13,6,3);
}
function drawAgent(){
 const c=ctx,px=player.x*SIZE+20,py=player.y*SIZE+20;
 c.fillStyle='#0004';c.beginPath();c.ellipse(px,py+13,14,5,0,0,Math.PI*2);c.fill();
 if(crouching){c.fillStyle='#29775a';c.beginPath();c.ellipse(px,py+3,15,10,0,0,Math.PI*2);c.fill()}else{c.fillStyle='#174a39';c.beginPath();c.arc(px,py,14,0,Math.PI*2);c.fill()}
 drawRounded(px-9,py-1,18,16,5,'#246d4e','#133f33');
 c.fillStyle='#b8794c';c.beginPath();c.arc(px,py-7,7,0,Math.PI*2);c.fill();
 c.fillStyle='#172c2a';c.beginPath();c.ellipse(px,py-12,9,4,0,Math.PI,Math.PI*2);c.fill();c.fillRect(px-9,py-12,18,3);
 c.fillStyle='#f0c451';c.fillRect(px+player.face.x*8-2,py+player.face.y*8-2,4,4);
 if(isHidden()){c.strokeStyle='#7ce0c2';c.lineWidth=2;c.setLineDash([3,3]);c.beginPath();c.arc(px,py,18,0,Math.PI*2);c.stroke();c.setLineDash([])}
}
function drawObjective(){
 const c=ctx,ex=exitPoint.x*SIZE+20,ey=exitPoint.y*SIZE+20,pulse=Date.now()/420;
 c.save();c.globalAlpha=.55+Math.sin(pulse)*.18;c.strokeStyle=palette.accent;c.lineWidth=3;c.beginPath();c.arc(ex,ey,15+Math.sin(pulse)*2,0,Math.PI*2);c.stroke();c.restore();
 drawRounded(ex-10,ey-10,20,20,5,hasIntel?'#39ad84':'#d8ae44','#fff2bd');c.fillStyle='#132c2f';c.font='900 13px Inter,sans-serif';c.textAlign='center';c.fillText('E',ex,ey+5);
 if(!hasIntel){const ix=intel.x*SIZE+20,iy=intel.y*SIZE+20;c.save();c.shadowColor='#36e7e0';c.shadowBlur=15;drawRounded(ix-10,iy-8,20,16,3,'#28b9b6','#d6fffb');c.restore();c.fillStyle='#093f48';c.fillRect(ix-2,iy-5,4,10);c.fillStyle='#eaffff';c.fillRect(ix-1,iy-3,2,2)}
}
function draw(){
 const c=ctx;c.clearRect(0,0,canvas.width,canvas.height);c.fillStyle='#182a2c';c.fillRect(0,0,canvas.width,canvas.height);
 for(let y=0;y<ROWS;y++)for(let x=0;x<COLS;x++){const px=x*SIZE,py=y*SIZE;c.fillStyle=((x*7+y*13+level)%3===0)?palette.a:palette.b;c.fillRect(px,py,SIZE,SIZE);c.fillStyle=palette.grid;c.strokeStyle=palette.grid;c.strokeRect(px,py,SIZE,SIZE);if((x*19+y*11+level)%17===0&&!wallAt(x,y)){c.fillStyle='#ffffff14';c.fillRect(px+8,py+8,2,2);c.fillRect(px+28,py+27,2,2)}}
 for(const id of covers){const [x,y]=id.split(',').map(Number);drawCover(x,y)}
 for(const id of walls){const [x,y]=id.split(',').map(Number);if(x>0&&x<COLS-1&&y>0&&y<ROWS-1)drawBlock(x,y,wallKinds.get(id)||'wall');else{c.fillStyle=palette.wall;c.fillRect(x*SIZE,y*SIZE,SIZE,SIZE);c.fillStyle=palette.wallTop;c.fillRect(x*SIZE+2,y*SIZE+2,SIZE-4,5)}}
 for(const g of guards)if(g.alive)drawVision(g,'guard');
 for(const camera of cameras)drawVision(camera,'camera');
 drawObjective();
 for(const camera of cameras)drawCamera(camera);
 for(const g of guards)if(g.alive)drawGuard(g);
 drawAgent();
 c.strokeStyle='#e4f5da88';c.lineWidth=2;c.strokeRect(1,1,canvas.width-2,canvas.height-2);
}
function handleMapTap(e){if(!playing||paused||busy)return;const rect=canvas.getBoundingClientRect(),x=Math.floor((e.clientX-rect.left)/rect.width*COLS),y=Math.floor((e.clientY-rect.top)/rect.height*ROWS);if(inside(x,y))pathToPlayerTarget(x,y)}
function keyMove(name){const d=({up:dirs[3],right:dirs[0],down:dirs[1],left:dirs[2]})[name];if(!d||!playing||paused||busy)return;const p=add(player,d);pathToPlayerTarget(p.x,p.y)}
function syncSound(){if(window.AMGGameSounds)$('mbakuSoundToggle').textContent=AMGGameSounds.isEnabled()?'Sound: On':'Sound: Off'}
$('mbakuCanvas').addEventListener('pointerdown',handleMapTap);
document.querySelectorAll('[data-move]').forEach(button=>button.addEventListener('click',()=>keyMove(button.dataset.move)));
$('mbakuAttack').addEventListener('click',attackNearest);$('mbakuCrouch').addEventListener('click',toggleCrouch);$('mbakuSoundToggle').addEventListener('click',toggleSound);
$('mbakuModalButton').addEventListener('click',()=>startMission());
document.addEventListener('amg:game-pause',pauseMission);document.addEventListener('amg:game-resume',resumeMission);
document.addEventListener('amg:game-difficulty',event=>selectDifficulty(event.detail&&event.detail.difficulty));
document.addEventListener('visibilitychange',()=>{if(document.hidden&&playing&&!paused&&window.AMGGamePage)window.AMGGamePage.pause()});
document.addEventListener('keydown',event=>{const keys={ArrowUp:'up',w:'up',ArrowRight:'right',d:'right',ArrowDown:'down',s:'down',ArrowLeft:'left',a:'left'};if(keys[event.key]){event.preventDefault();keyMove(keys[event.key])}if(event.key===' '){event.preventDefault();attackNearest()}if(event.key==='Shift'){event.preventDefault();toggleCrouch()}});
generateMission(1);syncSound();
showModal('CLASSIFIED · AMG FIELD UNIT','AGENT MBAKU','Your mission: infiltrate the compound, recover the intel and extract. Stay outside the guards’ sight cones. Crouch in cover to disappear.','Accept mission',()=>startMission());
})();