(function(){
  const token=localStorage.getItem('amg_token');
  const user=(()=>{try{return JSON.parse(localStorage.getItem('amg_user')||'null')}catch{return null}})();
  if(!token || !user || user.id==='demo-user') return;
  if(document.getElementById('monazWidget')) return;
  const style=document.createElement('style');
  style.textContent=`
  #monazWidget{position:fixed;right:20px;bottom:92px;z-index:1200;font-family:Inter,Arial,sans-serif}
  #monazLauncher{width:66px;height:66px;border:2px solid #eab308;border-radius:50%;background:linear-gradient(145deg,#102b66,#071638);color:#ffcf48;font-size:34px;box-shadow:0 8px 28px #0006;cursor:pointer;display:grid;place-items:center;transition:transform .2s}
  #monazLauncher:hover{transform:translateY(-3px) scale(1.04)}
  #monazPanel{display:none;position:absolute;right:0;bottom:78px;width:min(360px,calc(100vw - 28px));height:490px;max-height:70vh;background:#0d1830;color:#f7f9ff;border:1px solid #31466f;border-radius:20px;box-shadow:0 18px 55px #0008;overflow:hidden;flex-direction:column}
  #monazPanel.open{display:flex}
  .monaz-head{padding:15px;background:linear-gradient(120deg,#102b66,#08152e);display:flex;align-items:center;gap:10px}
  .monaz-avatar{width:43px;height:43px;border-radius:50%;background:#f5bd35;color:#12234a;display:grid;place-items:center;font-size:25px}
  .monaz-head strong{display:block;font-size:15px}.monaz-head small{color:#c3d0e8}
  #monazClose{margin-left:auto;background:transparent;color:white;border:0;font-size:22px;cursor:pointer}
  #monazMessages{padding:14px;overflow:auto;flex:1;display:flex;flex-direction:column;gap:10px}
  .monaz-msg{padding:10px 12px;border-radius:14px;max-width:88%;white-space:pre-wrap;line-height:1.45;font-size:13px}
  .monaz-msg.bot{background:#1a2b4b;align-self:flex-start}.monaz-msg.user{background:#d9a92d;color:#17213a;align-self:flex-end}
  .monaz-suggestions{display:flex;gap:6px;flex-wrap:wrap;padding:0 12px 10px}
  .monaz-suggestions button{border:1px solid #42577e;background:#142747;color:#e9efff;border-radius:18px;padding:7px 9px;font-size:11px;cursor:pointer}
  .monaz-compose{display:flex;gap:7px;padding:10px;border-top:1px solid #263b60}
  #monazInput{min-width:0;flex:1;border:1px solid #354b72;border-radius:22px;background:#101f3a;color:white;padding:11px;font-size:13px;outline:none}
  #monazSend{border:0;border-radius:50%;width:42px;background:#eab308;color:#102044;font-size:17px;cursor:pointer}
  #monazSend:disabled{opacity:.5;cursor:wait}
  @media(max-width:480px){#monazWidget{right:14px;bottom:82px}#monazPanel{position:fixed;right:10px;bottom:158px;height:min(68vh,510px)}}
  `;
  document.head.appendChild(style);
  const widget=document.createElement('div');widget.id='monazWidget';
  widget.innerHTML=`<section id="monazPanel" role="dialog" aria-label="Chat with MONAZ">
    <header class="monaz-head"><div class="monaz-avatar" aria-hidden="true">🦉</div><div><strong>MONAZ</strong><small>Your AMG assistant</small></div><button id="monazClose" aria-label="Close chat">×</button></header>
    <div id="monazMessages" aria-live="polite"><div class="monaz-msg bot">Hello ${escapeHtml(user.fullName||user.full_name||'there')}! 👋 I’m MONAZ. I can help with your orders, wallet and AMG services. What can I help you with?</div></div>
    <div class="monaz-suggestions"><button data-prompt="Check my recent orders">My orders</button><button data-prompt="What is my wallet balance?">Wallet balance</button><button data-prompt="How can I contact support?">Contact support</button></div>
    <form class="monaz-compose" id="monazForm"><input id="monazInput" maxlength="1200" placeholder="Ask MONAZ anything..." autocomplete="off" required><button id="monazSend" aria-label="Send message">➤</button></form>
  </section><button id="monazLauncher" aria-label="Chat with MONAZ" title="Chat with MONAZ">🦉</button>`;
  document.body.appendChild(widget);
  const panel=widget.querySelector('#monazPanel'), messages=widget.querySelector('#monazMessages'), input=widget.querySelector('#monazInput'), send=widget.querySelector('#monazSend');
  function escapeHtml(value){return String(value).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));}
  function add(text,who){const el=document.createElement('div');el.className='monaz-msg '+who;el.textContent=text;messages.appendChild(el);messages.scrollTop=messages.scrollHeight;}
  function open(){panel.classList.add('open');input.focus();}
  widget.querySelector('#monazLauncher').addEventListener('click',()=>panel.classList.toggle('open'));
  widget.querySelector('#monazClose').addEventListener('click',()=>panel.classList.remove('open'));
  widget.querySelectorAll('[data-prompt]').forEach(b=>b.addEventListener('click',()=>{input.value=b.dataset.prompt;widget.querySelector('#monazForm').requestSubmit();}));
  widget.querySelector('#monazForm').addEventListener('submit',async e=>{
    e.preventDefault();const message=input.value.trim();if(!message)return;
    add(message,'user');input.value='';send.disabled=true;send.textContent='…';
    const pending=document.createElement('div');pending.className='monaz-msg bot';pending.textContent='MONAZ is thinking…';messages.appendChild(pending);messages.scrollTop=messages.scrollHeight;
    try{
      const response=await fetch('https://amg-app-1.onrender.com/api/monaz/chat',{method:'POST',headers:{'Content-Type':'application/json','Authorization':'Bearer '+token},body:JSON.stringify({message})});
      const data=await response.json();pending.remove();
      if(!response.ok)throw new Error(data.message||'Please try again.');
      add(data.reply||'I could not prepare a reply. Please try again.','bot');
    }catch(error){pending.remove();add(error.message||'MONAZ is temporarily unavailable. Please contact AMG support.','bot');}
    finally{send.disabled=false;send.textContent='➤';input.focus();}
  });
  // Small welcome nudge, without forcing the chat open.
  setTimeout(()=>{if(!sessionStorage.getItem('monazGreeted')){sessionStorage.setItem('monazGreeted','1');const dot=document.createElement('span');dot.textContent='•';dot.style.cssText='position:absolute;right:4px;top:0;color:#35d07f;font-size:30px;pointer-events:none';widget.appendChild(dot);}},1800);
})();
