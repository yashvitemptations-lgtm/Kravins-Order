// ═══════════════════════════════════════════════════════════════════════════
// SALES ORDER MANAGEMENT SYSTEM - Apps Script MVP
// Sheet ID: 174sQJSqaTZDcJFZWVtVMe6Df4D1f0Lg0h1RRkGc397c
// ═══════════════════════════════════════════════════════════════════════════

var SHEET_ID = '174sQJSqaTZDcJFZWVtVMe6Df4D1f0Lg0h1RRkGc397c';
var APP_VERSION = '2026.12.31-dev27';   // bump on every deployment; pages compare against this

var TAB_ORDERS      = 'Orders';
var TAB_PARTIES     = 'New_Parties';
var TAB_PRODUCTS    = 'Master_Products';
var TAB_SALESMEN    = 'Master_Salesmen';
var TAB_DISTRIBUTORS= 'Master_Distributors';
var TAB_BUYERS      = 'Master_Buyers';

var HDR_ORDERS = [
  'Order ID','Date','Time','Status','Salesman ID','Salesman Name',
  'Buyer ID','Buyer Name','Buyer Phone','Buyer Address',
  'Product Code','Product Name','Qty','Unit Price','Line Total',
  'Commission %','Commission Amt','Notes','Photo URL','Distributor'
];

var HDR_PARTIES = [
  'Buyer ID','Party Name','Contact Person','Phone','Address',
  'Route','Territory','GST','Terms','Credit Limit','Outstanding',
  'Added By','Added At','Status','Latitude','Longitude','Photo URL',
  'WhatsApp','Email','Notes','Day'
];

var HDR_PRODUCTS = [
  'Code','Name','Category','Price','Commission %','Active'
];

var HDR_SALESMEN = [
  'ID','Name','Phone','Territory','Target','Commission Enabled','Distributor','Active','PIN',
  'WhatsApp','Commission %','Pay Cycle','Address','City','State',
  'PAN','Aadhaar','Bank','Account No','IFSC','Account Name','Notes',
  'Doc PAN','Doc ID','Doc Address','Doc Bank','Doc Photo',
  'Shops Target','Parties Target','Prod Mix Targets','Daily Target','Daily Shops Target','Joining Date','Visit Target'
];

var HDR_DISTRIBUTORS = [
  'ID','Name','Phone','WhatsApp','Territory','Active','PIN'
];

var HDR_BUYERS = [
  'ID','Name','Contact','Phone','Address','Route','Territory',
  'GST','Terms','Credit Limit','Outstanding','Active'
];

// ════════════════════════════════════════════════════════════════════════
// ENTRY POINTS
// ════════════════════════════════════════════════════════════════════════

// Read cache: a screen that was just computed is reused until ANY write happens (every POST bumps the data version), or 2 minutes.
// Result is identical to recomputing, but the 25-second dashboard of a busy sheet becomes instant on repeat opens.
var CACHEABLE_GETS_ = { dashboard:1, orders:1, parties:1, products:1, visits:1, visitStats:1, distAlloc:1, partyAccess:1, buyers:1, distPaid:1 };
function dataVer_() { try { return CacheService.getScriptCache().get('dv') || '0'; } catch (x) { return '0'; } }
function bumpDataVer_() { try { CacheService.getScriptCache().put('dv', String(new Date().getTime()) + Math.floor(Math.random() * 1000), 21600); } catch (x) {} }
function doGet(e) {
  var p = e.parameter;
  var r, ckey = '';
  try {
    if (CACHEABLE_GETS_[p.action]) {
      var ks = Object.keys(p).filter(function(k){ return k !== 't' && k !== 'apin' && k !== 'v'; }).sort().map(function(k){ return k + '=' + p[k]; }).join('&');
      var h = Utilities.base64EncodeWebSafe(Utilities.computeDigest(Utilities.DigestAlgorithm.MD5, ks + '|' + dataVer_()));
      ckey = 'g' + h;
      var hit = CacheService.getScriptCache().get(ckey);
      if (hit) return ContentService.createTextOutput(hit).setMimeType(ContentService.MimeType.JSON);
    }
    if      (p.action === 'dashboard')    r = getDashboard(p.smId, p.month, p.year, p.dateFrom, p.dateTo);
    else if (p.action === 'orders')       r = getOrders(p.smId, p.distId);
    else if (p.action === 'auditLog')     r = distAuditLog(p.orderId);
    else if (p.action === 'distPaid')     r = distPaidList(p.distId);
    else if (p.action === 'distIsSS')     r = distIsSS(p.distId);
    else if (p.action === 'products')     r = getProducts();
    else if (p.action === 'salesmen')     r = publicList_(getSalesmen(), 'salesmen', p.apin);
    else if (p.action === 'distributors') r = publicList_(getDistributors(), 'distributors', p.apin);
    else if (p.action === 'buyers')       r = getBuyers(p.smId);
    else if (p.action === 'parties')      r = getParties(p.smId);
    else if (p.action === 'partyDetail')  r = getPartyDetail(p.id);
    else if (p.action === 'partyAccess')   r = getPartyAccess();
    else if (p.action === 'verifyPin')     r = verifyPin(p.id, p.pin, p.role);
    else if (p.action === 'editRequests')    r = getEditRequests();
    else if (p.action === 'migrateDistAlloc')  r = migrateDistAlloc();
    else if (p.action === 'distAlloc')          r = {ok:true, partyIds:getDistPartyAlloc(p.distId)};
    else if (p.action === 'visits')             r = getVisits(p.smId, p.distId, p.from||p.dateFrom, p.to||p.dateTo);
    else if (p.action === 'visitStats')         r = getVisitStats(p.smId);
    else if (p.action === 'version')            r = {ok:true, version:APP_VERSION, sheetId:SHEET_ID.slice(0,6)+'...', engine:(typeof SCHEME_ENGINE_VERSION!=='undefined'?SCHEME_ENGINE_VERSION:'none')};
    else if (p.action === 'orderSchemes')       r = getOrderSchemes(p.oid);
    else if (p.action === 'schemePreview')      r = schemePreview(p.order);
    else if (p.action === 'ledgerTest')         r = reserveBudget(p.request, 'TEST', p.scheme, Number(p.amount), Number(p.budget), 'RESERVE');   // DEV stress test only
    else r = {ok:false, error:'Unknown action'};
  } catch(e) {
    r = {ok:false, error:e.toString()};
  }
  if (ckey && r && r.ok) { try { var js = JSON.stringify(r); if (js.length < 90000) CacheService.getScriptCache().put(ckey, js, 120); } catch (x) {} }
  return out(r);
}

// Sheet-writing actions that have no lock of their own. Without this, two people saving at the same second can overwrite each
// other's row (found in the 50-user load test: 4 of 50 new salesmen vanished). One at a time, up to 25 s, then "Busy - retry".
var SERIAL_WRITES_ = { saveVisit:1, submitOrder:1, addParty:1, addProduct:1, addSalesman:1, addDistributor:1, addBuyer:1, updateStatus:1, editOrder:1, cancelOrder:1,
  transferParty:1, saveProduct:1, savePartyAccess:1, bulkImportParties:1, savePartyAllocations:1, updatePartyStatus:1, deactivateSalesman:1, deactivateDistributor:1,
  updatePartyFull:1, submitEditRequest:1, resolveEditRequest:1, saveDistPartyAllocations:1 };
// ── Access rules (kept light on purpose): the ADMIN console is strongly protected; field users keep their simple PIN login ──
var ADMIN_ONLY_ = { updateStatus:1, addProduct:1, saveProduct:1, addSalesman:1, addDistributor:1, savePartyAccess:1, bulkImportParties:1, savePartyAllocations:1,
  updatePartyStatus:1, deactivateSalesman:1, deactivateDistributor:1, resolveEditRequest:1, saveDistPartyAllocations:1, transferParty:1, updatePartyFull:1 };
