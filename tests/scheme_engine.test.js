const fs=require('fs'),vm=require('vm'),assert=require('assert');
const ctxv=vm.createContext({console});vm.runInContext(fs.readFileSync(__dirname+'/../SchemeEngine.gs','utf8')+
 ';this.E={evaluateSchemes,countConfirmedOrdersInMonth,RuleCore,TradeScheme,budgetDecide,benefitDispatch,benefitCancel,benefitPending};',ctxv);
const {evaluateSchemes:ev,countConfirmedOrdersInMonth:cnt,RuleCore}=ctxv.E;
const P={KCTM01B006:{flavour:'Tams',group:'20g Box',price:416.67},KCCP01B006:{flavour:'Crazy Poms',group:'20g Box',price:416.67},
 KCTM010250:{flavour:'Tams',price:208.33},KCCP010250:{flavour:'Crazy Poms',price:208.33},
 KCTM01B007:{flavour:'Tams',price:416.67},
 PCH_TM:{flavour:'Tams',price:8.33},PCH_CP:{flavour:'Crazy Poms',price:8.33},PCH10:{flavour:'Tams',price:8.33}};
const BOX='01B00[67]$';
const S1={code:'S1',name:'250g Pouch Rs40 off',status:'Active',priority:10,version:1,start:'2026-12-01',end:'2027-03-31',scopes:[],
 rule:{benefits:[{type:'DISCOUNT_PER_UNIT',match:{skuRegex:'010250$'},amount:40}]}};
const S2={code:'S2',name:'Box combo',status:'Active',priority:20,version:1,scopes:[],
 rule:{conditions:{fact:'distinctFlavours',match:{skuRegex:BOX},op:'>=',value:2},
 benefits:[{type:'FREE_PER_BOX_IN_FLAVOUR_PAIR',match:{skuRegex:BOX},perBox:2,rewardBySourceRegex:[{skuRegex:'01B00[67]$',suffix:'01PSF4'},{skuRegex:'01B001$',suffix:'01PSF2'}]}]}};
const S3={code:'S3',name:'2nd order bonus',status:'Active',priority:30,version:1,scopes:[],
 rule:{conditions:{all:[{fact:'orderNumberInMonth',op:'==',value:2},{fact:'distinctFlavours',match:{skuRegex:BOX},op:'>=',value:2}]},
 benefits:[{type:'FREE_FIXED',rewardSku:'KCTM01PSF4',qty:10}]}};
const mk=(items,x={})=>Object.assign({oid:'O1',smId:'SMABD1',distributor:'D001',bid:'BP0001',date:'2026-12-22',items},x);
const it=(code,qty)=>({code,qty,price:P[code].price});
const base=(sch,extra={})=>Object.assign({schemes:sch,products:P,orderCountInMonth:0},extra);
let n=0;const T=(name,f)=>{f();n++;console.log('PASS',name)};

T('S1: Rs40 per 250g pouch, all flavours',()=>{
 const r=ev(mk([it('KCTM010250',10),it('KCCP010250',5)]),base([S1]));
 assert.equal(r.totals.discount,600); assert.equal(r.applied[0].discountLines.length,2);});
T('S1: effective price 208.33-40=168.33',()=>assert.equal(RuleCore.round2(208.33-40),168.33));
T('S2: Tams box + CP box => 2 free each (4)',()=>{
 const r=ev(mk([it('KCTM01B006',1),it('KCCP01B006',1)]),base([S2]));
 assert.equal(r.totals.freeQty,4);
 const f=r.applied[0].freeLines; assert.deepEqual(f.map(x=>[x.rewardSku,x.qty]).sort(),[['KCCP01PSF4',2],['KCTM01PSF4',2]]);});
T('S2: mixed sizes - free pouch size follows each box',()=>{P.KCCP01B001={flavour:'Crazy Poms',price:416.67};
 const S2b=JSON.parse(JSON.stringify(S2));S2b.rule.conditions.match.skuRegex='01B00[1679]$';S2b.rule.benefits[0].match.skuRegex='01B00[1679]$';
 const r=ev(mk([{code:'KCTM01B006',qty:1,price:416.67},{code:'KCCP01B001',qty:1,price:416.67}]),base([S2b]));
 assert.deepEqual(r.applied[0].freeLines.map(x=>[x.rewardSku,x.qty]).sort(),[['KCCP01PSF2',2],['KCTM01PSF4',2]]);});
