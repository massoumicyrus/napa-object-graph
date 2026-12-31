// Every question the graph answers. The web API, the MCP door and the site all call these functions and nothing else.
import {FieldPath} from '@google-cloud/firestore';
import {db, col} from './db.mjs';
import {key, words, nameKey, geohash, metres, schema} from './lib.mjs';
import * as index from './find.mjs';

const hideFields = ['nw', 'tw', 'dw', 'np', 'conflicts', 'earlier', 'corrects']; // the search index and the graph's own notes
const dollars = v => { const m = String(v ?? '').replace(/[$,\s]/g, ''); return /^-?\d+(\.\d+)?$/.test(m) ? +m : null; };
// Two papers print two amounts: the page shows both, each with its paper.
const amounts = n => { const all = [{amount: n.amount, source: n.src}, ...(n.conflicts || []).filter(c => c.field === 'amount').map(c => ({amount: c.value, source: c.src}))].filter(x => dollars(x.amount) !== null), seen = new Set(), out = all.filter(x => !seen.has(dollars(x.amount)) && seen.add(dollars(x.amount))); return out.length > 1 ? out : null; };
export const show = n => { const o = {...n}, two = amounts(n); if (two) o.amounts = two; for (const f of hideFields) delete o[f]; if (typeof o.props === 'string') try { o.props = JSON.parse(o.props); } catch {} return o; };
const brief = n => ({id: n.id, kind: n.kind, type: n.type, name: n.name, ...(n.joined_into && n.joined_into !== n.id && {joined_into: n.joined_into}), ...(n.date && {date: n.date}), ...(n.state && {state: n.state}), ...(n.lat !== undefined && {lat: n.lat, lon: n.lon})});
const sides = held => held ? [true, false] : [false]; // the public record stands last, so it wins over a waiting copy
const both = async (held, f) => { const all = (await Promise.all(sides(held).map(f))).flat(), last = new Map(all.map(x => [x.id, x])); return all.some(x => !x?.id) ? all : [...last.values()]; };
const rows = async q => (await q.get()).docs.map(d => d.data());
const known = new Map(), remember = (k, f) => { const hit = known.get(k); if (hit && hit.until > Date.now()) return hit.v; const v = f(); known.set(k, {v, until: Date.now() + 600e3}); v.catch(() => known.delete(k)); if (known.size > 50000) known.delete(known.keys().next().value); return v; }; // counts change slowly, so each is asked for once in ten minutes
const chunks = (a, n) => Array.from({length: Math.ceil(a.length / n)}, (_, i) => a.slice(i * n, i * n + n)), oneOf = (q, f, a) => a.length === 1 ? q.where(f, '==', a[0]) : q.where(f, 'in', a);
export class NotFound extends Error {}