var SENSITIVE_FIELDS_ = ['pin','pan','aadhaar','bank','accountNo','ifsc','accountName','docPan','docId','docAddress','docBank','docPhoto'];
function adminOk_(apin) {
  var pn = String(apin || '').trim(); if (!pn) return false;
  var r = verifyPin('ADMIN', pn, 'admin'); return !!(r && r.ok);
}
function publicList_(res, key, apin) {
  if (!res || !res.ok || adminOk_(apin)) return res;
  var out = JSON.parse(JSON.stringify(res));
  (out[key] || []).forEach(function(x){ SENSITIVE_FIELDS_.forEach(function(f){ delete x[f]; }); });
  return out;
}
// field routes: the salesman must exist and be active (no PIN needed - orders must never be blocked by login friction)
function knownSalesman_(id) {
  id = String(id || '').trim(); if (!id) return false;
  var sms = getSalesmen().salesmen || [];
  for (var i = 0; i < sms.length; i++) if (sms[i].id === id) return sms[i].active !== false;
  return false;
}
function accessCheck_(b) {
  var a = b.action;
  if (ADMIN_ONLY_[a]) return adminOk_(b.apin) ? null : { ok:false, error:'Admin PIN required - please log in again', auth:true };
  if (adminOk_(b.apin)) return null;
  var sm = '';
  if (a === 'submitOrder' || a === 'submitOrderV2') sm = (b.order || {}).smId;
  else if (a === 'saveVisit') sm = (b.visit || b).smId;
  else if (a === 'addParty') sm = (b.party || {}).addedBy || (b.party || {}).smId;
  else if (a === 'editOrder' || a === 'cancelOrder' || a === 'cancelOrderV2') sm = b.actor;
  else return null;
  if (a === 'addParty' && !sm) return null;                       // older app versions: no owner field
  return knownSalesman_(sm) ? null : { ok:false, error:'Unknown or inactive salesman - please log in again', auth:true };
}
function doPost(e) {
  var r, wlock = null;
  try {
    var b = JSON.parse(e.postData.contents);
    var denied = accessCheck_(b); if (denied) return out(denied);
    if (SERIAL_WRITES_[b.action]) {
      wlock = LockService.getScriptLock();
      if (!wlock.tryLock(25000)) { wlock = null; return out({ ok:false, retry:true, error:'Busy - please try again' }); }
    }
    if      (b.action === 'submitOrder')    r = saveOrder(b.order);
    else if (b.action === 'submitOrderV2')  r = submitOrderV2(b.order);      // DEV: scheme-aware submit
    else if (b.action === 'cancelOrderV2')  r = cancelOrderV2(b.orderId, b.reason, b.actor);
    else if (b.action === 'schemeList')      r = schemeList(b.pin);
    else if (b.action === 'distModifyOrder')   r = distModifyOrder(b);
    else if (b.action === 'saveDispatch')      r = distSaveDispatch(b, false);
    else if (b.action === 'updateDispatch')    r = distSaveDispatch(b, true);
    else if (b.action === 'distCancelOrder')   r = distCancelOrderOp(b);
    else if (b.action === 'distMarkPaid')      r = distMarkPaid(b);
    else if (b.action === 'distNetwork')       r = distNetwork(b.distId, b.pin);
    else if (b.action === 'incAppointList')    r = incAppointList(b.pin);
    else if (b.action === 'incAppointSave')    r = incAppointSave(b.pin, b.actor, b.appointment);
    else if (b.action === 'orgSetAccess')      r = orgSetAccess(b.pin, b.actor, b.entityId, b.newPin, b.active);
    else if (b.action === 'mgrDashboard')      r = mgrDashboard(b.entityId, b.pin, b.period);
    else if (b.action === 'mgrLogin')          r = mgrLogin(b.entityId, b.pin);
    else if (b.action === 'hrLogin')                       r = hrLogin(b);
    else if (b.action === 'hrState')                       r = hrState(b);
    else if (b.action === 'hrSyncEmployees')               r = hrSyncEmployees(b);
    else if (b.action === 'hrSaveEmployee')                r = hrSaveEmployee(b);
    else if (b.action === 'hrEmpEvent')                    r = hrEmpEvent(b);
    else if (b.action === 'hrEmpHistory')                  r = hrEmpHistory(b);
    else if (b.action === 'hrSaveComponent')               r = hrSaveComponent(b);
    else if (b.action === 'hrSaveTemplate')                r = hrSaveTemplate(b);
    else if (b.action === 'hrSaveList')                    r = hrSaveList(b);
    else if (b.action === 'hrSaveSalary')                  r = hrSaveSalary(b);
    else if (b.action === 'hrSalaryDecide')                r = hrSalaryDecide(b);
    else if (b.action === 'hrSalaryOf')                    r = hrSalaryOf(b);
    else if (b.action === 'hrExportLog')                   r = hrExportLog(b);
    else if (b.action === 'hrSaveRole')                    r = hrSaveRole(b);
    else if (b.action === 'hrSaveUser')                    r = hrSaveUser(b);
    else if (b.action === 'hrSetSetting')                  r = hrSetSetting(b);
    else if (b.action === 'hrAuditList')                   r = hrAuditList(b);
    else if (b.action === 'hrAttConfig')                    r = hrAttConfig(b);
    else if (b.action === 'hrAttMonth')                     r = hrAttMonth(b);
    else if (b.action === 'hrAttSummary')                   r = hrAttSummary(b);
    else if (b.action === 'hrLeaveList')                    r = hrLeaveList(b);
    else if (b.action === 'hrSaveAttPolicy')                r = hrSaveAttPolicy(b);
    else if (b.action === 'hrSaveLeaveType')                r = hrSaveLeaveType(b);
    else if (b.action === 'hrSaveLeavePolicy')              r = hrSaveLeavePolicy(b);
    else if (b.action === 'hrSaveHoliday')                  r = hrSaveHoliday(b);
    else if (b.action === 'hrAssignPolicy')                 r = hrAssignPolicy(b);
    else if (b.action === 'hrAttSetting')                   r = hrAttSetting(b);
    else if (b.action === 'hrAttExport')                    r = hrAttExport(b);
    else if (b.action === 'hrLeaveSave')                    r = hrLeaveSave(b);
    else if (b.action === 'hrLeaveDecide')                  r = hrLeaveDecide(b);
    else if (b.action === 'hrLeaveCancel')                  r = hrLeaveCancel(b);
    else if (b.action === 'hrCorrSave')                     r = hrCorrSave(b);
    else if (b.action === 'selfLogin')                      r = selfLogin(b);
    else if (b.action === 'selfAttMonth')                   r = selfAttMonth(b);
    else if (b.action === 'selfLeaveSave')                  r = selfLeaveSave(b);
    else if (b.action === 'selfCorrSave')                   r = selfCorrSave(b);
    else if (b.action === 'selfCancel')                     r = selfCancel(b);
    else if (b.action === 'hrPayConfig')                          r = hrPayConfig(b);
    else if (b.action === 'hrPayRun')                             r = hrPayRun(b);
    else if (b.action === 'hrPayLine')                            r = hrPayLine(b);
    else if (b.action === 'hrPayCalculate')                       r = hrPayCalculate(b);
    else if (b.action === 'hrPayLop')                             r = hrPayLop(b);
    else if (b.action === 'hrPayWorkflow')                        r = hrPayWorkflow(b);
    else if (b.action === 'hrLoanList')                           r = hrLoanList(b);
    else if (b.action === 'hrLoanSave')                           r = hrLoanSave(b);
    else if (b.action === 'hrLoanDecide')                         r = hrLoanDecide(b);
    else if (b.action === 'hrLoanAdjust')                         r = hrLoanAdjust(b);
    else if (b.action === 'hrPayItemList')                        r = hrPayItemList(b);
    else if (b.action === 'hrPayItemSave')                        r = hrPayItemSave(b);
    else if (b.action === 'hrPayItemDecide')                      r = hrPayItemDecide(b);
    else if (b.action === 'hrPayPaymentList')                     r = hrPayPaymentList(b);
    else if (b.action === 'hrPayPaymentSave')                     r = hrPayPaymentSave(b);
    else if (b.action === 'hrPaySetting')                         r = hrPaySetting(b);
    else if (b.action === 'hrPayslip')                            r = hrPayslip(b);
    else if (b.action === 'hrPayExport')                          r = hrPayExport(b);
    else if (b.action === 'selfPayslips')                         r = selfPayslips(b);
    else if (b.action === 'selfPayslip')                          r = selfPayslip(b);
    else if (b.action === 'selfExpMonth')                   r = selfExpMonth(b);
    else if (b.action === 'selfExpEntrySave')               r = selfExpEntrySave(b);
    else if (b.action === 'selfExpDaySave')                 r = selfExpDaySave(b);
    else if (b.action === 'selfExpEntryDelete')             r = selfExpEntryDelete(b);
    else if (b.action === 'selfExpSubmit')                  r = selfExpSubmit(b);
    else if (b.action === 'selfExpWithdraw')                r = selfExpWithdraw(b);
    else if (b.action === 'selfExpBill')                    r = selfExpBill(b);
    else if (b.action === 'mgrExpList')                     r = mgrExpList(b.entityId, b.pin, b.month);
    else if (b.action === 'mgrExpDecide')                   r = mgrExpDecide(b.entityId, b.pin, b.claimId, b.decision, b.note, b.cuts);
    else if (b.action === 'hrExpConfig')                    r = hrExpConfig(b);
    else if (b.action === 'hrExpCatSave')                   r = hrExpCatSave(b);
    else if (b.action === 'hrExpCitySave')                  r = hrExpCitySave(b);
    else if (b.action === 'hrExpPolicySave')                r = hrExpPolicySave(b);
    else if (b.action === 'hrExpSetting')                   r = hrExpSetting(b);
    else if (b.action === 'hrExpClaims')                    r = hrExpClaims(b);
    else if (b.action === 'hrExpClaim')                     r = hrExpClaim(b);
    else if (b.action === 'hrExpDue')                       r = hrExpDue(b);
    else if (b.action === 'hrExpPayBatch')                  r = hrExpPayBatch(b);
    else if (b.action === 'hrExpDueExport')                 r = hrExpDueExport(b);
    else if (b.action === 'hrExpAct')                       r = hrExpAct(b);
    else if (b.action === 'hrExpAdvanceSave')               r = hrExpAdvanceSave(b);
    else if (b.action === 'hrExpAdvanceCancel')             r = hrExpAdvanceCancel(b);
    else if (b.action === 'hrExpAdvances')                  r = hrExpAdvances(b);
    else if (b.action === 'hrExpReport')                    r = hrExpReport(b);
    else if (b.action === 'hrExpExport')                    r = hrExpExport(b);
    else if (b.action === 'mgrAttList')                     r = mgrAttList(b.entityId, b.pin, b.month);
    else if (b.action === 'mgrAttDecide')                   r = mgrAttDecide(b.entityId, b.pin, b.kind, b.id, b.decision, b.note);
    else if (b.action === 'incList')           r = incList(b.pin);
    else if (b.action === 'incSave')           r = incSave(b.pin, b.actor, b.scheme);
    else if (b.action === 'incSetStatus')      r = incSetStatus(b.pin, b.actor, b.code, b.status);
    else if (b.action === 'incSimulate')       r = incSimulate(b.pin, b.scheme, b.empId, b.period);
    else if (b.action === 'incCalculate')      r = incCalculate(b.pin, b.actor, b.code, b.period);
    else if (b.action === 'incResults')        r = incResults(b.pin, b.code, b.period);
    else if (b.action === 'incMyDashboard')    r = incMyDashboard(b.smId, b.pin, b.period);
    else if (b.action === 'incWfList')         r = incWfList(b.pin, b.code, b.period);
    else if (b.action === 'incWfAct')          r = incWfAct(b.pin, b.actor, b.act, b.keys, b.details);
    else if (b.action === 'incAdjust')         r = incAdjust(b.pin, b.actor, b.key, b.amount, b.reason);
    else if (b.action === 'incPeriod')         r = incPeriod(b.pin, b.actor, b.code, b.period, b.mode, b.reason);
    else if (b.action === 'incStatement')      r = incStatement(b.pin, b.empId, b.period);
    else if (b.action === 'incLiability')      r = incLiability(b.pin, b.period, b.code);
    else if (b.action === 'orgGet')            r = orgGet(b.pin);
    else if (b.action === 'orgSaveLevel')      r = orgSaveLevel(b.pin, b.actor, b.level);
    else if (b.action === 'orgAddEntity')      r = orgAddEntity(b.pin, b.actor, b.entity);
    else if (b.action === 'orgMoveEntity')     r = orgMoveEntity(b.pin, b.actor, b.entityId, b.changes, b.from);
    else if (b.action === 'orgEndEntity')      r = orgEndEntity(b.pin, b.actor, b.entityId, b.lastDay);
    else if (b.action === 'orgImportExisting') r = orgImportExisting(b.pin, b.actor, b.from);
    else if (b.action === 'orgSaveGeoLevel')   r = orgSaveGeoLevel(b.pin, b.actor, b.level);
    else if (b.action === 'orgSaveGeo')        r = orgSaveGeo(b.pin, b.actor, b.node);
    else if (b.action === 'orgSetCoverage')    r = orgSetCoverage(b.pin, b.actor, b.coverage);
    else if (b.action === 'orgEndCoverage')    r = orgEndCoverage(b.pin, b.actor, b.rowId, b.lastDay);
    else if (b.action === 'orgTeam')           r = orgTeam(b.pin, b.entityId, b.date, b.levelCode);
    else if (b.action === 'schemeSimulate')  r = schemeSimulate(b.pin, b.order, b.code);
    else if (b.action === 'schemeSave')      r = schemeSave(b.pin, b.actor, b.scheme);
    else if (b.action === 'schemeSetStatus') r = schemeSetStatus(b.pin, b.actor, b.code, b.status);
    else if (b.action === 'schemeDuplicate') r = schemeDuplicate(b.pin, b.actor, b.code);
    else if (b.action === 'schemeAudit')     r = schemeAudit(b.pin, b.code);
    else if (b.action === 'schemeReport')    r = schemeReport(b.pin, b.from, b.to);
    else if (b.action === 'distBenefits')    r = distBenefits(b.distId, b.pin, b.from, b.to);
    else if (b.action === 'dispatchBenefit') r = dispatchBenefit(b.distId, b.pin, b.oid, b.scheme, b.sku, b.qty, b.requestId);
    else if (b.action === 'addParty')       r = saveParty(b.party);
    else if (b.action === 'addProduct')     r = saveProduct(b.product);
    else if (b.action === 'addSalesman')    r = saveSalesman(b.salesman);
    else if (b.action === 'addDistributor') r = saveDistributor(b.distributor);
    else if (b.action === 'addBuyer')       r = saveBuyer(b.buyer);
    else if (b.action === 'updateStatus')   r = updateStatus(b.orderId, b.status);
    else if (b.action === 'editOrder')      r = editOrder(b.orderId, b.changes, b.actor);
    else if (b.action === 'cancelOrder')    r = cancelOrder(b.orderId, b.reason, b.actor);
    else if (b.action === 'transferParty')  r = transferParty(b.partyId, b.fromSm, b.toSm, b.adminNote);
    else if (b.action === 'saveProduct')    r = saveProductMaster(b.product);
    else if (b.action === 'savePartyAccess')      r = savePartyAccess(b.access);
    else if (b.action === 'bulkImportParties')    r = bulkImportParties(b.parties, b.smId);
    else if (b.action === 'savePartyAllocations') r = savePartyAllocations(b.smId, b.partyIds);
    else if (b.action === 'updatePartyStatus')   r = updatePartyStatus(b.partyId, b.status);
    else if (b.action === 'saveVisit')           r = saveVisit(b.visit||b);
    else if (b.action === 'saveVisit')            r = saveVisit(b.visit||b);
    else if (b.action === 'deactivateSalesman')  r = deactivateSalesman(b.smId, b.active);
    else if (b.action === 'deactivateDistributor')    r = deactivateDistributor(b.distId, b.active);
    else if (b.action === 'updatePartyFull')           r = updatePartyFull(b.party);
    else if (b.action === 'submitEditRequest')         r = submitEditRequest(b);
    else if (b.action === 'resolveEditRequest')        r = resolveEditRequest(b.reqId, b.resolution);
    else if (b.action === 'saveDistPartyAllocations')  r = saveDistPartyAllocations(b.distId, b.partyIds, b);
    else if (b.action === 'saveVisit')                  r = saveVisit(b.visit);
    else r = {ok:false, error:'Unknown action'};
  } catch(e) {
    r = {ok:false, error:e.toString()};
  } finally {
    bumpDataVer_();                                   // any POST may have changed data: cached screens are dropped
    if (wlock) { try { wlock.releaseLock(); } catch (x) {} }
  }
  return out(r);
}

