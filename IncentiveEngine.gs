// ═══════════════════════════════════════════════════════════════════════════
// KRAVINS SALES FORCE INCENTIVE ENGINE  (DEV)  -  independent of the Trade Scheme engine
// Part A: IncentiveCore  = pure calculation (no Google calls)  ->  tested in Node
// Part B: sheet glue + endpoints                               ->  tested with in-memory sheets
// Everything an admin configures is DATA (a definition row), never code.
// ═══════════════════════════════════════════════════════════════════════════
var INCENTIVE_VERSION = '2026.12.22-inc1';

var IncentiveCore = (function(){
  function r2(n){ return Math.round((Number(n) + 1e-9) * 100) / 100; }
  function pad(n){ return (n < 10 ? '0' : '') + n; }
  function ymd(y,m,d){ return y + '-' + pad(m) + '-' + pad(d); }
  function daysIn(y,m){ return new Date(Date.UTC(y, m, 0)).getUTCDate(); }

  // ── periods: key -> {from,to} inclusive; keys: DAILY 2026-12-22, WEEKLY 2026-W52, MONTHLY 2026-12, QUARTERLY 2026-Q4, HALF 2026-H2, ANNUAL 2026, CUSTOM start|end
  function validYmd(y,mo,d){ return mo >= 1 && mo <= 12 && d >= 1 && d <= daysIn(y,mo); }
  function periodRange(type, key){
    var m;
    if (type === 'DAILY' && (m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(key)) && validYmd(+m[1],+m[2],+m[3])) return { from:key, to:key };
    if (type === 'MONTHLY' && (m = /^(\d{4})-(\d{2})$/.exec(key)) && validYmd(+m[1],+m[2],1)) return { from:ymd(+m[1],+m[2],1), to:ymd(+m[1],+m[2],daysIn(+m[1],+m[2])) };
    if (type === 'QUARTERLY' && (m = /^(\d{4})-Q([1-4])$/.exec(key))) { var q=+m[2], sm=(q-1)*3+1; return { from:ymd(+m[1],sm,1), to:ymd(+m[1],sm+2,daysIn(+m[1],sm+2)) }; }
    if (type === 'HALF' && (m = /^(\d{4})-H([12])$/.exec(key))) return +m[2]===1 ? { from:ymd(+m[1],1,1), to:ymd(+m[1],6,30) } : { from:ymd(+m[1],7,1), to:ymd(+m[1],12,31) };
    if (type === 'ANNUAL' && (m = /^(\d{4})$/.exec(key))) return { from:ymd(+m[1],1,1), to:ymd(+m[1],12,31) };
    if (type === 'WEEKLY' && (m = /^(\d{4})-W(\d{2})$/.exec(key)) && +m[2] >= 1 && +m[2] <= 53) { // ISO week, Monday start
      var y=+m[1], w=+m[2], jan4=new Date(Date.UTC(y,0,4)), dow=(jan4.getUTCDay()+6)%7, mon=new Date(jan4.getTime()-dow*86400000+(w-1)*7*86400000), sun=new Date(mon.getTime()+6*86400000);
      var f=function(d){return ymd(d.getUTCFullYear(),d.getUTCMonth()+1,d.getUTCDate());}; return { from:f(mon), to:f(sun) }; }
    if (type === 'CUSTOM' && (m = /^(\d{4}-\d{2}-\d{2})\|(\d{4}-\d{2}-\d{2})$/.exec(key)) && m[1] <= m[2] && periodRange('DAILY',m[1]) && periodRange('DAILY',m[2])) return { from:m[1], to:m[2] };
    return null;
  }
  function periodKeyFor(type, date){
    var m = /^(\d{4})-(\d{2})-(\d{2})/.exec(date); if (!m) return null; var y=+m[1], mo=+m[2];
    if (type==='DAILY') return m[0]; if (type==='MONTHLY') return y+'-'+m[2]; if (type==='ANNUAL') return ''+y;
    if (type==='QUARTERLY') return y+'-Q'+(Math.floor((mo-1)/3)+1); if (type==='HALF') return y+'-H'+(mo<=6?1:2);
    if (type==='WEEKLY'){ var d=new Date(Date.UTC(y,mo-1,+m[3])), day=(d.getUTCDay()+6)%7; d=new Date(d.getTime()+(3-day)*86400000); var fy=d.getUTCFullYear(), j1=new Date(Date.UTC(fy,0,4)); var wk=1+Math.round(((d.getTime()-j1.getTime())/86400000-3+((j1.getUTCDay()+6)%7))/7); return fy+'-W'+pad(wk); }
    return null;
  }

  // ── unit conversion: ordered rules {pattern, boxes, cartons} per 1 unit of SKU; first match wins
  function unitFactors(code, rules){
    for (var i = 0; i < (rules||[]).length; i++) {
      var r = rules[i]; if (r.pattern && new RegExp(r.pattern).test(code)) return { boxes: Number(r.boxes)||0, cartons: Number(r.cartons)||0 };
    }
    return { boxes:0, cartons:0 };
  }

  // ── facts: order lines -> qualifying contributions (one per order line, de-duplicated by txnId)
  // orders: [{orderId,date,status,empId,buyerId,distributor,code,qty,value,line}]  basis: BOOKED|ACCEPTED|DISPATCHED
  // dispatchDates: {orderId: 'yyyy-mm-dd'} (optional; used for DISPATCHED)
  function statusCounts(status, basis){
    var s = String(status||'').toLowerCase();
    if (s === 'cancelled' || s === 'rejected') return false;
    if (basis === 'DISPATCHED') return s === 'dispatched';
    if (basis === 'ACCEPTED')   return s === 'accepted' || s === 'dispatched';
    return true; // BOOKED: everything not cancelled/rejected
  }
  // extra (all optional): { acceptedDates:{oid:date}, acceptedQty:{oid:{code:qty}}, paidOrders:{oid:true}, paymentRule:'ANY'|'FULLY_PAID' }
  function buildFacts(orders, basis, range, products, unitRules, dispatchDates, extra){
    var seen = {}, out = [], ex = extra || {}, fullyPaid = ex.paymentRule === 'FULLY_PAID';
    (orders||[]).forEach(function(o){
      if (!statusCounts(o.status, basis)) return;
      if (fullyPaid && !(ex.paidOrders && ex.paidOrders[o.orderId])) return;       // payment gate: only fully paid bills count
      var d = o.date;
      if (basis === 'DISPATCHED' && dispatchDates && dispatchDates[o.orderId]) d = dispatchDates[o.orderId];
      else if (basis === 'ACCEPTED' && ex.acceptedDates && ex.acceptedDates[o.orderId]) d = ex.acceptedDates[o.orderId];
      if (!d || d < range.from || d > range.to) return;
      var txn = o.orderId + '|' + o.code + '|' + (o.line == null ? '' : o.line);
      if (seen[txn]) return; seen[txn] = 1;
      var p = (products && products[o.code]) || {}, f = unitFactors(o.code, unitRules), q = Number(o.qty)||0, val = o.value != null ? Number(o.value) : 0;
      // accepted / dispatched bases count only the quantity the distributor accepted (partial acceptance)
      if ((basis === 'ACCEPTED' || basis === 'DISPATCHED') && ex.acceptedQty && ex.acceptedQty[o.orderId] && ex.acceptedQty[o.orderId][o.code] !== undefined && q > 0) {
        var aq = Number(ex.acceptedQty[o.orderId][o.code]); if (aq >= 0 && aq <= q) { val = val * aq / q; q = aq; } }
      out.push({ txnId:txn, orderId:o.orderId, date:d, empId:o.empId, buyerId:o.buyerId, distributor:o.distributor||'', code:o.code,
        qty:q, value:r2(val), boxes:q*f.boxes, cartons:q*f.cartons, flavour:p.flavour||'', group:p.group||'' });
    });
    return out;
  }
  function matches(f, flt){
    if (!flt) return true;
    if (flt.skus && flt.skus.length && flt.skus.indexOf(f.code) < 0) return false;
    if (flt.skuRegex && !new RegExp(flt.skuRegex).test(f.code)) return false;
    if (flt.flavours && flt.flavours.length && flt.flavours.indexOf(f.flavour) < 0) return false;
    if (flt.groups && flt.groups.length && flt.groups.indexOf(f.group) < 0) return false;
    if (flt.distributors && flt.distributors.length && flt.distributors.indexOf(f.distributor) < 0) return false;
    return true;
  }

  // ── metrics. def: {type, filter}. ctx: {target, newRetailers:[{buyerId,addedBy,addedAt,status}], firstOrderValue:{}, empId, range, prior:{metricName:value}}
  function distinct(arr){ var s={}, n=0; arr.forEach(function(x){ if(x!=null && x!=='' && !s[x]){ s[x]=1; n++; } }); return n; }
  // A new-retailer / new-distributor credit belongs to the employee who added it. For a team (manager) it belongs to any member of the team.
  function ownerMatch(owner, ctx){ owner = String(owner||'').trim(); return !!owner && (owner === ctx.empId || (ctx.members && ctx.members.indexOf(owner) >= 0)); }
  function metricValue(def, facts, ctx){
    var fl = facts.filter(function(f){ return matches(f, def.filter); }), t = def.type, i, s = 0;
    if (t === 'SALES_VALUE') { fl.forEach(function(f){ s += f.value; }); return r2(s); }
    if (t === 'UNITS')   { fl.forEach(function(f){ s += f.qty; }); return s; }
    if (t === 'BOXES')   { fl.forEach(function(f){ s += f.boxes; }); return s; }
    if (t === 'CARTONS') { fl.forEach(function(f){ s += f.cartons; }); return s; }
    if (t === 'ORDERS')  return distinct(fl.map(function(f){ return f.orderId; }));
    if (t === 'RETAILERS_BILLED') return distinct(fl.map(function(f){ return f.buyerId; }));
    if (t === 'TARGET_PCT') { var base = metricValue({ type: def.of || 'SALES_VALUE', filter: def.filter }, facts, ctx), tg = Number(ctx && ctx.target) || 0; return tg > 0 ? Math.floor(base / tg * 10000 + 1e-9) / 100 : 0; }   // truncated, never rounded up: 89.9999% must not reach the 90% slab
    if (t === 'NEW_RETAILERS') {
      var seen = {}, n = 0, rg = ctx.range, minV = Number(def.minFirstOrder)||0;
      (ctx.newRetailers||[]).forEach(function(p){
        if (seen[p.buyerId] || !ownerMatch(p.addedBy, ctx) || String(p.status||'Active').toLowerCase() !== 'active') return;
        var d = String(p.addedAt||'').slice(0,10); if (d < rg.from || d > rg.to) return;
        if (minV > 0 && !((ctx.firstOrderValue||{})[p.buyerId] >= minV)) return;
        seen[p.buyerId] = 1; n++; });
      return n;
    }
    if (t === 'NEW_DISTRIBUTORS') {
      // One claim per distributor. It counts in the period in which it first meets EVERY condition the admin required
      // (approval / agreement / first order / first dispatch / minimum first-order value). Withdrawn or rejected ones never count.
      var sd = {}, cnt = 0, rq = (def.require || []).slice(), mn = Number(def.minFirstOrder)||0, rr = ctx.range;
      if (mn > 0 && rq.indexOf('FIRST_ORDER') < 0) rq.push('FIRST_ORDER');
      (ctx.newDistributors||[]).forEach(function(p){
        if (sd[p.distId] || !ownerMatch(p.appointedBy, ctx)) return;
        var st = String(p.status||'Active').toLowerCase(); if (st === 'withdrawn' || st === 'rejected') return;
        var need = { APPROVED:p.approvedDate, AGREEMENT:p.agreementDate, FIRST_ORDER:p.firstOrderDate, FIRST_DISPATCH:p.firstDispatchDate }, d = String(p.appointedDate||'').slice(0,10), ok = true;
        rq.forEach(function(k){ var x = String(need[k]||'').slice(0,10); if (!x) { ok = false; return; } if (x > d) d = x; });
        if (!ok || !d || d < rr.from || d > rr.to) return;
        if (mn > 0 && !(Number(p.firstOrderValue) >= mn)) return;
        sd[p.distId] = 1; cnt++; });
      return cnt;
    }
    throw new Error('Unknown metric type: ' + t);
  }
  function cmp(a, op, b){
    switch(op){ case '>=': return a >= b; case '>': return a > b; case '<=': return a <= b; case '<': return a < b; case '==': return a === b; default: throw new Error('Unknown comparison: ' + op); }
  }
  function conditionsMet(cond, vals){
    if (!cond || !cond.items || !cond.items.length) return { met:true, failed:[] };
    var res = cond.items.map(function(c){
      if (c.items) { var sub = conditionsMet(c, vals); return { ok:sub.met, why:sub.failed.join('; ') }; }
      if (!(c.metric in vals)) throw new Error('Condition uses unknown metric: ' + c.metric);
      var ok = cmp(vals[c.metric], c.cmp, Number(c.value)); return { ok:ok, why: c.metric + ' ' + vals[c.metric] + ' is not ' + c.cmp + ' ' + c.value }; });
    var met = (cond.op === 'OR') ? res.some(function(x){return x.ok;}) : res.every(function(x){return x.ok;});
    return { met:met, failed: met ? [] : res.filter(function(x){return !x.ok;}).map(function(x){return x.why;}) };
  }

  // ── benefits. b: {type, metric, base?, slabs, method, rate, amount, every, above, threshold}
  function sortSlabs(sl){ return sl.slice().sort(function(a,b){ return a.from - b.from; }); }
  function calcBenefit(b, vals){
    if (!(b.metric in vals)) throw new Error('Benefit uses unknown metric: ' + b.metric);
    var m = vals[b.metric], baseName = b.base || b.metric;
    if (!(baseName in vals)) throw new Error('Benefit base is an unknown metric: ' + baseName);
    var base = vals[baseName], out = { amount:0, reached:null, next:null, explanation:'' }, sl, i;
    if (b.type === 'FIXED_IF_MET') { var ok = m >= Number(b.threshold||0); out.amount = ok ? Number(b.amount) : 0; out.explanation = ok ? 'Target met' : 'Target not met'; return out; }
    if (b.type === 'PER_UNIT')     { out.amount = r2(Number(b.rate) * m); out.explanation = b.rate + ' x ' + m; return out; }
    if (b.type === 'EVERY_N')      { var k = Math.floor(m / Number(b.every)); out.amount = r2(k * Number(b.amount)); out.explanation = k + ' x ' + b.amount + ' (every ' + b.every + ')'; return out; }
    if (b.type === 'PERCENT')      { var ab = Math.max(0, base - Number(b.above||0)); out.amount = r2(ab * Number(b.pct) / 100); out.explanation = b.pct + '% of ' + ab + (b.above ? ' (sales above ' + b.above + ')' : ''); return out; }
    if (b.type === 'SLAB_FIXED' || b.type === 'SLAB_PERCENT' || b.type === 'SLAB_PER_UNIT') {
      sl = sortSlabs(b.slabs || []); var reached = null, next = null;
      for (i = 0; i < sl.length; i++) { if (m >= sl[i].from) reached = sl[i]; else { next = sl[i]; break; } }
      out.reached = reached; out.next = next;
      if (!reached) { out.explanation = 'Below first slab'; return out; }
      var method = b.method || 'RETROSPECTIVE';
      if (b.type === 'SLAB_FIXED') { out.amount = Number(reached.value); out.explanation = 'Slab from ' + reached.from + ' pays ' + reached.value; return out; }
      var unit = b.type === 'SLAB_PERCENT' ? base : m, factor = b.type === 'SLAB_PERCENT' ? 0.01 : 1;
      if (method === 'RETROSPECTIVE') { out.amount = r2(unit * Number(reached.value) * factor); out.explanation = 'Whole ' + unit + ' at ' + reached.value + (b.type==='SLAB_PERCENT'?'%':' per unit'); }
      else { // INCREMENTAL: each band at its own rate; for percent the bands are measured on the metric and applied to the same share of base
        var tot = 0; for (i = 0; i < sl.length; i++) { var lo = sl[i].from, hi = i+1 < sl.length ? sl[i+1].from : Infinity;
          if (m > lo) { var band = Math.min(m, hi) - lo, share = m > 0 ? band / m : 0; tot += (b.type === 'SLAB_PERCENT' ? base * share : band) * Number(sl[i].value) * factor; } }
        out.amount = r2(tot); out.explanation = 'Incremental across slabs'; }
      return out;
    }
    throw new Error('Unknown benefit type: ' + b.type);
  }
  function benefitAt(b, vals, metricName, atValue){ var v = {}; Object.keys(vals).forEach(function(k){ v[k] = vals[k]; }); v[metricName] = atValue; if (b.base && b.base === metricName) v[b.base] = atValue; return calcBenefit(b, v).amount; }

  // ── full run for one employee & one period
  function run(def, facts, ctx){
    var vals = {}, names = Object.keys(def.metrics || {}), i;
    names.forEach(function(n){ vals[n] = metricValue(def.metrics[n], facts, ctx); });
    var gate = conditionsMet(def.conditions, vals), res = { metrics:vals, conditionsMet:gate.met, failed:gate.failed, amount:0, benefits:[], capped:false, next:null, potential:null, explanation:'' };
    if (def.minThreshold && !(cmp(vals[def.minThreshold.metric], '>=', Number(def.minThreshold.value)))) { res.explanation = 'Below minimum qualifying threshold'; return res; }
    if (!gate.met) { res.explanation = 'Conditions not met: ' + gate.failed.join('; '); return res; }
    var total = 0;
    (def.benefits || []).forEach(function(b){
      var o = calcBenefit(b, vals); total += o.amount;
      var bi = { type:b.type, metric:b.metric, amount:o.amount, explanation:o.explanation, reached:o.reached };
      if (o.next) { bi.needed = r2(o.next.from - vals[b.metric]); bi.nextAt = o.next.from; bi.potential = r2(benefitAt(b, vals, b.metric, o.next.from) - o.amount); }
      res.benefits.push(bi);
    });
    total = r2(total);
    if (def.cap != null && total > Number(def.cap)) { total = Number(def.cap); res.capped = true; }
    res.amount = total;
    var nx = res.benefits.filter(function(x){ return x.needed != null; }).sort(function(a,b){ return a.needed - b.needed; })[0];
    if (nx) res.next = { metric:nx.metric, needed:nx.needed, nextAt:nx.nextAt, extraIncentive:nx.potential };
    res.explanation = res.benefits.map(function(x){ return x.explanation; }).join('; ');
    return res;
  }
  // ── definition validation (used before save / activate)
  function validateDef(def){
    var errs = [];
    if (!def || typeof def !== 'object') return ['Definition is missing'];
    var names = Object.keys(def.metrics || {});
    if (!names.length) errs.push('At least one metric is needed');
    var types = ['SALES_VALUE','UNITS','BOXES','CARTONS','ORDERS','RETAILERS_BILLED','TARGET_PCT','NEW_RETAILERS','NEW_DISTRIBUTORS'];
    names.forEach(function(n){ if (types.indexOf(def.metrics[n].type) < 0) errs.push('Metric ' + n + ': unknown type ' + def.metrics[n].type); });
    if (!(def.benefits || []).length) errs.push('At least one benefit is needed');
    var btypes = ['FIXED_IF_MET','PER_UNIT','EVERY_N','PERCENT','SLAB_FIXED','SLAB_PERCENT','SLAB_PER_UNIT'];
    (def.benefits || []).forEach(function(b, i){
      if (btypes.indexOf(b.type) < 0) errs.push('Benefit ' + (i+1) + ': unknown type ' + b.type);
      if (names.indexOf(b.metric) < 0) errs.push('Benefit ' + (i+1) + ': metric "' + b.metric + '" is not defined');
      if (b.base && names.indexOf(b.base) < 0) errs.push('Benefit ' + (i+1) + ': base "' + b.base + '" is not defined');
      if (/^SLAB_/.test(b.type)) { var sl = b.slabs || []; if (!sl.length) errs.push('Benefit ' + (i+1) + ': slabs are needed');
        var seen = {}; sl.forEach(function(s){ if (seen[s.from]) errs.push('Benefit ' + (i+1) + ': two slabs start at ' + s.from); seen[s.from] = 1; if (!(Number(s.value) >= 0)) errs.push('Benefit ' + (i+1) + ': slab value must be 0 or more'); });
        if (b.method && ['RETROSPECTIVE','INCREMENTAL'].indexOf(b.method) < 0) errs.push('Benefit ' + (i+1) + ': method must be RETROSPECTIVE or INCREMENTAL');
        if (b.type === 'SLAB_FIXED' && b.method === 'INCREMENTAL') errs.push('Benefit ' + (i+1) + ': a fixed-amount slab cannot be incremental'); }
      if (b.type === 'EVERY_N' && !(Number(b.every) > 0)) errs.push('Benefit ' + (i+1) + ': "every" must be above 0');
    });
    (function walk(c){ if (!c) return; (c.items||[]).forEach(function(x){ if (x.items) walk(x); else if (names.indexOf(x.metric) < 0) errs.push('Condition uses undefined metric "' + x.metric + '"'); }); })(def.conditions);
    if (def.paymentRule && ['ANY','FULLY_PAID'].indexOf(def.paymentRule) < 0) errs.push('Payment rule must be ANY or FULLY_PAID');
    if (def.cap != null && !(Number(def.cap) >= 0)) errs.push('Maximum payout must be 0 or more');
    return errs;
  }
  return { r2:r2, periodRange:periodRange, periodKeyFor:periodKeyFor, unitFactors:unitFactors, buildFacts:buildFacts, matches:matches,
           metricValue:metricValue, conditionsMet:conditionsMet, calcBenefit:calcBenefit, run:run, validateDef:validateDef };
})();

