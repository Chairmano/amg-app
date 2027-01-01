import express from 'express';
import crypto from 'crypto';
import { authRequired } from '../lib/auth.js';
import { sendPushToAdmins } from '../lib/push.js';
import { query } from '../lib/db.js';

const router=express.Router();
router.use(authRequired);

const CATEGORIES=new Set(['delivery','payment','account','service','other']);

router.get('/mine',async(req,res)=>{
  try{
    const result=await query(
      `SELECT id,reference,category,subject,details,status,admin_note,created_at,updated_at,resolved_at
       FROM customer_complaints
       WHERE user_id=$1
       ORDER BY created_at DESC
       LIMIT 50`,
      [req.user.id]
    );
    return res.json({success:true,complaints:result.rows});
  }catch(error){
    console.error('Customer complaint history:',error.message);
    return res.status(500).json({success:false,message:'Your complaint history could not be loaded.'});
  }
});

router.post('/',async(req,res)=>{
  try{
    const category=String(req.body?.category||'other').trim().toLowerCase();
    const subject=String(req.body?.subject||'').trim();
    const details=String(req.body?.details||'').trim();
    const reference=String(req.body?.reference||'').trim();
    if(!CATEGORIES.has(category)){
      return res.status(400).json({success:false,message:'Choose a valid complaint category.'});
    }
    if(!subject||subject.length>140){
      return res.status(400).json({success:false,message:'Add a short subject of up to 140 characters.'});
    }
    if(details.length<8||details.length>5000){
      return res.status(400).json({success:false,message:'Please describe the issue in 8 to 5,000 characters.'});
    }
    if(reference.length>150){
      return res.status(400).json({success:false,message:'The order reference is too long.'});
    }
    const id=crypto.randomUUID();
    const result=await query(
      `INSERT INTO customer_complaints
       (id,user_id,reference,category,subject,details,status,created_at,updated_at)
       VALUES ($1,$2,$3,$4,$5,$6,'open',NOW(),NOW())
       RETURNING id,reference,category,subject,details,status,created_at`,
      [id,req.user.id,reference||null,category,subject,details]
    );
    sendPushToAdmins({
      title:'New customer support request',
      body:'A customer has submitted a new support complaint.',
      url:'/admin/complaints.html',
      tag:'amg-complaint-'+id
    }).catch(error => console.warn('Admin complaint push failed:',error.message));
    return res.status(201).json({
      success:true,
      message:'Your complaint has been sent to the AMG admin team.',
      complaint:result.rows[0]
    });
  }catch(error){
    console.error('Customer complaint submission:',error.message);
    return res.status(500).json({success:false,message:'Your complaint could not be submitted. Please try again.'});
  }
});

export default router;
