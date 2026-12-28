// Read cache: repeat reads are served from cache until any POST happens; then recomputed.
const fs = require('fs'), vm = require('vm'), assert = require('assert');
const src = fs.readFileSync(__dirname + '/../Code.gs', 'utf8');
const a = src.indexOf('var CACHEABLE_GETS_'), z = src.indexOf('// Sheet-writing actions');
const store = {}; let calls = 0;
const ctx = {
  CacheService: { getScriptCache: () => ({ get: k => (k in store ? store[k] : null), put: (k, v) => { store[k] = v; } }) },
  Utilities: { base64EncodeWebSafe: x => Buffer.from(JSON.stringify(x)).toString('base64'), computeDigest: (alg, s) => s, DigestAlgorithm: { MD5: 'md5' } },
  ContentService: { createTextOutput: t => ({ txt: t, setMimeType() { return this; } }), MimeType: { JSON: 'json' } },
  out: o => ({ txt: JSON.stringify(o) }),
  getOrders: () => { calls++; return { ok: true, orders: [calls] }; },
  getSalesmen: () => ({ ok: true, salesmen: [] }), publicList_: r => r, getDashboard: () => ({ ok: true, n: ++calls }),
};
vm.createContext(ctx); vm.runInContext(src.slice(a, z), ctx);
const get = p => JSON.parse(ctx.doGet({ parameter: p }).txt);
let r1 = get({ action: 'orders', smId: 'S1', t: '1' }), r2 = get({ action: 'orders', smId: 'S1', t: '2' });
assert.deepStrictEqual(r1, r2); assert.strictEqual(calls, 1, 'second read served from cache (the cache-buster t is ignored)');
get({ action: 'orders', smId: 'S2' }); assert.strictEqual(calls, 2, 'different parameters are a different entry');
ctx.bumpDataVer_();
get({ action: 'orders', smId: 'S1' }); assert.strictEqual(calls, 3, 'after any write the screen is recomputed');
get({ action: 'salesmen' }); get({ action: 'salesmen' }); assert.strictEqual(calls, 3, 'lists that depend on the caller are never cached');
assert(src.indexOf('bumpDataVer_();', src.indexOf('} finally {')) > 0, 'doPost bumps the data version');
console.log('4 read cache tests passed');
