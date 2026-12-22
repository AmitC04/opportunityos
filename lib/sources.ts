import type { Category } from './types';

export const OFFICIAL_DOMAINS: Record<Category, string[]> = {
  government_job: [
    // Central recruitment, banking, railways and public bodies
    'upsc.gov.in', 'upsconline.nic.in', 'ssc.gov.in', 'ibps.in', 'rbi.org.in', 'opportunities.rbi.org.in',
    'sbi.co.in', 'sbi.bank.in', 'rrb.gov.in', 'rrbapply.gov.in', 'employmentnews.gov.in', 'ncs.gov.in',
    'sebi.gov.in', 'nabard.org', 'epfindia.gov.in', 'licindia.in', 'newindia.co.in',
    'irdai.gov.in', 'pfrda.org.in', 'esic.gov.in', 'fci.gov.in', 'cewacor.nic.in', 'bis.gov.in',
    'dda.gov.in', 'mha.gov.in', 'meity.gov.in', 'nielit.gov.in', 'cdac.in', 'nic.in',
    // State Public Service Commissions — cross-checked against UPSC State PSC directory
    'psc.ap.gov.in', 'appsc.gov.in', 'apsc.nic.in', 'bpsc.bihar.gov.in', 'psc.cg.gov.in',
    'gpsc.goa.gov.in', 'gpsc.gujarat.gov.in', 'ojas.gujarat.gov.in', 'hpsc.gov.in', 'hppsc.hp.gov.in', 'jkpsc.nic.in',
    'jpsc.gov.in', 'kpsc.kar.nic.in', 'keralapsc.gov.in', 'mppsc.mp.gov.in', 'mpsc.gov.in',
    'mpscmanipur.gov.in', 'mpsc.meghalaya.gov.in', 'mpsc.mizoram.gov.in', 'npsc.nagaland.gov.in',
    'opsc.gov.in', 'ppsc.gov.in', 'rpsc.rajasthan.gov.in', 'spsc.sikkim.gov.in', 'tnpsc.gov.in',
    'tnpscexams.in', 'tgpsc.gov.in', 'tpsc.tripura.gov.in', 'uppsc.up.nic.in', 'psc.uk.gov.in', 'psc.wb.gov.in',
    // Additional technical/state recruitment portals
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
    'linuxfoundation.org', 'outreachy.org', 'mlh.io', 'fellowship.mlh.com', 'riscv.org',
    'kde.org', 'mentorship.kde.org', 'hacktoberfest.com', 'eclipse.org', 'apertus.org',
    'winter-of-code-6.tech', 'woc6.devfolio.co', 'gssoc.girlscript.org', 'openssf.org',
    'summer.haskell.org', 'bitshala.org',
  ],
  fellowship: [
    'fellowship.mlh.com', 'lfx.linuxfoundation.org', 'mentorship.lfx.linuxfoundation.org',
    'outreachy.org', 'riscv.org', 'openssf.org', 'tally.so',
  ],
  internship: [
    'careers.google.com', 'jobs.careers.microsoft.com', 'amazon.jobs', 'careers.ibm.com',
    'careers.nvidia.com', 'jobs.apple.com', 'careers.intel.com', 'careers.qualcomm.com',
    'careers.samsung.com', 'careers.tcs.com', 'accenture.com', 'careers.wipro.com',
    'infosys.com', 'careers.cognizant.com', 'careers.hpe.com', 'jobs.cisco.com',
  ],
  full_time: [
    'careers.google.com', 'jobs.careers.microsoft.com', 'amazon.jobs', 'careers.ibm.com',
    'careers.nvidia.com', 'jobs.apple.com', 'careers.intel.com', 'careers.qualcomm.com',
    'careers.samsung.com', 'careers.tcs.com', 'accenture.com', 'careers.wipro.com',
    'infosys.com', 'careers.cognizant.com', 'careers.hpe.com', 'jobs.cisco.com',
  ],
  scholarship: [
    'scholarships.gov.in', 'ugc.gov.in', 'aicte-india.org', 'dst.gov.in',
    'serbonline.in', 'nbhm.dae.gov.in', 'nbhmexam.puchd.ac.in', 'inspire-dst.gov.in', 'education.gov.in',
  ],
  research: [
    'iisc.ac.in', 'iitb.ac.in', 'iitd.ac.in', 'iitm.ac.in', 'iitk.ac.in',
    'iitkgp.ac.in', 'iitg.ac.in', 'iiit.ac.in', 'bits-pilani.ac.in', 'iiita.ac.in',
    'nitw.ac.in', 'nitrkl.ac.in', 'tifr.res.in', 'isical.ac.in', 'cmi.ac.in',
  ],
};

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
