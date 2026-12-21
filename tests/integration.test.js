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
      setBackground:()=>rg,setFontColor:()=>rg,setFontWeight:()=>rg,setNumberFormat:()=>rg};return rg;}};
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
  vm.runInContext(fs.readFileSync(__dirname+'/../Code.gs','utf8')+'\n'+fs.readFileSync(__dirname+'/../SchemeEngine.gs','utf8')+
   ';this.X={submitOrderV2,cancelOrderV2,setupSchemeSheets,getOrderSchemes,schemePreview,schemeList,schemeSave,schemeSetStatus,schemeDuplicate,schemeAudit,schemeReport,distBenefits,dispatchBenefit,schemeSimulate};',ctx);
  ctx.verifyPin=(id,pin,role)=> role==='dist' && ((id==='D001'&&pin==='1111')||(id==='D002'&&pin==='2222')) ? {ok:true,id,name:'Dist '+id} : {ok:false,error:'Incorrect PIN'};
  const X=ctx.X;
  // products (layout of DEV Master_Products): Code,Name,Category,Price,Comm,Active,Flavour
  sheets['Master_Products']=mkSheet('Master_Products');
  [['Code','Name','Category','Price','Commission','Active','Flavour'],
   ['KCTM010250','250g Tams','150g & 250g',208.33,0,'Yes','Tams'],['KCCP010250','250g CP','150g & 250g',208.33,0,'Yes','Crazy Poms'],
   ['KCTM01B006','Box Tams','Box',416.67,0,'Yes','Tams'],['KCCP01B006','Box CP','Box',416.67,0,'Yes','Crazy Poms'],
   ['KCTM01PSF4','16g Pouch (single, free goods) - Tams','Free goods',0,0,'No','Tams'],['KCCP01PSF4','16g Pouch (single, free goods) - Crazy Poms','Free goods',0,0,'No','Crazy Poms']].forEach(r=>sheets['Master_Products'].d.push(r));
  X.setupSchemeSheets();
  const sc=sheets['Schemes'].d;for(let i=1;i<sc.length;i++)sc[i][3]='Active';
  return {X,ctx,sheets,props,failOrderOnce:()=>{failNextOrderAppend=true;}};
}
const O=(oid,items,extra={})=>Object.assign({oid,smId:'SMABD1',smName:'Vikas',distributor:'D001',bid:'R1',bname:'Retailer 1',items},extra);
const it=(code,qty,price=1)=>({code,qty,price});
let n=0;const T=(name,f)=>{f();n++;console.log('PASS',name);};
const cnt=(e,t,oid)=>e.sheets[t].d.slice(1).filter(r=>r[0]===oid).length;
const budSum=(e,s)=>e.sheets['Scheme_Budget_Ledger'].d.slice(1).filter(r=>r[2]===s).reduce((a,r)=>a+(r[3]==='RESERVE'?r[4]:-r[4]),0);

T('Order saved with scheme snapshot, benefit ledger and budget reservation; server price used',()=>{
 const e=mkEnv();const r=e.X.submitOrderV2(O('A1',[it('KCTM010250',10,1)]));
 assert.equal(r.ok,true);assert.equal(r.schemes.totals.discount,400);
 assert.equal(cnt(e,'Orders','A1'),1);assert.equal(e.sheets['Orders'].d[1][13],208.33,'price must come from master, not phone');
 assert.equal(cnt(e,'Order_Scheme_Lines','A1'),1);assert.equal(budSum(e,'S1'),400);});
T('Same order sent 5 times => saved once, budget counted once, no extra rows',()=>{
 const e=mkEnv();const rs=[1,2,3,4,5].map(()=>e.X.submitOrderV2(O('D1',[it('KCTM01B006',1),it('KCCP01B006',1)])));
 assert.equal(rs[0].duplicate,false);assert.ok(rs.slice(1).every(x=>x.ok&&x.duplicate));
 assert.equal(cnt(e,'Orders','D1'),2);assert.equal(Math.round(budSum(e,'S2')*100)/100,33.32);});
