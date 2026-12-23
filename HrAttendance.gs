// ═══════════════════════════════════════════════════════════════════════════
// KRAVINS HR - PHASE 2: ATTENDANCE, LEAVE, HOLIDAYS  (DEV)
// Everything here is DATA (policies, leave types, holidays, approval chain) - nothing business-specific is hard-coded.
// Attendance is DERIVED, never stored twice: a day is Present when the salesman logged a visit (Visit_Log), or when an approved
// correction says so. Approved leave, holidays and weekly offs are applied on top. The original visit data is never changed.
// Lives in the same restricted HR sheet as Phase 1 (HR_SHEET_ID). Needs HrEngine.gs (hrGate_, hrRows_, hrAppend_ ...).
// ═══════════════════════════════════════════════════════════════════════════
var HR_ATT_VERSION = '2026.12.24-att1';

// ── pure rules (no Google services; fully testable offline) ──
var AttCore = (function(){
  var STAGES = ['MANAGER_THEN_HR','MANAGER_ONLY','HR_ONLY'];
  var PERM_ADD = ['att.view','att.edit','leave.apply','leave.approve'];
  function pd(s){ var p = String(s).split('-').map(Number); return new Date(Date.UTC(p[0], p[1]-1, p[2])); }
  function fmt(d){ return d.toISOString().slice(0,10); }
  function addDays(s, n){ var d = pd(s); d.setUTCDate(d.getUTCDate() + n); return fmt(d); }
  function validDate(s){ if (!/^\d{4}-\d{2}-\d{2}$/.test(String(s || ''))) return false; var d = pd(s); return fmt(d) === s; }
  function dow(s){ return pd(s).getUTCDay(); }
  function range(a, b){ var out = [], c = a, g = 0; while (c <= b && g++ < 800) { out.push(c); c = addDays(c, 1); } return out; }
  // one salary/attendance period: calendar month when start is 1 (or unset), otherwise start-day of the month before up to the day before start-day of the named month
  function pad2(n){ return (n < 10 ? '0' : '') + n; }
  function monthRange(ym, start){
    var p = String(ym).split('-').map(Number), st = Math.floor(Number(start)) || 1;
    if (st > 1 && st <= 28) { var py = p[1] === 1 ? p[0] - 1 : p[0], pm = p[1] === 1 ? 12 : p[1] - 1; return { from:py + '-' + pad2(pm) + '-' + pad2(st), to:ym + '-' + pad2(st - 1) }; }
    var last = new Date(Date.UTC(p[0], p[1], 0)).getUTCDate(); return { from:ym + '-01', to:ym + '-' + pad2(last) };
  }
  // which named month a date belongs to under a start day (21 Nov..20 Dec -> 2026-12)
  function cycleMonth(date, start){
    var st = Math.floor(Number(start)) || 1, y = Number(date.slice(0, 4)), m = Number(date.slice(5, 7)), d = Number(date.slice(8, 10));
    if (st > 1 && st <= 28 && d >= st) { m += 1; if (m > 12) { m = 1; y += 1; } }
    return y + '-' + pad2(m);
  }
  function addMonths(ym, n){ var y = Number(ym.slice(0, 4)), m = Number(ym.slice(5, 7)) - 1 + n; y += Math.floor(m / 12); m = ((m % 12) + 12) % 12; return y + '-' + pad2(m + 1); }
  // a day of a month, kept inside the month (31 in February -> 28)
  function dayOf(ym, day){ var p = ym.split('-').map(Number), last = new Date(Date.UTC(p[0], p[1], 0)).getUTCDate(); return ym + '-' + pad2(Math.min(Math.max(1, Math.floor(day) || 1), last)); }
  function ym(s){ return String(s).slice(0,7); }

  // weekly off text: "0" = Sunday; "0,6" = Sunday and Saturday; "6:2,4" = only the 2nd and 4th Saturday. Names (SUN, SAT) also work.
  var NAMES = { SUN:0, MON:1, TUE:2, WED:3, THU:4, FRI:5, SAT:6 };
  function parseWeeklyOff(txt){
    var out = [], bad = '';
    var s = String(txt === undefined || txt === null ? '' : txt).trim(); if (!s) return { rules:[], error:'' };
    var parts = s.split(';');
    parts.forEach(function(part){
      part = part.trim(); if (!part) return;
      if (part.indexOf(':') >= 0) {
        var a = part.split(':'), d = dayNum(a[0]); var nth = a[1].split(',').map(function(x){ return Number(x); });
        if (d < 0 || nth.some(function(n){ return !(n >= 1 && n <= 5); })) { bad = 'Weekly off "' + part + '" is not valid (use e.g. 6:2,4 for 2nd and 4th Saturday)'; return; }
        out.push({ dow:d, nth:nth });
      } else part.split(',').forEach(function(x){ x = x.trim(); if (!x) return; var d = dayNum(x); if (d < 0) { bad = 'Weekly off "' + x + '" is not a day (use 0 for Sunday ... 6 for Saturday, or SUN, MON ...)'; return; } out.push({ dow:d, nth:null }); });
    });
    return { rules:out, error:bad };
  }
  function dayNum(x){ x = String(x).trim().toUpperCase(); if (NAMES[x.slice(0,3)] !== undefined && isNaN(Number(x))) return NAMES[x.slice(0,3)]; var n = Number(x); return (n >= 0 && n <= 6 && x !== '') ? n : -1; }
  function isWeeklyOff(date, rules){
    var d = dow(date), nth = Math.ceil(Number(date.slice(8,10)) / 7);
    return (rules || []).some(function(r){ return r.dow === d && (!r.nth || r.nth.indexOf(nth) >= 0); });
  }

  // chargeable leave days of a request: weekly offs and holidays inside the range are not charged
  function chargeableDates(from, to, rules, holidays){
    return range(from, to).filter(function(d){ return !isWeeklyOff(d, rules) && !(holidays && holidays[d]); });
  }

  // status of ONE day. ctx: {doj, endDate, today, rules, holidays{date:name}, leaves[{from,to,half,code,paid}], visits{date:{first,count}}, corr{date:{type}}, lateCutoff}
  function dayStatus(ctx, date){
    var o = { date:date, code:'', label:'', present:0, leave:0, unpaidLeave:0, absent:0, late:false, worked:false, first:'' };
    var v = ctx.visits && ctx.visits[date]; if (v) { o.worked = true; o.first = v.first || ''; }
    if ((ctx.doj && date < ctx.doj) || (ctx.endDate && date > ctx.endDate)) { o.code = 'NA'; o.label = 'Not employed'; return o; }
    if (ctx.holidays && ctx.holidays[date]) { o.code = 'H'; o.label = ctx.holidays[date]; return o; }
    if (isWeeklyOff(date, ctx.rules)) { o.code = 'WO'; o.label = 'Weekly off'; return o; }
    var lv = (ctx.leaves || []).filter(function(l){ return date >= l.from && date <= l.to; })[0];
    if (lv) {
      if (lv.half) {
        o.code = 'HL'; o.label = 'Half-day ' + lv.code; o.leave = 0.5; if (!lv.paid) o.unpaidLeave = 0.5;
        if (o.worked) o.present = 0.5; else o.absent = 0.5; return o;
      }
      o.code = 'L'; o.label = lv.code; o.leave = 1; if (!lv.paid) o.unpaidLeave = 1; return o;
    }
    if (o.worked) {
      o.code = 'P'; o.label = 'Present'; o.present = 1;
      if (ctx.lateCutoff && o.first && String(o.first).slice(0,5) > ctx.lateCutoff) { o.late = true; o.label = 'Present (late)'; }
      return o;
    }
    var c = ctx.corr && ctx.corr[date];
    if (c) {
      if (c.type === 'HALF') { o.code = 'HD'; o.label = 'Half day (corrected)'; o.present = 0.5; o.absent = 0.5; }
      else { o.code = 'PC'; o.label = 'Present (corrected)'; o.present = 1; }
      return o;
    }
    if (date > ctx.today) { o.code = 'FUT'; o.label = ''; return o; }
    if (date === ctx.today) { o.code = 'TODAY'; o.label = 'No visit yet'; return o; }
    o.code = 'A'; o.label = 'Absent'; o.absent = 1; return o;
  }
  function month(ctx, from, to){ return range(from, to).map(function(d){ return dayStatus(ctx, d); }); }

  function summarize(days, lateMarksPerHalf, today){
    var s = { days:days.length, employed:0, present:0, paidLeave:0, unpaidLeave:0, holidays:0, weeklyOff:0, absent:0, lateMarks:0, workedOnOffDay:0, lateDeduction:0, lopDays:0, payableDays:0 };
    days.forEach(function(d){
      if (d.code === 'NA' || d.code === 'FUT' || d.code === 'TODAY') return;
      if (today && d.date > today) return;   // future weekly offs and holidays are not counted yet
      s.employed++; s.present += d.present; s.absent += d.absent; s.paidLeave += d.leave - d.unpaidLeave; s.unpaidLeave += d.unpaidLeave;
      if (d.code === 'H') { s.holidays++; if (d.worked) s.workedOnOffDay++; }
      if (d.code === 'WO') { s.weeklyOff++; if (d.worked) s.workedOnOffDay++; }
      if (d.late) s.lateMarks++;
    });
    if (Number(lateMarksPerHalf) > 0) s.lateDeduction = Math.floor(s.lateMarks / Number(lateMarksPerHalf)) * 0.5;
    s.lopDays = r2(s.absent + s.unpaidLeave + s.lateDeduction);
    s.payableDays = r2(s.employed - s.lopDays);
    ['present','paidLeave','unpaidLeave','absent'].forEach(function(k){ s[k] = r2(s[k]); });
    return s;
  }
  function r2(x){ return Math.round(Number(x) * 100) / 100; }

  // ── leave balance ──
  // usage: { CODE: { 'YYYY-MM': days } } built from pending + approved requests. A leave line is
  // {code, mode:'MONTHLY'|'YEARLY'|'UNLIMITED', qty, carry:'NONE'|'WITHIN_YEAR'|'NEXT_YEAR', carryMax}
  function usedIn(usage, code, y, m1, m2){ var u = usage[code] || {}, t = 0; for (var m = m1; m <= m2; m++) t += u[y + '-' + (m < 10 ? '0' : '') + m] || 0; return t; }
  function balance(line, usage, year, month){
    var code = line.code, qty = Number(line.qty) || 0, o = { code:code, mode:line.mode, qty:qty, entitled:0, used:0, available:0, unlimited:false };
    if (line.mode === 'UNLIMITED') { o.unlimited = true; o.used = usedIn(usage, code, year, 1, month); o.available = Infinity; return o; }
    if (line.mode === 'MONTHLY') {
      if (line.carry === 'WITHIN_YEAR') { o.entitled = qty * month; o.used = usedIn(usage, code, year, 1, month); }
      else { o.entitled = qty; o.used = usedIn(usage, code, year, month, month); }
    } else {  // YEARLY
      o.entitled = qty; o.used = usedIn(usage, code, year, 1, 12);
      if (line.carry === 'NEXT_YEAR') {
        var prevUsed = usedIn(usage, code, year - 1, 1, 12), prevRemain = Math.max(0, qty - prevUsed);
        var open = Math.min(prevRemain, Number(line.carryMax) || 0); o.entitled += open; o.carriedIn = open;
      }
    }
    o.available = r2(o.entitled - o.used); o.used = r2(o.used); o.entitled = r2(o.entitled);
    return o;
  }
  function addUsage(usage, code, dates){ usage[code] = usage[code] || {}; dates.forEach(function(d){ var k = ym(d); usage[code][k] = (usage[code][k] || 0) + 1; }); }
  function addUsageDays(usage, code, dates, half){ usage[code] = usage[code] || {}; dates.forEach(function(d){ var k = ym(d); usage[code][k] = (usage[code][k] || 0) + (half ? 0.5 : 1); }); }

  // Validates a NEW leave request. input: {empId, code, from, to, half, doj, today}, env: {types{code:{paid,halfDay,active}}, lines[], usage, rules, holidays, existing[{from,to,status}], halfAllowed}
  function validateLeave(q, env){
    if (!validDate(q.from) || !validDate(q.to)) return { error:'Enter valid dates' };
    if (q.to < q.from) return { error:'The end date is before the start date' };
    if (q.doj && q.from < q.doj) return { error:'The leave starts before the joining date' };
    var t = env.types[q.code]; if (!t || !t.active) return { error:'Unknown or switched-off leave type ' + q.code };
    var line = (env.lines || []).filter(function(l){ return l.code === q.code; })[0];
    if (!line) return { error:q.code + ' is not part of this employee\'s leave policy' };
    if (q.half) {
      if (!env.halfAllowed) return { error:'Half-day leave is not allowed by the attendance policy' };
      if (!t.halfDay) return { error:t.name + ' cannot be taken as a half day' };
      if (q.from !== q.to) return { error:'A half day must be a single date' };
    }
    var dates = chargeableDates(q.from, q.to, env.rules, env.holidays);
    if (!dates.length) return { error:'Those dates are only weekly offs or holidays - nothing to charge' };
    var clash = (env.existing || []).filter(function(e){ return (e.status === 'PENDING_MGR' || e.status === 'PENDING_HR' || e.status === 'APPROVED') && !(q.to < e.from || q.from > e.to); })[0];
    if (clash) return { error:'This overlaps another leave request (' + clash.from + ' to ' + clash.to + ')' };
    var days = q.half ? 0.5 : dates.length;
    // every month touched must stay within the balance
    if (line.mode !== 'UNLIMITED') {
      var u = JSON.parse(JSON.stringify(env.usage || {})); addUsageDays(u, q.code, dates, q.half);
      var months = {}; dates.forEach(function(d){ months[ym(d)] = 1; });
      var keys = Object.keys(months).sort();
      for (var i = 0; i < keys.length; i++) {
        var y = Number(keys[i].slice(0,4)), m = Number(keys[i].slice(5,7)), b = balance(line, u, y, m);
        if (b.available < 0) return { error:'Not enough ' + t.name + ' balance in ' + keys[i] + ' - this request is ' + r2(-b.available) + ' day(s) over. You can ask for unpaid leave instead.' };
      }
    }
    return { ok:true, days:days, dates:dates, paid:t.paid };
  }

  // ── approval workflow ──
  function initialStatus(chain, hasManager){
    if (chain === 'HR_ONLY') return 'PENDING_HR';
    return hasManager ? 'PENDING_MGR' : 'PENDING_HR';
  }
  // stage: 'MGR' | 'HR' | 'ADMIN'. decision: 'approve' | 'reject'. Returns {status} or {error}
  function decide(status, stage, decision, chain, note){
    if (status !== 'PENDING_MGR' && status !== 'PENDING_HR') return { error:'This request is already ' + status };
    if (decision !== 'approve' && decision !== 'reject') return { error:'Choose approve or reject' };
    if (decision === 'reject' && !String(note || '').trim()) return { error:'Give a reason for rejecting' };
    if (stage === 'ADMIN') return { status: decision === 'approve' ? 'APPROVED' : 'REJECTED', override:true };
    if (status === 'PENDING_MGR' && stage !== 'MGR') return { error:'This is waiting for the reporting manager first' };
    if (status === 'PENDING_HR' && stage !== 'HR') return { error:'This is waiting for HR' };
    if (decision === 'reject') return { status:'REJECTED' };
    if (status === 'PENDING_MGR') return { status: chain === 'MANAGER_ONLY' ? 'APPROVED' : 'PENDING_HR' };
    return { status:'APPROVED' };
  }

  // exit date from lifecycle events [{event, effective}] (oldest first). A later REJOIN cancels it.
  function endDateFrom(events){
    var end = '';
    (events || []).forEach(function(e){
      if (e.event === 'RESIGN' || e.event === 'TERMINATE' || e.event === 'EXIT') end = e.effective || end;
      if (e.event === 'REJOIN') end = '';
    });
    return end;
  }

  return { STAGES:STAGES, PERM_ADD:PERM_ADD, validDate:validDate, addDays:addDays, dow:dow, range:range, monthRange:monthRange, cycleMonth:cycleMonth, addMonths:addMonths, dayOf:dayOf, ym:ym, parseWeeklyOff:parseWeeklyOff,
    isWeeklyOff:isWeeklyOff, chargeableDates:chargeableDates, dayStatus:dayStatus, month:month, summarize:summarize, balance:balance, addUsageDays:addUsageDays,
    validateLeave:validateLeave, initialStatus:initialStatus, decide:decide, endDateFrom:endDateFrom, r2:r2 };
})();

