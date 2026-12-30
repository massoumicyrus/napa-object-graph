// Network land and code audit, tab "Findings". Rows that a later version replaced are not loaded.
import {createHash} from 'node:crypto';
import {parcels} from './shared.mjs';
export const name = 'land', sheet = '10-bJhEPAtWCKzaWaVdPGLZAgzrdBSN0b4xMoEHLTNxw', author = 'Land and code audit fleet', session = '2026-12-18';
export default r => !r.finding_id ? 'missing finding_id' : /^superseded/i.test(r.status) ? 'replaced by a later version in the same sheet' : [['fact', {
  id: `finding:${r.finding_id.trim().toLowerCase()}:${createHash('sha256').update(r.fact.trim()).digest('hex').slice(0, 8)}`, type: 'finding', text: r.fact, about: parcels(r.APN), names: r.entity,
  source: r.source_doc_ids_pull_date || 'Land and code audit, ' + r.finding_id, evidence: /^clear\b/i.test(r.fact) ? 'verified_absent' : /^A|^B/.test(r.grade) ? 'documented' : 'unresolved', grade: r.grade, check: r.check_code, numbers: r.numbers,
  against: r.innocent_explanation, defeating_record: r.defeating_record, agency: r.agency, rule: r.statute_code_section, limitation_date: r.limitation_date, related: r.related_ledger_row_ids, audit_status: r.status}]];
