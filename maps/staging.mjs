// Napa Total Pull staging, tab "Staging": rows pulled from public portals. Street addresses are left out; the parcel number carries the place.
import {sha, slug} from '../lib.mjs';
import {parcels} from './shared.mjs';
export const name = 'staging', sheet = '1Ud2uiKOSmjxU3gxI_Vsc12sbbWnTKrKpUInFm7uaDTs', author = 'Total pull fleet', session = '2026-11-23';
const stamp = /^\d{4}-\d\d-\d\dT/, first = (s, re) => (String(s || '').match(re) || [])[1], part = (s, k) => first(s, new RegExp('(?:^|[|;]\\s*)' + k + '\\s*[:=]\\s*([^|;]*)', 'i'))?.trim();
const noAddress = s => String(s || '').replace(/\|?\s*(addr|situs)\s*:[^|]*/gi, '').trim();
const date = s => { const t = String(s || '').trim(), m = t.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/); return m ? `${m[3]}-${m[1].padStart(2, 0)}-${m[2].padStart(2, 0)}` : /^\d{4}(-\d\d(-\d\d)?)?/.test(t) ? t.slice(0, 10) : ''; };
const money = s => s === undefined ? undefined : Number(String(s).replace(/[^0-9.-]/g, '')) || undefined;
export const body = j => /City of Napa/i.test(j) ? 'city-of-napa' : slug(j) || 'napa-county';
export const matter = (j, d, file) => body(j) === 'napa-county' ? `matter:${d}-${file}` : `matter:${body(j)}:${d}-${file}`;

