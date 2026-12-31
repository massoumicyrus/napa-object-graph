// Takes the notes that argue for the defense out of the records laws.mjs found (law 3). What a note says is missing stays, as "Still to establish: …"; records it names stay in `other_records`; the record to get stays in `next_check`.
// What a document prints and what stands between quotation marks is left as it is (law 6). The old record goes to the backup file first.
//   node clean.mjs <found.jsonl> --backup <file> [--commit]
import {readFileSync, createWriteStream} from 'node:fs';
import {DEFENSE, DEFENSE_FIELD} from './lib.mjs';
const PRINTED = /^(?:source_content|agency_release_notice|portal_request|request_text|correspondence|email|letter|article|minutes|agenda|report|quote_record)$/, ASIS = /^(?:quote|quotes|request_text|public_text|body|object|value|locator|url|id|from|to|at|by|batch|nw|tw|names|fn|tn|aliases|geohash|evidence|status|source_quote|verbatim|title_as_printed|source)$/, D = new RegExp(DEFENSE.source, 'gi'), FIELD = /^record_that_would_prove_defense$/;
const cap = s => s && s[0].toUpperCase() + s.slice(1), tidy = s => s.replace(/\s+([.;,])/g, '$1').replace(/([.;,])\s*(?=[.;])/g, '').replace(/ {2,}/g, ' ').replace(/^[\s.;,|]+/, '').trim();
const quoted = (s, i) => (s.slice(0, i).match(/[“"]/g) || []).length % 2 === 1 && /[”"]/.test(s.slice(i)) || (s.slice(0, i).match(/“/g) || []).length > (s.slice(0, i).match(/”/g) || []).length;
const ours = o => !/^https?:\/\/(?!docs\.google|drive\.google|miscsubjects|github|napa\.misc)/.test(o.src || o.url || '') && !/\.(?:gov|org)\b/.test(o.src || ''); // a quote from our own sheets and reports, not from a public document
// one sentence -> what stays of it
function sentence(s) {
  D.lastIndex = 0; let m; while ((m = D.exec(s)) && quoted(s, m.index)) ; if (!m) return s;
  let a = s.slice(0, m.index), b = s.slice(m.index + m[0].length); const w = m[0].toLowerCase(), end = /[.;|]\s*$/.exec(s)?.[0] || '';
  if (/innocent|presum|benefit of the doubt|accusation|allegation|coinciden|legitimate|lawful|benign/.test(w)) { if (/(?:defeats?|disproves?|rules? out|contradicts?|against|over) (?:the |any |an )?$/i.test(a)) return s; const c = a.search(/[^;|]*$/); return c > 0 ? a.slice(0, c) : ''; }
  const cutAt = (x, e) => { const h = x.slice(0, e), i = Math.max(h.lastIndexOf(', so ') + 5, h.lastIndexOf('. ') + 2, h.lastIndexOf('; ') + 2); return i > 4 ? [h.slice(0, i), h.slice(i)] : ['', h]; }, cut = () => { const c = Math.max(...['; ', ': ', '. ', ' | ', ', so ', ', and ', ', but ', ', which ', ' — ', ', because ', ', therefore '].map(x => { const i = a.lastIndexOf(x); return i < 0 ? -1 : i + x.length; })); return c < 0 ? ['', a] : /^(?:is|are|was|were|has|have)\b/.test(a.slice(c)) ? (([h, t]) => [h, t + a.slice(c - 8 > 0 ? a.lastIndexOf(', ', c - 1) : c)])(cutAt(a, a.lastIndexOf(', ', c - 1))) : [a.slice(0, c), a.slice(c)]; };
  const open = x => `Still to establish: ${x.trim().replace(/^(?:that|the claim that|and|so|but|because) (?=\S)/i, '')}`;
  if (/^(?:is|are)\W?(?:not|n't)/.test(w) && /(?:proven|proved|established)$/.test(w)) { // "the owner is not established"
    if (/\b(?:and|but)\s*$/.test(a)) { const c = b.search(/[,;.|]/); return a.replace(/[\s,;]*\b(?:and|but)\s*$/, '') + (c < 0 ? '' : sentence(b.slice(c))); } // "is inferred from the acreage and is not established by any block number"
    const [head, claim] = cut(); if (!claim.trim()) return s; const rest = sentence(b); return `${head.replace(/(?:, (?:so|and|but|which|because|therefore)|;|:|,| —)\s*$/, '.')} ${open(claim)}${/^[\s.;|]*$/.test(rest) ? rest : ' ' + rest.trim()}`; }
  b = b.replace(/^\s*(?:(?:treated as|enough|sufficient|in itself|by itself|prove[ns]?|establish(?:ed)?|show[ns]?|mean|make|evidence of|proof of|a finding of|that)\b\s*)*/i, ''); // "the photograph does not establish a planting date"
  let head = a.replace(/(?:[\s,;]|\b(?:and|but|it|this|that|which|so|is|are|was|therefore|by itself|or)\b)*$/i, ''); if (head === a.replace(/\s+$/, '')) head = cut()[0].replace(/(?:, (?:so|and|but|which|because|therefore)|;|:|,| —)\s*$/, '.');
  return b.replace(/[\s.;|]/g, '') ? `${head}${head && !/[.;:|]$/.test(head) ? '.' : ''} ${open(b)}` : head + end; }
export const words = t => { if (!DEFENSE.test(t)) return t; const out = t.replace(/\bWhat (?:it|this|the record) (?:does not|doesn't) (?:establish|prove|show)\s*:/gi, 'Still to establish:').split(/(?<=[.;|])(?=\s)|(?<=\n)/).map(s => { for (let i = 0, p; i < 4 && p !== s; i++) { p = s; s = sentence(s).replace(/^(?=\S)/, /^\s/.test(p) ? ' ' : ''); } return s; }).join(''); return tidy(out).replace(/[;:,]$/, '.') || t; };
const add = (o, k, v) => { v = tidy(String(v)); if (v && !String(o[k] || '').includes(v)) o[k] = (o[k] ? o[k] + ' ' : '') + cap(v); };
const ARG = /\b(?:may|might|could|would|probably|perhaps)\b|none found|no record .{0,60}contradict|absence|defeats? any|establishes no|not applicable|^clear\b|does not show|lawful|innocent/i, GET = /\bto request\b|\bto get\b|not (?:checked|opened|held|read|obtained|in hand)|no session has opened|not in the sources|\bno (?:[\w-]+ ){1,12}(?:was|were|is) in the sources|^list only/i;
// a field that argues for the defense -> the records it names
function field(o, k, v, was) {
  if (typeof v !== 'string') return !/^(?:limits)$/.test(k); // settings of a program under the same name stay
  if (/^(?:best_defense|custodian_context|caveats?|disclaimer|limits)$/.test(k) || k === 'innocent_explanation' && ('best_defense' in was || 'record_that_would_prove_defense' in was || !('id' in was))) return true;
  if (k === 'against' && /land-/.test(was.batch)) return true; // the land sheets carried an invented defense in this column
  for (const s of v.split(/(?<=[.;])\s+/)) { const t = s.replace(/^(?:defeating (?:and confirming )?record|confirming record)[: ]*/i, 'Record ').replace(FIELD.test(k) ? / (?:proving|showing|establishing|demonstrating|that shows?|which shows?) [^;]*/i : / proving the innocent explanation/i, ''); if (GET.test(t) || FIELD.test(k) && !/^held\b/i.test(t) || k === 'defeating_record' && !/^held\b/i.test(t)) add(o, 'next_check', t); else if (!ARG.test(t) && !DEFENSE.test(t)) add(o, 'other_records', t.replace(/^held: ?/i, '')); }
  return true; }
export function clean(o, top = true) {
  if (Array.isArray(o)) return o.filter(x => !(x && typeof x === 'object' && DEFENSE_FIELD.test(x.field || x.key || ''))).map(x => typeof x === 'string' ? words(x) : x && typeof x === 'object' ? clean(x, false) : x);
  const n = {...o}, printed = top && PRINTED.test(o.type);
  for (const [k, v] of Object.entries(o)) {
    if (DEFENSE_FIELD.test(k) || FIELD.test(k)) { if (field(n, k, v, o)) delete n[k]; }
    else if (top && !printed && typeof v === 'string' && /^(?:src|locator|evidence)$/.test(k)) n[k] = words(v.replace(/WHAT IS NOT PROVEN — THE FULL NEGATIVE LIST/g, 'open items'));
    else if (top && k === 'quote' && !printed && typeof v === 'string' && DEFENSE.test(v) && ours(o)) { n[k] = v.split(/(?<=[.;|])\s+/).map(x => DEFENSE.test(x) ? '…' : x).join(' ').replace(/(?:…\s*)+/g, '… ').trim(); if (/^[….\s]*$/.test(n[k])) delete n[k]; }
    else if (top && !printed && k === 'conflicts' && Array.isArray(v)) n[k] = v.map(c => ({...c, ...(c?.value && typeof c.value === 'object' ? {value: clean(c.value, false)} : /^(?:item|finding|claim|fact)$/.test(o.type) && typeof c?.value === 'string' ? {value: words(c.value)} : {})}));
    else if (ASIS.test(k) || printed) continue;
    else if (typeof v === 'string') { let j; if (v[0] === '{') try { j = JSON.parse(v); } catch {} n[k] = j ? JSON.stringify(clean(j, false)) : words(v); if (top && k === 'name' && n[k] !== v && /Still to establish/.test(n[k]) && /^(?:documented|estimated)$/.test(o.evidence)) n.evidence = 'unresolved'; }
    else if (v && typeof v === 'object' && !v.toDate && !v._seconds) n[k] = clean(v, false);
  }
  return n; }
if (process.argv[1]?.endsWith('clean.mjs')) {
  const {db} = await import('./db.mjs'), {finishNode} = await import('./lib.mjs'), arg = k => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : undefined; }, commit = process.argv.includes('--commit'), Q = [], n = {listed: 0, changed: 0, same: 0, gone: 0, failed: 0}, at = new Date().toISOString(), back = createWriteStream(arg('--backup'), {flags: 'a'});
  const P = [...new Set(readFileSync(process.argv[2], 'utf8').trim().split('\n').map(l => JSON.parse(l)).filter(r => r.hits.some(h => h[0] !== 'mask')).map(r => r.doc))]; n.listed = P.length; for (let i = 0; i < P.length; i += 100) Q.push(P.slice(i, i + 100));
  await Promise.all(Array.from({length: 8}, async () => { for (let q; (q = Q.pop());) { const w = [];
    for (const d of await db.getAll(...q.map(p => db.doc(p)))) { if (!d.exists) { n.gone++; continue; } const o = d.data(), x = clean(o); if (JSON.stringify(x) === JSON.stringify(o)) { n.same++; continue; } n.changed++; back.write(JSON.stringify({doc: d.ref.path, at, data: o}) + '\n'); if (commit) w.push([d, {...x, at}]); }
    await Promise.all(w.map(([d, x]) => d.ref.update === undefined ? 0 : db.runTransaction(async t => { const now = await t.get(d.ref); if (now.exists && now.updateTime.isEqual(d.updateTime)) t.set(d.ref, /nodes\//.test(d.ref.path) ? finishNode(x) : x); else n.failed++; }).catch(e => { n.failed++; console.log(d.ref.path, e.message.slice(0, 200)); }))); } }));
  await new Promise(r => back.end(r)); console.log(JSON.stringify(n)); process.exit(0); }
