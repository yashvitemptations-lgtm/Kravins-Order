// ═══════════════════════════════════════════════════════════════════════════
// KRAVINS HR - PHASE 1 (DEV): employee master, salary components, templates, salary structure
// All HR/salary data lives in a SEPARATE restricted Google Sheet (Script Property HR_SHEET_ID),
// never in the sales sheet. Employee IDs are the existing Org entity IDs (SMABD1, E003 ...).
// Roles and permissions are DATA (HR_Roles / HR_Users). Designations, departments, categories are DATA.
// Salary revisions are new dated rows; old rows are never overwritten. Payroll is NOT part of this file.
// ═══════════════════════════════════════════════════════════════════════════
var HR_VERSION = '2026.12.23-hr1';

var HR_TABS = {
  'HR_Employees': ['EmpID','Name','Designation','Department','Category','DOJ','Status','Mobile','Email','Address','City','State','BaseLocation','Territory','AttPolicy','LeavePolicy','TadaPolicy','IncentiveMap','BankName','AccountNo','IFSC','AccountHolder','UpdatedBy','UpdatedAt'],
  'HR_EmpHistory': ['At','EmpID','Event','EffectiveDate','Before','After','Note','By'],
  'HR_Components': ['Code','Name','Type','Calc','Base','Source','Active','Sort','Notes'],
  'HR_Templates':  ['TemplateID','Name','AppliesTo','Lines','Active','Version','UpdatedBy','UpdatedAt'],
  'HR_Salary':     ['AssignID','EmpID','TemplateID','From','To','Lines','Status','Reason','MonthlyGross','MonthlyCTC','AnnualCTC','Employer','Deductions','TakeHome','CreatedBy','CreatedAt','DecidedBy','DecidedAt','DecisionNote'],
  'HR_Roles':      ['RoleCode','Name','Permissions','Active'],
  'HR_Users':      ['UserID','Name','RoleCode','PinHash','Active','EmpID','SetBy','SetAt'],
  'HR_Settings':   ['Key','Value','Note'],
  'HR_Lists':      ['Kind','Value','Active'],
  'HR_Audit':      ['At','Action','Actor','Ref','Before','After'],
  // phase 2 - attendance, leave, holidays (see HrAttendance.gs)
  'HR_AttPolicies':   ['PolicyID','Name','Source','WeeklyOff','HalfDay','LateCutoff','LateMarksPerHalf','From','To','Version','Active','UpdatedBy','UpdatedAt'],
  'HR_LeaveTypes':    ['Code','Name','Paid','HalfDay','Active','Sort'],
  'HR_LeavePolicies': ['PolicyID','Name','Lines','From','To','Version','Active','UpdatedBy','UpdatedAt'],
  'HR_Holidays':      ['Date','Name','Active','AddedBy'],
  'HR_LeaveReq':      ['ReqID','EmpID','Code','From','To','Days','Half','Reason','Status','CreatedBy','CreatedAt','MgrBy','MgrAt','MgrNote','HrBy','HrAt','HrNote'],
  // phase 3 - payroll (see HrPayroll.gs)
  'HR_PayRuns':     ['Month','Status','Basis','AbsentRule','Employees','Gross','Deductions','Net','Employer','Critical','Warn','CalcAt','CalcBy','VerifiedBy','VerifiedAt','SubmittedBy','SubmittedAt','ApprovedBy','ApprovedAt','FrozenBy','FrozenAt','OverrideNote','ReopenNote','RejectNote'],
  'HR_PayLines':    ['Month','EmpID','Name','Designation','Department','WorkingDays','PaidDays','LopDays','Gross','Deductions','Net','Employer','Status','Data','CalcAt','CalcBy'],
  'HR_PayLop':      ['Month','EmpID','Date','Decision','Note','By','At'],
  'HR_Loans':       ['LoanID','EmpID','Type','Principal','Instalment','StartMonth','Status','Reason','CreatedBy','CreatedAt','DecidedBy','DecidedAt','DecisionNote'],
  'HR_LoanRec':     ['LoanID','Month','Amount','Kind','Reason','By','At'],
  'HR_PayItems':    ['ItemID','EmpID','Month','Kind','Name','Amount','Reason','Status','CreatedBy','CreatedAt','DecidedBy','DecidedAt','Applied'],
  'HR_PayPayments': ['PayID','Month','EmpID','Amount','Date','Mode','Ref','Remarks','By','At'],
  'HR_PayIncent':   ['Key','Month','EmpID','Code','Period','Amount','Status','At','By'],
  'HR_PayReimb':    ['ClaimID','Month','EmpID','Amount','Status','At','By'],
  'Exp_Categories': ['Code','Name','Kind','BillRequired','Active','Notes'],
  'Exp_Cities':     ['City','Class'],
  'Exp_Policies':   ['PolicyID','Name','Designations','Employees','Rules','Active','UpdatedBy','UpdatedAt'],
  'Exp_Entries':    ['EntryID','EmpID','Date','Category','City','Qty','Vehicle','Claimed','Allowed','Basis','BillNo','BillLink','Remarks','Month','ClaimID','Status','At'],
  'Exp_Claims':     ['ClaimID','EmpID','Month','Status','Claimed','Allowed','Approved','AdvanceAdj','NetPayable','Channel','SubmittedAt','MgrBy','MgrAt','MgrNote','VerBy','VerAt','VerNote','PaidBy','PaidAt','PayRef','PayMode','PayDate','PaidAmount','Policy'],
  'Exp_Advances':   ['AdvID','EmpID','Amount','Date','Reason','GivenBy','Adjusted','Status','At'],
  'Exp_AdvAdj':     ['AdvID','ClaimID','Amount','At','By'],
  'HR_AttCorr':       ['CorrID','EmpID','Date','Type','Reason','Original','Status','CreatedBy','CreatedAt','MgrBy','MgrAt','MgrNote','HrBy','HrAt','HrNote']
};
// columns (1-based) kept as text so Sheets never turns IDs, dates, phone and account numbers into numbers/dates
var HR_TEXTCOLS = { 'HR_Employees':[1,6,8,19,20,21], 'HR_EmpHistory':[2,4], 'HR_Salary':[1,2,3,4,5], 'HR_Users':[1,6], 'HR_Templates':[1],
  'HR_AttPolicies':[1,4,6,8,9], 'HR_LeaveTypes':[1], 'HR_LeavePolicies':[1,4,5], 'HR_Holidays':[1], 'HR_LeaveReq':[1,2,4,5], 'HR_AttCorr':[1,2,3],
  'HR_PayRuns':[1], 'HR_PayLines':[1,2], 'HR_PayLop':[1,2,3], 'HR_Loans':[1,2,6], 'HR_LoanRec':[1,2], 'HR_PayItems':[1,2,3,13], 'HR_PayPayments':[1,2,3,5], 'HR_PayIncent':[1,2,3,4,5,7], 'HR_PayReimb':[1,2,3,5], 'Exp_Categories':[1,3], 'Exp_Cities':[1,2], 'Exp_Policies':[1], 'Exp_Entries':[1,2,3,4,5,7,11,14,15,16], 'Exp_Claims':[1,2,3,4,10,11,20,21,22], 'Exp_Advances':[1,2,4,8], 'Exp_AdvAdj':[1,2] };

