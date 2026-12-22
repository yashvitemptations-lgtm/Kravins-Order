// ═══════════════════════════════════════════════════════════════════════════
// KRAVINS INCENTIVE WORKFLOW  (DEV)  — approval, payout, adjustments, period close, statements
// Works on Incentive_Results (status column is the single source of truth). Calculation never
// touches a result that has left ESTIMATED. Tabs are created on first use (nothing to run by hand).
// Money is only RECORDED here (payment date + reference). No bank or payroll integration.
// ═══════════════════════════════════════════════════════════════════════════
var INCENTIVE_WF_VERSION = '2026.12.22-wf1';

var INC_WF_TABS = {
  'Incentive_Workflow':    ['At','Key','Code','EmpId','Period','From','To','Actor','Reason','Reference','Amount'],
  'Incentive_Payouts':     ['Key','Code','EmpId','Period','ApprovedAmount','ApprovedBy','ApprovedAt','PayDate','PayRef','PaidAmount','PaidBy','PaidAt'],
  'Incentive_Adjustments': ['AdjID','Key','Code','EmpId','Period','Amount','Kind','Reason','Actor','At'],
  'Incentive_Periods':     ['Key','Code','Period','Status','ClosedBy','ClosedAt','ReopenedBy','ReopenedAt','Reason','VersionAtClose']
};
// Columns kept as text so Google Sheets does not turn 2026-12 or 00123 into dates/numbers.
var INC_WF_TEXTCOLS = { 'Incentive_Workflow':[5,6,7,10], 'Incentive_Payouts':[4,8,9], 'Incentive_Adjustments':[5], 'Incentive_Periods':[3] };

// ── pure rules ──
var IncWf = (function(){
  var T = {
    verify:  { from:['ESTIMATED'],                      to:'VERIFIED' },
    submit:  { from:['VERIFIED'],                       to:'SUBMITTED' },
    approve: { from:['SUBMITTED'],                      to:'APPROVED' },
    reject:  { from:['SUBMITTED','HELD'],               to:'REJECTED', reason:true },
    hold:    { from:['SUBMITTED','APPROVED','PAYABLE'], to:'HELD',     reason:true },
    release: { from:['HELD'],                           to:'SUBMITTED' },
    payable: { from:['APPROVED'],                       to:'PAYABLE' },
    pay:     { from:['PAYABLE'],                        to:'PAID',     pay:true },
    reverse: { from:['PAID'],                           to:'REVERSED', reason:true },
    reset:   { from:['REJECTED','VERIFIED'],            to:'ESTIMATED',reason:true }
  };
  function check(action, status, d){
    var t = T[action]; d = d || {};
    if (!t) return 'Unknown action "' + action + '"';
    if (t.from.indexOf(status) < 0) return 'Cannot ' + action + ' a result that is ' + status;
    if (t.reason && !String(d.reason || '').trim()) return 'A reason is required';
    if (t.pay) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(String(d.payDate || ''))) return 'Payment date (yyyy-mm-dd) is required';
      if (!String(d.reference || '').trim()) return 'Payment reference is required';
    }
    return '';
  }
  function r2(n){ return Math.round((Number(n) || 0) * 100) / 100; }
  return { check:check, next:function(a){ return T[a] ? T[a].to : ''; }, actions:Object.keys(T), r2:r2 };
})();

