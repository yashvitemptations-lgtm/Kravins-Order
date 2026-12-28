// ═══════════════════════════════════════════════════════════════════════════
// HrPayroll.gs - Phase 3: monthly payroll, loans and advances, one-off items, payments, payslips.
// DEV ONLY. Lives beside HrEngine.gs and HrAttendance.gs and reads from them; it never changes attendance, salary structures or incentives.
// Every tab lives in the separate restricted HR sheet. Rules are data (HR_Settings), not code.
// ═══════════════════════════════════════════════════════════════════════════
var HR_PAY_VERSION = '2026.12.27-pay3';

var PayCore = (function(){
  var BASES = ['WORKING', 'CALENDAR', 'FIXED'], ABSENT_RULES = ['LIST_ONLY', 'AUTO', 'ALLOWANCE'], MODES = ['BANK', 'UPI', 'CASH', 'CHEQUE', 'OTHER'];
  var FLOW = {
    verify:  { from:['DRAFT'],                         to:'VERIFIED',  perm:'payroll.run' },
    submit:  { from:['VERIFIED'],                      to:'SUBMITTED', perm:'payroll.run' },
    approve: { from:['SUBMITTED'],                     to:'APPROVED',  perm:'payroll.approve' },
    reject:  { from:['VERIFIED', 'SUBMITTED', 'APPROVED'], to:'DRAFT', perm:'payroll.approve', needNote:true },
    freeze:  { from:['APPROVED'],                      to:'FROZEN',    perm:'payroll.approve' },
    reopen:  { from:['FROZEN'],                        to:'DRAFT',     perm:'payroll.approve', needNote:true }
  };
  function r2(x){ return Math.round(Number(x) * 100) / 100; }
  function r0(x){ return Math.round(Number(x)); }   // whole rupees - salary is paid without paise
  function num(x){ var n = Number(x); return isNaN(n) ? 0 : n; }
  function validMonth(m){ return /^\d{4}-(0[1-9]|1[0-2])$/.test(String(m || '')); }
  function step(status, act){
    var f = FLOW[act]; if (!f) return { error:'Unknown step ' + act };
    if (f.from.indexOf(status) < 0) return { error:'This month is ' + status + ' - "' + act + '" is not possible now' };
    return { to:f.to };
  }
  // how much of the month's salary is earned. o: {basis, fixedDays, calDays, workingAll, workingEmployed, employedAll, lop}
  function fraction(o){
    var den, paid, lop = num(o.lop);
    if (o.basis === 'CALENDAR') { den = num(o.calDays); paid = num(o.employedAll) - lop; }
    else if (o.basis === 'FIXED') { den = num(o.fixedDays); paid = num(o.workingEmployed) - lop; }
    else { den = num(o.workingAll); paid = num(o.workingEmployed) - lop; }
    if (den <= 0) return { fraction:0, paidDays:0 };
    var f = Math.max(0, Math.min(1, paid / den));
    return { fraction:Math.round(f * 1e6) / 1e6, paidDays:r2(Math.max(0, paid)) };
  }
  // days lost to unpaid leave and absence. o: {unpaidLeave, lateDeduction, absentDays:[{date,weight}], decisions:{date:'LOP'|'PAID'}, rule, allow}
  function lop(o){
    var out = { unpaid:r2(num(o.unpaidLeave) + num(o.lateDeduction)), absentLop:0, absentExcused:0, absentFree:0, unconfirmed:0, unconfirmedDays:[], days:[] };
    var free = num(o.allow), dec = o.decisions || {}, rule = o.rule || 'LIST_ONLY';
    (o.absentDays || []).slice().sort(function(a, b){ return a.date < b.date ? -1 : 1; }).forEach(function(d){
      var w = num(d.weight), x = dec[d.date], status;
      if (x === 'LOP') { out.absentLop += w; status = 'LOP'; }
      else if (x === 'PAID') { out.absentExcused += w; status = 'PAID'; }
      else if (rule === 'AUTO') { out.absentLop += w; status = 'LOP (auto)'; }
      else if (rule === 'ALLOWANCE') {
        if (free >= w) { free -= w; out.absentFree += w; status = 'FREE'; } else { out.absentLop += w; status = 'LOP (auto)'; }
      } else { out.unconfirmed += w; out.unconfirmedDays.push(d.date); status = 'OPEN'; }
      out.days.push({ date:d.date, weight:w, status:status, decision:x || '' });
    });
    out.absentLop = r2(out.absentLop); out.absentExcused = r2(out.absentExcused); out.absentFree = r2(out.absentFree); out.unconfirmed = r2(out.unconfirmed);
    out.total = r2(out.unpaid + out.absentLop);
    return out;
  }
  // turns a computed salary structure into one month's pay. o: {comp:HrCore.compute result, fraction, loans:[{loanId,amount}], items:[{itemId,kind,name,amount}]}
  function build(o){
    var f = num(o.fraction), res = { lines:[], fixedEarned:0, variable:0, structDed:0, employer:0, loanTotal:0, addTotal:0, dedItemTotal:0 };
    (o.comp.lines || []).forEach(function(l){
      var full = num(l.monthly), amount = 0, flag = '';
      if (l.calc === 'EXTERNAL') flag = 'INCENTIVE';
      else if (l.calc === 'MANUAL') flag = 'MANUAL';
      else if (l.type === 'EARNING_FIXED') { amount = r0(full * f); res.fixedEarned += amount; }
      else if (l.type === 'EARNING_VARIABLE') { amount = r2(full); res.variable += amount; }
      else if (l.type === 'DEDUCTION') { amount = r2(full); res.structDed += amount; }
      else if (l.type === 'EMPLOYER') { amount = r0(full * f); res.employer += amount; }
      res.lines.push({ comp:l.comp, name:l.name, type:l.type, full:full, amount:amount, flag:flag, source:l.source || '' });
    });
    (o.loans || []).forEach(function(x){ res.loanTotal += num(x.amount); });
    (o.items || []).forEach(function(x){ if (x.kind === 'ADD') res.addTotal += num(x.amount); else res.dedItemTotal += num(x.amount); });
    ['fixedEarned', 'variable', 'structDed', 'employer', 'loanTotal', 'addTotal', 'dedItemTotal'].forEach(function(k){ res[k] = r2(res[k]); });
    res.gross = r2(res.fixedEarned + res.variable + res.addTotal);
    res.deductions = r2(res.structDed + res.loanTotal + res.dedItemTotal);
    res.gross = r0(res.gross); res.deductions = r0(res.deductions); res.net = r0(res.gross - res.deductions);
    return res;
  }
  // loan: {principal, instalment, startMonth, status}; recs: [{loanId, month, amount, kind}] (RECOVERED rows count; SKIP/CHANGE are overrides; VOID is ignored)
  function loanDue(loan, month, recs){
    var o = { amount:0, balance:0, override:'' };
    var paid = 0; recs.forEach(function(r){ if (r.loanId === loan.loanId && r.kind === 'RECOVERED' && r.month !== month) paid += num(r.amount); });
    o.balance = r2(num(loan.principal) - paid);
    if (loan.status !== 'ACTIVE' || month < loan.startMonth || o.balance <= 0.004) return o;
    var ov = null; recs.forEach(function(r){ if (r.loanId === loan.loanId && r.month === month && (r.kind === 'SKIP' || r.kind === 'CHANGE')) ov = r; });
    var amt = num(loan.instalment);
    if (ov) { o.override = ov.kind; amt = ov.kind === 'SKIP' ? 0 : num(ov.amount); }
    o.amount = r2(Math.max(0, Math.min(amt, o.balance)));
    return o;
  }
  function validLoan(l){
    l = l || {};
    if (!String(l.empId || '').trim()) return 'Choose the employee';
    if (['LOAN', 'ADVANCE'].indexOf(l.type) < 0) return 'Type must be LOAN or ADVANCE';
    if (!(num(l.principal) > 0)) return 'Enter the amount given';
    if (!(num(l.instalment) > 0)) return 'Enter the monthly instalment';
    if (num(l.instalment) > num(l.principal)) return 'The instalment is more than the amount given';
    if (!validMonth(l.startMonth)) return 'Start month must look like 2026-12';
    if (!String(l.reason || '').trim()) return 'Give a reason';
    return '';
  }
  function validItem(i){
    i = i || {};
    if (!String(i.empId || '').trim()) return 'Choose the employee';
    if (!validMonth(i.month)) return 'Month must look like 2026-12';
    if (['ADD', 'DEDUCT'].indexOf(i.kind) < 0) return 'Choose Addition or Deduction';
    if (!String(i.name || '').trim()) return 'Give the item a name';
    if (!(num(i.amount) > 0)) return 'Enter an amount above zero';
    if (!String(i.reason || '').trim()) return 'A reason is required';
    return '';
  }
  // puts approved incentive results into the pay: on the structure's incentive line, or on an added "Incentive" line when it has none
  function addIncentive(built, items){
    var t = 0; (items || []).forEach(function(x){ t += num(x.amount); }); t = r2(t);
    if (!(t > 0)) return built;
    var ln = null; built.lines.forEach(function(l){ if (!ln && l.flag === 'INCENTIVE') ln = l; });
    if (ln) { ln.amount = t; ln.full = t; ln.flag = ''; ln.source = 'INCENTIVE_ENGINE'; }
    else built.lines.push({ comp:'INCENTIVE', name:'Incentive', type:'EARNING_VARIABLE', full:t, amount:t, flag:'', source:'INCENTIVE_ENGINE' });
    built.variable = r2(built.variable + t); built.incentive = t;
    built.gross = r2(built.fixedEarned + built.variable + built.addTotal); built.gross = r0(built.gross); built.net = r0(built.gross - built.deductions);
    return built;
  }
  // approved expense claims paid with salary: a separate "Reimbursement" amount - never part of gross
  function addReimb(built, items){
    var t = 0; (items || []).forEach(function(x){ t += num(x.amount); }); t = r2(t);
    built.reimb = t; built.net = r0(built.gross - built.deductions + t);
    return built;
  }
  return { addReimb:addReimb, addIncentive:addIncentive, BASES:BASES, ABSENT_RULES:ABSENT_RULES, MODES:MODES, FLOW:FLOW, validMonth:validMonth, step:step, fraction:fraction, lop:lop, build:build, loanDue:loanDue, validLoan:validLoan, validItem:validItem, r2:r2 };
})();

