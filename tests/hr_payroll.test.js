// Offline tests for HrPayroll.gs: pure payroll rules + the glue against an in-memory sales sheet and a separate HR sheet.
// Clock fixed to 5-Apr-2026 so March 2026 is a finished month.
const assert=require('assert');
const {mkEnv}=require('./hr_env.js');
let n=0;const T=(name,f)=>{f();n++;console.log('PASS',name);};
const ok=r=>{assert.strictEqual(r.ok,true,JSON.stringify(r));return r;},bad=(r,re)=>{assert.strictEqual(r.ok,false,JSON.stringify(r));assert.match(r.error,re);return r;};
const AD={pin:'0000'};
const near=(a,b,t,m)=>{const tol=(t===undefined||t>=0.005)?0.51:t;assert.ok(Math.abs(a-b)<=tol,(m||'')+' got '+a+' expected '+b);}; // salary is whole rupees, so money may differ by under 50 paise from exact maths
const P=mkEnv({now:'2026-04-05T06:00:00Z'}).X.PayCore;

// ───── pure rules ─────
T('salary is paid in whole rupees: pro-rata 1/3 of 22600 gives no paise',()=>{
 const b=P.build({comp:{lines:[{comp:'BASIC',type:'EARNING_FIXED',calc:'FIXED',monthly:22600}]},fraction:10/15,loans:[],items:[]});
 assert.strictEqual(b.gross,15067);assert.strictEqual(b.net,15067);assert.strictEqual(b.net%1,0);
});
T('day fraction: working days, calendar days, fixed days; clamped; zero denominator',()=>{
 let r=P.fraction({basis:'WORKING',workingAll:26,workingEmployed:24,lop:2});assert.strictEqual(r.paidDays,22);near(r.fraction,22/26,1e-6);
 r=P.fraction({basis:'CALENDAR',calDays:31,employedAll:28,lop:1});near(r.fraction,27/31,1e-6);assert.strictEqual(r.paidDays,27);
 r=P.fraction({basis:'FIXED',fixedDays:26,workingEmployed:30,lop:0});assert.strictEqual(r.fraction,1,'never above a full month');
 r=P.fraction({basis:'FIXED',fixedDays:26,workingEmployed:20,lop:30});assert.strictEqual(r.fraction,0,'never below zero');
 assert.strictEqual(P.fraction({basis:'WORKING',workingAll:0,workingEmployed:0,lop:0}).fraction,0);});
T('loss of pay: list-only never deducts on its own; HR decisions; auto; free allowance',()=>{
 const days=[{date:'2026-03-02',weight:1},{date:'2026-03-03',weight:1},{date:'2026-03-04',weight:0.5}];
 let r=P.lop({unpaidLeave:1,lateDeduction:0.5,absentDays:days,decisions:{},rule:'LIST_ONLY'});assert.strictEqual(r.total,1.5,'only approved unpaid leave and late marks');assert.strictEqual(r.unconfirmed,2.5);assert.strictEqual(r.unconfirmedDays.length,3);
 r=P.lop({unpaidLeave:0,absentDays:days,decisions:{'2026-03-02':'LOP','2026-03-03':'PAID'},rule:'LIST_ONLY'});assert.strictEqual(r.absentLop,1);assert.strictEqual(r.absentExcused,1);assert.strictEqual(r.unconfirmed,0.5);assert.strictEqual(r.total,1);
 r=P.lop({unpaidLeave:0,absentDays:days,decisions:{'2026-03-03':'PAID'},rule:'AUTO'});assert.strictEqual(r.total,1.5,'auto deducts every undecided day; PAID still excuses');
 r=P.lop({unpaidLeave:0,absentDays:days,decisions:{},rule:'ALLOWANCE',allow:1.5});assert.strictEqual(r.absentFree,1.5);assert.strictEqual(r.absentLop,1);
 assert.deepStrictEqual(JSON.parse(JSON.stringify(r.days.map(d=>d.status))),['FREE','LOP (auto)','FREE'].map((x,i)=>i===2?'FREE':x));});
T('building a month: fixed pay follows attendance, variable and deductions do not; incentive and manual lines show zero; loans and items',()=>{
 const comp={lines:[{comp:'BASIC',name:'Basic',type:'EARNING_FIXED',calc:'FIXED',monthly:26000},{comp:'INC',name:'Incentive',type:'EARNING_VARIABLE',calc:'EXTERNAL',monthly:0,source:'INCENTIVE_ENGINE'},
  {comp:'BON',name:'Bonus',type:'EARNING_VARIABLE',calc:'MANUAL',monthly:0},{comp:'PT',name:'Prof tax',type:'DEDUCTION',calc:'FIXED',monthly:200},{comp:'ER',name:'Employer',type:'EMPLOYER',calc:'FIXED',monthly:1300}]};
 const b=P.build({comp,fraction:24/26,loans:[{loanId:'LN1',amount:1000}],items:[{kind:'ADD',name:'Bonus',amount:500},{kind:'DEDUCT',name:'Fine',amount:100}]});
 near(b.fixedEarned,24000);assert.strictEqual(b.gross,24500);assert.strictEqual(b.deductions,1300);assert.strictEqual(b.net,23200);near(b.employer,1200);
 assert.deepStrictEqual(JSON.parse(JSON.stringify(b.lines.map(l=>l.flag))),['','INCENTIVE','MANUAL','','']);
 const z=P.build({comp,fraction:0,loans:[],items:[]});assert.strictEqual(z.gross,0);assert.strictEqual(z.net,-200,'a fixed deduction stays even when nothing is earned - flagged as an exception');});
T('loan schedule: instalment, balance cap, skip, change, closed and future loans',()=>{
 const L={loanId:'LN1',principal:3000,instalment:1000,startMonth:'2026-02',status:'ACTIVE'};
 const rec=(m,a,k)=>({loanId:'LN1',month:m,amount:a,kind:k||'RECOVERED'});
 assert.strictEqual(P.loanDue(L,'2026-01',[]).amount,0,'not started');assert.strictEqual(P.loanDue(L,'2026-02',[]).amount,1000);
 assert.strictEqual(P.loanDue(L,'2026-04',[rec('2026-02',1000),rec('2026-03',1000)]).amount,1000);assert.strictEqual(P.loanDue(L,'2026-05',[rec('2026-02',1000),rec('2026-03',1000),rec('2026-04',500)]).amount,500,'last instalment is only what is left');
 assert.strictEqual(P.loanDue(L,'2026-03',[rec('2026-03',0,'SKIP')]).amount,0);assert.strictEqual(P.loanDue(L,'2026-03',[rec('2026-03',400,'CHANGE')]).amount,400);assert.strictEqual(P.loanDue(L,'2026-03',[rec('2026-03',9000,'CHANGE')]).amount,3000,'never more than the balance');
 assert.strictEqual(P.loanDue(L,'2026-03',[rec('2026-03',1000)]).amount,1000,'this month\'s own recovery does not reduce this month\'s balance');
 assert.strictEqual(P.loanDue(Object.assign({},L,{status:'PENDING'}),'2026-03',[]).amount,0);assert.strictEqual(P.loanDue(Object.assign({},L,{status:'CLOSED'}),'2026-03',[]).amount,0);
 assert.strictEqual(P.loanDue(L,'2026-03',[rec('2026-02',1000,'VOID')]).balance,3000,'voided recoveries are ignored');});