// ───────────── Part B: sheets and endpoints (Apps Script) ─────────────
var INC_TABS = {
  'Incentive_Schemes':  ['Code','Name','Description','Status','Priority','Start','End','PeriodType','Basis','Scope','Definition','Version','TargetSource','CreatedBy','CreatedAt','ApprovedBy','UpdatedBy','UpdatedAt'],
  'Incentive_Versions': ['Code','Version','Definition','Scope','ChangedBy','ChangedAt'],
  'Incentive_Targets':  ['Code','EmpId','Period','Target','Note'],
  'Incentive_Units':    ['Pattern','Boxes','Cartons','Note'],
  'Incentive_Results':  ['Key','Code','Version','EmpId','PeriodType','Period','Basis','Metrics','Amount','Explanation','Status','CalcAt','CalcBy'],
  'Incentive_Txn':      ['Key','Code','Period','EmpId','TxnId','OrderId','Date','Qty','Boxes','Cartons','Value'],
  'Incentive_Payments': ['OrderID','InvoiceNo','InvoiceAmount','PaidAmount','PaidDate','Status','Reference','RecordedBy'],
  'Incentive_Audit':    ['Time','Code','Action','Actor','Before','After'],
  'Distributor_Appointments': ['DistID','AppointedBy','AppointedDate','ApprovedDate','AgreementDate','Status','Notes','RecordedBy','RecordedAt']
};
var INC_STATUSES = ['Draft','Pending Approval','Scheduled','Active','Suspended','Expired','Withdrawn'];
function incAdminOk_(pin){ return String(pin||'').trim() === (PropertiesService.getScriptProperties().getProperty('ADMIN_PIN') || '0000'); }
function incMakerChecker_(){ return PropertiesService.getScriptProperties().getProperty('INCENTIVE_MAKER_CHECKER') === 'Y'; }
function incLocked_(fn){ var lock = LockService.getScriptLock(); if (!lock.tryLock(25000)) return { ok:false, retry:true, error:'Busy - please try again' }; try { return fn(); } finally { lock.releaseLock(); } }
function incD_(v){ return v instanceof Date ? Utilities.formatDate(v,'Asia/Kolkata','yyyy-MM-dd') : String(v||'').slice(0,10); }
// Sheets turns text like 2026-12 into a date. Read it back as the original period text (type decides month vs day).
function incPer_(v,type){ return v instanceof Date ? Utilities.formatDate(v,'Asia/Kolkata', String(type)==='DAILY'?'yyyy-MM-dd':'yyyy-MM') : String(v); }
function incPerMatch_(v, key){ return String(v) === key || incPer_(v,'MONTHLY') === key || incPer_(v,'DAILY') === key; }
function incToday_(){ return Utilities.formatDate(new Date(),'Asia/Kolkata','yyyy-MM-dd'); }
function incAudit_(ss, code, action, actor, before, after){ ss.getSheetByName('Incentive_Audit').appendRow([new Date(), code, action, actor, before ? String(before).slice(0,1500) : '', after ? String(after).slice(0,1500) : '']); }
function incRows_(ss, name){ var sh = ss.getSheetByName(name); return sh && sh.getLastRow() > 1 ? sh.getRange(2,1,sh.getLastRow()-1,INC_TABS[name].length).getValues() : []; }
function incJson_(t, dflt){ try { return t ? JSON.parse(t) : dflt; } catch(e){ return dflt; } }

