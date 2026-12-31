// Small helpers the column maps share.
import {apn} from '../lib.mjs';
export const parcels = s => [...new Set((String(s || '').match(/\b\d{3}-\d{3}-\d{3}\b/g) || []).map(apn))].map(a => 'parcel:' + a).join('; ');
export const mail = s => { const m = String(s || '').match(/#all\/([0-9a-f]+)/); return m ? 'gmail:message:' + m[1] : s; };
export const grade = s => /^(VERIFIED|SUPPORTED)/i.test(s) ? 'documented' : /^CONTRADICT/i.test(s) ? 'contradicted' : /^(NON-FINDING|NEGATIVE)/i.test(s) ? 'verified_absent' : 'unresolved';
// Mail links become message ids.
export const clean = s => typeof s !== 'string' ? s : s.replace(/https:\/\/mail\.google\.com\/\S*?#\w+\/(\w+)/g, 'gmail:message:$1');
const kept = new Set(['id', 'from', 'to', 'relation', 'links', 'about', 'sha256', 'type', 'date']);
export const safe = made => typeof made === 'string' ? made : made.map(([tab, r, asis = '']) => [tab, Object.fromEntries(Object.entries(r).map(([k, v]) => [k, kept.has(k) || k === asis ? v : clean(v)]))]);
// One file per sheet, made by sheets/tojsonl.py: {tab, row, h: cells by column name, v: cells by position}. `tabs` gives a function or a reason per tab.
export const bySheet = tabs => ({tab, row, h, v, ...more}) => { const f = tabs[tab]; return !f ? 'tab not mapped: ' + tab : typeof f === 'string' ? f : safe(f(h, v, row, `${tab.replace(/_+/g, ' ')}, row ${row}`, more)); };
// Notes of the research on what a record leaves open, said as an open point (laws 3 to 5): the fact stays, the argument goes. Not for the words of a document.
const said = s => typeof s !== 'string' ? s : [[/\bnot proof that no ([^.;]+?) exists\b/gi, 'a $1 may exist'], [/,? not a finding of wrongdoing\b/gi, ''], [/\b(is|are) not (?:proof|evidence) (?:of|that)\b/gi, (m, v) => /^is/i.test(v) ? 'leaves open' : 'leave open'], [/\b(is|are) not (?:yet )?(?:proven|established) by\b/gi, '$1 open in'], [/\b(is|are) not (?:yet )?(?:proven|established)\b/gi, '$1 open'], [/\b(does|do|did) not (?:by (?:itself|themselves) |alone |necessarily )?(?:prove|establish|imply)\b/gi, (m, v) => ({does: 'leaves', do: 'leave', did: 'left'})[v.toLowerCase()] + ' open'],
  [/\bcannot (?:by itself |alone )?(?:prove|establish) it either way\b/gi, 'leaves it open'], [/\bcannot (?:by itself |alone )?(?:prove|establish)\b/gi, 'leaves open'], [/\balone (?:does|do) not (?:resolve|settle|show|identify|place)\b/gi, 'alone leaves open'], [/\balone (is|are) not\b/gi, 'alone $1 less than'], [/,? \bnot proof (?:of|that)\b/gi, ', leaving open'], [/\binnocent explanations: /gi, 'To check: '], [/\binnocent explanation\b/gi, 'explanation']].reduce((t, [a, b]) => t.replace(a, b), s);
export const open = made => typeof made === 'string' ? made : made.map(([tab, o, asis]) => [tab, /benefit of the doubt/.test(o.text) ? {...o, quote: o.text} : Object.fromEntries(Object.entries(o).map(([k, v]) => [k, k !== asis && /^(text|name|title|note|outstanding|next_check|correction)$/.test(k) ? said(v) : v])), asis]);
