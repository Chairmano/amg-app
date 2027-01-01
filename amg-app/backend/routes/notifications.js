import express from 'express';
import { query } from '../lib/db.js';
import { authRequired } from '../lib/auth.js';
import { getPushPublicKey, pushIsConfigured } from '../lib/push.js';

const router=express.Router();
router.use(authRequired);

router.get('/',async(req,res)=>{
  try{
    const result=await query(
      `SELECT n.id,n.title,n.message,n.notification_type,n.created_at,n.updated_at,
              (r.read_at IS NOT NULL) AS is_read
       FROM admin_notifications n
       LEFT JOIN user_notification_reads r
         ON r.notification_id=n.id AND r.user_id=$1
       WHERE n.is_active=true
         AND (n.recipient_user_id IS NULL OR n.recipient_user_id=$1)
       ORDER BY n.created_at DESC,n.id DESC`,
      [req.user.id]
    );
    const notifications=result.rows.map(row=>({
      id:row.id,title:row.title,message:row.message,
      type:row.notification_type||'announcement',
      createdAt:row.created_at,updatedAt:row.updated_at,
      isRead:Boolean(row.is_read)
    }));
    return res.json({success:true,notifications,unreadCount:notifications.filter(item=>!item.isRead).length});
  }catch(error){
    console.error('Customer notification feed:',error.message);
    return res.status(500).json({success:false,error:'Could not load notifications.'});
  }
});

router.post('/:id/read',async(req,res)=>{
  try{
    const result=await query(
      `INSERT INTO user_notification_reads(user_id,notification_id,read_at)
       SELECT $1,n.id,NOW()
       FROM admin_notifications n
       WHERE n.id=$2 AND n.is_active=true
       ON CONFLICT(user_id,notification_id)
       DO UPDATE SET read_at=EXCLUDED.read_at
       RETURNING notification_id`,
      [req.user.id,req.params.id]
    );
    if(!result.rows.length)return res.status(404).json({success:false,error:'Notification not found or no longer available.'});
    return res.json({success:true,message:'Notification marked as read.'});
  }catch(error){
    console.error('Mark notification read:',error.message);
    return res.status(500).json({success:false,error:'Could not update notification status.'});
  }
});

// Web Push registration is always bound to the authenticated account.
// A browser cannot choose another user's ID or subscribe as an administrator.
router.get('/push/config',async(req,res)=>{
  try{
    const result=await query(
      'SELECT COUNT(*)::int AS device_count FROM push_subscriptions WHERE user_id=$1',
      [req.user.id]
    );
    return res.json({
      success:true,
      configured:pushIsConfigured(),
      publicKey:getPushPublicKey(),
      subscribed:Number(result.rows[0]?.device_count||0)>0,
    });
  }catch(error){
    console.error('Push config lookup:',error.message);
    return res.status(500).json({success:false,error:'Could not load push notification settings.'});
  }
});

router.post('/push/subscribe',async(req,res)=>{
  try{
    const subscription=req.body?.subscription;
    const endpoint=String(subscription?.endpoint||'').trim();
    const p256dh=String(subscription?.keys?.p256dh||'').trim();
    const auth=String(subscription?.keys?.auth||'').trim();
    if(!pushIsConfigured())return res.status(503).json({success:false,error:'Mobile push notifications are not configured on AMG yet.'});
    let parsed;
    try{parsed=new URL(endpoint);}catch{return res.status(400).json({success:false,error:'Invalid push endpoint.'});}
    const allowedHosts=['fcm.googleapis.com','updates.push.services.mozilla.com','push.services.mozilla.com','web.push.apple.com','wns.windows.com'];
    if(parsed.protocol!=='https:'||!allowedHosts.includes(parsed.hostname)||!p256dh||!auth||endpoint.length>2048){
      return res.status(400).json({success:false,error:'A valid browser push subscription is required.'});
    }
    const saved=await query(
      `INSERT INTO push_subscriptions(endpoint,user_id,p256dh,auth,created_at,updated_at)
       VALUES($1,$2,$3,$4,NOW(),NOW())
       ON CONFLICT(endpoint) DO UPDATE SET
         p256dh=EXCLUDED.p256dh,auth=EXCLUDED.auth,updated_at=NOW()
       WHERE push_subscriptions.user_id=EXCLUDED.user_id
       RETURNING endpoint`,
      [endpoint,req.user.id,p256dh,auth]
    );
    if(!saved.rows.length)return res.status(409).json({success:false,error:'This device subscription is already linked to another AMG account. Disable notifications there first, then try again.'});
    return res.status(201).json({success:true,message:'This device is registered for AMG push notifications.'});
  }catch(error){
    console.error('Push subscription save:',error.message);
    return res.status(500).json({success:false,error:'Could not save this device subscription.'});
  }
});

router.delete('/push/subscribe',async(req,res)=>{
  try{
    const endpoint=String(req.body?.endpoint||'').trim();
    if(!endpoint)return res.status(400).json({success:false,error:'Push endpoint is required.'});
    await query('DELETE FROM push_subscriptions WHERE endpoint=$1 AND user_id=$2',[endpoint,req.user.id]);
    return res.json({success:true,message:'Push notifications disabled for this device.'});
  }catch(error){
    console.error('Push subscription removal:',error.message);
    return res.status(500).json({success:false,error:'Could not disable push notifications.'});
  }
});

export default router;
