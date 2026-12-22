import type { Category } from './types';

export const OFFICIAL_DOMAINS: Record<Category, string[]> = {
  government_job: [
    'upsc.gov.in', 'upsconline.nic.in', 'ssc.gov.in', 'ibps.in', 'rbi.org.in', 'opportunities.rbi.org.in',
    'sbi.co.in', 'sbi.bank.in', 'rrb.gov.in', 'rrbapply.gov.in', 'employmentnews.gov.in', 'ncs.gov.in',
    'sebi.gov.in', 'nabard.org', 'epfindia.gov.in', 'licindia.in', 'newindia.co.in',
    'irdai.gov.in', 'pfrda.org.in', 'esic.gov.in', 'fci.gov.in', 'cewacor.nic.in', 'bis.gov.in',
    'dda.gov.in', 'mha.gov.in', 'meity.gov.in', 'nielit.gov.in', 'cdac.in', 'nic.in', 'pib.gov.in',
    'psc.ap.gov.in', 'appsc.gov.in', 'apsc.nic.in', 'bpsc.bihar.gov.in', 'psc.cg.gov.in',
    'gpsc.goa.gov.in', 'gpsc.gujarat.gov.in', 'ojas.gujarat.gov.in', 'hpsc.gov.in', 'hppsc.hp.gov.in', 'jkpsc.nic.in',
    'jpsc.gov.in', 'kpsc.kar.nic.in', 'keralapsc.gov.in', 'mppsc.mp.gov.in', 'mpsc.gov.in',
    'mpscmanipur.gov.in', 'mpsc.meghalaya.gov.in', 'mpsc.mizoram.gov.in', 'npsc.nagaland.gov.in',
    'opsc.gov.in', 'ppsc.gov.in', 'rpsc.rajasthan.gov.in', 'spsc.sikkim.gov.in', 'tnpsc.gov.in',
    'tnpscexams.in', 'tgpsc.gov.in', 'tpsc.tripura.gov.in', 'uppsc.up.nic.in', 'psc.uk.gov.in', 'psc.wb.gov.in',
    'tnusrb.tn.gov.in', 'upsssc.gov.in', 'jkssb.nic.in', 'dsssb.delhi.gov.in',
  ],
  psu: [
    'careers.bhel.in', 'barc.gov.in', 'barcocesexam.in', 'isro.gov.in', 'drdo.gov.in', 'rac.gov.in',
    'careers.ntpc.co.in', 'powergrid.in', 'ongcindia.com', 'coalindia.in', 'gailonline.com',
    'nhpcindia.com', 'careers.iocl.com', 'ecil.co.in', 'bel-india.in', 'hal-india.co.in',
    'aai.aero', 'nalcoindia.com', 'npcilcareers.co.in', 'nhai.gov.in',
  ],
  pg_entrance: [
    'nta.ac.in', 'exams.nta.ac.in', 'exams.nta.nic.in', 'examinationservices.nic.in', 'cmat.nta.nic.in',
    'gate2027.iitg.ac.in', 'gate2027.iitm.ac.in', 'gate2027.iisc.ac.in', 'jam.iitkgp.ac.in',
    'cuet.nta.nic.in', 'xatonline.in', 'mat.aima.in', 'snaptest.org', 'mba.com', 'atmaaims.com',
    'iith.ac.in', 'iiit.ac.in', 'pgadmissions.iiit.ac.in', 'iisc.ac.in', 'iimcat.ac.in',
    'ximb.edu.in', 'xim.edu.in', 'apply.xim.edu.in', 'acad.uohyd.ac.in',
    'ceed.iitb.ac.in', 'uceed.iitb.ac.in', 'admissions.nid.edu', 'nbhm.dae.gov.in', 'nbhmexam.puchd.ac.in',
    'isical.ac.in', 'admission.isical.ac.in', 'cmi.ac.in', 'admissions.cusat.ac.in', 'jest.org.in',
    'tifr.res.in', 'bitsadmission.com', 'coap.iitm.ac.in', 'ccmt.admissions.nic.in',
    'tancet.annauniv.edu', 'cetonline.karnataka.gov.in', 'nimcet.admissions.nic.in',
    'cets.apsche.ap.gov.in', 'pgecet.tsche.ac.in', 'icet.tsche.ap.gov.in',
    'cetcell.mahacet.org', 'ojee.nic.in',
  ],
  open_source: [
    'summerofcode.withgoogle.com', 'developers.google.com', 'lfx.linuxfoundation.org', 'mentorship.lfx.linuxfoundation.org',
    'mentorship.linuxfoundation.org', 'linuxfoundation.org', 'outreachy.org', 'mlh.io', 'fellowship.mlh.com', 'riscv.org',
    'kde.org', 'mentorship.kde.org', 'hacktoberfest.com', 'eclipse.org', 'apertus.org',
    'winter-of-code-6.tech', 'woc6.devfolio.co', 'gssoc.girlscript.org', 'openssf.org',
    'summer.haskell.org', 'bitshala.org',
  ],
  fellowship: [
    'fellowship.mlh.com', 'lfx.linuxfoundation.org', 'mentorship.lfx.linuxfoundation.org',
    'mentorship.linuxfoundation.org', 'outreachy.org', 'riscv.org', 'openssf.org', 'tally.so',
  ],
  internship: [
    'careers.google.com', 'jobs.careers.microsoft.com', 'amazon.jobs', 'careers.ibm.com',
    'careers.nvidia.com', 'jobs.apple.com', 'careers.intel.com', 'careers.qualcomm.com',
    'careers.samsung.com', 'careers.tcs.com', 'accenture.com', 'careers.wipro.com',
    'infosys.com', 'careers.cognizant.com', 'careers.hpe.com', 'jobs.cisco.com',
    'boards.greenhouse.io', 'job-boards.greenhouse.io', 'jobs.lever.co', 'jobs.ashbyhq.com',
    'stripe.com', 'databricks.com', 'rubrik.com', 'zscaler.com', 'cloudflare.com', 'canonical.com',
    'mongodb.com', 'coinbase.com', 'gitlab.com', 'razorpay.com', 'groww.in', 'meesho.io', 'sarvam.ai',
  ],
  full_time: [
    'careers.google.com', 'jobs.careers.microsoft.com', 'amazon.jobs', 'careers.ibm.com',
    'careers.nvidia.com', 'jobs.apple.com', 'careers.intel.com', 'careers.qualcomm.com',
    'careers.samsung.com', 'careers.tcs.com', 'accenture.com', 'careers.wipro.com',
    'infosys.com', 'careers.cognizant.com', 'careers.hpe.com', 'jobs.cisco.com',
    'boards.greenhouse.io', 'job-boards.greenhouse.io', 'jobs.lever.co', 'jobs.ashbyhq.com',
    'stripe.com', 'databricks.com', 'rubrik.com', 'zscaler.com', 'cloudflare.com', 'canonical.com',
    'mongodb.com', 'coinbase.com', 'gitlab.com', 'razorpay.com', 'groww.in', 'meesho.io', 'sarvam.ai',
  ],
  scholarship: [
    'scholarships.gov.in', 'ugc.gov.in', 'aicte-india.org', 'dst.gov.in',
    'serbonline.in', 'nbhm.dae.gov.in', 'nbhmexam.puchd.ac.in', 'inspire-dst.gov.in', 'education.gov.in',
  ],
  research: [
    'iisc.ac.in', 'iitb.ac.in', 'iitd.ac.in', 'academics.iitd.ac.in', 'iitm.ac.in', 'iitk.ac.in',
    'iitkgp.ac.in', 'iitg.ac.in', 'iiit.ac.in', 'bits-pilani.ac.in', 'iiita.ac.in',
    'nitw.ac.in', 'nitrkl.ac.in', 'tifr.res.in', 'isical.ac.in', 'cmi.ac.in',
  ],
};

