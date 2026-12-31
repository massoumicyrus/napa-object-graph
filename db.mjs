// The one database connection. On Google Cloud it uses the service's own identity; on a workstation set GCLOUD=1 to use the gcloud sign-in.
import {Firestore, DocumentReference, WriteBatch, Transaction, BulkWriter} from '@google-cloud/firestore';
import {OAuth2Client} from 'google-auth-library';
import {execFileSync} from 'node:child_process';
const gcloud = () => ({access_token: execFileSync('gcloud', ['auth', 'print-access-token'], {encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore']}).trim(), expiry_date: Date.now() + 30 * 60e3});
export let authClient;
if (process.env.GCLOUD) { authClient = new OAuth2Client(); authClient.refreshHandler = async () => gcloud(); authClient.setCredentials(gcloud()); }
export const db = new Firestore({projectId: process.env.PROJECT || 'osxx-485115', databaseId: process.env.DATABASE || 'object-graph', ignoreUndefinedProperties: true, ...(authClient && {authClient})});
export const col = (name, held) => db.collection((held ? 'held_' : '') + name);
// Nothing is deleted from this graph. Every way the library has to delete a record ends here; what comes in past it is undone by guard.mjs.
const never = () => { throw Error('Nothing is ever deleted from this graph. Write the correction beside the old value.'); };
for (const c of [DocumentReference, WriteBatch, Transaction, BulkWriter]) c.prototype.delete = never; Firestore.prototype.recursiveDelete = never;
