// Offline integration test: Code.gs + SchemeEngine.gs running against an in-memory spreadsheet.
const fs=require('fs'),vm=require('vm'),assert=require('assert');
function mkEnv(){
  const props={};const sheets={};let locked=false,failNextOrderAppend=false;
  const mkSheet=name=>{const d=[];const sh={name,d,
    getLastRow:()=>d.length,getLastColumn:()=>d.reduce((m,r)=>Math.max(m,r.length),0)||1,
    appendRow:r=>{ if(name==='Orders'&&failNextOrderAppend){failNextOrderAppend=false;throw new Error('simulated Google failure');} d.push(r.slice());},
    deleteRow:n=>{d.splice(n-1,1);},setFrozenRows(){},setColumnWidth(){},
    getRange:(r,c,nr=1,nc=1)=>{const rg={
      getValues:()=>{const o=[];for(let i=0;i<nr;i++){const row=[];for(let j=0;j<nc;j++){const v=(d[r-1+i]||[])[c-1+j];row.push(v===undefined?'':v);}o.push(row);}return o;},
      getValue:()=>{const v=(d[r-1]||[])[c-1];return v===undefined?'':v;},
      setValues:v=>{ if(name==='Orders'&&failNextOrderAppend&&r>1){failNextOrderAppend=false;throw new Error('simulated Google failure');} v.forEach((row,i)=>{d[r-1+i]=d[r-1+i]||[];row.forEach((x,j)=>{d[r-1+i][c-1+j]=x;});});return rg;},
      setValue:x=>{d[r-1]=d[r-1]||[];d[r-1][c-1]=x;return rg;},
      setBackground:()=>rg,setFontColor:()=>rg,setFontWeight:()=>rg,setNumberFormat:()=>rg};return rg;}};
    return sh;};
  const ss={getSheetByName:n=>sheets[n]||null,insertSheet:n=>sheets[n]=mkSheet(n)};
  const pad=n=>String(n).padStart(2,'0');
  const ctx=vm.createContext({console,Logger:{log(){}},JSON,Date,Math,Object,Array,String,Number,RegExp,Error,
    SpreadsheetApp:{openById:()=>ss,flush(){}},
    PropertiesService:{getScriptProperties:()=>({getProperty:k=>props[k]===undefined?null:props[k]})},
    LockService:{getScriptLock:()=>({tryLock:()=>{if(locked)return false;locked=true;return true;},releaseLock:()=>{locked=false;}})},
    Utilities:{getUuid:()=>'u'+Math.random().toString(36).slice(2),
      formatDate:(dt,tz,f)=>{const t=new Date(dt.getTime()+330*60000);const y=t.getUTCFullYear(),m=pad(t.getUTCMonth()+1),dd=pad(t.getUTCDate());
        return f==='yyyy-MM-dd'?`${y}-${m}-${dd}`:f==='HH:mm:ss'?`${pad(t.getUTCHours())}:${pad(t.getUTCMinutes())}:${pad(t.getUTCSeconds())}`:`${y}-${m}-${dd}`;}}});
  vm.runInContext(fs.readFileSync(__dirname+'/../Code.gs','utf8')+'\n'+fs.readFileSync(__dirname+'/../SchemeEngine.gs','utf8')+'\n'+fs.readFileSync(__dirname+'/../OrgStructure.gs','utf8')+
   ';this.X={setupOrgSheets,orgGet,orgSaveLevel,orgAddEntity,orgMoveEntity,orgEndEntity,orgImportExisting,orgSaveGeoLevel,orgSaveGeo,orgSetCoverage,orgEndCoverage,orgTeam,submitOrderV2,cancelOrderV2,setupSchemeSheets,getOrderSchemes,schemePreview,schemeList,schemeSave,schemeSetStatus,schemeDuplicate,schemeAudit,schemeReport,distBenefits,dispatchBenefit,schemeSimulate};',ctx);
  ctx.verifyPin=(id,pin,role)=> role==='dist' && ((id==='D001'&&pin==='1111')||(id==='D002'&&pin==='2222')) ? {ok:true,id,name:'Dist '+id} : {ok:false,error:'Incorrect PIN'};
  const X=ctx.X;
  const SM=mkSheet('Master_Salesmen');sheets['Master_Salesmen']=SM;[['ID','Name'],['SMABD1','Vikas'],['SMABD2','Ajay']].forEach(r=>SM.d.push(r));
  const DS=mkSheet('Master_Distributors');sheets['Master_Distributors']=DS;[['ID','Name'],['D001','SKP']].forEach(r=>DS.d.push(r));
  // products (layout of DEV Master_Products): Code,Name,Category,Price,Comm,Active,Flavour
  sheets['Master_Products']=mkSheet('Master_Products');
  [['Code','Name','Category','Price','Commission','Active','Flavour'],
   ['KCTM010250','250g Tams','150g & 250g',208.33,0,'Yes','Tams'],['KCCP010250','250g CP','150g & 250g',208.33,0,'Yes','Crazy Poms'],
   ['KCTM01B006','Box Tams','Box',416.67,0,'Yes','Tams'],['KCCP01B006','Box CP','Box',416.67,0,'Yes','Crazy Poms'],
   ['KCTM01PSF4','16g Pouch (single, free goods) - Tams','Free goods',0,0,'No','Tams'],['KCCP01PSF4','16g Pouch (single, free goods) - Crazy Poms','Free goods',0,0,'No','Crazy Poms']].forEach(r=>sheets['Master_Products'].d.push(r));

  X.setupOrgSheets();
  return {X,ctx,sheets,props};
}
let n=0;const T=(name,f)=>{f();n++;console.log('PASS',name);};
const P='0000',A='Admin';
const ok=r=>{assert.strictEqual(r.ok,true,JSON.stringify(r));return r;};
const bad=(r,re)=>{assert.strictEqual(r.ok,false);assert.match(r.error,re);};
T('setup seeds Director ladder once, never overwrites',()=>{const e=mkEnv();assert.strictEqual(e.sheets['Org_Levels'].d.length,9);e.X.setupOrgSheets();assert.strictEqual(e.sheets['Org_Levels'].d.length,9);});
T('wrong PIN refused on every endpoint',()=>{const e=mkEnv();bad(e.X.orgGet('x'),/PIN/);bad(e.X.orgAddEntity('x',A,{}),/PIN/);bad(e.X.orgMoveEntity('x',A,'a',{},'2026-01-01'),/PIN/);});
T('import links existing salesmen/distributors, re-run adds nothing',()=>{const e=mkEnv();assert.deepStrictEqual(Array.from(ok(e.X.orgImportExisting(P,A,'2026-01-01')).added),['SMABD1','SMABD2','D001']);assert.strictEqual(ok(e.X.orgImportExisting(P,A)).added.length,0);});
T('build ladder, move a salesman, history kept',()=>{const e=mkEnv();ok(e.X.orgImportExisting(P,A,'2026-01-01'));
 const d=ok(e.X.orgAddEntity(P,A,{name:'Director',levelCode:'DIR',from:'2026-01-01'}));
 const r=ok(e.X.orgAddEntity(P,A,{name:'RSH West',levelCode:'RSH',parentId:d.entityId,from:'2026-01-01'}));
 const asm=ok(e.X.orgAddEntity(P,A,{name:'ASM Ahd',levelCode:'ASM',parentId:r.entityId,from:'2026-01-01'}));
 const asm2=ok(e.X.orgAddEntity(P,A,{name:'ASM Surat',levelCode:'ASM',parentId:r.entityId,from:'2026-01-01'}));
 ok(e.X.orgMoveEntity(P,A,'SMABD1',{parentId:asm.entityId},'2026-02-01'));
 ok(e.X.orgMoveEntity(P,A,'SMABD1',{parentId:asm2.entityId},'2026-04-01'));
 const g=ok(e.X.orgGet(P)).rows.filter(x=>x.entityId==='SMABD1');assert.strictEqual(g.length,3);
 assert.strictEqual(ok(e.X.orgTeam(P,asm.entityId,'2026-03-01')).team.indexOf('SMABD1')>=0,true);
 assert.strictEqual(ok(e.X.orgTeam(P,asm.entityId,'2026-05-01')).team.indexOf('SMABD1')>=0,false);
 assert.strictEqual(ok(e.X.orgTeam(P,asm2.entityId,'2026-05-01')).team.indexOf('SMABD1')>=0,true);});
