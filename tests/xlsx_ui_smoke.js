// UI smoke test for the Excel download: real hr.html in Chromium, answered by the real HrEngine.gs + HrAttendance.gs on in-memory sheets (fake PIN, local only).
const {mkEnv}=require('./hr_env.js');const {chromium}=require('playwright');const assert=require('assert');
const SHOTS=process.argv[2]||'/tmp';let STEP='start',PG=null;
(async()=>{
 const e=mkEnv({now:'2026-03-20T06:00:00Z'});
 const lv=e.sales.mk('Org_Levels');e.sales.sheets['Org_Levels']=lv;lv.d.push(['Code','Name','Rank','Track','Parents','RequireParent','Active','Notes'],['ASM','Area Sales Manager',3,'SALES','','No','Yes',''],['SM','Salesman',5,'SALES','ASM','No','Yes','']);
 const en=e.sales.mk('Org_Entities');e.sales.sheets['Org_Entities']=en;en.d.push(['RowID','EntityID','Name','LevelCode','ParentID','LinkType','LinkID','From','To','Active'],['R1','E003','Test ASM','ASM','','','','2026-01-01','','Yes'],['R2','SMABD1','Vikas','SM','E003','SALESMAN','SMABD1','2026-01-01','','Yes']);
 ['Org_Coverage','Geo_Levels','Geo_Nodes'].forEach(x=>{e.sales.sheets[x]=e.sales.mk(x);e.sales.sheets[x].d.push(['h']);});
 const sm=e.sales.mk('Master_Salesmen');e.sales.sheets['Master_Salesmen']=sm;sm.d.push(['ID'],['SMABD1','Vikas','+91 6350 573247','T1',1,'No','D001','Yes','9','','','M','A','Ahmedabad','Gujarat']);
 const vl=e.sales.mk('Visit_Log');e.sales.sheets['Visit_Log']=vl;vl.d.push(['Visit ID','Date','Time','SM ID','SM Name','Party ID']);['02','03','04','05','06','09'].forEach(d=>vl.d.push(['V'+d,'2026-03-'+d,'09:10:00','SMABD1','x','P']));
 e.X.setupHrSheet();e.X.hrSyncEmployees({pin:'0000'});
 const br=await chromium.launch();const pg=PG=await br.newPage({viewport:{width:1200,height:1000}});
 const errs=[];pg.on('pageerror',x=>errs.push(String(x)));pg.on('console',m=>{if(m.type()==='error'&&!/ERR_|Failed to load|fonts|net::/.test(m.text()))errs.push(m.text());});
 await pg.route('https://script.google.com/**',async r=>{if(r.request().method()==='GET')return r.fulfill({contentType:'application/json',headers:{'access-control-allow-origin':'*'},body:JSON.stringify({ok:true,version:'2026.12.24-dev13'})});
   const b=JSON.parse(r.request().postData());const fn=e.X[b.action];const out=fn?fn(b):{ok:false,error:'no such action '+b.action};
   r.fulfill({contentType:'application/json',headers:{'access-control-allow-origin':'*'},body:JSON.stringify(out)});});
 const path=require('path');
 try{
 STEP='login';await pg.goto('file://'+path.resolve(__dirname,'../../kravins-order-dev/hr.html'));
 await pg.fill('#lp','0000');await pg.click('text=Login →');await pg.waitForSelector('#tabs .tab');
 STEP='team';await pg.click('#tabs .tab:has-text("Attendance & Leave")');await pg.waitForSelector('#a_emp');await pg.click('button:has-text("Team")');await pg.waitForSelector('#attT table');
 await pg.fill('#a_month','2026-03');await pg.click('button:has-text("Show")');await pg.waitForSelector('#attT table');
 const allRows=await pg.locator('#attT tr.cl').count();assert.strictEqual(allRows,2,'everyone: E003 + SMABD1');
 STEP='filter';await pg.selectOption('#f_mid','E003');await pg.click('button:has-text("Show")');await pg.waitForFunction(()=>document.querySelectorAll('#attT tr.cl').length===1);
 assert.ok((await pg.innerText('#attT')).includes('Vikas'),'only the team member shows');
 STEP='download';const [dl]=await Promise.all([pg.waitForEvent('download'),pg.click('button:has-text("Download Excel")')]);
 const out=SHOTS+'/'+dl.suggestedFilename();await dl.saveAs(out);console.log('saved',out);
 assert.strictEqual(dl.suggestedFilename(),'attendance-2026-03-team-E003.xlsx');
 assert.deepStrictEqual(errs.filter(x=>!/ERR_|Failed to load|net::/.test(x)),[],'page errors');console.log('EXCEL UI SMOKE PASSED');
 }catch(x){console.log('FAILED at',STEP,String(x).slice(0,500));await pg.screenshot({path:SHOTS+'/xfail.png'});process.exitCode=1;}
 await br.close();
})();