// ═══════════ glue: sheets, routes ═══════════
var HR_WF = {
  LEAVE:{ tab:'HR_LeaveReq', status:9,  mgr:12, hr:15, setting:'LEAVE_APPROVAL', what:'Leave request' },
  CORR: { tab:'HR_AttCorr',  status:7,  mgr:10, hr:13, setting:'CORR_APPROVAL',  what:'Attendance correction' }
};

// Idempotent. Creates the Phase 2 tabs, seeds starting rules (all editable), and adds the new permissions to the Phase 1 roles.
function hrAttInit_(ss){
  if (hrSetting_(ss, 'ATT_INIT', '') === 'done') return;
  hrEnsureTabs_(ss);
  var now = new Date();
  function seed(tab, rows){ if (hrRows_(ss, tab).length) return; rows.forEach(function(r){ hrAppend_(ss, tab, r); }); }
  seed('HR_AttPolicies', [
    ['ATT_DEFAULT', 'Field staff - present when a visit is logged', 'VISIT', '0', 'N', '', '', '2026-01-01', '', 1, 'Yes', 'system', now],
    ['ATT_OFFICE',  'Office staff - marked by HR', 'MANUAL', '0', 'N', '', '', '2026-01-01', '', 1, 'Yes', 'system', now] ]);
  seed('HR_LeaveTypes', [['LEAVE','Paid leave','Y','N','Yes',10], ['CL','Casual leave','Y','N','Yes',20], ['SL','Sick leave','Y','N','Yes',30], ['EL','Earned leave','Y','N','Yes',40], ['LWP','Leave without pay','N','N','Yes',90]]);
  seed('HR_LeavePolicies', [
    ['LV_FIELD', 'Salesmen - 2 paid leave a month, no carry-forward', JSON.stringify([{ code:'LEAVE', mode:'MONTHLY', qty:2, carry:'NONE' }, { code:'LWP', mode:'UNLIMITED' }]), '2026-01-01', '', 1, 'Yes', 'system', now],
    ['LV_SENIOR', 'Senior staff - CL 6, SL 6, EL 9 a year, no carry-forward', JSON.stringify([{ code:'CL', mode:'YEARLY', qty:6, carry:'NONE' }, { code:'SL', mode:'YEARLY', qty:6, carry:'NONE' }, { code:'EL', mode:'YEARLY', qty:9, carry:'NONE' }, { code:'LWP', mode:'UNLIMITED' }]), '2026-01-01', '', 1, 'Yes', 'system', now] ]);
  [['LEAVE_APPROVAL','MANAGER_THEN_HR','MANAGER_THEN_HR, MANAGER_ONLY or HR_ONLY'], ['CORR_APPROVAL','MANAGER_THEN_HR','Same choices, for attendance corrections'],
   ['CORR_MAX_DAYS_BACK','31','How many days back a correction may be asked for'], ['DEFAULT_ATT_POLICY','ATT_DEFAULT','Used when an employee has no attendance policy'],
   ['DEFAULT_LEAVE_POLICY','LV_SENIOR','Used when an employee has no leave policy']].forEach(function(r){ if (!hrFindRow_(ss, 'HR_Settings', 0, r[0])) hrAppend_(ss, 'HR_Settings', r); });
  var add = { HR_ACCOUNTS:AttCore.PERM_ADD, HR:AttCore.PERM_ADD, ACCOUNTS:['att.view'], SENIOR:['att.view'] }, roles = ss.getSheetByName('HR_Roles');
  hrRows_(ss, 'HR_Roles').forEach(function(r, i){
    var need = add[String(r[0])]; if (!need) return;
    var have = HrCore.parsePerms(r[2]); need.forEach(function(p){ if (have.indexOf(p) < 0) have.push(p); });
    roles.getRange(i + 2, 3).setValue(have.join(','));
  });
  hrAppend_(ss, 'HR_Settings', ['ATT_INIT', 'done', HR_ATT_VERSION]);
}
function hrAttEnsure_(ss, inLock){
  if (hrSetting_(ss, 'ATT_INIT', '') === 'done') return true;
  if (inLock) { hrAttInit_(ss); return true; }
  var r = lockedRun_(function(){ hrAttInit_(ss); return { ok:true }; });
  return !!(r && r.ok);
}
var HR_SELF_ = null;   // set only by the server's own self-service routes after the employee's ID and PIN are checked; never read from the request
var HR_SELF_PERMS = ['leave.apply', 'att.view'];
function hrAttGate_(b, perm, adminOnly, inLock){
  if (HR_SELF_) {   // an employee acting on his own record: may apply and view, never approve or edit setup
    if (adminOnly || (perm && HR_SELF_PERMS.indexOf(perm) < 0)) return { fail:{ ok:false, error:'Your role does not allow this (' + (perm || 'admin') + ')' } };
    if (!hrAttEnsure_(HR_SELF_.ss, inLock)) return { fail:{ ok:false, retry:true, error:'Busy - please try again' } };
    return { ss:HR_SELF_.ss, a:HR_SELF_.a };
  }
  return hrGateEnsure_(b, perm, adminOnly, inLock, hrAttEnsure_);
}

