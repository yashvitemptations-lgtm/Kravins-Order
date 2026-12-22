// Offline integration test: Code.gs + SchemeEngine.gs running against an in-memory spreadsheet.
const fs=require('fs'),vm=require('vm'),assert=require('assert');
function mkEnv(){
  const props={};const sheets={};let locked=false,failNextOrderAppend=false;
  const mkSheet=name=>{const d=[];const sh={name,d,
    getLastRow:()=>d.length,getLastColumn:()=>d.reduce((m,r)=>Math.max(m,r.length),0)||1,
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
        return f==='yyyy-MM-dd'?`${y}-${m}-${dd}`:f==='HH:mm:ss'?`${pad(t.getUTCHours())}:${pad(t.getUTCMinutes())}:${pad(t.getUTCSeconds())}`:`${y}-${m}-${dd}`;}}});
  vm.runInContext(fs.readFileSync(__dirname+'/../Code.gs','utf8')+'\n'+fs.readFileSync(__dirname+'/../SchemeEngine.gs','utf8')+'\n'+fs.readFileSync(__dirname+'/../IncentiveEngine.gs','utf8')+'\n'+fs.readFileSync(__dirname+'/../DistributorOps.gs','utf8')+
   ';this.X={distModifyOrder,distSaveDispatch,distCancelOrderOp,distAuditLog,updateStatus,setupIncentiveSheets,incList,incSave,incSetStatus,incSimulate,incCalculate,incResults,incMyDashboard,submitOrderV2,cancelOrderV2,setupSchemeSheets,getOrderSchemes,schemePreview,schemeList,schemeSave,schemeSetStatus,schemeDuplicate,schemeAudit,schemeReport,distBenefits,dispatchBenefit,schemeSimulate};',ctx);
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
const status=(e,oid)=>e.sheets['Orders'].d.filter(r=>r[0]===oid).map(r=>r[3]);
const acc=(e,oid,q,d='D001')=>e.X.distModifyOrder({orderId:oid,distId:d,distName:'SKP',acceptedQtys:q||{},notes:'ok'});
const slab={metrics:{s:{type:'SALES_VALUE'}},benefits:[{type:'SLAB_FIXED',metric:'s',slabs:[{from:5000,value:300},{from:10000,value:800}]}]};
const sch=(o={})=>Object.assign({name:'x',periodType:'MONTHLY',basis:'BOOKED',definition:slab,scope:{employees:'ALL'}},o);
const act=(e,s)=>{ok(e.X.incSave(P,A,s));ok(e.X.incSetStatus(P,A,'INC001','Active'));};
T('accept: status saved on every line, logged once, retry safe, wrong distributor and wrong state refused',()=>{const e=mkEnv();e.line('O1','2026-12-03','Pending','SMABD1','R1','KCTM01B006',10,6000);e.line('O1','2026-12-03','Pending','SMABD1','R1','KCCP01B006',4,2000);
 bad(acc(e,'O1',{},'D999'),/different distributor/);bad(acc(e,'NOPE'),/not found/);bad(acc(e,'O1',{KCTM01B006:99}),/between 0 and 10/);bad(acc(e,'O1',{ZZ:1}),/Unknown product/);
 ok(acc(e,'O1',{KCTM01B006:8}));assert.deepStrictEqual(status(e,'O1'),['Accepted','Accepted']);assert.strictEqual(ok(acc(e,'O1')).already,true);assert.strictEqual(e.sheets['Order_Status_Log'].d.slice(1).filter(r=>r[1]==='Accepted').length,1);});
T('dispatch: only after accept, invoice required, creates Dispatch_Details once, update changes it',()=>{const e=mkEnv();e.line('O1','2026-12-03','Pending','SMABD1','R1','KCTM01B006',10,6000);
 const d={invoiceNo:'INV-1',invoiceDate:'2026-12-05',dispatchDate:'2026-12-06',transport:'T',trackingNo:'9',notes:''};
 bad(e.X.distSaveDispatch({orderId:'O1',distId:'D001',dispatch:d},false),/accept it before/);ok(acc(e,'O1'));
 bad(e.X.distSaveDispatch({orderId:'O1',distId:'D001',dispatch:Object.assign({},d,{invoiceNo:''})},false),/Invoice number/);
 ok(e.X.distSaveDispatch({orderId:'O1',distId:'D001',distName:'SKP',dispatch:d},false));assert.deepStrictEqual(status(e,'O1'),['Dispatched']);
 bad(e.X.distSaveDispatch({orderId:'O1',distId:'D001',dispatch:d},false),/accept it before/);
 ok(e.X.distSaveDispatch({orderId:'O1',distId:'D001',dispatch:Object.assign({},d,{transport:'T2'})},true));const dd=e.sheets['Dispatch_Details'].d;assert.strictEqual(dd.length,2);assert.strictEqual(dd[1][5],'T2');assert.strictEqual(dd[1][7],'2026-12-06');});
