// The one write path. The sheet loader and the web API both use it, so every row meets the same rules.
// Rules: ids are matched exactly or through an explicit alias, never by name. A record already present is only filled in;
// a differing value is kept in `conflicts`. Links whose two ends do not exist are refused with a reason.
// A load that awaits review writes to held_nodes and held_edges only; the public never reads those until release.mjs moves them.
import {FieldValue} from '@google-cloud/firestore';
import {db, col} from './db.mjs';
import {key, edgeKey, finishNode, rowToRecords, apn, csv, schema} from './lib.mjs';

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const own = new Set(['src', 'locator', 'quote', 'date', 'evidence', 'by', 'batch', 'sheet_row', 'at', 'visibility', 'nw', 'tw', 'names', 'geohash', 'kind', 'type', 'id', 'conflicts', 'name', 'joined']);

// What `n` adds to the record `old`: empty fields are filled, a differing value goes to `conflicts`, a newer state replaces the older one.
function fill(old, n, batch) {
  const add = {}, clash = [], newer = ['request', 'complaint'].includes(n.kind) && String(n.as_of || '') > String(old.as_of || '');
  for (const [k, v] of Object.entries(n)) if (!own.has(k)) { if (old[k] === undefined || newer) { if (!same(old[k], v)) add[k] = v; } else if (!same(old[k], v)) clash.push({field: k, value: v, src: n.src, by: n.by, batch}); }
  for (const k of ['date', 'locator', 'quote']) if (old[k] === undefined && n[k] !== undefined) add[k] = n[k];
  if (old.name === old.id && n.name !== n.id) add.name = n.name; // a printed name replaces a bare id
  const names = [...new Set([...(old.names || []), ...(n.names || [])])]; if (names.length > (old.names || []).length) add.names = names;
  const fresher = clash.filter(c => !(old.conflicts || []).some(x => x.field === c.field && same(x.value, c.value)));
  if (fresher.length) add.conflicts = [...(old.conflicts || []), ...fresher].slice(-40);
  if (newer && old.state && add.state) add.states = [...(old.states || []), {state: old.state, as_of: old.as_of || null}];
  return add;
}

// A joined record's name is never lost: it replaces a name made up from body, date and item, and is otherwise one more name to search by. True when the main record was renamed.
const made = /^(.{5,80}, \d{4}-\d\d-\d\d, item |Napa public body, )/;
export function takeName(main, twin) {
  if (!twin.name || twin.name === twin.id || twin.name === main.name) return false;
  const better = made.test(main.name) && !made.test(twin.name); main.names = [...new Set([...(main.names || []), better ? main.name : twin.name])];
  if (better) main.name = twin.name; return better;
}
// The links that were already there print the new names of the records in `list`; `gone` holds links about to be removed.
export async function renameLinks(list, writer, gone = new Map()) {
  let n = 0; for (let i = 0; i < list.length; i += 30) { const part = new Map(list.slice(i, i + 30).map(m => [m.id, m.name.slice(0, 160)]));
    await Promise.all([false, true].flatMap(h => [['from', 'fn'], ['to', 'tn']].map(async ([end, shown]) => { for (const d of (await col('edges', h).where(end, 'in', [...part.keys()]).get()).docs) if (!gone.has(d.ref.path) && d.get(shown) !== part.get(d.get(end))) { n++; writer.update(d.ref, {[shown]: part.get(d.get(end))}).catch(() => {}); } }))); }
  return n;
}

