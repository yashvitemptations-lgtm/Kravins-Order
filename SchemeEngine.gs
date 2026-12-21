// ═══════════════════════════════════════════════════════════════════════════
// KRAVINS TRADE SCHEME ENGINE  (Phase 2 - DEV ONLY, not wired into order saving)
// Part A: RuleCore   - generic, knows nothing about trade schemes (reusable later
//                      for Sales Force Incentive engine)
// Part B: Trade scheme layer - eligibility, stacking, budget, benefits, explanation
// Part C: Apps Script glue (sheet setup / loading) - thin, no business logic
// evaluateSchemes() is a PURE function: same input -> same output, no sheet access.
// ═══════════════════════════════════════════════════════════════════════════

var SCHEME_ENGINE_VERSION = '2026.12.22-2';

// ───────────────────────── Part A: RuleCore (generic) ─────────────────────────
var RuleCore = {
  round2: function(n){ return Math.round((n + 1e-9) * 100) / 100; },

  // does an item match {skuRegex, flavours[], group}?
  matches: function(item, m, products){
    if (!m) return true;
    var p = (products && products[item.code]) || {};
    if (m.skuRegex && !new RegExp(m.skuRegex).test(item.code)) return false;
    if (m.flavours && m.flavours.length && m.flavours.indexOf(p.flavour) < 0) return false;
    if (m.group && p.group !== m.group) return false;
    if (m.skus && m.skus.length && m.skus.indexOf(item.code) < 0) return false;
    return true;
  },

  // aggregate facts about the matched items
  fact: function(name, match, facts){
    var items = facts.items.filter(function(i){ return RuleCore.matches(i, match, facts.products); });
    if (name === 'qty')            return items.reduce(function(s,i){ return s + i.qty; }, 0);
    if (name === 'value')          return items.reduce(function(s,i){ return s + i.qty * i.price; }, 0);
    if (name === 'distinctFlavours'){
      var seen = {};
      items.forEach(function(i){ if (i.qty > 0) seen[(facts.products[i.code]||{}).flavour] = 1; });
      return Object.keys(seen).length;
    }
    if (name === 'orderNumberInMonth') return facts.orderCountInMonth + 1;   // this order's position
    if (name === 'orderValue')     return facts.items.reduce(function(s,i){ return s + i.qty * i.price; }, 0);
    throw new Error('Unknown fact: ' + name);
  },

  cmp: function(a, op, b){
    switch (op) {
      case '>=': return a >= b; case '>': return a > b; case '<=': return a <= b;
      case '<': return a < b;  case '==': return a === b; case '!=': return a !== b;
    }
    throw new Error('Unknown operator: ' + op);
  },

  // condition tree: {all:[...]} | {any:[...]} | {not:node} | {fact,match,op,value}
  evalCond: function(node, facts){
    if (!node) return true;
    if (node.all) return node.all.every(function(n){ return RuleCore.evalCond(n, facts); });
    if (node.any) return node.any.some(function(n){ return RuleCore.evalCond(n, facts); });
    if (node.not) return !RuleCore.evalCond(node.not, facts);
    return RuleCore.cmp(RuleCore.fact(node.fact, node.match, facts), node.op, node.value);
  },

  // slab lookup. method: RETROSPECTIVE (whole qty at reached slab) | INCREMENTAL (each band at its own rate)
  // slabs: [{from, pct}] ascending. Returns {pct, applied, slab, next, amount}
  slab: function(metric, slabs, method, unitValueOfBase){
    var reached = null, next = null;
    for (var i = 0; i < slabs.length; i++) {
      if (metric >= slabs[i].from) reached = slabs[i]; else { next = slabs[i]; break; }
    }
    var amount = 0;
    if (reached) {
      if (method === 'INCREMENTAL') {
        for (var j = 0; j < slabs.length; j++) {
          var lo = slabs[j].from, hi = j + 1 < slabs.length ? slabs[j+1].from : Infinity;
          if (metric > lo) amount += (Math.min(metric, hi) - lo) * slabs[j].pct / 100 * unitValueOfBase;
        }
      } else amount = metric * reached.pct / 100 * unitValueOfBase;
    }
    return { reached: reached, next: next, amount: RuleCore.round2(amount) };
  }
};