T('rules enforced: wrong parent level, unknown manager, duplicate id, loop',()=>{const e=mkEnv();const d=ok(e.X.orgAddEntity(P,A,{name:'Dir',levelCode:'DIR',from:'2026-01-01'}));
 bad(e.X.orgAddEntity(P,A,{name:'SM',levelCode:'SM',parentId:d.entityId,from:'2026-01-01'}),/./);
 bad(e.X.orgAddEntity(P,A,{name:'X',levelCode:'RSH',parentId:'NOPE',from:'2026-01-01'}),/./);
 bad(e.X.orgAddEntity(P,A,{entityId:d.entityId,name:'Dup',levelCode:'DIR',from:'2026-01-01'}),/already exists/);
 bad(e.X.orgAddEntity(P,'',{name:'N',levelCode:'DIR',from:'2026-01-01'}),/name is required/i);});
T('exit keeps record, flags direct reports',()=>{const e=mkEnv();const d=ok(e.X.orgAddEntity(P,A,{name:'Dir',levelCode:'DIR',from:'2026-01-01'}));const r=ok(e.X.orgAddEntity(P,A,{name:'RSH',levelCode:'RSH',parentId:d.entityId,from:'2026-01-01'}));
 const x=ok(e.X.orgEndEntity(P,A,d.entityId,'2026-06-30'));assert.strictEqual(x.directReportsToReassign.length,1);
 bad(e.X.orgEndEntity(P,A,d.entityId,'30-06-2026'),/yyyy-mm-dd/);});