function hrAttPolOut_(r){ return { policyId:String(r[0]), name:String(r[1]), source:String(r[2]), weeklyOff:String(r[3]), halfDay:String(r[4]).toUpperCase() === 'Y', lateCutoff:String(r[5] || ''), lateMarksPerHalf:Number(r[6]) || 0, from:orgD_(r[7]), to:orgD_(r[8]), version:Number(r[9]) || 1, active:String(r[10]).toLowerCase() !== 'no' }; }
function hrLvPolOut_(r){ var l = []; try { l = JSON.parse(String(r[2] || '[]')); } catch (e) {} return { policyId:String(r[0]), name:String(r[1]), lines:l, from:orgD_(r[3]), to:orgD_(r[4]), version:Number(r[5]) || 1, active:String(r[6]).toLowerCase() !== 'no' }; }
function hrLvOut_(r){ return { reqId:String(r[0]), empId:String(r[1]), code:String(r[2]), from:orgD_(r[3]), to:orgD_(r[4]), days:Number(r[5]) || 0, half:String(r[6]).toUpperCase() === 'Y', reason:String(r[7]), status:String(r[8]), createdBy:String(r[9]), createdAt:String(r[10]), mgrBy:String(r[11]), mgrAt:String(r[12]), mgrNote:String(r[13]), hrBy:String(r[14]), hrAt:String(r[15]), hrNote:String(r[16]) }; }
function hrCrOut_(r){ return { corrId:String(r[0]), empId:String(r[1]), date:orgD_(r[2]), type:String(r[3]), reason:String(r[4]), original:String(r[5]), status:String(r[6]), createdBy:String(r[7]), createdAt:String(r[8]), mgrBy:String(r[9]), mgrAt:String(r[10]), mgrNote:String(r[11]), hrBy:String(r[12]), hrAt:String(r[13]), hrNote:String(r[14]) }; }

// the version of a policy in force on a date (policies are versioned like salary: a change is a new dated row)
function hrPolAt_(ss, tab, id, date){
  var out = null, isAtt = tab === 'HR_AttPolicies', fc = isAtt ? 7 : 3, ac = isAtt ? 10 : 6;
  hrRows_(ss, tab).forEach(function(r){ if (String(r[0]) !== id || String(r[ac]).toLowerCase() === 'no') return; var f = orgD_(r[fc]), t = orgD_(r[fc + 1]); if (f <= date && (!t || t >= date)) out = r; });
  return out ? (isAtt ? hrAttPolOut_(out) : hrLvPolOut_(out)) : null;
}
function hrVersionAppend_(ss, tab, id, from, build){
  var isAtt = tab === 'HR_AttPolicies', fc = isAtt ? 7 : 3, sh = ss.getSheetByName(tab), ver = 1, line = 0, openFrom = '';
  hrRows_(ss, tab).forEach(function(r, i){ if (String(r[0]) !== id) return; ver = Math.max(ver, (Number(r[fc + 2]) || 1) + 1); if (!orgD_(r[fc + 1])) { line = i + 2; openFrom = orgD_(r[fc]); } });
  if (line) {
    if (from <= openFrom) return { error:'The new version must start after ' + openFrom + ' (the current version\'s start date)' };
    (HR_TEXTCOLS[tab] || []).forEach(function(c){ sh.getRange(line, c).setNumberFormat('@'); });
    sh.getRange(line, fc + 2).setValue(AttCore.addDays(from, -1));
  }
  hrAppend_(ss, tab, build(ver)); return { ok:true, version:ver };
}

function hrAttEmps_(ss){
  var m = {}, order = []; hrRows_(ss, 'HR_Employees').forEach(function(r){ if (!r[0]) return; var o = hrEmpOut_(r, false); m[o.empId] = o; order.push(o.empId); });
  return { map:m, order:order };
}
function hrAttTypes_(ss){
  var t = {}; hrRows_(ss, 'HR_LeaveTypes').forEach(function(r){ if (r[0]) t[String(r[0])] = { code:String(r[0]), name:String(r[1]), paid:String(r[2]).toUpperCase() === 'Y', halfDay:String(r[3]).toUpperCase() === 'Y', active:String(r[4]).toLowerCase() !== 'no', sort:Number(r[5]) || 0 }; });
  return t;
}
function hrAttHolidays_(ss){ var h = {}; hrRows_(ss, 'HR_Holidays').forEach(function(r){ if (r[0] && String(r[2]).toLowerCase() !== 'no') h[orgD_(r[0])] = String(r[1]); }); return h; }
function hrAttHistory_(ss){
  var h = {}; hrRows_(ss, 'HR_EmpHistory').forEach(function(r){ (h[String(r[1])] = h[String(r[1])] || []).push({ event:String(r[2]), effective:orgD_(r[3]) }); });
  var end = {}; Object.keys(h).forEach(function(k){ end[k] = AttCore.endDateFrom(h[k]); }); return end;
}
function hrNormDate_(s){
  s = String(s || '').trim(); if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0,10);
  var m = s.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})/); if (m) return m[3] + '-' + (m[2].length < 2 ? '0' : '') + m[2] + '-' + (m[1].length < 2 ? '0' : '') + m[1];
  return '';
}
// first visit per day per salesman, read from the existing Visit_Log (never changed)
function hrAttVisits_(ids, from, to){
  var out = {}, main = SpreadsheetApp.openById(SHEET_ID), sh = main.getSheetByName('Visit_Log');
  if (!sh || sh.getLastRow() < 2) return out;
  var want = {}; ids.forEach(function(i){ want[i] = 1; });
  sh.getRange(2, 2, sh.getLastRow() - 1, 3).getDisplayValues().forEach(function(r){
    var d = hrNormDate_(r[0]), id = String(r[2]).trim(); if (!want[id] || !d || d < from || d > to) return;
    var o = out[id] = out[id] || {}, t = String(r[1]).trim(), x = o[d] = o[d] || { first:t, count:0 }; x.count++; if (t && (!x.first || t < x.first)) x.first = t;
  });
  return out;
}

