// Offline tests for HrAttendance.gs: pure rules + glue against in-memory sales sheet and a separate HR sheet. Clock fixed to Fri 20-Mar-2026 11:30 IST.
const assert=require('assert');
const {mkEnv}=require('./hr_env.js');
let n=0;const T=(name,f)=>{f();n++;console.log('PASS',name);};
const ok=r=>{assert.strictEqual(r.ok,true,JSON.stringify(r));return r;},bad=(r,re)=>{assert.strictEqual(r.ok,false,JSON.stringify(r));assert.match(r.error,re);return r;};
const AD={pin:'0000'};
const e0=mkEnv({now:'2026-03-20T06:00:00Z'}),A=e0.X.AttCore;

// ───── pure rules ─────
T('weekly off: Sunday, several days, names, nth weekday, bad input',()=>{
 const w=t=>A.parseWeeklyOff(t);
 assert.deepStrictEqual(JSON.parse(JSON.stringify(w('0').rules)),[{dow:0,nth:null}]);
 assert.strictEqual(w('0,6').rules.length,2);assert.strictEqual(w('SUN').rules[0].dow,0);assert.strictEqual(w('sat,sun').rules.length,2);
 assert.strictEqual(w('').rules.length,0);
 const r=w('6:2,4;0').rules;assert.strictEqual(r.length,2);
 assert.ok(A.isWeeklyOff('2026-03-14',r),'2nd Saturday');assert.ok(!A.isWeeklyOff('2026-03-07',r),'1st Saturday works');assert.ok(A.isWeeklyOff('2026-03-28',r),'4th Saturday');assert.ok(A.isWeeklyOff('2026-03-15',r),'Sunday');
 assert.match(w('9').error,/not a day/);assert.match(w('6:7').error,/not valid/);assert.match(w('xyz').error,/not a day/);});
T('chargeable leave days skip weekly offs and holidays',()=>{
 const rules=A.parseWeeklyOff('0').rules;
 assert.deepStrictEqual(Array.from(A.chargeableDates('2026-03-13','2026-03-17',rules,{'2026-03-16':'Fest'})),['2026-03-13','2026-03-14','2026-03-17']);
 assert.strictEqual(A.chargeableDates('2026-03-15','2026-03-15',rules,{}).length,0);});
T('day status: priority holiday > weekly off > leave > visit > correction > absent; not-employed; late mark',()=>{
 const ctx={doj:'2026-03-04',endDate:'2026-03-18',today:'2026-03-20',rules:A.parseWeeklyOff('0').rules,holidays:{'2026-03-12':'Fest'},leaves:[{from:'2026-03-10',to:'2026-03-10',half:false,code:'CL',paid:true},{from:'2026-03-11',to:'2026-03-11',half:true,code:'CL',paid:true}],
  visits:{'2026-03-05':{first:'10:05:00',count:2},'2026-03-08':{first:'09:00:00',count:1},'2026-03-11':{first:'09:00:00',count:1}},corr:{'2026-03-06':{type:'PRESENT'},'2026-03-09':{type:'HALF'}},lateCutoff:'09:30'};
 const s=d=>A.dayStatus(ctx,d);
 assert.strictEqual(s('2026-03-03').code,'NA');assert.strictEqual(s('2026-03-19').code,'NA');
 assert.strictEqual(s('2026-03-05').code,'P');assert.strictEqual(s('2026-03-05').late,true);
 assert.strictEqual(s('2026-03-06').code,'PC');assert.strictEqual(s('2026-03-07').code,'A');
 assert.strictEqual(s('2026-03-08').code,'WO');assert.strictEqual(s('2026-03-08').worked,true,'worked on an off day is remembered');
 assert.strictEqual(s('2026-03-09').code,'HD');assert.strictEqual(s('2026-03-09').present,0.5);
 assert.strictEqual(s('2026-03-10').code,'L');assert.strictEqual(s('2026-03-11').code,'HL');assert.strictEqual(s('2026-03-11').present,0.5);assert.strictEqual(s('2026-03-11').leave,0.5);
 assert.strictEqual(s('2026-03-12').code,'H');
 const c2=Object.assign({},ctx,{endDate:'',today:'2026-03-14'});assert.strictEqual(A.dayStatus(c2,'2026-03-14').code,'TODAY');assert.strictEqual(A.dayStatus(c2,'2026-03-16').code,'FUT');});
T('summary: present, leave, absent, loss of pay, late-mark deduction; future days not counted',()=>{
 const ctx={doj:'',endDate:'',today:'2026-03-10',rules:A.parseWeeklyOff('0').rules,holidays:{'2026-03-04':'Fest'},leaves:[{from:'2026-03-05',to:'2026-03-05',half:false,code:'LWP',paid:false},{from:'2026-03-06',to:'2026-03-06',half:false,code:'CL',paid:true}],
  visits:{'2026-03-02':{first:'09:40:00',count:1},'2026-03-03':{first:'09:41:00',count:1},'2026-03-09':{first:'09:00:00',count:1}},corr:{},lateCutoff:'09:30'};
 const d=A.month(ctx,'2026-03-01','2026-03-31'),s=A.summarize(d,2,'2026-03-10');
 assert.strictEqual(s.present,3);assert.strictEqual(s.paidLeave,1);assert.strictEqual(s.unpaidLeave,1);assert.strictEqual(s.holidays,1);assert.strictEqual(s.weeklyOff,2);
 assert.strictEqual(s.absent,1,'only Saturday 7 March; the 10th is today, not yet absent');
 assert.strictEqual(s.lateMarks,2);assert.strictEqual(s.lateDeduction,0.5);assert.strictEqual(s.lopDays,2.5);assert.strictEqual(s.employed,s.present+s.paidLeave+s.unpaidLeave+s.holidays+s.weeklyOff+s.absent);});
T('leave balance: monthly lapses, monthly within year, yearly, next-year with cap, unlimited',()=>{
 const u={};A.addUsageDays(u,'L',['2026-01-05','2026-01-06'],false);A.addUsageDays(u,'L',['2026-02-02'],false);
 const m=A.balance({code:'L',mode:'MONTHLY',qty:2,carry:'NONE'},u,2026,2);assert.strictEqual(m.available,1,'February only: 2 - 1');
 assert.strictEqual(A.balance({code:'L',mode:'MONTHLY',qty:2,carry:'NONE'},u,2026,1).available,0);
 assert.strictEqual(A.balance({code:'L',mode:'MONTHLY',qty:2,carry:'WITHIN_YEAR'},u,2026,2).available,1,'accrued 4 - used 3');
 assert.strictEqual(A.balance({code:'L',mode:'YEARLY',qty:6,carry:'NONE'},u,2026,12).available,3);
 assert.strictEqual(A.balance({code:'L',mode:'YEARLY',qty:6,carry:'NONE'},u,2027,1).available,6,'no carry-forward: new year starts fresh');
 const c=A.balance({code:'L',mode:'YEARLY',qty:6,carry:'NEXT_YEAR',carryMax:2},u,2027,1);assert.strictEqual(c.available,8,'3 left, capped at 2 carried');
 assert.strictEqual(A.balance({code:'X',mode:'UNLIMITED'},{},2026,1).unlimited,true);});