export type OfficialPortalFeed = {
  organization: string;
  category: Category;
  subcategory: string;
  url: string;
  kind: 'portal_html' | 'pib_rss';
  cycleYear?: string;
};

export const OFFICIAL_PORTAL_FEEDS: OfficialPortalFeed[] = [
  // Government
  { organization: 'Press Information Bureau (GoI)', category: 'government_job', subcategory: 'Central Govt Recruitment Releases', url: 'https://pib.gov.in/RssMain.aspx?ModId=6&Lang=1&Regid=3', kind: 'pib_rss' },
  { organization: 'Staff Selection Commission (SSC)', category: 'government_job', subcategory: 'Central SSC', url: 'https://ssc.gov.in/', kind: 'portal_html' },
  { organization: 'Reserve Bank of India (RBI)', category: 'government_job', subcategory: 'Banking & Regulatory', url: 'https://opportunities.rbi.org.in/', kind: 'portal_html' },
  { organization: 'State Bank of India (SBI)', category: 'government_job', subcategory: 'Banking & Regulatory', url: 'https://sbi.bank.in/web/careers', kind: 'portal_html' },
  { organization: 'SEBI', category: 'government_job', subcategory: 'Banking & Regulatory', url: 'https://www.sebi.gov.in/sebiweb/about/AboutAction.do?doVacancies=yes', kind: 'portal_html' },
  { organization: 'Tamil Nadu PSC (TNPSC)', category: 'government_job', subcategory: 'State PSC (Tamil Nadu)', url: 'https://www.tnpsc.gov.in/DynamicPortals/AnnualPlanner/AnnualPlanner.aspx', kind: 'portal_html' },
  { organization: 'NIELIT / MeitY', category: 'government_job', subcategory: 'Central Technical', url: 'https://www.nielit.gov.in/recruitments', kind: 'portal_html' },
  // PSU
  { organization: 'BARC (OCES/DGFS)', category: 'psu', subcategory: 'Scientific Officer Group A', url: 'https://www.barcocesexam.in/', kind: 'portal_html' },
  { organization: 'ISRO', category: 'psu', subcategory: 'Central R&D Technical', url: 'https://www.isro.gov.in/Careers.html', kind: 'portal_html' },
  { organization: 'DRDO (RAC)', category: 'psu', subcategory: 'Central R&D Technical', url: 'https://rac.gov.in/index.php?lang=en&id=0', kind: 'portal_html' },
  { organization: 'BHEL', category: 'psu', subcategory: 'PSU Technical', url: 'https://careers.bhel.in/', kind: 'portal_html' },
  { organization: 'POWERGRID', category: 'psu', subcategory: 'PSU Technical', url: 'https://www.powergrid.in/en/job-opportunities', kind: 'portal_html' },
  { organization: 'NPCIL', category: 'psu', subcategory: 'PSU Technical', url: 'https://www.npcilcareers.co.in/MainSiten/default.aspx', kind: 'portal_html' },
  // PG Entrance
  { organization: 'IIT Madras (GATE 2027)', category: 'pg_entrance', subcategory: 'M.Tech / ME / MS / PSU', url: 'https://gate2027.iitm.ac.in/', kind: 'portal_html' },
  { organization: 'National Testing Agency (CMAT)', category: 'pg_entrance', subcategory: 'MBA / PGDM', url: 'https://cmat.nta.nic.in/', kind: 'portal_html' },
  { organization: 'National Testing Agency (CUET-PG)', category: 'pg_entrance', subcategory: 'MSc / MBA / Central PG', url: 'https://exams.nta.nic.in/cuet-pg/', kind: 'portal_html' },
  { organization: 'IIIT Hyderabad', category: 'pg_entrance', subcategory: 'M.Tech / MS Research', url: 'https://pgadmissions.iiit.ac.in/', kind: 'portal_html' },
  { organization: 'BITS Pilani (HD & BAAT)', category: 'pg_entrance', subcategory: 'M.Tech / ME / MBA', url: 'https://www.bitsadmission.com/HD/hd.html', kind: 'portal_html' },
  { organization: 'Chennai Mathematical Institute (CMI)', category: 'pg_entrance', subcategory: 'MSc / Data Science / CS', url: 'https://www.cmi.ac.in/admissions/', kind: 'portal_html' },
  // Open source & Fellowships
  { organization: 'Google Open Source (GSoC)', category: 'open_source', subcategory: 'Global Open Source Fellowship', url: 'https://developers.google.com/open-source/gsoc/timeline', kind: 'portal_html' },
  { organization: 'Linux Foundation (LFX)', category: 'open_source', subcategory: 'Open Source Mentorship', url: 'https://mentorship.linuxfoundation.org/', kind: 'portal_html' },
  { organization: 'Major League Hacking (MLH)', category: 'fellowship', subcategory: 'Open Source / Software Engineering', url: 'https://fellowship.mlh.com/programs/open-source', kind: 'portal_html' },
  { organization: 'RISC-V International', category: 'open_source', subcategory: 'Hardware / Embedded / Open Source', url: 'https://riscv.org/community/mentorship/', kind: 'portal_html' },
  { organization: 'Outreachy', category: 'fellowship', subcategory: 'Paid Open Source Internship', url: 'https://www.outreachy.org/', kind: 'portal_html' },
  // Scholarships & Research
  { organization: 'National Scholarship Portal (GoI)', category: 'scholarship', subcategory: 'Central Scholarship', url: 'https://scholarships.gov.in/', kind: 'portal_html' },
  { organization: 'University Grants Commission (UGC)', category: 'scholarship', subcategory: 'Higher Education Scholarship & Fellowship', url: 'https://www.ugc.gov.in/', kind: 'portal_html' },
  { organization: 'NBHM (DAE)', category: 'scholarship', subcategory: 'Mathematics / Research Scholarship', url: 'https://nbhmexam.puchd.ac.in/', kind: 'portal_html' },
  { organization: 'IISc Bengaluru', category: 'research', subcategory: 'Research / Summer Fellowship / Admissions', url: 'https://iisc.ac.in/', kind: 'portal_html' },
  { organization: 'IIT Madras', category: 'research', subcategory: 'Research / Fellowship', url: 'https://www.iitm.ac.in/', kind: 'portal_html' },
  { organization: 'IIT Delhi', category: 'research', subcategory: 'Research / PG Academics', url: 'https://academics.iitd.ac.in/', kind: 'portal_html' },
  { organization: 'TIFR', category: 'research', subcategory: 'Research / Integrated PhD', url: 'https://www.tifr.res.in/academics/gs_advertisement.php', kind: 'portal_html' },
];

