// Shared rules: ids, kinds, search words, map position, row -> records. No other file defines a rule.
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
export const schema = JSON.parse(readFileSync(new URL('./schema.json', import.meta.url)));
export const sha = s => createHash('sha256').update(s).digest('hex');
export const key = id => sha(String(id));
export const slug = s => String(s || '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/&/g, ' and ').replace(/['’.]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 90);
export const edgeKey = (from, relation, to) => sha(from + '|' + relation + '|' + to);
const kindOf = {};
for (const [k, list] of Object.entries(schema.legacy_types)) for (const t of list) kindOf[t.toLowerCase()] = k;
export const kind = type => schema.kinds[type] ? type : kindOf[String(type || '').toLowerCase()] || 'record';

const stop = new Set('the a an and or of to in on at by for from with is was were are be as it its this that not no any all has have had which who will'.split(' '));
export function words(text, max) {
  const s = String(text || ''), out = new Set();
  for (const a of s.match(/\b\d{3}-\d{3}-\d{3}\b/g) || []) { out.add(a); out.add(a.replace(/-/g, '')); }
  for (const w of s.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().split(/[^a-z0-9]+/)) {
    if (w.length > 1 && w.length < 40 && !stop.has(w)) out.add(w);
    if (out.size >= max) break;
  }
  return [...out];
}
// A name as filed, in one spelling: "Gregory, Ryan M. (Supervisor)" -> "ryan gregory". Used to list same-name records, never to merge them.
export function nameKey(s) {
  s = String(s || '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/\([^)]*\)/g, ' ').trim();
  const m = s.match(/^([^,]+),\s*([^,]+)$/);
  if (m && !/^(inc|llc|lp|llp|ltd|co|corp|corporation|incorporated|na|jr|sr|ii|iii|iv|md|phd|esq|trustee)\b/i.test(m[2])) s = m[2] + ' ' + m[1];
  return s.toLowerCase().replace(/['’.]/g, '').split(/[^a-z0-9&]+/).filter((w, i, a) => w && !(a.length > 2 && i > 0 && i < a.length - 1 && w.length === 1)).join(' ').slice(0, 120).trim();
}
const B32 = '0123456789bcdefghjkmnpqrstuvwxyz';
export function geohash(lat, lon, len = 9) {
  let la = [-90, 90], lo = [-180, 180], h = '', bit = 0, ch = 0, even = true;
  while (h.length < len) {
    const r = even ? lo : la, v = even ? lon : lat, m = (r[0] + r[1]) / 2;
    if (v >= m) { ch = ch * 2 + 1; r[0] = m; } else { ch *= 2; r[1] = m; }
    even = !even; if (++bit === 5) { h += B32[ch]; bit = 0; ch = 0; }
  }
  return h;
}
export function metres(a, b, c, d) {
  const r = Math.PI / 180, x = Math.sin((c - a) * r / 2) ** 2 + Math.cos(a * r) * Math.cos(c * r) * Math.sin((d - b) * r / 2) ** 2;
  return 12742000 * Math.asin(Math.sqrt(x));
}
export const apn = s => { const d = String(s || '').replace(/\D/g, ''); return /^\d{9}(000)?$/.test(d) ? `${d.slice(0, 3)}-${d.slice(3, 6)}-${d.slice(6, 9)}` : null; };
const iso = s => { const t = String(s || '').trim(); if (/^\d{4}(-\d\d(-\d\d)?)?/.test(t)) return t.slice(0, 10); const m = t.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/); return m ? `${m[3]}-${m[1].padStart(2, '0')}-${m[2].padStart(2, '0')}` : t || undefined; };
const clean = o => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined && v !== null && v !== ''));