// ── sheet helpers ──
var HR_PAY_PERMS = ['payroll.view', 'payroll.run', 'payroll.approve', 'payroll.pay', 'loan.edit'];
var HR_PAY_SET = { PAY_CYCLE_START:'1', PAY_SALARY_DAY:'0', PAY_CYCLE_OVERRIDES:'{}', PAY_DAY_BASIS:'WORKING', PAY_FIXED_DAYS:'26', PAY_ABSENT_RULE:'LIST_ONLY', PAY_ABSENT_ALLOW:'0', PAY_BASIS_OVERRIDES:'{}', PAY_SEPARATE_APPROVER:'N', PAY_INCENTIVE_MODE:'PAYROLL', PAY_INCENTIVE_STATUSES:'APPROVED,PAYABLE', COMPANY_NAME:'Kravins', COMPANY_ADDRESS:'' };
function hrPM_(v){ return v instanceof Date ? Utilities.formatDate(v, 'Asia/Kolkata', 'yyyy-MM-dd').slice(0, 7) : String(v || '').slice(0, 7); }
function hrPayInit_(ss){
  if (hrSetting_(ss, 'PAY_INIT', '') === 'done') return;
  hrEnsureTabs_(ss);
  Object.keys(HR_PAY_SET).forEach(function(k){ if (!hrFindRow_(ss, 'HR_Settings', 0, k)) hrAppend_(ss, 'HR_Settings', [k, HR_PAY_SET[k], 'Payroll setting']); });
  var add = { HR_ACCOUNTS:HR_PAY_PERMS, HR:['payroll.view', 'payroll.run', 'loan.edit'], ACCOUNTS:['payroll.view', 'payroll.pay'], SENIOR:['payroll.view', 'payroll.approve'] }, roles = ss.getSheetByName('HR_Roles');
  hrRows_(ss, 'HR_Roles').forEach(function(r, i){
    var need = add[String(r[0])]; if (!need) return;
    var have = HrCore.parsePerms(r[2]); need.forEach(function(p){ if (have.indexOf(p) < 0) have.push(p); });
    roles.getRange(i + 2, 3).setValue(have.join(','));
  });
  hrAppend_(ss, 'HR_Settings', ['PAY_INIT', 'done', HR_PAY_VERSION]);
}
// second step (Phase 4): the incentive link tab and its two settings, added even to a sheet that finished the first step earlier
function hrPayInit2_(ss){
  if (hrSetting_(ss, 'PAY_INIT2', '') === 'done') return;
  hrEnsureTabs_(ss);
  ['PAY_INCENTIVE_MODE', 'PAY_INCENTIVE_STATUSES'].forEach(function(k){ if (!hrFindRow_(ss, 'HR_Settings', 0, k)) hrAppend_(ss, 'HR_Settings', [k, HR_PAY_SET[k], 'Payroll setting']); });
  hrAppend_(ss, 'HR_Settings', ['PAY_INIT2', 'done', HR_PAY_VERSION]);
}
function hrPayEnsure_(ss, inLock){
  if (hrSetting_(ss, 'PAY_INIT', '') === 'done' && hrSetting_(ss, 'PAY_INIT2', '') === 'done') return true;
  function go(){ hrAttInit_(ss); hrPayInit_(ss); hrPayInit2_(ss); return { ok:true }; }
  if (inLock) { go(); return true; }
  var r = lockedRun_(go); return !!(r && r.ok);
}
// Signs the person in FIRST, then makes sure the tabs and permissions of this phase exist, THEN checks the permission - so a user whose
// role pre-dates this phase still gets the new permissions the first time they come in, even if the admin has not been in yet.
function hrGateEnsure_(b, perm, adminOnly, inLock, ensure){
  var ss = hrSS_(); if (!ss) return { fail:hrNoSheet_() };
  var a = hrAuth_(ss, b); if (!a.ok) return { fail:a };
  if (!ensure(ss, inLock)) return { fail:{ ok:false, retry:true, error:'Busy - please try again' } };
  a = hrAuth_(ss, b);
  if (adminOnly && !a.isAdmin) return { fail:{ ok:false, error:'Only the admin PIN can do this' } };
  if (perm) { var n = hrNeed_(a, perm); if (n) return { fail:n }; }
  return { ss:ss, a:a };
}
function hrPayGate_(b, perm, adminOnly, inLock){
  if (HR_SELF_) return { fail:{ ok:false, error:'Your role does not allow this (' + (perm || 'admin') + ')' } };
  return hrGateEnsure_(b, perm, adminOnly, inLock, hrPayEnsure_);
}
function hrPaySettings_(ss){
  var s = {}; Object.keys(HR_PAY_SET).forEach(function(k){ s[k] = hrSetting_(ss, k, HR_PAY_SET[k]); });
  var ov = {}; try { ov = JSON.parse(s.PAY_BASIS_OVERRIDES || '{}') || {}; } catch (e) {}
  return { basis:PayCore.BASES.indexOf(s.PAY_DAY_BASIS) >= 0 ? s.PAY_DAY_BASIS : 'WORKING', fixedDays:Number(s.PAY_FIXED_DAYS) > 0 ? Number(s.PAY_FIXED_DAYS) : 26,
    rule:PayCore.ABSENT_RULES.indexOf(s.PAY_ABSENT_RULE) >= 0 ? s.PAY_ABSENT_RULE : 'LIST_ONLY', allow:Number(s.PAY_ABSENT_ALLOW) || 0, overrides:ov,
    incMode:s.PAY_INCENTIVE_MODE === 'SEPARATE' ? 'SEPARATE' : 'PAYROLL',
    incStatuses:String(s.PAY_INCENTIVE_STATUSES || '').split(',').map(function(x){ return x.trim().toUpperCase(); }).filter(function(x){ return x === 'APPROVED' || x === 'PAYABLE'; }),
    separateApprover:s.PAY_SEPARATE_APPROVER === 'Y', companyName:s.COMPANY_NAME, companyAddress:s.COMPANY_ADDRESS, raw:s };
}
function hrRunOut_(r){
  return { month:hrPM_(r[0]), status:String(r[1]), basis:String(r[2]), absentRule:String(r[3]), employees:Number(r[4]) || 0, gross:Number(r[5]) || 0, deductions:Number(r[6]) || 0, net:Number(r[7]) || 0, employer:Number(r[8]) || 0,
    critical:Number(r[9]) || 0, warn:Number(r[10]) || 0, calcAt:String(r[11]), calcBy:String(r[12]), verifiedBy:String(r[13]), verifiedAt:String(r[14]), submittedBy:String(r[15]), submittedAt:String(r[16]),
    approvedBy:String(r[17]), approvedAt:String(r[18]), frozenBy:String(r[19]), frozenAt:String(r[20]), overrideNote:String(r[21]), reopenNote:String(r[22]), rejectNote:String(r[23]) };
}
function hrLineOut_(r){
  var d = {}; try { d = JSON.parse(String(r[13] || '{}')); } catch (e) {}
  return { month:hrPM_(r[0]), empId:String(r[1]), name:String(r[2]), designation:String(r[3]), department:String(r[4]), workingDays:Number(r[5]) || 0, paidDays:Number(r[6]) || 0, lopDays:Number(r[7]) || 0,
    gross:Number(r[8]) || 0, deductions:Number(r[9]) || 0, net:Number(r[10]) || 0, employer:Number(r[11]) || 0, status:String(r[12]), data:d, calcAt:String(r[14]), calcBy:String(r[15]) };
}
function hrLoanOut_(r){
  return { loanId:String(r[0]), empId:String(r[1]), type:String(r[2]), principal:Number(r[3]) || 0, instalment:Number(r[4]) || 0, startMonth:hrPM_(r[5]), status:String(r[6]), reason:String(r[7]),
    createdBy:String(r[8]), createdAt:String(r[9]), decidedBy:String(r[10]), decidedAt:String(r[11]), decisionNote:String(r[12]) };
}
function hrRecOut_(r){ return { loanId:String(r[0]), month:hrPM_(r[1]), amount:Number(r[2]) || 0, kind:String(r[3]), reason:String(r[4]), by:String(r[5]), at:String(r[6]) }; }
function hrItemOut_(r){
  return { itemId:String(r[0]), empId:String(r[1]), month:hrPM_(r[2]), kind:String(r[3]), name:String(r[4]), amount:Number(r[5]) || 0, reason:String(r[6]), status:String(r[7]),
    createdBy:String(r[8]), createdAt:String(r[9]), decidedBy:String(r[10]), decidedAt:String(r[11]), applied:hrPM_(r[12]) };
}
function hrPayOut_(r){ return { payId:String(r[0]), month:hrPM_(r[1]), empId:String(r[2]), amount:Number(r[3]) || 0, date:orgD_(r[4]), mode:String(r[5]), ref:String(r[6]), remarks:String(r[7]), by:String(r[8]), at:String(r[9]) }; }
function hrPayNextId_(ss, tab, prefix){
  var mx = 0, re = new RegExp('^' + prefix + '(\\d+)$'); hrRows_(ss, tab).forEach(function(r){ var m = String(r[0]).match(re); if (m) mx = Math.max(mx, Number(m[1])); });
  return prefix + ('0000' + (mx + 1)).slice(-4);
}
function hrPayRunRow_(ss, month){
  var hit = null; hrRows_(ss, 'HR_PayRuns').forEach(function(r, i){ if (hrPM_(r[0]) === month) hit = { line:i + 2, row:r, run:hrRunOut_(r) }; });
  if (hit) hit.sh = ss.getSheetByName('HR_PayRuns');
  return hit;
}
function hrPayLines_(ss, month, includeSuperseded){
  var out = []; hrRows_(ss, 'HR_PayLines').forEach(function(r, i){ if (hrPM_(r[0]) !== month) return; var o = hrLineOut_(r); o.line = i + 2; if (includeSuperseded || o.status !== 'SUPERSEDED') out.push(o); });
  return out;
}
function hrPaySetRun_(ss, month, patch){
  var hit = hrPayRunRow_(ss, month), cur = hit ? hit.row.slice() : [month, 'DRAFT', '', '', 0, 0, 0, 0, 0, 0, 0, '', '', '', '', '', '', '', '', '', '', '', '', ''];
  Object.keys(patch).forEach(function(k){ cur[Number(k)] = patch[k]; });
  if (hit) hrPut_(hit.sh, 'HR_PayRuns', hit.line, cur); else hrAppend_(ss, 'HR_PayRuns', cur);
}
// totals of the live (non-superseded) lines of a month
// ── expense reimbursement link (Phase 5) ──
// claims already inside a payroll: claimId -> {month,status}
function hrPayReimbLinks_(ss){
  var m = {}; hrRows_(ss, 'HR_PayReimb').forEach(function(r){ if (!r[0]) return; var st = String(r[4]); if (st === 'TAKEN' || st === 'PAID') m[String(r[0])] = { month:hrPM_(r[1]), status:st }; });
  return m;
}
// verified claims the accountant chose to pay with salary: empId -> [{claimId, month, amount}]
function hrPayReimbPool_(ss, month){
  var out = {}, links = hrPayReimbLinks_(ss);
  hrRows_(ss, 'Exp_Claims').forEach(function(r){
    if (!r[0]) return; var id = String(r[0]); if (links[id] || String(r[3]) !== 'VERIFIED' || String(r[9]) !== 'PAYROLL' || hrPM_(r[2]) > month) return;
    var amt = Number(r[8]) || 0; if (!(amt > 0)) return;
    (out[String(r[1])] = out[String(r[1])] || []).push({ claimId:id, month:hrPM_(r[2]), amount:amt });
  });
  return out;
}
// ── incentive link (Phase 4) ──
// results already taken into a payroll (TAKEN while the month is frozen and unpaid, PAID once the salary is paid): key -> {month,status,empId}
function hrPayIncentLinks_(ss){
  var m = {}; hrRows_(ss, 'HR_PayIncent').forEach(function(r){ if (!r[0]) return; var st = String(r[6]); if (st === 'TAKEN' || st === 'PAID') m[String(r[0])] = { month:hrPM_(r[1]), status:st, empId:String(r[2]) }; });
  return m;
}
// used by the incentive screens so that a result already inside a payroll cannot also be paid, held or adjusted there
function hrPayIncentLinksAll_(){
  var ss = hrSS_(); if (!ss || !ss.getSheetByName('HR_PayIncent')) return {};
  return hrPayIncentLinks_(ss);
}
// every incentive result as the incentive screens see it (amount = approved + adjustments), key -> view
function hrPayIncentViews_(){
  var out = {}, sales = SpreadsheetApp.openById(SHEET_ID); if (!sales.getSheetByName('Incentive_Results')) return out;
  var pay = incPayoutMap_(sales), adj = incAdjSums_(sales);
  incRows_(sales, 'Incentive_Results').forEach(function(r){
    if (!r[0]) return; var v = incResultView_(r, {}, pay, adj); v.periodType = String(r[4]); out[v.key] = v;
  });
  return out;
}
// what can go into this month's payroll: empId -> [{key,code,period,amount,status}]
function hrPayIncentPool_(ss, month, set){
  var out = {}; if (set.incMode !== 'PAYROLL') return out;
  var views = hrPayIncentViews_(), links = hrPayIncentLinks_(ss), cfg = hrCycleCfg_(ss);
  Object.keys(views).forEach(function(k){
    var v = views[k]; if (links[k] || set.incStatuses.indexOf(v.status) < 0 || !(v.net > 0)) return;
    var rg = IncentiveCore.periodRange(v.periodType, v.period); if (!rg || rg.to > hrCycleFor_(cfg, month, v.empId).to) return;
    (out[v.empId] = out[v.empId] || []).push({ key:k, code:v.code, period:v.period, amount:v.net, status:v.status });
  });
  return out;
}
function hrPayTotals_(lines){
  var t = { employees:0, gross:0, deductions:0, net:0, employer:0, critical:0, warn:0 };
  lines.forEach(function(l){
    t.employees++; t.gross += l.gross; t.deductions += l.deductions; t.net += l.net; t.employer += l.employer;
    (l.data.exceptions || []).forEach(function(e){ if (e.sev === 'CRITICAL') t.critical++; else if (e.sev === 'WARN') t.warn++; });
  });
  ['gross', 'deductions', 'net', 'employer'].forEach(function(k){ t[k] = PayCore.r2(t[k]); });
  return t;
}
function hrPayPending_(sh, empId, from, to){
  var n = 0;
  sh.req.forEach(function(r){ if (r.empId === empId && (r.status === 'PENDING_MGR' || r.status === 'PENDING_HR') && !(r.to < from || r.from > to)) n++; });
  sh.corr.forEach(function(c){ if (c.empId === empId && (c.status === 'PENDING_MGR' || c.status === 'PENDING_HR') && c.date >= from && c.date <= to) n++; });
  return n;
}

