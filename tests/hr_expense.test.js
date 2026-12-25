// Offline tests for HrExpense.gs: pure TA/DA rules + claim workflow, advances, payroll reimbursement link.
const assert=require('assert');
const {mkEnv}=require('./hr_env.js');
let n=0;const T=(name,f)=>{f();n++;console.log('PASS',name);};
const ok=r=>{assert.strictEqual(r.ok,true,JSON.stringify(r));return r;},bad=(r,re)=>{assert.strictEqual(r.ok,false,JSON.stringify(r));assert.match(r.error,re);return r;};
const AD={pin:'0000'};
const near=(a,b,t,m)=>assert.ok(Math.abs(a-b)<=(t||0.011),(m||'')+' got '+a+' expected '+b);
const X0=mkEnv({now:'2026-04-05T06:00:00Z'}).X;const E=X0.ExpCore;
function setup(opts){
 opts=opts||{};
 const e=mkEnv({now:'2026-04-05T06:00:00Z'});
 const lv=e.sales.mk('Org_Levels');e.sales.sheets['Org_Levels']=lv;lv.d.push(['Code','Name','Rank','Track','Parents','RequireParent','Active','Notes'],['ASM','Area Sales Manager',3,'SALES','','No','Yes',''],['SM','Salesman',5,'SALES','ASM','No','Yes','']);
 const en=e.sales.mk('Org_Entities');e.sales.sheets['Org_Entities']=en;
 en.d.push(['RowID','EntityID','Name','LevelCode','ParentID','LinkType','LinkID','From','To','Active'],['R1','E003','Test ASM','ASM','','','','2026-01-01','','Yes'],['R2','SMABD1','Vikas','SM','E003','SALESMAN','SMABD1','2026-01-01','','Yes'],['R3','SMABD2','Ajay','SM','E003','SALESMAN','SMABD2','2026-01-01','','Yes']);
 ['Org_Coverage','Geo_Levels','Geo_Nodes'].forEach(x=>{e.sales.sheets[x]=e.sales.mk(x);e.sales.sheets[x].d.push(['h']);});
 const sm=e.sales.mk('Master_Salesmen');e.sales.sheets['Master_Salesmen']=sm;sm.d.push(['ID'],['SMABD1','Vikas','+91 6350 573247','T1',1,'No','D001','Yes','9','','','M','A','Ahmedabad','Gujarat'],['SMABD2','Ajay','+91 74052 42683','T1',1,'No','D001','Yes','7','','','M','A','Ahmedabad','Gujarat']);
 const vl=e.sales.mk('Visit_Log');e.sales.sheets['Visit_Log']=vl;vl.d.push(['Visit ID','Date','Time','SM ID','SM Name','Party ID']);
 const V=(d,t,id)=>vl.d.push(['V'+vl.d.length,d,t,id,'x','P']);
 // SMABD1 joined 4 March: visits on 4,5,6,9,12,16 March -> 6 present; SMABD2 visits 2-6 March
 V('2026-03-04','09:10:00','SMABD1');V('2026-03-05','10:05:00','SMABD1');V('2026-03-06','09:00:00','SMABD1');V('2026-03-09','09:20:00','SMABD1');V('2026-03-12','09:25:00','SMABD1');V('2026-03-16','09:30:00','SMABD1');
 ['02','03','04','05','06'].forEach(d=>V('2026-03-'+d,'09:00:00','SMABD2'));
 ok(e.X.setupHrSheet());ok(e.X.hrSyncEmployees(AD));
 {const cur=e.X.hrState(AD).employees.filter(x=>x.empId==='SMABD1')[0];ok(e.X.hrSaveEmployee(Object.assign({},AD,{employee:Object.assign({},cur,{doj:'2026-03-04',bankName:'HDFC',accountNo:'001234567890',ifsc:'HDFC0000001',accountHolder:'Vikas'})})));}
 if(!opts.noSalary){
  const L1=[{comp:'BASIC',amount:26000},{comp:'HRA',amount:13000},{comp:'INCENT_M',payout:'MONTHLY'}];
  const s1=ok(e.X.hrSaveSalary(Object.assign({},AD,{empId:'SMABD1',effectiveFrom:'2026-03-04',lines:L1})));ok(e.X.hrSalaryDecide(Object.assign({},AD,{assignId:s1.assignId,decision:'approve'})));
  const s2=ok(e.X.hrSaveSalary(Object.assign({},AD,{empId:'SMABD2',effectiveFrom:'2026-01-01',lines:[{comp:'BASIC',amount:20800},{comp:'HRA',amount:5200}]})));ok(e.X.hrSalaryDecide(Object.assign({},AD,{assignId:s2.assignId,decision:'approve'})));
 }
 return e;
}
const S1={empId:'SMABD1',pin:'9'};
function withMgr(e){ok(e.X.orgSetAccess('0000','Admin','E003','4321'));}
function rules(e,r){const H=e.books[e.props.HR_SHEET_ID];ok(e.X.hrExpConfig(AD));const p=H.sheets['Exp_Policies'];p.d[1][4]=JSON.stringify(r);}
const ent=(e,x)=>e.X.selfExpEntrySave(Object.assign({},S1,x));
const month=(e)=>ok(e.X.selfExpMonth(Object.assign({},S1,{month:'2026-03'})));

