// Access rules: admin-only routes need the admin PIN; public lists never carry private details; field routes need a known active salesman.
const fs = require('fs'), vm = require('vm'), assert = require('assert');
const src = fs.readFileSync(__dirname + '/../Code.gs', 'utf8');
const a = src.indexOf('var ADMIN_ONLY_'), z = src.indexOf('function doPost');
assert(a > 0 && z > a, 'access block found');
const ctx = {
  verifyPin: (id, pin, role) => ({ ok: role === 'admin' && pin === '2468' }),
  getSalesmen: () => ({ ok: true, salesmen: [{ id: 'S1', name: 'A', active: true, pin: '1111', pan: 'X', accountNo: '123', bank: 'B', ifsc: 'I', phone: '9' }, { id: 'S2', name: 'B', active: false, pin: '2222' }] }),
};
vm.createContext(ctx); vm.runInContext(src.slice(a, z), ctx);
let n = 0; const t = (name, fn) => { fn(); n++; };
const chk = b => ctx.accessCheck_(b);
t('admin route without PIN refused', () => { assert(chk({ action: 'saveProduct', product: {} }).auth); });
t('admin route with wrong PIN refused', () => { assert(chk({ action: 'addSalesman', apin: '0000' }).auth); });
t('admin route with admin PIN allowed', () => { assert.strictEqual(chk({ action: 'addSalesman', apin: '2468' }), null); });
['updateStatus','savePartyAccess','bulkImportParties','deactivateSalesman','resolveEditRequest','updatePartyFull','transferParty'].forEach(r => t(r + ' is admin only', () => { assert(chk({ action: r }).auth); }));
t('order from known active salesman allowed without PIN', () => { assert.strictEqual(chk({ action: 'submitOrderV2', order: { smId: 'S1' } }), null); });
t('order from unknown salesman refused', () => { assert(chk({ action: 'submitOrderV2', order: { smId: 'SMT999' } }).auth); });
t('order from inactive salesman refused', () => { assert(chk({ action: 'submitOrder', order: { smId: 'S2' } }).auth); });
t('visit from unknown salesman refused', () => { assert(chk({ action: 'saveVisit', visit: { smId: 'NOPE' } }).auth); });
t('visit sent flat is also checked', () => { assert(chk({ action: 'saveVisit', smId: 'NOPE' }).auth); assert.strictEqual(chk({ action: 'saveVisit', smId: 'S1' }), null); });
t('edit/cancel need the salesman as actor', () => { assert(chk({ action: 'cancelOrder', actor: 'ghost' }).auth); assert.strictEqual(chk({ action: 'cancelOrder', actor: 'S1' }), null); });
t('admin PIN lets admin edit/cancel as ADMIN', () => { assert.strictEqual(chk({ action: 'editOrder', actor: 'ADMIN', apin: '2468' }), null); assert(chk({ action: 'editOrder', actor: 'ADMIN' }).auth); });
t('other routes untouched (distributor, hr, etc.)', () => { assert.strictEqual(chk({ action: 'distMarkPaid' }), null); assert.strictEqual(chk({ action: 'hrState' }), null); });
t('public list hides PIN, PAN, bank details', () => {
  const r = ctx.publicList_(ctx.getSalesmen(), 'salesmen', '');
  r.salesmen.forEach(s => ['pin', 'pan', 'bank', 'accountNo', 'ifsc'].forEach(f => assert(!(f in s), f)));
  assert.strictEqual(r.salesmen[0].name, 'A'); assert.strictEqual(r.salesmen[0].phone, '9');
});
t('public list with wrong admin PIN is still hidden', () => { assert(!('pin' in ctx.publicList_(ctx.getSalesmen(), 'salesmen', '0000').salesmen[0])); });
t('admin PIN gets the full list', () => { assert.strictEqual(ctx.publicList_(ctx.getSalesmen(), 'salesmen', '2468').salesmen[0].pin, '1111'); });
console.log(n + ' access tests passed');