// ───────────────────── Part B: Trade scheme layer ─────────────────────────────
var TradeScheme = {
  eligible: function(s, order){
    if (s.status !== 'Active') return 'Scheme not active (' + s.status + ')';
    if (s.start && order.date < s.start) return 'Not started (starts ' + s.start + ')';
    if (s.end && order.date > s.end) return 'Expired (ended ' + s.end + ')';
    var scopes = s.scopes || [];
    var types = {};
    scopes.forEach(function(sc){ types[sc.type] = 1; });
    var fieldOf = { DISTRIBUTOR: order.distributor, SALESMAN: order.smId, RETAILER: order.bid };
    for (var t in types) {
      var val = fieldOf[t];
      var inc = scopes.filter(function(x){ return x.type === t && x.mode === 'INCLUDE'; });
      var exc = scopes.filter(function(x){ return x.type === t && x.mode === 'EXCLUDE'; });
      if (exc.some(function(x){ return x.value === val; })) return 'Excluded (' + t + ' ' + val + ')';
      if (inc.length && !inc.some(function(x){ return x.value === val; })) return 'Out of scope (' + t + ' ' + val + ')';
    }
    return null;
  },

  // pair up distinct-flavour boxes: returns [{a:flavour,b:flavour}] sets (greedy, largest counts first)
  pairSets: function(counts){
    var sets = [], c = JSON.parse(JSON.stringify(counts));
    while (true) {
      var keys = Object.keys(c).filter(function(k){ return c[k] > 0; })
                       .sort(function(x,y){ return c[y] - c[x]; });
      if (keys.length < 2) break;
      c[keys[0]]--; c[keys[1]]--;
      sets.push([keys[0], keys[1]]);
    }
    return sets;
  },

  // free pouch = same flavour + same size as the box. rewardBySourceRegex: [{skuRegex, suffix}]
  // e.g. box KCTM01B006 + {skuRegex:'01B00[67]$', suffix:'01PSF4'} -> KCTM01PSF4
  rewardSkuFor: function(benefit, boxCode, flavour){
    if (benefit.rewardSku) return benefit.rewardSku;
    var rules = benefit.rewardBySourceRegex || [];
    for (var k = 0; k < rules.length; k++)
      if (new RegExp(rules[k].skuRegex).test(boxCode)) return 'KC' + boxCode.slice(2,4) + rules[k].suffix;
    return (benefit.rewardSkuByFlavour || {})[flavour] || null;
  },

  // evaluate ONE scheme -> result or null (conditions not met)
  evalOne: function(s, order, ctx){
    var facts = { items: order.items, products: ctx.products, orderCountInMonth: ctx.orderCountInMonth || 0 };
    var rule = s.rule || {};
    if (!RuleCore.evalCond(rule.conditions, facts)) return { met: false };
    var res = { met: true, freeLines: [], discountLines: [], orderDiscount: 0, slabInfo: null, notes: [] };
    (rule.benefits || []).forEach(function(b){
      var matched = order.items.filter(function(i){ return RuleCore.matches(i, b.match, ctx.products); });

      if (b.type === 'DISCOUNT_PER_UNIT') {
        matched.forEach(function(i){
          var amt = RuleCore.round2(b.amount * i.qty);
          res.discountLines.push({ code: i.code, qty: i.qty, perUnit: b.amount, amount: amt,
            basis: b.basis || 'GST_INCLUSIVE' });
          res.notes.push('Rs' + b.amount + ' off x ' + i.qty + ' of ' + i.code + ' = Rs' + amt);
        });
      }
      else if (b.type === 'FREE_PER_BOX_IN_FLAVOUR_PAIR') {
        var counts = {};
        matched.forEach(function(i){ var f = (ctx.products[i.code]||{}).flavour; counts[f] = (counts[f]||0) + i.qty; });
        var sets = TradeScheme.pairSets(counts);
        var paired = {};   // boxes per flavour that take part in a set
        sets.forEach(function(pr){ pr.forEach(function(f){ paired[f] = (paired[f]||0) + 1; }); });
        var free = {};     // key = reward sku  (same flavour, same size as the box that earned it)
        matched.forEach(function(i){
          var f = (ctx.products[i.code]||{}).flavour, take = Math.min(i.qty, paired[f]||0);
          if (take <= 0) return;
          paired[f] -= take;
          var sku = TradeScheme.rewardSkuFor(b, i.code, f);
          var k = sku + '|' + f;
          free[k] = free[k] || { rewardSku: sku, flavour: f, qty: 0, sourceBoxes: [], unitValue: b.rewardUnitValue || 0 };
          free[k].qty += take * b.perBox; free[k].sourceBoxes.push(i.code + ' x' + take);
        });
        Object.keys(free).forEach(function(k){ res.freeLines.push(free[k]); });
        res.notes.push(sets.length + ' flavour-pair set(s); ' + b.perBox + ' free per paired box');
      }
      else if (b.type === 'FREE_PER_N_UNITS') {
        // Buy every N matched units (any flavour) -> X free. repeat:false = once per order.
        var totalQ = matched.reduce(function(s2,i){ return s2 + i.qty; }, 0);
        var times = Math.floor(totalQ / b.perUnits);
        if (b.repeat === false) times = Math.min(times, 1);
        var remaining = times * b.perUnits, free2 = {};
        matched.forEach(function(i){
          var use = Math.min(i.qty, remaining); if (use <= 0) return; remaining -= use;
          var f2 = (ctx.products[i.code]||{}).flavour;
          var sku = TradeScheme.rewardSkuFor(b, i.code, f2);
          var kk = sku + '|' + f2;
          free2[kk] = free2[kk] || { rewardSku: sku, flavour: f2, qty: 0, sourceBoxes: [], unitValue: b.rewardUnitValue || 0 };
          free2[kk].qty += use / b.perUnits * b.free; free2[kk].sourceBoxes.push(i.code + ' x' + use);
        });
        Object.keys(free2).forEach(function(kk){ res.freeLines.push(free2[kk]); });
        res.notes.push('Every ' + b.perUnits + ' units -> ' + b.free + ' free, applied ' + times + ' time(s)');
      }
      else if (b.type === 'FREE_FIXED') {
        res.freeLines.push({ rewardSku: b.rewardSku, flavour: null, qty: b.qty, unitValue: b.rewardUnitValue || 0 });
        res.notes.push(b.qty + ' x ' + b.rewardSku + ' free');
      }
      else if (b.type === 'SLAB_PERCENT') {
        var metric = b.metric === 'value'
          ? matched.reduce(function(s2,i){ return s2 + i.qty * i.price; }, 0)
          : matched.reduce(function(s2,i){ return s2 + i.qty; }, 0);
        var unitVal = b.metric === 'value' ? 1 :
          (matched.length ? matched.reduce(function(s2,i){ return s2 + i.qty * i.price; }, 0) /
                            matched.reduce(function(s2,i){ return s2 + i.qty; }, 0) : 0);
        var r = RuleCore.slab(metric, b.slabs, b.method || 'RETROSPECTIVE', unitVal);
        res.slabInfo = { metric: b.metric, value: metric, reached: r.reached, next: r.next,
                         method: b.method || 'RETROSPECTIVE' };
        if (r.amount > 0) res.discountLines.push({ code: null, qty: null, perUnit: null, amount: r.amount, basis: 'SLAB ' + r.reached.pct + '%' });
        res.notes.push('Slab ' + (r.reached ? r.reached.pct + '%' : 'none') +
          (r.next ? '; next slab at ' + r.next.from + ' gives ' + r.next.pct + '%' : '; top slab'));
      }
      else throw new Error('Unknown benefit type: ' + b.type);
    });
    res.totalDiscount = RuleCore.round2(res.discountLines.reduce(function(s2,d){ return s2 + d.amount; }, 0) + res.orderDiscount);
    res.totalFree = res.freeLines.reduce(function(s2,f){ return s2 + f.qty; }, 0);
    if (res.totalDiscount === 0 && res.totalFree === 0) return { met: false, reason: 'No qualifying products in order' };
    // benefit cost (for budget): discount + free goods valued at retailer price
    res.cost = RuleCore.round2(res.totalDiscount + res.freeLines.reduce(function(s2,f){
      var p = (ctx.products[f.rewardSku]||{}).price || f.unitValue || 0; return s2 + f.qty * p; }, 0));
    return res;
  }
};

