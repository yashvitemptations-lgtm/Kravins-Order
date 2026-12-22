const fs=require('fs'),vm=require('vm'),assert=require('assert');
const ctx=vm.createContext({console,JSON,Math,Date,Object,Array,String,Number,RegExp,Error});
vm.runInContext(fs.readFileSync(__dirname+'/../IncentiveEngine.gs','utf8')+';this.C=IncentiveCore;',ctx);
const C=ctx.C;let n=0;const T=(name,f)=>{f();n++;console.log('PASS',name);};
const eq=(a,b,m)=>assert.strictEqual(JSON.stringify(a),JSON.stringify(b),m);
const fact=(o)=>Object.assign({txnId:'o'+Math.random(),orderId:'O1',date:'2026-12-10',empId:'SM1',buyerId:'R1',distributor:'D1',code:'X',qty:0,value:0,boxes:0,cartons:0,flavour:'',group:''},o);
const sale=(v,extra={})=>fact(Object.assign({value:v,orderId:'O'+Math.random()},extra));
const P={flavours:{}};
const salesSlabs=[{from:500000,value:3000},{from:700000,value:6000},{from:1000000,value:10000},{from:1500000,value:15000}];
const valueDef={metrics:{sales:{type:'SALES_VALUE'}},benefits:[{type:'SLAB_FIXED',metric:'sales',slabs:salesSlabs}]};
const run=(def,facts,c={})=>C.run(def,facts,Object.assign({empId:'SM1',range:{from:'2026-12-01',to:'2026-12-31'}},c));

T('A: sales-value slabs - spec table, every band',()=>{
 [[400000,0],[500000,3000],[650000,3000],[700000,6000],[999999,6000],[1000000,10000],[1500000,15000],[2000000,15000]].forEach(([v,a])=>eq(run(valueDef,[sale(v)]).amount,a,'sales '+v));});
T('A: next slab hint - how much more and extra incentive',()=>{const r=run(valueDef,[sale(850000)]);eq(r.amount,6000);eq(r.next.needed,150000);eq(r.next.nextAt,1000000);eq(r.next.extraIncentive,4000);});
T('A: percent of eligible sales and incentive only on sales above target',()=>{
 eq(run({metrics:{s:{type:'SALES_VALUE'}},benefits:[{type:'PERCENT',metric:'s',pct:1}]},[sale(1000000)]).amount,10000);
 eq(run({metrics:{s:{type:'SALES_VALUE'}},benefits:[{type:'PERCENT',metric:'s',pct:2,above:800000}]},[sale(1000000)]).amount,4000);
 eq(run({metrics:{s:{type:'SALES_VALUE'}},benefits:[{type:'PERCENT',metric:'s',pct:2,above:800000}]},[sale(700000)]).amount,0);});
T('A: retrospective vs incremental percent slabs',()=>{
 const sl=[{from:0,value:1},{from:500000,value:2},{from:1000000,value:3}];
 const mk=m=>({metrics:{s:{type:'SALES_VALUE'}},benefits:[{type:'SLAB_PERCENT',metric:'s',slabs:sl,method:m}]});
 eq(run(mk('RETROSPECTIVE'),[sale(1200000)]).amount,36000);                       // whole 12L at 3%
 eq(run(mk('INCREMENTAL'),[sale(1200000)]).amount,5000+10000+6000);               // 5L@1% + 5L@2% + 2L@3%
 eq(run(mk('INCREMENTAL'),[sale(400000)]).amount,4000);});
T('B: quantity-based - 10,000 qualifying units = Rs 5,000; per-unit and per-box and per-carton',()=>{
 eq(run({metrics:{u:{type:'UNITS'}},benefits:[{type:'FIXED_IF_MET',metric:'u',threshold:10000,amount:5000}]},[fact({qty:10000})]).amount,5000);
 eq(run({metrics:{u:{type:'UNITS'}},benefits:[{type:'FIXED_IF_MET',metric:'u',threshold:10000,amount:5000}]},[fact({qty:9999})]).amount,0);
 eq(run({metrics:{b:{type:'BOXES'}},benefits:[{type:'PER_UNIT',metric:'b',rate:2}]},[fact({boxes:340})]).amount,680);
 eq(run({metrics:{c:{type:'CARTONS'}},benefits:[{type:'PER_UNIT',metric:'c',rate:10}]},[fact({cartons:42})]).amount,420);});
