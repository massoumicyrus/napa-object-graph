// Reads and writes the shared Google Sheet. In the cloud the program uses its own identity, which the owner added to the sheet; on the Mac it goes through the owner's own Sheets route.
import {existsSync, readFileSync} from 'node:fs';
import {homedir} from 'node:os';
import {GoogleAuth} from 'google-auth-library';
const {SHEET} = process.env, VAULT = homedir() + '/.build-vault.env', auth = new GoogleAuth({scopes: 'https://www.googleapis.com/auth/spreadsheets'});
async function google(path, {method = 'GET', body} = {}) {
  for (let turn = 0; ; turn++) {
    const r = await fetch(`https://sheets.googleapis.com/v4/spreadsheets/${SHEET}${path}`, {method, headers: {authorization: `Bearer ${await auth.getAccessToken()}`, 'content-type': 'application/json'}, body: body && JSON.stringify(body), signal: AbortSignal.timeout(60e3)}), d = await r.json();
    if (r.ok) return d; if ((r.status === 429 || r.status >= 500) && turn < 4) { await new Promise(x => setTimeout(x, 2000 * 2 ** turn)); continue; } throw new Error(`Google Sheets: ${d.error?.message || r.status}`);
  }
}
const CLOUD = {
  sheets_list_tabs: async () => ({tabs: (await google('?fields=sheets.properties(title,gridProperties.rowCount)')).sheets.map(({properties: p}) => ({name: p.title, rows: p.gridProperties?.rowCount || 0}))}),
  sheets_get: async ({range}) => ({values: ((await google(`/values/${encodeURIComponent(range)}`)).values || []).map(r => r.map(v => String(v).replace(/^(\d{4}-\d\d-\d\d) (\d:)/, '$1 0$2')))}),
  sheets_append_rows: async ({tab, rows}) => { // under the last line that is filled: a tab may begin with an empty one, which Google alone would take for the end
    const last = (await google(`/values/${encodeURIComponent(tab + '!A1:Z')}?fields=values`)).values?.length || 1;
    return google(`/values/${encodeURIComponent(`${tab}!A${last}`)}:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`, {method: 'POST', body: {values: rows.map(r => r.map(v => String(v).replace(/^'/, '')))}});
  },
  sheets_set_range: ({range, values}) => google(`/values/${encodeURIComponent(range)}?valueInputOption=RAW`, {method: 'PUT', body: {values}}),
};
const mac = async (action, args) => {
  const door = readFileSync(VAULT, 'utf8').match(/^(?:export )?AIRUNNER_WEB_APP_URL=["']?([^"'\n]+)/m)[1], t = await (await fetch(door, {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify({action, args: {sheet_id: SHEET, ...args}}), signal: AbortSignal.timeout(60e3)})).text(), j = t[0] === '{' ? JSON.parse(t) : {error: 'this account cannot open the sheet'};
  if (!j.ok) throw new Error(`${action}: ${j.error || t.slice(0, 200)}`); return j;
};
export const sheet = (action, args = {}) => existsSync(VAULT) ? mac(action, args) : CLOUD[action](args);