T('workflow steps and validators',()=>{
 assert.strictEqual(P.step('DRAFT','verify').to,'VERIFIED');assert.strictEqual(P.step('VERIFIED','submit').to,'SUBMITTED');assert.strictEqual(P.step('SUBMITTED','approve').to,'APPROVED');assert.strictEqual(P.step('APPROVED','freeze').to,'FROZEN');
 assert.match(P.step('DRAFT','freeze').error,/not possible/);assert.match(P.step('FROZEN','approve').error,/not possible/);assert.strictEqual(P.step('FROZEN','reopen').to,'DRAFT');assert.match(P.step('DRAFT','reopen').error,/not possible/);assert.strictEqual(P.step('APPROVED','reject').to,'DRAFT');
 assert.match(P.validLoan({empId:'E',type:'X',principal:1,instalment:1,startMonth:'2026-01',reason:'r'}),/LOAN or ADVANCE/);assert.match(P.validLoan({empId:'E',type:'LOAN',principal:100,instalment:200,startMonth:'2026-01',reason:'r'}),/more than/);
 assert.match(P.validLoan({empId:'E',type:'LOAN',principal:100,instalment:50,startMonth:'2026-13',reason:'r'}),/Start month/);assert.match(P.validLoan({empId:'E',type:'LOAN',principal:100,instalment:50,startMonth:'2026-01',reason:''}),/reason/);assert.strictEqual(P.validLoan({empId:'E',type:'LOAN',principal:100,instalment:50,startMonth:'2026-01',reason:'r'}),'');
 assert.match(P.validItem({empId:'E',month:'2026-03',kind:'ADD',name:'x',amount:0,reason:'r'}),/above zero/);assert.match(P.validItem({empId:'E',month:'2026-03',kind:'ADD',name:'x',amount:5,reason:''}),/reason/);});

// ───── glue ─────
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
const M='2026-03';
const run=(e,extra)=>ok(e.X.hrPayRun(Object.assign({},AD,{month:M},extra)));
const line=(e,id)=>run(e).lines.filter(l=>l.empId===id)[0];
const calc=e=>ok(e.X.hrPayCalculate(Object.assign({},AD,{month:M})));
const flow=(e,act,x)=>e.X.hrPayWorkflow(Object.assign({},AD,{month:M,act},x));
const codes=l=>l.exceptions.map(x=>x.code);
// a fully clean month: E003 (no salary, no bank) is overridden at verify
function toFrozen(e){calc(e);ok(flow(e,'verify',{override:'E003 is an unpaid test person'}));ok(flow(e,'submit'));ok(flow(e,'approve'));return ok(flow(e,'freeze',{override:'E003 is an unpaid test person'}));}

T('first use creates the payroll tabs, seeds settings, adds payroll permissions to existing roles; migration is safe to repeat',()=>{
 const e=setup(),H=e.books[e.props.HR_SHEET_ID];
 const roles=H.sheets['HR_Roles'];roles.d.forEach(r=>{if(r[0]==='HR')r[2]='emp.view,emp.edit';if(r[0]==='SENIOR')r[2]='emp.view,salary.view,salary.approve';});
 H.sheets['HR_Settings'].d=H.sheets['HR_Settings'].d.filter(r=>r[0]!=='PAY_INIT');
 const c=ok(e.X.hrPayConfig(AD));
 ['HR_PayRuns','HR_PayLines','HR_PayLop','HR_Loans','HR_LoanRec','HR_PayItems','HR_PayPayments'].forEach(t=>assert.ok(H.sheets[t],t));
 assert.strictEqual(c.settings.basis,'WORKING');assert.strictEqual(c.settings.rule,'LIST_ONLY');assert.strictEqual(c.settings.fixedDays,26);assert.strictEqual(c.settings.separateApprover,false);
 assert.ok(roles.d.filter(r=>r[0]==='HR')[0][2].includes('payroll.run'));assert.ok(!roles.d.filter(r=>r[0]==='HR')[0][2].includes('payroll.approve'));
 assert.ok(roles.d.filter(r=>r[0]==='SENIOR')[0][2].includes('payroll.approve'));assert.ok(roles.d.filter(r=>r[0]==='SENIOR')[0][2].includes('salary.approve'),'old permissions kept');
 const k=H.sheets['HR_Settings'].d.length;ok(e.X.hrPayConfig(AD));assert.strictEqual(H.sheets['HR_Settings'].d.length,k,'does not seed twice');});
T('calculation: working-days basis, nothing deducted for unconfirmed absence, everything shown in exceptions',()=>{
 const e=setup(),r=calc(e);assert.strictEqual(r.totals.employees,3);
 const a=line(e,'SMABD1');assert.strictEqual(a.workingDays,26);near(a.paidDays,24,0.001);assert.strictEqual(a.lopDays,0,'absent days are listed, not deducted');
 near(a.gross,36000,0.02);assert.strictEqual(a.deductions,0);near(a.net,36000,0.02);
 assert.ok(codes(a).includes('ABSENT_UNCONFIRMED'));assert.ok(codes(a).includes('INCENTIVE_PENDING'));assert.ok(!codes(a).includes('NO_BANK'));assert.ok(!codes(a).includes('NO_SALARY'));assert.ok(!codes(a).includes('MONTH_OPEN'),'March is finished');
 const b=line(e,'SMABD2');near(b.gross,26000,0.011,'full month, no proration');assert.ok(codes(b).includes('NO_BANK'));
 const c=line(e,'E003');assert.ok(codes(c).includes('NO_SALARY'));assert.strictEqual(c.net,0);
 const full=ok(e.X.hrPayLine(Object.assign({},AD,{month:M,empId:'SMABD1'}))).line;assert.strictEqual(full.data.att.summary.present,6);assert.strictEqual(full.data.lop.days.length,18,'18 absent working days listed');
 assert.strictEqual(run(e).run.status,'DRAFT');assert.ok(run(e).run.critical>=1);});
