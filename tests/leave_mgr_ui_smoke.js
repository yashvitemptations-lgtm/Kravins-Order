// UI smoke: real leave.html (employee self-service) and manager.html Leave tab in Chromium, answered by the real server code on in-memory sheets (fake PINs, local only).
const {mkEnv}=require('./hr_env.js');const {chromium}=require('playwright');const assert=require('assert'),path=require('path');
const SHOTS=process.argv[2]||'/tmp';let STEP='start';
(async()=>{
 const e=mkEnv({now:'2026-03-20T06:00:00Z'});
 const lv=e.sales.mk('Org_Levels');e.sales.sheets['Org_Levels']=lv;lv.d.push(['Code','Name','Rank','Track','Parents','RequireParent','Active','Notes'],['ASM','Area Sales Manager',3,'SALES','','No','Yes',''],['SM','Salesman',5,'SALES','ASM','No','Yes','']);
 const en=e.sales.mk('Org_Entities');e.sales.sheets['Org_Entities']=en;en.d.push(['RowID','EntityID','Name','LevelCode','ParentID','LinkType','LinkID','From','To','Active'],['R1','E003','Test ASM','ASM','','','','2026-01-01','','Yes'],['R2','SMABD1','Vikas','SM','E003','SALESMAN','SMABD1','2026-01-01','','Yes']);
 ['Org_Coverage','Geo_Levels','Geo_Nodes'].forEach(x=>{e.sales.sheets[x]=e.sales.mk(x);e.sales.sheets[x].d.push(['h']);});
 const sm=e.sales.mk('Master_Salesmen');e.sales.sheets['Master_Salesmen']=sm;sm.d.push(['ID'],['SMABD1','Vikas','+91 6350 573247','T1',1,'No','D001','Yes','9','','','M','A','Ahmedabad','Gujarat']);
 const vl=e.sales.mk('Visit_Log');e.sales.sheets['Visit_Log']=vl;vl.d.push(['Visit ID','Date','Time','SM ID','SM Name','Party ID']);['02','03','04','05','06','09'].forEach(d=>vl.d.push(['V'+d,'2026-03-'+d,'09:10:00','SMABD1','x','P']));
 e.X.setupHrSheet();e.X.hrSyncEmployees({pin:'0000'});e.X.hrAssignPolicy({pin:'0000',kind:'LEAVE',policyId:'LV_FIELD',empIds:['SMABD1']});e.X.orgSetAccess('0000','Admin','E003','4321');
 const br=await chromium.launch();const pg=await br.newPage({viewport:{width:430,height:1100}});
 const errs=[];pg.on('pageerror',x=>errs.push(String(x)));pg.on('console',m=>{if(m.type()==='error'&&!/ERR_|Failed to load|fonts|net::/.test(m.text()))errs.push(m.text());});
 await pg.route('https://script.google.com/**',async r=>{if(r.request().method()==='GET')return r.fulfill({contentType:'application/json',headers:{'access-control-allow-origin':'*'},body:JSON.stringify({ok:true,version:'2026.12.27-dev16'})});
   const b=JSON.parse(r.request().postData());let out;
   if(b.action==='mgrLogin')out=e.X.mgrLogin(b.entityId,b.pin);else if(b.action==='mgrAttList')out=e.X.mgrAttList(b.entityId,b.pin,b.month);else if(b.action==='mgrAttDecide')out=e.X.mgrAttDecide(b.entityId,b.pin,b.kind,b.id,b.decision,b.note);
   else if(b.action==='mgrDashboard')out={ok:true,asOf:new Date().toISOString(),summary:{sales:0,orders:0,salesmen:1,newRetailers:0,newDistributors:0,target:0,achievement:null},incentives:[],team:[],products:[],distributors:[],note:''};
   else{const fn=e.X[b.action];out=fn?fn(b):{ok:false,error:'no such action '+b.action};}
   r.fulfill({contentType:'application/json',headers:{'access-control-allow-origin':'*'},body:JSON.stringify(out)});});
 try{
 STEP='self login wrong pin';await pg.goto('file://'+path.resolve(__dirname,'../../kravins-order-dev/leave.html'));
 await pg.fill('#lid','smabd1');await pg.fill('#lpin','1');await pg.click('#go');await pg.waitForFunction(()=>/Incorrect/.test(document.getElementById('lerr').textContent));
 STEP='self login';await pg.fill('#lpin','9');await pg.click('#go');await pg.waitForSelector('#app',{state:'visible'});await pg.fill('#per','2026-03');await pg.dispatchEvent('#per','change');await pg.waitForSelector('.cal .d');
 let t=await pg.innerText('#body');assert.ok(t.includes('Leave balance')&&t.includes('Ask for leave')&&t.includes('Paid leave'),t.slice(0,300));
 await pg.screenshot({path:SHOTS+'/l1-self.png',fullPage:true});
 STEP='apply leave';await pg.fill('#f_from','2026-03-10');await pg.fill('#f_to','2026-03-10');await pg.fill('#f_reason','family function');await pg.click('[data-x=leave]');await pg.waitForFunction(()=>/sent for approval/.test(document.getElementById('msg').textContent));
 assert.ok((await pg.innerText('#body')).includes('Waiting: manager'),'request listed');
 STEP='over quota refused';await pg.fill('#f_from','2026-03-11');await pg.fill('#f_to','2026-03-12');await pg.fill('#f_reason','x');await pg.click('[data-x=leave]');await pg.waitForFunction(()=>/over/.test(document.getElementById('msg').textContent));
 STEP='correction';await pg.click('.d.click >> nth=0');await pg.waitForSelector('#c_reason');await pg.fill('#c_reason','phone was off');await pg.click('[data-x=corrsend]');await pg.waitForFunction(()=>/sent for approval/.test(document.getElementById('msg').textContent));
 assert.ok((await pg.innerText('#body')).includes('Correction'),'correction listed');
 await pg.screenshot({path:SHOTS+'/l2-requests.png',fullPage:true});
 STEP='manager tab';await pg.goto('file://'+path.resolve(__dirname,'../../kravins-order-dev/manager.html'));
 await pg.fill('#lid','E003');await pg.fill('#lpin','4321');await pg.evaluate(()=>doLogin());await pg.waitForSelector('#app',{state:'visible'});
 await pg.fill('#per','2026-03');await pg.click('#tLeave');await pg.waitForSelector('[data-x=dec]');
 t=await pg.innerText('#body');assert.ok(t.includes('Waiting for your decision')&&t.includes('Vikas')&&t.includes('family function')&&t.includes('attendance correction'),t.slice(0,400));
 await pg.screenshot({path:SHOTS+'/m1-leave.png',fullPage:true});
 STEP='reject needs note';await pg.click('[data-x=dec][data-v$="|reject"] >> nth=0');await pg.waitForFunction(()=>/reason/i.test(document.getElementById('msg').textContent));
 STEP='approve';await pg.click('[data-x=dec][data-v$="|approve"] >> nth=0');await pg.waitForFunction(()=>/approved by manager|approved/.test(document.getElementById('msg').textContent));
 STEP='dashboard tab still works';await pg.click('#tDash');await pg.waitForFunction(()=>document.getElementById('body').innerText.includes('Your incentives'));
 assert.deepStrictEqual(errs,[],'page errors: '+errs.join(' | '));console.log('LEAVE + MANAGER UI SMOKE PASSED');
 }catch(x){console.log('FAILED at step:',STEP);await pg.screenshot({path:SHOTS+'/fail.png',fullPage:true});console.log(String(x).slice(0,600));console.log('errors:',errs.slice(0,3));process.exitCode=1;}
 await br.close();
})();
