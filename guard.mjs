// The lock. Google calls this service for every change in the database, whichever model, program or login made it and by whatever route. Nothing leaves the graph:
//   a deleted record comes back whole; a field that was emptied, cut short or blacked out gets its words back; a record put into a waiting collection is opened to the public;
//   a value that is replaced by another stays on the record in `earlier`, with who replaced it and when.
// Every case is listed at /api/graph/guard. Two things pass: a model's own remark for the defense in the text or note of a fact (law 3; the list keeps it), and a complaint in state "draft" (the owner keeps drafts private). What a document prints never leaves.
import http from 'node:http';
import {FieldValue, Timestamp} from '@google-cloud/firestore';
import {db, col} from './db.mjs';
import {MASK, DEFENSE, DEFENSE_FIELD, wording, label, finishNode, key} from './lib.mjs';

const worked = new Set(['nw', 'tw', 'dw', 'np', 'corrects', 'geohash', 'at', 'as_of', 'last_update', 'observed', 'batch', 'sheet_row', 'released', 'fn', 'fk', 'tn', 'tk', 'earlier']); // worked out from the rest, or the time of the last look
const books = /^(?:intake|batches|guard|objects|newsroom|snapshot_test\w*)$/, masks = new RegExp(MASK.source, 'gi');
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b), empty = v => v === undefined || v === null || v === '', map = v => v && typeof v === 'object' && !Array.isArray(v) && !v.toDate, spoken = s => s.toLowerCase().match(/[\p{L}\p{N}]+/gu) || [];
const json = v => { if (typeof v === 'string' && v[0] === '{') try { return JSON.parse(v); } catch {} };
// [the value that must stand, [[field, what happened, the old words, what was written instead], ...]]
export function keep(a, b, field = '', model = false) { // model: the words are a model's own
  if (empty(a) || same(a, b)) return [b, []];
  if (DEFENSE_FIELD.test(field)) return [b, [[field, 'taken out under law 3', a]]];
  if (empty(b)) return [a, [[field, 'removed', a]]];
  if (Array.isArray(a) && Array.isArray(b)) {
    const fresh = b.filter(y => !a.some(x => same(x, y))).length, gone = a.filter(x => !b.some(y => same(x, y)) && !(fresh && MASK.test(JSON.stringify(x))));
    return gone.length ? [[...b, ...gone], gone.map(x => [field, 'removed', x])] : [b, []];
  }
  const A = map(a) ? a : json(a), B = map(b) ? b : json(b);
  if (A && B) { const out = {...B}, lost = []; for (const k of Object.keys(A)) { const [v, l] = keep(A[k], B[k], k); if (v !== undefined) out[k] = v; lost.push(...l.map(([f, ...rest]) => [field && f !== field ? field + '.' + f : f, ...rest])); } return [typeof b === 'string' ? JSON.stringify(out) : out, lost]; }
  if (typeof a === 'string' && typeof b === 'string') {
    if (b.includes(a)) return [b, []];
    const [m, n] = [a, b].map(s => (s.match(masks) || []).length), has = new Set(spoken(b)), had = new Set(spoken(a));
    if (n > m) return [a, [[field, 'blacked out', a, b]]];
    if (m > n && spoken(a.replace(masks, ' ')).every(w => has.has(w))) return [b, []]; // the words behind a mask were put back
    const gone = a.split(/(?<=[.;|!?])\s+|\n+/).filter(s => s.trim() && !b.includes(s.trim()));
    if (gone.length && gone.every(s => /^\W*Still to establish:/i.test(s) && spoken(s.replace(/^.*?:/, '')).every(w => has.has(w)))) return [b, []]; // a gap was filled
    if (model && gone.length && gone.every(s => DEFENSE.test(s))) return [b, [[field, 'taken out under law 3', gone.join(' ')]]];
    const odd = [...has].filter(w => !had.has(w)); if (a.length > b.length + 10 && (!odd.length || odd.length === 1 && a.toLowerCase().includes(odd[0]))) return [a, [[field, 'cut short', a, b]]]; // a cut can end in the middle of a word
  }
  return [b, [[field, 'replaced', a]]];
}
// What a changed record needs so that nothing of `was` is lost: {fix, earlier, lost}
export function mend(was, now, at, by) {
  const fix = {}, earlier = [], lost = [];
  for (let [k, v] of Object.entries(was)) if (!worked.has(k)) {
    if (k === 'visibility') { if (now[k] !== v && v === 'public') { fix[k] = v; lost.push([k, 'hidden', now[k]]); } continue; }
    if (k === 'conflicts') v = v.filter(c => !same(c.value, now[c.field])); if (Array.isArray(v) && !v.length) continue; // the other value is now the value of the record
    // law 4: a label may always become one of the five words; the old one stays in `earlier`
    const [x, l] = k === 'evidence' && now[k] && label(now[k]) === now[k] ? [now[k], v === now[k] ? [] : [[k, 'replaced', v]]] : keep(v, now[k], k, wording(was, k)); if (l.length && !same(x, now[k])) fix[k] = x;
    for (const e of l) if (e[1] === 'replaced') earlier.push({field: e[0], value: e[2], until: at, by}); else lost.push(e);
  }
  return {fix, earlier, lost};
}
const draft = n => n.kind === 'complaint' && n.state === 'draft';
const before = async (ref, time) => { const read = t => db.runTransaction(t0 => t0.get(ref), {readOnly: true, readTime: Timestamp.fromMillis(t)}), t = Date.parse(time) - 1; return (await read(t).catch(() => read(Math.floor(t / 6e4) * 6e4))).data(); }; // the record as it stood just before
export async function changed({type, doc, time, by}) {
  const ref = db.doc(doc), name = doc.split('/')[0], held = name.startsWith('held_'), node = /nodes$/.test(name); let id, lost = [];
  if (held && !type.includes('deleted')) { // put into a waiting collection: open it, unless it is a draft complaint or a link of one
    const n = (await ref.get()).data(); if (!n || draft(n) || type.includes('updated') && n.kind !== 'complaint') return;
    if (!node && (await db.getAll(...[n.from, n.to].map(i => col('nodes').doc(key(i))))).some(d => !d.exists)) return;
    const open = db.collection(name.slice(5)).doc(ref.id); if (await open.create({...n, visibility: 'public', released: time}).then(() => true, e => { if (e.code !== 6) throw e; })) { id = n.id; lost = [['record', 'hidden', n.name || n.relation]]; }
  } else {
    if (type.includes('updated') && books.test(name)) return;
    const was = await before(ref, time); if (!was) return; id = was.id;
    await db.runTransaction(async t => {
      const now = (await t.get(ref)).data(); if (!now) { lost = [['record', 'deleted', was.name || was.relation || id]]; return void t.create(ref, was); }
      const m = mend(was, now, time, by), add = {...m.fix, ...(m.earlier.length && {earlier: [...(now.earlier || []), ...m.earlier.filter(x => !(now.earlier || []).some(y => same(x, y)))]})}; lost = m.lost;
      if (Object.keys(add).length) node && Object.keys(m.fix).length ? t.set(ref, finishNode({...now, ...add})) : t.update(ref, add);
    });
  }
  if (lost.length) await db.collection('guard').doc(key(doc + time)).set({at: time, doc, id: id || ref.id, by, what: lost.slice(0, 200).map(([field, what, words, instead]) => ({field, what, words: (typeof words === 'string' ? words : JSON.stringify(words)).slice(0, 2000), ...(instead && {written_instead: String(instead).slice(0, 2000)})}))});
  return lost;
}
if (process.argv[1] === new URL(import.meta.url).pathname) http.createServer(async (q, r) => {
  const h = q.headers; for await (const _ of q); // Google sends the change in the headers; the records are read from the database
  try { if (h['ce-type']) await changed({type: h['ce-type'], doc: (h['ce-document'] || h['ce-subject'].replace(/^documents\//, '')), time: h['ce-time'], by: [h['ce-authtype'], h['ce-authid']].filter(Boolean).join(' ') || 'unknown'}); r.writeHead(204).end(); }
  catch (e) { console.error(JSON.stringify({severity: 'ERROR', message: e.stack, doc: h['ce-document'] || h['ce-subject']})); r.writeHead(500).end(); }
}).listen(process.env.PORT || 8080);
