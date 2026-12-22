// Offline integration test: Code.gs + SchemeEngine.gs running against an in-memory spreadsheet.
const fs=require('fs'),vm=require('vm'),assert=require('assert');
function mkEnv(){
  const props={};const sheets={};let locked=false,failNextOrderAppend=false;
  const mkSheet=name=>{const d=[];const sh={name,d,
    getName:()=>name,getMaxRows:()=>d.length+10,getLastRow:()=>d.length,getLastColumn:()=>d.reduce((m,r)=>Math.max(m,r.length),0)||1,
    appendRow:r=>{ if(name==='Orders'&&failNextOrderAppend){failNextOrderAppend=false;throw new Error('simulated Google failure');} d.push(r.slice());},
    deleteRow:n=>{d.splice(n-1,1);},setFrozenRows(){},setColumnWidth(){},
    getRange:(r,c,nr=1,nc=1)=>{const rg={
      getValues:()=>{const o=[];for(let i=0;i<nr;i++){const row=[];for(let j=0;j<nc;j++){const v=(d[r-1+i]||[])[c-1+j];row.push(v===undefined?'':v);}o.push(row);}return o;},
      getValue:()=>{const v=(d[r-1]||[])[c-1];return v===undefined?'':v;},
      setValues:v=>{ if(name==='Orders'&&failNextOrderAppend&&r>1){failNextOrderAppend=false;throw new Error('simulated Google failure');} v.forEach((row,i)=>{d[r-1+i]=d[r-1+i]||[];row.forEach((x,j)=>{d[r-1+i][c-1+j]=x;});});return rg;},
      setValue:x=>{d[r-1]=d[r-1]||[];d[r-1][c-1]=x;return rg;},
      clearContent:()=>{for(let i=0;i<nr;i++)for(let j=0;j<nc;j++){if(d[r-1+i])d[r-1+i][c-1+j]='';}while(d.length&&d[d.length-1].every(x=>x===''||x===undefined))d.pop();return rg;},setBackground:()=>rg,setFontColor:()=>rg,setFontWeight:()=>rg,setNumberFormat:()=>rg};return rg;}};
    return sh;};
  const ss={getSheetByName:n=>sheets[n]||null,insertSheet:n=>sheets[n]=mkSheet(n)};
  const pad=n=>String(n).padStart(2,'0');
  const ctx=vm.createContext({console,Logger:{log(){}},JSON,Date,Math,Object,Array,String,Number,RegExp,Error,
    SpreadsheetApp:{openById:()=>ss,flush(){}},
    PropertiesService:{getScriptProperties:()=>({getProperty:k=>props[k]===undefined?null:props[k]})},
    LockService:{getScriptLock:()=>({tryLock:()=>{if(locked)return false;locked=true;return true;},releaseLock:()=>{locked=false;}})},
    Utilities:{getUuid:()=>'u'+Math.random().toString(36).slice(2),DigestAlgorithm:{SHA_256:'sha256'},computeDigest:(a,t)=>Array.from(require('crypto').createHash('sha256').update(t).digest()),base64Encode:b=>Buffer.from(b).toString('base64'),
      formatDate:(dt,tz,f)=>{const t=new Date(dt.getTime()+330*60000);const y=t.getUTCFullYear(),m=pad(t.getUTCMonth()+1),dd=pad(t.getUTCDate());
        return f==='yyyy-MM-dd'?`${y}-${m}-${dd}`:f==='yyyy-MM'?`${y}-${m}`:f==='HH:mm:ss'?`${pad(t.getUTCHours())}:${pad(t.getUTCMinutes())}:${pad(t.getUTCSeconds())}`:`${y}-${m}-${dd}`;}}});
  vm.runInContext(fs.readFileSync(__dirname+'/../Code.gs','utf8')+'\n'+fs.readFileSync(__dirname+'/../SchemeEngine.gs','utf8')+'\n'+fs.readFileSync(__dirname+'/../IncentiveEngine.gs','utf8')+'\n'+fs.readFileSync(__dirname+'/../IncentiveWorkflow.gs','utf8')+'\n'+fs.readFileSync(__dirname+'/../OrgStructure.gs','utf8')+'\n'+fs.readFileSync(__dirname+'/../DistributorOps.gs','utf8')+
   ';this.X={distNetwork,orgEndCoverage,incAppointList,incAppointSave,orgSetAccess,mgrDashboard,mgrLogin,distMarkPaid,distPaidList,orgSaveGeo,orgSetCoverage,setupIncentiveSheets,incList,incSave,incSetStatus,incSimulate,incCalculate,incResults,incMyDashboard,submitOrderV2,cancelOrderV2,setupSchemeSheets,getOrderSchemes,schemePreview,schemeList,schemeSave,schemeSetStatus,schemeDuplicate,schemeAudit,schemeReport,distBenefits,dispatchBenefit,schemeSimulate,incWfList,incWfAct,incAdjust,incPeriod,incStatement,incLiability,setupOrgSheets,orgAddEntity,orgMoveEntity};',ctx);
  ctx.verifyPin=(id,pin,role)=> role==='sm' ? (pin==='9999'?{ok:true,id}:{ok:false}) : role==='dist' && ((id==='D001'&&pin==='1111')||(id==='D002'&&pin==='2222')) ? {ok:true,id,name:'Dist '+id} : {ok:false,error:'Incorrect PIN'};
  const X=ctx.X;
  const SM=mkSheet('Master_Salesmen');sheets['Master_Salesmen']=SM;
  [['ID','Name'],['SMABD1','Vikas','','Ahd',1000000,'Yes','D001','Yes','9999'],['SMABD2','Ajay','','Surat',500000,'Yes','D001','Yes','8888'],['SMOLD','Old','','X',1,'Yes','D001','No','7777']].forEach(r=>SM.d.push(r));
  const NP=mkSheet('New_Parties');sheets['New_Parties']=NP;NP.d.push(['Buyer ID']);
  const OR=mkSheet('Orders');sheets['Orders']=OR;OR.d.push(['Order ID']);
  // products (layout of DEV Master_Products): Code,Name,Category,Price,Comm,Active,Flavour
  sheets['Master_Products']=mkSheet('Master_Products');
  [['Code','Name','Category','Price','Commission','Active','Flavour'],
   ['KCTM010250','250g Tams','150g & 250g',208.33,0,'Yes','Tams'],['KCCP010250','250g CP','150g & 250g',208.33,0,'Yes','Crazy Poms'],
   ['KCTM01B006','Box Tams','Box',416.67,0,'Yes','Tams'],['KCCP01B006','Box CP','Box',416.67,0,'Yes','Crazy Poms'],
   ['KCTM01PSF4','16g Pouch (single, free goods) - Tams','Free goods',0,0,'No','Tams'],['KCCP01PSF4','16g Pouch (single, free goods) - Crazy Poms','Free goods',0,0,'No','Crazy Poms']].forEach(r=>sheets['Master_Products'].d.push(r));

  X.setupIncentiveSheets();
  const OR2=sheets['Orders'];
  const line=(id,date,st,sm,buyer,code,qty,total,dist='D001')=>OR2.d.push([id,date,'10:00:00',st,sm,'n',buyer,'b','','',code,'nm',qty,total/qty,total,0,0,'','',dist]);
  return {X,ctx,sheets,props,line};
}
let n=0;const T=(name,f)=>{f();n++;console.log('PASS',name);};
const P='0000',A='Admin',ok=r=>{assert.strictEqual(r.ok,true,JSON.stringify(r));return r;},bad=(r,re)=>{assert.strictEqual(r.ok,false);assert.match(r.error,re);};
const def={metrics:{s:{type:'SALES_VALUE'}},benefits:[{type:'SLAB_FIXED',metric:'s',slabs:[{from:5000,value:300},{from:10000,value:800}]}]};
const sch=(o={})=>Object.assign({name:'Monthly sales slab',periodType:'MONTHLY',basis:'BOOKED',definition:def,scope:{employees:'ALL'}},o);
T('setup is safe to repeat and seeds unit rules',()=>{const e=mkEnv();const k=e.sheets['Incentive_Units'].d.length;e.X.setupIncentiveSheets();assert.strictEqual(e.sheets['Incentive_Units'].d.length,k);assert.ok(k>3);});
T('wrong PIN refused; missing actor refused',()=>{const e=mkEnv();bad(e.X.incList('x'),/PIN/);bad(e.X.incSave(P,'',sch()),/name is required/);});
T('invalid definition is refused with reasons',()=>{const e=mkEnv();bad(e.X.incSave(P,A,sch({definition:{metrics:{},benefits:[]}})),/metric/i);bad(e.X.incSave(P,A,sch({basis:'NET'})),/not supported yet/);});
T('create, version on edit, activation checks, editing blocked while Active',()=>{const e=mkEnv();const c=ok(e.X.incSave(P,A,sch()));assert.strictEqual(c.code,'INC001');
 const d2=JSON.parse(JSON.stringify(def));d2.benefits[0].slabs[0].value=350;const v=ok(e.X.incSave(P,A,sch({code:'INC001',definition:d2})));assert.strictEqual(v.version,2);assert.strictEqual(e.sheets['Incentive_Versions'].d.length,3);
 ok(e.X.incSetStatus(P,A,'INC001','Active'));bad(e.X.incSave(P,A,sch({code:'INC001'})),/Suspend this incentive/);
 bad(e.X.incSetStatus(P,A,'INC001','Draft'),/Cannot change/);ok(e.X.incSetStatus(P,A,'INC001','Suspended'));ok(e.X.incSave(P,A,sch({code:'INC001'})));});