// ── sheet helpers ──
function incWfEnsure_(ss){
  Object.keys(INC_WF_TABS).forEach(function(n){
    var sh = ss.getSheetByName(n);
    if (!sh) { sh = ss.insertSheet(n); sh.getRange(1,1,1,INC_WF_TABS[n].length).setValues([INC_WF_TABS[n]]).setFontWeight('bold'); sh.setFrozenRows(1);
      (INC_WF_TEXTCOLS[n] || []).forEach(function(c){ sh.getRange(1,c,Math.max(sh.getMaxRows(),2),1).setNumberFormat('@'); }); }
  });
}
function incWfRows_(ss, n){ var sh = ss.getSheetByName(n); return sh && sh.getLastRow() > 1 ? sh.getRange(2,1,sh.getLastRow()-1,INC_WF_TABS[n].length).getValues() : []; }
function incWfLog_(ss, key, code, emp, period, from, to, actor, reason, ref, amount){
  ss.getSheetByName('Incentive_Workflow').appendRow([new Date(), key, code, emp, period, from, to, actor, reason || '', ref || '', amount === undefined ? '' : amount]);
}
function incEmpNames_(ss){
  var m = {}; try { (getSalesmen().salesmen || []).forEach(function(s){ m[s.id] = s.name; }); } catch (e) {}
  try { if (typeof orgLoad_ === 'function' && ss.getSheetByName('Org_Entities')) orgLoad_(ss).rows.forEach(function(r){ m[r.entityId] = r.name; }); } catch (e) {}
  return m;
}
function incAdjSums_(ss){ var s = {}; incWfRows_(ss,'Incentive_Adjustments').forEach(function(r){ s[r[1]] = IncWf.r2((s[r[1]] || 0) + (Number(r[5]) || 0)); }); return s; }
function incPayoutMap_(ss){ var m = {}; incWfRows_(ss,'Incentive_Payouts').forEach(function(r, i){ m[String(r[0])] = { row:r, line:i + 2 }; }); return m; }
function incPeriodClosed_(ss, code, key){
  var closed = false; incWfRows_(ss,'Incentive_Periods').forEach(function(r){ if (String(r[0]) === code + '|' + key && String(r[3]) === 'Closed') closed = true; });
  return closed;
}
function incResultView_(r, names, pay, adj){
  var key = String(r[0]), st = String(r[10]), amount = Number(r[8]) || 0, p = pay[key] ? pay[key].row : null, a = adj[key] || 0;
  var approved = p ? Number(p[4]) || 0 : 0, locked = ['APPROVED','PAYABLE','PAID','HELD','REVERSED'].indexOf(st) >= 0 && p;
  var net = locked ? IncWf.r2(approved + a) : amount, paid = (st === 'PAID' && p) ? Number(p[9]) || 0 : 0;
  return { key:key, code:String(r[1]), version:r[2], empId:String(r[3]), name:names[String(r[3])] || String(r[3]), period:incPer_(r[5], r[4]), amount:amount, status:st,
    approved:approved, adjustments:a, net:net, paid:paid, pending:(st === 'APPROVED' || st === 'PAYABLE') ? net : 0, payDate:p ? incD_(p[7]) : '', payRef:p ? String(p[8] || '') : '',
    explanation:String(r[9] || ''), calcAt:String(r[11] || '') };
}

// ── payroll link (Phase 4) ──
// results already inside a payroll: key -> {month,status}. Returns {} when payroll is not set up (nothing is blocked then).
function incPayrollLinks_(){ try { return typeof hrPayIncentLinksAll_ === 'function' ? hrPayIncentLinksAll_() : {}; } catch (e) { return {}; } }
// called by payroll (already inside its lock) once an employee's salary is fully paid: the incentive results inside it become PAID.
// items: [{key, amount}]. Nothing is written unless every result can be marked.
function incPayrollMarkPaid_(ss, items, payDate, ref, actor){
  incWfEnsure_(ss);
  var resSh = ss.getSheetByName('Incentive_Results'), res = incRows_(ss,'Incentive_Results'), idx = {}; res.forEach(function(r, i){ idx[String(r[0])] = i; });
  var pay = incPayoutMap_(ss), paySh = ss.getSheetByName('Incentive_Payouts'), now = new Date(), plan = [];
  for (var n = 0; n < items.length; n++) {
    var key = String(items[n].key), i = idx[key];
    if (i === undefined) return { ok:false, error:'Result ' + key + ' not found' };
    var st = String(res[i][10]); if (st === 'PAID') continue;
    if (st !== 'APPROVED' && st !== 'PAYABLE') return { ok:false, error:'Result ' + key + ' is ' + st + ' and cannot be marked paid' };
    if (!pay[key]) return { ok:false, error:'No approved amount recorded for result ' + key };
    plan.push({ key:key, i:i, st:st, p:pay[key], amount:IncWf.r2((Number(pay[key].row[4]) || 0) + (incAdjSums_(ss)[key] || 0)) });
  }
  plan.forEach(function(x){
    var row = res[x.i], prow = x.p.row.slice(); prow[7] = payDate; prow[8] = ref; prow[9] = x.amount; prow[10] = actor; prow[11] = now;
    paySh.getRange(x.p.line,1,1,12).setValues([prow]); resSh.getRange(x.i + 2, 11).setValue('PAID');
    incWfLog_(ss, x.key, String(row[1]), String(row[3]), incPer_(row[5], row[4]), x.st, 'PAID', actor, 'Paid through payroll', ref, x.amount);
  });
  if (plan.length) incAudit_(ss, '', 'WF_PAYROLL_PAID', actor, '', plan.length + ' result(s) paid through payroll');
  return { ok:true, count:plan.length };
}

