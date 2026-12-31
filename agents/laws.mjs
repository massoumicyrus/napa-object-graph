// The hourly pass of the laws, the part that needs no judgement. It changes no word: it lists what breaks a law among the records of the last hour, by writer, and the rows the loader refused.
// The lists are kept in the database, one document an hour: agent_clock/laws-<time>. The latest one by hand:  GCLOUD=1 node agents/laws.mjs
import {execFile} from 'node:child_process';
import {createReadStream} from 'node:fs';
import {createInterface} from 'node:readline';
import {promisify} from 'node:util';
import {db} from '../db.mjs';
import {sheet} from './sheet.mjs';
const book = db.collection('agent_clock'), root = new URL('..', import.meta.url), run = async (...args) => (await promisify(execFile)(process.execPath, args, {cwd: root, maxBuffer: 1e8, timeout: 1500e3})).stdout.trim().split('\n').pop();
const tried = (...args) => run(...args).catch(e => e.stdout?.trim() ? e.stdout.trim().split('\n').pop() : `did not run: ${e.stderr?.match(/^\w*Error.*$/m)?.[0] || e.message}`);
const latest = async () => (await book.where('kind', '==', 'laws').get()).docs.map(d => d.data()).sort((a, b) => a.at < b.at ? 1 : -1)[0];
export async function lawsPass() {
  const last = await latest(), at = new Date().toISOString(), since = last?.at || new Date(Date.now() - 3600e3).toISOString(); if (last && Date.now() - Date.parse(last.at) < 3300e3) return 'not yet an hour';
  const file = `/tmp/laws-${Date.now()}.jsonl`, count = await run('laws.mjs', '--since', since, '--out', file), by = {}, out = [];
  for await (const line of createInterface({input: createReadStream(file)})) { const r = JSON.parse(line); for (const [kind, path, , text] of r.hits) { const b = by[`${kind} | ${r.by} | ${r.batch}`] ||= {n: 0, ex: []}; b.n++; if (b.ex.length < 3) b.ex.push(`${r.id} ${path}: ${String(text).replace(/\s+/g, ' ').slice(0, 260)}`); } }
  out.push('BREACHES BY WRITER', ...Object.entries(by).sort((a, b) => b[1].n - a[1].n).map(([k, v]) => `${v.n} ${k}\n   ${v.ex.join('\n   ')}`), '\nROWS REFUSED BY THE LOADER');
  for (const d of (await db.collection('batches').where('at', '>', since).get()).docs) { const o = d.data(), w = Object.entries(o.reasons || {}).filter(([k]) => /LAW \d/.test(k)); if (w.length) out.push(`${d.id} ${o.by} ${JSON.stringify(w).slice(0, 900)}`); }
  const [head = [], ...rows] = (await sheet('sheets_get', {range: 'laws_broken!A1:Z20000'})).values; out.push('\nREPORTED IN THE SHEET', ...rows.filter(r => r.some(Boolean)).map(r => JSON.stringify(Object.fromEntries(head.map((k, i) => [k, r[i] ?? ''])))));
  out.push('\nTHE LOCK', await tried('lock-test.mjs'));
  if (new Date().toLocaleString('en-US', {timeZone: 'America/Los_Angeles', hour: 'numeric', hour12: false}) === '04') { const csv = '/tmp/same-names.csv'; out.push('\nRECORDS WITH THE SAME NAME, CONNECTED', await tried('twins.mjs', csv), await tried('load.mjs', csv, '--tab', 'edge', '--public', '--commit', '--batch', 'same-names-' + at.slice(0, 10))); }
  await book.doc('laws-' + at.replace(/\D/g, '')).create({kind: 'laws', at, since, count, text: out.join('\n').slice(0, 9e5)}); return count;
}
if (process.argv[1] === new URL(import.meta.url).pathname) { const l = await latest(); console.log(l ? `${l.since} to ${l.at} ${l.count}\n\n${l.text}` : 'none yet'); process.exit(0); }