T('S2: two boxes SAME flavour => no benefit',()=>{
 const r=ev(mk([it('KCTM01B006',2)]),base([S2])); assert.equal(r.applied.length,0);assert.equal(r.skipped[0].reason,'Conditions not met');});
T('S2: refill pack counts as box',()=>{
 const r=ev(mk([it('KCTM01B007',1),it('KCCP01B006',1)]),base([S2])); assert.equal(r.totals.freeQty,4);});
T('S2: 3 Tams + 1 CP => only ONE pair set (documented rule)',()=>{
 const r=ev(mk([it('KCTM01B006',3),it('KCCP01B006',1)]),base([S2])); assert.equal(r.totals.freeQty,4);});
T('S3: first order of month => none',()=>{
 const r=ev(mk([it('KCTM01B006',1),it('KCCP01B006',1)]),base([S3],{orderCountInMonth:0})); assert.equal(r.applied.length,0);});
T('S3: second order => 10 free',()=>{
 const r=ev(mk([it('KCTM01B006',1),it('KCCP01B006',1)]),base([S3],{orderCountInMonth:1})); assert.equal(r.totals.freeQty,10);});
T('S3: third order => none',()=>{
 const r=ev(mk([it('KCTM01B006',1),it('KCCP01B006',1)]),base([S3],{orderCountInMonth:2})); assert.equal(r.applied.length,0);});
T('Order count ignores Cancelled + other months + same order',()=>{
 const rows=[{oid:'A',bid:'B1',status:'Pending',date:'2026-12-03'},{oid:'A',bid:'B1',status:'Pending',date:'2026-12-03'},
  {oid:'B',bid:'B1',status:'Cancelled',date:'2026-12-05'},{oid:'C',bid:'B1',status:'Pending',date:'2026-11-30'},
  {oid:'D',bid:'B2',status:'Pending',date:'2026-12-06'},{oid:'THIS',bid:'B1',status:'Pending',date:'2026-12-22'}];
 assert.equal(cnt(rows,'B1','2026-12','THIS'),1);});
T('S2 + S3 BOTH apply, plus S1 independent',()=>{
 const r=ev(mk([it('KCTM01B006',1),it('KCCP01B006',1),it('KCTM010250',2)]),base([S1,S2,S3],{orderCountInMonth:1}));
 assert.deepEqual(r.applied.map(a=>a.scheme),['S1','S2','S3']); assert.equal(r.totals.freeQty,14); assert.equal(r.totals.discount,80);});
T('Expired / not started / inactive schemes skipped with reason',()=>{
 const r=ev(mk([it('KCTM010250',1)],{date:'2027-04-01'}),base([S1])); assert.match(r.skipped[0].reason,/Expired/);
 const r2=ev(mk([it('KCTM010250',1)],{date:'2026-11-30'}),base([S1])); assert.match(r2.skipped[0].reason,/Not started/);
 const r3=ev(mk([it('KCTM010250',1)]),base([Object.assign({},S1,{status:'Suspended'})])); assert.match(r3.skipped[0].reason,/not active/);});
T('Scope: include distributor / exclude retailer',()=>{
 const sc=Object.assign({},S1,{scopes:[{type:'DISTRIBUTOR',value:'D002',mode:'INCLUDE'}]});
 assert.match(ev(mk([it('KCTM010250',1)]),base([sc])).skipped[0].reason,/Out of scope/);
 const sc2=Object.assign({},S1,{scopes:[{type:'DISTRIBUTOR',value:'D001',mode:'INCLUDE'},{type:'RETAILER',value:'BP0001',mode:'EXCLUDE'}]});
 assert.match(ev(mk([it('KCTM010250',1)]),base([sc2])).skipped[0].reason,/Excluded/);
 const sc3=Object.assign({},S1,{scopes:[{type:'SALESMAN',value:'SMABD1',mode:'INCLUDE'}]});
 assert.equal(ev(mk([it('KCTM010250',1)]),base([sc3])).applied.length,1);});
