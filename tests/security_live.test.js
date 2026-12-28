// Live security layer (Security.gs): admin console strongly protected, field users untouched, private details never public.
const fs = require('fs'), vm = require('vm'), assert = require('assert');
const sec = fs.readFileSync(__dirname + '/../Security.gs', 'utf8'), code = fs.readFileSync(__dirname + '/../Code.gs', 'utf8');
new vm.Script(code); new vm.Script(sec);                       // both files compile together
assert(/function doGetCore_\(e\)/.test(code) && /function doPostCore_\(e\)/.test(code), 'Code.gs entry points renamed');
assert(!/function doGet\(/.test(code) && !/function doPost\(/.test(code), 'no duplicate entry points');
function mk(adminPin) {
  const calls = []; let sms = [{ id: 'S1', name: 'A', active: true, pin: '1111', pan: 'X', accountNo: '123', bank: 'B', ifsc: 'I', phone: '9' }, { id: 'S2', name: 'B', active: false, pin: '2222' }];
  const dists = [{ id: 'D1', name: 'Dist', pin: '9999', bank: 'B', active: true }];
  const mkOut = o => ({ getContent: () => JSON.stringify(o) });
  const ctx = {
    ContentService: { createTextOutput: s => ({ _s: s, setMimeType() { return this; }, getContent() { return this._s; } }), MimeType: { JSON: 1 } },
    PropertiesService: { getScriptProperties: () => ({ getProperty: k => k === 'ADMIN_PIN' ? adminPin : null }) },
    LockService: { getScriptLock: () => ({ tryLock: () => true, releaseLock() {} }) },
    getSalesmen: () => ({ ok: true, salesmen: JSON.parse(JSON.stringify(sms)) }),
    getDistributors: () => ({ ok: true, distributors: JSON.parse(JSON.stringify(dists)) }),
    doGetCore_: e => { calls.push(['get', e.parameter.action]); if (e.parameter.action === 'salesmen') return mkOut(ctx.getSalesmen()); if (e.parameter.action === 'distributors') return mkOut(ctx.getDistributors()); return mkOut({ ok: true, via: 'core' }); },
    doPostCore_: e => { const b = JSON.parse(e.postData.contents); calls.push(['post', b.action, b]); return mkOut({ ok: true, via: 'core' }); },
  };
  vm.createContext(ctx); vm.runInContext(sec, ctx); ctx.calls = calls; return ctx;
}
const get = (c, p) => JSON.parse(c.doGet({ parameter: p }).getContent());
const post = (c, b) => JSON.parse(c.doPost({ postData: { contents: JSON.stringify(b) }, parameter: {} }).getContent());
let n = 0; const t = (name, fn) => { fn(); n++; };
const c = mk('2468');
t('public salesman list has no PIN, PAN or bank details but keeps name and phone', () => {
  const r = get(c, { action: 'salesmen' }); r.salesmen.forEach(s => ['pin', 'pan', 'bank', 'accountNo', 'ifsc'].forEach(f => assert(!(f in s), f)));
  assert.strictEqual(r.salesmen[0].name, 'A'); assert.strictEqual(r.salesmen[0].phone, '9'); });
t('public distributor list has no PIN or bank', () => { get(c, { action: 'distributors' }).distributors.forEach(d => { assert(!('pin' in d)); assert(!('bank' in d)); }); });
t('wrong admin PIN still gets the stripped list', () => { assert(!('pin' in get(c, { action: 'salesmen', apin: '0000' }).salesmen[0])); });
t('admin PIN gets the full list', () => { assert.strictEqual(get(c, { action: 'salesmen', apin: '2468' }).salesmen[0].pin, '1111'); assert.strictEqual(get(c, { action: 'distributors', apin: '2468' }).distributors[0].pin, '9999'); });
t('other reads pass straight through', () => { assert.strictEqual(get(c, { action: 'orders' }).via, 'core'); });
t('admin login: right PIN ok, wrong refused', () => { assert.strictEqual(get(c, { action: 'verifyPin', role: 'admin', pin: '2468' }).ok, true); assert.strictEqual(get(c, { action: 'verifyPin', role: 'admin', pin: '0000' }).ok, false); });
t('salesman login still goes to the old code', () => { assert.strictEqual(get(c, { action: 'verifyPin', role: 'sm', id: 'S1', pin: '1111' }).via, 'core'); });
t('migrateDistAlloc (changes data) needs admin PIN', () => { assert.strictEqual(get(c, { action: 'migrateDistAlloc' }).auth, true); assert.strictEqual(get(c, { action: 'migrateDistAlloc', apin: '2468' }).ok, true); });
['updateStatus', 'addProduct', 'saveProduct', 'addSalesman', 'addDistributor', 'savePartyAccess', 'bulkImportParties', 'savePartyAllocations', 'updatePartyStatus', 'deactivateSalesman', 'deactivateDistributor', 'resolveEditRequest', 'saveDistPartyAllocations', 'transferParty', 'updatePartyFull']
  .forEach(r => t(r + ' needs the admin PIN', () => { const k = mk('2468'); assert.strictEqual(post(k, { action: r }).auth, true); assert.strictEqual(post(k, { action: r, apin: 'nope' }).auth, true); assert.strictEqual(k.calls.length, 0); assert.strictEqual(post(k, { action: r, apin: '2468' }).ok, true); }));
t('order from known active salesman needs no PIN', () => { assert.strictEqual(post(c, { action: 'submitOrder', order: { smId: 'S1' } }).ok, true); });
t('order from unknown or inactive salesman refused and never reaches the old code', () => { const k = mk('2468'); assert.strictEqual(post(k, { action: 'submitOrder', order: { smId: 'SMT999' } }).auth, true); assert.strictEqual(post(k, { action: 'submitOrder', order: { smId: 'S2' } }).auth, true); assert.strictEqual(k.calls.length, 0); });
t('visit, edit and cancel need a known salesman', () => { const k = mk('2468'); assert.strictEqual(post(k, { action: 'saveVisit', visit: { smId: 'ghost' } }).auth, true); assert.strictEqual(post(k, { action: 'saveVisit', smId: 'S1' }).ok, true); assert.strictEqual(post(k, { action: 'cancelOrder', actor: 'ghost' }).auth, true); assert.strictEqual(post(k, { action: 'cancelOrder', actor: 'S1' }).ok, true); assert.strictEqual(post(k, { action: 'editOrder', actor: 'ADMIN' }).auth, true); });
t('admin console can edit/cancel as ADMIN with its PIN', () => { assert.strictEqual(post(c, { action: 'cancelOrder', actor: 'ADMIN', apin: '2468' }).ok, true); });
t('addParty with no owner field (older app) still works; with unknown owner refused', () => { assert.strictEqual(post(c, { action: 'addParty', party: { name: 'x' } }).ok, true); assert.strictEqual(post(c, { action: 'addParty', party: { addedBy: 'ghost' } }).auth, true); });
t('distributor actions are untouched', () => { assert.strictEqual(post(c, { action: 'distModifyOrder' }).ok, true); assert.strictEqual(post(c, { action: 'distCancelOrder' }).ok, true); });
t('blank PIN on update never wipes the saved PIN', () => { const k = mk('2468'); post(k, { action: 'addSalesman', apin: '2468', salesman: { id: 'S1', name: 'A2', pin: '' } }); assert.strictEqual(k.calls[0][2].salesman.pin, '1111'); post(k, { action: 'addDistributor', apin: '2468', distributor: { id: 'D1', pin: '  ' } }); assert.strictEqual(k.calls[1][2].distributor.pin, '9999'); post(k, { action: 'addSalesman', apin: '2468', salesman: { id: 'S1', pin: '7777' } }); assert.strictEqual(k.calls[2][2].salesman.pin, '7777'); });
t('admin PIN not set or still 0000: admin login refused and admin routes locked', () => { [undefined, '', '0000'].forEach(p => { const k = mk(p); assert.strictEqual(get(k, { action: 'verifyPin', role: 'admin', pin: '0000' }).ok, false); assert.match(get(k, { action: 'verifyPin', role: 'admin', pin: '0000' }).error, /not set/); assert.strictEqual(post(k, { action: 'saveProduct', apin: '0000' }).auth, true); assert.strictEqual(post(k, { action: 'saveProduct', apin: '' }).auth, true); }); });
t('garbage request does not crash', () => { assert.strictEqual(JSON.parse(c.doPost({ postData: { contents: 'not json' } }).getContent()).ok, false); });
console.log(n + ' live security tests passed');