T('HR confirms loss of pay day by day; only that employee is recalculated; clear works; bad dates and choices refused',()=>{
 const e=setup();calc(e);
 const d=ok(e.X.hrPayLine(Object.assign({},AD,{month:M,empId:'SMABD1'}))).line.data.lop.days.map(x=>x.date);
 bad(e.X.hrPayLop(Object.assign({},AD,{month:M,empId:'SMABD1',decisions:[{date:'2026-03-05',decision:'LOP'}]})),/not an absent day/);
 bad(e.X.hrPayLop(Object.assign({},AD,{month:M,empId:'SMABD1',decisions:[{date:d[0],decision:'MAYBE'}]})),/Choose LOP/);
 ok(e.X.hrPayLop(Object.assign({},AD,{month:M,empId:'SMABD1',decisions:[{date:d[0],decision:'LOP',note:'no call'},{date:d[1],decision:'LOP'},{date:d[2],decision:'PAID',note:'family'}]})));
 let a=line(e,'SMABD1');assert.strictEqual(a.lopDays,2);near(a.paidDays,22,0.001);near(a.net,36000*22/24,0.03);
 assert.strictEqual(a.absentOpen,15);
 ok(e.X.hrPayLop(Object.assign({},AD,{month:M,empId:'SMABD1',decisions:[{date:d[0],decision:'CLEAR'}]})));a=line(e,'SMABD1');assert.strictEqual(a.lopDays,1);
 const e2=setup();calc(e2);ok(flow(e2,'verify',{override:'test'}));const dd=ok(e2.X.hrPayLine(Object.assign({},AD,{month:M,empId:'SMABD1'}))).line.data.lop.days.map(x=>x.date);
 ok(e2.X.hrPayLop(Object.assign({},AD,{month:M,empId:'SMABD1',decisions:[{date:dd[0],decision:'LOP'}]})));assert.strictEqual(run(e2).run.status,'DRAFT','a change after verifying sends the month back to draft');});
T('absent-day rule is a setting: automatic deduction and a free allowance; per-employee day basis',()=>{
 const e=setup();ok(e.X.hrPaySetting(Object.assign({},AD,{key:'PAY_ABSENT_RULE',value:'AUTO'})));calc(e);
 let a=line(e,'SMABD1');assert.strictEqual(a.lopDays,18);near(a.paidDays,6,0.001);near(a.net,36000*6/24,0.03);
 ok(e.X.hrPaySetting(Object.assign({},AD,{key:'PAY_ABSENT_RULE',value:'ALLOWANCE'})));ok(e.X.hrPaySetting(Object.assign({},AD,{key:'PAY_ABSENT_ALLOW',value:'2'})));calc(e);a=line(e,'SMABD1');assert.strictEqual(a.lopDays,16);
 ok(e.X.hrPaySetting(Object.assign({},AD,{key:'PAY_ABSENT_RULE',value:'LIST_ONLY'})));ok(e.X.hrPaySetting(Object.assign({},AD,{key:'PAY_BASIS_OVERRIDES',value:'{"SMABD1":"CALENDAR"}'})));calc(e);a=line(e,'SMABD1');
 near(a.net,36000*28/31*0+39000*28/31,0.05,'calendar basis: 28 employed days of 31');
 bad(e.X.hrPaySetting(Object.assign({},AD,{key:'PAY_DAY_BASIS',value:'WEEKLY'})),/WORKING, CALENDAR or FIXED/);bad(e.X.hrPaySetting(Object.assign({},AD,{key:'PAY_ABSENT_RULE',value:'X'})),/LIST_ONLY/);bad(e.X.hrPaySetting(Object.assign({},AD,{key:'NOPE',value:'1'})),/Unknown/);bad(e.X.hrPaySetting(Object.assign({},AD,{key:'PAY_BASIS_OVERRIDES',value:'{"E":"X"}'})),/Overrides/);});
T('loans and advances: need approval, recover every month, skip or change a month, close at zero',()=>{
 const e=setup();
 bad(e.X.hrLoanSave(Object.assign({},AD,{empId:'SMABD1',type:'LOAN',principal:3000,instalment:1000,startMonth:'2026-03',reason:''})),/reason/);bad(e.X.hrLoanSave(Object.assign({},AD,{empId:'NOPE',type:'LOAN',principal:3000,instalment:1000,startMonth:'2026-03',reason:'r'})),/No such employee/);
 const l=ok(e.X.hrLoanSave(Object.assign({},AD,{empId:'SMABD1',type:'ADVANCE',principal:2500,instalment:1000,startMonth:'2026-03',reason:'Festival advance'})));
 calc(e);assert.strictEqual(line(e,'SMABD1').deductions,0,'a loan waiting for approval recovers nothing');
 bad(e.X.hrLoanDecide(Object.assign({},AD,{loanId:l.loanId,decision:'reject'})),/reason/);ok(e.X.hrLoanDecide(Object.assign({},AD,{loanId:l.loanId,decision:'approve'})));bad(e.X.hrLoanDecide(Object.assign({},AD,{loanId:l.loanId,decision:'approve'})),/already/);
 calc(e);let a=line(e,'SMABD1');assert.strictEqual(a.deductions,1000);near(a.net,35000,0.02);
 ok(e.X.hrLoanAdjust(Object.assign({},AD,{loanId:l.loanId,month:M,mode:'SKIP',reason:'Medical emergency'})));calc(e);assert.strictEqual(line(e,'SMABD1').deductions,0);
 bad(e.X.hrLoanAdjust(Object.assign({},AD,{loanId:l.loanId,month:M,mode:'CHANGE',amount:500,reason:''})),/reason/);ok(e.X.hrLoanAdjust(Object.assign({},AD,{loanId:l.loanId,month:M,mode:'CHANGE',amount:400,reason:'Half'})));calc(e);assert.strictEqual(line(e,'SMABD1').deductions,400);
 ok(e.X.hrLoanAdjust(Object.assign({},AD,{loanId:l.loanId,month:M,mode:'CLEAR'})));calc(e);assert.strictEqual(line(e,'SMABD1').deductions,1000);
 toFrozen(e);let ln=ok(e.X.hrLoanList(AD)).loans[0];assert.strictEqual(ln.recovered,1000);assert.strictEqual(ln.balance,1500);assert.strictEqual(ln.status,'ACTIVE');
 bad(e.X.hrLoanAdjust(Object.assign({},AD,{loanId:l.loanId,month:M,mode:'SKIP',reason:'late'})),/frozen/);});