// everything the calculations need, read once
function hrAttShared_(ss, from, to){
  var emps = hrAttEmps_(ss), types = hrAttTypes_(ss), req = hrRows_(ss, 'HR_LeaveReq').filter(function(r){ return r[0]; }).map(hrLvOut_), cor = hrRows_(ss, 'HR_AttCorr').filter(function(r){ return r[0]; }).map(hrCrOut_);
  return { emps:emps, types:types, holidays:hrAttHolidays_(ss), ends:hrAttHistory_(ss), req:req, corr:cor, from:from, to:to, today:hrToday_(),
    defAtt:hrSetting_(ss, 'DEFAULT_ATT_POLICY', 'ATT_DEFAULT'), defLv:hrSetting_(ss, 'DEFAULT_LEAVE_POLICY', 'LV_SENIOR') };
}
function hrAttPolicyFor_(ss, sh, emp, date){
  return hrPolAt_(ss, 'HR_AttPolicies', emp.attPolicy || sh.defAtt, date) || { policyId:'', name:'(none)', source:'VISIT', weeklyOff:'0', halfDay:false, lateCutoff:'', lateMarksPerHalf:0 };
}
function hrAttCtx_(ss, sh, emp, from, to, visits, noCorr){
  var pol = hrAttPolicyFor_(ss, sh, emp, to < sh.today ? to : sh.today), rules = AttCore.parseWeeklyOff(pol.weeklyOff).rules, corr = {}, leaves = [];
  sh.corr.forEach(function(c){ if (c.empId === emp.empId && c.status === 'APPROVED' && !noCorr) corr[c.date] = { type:c.type }; });
  sh.req.forEach(function(r){ if (r.empId === emp.empId && r.status === 'APPROVED') { var t = sh.types[r.code]; leaves.push({ from:r.from, to:r.to, half:r.half, code:r.code, paid:t ? t.paid : true }); } });
  return { doj:emp.doj, endDate:sh.ends[emp.empId] || '', today:sh.today, rules:rules, holidays:sh.holidays, leaves:leaves, corr:corr,
    visits: pol.source === 'VISIT' ? (visits[emp.empId] || {}) : {}, lateCutoff:pol.lateCutoff, _pol:pol };
}
function hrAttUsage_(sh, emp, rules){
  var u = {}; sh.req.forEach(function(r){ if (r.empId !== emp.empId || (r.status !== 'APPROVED' && r.status !== 'PENDING_MGR' && r.status !== 'PENDING_HR')) return;
    AttCore.addUsageDays(u, r.code, AttCore.chargeableDates(r.from, r.to, rules, sh.holidays), r.half); }); return u;
}
function hrAttBalances_(ss, sh, emp, year, month, rules){
  var lp = hrPolAt_(ss, 'HR_LeavePolicies', emp.leavePolicy || sh.defLv, year + '-' + (month < 10 ? '0' : '') + month + '-01') || hrPolAt_(ss, 'HR_LeavePolicies', emp.leavePolicy || sh.defLv, sh.today), usage = hrAttUsage_(sh, emp, rules);
  if (!lp) return { policy:null, rows:[] };
  return { policy:{ policyId:lp.policyId, name:lp.name }, rows:lp.lines.map(function(l){ var b = AttCore.balance(l, usage, year, month), t = sh.types[l.code] || {};
    return { code:l.code, name:t.name || l.code, paid:t.paid !== false, mode:l.mode, carry:l.carry || 'NONE', entitled:b.unlimited ? null : b.entitled, used:b.used, available:b.unlimited ? null : b.available, unlimited:!!b.unlimited }; }) };
}