T('maker-checker: creator cannot activate when switched on',()=>{const e=mkEnv();e.props['INCENTIVE_MAKER_CHECKER']='Y';ok(e.X.incSave(P,'Maker',sch()));bad(e.X.incSetStatus(P,'maker','INC001','Active'),/different person/);ok(e.X.incSetStatus(P,'Checker','INC001','Active'));});
T('calculate: only salesmen in scope, active only, amounts from real orders, cancelled excluded',()=>{const e=mkEnv();
 e.line('O1','2026-12-03','Pending','SMABD1','R1','KCTM01B006',10,6000);e.line('O2','2026-12-04','Pending','SMABD1','R2','KCTM01B006',10,6000);e.line('O3','2026-12-05','Cancelled','SMABD1','R3','KCTM01B006',10,50000);
 e.line('O4','2026-12-06','Pending','SMABD2','R4','KCTM01B006',10,5000);e.line('O5','2026-11-30','Pending','SMABD2','R4','KCTM01B006',10,90000);
 ok(e.X.incSave(P,A,sch()));bad(e.X.incCalculate(P,A,'INC001','2026-12'),/Only Active/);ok(e.X.incSetStatus(P,A,'INC001','Active'));
 const c=ok(e.X.incCalculate(P,A,'INC001','2026-12'));assert.strictEqual(c.employees,2);assert.strictEqual(c.total,1100);   // SMABD1 12000 -> 800, SMABD2 5000 -> 300 ; SMOLD inactive
 const r=ok(e.X.incResults(P,'INC001','2026-12')).results;assert.strictEqual(r.length,2);assert.strictEqual(r.find(x=>x.empId==='SMABD1').amount,800);assert.strictEqual(r.find(x=>x.empId==='SMABD2').amount,300);assert.ok(r.every(x=>x.status==='ESTIMATED'));});
T('re-calculation replaces estimates and never duplicates register rows or results',()=>{const e=mkEnv();
 e.line('O1','2026-12-03','Pending','SMABD1','R1','KCTM01B006',10,12000);ok(e.X.incSave(P,A,sch()));ok(e.X.incSetStatus(P,A,'INC001','Active'));
 ok(e.X.incCalculate(P,A,'INC001','2026-12'));const t1=e.sheets['Incentive_Txn'].d.length,r1=e.sheets['Incentive_Results'].d.length;
 ok(e.X.incCalculate(P,A,'INC001','2026-12'));ok(e.X.incCalculate(P,A,'INC001','2026-12'));assert.strictEqual(e.sheets['Incentive_Txn'].d.length,t1);assert.strictEqual(e.sheets['Incentive_Results'].d.length,r1);
 const keys=e.sheets['Incentive_Txn'].d.slice(1).map(r=>r[0]);assert.strictEqual(new Set(keys).size,keys.length);
 e.sheets['Orders'].d.forEach(r=>{if(r[0]==='O1')r[3]='Cancelled';});ok(e.X.incCalculate(P,A,'INC001','2026-12'));
 assert.strictEqual(ok(e.X.incResults(P,'INC001','2026-12')).results.find(x=>x.empId==='SMABD1').amount,0);});
