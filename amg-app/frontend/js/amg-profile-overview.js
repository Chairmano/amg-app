/* AMG profile account dashboard: verified user details only. */
(() => {
 'use strict';
 const $ = id => document.getElementById(id);
 const money = value => 'GH₵ ' + Number(value || 0).toLocaleString('en-GH',{minimumFractionDigits:2,maximumFractionDigits:2});
 const integer = value => Number(value || 0).toLocaleString('en-GH');
 const safeDate = value => {
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? '—' : d.toLocaleDateString('en-GB',{day:'numeric',month:'long',year:'numeric'});
 };
 const initials = value => String(value || '').trim().split(/\s+/).map(part=>part[0]||'').join('').slice(0,2).toUpperCase() || 'AM';

 function ensurePaymentModal(){
  if($('amgPaymentCodeModal'))return;
  const modal=document.createElement('div');
  modal.id='amgPaymentCodeModal';
  modal.className='amg-payment-modal';
  modal.hidden=true;
  modal.innerHTML=`
   <section class="amg-payment-dialog" role="dialog" aria-modal="true" aria-labelledby="amgPaymentDialogTitle">
    <header class="amg-payment-dialog-head">
     <h2 id="amgPaymentDialogTitle"><i class="fa-solid fa-key"></i> AMG Payment Code</h2>
     <button type="button" class="amg-payment-close" aria-label="Close payment code">×</button>
    </header>
    <div class="amg-payment-dialog-body">
     <div class="amg-payment-code-display">
      <span>Your permanent AMG account code</span>
      <strong id="amgPaymentModalCode">—</strong>
      <button type="button" id="amgCopyPaymentCode"><i class="fa-regular fa-copy"></i> Copy code</button>
     </div>
     <div class="amg-payment-method">
      <h3><i class="fa-solid fa-wallet"></i> Add money to your AMG wallet</h3>
      <p>For a deposit, open your Wallet and use <strong>Add Money</strong>. Complete the secure payment checkout. AMG credits your wallet only after the payment provider confirms success.</p>
     </div>
     <p class="amg-payment-note">This code permanently identifies your AMG account. Each checkout deposit receives its own transaction reference. Direct transfers to a static AMG MoMo number are not enabled yet, so do not send money to a number from another service.</p>
     <a class="amg-payment-wallet-link" href="wallet.html"><i class="fa-solid fa-plus"></i> Go to Wallet</a>
    </div>
   </section>`;
  document.body.appendChild(modal);
  const close=()=>{modal.hidden=true;document.body.style.overflow='';};
  modal.querySelector('.amg-payment-close').addEventListener('click',close);
  modal.addEventListener('click',event=>{if(event.target===modal)close();});
  document.addEventListener('keydown',event=>{if(event.key==='Escape'&&!modal.hidden)close();});
  $('amgCopyPaymentCode').addEventListener('click',async()=>{
   const code=$('amgPaymentModalCode').textContent.trim();
   if(!code||code==='—')return;
   try{
    await navigator.clipboard.writeText(code);
    $('amgCopyPaymentCode').innerHTML='<i class="fa-solid fa-check"></i> Copied';
   }catch(error){
    const input=document.createElement('textarea');input.value=code;input.style.position='fixed';input.style.opacity='0';
    document.body.appendChild(input);input.select();
    const ok=document.execCommand('copy');input.remove();
    $('amgCopyPaymentCode').textContent=ok?'Copied':'Copy unavailable';
   }
   setTimeout(()=>{$('amgCopyPaymentCode').innerHTML='<i class="fa-regular fa-copy"></i> Copy code';},1800);
  });
 }

 function ensureOverview(user){
  const card=document.querySelector('.profile-card');
  if(!card||$('profileOverviewBalance'))return;

  const id=document.querySelector('.profile-card .amg-id');
  const email=document.createElement('p');
  email.className='profile-email';
  email.id='profileHeroEmail';
  if(id)id.insertAdjacentElement('afterend',email);

  const tier=document.createElement('span');
  tier.className='profile-tier-badge';
  tier.id='profileHeroTier';
  card.appendChild(tier);

  const balance=document.createElement('div');
  balance.className='profile-overview-balance';
  balance.id='profileOverviewBalance';
  balance.innerHTML='<div><small>WALLET BALANCE</small><strong id="profileHeroBalance">GH₵ 0.00</strong></div><i class="fa-solid fa-wallet" aria-hidden="true"></i>';
  card.appendChild(balance);

  const payment=document.createElement('button');
  payment.type='button';
  payment.className='profile-payment-code';
  payment.id='openPaymentCode';
  payment.innerHTML='<span class="payment-code-icon"><i class="fa-solid fa-key"></i></span><span class="payment-code-copy"><small>AMG PAYMENT CODE</small><strong id="profilePaymentCodeValue">—</strong><em>Permanent account reference</em></span><i class="fa-solid fa-chevron-right payment-code-chevron"></i>';
  payment.addEventListener('click',()=>{
   ensurePaymentModal();
   $('amgPaymentModalCode').textContent=$('profilePaymentCodeValue').textContent||'—';
   $('amgPaymentCodeModal').hidden=false;
   document.body.style.overflow='hidden';
  });
  card.appendChild(payment);

  const momo=document.createElement('section');
  momo.className='profile-momo-card';
  momo.id='profileMomoCard';
  momo.innerHTML='<header><span class="momo-icon"><i class="fa-solid fa-mobile-screen-button"></i></span><div class="momo-title"><h3>MoMo Number</h3><p>Mobile money contact on your AMG profile</p></div><button type="button" class="momo-edit" id="editMomoNumber"><i class="fa-solid fa-pen"></i> Edit</button></header><div class="momo-contact-row"><span class="momo-phone-icon"><i class="fa-solid fa-phone"></i></span><div><strong id="profileMomoPhone">—</strong><small>Account contact number</small></div></div><p class="momo-hint">Direct MoMo auto-matching will be enabled after AMG completes merchant payment and number-verification setup.</p>';
  momo.querySelector('#editMomoNumber').addEventListener('click',()=>{if(typeof window.toggleEdit==='function')window.toggleEdit(true);});
  card.insertAdjacentElement('afterend',momo);

  const stats=document.createElement('section');
  stats.className='profile-metrics';
  stats.id='profileMetrics';
  stats.innerHTML='<article class="profile-metric"><div class="metric-icon"><i class="fa-solid fa-cart-shopping"></i></div><small>Orders</small><strong id="profileOrders">—</strong><span id="profileOrdersCaption">Purchase history</span></article><article class="profile-metric"><div class="metric-icon"><i class="fa-solid fa-wallet"></i></div><small>Deposits</small><strong id="profileDeposits">—</strong><span>Verified wallet deposits</span></article><article class="profile-metric"><div class="metric-icon"><i class="fa-solid fa-arrow-trend-up"></i></div><small>Total spent</small><strong id="profileSpent">—</strong><span>Recorded successful purchases</span></article><article class="profile-metric"><div class="metric-icon"><i class="fa-regular fa-calendar"></i></div><small>Member</small><strong id="profileMemberDays">—</strong><span id="profileMemberSince">Membership duration</span></article>';
  momo.insertAdjacentElement('afterend',stats);

  const info=document.querySelector('.info');
  if(info){
   const rank=document.createElement('section');
   rank.className='profile-rank-card';
   rank.id='profileRankCard';
   rank.innerHTML='<h3><i class="fa-solid fa-shield-halved"></i> Account Overview</h3><p id="profileRankText">Your verified AMG account information is shown below.</p>';
   stats.insertAdjacentElement('afterend',rank);
  }
  ensurePaymentModal();
 }

 function update(user){
  ensureOverview(user);
  if(!$('profileHeroBalance'))return;

  const email=user.email||'';
  $('profileHeroBalance').textContent=money(user.balance);
  $('profileHeroEmail').textContent=email;
  const tier=String(user.agentTier||user.agent_tier||user.tier||'bronze').toUpperCase();
  $('profileHeroTier').textContent=tier+' MEMBER';
  $('profilePaymentCodeValue').textContent=user.paymentCode||'—';
  $('amgPaymentModalCode').textContent=user.paymentCode||'—';
  $('profileMomoPhone').textContent=user.phone||'No number saved';

  const orderCount=user.totalOrders??user.total_orders??user.ordersCount;
  $('profileOrders').textContent=orderCount==null?'—':integer(orderCount);
  $('profileOrdersCaption').textContent=orderCount==null?'Order count not supplied by account API':'Recorded purchases';
  $('profileDeposits').textContent=money(user.totalDeposits??user.total_deposits??0);
  $('profileSpent').textContent=money(user.totalSpent??user.total_spent??0);

  const created=user.createdAt||user.created_at;
  if(created){
   const parsed=new Date(created);
   if(!Number.isNaN(parsed.getTime())){
    const days=Math.max(0,Math.floor((Date.now()-parsed.getTime())/86400000));
    $('profileMemberDays').textContent=integer(days)+' days';
    $('profileMemberSince').textContent='Since '+safeDate(created);
   }
  }
  const role=String(user.role||'Customer').replace(/^./,c=>c.toUpperCase());
  $('profileRankText').textContent=role+' account. AMG displays account ranking only when verified ranking information is available.';
 }

 const originalRender=window.renderUser;
 if(typeof originalRender==='function'){
  window.renderUser=function(user){originalRender(user);update(user);};
 }
 const originalLoad=window.loadWallet;
 if(typeof originalLoad==='function'){
  window.loadWallet=async function(){await originalLoad();if(window.currentUser)update(window.currentUser);};
 }
 if(document.readyState==='loading'){
  document.addEventListener('DOMContentLoaded',()=>{if(window.currentUser)update(window.currentUser);},{once:true});
 }else if(window.currentUser)update(window.currentUser);
})();