const fs=require('fs'),vm=require('vm'),assert=require('assert');
const ctx=vm.createContext({console,JSON,Date,Math,Error,String,Number,Object,Array,RegExp});
vm.runInContext(fs.readFileSync(__dirname+'/../OrgStructure.gs','utf8')+';this.OrgCore=OrgCore;',ctx);
const O=ctx.OrgCore;let n=0;
const J=x=>JSON.stringify(x);
const eq=(a,b)=>assert.strictEqual(J(a),J(b));
function t(name,fn){try{fn();n++;console.log('PASS',name);}catch(e){console.log('FAIL',name,'\n ',e.message);process.exitCode=1;}}

// Director's proposed ladder, as DATA
const L=[
 {code:'DIR',name:'Sales Director',rank:1,track:'SALES',parents:''},
 {code:'RSH',name:'Regional Sales Head',rank:2,track:'SALES',parents:'DIR'},
 {code:'ASM',name:'Area Sales Manager',rank:3,track:'SALES',parents:'RSH'},
 {code:'SO', name:'Sales Officer',rank:4,track:'SALES',parents:'ASM'},
 {code:'SM', name:'Salesman',rank:5,track:'SALES',parents:'SO,ASM'},          // may report to SO or directly to ASM
 {code:'SS', name:'Super Stockist',rank:1,track:'DISTRIBUTION',parents:''},
 {code:'DIST',name:'Distributor',rank:2,track:'DISTRIBUTION',parents:'SS'}];
let id=0;const R=(entityId,name,levelCode,parentId,from,to)=>({rowId:'r'+(++id),entityId,name,levelCode,parentId:parentId||'',from,to:to||'',active:true});
const rows=[R('D1','Director','DIR','','2026-01-01'),R('RH1','Region West','RSH','D1','2026-01-01'),
 R('A1','ASM Ahmedabad','ASM','RH1','2026-01-01'),R('A2','ASM Surat','ASM','RH1','2026-01-01'),
 R('O1','SO One','SO','A1','2026-01-01'),R('S1','Vikas','SM','O1','2026-01-01'),R('S2','Ajay','SM','O1','2026-01-01'),R('S3','Direct to ASM','SM','A2','2026-01-01')];

t('chain from salesman up to director',()=>eq(O.chainAt(rows,'S1','2026-06-01').map(r=>r.entityId),['O1','A1','RH1','D1']));
t('ancestor at level ASM',()=>assert.strictEqual(O.ancestorAtLevel(rows,'S1','ASM','2026-06-01'),'A1'));
t('salesman reporting directly to ASM still resolves',()=>assert.strictEqual(O.ancestorAtLevel(rows,'S3','ASM','2026-06-01'),'A2'));
t('team of ASM = indirect reports (salesmen)',()=>eq(O.subtreeAt(rows,'A1','2026-06-01','SM'),['S1','S2']));
t('team of region includes everything below',()=>assert.strictEqual(O.subtreeAt(rows,'RH1','2026-06-01').length,6));
t('valid level definitions pass',()=>L.forEach(l=>assert.strictEqual(O.validateLevel(l,L),'')));
t('new level can be added as data (Zonal Manager between RSH and ASM)',()=>assert.strictEqual(O.validateLevel({code:'ZSM',name:'Zonal Manager',rank:3,track:'SALES',parents:'RSH'},L),''));
t('level with unknown parent rejected',()=>assert.match(O.validateLevel({code:'XX1',name:'X',rank:2,track:'SALES',parents:'NOPE'},L),/Unknown parent/));
t('level crossing tracks rejected',()=>assert.match(O.validateLevel({code:'XX1',name:'X',rank:2,track:'SALES',parents:'SS'},L),/same track/));
t('bad level code rejected',()=>assert.match(O.validateLevel({code:'a',name:'x',rank:1,track:'SALES',parents:''},L),/Level code/));

t('adding a salesman under a Super Stockist is rejected',()=>{const r=R('S9','X','SM','D1','2026-02-01');assert.match(O.validateRow(r,rows,L),/must report to/);});
t('adding a salesman under a Sales Officer is accepted',()=>assert.strictEqual(O.validateRow(R('S9','X','SM','O1','2026-02-01'),rows,L),''));
t('manager must be active on the start date',()=>assert.match(O.validateRow(R('S9','X','SM','O1','2025-01-01'),rows,L),/not active/));
t('overlap with the same person is rejected',()=>assert.match(O.validateRow(R('S1','Vikas','SM','A1','2026-03-01'),rows,L),/overlap/));
t('top level cannot have a manager',()=>assert.match(O.validateRow(R('D2','Dir2','DIR','D1','2026-02-01'),rows,L),/top level/));
t('self-reporting rejected',()=>assert.match(O.validateRow(R('S9','X','SM','S9','2026-02-01'),rows,L),/themselves/));
t('reporting loop rejected',()=>{
  const lv=[{code:'M',name:'M',rank:1,track:'SALES',parents:'M'}];
  const rr=[R('P','P','M','','2026-01-01'),R('Q','Q','M','P','2026-01-01')];
  // make P report to Q while Q already reports to P (edit P's record)
  const edited={rowId:rr[0].rowId,entityId:'P',name:'P',levelCode:'M',parentId:'Q',from:'2026-01-01',to:''};
  assert.match(O.validateRow(edited,rr,lv),/loop/);
});
t('missing name / bad date rejected',()=>{assert.match(O.validateRow(R('Z','','SM','O1','2026-02-01'),rows,L),/Name/);assert.match(O.validateRow(R('Z','Z','SM','O1','01/02/2026'),rows,L),/yyyy-mm-dd/);});

