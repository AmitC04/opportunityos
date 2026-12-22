import { NextResponse } from 'next/server';
import { runDiscovery } from '@/lib/discovery';
import { runReminders } from '@/lib/reminders';
import { sendNotice } from '@/lib/notify';
export const maxDuration=60;
export async function GET(request:Request){
 const secret=process.env.CRON_SECRET;
 if(!secret||request.headers.get('authorization')!==`Bearer ${secret}`)return NextResponse.json({error:'Unauthorized cron request.'},{status:401});
 const started=new Date().toISOString();
 try{
  const discovery=await runDiscovery();
  const reminders=await runReminders();
  if(discovery.added||discovery.updated){
   await sendNotice({title:`OpportunityOS daily scan: ${discovery.added} new, ${discovery.updated} updated`,body:`New verified opportunities: ${discovery.added}\nOfficial date changes: ${discovery.updated}\nSources checked: ${discovery.scanned}\n\nOpen your dashboard to review them.`,url:'/',tag:`daily-scan-${new Date().toISOString().slice(0,10)}`});
  }
  return NextResponse.json({ok:true,started,completed:new Date().toISOString(),discovery,reminders});
 }catch(error){return NextResponse.json({ok:false,started,error:String(error)},{status:500});}
}