// ── the calculation (called inside the lock) ──
function hrPayCalcCore_(ss, month, onlyIds, actor){
  var cfg = hrCycleCfg_(ss), mr = hrCycleUnion_(cfg, month, hrAttEmps_(ss).order), sh = hrAttShared_(ss, mr.from, mr.to), set = hrPaySettings_(ss);
  var ids = onlyIds && onlyIds.length ? onlyIds : sh.emps.order.slice(), visits = hrAttVisits_(ids, mr.from, mr.to);
  var bank = {}; hrRows_(ss, 'HR_Employees').forEach(function(r){ if (r[0]) bank[String(r[0])] = !!(String(r[19]).trim() && String(r[18]).trim()); });
  var sal = {}; hrRows_(ss, 'HR_Salary').forEach(function(r){ if (!r[0]) return; var o = hrSalOut_(r); (sal[o.empId] = sal[o.empId] || []).push(o); });
  var decisions = {}; hrRows_(ss, 'HR_PayLop').forEach(function(r){ if (hrPM_(r[0]) !== month) return; var k = String(r[1]); (decisions[k] = decisions[k] || {})[orgD_(r[2])] = String(r[3]); });
  var loans = hrRows_(ss, 'HR_Loans').filter(function(r){ return r[0]; }).map(hrLoanOut_), recs = hrRows_(ss, 'HR_LoanRec').filter(function(r){ return r[0]; }).map(hrRecOut_);
  var items = hrRows_(ss, 'HR_PayItems').filter(function(r){ return r[0]; }).map(hrItemOut_).filter(function(i){ return i.month === month && i.status === 'APPROVED' && !i.applied; });
  var existing = {}; hrPayLines_(ss, month, false).forEach(function(l){ if (l.status === 'DRAFT') existing[l.empId] = l; });
  var pool = hrPayIncentPool_(ss, month, set), rpool = hrPayReimbPool_(ss, month);
  var sheet = ss.getSheetByName('HR_PayLines'), now = new Date(), done = {}, out = [];
  ids.forEach(function(id){
    var emp = sh.emps.map[id]; if (!emp) return;
    var mr = hrCycleFor_(cfg, month, id), dates = AttCore.range(mr.from, mr.to);   // this person's own period
    var ctx = hrAttCtx_(ss, sh, emp, mr.from, mr.to, visits), days = AttCore.month(ctx, mr.from, mr.to), pol = ctx._pol;
    var sum = AttCore.summarize(days, pol.lateMarksPerHalf, sh.today);
    if (sum.employed <= 0) return;
    var rules = ctx.rules, holidays = sh.holidays, exc = [];
    var workingAll = dates.filter(function(d){ return !(AttCore.isWeeklyOff(d, rules) || holidays[d]); }).length;
    var workingEmployed = days.filter(function(d){ return d.code !== 'NA' && d.code !== 'WO' && d.code !== 'H'; }).length;
    var employedAll = days.filter(function(d){ return d.code !== 'NA'; }).length;
    var absentDays = days.filter(function(d){ return d.absent > 0; }).map(function(d){ return { date:d.date, weight:d.absent }; });
    var lp = PayCore.lop({ unpaidLeave:sum.unpaidLeave, lateDeduction:sum.lateDeduction, absentDays:absentDays, decisions:decisions[id] || {}, rule:set.rule, allow:set.allow });
    var basis = PayCore.BASES.indexOf(set.overrides[id]) >= 0 ? set.overrides[id] : set.basis;
    var fr = PayCore.fraction({ basis:basis, fixedDays:set.fixedDays, calDays:dates.length, workingAll:workingAll, workingEmployed:workingEmployed, employedAll:employedAll, lop:lp.total });
    var eff = mr.to, endD = sh.ends[id]; if (endD && endD >= mr.from && endD < eff) eff = endD;
    var all = (sal[id] || []), appr = all.filter(function(s){ return s.status === 'APPROVED'; }), cur = null;
    appr.forEach(function(s){ if (s.from <= eff && (!s.to || s.to >= eff) && (!cur || s.from > cur.from)) cur = s; });
    var comp = null, built = null, structure = '';
    if (!cur) exc.push({ code:'NO_SALARY', sev:'CRITICAL', msg:'No approved salary structure for this month' });
    else {
      structure = cur.assignId;
      try { comp = HrCore.compute(cur.lines); } catch (e) { exc.push({ code:'BAD_SALARY', sev:'CRITICAL', msg:'Salary structure ' + cur.assignId + ' cannot be calculated: ' + e.message }); }
      if (appr.some(function(s){ return s.from > mr.from && s.from <= mr.to; })) exc.push({ code:'REVISED_IN_MONTH', sev:'WARN', msg:'The salary was revised during this month - the structure at month end is used; add a one-off item for any difference' });
    }
    if (all.some(function(s){ return s.status === 'PENDING'; })) exc.push({ code:'PENDING_SALARY', sev:'WARN', msg:'A salary revision is waiting for approval' });
    var pend = hrPayPending_(sh, id, mr.from, mr.to); if (pend) exc.push({ code:'PENDING_LEAVE', sev:'CRITICAL', msg:pend + ' leave or attendance request(s) in this month are still waiting for approval' });
    if (!emp.doj) exc.push({ code:'NO_DOJ', sev:'WARN', msg:'Date of joining is not entered - treated as employed for the whole month' });
    if (!bank[id]) exc.push({ code:'NO_BANK', sev:'WARN', msg:'Bank details are missing' });
    if (lp.unconfirmed > 0) exc.push({ code:'ABSENT_UNCONFIRMED', sev:'WARN', msg:lp.unconfirmed + ' absent day(s) not yet confirmed - paid unless HR marks them as loss of pay' });
    if (mr.to >= sh.today) exc.push({ code:'MONTH_OPEN', sev:'WARN', msg:'The month is not finished - attendance may still change' });
    var incItems = pool[id] || [], reImb = rpool[id] || [];
    if (reImb.length && !comp) exc.push({ code:'REIMB_STUCK', sev:'WARN', msg:'A verified expense claim is waiting to be paid with salary but there is no salary structure' });
    if (incItems.length && !comp) exc.push({ code:'INCENTIVE_STUCK', sev:'WARN', msg:'Approved incentive exists but cannot be included because there is no salary structure' });
    var loanLines = [], used = [];
    loans.forEach(function(l){ if (l.empId !== id) return; var due = PayCore.loanDue(l, month, recs); if (due.amount > 0 || due.override) loanLines.push({ loanId:l.loanId, type:l.type, amount:due.amount, balance:due.balance, override:due.override }); });
    var itemLines = items.filter(function(i){ return i.empId === id; }).map(function(i){ return { itemId:i.itemId, kind:i.kind, name:i.name, amount:i.amount, reason:i.reason }; });
    if (comp) {
      built = PayCore.build({ comp:comp, fraction:fr.fraction, loans:loanLines, items:itemLines });
      var hadFlag = built.lines.some(function(l){ return l.flag === 'INCENTIVE'; });
      if (reImb.length) { PayCore.addReimb(built, reImb); exc.push({ code:'REIMB_INCLUDED', sev:'INFO', msg:'Includes expense reimbursement of ' + built.reimb + ' (' + reImb.length + ' claim(s)) - not part of salary' }); }
      if (incItems.length) { PayCore.addIncentive(built, incItems); exc.push({ code:'INCENTIVE_INCLUDED', sev:'INFO', msg:'Includes approved incentive of ' + built.incentive + ' (' + incItems.length + ' result(s))' }); }
      else if (set.incMode !== 'PAYROLL') { if (hadFlag) exc.push({ code:'INCENTIVE_SEPARATE', sev:'INFO', msg:'Incentives are paid outside payroll (setting) - incentive lines show zero' }); }
      else if (hadFlag) exc.push({ code:'INCENTIVE_PENDING', sev:'INFO', msg:'No approved incentive to include this month - the incentive line shows zero' });
      if (built.lines.some(function(l){ return l.flag === 'MANUAL'; })) exc.push({ code:'MANUAL_LINES', sev:'INFO', msg:'Manual lines show zero - add a one-off item to pay or deduct them' });
      if (built.net < 0) exc.push({ code:'NEGATIVE_NET', sev:'CRITICAL', msg:'Deductions are more than earnings (net ' + built.net + ')' });
    } else built = PayCore.build({ comp:{ lines:[] }, fraction:0, loans:[], items:[] });
    var data = { structure:structure, basis:basis, fraction:fr.fraction, att:{ summary:sum, calDays:dates.length, workingAll:workingAll, workingEmployed:workingEmployed, employedAll:employedAll },
      lop:{ unpaid:lp.unpaid, absentLop:lp.absentLop, absentExcused:lp.absentExcused, absentFree:lp.absentFree, unconfirmed:lp.unconfirmed, total:lp.total, days:lp.days },
      lines:built.lines, loans:loanLines, items:itemLines, incentives:comp ? incItems : [], reimb:comp ? reImb : [], totals:{ reimb:built.reimb || 0, incentive:built.incentive || 0, fixedEarned:built.fixedEarned, variable:built.variable, addTotal:built.addTotal, structDed:built.structDed, loanTotal:built.loanTotal, dedItemTotal:built.dedItemTotal },
      exceptions:exc, bank:!!bank[id] };
    var row = [month, id, emp.name, emp.designation, emp.department, workingAll, fr.paidDays, lp.total, built.gross, built.deductions, built.net, built.employer, 'DRAFT', JSON.stringify(data), now, actor];
    if (existing[id]) hrPut_(sheet, 'HR_PayLines', existing[id].line, row); else hrAppend_(ss, 'HR_PayLines', row);
    done[id] = true; out.push(id);
  });
  if (!onlyIds || !onlyIds.length) Object.keys(existing).forEach(function(id){ if (!done[id]) sheet.getRange(existing[id].line, 13).setValue('SUPERSEDED'); });
  else onlyIds.forEach(function(id){ if (!done[id] && existing[id]) sheet.getRange(existing[id].line, 13).setValue('SUPERSEDED'); });
  var t = hrPayTotals_(hrPayLines_(ss, month, false));
  var rp = {}; rp[1] = 'DRAFT'; rp[2] = set.basis; rp[3] = set.rule; rp[4] = t.employees; rp[5] = t.gross; rp[6] = t.deductions; rp[7] = t.net; rp[8] = t.employer; rp[9] = t.critical; rp[10] = t.warn; rp[11] = now; rp[12] = actor;
  [13, 14, 15, 16, 17, 18, 19, 20, 21, 23].forEach(function(i){ rp[i] = ''; });
  hrPaySetRun_(ss, month, rp);
  return { totals:t, count:out.length };
}