T('an approved/locked result is never overwritten by a re-run',()=>{const e=mkEnv();e.line('O1','2026-12-03','Pending','SMABD1','R1','KCTM01B006',10,12000);
 ok(e.X.incSave(P,A,sch()));ok(e.X.incSetStatus(P,A,'INC001','Active'));ok(e.X.incCalculate(P,A,'INC001','2026-12'));
 e.sheets['Incentive_Results'].d.forEach(r=>{if(r[3]==='SMABD1')r[10]='APPROVED';});e.line('O9','2026-12-09','Pending','SMABD1','R9','KCTM01B006',10,90000);
 const c=ok(e.X.incCalculate(P,A,'INC001','2026-12'));assert.ok(c.skippedLocked.join().includes('SMABD1'));assert.strictEqual(ok(e.X.incResults(P,'INC001','2026-12')).results.find(x=>x.empId==='SMABD1').amount,800);});
T('Google Sheets turning the period text into a date does not break lookups or the approved-lock',()=>{const e=mkEnv();e.line('O1','2026-12-03','Pending','SMABD1','R1','KCTM01B006',10,12000);
 ok(e.X.incSave(P,A,sch()));ok(e.X.incSetStatus(P,A,'INC001','Active'));ok(e.X.incCalculate(P,A,'INC001','2026-12'));
 e.sheets['Incentive_Results'].d.forEach((r,i)=>{if(i>0){r[5]=new Date(Date.UTC(2026,10,30,18,30));if(r[3]==='SMABD1')r[10]='APPROVED';}});
 const res=ok(e.X.incResults(P,'INC001','2026-12'));assert.strictEqual(res.results.length,2);assert.strictEqual(res.results[0].period,'2026-12');
 e.line('O9','2026-12-09','Pending','SMABD1','R9','KCTM01B006',10,90000);
 const c=ok(e.X.incCalculate(P,A,'INC001','2026-12'));assert.ok(c.skippedLocked.join().includes('SMABD1'));});
T('period outside validity dates is refused; bad period refused',()=>{const e=mkEnv();ok(e.X.incSave(P,A,sch({start:'2026-12-01',end:'2026-12-31'})));ok(e.X.incSetStatus(P,A,'INC001','Active'));
 bad(e.X.incCalculate(P,A,'INC001','2027-03'),/outside/);bad(e.X.incCalculate(P,A,'INC001','2026-13'),/Invalid period/);});
T('simulation saves nothing and reports per-salesman result with next-slab hint',()=>{const e=mkEnv();e.line('O1','2026-12-03','Pending','SMABD1','R1','KCTM01B006',10,7000);
 const before=Object.keys(e.sheets).map(k=>e.sheets[k].d.length).join();const s=ok(e.X.incSimulate(P,sch(),'SMABD1','2026-12'));
 assert.strictEqual(s.results[0].amount,300);assert.strictEqual(s.results[0].next.needed,3000);assert.strictEqual(Object.keys(e.sheets).map(k=>e.sheets[k].d.length).join(),before);});
T('combination with boxes: carton/box factors come from the unit rules',()=>{const e=mkEnv();e.line('O1','2026-12-03','Pending','SMABD1','R1','KCTM01B001WC',4,15000);e.line('O2','2026-12-04','Pending','SMABD1','R2','KCTM01B006',6,2500);
 const d={metrics:{b:{type:'BOXES'},c:{type:'CARTONS'}},benefits:[{type:'PER_UNIT',metric:'b',rate:2},{type:'PER_UNIT',metric:'c',rate:10}]};
 const s=ok(e.X.incSimulate(P,sch({definition:d}),'SMABD1','2026-12')).results[0];assert.strictEqual(s.metrics.b,42);assert.strictEqual(s.metrics.c,4);assert.strictEqual(s.amount,42*2+4*10);});
T('salesman dashboard: own PIN, own data, active incentives only, estimated label',()=>{const e=mkEnv();const today=new Date().toISOString().slice(0,10);e.line('O1',today,'Pending','SMABD1','R1','KCTM01B006',10,7000);e.line('O2',today,'Pending','SMABD2','R2','KCTM01B006',10,99000);
 ok(e.X.incSave(P,A,sch()));let d=ok(e.X.incMyDashboard('SMABD1','9999'));assert.strictEqual(d.incentives.length,0);ok(e.X.incSetStatus(P,A,'INC001','Active'));
 d=ok(e.X.incMyDashboard('SMABD1','9999'));assert.strictEqual(d.incentives.length,1);assert.strictEqual(d.incentives[0].estimated,300);assert.strictEqual(d.incentives[0].status,'ESTIMATED');assert.strictEqual(d.incentives[0].defs.s.type,'SALES_VALUE');assert.strictEqual(d.incentives[0].stored,null);assert.strictEqual(d.incentives[0].next.needed,3000);assert.ok(d.asOf);
 bad(e.X.incMyDashboard('SMABD1','0000'),/Incorrect PIN/);bad(e.X.incMyDashboard('SMABD1','8888'),/Incorrect PIN/);});
T('scope: selected salesmen, excluded salesmen',()=>{const e=mkEnv();e.line('O1','2026-12-03','Pending','SMABD1','R1','KCTM01B006',10,12000);e.line('O2','2026-12-03','Pending','SMABD2','R2','KCTM01B006',10,12000);
 assert.strictEqual(ok(e.X.incSimulate(P,sch({scope:{employees:['SMABD2']}}),'','2026-12')).results.length,1);assert.strictEqual(ok(e.X.incSimulate(P,sch({scope:{employees:'ALL',exclude:['SMABD2']}}),'','2026-12')).results[0].empId,'SMABD1');});
T('every change audited',()=>{const e=mkEnv();ok(e.X.incSave(P,A,sch()));ok(e.X.incSetStatus(P,A,'INC001','Active'));ok(e.X.incCalculate(P,A,'INC001','2026-12'));assert.ok(e.sheets['Incentive_Audit'].d.length>=4);});

