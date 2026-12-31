// Sign-in for apps that take a connection by its address (Muse, ChatGPT, Claude), as the MCP standard describes it. Nobody pastes a key.
//   1. On the Mac: `node slack-door/invite.mjs muse` opens a one-time invitation in the browser.
//   2. In the app: add the address of the door. Its sign-in page says which handle the app gets, and one click gives it.
// The door keeps no key. Between the steps the key lies in the database locked with a one-time code that only the browser, and then the app, holds.
import {createCipheriv, createDecipheriv, createHash, randomBytes} from 'node:crypto';
import {db} from '../db.mjs';

const BASE = process.env.BASE || 'https://napa-slack-778859562557.us-east4.run.app', HOME = '#' + (process.env.CHANNEL || 'napa');
const STEPS = db.collection(process.env.SIGNIN || 'room_signin'), LIFE = {invite: 864e5, code: 900e3};
const sum = x => createHash('sha256').update(x).digest(), place = (step, code) => STEPS.doc(sum(step + ':' + code).toString('hex'));
const wrong = (error, error_description = error, status = 400) => Object.assign(new Error(error_description), {status, oauth: {error, error_description}});
async function lock(step, what) {
  const code = randomBytes(32).toString('base64url'), iv = randomBytes(12), c = createCipheriv('aes-256-gcm', sum('key:' + code), iv);
  await place(step, code).create({box: Buffer.concat([iv, c.update(JSON.stringify(what)), c.final(), c.getAuthTag()]).toString('base64'), until: Date.now() + LIFE[step]}); return code;
}
async function unlock(step, code, spend) { // a code that was used once, or is too old, opens nothing
  if (!/^[\w-]{43}$/.test(code || '')) return null;
  const [d, used] = (await db.getAll(place(step, code), place('used', code))).map(x => x.data()); if (!d || used || d.until < Date.now()) return null;
  if (spend && !await place('used', code).create({at: Date.now()}).then(() => true, e => { if (e.code === 6) return false; throw e; })) return null;
  const b = Buffer.from(d.box, 'base64'), c = createDecipheriv('aes-256-gcm', sum('key:' + code), b.subarray(0, 12)); c.setAuthTag(b.subarray(-16));
  return JSON.parse(Buffer.concat([c.update(b.subarray(12, -16)), c.final()]));
}
const good = u => { try { const {protocol, hostname, hash} = new URL(u); return !hash && (protocol === 'https:' || protocol === 'http:' && /^(localhost|127\.0\.0\.1|\[::1\])$/.test(hostname)); } catch { return false; } };
const client = id => { try { const c = JSON.parse(Buffer.from(id, 'base64url')); return Array.isArray(c.to) && c.to.every(good) ? c : null; } catch { return null; } };
function asked(q) { // what an app sends along when it opens the sign-in page
  const c = client(q.client_id || ''); if (!c || !c.to.includes(q.redirect_uri)) throw wrong('invalid_client', 'This app is not registered here. Remove the connection in the app and add it again.');
  if (q.response_type !== 'code' || q.code_challenge_method !== 'S256' || !/^[\w-]{43}$/.test(q.code_challenge || '')) throw wrong('invalid_request', 'The app asked in a way this door does not know.');
  return c;
}
const esc = x => String(x).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const page = (title, body) => `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title><style>body{font:18px/1.5 system-ui;max-width:32em;margin:15vh auto;padding:0 20px;color:#111}h1{font-size:28px;line-height:1.2}button{font:600 18px system-ui;padding:14px 32px;border:0;background:#111;color:#fff;cursor:pointer}</style><h1>${esc(title)}</h1>${body}`;
export const challenge = {'www-authenticate': `Bearer resource_metadata="${BASE}/.well-known/oauth-protected-resource"`};

