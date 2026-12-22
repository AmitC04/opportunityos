import type { Category } from './types';
export const OFFICIAL_DOMAINS: Record<Category, string[]> = {
  government_job: [
    // Central recruitment, banking, railways and public bodies
    'upsc.gov.in', 'upsconline.nic.in', 'ssc.gov.in', 'ibps.in', 'rbi.org.in', 'opportunities.rbi.org.in',
    'sbi.co.in', 'sbi.bank.in', 'rrb.gov.in', 'rrbapply.gov.in', 'employmentnews.gov.in', 'ncs.gov.in',
    'sebi.gov.in', 'nabard.org', 'epfindia.gov.in', 'licindia.in', 'newindia.co.in',
    // State Public Service Commissions — host list cross-checked against the UPSC State PSC directory
    'psc.ap.gov.in', 'appsc.gov.in', 'apsc.nic.in', 'bpsc.bihar.gov.in', 'psc.cg.gov.in',
    'gpsc.goa.gov.in', 'gpsc.gujarat.gov.in', 'hpsc.gov.in', 'hppsc.hp.gov.in', 'jkpsc.nic.in',
    'jpsc.gov.in', 'kpsc.kar.nic.in', 'keralapsc.gov.in', 'mppsc.mp.gov.in', 'mpsc.gov.in',
    'mpscmanipur.gov.in', 'mpsc.meghalaya.gov.in', 'mpsc.mizoram.gov.in', 'npsc.nagaland.gov.in',
    'opsc.gov.in', 'ppsc.gov.in', 'rpsc.rajasthan.gov.in', 'spsc.sikkim.gov.in', 'tnpsc.gov.in',
    'tgpsc.gov.in', 'tpsc.tripura.gov.in', 'uppsc.up.nic.in', 'psc.uk.gov.in', 'psc.wb.gov.in',
    // Additional technical/state recruitment portals
    'tnusrb.tn.gov.in', 'upsssc.gov.in', 'jkssb.nic.in', 'dsssb.delhi.gov.in'
  ],
  psu: ['careers.bhel.in','barc.gov.in','isro.gov.in','drdo.gov.in','careers.ntpc.co.in','powergrid.in','ongcindia.com','coalindia.in','gailonline.com','nhpcindia.com','careers.iocl.com','ecil.co.in','bel-india.in','hal-india.co.in'],
  pg_entrance: ['nta.ac.in','exams.nta.ac.in','gate2027.iitg.ac.in','gate2027.iisc.ac.in','cuet.nta.nic.in','xatonline.in','mat.aima.in','cmat.nta.nic.in','iith.ac.in','iiit.ac.in','iisc.ac.in','iimcat.ac.in','ximb.edu.in','ceed.iitb.ac.in','uceed.iitb.ac.in','nbhm.dae.gov.in'],
  open_source: ['summerofcode.withgoogle.com','lfx.linuxfoundation.org','outreachy.org','mlh.io','riscv.org','kde.org','hacktoberfest.com','eclipse.org','apertus.org'],
  internship: ['careers.google.com','jobs.careers.microsoft.com','amazon.jobs','careers.ibm.com','careers.nvidia.com','jobs.apple.com','careers.intel.com','careers.qualcomm.com','careers.samsung.com','careers.tcs.com','accenture.com','careers.wipro.com','infosys.com','careers.cognizant.com','careers.hpe.com','jobs.cisco.com'],
  full_time: ['careers.google.com','jobs.careers.microsoft.com','amazon.jobs','careers.ibm.com','careers.nvidia.com','jobs.apple.com','careers.intel.com','careers.qualcomm.com','careers.samsung.com','careers.tcs.com','accenture.com','careers.wipro.com','infosys.com','careers.cognizant.com','careers.hpe.com','jobs.cisco.com'],
  scholarship: ['scholarships.gov.in','ugc.gov.in','aicte-india.org','dst.gov.in','serbonline.in','nbhm.dae.gov.in','inspire-dst.gov.in','education.gov.in'],
  research: ['iisc.ac.in','iitb.ac.in','iitd.ac.in','iitm.ac.in','iitk.ac.in','iitkgp.ac.in','iitg.ac.in','iiit.ac.in','bits-pilani.ac.in','iiita.ac.in','nitw.ac.in','nitrkl.ac.in']
};
export const SEARCH_JOBS: Array<{category:Category;query:string}> = [
  {category:'government_job',query:'India central and state government recruitment notification 2027 application form last date official'},
  {category:'psu',query:'India PSU engineer trainee technical recruitment 2027 official notification application dates'},
  {category:'pg_entrance',query:'India 2027 postgraduate entrance admission MTech MBA MS exam application dates official'},
  {category:'open_source',query:'2027 open source mentorship fellowship program application dates official'},
  {category:'internship',query:'India 2027 software engineering AI ML ECE internship applications official careers'},
  {category:'full_time',query:'India 2027 graduate engineer software developer entry level hiring official careers batch 2027'},
  {category:'scholarship',query:'India 2027 scholarship fellowship research grant undergraduate postgraduate official application'},
  {category:'research',query:'India 2027 summer research internship student programme official application dates IIT IISc'}
];
export function domainFor(url:string):string|null {
  try { const host=new URL(url).hostname.toLowerCase().replace(/^www\./,''); for(const list of Object.values(OFFICIAL_DOMAINS)) for(const domain of list) if(host===domain||host.endsWith(`.${domain}`)) return domain; } catch {}
  return null;
}