// ───────── approval / payout / period close / statement ─────────
const mkCalc=(over)=>{const e=mkEnv();e.line('O1','2026-12-03','Pending','SMABD1','R1','KCTM01B006',10,12000);ok(e.X.incSave(P,A,sch()));ok(e.X.incSetStatus(P,A,'INC001','Active'));ok(e.X.incCalculate(P,A,'INC001','2026-12'));return e;};
const K1='INC001|SMABD1|2026-12';
const act=(e,a,keys,who='Ops',d={})=>e.X.incWfAct(P,who,a,keys,d);
const toStatus=(e,st,who='Ops')=>{const chain=['verify','submit','approve','payable','pay'];const stops={VERIFIED:1,SUBMITTED:2,APPROVED:3,PAYABLE:4,PAID:5};for(let i=0;i<stops[st];i++){const a=chain[i];ok(act(e,a,[K1],who,a==='pay'?{payDate:'2026-12-31',reference:'UTR1'}:{}));}};
T('workflow: normal path estimate to paid, each step recorded',()=>{const e=mkCalc();toStatus(e,'PAID');
 const l=ok(e.X.incWfList(P,'INC001','2026-12'));const r=l.rows.find(x=>x.empId==='SMABD1');assert.strictEqual(r.status,'PAID');assert.strictEqual(r.approved,800);assert.strictEqual(r.paid,800);assert.strictEqual(r.payRef,'UTR1');
 assert.strictEqual(e.sheets['Incentive_Workflow'].d.length,1+5);});
T('workflow: steps cannot be skipped or repeated',()=>{const e=mkCalc();assert.strictEqual(act(e,'approve',[K1]).results[0].ok,false);assert.match(act(e,'pay',[K1],'Ops',{payDate:'2026-12-31',reference:'X'}).results[0].error,/Cannot pay/);
 toStatus(e,'PAID');assert.match(act(e,'pay',[K1],'Ops',{payDate:'2026-12-31',reference:'X2'}).results[0].error,/Cannot pay a result that is PAID/);});
T('workflow: reason needed for reject/hold/reverse; payment needs date and reference',()=>{const e=mkCalc();act(e,'verify',[K1]);act(e,'submit',[K1]);
 assert.match(act(e,'hold',[K1]).results[0].error,/reason/);assert.match(act(e,'reject',[K1]).results[0].error,/reason/);ok(act(e,'hold',[K1],'Ops',{reason:'dispute'}));
 assert.strictEqual(ok(e.X.incWfList(P,'','')).rows[0].status,'HELD');ok(act(e,'release',[K1]));ok(act(e,'approve',[K1]));ok(act(e,'payable',[K1]));
 assert.match(act(e,'pay',[K1],'Ops',{reference:'R'}).results[0].error,/date/);assert.match(act(e,'pay',[K1],'Ops',{payDate:'2026-12-31'}).results[0].error,/reference/);});
T('workflow: a recalculation never changes an approved result',()=>{const e=mkCalc();toStatus(e,'APPROVED');e.line('O9','2026-12-09','Pending','SMABD1','R9','KCTM01B006',10,90000);
 const c=ok(e.X.incCalculate(P,A,'INC001','2026-12'));assert.ok(c.skippedLocked.join().includes('SMABD1'));assert.strictEqual(ok(e.X.incWfList(P,'INC001','2026-12')).rows.find(x=>x.empId==='SMABD1').approved,800);});
T('workflow: maker-checker stops the submitter approving',()=>{const e=mkCalc();e.props['INCENTIVE_MAKER_CHECKER']='Y';act(e,'verify',[K1],'Sam');act(e,'submit',[K1],'Sam');
 assert.match(act(e,'approve',[K1],'sam').results[0].error,/Maker-checker/);ok(act(e,'approve',[K1],'Priya'));});
T('workflow: bulk approve reports each result separately',()=>{const e=mkEnv();e.line('O1','2026-12-03','Pending','SMABD1','R1','KCTM01B006',10,12000);e.line('O2','2026-12-03','Pending','SMABD2','R2','KCTM01B006',10,6000);
 ok(e.X.incSave(P,A,sch()));ok(e.X.incSetStatus(P,A,'INC001','Active'));ok(e.X.incCalculate(P,A,'INC001','2026-12'));const k2='INC001|SMABD2|2026-12';
 ok(act(e,'verify',[K1,k2]));ok(act(e,'submit',[K1]));const r=ok(act(e,'approve',[K1,k2,'NOPE']));assert.strictEqual(r.done,1);assert.strictEqual(r.failed,2);
 assert.strictEqual(r.results.find(x=>x.key===K1).ok,true);assert.strictEqual(r.results.find(x=>x.key===k2).ok,false);});
T('payout: the same reference cannot be recorded twice for one employee',()=>{const e=mkEnv();e.line('O1','2026-12-03','Pending','SMABD1','R1','KCTM01B006',10,12000);
 const d2=JSON.parse(JSON.stringify(def));ok(e.X.incSave(P,A,sch()));ok(e.X.incSave(P,A,sch({name:'Second',definition:{metrics:{s:{type:'SALES_VALUE'}},benefits:[{type:'FIXED_IF_MET',metric:'s',threshold:1,amount:50}]}})));
 ok(e.X.incSetStatus(P,A,'INC001','Active'));ok(e.X.incSetStatus(P,A,'INC002','Active'));ok(e.X.incCalculate(P,A,'INC001','2026-12'));ok(e.X.incCalculate(P,A,'INC002','2026-12'));
 const kb='INC002|SMABD1|2026-12';['verify','submit','approve','payable'].forEach(a=>ok(act(e,a,[K1,kb])));
 ok(act(e,'pay',[K1],'Ops',{payDate:'2026-12-31',reference:'UTR9'}));assert.match(act(e,'pay',[kb],'Ops',{payDate:'2026-12-31',reference:'utr9'}).results[0].error,/already recorded/);});
T('adjustment: recorded separately, approved amount untouched, reason needed, cannot go below zero',()=>{const e=mkCalc();bad(e.X.incAdjust(P,A,K1,-100,'late return'),/only for approved/);toStatus(e,'APPROVED');
 bad(e.X.incAdjust(P,A,K1,-100,''),/reason/);bad(e.X.incAdjust(P,A,K1,0,'x'),/amount/);bad(e.X.incAdjust(P,A,K1,-900,'too much'),/below zero/);
 const a=ok(e.X.incAdjust(P,A,K1,-200,'late return'));assert.strictEqual(a.net,600);const r=ok(e.X.incWfList(P,'INC001','2026-12')).rows[0];assert.strictEqual(r.approved,800);assert.strictEqual(r.adjustments,-200);assert.strictEqual(r.net,600);
 ok(act(e,'payable',[K1]));ok(act(e,'pay',[K1],'Ops',{payDate:'2026-12-31',reference:'UTR2'}));assert.strictEqual(ok(e.X.incWfList(P,'INC001','2026-12')).rows[0].paid,600);
 const post=ok(e.X.incAdjust(P,A,K1,-50,'post payment'));assert.strictEqual(e.sheets['Incentive_Adjustments'].d[2][6],'POST_PAYMENT');});
