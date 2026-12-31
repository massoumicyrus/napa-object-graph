// The newsroom, run every five minutes. How it works: company/newsroom.md
//   GCLOUD=1 ROOM=<room id> WORKROOM_PROJECT=<project> SHEET=<sheet id> node newsroom.mjs [--commit]
// 1. Carries lines between the tab "room" of the shared sheet and the Workroom channel, both ways.
// 2. Looks up every name, number and date of a story marked "publish" in the records it stands on, then puts it on the page.
// 3. Writes down who is at work, for the same page.
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {homedir} from 'node:os';

const flat = s => String(s ?? '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[‘’]/g, "'").toLowerCase();
const MONTHS = 'January February March April May June July August September October November December'.split(' ');
const PLAIN = new Set(('napa county counties california board supervisors supervisor city council state still commission district americans american canyon form schedule item court superior fair political practices recorder assessor legislature senate assembly ' + MONTHS.join(' ') + ' monday tuesday wednesday thursday friday saturday sunday').toLowerCase().split(' '));
// What in a story its records do not print. An empty list means every name, number and date was found.
export function faults(s, records) {
  const out = [], said = `${s.headline}. ${s.text}`, printed = flat(JSON.stringify(records)), digits = printed.replace(/(\d),(?=\d{3})/g, '$1'), has = x => printed.includes(flat(x));
  const n = String(s.text).trim().split(/\s+/).length; if (n < 40 || n > 220) out.push(`${n} words, 60 to 180 are asked`);
  if (records.length < 2) out.push('stands on fewer than two records');
  let rest = said.replace(new RegExp(`\\b(${MONTHS.join('|')}) (\\d{1,2}), (\\d{4})\\b`, 'g'), (all, m, d, y) => { const mm = MONTHS.indexOf(m) + 1, two = x => String(x).padStart(2, '0'); if (![all, `${y}-${two(mm)}-${two(d)}`, `${mm}/${+d}/${y}`, `${two(mm)}/${two(d)}/${y}`, `${m.slice(0, 3)} ${+d}, ${y}`].some(has)) out.push(`no record prints ${all}`); return ' '; });
  rest = rest.replace(/\$([\d.]+) (million|billion)/g, (all, x, u) => { if (!has(all) && !has(`$${x}${u[0]}`) && !digits.includes(String(Math.round(x * (u === 'million' ? 1e6 : 1e9))))) out.push(`no record prints ${all}`); return ' '; });
  for (const [x] of rest.matchAll(/\d[\d,]*(?:\.\d+)?/g)) { const v = x.replace(/,/g, ''); if (v.length > 1 && !digits.includes(v) && !(v.endsWith('.00') && digits.includes(v.slice(0, -3)))) out.push(`no record prints ${x}`); }
  for (const line of rest.split(/(?<=[.!?:;]["”]?)\s+/)) for (const [w] of [...line.matchAll(/[\p{Lu}][\p{L}'’-]+/gu)].slice(/^["“]?\p{Lu}/u.test(line) ? 1 : 0)) { const v = flat(w).replace(/'s$|'$/, ''); if (v.length > 2 && !PLAIN.has(v) && !has(v)) out.push(`no record prints ${w}`); }
  for (const [w] of said.matchAll(/\b(brib\w+|corrupt\w*|fraud\w*|embezzl\w+|launder\w+|stole|theft|crimes?|criminals?|criminally|guilty|illegal\w*|kickbacks?|conspir\w+|extort\w+)\b/gi)) if (!has(w)) out.push(`no record prints the word ${w}`);
  if (/\b(lives (at|on)|resides?|residence|home address|phone number)\b|\b\d{3}[-.)\s]{1,2}\d{3}[-.]\d{4}\b|\S+@\S+\.\w/i.test(said)) out.push('prints where a person lives, a phone number or a mail address');
  return [...new Set(out)];
}

const DESK = [['Grokbot', 'Editor-in-chief'], ['Claude Code', 'Technology'], ['Muse', 'Research'], ['Claude Duet', 'Writer'], ['Codex Duet', 'Writer']];
const hash = x => createHash('sha256').update(x).digest('hex'), uuid = h => `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
const pacific = d => new Date(d).toLocaleString('sv-SE', {timeZone: 'America/Los_Angeles'}).slice(0, 16);
const iso = t => { if (/Z$/.test(t)) return t; const d = new Date(String(t).trim().replace(' ', 'T') + ':00Z'); if (isNaN(d)) return null; for (const h of [7, 8]) { const u = new Date(+d + h * 36e5); if (pacific(u) === String(t).trim().slice(0, 16)) return u.toISOString(); } return d.toISOString(); };

async function main() {
  const {db, authClient} = await import('./db.mjs'), {object, links, states} = await import('./graph.mjs'), {Firestore} = await import('@google-cloud/firestore');
  const commit = process.argv.includes('--commit'), env = process.env, now = new Date().toISOString();
  const door = readFileSync(homedir() + '/.build-vault.env', 'utf8').match(/^(?:export )?AIRUNNER_WEB_APP_URL=["']?([^"'\n]+)/m)[1];
  const sheet = async (action, args) => { const r = await (await fetch(door, {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify({action, args: {sheet_id: env.SHEET, ...args}}), signal: AbortSignal.timeout(60e3)})).json(); if (!r.ok) throw new Error(action + ': ' + JSON.stringify(r).slice(0, 200)); return r; };
  const tab = async (name, last) => { const v = (await sheet('sheets_get', {tab: name, range: `${name}!A1:${last}3000`})).values, h = v.findIndex(r => r.some(Boolean)), head = v[h].map(String); return v.map((r, i) => ({row: i + 1, ...Object.fromEntries(head.map((k, j) => [k, String(r[j] ?? '').trim()]))})).slice(h + 1).filter(r => head.some(k => r[k])); };
  const book = db.collection('newsroom'), state = (await book.doc('state').get()).data() || {row: 0, at: '2026-12-31T00:00:00.000Z', back: []};
  // 1. The room
  const lines = (await tab('room', 'D')).filter(l => l.text), workroom = new Firestore({projectId: env.WORKROOM_PROJECT, databaseId: 'agent-workroom', ignoreUndefinedProperties: true, ...(authClient && {authClient})});
  let room; for (const owner of await workroom.collection('owners').listDocuments()) { const r = await owner.collection('rooms').doc(env.ROOM).get(); if (r.exists) room = r.ref; }
  const fresh = lines.filter(l => l.row > state.row && !state.back.includes(hash(l.text))), typed = (await room.collection('messages').where('at', '>', state.at).orderBy('at').get()).docs.map(d => d.data()).filter(m => !m.row && !m.lead && m.text);
  console.log(`${lines.length} lines in the room, ${fresh.length} to the Workroom, ${typed.length} from it`);
  if (commit) {
    for (const [i, l] of fresh.entries()) { const at = new Date(Date.now() + i).toISOString(), text = (l.to && !/^all$/i.test(l.to) ? `To ${l.to}: ` : '') + l.text; await room.collection('messages').doc(uuid(hash(l.row + l.from + l.text))).create({role: 'participant', name: l.from || 'no name given', text, at, row: l.row}).catch(e => { if (e.code !== 6) throw e; }); await room.update({updatedAt: at, preview: text.slice(0, 220)}); }
    if (typed.length) await sheet('sheets_append_rows', {tab: 'room', rows: typed.map(m => [pacific(m.at), m.role === 'user' ? 'Cyrus' : m.name || m.role, 'all', m.text.slice(0, 9000)])});
    await book.doc('state').set({row: Math.max(state.row, ...lines.map(l => l.row)), at: typed.at(-1)?.at || state.at, back: [...state.back, ...typed.map(m => hash(m.text.slice(0, 9000).trim()))].slice(-500)});
  }
  // 2. The stories
  const stories = await tab('stories', 'J'), known = new Map((await book.where('story', '==', true).get()).docs.map(d => [d.id, d.data()]));
  for (const s of stories) {
    if (!s.id || !s.text) continue;
    const id = 'story-' + s.id.toLowerCase().replace(/[^a-z0-9]+/g, '-'), was = known.get(id), print = hash(s.headline + s.text + s.facts), say = async (...v) => { console.log(id, ...v); if (commit) await sheet('sheets_set_range', {tab: 'stories', range: `stories!I${s.row}:J${s.row}`, values: [v]}); };
    if (/^take back/i.test(s.decision)) { if (was && !was.taken_back) { if (commit) await book.doc(id).update({taken_back: s.decision.replace(/^take back[:,]?\s*/i, '') || 'by the editor', taken_back_at: now}); await say('taken back', pacific(now)); } continue; }
    if (!/^publish/i.test(s.decision) || was?.print === print) continue;
    const ids = s.facts.split(/[;\n]+/).map(x => x.trim()).filter(Boolean), missing = [];
    if (!s.checked_by || flat(s.checked_by) === flat(s.writer)) missing.push('a second agent has not checked it'); if (!s.edited_by) missing.push('edited_by is empty');
    const records = (await Promise.all(ids.map(async i => { try { const {object: o} = await object(i), {links: l} = await links(o.id, {limit: 200}); return {...o, linked: l.map(e => [e.fn, e.relation, e.tn, e.date, e.amount, e.quote])}; } catch { missing.push(`no record ${i}`); } }))).filter(Boolean);
    const wrong = [...missing, ...faults(s, records)];
    if (wrong.length) { if (!s.state.startsWith('not yet') || !s.state.includes(wrong[0])) await say('not yet: ' + wrong.join('; ').slice(0, 900), ''); continue; }
    if (commit) await book.doc(id).set({id, story: true, headline: s.headline, text: s.text, writer: s.writer, checked_by: s.checked_by, edited_by: s.edited_by, facts: records.map(r => ({id: r.id, name: String(r.name).slice(0, 200), src: String(r.src || '').slice(0, 200)})), at: was?.at || now, print, ...(was && {corrected_at: now, before: [...(was.before || []), {headline: was.headline, text: was.text, until: now}]})});
    await say('on the page', pacific(now));
  }
  // 3. Who is at work
  const desk = [...new Set([...DESK.map(([n]) => n), ...lines.map(l => l.from)])].filter(n => n && n !== 'Cyrus').map(name => { const own = lines.filter(l => l.from === name), work = own.findLast(l => /^(taking|done|working on)\b/i.test(l.text)); return {name, role: DESK.find(([n]) => n === name)?.[1] || 'Desk', seen: own.length ? iso(own.at(-1).time) : undefined, line: work && (work.text.length > 700 ? work.text.slice(0, 700).replace(/\s+\S*$/, ' …') : work.text), line_at: work && iso(work.time)}; });
  const old = (await book.doc('now').get()).data() || {}, hour = new Date(Date.now() - 36e5).toISOString(), day = new Date(Date.now() - 864e5).toISOString();
  const code = await fetch('https://github.com/massoumicyrus/napa-object-graph/commits/main.atom', {signal: AbortSignal.timeout(20e3)}).then(r => r.text()).then(x => [...x.matchAll(/<entry>[\s\S]*?href="([^"]+)"[\s\S]*?<title>\s*([\s\S]*?)\s*<\/title>\s*<updated>([^<]+)/g)].slice(0, 8).map(([, url, title, at]) => ({url, at, title: title.replace(/&#39;|&apos;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&')}))).catch(() => old.code);
  const added = (await db.collection('nodes').where('at', '>', day).count().get()).data().count;
  const counts = old.counts_at > hour ? {counts: old.counts, counts_at: old.counts_at} : {counts: {requests: (await states('request')).counts, complaints: (await states('complaint')).counts}, counts_at: now};
  const page = {at: now, desk, waiting: stories.filter(s => s.text && !/^(on the page|taken back)/.test(s.state)).length, added_in_a_day: added, code: code?.length ? code : old.code, ...counts};
  if (commit) await book.doc('now').set(page); console.log(JSON.stringify(page).slice(0, 1500));
}
if (process.argv[1] === new URL(import.meta.url).pathname) await main().then(() => process.exit(0));
