// CPRA running record, tab "Running record". One row = the live state of one records request. A newer as_of replaces an older state.
import {mail} from './shared.mjs';
export const name = 'cpra', sheet = '1m1Qck1vRvEBHlzXMs00mMwjUBxSzRcFefO_CREo7QvA', author = 'CPRA running record';
const state = s => /produced/.test(s) ? 'produced' : /denied/.test(s) ? 'denied' : /^Closed/.test(s) ? 'closed' : /^(Determination|Extension) overdue/.test(s) ? 'unanswered' : 'open';
export default r => !r.key ? 'missing key' : [['request', {
  agency: r.agency, number: r.request_number, subject: /not retrieved/.test(r.subject) ? '' : r.subject, sent_date: r.date_submitted, due_date: r.effective_deadline || r.due_10day, state: state(r.status_category), state_detail: r.status_category,
  overdue: /overdue$|missed$/.test(r.status_category), days_overdue: +r.days_overdue_asof || 0, days_late: +r.determination_days_late || 0, extended: r.extension_taken === 'yes', determination: r.determination_type, determination_date: r.determination_date, promised_date: r.promised_production_date,
  last_update: r.latest_event, closed_date: r.closure_date, closure_reason: r.closure_reason, flags: r.flags, url: r.portal, channel: r.channel, as_of: r.as_of, source: r.portal || mail(r.submitted_source), locator: mail(r.latest_source)}]];