// ── endpoints ──
function incWfList(pin, code, period){
  if (!incAdminOk_(pin)) return { ok:false, error:'Incorrect admin PIN' };
  var ss = SpreadsheetApp.openById(SHEET_ID); if (!ss.getSheetByName('Incentive_Results')) return { ok:false, error:'Incentive tabs not set up yet. Run setupIncentiveSheets once.' };
  incWfEnsure_(ss);
  var names = incEmpNames_(ss), pay = incPayoutMap_(ss), adj = incAdjSums_(ss), out = [], sum = {};
  incRows_(ss,'Incentive_Results').forEach(function(r){
    if (!r[0] || (code && r[1] !== code) || (period && incPer_(r[5], r[4]) !== period)) return;
    var v = incResultView_(r, names, pay, adj); out.push(v);
    var s = sum[v.status] = sum[v.status] || { count:0, amount:0 }; s.count++; s.amount = IncWf.r2(s.amount + v.net);
  });
  var closed = {}; incWfRows_(ss,'Incentive_Periods').forEach(function(r){ closed[String(r[0])] = String(r[3]); });
  return { ok:true, rows:out, summary:sum, periods:closed, makerChecker:incMakerChecker_(), version:INCENTIVE_WF_VERSION };
}

// One action over one or many results (bulk). Each result is checked separately and reported separately.
function incWfAct(pin, actor, action, keys, d){
  if (!incAdminOk_(pin)) return { ok:false, error:'Incorrect admin PIN' };
  if (!actor || !String(actor).trim()) return { ok:false, error:'Your name is required' };
  actor = String(actor).trim(); d = d || {};
  if (IncWf.actions.indexOf(action) < 0) return { ok:false, error:'Unknown action' };
  if (!keys || !keys.length) return { ok:false, error:'Select at least one result' };
  return incLocked_(function(){
    var ss = SpreadsheetApp.openById(SHEET_ID); incWfEnsure_(ss);
    var resSh = ss.getSheetByName('Incentive_Results'), res = incRows_(ss,'Incentive_Results'), idx = {};
    res.forEach(function(r, i){ idx[String(r[0])] = i; });
    var pay = incPayoutMap_(ss), paySh = ss.getSheetByName('Incentive_Payouts'), adj = incAdjSums_(ss), wf = incWfRows_(ss,'Incentive_Workflow');
    var lastSubmitter = {}; wf.forEach(function(r){ if (String(r[6]) === 'SUBMITTED') lastSubmitter[String(r[1])] = String(r[7]).trim().toLowerCase(); });
    var usedRef = {}; Object.keys(pay).forEach(function(k){ var p = pay[k].row; if (p[8]) usedRef[String(p[2]) + '|' + String(p[8]).trim().toLowerCase()] = k; });
    var results = [], done = 0, now = new Date(), plinks = incPayrollLinks_();
    keys.forEach(function(key){
      key = String(key); var i = idx[key];
      function fail(m){ results.push({ key:key, ok:false, error:m }); }
      if (i === undefined) return fail('Result not found');
      if (plinks[key]) return fail('Already included in payroll ' + plinks[key].month + ' - it is paid and managed there');
      var row = res[i], st = String(row[10]), emp = String(row[3]), code = String(row[1]), per = incPer_(row[5], row[4]);
      var err = IncWf.check(action, st, d); if (err) return fail(err);
      if (action === 'approve' && incMakerChecker_() && lastSubmitter[key] === actor.toLowerCase()) return fail('Maker-checker is on: the person who submitted cannot approve');
      if (action === 'reset' && incPeriodClosed_(ss, code, per)) return fail('Period ' + per + ' is closed. Reopen it first');
      var amount = Number(row[8]) || 0, to = IncWf.next(action), ref = '';
      if (action === 'approve') {
        var arow = [key, code, emp, per, amount, actor, now, '', '', '', '', ''];
        if (pay[key]) { paySh.getRange(pay[key].line,1,1,12).setValues([arow]); pay[key].row = arow; } else { paySh.appendRow(arow); pay[key] = { row:arow, line:paySh.getLastRow() }; }
      }
      if (action === 'pay') {
        ref = String(d.reference).trim();
        var dup = usedRef[emp + '|' + ref.toLowerCase()]; if (dup) return fail('Reference "' + ref + '" was already recorded for ' + emp + ' (' + dup + ')');
        var p = pay[key]; if (!p) return fail('No approved amount recorded for this result');
        var net = IncWf.r2((Number(p.row[4]) || 0) + (adj[key] || 0));
        var prow = p.row.slice(); prow[7] = d.payDate; prow[8] = ref; prow[9] = net; prow[10] = actor; prow[11] = now;
        paySh.getRange(p.line,1,1,12).setValues([prow]); p.row = prow; usedRef[emp + '|' + ref.toLowerCase()] = key; amount = net;
      }
      resSh.getRange(i + 2, 11).setValue(to); res[i][10] = to;
      incWfLog_(ss, key, code, emp, per, st, to, actor, d.reason || d.note || '', ref, amount);
      if (to === 'SUBMITTED') lastSubmitter[key] = actor.toLowerCase();
      results.push({ key:key, ok:true, from:st, to:to }); done++;
    });
    incAudit_(ss, '', 'WF_' + action.toUpperCase(), actor, '', done + ' of ' + keys.length + ' done');
    return { ok:true, done:done, failed:keys.length - done, results:results, message:done + ' of ' + keys.length + ' result(s) ' + action };
  });
}