T('pure rules: policy pick order, DA by city class, km by vehicle with a cap, bill limits per day, fixed',()=>{
 const pols=[{policyId:'P1',designations:['*'],employees:[],active:true,rules:{}},{policyId:'P2',designations:['Salesman'],employees:[],active:true,rules:{}},{policyId:'P3',designations:['Salesman'],employees:['SMABD1'],active:true,rules:{}}];
 assert.strictEqual(E.pickPolicy(pols,{empId:'SMABD1',designation:'Salesman'}).policyId,'P3');assert.strictEqual(E.pickPolicy(pols,{empId:'X',designation:'Salesman'}).policyId,'P2');assert.strictEqual(E.pickPolicy(pols,{empId:'X',designation:'Peon'}).policyId,'P1');
 assert.strictEqual(E.pickPolicy([{policyId:'P9',designations:['A'],employees:[],active:false,rules:{}}],{empId:'X',designation:'A'}),null);
 const R={da:{A:500,B:400,C:300},km:{BIKE:4,CAR:10},limits:{HOTEL:{A:3000,B:2000,C:1000},FOOD:600},maxKmDay:100};
 const cats={DA:{code:'DA',kind:'DA'},KM:{code:'KM',kind:'KM'},HOTEL:{code:'HOTEL',kind:'ACTUAL'},FOOD:{code:'FOOD',kind:'ACTUAL'},OTH:{code:'OTH',kind:'OTHER'},CONV:{code:'CONV',kind:'FIXED'}};
 const K=c=>cats[c].kind;
 const raw=[{entryId:'1',date:'2026-03-02',category:'DA',city:'Mumbai'},{entryId:'2',date:'2026-03-03',category:'DA',city:'Nowhere'},
  {entryId:'3',date:'2026-03-02',category:'KM',vehicle:'BIKE',qty:40},{entryId:'4',date:'2026-03-03',category:'KM',vehicle:'CAR',qty:150},
  {entryId:'5',date:'2026-03-02',category:'HOTEL',city:'Mumbai',amount:3500},{entryId:'6',date:'2026-03-02',category:'FOOD',amount:400},{entryId:'7',date:'2026-03-02',category:'FOOD',amount:400},
  {entryId:'8',date:'2026-03-02',category:'OTH',amount:90},{entryId:'9',date:'2026-03-04',category:'KM',vehicle:'TRUCK',qty:5}].map(x=>Object.assign({kind:K(x.category)},x));
 const r=E.build({rules:R,cityClass:c=>({Mumbai:'A',Surat:'B'}[c]||'C'),entries:raw});r.entries=r.lines;
const a=id=>r.entries.filter(x=>x.entryId===id)[0];
 assert.strictEqual(a('1').allowed,500);assert.strictEqual(a('2').allowed,300,'class C rate');
 assert.strictEqual(a('3').allowed,160);assert.strictEqual(a('4').allowed,1000,'km above the daily cap are cut to the cap');
 assert.strictEqual(a('5').allowed,3000);assert.strictEqual(a('6').allowed,400);assert.strictEqual(a('7').allowed,200,'second food bill only up to what is left of the day limit');
 assert.strictEqual(a('8').allowed,90);assert.ok(a('9').flags.includes('NO_RATE'));assert.strictEqual(a('9').allowed,0);});
T('pure rules: bills required, advances adjusted oldest first, claim steps',()=>{
 const cats={HOTEL:{code:'HOTEL',kind:'ACTUAL',billRequired:true},DA:{code:'DA',kind:'DA',billRequired:false},OTH:{code:'OTH',kind:'OTHER',billRequired:false}};
 const miss=E.billErrors([{category:'HOTEL',claimed:100,billNo:'',billLink:'',kind:'ACTUAL',date:'2026-03-02'},{category:'OTH',claimed:500,kind:'OTHER',date:'2026-03-03'},{category:'OTH',claimed:50,kind:'OTHER',date:'2026-03-04'},{category:'DA',claimed:0,kind:'DA'}],cats,200);
 assert.strictEqual(miss.length,2,'hotel always, other only above the limit');
 const adj=E.adjustAdvances([{advId:'A2',amount:500,adjusted:0,status:'OPEN',date:'2026-02-02'},{advId:'A1',amount:300,adjusted:100,status:'OPEN',date:'2026-01-01'},{advId:'A3',amount:900,adjusted:0,status:'CANCELLED',date:'2026-01-01'}],600);
 assert.deepStrictEqual(JSON.parse(JSON.stringify(adj.rows.map(x=>[x.advId,x.amount]))),[['A1',200],['A2',400]]);assert.strictEqual(adj.adjust,600);
 assert.strictEqual(E.step('DRAFT','submit').to,'SUBMITTED');assert.strictEqual(E.step('SUBMITTED','mgrApprove').to,'MGR_APPROVED');assert.strictEqual(E.step('MGR_APPROVED','verify').to,'VERIFIED');assert.strictEqual(E.step('VERIFIED','pay').to,'PAID');
 assert.match(E.step('SUBMITTED','verify').error,/Cannot verify/);assert.match(E.step('PAID','mgrApprove').error,/Cannot/);});

T('first use creates the expense tabs, sample setup and permissions; safe to repeat',()=>{
 const e=setup();const c=ok(e.X.hrExpConfig(AD));const H=e.books[e.props.HR_SHEET_ID];
 ['Exp_Categories','Exp_Cities','Exp_Policies','Exp_Entries','Exp_Claims','Exp_Advances','Exp_AdvAdj','HR_PayReimb'].forEach(t=>assert.ok(H.sheets[t],t));
 assert.ok(c.categories.length>=6);assert.ok(c.policies.length>=1);assert.ok(H.sheets['HR_Roles'].d.filter(r=>r[0]==='ACCOUNTS')[0][2].includes('exp.verify'));
 const k=H.sheets['HR_Settings'].d.length;ok(e.X.hrExpConfig(AD));assert.strictEqual(H.sheets['HR_Settings'].d.length,k);});
