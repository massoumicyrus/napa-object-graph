// Takes the rows the models add to the shared sheet into the graph. In the cloud server.mjs calls it every five minutes; by hand:  GCLOUD=1 SHEET=<sheet id> node agents/take-in.mjs
import {intake} from '../write.mjs';
import {db, col} from '../db.mjs';
import {sheet} from './sheet.mjs';
// 136 parcel rows of 2026-12-30 stand one column to the right from `evidence` on; their name repeats in `links`, so only the link is kept.
const tail = ['source', 'locator', 'quote', 'date', 'evidence', 'names', 'links', 'author', 'session'];
const SAME = {'person:blt-enterprises': 'organization:blt-enterprises', 'person:hunnicutt-winery': 'organization:hunnicutt-winery', 'BottleRock Music Festival': 'organization:bottlerock', 'permit P21-00286': 'permit:napa-county-pbes:P21-00286', 'organization:napa-county-recycling-and-waste-services-llc': 'company:ncrws'}; // written another way in the rows
const LABEL = /^(documented|estimated|verified_absent|contradicted|unresolved|source_reported)$/;
const inPlace = r => {
  // Rows of S84 to S102 that left one empty column too many before `source`: everything after it stands one column to the right.
  if (!r.source && r.locator && LABEL.test(r.names)) r = {...r, ...Object.fromEntries(tail.map((x, i) => [x, r[tail[i + 1]] || ''])), session: JSON.stringify(r).match(/\bs(\d{2,3})(?=[:-])/i)?.[1].replace(/^/, 'S') || ''};
  if (!r.source && r.url) r = {...r, source: r.url}; // a record that names its page only in `url`
  for (const k of ['from', 'to']) if (SAME[r[k]]) r = {...r, [k]: SAME[r[k]]};
  const bill = r.to?.match(/^(AB|SB|ACR|SCR|AJR|SJR|ACA|SCA) (\d+)(?: \((\d{4})\))?$/), year = Number(bill?.[3] || r.date?.slice(0, 4)); // a bill by its number, in the session of the row's date
  if (bill && year) r = {...r, to: `bill:ca:${year - (year + 1) % 2}${year - (year + 1) % 2 + 1}:${bill[1]}${bill[2]}`};
  if (!r.evidence && /^(documented|verified_absent)$/.test(r.names)) return {...r, evidence: r.names, names: '', links: r.author, author: r.session, session: ''};
  const h = Object.keys(r), v = Object.values(r), at = h.indexOf('source'), left = h.indexOf('session') - v.findIndex((x, i) => /^S\d\d$/.test(x) && v[i - 1] === 'muse'); // rows of S13, S17 and S19 that left out one or two empty columns before `source`
  if (left < 1 || left > 3) return r;
  const o = {...r}; for (let i = at - left; i < at; i++) o[h[i]] = ''; tail.forEach((x, i) => { o[x] = v[at - left + i]; }); o.source ||= r.url || '';
  return o;
};
// A Form 700 fact that gives only the printed name of the person belongs to the filer of the filing it names in `links`.
const filing = r => r.about && !r.about.includes(':') && r.links?.match(/f700:[\w:.-]+/)?.[0];
async function named(rows) {
  const ids = [...new Set(rows.map(([, r]) => filing(r)).filter(Boolean))], who = {};
  for (let i = 0; i < ids.length; i += 30) for (const d of (await col('edges').where('from', 'in', ids.slice(i, i + 30)).get()).docs) { const e = d.data(); if (e.relation === 'filed_by') who[e.from] = e.to; }
  for (const [, r] of rows) { const f = filing(r); if (f) r.about = who[f] || f; } // a filing without a known filer keeps the fact itself
  return rows;
}
const size = {}, source = {
  tabs: async () => (await sheet('sheets_list_tabs')).tabs.map(t => (size[t.name] = t.rows, t.name)),
  async rows(tab, from) {
    if (size[tab] < from) return [];
    const [head, body] = await Promise.all(['A1:AZ1', `A${from}:AZ${Math.min(size[tab], from + 1999)}`].map(r => sheet('sheets_get', {range: `${tab}!${r}`})));
    const rows = (body.values || []).map((v, i) => [from + i, Object.fromEntries(head.values[0].map((h, j) => [h, String(v[j] ?? '')]).filter(([h]) => h))]).filter(([, r]) => Object.values(r).some(Boolean)).map(([n, r]) => [n, inPlace(r)]);
    return tab === 'fact' ? named(rows) : rows;
  }};
export async function takeIn() {
  for (const d of (await db.collection('intake').get()).docs) { const old = d.data().waiting || '[]', w = JSON.parse(old); if (w.length) { const next = JSON.stringify(await named(w.map(([n, r]) => [n, inPlace(r)]))); if (next !== old) await d.ref.update({waiting: next}); } }
  return Object.fromEntries(Object.entries(await intake(source)).filter(([, r]) => r.loaded || r.rejected?.length).map(([tab, r]) => [tab, {...r, rejected: r.rejected?.slice(0, 15), refused: r.rejected?.length}]));
}
if (process.argv[1] === new URL(import.meta.url).pathname) { console.log(JSON.stringify(await takeIn())); process.exit(0); }