// Every beginning of a name, from three letters on: "pedro" finds Pedroza.
export const starts = nw => [...new Set((nw || []).filter(w => /^\p{L}/u.test(w)).flatMap(w => Array.from({length: Math.min(w.length, 14) - 2}, (_, i) => w.slice(0, i + 3))))].slice(0, 400);
export function finishNode(n) {
  n = clean(n); n.kind ||= kind(n.type); n.type ||= n.kind; n.visibility ||= 'public';
  const full = String((n.name !== n.id && n.name) || n.title || n.subject || n.text || n.id); n.name = full.slice(0, 300);
  if (full.length > 300 && !Object.values(n).some(v => typeof v === 'string' && v.includes(full))) n.full_name = full;
  for (const f of ['lat', 'lon', 'acres']) if (typeof n[f] === 'string') n[f] = Number(n[f].replace(/,/g, ''));
  n.names = [...new Set([...(n.names || []), ...(n.kind === 'person' || n.kind === 'organization' ? [n.name] : [])].map(nameKey).filter(Boolean))];
  if (!n.names.length) delete n.names;
  n.nw = words([n.name, ...(n.names || []), n.id].join(' '), 60);
  const nw = new Set(n.nw);
  if (n.kind === 'person' || n.kind === 'organization') n.np = starts(words([n.name, ...(n.names || [])].join(' '), 60));
  const all = words([n.text, n.quote, n.subject, n.number].filter(Boolean).join(' '), 8000); n.tw = all.slice(0, 120).filter(w => !nw.has(w));
  n.dw = all.slice(120).filter(w => !nw.has(w)); if (!n.dw.length) delete n.dw; // the further words of a long document: searched, not read with every result
  if (Number.isFinite(n.lat) && Number.isFinite(n.lon)) n.geohash = geohash(n.lat, n.lon); else { delete n.lat; delete n.lon; }
  return n;
}
const splitLinks = s => String(s || '').split(/\s*;\s*/).filter(Boolean).map(x => { const i = x.indexOf('>'); return i > 0 ? {relation: slug(x.slice(0, i)).replace(/-/g, '_'), to: x.slice(i + 1).trim()} : {relation: 'about', to: x}; });

