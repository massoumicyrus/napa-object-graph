// CPRA running record, tab "Events". One row = one message or portal notice about a request.
import {slug, sha} from '../lib.mjs';
import {mail} from './shared.mjs';
export const name = 'cpra-events', sheet = '1m1Qck1vRvEBHlzXMs00mMwjUBxSzRcFefO_CREo7QvA', author = 'CPRA running record';
export default r => { const [agency, number] = r.key.split('|'); return !number ? 'missing key' : [['event', {
  id: `event:request:${slug(agency)}:${number}:${sha(r.when_pt + r.kind + r.text).slice(0, 12)}`, type: 'request_event', title: `${agency} ${number}: ${r.kind}`, date: r.when_pt, body: agency, outcome: r.kind, text: r.text, source: mail(r.source_link), links: `about_request>request:${slug(agency)}:${number}`}]]; };