// PURE entry point. ctx: {schemes[], products{}, orderCountInMonth, budgetUsed{code:amount}}
function evaluateSchemes(order, ctx){
  var out = { ok: true, engineVersion: SCHEME_ENGINE_VERSION, orderId: order.oid,
              applied: [], skipped: [], conflicts: [],
              totals: { discount: 0, freeQty: 0 }, provisional: !!order.offline };
  var list = (ctx.schemes || []).slice().sort(function(a,b){ return (a.priority||999) - (b.priority||999); });
  var usedGroups = {};
  var budgetUsed = JSON.parse(JSON.stringify(ctx.budgetUsed || {}));
  list.forEach(function(s){
    var why = TradeScheme.eligible(s, order);
    if (why) { out.skipped.push({ scheme: s.code, reason: why }); return; }
    var r = TradeScheme.evalOne(s, order, ctx);
    if (!r.met) { out.skipped.push({ scheme: s.code, reason: r.reason || 'Conditions not met' }); return; }
    if (s.exclusiveGroup && usedGroups[s.exclusiveGroup]) {
      out.conflicts.push({ scheme: s.code, blockedBy: usedGroups[s.exclusiveGroup], group: s.exclusiveGroup });
      out.skipped.push({ scheme: s.code, reason: 'Conflict: ' + usedGroups[s.exclusiveGroup] + ' has higher priority in group ' + s.exclusiveGroup });
      return;
    }
    var avail = null;
    if (s.budget != null) {
      avail = RuleCore.round2(s.budget - (budgetUsed[s.code] || 0));
      if (r.cost > avail) {
        out.skipped.push({ scheme: s.code, reason: 'Budget exhausted (needs Rs' + r.cost + ', available Rs' + avail + ')' });
        return;
      }
      budgetUsed[s.code] = RuleCore.round2((budgetUsed[s.code] || 0) + r.cost);
    }
    if (s.exclusiveGroup) usedGroups[s.exclusiveGroup] = s.code;
    out.applied.push({ scheme: s.code, name: s.name, version: s.version, priority: s.priority,
      freeLines: r.freeLines, discountLines: r.discountLines, totalDiscount: r.totalDiscount,
      slab: r.slabInfo, cost: r.cost, budgetAvailableBefore: avail,
      explanation: r.notes.join('; ') });
    out.totals.discount = RuleCore.round2(out.totals.discount + r.totalDiscount);
    out.totals.freeQty += r.totalFree;
  });
  if (out.provisional) out.banner = 'Scheme to be confirmed';
  return out;
}

// count this retailer's confirmed (non-cancelled) orders in the same calendar month, excluding this order
function countConfirmedOrdersInMonth(orderRows, bid, yyyymm, excludeOid){
  var seen = {};
  orderRows.forEach(function(r){
    if (r.bid === bid && r.status !== 'Cancelled' && String(r.date).slice(0,7) === yyyymm && r.oid !== excludeOid) seen[r.oid] = 1;
  });
  return Object.keys(seen).length;
}

// ───────────────────── Part C: Apps Script glue (DEV; run setup once) ─────────
var TAB_SCHEMES='Schemes', TAB_SCHEME_RULES='Scheme_Rules', TAB_SCHEME_SCOPE='Scheme_Scope',
    TAB_SCHEME_AUDIT='Scheme_Audit', TAB_ORDER_SCHEME='Order_Scheme_Lines',
    TAB_BENEFIT_LEDGER='Scheme_Benefit_Ledger', TAB_BUDGET_LEDGER='Scheme_Budget_Ledger';
var SCHEME_TABS = {};
SCHEME_TABS[TAB_SCHEMES]=['SchemeCode','Name','Type','Status','Priority','StartDate','EndDate','Budget','Version','ExclusiveGroup','CreatedBy','ApprovedBy','UpdatedAt'];
SCHEME_TABS[TAB_SCHEME_RULES]=['SchemeCode','Version','RuleJSON'];
SCHEME_TABS[TAB_SCHEME_SCOPE]=['SchemeCode','ScopeType','ScopeValue','Mode'];
SCHEME_TABS[TAB_SCHEME_AUDIT]=['Time','SchemeCode','Action','Actor','Before','After'];
SCHEME_TABS[TAB_ORDER_SCHEME]=['OrderID','SchemeCode','Version','Provisional','QualifyingSKU','QualQty','RewardSKU','FreeQty','DiscountAmt','Basis','Slab','NextSlab','Explanation','EvaluatedAt'];
SCHEME_TABS[TAB_BENEFIT_LEDGER]=['OrderID','SchemeCode','RewardSKU','Earned','Dispatched','Pending','CancelledApproved','UpdatedAt'];
SCHEME_TABS[TAB_BUDGET_LEDGER]=['EntryID','RequestID','SchemeCode','Type','Amount','OrderID','Time'];

