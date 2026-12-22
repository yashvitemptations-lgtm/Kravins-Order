// Offline tests: HrEngine.gs pure rules + glue against in-memory spreadsheets (sales sheet + separate HR sheet).
const fs=require('fs'),vm=require('vm'),assert=require('assert');
function mkBook(id){const sheets={};const mk=name=>{const d=[];const sh={name,d,getName:()=>name,getMaxRows:()=>d.length+10,getLastRow:()=>d.length,getLastColumn:()=>d.reduce((m,r)=>Math.max(m,r.length),0)||1,
 appendRow:r=>{d.push(r.slice());},setFrozenRows(){},
 getRange:(r,c,nr=1,nc=1)=>{const rg={
  getValues:()=>{const o=[];for(let i=0;i<nr;i++){const row=[];for(let j=0;j<nc;j++){const v=(d[r-1+i]||[])[c-1+j];row.push(v===undefined?'':v);}o.push(row);}return o;},
  getValue:()=>{const v=(d[r-1]||[])[c-1];return v===undefined?'':v;},
  setValues:v=>{v.forEach((row,i)=>{d[r-1+i]=d[r-1+i]||[];row.forEach((x,j)=>{d[r-1+i][c-1+j]=x;});});return rg;},
  setValue:x=>{d[r-1]=d[r-1]||[];d[r-1][c-1]=x;return rg;},setNumberFormat:()=>rg,setFontWeight:()=>rg,setBackground:()=>rg};return rg;}};return sh;};
 const ss={id,getId:()=>id,getUrl:()=>'https://docs.google.com/spreadsheets/d/'+id,getSheetByName:n=>sheets[n]||null,insertSheet:n=>sheets[n]=mk(n),getSheets:()=>Object.values(sheets),deleteSheet:sh=>{delete sheets[sh.name];}};
 ss.sheets=sheets;ss.mk=mk;return ss;}
function mkEnv(){
  const props={ADMIN_PIN:'0000'};const books={SALES:mkBook('SALES')};let n=0;
  const ctx=vm.createContext({console,Logger:{log(){}},JSON,Date,Math,Object,Array,String,Number,RegExp,Error,
   SpreadsheetApp:{openById:id=>{if(!books[id])throw new Error('no book '+id);return books[id];},create:t=>{const id='HR'+(++n);books[id]=mkBook(id);return books[id];}},
   PropertiesService:{getScriptProperties:()=>({getProperty:k=>props[k]===undefined?null:props[k],setProperty:(k,v)=>{props[k]=v;}})},
   LockService:{getScriptLock:()=>({tryLock:()=>true,releaseLock(){}})},
   Utilities:{DigestAlgorithm:{SHA_256:'s'},computeDigest:(a,t)=>Array.from(require('crypto').createHash('sha256').update(t).digest()),base64Encode:b=>Buffer.from(b).toString('base64'),
     formatDate:(dt,tz,f)=>{const t=new Date(dt.getTime()+330*60000);return t.toISOString().slice(0,10);}}});
  vm.runInContext("var SHEET_ID='SALES';",ctx);
  vm.runInContext(fs.readFileSync(__dirname+'/../OrgStructure.gs','utf8')+'\n'+fs.readFileSync(__dirname+'/../SchemeEngine.gs','utf8')+'\n'+fs.readFileSync(__dirname+'/../IncentiveEngine.gs','utf8')+'\n'+fs.readFileSync(__dirname+'/../HrEngine.gs','utf8')+
   ';this.X={HrCore,setupHrSheet,hrLogin,hrState,hrSyncEmployees,hrSaveEmployee,hrEmpEvent,hrEmpHistory,hrSaveComponent,hrSaveTemplate,hrSaveList,hrSaveSalary,hrSalaryDecide,hrSalaryOf,hrExportLog,hrSaveRole,hrSaveUser,hrSetSetting,hrAuditList,setupOrgSheets};',ctx);
  return {X:ctx.X,props,books,sales:books.SALES};
}
let n=0;const T=(name,f)=>{f();n++;console.log('PASS',name);};
const ok=r=>{assert.strictEqual(r.ok,true,JSON.stringify(r));return r;},bad=(r,re)=>{assert.strictEqual(r.ok,false,JSON.stringify(r));assert.match(r.error,re);return r;};
const AD={pin:'0000'};
const H=(e)=>e.books[e.props.HR_SHEET_ID];
const comps=[{code:'BASIC',name:'Basic',type:'EARNING_FIXED',calc:'FIXED',active:true},{code:'HRA',name:'HRA',type:'EARNING_FIXED',calc:'FIXED',active:true},
 {code:'INC',name:'Incentive',type:'EARNING_VARIABLE',calc:'EXTERNAL',source:'INCENTIVE_ENGINE',active:true},{code:'PF',name:'PF',type:'DEDUCTION',calc:'FIXED',active:true},{code:'ERPF',name:'Employer PF',type:'EMPLOYER',calc:'FIXED',active:true},
 {code:'ADV',name:'Advance',type:'DEDUCTION',calc:'MANUAL',active:true},{code:'OFF',name:'Old',type:'EARNING_FIXED',calc:'FIXED',active:false}];
