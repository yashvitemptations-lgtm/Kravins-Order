// ════════════════════════════════════════════════════════════════════════
// SECURITY LAYER (live) - sits in front of the existing doGet / doPost.
//
// To switch it on, the old entry points in Code.gs are renamed (only these two words change):
//     function doGet(e)   ->   function doGetCore_(e)
//     function doPost(e)  ->   function doPostCore_(e)
// This file then supplies the new doGet / doPost, which check access and call the old ones.
//
// Owner's rule: STRONG protection only on the Admin console. Salesmen, distributors and super stockists keep the simple
// PIN login with no extra friction. But private details (PIN, PAN, Aadhaar, bank) are never served without the admin PIN.
// To roll back: rename doGetCore_/doPostCore_ back to doGet/doPost and delete this file.
// ════════════════════════════════════════════════════════════════════════

// routes only the admin console may call (it sends the admin PIN as "apin" with each request)
var SEC_ADMIN_ONLY_ = { updateStatus:1, addProduct:1, saveProduct:1, addSalesman:1, addDistributor:1, savePartyAccess:1, bulkImportParties:1,
  savePartyAllocations:1, updatePartyStatus:1, deactivateSalesman:1, deactivateDistributor:1, resolveEditRequest:1, saveDistPartyAllocations:1,
  transferParty:1, updatePartyFull:1 };
// admin-only GET actions (migrateDistAlloc changes data)
var SEC_ADMIN_GETS_ = { migrateDistAlloc:1 };
var SEC_SENSITIVE_ = ['pin','pan','aadhaar','bank','accountNo','ifsc','accountName','docPan','docId','docAddress','docBank','docPhoto'];

function secOut_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}
// the real admin PIN, or '' when it is missing or still the old default 0000 (then admin login is refused)
function secAdminPin_() {
  var p = String(PropertiesService.getScriptProperties().getProperty('ADMIN_PIN') || '').trim();
  return (p && p !== '0000') ? p : '';
}
function secAdminOk_(pin) {
  var a = secAdminPin_(), p = String(pin || '').trim();
  return !!a && p === a;
}
// field routes: the salesman must exist and be active. No PIN, so orders are never blocked by login friction.
function secKnownSalesman_(id) {
  id = String(id || '').trim(); if (!id) return false;
  var sms = (getSalesmen() || {}).salesmen || [];
  for (var i = 0; i < sms.length; i++) if (String(sms[i].id) === id) return sms[i].active !== false;
  return false;
}
function secStrip_(content, key) {
  var o = JSON.parse(content);
  (o[key] || []).forEach(function(x){ SEC_SENSITIVE_.forEach(function(f){ delete x[f]; }); });
  return o;
}

function doGet(e) {
  var p = (e && e.parameter) || {};
  try {
    if (p.action === 'verifyPin' && p.role === 'admin') {
      if (!secAdminPin_()) return secOut_({ ok:false, error:'Admin PIN is not set - set ADMIN_PIN (not 0000) in Script Properties' });
      if (!secAdminOk_(p.pin)) return secOut_({ ok:false, error:'Incorrect admin PIN' });
      return secOut_({ ok:true, id:'ADMIN', name:'Admin' });
    }
    if (SEC_ADMIN_GETS_[p.action] && !secAdminOk_(p.apin)) return secOut_({ ok:false, error:'Admin PIN required', auth:true });
    var res = doGetCore_(e);
    if ((p.action === 'salesmen' || p.action === 'distributors') && !secAdminOk_(p.apin)) {
      return secOut_(secStrip_(res.getContent(), p.action));
    }
    return res;
  } catch (err) {
    return secOut_({ ok:false, error:String(err) });
  }
}

function doPost(e) {
  var lock = null;
  try {
    var b = JSON.parse(e.postData.contents), a = b.action, admin = secAdminOk_(b.apin);
    if (SEC_ADMIN_ONLY_[a]) {
      if (!admin) return secOut_({ ok:false, error:'Admin PIN required - please log in again', auth:true });
    } else if (!admin) {
      var sm = null;
      if (a === 'submitOrder') sm = (b.order || {}).smId;
      else if (a === 'saveVisit') sm = (b.visit || b).smId;
      else if (a === 'addParty') sm = (b.party || {}).addedBy || (b.party || {}).smId;
      else if (a === 'editOrder' || a === 'cancelOrder') sm = b.actor;
      if (sm !== null && !(a === 'addParty' && !sm) && !secKnownSalesman_(sm)) {
        return secOut_({ ok:false, error:'Unknown or inactive salesman - please log in again', auth:true });
      }
    }
    if (SEC_ADMIN_ONLY_[a]) {
      // one admin save at a time (two saves at the same second used to overwrite each other's row)
      lock = LockService.getScriptLock();
      if (!lock.tryLock(25000)) { lock = null; return secOut_({ ok:false, retry:true, error:'Busy - please try again' }); }
      // saving an existing salesman/distributor with the PIN box left blank must never wipe the PIN
      var rec = a === 'addSalesman' ? b.salesman : (a === 'addDistributor' ? b.distributor : null);
      if (rec && rec.id && !String(rec.pin || '').trim()) {
        var cur = a === 'addSalesman' ? (getSalesmen() || {}).salesmen : (getDistributors() || {}).distributors;
        (cur || []).forEach(function(x){ if (String(x.id) === String(rec.id)) rec.pin = x.pin; });
        e = { postData: { contents: JSON.stringify(b) }, parameter: e.parameter };
      }
    }
    return doPostCore_(e);
  } catch (err) {
    return secOut_({ ok:false, error:String(err) });
  } finally {
    if (lock) { try { lock.releaseLock(); } catch (x) {} }
  }
}