// ── transfers keep history ──
t('transfer closes old record the day before and opens a new one',()=>{
  const p=O.planMove(rows,'S1',{parentId:'A2'},'2026-07-01');
  assert.strictEqual(p.close.to,'2026-06-30');assert.strictEqual(p.add.parentId,'A2');assert.strictEqual(p.add.from,'2026-07-01');assert.strictEqual(p.add.to,'');});
t('history is preserved after a transfer',()=>{
  const p=O.planMove(rows,'S1',{parentId:'A2'},'2026-07-01');
  const rr=rows.map(r=>r.rowId===p.close.rowId?Object.assign({},r,{to:p.close.to}):r).concat([Object.assign({rowId:'new1'},p.add,{rowId:'new1'})]);
  assert.strictEqual(O.ancestorAtLevel(rr,'S1','ASM','2026-06-30'),'A1');     // before the move
  assert.strictEqual(O.ancestorAtLevel(rr,'S1','ASM','2026-07-01'),'A2');     // after the move
  eq(O.subtreeAt(rr,'A1','2026-08-01','SM'),['S2']);
  eq(O.subtreeAt(rr,'A2','2026-08-01','SM'),['S1','S3']);
  assert.strictEqual(O.validateRow(Object.assign({},p.add,{rowId:'new1'}),rr,L),'');});
t('promotion (level change) is a move too',()=>{const p=O.planMove(rows,'O1',{levelCode:'ASM',parentId:'RH1'},'2026-09-01');assert.strictEqual(p.add.levelCode,'ASM');});
t('move dated before the current record started is rejected',()=>assert.match(O.planMove(rows,'S1',{parentId:'A2'},'2025-12-31').error,/after the current record/));
t('move for unknown person rejected',()=>assert.match(O.planMove(rows,'NOPE',{},'2026-07-01').error,/No open record/));
t('exit: closing a person drops them from the team after the last day',()=>{
  const rr=rows.map(r=>r.entityId==='S2'?Object.assign({},r,{to:'2026-05-31'}):r);
  eq(O.subtreeAt(rr,'A1','2026-05-31','SM'),['S1','S2']);eq(O.subtreeAt(rr,'A1','2026-06-01','SM'),['S1']);});

// ── territory coverage / shared allocation ──
const cov=[{rowId:'c1',entityId:'A1',geoId:'T1',share:60,from:'2026-01-01',to:''}];
t('shared territory up to 100% accepted',()=>assert.strictEqual(O.validateCoverage({rowId:'c2',entityId:'A2',geoId:'T1',share:40,from:'2026-01-01',to:''},cov),''));
t('shared territory over 100% rejected',()=>assert.match(O.validateCoverage({rowId:'c2',entityId:'A2',geoId:'T1',share:50,from:'2026-01-01',to:''},cov),/add up to/));
t('over-allocation caught on a later start date too',()=>assert.match(O.validateCoverage({rowId:'c2',entityId:'A2',geoId:'T1',share:50,from:'2026-06-01',to:'2026-12-31'},cov),/add up to/));
t('different territory not affected',()=>assert.strictEqual(O.validateCoverage({rowId:'c3',entityId:'A2',geoId:'T2',share:100,from:'2026-01-01',to:''},cov),''));
t('coverage lookup by date',()=>eq(O.coverageAt(cov,'T1','2026-03-01'),[{entityId:'A1',share:60}]));
t('bad share rejected',()=>assert.match(O.validateCoverage({rowId:'c9',entityId:'A2',geoId:'T9',share:0,from:'2026-01-01'},cov),/Share/));
const geo=[{geoId:'REG1',name:'West',levelCode:'REGION',parentId:'',active:true},{geoId:'AR1',name:'Ahd',levelCode:'AREA',parentId:'REG1',active:true},{geoId:'T1',name:'Ambawadi',levelCode:'TERR',parentId:'AR1',active:true}];
t('territory rolls up to area and region',()=>{assert.strictEqual(O.geoAncestor(geo,'T1','AREA','2026-03-01'),'AR1');assert.strictEqual(O.geoAncestor(geo,'T1','REGION','2026-03-01'),'REG1');assert.strictEqual(O.geoAncestor(geo,'T1','BEAT','2026-03-01'),null);});
console.log('\n'+n+' tests passed');
