import express from 'express';
import { query } from '../lib/db.js';
import { authRequired } from '../lib/auth.js';

const router=express.Router();
router.use(authRequired);

router.get('/',async(req,res)=>{
  try{
    const result=await query(
      `SELECT n.id,n.title,n.message,n.created_at,n.updated_at,
              (r.read_at IS NOT NULL) AS is_read
       FROM admin_notifications n
       LEFT JOIN user_notification_reads r
         ON r.notification_id=n.id AND r.user_id=$1
       WHERE n.is_active=true
       ORDER BY n.created_at DESC,n.id DESC`,
      [req.user.id]
    );
    const notifications=result.rows.map(row=>({
      id:row.id,title:row.title,message:row.message,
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

export default router;