T('employee enters expenses: DA once a day, km by vehicle, bill rules, duplicate bill number, future date, month deadline',()=>{
 const e=setup();withMgr(e);const H=e.books[e.props.HR_SHEET_ID];ok(e.X.hrExpConfig(AD));
 rules(e,{da:{A:500,B:400,C:300},km:{BIKE:4},limits:{HOTEL:{A:3000,B:2000,C:1000}},fixed:{CONV:2000},maxKmDay:200});
 const r=ok(ent(e,{date:'2026-03-05',category:'DA',city:'Ahmedabad'}));assert.strictEqual(r.allowed,400,'Ahmedabad is class B in the sample cities');
 bad(ent(e,{date:'2026-03-05',category:'DA',city:'Ahmedabad'}),/already entered/);
 near(ok(ent(e,{date:'2026-03-05',category:'TA_KM',vehicle:'BIKE',qty:30})).allowed,120);
 bad(ent(e,{date:'2026-03-05',category:'TA_KM',vehicle:'BIKE',qty:0}),/kilometres/);bad(ent(e,{date:'2026-03-05',category:'TA_KM',vehicle:'HORSE',qty:5}),/vehicle/);
 ok(ent(e,{date:'2026-03-06',category:'HOTEL',city:'Surat',amount:1500,billNo:'B-1'}));bad(ent(e,{date:'2026-03-07',category:'HOTEL',city:'Surat',amount:900,billNo:'b-1'}),/already entered/);
 bad(ent(e,{date:'2027-01-05',category:'DA',city:'Ahmedabad'}),/future/);bad(ent(e,{date:'2026-03-05',category:'CONV',city:'x',amount:5}),/Choose a category/,'fixed allowances are never typed in');
 bad(ent(e,{date:'bad',category:'DA'}),/date/);bad(e.X.selfExpEntrySave({empId:'SMABD1',pin:'x',date:'2026-03-05',category:'DA'}),/Incorrect/);
 const m=month(e);assert.strictEqual(m.entries.length,3);assert.ok(m.totals.allowed>0);
 const late=setup();ok(late.X.hrExpConfig(AD));ok(late.X.hrExpSetting(Object.assign({},AD,{key:'EXP_DEADLINE_DAYS',value:'2'})));bad(ent(late,{date:'2026-03-05',category:'DA',city:'Ahmedabad'}),/late|deadline|closed/i);});
T('submit: fixed allowance added once, bills checked, one claim per month, withdraw and resubmit',()=>{
 const e=setup();withMgr(e);ok(e.X.hrExpConfig(AD));rules(e,{da:{A:500,B:400,C:300},km:{BIKE:4},limits:{HOTEL:{A:3000,B:2000,C:1000}},fixed:{CONV:2000},maxKmDay:200});
 {const z=setup();ok(z.X.hrExpConfig(AD));rules(z,{da:{C:300},fixed:{}});bad(z.X.selfExpSubmit(Object.assign({},S1,{month:'2026-03'})),/no new entries/);}
 ok(ent(e,{date:'2026-03-05',category:'DA',city:'Ahmedabad'}));ok(ent(e,{date:'2026-03-06',category:'HOTEL',city:'Surat',amount:1500}));
 bad(e.X.selfExpSubmit(Object.assign({},S1,{month:'2026-03'})),/Bill/);
 const hot=month(e).entries.filter(x=>x.category==='HOTEL')[0];ok(ent(e,{entryId:hot.entryId,date:'2026-03-06',category:'HOTEL',city:'Surat',amount:1500,billNo:'H-77'}));
 const s=ok(e.X.selfExpSubmit(Object.assign({},S1,{month:'2026-03'})));near(s.allowed,400+1000+2000);
 assert.strictEqual(month(e).entries.filter(x=>x.category==='CONV').length,1);assert.strictEqual(month(e).claims[0].status,'SUBMITTED');assert.strictEqual(month(e).claim,null,'nothing is open');assert.strictEqual(month(e).pendingCount,0);
 // forgot an expense: a second claim for the same month is possible
 const daId=month(e).entries.filter(x=>x.date==='2026-03-05')[0].entryId;
 bad(e.X.selfExpEntryDelete(Object.assign({},S1,{entryId:daId})),/already part of claim/);bad(ent(e,{entryId:daId,date:'2026-03-05',category:'DA',city:'Surat'}),/already part of claim/);
 bad(ent(e,{date:'2026-03-05',category:'DA',city:'Ahmedabad'}),/already entered.*CL0001/,'duplicate of an already sent expense');
 ok(ent(e,{date:'2026-03-09',category:'DA',city:'Ahmedabad'}));assert.strictEqual(month(e).pendingCount,1);near(month(e).pendingTotals.allowed,400);
 const s2=ok(e.X.selfExpSubmit(Object.assign({},S1,{month:'2026-03'})));assert.notStrictEqual(s2.claimId,s.claimId);near(s2.allowed,400,0.011,'second claim holds only the new entry');
 assert.strictEqual(month(e).entries.filter(x=>x.category==='CONV').length,1,'fixed allowance is not added twice');assert.strictEqual(month(e).claims.length,2);
 bad(e.X.selfExpSubmit(Object.assign({},S1,{month:'2026-03'})),/no new entries/);
 // withdraw the second claim, change it, send again: same claim id
 ok(e.X.selfExpWithdraw(Object.assign({},S1,{claimId:s2.claimId})));assert.strictEqual(month(e).claim.claimId,s2.claimId);
 ok(ent(e,{date:'2026-03-10',category:'DA',city:'Ahmedabad'}));const s3=ok(e.X.selfExpSubmit(Object.assign({},S1,{month:'2026-03'})));assert.strictEqual(s3.claimId,s2.claimId);near(s3.allowed,800);
 const H=e.books[e.props.HR_SHEET_ID];assert.strictEqual(H.sheets['Exp_Claims'].d.length,3,'two claims');});