// Adjustment recorded separately; the approved amount is never edited.
function incAdjust(pin, actor, key, amount, reason){
  if (!incAdminOk_(pin)) return { ok:false, error:'Incorrect admin PIN' };
  if (!actor || !String(actor).trim()) return { ok:false, error:'Your name is required' };
  amount = Number(amount); if (!isFinite(amount) || amount === 0) return { ok:false, error:'Enter the adjustment amount (plus or minus, not zero)' };
  if (!String(reason || '').trim()) return { ok:false, error:'A reason is required for every adjustment' };
  return incLocked_(function(){
    var ss = SpreadsheetApp.openById(SHEET_ID); incWfEnsure_(ss);
    var row = null; incRows_(ss,'Incentive_Results').forEach(function(r){ if (String(r[0]) === String(key)) row = r; });
    if (!row) return { ok:false, error:'Result not found' };
    var plk = incPayrollLinks_()[String(key)]; if (plk) return { ok:false, error:'Already included in payroll ' + plk.month + ' - correct it with a one-off item in payroll instead' };
    var st = String(row[10]); if (['APPROVED','PAYABLE','PAID'].indexOf(st) < 0) return { ok:false, error:'Adjustments are only for approved, payable or paid results (this one is ' + st + ')' };
    var pay = incPayoutMap_(ss)[String(key)], approved = pay ? Number(pay.row[4]) || 0 : 0, sofar = incAdjSums_(ss)[String(key)] || 0;
    if (approved + sofar + amount < 0) return { ok:false, error:'The adjustment would take the total below zero' };
    var id = 'ADJ-' + Utilities.getUuid().slice(0, 8).toUpperCase(), per = incPer_(row[5], row[4]);
    ss.getSheetByName('Incentive_Adjustments').appendRow([id, String(key), String(row[1]), String(row[3]), per, IncWf.r2(amount), st === 'PAID' ? 'POST_PAYMENT' : 'ADJUSTMENT', String(reason).trim(), String(actor).trim(), new Date()]);
    incWfLog_(ss, String(key), String(row[1]), String(row[3]), per, st, st, String(actor).trim(), 'Adjustment ' + amount + ': ' + reason, id, IncWf.r2(amount));
    incAudit_(ss, String(row[1]), 'ADJUST', String(actor).trim(), String(approved + sofar), String(IncWf.r2(approved + sofar + amount)));
    return { ok:true, adjId:id, net:IncWf.r2(approved + sofar + amount), message:'Adjustment recorded. The approved amount itself is unchanged.' };
  });
}

