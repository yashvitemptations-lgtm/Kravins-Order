// ═══════════════════════════════════════════════════════════════════════════
// KRAVINS ORGANISATION STRUCTURE  (DEV)  -  configurable, effective-dated.
// Levels, people, territories and coverage are ROWS the admin edits. Nothing about
// "ASM" or "Sales Officer" is hard-coded: a new level is just a new row in Org_Levels.
// Independent of the Trade Scheme Engine and of the Incentive Engine; both may read it.
// Dates are 'yyyy-mm-dd' strings (compare as text). Open-ended: To = ''.
// ═══════════════════════════════════════════════════════════════════════════
var ORG_VERSION = '2026.12.22-org1';

// ───────────── Part A: pure logic (no Google services; unit-tested in Node) ─────────────
var OrgCore = (function(){
  var DRE = /^\d{4}-\d{2}-\d{2}$/;
  function dayBefore(d){ var t = new Date(d + 'T00:00:00Z'); t.setUTCDate(t.getUTCDate() - 1); return t.toISOString().slice(0,10); }
  function activeAt(r, date){
    if (r.active === false || r.active === 'No' || r.active === 'FALSE') return false;
    if (r.from && date < r.from) return false;
    if (r.to && date > r.to) return false;
    return true;
  }
  function rowAt(rows, entityId, date){
    for (var i = 0; i < rows.length; i++) if (rows[i].entityId === entityId && activeAt(rows[i], date)) return rows[i];
    return null;
  }
  function levelOf(levels, code){ for (var i = 0; i < levels.length; i++) if (levels[i].code === code) return levels[i]; return null; }
  function csv(v){ return String(v || '').split(',').map(function(x){ return x.trim(); }).filter(Boolean); }

  // Reporting chain (nearest first) as it stood on `date`. Stops on a missing parent; throws on a loop.
  function chainAt(rows, entityId, date){
    var out = [], seen = {}, cur = rowAt(rows, entityId, date);
    while (cur && cur.parentId) {
      if (seen[cur.parentId]) throw new Error('Reporting loop at ' + cur.parentId);
      seen[cur.parentId] = 1;
      var p = rowAt(rows, cur.parentId, date);
      if (!p) break;
      out.push(p); cur = p;
    }
    return out;
  }
  function ancestorAtLevel(rows, entityId, levelCode, date){
    var ch = chainAt(rows, entityId, date);
    for (var i = 0; i < ch.length; i++) if (ch[i].levelCode === levelCode) return ch[i].entityId;
    return null;
  }
  // Everyone under a manager on `date` (direct and indirect). Optional level filter.
  function subtreeAt(rows, managerId, date, levelCode){
    var kids = {}, i;
    for (i = 0; i < rows.length; i++) if (rows[i].parentId && activeAt(rows[i], date)) (kids[rows[i].parentId] = kids[rows[i].parentId] || []).push(rows[i]);
    var out = [], stack = (kids[managerId] || []).slice(), seen = {};
    while (stack.length) {
      var r = stack.pop(); if (seen[r.entityId]) continue; seen[r.entityId] = 1;
      if (!levelCode || r.levelCode === levelCode) out.push(r.entityId);
      (kids[r.entityId] || []).forEach(function(k){ stack.push(k); });
    }
    return out.sort();
  }

  // ── validation of a level definition ──
  function validateLevel(l, levels){
    if (!l.code || !/^[A-Z0-9_]{2,20}$/.test(l.code)) return 'Level code must be 2-20 capital letters, digits or _';
    if (!l.name || !String(l.name).trim()) return 'Level name is required';
    if (!(Number(l.rank) >= 1)) return 'Rank must be 1 or more (1 = top)';
    var tr = String(l.track || '').toUpperCase();
    if (tr !== 'SALES' && tr !== 'DISTRIBUTION') return 'Track must be SALES or DISTRIBUTION';
    var ps = csv(l.parents);
    for (var i = 0; i < ps.length; i++) {
      var p = levelOf(levels, ps[i]);
      if (!p) return 'Unknown parent level ' + ps[i];
      if (ps[i] === l.code) return 'A level cannot report to itself';
      if (String(p.track).toUpperCase() !== tr) return 'Parent level must be in the same track';
    }
    return '';
  }

  // ── validation of a person/entity row against the structure on its own dates ──
  // row: {entityId,name,levelCode,parentId,from,to,...}; rows = all existing rows (the row itself may be among them via rowId)
  function validateRow(row, rows, levels){
    if (!row.entityId) return 'Entity id missing';
    if (!row.name || !String(row.name).trim()) return 'Name is required';
    var lv = levelOf(levels, row.levelCode);
    if (!lv || lv.active === false || lv.active === 'No') return 'Unknown or inactive level ' + row.levelCode;
    if (!DRE.test(row.from || '')) return 'Effective-from date must be yyyy-mm-dd';
    if (row.to && !DRE.test(row.to)) return 'Effective-to date must be yyyy-mm-dd';
    if (row.to && row.to < row.from) return 'Effective-to is before effective-from';
    var allowed = csv(lv.parents);
    if (row.parentId) {
      if (row.parentId === row.entityId) return 'Someone cannot report to themselves';
      if (!allowed.length) return lv.name + ' is a top level and cannot have a manager';
      var par = rowAt(rows.filter(function(r){ return r.rowId !== row.rowId; }), row.parentId, row.from);
      if (!par) return 'Manager ' + row.parentId + ' is not active on ' + row.from;
      if (allowed.indexOf(par.levelCode) < 0) return lv.name + ' must report to ' + allowed.join(' or ') + ', not ' + par.levelCode;
      // loop check: walk up from the parent; we must never reach this entity
      var cur = par, guard = 0;
      while (cur && cur.parentId && guard++ < 50) {
        if (cur.parentId === row.entityId) return 'That would create a reporting loop';
        cur = rowAt(rows.filter(function(r){ return r.rowId !== row.rowId; }), cur.parentId, row.from);
      }
    } else if (allowed.length && lv.requireParent === true) return lv.name + ' must have a manager';
    // no overlap with the same entity's other periods
    for (var i = 0; i < rows.length; i++) {
      var o = rows[i]; if (o.entityId !== row.entityId || o.rowId === row.rowId) continue;
      var oTo = o.to || '9999-12-31', nTo = row.to || '9999-12-31';
      if (row.from <= oTo && o.from <= nTo) return 'Dates overlap this person\'s existing record (' + o.from + ' to ' + (o.to || 'open') + ')';
    }
    return '';
  }

  // A move / promotion / transfer: closes the open record the day before `from` and opens a new one.
  // Returns {close:{rowId,to}, add:{...}} or {error}.
  function planMove(rows, entityId, changes, from){
    if (!DRE.test(from || '')) return { error: 'Effective date must be yyyy-mm-dd' };
    var cur = null;
    for (var i = 0; i < rows.length; i++) if (rows[i].entityId === entityId && !rows[i].to) cur = rows[i];
    if (!cur) return { error: 'No open record for ' + entityId };
    if (from <= cur.from) return { error: 'New date must be after the current record started (' + cur.from + ')' };
    var nxt = {}; for (var k in cur) nxt[k] = cur[k];
    for (var c in changes) nxt[c] = changes[c];
    nxt.rowId = ''; nxt.from = from; nxt.to = '';
    return { close: { rowId: cur.rowId, to: dayBefore(from) }, add: nxt, previous: cur };
  }

  // ── territory coverage: shared territories must not exceed 100% on any day ──
  function validateCoverage(cov, all){
    if (!cov.entityId || !cov.geoId) return 'Employee and territory are required';
    if (!DRE.test(cov.from || '')) return 'From date must be yyyy-mm-dd';
    if (cov.to && cov.to < cov.from) return 'To is before from';
    var sh = Number(cov.share); if (!(sh > 0 && sh <= 100)) return 'Share must be above 0 and up to 100';
    var edges = [cov.from];
    all.forEach(function(c){ if (c.geoId === cov.geoId && c.rowId !== cov.rowId) { edges.push(c.from); if (c.to) edges.push(c.to); } });
    for (var i = 0; i < edges.length; i++) {
      var d = edges[i]; if (d < cov.from || (cov.to && d > cov.to)) continue;
      var sum = sh;
      all.forEach(function(c){ if (c.geoId === cov.geoId && c.rowId !== cov.rowId && c.from <= d && (!c.to || d <= c.to)) sum += Number(c.share); });
      if (sum > 100.0001) return 'Shares for this territory would add up to ' + sum + '% on ' + d;
    }
    return '';
  }
  function coverageAt(all, geoId, date){
    return all.filter(function(c){ return c.geoId === geoId && c.from <= date && (!c.to || date <= c.to); })
      .map(function(c){ return { entityId: c.entityId, share: Number(c.share) }; });
  }
  // Territory tree helper for roll-ups (territory -> area -> region)
  function geoAncestor(geo, geoId, levelCode, date){
    var cur = null, i;
    function at(id){ for (i = 0; i < geo.length; i++) if (geo[i].geoId === id && activeAt(geo[i], date)) return geo[i]; return null; }
    cur = at(geoId); var guard = 0;
    while (cur && guard++ < 50) { if (cur.levelCode === levelCode) return cur.geoId; cur = cur.parentId ? at(cur.parentId) : null; }
    return null;
  }
  return { activeAt: activeAt, rowAt: rowAt, chainAt: chainAt, ancestorAtLevel: ancestorAtLevel, subtreeAt: subtreeAt,
           validateLevel: validateLevel, validateRow: validateRow, planMove: planMove, dayBefore: dayBefore,
           validateCoverage: validateCoverage, coverageAt: coverageAt, geoAncestor: geoAncestor };
})();