// ── read routes ──
// who is in a team/manager/department filter (used by the team table and the Excel export). Reporting lines come from the Structure tab, read-only.
function hrAttPickIds_(sh, b){
  var act = sh.emps.order.filter(function(i){ return sh.emps.map[i].status === 'Active' || sh.emps.map[i].status === 'Notice'; });
  var mid = String(b.managerId || '').trim(), dep = String(b.department || '').trim(), deep = b.deep === true || String(b.deep) === 'true', self = b.includeSelf === true || String(b.includeSelf) === 'true';
  if (mid) {
    var mg = hrManagers_(), kids = {}, want = {}, stack = [mid];
    Object.keys(mg).forEach(function(k){ var m = mg[k].managerId; if (m) (kids[m] = kids[m] || []).push(k); });
    while (stack.length) { var cur = stack.pop(); (kids[cur] || []).forEach(function(k){ if (!want[k]) { want[k] = 1; if (deep) stack.push(k); } }); }
    if (self) want[mid] = 1;
    act = act.filter(function(i){ return want[i]; });
  }
  if (dep) act = act.filter(function(i){ return String(sh.emps.map[i].department || '') === dep; });
  return act;
}
function hrAttFilterLists_(ss){
  var emps = hrAttEmps_(ss), mg = hrManagers_(), names = {}, cnt = {}, deps = {};
  emps.order.forEach(function(i){ var e = emps.map[i]; if (e.status !== 'Active' && e.status !== 'Notice') return; if (e.department) deps[e.department] = 1; var m = mg[i]; if (m && m.managerId) { names[m.managerId] = m.manager || m.managerId; cnt[m.managerId] = (cnt[m.managerId] || 0) + 1; } });
  return { managers:Object.keys(cnt).map(function(k){ return { id:k, name:names[k], reports:cnt[k] }; }).sort(function(a, c){ return a.name < c.name ? -1 : 1; }), departments:Object.keys(deps).sort() };
}
function hrAttConfig(b){
  var g = hrAttGate_(b, 'att.view'); if (g.fail) return g.fail; var ss = g.ss;
  var ap = hrRows_(ss, 'HR_AttPolicies').map(hrAttPolOut_), lp = hrRows_(ss, 'HR_LeavePolicies').map(hrLvPolOut_), types = hrAttTypes_(ss);
  var hol = hrRows_(ss, 'HR_Holidays').filter(function(r){ return r[0]; }).map(function(r){ return { date:orgD_(r[0]), name:String(r[1]), active:String(r[2]).toLowerCase() !== 'no' }; }).sort(function(a, c){ return a.date < c.date ? -1 : 1; });
  return { ok:true, nowMonth:hrCycleNow_(hrCycleCfg_(ss), ''), attVersion:HR_ATT_VERSION, attPolicies:ap, leavePolicies:lp, leaveTypes:Object.keys(types).map(function(k){ return types[k]; }).sort(function(a, c){ return a.sort - c.sort; }), holidays:hol,
    settings:{ LEAVE_APPROVAL:hrSetting_(ss, 'LEAVE_APPROVAL', 'MANAGER_THEN_HR'), CORR_APPROVAL:hrSetting_(ss, 'CORR_APPROVAL', 'MANAGER_THEN_HR'), CORR_MAX_DAYS_BACK:hrSetting_(ss, 'CORR_MAX_DAYS_BACK', '31'),
      DEFAULT_ATT_POLICY:hrSetting_(ss, 'DEFAULT_ATT_POLICY', 'ATT_DEFAULT'), DEFAULT_LEAVE_POLICY:hrSetting_(ss, 'DEFAULT_LEAVE_POLICY', 'LV_SENIOR') }, filters:hrAttFilterLists_(ss) };
}
// ── pay cycle (shared by attendance, payroll and expenses) ──
// company setting PAY_CYCLE_START (1 = calendar month, 21 = 21st..20th), PAY_SALARY_DAY, EXP_PAY_DAY; PAY_CYCLE_OVERRIDES = {"E001":{"start":1,"salaryDay":30,"expDay":15}} for individuals
function hrCycleCfg_(ss){
  var st = Math.floor(Number(hrSetting_(ss, 'PAY_CYCLE_START', '1'))), ov = {}; try { ov = JSON.parse(hrSetting_(ss, 'PAY_CYCLE_OVERRIDES', '{}') || '{}') || {}; } catch (e) {}
  return { start:(st >= 1 && st <= 28) ? st : 1, salaryDay:Math.floor(Number(hrSetting_(ss, 'PAY_SALARY_DAY', '0'))) || 0, expDay:Math.floor(Number(hrSetting_(ss, 'EXP_PAY_DAY', '0'))) || 0, overrides:ov };
}
function hrCycleOf_(cfg, empId){
  var o = (cfg.overrides && cfg.overrides[empId]) || {}, st = Math.floor(Number(o.start));
  return { start:(st >= 1 && st <= 28) ? st : cfg.start, salaryDay:Math.floor(Number(o.salaryDay)) || cfg.salaryDay, expDay:Math.floor(Number(o.expDay)) || cfg.expDay };
}
// the period of month ym for one employee (empId '' = company default)
function hrCycleFor_(cfg, ym, empId){
  var c = hrCycleOf_(cfg, empId || ''), r = AttCore.monthRange(ym, c.start); return { from:r.from, to:r.to, start:c.start, salaryDay:c.salaryDay, expDay:c.expDay, month:ym };
}
// the widest period that covers everybody (for loading shared data once)
function hrCycleUnion_(cfg, ym, ids){
  var r = AttCore.monthRange(ym, cfg.start), from = r.from, to = r.to;
  (ids || []).forEach(function(i){ var x = hrCycleFor_(cfg, ym, i); if (x.from < from) from = x.from; if (x.to > to) to = x.to; });
  return { from:from, to:to };
}
// the named month that today falls in, for one employee
function hrCycleNow_(cfg, empId){ return AttCore.cycleMonth(hrToday_(), hrCycleOf_(cfg, empId).start); }
function hrSalaryDue_(cfg, ym, empId){ var c = hrCycleOf_(cfg, empId); return c.salaryDay ? AttCore.dayOf(ym, c.salaryDay) : ''; }
// expense claims are paid in the month after the claim month
function hrExpDue_(cfg, ym, empId){ var c = hrCycleOf_(cfg, empId); return c.expDay ? AttCore.dayOf(AttCore.addMonths(ym, 1), c.expDay) : ''; }
function hrAttMonth(b){
  var g = hrAttGate_(b, 'att.view'); if (g.fail) return g.fail; var ss = g.ss;
  var id = String(b.empId || ''), ym = String(b.month || hrCycleNow_(hrCycleCfg_(ss), '')); if (!/^\d{4}-\d{2}$/.test(ym)) return { ok:false, error:'Month must look like 2026-12' };
  var cfg = hrCycleCfg_(ss), mr = hrCycleFor_(cfg, ym, id), sh = hrAttShared_(ss, mr.from, mr.to), emp = sh.emps.map[id]; if (!emp) return { ok:false, error:'No such employee' };
  var visits = hrAttVisits_([id], mr.from, mr.to), ctx = hrAttCtx_(ss, sh, emp, mr.from, mr.to, visits), days = AttCore.month(ctx, mr.from, mr.to);
  var year = Number(ym.slice(0,4)), mon = Number(ym.slice(5,7));
  return { ok:true, empId:id, name:emp.name, month:ym, from:mr.from, to:mr.to, salaryDue:hrSalaryDue_(cfg, ym, id), policy:{ policyId:ctx._pol.policyId, name:ctx._pol.name, source:ctx._pol.source, weeklyOff:ctx._pol.weeklyOff, halfDay:!!ctx._pol.halfDay }, days:days.map(function(d){ return { date:d.date, code:d.code, label:d.label, first:d.first, late:d.late }; }),
    summary:AttCore.summarize(days, ctx._pol.lateMarksPerHalf, sh.today), balances:hrAttBalances_(ss, sh, emp, year, mon, ctx.rules),
    leaves:sh.req.filter(function(r){ return r.empId === id; }), corrections:sh.corr.filter(function(c){ return c.empId === id; }) };
}
function hrAttSummary(b){
  var g = hrAttGate_(b, 'att.view'); if (g.fail) return g.fail; var ss = g.ss;
  var ym = String(b.month || hrCycleNow_(hrCycleCfg_(ss), '')); if (!/^\d{4}-\d{2}$/.test(ym)) return { ok:false, error:'Month must look like 2026-12' };
  var cfg = hrCycleCfg_(ss), allIds = hrAttEmps_(ss).order, mr = hrCycleUnion_(cfg, ym, allIds), sh = hrAttShared_(ss, mr.from, mr.to), ids = hrAttPickIds_(sh, b);
  var visits = hrAttVisits_(ids, mr.from, mr.to), rows = ids.map(function(i){
    var cy = hrCycleFor_(cfg, ym, i), emp = sh.emps.map[i], ctx = hrAttCtx_(ss, sh, emp, cy.from, cy.to, visits), s = AttCore.summarize(AttCore.month(ctx, cy.from, cy.to), ctx._pol.lateMarksPerHalf, sh.today);
    var pend = sh.req.filter(function(r){ return r.empId === i && (r.status === 'PENDING_MGR' || r.status === 'PENDING_HR'); }).length + sh.corr.filter(function(c){ return c.empId === i && (c.status === 'PENDING_MGR' || c.status === 'PENDING_HR'); }).length;
    return { empId:i, name:emp.name, designation:emp.designation, policy:ctx._pol.policyId, source:ctx._pol.source, summary:s, pending:pend, from:cy.from, to:cy.to };
  });
  return { ok:true, month:ym, from:AttCore.monthRange(ym, cfg.start).from, to:AttCore.monthRange(ym, cfg.start).to, rows:rows, filter:{ managerId:String(b.managerId || ''), deep:b.deep === true || String(b.deep) === 'true', department:String(b.department || '') } };
}
// everything for one month in one go, for the Excel download: summary, day-by-day codes, leave requests, corrections and holidays
function hrAttExport(b){
  var g = hrAttGate_(b, 'att.view'); if (g.fail) return g.fail; var ss = g.ss;
  var ym = String(b.month || hrCycleNow_(hrCycleCfg_(ss), '')); if (!/^\d{4}-\d{2}$/.test(ym)) return { ok:false, error:'Month must look like 2026-12' };
  var cfg = hrCycleCfg_(ss), mr = AttCore.monthRange(ym, cfg.start), sh = hrAttShared_(ss, mr.from, mr.to), ids = hrAttPickIds_(sh, b);   // one grid for everybody: the company cycle
  var visits = hrAttVisits_(ids, mr.from, mr.to), dates = null, set = {}, mg = hrManagers_();
  var rows = ids.map(function(i){
    var emp = sh.emps.map[i], ctx = hrAttCtx_(ss, sh, emp, mr.from, mr.to, visits), days = AttCore.month(ctx, mr.from, mr.to); if (!dates) dates = days.map(function(d){ return d.date; }); set[i] = 1;
    return { empId:i, name:emp.name, designation:emp.designation, department:emp.department, manager:(mg[i] || {}).manager || '', policy:ctx._pol.policyId, source:ctx._pol.source,
      summary:AttCore.summarize(days, ctx._pol.lateMarksPerHalf, sh.today), codes:days.map(function(d){ return d.code; }), firstVisit:days.map(function(d){ return d.first ? String(d.first).slice(0, 5) : ''; }) };
  });
  function nm(x){ var e = sh.emps.map[x.empId]; x.name = e ? e.name : x.empId; return x; }
  var leaves = sh.req.filter(function(r){ return set[r.empId] && r.from <= mr.to && r.to >= mr.from; }).map(nm), corr = sh.corr.filter(function(c){ return set[c.empId] && c.date >= mr.from && c.date <= mr.to; }).map(nm);
  var hol = []; Object.keys(sh.holidays || {}).sort().forEach(function(d){ if (d >= mr.from && d <= mr.to) hol.push({ date:d, name:sh.holidays[d] }); });
  hrAudit_(ss, 'EXPORT', g.a.actor, 'attendance ' + ym, null, { rows:rows.length });
  return { ok:true, month:ym, asOf:sh.today, dates:dates || [], rows:rows, leaves:leaves, corrections:corr, holidays:hol };
}
function hrLeaveList(b){
  var g = hrAttGate_(b, 'att.view'); if (g.fail) return g.fail; var ss = g.ss, sh = hrAttShared_(ss, '', ''), want = String(b.status || '');
  function pick(x){ return (!want || (want === 'PENDING' ? (x.status === 'PENDING_MGR' || x.status === 'PENDING_HR') : x.status === want)) && (!b.empId || x.empId === b.empId); }
  function nm(x){ var e = sh.emps.map[x.empId]; x.name = e ? e.name : x.empId; return x; }
  return { ok:true, leaves:sh.req.filter(pick).map(nm).reverse(), corrections:sh.corr.filter(pick).map(nm).reverse() };
}