T('Unknown product code rejected, nothing written',()=>{
 const e=mkEnv();const r=e.X.submitOrderV2(O('U1',[it('NOPE',1)]));assert.equal(r.ok,false);assert.equal(e.sheets['Orders']?e.sheets['Orders'].d.length:0,0);});
T('Second order of month by same retailer earns S3 (order 1 does not); cancelled order not counted',()=>{
 const e=mkEnv();const b=[it('KCTM01B006',1),it('KCCP01B006',1)];
 const r1=e.X.submitOrderV2(O('M1',b));assert.equal(r1.schemes.applied.some(a=>a.scheme==='S3'),false);
 const r2=e.X.submitOrderV2(O('M2',b));assert.equal(r2.schemes.applied.some(a=>a.scheme==='S3'),true);assert.equal(r2.schemes.totals.freeQty,14);
 e.X.cancelOrderV2('M1','test','Owner');
 const r3=e.X.submitOrderV2(O('M3',b));assert.equal(r3.schemes.applied.some(a=>a.scheme==='S3'),true,'M1 cancelled so only M2 counts; M3 is the 2nd confirmed order');});

T('Failure while saving order => budget given back, snapshot removed; retry succeeds and counts budget ONCE',()=>{
 const e=mkEnv();e.failOrderOnce();const r=e.X.submitOrderV2(O('F1',[it('KCTM010250',10)]));
 assert.equal(r.ok,false);assert.equal(r.retry,true);assert.equal(budSum(e,'S1'),0);assert.equal(cnt(e,'Order_Scheme_Lines','F1'),0);assert.equal(cnt(e,'Orders','F1'),0);
 const r2=e.X.submitOrderV2(O('F1',[it('KCTM010250',10)]));assert.equal(r2.ok,true);assert.equal(budSum(e,'S1'),400);assert.equal(cnt(e,'Orders','F1'),1);});
T('Budget exhausted: scheme skipped with reason, order still saved, budget never exceeded',()=>{
 const e=mkEnv();e.sheets['Schemes'].d[1][7]=500;  // S1 budget Rs500
 const a=e.X.submitOrderV2(O('B1',[it('KCTM010250',10)]));assert.equal(a.schemes.totals.discount,400);
 const b=e.X.submitOrderV2(O('B2',[it('KCTM010250',10)],{bid:'R2'}));
 assert.equal(b.ok,true);assert.equal(b.schemes.totals.discount,0);assert.match(b.schemes.skipped.find(s=>s.scheme==='S1').reason,/Budget exhausted/);
 assert.equal(budSum(e,'S1'),400);});
T('Cancel order: budget released once, pending free goods cancelled with approver; second cancel changes nothing',()=>{
 const e=mkEnv();e.X.submitOrderV2(O('C1',[it('KCTM01B006',1),it('KCCP01B006',1)]));
 assert.equal(Math.round(budSum(e,'S2')*100)/100,33.32);
 const c=e.X.cancelOrderV2('C1','customer','Owner');assert.equal(c.ok,true);assert.equal(c.budgetReleased,1);assert.equal(c.benefitsCancelled,2);
 assert.equal(Math.round(budSum(e,'S2')*100)/100,0);
 const c2=e.X.cancelOrderV2('C1','again','Owner');assert.equal(c2.budgetReleased,0);assert.equal(c2.benefitsCancelled,0);
 assert.equal(e.X.cancelOrderV2('C1','x','').ok,false);
 const led=e.sheets['Benefit_Ledger']||e.sheets['Scheme_Benefit_Ledger'];assert.ok(led.d.slice(1).every(r=>r[5]===0&&r[6]===r[3]));});
