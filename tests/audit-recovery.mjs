import {createRequire} from 'node:module';
import {resolve} from 'node:path';
import {writeFile,readFile} from 'node:fs/promises';
import {createTestWorker} from '../worker/test/create-test-worker.mjs';
import {DatabaseSync} from 'node:sqlite';
import assert from 'node:assert/strict';
const root = createRequire(resolve('worker/package.json'));
const {build}=root('esbuild');
const script=(await build({entryPoints:['worker/src/edge.ts'],bundle:true,format:'esm',write:false,target:'es2024',external:['cloudflare:*','node:*']})).outputFiles[0].text;
const session=crypto.randomUUID(),enrollment=crypto.randomUUID(),rotated=crypto.randomUUID();
const make=(name,initial)=>createTestWorker({modules:true,script,compatibilityDate:'2026-12-17',compatibilityFlags:['nodejs_compat'],d1Databases:{DB:name},bindings:{SESSION_SECRET:session,...(initial?{INITIAL_ADMIN_PASSWORD:initial}:{})}});
const results=[];
async function check(name,fn){try{const evidence=await fn();results.push({name,status:'PASS',evidence})}catch(e){results.push({name,status:'FAIL',error:e.name+' at '+e.stack?.split('\n').find(line=>line.includes('audit-recovery'))})}console.log(results.at(-1).status,name)}
async function request(m,path,body,token) {
  const response=await m.dispatchFetch('http://localhost/api/'+path,{method:body?'POST':'GET',headers:{'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{})},body:body?JSON.stringify(body):undefined});
  return {status:response.status,body:await response.json()};
}
const login=(m,pin)=>request(m,'auth/login',{name:'Sandeep',pin});
const tables=['rota_app_meta','rota_teams','rota_users','rota_roster','rota_months','rota_access_requests','rota_audit_log'];
let src,dest,db,clone,original,token,snapshot;
const rows=async database=>Object.fromEntries(await Promise.all(tables.map(async t=>[t,(await database.prepare('SELECT * FROM '+t+' ORDER BY rowid').all()).results])));
const insert=(t,r)=>'INSERT INTO '+t+' ('+Object.keys(r).join(',')+') VALUES ('+Object.values(r).map(()=>'?').join(',')+')';
async function restore(database,data) {
  const commands=tables.map(t=>database.prepare('DELETE FROM '+t));
  for(const t of tables)for(const r of data[t])commands.push(database.prepare(insert(t,r)).bind(...Object.values(r)));
  await database.batch(commands);
}
try {
 src=make('staging-a',enrollment); db=await src.getD1Database('DB');
 await check('Private enrollment and rotation',async()=>{
   const first=await login(src,enrollment);assert.equal(first.status,200);
   const state=await request(src,'state',undefined,first.body.token);
   const account=state.body.sessionUser;
   assert.equal(account.role,'super_admin');
   const change=await request(src,'access/password',{teamId:'db2-oracle',currentPin:enrollment,nextPin:rotated},first.body.token);
   assert.equal(change.status,200);
   const old=await request(src,'state',undefined,first.body.token);
   assert.ok(!old.body.sessionUser);
   assert.equal((await login(src,enrollment)).status,401);
   token=(await login(src,rotated)).body.token;assert.ok(token);
   return 'Old credential and token revoked. New credential accepted.';
 });
 await check('Bootstrap once and preserve records on replay',async()=>{
   const roster=[{id:'staff-1',name:'Sample User',location:'Pune',role:'SME'}];
   const record={monthKey:'2027-02',year:2027,monthIndex:1,hasGenerated:true,isPublished:true,holidays:{Pune:[]},leaveRequests:[],weekends:[],metadata:null,rosterSnapshot:roster,grid:{'staff-1':{'2027-02-01':'IM'}}};
   const a=await request(src,'bootstrap',{roster,months:{'2027-02':record}},token);
   const b=await request(src,'bootstrap',{roster:[],months:{}},token);
   assert.equal(a.status,200);assert.equal(b.body.alreadyBootstrapped,true);
   const audit=await request(src,'access/request',{name:'Sample User',desiredPin:crypto.randomUUID(),teamId:'db2-oracle'});
   assert.equal(audit.status,201);
   snapshot=await rows(db);
   assert.equal(snapshot.rota_months.length,1);assert.equal(snapshot.rota_roster.length,1);
   return Object.fromEntries(tables.map(t=>[t,snapshot[t].length]));
 });
 await check('SQLite full check on the logical D1 copy',async()=>{
   const local=new DatabaseSync(':memory:');
   try {
     local.exec(await readFile('worker/schema.sql','utf8'));
     for(const t of tables)for(const r of snapshot[t])local.prepare(insert(t,r)).run(...Object.values(r));
     const integrity=local.prepare('PRAGMA integrity_check').get().integrity_check;
     assert.equal(integrity,'ok');return {integrity,tables:tables.length};
   } finally {local.close()}
 });
 dest=make('staging-b',undefined);clone=await dest.getD1Database('DB');
 await check('No account without an enrollment binding',async()=>{
   const response=await request(dest,'state');
   assert.equal(response.status,200);original=await rows(clone);assert.equal(original.rota_users.length,0);
   return {users:original.rota_users.length,teams:original.rota_teams.length};
 });
 await check('Restore all tables to independent D1 and verify access',async()=>{
   await restore(clone,snapshot);
   assert.deepEqual(await rows(clone),snapshot);
   const restored=await login(dest,rotated);
   assert.equal(restored.status,200);
   const state=(await request(dest,'state',undefined,restored.body.token)).body;
   assert.equal(state.months['2027-02'].grid['staff-1']['2027-02-01'],'IM');
   assert.equal(state.accessConfig.requests.length,1);
   assert.ok(state.auditLog.length);
   return {tablesMatched:7,accounts:state.accessConfig.admins.length,roster:state.roster.length,months:Object.keys(state.months).length,audit:state.auditLog.length};
 });
 await check('Roll back the disposable restore',async()=>{
   await restore(clone,original);assert.deepEqual(await rows(clone),original);
   assert.equal((await login(dest,rotated)).status,401);
   return {tablesMatched:7,removedAccount:401};
 });
 await check('Four simultaneous sign-ins on loopback',async()=>{
   const begin=performance.now();
   const samples=await Promise.all(Array.from({length:4},async()=>{const start=performance.now();const r=await login(src,rotated);assert.equal(r.status,200);return Math.round(performance.now()-start)}));
   return {wallMs:Math.round(performance.now()-begin),durationsMs:samples,successes:samples.length};
 });
 await check('Moving a roster member preserves the published grid and account links',async()=>{
   const before=(await request(src,'state',undefined,token)).body;
   const member=before.roster[0];
   const second={id:'m-3',name:'Test Lead',location:'Pune',role:'SME'};
   for(const roster of [[member,second],[second,member]]){
     const response=await src.dispatchFetch('http://localhost/api/roster',{
       method:'PUT',headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},
       body:JSON.stringify({roster})
     });
     assert.equal(response.status,200);
     const current=(await request(src,'state',undefined,token)).body;
     assert.deepEqual(current.roster.map(m=>m.id),roster.map(m=>m.id));
     assert.deepEqual(current.months,before.months);
     assert.equal(current.months['2027-02'].grid[member.id]['2027-02-01'],'IM');
     assert.equal(current.sessionUser.memberId,second.id);
   }
   const after=await rows(db);
   assert.deepEqual(after.rota_months,snapshot.rota_months);
   assert.deepEqual(after.rota_users.map(u=>u.member_id),snapshot.rota_users.map(u=>u.member_id));
   return {positions:after.rota_roster.map(r=>r.sort_order),unchangedMonth:true,unchangedAccount:true};
 });
} finally {
 if(src)await src.dispose();if(dest)await dest.dispose();
 await writeFile('audit-results/recovery.json',JSON.stringify({generatedAt:new Date().toISOString(),results},null,2));
}
if(results.some(r=>r.status!=='PASS'))process.exitCode=1;