// ── routes ──
function hrPayConfig(b){
  var g = hrPayGate_(b, 'payroll.view'); if (g.fail) return g.fail; var ss = g.ss, set = hrPaySettings_(ss);
  var runs = hrRows_(ss, 'HR_PayRuns').filter(function(r){ return r[0]; }).map(hrRunOut_).sort(function(a, b2){ return a.month < b2.month ? 1 : -1; });
  return { ok:true, version:HR_PAY_VERSION, settings:{ cycleStart:Number(set.raw.PAY_CYCLE_START) || 1, salaryDay:Number(set.raw.PAY_SALARY_DAY) || 0, expDay:Number(hrSetting_(ss, 'EXP_PAY_DAY', '0')) || 0, cycleOverrides:set.raw.PAY_CYCLE_OVERRIDES, basis:set.basis, fixedDays:set.fixedDays, rule:set.rule, allow:set.allow, overrides:set.overrides, separateApprover:set.separateApprover, incMode:set.incMode, incStatuses:set.incStatuses.join(','), companyName:set.companyName, companyAddress:set.companyAddress },
    runs:runs, bases:PayCore.BASES, rules:PayCore.ABSENT_RULES, modes:PayCore.MODES };
}
function hrPayRun(b){
  var g = hrPayGate_(b, 'payroll.view'); if (g.fail) return g.fail; var ss = g.ss, month = String(b.month || '');
  if (!PayCore.validMonth(month)) return { ok:false, error:'Month must look like 2026-12' };
  var hit = hrPayRunRow_(ss, month), lines = hrPayLines_(ss, month, false), paid = {};
  hrRows_(ss, 'HR_PayPayments').forEach(function(r){ if (hrPM_(r[1]) === month) paid[String(r[2])] = (paid[String(r[2])] || 0) + (Number(r[3]) || 0); });
  var pendItems = hrRows_(ss, 'HR_PayItems').filter(function(r){ return r[0] && hrPM_(r[2]) === month && String(r[7]) === 'PENDING'; }).length;
  var cfgR = hrCycleCfg_(ss), cyR = hrCycleFor_(cfgR, month, ''); return { ok:true, month:month, from:cyR.from, to:cyR.to, salaryDue:hrSalaryDue_(cfgR, month, ''), run:hit ? hit.run : null, lines:lines.map(function(l){ var d = l.data || {};
      return { empId:l.empId, name:l.name, designation:l.designation, department:l.department, workingDays:l.workingDays, paidDays:l.paidDays, lopDays:l.lopDays, gross:l.gross, deductions:l.deductions, net:l.net, employer:l.employer, status:l.status,
        exceptions:d.exceptions || [], paid:PayCore.r2(paid[l.empId] || 0), absentOpen:(d.lop && d.lop.unconfirmed) || 0 }; }),
    pendingItems:pendItems };
}
function hrPayLine(b){
  var g = hrPayGate_(b, 'payroll.view'); if (g.fail) return g.fail; var ss = g.ss, month = String(b.month || ''), id = String(b.empId || '');
  var l = hrPayLines_(ss, month, false).filter(function(x){ return x.empId === id; })[0]; if (!l) return { ok:false, error:'No payroll line for this employee and month' };
  var pays = hrRows_(ss, 'HR_PayPayments').filter(function(r){ return hrPM_(r[1]) === month && String(r[2]) === id; }).map(hrPayOut_);
  delete l.line; return { ok:true, line:l, payments:pays };
}
function hrPayCalculate(b){
  return lockedRun_(function(){
    var g = hrPayGate_(b, 'payroll.run', false, true); if (g.fail) return g.fail; var ss = g.ss, a = g.a, month = String(b.month || '');
    if (!PayCore.validMonth(month)) return { ok:false, error:'Month must look like 2026-12' };
    var hit = hrPayRunRow_(ss, month); if (hit && hit.run.status === 'FROZEN') return { ok:false, error:'This month is frozen - reopen it first (with a reason)' };
    var r = hrPayCalcCore_(ss, month, null, a.actor);
    hrAudit_(ss, 'PAY_CALC', a.actor, month, hit ? { status:hit.run.status } : null, { employees:r.totals.employees, net:r.totals.net });
    return { ok:true, month:month, totals:r.totals, message:'Calculated ' + r.totals.employees + ' employee(s) for ' + month };
  });
}
// HR decides, day by day, which absent days are loss of pay. decisions: [{date, decision:'LOP'|'PAID'|'CLEAR', note}]
function hrPayLop(b){
  return lockedRun_(function(){
    var g = hrPayGate_(b, 'payroll.run', false, true); if (g.fail) return g.fail; var ss = g.ss, a = g.a, month = String(b.month || ''), id = String(b.empId || '');
    if (!PayCore.validMonth(month)) return { ok:false, error:'Month must look like 2026-12' };
    var hit = hrPayRunRow_(ss, month); if (!hit) return { ok:false, error:'Calculate the month first' };
    if (hit.run.status === 'FROZEN') return { ok:false, error:'This month is frozen - reopen it first' };
    var line = hrPayLines_(ss, month, false).filter(function(x){ return x.empId === id; })[0]; if (!line) return { ok:false, error:'No payroll line for this employee' };
    var open = {}; ((line.data.lop && line.data.lop.days) || []).forEach(function(d){ open[d.date] = true; });
    var list = b.decisions || [], tab = ss.getSheetByName('HR_PayLop'), n = 0;
    for (var i = 0; i < list.length; i++) { var d = list[i] || {}, dec = String(d.decision || '').toUpperCase(); if (!open[d.date]) return { ok:false, error:d.date + ' is not an absent day of this employee in ' + month }; if (['LOP', 'PAID', 'CLEAR'].indexOf(dec) < 0) return { ok:false, error:'Choose LOP, PAID or CLEAR' }; }
    list.forEach(function(d){
      var dec = String(d.decision).toUpperCase(), found = null;
      hrRows_(ss, 'HR_PayLop').forEach(function(r, k){ if (hrPM_(r[0]) === month && String(r[1]) === id && orgD_(r[2]) === d.date) found = k + 2; });
      var row = [month, id, d.date, dec === 'CLEAR' ? '' : dec, String(d.note || ''), a.actor, new Date()];
      if (found) hrPut_(tab, 'HR_PayLop', found, row); else if (dec !== 'CLEAR') hrAppend_(ss, 'HR_PayLop', row);
      n++;
    });
    hrPayCalcCore_(ss, month, [id], a.actor);
    hrAudit_(ss, 'PAY_LOP', a.actor, month + '/' + id, null, { decisions:list.length });
    return { ok:true, message:n + ' day(s) recorded; this employee was recalculated and the month is back to Draft' };
  });
}
// before freezing: every incentive result in the month must still be what the calculation saw (not held, changed, adjusted or taken elsewhere)
function hrPayIncentCheck_(ss, lines){
  var need = []; lines.forEach(function(l){ (l.data.incentives || []).forEach(function(x){ need.push({ x:x, emp:l.empId }); }); });
  if (!need.length) return '';
  var views = hrPayIncentViews_(), links = hrPayIncentLinks_(ss), set = hrPaySettings_(ss);
  for (var i = 0; i < need.length; i++) {
    var x = need[i].x, v = views[x.key];
    if (links[x.key]) return 'Incentive ' + x.code + ' ' + x.period + ' for ' + need[i].emp + ' is already included in payroll ' + links[x.key].month + '. Recalculate this month.';
    if (!v || v.empId !== need[i].emp || set.incStatuses.indexOf(v.status) < 0) return 'Incentive ' + x.code + ' ' + x.period + ' for ' + need[i].emp + ' is no longer approved (' + (v ? v.status : 'missing') + '). Recalculate this month.';
    if (PayCore.r2(v.net) !== PayCore.r2(x.amount)) return 'Incentive ' + x.code + ' ' + x.period + ' for ' + need[i].emp + ' changed from ' + x.amount + ' to ' + v.net + ' after the calculation. Recalculate this month.';
  }
  return '';
}
// before freezing: every expense claim in the month must still be verified for payroll at the same amount
function hrPayReimbCheck_(ss, lines){
  var cur = {}; hrRows_(ss, 'Exp_Claims').forEach(function(r){ if (r[0]) cur[String(r[0])] = { status:String(r[3]), channel:String(r[9]), net:Number(r[8]) || 0 }; });
  var links = hrPayReimbLinks_(ss);
  for (var i = 0; i < lines.length; i++) {
    var rs = lines[i].data.reimb || [];
    for (var j = 0; j < rs.length; j++) {
      var x = rs[j], c = cur[x.claimId];
      if (links[x.claimId]) return 'Expense claim ' + x.claimId + ' for ' + lines[i].empId + ' is already included in payroll ' + links[x.claimId].month + '. Recalculate this month.';
      if (!c || c.status !== 'VERIFIED' || c.channel !== 'PAYROLL') return 'Expense claim ' + x.claimId + ' for ' + lines[i].empId + ' is no longer waiting to be paid with salary (' + (c ? c.status : 'missing') + '). Recalculate this month.';
      if (PayCore.r2(c.net) !== PayCore.r2(x.amount)) return 'Expense claim ' + x.claimId + ' for ' + lines[i].empId + ' changed from ' + x.amount + ' to ' + c.net + ' after the calculation. Recalculate this month.';
    }
  }
  return '';
}
function hrPayWorkflow(b){
  return lockedRun_(function(){
    var act = String(b.act || ''), f = PayCore.FLOW[act]; if (!f) return { ok:false, error:'Unknown step' };
    var g = hrPayGate_(b, f.perm, false, true); if (g.fail) return g.fail; var ss = g.ss, a = g.a, month = String(b.month || '');
    if (!PayCore.validMonth(month)) return { ok:false, error:'Month must look like 2026-12' };
    var hit = hrPayRunRow_(ss, month); if (!hit) return { ok:false, error:'Nothing calculated for this month yet' };
    var st = PayCore.step(hit.run.status, act); if (st.error) return { ok:false, error:st.error };
    var note = String(b.note || '').trim(), override = String(b.override || '').trim(), set = hrPaySettings_(ss), now = new Date();
    if (f.needNote && !note) return { ok:false, error:'Give a reason' };
    var lines = hrPayLines_(ss, month, false), t = hrPayTotals_(lines);
    if (act === 'verify' || act === 'freeze') {
      if (!lines.length) return { ok:false, error:'No employees in this month - calculate first' };
      var crit = t.critical;
      if (act === 'freeze') {
        var cfg = hrCycleCfg_(ss), mr = hrCycleUnion_(cfg, month, lines.map(function(l){ return l.empId; })), sh = hrAttShared_(ss, mr.from, mr.to);
        lines.forEach(function(l){ var cy = hrCycleFor_(cfg, month, l.empId); crit += hrPayPending_(sh, l.empId, cy.from, cy.to) > 0 && !(l.data.exceptions || []).some(function(e){ return e.code === 'PENDING_LEAVE'; }) ? 1 : 0; });
      }
      if (crit > 0) {
        if (!override) return { ok:false, error:crit + ' serious problem(s) in this month. Fix them, or give a written reason to go ahead anyway.', critical:crit };
        if (!HrCore.can(a.perms, 'payroll.approve')) return { ok:false, error:'Only a person who can approve payroll may go ahead despite serious problems' };
      }
    }
    if (act === 'approve' && set.separateApprover && !a.isAdmin && hit.run.submittedBy === a.actor) return { ok:false, error:'A different person must approve what you submitted' };
    var p = {};
    if (act === 'verify') { p[1] = 'VERIFIED'; p[13] = a.actor; p[14] = now; if (override) p[21] = override; }
    else if (act === 'submit') { p[1] = 'SUBMITTED'; p[15] = a.actor; p[16] = now; }
    else if (act === 'approve') { p[1] = 'APPROVED'; p[17] = a.actor; p[18] = now; }
    else if (act === 'reject') { p[1] = 'DRAFT'; p[23] = note; [13, 14, 15, 16, 17, 18].forEach(function(i){ p[i] = ''; }); }
    else if (act === 'freeze') {
      var incErr = hrPayIncentCheck_(ss, lines) || hrPayReimbCheck_(ss, lines); if (incErr) return { ok:false, error:incErr };
      var recsTab = 'HR_LoanRec', recs = hrRows_(ss, recsTab).filter(function(r){ return r[0]; }).map(hrRecOut_), loanSheet = ss.getSheetByName('HR_Loans');
      var items = hrRows_(ss, 'HR_PayItems'), itemSheet = ss.getSheetByName('HR_PayItems');
      lines.forEach(function(l){
        (l.data.loans || []).forEach(function(x){
          if (!(x.amount > 0)) return;
          if (recs.some(function(r){ return r.loanId === x.loanId && r.month === month && r.kind === 'RECOVERED'; })) return;
          hrAppend_(ss, recsTab, [x.loanId, month, x.amount, 'RECOVERED', 'Recovered through payroll ' + month, a.actor, now]);
          if (PayCore.r2(x.balance - x.amount) <= 0.004) { var lh = hrFindRow_(ss, 'HR_Loans', 0, x.loanId); if (lh) loanSheet.getRange(lh.line, 7).setValue('CLOSED'); }
        });
        (l.data.items || []).forEach(function(x){ items.forEach(function(r, k){ if (String(r[0]) === x.itemId && !hrPM_(r[12])) hrPut_(itemSheet, 'HR_PayItems', k + 2, r.slice(0, 12).concat([month])); }); });
        (l.data.reimb || []).forEach(function(x){ hrAppend_(ss, 'HR_PayReimb', [x.claimId, month, l.empId, x.amount, 'TAKEN', now, a.actor]); });
        (l.data.incentives || []).forEach(function(x){ hrAppend_(ss, 'HR_PayIncent', [x.key, month, l.empId, x.code, x.period, x.amount, 'TAKEN', now, a.actor]); });
        ss.getSheetByName('HR_PayLines').getRange(l.line, 13).setValue('FROZEN');
      });
      p[1] = 'FROZEN'; p[19] = a.actor; p[20] = now;
    }
    else if (act === 'reopen') {
      if (hrRows_(ss, 'HR_PayPayments').some(function(r){ return hrPM_(r[1]) === month; })) return { ok:false, error:'Payments are already recorded for this month. Do not reopen it - correct it with a one-off item in the next month.' };
      var rt = ss.getSheetByName('HR_LoanRec');
      hrRows_(ss, 'HR_LoanRec').forEach(function(r, k){ if (hrPM_(r[1]) === month && String(r[3]) === 'RECOVERED') { rt.getRange(k + 2, 4).setValue('VOID'); var lh2 = hrFindRow_(ss, 'HR_Loans', 0, String(r[0])); if (lh2 && String(lh2.row[6]) === 'CLOSED') ss.getSheetByName('HR_Loans').getRange(lh2.line, 7).setValue('ACTIVE'); } });
      var it = ss.getSheetByName('HR_PayItems'); hrRows_(ss, 'HR_PayItems').forEach(function(r, k){ if (hrPM_(r[12]) === month) it.getRange(k + 2, 13).setValue(''); });
      var rh = ss.getSheetByName('HR_PayReimb'); hrRows_(ss, 'HR_PayReimb').forEach(function(r, k){ if (hrPM_(r[1]) === month && String(r[4]) === 'TAKEN') rh.getRange(k + 2, 5).setValue('VOID'); });
      var ih = ss.getSheetByName('HR_PayIncent'); hrRows_(ss, 'HR_PayIncent').forEach(function(r, k){ if (hrPM_(r[1]) === month && String(r[6]) === 'TAKEN') ih.getRange(k + 2, 7).setValue('VOID'); });
      lines.forEach(function(l){ ss.getSheetByName('HR_PayLines').getRange(l.line, 13).setValue('SUPERSEDED'); });
      p[1] = 'DRAFT'; p[22] = note; [13, 14, 15, 16, 17, 18, 19, 20].forEach(function(i){ p[i] = ''; });
    }
    hrPaySetRun_(ss, month, p);
    hrAudit_(ss, 'PAY_' + act.toUpperCase(), a.actor, month, { status:hit.run.status }, { status:p[1], note:note || override });
    return { ok:true, status:p[1], message:'Payroll ' + month + ' is now ' + p[1] };
  });
}