// Close or reopen one incentive period. Closed = calculation is refused until reopened (with a reason).
function incPeriod(pin, actor, code, period, mode, reason){
  if (!incAdminOk_(pin)) return { ok:false, error:'Incorrect admin PIN' };
  if (!actor || !String(actor).trim()) return { ok:false, error:'Your name is required' };
  actor = String(actor).trim();
  return incLocked_(function(){
    var ss = SpreadsheetApp.openById(SHEET_ID); incWfEnsure_(ss);
    var cur = null; incLoadSchemes_(ss).forEach(function(x){ if (x.code === code) cur = x; });
    if (!cur) return { ok:false, error:'Incentive not found' };
    if (!IncentiveCore.periodRange(cur.periodType, period)) return { ok:false, error:'Invalid period ' + period };
    var sh = ss.getSheetByName('Incentive_Periods'), rows = incWfRows_(ss,'Incentive_Periods'), key = code + '|' + period, line = 0, prev = null;
    rows.forEach(function(r, i){ if (String(r[0]) === key) { line = i + 2; prev = r; } });
    if (mode === 'close') {
      if (prev && String(prev[3]) === 'Closed') return { ok:false, error:'Period ' + period + ' is already closed' };
      var row = [key, code, period, 'Closed', actor, new Date(), '', '', String(reason || ''), cur.version];
      if (line) sh.getRange(line,1,1,10).setValues([row]); else sh.appendRow(row);
      incAudit_(ss, code, 'PERIOD_CLOSE', actor, '', period + ' (version ' + cur.version + ')');
      return { ok:true, message:'Period ' + period + ' closed. Calculation is locked until it is reopened.' };
    }
    if (mode === 'reopen') {
      if (!prev || String(prev[3]) !== 'Closed') return { ok:false, error:'Period ' + period + ' is not closed' };
      if (!String(reason || '').trim()) return { ok:false, error:'A reason is required to reopen a period' };
      if (incMakerChecker_() && String(prev[4]).trim().toLowerCase() === actor.toLowerCase()) return { ok:false, error:'Maker-checker is on: a different person must reopen this period' };
      var nrow = prev.slice(); nrow[3] = 'Open'; nrow[6] = actor; nrow[7] = new Date(); nrow[8] = String(reason).trim();
      sh.getRange(line,1,1,10).setValues([nrow]);
      incAudit_(ss, code, 'PERIOD_REOPEN', actor, '', period + ': ' + reason);
      return { ok:true, message:'Period ' + period + ' reopened. The earlier calculation and approvals are kept.' };
    }
    return { ok:false, error:'Unknown mode' };
  });
}

// One employee's statement: every incentive, the numbers, the qualifying orders behind them.
function incStatement(pin, empId, period){
  if (!incAdminOk_(pin)) return { ok:false, error:'Incorrect admin PIN' };
  if (!empId) return { ok:false, error:'Choose an employee' };
  var ss = SpreadsheetApp.openById(SHEET_ID); incWfEnsure_(ss);
  var names = incEmpNames_(ss), pay = incPayoutMap_(ss), adj = incAdjSums_(ss), lines = [], tot = { calculated:0, approved:0, adjustments:0, paid:0, pending:0 }, schemes = {};
  incLoadSchemes_(ss).forEach(function(s){ schemes[s.code] = s.name; });
  incRows_(ss,'Incentive_Results').forEach(function(r){
    if (String(r[3]) !== String(empId) || (period && incPer_(r[5], r[4]) !== period)) return;
    var v = incResultView_(r, names, pay, adj); v.schemeName = schemes[v.code] || v.code; lines.push(v);
    if (['REJECTED','REVERSED'].indexOf(v.status) < 0) { tot.calculated += v.amount; tot.approved += v.approved; tot.adjustments += v.adjustments; tot.paid += v.paid; tot.pending += v.pending; }
  });
  Object.keys(tot).forEach(function(k){ tot[k] = IncWf.r2(tot[k]); });
  var txns = incRows_(ss,'Incentive_Txn').filter(function(r){ if (String(r[3]) !== String(empId)) return false; return lines.some(function(l){ return l.code === String(r[1]) && incPerMatch_(r[2], l.period); }); })
    .map(function(r){ return { code:String(r[1]), period:incPer_(r[2],'MONTHLY'), orderId:String(r[5]), date:incD_(r[6]), qty:Number(r[7]) || 0, boxes:Number(r[8]) || 0, cartons:Number(r[9]) || 0, value:Number(r[10]) || 0 }; });
  var hist = incWfRows_(ss,'Incentive_Workflow').filter(function(r){ return String(r[3]) === String(empId) && (!period || String(r[4]) === period); })
    .map(function(r){ return { at:String(r[0]), key:String(r[1]), from:String(r[5]), to:String(r[6]), actor:String(r[7]), reason:String(r[8]), reference:String(r[9]) }; });
  return { ok:true, empId:String(empId), name:names[String(empId)] || String(empId), period:period || '', lines:lines, totals:tot, transactions:txns, history:hist };
}