T('C: Rs 500 for every 500 cartons',()=>{const d={metrics:{c:{type:'CARTONS'}},benefits:[{type:'EVERY_N',metric:'c',every:500,amount:500}]};
 eq(run(d,[fact({cartons:1499})]).amount,1000);eq(run(d,[fact({cartons:1500})]).amount,1500);eq(run(d,[fact({cartons:499})]).amount,0);});
T('D/I: product-specific and product-push, different rates per SKU',()=>{
 const f=[fact({flavour:'Mango',boxes:2000}),fact({flavour:'Orange',boxes:3100}),fact({flavour:'Pineapple',boxes:5050})];
 const d={metrics:{m:{type:'BOXES',filter:{flavours:['Mango']}},o:{type:'BOXES',filter:{flavours:['Orange']}},p:{type:'BOXES',filter:{flavours:['Pineapple']}}},
  benefits:[{type:'EVERY_N',metric:'m',every:100,amount:200},{type:'EVERY_N',metric:'o',every:100,amount:250},{type:'EVERY_N',metric:'p',every:100,amount:300}]};
 eq(run(d,f).amount,20*200+31*250+50*300);
 const t={metrics:{m:{type:'BOXES',filter:{flavours:['Mango']}}},benefits:[{type:'FIXED_IF_MET',metric:'m',threshold:2000,amount:2000}]};
 eq(run(t,f).amount,2000);});
T('F: new retailers - Rs 10 each, Rs 500 per 50, active only, once only, only own, only in period, min first order',()=>{
 const nr=[];for(let i=0;i<7;i++)nr.push({buyerId:'N'+i,addedBy:'SM1',addedAt:'2026-12-0'+(i+1),status:'Active'});
 nr.push({buyerId:'N0',addedBy:'SM1',addedAt:'2026-12-05',status:'Active'});            // duplicate id
 nr.push({buyerId:'X1',addedBy:'SM2',addedAt:'2026-12-05',status:'Active'});            // someone else's
 nr.push({buyerId:'X2',addedBy:'SM1',addedAt:'2026-11-30',status:'Active'});            // previous month
 nr.push({buyerId:'X3',addedBy:'SM1',addedAt:'2026-12-09',status:'Hold'});              // not active
 const d={metrics:{r:{type:'NEW_RETAILERS'}},benefits:[{type:'PER_UNIT',metric:'r',rate:10}]};
 eq(run(d,[],{newRetailers:nr}).amount,70);
 const q={metrics:{r:{type:'NEW_RETAILERS',minFirstOrder:1000}},benefits:[{type:'PER_UNIT',metric:'r',rate:10}]};
 eq(run(q,[],{newRetailers:nr,firstOrderValue:{N0:1500,N1:999,N2:2000}}).amount,20);
 const every={metrics:{r:{type:'NEW_RETAILERS'}},benefits:[{type:'EVERY_N',metric:'r',every:3,amount:500}]};eq(run(every,[],{newRetailers:nr}).amount,1000);});
T('H: target achievement % slabs and the 85%-of-10-lakh dashboard example',()=>{
 const d={metrics:{t:{type:'TARGET_PCT'}},benefits:[{type:'SLAB_FIXED',metric:'t',slabs:[{from:80,value:2000},{from:90,value:4000},{from:100,value:7000},{from:110,value:10000},{from:125,value:15000}]}]};
 [[790000,0],[800000,2000],[899999,2000],[900000,4000],[1000000,7000],[1100000,10000],[1250000,15000]].forEach(([v,a])=>eq(run(d,[sale(v)],{target:1000000}).amount,a,'sales '+v));
 const r=run(d,[sale(850000)],{target:1000000});eq(r.metrics.t,85);eq(r.amount,2000);eq(r.next.needed,5);eq(r.next.extraIncentive,2000);});
