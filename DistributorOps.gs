// ═══════════════════════════════════════════════════════════════════════════
// DISTRIBUTOR ORDER OPERATIONS (DEV)  -  the server side of the distributor console buttons
// The distributor page already sends: distModifyOrder (accept), saveDispatch / updateDispatch, distCancelOrder
// and asks for auditLog.  The deployed script had no handlers for them, so nothing was saved.
// Every step is also written to Order_Status_Log (who, what, when) - incentives read acceptance/dispatch dates from there.
// ═══════════════════════════════════════════════════════════════════════════
var DISTOPS_VERSION = '2026.12.22-dist1';
var TAB_STATUS_LOG = 'Order_Status_Log';
var HDR_STATUS_LOG = ['OrderID','Status','At','Actor','ActorRole','Details'];
var TAB_DISPATCH_DETAILS = 'Dispatch_Details';
var HDR_DISPATCH_DETAILS = ['Order ID','Distributor ID','Accepted At','Invoice No','Invoice Date','Transport','Tracking No','Dispatch Date','Notes','Updated At'];

function dopsSheet_(ss, name, hdr){
  var sh = ss.getSheetByName(name);
  if (!sh) { sh = ss.insertSheet(name); sh.getRange(1,1,1,hdr.length).setValues([hdr]).setFontWeight('bold'); sh.setFrozenRows(1); }
  return sh;
}
function dopsLocked_(fn){ var lock = LockService.getScriptLock(); if (!lock.tryLock(25000)) return { ok:false, retry:true, error:'Busy - please try again' }; try { return fn(); } finally { lock.releaseLock(); } }
// Safe to call from anywhere: a logging problem must never break the real action.
function logOrderStatus_(ss, oid, status, actor, role, details){
  try { dopsSheet_(ss, TAB_STATUS_LOG, HDR_STATUS_LOG).appendRow([oid, status, new Date(), actor || '', role || '', details ? (typeof details === 'string' ? details : JSON.stringify(details)).slice(0, 2000) : '']); } catch(e) {}
}
function dopsOrder_(ss, oid){
  var sh = ss.getSheetByName(TAB_ORDERS); if (!sh || sh.getLastRow() < 2) return null;
  var rows = sh.getRange(2,1,sh.getLastRow()-1,20).getValues(), found = [];
  rows.forEach(function(r, i){ if (String(r[0]) === String(oid)) found.push({ line:i+2, status:String(r[3]||''), dist:String(r[19]||'').trim(), code:String(r[10]||''), qty:Number(r[12])||0 }); });
  return found.length ? { sheet:sh, lines:found, status:found[0].status, dist:found[0].dist } : null;
}
function dopsSetStatus_(o, status){ o.lines.forEach(function(l){ o.sheet.getRange(l.line, 4).setValue(status); }); }

