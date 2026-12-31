(() => {
  'use strict';
  const API_BASE = 'https://amg-app-1.onrender.com/api';
  if (!window.AMGPushReady) {
    window.AMGPushReady = new Promise(resolve => {
      if (window.AMGPush) return resolve(window.AMGPush);
      let pushScript = document.querySelector('script[data-amg-push-client]');
      if (!pushScript) {
        pushScript = document.createElement('script');
        pushScript.src = '/js/amg-push.js';
        pushScript.dataset.amgPushClient = 'true';
        document.head.appendChild(pushScript);
      }
      pushScript.addEventListener('load', () => resolve(window.AMGPush || null), { once:true });
      pushScript.addEventListener('error', () => resolve(null), { once:true });
    });
  }
  const token = () => localStorage.getItem('amg_token') || '';
  const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, ch => ({
    '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'
  }[ch]));

  const style = document.createElement('style');
  style.id = 'amg-admin-shell-styles';
  style.textContent = `
    .amg-shell-menu-toggle{position:fixed;right:20px;top:18px;z-index:1200;width:49px;height:49px;border-radius:15px;display:grid;place-items:center;border:1px solid rgba(234,179,8,.42);background:linear-gradient(145deg,#182744,#0b1424);color:#f5ce65;box-shadow:0 12px 34px rgba(0,0,0,.28);font-size:18px;cursor:pointer}.amg-shell-owl{position:fixed;left:18px;bottom:20px;z-index:1200;width:60px;height:60px;border-radius:50%;display:grid;place-items:center;border:1px solid rgba(234,179,8,.65);background:radial-gradient(circle at 35% 25%,#31527b,#0b1424 70%);color:#f5ce65;box-shadow:0 0 18px rgba(234,179,8,.38),0 12px 38px rgba(0,0,0,.34);font-size:18px;cursor:grab;touch-action:none;user-select:none}.amg-shell-owl.dragging{cursor:grabbing;box-shadow:0 0 25px rgba(234,179,8,.65),0 12px 38px rgba(0,0,0,.4)}.amg-shell-owl svg{width:40px;height:40px;display:block;filter:drop-shadow(0 0 5px rgba(255,211,93,.6))}
    .amg-shell-menu-toggle{top:18px}.amg-shell-owl{width:60px;height:60px}
    .amg-shell-owl:after{content:"";position:absolute;inset:-5px;border:1px solid rgba(234,179,8,.22);border-radius:50%;animation:amgOwlPulse 2.8s ease-out infinite}
    @keyframes amgOwlPulse{0%{transform:scale(.9);opacity:.75}100%{transform:scale(1.22);opacity:0}}
    .amg-shell-overlay{position:fixed;inset:0;background:rgba(2,8,20,.68);backdrop-filter:blur(4px);z-index:1290;opacity:0;pointer-events:none;transition:.22s}
    .amg-shell-overlay.open{opacity:1;pointer-events:auto}
    .amg-shell-drawer{position:fixed;z-index:1300;inset:0 auto 0 0;width:min(320px,88vw);padding:22px 17px;overflow:auto;background:#0c1729;color:#eef4ff;border-right:1px solid #293a55;box-shadow:18px 0 60px rgba(0,0,0,.35);transform:translateX(-105%);transition:transform .25s;font:500 13px Inter,Arial,sans-serif}
    .amg-shell-drawer.open{transform:translateX(0)}\n    .amg-shell-push-button{display:flex;align-items:center;gap:10px;width:100%;margin:12px 0;padding:12px;border:1px solid rgba(234,179,8,.32);border-radius:11px;background:rgba(234,179,8,.09);color:#f8d66b;font:800 11px Inter,Arial,sans-serif;text-align:left}\n    .amg-admin-back-link{position:fixed;left:18px;top:18px;z-index:1100;display:inline-flex;align-items:center;gap:8px;padding:9px 12px;border:1px solid #293a55;border-radius:10px;background:#101f35;color:#d9e4f4;text-decoration:none;font:700 10px Inter,Arial,sans-serif;box-shadow:0 8px 24px rgba(0,0,0,.2)}.amg-admin-back-link i{color:#eab308}.amg-shell-drawer{background:linear-gradient(165deg,#102541,#091426 72%);border-right:1px solid rgba(234,179,8,.2)}.amg-shell-drawer .amg-menu-group{padding:10px 10px 5px;margin:13px 0 4px;border-top:1px solid rgba(255,255,255,.055)}.amg-shell-drawer a{min-height:40px;padding:9px 12px;border:1px solid transparent}.amg-shell-drawer a.active{border-color:rgba(234,179,8,.2);background:linear-gradient(100deg,rgba(234,179,8,.16),rgba(234,179,8,.04))}.amg-assistant-owl svg{width:34px;height:34px}\n    .amg-admin-back-link{position:fixed;left:18px;top:18px;z-index:1100;display:inline-flex;align-items:center;gap:8px;padding:9px 12px;border:1px solid #293a55;border-radius:10px;background:#101f35;color:#d9e4f4;text-decoration:none;font:700 10px Inter,Arial,sans-serif;box-shadow:0 8px 24px rgba(0,0,0,.2)}.amg-admin-back-link i{color:#eab308}.amg-shell-menu-toggle{z-index:1201}.amg-shell-drawer{background:linear-gradient(165deg,#102541,#091426 72%);border-right:1px solid rgba(234,179,8,.2)}.amg-shell-drawer .amg-menu-group{padding:10px 10px 5px;margin:13px 0 4px;border-top:1px solid rgba(255,255,255,.055)}.amg-shell-drawer a{min-height:40px;padding:9px 12px;border:1px solid transparent}.amg-shell-drawer a.active{border-color:rgba(234,179,8,.2);background:linear-gradient(100deg,rgba(234,179,8,.16),rgba(234,179,8,.04))}
    .amg-shell-drawer-head{display:flex;align-items:center;justify-content:space-between;margin-bottom:18px;color:#f5ce65;font-weight:900;font-size:14px;letter-spacing:.06em}
    .amg-shell-drawer-head button{width:34px;height:34px;border-radius:50%;border:1px solid #293a55;background:#17253b;color:#fff;font-size:18px}
    .amg-shell-drawer .amg-menu-group{margin:19px 0 7px;padding:0 10px;color:#899bb7;font-size:9px;font-weight:900;letter-spacing:.15em}
    .amg-shell-drawer a{display:flex;align-items:center;gap:12px;padding:11px 12px;margin:3px 0;border-radius:11px;color:#b8c5d9;text-decoration:none;font-size:12px;font-weight:700}
    .amg-shell-drawer a i{width:18px;text-align:center;color:#eab308}
    .amg-shell-drawer a:hover,.amg-shell-drawer a.active{background:rgba(234,179,8,.12);color:#f5ce65}
    .amg-assistant-panel{position:fixed;z-index:1400;right:20px;bottom:92px;width:min(410px,calc(100vw - 28px));height:min(650px,calc(100dvh - 125px));display:none;grid-template-rows:auto minmax(0,1fr) auto auto;overflow:hidden;border:1px solid rgba(234,179,8,.3);border-radius:22px;background:#0d182b;color:#eef4ff;box-shadow:0 24px 75px rgba(0,0,0,.46);font-family:Inter,Arial,sans-serif}
    .amg-assistant-panel.open{display:grid}
    .amg-assistant-head{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:15px 16px;background:linear-gradient(115deg,#172946,#172139 75%,#392d12);border-bottom:1px solid #293a55}
    .amg-assistant-brand{display:flex;align-items:center;gap:11px;min-width:0}
    .amg-assistant-owl{width:42px;height:42px;display:grid;place-items:center;flex:0 0 42px;border-radius:14px;background:linear-gradient(145deg,#eab308,#f8d66b);font-size:23px}.amg-assistant-owl svg{width:34px;height:34px}
    .amg-assistant-title{font-size:13px;font-weight:900;color:#fff}.amg-assistant-subtitle{margin-top:4px;font-size:9px;color:#c4cfe0}
    .amg-assistant-close{width:34px;height:34px;border-radius:50%;border:1px solid rgba(255,255,255,.15);background:rgba(255,255,255,.07);color:#fff;font-size:16px}
    .amg-assistant-log{overflow:auto;overscroll-behavior:contain;display:flex;flex-direction:column;gap:11px;padding:14px;background:#091323}
    .amg-assistant-message{max-width:94%;align-self:flex-start;padding:12px 13px;border:1px solid #2a3c58;border-radius:14px;background:#14233a;color:#edf3ff;font-size:12px;line-height:1.6;overflow-wrap:anywhere}
    .amg-assistant-message.user{align-self:flex-end;background:rgba(234,179,8,.13);border-color:rgba(234,179,8,.32);max-width:88%}
    .amg-assistant-message.pending{color:#9daec6;font-style:italic}
    .amg-assistant-label{display:block;margin-bottom:6px;color:#f1ca61;font-size:8px;font-weight:900;letter-spacing:.12em;text-transform:uppercase}
    .amg-assistant-answer h3,.amg-assistant-answer h4{margin:10px 0 5px;color:#f5d57e;font-size:12px;line-height:1.35}
    .amg-assistant-answer p{margin:6px 0}
    .amg-assistant-answer ul,.amg-assistant-answer ol{margin:6px 0 8px 18px;padding:0}
    .amg-assistant-answer li{margin:4px 0;padding-left:2px}
    .amg-assistant-answer strong{color:#fff;font-weight:800}
    .amg-assistant-answer code{padding:1px 5px;border-radius:5px;background:#08101d;color:#f4d276}
    .amg-assistant-answer blockquote{margin:8px 0;padding:7px 10px;border-left:2px solid #d5a72d;color:#bdc9dc;background:rgba(255,255,255,.035)}
    .amg-assistant-chips{display:flex;gap:7px;flex-wrap:wrap;padding:10px 13px 0;background:#0d182b}
    .amg-assistant-chips button{border:1px solid #2b3c55;border-radius:20px;padding:7px 9px;background:#14233a;color:#c5d1e3;font-size:9px;font-weight:700}
    .amg-assistant-form{display:grid;grid-template-columns:minmax(0,1fr) 43px;gap:8px;padding:12px 13px 8px;background:#0d182b}
    .amg-assistant-form textarea{width:100%;min-height:42px;max-height:100px;resize:vertical;padding:11px;border:1px solid #344967;border-radius:11px;background:#081323;color:#fff;font:inherit;font-size:11px;line-height:1.45;outline:none}
    .amg-assistant-form textarea:focus{border-color:#eab308}
    .amg-assistant-send{border:0;border-radius:11px;background:linear-gradient(120deg,#eab308,#f8d66b);color:#241a00;font-size:15px;font-weight:900}
    .amg-assistant-send:disabled{opacity:.55}
    .amg-assistant-note{padding:0 13px 12px;background:#0d182b;color:#8496b0;font-size:8px;line-height:1.45}
    @media(max-width:560px){.amg-shell-menu-toggle{right:14px;top:14px;width:44px;height:44px}.amg-shell-owl{left:14px;bottom:16px;width:56px;height:56px}.amg-assistant-panel{right:8px;bottom:82px;width:calc(100vw - 16px);height:min(650px,calc(100dvh - 100px));border-radius:18px}}
  `;
  document.head.appendChild(style);

  if (!document.querySelector('link[href*="font-awesome"]')) {
    const icons = document.createElement('link');
    icons.rel = 'stylesheet';
    icons.href = 'https://cdnjs.cloudflare.com/ajax/libs/font-awesome/6.5.2/css/all.min.css';
    document.head.appendChild(icons);
  }

  function createMenu() {
    if (document.getElementById('sidemenu') || document.querySelector('.amg-shell-drawer')) return;
    const toggle = document.createElement('button');
    toggle.className = 'amg-shell-menu-toggle'; toggle.type = 'button';
    toggle.setAttribute('aria-label','Open admin navigation'); toggle.innerHTML = '<i class="fa-solid fa-bars-staggered"></i>';
    const overlay = document.createElement('div'); overlay.className = 'amg-shell-overlay';
    const drawer = document.createElement('aside'); drawer.className = 'amg-shell-drawer';
    drawer.innerHTML = `
      <div class="amg-shell-drawer-head"><span><i class="fa-solid fa-shield-halved"></i> AMG ADMIN MENU</span><button type="button" aria-label="Close menu">&times;</button></div>
      <div class="amg-menu-group">OVERVIEW</div>
      <a href="index.html"><i class="fa-solid fa-chart-pie"></i> Dashboard</a>
      <div class="amg-menu-group">SERVICES</div>
      <a href="services.html"><i class="fa-solid fa-sim-card"></i> Service Sales & Orders</a>
      <a href="prices.html"><i class="fa-solid fa-tags"></i> Pricing Control</a>
      <div class="amg-menu-group">CUSTOMERS & COMMUNICATION</div>
      <a href="users.html"><i class="fa-solid fa-users"></i> User Management</a>
      <a href="agents.html"><i class="fa-solid fa-medal"></i> Agent Management</a>
      <a href="complaints.html"><i class="fa-solid fa-inbox"></i> Customer Complaints</a>
      <a href="broadcasts.html"><i class="fa-solid fa-bullhorn"></i> Broadcast Messages</a>\n      <button type="button" class="amg-shell-push-button" data-amg-enable-push><i class="fa-solid fa-bell"></i> Enable admin mobile alerts</button>
      <div class="amg-menu-group">TRANSACTIONS & FINANCE</div>
      <a href="withdrawals.html"><i class="fa-solid fa-money-bill-transfer"></i> Withdrawals</a>
      <a href="withdrawal-revenue.html"><i class="fa-solid fa-chart-line"></i> Withdrawal Revenue</a>
      <a href="withdrawal-revenue-history.html"><i class="fa-solid fa-clock-rotate-left"></i> Revenue History</a>
      <a href="transactions.html"><i class="fa-solid fa-receipt"></i> All Transactions</a>
      <a href="finance.html"><i class="fa-solid fa-scale-balanced"></i> Finance & Ledger</a>
      <div class="amg-menu-group">PLAY SPACE</div>
      <a href="../games.html"><i class="fa-solid fa-gamepad"></i> AMG Play Space</a>
      <div class="amg-menu-group">ACCOUNT & SECURITY</div>
      <a href="profile.html"><i class="fa-solid fa-user-circle"></i> My Profile</a>
      <a href="security.html"><i class="fa-solid fa-lock"></i> Security & Password</a>
      <a href="settings.html"><i class="fa-solid fa-sliders"></i> Settings</a>
      <div class="amg-menu-group">MORE</div>
      <a href="help.html"><i class="fa-regular fa-circle-question"></i> Help & Support</a>
      <a href="about.html"><i class="fa-solid fa-circle-info"></i> About AMG</a>
      <a href="#" data-admin-logout><i class="fa-solid fa-right-from-bracket"></i> Sign out</a>`;
    drawer.querySelector('[data-amg-enable-push]')?.addEventListener('click', async event => {
      const button=event.currentTarget;
      button.disabled=true;button.textContent='Setting up mobile alerts…';
      try{
        const push=window.AMGPush;
        if(!push)throw new Error('Notification controls could not load. Refresh and try again.');
        const subscribed=button.dataset.subscribed==='true';
        const result=subscribed?await push.disable():await push.enable();
        if(result?.success)button.dataset.subscribed=subscribed?'false':'true';
        button.textContent=result?.success?(subscribed?'Enable admin mobile alerts':'Admin mobile alerts enabled'):'Enable admin mobile alerts';
        if(result?.message)button.title=result.message;
      }catch(error){button.textContent='Enable admin mobile alerts';button.title=error.message||'Push setup failed.';}
      finally{button.disabled=false;}
    });
    window.AMGPushReady?.then(async push=>{
      if(!push)return;
      const state=await push.status();
      const button=drawer.querySelector('[data-amg-enable-push]');
      if(button){
        button.dataset.subscribed=state.subscribed?'true':'false';
        button.textContent=state.subscribed?'Disable admin mobile alerts':'Enable admin mobile alerts';
      }
      localStorage.setItem('amg_admin_notifications',state.subscribed?'on':'off');
      const legacyToggle=document.getElementById('notificationToggle');
      if(legacyToggle)legacyToggle.classList.toggle('on',state.subscribed);
      if(typeof window.applyNotifications==='function')window.applyNotifications();
    }).catch(()=>{});
    document.body.append(toggle, overlay, drawer);
    if (location.pathname.split('/').pop() !== 'index.html') {
      // Remove page-local dashboard controls before adding the one shared shortcut.
      // The Dashboard link inside the navigation drawer is intentionally preserved.
      document.querySelectorAll(
        '.amg-admin-back-link, .top > .back, .price-topbar > .back-link, header.header > a[href="index.html"], header.header > a[href="./index.html"]'
      ).forEach(link => link.remove());
      const back = document.createElement('a');
      back.className = 'amg-admin-back-link';
      back.href = 'index.html';
      back.innerHTML = '<i class="fa-solid fa-arrow-left"></i><span>Admin dashboard</span>';
      back.setAttribute('aria-label', 'Back to admin dashboard');
      document.body.append(back);
    }
    const close = () => { overlay.classList.remove('open'); drawer.classList.remove('open'); };
    toggle.addEventListener('click', () => { overlay.classList.add('open'); drawer.classList.add('open'); });
    overlay.addEventListener('click', close);
    drawer.querySelector('button').addEventListener('click', close);
    drawer.querySelectorAll('a[href]').forEach(a => {
      if (a.getAttribute('href') === location.pathname.split('/').pop()) a.classList.add('active');
    });
    drawer.querySelector('[data-admin-logout]').addEventListener('click', event => {
      event.preventDefault();
      if (!confirm('Sign out of AMG Admin?')) return;
      localStorage.removeItem('amg_token'); localStorage.removeItem('amg_user');
      location.href = '../index.html';
    });
  }

  function inlineMarkdown(value) {
    return escapeHtml(value)
      .replace(/`([^`]+)`/g, '<code>$1</code>')
      .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
      .replace(/(^|[^*])\*([^*]+)\*/g, '$1<em>$2</em>');
  }
  function renderMarkdown(value) {
    const source = String(value || '').replace(/\r/g,'').trim();
    const lines = source.split('\n').flatMap(raw => {
      const trimmed = raw.trim();
      if (raw.length <= 220 || /^(#{1,3}\s|[-*•]\s|\d+[.)]\s|>\s)/.test(trimmed)) return [raw];
      const sentences = raw.match(/[^.!?]+[.!?]+|[^.!?]+$/g) || [raw];
      const groups = []; let current = [];
      for (const sentence of sentences) { current.push(sentence.trim()); if (current.length === 2) { groups.push(current.join(' ')); current = []; } }
      if (current.length) groups.push(current.join(' '));
      return groups;
    });
    const out = []; let list = '';
    const closeList = () => { if (list) { out.push('</' + list + '>'); list = ''; } };
    for (const raw of lines) {
      const line = raw.trim();
      if (!line) { closeList(); continue; }
      const heading = line.match(/^(#{1,3})\s+(.+)$/);
      const bullet = line.match(/^[-*•]\s+(.+)$/);
      const ordered = line.match(/^\d+[.)]\s+(.+)$/);
      const quote = line.match(/^>\s?(.+)$/);
      if (heading) { closeList(); out.push('<h4>' + inlineMarkdown(heading[2]) + '</h4>'); }
      else if (bullet || ordered) {
        const kind = bullet ? 'ul' : 'ol';
        if (list !== kind) { closeList(); list = kind; out.push('<' + kind + '>'); }
        out.push('<li>' + inlineMarkdown((bullet || ordered)[1]) + '</li>');
      } else if (quote) { closeList(); out.push('<blockquote>' + inlineMarkdown(quote[1]) + '</blockquote>'); }
      else { closeList(); out.push('<p>' + inlineMarkdown(line) + '</p>'); }
    }
    closeList();
    return out.join('');
  }

  function createAssistant() {
    const launcher = document.createElement('button');
    launcher.className = 'amg-shell-owl'; launcher.type = 'button';
    launcher.setAttribute('aria-label','Open owner assistant'); launcher.title = 'Ask the owner assistant';
    launcher.innerHTML = '<svg viewBox="0 0 64 64" aria-hidden="true"><path d="M10 26 8 10l17 9a24 24 0 0 1 14 0l17-9-2 16c4 6 5 12 3 19-3 11-13 16-25 16S10 56 7 45c-2-7-1-13 3-19Z" fill="#eab308" stroke="#ffe49a" stroke-width="2"/><path d="M13 32c0-10 8-17 19-17s19 7 19 17-8 20-19 20-19-10-19-20Z" fill="#f7f1dc"/><circle cx="23" cy="32" r="9" fill="#17304f"/><circle cx="41" cy="32" r="9" fill="#17304f"/><circle cx="23" cy="32" r="4" fill="#fff"/><circle cx="41" cy="32" r="4" fill="#fff"/><path d="m32 36-5 7h10Z" fill="#d87913"/></svg>';
    const panel = document.createElement('section'); panel.className = 'amg-assistant-panel';
    panel.setAttribute('aria-label','Owner admin assistant');
    panel.innerHTML = `
      <header class="amg-assistant-head">
        <div class="amg-assistant-brand"><div class="amg-assistant-owl"><svg viewBox="0 0 64 64" aria-hidden="true"><path d="M10 26 8 10l17 9a24 24 0 0 1 14 0l17-9-2 16c4 6 5 12 3 19-3 11-13 16-25 16S10 56 7 45c-2-7-1-13 3-19Z" fill="#eab308"/><path d="M13 32c0-10 8-17 19-17s19 7 19 17-8 20-19 20-19-10-19-20Z" fill="#f7f1dc"/><circle cx="23" cy="32" r="9" fill="#17304f"/><circle cx="41" cy="32" r="9" fill="#17304f"/><circle cx="23" cy="32" r="4" fill="#fff"/><circle cx="41" cy="32" r="4" fill="#fff"/><path d="m32 36-5 7h10Z" fill="#d87913"/></svg></div><div><div class="amg-assistant-title">Admin Assistant</div><div class="amg-assistant-subtitle">MONAZ · Live dashboard insight, guidance and drafts</div></div></div>
        <button class="amg-assistant-close" type="button" aria-label="Close assistant"><i class="fa-solid fa-xmark"></i></button>
      </header>
      <div class="amg-assistant-log" id="amgAssistantLog" role="log" aria-live="polite">
        <div class="amg-assistant-message"><span class="amg-assistant-label">MONAZ</span><div class="amg-assistant-answer"><p>Hello! 👋 I can help you organise your day, understand admin workflows and prepare clear customer messages. Ask me anything. I can read the live dashboard summary and explain what it shows. I’m read-only: I never change records or carry out admin actions.</p></div></div>
      </div>
      <div class="amg-assistant-chips"><button type="button" data-prompt="Help me organise the most important admin tasks for today. Give me a short priority list.">Plan today</button><button type="button" data-prompt="Explain this admin task in simple steps: ">Explain a task</button><button type="button" data-prompt="Help me draft a clear customer message. Ask me for any missing facts.">Draft a message</button></div>
      <form class="amg-assistant-form"><textarea rows="2" maxlength="1200" aria-label="Ask MONAZ" placeholder="Ask your assistant…"></textarea><button class="amg-assistant-send" type="submit" aria-label="Send message"><i class="fa-solid fa-paper-plane"></i></button></form>
      <p class="amg-assistant-note">Reads approved live dashboard summaries. Read-only: no admin actions. Never share passwords, OTPs, API keys, payment credentials or customer identifiers.</p>`;
    document.body.append(launcher, panel);
    const close = () => panel.classList.remove('open');
    let moved=false,drag=null;const saved=(()=>{try{return JSON.parse(localStorage.getItem('amg_admin_monaz_position')||'null')}catch(_){return null}})();const place=(x,y)=>{const maxX=Math.max(8,innerWidth-launcher.offsetWidth-8),maxY=Math.max(8,innerHeight-launcher.offsetHeight-8);launcher.style.left=Math.max(8,Math.min(maxX,x))+'px';launcher.style.top=Math.max(8,Math.min(maxY,y))+'px';launcher.style.right='auto';launcher.style.bottom='auto'};if(saved&&Number.isFinite(saved.x)&&Number.isFinite(saved.y))place(saved.x,saved.y);launcher.addEventListener('pointerdown',e=>{drag={id:e.pointerId,dx:e.clientX-launcher.getBoundingClientRect().left,dy:e.clientY-launcher.getBoundingClientRect().top};moved=false;launcher.setPointerCapture(e.pointerId);launcher.classList.add('dragging')});launcher.addEventListener('pointermove',e=>{if(!drag||drag.id!==e.pointerId)return;if(Math.abs(e.movementX)+Math.abs(e.movementY)>2)moved=true;place(e.clientX-drag.dx,e.clientY-drag.dy)});const endDrag=e=>{if(!drag||drag.id!==e.pointerId)return;drag=null;launcher.classList.remove('dragging');if(moved){const r=launcher.getBoundingClientRect();try{localStorage.setItem('amg_admin_monaz_position',JSON.stringify({x:r.left,y:r.top}))}catch(_){}setTimeout(()=>{moved=false},90)}};launcher.addEventListener('pointerup',endDrag);launcher.addEventListener('pointercancel',endDrag);launcher.addEventListener('click',()=>{if(moved){moved=false;return}panel.classList.toggle('open');if(panel.classList.contains('open'))panel.querySelector('textarea').focus()});window.addEventListener('resize',()=>{if(!drag){const r=launcher.getBoundingClientRect();place(r.left,r.top)}});
    panel.querySelector('.amg-assistant-close').addEventListener('click', close);
    const log = panel.querySelector('.amg-assistant-log');
    const form = panel.querySelector('form');
    const input = form.querySelector('textarea');
    const send = form.querySelector('button');
    const history = [];
    let busy = false;
    const append = (role, value, pending = false) => {
      const bubble = document.createElement('div');
      bubble.className = 'amg-assistant-message' + (role === 'user' ? ' user' : '') + (pending ? ' pending' : '');
      const label = document.createElement('span'); label.className = 'amg-assistant-label';
      label.textContent = role === 'user' ? 'YOU' : 'MONAZ';
      const body = document.createElement('div');
      if (role === 'assistant' && !pending) { body.className = 'amg-assistant-answer'; body.innerHTML = renderMarkdown(value); }
      else body.textContent = String(value || '');
      bubble.append(label, body); log.appendChild(bubble); log.scrollTop = log.scrollHeight;
      return bubble;
    };
    const submit = async raw => {
      const message = String(raw || '').trim();
      if (!message || busy) return;
      if (!token()) { append('assistant','Your admin session has ended. Please sign in again.'); return; }
      busy = true; append('user', message);
      const waiting = append('assistant','Preparing a clear reply…', true);
      send.disabled = true;
      try {
        const response = await fetch(API_BASE + '/monaz/admin-chat', {
          method:'POST',
          headers:{'Content-Type':'application/json','Authorization':'Bearer ' + token()},
          body:JSON.stringify({message,history:history.slice(-8)})
        });
        const data = await response.json().catch(() => ({}));
        if (!response.ok || !data.success) throw new Error(data.message || 'MONAZ could not reply just now.');
        waiting.remove();
        const reply = String(data.reply || 'I could not prepare a response. Please try again.');
        append('assistant', reply);
        history.push({role:'user',content:message},{role:'assistant',content:reply});
        if (history.length > 12) history.splice(0,history.length - 12);
      } catch (error) {
        waiting.remove(); append('assistant',(error.message || 'MONAZ could not connect.') + ' No administrative action has been taken.');
      } finally {
        busy = false; send.disabled = false; input.focus();
      }
    };
    form.addEventListener('submit', event => { event.preventDefault(); const value = input.value; input.value = ''; submit(value); });
    panel.querySelectorAll('[data-prompt]').forEach(button => button.addEventListener('click', () => { input.value = button.dataset.prompt; input.focus(); }));
  }

  createMenu();
  createAssistant();
})();