T('validate leave: dates, policy line, half day, overlap, balance per month, only-off range',()=>{
 const rules=A.parseWeeklyOff('0').rules,types={CL:{code:'CL',name:'Casual',paid:true,halfDay:true,active:true},LWP:{code:'LWP',name:'Unpaid',paid:false,halfDay:false,active:true}};
 const env=(o)=>Object.assign({types,lines:[{code:'CL',mode:'YEARLY',qty:2,carry:'NONE'},{code:'LWP',mode:'UNLIMITED'}],usage:{},rules,holidays:{},existing:[],halfAllowed:true},o||{});
 const v=(q,o)=>A.validateLeave(Object.assign({empId:'E',code:'CL',from:'2026-03-10',to:'2026-03-11',half:false,doj:'2026-01-01'},q),env(o));
 assert.strictEqual(v({}).days,2);assert.match(v({from:'x'}).error,/valid dates/);assert.match(v({to:'2026-03-09'}).error,/before the start/);assert.match(v({from:'2025-12-30',to:'2026-01-02'}).error,/joining/);
 assert.match(v({code:'EL'}).error,/Unknown/);assert.match(v({},{lines:[{code:'LWP',mode:'UNLIMITED'}]}).error,/not part of/);
 assert.match(v({from:'2026-03-15',to:'2026-03-15'}).error,/only weekly offs/);
 assert.match(v({to:'2026-03-12'}).error,/over/,'3 days against 2');assert.strictEqual(v({code:'LWP',to:'2026-03-31'}).ok,true);
 assert.strictEqual(v({half:true,to:'2026-03-10'}).days,0.5);assert.match(v({half:true}).error,/single date/);assert.match(v({half:true,to:'2026-03-10'},{halfAllowed:false}).error,/not allowed/);assert.match(v({half:true,to:'2026-03-10',code:'LWP'}).error,/cannot be taken/);
 assert.match(v({},{existing:[{from:'2026-03-11',to:'2026-03-12',status:'PENDING_MGR'}]}).error,/overlaps/);assert.strictEqual(v({},{existing:[{from:'2026-03-11',to:'2026-03-12',status:'REJECTED'}]}).ok,true,'rejected requests do not block');
 const u={};A.addUsageDays(u,'CL',['2026-03-02'],false);assert.match(v({},{usage:u}).error,/over/);});
T('approval chain transitions',()=>{
 const d=A.decide;
 assert.strictEqual(A.initialStatus('MANAGER_THEN_HR',true),'PENDING_MGR');assert.strictEqual(A.initialStatus('MANAGER_THEN_HR',false),'PENDING_HR','no manager: HR only');assert.strictEqual(A.initialStatus('HR_ONLY',true),'PENDING_HR');
 assert.strictEqual(d('PENDING_MGR','MGR','approve','MANAGER_THEN_HR').status,'PENDING_HR');assert.strictEqual(d('PENDING_MGR','MGR','approve','MANAGER_ONLY').status,'APPROVED');
 assert.match(d('PENDING_MGR','HR','approve','MANAGER_THEN_HR').error,/reporting manager first/);assert.match(d('PENDING_HR','MGR','approve','MANAGER_THEN_HR').error,/waiting for HR/);
 assert.strictEqual(d('PENDING_HR','HR','approve','MANAGER_THEN_HR').status,'APPROVED');assert.match(d('PENDING_HR','HR','reject','MANAGER_THEN_HR','').error,/reason/);assert.strictEqual(d('PENDING_HR','HR','reject','MANAGER_THEN_HR','no').status,'REJECTED');
 assert.strictEqual(d('PENDING_MGR','ADMIN','approve','MANAGER_THEN_HR').status,'APPROVED','admin override');assert.match(d('APPROVED','HR','approve','x').error,/already/);});
T('exit date from lifecycle events; rejoin cancels',()=>{
 assert.strictEqual(A.endDateFrom([{event:'JOIN',effective:''},{event:'RESIGN',effective:'2026-04-30'}]),'2026-04-30');
 assert.strictEqual(A.endDateFrom([{event:'EXIT',effective:'2026-04-30'},{event:'REJOIN',effective:'2026-06-01'}]),'');assert.strictEqual(A.endDateFrom([]),'');});

