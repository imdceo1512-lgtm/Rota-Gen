import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { tmpdir } from 'node:os';
const req=createRequire(resolve('worker/package.json'));
const {build}=req('esbuild');
import { createTestWorker } from '../worker/test/create-test-worker.mjs';
const script=(await build({entryPoints:['worker/src/edge.ts'],bundle:true,format:'esm',write:false,target:'es2024',external:['cloudflare:*','node:*']})).outputFiles[0].text;
const secret=crypto.randomUUID(),pin=crypto.randomUUID(),adminPin=crypto.randomUUID(),edPin=crypto.randomUUID();
mkdirSync('audit-results',{recursive:true});
const persist=mkdtempSync(resolve(tmpdir(),'rota-db-check-'));
let inspectLocalFile=false;
const mf=createTestWorker({modules:true,resourcePersistencePath:persist,script,compatibilityDate:'2026-12-17',compatibilityFlags:['nodejs_compat'],d1Databases:{DB:'lifecycle-tests-only'},bindings:{SESSION_SECRET:secret,INITIAL_ADMIN_PASSWORD:pin}});
const results=[];
function check(name,expected,observed,ok){results.push({name,expected,observed,status:ok?'PASS':'FAIL'})}
let token;
async function api(path,body,method=body?'POST':'GET',session=token){
  const headers={'Content-Type':'application/json'};
  if(session)headers.Authorization='Bearer '+session;
  const r=await mf.dispatchFetch('http://localhost/api/'+path,{method,headers,body:body?JSON.stringify(body):undefined});
  return {code:r.status,data:await r.json()};
}
try{
  await api('state');
  const db=await mf.getD1Database('DB');

  const user=await db.prepare("SELECT id FROM rota_users WHERE role='super_admin'").first();

  token=(await api('auth/login',{userId:user.id,pin})).data.token;
  if(!token)throw Error('Unable to start local fixture');
  const team='audit-team',q='?team='+team;
  const create=await api('teams',{name:'Audit Team',slug:team,locations:['East','West'],adminName:'Fixture Admin',adminPin});
  const t=await api('teams/'+team,{defaultMorningHeadcount:3,defaultAfternoonHeadcount:5,defaultWeekendMode:'normal',defaultStandby:false},'PUT');
  const cfg=(await api('state'+q)).data.activeTeam;
  const settings=[cfg.defaultMorningHeadcount,cfg.defaultAfternoonHeadcount,cfg.defaultWeekendMode,cfg.defaultStandby];
  check('Create and configure team','201 then 200 with settings 3, 5, normal, standby off',[create.code,t.code,...settings],create.code===201&&t.code===200&&settings.join()==='3,5,normal,false');
  const ta=(await api('auth/login',{name:'Fixture Admin',teamId:team,pin:adminPin})).data.token;
  const newRoster=[{id:'t1',name:'Local A',role:'SME',location:'East'},{id:'t2',name:'Local B',role:'Mid',location:'West'}];
  const put=await api('roster'+q,{roster:newRoster},'PUT',ta);
  const get=(await api('state'+q,undefined,'GET',ta)).data;
  check('Roster replacement and ordering','200 and both member IDs in order',[put.code,get.roster.map(r=>r.id)],put.code===200&&get.roster.map(r=>r.id).join()==='t1,t2');
  const request=await api('access/request'+q,{name:'Local A',memberId:'t1',desiredPin:crypto.randomUUID()},'POST',null);
  const reject=await api('access/reject'+q,{requestId:request.data.id},'POST',ta);
  const reqState=(await api('state'+q,undefined,'GET',ta)).data.accessConfig;
  const declined=reqState.requests[0]?.status;
  check('Decline edit request','Request rejected with no editor created',[request.code,reject.code,declined],declined==='rejected'&&!reqState.admins.some(a=>a.role==='editor'));
  const grant=await api('access/grant'+q,{name:'Local B',memberId:'t2',pin:edPin},'POST',ta);
  const login=await api('auth/login',{teamId:team,name:'Local B',pin:edPin});
  check('Team administrator grants editor access','201 and editor login succeeds',[grant.code,login.code,login.data.user?.role],grant.code===201&&login.data.user?.role==='editor');
  const newPin=crypto.randomUUID(),uid=login.data.user.id;
  const reset=await api('access/reset-pin'+q,{userId:uid,newPin},'POST',ta);
  const prior=(await api('state'+q,undefined,'GET',login.data.token)).data.sessionUser;
  const revised=await api('auth/login',{teamId:team,name:'Local B',pin:newPin});
  check('Admin password reset','Old session loses identity and new login works',[reset.code,!!prior,revised.code],reset.code===200&&!prior&&revised.code===200);
  const record={monthKey:'2027-06',year:2027,monthIndex:5,hasGenerated:true,isPublished:true,grid:{t1:{'2027-06-01':'SLM'},t2:{'2027-06-01':'IAL'}},holidays:{East:[],West:[]},weekends:[],leaveRequests:[],metadata:null,rosterSnapshot:newRoster};
  const backup={roster:newRoster,months:{'2027-06':record}};
  const restored=await api('backup/import'+q,backup,'POST',ta);
  const read=(await api('state'+q,undefined,'GET',ta)).data;
  const same=JSON.stringify(read.months['2027-06']?.grid)===JSON.stringify(record.grid);
  check('Team recovery from valid backup','Grid, roster and import event retained',[restored.code,same,read.roster.length,read.auditLog[0].category],restored.code===200&&same&&read.roster.length===2&&read.auditLog.some(a=>a.action.includes('Imported JSON')));
  const promote=await api('teams/'+team+'/assign-admin',{userId:uid});
  const change=(await api('state'+q)).data.accessConfig.admins;
  check('Replace team administrator','Exactly one admin, previous admin becomes editor',[promote.code,change.map(u=>u.role)],promote.code===200&&change.find(u=>u.id===uid)?.role==='admin'&&change.filter(u=>u.role==='admin').length===1&&change.find(u=>u.name==='Fixture Admin')?.role==='editor');
  // Exercise a one-off access retirement without changing roster or schedule data.
  const fingerprint=async()=>JSON.stringify(await Promise.all(['rota_roster','rota_months'].map(async table=>(await db.prepare('SELECT * FROM '+table+' ORDER BY rowid').all()).results)));
  const beforeRetire=await fingerprint();
  const disabled=await db.prepare("UPDATE rota_users SET pin_hash = '!inactive', token_version = COALESCE(token_version, 1) + 1 WHERE role IN ('admin','editor') AND pin_hash != '!inactive' AND (SELECT COUNT(*) FROM rota_users WHERE role='super_admin')=1 AND (SELECT COUNT(*) FROM rota_users WHERE role IN ('admin','editor'))=2").run();
  const anon=(await api('state'+q,undefined,'GET',null)).data;
  const privileged=(await api('state'+q)).data;
  const oldSessions=await Promise.all([ta,revised.data.token].map(async session=>(await api('state'+q,undefined,'GET',session)).data.sessionUser));
  const inactiveLogin=await api('auth/login',{teamId:team,name:'Local B',pin:newPin});
  const sameRecords=beforeRetire===await fingerprint();
  const inactiveCount=privileged.accessConfig.admins.filter(a=>a.inactive).length;
  check('Suspend two accounts while retaining schedule data','Only Super Admin appears in public login, old sessions revoked and roster unchanged',
    {inactiveCount,sameRecords,oldSessionCount:oldSessions.filter(Boolean).length,oldLogin:inactiveLogin.code},
    disabled.meta.changes===2&&inactiveCount===2&&anon.accessConfig.admins.length===1&&anon.accessConfig.admins[0].role==='super_admin'&&
      oldSessions.every(s=>s===null)&&inactiveLogin.code===401&&sameRecords);
  const fresh=crypto.randomUUID();
  const reactivated=await api('access/reset-pin'+q,{userId:uid,newPin:fresh},'POST',token);
  const freshLogin=await api('auth/login',{teamId:team,name:'Local B',pin:fresh});
  check('Deliberate reactivation on a disposable account','New credential works and stored rota is untouched',
    [reactivated.code,freshLogin.code],reactivated.code===200&&freshLogin.code===200&&beforeRetire===await fingerprint());
  const del=await api('teams/'+team,undefined,'DELETE');
  let remaining=0;
  for(const table of ['rota_teams','rota_months','rota_roster','rota_access_requests','rota_users','rota_audit_log']){
    const row=await db.prepare('SELECT COUNT(*) AS n FROM '+table+' WHERE '+(table==='rota_teams'?'id':'team_id')+'=?').bind(team).first();
    remaining+=row.n;
  }
  const teams=(await api('state')).data.teams;
  check('Disposable team cleanup','No dependent rows survive and original default team remains',[del.code,remaining,teams.length],del.code===200&&remaining===0&&teams.length===1&&teams[0].isDefault);
  try {
    const integrity=await db.prepare('PRAGMA integrity_check').first();
    check('Emulated D1 integrity after lifecycle','SQLite returns ok',integrity,integrity.integrity_check==='ok');
  } catch(error) {
    if(!String(error).includes('SQLITE_AUTH'))throw error;
    // D1 restricts integrity_check. Check its supported quick_check separately.
    const quick=await db.prepare('PRAGMA quick_check').first();
    check('D1 quick check','SQLite quick check returns ok',quick,quick?.quick_check==='ok');
    // The D1 interface restricts PRAGMAs. Inspect only this fixture's own
    // on-disk database, after closing workerd so SQLite has flushed the WAL.
    inspectLocalFile=true;
  }
}finally{
  await mf.dispose();
  try {
    if(inspectLocalFile){
      const found=[];
      for(const file of readdirSync(persist,{recursive:true}).filter(f=>f.endsWith('.sqlite'))){
        const clone=new DatabaseSync(resolve(persist,file),{readOnly:true});
        try {
          if(clone.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='rota_months'").get())
            found.push(...clone.prepare("PRAGMA integrity_check").all().map(row=>row.integrity_check));
        } finally {clone.close()}
      }
      check('Full integrity on the persisted disposable SQLite file','One checked database returns ok',found,found.length===1&&found[0]==='ok');
    }
  } finally {rmSync(persist,{recursive:true,force:true,maxRetries:3})}
  writeFileSync('audit-results/lifecycle.json',JSON.stringify({generatedAt:new Date().toISOString(),results},null,2));
  for(const r of results)console.log(r.status,r.name,JSON.stringify(r.observed));
}
if(results.some(r=>r.status!=='PASS' && r.status!=='BLOCKED'))process.exitCode=1;
