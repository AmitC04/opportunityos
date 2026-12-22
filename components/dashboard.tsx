'use client';
import { useCallback, useEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import {
  Activity, AlertTriangle, Archive, ArrowDownRight, ArrowUpRight, Bell, BellRing, BookOpen, BriefcaseBusiness,
  CalendarDays, Check, CheckCircle2, ChevronRight, Clock3, ExternalLink, FileCheck2, Filter,
  GraduationCap, Globe2, LayoutDashboard, LogOut, Menu, Plus, Radar, RefreshCw, Search,
  Settings2, ShieldCheck, Smartphone, Sparkles, Target, X
} from 'lucide-react';
import type { Opportunity, Category } from '@/lib/types';

type Settings={vapidPublicKey:string|null;channels:{webPush:boolean;email:boolean;telegram:boolean};updateTime:string};
type Nav='overview'|'opportunities'|'calendar'|'settings';
type ScanReport={status:'running'|'success'|'partial'|'error';startedAt:string;completedAt?:string;scanned:number;added:number;updated:number;skipped:number;reminders:number;errors:string[];message?:string};
const LAST_SCAN_KEY='opportunityos:lastSuccessfulScanAt';
const categoryMeta:Record<Category,{label:string;icon:string}>={
 government_job:{label:'Government',icon:'🏛️'},psu:{label:'PSU',icon:'⚙️'},pg_entrance:{label:'PG entrance',icon:'🎓'},open_source:{label:'Open source',icon:'💻'},internship:{label:'Internship',icon:'🧪'},full_time:{label:'Full-time',icon:'💼'},scholarship:{label:'Scholarship',icon:'🏅'},research:{label:'Research',icon:'🔬'}
};
const navItems:Array<{id:Nav;label:string;icon:typeof LayoutDashboard}>=[{id:'overview',label:'Overview',icon:LayoutDashboard},{id:'opportunities',label:'Opportunities',icon:Target},{id:'calendar',label:'Timeline',icon:CalendarDays},{id:'settings',label:'Settings',icon:Settings2}];
function displayDate(date:string|null){if(!date)return 'Not announced';return new Date(`${date}T00:00:00`).toLocaleDateString('en-IN',{day:'numeric',month:'short',year:'numeric'});}
function displayDateTime(iso:string|null){if(!iso)return 'Never';const d=new Date(iso);if(Number.isNaN(d.getTime()))return 'Never';return d.toLocaleString('en-IN',{timeZone:'Asia/Kolkata',day:'numeric',month:'short',year:'numeric',hour:'2-digit',minute:'2-digit'})+' IST';}
function dateDiff(date:string){const today=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kolkata',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());return Math.ceil((Date.parse(`${date}T00:00:00Z`)-Date.parse(today+'T00:00:00Z'))/86400000);}
function nextMilestone(o:Opportunity){const list=[['application_deadline','Apply by'],['exam_date','Exam'],['application_open_date','Opens'],['result_date','Result']] as const;const upcoming=list.map(([field,label])=>({date:o[field],label})).filter(x=>x.date&&dateDiff(x.date)>=0).sort((a,b)=>a.date!.localeCompare(b.date!));return upcoming[0]||null;}
function countdown(date:string){const d=dateDiff(date);if(d===0)return 'Today';if(d===1)return 'Tomorrow';return `${d} days left`;}
function initials(text:string){return text.split(/\s+/).slice(0,2).map(x=>x[0]).join('').toUpperCase();}
function urlBase64ToUint8Array(base64String:string){const padding='='.repeat((4-base64String.length%4)%4);const base64=(base64String+padding).replace(/-/g,'+').replace(/_/g,'/');const raw=window.atob(base64);return Uint8Array.from([...raw].map(c=>c.charCodeAt(0)));}

export default function Dashboard(){
 const [items,setItems]=useState<Opportunity[]>([]);const [settings,setSettings]=useState<Settings|null>(null);const [nav,setNav]=useState<Nav>('overview');const [search,setSearch]=useState('');const [category,setCategory]=useState('all');const [loading,setLoading]=useState(true);const [loadError,setLoadError]=useState<string|null>(null);const [scanning,setScanning]=useState(false);const [scanReport,setScanReport]=useState<ScanReport|null>(null);const [lastSuccessfulScanAt,setLastSuccessfulScanAt]=useState<string|null>(null);const [testing,setTesting]=useState(false);const [toast,setToast]=useState('');const [pushEnabled,setPushEnabled]=useState(false);const [deferredPrompt,setDeferredPrompt]=useState<any>(null);const [showInstallHelp,setShowInstallHelp]=useState(false);const [mobileMenu,setMobileMenu]=useState(false);
 const load=useCallback(async()=>{
  setLoading(true);
  setLoadError(null);
  try{
   const [a,b]=await Promise.all([fetch('/api/opportunities'),fetch('/api/settings')]);
   if(a.status===401||b.status===401){window.location.href='/login';return;}
   const ad=await a.json().catch(()=>({}));
   const bd=await b.json().catch(()=>({}));
   if(b.ok)setSettings(bd);
   if(!a.ok){
    setItems([]);
    setLoadError(typeof ad.error==='string'?ad.error:`Failed to load opportunities (HTTP ${a.status}).`);
   }else{
    const list=(ad.opportunities||[]) as Opportunity[];
    setItems(list);
    const latestVerified=list.map(o=>o.last_verified_at).filter((x):x is string=>!!x).sort().at(-1)||null;
    if(latestVerified)setLastSuccessfulScanAt(prev=>prev&&prev>latestVerified?prev:latestVerified);
   }
  }catch(e){
   setLoadError(e instanceof Error?e.message:'Could not load data. Check your database setup.');
  }finally{setLoading(false);}
 },[]);
 useEffect(()=>{try{const saved=window.localStorage.getItem(LAST_SCAN_KEY);if(saved)setLastSuccessfulScanAt(saved);}catch{}},[]);
 useEffect(()=>{load();const handler=(e:Event)=>{e.preventDefault();setDeferredPrompt(e);};window.addEventListener('beforeinstallprompt',handler);return()=>window.removeEventListener('beforeinstallprompt',handler);},[load]);
 useEffect(()=>{if('serviceWorker'in navigator)navigator.serviceWorker.register('/sw.js').then(reg=>{if(reg.pushManager)reg.pushManager.getSubscription().then(s=>setPushEnabled(!!s));}).catch(()=>{});},[]);
 useEffect(()=>{if(toast){const t=setTimeout(()=>setToast(''),4200);return()=>clearTimeout(t);}},[toast]);
 const filtered=useMemo(()=>items.filter(o=>(category==='all'||o.category===category)&&`${o.title} ${o.organization||''} ${o.summary||''}`.toLowerCase().includes(search.toLowerCase())),[items,category,search]);
 const upcoming=useMemo(()=>items.map(o=>({o,m:nextMilestone(o)})).filter(x=>x.m).sort((a,b)=>a.m!.date!.localeCompare(b.m!.date!)),[items]);
 const openApplications=items.filter(o=>o.application_deadline&&dateDiff(o.application_deadline)>=0).length;
 const upcomingExams=items.filter(o=>o.exam_date&&dateDiff(o.exam_date)>=0).length;
 const newlyDiscovered=items.filter(o=>Date.now()-Date.parse(o.discovered_at)<7*86400000).length;
 async function enablePush(){try{if(!('serviceWorker'in navigator)||!('PushManager'in window)||!settings?.vapidPublicKey)throw new Error('Push is not configured. Add VAPID keys and redeploy.');const isIOS=/iphone|ipad|ipod/i.test(navigator.userAgent);const isInstalled=window.matchMedia('(display-mode: standalone)').matches||Boolean((navigator as Navigator&{standalone?:boolean}).standalone);if(isIOS&&!isInstalled){setShowInstallHelp(true);throw new Error('On iPhone, add OpportunityOS to the Home Screen first, then enable notifications.');}const permission=await Notification.requestPermission();if(permission!=='granted')throw new Error('Notification permission was not granted.');const reg=await navigator.serviceWorker.register('/sw.js');const sub=await reg.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:urlBase64ToUint8Array(settings.vapidPublicKey)});const r=await fetch('/api/push/subscribe',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(sub)});if(!r.ok)throw new Error((await r.json()).error||'Unable to save notification subscription.');setPushEnabled(true);setToast('Phone notifications are enabled.');}catch(e){setToast(e instanceof Error?e.message:'Could not enable notifications.');}}
 async function runScan(){
  const startedAt=new Date().toISOString();
  setScanning(true);
  setScanReport({status:'running',startedAt,scanned:0,added:0,updated:0,skipped:0,reminders:0,errors:[],message:'Searching official domains, fetching notices and verifying dates…'});
  try{
   const r=await fetch('/api/scan',{method:'POST'});
   if(r.status===401){window.location.href='/login';return;}
   const data=await r.json().catch(()=>({}));
   if(!r.ok)throw new Error(typeof data.error==='string'?data.error:`Scan failed (HTTP ${r.status}).`);
   const d=data.discovery||{scanned:0,added:0,updated:0,skipped:0,errors:[]};
   const rem=data.reminders||{reminders:0};
   const errors=Array.isArray(d.errors)?d.errors.map(String):[];
   const completedAt=new Date().toISOString();
   const hasErrors=errors.length>0;
   const report:ScanReport={
    status:hasErrors?'partial':'success',
    startedAt,
    completedAt,
    scanned:Number(d.scanned||0),
    added:Number(d.added||0),
    updated:Number(d.updated||0),
    skipped:Number(d.skipped||0),
    reminders:Number(rem.reminders||0),
    errors,
    message:hasErrors?`Scan finished with ${errors.length} issue${errors.length===1?'':'s'}.`:`Scan complete · ${Number(d.scanned||0)} sources checked.`
   };
   setScanReport(report);
   if(!hasErrors){
    setLastSuccessfulScanAt(completedAt);
    try{window.localStorage.setItem(LAST_SCAN_KEY,completedAt);}catch{}
   }
   setToast(hasErrors?`Scan completed with ${errors.length} error(s): ${errors[0]}`:`Scan complete · ${report.scanned} scanned · ${report.added} new · ${report.updated} updated`);
   await load();
  }catch(e){
   const message=e instanceof Error?e.message:'Scan failed.';
   setScanReport({status:'error',startedAt,completedAt:new Date().toISOString(),scanned:0,added:0,updated:0,skipped:0,reminders:0,errors:[message],message});
   setToast(message);
  }finally{setScanning(false);}
 }
 async function archive(id:string){try{const r=await fetch(`/api/opportunities/${id}`,{method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify({archived:true})});if(!r.ok)throw new Error('Could not archive opportunity');setItems(x=>x.filter(i=>i.id!==id));setToast('Opportunity archived.');}catch(e){setToast(String(e));}}
 async function testNotifications(){setTesting(true);try{const r=await fetch('/api/notifications/test',{method:'POST'});const data=await r.json();if(!r.ok)throw new Error(data.error||'Test failed');setToast(`Test sent via ${data.delivered.join(', ')}.`);}catch(e){setToast(e instanceof Error?e.message:'Notification test failed.');}finally{setTesting(false);}}
 async function logout(){await fetch('/api/auth/logout',{method:'POST'});window.location.href='/login';}
 async function install(){if(deferredPrompt){await deferredPrompt.prompt();setDeferredPrompt(null);}else setShowInstallHelp(true);}
 const pageTitle=navItems.find(n=>n.id===nav)?.label||'Overview';
 return <div className="app-shell">
  <aside className={`sidebar ${mobileMenu?'sidebar-open':''}`}>
   <div className="brand"><div className="brand-mark small"><Radar size={20}/></div><div><strong>Opportunity<span>OS</span></strong><small>PERSONAL TRACKER</small></div><button className="icon-btn close-sidebar" onClick={()=>setMobileMenu(false)}><X size={18}/></button></div>
   <div className="sidebar-label">WORKSPACE</div><nav>{navItems.map(n=><button key={n.id} onClick={()=>{setNav(n.id);setMobileMenu(false);}} className={`nav-link ${nav===n.id?'active':''}`}><n.icon size={18}/><span>{n.label}</span>{n.id==='opportunities'&&items.length>0&&<em>{items.length}</em>}</button>)}</nav>
   <div className="side-spacer"/>
   <div className="sidebar-status"><div className="status-orb"><ShieldCheck size={18}/></div><div><b>Official sources only</b><span>Verified dates, not guesses</span></div></div>
   <button className="nav-link logout-link" onClick={logout}><LogOut size={18}/><span>Sign out</span></button>
   <div className="sidebar-bottom">PRIVATE WORKSPACE <span>·</span> INDIA / IST</div>
  </aside>
  {mobileMenu&&<button className="scrim" aria-label="Close menu" onClick={()=>setMobileMenu(false)}/>}
  <main className="main-area">
   <header className="topbar"><button className="icon-btn menu-toggle" onClick={()=>setMobileMenu(true)}><Menu size={20}/></button><div className="breadcrumb">Workspace <ChevronRight size={14}/> <b>{pageTitle}</b></div><div className="top-actions"><div className="live-pill"><span/> DAILY MONITOR</div><button className="icon-btn" onClick={load} title="Refresh"><RefreshCw size={17}/></button><div className="avatar">AC</div></div></header>
   <div className="content-wrap">
    {loadError&&<div className="alert-banner error" role="alert"><AlertTriangle size={17}/><div><b>Database or backend error</b><p>{loadError}</p></div><button className="icon-btn" onClick={()=>setLoadError(null)} aria-label="Dismiss error"><X size={15}/></button></div>}
    {(nav==='overview'||nav==='opportunities')&&<ScanStatusPanel report={scanReport} lastSuccessfulScanAt={lastSuccessfulScanAt} onDismiss={()=>setScanReport(null)}/>}
    {nav==='overview'&&<>
     <section className="welcome-row"><div><div className="eyebrow"><Sparkles size={14}/> YOUR OPPORTUNITY RADAR</div><h1>Your opportunity radar<span className="heading-dot">.</span></h1><p>Every opening, exam and deadline. One place. No missed dates.</p></div><button className="primary-btn compact" onClick={runScan} disabled={scanning}><RefreshCw size={16} className={scanning?'spin':''}/>{scanning?'Scanning official sites':'Run a scan'}</button></section>
     <section className="stat-grid">
      <StatCard icon={<Target/>} label="Tracked opportunities" value={items.length} foot="Verified official records" tone="mint"/>
      <StatCard icon={<Clock3/>} label="Application deadlines" value={openApplications} foot="Still open or upcoming" tone="blue"/>
      <StatCard icon={<GraduationCap/>} label="Upcoming exams" value={upcomingExams} foot="Dates confirmed at source" tone="purple"/>
      <StatCard icon={<Sparkles/>} label="New this week" value={newlyDiscovered} foot="Discovered in the last 7 days" tone="amber"/>
     </section>
     <section className="main-grid">
      <div className="panel opportunities-panel"><div className="panel-head"><div><div className="eyebrow">YOUR WATCHLIST</div><h2>Coming up next</h2></div><button className="text-button" onClick={()=>setNav('opportunities')}>View all <ChevronRight size={15}/></button></div>
       {loading?<Loading/>:upcoming.length?<div className="opportunity-list">{upcoming.slice(0,6).map(({o,m})=><OpportunityRow key={o.id} item={o} milestone={m!} onArchive={archive}/>)}</div>:<Empty icon={<CalendarDays/>} title="Your timeline is clear" text="Verified opportunities will appear here after the daily scan finds them."/>}
      </div>
      <div className="right-stack">
       <div className="panel radar-panel"><div className="panel-head"><div><div className="eyebrow">AUTOMATION</div><h2>Daily radar</h2></div><div className="radar-icon"><Radar size={19}/></div></div><div className="radar-time">08:00 <span>AM</span></div><p>Every day · Asia/Kolkata</p><div className="radar-divider"/><div className="checkline"><CheckCircle2 size={16}/> Official recruitment & exam sites</div><div className="checkline"><CheckCircle2 size={16}/> Date change detection</div><div className="checkline"><CheckCircle2 size={16}/> Personal reminder schedule</div><div className="radar-foot"><span className="green-dot"/> {settings?.channels?Object.values(settings.channels).filter(Boolean).length:0} notification channels configured</div></div>
       <div className="panel push-panel"><div className="push-icon"><BellRing size={19}/></div><div className="push-copy"><h3>{pushEnabled?'Phone alerts are on':'Get alerts on your phone'}</h3><p>{pushEnabled?'This device is subscribed to OpportunityOS.':'Install the app and enable push notifications to get reminders even when it is closed.'}</p></div><button className="outline-btn full" onClick={pushEnabled?install:enablePush}>{pushEnabled?'Install / app help':'Enable phone notifications'} <ChevronRight size={15}/></button></div>
      </div>
     </section>
     <section className="bottom-grid"><div className="panel category-panel"><div className="panel-head"><div><div className="eyebrow">TRACKING SCOPE</div><h2>All categories</h2></div><Globe2 size={18} className="subtle-icon"/></div><div className="category-grid">{Object.entries(categoryMeta).map(([key,val])=><button key={key} className="category-chip" onClick={()=>{setCategory(key);setNav('opportunities');}}><span>{val.icon}</span><b>{val.label}</b><ChevronRight size={14}/></button>)}</div></div>
      <div className="panel reminder-panel"><div className="panel-head"><div><div className="eyebrow">SMART REMINDERS</div><h2>Your reminder rhythm</h2></div><Bell size={18} className="subtle-icon"/></div><div className="reminder-rules"><Rule color="mint" time="30+ days" cadence="Every 3 days"/><Rule color="blue" time="8–30 days" cadence="Every 2 days"/><Rule color="amber" time="0–7 days" cadence="Daily"/></div><p className="micro-note">Application deadlines and exam dates are tracked independently.</p></div>
     </section>
    </>}
    {nav==='opportunities'&&<><section className="page-heading"><div><div className="eyebrow">YOUR TRACKED DATABASE</div><h1>Opportunities<span className="heading-dot">.</span></h1><p>Every record must link back to an approved official source.</p></div><button className="primary-btn compact" disabled={scanning} onClick={runScan}><RefreshCw size={16} className={scanning?'spin':''}/>Scan now</button></section><div className="filter-bar"><div className="search-field"><Search size={17}/><input value={search} onChange={e=>setSearch(e.target.value)} placeholder="Search roles, exams, organisations…"/></div><div className="select-field"><Filter size={16}/><select value={category} onChange={e=>setCategory(e.target.value)}><option value="all">All categories</option>{Object.entries(categoryMeta).map(([k,v])=><option value={k} key={k}>{v.label}</option>)}</select></div></div>{loading?<Loading/>:filtered.length?<div className="all-opportunities">{filtered.map(o=><OpportunityCard key={o.id} item={o} onArchive={archive}/>)}</div>:<Empty icon={<Search/>} title="No matching opportunities" text="Try another category or wait for the next official-source scan."/>}</>}
    {nav==='calendar'&&<><section className="page-heading"><div><div className="eyebrow">DEADLINES & EXAM DATES</div><h1>Timeline<span className="heading-dot">.</span></h1><p>Upcoming milestones extracted from verified official notifications.</p></div></section>{loading?<Loading/>:upcoming.length?<div className="timeline">{upcoming.map(({o,m})=><div className="timeline-item" key={`${o.id}-${m!.label}`}><div className="timeline-date"><b>{new Date(`${m!.date}T00:00:00`).getDate()}</b><span>{new Date(`${m!.date}T00:00:00`).toLocaleDateString('en-IN',{month:'short'})}</span></div><div className="timeline-line"/><div className="timeline-body"><div className="timeline-top"><b>{o.title}</b><span>{countdown(m!.date!)}</span></div><p>{m!.label} · {displayDate(m!.date)}</p><small>{o.organization||categoryMeta[o.category].label} · Officially verified</small></div><a href={o.source_url} target="_blank" rel="noreferrer" className="icon-btn"><ExternalLink size={16}/></a></div>)}</div>:<Empty icon={<CalendarDays/>} title="No upcoming dates yet" text="The timeline fills as the scanner verifies dates from official notices."/>}</>}
    {nav==='settings'&&<><section className="page-heading"><div><div className="eyebrow">PERSONAL PREFERENCES</div><h1>Settings<span className="heading-dot">.</span></h1><p>Notification channels, schedule and verification policy.</p></div></section><div className="settings-grid"><div className="panel settings-panel"><h2>Notification channels</h2><p className="panel-description">Connect the channels you selected. Credentials stay in your private deployment environment.</p><Channel icon={<Smartphone/>} name="Web push" description="Alerts on the phone where this app is installed" ready={!!settings?.channels.webPush} active={pushEnabled} action={enablePush} actionLabel={pushEnabled?'Enabled':'Enable on this device'}/><Channel icon={<Activity/>} name="Email" description="Daily digest, date changes and reminders via Resend" ready={!!settings?.channels.email}/><Channel icon={<Bell/>} name="Telegram" description="Instant messages to your private Telegram chat" ready={!!settings?.channels.telegram}/><button className="outline-btn full" onClick={testNotifications} disabled={testing}>{testing?'Sending test…':'Send test notification'} <ChevronRight size={15}/></button></div><div className="panel settings-panel"><h2>Daily automation</h2><div className="setting-large"><span className="setting-time">08:00</span><span>AM · Asia/Kolkata (IST)</span></div><p className="panel-description">A daily run discovers new listings, checks existing official pages for changed dates, and sends reminders that are due.</p><div className="setting-row"><span>Discovery frequency</span><b>Every day</b></div><div className="setting-row"><span>First reminder cadence</span><b>Every 3 days</b></div><div className="setting-row"><span>Scope</span><b>All 8 categories</b></div></div><div className="panel settings-panel"><h2>Verification policy</h2><div className="policy-row"><ShieldCheck/><div><b>Official domains only</b><p>Search leads are discarded unless the destination host is on the approved registry.</p></div></div><div className="policy-row"><FileCheck2/><div><b>Evidence-backed dates</b><p>A date is stored only when an exact quote from the fetched official page supports it.</p></div></div><div className="policy-row"><Archive/><div><b>PDFs and uncertain pages</b><p>Not auto-published in this first version. They require a later PDF parser or manual review.</p></div></div></div><div className="panel settings-panel install-panel"><h2>Install on your phone</h2><p className="panel-description">Add OpportunityOS to your home screen for an app-like, full-screen experience.</p><button className="outline-btn full" onClick={install}>Install / show instructions <ChevronRight size={15}/></button>{showInstallHelp&&<div className="install-instructions"><b>Android (Chrome)</b><p>Open this site in Chrome → menu ⋮ → Install app / Add to Home screen.</p><b>iPhone (Safari)</b><p>Open in Safari → Share → Add to Home Screen. Then open the installed app and tap Enable phone notifications.</p></div>}</div></div></>}
   </div>
  </main>
  <nav className="mobile-tabs">{navItems.map(n=><button key={n.id} onClick={()=>setNav(n.id)} className={nav===n.id?'selected':''}><n.icon size={19}/><span>{n.label}</span></button>)}</nav>
  {toast&&<div className="toast"><Check size={16}/>{toast}<button onClick={()=>setToast('')}><X size={15}/></button></div>}
 </div>;
}
function StatCard({icon,label,value,foot,tone}:{icon:ReactNode;label:string;value:number;foot:string;tone:string}){return <div className={`stat-card ${tone}`}><div className="stat-top"><span>{label}</span><div className="stat-icon">{icon}</div></div><div className="stat-number">{value.toString().padStart(2,'0')}</div><div className="stat-foot"><span className="mini-dot"/>{foot}</div></div>}
function OpportunityRow({item,milestone,onArchive}:{item:Opportunity;milestone:{date:string|null;label:string};onArchive:(id:string)=>void}){return <div className="op-row"><div className="op-symbol">{categoryMeta[item.category].icon}</div><div className="op-main"><div className="op-title-line"><b>{item.title}</b><span className="verified-tag"><CheckCircle2 size={12}/>Verified</span></div><p>{item.organization||categoryMeta[item.category].label} <span>·</span> {milestone.label} {displayDate(milestone.date)}</p></div><div className="op-deadline"><b>{countdown(milestone.date!)}</b><small>{milestone.date}</small></div><a className="row-link" href={item.source_url} target="_blank" rel="noreferrer"><ExternalLink size={15}/></a><button className="row-archive" onClick={()=>onArchive(item.id)} title="Archive"><Archive size={15}/></button></div>}
function OpportunityCard({item,onArchive}:{item:Opportunity;onArchive:(id:string)=>void}){const m=nextMilestone(item);return <article className="op-card"><div className="op-card-top"><span className="category-badge">{categoryMeta[item.category].icon} {categoryMeta[item.category].label}</span><span className={item.dates_verified?'verified-tag':'pending-tag'}>{item.dates_verified?<CheckCircle2 size={12}/>:<Clock3 size={12}/>}{item.dates_verified?'Dates verified':'Dates awaited'}</span></div><h3>{item.title}</h3><p>{item.summary||item.organization||'Official opportunity notice'}</p>{item.eligibility_summary&&<div className="eligibility"><b>Eligibility</b><span>{item.eligibility_summary}</span></div>}<div className="date-chips">{item.application_deadline&&<span><Clock3 size={13}/>Apply by {displayDate(item.application_deadline)}</span>}{item.exam_date&&<span><GraduationCap size={13}/>Exam {displayDate(item.exam_date)}</span>}{item.application_open_date&&<span><ArrowUpRight size={13}/>Opens {displayDate(item.application_open_date)}</span>}</div><div className="op-card-foot"><span><ShieldCheck size={13}/> {item.source_domain}</span><div><a href={item.source_url} target="_blank" rel="noreferrer">Official notice <ExternalLink size={13}/></a><button onClick={()=>onArchive(item.id)} title="Archive"><Archive size={14}/></button></div></div></article>}
function Rule({color,time,cadence:freq}:{color:string;time:string;cadence:string}){return <div className="rule-row"><span className={`rule-dot ${color}`}/><b>{time}</b><span>{freq}</span></div>}
function Channel({icon,name,description,ready,active,action,actionLabel}:{icon:ReactNode;name:string;description:string;ready:boolean;active?:boolean;action?:()=>void;actionLabel?:string}){return <div className="channel-row"><div className="channel-icon">{icon}</div><div className="channel-copy"><b>{name}</b><p>{description}</p></div><div className="channel-state"><span className={ready?'state-ready':'state-missing'}>{active?'Active':ready?'Configured':'Setup needed'}</span>{action&&<button onClick={action}>{actionLabel}</button>}</div></div>}
function Empty({icon,title,text}:{icon:ReactNode;title:string;text:string}){return <div className="empty-state"><div>{icon}</div><b>{title}</b><p>{text}</p></div>}
function Loading(){return <div className="loading-state"><span className="loader"/>Loading your tracker…</div>}
function ScanStatusPanel({report,lastSuccessfulScanAt,onDismiss}:{report:ScanReport|null;lastSuccessfulScanAt:string|null;onDismiss:()=>void}){
 if(!report){
  return <div className="scan-strip"><span><Clock3 size={14}/> Last successful scan: <b>{displayDateTime(lastSuccessfulScanAt)}</b></span></div>;
 }
 const badgeLabel=report.status==='running'?'Scanning…':report.status==='success'?'Completed':report.status==='partial'?'Completed with errors':'Failed';
 return <section className={`panel scan-panel scan-${report.status}`} aria-live="polite">
  <div className="scan-head">
   <div className="scan-title">
    {report.status==='running'?<RefreshCw size={17} className="spin"/>:report.status==='success'?<CheckCircle2 size={17}/>:<AlertTriangle size={17}/>}
    <div>
     <b>{report.message||'Official source scan'}</b>
     <small>Last successful scan: {displayDateTime(lastSuccessfulScanAt)}{report.completedAt?` · This run: ${displayDateTime(report.completedAt)}`:''}</small>
    </div>
   </div>
   <div className="scan-head-right">
    <span className={`scan-badge ${report.status}`}>{badgeLabel}</span>
    {report.status!=='running'&&<button className="icon-btn" onClick={onDismiss} aria-label="Dismiss scan report"><X size={15}/></button>}
   </div>
  </div>
  {report.status!=='running'&&<div className="scan-metrics">
   <div><span>Sources scanned</span><b>{report.scanned}</b></div>
   <div><span>New discovered</span><b>{report.added}</b></div>
   <div><span>Date updates</span><b>{report.updated}</b></div>
   <div><span>Skipped</span><b>{report.skipped}</b></div>
   <div><span>Failed / errors</span><b>{report.errors.length}</b></div>
  </div>}
  {report.errors.length>0&&<div className="scan-errors">
   <b>Error &amp; failed source details</b>
   <ul>{report.errors.map((err,idx)=><li key={`${idx}-${err.slice(0,24)}`}>{err}</li>)}</ul>
  </div>}
 </section>;
}