const e0=mkEnv(),C=e0.X.HrCore;

// ───── pure rules ─────
T('compute: fixed, percent, deductions, employer, CTC, take-home',()=>{
 const l=C.normalizeLines([{comp:'BASIC',amount:25000},{comp:'HRA',calc:'PERCENT',pct:40,base:'BASIC'},{comp:'PF',calc:'PERCENT',pct:12,base:'BASIC'},{comp:'ERPF',calc:'PERCENT',pct:12,base:'BASIC'},{comp:'INC',payout:'SEPARATE'}],comps);
 assert.ok(!l.error,l.error);const c=C.compute(l.lines);
 assert.strictEqual(c.fixedGross,35000);assert.strictEqual(c.deductions,3000);assert.strictEqual(c.employer,3000);assert.strictEqual(c.monthlyCTC,38000);assert.strictEqual(c.annualCTC,456000);assert.strictEqual(c.takeHome,32000);
 assert.deepStrictEqual(Array.from(c.pending),['INC']);assert.strictEqual(l.lines[4].payout,'SEPARATE');assert.strictEqual(l.lines[4].source,'INCENTIVE_ENGINE');});
T('compute rounds money to paise',()=>{const l=C.normalizeLines([{comp:'BASIC',amount:10001},{comp:'HRA',calc:'PERCENT',pct:33.333,base:'BASIC'}],comps);assert.strictEqual(C.compute(l.lines).lines[1].monthly,3333.63);});
T('rules refuse bad lines',()=>{
 const e=(lines)=>C.normalizeLines(lines,comps).error;
 assert.match(e([]),/at least one/);assert.match(e([{comp:'NOPE',amount:1}]),/Unknown component/);assert.match(e([{comp:'OFF',amount:1}]),/switched off/);
 assert.match(e([{comp:'BASIC',amount:1},{comp:'BASIC',amount:2}]),/twice/);assert.match(e([{comp:'BASIC',amount:-5}]),/amount/);
 assert.match(e([{comp:'HRA',calc:'PERCENT',pct:10,base:'BASIC'}]),/not in this salary/);
 assert.match(e([{comp:'BASIC',calc:'EXTERNAL'}]),/external/);assert.match(e([{comp:'BASIC',calc:'MANUAL'}]),/manual/);
 assert.match(e([{comp:'BASIC',amount:1},{comp:'INC',payout:'WEEKLY'}]),/payout/);
 assert.match(e([{comp:'BASIC',calc:'PERCENT',pct:10,base:'HRA'},{comp:'HRA',calc:'PERCENT',pct:10,base:'BASIC'}]),/loop/);
 assert.match(e([{comp:'INC'},{comp:'HRA',calc:'PERCENT',pct:5,base:'INC'}]),/fixed amount|earning/);});
T('component rules',()=>{
 assert.match(C.validateComponent({code:'x',name:'a',type:'EARNING_FIXED',calc:'FIXED'},comps),/Code/);
 assert.match(C.validateComponent({code:'AA',name:'a',type:'EARNING_FIXED',calc:'EXTERNAL',source:'X'},comps),/variable/);
 assert.match(C.validateComponent({code:'AA',name:'a',type:'EARNING_VARIABLE',calc:'EXTERNAL'},comps),/module/);
 assert.match(C.validateComponent({code:'AA',name:'a',type:'DEDUCTION',calc:'PERCENT',base:'AA'},comps),/itself/);
 assert.match(C.validateComponent({code:'AA',name:'a',type:'DEDUCTION',calc:'PERCENT',base:'PF'},comps),/earning/);
 assert.strictEqual(C.validateComponent({code:'PFX',name:'PF',type:'EMPLOYER',calc:'PERCENT',base:'BASIC'},comps),'');});