// ───────────── Part B: sheets and endpoints (Apps Script) ─────────────
var ORG_TABS = {
  'Org_Levels':   ['Code','Name','Rank','Track','Parents','RequireParent','Active','Notes'],
  'Org_Entities': ['RowID','EntityID','Name','LevelCode','ParentID','LinkType','LinkID','From','To','Active','Note','UpdatedBy','UpdatedAt'],
  'Geo_Levels':   ['Code','Name','Rank','Parents','Active'],
  'Geo_Nodes':    ['RowID','GeoID','Name','LevelCode','ParentID','From','To','Active'],
  'Org_Coverage': ['RowID','EntityID','GeoID','Share','From','To','Note','UpdatedBy'],
  'Org_Audit':    ['Time','Action','Actor','Before','After']
};
function orgAdminOk_(pin){ return String(pin||'').trim() === (PropertiesService.getScriptProperties().getProperty('ADMIN_PIN') || '0000'); }
function orgLocked_(fn){
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(25000)) return { ok:false, retry:true, error:'Busy - please try again' };
  try { return fn(); } finally { lock.releaseLock(); }
}
function orgD_(v){ return v instanceof Date ? Utilities.formatDate(v,'Asia/Kolkata','yyyy-MM-dd') : String(v||'').slice(0,10); }
function orgToday_(){ return Utilities.formatDate(new Date(),'Asia/Kolkata','yyyy-MM-dd'); }
function orgAudit_(ss, action, actor, before, after){
  ss.getSheetByName('Org_Audit').appendRow([new Date(), action, actor, before ? JSON.stringify(before).slice(0,1500) : '', after ? JSON.stringify(after).slice(0,1500) : '']);
}
function orgReadTab_(ss, name){
  var sh = ss.getSheetByName(name); if (!sh || sh.getLastRow() < 2) return [];
  return sh.getRange(2,1,sh.getLastRow()-1,ORG_TABS[name].length).getValues();
}
function orgTrue_(v){ return !(v === false || String(v).toLowerCase() === 'no' || String(v).toLowerCase() === 'false'); }

