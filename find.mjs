// The search index: one file made from the database, in which a search reads every record in a few milliseconds. The database stays the only source.
// Every copy of the service loads the file when it starts and takes in what changed since. Without the file the search asks the database itself (graph.mjs).
//   node find.mjs [--full] --commit   makes a new file and puts it in the bucket (job napa-find, looks every night; makes one when the last is a week old or 20,000 records have changed)
import {DatabaseSync} from 'node:sqlite';
import {existsSync, rmSync} from 'node:fs';
import {open, stat} from 'node:fs/promises';
import {GoogleAuth} from 'google-auth-library';
import {FieldPath} from '@google-cloud/firestore';
import {db, col, authClient} from './db.mjs';
import {words, nameKey} from './lib.mjs';

const BUCKET = process.env.BUCKET || 'osxx-485115-object-graph', FILE = process.env.SEARCH_FILE || '/tmp/search.db', people = ['person', 'organization'];
const FIELDS = ['id', 'kind', 'type', 'name', 'names', 'nw', 'tw', 'dw', 'date', 'state', 'src', 'joined_into', 'at'], order = {person: 6, organization: 6, parcel: 5, request: 4, complaint: 4, event: 3, record: 2, fact: 1};
const token = async () => { const h = await (authClient || new GoogleAuth({scopes: 'https://www.googleapis.com/auth/cloud-platform'})).getRequestHeaders(), a = h.authorization || h.Authorization || h.get?.('authorization'); return {authorization: a}; };
let s; // the open index: {d, built, last, ...prepared questions}

const tables = `PRAGMA journal_mode=MEMORY; PRAGMA synchronous=OFF; PRAGMA temp_store=MEMORY; PRAGMA cache_size=-65536;
CREATE TABLE IF NOT EXISTS about(k TEXT PRIMARY KEY, v TEXT);
CREATE TABLE IF NOT EXISTS r(n INTEGER PRIMARY KEY, id TEXT, kind TEXT, type TEXT, name TEXT, date TEXT, state TEXT, src TEXT, main TEXT, at TEXT, links INTEGER, fresh INTEGER);
CREATE TABLE IF NOT EXISTS k(name TEXT, n INTEGER, PRIMARY KEY(name, n)) WITHOUT ROWID; CREATE INDEX IF NOT EXISTS kn ON k(n);
CREATE VIRTUAL TABLE IF NOT EXISTS every USING fts5(c, n, t, content='', contentless_delete=1, detail=column, tokenize="ascii tokenchars '-'");
CREATE VIRTUAL TABLE IF NOT EXISTS who USING fts5(c, b, t, content='', contentless_delete=1, detail=column, prefix='3 4 5', tokenize="ascii tokenchars '-'");`;
function use(file) {
  const d = new DatabaseSync(file); d.exec(tables); const q = x => d.prepare(x), about = k => q('SELECT v FROM about WHERE k=?').get(k)?.v;
  return {d, built: about('built'), last: about('last'), top: +about('top') || 0, note: q('INSERT OR REPLACE INTO about VALUES(?,?)'), one: q('SELECT n, at, links FROM r WHERE id=?'), row: q('INSERT OR REPLACE INTO r VALUES(?,?,?,?,?,?,?,?,?,?,?,?)'), end: q('SELECT max(n) n FROM r'),
    unname: q('DELETE FROM k WHERE n=?'), name: q('INSERT OR IGNORE INTO k VALUES(?,?)'), outF: q('DELETE FROM every WHERE rowid=?'), inF: q('INSERT INTO every(rowid,c,n,t) VALUES(?,?,?,?)'), outP: q('DELETE FROM who WHERE rowid=?'), inP: q('INSERT INTO who(rowid,c,b,t) VALUES(?,?,?,?)'), touched: q('UPDATE r SET fresh=1 WHERE id=?'),
    named: q('SELECT n FROM k WHERE name=? ORDER BY n LIMIT 200'), exact: q('SELECT rowid n FROM every WHERE every MATCH ? ORDER BY rowid LIMIT 300'), later: q('SELECT rowid n FROM every WHERE every MATCH ? AND rowid>? ORDER BY rowid DESC LIMIT 300'), begins: q('SELECT rowid n FROM who WHERE who MATCH ? ORDER BY rowid LIMIT 300'), beginsLater: q('SELECT rowid n FROM who WHERE who MATCH ? AND rowid>? ORDER BY rowid DESC LIMIT 300'), get: q('SELECT * FROM r WHERE n=?')};
}
const inside = (x, f) => { x.d.exec('BEGIN'); try { f(); x.d.exec('COMMIT'); } catch (e) { x.d.exec('ROLLBACK'); throw e; } }, rank = (kind, links, main, id) => (order[kind] || 0) + Math.log2(links + 1) * (order[kind] > 4 ? 4 : 1) - (main && main !== id ? 20 : 0);
const cells = o => ({id: o.id, kind: o.kind, type: o.type ?? null, name: String(o.name ?? o.id), date: o.date == null ? null : String(o.date), state: o.state == null ? null : String(o.state), src: o.src == null ? null : String(o.src), main: o.joined_into || null, at: o.at || null, keys: (o.names || []).join('\n'), nw: (o.nw || []).join(' '), tw: [...(o.tw || []), ...(o.dw || [])].join(' '), pw: people.includes(o.kind) ? words([o.name, ...(o.names || [])].join(' '), 60).join(' ') : ''});
function write(x, n, c, links, fresh) {
  x.row.run(n, c.id, c.kind, c.type, c.name, c.date, c.state, c.src, c.main, c.at, links, fresh); for (const k of c.keys.split('\n')) if (k) x.name.run(k, n);
  x.inF.run(n, c.kind, c.nw, c.tw); if (people.includes(c.kind)) x.inP.run(n, c.kind, c.pw, c.nw + ' ' + c.tw);
}
// What changed in the database since the last look. A record keeps its place, a new one goes to the end; its links are counted anew when it is shown.
async function catchUp(x) {
  const from = new Date(Date.parse(x.last) - 180e3).toISOString(), now = new Date().toISOString();
  const pages = async (c, fields, take) => { for (let after; ;) { let q = col(c).where('at', '>', from).orderBy('at').select(...fields).limit(2000); if (after) q = q.startAfter(after); const page = await q.get(); inside(x, () => page.docs.forEach(d => take(d.data()))); if (page.size < 2000) return; after = page.docs.at(-1); } };
  await pages('nodes', FIELDS, o => { const old = x.one.get(o.id); if (old && old.at === o.at) return; const n = old?.n ?? (x.end.get().n || 0) + 1; if (old) { x.unname.run(n); x.outF.run(n); x.outP.run(n); } write(x, n, cells(o), old?.links || 0, 1); });
  await pages('edges', ['from', 'to', 'at'], e => { x.touched.run(e.from); x.touched.run(e.to); });
  x.last = now; x.note.run('last', now);
}
let looking, looked = 0;
const look = () => looking ||= catchUp(s).then(() => { looked = Date.now(); }).finally(() => { looking = null; });

