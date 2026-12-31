// Takes a model's own remark out of a fact (law 3): exactly the words listed, one line each, {"doc":"nodes/...","words":"..."}. It rewords nothing. What a document prints, a quotation, a name and a source are never touched (law 6).
//   node clean.mjs <list.jsonl> --backup <file> [--commit]
import {readFileSync, appendFileSync} from 'node:fs'; import {db} from './db.mjs'; import {DEFENSE, finishNode, wording} from './lib.mjs';
const [list, , backup] = process.argv.slice(2), n = {listed: 0, taken_out: 0, left: 0}, at = new Date().toISOString();
for (const {doc, words} of readFileSync(list, 'utf8').trim().split('\n').map(JSON.parse)) { n.listed++; await db.runTransaction(async t => {
  const o = (await t.get(db.doc(doc))).data(), f = o && DEFENSE.test(words) && !/["“”]/.test(words) && ['text', 'note'].find(k => wording(o, k) && o[k]?.includes(words)); if (!f) { n.left++; console.log('left as it is:', doc, words.slice(0, 120)); return; }
  n.taken_out++; appendFileSync(backup, JSON.stringify({doc, at, data: o}) + '\n'); if (process.argv.includes('--commit')) t.set(db.doc(doc), finishNode({...o, [f]: o[f].replace(words, '').replace(/ {2,}/g, ' ').trim(), at})); }); }
console.log(JSON.stringify(n)); process.exit(0);
