// Publishes a load: node release.mjs <batch> [--commit]
import {parseArgs} from 'node:util';
import {db, col} from './db.mjs';
import {finishNode} from './lib.mjs';
const {values: o, positionals: [batch]} = parseArgs({allowPositionals: true, options: {commit: {type: 'boolean'}}});
const at = new Date().toISOString(), w = db.bulkWriter({throttling: {initialOpsPerSecond: 2000, maxOpsPerSecond: 8000}}), count = {records: 0, links: 0}, fine = p => p.catch(e => { console.error(e.code, e.message.slice(0, 160)); process.exitCode = 1; });
async function* pages(q) { let p = []; for await (const d of q.stream()) { p.push(d); if (p.length === 1000) { yield p; p = []; } } if (p.length) yield p; }
for await (const page of pages(col('nodes', true).where('batch', '==', batch))) {
  count.records += page.length; if (!o.commit) continue;
  const now = await db.getAll(...page.map(d => col('nodes').doc(d.id)));
  page.forEach((d, i) => { fine(w.set(now[i].ref, finishNode({...now[i].data(), ...d.data(), visibility: 'public', released: at, at}))); fine(w.delete(d.ref)); });
}
if (o.commit) await w.flush();
for await (const d of col('edges', true).where('batch', '==', batch).stream()) {
  count.links++; if (o.commit) { fine(w.set(col('edges').doc(d.id), {...d.data(), at})); fine(w.delete(d.ref)); }
}
await w.close(); console.log(JSON.stringify({batch, committed: !!o.commit, ...count}));