// ── pure rules (no Google services; fully testable offline) ──
var HrCore = (function(){
  var COMP_TYPES = ['EARNING_FIXED','EARNING_VARIABLE','DEDUCTION','EMPLOYER'];
  var CALC_TYPES = ['FIXED','PERCENT','EXTERNAL','MANUAL'];
  var PAYOUTS    = ['MONTHLY','SEPARATE','QUARTERLY','ANNUAL','HOLD'];
  var PERMS      = ['emp.view','emp.edit','bank.view','bank.edit','salary.view','salary.edit','salary.approve','comp.edit','list.edit','att.view','att.edit','leave.apply','leave.approve','payroll.view','payroll.run','payroll.approve','payroll.pay','loan.edit','exp.view','exp.policy','exp.advance','exp.verify','exp.approve'];
  var STATUSES   = ['Active','Notice','Resigned','Terminated','Exited'];
  var EVENTS     = ['JOIN','REJOIN','DESIGNATION_CHANGE','PROMOTION','TERRITORY_CHANGE','TRANSFER','MANAGER_CHANGE','RESIGN','TERMINATE','EXIT'];
  function r2(x){ return Math.round(Number(x) * 100) / 100; }
  function num(x){ var n = Number(x); return isNaN(n) ? 0 : n; }
  function validDate(s){
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(s || ''))) return false;
    var p = String(s).split('-').map(Number), d = new Date(Date.UTC(p[0], p[1]-1, p[2]));
    return d.getUTCFullYear() === p[0] && d.getUTCMonth() === p[1]-1 && d.getUTCDate() === p[2];
  }
  function addDays(s, n){ var p = String(s).split('-').map(Number); return new Date(Date.UTC(p[0], p[1]-1, p[2] + n)).toISOString().slice(0,10); }

  function validateComponent(c, all){
    c = c || {};
    var code = String(c.code || '').trim().toUpperCase();
    if (!/^[A-Z][A-Z0-9_]{1,19}$/.test(code)) return 'Code must be 2-20 capital letters, digits or _ and start with a letter';
    if (!String(c.name || '').trim()) return 'Name is required';
    if (COMP_TYPES.indexOf(c.type) < 0) return 'Type must be one of ' + COMP_TYPES.join(', ');
    if (CALC_TYPES.indexOf(c.calc) < 0) return 'Calculation must be one of ' + CALC_TYPES.join(', ');
    if ((c.calc === 'EXTERNAL') && c.type !== 'EARNING_VARIABLE') return 'Only variable earnings can come from an external module';
    if ((c.calc === 'MANUAL') && c.type !== 'EARNING_VARIABLE' && c.type !== 'DEDUCTION') return 'Manual amounts are only for variable earnings and deductions';
    if (c.calc === 'EXTERNAL' && !String(c.source || '').trim()) return 'Say which module the amount comes from (for example INCENTIVE_ENGINE)';
    if (c.calc === 'PERCENT') {
      var b = String(c.base || '').trim().toUpperCase();
      if (!b) return 'Choose the component this percentage is taken from';
      if (b === code) return 'A component cannot be a percentage of itself';
      var bc = (all || []).filter(function(x){ return x.code === b; })[0];
      if (!bc) return 'Base component ' + b + ' does not exist';
      if (bc.type.indexOf('EARNING') !== 0) return 'The base of a percentage must be an earning component';
    }
    return '';
  }

  // Turns the form lines into stored lines (snapshots of name/type so history never changes when a component is renamed).
  function normalizeLines(lines, comps){
    if (!lines || !lines.length) return { error:'Add at least one salary line' };
    var by = {}; (comps || []).forEach(function(c){ by[c.code] = c; });
    var seen = {}, out = [];
    for (var i = 0; i < lines.length; i++) {
      var l = lines[i] || {}, code = String(l.comp || '').trim().toUpperCase(), c = by[code];
      if (!c) return { error:'Unknown component ' + code };
      if (c.active === false) return { error:'Component ' + code + ' is switched off' };
      if (seen[code]) return { error:'Component ' + code + ' appears twice' };
      seen[code] = true;
      var calc = String(l.calc || c.calc).toUpperCase();
      if (CALC_TYPES.indexOf(calc) < 0) return { error:'Bad calculation on ' + code };
      if (calc === 'EXTERNAL' && c.type !== 'EARNING_VARIABLE') return { error:code + ': external amounts are only for variable earnings' };
      if (calc === 'MANUAL' && c.type !== 'EARNING_VARIABLE' && c.type !== 'DEDUCTION') return { error:code + ': manual amounts are only for variable earnings and deductions' };
      var line = { comp:code, name:c.name, type:c.type, calc:calc, amount:0, pct:0, base:'', source:'', payout:'MONTHLY' };
      if (calc === 'FIXED') {
        var a = Number(l.amount); if (isNaN(a) || a < 0) return { error:code + ': amount must be a number, zero or more' };
        line.amount = r2(a);
      } else if (calc === 'PERCENT') {
        var p = Number(l.pct); if (isNaN(p) || p < 0 || p > 1000) return { error:code + ': percentage must be between 0 and 1000' };
        line.pct = p; line.base = String(l.base || c.base || '').trim().toUpperCase();
        if (!line.base) return { error:code + ': choose the base component' };
      } else if (calc === 'EXTERNAL') {
        line.source = String(l.source || c.source || '').trim();
        if (!line.source) return { error:code + ': source module is missing' };
      }
      if (c.type === 'EARNING_VARIABLE') {
        var po = String(l.payout || 'MONTHLY').toUpperCase();
        if (PAYOUTS.indexOf(po) < 0) return { error:code + ': payout treatment must be one of ' + PAYOUTS.join(', ') };
        line.payout = po;
      }
      out.push(line);
    }
    try { compute(out); } catch (e) { return { error:String(e.message || e) }; }
    return { lines:out };
  }

  // Monthly figures. CTC = fixed gross + resolvable variable pay + employer contributions.
  // External / manual lines (incentives, advances) carry no amount here: they are filled in at payroll time.
  function compute(lines){
    var by = {}; lines.forEach(function(l){ by[l.comp] = l; });
    var memo = {}, stack = {};
    function amt(l){
      if (memo[l.comp] !== undefined) return memo[l.comp];
      var v = 0;
      if (l.calc === 'FIXED') v = num(l.amount);
      else if (l.calc === 'PERCENT') {
        if (stack[l.comp]) throw new Error('Percentages form a loop at ' + l.comp);
        var b = by[l.base]; if (!b) throw new Error(l.comp + ': base ' + l.base + ' is not in this salary');
        if (b.type.indexOf('EARNING') !== 0) throw new Error(l.comp + ': base must be an earning');
        if (b.calc !== 'FIXED' && b.calc !== 'PERCENT') throw new Error(l.comp + ': base ' + l.base + ' has no fixed amount');
        stack[l.comp] = true; v = amt(b) * num(l.pct) / 100; delete stack[l.comp];
      }
      memo[l.comp] = r2(v); return memo[l.comp];
    }
    var res = { lines:[], fixedGross:0, variable:0, deductions:0, employer:0, pending:[] };
    lines.forEach(function(l){
      var m = amt(l), row = { comp:l.comp, name:l.name, type:l.type, calc:l.calc, monthly:m, payout:l.payout, source:l.source };
      res.lines.push(row);
      if (l.calc === 'EXTERNAL' || l.calc === 'MANUAL') { res.pending.push(l.comp); return; }
      if (l.type === 'EARNING_FIXED') res.fixedGross += m;
      else if (l.type === 'EARNING_VARIABLE') res.variable += m;
      else if (l.type === 'DEDUCTION') res.deductions += m;
      else if (l.type === 'EMPLOYER') res.employer += m;
    });
    res.fixedGross = r2(res.fixedGross); res.variable = r2(res.variable); res.deductions = r2(res.deductions); res.employer = r2(res.employer);
    res.monthlyCTC = r2(res.fixedGross + res.variable + res.employer);
    res.annualCTC = r2(res.monthlyCTC * 12);
    res.takeHome = r2(res.fixedGross + res.variable - res.deductions);
    return res;
  }

  function validateEmployee(e, isNew){
    e = e || {};
    if (!String(e.empId || '').trim()) return 'Employee ID is required';
    if (!String(e.name || '').trim()) return 'Name is required';
    if (!String(e.designation || '').trim()) return 'Designation is required';
    if (isNew && !validDate(e.doj)) return 'Date of joining (yyyy-mm-dd) is required';
    if (!isNew && e.doj && !validDate(e.doj)) return 'Date of joining must be yyyy-mm-dd';
    if (e.mobile && !/^[+\d][\d\s-]{6,17}$/.test(String(e.mobile).trim())) return 'Mobile number looks wrong';
    if (e.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(e.email).trim())) return 'Email looks wrong';
    if (e.ifsc && !/^[A-Za-z]{4}0[A-Za-z0-9]{6}$/.test(String(e.ifsc).trim())) return 'IFSC must look like HDFC0001234';
    if (e.accountNo && !/^\d{6,20}$/.test(String(e.accountNo).trim())) return 'Account number must be 6-20 digits';
    return '';
  }
  function revisionError(approved, from){
    if (!validDate(from)) return 'Effective date (yyyy-mm-dd) is required';
    var latest = ''; approved.forEach(function(a){ if (a.from > latest) latest = a.from; });
    if (latest && from <= latest) return 'The new structure must start after the current one (which starts ' + latest + ')';
    return '';
  }
  function can(perms, p){ return perms === '*' || (perms || []).indexOf(p) >= 0; }
  function parsePerms(s){ return String(s || '').split(',').map(function(x){ return x.trim(); }).filter(Boolean); }
  function permError(list){ for (var i = 0; i < list.length; i++) if (PERMS.indexOf(list[i]) < 0) return 'Unknown permission ' + list[i]; return ''; }
  return { COMP_TYPES:COMP_TYPES, CALC_TYPES:CALC_TYPES, PAYOUTS:PAYOUTS, PERMS:PERMS, STATUSES:STATUSES, EVENTS:EVENTS,
    validateComponent:validateComponent, normalizeLines:normalizeLines, compute:compute, validateEmployee:validateEmployee,
    revisionError:revisionError, can:can, parsePerms:parsePerms, permError:permError, validDate:validDate, addDays:addDays, r2:r2 };
})();