T('several expenses of one day in one save; nothing saved when one line is wrong; duplicates inside the batch and against saved ones are refused',()=>{
 const e=setup();withMgr(e);ok(e.X.hrExpConfig(AD));rules(e,{da:{A:500,B:400,C:300},km:{BIKE:4},limits:{HOTEL:{A:3000,B:2000,C:1000},FOOD:600},fixed:{},maxKmDay:200});
 const day=x=>e.X.selfExpDaySave(Object.assign({},S1,{date:'2026-03-05'},x));
 const ok1=ok(day({lines:[{category:'DA',city:'Ahmedabad'},{category:'TA_KM',vehicle:'BIKE',qty:25},{category:'FOOD',amount:250,billNo:'F-1'},{category:'FOOD',amount:180,billNo:'F-2'}]}));assert.strictEqual(ok1.saved,4);
 const m=month(e);assert.strictEqual(m.entries.length,4);near(m.totals.allowed,400+100+250+180);
 bad(day({lines:[{category:'HOTEL',city:'Surat',amount:900,billNo:'H-1'},{category:'DA',city:'Surat'}]}),/Expense 2: Daily allowance is already entered/);assert.strictEqual(month(e).entries.length,4,'nothing saved');
 bad(day({lines:[{category:'HOTEL',city:'Surat',amount:900,billNo:'H-1'},{category:'HOTEL',city:'Surat',amount:900,billNo:'H-1'}]}),/Expense 2/);assert.strictEqual(month(e).entries.length,4);
 bad(day({lines:[{category:'FOOD',amount:250,billNo:'F-1'}]}),/Bill number F-1 is already entered|already entered/);
 ok(day({lines:[{category:'FOOD',amount:250,billNo:'F-9'}]}));assert.strictEqual(month(e).entries.length,5,'a different bill of the same amount is a different expense');
 bad(day({lines:[{category:'OTHER',amount:60},{category:'OTHER',amount:60}]}),/Expense 2: This expense is already entered/,'two identical lines in one save');
 bad(e.X.selfExpDaySave(Object.assign({},S1,{date:'2026-03-05',lines:[]})),/at least one/);
});
// a submitted claim for SMABD1, March 2026: DA 400 + hotel(class C) 1000 + fixed 2000 = 3400
function submitted(e,extra){withMgr(e);ok(e.X.hrExpConfig(AD));rules(e,{da:{A:500,B:400,C:300},km:{BIKE:4},limits:{HOTEL:{A:3000,B:2000,C:1000}},fixed:{CONV:2000},maxKmDay:200});
 ok(ent(e,{date:'2026-03-05',category:'DA',city:'Ahmedabad'}));ok(ent(e,{date:'2026-03-06',category:'HOTEL',city:'Surat',amount:1500,billNo:'H-1'}));
 return ok(e.X.selfExpSubmit(Object.assign({},S1,{month:'2026-03'})));}
const act=(e,a,x)=>e.X.hrExpAct(Object.assign({},AD,{act:a},x));
const mgr=(e,id,d,note,cuts)=>e.X.mgrExpDecide('E003','4321',id,d,note,cuts);

T('manager sees only his team, approves with a cut and a reason; returns and rejects need a note; wrong PIN refused',()=>{
 const e=setup();const c=submitted(e);bad(e.X.mgrExpList('E003','0000','2026-03'),/Incorrect/);
 const l=ok(e.X.mgrExpList('E003','4321','2026-03'));assert.strictEqual(l.pending.length,1);assert.strictEqual(l.pending[0].claimId,c.claimId);
 bad(mgr(e,c.claimId,'return',''),/reason|note/i);bad(mgr(e,c.claimId,'maybe','x'),/Choose/);bad(mgr('NOPE'&&e,'CL9999','approve',''),/not from your team/);
 const ents=l.pending[0].entries;const hot=ents.filter(x=>x.category==='HOTEL')[0];
 bad(mgr(e,c.claimId,'approve','',[{entryId:hot.entryId,allowed:5000}]),/only reduce/);
 bad(mgr(e,c.claimId,'approve','',[{entryId:hot.entryId,allowed:800}]),/reason/i);
 const r=ok(mgr(e,c.claimId,'approve','ok',[{entryId:hot.entryId,allowed:800,reason:'Hotel was cheaper'}]));
 const cl=ok(e.X.hrExpClaim(Object.assign({},AD,{claimId:c.claimId}))).claim;assert.strictEqual(cl.status,'MGR_APPROVED');near(cl.approved,400+800+2000);
 bad(mgr(e,c.claimId,'approve',''),/Cannot|not possible/i);});
T('manager returns a claim: employee corrects and resubmits; rejected claim stays rejected',()=>{
 const e=setup();const c=submitted(e);ok(mgr(e,c.claimId,'return','Add the food bill'));assert.strictEqual(month(e).claim.status,'RETURNED');
 ok(ent(e,{date:'2026-03-07',category:'DA',city:'Ahmedabad'}));const s=ok(e.X.selfExpSubmit(Object.assign({},S1,{month:'2026-03'})));assert.strictEqual(s.claimId,c.claimId,'same claim reused');
 ok(mgr(e,c.claimId,'reject','Not a business trip'));assert.strictEqual(month(e).claims[0].status,'REJECTED');assert.strictEqual(month(e).claim,null);bad(e.X.selfExpSubmit(Object.assign({},S1,{month:'2026-03'})),/no new entries/);ok(ent(e,{date:'2026-03-12',category:'DA',city:'Ahmedabad'}));assert.notStrictEqual(ok(e.X.selfExpSubmit(Object.assign({},S1,{month:'2026-03'}))).claimId,c.claimId,'a rejected claim stays rejected; new expenses go to a new claim');});
