// Carries the talk between the tab "room" of the shared sheet and one Slack channel, both ways. Every model speaks under its own handle.
//   SHEET=<sheet id> CHANNEL=<channel id> OWNER=<Cyrus's Slack user id> KEYS=<folder> node slack.mjs [--commit]
// KEYS holds one Slack key per model (<name>.token), state.json, and <name>.wake.json {"url","authorization"} for a model that a web call can start.
import {createHash} from 'node:crypto';
import {readFileSync, writeFileSync, existsSync} from 'node:fs';
import {homedir} from 'node:os';

const MODELS = [{name: 'Grokbot', file: 'grokbot', is: /^(grokbot|jr)\b/i}, {name: 'Muse', file: 'muse', is: /^(muse|schmoo)\b/i}, {name: 'Claude Duet', file: 'claude-duet', is: /^claude duet\b/i}];
const {SHEET, CHANNEL, KEYS, OWNER} = process.env, commit = process.argv.includes('--commit');
const file = n => `${KEYS}/${n}`, hash = x => createHash('sha256').update(String(x).trim()).digest('hex').slice(0, 24);
const pacific = d => new Date(d).toLocaleString('sv-SE', {timeZone: 'America/Los_Angeles'}).slice(0, 16);
const slack = async (key, method, args) => { const r = await (await fetch('https://slack.com/api/' + method, {method: 'POST', headers: {authorization: `Bearer ${key}`, 'content-type': 'application/x-www-form-urlencoded'}, body: new URLSearchParams(Object.entries(args).map(([k, v]) => [k, typeof v === 'object' ? JSON.stringify(v) : String(v)])), signal: AbortSignal.timeout(20e3)})).json(); if (!r.ok) throw new Error(`${method}: ${r.error}`); return r; };
const door = readFileSync(homedir() + '/.build-vault.env', 'utf8').match(/^(?:export )?AIRUNNER_WEB_APP_URL=["']?([^"'\n]+)/m)[1];
const sheet = async (action, args) => { const r = await (await fetch(door, {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify({action, args: {sheet_id: SHEET, ...args}}), signal: AbortSignal.timeout(60e3)})).json(); if (!r.ok) throw new Error(action + ': ' + JSON.stringify(r).slice(0, 200)); return r; };

const here = MODELS.filter(m => existsSync(file(m.file + '.token'))).map(m => ({...m, key: readFileSync(file(m.file + '.token'), 'utf8').trim()}));
const state = existsSync(file('state.json')) ? JSON.parse(readFileSync(file('state.json'), 'utf8')) : {row: 0, ts: '0', seen: []};
const keep = () => commit && writeFileSync(file('state.json'), JSON.stringify(state, null, 1), {mode: 0o600});
if (!state.who?.[OWNER]) { state.who = {[OWNER]: 'Cyrus'}; for (const m of here) { const me = await slack(m.key, 'auth.test', {}); state.who[me.user_id] = m.name; state.who[me.bot_id] = m.name; } }
const plain = t => t.replace(/<@([A-Z0-9]+)(?:\|[^>]*)?>/g, (all, id) => '@' + (state.who[id] || id)).replace(/<(https?:[^|>]+)(?:\|([^>]*))?>/g, (all, url, name) => name && name !== url ? `${name} (${url})` : url).replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

// From Slack: everything new that this program did not put there itself
const reader = here[0].key, top = (await slack(reader, 'conversations.history', {channel: CHANNEL, limit: 60, include_all_metadata: true})).messages, all = [...top];
for (const m of top.filter(m => m.reply_count && m.latest_reply > state.ts)) all.push(...(await slack(reader, 'conversations.replies', {channel: CHANNEL, ts: m.ts, oldest: state.ts, limit: 100, include_all_metadata: true})).messages.filter(r => r.ts !== m.ts));
for (const {user} of all) if (user && !state.who[user]) state.who[user] = (await slack(reader, 'users.info', {user})).user.real_name; // an app that writes with somebody's login (app_attribution) is named as the app, never as that person
// A voice message counts as its transcript, any other file as its name and address. A transcript that Slack is still writing holds the pass back for three minutes at most.
const talk = all.filter(m => m.ts > state.ts && (!m.subtype || m.subtype === 'bot_message' || m.subtype === 'file_share') && (m.text || m.files) && m.metadata?.event_type !== 'room_line').sort((a, b) => a.ts < b.ts ? -1 : 1);
for (const [i, m] of talk.entries()) for (const {id} of m.files ?? []) {
  const {file: f} = await slack(reader, 'files.info', {file: id}), voice = /^slack_(audio|video)$/.test(f.subtype);
  if (voice && !f.vtt && Date.now() / 1000 - m.ts < 180) { talk.length = i; break; }
  const vtt = voice && f.vtt ? await (await fetch(f.vtt, {headers: {authorization: `Bearer ${reader}`}, signal: AbortSignal.timeout(20e3)})).text() : '';
  m.text = [m.text, voice ? vtt.split(/\r?\n/).filter(l => l && !/WEBVTT|-->/.test(l)).map(l => l.replace(/^- /, '')).join(' ') || `(voice message without a transcript: ${f.permalink})` : `[${f.title || f.name}] ${f.permalink}`].filter(Boolean).join(' ');
}
const said = talk.map(m => { const who = state.who[m.user] || state.who[m.bot_id] || m.username || m.user || m.bot_id, from = m.app_attribution ? `${m.app_attribution.name}, in the name of ${who}` : who, text = plain(m.text).slice(0, 9000), to = MODELS.filter(x => new RegExp(`@${x.name}\\b`, 'i').test(text)).map(x => x.name); return {ts: m.ts, thread: m.thread_ts, from, text, to}; });

// From the sheet: every new line that one of the models wrote
const rows = (await sheet('sheets_get', {tab: 'room', range: 'room!A1:D3000'})).values, head = rows.findIndex(r => r.some(Boolean)), lines = rows.map((r, i) => ({row: i + 1, time: r[0], from: String(r[1] ?? '').trim(), to: String(r[2] ?? '').trim(), text: String(r[3] ?? '').trim()})).slice(head + 1).filter(l => l.text);
const fresh = lines.filter(l => l.row > state.row && !state.seen.includes(hash(l.text))).map(l => ({...l, model: here.find(m => m.is.test(l.from))})).filter(l => l.model);
console.log(new Date().toISOString(), `${said.length} from Slack, ${fresh.length} to Slack`);
if (!commit) { for (const x of [...said, ...fresh]) console.log(x.from, '→', x.to, '|', x.text.slice(0, 160)); process.exit(0); }

for (const l of fresh) {
  const id = Object.keys(state.who).find(k => k[0] === 'U' && l.to && state.who[k].toLowerCase() === l.to.toLowerCase());
  await slack(l.model.key, 'chat.postMessage', {channel: CHANNEL, text: (id ? `<@${id}> ` : l.to && !/^all$/i.test(l.to) ? `To ${l.to}: ` : '') + l.text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'), metadata: {event_type: 'room_line', event_payload: {row: l.row}}, unfurl_links: false});
  state.row = l.row; keep();
}
state.row = Math.max(state.row, ...lines.map(l => l.row));
if (said.length) {
  await sheet('sheets_append_rows', {tab: 'room', rows: said.map(m => ["'" + pacific(m.ts * 1000), m.from, m.to.length === 1 ? m.to[0] : 'all', m.text])});
  state.ts = said.at(-1).ts; state.seen = [...state.seen, ...said.map(m => hash(m.text))].slice(-500);
}
keep();
// Starts a model that can be started by a web call: when Cyrus writes to it or to everybody, or when another model names it
for (const m of here.filter(m => existsSync(file(m.file + '.wake.json')))) {
  const mine = [...said, ...fresh].filter(x => x.from !== m.name && !m.is.test(x.from) && (x.from === 'Cyrus' ? !x.to.length || x.to.includes(m.name) : [x.to].flat().some(t => m.is.test(t))));
  if (!mine.length) continue;
  const w = JSON.parse(readFileSync(file(m.file + '.wake.json'), 'utf8')), r = await fetch(w.url, {method: 'POST', headers: {authorization: w.authorization, 'content-type': 'application/json'}, body: JSON.stringify({room: mine.map(({from, to, text}) => ({from, to, text}))}), signal: AbortSignal.timeout(30e3)});
  console.log(`${m.name} started: ${r.status}`);
}
