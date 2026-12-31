(() => {
  'use strict';
  const API='https://amg-app-1.onrender.com/api/notifications/push';
  const token=()=>localStorage.getItem('amg_token')||'';
  const headers=()=>({Authorization:'Bearer '+token(),'Content-Type':'application/json'});
  const b64ToBytes=value=>{
    const padded=String(value||'').replace(/-/g,'+').replace(/_/g,'/')+'==='.slice((String(value||'').length+3)%4);
    const raw=atob(padded),out=new Uint8Array(raw.length);
    for(let i=0;i<raw.length;i++)out[i]=raw.charCodeAt(i);
    return out;
  };
  async function config(){
    const response=await fetch(API+'/config',{headers:headers(),cache:'no-store'});
    const data=await response.json().catch(()=>({}));
    if(!response.ok)throw new Error(data.error||'Could not load push notification settings.');
    return data;
  }
  async function enable(){
    if(!('serviceWorker' in navigator)||!('PushManager' in window)||!('Notification' in window)){
      return {success:false,message:'Push notifications are not supported by this browser. On iPhone, add AMG to your Home Screen and open the installed app.'};
    }
    if(!token())return {success:false,message:'Please sign in before enabling notifications.'};
    if(!window.isSecureContext)return {success:false,message:'Push notifications require a secure HTTPS connection.'};
    let permission=Notification.permission;
    if(permission==='default')permission=await Notification.requestPermission();
    if(permission!=='granted')return {success:false,message:'Notification permission was not granted. You can enable it in your browser or device settings.'};
    const settings=await config();
    if(!settings.configured||!settings.publicKey){
      return {success:false,message:'AMG push delivery is not configured yet. The app is ready, but the server needs its VAPID keys.'};
    }
    const registration=await navigator.serviceWorker.register('/sw.js',{scope:'/'});
    await navigator.serviceWorker.ready;
    let subscription=await registration.pushManager.getSubscription();
    if(!subscription){
      subscription=await registration.pushManager.subscribe({
        userVisibleOnly:true,
        applicationServerKey:b64ToBytes(settings.publicKey)
      });
    }
    const response=await fetch(API+'/subscribe',{
      method:'POST',headers:headers(),body:JSON.stringify({subscription:subscription.toJSON()})
    });
    const data=await response.json().catch(()=>({}));
    if(!response.ok)throw new Error(data.error||'Could not register this device.');
    return {success:true,message:'AMG push notifications are enabled on this device.'};
  }
  async function disable(){
    if(!('serviceWorker' in navigator))return {success:false,message:'This browser does not support push notifications.'};
    const registration=await navigator.serviceWorker.getRegistration('/');
    const subscription=registration?await registration.pushManager.getSubscription():null;
    if(subscription){
      const endpoint=subscription.endpoint;
      const response=await fetch(API+'/subscribe',{method:'DELETE',headers:headers(),body:JSON.stringify({endpoint})});
      if(!response.ok){const data=await response.json().catch(()=>({}));throw new Error(data.error||'Could not disable push notifications.');}
      await subscription.unsubscribe();
    }
    return {success:true,message:'AMG push notifications are disabled on this device.'};
  }
  async function status(){
    try{
      const settings=await config();
      const registration=await navigator.serviceWorker?.getRegistration('/');
      const subscription=registration?await registration.pushManager.getSubscription():null;
      return {...settings,subscribed:Boolean(subscription)};
    }catch(error){return {success:false,configured:false,subscribed:false,message:error.message};}
  }
  window.AMGPush={enable,disable,status};
})();