T('Exclusive group: higher priority wins, conflict reported',()=>{
 const a=Object.assign({},S1,{code:'A',priority:1,exclusiveGroup:'G'}),b=Object.assign({},S1,{code:'B',priority:2,exclusiveGroup:'G'});
 const r=ev(mk([it('KCTM010250',1)]),base([b,a])); assert.deepEqual(r.applied.map(x=>x.scheme),['A']); assert.equal(r.conflicts[0].scheme,'B');});
T('Budget: allows until exhausted, never negative',()=>{
 const s=Object.assign({},S1,{budget:100});
 assert.equal(ev(mk([it('KCTM010250',2)]),base([s],{budgetUsed:{S1:0}})).applied.length,1);   // cost 80
 const r=ev(mk([it('KCTM010250',2)]),base([s],{budgetUsed:{S1:30}})); assert.equal(r.applied.length,0); assert.match(r.skipped[0].reason,/Budget exhausted/);});
T('Slab RETROSPECTIVE vs INCREMENTAL + next slab',()=>{
 const slabs=[{from:10,pct:2},{from:20,pct:4}];
 const mkS=m=>({code:'SL',name:'slab',status:'Active',priority:5,version:1,scopes:[],rule:{benefits:[{type:'SLAB_PERCENT',match:{skuRegex:'010250$'},metric:'qty',method:m,slabs}]}});
 const ro=ev(mk([it('KCTM010250',25)]),base([mkS('RETROSPECTIVE')])); // 25 x 208.33 x 4%
 assert.equal(ro.applied[0].totalDiscount,RuleCore.round2(25*208.33*0.04));
 const inc=ev(mk([it('KCTM010250',25)]),base([mkS('INCREMENTAL')])); // 10@2% + 5@4%  of units above
 assert.equal(inc.applied[0].totalDiscount,RuleCore.round2(((20-10)*0.02+(25-20)*0.04)*208.33));
 const near=ev(mk([it('KCTM010250',12)]),base([mkS('RETROSPECTIVE')])); assert.equal(near.applied[0].slab.next.from,20);});
T('Offline order flagged provisional "Scheme to be confirmed"',()=>{
 const r=ev(mk([it('KCTM010250',1)],{offline:true}),base([S1])); assert.equal(r.provisional,true); assert.equal(r.banner,'Scheme to be confirmed');});
T('Deterministic + does not mutate inputs; version in result',()=>{
 const o=mk([it('KCTM010250',3)]),c=base([S1]),a=JSON.stringify(o)+JSON.stringify(c);
 const r1=ev(o,c),r2=ev(o,c); assert.deepEqual(r1,r2); assert.equal(JSON.stringify(o)+JSON.stringify(c),a); assert.equal(r1.applied[0].version,1);});
T('Unknown rule type fails loudly (no silent wrong discount)',()=>{
 const bad=Object.assign({},S1,{rule:{benefits:[{type:'NOPE'}]}}); assert.throws(()=>ev(mk([it('KCTM010250',1)]),base([bad])),/Unknown benefit/);});
T('Extra scheme type: buy 2 boxes (any flavour) -> 2 free, repeats per 2 boxes',()=>{
 const S4={code:'S4',name:'Buy 2 boxes',status:'Active',priority:40,version:1,scopes:[],rule:{conditions:{fact:'qty',match:{skuRegex:BOX},op:'>=',value:2},
  benefits:[{type:'FREE_PER_N_UNITS',match:{skuRegex:BOX},perUnits:2,free:2,rewardBySourceRegex:[{skuRegex:'01B00[67]$',suffix:'01PSF4'}]}]}};
 assert.equal(ev(mk([it('KCTM01B006',2)]),base([S4])).totals.freeQty,2);
 assert.equal(ev(mk([it('KCTM01B006',1),it('KCCP01B006',1)]),base([S4])).totals.freeQty,2);   // any flavour
 assert.equal(ev(mk([it('KCTM01B006',5)]),base([S4])).totals.freeQty,4);                      // 2 sets, remainder earns none
 assert.equal(ev(mk([it('KCTM01B006',1)]),base([S4])).applied.length,0);
 const once=JSON.parse(JSON.stringify(S4));once.rule.benefits[0].repeat=false;
 assert.equal(ev(mk([it('KCTM01B006',6)]),base([once])).totals.freeQty,2);});