// ── glue: sheets, auth, routes ──
function hrToday_(){ return Utilities.formatDate(new Date(),'Asia/Kolkata','yyyy-MM-dd'); }
function hrHash_(userId, pin){ return Utilities.base64Encode(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, 'kravins-hr|' + String(userId).toUpperCase() + '|' + pin)); }
function hrSS_(){
  var id = PropertiesService.getScriptProperties().getProperty('HR_SHEET_ID');
  return id ? SpreadsheetApp.openById(id) : null;
}

// Writes one row with the text-only columns forced to plain text FIRST, so phone numbers like +91 63... or IDs like 00123
// are never turned into formulas, numbers or dates by Google Sheets.
function hrPut_(sh, tab, line, row){
  (HR_TEXTCOLS[tab] || []).forEach(function(c){ sh.getRange(line, c).setNumberFormat('@'); });
  sh.getRange(line, 1, 1, row.length).setValues([row]);
}
function hrAppend_(ss, tab, row){ var sh = ss.getSheetByName(tab); hrPut_(sh, tab, sh.getLastRow() + 1, row); }
function hrNoSheet_(){ return { ok:false, error:'The HR sheet is not set up yet. Open Apps Script, choose setupHrSheet and press Run once.' }; }
function hrEnsureTabs_(ss){
  var created = [];
  Object.keys(HR_TABS).forEach(function(n){
    if (ss.getSheetByName(n)) return;
    var sh = ss.insertSheet(n); sh.getRange(1,1,1,HR_TABS[n].length).setValues([HR_TABS[n]]).setFontWeight('bold'); sh.setFrozenRows(1);
    (HR_TEXTCOLS[n] || []).forEach(function(c){ sh.getRange(1,c,Math.max(sh.getMaxRows(),2),1).setNumberFormat('@'); });
    created.push(n);
  });
  return created;
}
function hrRows_(ss, name){
  var sh = ss.getSheetByName(name); if (!sh || sh.getLastRow() < 2) return [];
  return sh.getRange(2,1,sh.getLastRow()-1,HR_TABS[name].length).getValues();
}
function hrAudit_(ss, action, actor, ref, before, after){
  hrAppend_(ss, 'HR_Audit', [new Date(), action, actor, ref || '', before ? JSON.stringify(before).slice(0,1500) : '', after ? JSON.stringify(after).slice(0,1500) : '']);
}