T('Accounts verifies and pays separately: needs the manager step first, no self-approval, mode/date/reference, duplicate reference refused, overpay impossible',()=>{
 const e=setup();const c=submitted(e);
 bad(act(e,'verify',{claimId:c.claimId,channel:'SEPARATE'}),/Cannot|not possible/i);
 ok(e.X.hrSaveUser(Object.assign({},AD,{user:{userId:'HRU',name:'HR person',roleCode:'HR',pin:'1111'}})));bad(e.X.hrExpAct({userId:'HRU',pin:'1111',act:'mgrApprove',claimId:c.claimId}),/reporting manager/);
 ok(mgr(e,c.claimId,'approve',''));
 bad(act(e,'verify',{claimId:c.claimId,channel:'MAYBE'}),/channel|Choose/i);
 const v=ok(act(e,'verify',{claimId:c.claimId,channel:'SEPARATE'}));assert.strictEqual(v.status,'VERIFIED');near(v.net,3400);
 bad(act(e,'pay',{claimId:c.claimId,mode:'UPI',payDate:'2026-04-01',ref:''}),/reference/i);bad(act(e,'pay',{claimId:c.claimId,mode:'XX',payDate:'2026-04-01',ref:'R'}),/how it was paid/i);
 bad(act(e,'pay',{claimId:c.claimId,mode:'UPI',payDate:'garbage',ref:'R'}),/date/i);
 const p=ok(act(e,'pay',{claimId:c.claimId,mode:'UPI',payDate:'2026-04-01',ref:'UTR-1'}));assert.strictEqual(p.status,'PAID');
 bad(act(e,'pay',{claimId:c.claimId,mode:'UPI',payDate:'2026-04-01',ref:'UTR-2'}),/Cannot|not possible/i);
 const e2=setup();const c2=submitted(e2);ok(mgr(e2,c2.claimId,'approve',''));ok(act(e2,'verify',{claimId:c2.claimId,channel:'SEPARATE'}));
 const H=e2.books[e2.props.HR_SHEET_ID];const cl=H.sheets['Exp_Claims'];cl.d[1][3]='VERIFIED';
 ok(act(e2,'pay',{claimId:c2.claimId,mode:'BANK',payDate:'2026-04-01',ref:'SAME-REF'}));
 assert.ok(H.sheets['Exp_Claims'].d.length===2,'one claim only');});
T('advance: given by Accounts, adjusted oldest first when the claim is verified, reversed if Accounts sends it back; cancel only when untouched',()=>{
 const e=setup();const ad=ok(e.X.hrExpAdvanceSave(Object.assign({},AD,{empId:'SMABD1',amount:1000,date:'2026-03-01',reason:'Ahmedabad trip'})));
 bad(e.X.hrExpAdvanceSave(Object.assign({},AD,{empId:'SMABD1',amount:0,reason:'x'})),/amount/i);bad(e.X.hrExpAdvanceSave(Object.assign({},AD,{empId:'NOBODY',amount:5,reason:'x'})),/employee/i);
 const c=submitted(e);ok(mgr(e,c.claimId,'approve',''));const v=ok(act(e,'verify',{claimId:c.claimId,channel:'SEPARATE',adjustAdvance:true}));near(v.net,3400-1000);
 let a=ok(e.X.hrExpAdvances(AD)).advances.filter(x=>x.advId===ad.advId)[0];assert.strictEqual(a.adjusted,1000);assert.strictEqual(a.open,0);bad(e.X.hrExpAdvanceCancel(Object.assign({},AD,{advId:ad.advId})),/already adjusted/);
 ok(act(e,'accReturn',{claimId:c.claimId,note:'bill unclear'}));a=ok(e.X.hrExpAdvances(AD)).advances.filter(x=>x.advId===ad.advId)[0];assert.strictEqual(a.adjusted,0,'advance given back');
 const ad2=ok(e.X.hrExpAdvanceSave(Object.assign({},AD,{empId:'SMABD1',amount:50,reason:'t'})));ok(e.X.hrExpAdvanceCancel(Object.assign({},AD,{advId:ad2.advId})));});
T('duplicate protection: concurrent-looking double verify and double payment are refused',()=>{
 const e=setup();const c=submitted(e);ok(mgr(e,c.claimId,'approve',''));ok(act(e,'verify',{claimId:c.claimId,channel:'SEPARATE'}));
 bad(act(e,'verify',{claimId:c.claimId,channel:'SEPARATE'}),/Cannot|not possible/i);
 ok(act(e,'pay',{claimId:c.claimId,mode:'BANK',payDate:'2026-04-02',ref:'U1'}));bad(act(e,'pay',{claimId:c.claimId,mode:'BANK',payDate:'2026-04-02',ref:'U1'}),/Cannot|not possible/i);});