function orgLoad_(ss){
  var levels = orgReadTab_(ss,'Org_Levels').filter(function(r){return r[0];}).map(function(r){
    return { code:String(r[0]), name:String(r[1]), rank:Number(r[2]), track:String(r[3]), parents:String(r[4]||''), requireParent:String(r[5]).toLowerCase()==='yes', active:orgTrue_(r[6]), notes:String(r[7]||'') }; });
  var rows = orgReadTab_(ss,'Org_Entities').filter(function(r){return r[0];}).map(function(r,i){
    return { rowId:String(r[0]), entityId:String(r[1]), name:String(r[2]), levelCode:String(r[3]), parentId:String(r[4]||''), linkType:String(r[5]||''), linkId:String(r[6]||''),
             from:orgD_(r[7]), to:orgD_(r[8]), active:orgTrue_(r[9]), note:String(r[10]||''), _line:i+2 }; });
  var geoLevels = orgReadTab_(ss,'Geo_Levels').filter(function(r){return r[0];}).map(function(r){ return { code:String(r[0]), name:String(r[1]), rank:Number(r[2]), parents:String(r[3]||''), active:orgTrue_(r[4]) }; });
  var geo = orgReadTab_(ss,'Geo_Nodes').filter(function(r){return r[0];}).map(function(r,i){
    return { rowId:String(r[0]), geoId:String(r[1]), name:String(r[2]), levelCode:String(r[3]), parentId:String(r[4]||''), from:orgD_(r[5]), to:orgD_(r[6]), active:orgTrue_(r[7]), _line:i+2 }; });
  var cov = orgReadTab_(ss,'Org_Coverage').filter(function(r){return r[0];}).map(function(r,i){
    return { rowId:String(r[0]), entityId:String(r[1]), geoId:String(r[2]), share:Number(r[3]), from:orgD_(r[4]), to:orgD_(r[5]), note:String(r[6]||''), _line:i+2 }; });
  return { levels:levels, rows:rows, geoLevels:geoLevels, geo:geo, coverage:cov };
}
function orgNextId_(prefix, existing){
  var max = 0; existing.forEach(function(id){ var m = String(id).match(new RegExp('^'+prefix+'(\\d+)$')); if (m) max = Math.max(max, Number(m[1])); });
  return prefix + ('000' + (max+1)).slice(-3);
}
function orgRowOut_(e){ return [e.rowId,e.entityId,e.name,e.levelCode,e.parentId||'',e.linkType||'',e.linkId||'',e.from,e.to||'',e.active===false?'No':'Yes',e.note||'',e.updatedBy||'',new Date()]; }

