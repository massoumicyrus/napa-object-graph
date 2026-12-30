// Publishes reviewed loads: node release.mjs <batch> [--commit]. Refuses rows that still show a street address beside a person's name.
import {parseArgs} from 'node:util';
import {db, col} from './db.mjs';
import {finishNode} from './lib.mjs';
const {values: o, positionals: [batch]} = parseArgs({allowPositionals: true, options: {commit: {type: 'boolean'}, 'keep-addresses': {type: 'boolean'}}});
const street = /\b\d{1,5}\s+(?:[NSEW]\.?\s+)?(?:[A-Z][\w'.]*\s+){1,3}(?:St|Street|Ave|Avenue|Rd|Road|Dr|Drive|Ln|Lane|Ct|Court|Way|Blvd|Cir|Circle|Pl|Place|Ter|Terrace|Trl|Trail)\b/;
const at = new Date().toISOString(), w = db.bulkWriter({throttling: {initialOpsPerSecond: 2000, maxOpsPerSecond: 8000}}), count = {records: 0, links: 0, address_found: 0, waiting_on_other_end: 0}, samples = [], fine = p => p.catch(e => { console.error(e.code, e.message.slice(0, 160)); process.exitCode = 1; });
const held = new Set();
async function* pages(q) { let p = []; for await (const d of q.stream()) { p.push(d); if (p.length === 1000) { yield p; p = []; } } if (p.length) yield p; }
for await (const page of pages(col('nodes', true).where('batch', '==', batch))) {
  const go = page.filter(d => {
    const n = d.data(), text = [n.name, n.text, n.quote, n.locator, n.props].filter(Boolean).join(' ');
    if (o['keep-addresses'] || n.kind === 'parcel' || !n.names?.length || !street.test(text)) return true;
    count.address_found++; held.add(n.id); if (samples.length < 8) samples.push(n.id + ': ' + text.match(street)[0]);
  });
  count.records += go.length; if (!o.commit || !go.length) continue;
  const now = await db.getAll(...go.map(d => col('nodes').doc(d.id)));
  go.forEach((d, i) => { fine(w.set(now[i].ref, finishNode({...now[i].data(), ...d.data(), visibility: 'public', released: at, at}))); fine(w.delete(d.ref)); });
}
if (o.commit) await w.flush();
for await (const d of col('edges', true).where('batch', '==', batch).stream()) {
  const e = d.data(); if (held.has(e.from) || held.has(e.to)) { count.waiting_on_other_end++; continue; }
  count.links++; if (o.commit) { fine(w.set(col('edges').doc(d.id), {...e, at})); fine(w.delete(d.ref)); }
}
await w.close(); console.log(JSON.stringify({batch, committed: !!o.commit, ...count, samples}, null, 1));