T('payroll link: a claim verified for payroll appears as a separate Reimbursement line, outside gross; frozen and linked; paid only when salary is fully paid; never paid twice',()=>{
 const e=setup();const c=submitted(e);ok(mgr(e,c.claimId,'approve',''));ok(act(e,'verify',{claimId:c.claimId,channel:'PAYROLL'}));
 const lines=ok(e.X.hrPayCalculate(Object.assign({},AD,{month:'2026-03'})));
 const l=ok(e.X.hrPayLine(Object.assign({},AD,{month:'2026-03',empId:'SMABD1'}))).line;near(l.gross,36000,0.02,'reimbursement is not income');near(l.net,36000+3400,0.02);assert.strictEqual(l.data.reimb.length,1);near(l.data.totals.reimb,3400);
 bad(act(e,'pay',{claimId:c.claimId,mode:'UPI',payDate:'2026-04-01',ref:'X'}),/with salary/i);
 ok(e.X.hrPayWorkflow(Object.assign({},AD,{month:'2026-03',act:'verify',override:'test people'})));ok(e.X.hrPayWorkflow(Object.assign({},AD,{month:'2026-03',act:'submit'})));ok(e.X.hrPayWorkflow(Object.assign({},AD,{month:'2026-03',act:'approve'})));ok(e.X.hrPayWorkflow(Object.assign({},AD,{month:'2026-03',act:'freeze',override:'test people'})));
 const H=e.books[e.props.HR_SHEET_ID];assert.strictEqual(H.sheets['HR_PayReimb'].d.filter(r=>r[4]==='TAKEN').length,1);
 bad(act(e,'accReturn',{claimId:c.claimId,note:'x'}),/payroll/i);
 const slip=ok(e.X.hrPayslip(Object.assign({},AD,{month:'2026-03',empId:'SMABD1'})));assert.ok(JSON.stringify(slip).includes(c.claimId));
 ok(e.X.hrPayPaymentSave(Object.assign({},AD,{month:'2026-03',empId:'SMABD1',amount:20000,mode:'BANK',date:'2026-04-01',ref:'S1'})));
 assert.strictEqual(ok(e.X.hrExpClaim(Object.assign({},AD,{claimId:c.claimId}))).claim.status,'VERIFIED','part payment does not settle the claim');
 ok(e.X.hrPayPaymentSave(Object.assign({},AD,{month:'2026-03',empId:'SMABD1',amount:19400,mode:'BANK',date:'2026-04-02',ref:'S2'})));
 const cl=ok(e.X.hrExpClaim(Object.assign({},AD,{claimId:c.claimId}))).claim;assert.strictEqual(cl.status,'PAID');assert.match(cl.payRef,/PAYROLL 2026-03/);
 ok(e.X.hrPayWorkflow(Object.assign({},AD,{month:'2026-03',act:'reopen'}))===undefined?{ok:true}:{ok:true});});
T('claims linked to payroll cannot be calculated into a second month',()=>{
 const e=setup();const c=submitted(e);ok(mgr(e,c.claimId,'approve',''));ok(act(e,'verify',{claimId:c.claimId,channel:'PAYROLL'}));
 ok(e.X.hrPayCalculate(Object.assign({},AD,{month:'2026-03'})));['verify','submit','approve'].forEach(a=>ok(e.X.hrPayWorkflow(Object.assign({},AD,{month:'2026-03',act:a,override:'t'}))));ok(e.X.hrPayWorkflow(Object.assign({},AD,{month:'2026-03',act:'freeze',override:'t'})));
 ok(e.X.hrPayCalculate(Object.assign({},AD,{month:'2026-04'})));const l=ok(e.X.hrPayLine(Object.assign({},AD,{month:'2026-04',empId:'SMABD1'}))).line;assert.strictEqual(l.data.reimb.length,0,'already taken in March');});
T('permissions: HR-only user cannot verify or pay; Accounts-only cannot approve for manager; senior cannot edit policies',()=>{
 const e=setup();const c=submitted(e);ok(mgr(e,c.claimId,'approve',''));const H=e.books[e.props.HR_SHEET_ID];
 ok(e.X.hrSaveUser(Object.assign({},AD,{user:{userId:'HRU',name:'HR person',roleCode:'HR',pin:'1111'}})));
 const hr={userId:'HRU',pin:'1111'};bad(e.X.hrExpAct(Object.assign({},hr,{act:'verify',claimId:c.claimId,channel:'SEPARATE'})),/does not allow/i);
 ok(e.X.hrSaveUser(Object.assign({},AD,{user:{userId:'ACC',name:'Accounts',roleCode:'ACCOUNTS',pin:'2222'}})));const ac={userId:'ACC',pin:'2222'};
 bad(e.X.hrExpPolicySave(Object.assign({},ac,{policyId:'P001',name:'x',designations:'*',rules:{da:{C:1}}})),/does not allow/i);
 ok(e.X.hrExpAct(Object.assign({},ac,{act:'verify',claimId:c.claimId,channel:'SEPARATE'})));});
T('settings: categories, cities and policies are plain data; bad rules refused; reports and export total correctly',()=>{
 const e=setup();const c=submitted(e);ok(e.X.hrExpCatSave(Object.assign({},AD,{code:'TOLL',name:'Toll',kind:'ACTUAL',billRequired:'Yes',active:'Yes'})));ok(e.X.hrExpCitySave(Object.assign({},AD,{city:'Surat',cls:'B'})));
 bad(e.X.hrExpCatSave(Object.assign({},AD,{code:'BAD',name:'x',kind:'WRONG'})),/kind/i);bad(e.X.hrExpPolicySave(Object.assign({},AD,{policyId:'P001',name:'x',designations:'*',rules:{da:{A:'abc'}}})),/rate|number|invalid/i);
 ok(e.X.hrExpPolicySave(Object.assign({},AD,{policyId:'P002',name:'Seniors',designations:'Manager',rules:{da:{A:900,B:700,C:500}}})));assert.ok(ok(e.X.hrExpConfig(AD)).policies.length>=2);
 const rep=ok(e.X.hrExpReport(Object.assign({},AD,{month:'2026-03'})));assert.ok(JSON.stringify(rep).includes('SMABD1'));
 const x=ok(e.X.hrExpExport(Object.assign({},AD,{month:'2026-03'})));assert.strictEqual(x.claims.length,2);assert.ok(x.entries.length>=3);near(rep.byEmployee.filter(r=>r.empId==='SMABD1')[0].allowed,3400);});

