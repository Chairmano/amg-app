(()=>{
'use strict';
if(!document.body.classList.contains('amg-customer-page'))return;
if(!window.AMGPushReady){
 window.AMGPushReady=new Promise(resolve=>{
  if(window.AMGPush)return resolve(window.AMGPush);
  let pushScript=document.querySelector('script[data-amg-push-client]');
  if(!pushScript){
   pushScript=document.createElement('script');
   pushScript.src='/js/amg-push.js';
   pushScript.dataset.amgPushClient='true';
   document.head.appendChild(pushScript);
  }
  pushScript.addEventListener('load',()=>resolve(window.AMGPush||null),{once:true});
  pushScript.addEventListener('error',()=>resolve(null),{once:true});
 });
}
const page=(location.pathname.split('/').pop()||'dashboard.html').toLowerCase();
const active=page==='wallet.html'?'wallet':page==='services.html'?'services':page==='transactions.html'?'transactions':page==='orders.html'?'orders':page==='games.html'?'games':page==='profile.html'?'profile':'dashboard';
document.querySelectorAll('#sideMenu,#sidebar,#menuOverlay,#sidebarOverlay,.menu-overlay,.sidebar-overlay').forEach(node=>node.remove());
const overlay=document.createElement('div');
overlay.id='amgCustomerSidebarOverlay';overlay.className='amg-customer-sidebar-overlay';overlay.setAttribute('aria-hidden','true');
const drawer=document.createElement('aside');
drawer.id='amgCustomerSidebar';drawer.className='amg-customer-sidebar';drawer.setAttribute('aria-label','Customer navigation');
drawer.innerHTML=`
 <div class="sidebar-head">
  <div class="sidebar-brand">
   <div class="sidebar-brand-icon"><i class="fa-solid fa-shield-halved"></i></div>
   <div><h3>Dashboard</h3><p>CUSTOMER MENU</p></div>
  </div>
  <button class="close-menu" type="button" data-amg-close aria-label="Close menu"><i class="fa-solid fa-xmark"></i></button>
 </div>
 <div class="user-panel">
  <div class="user-avatar" id="sidebarAvatar">AM</div>
  <div class="user-details"><h4 id="sidebarName">AMG Customer</h4><p id="sidebarId">Customer Account</p></div>
 </div>
 <nav class="sidebar-nav">
  <div class="nav-label">Main Menu</div>
  <a class="nav-link" data-page="dashboard" href="dashboard.html"><i class="fa-solid fa-house"></i> Dashboard</a>
  <a class="nav-link" data-page="services" href="services.html"><i class="fa-solid fa-layer-group"></i> All Services</a>
  <a class="nav-link" data-page="wallet" href="wallet.html"><i class="fa-solid fa-wallet"></i> My Wallet</a>
  <a class="nav-link" data-page="transactions" href="transactions.html"><i class="fa-solid fa-clock-rotate-left"></i> Transactions</a>\n  <a class="nav-link" data-page="orders" href="orders.html"><i class="fa-solid fa-receipt"></i> My Orders</a>\n  <a class="nav-link" data-page="games" href="games.html"><i class="fa-solid fa-gamepad"></i> Games</a>\n  <button class="nav-link" type="button" data-amg-start-tour><i class="fa-solid fa-circle-play"></i> Getting Started Guide</button>
  <div class="sidebar-section">
   <div class="nav-label">Account</div>
   <a class="nav-link" data-page="profile" href="profile.html"><i class="fa-solid fa-user"></i> My Profile</a>
   <button class="nav-link" type="button" data-amg-notifications><i class="fa-solid fa-bell"></i> Notifications <span class="amg-sidebar-unread-count" data-amg-notification-count hidden></span></button>
   <button class="nav-link" type="button" data-amg-push-enable><i class="fa-solid fa-mobile-screen-button"></i> Mobile push alerts</button>
   <button class="nav-link" type="button" data-amg-support><i class="fa-solid fa-headset"></i> Support Center <i class="fa-solid fa-chevron-down" aria-hidden="true" style="margin-left:auto"></i></button>
   <div class="amg-support-options" data-amg-support-options hidden style="padding:4px 0 8px 34px">
    <a class="nav-link" href="https://whatsapp.com/channel/0029VbB34lt47XeGmG2Oof0m" target="_blank" rel="noopener noreferrer"><i class="fa-brands fa-whatsapp"></i> WhatsApp Channel</a>
    <a class="nav-link" href="mailto:amgappgh@gmail.com?subject=AMG%20Customer%20Support"><i class="fa-regular fa-envelope"></i> Email Support</a>
   </div>
  </div>
  <div class="sidebar-section">
   <div class="nav-label">Preferences</div>
   <div class="preference-row"><span><i class="fa-solid fa-moon"></i> Dark Mode</span><button class="toggle-switch" id="themeSwitch" type="button" aria-label="Toggle dark mode"></button></div>
  </div>
 </nav>
 <div class="sidebar-bottom"><button class="nav-link logout-btn" type="button" data-amg-logout><i class="fa-solid fa-right-from-bracket"></i> Logout</button></div>
`;
drawer.querySelectorAll('[data-page]').forEach(link=>{
 const isActive=link.dataset.page===active;
 link.classList.toggle('active',isActive);
 if(isActive)link.setAttribute('aria-current','page');
});
document.body.append(overlay,drawer);
let triggers=[...document.querySelectorAll('.menu-toggle,.menu-btn')];
if(!triggers.length){
 const target=document.querySelector('.top-actions,.topbar-actions,.header-actions');
 if(target){
  const button=document.createElement('button');
  button.type='button';button.className='icon-btn menu-toggle';
  button.setAttribute('aria-label','Open menu');button.innerHTML='<i class="fa-solid fa-bars"></i>';
  target.appendChild(button);triggers.push(button);
 }
}
let opened=false;
function close(){
 opened=false;drawer.classList.remove('open');overlay.classList.remove('show');
 overlay.setAttribute('aria-hidden','true');document.body.style.overflow='';
 triggers.forEach(button=>{button.setAttribute('aria-expanded','false');button.setAttribute('aria-label','Open menu')});
}
function open(){
 opened=true;drawer.classList.add('open');overlay.classList.add('show');
 overlay.setAttribute('aria-hidden','false');document.body.style.overflow='hidden';
 triggers.forEach(button=>{button.setAttribute('aria-expanded','true');button.setAttribute('aria-label','Close menu')});
}
function toggle(){opened?close():open()}
window.openMenu=open;window.closeMenu=close;window.toggleMenu=toggle;
window.toggleSidebar=toggle;window.closeSidebar=close;
triggers.forEach(button=>{
 button.removeAttribute('onclick');
 button.setAttribute('aria-controls','amgCustomerSidebar');
 button.setAttribute('aria-expanded','false');
 button.addEventListener('click',toggle);
});
overlay.addEventListener('click',close);
drawer.querySelector('[data-amg-close]').addEventListener('click',close);
drawer.querySelector('[data-amg-start-tour]').addEventListener('click',()=>{close();document.dispatchEvent(new CustomEvent('amg:start-tour'));});\ndrawer.querySelector('[data-amg-support]').addEventListener('click',()=>{const options=drawer.querySelector('[data-amg-support-options]');options.hidden=!options.hidden;});
drawer.querySelector('[data-amg-notifications]').addEventListener('click',()=>{
 close();window.AMGNotifications?.open?.();
});
drawer.querySelector('[data-amg-push-enable]').addEventListener('click',async event=>{
 const button=event.currentTarget;
 button.disabled=true;
 try{
  const push=await (window.AMGPushReady||Promise.resolve(window.AMGPush));
  if(!push)throw new Error('Notification controls could not load. Refresh and try again.');
  const subscribed=button.dataset.subscribed==='true';
  const result=subscribed?await push.disable():await push.enable();
  if(result?.success)button.dataset.subscribed=subscribed?'false':'true';
  button.innerHTML='<i class="fa-solid fa-mobile-screen-button"></i> '+(result?.success?(subscribed?'Enable mobile push alerts':'Mobile push alerts enabled'):'Mobile push alerts');
  if(result?.message){button.title=result.message;alert(result.message);}
 }catch(error){button.title=error.message||'Could not update mobile alerts.';}
 finally{button.disabled=false;}
});
drawer.querySelector('[data-amg-logout]').addEventListener('click',()=>{
 if(!confirm('Are you sure you want to log out?'))return;
 const token=localStorage.getItem('amg_token');
 localStorage.removeItem('amg_token');localStorage.removeItem('amg_user');
 try{fetch('https://amg-app-1.onrender.com/api/auth/logout',{method:'POST',headers:{Authorization:'Bearer '+(token||'')}}).catch(()=>{})}catch(error){}
 location.replace('login.html');
});
function updateUser(){
 let user=null;try{user=JSON.parse(localStorage.getItem('amg_user')||'null')}catch(error){}
 const name=String(user?.fullName||user?.full_name||user?.name||'AMG Customer').trim();
 const initials=name.split(/\s+/).filter(Boolean).map(word=>word[0]).join('').slice(0,2).toUpperCase()||'AM';
 drawer.querySelector('#sidebarAvatar').textContent=initials;
 drawer.querySelector('#sidebarName').textContent=name;
 drawer.querySelector('#sidebarId').textContent='AMG ID: '+(user?.amgId||user?.amg_id||'Customer Account');
}
function setTheme(light){
 document.body.classList.toggle('light',light);
 try{localStorage.setItem('amg_theme',light?'light':'dark')}catch(error){}
 document.querySelectorAll('#themeIcon,.theme-btn i,.theme-button i,#themeToggle i,.header-btn:not(.notification-btn) i').forEach(icon=>{
  icon.className=light?'fa-solid fa-sun':'fa-solid fa-moon';
 });
 drawer.querySelector('#themeSwitch').classList.toggle('on',!light);
 const meta=document.querySelector('meta[name="theme-color"]');
 if(meta)meta.content=light?'#f3f5f9':'#080d18';
 document.dispatchEvent(new CustomEvent('amg:theme-change',{detail:{theme:light?'light':'dark'}}));
}
window.applySavedTheme=()=>setTheme((localStorage.getItem('amg_theme')||'dark')==='light');
window.updateThemeControls=()=>setTheme(document.body.classList.contains('light'));
window.applyTheme=()=>setTheme((localStorage.getItem('amg_theme')||'dark')==='light');
window.toggleTheme=()=>setTheme(!document.body.classList.contains('light'));
drawer.querySelector('#themeSwitch').addEventListener('click',window.toggleTheme);
updateUser();
setTheme((localStorage.getItem('amg_theme')||'dark')==='light');
window.AMGPushReady?.then(async push=>{
 if(!push)return;
 const state=await push.status();
 const button=drawer.querySelector('[data-amg-push-enable]');
 if(button){
  button.dataset.subscribed=state.subscribed?'true':'false';
  button.innerHTML='<i class="fa-solid fa-mobile-screen-button"></i> '+(state.subscribed?'Disable mobile push alerts':'Mobile push alerts');
 }
}).catch(()=>{});
document.addEventListener('keydown',event=>{if(event.key==='Escape')close()});
window.addEventListener('storage',event=>{
 if(event.key==='amg_user')updateUser();
 if(event.key==='amg_theme')setTheme(event.newValue==='light');
});
window.AMGCustomerShell={open,close,toggle,setTheme};
window.AMGNotifications?.refresh?.();
})();