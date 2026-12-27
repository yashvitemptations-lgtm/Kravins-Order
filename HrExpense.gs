// ═══════════════════════════════════════════════════════════════════════════
// KRAVINS TA/DA - EMPLOYEE EXPENSE CLAIMS  (DEV)  - Phase 5
// Daily entries -> one monthly claim -> reporting manager -> Accounts verifies -> paid separately or as its own
// "Reimbursement" line in payroll (never salary income, never paid twice). Every rate, limit, category, city class,
// policy and rule is DATA in the HR sheet - changing one never needs a software change.
// ═══════════════════════════════════════════════════════════════════════════
var HR_EXP_VERSION = '2026.12.27-exp1';

// ── pure rules ──
var ExpCore = (function(){
  function num(x){ var n = Number(x); return isNaN(n) ? 0 : n; }
  function r2(x){ return Math.round(num(x) * 100) / 100; }
  var KINDS = ['DA', 'KM', 'ACTUAL', 'FIXED', 'OTHER'];
  var MODES = ['BANK', 'UPI', 'CASH', 'CHEQUE'];
  var FLOW = {
    submit:     { from:['DRAFT', 'RETURNED'],                 to:'SUBMITTED' },
    withdraw:   { from:['SUBMITTED'],                         to:'RETURNED' },
    mgrApprove: { from:['SUBMITTED'],                         to:'MGR_APPROVED', perm:'exp.approve' },
    mgrReturn:  { from:['SUBMITTED'],                         to:'RETURNED', needNote:true, perm:'exp.approve' },
    mgrReject:  { from:['SUBMITTED'],                         to:'REJECTED', needNote:true, perm:'exp.approve' },
    verify:     { from:['MGR_APPROVED'],                      to:'VERIFIED', perm:'exp.verify' },
    accReturn:  { from:['MGR_APPROVED', 'VERIFIED'],          to:'RETURNED', needNote:true, perm:'exp.verify' },
    accReject:  { from:['MGR_APPROVED', 'VERIFIED'],          to:'REJECTED', needNote:true, perm:'exp.verify' },
    pay:        { from:['VERIFIED'],                          to:'PAID', perm:'exp.verify' }
  };
  function step(status, act){
    var f = FLOW[act]; if (!f) return { error:'Unknown step' };
    if (f.from.indexOf(status) < 0) return { error:'Cannot ' + act + ' a claim that is ' + status };
    return { to:f.to, perm:f.perm || '', needNote:!!f.needNote };
  }
  function validMonth(m){ return /^\d{4}-(0[1-9]|1[0-2])$/.test(String(m || '')); }
  // which policy applies: one naming the employee, else one naming the designation, else the "*" one
  function pickPolicy(policies, emp){
    var act = policies.filter(function(p){ return p.active; }), id = String(emp.empId || '').toLowerCase(), des = String(emp.designation || '').trim().toLowerCase();
    function has(list, v){ return list.some(function(x){ return String(x).trim().toLowerCase() === v; }); }
    var a = act.filter(function(p){ return has(p.employees || [], id); })[0]; if (a) return a;
    a = act.filter(function(p){ return des && has(p.designations || [], des); })[0]; if (a) return a;
    return act.filter(function(p){ return has(p.designations || [], '*'); })[0] || null;
  }
  function validRules(r){
    if (!r || typeof r !== 'object' || Array.isArray(r)) return 'Rules must be a set of rates';
    var bad = '';
    function map(name, v, nested){
      if (v === undefined) return; if (!v || typeof v !== 'object' || Array.isArray(v)) { bad = bad || (name + ' must be a list of name: amount'); return; }
      Object.keys(v).forEach(function(k){
        var x = v[k];
        if (nested && x && typeof x === 'object' && !Array.isArray(x)) Object.keys(x).forEach(function(c){ if (!(num(x[c]) >= 0) || isNaN(Number(x[c]))) bad = bad || (name + ' ' + k + ' ' + c + ' must be a number'); });
        else if (isNaN(Number(x)) || num(x) < 0) bad = bad || (name + ' ' + k + ' must be a number');
      });
    }
    map('da', r.da, false); map('km', r.km, false); map('limits', r.limits, true); map('fixed', r.fixed, false);
    if (r.maxKmDay !== undefined && (isNaN(Number(r.maxKmDay)) || num(r.maxKmDay) <= 0)) bad = bad || 'maxKmDay must be a number above zero';
    return bad;
  }
  function limitFor(rules, code, cls){
    var l = rules.limits && rules.limits[code]; if (l === undefined || l === null || l === '') return null;
    if (typeof l === 'object') return l[cls] === undefined ? null : num(l[cls]);
    return num(l);
  }
  // prices every entry: {entryId,date,category,kind,city,qty,vehicle,amount}; cityClass: function(city)->class. Daily limits and the km cap are applied in date order.
  function build(o){
    var rules = o.rules || {}, accDay = {}, kmDay = {}, maxKm = num(rules.maxKmDay) > 0 ? num(rules.maxKmDay) : 300, out = [], tc = 0, ta = 0;
    (o.entries || []).slice().sort(function(a, b){ return a.date < b.date ? -1 : a.date > b.date ? 1 : (a.entryId < b.entryId ? -1 : 1); }).forEach(function(e){
      var cls = o.cityClass(e.city), claimed = 0, allowed = 0, basis = '', flags = [];
      if (e.kind === 'DA') {
        var rate = rules.da && rules.da[cls]; if (rate === undefined) { flags.push('NO_RATE'); basis = 'No DA rate for city class ' + cls; } else { claimed = allowed = r2(rate); basis = 'DA class ' + cls; }
      } else if (e.kind === 'KM') {
        var rt = rules.km && rules.km[e.vehicle], q = num(e.qty);
        if (rt === undefined) { flags.push('NO_RATE'); basis = 'No km rate for ' + (e.vehicle || 'this vehicle'); }
        else {
          claimed = r2(q * num(rt)); var used = kmDay[e.date] || 0, okKm = Math.max(0, Math.min(q, maxKm - used)); kmDay[e.date] = used + okKm;
          allowed = r2(okKm * num(rt)); basis = q + ' km x ' + rt;
          if (okKm < q) { flags.push('KM_CAP'); basis += ' (capped at ' + maxKm + ' km a day)'; }
        }
      } else if (e.kind === 'FIXED') {
        var fx = rules.fixed && rules.fixed[e.category]; claimed = allowed = r2(fx === undefined ? 0 : fx); basis = 'Fixed monthly allowance'; if (fx === undefined) flags.push('NO_RATE');
      } else {
        claimed = r2(e.amount); allowed = claimed; basis = 'As per bill';
        var lim = e.kind === 'ACTUAL' ? limitFor(rules, e.category, cls) : null;
        if (lim !== null) { var key = e.date + '|' + e.category, left = Math.max(0, lim - (accDay[key] || 0)); allowed = r2(Math.min(claimed, left)); accDay[key] = (accDay[key] || 0) + allowed; basis = 'Limit ' + lim + ' a day'; if (allowed < claimed) flags.push('LIMIT'); }
      }
      tc += claimed; ta += allowed; out.push({ entryId:e.entryId, claimed:claimed, allowed:allowed, basis:basis, flags:flags, cls:cls });
    });
    return { lines:out, claimed:r2(tc), allowed:r2(ta) };
  }
  // bills: an ACTUAL or OTHER entry needs a bill number or photo when its category says so or it is above the threshold
  function billErrors(entries, cats, above){
    var errs = [];
    entries.forEach(function(e){
      if (e.kind !== 'ACTUAL' && e.kind !== 'OTHER') return;
      var need = (cats[e.category] && cats[e.category].billRequired) || num(e.claimed) > num(above);
      if (need && !String(e.billNo || '').trim() && !String(e.billLink || '').trim()) errs.push(e.date + ' ' + e.category + ' ' + e.claimed);
    });
    return errs;
  }
  // advances: oldest first; returns {adjust, rows:[{advId,amount}]}
  function adjustAdvances(advances, approved){
    var left = r2(approved), rows = [];
    advances.slice().sort(function(a, b){ return a.date < b.date ? -1 : 1; }).forEach(function(a){
      if (a.status === 'CANCELLED') return;
      var open = r2(a.amount - a.adjusted); if (open <= 0 || left <= 0) return;
      var t = r2(Math.min(open, left)); rows.push({ advId:a.advId, amount:t }); left = r2(left - t);
    });
    return { adjust:r2(approved - left), rows:rows };
  }
  return { KINDS:KINDS, MODES:MODES, FLOW:FLOW, step:step, validMonth:validMonth, pickPolicy:pickPolicy, validRules:validRules, limitFor:limitFor, build:build, billErrors:billErrors, adjustAdvances:adjustAdvances, r2:r2 };
})();

