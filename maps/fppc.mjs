// FPPC canonical, tab "Canonical". One row = one alleged violation, with its grade.
export const name = 'fppc', sheet = '1-MKGagM05o9E0CNV1kqwybIxxSMM2upBCH8tgtqb2ko', author = 'FPPC canonical census', session = '2026-12-14';
export default r => !r['Canonical identifier'] ? 'missing identifier' : [['fact', {
  id: 'finding:fppc:' + r['Canonical identifier'].trim().toLowerCase(), type: 'finding', name: `${r.Respondent} — ${r['Violation family']}`, text: r['What happened, in complete sentences'], names: r.Respondent.replace(/, Fair Political.*$/, ''),
  about: [...r.Respondent.matchAll(/identification (\d{6,7})/g)].map(m => 'committee:fppc:' + m[1]).join('; '),
  source: r['Primary source and exact locator'] || r['Source address'], url: r['Source address'], date: r['Conduct date'], evidence: /^(A|B)$/.test(r.Grade) ? 'documented' : /^(cleared|rejected)$/.test(r.Grade) ? 'contradicted' : 'unresolved', grade: r.Grade,
  rule: r['Exact statute or regulation'], office: r['Office or committee'], filing: r['Filing or decision'], proof: r['Element-by-element proof'], limitations: r['Limitations position'], count: r['Complaint respondent and count'], needs: r['Exhibit needed or in hand'], audit_status: r.Status}]];
