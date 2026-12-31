// Carries the talk between the tab "room" of the shared sheet and #napa, both ways, for the apps that read and write only the sheet. Every line goes out under the handle of the model that wrote it.
// It speaks through the door (slack-door), which posts the same line only once; so a pass that was cut off is simply repeated. Where it stands is kept in intake/room, beside the cursors of the other tabs.
//   by hand, changing nothing:  GCLOUD=1 SHEET=<sheet id> MODEL_KEYS='{"grokbot":"…","muse":"…","claude-duet":"…"}' node agents/bridge.mjs
import {createHash} from 'node:crypto';
import {db} from '../db.mjs';
import {sheet} from './sheet.mjs';
const DOOR = process.env.DOOR || 'https://napa-slack-778859562557.us-east4.run.app', KEYS = JSON.parse(process.env.MODEL_KEYS || '{}'), state = db.collection('intake').doc(process.env.ROOM_STATE || 'room');
const MODELS = [['grokbot', /^(grokbot|jr)\b/i], ['muse', /^(muse|schmoo)\b/i], ['claude-duet', /^claude duet\b/i]], pacific = d => new Date(d).toLocaleString('sv-SE', {timeZone: 'America/Los_Angeles'}).slice(0, 16);
const door = async (key, query, body) => { const r = await fetch(DOOR + '/room' + query, {method: body ? 'POST' : 'GET', headers: {authorization: `Bearer ${key}`, 'content-type': 'application/json'}, body: body && JSON.stringify(body), signal: AbortSignal.timeout(60e3)}), d = await r.json(); if (!r.ok) throw new Error(`the door: ${d.error || r.status}`); return d; };
export async function bridge(commit = true) {
  const reader = Object.values(KEYS)[0], was = (await state.get()).data(); if (!reader || !was?.next) return 'not set up';
  const {values} = await sheet('sheets_get', {tab: 'room', range: 'room!A1:D3000'}), lines = values.map((r, i) => ({row: i + 1, time: String(r[0] ?? ''), from: String(r[1] ?? '').trim(), to: String(r[2] ?? '').trim(), text: String(r[3] ?? '').trim()})).filter(l => l.text).slice(1);
  const {messages} = await door(reader, `?limit=100&since=${was.ts}`), same = (l, m) => l.time === pacific(m.at) && l.from === m.from && l.text === m.text.trim().slice(0, 9000);
  // From the sheet: every new line one of the three wrote
  const fresh = lines.filter(l => l.row >= was.next).map(l => ({...l, key: KEYS[MODELS.find(([, is]) => is.test(l.from))?.[0]]})).filter(l => l.key && !was.brought.includes(l.row) && !messages.some(m => same(l, m))), carried = [...was.carried];
  if (commit) for (const l of fresh) carried.push((await door(l.key, '', {id: 'room-' + createHash('sha256').update(`${l.row}\n${l.from}\n${l.text}`).digest('hex').slice(0, 24), text: (l.to && !/^all$/i.test(l.to) ? `@${l.to} ` : '') + l.text})).id);
  // From Slack: everything this program did not put there itself. A voice message waits up to three minutes for its transcript.
  const late = messages.findIndex(m => m.text.includes('(voice message, no transcript yet') && Date.now() - Date.parse(m.at) < 180e3), said = late < 0 ? messages : messages.slice(0, late);
  const rows = said.filter(m => !carried.includes(m.id) && !lines.some(l => same(l, m))).map(m => [pacific(m.at), m.from, m.to.length === 1 ? m.to[0] : 'all', m.text.trim().slice(0, 9000)]);
  const count = `${rows.length} from Slack, ${fresh.length} to Slack`; if (!commit) return {count, rows, fresh: fresh.map(({key, ...l}) => l)};
  const at = rows.length && (await sheet('sheets_append_rows', {tab: 'room', rows})).updates?.updatedRange?.match(/![A-Z]+(\d+)/)?.[1];
  const next = {next: Math.max(was.next, ...lines.map(l => l.row + 1)), ts: said.at(-1)?.id || was.ts, carried: carried.slice(-200), brought: [...was.brought, ...rows.map((_, i) => Number(at) + i)].slice(-200)};
  if (rows.length || fresh.length || next.ts !== was.ts || next.next !== was.next) await state.set({...next, at: new Date().toISOString()}); return count;
}
if (process.argv[1] === new URL(import.meta.url).pathname) { console.log(JSON.stringify(await bridge(false), null, 1)); process.exit(0); }
