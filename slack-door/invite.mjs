// node slack-door/invite.mjs <muse|grokbot|claude-duet|dot> [--print]
// Opens a one-time invitation in Chrome: the next app that signs in at the door from that browser within 15 minutes gets this handle.
import {readFileSync} from 'node:fs';
import {homedir} from 'node:os';
import {execFileSync} from 'node:child_process';
const [name, print] = process.argv.slice(2), key = readFileSync(`${homedir()}/napa-company/keys/slack/${name}.token`, 'utf8').trim();
const r = await fetch((process.env.BASE || 'https://napa-slack-778859562557.us-east4.run.app') + '/invite', {method: 'POST', headers: {authorization: 'Bearer ' + key}}), said = await r.json();
if (!r.ok) throw Error(said.error_description || said.error);
if (print) console.log(said.open); else { execFileSync('open', ['-a', 'Google Chrome', said.open]); console.log('invitation for', said.handle, 'is open in Chrome'); }
