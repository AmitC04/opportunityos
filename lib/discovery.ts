import { db } from './db';
import { SEARCH_JOBS, OFFICIAL_DOMAINS, domainFor } from './sources';
import { fetchOfficialPage, parseAndVerify } from './verification';
import type { Category } from './types';
import { sendNotice } from './notify';

export type DiscoveryStats={scanned:number;added:number;updated:number;skipped:number;errors:string[]};
function buildSearchQuery(category:Category,base:string){
  const domains=OFFICIAL_DOMAINS[category];
  return `${domains.map(d=>`site:${d}`).join(' OR ')} ${base}`;
}
async function searchSerper(query:string){
  const response=await fetch('https://google.serper.dev/search',{method:'POST',headers:{'X-API-KEY':process.env.SERPER_API_KEY||'','Content-Type':'application/json'},body:JSON.stringify({q:query,gl:'in',hl:'en',num:10}),signal:AbortSignal.timeout(15000)});
  if(!response.ok)throw new Error(`Search provider HTTP ${response.status}`);
  return await response.json() as {organic?:Array<{title:string;link:string;snippet?:string}>};
}
function datesFrom(parsed:Record<string,unknown>){return {application_open_date:parsed.application_open_date||null,application_deadline:parsed.application_deadline||null,exam_date:parsed.exam_date||null,result_date:parsed.result_date||null};}

export async function runDiscovery():Promise<DiscoveryStats>{
 const stats:DiscoveryStats={scanned:0,added:0,updated:0,skipped:0,errors:[]};
 if(!process.env.SERPER_API_KEY||!process.env.OPENAI_API_KEY){stats.errors.push('Discovery paused: set SERPER_API_KEY and OPENAI_API_KEY. Existing reminders will still run.');return stats;}
 const client=db();const seen=new Set<string>();
 for(const job of SEARCH_JOBS){
  try{
   const results=await searchSerper(buildSearchQuery(job.category,job.query));
   let processed=0;
   for(const item of results.organic||[]){
    const officialDomain=domainFor(item.link);if(!officialDomain||seen.has(item.link))continue;seen.add(item.link);stats.scanned++;
    if(processed>=2){stats.skipped++;continue;}processed++;
    try{
     const page=await fetchOfficialPage(item.link);
     const parsed=await parseAndVerify(page.finalUrl,job.category,page.text);
     if(!parsed){stats.skipped++;continue;}
     const sourceUrl=page.finalUrl.split('#')[0];
     const {data:existing}=await client.from('opportunities').select('*').eq('source_url',sourceUrl).maybeSingle();
     const nextDates=datesFrom(parsed as unknown as Record<string,unknown>);
     const oldDates=existing?{application_open_date:existing.application_open_date,application_deadline:existing.application_deadline,exam_date:existing.exam_date,result_date:existing.result_date}:null;
     const changed=!!existing&&Object.keys(nextDates).some(k=>nextDates[k as keyof typeof nextDates]&&nextDates[k as keyof typeof nextDates]!==oldDates?.[k as keyof typeof oldDates]);
     const mergedDates=existing?{
       application_open_date:nextDates.application_open_date||existing.application_open_date,
       application_deadline:nextDates.application_deadline||existing.application_deadline,
       exam_date:nextDates.exam_date||existing.exam_date,
       result_date:nextDates.result_date||existing.result_date
     }:nextDates;
     const payload={
      title:parsed.title,category:parsed.category||job.category,organization:parsed.organization,summary:parsed.summary,
      eligibility_summary:parsed.eligibility_summary,source_url:sourceUrl,source_domain:officialDomain,
      ...mergedDates,dates_verified:parsed.evidence.length>0,verification_status:parsed.evidence.length>0?'verified':'date_unverified',confidence:parsed.confidence,profile_fit_verified:true,compensation:parsed.compensation,evidence:parsed.evidence,
      last_verified_at:new Date().toISOString(),archived:false
     };
     const {error}=await client.from('opportunities').upsert(payload,{onConflict:'source_url'});
     if(error)throw error;
     if(!existing)stats.added++;
     else if(changed){
       stats.updated++;
       await client.from('date_changes').insert({opportunity_id:existing.id,old_dates:oldDates,new_dates:mergedDates,source_url:sourceUrl});
       await sendNotice({title:`Important date changed: ${parsed.title}`,body:'An official source changed one or more tracked dates. Open the source and review the updated schedule.',url:'/',tag:`date-change-${existing.id}`});
     }else stats.skipped++;
    }catch(error){stats.errors.push(`${item.link}: ${String(error).slice(0,180)}`);}
   }
  }catch(error){stats.errors.push(`${job.category}: ${String(error).slice(0,180)}`);}
 }
 // Re-check a small rotating batch of already tracked official pages each day.
 // This catches date changes even when a search provider no longer ranks the page.
 try {
  const {data:staleRows,error}=await client.from('opportunities').select('*').eq('archived',false).order('last_verified_at',{ascending:true,nullsFirst:true}).limit(8);
  if(error)throw error;
  for(const row of staleRows||[]){
   const url=String(row.source_url);if(seen.has(url))continue;seen.add(url);stats.scanned++;
   try{
    const page=await fetchOfficialPage(url);
    const parsed=await parseAndVerify(page.finalUrl,row.category as Category,page.text);
    if(!parsed){await client.from('opportunities').update({last_verified_at:new Date().toISOString()}).eq('id',row.id);stats.skipped++;continue;}
    const nextDates=datesFrom(parsed as unknown as Record<string,unknown>);
    const oldDates={application_open_date:row.application_open_date,application_deadline:row.application_deadline,exam_date:row.exam_date,result_date:row.result_date};
    const mergedDates={application_open_date:nextDates.application_open_date||row.application_open_date,application_deadline:nextDates.application_deadline||row.application_deadline,exam_date:nextDates.exam_date||row.exam_date,result_date:nextDates.result_date||row.result_date};
    const changed=Object.keys(mergedDates).some(k=>mergedDates[k as keyof typeof mergedDates]!==oldDates[k as keyof typeof oldDates]);
    const {error:updateError}=await client.from('opportunities').update({title:parsed.title,organization:parsed.organization,summary:parsed.summary,eligibility_summary:parsed.eligibility_summary,...mergedDates,dates_verified:parsed.evidence.length>0,verification_status:parsed.evidence.length>0?'verified':'date_unverified',confidence:parsed.confidence,profile_fit_verified:true,compensation:parsed.compensation,evidence:parsed.evidence,last_verified_at:new Date().toISOString()}).eq('id',row.id);
    if(updateError)throw updateError;
    if(changed){stats.updated++;await client.from('date_changes').insert({opportunity_id:row.id,old_dates:oldDates,new_dates:mergedDates,source_url:url});await sendNotice({title:`Important date changed: ${parsed.title}`,body:'An official source changed one or more tracked dates. Open the source and review the updated schedule.',url:'/',tag:`date-change-${row.id}`});}
    else stats.skipped++;
   }catch(error){stats.errors.push(`${url}: ${String(error).slice(0,180)}`);}
  }
 }catch(error){stats.errors.push(`Tracked-page recheck: ${String(error).slice(0,180)}`);}
 return stats;
}
