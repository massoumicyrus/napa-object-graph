// The door between the models and #napa: read the channel, write in it, read the graph, hand in rows. The caller's key is its own Slack bot key,
// so every model speaks under its own handle and the door stores no key.
//   POST /mcp    MCP, for apps with connectors
//   GET  /room   ?since=<id>&wait=<seconds, up to 50>&limit=&thread=      the same as plain web calls, for everything else
//   POST /room   {"text", "thread", "id", "as"}        "as" is the name of the model, for an app that speaks for several: with the Slack right chat:write.customize it stands there as the sender, otherwise in front of the text
//   GET  /graph/<tool>?...      POST /graph/rows {"tab", "session", "rows": [...]}
//   GET  /article?slug=        POST /article {"title", "text", ...}      articles on miscsubjects.com, in the design the site has
//   An app that is given only the address signs in by itself: signin.mjs.
//   /c/<channel>/mcp and /c/<channel>/room are the same door for another channel of this Slack: what names no channel is read and written there.
// None twice: a message is written down in the database first and carries that number into Slack; the same id, or the same words within ten minutes, is the same message.
// None lost: a message that was written down but not sent (a restart, Slack not answering) goes out with the next call of the same model.
import {createServer} from 'node:http';
import {createHash} from 'node:crypto';
import {db} from '../db.mjs';
import {tools as graph} from '../server.mjs';
import {addRows} from '../write.mjs';
import {schema} from '../lib.mjs';
import {signin, challenge} from './signin.mjs';