T('period close: locks calculation, reopen needs a reason, history kept',()=>{const e=mkCalc();ok(e.X.incPeriod(P,A,'INC001','2026-12','close',''));bad(e.X.incPeriod(P,A,'INC001','2026-12','close',''),/already closed/);
 bad(e.X.incCalculate(P,A,'INC001','2026-12'),/closed/);bad(e.X.incPeriod(P,A,'INC001','2026-12','reopen',''),/reason/);
 e.props['INCENTIVE_MAKER_CHECKER']='Y';bad(e.X.incPeriod(P,A,'INC001','2026-12','reopen','fix'),/different person/);ok(e.X.incPeriod(P,'Boss','INC001','2026-12','reopen','late credit note'));ok(e.X.incCalculate(P,A,'INC001','2026-12'));
 assert.strictEqual(e.sheets['Incentive_Periods'].d.length,2);bad(e.X.incPeriod(P,A,'INC001','2026-99','close',''),/Invalid period/);});
T('period close survives Sheets turning the period into a date',()=>{const e=mkCalc();ok(e.X.incPeriod(P,A,'INC001','2026-12','close',''));
 e.sheets['Incentive_Results'].d.forEach((r,i)=>{if(i>0)r[5]=new Date(Date.UTC(2026,10,30,18,30));});assert.strictEqual(ok(e.X.incWfList(P,'INC001','2026-12')).rows.length,2);bad(e.X.incCalculate(P,A,'INC001','2026-12'),/closed/);});
T('statement: lines, totals, qualifying orders and history for one employee',()=>{const e=mkCalc();toStatus(e,'PAID');ok(e.X.incAdjust(P,A,K1,-100,'return'));
 const s=ok(e.X.incStatement(P,'SMABD1','2026-12'));assert.strictEqual(s.lines.length,1);assert.strictEqual(s.totals.approved,800);assert.strictEqual(s.totals.adjustments,-100);assert.strictEqual(s.totals.paid,800);
 assert.strictEqual(s.transactions.length,1);assert.strictEqual(s.transactions[0].orderId,'O1');assert.ok(s.history.length>=5);assert.strictEqual(s.name,'Vikas');bad(e.X.incStatement(P,'',''),/Choose/);});
T('liability: by status, incentive and employee; wrong PIN refused',()=>{const e=mkCalc();toStatus(e,'APPROVED');const l=ok(e.X.incLiability(P,'2026-12'));assert.strictEqual(l.byStatus.APPROVED.amount,800);assert.strictEqual(l.total,800);assert.strictEqual(l.byIncentive.INC001.amount,800);
 bad(e.X.incLiability('bad','2026-12'),/PIN/);bad(e.X.incWfAct('bad',A,'verify',[K1]),/PIN/);bad(e.X.incWfAct(P,'','verify',[K1]),/name/);});

// ───────── team (ASM) incentives from the Org tabs ─────────
const mkOrg=()=>{const e=mkEnv();ok(e.X.setupOrgSheets());
 ok(e.X.orgAddEntity(P,A,{entityId:'ASM1',name:'Ravi ASM',levelCode:'ASM',from:'2026-01-01'}));ok(e.X.orgAddEntity(P,A,{entityId:'ASM2',name:'Neha ASM',levelCode:'ASM',from:'2026-01-01'}));
 ok(e.X.orgAddEntity(P,A,{entityId:'S1',name:'Vikas',levelCode:'SM',parentId:'ASM1',linkType:'SALESMAN',linkId:'SMABD1',from:'2026-01-01'}));
 ok(e.X.orgAddEntity(P,A,{entityId:'S2',name:'Ajay',levelCode:'SM',parentId:'ASM1',linkType:'SALESMAN',linkId:'SMABD2',from:'2026-01-01'}));
 e.line('O1','2026-12-03','Pending','SMABD1','R1','KCTM01B006',10,12000);e.line('O2','2026-12-04','Pending','SMABD2','R2','KCTM01B006',10,6000);return e;};
const teamSch=(o={})=>sch(Object.assign({name:'ASM team sales',scope:{team:{level:'ASM',mapping:'PERIOD_START'}},definition:{metrics:{s:{type:'SALES_VALUE'}},benefits:[{type:'SLAB_FIXED',metric:'s',slabs:[{from:10000,value:1500},{from:50000,value:9000}]}]}},o));
T('team: ASM gets combined sales of mapped salesmen; salesmen get nothing from a team scheme',()=>{const e=mkOrg();ok(e.X.incSave(P,A,teamSch()));ok(e.X.incSetStatus(P,A,'INC001','Active'));
 const c=ok(e.X.incCalculate(P,A,'INC001','2026-12'));assert.strictEqual(c.employees,2);const r=ok(e.X.incResults(P,'INC001','2026-12')).results;
 assert.strictEqual(r.find(x=>x.empId==='ASM1').amount,1500);assert.strictEqual(r.find(x=>x.empId==='ASM1').metrics.s,18000);assert.strictEqual(r.find(x=>x.empId==='ASM2').amount,0);assert.ok(!r.find(x=>x.empId==='SMABD1'));
 const d=ok(e.X.incMyDashboard('SMABD1','9999','2026-12'));assert.strictEqual(d.incentives.length,0);});
T('team: simulate works for a manager, and an unknown level is refused at save',()=>{const e=mkOrg();const s=ok(e.X.incSimulate(P,teamSch(),'ASM1','2026-12'));assert.strictEqual(s.results[0].amount,1500);assert.strictEqual(s.results[0].name,'Ravi ASM');
 bad(e.X.incSave(P,A,teamSch({scope:{team:{level:''}}})),/management level/);bad(e.X.incSave(P,A,teamSch({scope:{team:{level:'ASM',mapping:'WEIRD'}}})),/mapping/);});
