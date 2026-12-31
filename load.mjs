// Loads a sheet into the graph in one pass. Running it twice changes nothing.
//   node load.mjs <file.csv | file.jsonl> --tab <type>            a sheet already in the standard format
//   node load.mjs <file.csv> --map maps/<name>.mjs                an older sheet, through its column map
//   add --commit to write (without it nothing is written), --limit <n> for a sample. Everything written is public at once; --public in older commands changes nothing
//   add --join to let alias rows join two live records into one (each row needs its proof in `basis`)
// The file may be gzipped. Every input row gets status, graph_id and reason in <file>.result.csv.
import {createReadStream, createWriteStream} from 'node:fs';
import {createGunzip} from 'node:zlib';
import {createInterface} from 'node:readline';
import {basename, resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {parseArgs} from 'node:util';
import {csv, finishNode, leftOut, rowToRecords} from './lib.mjs';
import {loader} from './write.mjs';

const {values: o, positionals: [file]} = parseArgs({allowPositionals: true, options: {tab: {type: 'string'}, map: {type: 'string'}, commit: {type: 'boolean'}, public: {type: 'boolean'}, join: {type: 'boolean'}, limit: {type: 'string'}, batch: {type: 'string'}, author: {type: 'string'}, session: {type: 'string'}}});
const map = o.map ? await import(pathToFileURL(resolve(o.map))) : null;
const at = new Date().toISOString();
const batch = o.batch || `${map?.name || o.tab || basename(file).replace(/\W.*$/, '')}-${at.slice(0, 16).replace(/\D/g, '')}`;
const ctx = {author: o.author || map?.author, session: o.session || map?.session, batch, at};

const read = path => path.endsWith('.gz') ? createReadStream(path).pipe(createGunzip()).setEncoding('utf8') : createReadStream(path, 'utf8');
async function* jsonl(path) { for await (const l of createInterface({input: read(path)})) if (l) yield JSON.parse(l); }

const out = createWriteStream(file.replace(/\.(csv|jsonl)(\.gz)?$/, '') + '.result.csv'), q = s => /[",\n]/.test(s = String(s ?? '')) ? '"' + s.replace(/"/g, '""') + '"' : s;
out.write('row,status,graph_id,reason\n');
const load = loader({batch, at, commit: o.commit, join: o.join}), count = load.count, save = async rows => { for (const r of await load.flush(rows)) out.write([r.row, r.status, r.graph_id, r.reason].map(q).join(',') + '\n'); };
// The row is about the record it makes that the fewest rows share, or its first link. That one keeps the cells the map left out, so no column is lost.
const uses = new Map(), used = n => uses.get(n.id) || 0;
function whole(raw, row, recs) {
  const nodes = recs.flatMap(r => r.nodes), node = nodes.reduce((a, b) => !a || used(b) < used(a) ? b : a, null), to = node || recs.flatMap(r => r.edges)[0]; if (!to) return; if (node) node.main = true; for (const n of nodes) uses.set(n.id, used(n) + 1);
  const left = leftOut(cells(raw), recs.flatMap(r => [...r.nodes, ...r.edges, ...r.aliases])); if (Object.keys(left).length) to.rows = [{row: raw.tab ? `${raw.tab.replace(/_+/g, ' ')}, row ${raw.row}` : 'row ' + row, ...left}];
}
const cells = raw => !raw.v ? raw : {...raw.h, ...Object.fromEntries(raw.v.map((v, i) => [String.fromCharCode(65 + i), v]).filter(([, v]) => v && !Object.values(raw.h || {}).includes(v)))};
let page = [];
for await (const raw of (/\.jsonl(\.gz)?$/.test(file) ? jsonl(file) : csv(read(file)))) {
  const row = ++count.rows + 1; ctx.row = row;
  if (!Object.values(raw).some(v => v !== '' && v != null)) continue;
  if (raw.nodes) page.push({row, recs: [{nodes: raw.nodes.map(n => finishNode({...n, batch, at})), edges: raw.edges.map(e => ({...e, batch, at})), aliases: raw.aliases.map(a => ({...a, batch, at}))}]});
  else {
    const made = map ? map.default(raw, row) : [[raw.record_type || o.tab, raw]];
    if (typeof made === 'string') page.push({row, recs: [], reject: made, cells: cells(raw)});
    else { const recs = made.map(([t, r]) => rowToRecords(t, r, ctx)), bad = recs[0]?.reject, good = bad ? [] : recs.filter(r => !r.reject); whole(raw, row, good); page.push({row, recs: good, reject: recs.length ? bad : 'nothing to load', cells: cells(raw)}); }
  }
  if (page.length >= 4000) { const p = page; page = []; await save(p); if (count.rows % 40000 < 4000) console.error(count.rows, 'rows'); }
  if (o.limit && count.rows >= +o.limit) break;
}
if (page.length) await save(page);
out.end();
const report = await load.finish({file: basename(file), by: [ctx.author, ctx.session].filter(Boolean).join('/')});
console.log(JSON.stringify(report, null, 1)); if (report.failed) process.exitCode = 1;