T('Provisional (offline) result different from final is highlighted, never silent',()=>{
 const e=mkEnv();const r=e.X.submitOrderV2(O('P1',[it('KCTM010250',10)],{provisional:{applied:[{scheme:'S1',totalDiscount:500,freeQty:0},{scheme:'S9',totalDiscount:0,freeQty:3}]}}));
 const d=r.differences;assert.equal(d.find(x=>x.scheme==='S1').status,'CHANGED');assert.equal(d.find(x=>x.scheme==='S1').provisionalDiscount,500);assert.equal(d.find(x=>x.scheme==='S1').finalDiscount,400);
 assert.equal(d.find(x=>x.scheme==='S9').status,'REMOVED');assert.match(r.message,/changed/);});
T('Matching provisional => no differences',()=>{
 const e=mkEnv();const r=e.X.submitOrderV2(O('P2',[it('KCTM010250',10)],{provisional:{applied:[{scheme:'S1',totalDiscount:400,freeQty:0}]}}));assert.equal(r.differences.length,0);});
T('Snapshot keeps scheme version and explanation (historical calc preserved after scheme edited)',()=>{
 const e=mkEnv();e.X.submitOrderV2(O('H1',[it('KCTM010250',10)]));
 e.sheets['Scheme_Rules'].d[1][2]=JSON.stringify({benefits:[{type:'DISCOUNT_PER_UNIT',match:{skuRegex:'010250$'},amount:99}]});
 const g=e.X.getOrderSchemes('H1');assert.equal(g.lines[0][8],400);assert.equal(g.lines[0][2],1);assert.match(g.lines[0][12],/Rs40/);});
T('Lock is released after every call (no deadlock after failure)',()=>{
 const e=mkEnv();e.failOrderOnce();e.X.submitOrderV2(O('L1',[it('KCTM010250',1)]));assert.equal(e.X.submitOrderV2(O('L2',[it('KCTM010250',1)])).ok,true);});
T('Fast writer produces exactly the same Orders rows as the existing saveOrder',()=>{
 const a=mkEnv(),b=mkEnv();const items=[{code:'KCTM010250',name:'250g Tams',qty:2,price:208.33,total:416.66,comm:0,commAmt:0}];
 const base={oid:'Z1',smId:'SMABD1',smName:'V',bid:'R1',bname:'B',bphone:'1',baddress:'a',items,notes:'n',photoUrl:'',distributor:'D001'};
 a.X.submitOrderV2(Object.assign({},base,{items:[{code:'KCTM010250',qty:2}]}));
 vm.runInContext('saveOrder(%s)'.replace('%s',JSON.stringify(base)),b.ctx);
 assert.deepEqual(a.sheets['Orders'].d[1],b.sheets['Orders'].d[1]);});

// ───────────── Part F tests: admin, distributor, reports ─────────────
const NEWDEF=(o={})=>Object.assign({name:'Box Rs10 off',type:'DISCOUNT',priority:50,start:'',end:'',budget:'',exclusiveGroup:'',
  rule:{benefits:[{type:'DISCOUNT_PER_UNIT',match:{skuRegex:'01B006$'},amount:10,basis:'GST_INCLUSIVE'}]},scopes:[]},o);
const prev=(e,items,bid='R9')=>e.X.schemePreview(JSON.stringify({oid:'PV',smId:'SMABD1',distributor:'D001',bid,date:'2026-12-22',items}));
T('Admin endpoints reject a wrong admin PIN',()=>{ const e=mkEnv();
 assert.equal(e.X.schemeList('9999').ok,false); assert.equal(e.X.schemeSave('9999','Raj',NEWDEF()).ok,false);
 assert.equal(e.X.schemeSetStatus('9999','Raj','S1','Suspended').ok,false); assert.equal(e.X.schemeReport('9999').ok,false);
 const l=e.X.schemeList('0000'); assert.equal(l.ok,true); assert.equal(l.schemes.length,3); });