// Run ONCE from the Apps Script editor. Creates the separate restricted HR sheet and stores its ID privately.
function setupHrSheet(){
  var props = PropertiesService.getScriptProperties(), id = props.getProperty('HR_SHEET_ID'), ss;
  if (id) ss = SpreadsheetApp.openById(id);
  else { ss = SpreadsheetApp.create('Kravins HR (DEV) - restricted'); props.setProperty('HR_SHEET_ID', ss.getId()); }
  var created = hrEnsureTabs_(ss);
  var def = ss.getSheetByName('Sheet1'); if (def && ss.getSheets && ss.getSheets().length > 1) ss.deleteSheet(def);
  hrSeed_(ss);
  Logger.log('HR sheet ready: ' + ss.getUrl());
  Logger.log('New tabs: ' + (created.join(', ') || 'none (already set up)'));
  Logger.log('Keep this sheet private - share it only with the people who may see salaries.');
  return { ok:true, url:ss.getUrl(), created:created };
}
function hrSeed_(ss){
  function seed(name, rows){ if (hrRows_(ss, name).length) return; var sh = ss.getSheetByName(name); rows.forEach(function(r){ sh.appendRow(r); }); }
  seed('HR_Components', [
    ['BASIC','Basic Salary','EARNING_FIXED','FIXED','','','Yes',10,''], ['HRA','HRA','EARNING_FIXED','FIXED','','','Yes',20,''],
    ['CONV','Conveyance Allowance','EARNING_FIXED','FIXED','','','Yes',30,''], ['SPL','Special Allowance','EARNING_FIXED','FIXED','','','Yes',40,''],
    ['FIXALW','Fixed Monthly Allowance','EARNING_FIXED','FIXED','','','Yes',50,''], ['OTHALW','Other Allowances','EARNING_FIXED','FIXED','','','Yes',60,''],
    ['INCENT_M','Monthly Sales Incentive','EARNING_VARIABLE','EXTERNAL','','INCENTIVE_ENGINE','Yes',110,'Amount comes from the Incentive Engine'],
    ['INCENT_Q','Quarterly Incentive','EARNING_VARIABLE','EXTERNAL','','INCENTIVE_ENGINE','Yes',120,''],
    ['INCENT_A','Annual Incentive','EARNING_VARIABLE','EXTERNAL','','INCENTIVE_ENGINE','Yes',130,''],
    ['TARGET_INC','Target Achievement Incentive','EARNING_VARIABLE','EXTERNAL','','INCENTIVE_ENGINE','Yes',140,''],
    ['PERF_BONUS','Performance Bonus','EARNING_VARIABLE','MANUAL','','','Yes',150,'Approved manually each time'],
    ['OTH_VAR','Other Variable Pay','EARNING_VARIABLE','MANUAL','','','Yes',160,''],
    ['ADV_REC','Salary Advance Recovery','DEDUCTION','MANUAL','','','Yes',210,''], ['LOAN_REC','Loan Recovery','DEDUCTION','MANUAL','','','Yes',220,''],
    ['OTH_DED','Other Authorised Deductions','DEDUCTION','MANUAL','','','Yes',230,'']
  ]);
  var all = HrCore.PERMS.join(',');
  seed('HR_Roles', [
    ['HR_ACCOUNTS','HR and Accounts (one person)', all, 'Yes'],
    ['HR','HR', 'emp.view,emp.edit,bank.view,bank.edit,salary.view,salary.edit,comp.edit,list.edit,att.view,att.edit,leave.apply,leave.approve', 'Yes'],
    ['ACCOUNTS','Accounts', 'emp.view,bank.view,salary.view,att.view', 'Yes'],
    ['SENIOR','Senior Management', 'emp.view,salary.view,salary.approve,att.view', 'Yes']
  ]);
  seed('HR_Settings', [['SAL_MAKER_CHECKER','N','Y = the person who prepares a salary revision cannot approve it']]);
  seed('HR_Lists', [['DEPARTMENT','Sales','Yes'],['DEPARTMENT','Accounts','Yes'],['DEPARTMENT','HR','Yes'],['DEPARTMENT','Operations','Yes'],
    ['CATEGORY','Permanent','Yes'],['CATEGORY','Probation','Yes'],['CATEGORY','Contract','Yes'],['CATEGORY','Part-time','Yes']]);
}

function hrSetting_(ss, key, dflt){
  var r = hrRows_(ss, 'HR_Settings').filter(function(x){ return String(x[0]) === key; })[0];
  return r ? String(r[1]) : dflt;
}
function hrRoleMap_(ss){
  var m = {}; hrRows_(ss, 'HR_Roles').forEach(function(r){ if (r[0]) m[String(r[0])] = { code:String(r[0]), name:String(r[1]), perms:HrCore.parsePerms(r[2]), active:String(r[3]).toLowerCase() !== 'no' }; });
  return m;
}
// userId blank -> admin PIN (all permissions). userId given -> an HR user with the permissions of their role.
function hrAuth_(ss, b){
  var uid = String(b.userId || '').trim(), pin = String(b.pin || '').trim();
  if (!uid) {
    if (!incAdminOk_(pin)) return { ok:false, error:'Incorrect admin PIN' };
    return { ok:true, isAdmin:true, perms:'*', actor:'Admin', userId:'', empId:'' };
  }
  var u = hrRows_(ss, 'HR_Users').filter(function(r){ return String(r[0]).toUpperCase() === uid.toUpperCase(); })[0];
  if (!u || String(u[4]).toLowerCase() === 'no' || String(u[3]) !== hrHash_(u[0], pin)) return { ok:false, error:'Incorrect user ID or PIN' };
  var role = hrRoleMap_(ss)[String(u[2])];
  if (!role || !role.active) return { ok:false, error:'Your role is switched off' };
  return { ok:true, isAdmin:false, perms:role.perms, actor:String(u[1] || u[0]), userId:String(u[0]), empId:String(u[5] || ''), role:role.code };
}
function hrNeed_(a, perm){ return HrCore.can(a.perms, perm) ? null : { ok:false, error:'Your role does not allow this (' + perm + ')' }; }
function hrGate_(b, perm, adminOnly){
  var ss = hrSS_(); if (!ss) return { fail:hrNoSheet_() };
  var a = hrAuth_(ss, b); if (!a.ok) return { fail:a };
  if (adminOnly && !a.isAdmin) return { fail:{ ok:false, error:'Only the admin PIN can do this' } };
  if (perm) { var n = hrNeed_(a, perm); if (n) return { fail:n }; }
  return { ss:ss, a:a };
}

function hrLogin(b){
  var ss = hrSS_(); if (!ss) return hrNoSheet_();
  var a = hrAuth_(ss, b); if (!a.ok) return a;
  return { ok:true, actor:a.actor, isAdmin:a.isAdmin, perms:a.perms === '*' ? HrCore.PERMS.concat(['users.manage']) : a.perms, role:a.role || 'ADMIN', version:HR_VERSION };
}