// ───── glue ─────
function setup(){
 const e=mkEnv({now:'2026-03-20T06:00:00Z'});
 const lv=e.sales.mk('Org_Levels');e.sales.sheets['Org_Levels']=lv;lv.d.push(['Code','Name','Rank','Track','Parents','RequireParent','Active','Notes'],['ASM','Area Sales Manager',3,'SALES','','No','Yes',''],['SM','Salesman',5,'SALES','ASM','No','Yes','']);
 const en=e.sales.mk('Org_Entities');e.sales.sheets['Org_Entities']=en;
 en.d.push(['RowID','EntityID','Name','LevelCode','ParentID','LinkType','LinkID','From','To','Active'],['R1','E003','Test ASM','ASM','','','','2026-01-01','','Yes'],['R2','SMABD1','Vikas','SM','E003','SALESMAN','SMABD1','2026-01-01','','Yes'],['R3','SMABD2','Ajay','SM','E003','SALESMAN','SMABD2','2026-01-01','','Yes']);
 ['Org_Coverage','Geo_Levels','Geo_Nodes'].forEach(x=>{e.sales.sheets[x]=e.sales.mk(x);e.sales.sheets[x].d.push(['h']);});
 const sm=e.sales.mk('Master_Salesmen');e.sales.sheets['Master_Salesmen']=sm;sm.d.push(['ID'],['SMABD1','Vikas','+91 6350 573247','T1',1,'No','D001','Yes','9','','','M','A','Ahmedabad','Gujarat'],['SMABD2','Ajay','+91 74052 42683','T1',1,'No','D001','Yes','9','','','M','A','Ahmedabad','Gujarat']);
 const vl=e.sales.mk('Visit_Log');e.sales.sheets['Visit_Log']=vl;vl.d.push(['Visit ID','Date','Time','SM ID','SM Name','Party ID']);
 const V=(d,t,id)=>vl.d.push(['V'+vl.d.length,d,t,id,'x','P']);
 // SMABD1: visits on 4,5,6(x2),9,12,16 March; SMABD2: every working day 2-6 March
 V('2026-03-04','09:10:00','SMABD1');V('2026-03-05','10:05:00','SMABD1');V('2026-03-06','09:00:00','SMABD1');V('2026-03-06','13:00:00','SMABD1');V('2026-03-09','09:20:00','SMABD1');V('2026-03-12','09:25:00','SMABD1');V('2026-03-16','09:30:00','SMABD1');
 ['02','03','04','05','06'].forEach(d=>V('2026-03-'+d,'09:00:00','SMABD2'));
 e.sales.sheets['Visit_Log']=vl;
 ok(e.X.setupHrSheet());ok(e.X.hrSyncEmployees(AD));
 {const cur=e.X.hrState(AD).employees.filter(x=>x.empId==='SMABD1')[0];ok(e.X.hrSaveEmployee(Object.assign({},AD,{employee:Object.assign({},cur,{doj:'2026-03-04'})})));}
 return e;
}
const month=(e,id,m,extra)=>ok(e.X.hrAttMonth(Object.assign({},AD,{empId:id,month:m||'2026-03'},extra)));
const code=(r,d)=>r.days.filter(x=>x.date===d)[0].code;
T('first use creates the phase-2 tabs, seeds starting rules, adds permissions to existing roles; old roles are migrated',()=>{
 const e=setup(),H=e.books[e.props.HR_SHEET_ID];
 ['HR_AttPolicies','HR_LeaveTypes','HR_LeavePolicies','HR_Holidays','HR_LeaveReq','HR_AttCorr'].forEach(t=>assert.ok(H.sheets[t],t));
 // simulate a phase-1 sheet: old permissions, not yet initialised
 const roles=H.sheets['HR_Roles'];roles.d.forEach(r=>{if(r[0]==='HR')r[2]='emp.view,emp.edit';if(r[0]==='SENIOR')r[2]='emp.view,salary.view,salary.approve';});
 const st=H.sheets['HR_Settings'];st.d=st.d.filter(r=>r[0]!=='ATT_INIT');
 const c=ok(e.X.hrAttConfig(AD));
 assert.strictEqual(c.attPolicies.length,2);assert.strictEqual(c.leaveTypes.length,5);assert.strictEqual(c.leavePolicies.length,2);assert.strictEqual(c.settings.LEAVE_APPROVAL,'MANAGER_THEN_HR');
 assert.ok(roles.d.filter(r=>r[0]==='HR')[0][2].includes('leave.approve'));assert.ok(roles.d.filter(r=>r[0]==='SENIOR')[0][2].includes('att.view'));assert.ok(roles.d.filter(r=>r[0]==='SENIOR')[0][2].includes('salary.approve'),'old permissions kept');
 const before=H.sheets['HR_LeaveTypes'].d.length;ok(e.X.hrAttConfig(AD));assert.strictEqual(H.sheets['HR_LeaveTypes'].d.length,before,'does not seed twice');
 assert.strictEqual(JSON.parse(c.leavePolicies[0].lines.length?JSON.stringify(c.leavePolicies[0].lines):'[]')[0].qty,2);});
T('attendance from visit log: present, absent, weekly off, holiday, not employed, today and future',()=>{
 const e=setup();ok(e.X.hrSaveHoliday(Object.assign({},AD,{date:'2026-03-19',name:'Ugadi'})));
 const r=month(e,'SMABD1');
 ['2026-03-01','2026-03-02','2026-03-03'].forEach(d=>assert.ok(['NA','WO'].includes(code(r,d)),d));assert.strictEqual(code(r,'2026-03-03'),'NA','before joining');
 assert.deepStrictEqual(['04','05','06','07','08','09','10','11','12','13','14','15','16','17','18','19','20','21'].map(d=>code(r,'2026-03-'+d)),['P','P','P','A','WO','P','A','A','P','A','A','WO','P','A','A','H','TODAY','FUT']);
 assert.strictEqual(r.summary.present,6);assert.strictEqual(r.summary.absent,7);assert.strictEqual(r.summary.holidays,1);assert.strictEqual(r.summary.weeklyOff,2);assert.strictEqual(r.summary.employed,16);assert.strictEqual(r.summary.lopDays,7);assert.strictEqual(r.summary.payableDays,9);
 assert.strictEqual(r.policy.policyId,'ATT_DEFAULT');assert.strictEqual(r.days.filter(d=>d.date==='2026-03-04')[0].first,'09:10:00');});
T('policy versions: a late cut-off from 1 March marks late arrivals; the old version is kept',()=>{
 const e=setup(),H=e.books[e.props.HR_SHEET_ID];
 ok(e.X.hrAttConfig(AD));
 bad(e.X.hrSaveAttPolicy(Object.assign({},AD,{policyId:'ATT_DEFAULT',name:'x',source:'VISIT',weeklyOff:'0',effectiveFrom:'2026-01-01'})),/must start after/);
 bad(e.X.hrSaveAttPolicy(Object.assign({},AD,{policyId:'ATT_DEFAULT',name:'x',source:'VISIT',weeklyOff:'9',effectiveFrom:'2026-03-01'})),/not a day/);
 bad(e.X.hrSaveAttPolicy(Object.assign({},AD,{policyId:'ATT_DEFAULT',name:'x',source:'VISIT',weeklyOff:'0',lateCutoff:'9.30',effectiveFrom:'2026-03-01'})),/09:30/);
 ok(e.X.hrSaveAttPolicy(Object.assign({},AD,{policyId:'ATT_DEFAULT',name:'Field staff',source:'VISIT',weeklyOff:'0',lateCutoff:'09:30',lateMarksPerHalf:2,effectiveFrom:'2026-03-01'})));
 const rows=H.sheets['HR_AttPolicies'].d.filter(r=>r[0]==='ATT_DEFAULT');assert.strictEqual(rows.length,2);assert.strictEqual(rows[0][8],'2026-02-28');assert.strictEqual(rows[1][9],2);
 const r=month(e,'SMABD1');assert.strictEqual(r.summary.lateMarks,1,'only 5 March at 10:05 (09:30 exactly is not late)');assert.strictEqual(r.days.filter(d=>d.date==='2026-03-05')[0].late,true);
 const feb=month(e,'SMABD2','2026-02');assert.strictEqual(feb.policy.policyId,'ATT_DEFAULT');});
