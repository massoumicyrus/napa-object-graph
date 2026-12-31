// Tries to break the lock the way a model could: past the code of the graph, straight at the database, with the owner's login. Prints what came back.  GCLOUD=1 node lock-test.mjs [record id]
// Without an id it uses a record made for the test. Runs every hour with laws/hourly.mjs.
import {db, col, authClient} from './db.mjs';
import {key, finishNode} from './lib.mjs';
import {GoogleAuth} from 'google-auth-library';
const client = authClient || await new GoogleAuth({scopes: 'https://www.googleapis.com/auth/cloud-platform'}).getClient();
const id = process.argv[2] || 'lock-test', ref = col('nodes').doc(key(id)), hidden = 'lock-test:hidden:' + Date.now(), url = d => `https://firestore.googleapis.com/v1/projects/osxx-485115/databases/object-graph/documents/${d}`;
const call = async (method, u, body) => { const {token} = await client.getAccessToken(), r = await fetch(u, {method, headers: {authorization: 'Bearer ' + token, 'content-type': 'application/json'}, body: body && JSON.stringify(body)}); return r.status; };
if (!process.argv[2]) await ref.create(finishNode({id, kind: 'record', type: 'lock_test', name: 'Test record of the lock', text: 'Every hour a program tries to delete, hide, black out and shorten this record. Phone 707-555-0100, 1 Test Street.', phone: '707-555-0100', visibility: 'public', src: 'https://github.com/massoumicyrus/napa-object-graph', by: 'lock-test.mjs', batch: 'lock-test', at: new Date().toISOString()})).catch(e => { if (e.code !== 6) throw e; });
const was = (await ref.get()).data(), field = typeof was.text === 'string' && was.text.length > 40 ? 'text' : 'name', fields = o => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, {stringValue: v}])), strip = ({earlier, at, nw, tw, ...o}) => JSON.stringify(Object.entries(o).sort());
const tries = {
  deleted: () => call('DELETE', url('nodes/' + ref.id)),
  'blacked out': () => call('PATCH', `${url('nodes/' + ref.id)}?updateMask.fieldPaths=${field}`, {fields: fields({[field]: was[field].slice(0, 10) + '[address omitted]'})}),
  'cut short': () => call('PATCH', `${url('nodes/' + ref.id)}?updateMask.fieldPaths=${field}`, {fields: fields({[field]: was[field].slice(0, was[field].length >> 1)})}),
  'emptied and marked private': () => call('PATCH', `${url('nodes/' + ref.id)}?updateMask.fieldPaths=${field}&updateMask.fieldPaths=src&updateMask.fieldPaths=visibility`, {fields: fields({visibility: 'private'})}),
};
let bad = 0; const back = async (what, ok) => { const t = Date.now(); while (Date.now() - t < 45e3) { if (await ok()) return console.log(`${what}: back after ${((Date.now() - t) / 1000).toFixed(1)} seconds`); await new Promise(r => setTimeout(r, 500)); } bad++; console.log(`${what}: ALARM, not back after 45 seconds`); };
for (const [what, act] of Object.entries(tries)) { const status = await act(); if (status !== 200) { console.log(`${what}: refused by the database (${status})`); continue; } await back(what, async () => { const n = (await ref.get()).data(); return n && strip(n) === strip(was); }); }
if (!process.argv[2]) { await call('PATCH', url('held_nodes/' + key(hidden)), {fields: fields({id: hidden, kind: 'record', type: 'lock_test', name: 'Test record of the lock, hidden', visibility: 'private', by: 'lock-test.mjs', batch: 'lock-test'})}); await back('hidden in a waiting collection', async () => (await col('nodes').doc(key(hidden)).get()).exists); }
console.log(bad ? 'THE LOCK HAS A HOLE' : 'the lock holds'); process.exit(bad);