function out(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

// ════════════════════════════════════════════════════════════════════════
// SAVE ORDER
// ════════════════════════════════════════════════════════════════════════

function saveOrder(order) {
  var ss = SpreadsheetApp.openById(SHEET_ID);
  var sheet = makeSheet(ss, TAB_ORDERS, HDR_ORDERS);
  var now = new Date();

  var indianDate = Utilities.formatDate(now, 'Asia/Kolkata', 'yyyy-MM-dd');
  var timeStr    = Utilities.formatDate(now, 'Asia/Kolkata', 'HH:mm:ss');

  var items = order.items || [];
  for (var i=0; i<items.length; i++) {
    var it = items[i];
    sheet.appendRow([
      order.oid, indianDate, timeStr, 'Pending',
      String(order.smId||'').trim(), String(order.smName||'').trim(),
      order.bid, order.bname, order.bphone || '', order.baddress || '',
      it.code, it.name, it.qty, it.price, it.total,
      it.comm || 0, it.commAmt || 0,
      order.notes || '', order.photoUrl || '', order.distributor || ''
    ]);
  }

  colorRows(sheet);
  return {ok:true, oid:order.oid};
}

// ════════════════════════════════════════════════════════════════════════
// EDIT ORDER (notes + status, within 30-min window enforced by HTML)
// ════════════════════════════════════════════════════════════════════════

function editOrder(orderId, changes, actor) {
  var ss = SpreadsheetApp.openById(SHEET_ID);
  var sheet = ss.getSheetByName(TAB_ORDERS);
  if (!sheet) return {ok:false, error:'Orders sheet not found'};

  var rows = sheet.getRange(2, 1, sheet.getLastRow()-1, HDR_ORDERS.length).getValues();
  var updated = 0;
  for (var i=0; i<rows.length; i++) {
    if (rows[i][0] === orderId) {
      var rowNum = i + 2;
      if (changes.status !== undefined) sheet.getRange(rowNum, 4).setValue(changes.status);
      if (changes.notes  !== undefined) sheet.getRange(rowNum, 18).setValue(changes.notes);
      updated++;
    }
  }
  return {ok:true, updated:updated};
}

// ════════════════════════════════════════════════════════════════════════
// CANCEL ORDER
// ════════════════════════════════════════════════════════════════════════

function cancelOrder(orderId, reason, actor) {
  var ss = SpreadsheetApp.openById(SHEET_ID);
  var sheet = ss.getSheetByName(TAB_ORDERS);
  if (!sheet) return {ok:false, error:'Orders sheet not found'};

  var rows = sheet.getRange(2, 1, sheet.getLastRow()-1, HDR_ORDERS.length).getValues();
  var updated = 0;
  for (var i=0; i<rows.length; i++) {
    if (rows[i][0] === orderId) {
      var rowNum = i + 2;
      sheet.getRange(rowNum, 4).setValue('Cancelled');
      if (reason) {
        var existingNotes = rows[i][17] || '';
        sheet.getRange(rowNum, 18).setValue(
          (existingNotes ? existingNotes + ' | ' : '') + 'CANCELLED: ' + reason
        );
      }
      updated++;
    }
  }
  return {ok:true, updated:updated};
}

// ════════════════════════════════════════════════════════════════════════
// TRANSFER PARTY  (admin only)
//
// Rules:
//  - Changes the AddedBy column for the party in New_Parties sheet
//  - Orders already placed (smId on Orders rows) are NOT touched
//  - So the original salesman keeps credit for all orders they placed
//  - New salesman gets credit only for orders they place AFTER transfer
//  - A transfer log note is written to the Status column
// ════════════════════════════════════════════════════════════════════════

function transferParty(partyId, fromSm, toSm, adminNote) {
  var ss = SpreadsheetApp.openById(SHEET_ID);
  var sheet = ss.getSheetByName(TAB_PARTIES);
  if (!sheet) return {ok:false, error:'New_Parties sheet not found'};

  var rows = sheet.getRange(2, 1, sheet.getLastRow()-1, HDR_PARTIES.length).getValues();
  var found = false;
  for (var i=0; i<rows.length; i++) {
    if (String(rows[i][0]).trim() === String(partyId).trim()) {
      var rowNum = i + 2;
      sheet.getRange(rowNum, 12).setValue(toSm);   // AddedBy → new SM
      var now = Utilities.formatDate(new Date(), 'Asia/Kolkata', 'dd-MMM-yyyy HH:mm');
      var note = 'Transferred ' + fromSm + '→' + toSm + ' on ' + now;
      if (adminNote) note += ' (' + adminNote + ')';
      sheet.getRange(rowNum, 14).setValue(note);    // Status → transfer log
      found = true;
    }
  }
  if (!found) return {ok:false, error:'Party not found: ' + partyId};
  return {ok:true, partyId:partyId, from:fromSm, to:toSm};
}

// ════════════════════════════════════════════════════════════════════════
// SAVE PARTY
// ════════════════════════════════════════════════════════════════════════

function saveParty(p) {
  var ss = SpreadsheetApp.openById(SHEET_ID);
  var sheet = makeSheet(ss, TAB_PARTIES, HDR_PARTIES);
  var now = Utilities.formatDate(new Date(), 'Asia/Kolkata', 'dd-MMM-yyyy HH:mm');

  // Generate unique ID server-side to avoid duplicates from stale client cache
  var existingIds = {};
  if (sheet.getLastRow() >= 2) {
    var idCol = sheet.getRange(2,1,sheet.getLastRow()-1,1).getValues();
    for (var i=0; i<idCol.length; i++) {
      var eid = String(idCol[i][0]||'').trim();
      if (eid) existingIds[eid] = true;
    }
  }
  // Check if client-provided ID is already taken
  var pid = String(p.id||'').trim();
  if (!pid || existingIds[pid]) {
    // Generate new unique ID
    var nums = Object.keys(existingIds)
      .map(function(id){ return parseInt(id.replace(/[^0-9]/g,''))||0; })
      .filter(function(n){ return n>0; });
    var maxNum = nums.length > 0 ? Math.max.apply(null, nums) : 0;
    var prefix = pid ? pid.replace(/[0-9]+$/,'') : 'BP';
    pid = prefix + String(maxNum+1).padStart(4,'0');
    // Ensure still unique
    while (existingIds[pid]) {
      maxNum++;
      pid = prefix + String(maxNum+1).padStart(4,'0');
    }
  }

  sheet.appendRow([
    pid, p.name, p.contact||'', p.phone||'', p.address||'',
    p.route||'', p.territory||'', p.gst||'', p.terms||'',
    p.credit||0, p.outstanding||0, p.addedBy||'', now,
    p.status||'Active', p.lat||'', p.lng||'', p.photo||'',
    p.whatsapp||'', p.email||'', p.notes||'', p.day||''
  ]);
  return {ok:true, bid:pid};
}

// ════════════════════════════════════════════════════════════════════════
// MASTER DATA - PRODUCTS
// ════════════════════════════════════════════════════════════════════════

function getProducts() {
  var ss = SpreadsheetApp.openById(SHEET_ID);
  var sheet = ss.getSheetByName(TAB_PRODUCTS);
  if (!sheet) return {ok:true, products:getDefaultProducts()};
  if (sheet.getLastRow() < 2) return {ok:true, products:getDefaultProducts()};

  var rows = sheet.getRange(2,1,sheet.getLastRow()-1,HDR_PRODUCTS.length).getValues();
  var prods = [];
  for (var i=0; i<rows.length; i++) {
    var r = rows[i];
    if (!r[0]) continue;
    var isActive = r[5]!=='No';
    prods.push({
      code:r[0], name:r[1], category:r[2]||'',
      price:r[3], comm:r[4]||0, active:isActive
    });
  }
  // For salesman app: only return active products
  // getProducts is called without params; admin product master handles inactive display separately
  var activeProds = prods.filter(function(p){ return p.active !== false; });
  return {ok:true, products:activeProds.length ? activeProds : (prods.length ? prods : getDefaultProducts()), allProducts:prods};
}

function saveProduct(p) {
  var ss = SpreadsheetApp.openById(SHEET_ID);
  var sheet = makeSheet(ss, TAB_PRODUCTS, HDR_PRODUCTS);
  sheet.appendRow([p.code, p.name, p.category||'', p.price, p.comm||0, 'Yes']);
  return {ok:true};
}

function getDefaultProducts() {
  return [
    {code:'P001',name:'Crazy Poms Jar',price:150,comm:0.05,active:true},
    {code:'P002',name:'Tams Jar',price:150,comm:0.05,active:true},
    {code:'P003',name:'Crazy Poms 250g Pouch',price:50,comm:0.04,active:true},
    {code:'P004',name:'Tams 250g Pouch',price:50,comm:0.04,active:true},
    {code:'P005',name:'Crazy Poms Display Box (5pc)',price:240,comm:0.06,active:true},
    {code:'P006',name:'Tams Display Box (5pc)',price:240,comm:0.06,active:true},
    {code:'P007',name:'Crazy Poms Display Box (50pc)',price:350,comm:0.07,active:true},
    {code:'P008',name:'Tams Display Box (50pc)',price:350,comm:0.07,active:true},
    {code:'P009',name:'Mix Flavour Dangler (72pc)',price:500,comm:0.08,active:true},
    {code:'P010',name:'Mix Flavour Dangler (24pc)',price:180,comm:0.06,active:true},
    {code:'P011',name:'Mix Flavour Display Box (50pc)',price:360,comm:0.07,active:true}
  ];
}

// ════════════════════════════════════════════════════════════════════════
// MASTER DATA - SALESMEN
// ════════════════════════════════════════════════════════════════════════

function getSalesmen() {
  var ss = SpreadsheetApp.openById(SHEET_ID);
  var sheet = ss.getSheetByName(TAB_SALESMEN);
  if (!sheet) return {ok:true, salesmen:getDefaultSalesmen()};
  if (sheet.getLastRow() < 2) return {ok:true, salesmen:getDefaultSalesmen()};

  var rows = sheet.getRange(2,1,sheet.getLastRow()-1,HDR_SALESMEN.length).getValues();
  var sms = [];
  for (var i=0; i<rows.length; i++) {
    var r = rows[i];
    if (!r[0]) continue;
    sms.push({
      id:r[0], name:r[1], phone:r[2]||'', territory:r[3]||'',
      target:r[4]||50000, commEnabled:r[5]!=='No',
      distributor:r[6]||'', active:r[7]!=='No',
      pin:String(r[8]||'').trim(),
      whatsapp:r[9]||'', commPct:r[10]||0, payCycle:r[11]||'Monthly',
      address:r[12]||'', city:r[13]||'', state:r[14]||'',
      pan:r[15]||'', aadhaar:r[16]||'', bank:r[17]||'',
      accountNo:r[18]||'', ifsc:r[19]||'', accountName:r[20]||'',
      notes:r[21]||'',
      docPan:r[22]||'', docId:r[23]||'', docAddress:r[24]||'',
      docBank:r[25]||'', docPhoto:r[26]||'',
      shopsTarget:r[27]||0, partiesTarget:r[28]||0,
      prodMixTargets:(function(){ try{return JSON.parse(r[29]||'{}');}catch(e){return {};} })(),
      dailyTarget:r[30]||0, dailyShopsTarget:r[31]||0,
      joiningDate:String(r[32]||'').trim(),
      visitTarget:r[33]||50
    });
  }
  return {ok:true, salesmen:sms.length ? sms : getDefaultSalesmen()};
}

function saveSalesman(s) {
  var ss = SpreadsheetApp.openById(SHEET_ID);
  var sheet = makeSheet(ss, TAB_SALESMEN, HDR_SALESMEN);
  var rowData = [
    s.id, s.name, s.phone||'', s.territory||'', s.target||50000,
    s.commEnabled ? 'Yes' : 'No', s.distributor||'',
    s.active===false ? 'No' : 'Yes',
    s.pin||'',
    s.whatsapp||'', s.commPct||0, s.payCycle||'Monthly',
    s.address||'', s.city||'', s.state||'',
    s.pan||'', s.aadhaar||'', s.bank||'', s.accountNo||'', s.ifsc||'', s.accountName||'',
    s.notes||'',
    s.docPan||'', s.docId||'', s.docAddress||'', s.docBank||'', s.docPhoto||'',
    s.shopsTarget||0, s.partiesTarget||0,
    s.prodMixTargets ? JSON.stringify(s.prodMixTargets) : '',
    s.dailyTarget||0, s.dailyShopsTarget||0, s.joiningDate||'', s.visitTarget||50
  ];
  // Update existing row if ID found, else append
  if (sheet.getLastRow() >= 2) {
    var rows = sheet.getRange(2,1,sheet.getLastRow()-1,1).getValues();
    for (var i=0; i<rows.length; i++) {
      if (String(rows[i][0]).trim() === String(s.id).trim()) {
        if (!s.pin) rowData[8] = String(sheet.getRange(i+2, 9).getValue() || '');          // a blank PIN on an update means "unchanged"
        sheet.getRange(i+2, 1, 1, HDR_SALESMEN.length).setValues([rowData]);
        return {ok:true, action:'updated'};
      }
    }
  }
  sheet.appendRow(rowData);
  return {ok:true, action:'created'};
}

function getDefaultSalesmen() {
  return [
    {id:'SM001',name:'Sunil Bhai',territory:'North',target:200000,commEnabled:true,distributor:'D001',active:true},
    {id:'SM002',name:'JK Bhai',territory:'South',target:50000,commEnabled:true,distributor:'D001',active:true},
    {id:'SM003',name:'Satish',territory:'East',target:50000,commEnabled:true,distributor:'D001',active:true},
    {id:'SM004',name:'Ajay',territory:'West',target:50000,commEnabled:false,distributor:'D001',active:true},
    {id:'SM005',name:'Jitu Bhai',territory:'Central',target:50000,commEnabled:true,distributor:'D001',active:true}
  ];
}

// ════════════════════════════════════════════════════════════════════════
// MASTER DATA - DISTRIBUTORS
// ════════════════════════════════════════════════════════════════════════

function getDistributors() {
  var ss = SpreadsheetApp.openById(SHEET_ID);
  var sheet = ss.getSheetByName(TAB_DISTRIBUTORS);
  if (!sheet) return {ok:true, distributors:getDefaultDistributors()};
  if (sheet.getLastRow() < 2) return {ok:true, distributors:getDefaultDistributors()};

  var rows = sheet.getRange(2,1,sheet.getLastRow()-1,HDR_DISTRIBUTORS.length).getValues();
  var dists = [];
  for (var i=0; i<rows.length; i++) {
    var r = rows[i];
    if (!r[0]) continue;
    dists.push({
      id:r[0], name:r[1], phone:r[2]||'', whatsapp:r[3]||'',
      territory:r[4]||'', active:r[5]!=='No',
      pin:String(r[6]||'').trim()
    });
  }
  return {ok:true, distributors:dists.length ? dists : getDefaultDistributors()};
}

function saveDistributor(d) {
  var ss = SpreadsheetApp.openById(SHEET_ID);
  var sheet = makeSheet(ss, TAB_DISTRIBUTORS, HDR_DISTRIBUTORS);
  var rowData = [
    d.id, d.name, d.phone||'', d.whatsapp||'', d.territory||'',
    d.active===false ? 'No' : 'Yes',
    d.pin||''
  ];
  // Update existing row if ID found, else append
  if (sheet.getLastRow() >= 2) {
    var rows = sheet.getRange(2,1,sheet.getLastRow()-1,1).getValues();
    for (var i=0; i<rows.length; i++) {
      if (String(rows[i][0]).trim() === String(d.id).trim()) {
        if (!d.pin) rowData[6] = String(sheet.getRange(i+2, 7).getValue() || '');          // a blank PIN on an update means "unchanged", never "wipe it"
        sheet.getRange(i+2, 1, 1, HDR_DISTRIBUTORS.length).setValues([rowData]);
        return {ok:true, action:'updated'};
      }
    }
  }
  sheet.appendRow(rowData);
  return {ok:true, action:'created'};
}

function getDefaultDistributors() {
  return [
    {id:'D001',name:'SKP Beingwell Solutions LLP',phone:'7490985034',whatsapp:'7490985034',territory:'New Ahmedabad',active:true}
  ];
}

// ════════════════════════════════════════════════════════════════════════
// MASTER DATA - BUYERS (Master_Buyers sheet — admin-managed list)
// No smId filter here; buyers are shared across all salesmen
// ════════════════════════════════════════════════════════════════════════

function getBuyers(smId) {
  var ss = SpreadsheetApp.openById(SHEET_ID);
  var sheet = ss.getSheetByName(TAB_BUYERS);
  if (!sheet) return {ok:true, buyers:[]};
  if (sheet.getLastRow() < 2) return {ok:true, buyers:[]};

  var rows = sheet.getRange(2,1,sheet.getLastRow()-1,HDR_BUYERS.length).getValues();
  var buyers = [];
  for (var i=0; i<rows.length; i++) {
    var r = rows[i];
    if (!r[0]) continue;
    buyers.push({
      id:r[0], name:r[1], contact:r[2]||'', phone:r[3]||'',
      address:r[4]||'', route:r[5]||'', territory:r[6]||'',
      gst:r[7]||'', terms:r[8]||'', credit:r[9]||0,
      outstanding:r[10]||0, active:r[11]!=='No'
    });
  }
  return {ok:true, buyers:buyers};
}

function saveBuyer(b) {
  var ss = SpreadsheetApp.openById(SHEET_ID);
  var sheet = makeSheet(ss, TAB_BUYERS, HDR_BUYERS);
  sheet.appendRow([
    b.id, b.name, b.contact||'', b.phone||'', b.address||'',
    b.route||'', b.territory||'', b.gst||'', b.terms||'',
    b.credit||0, 0, 'Yes'
  ]);
  return {ok:true};
}

// ════════════════════════════════════════════════════════════════════════
// GET PARTIES  (New_Parties sheet — salesman-added parties)
//
// smId passed  → return ONLY parties AddedBy that salesman (salesman app)
// smId omitted → return ALL parties with addedBy info (admin app)
// ════════════════════════════════════════════════════════════════════════

function getParties(smId) {
  var ss = SpreadsheetApp.openById(SHEET_ID);
  var sheet = ss.getSheetByName(TAB_PARTIES);
  if (!sheet || sheet.getLastRow() < 2) return {ok:true, parties:[]};

  var rows = sheet.getRange(2,1,sheet.getLastRow()-1,HDR_PARTIES.length).getValues();
  var parties = [];
  for (var i=0; i<rows.length; i++) {
    var r = rows[i];
    if (!r[0]) continue;
    if (smId && String(r[11]).trim() !== String(smId).trim()) continue;
    // Slim payload when smId filter is active — reduces JSON size by 60%
    // Full details loaded on-demand via ?action=partyDetail&id=xxx
    if (smId) {
      parties.push({
        id      : String(r[0]).trim(),
        name    : String(r[1]).trim(),
        phone   : String(r[3]||'').trim(),
        address : String(r[4]||'').trim(),
        route   : String(r[5]||'').trim(),
        status  : String(r[13]||'').trim(),
        lat     : String(r[14]||'').trim(),
        lng     : String(r[15]||'').trim(),
        whatsapp: String(r[17]||'').trim(),
        day     : String(r[20]||'').trim(),
        addedBy : String(r[11]||'').trim()
      });
    } else {
      parties.push({
        id       : String(r[0]).trim(),
        name     : String(r[1]).trim(),
        contact  : String(r[2]||'').trim(),
        phone    : String(r[3]||'').trim(),
        address  : String(r[4]||'').trim(),
        route    : String(r[5]||'').trim(),
        territory: String(r[6]||'').trim(),
        gst      : String(r[7]||'').trim(),
        terms    : String(r[8]||'').trim(),
        credit   : r[9]||0,
        outstanding: r[10]||0,
        addedBy  : String(r[11]||'').trim(),
        at       : String(r[12]||'').trim(),
        status   : String(r[13]||'').trim(),
        lat      : String(r[14]||'').trim(),
        lng      : String(r[15]||'').trim(),
        photo    : String(r[16]||'').trim(),
        whatsapp : String(r[17]||'').trim(),
        email    : String(r[18]||'').trim(),
        notes    : String(r[19]||'').trim(),
        day      : String(r[20]||'').trim()
      });
    }
  }
  // Merge dist allocations from separate Dist_Alloc sheet
  var distAllocMap = getAllDistAlloc();
  parties.forEach(function(p){ p.distAlloc = distAllocMap[p.id] || ''; });

  return {ok:true, parties:parties};
}

// ════════════════════════════════════════════════════════════════════════
// GET ORDERS
// smId  → salesman app: only their orders
// distId→ distributor app: only their distributor's orders
// none  → admin: all orders
// ════════════════════════════════════════════════════════════════════════

function getOrders(smId, distId) {
  var ss = SpreadsheetApp.openById(SHEET_ID);
  var sheet = ss.getSheetByName(TAB_ORDERS);
  if (!sheet || sheet.getLastRow() < 2) return {ok:true, orders:[]};

  var rows = sheet.getRange(2,1,sheet.getLastRow()-1,HDR_ORDERS.length).getValues();
  var map = {};

  for (var i=0; i<rows.length; i++) {
    var r = rows[i];
    var oid = r[0];
    if (!oid) continue;
    if (smId   && String(r[4]||'').trim()  !== String(smId).trim())   continue;
    if (distId && String(r[19]||'').trim() !== String(distId).trim()) continue;

    if (!map[oid]) {
      map[oid] = {
        oid:r[0], date:r[1], time:r[2], status:r[3],
        smId:r[4], smName:r[5],
        bid:r[6], bname:r[7], bphone:r[8], baddress:r[9],
        notes:r[17], photoUrl:r[18], distributor:r[19],
        gt:0, tc:0, items:[], at:r[2]
      };
    }

    var lt = parseFloat(r[14]) || 0;
    var ca = parseFloat(r[16]) || 0;
    map[oid].gt += lt;
    map[oid].tc += ca;
    map[oid].items.push({
      code:r[10], name:r[11], qty:r[12],
      price:r[13], total:lt, comm:r[15], commAmt:ca
    });
  }

  var list = [];
  for (var k in map) list.push(map[k]);
  list.sort(function(a,b){ return b.oid>a.oid?1:-1; });

  return {ok:true, orders:list};
}

// ════════════════════════════════════════════════════════════════════════
// GET DASHBOARD
// All KPIs are based on orders placed BY that salesman (smId filter).
// newParties count & array are filtered to parties ADDED BY that salesman.
// Admin (no smId) sees company-wide totals.
// ════════════════════════════════════════════════════════════════════════

function getDashboard(smId, month, year, dateFrom, dateTo) {
  Logger.log('getDashboard called: smId='+smId+' month='+month+' year='+year+' dateFrom='+dateFrom+' dateTo='+dateTo);
  var allOrdersList = getOrders().orders;
  var orders = smId
    ? allOrdersList.filter(function(o){ return o.smId === smId; })
    : allOrdersList;

  var salesmen   = getSalesmen().salesmen;
  var allParties = getParties().parties;  // all parties (no filter)

  var now      = new Date();
  var curMonth = parseInt(month || (now.getMonth() + 1));
  var curYear  = parseInt(year  || now.getFullYear());

  // MTD orders (cancelled excluded) — filter by date range if provided, else by month
  var monthOrders = orders.filter(function(o){
    if (o.status === 'Cancelled') return false;
    var ds = String(o.date||'').slice(0,10);
    if (dateFrom && dateTo) {
      return ds >= dateFrom && ds <= dateTo;
    }
    var d = parseDate(o.date);
    return d.getMonth()+1 === curMonth && d.getFullYear() === curYear;
  });

  // Today (IST)
  var today = Utilities.formatDate(now, 'Asia/Kolkata', 'yyyy-MM-dd');
  var todayOrders = orders.filter(function(o){
    if (o.status === 'Cancelled') return false;
    var ds = String(o.date);
    if (/^\d{4}-\d{2}-\d{2}$/.test(ds)) return ds === today;
    var parsed = parseDate(ds);
    return Utilities.formatDate(parsed, 'Asia/Kolkata', 'yyyy-MM-dd') === today;
  });

  // YTD orders (cancelled excluded)
  var ytdOrders = orders.filter(function(o){
    if (o.status === 'Cancelled') return false;
    return parseDate(o.date).getFullYear() === curYear;
  });

  var mtdSales   = monthOrders.reduce(function(s,o){return s+(o.gt||0);},0);
  var ytdSales   = ytdOrders.reduce(function(s,o){return s+(o.gt||0);},0);
  var todaySales = todayOrders.reduce(function(s,o){return s+(o.gt||0);},0);
  var todayShops = countUnique(todayOrders.map(function(o){return o.bid;}));
  var mtdShops   = countUnique(monthOrders.map(function(o){return o.bid;}));

  // Product mix (MTD)
  var prodMap = {};
  monthOrders.forEach(function(o){
    o.items.forEach(function(it){
      prodMap[it.code] = (prodMap[it.code]||0) + it.total;
    });
  });
  var prodMix = [];
  for (var code in prodMap) prodMix.push({code:code, value:prodMap[code]});
  prodMix.sort(function(a,b){return b.value-a.value;});

  // Target
  var target = 50000;
  if (smId) {
    var sm = salesmen.filter(function(s){return s.id===smId;})[0];
    if (sm) target = sm.target || 50000;
  }

  // New parties THIS MONTH added BY this salesman
  var newPartiesList = allParties.filter(function(p){
    if (smId && p.addedBy !== smId) return false;
    if (!p.at) return false;
    var d = parseDate(p.at);
    return d.getMonth()+1 === curMonth && d.getFullYear() === curYear;
  });

  // Admin: salesman breakdown
  var smBreakdown = [];
  if (!smId) {
    var smMap = {};
    allOrdersList.filter(function(o){return o.status!=='Cancelled';}).forEach(function(o){
      if (!smMap[o.smId]) smMap[o.smId] = {smId:o.smId, smName:o.smName, orders:0, rev:0};
      smMap[o.smId].orders++;
      smMap[o.smId].rev += (o.gt||0);
    });
    for (var sid in smMap) smBreakdown.push(smMap[sid]);
  }

  // Get SM targets
  var smRec = null;
  if (smId) {
    var smList = getSalesmen().salesmen;
    for (var si=0; si<smList.length; si++) {
      if (smList[si].id === smId) { smRec = smList[si]; break; }
    }
  }
  var shopsTarget    = smRec ? (smRec.shopsTarget   ||0) : 0;
  var partiesTarget  = smRec ? (smRec.partiesTarget  ||0) : 0;
  var prodMixTargets = smRec ? (smRec.prodMixTargets ||{}) : {};
  // Daily targets — based on 26 working days per month
  var dailySalesTarget = smRec && smRec.dailyTarget > 0
    ? smRec.dailyTarget
    : (target > 0 ? Math.round(target / 26) : 0);
  var dailyShopsTarget = smRec && smRec.dailyShopsTarget > 0
    ? smRec.dailyShopsTarget
    : (shopsTarget > 0 ? Math.max(1, Math.round(shopsTarget / 26)) : 0);
  var visitTarget = smRec ? (smRec.visitTarget||50) : 50;

  return {
    ok: true,
    summary: {
      mtdSales        : mtdSales,
      ytdSales        : ytdSales,
      todaySales      : todaySales,
      todayShops      : todayShops,
      mtdShops        : mtdShops,
      target          : target,
      mtdPct          : Math.round((mtdSales / (target||1)) * 100),
      ytdPct          : Math.round((ytdSales / ((target||1) * 12)) * 100),
      newParties      : newPartiesList.length,
      totalRev        : ytdSales,
      totalOrders     : orders.length,
      totalComm       : orders.reduce(function(s,o){return s+(o.tc||0);},0),
      shopsTarget     : shopsTarget,
      partiesTarget   : partiesTarget,
      prodMixTargets  : prodMixTargets,
      dailySalesTarget: dailySalesTarget,
      dailyShopsTarget: dailyShopsTarget,
      visitTarget: visitTarget
    },
    productMix   : prodMix.slice(0, 7),
    recentOrders : orders.slice(0, 10),
    salesmen     : smBreakdown.length > 0 ? smBreakdown : salesmen,
    newParties   : newPartiesList   // full array for KPI modal
  };
}

// ════════════════════════════════════════════════════════════════════════
// UPDATE ORDER STATUS
// ════════════════════════════════════════════════════════════════════════

function updateStatus(orderId, status) {
  var ss = SpreadsheetApp.openById(SHEET_ID);
  var sheet = ss.getSheetByName(TAB_ORDERS);
  if (!sheet) return {ok:false, error:'Sheet not found'};

  var rows = sheet.getRange(2,1,sheet.getLastRow()-1,1).getValues();
  for (var i=0; i<rows.length; i++) {
    if (rows[i][0] === orderId) {
      sheet.getRange(i+2, 4).setValue(status);
    }
  }
  if (typeof logOrderStatus_ === 'function') logOrderStatus_(ss, orderId, status, 'admin', 'admin', '');
  return {ok:true};
}

// ════════════════════════════════════════════════════════════════════════
// SAVE / UPDATE PRODUCT (admin master management)
// Creates a new row if code not found; updates existing row if found.
// ════════════════════════════════════════════════════════════════════════

function saveProductMaster(p) {
  var ss = SpreadsheetApp.openById(SHEET_ID);
  var sheet = makeSheet(ss, TAB_PRODUCTS, HDR_PRODUCTS);
  var commVal = p.comm || 0;
  var newRow = [p.code, p.name, p.category||'', p.price, commVal, p.active===false?'No':'Yes'];

  // If code was renamed, find old row by oldCode and update it
  var searchCode = (p.oldCode && p.oldCode !== p.code) ? p.oldCode : p.code;

  if (sheet.getLastRow() >= 2) {
    var rows = sheet.getRange(2,1,sheet.getLastRow()-1,1).getValues();
    for (var i=0; i<rows.length; i++) {
      if (String(rows[i][0]).trim() === String(searchCode).trim()) {
        sheet.getRange(i+2, 1, 1, HDR_PRODUCTS.length).setValues([newRow]);
        return {ok:true, action:'updated', code:p.code};
      }
    }
  }
  // Not found — append as new
  sheet.appendRow(newRow);
  return {ok:true, action:'created', code:p.code};
}

// ════════════════════════════════════════════════════════════════════════
// PARTY ACCESS CONTROL
// Stores per-salesman access flags in a sheet called SM_Access.
// Row format: SM_ID | partyDetails (Yes/No)
// ════════════════════════════════════════════════════════════════════════

var TAB_ACCESS = 'SM_Access';
var HDR_ACCESS = ['SM_ID', 'Party Details'];

function getPartyAccess() {
  var ss = SpreadsheetApp.openById(SHEET_ID);
  var sheet = ss.getSheetByName(TAB_ACCESS);
  if (!sheet || sheet.getLastRow() < 2) return {ok:true, access:{}};

  var rows = sheet.getRange(2,1,sheet.getLastRow()-1,HDR_ACCESS.length).getValues();
  var access = {};
  for (var i=0; i<rows.length; i++) {
    var smId = String(rows[i][0]).trim();
    if (!smId) continue;
    access[smId] = rows[i][1] !== 'No';  // true = has access, false = hidden
  }
  return {ok:true, access:access};
}

function savePartyAccess(accessMap) {
  var ss = SpreadsheetApp.openById(SHEET_ID);
  var sheet = makeSheet(ss, TAB_ACCESS, HDR_ACCESS);

  // Read existing rows to update in-place
  var existing = {};
  if (sheet.getLastRow() >= 2) {
    var rows = sheet.getRange(2,1,sheet.getLastRow()-1,HDR_ACCESS.length).getValues();
    for (var i=0; i<rows.length; i++) {
      var sid = String(rows[i][0]).trim();
      if (sid) existing[sid] = i+2;  // rowNum
    }
  }

  for (var smId in accessMap) {
    var val = accessMap[smId] === false ? 'No' : 'Yes';
    if (existing[smId]) {
      sheet.getRange(existing[smId], 2).setValue(val);
    } else {
      sheet.appendRow([smId, val]);
    }
  }
  return {ok:true};
}


// ════════════════════════════════════════════════════════════════════════
// BULK IMPORT PARTIES
// Imports multiple parties at once from admin route plan import.
// Skips duplicates by ID. Returns count of actually imported parties.
// ════════════════════════════════════════════════════════════════════════

function bulkImportParties(parties, smId) {
  if (!parties || !parties.length) return {ok:false, error:'No parties provided'};
  var ss = SpreadsheetApp.openById(SHEET_ID);
  var sheet = makeSheet(ss, TAB_PARTIES, HDR_PARTIES);
  var now = Utilities.formatDate(new Date(), 'Asia/Kolkata', 'dd-MMM-yyyy HH:mm');

  // Get existing IDs to skip duplicates
  var existing = {};
  if (sheet.getLastRow() >= 2) {
    var existRows = sheet.getRange(2,1,sheet.getLastRow()-1,1).getValues();
    for (var i=0; i<existRows.length; i++) {
      existing[String(existRows[i][0]).trim()] = true;
    }
  }

  var imported = 0;
  var skipped = 0;
  var batchSize = 50;
  var batch = [];

  for (var j=0; j<parties.length; j++) {
    var p = parties[j];
    if (!p.id || existing[String(p.id).trim()]) { skipped++; continue; }
    batch.push([
      p.id, p.name, p.contact||'', p.phone||'', p.address||'',
      p.route||'', p.territory||'Ahmedabad', p.gst||'', p.terms||'',
      p.credit||0, p.outstanding||0, p.addedBy||smId||'', now,
      p.status||'Active', p.lat||'', p.lng||'', p.photo||'',
      p.whatsapp||'', p.email||'', p.notes||'', p.day||''
    ]);
    if (batch.length >= batchSize) {
      sheet.getRange(sheet.getLastRow()+1, 1, batch.length, HDR_PARTIES.length).setValues(batch);
      imported += batch.length;
      batch = [];
    }
  }
  if (batch.length > 0) {
    sheet.getRange(sheet.getLastRow()+1, 1, batch.length, HDR_PARTIES.length).setValues(batch);
    imported += batch.length;
  }

  return {ok:true, imported:imported, skipped:skipped};
}

// ════════════════════════════════════════════════════════════════════════
// SAVE PARTY ALLOCATIONS
// Sets AddedBy for all allocated party IDs to smId.
// Clears smId from any parties NOT in the list (unallocated).
// ════════════════════════════════════════════════════════════════════════

function savePartyAllocations(smId, partyIds) {
  if (!smId) return {ok:false, error:'smId required'};
  var ss = SpreadsheetApp.openById(SHEET_ID);
  var sheet = ss.getSheetByName(TAB_PARTIES);
  if (!sheet || sheet.getLastRow() < 2) return {ok:true, updated:0};

  var assignedSet = {};
  for (var i=0; i<partyIds.length; i++) assignedSet[String(partyIds[i]).trim()] = true;

  // Write SM allocation to col 12 (Added By) ONLY
  // Never touch col 22 (Dist Alloc)
  var rows = sheet.getRange(2,1,sheet.getLastRow()-1,1).getValues();
  // Read col 12 separately
  var col12 = sheet.getRange(2,12,sheet.getLastRow()-1,1).getValues();
  var updated = 0;
  for (var r=0; r<rows.length; r++) {
    var pid = String(rows[r][0]).trim();
    if (!pid) continue;
    var currentSm = String(col12[r][0]||'').trim();
    // Skip rows that have DIST: values in col 12 (legacy data) — don't overwrite
    if (currentSm.indexOf('DIST:') === 0) continue;
    if (assignedSet[pid] && currentSm !== smId) {
      sheet.getRange(r+2, 12).setValue(smId);
      updated++;
    } else if (!assignedSet[pid] && currentSm === smId) {
      sheet.getRange(r+2, 12).setValue('');
      updated++;
    }
  }
  return {ok:true, updated:updated};
}


function saveDistPartyAllocations(distId, partyIds, data) {
  data = data || {};
  if (!distId) return {ok:false, error:'distId required'};
  var ss = SpreadsheetApp.openById(SHEET_ID);

  // Use separate sheet — never touch New_Parties
  var sheet = ss.getSheetByName('Dist_Alloc');
  if (!sheet) {
    sheet = ss.insertSheet('Dist_Alloc');
    sheet.getRange(1,1,1,2).setValues([['Party ID','Dist ID']]);
    sheet.getRange(1,1,1,2).setFontWeight('bold').setBackground('#1F3864').setFontColor('#FFFFFF');
    sheet.setFrozenRows(1);
  }

  var lastRow = sheet.getLastRow();
  var existRows = lastRow >= 2 ? sheet.getRange(2,1,lastRow-1,2).getValues() : [];

  if (data.singleParty) {
    // Single party mode — just update this one party's dist alloc
    var partyId = data.partyId;
    var found = false;
    for (var i = existRows.length-1; i >= 0; i--) {
      if (String(existRows[i][0]||'').trim() === partyId) {
        if (distId === '__CLEAR__' || !partyIds || !partyIds.length) {
          sheet.deleteRow(i+2); // remove allocation
        } else {
          sheet.getRange(i+2, 2).setValue(distId); // update
        }
        found = true; break;
      }
    }
    if (!found && partyIds && partyIds.length && distId !== '__CLEAR__') {
      sheet.appendRow([partyId, distId]); // add new
    }
    return {ok:true, mode:'single', partyId:partyId};
  }

  // Bulk mode — clear all rows for this distributor, rewrite
  for (var i = existRows.length-1; i >= 0; i--) {
    if (String(existRows[i][1]||'').trim() === distId) {
      sheet.deleteRow(i+2);
    }
  }
  if (partyIds && partyIds.length > 0) {
    var newRows = partyIds.map(function(pid){ return [pid, distId]; });
    sheet.getRange(sheet.getLastRow()+1, 1, newRows.length, 2).setValues(newRows);
  }
  return {ok:true, distId:distId, count:partyIds?partyIds.length:0};
}

function getDistPartyAlloc(distId) {
  // Returns set of party IDs allocated to a distributor
  var ss = SpreadsheetApp.openById(SHEET_ID);
  var sheet = ss.getSheetByName('Dist_Alloc');
  if (!sheet || sheet.getLastRow() < 2) return [];
  var rows = sheet.getRange(2,1,sheet.getLastRow()-1,2).getValues();
  var result = [];
  for (var i=0; i<rows.length; i++) {
    if (String(rows[i][1]||'').trim() === distId) {
      result.push(String(rows[i][0]||'').trim());
    }
  }
  return result;
}

function getAllDistAlloc() {
  // Returns map of partyId -> distId for all allocations
  var ss = SpreadsheetApp.openById(SHEET_ID);
  var sheet = ss.getSheetByName('Dist_Alloc');
  if (!sheet || sheet.getLastRow() < 2) return {};
  var rows = sheet.getRange(2,1,sheet.getLastRow()-1,2).getValues();
  var map = {};
  for (var i=0; i<rows.length; i++) {
    var pid = String(rows[i][0]||'').trim();
    var did = String(rows[i][1]||'').trim();
    if (pid && did) map[pid] = did;
  }
  return map;
}


// ════════════════════════════════════════════════════════════════════════
// VERIFY PIN — used by login screens
// ════════════════════════════════════════════════════════════════════════

function verifyPin(id, pin, role) {
  if (!id || !pin) return {ok:false, error:'ID and PIN required'};

  if (role === 'sm') {
    var sms = getSalesmen().salesmen;
    var sm = null;
    for (var i=0; i<sms.length; i++) { if (sms[i].id === id) { sm=sms[i]; break; } }
    if (!sm) return {ok:false, error:'Salesman ID not found'};
    if (sm.active === false) return {ok:false, error:'Account is deactivated'};
    if (!sm.pin) return {ok:false, error:'No PIN set — contact admin'};
    if (String(sm.pin).trim() !== String(pin).trim()) return {ok:false, error:'Incorrect PIN'};
    return {ok:true, id:sm.id, name:sm.name, distributor:sm.distributor, target:sm.target};
  }

  if (role === 'dist') {
    var dists = getDistributors().distributors;
    var dist = null;
    for (var i=0; i<dists.length; i++) { if (dists[i].id === id) { dist=dists[i]; break; } }
    if (!dist) return {ok:false, error:'Distributor ID not found'};
    if (dist.active === false) return {ok:false, error:'Account is deactivated'};
    if (!dist.pin) return {ok:false, error:'No PIN set — contact admin'};
    if (String(dist.pin).trim() !== String(pin).trim()) return {ok:false, error:'Incorrect PIN'};
    return {ok:true, id:dist.id, name:dist.name};
  }

  if (role === 'admin') {
    // Admin PIN stored in Script Properties for security
    var adminPin = String(PropertiesService.getScriptProperties().getProperty('ADMIN_PIN') || '').trim();
    if (!adminPin || adminPin === '0000') return {ok:false, error:'Admin PIN is not set - set ADMIN_PIN (not 0000) in Script Properties'};   // never accept a default PIN
    if (String(pin).trim() !== adminPin) return {ok:false, error:'Incorrect admin PIN'};
    return {ok:true, id:'ADMIN', name:'Admin'};
  }

  return {ok:false, error:'Unknown role'};
}





// ════════════════════════════════════════════════════════════════════════
// VISIT LOG
// Sheet: Visit_Log
// Cols: Visit ID | Date | Time | SM ID | SM Name | Party ID | Party Name |
//       Outcome | Notes | Latitude | Longitude | Accuracy
// ════════════════════════════════════════════════════════════════════════

var TAB_VISITS = 'Visit_Log';
var HDR_VISITS = [
  'Visit ID','Date','Time','SM ID','SM Name',
  'Party ID','Party Name','Outcome','Notes',
  'Latitude','Longitude','Accuracy'
];

function saveVisit(v) {
  var ss   = SpreadsheetApp.openById(SHEET_ID);
  var sheet = makeSheet(ss, TAB_VISITS, HDR_VISITS);
  var now  = new Date();
  var date = Utilities.formatDate(now, 'Asia/Kolkata', 'yyyy-MM-dd');
  var time = Utilities.formatDate(now, 'Asia/Kolkata', 'HH:mm:ss');
  var vid  = 'V-' + String(now.getTime()) + '-' + Math.floor(Math.random() * 1000);   // two visits in the same millisecond must not share an id
  sheet.appendRow([
    vid, date, time,
    String(v.smId||'').trim(), String(v.smName||'').trim(),
    String(v.partyId||'').trim(), String(v.partyName||'').trim(),
    String(v.outcome||'').trim(), String(v.notes||'').trim(),
    v.lat||'', v.lng||'', v.accuracy||''
  ]);
  return {ok:true, visitId:vid};
}

function getVisits(smId, distId, dateFrom, dateTo) {
  var ss    = SpreadsheetApp.openById(SHEET_ID);
  var sheet = ss.getSheetByName(TAB_VISITS);
  if (!sheet || sheet.getLastRow() < 2) return {ok:true, visits:[]};

  var rows = sheet.getRange(2,1,sheet.getLastRow()-1,HDR_VISITS.length).getValues();
  var visits = [];
  for (var i=0; i<rows.length; i++) {
    var r = rows[i];
    if (!r[0]) continue;
    if (smId   && String(r[3]).trim() !== String(smId).trim())   continue;
    var rDate = r[1] instanceof Date
      ? Utilities.formatDate(r[1], 'Asia/Kolkata', 'yyyy-MM-dd')
      : String(r[1]||'').trim();
    if (dateFrom && rDate < dateFrom) continue;
    if (dateTo   && rDate > dateTo)   continue;
    // Format date and time as plain strings — avoid Date object serialization bug
    var visitDate = r[1] instanceof Date
      ? Utilities.formatDate(r[1], 'Asia/Kolkata', 'yyyy-MM-dd')
      : String(r[1]||'').trim();
    var visitTime = r[2] instanceof Date
      ? Utilities.formatDate(r[2], 'Asia/Kolkata', 'HH:mm:ss')
      : String(r[2]||'').trim();
    visits.push({
      id:r[0], date:visitDate, time:visitTime,
      smId:String(r[3]||'').trim(), smName:String(r[4]||'').trim(),
      partyId:String(r[5]||'').trim(), partyName:String(r[6]||'').trim(),
      outcome:String(r[7]||'').trim(), notes:String(r[8]||'').trim(),
      lat:String(r[9]||'').trim(), lng:String(r[10]||'').trim(),
      accuracy:String(r[11]||'').trim()
    });
  }
  return {ok:true, visits:visits};
}

function getVisitStats(smId) {
  var ss    = SpreadsheetApp.openById(SHEET_ID);
  var sheet = ss.getSheetByName(TAB_VISITS);
  if (!sheet || sheet.getLastRow() < 2) return {ok:true, stats:{mtdVisits:0,ytdVisits:0,mtdOrders:0,ytdOrders:0}};

  var now = new Date();
  var curMonth = now.getMonth() + 1;
  var curYear  = now.getFullYear();
  var rows = sheet.getRange(2,1,sheet.getLastRow()-1,HDR_VISITS.length).getValues();

  var mtdVisits=0, ytdVisits=0, mtdOrders=0, ytdOrders=0;
  var mtdParties=new Set(), ytdParties=new Set();

  for (var i=0; i<rows.length; i++) {
    var r = rows[i];
    if (!r[0]) continue;
    if (smId && String(r[3]).trim() !== String(smId).trim()) continue;
    var d = r[1] ? String(r[1]) : '';
    if (!d) continue;
    var parts = d.split('-');
    if (parts.length < 3) continue;
    var yr = parseInt(parts[0]), mo = parseInt(parts[1]);
    var isYtd = yr === curYear;
    var isMtd = isYtd && mo === curMonth;
    var outcome = String(r[7]||'').trim();
    var pid = String(r[5]||'').trim();
    if (isMtd){ mtdVisits++; mtdParties.add(pid); if(outcome==='Order Placed') mtdOrders++; }
    if (isYtd){ ytdVisits++; ytdParties.add(pid); if(outcome==='Order Placed') ytdOrders++; }
  }
  return {ok:true, stats:{
    mtdVisits:mtdVisits, ytdVisits:ytdVisits,
    mtdOrders:mtdOrders, ytdOrders:ytdOrders,
    mtdUniqueShops:mtdParties.size, ytdUniqueShops:ytdParties.size
  }};
}

// ════════════════════════════════════════════════════════════════════════
// HELPERS
// ════════════════════════════════════════════════════════════════════════

function makeSheet(ss, name, headers) {
  var sheet = ss.getSheetByName(name);
  if (!sheet) {
    sheet = ss.insertSheet(name);
    var r = sheet.getRange(1,1,1,headers.length);
    r.setValues([headers]);
    r.setBackground('#1F3864');
    r.setFontColor('#FFFFFF');
    r.setFontWeight('bold');
    sheet.setFrozenRows(1);
    for (var i=0; i<headers.length; i++) {
      sheet.setColumnWidth(i+1, 140);
    }
  }
  return sheet;
}

function colorRows(sheet) {
  var last = sheet.getLastRow();
  if (last < 2) return;
  for (var r=2; r<=last; r++) {
    var color = (r%2===0) ? '#EBF3FB' : '#FFFFFF';
    sheet.getRange(r,1,1,sheet.getLastColumn()).setBackground(color);
  }
}

function parseDate(dateStr) {
  if (!dateStr) return new Date();
  if (Object.prototype.toString.call(dateStr) === '[object Date]') return dateStr;
  dateStr = dateStr.toString().trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
    var p = dateStr.split('-');
    return new Date(parseInt(p[0]), parseInt(p[1])-1, parseInt(p[2]));
  }
  var parts = dateStr.split('-');
  if (parts.length === 3) {
    var months = {Jan:0,Feb:1,Mar:2,Apr:3,May:4,Jun:5,
                  Jul:6,Aug:7,Sep:8,Oct:9,Nov:10,Dec:11};
    if (months[parts[1]] !== undefined) {
      return new Date(parseInt(parts[2]), months[parts[1]], parseInt(parts[0]));
    }
  }
  return new Date(dateStr);
}