// Creates the tabs and seeds the unit-conversion rules (data) once. Never overwrites.
function setupIncentiveSheets(){
  var ss = SpreadsheetApp.openById(SHEET_ID), created = [];
  Object.keys(INC_TABS).forEach(function(n){
    if (ss.getSheetByName(n)) return;
    var sh = ss.insertSheet(n); sh.getRange(1,1,1,INC_TABS[n].length).setValues([INC_TABS[n]]).setFontWeight('bold'); sh.setFrozenRows(1); created.push(n);
  });
  var u = ss.getSheetByName('Incentive_Units');
  if (u.getLastRow() < 2) {
    [['B001WC$',9,1,'16g Display Box carton = 9 boxes'],['B002WC$',10,1,'16g Dangler carton = 10 danglers'],['B004WC$',6,1,'250g Display Box carton = 6 boxes'],
     ['B005WC$',9,1,'150g Display Box carton = 9 boxes'],['B006WC$',9,1,'20g Display Box carton = 9 boxes'],['WC$',0,1,'Any other carton (counted as a carton only)'],
     ['B00\\d$',1,0,'Display Box / Dangler / Refill pack = 1 box']].forEach(function(r){ u.appendRow(r); });
  }
  return { ok:true, created:created, version:INCENTIVE_VERSION };
}