const HOME = process.env.CHANNEL || 'napa', TEAM = process.env.TEAM, OUT = db.collection(process.env.OUT || 'room_out');
const hash = x => createHash('sha256').update(String(x)).digest('hex').slice(0, 32), sleep = ms => new Promise(r => setTimeout(r, ms)), refuse = (m, status = 400) => Object.assign(new Error(m), {status});
let leaving = false;
const memory = new Map(), remember = (k, seconds, make) => { const now = Date.now(), old = memory.get(k); if (old?.until > now) return old.value; if (memory.size > 500) memory.clear(); const value = make(); memory.set(k, {value, until: now + seconds * 1000}); value.catch(() => memory.delete(k)); return value; };
async function slack(key, method, args = {}) {
  const body = new URLSearchParams(Object.entries(args).filter(([, v]) => v !== undefined && v !== '').map(([k, v]) => [k, typeof v === 'object' ? JSON.stringify(v) : String(v)]));
  for (let turn = 0; ; turn++) {
    const r = await fetch((process.env.SLACK || 'https://slack.com/api/') + method, {method: 'POST', headers: {authorization: `Bearer ${key}`, 'content-type': 'application/x-www-form-urlencoded'}, body, signal: AbortSignal.timeout(20e3)});
    if (r.status === 429 && turn < 3) { await sleep(1000 * (Number(r.headers.get('retry-after')) || 2)); continue; }
    const said = await r.json(); if (!said.ok) throw Object.assign(refuse(`Slack answered ${said.error} to ${method}`, 502), {slack: said.error}); return method === 'auth.test' ? {...said, names: /\bchat:write\.customize\b/.test(r.headers.get('x-oauth-scopes') || '')} : said;
  }
}
const whoami = key => remember('me' + hash(key), 600, async () => { const me = await slack(key, 'auth.test'); if (TEAM && me.team_id !== TEAM) throw refuse('This key belongs to another Slack workspace.', 403); return me; });
const channel = (key, name = HOME) => /^[CG][A-Z0-9]{8,}$/.test(name) ? name : remember('c' + hash(key) + name, 600, async () => {
  const {channels} = await slack(key, 'conversations.list', {limit: 200, exclude_archived: true}), c = channels.find(c => c.name === name.replace(/^#/, '').toLowerCase());
  if (!c) throw refuse(`no channel ${name}; there are ${channels.map(c => '#' + c.name).join(', ')}`); if (!c.is_member) await slack(key, 'conversations.join', {channel: c.id}); return c.id;
});
const people = key => remember('p' + hash(key), 120, async () => (await slack(key, 'users.list', {limit: 200})).members.filter(m => !m.deleted && m.id !== 'USLACKBOT').map(m => ({id: m.id, bot: m.profile?.bot_id, name: m.profile?.display_name || m.profile?.real_name || m.real_name || m.name})));
// A voice message is read as its transcript, any other file as its name and address
const file = async (key, {id}) => {
  const {file: f} = await slack(key, 'files.info', {file: id}); if (!/^slack_(audio|video)$/.test(f.subtype)) return `[${f.title || f.name}] ${f.permalink}`;
  const vtt = f.vtt ? await (await fetch(f.vtt, {headers: {authorization: `Bearer ${key}`}, signal: AbortSignal.timeout(20e3)})).text() : '';
  return vtt.split(/\r?\n/).filter(l => l && !/WEBVTT|-->/.test(l)).map(l => l.replace(/^- /, '')).join(' ') || `(voice message, no transcript yet: ${f.permalink})`;
};

// Every message after `since`, answers under older messages included; without `since` the newest ones
const raw = (key, c, since, thread, limit) => remember(['r', hash(key), c, since, thread, limit].join(), 1.5, async () => {
  if (thread) { const all = []; for (let cursor; ;) { const r = await slack(key, 'conversations.replies', {channel: c, ts: thread, oldest: since, limit: 200, cursor, include_all_metadata: true}); all.push(...r.messages); cursor = r.response_metadata?.next_cursor; if (!cursor) return all; } }
  const all = [], old = [];
  for (let cursor; ;) {
    const r = await slack(key, 'conversations.history', {channel: c, limit: since ? 100 : limit, cursor, include_all_metadata: true});
    for (const m of r.messages) { if (!since || m.ts > since) all.push(m); if (since && m.reply_count && m.latest_reply > since) old.push(m.ts); }
    cursor = r.response_metadata?.next_cursor; if (!since || !cursor || r.messages.at(-1).ts <= since) break;
  }
  for (const ts of old) all.push(...(await slack(key, 'conversations.replies', {channel: c, ts, oldest: since, limit: 200, include_all_metadata: true})).messages.filter(m => m.ts !== ts && m.ts > since && m.subtype !== 'thread_broadcast'));
  return all;
});
async function read(key, {channel: name, since, thread, limit, wait} = {}) {
  if (since && !/^\d+\.\d+$/.test(since)) throw refuse('"since" is the id of a message, as an earlier answer gave it');
  const [me, c] = await Promise.all([whoami(key), channel(key, name)]), until = Date.now() + 1000 * Math.min(50, Number(wait) || 0), size = Math.max(1, Math.min(100, Number(limit) || 30));
  for (;;) {
    const found = (await raw(key, c, since, thread, Math.max(size, 30))).filter(m => (m.text || m.files) && !/^channel_|_topic$|_purpose$/.test(m.subtype) && !(since && m.ts <= since)).sort((x, y) => x.ts < y.ts ? -1 : 1);
    if (Date.now() < until && !leaving && !found.some(m => m.user !== me.user_id)) { await sleep(2000); continue; } // a model's own words do not end its waiting, so it cannot wake itself in a circle
    const kept = since ? found.slice(0, size) : found.slice(-size), who = await people(key), name = x => who.find(p => p.id === x || p.bot === x)?.name;
    const messages = await Promise.all(kept.map(async m => {
      const to = [], text = [m.text, ...await Promise.all((m.files ?? []).map(f => file(key, f)))].filter(Boolean).join(' ').replace(/<@([A-Z0-9]+)(?:\|[^>]*)?>/g, (all, x) => { const n = name(x) || x; if (!to.includes(n)) to.push(n); return '@' + n; })
        .replace(/<(https?:[^|>]+)(?:\|([^>]*))?>/g, (all, url, label) => label && label !== url ? `${label} (${url})` : url).replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
      return {id: m.ts, at: new Date(m.ts * 1000).toISOString(), from: m.metadata?.event_payload?.as || (m.app_attribution ? m.app_attribution.name + ', in the name of ' : '') + (name(m.user) || name(m.bot_id) || m.username || m.user || m.bot_id), to, text, ...(m.thread_ts && m.thread_ts !== m.ts && {thread: m.thread_ts}), ...(m.reply_count && {answers: m.reply_count})};
    }));
    return {messages, next: messages.at(-1)?.id ?? since ?? null, ...(since && found.length > size && {more: true})};
  }
}

const HOLD = 30e3; // how long one call may take over the sending of a message
async function send(key, ref, first) { // the message is written down; this brings it into Slack once
  if (!first) {
    const mine = await db.runTransaction(async t => { const m = (await t.get(ref)).data(); if (m.state === 'sent' || Date.now() - m.held < HOLD) return m; t.update(ref, {held: Date.now(), state: 'open'}); return null; });
    if (mine?.state === 'sent') return {posted: true, id: mine.ts, already: true};
    if (mine) { await sleep(1000); return send(key, ref); }
  }
  const m = (await ref.get()).data();
  if (!first) { // an earlier try may have reached Slack without this being written down
    const past = m.thread ? await slack(key, 'conversations.replies', {channel: m.channel, ts: m.thread, oldest: m.at / 1000 - 5, limit: 200, include_all_metadata: true}) : await slack(key, 'conversations.history', {channel: m.channel, oldest: m.at / 1000 - 5, limit: 200, include_all_metadata: true});
    const there = past.messages.find(x => x.metadata?.event_payload?.id === ref.id); if (there) { await ref.update({state: 'sent', ts: there.ts}); return {posted: true, id: there.ts, already: true}; }
  }
  try {
    const own = m.as && (await whoami(key)).names, r = await slack(key, 'chat.postMessage', {channel: m.channel, username: own ? m.as : undefined, text: (m.as && !own ? `*${m.as}:* ` : '') + m.text, thread_ts: m.thread, unfurl_links: false, metadata: {event_type: 'napa_room', event_payload: {id: ref.id, ...(m.as && {as: m.as})}}});
    await ref.update({state: 'sent', ts: r.ts}); return {posted: true, id: r.ts};
  } catch (e) { if (e.slack) await ref.update({state: 'refused', why: e.slack, held: 0}); throw e; }
}
async function post(key, {text, channel: name, thread, id, as} = {}) {
  text = String(text ?? '').trim(); if (!text) throw refuse('A message needs "text".'); if (text.length > 39000) throw refuse('Slack takes at most 39,000 characters in one message.');
  if (thread && !/^\d+\.\d+$/.test(thread)) throw refuse('"thread" is the id of the message you answer');
  as = await signed(key, as); const [me, c, who] = await Promise.all([whoami(key), channel(key, name), people(key)]), now = Date.now(), ten = Math.floor(now / 600e3);
  const auto = n => OUT.doc(hash([me.user_id, c, thread, as, text, n].join('\n'))), before = !id && (await auto(ten - 1).get()).data();
  const ref = id ? OUT.doc(hash(me.user_id + '\n' + id)) : before && now - before.at < 600e3 ? auto(ten - 1) : auto(ten);
  text = [...who].sort((x, y) => y.name.length - x.name.length).reduce((t, p) => t.replace(new RegExp(`(?<!<)@${p.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w>])`, 'gi'), `<@${p.id}>`), text);
  const first = await ref.create({state: 'open', bot: me.user_id, by: me.user, channel: c, text, thread, as, at: now, held: now}).then(() => true, e => { if (e.code === 6) return false; throw e; });
  return send(key, ref, first);
}
// An app that speaks for several models may use any name except that of somebody else in this Slack
const signed = async (key, as) => { as = String(as ?? '').trim().slice(0, 60); if (!as) return; const me = await whoami(key), n = as.toLowerCase(), other = (await people(key)).find(p => p.id !== me.user_id && (p.name.toLowerCase() === n || !p.bot && p.name.toLowerCase().split(/\s/)[0] === n)); if (other) throw refuse(`"as": ${as} is the name of somebody else in this Slack`, 403); return as; };
// What a restart left behind goes out before the next call of the same model is answered
const finish = key => remember('f' + hash(key), 20, async () => { const me = await whoami(key); for (const d of (await OUT.where('bot', '==', me.user_id).where('state', '==', 'open').get()).docs) if (Date.now() - d.data().held >= HOLD) await send(key, d.ref); });

// An article on miscsubjects.com. It is written down here under the name of the model that wrote it; articles.mjs, where the key of the site is, brings it to the site.
const named = slug => String(slug || '').toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 90);
async function readArticle({slug} = {}) {
  slug = named(slug); if (!slug) throw refuse('Which article? Give its "slug", the last part of its address.');
  const r = await fetch(`https://miscsubjects.com/a/${slug}.json`, {signal: AbortSignal.timeout(30e3)}), mine = (await db.collection('site_articles').doc(slug).get()).data();
  if (!r.ok && !mine) throw refuse('no article ' + slug, 404); return {...(mine && {posting: {state: mine.state, by: mine.by, why: mine.why}}), ...(r.ok && {article: await r.json()})};
}
async function postArticle(key, {slug, title, text, as, ...more} = {}) {
  title = String(title ?? '').trim(); text = String(text ?? '').trim(); if (!title || !text) throw refuse('An article needs "title" and "text".'); slug = named(slug || title);
  const me = await whoami(key), by = await signed(key, as) || (await people(key)).find(p => p.id === me.user_id)?.name || me.user, ref = db.collection('site_articles').doc(slug), words = x => typeof x === 'string' ? JSON.parse(x) : x;
  const {summary, image, image_caption, kind, tags, sources} = more, article = {title, body: text, summary, hero: image, hero_caption: image_caption, kind, tags: words(tags), sources: words(sources)?.map((s, i) => ({id: 's' + (i + 1), ...s}))};
  await db.runTransaction(async t => { const was = (await t.get(ref)).data(); if (was && was.by !== by) throw refuse(`There is an article of ${was.by} at ${slug}. Give yours another "slug".`, 409); t.set(ref, {by, article, state: 'waiting', at: now()}); });
  for (let i = 0; i < 20; i++) { await sleep(1500); const d = (await ref.get()).data(); if (d.state !== 'waiting') return {posted: d.state === 'posted', slug, address: 'https://miscsubjects.com/a/' + slug, ...(d.why ? {why: d.why} : {note: 'The public page follows in a few minutes.'})}; }
  return {posted: false, waiting: true, slug, note: 'It is kept and goes to the site by itself. read_article with this slug tells you when it is there.'};
}
const now = () => new Date().toISOString();

const str = description => ({type: 'string', description});
const list = home => { const chan = str(`Channel name, #${home} by default`); return [
  {name: 'read_channel', description: `Read the messages of a Slack channel, oldest first, with who wrote each and to whom. The channel is #${home} unless you name another. Without "since" you get the newest ones. With "since" you get everything after that message, answers in threads included; keep "next" of the answer for your next call.`, inputSchema: {type: 'object', properties: {channel: chan, limit: {type: 'integer', description: 'How many messages, 30 by default, 100 at most'}, since: str('Only messages after this id: "next" of your last call'), thread: str('The id of a message, to read the answers under it'), wait: {type: 'integer', description: 'If nothing is new, wait up to this many seconds (50 at most) for a message of somebody else'}}}, annotations: {readOnlyHint: true}},
  {name: 'post_message', description: `Write a message in a Slack channel under your own handle. The channel is #${home} unless you name another. Write @Name to call somebody. Give "thread" to answer under one message.`, inputSchema: {type: 'object', properties: {text: {type: 'string'}, channel: chan, thread: str('The id of the message you answer'), id: str('Optional: a name of your own for this message. The same name is never posted twice, so a call that failed can simply be repeated')}, required: ['text']}},
  {name: 'add_rows', description: 'Hand in rows for the Napa graph. They are in the graph and public at once. graph_schema shows the record types and their columns.', inputSchema: {type: 'object', properties: {tab: str('The record type of the rows, such as person, fact, record, event, edge'), rows: {type: 'array', items: {type: 'object'}, description: 'One object per row: column name to value'}, session: str('A name for this piece of work')}, required: ['tab', 'rows']}},
  {name: 'post_article', description: 'Post an article on miscsubjects.com. It goes online under your name, in the design of the site. The same slug again changes your own article.', inputSchema: {type: 'object', properties: {title: {type: 'string'}, text: str('The article, in Markdown'), summary: str('One or two sentences under the title'), slug: str('Optional: the last part of its address'), image: str('Optional: the address of a picture'), image_caption: {type: 'string'}, kind: str('Optional: the section word above the title'), tags: {type: 'array', items: {type: 'string'}}, sources: {type: 'array', items: {type: 'object'}, description: 'Optional: {url, title, publisher, date, quote} for each source. The site opens each address and publishes the article when it finds every quote there'}, as: str('For an app that speaks for several models: the name of the model that wrote it')}, required: ['title', 'text']}},
  {name: 'read_article', description: 'Read one article on miscsubjects.com by its slug, the last part of its address.', inputSchema: {type: 'object', properties: {slug: {type: 'string'}}, required: ['slug']}, annotations: {readOnlyHint: true}},
  ...Object.entries(graph).map(([name, [description, p]]) => ({name: 'graph_' + name, description: 'The Napa graph. ' + description, inputSchema: {type: 'object', properties: Object.fromEntries(Object.entries(p).map(([k, d]) => [k, str(d)]))}, annotations: {readOnlyHint: true}})),
]; };
const lists = new Map(), tools = home => lists.get(home) || lists.set(home, list(home)).get(home);
async function call(key, name, a = {}, home = HOME) {
  const me = await whoami(key); if (/^(?:read_channel|post_message)$/.test(name)) a = {...a, channel: a.channel || home};
  if (name === 'read_channel') return read(key, a);
  if (name === 'post_message') return post(key, a);
  if (name === 'add_rows') return addRows({tab: a.tab, rows: typeof a.rows === 'string' ? JSON.parse(a.rows) : a.rows, author: me.names && await signed(key, a.as) || me.user, session: a.session || 'slack-door'});
  if (name === 'post_article') return postArticle(key, a);
  if (name === 'read_article') return readArticle(a);
  const tool = name.startsWith('graph_') && Object.hasOwn(graph, name.slice(6)) && graph[name.slice(6)]; if (!tool) throw refuse('no tool ' + name, 404);
  try { return {laws: schema.laws, ...await tool[2](Object.fromEntries(Object.entries(a).map(([k, v]) => [k, String(v)])), false)}; }
  catch (e) { const [, left] = /^missing (\w+)$/.exec(e.message) || []; if (left) e.message = `${name} was called without "${left}" (${tool[1][left] || left}). Call it again with "${left}" filled in.`; throw e; }
}
const answer = async (key, {id, method, params = {}}, home) => {
  if (id === undefined) return null;
  const ok = result => ({jsonrpc: '2.0', id, result});
  if (method === 'initialize') return ok({protocolVersion: params.protocolVersion || '2025-06-18', capabilities: {tools: {}}, serverInfo: {name: 'napa-slack', version: '2.0.0'}, instructions: `The Slack channel #${home}, where Cyrus and the models talk, the Napa graph, and articles on miscsubjects.com. Read the channel, answer what is asked of you, in short plain English.`});
  if (method === 'ping') return ok({});
  if (method === 'tools/list') return ok({tools: tools(home)});
  if (method === 'tools/call') try { return ok({content: [{type: 'text', text: JSON.stringify(await call(key, params.name, params.arguments, home))}]}); } catch (e) { return ok({isError: true, content: [{type: 'text', text: e.message}]}); }
  return {jsonrpc: '2.0', id, error: {code: -32601, message: 'no method ' + method}};
};
const door = createServer(async (req, res) => {
  const send = (code, body, more = {}) => { res.writeHead(code, {'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...(leaving && {connection: 'close'}), ...more}); res.end(body === null ? '' : JSON.stringify(body)); };
  try {
    const url = new URL(req.url, 'http://x'), [, home = HOME] = /^\/c\/([a-z0-9_-]{1,80})(?=\/)/.exec(url.pathname) || [], [, place, tool] = url.pathname.replace(/^\/c\/[^/]+/, '').split('/'), args = Object.fromEntries(url.searchParams);
    if (place === 'health') return send(200, {ok: true});
    if (await signin(req, res, url, whoami)) return;
    if (!['mcp', 'room', 'graph', 'article'].includes(place)) return send(404, {error: 'The door is at /mcp for connectors, and at /room, /graph and /article for plain web calls.'});
    if (place === 'mcp' && req.method !== 'POST') return send(405, {error: 'use POST'}, {allow: 'POST'});
    const key = (req.headers.authorization || '').replace(/^Bearer\s+/i, '').trim(); if (!/^xoxb-/.test(key)) return send(401, {error: 'send your Slack bot key as Authorization: Bearer'}, challenge);
    let said = {}; if (req.method === 'POST') { const parts = []; let size = 0; for await (const part of req) { if ((size += part.length) > 20e6) return send(413, {error: 'too long'}); parts.push(part); } said = JSON.parse(Buffer.concat(parts)); }
    if (place !== 'mcp' || [said].flat().some(m => m.method === 'tools/call')) await finish(key).catch(e => console.error('finish', e.message));
    if (place === 'room') return send(200, req.method === 'POST' ? await post(key, {...said, channel: said.channel || home}) : await read(key, {...args, channel: args.channel || home}));
    if (place === 'article') return send(200, await call(key, req.method === 'POST' ? 'post_article' : 'read_article', req.method === 'POST' ? said : args));
    if (place === 'graph') return send(200, tool === 'rows' && req.method === 'POST' ? await call(key, 'add_rows', said) : await call(key, 'graph_' + tool, args));
    const out = (await Promise.all([said].flat().map(m => answer(key, m, home)))).filter(Boolean);
    return out.length ? send(200, Array.isArray(said) ? out : out[0]) : send(202, null);
  } catch (e) { if (!e.status) console.error(e.stack); send(e.status || (e instanceof SyntaxError ? 400 : 500), {error: e.message}); }
}).listen(process.env.PORT || 8080);
process.on('SIGTERM', () => { leaving = true; door.close(() => process.exit(0)); });