// Creates the tabs and seeds the Director's proposed ladder as DATA. Never overwrites an existing tab.
function setupOrgSheets(){
  var ss = SpreadsheetApp.openById(SHEET_ID), created = [];
  Object.keys(ORG_TABS).forEach(function(n){
    if (ss.getSheetByName(n)) return;
    var sh = ss.insertSheet(n); sh.getRange(1,1,1,ORG_TABS[n].length).setValues([ORG_TABS[n]]).setFontWeight('bold'); sh.setFrozenRows(1); created.push(n);
  });
  var lv = ss.getSheetByName('Org_Levels');
  if (lv.getLastRow() < 2) {
    [['DIR','Sales Director',1,'SALES','','No','Yes','Top of the sales ladder'],
     ['RSH','Regional Sales Head',2,'SALES','DIR','No','Yes',''],
     ['ASM','Area Sales Manager',3,'SALES','RSH','No','Yes',''],
     ['SO','Sales Officer',4,'SALES','ASM','No','Yes',''],
     ['SM','Salesman',5,'SALES','SO,ASM','No','Yes','Takes orders; may report to a Sales Officer or directly to an ASM'],
     ['SS','Super Stockist',1,'DISTRIBUTION','','No','Yes',''],
     ['DIST','Distributor',2,'DISTRIBUTION','SS','No','Yes',''],
     ['SUBD','Sub-distributor',3,'DISTRIBUTION','DIST','No','Yes','']].forEach(function(r){ lv.appendRow(r); });
  }
  var gl = ss.getSheetByName('Geo_Levels');
  if (gl.getLastRow() < 2) {
    [['REGION','Region',1,'','Yes'],['AREA','Area',2,'REGION','Yes'],['TERRITORY','Territory',3,'AREA','Yes'],['BEAT','Beat',4,'TERRITORY','Yes']].forEach(function(r){ gl.appendRow(r); });
  }
  return { ok:true, created:created, version:ORG_VERSION };
}

