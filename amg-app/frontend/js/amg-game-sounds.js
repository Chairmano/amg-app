(()=>{
'use strict';const KEY='amg_game_sound';let enabled=true,context=null;try{enabled=localStorage.getItem(KEY)!=='off'}catch(error){}
function tone(freq,duration=65,wave='sine',volume=.035,delay=0){
 if(!enabled)return;const Audio=window.AudioContext||window.webkitAudioContext;if(!Audio)return;
 try{context=context||new Audio();if(context.state==='suspended')context.resume().catch(()=>{});
 const at=context.currentTime+delay,osc=context.createOscillator(),gain=context.createGain();osc.type=wave;osc.frequency.setValueAtTime(freq,at);
 gain.gain.setValueAtTime(.0001,at);gain.gain.exponentialRampToValueAtTime(volume,at+.01);gain.gain.exponentialRampToValueAtTime(.0001,at+duration/1000);
 osc.connect(gain);gain.connect(context.destination);osc.start(at);osc.stop(at+duration/1000+.02);}catch(error){}
}
window.AMGGameSounds={isEnabled:()=>enabled,toggle(){enabled=!enabled;try{localStorage.setItem(KEY,enabled?'on':'off')}catch(error){}return enabled;},
move(){tone(385,45,'sine',.022)},push(){tone(245,70,'triangle',.035);tone(360,55,'sine',.025,.06)},
collect(){tone(660,60,'sine',.035);tone(880,70,'sine',.03,.07)},tap(){tone(520,40,'sine',.022)},
win(){tone(523,90,'sine',.04);tone(659,100,'sine',.04,.1);tone(784,145,'sine',.045,.22)},lose(){tone(230,150,'triangle',.03)}};
})();