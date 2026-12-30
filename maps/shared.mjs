// Small helpers the column maps share.
import {apn} from '../lib.mjs';
export const parcels = s => [...new Set((String(s || '').match(/\b\d{3}-\d{3}-\d{3}\b/g) || []).map(apn))].map(a => 'parcel:' + a).join('; ');
export const mail = s => { const m = String(s || '').match(/#all\/([0-9a-f]+)/); return m ? 'gmail:message:' + m[1] : s; };
export const grade = s => /^(VERIFIED|SUPPORTED)/i.test(s) ? 'documented' : /^CONTRADICT/i.test(s) ? 'contradicted' : /^(NON-FINDING|NEGATIVE)/i.test(s) ? 'verified_absent' : 'unresolved';