T('J: combination - Rs 10,000 only when ALL conditions are met; OR variant',()=>{
 const metrics={s:{type:'SALES_VALUE'},m:{type:'BOXES',filter:{flavours:['Mango']}},o:{type:'BOXES',filter:{flavours:['Orange']}},r:{type:'NEW_RETAILERS'}};
 const benefits=[{type:'FIXED_IF_MET',metric:'s',threshold:0,amount:10000}];
 const and={metrics,benefits,conditions:{op:'AND',items:[{metric:'s',cmp:'>',value:1000000},{metric:'m',cmp:'>=',value:2000},{metric:'o',cmp:'>=',value:1000},{metric:'r',cmp:'>=',value:20}]}};
 const nr=[];for(let i=0;i<20;i++)nr.push({buyerId:'N'+i,addedBy:'SM1',addedAt:'2026-12-02',status:'Active'});
 const good=[sale(1200000),fact({flavour:'Mango',boxes:2000}),fact({flavour:'Orange',boxes:1000})];
 eq(run(and,good,{newRetailers:nr}).amount,10000);
 const r=run(and,good,{newRetailers:nr.slice(0,19)});eq(r.amount,0);assert.match(r.explanation,/r 19 is not >= 20/);
 const or=Object.assign({},and,{conditions:{op:'OR',items:and.conditions.items}});eq(run(or,good,{newRetailers:nr.slice(0,19)}).amount,10000);});
T('maximum payout cap and minimum qualifying threshold',()=>{
 eq(run(Object.assign({cap:12000},valueDef),[sale(2000000)]).amount,12000);assert.strictEqual(run(Object.assign({cap:12000},valueDef),[sale(2000000)]).capped,true);
 const d=Object.assign({minThreshold:{metric:'sales',value:600000}},valueDef);eq(run(d,[sale(550000)]).amount,0);assert.match(run(d,[sale(550000)]).explanation,/minimum/);eq(run(d,[sale(650000)]).amount,3000);});
T('multiple benefits in one scheme are added (slab + bonus + per-box)',()=>{
 const d={metrics:{s:{type:'SALES_VALUE'},b:{type:'BOXES'}},benefits:[{type:'SLAB_FIXED',metric:'s',slabs:salesSlabs},{type:'PER_UNIT',metric:'b',rate:2},{type:'FIXED_IF_MET',metric:'s',threshold:1000000,amount:1000}]};
 eq(run(d,[sale(1000000),fact({boxes:100})]).amount,10000+200+1000);});
T('measurement basis - booked vs accepted vs dispatched; cancelled/rejected never count',()=>{
 const rg={from:'2026-12-01',to:'2026-12-31'};const o=(id,st,v,extra={})=>Object.assign({orderId:id,date:'2026-12-05',status:st,empId:'SM1',buyerId:'R1',code:'KCTM01B006',qty:1,value:v,line:0},extra);
 const orders=[o('A','Pending',100),o('B','Accepted',200),o('C','Dispatched',400),o('D','Cancelled',800),o('E','Rejected',1600)];
 const sum=b=>C.buildFacts(orders,b,rg,{},[]).reduce((a,f)=>a+f.value,0);
 eq(sum('BOOKED'),700);eq(sum('ACCEPTED'),600);eq(sum('DISPATCHED'),400);});
T('dispatch basis uses dispatch date for the period; period edges inclusive',()=>{
 const rg={from:'2026-12-01',to:'2026-12-31'};const orders=[{orderId:'A',date:'2026-11-29',status:'Dispatched',empId:'S',code:'X',qty:1,value:100,line:0},{orderId:'B',date:'2026-12-31',status:'Dispatched',empId:'S',code:'X',qty:1,value:50,line:0}];
 eq(C.buildFacts(orders,'DISPATCHED',rg,{},[],{A:'2026-12-02'}).length,2);eq(C.buildFacts(orders,'DISPATCHED',rg,{},[],{}).length,1);eq(C.buildFacts(orders,'BOOKED',rg,{},[]).length,1);});
T('duplicate transaction is counted once',()=>{
 const rg={from:'2026-12-01',to:'2026-12-31'};const l={orderId:'A',date:'2026-12-05',status:'Pending',empId:'S',code:'X',qty:1,value:100,line:0};
 eq(C.buildFacts([l,l,Object.assign({},l)],'BOOKED',rg,{},[]).length,1);eq(C.buildFacts([l,Object.assign({},l,{line:1})],'BOOKED',rg,{},[]).length,2);});
