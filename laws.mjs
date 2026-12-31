// Finds every record and link that breaks the laws of the graph (company/rules.md): text that is masked, and text that argues for the defense. It changes nothing.
//   node laws.mjs [--since <ISO time>] [--out <file>]
import {createWriteStream} from 'node:fs';
import {db, col} from './db.mjs';
import {MASK, DEFENSE, DEFENSE_FIELD, wording} from './lib.mjs';
const arg = k => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : undefined; }, since = arg('--since'), out = arg('--out') && createWriteStream(arg('--out')), parts = [], count = {read: 0, records: 0, links: 0, masked: 0, defense: 0};
async function* pages(q, n = 1000) { for (let last, page; !page || page.size === n; last = page.docs.at(-1)) { page = await (last ? q.startAfter(last) : q).limit(n).get(); yield* page.docs; } } // one long read of a big load runs into the time limit of the database
const skip = new Set(['id', 'from', 'to', 'at', 'nw', 'tw', 'dw', 'names', 'fn', 'tn', 'batch', 'by']); // fn and tn repeat the names of the two records of a link
function* texts(v, path = '') {
  if (typeof v === 'string') { let j; if (v[0] === '{') try { j = JSON.parse(v); } catch {} if (j) yield* texts(j, path); else if (v) yield [path, v]; }
  else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) if (!skip.has(k)) yield* texts(x, path ? path + '.' + k : k);
}
for (const name of ['nodes', 'edges']) for (const held of [false, true]) if (since) for (let t = Date.parse(since); t < Date.now(); t += 6e5) parts.push(col(name, held).where('at', '>', new Date(t).toISOString()).where('at', '<=', new Date(t + 6e5).toISOString())); else for await (const p of db.collectionGroup(held ? 'held_' + name : name).getPartitions(40)) parts.push(p.toQuery());
await Promise.all(Array.from({length: 10}, async () => {
  for (let q; (q = parts.pop());) for await (const d of pages(q)) {
    const o = d.data(), hits = []; count.read++;
    for (const [path, v] of texts(o)) { if (/\bhistory\.\d+\.reason$/.test(path)) continue; const field = path.split('.').pop(), m = MASK.exec(v), n = DEFENSE.exec(v); if (m) hits.push(['mask', path, m[0], v.slice(Math.max(0, m.index - 150), m.index + 250)]); if (DEFENSE_FIELD.test(field)) hits.push(['field', path, field, v.slice(0, 400)]); else if (n && wording(o, path)) hits.push(['defense', path, n[0], v.slice(Math.max(0, n.index - 150), n.index + 250)]); }
    if (!hits.length) continue; count[/edges/.test(d.ref.path) ? 'links' : 'records']++; if (hits.some(h => h[0] === 'mask')) count.masked++; if (hits.some(h => h[0] !== 'mask')) count.defense++;
    const line = JSON.stringify({doc: d.ref.path, id: o.id, type: o.type || o.relation, by: o.by, batch: o.batch, src: String(o.src || '').slice(0, 200), hits}); out ? out.write(line + '\n') : console.log(line);
  }
}));
if (out) await new Promise(r => out.end(r));
console.log(JSON.stringify(count)); process.exit(0);
