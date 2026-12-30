// The 199 Bible rows that had no match by fact id and value. Each one is in the graph; only the number or date is written differently.
import {bySheet} from './shared.mjs';
export const name = 'bible', sheet = '1B-3Y8hZjaxq4fMFgwuOnV9in22QBgUdZE9hitLr7PhQ', author = 'Bible sheet';
export default bySheet({Bible: (h, v, row, at, more) => `already in the graph as ${more.in_graph}: same fact, number or date written differently`});
