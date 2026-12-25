// UI smoke test: loads the real hr.html in Chromium, answers its server calls with the real HrEngine.gs running on in-memory sheets.
// Uses fake PINs against a local fake backend only.
const {mkEnv}=require('./hr_env.js');const {chromium}=require('playwright');const fs=require('fs');const assert=require('assert');
const SHOTS=process.argv[2]||'/tmp';
let STEP='start',PG=null;const step=n=>{STEP=n;};
(async()=>{
 const e=mkEnv();e.X.setupHrSheet();
 const emp={empId:'E100',name:'Ravi Shah',designation:'Salesman',doj:'2026-01-10',department:'Sales',category:'Permanent',mobile:'9876543210'};
 e.X.hrSaveEmployee({pin:'0000',employee:emp});
 const br=await chromium.launch();const pg=PG=await br.newPage({viewport:{width:1100,height:900}});
 const errs=[];pg.on('console',m=>console.log('  [page]',m.type(),m.text().slice(0,160)));pg.on('pageerror',x=>errs.push(String(x)));pg.on('console',m=>{if(m.type()==='error')errs.push(m.text());});
 await pg.route('https://script.google.com/**',async r=>{const u=r.request().url();
   if(r.request().method()==='GET'){return r.fulfill({contentType:'application/json',headers:{'access-control-allow-origin':'*'},body:JSON.stringify({ok:true,version:'2026.12.30-dev19'})});}
   const b=JSON.parse(r.request().postData());const fn=e.X[b.action];const out=fn?fn(b):{ok:false,error:'no such action '+b.action};
   r.fulfill({contentType:'application/json',headers:{'access-control-allow-origin':'*'},body:JSON.stringify(out)});});
 await pg.goto('file://'+require('path').resolve(__dirname,'../../kravins-order-dev/hr.html'));
 await pg.fill('#lp','0000');await pg.click('text=Login →');await pg.waitForSelector('#tabs .tab');
 assert.ok(await pg.locator('table').first().innerText().then(t=>t.includes('Ravi Shah')),'employee list shows Ravi');
 await pg.screenshot({path:SHOTS+'/1-employees.png'});
 await pg.click('tr.cl:has-text("E100")');await pg.waitForSelector('#f_name');await pg.fill('#f_name','Ravi K Shah');await pg.fill('#f_email','ravi@example.com');
 await pg.click('button:has-text("Save")');await pg.waitForSelector('#msg.ok');
 assert.ok((await pg.innerText('#msg')).includes('saved'),'saved message');
 await pg.screenshot({path:SHOTS+'/2-employee.png',fullPage:true});
 // lifecycle event
 step('promotion');
 await pg.selectOption('#ev_t','PROMOTION');await pg.fill('#ev_d','2026-03-01');await pg.fill('#ev_v','Senior Salesman');await pg.click('button:has-text("Record event")');
 await pg.waitForFunction(()=>document.getElementById('msg').textContent.includes('PROMOTION'));
 assert.ok((await pg.locator('table').nth(1).innerText()).includes('PROMOTION'),'history shows promotion');
 // salary
 step('salary');
 await pg.click('.tab:has-text("Salary")');await pg.selectOption('#se','E100');await pg.waitForSelector('#le_rev select');
 step('salary-lines');await pg.fill('#rv_from','2026-02-01');
 const add=async(code)=>{await pg.selectOption('#ladd_rev',code);await pg.click('button:has-text("+ Add line")');};
 await add('BASIC');await add('HRA');await add('INCENT_M');
 await pg.fill('[data-i="0"][data-f="amount"]','25000');await pg.fill('[data-i="1"][data-f="amount"]','10000');
 await pg.waitForFunction(()=>document.getElementById('lt_rev').textContent.includes('35,000'));
 step('salary-save');await pg.screenshot({path:SHOTS+'/3-salary-form.png',fullPage:true});
 await pg.click('button:has-text("Save and approve")');await pg.waitForFunction(()=>document.body.innerText.includes('Current salary structure')&&document.body.innerText.includes('Effective 2026-02-01'));
 const body=await pg.innerText('body');assert.ok(body.includes('35,000')&&body.includes('4,20,000'),'totals visible (35,000 gross, 4,20,000 annual)');
 await pg.screenshot({path:SHOTS+'/4-salary-current.png',fullPage:true});
 // components, access, audit
 step('components');
 await pg.click('.tab:has-text("Components")');await pg.waitForSelector('text=Salary components');
 await pg.fill('#c_code','PF_EE');await pg.fill('#c_name','Employee PF');await pg.selectOption('#c_type','DEDUCTION');await pg.selectOption('#c_calc','PERCENT');await pg.selectOption('#c_base','BASIC');
 await pg.click('button:has-text("Save component")');await pg.waitForFunction(()=>document.body.innerText.includes('Employee PF'));
 await pg.click('.tab:has-text("Access")');await pg.fill('#u_id','MEERA');await pg.fill('#u_name','Meera');await pg.fill('#u_pin','4455');await pg.click('button:has-text("Save user")');
 await pg.waitForFunction(()=>document.body.innerText.includes('MEERA'));await pg.screenshot({path:SHOTS+'/5-access.png',fullPage:true});
 await pg.click('.tab:has-text("Audit")');await pg.waitForFunction(()=>document.body.innerText.includes('SAL_APPROVE'));
 const real=errs.filter(x=>!/ERR_TUNNEL|fonts\.g/.test(x));assert.deepStrictEqual(real,[],'no browser errors: '+errs.join(' | '));
 console.log('UI SMOKE PASSED');await br.close();
})().catch(async x=>{if(PG)await PG.screenshot({path:SHOTS+'/fail.png',fullPage:true}).catch(()=>{});console.error('UI SMOKE FAILED at '+STEP,x.message.split('\n')[0]);process.exit(1);});
