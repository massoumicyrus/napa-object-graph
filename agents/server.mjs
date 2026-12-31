// The page where the owner sets up the models: the name, the model, the instructions, on and off. Talk to them here too.
//   OWNER_HASH=<sha256 of the owner's key> BUCKET=<bucket> node server.mjs      The page: /#<the owner's key>
// It keeps what is typed; run.mjs runs the models: in the cloud when something is typed (/work), and on the Mac for the companies that can only be reached with the Mac's sign-in.
import {createServer} from 'node:http';
import {createHash, timingSafeEqual} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {GoogleAuth} from 'google-auth-library';
import {db, authClient} from '../db.mjs';
import {once, told, teach, versions} from './run.mjs';
import {takeIn} from './take-in.mjs';
import {lawsPass} from './laws.mjs';
import {bridge} from './bridge.mjs';
import {main as newsroom} from '../newsroom.mjs';

const {OWNER_HASH, BUCKET} = process.env, auth = authClient || new GoogleAuth({scopes: 'https://www.googleapis.com/auth/devstorage.read_only'}), page = readFileSync(new URL('page.html', import.meta.url));
const agents = db.collection('agents'), now = () => new Date().toISOString(), rows = async q => (await q.get()).docs.map(d => ({...d.data(), id: d.id}));
const ring = async () => { await agents.doc('_bell').set({at: now()}, {merge: true}); if (process.env.SELF) fetch(process.env.SELF + '/work', {method: 'POST'}).catch(() => {}); }; // the work runs in a request of its own, so it goes on when the page is closed
const owner = h => { const a = createHash('sha256').update(String(h || '').replace(/^Bearer\s+/i, '')).digest(), b = Buffer.from(OWNER_HASH || '', 'hex'); return a.length === b.length && timingSafeEqual(a, b); };
const FIELDS = {name: 'string', engine: 'string', on: 'boolean', put_away: 'boolean'};
// What each company can do, from the programs that reach it: one in the cloud, one on the Mac
const engines = hosts => { const all = hosts.sort((a, b) => a.id < b.id ? -1 : 1), fresh = h => Date.now() - Date.parse(h.at) < 900e3, pick = id => { const each = all.map(h => ({h, e: h.list.find(e => e.id === id)})).filter(x => x.e), yes = each.find(x => x.e.ready && fresh(x.h)), slept = each.find(x => x.e.ready); return yes ? yes.e : slept ? {...slept.e, ready: false, needs: 'It runs on the Mac, and the Mac is asleep or off'} : each.at(-1).e; }; return [...new Set(all.flatMap(h => h.list.map(e => e.id)))].map(pick); };
const clean = x => Object.fromEntries(Object.entries(x).filter(([k, v]) => typeof v === FIELDS[k] && v !== null));

const ACTS = {
  async all() {
    const [list, work, talk, runs] = await Promise.all([rows(agents), rows(db.collection('agent_work').orderBy('at', 'desc').limit(120)), rows(db.collection('agent_talk').orderBy('at', 'desc').limit(200)), rows(db.collection('agent_runs').orderBy('at', 'desc').limit(80))]);
    const one = id => list.find(a => a.id === id) || {};
    return {now: now(), engines: engines(list.filter(a => a.id.startsWith('_engines_'))), agents: (await Promise.all(list.filter(a => a.id[0] !== '_').map(async a => ({id: a.id, name: a.name, engine: a.engine, on: a.on, put_away: a.put_away, made: a.made, prompt: await told(a)})))).sort((a, b) => a.made < b.made ? -1 : 1), work, talk: talk.reverse(), runs: runs.map(({steps, told, ...r}) => r)};
  },
  async save({id, set}) { const ref = agents.doc(id); if (!(await ref.get()).exists) throw Error('no such model'); if (typeof set.prompt === 'string') await teach(id, set.prompt, 'owner'); await ref.update({...clean(set), changed: now()}); },
  async add({name}) { const id = String(name).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, ''); if (!id) throw Error('give it a name'); await agents.doc(id).create({name: String(name).trim(), engine: 'nemotron', on: false, made: now()}); return {id}; },
  async say({id, text}) { await db.collection('agent_talk').add({agent: id, at: now(), from: process.env.OWNER_NAME || 'Cyrus', via: 'page', text: String(text).slice(0, 9000), open: true}); },
  async go({id}) { await agents.doc(id).update({go: now()}); },
  async judge({work, good, why}) { await db.collection('agent_work').doc(work).update({good: good ?? null, why: String(why || '').slice(0, 2000), judged: now()}); },
  async put({work, state}) { if (!['go', 'waiting', 'no', 'down'].includes(state)) throw Error('unknown state'); await db.collection('agent_work').doc(work).update({state, problems: [], decided: now()}); },
  async run({id}) { return {run: (await db.collection('agent_runs').doc(id).get()).data()}; },
  async versions({id}) { const old = (await rows(db.collection('agent_versions').where('agent', '==', id).limit(300))).filter(v => v.was?.prompt).map(v => ({at: v.at, by: v.by, text: v.was.prompt})).sort((a, b) => a.at < b.at ? 1 : -1); return {versions: [...(await versions(id)).slice(1), ...old].map(({at, by, text}) => ({at, by, text})).slice(0, 60)}; },
};