export default r => {
  const moved = !stamp.test(r.intake_timestamp_utc) && stamp.test(r.status); // some lanes were pasted one column to the left
  const x = moved ? {text: [r.period_date, r.record_type].filter(Boolean).join(' | '), date: date(r.source), source: r.intake_timestamp_utc, at: r.local_original_path, amount: r.source_locator} : {text: r.record_type, date: date(r.period_date), source: r.source, at: r.source_locator, amount: '', state: r.status};
  if (!x.source && !x.text) return 'empty row';
  x.text = noAddress(x.text); const filer = r.filer_entity.trim(), who = filer.replace(/\s*\([^)]*\)\s*$/, '') || r.jurisdiction, url = first(x.at, /(https?:\/\/[^\s|]+)/), cls = r.record_class;
  const base = {source: x.source || r.lane, locator: x.at, date: x.date, url, names: who}, about = parcels(x.text);
  const filing = first(x.at, /FilingID (\d+)/);
  if (filing) {
    const id = `f700:${/^City of Napa /.test(x.source) ? 'city-of-napa' : /^Napa County/.test(x.source) ? 'napa-county' : slug(r.jurisdiction)}:${filing}`, year = first(x.at, /Filing Year (\d{4})/);
    const out = [['record', {...base, id, type: 'form_700', title: `Form 700, ${year || ''}: ${filer}`, agency: r.jurisdiction, number: filing, year, pages: first(x.at, /(\d+) pages/), statement: first(x.at, /FilingID \d+;\s*([^;]+)/)}]];
    const s = x.text.match(/Schedule\s+([A-E](?:-\d)?)\s*—\s*([^—|]+)/), other = moved ? x.text.split(' | ')[1] : part(x.text.replace(/^.*?counterparty/, 'counterparty'), 'counterparty');
    if (s && other && !/not parsed/.test(x.text)) { const amount = part(x.text, 'amount'); out.push(['fact', {...base, id: 'fact:' + sha(id + x.text).slice(0, 16), type: 'form_700_item', text: `${filer} reported on Form 700 for ${year}, Schedule ${s[1]} (${s[2].trim()}): ${other}${amount ? ', ' + amount : ''}`, quote: other + (amount ? ' ' + amount : ''), names: who + '; ' + other, schedule: s[1], counterparty: other, amount_range: amount, year, links: 'reported_in>' + id}]); }
    return out;
  }
  if (/vote$/i.test(cls) && /Vote:/.test(x.text)) {
    const file = r.jurisdiction === 'Napa County' ? first(x.text, /^([\w-]+)\s*\|/) : first(x.text, /File:\s*([\w-]+)/), vote = slug(part(x.text, 'Vote')).replace(/-/g, '_'), id = matter(r.jurisdiction, x.date, file || first(x.at, /EventItems\/(\d+)/) || sha(x.text).slice(0, 8));
    const title = r.jurisdiction === 'Napa County' ? x.text.replace(/^[\w-]+\s*\|\s*/, '').split(' | ')[0] : x.text.split(' | ')[0];
    return [['event', {...base, names: '', id, type: 'matter', title: title.slice(0, 280), body: r.jurisdiction, item: file, outcome: part(x.text, 'Result'), motion: part(x.text, 'Motion'), moved_by: part(x.text, 'Moved'), seconded_by: part(x.text, 'Second'), amount: x.amount}],
      ['edge', {...base, from: `voter:${body(r.jurisdiction)}:${slug(who)}`, relation: 'vote_' + ({yes: 'aye', nay: 'no'}[vote] || vote), to: id, quote: `Vote: ${part(x.text, 'Vote')}`}]];
  }
  if (cls === 'Agenda Packet') { const file = first(x.at, /Matter ([\w-]+)/); return [file ? ['event', {...base, names: '', id: matter(r.jurisdiction, x.date, file), type: 'matter', title: x.text.slice(0, 280), text: x.text, body: filer, item: file, amount: x.amount}] : ['record', {...base, names: '', id: 'record:' + sha(x.at + x.text).slice(0, 16), type: 'agenda_item', title: x.text.slice(0, 280), text: x.text, agency: filer, amount: x.amount}]]; }
  if (cls === 'Form 990' && /EIN/.test(filer)) {
    const org = 'organization:ein-' + first(filer, /EIN ([\d-]+)/).replace(/\D/g, ''), id = 'f990:' + (first(x.at, /object_id=(\d+)/) || sha(x.at).slice(0, 12));
    return [['organization', {...base, id: org, name: who, registry_id: 'EIN ' + first(filer, /EIN ([\d-]+)/)}], ['record', {...base, id, type: 'form_990', title: `Form 990, ${x.date}: ${who}`, links: 'filed_by>' + org}],
      ['fact', {...base, id: 'fact:' + sha(id + x.text).slice(0, 16), type: 'form_990_line', text: `${who}, Form 990 for ${x.date}: ${x.text}`, quote: x.text, names: part(x.text, 'officer') || '', about: org, links: 'reported_in>' + id}]];
  }
  const fppc = first(filer, /FPPC (\d{6,7})/) || part(x.text, 'fppc_id');
  if (/^Form 4(60|61|96|97)/.test(cls)) {
    const tran = part(x.text, 'tran_id') || first(x.at, /Tran_ID (\S+)/), other = part(x.text, 'counterparty') || part(x.text.replace(/^.*?counterparty/, 'counterparty'), 'counterparty'), amount = money(part(x.text, 'amount')), committee = fppc && 'committee:fppc:' + fppc;
    if (tran || other) return [...committee ? [['organization', {...base, id: committee, type: 'committee', name: who, registry_id: 'FPPC ' + fppc}]] : [], ['fact', {...base, id: tran && `txn:${fppc || slug(who)}:${tran}`, type: 'campaign_transaction', text: `${who}, ${cls}: ${x.text}`, quote: x.text, names: committee ? other : who + '; ' + (other || ''), counterparty: other, amount, schedule: part(x.text, 'schedule') || first(x.text, /Schedule (\w+)/), about: committee}]];
  }
  if (/PBES|Accela/.test(cls + x.source)) { const no = first(x.text, /^([A-Z0-9][\w-]+)\s*\|/); if (no) return [['record', {...base, id: 'permit:napa-county-pbes:' + no, type: 'permit', title: `${no} ${x.text.split(' | ')[1] || ''}: ${filer}`.slice(0, 280), agency: 'Napa County PBES', number: no, permit_state: part(x.text, 'detail-status'), links: about.replace(/parcel:/g, 'on_parcel>parcel:')}]]; }
  if (cls === 'Assessor parcel') return [['parcel', {...base, apn: first(x.text, /APN ([\d-]+)/), acres: part(x.text.replace(/acres /, 'acres: '), 'acres'), land_use: first(x.text, /landuse (\w+)/), owner_on_roll: part(x.text, 'owner'), roll_date: x.date}]];
  const lda = first(url, /filing\/([0-9a-f-]{36})/); if (lda) return [['record', {...base, id: 'lda:' + lda, type: 'lobbying_filing', title: `${filer}: ${x.text}`.slice(0, 280), names: filer.replace(/ for /i, '; '), text: x.text, amount: money(part(x.text, 'income'))}]];
  const award = first(url, /usaspending\.gov\/award\/([^/?\s]+)/); if (award) return [['record', {...base, id: 'award:' + award, type: 'federal_award', title: `${filer}: ${x.text}`.slice(0, 280), text: x.text, amount: money(first(x.text, /amount \$?([\d,.]+)/))}]];
  const ca = first(x.at, /FILING_ID\s*=?\s*(\d+)/); if (ca) return [['record', {...base, id: 'calaccess:filing:' + ca, type: 'campaign_or_lobbying_filing', title: `${filer}: ${x.text}`.slice(0, 280), text: x.text, number: ca}]];
  const cf = first(x.at, /FILER_ID=(\d+)/); if (cf) return [['record', {...base, id: 'calaccess:filer:' + cf, type: 'calaccess_filer', title: `${filer}: ${x.text}`.slice(0, 280), text: x.text, number: cf}]];
  const file = first(x.text, /Matter ([\w-]+)/), none = /NEGATIVE|ZERO|no (OSHA|cases|match|record)|searched, no/i.test(cls + ' ' + x.state + ' ' + x.text.slice(0, 60)), joined = /join|flag|verify|match/i.test(cls + r.lane);
  if (none || joined) return [['fact', {...base, id: 'finding:staging:' + sha([r.lane, cls, filer, x.text, x.at].join('|')).slice(0, 16), type: 'finding', text: `${filer}: ${x.text}`, about, evidence: none ? 'verified_absent' : 'unresolved', category: cls}]];
  return [['record', {...base, id: 'record:' + sha([cls, filer, x.text, x.at].join('|')).slice(0, 16), type: slug(cls).replace(/-/g, '_') || 'record', title: `${filer}${x.text ? ': ' + x.text : ''}`.slice(0, 280) || cls, text: x.text, agency: r.jurisdiction, number: part(x.text, 'case') || undefined, links: [about.replace(/parcel:/g, 'about>parcel:'), file && x.date ? 'attachment_of>' + matter(r.jurisdiction, x.date, file) : ''].filter(Boolean).join('; ')}]];
};