T('Create scheme: starts as Draft, does not touch orders until approved, then applies',()=>{ const e=mkEnv();
 const r=e.X.schemeSave('0000','Raj',NEWDEF()); assert.equal(r.ok,true); assert.equal(r.code,'S4'); assert.equal(r.status,'Draft');
 let p=prev(e,[it('KCTM01B006',2,416.67)]); assert.equal(p.applied.some(a=>a.scheme==='S4'),false,'Draft must not apply');
 assert.equal(e.X.schemeSetStatus('0000','Raj','S4','Active').ok,true);
 p=prev(e,[it('KCTM01B006',2,416.67)]); const a=p.applied.find(a=>a.scheme==='S4'); assert.ok(a); assert.equal(a.totalDiscount,20); });
T('Validation rejects broken schemes before they can reach an order',()=>{ const e=mkEnv();
 const bad=(o,msg)=>{const r=e.X.schemeSave('0000','Raj',NEWDEF(o)); assert.equal(r.ok,false); assert.ok(String(r.error).indexOf(msg)>=0,r.error);};
 bad({name:''},'name'); bad({start:'22-12-2026'},'Start date'); bad({start:'2026-12-31',end:'2026-12-01'},'before start');
 bad({budget:'abc'},'Budget'); bad({rule:{benefits:[]}},'at least one'); bad({rule:{benefits:[{type:'MAGIC'}]}},'Unknown benefit');
 bad({scopes:[{type:'PLANET',value:'X',mode:'INCLUDE'}]},'scope type'); assert.equal(e.sheets['Schemes'].d.length,4,'no row must be added'); });
T('Editing a live scheme makes a NEW version, pauses it until re-approved; old orders keep version 1',()=>{ const e=mkEnv();
 const r1=e.X.submitOrderV2(O('V1',[it('KCTM010250',10,1)])); assert.equal(r1.ok,true);
 const ed=e.X.schemeSave('0000','Raj',NEWDEF({code:'S1',name:'250g Rs50 off',type:'DISCOUNT',priority:10,rule:{benefits:[{type:'DISCOUNT_PER_UNIT',match:{skuRegex:'010250$'},amount:50,basis:'GST_INCLUSIVE'}]}}));
 assert.equal(ed.ok,true); assert.equal(ed.version,2); assert.equal(ed.status,'Draft');
 assert.equal(prev(e,[it('KCTM010250',10,208.33)]).applied.some(a=>a.scheme==='S1'),false,'paused while Draft');
 assert.equal(Number(e.sheets['Order_Scheme_Lines'].d.slice(1).find(r=>r[0]==='V1'&&r[1]==='S1')[2]),1,'old snapshot keeps version 1');
 assert.equal(Number(e.sheets['Order_Scheme_Lines'].d.slice(1).find(r=>r[0]==='V1'&&r[1]==='S1')[8]),400,'old discount unchanged');
 e.X.schemeSetStatus('0000','Raj','S1','Active'); assert.equal(prev(e,[it('KCTM010250',10,208.33)]).applied.find(a=>a.scheme==='S1').totalDiscount,500);
 assert.equal(e.sheets['Scheme_Rules'].d.filter(r=>r[0]==='S1').length,2,'both versions are kept for history'); });
T('Maker-checker: creator cannot approve own scheme when switched on',()=>{ const e=mkEnv(); e.props['SCHEME_MAKER_CHECKER']='Y';
 const r=e.X.schemeSave('0000','Raj',NEWDEF()); assert.equal(e.X.schemeSetStatus('0000','Raj',r.code,'Active').ok,false,'must go via approval');
 assert.equal(e.X.schemeSetStatus('0000','Raj',r.code,'Pending Approval').ok,true);
 assert.equal(e.X.schemeSetStatus('0000','raj',r.code,'Active').ok,false,'same person (any case) cannot approve');
 assert.equal(e.X.schemeSetStatus('0000','Meera',r.code,'Active').ok,true); });
