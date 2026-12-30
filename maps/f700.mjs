// Form 700 staging sheet. Filings carry the portal's own filing number; schedule items are read from scans and stay unresolved until checked against the PDF.
import {bySheet} from './shared.mjs';
export const name = 'f700', sheet = '1M2ZT4_axv2x0X_0hAewN7eOWgUE1dA_Vz5lfjN45Np8', author = 'Napa Form 700 staging sheet';
const filings = new Map(), book = 'sheet:' + sheet, day = s => (String(s || '').match(/^(\d\d)\/(\d\d)\/(\d{4})$/) || []).slice(1).reduce((a, x, i) => [a[0], a[1], a[2]].map((y, k) => k === [1, 2, 0][i] ? x : y), []).join('-');
const officer = {P0001: 'person:dillon', P0002: 'person:gregory', P0003: 'person:alfredo-pedroza', P0004: 'person:ramos', P0005: 'person:wagenknecht'}; // the five Supervisors, by office on the filing
export {officer};
const source = 'Napa County DisclosureDocs (SouthTech), Form 700';
export default bySheet({
  Filings: (h, v, row, at) => {
    const key = (h.source_url.match(/form_key=(\d+)/) || [])[1], id = key ? 'f700:napa-county:' + key : 'doc:' + h.sha256; filings.set(h.filing_id, {id, who: officer[h.filer_id]});
    return [['record', {id, type: 'form_700', title: `Form 700, ${h.statement_year}: ${h.filer} (${h.position})`, agency: h.agency, number: key, year: h.statement_year, statement: h.form_type, date: day(h.filed_date), sha256: h.sha256, bytes: h.bytes, read_by_ocr: h.ocr, source: key ? source : 'Form 700 PDF, local copy: ' + h.original_pdf_path.split('/').pop(), locator: `${at} (${h.filing_id})`, names: h.filer, links: 'named_in>' + book}],
      ['record', {id: book, type: 'google_workbook', title: 'Napa Form 700 staging sheet', source: 'Google Sheet ' + sheet, url: 'https://docs.google.com/spreadsheets/d/' + sheet}],
      ['edge', {from: id, relation: 'filed_by', to: officer[h.filer_id], date: day(h.filed_date), source, locator: at, note: `filer on the form: ${h.filer}; position: ${h.position}, ${h.agency}`}]];
  },
  Schedule_items: (h, v, row, at) => {
    const f = filings.get(h.filing_id), seen = h.schedule === 'gazetteer', what = {'A-1': 'investment', 'A-2': 'business interest', B: 'real property', C: 'income', D: 'gift', E: 'travel payment', loan: 'loan'}[h.schedule];
    return [['fact', {id: `fact:f700:${h.filing_id}:${row}`, type: seen ? 'form_700_mention' : 'form_700_item', name: `${h.filer}, Form 700 ${h.statement_year}: ${h.counterparty_raw || h.counterparty_normalized}`, text: seen ? `The name ${h.counterparty_normalized} appears in the scanned text of ${h.filer}'s Form 700 for ${h.statement_year} (${h.position})` : `${h.filer} reported on Form 700 for ${h.statement_year} (${h.position}), ${what ? `Schedule ${h.schedule} (${what})` : 'schedule not read'}: ${h.counterparty_raw || h.counterparty_normalized}${h.value_or_income_or_gift_range ? ', ' + h.value_or_income_or_gift_range : ''}`, quote: h.raw_text, schedule: seen ? '' : h.schedule, counterparty: h.counterparty_normalized, business_activity: h.business_activity, amount_range: h.value_or_income_or_gift_range, city: h.city_only, apn: h.apn, acquired: h.acquired, disposed: h.disposed, year: h.statement_year, names: h.counterparty_normalized, possible_match: h.matched_graph_node_id && `${h.matched_graph_node_id} (${h.match_confidence}, by name only)`, evidence: 'unresolved', source: 'Form 700 read from the PDF by script', locator: `${at}, filing ${h.filing_id}`, about: f.who, links: 'reported_in>' + f.id}]];
  },
  Proposed_edges: (h, v, row, at) => {
    if (h.relation !== 'held_position') return 'repeats a row of the Schedule_items tab';
    const f = filings.get(h.filing_id_evidence), [post, body] = h.target.split(' @ ');
    return [['fact', {id: `fact:f700:position:${row}`, type: 'position', name: `${h.source}: ${post}, ${body}`, text: `${h.source} filed Form 700 as ${post} of ${body}`, position: post, agency: body, year: (h.evidence.match(/(\d{4}) filed/) || [])[1], source, locator: at, about: f.who, names: body, links: 'reported_in>' + f.id}]];
  },
  Conflicts_and_fuzzy_matches: (h, v, row, at) => [['fact', {id: `finding:f700:match:${row}`, type: 'possible_match', name: `${h.subject}: ${h.kind}`, text: `${h.subject}: ${h.note}`, category: h.kind, evidence: 'unresolved', possible_match: h.graph_node_id, names: h.subject, source: 'Napa Form 700 staging sheet, name comparison', locator: at, links: 'named_in>' + book}]],
  README: (h, v, row, at) => !/^(Coverage caveat|Supervisor 2025)/.test(h.Field) ? 'note about the sheet itself' : [['fact', {id: `finding:f700:readme:${row}`, type: 'evidence_gap', name: h.Field, text: `${h.Field}: ${h.Value}`, evidence: 'unresolved', source: 'Napa Form 700 staging sheet', locator: at, links: 'named_in>' + book}]],
  Filers: 'summary of the Filings tab', Positions: 'summary of the Filings tab', Counterparties: 'summary of the Schedule_items tab; its graph matches are by name only',
});
