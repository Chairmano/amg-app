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
  const API_ROOT='https://amg-app-1.onrender.com/api/monaz';
  let conversation=[];
  let persistQueue=Promise.resolve();
  const style=document.createElement('style');
  style.textContent=`
    #monazWidget{position:fixed;left:16px;top:auto;right:auto;bottom:calc(var(--amg-floating-controls-bottom,24px) + 60px);z-index:1250;font-family:Inter,Arial,sans-serif;touch-action:manipulation}
    #monazLauncher{position:relative;z-index:2;width:48px;height:48px;padding:3px;border:1px solid rgba(245,207,112,.9);border-radius:17px;background:linear-gradient(145deg,#17396c,#081b3c);color:#f5d98c;box-shadow:0 0 0 1px rgba(245,207,112,.12),0 0 15px rgba(245,207,112,.38),0 0 28px rgba(77,157,236,.22),inset 0 1px rgba(255,255,255,.16);animation:monazLauncherGlow 2.8s ease-in-out infinite;cursor:grab;display:grid;place-items:center;touch-action:none;user-select:none;-webkit-user-select:none;transition:transform .18s,border-color .18s}
    #monazLauncher::before{content:'';position:absolute;inset:-5px;border:1.5px solid rgba(245,207,112,.7);border-radius:21px;pointer-events:none;animation:monazLauncherPulse 2.45s ease-out infinite}
    @keyframes monazLauncherPulse{0%{transform:scale(.9);opacity:.75}100%{transform:scale(1.52);opacity:0}}
    #monazLauncher:hover{transform:translateY(-2px);border-color:#ffe39a}
    @keyframes monazLauncherGlow{0%,100%{box-shadow:0 0 0 1px rgba(245,207,112,.12),0 0 12px rgba(245,207,112,.28),0 0 23px rgba(77,157,236,.16),inset 0 1px rgba(255,255,255,.16)}50%{box-shadow:0 0 0 2px rgba(245,207,112,.2),0 0 21px rgba(245,207,112,.52),0 0 36px rgba(77,157,236,.28),inset 0 1px rgba(255,255,255,.2)}}
    #monazNudge{position:fixed;z-index:1249;max-width:min(190px,calc(100vw - 90px));padding:9px 11px;border:1px solid rgba(238,198,103,.38);border-radius:13px;background:linear-gradient(145deg,#18365f,#0b1d38);color:#f7f9ff;box-shadow:0 8px 25px rgba(0,0,0,.28),0 0 18px rgba(230,187,86,.15);font:11px/1.4 Inter,Arial,sans-serif;pointer-events:none;opacity:1;transition:opacity .3s ease}
    #monazNudge strong{display:block;color:#f5d98c;font-size:11px;letter-spacing:.04em}
    #monazNudge span{display:block;margin-top:2px;color:#d2deef;font-size:10px}
    #monazNudge.hide{opacity:0}
    #monazNudge:after{content:'';position:absolute;top:16px;width:9px;height:12px;background:#102849}
    #monazNudge[data-side="left"]:after{right:-8px;clip-path:polygon(0 0,100% 50%,0 100%);border-right:1px solid rgba(238,198,103,.38)}
    #monazNudge[data-side="right"]:after{left:-8px;clip-path:polygon(100% 0,0 50%,100% 100%);border-left:1px solid rgba(238,198,103,.38)}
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
    .monaz-thinking{display:flex;align-items:center;gap:9px;min-width:185px;color:#dbe8f8!important}
    .monaz-thinking-label{font-size:12px}
    .monaz-thinking-dots{display:inline-flex;align-items:center;gap:4px;flex:0 0 auto}
    .monaz-thinking-dots i{width:5px;height:5px;border-radius:50%;background:#91e0c8;animation:monazThinkingDot 1s ease-in-out infinite}
    .monaz-thinking-dots i:nth-child(2){animation-delay:.14s}.monaz-thinking-dots i:nth-child(3){animation-delay:.28s}
    @keyframes monazThinkingDot{0%,60%,100%{opacity:.35;transform:translateY(0)}30%{opacity:1;transform:translateY(-4px)}}
    .monaz-msg.user{background:linear-gradient(120deg,#f0c24e,#dca72c);color:#122342;align-self:flex-end;font-weight:600}
    .monaz-notice{margin:0 12px 9px;padding:9px 11px;border-radius:11px;background:rgba(234,179,8,.09);border:1px solid rgba(234,179,8,.18);color:#e9d69b;font-size:10px;line-height:1.45}
    .monaz-suggestions{display:flex;gap:6px;flex-wrap:wrap;padding:0 12px 10px}
    .monaz-suggestions button{border:1px solid #385579;background:#142a4b;color:#dce8fb;border-radius:17px;padding:7px 10px;font-size:10px;cursor:pointer}
    .monaz-compose{display:flex;gap:8px;padding:10px;border-top:1px solid rgba(193,214,243,.12);background:rgba(5,16,35,.45)}
    #monazInput{min-width:0;flex:1;border:1px solid #344e72;border-radius:15px;background:#0b1b36;color:white;padding:12px;font-size:13px;outline:none}
    #monazInput:focus{border-color:#e9bd4f;box-shadow:0 0 0 3px rgba(233,189,79,.1)}
    #monazSend{border:0;border-radius:14px;width:46px;background:linear-gradient(135deg,#f1c44c,#dca42b);color:#122341;font-size:19px;cursor:pointer}
    #monazSend:disabled{opacity:.55;cursor:wait}
    @media(max-width:480px){#monazWidget{right:auto}#monazPanel{position:fixed;right:10px;bottom:calc(var(--amg-floating-controls-bottom,24px) + 124px);width:calc(100vw - 20px);height:min(66dvh,540px);min-height:min(330px,calc(100dvh - 190px))}}
    @media(prefers-reduced-motion:reduce){#monazLauncher{transition:none;animation:none}#monazLauncher::before,.monaz-thinking-dots i{animation:none}}
  `;

  style.textContent+=`
    .monaz-complaint{margin:0 12px 10px;padding:13px;border:1px solid rgba(238,198,103,.28);border-radius:15px;background:linear-gradient(145deg,#142d50,#0b1c37)}
    .monaz-complaint strong{display:block;color:#f6d47e;font-size:12px;margin-bottom:8px}
    .monaz-complaint label{display:block;margin-top:9px;color:#bfd0e7;font-size:10px;font-weight:700}
    .monaz-complaint input,.monaz-complaint textarea,.monaz-complaint select{display:block;width:100%;margin-top:5px;padding:10px;border:1px solid #385579;border-radius:10px;background:#081a33;color:#f7f9ff;font:12px Inter,Arial,sans-serif}
    .monaz-complaint textarea{min-height:86px;resize:vertical}
    .monaz-complaint button{width:100%;margin-top:11px;padding:11px;border:0;border-radius:11px;background:linear-gradient(110deg,#f0c04c,#f7d77d);color:#10213d;font-size:11px;font-weight:850}
    .monaz-complaint .complaint-result{margin-top:8px;color:#a9e8d5;font-size:10px;line-height:1.5}
  `;
  document.head.appendChild(style);

  const widget=document.createElement('div');widget.id='monazWidget';
  widget.innerHTML=`<section id="monazPanel" role="dialog" aria-label="Chat with MONAZ" aria-modal="false">
    <header class="monaz-head"><div class="monaz-avatar">${owl}</div><div><strong>MONAZ</strong><small>Your AMG assistant</small></div><span class="monaz-mode" id="monazMode">AI assistant</span><button id="monazClose" aria-label="Close chat">×</button></header>
    <div id="monazMessages" aria-live="polite"></div>
    <div class="monaz-suggestions"><button data-prompt="Check my recent orders">My orders</button><button data-prompt="What is my wallet balance?">Wallet balance</button><button data-prompt="How can I contact support?">Contact support</button></div>
    <form class="monaz-compose" id="monazForm"><input id="monazInput" maxlength="1200" placeholder="Ask MONAZ anything…" autocomplete="off" required><button id="monazSend" aria-label="Send message">➤</button></form>
  </section><button id="monazLauncher" aria-label="Open MONAZ assistant" title="Tap to chat">${owl}</button>`;
  document.body.appendChild(widget);
  const nudge=document.createElement('div');nudge.id='monazNudge';nudge.innerHTML='<strong>MONAZ · Your AI assistant</strong><span>Tap the owl to ask about orders, wallet or AMG services.</span>';document.body.appendChild(nudge);

  const panel=widget.querySelector('#monazPanel'),messages=widget.querySelector('#monazMessages'),input=widget.querySelector('#monazInput'),send=widget.querySelector('#monazSend'),launcher=widget.querySelector('#monazLauncher'),mode=widget.querySelector('#monazMode');
  const MONAZ_POSITION_KEY='amg_floating_monaz_v1';
  let monazDrag=null;
  const clampPosition=(value,min,max)=>Math.max(min,Math.min(max,value));
  function floatingBottomOffset(){
    const navigation=document.querySelector('.mobile-nav,.mobile-bottom-nav,.admin-bottom-nav');
    if(navigation&&getComputedStyle(navigation).display!=='none'){
      const height=navigation.getBoundingClientRect().height;
      if(height>0)return Math.ceil(height)+12;
    }
    const value=parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--amg-floating-controls-bottom'));
    return Number.isFinite(value)?value:24;
  }
  function readMonazPosition(){
    try{
      const value=JSON.parse(localStorage.getItem(MONAZ_POSITION_KEY)||'null');
      if(value&&Number.isFinite(value.x)&&Number.isFinite(value.y))return value;
    }catch(error){}
    return null;
  }
  function saveMonazPosition(){
    const maxX=Math.max(0,window.innerWidth-launcher.offsetWidth);
    const maxY=Math.max(0,window.innerHeight-launcher.offsetHeight);
    const rect=launcher.getBoundingClientRect();
    try{
      localStorage.setItem(MONAZ_POSITION_KEY,JSON.stringify({
        x:maxX?clampPosition(rect.left/maxX,0,1):0,
        y:maxY?clampPosition(rect.top/maxY,0,1):0
      }));
    }catch(error){}
  }
  function restoreMonazPosition(){
    const maxX=Math.max(0,window.innerWidth-48);
    const maxY=Math.max(0,window.innerHeight-48);
    const saved=readMonazPosition();
    const left=saved?saved.x*maxX:16;
    const top=saved?saved.y*maxY:window.innerHeight-floatingBottomOffset()-48-62;
    widget.style.left=clampPosition(left,8,maxX-8)+'px';
    widget.style.top=clampPosition(top,8,maxY-8)+'px';
    widget.style.right='auto';
    widget.style.bottom='auto';
  }
  function positionMonazPanel(){
    if(!panel.classList.contains('open'))return;
    const rect=launcher.getBoundingClientRect();
    const width=Math.max(250,Math.min(390,window.innerWidth-20));
    const height=Math.max(260,Math.min(540,window.innerHeight-20,window.innerHeight*.68));
    const left=clampPosition(rect.left,10,Math.max(10,window.innerWidth-width-10));
    const top=clampPosition(rect.top-height-12,10,Math.max(10,window.innerHeight-height-10));
    panel.style.position='fixed';
    panel.style.left=left+'px';
    panel.style.right='auto';
    panel.style.top=top+'px';
    panel.style.bottom='auto';
    panel.style.width=width+'px';
    panel.style.height=height+'px';
    panel.style.minHeight=Math.min(330,height)+'px';
  }
  
  function persist(item){
    if(!item)return;
    const snapshot={who:item.who,text:String(item.text).slice(0,8000),at:item.at};
    persistQueue=persistQueue.catch(()=>{}).then(async()=>{
      const response=await fetch(API_ROOT+'/history',{method:'POST',headers:{'Content-Type':'application/json','Authorization':'Bearer '+token},body:JSON.stringify({message:snapshot}),signal:AbortSignal.timeout(8000)});
      if(!response.ok)throw new Error('MONAZ history save failed');
    }).catch(error=>console.warn(error.message||'MONAZ history save failed'));
    return persistQueue;
  }
  function add(text,who,save=true){
    const el=document.createElement('div');el.className='monaz-msg '+who;el.textContent=text;messages.appendChild(el);messages.scrollTop=messages.scrollHeight;
    if(save){const item={text:String(text),who,at:Date.now()};conversation.push(item);return persist(item);}
    return Promise.resolve();
  }
  const historyReady=(async()=>{
    try{
      const response=await fetch(API_ROOT+'/history',{headers:{'Authorization':'Bearer '+token},cache:'no-store',signal:AbortSignal.timeout(12000)});
      if(!response.ok)throw new Error('Conversation history is unavailable.');
      const data=await response.json();
      conversation=Array.isArray(data.messages)?data.messages.filter(item=>item&&['user','bot'].includes(item.who)&&typeof item.text==='string'):[];
    }catch(error){console.warn(error.message||'MONAZ history could not be loaded');}
    if(conversation.length)conversation.forEach(item=>add(item.text,item.who,false));
    else add('Hello '+(user.fullName||user.full_name||'there')+'! I’m MONAZ. I can help with your wallet, recent orders and AMG services. What can I help you with?','bot',false);
  })();
  function open(){panel.classList.add('open');positionMonazPanel();launcher.setAttribute('aria-expanded','true');input.focus();}
  function close(){panel.classList.remove('open');launcher.setAttribute('aria-expanded','false');}
  window.AMGMonaz={
    open,
    ask:async message=>{
      const prompt=String(message||'').trim();
      if(!prompt)return;
      await historyReady;
      open();
      input.value=prompt.slice(0,1200);
      widget.querySelector('#monazForm').requestSubmit();
    }
  };
  launcher.setAttribute('aria-expanded','false');
  launcher.addEventListener('click',()=>{if(!launcher.dataset.dragged)panel.classList.toggle('open');launcher.setAttribute('aria-expanded',String(panel.classList.contains('open')));});
  widget.querySelector('#monazClose').addEventListener('click',close);
  widget.querySelectorAll('[data-prompt]').forEach(b=>b.addEventListener('click',()=>{input.value=b.dataset.prompt;widget.querySelector('#monazForm').requestSubmit();}));

  const updateNudge=()=>{
    const r=launcher.getBoundingClientRect(),width=Math.min(190,window.innerWidth-90);
    const leftOfLauncher=r.left>width+18;
    const left=leftOfLauncher?r.left-width-9:Math.min(window.innerWidth-width-8,r.right+9);
    nudge.dataset.side=leftOfLauncher?'left':'right';
    nudge.style.left=Math.max(8,left)+'px';
    nudge.style.top=Math.max(8,Math.min(window.innerHeight-58,r.top+2))+'px';
  };

  restoreMonazPosition();
  updateNudge();
  launcher.setAttribute('title','Drag to move · Tap to chat');
  launcher.addEventListener('pointerdown',event=>{
    if(event.pointerType==='mouse'&&event.button!==0)return;
    const rect=launcher.getBoundingClientRect();
    monazDrag={id:event.pointerId,x:event.clientX,y:event.clientY,left:rect.left,top:rect.top,moved:false};
    try{launcher.setPointerCapture(event.pointerId)}catch(error){}
  });
  launcher.addEventListener('pointermove',event=>{
    if(!monazDrag||event.pointerId!==monazDrag.id)return;
    const dx=event.clientX-monazDrag.x,dy=event.clientY-monazDrag.y;
    if(!monazDrag.moved&&Math.hypot(dx,dy)<7)return;
    monazDrag.moved=true;
    event.preventDefault();
    const maxX=Math.max(0,window.innerWidth-launcher.offsetWidth);
    const maxY=Math.max(0,window.innerHeight-launcher.offsetHeight);
    widget.style.left=clampPosition(monazDrag.left+dx,8,maxX-8)+'px';
    widget.style.top=clampPosition(monazDrag.top+dy,8,maxY-8)+'px';
    widget.style.right='auto';widget.style.bottom='auto';
    updateNudge();positionMonazPanel();
  });
  function finishMonazDrag(event){
    if(!monazDrag||event.pointerId!==monazDrag.id)return;
    const moved=monazDrag.moved;monazDrag=null;
    launcher.classList.remove('dragging');
    if(moved){
      saveMonazPosition();
      launcher.dataset.dragged='true';
      window.setTimeout(()=>{delete launcher.dataset.dragged},450);
      updateNudge();positionMonazPanel();
    }
  }
  launcher.addEventListener('pointerup',finishMonazDrag);
  launcher.addEventListener('pointercancel',finishMonazDrag);
  launcher.addEventListener('pointermove',()=>{if(monazDrag?.moved)launcher.classList.add('dragging')});
  window.addEventListener('resize',()=>{
    restoreMonazPosition();updateNudge();positionMonazPanel();
  },{passive:true});
  window.setTimeout(()=>nudge.classList.add('hide'),7000);
  

  const apiBase=API_ROOT.endsWith('/monaz')?API_ROOT.slice(0,-6):API_ROOT;
  function showComplaintForm(originalMessage){
    const wrap=document.createElement('section');wrap.className='monaz-complaint';
    wrap.innerHTML='<strong>Send a complaint to AMG Admin</strong>'+
      '<form id="monazComplaintForm">'+
      '<label>Complaint category<select name="category"><option value="other">Other</option><option value="delivery">Order delivery</option><option value="payment">Payment or refund</option><option value="service">Service issue</option><option value="account">Account or wallet</option></select></label>'+
      '<label>Subject<input name="subject" maxlength="140" required value="Customer complaint"></label>'+
      '<label>What happened?<textarea name="details" maxlength="5000" required></textarea></label>'+
      '<label>Order reference (optional)<input name="reference" maxlength="150" placeholder="Enter your AMG reference"></label>'+
      '<button type="submit">Send complaint to AMG Admin</button>'+
      '<p class="complaint-result" role="status" aria-live="polite">Review your details before sending. It is only submitted when you tap the button.</p></form>';
    wrap.querySelector('[name="details"]').value=originalMessage;
    wrap.querySelector('form').addEventListener('submit',async event=>{
      event.preventDefault();const form=event.currentTarget,button=form.querySelector('button'),result=form.querySelector('.complaint-result');
      const payload={category:form.category.value,subject:form.subject.value.trim(),details:form.details.value.trim(),reference:form.reference.value.trim()};
      if(payload.details.length<8){result.textContent='Please add a little more detail so the admin team can investigate.';return;}
      button.disabled=true;button.textContent='Sending complaint…';result.textContent='Submitting securely…';
      try{
        const response=await fetch(apiBase+'/complaints',{method:'POST',headers:{'Content-Type':'application/json','Authorization':'Bearer '+token},body:JSON.stringify(payload),signal:AbortSignal.timeout(12000)});
        const data=await response.json().catch(()=>({}));
        if(!response.ok)throw new Error(data.message||'The complaint could not be submitted.');
        const complaint=data.complaint||{},success=document.createElement('p'),heading=document.createElement('strong');
        heading.textContent='Complaint sent to AMG Admin';
        success.className='complaint-result';success.textContent='Your complaint has been recorded. Reference: '+(complaint.id||'submitted')+'. The admin team can review it in the Customer Complaints inbox.';
        wrap.replaceChildren(heading,success);
        await add('Your complaint has been sent to AMG Admin. Complaint reference: '+(complaint.id||'submitted')+'.','bot');
      }catch(error){result.textContent=error.message||'The complaint could not be submitted.';button.disabled=false;button.textContent='Try again';}
    });
    messages.appendChild(wrap);messages.scrollTop=messages.scrollHeight;
  }
  async function checkMyComplaints(){
    const response=await fetch(apiBase+'/complaints/mine',{headers:{'Authorization':'Bearer '+token},cache:'no-store',signal:AbortSignal.timeout(12000)});
    const body=await response.json().catch(()=>({}));
    if(!response.ok)throw new Error(body.message||'Your complaint history could not be checked.');
    const items=Array.isArray(body.complaints)?body.complaints:[];
    if(!items.length)return 'I cannot see a complaint submitted from this AMG account yet. You can tell me what happened and use the complaint form to send it to the admin team.';
    const latest=items[0],status=String(latest.status||'open').replace(/_/g,' ');
    return 'Your latest complaint ('+latest.id+') about "'+latest.subject+'" is currently '+status+'.'+(latest.admin_note?' Admin update: '+latest.admin_note:' The admin team has not added an update note yet.');
  }
  async function checkLatestOrderStatus(message){
    const refMatch=String(message||'').match(/(?:^|[^A-Za-z0-9])(?:reference|ref|order)[^A-Za-z0-9]+([A-Za-z0-9][A-Za-z0-9_-]{7,})/i);
    const trimmed=String(message||'').trim();
    const explicitReference=refMatch?.[1]||( /^[A-Za-z0-9_-]{8,}$/.test(trimmed)?trimmed:'');
    if(explicitReference){
      try{
        const trackResponse=await fetch(apiBase+'/paystack/track/account?reference='+encodeURIComponent(explicitReference),{
          headers:{'Authorization':'Bearer '+token},cache:'no-store',signal:AbortSignal.timeout(12000)
        });
        const trackData=await trackResponse.json().catch(()=>({}));
        const quickOrder=Array.isArray(trackData.orders)?trackData.orders[0]:null;
        if(trackResponse.ok&&quickOrder){
          const when=quickOrder.purchaseDate?new Date(quickOrder.purchaseDate).toLocaleString('en-GB'):'time unavailable';
          const state=String(quickOrder.deliveryStatus||'processing').replace(/_/g,' ');
          return 'I checked your Quick Purchase order '+quickOrder.reference+' ('+quickOrder.product+'), placed '+when+'. The latest recorded delivery status is '+state+'.'+(quickOrder.statusRefreshNote?' '+quickOrder.statusRefreshNote:'')+' This status check does not provide a verified delivery ETA.';
        }
      }catch(error){
        console.warn('MONAZ Quick Purchase tracking check:',error.message);
      }
    }
    const response=await fetch(apiBase+'/transactions/me?limit=20',{headers:{'Authorization':'Bearer '+token},cache:'no-store',signal:AbortSignal.timeout(12000)});
    const body=await response.json().catch(()=>({}));
    if(!response.ok)throw new Error(body.message||'Your transactions could not be checked.');
    const transactions=Array.isArray(body.transactions)?body.transactions:[];
    if(!transactions.length)return 'I cannot see an order on your AMG account yet. After placing an order, share its AMG reference and I can check the recorded status. AMG does not currently publish a guaranteed delivery time because processing depends on service and network conditions.';
    const matchingOrder=explicitReference?transactions.find(item=>String(item.reference||'').toLowerCase()===explicitReference.toLowerCase()):null;
    if(explicitReference&&!matchingOrder)return 'I could not find that reference on this AMG account. Please double-check the reference in your transaction receipt.';
    const pendingOrders=transactions.filter(item=>['pending','processing','initiated'].includes(String(item.status||'').toLowerCase()));
    const newOrderQuestion=/new order|before i order|if i (?:place|buy|make)|about to order|planning to order/i.test(message);
    if(newOrderQuestion&&!pendingOrders.length&&!explicitReference)return 'AMG does not currently publish a verified standard delivery ETA. Delivery time depends on the service and network conditions. Once an order is submitted, I can check its live status using the AMG reference, but I will not invent a guaranteed time.';
    let selected=matchingOrder||pendingOrders[0]||transactions[0];
    if(!selected.reference)return 'I can see recent AMG activity, but it does not have a customer order reference I can refresh. Please open Transactions and share the AMG reference for the order you mean.';
    let result=await fetch(apiBase+'/transactions/'+encodeURIComponent(selected.reference)+'/status',{headers:{'Authorization':'Bearer '+token},cache:'no-store',signal:AbortSignal.timeout(12000)});
    let update=await result.json().catch(()=>({}));
    const type=String(selected.type||'').toLowerCase(),title=String(selected.title||'').toLowerCase();
    const isQuick=type.includes('quick')||title.includes('quick purchase');
    if((!result.ok||String(update.message||'').toLowerCase().includes('automatic status refresh is currently available'))&&isQuick){
      result=await fetch(apiBase+'/paystack/verify/'+encodeURIComponent(selected.reference),{headers:{'Authorization':'Bearer '+token},cache:'no-store',signal:AbortSignal.timeout(12000)});
      update=await result.json().catch(()=>({}));
    }
    if(!result.ok||update.success===false)throw new Error(update.message||'The order status could not be refreshed just now.');
    const status=String(update.deliveryStatus||update.status||selected.status||'unknown').toLowerCase();
    const placed=selected.createdAt||selected.created_at,placedText=placed?new Date(placed).toLocaleString('en-GB'):'time unavailable';
    let explanation='The order is currently '+status.replace(/_/g,' ')+'.';
    if(['delivered','success','completed'].includes(status))explanation='The latest status confirms that this order has been delivered.';
    else if(['refunded','failed','cancelled'].includes(status))explanation='The latest status shows that this order was not completed. '+String(update.message||'Please check your wallet and transaction record for the refund update.');
    else explanation='The latest status is still processing. Please do not submit the same order again while it is processing.';
    return 'I checked order '+selected.reference+', placed '+placedText+'. '+explanation+' The current tracker returns order status, not a verified delivery ETA, so I cannot promise an exact number of minutes or hours.';
  }

  widget.querySelector('#monazForm').addEventListener('submit',async e=>{
    e.preventDefault();
    if(send.disabled)return;
    const message=input.value.trim();
    if(!message)return;
    input.value='';
    send.disabled=true;
    send.textContent='…';

    const pending=document.createElement('div');
    pending.className='monaz-msg bot monaz-thinking';
    pending.setAttribute('role','status');
    pending.setAttribute('aria-live','polite');
    pending.innerHTML='<span class="monaz-thinking-label">MONAZ is reading your message…</span><span class="monaz-thinking-dots" aria-hidden="true"><i></i><i></i><i></i></span>';
    messages.appendChild(pending);
    messages.scrollTop=messages.scrollHeight;

    let progressSteps=['Opening your conversation…','Preparing your request…'];
    let progressIndex=0;
    const setProgress=label=>{
      const node=pending.querySelector('.monaz-thinking-label');
      if(node)node.textContent=label;
      messages.scrollTop=messages.scrollHeight;
    };
    const setProgressSteps=steps=>{
      progressSteps=steps;
      progressIndex=0;
      setProgress(progressSteps[0]);
    };
    const progressTimer=window.setInterval(()=>{
      if(progressSteps.length<2)return;
      progressIndex=(progressIndex+1)%progressSteps.length;
      setProgress(progressSteps[progressIndex]);
    },2100);

    try{
      await historyReady;
      messages.appendChild(pending);
      messages.scrollTop=messages.scrollHeight;
      await add(message,'user');
      setProgressSteps(['Checking your AMG account context…','Preparing the relevant information…']);

      if(/my complaints?|complaint status|status of my complaint|did you receive my complaint|update on my complaint/i.test(message)){
        mode.textContent='Complaint status';
        setProgressSteps(['Checking your complaint history…','Retrieving the latest administrator update…']);
        await add(await checkMyComplaints(),'bot');
        return;
      }
      if(/how.*(?:complaint|complaints).*(?:admin|administrator|sent|handled|work|process)|how does the (?:agent|assistant|monaz).*complaint/i.test(message)){
        mode.textContent='Complaint process';
        await add('MONAZ does not forward chat text straight to an administrator. When you describe a problem, it opens a secure complaint form. Review the category, subject, details and optional order reference, then tap Send complaint. AMG saves the report against your signed-in account and it appears in the Customer Complaints inbox in the admin panel. An administrator can review it, change its status and add an update note. You can later ask MONAZ for your complaint status. This currently creates an admin inbox record; it does not send a separate email or push alert, so an administrator must open or refresh that inbox.','bot');
        return;
      }
      if(/complaint|complain|file a complaint|raise an issue|report an issue|report a problem/i.test(message)){
        mode.textContent='Complaint form';
        setProgressSteps(['Preparing the complaint form…','Making sure your report is ready for review…']);
        await add('I can send this to the AMG admin team. Please review the details below and tap Send complaint when you are ready.','bot');
        showComplaintForm(message);
        return;
      }
      if(/how long|how much time|delivery time|eta|when will|track|order status|where is my order|has my order|still processing/i.test(message)){
        mode.textContent='Order status check';
        setProgressSteps(['Checking your recent transactions…','Verifying the latest available order status…']);
        try{
          await add(await checkLatestOrderStatus(message),'bot');
        }catch(error){
          await add((error.message||'I could not refresh the order status.')+' Please do not place the same order again while you are waiting. For help, contact AMG Support on WhatsApp at +233241895999.','bot');
        }
        return;
      }

      mode.textContent='Thinking…';
      setProgressSteps(['Connecting to MONAZ AI…','Reviewing the account details available to MONAZ…','Preparing a clear answer…','Still working on your request…']);
      const response=await fetch(API_ROOT+'/chat',{
        method:'POST',
        headers:{'Content-Type':'application/json','Authorization':'Bearer '+token},
        body:JSON.stringify({message}),
        signal:AbortSignal.timeout(27000)
      });
      const data=await response.json().catch(()=>({}));
      if(!response.ok)throw new Error(data.message||'Please try again.');
      mode.textContent=data.mode==='guided'?'Guided help':'AI assistant';
      if(data.notice&&!widget.querySelector('.monaz-notice')){
        const notice=document.createElement('div');
        notice.className='monaz-notice';
        notice.textContent=data.notice;
        panel.insertBefore(notice,widget.querySelector('.monaz-suggestions'));
      }
      await add(data.reply||'I could not prepare a reply. Please try again.','bot');
    }catch(error){
      mode.textContent='Assistant unavailable';
      await add(error.message||'MONAZ is temporarily unavailable. Please contact AMG support.','bot');
    }finally{
      window.clearInterval(progressTimer);
      pending.remove();
      send.disabled=false;
      send.textContent='➤';
      input.focus();
    }
  });
})();