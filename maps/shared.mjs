// Small helpers the column maps share.
import {readFileSync} from 'node:fs';
import {apn} from '../lib.mjs';
export const parcels = s => [...new Set((String(s || '').match(/\b\d{3}-\d{3}-\d{3}\b/g) || []).map(apn))].map(a => 'parcel:' + a).join('; ');
export const mail = s => { const m = String(s || '').match(/#all\/([0-9a-f]+)/); return m ? 'gmail:message:' + m[1] : s; };
export const grade = s => /^(VERIFIED|SUPPORTED)/i.test(s) ? 'documented' : /^CONTRADICT/i.test(s) ? 'contradicted' : /^(NON-FINDING|NEGATIVE)/i.test(s) ? 'verified_absent' : 'unresolved';
// Mail links become message ids. The only text replaced is listed in sheets/own-address.json, kept outside this repository; a run without that file stops.
let own; const swaps = () => own ||= JSON.parse(readFileSync(new URL('../../sheets/own-address.json', import.meta.url), 'utf8')).map(([a, b]) => [new RegExp(a, 'gi'), b]);
export const clean = s => typeof s !== 'string' ? s : swaps().reduce((t, [a, b]) => t.replace(a, b), s.replace(/https:\/\/mail\.google\.com\/\S*?#\w+\/(\w+)/g, 'gmail:message:$1'));
const kept = new Set(['id', 'from', 'to', 'relation', 'links', 'about', 'sha256', 'type', 'date']);
export const safe = made => typeof made === 'string' ? made : made.map(([tab, r, asis = '']) => [tab, Object.fromEntries(Object.entries(r).map(([k, v]) => [k, kept.has(k) || k === asis ? v : clean(v)]))]);
// One file per sheet, made by sheets/tojsonl.py: {tab, row, h: cells by column name, v: cells by position}. `tabs` gives a function or a reason per tab.
export const bySheet = tabs => ({tab, row, h, v, ...more}) => { const f = tabs[tab]; return !f ? 'tab not mapped: ' + tab : typeof f === 'string' ? f : safe(f(h, v, row, `${tab.replace(/_+/g, ' ')}, row ${row}`, more)); };