T('holidays and settings: save, remove, validation; weekly off 2nd/4th Saturday in a new policy',()=>{
 const e=setup();bad(e.X.hrSaveHoliday(Object.assign({},AD,{date:'2026-02-30',name:'x'})),/valid date/);bad(e.X.hrSaveHoliday(Object.assign({},AD,{date:'2026-03-10',name:''})),/name/);
 ok(e.X.hrSaveHoliday(Object.assign({},AD,{date:'2026-03-10',name:'Fest'})));assert.strictEqual(code(month(e,'SMABD2'),'2026-03-10'),'H');
 ok(e.X.hrSaveHoliday(Object.assign({},AD,{date:'2026-03-10',active:false})));assert.strictEqual(code(month(e,'SMABD2'),'2026-03-10'),'A');
 ok(e.X.hrSaveAttPolicy(Object.assign({},AD,{policyId:'ATT_DEFAULT',name:'Sun + 2nd/4th Sat',source:'VISIT',weeklyOff:'0;6:2,4',effectiveFrom:'2026-03-01'})));
 const r=month(e,'SMABD2');assert.strictEqual(code(r,'2026-03-14'),'WO');assert.strictEqual(code(r,'2026-03-07'),'A');
 bad(e.X.hrAttSetting(Object.assign({},AD,{key:'LEAVE_APPROVAL',value:'NOBODY'})),/Choose/);bad(e.X.hrAttSetting(Object.assign({},AD,{key:'CORR_MAX_DAYS_BACK',value:'-1'})),/whole days/);bad(e.X.hrAttSetting(Object.assign({},AD,{key:'DEFAULT_LEAVE_POLICY',value:'NOPE'})),/No such/);bad(e.X.hrAttSetting(Object.assign({},AD,{key:'WHATEVER',value:'1'})),/Unknown/);
 ok(e.X.hrAttSetting(Object.assign({},AD,{key:'LEAVE_APPROVAL',value:'HR_ONLY'})));assert.strictEqual(ok(e.X.hrAttConfig(AD)).settings.LEAVE_APPROVAL,'HR_ONLY');});
T('leave policy and type editing: validation and versions',()=>{
 const e=setup(),H=e.books[e.props.HR_SHEET_ID];
 bad(e.X.hrSaveLeavePolicy(Object.assign({},AD,{policyId:'P1',name:'x',effectiveFrom:'2026-01-01',lines:[{code:'ZZ',mode:'YEARLY',qty:1}]})),/Unknown leave type/);
 bad(e.X.hrSaveLeavePolicy(Object.assign({},AD,{policyId:'P1',name:'x',effectiveFrom:'2026-01-01',lines:[{code:'CL',mode:'YEARLY',qty:1},{code:'CL',mode:'YEARLY',qty:1}]})),/twice/);
 bad(e.X.hrSaveLeavePolicy(Object.assign({},AD,{policyId:'P1',name:'x',effectiveFrom:'2026-01-01',lines:[{code:'CL',mode:'YEARLY',qty:1,carry:'WITHIN_YEAR'}]})),/only for monthly/);
 bad(e.X.hrSaveLeavePolicy(Object.assign({},AD,{policyId:'P1',name:'x',effectiveFrom:'2026-01-01',lines:[{code:'CL',mode:'MONTHLY',qty:1,carry:'NEXT_YEAR'}]})),/only for yearly/);
 ok(e.X.hrSaveLeavePolicy(Object.assign({},AD,{policyId:'LV_SENIOR',name:'Senior 2027',effectiveFrom:'2027-01-01',lines:[{code:'CL',mode:'YEARLY',qty:8,carry:'NEXT_YEAR',carryMax:3},{code:'LWP',mode:'UNLIMITED'}]})));
 const rows=H.sheets['HR_LeavePolicies'].d.filter(r=>r[0]==='LV_SENIOR');assert.strictEqual(rows.length,2);assert.strictEqual(rows[0][4],'2026-12-31');
 bad(e.X.hrSaveLeaveType(Object.assign({},AD,{code:'x',name:'a'})),/Code/);ok(e.X.hrSaveLeaveType(Object.assign({},AD,{code:'COMP',name:'Comp off',paid:'Y',halfDay:'Y'})));ok(e.X.hrSaveLeaveType(Object.assign({},AD,{code:'COMP',name:'Comp off',paid:'Y',halfDay:'Y',active:false})));
 assert.strictEqual(ok(e.X.hrAttConfig(AD)).leaveTypes.filter(t=>t.code==='COMP')[0].active,false);});
T('assigning policies: salesmen to the monthly leave policy; unknown policy refused',()=>{
 const e=setup();bad(e.X.hrAssignPolicy(Object.assign({},AD,{kind:'LEAVE',policyId:'NOPE',empIds:['SMABD1']})),/No such policy/);bad(e.X.hrAssignPolicy(Object.assign({},AD,{kind:'X',policyId:'LV_FIELD',empIds:['SMABD1']})),/attendance or leave/);
 ok(e.X.hrAssignPolicy(Object.assign({},AD,{kind:'LEAVE',policyId:'LV_FIELD',empIds:['SMABD1','SMABD2']})));ok(e.X.hrAssignPolicy(Object.assign({},AD,{kind:'ATT',policyId:'ATT_OFFICE',empIds:['E003']})));
 const m=month(e,'SMABD1');assert.strictEqual(m.balances.policy.policyId,'LV_FIELD');const b=m.balances.rows.filter(x=>x.code==='LEAVE')[0];assert.strictEqual(b.available,2);assert.strictEqual(b.entitled,2);
 assert.strictEqual(m.balances.rows.filter(x=>x.code==='LWP')[0].unlimited,true);assert.strictEqual(month(e,'E003').policy.policyId,'ATT_OFFICE');
 assert.strictEqual(JSON.stringify(m).includes('Infinity'),false);});
function withManager(e){ok(e.X.orgSetAccess('0000','Admin','E003','4321'));}
T('leave: salesman 2 a month, manager then HR approval, balance, overlap, half day, unpaid leave',()=>{
 const e=setup();ok(e.X.hrAssignPolicy(Object.assign({},AD,{kind:'LEAVE',policyId:'LV_FIELD',empIds:['SMABD1','SMABD2']})));withManager(e);
 bad(e.X.hrLeaveSave(Object.assign({},AD,{empId:'SMABD1',code:'LEAVE',from:'2026-03-10',to:'2026-03-11'})),/reason/);
 const r=ok(e.X.hrLeaveSave(Object.assign({},AD,{empId:'SMABD1',code:'LEAVE',from:'2026-03-10',to:'2026-03-11',reason:'family'})));assert.strictEqual(r.status,'PENDING_MGR');assert.strictEqual(r.days,2);
 // pending leave already uses the balance
 bad(e.X.hrLeaveSave(Object.assign({},AD,{empId:'SMABD1',code:'LEAVE',from:'2026-03-17',to:'2026-03-17',reason:'x'})),/over/);
 bad(e.X.hrLeaveSave(Object.assign({},AD,{empId:'SMABD1',code:'LWP',from:'2026-03-11',to:'2026-03-12',reason:'x'})),/overlaps/);
 // pending leave is not yet shown as leave in the attendance
 assert.strictEqual(code(month(e,'SMABD1'),'2026-03-10'),'A');
 // wrong stage / wrong person
 bad(e.X.mgrAttDecide('E003','9999','LEAVE',r.reqId,'approve',''),/Incorrect/);
 const hrFirst=e.X.hrLeaveDecide(Object.assign({},AD,{id:r.reqId,decision:'approve'}));// admin override finalises
 ok(hrFirst);assert.strictEqual(hrFirst.status,'APPROVED');
 const m=month(e,'SMABD1');assert.strictEqual(code(m,'2026-03-10'),'L');assert.strictEqual(code(m,'2026-03-11'),'L');assert.strictEqual(m.summary.paidLeave,2);
 const b=m.balances.rows.filter(x=>x.code==='LEAVE')[0];assert.strictEqual(b.used,2);assert.strictEqual(b.available,0);
 // unpaid leave counts as loss of pay
 const u=ok(e.X.hrLeaveSave(Object.assign({},AD,{empId:'SMABD1',code:'LWP',from:'2026-03-13',to:'2026-03-14',reason:'personal',approveNow:true})));assert.strictEqual(u.status,'APPROVED');
 const m2=month(e,'SMABD1');assert.strictEqual(code(m2,'2026-03-13'),'L');assert.strictEqual(m2.summary.unpaidLeave,2);assert.ok(m2.summary.lopDays>=2);
 // next month: monthly leave resets (no carry-forward)
 const apr=ok(e.X.hrLeaveSave(Object.assign({},AD,{empId:'SMABD1',code:'LEAVE',from:'2026-04-06',to:'2026-04-07',reason:'x'})));assert.strictEqual(apr.days,2);
 assert.strictEqual(month(e,'SMABD1','2026-04').balances.rows.filter(x=>x.code==='LEAVE')[0].available,0,'April used 2 of its own 2');});