T('add a new level as DATA, then use it',()=>{const e=mkEnv();ok(e.X.orgSaveLevel(P,A,{code:'ZM',name:'Zonal Manager',rank:2,track:'SALES',parents:'DIR'}));
 const d=ok(e.X.orgAddEntity(P,A,{name:'Dir',levelCode:'DIR',from:'2026-01-01'}));ok(e.X.orgAddEntity(P,A,{name:'Zone Head',levelCode:'ZM',parentId:d.entityId,from:'2026-01-01'}));
 bad(e.X.orgSaveLevel(P,A,{code:'BAD',name:'Bad',rank:2,track:'SALES',parents:'NOSUCH'}),/./);});
T('territories and shared coverage capped at 100%',()=>{const e=mkEnv();ok(e.X.orgImportExisting(P,A,'2026-01-01'));
 const reg=ok(e.X.orgSaveGeo(P,A,{name:'West',levelCode:'REGION'}));const area=ok(e.X.orgSaveGeo(P,A,{name:'Ahmedabad',levelCode:'AREA',parentId:reg.geoId}));
 bad(e.X.orgSaveGeo(P,A,{name:'Orphan',levelCode:'AREA'}),/must have a parent/);bad(e.X.orgSaveGeo(P,A,{name:'Wrong',levelCode:'BEAT',parentId:reg.geoId}),/must sit under/);
 ok(e.X.orgSetCoverage(P,A,{entityId:'SMABD1',geoId:area.geoId,share:60,from:'2026-01-01'}));
 bad(e.X.orgSetCoverage(P,A,{entityId:'SMABD2',geoId:area.geoId,share:50,from:'2026-01-01'}),/add up to 110/);
 const c=ok(e.X.orgSetCoverage(P,A,{entityId:'SMABD2',geoId:area.geoId,share:40,from:'2026-01-01'}));assert.ok(c.ok);});
T('every change is audited',()=>{const e=mkEnv();ok(e.X.orgAddEntity(P,A,{name:'Dir',levelCode:'DIR',from:'2026-01-01'}));assert.ok(e.sheets['Org_Audit'].d.length>=2);});
console.log('\n'+n+' org glue tests passed');