function distModifyOrder(b){
  if (!b || !b.orderId || !b.distId) return { ok:false, error:'Order and distributor are required' };
  return dopsLocked_(function(){
    var ss = SpreadsheetApp.openById(SHEET_ID), o = dopsOrder_(ss, b.orderId);
    if (!o) return { ok:false, error:'Order not found' };
    if (o.dist !== String(b.distId).trim()) return { ok:false, error:'This order belongs to a different distributor' };
    if (o.status === 'Accepted') return { ok:true, already:true, message:'Order was already accepted' };      // a retry must not log a second acceptance
    if (o.status !== 'Pending') return { ok:false, error:'Order is ' + o.status + ' and cannot be accepted' };
    var qtys = {}, ordered = {}; o.lines.forEach(function(l){ ordered[l.code] = (ordered[l.code] || 0) + l.qty; });
    var bad = null; Object.keys(b.acceptedQtys || {}).forEach(function(c){ var q = Number(b.acceptedQtys[c]); if (!(c in ordered)) bad = 'Unknown product ' + c; else if (!(q >= 0) || q > ordered[c]) bad = 'Accepted quantity for ' + c + ' must be between 0 and ' + ordered[c]; else qtys[c] = q; });
    if (bad) return { ok:false, error:bad };
    dopsSetStatus_(o, 'Accepted');
    logOrderStatus_(ss, b.orderId, 'Accepted', b.distName || b.distId, 'distributor', { acceptedQtys:qtys, notes:b.notes || '' });
    return { ok:true, message:'Order accepted' };
  });
}
function distSaveDispatch(b, isUpdate){
  if (!b || !b.orderId || !b.distId || !b.dispatch) return { ok:false, error:'Order, distributor and dispatch details are required' };
  var d = b.dispatch; if (!String(d.invoiceNo||'').trim()) return { ok:false, error:'Invoice number is required' };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(d.dispatchDate||''))) return { ok:false, error:'Dispatch date is required (yyyy-mm-dd)' };
  return dopsLocked_(function(){
    var ss = SpreadsheetApp.openById(SHEET_ID), o = dopsOrder_(ss, b.orderId);
    if (!o) return { ok:false, error:'Order not found' };
    if (o.dist !== String(b.distId).trim()) return { ok:false, error:'This order belongs to a different distributor' };
    if (isUpdate ? o.status !== 'Dispatched' : o.status !== 'Accepted') return { ok:false, error:'Order is ' + o.status + (isUpdate ? ' - only a dispatched order can be updated' : ' - accept it before dispatching') };
    var sh = dopsSheet_(ss, TAB_DISPATCH_DETAILS, HDR_DISPATCH_DETAILS), now = new Date(), line = 0, acc = '';
    if (sh.getLastRow() > 1) sh.getRange(2,1,sh.getLastRow()-1,2).getValues().forEach(function(r, i){ if (String(r[0]) === String(b.orderId)) line = i + 2; });
    var logRows = ss.getSheetByName(TAB_STATUS_LOG); if (logRows && logRows.getLastRow() > 1) logRows.getRange(2,1,logRows.getLastRow()-1,3).getValues().forEach(function(r){ if (String(r[0]) === String(b.orderId) && r[1] === 'Accepted' && !acc) acc = r[2]; });
    var row = [b.orderId, b.distId, acc, String(d.invoiceNo).trim(), d.invoiceDate || '', d.transport || '', d.trackingNo || '', d.dispatchDate, d.notes || '', now];
    if (line) sh.getRange(line,1,1,row.length).setValues([row]); else sh.appendRow(row);
    if (!isUpdate) dopsSetStatus_(o, 'Dispatched');
    logOrderStatus_(ss, b.orderId, isUpdate ? 'Dispatch updated' : 'Dispatched', b.distName || b.distId, 'distributor', { invoiceNo:row[3], dispatchDate:d.dispatchDate, transport:row[5], trackingNo:row[6] });
    return { ok:true, message: isUpdate ? 'Dispatch updated' : 'Order dispatched' };
  });
}
function distCancelOrderOp(b){
  if (!b || !b.orderId || !b.distId) return { ok:false, error:'Order and distributor are required' };
  var ss0 = SpreadsheetApp.openById(SHEET_ID), o0 = dopsOrder_(ss0, b.orderId);
  if (!o0) return { ok:false, error:'Order not found' };
  if (o0.dist !== String(b.distId).trim()) return { ok:false, error:'This order belongs to a different distributor' };
  if (o0.status === 'Cancelled') return { ok:true, already:true, message:'Order was already cancelled' };
  if (o0.status === 'Dispatched') return { ok:false, error:'A dispatched order cannot be cancelled here' };
  var actor = 'dist:' + (b.distName || b.distId), reason = String(b.reason||'').trim() || 'Cancelled by distributor';
  // reuse the scheme-aware cancel when present so budget and pending free goods are released too
  var r = (typeof cancelOrderV2 === 'function') ? cancelOrderV2(b.orderId, reason, actor) : cancelOrder(b.orderId, reason, actor);
  if (r && r.ok) logOrderStatus_(SpreadsheetApp.openById(SHEET_ID), b.orderId, 'Cancelled', b.distName || b.distId, 'distributor', { reason:reason });
  return r;
}
// Read-only history for the order modal. Shape matches what the distributor page renders: {logs:[{action,details,actor,ts}]}.
function distAuditLog(orderId){
  var ss = SpreadsheetApp.openById(SHEET_ID), sh = ss.getSheetByName(TAB_STATUS_LOG), logs = [];
  if (sh && sh.getLastRow() > 1) sh.getRange(2,1,sh.getLastRow()-1,6).getValues().forEach(function(r){
    if (String(r[0]) !== String(orderId)) return;
    var det = ''; try { var j = JSON.parse(r[5] || '{}'); det = Object.keys(j).map(function(k){ return k + ': ' + (typeof j[k] === 'object' ? JSON.stringify(j[k]) : j[k]); }).join(' · '); } catch(e) { det = String(r[5]||''); }
    logs.push({ action:String(r[1]).toUpperCase().replace(/ /g,'_'), details:det, actor:String(r[3]||''), ts: r[2] instanceof Date ? r[2].toISOString() : String(r[2]) }); });
  return { ok:true, logs:logs };
}