// Liability by status, by incentive, by employee.
function incLiability(pin, period, code){
  if (!incAdminOk_(pin)) return { ok:false, error:'Incorrect admin PIN' };
  var ss = SpreadsheetApp.openById(SHEET_ID); incWfEnsure_(ss);
  var names = incEmpNames_(ss), pay = incPayoutMap_(ss), adj = incAdjSums_(ss), byStatus = {}, bySch = {}, byEmp = {}, grand = 0;
  incRows_(ss,'Incentive_Results').forEach(function(r){
    if (!r[0] || (code && r[1] !== code) || (period && incPer_(r[5], r[4]) !== period)) return;
    var v = incResultView_(r, names, pay, adj), s = byStatus[v.status] = byStatus[v.status] || { count:0, amount:0 };
    s.count++; s.amount = IncWf.r2(s.amount + v.net);
    if (['REJECTED','REVERSED'].indexOf(v.status) >= 0) return;
    var a = bySch[v.code] = bySch[v.code] || { amount:0, paid:0 }; a.amount = IncWf.r2(a.amount + v.net); a.paid = IncWf.r2(a.paid + v.paid);
    var e = byEmp[v.empId] = byEmp[v.empId] || { name:v.name, amount:0, paid:0 }; e.amount = IncWf.r2(e.amount + v.net); e.paid = IncWf.r2(e.paid + v.paid);
    grand = IncWf.r2(grand + v.net);
  });
  return { ok:true, period:period || '', byStatus:byStatus, byIncentive:bySch, byEmployee:byEmp, total:grand };
}