// Run ONCE on the DEV sheet. Creates tabs (never touches existing tabs) and seeds 3 sample schemes as DRAFT.
function setupSchemeSheets(){
  var ss = SpreadsheetApp.openById(SHEET_ID);
  var created = [];
  Object.keys(SCHEME_TABS).forEach(function(name){
    if (ss.getSheetByName(name)) return;                       // never overwrite
    var sh = ss.insertSheet(name);
    sh.getRange(1,1,1,SCHEME_TABS[name].length).setValues([SCHEME_TABS[name]]).setFontWeight('bold');
    sh.setFrozenRows(1); created.push(name);
  });
  var sch = ss.getSheetByName(TAB_SCHEMES), rl = ss.getSheetByName(TAB_SCHEME_RULES);
  if (sch.getLastRow() < 2) {
    var BOX = '01B00[67]$', now = new Date();
    var seeds = [
      ['S1','250g Pouch - Rs40 off per pouch','DISCOUNT','Draft',10,'','','',1,'','setup','',now,
        {benefits:[{type:'DISCOUNT_PER_UNIT',match:{skuRegex:'010250$'},amount:40,basis:'GST_INCLUSIVE'}]}],
      ['S2','Display Box combo - 2 free pouches per box','FREE_GOODS','Draft',20,'','','',1,'','setup','',now,
        {conditions:{fact:'distinctFlavours',match:{skuRegex:BOX},op:'>=',value:2},
         benefits:[{type:'FREE_PER_BOX_IN_FLAVOUR_PAIR',match:{skuRegex:BOX},perBox:2,
           rewardUnitValue:8.33,rewardBySourceRegex:[{skuRegex:'01B00[67]$',suffix:'01PSF4'},{skuRegex:'01B001$',suffix:'01PSF2'}]}]}],
      ['S3','Second order of month - 10 free pouches','FREE_GOODS','Draft',30,'','','',1,'','setup','',now,
        {conditions:{all:[{fact:'orderNumberInMonth',op:'==',value:2},{fact:'distinctFlavours',match:{skuRegex:BOX},op:'>=',value:2}]},
         benefits:[{type:'FREE_FIXED',rewardSku:'KCTM01PSF4',qty:10,rewardUnitValue:8.33}]}]
    ];
    seeds.forEach(function(s){
      sch.appendRow(s.slice(0,13)); rl.appendRow([s[0], s[8], JSON.stringify(s[13])]);
    });
    created.push('seed:S1,S2,S3 (Draft)');
  }
  Logger.log('Created: ' + (created.join(', ') || 'nothing (already set up)'));
  return created;
}

// Read-only loader used by preview. Activates nothing.
function loadSchemeContext_(){
  var ss = SpreadsheetApp.openById(SHEET_ID), g = function(n){ var s=ss.getSheetByName(n); return s&&s.getLastRow()>1 ? s.getRange(2,1,s.getLastRow()-1,s.getLastColumn()).getValues() : []; };
  var rules = {}; g(TAB_SCHEME_RULES).forEach(function(r){ rules[r[0]+'|'+r[1]] = JSON.parse(r[2]); });
  var scopes = {}; g(TAB_SCHEME_SCOPE).forEach(function(r){ (scopes[r[0]] = scopes[r[0]]||[]).push({type:r[1],value:r[2],mode:r[3]}); });
  var fmt = function(d){ return d instanceof Date ? Utilities.formatDate(d,'Asia/Kolkata','yyyy-MM-dd') : String(d||''); };
  var schemes = g(TAB_SCHEMES).filter(function(r){return r[0];}).map(function(r){
    return {code:r[0],name:r[1],type:r[2],status:r[3],priority:Number(r[4])||999,start:fmt(r[5]),end:fmt(r[6]),
            budget:r[7]===''?null:Number(r[7]),version:r[8],exclusiveGroup:r[9]||null,scopes:scopes[r[0]]||[],rule:rules[r[0]+'|'+r[8]]||{}};});
  var products = {};
  g(TAB_PRODUCTS).forEach(function(r){ if(r[0]) products[r[0]] = {name:r[1]||'',flavour:r[6]||'',group:r[2]||'',price:Number(r[3])||0}; });
  return {schemes:schemes, products:products};
}

// Read-only preview (no order is saved, no budget is used). GET ?action=schemePreview&order=<json>
function schemePreview(orderJson){
  var order = JSON.parse(orderJson), c = loadSchemeContext_();
  var ss = SpreadsheetApp.openById(SHEET_ID), sh = ss.getSheetByName(TAB_ORDERS), rows = [];
  if (sh && sh.getLastRow() > 1) sh.getRange(2,1,sh.getLastRow()-1,8).getValues().forEach(function(r){
    rows.push({oid:r[0],date:r[1] instanceof Date?Utilities.formatDate(r[1],'Asia/Kolkata','yyyy-MM-dd'):String(r[1]).slice(0,10),status:r[3],bid:r[6]}); });
  c.orderCountInMonth = countConfirmedOrdersInMonth(rows, order.bid, String(order.date).slice(0,7), order.oid);
  return evaluateSchemes(order, c);
}

// ───────────── Part D: Ledgers (budget reservation + free-goods tracking) ─────
// Rules are PURE functions (tested offline). Sheet access + LockService wrap them (tested on DEV by stressTestBudget).

// Budget ledger rows: {entryId, requestId, scheme, type:'RESERVE'|'RELEASE', amount, orderId}
// used = sum(RESERVE) - sum(RELEASE). RequestId makes every call idempotent.
function budgetDecide(rows, req){
  var dupe = rows.filter(function(r){ return r.requestId === req.requestId && r.scheme === req.scheme; });
  if (req.type === 'RESERVE') {
    // active = reserved and not yet released. A released request may be reserved again (retry after a failed attempt).
    var nRes = dupe.filter(function(r){ return r.type === 'RESERVE'; }).length, nRel = dupe.filter(function(r){ return r.type === 'RELEASE'; }).length;
    if (nRes > nRel) return { action: 'DUPLICATE', reason: 'Request already processed' };
    var used = rows.filter(function(r){ return r.scheme === req.scheme; }).reduce(function(s,r){
      return s + (r.type === 'RESERVE' ? r.amount : -r.amount); }, 0);
    used = RuleCore.round2(used);
    if (req.budget != null && RuleCore.round2(used + req.amount) > req.budget)
      return { action: 'REJECT', reason: 'Budget exhausted (used ' + used + ', needs ' + req.amount + ', budget ' + req.budget + ')', used: used };
    return { action: 'APPEND', row: { requestId: req.requestId, scheme: req.scheme, type: 'RESERVE', amount: req.amount, orderId: req.orderId }, used: used };
  }
  if (req.type === 'RELEASE') {
    var reserves = dupe.filter(function(r){ return r.type === 'RESERVE'; }), releases = dupe.filter(function(r){ return r.type === 'RELEASE'; });
    var res = reserves[reserves.length - 1];
    if (!res) return { action: 'REJECT', reason: 'Nothing reserved for this request' };
    if (releases.length >= reserves.length) return { action: 'DUPLICATE', reason: 'Already released' };
    return { action: 'APPEND', row: { requestId: req.requestId, scheme: req.scheme, type: 'RELEASE', amount: res.amount, orderId: res.orderId } };
  }
  throw new Error('Unknown ledger type ' + req.type);
}