// ── loans and advances ──
function hrLoanList(b){
  var g = hrPayGate_(b, 'payroll.view'); if (g.fail) return g.fail; var ss = g.ss;
  var recs = hrRows_(ss, 'HR_LoanRec').filter(function(r){ return r[0]; }).map(hrRecOut_);
  var loans = hrRows_(ss, 'HR_Loans').filter(function(r){ return r[0]; }).map(hrLoanOut_).map(function(l){
    var rec = 0; recs.forEach(function(r){ if (r.loanId === l.loanId && r.kind === 'RECOVERED') rec += r.amount; });
    l.recovered = PayCore.r2(rec); l.balance = PayCore.r2(l.principal - rec); l.overrides = recs.filter(function(r){ return r.loanId === l.loanId && (r.kind === 'SKIP' || r.kind === 'CHANGE'); }); return l; });
  return { ok:true, loans:loans };
}
function hrLoanSave(b){
  return lockedRun_(function(){
    var g = hrPayGate_(b, 'loan.edit', false, true); if (g.fail) return g.fail; var ss = g.ss, a = g.a;
    var l = { empId:String(b.empId || '').trim(), type:String(b.type || '').toUpperCase(), principal:Number(b.principal), instalment:Number(b.instalment), startMonth:String(b.startMonth || ''), reason:String(b.reason || '').trim() };
    var err = PayCore.validLoan(l); if (err) return { ok:false, error:err };
    var emp = hrFindRow_(ss, 'HR_Employees', 0, l.empId); if (!emp) return { ok:false, error:'No such employee' };
    var id = hrPayNextId_(ss, 'HR_Loans', 'LN');
    hrAppend_(ss, 'HR_Loans', [id, l.empId, l.type, l.principal, l.instalment, l.startMonth, 'PENDING', l.reason, a.actor, new Date(), '', '', '']);
    hrAudit_(ss, 'LOAN_NEW', a.actor, id, null, l);
    return { ok:true, loanId:id, message:id + ' saved and waiting for approval' };
  });
}
function hrLoanDecide(b){
  return lockedRun_(function(){
    var g = hrPayGate_(b, 'payroll.approve', false, true); if (g.fail) return g.fail; var ss = g.ss, a = g.a;
    var hit = hrFindRow_(ss, 'HR_Loans', 0, String(b.loanId || '')); if (!hit) return { ok:false, error:'No such loan' };
    if (String(hit.row[6]) !== 'PENDING') return { ok:false, error:'This loan is already ' + hit.row[6] };
    var dec = String(b.decision || '').toLowerCase(); if (dec !== 'approve' && dec !== 'reject') return { ok:false, error:'Choose approve or reject' };
    if (dec === 'reject' && !String(b.note || '').trim()) return { ok:false, error:'Give a reason for rejecting' };
    var row = hit.row.slice(); row[6] = dec === 'approve' ? 'ACTIVE' : 'REJECTED'; row[10] = a.actor; row[11] = new Date(); row[12] = String(b.note || '');
    hrPut_(hit.sh, 'HR_Loans', hit.line, row); hrAudit_(ss, 'LOAN_' + dec.toUpperCase(), a.actor, String(b.loanId), null, { note:row[12] });
    return { ok:true, message:'Loan ' + b.loanId + ' ' + (dec === 'approve' ? 'approved' : 'rejected') };
  });
}
// skip or change one month's instalment (with a reason). mode: SKIP | CHANGE | CLEAR
function hrLoanAdjust(b){
  return lockedRun_(function(){
    var g = hrPayGate_(b, 'loan.edit', false, true); if (g.fail) return g.fail; var ss = g.ss, a = g.a, month = String(b.month || ''), mode = String(b.mode || '').toUpperCase();
    if (!PayCore.validMonth(month)) return { ok:false, error:'Month must look like 2026-12' };
    var hit = hrFindRow_(ss, 'HR_Loans', 0, String(b.loanId || '')); if (!hit) return { ok:false, error:'No such loan' };
    if (String(hit.row[6]) !== 'ACTIVE') return { ok:false, error:'Only an active loan can be adjusted' };
    var run = hrPayRunRow_(ss, month); if (run && run.run.status === 'FROZEN') return { ok:false, error:'That month is frozen' };
    if (['SKIP', 'CHANGE', 'CLEAR'].indexOf(mode) < 0) return { ok:false, error:'Choose skip, change or clear' };
    if (mode !== 'CLEAR' && !String(b.reason || '').trim()) return { ok:false, error:'A reason is required' };
    if (mode === 'CHANGE' && !(Number(b.amount) > 0)) return { ok:false, error:'Enter the instalment for that month' };
    var tab = ss.getSheetByName('HR_LoanRec');
    hrRows_(ss, 'HR_LoanRec').forEach(function(r, k){ if (String(r[0]) === String(b.loanId) && hrPM_(r[1]) === month && (String(r[3]) === 'SKIP' || String(r[3]) === 'CHANGE')) tab.getRange(k + 2, 4).setValue('VOID'); });
    if (mode !== 'CLEAR') hrAppend_(ss, 'HR_LoanRec', [String(b.loanId), month, mode === 'SKIP' ? 0 : Number(b.amount), mode, String(b.reason).trim(), a.actor, new Date()]);
    if (run) hrPaySetRun_(ss, month, { 1:'DRAFT' });
    hrAudit_(ss, 'LOAN_ADJUST', a.actor, String(b.loanId), null, { month:month, mode:mode, amount:b.amount });
    return { ok:true, message:'Saved. Recalculate ' + month + ' to see the effect.' };
  });
}

