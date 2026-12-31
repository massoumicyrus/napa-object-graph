// Connects records that carry the same name, so that opening one shows the others. Nothing is merged, renamed or removed. Runs every night at four with laws/hourly.mjs; a pair already connected counts as already there.
// "Trader Joe's Co", "TRADER JOE'S INC" and "Trader Joe's" are one company: Inc, Co, LLC, The, points and capitals make no difference. People: the same full name in any order.
// GCLOUD=1 node twins.mjs <out.csv>   then: load.mjs <out.csv> --tab edge --public --commit --batch same-names-<date>
import {writeFileSync} from 'node:fs'; import {col} from './db.mjs';
const plain = s => String(s || '').normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/&/g, ' and ').replace(/[.'’`"“”]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
const TAIL = /\s*\((?:federal [^)]*|FPPC[^)]*|Cal-Access[^)]*|as printed|#\d+|county operator[^)]*|state [^)]*register[^)]*|EIN[^)]*)\)\s*$/i, bare = n => { n = String(n || ''); while (TAIL.test(n)) n = n.replace(TAIL, ''); return n; };
const company = n => { const p = plain(bare(n)), k = p.replace(/\b(incorporated|inc|llc|llp|lp|ltd|limited|corp|corporation|co|company|the)\b/g, ' ').replace(/ and *$/, '').replace(/\s+/g, ' ').trim(); return k.length > 2 ? k : p; };
const person = n => { const w = plain(bare(n).replace(/\([^)]*\)/g, '')).split(' ').filter(x => !/^(jr|sr|ii|iii|dr|mr|mrs|ms|esq|aicp|md|phd)$/.test(x)); return w.length > 1 ? w.sort().join(' ') : ''; };
// Not names: what a register prints where a name is missing.
const blank = /^(pesticide permit holder|real property interest.*|unknown.*|none|n a|not (stated|named|available).*|anonymous|various|individual|owner|self|tbd)$/;
const groups = new Map(), add = (k, d) => !blank.test(k.slice(2)) && k.length > 2 && (groups.get(k) || groups.set(k, new Map()).get(k)).set(d.id, d);
const [O, P] = await Promise.all(['organization', 'person'].map(k => col('nodes').where('kind', '==', k).select('id', 'kind', 'name').get().then(q => q.docs.map(d => d.data()))));
for (const d of O) add('o ' + company(d.name), d); for (const d of P) { add('p ' + person(d.name), d); if (groups.has('o ' + company(d.name))) add('o ' + company(d.name), d); }
const ein = d => d.id.match(/ein-(\d{9})/)?.[1], rows = [], count = {companies: 0, people: 0, records: 0};
for (const [k, g] of groups) { const v = [...g.values()].sort((a, b) => a.id < b.id ? -1 : 1); if (v.length < 2) continue;
  const people = k[0] === 'p', numbers = new Set(v.map(ein).filter(Boolean)).size, hub = v.length > 6; count[people ? 'people' : 'companies']++; count.records += v.length;
  for (let i = 0; i < v.length; i++) for (let j = i + 1; j < v.length; j++) { if (hub && i) break; const [a, b] = [v[i], v[j]]; if (ein(a) && ein(b)) continue; // two tax numbers are two bodies
    const one = !people && numbers < 2 && a.kind === b.kind; rows.push([a.id, one ? 'same_company' : 'same_name', b.id, 'Names printed in the two records', `${a.id} ; ${b.id}`, `${a.name} | ${b.name}`, one ? 'estimated' : 'unresolved', 'Claude Opus 5.6/twins.mjs']); } }
const q = x => `"${String(x).replace(/"/g, '""')}"`; writeFileSync(process.argv[2] || 'twins.csv', [['from', 'relation', 'to', 'source', 'locator', 'quote', 'evidence', 'author'], ...rows].map(r => r.map(q).join(',')).join('\n') + '\n'); console.log(JSON.stringify({...count, links: rows.length})); process.exit(0);