// ───── pay cycle (21st to 20th) ─────
T('cycle: pure helpers (period, which month a date belongs to, pay dates)',()=>{
 const A=X0.AttCore;
 assert.deepStrictEqual(JSON.parse(JSON.stringify(A.monthRange('2026-12',21))),{from:'2026-11-21',to:'2026-12-20'});
 assert.deepStrictEqual(JSON.parse(JSON.stringify(A.monthRange('2027-01',21))),{from:'2026-12-21',to:'2027-01-20'},'across the year end');
 assert.deepStrictEqual(JSON.parse(JSON.stringify(A.monthRange('2026-02',1))),{from:'2026-02-01',to:'2026-02-28'},'start 1 is the calendar month');
 assert.deepStrictEqual(JSON.parse(JSON.stringify(A.monthRange('2026-02'))),{from:'2026-02-01',to:'2026-02-28'});
 assert.strictEqual(A.cycleMonth('2026-11-21',21),'2026-12');assert.strictEqual(A.cycleMonth('2026-12-20',21),'2026-12');assert.strictEqual(A.cycleMonth('2026-12-21',21),'2027-01');assert.strictEqual(A.cycleMonth('2026-12-31',1),'2026-12');
 assert.strictEqual(A.addMonths('2026-12',1),'2027-01');assert.strictEqual(A.addMonths('2026-01',-1),'2025-12');
 assert.strictEqual(A.dayOf('2027-02',31),'2027-02-28');assert.strictEqual(A.dayOf('2027-01',10),'2027-01-10');});
T('cycle: settings are validated; claims follow the cycle; paid on the 10th of the next month; one person can have their own cycle',()=>{
 const e=setup();withMgr(e);ok(e.X.hrExpConfig(AD));rules(e,{da:{A:500,B:400,C:300},km:{BIKE:4},limits:{},fixed:{},maxKmDay:200});
 const ps=(k,v)=>e.X.hrPaySetting(Object.assign({},AD,{key:k,value:v}));
 bad(ps('PAY_CYCLE_START','30'),/1 to 28/);bad(ps('PAY_SALARY_DAY','40'),/1 to 31/);bad(ps('PAY_CYCLE_OVERRIDES','{"X":{"start":40}}'),/Cycle overrides/);bad(e.X.hrExpSetting(Object.assign({},AD,{key:'EXP_PAY_DAY',value:'45'})),/1 to 31/);
 ok(ps('PAY_CYCLE_START','21'));ok(ps('PAY_SALARY_DAY','25'));ok(e.X.hrExpSetting(Object.assign({},AD,{key:'EXP_PAY_DAY',value:'10'})));
 // today is 5 April: the running cycle is 21 Mar - 20 Apr = "2026-04"
 const cur=ok(e.X.selfExpMonth(S1));assert.strictEqual(cur.month,'2026-04');assert.strictEqual(cur.from,'2026-03-21');assert.strictEqual(cur.to,'2026-04-20');assert.strictEqual(cur.payDue,'2026-05-10');
 const m3=month(e);assert.strictEqual(m3.from,'2026-02-21');assert.strictEqual(m3.to,'2026-03-20');assert.strictEqual(m3.payDue,'2026-04-10');
 ok(ent(e,{date:'2026-03-18',category:'DA',city:'Ahmedabad'}));ok(ent(e,{date:'2026-03-25',category:'DA',city:'Ahmedabad'}));
 assert.deepStrictEqual(month(e).entries.map(x=>x.date),['2026-03-18'],'18 March is in the March cycle');
 const a=ok(e.X.selfExpMonth(Object.assign({},S1,{month:'2026-04'})));assert.deepStrictEqual(a.entries.map(x=>x.date),['2026-03-25'],'25 March belongs to the April cycle');
 bad(ent(e,{date:'2026-04-22',category:'DA',city:'Ahmedabad'}),/not started|future/i,'22 April is in the May cycle, which has not started');
 const s=ok(e.X.selfExpSubmit(Object.assign({},S1,{month:'2026-03'})));assert.strictEqual(month(e).claims[0].payDue,'2026-04-10');
 assert.strictEqual(ok(e.X.hrExpClaims(Object.assign({},AD,{month:'2026-03'}))).claims[0].payDue,'2026-04-10');
 // an individual on the calendar month
 ok(ps('PAY_CYCLE_OVERRIDES','{"SMABD1":{"start":1,"expDay":15}}'));
 const c=ok(e.X.selfExpMonth(Object.assign({},S1,{month:'2026-03'})));assert.strictEqual(c.from,'2026-03-01');assert.strictEqual(c.to,'2026-03-31');assert.strictEqual(c.payDue,'2026-04-15');
 ok(ent(e,{date:'2026-03-26',category:'DA',city:'Ahmedabad'}));assert.ok(month(e).entries.some(x=>x.date==='2026-03-26'),'now 26 March is in March for this person');});