// ── one-off items ──
function hrPayItemList(b){
  var g = hrPayGate_(b, 'payroll.view'); if (g.fail) return g.fail; var m = String(b.month || '');
  return { ok:true, items:hrRows_(g.ss, 'HR_PayItems').filter(function(r){ return r[0] && (!m || hrPM_(r[2]) === m); }).map(hrItemOut_) };
}
function hrPayItemSave(b){
  return lockedRun_(function(){
    var g = hrPayGate_(b, 'payroll.run', false, true); if (g.fail) return g.fail; var ss = g.ss, a = g.a;
    var i = { empId:String(b.empId || '').trim(), month:String(b.month || ''), kind:String(b.kind || '').toUpperCase(), name:String(b.name || '').trim(), amount:Number(b.amount), reason:String(b.reason || '').trim() };
    var err = PayCore.validItem(i); if (err) return { ok:false, error:err };
    if (!hrFindRow_(ss, 'HR_Employees', 0, i.empId)) return { ok:false, error:'No such employee' };
    var run = hrPayRunRow_(ss, i.month); if (run && run.run.status === 'FROZEN') return { ok:false, error:'That month is frozen - add it to the next month instead' };
    var id = hrPayNextId_(ss, 'HR_PayItems', 'PI');
    hrAppend_(ss, 'HR_PayItems', [id, i.empId, i.month, i.kind, i.name, i.amount, i.reason, 'PENDING', a.actor, new Date(), '', '', '']);
    hrAudit_(ss, 'PAYITEM_NEW', a.actor, id, null, i);
    return { ok:true, itemId:id, message:id + ' saved and waiting for approval' };
  });
}
function hrPayItemDecide(b){
  return lockedRun_(function(){
    var g = hrPayGate_(b, 'payroll.approve', false, true); if (g.fail) return g.fail; var ss = g.ss, a = g.a;
    var hit = hrFindRow_(ss, 'HR_PayItems', 0, String(b.itemId || '')); if (!hit) return { ok:false, error:'No such item' };
    if (String(hit.row[7]) !== 'PENDING') return { ok:false, error:'This item is already ' + hit.row[7] };
    var dec = String(b.decision || '').toLowerCase(); if (dec !== 'approve' && dec !== 'reject') return { ok:false, error:'Choose approve or reject' };
    if (dec === 'reject' && !String(b.note || '').trim()) return { ok:false, error:'Give a reason for rejecting' };
    var month = hrPM_(hit.row[2]), run = hrPayRunRow_(ss, month); if (run && run.run.status === 'FROZEN') return { ok:false, error:'That month is frozen' };
    var row = hit.row.slice(); row[7] = dec === 'approve' ? 'APPROVED' : 'REJECTED'; row[10] = a.actor; row[11] = new Date();
    hrPut_(hit.sh, 'HR_PayItems', hit.line, row);
    if (run && dec === 'approve') hrPaySetRun_(ss, month, { 1:'DRAFT' });
    hrAudit_(ss, 'PAYITEM_' + dec.toUpperCase(), a.actor, String(b.itemId), null, { note:String(b.note || '') });
    return { ok:true, message:'Item ' + b.itemId + ' ' + (dec === 'approve' ? 'approved' : 'rejected') + (dec === 'approve' ? ' - recalculate the month to include it' : '') };
  });
}