// Free-goods ledger row per (order, scheme, sku): {earned, dispatched, cancelled}. pending = earned - dispatched - cancelled
function benefitPending(r){ return r.earned - r.dispatched - r.cancelled; }
function benefitDispatch(r, qty){
  if (qty <= 0) return { ok: false, reason: 'Quantity must be positive' };
  if (qty > benefitPending(r)) return { ok: false, reason: 'Cannot dispatch ' + qty + ': only ' + benefitPending(r) + ' pending' };
  return { ok: true, row: { earned: r.earned, dispatched: r.dispatched + qty, cancelled: r.cancelled } };
}
// Earned benefit never disappears on a shortage; it can only be cancelled with a named approver.
function benefitCancel(r, qty, approver){
  if (!approver) return { ok: false, reason: 'Authorised approver required to cancel earned benefit' };
  if (qty <= 0 || qty > benefitPending(r)) return { ok: false, reason: 'Invalid cancel quantity (pending ' + benefitPending(r) + ')' };
  return { ok: true, row: { earned: r.earned, dispatched: r.dispatched, cancelled: r.cancelled + qty } };
}

// ---- Apps Script wrapper (script lock => one writer at a time) ----
function reserveBudget(requestId, orderId, scheme, amount, budget, type){
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(25000)) return { ok: false, reason: 'Busy - retry with the same requestId' };   // safe: retry is idempotent
  try {
    var ss = SpreadsheetApp.openById(SHEET_ID), sh = ss.getSheetByName(TAB_BUDGET_LEDGER);
    var data = sh.getLastRow() > 1 ? sh.getRange(2,1,sh.getLastRow()-1,7).getValues() : [];
    var rows = data.map(function(r){ return { requestId: String(r[1]), scheme: String(r[2]), type: String(r[3]), amount: Number(r[4]), orderId: String(r[5]) }; });
    var d = budgetDecide(rows, { requestId: requestId, orderId: orderId, scheme: scheme, amount: amount, budget: budget, type: type || 'RESERVE' });
    if (d.action === 'APPEND') {
      sh.appendRow([Utilities.getUuid(), d.row.requestId, d.row.scheme, d.row.type, d.row.amount, d.row.orderId, new Date()]);
      SpreadsheetApp.flush();                                   // commit BEFORE releasing the lock
      return { ok: true, action: 'APPENDED' };
    }
    return { ok: d.action === 'DUPLICATE', action: d.action, reason: d.reason };
  } finally { lock.releaseLock(); }
}

// DEV stress test. Run from the editor. Fires parallel requests against the deployed web app.
// Proves: budget never overspent, same request never counted twice.
function stressTestBudget(){
  // getService().getUrl() returns the private editor URL, which refuses these requests. Use the public DEV /exec URL.
  var url = 'https://script.google.com/macros/s/AKfycbx-T8fM92q3ZevXZO46Y3syz4xGSy5TbjwF04p35dmgTdwE7araZxSbMkZA3s-26o0j/exec';
  var ss = SpreadsheetApp.openById(SHEET_ID), sh = ss.getSheetByName(TAB_BUDGET_LEDGER);
  var reqs = [], i;
  for (i = 0; i < 40; i++) reqs.push({ url: url + '?action=ledgerTest&scheme=TESTBUD&amount=50&budget=1000&request=U' + i, muteHttpExceptions: true });
  for (i = 0; i < 10; i++) reqs.push({ url: url + '?action=ledgerTest&scheme=TESTDUP&amount=50&budget=1000&request=SAME', muteHttpExceptions: true });
  // Same behaviour as the real app: a failed/busy request is retried with the SAME request number until answered.
  var pending = reqs.slice(), rounds = 0, ok = 0, rej = 0, dup = 0, errSamples = [], firstErrors = 0;
  while (pending.length && rounds < 8) {
    var resp = UrlFetchApp.fetchAll(pending), next = [];
    resp.forEach(function(r, idx){
      var j = null; try { j = JSON.parse(r.getContentText()); } catch(e) {}
      if (j && j.action === 'APPENDED') ok++;
      else if (j && j.action === 'REJECT') rej++;
      else if (j && j.action === 'DUPLICATE') dup++;
      else { next.push(pending[idx]); if (rounds === 0) firstErrors++;
             if (errSamples.length < 3) errSamples.push('HTTP ' + r.getResponseCode() + ' ' + r.getContentText().slice(0,120).replace(/\s+/g,' ')); }
    });
    pending = next; rounds++;
    if (pending.length) Utilities.sleep(1500);
  }
  var err = pending.length;
  Logger.log('Round 1 failures (before retry): ' + firstErrors + '. Samples: ' + JSON.stringify(errSamples));
  Logger.log('Retry rounds used: ' + rounds + '. Still unanswered after retries: ' + err);
  var rows = sh.getRange(2,1,Math.max(sh.getLastRow()-1,1),7).getValues();
  var bud = rows.filter(function(r){return r[2]==='TESTBUD';}).reduce(function(s,r){return s+Number(r[4]);},0);
  var dupRows = rows.filter(function(r){return r[2]==='TESTDUP';}).length;
  var pass = (bud === 1000 && dupRows === 1 && err === 0);
  Logger.log('40 parallel reserve x50 vs budget 1000 -> appended=' + ok + ' rejected=' + rej + ' ledgerTotal=' + bud + ' (must be 1000)');
  Logger.log('10 parallel SAME requestId -> ledger rows=' + dupRows + ' (must be 1) errors=' + err);
  Logger.log(pass ? 'STRESS TEST PASSED' : 'STRESS TEST FAILED');
  return pass;
}
function cleanupStressTest(){
  var sh = SpreadsheetApp.openById(SHEET_ID).getSheetByName(TAB_BUDGET_LEDGER);
  for (var r = sh.getLastRow(); r >= 2; r--) { var c = sh.getRange(r,3).getValue(); if (c==='TESTBUD'||c==='TESTDUP') sh.deleteRow(r); }
}

