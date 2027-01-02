(()=>{
'use strict';
if(window.AMGOnboardingLoaded)return;
window.AMGOnboardingLoaded=true;
const page=()=>location.pathname.split('/').pop().toLowerCase();
const userKey=()=>{let u={};try{u=JSON.parse(localStorage.getItem('amg_user')||'{}')||{}}catch(e){}return String(u.id||u.amgId||u.amg_id||u.email||'customer')};
const storageKey=()=> 'amg_tour_completed_'+userKey();
const steps=[
 {page:'dashboard.html',selector:'.wallet-card',title:'Your AMG dashboard',body:'This is your home screen. Your wallet balance, shortcuts, recent activity and account overview are all collected here.'},
 {page:'dashboard.html',selector:'.order-grid',title:'Place a new order',body:'Choose a service here. Select a network for data bundles or open Checkers for available exam checker products. Follow the prompts and confirm the recipient details before paying.'},
 {page:'dashboard.html',selector:'#monazLauncher',title:'Meet Monaz AI',body:'Tap Monaz whenever you need a hand. Ask simple questions about your wallet, today’s orders, delivery status and how to use AMG. Monaz can guide you without showing private company information.'},
 {page:'games.html',selector:'main',title:'Find your games',body:'Open Games to browse the available games and choose one to play. Games are separate from purchases; you do not need to place an order to explore them.'},
 {page:'wallet.html',selector:'#walletBalance',title:'Your wallet',body:'Your wallet page shows your available balance. Use the deposit area to add funds, or the withdrawal area to submit a withdrawal request where available.'},
 {page:'transactions.html',selector:'#transactionBody, #summaryIn',title:'Track your money',body:'Transactions lists wallet activity and purchases. Use the search and filters to find a payment, check its status, and open the details or receipt.'},
 {page:'orders.html',selector:'#orders, #orderCount',title:'Track your service orders',body:'Your Orders page lists service purchases and delivery status. Open an order to view its details and refresh the status when a delivery is still pending.'},
 {page:'orders.html',selector:'[data-amg-delivery-tracker]',title:'Live delivery tracker',body:'See the latest delivery estimate and follow your own order through received, processing and delivered. Estimates are approximate; your personal order status is the important update.'},
 {page:'profile.html',selector:'#profileName, #editForm',title:'Profile and account security',body:'Your profile contains your account details and security options. You can update your information and manage your password or passkeys here.'},
 {page:'profile.html',selector:'[data-amg-support]',title:'Need help?',body:'The Support Center is in the customer menu. Open its options to find AMG support channels. You can return to this guide at any time from the same menu.'}
];
let index=Number(sessionStorage.getItem('amg_tour_index')||0),panel=null,shade=null,highlight=null;
function ensureUI(){
 if(panel)return;
 const style=document.createElement('style');
 style.textContent=`
 #amg-tour-shade{position:fixed;inset:0;background:rgba(3,8,20,.62);z-index:3000;pointer-events:none}
 #amg-tour-panel{position:fixed;z-index:3002;left:50%;bottom:max(22px,env(safe-area-inset-bottom));transform:translateX(-50%);width:min(440px,calc(100vw - 28px));padding:20px;border:1px solid rgba(234,179,8,.42);border-radius:18px;background:#101c30;color:#f4f7ff;box-shadow:0 22px 70px rgba(0,0,0,.48);font:500 13px Inter,Arial,sans-serif}
 #amg-tour-panel .tour-kicker{font-size:9px;letter-spacing:1.5px;text-transform:uppercase;color:#f8cf54;font-weight:900}
 #amg-tour-panel h2{font-size:18px;margin:9px 0;color:#fff}
 #amg-tour-panel p{font-size:12px;line-height:1.65;color:#c3cee0;margin:0}
 #amg-tour-panel .tour-actions{display:flex;align-items:center;gap:8px;margin-top:17px}
 #amg-tour-panel button{border:1px solid #34445e;border-radius:9px;padding:10px 13px;background:#192a43;color:#eaf0fb;font-weight:800;font-size:11px}
 #amg-tour-panel button.primary{margin-left:auto;background:linear-gradient(120deg,#eab308,#f8cf54);border:0;color:#172337}
 #amg-tour-panel .tour-progress{height:4px;border-radius:9px;background:#26364e;margin-top:14px;overflow:hidden}
 #amg-tour-panel .tour-progress span{display:block;height:100%;background:#eab308;transition:width .2s}
 .amg-tour-highlight{position:relative!important;z-index:3001!important;outline:3px solid #f8cf54!important;outline-offset:5px!important;border-radius:12px!important;box-shadow:0 0 0 7px rgba(248,207,84,.18)!important}
 @media(prefers-reduced-motion:no-preference){#amg-tour-panel{animation:amgTourIn .22s ease-out}@keyframes amgTourIn{from{opacity:0;transform:translate(-50%,12px)}to{opacity:1;transform:translate(-50%,0)}}}
 `;
 document.head.appendChild(style);
 shade=document.createElement('div');shade.id='amg-tour-shade';
 panel=document.createElement('section');panel.id='amg-tour-panel';panel.setAttribute('role','dialog');panel.setAttribute('aria-modal','true');panel.setAttribute('aria-live','polite');
 document.body.append(shade,panel);
}
function clearHighlight(){if(highlight){highlight.classList.remove('amg-tour-highlight');highlight=null}}
function render(){
 ensureUI();clearHighlight();
 const step=steps[index];
 const target=document.querySelector(step.selector);
 if(target){highlight=target;target.classList.add('amg-tour-highlight');target.scrollIntoView({behavior:'smooth',block:'center'});}
 panel.innerHTML=`<div class="tour-kicker">AMG QUICK TOUR · STEP ${index+1} OF ${steps.length}</div><h2>${step.title}</h2><p>${step.body}</p><div class="tour-actions"><button type="button" data-tour-skip>Skip tour</button><button type="button" data-tour-back ${index===0?'disabled':''}>Back</button><button type="button" class="primary" data-tour-next>${index===steps.length-1?'Finish':'Next'}</button></div><div class="tour-progress"><span style="width:${((index+1)/steps.length)*100}%"></span></div>`;
 panel.querySelector('[data-tour-skip]').onclick=finish;
 panel.querySelector('[data-tour-back]').onclick=()=>{if(index>0){index--;goToStep()}};
 panel.querySelector('[data-tour-next]').onclick=()=>{if(index===steps.length-1){finish();return}index++;goToStep()};
}
function goToStep(){
 const step=steps[index];
 if(page()!==step.page){sessionStorage.setItem('amg_tour_pending','1');location.href=step.page;return}
 render();
}
function finish(){
 clearHighlight();panel?.remove();shade?.remove();panel=null;shade=null;
 sessionStorage.removeItem('amg_tour_pending');
 try{localStorage.setItem(storageKey(),'1')}catch(e){}
}
function start(){index=0;goToStep()}
window.AMGOnboarding={start,finish};
document.addEventListener('amg:start-tour',start);
if(page()==='dashboard.html'&&!localStorage.getItem(storageKey())){setTimeout(start,900)}
if(sessionStorage.getItem('amg_tour_pending')==='1'){sessionStorage.removeItem('amg_tour_pending');setTimeout(render,450)}
})();