// ── payments ──
function hrPayPaymentList(b){
  var g = hrPayGate_(b, 'payroll.view'); if (g.fail) return g.fail; var m = String(b.month || '');
  return { ok:true, payments:hrRows_(g.ss, 'HR_PayPayments').filter(function(r){ return r[0] && (!m || hrPM_(r[1]) === m); }).map(hrPayOut_) };
}
function hrPayPaymentSave(b){
  return lockedRun_(function(){
    var g = hrPayGate_(b, 'payroll.pay', false, true); if (g.fail) return g.fail; var ss = g.ss, a = g.a, month = String(b.month || ''), id = String(b.empId || '').trim();
    if (!PayCore.validMonth(month)) return { ok:false, error:'Month must look like 2026-12' };
    var run = hrPayRunRow_(ss, month); if (!run || run.run.status !== 'FROZEN') return { ok:false, error:'Payments can be recorded only after the month is frozen' };
    var line = hrPayLines_(ss, month, false).filter(function(x){ return x.empId === id; })[0]; if (!line) return { ok:false, error:'No payroll line for this employee' };
    var amt = Number(b.amount), mode = String(b.mode || '').toUpperCase(), ref = String(b.ref || '').trim(), date = String(b.date || '');
    if (!(amt > 0)) return { ok:false, error:'Enter the amount paid' };
    if (PayCore.MODES.indexOf(mode) < 0) return { ok:false, error:'Choose how it was paid' };
    if (!AttCore.validDate(date)) return { ok:false, error:'Payment date must look like 2026-12-31' };
    if (mode !== 'CASH' && !ref) return { ok:false, error:'Enter the bank reference (UTR / cheque number)' };
    var done = 0, dup = false; hrRows_(ss, 'HR_PayPayments').forEach(function(r){ if (hrPM_(r[1]) === month && String(r[2]) === id) { done += Number(r[3]) || 0; if (ref && String(r[6]).toLowerCase() === ref.toLowerCase()) dup = true; } });
    if (dup) return { ok:false, error:'This reference is already recorded for this employee and month' };
    if (amt > PayCore.r2(line.net - done) + 0.005) return { ok:false, error:'That is more than the balance (' + PayCore.r2(line.net - done) + ')' };
    var pid = hrPayNextId_(ss, 'HR_PayPayments', 'PAY'), incItems = line.data.incentives || [], reItems = line.data.reimb || [], full = PayCore.r2(line.net - done - amt) <= 0.005, settles = incItems.length && full;
    if (reItems.length && full) {
      var mr = expPayrollMarkPaid_(ss, reItems, date, 'PAYROLL ' + month + (ref ? ' ' + ref : ''), a.actor);
      if (!mr.ok) return { ok:false, error:'The salary is fully paid but the expense reimbursement could not be marked paid: ' + mr.error };
      var rh2 = ss.getSheetByName('HR_PayReimb'); hrRows_(ss, 'HR_PayReimb').forEach(function(r, k){ if (hrPM_(r[1]) === month && String(r[2]) === id && String(r[4]) === 'TAKEN') rh2.getRange(k + 2, 5).setValue('PAID'); });
    }
    if (settles) {
      var mk = incPayrollMarkPaid_(SpreadsheetApp.openById(SHEET_ID), incItems, date, 'PAYROLL ' + month + (ref ? ' ' + ref : ''), a.actor);
      if (!mk.ok) return { ok:false, error:'The salary is fully paid but the incentive could not be marked paid: ' + mk.error };
      var ph = ss.getSheetByName('HR_PayIncent'); hrRows_(ss, 'HR_PayIncent').forEach(function(r, k){ if (hrPM_(r[1]) === month && String(r[2]) === id && String(r[6]) === 'TAKEN') ph.getRange(k + 2, 7).setValue('PAID'); });
    }
    hrAppend_(ss, 'HR_PayPayments', [pid, month, id, amt, date, mode, ref, String(b.remarks || ''), a.actor, new Date()]);
    hrAudit_(ss, 'PAY_PAID', a.actor, pid, null, { emp:id, month:month, amount:amt, mode:mode, ref:ref });
    return { ok:true, payId:pid, balance:PayCore.r2(line.net - done - amt), message:'Payment ' + pid + ' recorded' };
  });
}

// ── settings ──
function hrPaySetting(b){
  return lockedRun_(function(){
    var g = hrPayGate_(b, 'payroll.approve', false, true); if (g.fail) return g.fail; var ss = g.ss, a = g.a, key = String(b.key || ''), val = String(b.value === undefined ? '' : b.value);
    if (!HR_PAY_SET.hasOwnProperty(key)) return { ok:false, error:'Unknown setting' };
    if (key === 'PAY_DAY_BASIS' && PayCore.BASES.indexOf(val) < 0) return { ok:false, error:'Choose WORKING, CALENDAR or FIXED' };
    if (key === 'PAY_ABSENT_RULE' && PayCore.ABSENT_RULES.indexOf(val) < 0) return { ok:false, error:'Choose LIST_ONLY, AUTO or ALLOWANCE' };
    if ((key === 'PAY_FIXED_DAYS' || key === 'PAY_ABSENT_ALLOW') && !(Number(val) >= 0)) return { ok:false, error:'Enter a number' };
    if (key === 'PAY_FIXED_DAYS' && !(Number(val) > 0)) return { ok:false, error:'Enter a number above zero' };
    if (key === 'PAY_CYCLE_START') { var cs = Math.floor(Number(val)); if (!(cs >= 1 && cs <= 28)) return { ok:false, error:'Start day must be from 1 to 28 (1 = calendar month, 21 = 21st to 20th)' }; val = String(cs); }
    if (key === 'PAY_SALARY_DAY') { var sd = Math.floor(Number(val)); if (!(sd >= 0 && sd <= 31)) return { ok:false, error:'Salary pay day must be from 1 to 31 (0 = not set)' }; val = String(sd); }
    if (key === 'PAY_CYCLE_OVERRIDES') { try { var co = JSON.parse(val || '{}'); Object.keys(co).forEach(function(k){ var x = co[k]; if (!x || typeof x !== 'object') throw new Error('bad'); if (x.start !== undefined && !(Number(x.start) >= 1 && Number(x.start) <= 28)) throw new Error('bad'); ['salaryDay', 'expDay'].forEach(function(f){ if (x[f] !== undefined && !(Number(x[f]) >= 1 && Number(x[f]) <= 31)) throw new Error('bad'); }); }); } catch (e) { return { ok:false, error:'Cycle overrides must look like {"E001":{"start":1,"salaryDay":30,"expDay":15}}' }; } }
    if (key === 'PAY_SEPARATE_APPROVER') val = val.toUpperCase() === 'Y' ? 'Y' : 'N';
    if (key === 'PAY_INCENTIVE_MODE') { val = val.toUpperCase(); if (val !== 'PAYROLL' && val !== 'SEPARATE') return { ok:false, error:'Choose PAYROLL or SEPARATE' }; }
    if (key === 'PAY_INCENTIVE_STATUSES') {
      var sts = val.split(',').map(function(x){ return x.trim().toUpperCase(); }).filter(function(x){ return x; });
      if (!sts.length || sts.some(function(x){ return x !== 'APPROVED' && x !== 'PAYABLE'; })) return { ok:false, error:'Use APPROVED, PAYABLE or APPROVED,PAYABLE' };
      val = sts.join(',');
    }
    if (key === 'PAY_BASIS_OVERRIDES') { try { var o = JSON.parse(val || '{}'); Object.keys(o).forEach(function(k){ if (PayCore.BASES.indexOf(o[k]) < 0) throw new Error('bad'); }); } catch (e) { return { ok:false, error:'Overrides must look like {"E001":"CALENDAR"}' }; } }
    var hit = hrFindRow_(ss, 'HR_Settings', 0, key);
    if (hit) hit.sh.getRange(hit.line, 2).setValue(val); else hrAppend_(ss, 'HR_Settings', [key, val, 'Payroll setting']);
    hrAudit_(ss, 'SETTING', a.actor, key, hit ? { value:hit.row[1] } : null, { value:val });
    return { ok:true, message:key + ' saved. Recalculate the month to use it.' };
  });
}