export type AtsCareerFeed = {
  organization: string;
  provider: 'greenhouse' | 'lever' | 'ashby';
  boardSlug: string;
  endpoint: string;
  officialHomeDomain: string;
};

// Direct unauthenticated official company ATS career boards (verified HTTP 200 live)
export const ATS_CAREER_FEEDS: AtsCareerFeed[] = [
  { organization: 'Rubrik', provider: 'greenhouse', boardSlug: 'rubrik', endpoint: 'https://boards-api.greenhouse.io/v1/boards/rubrik/jobs?content=true', officialHomeDomain: 'rubrik.com' },
  { organization: 'Databricks', provider: 'greenhouse', boardSlug: 'databricks', endpoint: 'https://boards-api.greenhouse.io/v1/boards/databricks/jobs?content=true', officialHomeDomain: 'databricks.com' },
  { organization: 'Stripe', provider: 'greenhouse', boardSlug: 'stripe', endpoint: 'https://boards-api.greenhouse.io/v1/boards/stripe/jobs?content=true', officialHomeDomain: 'stripe.com' },
  { organization: 'Cloudflare', provider: 'greenhouse', boardSlug: 'cloudflare', endpoint: 'https://boards-api.greenhouse.io/v1/boards/cloudflare/jobs?content=true', officialHomeDomain: 'cloudflare.com' },
  { organization: 'Canonical', provider: 'greenhouse', boardSlug: 'canonical', endpoint: 'https://boards-api.greenhouse.io/v1/boards/canonical/jobs?content=true', officialHomeDomain: 'canonical.com' },
  { organization: 'GitLab', provider: 'greenhouse', boardSlug: 'gitlab', endpoint: 'https://boards-api.greenhouse.io/v1/boards/gitlab/jobs?content=true', officialHomeDomain: 'gitlab.com' },
  { organization: 'MongoDB', provider: 'greenhouse', boardSlug: 'mongodb', endpoint: 'https://boards-api.greenhouse.io/v1/boards/mongodb/jobs?content=true', officialHomeDomain: 'mongodb.com' },
  { organization: 'Zscaler', provider: 'greenhouse', boardSlug: 'zscaler', endpoint: 'https://boards-api.greenhouse.io/v1/boards/zscaler/jobs?content=true', officialHomeDomain: 'zscaler.com' },
  { organization: 'Coinbase', provider: 'greenhouse', boardSlug: 'coinbase', endpoint: 'https://boards-api.greenhouse.io/v1/boards/coinbase/jobs?content=true', officialHomeDomain: 'coinbase.com' },
  { organization: 'Razorpay', provider: 'greenhouse', boardSlug: 'razorpaysoftwareprivatelimited', endpoint: 'https://boards-api.greenhouse.io/v1/boards/razorpaysoftwareprivatelimited/jobs?content=true', officialHomeDomain: 'razorpay.com' },
  { organization: 'Groww', provider: 'greenhouse', boardSlug: 'groww', endpoint: 'https://boards-api.greenhouse.io/v1/boards/groww/jobs?content=true', officialHomeDomain: 'groww.in' },
  { organization: 'Meesho', provider: 'lever', boardSlug: 'meesho', endpoint: 'https://api.lever.co/v0/postings/meesho?mode=json', officialHomeDomain: 'meesho.io' },
  { organization: 'Sarvam AI', provider: 'ashby', boardSlug: 'sarvam', endpoint: 'https://api.ashbyhq.com/posting-api/job-board/sarvam', officialHomeDomain: 'sarvam.ai' },
  { organization: 'Perplexity', provider: 'ashby', boardSlug: 'perplexity', endpoint: 'https://api.ashbyhq.com/posting-api/job-board/perplexity', officialHomeDomain: 'perplexity.ai' },
];