export async function resolve(id, held) {
  for (let i = 0; i < 6; i++) {
    const k = key(id), [alias, ...nodes] = await db.getAll(col('aliases').doc(k), ...sides(held).map(h => col('nodes', h).doc(k)));
    const n = nodes.findLast(d => d.exists)?.data(); if (n && !(n.joined_into && n.name === n.id)) return n;
    if (n) { id = n.joined_into; continue; } // an old number without a name of its own opens the main record
    if (!alias.exists) { const row = await db.collection('rows').doc(k).get(); if (row.exists) return row.data(); break; } // a raw row of a workbook
    id = alias.data().id;
  }
  throw new NotFound('No record has the id ' + id);
}
// The record and the records joined to it as the same person or body. Each keeps its own page; the links of all of them show on every one.
const family = async (n, held) => { const up = [n]; for (let m = n; m.joined_into && up.length < 7;) { m = await resolve(m.joined_into, held).catch(() => null); if (!m || up.some(x => x.id === m.id)) break; up.push(m); } return [...new Set(up.flatMap(x => [x.id, ...(x.joined || []).map(j => j.id)]))].slice(0, 40); }; // a record joined into one that is itself joined shows the whole chain
// Links of one record or of a family, both directions. `after` is the cursor from the previous page.
export async function links(id, {limit = 200, after, relation, kinds, held} = {}) {
  const page = (h, end, i) => { let q = oneOf(col('edges', h), end, i); if (kinds) q = oneOf(q, end === 'from' ? 'tk' : 'fk', kinds); if (relation) q = q.where('relation', '==', relation); q = q.orderBy(FieldPath.documentId()); if (after) q = q.startAfter(after); return q.limit(limit + 1).get().then(s => s.docs.map(d => ({...d.data(), _k: d.id}))); };
  const all = (await Promise.all(chunks([].concat(id), Math.floor(30 / (kinds?.length || 1))).flatMap(i => sides(held).flatMap(h => [page(h, 'from', i), page(h, 'to', i)])))).flat().sort((a, b) => a._k < b._k ? -1 : a._k > b._k ? 1 : 0);
  const seen = new Set(), out = all.filter(e => !seen.has(e._k) && seen.add(e._k)), next = out.length > limit ? out[limit - 1]._k : null;
  return {links: out.slice(0, limit).map(({_k, ...e}) => e), next};
}
export async function object(id, {held} = {}) {
  const n = await resolve(id, held), ids = await family(n, held), kinds = Object.keys(schema.kinds), [twins, ...by] = await Promise.all([n.joined ? db.getAll(...n.joined.map(j => db.collection('joined').doc(key(j.id)))) : [], ...kinds.map(k => degree(ids, held, k))]);
  const old = id !== n.id && (await col('nodes').doc(key(id)).get()).data();
  return {object: {...show(n), ...(old && {opened_from: show(old)}), ...(twins.length && {joined_records: twins.filter(d => d.exists).map(d => show(d.data()))}), degree: by.reduce((a, b) => a + b, 0), links_by_kind: Object.fromEntries(kinds.map((k, i) => [k, by[i]]).filter(([, v]) => v))}};
}
// The record, everything linked to it, and other records filed under exactly the same name (listed apart, never merged).
export async function walk(id, {depth = 1, limit = 200, after, relation, kinds, held} = {}) {
  const root = await resolve(id, held), ids = await family(root, held), objects = {}, distances = Object.fromEntries(ids.map(i => [i, 0])), relationships = new Map(); let ring = [ids], next = null;
  for (let d = 1; d <= Math.min(depth, 3) && ring.length && Object.keys(objects).length < limit; d++) {
    const pages = await Promise.all(ring.slice(0, 40).map(i => links(i, {limit: d === 1 ? limit : 40, after: d === 1 ? after : undefined, relation, kinds, held})));
    if (d === 1) next = pages[0].next; ring = [];
    for (const p of pages) for (const e of p.links) {
      relationships.set(e.id, e);
      for (const [i, name, kind] of [[e.from, e.fn, e.fk], [e.to, e.tn, e.tk]]) if (distances[i] === undefined && Object.keys(objects).length < limit) { distances[i] = d; objects[i] = {id: i, kind, name}; ring.push(i); }
    }
  }
  const same_name = depth === 1 && !after && root.names?.length ? (await sameName(root, held)) : undefined;
  return {root: root.id, object: show(root), objects, relationships: [...relationships.values()], distances, returned: Object.keys(objects).length, depth, next, truncated: !!next, ...(same_name && {same_name})};
}
export async function sameName(n, held, limit = 100) {
  const found = await both(held, h => rows(col('nodes', h).where('names', 'array-contains-any', n.names.slice(0, 30)).limit(limit)));
  return {note: 'Filed under exactly the same name. Not confirmed to be the same person or body.', records: found.filter(x => x.id !== n.id).map(x => ({...brief(x), text: x.text?.slice(0, 300), src: x.src}))};
}
const slim = q => q.select('id', 'kind', 'type', 'name', 'names', 'nw', 'tw', 'date', 'state', 'src', 'joined_into', 'np');
export const degree = (id, held, kind) => remember(['links', id, !!held, kind].join('|'), async () => (await Promise.all(chunks([].concat(id), 30).flatMap(i => sides(held).flatMap(h => ['from', 'to'].map(async end => { let q = oneOf(col('edges', h), end, i); if (kind) q = q.where(end === 'from' ? 'tk' : 'fk', '==', kind); return (await q.count().get()).data().count; }))))).reduce((a, b) => a + b, 0));
// The two rarest words of a question decide which records are read, so a common word never crowds out the one that matters.
const common = (x, h) => remember('word|' + x + '|' + !!h, async () => (await Promise.all(['nw', 'tw', 'dw'].map(f => col('nodes', h).where(f, 'array-contains', x).limit(5000).count().get().catch(unbuilt({data: () => ({count: 0})}))))).reduce((a, c) => a + c.data().count, 0));
const rarest = async (w, h) => w.length < 3 ? w : (await Promise.all(w.map(async x => [x, await common(x, h)]))).sort((a, b) => a[1] - b[1] || b[0].length - a[0].length).slice(0, 2).map(x => x[0]);
// Words that stand further on in a long document. They are many, so they are read only for the documents that miss a word of the question.
const deep = async (x, h) => (await rows(slim(col('nodes', h).where('dw', 'array-contains', x)).limit(300)).catch(unbuilt([]))).map(n => ({...n, dw: new Set([x])})), unbuilt = none => e => { if (e.code !== 9) throw e; return none; }; // an index that is still being built finds nothing and stops nothing
async function further(list, w, held) {
  const miss = n => w.filter(x => !n.nw?.includes(x) && !n.tw?.includes(x) && !n.dw?.has(x)).length, long = list.filter(n => (n.dw || n.tw?.length > 80) && miss(n)).sort((a, b) => miss(a) - miss(b)).slice(0, 200); if (!long.length) return;
  for (const h of sides(held)) (await db.getAll(...long.map(n => col('nodes', h).doc(key(n.id))), {fieldMask: ['dw']})).forEach((d, i) => { const dw = d.get('dw'); if (dw) long[i].dw = new Set(dw); });
}
// The raw rows of the workbooks stand in a collection of their own, so that they never crowd out a record. They are searched on kind=row, or when little else is found.
async function rawRows(w, limit) {
  const near = [...w].sort((a, b) => b.length - a.length).slice(0, 2), found = await Promise.all(near.map(x => rows(db.collection('rows').where('tw', 'array-contains', x).select('id', 'kind', 'type', 'name', 'text', 'tw', 'src').limit(400))));
  return [...new Map(found.flat().map(n => [n.id, n])).values()].filter(n => w.every(x => n.tw.includes(x))).slice(0, limit).map(n => ({...brief(n), text: n.text?.slice(0, 500), src: n.src}));
}
export async function search(q, {kind, limit = 30, held, fresh} = {}) {
  const w = words(q, 8); if (!w.length) return {query: q, results: []};
  if (kind === 'row') return {query: q, results: await rawRows(w, limit)};
  if (!held && index.ready()) try { const results = await index.find(q, {kind, limit, fresh, links: id => degree(id)}), raw = !kind && results.length < 5 ? await rawRows(w, 10) : []; return {query: q, results, ...(raw.length && {raw_rows: raw})}; } catch (e) { console.error(JSON.stringify({severity: 'ERROR', message: 'search index: ' + e.stack})); }
  const name = nameKey(q), order = {person: 6, organization: 6, parcel: 5, request: 4, complaint: 4, event: 3, record: 2, fact: 1};
  const byStart = kind && !['person', 'organization'].includes(kind) ? [] : both(held, async h => (await Promise.all(w.map(x => rows(slim(col('nodes', h).where('np', 'array-contains', x.slice(0, 14))).limit(400)).catch(unbuilt([]))))).flat());
  const [list, people] = await Promise.all([both(held, async h => { const near = await rarest(w, h); return (await Promise.all([rows(slim(col('nodes', h).where('names', 'array-contains', name).where('kind', 'in', ['person', 'organization'])).limit(60)), rows(slim(col('nodes', h).where('names', 'array-contains', name)).limit(60)), ...near.flatMap(x => [rows(slim(col('nodes', h).where('nw', 'array-contains', x)).limit(300)), rows(slim(col('nodes', h).where('tw', 'array-contains', x)).limit(150)), deep(x, h)])])).flat(); }), byStart]);
  await further(list, w, held); const there = new Set(list.map(n => n.id)); list.push(...people.filter(p => !there.has(p.id)));
  const score = n => { const a = new Set(n.nw), t = new Set(n.tw), b = new Set(n.np); let s = (order[n.kind] || 0) - (n.joined_into && n.joined_into !== n.id ? 20 : 0); for (const x of w) s += a.has(x) || b.has(x.slice(0, 14)) ? 10 : t.has(x) ? 3 : n.dw?.has(x) ? 2 : -100; const own = words(n.name, 40); if (nameKey(n.name) === name) s += 60; else if (w.every(x => own.some(y => y.startsWith(x))) && order[n.kind] > 4) s += 40; else if (n.names?.includes(name) && n.kind !== 'fact') s += 25; return s; };
  const top = list.map(n => ({n, s: score(n)})).filter(x => x.s > 0 && (!kind || x.n.kind === kind)).sort((a, b) => b.s - a.s || a.n.name.length - b.n.name.length).slice(0, Math.max(limit, 60)); // of many with the same name, the ones with the most links come first
  await Promise.all(top.filter((x, i) => i < 8 || x.s === top[7].s || ['person', 'organization', 'parcel'].includes(x.n.kind)).map(async x => { x.links = await degree(x.n.id, held); x.s += Math.log2(x.links + 1) * 4; }));
  const raw = !kind && top.length < 5 ? await rawRows(w, 10) : [];
  return {query: q, results: top.sort((a, b) => b.s - a.s).slice(0, limit).map(({n, links}) => ({...brief(n), ...(links !== undefined && {links}), src: n.src})), ...(raw.length && {raw_rows: raw})};
}
// Who a person or body is connected to: one link away, or through one shared record.
export async function associates(id, {limit = 100, held} = {}) {
  const root = await resolve(id, held), mine = await family(root, held), people = ['person', 'organization'], shared = Object.keys(schema.kinds).filter(k => !people.includes(k)), first = (await Promise.all([links(mine, {limit: 5000, kinds: people, held}), links(mine, {limit: 200, kinds: shared, held})])).flatMap(x => x.links), out = new Map(), add = (i, name, kind, via) => { if (mine.includes(i) || !['person', 'organization'].includes(kind)) return; const a = out.get(i) || {id: i, name, kind, via: []}; if (a.via.length < 12) a.via.push(via); a.count = (a.count || 0) + 1; out.set(i, a); };
  const other = (e, me) => e.from === me ? [e.to, e.tn, e.tk] : [e.from, e.fn, e.fk], through = new Map();
  for (const e of first) { const [i, name, kind] = other(e, mine.includes(e.from) ? e.from : e.to); add(i, name, kind, {relation: e.relation, src: e.src}); if (!['person', 'organization'].includes(kind)) through.set(i, {name, relation: e.relation}); }
  await Promise.all([...through].slice(0, 200).map(async ([i, t]) => { const l = (await links(i, {limit: 30, held})); if (l.next) return; for (const e of l.links) { const [j, name, kind] = other(e, i); add(j, name, kind, {through: i, name: t.name, relations: [t.relation, e.relation]}); } }));
  return {root: brief(root), associates: [...out.values()].sort((a, b) => b.count - a.count).slice(0, limit)};
}
// The shortest chains of links between two records, up to `hops` links long.
export async function path(from, to, {hops = 4, held} = {}) {
  const [a, b] = await Promise.all([resolve(from, held), resolve(to, held)]), seen = [new Map([[a.id, null]]), new Map([[b.id, null]])], ring = [[a.id], [b.id]], label = new Map([[a.id, brief(a)], [b.id, brief(b)]]);
  for (let step = 0; step < hops; step++) {
    const s = ring[0].length <= ring[1].length ? 0 : 1, mine = seen[s], theirs = seen[1 - s], meet = [], next = [];
    await Promise.all(ring[s].slice(0, 150).map(async i => { for (const e of (await links(i, {limit: 150, held})).links) { const [j, n, k] = e.from === i ? [e.to, e.tn, e.tk] : [e.from, e.fn, e.fk]; if (mine.has(j)) continue; mine.set(j, {i, e}); label.set(j, {id: j, name: n, kind: k}); if (theirs.has(j)) meet.push(j); else next.push(j); } }));
    if (meet.length) return {from: a.id, to: b.id, chains: meet.slice(0, 10).map(m => { const half = side => { const o = []; let x = m, p; while ((p = seen[side].get(x))) { o.push({record: label.get(p.i), relation: p.e.relation, src: p.e.src}); x = p.i; } return o; }; return {start: half(0).reverse(), meeting: label.get(m), end: half(1)}; })};
    ring[s] = next; if (!next.length) break;
  }
  return {from: a.id, to: b.id, chains: []};
}
// Everything with a position inside a circle.
export async function radius(lat, lon, {meters = 1000, kinds = ['parcel', 'record', 'event'], limit = 1000, held} = {}) {
  meters = Math.min(meters, 5000); const size = [[5, 4900, 4900], [6, 1200, 610], [7, 152, 152]].find(([, w, h]) => meters > Math.min(w, h)) || [7, 152, 152], len = size[0], dLat = 180 / 2 ** Math.floor(len * 5 / 2), dLon = 360 / 2 ** Math.ceil(len * 5 / 2), r = meters / 111320, rLon = r / Math.cos(lat * Math.PI / 180), cells = new Set();
  for (let y = lat - r; y <= lat + r + dLat; y += dLat) for (let x = lon - rLon; x <= lon + rLon + dLon; x += dLon) cells.add(geohash(Math.min(y, lat + r), Math.min(x, lon + rLon), len));
  const found = await both(held, h => Promise.all([...cells].slice(0, 120).flatMap(c => kinds.map(k => rows(col('nodes', h).where('kind', '==', k).where('geohash', '>=', c).where('geohash', '<', c + '~').limit(limit))))).then(x => x.flat()));
  const near = found.map(n => ({...brief(n), meters: Math.round(metres(lat, lon, n.lat, n.lon))})).filter(n => n.meters <= meters).sort((a, b) => a.meters - b.meters);
  return {center: {lat, lon}, meters, total: near.length, truncated: near.length > limit, results: near.slice(0, limit)};
}
// Live state of every records request or complaint.
export async function states(kind, {state, agency, limit = 3000, held} = {}) {
  let list = await both(held, h => { let q = col('nodes', h).where('kind', '==', kind); if (state) q = q.where('state', '==', state); if (agency) q = q.where('agency', '==', agency); return rows(q.limit(limit)); });
  const today = Date.now(), counts = {};
  for (const n of list) { const late = Math.floor((today - Date.parse(n.due_date)) / 864e5); if (n.state === 'unanswered' && late > 0) { n.days_overdue = late; n.overdue = true; counts.overdue = (counts.overdue || 0) + 1; } else delete n.days_overdue; if (n.state) counts[n.state] = (counts[n.state] || 0) + 1; }
  return {kind, counts, results: list.filter(n => n.state).map(n => ({...show(n), props: undefined})).sort((a, b) => (b.days_overdue || 0) - (a.days_overdue || 0))};
}
export async function changes({since, limit = 100, held} = {}) {
  const list = await both(held, h => { let q = col('nodes', h).orderBy('at', 'desc'); if (since) q = q.where('at', '>', since); return rows(q.limit(limit)); });
  return {since: since || null, results: list.sort((a, b) => a.at < b.at ? 1 : -1).slice(0, limit).map(n => ({...brief(n), at: n.at, by: n.by, batch: n.batch, src: n.src}))};
}
// Counting every record takes seconds, so the count is kept in one document for all instances and counted again when it is ten minutes old, or at once on fresh=1.
export async function totals(fresh) {
  const kept = db.collection('newsroom').doc('totals'), last = !fresh && (await kept.get()).data(); if (last && Date.now() - Date.parse(last.counted) < 600e3) return last;
  const n = async q => (await q.count().get()).data().count, kinds = Object.keys(schema.kinds);
  const [links, awaiting, raw, ...by] = await Promise.all([n(col('edges')), n(col('nodes', true)), n(db.collection('rows')), ...kinds.map(k => n(col('nodes').where('kind', '==', k)))]);
  const now = {records: by.reduce((a, b) => a + b, 0), links, raw_rows: raw, awaiting_review: awaiting, by_kind: Object.fromEntries(kinds.map((k, i) => [k, by[i]])), counted: new Date().toISOString()};
  await kept.set(now); return now;
}
// What the newsroom's page shows. newsroom.mjs writes it every five minutes.
export async function newsroom() {
  const book = db.collection('newsroom'), [now, list, all] = await Promise.all([book.doc('now').get(), rows(book.orderBy('at', 'desc').limit(60)), totals()]);
  return {...now.data(), stories: list.filter(s => s.headline).map(({print, ...s}) => s), totals: all};
}
export const batches = async () => ({batches: await rows(db.collection('batches').orderBy('at', 'desc').limit(50))});
// Everything that was deleted, hidden, blacked out or cut short since the lock was put on (guard.mjs), newest first.
export const guard = async ({limit = 100, id} = {}) => ({note: 'Each of these was put back as soon as it happened.', results: await rows((id ? db.collection('guard').where('id', '==', id) : db.collection('guard').orderBy('at', 'desc')).limit(limit))});
