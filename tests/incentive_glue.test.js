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
    Utilities:{getUuid:()=>'u'+Math.random().toString(36).slice(2),
      formatDate:(dt,tz,f)=>{const t=new Date(dt.getTime()+330*60000);const y=t.getUTCFullYear(),m=pad(t.getUTCMonth()+1),dd=pad(t.getUTCDate());
        return f==='yyyy-MM-dd'?`${y}-${m}-${dd}`:f==='yyyy-MM'?`${y}-${m}`:f==='HH:mm:ss'?`${pad(t.getUTCHours())}:${pad(t.getUTCMinutes())}:${pad(t.getUTCSeconds())}`:`${y}-${m}-${dd}`;}}});
  vm.runInContext(fs.readFileSync(__dirname+'/../Code.gs','utf8')+'\n'+fs.readFileSync(__dirname+'/../SchemeEngine.gs','utf8')+'\n'+fs.readFileSync(__dirname+'/../IncentiveEngine.gs','utf8')+
   ';this.X={setupIncentiveSheets,incList,incSave,incSetStatus,incSimulate,incCalculate,incResults,incMyDashboard,submitOrderV2,cancelOrderV2,setupSchemeSheets,getOrderSchemes,schemePreview,schemeList,schemeSave,schemeSetStatus,schemeDuplicate,schemeAudit,schemeReport,distBenefits,dispatchBenefit,schemeSimulate};',ctx);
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
console.log('\n'+n+' incentive glue tests passed');