function hrEmpOut_(r, canBank){
  var o = { empId:String(r[0]), name:String(r[1]), designation:String(r[2]), department:String(r[3]), category:String(r[4]), doj:orgD_(r[5]), status:String(r[6]),
    mobile:String(r[7]), email:String(r[8]), address:String(r[9]), city:String(r[10]), state:String(r[11]), baseLocation:String(r[12]), territory:String(r[13]),
    attPolicy:String(r[14]), leavePolicy:String(r[15]), tadaPolicy:String(r[16]), incentiveMap:String(r[17]) };
  if (canBank) { o.bankName = String(r[18]); o.accountNo = String(r[19]); o.ifsc = String(r[20]); o.accountHolder = String(r[21]); }
  return o;
}
function hrSalOut_(r){
  var lines = []; try { lines = JSON.parse(String(r[5] || '[]')); } catch (e) {}
  return { assignId:String(r[0]), empId:String(r[1]), templateId:String(r[2]), from:orgD_(r[3]), to:orgD_(r[4]), lines:lines, status:String(r[6]), reason:String(r[7]),
    monthlyGross:Number(r[8]), monthlyCTC:Number(r[9]), annualCTC:Number(r[10]), employer:Number(r[11]), deductions:Number(r[12]), takeHome:Number(r[13]),
    createdBy:String(r[14]), createdAt:String(r[15]), decidedBy:String(r[16]), decidedAt:String(r[17]), decisionNote:String(r[18]) };
}
function hrComps_(ss){
  return hrRows_(ss, 'HR_Components').filter(function(r){ return r[0]; }).map(function(r){
    return { code:String(r[0]), name:String(r[1]), type:String(r[2]), calc:String(r[3]), base:String(r[4]||''), source:String(r[5]||''), active:String(r[6]).toLowerCase() !== 'no', sort:Number(r[7])||0, notes:String(r[8]||'') }; })
    .sort(function(a,b){ return a.sort - b.sort; });
}
function hrManagers_(){
  // read-only view of the reporting line kept in the Structure tab (not copied)
  var out = {}; try {
    var ss = SpreadsheetApp.openById(SHEET_ID); if (!ss.getSheetByName('Org_Entities')) return out;
    var org = orgLoad_(ss), today = hrToday_(), names = {};
    org.rows.forEach(function(e){ if (e.active && e.from <= today && (!e.to || e.to >= today)) names[e.entityId] = e.name; });
    org.rows.forEach(function(e){ if (e.active && e.from <= today && (!e.to || e.to >= today)) out[e.entityId] = { manager:names[e.parentId] || '', managerId:e.parentId || '', level:e.levelCode }; });
  } catch (err) {}
  return out;
}
function hrDesignations_(){
  var out = []; try {
    var ss = SpreadsheetApp.openById(SHEET_ID); if (!ss.getSheetByName('Org_Levels')) return out;
    orgLoad_(ss).levels.forEach(function(l){ if (l.active && l.track === 'SALES') out.push(l.name); });
  } catch (err) {}
  return out;
}

function hrState(b){
  var g = hrGate_(b, 'emp.view'); if (g.fail) return g.fail;
  var ss = g.ss, a = g.a, canBank = HrCore.can(a.perms, 'bank.view'), canSal = HrCore.can(a.perms, 'salary.view'), mg = hrManagers_();
  var emps = hrRows_(ss, 'HR_Employees').filter(function(r){ return r[0]; }).map(function(r){ var o = hrEmpOut_(r, canBank); var m = mg[o.empId]; o.manager = m ? m.manager : ''; return o; });
  var lists = {}; hrRows_(ss, 'HR_Lists').forEach(function(r){ if (String(r[2]).toLowerCase() === 'no') return; (lists[r[0]] = lists[r[0]] || []).push(String(r[1])); });
  var des = hrDesignations_(); emps.forEach(function(e){ if (e.designation && des.indexOf(e.designation) < 0) des.push(e.designation); });
  (lists.DESIGNATION || []).forEach(function(d){ if (des.indexOf(d) < 0) des.push(d); }); lists.DESIGNATION = des;
  var res = { ok:true, version:HR_VERSION, employees:emps, lists:lists, components:hrComps_(ss), settings:{ SAL_MAKER_CHECKER:hrSetting_(ss,'SAL_MAKER_CHECKER','N') }, permsCatalogue:HrCore.PERMS };
  if (canSal) {
    res.templates = hrRows_(ss, 'HR_Templates').filter(function(r){ return r[0]; }).map(function(r){ var l = []; try { l = JSON.parse(String(r[3]||'[]')); } catch (e) {}
      return { templateId:String(r[0]), name:String(r[1]), appliesTo:String(r[2]), lines:l, active:String(r[4]).toLowerCase() !== 'no', version:Number(r[5])||1 }; });
    res.salary = hrRows_(ss, 'HR_Salary').filter(function(r){ return r[0]; }).map(function(r){ var s = hrSalOut_(r); return { assignId:s.assignId, empId:s.empId, from:s.from, to:s.to, status:s.status, monthlyGross:s.monthlyGross, monthlyCTC:s.monthlyCTC, annualCTC:s.annualCTC, takeHome:s.takeHome, createdBy:s.createdBy }; });
  }
  if (a.isAdmin) {
    res.roles = Object.keys(hrRoleMap_(ss)).map(function(k){ var r = hrRoleMap_(ss)[k]; return { code:r.code, name:r.name, permissions:r.perms.join(','), active:r.active }; });
    res.users = hrRows_(ss, 'HR_Users').filter(function(r){ return r[0]; }).map(function(r){ return { userId:String(r[0]), name:String(r[1]), roleCode:String(r[2]), active:String(r[4]).toLowerCase() !== 'no', empId:String(r[5]||'') }; });
  }
  return res;
}

// Brings people already in the Structure tab (sales track) into the HR master. Adds only; never overwrites.
function hrSyncEmployees(b){
  return lockedRun_(function(){
    var g = hrGate_(b, 'emp.edit'); if (g.fail) return g.fail;
    var ss = g.ss, a = g.a, main = SpreadsheetApp.openById(SHEET_ID);
    if (!main.getSheetByName('Org_Entities')) return { ok:false, error:'The Structure tab has no people yet' };
    var org = orgLoad_(main), today = hrToday_(), track = {}; org.levels.forEach(function(l){ track[l.code] = l; });
    var have = {}; hrRows_(ss, 'HR_Employees').forEach(function(r){ have[String(r[0])] = true; });
    var sm = {}; var sh = main.getSheetByName('Master_Salesmen');
    if (sh && sh.getLastRow() > 1) sh.getRange(2,1,sh.getLastRow()-1,Math.max(sh.getLastColumn(),15)).getValues().forEach(function(r){ sm[String(r[0])] = r; });
    var sheet = ss.getSheetByName('HR_Employees'), added = [], seen = {};
    org.rows.forEach(function(e){
      if (!e.active || e.from > today || (e.to && e.to < today) || seen[e.entityId]) return;
      var lv = track[e.levelCode]; if (!lv || lv.track !== 'SALES') return;
      seen[e.entityId] = true; if (have[e.entityId]) return;
      var m = sm[e.entityId] || [];   // same column order the app itself uses in getSalesmen(): 2 phone, 3 territory, 7 active, 12 address, 13 city, 14 state
      hrAppend_(ss, 'HR_Employees', [e.entityId, e.name, lv.name, 'Sales', '', '', String(m[7]).toLowerCase() === 'no' ? 'Exited' : 'Active', m[2] || '', '', m[12] || '', m[13] || '', m[14] || '', '', m[3] || '', '', '', '', '', '', '', '', '', a.actor, new Date()]);
      hrAppend_(ss, 'HR_EmpHistory', [new Date(), e.entityId, 'JOIN', '', '', JSON.stringify({ source:'Structure tab' }), 'Imported - joining date still to be entered', a.actor]);
      added.push(e.entityId);
    });
    hrAudit_(ss, 'EMP_SYNC', a.actor, added.join(','), null, { added:added.length });
    return { ok:true, added:added, message:added.length + ' employee(s) added; existing ones were not touched' };
  });
}