function incLoadUnits_(ss){ return incRows_(ss,'Incentive_Units').filter(function(r){return r[0];}).map(function(r){ return { pattern:String(r[0]), boxes:Number(r[1])||0, cartons:Number(r[2])||0 }; }); }
function incLoadProducts_(ss){ var p = {}, sh = ss.getSheetByName('Master_Products'); if (!sh || sh.getLastRow() < 2) return p;
  sh.getRange(2,1,sh.getLastRow()-1,Math.min(7, sh.getLastColumn())).getValues().forEach(function(r){ if (r[0]) p[String(r[0])] = { name:String(r[1]||''), group:String(r[2]||''), flavour:String(r[6]||'') }; }); return p; }
function incSchemeOut_(r, i){
  return { code:String(r[0]), name:String(r[1]), description:String(r[2]||''), status:String(r[3]), priority:Number(r[4])||999, start:incD_(r[5]), end:incD_(r[6]),
    periodType:String(r[7]||'MONTHLY'), basis:String(r[8]||'DISPATCHED'), scope:incJson_(r[9],{employees:'ALL'}), definition:incJson_(r[10],{}), version:Number(r[11])||1,
    targetSource:String(r[12]||'NONE'), createdBy:String(r[13]||''), createdAt:String(r[14]||''), approvedBy:String(r[15]||''), _line:i+2 };
}
function incLoadSchemes_(ss){ return incRows_(ss,'Incentive_Schemes').filter(function(r){return r[0];}).map(incSchemeOut_); }

// Orders -> flat lines. Uses the live Orders layout: 1 OrderID, 2 Date, 4 Status, 5 SalesmanID, 7 BuyerID, 11 Code, 13 Qty, 15 Line total, 20 Distributor.
function incLoadOrders_(ss){
  var sh = ss.getSheetByName('Orders'); if (!sh || sh.getLastRow() < 2) return [];
  var rows = sh.getRange(2,1,sh.getLastRow()-1,20).getValues(), out = [];
  rows.forEach(function(r, i){ if (!r[0]) return; out.push({ orderId:String(r[0]), date:incD_(r[1]), status:String(r[3]||''), empId:String(r[4]||'').trim(), buyerId:String(r[6]||''), code:String(r[10]||''), qty:Number(r[12])||0, value:Number(r[14])||0, distributor:String(r[19]||''), line:i }); });
  return out;
}
// Acceptance / dispatch moments come from Order_Status_Log (written by the distributor console actions). Orders older than the log fall back to the order date.
function incStatusInfo_(ss){
  var info = { acceptedDates:{}, acceptedQty:{} }, sh = ss.getSheetByName('Order_Status_Log'); if (!sh || sh.getLastRow() < 2) return info;
  sh.getRange(2,1,sh.getLastRow()-1,6).getValues().forEach(function(r){
    var oid = String(r[0]||''); if (!oid) return;
    if (String(r[1]) === 'Accepted') { if (!info.acceptedDates[oid]) info.acceptedDates[oid] = incD_(r[2]); var q = incJson_(r[5], null); if (q && q.acceptedQtys) info.acceptedQty[oid] = q.acceptedQtys; }
  }); return info; }
function incPaidOrders_(ss){ var m = {}, sh = ss.getSheetByName('Incentive_Payments'); if (!sh || sh.getLastRow() < 2) return m;
  sh.getRange(2,1,sh.getLastRow()-1,8).getValues().forEach(function(r){ var oid = String(r[0]||''); if (!oid) return; var inv = Number(r[2])||0, paid = Number(r[3])||0, st = String(r[5]||'').toLowerCase();
    if (st === 'paid' || (inv > 0 && paid >= inv)) m[oid] = true; else if (st === 'unpaid' || st === 'partial') delete m[oid]; }); return m; }
function incDispatchDates_(ss){ var m = {}, sh = ss.getSheetByName('Dispatch_Details'); if (!sh || sh.getLastRow() < 2) return m;
  sh.getRange(2,1,sh.getLastRow()-1,Math.min(10, sh.getLastColumn())).getValues().forEach(function(r){ if (r[0] && r[8]) m[String(r[0])] = incD_(r[8]); }); return m; }