function orgGet(pin){
  if (!orgAdminOk_(pin)) return { ok:false, error:'Incorrect admin PIN' };
  var ss = SpreadsheetApp.openById(SHEET_ID); if (!ss.getSheetByName('Org_Levels')) return { ok:false, error:'Structure tabs not set up yet. Run setupOrgSheets once.' };
  var d = orgLoad_(ss); d.ok = true; d.today = orgToday_(); return d;
}
function orgSaveLevel(pin, actor, l){
  if (!orgAdminOk_(pin)) return { ok:false, error:'Incorrect admin PIN' };
  if (!actor) return { ok:false, error:'Your name is required' };
  return orgLocked_(function(){
    var ss = SpreadsheetApp.openById(SHEET_ID), d = orgLoad_(ss), sh = ss.getSheetByName('Org_Levels');
    l.code = String(l.code||'').trim().toUpperCase();
    var err = OrgCore.validateLevel({ code:l.code, name:l.name, rank:l.rank, track:l.track, parents:l.parents }, d.levels); if (err) return { ok:false, error:err };
    var idx = -1; d.levels.forEach(function(x,i){ if (x.code === l.code) idx = i; });
    var row = [l.code, String(l.name).trim(), Number(l.rank), String(l.track).toUpperCase(), csvJoin_(l.parents), l.requireParent?'Yes':'No', l.active===false?'No':'Yes', l.notes||''];
    if (idx >= 0) { sh.getRange(idx+2,1,1,8).setValues([row]); orgAudit_(ss,'LEVEL_EDIT',actor,d.levels[idx],row); }
    else { sh.appendRow(row); orgAudit_(ss,'LEVEL_ADD',actor,null,row); }
    return { ok:true, message: idx>=0 ? 'Level updated' : 'Level added' };
  });
}
function csvJoin_(v){ return String(v||'').split(',').map(function(x){return x.trim().toUpperCase();}).filter(Boolean).join(','); }

