/*
 * Customer notification panel for AMG broadcast messages.
 * Messages persist in the backend until an administrator deletes them.
 */
(() => {
  "use strict";
  const API_BASE="https://amg-app-1.onrender.com/api";
  let panel=null,messageList=null,unreadCount=0,feedItems=[],currentIndex=0,pollHandle=null;
  let syncChannel=null;
  try{if('BroadcastChannel' in window)syncChannel=new BroadcastChannel('amg-notifications');}catch(error){}
  const notifyOtherTabs=()=>{
    try{syncChannel?.postMessage({type:'refresh'});}catch(error){}
    try{localStorage.setItem('amg_notifications_sync',String(Date.now()));}catch(error){}
  };

  const escapeHTML=value=>String(value??"").replace(/[&<>"']/g,char=>({
    "&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"
  }[char]));
  const headers=()=>({"Authorization":"Bearer "+(localStorage.getItem("amg_token")||"")});

  const setUnreadCount=count=>{
    unreadCount=Math.max(0,Number(count)||0);
    const label=unreadCount>99?"99+":String(unreadCount);
    document.querySelectorAll(".notification-dot").forEach(dot=>{
      dot.textContent=unreadCount>0?label:"";
      dot.classList.toggle("is-visible",unreadCount>0);
      dot.setAttribute("aria-hidden",unreadCount>0?"false":"true");
      dot.setAttribute("aria-label",unreadCount>0?unreadCount+" unread notifications":"No unread notifications");
      dot.title=unreadCount>0?unreadCount+" unread notification(s)":"";
      const button=dot.closest("button");
      if(button)button.setAttribute("aria-label",unreadCount>0?"Notifications, "+unreadCount+" unread":"Notifications");
    });
    document.querySelectorAll("[data-amg-notification-count]").forEach(count=>{
      count.textContent=unreadCount>99?"99+":String(unreadCount);
      count.hidden=unreadCount===0;
      count.classList.toggle("is-visible",unreadCount>0);
      count.setAttribute("aria-label",unreadCount+" unread notifications");
    });
  };

  const ensurePanel=()=>{
    if(panel)return;
    const style=document.createElement("style");
    style.id="amg-notifications-style";
    style.textContent=`
      .notification-btn{position:relative!important}
      .notification-dot{display:none!important;position:absolute!important;top:-5px!important;right:-5px!important;z-index:2;min-width:17px;height:17px;padding:0 4px;align-items:center;justify-content:center;border:1.5px solid #fff;border-radius:999px;background:#ef3340;color:#fff;font:800 9px/1 Inter,Arial,sans-serif;text-align:center;white-space:nowrap;box-shadow:0 0 0 2px rgba(239,51,64,.16),0 0 8px rgba(239,51,64,.78)}
      .notification-dot.is-visible{display:flex!important;animation:amgNotificationGlow 1.8s ease-in-out infinite}
      @keyframes amgNotificationGlow{0%,100%{box-shadow:0 0 0 2px rgba(239,51,64,.14),0 0 6px rgba(239,51,64,.55)}50%{box-shadow:0 0 0 3px rgba(239,51,64,.18),0 0 13px rgba(239,51,64,.95)}}
      @media(prefers-reduced-motion:reduce){.notification-dot.is-visible{animation:none}}
      .amg-notification-overlay{position:fixed;inset:0;z-index:2200;display:none;align-items:center;justify-content:center;padding:20px;background:rgba(2,8,20,.68);-webkit-backdrop-filter:blur(8px);backdrop-filter:blur(8px)}
      .amg-notification-overlay.open{display:flex}
      .amg-notification-panel{width:min(100%,540px);max-height:min(82vh,720px);overflow:hidden;display:flex;flex-direction:column;border:1px solid rgba(234,179,8,.22);border-radius:22px;color:#f4f7ff;background:linear-gradient(145deg,#10234a,#071633);box-shadow:0 24px 70px rgba(0,0,0,.42)}
      .amg-notification-head{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:19px 20px;border-bottom:1px solid rgba(255,255,255,.1)}
      .amg-notification-head h2{margin:0;font-size:17px;font-weight:800}
      .amg-notification-head p{margin:5px 0 0;color:#aebbd2;font-size:10px}\n      .amg-push-enable{margin-top:9px;padding:8px 11px;border:1px solid rgba(234,179,8,.35);border-radius:9px;background:rgba(234,179,8,.1);color:#f8cf54;font-size:10px;font-weight:800;cursor:pointer}\n      .amg-push-enable:disabled{opacity:.6;cursor:wait}\n      .amg-push-status{display:block;max-width:310px;margin-top:7px;color:#ffcf7a;font-size:10px;line-height:1.5;overflow-wrap:anywhere}\n      body.light .amg-push-status{color:#8a5b12}\n      body.light .amg-push-enable{color:#805d08;background:#fff8df;border-color:#e8d59b}
      .amg-notification-close{width:36px;height:36px;flex:0 0 36px;border:1px solid rgba(255,255,255,.16);border-radius:11px;color:#fff;background:rgba(255,255,255,.07);font-size:17px;cursor:pointer}
      .amg-notification-list{overflow-y:auto;padding:15px;overscroll-behavior:contain}
      .amg-notification-item{padding:17px;margin-bottom:12px;border:1px solid rgba(255,255,255,.11);border-radius:15px;background:rgba(255,255,255,.055)}
      .amg-notification-item h3{margin:0 0 9px;color:#f8cf54;font-size:14px}
      .amg-notification-item p{margin:0;color:#e1e9f6;font-size:12px;line-height:1.7;white-space:pre-wrap;overflow-wrap:anywhere}
      .amg-notification-item.promotion{position:relative;overflow:hidden;text-align:center;border-color:rgba(248,207,84,.5);background:radial-gradient(ellipse at 50% 0%,rgba(248,207,84,.2),rgba(255,255,255,.055) 65%)}
      .amg-promotion-icon{font-size:38px;line-height:1.2;margin:3px 0 12px;animation:amgCelebratePop .7s cubic-bezier(.2,.9,.2,1.2) both}
      .amg-promotion-confetti{position:absolute;inset:0;pointer-events:none;overflow:hidden}
      .amg-promotion-confetti span{position:absolute;top:-18px;left:var(--x);font-size:var(--s);animation:amgConfettiFall var(--d) ease-in var(--delay) both;opacity:0}
      @keyframes amgConfettiFall{0%{transform:translate3d(0,-10px,0) rotate(0deg);opacity:0}12%{opacity:1}100%{transform:translate3d(var(--drift),360px,0) rotate(650deg);opacity:0}}
      @keyframes amgCelebratePop{0%{transform:scale(.3) rotate(-16deg);opacity:0}70%{transform:scale(1.18) rotate(5deg)}100%{transform:scale(1);opacity:1}}
      @media(prefers-reduced-motion:reduce){.amg-promotion-confetti span,.amg-promotion-icon{animation:none!important;display:none}}
      .amg-notification-item time{display:block;margin-top:14px;color:#91a4c3;font-size:9px}
      .amg-notification-empty,.amg-notification-error{padding:35px 18px;text-align:center;color:#b6c4da;font-size:12px;line-height:1.7}
      .amg-notification-navigation{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:0 15px 16px}
      .amg-notification-navigation button{min-width:105px;padding:10px 13px;border:1px solid rgba(255,255,255,.16);border-radius:10px;background:rgba(255,255,255,.07);color:#fff;font-size:10px;font-weight:800}
      .amg-notification-navigation button:disabled{opacity:.35;cursor:not-allowed}
      .amg-notification-position{color:#b6c4da;font-size:10px;font-weight:700;text-align:center}
      body.light .amg-notification-panel{color:#172337;background:linear-gradient(145deg,#fff,#f0f3f8);border-color:rgba(164,123,47,.24)}
      body.light .amg-notification-head{border-bottom-color:#e2e7ef}
      body.light .amg-notification-head p,body.light .amg-notification-item time{color:#718096}
      body.light .amg-notification-close{color:#172337;border-color:#dfe4eb;background:#f7f8fa}
      body.light .amg-notification-item{background:#fff;border-color:#e1e7f0}
      body.light .amg-notification-item.promotion{background:linear-gradient(145deg,#fffdf5,#fff);border-color:#e8d59b}
      body.light .amg-notification-item h3{color:#936d18}
      body.light .amg-notification-item p{color:#34445a}
      body.light .amg-notification-empty,body.light .amg-notification-error{color:#64748b}
      body.light .amg-notification-navigation button{color:#172337;border-color:#dfe4eb;background:#f7f8fa}
      body.light .amg-notification-position{color:#64748b}
      @media(max-width:540px){.amg-notification-overlay{align-items:flex-end;padding:0}.amg-notification-panel{width:100%;max-height:82dvh;border-radius:20px 20px 0 0;padding-bottom:env(safe-area-inset-bottom)}}
    `;
    document.head.appendChild(style);
    panel=document.createElement("div");
    panel.className="amg-notification-overlay";
    panel.setAttribute("aria-hidden","true");
    panel.innerHTML=`
      <section class="amg-notification-panel" role="dialog" aria-modal="true" aria-labelledby="amgNotificationTitle">
        <header class="amg-notification-head">
          <div><h2 id="amgNotificationTitle">Notifications</h2><p>Updates and announcements from AMG</p><button type="button" class="amg-push-enable" id="amgPushEnable">Enable mobile alerts</button><span class="amg-push-status" id="amgPushStatus" role="status" aria-live="polite"></span></div>
          <button type="button" class="amg-notification-close" aria-label="Close notifications">×</button>
        </header>
        <div class="amg-notification-list" id="amgNotificationList" aria-live="polite">
          <div class="amg-notification-empty">Loading announcements…</div>
        </div>
        <footer class="amg-notification-navigation" id="amgNotificationNavigation" hidden>
          <button type="button" id="amgNotificationPrevious">← Previous</button>
          <span class="amg-notification-position" id="amgNotificationPosition"></span>
          <button type="button" id="amgNotificationNext">Next →</button>
        </footer>
      </section>`;
    document.body.appendChild(panel);
    messageList=panel.querySelector("#amgNotificationList");
    panel.addEventListener("click",event=>{
      if(event.target===panel||event.target.closest(".amg-notification-close"))close();
    });
    panel.querySelector("#amgPushEnable").addEventListener("click",async event=>{
      const button=event.currentTarget;
      button.disabled=true;button.textContent="Updating…";
      try{
        const push=window.AMGPush || await window.AMGPushReady;
        if(!push)throw new Error("Notification controls could not load. Refresh and try again.");
        const subscribed=button.dataset.subscribed==="true";
        const result=subscribed?await push.disable():await push.enable();
        if(result?.success)button.dataset.subscribed=subscribed?"false":"true";
        button.textContent=result?.success?(subscribed?"Enable mobile alerts":"Mobile alerts enabled"):"Try again";
        if(result?.message){button.title=result.message;panel.querySelector("#amgPushStatus").textContent=result.message;}
      }catch(error){button.textContent="Try again";button.title=error.message||"Could not update notifications.";panel.querySelector("#amgPushStatus").textContent=error.message||"Could not update notifications."; }
      finally{button.disabled=false;}
    });
    panel.querySelector("#amgNotificationPrevious").addEventListener("click",()=>move(-1));
    panel.querySelector("#amgNotificationNext").addEventListener("click",()=>move(1));
    document.addEventListener("keydown",event=>{
      if(event.key==="Escape"&&panel.classList.contains("open"))close();
      if(panel.classList.contains("open")&&event.key==="ArrowLeft")move(-1);
      if(panel.classList.contains("open")&&event.key==="ArrowRight")move(1);
    });
  };

  // Inject the numeric glowing badge styles as soon as the script loads.
  // Do not wait for the customer to open the notification panel first.
  ensurePanel();

  const close=()=>{
    if(!panel)return;
    panel.classList.remove("open");
    panel.setAttribute("aria-hidden","true");
    document.body.style.overflow="";
    if(pollHandle){clearInterval(pollHandle);pollHandle=null;}
  };

  const fetchFeed=async()=>{
    const response=await fetch(API_BASE+"/notifications",{headers:headers(),cache:"no-store"});
    let data={};try{data=await response.json();}catch(error){}
    if(!response.ok){
      if(response.status===401){
        localStorage.removeItem("amg_token");
        localStorage.removeItem("amg_user");
        location.replace("login.html");
      }
      if(response.status===404){
        throw new Error("AMG notifications are waiting for the backend update. Please try again after the service update is released.");
      }
      throw new Error(data.error||data.message||"Could not load notifications.");
    }
    return Array.isArray(data.notifications)?data.notifications:[];
  };

  const renderCurrent=()=>{
    const nav=panel.querySelector("#amgNotificationNavigation");
    if(!feedItems.length){
      messageList.innerHTML='<div class="amg-notification-empty">There are no current announcements.<br>The notification bell will remain here for future AMG updates.</div>';
      nav.hidden=true;
      return;
    }
    currentIndex=Math.max(0,Math.min(currentIndex,feedItems.length-1));
    const item=feedItems[currentIndex];
    const isPromotion=item.type==="promotion";
    const confetti=isPromotion?Array.from({length:22},(_,index)=>`<span style="--x:${(index*37)%100}%;--s:${10+(index%4)*3}px;--d:${2.8+(index%5)*.35}s;--delay:${(index%7)*.09}s;--drift:${(index%2?1:-1)*(18+(index%6)*9)}px">${['🎉','✨','🎊','⭐'][index%4]}</span>`).join(''):'';
    messageList.innerHTML=`
      <article class="amg-notification-item ${isPromotion?'promotion':''}">
        ${isPromotion?`<div class="amg-promotion-confetti" aria-hidden="true">${confetti}</div><div class="amg-promotion-icon" aria-hidden="true">🎉</div>`:''}
        <h3>${escapeHTML(item.title)}</h3>
        <p>${escapeHTML(item.message)}</p>
        <time datetime="${escapeHTML(item.createdAt||"")}">${item.createdAt?"Posted "+escapeHTML(new Date(item.createdAt).toLocaleString("en-GB")):"AMG announcement"}</time>
      </article>`;
    nav.hidden=feedItems.length<2;
    panel.querySelector("#amgNotificationPosition").textContent=(currentIndex+1)+" of "+feedItems.length;
    panel.querySelector("#amgNotificationPrevious").disabled=currentIndex===0;
    panel.querySelector("#amgNotificationNext").disabled=currentIndex===feedItems.length-1;
  };

  const markCurrentRead=async()=>{
    const item=feedItems[currentIndex];
    if(!item||item.isRead)return;
    try{
      const response=await fetch(API_BASE+"/notifications/"+encodeURIComponent(item.id)+"/read",{
        method:"POST",headers:headers()
      });
      if(response.ok){
        item.isRead=true;
        setUnreadCount(feedItems.filter(entry=>!entry.isRead).length);
        notifyOtherTabs();
      }
    }catch(error){}
  };

  const move=async(delta)=>{
    if(!feedItems.length)return;
    const next=currentIndex+delta;
    if(next<0||next>=feedItems.length)return;
    currentIndex=next;
    renderCurrent();
    await markCurrentRead();
  };

  const refreshOpenFeed=async()=>{
    if(!panel||!panel.classList.contains("open"))return;
    try{
      const latest=await fetchFeed();
      const priorId=feedItems[currentIndex]?.id;
      feedItems=latest;
      const retainedIndex=feedItems.findIndex(item=>String(item.id)===String(priorId));
      currentIndex=retainedIndex>=0?retainedIndex:Math.min(currentIndex,Math.max(0,feedItems.length-1));
      renderCurrent();
      setUnreadCount(feedItems.filter(item=>!item.isRead).length);
      await markCurrentRead();
    }catch(error){
      // Keep already loaded announcements visible during a temporary network error.
    }
  };

  const open=async()=>{
    ensurePanel();
    panel.classList.add("open");
    panel.setAttribute("aria-hidden","false");
    window.AMGPushReady?.then(async push=>{
      if(!push)return;
      const state=await push.status();
      const button=panel.querySelector("#amgPushEnable");
      if(button){
        button.dataset.subscribed=state.subscribed?"true":"false";
        button.textContent=state.subscribed?"Disable mobile alerts":"Enable mobile alerts";
        const status=panel.querySelector("#amgPushStatus");
        if(status)status.textContent=state.message||"";
      }
    }).catch(()=>{});
    document.body.style.overflow="hidden";
    messageList.innerHTML='<div class="amg-notification-empty">Loading announcements…</div>';
    panel.querySelector("#amgNotificationNavigation").hidden=true;
    if(!localStorage.getItem("amg_token")){
      messageList.innerHTML='<div class="amg-notification-error">Please sign in to view your notifications.</div>';
      return;
    }
    try{
      feedItems=await fetchFeed();
      const firstUnread=feedItems.findIndex(item=>!item.isRead);
      currentIndex=firstUnread>=0?firstUnread:0;
      renderCurrent();
      setUnreadCount(feedItems.filter(item=>!item.isRead).length);
      await markCurrentRead();
      if(pollHandle)clearInterval(pollHandle);
      pollHandle=setInterval(refreshOpenFeed,15000);
    }catch(error){
      messageList.innerHTML='<div class="amg-notification-error">'+escapeHTML(error.message)+'</div>';
    }
  };

  const refreshBadge=async()=>{
    if(!localStorage.getItem("amg_token")){setUnreadCount(0);return;}
    try{
      const items=await fetchFeed();
      setUnreadCount(items.filter(item=>!item.isRead).length);
    }catch(error){
       // Preserve the last known unread count during a temporary API/network failure.
    }
  };

  window.AMGNotifications={open,close,refresh:refreshBadge};
  window.showNotifications=open;
  window.showNotification=open;
  document.querySelectorAll(".notification-btn").forEach(button=>{
    if(button.dataset.amgNotificationBound==="true")return;
    button.dataset.amgNotificationBound="true";
    button.addEventListener("click",event=>{event.preventDefault();open();});
  });
  if(syncChannel)syncChannel.addEventListener("message",event=>{
    if(event.data?.type==="refresh")refreshBadge();
  });
  window.addEventListener("storage",event=>{
    if(event.key==="amg_notifications_sync")refreshBadge();
  });
  window.addEventListener("focus",refreshBadge);
  window.addEventListener("pageshow",refreshBadge);
  document.addEventListener("visibilitychange",()=>{
    if(!document.hidden)refreshBadge();
  });
  if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",refreshBadge,{once:true});
  else refreshBadge();
  window.setInterval(refreshBadge,15000);
})();