T('cancel: pending or accepted can be cancelled, dispatched cannot, repeat is harmless',()=>{const e=mkEnv();e.line('O1','2026-12-03','Pending','SMABD1','R1','KCTM01B006',10,6000);e.line('O2','2026-12-03','Pending','SMABD1','R1','KCTM01B006',10,6000);
 ok(e.X.distCancelOrderOp({orderId:'O1',distId:'D001',distName:'SKP',reason:'wrong'}));assert.deepStrictEqual(status(e,'O1'),['Cancelled']);assert.strictEqual(ok(e.X.distCancelOrderOp({orderId:'O1',distId:'D001'})).already,true);
 ok(acc(e,'O2'));ok(e.X.distSaveDispatch({orderId:'O2',distId:'D001',dispatch:{invoiceNo:'I',dispatchDate:'2026-12-04'}},false));bad(e.X.distCancelOrderOp({orderId:'O2',distId:'D001'}),/dispatched order cannot/);});
T('audit log returns the history in the shape the page reads',()=>{const e=mkEnv();e.line('O1','2026-12-03','Pending','SMABD1','R1','KCTM01B006',10,6000);ok(acc(e,'O1',{KCTM01B006:7}));
 const l=ok(e.X.distAuditLog('O1')).logs;assert.strictEqual(l.length,1);assert.strictEqual(l[0].action,'ACCEPTED');assert.match(l[0].details,/KCTM01B006/);assert.strictEqual(l[0].actor,'SKP');});
T('admin status change is also logged (additive hook in updateStatus)',()=>{const e=mkEnv();e.line('O1','2026-12-03','Pending','SMABD1','R1','KCTM01B006',10,6000);e.X.updateStatus('O1','Accepted');assert.strictEqual(e.sheets['Order_Status_Log'].d.slice(1).length,1);});
T('INCENTIVE: ACCEPTED basis uses the real acceptance date (not the order date)',()=>{const e=mkEnv();e.line('O1','2026-11-29','Pending','SMABD1','R1','KCTM01B006',10,12000);act(e,sch({basis:'ACCEPTED'}));
 ok(acc(e,'O1'));const today=new Date(Date.now()+330*60000).toISOString().slice(0,7);
 assert.strictEqual(ok(e.X.incSimulate(P,sch({basis:'ACCEPTED'}),'SMABD1','2026-11')).results[0].amount,0);               // booked in Nov but accepted today -> not Nov
 assert.strictEqual(ok(e.X.incSimulate(P,sch({basis:'ACCEPTED'}),'SMABD1',today)).results[0].amount,800);});
T('INCENTIVE: partial acceptance counts only the accepted quantity',()=>{const e=mkEnv();e.line('O1',new Date(Date.now()+330*60000).toISOString().slice(0,10),'Pending','SMABD1','R1','KCTM01B006',10,12000);
 ok(acc(e,'O1',{KCTM01B006:4}));const s=ok(e.X.incSimulate(P,sch({basis:'ACCEPTED'}),'SMABD1')).results[0];assert.strictEqual(s.metrics.s,4800);assert.strictEqual(s.amount,0);
 assert.strictEqual(ok(e.X.incSimulate(P,sch({basis:'BOOKED'}),'SMABD1')).results[0].metrics.s,12000);});
T('INCENTIVE: dispatch basis uses the dispatch date; payment rule FULLY_PAID counts only paid bills',()=>{const e=mkEnv();const t=new Date(Date.now()+330*60000).toISOString().slice(0,10);
 e.line('O1',t,'Pending','SMABD1','R1','KCTM01B006',10,12000);e.line('O2',t,'Pending','SMABD1','R2','KCTM01B006',10,12000);
 ['O1','O2'].forEach(o=>{ok(acc(e,o));ok(e.X.distSaveDispatch({orderId:o,distId:'D001',dispatch:{invoiceNo:'I'+o,dispatchDate:t}},false));});
 const any=ok(e.X.incSimulate(P,sch({basis:'DISPATCHED'}),'SMABD1')).results[0];assert.strictEqual(any.metrics.s,24000);
 const paidDef=Object.assign({},slab,{paymentRule:'FULLY_PAID'});assert.strictEqual(ok(e.X.incSimulate(P,sch({basis:'DISPATCHED',definition:paidDef}),'SMABD1')).results[0].metrics.s,0);
 e.sheets['Incentive_Payments'].d.push(['O1','IO1',12000,12000,t,'Paid','UTR1','x']);e.sheets['Incentive_Payments'].d.push(['O2','IO2',12000,5000,t,'Partial','','x']);
 const p=ok(e.X.incSimulate(P,sch({basis:'DISPATCHED',definition:paidDef}),'SMABD1')).results[0];assert.strictEqual(p.metrics.s,12000);assert.strictEqual(p.amount,800);
 e.sheets['Incentive_Payments'].d[2]=['O2','IO2',12000,12000,t,'','UTR2','x'];assert.strictEqual(ok(e.X.incSimulate(P,sch({basis:'DISPATCHED',definition:paidDef}),'SMABD1')).results[0].metrics.s,24000);
 bad(e.X.incSave(P,A,sch({definition:Object.assign({},slab,{paymentRule:'SOMETIMES'})})),/Payment rule/);});
console.log('\n'+n+' distributor ops tests passed');