// ── setup routes (policies, leave types, holidays, settings) ──
function hrSaveAttPolicy(b){
  return lockedRun_(function(){
    var g = hrAttGate_(b, 'att.edit', false, true); if (g.fail) return g.fail; var ss = g.ss;
    var id = String(b.policyId || '').trim().toUpperCase(), name = String(b.name || '').trim(), src = String(b.source || 'VISIT').toUpperCase(), wo = String(b.weeklyOff === undefined ? '0' : b.weeklyOff).trim();
    var half = b.halfDay === true || String(b.halfDay).toUpperCase() === 'Y' ? 'Y' : 'N', late = String(b.lateCutoff || '').trim(), lm = Number(b.lateMarksPerHalf) || 0, from = String(b.effectiveFrom || '2026-01-01');
    if (!/^[A-Z][A-Z0-9_]{1,19}$/.test(id)) return { ok:false, error:'Policy ID must be 2-20 capital letters, digits or _' };
    if (!name) return { ok:false, error:'Name is required' };
    if (['VISIT','MANUAL'].indexOf(src) < 0) return { ok:false, error:'Source must be VISIT (from the visit log) or MANUAL (marked by HR)' };
    var pw = AttCore.parseWeeklyOff(wo); if (pw.error) return { ok:false, error:pw.error };
    if (late && !/^([01]\d|2[0-3]):[0-5]\d$/.test(late)) return { ok:false, error:'Late cut-off must look like 09:30' };
    if (lm < 0 || lm > 31) return { ok:false, error:'Late marks per half day must be 0-31' };
    if (!AttCore.validDate(from)) return { ok:false, error:'Enter a valid start date' };
    var r = hrVersionAppend_(ss, 'HR_AttPolicies', id, from, function(v){ return [id, name, src, wo, half, late, lm || '', from, '', v, 'Yes', g.a.actor, new Date()]; });
    if (r.error) return { ok:false, error:r.error };
    hrAudit_(ss, 'ATTPOL', g.a.actor, id, null, { version:r.version, from:from, source:src, weeklyOff:wo, halfDay:half, lateCutoff:late });
    return { ok:true, version:r.version, message:'Attendance policy ' + id + ' saved as version ' + r.version + ' from ' + from };
  });
}
function hrSaveLeaveType(b){
  return lockedRun_(function(){
    var g = hrAttGate_(b, 'att.edit', false, true); if (g.fail) return g.fail; var ss = g.ss;
    var code = String(b.code || '').trim().toUpperCase(), name = String(b.name || '').trim();
    if (!/^[A-Z][A-Z0-9_]{1,11}$/.test(code)) return { ok:false, error:'Code must be 2-12 capital letters, digits or _' };
    if (!name) return { ok:false, error:'Name is required' };
    var paid = String(b.paid).toUpperCase() === 'N' || b.paid === false ? 'N' : 'Y', half = (b.halfDay === true || String(b.halfDay).toUpperCase() === 'Y') ? 'Y' : 'N', active = (b.active === false || String(b.active).toLowerCase() === 'no') ? 'No' : 'Yes';
    var hit = hrFindRow_(ss, 'HR_LeaveTypes', 0, code), row = [code, name, paid, half, active, Number(b.sort) || (hit ? Number(hit.row[5]) : 50)];
    if (hit) hrPut_(hit.sh, 'HR_LeaveTypes', hit.line, row); else hrAppend_(ss, 'HR_LeaveTypes', row);
    hrAudit_(ss, 'LEAVETYPE', g.a.actor, code, hit ? { name:hit.row[1] } : null, { name:name, paid:paid, half:half, active:active });
    return { ok:true, message:name + ' saved' };
  });
}
function hrSaveLeavePolicy(b){
  return lockedRun_(function(){
    var g = hrAttGate_(b, 'att.edit', false, true); if (g.fail) return g.fail; var ss = g.ss, types = hrAttTypes_(ss);
    var id = String(b.policyId || '').trim().toUpperCase(), name = String(b.name || '').trim(), from = String(b.effectiveFrom || '2026-01-01'), lines = b.lines;
    if (!/^[A-Z][A-Z0-9_]{1,19}$/.test(id)) return { ok:false, error:'Policy ID must be 2-20 capital letters, digits or _' };
    if (!name) return { ok:false, error:'Name is required' };
    if (!AttCore.validDate(from)) return { ok:false, error:'Enter a valid start date' };
    if (!lines || !lines.length) return { ok:false, error:'Add at least one leave line' };
    var seen = {}, clean = [];
    for (var i = 0; i < lines.length; i++) {
      var l = lines[i], code = String(l.code || '').toUpperCase(), mode = String(l.mode || '').toUpperCase(), carry = String(l.carry || 'NONE').toUpperCase();
      if (!types[code]) return { ok:false, error:'Unknown leave type ' + code };
      if (seen[code]) return { ok:false, error:code + ' appears twice' }; seen[code] = 1;
      if (['MONTHLY','YEARLY','UNLIMITED'].indexOf(mode) < 0) return { ok:false, error:code + ': mode must be MONTHLY, YEARLY or UNLIMITED' };
      var o = { code:code, mode:mode };
      if (mode !== 'UNLIMITED') {
        var q = Number(l.qty); if (isNaN(q) || q < 0 || q > 366) return { ok:false, error:code + ': days must be 0-366' }; o.qty = q;
        if (['NONE','WITHIN_YEAR','NEXT_YEAR'].indexOf(carry) < 0) return { ok:false, error:code + ': carry must be NONE, WITHIN_YEAR or NEXT_YEAR' };
        if (carry === 'WITHIN_YEAR' && mode !== 'MONTHLY') return { ok:false, error:code + ': WITHIN_YEAR is only for monthly leave' };
        if (carry === 'NEXT_YEAR' && mode !== 'YEARLY') return { ok:false, error:code + ': NEXT_YEAR is only for yearly leave' };
        o.carry = carry; if (carry === 'NEXT_YEAR') o.carryMax = Number(l.carryMax) || 0;
      }
      clean.push(o);
    }
    var r = hrVersionAppend_(ss, 'HR_LeavePolicies', id, from, function(v){ return [id, name, JSON.stringify(clean), from, '', v, 'Yes', g.a.actor, new Date()]; });
    if (r.error) return { ok:false, error:r.error };
    hrAudit_(ss, 'LEAVEPOL', g.a.actor, id, null, { version:r.version, from:from, lines:clean });
    return { ok:true, version:r.version, message:'Leave policy ' + id + ' saved as version ' + r.version + ' from ' + from };
  });
}
function hrSaveHoliday(b){
  return lockedRun_(function(){
    var g = hrAttGate_(b, 'att.edit', false, true); if (g.fail) return g.fail; var ss = g.ss, d = String(b.date || '').trim(), name = String(b.name || '').trim();
    if (!AttCore.validDate(d)) return { ok:false, error:'Enter a valid date' };
    var active = (b.active === false || String(b.active).toLowerCase() === 'no') ? 'No' : 'Yes', hit = hrFindRow_(ss, 'HR_Holidays', 0, d);
    if (active === 'Yes' && !name) return { ok:false, error:'Give the holiday a name' };
    var row = [d, name || (hit ? String(hit.row[1]) : ''), active, g.a.actor];
    if (hit) hrPut_(hit.sh, 'HR_Holidays', hit.line, row); else hrAppend_(ss, 'HR_Holidays', row);
    hrAudit_(ss, 'HOLIDAY', g.a.actor, d, hit ? { name:hit.row[1], active:hit.row[2] } : null, { name:row[1], active:active });
    return { ok:true, message:(active === 'Yes' ? 'Holiday saved: ' : 'Holiday removed: ') + d };
  });
}
function hrAssignPolicy(b){
  return lockedRun_(function(){
    var g = hrAttGate_(b, 'att.edit', false, true); if (g.fail) return g.fail; var ss = g.ss, kind = String(b.kind || '').toUpperCase(), pid = String(b.policyId || '').trim().toUpperCase(), ids = b.empIds || [];
    if (kind !== 'ATT' && kind !== 'LEAVE') return { ok:false, error:'Choose attendance or leave' };
    if (!hrPolAt_(ss, kind === 'ATT' ? 'HR_AttPolicies' : 'HR_LeavePolicies', pid, hrToday_()) && !hrPolAt_(ss, kind === 'ATT' ? 'HR_AttPolicies' : 'HR_LeavePolicies', pid, '2100-01-01')) return { ok:false, error:'No such policy ' + pid };
    if (!ids.length) return { ok:false, error:'Choose at least one employee' };
    var col = kind === 'ATT' ? 15 : 16, n = 0, sh = ss.getSheetByName('HR_Employees');
    ids.forEach(function(id){ var hit = hrFindRow_(ss, 'HR_Employees', 0, id); if (!hit) return; sh.getRange(hit.line, col).setValue(pid); n++; });
    hrAudit_(ss, 'POLICY_ASSIGN', g.a.actor, pid, null, { kind:kind, employees:ids.slice(0, 60) });
    return { ok:true, message:pid + ' assigned to ' + n + ' employee(s)' };
  });
}
function hrAttSetting(b){
  return lockedRun_(function(){
    var g = hrAttGate_(b, 'att.edit', false, true); if (g.fail) return g.fail; var ss = g.ss, key = String(b.key || ''), val = String(b.value === undefined ? '' : b.value).trim();
    if (['LEAVE_APPROVAL','CORR_APPROVAL'].indexOf(key) >= 0) { if (AttCore.STAGES.indexOf(val) < 0) return { ok:false, error:'Choose ' + AttCore.STAGES.join(', ') }; }
    else if (key === 'CORR_MAX_DAYS_BACK') { var n = Number(val); if (isNaN(n) || n < 0 || n > 366 || Math.floor(n) !== n) return { ok:false, error:'Enter whole days, 0-366' }; }
    else if (key === 'DEFAULT_ATT_POLICY') { if (!hrPolAt_(ss, 'HR_AttPolicies', val, hrToday_())) return { ok:false, error:'No such attendance policy in force today' }; }
    else if (key === 'DEFAULT_LEAVE_POLICY') { if (!hrPolAt_(ss, 'HR_LeavePolicies', val, hrToday_())) return { ok:false, error:'No such leave policy in force today' }; }
    else return { ok:false, error:'Unknown setting' };
    var hit = hrFindRow_(ss, 'HR_Settings', 0, key); if (hit) hit.sh.getRange(hit.line, 2).setValue(val); else hrAppend_(ss, 'HR_Settings', [key, val, '']);
    hrAudit_(ss, 'SETTING', g.a.actor, key, hit ? { value:hit.row[1] } : null, { value:val });
    return { ok:true, message:key + ' = ' + val };
  });
}