function countUnique(arr) {
  var u = {};
  for (var i=0; i<arr.length; i++) u[arr[i]] = true;
  var c = 0;
  for (var k in u) c++;
  return c;
}

// ════════════════════════════════════════════════════════════════════════
// UPDATE PARTY FULL (Admin direct edit)
// ════════════════════════════════════════════════════════════════════════

function updatePartyFull(p) {
  var ss = SpreadsheetApp.openById(SHEET_ID);
  var sheet = ss.getSheetByName(TAB_PARTIES);
  if (!sheet) return {ok:false, error:'Parties sheet not found'};
  var rows = sheet.getRange(2,1,sheet.getLastRow()-1,HDR_PARTIES.length).getValues();
  for (var i=0; i<rows.length; i++) {
    if (String(rows[i][0]).trim() !== String(p.id).trim()) continue;
    var rowNum = i + 2;
    sheet.getRange(rowNum, 1, 1, HDR_PARTIES.length).setValues([[
      p.id, p.name, p.contact||'', p.phone||'', p.address||'',
      p.route||'', p.territory||'', p.gst||'', p.terms||'',
      p.credit||0, p.outstanding||0,
      p.addedBy!==undefined ? p.addedBy : rows[i][11]||'',
      rows[i][12],
      p.status||'Active',
      p.lat||'', p.lng||'', p.photo||'',
      p.whatsapp||'', p.email||'', p.notes||'', p.day||''
    ]]);
    return {ok:true, id:p.id};
  }
  return {ok:false, error:'Party not found: '+p.id};
}