function hrFindRow_(ss, tab, col, val){
  var sh = ss.getSheetByName(tab), rows = hrRows_(ss, tab);
  for (var i = 0; i < rows.length; i++) if (String(rows[i][col]) === String(val)) return { line:i + 2, row:rows[i], sh:sh };
  return null;
}
function hrSaveEmployee(b){
  return lockedRun_(function(){
    var g = hrGate_(b, 'emp.edit'); if (g.fail) return g.fail;
    var ss = g.ss, a = g.a, e = b.employee || {}, id = String(e.empId || '').trim();
    var hit = id ? hrFindRow_(ss, 'HR_Employees', 0, id) : null, isNew = !hit;
    var err = HrCore.validateEmployee(e, isNew); if (err) return { ok:false, error:err };
    var bankKeys = ['bankName','accountNo','ifsc','accountHolder'];
    var wantsBank = bankKeys.some(function(k){ return e[k] !== undefined && e[k] !== null && String(e[k]) !== ''; });
    if (wantsBank) { var n = hrNeed_(a, 'bank.edit'); if (n) return n; }
    var row;
    if (isNew) {
      row = [id, e.name, e.designation, e.department||'', e.category||'', e.doj, 'Active', e.mobile||'', e.email||'', e.address||'', e.city||'', e.state||'', e.baseLocation||'', e.territory||'',
        e.attPolicy||'', e.leavePolicy||'', e.tadaPolicy||'', e.incentiveMap||'', e.bankName||'', e.accountNo||'', String(e.ifsc||'').toUpperCase(), e.accountHolder||'', a.actor, new Date()];
      hrAppend_(ss, 'HR_Employees', row);
      hrAppend_(ss, 'HR_EmpHistory', [new Date(), id, 'JOIN', e.doj, '', JSON.stringify({ designation:e.designation, territory:e.territory||'' }), 'New employee', a.actor]);
      hrAudit_(ss, 'EMP_NEW', a.actor, id, null, { name:e.name, designation:e.designation });
      return { ok:true, message:'Employee ' + id + ' created' };
    }
    var cur = hit.row;
    // designation, territory and status change only through a dated lifecycle event so history is kept
    if (String(e.designation) !== String(cur[2])) return { ok:false, error:'Change the designation with a Promotion or Designation change event, so the history is kept' };
    if (e.territory !== undefined && String(e.territory) !== String(cur[13])) return { ok:false, error:'Change the territory with a Territory change event, so the history is kept' };
    var before = hrEmpOut_(cur, true);
    var nr = cur.slice();
    nr[1] = e.name; nr[3] = e.department||''; nr[4] = e.category||''; if (e.doj) nr[5] = e.doj; nr[7] = e.mobile||''; nr[8] = e.email||''; nr[9] = e.address||''; nr[10] = e.city||''; nr[11] = e.state||'';
    nr[12] = e.baseLocation||''; nr[14] = e.attPolicy||''; nr[15] = e.leavePolicy||''; nr[16] = e.tadaPolicy||''; nr[17] = e.incentiveMap||'';
    if (HrCore.can(a.perms, 'bank.edit')) { nr[18] = e.bankName||''; nr[19] = e.accountNo||''; nr[20] = String(e.ifsc||'').toUpperCase(); nr[21] = e.accountHolder||''; }
    nr[22] = a.actor; nr[23] = new Date();
    hrPut_(hit.sh, 'HR_Employees', hit.line, nr);
    var after = hrEmpOut_(nr, true); ['bankName','accountNo','ifsc','accountHolder'].forEach(function(k){ delete before[k]; delete after[k]; });
    hrAudit_(ss, 'EMP_EDIT', a.actor, id, before, after);
    return { ok:true, message:'Employee ' + id + ' saved' };
  });
}

function hrEmpEvent(b){
  return lockedRun_(function(){
    var g = hrGate_(b, 'emp.edit'); if (g.fail) return g.fail;
    var ss = g.ss, a = g.a, id = String(b.empId || '').trim(), ev = String(b.event || '').toUpperCase(), eff = String(b.effectiveDate || ''), val = String(b.newValue || '').trim(), note = String(b.note || '').trim();
    var hit = hrFindRow_(ss, 'HR_Employees', 0, id); if (!hit) return { ok:false, error:'No such employee' };
    if (HrCore.EVENTS.indexOf(ev) < 0) return { ok:false, error:'Unknown event' };
    if (!HrCore.validDate(eff)) return { ok:false, error:'Effective date (yyyy-mm-dd) is required' };
    var today = hrToday_(), cur = hit.row, nr = cur.slice(), status = String(cur[6]), before = '', after = '';
    if (ev !== 'RESIGN' && ev !== 'MANAGER_CHANGE' && eff > today) return { ok:false, error:'This change must be entered with today\'s date or earlier' };
    if (['DESIGNATION_CHANGE','PROMOTION','TERRITORY_CHANGE','TRANSFER','MANAGER_CHANGE'].indexOf(ev) >= 0 && !val) return { ok:false, error:'Enter the new value' };
    if (ev === 'DESIGNATION_CHANGE' || ev === 'PROMOTION') { before = cur[2]; nr[2] = val; after = val; }
    else if (ev === 'TERRITORY_CHANGE') { before = cur[13]; nr[13] = val; after = val; }
    else if (ev === 'TRANSFER') { before = cur[12]; nr[12] = val; after = val; }
    else if (ev === 'MANAGER_CHANGE') { after = val; note = (note ? note + ' | ' : '') + 'Reporting line itself is edited in the Structure tab'; }
    else if (ev === 'RESIGN') { if (status !== 'Active') return { ok:false, error:'Only an active employee can resign' }; before = status; nr[6] = eff > today ? 'Notice' : 'Resigned'; after = nr[6]; }
    else if (ev === 'TERMINATE') { if (status === 'Terminated' || status === 'Exited') return { ok:false, error:'Employee has already left' }; before = status; nr[6] = 'Terminated'; after = 'Terminated'; }
    else if (ev === 'EXIT') { if (['Notice','Resigned','Terminated'].indexOf(status) < 0) return { ok:false, error:'Record a resignation or termination before the exit' }; before = status; nr[6] = 'Exited'; after = 'Exited'; }
    else if (ev === 'REJOIN') { if (['Resigned','Terminated','Exited'].indexOf(status) < 0) return { ok:false, error:'Only an employee who has left can rejoin' }; before = status; nr[6] = 'Active'; after = 'Active'; }
    else if (ev === 'JOIN') return { ok:false, error:'Joining is recorded when the employee is created' };
    nr[22] = a.actor; nr[23] = new Date();
    hrPut_(hit.sh, 'HR_Employees', hit.line, nr);
    hrAppend_(ss, 'HR_EmpHistory', [new Date(), id, ev, eff, String(before), String(after), note, a.actor]);
    hrAudit_(ss, 'EMP_EVENT', a.actor, id, { event:ev, before:before }, { after:after, effective:eff });
    return { ok:true, message:ev + ' recorded for ' + id };
  });
}
function hrEmpHistory(b){
  var g = hrGate_(b, 'emp.view'); if (g.fail) return g.fail;
  var id = String(b.empId || '');
  return { ok:true, history:hrRows_(g.ss, 'HR_EmpHistory').filter(function(r){ return String(r[1]) === id; }).map(function(r){
    return { at:String(r[0]), event:String(r[2]), effective:orgD_(r[3]), before:String(r[4]), after:String(r[5]), note:String(r[6]), by:String(r[7]) }; }) };
}