// ── leave requests and corrections ──
function hrNextId_(ss, tab, prefix){ var n = hrRows_(ss, tab).length + 1, s = String(n); while (s.length < 4) s = '0' + s; return prefix + s; }
function hrHasMgr_(empId){ var m = hrManagers_()[empId]; return !!(m && m.managerId); }

function hrLeaveSave(b){
  return lockedRun_(function(){
    var g = hrAttGate_(b, 'leave.apply', false, true); if (g.fail) return g.fail; var ss = g.ss, a = g.a, id = String(b.empId || '');
    var sh = hrAttShared_(ss, '', ''), emp = sh.emps.map[id]; if (!emp) return { ok:false, error:'No such employee' };
    if (emp.status !== 'Active' && emp.status !== 'Notice') return { ok:false, error:'This employee is ' + emp.status };
    var from = String(b.from || ''), to = String(b.to || b.from || ''), half = b.half === true || String(b.half).toUpperCase() === 'Y', code = String(b.code || '').toUpperCase(), reason = String(b.reason || '').trim();
    if (!reason) return { ok:false, error:'Give a reason' };
    var pol = hrAttPolicyFor_(ss, sh, emp, AttCore.validDate(from) ? from : sh.today), rules = AttCore.parseWeeklyOff(pol.weeklyOff).rules;
    var lp = hrPolAt_(ss, 'HR_LeavePolicies', emp.leavePolicy || sh.defLv, AttCore.validDate(from) ? from : sh.today); if (!lp) return { ok:false, error:'This employee has no leave policy in force on that date' };
    var v = AttCore.validateLeave({ empId:id, code:code, from:from, to:to, half:half, doj:emp.doj }, { types:sh.types, lines:lp.lines, usage:hrAttUsage_(sh, emp, rules), rules:rules, holidays:sh.holidays, halfAllowed:pol.halfDay,
      existing:sh.req.filter(function(r){ return r.empId === id; }) });
    if (v.error) return { ok:false, error:v.error };
    var now = new Date(), status = AttCore.initialStatus(hrSetting_(ss, 'LEAVE_APPROVAL', 'MANAGER_THEN_HR'), hrHasMgr_(id)), rid = hrNextId_(ss, 'HR_LeaveReq', 'LV'), hrBy = '', hrAt = '', mgrBy = '', mgrAt = '';
    if (b.approveNow) { var n = hrNeed_(a, 'leave.approve'); if (n) return n; status = 'APPROVED'; hrBy = a.actor; hrAt = now; mgrBy = 'Skipped (entered and approved by HR)'; mgrAt = now; }
    hrAppend_(ss, 'HR_LeaveReq', [rid, id, code, from, to, v.days, half ? 'Y' : 'N', reason, status, a.actor, now, mgrBy, mgrAt, '', hrBy, hrAt, '']);
    hrAudit_(ss, 'LEAVE_NEW', a.actor, rid, null, { emp:id, code:code, from:from, to:to, days:v.days, status:status });
    return { ok:true, reqId:rid, status:status, days:v.days, message:'Leave request ' + rid + ' (' + v.days + ' day' + (v.days === 1 ? '' : 's') + ') ' + (status === 'APPROVED' ? 'approved' : 'sent for approval') };
  });
}
function hrWfDecide_(ss, kind, id, stage, actor, decision, note, scope, ownEmpId){
  var w = HR_WF[kind], hit = hrFindRow_(ss, w.tab, 0, id); if (!hit) return { ok:false, error:w.what + ' not found' };
  var status = String(hit.row[w.status - 1]), emp = String(hit.row[1]);
  if (ownEmpId && ownEmpId === emp) return { ok:false, error:'You cannot decide your own ' + w.what.toLowerCase() };
  if (scope && !scope(emp)) return { ok:false, error:'This person does not report to you' };
  var d = AttCore.decide(status, stage, decision, hrSetting_(ss, w.setting, 'MANAGER_THEN_HR'), note); if (d.error) return { ok:false, error:d.error };
  var now = new Date(), sh = hit.sh, line = hit.line, tail = [[actor, now, note || '']];
  sh.getRange(line, w.status).setValue(d.status);
  if (stage === 'MGR') sh.getRange(line, w.mgr, 1, 3).setValues(tail);
  else if (stage === 'HR') sh.getRange(line, w.hr, 1, 3).setValues(tail);
  else { if (!String(hit.row[w.mgr - 1])) sh.getRange(line, w.mgr, 1, 3).setValues([['Admin (override)', now, '']]); sh.getRange(line, w.hr, 1, 3).setValues(tail); }
  hrAudit_(ss, (kind === 'LEAVE' ? 'LEAVE_' : 'CORR_') + (decision === 'approve' ? 'APPROVE' : 'REJECT'), actor, id, { status:status }, { status:d.status, stage:stage, note:note || '' });
  return { ok:true, status:d.status, message:w.what + ' ' + id + (d.status === 'APPROVED' ? ' approved' : d.status === 'REJECTED' ? ' rejected' : ' approved by manager - now waiting for HR') };
}
function hrLeaveDecide(b){
  return lockedRun_(function(){
    var g = hrAttGate_(b, 'leave.approve', false, true); if (g.fail) return g.fail;
    return hrWfDecide_(g.ss, String(b.kind || 'LEAVE').toUpperCase() === 'CORR' ? 'CORR' : 'LEAVE', String(b.id || ''), g.a.isAdmin ? 'ADMIN' : 'HR', g.a.actor, String(b.decision || ''), String(b.note || '').trim(), null, g.a.empId);
  });
}
function hrLeaveCancel(b){
  return lockedRun_(function(){
    var g = hrAttGate_(b, 'leave.apply', false, true); if (g.fail) return g.fail; var ss = g.ss, kind = String(b.kind || 'LEAVE').toUpperCase() === 'CORR' ? 'CORR' : 'LEAVE', w = HR_WF[kind], hit = hrFindRow_(ss, w.tab, 0, String(b.id || ''));
    if (!hit) return { ok:false, error:w.what + ' not found' };
    var st = String(hit.row[w.status - 1]), note = String(b.note || '').trim();
    if (['PENDING_MGR','PENDING_HR','APPROVED'].indexOf(st) < 0) return { ok:false, error:'This is already ' + st };
    if (st === 'APPROVED' && !note) return { ok:false, error:'Give a reason for cancelling an approved ' + w.what.toLowerCase() };
    hit.sh.getRange(hit.line, w.status).setValue('CANCELLED');
    hrAudit_(ss, kind + '_CANCEL', g.a.actor, String(b.id), { status:st }, { note:note });
    return { ok:true, message:w.what + ' ' + b.id + ' cancelled' };
  });
}
function hrCorrSave(b){
  return lockedRun_(function(){
    var g = hrAttGate_(b, 'leave.apply', false, true); if (g.fail) return g.fail; var ss = g.ss, a = g.a, id = String(b.empId || ''), type = String(b.type || 'PRESENT').toUpperCase(), reason = String(b.reason || '').trim();
    var dates = b.dates && b.dates.length ? b.dates : [b.date]; dates = dates.map(function(d){ return String(d || ''); });
    var sh = hrAttShared_(ss, '', ''), emp = sh.emps.map[id]; if (!emp) return { ok:false, error:'No such employee' };
    if (['PRESENT','HALF'].indexOf(type) < 0) return { ok:false, error:'Type must be PRESENT or HALF' };
    if (!reason) return { ok:false, error:'Give a reason' };
    if (b.approveNow) { var n = hrNeed_(a, 'leave.approve'); if (n) return n; }
    if (dates.length > 62) return { ok:false, error:'At most 62 dates at a time' };
    var back = Number(hrSetting_(ss, 'CORR_MAX_DAYS_BACK', '31')), oldest = AttCore.addDays(sh.today, -back);
    var lo = dates.slice().sort()[0], hi = dates.slice().sort()[dates.length - 1];
    if (!AttCore.validDate(lo) || !AttCore.validDate(hi)) return { ok:false, error:'Enter valid dates' };
    var visits = hrAttVisits_([id], lo, hi), ctx = hrAttCtx_(ss, sh, emp, lo, hi, visits, true), seen = {};
    var skipped = 0;
    if (b.skipOthers) {   // marking a whole range (for example office staff for a month): leave out days that are not simply absent
      dates = dates.filter(function(d){
        if (!AttCore.validDate(d) || d > sh.today) { skipped++; return false; }
        var st = AttCore.dayStatus(ctx, d), dup = sh.corr.some(function(c){ return c.empId === id && c.date === d && (c.status === 'APPROVED' || c.status === 'PENDING_MGR' || c.status === 'PENDING_HR'); });
        if (st.code !== 'A' || dup) { skipped++; return false; } return true; });
      if (!dates.length) return { ok:false, error:'None of those days is an absent day, so there is nothing to correct' };
    }
    for (var i = 0; i < dates.length; i++) {
      var d = dates[i]; if (!AttCore.validDate(d)) return { ok:false, error:d + ' is not a valid date' };
      if (seen[d]) return { ok:false, error:d + ' is listed twice' }; seen[d] = 1;
      if (d > sh.today) return { ok:false, error:d + ' is in the future' };
      if (!b.approveNow && d < oldest) return { ok:false, error:d + ' is more than ' + back + ' days back' };
      var st = AttCore.dayStatus(ctx, d); if (st.code !== 'A') return { ok:false, error:d + ' is already "' + (st.label || st.code) + '" - only absent days can be corrected' };
      if (sh.corr.some(function(c){ return c.empId === id && c.date === d && (c.status === 'APPROVED' || c.status === 'PENDING_MGR' || c.status === 'PENDING_HR'); })) return { ok:false, error:d + ' already has a correction' };
    }
    var now = new Date(), chain = hrSetting_(ss, 'CORR_APPROVAL', 'MANAGER_THEN_HR'), made = [];
    dates.slice().sort().forEach(function(d){
      var status = b.approveNow ? 'APPROVED' : AttCore.initialStatus(chain, hrHasMgr_(id)), cid = hrNextId_(ss, 'HR_AttCorr', 'AC');
      hrAppend_(ss, 'HR_AttCorr', [cid, id, d, type, reason, JSON.stringify({ was:'A', visits:0 }), status, a.actor, now, b.approveNow ? 'Skipped (entered and approved by HR)' : '', b.approveNow ? now : '', '', b.approveNow ? a.actor : '', b.approveNow ? now : '', '']);
      made.push(cid);
    });
    hrAudit_(ss, 'CORR_NEW', a.actor, made.join(','), null, { emp:id, dates:dates.slice(0, 40), type:type, direct:!!b.approveNow });
    return { ok:true, ids:made, skipped:skipped, message:made.length + ' correction(s) ' + (b.approveNow ? 'recorded and approved' : 'sent for approval') + ' for ' + emp.name + (skipped ? ' (' + skipped + ' day(s) skipped - not absent)' : '') };
  });
}