export async function start() { // called once by the service
  const headers = await token(), at = `https://storage.googleapis.com/storage/v1/b/${BUCKET}/o`, list = await (await fetch(at + '?prefix=search/&fields=items(name)', {headers})).json(), name = (list.items || []).map(i => i.name).filter(n => /^search\/\d{12}\.db$/.test(n)).sort().at(-1);
  const r = name && await fetch(`${at}/${encodeURIComponent(name)}?alt=media`, {headers}); if (!r?.ok) throw Error('no search index: ' + (r?.status || list.error?.message || 'none made yet'));
  const file = FILE + '.' + Date.now(), h = await open(file, 'w'); for await (const c of r.body) await h.write(c); await h.close();
  const next = use(file), before = s; await catchUp(next); s = next; looked = Date.now(); if (before) before.d.close(); rmSync(file); // the open file lives on without its name and goes with the program
  setTimeout(() => start().catch(e => console.error('search index', e.message)), 864e5).unref(); return s.built;
}
export const ready = () => !!s;
// The same order as before: the words in the name first, then the kind, then how many links a record has, which counts most for people, companies and places. Records are stored in that order, so the best ones are read first.
export async function find(q, {kind, limit = 30, links, fresh} = {}) {
  if (fresh) await look(); else if (Date.now() - looked > 30e3) look().catch(e => console.error('search index', e.message));
  if (kind && !order[kind]) return [];
  const x = s, w = words(q, 8), name = nameKey(q), only = kind ? ` AND c:"${kind}"` : '', all = f => w.map(f).join(' AND ') + only, letters = v => v.length > 2 && /^[a-z]/.test(v), hits = new Map(), add = (list, how) => { for (const {n} of list) if (!hits.has(n)) hits.set(n, how); };
  const inName = all(v => `n:"${v}"`), anywhere = all(v => `{n t}:"${v}"`), begins = all(v => `(${letters(v) ? `b:"${v.slice(0, 14)}"*` : `b:"${v}"`} OR t:"${v}")`);
  if (name) add(x.named.all(name), 'named'); add(x.exact.all(inName), 'name'); if (!kind || people.includes(kind)) { add(x.begins.all(begins), 'begins'); add(x.beginsLater.all(begins, x.top), 'begins'); } add(x.exact.all(anywhere), 'text'); add(x.later.all(anywhere, x.top), 'text');
  const scored = []; for (const [n, how] of hits) {
    const r = x.get.get(n); if (kind && r.kind !== kind) continue; const own = words(r.name, 40), starts = w.every(v => own.some(y => y.startsWith(v)));
    let v = starts || how === 'name' || how === 'named' ? rank(r.kind, r.links, r.main, r.id) : (order[r.kind] || 0) + Math.log2(r.links + 1) - (r.main && r.main !== r.id ? 20 : 0); for (const y of w) v += how === 'name' || own.some(z => z === y || people.includes(r.kind) && z.startsWith(y)) ? 10 : 3;
    if (nameKey(r.name) === name) v += 60; else if (starts && order[r.kind] > 4) v += 40; else if (how === 'named' && r.kind !== 'fact') v += 25; else if (how === 'named' && !starts) continue;
    scored.push({r, v});
  }
  const best = scored.sort((a, b) => b.v - a.v || a.r.name.length - b.r.name.length || a.r.n - b.r.n).slice(0, limit); await Promise.all(best.filter(b => b.r.fresh).map(async b => { b.r.links = await links(b.r.id); }));
  return best.map(({r}) => ({id: r.id, kind: r.kind, type: r.type ?? undefined, name: r.name, ...(r.main && r.main !== r.id && {joined_into: r.main}), ...(r.date && {date: r.date}), ...(r.state && {state: r.state}), links: r.links, src: r.src ?? undefined}));
}

