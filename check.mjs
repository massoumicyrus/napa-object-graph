// Checks the rules every row passes through. Run before every deploy: npm run check. With BASE set it also checks the live service.
import assert from 'node:assert/strict';
import {readdirSync} from 'node:fs';
import {rowToRecords, nameKey, apn, geohash, metres, edgeKey, schema, finishNode, label} from './lib.mjs';
const ctx = {author: 'a', session: 's', batch: 'b', at: '2026-12-30T00:00:00Z'};
assert.equal(nameKey('Gregory, Ryan M. (Supervisor)'), 'ryan gregory');
assert.equal(nameKey('4300 Atlas Peak, LLC'), '4300 atlas peak llc');
assert.equal(apn('032-160-086-000'), '032-160-086'); assert.equal(apn('12345'), null);
assert.equal(geohash(57.64911, 10.40744), 'u4pruydqq'); assert.ok(Math.abs(metres(38.3, -122.3, 38.31, -122.3) - 1112) < 3);
// A row goes in whatever it leaves out, and any beginning of a name finds the person.
for (const [tab, row] of [['person', {name: 'Alfredo R. Pedroza'}], ['fact', {text: 'x'}], ['record', {url: 'https://a.org'}], ['parcel', {name: 'Old barn'}], ['request', {agency: 'Napa'}], ['complaint', {subject: 'x'}], ['event', {title: 'Vote'}], ['letter', {title: 'x'}]]) { const r = rowToRecords(tab, row, ctx); assert.ok(!r.reject && r.nodes[0].name, tab + ' ' + r.reject); }
for (const w of ['alf', 'alfredo', 'pedro', 'pedroza']) assert.ok(rowToRecords('person', {name: 'Alfredo R. Pedroza'}, ctx).nodes[0].np.includes(w), w);
// A row that corrects a value replaces it.
const {fill} = await import('./write.mjs'); assert.equal(fill({id: 'x', kind: 'fact', amount: 5}, {id: 'x', kind: 'fact', amount: 6, corrects: 'yes'}, 'b').amount, 6); assert.equal(fill({id: 'x', kind: 'fact', amount: 5}, {id: 'x', kind: 'fact', amount: 6}, 'b').amount, undefined);
const f = rowToRecords('fact', {text: 'x', quote: 'q', source: 'y', about: 'parcel:049-250-009', author: 'muse'}, ctx);
assert.deepEqual(f, rowToRecords('fact', {text: 'x', quote: 'q', source: 'y', about: 'parcel:049-250-009', author: 'muse'}, ctx));
assert.equal(f.edges[0].to, 'parcel:049-250-009'); assert.equal(f.nodes[0].by, 'muse/s'); assert.equal(f.nodes[0].visibility, 'public'); assert.equal(rowToRecords('fact', {text: 'x', quote: 'q', source: 'y', about: 'z', visibility: 'private'}, ctx).nodes[0].visibility, 'public');
assert.deepEqual(rowToRecords('fact', {text: 'APN 032-160-084-000, deed 2021-0018502, plan P06-01508, (FPPC 1374964), call 707-253-4421', quote: 'q', source: 'y', about: 'z'}, ctx).edges.filter(e => e.if_known).map(e => e.to), ['parcel:032-160-084', 'permit:napa-county-pbes:P06-01508', 'recorded-document:napa-county:2021-0018502', 'committee:1374964']);
assert.deepEqual(rowToRecords('fact', {text: 'Agreement 190123B', quote: 'q', source: 'County page https://a.org/b/', about: 'z'}, ctx).edges.filter(e => e.if_known).map(e => e.to), ['contract:napa-county:190123B', 'page:https://a.org/b']);
const law = (x, tab = 'fact') => rowToRecords(tab, {text: 'x', quote: 'q', source: 'y', about: 'z', ...x}, ctx).reject?.slice(0, 5);
assert.equal(law({text: 'Lives at [street address omitted]'}), 'LAW 1'); assert.equal(law({text: 'The vote does not prove intent'}), undefined); assert.equal(law({against: 'The County approved the grading'}), undefined); for (const t of ['an overlap, not a finding that he committed an offense', 'It is not a net debt figure or proof of money received', 'common escrow has not been demonstrated', 'a professional association, not an identified Board vote', 'No Board vote on the ranch was established', 'No record reviewed establishes a distribution', 'A subpoena does not itself prove guilt', 'no case involving the two established in the files read']) assert.match(rowToRecords('fact', {text: t, quote: 'q', source: 'y', about: 'z'}, {...ctx, direct: true}).reject, /LAW 3/, t); assert.equal(rowToRecords('fact', {text: 'The Form 410 states that no bank account was established', quote: 'q', source: 'y', about: 'z'}, {...ctx, direct: true}).reject, undefined); assert.match(rowToRecords('fact', {text: 'The vote does not prove intent', quote: 'q', source: 'y', about: 'z'}, {...ctx, direct: true}).reject, /LAW 3/);
assert.equal(law({text: 'The letter says the vote does not prove intent', quote: 'this does not prove intent'}), undefined); assert.equal(law({text: '1195 Third Street, 707-253-4421, a@b.org'}), undefined);
assert.equal(finishNode({id: 'x', type: 'matter', name: 'n'}).kind, 'event'); assert.equal(edgeKey('a', 'b', 'c').length, 64);
// The lock: nothing leaves a record.
const {keep, mend} = await import('./guard.mjs'), left = (a, b, f) => { const [v, l] = keep(a, b, f); return [v, l[0]?.[1]]; };
assert.deepEqual(left('Lives at 1195 Third Street', 'Lives at [street address omitted]'), ['Lives at 1195 Third Street', 'blacked out']); assert.deepEqual(left('Lives at [street address omitted]', 'Lives at 1195 Third Street'), ['Lives at 1195 Third Street', undefined]);
assert.deepEqual(left('707-253-4421', undefined), ['707-253-4421', 'removed']); assert.deepEqual(left('Passed 5-0. Pedroza moved it.', 'Passed 5-0.'), ['Passed 5-0. Pedroza moved it.', 'cut short']); assert.equal(left('Passed 5-0. Pedroza moved it.', 'Passed 5-0. Pedr')[1], 'cut short'); assert.equal(left('Sold for $5 million to Y', 'Sold for $6 million')[1], 'replaced'); 
// What a document prints never leaves, also when it is on the word list; a model's own remark may.
{ const long = finishNode({id: 'x', kind: 'record', name: 'Paper', text: Array.from({length: 300}, (_, i) => 'word' + i).join(' ')}); assert.equal(long.tw.length, 120); assert.ok(long.dw.includes('word299')); assert.equal(finishNode({id: 'x', kind: 'record', name: 'x', text: 'short'}).dw, undefined); }
{ const old = 'Documented reporting pattern; amounts open', m = mend({kind: 'fact', evidence: old}, {kind: 'fact', evidence: 'documented'}, 't', 'x'); assert.equal(m.fix.evidence, undefined); assert.equal(m.earlier[0].value, old); assert.equal(mend({kind: 'fact', evidence: 'documented'}, {kind: 'fact'}, 't', 'x').fix.evidence, 'documented'); assert.equal(label('MINUTES-EXTRACT'), 'documented'); }
const order = 'Found no evidence of intent to conceal. Fine $6,000.', cutOrder = 'Still to establish: to conceal. Fine $6,000.'; for (const k of ['text', 'quote', 'name']) { const m = mend({kind: 'record', [k]: order}, {kind: 'record', [k]: 'Fine $6,000.'}, 't', 'x'); assert.equal(m.fix[k], order); } assert.equal(mend({kind: 'fact', quote: order}, {kind: 'fact'}, 't', 'x').fix.quote, order);
assert.deepEqual(mend({kind: 'record', text: cutOrder}, {kind: 'record', text: order}, 't', 'x'), {fix: {}, earlier: [], lost: []}); assert.deepEqual(mend({kind: 'fact', text: 'Passed 5-0. This does not prove intent.'}, {kind: 'fact', text: 'Passed 5-0.'}, 't', 'x'), {fix: {}, earlier: [], lost: [['text', 'taken out under law 3', 'This does not prove intent.']]}); assert.equal(mend({kind: 'fact', against: 'The County approved the grading.'}, {kind: 'fact'}, 't', 'x').fix.against, 'The County approved the grading.');
assert.deepEqual(mend({state: 'open', visibility: 'public'}, {state: 'closed', visibility: 'private'}, 't', 'x'), {fix: {visibility: 'public'}, earlier: [{field: 'state', value: 'open', until: 't', by: 'x'}], lost: [['visibility', 'hidden', 'private']]});
const {db} = await import('./db.mjs'); assert.throws(() => db.doc('nodes/x').delete(), /Nothing is ever deleted/); assert.throws(() => db.batch().delete(db.doc('nodes/x')), /Nothing is ever deleted/);
for (const m of readdirSync(new URL('./maps/', import.meta.url))) if (m !== 'shared.mjs') { const x = await import('./maps/' + m); assert.ok(x.name && x.sheet && x.author && typeof x.default === 'function', m); }
// The newsroom: a story goes out only when its records print every name, number and date in it.
const {faults} = await import('./newsroom.mjs'), deed = {name: 'Deed of trust', date: '2023-01-17', amount: 750000, text: 'George Altamura Sr. lends $750,000 to the company of Alfredo Pedroza'}, vote = {name: 'Resolution 2023-14', date: '2023-01-31', text: 'Motion by Alfredo Pedroza, seconded by Belia Ramos. Passed 3-2.'};
const good = 'On January 17, 2023, George Altamura Sr. lent $750,000 to a company of Alfredo Pedroza, the deed of trust prints. On January 31, 2023, the Board passed Resolution 2023-14 by 3-2. Alfredo Pedroza made the motion, the minutes print. Still to establish: what the lender owned on the day of the vote.';
assert.deepEqual(faults({headline: 'A loan, then a vote', text: good}, [deed, vote]), []); assert.equal(faults({headline: 'A loan, then a vote', text: good}, [deed]).length > 1, true);
for (const [a, b] of [['$750,000', '$850,000'], ['January 31, 2023', 'January 30, 2023'], ['George Altamura', 'Peter Read'], ['lent', 'bribed him with']]) assert.equal(faults({headline: 'A loan, then a vote', text: good.replace(a, b)}, [deed, vote]).length > 0, true, b);
if (process.env.BASE) {
  const get = async p => { const t = Date.now(), r = await fetch(process.env.BASE + p); return {status: r.status, ms: Date.now() - t, body: await r.json()}; };
  const w = await get('/api/graph/walk?id=organization:ole-health&depth=1&limit=1000'); assert.equal(w.status, 200); assert.ok(w.body.returned >= 125, 'OLE Health links: ' + w.body.returned);
  const s = await get('/api/graph/search?q=Alfredo%20Pedroza'); const o = await get('/api/graph/objects/person%3Aalfredo-pedroza'); assert.equal(o.body.object.name, 'Alfredo Pedroza'); assert.equal(s.body.results[0].id, o.body.object.id);
  assert.equal((await get('/api/graph/objects/no-such-record')).status, 404);
  const held = await fetch(process.env.BASE + '/api/graph/rows', {method: 'POST', body: '{}'}); assert.equal(held.status, 401);
  console.log({walk_ms: w.ms, search_ms: s.ms, object_ms: o.ms, ole_health_links: w.body.returned});
}
console.log('all checks passed');