T('Scheme with nothing to give is skipped, not listed as applied (live DEV test finding)',()=>{
 const r=ev(mk([it('KCTM01B006',1),it('KCCP01B006',1)]),base([S1,S2]));
 assert.deepEqual(r.applied.map(a=>a.scheme),['S2']); assert.equal(r.skipped[0].reason,'No qualifying products in order');});
const {budgetDecide:bd,benefitDispatch:bdsp,benefitCancel:bcan}=ctxv.E;
// simulate the serialized lock: each call sees the rows written by the previous one
const run=(rows,req)=>{const d=bd(rows,req);if(d.action==='APPEND')rows.push(d.row);return d;};
T('Ledger: same requestId retried 5x => counted once',()=>{const rows=[];const r=[1,2,3,4,5].map(()=>run(rows,{requestId:'R1',scheme:'S',type:'RESERVE',amount:100,budget:500,orderId:'O'}));
 assert.equal(rows.length,1);assert.deepEqual(r.map(x=>x.action),['APPEND','DUPLICATE','DUPLICATE','DUPLICATE','DUPLICATE']);});
T('Ledger: 40 different requests x50 vs budget 1000 => exactly 20 accepted, total 1000',()=>{const rows=[];let ok=0;
 for(let i=0;i<40;i++){if(run(rows,{requestId:'U'+i,scheme:'S',type:'RESERVE',amount:50,budget:1000,orderId:'O'+i}).action==='APPEND')ok++;}
 assert.equal(ok,20);assert.equal(rows.reduce((s,r)=>s+r.amount,0),1000);});
T('Ledger: release frees budget exactly once (idempotent), reserve cannot be released twice',()=>{const rows=[];
 run(rows,{requestId:'A',scheme:'S',type:'RESERVE',amount:600,budget:1000,orderId:'O1'});
 assert.equal(run(rows,{requestId:'B',scheme:'S',type:'RESERVE',amount:600,budget:1000,orderId:'O2'}).action,'REJECT');
 assert.equal(run(rows,{requestId:'A',scheme:'S',type:'RELEASE'}).action,'APPEND');
 assert.equal(run(rows,{requestId:'A',scheme:'S',type:'RELEASE'}).action,'DUPLICATE');
 assert.equal(run(rows,{requestId:'B',scheme:'S',type:'RESERVE',amount:600,budget:1000,orderId:'O2'}).action,'APPEND');
 assert.equal(run(rows,{requestId:'Z',scheme:'S',type:'RELEASE'}).action,'REJECT');});
T('Ledger: failed order => release restores budget; budget never negative',()=>{const rows=[];
 run(rows,{requestId:'X',scheme:'S',type:'RESERVE',amount:1000,budget:1000,orderId:'O'});run(rows,{requestId:'X',scheme:'S',type:'RELEASE'});
 const used=rows.reduce((s,r)=>s+(r.type==='RESERVE'?r.amount:-r.amount),0);assert.equal(used,0);});
T('Free goods: partial dispatch keeps the rest pending (benefit never disappears)',()=>{
 let r={earned:10,dispatched:0,cancelled:0};r=bdsp(r,6).row;assert.equal(ctxv.E.benefitPending(r),4);
 assert.equal(bdsp(r,5).ok,false);r=bdsp(r,4).row;assert.equal(ctxv.E.benefitPending(r),0);assert.equal(bdsp(r,1).ok,false);});
T('Free goods: cancel needs approver and cannot exceed pending',()=>{
 const r={earned:10,dispatched:6,cancelled:0};assert.equal(bcan(r,2,'').ok,false);assert.equal(bcan(r,5,'Owner').ok,false);
 const c=bcan(r,4,'Owner');assert.equal(c.ok,true);assert.equal(ctxv.E.benefitPending(c.row),0);});
console.log('\n'+n+' tests passed');