export const SEARCH_JOBS: Array<{ category: Category; query: string }> = [
  { category: 'government_job', query: 'India central state government recruitment 2027 notification application last date' },
  { category: 'psu', query: 'India PSU engineer trainee technical recruitment 2027 notification application dates' },
  { category: 'pg_entrance', query: 'India 2027 MTech MS MBA MSc entrance exam application dates' },
  { category: 'open_source', query: '2027 open source mentorship fellowship program application dates' },
  { category: 'fellowship', query: '2027 coding fellowship mentorship software engineering stipend application dates' },
  { category: 'internship', query: 'India 2027 software engineering AI ML ECE research internship careers' },
  { category: 'full_time', query: 'India 2027 graduate engineer software developer entry level hiring' },
  { category: 'scholarship', query: 'India 2027 scholarship fellowship grant undergraduate postgraduate application' },
  { category: 'research', query: 'India 2027 summer research internship programme IIT IISc IIIT dates' },
];

export function domainFor(url: string): string | null {
  try {
    const host = new URL(url).hostname.toLowerCase().replace(/^www\./, '');
    for (const list of Object.values(OFFICIAL_DOMAINS)) {
      for (const domain of list) {
        if (host === domain || host.endsWith(`.${domain}`)) return domain;
      }
    }
  } catch {
    return null;
  }
  return null;
}
