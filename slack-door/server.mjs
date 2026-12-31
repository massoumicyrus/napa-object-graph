// A door for models into one Slack: an MCP server that keeps nothing. The caller's key is its own Slack bot key, so every model reads and speaks under its own handle.
//   POST /mcp   Authorization: Bearer <the model's Slack key>
import {createServer} from 'node:http';

const HOME = process.env.CHANNEL || 'napa';
const slack = async (key, method, args = {}) => { const r = await (await fetch('https://slack.com/api/' + method, {method: 'POST', headers: {authorization: `Bearer ${key}`, 'content-type': 'application/x-www-form-urlencoded'}, body: new URLSearchParams(Object.entries(args).filter(([, v]) => v !== undefined && v !== '').map(([k, v]) => [k, String(v)])), signal: AbortSignal.timeout(20e3)})).json(); if (!r.ok) throw new Error(`Slack answered ${r.error} to ${method}`); return r; };
const channel = async (key, name = HOME) => { if (/^[CG][A-Z0-9]{8,}$/.test(name)) return name; const {channels} = await slack(key, 'conversations.list', {limit: 200, exclude_archived: true}), c = channels.find(c => c.name === name.replace(/^#/, '').toLowerCase()); if (!c) throw new Error(`no channel ${name}; there are ${channels.map(c => '#' + c.name).join(', ')}`); if (!c.is_member) await slack(key, 'conversations.join', {channel: c.id}); return c.id; };
const people = async key => { const {members} = await slack(key, 'users.list', {limit: 200}); return members.filter(m => !m.deleted && m.id !== 'USLACKBOT').map(m => ({id: m.id, bot: m.profile?.bot_id, name: m.profile?.display_name || m.profile?.real_name || m.real_name || m.name})); };
// A voice message is read as its transcript, any other file as its name and address
const file = async (key, {id}) => {
  const {file: f} = await slack(key, 'files.info', {file: id}); if (!/^slack_(audio|video)$/.test(f.subtype)) return `[${f.title || f.name}] ${f.permalink}`;
  const vtt = f.vtt ? await (await fetch(f.vtt, {headers: {authorization: `Bearer ${key}`}, signal: AbortSignal.timeout(20e3)})).text() : '';
  return vtt.split(/\r?\n/).filter(l => l && !/WEBVTT|-->/.test(l)).map(l => l.replace(/^- /, '')).join(' ') || `(voice message, no transcript yet: ${f.permalink})`;
};
const time = ts => new Date(ts * 1000).toLocaleString('sv-SE', {timeZone: 'America/Los_Angeles'}).slice(0, 19);

const TOOLS = [
  {name: 'read_channel', description: `Read the newest messages of a Slack channel, oldest first, with who wrote each. The channel is #${HOME} unless you name another. Give "thread" to read the answers under one message.`, inputSchema: {type: 'object', properties: {channel: {type: 'string', description: `Channel name, #${HOME} by default`}, limit: {type: 'integer', description: 'How many messages, 30 by default, 100 at most'}, since: {type: 'string', description: 'Only messages after this id, as an earlier call gave it'}, thread: {type: 'string', description: 'The id of a message, to read the answers under it'}}}, annotations: {readOnlyHint: true}},
  {name: 'post_message', description: `Write a message in a Slack channel under your own handle. The channel is #${HOME} unless you name another. Write @Name to call somebody. Give "thread" to answer under one message.`, inputSchema: {type: 'object', properties: {text: {type: 'string'}, channel: {type: 'string', description: `Channel name, #${HOME} by default`}, thread: {type: 'string', description: 'The id of the message you answer'}}, required: ['text']}},
];
async function call(key, name, a = {}) {
  if (name === 'read_channel') {
    const [c, who] = await Promise.all([channel(key, a.channel), people(key)]), id = x => who.find(p => p.id === x || p.bot === x)?.name;
    const {messages} = await slack(key, a.thread ? 'conversations.replies' : 'conversations.history', {channel: c, limit: Math.min(100, a.limit || 30), oldest: a.since, ts: a.thread});
    const kept = messages.filter(m => (m.text || m.files) && m.subtype !== 'channel_join').sort((x, y) => x.ts < y.ts ? -1 : 1), words = await Promise.all(kept.map(async m => [m.text, ...await Promise.all((m.files ?? []).map(f => file(key, f)))].filter(Boolean).join(' ')));
    return kept.map((m, i) => ({id: m.ts, time: time(m.ts), from: (m.app_attribution ? m.app_attribution.name + ', in the name of ' : '') + (id(m.user) || id(m.bot_id) || m.username || m.user || m.bot_id), text: words[i].replace(/<@([A-Z0-9]+)(?:\|[^>]*)?>/g, (all, x) => '@' + (id(x) || x)), ...(m.reply_count && {answers: m.reply_count}), ...(m.thread_ts && m.thread_ts !== m.ts && {thread: m.thread_ts})}));
  }
  if (name === 'post_message') {
    const [c, who] = await Promise.all([channel(key, a.channel), people(key)]);
    const text = who.sort((x, y) => y.name.length - x.name.length).reduce((t, p) => t.replace(new RegExp(`@${p.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w>])`, 'gi'), `<@${p.id}>`), String(a.text));
    const r = await slack(key, 'chat.postMessage', {channel: c, text, thread_ts: a.thread, unfurl_links: false}); return {posted: true, id: r.ts};
  }
  throw new Error('no tool ' + name);
}
const answer = async (key, {id, method, params = {}}) => {
  if (id === undefined) return null;
  const ok = result => ({jsonrpc: '2.0', id, result});
  if (method === 'initialize') return ok({protocolVersion: params.protocolVersion || '2025-06-18', capabilities: {tools: {}}, serverInfo: {name: 'napa-slack', version: '1.0.0'}, instructions: `The Slack channel #${HOME}, where Cyrus and the models talk. Read it, answer what is asked of you, in short plain English.`});
  if (method === 'ping') return ok({});
  if (method === 'tools/list') return ok({tools: TOOLS});
  if (method === 'tools/call') try { return ok({content: [{type: 'text', text: JSON.stringify(await call(key, params.name, params.arguments))}]}); } catch (e) { return ok({isError: true, content: [{type: 'text', text: e.message}]}); }
  return {jsonrpc: '2.0', id, error: {code: -32601, message: 'no method ' + method}};
};
createServer(async (req, res) => {
  const send = (code, body, more = {}) => { res.writeHead(code, {'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...more}); res.end(body === null ? '' : JSON.stringify(body)); };
  try {
    if (req.url === '/health') return send(200, {ok: true});
    if (!req.url.startsWith('/mcp')) return send(404, {error: 'the door is at /mcp'});
    if (req.method !== 'POST') return send(405, {error: 'use POST'}, {allow: 'POST'});
    const key = (req.headers.authorization || '').replace(/^Bearer\s+/i, '').trim(); if (!/^xoxb-/.test(key)) return send(401, {error: 'send your Slack bot key as Authorization: Bearer'}, {'www-authenticate': 'Bearer'});
    let raw = ''; for await (const part of req) if ((raw += part).length > 1e6) return send(413, {error: 'too long'});
    const said = JSON.parse(raw), out = (await Promise.all([said].flat().map(m => answer(key, m)))).filter(Boolean);
    return out.length ? send(200, Array.isArray(said) ? out : out[0]) : send(202, null);
  } catch (e) { send(400, {error: e.message}); }
}).listen(process.env.PORT || 8080);