T('Status rules: suspend/resume/withdraw; withdrawn is final; every change is audited',()=>{ const e=mkEnv();
 assert.equal(e.X.schemeSetStatus('0000','Raj','S1','Suspended').ok,true); assert.equal(prev(e,[it('KCTM010250',10,1)]).applied.some(a=>a.scheme==='S1'),false);
 assert.equal(e.X.schemeSetStatus('0000','Raj','S1','Active').ok,true); assert.equal(e.X.schemeSetStatus('0000','Raj','S1','Withdrawn').ok,true);
 assert.equal(e.X.schemeSetStatus('0000','Raj','S1','Active').ok,false); assert.equal(e.X.schemeSave('0000','Raj',NEWDEF({code:'S1'})).ok,false);
 assert.equal(e.X.schemeSetStatus('0000','','S2','Suspended').ok,false,'actor name required');
 const a=e.X.schemeAudit('0000','S1'); assert.equal(a.rows.length,3); });
T('Duplicate creates a separate Draft copy',()=>{ const e=mkEnv(); const d=e.X.schemeDuplicate('0000','Raj','S2');
 assert.equal(d.ok,true); assert.equal(d.status,'Draft'); const l=e.X.schemeList('0000').schemes.find(s=>s.code===d.code); assert.ok(/\(copy\)/.test(l.name)); });
T('Free pouches carry a readable product name (not just the code)',()=>{ const e=mkEnv();
 const p=prev(e,[it('KCTM01B006',1,1),it('KCCP01B006',1,1)]); const f=p.applied.find(a=>a.scheme==='S2').freeLines.find(l=>l.rewardSku==='KCTM01PSF4');
 assert.equal(f.rewardName,'16g Pouch (single, free goods) - Tams');
 const r=e.X.submitOrderV2(O('N1',[it('KCTM01B006',1,1),it('KCCP01B006',1,1)])); assert.equal(r.schemes.applied.find(a=>a.scheme==='S2').freeLines[0].rewardName.indexOf('16g Pouch')===0,true); });
T('Report shows value BEFORE schemes and NET after schemes; cancelled orders excluded',()=>{ const e=mkEnv();
 e.X.submitOrderV2(O('R1',[it('KCTM010250',10,1)])); e.X.submitOrderV2(O('R2',[it('KCTM01B006',1,1),it('KCCP01B006',1,1)],{bid:'R2'}));
 e.X.submitOrderV2(O('R3',[it('KCTM010250',5,1)],{bid:'R3'})); e.X.cancelOrderV2('R3','test','Raj');
 const r=e.X.schemeReport('0000','2000-01-01','2099-12-31');
 assert.equal(r.totals.orders,2); assert.equal(r.totals.gross,2916.64); assert.equal(r.totals.discount,400); assert.equal(r.totals.net,2516.64); assert.equal(r.totals.freeQty,4);
 assert.equal(r.bySchemes.find(s=>s.code==='S1').discount,400); assert.equal(r.byDistributor[0].gross,2916.64);
 const empty=e.X.schemeReport('0000','2099-01-01','2099-12-31'); assert.equal(empty.totals.orders,0); });
T('Distributor sees own orders with paid, free earned, dispatched and pending; others are hidden',()=>{ const e=mkEnv();
 e.X.submitOrderV2(O('D1',[it('KCTM01B006',1,1),it('KCCP01B006',1,1)])); e.X.submitOrderV2(O('D2',[it('KCTM010250',2,1)],{distributor:'D002',bid:'R5'}));
 assert.equal(e.X.distBenefits('D001','0000').ok,false,'wrong PIN'); const b=e.X.distBenefits('D001','1111');
 assert.equal(b.ok,true); assert.equal(b.orders.length,1); assert.equal(b.orders[0].oid,'D1'); assert.equal(b.summary.earned,4); assert.equal(b.summary.pending,4);
 assert.equal(b.pendingBySku.length,2); assert.equal(b.orders[0].free[0].name.indexOf('16g Pouch')===0,true);
 assert.equal(e.X.distBenefits('D002','2222').orders[0].oid,'D2'); });