T('one-off additions and deductions: reason, approval, included after recalculation, applied once at freeze',()=>{
 const e=setup();
 bad(e.X.hrPayItemSave(Object.assign({},AD,{empId:'SMABD1',month:M,kind:'ADD',name:'Bonus',amount:500,reason:''})),/reason/);bad(e.X.hrPayItemSave(Object.assign({},AD,{empId:'SMABD1',month:M,kind:'GIFT',name:'x',amount:5,reason:'r'})),/Addition or Deduction/);
 const a1=ok(e.X.hrPayItemSave(Object.assign({},AD,{empId:'SMABD1',month:M,kind:'ADD',name:'Festival bonus',amount:1500,reason:'Diwali'}))),a2=ok(e.X.hrPayItemSave(Object.assign({},AD,{empId:'SMABD1',month:M,kind:'DEDUCT',name:'Damaged goods',amount:300,reason:'Stock damage'})));
 calc(e);near(line(e,'SMABD1').net,36000,0.02);
 ok(e.X.hrPayItemDecide(Object.assign({},AD,{itemId:a1.itemId,decision:'approve'})));ok(e.X.hrPayItemDecide(Object.assign({},AD,{itemId:a2.itemId,decision:'approve'})));bad(e.X.hrPayItemDecide(Object.assign({},AD,{itemId:a2.itemId,decision:'reject'})),/already/);
 calc(e);const a=line(e,'SMABD1');near(a.gross,37500,0.02);assert.strictEqual(a.deductions,300);near(a.net,37200,0.02);
 toFrozen(e);const H=e.books[e.props.HR_SHEET_ID];assert.ok(H.sheets['HR_PayItems'].d.slice(1).every(r=>String(r[12]).slice(0,7)===M),'items marked applied');
 bad(e.X.hrPayItemSave(Object.assign({},AD,{empId:'SMABD1',month:M,kind:'ADD',name:'Late',amount:5,reason:'r'})),/frozen/);});
T('workflow: serious problems block verifying unless a written reason is given; each step in order; different approver setting; freeze is final',()=>{
 const e=setup();calc(e);
 bad(flow(e,'submit'),/not possible/);const v=bad(flow(e,'verify'),/serious problem/);assert.ok(v.critical>=1);
 ok(flow(e,'verify',{override:'E003 is a manager with no salary'}));assert.strictEqual(run(e).run.overrideNote,'E003 is a manager with no salary');
 bad(flow(e,'approve'),/not possible/);ok(flow(e,'submit'));
 ok(e.X.hrPaySetting(Object.assign({},AD,{key:'PAY_SEPARATE_APPROVER',value:'Y'})));
 ok(e.X.hrSaveUser(Object.assign({},AD,{user:{userId:'MEERA',name:'Meera',roleCode:'HR_ACCOUNTS',pin:'4455'}})));
 // the admin may approve; a non-admin who submitted may not (checked below with a second user)
 ok(flow(e,'approve'));assert.strictEqual(run(e).run.status,'APPROVED');
 bad(flow(e,'reject'),/reason/);ok(flow(e,'reject',{note:'Check LOP again'}));assert.strictEqual(run(e).run.status,'DRAFT');assert.strictEqual(run(e).run.rejectNote,'Check LOP again');
 ok(flow(e,'verify',{override:'again'}));ok(flow(e,'submit'));ok(flow(e,'approve'));
 const f=ok(flow(e,'freeze',{override:'again'}));assert.strictEqual(f.status,'FROZEN');
 bad(flow(e,'freeze'),/not possible/,'freezing twice is refused');bad(e.X.hrPayCalculate(Object.assign({},AD,{month:M})),/frozen/);
 const H=e.books[e.props.HR_SHEET_ID];assert.ok(H.sheets['HR_PayLines'].d.slice(1).every(r=>r[12]==='FROZEN'));});
T('a person who submits cannot approve their own run when the setting is on',()=>{
 const e=setup();ok(e.X.hrSaveRole(Object.assign({},AD,{role:{code:'PAYMAKER',name:'Maker',permissions:'payroll.view,payroll.run,payroll.approve'}})));
 ok(e.X.hrSaveUser(Object.assign({},AD,{user:{userId:'MAKER',name:'Maker',roleCode:'PAYMAKER',pin:'1111'}})));ok(e.X.hrSaveUser(Object.assign({},AD,{user:{userId:'CHECKER',name:'Checker',roleCode:'PAYMAKER',pin:'2222'}})));
 ok(e.X.hrPaySetting(Object.assign({},AD,{key:'PAY_SEPARATE_APPROVER',value:'Y'})));
 const MK={userId:'MAKER',pin:'1111'},CK={userId:'CHECKER',pin:'2222'};
 ok(e.X.hrPayCalculate(Object.assign({},MK,{month:M})));ok(e.X.hrPayWorkflow(Object.assign({},MK,{month:M,act:'verify',override:'known gaps'})));ok(e.X.hrPayWorkflow(Object.assign({},MK,{month:M,act:'submit'})));
 bad(e.X.hrPayWorkflow(Object.assign({},MK,{month:M,act:'approve'})),/different person/);ok(e.X.hrPayWorkflow(Object.assign({},CK,{month:M,act:'approve'})));});
T('freeze records loan recoveries once, closes a paid-off loan, marks items applied; frozen lines never change when the salary changes later',()=>{
 const e=setup(),H=e.books[e.props.HR_SHEET_ID];
 const l=ok(e.X.hrLoanSave(Object.assign({},AD,{empId:'SMABD1',type:'LOAN',principal:1000,instalment:1000,startMonth:'2026-03',reason:'Small loan'})));ok(e.X.hrLoanDecide(Object.assign({},AD,{loanId:l.loanId,decision:'approve'})));
 toFrozen(e);assert.strictEqual(H.sheets['HR_LoanRec'].d.slice(1).filter(r=>r[3]==='RECOVERED').length,1);assert.strictEqual(H.sheets['HR_Loans'].d[1][6],'CLOSED','paid off in one instalment');
 const before=JSON.stringify(ok(e.X.hrPayLine(Object.assign({},AD,{month:M,empId:'SMABD1'}))).line);
 const s=ok(e.X.hrSaveSalary(Object.assign({},AD,{empId:'SMABD1',effectiveFrom:'2026-03-20',reason:'hike',lines:[{comp:'BASIC',amount:52000}]})));ok(e.X.hrSalaryDecide(Object.assign({},AD,{assignId:s.assignId,decision:'approve'})));
 assert.strictEqual(JSON.stringify(ok(e.X.hrPayLine(Object.assign({},AD,{month:M,empId:'SMABD1'}))).line),before,'an old payslip is a snapshot');});