// ── sheet helpers ──
var HR_EXP_PERMS = ['exp.view', 'exp.policy', 'exp.advance', 'exp.verify', 'exp.approve'];
var HR_EXP_SET = { EXP_PAY_DAY:'0', EXP_DEADLINE_DAYS:'20', EXP_BILL_ABOVE:'200', EXP_PAY_CHANNEL:'BOTH', EXP_DEFAULT_CLASS:'C', EXP_BILL_FOLDER:'' };
var HR_EXP_SAMPLE = 'SAMPLE - edit before use';
function hrExpInit_(ss){
  if (hrSetting_(ss, 'EXP_INIT', '') === 'done') return;
  hrEnsureTabs_(ss);
  Object.keys(HR_EXP_SET).forEach(function(k){ if (!hrFindRow_(ss, 'HR_Settings', 0, k)) hrAppend_(ss, 'HR_Settings', [k, HR_EXP_SET[k], 'Expense setting']); });
  if (!hrRows_(ss, 'Exp_Categories').length) {
    [['DA', 'Daily allowance', 'DA', 'No'], ['TA_KM', 'Travel by km', 'KM', 'No'], ['BUS', 'Bus / train / auto', 'ACTUAL', 'Yes'], ['HOTEL', 'Hotel', 'ACTUAL', 'Yes'], ['FOOD', 'Food', 'ACTUAL', 'No'], ['CONV', 'Monthly conveyance', 'FIXED', 'No'], ['OTHER', 'Other expense', 'OTHER', 'Yes']]
      .forEach(function(c){ hrAppend_(ss, 'Exp_Categories', [c[0], c[1], c[2], c[3], 'Yes', HR_EXP_SAMPLE]); });
  }
  if (!hrRows_(ss, 'Exp_Cities').length) [['Ahmedabad', 'B'], ['Mumbai', 'A'], ['Delhi', 'A']].forEach(function(c){ hrAppend_(ss, 'Exp_Cities', c); });
  if (!hrRows_(ss, 'Exp_Policies').length) hrAppend_(ss, 'Exp_Policies', ['P001', 'Sample policy - edit the rates', '*', '', JSON.stringify({ da:{ A:500, B:400, C:300 }, km:{ BIKE:4, CAR:9 }, limits:{ HOTEL:{ A:3000, B:2000, C:1500 }, FOOD:600 }, fixed:{ CONV:0 }, maxKmDay:300 }), 'Yes', 'System', new Date()]);
  var add = { HR_ACCOUNTS:HR_EXP_PERMS, HR:['exp.view', 'exp.policy', 'exp.advance', 'exp.approve'], ACCOUNTS:['exp.view', 'exp.verify', 'exp.advance'], SENIOR:['exp.view', 'exp.approve'] }, roles = ss.getSheetByName('HR_Roles');
  hrRows_(ss, 'HR_Roles').forEach(function(r, i){
    var need = add[String(r[0])]; if (!need) return;
    var have = HrCore.parsePerms(r[2]); need.forEach(function(p){ if (have.indexOf(p) < 0) have.push(p); });
    roles.getRange(i + 2, 3).setValue(have.join(','));
  });
  hrAppend_(ss, 'HR_Settings', ['EXP_INIT', 'done', HR_EXP_VERSION]);
}
function hrExpEnsure_(ss, inLock){
  if (hrSetting_(ss, 'PAY_INIT', '') === 'done' && hrSetting_(ss, 'PAY_INIT2', '') === 'done' && hrSetting_(ss, 'EXP_INIT', '') === 'done') return true;
  function go(){ hrAttInit_(ss); hrPayInit_(ss); hrPayInit2_(ss); hrExpInit_(ss); return { ok:true }; }
  if (inLock) { go(); return true; }
  var r = lockedRun_(go); return !!(r && r.ok);
}
function hrExpGate_(b, perm, adminOnly, inLock){
  if (HR_SELF_) return { fail:{ ok:false, error:'Your role does not allow this (' + (perm || 'admin') + ')' } };
  return hrGateEnsure_(b, perm, adminOnly, inLock, hrExpEnsure_);
}
function hrExpSettings_(ss){
  var s = {}; Object.keys(HR_EXP_SET).forEach(function(k){ s[k] = hrSetting_(ss, k, HR_EXP_SET[k]); });
  var ch = String(s.EXP_PAY_CHANNEL).toUpperCase();
  return { payDay:Number(s.EXP_PAY_DAY) || 0, deadlineDays:Number(s.EXP_DEADLINE_DAYS) >= 0 ? Number(s.EXP_DEADLINE_DAYS) : 20, billAbove:Number(s.EXP_BILL_ABOVE) >= 0 ? Number(s.EXP_BILL_ABOVE) : 200,
    channel:['BOTH', 'SEPARATE', 'PAYROLL'].indexOf(ch) >= 0 ? ch : 'BOTH', defaultClass:String(s.EXP_DEFAULT_CLASS || 'C').toUpperCase(), billFolder:s.EXP_BILL_FOLDER };
}
function hrExpCats_(ss){
  var m = {}; hrRows_(ss, 'Exp_Categories').forEach(function(r){ if (r[0]) m[String(r[0])] = { code:String(r[0]), name:String(r[1]), kind:String(r[2]).toUpperCase(), billRequired:String(r[3]).toLowerCase() === 'yes', active:String(r[4]).toLowerCase() !== 'no', notes:String(r[5] || '') }; });
  return m;
}
function hrExpCityMap_(ss){ var m = {}; hrRows_(ss, 'Exp_Cities').forEach(function(r){ if (r[0] && r[1]) m[String(r[0]).trim().toLowerCase()] = String(r[1]).trim().toUpperCase(); }); return m; }
function hrExpPolicies_(ss){
  return hrRows_(ss, 'Exp_Policies').filter(function(r){ return r[0]; }).map(function(r){
    var rules = {}; try { rules = JSON.parse(String(r[4] || '{}')) || {}; } catch (e) {}
    function list(v){ return String(v || '').split(',').map(function(x){ return x.trim(); }).filter(function(x){ return x; }); }
    return { policyId:String(r[0]), name:String(r[1]), designations:list(r[2]), employees:list(r[3]), rules:rules, active:String(r[5]).toLowerCase() !== 'no' };
  });
}
function hrExpEntryOut_(r){
  return { entryId:String(r[0]), empId:String(r[1]), date:orgD_(r[2]), category:String(r[3]), city:String(r[4]), qty:Number(r[5]) || 0, vehicle:String(r[6]), claimed:Number(r[7]) || 0, allowed:Number(r[8]) || 0, basis:String(r[9]),
    billNo:String(r[10]), billLink:String(r[11]), remarks:String(r[12]), month:hrPM_(r[13]), claimId:String(r[14]), status:String(r[15]) };
}
function hrExpClaimOut_(r){
  return { claimId:String(r[0]), empId:String(r[1]), month:hrPM_(r[2]), status:String(r[3]), claimed:Number(r[4]) || 0, allowed:Number(r[5]) || 0, approved:Number(r[6]) || 0, advanceAdj:Number(r[7]) || 0, net:Number(r[8]) || 0, channel:String(r[9]),
    submittedAt:String(r[10]), mgrBy:String(r[11]), mgrAt:String(r[12]), mgrNote:String(r[13]), verBy:String(r[14]), verAt:String(r[15]), verNote:String(r[16]), paidBy:String(r[17]), paidAt:String(r[18]),
    payRef:String(r[19]), payMode:String(r[20]), payDate:String(r[21] instanceof Date ? hrToday_() : r[21]), paidAmount:Number(r[22]) || 0, policy:String(r[23]) };
}
function hrExpAdvOut_(r){ return { advId:String(r[0]), empId:String(r[1]), amount:Number(r[2]) || 0, date:orgD_(r[3]), reason:String(r[4]), givenBy:String(r[5]), adjusted:Number(r[6]) || 0, status:String(r[7]), at:String(r[8]) }; }
function hrExpClaims_(ss){ return hrRows_(ss, 'Exp_Claims').map(function(r, i){ var c = hrExpClaimOut_(r); c.line = i + 2; return c; }).filter(function(c){ return c.claimId; }); }
function hrExpEntries_(ss){ return hrRows_(ss, 'Exp_Entries').map(function(r, i){ var e = hrExpEntryOut_(r); e.line = i + 2; return e; }).filter(function(e){ return e.entryId && e.status === 'ACTIVE'; }); }
function hrExpAdvances_(ss){
  return hrRows_(ss, 'Exp_Advances').map(function(r, i){ var a = hrExpAdvOut_(r); a.line = i + 2; return a; }).filter(function(a){ return a.advId; });
}
function hrExpOutstanding_(advs, empId){ var t = 0; advs.forEach(function(a){ if (a.empId === empId && a.status !== 'CANCELLED') t += a.amount - a.adjusted; }); return ExpCore.r2(t); }
function hrExpEmp_(ss, empId){ var e = hrAttEmps_(ss).map[empId]; return e || null; }
function hrExpLinks_(ss){
  var m = {}; hrRows_(ss, 'HR_PayReimb').forEach(function(r){ if (!r[0]) return; var st = String(r[4]); if (st === 'TAKEN' || st === 'PAID') m[String(r[0])] = { month:hrPM_(r[1]), status:st }; });
  return m;
}
// entries -> priced lines (policy of the employee, city classes, categories)
function hrExpPrice_(ss, emp, entries){
  var pol = ExpCore.pickPolicy(hrExpPolicies_(ss), emp); if (!pol) return { error:'No expense policy applies to you - please ask HR' };
  var cats = hrExpCats_(ss), cm = hrExpCityMap_(ss), set = hrExpSettings_(ss);
  var items = entries.map(function(e){ var c = cats[e.category]; return { entryId:e.entryId, date:e.date, category:e.category, kind:c ? c.kind : 'OTHER', city:e.city, qty:e.qty, vehicle:e.vehicle, amount:e.rawAmount !== undefined ? e.rawAmount : e.claimed }; });
  var res = ExpCore.build({ rules:pol.rules, entries:items, cityClass:function(c){ return cm[String(c || '').trim().toLowerCase()] || set.defaultClass; } });
  res.policy = pol; res.cats = cats; res.set = set; return res;
}
function hrExpPutEntry_(ss, line, e){
  hrPut_(ss.getSheetByName('Exp_Entries'), 'Exp_Entries', line, [e.entryId, e.empId, e.date, e.category, e.city, e.qty, e.vehicle, e.claimed, e.allowed, e.basis, e.billNo, e.billLink, e.remarks, e.month, e.claimId, e.status, new Date()]);
}
// re-prices every open (not yet submitted) entry of this employee and month; what the employee sees is always the computed figure
function hrExpClaimsById_(ss){ var m = {}; hrExpClaims_(ss).forEach(function(c){ m[c.claimId] = c; }); return m; }
// an entry can still be changed while it belongs to no claim yet, or to a claim that is a draft or was returned
function hrExpIsOpen_(e, byId){ if (!e.claimId) return true; var c = byId[e.claimId]; return !!c && ['DRAFT', 'RETURNED'].indexOf(c.status) >= 0; }
// prices every entry of this employee and month together (daily limits count all of them) but only rewrites the open ones, and only when a figure changed
function hrExpRecalc_(ss, empId, month){
  var emp = hrExpEmp_(ss, empId); if (!emp) return { ok:false, error:'You are not in the HR employee list yet - please ask HR' };
  var all = hrExpEntries_(ss).filter(function(e){ return e.empId === empId && e.month === month; }), byId = hrExpClaimsById_(ss);
  var cats = hrExpCats_(ss), priced = hrExpPrice_(ss, emp, all.map(function(e){ var c = cats[e.category]; e.rawAmount = (c && (c.kind === 'ACTUAL' || c.kind === 'OTHER')) ? e.claimed : 0; return e; }));
  if (priced.error) return { ok:false, error:priced.error };
  var by = {}; priced.lines.forEach(function(l){ by[l.entryId] = l; });
  var open = [];
  all.forEach(function(e){
    var l = by[e.entryId]; e.open = hrExpIsOpen_(e, byId); if (!l) return;
    if (!e.open) return;
    var changed = e.claimed !== l.claimed || e.allowed !== l.allowed || e.basis !== l.basis;
    e.claimed = l.claimed; e.allowed = l.allowed; e.basis = l.basis; e.flags = l.flags; e.cls = l.cls; if (changed) hrExpPutEntry_(ss, e.line, e); open.push(e);
  });
  return { ok:true, entries:all, open:open, policy:priced.policy, totals:{ claimed:priced.claimed, allowed:priced.allowed } };
}
// ── shared helpers for the routes ──
function hrExpNow_(){ return Utilities.formatDate(new Date(), 'Asia/Kolkata', 'yyyy-MM-dd HH:mm'); }
function hrExpPutClaim_(ss, c){
  var row = [c.claimId, c.empId, c.month, c.status, c.claimed, c.allowed, c.approved, c.advanceAdj, c.net, c.channel, c.submittedAt, c.mgrBy, c.mgrAt, c.mgrNote, c.verBy, c.verAt, c.verNote, c.paidBy, c.paidAt, c.payRef, c.payMode, c.payDate, c.paidAmount, c.policy];
  if (c.line) hrPut_(ss.getSheetByName('Exp_Claims'), 'Exp_Claims', c.line, row); else { hrAppend_(ss, 'Exp_Claims', row); c.line = ss.getSheetByName('Exp_Claims').getLastRow(); }
}
// read once per request, not once per claim (the list for 25 claims used to take 22 s)
function hrExpViewCtx_(ss, emps){
  var by = {}; hrExpEntries_(ss).forEach(function(x){ if (x.claimId) (by[x.claimId] = by[x.claimId] || []).push(x); });
  return { ents:by, cfg:hrCycleCfg_(ss), emps:emps || hrAttEmps_(ss) };
}
function hrExpClaimView_(ss, c, emps, vc){
  vc = vc || hrExpViewCtx_(ss, emps);
  var e = vc.emps.map[c.empId] || {}, out = JSON.parse(JSON.stringify(c)); out.name = e.name || c.empId; out.designation = e.designation || ''; delete out.line; out.payDue = hrExpDue_(vc.cfg, c.month, c.empId);
  var ents = vc.ents[c.claimId] || [];
  out.entries = ents.map(function(x){ var y = JSON.parse(JSON.stringify(x)); delete y.line; return y; });
  return out;
}
function hrExpClaimTotals_(entries){ var c = 0, a = 0; entries.forEach(function(e){ c += e.claimed; a += e.allowed; }); return { claimed:ExpCore.r2(c), allowed:ExpCore.r2(a) }; }
// the one place a claim changes state. who: {actor, empId, isAdmin}; opts: {note, channel, adjustAdvance, payDate, mode, ref, cuts}
function hrExpTransition_(ss, claim, act, who, opts){
  opts = opts || {};
  var st = ExpCore.step(claim.status, act); if (st.error) return { ok:false, error:st.error };
  var note = String(opts.note || '').trim(); if (st.needNote && !note) return { ok:false, error:'Give a reason' };
  if (who.empId && who.empId === claim.empId && act !== 'withdraw') return { ok:false, error:'Nobody can decide on his own claim' };
  var set = hrExpSettings_(ss), links = hrExpLinks_(ss), now = hrExpNow_(), ents = hrExpEntries_(ss).filter(function(x){ return x.claimId === claim.claimId; });
  if (links[claim.claimId] && ['accReturn', 'accReject', 'pay', 'verify'].indexOf(act) >= 0) return { ok:false, error:'This claim is already inside payroll ' + links[claim.claimId].month + ' - it is managed there' };
  if (act === 'withdraw') { claim.status = 'RETURNED'; }
  else if (act === 'mgrApprove' || act === 'mgrReturn' || act === 'mgrReject') {
    if (act === 'mgrApprove') {
      var plan = [];
      (opts.cuts || []).forEach(function(c){   // check every cut first, so a refused approval changes nothing
        var e = ents.filter(function(x){ return x.entryId === String(c.entryId); })[0]; if (!e) return;
        var na = ExpCore.r2(c.allowed); if (!(na >= 0) || na > e.allowed) throw new Error('A cut can only reduce an amount (' + e.entryId + ')');
        if (!String(c.reason || '').trim()) throw new Error('Give a reason for every cut (' + e.entryId + ')');
        plan.push({ e:e, na:na, reason:String(c.reason).trim() });
      });
      plan.forEach(function(x){ x.e.basis = x.e.basis + ' | cut by ' + who.actor + ': ' + x.reason; x.e.allowed = x.na; hrExpPutEntry_(ss, x.e.line, x.e); });
      var t = hrExpClaimTotals_(ents); claim.allowed = t.allowed; claim.claimed = t.claimed; claim.approved = t.allowed; claim.status = 'MGR_APPROVED';
    } else claim.status = st.to;
    claim.mgrBy = who.actor; claim.mgrAt = now; claim.mgrNote = note;
  }
  else if (act === 'verify') {
    var ch = String(opts.channel || (set.channel === 'PAYROLL' ? 'PAYROLL' : 'SEPARATE')).toUpperCase();
    if (['SEPARATE', 'PAYROLL'].indexOf(ch) < 0) return { ok:false, error:'Choose how to pay: SEPARATE or PAYROLL' };
    if (set.channel !== 'BOTH' && ch !== set.channel) return { ok:false, error:'Company setting allows only ' + set.channel + ' payment' };
    var advs = hrExpAdvances_(ss).filter(function(a){ return a.empId === claim.empId && a.status !== 'CANCELLED'; }), adj = { adjust:0, rows:[] };
    if (opts.adjustAdvance !== false) adj = ExpCore.adjustAdvances(advs, claim.approved);
    adj.rows.forEach(function(r){
      hrAppend_(ss, 'Exp_AdvAdj', [r.advId, claim.claimId, r.amount, now, who.actor]);
      var a = advs.filter(function(x){ return x.advId === r.advId; })[0], na = ExpCore.r2(a.adjusted + r.amount);
      hrPut_(ss.getSheetByName('Exp_Advances'), 'Exp_Advances', a.line, [a.advId, a.empId, a.amount, a.date, a.reason, a.givenBy, na, na >= a.amount - 0.004 ? 'ADJUSTED' : 'PART', a.at]);
    });
    claim.advanceAdj = adj.adjust; claim.net = ExpCore.r2(claim.approved - adj.adjust); claim.channel = ch; claim.verBy = who.actor; claim.verAt = now; claim.verNote = note; claim.status = 'VERIFIED';
    if (claim.net <= 0.004) { claim.status = 'PAID'; claim.paidBy = who.actor; claim.paidAt = now; claim.payRef = 'ADVANCE ADJUSTED'; claim.payMode = 'ADVANCE'; claim.payDate = hrToday_(); claim.paidAmount = 0; }
  }
  else if (act === 'accReturn' || act === 'accReject') {
    var sums = {}; hrRows_(ss, 'Exp_AdvAdj').forEach(function(r){ if (String(r[1]) === claim.claimId) sums[String(r[0])] = ExpCore.r2((sums[String(r[0])] || 0) + (Number(r[2]) || 0)); });
    var advs2 = hrExpAdvances_(ss);
    Object.keys(sums).forEach(function(id){
      if (!(sums[id] > 0)) return; hrAppend_(ss, 'Exp_AdvAdj', [id, claim.claimId, -sums[id], now, who.actor]);
      var a = advs2.filter(function(x){ return x.advId === id; })[0]; if (!a) return; var na = ExpCore.r2(Math.max(0, a.adjusted - sums[id]));
      hrPut_(ss.getSheetByName('Exp_Advances'), 'Exp_Advances', a.line, [a.advId, a.empId, a.amount, a.date, a.reason, a.givenBy, na, na <= 0.004 ? 'OPEN' : 'PART', a.at]);
    });
    claim.advanceAdj = 0; claim.net = 0; claim.channel = ''; claim.status = st.to; claim.verBy = who.actor; claim.verAt = now; claim.verNote = note;
  }
  else if (act === 'pay') {
    if (claim.channel !== 'SEPARATE') return { ok:false, error:'This claim is set to be paid with salary. Choose SEPARATE at verification to pay it here.' };
    var mode = String(opts.mode || '').toUpperCase(), ref = String(opts.ref || '').trim(), pd = String(opts.payDate || '');
    if (ExpCore.MODES.indexOf(mode) < 0) return { ok:false, error:'Choose how it was paid' };
    if (!AttCore.validDate(pd)) return { ok:false, error:'Payment date must look like 2026-12-31' };
    if (mode !== 'CASH' && !ref) return { ok:false, error:'Enter the bank reference (UTR / cheque number)' };
    if (ref && hrExpClaims_(ss).some(function(c){ return c.claimId !== claim.claimId && c.payRef.toLowerCase() === ref.toLowerCase() && c.empId === claim.empId; })) return { ok:false, error:'This reference is already recorded for this employee' };
    claim.status = 'PAID'; claim.paidBy = who.actor; claim.paidAt = now; claim.payRef = ref; claim.payMode = mode; claim.payDate = pd; claim.paidAmount = claim.net;
  }
  if (['RETURNED', 'REJECTED'].indexOf(claim.status) >= 0) { /* entries stay with the claim so the employee can correct and resubmit */ }
  hrExpPutClaim_(ss, claim);
  hrAudit_(ss, 'EXP_' + act.toUpperCase(), who.actor, claim.claimId, null, { status:claim.status, note:note, net:claim.net });
  return { ok:true, status:claim.status, approved:claim.approved, advanceAdj:claim.advanceAdj, net:claim.net, channel:claim.channel, message:'Claim ' + claim.claimId + ' is now ' + claim.status };
}

