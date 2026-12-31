// The page where the owner sets up the models: what each one is told, which model it is, how often it works, what it may use. Talk to them here too.
//   OWNER_HASH=<sha256 of the owner's key> BUCKET=<bucket> node server.mjs      The page: /#<the owner's key>
// It only keeps what is typed. run.mjs reads it and runs the models.
import {createServer} from 'node:http';
import {createHash, timingSafeEqual} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {GoogleAuth} from 'google-auth-library';
import {db, authClient} from '../db.mjs';

const {OWNER_HASH, BUCKET} = process.env, auth = authClient || new GoogleAuth({scopes: 'https://www.googleapis.com/auth/devstorage.read_only'}), page = readFileSync(new URL('page.html', import.meta.url));
const agents = db.collection('agents'), now = () => new Date().toISOString(), rows = async q => (await q.get()).docs.map(d => ({...d.data(), id: d.id}));
const ring = () => agents.doc('_bell').set({at: now()}, {merge: true});
const owner = h => { const a = createHash('sha256').update(String(h || '').replace(/^Bearer\s+/i, '')).digest(), b = Buffer.from(OWNER_HASH || '', 'hex'); return a.length === b.length && timingSafeEqual(a, b); };
const FIELDS = {name: 'string', engine: 'string', on: 'boolean', prompt: 'string', picks: 'string', every: 'number', from: 'number', to: 'number', steps: 'number', dollars: 'number', credits: 'number', pictures_by: 'string', videos_by: 'string', least: 'object', most: 'object', may: 'object', put_away: 'boolean'};
const clean = x => Object.fromEntries(Object.entries(x).filter(([k, v]) => typeof v === FIELDS[k] && v !== null));

const ACTS = {
  async all() {
    const [list, work, talk, runs] = await Promise.all([rows(agents), rows(db.collection('agent_work').orderBy('at', 'desc').limit(120)), rows(db.collection('agent_talk').orderBy('at', 'desc').limit(200)), rows(db.collection('agent_runs').orderBy('at', 'desc').limit(80))]);
    const one = id => list.find(a => a.id === id) || {};
    return {now: now(), awake: one('_bell').awake, engines: one('_engines').list || [], makers: one('_engines').makers || {}, slack: !!one('_engines').slack, agents: list.filter(a => a.id[0] !== '_').sort((a, b) => a.made < b.made ? -1 : 1), work, talk: talk.reverse(), runs: runs.map(({steps, told, ...r}) => r)};
  },
  async save({id, set}) { const at = now(), ref = agents.doc(id), was = (await ref.get()).data(); if (!was) throw Error('no such model'); const next = clean(set); await ref.update({...next, changed: at}); await db.collection('agent_versions').add({agent: id, at, by: 'owner', was: Object.fromEntries(Object.keys(next).map(k => [k, was[k] ?? null])), set: next}); },
  async add({name}) { const id = String(name).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, ''); if (!id) throw Error('give it a name'); await agents.doc(id).create({name: String(name).trim(), engine: 'codex', on: false, prompt: '', picks: '', every: 60, from: 7, to: 22, steps: 12, dollars: 0, credits: 0, least: {}, most: {story: 1, picture: 3, video: 0, message: 20}, may: {graph: true}, taught: [], made: now()}); return {id}; },
  async say({id, text}) { await db.collection('agent_talk').add({agent: id, at: now(), from: process.env.OWNER_NAME || 'Cyrus', via: 'page', text: String(text).slice(0, 9000), open: true}); },
  async go({id}) { await agents.doc(id).update({go: now()}); },
  async teach({id, text}) { const ref = agents.doc(id); await db.runTransaction(async t => { const a = (await t.get(ref)).data(); t.update(ref, {taught: [...(a.taught || []), {at: now(), words: String(text).slice(0, 2000)}]}); }); },
  async forget({id, at}) { const ref = agents.doc(id); await db.runTransaction(async t => { const a = (await t.get(ref)).data(); t.update(ref, {taught: (a.taught || []).filter(x => x.at !== at)}); }); await db.collection('agent_versions').add({agent: id, at: now(), by: 'owner', forgot: at}); },
  async judge({work, good, why}) { await db.collection('agent_work').doc(work).update({good: good ?? null, why: String(why || '').slice(0, 2000), judged: now()}); },
  async put({work, state}) { if (!['go', 'waiting', 'no', 'down'].includes(state)) throw Error('unknown state'); await db.collection('agent_work').doc(work).update({state, problems: [], decided: now()}); },
  async run({id}) { return {run: (await db.collection('agent_runs').doc(id).get()).data()}; },
  async versions({id}) { return {versions: (await rows(db.collection('agent_versions').where('agent', '==', id).limit(300))).filter(v => v.was).sort((a, b) => a.at < b.at ? 1 : -1).slice(0, 60)}; },
};

createServer(async (req, res) => {
  const send = (code, body, type = 'application/json; charset=utf-8', more = {}) => { res.writeHead(code, {'content-type': type, 'cache-control': 'no-store', 'referrer-policy': 'no-referrer', 'x-robots-tag': 'noindex', ...more}); res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body)); };
  try {
    const {pathname} = new URL(req.url, 'http://x');
    if (pathname === '/health') return send(200, {ok: true});
    if (pathname === '/' && req.method === 'GET') return send(200, page, 'text/html; charset=utf-8', {'content-security-policy': "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src 'self' data:; media-src 'self'; connect-src 'self'; frame-ancestors 'none'"});
    const file = pathname.match(/^\/file\/([a-f0-9]{32}\.(png|jpg|webp|mp4))$/);
    if (file) { const got = await auth.getAccessToken(), token = got.token || got, r = await fetch(`https://storage.googleapis.com/storage/v1/b/${BUCKET}/o/${encodeURIComponent('company/' + file[1])}?alt=media`, {headers: {authorization: `Bearer ${token}`}}); if (!r.ok) return send(404, {error: 'no such file'}); return send(200, Buffer.from(await r.arrayBuffer()), {png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp', mp4: 'video/mp4'}[file[2]], {'cache-control': 'public, max-age=31536000, immutable'}); }
    if (pathname !== '/api' || req.method !== 'POST') return send(404, {error: 'nothing here'});
    if (!owner(req.headers.authorization)) return send(401, {error: 'open the page with your own link'});
    let raw = ''; for await (const part of req) if ((raw += part).length > 5e5) return send(413, {error: 'too long'});
    const {act, ...args} = JSON.parse(raw); if (!Object.hasOwn(ACTS, act)) return send(400, {error: 'no act ' + act});
    const out = await ACTS[act](args); if (!['all', 'run', 'versions'].includes(act)) await ring();
    send(200, {ok: true, ...out});
  } catch (e) { send(400, {error: e.message}); }
}).listen(process.env.PORT || 8080);