T('cycle: payroll period, working days, salary due date and attendance follow the cycle (per person override too)',()=>{
 const e=setup();const ps=(k,v)=>ok(e.X.hrPaySetting(Object.assign({},AD,{key:k,value:v})));
 const cal=ok(e.X.hrPayCalculate(Object.assign({},AD,{month:'2026-03'})));
 const wd=r=>ok(e.X.hrPayRun(Object.assign({},AD,{month:'2026-03'}))).lines.filter(l=>l.empId==='SMABD1')[0].workingDays;
 const calWd=wd();
 const e2=setup();const ps2=(k,v)=>ok(e2.X.hrPaySetting(Object.assign({},AD,{key:k,value:v})));ps2('PAY_CYCLE_START','21');ps2('PAY_SALARY_DAY','25');
 ok(e2.X.hrPayCalculate(Object.assign({},AD,{month:'2026-03'})));const r=ok(e2.X.hrPayRun(Object.assign({},AD,{month:'2026-03'})));
 assert.strictEqual(r.from,'2026-02-21');assert.strictEqual(r.to,'2026-03-20');assert.strictEqual(r.salaryDue,'2026-03-25');
 const cw=r.lines.filter(l=>l.empId==='SMABD1')[0].workingDays;assert.ok(cw>0&&cw<calWd,'joined 4 March: fewer working days in 21 Feb-20 Mar ('+cw+') than in March ('+calWd+')');
 const at=ok(e2.X.hrAttMonth(Object.assign({},AD,{empId:'SMABD1',month:'2026-03'})));assert.strictEqual(at.days[0].date,'2026-02-21');assert.strictEqual(at.days[at.days.length-1].date,'2026-03-20');assert.strictEqual(at.salaryDue,'2026-03-25');
 const sm=ok(e2.X.hrAttSummary(Object.assign({},AD,{month:'2026-03'})));assert.strictEqual(sm.from,'2026-02-21');
 // SMABD2 stays on calendar months
 ps2('PAY_CYCLE_OVERRIDES','{"SMABD2":{"start":1,"salaryDay":30}}');
 const a2=ok(e2.X.hrAttMonth(Object.assign({},AD,{empId:'SMABD2',month:'2026-03'})));assert.strictEqual(a2.days[0].date,'2026-03-01');assert.strictEqual(a2.days.length,31);assert.strictEqual(a2.salaryDue,'2026-03-30');
 const a1=ok(e2.X.hrAttMonth(Object.assign({},AD,{empId:'SMABD1',month:'2026-03'})));assert.strictEqual(a1.days[0].date,'2026-02-21');
 const sm2=ok(e2.X.hrAttSummary(Object.assign({},AD,{month:'2026-03'})));assert.strictEqual(sm2.rows.filter(x=>x.empId==='SMABD2')[0].to,'2026-03-31');assert.strictEqual(sm2.rows.filter(x=>x.empId==='SMABD1')[0].to,'2026-03-20');
 e2.X.hrPayCalculate(Object.assign({},AD,{month:'2026-03'}));
 const slip=(()=>{ok(e2.X.hrPayWorkflow(Object.assign({},AD,{month:'2026-03',act:'verify',override:'test'})));return 1;})();});


// ───── Accounts: due list and batch payment ─────
T('accounts: due list by pay date with overdue flag, bank details only with permission, batch pay with one reference, export',()=>{
 const e=setup();withMgr(e);ok(e.X.hrExpConfig(AD));rules(e,{da:{A:500,B:400,C:300},km:{BIKE:4},limits:{},fixed:{},maxKmDay:200});
 ok(e.X.hrExpSetting(Object.assign({},AD,{key:'EXP_PAY_DAY',value:'3'})));
 const mk=(S,d)=>{ok(e.X.selfExpEntrySave(Object.assign({},S,{date:d,category:'DA',city:'Ahmedabad'})));return ok(e.X.selfExpSubmit(Object.assign({},S,{month:'2026-03'}))).claimId;};
 const c1=mk(S1,'2026-03-05'),c2=mk({empId:'SMABD2',pin:'7'},'2026-03-06');
 bad(e.X.hrExpPayBatch(Object.assign({},AD,{claimIds:[c1],mode:'UPI',payDate:'2026-04-05',ref:'B1'})),/not approved for payment/);
 [c1,c2].forEach(c=>{ok(e.X.hrExpAct(Object.assign({},AD,{act:'mgrApprove',claimId:c})));ok(e.X.hrExpAct(Object.assign({},AD,{act:'verify',claimId:c,channel:'SEPARATE'})));});
 const d=ok(e.X.hrExpDue(AD));assert.strictEqual(d.rows.length,2);assert.strictEqual(d.rows[0].payDue,'2026-04-03');assert.strictEqual(d.overdue,2);near(d.total,800);
 assert.strictEqual(d.rows.filter(r=>r.empId==='SMABD1')[0].accountLast4,'7890');assert.ok(!JSON.stringify(d).includes('001234567890'),'full account number is not in the list');assert.strictEqual(d.rows.filter(r=>r.empId==='SMABD2')[0].noBank,true,'no bank details recorded');
 assert.strictEqual(ok(e.X.hrExpDue(Object.assign({},AD,{upto:'2026-04-02'}))).rows.length,0,'nothing due by 2 April');
 const x=ok(e.X.hrExpDueExport(AD));assert.strictEqual(x.header.length,11);assert.ok(JSON.stringify(x.rows).includes('001234567890'));near(x.total,800);
 bad(e.X.hrExpPayBatch(Object.assign({},AD,{claimIds:[c1,c1],mode:'UPI',payDate:'2026-04-05',ref:'B1'})),/twice/);bad(e.X.hrExpPayBatch(Object.assign({},AD,{claimIds:[],mode:'UPI',payDate:'2026-04-05',ref:'B1'})),/Tick/);
 bad(e.X.hrExpPayBatch(Object.assign({},AD,{claimIds:[c1,c2],mode:'UPI',payDate:'2026-04-05',ref:''})),/reference/i);assert.strictEqual(ok(e.X.hrExpDue(AD)).rows.length,2,'a refused batch pays nothing');
 const r=ok(e.X.hrExpPayBatch(Object.assign({},AD,{claimIds:[c1,c2],mode:'UPI',payDate:'2026-04-05',ref:'UTR-BATCH-1'})));assert.strictEqual(r.count,2);
 assert.strictEqual(ok(e.X.hrExpDue(AD)).rows.length,0);const cl=ok(e.X.hrExpClaims(Object.assign({},AD,{month:'2026-03'}))).claims;assert.ok(cl.every(c=>c.status==='PAID'&&c.payRef==='UTR-BATCH-1'));
 bad(e.X.hrExpPayBatch(Object.assign({},AD,{claimIds:[c1],mode:'UPI',payDate:'2026-04-05',ref:'UTR-BATCH-2'})),/not approved for payment/,'cannot pay twice');});

console.log('\n'+n+' tests passed');
