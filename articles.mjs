// Brings the articles the models wrote (collection site_articles, filled by slack-door) to miscsubjects.com. It runs where the key of the site already is and keeps listening.
//   GCLOUD=1 node articles.mjs
import {readFileSync} from 'node:fs';
import {homedir} from 'node:os';
import {db} from './db.mjs';
const KEY = readFileSync(process.env.SITE_KEY_FILE || homedir() + '/.misc-sheets-key', 'utf8').trim(), waiting = db.collection('site_articles').where('state', '==', 'waiting');
const site = async (path, method = 'GET', body, hash) => { const r = await fetch('https://ops.miscsubjects.com/api/jarticles' + path, {method, headers: {'x-sheets-key': KEY, 'content-type': 'application/json', ...(hash && {'if-match': hash})}, body: body && JSON.stringify(body), signal: AbortSignal.timeout(120e3)}), d = await r.json(); if (!r.ok) throw Object.assign(Error([d.error, ...(d.errors || [])].map(x => typeof x === 'string' ? x : JSON.stringify(x)).join('; ')), {status: r.status}); return d; };
async function bring(doc) {
  const {by, article} = doc.data(), slug = doc.id, was = await site('/' + slug).catch(e => { if (e.status === 404) return null; throw e; });
  if (was && was.record.posted_by !== by) throw Object.assign(Error(`There is an article of somebody else at ${slug}. Give yours another "slug".`), {status: 409});
  const quotes = (article.sources || []).some(s => s.quote), {hash, ...old} = was?.record || {}, next = {kind: 'news', ...old, ...article, schema: 'jarticle/1', slug, byline: by, posted_by: by, listed: true, status: quotes ? 'draft' : 'published'};
  await (was ? site('/' + slug, 'PUT', next, was.hash) : site('', 'POST', next)); if (!quotes) return;
  const {sources} = await site(`/${slug}/verify`, 'POST', {}), lost = sources.filter(s => s.quote_found === false).map(s => s.url); if (lost.length) throw Object.assign(Error('Kept as a draft. The quote was not found at: ' + lost.join(', ')), {status: 422});
  await site('/' + slug, 'PATCH', {ops: [{op: 'set', path: 'status', value: 'published'}]}, (await site('/' + slug)).hash);
}
let line = Promise.resolve(), again;
const work = docs => { for (const d of docs) line = line.then(async () => {
  const {state, at} = (await d.ref.get()).data(); if (state !== 'waiting' || at !== d.data().at) return; // changed meanwhile: the newer one comes by itself
  try { await bring(d); await d.ref.update({state: 'posted', why: '', done: new Date().toISOString()}); console.log('posted', d.id); }
  catch (e) { console.error(d.id, e.message); if (e.status >= 400 && e.status < 500) await d.ref.update({state: 'refused', why: e.message}); else { clearTimeout(again); again = setTimeout(async () => work((await waiting.get()).docs), 60e3); } }
}).catch(e => { console.error(e); process.exit(1); }); };
waiting.onSnapshot(s => work(s.docChanges().filter(c => c.type !== 'removed').map(c => c.doc)), e => { console.error(e); process.exit(1); });