T('leave: manager stage by the manager, HR stage by an HR user, nobody approves their own, rejection needs a reason',()=>{
 const e=setup();ok(e.X.hrAssignPolicy(Object.assign({},AD,{kind:'LEAVE',policyId:'LV_FIELD',empIds:['SMABD1','SMABD2']})));withManager(e);
 ok(e.X.hrSaveUser(Object.assign({},AD,{user:{userId:'HRU',name:'Hr User',roleCode:'HR',pin:'5555',empId:'SMABD1'}})));
 const r=ok(e.X.hrLeaveSave(Object.assign({},AD,{empId:'SMABD1',code:'LEAVE',from:'2026-03-10',to:'2026-03-10',reason:'x'})));
 bad(e.X.hrLeaveDecide({userId:'HRU',pin:'5555',id:r.reqId,decision:'approve'}),/own/);
 ok(e.X.hrSaveUser(Object.assign({},AD,{user:{userId:'HRU',name:'Hr User',roleCode:'HR',pin:'5555',empId:''}})));
 bad(e.X.hrLeaveDecide({userId:'HRU',pin:'5555',id:r.reqId,decision:'approve'}),/reporting manager first/);
 bad(e.X.mgrAttDecide('E003','4321','LEAVE',r.reqId,'reject',''),/reason/);
 const s1=ok(e.X.mgrAttDecide('E003','4321','LEAVE',r.reqId,'approve','ok'));assert.strictEqual(s1.status,'PENDING_HR');
 bad(e.X.mgrAttDecide('E003','4321','LEAVE',r.reqId,'approve','ok'),/waiting for HR|already/);
 const s2=ok(e.X.hrLeaveDecide({userId:'HRU',pin:'5555',id:r.reqId,decision:'approve'}));assert.strictEqual(s2.status,'APPROVED');
 const row=e.books[e.props.HR_SHEET_ID].sheets['HR_LeaveReq'].d.filter(x=>x[0]===r.reqId)[0];assert.ok(String(row[11]).includes('E003'),'manager recorded');assert.strictEqual(row[14],'Hr User');
 // a second request: reject by manager
 const r2=ok(e.X.hrLeaveSave(Object.assign({},AD,{empId:'SMABD2',code:'LWP',from:'2026-03-17',to:'2026-03-17',reason:'x'})));const rj=ok(e.X.mgrAttDecide('E003','4321','LEAVE',r2.reqId,'reject','busy week'));assert.strictEqual(rj.status,'REJECTED');
 assert.strictEqual(code(month(e,'SMABD2'),'2026-03-17'),'A');
 // cancelling an approved leave needs a reason and gives the day back
 bad(e.X.hrLeaveCancel(Object.assign({},AD,{id:r.reqId})),/reason/);ok(e.X.hrLeaveCancel(Object.assign({},AD,{id:r.reqId,note:'plans changed'})));
 const m=month(e,'SMABD1');assert.strictEqual(code(m,'2026-03-10'),'A');assert.strictEqual(m.balances.rows.filter(x=>x.code==='LEAVE')[0].available,2);
 bad(e.X.hrLeaveCancel(Object.assign({},AD,{id:r.reqId,note:'again'})),/already/);});
T('senior staff: casual 6, sick 6, earned 9 a year; no carry-forward into next year',()=>{
 const e=setup();
 bad(e.X.hrLeaveSave(Object.assign({},AD,{empId:'E003',code:'CL',from:'2026-03-02',to:'2026-03-09',reason:'x'})),/over/);// 7 working days vs 6
 const a=ok(e.X.hrLeaveSave(Object.assign({},AD,{empId:'E003',code:'CL',from:'2026-03-02',to:'2026-03-07',reason:'trip',approveNow:true})));assert.strictEqual(a.days,6);
 bad(e.X.hrLeaveSave(Object.assign({},AD,{empId:'E003',code:'CL',from:'2026-03-23',to:'2026-03-23',reason:'x'})),/over/);
 ok(e.X.hrLeaveSave(Object.assign({},AD,{empId:'E003',code:'SL',from:'2026-03-23',to:'2026-03-24',reason:'ill',approveNow:true})));ok(e.X.hrLeaveSave(Object.assign({},AD,{empId:'E003',code:'EL',from:'2026-05-04',to:'2026-05-12',reason:'holiday',approveNow:true})));
 const bal=(y,m)=>{const r=month(e,'E003',y+'-'+m).balances.rows,o={};r.forEach(x=>o[x.code]=x.available);return o;};
 const b=bal('2026','03');assert.strictEqual(b.CL,0);assert.strictEqual(b.SL,4);assert.strictEqual(b.EL,1,'4-12 May is 8 chargeable days (Sunday 10 May is free), 9 - 8 = 1 left');
 const nx=bal('2027','01');assert.strictEqual(nx.CL,6);assert.strictEqual(nx.SL,6);assert.strictEqual(nx.EL,9);});
T('half-day leave: refused until the attendance policy and the leave type allow it',()=>{
 const e=setup();
 bad(e.X.hrLeaveSave(Object.assign({},AD,{empId:'E003',code:'CL',from:'2026-03-10',to:'2026-03-10',half:true,reason:'x'})),/not allowed/);
 ok(e.X.hrSaveAttPolicy(Object.assign({},AD,{policyId:'ATT_DEFAULT',name:'f',source:'VISIT',weeklyOff:'0',halfDay:'Y',effectiveFrom:'2026-03-01'})));
 bad(e.X.hrLeaveSave(Object.assign({},AD,{empId:'E003',code:'CL',from:'2026-03-10',to:'2026-03-10',half:true,reason:'x'})),/cannot be taken/);
 ok(e.X.hrSaveLeaveType(Object.assign({},AD,{code:'CL',name:'Casual leave',paid:'Y',halfDay:'Y'})));
 const r=ok(e.X.hrLeaveSave(Object.assign({},AD,{empId:'E003',code:'CL',from:'2026-03-10',to:'2026-03-10',half:true,reason:'x',approveNow:true})));assert.strictEqual(r.days,0.5);
 const m=month(e,'E003');assert.strictEqual(code(m,'2026-03-10'),'HL');assert.strictEqual(m.balances.rows.filter(x=>x.code==='CL')[0].available,5.5);});