function hrSaveComponent(b){
  return lockedRun_(function(){
    var g = hrGate_(b, 'comp.edit'); if (g.fail) return g.fail;
    var ss = g.ss, a = g.a, c = b.component || {}; c.code = String(c.code || '').trim().toUpperCase();
    var all = hrComps_(ss), cur = all.filter(function(x){ return x.code === c.code; })[0];
    var err = HrCore.validateComponent(c, all); if (err) return { ok:false, error:err };
    if (cur && cur.type !== c.type) return { ok:false, error:'The type of an existing component cannot be changed - add a new component instead' };
    var row = [c.code, c.name, c.type, c.calc, String(c.base||'').toUpperCase(), c.source||'', c.active === false ? 'No' : 'Yes', Number(c.sort)||0, c.notes||''];
    if (cur) { var hit = hrFindRow_(ss, 'HR_Components', 0, c.code); hit.sh.getRange(hit.line, 1, 1, row.length).setValues([row]); }
    else hrAppend_(ss, 'HR_Components', row);
    hrAudit_(ss, cur ? 'COMP_EDIT' : 'COMP_NEW', a.actor, c.code, cur || null, c);
    return { ok:true, message:'Component ' + c.code + ' saved. Existing salary structures keep their old wording until revised.' };
  });
}
function hrSaveTemplate(b){
  return lockedRun_(function(){
    var g = hrGate_(b, 'comp.edit'); if (g.fail) return g.fail;
    var ss = g.ss, a = g.a, t = b.template || {};
    if (!String(t.name || '').trim()) return { ok:false, error:'Template name is required' };
    var n = HrCore.normalizeLines(t.lines, hrComps_(ss)); if (n.error) return { ok:false, error:n.error };
    var id = String(t.templateId || '').trim(), hit = id ? hrFindRow_(ss, 'HR_Templates', 0, id) : null, ver = 1;
    if (id && !hit) return { ok:false, error:'No such template' };
    if (!id) { var mx = 0; hrRows_(ss, 'HR_Templates').forEach(function(r){ var m = String(r[0]).match(/^TPL(\d+)$/); if (m) mx = Math.max(mx, Number(m[1])); }); id = 'TPL' + ('000' + (mx + 1)).slice(-3); }
    var row = [id, t.name, t.appliesTo||'', JSON.stringify(n.lines), t.active === false ? 'No' : 'Yes', 1, a.actor, new Date()];
    if (hit) { ver = (Number(hit.row[5]) || 1) + 1; row[5] = ver; hrPut_(hit.sh, 'HR_Templates', hit.line, row); } else hrAppend_(ss, 'HR_Templates', row);
    hrAudit_(ss, hit ? 'TPL_EDIT' : 'TPL_NEW', a.actor, id, hit ? { version:ver - 1 } : null, { name:t.name, lines:n.lines.length });
    return { ok:true, templateId:id, message:'Template ' + id + ' saved (version ' + ver + '). People already on it are not changed.' };
  });
}
function hrSaveList(b){
  return lockedRun_(function(){
    var g = hrGate_(b, 'list.edit'); if (g.fail) return g.fail;
    var kind = String(b.kind || '').toUpperCase(), val = String(b.value || '').trim();
    if (['DESIGNATION','DEPARTMENT','CATEGORY'].indexOf(kind) < 0) return { ok:false, error:'Unknown list' };
    if (!val) return { ok:false, error:'Enter a value' };
    var sh = g.ss.getSheetByName('HR_Lists'), rows = hrRows_(g.ss, 'HR_Lists'), line = 0;
    rows.forEach(function(r, i){ if (String(r[0]) === kind && String(r[1]).toLowerCase() === val.toLowerCase()) line = i + 2; });
    var active = b.active === false ? 'No' : 'Yes';
    if (line) sh.getRange(line, 3).setValue(active); else sh.appendRow([kind, val, active]);
    hrAudit_(g.ss, 'LIST', g.a.actor, kind, null, { value:val, active:active });
    return { ok:true, message:val + ' saved in ' + kind.toLowerCase() };
  });
}

function hrSaveSalary(b){
  return lockedRun_(function(){
    var g = hrGate_(b, 'salary.edit'); if (g.fail) return g.fail;
    var ss = g.ss, a = g.a, id = String(b.empId || '').trim(), emp = hrFindRow_(ss, 'HR_Employees', 0, id);
    if (!emp) return { ok:false, error:'No such employee' };
    if (['Active','Notice'].indexOf(String(emp.row[6])) < 0) return { ok:false, error:'This employee has left - salary cannot be changed' };
    var all = hrRows_(ss, 'HR_Salary').filter(function(r){ return String(r[1]) === id; }).map(hrSalOut_);
    if (all.some(function(s){ return s.status === 'PENDING'; })) return { ok:false, error:'A revision for this employee is waiting for approval - decide it first' };
    var err = HrCore.revisionError(all.filter(function(s){ return s.status === 'APPROVED'; }), String(b.effectiveFrom || '')); if (err) return { ok:false, error:err };
    var dojm = orgD_(emp.row[5]); if (dojm && String(b.effectiveFrom) < dojm) return { ok:false, error:'The structure cannot start before the date of joining (' + dojm + ')' };
    var n = HrCore.normalizeLines(b.lines, hrComps_(ss)); if (n.error) return { ok:false, error:n.error };
    var hasApproved = all.some(function(s){ return s.status === 'APPROVED'; });
    if (!hasApproved && !String(b.reason || '').trim()) b.reason = 'Initial salary structure';
    if (hasApproved && !String(b.reason || '').trim()) return { ok:false, error:'Give the reason for this revision' };
    var tid = String(b.templateId || '').trim();
    if (tid && !hrFindRow_(ss, 'HR_Templates', 0, tid)) return { ok:false, error:'No such template' };
    var mx = 0; hrRows_(ss, 'HR_Salary').forEach(function(r){ var m = String(r[0]).match(/^SAL(\d+)$/); if (m) mx = Math.max(mx, Number(m[1])); });
    var aid = 'SAL' + ('0000' + (mx + 1)).slice(-4), c = HrCore.compute(n.lines);
    hrAppend_(ss, 'HR_Salary', [aid, id, tid, b.effectiveFrom, '', JSON.stringify(n.lines), 'PENDING', String(b.reason).trim(), c.fixedGross, c.monthlyCTC, c.annualCTC, c.employer, c.deductions, c.takeHome, a.actor, new Date(), '', '', '']);
    hrAudit_(ss, 'SAL_NEW', a.actor, aid, null, { emp:id, from:b.effectiveFrom, gross:c.fixedGross, ctc:c.monthlyCTC });
    return { ok:true, assignId:aid, totals:c, message:'Salary structure ' + aid + ' saved and waiting for approval' };
  });
}
function hrSalaryDecide(b){
  return lockedRun_(function(){
    var g = hrGate_(b, 'salary.approve'); if (g.fail) return g.fail;
    var ss = g.ss, a = g.a, hit = hrFindRow_(ss, 'HR_Salary', 0, b.assignId); if (!hit) return { ok:false, error:'No such salary structure' };
    var s = hrSalOut_(hit.row), d = String(b.decision || ''), note = String(b.note || '').trim();
    if (s.status !== 'PENDING') return { ok:false, error:'This one is already ' + s.status };
    if (a.empId && a.empId === s.empId) return { ok:false, error:'You cannot approve your own salary' };
    if (hrSetting_(ss, 'SAL_MAKER_CHECKER', 'N') === 'Y' && String(s.createdBy).toLowerCase() === String(a.actor).toLowerCase()) return { ok:false, error:'A different person must approve (maker-checker is on)' };
    if (d !== 'approve' && d !== 'reject') return { ok:false, error:'Choose approve or reject' };
    if (d === 'reject' && !note) return { ok:false, error:'Give a reason for rejecting' };
    if (d === 'approve') {
      var rev = HrCore.revisionError(hrRows_(ss, 'HR_Salary').filter(function(r){ return String(r[1]) === s.empId && String(r[6]) === 'APPROVED'; }).map(hrSalOut_), s.from);
      if (rev) return { ok:false, error:rev };
      hrRows_(ss, 'HR_Salary').forEach(function(r, i){ if (String(r[1]) === s.empId && String(r[6]) === 'APPROVED' && !orgD_(r[4])) hit.sh.getRange(i + 2, 5).setValue(HrCore.addDays(s.from, -1)); });
    }
    hit.sh.getRange(hit.line, 7).setValue(d === 'approve' ? 'APPROVED' : 'REJECTED');
    hit.sh.getRange(hit.line, 17, 1, 3).setValues([[a.actor, new Date(), note]]);
    hrAudit_(ss, d === 'approve' ? 'SAL_APPROVE' : 'SAL_REJECT', a.actor, s.assignId, { emp:s.empId }, { note:note });
    return { ok:true, message:'Salary structure ' + s.assignId + (d === 'approve' ? ' approved' : ' rejected') };
  });
}
function hrSalaryOf(b){
  var g = hrGate_(b, 'salary.view'); if (g.fail) return g.fail;
  var id = String(b.empId || ''), rows = hrRows_(g.ss, 'HR_Salary').filter(function(r){ return String(r[1]) === id; }).map(hrSalOut_), today = hrToday_();
  rows.forEach(function(s){ s.current = s.status === 'APPROVED' && s.from <= today && (!s.to || s.to >= today); s.totals = HrCore.compute(s.lines); });
  hrAudit_(g.ss, 'SAL_VIEW', g.a.actor, id, null, null);
  return { ok:true, salary:rows };
}
function hrExportLog(b){
  var g = hrGate_(b, 'emp.view'); if (g.fail) return g.fail;
  hrAudit_(g.ss, 'EXPORT', g.a.actor, String(b.what || '').slice(0, 60), null, { rows:Number(b.rows) || 0 });
  return { ok:true };
}