// ───────────── Part E: Order submission with schemes (V2, DEV) ───────────────
// Old action 'submitOrder' is UNCHANGED. 'submitOrderV2' is separate and only used by DEV/new pages.
// Commit marker = the Orders rows are written LAST. A retry with the same oid never double-counts.

// PURE: compare the phone's provisional result with the server's final result. Never hides a change.
function compareProvisional(prov, finalEv){
  var out = [], fin = {}, pv = {};
  finalEv.applied.forEach(function(a){ var f = 0; a.freeLines.forEach(function(l){ f += l.qty; }); fin[a.scheme] = { d: a.totalDiscount, f: f }; });
  ((prov && prov.applied) || []).forEach(function(a){ pv[a.scheme] = { d: Number(a.totalDiscount)||0, f: Number(a.freeQty)||0 }; });
  var codes = {}; Object.keys(fin).concat(Object.keys(pv)).forEach(function(c){ codes[c] = 1; });
  Object.keys(codes).forEach(function(c){
    var a = pv[c], b = fin[c];
    if (a && !b) out.push({ scheme: c, status: 'REMOVED', provisionalDiscount: a.d, provisionalFree: a.f, finalDiscount: 0, finalFree: 0 });
    else if (!a && b) out.push({ scheme: c, status: 'ADDED', provisionalDiscount: 0, provisionalFree: 0, finalDiscount: b.d, finalFree: b.f });
    else if (a.d !== b.d || a.f !== b.f) out.push({ scheme: c, status: 'CHANGED', provisionalDiscount: a.d, provisionalFree: a.f, finalDiscount: b.d, finalFree: b.f });
  });
  return out;
}

// PURE: rows for Order_Scheme_Lines / Scheme_Benefit_Ledger from an evaluation
function snapshotRows(oid, ev, nowIso){
  var snap = [], ledger = [];
  ev.applied.forEach(function(a){
    var slab = a.slab && a.slab.reached ? (a.slab.reached.pct + '%') : '';
    var next = a.slab && a.slab.next ? ('at ' + a.slab.next.from + ' -> ' + a.slab.next.pct + '%') : '';
    a.freeLines.forEach(function(l){
      snap.push([oid, a.scheme, a.version, 'N', (l.sourceBoxes||[]).join(', '), '', l.rewardSku, l.qty, 0, '', slab, next, a.explanation, nowIso]);
      ledger.push([oid, a.scheme, l.rewardSku, l.qty, 0, l.qty, 0, nowIso]);
    });
    a.discountLines.forEach(function(d){
      snap.push([oid, a.scheme, a.version, 'N', d.code || '', d.qty == null ? '' : d.qty, '', 0, d.amount, d.basis, slab, next, a.explanation, nowIso]);
    });
  });
  return { snap: snap, ledger: ledger };
}

function tabRows_(ss, name, ncols){
  var sh = ss.getSheetByName(name);
  return sh && sh.getLastRow() > 1 ? sh.getRange(2, 1, sh.getLastRow() - 1, ncols).getValues() : [];
}
function deleteRowsByOid_(ss, name, oid){
  var sh = ss.getSheetByName(name); if (!sh) return;
  for (var r = sh.getLastRow(); r >= 2; r--) if (String(sh.getRange(r,1).getValue()) === oid) sh.deleteRow(r);
}
function appendMany_(sh, rows){ if (rows.length) sh.getRange(sh.getLastRow() + 1, 1, rows.length, rows[0].length).setValues(rows); }
function budgetRowsMapped_(ss){
  return tabRows_(ss, TAB_BUDGET_LEDGER, 7).map(function(r){
    return { requestId: String(r[1]), scheme: String(r[2]), type: String(r[3]), amount: Number(r[4]), orderId: String(r[5]) }; });
}
function appendBudget_(sh, row){ sh.appendRow([Utilities.getUuid(), row.requestId, row.scheme, row.type, row.amount, row.orderId, new Date()]); }