// ── "Mark as paid" - the distributor just presses a button; the order then counts as a fully paid bill for incentives that ask for it.
// No amounts are typed: the full order total is taken as paid. "Undo" marks it unpaid again. Every press is logged.
function distMarkPaid(b){
  if (!b || !b.orderId || !b.distId) return { ok:false, error:'Order and distributor are required' };
  var paid = b.paid !== false;
  var v = verifyPin(String(b.distId), String(b.pin || ''), 'dist'); if (!v || !v.ok) return { ok:false, error:'Incorrect PIN - please log in again' };
  return dopsLocked_(function(){
    var ss = SpreadsheetApp.openById(SHEET_ID), o = dopsOrder_(ss, b.orderId);
    if (!o) return { ok:false, error:'Order not found' };
    if (o.dist !== String(b.distId).trim()) return { ok:false, error:'This order belongs to a different distributor' };
    if (['Accepted','Dispatched'].indexOf(o.status) < 0) return { ok:false, error:'Order is ' + o.status + ' - only an accepted or dispatched order can be marked paid' };
    var total = 0; o.lines.forEach(function(l){ total += (Number(o.sheet.getRange(l.line, 15).getValue()) || 0); });
    var inv = ''; var dd = ss.getSheetByName(TAB_DISPATCH_DETAILS);
    if (dd && dd.getLastRow() > 1) dd.getRange(2,1,dd.getLastRow()-1,4).getValues().forEach(function(r){ if (String(r[0]) === String(b.orderId)) inv = String(r[3]||''); });
    var sh = ss.getSheetByName('Incentive_Payments'); if (!sh) { sh = ss.insertSheet('Incentive_Payments'); sh.getRange(1,1,1,8).setValues([['OrderID','InvoiceNo','InvoiceAmount','PaidAmount','PaidDate','Status','Reference','RecordedBy']]).setFontWeight('bold'); sh.setFrozenRows(1); }
    var line = 0; if (sh.getLastRow() > 1) sh.getRange(2,1,sh.getLastRow()-1,1).getValues().forEach(function(r, i){ if (String(r[0]) === String(b.orderId)) line = i + 2; });
    var today = Utilities.formatDate(new Date(), 'Asia/Kolkata', 'yyyy-MM-dd'), who = b.distName || b.distId;
    var row = [b.orderId, inv, Math.round(total*100)/100, paid ? Math.round(total*100)/100 : 0, paid ? today : '', paid ? 'Paid' : 'Unpaid', 'Marked by distributor', who];
    if (line) sh.getRange(line,1,1,8).setValues([row]); else sh.appendRow(row);
    logOrderStatus_(ss, b.orderId, paid ? 'Marked paid' : 'Marked unpaid', who, 'distributor', { amount:row[2] });
    return { ok:true, paid:paid, amount:row[2], message: paid ? 'Marked as paid' : 'Marked as unpaid' };
  });
}
function distPaidList(distId){
  if (!distId) return { ok:false, error:'Distributor is required' };
  var ss = SpreadsheetApp.openById(SHEET_ID), sh = ss.getSheetByName('Incentive_Payments'), out = {};
  if (sh && sh.getLastRow() > 1) sh.getRange(2,1,sh.getLastRow()-1,8).getValues().forEach(function(r){ if (r[0]) out[String(r[0])] = String(r[5]||'') === 'Paid'; });
  return { ok:true, paid:out };
}

