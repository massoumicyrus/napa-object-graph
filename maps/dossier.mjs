// Pedroza dossier workbook, all tabs. sheets/dossier.py marks what the graph already holds; each other statement becomes one fact with its cited source and its status word.
import {bySheet, parcels, open} from './shared.mjs';
import {sha} from '../lib.mjs';
export const name = 'dossier', sheet = '1wbGCjmFlATq23Mp0-6_kTQt1bzqlgGGqwt2juOYRvl0', author = 'Pedroza dossier workbook';
const book = 'sheet:' + sheet, src = 'Pedroza dossier workbook', named = 'named_in>' + book, seen = new Map();
const no = {heading: 'heading or column names', files: 'list of work files or a note about the work, not a record', draft: 'part of a records request draft', empty: 'gives a subject and a source but no statement', rule: 'working rule of the research, not a record', chat: 'chat transcript or sent-mail log, not a source'};
const grade = s => /CONTRADICT|REFUTED|DISPROV/i.test(s) ? 'contradicted' : /NOT VERIFIED|UNVERIFIED|UNCORROB|UNRESOLVED/i.test(s) ? 'unresolved' : /NOT FOUND|NEGATIVE|VERIFIED ABSEN/i.test(s) ? 'verified_absent' : /COMPUT|CALC|ARITHM|RECONSTRUCT|IMAGE|PIXEL|ESTIMAT/i.test(s) ? 'estimated' : /^(DIRECT |AS )?(VERIFIED|CONFIRMED|PRIMARY|DOCUMENTED|RECORD|RETRIEVED|SETTLED|INDEX-VERIFIED|ENUMERATED|VOTE RECORDED|SWORN|COUNTY-GIS)/i.test(s) ? 'documented' : 'unresolved';
const url = v => (v.join(' ').match(/https?:\/\/[^\s|;,"”)]+/) || [])[0] || '', iso = s => (/^\d{4}-\d\d-\d\d$/.test(s || '') ? s : ''), join = (...x) => x.filter(Boolean).join(' — ');
const known = m => m.in_graph ? 'already in the graph: ' + (m.same_row ? 'loaded from this row as ' : '') + m.in_graph : '';
const fact = (tab, row, at, o) => { const text = o.text || ''; return [['fact', {type: 'statement', locator: at, ...o, id: `fact:dossier:${tab}:${row}`, name: (o.name || text).slice(0, 200), source: o.source || src, evidence: o.evidence || grade(o.audit_status || ''), about: parcels(`${o.name || ''} ${text}`).split('; ').slice(0, 40).join('; '), links: [named, o.links].filter(Boolean).join('; ')}]]; };
const page = (type, at, m, o) => { if (m.page) return 'already in the graph: a record with the same link, ' + m.page; const id = `page:dossier:${sha(o.url || o.title).slice(0, 16)}`; if (seen.has(id)) return 'repeats an earlier row: ' + seen.get(id); seen.set(id, at); return [['record', {id, type, locator: at, ...o, title: o.title.slice(0, 280), evidence: grade(o.audit_status || ''), source: o.source || o.url || src, links: named}]]; };
const lined = /^(EXTRACTION FACTS|CLAIM CENSUS|LINK SWEEP|GREGORY|OLE HEALTH|ROUND 2 |WAR ROOM|VM ROUND|BRENDA LLAMAS|Biography|Offices|Vinedos & Walt|Money —|Decisions|Votes & rec|Waste —|Airport$|Cases —|Senate race|Post-office|Gaps —|Issue 0|Recall$|Board conduct|CANONICAL RES)/;
const vote = (v, row, at, m) => {
  const [item, act = ''] = v[2].split('||').map(s => s.trim()), part = k => (act.match(new RegExp(k + ': (.*?)(?: · |$)')) || [])[1]?.trim() || '', rest = act.split(' · ').filter(p => !/^(Action|Tally|Pedroza): ?/.test(p)).join(' · ');
  const [day, file] = v[1].split(' · File '), facts = {action: part('Action'), vote_tally: part('Tally'), pedroza_disposition: part('Pedroza'), minutes_note: rest};
  const again = m.matter && seen.has(m.matter.id); if (m.matter && !again) seen.set(m.matter.id, at);
  if (!m.matter || again) return fact('sheet1', row, at, {links: again ? 'about>' + m.matter.id : '', name: `${day}: ${item}`, text: v[2], date: day, source: v[3], url: v[4], audit_status: v[5]});
  return [['event', {id: m.matter.id, type: 'matter', title: m.matter.title || item.slice(0, 280) || m.matter.name, text: m.matter.text ? '' : item, date: day, source: `${v[3]}, ${day}`, [!m.matter.url || m.matter.url === v[4] ? 'url' : 'item_url']: v[4], locator: at, ...facts}, m.matter.title && 'title']];
};
const one = (h, v, row, at, m) => {
  const s = v[0] || '', n = v.filter(Boolean).length;
  if (row === 1) seen.clear();
  if (/^VOTES/.test(s)) return vote(v, row, at, m);
  const verdict = (v[2]?.match(/Prosecutor verdict: ([A-Z -]+)/) || [])[1] || (/^(CONTRADICTED|CIRCULAR|UNSOURCED)/.test(v[5] || '') ? v[5] : '');
  if (m.in_graph && !(verdict && /^CLAIM/.test(s) && !/^SOURCED/.test(verdict))) return known(m);
  if (row > 111 && row < 120) return no.rule; if (s === 'Edge type') return 'list of link types';
  if (row > 135 && row < 201) return no.draft;
  if (/^~\/|NOT CARRIED|^(2|3|4|6|0) — |^(Staging|AT \/|Site$|Workspace graph|Public snapshot|Publication status|Batch day|Authenticated native|Canonical person export|Extraction$|Ontology round|War room$|Votes corpus|Media master|Round 2 documents|Link sweep$)/.test(s)) return no.files;
  if (m.request) return 'already in the graph: ' + m.request; 
  if (row < 3) return no.files; if (row > 123 && row < 136) return 'list of sources consulted';
  if (s === '— SECTION —' || v.includes('HEADER') || /^(Section|Subject|Fact|Entry|Custodian|Scale)$/.test(s) && (n < 2 || /^(Subject|Fact|Fact \/|Why|Source|Custodian)/.test(v[1] || '')) || n < 3 && !/[.;:]\s|\d.* .* .* /.test(s) && s.length < 90 || /^(—|SECTION|ISSUE \d|MEDIA |COUNTY COMMITTEE —|TOTALITY)/.test(s)) return no.heading;
  if (/^(1 — REQ|Napa County CPRA|City of Napa CPRA)/.test(s)) return fact('sheet1', row, at, {name: v[1], text: join(...v.slice(1, 4), v[5]), category: 'records request', source: v[4]});
  if (/^LINK SWEEP — (Pedroza|Llamas|Jessup)$/.test(s)) return page('web_page', at, m, {title: `${v[1]}: ${v[2].replace(/^date: (.*?) · what .*?: /, '')}`, text: v[2], url: v[4], subject: s.slice(13), audit_status: v[5]});
  if (/^ROUND 2 /.test(s)) return page('source_file', at, m, {title: v[1], text: v[2], publisher: v[3], url: /^http/.test(v[4] || '') ? v[4] : '', original: v[4], audit_status: v[5]});
  if (row > 509 && row < 653 && /^\d{4}/.test(s) && url(v)) return page('news_story', at, m, {title: `${v[1]}: ${v[2]}`, published: s, date: iso(s), publisher: v[1], url: url(v), text: v[4], audit_status: v[5]});
  if (s === 'Cyrus account') return fact('sheet1', row, at, {type: 'claim', name: v[1], text: join(v[1], v[2]), category: s, source: v[5] || s, audit_status: v[6], evidence: 'unresolved'});
  const status = v.slice(2).find(c => /^[A-Z][A-Z-]{3,}\b/.test(c) && c.length < 160 && !/^(FROM FILE TABLE|WAR ROOM|CEQA|HEADER|FPPC|MEMORY|KCET|PROPUB|UVWMA|DOJ)/.test(c)) || '', link = url(v);
  if (/^VM ROUND/.test(s) && /^Date:[^·]{0,60}·\s*$/.test(v[2] || '') && v[1].split(' ').length < 7) return no.empty;
  const total = row > 19414, own = lined.test(s) || total, body = v.slice(own ? 1 : 0).filter(c => c && c !== status && !/^https?:\/\/\S+$/.test(c) && !/^(FROM FILE TABLE|WAR ROOM|NOT FOUND|—)$/.test(c));
  const at4 = row > 213 && row < 467 || own && row > 728 && row < 1081, cited = total || at4 ? v[4] : own ? v[3] : body.length > 1 ? body.at(-1) : '';
  const text = join(...body.filter(c => c !== cited).map(c => c.replace(/^Appears in: /, 'Appears in the files: ')));
  if (!text) return no.empty;
  if (m.in_graph) return fact('sheet1', row, at, {type: 'finding', name: `Claim check ${v[1].slice(0, 6)}: ${verdict}`, text: join(v[1], v[3]), category: s, source: v[3], audit_status: verdict, evidence: grade(verdict), links: 'checks>' + m.in_graph});
  return fact('sheet1', row, at, {type: /^WAR ROOM — (conn|OLE alt)/.test(s) ? 'hypothesis' : /^Gaps/.test(s) ? 'negative_search_result' : /^CLAIM/.test(s) ? 'claim' : 'statement', text, category: own ? s : '', date: iso(v[3]) || iso(v[1]), source: cited, url: link, audit_status: verdict || status});
};
let sec = 0, cols = [];
const walt = (h, v, row, at, m) => {
  const s = v[0] || '', t = s.match(/^SECTION (\d+)/), n = v.filter(Boolean).length;
  if (t) { sec = +t[1]; cols = []; return no.heading; }
  if (/^(FACT|SOURCE — )/.test(s) && /^(SOURCE|CLASS)/.test(v[1] || '')) { cols = ['']; return no.heading; }
  if (sec < 9 && !cols.length) { cols = v; return no.heading; }
  if (/^(E\d+\.\d+ |— |GRADES: |GRAPH TOTALS|STAGING)/.test(s) || n < 2 && s.length < 60) return no.heading;
  if (sec === 48) return 'records expected later, not a record'; if (sec === 53 || /^TOTAL/.test(s)) return no.files;
  if (sec === 65 || sec === 66) return 'audit test plan, no case claimed'; if (sec === 68 || sec === 69) return no.files;
  if (m.request) return 'already in the graph: ' + m.request;
  if (sec === 67 && n === 1) { const p = s.split(' | '); return fact('walt', row, at, {text: p.slice(1, p.length > 3 ? -2 : undefined).join(' | ') || s, name: p.slice(0, 2).join(': '), category: 'section 67', date: iso(p[0]), source: p.length > 3 ? p.at(-2) : '', audit_status: p.length > 3 ? p.at(-1) : ''}); }
  if (sec === 45 && /^MR-|not filed/.test(v.join(' '))) return no.draft;
  if (sec < 9) { const text = cols.map((c, i) => c && v[i] && v[i] !== '—' && `${c.toLowerCase()}: ${v[i]}`).filter(Boolean).join('; '), g = cols.findIndex(c => /GRADE|STATUS/.test(c)), q = cols.findIndex(c => /SOURCE/.test(c)); return fact('walt', row, at, {text, name: v.slice(0, 2).join(', '), category: `section ${sec}`, date: iso(s), source: v[q], url: url([v[q] || '']), audit_status: v[g]}); }
  if (sec === 10 || sec > 37 && sec < 45) { const link = url([v[1] || '', s]); return page(sec === 10 ? 'source_index_entry' : 'web_page', at, m, {title: s, text: v[1], url: link, audit_status: v[2]}); }
  if (sec === 58 && /^STORY: /.test(s) && url(v)) return page('news_story', at, m, {title: s.slice(7), url: url(v), audit_status: v[2]});
  if (sec === 54) return fact('walt', row, at, {type: 'derived_contact', text: join(s, v[1]), category: 'section 54', evidence: 'estimated', source: 'Address built from the published format of the agency'});
  if (sec > 48 && sec < 53) return fact('walt', row, at, {type: 'oversight_contact', text: join(s, v[1]), category: `section ${sec}`, source: (v[2]?.match(/SOURCE: ([^|]+)/) || [])[1], url: url([v[2] || '']), audit_status: (v[2]?.match(/STATUS: (.*)/) || [])[1]});
  return fact('walt', row, at, {type: sec === 34 ? 'evidence_gap' : 'statement', text: s.replace(/^FINDING \| /, ''), category: `section ${sec}`, date: iso(s.slice(0, 10)), source: (v[1] || '').replace(/^\/home\/hatch\/workspace\//, ''), url: url([v[1] || '']), audit_status: (v[2] || '').replace(/^GRADE: /, '')});
};
const fleet = (h, v, row, at, m) => {
  const s = v[0] || ''; let t;
  if (m.in_graph) return known(m);
  if (row < 290) return no.chat;
  if (/^murray-\w[\w-]*(\t|$)|^graph\/inbox|FILES|^SESSION FOLDER/.test(s)) return no.files;
  if (m.ends) { const e = s.split('\t'); if (e[0] === 'src_id') return no.heading; const text = `${e[1]} — ${e[2].replace(/_/g, ' ')} — ${e[4]}. ${e[6]}`, date = iso(e[5]);
    if (m.ends[0] && m.ends[1] && e[0] !== e[3]) return [['edge', {from: e[0], relation: e[2].toLowerCase().replace(/\W+/g, '_'), to: e[3], date, note: `${e[5]} ${e[6]}`.trim(), quote: e[9], source: e[7], locator: `${at}; ${e[8]}`}]];
    return fact('fleet', row, at, {text, date, source: e[7], quote: e[9], evidence: 'documented', links: [e[0], e[3]].filter((x, i) => m.ends[i]).map(x => 'about>' + x).join('; ')}); }
  if (row > 1483 && row < 1541) return no.draft; if (row > 1590 && row < 1622 || row > 1712) return m.request ? 'already in the graph: ' + m.request : no.chat;
  if (row > 1621 && row < 1636) return no.files;
  if ((t = s.match(/^- (\d{4}(?:-\d\d-\d\d)?)\S* (?:\[(.*?)\] )?(.*?)(?: — source: (.*))?$/)) && row < 399) return fact('fleet', row, at, {text: t[3], category: t[2], date: iso(t[1]), name: `${t[1]}: ${t[3]}`, source: t[4]});
  if (/^[#=—|-]/.test(s) && (s.length < 60 || /^[#=]|^\|[-|]+$/.test(s)) || s.length < 60) return no.heading;
  return fact('fleet', row, at, {type: 'finding', text: s, source: src + ', written by the research models on 2026-11-13'});
};
const plan = (id, h, o) => [['record', {id: 'plan:' + id, type: 'request_plan', number: id, source: src, links: named, ...o}]];
const all = (h, ...skip) => Object.entries(h).filter(([k]) => !skip.includes(k)).map(([k, x]) => `${k}: ${x}`).join('\n');
const tabs = bySheet({
  Sheet1: (h, v, row, at, m) => { const made = one(h, v, row, at, m); return typeof made !== 'string' && !seen.has(book) ? (seen.set(book, 1), [['record', {id: book, type: 'google_workbook', title: 'Pedroza dossier workbook', source: 'Google Sheet ' + sheet, url: 'https://docs.google.com/spreadsheets/d/' + sheet}], ...made]) : made; },
  WALT_CIRCLE_R___DATA: walt, Murray___output___fleet_returns: fleet, TASK_QUEUE: (h, v, row, at, m) => known(m) || no.files,
  Circle_R___canonical_history: (h, v, row, at) => row > 93 && /^\d{3}-\d{3}-\d{3}$/.test(v[1] || '') ? fact('circle-r-history', row, at, {type: 'measurement', name: `${v[1]}: acres`, text: `${v[1]}: assessor land acres ${v[2]}; GIS land acres ${v[3]}; 2024 mapped vineyard acres ${v[4]}; mapped Circle S erosion control plan acres ${v[5]}`, next_check: v[8], source: v[6], url: url([v[6] || '']), audit_status: v[7], evidence: 'estimated'}) : row === 93 || !h['Canonical finding'] ? no.heading : fact('circle-r-history', row, at, {type: 'finding', name: `${h['Period / date']}: ${h.Subject}`, text: join(h['Canonical finding'], h['Amount / acreage']), outstanding: h['Outstanding / correction'], source: h.Basis, url: url([h['Source URL'] || '']), audit_status: h['Evidence classification']}),
  Circle_R___claims___disproof: (h, v, row, at) => fact('circle-r-claims', row, at, {type: 'claim', name: `${h.ID}: ${h['Claim / event']}`, text: all(h, 'ID', 'Source URL'), date: iso(h.Date), source: h['Primary source or assertion'], url: url([h['Source URL'] || '']), audit_status: h['Evidence status']}),
  Circle_R___website_evidence: (h, v, row, at) => fact('circle-r-website', row, at, {name: `${h['Entity / subject']}: ${h['Relationship / item']}`, text: join(h['Source-based content / particulars'], h.Notes), category: h.Type, source: 'Circle R website: ' + h['Page / category'], url: url([h['Source URL'] || '']), audit_status: h['Evidence class']}),
  Vinedos___2026_fact_reconciliation: (h, v, row, at) => fact('vinedos', row, at, {type: 'measurement', name: `${h['Subject / APN']}, ${h['Date / year']}: ${h.Predicate}`, text: `${h['Subject / APN']}, ${h['Date / year']}: ${h.Predicate} = ${h.Value} ${h.Unit || ''}`.trim(), correction: h['Qualification / correction'], category: h.Domain, source: h['Evidence source URL'] || h['Source classification'], url: url([h['Evidence source URL'] || '']), audit_status: h['Source classification']}),
  Murray___records_requests: (h, v, row, at) => plan(h.ID, h, {title: `${h.ID}: ${h['Record requested / exact scope']}`.slice(0, 280), text: all(h, 'ID', 'Status', 'Custodian'), agency: h.Custodian, plan_status: h.Status, locator: at}),
  Napa___Next_Records: (h, v, row, at) => plan(h['Record ID'], h, {title: `${h['Record ID']}: ${h['Specific record']}`.slice(0, 280), text: all(h, 'Record ID', 'Custodian'), agency: h.Custodian, plan_status: h['Production / overlap status'], url: url([h['Source / official route'] || '']), locator: at}),
  Napa___Findings: (h, v, row, at) => fact('findings', row, at, {type: 'finding', name: `${h['Finding ID']}: ${h.Topic}`, text: h.Observation, next_check: h['Next check / evidence basis'], period: h['Date / period'], date: iso(h['Date / period']), source: h['Source / source-tab row'], url: url([h['Source / source-tab row'] || '']), audit_status: h['Evidence grade / status']}),
  Napa___Tests: (h, v, row, at) => /no case claimed/.test(h.Status) ? 'audit test plan, no case claimed' : fact('tests', row, at, {type: 'hypothesis', name: `${h['Test ID']}: ${h['Domain / case']}`, text: h['Question, records and rebuttal'], overlap: h['Existing anchor / overlap'], source: src + ', Napa Tests', url: url([h['Official starting point'] || '']), audit_status: h.Status}),
  Napa___Request_Index: (h, v, row, at, m) => m.request ? 'already in the graph: ' + m.request : fact('request-index', row, at, {name: `${v[0]}: ${h['Scope label'] || ''}`, text: all(h), category: 'records request', url: url(v)}),
  Napa___Oversight: (h, v, row, at) => [['record', {id: 'contact:' + h['Route ID'], type: 'oversight_contact', title: `${h['Public office / channel']} (${h.Level})`, text: all(h, 'Route ID'), url: url([h['Verification source'] || '']), source: h['Verification source'] || src, locator: at, links: named}]], Napa___Index: 'guide to the tabs, not a record',
});
export default row => { const made = tabs(row); return typeof made === 'string' ? made : open(made); };