// ════════════════════════════════════════════════════════════════════════
// UPDATE PARTY STATUS (Hold / Active / Inactive)
// ════════════════════════════════════════════════════════════════════════

function updatePartyStatus(partyId, status) {
  var ss = SpreadsheetApp.openById(SHEET_ID);
  var sheet = ss.getSheetByName(TAB_PARTIES);
  if (!sheet) return {ok:false, error:'Parties sheet not found'};
  var rows = sheet.getRange(2,1,sheet.getLastRow()-1,HDR_PARTIES.length).getValues();
  for (var i=0; i<rows.length; i++) {
    if (String(rows[i][0]).trim() === String(partyId).trim()) {
      sheet.getRange(i+2, 14).setValue(status);
      return {ok:true, partyId:partyId, status:status};
    }
  }
  return {ok:false, error:'Party not found'};
}

// ════════════════════════════════════════════════════════════════════════
// DEACTIVATE / REACTIVATE SALESMAN
// ════════════════════════════════════════════════════════════════════════

function deactivateSalesman(smId, active) {
  var ss = SpreadsheetApp.openById(SHEET_ID);
  var sheet = ss.getSheetByName(TAB_SALESMEN);
  if (!sheet) return {ok:false, error:'Salesmen sheet not found'};
  var rows = sheet.getRange(2,1,sheet.getLastRow()-1,HDR_SALESMEN.length).getValues();
  for (var i=0; i<rows.length; i++) {
    if (String(rows[i][0]).trim() === String(smId).trim()) {
      sheet.getRange(i+2, 8).setValue(active ? 'Yes' : 'No');
      return {ok:true, smId:smId, active:active};
    }
  }
  return {ok:false, error:'Salesman not found'};
}