// ── new-distributor appointments: one row per distributor (a distributor can be claimed by one employee only) ──
function incNewDistributors_(ss, orders, dispatchDates){
  var sh = ss.getSheetByName('Distributor_Appointments'); if (!sh || sh.getLastRow() < 2) return [];
  var firstOrd = {}, firstDisp = {};
  (orders || []).forEach(function(o){ var st = String(o.status||'').toLowerCase(); if (!o.distributor || st === 'cancelled' || st === 'rejected' || !o.date) return;
    var d = o.distributor; if (!firstOrd[d] || o.date < firstOrd[d].date) firstOrd[d] = { date:o.date, orderId:o.orderId };
    var dd = (dispatchDates && dispatchDates[o.orderId]) || ''; if (dd && (!firstDisp[d] || dd < firstDisp[d])) firstDisp[d] = dd; });
  var firstVal = {}; Object.keys(firstOrd).forEach(function(d){ var t = 0; (orders||[]).forEach(function(o){ if (o.orderId === firstOrd[d].orderId && o.distributor === d) t += Number(o.value)||0; }); firstVal[d] = Math.round(t*100)/100; });
  return sh.getRange(2,1,sh.getLastRow()-1,9).getValues().filter(function(r){ return r[0]; }).map(function(r){ var id = String(r[0]).trim();
    return { distId:id, appointedBy:String(r[1]||'').trim(), appointedDate:incD_(r[2]) || '', approvedDate:incD_(r[3]) || '', agreementDate:incD_(r[4]) || '', status:String(r[5]||'Active'),
      firstOrderDate:firstOrd[id] ? firstOrd[id].date : '', firstOrderValue:firstVal[id] || 0, firstDispatchDate:firstDisp[id] || '' }; });
}
function incAppointList(pin){
  if (!incAdminOk_(pin)) return { ok:false, error:'Incorrect admin PIN' };
  var ss = SpreadsheetApp.openById(SHEET_ID), sh = ss.getSheetByName('Distributor_Appointments'), rows = sh && sh.getLastRow() > 1 ? sh.getRange(2,1,sh.getLastRow()-1,9).getValues() : [];
  var known = {}; incLoadOrders_(ss).forEach(function(o){ if (o.distributor) known[o.distributor] = 1; });
  return { ok:true, rows:rows.filter(function(r){return r[0];}).map(function(r){ return { distId:String(r[0]), appointedBy:String(r[1]||''), appointedDate:incD_(r[2])||'', approvedDate:incD_(r[3])||'', agreementDate:incD_(r[4])||'', status:String(r[5]||''), notes:String(r[6]||''), recordedBy:String(r[7]||'') }; }), distributorsWithOrders:Object.keys(known).sort() };
}
// Admin records "Distributor X was appointed by employee Y on date Z". One employee per distributor; a change needs a reason and is audited.
function incAppointSave(pin, actor, a){
  if (!incAdminOk_(pin)) return { ok:false, error:'Incorrect admin PIN' };
  if (!actor) return { ok:false, error:'Your name is required' };
  if (!a || !String(a.distId||'').trim()) return { ok:false, error:'Distributor ID is required' };
  if (!String(a.appointedBy||'').trim()) return { ok:false, error:'Choose the employee who appointed this distributor' };
  var dt = function(x){ return x === undefined || x === null || x === '' || /^\d{4}-\d{2}-\d{2}$/.test(String(x)); };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(a.appointedDate||''))) return { ok:false, error:'Appointment date is required (yyyy-mm-dd)' };
  if (!dt(a.approvedDate) || !dt(a.agreementDate)) return { ok:false, error:'Dates must look like yyyy-mm-dd' };
  var status = String(a.status||'Active'); if (['Active','Withdrawn','Rejected'].indexOf(status) < 0) return { ok:false, error:'Status must be Active, Withdrawn or Rejected' };
  return incLocked_(function(){
    var ss = SpreadsheetApp.openById(SHEET_ID), sh = incEnsureTab_(ss, 'Distributor_Appointments'), id = String(a.distId).trim(), line = 0, before = null;
    if (sh.getLastRow() > 1) sh.getRange(2,1,sh.getLastRow()-1,9).getValues().forEach(function(r, i){ if (String(r[0]).trim() === id) { line = i + 2; before = r; } });
    if (before && String(before[1]).trim() !== String(a.appointedBy).trim() && !String(a.reason||'').trim()) return { ok:false, error:'This distributor is already credited to ' + before[1] + '. To move the credit, give a reason.' };
    var row = [id, String(a.appointedBy).trim(), a.appointedDate, a.approvedDate||'', a.agreementDate||'', status, a.notes||'', actor, new Date()];
    if (line) sh.getRange(line,1,1,9).setValues([row]); else sh.appendRow(row);
    incAudit_(ss, id, line ? 'APPOINTMENT_CHANGED' : 'APPOINTMENT_ADDED', actor, before ? JSON.stringify(before.slice(0,7)) : '', JSON.stringify(row.slice(0,7)) + (a.reason ? ' reason: ' + a.reason : ''));
    return { ok:true, message: line ? 'Appointment updated' : 'Appointment recorded' };
  });
}
// ── shared territory: split each order between the managers who cover its territory ──
function incPartyTerritories_(ss){ var m = {}, sh = ss.getSheetByName('New_Parties'); if (!sh || sh.getLastRow() < 2) return m;
  sh.getRange(2,1,sh.getLastRow()-1,7).getValues().forEach(function(r){ if (r[0]) m[String(r[0])] = String(r[6]||'').trim().toLowerCase(); }); return m; }

function incNewRetailers_(ss){ var sh = ss.getSheetByName('New_Parties'); if (!sh || sh.getLastRow() < 2) return [];
  return sh.getRange(2,1,sh.getLastRow()-1,14).getValues().filter(function(r){return r[0];}).map(function(r){ return { buyerId:String(r[0]), addedBy:String(r[11]||'').trim(), addedAt:incD_(r[12]) || '', status:String(r[13]||'Active') }; }); }
// first non-cancelled order value per retailer (used by "minimum first order" rules)
function incFirstOrderValue_(orders){
  var by = {}, tot = {};
  orders.forEach(function(o){ if (/^(cancelled|rejected)$/i.test(o.status)) return; var t = (tot[o.orderId] = tot[o.orderId] || { buyer:o.buyerId, date:o.date, value:0 }); t.value += o.value; });
  Object.keys(tot).forEach(function(id){ var t = tot[id]; if (!by[t.buyer] || t.date < by[t.buyer].date) by[t.buyer] = { date:t.date, value:t.value }; });
  var out = {}; Object.keys(by).forEach(function(b){ out[b] = IncentiveCore.r2(by[b].value); }); return out;
}
function incEmployees_(scheme){
  var sms = (getSalesmen().salesmen || []).filter(function(s){ return s.active !== false; }), sc = scheme.scope || {};
  if (sc.team) return []; // team incentives go to managers; see incTeamEmployees_
  return sms.filter(function(s){
    if (sc.employees && sc.employees !== 'ALL' && sc.employees.indexOf(s.id) < 0) return false;
    if ((sc.exclude || []).indexOf(s.id) >= 0) return false;
    if ((sc.territories || []).length && sc.territories.indexOf(s.territory) < 0) return false;
    if ((sc.distributors || []).length && sc.distributors.indexOf(s.distributor) < 0) return false;
    return true; });
}