T('employee and revision rules',()=>{
 assert.match(C.validateEmployee({empId:'E1',name:'A',designation:'ASM'},true),/joining/);assert.match(C.validateEmployee({empId:'E1',name:'A',designation:'ASM',doj:'2026-02-30'},true),/joining/);
 assert.match(C.validateEmployee({empId:'E1',name:'A',designation:'ASM',doj:'2026-01-01',ifsc:'XX'},true),/IFSC/);assert.match(C.validateEmployee({empId:'E1',name:'A',designation:'ASM',doj:'2026-01-01',accountNo:'12'},true),/Account/);
 assert.strictEqual(C.validateEmployee({empId:'E1',name:'A',designation:'ASM',doj:'2026-01-01',ifsc:'hdfc0001234',accountNo:'123456789'},true),'');
 assert.match(C.revisionError([{from:'2026-03-01'}],'2026-03-01'),/after the current/);assert.strictEqual(C.revisionError([{from:'2026-03-01'}],'2026-03-16'),'');assert.strictEqual(C.addDays('2026-03-01',-1),'2026-02-28');});

// ───── glue ─────
function setup(){const e=mkEnv();ok(e.X.setupHrSheet());return e;}
const emp=(o={})=>Object.assign({empId:'E100',name:'Ravi Shah',designation:'Salesman',doj:'2026-01-10',department:'Sales',category:'Permanent',mobile:'9876543210'},o);
T('setup creates a SEPARATE sheet, seeds data, and is safe to repeat',()=>{const e=setup();const id=e.props.HR_SHEET_ID;assert.ok(id&&id!=='SALES');
 assert.ok(H(e).sheets['HR_Components'].d.length>10);const k=H(e).sheets['HR_Components'].d.length;e.X.setupHrSheet();assert.strictEqual(e.props.HR_SHEET_ID,id);assert.strictEqual(H(e).sheets['HR_Components'].d.length,k);
 assert.ok(!e.sales.sheets['HR_Salary'],'sales sheet must hold no HR tab');});
T('before setup every call explains what to do',()=>{const e=mkEnv();bad(e.X.hrState(AD),/setupHrSheet/);});
T('admin PIN and HR users: wrong PIN refused, role permissions enforced',()=>{const e=setup();bad(e.X.hrState({pin:'1'}),/Incorrect admin PIN/);
 ok(e.X.hrSaveUser({...AD,user:{userId:'MEERA',name:'Meera',roleCode:'ACCOUNTS',pin:'4455'}}));
 ok(e.X.hrState({userId:'meera',pin:'4455'}));bad(e.X.hrState({userId:'MEERA',pin:'0000'}),/Incorrect user/);
 bad(e.X.hrSaveEmployee({userId:'MEERA',pin:'4455',employee:emp()}),/does not allow/);bad(e.X.hrSaveUser({userId:'MEERA',pin:'4455',user:{userId:'X1',name:'x',roleCode:'HR',pin:'1111'}}),/Only the admin/);});
T('employee create, restricted bank data, history kept on lifecycle events',()=>{const e=setup();
 ok(e.X.hrSaveRole({...AD,role:{code:'HRLITE',name:'HR no bank',permissions:'emp.view,emp.edit'}}));ok(e.X.hrSaveUser({...AD,user:{userId:'HRL',name:'Hari',roleCode:'HRLITE',pin:'1234'}}));
 ok(e.X.hrSaveEmployee({...AD,employee:emp({bankName:'HDFC',accountNo:'001234567890',ifsc:'hdfc0001234',accountHolder:'Ravi'})}));
 const st=ok(e.X.hrState(AD));assert.strictEqual(st.employees[0].accountNo,'001234567890');assert.strictEqual(st.employees[0].ifsc,'HDFC0001234');
 const lite=ok(e.X.hrState({userId:'HRL',pin:'1234'}));assert.strictEqual(lite.employees[0].accountNo,undefined);assert.strictEqual(lite.salary,undefined);
 bad(e.X.hrSaveEmployee({userId:'HRL',pin:'1234',employee:emp({bankName:'SBI'})}),/bank\.edit/);
 bad(e.X.hrSaveEmployee({...AD,employee:emp({designation:'ASM'})}),/Promotion/);
 ok(e.X.hrEmpEvent({...AD,empId:'E100',event:'PROMOTION',effectiveDate:'2026-03-01',newValue:'Senior Salesman'}));
 assert.strictEqual(ok(e.X.hrState(AD)).employees[0].designation,'Senior Salesman');
 const h=ok(e.X.hrEmpHistory(AD)||{ok:true,history:[]});
 const hh=ok(e.X.hrEmpHistory({...AD,empId:'E100'})).history;assert.deepStrictEqual(hh.map(x=>x.event),['JOIN','PROMOTION']);assert.strictEqual(hh[1].before,'Salesman');assert.strictEqual(hh[1].after,'Senior Salesman');});