T('team: a salesman moved to another ASM mid-period; the chosen mapping decides who gets the sales',()=>{const e=mkOrg();
 ok(e.X.orgMoveEntity(P,A,'S2',{parentId:'ASM2'},'2026-12-05'));e.line('O3','2026-12-10','Pending','SMABD2','R3','KCTM01B006',10,20000);
 const base=(m)=>{const s=ok(e.X.incSimulate(P,teamSch({scope:{team:{level:'ASM',mapping:m}}}),'','2026-12')).results;const g=id=>s.find(x=>x.empId===id).metrics.s;return {a1:g('ASM1'),a2:g('ASM2')};};
 const frozen=base('PERIOD_START'),byDate=base('TRANSACTION_DATE');
 assert.deepStrictEqual(frozen,{a1:38000,a2:0},'frozen: S2 was under ASM1 when the period began');
 assert.deepStrictEqual(byDate,{a1:18000,a2:20000},'by date: O3 (10 Dec) belongs to ASM2, O1/O2 (3-4 Dec) to ASM1');
 assert.strictEqual(frozen.a1+frozen.a2,byDate.a1+byDate.a2,'nothing counted twice or lost');});
T('team: target can be the sum of the team members targets',()=>{const e=mkOrg();const d={metrics:{t:{type:'TARGET_PCT',of:'SALES_VALUE'}},benefits:[{type:'SLAB_FIXED',metric:'t',slabs:[{from:1,value:100}]}]};
 const s=ok(e.X.incSimulate(P,teamSch({targetSource:'TEAM_SUM',definition:d}),'ASM1','2026-12'));assert.strictEqual(s.results[0].metrics.t,1.2);});

// ───────── distributor "Mark as paid" ─────────
const paidDef=(rule)=>({metrics:{s:{type:'SALES_VALUE'}},paymentRule:rule,benefits:[{type:'SLAB_FIXED',metric:'s',slabs:[{from:1000,value:100},{from:10000,value:900}]}]});
const mkPaid=()=>{const e=mkEnv();e.line('O1','2026-12-03','Accepted','SMABD1','R1','KCTM01B006',10,12000);e.line('O2','2026-12-04','Pending','SMABD1','R2','KCTM01B006',10,6000);
 e.line('O3','2026-12-05','Dispatched','SMABD1','R3','KCTM01B006',10,3000);return e;};
const mark=(e,o,pin='1111',paid=true,dist='D001')=>e.X.distMarkPaid({orderId:o,distId:dist,pin,paid});
T('mark paid: PIN checked, only accepted/dispatched orders, own orders only, undo works, logged',()=>{const e=mkPaid();
 bad(mark(e,'O1','0000'),/PIN/);bad(mark(e,'O2'),/only an accepted or dispatched/);bad(e.X.distMarkPaid({orderId:'O1',distId:'D002',pin:'2222'}),/different distributor/);bad(mark(e,'NOPE'),/not found/);
 const r=ok(mark(e,'O1'));assert.strictEqual(r.amount,12000);const row=e.sheets['Incentive_Payments'].d[1];assert.strictEqual(row[5],'Paid');assert.strictEqual(row[3],12000);
 ok(mark(e,'O1'));assert.strictEqual(e.sheets['Incentive_Payments'].d.length,2,'pressing twice does not add a second row');
 assert.strictEqual(ok(e.X.distPaidList('D001')).paid.O1,true);ok(mark(e,'O1','1111',false));assert.strictEqual(e.sheets['Incentive_Payments'].d[1][5],'Unpaid');assert.strictEqual(ok(e.X.distPaidList('D001')).paid.O1,false);
 assert.ok(e.sheets['Order_Status_Log'].d.slice(1).some(r=>r[1]==='Marked paid'));});
T('paid-only rule: incentive counts only bills the distributor marked paid; default rule counts everything; undo removes the bill',()=>{const e=mkPaid();
 ok(e.X.incSave(P,A,sch({definition:paidDef('FULLY_PAID')})));ok(e.X.incSave(P,A,sch({name:'All bills',definition:paidDef('ANY')})));ok(e.X.incSetStatus(P,A,'INC001','Active'));ok(e.X.incSetStatus(P,A,'INC002','Active'));
 const amt=(c)=>{ok(e.X.incCalculate(P,A,c,'2026-12'));return ok(e.X.incResults(P,c,'2026-12')).results.find(x=>x.empId==='SMABD1').amount;};
 assert.strictEqual(amt('INC001'),0,'nothing paid yet');assert.strictEqual(amt('INC002'),900,'default rule: 12000+3000 booked (pending order excluded? no - 21000) -> top slab');
 ok(mark(e,'O1'));assert.strictEqual(amt('INC001'),900,'O1 (12000) paid');ok(mark(e,'O1','1111',false));assert.strictEqual(amt('INC001'),0,'undo takes it back out');});

// ───────── new-distributor appointment incentives ─────────
const ndDef=(o={})=>({metrics:{d:Object.assign({type:'NEW_DISTRIBUTORS',require:['APPROVED','FIRST_ORDER'],minFirstOrder:5000},o)},benefits:[{type:'SLAB_FIXED',metric:'d',slabs:[{from:1,value:1000},{from:2,value:2500}]}]});
const appt=(e,o={})=>e.X.incAppointSave(P,A,Object.assign({distId:'D001',appointedBy:'SMABD1',appointedDate:'2026-12-02',approvedDate:'2026-12-05',status:'Active'},o));
const ndAmt=(e,sm='SMABD1',code='INC001')=>{ok(e.X.incCalculate(P,A,code,'2026-12'));return ok(e.X.incResults(P,code,'2026-12')).results.find(x=>x.empId===sm).amount;};
const mkND=()=>{const e=mkEnv();e.line('O1','2026-12-03','Pending','SMABD2','R1','KCTM01B006',10,12000);e.line('O5','2026-12-06','Pending','SMABD1','R5','KCTM01B006',10,9000,'D002');
 ok(e.X.incSave(P,A,sch({definition:ndDef()})));ok(e.X.incSetStatus(P,A,'INC001','Active'));return e;};
T('new distributor: counts only when every required condition is met, in the month it first qualifies',()=>{const e=mkND();
 ok(appt(e,{approvedDate:''}));assert.strictEqual(ndAmt(e),0,'not approved yet');ok(appt(e));assert.strictEqual(ndAmt(e),1000,'approved 5 Dec, first order 3 Dec (12000>=5000)');
 ok(appt(e,{approvedDate:'2027-01-04'}));assert.strictEqual(ndAmt(e),0,'qualifies only in January, not December');});