// Making the file: every link is read once to count, every record once for its words.
async function whole(file) {
  for (const f of [file, file + '.stage']) if (existsSync(f)) rmSync(f);
  const at = new Date().toISOString(), parts = [...'0123456789abcdef'].flatMap(a => [...'048c'].map(b => a + b)), degree = new Map(), t = Date.now();
  const scan = (c, fields, take) => { let i = 0; const lane = async () => { while (i < parts.length) { const k = i++; for (let after = parts[k]; ;) { let q = col(c).orderBy(FieldPath.documentId()).select(...fields).limit(3000); q = after === parts[k] ? q.startAt(after) : q.startAfter(after); if (parts[k + 1]) q = q.endBefore(parts[k + 1]); const page = await q.get(); take(page.docs); if (page.size < 3000) break; after = page.docs.at(-1).id; } } }; return Promise.all(Array.from({length: +process.env.LANES || 12}, lane)); };
  await scan('edges', ['from', 'to'], docs => { for (const d of docs) for (const i of [d.get('from'), d.get('to')]) degree.set(i, (degree.get(i) || 0) + 1); }); console.log('links read', Math.round((Date.now() - t) / 1e3), 's');
  const stage = new DatabaseSync(file + '.stage'); stage.exec('PRAGMA journal_mode=OFF; PRAGMA synchronous=OFF; CREATE TABLE w(v REAL, links INTEGER, c TEXT)'); const keep = stage.prepare('INSERT INTO w VALUES(?,?,?)');
  let seen = 0; await scan('nodes', FIELDS, docs => { stage.exec('BEGIN'); for (const d of docs) { const c = cells(d.data()), l = degree.get(c.id) || 0; keep.run(-rank(c.kind, l, c.main, c.id), l, JSON.stringify(c)); seen++; } stage.exec('COMMIT'); }); console.log(seen, 'records read', Math.round((Date.now() - t) / 1e3), 's'); degree.clear();
  const x = use(file); let n = 0; x.d.exec('BEGIN'); for (const r of stage.prepare('SELECT links, c FROM w ORDER BY v').iterate()) { write(x, ++n, JSON.parse(r.c), r.links, 0); if (n % 50000 === 0) x.d.exec('COMMIT; BEGIN'); } x.d.exec('COMMIT');
  x.d.exec("CREATE UNIQUE INDEX i ON r(id); INSERT INTO every(every) VALUES('optimize'); INSERT INTO who(who) VALUES('optimize')"); for (const [k, v] of [['built', at], ['last', at], ['top', String(n)]]) x.note.run(k, v);
  stage.close(); rmSync(file + '.stage'); x.d.close(); console.log(n, 'records in the file', Math.round((Date.now() - t) / 1e3), 's');
}
if (process.argv[1] === new URL(import.meta.url).pathname) {
  const old = process.argv.includes('--full') ? null : await start().catch(e => (console.log(e.message), null)), changed = old && s.d.prepare('SELECT count(*) n FROM r WHERE fresh=1').get().n, file = FILE + '.new';
  if (old && Date.now() - Date.parse(old) < 6.5 * 864e5 && changed < 20000) { console.log('the index of', old, 'is still good,', changed, 'records changed'); process.exit(0); }
  await whole(file);
  const size = (await stat(file)).size; console.log({file, mb: Math.round(size / 1e6)});
  if (process.argv.includes('--commit')) { // sent in pieces, because the file is larger than one request may be
    const h = {...await token(), 'content-type': 'application/json'}, up = (await fetch(`https://storage.googleapis.com/upload/storage/v1/b/${BUCKET}/o?uploadType=resumable&name=${encodeURIComponent(`search/${new Date().toISOString().slice(0, 16).replace(/\D/g, '')}.db`)}`, {method: 'POST', headers: h, body: '{}'})).headers.get('location'), f = await open(file), piece = 64 * 2 ** 20;
    for (let i = 0; i < size; i += piece) { const b = Buffer.alloc(Math.min(piece, size - i)); await f.read(b, 0, b.length, i); const r = await fetch(up, {method: 'PUT', headers: {'content-range': `bytes ${i}-${i + b.length - 1}/${size}`}, body: b}); if (![200, 201, 308].includes(r.status)) throw Error('upload ' + r.status); }
    console.log('in the bucket');
  }
  process.exit(0);
}