// Create a new person/entity (fresh EntityID unless a master id is supplied for linking).
function orgAddEntity(pin, actor, e){
  if (!orgAdminOk_(pin)) return { ok:false, error:'Incorrect admin PIN' };
  if (!actor) return { ok:false, error:'Your name is required' };
  return orgLocked_(function(){
    var ss = SpreadsheetApp.openById(SHEET_ID), d = orgLoad_(ss), sh = ss.getSheetByName('Org_Entities');
    var ids = d.rows.map(function(r){return r.entityId;});
    var eid = String(e.entityId||'').trim() || orgNextId_('E', ids);
    if (ids.indexOf(eid) >= 0) return { ok:false, error:'ID '+eid+' already exists - use Move to change it' };
    var row = { rowId:orgNextId_('R', d.rows.map(function(r){return r.rowId;})), entityId:eid, name:e.name, levelCode:e.levelCode, parentId:e.parentId||'', linkType:e.linkType||'', linkId:e.linkId||'', from:e.from, to:e.to||'', active:true, note:e.note||'', updatedBy:actor };
    var err = OrgCore.validateRow(row, d.rows, d.levels); if (err) return { ok:false, error:err };
    sh.appendRow(orgRowOut_(row)); orgAudit_(ss,'ENTITY_ADD',actor,null,row);
    return { ok:true, entityId:eid, message:'Added '+row.name };
  });
}
// Move / transfer / promote: keeps the old record (closed the day before) and opens a new one.
function orgMoveEntity(pin, actor, entityId, changes, from){
  if (!orgAdminOk_(pin)) return { ok:false, error:'Incorrect admin PIN' };
  if (!actor) return { ok:false, error:'Your name is required' };
  return orgLocked_(function(){
    var ss = SpreadsheetApp.openById(SHEET_ID), d = orgLoad_(ss), sh = ss.getSheetByName('Org_Entities');
    var allowed = { name:1, levelCode:1, parentId:1, linkType:1, linkId:1, note:1 }, ch = {};
    Object.keys(changes||{}).forEach(function(k){ if (allowed[k]) ch[k] = changes[k]; });
    var plan = OrgCore.planMove(d.rows, entityId, ch, from); if (plan.error) return { ok:false, error:plan.error };
    var closedRows = d.rows.map(function(r){ return r.rowId === plan.close.rowId ? Object.assign({}, r, { to:plan.close.to }) : r; });
    plan.add.rowId = orgNextId_('R', d.rows.map(function(r){return r.rowId;})); plan.add.updatedBy = actor;
    var err = OrgCore.validateRow(plan.add, closedRows, d.levels); if (err) return { ok:false, error:err };
    var cur = d.rows.filter(function(r){ return r.rowId === plan.close.rowId; })[0];
    sh.getRange(cur._line,9).setValue(plan.close.to);                 // close old record
    sh.appendRow(orgRowOut_(plan.add));                                // open new one
    orgAudit_(ss,'ENTITY_MOVE',actor,plan.previous,plan.add);
    return { ok:true, message:'Effective '+from+'. Earlier history is kept unchanged.' };
  });
}
// Exit / end of assignment. Last day is inclusive.
function orgEndEntity(pin, actor, entityId, lastDay){
  if (!orgAdminOk_(pin)) return { ok:false, error:'Incorrect admin PIN' };
  if (!actor) return { ok:false, error:'Your name is required' };
  return orgLocked_(function(){
    var ss = SpreadsheetApp.openById(SHEET_ID), d = orgLoad_(ss), sh = ss.getSheetByName('Org_Entities');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(lastDay||'')) return { ok:false, error:'Last day must be yyyy-mm-dd' };
    var cur = null; d.rows.forEach(function(r){ if (r.entityId === entityId && !r.to) cur = r; });
    if (!cur) return { ok:false, error:'No open record for '+entityId };
    if (lastDay < cur.from) return { ok:false, error:'Last day is before the record started' };
    var kids = OrgCore.subtreeAt(d.rows, entityId, lastDay).filter(function(id){ return OrgCore.chainAt(d.rows,id,lastDay)[0] && OrgCore.chainAt(d.rows,id,lastDay)[0].entityId === entityId; });
    sh.getRange(cur._line,9).setValue(lastDay);
    orgAudit_(ss,'ENTITY_END',actor,cur,{ lastDay:lastDay, directReportsToReassign:kids });
    return { ok:true, message:'Ended on '+lastDay, directReportsToReassign:kids };
  });
}
// Link existing salesmen / distributors into the structure (no parent yet). Safe to run again.
function orgImportExisting(pin, actor, from){
  if (!orgAdminOk_(pin)) return { ok:false, error:'Incorrect admin PIN' };
  return orgLocked_(function(){
    var ss = SpreadsheetApp.openById(SHEET_ID), d = orgLoad_(ss), sh = ss.getSheetByName('Org_Entities'), added = [];
    var have = {}; d.rows.forEach(function(r){ have[r.entityId] = 1; });
    var start = from || '2026-01-01', n = d.rows.length;
    [['Master_Salesmen','SM','SALESMAN'],['Master_Distributors','DIST','DISTRIBUTOR']].forEach(function(p){
      var ms = ss.getSheetByName(p[0]); if (!ms || ms.getLastRow() < 2) return;
      ms.getRange(2,1,ms.getLastRow()-1,2).getValues().forEach(function(r){
        var id = String(r[0]||'').trim(); if (!id || have[id]) return; have[id] = 1;
        var row = { rowId:'R'+('000'+(++n)).slice(-3), entityId:id, name:String(r[1]||id), levelCode:p[1], parentId:'', linkType:p[2], linkId:id, from:start, to:'', active:true, note:'imported', updatedBy:actor||'import' };
        sh.appendRow(orgRowOut_(row)); added.push(id);
      });
    });
    orgAudit_(ss,'IMPORT',actor||'import',null,{ added:added });
    return { ok:true, added:added };
  });
}
function orgSaveGeoLevel(pin, actor, l){
  if (!orgAdminOk_(pin)) return { ok:false, error:'Incorrect admin PIN' };
  return orgLocked_(function(){
    var ss = SpreadsheetApp.openById(SHEET_ID), d = orgLoad_(ss), sh = ss.getSheetByName('Geo_Levels');
    var code = String(l.code||'').trim().toUpperCase(); if (!/^[A-Z0-9_]{2,20}$/.test(code)) return { ok:false, error:'Code must be 2-20 capital letters or digits' };
    if (!String(l.name||'').trim()) return { ok:false, error:'Name is required' };
    var idx = -1; d.geoLevels.forEach(function(x,i){ if (x.code === code) idx = i; });
    var row = [code, String(l.name).trim(), Number(l.rank)||1, csvJoin_(l.parents), l.active===false?'No':'Yes'];
    if (idx >= 0) sh.getRange(idx+2,1,1,5).setValues([row]); else sh.appendRow(row);
    orgAudit_(ss,idx>=0?'GEOLEVEL_EDIT':'GEOLEVEL_ADD',actor,null,row);
    return { ok:true };
  });
}
function orgSaveGeo(pin, actor, g){
  if (!orgAdminOk_(pin)) return { ok:false, error:'Incorrect admin PIN' };
  if (!actor) return { ok:false, error:'Your name is required' };
  return orgLocked_(function(){
    var ss = SpreadsheetApp.openById(SHEET_ID), d = orgLoad_(ss), sh = ss.getSheetByName('Geo_Nodes');
    if (!String(g.name||'').trim()) return { ok:false, error:'Name is required' };
    var lv = null; d.geoLevels.forEach(function(x){ if (x.code === g.levelCode) lv = x; }); if (!lv) return { ok:false, error:'Unknown territory level' };
    if (g.parentId) {
      var par = null; d.geo.forEach(function(x){ if (x.geoId === g.parentId && !x.to) par = x; });
      if (!par) return { ok:false, error:'Parent not found' };
      var ok = String(lv.parents||'').split(',').indexOf(par.levelCode) >= 0; if (!ok) return { ok:false, error:lv.name+' must sit under '+lv.parents };
    } else if (lv.parents) return { ok:false, error:lv.name+' must have a parent ('+lv.parents+')' };
    var gid = String(g.geoId||'').trim();
    if (gid) { // rename / re-parent in place (territory identity is stable)
      var cur = null; d.geo.forEach(function(x){ if (x.geoId === gid && !x.to) cur = x; }); if (!cur) return { ok:false, error:'Territory not found' };
      sh.getRange(cur._line,3,1,3).setValues([[String(g.name).trim(), g.levelCode, g.parentId||'']]); orgAudit_(ss,'GEO_EDIT',actor,cur,g); return { ok:true, geoId:gid };
    }
    gid = orgNextId_('G', d.geo.map(function(x){return x.geoId;}));
    sh.appendRow([orgNextId_('GR', d.geo.map(function(x){return x.rowId;})), gid, String(g.name).trim(), g.levelCode, g.parentId||'', g.from||'2026-01-01', '', 'Yes']);
    orgAudit_(ss,'GEO_ADD',actor,null,g); return { ok:true, geoId:gid };
  });
}
function orgSetCoverage(pin, actor, c){
  if (!orgAdminOk_(pin)) return { ok:false, error:'Incorrect admin PIN' };
  if (!actor) return { ok:false, error:'Your name is required' };
  return orgLocked_(function(){
    var ss = SpreadsheetApp.openById(SHEET_ID), d = orgLoad_(ss), sh = ss.getSheetByName('Org_Coverage');
    var cov = { rowId:'', entityId:c.entityId, geoId:c.geoId, share:Number(c.share), from:c.from, to:c.to||'' };
    var err = OrgCore.validateCoverage(cov, d.coverage); if (err) return { ok:false, error:err };
    if (!OrgCore.rowAt(d.rows, c.entityId, c.from)) return { ok:false, error:'That employee is not active on '+c.from };
    if (!d.geo.some(function(g){ return g.geoId === c.geoId; })) return { ok:false, error:'Territory not found' };
    cov.rowId = orgNextId_('C', d.coverage.map(function(x){return x.rowId;}));
    sh.appendRow([cov.rowId,cov.entityId,cov.geoId,cov.share,cov.from,cov.to,c.note||'',actor]); orgAudit_(ss,'COVERAGE_ADD',actor,null,cov);
    return { ok:true };
  });
}
function orgEndCoverage(pin, actor, rowId, lastDay){
  if (!orgAdminOk_(pin)) return { ok:false, error:'Incorrect admin PIN' };
  return orgLocked_(function(){
    var ss = SpreadsheetApp.openById(SHEET_ID), d = orgLoad_(ss), sh = ss.getSheetByName('Org_Coverage'), cur = null;
    d.coverage.forEach(function(x){ if (x.rowId === rowId) cur = x; }); if (!cur) return { ok:false, error:'Not found' };
    if (!/^\d{4}-\d{2}-\d{2}$/.test(lastDay||'') || lastDay < cur.from) return { ok:false, error:'Last day must be yyyy-mm-dd and not before the start' };
    sh.getRange(cur._line,6).setValue(lastDay); orgAudit_(ss,'COVERAGE_END',actor,cur,{ lastDay:lastDay }); return { ok:true };
  });
}
// Read-only helper for other engines: who is under `entityId` on `date` (optionally one level only).
function orgTeam(pin, entityId, date, levelCode){
  if (!orgAdminOk_(pin)) return { ok:false, error:'Incorrect admin PIN' };
  var d = orgLoad_(SpreadsheetApp.openById(SHEET_ID));
  return { ok:true, team: OrgCore.subtreeAt(d.rows, entityId, date || orgToday_(), levelCode||'') };
}