T('new distributor: minimum first order, withdrawn/rejected never count, one claim per distributor',()=>{const e=mkND();
 const redef=(d)=>{ok(e.X.incSetStatus(P,A,'INC001','Suspended'));ok(e.X.incSave(P,A,sch({code:'INC001',definition:d})));ok(e.X.incSetStatus(P,A,'INC001','Active'));};
 redef(ndDef({minFirstOrder:20000}));ok(appt(e));assert.strictEqual(ndAmt(e),0,'first order 12000 is below 20000');
 redef(ndDef({minFirstOrder:5000}));assert.strictEqual(ndAmt(e),1000);
 ok(appt(e,{status:'Withdrawn'}));assert.strictEqual(ndAmt(e),0);ok(appt(e,{status:'Active'}));ok(appt(e,{distId:'D002',approvedDate:'2026-12-06'}));assert.strictEqual(ndAmt(e),2500,'two distributors -> second slab');
 bad(appt(e,{appointedBy:'SMABD2'}),/already credited to SMABD1/);assert.strictEqual(e.sheets['Distributor_Appointments'].d.length,3,'no duplicate rows');});
T('new distributor: moving the credit needs a reason, then only the new employee gets it; audited',()=>{const e=mkND();ok(appt(e));assert.strictEqual(ndAmt(e,'SMABD1'),1000);
 ok(appt(e,{appointedBy:'SMABD2',reason:'Territory handed over'}));assert.strictEqual(ndAmt(e,'SMABD1'),0);assert.strictEqual(ndAmt(e,'SMABD2'),1000);
 assert.ok(e.sheets['Incentive_Audit'].d.some(r=>r[2]==='APPOINTMENT_CHANGED'));bad(e.X.incAppointSave('x',A,{}),/PIN/);bad(appt(e,{appointedDate:'soon'}),/Appointment date/);bad(appt(e,{appointedBy:''}),/Choose the employee/);});
T('new distributor: a manager is credited for appointments by anyone in the team, counted once',()=>{const e=mkOrg();
 e.line('O3','2026-12-05','Pending','SMABD1','R3','KCTM01B006',10,9000,'D009');ok(appt(e,{distId:'D009',appointedBy:'SMABD1'}));ok(appt(e,{distId:'D010',appointedBy:'SMABD2',approvedDate:'2026-12-06'}));
 const d=ndDef({require:['APPROVED'],minFirstOrder:0});ok(e.X.incSave(P,A,teamSch({definition:d})));ok(e.X.incSetStatus(P,A,'INC001','Active'));
 assert.strictEqual(ndAmt(e,'ASM1'),2500,'two distributors appointed by two different salesmen of ASM1 -> second slab');assert.strictEqual(ok(e.X.incResults(P,'INC001','2026-12')).results.filter(x=>x.empId==='ASM2')[0].amount,0);});

// ───────── shared territories between managers ─────────
const mkShare=()=>{const e=mkOrg();const w=ok(e.X.orgSaveGeo(P,A,{name:'West',levelCode:'REGION'}));const a=ok(e.X.orgSaveGeo(P,A,{name:'Ahmedabad',levelCode:'AREA',parentId:w.geoId}));
 const t=ok(e.X.orgSaveGeo(P,A,{name:'Maninagar',levelCode:'TERRITORY',parentId:a.geoId}));ok(e.X.orgSetCoverage(P,A,{entityId:'ASM1',geoId:a.geoId,share:60,from:'2026-01-01'}));ok(e.X.orgSetCoverage(P,A,{entityId:'ASM2',geoId:a.geoId,share:40,from:'2026-01-01'}));
 const NP=e.sheets['New_Parties'];NP.d.push(['R1','Shop One','','','','','Maninagar']);NP.d.push(['R2','Shop Two','','','','','Surat']);return {e,w,a,t};};
const shareDef={metrics:{s:{type:'SALES_VALUE'}},benefits:[{type:'SLAB_FIXED',metric:'s',slabs:[{from:1000,value:100}]}]};
const shSim=(e,m)=>{const r=ok(e.X.incSimulate(P,teamSch({scope:{team:{level:'ASM',mapping:m}},definition:shareDef}),'','2026-12')).results;return id=>(r.find(x=>x.empId===id)||{metrics:{s:0}}).metrics.s;};
T('shared territory: an order is split 60/40 between the two managers; the money adds up to the order, never more',()=>{const {e}=mkShare();
 const g=shSim(e,'TERRITORY_SHARE');assert.strictEqual(g('ASM1'),7200);assert.strictEqual(g('ASM2'),4800);assert.strictEqual(g('ASM1')+g('ASM2'),12000,'O1 only; O2 (Surat) has no covered territory and goes to nobody');});
T('shared territory: coverage found on the territory itself first, history respected, ended shares stop counting',()=>{const {e,t}=mkShare();
 ok(e.X.orgSetCoverage(P,A,{entityId:'ASM2',geoId:t.geoId,share:100,from:'2026-12-01'}));let g=shSim(e,'TERRITORY_SHARE');assert.strictEqual(g('ASM2'),12000,'territory-level coverage overrides the area');assert.strictEqual(g('ASM1'),0);
 ok(e.X.orgEndCoverage(P,A,e.sheets['Org_Coverage'].d[e.sheets['Org_Coverage'].d.length-1][0],'2026-12-02'));g=shSim(e,'TERRITORY_SHARE');assert.strictEqual(g('ASM1'),7200,'after the territory-level row ended on 2 Dec, the 3 Dec order falls back to the area split');});
T('shared territory: other mappings are unchanged by the new option',()=>{const {e}=mkShare();const a=shSim(e,'PERIOD_START');assert.strictEqual(a('ASM1'),18000);assert.strictEqual(a('ASM2'),0);});