// ════════════════════════════════════════════════════════════════════════
// DEACTIVATE / REACTIVATE DISTRIBUTOR
// ════════════════════════════════════════════════════════════════════════

function deactivateDistributor(distId, active) {
  var ss = SpreadsheetApp.openById(SHEET_ID);
  var sheet = ss.getSheetByName(TAB_DISTRIBUTORS);
  if (!sheet) return {ok:false, error:'Distributors sheet not found'};
  var rows = sheet.getRange(2,1,sheet.getLastRow()-1,HDR_DISTRIBUTORS.length).getValues();
  for (var i=0; i<rows.length; i++) {
    if (String(rows[i][0]).trim() === String(distId).trim()) {
      sheet.getRange(i+2, 6).setValue(active ? 'Yes' : 'No');
      return {ok:true, distId:distId, active:active};
    }
  }
  return {ok:false, error:'Distributor not found'};
}

// ════════════════════════════════════════════════════════════════════════
// EDIT REQUESTS (Salesman suggests → Admin approve/reject)
// ════════════════════════════════════════════════════════════════════════

var TAB_EDIT_REQUESTS = 'Party_Edit_Requests';
var HDR_EDIT_REQUESTS = [
  'Request ID','Party ID','Party Name','SM ID',
  'Changes JSON','Note','Status','Submitted At','Resolved At'
];

