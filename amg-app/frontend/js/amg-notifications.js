/*
 * Customer notification panel for AMG broadcast messages.
 * Broadcast content is loaded from the authenticated API.
 */
(() => {
  "use strict";
  const API_BASE="https://amg-app-1.onrender.com/api";
  let panel=null,messageList=null,unreadCount=0;

  const escapeHTML=value=>String(value??"").replace(/[&<>"']/g,char=>({
    "&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"
  }[char]));
  const headers=()=>({"Authorization":"Bearer "+(localStorage.getItem("amg_token")||"")});

  const setUnreadCount=count=>{
    unreadCount=Math.max(0,Number(count)||0);
    document.querySelectorAll(".notification-dot").forEach(dot=>{
      dot.classList.toggle("is-visible",unreadCount>0);
      dot.setAttribute("aria-hidden",unreadCount>0?"false":"true");
      dot.title=unreadCount>0?unreadCount+" unread notification(s)":"";
    });
  };

  const ensurePanel=()=>{
    if(panel)return;
    const style=document.createElement("style");
    style.id="amg-notifications-style";
    style.textContent=`
      .notification-dot{display:none!important}
      .notification-dot.is-visible{display:block!important}
      .amg-notification-overlay{
        position:fixed;inset:0;z-index:2200;display:none;align-items:center;justify-content:center;
        padding:20px;background:rgba(2,8,20,.68);-webkit-backdrop-filter:blur(8px);backdrop-filter:blur(8px)
      }
      .amg-notification-overlay.open{display:flex}
      .amg-notification-panel{
        width:min(100%,540px);max-height:min(82vh,720px);overflow:hidden;display:flex;flex-direction:column;
        border:1px solid rgba(234,179,8,.22);border-radius:22px;color:#f4f7ff;
        background:linear-gradient(145deg,#10234a,#071633);box-shadow:0 24px 70px rgba(0,0,0,.42)
      }
      .amg-notification-head{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:19px 20px;border-bottom:1px solid rgba(255,255,255,.1)}
      .amg-notification-head h2{margin:0;font-size:17px;font-weight:800}
      .amg-notification-head p{margin:5px 0 0;color:#aebbd2;font-size:10px}
      .amg-notification-close{width:36px;height:36px;flex:0 0 36px;border:1px solid rgba(255,255,255,.16);border-radius:11px;color:#fff;background:rgba(255,255,255,.07);font-size:17px;cursor:pointer}
      .amg-notification-list{overflow-y:auto;padding:14px;overscroll-behavior:contain}
      .amg-notification-item{padding:15px;margin-bottom:10px;border:1px solid rgba(255,255,255,.11);border-radius:14px;background:rgba(255,255,255,.055)}
      .amg-notification-item:last-child{margin-bottom:0}
      .amg-notification-item h3{margin:0 0 8px;color:#f8cf54;font-size:13px}
      .amg-notification-item p{margin:0;color:#e1e9f6;font-size:12px;line-height:1.65;white-space:pre-wrap;overflow-wrap:anywhere}
      .amg-notification-item time{display:block;margin-top:11px;color:#91a4c3;font-size:9px}
      .amg-notification-empty,.amg-notification-error{padding:35px 18px;text-align:center;color:#b6c4da;font-size:12px;line-height:1.7}
      body.light .amg-notification-panel{color:#172337;background:linear-gradient(145deg,#fff,#f0f3f8);border-color:rgba(164,123,47,.24)}
      body.light .amg-notification-head{border-bottom-color:#e2e7ef}
      body.light .amg-notification-head p,body.light .amg-notification-item time{color:#718096}
      body.light .amg-notification-close{color:#172337;border-color:#dfe4eb;background:#f7f8fa}
      body.light .amg-notification-item{background:#fff;border-color:#e1e7f0}
      body.light .amg-notification-item h3{color:#936d18}
      body.light .amg-notification-item p{color:#34445a}
      body.light .amg-notification-empty,body.light .amg-notification-error{color:#64748b}
      @media(max-width:540px){.amg-notification-overlay{align-items:flex-end;padding:0}.amg-notification-panel{width:100%;max-height:82dvh;border-radius:20px 20px 0 0;padding-bottom:env(safe-area-inset-bottom)}}
    `;
    document.head.appendChild(style);
    panel=document.createElement("div");
    panel.className="amg-notification-overlay";
    panel.setAttribute("aria-hidden","true");
    panel.innerHTML=`
      <section class="amg-notification-panel" role="dialog" aria-modal="true" aria-labelledby="amgNotificationTitle">
        <header class="amg-notification-head">
          <div><h2 id="amgNotificationTitle">Notifications</h2><p>Updates and announcements from AMG</p></div>
          <button type="button" class="amg-notification-close" aria-label="Close notifications">×</button>
        </header>
        <div class="amg-notification-list" id="amgNotificationList" aria-live="polite">
          <div class="amg-notification-empty">Loading announcements…</div>
        </div>
      </section>`;
    document.body.appendChild(panel);
    messageList=panel.querySelector("#amgNotificationList");
    panel.addEventListener("click",event=>{
      if(event.target===panel||event.target.closest(".amg-notification-close"))close();
    });
    document.addEventListener("keydown",event=>{
      if(event.key==="Escape"&&panel.classList.contains("open"))close();
    });
  };

  const close=()=>{
    if(!panel)return;
    panel.classList.remove("open");
    panel.setAttribute("aria-hidden","true");
    document.body.style.overflow="";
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
      throw new Error(data.error||data.message||"Could not load notifications.");
    }
    return Array.isArray(data.notifications)?data.notifications:[];
  };

  const renderFeed=items=>{
    if(!items.length){
      messageList.innerHTML='<div class="amg-notification-empty">There are no current announcements.<br>The notification bell will remain here for future AMG updates.</div>';
      return;
    }
    messageList.innerHTML=items.map(item=>`
      <article class="amg-notification-item">
        <h3>${escapeHTML(item.title)}</h3><p>${escapeHTML(item.message)}</p>
        <time datetime="${escapeHTML(item.createdAt||"")}">${item.createdAt?"Posted "+escapeHTML(new Date(item.createdAt).toLocaleString("en-GB")):"AMG announcement"}</time>
      </article>`).join("");
  };

  const open=async()=>{
    ensurePanel();
    panel.classList.add("open");
    panel.setAttribute("aria-hidden","false");
    document.body.style.overflow="hidden";
    messageList.innerHTML='<div class="amg-notification-empty">Loading announcements…</div>';
    if(!localStorage.getItem("amg_token")){
      messageList.innerHTML='<div class="amg-notification-error">Please sign in to view your notifications.</div>';
      return;
    }
    try{
      const items=await fetchFeed();
      renderFeed(items);
      const unread=items.filter(item=>!item.isRead);
      setUnreadCount(unread.length);
      if(unread.length){
        const results=await Promise.all(unread.map(async item=>{
          try{
            const response=await fetch(API_BASE+"/notifications/"+encodeURIComponent(item.id)+"/read",{method:"POST",headers:headers()});
            return response.ok;
          }catch(error){return false;}
        }));
        setUnreadCount(unread.length-results.filter(Boolean).length);
      }
    }catch(error){
      messageList.innerHTML='<div class="amg-notification-error">'+escapeHTML(error.message)+'</div>';
    }
  };

  const refreshBadge=async()=>{
    if(!localStorage.getItem("amg_token")){setUnreadCount(0);return;}
    try{
      const items=await fetchFeed();
      setUnreadCount(items.filter(item=>!item.isRead).length);
    }catch(error){setUnreadCount(0);}
  };

  window.AMGNotifications={open,close,refresh:refreshBadge};
  window.showNotifications=open;
  window.showNotification=open;
  if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",refreshBadge,{once:true});
  else refreshBadge();
})();