// ── Team (ASM etc.) incentives. Who counts as a team member comes from the Org tabs (data, not code). ──
// scope.team = { level:'ASM', mapping:'PERIOD_START'|'TRANSACTION_DATE'|'TERRITORY_SHARE', employees:'ALL'|[entityIds], memberLevel:'SM' }
// PERIOD_START: the team is whoever reported to the manager when the period began (frozen).
// TRANSACTION_DATE: each order goes to whoever the salesman reported to ON THE ORDER DATE.
// Every order has exactly one salesman and every salesman one manager per day, so no order is counted for two managers.
function incTeamEmployees_(ss, scheme, key, shared){
  var tm = (scheme.scope || {}).team; if (!tm) return [];
  if (typeof orgLoad_ !== 'function' || typeof OrgCore === 'undefined' || !ss.getSheetByName('Org_Entities')) return [];
  var range = IncentiveCore.periodRange(scheme.periodType, key); if (!range) return [];
  var org = orgLoad_(ss), level = String(tm.level || '').toUpperCase(), memberLevel = String(tm.memberLevel || 'SM').toUpperCase();
  var sel = (tm.employees && tm.employees !== 'ALL') ? tm.employees : null, mapping = (tm.mapping === 'TRANSACTION_DATE' || tm.mapping === 'TERRITORY_SHARE') ? tm.mapping : 'PERIOD_START';
  var heads = {};
  org.rows.forEach(function(r){ if (r.levelCode === level && r.active !== false && r.from <= range.to && (!r.to || r.to >= range.from)) { var h = heads[r.entityId]; if (!h || r.from < h.from) heads[r.entityId] = r; } });
  var targets = {}; (getSalesmen().salesmen || []).forEach(function(s){ targets[s.id] = Number(s.target) || 0; });
  var smOfEntity = function(eid, date){ var r = OrgCore.rowAt(org.rows, eid, date); return r && r.linkType === 'SALESMAN' ? r.linkId : ''; };
  var cache = {}, headAt = function(empId, date){
    var ck = empId + '|' + date; if (cache[ck] !== undefined) return cache[ck];
    var ent = ''; org.rows.forEach(function(r){ if (r.linkType === 'SALESMAN' && r.linkId === empId && OrgCore.activeAt(r, date)) ent = r.entityId; });
    return cache[ck] = ent ? (OrgCore.ancestorAtLevel(org.rows, ent, level, date) || '') : '';
  };
  var out = [];
  Object.keys(heads).sort().forEach(function(hid){
    if (sel && sel.indexOf(hid) < 0) return;
    var asOf = heads[hid].from > range.from ? heads[hid].from : range.from;
    var members = OrgCore.subtreeAt(org.rows, hid, asOf, memberLevel).map(function(eid){ return smOfEntity(eid, asOf); }).filter(Boolean);
    var memberSet = {}; members.forEach(function(m){ memberSet[m] = 1; });
    var orders = mapping === 'PERIOD_START' ? shared.orders.filter(function(o){ return memberSet[o.empId]; })
               : mapping === 'TERRITORY_SHARE' ? incShareOrders_(org, shared, hid)
                                               : shared.orders.filter(function(o){ return o.date && headAt(o.empId, o.date) === hid; });
    var target = 0; members.forEach(function(m){ target += targets[m] || 0; });
    out.push({ id:hid, name:heads[hid].name, territory:'', distributor:'', target:target, team:true, members:members, _orders:orders });
  });
  return out;
}
// Territory-share attribution: an order's retailer sits in a territory; the territory (or the nearest area above it that has
// coverage on the order date) is shared between managers by percentage. Each manager gets that percentage of the order's value and
// quantity, so the money across managers never adds up to more than 100% of the order. Orders without a covered territory go to nobody.
// Count metrics (orders, retailers billed) count the order once for every manager who holds a share of it.
function incShareOrders_(org, shared, hid){
  var byName = {}; org.geo.forEach(function(g){ var k = String(g.name||'').trim().toLowerCase(); if (k && !byName[k]) byName[k] = g.geoId; });
  var parentOf = function(geoId, date){ var r = null; org.geo.forEach(function(g){ if (g.geoId === geoId && OrgCore.activeAt(g, date)) r = g; }); return r; };
  var memo = {}, shareFor = function(buyerId, date){
    var ck = buyerId + '|' + date; if (memo[ck] !== undefined) return memo[ck];
    var t = (shared.partyTerr || {})[buyerId], cur = t ? byName[t] : '', guard = 0, out = 0;
    while (cur && guard++ < 50) {
      var cov = OrgCore.coverageAt(org.coverage, cur, date);
      if (cov.length) { cov.forEach(function(c){ if (c.entityId === hid) out = Math.max(0, Math.min(1, c.share / 100)); }); break; }
      var g = parentOf(cur, date); cur = g ? g.parentId : '';
    }
    return memo[ck] = out;
  };
  var res = [];
  shared.orders.forEach(function(o){ if (!o.date) return; var f = shareFor(o.buyerId, o.date); if (f > 0) res.push(Object.assign({}, o, { qty:o.qty * f, value:o.value * f, shareFactor:f })); });
  return res;
}
function incEnsureTab_(ss, name){
  var sh = ss.getSheetByName(name); if (sh) return sh;
  sh = ss.insertSheet(name); sh.getRange(1,1,1,INC_TABS[name].length).setValues([INC_TABS[name]]).setFontWeight('bold'); sh.setFrozenRows(1);
  if (name === 'Distributor_Appointments') [1,2,3,4,5].forEach(function(c){ sh.getRange(1,c,Math.max(sh.getMaxRows(),2),1).setNumberFormat('@'); });
  return sh;
}

function incTarget_(ss, scheme, emp, periodKey){
  var t = incRows_(ss,'Incentive_Targets').filter(function(r){ return r[0] === scheme.code && r[1] === emp.id && String(r[2]) === periodKey; })[0];
  if (t) return Number(t[3]) || 0;
  if (scheme.targetSource === 'SALESMAN_MASTER' || scheme.targetSource === 'TEAM_SUM') return Number(emp.target) || 0;
  return 0;
}
function incDefErrors_(scheme){
  var errs = IncentiveCore.validateDef(scheme.definition);
  if (!IncentiveCore.periodRange(scheme.periodType, IncentiveCore.periodKeyFor(scheme.periodType, scheme.start || incToday_()) || 'x') && scheme.periodType !== 'CUSTOM') errs.push('Period type "' + scheme.periodType + '" is not valid');
  if (['BOOKED','ACCEPTED','DISPATCHED'].indexOf(scheme.basis) < 0) errs.push('Measurement basis "' + scheme.basis + '" is not supported yet (use BOOKED, ACCEPTED or DISPATCHED)');
  if (scheme.start && scheme.end && scheme.start > scheme.end) errs.push('End date is before the start date');
  var tm = scheme.scope && scheme.scope.team; if (tm) { if (!String(tm.level || '').trim()) errs.push('Choose which management level receives this team incentive'); if (tm.mapping && ['PERIOD_START','TRANSACTION_DATE','TERRITORY_SHARE'].indexOf(tm.mapping) < 0) errs.push('Team mapping must be PERIOD_START or TRANSACTION_DATE'); }
  return errs;
}
function incCalcOne_(ss, scheme, emp, periodKey, shared){
  var range = IncentiveCore.periodRange(scheme.periodType, periodKey); if (!range) throw new Error('Invalid period ' + periodKey);
  var orders = emp._orders || shared.orders.filter(function(o){ return o.empId === emp.id; });
  var facts = IncentiveCore.buildFacts(orders, scheme.basis, range, shared.products, shared.units, shared.dispatch, { acceptedDates:shared.acceptedDates, acceptedQty:shared.acceptedQty, paidOrders:shared.paidOrders, paymentRule:(scheme.definition && scheme.definition.paymentRule) || 'ANY' });
  var res = IncentiveCore.run(scheme.definition, facts, { empId:emp.id, range:range, target:incTarget_(ss, scheme, emp, periodKey), newRetailers:shared.newRet, firstOrderValue:shared.firstOrder, newDistributors:shared.newDist, members:emp.members });
  return { res:res, facts:facts, range:range };
}
function incShared_(ss){ var orders = incLoadOrders_(ss), si = incStatusInfo_(ss); return { orders:orders, products:incLoadProducts_(ss), units:incLoadUnits_(ss), dispatch:incDispatchDates_(ss), newRet:incNewRetailers_(ss), newDist:incNewDistributors_(ss, orders, incDispatchDates_(ss)), partyTerr:incPartyTerritories_(ss), firstOrder:incFirstOrderValue_(orders), acceptedDates:si.acceptedDates, acceptedQty:si.acceptedQty, paidOrders:incPaidOrders_(ss) }; }

