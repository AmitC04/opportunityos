import { db } from './db';
import { SEARCH_JOBS, OFFICIAL_DOMAINS, domainFor } from './sources';
import { fetchOfficialPage, parseAndVerify, type ParsedOpportunity } from './verification';
import type { Category } from './types';
import { sendNotice } from './notify';

export type DiscoveryStats={scanned:number;added:number;updated:number;skipped:number;errors:string[]};

// Keep each Google/Serper query well below the 32-token operator limit (`8 site:` + `7 OR` + query words).
const DOMAIN_BATCH_SIZE=8;
const MAX_PAGES_PER_CATEGORY=2;
const DISCOVERY_BUDGET_MS=45000;
const CONCURRENCY=4;

function buildSearchQueries(category:Category,base:string){
 const domains=OFFICIAL_DOMAINS[category];
 const queries:string[]=[];
 for(let i=0;i<domains.length;i+=DOMAIN_BATCH_SIZE){
  const batch=domains.slice(i,i+DOMAIN_BATCH_SIZE);
  queries.push(`(${batch.map(d=>`site:${d}`).join(' OR ')}) ${base}`);
 }
 return queries;
}

async function searchSerper(query:string){
 const response=await fetch('https://google.serper.dev/search',{method:'POST',headers:{'X-API-KEY':process.env.SERPER_API_KEY||'','Content-Type':'application/json'},body:JSON.stringify({q:query,gl:'in',hl:'en',num:10}),signal:AbortSignal.timeout(12000)});
 if(!response.ok)throw new Error(`Search provider HTTP ${response.status}`);
 return await response.json() as {organic?:Array<{title:string;link:string;snippet?:string}>};
}

function datesFrom(parsed:ParsedOpportunity){
 return {
  application_open_date:parsed.application_open_date||null,
  application_deadline:parsed.application_deadline||null,
  exam_date:parsed.exam_date||null,
  result_date:parsed.result_date||null
 };
}

async function runWithConcurrency<T>(items:T[],limit:number,worker:(item:T)=>Promise<void>){
 let cursor=0;
 async function next(){
  while(cursor<items.length){
   const idx=cursor++;
   await worker(items[idx]);
  }
 }
 await Promise.all(Array.from({length:Math.min(limit,items.length)},()=>next()));
}

async function saveVerifiedOpportunity(
 client:ReturnType<typeof db>,
 parsed:ParsedOpportunity,
 fallbackCategory:Category,
 sourceUrl:string,
 officialDomain:string,
 existing:{id:string;application_open_date:string|null;application_deadline:string|null;exam_date:string|null;result_date:string|null}|null,
 stats:DiscoveryStats
){
 const nextDates=datesFrom(parsed);
 const oldDates=existing?{
  application_open_date:existing.application_open_date,
  application_deadline:existing.application_deadline,
  exam_date:existing.exam_date,
  result_date:existing.result_date
 }:null;
 const mergedDates=existing?{
  application_open_date:nextDates.application_open_date||existing.application_open_date,
  application_deadline:nextDates.application_deadline||existing.application_deadline,
  exam_date:nextDates.exam_date||existing.exam_date,
  result_date:nextDates.result_date||existing.result_date
 }:nextDates;
 const changed=!!existing&&Object.keys(mergedDates).some(k=>mergedDates[k as keyof typeof mergedDates]!==oldDates?.[k as keyof typeof oldDates]);
 const payload={
  title:parsed.title,
  category:parsed.category||fallbackCategory,
  organization:parsed.organization,
  summary:parsed.summary,
  eligibility_summary:parsed.eligibility_summary,
  source_url:sourceUrl,
  source_domain:officialDomain,
  ...mergedDates,
  dates_verified:parsed.evidence.length>0,
  verification_status:parsed.evidence.length>0?'verified':'date_unverified',
  confidence:parsed.confidence,
  profile_fit_verified:true,
  compensation:parsed.compensation,
  evidence:parsed.evidence,
  last_verified_at:new Date().toISOString(),
  archived:false
 };
 const {data:saved,error}=await client.from('opportunities').upsert(payload,{onConflict:'source_url'}).select('id').single();
 if(error)throw error;
 if(!existing){stats.added++;return;}
 if(changed){
  stats.updated++;
  const oppId=existing.id||saved?.id;
  if(oppId)await client.from('date_changes').insert({opportunity_id:oppId,old_dates:oldDates,new_dates:mergedDates,source_url:sourceUrl});
  await sendNotice({title:`Important date changed: ${parsed.title}`,body:'An official source changed one or more tracked dates. Open the source and review the updated schedule.',url:'/',tag:`date-change-${existing.id}`});
 }else{
  stats.skipped++;
 }
}