T('lifecycle: resign (future = notice), exit, rejoin, rules',()=>{const e=setup();ok(e.X.hrSaveEmployee({...AD,employee:emp()}));
 bad(e.X.hrEmpEvent({...AD,empId:'E100',event:'EXIT',effectiveDate:'2026-03-31'}),/resignation or termination/);
 ok(e.X.hrEmpEvent({...AD,empId:'E100',event:'RESIGN',effectiveDate:'2099-01-31'}));assert.strictEqual(ok(e.X.hrState(AD)).employees[0].status,'Notice');
 bad(e.X.hrEmpEvent({...AD,empId:'E100',event:'TERRITORY_CHANGE',effectiveDate:'2099-02-01',newValue:'X'}),/today/);
 ok(e.X.hrEmpEvent({...AD,empId:'E100',event:'EXIT',effectiveDate:'2026-03-31'}));bad(e.X.hrEmpEvent({...AD,empId:'E100',event:'TERMINATE',effectiveDate:'2026-03-31'}),/already left/);
 ok(e.X.hrEmpEvent({...AD,empId:'E100',event:'REJOIN',effectiveDate:'2026-06-01'}));assert.strictEqual(ok(e.X.hrState(AD)).employees[0].status,'Active');
 bad(e.X.hrEmpEvent({...AD,empId:'E100',event:'REJOIN',effectiveDate:'2026-06-02'}),/has left/);});
T('components: add a new one with no code change; type is locked; lists are data',()=>{const e=setup();
 ok(e.X.hrSaveComponent({...AD,component:{code:'PF_ER',name:'Employer PF',type:'EMPLOYER',calc:'PERCENT',base:'BASIC'}}));
 bad(e.X.hrSaveComponent({...AD,component:{code:'PF_ER',name:'Employer PF',type:'DEDUCTION',calc:'PERCENT',base:'BASIC'}}),/cannot be changed/);
 bad(e.X.hrSaveComponent({...AD,component:{code:'BAD',name:'x',type:'EARNING_FIXED',calc:'PERCENT',base:'NOPE'}}),/does not exist/);
 ok(e.X.hrSaveList({...AD,kind:'DESIGNATION',value:'Zonal Head'}));assert.ok(ok(e.X.hrState(AD)).lists.DESIGNATION.indexOf('Zonal Head')>=0);
 ok(e.X.hrSaveList({...AD,kind:'DEPARTMENT',value:'Sales',active:false}));assert.ok(ok(e.X.hrState(AD)).lists.DEPARTMENT.indexOf('Sales')<0);});