T('reopening: needs a reason, refused once payments exist, undoes recoveries and items, history kept',()=>{
 const e=setup(),H=e.books[e.props.HR_SHEET_ID];
 const l=ok(e.X.hrLoanSave(Object.assign({},AD,{empId:'SMABD1',type:'LOAN',principal:1000,instalment:1000,startMonth:'2026-03',reason:'r'})));ok(e.X.hrLoanDecide(Object.assign({},AD,{loanId:l.loanId,decision:'approve'})));
 const it=ok(e.X.hrPayItemSave(Object.assign({},AD,{empId:'SMABD1',month:M,kind:'ADD',name:'Bonus',amount:100,reason:'r'})));ok(e.X.hrPayItemDecide(Object.assign({},AD,{itemId:it.itemId,decision:'approve'})));
 toFrozen(e);bad(flow(e,'reopen'),/reason/);
 ok(flow(e,'reopen',{note:'Wrong LOP entered'}));assert.strictEqual(run(e).run.status,'DRAFT');assert.strictEqual(run(e).run.reopenNote,'Wrong LOP entered');
 assert.strictEqual(H.sheets['HR_Loans'].d[1][6],'ACTIVE','closed loan is active again');assert.strictEqual(H.sheets['HR_LoanRec'].d.slice(1).filter(r=>r[3]==='RECOVERED').length,0);assert.strictEqual(H.sheets['HR_PayItems'].d[1][12],'');
 assert.ok(H.sheets['HR_PayLines'].d.slice(1).some(r=>r[12]==='SUPERSEDED'),'old lines are kept as history');assert.strictEqual(run(e).lines.length,0);
 calc(e);assert.strictEqual(line(e,'SMABD1').deductions,1000,'recalculated');assert.strictEqual(run(e).lines.length,3);
 ok(flow(e,'verify',{override:'x'}));ok(flow(e,'submit'));ok(flow(e,'approve'));ok(flow(e,'freeze',{override:'x'}));
 ok(e.X.hrPayPaymentSave(Object.assign({},AD,{month:M,empId:'SMABD1',amount:100,date:'2026-04-05',mode:'BANK',ref:'UTR1'})));bad(flow(e,'reopen',{note:'again'}),/Payments are already recorded/);});
T('payments: only after freeze, partial payments, no overpayment, no duplicate reference, status follows',()=>{
 const e=setup();calc(e);
 bad(e.X.hrPayPaymentSave(Object.assign({},AD,{month:M,empId:'SMABD1',amount:100,date:'2026-04-05',mode:'BANK',ref:'U0'})),/after the month is frozen/);toFrozen(e);
 const P0=x=>Object.assign({},AD,{month:M,empId:'SMABD1',date:'2026-04-05',mode:'BANK'},x);
 bad(e.X.hrPayPaymentSave(P0({amount:0,ref:'U1'})),/amount/);bad(e.X.hrPayPaymentSave(P0({amount:100,mode:'BARTER',ref:'U1'})),/how it was paid/);bad(e.X.hrPayPaymentSave(P0({amount:100,ref:''})),/bank reference/);bad(e.X.hrPayPaymentSave(P0({amount:100,ref:'U1',date:'5-4-26'})),/date/);
 bad(e.X.hrPayPaymentSave(P0({amount:99999,ref:'U1'})),/more than the balance/);
 const net=line(e,'SMABD1').net;const p1=ok(e.X.hrPayPaymentSave(P0({amount:10000,ref:'U1'})));near(p1.balance,net-10000);
 bad(e.X.hrPayPaymentSave(P0({amount:50,ref:'u1'})),/already recorded/);
 assert.strictEqual(ok(e.X.hrPayslip(Object.assign({},AD,{month:M,empId:'SMABD1'}))).payStatus,'PART-PAID');
 ok(e.X.hrPayPaymentSave(P0({amount:Math.round((net-10000)*100)/100,ref:'U2',mode:'UPI'})));assert.strictEqual(ok(e.X.hrPayslip(Object.assign({},AD,{month:M,empId:'SMABD1'}))).payStatus,'PAID');
 bad(e.X.hrPayPaymentSave(P0({amount:1,ref:'U3'})),/more than the balance/);ok(e.X.hrPayPaymentSave(Object.assign({},AD,{month:M,empId:'SMABD2',amount:100,date:'2026-04-05',mode:'CASH',ref:''})));
 assert.strictEqual(ok(e.X.hrPayPaymentList(Object.assign({},AD,{month:M}))).payments.length,3);});
T('payslip: company, attendance, earnings, incentives shown separately, deductions, bank masked; employee sees only his own via ID and PIN',()=>{
 const e=setup();ok(e.X.hrPaySetting(Object.assign({},AD,{key:'COMPANY_NAME',value:'Kravins Foods'})));
 const l=ok(e.X.hrLoanSave(Object.assign({},AD,{empId:'SMABD1',type:'ADVANCE',principal:5000,instalment:500,startMonth:'2026-03',reason:'adv'})));ok(e.X.hrLoanDecide(Object.assign({},AD,{loanId:l.loanId,decision:'approve'})));
 calc(e);bad(e.X.hrPayslip(Object.assign({},AD,{month:M,empId:'SMABD1'})),/after the month is frozen/);toFrozen(e);
 const s=ok(e.X.hrPayslip(Object.assign({},AD,{month:M,empId:'SMABD1'})));assert.strictEqual(s.company.name,'Kravins Foods');assert.strictEqual(s.name,'Vikas');assert.strictEqual(s.bank.last4,'7890');assert.ok(!JSON.stringify(s).includes('001234567890'),'full account number is never on the payslip');
 assert.strictEqual(s.attendance.present,6);assert.strictEqual(s.attendance.workingDays,26);assert.strictEqual(s.incentives.length,1,'incentive shown on its own');assert.strictEqual(s.incentives[0].pending,true);
 assert.ok(s.earnings.some(x=>x.name==='Basic Salary'));assert.ok(s.deductions.some(x=>/Advance recovery/.test(x.name)&&x.amount===500));near(s.net,s.gross-s.totalDeductions,0.005);assert.strictEqual(s.payStatus,'UNPAID');
 const me=ok(e.X.selfPayslips({empId:'SMABD1',pin:'9'}));assert.strictEqual(me.months.length,1);assert.strictEqual(me.months[0].month,M);
 const mine=ok(e.X.selfPayslip({empId:'SMABD1',pin:'9',month:M}));assert.strictEqual(mine.empId,'SMABD1');
 const other=ok(e.X.selfPayslip({empId:'SMABD1',pin:'9',month:M,forEmp:'SMABD2',employee:'SMABD2'}));assert.strictEqual(other.empId,'SMABD1','a forged employee field is ignored');
 bad(e.X.selfPayslips({empId:'SMABD1',pin:'wrong'}),/Incorrect/);bad(e.X.selfPayslip({empId:'SMABD1',pin:'9',month:'2026-02'}),/frozen|No payslip/);
 bad(e.X.hrPayWorkflow({empId:'SMABD1',pin:'9',month:M,act:'reopen',note:'x'}),/Incorrect|not allow/,'a salesman PIN is not an HR login');});
