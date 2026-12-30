// Re-derives every record's kind, name and search words, and the labels its links carry, after a rule in lib.mjs or schema.json changes.
//   node refresh.mjs [--commit]
import {db, col} from './db.mjs';
import {finishNode, kind, mask, schema} from './lib.mjs';
const commit = process.argv.includes('--commit'), w = db.bulkWriter({throttling: {initialOpsPerSecond: 2000, maxOpsPerSecond: 8000}}), label = new Map(), count = {records: 0, records_changed: 0, links: 0, links_changed: 0};
const fine = p => p.catch(e => { console.error(e.code, e.message.slice(0, 160)); process.exitCode = 1; }), known = new Set(Object.values(schema.legacy_types).flat());
async function* pages(q) { let p = []; for await (const d of q.stream()) { p.push(d); if (p.length === 2000) { yield p; p = []; } } if (p.length) yield p; }
for (const held of [false, true]) for await (const page of pages(col('nodes', held))) {
  for (const d of page) {
    const n = d.data(), m = finishNode({...n, kind: known.has(n.type) ? kind(n.type) : n.kind}); count.records++; label.set(n.id, [m.name.slice(0, 160), m.kind]);
    if (JSON.stringify(Object.entries(m).sort()) !== JSON.stringify(Object.entries(n).sort())) { count.records_changed++; if (commit) fine(w.set(d.ref, m)); }
  }
  if (commit) await w.flush();
}
for (const held of [false, true]) for await (const page of pages(col('edges', held))) {
  for (const d of page) {
    const e = d.data(), [fn, fk] = label.get(e.from) || [e.fn, e.fk], [tn, tk] = label.get(e.to) || [e.tn, e.tk], src = mask(e.src) || null; count.links++;
    if (fn !== e.fn || fk !== e.fk || tn !== e.tn || tk !== e.tk || src !== (e.src || null)) { count.links_changed++; if (commit) fine(w.update(d.ref, {fn, fk, tn, tk, src})); }
  }
  if (commit) await w.flush();
}
await w.close(); console.log(JSON.stringify({committed: commit, ...count}));
