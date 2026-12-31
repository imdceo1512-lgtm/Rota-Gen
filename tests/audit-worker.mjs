import { createRequire } from 'node:module';
import { mkdtemp, writeFile, mkdir, unlink, rmdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve, join } from 'node:path';

const require = createRequire(resolve('worker/package.json'));
const { build } = require('esbuild');
import { createTestWorker } from '../worker/test/create-test-worker.mjs';
const dir = await mkdtemp(join(tmpdir(), 'rota-security-audit-'));
const script = join(dir, 'worker.mjs');
const results = [];
let mf;
const initialPassword=crypto.randomUUID();
async function check(name, fn) {
  try { const { pass, evidence } = await fn(); results.push({ name, status: pass ? 'PASS' : 'FAIL', evidence }); }
  catch (e) { results.push({ name, status: 'ERROR', evidence: String(e) }); }
}
async function request(path, method = 'GET', body, token, origin = 'https://imdceo1512-lgtm.github.io', raw = false) {
  const headers = { Origin: origin };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (token) headers.Authorization = 'Bearer ' + token;
  const res = await mf.dispatchFetch('https://audit.invalid' + path, {
    method, headers, body: body === undefined ? undefined : raw ? body : JSON.stringify(body),
  });
  const text = await res.text();
  let data; try { data = JSON.parse(text); } catch { data = {}; }
  return { status: res.status, data, headers: res.headers };
}
try {
  const built = await build({ entryPoints: ['worker/src/edge.ts'], bundle: true, format: 'esm',
    platform: 'neutral', target: 'es2024', external: ['cloudflare:*', 'node:*'], write: false });
  await writeFile(script, built.outputFiles[0].contents);
  mf = createTestWorker({ modules: true, modulesRoot: dir, scriptPath: script,
    compatibilityDate: '2026-12-17', compatibilityFlags: ['nodejs_compat'],
    d1Databases: { DB: 'security-audit-isolated' },
    bindings: { INITIAL_ADMIN_PASSWORD:initialPassword, SESSION_SECRET: 'local-test-secret-32-characters-long', ALLOWED_ORIGIN: 'https://imdceo1512-lgtm.github.io' } });
  await check('Unauthenticated draft write denied', async () => {
    const r = await request('/api/months/2027-01', 'PUT', { record: {} });
    return { pass: r.status === 401, evidence: { status: r.status } };
  });
  await check('Forged bearer token denied', async () => {
    const r = await request('/api/roster', 'PUT', { roster: [] }, 'invalid.token');
    return { pass: r.status === 401, evidence: { status: r.status } };
  });
  await check('Fresh database bootstrap requires authorization', async () => {
    const r = await request('/api/bootstrap', 'POST', {
      roster: [{ id: 'audit-1', name: 'Synthetic Member', location: 'Test City', role: 'SME' }],
      months: { '2027-01': { monthKey: '2027-01', year: 2027, monthIndex: 0, isPublished: true, grid: {} } },
    });
    const state = await request('/api/state');
    return { pass: r.status === 401 || r.status === 403, evidence: { status: r.status,
      publicMonthCount: Object.keys(state.data.months ?? {}).length, publicRosterCount: state.data.roster?.length } };
  });
  await check('Disallowed origin is not granted CORS access', async () => {
    const r = await request('/api/state', 'GET', undefined, undefined, 'https://untrusted.invalid');
    const allowed = r.headers.get('Access-Control-Allow-Origin');
    return { pass: allowed !== 'https://untrusted.invalid' && allowed !== '*', evidence: { status: r.status, allowedOrigin: allowed } };
  });
  await check('Malformed JSON returns a client error', async () => {
    const r = await request('/api/auth/login', 'POST', '{', undefined, undefined, true);
    return { pass: r.status >= 400 && r.status < 500, evidence: { status: r.status } };
  });
  let token;
  await check('Only the configured initial administrator credential works', async () => {
    const old = await request('/api/auth/login', 'POST', { name:'Sandeep', pin:'2026' });
    const r = await request('/api/auth/login', 'POST', { name:'Sandeep', pin:initialPassword });
    token = r.data.token;
    return { pass: old.status===401 && r.status===200 && r.data.user?.role==='super_admin',
      evidence:{ retired:old.status, enrolled:r.status, role:r.data.user?.role } };
  });
  await check('Invalid calendar month is rejected', async () => {
    const statuses=[];
    for(const [m,idx] of [['00',-1],['13',12],['99',98],['12',1],['12',11]]) {
      const monthKey='2027-'+m;
      const r=await request('/api/months/'+monthKey,'PUT',{record:{monthKey,year:2027,monthIndex:idx,grid:{},hasGenerated:false,
        holidays:{},weekends:[],leaveRequests:[],metadata:null,isPublished:false}},token);
      statuses.push(r.status);
    }
    return {pass:statuses.join()==='400,400,400,400,200',evidence:{statuses}};
  });
  await check('Draft months remain hidden from anonymous readers', async () => {
    const save = await request('/api/months/2027-02', 'PUT', { record: { monthKey: '2027-02', year: 2027, monthIndex: 1, grid: {}, hasGenerated:false, holidays:{}, weekends:[], leaveRequests:[], metadata:null, isPublished:false } }, token);
    const state = await request('/api/state');
    return { pass: save.status === 200 && !state.data.months?.['2027-02'], evidence: { saveStatus: save.status, visible: Boolean(state.data.months?.['2027-02']) } };
  });
  await check('Stale update is rejected', async () => {
    const r = await request('/api/months/2027-02', 'PUT', { expectedUpdatedAt: '2000-01-01T00:00:00Z',
      record: { monthKey: '2027-02', year: 2027, monthIndex: 1, grid: {}, hasGenerated:false, holidays:{}, weekends:[], leaveRequests:[], metadata:null, isPublished:false } }, token);
    return { pass: r.status === 409, evidence: { status: r.status } };
  });
  const path='/api/months/2027-02';
  const state=async()=> (await request('/api/state','GET',undefined,token)).data;
  const previous=(await state()).months['2027-02'];
  await check('An existing month requires a revision',async()=>{
    const r=await request(path,'PUT',{record:previous},token);
    return {pass:r.status===409,evidence:r.status};
  });
  await check('Concurrent writes commit one change and one audit row',async()=>{
    const before=(await state()).auditLog.length;
    const writes=await Promise.all([2,3].map(morningHeadcount=>request(path,'PUT',{
      record:{...previous,morningHeadcount},expectedUpdatedAt:previous.updatedAt},token)));
    const after=await state();
    const statuses=writes.map(r=>r.status).sort();
    const delta=after.auditLog.length-before;
    return {pass:statuses.join()==='200,409'&&delta===1,evidence:{statuses,delta}};
  });
  await check('Invalid restore leaves the month unchanged',async()=>{
    const before=await state();
    const responses=[];
    for(const patch of [{monthIndex:8},{grid:{invalid:{'2027-02-28':'IM'}}},{grid:[]},{metadata:{warnings:'bad'}},{leaveRequests:[{id:'a',memberId:'unknown',dates:['2027-02-29'],type:'CL'}]}]){
      const r=await request('/api/backup/import','POST',{roster:[],months:{'2027-02':{...previous,...patch}}},token);
      responses.push(r.status);
    }
    const after=await state();
    const same=JSON.stringify(before.months)===JSON.stringify(after.months)&&before.auditLog.length===after.auditLog.length;
    return {pass:same&&responses.every(s=>s===400),evidence:{same,responses}};
  });
  await check('Unknown team cannot update the default team', async()=>{
    const r=await request('/api/roster?team=gone','PUT',{roster:[]},token);
    return {pass:r.status===404,evidence:r.status};
  });
  await check('Publication requires coverage acknowledgement and records authenticated actor',async()=>{
    const current=(await state()).months['2027-02'];
    const payload={record:{...current,hasGenerated:true,isPublished:true,publishedBy:'client'},expectedUpdatedAt:current.updatedAt};
    const rejected=await request(path,'PUT',payload,token);
    const accepted=await request(path,'PUT',{...payload,acknowledgeCoverage:true},token);
    const fresh=await state();
    const audit=fresh.auditLog.find(a=>a.category==='publish');
    const verified=!!audit?.details?.length&&audit.actor===fresh.months['2027-02'].publishedBy&&audit.actor!=='client';
    return {pass:rejected.status===400&&accepted.status===200&&verified,evidence:{before:rejected.status,after:accepted.status,verified}};
  });
  await check('Unversioned deletion and withdrawal cannot remove a published rota',async()=>{
    const del=await request(path,'DELETE',undefined,token);
    const withdraw=await request(path+'/unpublish','POST',{pin:initialPassword,reason:'fixture reason'},token);
    const unchanged=(await state()).months['2027-02'].isPublished;
    return {pass:del.status===409&&withdraw.status===409&&unchanged,evidence:{del:del.status,withdraw:withdraw.status,unchanged}};
  });
  await check('Public state excludes request history and approval metadata',async()=>{
    const created=await request('/api/access/request','POST',{name:'Local member',desiredPin:crypto.randomUUID()});
    const guest=(await request('/api/state')).data;
    const hidden=guest.accessConfig.requests.length===0 && guest.accessConfig.admins.every(a=>!a.approvedBy&&!a.memberId);
    return {pass:created.status===201&&hidden,evidence:{created:created.status,hidden}};
  });
  await check('Server verifies the account and exact published change', async () => {
    const roster = [{id:'audit-1', name:'Synthetic Member', role:'SME', location:'Test City'}];
    const ro = await request('/api/roster', 'PUT', { roster }, token);
    const current = (await state()).months['2027-02'];
    const edit = async (base, code) => request(path, 'PUT', {
      record:{...base, grid:{'audit-1':{'2027-02-01':code}}},
      audit:{actor:'Fake actor',action:'Fake action',details:['Fake details']}, expectedUpdatedAt:base.updatedAt,
      manualSaveReason:'Audit verification change'
    },token);
    const one = await edit(current,'IM');
    const two = await edit((await state()).months['2027-02'],'IA');
    const after = await state();
    const row = after.auditLog.find(a=>a.details?.some(d=>d.includes('2027-02-01 IM → IA')));
    const attributed = row?.actor===after.sessionUser.name && row?.actorRole==='super_admin' && row?.isPostPublish===true;
    const protectedLog = !(await request('/api/state')).data.auditLog.length && !JSON.stringify(after.auditLog).includes('Fake');
    const rosterLogged = after.auditLog.some(a=>a.category==='team'&&a.details?.some(d=>d.includes('Synthetic Member')));
    return {pass:ro.status===200&&one.status===200&&two.status===200&&attributed&&protectedLog&&rosterLogged,
      evidence:{roster:ro.status,first:one.status,second:two.status,attributed,protectedLog,rosterLogged,actual:row?.details}};
  });
  await check('Eight-character password boundary and prior session revocation', async () => {
    const eight=crypto.randomUUID().slice(0,8);
    const change=nextPin=>request('/api/access/password','POST',{currentPin:initialPassword,nextPin},token);
    const six=await change(eight.slice(0,6));
    const seven=await change(eight.slice(0,7));
    const valid=await change(eight);
    const old=await request('/api/state','GET',undefined,token);
    const fresh=await request('/api/auth/login','POST',{name:'Sandeep',pin:eight});
    token=fresh.data.token;
    const newState=await state();
    const priorRejected=!old.data.sessionUser;
    const noSecrets=![eight,initialPassword].some(v=>JSON.stringify(newState.auditLog).includes(v));
    return {pass:six.status===400&&seven.status===400&&valid.status===200&&priorRejected&&fresh.status===200&&noSecrets,
      evidence:{six:six.status,seven:seven.status,eight:valid.status,relogin:fresh.status,priorRejected,noSecrets}};
  });
  await check('Logout invalidates the previous token', async () => {
    const logout = await request('/api/auth/logout', 'POST', undefined, token);
    const r = await request('/api/roster', 'PUT', { roster: [{ id: 'audit-2', name: 'Test', location: 'Test', role: 'SME' }] }, token);
    return { pass: logout.status === 200 && r.status === 401, evidence: { logout: logout.status, previousToken: r.status } };
  });
} catch (e) { results.push({ name: 'Suite startup', status: 'ERROR', evidence: String(e) }); }
finally {
  if (mf) await mf.dispose();
  try { await unlink(script); await rmdir(dir); } catch {}
  await mkdir('audit-results', { recursive: true });
  await writeFile('audit-results/security.json', JSON.stringify({ generatedAt: new Date().toISOString(), results }, null, 2));
  for (const r of results) console.log(r.status, r.name, JSON.stringify(r.evidence));
}
if (results.some(r => r.status !== 'PASS')) process.exitCode = 1;
