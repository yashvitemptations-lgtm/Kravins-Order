const fs=require('fs'),vm=require('vm');
function mkBook(id){const sheets={};const mk=name=>{const d=[];const sh={name,d,getName:()=>name,getMaxRows:()=>d.length+10,getLastRow:()=>d.length,getLastColumn:()=>d.reduce((m,r)=>Math.max(m,r.length),0)||1,
 appendRow:r=>{d.push(r.slice());},setFrozenRows(){},
 getRange:(r,c,nr=1,nc=1)=>{const rg={
  getDisplayValues:()=>{const o=[];for(let i=0;i<nr;i++){const row=[];for(let j=0;j<nc;j++){const v=(d[r-1+i]||[])[c-1+j];row.push(v===undefined?'':String(v));}o.push(row);}return o;},
  getValues:()=>{const o=[];for(let i=0;i<nr;i++){const row=[];for(let j=0;j<nc;j++){const v=(d[r-1+i]||[])[c-1+j];row.push(v===undefined?'':v);}o.push(row);}return o;},
  getValue:()=>{const v=(d[r-1]||[])[c-1];return v===undefined?'':v;},
  setValues:v=>{v.forEach((row,i)=>{d[r-1+i]=d[r-1+i]||[];row.forEach((x,j)=>{d[r-1+i][c-1+j]=x;});});return rg;},
  setValue:x=>{d[r-1]=d[r-1]||[];d[r-1][c-1]=x;return rg;},setNumberFormat:()=>rg,setFontWeight:()=>rg,setBackground:()=>rg};return rg;}};return sh;};
 const ss={id,getId:()=>id,getUrl:()=>'https://docs.google.com/spreadsheets/d/'+id,getSheetByName:n=>sheets[n]||null,insertSheet:n=>sheets[n]=mk(n),getSheets:()=>Object.values(sheets),deleteSheet:sh=>{delete sheets[sh.name];}};
 ss.sheets=sheets;ss.mk=mk;return ss;}
function mkEnv(opts){
  opts=opts||{};
  const REAL=Date;const FIXED=opts.now?new REAL(opts.now).getTime():null;
  const D=FIXED?class extends REAL{constructor(...a){if(a.length===0)super(FIXED);else super(...a);}static now(){return FIXED;}}:REAL;
  const props={ADMIN_PIN:'0000'};const books={SALES:mkBook('SALES')};let n=0;
  const ctx=vm.createContext({console,Logger:{log(){}},JSON,Date:D,Math,Object,Array,String,Number,RegExp,Error,
   SpreadsheetApp:{openById:id=>{if(!books[id])throw new Error('no book '+id);return books[id];},create:t=>{const id='HR'+(++n);books[id]=mkBook(id);return books[id];}},
   PropertiesService:{getScriptProperties:()=>({getProperty:k=>props[k]===undefined?null:props[k],setProperty:(k,v)=>{props[k]=v;}})},
   DriveApp:{createFolder:n=>{const f={id:'F1',n,setSharing(){return f;},createFile:(b)=>({getUrl:()=>'https://drive.example/'+b,setSharing(){return this;}}),getId:()=>'F1'};return f;},getFoldersByName:()=>({hasNext:()=>false}),Access:{ANYONE_WITH_LINK:'a'},Permission:{VIEW:'v'}},
   LockService:{getScriptLock:()=>({tryLock:()=>true,releaseLock(){}})},
   Utilities:{DigestAlgorithm:{SHA_256:'s'},computeDigest:(a,t)=>Array.from(require('crypto').createHash('sha256').update(t).digest()),base64Encode:b=>Buffer.from(b).toString('base64'),
     formatDate:(dt,tz,f)=>{const t=new Date(dt.getTime()+330*60000);return t.toISOString().slice(0,10);}}});
  vm.runInContext("var SHEET_ID='SALES';",ctx);
  vm.runInContext(fs.readFileSync(__dirname+'/../OrgStructure.gs','utf8')+'\n'+fs.readFileSync(__dirname+'/../SchemeEngine.gs','utf8')+'\n'+fs.readFileSync(__dirname+'/../IncentiveEngine.gs','utf8')+'\n'+fs.readFileSync(__dirname+'/../IncentiveWorkflow.gs','utf8')+'\n'+fs.readFileSync(__dirname+'/../HrEngine.gs','utf8')+'\n'+fs.readFileSync(__dirname+'/../HrAttendance.gs','utf8')+'\n'+fs.readFileSync(__dirname+'/../HrPayroll.gs','utf8')+'\n'+fs.readFileSync(__dirname+'/../HrExpense.gs','utf8')+'\nfunction verifyPin(id,pin,role){var sh=SpreadsheetApp.openById(SHEET_ID).getSheetByName("Master_Salesmen");var rows=sh?sh.getRange(2,1,Math.max(sh.getLastRow()-1,1),12).getValues():[];for(var i=0;i<rows.length;i++){if(String(rows[i][0])===id){if(String(rows[i][7])==="No")return {ok:false,error:"Account is deactivated"};if(String(rows[i][8])!==String(pin))return {ok:false,error:"Incorrect PIN"};return {ok:true,id:id};}}return {ok:false,error:"Salesman ID not found"};}\n'+
   ';this.X={HrCore,setupHrSheet,hrLogin,hrState,hrSyncEmployees,hrSaveEmployee,hrEmpEvent,hrEmpHistory,hrSaveComponent,hrSaveTemplate,hrSaveList,hrSaveSalary,hrSalaryDecide,hrSalaryOf,hrExportLog,hrSaveRole,hrSaveUser,hrSetSetting,hrAuditList,setupOrgSheets,AttCore,hrAttConfig,hrAttMonth,hrAttSummary,hrAttExport,hrLeaveList,hrSaveAttPolicy,hrSaveLeaveType,hrSaveLeavePolicy,hrSaveHoliday,hrAssignPolicy,hrAttSetting,hrLeaveSave,hrLeaveDecide,hrLeaveCancel,hrCorrSave,mgrAttList,mgrAttDecide,orgSetAccess,mgrLogin,selfLogin,selfAttMonth,selfLeaveSave,selfCorrSave,selfCancel,PayCore,hrPayConfig,hrPayRun,hrPayLine,hrPayCalculate,hrPayLop,hrPayWorkflow,hrLoanList,hrLoanSave,hrLoanDecide,hrLoanAdjust,hrPayItemList,hrPayItemSave,hrPayItemDecide,hrPayPaymentList,hrPayPaymentSave,hrPaySetting,hrPayslip,hrPayExport,selfPayslips,selfPayslip,incWfAct,incAdjust,incWfList,setupIncentiveSheets,hrPayIncentLinksAll_,ExpCore,hrExpInit_,selfExpMonth,selfExpEntrySave,selfExpDaySave,hrExpDue,hrExpPayBatch,hrExpDueExport,selfExpEntryDelete,selfExpSubmit,selfExpWithdraw,selfExpBill,mgrExpList,mgrExpDecide,hrExpConfig,hrExpCatSave,hrExpCitySave,hrExpPolicySave,hrExpSetting,hrExpClaims,hrExpClaim,hrExpAct,hrExpAdvanceSave,hrExpAdvanceCancel,hrExpAdvances,hrExpReport,hrExpExport,setupExpenseBills};',ctx);
  return {X:ctx.X,props,books,sales:books.SALES};
}

module.exports={mkEnv,mkBook};
