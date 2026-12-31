// The public, read-only door to the graph: web API and MCP. Signed-in workers also see records awaiting review and can add rows.
import http from 'node:http';
import {createHash, timingSafeEqual} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {gzip} from 'node:zlib';
import * as g from './graph.mjs';
import {schema} from './lib.mjs';
import {start as startIndex} from './find.mjs';
import {addRows, intake, tip, tips, tipDone} from './write.mjs';

const num = (v, d, max) => Math.max(1, Math.min(max, Number(v) || d)), list = v => v ? v.split(',') : undefined;
const need = (a, k) => { if (!a[k]) throw Object.assign(new Error('missing ' + k), {status: 400}); return a[k]; };
export const tools = {
  search: ['Find records by name, parcel number, case number or words.', {q: 'words', kind: 'optional: ' + Object.keys(schema.kinds).join(', ') + ', or row for the raw rows of the workbooks', limit: 'up to 100'}, (a, held) => g.search(need(a, 'q'), {kind: a.kind, limit: num(a.limit, 30, 100), held, fresh: a.fresh})],
  object: ['One record with its source.', {id: 'record id'}, (a, held) => g.object(need(a, 'id'), {held})],
  walk: ['A record and everything linked to it.', {id: 'record id', depth: '1 to 3', limit: 'up to 1000', cursor: 'next page', relation: 'optional', kinds: 'optional, comma-separated'}, (a, held) => g.walk(need(a, 'id'), {depth: num(a.depth, 1, 3), limit: num(a.limit, 200, 1000), after: a.cursor, relation: a.relation, kinds: list(a.kinds), held})],
  associates: ['Every person and body a record is connected to, directly or through one shared record.', {id: 'record id', limit: 'up to 500'}, (a, held) => g.associates(need(a, 'id'), {limit: num(a.limit, 100, 500), held})],
  path: ['The chains of records that connect two records.', {from: 'record id', to: 'record id', hops: '1 to 6'}, (a, held) => g.path(need(a, 'from'), need(a, 'to'), {hops: num(a.hops, 4, 6), held})],
  radius: ['Everything within a distance of a point.', {id: 'a parcel or place, or give lat and lon', lat: 'latitude', lon: 'longitude', meters: 'up to 5000', kinds: 'optional, comma-separated'}, async (a, held) => { const p = a.id ? (await g.object(a.id, {held})).object : {lat: +need(a, 'lat'), lon: +need(a, 'lon')}; return g.radius(p.lat, p.lon, {meters: num(a.meters, 1000, 5000), kinds: list(a.kinds), held}); }],
  requests: ['The live state of every public records request.', {state: 'optional: ' + schema.request_states.join(', '), agency: 'optional'}, (a, held) => g.states('request', {state: a.state, agency: a.agency, held})],
  complaints: ['The live state of every complaint and referral.', {state: 'optional: ' + schema.complaint_states.join(', ')}, (a, held) => g.states('complaint', {state: a.state, held})],
  changes: ['Records added or changed since a time.', {since: 'optional ISO time', limit: 'up to 500'}, (a, held) => g.changes({since: a.since, limit: num(a.limit, 100, 500), held})],
  totals: ['How many records and links there are, counted within the last ten minutes. fresh=1 counts now.', {fresh: 'optional: 1'}, a => g.totals(a.fresh)],
  guard: ['Everything a model or program tried to delete, hide, black out or cut short, who it was, and when. All of it was put back.', {id: 'optional record id', limit: 'up to 500'}, a => g.guard({limit: num(a.limit, 100, 500), id: a.id})],
  batches: ['The last 50 loads: rows, speed and cost.', {}, () => g.batches()],
  newsroom: ['Who is at work in the newsroom, its stories and the latest changes to the code.', {}, () => g.newsroom()],
  schema: ['Record kinds, columns and rules.', {}, async () => schema],
};
const hash = Buffer.from(process.env.KEY_SHA256 || '', 'hex');
const signedIn = req => { const k = req.headers['x-graph-key'] || String(req.headers.authorization || '').replace(/^Bearer /, ''); return !!k && hash.length === 32 && timingSafeEqual(createHash('sha256').update(k).digest(), hash); };
const cache = new Map(), speed = {}, visitors = new Map(); let minute = 0;
setInterval(() => visitors.clear(), 60e3).unref();
async function run(name, args, held) {
  const t = Date.now(), k = !held && !args.fresh && name + JSON.stringify(Object.entries(args).sort()), hit = k && cache.get(k); // fresh=1 is never answered from memory
  if (hit && hit.until > t) return hit.body;
  const body = tools[name][2](args, held).then(x => JSON.stringify({laws: schema.laws, ...x})); if (k) { cache.set(k, {body, until: t + 300e3}); body.catch(() => cache.delete(k)); if (cache.size > 2000) cache.delete(cache.keys().next().value); }
  const s = speed[name] ||= {calls: 0, ms: []}; body.finally(() => { s.calls++; s.ms.push(Date.now() - t); if (s.ms.length > 500) s.ms.shift(); }).catch(() => {});
  return body;
}
const read = async (req, max) => { let s = 0; const b = []; for await (const c of req) { if ((s += c.length) > max) throw Object.assign(new Error('body too large'), {status: 413}); b.push(c); } return JSON.parse(Buffer.concat(b)); };
const pages = {'/': ['index.html', 'text/html; charset=utf-8'], '/cytoscape.js': ['node_modules/cytoscape/dist/cytoscape.min.js', 'text/javascript'], '/rules': ['company/rules.md', 'text/plain; charset=utf-8'], '/laws': ['company/rules.md', 'text/plain; charset=utf-8'], '/newsroom.md': ['company/newsroom.md', 'text/plain; charset=utf-8']};
for (const p of Object.values(pages)) p.push(readFileSync(new URL(p[0], import.meta.url)));