// ── reporting manager (own ID + PIN from the Structure tab, same as the Manager Console) ──
function hrMgrReports_(ss, entityId){
  var mg = hrManagers_(), emps = hrAttEmps_(ss), out = [];
  emps.order.forEach(function(i){ if (mg[i] && mg[i].managerId === entityId && (emps.map[i].status === 'Active' || emps.map[i].status === 'Notice')) out.push(i); });
  return { ids:out, emps:emps };
}
function mgrAttList(entityId, pin, month){
  var main = SpreadsheetApp.openById(SHEET_ID), v = mgrVerify_(main, entityId, pin); if (!v) return { ok:false, error:'Incorrect ID or PIN' };
  var ss = hrSS_(); if (!ss) return hrNoSheet_(); if (!hrAttEnsure_(ss, false)) return { ok:false, retry:true, error:'Busy - please try again' };
  var rp = hrMgrReports_(ss, String(entityId).trim()), ym = /^\d{4}-\d{2}$/.test(String(month || '')) ? month : hrCycleNow_(hrCycleCfg_(ss), ''), cfg = hrCycleCfg_(ss), mr = hrCycleUnion_(cfg, ym, rp.ids), sh = hrAttShared_(ss, mr.from, mr.to), set = {};
  rp.ids.forEach(function(i){ set[i] = 1; });
  var visits = hrAttVisits_(rp.ids, mr.from, mr.to), team = rp.ids.map(function(i){
    var cy = hrCycleFor_(cfg, ym, i), emp = sh.emps.map[i], ctx = hrAttCtx_(ss, sh, emp, cy.from, cy.to, visits), days = AttCore.month(ctx, cy.from, cy.to), t = days.filter(function(d){ return d.date === sh.today; })[0];
    return { empId:i, name:emp.name, today:t ? { code:t.code, label:t.label, first:t.first } : null, summary:AttCore.summarize(days, ctx._pol.lateMarksPerHalf, sh.today) }; });
  function nm(x){ var e = sh.emps.map[x.empId]; x.name = e ? e.name : x.empId; return x; }
  return { ok:true, month:ym, team:team,
    pendingLeave:sh.req.filter(function(r){ return set[r.empId] && r.status === 'PENDING_MGR'; }).map(nm), pendingCorr:sh.corr.filter(function(c){ return set[c.empId] && c.status === 'PENDING_MGR'; }).map(nm),
    recentLeave:sh.req.filter(function(r){ return set[r.empId] && r.status !== 'PENDING_MGR'; }).map(nm).slice(-20).reverse() };
}
function mgrAttDecide(entityId, pin, kind, id, decision, note){
  return lockedRun_(function(){
    var main = SpreadsheetApp.openById(SHEET_ID), v = mgrVerify_(main, entityId, pin); if (!v) return { ok:false, error:'Incorrect ID or PIN' };
    var ss = hrSS_(); if (!ss) return hrNoSheet_(); hrAttEnsure_(ss, true);
    var rp = hrMgrReports_(ss, String(entityId).trim()), set = {}; rp.ids.forEach(function(i){ set[i] = 1; });
    return hrWfDecide_(ss, String(kind).toUpperCase() === 'CORR' ? 'CORR' : 'LEAVE', String(id || ''), 'MGR', v.ent.name + ' (' + v.ent.entityId + ')', String(decision || ''), String(note || '').trim(), function(e){ return !!set[e]; }, String(entityId).trim());
  });
}


// ── employee self-service (salesman or manager: own ID + PIN; acts only on his own record) ──
function hrSelfAuth_(empId, pin){
  var id = String(empId || '').trim().toUpperCase(), pn = String(pin || '').trim(), bad = { ok:false, error:'Incorrect ID or PIN' };
  if (!id || !pn) return { ok:false, error:'Enter your ID and PIN' };
  var good = false, r = (typeof verifyPin === 'function') ? verifyPin(id, pn, 'sm') : { ok:false, error:'Salesman ID not found' };
  if (r && r.ok) good = true;
  else if (r && /not found/i.test(String(r.error || ''))) good = !!mgrVerify_(SpreadsheetApp.openById(SHEET_ID), id, pn);
  if (!good) return bad;
  var ss = hrSS_(); if (!ss) return hrNoSheet_();
  var emps = hrAttEmps_(ss), emp = emps.map[id]; if (!emp) return { ok:false, error:'You are not in the HR employee list yet - please ask HR' };
  if (emp.status !== 'Active' && emp.status !== 'Notice') return { ok:false, error:'Your record is ' + emp.status + ' - please ask HR' };
  return { ok:true, ss:ss, empId:id, name:emp.name, a:{ ok:true, isAdmin:false, perms:HR_SELF_PERMS.slice(), actor:emp.name + ' (' + id + ')', userId:'', empId:id } };
}
function hrSelfRun_(b, fn){
  var s = hrSelfAuth_(b.empId, b.pin); if (!s.ok) return s;
  HR_SELF_ = s;
  try { return fn(s); } finally { HR_SELF_ = null; }
}
function selfLogin(b){ return hrSelfRun_(b, function(s){ return { ok:true, empId:s.empId, name:s.name }; }); }
function selfAttMonth(b){ return hrSelfRun_(b, function(s){ var m = hrAttMonth({ empId:s.empId, month:b.month }); if (m.ok) m.name = s.name; return m; }); }
function selfLeaveSave(b){ return hrSelfRun_(b, function(s){ return hrLeaveSave({ empId:s.empId, code:b.code, from:b.from, to:b.to, half:b.half, reason:b.reason }); }); }
function selfCorrSave(b){ return hrSelfRun_(b, function(s){ return hrCorrSave({ empId:s.empId, type:b.type, dates:b.dates, date:b.date, reason:b.reason }); }); }
function selfCancel(b){
  return hrSelfRun_(b, function(s){
    var kind = String(b.kind || 'LEAVE').toUpperCase() === 'CORR' ? 'CORR' : 'LEAVE', hit = hrFindRow_(s.ss, HR_WF[kind].tab, 0, String(b.id || ''));
    if (!hit || String(hit.row[1]) !== s.empId) return { ok:false, error:'This is not one of your requests' };
    return hrLeaveCancel({ kind:kind, id:b.id, note:b.note });
  });
}