T('roles: HR can prepare but not approve or pay; Accounts can pay but not prepare; Senior can view and approve; nobody without view sees anything',()=>{
 const e=setup();
 ok(e.X.hrSaveUser(Object.assign({},AD,{user:{userId:'HRPERSON',name:'Hema',roleCode:'HR',pin:'1111'}})));ok(e.X.hrSaveUser(Object.assign({},AD,{user:{userId:'ACC',name:'Amit',roleCode:'ACCOUNTS',pin:'2222'}})));ok(e.X.hrSaveUser(Object.assign({},AD,{user:{userId:'SEN',name:'Sunil',roleCode:'SENIOR',pin:'3333'}})));
 ok(e.X.hrSaveRole(Object.assign({},AD,{role:{code:'NOPAY',name:'No payroll',permissions:'emp.view'}})));ok(e.X.hrSaveUser(Object.assign({},AD,{user:{userId:'NOP',name:'Nina',roleCode:'NOPAY',pin:'4444'}})));
 const U=(u,p,x)=>Object.assign({userId:u,pin:p,month:M},x);
 ok(e.X.hrPayConfig({userId:'HRPERSON',pin:'1111'}));ok(e.X.hrPayCalculate(U('HRPERSON','1111')));
 bad(e.X.hrPayWorkflow(U('HRPERSON','1111',{act:'approve'})),/does not allow/);bad(e.X.hrPayWorkflow(U('HRPERSON','1111',{act:'freeze'})),/does not allow/);bad(e.X.hrPayPaymentSave(U('HRPERSON','1111',{empId:'SMABD1',amount:1,date:'2026-04-05',mode:'CASH'})),/does not allow/);
 ok(e.X.hrLoanSave(U('HRPERSON','1111',{empId:'SMABD1',type:'LOAN',principal:100,instalment:50,startMonth:'2026-03',reason:'r'})));bad(e.X.hrLoanDecide(U('HRPERSON','1111',{loanId:'LN0001',decision:'approve'})),/does not allow/);
 ok(e.X.hrPayConfig({userId:'ACC',pin:'2222'}));bad(e.X.hrPayCalculate(U('ACC','2222')),/does not allow/);bad(e.X.hrLoanSave(U('ACC','2222',{empId:'SMABD1',type:'LOAN',principal:100,instalment:50,startMonth:'2026-03',reason:'r'})),/does not allow/);
 ok(e.X.hrPayRun(U('SEN','3333')));ok(e.X.hrLoanDecide(U('SEN','3333',{loanId:'LN0001',decision:'approve'})));bad(e.X.hrPayCalculate(U('SEN','3333')),/does not allow/);
 bad(e.X.hrPayConfig({userId:'NOP',pin:'4444'}),/does not allow/);bad(e.X.hrPayRun(U('NOP','4444')),/does not allow/);bad(e.X.hrPayslip(U('NOP','4444',{empId:'SMABD1'})),/does not allow/);bad(e.X.hrPayExport(U('NOP','4444')),/does not allow/);
 bad(e.X.hrPayCalculate({pin:'1234',month:M}),/Incorrect admin PIN/);
 const H=e.books[e.props.HR_SHEET_ID];assert.ok(H.sheets['HR_Audit'].d.some(r=>r[1]==='PAY_CALC'&&/Hema/.test(r[2])),'actions are audited with the user\'s name');});
T('Excel export: register, bank sheet, exceptions and payments agree with the payroll',()=>{
 const e=setup();toFrozen(e);ok(e.X.hrPayPaymentSave(Object.assign({},AD,{month:M,empId:'SMABD2',amount:1000,date:'2026-04-05',mode:'BANK',ref:'X1'})));
 const x=ok(e.X.hrPayExport(Object.assign({},AD,{month:M})));assert.strictEqual(x.status,'FROZEN');assert.strictEqual(x.register.length,4);assert.strictEqual(x.register[0].length,16);
 const tot=x.register.slice(1).reduce((s,r)=>s+r[9],0);near(tot,run(e).run.net,0.02);
 const b=x.bank.filter(r=>r[0]==='SMABD1')[0];assert.strictEqual(b[3],'001234567890','the bank sheet carries the full account number');assert.strictEqual(x.payments.length,2);assert.ok(x.exceptions.length>1);
 const s2=x.register.filter(r=>r[0]==='SMABD2')[0];assert.strictEqual(s2[12],1000);near(s2[13],s2[9]-1000,0.01);
 bad(e.X.hrPayExport(Object.assign({},AD,{month:'2026-3'})),/Month must/);
 ok(e.X.hrSaveRole(Object.assign({},AD,{role:{code:'PAYVIEW',name:'Payroll viewer',permissions:'payroll.view'}})));ok(e.X.hrSaveUser(Object.assign({},AD,{user:{userId:'PV',name:'Pia',roleCode:'PAYVIEW',pin:'5555'}})));
 const pv=ok(e.X.hrPayExport({userId:'PV',pin:'5555',month:M}));assert.strictEqual(pv.bank,null,'no bank sheet without the bank permission');assert.ok(!JSON.stringify(pv).includes('001234567890'),'account numbers never reach this user');});
T('a month with nobody to pay, a bad month, a month in the future',()=>{
 const e=setup();bad(e.X.hrPayRun(Object.assign({},AD,{month:'2026-13'})),/Month must/);bad(flow(e,'verify'),/Nothing calculated/);
 const f=ok(e.X.hrPayRun(Object.assign({},AD,{month:'2025-01'})));assert.strictEqual(f.run,null);ok(e.X.hrPayCalculate(Object.assign({},AD,{month:'2025-01'})));{const l=ok(e.X.hrPayRun(Object.assign({},AD,{month:'2025-01'}))).lines;assert.ok(!l.some(x=>x.empId==='SMABD1'),'joined in March 2026 - not in January 2025');assert.ok(l.every(x=>codes(x).includes('NO_DOJ')),'people without a joining date are flagged');}
 const ee=setup();ok(ee.X.hrPayCalculate(Object.assign({},AD,{month:'2026-04'})));assert.ok(codes(ok(ee.X.hrPayRun(Object.assign({},AD,{month:'2026-04'}))).lines.filter(l=>l.empId==='SMABD1')[0]).includes('MONTH_OPEN'),'a running month is flagged');});