const L1=[{comp:'BASIC',amount:25000},{comp:'HRA',amount:10000},{comp:'SPL',amount:5000},{comp:'INCENT_M',payout:'MONTHLY'}];
T('salary: save pending, approve, totals, view needs permission, old revision never overwritten',()=>{const e=setup();ok(e.X.hrSaveEmployee({...AD,employee:emp()}));
 bad(e.X.hrSaveSalary({...AD,empId:'E100',effectiveFrom:'2026-01-01',lines:L1}),/before the date of joining/);
 const s=ok(e.X.hrSaveSalary({...AD,empId:'E100',effectiveFrom:'2026-02-01',lines:L1}));assert.strictEqual(s.totals.fixedGross,40000);assert.strictEqual(s.totals.monthlyCTC,40000);assert.strictEqual(s.totals.annualCTC,480000);
 bad(e.X.hrSaveSalary({...AD,empId:'E100',effectiveFrom:'2026-03-01',lines:L1,reason:'x'}),/waiting for approval/);
 ok(e.X.hrSalaryDecide({...AD,assignId:s.assignId,decision:'approve'}));
 const L2=[{comp:'BASIC',amount:30000},{comp:'HRA',amount:12000},{comp:'SPL',amount:5000}];
 bad(e.X.hrSaveSalary({...AD,empId:'E100',effectiveFrom:'2026-03-16',lines:L2}),/reason/);
 bad(e.X.hrSaveSalary({...AD,empId:'E100',effectiveFrom:'2026-02-01',lines:L2,reason:'hike'}),/after the current/);
 const s2=ok(e.X.hrSaveSalary({...AD,empId:'E100',effectiveFrom:'2026-03-16',lines:L2,reason:'Annual hike'}));ok(e.X.hrSalaryDecide({...AD,assignId:s2.assignId,decision:'approve'}));
 const v=ok(e.X.hrSalaryOf({...AD,empId:'E100'})).salary;assert.strictEqual(v.length,2);assert.strictEqual(v[0].from,'2026-02-01');assert.strictEqual(v[0].to,'2026-03-15');assert.strictEqual(v[0].totals.fixedGross,40000);assert.strictEqual(v[1].to,'');assert.strictEqual(v[1].totals.fixedGross,47000);
 assert.strictEqual(v[1].current,true);assert.strictEqual(v[0].current,false);
 ok(e.X.hrSaveUser({...AD,user:{userId:'HRL',name:'Hari',roleCode:'HR',pin:'1234'}}));
 ok(e.X.hrSaveRole({...AD,role:{code:'NOSAL',name:'No salary',permissions:'emp.view'}}));ok(e.X.hrSaveUser({...AD,user:{userId:'NS',name:'N',roleCode:'NOSAL',pin:'5678'}}));bad(e.X.hrSalaryOf({userId:'NS',pin:'5678',empId:'E100'}),/salary\.view/);});
T('salary: names are snapshotted - renaming a component does not rewrite history',()=>{const e=setup();ok(e.X.hrSaveEmployee({...AD,employee:emp()}));
 const s=ok(e.X.hrSaveSalary({...AD,empId:'E100',effectiveFrom:'2026-02-01',lines:L1}));ok(e.X.hrSalaryDecide({...AD,assignId:s.assignId,decision:'approve'}));
 ok(e.X.hrSaveComponent({...AD,component:{code:'BASIC',name:'Basic Pay (renamed)',type:'EARNING_FIXED',calc:'FIXED'}}));
 assert.strictEqual(ok(e.X.hrSalaryOf({...AD,empId:'E100'})).salary[0].lines[0].name,'Basic Salary');});
T('approval rules: reject needs reason; own salary refused; maker-checker setting',()=>{const e=setup();ok(e.X.hrSaveEmployee({...AD,employee:emp()}));
 ok(e.X.hrSaveUser({...AD,user:{userId:'RAVI',name:'Ravi',roleCode:'HR_ACCOUNTS',pin:'1111',empId:'E100'}}));
 ok(e.X.hrSaveUser({...AD,user:{userId:'SEN',name:'Senior',roleCode:'SENIOR',pin:'2222'}}));
 const s=ok(e.X.hrSaveSalary({userId:'RAVI',pin:'1111',empId:'E100',effectiveFrom:'2026-02-01',lines:L1}));
 bad(e.X.hrSalaryDecide({userId:'RAVI',pin:'1111',assignId:s.assignId,decision:'approve'}),/own salary/);
 bad(e.X.hrSalaryDecide({...AD,assignId:s.assignId,decision:'reject'}),/reason/);
 ok(e.X.hrSetSetting({...AD,key:'SAL_MAKER_CHECKER',value:'Y'}));
 ok(e.X.hrSaveUser({...AD,user:{userId:'MK',name:'Maker',roleCode:'HR_ACCOUNTS',pin:'3333'}}));
 ok(e.X.hrSalaryDecide({userId:'SEN',pin:'2222',assignId:s.assignId,decision:'reject',note:'wrong amount'}));
 const t=ok(e.X.hrSaveSalary({userId:'MK',pin:'3333',empId:'E100',effectiveFrom:'2026-02-01',lines:L1}));
 bad(e.X.hrSalaryDecide({userId:'MK',pin:'3333',assignId:t.assignId,decision:'approve'}),/different person/);
 ok(e.X.hrSalaryDecide({userId:'SEN',pin:'2222',assignId:t.assignId,decision:'approve'}));
 bad(e.X.hrSalaryDecide({userId:'SEN',pin:'2222',assignId:t.assignId,decision:'approve'}),/already APPROVED/);});