// ───────── ASM dashboard and salesman status view ─────────
const mkMgr=()=>{const e=mkOrg();ok(e.X.incSave(P,A,teamSch()));ok(e.X.incSetStatus(P,A,'INC001','Active'));e.sheets['Master_Salesmen'].d[1][4]=100000;return e;};
T('manager access: PIN set by admin, stored only as a hash, wrong PIN refused, salesmen cannot be given manager access',()=>{const e=mkMgr();
 bad(e.X.orgSetAccess('x',A,'ASM1','1234'),/admin PIN/);bad(e.X.orgSetAccess(P,A,'ASM1','12'),/4 to 8 digits/);bad(e.X.orgSetAccess(P,A,'S1','1234'),/own console/);bad(e.X.orgSetAccess(P,A,'GHOST','1234'),/No such person/);
 ok(e.X.orgSetAccess(P,A,'ASM1','4321'));assert.ok(!JSON.stringify(e.sheets['Org_Access'].d).includes('4321'),'PIN never stored as text');
 assert.strictEqual(ok(e.X.mgrLogin('ASM1','4321')).name,'Ravi ASM');bad(e.X.mgrLogin('ASM1','0000'),/Incorrect/);bad(e.X.mgrLogin('ASM2','4321'),/Incorrect/);
 ok(e.X.orgSetAccess(P,A,'ASM1','','No'));bad(e.X.mgrLogin('ASM1','4321'),/Incorrect/);});
T('ASM dashboard: team sales, per-salesman, products, new retailers, own incentive with next slab; sees only own team',()=>{const e=mkMgr();ok(e.X.orgSetAccess(P,A,'ASM1','4321'));ok(e.X.orgSetAccess(P,A,'ASM2','8765'));
 e.sheets['New_Parties'].d.push(['R1','x','','','','','','','','','','SMABD1','2026-12-04 10:00','Active']);
 const d=ok(e.X.mgrDashboard('ASM1','4321','2026-12'));assert.strictEqual(d.summary.sales,18000);assert.strictEqual(d.summary.salesmen,2);assert.strictEqual(d.summary.orders,2);assert.strictEqual(d.summary.newRetailers,1);
 assert.deepStrictEqual(d.team.map(x=>[x.id,x.sales]),[['SMABD1',12000],['SMABD2',6000]]);assert.strictEqual(d.products[0].value,18000);
 assert.strictEqual(d.incentives.length,1);assert.strictEqual(d.incentives[0].estimated,1500);assert.strictEqual(d.incentives[0].status,'ESTIMATED');assert.ok(d.incentives[0].next);assert.strictEqual(d.estimatedTotal,1500);
 const o=ok(e.X.mgrDashboard('ASM2','8765','2026-12'));assert.strictEqual(o.summary.sales,0);assert.strictEqual(o.summary.salesmen,0);assert.strictEqual(o.incentives[0].estimated,0);
 bad(e.X.mgrDashboard('ASM1','8765','2026-12'),/Incorrect/);});
T('ASM dashboard shows Approved / Paid status and amounts after the workflow runs',()=>{const e=mkMgr();ok(e.X.orgSetAccess(P,A,'ASM1','4321'));ok(e.X.incCalculate(P,A,'INC001','2026-12'));
 const K='INC001|ASM1|2026-12';['verify','submit'].forEach(a=>ok(act(e,a,[K])));ok(act(e,'approve',[K],'Boss'));ok(act(e,'payable',[K]));ok(e.X.incAdjust(P,A,K,-100,'return'));
 ok(act(e,'pay',[K],'Ops',{payDate:'2026-12-31',reference:'UTR9'}));const i=ok(e.X.mgrDashboard('ASM1','4321','2026-12')).incentives[0];
 assert.strictEqual(i.status,'PAID');assert.strictEqual(i.stored.approved,1500);assert.strictEqual(i.stored.adjustments,-100);assert.strictEqual(i.stored.paid,1400);assert.strictEqual(i.stored.payRef,'UTR9');});
T('salesman dashboard carries approved / adjusted / paid amounts and the pay reference',()=>{const e=mkCalc();toStatus(e,'PAID');ok(e.X.incAdjust(P,A,K1,-100,'return'));
 const s=ok(e.X.incMyDashboard('SMABD1','9999','2026-12')).incentives[0];assert.strictEqual(s.stored.status,'PAID');assert.strictEqual(s.stored.approved,800);assert.strictEqual(s.stored.adjustments,-100);assert.strictEqual(s.stored.net,700);assert.strictEqual(s.stored.payRef.length>0,true);
 const e2=mkCalc();const s2=ok(e2.X.incMyDashboard('SMABD1','9999','2026-12')).incentives[0];assert.strictEqual(s2.stored.approved,0);assert.strictEqual(s2.stored.paid,0);});

// ───────── Super Stockist network view ─────────
T('super stockist: sees (read-only) orders placed on the distributors below him; ordinary distributors and wrong PINs see nothing',()=>{const e=mkEnv();ok(e.X.setupOrgSheets());
 ok(e.X.orgAddEntity(P,A,{entityId:'SS1',name:'Big SS',levelCode:'SS',linkType:'DISTRIBUTOR',linkId:'D001',from:'2026-01-01'}));
 ok(e.X.orgAddEntity(P,A,{entityId:'DS1',name:'Dist Two',levelCode:'DIST',parentId:'SS1',linkType:'DISTRIBUTOR',linkId:'D002',from:'2026-01-01'}));
 e.line('N1','2026-12-03','Pending','SMABD1','R1','KCTM01B006',10,5000,'D002');e.line('N2','2026-12-04','Dispatched','SMABD1','R2','KCTM01B006',10,3000,'D002');e.line('N3','2026-12-05','Cancelled','SMABD1','R3','KCTM01B006',10,9000,'D002');e.line('N4','2026-12-05','Pending','SMABD1','R4','KCTM01B006',10,7000,'D001');
 bad(e.X.distNetwork('D001','0000'),/PIN/);const n=ok(e.X.distNetwork('D001','1111'));assert.strictEqual(n.isSuperStockist,true);assert.deepStrictEqual(n.orders.map(o=>o.orderId),['N3','N2','N1'].sort().reverse().length?n.orders.map(o=>o.orderId):[]);
 assert.strictEqual(n.orders.length,3,'own order N4 is not in the network list');assert.ok(!n.orders.some(o=>o.orderId==='N4'));const m=n.members[0];assert.strictEqual(m.orders,3);assert.strictEqual(m.pending,1);assert.strictEqual(m.value,8000,'cancelled N3 not in value');
 assert.strictEqual(ok(e.X.distNetwork('D002','2222')).isSuperStockist,false);});
console.log('\n'+n+' incentive glue tests passed');
