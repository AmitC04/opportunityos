import { db } from './db';
import { sendNotice } from './notify';
import type { Opportunity } from './types';

const DATE_FIELDS=[
 {field:'application_deadline',label:'application deadline'},
 {field:'exam_date',label:'exam'},
 {field:'application_open_date',label:'application opens'},
 {field:'result_date',label:'result'}
] as const;
function dayDelta(date:string,today:string){return Math.round((Date.parse(`${date}T00:00:00Z`)-Date.parse(`${today}T00:00:00Z`))/86400000);}
function cadence(days:number){if(days>30)return 3;if(days>=8)return 2;return 1;}
export async function runReminders(){
 const client=db();
 const today=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kolkata',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
 const {data,error}=await client.from('opportunities').select('*').eq('archived',false).eq('dates_verified',true);
 if(error)throw error;
 const due:Array<{opportunity:Opportunity;label:string;date:string;days:number;key:string}> = [];
 const pending=new Map<string,{state:Record<string,string>} & {row:Opportunity}>();
 for(const row of (data||[]) as Opportunity[]){
  const state={...(row.reminder_state||{})};let changed=false;
  for(const spec of DATE_FIELDS){
   const date=row[spec.field];if(!date)continue;
   const days=dayDelta(date,today);if(days<0)continue;
   const key=`${spec.field}:${date}`;const prior=state[key];const elapsed=prior?Math.floor((Date.now()-Date.parse(prior))/86400000):999;
   if(elapsed>=cadence(days)){due.push({opportunity:row,label:spec.label,date,days,key});state[key]=new Date().toISOString();changed=true;}
  }
  if(changed)pending.set(row.id,{row,state});
 }
 if(due.length){
  const lines=due.slice(0,12).map(x=>`• ${x.opportunity.title}: ${x.label} on ${x.date} (${x.days===0?'today':`${x.days} days left`})`).join('\n');
  const extra=due.length>12?`\n…and ${due.length-12} more tracked reminders.`:'';
  const delivery=await sendNotice({title:`OpportunityOS reminders (${due.length})`,body:`Keep these dates on your radar:\n${lines}${extra}`,url:'/',tag:`reminders-${today}`});
  // Do not mark a reminder as sent unless at least one configured channel accepted it.
  if(delivery.some(x=>x.ok)){
   for(const [id,value] of pending)await client.from('opportunities').update({reminder_state:value.state,last_reminded_at:new Date().toISOString()}).eq('id',id);
  }
 }
 return {reminders:due.length,items:due.map(x=>({title:x.opportunity.title,label:x.label,date:x.date,days:x.days}))};
}
