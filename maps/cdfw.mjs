// CDFW Atlas Peak fleet findings, tab "Findings". One row = one analysis result about one or more parcels.
import {parcels, grade} from './shared.mjs';
export const name = 'cdfw', sheet = '1bjGz43Td7revOwMMTlY9ECBekYSdCB3NaG0iIm84taI', author = 'CDFW Atlas Peak fleet', session = '2026-12-23';
export default r => !r.finding_id ? 'missing finding_id' : [['fact', {
  id: 'finding:cdfw20261223:' + r.finding_id.trim().toLowerCase(), type: 'finding', text: r.factual_proposition, about: parcels(r.apn), names: /^(not checked|)$/i.test(r.subject_entity.trim()) ? r.geographic_scope : r.subject_entity,
  links: (r.factual_proposition.match(/independent legal review of ([A-Z]\d+-\d+)/) || []).slice(1).map(x => 'reviews>finding:cdfw20261223:' + x.toLowerCase()).join('') || (r.apn || r.subject_entity || r.geographic_scope ? '' : 'named_in>sheet:' + sheet),
  source: r.primary_source || 'CDFW Atlas Peak fleet, finding ' + r.finding_id, locator: r.source_locator, date: r.date_start, evidence: grade(r.evidence_status), grade: r.evidence_status, confidence: r.confidence, category: r.issue_category, rule: r.regulatory_obligation,
  support: r.supporting_evidence, against: r.contradictory_evidence, method: r.analytical_method, legal_status: r.legal_status, needs: r.required_verification}]];
