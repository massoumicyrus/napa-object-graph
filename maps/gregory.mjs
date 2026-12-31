// Tab "Gregory, Ryan" of the Napa Total Pull staging sheet. Rows copied from the Staging tab are already loaded; sheets/gregory.py marks them.
import {sha, slug} from '../lib.mjs';
import {bySheet, open} from './shared.mjs';
import staging from './staging.mjs';
export const name = 'gregory', sheet = '1Ud2uiKOSmjxU3gxI_Vsc12sbbWnTKrKpUInFm7uaDTs', author = 'Total pull fleet';
const cols = ['lane', 'record_class', 'jurisdiction', 'filer_entity', 'record_type', 'period_date', 'source', 'source_locator', 'intake_timestamp_utc', 'local_original_path', 'status'];
const stamp = /^\d{4}-\d\d-\d\dT/, day = s => (String(s).match(/^\d{4}(-\d\d(-\d\d)?)?$/) || [''])[0];
const said = s => /NEGATIVE|ZERO/i.test(s) ? 'verified_absent' : /CONTRADICTED/i.test(s) ? 'contradicted' : /^(VERIFIED|DOCUMENTED)\b/i.test(s) ? 'documented' : 'unresolved';
const tabs = bySheet({Gregory__Ryan: (h, cells, row, at, more) => {
  if (more.copy) return `copy of a loaded row of the Staging tab: row ${more.copy}`;
  const v = Array.from({length: 13}, (_, i) => String(cells[i] || '').trim()), text = v[4], who = 'person:gregory';
  if (v[1] === 'Graph edge') {
    const m = text.match(/^(\S+) \((.*?)\) --(.+?)--> (\S+) \((.*)\)$/); if (!m) return 'graph edge that cannot be read: ' + text.slice(0, 80);
    const relation = slug(m[3].split(/[(;:,]|\s\w{3} \d{1,2} \d{4}$/)[0]).slice(0, 60).replace(/-+$/, '').replace(/-/g, '_');
    return [['edge', {from: m[1], relation, to: m[4], date: day(v[5]), source: v[6] || v[9], locator: at, note: [m[3] === relation ? '' : m[3], day(v[5]) ? '' : v[5]].filter(Boolean).join(' | ')}]];
  }
  if (/^Graph (fact|object)$/.test(v[1])) return [['fact', {id: 'finding:gregory:' + sha(text + v[7]).slice(0, 16), type: 'finding', text, source: v[6], locator: `${at}; ${v[7]}`, date: day(v[5]), about: who, evidence: 'unresolved', category: v[1]}]];
  if (stamp.test(v[10])) { // one empty column more than the other rows
    if (/^Form 700/.test(v[1])) return [['fact', {id: 'fact:gregory:' + sha(v.join('|')).slice(0, 16), type: 'form_700_item', text: `${v[3]}, Form 700: ${v[5]}${v[4] ? ': ' + v[4] : ''}${v[7] ? ', $' + v[7] : ''}`, counterparty: v[4], names: v[4], schedule: (v[5].match(/Schedule ([A-E](?:-\d)?)/) || [])[1], amount: Number(v[7]) || '', date: day(v[6]), source: v[8], locator: `${v[9]} (${at})`, about: who, evidence: 'documented'}]];
    return staging(Object.fromEntries(cols.map((c, i) => [c, i < 3 ? v[i] : i === 3 ? v[3] || v[4] : v[i + 1] === undefined ? '' : i === 4 ? [v[5], v[4] && v[3] && 'counterparty: ' + v[4]].filter(Boolean).join(' | ') : {period_date: v[6], source: v[8], source_locator: v[9], intake_timestamp_utc: v[10]}[c] || ''])));
  }
  {
    const file = v[1] === 'recusal-census' && (v[7].match(/File (\d\d-\d+)/) || [])[1], late = stamp.test(v[9]);
    return [['fact', {id: 'finding:gregory:' + sha([v[0], v[1], v[3], v[4], v[5], v[7]].join('|')).slice(0, 16), type: v[1] === 'CORRECTION' ? 'finding_revision' : 'finding', name: `${v[3]}: ${v[1]}`, text: [text, v[1] === 'recusal-census' ? `${v[5]}, ${v[7]}` : /^[\w_-]+( [\w_-]+){0,3}$/.test(text) || !text ? v[6] : ''].filter(Boolean).join('. '), date: day(v[5]), period: day(v[5]) ? '' : v[5], source: v[6] || v[7] || v[9], locator: [v[7], late ? '' : v[9], at].filter(Boolean).join('; '), category: v[1], round: v[0], audit_status: v[10], evidence: said(v[10] || v[1]), about: who, links: file ? `on_matter>matter:${v[5]}-${file}` : ''}]];
  }
}});
export default row => open(tabs(row));