// ── employee self-service (own ID + PIN; acts only on his own claim) ──
function hrExpMonthBounds_(ss, month, empId){
  var cfg = hrCycleCfg_(ss), mr = hrCycleFor_(cfg, month, empId || ''), set = hrExpSettings_(ss), d = new Date(mr.to + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + set.deadlineDays);
  return { from:mr.from, to:mr.to, deadline:d.toISOString().slice(0, 10), today:hrToday_(), payDue:hrExpDue_(cfg, month, empId || ''), nowMonth:hrCycleNow_(cfg, empId || '') };
}
function hrExpOpenCheck_(ss, empId, month){
  var b = hrExpMonthBounds_(ss, month, empId);
  if (month > b.nowMonth) return 'You cannot claim for a month that has not started';
  if (b.today > b.deadline) return 'The claim period for ' + month + ' closed on ' + b.deadline + ' - please ask HR';
  return '';
}
// everything needed to check an entry: category list, policy, the employee's current entries (so duplicates are found across all of the month's claims)
function hrExpCtx_(ss, empId){
  var emp = hrExpEmp_(ss, empId); if (!emp) return { error:'You are not in the HR employee list yet - please ask HR' };
  var pol = ExpCore.pickPolicy(hrExpPolicies_(ss), emp); if (!pol) return { error:'No expense policy applies to you - please ask HR' };
  return { ss:ss, cfg:hrCycleCfg_(ss), empId:empId, pol:pol, cats:hrExpCats_(ss), today:hrToday_(), byId:hrExpClaimsById_(ss),
    mine:hrExpEntries_(ss).filter(function(e){ return e.empId === empId; }) };
}
// checks one expense line; returns { error } or { e (the entry to store), cur (the existing entry when changing one) }
function hrExpLineCheck_(ctx, b){
  var date = String(b.date || '').trim(), cat = String(b.category || '').trim(), id = String(b.entryId || '');
  if (!AttCore.validDate(date)) return { error:'Enter the date of the expense' };
  if (date > ctx.today) return { error:'The date is in the future' };
  var month = AttCore.cycleMonth(date, hrCycleOf_(ctx.cfg, ctx.empId).start), chk = hrExpOpenCheck_(ctx.ss, ctx.empId, month); if (chk) return { error:chk };
  var c = ctx.cats[cat]; if (!c || !c.active || c.kind === 'FIXED') return { error:'Choose a category' };
  var city = String(b.city || '').trim(), qty = Number(b.qty) || 0, veh = String(b.vehicle || '').trim().toUpperCase(), amt = Number(b.amount) || 0;
  var bill = String(b.billNo || '').trim(), link = String(b.billLink || '').trim(), rem = String(b.remarks || '').trim().slice(0, 300);
  var others = ctx.mine.filter(function(x){ return x.entryId !== id; }), ref = function(x){ return x.claimId ? ' (already in claim ' + x.claimId + ')' : ''; };
  if (c.kind === 'DA') { if (!city) return { error:'Enter the city for the daily allowance' }; var d1 = others.filter(function(x){ return x.date === date && x.category === cat; })[0]; if (d1) return { error:'Daily allowance is already entered for ' + date + ref(d1) }; }
  if (c.kind === 'KM') { if (!(qty > 0)) return { error:'Enter the kilometres' }; if (!(ctx.pol.rules.km && ctx.pol.rules.km[veh] !== undefined)) return { error:'Choose the vehicle' };
    var d2 = others.filter(function(x){ return x.date === date && x.category === cat && x.vehicle === veh && Number(x.qty) === qty; })[0]; if (d2) return { error:'The same ' + qty + ' km on ' + veh + ' is already entered for ' + date + ref(d2) }; }
  if (c.kind === 'ACTUAL' || c.kind === 'OTHER') { if (!(amt > 0)) return { error:'Enter the amount' };
    var d3 = others.filter(function(x){ return x.date === date && x.category === cat && ExpCore.r2(x.claimed) === ExpCore.r2(amt) && String(x.billNo || '').toLowerCase() === bill.toLowerCase() && String(x.city || '').toLowerCase() === city.toLowerCase(); })[0];
    if (d3) return { error:'This expense is already entered: ' + date + ', ' + c.name + ', ' + ExpCore.r2(amt) + (bill ? ', bill ' + bill : '') + ref(d3) }; }
  if (bill) { var d4 = others.filter(function(x){ return x.billNo && x.billNo.toLowerCase() === bill.toLowerCase(); })[0]; if (d4) return { error:'Bill number ' + bill + ' is already entered' + ref(d4) }; }
  var cur = null;
  if (id) {
    cur = ctx.mine.filter(function(x){ return x.entryId === id; })[0]; if (!cur) return { error:'This is not one of your entries' };
    if (!hrExpIsOpen_(cur, ctx.byId)) return { error:'This entry is already part of claim ' + cur.claimId + ' and cannot be changed' };
    if (cur.month !== month) return { error:'Delete this entry and add it again to change the month' };
  }
  var e = { entryId:id, empId:ctx.empId, date:date, category:cat, city:city, qty:c.kind === 'KM' ? qty : 0, vehicle:c.kind === 'KM' ? veh : '',
    claimed:(c.kind === 'ACTUAL' || c.kind === 'OTHER') ? ExpCore.r2(amt) : 0, allowed:0, basis:'', billNo:bill, billLink:link, remarks:rem, month:month, claimId:cur ? cur.claimId : '', status:'ACTIVE', line:cur ? cur.line : 0 };
  return { e:e, cur:cur };
}
function hrExpStoreEntry_(ss, e){
  if (e.line) hrExpPutEntry_(ss, e.line, e);
  else { if (!e.entryId) e.entryId = hrPayNextId_(ss, 'Exp_Entries', 'EX'); hrAppend_(ss, 'Exp_Entries', [e.entryId, e.empId, e.date, e.category, e.city, e.qty, e.vehicle, e.claimed, e.allowed, e.basis, e.billNo, e.billLink, e.remarks, e.month, e.claimId, e.status, new Date()]); }
}
function selfExpMonth(b){
  return hrSelfRun_(b, function(s){
    var ss = s.ss; if (!hrExpEnsure_(ss, false)) return { ok:false, retry:true, error:'Busy - please try again' };
    var month = ExpCore.validMonth(b.month) ? String(b.month) : hrCycleNow_(hrCycleCfg_(ss), s.empId), emp = hrExpEmp_(ss, s.empId), bounds = hrExpMonthBounds_(ss, month, s.empId);
    var pol = ExpCore.pickPolicy(hrExpPolicies_(ss), emp), cats = hrExpCats_(ss), claims = hrExpClaims_(ss).filter(function(c){ return c.empId === s.empId; });
    var byId = {}; claims.forEach(function(c){ byId[c.claimId] = c; });
    var mClaims = claims.filter(function(c){ return c.month === month; }).sort(function(a, c){ return a.claimId < c.claimId ? -1 : 1; });
    var openClaim = mClaims.filter(function(c){ return ['DRAFT', 'RETURNED'].indexOf(c.status) >= 0; })[0] || null;
    var ents = hrExpEntries_(ss).filter(function(e){ return e.empId === s.empId && e.month === month; }).map(function(e){ e.editable = hrExpIsOpen_(e, byId); delete e.line; return e; }).sort(function(a, c){ return a.date < c.date ? -1 : 1; });
    var pend = ents.filter(function(e){ return e.editable; }), t = hrExpClaimTotals_(ents), pt = hrExpClaimTotals_(pend), advs = hrExpAdvances_(ss), rules = pol ? pol.rules : {};
    var cv = function(c){ return { claimId:c.claimId, status:c.status, claimed:c.claimed, allowed:c.allowed, approved:c.approved, advanceAdj:c.advanceAdj, net:c.net, channel:c.channel, mgrNote:c.mgrNote, verNote:c.verNote, payRef:c.payRef, payDate:c.payDate, mgrBy:c.mgrBy, payDue:bounds.payDue }; };
    return { ok:true, empId:s.empId, name:s.name, month:month, policy:pol ? { name:pol.name, rules:rules } : null, noPolicy:!pol,
      categories:Object.keys(cats).map(function(k){ return cats[k]; }).filter(function(c){ return c.active && c.kind !== 'FIXED'; }),
      vehicles:Object.keys(rules.km || {}), cities:hrRows_(ss, 'Exp_Cities').map(function(r){ return String(r[0]); }).filter(function(x){ return x; }),
      from:bounds.from, to:bounds.to, payDue:bounds.payDue, nowMonth:bounds.nowMonth, entries:ents, totals:t, pendingTotals:pt, pendingCount:pend.length, claims:mClaims.map(cv), claim:openClaim ? cv(openClaim) : null,
      canSubmit:!!(pend.length || openClaim) && !(bounds.today > bounds.deadline), deadline:bounds.deadline, closed:bounds.today > bounds.deadline, advanceOutstanding:hrExpOutstanding_(advs, s.empId),
      history:claims.sort(function(a, c){ return a.month < c.month ? 1 : -1; }).slice(0, 8).map(function(c){ return { claimId:c.claimId, month:c.month, status:c.status, approved:c.approved, net:c.net }; }) };
  });
}
function selfExpEntrySave(b){
  return hrSelfRun_(b, function(s){ return lockedRun_(function(){
    var ss = s.ss; hrExpEnsure_(ss, true); var ctx = hrExpCtx_(ss, s.empId); if (ctx.error) return { ok:false, error:ctx.error };
    var r = hrExpLineCheck_(ctx, b); if (r.error) return { ok:false, error:r.error };
    hrExpStoreEntry_(ss, r.e);
    var rc = hrExpRecalc_(ss, s.empId, r.e.month); if (!rc.ok) return rc;
    var me = (rc.entries || []).filter(function(x){ return x.entryId === r.e.entryId; })[0] || r.e;
    return { ok:true, entryId:r.e.entryId, claimed:me.claimed, allowed:me.allowed, basis:me.basis, flags:me.flags || [], message:'Saved' + (me.allowed < me.claimed ? ' - ' + me.allowed + ' of ' + me.claimed + ' is allowed (' + me.basis + ')' : '') };
  }); });
}
// several expenses of one day in one go - all are checked first, nothing is saved if one line is wrong
function selfExpDaySave(b){
  return hrSelfRun_(b, function(s){ return lockedRun_(function(){
    var ss = s.ss; hrExpEnsure_(ss, true); var lines = b.lines;
    if (!Array.isArray(lines) || !lines.length) return { ok:false, error:'Add at least one expense' };
    if (lines.length > 12) return { ok:false, error:'Add at most 12 expenses at a time' };
    var ctx = hrExpCtx_(ss, s.empId); if (ctx.error) return { ok:false, error:ctx.error };
    var checked = [];
    for (var i = 0; i < lines.length; i++) {
      var ln = Object.assign({}, lines[i], { date:lines[i].date || b.date, entryId:'' }), r = hrExpLineCheck_(ctx, ln);
      if (r.error) return { ok:false, error:'Expense ' + (i + 1) + ': ' + r.error };
      r.e.entryId = 'NEW' + i; ctx.mine.push(r.e); checked.push(r.e);   // later lines are checked against earlier ones
    }
    var month = checked[0].month, ids = [];
    checked.forEach(function(e){ e.entryId = ''; hrExpStoreEntry_(ss, e); ids.push(e.entryId); });
    var rc = hrExpRecalc_(ss, s.empId, month); if (!rc.ok) return rc;
    var out = (rc.entries || []).filter(function(x){ return ids.indexOf(x.entryId) >= 0; }), cut = out.filter(function(x){ return x.allowed < x.claimed; }).length;
    return { ok:true, saved:out.length, message:'Saved ' + out.length + ' expense' + (out.length === 1 ? '' : 's') + (cut ? ' - ' + cut + ' above the allowed limit' : '') };
  }); });
}
function selfExpEntryDelete(b){
  return hrSelfRun_(b, function(s){ return lockedRun_(function(){
    var ss = s.ss; hrExpEnsure_(ss, true);
    var e = hrExpEntries_(ss).filter(function(x){ return x.entryId === String(b.entryId || '') && x.empId === s.empId; })[0]; if (!e) return { ok:false, error:'This is not one of your entries' };
    var chk = hrExpOpenCheck_(ss, s.empId, e.month); if (chk) return { ok:false, error:chk };
    if (!hrExpIsOpen_(e, hrExpClaimsById_(ss))) return { ok:false, error:'This entry is already part of claim ' + e.claimId + ' and cannot be removed' };
    ss.getSheetByName('Exp_Entries').getRange(e.line, 16).setValue('VOID');
    hrExpRecalc_(ss, s.empId, e.month); return { ok:true, message:'Entry removed' };
  }); });
}
function selfExpSubmit(b){
  return hrSelfRun_(b, function(s){ return lockedRun_(function(){
    var ss = s.ss; hrExpEnsure_(ss, true); var month = String(b.month || '');
    if (!ExpCore.validMonth(month)) return { ok:false, error:'Choose the month' };
    var chk = hrExpOpenCheck_(ss, s.empId, month); if (chk) return { ok:false, error:chk };
    var emp = hrExpEmp_(ss, s.empId), pol = ExpCore.pickPolicy(hrExpPolicies_(ss), emp); if (!pol) return { ok:false, error:'No expense policy applies to you - please ask HR' };
    // a returned claim is corrected and sent again; otherwise everything not yet sent becomes a new claim (a month can have several claims)
    var claim = hrExpClaims_(ss).filter(function(c){ return c.empId === s.empId && c.month === month && ['DRAFT', 'RETURNED'].indexOf(c.status) >= 0; })[0];
    var cats = hrExpCats_(ss), set = hrExpSettings_(ss), mine = hrExpEntries_(ss).filter(function(e){ return e.empId === s.empId && e.month === month; });
    // fixed monthly allowances of the policy become entries (once for the month, whatever claim they are in)
    var mb = hrExpMonthBounds_(ss, month, s.empId), fdate = mb.to <= mb.today ? mb.to : mb.today;
    Object.keys(pol.rules.fixed || {}).forEach(function(code){
      var cc = cats[code]; if (!cc || cc.kind !== 'FIXED' || !cc.active || !(Number(pol.rules.fixed[code]) > 0)) return;
      if (mine.some(function(e){ return e.category === code; })) return;
      var id = hrPayNextId_(ss, 'Exp_Entries', 'EX'); hrAppend_(ss, 'Exp_Entries', [id, s.empId, fdate, code, '', 0, '', 0, 0, '', '', '', 'Added automatically', month, '', 'ACTIVE', new Date()]);
    });
    var rc = hrExpRecalc_(ss, s.empId, month); if (!rc.ok) return rc;
    var ents = rc.open.map(function(e){ e.kind = (cats[e.category] || {}).kind || 'OTHER'; return e; });
    if (!ents.length) return { ok:false, error:'There are no new entries to claim for ' + month };
    var miss = ExpCore.billErrors(ents, cats, set.billAbove); if (miss.length) return { ok:false, error:'Bill number or photo needed for: ' + miss.slice(0, 5).join('; ') + (miss.length > 5 ? ' and ' + (miss.length - 5) + ' more' : '') };
    if (ents.some(function(e){ return (e.flags || []).indexOf('NO_RATE') >= 0; })) return { ok:false, error:'Some entries have no rate in your policy - please ask HR to add the rate' };
    var id2 = claim ? claim.claimId : hrPayNextId_(ss, 'Exp_Claims', 'CL'), t = hrExpClaimTotals_(ents), now = hrExpNow_();
    if (!claim) claim = { claimId:id2, empId:s.empId, month:month, status:'DRAFT', claimed:0, allowed:0, approved:0, advanceAdj:0, net:0, channel:'', submittedAt:'', mgrBy:'', mgrAt:'', mgrNote:'', verBy:'', verAt:'', verNote:'', paidBy:'', paidAt:'', payRef:'', payMode:'', payDate:'', paidAmount:0, policy:'', line:0 };
    var all = hrExpEntries_(ss).filter(function(e){ return e.empId === s.empId && e.month === month && (e.claimId === id2 || ents.some(function(x){ return x.entryId === e.entryId; })); });
    all.forEach(function(e){ if (e.claimId !== id2) { e.claimId = id2; hrExpPutEntry_(ss, e.line, e); } });
    t = hrExpClaimTotals_(all);
    claim.status = 'SUBMITTED'; claim.claimed = t.claimed; claim.allowed = t.allowed; claim.approved = 0; claim.submittedAt = now; claim.policy = pol.policyId; claim.mgrBy = ''; claim.mgrAt = ''; claim.mgrNote = '';
    hrExpPutClaim_(ss, claim); hrAudit_(ss, 'EXP_SUBMIT', s.name + ' (' + s.empId + ')', id2, null, { month:month, claimed:t.claimed, allowed:t.allowed });
    return { ok:true, claimId:id2, claimed:t.claimed, allowed:t.allowed, message:'Claim ' + id2 + ' sent for approval' };
  }); });
}
function selfExpWithdraw(b){
  return hrSelfRun_(b, function(s){ return lockedRun_(function(){
    var ss = s.ss; hrExpEnsure_(ss, true); var c = hrExpClaims_(ss).filter(function(x){ return x.claimId === String(b.claimId || '') && x.empId === s.empId; })[0];
    if (!c) return { ok:false, error:'This is not one of your claims' };
    return hrExpTransition_(ss, c, 'withdraw', { actor:s.name + ' (' + s.empId + ')', empId:s.empId, isAdmin:false }, {});
  }); });
}
// bill photo -> a private-by-default Drive folder, anyone with the link can view (the link is the key). Image only, small.
function selfExpBill(b){
  return hrSelfRun_(b, function(s){
    var data = String(b.data || ''), mime = String(b.mime || 'image/jpeg').toLowerCase();
    if (['image/jpeg', 'image/png'].indexOf(mime) < 0) return { ok:false, error:'Upload a JPEG or PNG photo' };
    if (!data || data.length > 700000) return { ok:false, error:'The photo is too large - take it again at lower quality' };
    var ss = s.ss, set = hrExpSettings_(ss), folder;
    try {
      if (set.billFolder) folder = DriveApp.getFolderById(set.billFolder);
      else { folder = DriveApp.createFolder('Kravins Bills'); var h = hrFindRow_(ss, 'HR_Settings', 0, 'EXP_BILL_FOLDER'); if (h) h.sh.getRange(h.line, 2).setValue(folder.getId()); else hrAppend_(ss, 'HR_Settings', ['EXP_BILL_FOLDER', folder.getId(), 'Expense setting']); }
      var blob = Utilities.newBlob(Utilities.base64Decode(data), mime, s.empId + '_' + hrToday_() + '_' + Math.floor(Math.random() * 1e6) + (mime === 'image/png' ? '.png' : '.jpg'));
      var f = folder.createFile(blob); f.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
      return { ok:true, url:f.getUrl() };
    } catch (e) { return { ok:false, error:'Bill upload is not set up yet - ask the admin to run setupExpenseBills in Apps Script once' }; }
  });
}
// run once from the Apps Script editor so Google asks for Drive permission
function setupExpenseBills(){ var f = DriveApp.createFolder('Kravins Bills'); Logger.log('Bills folder created: ' + f.getUrl() + ' (id ' + f.getId() + ') - now put this id in the HR sheet, tab HR_Settings, row EXP_BILL_FOLDER'); }