T('boxes and cartons come from unit rules (data), first match wins',()=>{
 const rules=[{pattern:'B001WC$',boxes:9,cartons:1},{pattern:'WC$',boxes:0,cartons:1},{pattern:'B00\\d$',boxes:1,cartons:0}];
 eq(C.unitFactors('KCTM01B001WC',rules),{boxes:9,cartons:1});eq(C.unitFactors('KCTM02J001WC',rules),{boxes:0,cartons:1});eq(C.unitFactors('KCTM01B006',rules),{boxes:1,cartons:0});eq(C.unitFactors('KCTM010250',rules),{boxes:0,cartons:0});
 const f=C.buildFacts([{orderId:'A',date:'2026-12-05',status:'Pending',empId:'S',code:'KCTM01B001WC',qty:2,value:7500,line:0}],'BOOKED',{from:'2026-12-01',to:'2026-12-31'},{},rules)[0];eq([f.boxes,f.cartons,f.qty],[18,2,2]);});
T('periods: daily/weekly/monthly/quarterly/half/annual/custom ranges and keys',()=>{
 eq(C.periodRange('MONTHLY','2026-02'),{from:'2026-02-01',to:'2026-02-28'});eq(C.periodRange('MONTHLY','2028-02'),{from:'2028-02-01',to:'2028-02-29'});
 eq(C.periodRange('QUARTERLY','2026-Q4'),{from:'2026-10-01',to:'2026-12-31'});eq(C.periodRange('HALF','2026-H1'),{from:'2026-01-01',to:'2026-06-30'});
 eq(C.periodRange('ANNUAL','2026'),{from:'2026-01-01',to:'2026-12-31'});eq(C.periodRange('WEEKLY','2026-W52'),{from:'2026-12-21',to:'2026-12-27'});
 eq(C.periodRange('CUSTOM','2026-12-01|2026-12-15'),{from:'2026-12-01',to:'2026-12-15'});eq(C.periodRange('MONTHLY','2026-13'),null);
 eq(C.periodKeyFor('MONTHLY','2026-12-22'),'2026-12');eq(C.periodKeyFor('QUARTERLY','2026-12-22'),'2026-Q4');eq(C.periodKeyFor('WEEKLY','2026-12-22'),'2026-W52');eq(C.periodKeyFor('HALF','2026-03-01'),'2026-H1');});
T('overlapping periods never share a transaction: a txn belongs to exactly one monthly key',()=>{
 ['2026-11-30','2026-12-01','2026-12-31','2027-01-01'].forEach(d=>{let hits=0;['2026-11','2026-12','2027-01'].forEach(k=>{const r=C.periodRange('MONTHLY',k);if(d>=r.from&&d<=r.to)hits++;});eq(hits,1,d);});});
T('validation: unknown metric/type, missing slabs, bad method, duplicate slab start, incremental fixed',()=>{
 eq(C.validateDef(valueDef),[]);
 assert.ok(C.validateDef({metrics:{},benefits:[]}).length>=2);
 assert.match(C.validateDef({metrics:{s:{type:'SALES_VALUE'}},benefits:[{type:'SLAB_FIXED',metric:'zz',slabs:[{from:1,value:1}]}]}).join(),/zz/);
 assert.match(C.validateDef({metrics:{s:{type:'NOPE'}},benefits:[{type:'PER_UNIT',metric:'s',rate:1}]}).join(),/unknown type/);
 assert.match(C.validateDef({metrics:{s:{type:'SALES_VALUE'}},benefits:[{type:'SLAB_FIXED',metric:'s',slabs:[]}]}).join(),/slabs are needed/);
 assert.match(C.validateDef({metrics:{s:{type:'SALES_VALUE'}},benefits:[{type:'SLAB_FIXED',metric:'s',slabs:[{from:1,value:1},{from:1,value:2}]}]}).join(),/two slabs start/);
 assert.match(C.validateDef({metrics:{s:{type:'SALES_VALUE'}},benefits:[{type:'SLAB_FIXED',metric:'s',method:'INCREMENTAL',slabs:[{from:1,value:1}]}]}).join(),/cannot be incremental/);});
T('a broken definition fails loudly instead of paying wrongly',()=>{
 assert.throws(()=>run({metrics:{s:{type:'SALES_VALUE'}},benefits:[{type:'PER_UNIT',metric:'nope',rate:1}]},[]),/unknown metric/);
 assert.throws(()=>run({metrics:{s:{type:'WHAT'}},benefits:[]},[]),/Unknown metric type/);});
console.log('\n'+n+' incentive core tests passed');
