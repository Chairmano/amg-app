const BREVO_SEND_URL='https://api.brevo.com/v3/smtp/email';
const REQUEST_TIMEOUT_MS=15000;
function requiredString(value,name){const clean=String(value||'').trim();if(!clean)throw new Error('Transactional email configuration is missing '+name+'.');return clean;}
function validateEmail(value,field){const email=requiredString(value,field);if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))throw new Error('Transactional email '+field+' is not a valid email address.');return email;}
export async function sendTransactionalEmail({to,toName,subject,text,replyTo,senderEmail,senderName}){
 const apiKey=requiredString(process.env.BREVO_API_KEY,'BREVO_API_KEY');
 const fromEmail=validateEmail(senderEmail||process.env.BREVO_SENDER_EMAIL||process.env.SMTP_USER,'BREVO_SENDER_EMAIL');
 const recipient=validateEmail(to,'recipient'),cleanSubject=requiredString(subject,'subject'),textContent=requiredString(text,'text content');
 const cleanSenderName=String(senderName||process.env.BREVO_SENDER_NAME||'AMG Support').trim().slice(0,100),recipientName=String(toName||'').trim().slice(0,100),replyToAddress=String(replyTo||process.env.SUPPORT_EMAIL||'').trim();
 const payload={sender:{name:cleanSenderName,email:fromEmail},to:[{email:recipient,...(recipientName?{name:recipientName}:{})}],subject:cleanSubject,textContent};
 if(replyToAddress&&/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(replyToAddress))payload.replyTo={email:replyToAddress};
 const response=await fetch(BREVO_SEND_URL,{method:'POST',headers:{accept:'application/json','api-key':apiKey,'content-type':'application/json'},body:JSON.stringify(payload),signal:AbortSignal.timeout(REQUEST_TIMEOUT_MS)});
 const responseText=await response.text();let body={};if(responseText){try{body=JSON.parse(responseText)}catch{}}
 if(!response.ok)throw new Error('Brevo transactional email request failed with HTTP '+response.status+'.');
 if(!body.messageId)throw new Error('Brevo accepted no message ID for the transactional email request.');
 return {messageId:String(body.messageId)};
}
