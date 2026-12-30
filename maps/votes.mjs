// Napa Board votes sheet, all tabs. One motion = one event; each supervisor's vote is a link to it.
import {sha, slug} from '../lib.mjs';
import {bySheet} from './shared.mjs';
export const name = 'votes', sheet = '12gBRMv0C3Z2Q2GLvplN6Bnl_lmzcqukyIxj6Spzxt6M', author = 'Napa Board votes sheet';
const board = 'Napa County Board of Supervisors', first = {Pedroza: 'alfredo', Gregory: 'ryan', Dillon: 'diane', Wagenknecht: 'brad', Ramos: 'belia', Cottrell: 'anne', Gallagher: 'joelle', Manfree: 'amber', Alessio: 'liz'};
const motion = h => `motion:napa-county:${h.Date}:${h['File #'] || 'no-file'}:${sha([h.Motion, h.Item, h.Enactment, h.Result].map(s => String(s || '').trim()).join('|')).slice(0, 10)}`;
const none = s => /^none\.?$/i.test(s || '') ? '' : s;
const event = (h, extra = {}) => ['event', {id: motion(h), type: 'motion', title: `${h.Date} ${h['File #'] || ''}: ${h.Motion || h.Item}`.slice(0, 280), date: h.Date, body: board, item: h['File #'], motion: h.Motion, outcome: none(h.Result), enactment: h.Enactment, text: h.Item, source: `${board} minutes, ${h.Date}`, ...extra}];
export default bySheet({
  Motions: (h, v, row, at) => [event(h, {locator: at, minutes_file: h['Minutes file'], source: `${board} minutes, ${h.Date}${h['Minutes file'] ? ', file ' + h['Minutes file'] : ''}`, voting_yes: h['Voting Yes'], voting_no: none(h['Voting No']), recusals: none(h.Recusals), corrections: none(h['Corrections/Recusals']), excused: h.Excused, links: h['File #'] ? `on_matter>matter:${h.Date}-${h['File #']}` : ''})],
  Votes: (h, v, row, at) => !first[h.Supervisor] ? 'supervisor not known: ' + h.Supervisor : [['edge', {from: `person:${first[h.Supervisor]}-${slug(h.Supervisor)}`, relation: 'vote_' + {Yes: 'aye', Excused: 'excused', Recused: 'recused', No: 'no', Absent: 'absent', Abstain: 'abstain'}[h.Vote], to: motion(h), date: h.Date, quote: `${h.Supervisor}: ${h.Vote}`, source: `${board} minutes, ${h.Date}`, locator: at}]],
  No_votes___recusals: 'repeats a row of the Votes tab',
  Agenda_items__API_: (h, v, row, at) => !h['File #'] ? 'agenda heading without a file number' : [['event', {id: `matter:${h.Date}-${h['File #']}`, type: 'matter', title: (h.Title || h['File #']).slice(0, 280), text: h.Title, date: h.Date, body: board, item: h['File #'], matter_type: h.Type, agenda_status: h.Status, source: 'Napa County Legistar API, ' + h.Date, locator: at}]],
  Meetings: (h, v, row, at) => !h.EventId ? 'missing EventId' : [['event', {id: 'meeting:napa-county:' + h.EventId, type: 'meeting', title: `${board} meeting, ${h.Date}`, date: h.Date, body: board, number: h.EventId, minutes_status: h['Minutes status'], agenda_pdf: h['Agenda PDF'], video: h.Video, url: h['Meeting page'], source: h['Meeting page'], locator: at}]],
});