// ── admin-only: roles, users, settings, audit ──
function hrSaveRole(b){
  return lockedRun_(function(){
    var g = hrGate_(b, null, true); if (g.fail) return g.fail;
    var r = b.role || {}, code = String(r.code || '').trim().toUpperCase();
    if (!/^[A-Z][A-Z0-9_]{1,19}$/.test(code)) return { ok:false, error:'Role code must be 2-20 capital letters, digits or _' };
    if (!String(r.name || '').trim()) return { ok:false, error:'Role name is required' };
    var perms = HrCore.parsePerms(r.permissions), pe = HrCore.permError(perms); if (pe) return { ok:false, error:pe };
    var hit = hrFindRow_(g.ss, 'HR_Roles', 0, code), row = [code, r.name, perms.join(','), r.active === false ? 'No' : 'Yes'];
    if (hit) hit.sh.getRange(hit.line, 1, 1, 4).setValues([row]); else hrAppend_(g.ss, 'HR_Roles', row);
    hrAudit_(g.ss, hit ? 'ROLE_EDIT' : 'ROLE_NEW', g.a.actor, code, hit ? { perms:hit.row[2] } : null, { perms:perms.join(',') });
    return { ok:true, message:'Role ' + code + ' saved' };
  });
}
function hrSaveUser(b){
  return lockedRun_(function(){
    var g = hrGate_(b, null, true); if (g.fail) return g.fail;
    var u = b.user || {}, uid = String(u.userId || '').trim().toUpperCase(), pin = String(u.pin || '').trim();
    if (!/^[A-Z][A-Z0-9_]{1,19}$/.test(uid)) return { ok:false, error:'User ID must be 2-20 capital letters, digits or _' };
    if (!String(u.name || '').trim()) return { ok:false, error:'Name is required' };
    if (!hrRoleMap_(g.ss)[String(u.roleCode)]) return { ok:false, error:'Choose an existing role' };
    var hit = hrFindRow_(g.ss, 'HR_Users', 0, uid);
    if (!hit && !/^\d{4,8}$/.test(pin)) return { ok:false, error:'Give a PIN of 4 to 8 digits' };
    if (pin && !/^\d{4,8}$/.test(pin)) return { ok:false, error:'PIN must be 4 to 8 digits' };
    var row = [uid, u.name, u.roleCode, pin ? hrHash_(uid, pin) : hit.row[3], u.active === false ? 'No' : 'Yes', u.empId || '', g.a.actor, new Date()];
    if (hit) hrPut_(hit.sh, 'HR_Users', hit.line, row); else hrAppend_(g.ss, 'HR_Users', row);
    hrAudit_(g.ss, hit ? 'USER_EDIT' : 'USER_NEW', g.a.actor, uid, hit ? { role:hit.row[2] } : null, { role:u.roleCode, pinChanged:!!pin });
    return { ok:true, message:'User ' + uid + ' saved' + (pin ? ' (PIN set)' : '') };
  });
}
function hrSetSetting(b){
  return lockedRun_(function(){
    var g = hrGate_(b, null, true); if (g.fail) return g.fail;
    var key = String(b.key || ''); if (['SAL_MAKER_CHECKER'].indexOf(key) < 0) return { ok:false, error:'Unknown setting' };
    var val = String(b.value || '').toUpperCase() === 'Y' ? 'Y' : 'N', hit = hrFindRow_(g.ss, 'HR_Settings', 0, key);
    if (hit) hit.sh.getRange(hit.line, 2).setValue(val); else hrAppend_(g.ss, 'HR_Settings', [key, val, '']);
    hrAudit_(g.ss, 'SETTING', g.a.actor, key, hit ? { value:hit.row[1] } : null, { value:val });
    return { ok:true, message:key + ' = ' + val };
  });
}
function hrAuditList(b){
  var g = hrGate_(b, null, true); if (g.fail) return g.fail;
  var rows = hrRows_(g.ss, 'HR_Audit'); rows = rows.slice(Math.max(0, rows.length - 200)).reverse();
  return { ok:true, audit:rows.map(function(r){ return { at:String(r[0]), action:String(r[1]), actor:String(r[2]), ref:String(r[3]), before:String(r[4]), after:String(r[5]) }; }) };
}