// ── reporting manager (ID + PIN from the Structure tab) ──
function mgrExpList(entityId, pin, month){
  var main = SpreadsheetApp.openById(SHEET_ID), v = mgrVerify_(main, entityId, pin); if (!v) return { ok:false, error:'Incorrect ID or PIN' };
  var ss = hrSS_(); if (!ss) return hrNoSheet_(); if (!hrExpEnsure_(ss, false)) return { ok:false, retry:true, error:'Busy - please try again' };
  var rp = hrMgrReports_(ss, String(entityId).trim()), set = {}; rp.ids.forEach(function(i){ set[i] = 1; });
  var claims = hrExpClaims_(ss).filter(function(c){ return set[c.empId]; }), emps = rp.emps, cats = hrExpCats_(ss);
  var vc = hrExpViewCtx_(ss, emps);
  function view(c){ var o = hrExpClaimView_(ss, c, emps, vc); o.entries.forEach(function(e){ e.kind = (cats[e.category] || {}).kind || ''; }); return o; }
  return { ok:true, pending:claims.filter(function(c){ return c.status === 'SUBMITTED'; }).map(view), recent:claims.filter(function(c){ return c.status !== 'SUBMITTED' && c.status !== 'DRAFT'; }).sort(function(a, b){ return a.claimId < b.claimId ? 1 : -1; }).slice(0, 20).map(function(c){ var o = hrExpClaimView_(ss, c, emps); delete o.entries; return o; }) };
}
function mgrExpDecide(entityId, pin, claimId, decision, note, cuts){
  return lockedRun_(function(){
    var main = SpreadsheetApp.openById(SHEET_ID), v = mgrVerify_(main, entityId, pin); if (!v) return { ok:false, error:'Incorrect ID or PIN' };
    var ss = hrSS_(); if (!ss) return hrNoSheet_(); hrExpEnsure_(ss, true);
    var rp = hrMgrReports_(ss, String(entityId).trim()), set = {}; rp.ids.forEach(function(i){ set[i] = 1; });
    var c = hrExpClaims_(ss).filter(function(x){ return x.claimId === String(claimId || ''); })[0]; if (!c || !set[c.empId]) return { ok:false, error:'This claim is not from your team' };
    var act = { approve:'mgrApprove', 'return':'mgrReturn', reject:'mgrReject' }[String(decision || '')]; if (!act) return { ok:false, error:'Choose approve, return or reject' };
    try { return hrExpTransition_(ss, c, act, { actor:v.ent.name + ' (' + v.ent.entityId + ')', empId:'', isAdmin:false }, { note:note, cuts:cuts || [] }); } catch (e) { return { ok:false, error:String(e.message || e) }; }
  });
}