export function loader({batch, at, commit, visibility, join: may}) {
  const hide = visibility === 'private';
  const known = new Map(); // id -> {id, kind, name, held, data} or null; ids are resolved through explicit aliases only
  // `full` reads the whole record, for records about to be written; the two ends of a link need only kind and name.
  async function lookup(ids, full) {
    ids = [...new Set(ids)].filter(i => { const n = known.get(i); return n === undefined || full && n && !n.to && !n.data; });
    const get = async (name, held, list) => (await Promise.all(Array.from({length: Math.ceil(list.length / 300)}, (_, i) => db.getAll(...list.slice(i * 300, i * 300 + 300).map(x => col(name, held).doc(key(x))), ...(full || name === 'aliases' ? [] : [{fieldMask: ['kind', 'name']}]))))).flat();
    const [al, pub, held] = await Promise.all([get('aliases', false, ids), get('nodes', false, ids), get('nodes', true, ids)]);
    const again = [];
    ids.forEach((id, i) => {
      const d = hide && held[i].exists ? held[i].data() : pub[i].exists ? pub[i].data() : held[i].exists ? held[i].data() : null;
      if (al[i].exists) { again.push(al[i].data().id); known.set(id, {to: al[i].data().id, live: pub[i].exists}); }
      else known.set(id, d && {id, kind: d.kind, name: d.name, held: !pub[i].exists, data: full ? d : undefined});
    });
    if (again.length) await lookup(again, full);
  }
  const find = id => { let n = known.get(id), i = 0; while (n?.to && i++ < 9) n = known.get(n.to); return n?.to ? null : n; };
  const real = id => { let n = known.get(id), i = 0; while (n?.to && i++ < 9) { id = n.to; n = known.get(id); } return id; };

  const count = {rows: 0, accepted: 0, already: 0, rejected: 0, nodes: 0, filled: 0, edges: 0, aliases: 0, failed: 0}, reasons = {};
  const writer = db.bulkWriter({throttling: {initialOpsPerSecond: 2000, maxOpsPerSecond: 8000}});
  writer.onWriteError(e => { if (e.code === 6) return false; if (e.failedAttempts < 6) return true; count.failed++; console.error(e.code, e.message.slice(0, 200)); return false; });
  const quiet = p => p.catch(() => {}), dirty = new Map();
  const put = (n, held) => dirty.set(n.id, {n, held, fresh: !!dirty.get(n.id)?.fresh});

  const says = e => key([e.src, e.locator, e.quote, e.note].map(x => x || '').join('|')).slice(0, 16);
  async function flush(rows) {
    const results = [], links = [], joins = [], more = [];
    const pick = f => rows.flatMap(r => r.recs.flatMap(f));
    await lookup(pick(x => x.nodes.map(n => n.id)), true);
    await lookup(pick(x => [...x.edges.flatMap(e => [e.from, e.to]), ...x.aliases.flatMap(a => [a.alias, a.id])]));
    const keys = [...new Set(pick(x => x.edges.map(e => edgeKey(e.from = real(e.from), e.relation, e.to = real(e.to)))))].filter(k => !known.has('edge:' + k));
    for (const h of [false, true]) for (let i = 0; i < keys.length; i += 3000) (await db.getAll(...keys.slice(i, i + 3000).map(k => col('edges', h).doc(k)), {fieldMask: ['src', 'locator', 'quote', 'note', 'also']})).forEach(d => d.exists && known.set('edge:' + d.id, {ref: d.ref, said: new Set([d.data(), ...(d.get('also') || [])].map(says))}));
    for (const {row, recs, reject} of rows) {
      const notes = []; let id = '', fresh = false;
      for (const r of recs) for (const n of r.nodes) {
        n.id = real(n.id); id ||= n.id;
        const old = find(n.id);
        if (!old || old.held && !hide && n.visibility !== 'private') { fresh = true; // a public load never opens a record that awaits review; it adds a public one beside it
          count.nodes++; const held = n.visibility === 'private'; put(n, held); dirty.get(n.id).fresh = true; known.set(n.id, {id: n.id, kind: n.kind, name: n.name, held, data: n}); continue; }
        const add = fill(old.data, n, batch);
        if (Object.keys(add).length) { fresh = true; count.filled++; const m = finishNode({...old.data, ...add, at, batch, batches: [...new Set([...(old.data.batches || [old.data.batch]), batch])].filter(Boolean)}); old.data = m; put(m, old.held || hide); }
      }
      for (const r of recs) for (const a of r.aliases) {
        const main = find(a.id), k = known.get(a.alias), live = k && (!k.to || k.live);
        if (!main) { notes.push('alias target not found: ' + a.id); continue; }
        if (main.id === a.alias) { notes.push('alias and record are the same: ' + a.alias); continue; }
        if (live && !may) { notes.push('both are live records, joined only by a load whose proof was checked: ' + a.alias); continue; }
        if (live && (main.held || k.held)) { notes.push('one of the two awaits review: ' + a.alias); continue; }
        id ||= a.alias; if (k?.to && !live) continue;
        fresh = true; count.aliases++; known.set(a.alias, {to: main.id}); if (live) joins.push(a); else if (commit) quiet(writer.create(col('aliases').doc(key(a.alias)), {...a, id: main.id}));
      }
      for (const r of recs) for (const e of r.edges) {
        if (e.from === e.to || e.if_known && !find(e.to)) continue;
        for (const end of [e.from, e.to]) { const a = !find(end) && (/^parcel:\d{3}-\d{3}-\d{3}$/.test(end) ? {kind: 'parcel', type: 'parcel', apn: apn(end), name: apn(end)} : /^https?:\/\/\S/.test(end) && {kind: 'record', type: 'document', name: end, url: end.replace(/ /g, '%20')}); if (a) { const p = finishNode({id: end, ...a, src: e.src, by: e.by, batch, at, visibility}); count.nodes++; put(p, hide); dirty.get(end).fresh = true; known.set(end, {id: end, kind: a.kind, name: a.name, held: hide, data: p}); } }
        const f = find(e.from), t = find(e.to);
        if (!f || !t) { notes.push('link target not found: ' + (f ? e.to : e.from)); continue; }
        const k = edgeKey(e.from, e.relation, e.to), hidden = f.held || t.held || hide && e.visibility !== 'public';
        id ||= 'edge:' + k; const there = known.get('edge:' + k), {src, locator, quote, note, by, date} = e;
        if (there) { // the same link from another place in the sources: its words are added to the link
          if (!e.if_known && (quote || note) && !there.said.has(says(e)) && there.said.size < 200) { there.said.add(says(e)); fresh = true; count.filled++; more.push([there.ref, Object.fromEntries(Object.entries({src, locator, quote, note, by, date, batch}).filter(([, v]) => v))]); }
          continue; }
        known.set('edge:' + k, {ref: col('edges', hidden).doc(k), said: new Set([says(e)])});
        fresh = true; count.edges++; const {visibility: _, if_known, ...body} = e;
        links.push([col('edges', hidden).doc(k), {id: 'edge:' + k, ...body, fn: f.name?.slice(0, 160), fk: f.kind, tn: t.name?.slice(0, 160), tk: t.kind}]);
      }
      const why = reject || (!id && (notes[0] || 'nothing to load')), status = why ? 'rejected' : 'accepted';
      count[status]++; if (!why && !fresh) count.already++;
      if (why) reasons[why.replace(/[:"].*/s, '')] = (reasons[why.replace(/[:"].*/s, '')] || 0) + 1;
      results.push({row, status, graph_id: id, reason: why || notes.join(' | ').slice(0, 500)});
    }
    if (commit) {
      for (const {n, held, fresh} of dirty.values()) quiet(fresh ? writer.create(col('nodes', held).doc(key(n.id)), n) : writer.set(col('nodes', held).doc(key(n.id)), n));
      for (const [ref, e] of links) quiet(writer.create(ref, e));
      await writer.flush(); for (const [ref, x] of more) quiet(writer.update(ref, {also: FieldValue.arrayUnion(x)})); if (more.length) await writer.flush();
      if (joins.length) await joinTwins(joins);
    }
    dirty.clear(); if (known.size > 1.5e6) known.clear();
    return results;
  }
  // Two records proven to be the same become one: the links of the second move to the first, and its own record is kept in `joined`.
  // New copies are written before old ones are removed, so a run that stops halfway can be repeated.
  async function joinTwins(joins) {
    const twins = (await db.getAll(...joins.map(a => col('nodes').doc(key(a.alias))))).map(d => d.data()), ids = [...new Set(joins.map(a => real(a.alias)))];
    const mains = new Map((await db.getAll(...ids.map(i => col('nodes').doc(key(i))))).map(d => [d.data().id, d.data()])), old = new Map(), moved = new Map(), between = {}, renamed = new Set();
    joins.forEach((a, i) => { const m = mains.get(real(a.alias)); if (m && twins[i] && takeName(m, twins[i])) renamed.add(m.id); });
    for (let i = 0; i < joins.length; i += 30) for (const s of await Promise.all([false, true].flatMap(h => ['from', 'to'].map(end => col('edges', h).where(end, 'in', joins.slice(i, i + 30).map(a => a.alias)).get())))) for (const d of s.docs) old.set(d.ref.path, d);
    for (const d of old.values()) {
      const e = d.data(), from = real(e.from), to = real(e.to); if (from === to) { (between[from] ||= []).push(e); continue; }
      const k = edgeKey(from, e.relation, to), ref = d.ref.parent.doc(k), f = mains.get(from), t = mains.get(to), also = {src: e.src, by: e.by, locator: e.locator || null, batch: e.batch};
      if (moved.has(ref.path)) { moved.get(ref.path).also.push(also); continue; }
      moved.set(ref.path, {ref, also: [also], e: {...e, id: 'edge:' + k, from, to, ...(from !== e.from && {from_as: e.from}), ...(to !== e.to && {to_as: e.to}), ...(f && {fn: f.name.slice(0, 160), fk: f.kind}), ...(t && {tn: t.name.slice(0, 160), tk: t.kind})}});
    }
    const list = [...moved.values()]; for (let i = 0; i < list.length; i += 300) (await db.getAll(...list.slice(i, i + 300).map(x => x.ref))).forEach((d, j) => { const {ref, e, also} = list[i + j]; quiet(d.exists ? writer.update(ref, {also: FieldValue.arrayUnion(...also)}) : writer.create(ref, also[1] ? {...e, also: also.slice(1)} : e)); });
    joins.forEach((a, i) => {
      const id = real(a.alias), main = mains.get(id), twin = twins[i]; if (!twin) return;
      quiet(writer.set(db.collection('joined').doc(key(a.alias)), {...twin, joined_to: id, ...(between[id] && {links: between[id]})}));
      mains.set(id, finishNode({...main, ...fill(main, twin, batch), at, joined: [...(main.joined || []), ...(twin.joined || []), {id: a.alias, basis: a.basis, src: a.src, by: a.by}].filter((x, n, all) => all.findIndex(y => y.id === x.id) === n)}));
    });
    await writer.flush(); await renameLinks([...renamed].map(i => mains.get(i)), writer, old); await writer.flush();
    joins.forEach(a => quiet(writer.set(col('aliases').doc(key(a.alias)), {...a, id: real(a.alias)}))); for (const m of mains.values()) if (!known.get(m.id)?.to) quiet(writer.set(col('nodes').doc(key(m.id)), m));
    await writer.flush();
    joins.forEach(a => quiet(writer.delete(col('nodes').doc(key(a.alias))))); for (const d of old.values()) quiet(writer.delete(d.ref));
    await writer.flush(); for (const m of mains.values()) known.delete(m.id); count.joined = (count.joined || 0) + joins.length; count.links_moved = (count.links_moved || 0) + moved.size;
  }
  const started = Date.now();
  async function finish(extra = {}) {
    if (commit) await writer.close();
    const seconds = (Date.now() - started) / 1000, writes = count.nodes + count.filled + count.edges + count.aliases;
    const report = {batch, at, committed: !!commit, visibility, ...extra, ...count, reasons, seconds: +seconds.toFixed(1), rows_per_minute: Math.round(count.rows / seconds * 60), usd: +(writes * 0.99e-6 + count.rows * 3 * 0.33e-6).toFixed(4)};
    if (commit) await db.collection('batches').doc(batch).set(report);
    return report;
  }
  return {flush, finish, count};
}
// Rows sent straight to the graph by a worker: {tab, author, session, rows: [...]}. They wait for review like every load.
export async function addRows({tab, author, session, rows}) {
  if (!Array.isArray(rows) || !rows.length || rows.length > 5000) throw Object.assign(new Error('send 1 to 5000 rows'), {status: 400});
  if (!author || !session) throw Object.assign(new Error('author and session are required'), {status: 400});
  const at = new Date().toISOString(), batch = `rows-${at.replace(/\D/g, '')}`, l = loader({batch, at, commit: true, visibility: 'private'});
  l.count.rows = rows.length;
  const results = await l.flush(rows.map((r, i) => { const x = rowToRecords(r.record_type || tab, r, {author, session, batch, at, row: i + 1, visibility: 'private'}); return {row: i + 1, recs: x.reject ? [] : [x], reject: x.reject}; }));
  return {report: await l.finish({by: author + '/' + session, refused: results.filter(x => x.status === 'rejected').slice(0, 100)}), results};
}
// The agents write rows in one shared Google Sheet, one tab for each record type. Each call loads what was added since the last one.
// `source` reads the sheet: tabs() gives its tab names, rows(tab, from) gives up to 2,000 [row number, row] pairs from that row on.
let running;
export const intake = (source = byLink(process.env.INTAKE_SHEET)) => running ||= takeIn(source).finally(() => running = null);
function byLink(sheet) {
  const gid = {}, get = async p => { const r = await fetch(`https://docs.google.com/spreadsheets/d/${sheet}/${p}`); if (!r.ok) throw Object.assign(new Error(r.status === 401 ? 'This sheet is not open to anyone with the link, so its rows are taken in on the hourly run instead.' : `Google Sheets answered ${r.status} for ${p}`), {status: 502}); return r.text(); };
  return {
    async tabs() { return [...(await get('htmlview')).matchAll(/name: "([a-z]+)".*?gid=(\d+)/g)].map(([, t, g]) => (gid[t] = g, t)); },
    async rows(tab, from) {
      const [head, body] = await Promise.all(['1:1', `${from - 1}:${from + 1999}`].map(r => get(`export?format=csv&gid=${gid[tab]}&range=${r}`))), found = [];
      let row = from - 1; for await (const r of csv([head.trimEnd() + '\n' + body])) { if (row >= from && Object.values(r).some(Boolean)) found.push([row, r]); row++; } // the row before is read too: Google answers a range that starts past the end with the whole sheet
      return found;
    }};
}
async function takeIn(source) {
  const named = await source.tabs(), out = {}; let any = 0;
  for (const tab of Object.keys(schema.tabs).filter(t => named.includes(t))) for (let more = true; more;) { // one tab to its end before the next, so links find what they name
    const cursor = db.collection('intake').doc(tab), {next: from = 2, waiting = '[]'} = (await cursor.get()).data() || {}, rows = await source.rows(tab, from), sum = out[tab] ||= {next_row: from, loaded: 0, already_there: 0, waiting: 0, rejected: []};
    any += rows.length; more = rows.length > 1900;
    const found = [...(any ? JSON.parse(waiting) : []), ...rows]; // a row that names a record not handed in yet is tried again when new rows arrive
    if (!found.length) break;
    const at = new Date().toISOString(), batch = `sheet-${tab}-${at.replace(/\D/g, '')}`, l = loader({batch, at, commit: true, visibility: 'public'}), next = rows.length ? rows.at(-1)[0] + 1 : from; l.count.rows = found.length;
    const results = await l.flush(found.map(([row, r]) => { const x = rowToRecords(tab, r, {author: r.author || 'unnamed', session: r.session, batch, at, row, visibility: 'public'}); return {row, recs: x.reject ? [] : [x], reject: x.reject}; }));
    const rejected = results.filter(x => x.status === 'rejected').map(({row, reason}) => ({row, reason})), report = await l.finish({by: 'sheet/' + tab, refused: rejected.slice(0, 1000)});
    const late = new Set(results.filter(x => / not found/.test(x.reason)).map(x => x.row)), again = found.filter(([row]) => late.has(row)).slice(-600);
    await cursor.set({next, at, waiting: JSON.stringify(again)});
    Object.assign(sum, {next_row: next, loaded: sum.loaded + report.accepted, already_there: sum.already_there + report.already, waiting: again.length, rejected: [...sum.rejected.filter(x => !found.some(([row]) => row === x.row)), ...rejected]});
  }
  return out;
}