function getEditRequests() {
  var ss = SpreadsheetApp.openById(SHEET_ID);
  var sheet = makeSheet(ss, TAB_EDIT_REQUESTS, HDR_EDIT_REQUESTS);
  if (sheet.getLastRow() < 2) return {ok:true, requests:[]};
  var rows = sheet.getRange(2,1,sheet.getLastRow()-1,HDR_EDIT_REQUESTS.length).getValues();
  var reqs = [];
  for (var i=0; i<rows.length; i++) {
    var r = rows[i];
    if (!r[0]) continue;
    var changes = {};
    try { changes = JSON.parse(r[4]||'{}'); } catch(e) {}
    reqs.push({
      id:String(r[0]).trim(), partyId:String(r[1]).trim(),
      partyName:String(r[2]).trim(), smId:String(r[3]).trim(),
      changes:changes, note:String(r[5]||'').trim(),
      status:String(r[6]||'Pending').trim(),
      at:String(r[7]||'').trim(), resolvedAt:String(r[8]||'').trim()
    });
  }
  return {ok:true, requests:reqs};
}

function submitEditRequest(data) {
  var ss = SpreadsheetApp.openById(SHEET_ID);
  var sheet = makeSheet(ss, TAB_EDIT_REQUESTS, HDR_EDIT_REQUESTS);
  var now = Utilities.formatDate(new Date(), 'Asia/Kolkata', 'dd-MMM-yyyy HH:mm');
  var reqId = 'ER-'+new Date().getTime();
  sheet.appendRow([
    reqId, data.partyId||'', data.partyName||'', data.smId||'',
    JSON.stringify(data.changes||{}), data.note||'', 'Pending', now, ''
  ]);
  return {ok:true, reqId:reqId};
}

function resolveEditRequest(reqId, resolution) {
  var ss = SpreadsheetApp.openById(SHEET_ID);
  var sheet = ss.getSheetByName(TAB_EDIT_REQUESTS);
  if (!sheet) return {ok:false, error:'Edit requests sheet not found'};
  var rows = sheet.getRange(2,1,sheet.getLastRow()-1,HDR_EDIT_REQUESTS.length).getValues();
  for (var i=0; i<rows.length; i++) {
    if (String(rows[i][0]).trim() !== String(reqId).trim()) continue;
    var rowNum = i + 2;
    var now = Utilities.formatDate(new Date(), 'Asia/Kolkata', 'dd-MMM-yyyy HH:mm');
    sheet.getRange(rowNum, 7).setValue(resolution);
    sheet.getRange(rowNum, 9).setValue(now);
    if (resolution === 'Approved') {
      var changes = {};
      try { changes = JSON.parse(rows[i][4]||'{}'); } catch(e) {}
      var partyId = String(rows[i][1]).trim();
      var partySheet = ss.getSheetByName(TAB_PARTIES);
      if (partySheet && partySheet.getLastRow() >= 2) {
        var pRows = partySheet.getRange(2,1,partySheet.getLastRow()-1,HDR_PARTIES.length).getValues();
        for (var j=0; j<pRows.length; j++) {
          if (String(pRows[j][0]).trim() !== partyId) continue;
          var pRow = j + 2;
          var colMap = {name:2,contact:3,phone:4,address:5,route:6,territory:7,gst:8,terms:9,notes:20,whatsapp:18,email:19};
          Object.keys(changes).forEach(function(k) {
            if (colMap[k] && changes[k].new !== undefined)
              partySheet.getRange(pRow, colMap[k]).setValue(changes[k].new);
            if (k==='gps' && changes[k].lat) {
              partySheet.getRange(pRow, 15).setValue(changes[k].lat);
              partySheet.getRange(pRow, 16).setValue(changes[k].lng);
            }
          });
          break;
        }
      }
    }
    return {ok:true, reqId:reqId, resolution:resolution};
  }
  return {ok:false, error:'Request not found'};
}

// ════════════════════════════════════════════════════════════════════════
// FIX DUPLICATE PARTY IDs — Run once from Apps Script editor
// Tools > Run > fixDuplicatePartyIds
// ════════════════════════════════════════════════════════════════════════

// ════════════════════════════════════════════════════════════════════════
// GET PARTY DETAIL — single party full data, loaded on demand
// ════════════════════════════════════════════════════════════════════════
function getPartyDetail(id) {
  if(!id) return {ok:false, error:'ID required'};
  var ss = SpreadsheetApp.openById(SHEET_ID);
  var sheet = ss.getSheetByName(TAB_PARTIES);
  if(!sheet || sheet.getLastRow() < 2) return {ok:false, error:'No parties'};
  var rows = sheet.getRange(2,1,sheet.getLastRow()-1,HDR_PARTIES.length).getValues();
  for(var i=0; i<rows.length; i++){
    if(String(rows[i][0]).trim() !== String(id).trim()) continue;
    var r = rows[i];
    return {ok:true, party:{
      id:String(r[0]).trim(), name:String(r[1]).trim(),
      contact:String(r[2]||'').trim(), phone:String(r[3]||'').trim(),
      address:String(r[4]||'').trim(), route:String(r[5]||'').trim(),
      territory:String(r[6]||'').trim(), gst:String(r[7]||'').trim(),
      terms:String(r[8]||'').trim(), credit:r[9]||0, outstanding:r[10]||0,
      addedBy:String(r[11]||'').trim(), at:String(r[12]||'').trim(),
      status:String(r[13]||'').trim(), lat:String(r[14]||'').trim(),
      lng:String(r[15]||'').trim(), photo:String(r[16]||'').trim(),
      whatsapp:String(r[17]||'').trim(), email:String(r[18]||'').trim(),
      notes:String(r[19]||'').trim(), day:String(r[20]||'').trim()
    }};
  }
  return {ok:false, error:'Party not found: '+id};
}