// ── Super Stockist view. A Super Stockist logs in to the SAME distributor console with his own distributor ID: orders addressed to him
// are accepted / dispatched / marked paid exactly like any distributor's. This extra call lets him also SEE (read-only) the orders placed on
// the distributors and sub-distributors below him in the Org structure. Nothing here changes any order.
function dopsNetworkOf_(ss, distId){
  if (!ss.getSheetByName('Org_Entities') || typeof orgLoad_ !== 'function') return null;
  var org = orgLoad_(ss), today = orgToday_(), id = String(distId||'').trim();
  var me = org.rows.filter(function(r){ return r.linkType === 'DISTRIBUTOR' && r.linkId === id && OrgCore.activeAt(r, today); })[0]; if (!me) return null;
  var members = {};
  OrgCore.subtreeAt(org.rows, me.entityId, today).forEach(function(eid){ var r = OrgCore.rowAt(org.rows, eid, today); if (r && r.linkType === 'DISTRIBUTOR' && r.linkId && r.linkId !== id) members[r.linkId] = { id:r.linkId, name:r.name, level:r.levelCode, orders:0, pending:0, value:0 }; });
  return Object.keys(members).length ? { me:me, members:members } : null;
}
// Flag only (no business data): lets the page decide whether to show the Network tab.
function distIsSS(distId){ var n = dopsNetworkOf_(SpreadsheetApp.openById(SHEET_ID), distId); return { ok:true, isSuperStockist:!!n }; }
function distNetwork(distId, pin){
  var v = verifyPin(String(distId||''), String(pin||''), 'dist'); if (!v || !v.ok) return { ok:false, error:'Incorrect PIN' };
  var ss = SpreadsheetApp.openById(SHEET_ID), id = String(distId).trim(), net = dopsNetworkOf_(ss, id);
  if (!net) return { ok:true, isSuperStockist:false };
  var me = net.me, members = net.members;
  var sh = ss.getSheetByName(TAB_ORDERS), byOrder = {}, order = [];
  if (sh && sh.getLastRow() > 1) sh.getRange(2,1,sh.getLastRow()-1,20).getValues().forEach(function(r){
    var oid = String(r[0]||''), d = String(r[19]||'').trim(); if (!oid || !members[d]) return;
    var o = byOrder[oid]; if (!o) { o = byOrder[oid] = { orderId:oid, date:(r[1] instanceof Date ? Utilities.formatDate(r[1],'Asia/Kolkata','yyyy-MM-dd') : String(r[1]||'').slice(0,10)), status:String(r[3]||''), distId:d, distName:members[d].name, salesman:String(r[5]||''), buyer:String(r[7]||''), total:0 }; order.push(o); }
    o.total += Number(r[14]) || 0; });
  order.forEach(function(o){ o.total = Math.round(o.total*100)/100; var m = members[o.distId]; m.orders++; if (o.status === 'Pending') m.pending++; if (o.status !== 'Cancelled' && o.status !== 'Rejected') m.value += o.total; });
  order.sort(function(a,b){ return a.date < b.date ? 1 : a.date > b.date ? -1 : 0; });
  return { ok:true, isSuperStockist:true, me:{ id:id, name:me.name, entityId:me.entityId }, members:Object.keys(members).map(function(k){ var m = members[k]; m.value = Math.round(m.value*100)/100; return m; }), orders:order.slice(0, 400), asOf:new Date().toISOString() };
}