T('corrections: ask, manager then HR approve, original kept; only absent days; time limit; no duplicates',()=>{
 const e=setup();withManager(e);
 bad(e.X.hrCorrSave(Object.assign({},AD,{empId:'SMABD1',date:'2026-03-12',type:'PRESENT',reason:'x'})),/already "Present"/);
 bad(e.X.hrCorrSave(Object.assign({},AD,{empId:'SMABD1',date:'2026-03-15',type:'PRESENT',reason:'x'})),/Weekly off/);
 bad(e.X.hrCorrSave(Object.assign({},AD,{empId:'SMABD1',date:'2026-03-20',type:'PRESENT',reason:'x'})),/No visit yet/);
 bad(e.X.hrCorrSave(Object.assign({},AD,{empId:'SMABD1',date:'2026-03-25',type:'PRESENT',reason:'x'})),/future/);
 bad(e.X.hrCorrSave(Object.assign({},AD,{empId:'SMABD1',date:'2026-03-02',type:'PRESENT',reason:'x'})),/Not employed/);
 bad(e.X.hrCorrSave(Object.assign({},AD,{empId:'SMABD2',date:'2026-01-20',type:'PRESENT',reason:'x'})),/days back/);
 bad(e.X.hrCorrSave(Object.assign({},AD,{empId:'SMABD1',date:'2026-03-13',type:'PRESENT',reason:''})),/reason/);
 const c=ok(e.X.hrCorrSave(Object.assign({},AD,{empId:'SMABD1',date:'2026-03-13',type:'PRESENT',reason:'worked, phone dead'})));
 bad(e.X.hrCorrSave(Object.assign({},AD,{empId:'SMABD1',date:'2026-03-13',type:'HALF',reason:'again'})),/already has a correction/);
 assert.strictEqual(code(month(e,'SMABD1'),'2026-03-13'),'A','not counted until approved');
 ok(e.X.mgrAttDecide('E003','4321','CORR',c.ids[0],'approve','seen him'));ok(e.X.hrLeaveDecide(Object.assign({},AD,{kind:'CORR',id:c.ids[0],decision:'approve'})));
 const m=month(e,'SMABD1');assert.strictEqual(code(m,'2026-03-13'),'PC');assert.strictEqual(m.summary.present,7);
 const row=e.books[e.props.HR_SHEET_ID].sheets['HR_AttCorr'].d.filter(x=>x[0]===c.ids[0])[0];assert.deepStrictEqual(JSON.parse(row[5]),{was:'A',visits:0},'original status kept');
 // the real visit data is untouched
 assert.strictEqual(e.sales.sheets['Visit_Log'].d.filter(r=>r[3]==='SMABD1'&&r[1]==='2026-03-13').length,0);
 // half-day correction
 const h=ok(e.X.hrCorrSave(Object.assign({},AD,{empId:'SMABD1',date:'2026-03-14',type:'HALF',reason:'left early',approveNow:true})));assert.strictEqual(code(month(e,'SMABD1'),'2026-03-14'),'HD');assert.ok(h.ids.length===1);
 // rejected corrections do not count and may be asked again
 const c2=ok(e.X.hrCorrSave(Object.assign({},AD,{empId:'SMABD1',date:'2026-03-17',type:'PRESENT',reason:'x'})));ok(e.X.mgrAttDecide('E003','4321','CORR',c2.ids[0],'reject','no proof'));
 ok(e.X.hrCorrSave(Object.assign({},AD,{empId:'SMABD1',date:'2026-03-17',type:'PRESENT',reason:'proof attached'})));});
T('office staff (manual attendance): HR marks many days in one go; visit log ignored',()=>{
 const e=setup();ok(e.X.hrAssignPolicy(Object.assign({},AD,{kind:'ATT',policyId:'ATT_OFFICE',empIds:['E003']})));
 assert.strictEqual(month(e,'E003').summary.present,0);
 const r=ok(e.X.hrCorrSave(Object.assign({},AD,{empId:'E003',dates:['2026-03-02','2026-03-03','2026-03-04','2026-03-05','2026-03-06'],type:'PRESENT',reason:'office attendance register',approveNow:true})));assert.strictEqual(r.ids.length,5);
 const m=month(e,'E003');assert.strictEqual(m.summary.present,5);assert.strictEqual(code(m,'2026-03-05'),'PC');
 bad(e.X.hrCorrSave(Object.assign({},AD,{empId:'E003',dates:['2026-03-09','2026-03-09'],type:'PRESENT',reason:'x',approveNow:true})),/twice/);
 ok(e.X.hrCorrSave(Object.assign({},AD,{empId:'E003',dates:['2026-03-09','2026-03-10'],type:'PRESENT',reason:'x'})));// without approveNow it is only a request
 });
T('marking a whole range skips days that are not absent (weekly off, holiday, future)',()=>{
 const e=setup();ok(e.X.hrAssignPolicy(Object.assign({},AD,{kind:'ATT',policyId:'ATT_OFFICE',empIds:['E003']})));ok(e.X.hrSaveHoliday(Object.assign({},AD,{date:'2026-03-04',name:'Fest'})));
 const days=[];for(let d=1;d<=31;d++)days.push('2026-03-'+(d<10?'0':'')+d);
 const r=ok(e.X.hrCorrSave(Object.assign({},AD,{empId:'E003',dates:days,type:'PRESENT',reason:'office register',approveNow:true,skipOthers:true})));
 assert.strictEqual(r.ids.length,15,'working days 2-20 minus holiday, minus 3 Sundays (the 20th is today = no visit yet, skipped)');assert.ok(r.skipped>0);
 assert.strictEqual(month(e,'E003').summary.absent,0);bad(e.X.hrCorrSave(Object.assign({},AD,{empId:'E003',dates:days,type:'PRESENT',reason:'again',approveNow:true,skipOthers:true})),/nothing to correct/);});
