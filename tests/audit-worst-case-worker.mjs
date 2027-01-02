// This test has no production client. Every request goes to the disposable local Worker.
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { build } from 'esbuild';
import { createTestWorker } from '../worker/test/create-test-worker.mjs';

const bundle=await build({entryPoints:['worker/src/edge.ts'],bundle:true,write:false,
  format:'esm',target:'es2024',external:['cloudflare:*','node:*']});
const pass=crypto.randomUUID();
const worker=createTestWorker({modules:true,script:bundle.outputFiles[0].text,compatibilityDate:'2026-12-17',
  compatibilityFlags:['nodejs_compat'],d1Databases:{DB:'test-manual-edits'},bindings:{
    INITIAL_ADMIN_PASSWORD:pass,SESSION_SECRET:crypto.randomUUID(),ALLOWED_ORIGIN:'http://127.0.0.1'}});
const results=[];
async function check(name,run) {
  try {
    const evidence=await run();
    results.push({name,status:'PASS',evidence});
    console.log('PASS',name,JSON.stringify(evidence));
  } catch(e) {
    const error=e.message.slice(0,400);
    results.push({name,status:'FAIL',error});
    console.error('FAIL',name,error);
    process.exitCode=1;
  }
}
let token;
async function request(path,method='GET',body,auth=true) {
  const response=await worker.dispatchFetch('http://localhost/api/'+path,{
    method,headers:{'Content-Type':'application/json',...(auth?{Authorization:'Bearer '+token}:{})},
    body:body?JSON.stringify(body):undefined,
  });
  return {status:response.status,body:await response.json()};
}
async function state(auth=true) {
  const reply=await request('state','GET',undefined,auth);
  assert.equal(reply.status,200);
  return reply.body;
}
const roster=['SME','Mid','SME','Junior','Junior','SME','Lead','New Joinee'].map((role,i)=>({
  role,id:'m'+i,name:'Member '+i,location:'City'
}));
const audit={category:'manual_edit',action:'Synthetic manual edit'};
const reason='Emergency coverage under test';
const put=(record,extra={})=>request('months/'+record.monthKey,'PUT',{
  record, expectedUpdatedAt:record.updatedAt, audit, ...extra
});
function fixture(index) {
  const monthKey='2027-'+String(index+1).padStart(2,'0');
  const grid=Object.fromEntries(roster.map(m=>[m.id,{}]));
  const count=new Date(Date.UTC(2027,index+1,0)).getUTCDate();
  for(let day=1;day<=count;day++){
    const iso=monthKey+'-'+String(day).padStart(2,'0'), dow=new Date(iso).getUTCDay();
    const codes=[0,6].includes(dow)?['','','','','IM','IA','','']:['SLM','IML','SLA','IAL','Weekend','Weekend','IA','IA'];
    for(const [i,m] of roster.entries()) grid[m.id][iso]=codes[i];
  }
  return {monthKey,year:2027,monthIndex:index,grid,rosterSnapshot:roster,holidays:{},leaveRequests:[],
    weekends:[],metadata:null,hasGenerated:true,isPublished:true,morningHeadcount:2,afternoonHeadcount:2};
}
try {
  const login=await request('auth/login','POST',{name:'Sandeep',pin:pass},false);
  assert.equal(login.status,200);
  token=login.body.token;
  const initial=Array.from({length:8},(_,i)=>fixture(i+2));
  const [,,may,june,july,august,september,october]=initial;
  function overlap(earlier,later,days){
    for(const m of roster)for(let day=1;day<=days;day++){
      const iso=later.monthKey+'-0'+day;
      earlier.grid[m.id][iso]=later.grid[m.id][iso];
    }
  }
  overlap(may,june,6);
  overlap(june,july,4);
  overlap(august,september,5);
  overlap(september,october,3);
  august.isPublished=false;
  october.isPublished=false;
  september.grid.m6['2027-09-01']='SL';
  // An older shared week has different weekday holders on its two saved copies.
  for(const day of ['2027-05-31','2027-06-01','2027-06-02','2027-06-03','2027-06-04']){
    may.grid.m0[day]='CL';
    may.grid.m2[day]='SLM';
  }
  // Keep all four required roles covered on the day used for the three-month race.
  may.grid.m0['2027-06-01']='SLA';
  const seed=await request('bootstrap','POST',{roster,months:Object.fromEntries(initial.map(r=>[r.monthKey,r]))});
  assert.equal(seed.status,200);
  const date='2027-03-01';
  const march='2027-03';
  const snapshot=async()=>{const s=await state();return {record:s.months[march],auditRows:s.auditLog.length}};
  await check('No reason overrides a weekday morning for a weekend DBA, including a shared week',async()=>{
    const before=await snapshot();
    for(const d of [date,'2027-03-29']) for(const code of ['IM','IML','SLM']){
      const proposed=structuredClone(before.record);
      proposed.grid.m5[d]=code;
      const response=await put(proposed,{manualSaveReason:reason});
      assert.equal(response.status,400);
      assert.match(JSON.stringify(response.body),/cannot work weekday mornings/);
    }
    assert.deepEqual(await snapshot(),before);
    return {blocked:6};
  });
  await check('Rule-overriding manual edits require an approved reason and log every exception',async()=>{
    const before=await snapshot();
    const cases=[
      ['m5',{[date]:'SLM'},'Weekend weekday-role override'],
      ['m5',{[date]:'IML'},'Weekend weekday-role override'],
      ['m5',{[date]:'IM'},'Weekend weekday-role override'],
      ['m5',{[date]:'Gen'},'Weekend weekday-role override'],
      ['m4',{'2027-03-04':'IA'},'Weekend weekday-role override'],
      ['m4',{[date]:'SLA','2027-03-02':'IAL','2027-03-03':'IA'},'Weekend weekday-role override'],
      ['m6',{[date]:'IML'},'Morning role override'],
      ['m7',{[date]:'SLM'},'Morning role override'],
      ['m1',{[date]:'SLM'},'Morning role override'],
    ];
    for(const [id,patch] of cases){
      const r=structuredClone(before.record);
      Object.assign(r.grid[id],patch);
      for(const badReason of [undefined,'   ','ab','x'.repeat(501)]){
        const response=await put(r,{manualSaveReason:badReason});
        assert.equal(response.status,400,id+' '+JSON.stringify(patch)+' '+String(badReason));
      }
    }
    assert.deepEqual(await snapshot(),before);
    // Approving an override with a valid reason succeeds and records both Morning & Weekend overrides in audit
    const overridden=structuredClone(before.record);
    Object.assign(overridden.grid.m1,{[date]:'SLM'});
    Object.assign(overridden.grid.m4,{'2027-03-04':'IA'});
    const ok=await put(overridden,{manualSaveReason:'Emergency override approved'});
    assert.equal(ok.status,200);
    const after=await snapshot();
    assert.equal(after.record.grid.m1[date],'SLM');
    assert.equal(after.record.grid.m4['2027-03-04'],'IA');
    assert.equal(after.record.manualSaveOverride.reason,'Emergency override approved');
    const latestAudit=after.auditRows > before.auditRows ? (await state()).auditLog[0] : null;
    assert.ok(latestAudit?.details?.some(l=>l.includes('Manual save acknowledged: Emergency override approved')));
    assert.ok(latestAudit?.details?.some(l=>l.includes('Morning role override: Member 1')));
    assert.ok(latestAudit?.details?.some(l=>l.includes('Weekend weekday-role override: Member 4')));
    const publicView=await state(false);
    assert.equal(publicView.months[march].manualSaveOverride,undefined);
    assert.equal(JSON.stringify(publicView).includes('Emergency override approved'),false);
    // Revert back cleanly so subsequent tests see clean fixture state
    const reverted=structuredClone(after.record);
    reverted.grid.m1[date]='IML';
    reverted.grid.m4['2027-03-04']='Weekend';
    assert.equal((await put(reverted)).status,200);
    return {guardedWithoutReason:cases.length,approvedOverrideLogged:true};
  });
  await check('A two-person Morning losing one person requires a valid, bounded reason',async()=>{
    const before=await snapshot(),r=structuredClone(before.record);
    r.grid.m1[date]='SL';
    for(const value of [undefined,'   ','ab','x'.repeat(501)]) {
      assert.equal((await put(r,{manualSaveReason:value})).status,400);
    }
    assert.deepEqual(await snapshot(),before);
    return {rejections:4};
  });
  await check('Simultaneous force saves commit one revision and one audit entry',async()=>{
    const before=await snapshot(),r=structuredClone(before.record);
    r.grid.m1[date]='SL';
    const replies=await Promise.all(Array.from({length:8},(_,i)=>put(r,{manualSaveReason:reason+' '+i})));
    assert.deepEqual(replies.map(x=>x.status).sort(),[200,409,409,409,409,409,409,409]);
    const after=await snapshot();
    assert.equal(after.auditRows,before.auditRows+1);
    assert.equal(after.record.manualSaveOverride.reason,reason+' '+replies.findIndex(x=>x.status===200));
    assert.deepEqual(after.record.manualSaveOverride.coverageDates,[date]);
    const publicView=await state(false);
    assert.equal(publicView.months[march].manualSaveOverride,undefined);
    assert.equal(JSON.stringify(publicView).includes(reason),false);
    assert.equal((await put(r,{manualSaveReason:reason})).status,409);
    assert.deepEqual(await snapshot(),after);
    return {attempts:8,committed:1,conflicts:7};
  });
  for (const [key,label,change,extra] of [
    ['2027-04','Clearing a weekday by removing its SLM cell', (r,d)=>delete r.grid.m0[d],{}],
    ['2027-05','Dropping an entire IML row', r=>delete r.grid.m1,{}],
    ['2027-06','Published edits from an older client with no audit category', (r,d)=>{r.grid.m1[d]='SL'}, {audit:undefined}],
    ['2027-07','Replacing a published grid with an empty grid', r=>{r.grid={}},{}],
  ]){
    await check(label+' requires review',async()=>{
      const before=await state();
      const r=structuredClone(before.months[key]);
      const d=Object.keys(r.grid.m0).find(iso=>r.grid.m0[iso]==='SLM');
      change(r,d);
      const response=await put(r,extra);
      assert.equal(response.status,400,'Expected a coverage warning, got HTTP '+response.status);
      const after=await state();
      assert.deepEqual(after.months[key],before.months[key]);
      assert.equal(after.auditLog.length,before.auditLog.length);
      return {rejected:true};
    });
  }
  await check('A later valid manual correction preserves the previous audit event',async()=>{
    const before=await snapshot(),r=structuredClone(before.record);
    r.grid.m1[date]='IML';
    const reply=await put(r);
    assert.equal(reply.status,200);
    const after=await state();
    assert.equal(after.months[march].grid.m1[date],'IML');
    assert.ok(after.auditLog.some(row=>row.details?.some(line=>line.includes(reason))));
    return {saved:true,priorAudit:true};
  });
  await check('Editing shared boundary overflow syncs to adjacent month and lets Draft regeneration inherit saved conflicts',async()=>{
    const beforeAll=await state();
    const marRec=structuredClone(beforeAll.months['2027-03']);
    // 2027-03 ends Wed Mar 31, so 2027-04-01..04 are shared overflow cells with 2027-04
    marRec.grid.m7['2027-04-01']='SL';
    marRec.grid.m4['2027-04-01']='IA'; // Thursday + weekend duty override on 2027-04-03/04
    const marSave=await put(marRec,{manualSaveReason:'Sync boundary and Thursday override test'});
    assert.equal(marSave.status,200);
    assert.ok(marSave.body.syncedMonths?.['2027-04']?.updatedAt);
    const midAll=await state();
    for(const {id} of roster.filter(m=>!['m4','m7'].includes(m.id))){
      assert.deepEqual(midAll.months['2027-04'].grid[id],beforeAll.months['2027-04'].grid[id],id+' was not edited');
    }
    assert.equal(midAll.months['2027-04'].grid.m7['2027-04-01'],'SL');
    assert.equal(midAll.months['2027-04'].grid.m4['2027-04-01'],'IA');
    assert.ok(midAll.auditLog.some(row=>row.monthKey==='2027-04'&&row.action.includes('Synced shared boundary')));
    // Unpublish 2027-04 to Draft and verify regenerating it (with m4 inheriting the already-saved boundary conflict) saves 200
    const unpub=await request('months/2027-04/unpublish','POST',{pin:pass,reason:'Prepare draft regen check',expectedUpdatedAt:midAll.months['2027-04'].updatedAt});
    assert.equal(unpub.status,200);
    const aprDraft=structuredClone((await state()).months['2027-04']);
    aprDraft.grid.m4['2027-04-02']='Weekend'; // unchanged valid cell on non-conflict day; inherited conflict remains on 2027-04-01
    const aprRegen=await request('months/2027-04','PUT',{
      record:aprDraft,
      expectedUpdatedAt:aprDraft.updatedAt,
      audit:{category:'generate',action:'Regenerated 2027-04 preserving shared boundary'},
    });
    assert.equal(aprRegen.status,200);
    return {syncedNext:true,regenInheritedConflictAllowed:true};
  });
  await check('Weekday SLA and IAL losses require an audited reason even at full headcount',async()=>{
    for(const [id,day] of [['m2','2027-03-08'],['m3','2027-03-09']]){
      const before=await snapshot(), r=structuredClone(before.record);
      r.grid[id][day]='IA';
      assert.equal((await put(r)).status,400);
      assert.deepEqual(await snapshot(),before);
      assert.equal((await put(r,{manualSaveReason:reason})).status,200);
      const after=await snapshot();
      assert.deepEqual(after.record.manualSaveOverride.coverageDates,[day]);
      assert.equal(after.auditRows,before.auditRows+1);
    }
    return {reviewed:2};
  });
  await check('A draft syncs only the selected cell to the next published month',async()=>{
    const before=await state(), draft=structuredClone(before.months['2027-08']);
    const iso='2027-09-01';
    draft.grid.m7[iso]='CL';
    const response=await put(draft);
    assert.equal(response.status,200);
    const after=await state(false);
    assert.equal(after.months['2027-08'],undefined);
    const expected=structuredClone(before.months['2027-09'].grid);
    expected.m7[iso]='CL';
    assert.deepEqual(after.months['2027-09'].grid,expected);
    assert.equal(expected.m6[iso],'SL');
    return {selected:1,othersPreserved:true};
  });
  await check('A draft opening edit syncs back to a published month and rejects stale neighbor revisions',async()=>{
    const before=await state(), draft=structuredClone(before.months['2027-10']);
    const iso='2027-10-01', prior=before.months['2027-09'];
    draft.grid.m7[iso]='CL';
    const stale=await put(draft,{expectedAdjacent:{'2027-09':'older'}});
    assert.equal(stale.status,409);
    const unchanged=await state();
    assert.deepEqual(unchanged.months,before.months);
    assert.equal(unchanged.auditLog.length,before.auditLog.length);
    const reply=await put(draft,{expectedAdjacent:{'2027-09':prior.updatedAt}});
    assert.equal(reply.status,200);
    const after=await state();
    assert.equal(after.months['2027-10'].isPublished,false);
    assert.equal(after.months['2027-09'].isPublished,true);
    assert.equal(after.months['2027-09'].updatedAt,reply.body.syncedMonths['2027-09'].updatedAt);
    assert.equal(after.auditLog.length,before.auditLog.length+2);
    assert.equal((await state(false)).months['2027-09'].grid.m7[iso],'CL');
    return {reverse:true,staleRejected:true};
  });
  await check('An automatic save cannot silently remove a published neighbor’s only SLM',async()=>{
    const before=await state(), draft=structuredClone(before.months['2027-08']);
    draft.grid.m0['2027-09-02']='SL';
    const response=await put(draft,{audit:{category:'generate',action:'Regenerate synthetic draft'}});
    assert.equal(response.status,400);
    assert.match(response.body.error,/2027-09-02/);
    assert.deepEqual((await state()).months,before.months);
    return {protected:true};
  });
  await check('Weekend duty synced into an existing morning week is blocked even with approval',async()=>{
    const before=await state(), r=structuredClone(before.months['2027-05']);
    r.grid.m0['2027-06-05']='IM';
    r.grid.m4['2027-06-05']='';
    for(const extra of [{},{manualSaveReason:reason}]){
      const reply=await put(r,extra);
      assert.equal(reply.status,400);
      assert.match(reply.body.error,/cannot work weekday mornings/);
    }
    const after=await state();
    assert.deepEqual(after.months,before.months);
    assert.equal(after.auditLog.length,before.auditLog.length);
    return {blocked:2};
  });
  await check('A single save updates both neighbors and concurrent edits leave no partial changes',async()=>{
    const before=await state(), source=before.months['2027-06'];
    const replies=await Promise.all(['SL','CL'].map(code=>{
      const r=structuredClone(source);
      r.grid.m7['2027-06-01']=code;
      r.grid.m7['2027-07-01']=code;
      return put(r);
    }));
    assert.deepEqual(replies.map(r=>r.status).sort(),[200,409], JSON.stringify(replies.map(r=>r.body.error)));
    const savedCode=replies[0].status===200?'SL':'CL';
    const after=await state();
    for(const [key,day] of [['2027-05','2027-06-01'],['2027-06','2027-06-01'],['2027-06','2027-07-01'],['2027-07','2027-07-01']]){
      assert.equal(after.months[key].grid.m7[day],savedCode);
    }
    assert.equal(after.auditLog.length,before.auditLog.length+3);
    return {commits:1,months:3,auditEntries:3};
  });
  await check('Approving a mirrored CO in a draft cannot authorize publication without earned credit',async()=>{
    const key='2027-10', prior='2027-09', iso='2027-10-01';
    const draft=structuredClone((await state()).months[key]);
    draft.grid.m7[iso]='CO';
    const noReason=await put(draft);
    assert.equal(noReason.status,400);
    assert.match(noReason.body.error,/no earned weekend comp-off/);
    const approved=await put(draft,{manualSaveReason:reason});
    assert.equal(approved.status,200);
    const saved=await state();
    for(const k of [prior,key]) assert.equal(saved.months[k].grid.m7[iso],'CO');
    const publish=record=>put({...record,isPublished:true},{
      audit:{category:'publish',action:'Publish'},acknowledgeCoverage:true
    });
    const blocked=await publish(saved.months[key]);
    assert.equal(blocked.status,400);
    assert.match(blocked.body.error,/no earned weekend comp-off/);
    assert.equal((await state(false)).months[key],undefined);
    const after=await state();
    assert.deepEqual(after.months,saved.months);
    assert.equal(after.auditLog.length,saved.auditLog.length);
    const corrected=structuredClone(after.months[key]);
    corrected.grid.m7[iso]='CL';
    assert.equal((await put(corrected)).status,200);
    assert.equal((await publish((await state()).months[key])).status,200);
    const publicState=await state(false);
    for(const k of [prior,key]) assert.equal(publicState.months[k].grid.m7[iso],'CL');
    return {overrideSaved:true,publishBlocked:true,correctionPublished:true};
  });
  const db=await worker.getD1Database('DB');
  assert.equal((await db.prepare('PRAGMA quick_check').first()).quick_check,'ok');
  await mkdir('audit-results',{recursive:true});
  await writeFile('audit-results/worst-case-worker.json',JSON.stringify({generatedAt:new Date().toISOString(),results},null,2));
} finally {
  await worker.dispose();
}