T('pending leave blocks the month; resigning mid-month and mid-month revision are flagged, not guessed',()=>{
 const e=setup();
 ok(e.X.hrLeaveSave(Object.assign({},AD,{empId:'SMABD2',code:'CL',from:'2026-03-24',to:'2026-03-24',reason:'family'})));calc(e);
 const b=line(e,'SMABD2');assert.ok(codes(b).includes('PENDING_LEAVE'));assert.ok(b.exceptions.filter(x=>x.code==='PENDING_LEAVE')[0].sev==='CRITICAL');
 const s=ok(e.X.hrSaveSalary(Object.assign({},AD,{empId:'SMABD2',effectiveFrom:'2026-03-16',reason:'hike',lines:[{comp:'BASIC',amount:24000},{comp:'HRA',amount:6000}]})));ok(e.X.hrSalaryDecide(Object.assign({},AD,{assignId:s.assignId,decision:'approve'})));
 calc(e);const c=line(e,'SMABD2');assert.ok(codes(c).includes('REVISED_IN_MONTH'));near(c.gross,30000,0.02,'structure at month end is used');
 const dd=e.books[e.props.HR_SHEET_ID];assert.ok(dd.sheets['HR_PayLines']);});

// ───── Phase 4: approved incentive results flow into payroll ─────
const full=(e,id,m)=>{const x=ok(e.X.hrPayLine(Object.assign({},AD,{month:m||M,empId:id}))).line;return Object.assign({},x,x.data);};
const seedInc=(e,rows)=>{ // rows: [key,emp,period,amount,status]
 ok(e.X.setupIncentiveSheets());const rs=e.sales.sheets['Incentive_Results'],po=e.sales.sheets['Incentive_Payouts']||null;
 rows.forEach(r=>rs.d.push([r[0],'INC001',1,r[1],'MONTHLY',r[2],'SALES','{}',r[3],'x',r[4],'','t']));
 return rs;};
const approvedRow=(e,key,emp,per,amt)=>{ // approved amount recorded like the incentive workflow does
 if(!e.sales.sheets['Incentive_Payouts']){ok(e.X.incWfList('0000','',''));}
 e.sales.sheets['Incentive_Payouts'].d.push([key,'INC001',emp,per,amt,'Admin','2026-03-30','','','','','']);};
T('Phase 4: approved incentive is added to the pay; not-yet-approved, held, future-period and zero results are left out',()=>{
 const e=setup();seedInc(e,[['K1','SMABD1','2026-03',4000,'APPROVED'],['K2','SMABD1','2026-02',1500,'PAYABLE'],['K3','SMABD1','2026-03',999,'SUBMITTED'],['K4','SMABD1','2026-03',777,'HELD'],['K5','SMABD1','2026-04',555,'APPROVED'],['K6','SMABD2','2026-03',0,'APPROVED']]);
 approvedRow(e,'K1','SMABD1','2026-03',4000);approvedRow(e,'K2','SMABD1','2026-02',1500);approvedRow(e,'K5','SMABD1','2026-04',555);approvedRow(e,'K6','SMABD2','2026-03',0);
 calc(e);const l=full(e,'SMABD1');assert.deepStrictEqual(l.incentives.map(x=>x.key).sort(),['K1','K2']);
 const inc=l.lines.filter(x=>x.source==='INCENTIVE_ENGINE')[0];assert.strictEqual(inc.amount,5500);assert.strictEqual(inc.flag,'');
 assert.ok(codes(l).includes('INCENTIVE_INCLUDED'));near(l.gross,l.totals.fixedEarned+5500,0.02);
 const ajay=full(e,'SMABD2');assert.deepStrictEqual(ajay.incentives,[]);assert.ok(!codes(ajay).includes('INCENTIVE_INCLUDED'));});
T('Phase 4: a person whose structure has no incentive line still gets an Incentive line; SEPARATE mode adds nothing',()=>{
 const e=setup();seedInc(e,[['K1','SMABD2','2026-03',3000,'APPROVED']]);approvedRow(e,'K1','SMABD2','2026-03',3000);
 calc(e);let l=full(e,'SMABD2');const x=l.lines.filter(y=>y.comp==='INCENTIVE')[0];assert.strictEqual(x.amount,3000);assert.strictEqual(x.source,'INCENTIVE_ENGINE');near(l.gross,26000+3000,0.02);
 ok(e.X.hrPaySetting(Object.assign({},AD,{key:'PAY_INCENTIVE_MODE',value:'SEPARATE'})));calc(e);l=full(e,'SMABD2');assert.deepStrictEqual(l.incentives,[]);near(l.gross,26000,0.02);
 bad(e.X.hrPaySetting(Object.assign({},AD,{key:'PAY_INCENTIVE_MODE',value:'MAYBE'})),/PAYROLL or SEPARATE/);
 bad(e.X.hrPaySetting(Object.assign({},AD,{key:'PAY_INCENTIVE_STATUSES',value:'SUBMITTED'})),/APPROVED, PAYABLE/);
 ok(e.X.hrPaySetting(Object.assign({},AD,{key:'PAY_INCENTIVE_MODE',value:'PAYROLL'})));ok(e.X.hrPaySetting(Object.assign({},AD,{key:'PAY_INCENTIVE_STATUSES',value:'PAYABLE'})));calc(e);assert.deepStrictEqual(full(e,'SMABD2').incentives,[],'APPROVED is not taken when only PAYABLE is allowed');});
const toFrozenInc=e=>{calc(e);ok(flow(e,'verify',{override:'t'}));ok(flow(e,'submit'));ok(flow(e,'approve'));return ok(flow(e,'freeze',{override:'t'}));};
T('Phase 4: freeze links the result; nothing is counted twice - not in another month, not in the incentive screens',()=>{
 const e=setup();seedInc(e,[['K1','SMABD1','2026-03',4000,'APPROVED']]);approvedRow(e,'K1','SMABD1','2026-03',4000);
 toFrozenInc(e);const links=e.X.hrPayIncentLinksAll_();assert.strictEqual(links.K1.month,'2026-03');assert.strictEqual(links.K1.status,'TAKEN');
 const a=ok(e.X.hrPayCalculate(Object.assign({},AD,{month:'2026-04'})));const l4=full(e,'SMABD1','2026-04');assert.deepStrictEqual(l4.incentives,[],'already taken in March');
 const w=e.X.incWfAct('0000','Boss','hold',['K1'],{reason:'x'});assert.strictEqual(w.results[0].ok,false);assert.match(w.results[0].error,/Already included in payroll 2026-03/);
 bad(e.X.incAdjust('0000','Boss','K1',100,'late'),/Already included in payroll 2026-03/);
 assert.strictEqual(e.sales.sheets['Incentive_Results'].d[1][10],'APPROVED','still approved until the salary is paid');});