export async function runDiscovery():Promise<DiscoveryStats>{
 const stats:DiscoveryStats={scanned:0,added:0,updated:0,skipped:0,errors:[]};
 if(!process.env.SERPER_API_KEY||!process.env.OPENAI_API_KEY){
  stats.errors.push('Discovery paused: set SERPER_API_KEY and OPENAI_API_KEY. Existing reminders will still run.');
  return stats;
 }
 const deadlineMs=Date.now()+DISCOVERY_BUDGET_MS;
 const client=db();
 const seen=new Set<string>();
 const candidates:Array<{category:Category;url:string;domain:string}>=[];

 // Gather official search candidates in bounded Serper batches first.
 await runWithConcurrency(SEARCH_JOBS,CONCURRENCY,async(job)=>{
  if(Date.now()>=deadlineMs)return;
  const queries=buildSearchQueries(job.category,job.query);
  const searchResults=await Promise.allSettled(queries.map(q=>searchSerper(q)));
  let picked=0;
  for(const res of searchResults){
   if(res.status==='rejected'){
    stats.errors.push(`${job.category}: ${String(res.reason).slice(0,180)}`);
    continue;
   }
   for(const item of res.value.organic||[]){
    const cleanUrl=item.link.split('#')[0];
    const officialDomain=domainFor(cleanUrl);
    if(!officialDomain||seen.has(cleanUrl))continue;
    seen.add(cleanUrl);
    if(picked>=MAX_PAGES_PER_CATEGORY){stats.skipped++;continue;}
    picked++;
    candidates.push({category:job.category,url:cleanUrl,domain:officialDomain});
   }
  }
 });

 // Fetch & verify candidates concurrently within the execution budget.
 const verifiedUrls=new Set<string>();
 await runWithConcurrency(candidates,CONCURRENCY,async(candidate)=>{
  if(Date.now()>=deadlineMs){stats.skipped++;return;}
  stats.scanned++;
  try{
   const page=await fetchOfficialPage(candidate.url);
   const sourceUrl=page.finalUrl.split('#')[0];
   if(verifiedUrls.has(sourceUrl)){stats.skipped++;return;}
   verifiedUrls.add(sourceUrl);
   seen.add(sourceUrl);
   const officialDomain=domainFor(sourceUrl)||candidate.domain;
   const parsed=await parseAndVerify(page.finalUrl,candidate.category,page.text);
   if(!parsed){stats.skipped++;return;}
   const {data:existing}=await client.from('opportunities').select('id,application_open_date,application_deadline,exam_date,result_date').eq('source_url',sourceUrl).maybeSingle();
   await saveVerifiedOpportunity(client,parsed,candidate.category,sourceUrl,officialDomain,existing,stats);
  }catch(error){
   stats.errors.push(`${candidate.url}: ${String(error).slice(0,180)}`);
  }
 });

 // Re-check a small rotating batch of already tracked official pages if budget remains.
 if(Date.now()<deadlineMs){
  try{
   const {data:staleRows,error}=await client.from('opportunities').select('id,category,source_url,source_domain,application_open_date,application_deadline,exam_date,result_date').eq('archived',false).order('last_verified_at',{ascending:true,nullsFirst:true}).limit(8);
   if(error)throw error;
   await runWithConcurrency(staleRows||[],CONCURRENCY,async(row)=>{
    const url=String(row.source_url).split('#')[0];
    if(seen.has(url)||Date.now()>=deadlineMs)return;
    seen.add(url);
    stats.scanned++;
    try{
     const page=await fetchOfficialPage(url);
     const parsed=await parseAndVerify(page.finalUrl,row.category as Category,page.text);
     if(!parsed){await client.from('opportunities').update({last_verified_at:new Date().toISOString()}).eq('id',row.id);stats.skipped++;return;}
     const officialDomain=domainFor(page.finalUrl)||row.source_domain;
     await saveVerifiedOpportunity(client,parsed,row.category as Category,url,officialDomain,row,stats);
    }catch(error){
     stats.errors.push(`${url}: ${String(error).slice(0,180)}`);
    }
   });
  }catch(error){
   stats.errors.push(`Tracked-page recheck: ${String(error).slice(0,180)}`);
  }
 }

 return stats;
}
