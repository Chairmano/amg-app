/* Build a DataMart-inspired account overview from verified AMG profile and transaction data. */
(() => {
 'use strict';
 const $ = id => document.getElementById(id);
 const money = value => 'GH₵' + Number(value || 0).toLocaleString('en-GH',{minimumFractionDigits:2,maximumFractionDigits:2});
 const integer = value => Number(value || 0).toLocaleString('en-GH');
 const safeDate = value => { const d=new Date(value); return Number.isNaN(d.getTime())?'—':d.toLocaleDateString('en-GB',{day:'numeric',month:'long',year:'numeric'}); };
 function ensureOverview(user){
  const card=document.querySelector('.profile-card');
  if(!card||$('profileOverviewBalance'))return;
  const balance=document.createElement('div');
  balance.className='profile-overview-balance';balance.id='profileOverviewBalance';
  balance.innerHTML='<div><small>WALLET BALANCE</small><strong id="profileHeroBalance">GH₵0.00</strong><span id="profileHeroTier">AMG Member</span></div><span id="profileHeroEmail"></span>';
  card.appendChild(balance);
  const stats=document.createElement('section');stats.className='profile-metrics';stats.id='profileMetrics';
  stats.innerHTML='<article class="profile-metric"><div class="metric-icon"><i class="fa-solid fa-cart-shopping"></i></div><small>Orders</small><strong id="profileOrders">—</strong><span id="profileOrdersCaption">Purchase history</span></article><article class="profile-metric"><div class="metric-icon"><i class="fa-solid fa-wallet"></i></div><small>Deposits</small><strong id="profileDeposits">—</strong><span id="profileDepositCount">Verified deposits</span></article><article class="profile-metric"><div class="metric-icon"><i class="fa-solid fa-arrow-trend-up"></i></div><small>Total spent</small><strong id="profileSpent">—</strong><span>Successful purchases</span></article><article class="profile-metric"><div class="metric-icon"><i class="fa-regular fa-calendar"></i></div><small>Member</small><strong id="profileMemberDays">—</strong><span id="profileMemberSince">Membership duration</span></article>';
  card.insertAdjacentElement('afterend',stats);
  const info=document.querySelector('.info');
  if(info){
   const rank=document.createElement('section');rank.className='profile-rank-card';rank.id='profileRankCard';
   rank.innerHTML='<h3><i class="fa-solid fa-medal"></i> Account Overview</h3><p id="profileRankText">Your account details are shown here. Ranking is displayed only when verified ranking data is available.</p>';
   stats.insertAdjacentElement('afterend',rank);
  }
 }
 function update(user){
  ensureOverview(user);
  if(!$('profileHeroBalance'))return;
  const email=user.email||'';
  $('profileHeroBalance').textContent=money(user.balance);
  $('profileHeroEmail').textContent=email;
  const tier=String(user.agentTier||user.agent_tier||user.tier||user.membershipTier||'AMG Member');
  $('profileHeroTier').textContent=tier.charAt(0).toUpperCase()+tier.slice(1)+' membership';
  const orderCount=user.totalOrders??user.total_orders??user.ordersCount;\n  $('profileOrders').textContent=orderCount==null?'—':integer(orderCount);\n  $('profileOrdersCaption').textContent=orderCount==null?'Order count not supplied by account API':'Recorded purchases';
  $('profileDeposits').textContent=money(user.totalDeposits??user.total_deposits??0);
  $('profileSpent').textContent=money(user.totalSpent??user.total_spent??0);
  const created=user.createdAt||user.created_at;
  if(created){const days=Math.max(0,Math.floor((Date.now()-new Date(created).getTime())/86400000));$('profileMemberDays').textContent=integer(days)+'d';$('profileMemberSince').textContent='Since '+safeDate(created);}
  const role=String(user.role||'Customer').replace(/^./,c=>c.toUpperCase());
  $('profileRankText').textContent=role+' account. Verified ranking information will appear here when AMG provides it.';
 }
 const originalRender=window.renderUser;
 if(typeof originalRender==='function'){
  window.renderUser=function(user){originalRender(user);update(user);};
 }
 const originalLoad=window.loadWallet;
 if(typeof originalLoad==='function'){
  window.loadWallet=async function(){await originalLoad();if(window.currentUser)update(window.currentUser);};
 }
 if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',()=>{if(window.currentUser)update(window.currentUser);},{once:true});
 else if(window.currentUser)update(window.currentUser);
})();