function submitOrderV2(order){
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(25000)) return { ok: false, retry: true, reason: 'Busy - retry with the same order number' };
  try {
    var ss = SpreadsheetApp.openById(SHEET_ID), oid = String(order.oid || '');
    if (!oid) return { ok: false, error: 'Missing order number' };
    // 1) idempotency: order already committed?
    var orders = tabRows_(ss, TAB_ORDERS, 8);
    if (orders.some(function(r){ return String(r[0]) === oid; }))
      return { ok: true, duplicate: true, oid: oid, message: 'Order already received - nothing changed' };
    // 2) clean any half-finished earlier attempt of this same order
    var budSh = ss.getSheetByName(TAB_BUDGET_LEDGER), bud = budgetRowsMapped_(ss);
    bud.filter(function(r){ return r.type === 'RESERVE' && r.requestId.indexOf(oid + '|') === 0; }).forEach(function(r){
      var d = budgetDecide(budgetRowsMapped_(ss), { requestId: r.requestId, scheme: r.scheme, type: 'RELEASE' });
      if (d.action === 'APPEND') appendBudget_(budSh, d.row); });
    deleteRowsByOid_(ss, TAB_ORDER_SCHEME, oid); deleteRowsByOid_(ss, TAB_BENEFIT_LEDGER, oid);
    // 3) server-side truth: prices come from the product master, not the phone
    var c = loadSchemeContext_(), items = [];
    for (var i = 0; i < (order.items || []).length; i++) {
      var it = order.items[i], p = c.products[it.code];
      if (!p) return { ok: false, error: 'Unknown product code: ' + it.code };
      if (!(it.qty > 0)) return { ok: false, error: 'Invalid quantity for ' + it.code };
      items.push({ code: it.code, name: p.name || it.name || '', qty: Number(it.qty), price: p.price, total: RuleCore.round2(p.price * it.qty), comm: it.comm || 0, commAmt: it.commAmt || 0 });
    }
    if (!items.length) return { ok: false, error: 'No items' };
    var today = Utilities.formatDate(new Date(), 'Asia/Kolkata', 'yyyy-MM-dd');
    var eo = { oid: oid, smId: order.smId, distributor: order.distributor, bid: order.bid, date: today, items: items, offline: false };
    var rows = orders.map(function(r){ return { oid: String(r[0]), date: r[1] instanceof Date ? Utilities.formatDate(r[1],'Asia/Kolkata','yyyy-MM-dd') : String(r[1]).slice(0,10), status: String(r[3]), bid: String(r[6]) }; });
    c.orderCountInMonth = countConfirmedOrdersInMonth(rows, eo.bid, today.slice(0,7), oid);
    var used = {}; budgetRowsMapped_(ss).forEach(function(r){ used[r.scheme] = RuleCore.round2((used[r.scheme]||0) + (r.type === 'RESERVE' ? r.amount : -r.amount)); });
    c.budgetUsed = used;
    var ev = evaluateSchemes(eo, c);
    var diffs = compareProvisional(order.provisional, ev);
    var reserved = [];
    try {
      // 4) reserve budget (inside the same lock => no other order can sneak in)
      ev.applied.forEach(function(a){
        if (!(a.cost > 0)) return;
        var sc = c.schemes.filter(function(s){ return s.code === a.scheme; })[0];
        var d = budgetDecide(budgetRowsMapped_(ss), { requestId: oid + '|' + a.scheme, scheme: a.scheme, type: 'RESERVE', amount: a.cost, budget: sc ? sc.budget : null, orderId: oid });
        if (d.action === 'REJECT') throw new Error('BUDGET:' + a.scheme + ':' + d.reason);
        if (d.action === 'APPEND') { appendBudget_(budSh, d.row); reserved.push({ requestId: oid + '|' + a.scheme, scheme: a.scheme }); }
      });
      // 5) snapshot + benefit ledger, 6) order rows LAST (commit marker)
      var now = new Date().toISOString(), sr = snapshotRows(oid, ev, now);
      appendMany_(ss.getSheetByName(TAB_ORDER_SCHEME), sr.snap); appendMany_(ss.getSheetByName(TAB_BENEFIT_LEDGER), sr.ledger);
      var saved = saveOrderFast_({ oid: oid, smId: order.smId, smName: order.smName, bid: order.bid, bname: order.bname, bphone: order.bphone,
        baddress: order.baddress, items: items, notes: order.notes, photoUrl: order.photoUrl, distributor: order.distributor });
      if (!saved || !saved.ok) throw new Error('ORDER_SAVE_FAILED');
      SpreadsheetApp.flush();
    } catch (e) {
      // compensate: give back budget, remove snapshot/ledger rows, so a retry starts clean
      reserved.forEach(function(r){ var d = budgetDecide(budgetRowsMapped_(ss), { requestId: r.requestId, scheme: r.scheme, type: 'RELEASE' }); if (d.action === 'APPEND') appendBudget_(budSh, d.row); });
      deleteRowsByOid_(ss, TAB_ORDER_SCHEME, oid); deleteRowsByOid_(ss, TAB_BENEFIT_LEDGER, oid);
      return { ok: false, error: String(e.message || e), retry: String(e.message||e).indexOf('BUDGET') !== 0 };
    }
    return { ok: true, duplicate: false, oid: oid, confirmed: true, schemes: ev, differences: diffs,
             message: diffs.length ? 'Scheme result changed after server confirmation' : 'Order saved and schemes confirmed' };
  } finally { lock.releaseLock(); }
}

// Same rows as saveOrder() (same columns), but written in ONE call and without colorRows(), which touches every
// existing row (slow: measured ~20 s per order on DEV with ~160 rows). Colouring is cosmetic only.
function saveOrderFast_(order){
  var ss = SpreadsheetApp.openById(SHEET_ID), sheet = makeSheet(ss, TAB_ORDERS, HDR_ORDERS), now = new Date();
  var d = Utilities.formatDate(now, 'Asia/Kolkata', 'yyyy-MM-dd'), t = Utilities.formatDate(now, 'Asia/Kolkata', 'HH:mm:ss');
  var rows = (order.items || []).map(function(it){
    return [order.oid, d, t, 'Pending', String(order.smId||'').trim(), String(order.smName||'').trim(),
      order.bid, order.bname, order.bphone || '', order.baddress || '', it.code, it.name, it.qty, it.price, it.total,
      it.comm || 0, it.commAmt || 0, order.notes || '', order.photoUrl || '', order.distributor || ''];
  });
  if (rows.length) sheet.getRange(sheet.getLastRow() + 1, 1, rows.length, HDR_ORDERS.length).setValues(rows);
  return { ok: true, oid: order.oid };
}