// Numbers a record prints that are the number of another record. The link is made only when that record is in the graph (`if_known`).
const PRINTED = Object.entries({'parcel:': /(?<![\d-])(\d{3}-\d{3}-\d{3})(?:-\d{3})?(?![\d-])/g, 'permit:napa-county-pbes:': /(?<![\w-])((?:P|B|F|EHF|ENF)\d{2}-\d{5,6})(?!\d)/g, 'recorded-document:napa-county:': /(?<![\d-])((?:19[5-9]\d|20[0-2]\d)-0\d{6})(?!\d)/g, 'court-case:napa-superior:': /(?<![\w-])(\d{2}(?:CV|CR|TR|PR|FL|LC|UD|SC)\d{6})(?!\d)/g, 'contract:napa-county:': /(?<!\w)(?:A-)?(\d{6}B)(?!\w)/g, 'committee:': /\b(?:FPPC|[Ff]iler|[Cc]ommittee)(?: ID| No\.?| number)?[ #:]{1,3}(\d{7})(?!\d)/g});
const ELSEWHERE = /\b(?:Sonoma|Solano|Marin|Contra Costa|Alameda|Lake|Mendocino|Yolo|Sacramento|San Mateo|San Francisco|Santa Clara|Monterey|Los Angeles|Placer) County\b/;
export const printed = t => PRINTED.flatMap(([p, re]) => /^(recorded|court)/.test(p) && ELSEWHERE.test(t) && !/\bNapa County\b/.test(t) ? [] : [...new Set([...t.matchAll(re)].map(m => p + m[1]))]);

// The laws of the graph (company/rules.md) at the one door every row passes: nothing masked, no writer that was shut out, and a model that sends its own row is told when it argues for the defense. What the source itself prints stands in `quote` and always passes. No row of a sheet is refused for a phrase.
export const MASK = /\[(?![^\]]*\b(?:citations?|emphasis|footnotes?|quotations?|quotes|signature)\b)[^\]\n]{0,80}\b(?:omitted|withheld|left out|masked|removed|redacted)\b[^\]\n]{0,60}\]|\[(?:private|requester|owner|personal|hidden)(?:'s)? ?(?:e-?mail|phone|(?:street |home )?address|link|name|details?|number|filename|url)?(?: (?:in|retained)[^\]\n]{0,50})?\]|\((?:own |home |street )?address (?:left out|omitted|withheld)\)/i;
export const DEFENSE = /\b(?:do|does|did|would|can|could|is|are) ?(?:not|n't) (?:(?:by|on|in|of) (?:itself|themselves|its own|their own) |itself |themselves |alone |necessarily |independently )?(?:prove[ns]?|establish(?:ed)?|imply|amount to)\b|\bcannot (?:by itself |alone )?(?:prove|establish)\b|\balone (?:does|do|is|are) not\b|\bnot (?:itself |in itself )?(?:proof|evidence) (?:of|that)\b(?! innocen)|\bno (?:evidence|proof|finding|indication) of (?:any )?(?:intent|wrongdoing|impropriety|misconduct|corruption|guilt|a crime|criminal|quid pro quo)|(?<!(?:defeats?|disproves?|rules? out|contradicts?) (?:the |any |an )?)\binnocent (?:explanation|until)|presum\w+ (?:of )?innocen|\b(?:may|might|could) (?:well )?be (?:entirely |perfectly )?(?:coincidental|a coincidence|legitimate|lawful|innocent|benign)\b|\bnot an? (?:accusation|allegation|finding) (?:of|that)\b(?! innocen)|\bnot an? (?:identified|established|documented|demonstrated|proven) \w|\bnot [^.;]{0,60}?\bor (?:proof|evidence) (?:of|that)\b|\b(?:has|have|had) not been (?:demonstrated|established|proven|proved|shown)\b|\bno \w[^.;:]{0,90}?(?<!\baccount (?:(?:was|is) )?)\b(?:established|demonstrated|proven|proved)\b|\bno (?:record|document|filing|evidence)s?\b[^.;:]{0,40}?\b(?:establish(?:es)?|proves?|shows?|demonstrates?)\b|\bbenefit of the doubt\b/i;
export const DEFENSE_FIELD = /^(?:best_defense|innocent_explanation|record_that_would_prove_defense|disclaimer|what_it_does_not\w*)$/i; // an invented defense and nothing else; `against`, `limits` and `defeating_record` hold facts
// Law 4: the field evidence holds one of five words. Any other label becomes the word it stands for.
const STANDS_FOR = [['documented', /^documented$/], ['contradicted', /^contradicted/], ['verified_absent', /^(?:verified_absent|not found|no record|documented-negative|.{0,24}negative)\b|\((?:searched negatives?|searched absence|record absence|corpus absence|negative)\b/], ['estimated', /^(?:estimated|computed|computation|high\b|title-extracted|title-hit|single-source-probable|sourced-weak|derived|approximate)/], ['unresolved', /^(?=.* ).*(?:unresolved|outstanding|requires? |needs |not established|unproven|unsourced)|^(?:unresolved|lead\b|claimed|open\b|open-|unknown|unsourced|unverified|proposed|allegation|indeterminate|held$|gpt-only|still_to_establish|still to establish|letter not obtained|link-only|not searchable|document described in supplied corpus|flagged|researched)/]];
export const label = v => { const s = String(v ?? '').trim().toLowerCase(); return s && (STANDS_FOR.find(([, re]) => re.test(s))?.[0] || 'documented'); };
// Only the text or note of a fact is a model's own wording. A document, a quotation, a name, a source and a label are printed: no program rewords them or takes them out (law 6).
export const wording = (o, field) => o.kind === 'fact' && !/^(?:request_text|table_row)$/.test(o.type) && /^(?:text|note)$/.test(field);
export function breach(r, by, direct) {
  if (schema.barred.includes(by)) return 'LAW 7: rows of ' + by + ' are not taken in';
  const own = Object.entries(r).filter(([k, v]) => typeof v === 'string' && !['quote', 'source', 'locator', 'url', 'basis'].includes(k)), q = String(r.quote || '').toLowerCase(), hit = (re, v) => { const m = re.exec(v)?.[0]; return m && !q.includes(m.toLowerCase()) && m; };
  for (const [k, v] of [...own, ['quote', String(r.quote || '')]]) { const m = k === 'quote' ? /omitted|withheld|left out/i.test(MASK.exec(v)?.[0]) && MASK.exec(v)[0] : hit(MASK, v); if (m) return `LAW 1: ${k} is masked, send the words the source prints: ${m}`; }
  if (direct) for (const [k, v] of own) { const m = DEFENSE_FIELD.test(k) ? k : ['text', 'note'].includes(k) && hit(DEFENSE, v); if (m) return `LAW 3: ${k} argues for the defense. If a document prints these words, send them in quote. If not, say what the record shows, label it in evidence, and write what is missing as "Still to establish: ...": ${m}`; }
}

// What a sheet row says that none of the records made from it carries, under the names of its columns. The loader keeps it on the record in `rows`, so a map cannot drop a column unseen.
const bare = s => String(s ?? '').toLowerCase().replace(/&/g, 'and').replace(/[^\p{L}\p{N}]+/gu, ''), flat = v => Array.isArray(v) ? v.flatMap(flat) : v && typeof v === 'object' ? Object.values(v).flatMap(flat) : [v], own = new Set(['nw', 'tw', 'dw', 'geohash', 'batch', 'at', 'sheet_row', 'visibility', 'by']);
export function leftOut(cells, made) {
  const said = made.flatMap(n => Object.entries(n).filter(([k]) => !own.has(k)).flatMap(([k, v]) => k === 'id' ? [v, ...v.split(':')] : flat(v))).map(bare), whole = new Set(said), all = said.join('|');
  return Object.fromEntries(Object.entries(cells).filter(([k, v]) => { const b = bare(v); return b && !DEFENSE_FIELD.test(slug(k).replace(/-/g, '_')) && !whole.has(b) && !(b.length > 7 && all.includes(b)); }).map(([k, v]) => [k.replace(/[.`~*/[\]]+/g, ' ').trim() || 'column', v]));
}

// One sheet row -> {nodes, edges, aliases, id}. A row goes in whatever it leaves out.
export function rowToRecords(tab, row, ctx = {}) {
  const r = {}; for (const [k, v] of Object.entries(row)) { const t = typeof v === 'string' ? v.trim() : v; if (t !== '' && t != null) r[k] = t; }
  if (!Object.keys(r).length) return {reject: 'empty row'};
  if (!schema.tabs[tab]) { r.type ||= tab; tab = 'record'; }
  if (tab === 'alias' ? !r.alias_id || !r.canonical_id : tab === 'edge' && (!r.from || !r.relation || !r.to)) return {reject: 'does not say which two records'};
  const called = [r.name, r.title, r.text, r.subject, r.quote, r.address, r.apn, r.number, r.id].find(Boolean) || Object.values(r).join(' '); if (['person', 'organization'].includes(tab)) r.name ||= called; if (['record', 'event'].includes(tab)) r.title ||= called;
  const by = [r.author || ctx.author, r.session || ctx.session].filter(Boolean).join('/') || 'unknown';
  const stamp = {src: r.source && String(r.source), locator: r.locator, quote: r.quote && String(r.quote), date: iso(r.date), evidence: label(r.evidence) || (r.source ? 'documented' : 'unresolved'), by, batch: ctx.batch, sheet_row: ctx.row, at: ctx.at};
  const law = breach(tab === 'record' ? {...r, text: undefined} : r, by, ctx.direct); if (law) return {reject: law}; // the text of a record is the document's own
  if (tab === 'alias') return {id: r.alias_id, aliases: [{alias: r.alias_id, id: r.canonical_id, basis: r.basis, ...clean(stamp)}], nodes: [], edges: []};
  const edges = [], link = (from, relation, to, extra) => edges.push(clean({from, relation, to, ...stamp, quote: undefined, ...extra}));
  if (tab === 'edge') { link(r.from, slug(r.relation).replace(/-/g, '_'), r.to, {amount: r.amount === undefined ? undefined : Number(String(r.amount).replace(/[$,]/g, '')), note: r.note, quote: r.quote}); return {id: 'edge:' + edgeKey(r.from, edges[0].relation, r.to), nodes: [], edges, aliases: []}; }
  const {id: given, source, locator, quote, date, evidence, links, author, session, about, names, organization_id, status, graph_id, reason, visibility, ...rest} = r;
  const n = {...stamp, names: names && String(names).split(/\s*;\s*/), kind: tab, type: tab};
  let id = given;
  if (tab === 'person') { id ||= 'person:' + slug(r.name); Object.assign(n, rest); if (organization_id) link(id, 'role_at', organization_id, {note: r.role}); }
  else if (tab === 'organization') { id ||= 'organization:' + slug(r.name); Object.assign(n, rest); }
  else if (tab === 'parcel') { const a = apn(r.apn || given); if (!a) r.address ||= given && r.name; id ||= 'parcel:' + (a || slug(r.address || r.apn || called)); // a property that the source knows by its address only, or by the number of another county, is a record too
    Object.assign(n, rest, {address: r.address, type: a ? 'parcel' : 'property', apn: a || undefined, apn_printed: a ? undefined : r.apn, name: r.name || (a && r.address ? a + ' · ' + r.address : a || r.address || r.apn || called), lat: r.lat === undefined ? undefined : Number(r.lat), lon: r.lon === undefined ? undefined : Number(r.lon)}); }
  else if (tab === 'record') { id ||= r.sha256 ? 'doc:' + r.sha256 : r.type === 'permit' && r.agency && r.number ? `permit:${slug(r.agency)}:${r.number}` : 'record:' + sha(source + '|' + r.title + '|' + (r.url || '')).slice(0, 16); Object.assign(n, rest, {name: r.title}); }
  else if (tab === 'request') { r.agency ||= 'Agency not named'; r.number ||= sha(called).slice(0, 12); id ||= `request:${slug(r.agency)}:${String(r.number).replace(/^#/, '')}`; Object.assign(n, rest, {sent_date: iso(r.sent_date), due_date: iso(r.due_date), name: `${r.agency} ${r.number}${r.subject ? ' — ' + r.subject : ''}`}); }
  else if (tab === 'complaint') { r.recipient ||= 'Recipient not named'; id ||= `complaint:${slug(r.recipient)}:${r.case_number || sha(String(r.subject || source || called)).slice(0, 12)}`; Object.assign(n, rest, {filed_date: iso(r.filed_date), reply_date: iso(r.reply_date), name: `${r.recipient}${r.case_number ? ' ' + r.case_number : ''}${r.subject ? ' — ' + r.subject : ''}`}); }
  else if (tab === 'event') { id ||= `event:${slug(r.body || 'napa')}:${iso(date) || 'no-date'}:${r.item ? slug(r.item) : sha(r.title).slice(0, 12)}`; Object.assign(n, rest, {name: r.title}); }
  else if (tab === 'fact') { id ||= 'fact:' + sha((source || '') + (quote || r.text || called)).slice(0, 16); Object.assign(n, rest); for (const a of splitLinks(about)) link(id, 'about', a.to); }
  for (const l of splitLinks(links)) link(id, l.relation, l.to);
  if (tab !== 'parcel') for (const to of printed([n.name, n.text, n.number, quote].filter(Boolean).join(' | '))) if (to !== id && !edges.some(e => e.to === to)) link(id, 'cites', to, {if_known: true});
  for (const [u] of [r.url, source, locator].join(' ').matchAll(/https?:\/\/[^\s"|)>\],;]+/g)) { const to = 'page:' + u.replace(/[\/#.]+$/, ''); if (to !== id && !edges.some(e => e.to === to)) link(id, 'sourced_from', to, {if_known: true}); }
  return {id, nodes: [finishNode({id, ...n})], edges, aliases: []};
}
// Rows of a CSV that arrives in pieces, as objects under the names in its first line.
export async function* csv(pieces) {
  let head, row = [], cell = '', quoted = false, was = false;
  for await (const piece of pieces) for (const c of piece) {
    if (quoted) { if (c === '"') { quoted = false; was = true; } else cell += c; continue; }
    if (c === '"') { if (was) cell += '"'; quoted = true; was = false; continue; }
    was = false;
    if (c === ',') { row.push(cell); cell = ''; } else if (c === '\n') { row.push(cell.replace(/\r$/, '')); cell = ''; if (!head) head = row; else yield Object.fromEntries(head.map((h, i) => [h, row[i] ?? '']).filter(([h]) => h)); row = []; } else cell += c;
  }
  if (cell || row.length) { row.push(cell); yield Object.fromEntries(head.map((h, i) => [h, row[i] ?? '']).filter(([h]) => h)); }
}