// ── payslip and export ──
function hrPaySlipData_(ss, month, empId){
  var run = hrPayRunRow_(ss, month); if (!run || run.run.status !== 'FROZEN') return { ok:false, error:'The payslip is available after the month is frozen' };
  var l = hrPayLines_(ss, month, false).filter(function(x){ return x.empId === empId; })[0]; if (!l) return { ok:false, error:'No payslip for this employee in ' + month };
  var set = hrPaySettings_(ss), emp = hrFindRow_(ss, 'HR_Employees', 0, empId), e = emp ? hrEmpOut_(emp.row, true) : {}, d = l.data, ac = String(e.accountNo || '');
  var pays = hrRows_(ss, 'HR_PayPayments').filter(function(r){ return hrPM_(r[1]) === month && String(r[2]) === empId; }).map(hrPayOut_), paid = 0; pays.forEach(function(p){ paid += p.amount; });
  var earn = [], inc = [], ded = [];
  (d.lines || []).forEach(function(x){
    if (x.type === 'EARNING_FIXED') earn.push({ name:x.name, full:x.full, amount:x.amount });
    else if (x.type === 'EARNING_VARIABLE') (x.source === 'INCENTIVE_ENGINE' ? inc : earn).push({ name:x.name, full:x.full, amount:x.amount, pending:!!x.flag });
    else if (x.type === 'DEDUCTION') ded.push({ name:x.name, amount:x.amount });
  });
  if ((d.incentives || []).length) inc = d.incentives.map(function(x){ return { name:'Incentive ' + x.code + ' (' + x.period + ')', full:x.amount, amount:x.amount, pending:false }; });
  var reimb = (d.reimb || []).map(function(x){ return { name:'Expense claim ' + x.claimId + ' (' + x.month + ')', amount:x.amount }; });
  (d.items || []).forEach(function(x){ (x.kind === 'ADD' ? earn : ded).push({ name:x.name, amount:x.amount }); });
  (d.loans || []).forEach(function(x){ if (x.amount > 0) ded.push({ name:(x.type === 'ADVANCE' ? 'Advance recovery ' : 'Loan recovery ') + x.loanId, amount:x.amount }); });
  var s = d.att.summary;
  var cfgS = hrCycleCfg_(ss), cyS = hrCycleFor_(cfgS, month, empId);
  return { ok:true, company:{ name:set.companyName, address:set.companyAddress }, month:month, from:cyS.from, to:cyS.to, salaryDue:hrSalaryDue_(cfgS, month, empId), empId:empId, name:l.name, designation:l.designation, department:l.department, doj:e.doj || '',
    bank:{ name:e.bankName || '', last4:ac ? ac.slice(-4) : '' }, attendance:{ calendarDays:d.att.calDays, workingDays:l.workingDays, paidDays:l.paidDays, present:s.present, paidLeave:s.paidLeave, unpaidLeave:s.unpaidLeave, absent:s.absent, holidays:s.holidays, weeklyOffs:s.weeklyOff, lopDays:l.lopDays },
    earnings:earn.filter(function(x){ return x.amount > 0 || !x.pending; }), incentives:inc, reimbursements:reimb, deductions:ded.filter(function(x){ return x.amount > 0; }), gross:l.gross, totalDeductions:l.deductions, net:l.net,
    paidSoFar:PayCore.r2(paid), payStatus:paid <= 0 ? 'UNPAID' : (paid + 0.005 >= l.net ? 'PAID' : 'PART-PAID'), payments:pays, frozenAt:run.run.frozenAt };
}
function hrPayslip(b){
  var g = hrPayGate_(b, 'payroll.view'); if (g.fail) return g.fail;
  var r = hrPaySlipData_(g.ss, String(b.month || ''), String(b.empId || '')); if (r.ok) hrAudit_(g.ss, 'PAYSLIP_VIEW', g.a.actor, r.empId + '/' + r.month, null, null); return r;
}
function selfPayslips(b){
  return hrSelfRun_(b, function(s){
    if (hrSetting_(s.ss, 'PAY_INIT', '') !== 'done') return { ok:true, months:[] };
    var months = []; hrRows_(s.ss, 'HR_PayLines').forEach(function(r){ if (String(r[1]) === s.empId && String(r[12]) === 'FROZEN') { var m = hrPM_(r[0]), run = hrPayRunRow_(s.ss, m); if (run && run.run.status === 'FROZEN') months.push({ month:m, net:Number(r[10]) || 0 }); } });
    months.sort(function(a, c){ return a.month < c.month ? 1 : -1; }); return { ok:true, name:s.name, months:months };
  });
}
function selfPayslip(b){
  return hrSelfRun_(b, function(s){
    if (!PayCore.validMonth(String(b.month || ''))) return { ok:false, error:'Choose a month' };
    var r = hrPaySlipData_(s.ss, String(b.month), s.empId); if (r.ok) hrAudit_(s.ss, 'PAYSLIP_SELF', s.name, s.empId + '/' + b.month, null, null); return r;
  });
}
// everything the Excel download needs, as plain rows
function hrPayExport(b){
  var g = hrPayGate_(b, 'payroll.view'); if (g.fail) return g.fail; var ss = g.ss, month = String(b.month || '');
  if (!PayCore.validMonth(month)) return { ok:false, error:'Month must look like 2026-12' };
  var canBank = HrCore.can(g.a.perms, 'bank.view'), run = hrPayRunRow_(ss, month), lines = hrPayLines_(ss, month, false), pays = hrRows_(ss, 'HR_PayPayments').filter(function(r){ return hrPM_(r[1]) === month; }).map(hrPayOut_), paid = {};
  pays.forEach(function(p){ paid[p.empId] = (paid[p.empId] || 0) + p.amount; });
  var emp = {}; hrRows_(ss, 'HR_Employees').forEach(function(r){ if (r[0]) emp[String(r[0])] = r; });
  var register = [['Employee ID', 'Name', 'Designation', 'Department', 'Working days', 'Paid days', 'Loss of pay days', 'Gross', 'Deductions', 'Net pay', 'Employer cost', 'Status', 'Paid', 'Balance', 'Incentive included', 'Reimbursement included']];
  var bank = [['Employee ID', 'Name', 'Bank', 'Account number', 'IFSC', 'Account holder', 'Net pay', 'Already paid', 'To pay']];
  var exc = [['Employee ID', 'Name', 'Severity', 'Code', 'Message']];
  lines.forEach(function(l){
    var p = paid[l.empId] || 0, e = emp[l.empId] || [];
    register.push([l.empId, l.name, l.designation, l.department, l.workingDays, l.paidDays, l.lopDays, l.gross, l.deductions, l.net, l.employer, l.status, PayCore.r2(p), PayCore.r2(l.net - p), (l.data.totals && l.data.totals.incentive) || 0, (l.data.totals && l.data.totals.reimb) || 0]);
    if (canBank) bank.push([l.empId, l.name, String(e[18] || ''), String(e[19] || ''), String(e[20] || ''), String(e[21] || ''), l.net, PayCore.r2(p), PayCore.r2(l.net - p)]);
    (l.data.exceptions || []).forEach(function(x){ exc.push([l.empId, l.name, x.sev, x.code, x.msg]); });
  });
  var pay = [['Payment ID', 'Employee ID', 'Amount', 'Date', 'Mode', 'Reference', 'Recorded by', 'Remarks']];
  pays.forEach(function(p){ pay.push([p.payId, p.empId, p.amount, p.date, p.mode, p.ref, p.by, p.remarks]); });
  hrAudit_(ss, 'EXPORT', g.a.actor, 'payroll ' + month, null, { rows:lines.length });
  return { ok:true, month:month, status:run ? run.run.status : 'NONE', register:register, bank:canBank ? bank : null, exceptions:exc, payments:pay };
}