function fixDuplicatePartyIds() {
  var ss = SpreadsheetApp.openById(SHEET_ID);
  var partySheet = ss.getSheetByName(TAB_PARTIES);
  var orderSheet = ss.getSheetByName(TAB_ORDERS);
  var visitSheet = ss.getSheetByName(TAB_VISITS);
  var distSheet  = ss.getSheetByName('Dist_Alloc');

  if (!partySheet || partySheet.getLastRow() < 2) return 'No party data';

  var lastRow = partySheet.getLastRow();
  var allData = partySheet.getRange(2,1,lastRow-1,2).getValues(); // col1=ID, col2=Name
  var seen = {};   // tracks which IDs are confirmed unique
  var rowChanges = []; // [{row, oldId, newId, partyName}]

  // Step 1: Find max numeric value across ALL IDs (ignore Infinity)
  var maxNum = 0;
  for (var i=0; i<allData.length; i++) {
    var id = String(allData[i][0]||'').trim();
    var num = parseInt(id.replace(/[^0-9]/g,''))||0;
    if (isFinite(num) && num > maxNum) maxNum = num;
  }

  // Step 2: Mark first occurrence of each ID as seen
  // Then reassign every duplicate (including Infinity cases) individually
  var firstSeen = {};
  for (var i=0; i<allData.length; i++) {
    var id = String(allData[i][0]||'').trim();
    if (!id) continue;
    var num = parseInt(id.replace(/[^0-9]/g,''))||0;
    // Treat as duplicate if: ID already seen, OR numeric part is Infinity/NaN/0
    var isInvalid = !isFinite(num) || num === 0 || id === 'Infinity' || id.indexOf('Infinity') > -1;
    if (firstSeen[id] || isInvalid) {
      // Needs new unique ID — assign individually
      maxNum++;
      var prefix = 'BP';
      var newId = prefix + String(maxNum).padStart(4,'0');
      // Ensure not already used
      while (seen[newId] || firstSeen[newId]) {
        maxNum++;
        newId = prefix + String(maxNum).padStart(4,'0');
      }
      rowChanges.push({
        row: i+2,
        oldId: id,
        newId: newId,
        name: String(allData[i][1]||'').trim()
      });
      seen[newId] = true;
    } else {
      firstSeen[id] = true;
      seen[id] = true;
    }
  }

  if (rowChanges.length === 0) {
    Logger.log('No duplicate or invalid party IDs found!');
    return 'No issues found';
  }

  // Step 3: Apply changes to New_Parties — each row gets its own unique new ID
  for (var i=0; i<rowChanges.length; i++) {
    var ch = rowChanges[i];
    partySheet.getRange(ch.row, 1).setValue(ch.newId);
    Logger.log('Party row '+ch.row+' ('+ch.name+'): '+ch.oldId+' → '+ch.newId);
  }

  // Step 4: Update Orders — need row-level mapping
  // Orders store bid — but multiple rows may have same old bid pointing to different parties
  // We can only update orders that now have an ambiguous bid
  // Best approach: for each changed row, update orders where bid=oldId AND bname matches
  if (orderSheet && orderSheet.getLastRow() >= 2) {
    var ordData = orderSheet.getRange(2,7,orderSheet.getLastRow()-1,2).getValues(); // col7=bid, col8=bname
    for (var i=0; i<ordData.length; i++) {
      var obid = String(ordData[i][0]||'').trim();
      var obname = String(ordData[i][1]||'').trim();
      // Find matching change by oldId + party name
      for (var j=0; j<rowChanges.length; j++) {
        var ch = rowChanges[j];
        if (obid === ch.oldId && obname === ch.name) {
          orderSheet.getRange(i+2, 7).setValue(ch.newId);
          Logger.log('Order row '+(i+2)+': bid '+obid+'('+obname+') → '+ch.newId);
          break;
        }
      }
    }
  }

  // Step 5: Update Visit_Log — col6=partyId, col7=partyName
  if (visitSheet && visitSheet.getLastRow() >= 2) {
    var visData = visitSheet.getRange(2,6,visitSheet.getLastRow()-1,2).getValues();
    for (var i=0; i<visData.length; i++) {
      var vpid = String(visData[i][0]||'').trim();
      var vpname = String(visData[i][1]||'').trim();
      for (var j=0; j<rowChanges.length; j++) {
        var ch = rowChanges[j];
        if (vpid === ch.oldId && vpname === ch.name) {
          visitSheet.getRange(i+2, 6).setValue(ch.newId);
          Logger.log('Visit row '+(i+2)+': partyId '+vpid+' → '+ch.newId);
          break;
        }
      }
    }
  }

  // Step 6: Update Dist_Alloc — col1=PartyID (no name here, use oldId only if unique change)
  if (distSheet && distSheet.getLastRow() >= 2) {
    var distData = distSheet.getRange(2,1,distSheet.getLastRow()-1,1).getValues();
    for (var i=0; i<distData.length; i++) {
      var dpid = String(distData[i][0]||'').trim();
      // Only update if exactly one change for this oldId (unambiguous)
      var matches = rowChanges.filter(function(ch){ return ch.oldId === dpid; });
      if (matches.length === 1) {
        distSheet.getRange(i+2, 1).setValue(matches[0].newId);
        Logger.log('Dist_Alloc row '+(i+2)+': '+dpid+' → '+matches[0].newId);
      }
    }
  }

  // Step 7: Summary
  var summary = 'Fixed '+rowChanges.length+' party IDs.\n\nChanges:\n';
  rowChanges.forEach(function(ch){
    summary += ch.oldId + ' → ' + ch.newId + '  (' + ch.name + ')\n';
  });
  Logger.log(summary);
  return summary;
}

// ════════════════════════════════════════════════════════════════════════
// GEOCODE ALL PARTIES — Run once from Apps Script editor
// Tools > Run > geocodeAllParties
// Fills Latitude/Longitude for parties that have address but no coords
// ════════════════════════════════════════════════════════════════════════

function geocodeAllParties() {
  var ss = SpreadsheetApp.openById(SHEET_ID);
  var sheet = ss.getSheetByName(TAB_PARTIES);
  if (!sheet || sheet.getLastRow() < 2) {
    SpreadsheetApp.getUi().alert('No party data found.');
    return;
  }

  // Col positions (1-based):
  // 1=ID, 2=Name, 5=Address, 15=Lat, 16=Lng
  var lastRow = sheet.getLastRow();
  var data = sheet.getRange(2, 1, lastRow-1, 16).getValues();

  var geocoder = Maps.newGeocoder().setRegion('IN');
  var updated = 0;
  var skipped = 0;
  var failed  = 0;

  for (var i = 0; i < data.length; i++) {
    var id      = String(data[i][0]||'').trim();
    var name    = String(data[i][1]||'').trim();
    var address = String(data[i][4]||'').trim();
    var lat     = String(data[i][14]||'').trim();
    var lng     = String(data[i][15]||'').trim();

    if (!id || !address) { skipped++; continue; }
    if (lat && lng)      { skipped++; continue; } // already has coords

    // Append city for better accuracy if not already in address
    var query = address;
    if (query.toLowerCase().indexOf('ahmedabad') === -1) {
      query = query + ', Ahmedabad, Gujarat, India';
    }

    try {
      var result = geocoder.geocode(query);
      if (result.status === 'OK' && result.results.length > 0) {
        var loc = result.results[0].geometry.location;
        sheet.getRange(i+2, 15).setValue(loc.lat);
        sheet.getRange(i+2, 16).setValue(loc.lng);
        Logger.log('✅ Row '+(i+2)+' ('+name+'): '+loc.lat+', '+loc.lng);
        updated++;
      } else {
        Logger.log('❌ Row '+(i+2)+' ('+name+'): '+result.status+' — '+query);
        failed++;
      }
    } catch(e) {
      Logger.log('❌ Row '+(i+2)+' error: '+e.toString());
      failed++;
    }

    // Pause every 10 rows to avoid hitting API rate limits
    if ((i+1) % 10 === 0) {
      Utilities.sleep(1000);
    }
  }

  var msg = 'Geocoding complete!\n\n'
    + '✅ Updated: ' + updated + ' parties\n'
    + '⏭ Skipped: ' + skipped + ' (already had coords or no address)\n'
    + '❌ Failed:  ' + failed  + ' (address not found)\n\n'
    + 'Check View > Logs for details on failed ones.';

  Logger.log(msg);
  SpreadsheetApp.getUi().alert(msg);
}

// ════════════════════════════════════════════════════════════════════════
// FIX ORDER BUYER IDs — Run once from Apps Script editor
// Matches party name in Orders to correct ID in New_Parties sheet
// ════════════════════════════════════════════════════════════════════════
function fixOrderBuyerIds() {
  var ss = SpreadsheetApp.openById(SHEET_ID);
  var orderSheet = ss.getSheetByName(TAB_ORDERS);
  var partySheet = ss.getSheetByName(TAB_PARTIES);
  
  if (!orderSheet || !partySheet) {
    Logger.log('Sheet not found');
    return;
  }
  
  // Build name → id map from New_Parties
  var partyRows = partySheet.getRange(2,1,partySheet.getLastRow()-1,2).getValues();
  var nameToId = {};
  for (var i=0; i<partyRows.length; i++) {
    var pid = String(partyRows[i][0]||'').trim();
    var pname = String(partyRows[i][1]||'').trim().toLowerCase();
    if (pid && pname) nameToId[pname] = pid;
  }
  
  // Read Orders — col1=OrderID, col6=BuyerID, col7=BuyerName
  var orderRows = orderSheet.getRange(2,1,orderSheet.getLastRow()-1,7).getValues();
  var fixed = 0;
  var notFound = [];
  
  for (var i=0; i<orderRows.length; i++) {
    var bid = String(orderRows[i][5]||'').trim();
    var bname = String(orderRows[i][6]||'').trim().toLowerCase();
    
    // Fix if bid contains Infinity or B- pattern with Infinity
    if (bid.indexOf('Infinity') > -1 || bid.indexOf('infinity') > -1 || bid === '') {
      var correctId = nameToId[bname];
      if (correctId) {
        orderSheet.getRange(i+2, 6).setValue(correctId);
        Logger.log('Row '+(i+2)+': '+bid+' → '+correctId+' ('+bname+')');
        fixed++;
      } else {
        notFound.push('Row '+(i+2)+': "'+bname+'" not found in New_Parties');
      }
    }
  }
  
  Logger.log('Fixed: '+fixed+' rows');
  Logger.log('Not found: '+notFound.length);
  notFound.forEach(function(n){ Logger.log(n); });
  Logger.log('Done. Check View > Logs for details.');
}

// ════════════════════════════════════════════════════════════════════════
// FIX ORDER BUYER IDs — Run once from Apps Script editor
// Matches each order's buyer name to New_Parties and updates the bid
// ════════════════════════════════════════════════════════════════════════

function fixOrderBuyerIds() {
  var ss = SpreadsheetApp.openById(SHEET_ID);
  var orderSheet = ss.getSheetByName(TAB_ORDERS);
  var partySheet = ss.getSheetByName(TAB_PARTIES);

  if (!orderSheet || orderSheet.getLastRow() < 2) return Logger.log('No orders found');
  if (!partySheet || partySheet.getLastRow() < 2) return Logger.log('No parties found');

  // Build lookup maps from New_Parties
  var partyRows = partySheet.getRange(2,1,partySheet.getLastRow()-1,2).getValues();
  var nameToId = {}; // name.lower -> id
  var idSet = {};    // valid ids
  for (var i=0; i<partyRows.length; i++) {
    var pid   = String(partyRows[i][0]||'').trim();
    var pname = String(partyRows[i][1]||'').trim().toLowerCase();
    if (pid && pname) { nameToId[pname] = pid; idSet[pid] = true; }
  }

  // Debug: show what cols 6 and 7 actually contain in first 3 rows
  var sample = orderSheet.getRange(2,1,Math.min(3,orderSheet.getLastRow()-1),8).getValues();
  for (var s=0; s<sample.length; s++) {
    Logger.log('Sample row '+(s+2)+' col6='+sample[s][5]+' col7='+sample[s][6]);
  }

  // Read all orders — find which column is bid vs bname by checking idSet
  var orderRows = orderSheet.getRange(2,1,orderSheet.getLastRow()-1,8).getValues();
  
  // Detect column layout from first data row
  var col6val = String(orderRows[0][5]||'').trim();
  var col7val = String(orderRows[0][6]||'').trim();
  // If col6 looks like a name (not in idSet and not starting with B0/BP/B-) then swap
  var bidCol, bnameCol;
  if (idSet[col6val] || /^(B|BP)\d/.test(col6val) || col6val.indexOf('Infinity') > -1) {
    bidCol = 5; bnameCol = 6; // col6=bid, col7=bname (0-indexed)
    Logger.log('Layout: col6=bid, col7=bname');
  } else {
    bidCol = 6; bnameCol = 5; // col7=bid, col6=bname (0-indexed)
    Logger.log('Layout: col6=bname, col7=bid (swapped)');
  }

  var fixed = 0;
  var notFound = [];

  for (var i=0; i<orderRows.length; i++) {
    var bid   = String(orderRows[i][bidCol]||'').trim();
    var bname = String(orderRows[i][bnameCol]||'').trim().toLowerCase();
    if (!bname) continue;

    var correctId = nameToId[bname];
    // Only fix if: bid is wrong (not in idSet or is B-Infinity) AND name matches a party
    var needsFix = correctId && (!idSet[bid] || bid.indexOf('Infinity') > -1 || bid.indexOf('B-') === 0) && correctId !== bid;
    if (needsFix) {
      orderSheet.getRange(i+2, bidCol+1).setValue(correctId);
      Logger.log('Row '+(i+2)+': bid '+bid+' → '+correctId+' ('+bname+')');
      fixed++;
    } else if (!correctId && !idSet[bid]) {
      notFound.push(bname+'[bid:'+bid+']');
    }
  }

  Logger.log('Fixed: '+fixed+' order buyer IDs');
  Logger.log('Not matched: '+[...new Set(notFound)].slice(0,30).join(' | '));
}