// ── HR / Accounts (permission-based, admin PIN or HR user) ──
function hrExpConfig(b){
  var g = hrExpGate_(b, 'exp.view'); if (g.fail) return g.fail; var ss = g.ss, set = hrExpSettings_(ss);
  return { ok:true, version:HR_EXP_VERSION, settings:set, categories:Object.keys(hrExpCats_(ss)).map(function(k){ return hrExpCats_(ss)[k]; }), cities:hrRows_(ss, 'Exp_Cities').filter(function(r){ return r[0]; }).map(function(r){ return { city:String(r[0]), cls:String(r[1]) }; }),
    policies:hrExpPolicies_(ss), kinds:ExpCore.KINDS, modes:ExpCore.MODES };
}
function hrExpCatSave(b){
  return lockedRun_(function(){
    var g = hrExpGate_(b, 'exp.policy', false, true); if (g.fail) return g.fail; var ss = g.ss, a = g.a;
    var code = String(b.code || '').trim().toUpperCase().replace(/[^A-Z0-9_]/g, ''), kind = String(b.kind || '').toUpperCase(), name = String(b.name || '').trim();
    if (!code) return { ok:false, error:'Give the category a short code, for example HOTEL' }; if (!name) return { ok:false, error:'Give the category a name' };
    if (ExpCore.KINDS.indexOf(kind) < 0) return { ok:false, error:'Kind must be ' + ExpCore.KINDS.join(', ') };
    var row = [code, name, kind, b.billRequired ? 'Yes' : 'No', b.active === false ? 'No' : 'Yes', String(b.notes || '')], h = hrFindRow_(ss, 'Exp_Categories', 0, code);
    if (h) hrPut_(h.sh, 'Exp_Categories', h.line, row); else hrAppend_(ss, 'Exp_Categories', row);
    hrAudit_(ss, 'EXP_CATEGORY', a.actor, code, h ? { name:h.row[1] } : null, { name:name, kind:kind }); return { ok:true, message:'Category ' + code + ' saved' };
  });
}
function hrExpCitySave(b){
  return lockedRun_(function(){
    var g = hrExpGate_(b, 'exp.policy', false, true); if (g.fail) return g.fail; var ss = g.ss, a = g.a, city = String(b.city || '').trim(), cls = String(b.cls || '').trim().toUpperCase();
    if (!city) return { ok:false, error:'Enter the city' }; if (!/^[A-Z0-9]{1,3}$/.test(cls)) return { ok:false, error:'City class is a short code like A, B or C' };
    var h = hrRows_(ss, 'Exp_Cities').map(function(r, i){ return { r:r, line:i + 2 }; }).filter(function(x){ return String(x.r[0]).toLowerCase() === city.toLowerCase(); })[0];
    if (h) hrPut_(ss.getSheetByName('Exp_Cities'), 'Exp_Cities', h.line, [city, cls]); else hrAppend_(ss, 'Exp_Cities', [city, cls]);
    hrAudit_(ss, 'EXP_CITY', a.actor, city, h ? { cls:h.r[1] } : null, { cls:cls }); return { ok:true, message:city + ' is class ' + cls };
  });
}
function hrExpPolicySave(b){
  return lockedRun_(function(){
    var g = hrExpGate_(b, 'exp.policy', false, true); if (g.fail) return g.fail; var ss = g.ss, a = g.a, rules = b.rules;
    if (typeof rules === 'string') { try { rules = JSON.parse(rules || '{}'); } catch (e) { return { ok:false, error:'The rates are not written correctly' }; } }
    var err = ExpCore.validRules(rules); if (err) return { ok:false, error:err };
    var name = String(b.name || '').trim(); if (!name) return { ok:false, error:'Give the policy a name' };
    var des = String(b.designations || '').trim(), emps = String(b.employees || '').trim(); if (!des && !emps) return { ok:false, error:'Say which designations or employees this policy covers (* means everyone)' };
    var id = String(b.policyId || '').trim() || hrPayNextId_(ss, 'Exp_Policies', 'P'), h = hrFindRow_(ss, 'Exp_Policies', 0, id);
    var row = [id, name, des, emps, JSON.stringify(rules), b.active === false ? 'No' : 'Yes', a.actor, new Date()];
    if (h) hrPut_(h.sh, 'Exp_Policies', h.line, row); else hrAppend_(ss, 'Exp_Policies', row);
    hrAudit_(ss, 'EXP_POLICY', a.actor, id, h ? { rules:h.row[4] } : null, { rules:row[4] }); return { ok:true, policyId:id, message:'Policy ' + id + ' saved. Open claims keep the figures already calculated.' };
  });
}
function hrExpSetting(b){
  return lockedRun_(function(){
    var g = hrExpGate_(b, 'exp.policy', false, true); if (g.fail) return g.fail; var ss = g.ss, a = g.a, key = String(b.key || ''), val = String(b.value === undefined ? '' : b.value).trim();
    if (!HR_EXP_SET.hasOwnProperty(key) || key === 'EXP_BILL_FOLDER') return { ok:false, error:'Unknown setting' };
    if (key === 'EXP_PAY_CHANNEL') { val = val.toUpperCase(); if (['BOTH', 'SEPARATE', 'PAYROLL'].indexOf(val) < 0) return { ok:false, error:'Choose BOTH, SEPARATE or PAYROLL' }; }
    if ((key === 'EXP_DEADLINE_DAYS' || key === 'EXP_BILL_ABOVE') && !(Number(val) >= 0)) return { ok:false, error:'Enter a number' };
    if (key === 'EXP_PAY_DAY') { var pd = Math.floor(Number(val)); if (!(pd >= 0 && pd <= 31)) return { ok:false, error:'Pay day must be from 1 to 31 (0 = not set)' }; val = String(pd); }
    if (key === 'EXP_DEFAULT_CLASS') { val = val.toUpperCase(); if (!/^[A-Z0-9]{1,3}$/.test(val)) return { ok:false, error:'Class is a short code like C' }; }
    var h = hrFindRow_(ss, 'HR_Settings', 0, key); if (h) h.sh.getRange(h.line, 2).setValue(val); else hrAppend_(ss, 'HR_Settings', [key, val, 'Expense setting']);
    hrAudit_(ss, 'SETTING', a.actor, key, h ? { value:h.row[1] } : null, { value:val }); return { ok:true, message:key + ' saved' };
  });
}
function hrExpClaims(b){
  var g = hrExpGate_(b, 'exp.view'); if (g.fail) return g.fail; var ss = g.ss, month = String(b.month || ''), st = String(b.status || '').toUpperCase(), emp = String(b.empId || '').trim(), emps = hrAttEmps_(ss);
  var list = hrExpClaims_(ss).filter(function(c){ return (!month || c.month === month) && (!st || c.status === st) && (!emp || c.empId === emp); }).sort(function(a, c){ return a.claimId < c.claimId ? 1 : -1; });
  var vc = hrExpViewCtx_(ss, emps);
  return { ok:true, claims:list.map(function(c){ var o = hrExpClaimView_(ss, c, emps, vc); delete o.entries; return o; }) };
}
function hrExpClaim(b){
  var g = hrExpGate_(b, 'exp.view'); if (g.fail) return g.fail; var ss = g.ss, c = hrExpClaims_(ss).filter(function(x){ return x.claimId === String(b.claimId || ''); })[0]; if (!c) return { ok:false, error:'Claim not found' };
  var o = hrExpClaimView_(ss, c), cats = hrExpCats_(ss); o.entries.forEach(function(e){ e.kind = (cats[e.category] || {}).kind || ''; });
  o.advanceOutstanding = hrExpOutstanding_(hrExpAdvances_(ss), c.empId); o.link = hrExpLinks_(ss)[c.claimId] || null; o.hasManager = !!hrManagers_()[c.empId]; return { ok:true, claim:o };
}
function hrExpAct(b){
  return lockedRun_(function(){
    var act = String(b.act || ''), f = ExpCore.FLOW[act]; if (!f || act === 'submit' || act === 'withdraw') return { ok:false, error:'Unknown step' };
    var g = hrExpGate_(b, f.perm, false, true); if (g.fail) return g.fail; var ss = g.ss, a = g.a;
    var c = hrExpClaims_(ss).filter(function(x){ return x.claimId === String(b.claimId || ''); })[0]; if (!c) return { ok:false, error:'Claim not found' };
    if (act.indexOf('mgr') === 0 && !a.isAdmin && hrManagers_()[c.empId]) return { ok:false, error:'This claim belongs to the reporting manager of the employee' };
    try { return hrExpTransition_(ss, c, act, { actor:a.actor, empId:a.empId || '', isAdmin:a.isAdmin }, { note:b.note, channel:b.channel, adjustAdvance:b.adjustAdvance, payDate:b.payDate, mode:b.mode, ref:b.ref, cuts:b.cuts || [] }); } catch (e) { return { ok:false, error:String(e.message || e) }; }
  });
}
function hrExpAdvanceSave(b){
  return lockedRun_(function(){
    var g = hrExpGate_(b, 'exp.advance', false, true); if (g.fail) return g.fail; var ss = g.ss, a = g.a, emp = String(b.empId || '').trim(), amt = Number(b.amount), date = String(b.date || hrToday_());
    if (!hrExpEmp_(ss, emp)) return { ok:false, error:'Choose the employee' }; if (!(amt > 0)) return { ok:false, error:'Enter the advance amount' }; if (!AttCore.validDate(date)) return { ok:false, error:'Date must look like 2026-12-31' };
    if (!String(b.reason || '').trim()) return { ok:false, error:'Give a reason' };
    var id = hrPayNextId_(ss, 'Exp_Advances', 'AD'); hrAppend_(ss, 'Exp_Advances', [id, emp, ExpCore.r2(amt), date, String(b.reason).trim(), a.actor, 0, 'OPEN', hrExpNow_()]);
    hrAudit_(ss, 'EXP_ADVANCE', a.actor, id, null, { emp:emp, amount:amt }); return { ok:true, advId:id, message:'Advance ' + id + ' recorded' };
  });
}
function hrExpAdvanceCancel(b){
  return lockedRun_(function(){
    var g = hrExpGate_(b, 'exp.advance', false, true); if (g.fail) return g.fail; var ss = g.ss, a = g.a, adv = hrExpAdvances_(ss).filter(function(x){ return x.advId === String(b.advId || ''); })[0];
    if (!adv) return { ok:false, error:'Advance not found' }; if (adv.adjusted > 0) return { ok:false, error:'Part of this advance is already adjusted against a claim' };
    ss.getSheetByName('Exp_Advances').getRange(adv.line, 8).setValue('CANCELLED'); hrAudit_(ss, 'EXP_ADVANCE_CANCEL', a.actor, adv.advId, null, null); return { ok:true, message:'Advance cancelled' };
  });
}
function hrExpAdvances(b){
  var g = hrExpGate_(b, 'exp.view'); if (g.fail) return g.fail; var ss = g.ss, emps = hrAttEmps_(ss), emp = String(b.empId || '').trim();
  return { ok:true, advances:hrExpAdvances_(ss).filter(function(x){ return !emp || x.empId === emp; }).map(function(x){ delete x.line; x.name = (emps.map[x.empId] || {}).name || x.empId; x.open = ExpCore.r2(x.status === 'CANCELLED' ? 0 : x.amount - x.adjusted); return x; }) };
}
/* ───────── Accounts: what is due to be paid ───────── */
// approved claims waiting to be paid separately, earliest pay date first (bank details only for roles that may see them)
function hrExpDueRows_(ss, canBank, upto){
  var emps = hrAttEmps_(ss), cfg = hrCycleCfg_(ss), today = hrToday_(), rows = [];
  hrExpClaims_(ss).filter(function(c){ return c.status === 'VERIFIED' && c.channel !== 'PAYROLL'; }).forEach(function(c){
    var due = hrExpDue_(cfg, c.month, c.empId); if (upto && due && due > upto) return;
    var e = emps.map[c.empId] || {}, r = { claimId:c.claimId, empId:c.empId, name:e.name || c.empId, month:c.month, net:c.net, payDue:due, overdue:!!(due && due < today), verifiedAt:c.verAt };
    if (canBank) { var er = hrFindRow_(ss, 'HR_Employees', 0, c.empId), o = er ? hrEmpOut_(er.row, true) : {}, ac = String(o.accountNo || ''); r.bankName = o.bankName || ''; r.accountNo = ac; r.accountLast4 = ac ? ac.slice(-4) : ''; r.ifsc = o.ifsc || ''; r.accountHolder = o.accountHolder || ''; r.noBank = !ac || !o.ifsc; }
    rows.push(r);
  });
  return rows.sort(function(a, c){ return (a.payDue || '9999') < (c.payDue || '9999') ? -1 : (a.payDue || '9999') > (c.payDue || '9999') ? 1 : (a.claimId < c.claimId ? -1 : 1); });
}
function hrExpDue(b){
  var g = hrExpGate_(b, 'exp.view'); if (g.fail) return g.fail; var ss = g.ss, canBank = HrCore.can(g.a.perms, 'bank.view'), upto = String(b.upto || '');
  if (upto && !AttCore.validDate(upto)) return { ok:false, error:'Date must look like 2026-12-31' };
  var rows = hrExpDueRows_(ss, canBank, upto).map(function(r){ delete r.accountNo; return r; }), all = hrExpClaims_(ss), sum = function(l){ return ExpCore.r2(l.reduce(function(t, x){ return t + x.net; }, 0)); };
  var waitMgr = all.filter(function(c){ return c.status === 'SUBMITTED'; }), waitAcc = all.filter(function(c){ return c.status === 'MGR_APPROVED'; }), withSal = all.filter(function(c){ return c.status === 'VERIFIED' && c.channel === 'PAYROLL'; });
  return { ok:true, today:hrToday_(), canBank:canBank, rows:rows, total:sum(rows), overdue:rows.filter(function(r){ return r.overdue; }).length,
    waiting:{ manager:waitMgr.length, accounts:waitAcc.length, accountsAmount:ExpCore.r2(waitAcc.reduce(function(t, x){ return t + x.approved; }, 0)), withSalary:withSal.length } };
}
// pay several claims in one go with the same mode, date and bank reference (a bank batch has one UTR)
function hrExpPayBatch(b){
  return lockedRun_(function(){
    var g = hrExpGate_(b, 'exp.verify', false, true); if (g.fail) return g.fail; var ss = g.ss, a = g.a, ids = (b.claimIds || []).map(String);
    if (!ids.length) return { ok:false, error:'Tick the claims to pay' }; if (ids.length > 60) return { ok:false, error:'Pay at most 60 claims at a time (each takes a few seconds)' };
    if (ids.filter(function(x, i){ return ids.indexOf(x) !== i; }).length) return { ok:false, error:'A claim is ticked twice' };
    var all = hrExpClaims_(ss), picked = [];
    for (var i = 0; i < ids.length; i++) {
      var c = all.filter(function(x){ return x.claimId === ids[i]; })[0]; if (!c) return { ok:false, error:'Claim ' + ids[i] + ' not found' };
      if (c.status !== 'VERIFIED') return { ok:false, error:'Claim ' + c.claimId + ' is ' + c.status + ', not approved for payment - nothing was paid' };
      if (c.channel === 'PAYROLL') return { ok:false, error:'Claim ' + c.claimId + ' is set to be paid with salary - nothing was paid' };
      picked.push(c);
    }
    var done = [];
    try { picked.forEach(function(c){ var r = hrExpTransition_(ss, c, 'pay', { actor:a.actor, empId:a.empId || '', isAdmin:a.isAdmin }, { payDate:b.payDate, mode:b.mode, ref:b.ref, note:b.note }); if (!r.ok) throw new Error(r.error); done.push(c.claimId); }); }
    catch (e) { return { ok:false, error:String(e.message || e) + (done.length ? ' (already paid before this: ' + done.join(', ') + ')' : ' - nothing was paid') }; }
    return { ok:true, count:done.length, claimIds:done, message:done.length + ' claim' + (done.length === 1 ? '' : 's') + ' marked paid' };
  });
}
// rows for the bank/Excel sheet (full account numbers, only for roles that may see bank details and may pay)
function hrExpDueExport(b){
  var g = hrExpGate_(b, 'exp.verify'); if (g.fail) return g.fail; var ss = g.ss, canBank = HrCore.can(g.a.perms, 'bank.view'), upto = String(b.upto || '');
  var rows = hrExpDueRows_(ss, canBank, upto), head = ['Claim', 'Employee ID', 'Name', 'Claim month', 'Net amount', 'Pay by', 'Overdue'].concat(canBank ? ['Account holder', 'Bank', 'Account number', 'IFSC'] : []);
  var data = rows.map(function(r){ return [r.claimId, r.empId, r.name, r.month, r.net, r.payDue, r.overdue ? 'Yes' : ''].concat(canBank ? [r.accountHolder, r.bankName, r.accountNo, r.ifsc] : []); });
  hrAudit_(ss, 'EXP_DUE_EXPORT', g.a.actor, String(rows.length), null, { upto:upto });
  return { ok:true, header:head, rows:data, total:ExpCore.r2(rows.reduce(function(t, x){ return t + x.net; }, 0)) };
}