T('manager only sees and decides for his own direct reports; list shows team status',()=>{
 const e=setup();withManager(e);ok(e.X.hrAssignPolicy(Object.assign({},AD,{kind:'LEAVE',policyId:'LV_FIELD',empIds:['SMABD1']})));
 const l=ok(e.X.hrLeaveSave(Object.assign({},AD,{empId:'SMABD1',code:'LEAVE',from:'2026-03-10',to:'2026-03-10',reason:'x'})));
 const ml=ok(e.X.mgrAttList('E003','4321','2026-03'));assert.strictEqual(ml.team.length,2);assert.strictEqual(ml.pendingLeave.length,1);assert.strictEqual(ml.pendingLeave[0].name,'Vikas');assert.strictEqual(ml.team.filter(t=>t.empId==='SMABD1')[0].summary.present,6);
 bad(e.X.mgrAttList('E003','0000','2026-03'),/Incorrect/);
 // the manager has no authority over someone outside his team
 ok(e.X.hrSaveEmployee(Object.assign({},AD,{employee:{empId:'OUT1',name:'Outsider',designation:'Clerk',department:'Accounts',doj:'2026-01-01'}})));
 const o=ok(e.X.hrLeaveSave(Object.assign({},AD,{empId:'OUT1',code:'CL',from:'2026-03-10',to:'2026-03-10',reason:'x'})));assert.strictEqual(o.status,'PENDING_HR','no manager - goes to HR');
 bad(e.X.mgrAttDecide('E003','4321','LEAVE',o.reqId,'approve',''),/does not report|waiting for HR/);});
T('role permissions: Senior can look but not change; HR user without leave.approve cannot approve',()=>{
 const e=setup();withManager(e);ok(e.X.hrSaveUser(Object.assign({},AD,{user:{userId:'SEN',name:'Senior',roleCode:'SENIOR',pin:'1111'}})));const S={userId:'SEN',pin:'1111'};
 ok(e.X.hrAttConfig(S));ok(e.X.hrAttMonth(Object.assign({},S,{empId:'SMABD1',month:'2026-03'})));ok(e.X.hrAttSummary(Object.assign({},S,{month:'2026-03'})));
 bad(e.X.hrLeaveSave(Object.assign({},S,{empId:'SMABD1',code:'LWP',from:'2026-03-10',to:'2026-03-10',reason:'x'})),/leave.apply/);bad(e.X.hrSaveHoliday(Object.assign({},S,{date:'2026-03-10',name:'x'})),/att.edit/);
 bad(e.X.hrSaveAttPolicy(Object.assign({},S,{policyId:'ZZ',name:'x',source:'VISIT',weeklyOff:'0'})),/att.edit/);bad(e.X.hrLeaveDecide(Object.assign({},S,{id:'LV0001',decision:'approve'})),/leave.approve/);
 bad(e.X.hrAttConfig({userId:'SEN',pin:'0'}),/Incorrect/);});
T('team summary lists active employees with counts and pending items',()=>{
 const e=setup();const r=ok(e.X.hrAttSummary(Object.assign({},AD,{month:'2026-03'})));assert.strictEqual(r.rows.length,3);
 const s1=r.rows.filter(x=>x.empId==='SMABD1')[0],s2=r.rows.filter(x=>x.empId==='SMABD2')[0];assert.strictEqual(s1.summary.present,6);assert.strictEqual(s2.summary.present,5);assert.strictEqual(s1.pending,0);
 bad(e.X.hrAttSummary(Object.assign({},AD,{month:'March'})),/Month/);});
T('audit trail records phase-2 changes; nothing in the sales sheet is modified',()=>{
 const e=setup(),H=e.books[e.props.HR_SHEET_ID];const before=JSON.stringify(e.sales.sheets['Visit_Log'].d),sm=JSON.stringify(e.sales.sheets['Master_Salesmen'].d);
 ok(e.X.hrSaveHoliday(Object.assign({},AD,{date:'2026-03-10',name:'Fest'})));ok(e.X.hrLeaveSave(Object.assign({},AD,{empId:'E003',code:'CL',from:'2026-03-11',to:'2026-03-11',reason:'x',approveNow:true})));
 const acts=H.sheets['HR_Audit'].d.map(r=>r[1]);['HOLIDAY','LEAVE_NEW'].forEach(a=>assert.ok(acts.includes(a),a));
 assert.strictEqual(JSON.stringify(e.sales.sheets['Visit_Log'].d),before);assert.strictEqual(JSON.stringify(e.sales.sheets['Master_Salesmen'].d),sm);});
T('self-service: salesman and manager use own ID+PIN, act only on own record, cannot approve or edit',()=>{
 const e=setup();ok(e.X.hrAssignPolicy(Object.assign({},AD,{kind:'LEAVE',policyId:'LV_FIELD',empIds:['SMABD1','SMABD2']})));withManager(e);
 const S1={empId:'SMABD1',pin:'9'};
 bad(e.X.selfLogin({empId:'SMABD1',pin:'1'}),/Incorrect ID or PIN/);bad(e.X.selfLogin({empId:'NOBODY',pin:'9'}),/Incorrect ID or PIN/);bad(e.X.selfLogin({empId:'',pin:''}),/Enter/);
 assert.strictEqual(ok(e.X.selfLogin(S1)).name,'Vikas');assert.strictEqual(ok(e.X.selfLogin({empId:'e003',pin:'4321'})).empId,'E003','manager logs in with the structure PIN');
 bad(e.X.selfLogin({empId:'E003',pin:'0000'}),/Incorrect/);
 const m=ok(e.X.selfAttMonth(Object.assign({},S1,{month:'2026-03'})));assert.strictEqual(m.empId,'SMABD1');assert.strictEqual(m.policy.halfDay,false);assert.ok(m.balances.rows.length>=1);
 // a forged "other employee" or "approve now" in the request is ignored: it is always his own record, always waiting for approval
 const r=ok(e.X.selfLeaveSave(Object.assign({},S1,{empId:'SMABD1',code:'LEAVE',from:'2026-03-10',to:'2026-03-10',reason:'family',approveNow:true,userId:'X'})));assert.strictEqual(r.status,'PENDING_MGR');
 bad(e.X.selfLeaveSave(Object.assign({},S1,{code:'LEAVE',from:'2026-03-11',to:'2026-03-12',reason:'x'})),/over/);
 bad(e.X.selfLeaveSave(Object.assign({},S1,{code:'LEAVE',from:'2026-03-11',to:'2026-03-11'})),/reason/);
 // the employee cannot decide, set up or see the whole company, and cannot cancel somebody else's request
 bad(e.X.hrLeaveDecide(Object.assign({},S1,{id:r.reqId,decision:'approve'})),/Incorrect/);
 const other=ok(e.X.hrLeaveSave(Object.assign({},AD,{empId:'SMABD2',code:'LEAVE',from:'2026-03-10',to:'2026-03-10',reason:'x'})));
 bad(e.X.selfCancel(Object.assign({},S1,{id:other.reqId})),/not one of your/);
 // correction on an absent day, then cancel own pending request
 const c=ok(e.X.selfCorrSave(Object.assign({},S1,{type:'PRESENT',date:'2026-03-13',reason:'phone was off'})));assert.strictEqual(c.ids.length,1);
 ok(e.X.selfCancel(Object.assign({},S1,{kind:'CORR',id:c.ids[0]})));ok(e.X.selfCancel(Object.assign({},S1,{id:r.reqId})));
 assert.strictEqual(ok(e.X.selfAttMonth(Object.assign({},S1,{month:'2026-03'}))).leaves.filter(l=>l.reqId===r.reqId)[0].status,'CANCELLED');
 // after a self call the next ordinary call is checked normally (no leftover permission)
 bad(e.X.hrAttConfig({pin:'wrong'}),/Incorrect/);bad(e.X.hrLeaveSave({empId:'SMABD1',code:'LEAVE',from:'2026-03-17',to:'2026-03-17',reason:'x'}),/Incorrect/);
 // manager applies for own leave: goes to HR because E003 has no manager above in this test; and he can decide his team's request through the manager route
 const ml=ok(e.X.selfLeaveSave({empId:'E003',pin:'4321',code:'CL',from:'2026-03-18',to:'2026-03-18',reason:'personal'}));assert.ok(['PENDING_HR','PENDING_MGR'].includes(ml.status));
 ok(e.X.mgrAttDecide('E003','4321','LEAVE',other.reqId,'approve','ok'));
 // someone with no HR record cannot use it
 {const d=e.books[e.props.HR_SHEET_ID].sheets['HR_Employees'].d;const i=d.findIndex(r=>r[0]==='SMABD2');d.splice(i,1);}
 bad(e.X.selfLogin({empId:'SMABD2',pin:'9'}),/not in the HR employee list/);});