// The plain work, without a model of its own: Cloud Scheduler calls /clock. Each piece starts again only after its own number of seconds, however often somebody calls.
const JOBS = {room: [bridge, 50], 'sheet to graph': [takeIn, 290], newsroom: [newsroom, 290], laws: [lawsPass, 3300], models: [once, 50]};
async function clock() {
  const out = {}; await Promise.all(Object.entries(JOBS).map(async ([name, [job, pause]]) => {
    const ref = db.collection('agent_clock').doc('job ' + name), t = Date.now(), mine = await db.runTransaction(async x => { const d = (await x.get(ref)).data(); if (d && t - Date.parse(d.at) < pause * 1000) return false; x.set(ref, {at: now()}); return true; }); if (!mine) return;
    try { out[name] = {done: await job() ?? true, seconds: (Date.now() - t) / 1000}; } catch (e) { console.error(JSON.stringify({severity: 'ERROR', message: `${name}: ${e.stack}`})); out[name] = {failed: e.message}; }
  }));
  console.log(JSON.stringify({clock: out})); return {ok: true, ...out};
}

createServer(async (req, res) => {
  const send = (code, body, type = 'application/json; charset=utf-8', more = {}) => { res.writeHead(code, {'content-type': type, 'cache-control': 'no-store', 'referrer-policy': 'no-referrer', 'x-robots-tag': 'noindex', ...more}); res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body)); };
  try {
    const {pathname} = new URL(req.url, 'http://x');
    if (pathname === '/health') return send(200, {ok: true});
    if (pathname === '/' && req.method === 'GET') return send(200, page, 'text/html; charset=utf-8', {'content-security-policy': "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src 'self' data:; media-src 'self'; connect-src 'self'; frame-ancestors 'none'"});
    const file = pathname.match(/^\/file\/([a-f0-9]{32}\.(png|jpg|webp|mp4))$/);
    if (file) { const got = await auth.getAccessToken(), token = got.token || got, r = await fetch(`https://storage.googleapis.com/storage/v1/b/${BUCKET}/o/${encodeURIComponent('company/' + file[1])}?alt=media`, {headers: {authorization: `Bearer ${token}`}}); if (!r.ok) return send(404, {error: 'no such file'}); return send(200, Buffer.from(await r.arrayBuffer()), {png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp', mp4: 'video/mp4'}[file[2]], {'cache-control': 'public, max-age=31536000, immutable'}); }
    if (pathname === '/work' && req.method === 'POST') { await once(); return send(200, {ok: true}); } // looks once whether a model has something to do; whoever calls it can change nothing
    if (pathname === '/clock' && req.method === 'POST') return send(200, await clock());
    if (pathname !== '/api' || req.method !== 'POST') return send(404, {error: 'nothing here'});
    if (!owner(req.headers.authorization)) return send(401, {error: 'open the page with your own link'});
    let raw = ''; for await (const part of req) if ((raw += part).length > 5e5) return send(413, {error: 'too long'});
    const {act, ...args} = JSON.parse(raw); if (!Object.hasOwn(ACTS, act)) return send(400, {error: 'no act ' + act});
    const out = await ACTS[act](args); if (!['all', 'run', 'versions'].includes(act)) await ring();
    send(200, {ok: true, ...out});
  } catch (e) { send(400, {error: e.message}); }
}).listen(process.env.PORT || 8080);