// payroll calls this once a person's salary is fully paid: the reimbursement claims inside it become PAID (no lock - the caller holds it)
function expPayrollMarkPaid_(ss, items, payDate, ref, actor){
  var claims = hrExpClaims_(ss), plan = [];
  for (var i = 0; i < items.length; i++) {
    var c = claims.filter(function(x){ return x.claimId === String(items[i].claimId); })[0];
    if (!c) return { ok:false, error:'Claim ' + items[i].claimId + ' not found' }; if (c.status === 'PAID') continue;
    if (c.status !== 'VERIFIED' || c.channel !== 'PAYROLL') return { ok:false, error:'Claim ' + c.claimId + ' is ' + c.status + ' and cannot be marked paid' };
    plan.push(c);
  }
  plan.forEach(function(c){ c.status = 'PAID'; c.paidBy = actor; c.paidAt = hrExpNow_(); c.payRef = ref; c.payMode = 'PAYROLL'; c.payDate = payDate; c.paidAmount = c.net; hrExpPutClaim_(ss, c); });
  if (plan.length) hrAudit_(ss, 'EXP_PAID_PAYROLL', actor, plan.map(function(c){ return c.claimId; }).join(','), null, { ref:ref });
  return { ok:true, count:plan.length };
}
function hrExpReport(b){
  var g = hrExpGate_(b, 'exp.view'); if (g.fail) return g.fail; var ss = g.ss, month = String(b.month || ''), emps = hrAttEmps_(ss), claims = hrExpClaims_(ss).filter(function(c){ return !month || c.month === month; }), per = {}, st = {};
  claims.forEach(function(c){ var p = per[c.empId] = per[c.empId] || { empId:c.empId, name:(emps.map[c.empId] || {}).name || c.empId, claimed:0, allowed:0, approved:0, net:0, paid:0 }; p.claimed += c.claimed; p.allowed += c.allowed; p.approved += c.approved; p.net += c.net; p.paid += c.status === 'PAID' ? c.paidAmount : 0;
    var s = st[c.status] = st[c.status] || { count:0, amount:0 }; s.count++; s.amount += c.status === 'SUBMITTED' ? c.allowed : c.approved; });
  Object.keys(per).forEach(function(k){ ['claimed', 'allowed', 'approved', 'net', 'paid'].forEach(function(f){ per[k][f] = ExpCore.r2(per[k][f]); }); }); Object.keys(st).forEach(function(k){ st[k].amount = ExpCore.r2(st[k].amount); });
  var advs = hrExpAdvances_(ss), out = {}; advs.forEach(function(a){ if (a.status === 'CANCELLED') return; var o = ExpCore.r2(a.amount - a.adjusted); if (o > 0) out[a.empId] = ExpCore.r2((out[a.empId] || 0) + o); });
  return { ok:true, month:month, byEmployee:Object.keys(per).map(function(k){ return per[k]; }), byStatus:st, advancesOutstanding:Object.keys(out).map(function(k){ return { empId:k, name:(emps.map[k] || {}).name || k, outstanding:out[k] }; }) };
}
function hrExpExport(b){
  var g = hrExpGate_(b, 'exp.view'); if (g.fail) return g.fail; var ss = g.ss, month = String(b.month || ''), emps = hrAttEmps_(ss);
  var claims = hrExpClaims_(ss).filter(function(c){ return !month || c.month === month; }), ids = {}; claims.forEach(function(c){ ids[c.claimId] = 1; });
  var cl = [['Claim', 'Employee ID', 'Name', 'Month', 'Status', 'Claimed', 'Allowed', 'Approved', 'Advance adjusted', 'Net payable', 'Channel', 'Manager', 'Verified by', 'Paid by', 'Pay date', 'Reference', 'Paid amount']];
  claims.forEach(function(c){ cl.push([c.claimId, c.empId, (emps.map[c.empId] || {}).name || '', c.month, c.status, c.claimed, c.allowed, c.approved, c.advanceAdj, c.net, c.channel, c.mgrBy, c.verBy, c.paidBy, c.payDate, c.payRef, c.paidAmount]); });
  var en = [['Claim', 'Entry', 'Employee ID', 'Date', 'Category', 'City', 'Km', 'Vehicle', 'Claimed', 'Allowed', 'How worked out', 'Bill no', 'Bill photo', 'Remarks']];
  hrExpEntries_(ss).filter(function(e){ return ids[e.claimId]; }).forEach(function(e){ en.push([e.claimId, e.entryId, e.empId, e.date, e.category, e.city, e.qty, e.vehicle, e.claimed, e.allowed, e.basis, e.billNo, e.billLink, e.remarks]); });
  var ad = [['Advance', 'Employee ID', 'Name', 'Amount', 'Date', 'Reason', 'Given by', 'Adjusted', 'Open', 'Status']];
  hrExpAdvances_(ss).forEach(function(a){ ad.push([a.advId, a.empId, (emps.map[a.empId] || {}).name || '', a.amount, a.date, a.reason, a.givenBy, a.adjusted, a.status === 'CANCELLED' ? 0 : ExpCore.r2(a.amount - a.adjusted), a.status]); });
  hrAudit_(ss, 'EXPORT', g.a.actor, 'expenses ' + (month || 'all'), null, { claims:claims.length });
  return { ok:true, month:month, claims:cl, entries:en, advances:ad };
}
