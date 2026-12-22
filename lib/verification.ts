import OpenAI from 'openai';
import type { Category } from './types';
import { domainFor } from './sources';
export type ParsedOpportunity={title:string;organization:string|null;category:Category;summary:string;eligibility_summary:string|null;application_open_date:string|null;application_deadline:string|null;exam_date:string|null;result_date:string|null;evidence:Array<{field:string;quote:string}>;profile_match:boolean;eligibility_evidence:string|null;compensation:string|null;confidence:number};
function cleanHtml(html:string){return html.replace(/<(script|style|noscript|svg)[\s\S]*?<\/\1>/gi,' ').replace(/<\/(p|div|li|tr|h[1-6]|br|section|article)>/gi,'\n').replace(/<[^>]+>/g,' ').replace(/&nbsp;/g,' ').replace(/&amp;/g,'&').replace(/&quot;/g,'"').replace(/&#39;/g,"'").replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/[ \t]+/g,' ').replace(/\n\s*\n+/g,'\n').trim().slice(0,24000);}
export async function fetchOfficialPage(url:string){if(!domainFor(url))throw new Error('Source host is not in the official-source registry.');const response=await fetch(url,{redirect:'follow',signal:AbortSignal.timeout(8000),headers:{'User-Agent':'OpportunityOS/1.0 (personal opportunity tracker)'},cache:'no-store'});if(!response.ok)throw new Error(`Source returned HTTP ${response.status}`);const finalUrl=response.url;if(!domainFor(finalUrl))throw new Error('Official page redirected outside the approved official domains.');const contentType=response.headers.get('content-type')||'';if(!contentType.includes('text/html')&&!contentType.includes('text/plain'))throw new Error('Non-HTML notification (often a PDF): retained as a source lead but not auto-published.');return {text:cleanHtml(await response.text()),finalUrl};}
function isIsoDate(v:string|null){return v===null||/^\d{4}-\d{2}-\d{2}$/.test(v);}
function dateTokens(text:string){
 const tokens:string[]=[];
 const patterns=[/\b\d{4}-\d{2}-\d{2}\b/g,/\b\d{1,2}[/-]\d{1,2}[/-]\d{4}\b/g,/\b\d{1,2}(?:st|nd|rd|th)?[\s,.-]+(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:tember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)[\s,.-]+\d{4}\b/gi,/\b(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:tember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\s+\d{1,2},?\s+\d{4}\b/gi];
 for(const pattern of patterns)for(const m of text.matchAll(pattern))tokens.push(m[0]);return tokens;
}
function toIso(token:string){
 if(/^\d{4}-\d{2}-\d{2}$/.test(token))return token;
 const slash=token.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);if(slash){const d=Number(slash[1]),m=Number(slash[2]),y=Number(slash[3]);if(m>12)return `${y}-${String(d).padStart(2,'0')}-${String(m).padStart(2,'0')}`;return `${y}-${String(m).padStart(2,'0')}-${String(d).padStart(2,'0')}`;}
 const cleaned=token.replace(/(\d+)(st|nd|rd|th)/i,'$1').trim();
 // Parse in UTC so server/local timezone offsets (e.g. IST) never shift calendar dates by -1 day.
 const parsed=Date.parse(`${cleaned} UTC`);
 const fallback=Number.isNaN(parsed)?Date.parse(cleaned):parsed;
 if(Number.isNaN(fallback))return null;
 const d=new Date(fallback);
 return `${d.getUTCFullYear()}-${String(d.getUTCMonth()+1).padStart(2,'0')}-${String(d.getUTCDate()).padStart(2,'0')}`;
}
function titleGroundedInPage(title:string,pageText:string){
 const norm=(v:string)=>v.toLowerCase().replace(/[^a-z0-9\s]/g,' ').replace(/\s+/g,' ').trim();
 const normPage=norm(pageText);
 const words=norm(title).split(' ').filter(w=>w.length>=3);
 if(!words.length)return normPage.includes(norm(title));
 const hits=words.filter(w=>normPage.includes(w)).length;
 return hits>=Math.ceil(words.length*0.5);
}
function quoteIsEvidence(quote:string,pageText:string,date:string|null){const norm=(s:string)=>s.toLowerCase().replace(/\s+/g,' ').trim();return quote.length>=12&&norm(pageText).includes(norm(quote))&&(!date||dateTokens(quote).some(t=>toIso(t)===date));}
function compensationBelowTarget(text:string|null,category:Category){
 if(!text)return false;const v=text.toLowerCase().replace(/,/g,'').replace(/₹|inr/g,' ');
 if(category==='internship'){
  if(/unpaid|no stipend|without stipend|voluntary/i.test(v))return true;
  const k=v.match(/(\d+(?:\.\d+)?)\s*k\s*(?:\/|per\s*)?(?:month|monthly|pm)/i);if(k)return Number(k[1])*1000<15000;
  const monthly=v.match(/(\d+(?:\.\d+)?)\s*(?:\/|per\s*)?(?:month|monthly|pm)/i);if(monthly)return Number(monthly[1])<15000;
 }
 if(category==='full_time'){
  const lpa=v.match(/(\d+(?:\.\d+)?)\s*(?:lpa|lakhs?|lac)(?:\s*(?:per annum|p\.?a\.?))?/i);if(lpa)return Number(lpa[1])<10;
  const annual=v.match(/(\d+(?:\.\d+)?)\s*(?:per annum|\/year|annual|p\.?a\.?)/i);if(annual)return Number(annual[1])<1000000;
 }
 return false;
}
export async function parseAndVerify(url:string,category:Category,pageText:string):Promise<ParsedOpportunity|null>{
 const client=new OpenAI({apiKey:process.env.OPENAI_API_KEY});const model=process.env.OPENAI_MODEL||'gpt-4.1-mini';
 const response=await client.chat.completions.create({model,response_format:{type:'json_object'},temperature:0,messages:[
  {role:'system',content:'Extract one real recruitment, entrance exam, fellowship, scholarship, internship, research or open-source opportunity from the supplied official page text. This is for one user in India: final-year B.Tech Electronics & Communication Engineering (ECE), graduating in 2027; interested in government technical roles, PSU, M.Tech/MS/MBA/PG, research, open source, software engineering, full-stack, AI/ML, data and ECE roles. Minimum target compensation is INR 10 LPA for full-time jobs and INR 15,000/month for internships. Never infer or guess dates or eligibility. Return a JSON object with keys: title, organization, category, summary, eligibility_summary, application_open_date, application_deadline, exam_date, result_date, evidence (array of {field,quote}), profile_match (boolean), eligibility_evidence (string or null), compensation (string or null), confidence (0..1). Dates must be ISO YYYY-MM-DD or null. Only include a date if explicitly stated; for every non-null date provide an exact verbatim quote containing that date and its meaning. Set profile_match true only when the official text explicitly supports the user profile (ECE/engineering/all branches or the relevant B.Tech 2027 batch, or an appropriate PG/open-source/research eligibility). For full-time and internships, if the stated pay is below the threshold, set false; if pay is not disclosed, it may still match but say Not disclosed in compensation. eligibility_evidence must be an exact verbatim quote supporting profile_match. If eligibility is missing, unclear or not supported, set profile_match false. Do not invent any fields.'},
  {role:'user',content:JSON.stringify({official_url:url,suggested_category:category,page_text:pageText})}
 ]});
 const raw=response.choices[0]?.message?.content;if(!raw)return null;const data=JSON.parse(raw) as ParsedOpportunity;if(!data.title||!domainFor(url)||data.profile_match!==true||!data.eligibility_evidence)return null;
 const normalize=(v:string)=>v.toLowerCase().replace(/\s+/g,' ').trim();if(!normalize(pageText).includes(normalize(data.eligibility_evidence)))return null;if(!titleGroundedInPage(data.title,pageText))return null;if(compensationBelowTarget(data.compensation,data.category))return null;
 const allowed=['government_job','psu','pg_entrance','open_source','internship','full_time','scholarship','research'];if(!allowed.includes(data.category))data.category=category;
 const fields:Array<keyof Pick<ParsedOpportunity,'application_open_date'|'application_deadline'|'exam_date'|'result_date'>>=['application_open_date','application_deadline','exam_date','result_date'];const validEvidence:ParsedOpportunity['evidence']=[];
 for(const field of fields){const date=data[field];if(!date)continue;const ev=(data.evidence||[]).find(x=>x.field===field&&quoteIsEvidence(x.quote,pageText,date));if(!isIsoDate(date)||!ev||Number.isNaN(Date.parse(`${date}T00:00:00Z`)))data[field]=null;else validEvidence.push({field,quote:ev.quote});}
 data.evidence=validEvidence;data.confidence=Math.max(0,Math.min(1,Number(data.confidence)||0));return data;
}
