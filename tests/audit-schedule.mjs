// Public production is only ever read. All migrations and fixture writes are local.
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { readFile, writeFile } from 'node:fs/promises';
import { createHash, randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { isDeepStrictEqual } from 'node:util';
import { createTestWorker } from '../worker/test/create-test-worker.mjs';

const base = 'audit-results/staging/';
const data = JSON.parse(await readFile(base+'baseline-integrity.json','utf8'));
const check = (ok, msg) => { if (!ok) throw Error(msg); };
const hash = obj => createHash('sha256').update(JSON.stringify(obj)).digest('hex').toUpperCase();
const expected = new Map(data.months.map(m=>[m.month,m]));
const currentPublicOnly = process.argv.includes('--current-public');
const res = await fetch('https://rota-gen-api.imdceo1512.workers.dev/api/state', {redirect:'error',signal:AbortSignal.timeout(20000)});
check(res.ok,'Cannot read live public state');
const {activeTeam,roster,months} = await res.json();
if (!currentPublicOnly) check(Object.keys(months).length === expected.size && roster.length===data.rosterRows,'Published month or roster count changed');
let cells=0;
for(const [key,m] of Object.entries(months)) {
  check(m.isPublished, 'Public state contains an unpublished month');
  if (!currentPublicOnly) check(hash(m.grid)===expected.get(key)?.gridSha256,'Published grid differs from D1 baseline for '+key);
  cells+=Object.values(m.grid).reduce((n,r)=>n+Object.keys(r).length,0);
}
const { build }=createRequire(resolve('worker/package.json'))('esbuild');
const script=(await build({entryPoints:['worker/src/edge.ts'],bundle:true,format:'esm',write:false,target:'es2024',external:['cloudflare:*','node:*']})).outputFiles[0].text;
const initial=randomUUID().slice(0,8);
const mf=createTestWorker({modules:true,script,compatibilityDate:'2026-12-17',compatibilityFlags:['nodejs_compat'],
  d1Databases:{DB:'disposable-rotation-test'},bindings:{SESSION_SECRET:randomUUID(),INITIAL_ADMIN_PASSWORD:initial}});
const sqlite=new DatabaseSync(':memory:');
try {
  const db=await mf.getD1Database('DB');
  const schema=await readFile('worker/schema.sql','utf8');
  sqlite.exec(schema);
  const rows = schema.replace(/^--.*$/gm,'').split(';').map(q=>q.trim()).filter(Boolean).map(q=>db.prepare(q));
  const append=(q,values)=>{sqlite.prepare(q).run(...values);rows.push(db.prepare(q).bind(...values));};
  const team=activeTeam.id,now=new Date().toISOString();
  append('INSERT INTO rota_teams VALUES (?,?,?,?,1,0,?,?,?)',[team,activeTeam.slug,activeTeam.name,JSON.stringify(activeTeam.locations),'{}',now,now]);
  for(const [index,m] of roster.entries())append('INSERT INTO rota_roster VALUES (?,?,?,?,?,?)',[team,m.id,m.name,m.location,m.role,index]);
  for(const [key,m] of Object.entries(months)){
    append('INSERT INTO rota_months VALUES (?,?,?,?,1,?,?,?,?,?,?)',[team,key,m.year,m.monthIndex,m.firstPublishedAt??null,m.firstPublishedBy??null,m.publishedAt??null,m.publishedBy??null,m.updatedAt,JSON.stringify(m)]);
  }
  // Only a synthetic legacy account is used. No credentials or audit records are copied.
  append("INSERT INTO rota_users VALUES ('test-owner',NULL,'Fixture Owner',?,'super_admin',NULL,NULL,NULL,?,1)",['legacy-placeholder',now]);
  await db.batch(rows);
  const snapshot=async()=>Promise.all(['rota_roster','rota_months'].map(async t=>(await db.prepare('SELECT * FROM '+t+' ORDER BY rowid').all()).results));
  const before=await snapshot();
  const state=await (await mf.dispatchFetch('http://localhost/api/state')).json();
  check(isDeepStrictEqual(state.months,months),'Candidate public months differ from the published records');
  check(isDeepStrictEqual(state.roster,roster),'Candidate altered roster or order');
  const signIn=async(pin,nextPin)=>mf.dispatchFetch('http://localhost/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({userId:'test-owner',pin,nextPin})});
  const setup=await signIn(initial);
  check(setup.status===428 && !(await setup.json()).token,'A temporary credential issued a session');
  check((await signIn(initial,initial+'123')).status===400,'Temporary credential reused');
  const permanent=randomUUID().slice(0,8);
  check((await signIn(initial,permanent.slice(0,7))).status===400,'Too-short password accepted');
  const signed=await signIn(initial,permanent);
  check(signed.ok,'Test owner enrollment failed');
  const revision=await db.prepare("SELECT token_version FROM rota_users WHERE id='test-owner'").first();
  check(revision.token_version===3,'Unexpected enrollment version');
  check((await signIn(initial)).status===401 && (await signIn(permanent)).ok,'Password transition failed');
  check(isDeepStrictEqual(before,await snapshot()),'Enrollment touched a stored month or roster row');
  check(sqlite.prepare('PRAGMA integrity_check').get().integrity_check==='ok','Logical copy failed integrity check');
  const evidence={generatedAt:new Date().toISOString(),months:Object.keys(months),members:roster.length,cells,liveWrites:0,baselineCompared:!currentPublicOnly,enrolledLength:permanent.length,sevenRejected:true,gridDigestsMatch:currentPublicOnly?null:true,currentCopyUnchanged:true,publicDataIdentical:true,afterEnrollmentUnchanged:true,logicalSQLiteIntegrity:'ok'};
  await writeFile(base+(currentPublicOnly?'current-public-parity.json':'parity.json'),JSON.stringify(evidence,null,2));
  console.log('PASS',evidence);
} finally {sqlite.close();await mf.dispose()}