// ═══════════ Manager (ASM / RSH / any management level) console: PIN access + dashboard ═══════════
// Access lives in Org_Access (one row per management entity). The PIN is stored as a one-way hash, never as text.
var MGR_HDR = ['EntityID','PinHash','Active','SetBy','SetAt'];
function mgrHash_(entityId, pin){ return Utilities.base64Encode(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, 'kravins-mgr|' + entityId + '|' + pin)); }
function mgrAccessSheet_(ss){ var sh = ss.getSheetByName('Org_Access'); if (!sh) { sh = ss.insertSheet('Org_Access'); sh.getRange(1,1,1,MGR_HDR.length).setValues([MGR_HDR]).setFontWeight('bold'); sh.setFrozenRows(1); sh.getRange(1,2,Math.max(sh.getMaxRows(),2),1).setNumberFormat('@'); } return sh; }
function orgSetAccess(pin, actor, entityId, newPin, active){
  if (!incAdminOk_(pin)) return { ok:false, error:'Incorrect admin PIN' };
  if (!actor) return { ok:false, error:'Your name is required' };
  entityId = String(entityId||'').trim(); newPin = String(newPin||'').trim();
  if (!entityId) return { ok:false, error:'Choose a person' };
  var ss = SpreadsheetApp.openById(SHEET_ID); if (!ss.getSheetByName('Org_Entities')) return { ok:false, error:'Organisation tabs are not set up yet' };
  var org = orgLoad_(ss), ent = org.rows.filter(function(r){ return r.entityId === entityId; })[0];
  if (!ent) return { ok:false, error:'No such person in the organisation structure' };
  if (ent.linkType === 'SALESMAN') return { ok:false, error:'Salesmen use their own console and PIN' };
  var sh = mgrAccessSheet_(ss), line = 0, cur = null;
  if (sh.getLastRow() > 1) sh.getRange(2,1,sh.getLastRow()-1,5).getValues().forEach(function(r, i){ if (String(r[0]) === entityId) { line = i + 2; cur = r; } });
  if (!cur && !/^\d{4,8}$/.test(newPin)) return { ok:false, error:'Give a PIN of 4 to 8 digits' };
  if (newPin && !/^\d{4,8}$/.test(newPin)) return { ok:false, error:'PIN must be 4 to 8 digits' };
  var row = [entityId, newPin ? mgrHash_(entityId, newPin) : String(cur[1]), (active === false || active === 'No') ? 'No' : 'Yes', actor, new Date()];
  if (line) sh.getRange(line,1,1,5).setValues([row]); else sh.appendRow(row);
  return { ok:true, message: (newPin ? 'PIN set' : 'Access updated') + ' for ' + ent.name };
}
function mgrVerify_(ss, entityId, pin){
  entityId = String(entityId||'').trim(); var sh = ss.getSheetByName('Org_Access'); if (!entityId || !sh || sh.getLastRow() < 2) return null;
  var hit = null, h = mgrHash_(entityId, String(pin||'').trim());
  sh.getRange(2,1,sh.getLastRow()-1,5).getValues().forEach(function(r){ if (String(r[0]) === entityId && String(r[1]) === h && String(r[2]) !== 'No') hit = r; });
  if (!hit) return null;
  var org = orgLoad_(ss), today = incToday_(), ent = org.rows.filter(function(r){ return r.entityId === entityId && OrgCore.activeAt(r, today); })[0] || org.rows.filter(function(r){ return r.entityId === entityId; }).pop();
  return ent ? { org:org, ent:ent } : null;
}
function mgrLogin(entityId, pin){
  var ss = SpreadsheetApp.openById(SHEET_ID), v = mgrVerify_(ss, entityId, pin); if (!v) return { ok:false, error:'Incorrect ID or PIN' };
  var lv = v.org.levels.filter(function(l){ return l.code === v.ent.levelCode; })[0];
  return { ok:true, id:v.ent.entityId, name:v.ent.name, level:v.ent.levelCode, levelName: lv ? lv.name : v.ent.levelCode };
}
// Everything a manager may see is limited to the salesmen below him/her in the structure.
function mgrDashboard(entityId, pin, periodKey){
  var ss = SpreadsheetApp.openById(SHEET_ID), v = mgrVerify_(ss, entityId, pin); if (!v) return { ok:false, error:'Incorrect ID or PIN' };
  var today = incToday_(), key = periodKey || IncentiveCore.periodKeyFor('MONTHLY', today), range = IncentiveCore.periodRange('MONTHLY', key); if (!range) return { ok:false, error:'Invalid period' };
  var org = v.org, ent = v.ent, asOf = range.from < ent.from ? ent.from : range.from;
  var names = {}, targets = {}; (getSalesmen().salesmen || []).forEach(function(s){ names[s.id] = s.name; targets[s.id] = Number(s.target) || 0; });
  var members = []; OrgCore.subtreeAt(org.rows, ent.entityId, asOf, 'SM').forEach(function(eid){ var r = OrgCore.rowAt(org.rows, eid, asOf); if (r && r.linkType === 'SALESMAN' && members.indexOf(r.linkId) < 0) members.push(r.linkId); });
  var memberSet = {}; members.forEach(function(m){ memberSet[m] = 1; });
  var shared = incShared_(ss), prods = shared.products || {};
  var per = {}, byProd = {}, byDist = {}, orderIds = {}, total = 0;
  members.forEach(function(m){ per[m] = { id:m, name:names[m] || m, sales:0, orders:{}, retailers:{}, target:targets[m] || 0 }; });
  shared.orders.forEach(function(o){
    var st = String(o.status||'').toLowerCase(); if (!memberSet[o.empId] || st === 'cancelled' || st === 'rejected' || !o.date || o.date < range.from || o.date > range.to) return;
    total += o.value; var p = per[o.empId]; p.sales += o.value; p.orders[o.orderId] = 1; p.retailers[o.buyerId] = 1; orderIds[o.orderId] = 1;
    var b = byProd[o.code] = byProd[o.code] || { code:o.code, name:(prods[o.code] && prods[o.code].name) || o.code, qty:0, value:0 }; b.qty += o.qty; b.value += o.value;
    var d = byDist[o.distributor || '-'] = byDist[o.distributor || '-'] || { id:o.distributor || '-', sales:0 }; d.sales += o.value; });
  var r2 = IncentiveCore.r2, teamTarget = 0; members.forEach(function(m){ teamTarget += targets[m] || 0; });
  var ctx = { empId:ent.entityId, members:members, range:range, newRetailers:shared.newRet, firstOrderValue:shared.firstOrder, newDistributors:shared.newDist };
  var newRet = IncentiveCore.metricValue({ type:'NEW_RETAILERS' }, [], ctx), newDist = IncentiveCore.metricValue({ type:'NEW_DISTRIBUTORS' }, [], ctx);
  // this manager's own team incentives
  var pay = incPayoutMap_(ss), adj = incAdjSums_(ss), incs = [], estTotal = 0;
  if (ss.getSheetByName('Incentive_Schemes')) incLoadSchemes_(ss).filter(function(s){ return s.status === 'Active' && s.scope && s.scope.team && String(s.scope.team.level).toUpperCase() === ent.levelCode && (!s.start || s.start <= today) && (!s.end || s.end >= today)
      && (!s.scope.team.employees || s.scope.team.employees === 'ALL' || s.scope.team.employees.indexOf(ent.entityId) >= 0); }).forEach(function(s){
    var k = periodKey || IncentiveCore.periodKeyFor(s.periodType, today), me = incTeamEmployees_(ss, s, k, shared).filter(function(e){ return e.id === ent.entityId; })[0]; if (!me) return;
    var c = incCalcOne_(ss, s, me, k, shared); estTotal += c.res.amount;
    var st = incRows_(ss,'Incentive_Results').filter(function(r){ return r[0] === s.code + '|' + ent.entityId + '|' + k; })[0], view = st ? incResultView_(st, {}, pay, adj) : null;
    incs.push({ code:s.code, name:s.name, period:k, from:c.range.from, to:c.range.to, estimated:c.res.amount, status: st ? String(st[10]) : 'ESTIMATED', metrics:c.res.metrics, next:c.res.next, explanation:c.res.explanation,
      stored: view ? { amount:view.amount, approved:view.approved, adjustments:view.adjustments, net:view.net, paid:view.paid, pending:view.pending, payDate:view.payDate, payRef:view.payRef } : null });
  });
  var team = Object.keys(per).map(function(m){ var p = per[m]; return { id:p.id, name:p.name, sales:r2(p.sales), orders:Object.keys(p.orders).length, retailers:Object.keys(p.retailers).length, target:p.target, achievement:p.target > 0 ? Math.floor(p.sales / p.target * 1000) / 10 : null }; }).sort(function(a,b){ return b.sales - a.sales; });
  var lv = org.levels.filter(function(l){ return l.code === ent.levelCode; })[0];
  return { ok:true, who:{ id:ent.entityId, name:ent.name, level:ent.levelCode, levelName: lv ? lv.name : ent.levelCode }, period:key, range:range,
    summary:{ sales:r2(total), orders:Object.keys(orderIds).length, salesmen:members.length, target:teamTarget, achievement:teamTarget > 0 ? Math.floor(total / teamTarget * 1000) / 10 : null, newRetailers:newRet, newDistributors:newDist },
    team:team, products:Object.keys(byProd).map(function(c){ var b = byProd[c]; return { code:b.code, name:b.name, qty:b.qty, value:r2(b.value) }; }).sort(function(a,b){ return b.value - a.value; }).slice(0, 25),
    distributors:Object.keys(byDist).map(function(d){ return { id:byDist[d].id, sales:r2(byDist[d].sales) }; }).sort(function(a,b){ return b.sales - a.sales; }),
    incentives:incs, estimatedTotal:r2(estTotal), asOf:new Date().toISOString(), note:'Figures are for orders booked by the salesmen in your team. Final incentive is verified and approved by Admin.' };
}