// Cancel: existing cancelOrder + give back budget + cancel pending free goods (needs named actor)
function cancelOrderV2(oid, reason, actor){
  if (!actor) return { ok: false, error: 'Authorised actor required' };
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(25000)) return { ok: false, retry: true, reason: 'Busy' };
  try {
    var ss = SpreadsheetApp.openById(SHEET_ID), res = cancelOrder(oid, reason, actor), released = 0, cancelled = 0;
    var budSh = ss.getSheetByName(TAB_BUDGET_LEDGER);
    budgetRowsMapped_(ss).filter(function(r){ return r.type === 'RESERVE' && r.orderId === oid; }).forEach(function(r){
      var d = budgetDecide(budgetRowsMapped_(ss), { requestId: r.requestId, scheme: r.scheme, type: 'RELEASE' });
      if (d.action === 'APPEND') { appendBudget_(budSh, d.row); released++; } });
    var lg = ss.getSheetByName(TAB_BENEFIT_LEDGER);
    for (var r = 2; lg && r <= lg.getLastRow(); r++) {
      var row = lg.getRange(r,1,1,8).getValues()[0];
      if (String(row[0]) !== oid) continue;
      var c = benefitCancel({ earned: row[3], dispatched: row[4], cancelled: row[6] }, benefitPending({ earned: row[3], dispatched: row[4], cancelled: row[6] }), actor);
      if (c.ok && c.row.cancelled !== row[6]) { lg.getRange(r,6).setValue(0); lg.getRange(r,7).setValue(c.row.cancelled); lg.getRange(r,8).setValue(new Date()); cancelled++; }
    }
    SpreadsheetApp.flush();
    return { ok: true, ordersUpdated: res.updated, budgetReleased: released, benefitsCancelled: cancelled };
  } finally { lock.releaseLock(); }
}

function getOrderSchemes(oid){
  var ss = SpreadsheetApp.openById(SHEET_ID);
  return { ok: true, oid: oid,
    lines: tabRows_(ss, TAB_ORDER_SCHEME, 14).filter(function(r){ return String(r[0]) === oid; }),
    benefits: tabRows_(ss, TAB_BENEFIT_LEDGER, 8).filter(function(r){ return String(r[0]) === oid; }) };
}

// DEV real-world order test. Run from editor AFTER deploying. Sends orders to the public DEV web app at the same moment.
// Checks: same order sent 5x is saved once; 3 different orders from one retailer at once => exactly ONE earns the 2nd-order bonus (S3).
function stressTestOrders(){
  var url = 'https://script.google.com/macros/s/AKfycbx-T8fM92q3ZevXZO46Y3syz4xGSy5TbjwF04p35dmgTdwE7araZxSbMkZA3s-26o0j/exec';
  var boxes = [{ code: 'KCTM01B006', qty: 1 }, { code: 'KCCP01B006', qty: 1 }];
  function mk(oid, bid){ return { oid: oid, smId: 'SMABD1', smName: 'Stress', distributor: 'D001', bid: bid, bname: 'Stress Retailer', items: boxes }; }
  function req(order){ return { url: url, method: 'post', contentType: 'text/plain', payload: JSON.stringify({ action: 'submitOrderV2', order: order }), muteHttpExceptions: true }; }
  var t0 = new Date().getTime();
  var stamp = Utilities.formatDate(new Date(), 'Asia/Kolkata', 'HHmmss');
  var A = 'STRESS-A' + stamp, B = 'STRESS-B' + stamp, C = 'STRESS-C' + stamp, D = 'STRESS-D' + stamp;
  var sent = [req(mk(A,'STRESSR1')), req(mk(A,'STRESSR1')), req(mk(A,'STRESSR1')), req(mk(A,'STRESSR1')), req(mk(A,'STRESSR1')),
              req(mk(B,'STRESSR2')), req(mk(C,'STRESSR2')), req(mk(D,'STRESSR2'))];
  var pending = sent.map(function(r, i){ return i; }), results = {}, rounds = 0, firstFail = 0;
  while (pending.length && rounds < 8) {
    var resp = UrlFetchApp.fetchAll(pending.map(function(i){ return sent[i]; })), next = [];
    resp.forEach(function(r, k){ var j = null; try { j = JSON.parse(r.getContentText()); } catch(e) {}
      if (j && j.ok) results[pending[k]] = j; else { next.push(pending[k]); if (rounds === 0) firstFail++; } });
    pending = next; rounds++; if (pending.length) Utilities.sleep(1500);
  }
  var ss = SpreadsheetApp.openById(SHEET_ID);
  var orders = tabRows_(ss, TAB_ORDERS, 8).filter(function(r){ return String(r[0]).indexOf('STRESS-') === 0; });
  var aLines = orders.filter(function(r){ return r[0] === A; }).length;                // 2 lines (2 items), once only
  var s3 = {}; tabRows_(ss, TAB_ORDER_SCHEME, 14).forEach(function(r){ if (r[1] === 'S3' && String(r[0]).indexOf('STRESS-') === 0) s3[r[0]] = 1; });
  var s3Orders = Object.keys(s3).filter(function(o){ return o === B || o === C || o === D; }).length;
  var dupAnswers = [0,1,2,3,4].filter(function(i){ return results[i] && results[i].duplicate; }).length;
  Logger.log('Total time for 8 orders: ' + Math.round((new Date().getTime() - t0) / 1000) + ' s');
  Logger.log('Round-1 failures (busy): ' + firstFail + ', retry rounds: ' + rounds + ', unanswered: ' + pending.length);
  Logger.log('Same order x5 -> order lines saved: ' + aLines + ' (must be 2), answered "duplicate": ' + dupAnswers + ' (must be 4)');
  Logger.log('3 simultaneous orders, one retailer -> orders earning 2nd-order bonus: ' + s3Orders + ' (must be exactly 1)');
  var pass = pending.length === 0 && aLines === 2 && dupAnswers === 4 && s3Orders === 1;
  Logger.log(pass ? 'ORDER STRESS TEST PASSED' : 'ORDER STRESS TEST FAILED');
  return pass;
}
function cleanupOrderStress(){
  var ss = SpreadsheetApp.openById(SHEET_ID);
  [TAB_ORDERS, TAB_ORDER_SCHEME, TAB_BENEFIT_LEDGER].forEach(function(t){
    var sh = ss.getSheetByName(t); if (!sh) return;
    for (var r = sh.getLastRow(); r >= 2; r--) if (String(sh.getRange(r,1).getValue()).indexOf('STRESS-') === 0) sh.deleteRow(r); });
  var bl = ss.getSheetByName(TAB_BUDGET_LEDGER);
  for (var r = bl.getLastRow(); r >= 2; r--) if (String(bl.getRange(r,6).getValue()).indexOf('STRESS-') === 0) bl.deleteRow(r);
}
