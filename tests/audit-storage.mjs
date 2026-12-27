import {build} from 'esbuild';
import {createRequire} from 'node:module';
import {writeFileSync} from 'node:fs';
import {resolve} from 'node:path';
await build({entryPoints:['src/utils/storage.ts'],platform:'node',format:'cjs',bundle:true,outfile:'audit-results/storage-bundle.cjs'});
const s=createRequire(import.meta.url)(resolve('audit-results/storage-bundle.cjs'));
const results=[],store=new Map();
globalThis.localStorage={getItem:k=>store.get(k)??null,setItem:(k,v)=>store.set(k,v)};
function check(name,expected,observed,pass){results.push({name,expected,observed,status:pass?'PASS':'FAIL'})}
const ro=[{id:'qa',name:'Local QA',role:'SME',location:'North'}];
s.saveRoster(ro,'one');s.saveRoster([],'two');
check('Per-team local roster cache','Team one has one member and team two has none',[s.loadRoster('one').length,s.loadRoster('two').length],s.loadRoster('one').length===1&&s.loadRoster('two').length===0);
store.set('dba_rota_months_v10__one','{');
const bad=s.loadMonthRecords('one');
check('Broken cache JSON','Fall back to an empty record map',bad,Object.keys(bad).length===0);
const old={'2026-11':{monthKey:'2026-11',isPublished:true}};
store.set('dba_rota_months_v9',JSON.stringify(old));
const migrated=s.loadMonthRecords();
check('Read legacy month cache','Previous version is available on first read',Object.keys(migrated),migrated['2026-11']?.isPublished);
s.saveMonthRecords({});
const cleared=Object.keys(s.loadMonthRecords());
check('Explicit empty cache after a legacy upgrade','An empty current version stays empty',cleared,!cleared.length);
s.saveAuditLog(Array.from({length:350},(_,i)=>({id:String(i)})),'one');
const count=s.loadAuditLog('one').length;
check('Local audit history cap','Only the first 300 records retained',count,count===300);
globalThis.localStorage.setItem=()=>{throw new DOMException('Full','QuotaExceededError')};
let signalled=false;
try{signalled=s.saveRoster(ro,'three')===false}catch{signalled=true}
const saved=s.loadRoster('three').length;
check('Storage quota failure','Caller gets a failure signal and can warn the user',{signalled,saved},signalled&&saved===0);
const account = s.normalizeAccessConfig({admins:[{id:'ed',name:'Sandeep',role:'editor',teamId:'other',pin:'old'}]});
const first=account.admins[0];
check('Account display follows the server role','Name alone never grants the administrator label and cached PIN is empty',
  {role:first.role,team:first.teamId,pinEmpty:!first.pin},account.admins.length===1&&first.role==='editor'&&first.teamId==='other'&&!first.pin);
writeFileSync('audit-results/storage.json',JSON.stringify({generatedAt:new Date().toISOString(),results},null,2));
for(const r of results)console.log(r.status,r.name,JSON.stringify(r.observed));
if(results.some(r=>r.status!=='PASS'))process.exitCode=1;