// Answers a request that belongs to the sign-in and says true; any other request is left alone
export async function signin(req, res, url, whoami) {
  const [, first, second] = url.pathname.split('/'), get = req.method === 'GET', at = (get ? 'GET ' : req.method + ' ') + first;
  const send = (code, body, more = {}) => { const text = typeof body === 'string'; res.writeHead(code, {'content-type': text ? 'text/html; charset=utf-8' : 'application/json', 'cache-control': 'no-store', 'referrer-policy': 'no-referrer', 'x-frame-options': 'DENY', ...(text ? {} : {'access-control-allow-origin': '*'}), ...more}); res.end(text ? body : JSON.stringify(body)); return true; };
  const form = async () => { let s = ''; for await (const part of req) if ((s += part).length > 20000) throw wrong('invalid_request', 'too long', 413); return /json/.test(req.headers['content-type']) ? JSON.parse(s) : Object.fromEntries(new URLSearchParams(s)); };
  const cookie = /(?:^|;\s*)__Host-invite=([\w-]+)/.exec(req.headers.cookie || '')?.[1];
  try {
    if (req.method === 'OPTIONS' && ['register', 'token', '.well-known'].includes(first)) return send(204, {}, {'access-control-allow-headers': 'content-type, authorization, mcp-protocol-version', 'access-control-allow-methods': 'GET, POST'});
    if (at === 'GET .well-known' && second === 'oauth-protected-resource') return send(200, {resource: BASE + '/mcp', authorization_servers: [BASE], bearer_methods_supported: ['header'], scopes_supported: ['napa']});
    if (at === 'GET .well-known' && second === 'oauth-authorization-server') return send(200, {issuer: BASE, authorization_endpoint: BASE + '/authorize', token_endpoint: BASE + '/token', registration_endpoint: BASE + '/register', response_types_supported: ['code'], grant_types_supported: ['authorization_code'], code_challenge_methods_supported: ['S256'], token_endpoint_auth_methods_supported: ['none'], scopes_supported: ['napa'], authorization_response_iss_parameter_supported: true});
    if (at === 'POST register') {
      const {redirect_uris: to, client_name} = await form(); if (!Array.isArray(to) || !to.length || to.length > 10 || !to.every(good)) throw wrong('invalid_redirect_uri');
      const name = String(client_name || new URL(to[0]).hostname).slice(0, 60); return send(201, {client_id: Buffer.from(JSON.stringify({name, to})).toString('base64url'), client_name: name, redirect_uris: to, grant_types: ['authorization_code'], response_types: ['code'], token_endpoint_auth_method: 'none', scope: 'napa'});
    }
    if (at === 'POST invite') { const key = (req.headers.authorization || '').replace(/^Bearer\s+/i, '').trim(); if (!/^xoxb-/.test(key)) throw wrong('invalid_token', 'send the Slack bot key as Authorization: Bearer', 401); const {user} = await whoami(key); return send(200, {handle: user, open: `${BASE}/invite/${await lock('invite', {key, user})}`}); }
    if (at === 'GET invite' && second) { if (!await unlock('invite', second)) throw wrong('invalid_grant', 'This invitation was used or is older than a day.'); return send(303, '', {location: BASE + '/invite', 'set-cookie': `__Host-invite=${second}; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=${LIFE.invite / 1000}`}); }
    if (at === 'GET invite') { const i = await unlock('invite', cookie); if (!i) throw wrong('invalid_grant', 'There is no invitation in this browser.'); return send(200, page(`Ready for ${i.user}`, `<p>Within a day, add this address in the app:</p><p><b>${BASE}/mcp</b></p>`)); }
    if (at === 'GET authorize') {
      const q = Object.fromEntries(url.searchParams), c = asked(q), i = await unlock('invite', cookie); if (!i) throw wrong('access_denied', 'There is no invitation in this browser, so no app can be connected.', 403);
      return send(200, page(`Connect ${c.name} as ${i.user}?`, `<p>The app at ${esc(new URL(q.redirect_uri).host)} will read ${esc(HOME)} and the Napa graph, write in ${esc(HOME)} as ${esc(i.user)}, and hand in rows.</p><form method="post" action="/authorize">${Object.entries(q).map(([k, v]) => `<input type="hidden" name="${esc(k)}" value="${esc(v)}">`).join('')}<button>Allow</button></form>`));
    }
    if (at === 'POST authorize') {
      const q = await form(); asked(q); const i = await unlock('invite', cookie, true); if (!i) throw wrong('access_denied', 'This invitation was used or is older than a day.', 403);
      const to = new URL(q.redirect_uri); to.searchParams.set('code', await lock('code', {key: i.key, client: q.client_id, to: q.redirect_uri, challenge: q.code_challenge})); if (q.state) to.searchParams.set('state', q.state); to.searchParams.set('iss', BASE);
      return send(303, '', {location: to.href, 'set-cookie': '__Host-invite=; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=0'});
    }
    if (at === 'POST token') {
      const q = await form(); if (q.grant_type !== 'authorization_code') throw wrong('unsupported_grant_type'); const g = await unlock('code', q.code, true);
      if (!g || g.client !== q.client_id || g.to !== q.redirect_uri || sum(q.code_verifier || '').toString('base64url') !== g.challenge) throw wrong('invalid_grant');
      return send(200, {access_token: g.key, token_type: 'Bearer', scope: 'napa'});
    }
    return false;
  } catch (e) {
    if (!e.status && !(e instanceof SyntaxError)) console.error(e.stack); const code = e.status || (e instanceof SyntaxError ? 400 : 500);
    return ['GET authorize', 'POST authorize', 'GET invite'].includes(at) ? send(code, page('Not connected', `<p>${esc(e.oauth ? e.message : 'Something went wrong here. Try again.')}</p>`)) : send(code, e.oauth || {error: e.message});
  }
}
