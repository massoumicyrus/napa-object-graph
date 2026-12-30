// Takes the rows the desks hand in at the end of their messages in the Workroom and puts them in the graph, awaiting review.
//   GCLOUD=1 WORKROOM_PROJECT=<project> node company/collect.mjs [--hours 3]
// A desk writes one line of JSON for each tab: ROWS {"tab":"fact","rows":[...]}. Reading a message twice changes nothing.
import {Firestore} from '@google-cloud/firestore';
import {authClient} from '../db.mjs';
import {addRows} from '../write.mjs';
const hours = Number(process.argv[process.argv.indexOf('--hours') + 1]) || 3, since = new Date(Date.now() - hours * 36e5).toISOString();
const workroom = new Firestore({projectId: process.env.WORKROOM_PROJECT, databaseId: 'agent-workroom', ...(authClient && {authClient})});
for (const owner of await workroom.collection('owners').listDocuments()) for (const room of (await owner.collection('rooms').where('type', '==', 'team').get()).docs.filter(r => r.get('title').startsWith('Napa '))) {
  for (const m of (await room.ref.collection('messages').where('at', '>', since).get()).docs.filter(m => m.get('role') !== 'user' && !m.get('lead'))) for (const [, json] of m.get('text').matchAll(/^ROWS (\{.*\})\s*$/gm)) {
    const author = m.get('name').replace(/^@/, '').trim().toLowerCase().replace(/[^a-z0-9]+/g, '-'), session = m.get('at').slice(0, 16) + '-' + author;
    try { const {report} = await addRows({...JSON.parse(json), author, session}); console.log(room.get('title'), session, `${report.accepted} accepted, ${report.rejected.length} rejected`, JSON.stringify(report.reasons)); }
    catch (e) { console.log(room.get('title'), session, 'not read: ' + e.message.slice(0, 200)); }
  }
}
