(function(){
  const token=localStorage.getItem('amg_token');
  const user=(()=>{try{return JSON.parse(localStorage.getItem('amg_user')||'null')}catch{return null}})();
  if(!token || !user || user.id==='demo-user' || document.getElementById('monazWidget')) return;

  const owl = `<svg viewBox="0 0 64 64" aria-hidden="true" class="monaz-owl-mark">
  <path d="M13 27 17 11l13 9 4-1 14-8 3 17c5 6 7 12 5 19-3 10-12 15-24 15S10 52 7 42c-2-6 0-11 6-15Z" fill="#e8c16b" stroke="#f5d98c" stroke-width="2.2" stroke-linejoin="round"/>
  <path d="M13 27 18 13l12 9M51 27 46 13 34 22" fill="none" stroke="#a77932" stroke-width="2" stroke-linecap="round"/>
  <path d="M10 34c-5-2-7 1-7 7v7c0 5 3 8 8 8h5V34Zm44 0c5-2 7 1 7 7v7c0 5-3 8-8 8h-5V34Z" fill="#203b68" stroke="#f2c65f" stroke-width="2"/>
  <path d="M16 37c4-9 12-10 16-3 5-7 14-6 17 3 2 8-3 14-10 14-4 0-6-2-7-4-2 2-4 4-8 4-7 0-11-6-8-14Z" fill="#fff4d7" stroke="#835a2a" stroke-width="1.6"/>
  <circle cx="25" cy="42" r="5.5" fill="#19345b"/><circle cx="40" cy="42" r="5.5" fill="#19345b"/>
  <circle cx="26.5" cy="40.5" r="1.8" fill="#fff"/><circle cx="41.5" cy="40.5" r="1.8" fill="#fff"/>
  <path d="m32 47-4 4h8Z" fill="#e9a93f"/>
  <path d="M8 28c2-12 10-19 24-19s22 7 24 19M7 43v5c0 5 4 9 9 9h2" fill="none" stroke="#f2c65f" stroke-width="3.5" stroke-linecap="round"/>
  <path d="M55 43v5c0 5-4 9-9 9h-5" fill="none" stroke="#f2c65f" stroke-width="3.5" stroke-linecap="round"/>
  <path d="M43 56c-1 5-5 7-11 7" fill="none" stroke="#f2c65f" stroke-width="2.8" stroke-linecap="round"/>
  <circle cx="31" cy="63" r="2" fill="#f2c65f"/>
</svg>`;
  const escapeHtml=value=>String(value).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const historyKey='amg_monaz_history_'+String(user.id)+'_'+String(token).slice(-16);
  let conversation=[];
  try{const saved=JSON.parse(sessionStorage.getItem(historyKey)||'[]');if(Array.isArray(saved))conversation=saved.filter(item=>item&&['user','bot'].includes(item.who)&&typeof item.text==='string');}catch{}
  const style=document.createElement('style');
  style.textContent=`
    #monazWidget{position:fixed;right:17px;bottom:148px;z-index:1250;font-family:Inter,Arial,sans-serif;touch-action:manipulation}
    #monazLauncher{width:50px;height:50px;padding:3px;border:1px solid rgba(245,207,112,.78);border-radius:17px;background:linear-gradient(145deg,#17396c,#081b3c);color:#f5d98c;box-shadow:0 8px 24px rgba(0,0,0,.35),inset 0 1px rgba(255,255,255,.16);cursor:grab;display:grid;place-items:center;touch-action:none;user-select:none;-webkit-user-select:none;transition:transform .18s,border-color .18s}
    #monazLauncher:hover{transform:translateY(-2px);border-color:#ffe39a}
    #monazLauncher.dragging{cursor:grabbing;transition:none}
    .monaz-owl-mark{width:100%;height:100%;display:block}
    #monazPanel{display:none;position:absolute;right:0;bottom:62px;width:min(390px,calc(100vw - 22px));height:min(540px,68dvh);min-height:360px;background:linear-gradient(165deg,#11284d,#09172f 66%);color:#f7f9ff;border:1px solid rgba(157,190,229,.25);border-radius:23px;box-shadow:0 22px 65px rgba(0,0,0,.48);overflow:hidden;flex-direction:column}
    #monazPanel.open{display:flex}
    .monaz-head{min-height:75px;padding:13px 15px;background:linear-gradient(120deg,#173b72,#0b1e3e);border-bottom:1px solid rgba(255,255,255,.08);display:flex;align-items:center;gap:11px}
    .monaz-avatar{width:47px;height:47px;flex:0 0 47px;padding:3px;border-radius:15px;background:linear-gradient(145deg,#edc35b,#bb8737);box-shadow:inset 0 1px rgba(255,255,255,.55)}
    .monaz-head strong{display:block;font-size:15px;letter-spacing:.06em}.monaz-head small{display:block;margin-top:3px;color:#b8cbe5;font-size:11px}
    .monaz-mode{margin-left:7px;padding:5px 8px;border-radius:20px;border:1px solid rgba(145,218,198,.2);background:rgba(79,190,160,.08);color:#91e0c8;font-size:9px;font-weight:750;white-space:nowrap}
    #monazClose{margin-left:auto;background:transparent;color:#eaf1ff;border:0;font-size:24px;cursor:pointer;width:34px;height:34px;border-radius:9px}
    #monazMessages{padding:14px;overflow:auto;flex:1;display:flex;flex-direction:column;gap:10px;overscroll-behavior:contain}
    .monaz-msg{padding:11px 13px;border-radius:15px;max-width:89%;white-space:pre-wrap;line-height:1.5;font-size:13px;overflow-wrap:anywhere}
    .monaz-msg.bot{background:#192f51;align-self:flex-start;border:1px solid rgba(172,199,235,.1);color:#f4f7ff}
    .monaz-msg.user{background:linear-gradient(120deg,#f0c24e,#dca72c);color:#122342;align-self:flex-end;font-weight:600}
    .monaz-notice{margin:0 12px 9px;padding:9px 11px;border-radius:11px;background:rgba(234,179,8,.09);border:1px solid rgba(234,179,8,.18);color:#e9d69b;font-size:10px;line-height:1.45}
    .monaz-suggestions{display:flex;gap:6px;flex-wrap:wrap;padding:0 12px 10px}
    .monaz-suggestions button{border:1px solid #385579;background:#142a4b;color:#dce8fb;border-radius:17px;padding:7px 10px;font-size:10px;cursor:pointer}
    .monaz-compose{display:flex;gap:8px;padding:10px;border-top:1px solid rgba(193,214,243,.12);background:rgba(5,16,35,.45)}
    #monazInput{min-width:0;flex:1;border:1px solid #344e72;border-radius:15px;background:#0b1b36;color:white;padding:12px;font-size:13px;outline:none}
    #monazInput:focus{border-color:#e9bd4f;box-shadow:0 0 0 3px rgba(233,189,79,.1)}
    #monazSend{border:0;border-radius:14px;width:46px;background:linear-gradient(135deg,#f1c44c,#dca42b);color:#122341;font-size:19px;cursor:pointer}
    #monazSend:disabled{opacity:.55;cursor:wait}
    @media(max-width:480px){#monazWidget{right:13px;bottom:145px}#monazPanel{position:fixed;right:10px;bottom:205px;width:calc(100vw - 20px);height:min(66dvh,540px);min-height:330px}}
    @media(prefers-reduced-motion:reduce){#monazLauncher{transition:none}}
  `;
  document.head.appendChild(style);

  const widget=document.createElement('div');widget.id='monazWidget';
  widget.innerHTML=`<section id="monazPanel" role="dialog" aria-label="Chat with MONAZ" aria-modal="false">
    <header class="monaz-head"><div class="monaz-avatar">${owl}</div><div><strong>MONAZ</strong><small>Your AMG assistant</small></div><span class="monaz-mode" id="monazMode">AI assistant</span><button id="monazClose" aria-label="Close chat">×</button></header>
    <div id="monazMessages" aria-live="polite"></div>
    <div class="monaz-suggestions"><button data-prompt="Check my recent orders">My orders</button><button data-prompt="What is my wallet balance?">Wallet balance</button><button data-prompt="How can I contact support?">Contact support</button></div>
    <form class="monaz-compose" id="monazForm"><input id="monazInput" maxlength="1200" placeholder="Ask MONAZ anything…" autocomplete="off" required><button id="monazSend" aria-label="Send message">➤</button></form>
  </section><button id="monazLauncher" aria-label="Open MONAZ assistant" title="Drag to move · Tap to chat">${owl}</button>`;
  document.body.appendChild(widget);

  const panel=widget.querySelector('#monazPanel'),messages=widget.querySelector('#monazMessages'),input=widget.querySelector('#monazInput'),send=widget.querySelector('#monazSend'),launcher=widget.querySelector('#monazLauncher'),mode=widget.querySelector('#monazMode');
  function persist(){try{sessionStorage.setItem(historyKey,JSON.stringify(conversation.slice(-250)));}catch{}}
  function add(text,who,save=true){const el=document.createElement('div');el.className='monaz-msg '+who;el.textContent=text;messages.appendChild(el);messages.scrollTop=messages.scrollHeight;if(save){conversation.push({text:String(text),who,at:Date.now()});persist();}}
  if(conversation.length){conversation.forEach(item=>add(item.text,item.who,false));}
  else add('Hello '+(user.fullName||user.full_name||'there')+'! I’m MONAZ. I can help with your wallet, recent orders and AMG services. What can I help you with?', 'bot');
  function open(){panel.classList.add('open');launcher.setAttribute('aria-expanded','true');input.focus();}
  function close(){panel.classList.remove('open');launcher.setAttribute('aria-expanded','false');}
  launcher.setAttribute('aria-expanded','false');
  launcher.addEventListener('click',()=>{if(!launcher.dataset.dragged)panel.classList.toggle('open');launcher.setAttribute('aria-expanded',String(panel.classList.contains('open')));});
  widget.querySelector('#monazClose').addEventListener('click',close);
  widget.querySelectorAll('[data-prompt]').forEach(b=>b.addEventListener('click',()=>{input.value=b.dataset.prompt;widget.querySelector('#monazForm').requestSubmit();}));

  // Pointer-based drag works with both touch and mouse without treating a drag as a tap.
  let drag=null,dragged=false;
  try{
    const saved=JSON.parse(localStorage.getItem('amg_monaz_position')||'null');
    if(saved&&Number.isFinite(saved.left)&&Number.isFinite(saved.top)){
      launcher.style.position='fixed';launcher.style.left=saved.left+'px';launcher.style.top=saved.top+'px';launcher.style.right='auto';launcher.style.bottom='auto';
      widget.style.right='auto';widget.style.bottom='auto';
    }
  }catch{}
  launcher.addEventListener('pointerdown',e=>{
    if(e.pointerType==='mouse'&&e.button!==0)return;
    const r=launcher.getBoundingClientRect();drag={x:e.clientX,y:e.clientY,left:r.left,top:r.top,moved:false};
    launcher.setPointerCapture?.(e.pointerId);
  });
  launcher.addEventListener('pointermove',e=>{
    if(!drag)return;
    const dx=e.clientX-drag.x,dy=e.clientY-drag.y;
    if(Math.abs(dx)>5||Math.abs(dy)>5)drag.moved=true;
    if(!drag.moved)return;
    const left=Math.max(6,Math.min(window.innerWidth-launcher.offsetWidth-6,drag.left+dx));
    const top=Math.max(6,Math.min(window.innerHeight-launcher.offsetHeight-6,drag.top+dy));
    widget.style.right='auto';widget.style.bottom='auto';launcher.style.position='fixed';launcher.style.left=left+'px';launcher.style.top=top+'px';launcher.style.right='auto';launcher.style.bottom='auto';
    e.preventDefault();
  });
  function endDrag(){
    if(!drag)return;
    dragged=drag.moved;launcher.dataset.dragged=dragged?'true':'';
    if(dragged){const r=launcher.getBoundingClientRect();try{localStorage.setItem('amg_monaz_position',JSON.stringify({left:r.left,top:r.top}));}catch{}}
    drag=null;if(dragged)setTimeout(()=>{dragged=false;launcher.dataset.dragged='';},350);
  }
  launcher.addEventListener('pointerup',endDrag);launcher.addEventListener('pointercancel',endDrag);
  window.addEventListener('resize',()=>{
    if(!launcher.style.left)return;
    const r=launcher.getBoundingClientRect();
    const left=Math.max(6,Math.min(window.innerWidth-launcher.offsetWidth-6,r.left));
    const top=Math.max(6,Math.min(window.innerHeight-launcher.offsetHeight-6,r.top));
    launcher.style.left=left+'px';launcher.style.top=top+'px';
    try{localStorage.setItem('amg_monaz_position',JSON.stringify({left,top}));}catch{}
  });

  widget.querySelector('#monazForm').addEventListener('submit',async e=>{
    e.preventDefault();const message=input.value.trim();if(!message)return;
    add(message,'user');input.value='';send.disabled=true;send.textContent='…';
    const pending=document.createElement('div');pending.className='monaz-msg bot';pending.textContent='MONAZ is thinking…';messages.appendChild(pending);messages.scrollTop=messages.scrollHeight;
    try{
      const response=await fetch('https://amg-app-1.onrender.com/api/monaz/chat',{method:'POST',headers:{'Content-Type':'application/json','Authorization':'Bearer '+token},body:JSON.stringify({message,history:conversation.slice(0,-1).slice(-16)})});
      const data=await response.json().catch(()=>({}));
      pending.remove();
      if(!response.ok)throw new Error(data.message||'Please try again.');
      mode.textContent=data.mode==='guided'?'Guided help':'AI assistant';
      if(data.notice&&!widget.querySelector('.monaz-notice')){const notice=document.createElement('div');notice.className='monaz-notice';notice.textContent=data.notice;panel.insertBefore(notice,widget.querySelector('.monaz-suggestions'));}
      add(data.reply||'I could not prepare a reply. Please try again.','bot');
    }catch(error){
      pending.remove();
      add(error.message||'MONAZ is temporarily unavailable. Please contact AMG support.','bot');
    }finally{send.disabled=false;send.textContent='➤';input.focus();}
  });
})();