import webpush from 'web-push';
import { db } from './db';

export type Notice={title:string;body:string;url?:string;tag?:string};

export async function sendNotice(notice:Notice){
  const results:{channel:string;ok:boolean;detail?:string}[]=[];
  const client=db();
  // Web Push
  if(process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY&&process.env.VAPID_PRIVATE_KEY){
    webpush.setVapidDetails(process.env.VAPID_SUBJECT||'mailto:admin@example.com',process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY,process.env.VAPID_PRIVATE_KEY);
    const {data:subs}=await client.from('push_subscriptions').select('endpoint,subscription');
    for(const sub of subs||[]){
      try{await webpush.sendNotification(sub.subscription,JSON.stringify({title:notice.title,body:notice.body,url:notice.url||'/',tag:notice.tag||'opportunityos'}));results.push({channel:'web_push',ok:true});}
      catch(error){const status=(error as {statusCode?:number}).statusCode;if(status===404||status===410)await client.from('push_subscriptions').delete().eq('endpoint',sub.endpoint);results.push({channel:'web_push',ok:false,detail:String(error).slice(0,160)});}
    }
    if(!subs?.length)results.push({channel:'web_push',ok:false,detail:'No phone/browser has subscribed yet.'});
  }
  // Email via Resend
  if(process.env.RESEND_API_KEY&&process.env.NOTIFICATION_EMAIL_TO&&process.env.NOTIFICATION_EMAIL_FROM){
    try{
      const response=await fetch('https://api.resend.com/emails',{method:'POST',headers:{Authorization:`Bearer ${process.env.RESEND_API_KEY}`,'Content-Type':'application/json'},body:JSON.stringify({from:process.env.NOTIFICATION_EMAIL_FROM,to:[process.env.NOTIFICATION_EMAIL_TO],subject:notice.title,text:`${notice.body}\n\nOpen OpportunityOS: ${process.env.APP_BASE_URL||'your deployed app URL'}${notice.url||'/'}`})});
      results.push({channel:'email',ok:response.ok,detail:response.ok?'sent':(await response.text()).slice(0,160)});
    }catch(error){results.push({channel:'email',ok:false,detail:String(error).slice(0,160)});}
  }
  // Telegram
  if(process.env.TELEGRAM_BOT_TOKEN&&process.env.TELEGRAM_CHAT_ID){
    try{
      const response=await fetch(`https://api.telegram.org/bot${process.env.TELEGRAM_BOT_TOKEN}/sendMessage`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({chat_id:process.env.TELEGRAM_CHAT_ID,text:`${notice.title}\n\n${notice.body}\n\n${process.env.APP_BASE_URL||''}${notice.url||'/'}`,disable_web_page_preview:true})});
      results.push({channel:'telegram',ok:response.ok,detail:response.ok?'sent':(await response.text()).slice(0,160)});
    }catch(error){results.push({channel:'telegram',ok:false,detail:String(error).slice(0,160)});}
  }
  return results;
}