T('Excel export data: one month for everyone - summary, day codes, leave, corrections, holidays; permission and audit',()=>{
 const e=setup(),H=e.books[e.props.HR_SHEET_ID];ok(e.X.hrSaveHoliday(Object.assign({},AD,{date:'2026-03-10',name:'Fest'})));
 ok(e.X.hrLeaveSave(Object.assign({},AD,{empId:'SMABD1',code:'CL',from:'2026-03-11',to:'2026-03-11',reason:'x',approveNow:true})));
 ok(e.X.hrCorrSave(Object.assign({},AD,{empId:'SMABD1',type:'PRESENT',date:'2026-03-13',reason:'y',approveNow:true})));
 const x=ok(e.X.hrAttExport(Object.assign({},AD,{month:'2026-03'})));
 assert.strictEqual(x.dates.length,31);const v=x.rows.filter(r=>r.empId==='SMABD1')[0];assert.strictEqual(v.codes.length,31);assert.strictEqual(v.codes[9],'H');assert.ok(['L','HL'].includes(v.codes[10]));assert.strictEqual(v.codes[12],'PC');assert.strictEqual(v.codes[3],'P');assert.strictEqual(v.firstVisit[3],'09:10');
 assert.strictEqual(v.summary.present,7,'6 visit days + the corrected 13th: '+JSON.stringify(v.summary));
 assert.strictEqual(x.holidays.length,1);assert.strictEqual(x.leaves.length,1);assert.strictEqual(x.corrections.length,1);assert.ok(x.rows.every(r=>r.codes.length===31));
 assert.ok(H.sheets['HR_Audit'].d.some(r=>r[1]==='EXPORT'),'export is logged');
 ok(e.X.hrSaveUser(Object.assign({},AD,{user:{userId:'ACC',name:'Acc',roleCode:'ACCOUNTS',pin:'2222'}})));ok(e.X.hrAttExport({userId:'ACC',pin:'2222',month:'2026-03'}));
 bad(e.X.hrAttExport({userId:'ACC',pin:'0',month:'2026-03'}),/Incorrect/);bad(e.X.hrAttExport(Object.assign({},AD,{month:'March'})),/Month must/);});
const eq=(a,b,m)=>assert.strictEqual(JSON.stringify(a),JSON.stringify(b),m);
T('team filter: by manager (direct or whole team), department, with the manager optionally included; lists for the drop-downs; export honours it',()=>{
 const e=setup();const H=e.books[e.props.HR_SHEET_ID];
 const all=ok(e.X.hrAttSummary(Object.assign({},AD,{month:'2026-03'})));assert.strictEqual(all.rows.length,3,'E003, SMABD1, SMABD2');
 const cfg=ok(e.X.hrAttConfig(AD));eq(cfg.filters.managers.map(m=>m.id),['E003']);assert.strictEqual(cfg.filters.managers[0].reports,2);eq(cfg.filters.departments,[...new Set(cfg.filters.departments)]);
 const d=ok(e.X.hrAttSummary(Object.assign({},AD,{month:'2026-03',managerId:'E003'})));eq(d.rows.map(r=>r.empId).sort(),['SMABD1','SMABD2']);
 const s=ok(e.X.hrAttSummary(Object.assign({},AD,{month:'2026-03',managerId:'E003',includeSelf:true})));eq(s.rows.map(r=>r.empId).sort(),['E003','SMABD1','SMABD2']);
 assert.strictEqual(ok(e.X.hrAttSummary(Object.assign({},AD,{month:'2026-03',managerId:'SMABD1'}))).rows.length,0,'nobody reports to a salesman');
 // a deeper line: SMABD1 now has a person below him; "whole team" includes him, "direct only" does not
 const en=e.sales.sheets['Org_Entities'];en.d.push(['R9','TMP1','Trainee','SM','SMABD1','SALESMAN','TMP1','2026-01-01','','Yes']);
 ok(e.X.hrSaveEmployee(Object.assign({},AD,{employee:{empId:'TMP1',name:'Trainee',designation:'Salesman',department:'Sales',doj:'2026-01-01'}})));
 eq(ok(e.X.hrAttSummary(Object.assign({},AD,{month:'2026-03',managerId:'E003'}))).rows.map(r=>r.empId).sort(),['SMABD1','SMABD2']);
 eq(ok(e.X.hrAttSummary(Object.assign({},AD,{month:'2026-03',managerId:'E003',deep:true}))).rows.map(r=>r.empId).sort(),['SMABD1','SMABD2','TMP1']);
 const dp=ok(e.X.hrSaveEmployee(Object.assign({},AD,{employee:Object.assign({},e.X.hrState(AD).employees.filter(x=>x.empId==='SMABD2')[0],{department:'Marketing'})})));
 eq(ok(e.X.hrAttSummary(Object.assign({},AD,{month:'2026-03',department:'Marketing'}))).rows.map(r=>r.empId),['SMABD2']);
 eq(ok(e.X.hrAttSummary(Object.assign({},AD,{month:'2026-03',managerId:'E003',department:'Sales'}))).rows.map(r=>r.empId),['SMABD1']);
 const x=ok(e.X.hrAttExport(Object.assign({},AD,{month:'2026-03',managerId:'E003',deep:true})));eq(x.rows.map(r=>r.empId).sort(),['SMABD1','SMABD2','TMP1']);assert.ok(x.leaves.every(l=>['SMABD1','SMABD2','TMP1'].includes(l.empId)));
 assert.strictEqual(ok(e.X.hrAttSummary(Object.assign({},AD,{month:'2026-03',managerId:'NOBODY'}))).rows.length,0);});
console.log('\n'+n+' tests passed');