// ── endpoints ──
function incList(pin){
  if (!incAdminOk_(pin)) return { ok:false, error:'Incorrect admin PIN' };
  var ss = SpreadsheetApp.openById(SHEET_ID); if (!ss.getSheetByName('Incentive_Schemes')) return { ok:false, error:'Incentive tabs not set up yet. Run setupIncentiveSheets once.' };
  return { ok:true, schemes:incLoadSchemes_(ss), makerChecker:incMakerChecker_(), version:INCENTIVE_VERSION };
}
function incSave(pin, actor, s){
  if (!incAdminOk_(pin)) return { ok:false, error:'Incorrect admin PIN' };
  if (!actor) return { ok:false, error:'Your name is required' };
  return incLocked_(function(){
    var ss = SpreadsheetApp.openById(SHEET_ID), sh = ss.getSheetByName('Incentive_Schemes'), all = incLoadSchemes_(ss);
    if (!String(s.name||'').trim()) return { ok:false, error:'Incentive name is required' };
    var cur = null; all.forEach(function(x){ if (x.code === s.code) cur = x; });
    var cand = { code:s.code, name:String(s.name).trim(), description:s.description||'', status:'Draft', priority:Number(s.priority)||100, start:s.start||'', end:s.end||'', periodType:s.periodType||'MONTHLY', basis:s.basis||'DISPATCHED',
                 scope:s.scope||{employees:'ALL'}, definition:s.definition||{}, targetSource:s.targetSource||'NONE' };
    var errs = incDefErrors_(cand); if (errs.length) return { ok:false, error:errs.join('; '), errors:errs };
    var now = new Date();
    if (cur) {
      if (['Active','Scheduled'].indexOf(cur.status) >= 0) return { ok:false, error:'Suspend this incentive before editing it, so running calculations are not changed silently' };
      var ver = cur.version + 1;
      sh.getRange(cur._line,2,1,17).setValues([[cand.name,cand.description,cur.status==='Pending Approval'?'Draft':cur.status,cand.priority,cand.start,cand.end,cand.periodType,cand.basis,JSON.stringify(cand.scope),JSON.stringify(cand.definition),ver,cand.targetSource,cur.createdBy,cur.createdAt,'',actor,now]]);
      ss.getSheetByName('Incentive_Versions').appendRow([cur.code, ver, JSON.stringify(cand.definition), JSON.stringify(cand.scope), actor, now]);
      incAudit_(ss, cur.code, 'EDIT', actor, JSON.stringify(cur.definition), JSON.stringify(cand.definition));
      return { ok:true, code:cur.code, version:ver, message:'Saved as version ' + ver };
    }
    var n = 0; all.forEach(function(x){ var m = /^INC(\d+)$/.exec(x.code); if (m) n = Math.max(n, Number(m[1])); });
    var code = 'INC' + ('000' + (n+1)).slice(-3);
    sh.appendRow([code,cand.name,cand.description,'Draft',cand.priority,cand.start,cand.end,cand.periodType,cand.basis,JSON.stringify(cand.scope),JSON.stringify(cand.definition),1,cand.targetSource,actor,now,'',actor,now]);
    ss.getSheetByName('Incentive_Versions').appendRow([code, 1, JSON.stringify(cand.definition), JSON.stringify(cand.scope), actor, now]);
    incAudit_(ss, code, 'CREATE', actor, '', JSON.stringify(cand.definition));
    return { ok:true, code:code, version:1, message:'Created ' + code + ' as Draft' };
  });
}
function incSetStatus(pin, actor, code, status){
  if (!incAdminOk_(pin)) return { ok:false, error:'Incorrect admin PIN' };
  if (!actor) return { ok:false, error:'Your name is required' };
  if (INC_STATUSES.indexOf(status) < 0) return { ok:false, error:'Unknown status' };
  return incLocked_(function(){
    var ss = SpreadsheetApp.openById(SHEET_ID), sh = ss.getSheetByName('Incentive_Schemes'), cur = null; incLoadSchemes_(ss).forEach(function(x){ if (x.code === code) cur = x; });
    if (!cur) return { ok:false, error:'Incentive not found' };
    var allowed = { 'Draft':['Pending Approval','Active','Scheduled','Withdrawn'], 'Pending Approval':['Draft','Active','Scheduled','Withdrawn'], 'Scheduled':['Active','Suspended','Withdrawn'],
                    'Active':['Suspended','Expired','Withdrawn'], 'Suspended':['Active','Withdrawn','Expired'], 'Expired':[], 'Withdrawn':[] };
    if ((allowed[cur.status] || []).indexOf(status) < 0) return { ok:false, error:'Cannot change from ' + cur.status + ' to ' + status };
    if (status === 'Active' || status === 'Scheduled') {
      var errs = incDefErrors_(cur); if (errs.length) return { ok:false, error:'Cannot activate: ' + errs.join('; ') };
      if (incMakerChecker_() && actor.trim().toLowerCase() === cur.createdBy.trim().toLowerCase()) return { ok:false, error:'Maker-checker is on: a different person must activate this incentive' };
    }
    sh.getRange(cur._line,4).setValue(status); if (status === 'Active' || status === 'Scheduled') sh.getRange(cur._line,16).setValue(actor);
    incAudit_(ss, code, 'STATUS', actor, cur.status, status);
    return { ok:true, message:cur.status + ' -> ' + status };
  });
}
// Try a definition on real data without saving anything.
function incSimulate(pin, s, empId, periodKey){
  if (!incAdminOk_(pin)) return { ok:false, error:'Incorrect admin PIN' };
  var ss = SpreadsheetApp.openById(SHEET_ID);
  var cand = { code:'SIM', name:'Simulation', start:s.start||'', end:s.end||'', periodType:s.periodType||'MONTHLY', basis:s.basis||'DISPATCHED', scope:s.scope||{employees:'ALL'}, definition:s.definition||{}, targetSource:s.targetSource||'NONE' };
  var errs = incDefErrors_(cand); if (errs.length) return { ok:false, error:errs.join('; '), errors:errs };
  var shared = incShared_(ss), out = [], total = 0, key = periodKey || IncentiveCore.periodKeyFor(cand.periodType, incToday_());
  var emps = ((cand.scope && cand.scope.team) ? incTeamEmployees_(ss, cand, key, shared) : incEmployees_(cand)).filter(function(e){ return !empId || e.id === empId; });
  emps.forEach(function(e){ var c = incCalcOne_(ss, cand, e, key, shared); total += c.res.amount; out.push({ empId:e.id, name:e.name, amount:c.res.amount, metrics:c.res.metrics, explanation:c.res.explanation, next:c.res.next, capped:c.res.capped, transactions:c.facts.length }); });
  return { ok:true, period:key, range:IncentiveCore.periodRange(cand.periodType, key), results:out, total:IncentiveCore.r2(total), simulation:true };
}
// Calculate (or re-calculate) one period of one Active incentive. Locked/approved results are never overwritten.
function incCalculate(pin, actor, code, periodKey){
  if (!incAdminOk_(pin)) return { ok:false, error:'Incorrect admin PIN' };
  if (!actor) return { ok:false, error:'Your name is required' };
  return incLocked_(function(){
    var ss = SpreadsheetApp.openById(SHEET_ID), cur = null; incLoadSchemes_(ss).forEach(function(x){ if (x.code === code) cur = x; });
    if (!cur) return { ok:false, error:'Incentive not found' };
    if (['Active','Expired','Suspended'].indexOf(cur.status) < 0) return { ok:false, error:'Only Active incentives can be calculated (this one is ' + cur.status + ')' };
    var key = periodKey || IncentiveCore.periodKeyFor(cur.periodType, incToday_()), range = IncentiveCore.periodRange(cur.periodType, key);
    if (!range) return { ok:false, error:'Invalid period ' + key };
    if ((cur.start && range.to < cur.start) || (cur.end && range.from > cur.end)) return { ok:false, error:'This period is outside the incentive validity dates' };
    if (typeof incPeriodClosed_ === 'function' && ss.getSheetByName('Incentive_Periods') && incPeriodClosed_(ss, code, key)) return { ok:false, error:'Period ' + key + ' is closed. Reopen it (with a reason) before recalculating.' };
    var shared = incShared_(ss), emps = (cur.scope && cur.scope.team) ? incTeamEmployees_(ss, cur, key, shared) : incEmployees_(cur), resSh = ss.getSheetByName('Incentive_Results'), txSh = ss.getSheetByName('Incentive_Txn');
    var existing = incRows_(ss,'Incentive_Results'), now = new Date(), kept = [], skipped = [], written = 0, total = 0;
    var lockedEmp = {}; existing.forEach(function(r){ if (r[1] === code && incPer_(r[5],r[4]) === key && r[10] !== 'ESTIMATED') lockedEmp[r[3]] = r[10]; });
    var txnRows = [], resRows = {};
    emps.forEach(function(e){
      if (lockedEmp[e.id]) { skipped.push(e.id + ' (' + lockedEmp[e.id] + ')'); return; }
      var c = incCalcOne_(ss, cur, e, key, shared);
      var rk = code + '|' + e.id + '|' + key; total += c.res.amount;
      resRows[rk] = [rk, code, cur.version, e.id, cur.periodType, key, cur.basis, JSON.stringify(c.res.metrics), c.res.amount, c.res.explanation, 'ESTIMATED', now, actor];
      c.facts.forEach(function(f){ txnRows.push([code+'|'+key+'|'+f.txnId, code, key, e.id, f.txnId, f.orderId, f.date, f.qty, f.boxes, f.cartons, f.value]); });
      written++; });
    // upsert results (replace our own ESTIMATED rows, keep everything else)
    var keepRes = existing.filter(function(r){ return !resRows[r[0]]; });
    var allRes = keepRes.concat(Object.keys(resRows).map(function(k){ return resRows[k]; }));
    incReplaceBody_(resSh, INC_TABS['Incentive_Results'].length, allRes);
    // register: drop old rows for this code+period for recalculated employees, add the new ones (unique key)
    var recalced = {}; Object.keys(resRows).forEach(function(k){ recalced[resRows[k][3]] = 1; });
    var oldTx = incRows_(ss,'Incentive_Txn').filter(function(r){ return !(r[1] === code && incPerMatch_(r[2], key) && recalced[r[3]]); });
    var seen = {}; oldTx.forEach(function(r){ seen[r[0]] = 1; });
    var newTx = txnRows.filter(function(r){ if (seen[r[0]]) return false; seen[r[0]] = 1; return true; });
    incReplaceBody_(txSh, INC_TABS['Incentive_Txn'].length, oldTx.concat(newTx));
    incAudit_(ss, code, 'CALCULATE', actor, '', 'period ' + key + ', ' + written + ' employees, total ' + IncentiveCore.r2(total));
    return { ok:true, period:key, employees:written, total:IncentiveCore.r2(total), skippedLocked:skipped, message:'Calculated ' + written + ' employee(s) for ' + key };
  });
}
function incReplaceBody_(sh, ncols, rows){
  var last = sh.getLastRow();
  if (last > 1) sh.getRange(2,1,last-1,ncols).clearContent();
  if (ncols >= 6 && sh.getName() === 'Incentive_Results') sh.getRange(1,6,Math.max(sh.getMaxRows(),rows.length+1),1).setNumberFormat('@'); // keep Period as text
  if (sh.getName() === 'Incentive_Txn') sh.getRange(1,3,Math.max(sh.getMaxRows(),rows.length+1),1).setNumberFormat('@');
  if (rows.length) sh.getRange(2,1,rows.length,ncols).setValues(rows);
}
function incResults(pin, code, periodKey){
  if (!incAdminOk_(pin)) return { ok:false, error:'Incorrect admin PIN' };
  var ss = SpreadsheetApp.openById(SHEET_ID);
  var rows = incRows_(ss,'Incentive_Results').filter(function(r){ return (!code || r[1] === code) && (!periodKey || incPer_(r[5],r[4]) === periodKey); })
    .map(function(r){ return { key:r[0], code:r[1], version:r[2], empId:r[3], period:incPer_(r[5],r[4]), basis:r[6], metrics:incJson_(r[7],{}), amount:Number(r[8])||0, explanation:r[9], status:r[10] }; });
  return { ok:true, results:rows };
}
// Salesman dashboard: own incentives only. Authenticates with the salesman's own PIN (same check the salesman console uses).
function incMyDashboard(smId, pin, periodKey){
  var v = verifyPin(smId, pin, 'sm'); if (!v || !v.ok) return { ok:false, error:'Incorrect PIN' };
  var ss = SpreadsheetApp.openById(SHEET_ID); if (!ss.getSheetByName('Incentive_Schemes')) return { ok:true, incentives:[], total:0, asOf:new Date().toISOString() };
  var emp = (getSalesmen().salesmen || []).filter(function(s){ return s.id === smId; })[0]; if (!emp) return { ok:false, error:'Salesman not found' };
  var shared = incShared_(ss), out = [], total = 0, today = incToday_(), payMap = typeof incPayoutMap_ === 'function' ? incPayoutMap_(ss) : {}, adjMap = typeof incAdjSums_ === 'function' ? incAdjSums_(ss) : {};
  incLoadSchemes_(ss).filter(function(s){ return s.status === 'Active' && (!s.start || s.start <= today) && (!s.end || s.end >= today); }).forEach(function(s){
    if (!incEmployees_(s).some(function(e){ return e.id === smId; })) return;
    var key = periodKey || IncentiveCore.periodKeyFor(s.periodType, today), c = incCalcOne_(ss, s, emp, key, shared);
    total += c.res.amount;
    var stored = incRows_(ss,'Incentive_Results').filter(function(r){ return r[0] === s.code + '|' + smId + '|' + key; })[0];
    var view = (stored && typeof incResultView_ === 'function') ? incResultView_(stored, {}, payMap, adjMap) : null;
    out.push({ code:s.code, name:s.name, description:s.description, period:key, from:c.range.from, to:c.range.to, basis:s.basis, paymentRule:(s.definition && s.definition.paymentRule) || 'ANY',
      status: stored ? String(stored[10]) : 'ESTIMATED', estimated:c.res.amount, stored: stored ? { amount:Number(stored[8])||0, status:String(stored[10]), calcAt:String(stored[11]), approved:view ? view.approved : 0, adjustments:view ? view.adjustments : 0, net:view ? view.net : 0, paid:view ? view.paid : 0, pending:view ? view.pending : 0, payDate:view ? view.payDate : '', payRef:view ? view.payRef : '' } : null,
      metrics:c.res.metrics, defs:s.definition.metrics, next:c.res.next, explanation:c.res.explanation, capped:c.res.capped, transactions:c.facts.length });
  });
  return { ok:true, incentives:out, total:IncentiveCore.r2(total), asOf:new Date().toISOString(), note:'Estimated from your orders. Final amount is verified by Admin.' };
}
