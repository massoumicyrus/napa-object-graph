// Opens what still stands in the waiting collections: node release.mjs <batch> | --links [--commit]
//   <batch>   the records of that load, then its links      --links   every waiting link whose two ends are public
// Nothing that is already public is overwritten: a differing value goes to `conflicts`, the words of a second source to `also`.
import {parseArgs} from 'node:util'; import {FieldValue} from '@google-cloud/firestore';
import {db, col} from './db.mjs'; import {finishNode, key, edgeKey} from './lib.mjs'; import {fill} from './write.mjs';
const {values: o, positionals: [batch]} = parseArgs({allowPositionals: true, options: {commit: {type: 'boolean'}, links: {type: 'boolean'}}}); if (!batch && !o.links) throw Error('which batch, or --links');
const at = new Date().toISOString(), w = db.bulkWriter({throttling: {initialOpsPerSecond: 2000, maxOpsPerSecond: 8000}}), count = {records: 0, links: 0, already_public: 0, end_not_public: 0}, copy = [], same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const put = (ref, p, held) => copy.push(p.then(() => w.delete(held)).catch(e => { console.error(e.code, e.message.slice(0, 160)); process.exitCode = 1; })); // the waiting copy goes only after the public one is written
if (batch) for (const s = (await col('nodes', true).where('batch', '==', batch).get()).docs; s.length;) { const page = s.splice(0, 500); count.records += page.length; if (!o.commit) continue;
  (await db.getAll(...page.map(d => col('nodes').doc(d.id)))).forEach((now, i) => { const n = page[i].data(); put(now.ref, w.set(now.ref, finishNode(now.exists ? {...now.data(), ...fill(now.data(), n, batch), at} : {...n, visibility: 'public', released: at, at})), page[i].ref); }); }
await w.flush();
const alias = new Map((await db.collection('aliases').select('alias', 'id').get()).docs.map(d => [d.get('alias'), d.get('id')])), real = i => { for (let k = 0; alias.has(i) && k < 9; k++) i = alias.get(i); return i; };
for (const s = (await (o.links ? col('edges', true) : col('edges', true).where('batch', '==', batch)).get()).docs; s.length;) { const page = s.splice(0, 300), E = page.map(d => { const e = d.data(); return {...e, from: real(e.from), to: real(e.to)}; });
  const ends = new Map((await db.getAll(...[...new Set(E.flatMap(e => [e.from, e.to]))].map(i => col('nodes').doc(key(i))), {fieldMask: ['id', 'name', 'kind']})).filter(d => d.exists).map(d => [d.get('id'), d.data()])), there = await db.getAll(...E.map(e => col('edges').doc(edgeKey(e.from, e.relation, e.to)))), made = new Set();
  E.forEach((e, i) => { const f = ends.get(e.from), t = ends.get(e.to), now = there[i]; if (!f || !t || e.from === e.to) { count.end_not_public++; return; }
    const says = Object.fromEntries(['src', 'locator', 'quote', 'note', 'by', 'date', 'batch'].filter(k => e[k]).map(k => [k, e[k]])), had = now.exists || made.has(now.id); made.add(now.id); had ? count.already_public++ : count.links++; if (!o.commit) return;
    put(now.ref, now.exists && [now.data(), ...(now.get('also') || [])].some(x => ['src', 'locator', 'quote'].every(k => same(x[k], e[k]))) ? Promise.resolve() : had ? w.set(now.ref, {also: FieldValue.arrayUnion(says)}, {merge: true}) : w.create(now.ref, {...e, id: 'edge:' + now.id, fn: f.name?.slice(0, 160), fk: f.kind, tn: t.name?.slice(0, 160), tk: t.kind, released: at, at}), page[i].ref); }); if (o.commit) await w.flush(); }
await w.flush(); await Promise.all(copy); await w.close(); console.log(JSON.stringify({batch, committed: !!o.commit, ...count}));