T('Partial dispatch: remaining stays pending; no over-dispatch; retry with same request is harmless',()=>{ const e=mkEnv();
 e.X.submitOrderV2(O('P1',[it('KCTM01B006',1,1),it('KCCP01B006',1,1)]));
 let d=e.X.dispatchBenefit('D001','1111','P1','S2','KCTM01PSF4',1,'req-1'); assert.equal(d.ok,true); assert.equal(d.pending,1);
 d=e.X.dispatchBenefit('D001','1111','P1','S2','KCTM01PSF4',1,'req-1'); assert.equal(d.duplicate,true);
 let b=e.X.distBenefits('D001','1111'); assert.equal(b.summary.dispatched,1); assert.equal(b.summary.pending,3);
 d=e.X.dispatchBenefit('D001','1111','P1','S2','KCTM01PSF4',5,'req-2'); assert.equal(d.ok,false);
 assert.equal(e.X.dispatchBenefit('D001','1111','P1','S2','KCTM01PSF4',1,'req-3').ok,true);
 assert.equal(e.X.dispatchBenefit('D001','1111','P1','S2','KCTM01PSF4',1,'req-4').ok,false,'nothing left to dispatch');
 assert.equal(e.X.distBenefits('D001','1111').summary.earned,4,'earned never changes by dispatching'); });
T('Dispatch guards: wrong PIN, other distributor, cancelled order, zero quantity',()=>{ const e=mkEnv();
 e.X.submitOrderV2(O('G1',[it('KCTM01B006',1,1),it('KCCP01B006',1,1)]));
 assert.equal(e.X.dispatchBenefit('D001','0000','G1','S2','KCTM01PSF4',1,'a').ok,false);
 assert.equal(e.X.dispatchBenefit('D002','2222','G1','S2','KCTM01PSF4',1,'b').ok,false,'not their order');
 assert.equal(e.X.dispatchBenefit('D001','1111','G1','S2','KCTM01PSF4',0,'c').ok,false);
 e.X.cancelOrderV2('G1','x','Raj'); assert.equal(e.X.dispatchBenefit('D001','1111','G1','S2','KCTM01PSF4',1,'d').ok,false,'cancelled'); });

T('Simulator tests a Draft scheme with the real engine and saves nothing',()=>{ const e=mkEnv();
 const r=e.X.schemeSave('0000','Raj',NEWDEF()); const rows=()=>JSON.stringify(Object.keys(e.sheets).map(k=>e.sheets[k].d.length));
 const before=rows(); const ord=JSON.stringify({oid:'SIM',smId:'SMABD1',distributor:'D001',bid:'R9',date:'2026-12-22',items:[it('KCTM01B006',3,416.67)]});
 assert.equal(e.X.schemeSimulate('9999',ord,r.code).ok,false);
 const s=e.X.schemeSimulate('0000',ord,r.code); assert.equal(s.ok,true); assert.equal(s.applied.find(a=>a.scheme===r.code).totalDiscount,30);
 assert.equal(prev(e,[it('KCTM01B006',3,416.67)]).applied.some(a=>a.scheme===r.code),false,'still Draft for real orders');
 assert.equal(rows(),before,'no sheet changed'); assert.equal(e.X.schemeSimulate('0000',ord,'S99').ok,false);
 const nth=e.X.schemeSimulate('0000',JSON.stringify(Object.assign(JSON.parse(ord),{orderCountInMonth:1,items:[it('KCTM01B006',1,1),it('KCCP01B006',1,1)]})),'S3'); assert.ok(nth.applied.some(a=>a.scheme==='S3'),'can test the 2nd-order rule'); });
console.log('\n'+n+' integration tests passed');
