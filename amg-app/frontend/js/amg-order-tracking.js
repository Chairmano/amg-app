(()=>{
'use strict';
const API='https://amg-app-1.onrender.com/api';
const params=new URLSearchParams(location.search);
const accountMode=params.get('scope')==='account';
const $=id=>document.getElementById(id);
let lookupMode='phone';
const token=()=>localStorage.getItem('amg_token')||'';
const authHeaders=()=>({'Authorization':'Bearer '+token()});
const escapeStatus=value=>String(value||'').replace(/_/g,' ');
function setFeedback(message,isError=false){
 const el=$('trackingFeedback');el.textContent=message||'';el.classList.toggle('error',Boolean(isError));
}
function money(value){
 const n=Number(value);if(!Number.isFinite(n))return '—';
 return new Intl.NumberFormat('en-GH',{style:'currency',currency:'GHS',minimumFractionDigits:2}).format(n);
}
function dateTime(value){
 if(!value)return 'Date not available';
 const date=new Date(value);return Number.isNaN(date.getTime())?'Date not available':date.toLocaleString('en-GB',{dateStyle:'medium',timeStyle:'short'});
}
function statusClass(status){
 const value=String(status||'processing').toLowerCase();
 if(value==='delivered')return 'delivered';
 if(['failed','delivery_failed'].includes(value))return 'failed';
 if(value==='refunded')return 'refunded';
 if(value==='cancelled')return 'cancelled';
 if(['pending','waiting'].includes(value))return 'pending';
 return 'processing';
}
function statusLabel(status){
 const value=String(status||'processing').toLowerCase();
 const labels={delivered:'Delivered',processing:'Processing',pending:'Pending',waiting:'Waiting',failed:'Delivery Failed',delivery_failed:'Delivery Failed',refunded:'Refunded',cancelled:'Cancelled'};
 return labels[value]||escapeStatus(value);
}
function make(tag,className,text){
 const element=document.createElement(tag);
 if(className)element.className=className;
 if(text!==undefined)element.textContent=String(text);
 return element;
}
function orderDetails(order){
 return [
  accountMode ? 'AMG ACCOUNT ORDER' : 'AMG QUICK PURCHASE ORDER',
  'Reference: '+(order.reference||'—'),
  'Product: '+(order.product||'Quick Purchase'),
  'Service: '+(order.serviceLabel||order.service||'—'),
  'Network / Type: '+(order.network||'—'),
  'Recipient: '+(order.recipient||'—'),
  'Amount: '+money(order.amount),
  'Purchased: '+dateTime(order.purchaseDate),
  'Delivery status: '+statusLabel(order.deliveryStatus),
  'Delivered: '+(order.deliveredAt?dateTime(order.deliveredAt):'Not yet confirmed'),
  'Last updated: '+dateTime(order.lastUpdatedAt)
 ].join('\n');
}
async function copyText(value){
 try{
  if(navigator.clipboard&&window.isSecureContext){await navigator.clipboard.writeText(value);return true;}
 }catch(error){}
 try{
  const area=document.createElement('textarea');area.value=value;area.style.position='fixed';area.style.opacity='0';
  document.body.appendChild(area);area.select();const ok=document.execCommand('copy');area.remove();return ok;
 }catch(error){return false;}
}
function addMeta(container,label,value){
 const item=make('div','');
 item.append(make('small','',label),make('b','',value));
 container.appendChild(item);
}
function renderOrder(order){
 const card=make('article','tracking-card');card.dataset.reference=order.reference||'';
 const top=make('div','order-top');
 const product=make('div','order-product');
 product.append(make('strong','',order.product||order.serviceLabel||'Quick Purchase order'));
 product.append(make('small','',(order.network||order.serviceLabel||'Quick Purchase')+' · '+(order.serviceLabel||'Quick Purchase')));
 const badge=make('span','order-status '+statusClass(order.deliveryStatus),statusLabel(order.deliveryStatus));
 top.append(product,badge);card.appendChild(top);

 const meta=make('div','order-meta');
 addMeta(meta,'PURCHASE DATE',dateTime(order.purchaseDate));
 addMeta(meta,'AMOUNT',money(order.amount));
 addMeta(meta,'RECIPIENT',order.recipient||'—');
 addMeta(meta,'LAST STATUS UPDATE',dateTime(order.lastUpdatedAt));
 card.appendChild(meta);

 const reference=make('div','order-reference');
 reference.append(make('small','','AMG ORDER REFERENCE'),make('code','',order.reference||'—'));
 card.appendChild(reference);

 if(order.deliveredAt)card.appendChild(make('p','lookup-hint','Delivery confirmed: '+dateTime(order.deliveredAt)));
 if(order.statusRefreshNote)card.appendChild(make('p','refresh-note',order.statusRefreshNote));

 const actions=make('div','order-actions');
 const refresh=make('button','order-action','');
 refresh.type='button';refresh.innerHTML='<i class="fa-solid fa-rotate"></i> Refresh status';
 refresh.addEventListener('click',()=>refreshOne(order,card,refresh));
 const copy=make('button','order-action','');
 copy.type='button';copy.innerHTML='<i class="fa-regular fa-copy"></i> Copy details';
 copy.addEventListener('click',async()=>{
  const ok=await copyText(orderDetails(order));setFeedback(ok?'Order details copied.':'Could not copy details on this device.',!ok);
 });
 actions.append(refresh,copy);

 if(accountMode){
  const ask=make('button','order-action primary','');
  ask.type='button';ask.innerHTML='<i class="fa-solid fa-robot"></i> Ask MONAZ';
  ask.addEventListener('click',()=>{
   const prompt='Please cross-check my AMG '+(accountMode?'account':'Quick Purchase')+' order. Order reference: '+order.reference+'. Product: '+order.product+'. Purchased: '+dateTime(order.purchaseDate)+'. The tracker currently shows: '+statusLabel(order.deliveryStatus)+'. Please explain what this status means.';
   if(window.AMGMonaz&&typeof window.AMGMonaz.ask==='function'){
    window.AMGMonaz.ask(prompt);
   }else{
    setFeedback('MONAZ is not ready on this page. Please refresh and try again.',true);
   }
  });
  const report=make('button','order-action','');
  report.type='button';report.innerHTML='<i class="fa-solid fa-flag"></i> Report a problem';
  report.addEventListener('click',()=>toggleComplaintForm(card,order));
  actions.append(ask,report);
 }
 card.appendChild(actions);
 return card;
}
function toggleComplaintForm(card,order){
 let current=card.querySelector('.complaint-form');
 if(current){current.remove();return;}
 const form=make('form','complaint-form');
 const label=make('label','','Tell AMG what went wrong with this order');
 const textarea=make('textarea','');textarea.required=true;textarea.maxLength=5000;
 textarea.value='I need help with my '+(accountMode?'AMG account':'Quick Purchase')+' order '+order.reference+' ('+order.product+'). Please investigate the status and advise me.';
 const submit=make('button','','Send complaint to AMG Admin');submit.type='submit';
 const result=make('p','complaint-result','Your complaint will be attached to this order reference and sent to the AMG admin inbox.');
 label.appendChild(textarea);form.append(label,submit,result);
 form.addEventListener('submit',async event=>{
  event.preventDefault();
  const details=textarea.value.trim();
  if(details.length<8){result.textContent='Please describe the issue in a little more detail.';return;}
  submit.disabled=true;submit.textContent='Sending…';result.textContent='Submitting securely…';
  try{
   const response=await fetch(API+'/complaints',{method:'POST',headers:{'Content-Type':'application/json',...authHeaders()},body:JSON.stringify({
    category:'delivery',
    subject:(accountMode?'Account order issue: ':'Quick Purchase order issue: ')+order.reference,
    details,
    reference:order.reference
   })});
   const data=await response.json().catch(()=>({}));
   if(!response.ok)throw new Error(data.message||data.error||'The complaint could not be submitted.');
   result.textContent='Complaint sent. Reference: '+(data.complaint?.id||'submitted')+'. The AMG admin team can now review it.';
   submit.remove();textarea.disabled=true;
  }catch(error){
   result.textContent=error.message||'The complaint could not be submitted.';
   submit.disabled=false;submit.textContent='Try again';
  }
 });
 card.appendChild(form);
 textarea.focus();
}
async function refreshOne(order,card,button){
 button.disabled=true;button.textContent='Refreshing…';
 try{
  if(accountMode){
   const response=await fetch(API+'/transactions/'+encodeURIComponent(order.reference)+'/status',{
    headers:authHeaders(),cache:'no-store'
   });
   const data=await response.json().catch(()=>({}));
   if(!response.ok)throw new Error(data.message||'Could not refresh this account order.');
   const updatedOrder={...order,status:data.status||order.status,deliveryStatus:data.deliveryStatus||order.deliveryStatus,lastUpdatedAt:new Date().toISOString(),statusRefreshNote:data.message||''};
   card.replaceWith(renderOrder(updatedOrder));setFeedback(data.message||'Account order status refreshed.');
   return;
  }
  const response=await fetch(API+'/paystack/track?reference='+encodeURIComponent(order.reference),{cache:'no-store'});
  const data=await response.json().catch(()=>({}));
  if(!response.ok)throw new Error(data.message||'Could not refresh this order.');
  const latest=data.orders?.[0];if(!latest)throw new Error('No matching Quick Purchase order was returned.');
  card.replaceWith(renderOrder(latest));setFeedback('Order status refreshed.');
 }catch(error){setFeedback(error.message||'Could not refresh this order.',true);button.disabled=false;button.innerHTML='<i class="fa-solid fa-rotate"></i> Try again';}
}
function showOrders(orders,subtext){
 const list=$('trackingList');list.replaceChildren();
 $('resultHeading').hidden=false;
 $('resultCount').textContent=orders.length+(accountMode?' account order':' Quick Purchase order')+(orders.length===1?'':'s')+' found';
 $('resultSubtext').textContent=subtext||'Newest orders first';
 if(!orders.length){
  const empty=make('div','tracking-empty');
  empty.append(make('i','fa-solid fa-magnifying-glass'),make('strong','',accountMode?'No matching account orders found.':'No matching paid Quick Purchase orders found.'),make('p','lookup-hint',accountMode?'Only service purchases recorded under this signed-in account appear here. Quick Purchase orders are tracked separately.':'Check the mobile number or AMG reference and try again.'));
  list.appendChild(empty);return;
 }
 orders.forEach(order=>list.appendChild(renderOrder(order)));
}
async function loadPublicLookup(value){
 const query=new URLSearchParams();
 query.set(lookupMode==='phone'?'phone':'reference',value);
 const response=await fetch(API+'/paystack/track?'+query.toString(),{cache:'no-store'});
 const data=await response.json().catch(()=>({}));
 if(!response.ok)throw new Error(data.message||'Could not find those Quick Purchase orders.');
 const subtext=lookupMode==='phone'?'All matching orders · newest first':'The one order matching this reference';
 showOrders(Array.isArray(data.orders)?data.orders:[],subtext);
}
async function loadAccountOrders(value=''){
 if(!token()){
  $('trackingList').replaceChildren();const empty=make('div','tracking-empty');
  empty.append(make('i','fa-solid fa-lock'),make('strong','','Sign in to track your account orders.'),make('p','lookup-hint','This private view only searches purchases recorded under your AMG account.'),make('a','tracker-back','Sign in'));
  empty.querySelector('a').href='login.html';$('trackingList').appendChild(empty);$('resultHeading').hidden=true;return;
 }
 const query=new URLSearchParams();if(value)query.set(lookupMode==='phone'?'phone':'reference',value);
 const response=await fetch(API+'/transactions/track'+(query.toString()?'?'+query.toString():''),{headers:authHeaders(),cache:'no-store'});
 const data=await response.json().catch(()=>({}));if(!response.ok)throw new Error(data.message||'Your account orders could not be loaded.');
 showOrders(Array.isArray(data.orders)?data.orders:[],'Only service purchases recorded under this AMG account');
}
function setLookupMode(mode){
 lookupMode=mode;
 document.querySelectorAll('[data-lookup-mode]').forEach(button=>{
  const active=button.dataset.lookupMode===mode;
  button.classList.toggle('active',active);button.setAttribute('aria-selected',String(active));
 });
 const input=$('trackingInput');
 if(mode==='phone'){
  input.type='tel';input.inputMode='tel';input.autocomplete='tel';input.maxLength=20;
  input.placeholder='0241234567 or +233241234567';
  $('lookupHint').textContent=accountMode?'Enter the recipient mobile number used on an order from this signed-in account.':'Enter the recipient mobile number used for Quick Purchase. All matching paid orders will appear newest first.';
 }else{
  input.type='text';input.inputMode='text';input.autocomplete='off';input.maxLength=150;
  input.placeholder='AMG-xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx';
  $('lookupHint').textContent=accountMode?'Enter the exact reference for an order recorded under this account.':'Enter the exact AMG order reference. This lookup returns only that specific Quick Purchase order.';
 }
 input.value='';
}
if(accountMode){
 $('trackerBack').href='dashboard.html';$('trackerTitle').textContent='Your Account Orders';
 $('trackerIntro').textContent='Track purchases placed from this signed-in AMG account. Searches stay private to this account and never include Quick Purchase orders.';
 $('trackerBrandScope').textContent='PRIVATE ACCOUNT ORDER TRACKING';
 $('scopeNote').querySelector('span').textContent='Private account lookup: the recipient number or reference is matched only against purchases recorded under your signed-in AMG account. Quick Purchase tracking remains separate.';
 $('lookupPanel').hidden=false;
 document.querySelectorAll('[data-lookup-mode]').forEach(button=>button.addEventListener('click',()=>setLookupMode(button.dataset.lookupMode)));
 setLookupMode('phone');loadAccountOrders().catch(error=>setFeedback(error.message||'Your account orders could not be loaded.',true));
 $('trackingForm').addEventListener('submit',async event=>{
  event.preventDefault();const value=$('trackingInput').value.trim();if(!value){setFeedback('Enter the recipient mobile number or account order reference.',true);return;}
  const button=$('trackSubmit');button.disabled=true;button.innerHTML='<i class="fa-solid fa-spinner fa-spin"></i> Searching…';
  $('resultHeading').hidden=true;$('trackingList').replaceChildren(make('div','tracking-empty','Searching your account orders…'));setFeedback('');
  try{await loadAccountOrders(value);setFeedback('Your account order results are loaded.');}
  catch(error){$('trackingList').replaceChildren();$('trackingList').appendChild(make('div','tracking-empty',error.message||'Could not find those account orders.'));setFeedback(error.message||'Account order lookup failed.',true);}
  finally{button.disabled=false;button.innerHTML='<i class="fa-solid fa-magnifying-glass"></i> Track Order';}
 });
}else{
 $('trackerBack').href='quick-purchase.html';
 document.querySelectorAll('[data-lookup-mode]').forEach(button=>button.addEventListener('click',()=>setLookupMode(button.dataset.lookupMode)));
 $('trackingForm').addEventListener('submit',async event=>{
  event.preventDefault();const value=$('trackingInput').value.trim();
  if(!value){setFeedback('Enter a mobile number or AMG order reference.',true);return;}
  const button=$('trackSubmit');button.disabled=true;button.innerHTML='<i class="fa-solid fa-spinner fa-spin"></i> Searching…';
  $('resultHeading').hidden=true;$('trackingList').replaceChildren(make('div','tracking-empty','Searching Quick Purchase order records…'));setFeedback('');
  try{await loadPublicLookup(value);setFeedback('Tracking results loaded. Delivery information reflects the latest status available to AMG.');}
  catch(error){$('trackingList').replaceChildren();$('trackingList').appendChild(make('div','tracking-empty',error.message||'Could not find those orders.'));setFeedback(error.message||'Tracking lookup failed.',true);}
  finally{button.disabled=false;button.innerHTML='<i class="fa-solid fa-magnifying-glass"></i> Track Order';}
 });
}
})();