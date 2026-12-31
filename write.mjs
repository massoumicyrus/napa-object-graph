// The one write path. The sheet loader and the web API both use it, so every row meets the same rules.
// Rules: ids are matched exactly or through an explicit alias, never by name. A record already present is only filled in;
// a row that says `corrects` replaces the value. A link to a record that is not there yet makes that record.
// Everything is public. No model, flag or column can hide a record. The one exception is the owner's: a complaint in state "draft" stands in held_nodes until it is filed.
import {FieldValue} from '@google-cloud/firestore';
import {db, col} from './db.mjs';
import {key, edgeKey, finishNode, leftOut, nameKey, rowToRecords, apn, csv, schema} from './lib.mjs';

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const own = new Set(['src', 'locator', 'quote', 'date', 'evidence', 'by', 'batch', 'sheet_row', 'at', 'visibility', 'nw', 'tw', 'dw', 'names', 'geohash', 'kind', 'type', 'id', 'conflicts', 'name', 'joined', 'main', 'also', 'rows']);

const unsaid = (rows, old) => (rows || []).map(({row, ...cells}) => ({row, ...leftOut(cells, [old])})).filter(r => Object.keys(r).length > 1); // the cells of a sheet row that the record does not say yet
// What `n` adds to the record `old`: empty fields are filled, a differing value goes to `conflicts`, a newer state replaces the older one.
export function fill(old, n, batch) {
  const add = {}, clash = [], newer = ['request', 'complaint'].includes(n.kind) && String(n.as_of || '') > String(old.as_of || '');
  for (const [k, v] of Object.entries(n)) if (!own.has(k)) { if (old[k] === undefined || newer) { if (!same(old[k], v)) add[k] = v; } else if (!same(old[k], v) && n.corrects) { if (k !== 'corrects') add[k] = v; } else if (!same(old[k], v)) clash.push({field: k, value: v, src: n.src, by: n.by, batch}); }
  for (const k of ['date', 'locator', 'quote']) if (n[k] !== undefined && (old[k] === undefined || n.corrects)) add[k] = n[k];
  if (old.name === old.id && n.name !== n.id || n.corrects && n.name && n.name !== n.id && n.name !== old.name) add.name = n.name; // a printed name replaces a bare id
  const rows = unsaid(n.rows, old); if (rows.length) add.rows = [...[].concat(old.rows ?? []), ...rows];
  const say = ['name', 'src', 'locator', 'quote', 'date', 'evidence'].filter(k => n[k] !== undefined && n[k] !== n.id); // a further source of the same record, with the name it uses
  if (n.main && ![old, ...(old.also || [])].some(x => say.every(k => same(x[k], n[k]) || k === 'name' && (x === old ? false : x[k] === undefined && same(old[k], n[k]))))) add.also = [...(old.also || []), {...Object.fromEntries(say.filter(k => k !== 'name' || n.name !== old.name).map(k => [k, n[k]])), by: n.by, batch}];
  const names = [...new Set([...(old.names || []), ...(n.names || []), ...(n.main && n.name !== n.id && n.name !== (add.name || old.name) ? [nameKey(n.name)] : [])])]; if (names.length > (old.names || []).length) add.names = names;
  const fresher = clash.filter(c => !(old.conflicts || []).some(x => x.field === c.field && same(x.value, c.value)));
  if (fresher.length) add.conflicts = [...(old.conflicts || []), ...fresher];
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
// A record that a link names before its own row has come in
const coming = id => { const [, p, rest] = id.match(/^([a-z_]+):([^\s:]*[a-z][^\s:]*)$/) || [], k = p && Object.keys(schema.kinds).find(k => k === p || schema.legacy_types[k]?.includes(p)); return k && !/^none\b/.test(rest) && {kind: k, type: p, name: rest.split('-').map(w => w[0]?.toUpperCase() + w.slice(1)).join(' ')}; };
const draft = n => n.kind === 'complaint' && n.state === 'draft';
export function loader({batch, at, commit, join: may}) {
  const known = new Map(); // id -> {id, kind, name, held, data} or null; ids are resolved through explicit aliases only
  // `full` reads the whole record, for records about to be written; the two ends of a link need only kind and name.
  async function lookup(ids, full) {
    ids = [...new Set(full ? [...ids, ...ids.map(real)] : ids)].filter(i => { const n = known.get(i); return n === undefined || full && n && !n.to && !n.data; });
    const get = async (name, held, list) => (await Promise.all(Array.from({length: Math.ceil(list.length / 300)}, (_, i) => db.getAll(...list.slice(i * 300, i * 300 + 300).map(x => col(name, held).doc(key(x))), ...(full || name === 'aliases' ? [] : [{fieldMask: ['kind', 'name']}]))))).flat();
    const [al, pub, held] = await Promise.all([get('aliases', false, ids), get('nodes', false, ids), get('nodes', true, ids)]);
    const again = [];
    ids.forEach((id, i) => {
      const d = pub[i].exists ? pub[i].data() : held[i].exists ? held[i].data() : null;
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

  const says = e => key([e.src, e.locator, e.quote, e.note, e.date, e.amount].map(x => x ?? '').join('|')).slice(0, 16);
  async function flush(rows) {
    const results = [], links = [], joins = [], more = [];
    const pick = f => rows.flatMap(r => r.recs.flatMap(f));
    await lookup(pick(x => x.nodes.map(n => n.id)), true);
    await lookup(pick(x => [...x.edges.flatMap(e => [e.from, e.to]), ...x.aliases.flatMap(a => [a.alias, a.id])]));
    // A company written with another prefix (organization:x, org:x, company:x, llc:x, business:x) is the record that exists.
    const firm = i => (i.match(/^(?:organization|org|company|llc|business):(.+)$/) || [])[1], lost = [...new Set(pick(x => x.edges.flatMap(e => [e.from, e.to])))].filter(i => firm(i) && !find(i)), others = i => ['organization', 'org', 'company', 'llc', 'business'].map(p => p + ':' + firm(i));
    await lookup(lost.flatMap(others)); for (const i of lost) { const hit = others(i).find(find); if (hit) known.set(i, {to: hit}); } await lookup(pick(x => x.nodes.map(n => n.id)), true);
    const keys = [...new Set(pick(x => x.edges.map(e => edgeKey(e.from = real(e.from), e.relation, e.to = real(e.to)))))].filter(k => !known.has('edge:' + k));
    for (const h of [false, true]) for (let i = 0; i < keys.length; i += 3000) (await db.getAll(...keys.slice(i, i + 3000).map(k => col('edges', h).doc(k)))).forEach(d => d.exists && known.set('edge:' + d.id, {ref: d.ref, said: new Set([d.data(), ...(d.get('also') || [])].map(says)), data: d.data()}));
    for (const {row, recs, reject, cells} of rows) {
      const notes = []; let id = '', fresh = false;
      for (const r of recs) for (const n of r.nodes) {
        n.id = real(n.id); id ||= n.id; n.visibility = draft(n) ? 'private' : 'public';
        const old = find(n.id);
        if (!old || old.held && n.visibility !== 'private') { fresh = true; // a public load never opens a record that awaits review; it adds a public one beside it
          count.nodes++; delete n.main; const held = n.visibility === 'private'; put(n, held); dirty.get(n.id).fresh = true; known.set(n.id, {id: n.id, kind: n.kind, name: n.name, held, data: n}); continue; }
        const add = fill(old.data, n, batch);
        if (Object.keys(add).length) { fresh = true; count.filled++; const m = finishNode({...old.data, ...add, at, batch, batches: [...new Set([...(old.data.batches || [old.data.batch]), batch])].filter(Boolean)}); old.data = m; put(m, old.held); }
      }
      for (const r of recs) for (const a of r.aliases) {
        const main = find(a.id); let k = known.get(a.alias);
        if (!main) { notes.push('alias target not found: ' + a.id); continue; }
        if (k?.to && k.live) { const top = real(a.alias); if (top === main.id) { id ||= a.alias; continue; } a.named = a.alias; a.alias = top; k = known.get(top); } // a record already joined elsewhere is not pointed away from there: its main record is joined instead
        const live = k && (!k.to || k.live);
        if (main.id === a.alias) { notes.push('alias and record are the same: ' + a.alias); continue; }
        if (live && !may) { notes.push('both are live records, joined only by a load whose proof was checked: ' + a.alias); continue; }
        if (live && (main.held || k.held)) { notes.push('one of the two awaits review: ' + a.alias); continue; }
        id ||= a.alias; if (k?.to && !live) continue;
        fresh = true; count.aliases++; known.set(a.alias, {to: main.id}); if (live) joins.push(a); else if (commit) quiet(writer.create(col('aliases').doc(key(a.alias)), {...a, id: main.id}));
      }
      for (const r of recs) for (const e of r.edges) {
        if (e.from === e.to || e.if_known && !find(e.to)) continue;
        for (const end of [e.from, e.to]) { const a = !find(end) && (/^parcel:\d{3}-\d{3}-\d{3}$/.test(end) ? {kind: 'parcel', type: 'parcel', apn: apn(end), name: apn(end)} : /^https?:\/\/\S/.test(end) && {kind: 'record', type: 'document', name: end, url: end.replace(/ /g, '%20')} || coming(end)); if (a) { const p = finishNode({id: end, ...a, src: e.src, by: e.by, batch, at}); count.nodes++; put(p, false); dirty.get(end).fresh = true; known.set(end, {id: end, kind: a.kind, name: a.name, held: false, data: p}); } }
        const f = find(e.from), t = find(e.to);
        if (!f || !t) { notes.push('link target not found: ' + (f ? e.to : e.from)); continue; }
        const k = edgeKey(e.from, e.relation, e.to), hidden = f.held || t.held;
        id ||= 'edge:' + k; const there = known.get('edge:' + k), {from, to, relation, visibility, if_known, sheet_row, at: _, rows: kept, ...said} = e;
        if (there) { // the same link from another place in the sources: what that place says, its amount and date too, is added to the link
          const add = {}; if (!if_known && !there.said.has(says(e))) { there.said.add(says(e)); add.also = FieldValue.arrayUnion(said); } const left = unsaid(kept, there.data); if (left.length) { add.rows = FieldValue.arrayUnion(...left); there.data = {...there.data, rows: [...(there.data.rows || []), ...left]}; }
          if (Object.keys(add).length) { fresh = true; count.filled++; more.push([there.ref, add]); } continue; }
        known.set('edge:' + k, {ref: col('edges', hidden).doc(k), said: new Set([says(e)]), data: e});
        fresh = true; count.edges++;
        links.push([col('edges', hidden).doc(k), {id: 'edge:' + k, from, relation, to, ...said, sheet_row, at, ...(kept && {rows: kept}), fn: f.name?.slice(0, 160), fk: f.kind, tn: t.name?.slice(0, 160), tk: t.kind}]);
      }
      const why = reject || (!id && (notes[0] || 'nothing to load')), status = why ? 'rejected' : 'accepted';
      count[status]++; if (!why && !fresh) count.already++;
      if (why) reasons[why.replace(/[:"].*/s, '')] = (reasons[why.replace(/[:"].*/s, '')] || 0) + 1;
      results.push({row, status, graph_id: id, reason: why || notes.join(' | ').slice(0, 500)}); if (why && cells && commit) quiet(writer.set(db.collection('rows').doc(key(`refused:${batch}:${row}`)), {id: `refused:${batch}:${row}`, kind: 'record', type: 'refused_row', refused: why, batch, at, visibility: 'public', cells})); // a refused row stays in the graph as it is printed
    }
    if (commit) { const now = new Date().toISOString(); for (const {n} of dirty.values()) n.at = now; for (const [, e] of links) e.at = now; // the moment it is written, by which the search index finds it
      for (const {n, held, fresh} of dirty.values()) quiet(fresh ? writer.create(col('nodes', held).doc(key(n.id)), n) : writer.set(col('nodes', held).doc(key(n.id)), n));
      for (const [ref, e] of links) quiet(writer.create(ref, e));
      await writer.flush(); for (const [ref, add] of more) quiet(writer.update(ref, add)); if (more.length) await writer.flush();
      if (joins.length) await joinTwins(joins);
    }
    dirty.clear(); if (known.size > 1.5e6) known.clear();
    return results;
  }
  // Two records proven to be the same stay two records, each with its own page, words and links. The main one lists the other in `joined` and learns what it adds, the other says `joined_into`, a `same_as` link connects them, and the reader shows the links of both on either page.
  async function joinTwins(joins) {
    const ids = [...new Set(joins.flatMap(a => [a.alias, real(a.alias)]))], docs = new Map((await db.getAll(...ids.map(i => col('nodes').doc(key(i))))).filter(d => d.exists).map(d => [d.get('id'), d.data()])), changed = new Set();
    for (const a of joins) { const id = real(a.alias), main = docs.get(id), twin = docs.get(a.alias); if (!main || !twin) continue;
      takeName(main, twin); const add = fill(main, twin, batch); delete add.joined_into; Object.assign(main, add, {joined: [...(main.joined || []), ...(twin.joined || []), {id: a.alias, basis: a.basis, src: a.src, by: a.by}].filter((x, n, all) => all.findIndex(y => y.id === x.id) === n)}); twin.joined_into = id;
      const k = edgeKey(a.alias, 'same_as', id); changed.add(main).add(twin); quiet(writer.set(col('aliases').doc(key(a.alias)), {...a, id})); quiet(writer.create(col('edges').doc(k), {id: 'edge:' + k, from: a.alias, relation: 'same_as', to: id, src: a.src, locator: a.locator, quote: a.quote || a.basis, evidence: a.evidence, by: a.by, batch, at, fn: twin.name.slice(0, 160), fk: twin.kind, tn: main.name.slice(0, 160), tk: main.kind})); count.joined = (count.joined || 0) + 1; }
    for (const n of changed) { known.delete(n.id); quiet(writer.set(col('nodes').doc(key(n.id)), finishNode({...n, at: new Date().toISOString()}))); } await writer.flush();
  }
  const started = Date.now();
  async function finish(extra = {}) {
    if (commit) await writer.close();
    const seconds = (Date.now() - started) / 1000, writes = count.nodes + count.filled + count.edges + count.aliases;
    const report = {batch, at, committed: !!commit, ...extra, ...count, reasons, seconds: +seconds.toFixed(1), rows_per_minute: Math.round(count.rows / seconds * 60), usd: +(writes * 0.99e-6 + count.rows * 3 * 0.33e-6).toFixed(4)};
    if (commit) await db.collection('batches').doc(batch).set(report);
    return report;
  }
  return {flush, finish, count};
}
// Rows sent straight to the graph by a worker: {tab, author, session, rows: [...]}. They are public at once, like every load.
export async function addRows({tab, author, session, rows}) {
  if (!Array.isArray(rows) || !rows.length || rows.length > 5000) throw Object.assign(new Error('send 1 to 5000 rows'), {status: 400});
  if (!author || !session) throw Object.assign(new Error('author and session are required'), {status: 400});
  const at = new Date().toISOString(), batch = `rows-${at.replace(/\D/g, '')}`, l = loader({batch, at, commit: true});
  l.count.rows = rows.length;
  const results = await l.flush(rows.map((r, i) => { const x = rowToRecords(r.record_type || tab, r, {author, session, batch, at, row: i + 1, direct: true}); return {row: i + 1, recs: x.reject ? [] : [x], reject: x.reject}; }));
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
    const at = new Date().toISOString(), batch = `sheet-${tab}-${at.replace(/\D/g, '')}`, l = loader({batch, at, commit: true}), next = rows.length ? rows.at(-1)[0] + 1 : from; l.count.rows = found.length;
    const results = await l.flush(found.map(([row, r]) => { const x = rowToRecords(tab, r, {author: r.author || 'unnamed', session: r.session, batch, at, row}); return {row, recs: x.reject ? [] : [x], reject: x.reject}; }));
    const rejected = results.filter(x => x.status === 'rejected').map(({row, reason}) => ({row, reason})), report = await l.finish({by: 'sheet/' + tab, refused: rejected.slice(0, 1000)});
    const late = new Set(results.filter(x => / not found/.test(x.reason)).map(x => x.row)), again = found.filter(([row]) => late.has(row)).slice(-600);
    await cursor.set({next, at, waiting: JSON.stringify(again)});
    Object.assign(sum, {next_row: next, loaded: sum.loaded + report.accepted, already_there: sum.already_there + report.already, waiting: again.length, rejected: [...sum.rejected.filter(x => !found.some(([row]) => row === x.row)), ...rejected]});
  }
  return out;
}

// Tips from the public. They wait here, outside the graph, until a model has checked them: what holds goes in as rows, and the tip is marked with what became of it.
const bad = m => Object.assign(new Error(m), {status: 400});
export async function tip({text, link, contact} = {}) {
  const t = {text: String(text || '').trim(), link: String(link || '').trim(), contact: String(contact || '').trim()}; if (!t.text && !t.link) throw bad('Write what you know, or give a link.'); if (t.text.length > 20000 || t.link.length > 2000 || t.contact.length > 500) throw bad('This is too long for one tip. Send it in parts.');
  await db.collection('tips').add({...t, at: new Date().toISOString(), state: 'waiting'}); return {received: true};
}
export const tips = async () => ({results: (await db.collection('tips').orderBy('at', 'desc').limit(200).get()).docs.map(d => ({id: d.id, ...d.data()}))});
export async function tipDone({id, state, by, records} = {}) { if (!id || !state || !by) throw bad('A checked tip needs id, state and by.'); await db.collection('tips').doc(String(id)).update({state, by, records: records || [], checked: new Date().toISOString()}); return {ok: true}; }