export const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x'), args = Object.fromEntries(url.searchParams), held = signedIn(req);
  const send = (status, body, type = 'application/json', age = 0) => { const small = body && /\bgzip\b/.test(req.headers['accept-encoding']); res.writeHead(status, {'content-type': type, vary: 'accept-encoding', ...(small && {'content-encoding': 'gzip'}), 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'x-content-type-options': 'nosniff', 'cache-control': age && !held ? `public, max-age=${age}, s-maxage=${age}, stale-while-revalidate=600` : 'no-store', ...(status === 429 && {'retry-after': '30'})}); const out = typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body); if (!small) return res.end(out); gzip(out, {level: 5}, (e, z) => res.end(z)); };
  try {
    if (req.method === 'OPTIONS') return send(204, '');
    const who = String(req.headers['x-forwarded-for'] || req.socket.remoteAddress).split(',').pop().trim(), n = (visitors.get(who) || 0) + (/radius|associates|path$|intake/.test(url.pathname) ? 10 : 1); visitors.set(who, n);
    if (!held && n > 600) return send(429, {error: 'Too many requests in a minute from one address: 600 lookups, or 60 radius, associates or path searches. Try again in 30 seconds.'});
    if (url.pathname === '/health') return send(200, {ok: true});
    if (url.pathname === '/speed') return send(200, Object.fromEntries(Object.entries(speed).map(([k, s]) => { const m = [...s.ms].sort((a, b) => a - b); return [k, {calls: s.calls, median_ms: m[m.length >> 1], slowest_5_percent_ms: m[Math.floor(m.length * .95)]}]; })));
    if (url.pathname.startsWith('/graph/')) { res.writeHead(302, {location: 'https://miscsubjects.com' + url.pathname + url.search, 'access-control-allow-origin': '*'}); return res.end(); } // links from the time before the one graph
    if (pages[url.pathname]) return send(200, pages[url.pathname][2], pages[url.pathname][1], 300);
    if (url.pathname === '/mcp' && req.method === 'POST') {
      const {id, method, params = {}} = await read(req, 1e5), reply = result => send(200, {jsonrpc: '2.0', id, result});
      if (method === 'initialize') return reply({protocolVersion: params.protocolVersion || '2025-06-18', capabilities: {tools: {}}, serverInfo: {name: 'napa-graph', version: '1'}, instructions: pages['/laws'][2].toString()});
      if (method === 'tools/list') return reply({tools: Object.entries(tools).map(([name, [description, p]]) => ({name, description, inputSchema: {type: 'object', properties: Object.fromEntries(Object.entries(p).map(([k, d]) => [k, {type: 'string', description: d}]))}}))});
      if (method === 'tools/call' && tools[params.name]) try { return reply({content: [{type: 'text', text: await run(params.name, Object.fromEntries(Object.entries(params.arguments || {}).map(([k, v]) => [k, String(v)])), held)}]}); } catch (e) { return reply({isError: true, content: [{type: 'text', text: e.message}]}); }
      return id === undefined ? send(202, '') : send(200, {jsonrpc: '2.0', id, error: {code: -32601, message: 'unknown method'}});
    }
    if (url.pathname === '/mcp') return send(405, {error: 'Send a POST'});
    const [, name, id] = url.pathname.match(/^\/api\/graph\/(\w+)(?:\/(.+))?$/) || [];
    if (name === 'rows' && req.method === 'POST') return held ? send(200, {laws: schema.laws, ...await addRows(await read(req, 20e6))}) : send(401, {error: 'Adding rows needs a key in the x-graph-key header.'});
    if (url.pathname === '/api/tip') { if (req.method !== 'POST') return send(405, {error: 'Send a POST with {"text": "...", "link": "...", "contact": "..."}.'}); visitors.set(who, n + 60); return send(200, await tip(await read(req, 5e4))); } // from the form on the website; nobody but a signed-in model sees it
    if (name === 'tips') return held ? send(200, req.method === 'POST' ? await tipDone(await read(req, 1e5)) : await tips()) : send(401, {error: 'Tips are read with a key in the x-graph-key header.'});
    if (name === 'intake') return send(200, await intake());
    if (id) args.id = decodeURIComponent(id);
    const tool = name === 'objects' ? 'object' : name;
    if (!tools[tool] || req.method !== 'GET') return send(404, {laws: schema.laws, error: 'Unknown address', addresses: Object.entries(tools).map(([k, [d, p]]) => ({get: '/api/graph/' + k, about: d, query: p}))});
    return send(200, await run(tool, args, held), 'application/json', args.fresh ? 0 : 60);
  } catch (e) { const status = e.status || (e instanceof g.NotFound ? 404 : e instanceof SyntaxError ? 400 : 500); if (status === 500) console.error(JSON.stringify({severity: 'ERROR', message: e.stack, url: url.pathname})); send(status, {laws: schema.laws, error: status === 500 ? 'The graph could not answer. Try again.' : e.message}); }
});
if (process.argv[1] === new URL(import.meta.url).pathname) { // visitors come in when the search index is loaded, or after 20 seconds without it
  await Promise.race([startIndex().then(b => console.log('search index of', b)).catch(e => console.error('search index', e.message)), new Promise(f => setTimeout(f, 20e3))]); server.listen(process.env.PORT || 8080);
}