T('Phase 4: freeze refuses when an incentive changed after the calculation; recalculating fixes it',()=>{
 const e=setup();seedInc(e,[['K1','SMABD1','2026-03',4000,'APPROVED']]);approvedRow(e,'K1','SMABD1','2026-03',4000);
 calc(e);ok(flow(e,'verify',{override:'t'}));ok(flow(e,'submit'));ok(flow(e,'approve'));
 e.sales.sheets['Incentive_Results'].d[1][10]='HELD';
 bad(flow(e,'freeze',{override:'t'}),/no longer approved \(HELD\)/);
 e.sales.sheets['Incentive_Results'].d[1][10]='APPROVED';e.sales.sheets['Incentive_Adjustments']=e.sales.sheets['Incentive_Adjustments']||e.sales.mk('Incentive_Adjustments');
 e.sales.sheets['Incentive_Adjustments'].d.push(['ADJ1','K1','INC001','SMABD1','2026-03',-500,'ADJUSTMENT','r','x','']);
 bad(flow(e,'freeze',{override:'t'}),/changed from 4000 to 3500/);
 assert.strictEqual(Object.keys(e.X.hrPayIncentLinksAll_()).length,0,'nothing was linked by the refused freezes');
 calc(e);ok(flow(e,'verify',{override:'t'}));ok(flow(e,'submit'));ok(flow(e,'approve'));ok(flow(e,'freeze',{override:'t'}));
 near(full(e,'SMABD1').incentives[0].amount,3500,0.001);});
T('Phase 4: incentive becomes PAID in the incentive module only when the salary is fully paid; part payment changes nothing there',()=>{
 const e=setup();seedInc(e,[['K1','SMABD1','2026-03',4000,'APPROVED'],['K2','SMABD1','2026-02',1500,'PAYABLE']]);approvedRow(e,'K1','SMABD1','2026-03',4000);approvedRow(e,'K2','SMABD1','2026-02',1500);
 toFrozenInc(e);const net=ok(e.X.hrPayLine(Object.assign({},AD,{month:M,empId:'SMABD1'}))).line.net;
 ok(e.X.hrPayPaymentSave(Object.assign({},AD,{month:M,empId:'SMABD1',amount:1000,date:'2026-04-05',mode:'BANK',ref:'P1'})));
 assert.strictEqual(e.sales.sheets['Incentive_Results'].d[1][10],'APPROVED');assert.strictEqual(e.X.hrPayIncentLinksAll_().K1.status,'TAKEN');
 const r=ok(e.X.hrPayPaymentSave(Object.assign({},AD,{month:M,empId:'SMABD1',amount:Math.round((net-1000)*100)/100,date:'2026-04-06',mode:'BANK',ref:'P2'})));near(r.balance,0,0.005);
 assert.strictEqual(e.sales.sheets['Incentive_Results'].d[1][10],'PAID');assert.strictEqual(e.sales.sheets['Incentive_Results'].d[2][10],'PAID');
 const po=e.sales.sheets['Incentive_Payouts'].d;assert.strictEqual(po[1][8],'PAYROLL 2026-03 P2');assert.strictEqual(po[1][9],4000);assert.strictEqual(po[2][9],1500);assert.strictEqual(po[1][10],'Admin');
 assert.strictEqual(e.X.hrPayIncentLinksAll_().K1.status,'PAID');
 const wf=e.sales.sheets['Incentive_Workflow'].d.filter(x=>x[1]==='K1'&&x[6]==='PAID');assert.strictEqual(wf.length,1);assert.match(wf[0][8],/through payroll/);
 const again=ok(e.X.hrPayCalculate(Object.assign({},AD,{month:'2026-04'})));assert.deepStrictEqual(full(e,'SMABD1','2026-04').incentives,[]);});
T('Phase 4: reopening an unpaid month releases the incentive again; a month with payments cannot be reopened',()=>{
 const e=setup();seedInc(e,[['K1','SMABD1','2026-03',4000,'APPROVED']]);approvedRow(e,'K1','SMABD1','2026-03',4000);
 toFrozenInc(e);assert.strictEqual(e.X.hrPayIncentLinksAll_().K1.status,'TAKEN');
 ok(flow(e,'reopen',{note:'fix'}));assert.strictEqual(Object.keys(e.X.hrPayIncentLinksAll_()).length,0,'link voided');
 calc(e);assert.strictEqual(full(e,'SMABD1').incentives.length,1,'taken again in the recalculated month');});
T('Phase 4: payslip lists each incentive; Excel register shows the included incentive; old sheets get the new tab and settings on first use',()=>{
 const e=setup();seedInc(e,[['K1','SMABD1','2026-03',4000,'APPROVED']]);approvedRow(e,'K1','SMABD1','2026-03',4000);toFrozenInc(e);
 const s=ok(e.X.hrPayslip(Object.assign({},AD,{month:M,empId:'SMABD1'})));assert.strictEqual(s.incentives.length,1);assert.match(s.incentives[0].name,/Incentive INC001 \(2026-03\)/);assert.strictEqual(s.incentives[0].amount,4000);assert.strictEqual(s.incentives[0].pending,false);
 const x=ok(e.X.hrPayExport(Object.assign({},AD,{month:M})));assert.strictEqual(x.register[0][14],'Incentive included');assert.strictEqual(x.register.filter(r=>r[0]==='SMABD1')[0][14],4000);
 const hr=e.books[e.props.HR_SHEET_ID];assert.ok(hr.sheets['HR_PayIncent']);
 // a sheet that finished the first payroll step earlier (no PAY_INIT2, no link tab) is upgraded on first use
 const e2=setup();const h2=e2.books[e2.props.HR_SHEET_ID];delete h2.sheets['HR_PayIncent'];h2.sheets['HR_Settings'].d=h2.sheets['HR_Settings'].d.filter(r=>r[0]!=='PAY_INIT2'&&r[0]!=='PAY_INCENTIVE_MODE'&&r[0]!=='PAY_INCENTIVE_STATUSES');
 const cfg=ok(e2.X.hrPayConfig(AD));assert.strictEqual(cfg.settings.incMode,'PAYROLL');assert.strictEqual(cfg.settings.incStatuses,'APPROVED,PAYABLE');assert.ok(h2.sheets['HR_PayIncent']);});

console.log('\n'+n+' tests passed');
