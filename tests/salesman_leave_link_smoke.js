// The salesman page: the new Leave button opens leave.html with his ID filled in, and the page still loads without script errors.
const {chromium}=require('playwright');const assert=require('assert'),path=require('path');
(async()=>{const br=await chromium.launch();const ctx=await br.newContext();const pg=await ctx.newPage();const errs=[];pg.on('pageerror',x=>errs.push(String(x)));
 await pg.route(/script\.google\.com|jsdelivr|googleapis|gstatic/,r=>r.abort());
 await pg.goto('file://'+path.resolve(__dirname,'../../kravins-order-dev/salesman.html')+'?sm=SMABD1');await pg.waitForTimeout(800);
 assert.ok(await pg.evaluate(()=>typeof openLeavePage==='function'),'function present');
 await pg.evaluate(()=>{document.getElementById('salId').textContent='SMABD1';});
 const [pop]=await Promise.all([ctx.waitForEvent('page'),pg.evaluate(()=>openLeavePage())]);
 assert.ok(/leave\.html\?id=SMABD1$/.test(pop.url()),pop.url());
 await pop.route(/script\.google\.com|jsdelivr|googleapis/,r=>r.abort());await pop.goto('file://'+path.resolve(__dirname,'../../kravins-order-dev/leave.html')+'?id=smabd1');
 assert.strictEqual(await pop.inputValue('#lid'),'SMABD1','ID is pre-filled');
 const real=errs.filter(x=>!/Chart|fetch|NetworkError|Failed/.test(x));assert.deepStrictEqual(real,[],'script errors: '+real.join('|'));
 console.log('SALESMAN LEAVE LINK SMOKE PASSED');await br.close();})().catch(e=>{console.log('FAILED',String(e).slice(0,400));process.exit(1);});