T('templates: versioned; people on it are not changed',()=>{const e=setup();
 const t=ok(e.X.hrSaveTemplate({...AD,template:{name:'Salesman standard',appliesTo:'Salesman',lines:L1}}));assert.strictEqual(t.templateId,'TPL001');
 const t2=ok(e.X.hrSaveTemplate({...AD,template:{templateId:'TPL001',name:'Salesman standard',lines:[{comp:'BASIC',amount:26000}]}}));assert.match(t2.message,/version 2/);
 bad(e.X.hrSaveTemplate({...AD,template:{name:'x',lines:[{comp:'NOPE',amount:1}]}}),/Unknown/);});
T('sync pulls sales-track people from the Structure tab, adds only, never overwrites',()=>{const e=setup();
 e.X.setupOrgSheets&&0;
 const lv=e.sales.mk('Org_Levels');e.sales.sheets['Org_Levels']=lv;['Code','Name','Rank','Track','Parents','RequireParent','Active','Notes'].forEach((x,i)=>{});
 lv.d.push(['Code','Name','Rank','Track','Parents','RequireParent','Active','Notes'],['ASM','Area Sales Manager',3,'SALES','','No','Yes',''],['SM','Salesman',5,'SALES','ASM','No','Yes',''],['DIST','Distributor',1,'DISTRIBUTION','','No','Yes','']);
 const en=e.sales.mk('Org_Entities');e.sales.sheets['Org_Entities']=en;
 en.d.push(['RowID','EntityID','Name','LevelCode','ParentID','LinkType','LinkID','From','To','Active'],['R1','E003','Test ASM','ASM','','','','2026-01-01','','Yes'],['R2','SMABD1','Vikas','SM','E003','SALESMAN','SMABD1','2026-01-01','','Yes'],['R3','D001','Dist','DIST','','DISTRIBUTOR','D001','2026-01-01','','Yes']);
 ['Org_Coverage','Geo_Levels','Geo_Nodes'].forEach(n=>{e.sales.sheets[n]=e.sales.mk(n);e.sales.sheets[n].d.push(['h']);});
 const sm=e.sales.mk('Master_Salesmen');e.sales.sheets['Master_Salesmen']=sm;sm.d.push(['ID'],['SMABD1','Vikas','+91 6350 573247','','Ahmedabad N',0,'D001','','','','Addr 1','Ahmedabad','Gujarat','','','','','','','','','','','','', 'Yes']);
 const r=ok(e.X.hrSyncEmployees(AD));assert.deepStrictEqual(Array.from(r.added).sort(),['E003','SMABD1']);
 const st=ok(e.X.hrState(AD));const v=st.employees.filter(x=>x.empId==='SMABD1')[0];assert.strictEqual(v.designation,'Salesman');assert.strictEqual(v.territory,'Ahmedabad N');assert.strictEqual(v.mobile,'+91 6350 573247');assert.strictEqual(v.manager,'Test ASM');assert.strictEqual(v.doj,'');
 ok(e.X.hrSaveEmployee({...AD,employee:{...v,doj:'2026-01-05',name:'Vikas P'}}));assert.strictEqual(ok(e.X.hrSyncEmployees(AD)).added.length,0);assert.strictEqual(ok(e.X.hrState(AD)).employees.filter(x=>x.empId==='SMABD1')[0].name,'Vikas P');
 assert.ok(st.employees.every(x=>x.empId!=='D001'));});
T('audit trail records changes and salary views; export log; admin only',()=>{const e=setup();ok(e.X.hrSaveEmployee({...AD,employee:emp()}));ok(e.X.hrSalaryOf({...AD,empId:'E100'}));ok(e.X.hrExportLog({...AD,what:'salary-register',rows:3}));
 const a=ok(e.X.hrAuditList(AD)).audit.map(x=>x.action);['EMP_NEW','SAL_VIEW','EXPORT'].forEach(k=>assert.ok(a.indexOf(k)>=0,k));
 ok(e.X.hrSaveUser({...AD,user:{userId:'HR1',name:'H',roleCode:'HR',pin:'1234'}}));bad(e.X.hrAuditList({userId:'HR1',pin:'1234'}),/Only the admin/);});
console.log('\n'+n+' tests passed');
