import { createRequire } from 'node:module';
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
const a=createRequire(import.meta.url)(resolve('audit-results/engine-bundle.cjs'));
const results=[];
function test(name,expected,run){
  try{const [pass,observed]=run();results.push({name,expected,status:pass?'PASS':'FAIL',observed});}
  catch(e){results.push({name,expected,status:'ERROR',observed:String(e)})}
}
const roster=Array.from({length:24},(_,i)=>({id:'r'+i,name:'Member '+i,role:i<10?'SME':i<15?'Mid':i<21?'Junior':['Sub Junior','Lead','New Joinee'][i-21],location:i%2?'East':'West'}));
const run=(m=2,options={})=>{
  const days=a.getExtendedMonthDays(2027,m),weekends=a.buildWeekendsForMonth(2027,m);
  const input={roster,days,weekends,holidays:{West:[],East:[]},leaveRequests:[],...options};
  const {grid,metadata,extremeOverrides}=a.generateRota(input);
  return {...input,grid,metadata,extremeOverrides};
};
for (const [mode,staff] of [['minimal',2],['reduced',3],['normal',4]]) for(const standby of [false,true]){
  test(mode+' weekends with standby '+(standby?'on':'off'),staff+' active staff, '+Number(standby)+' standby, one SME on each shift',()=>{
    const weekends=a.buildWeekendsForMonth(2027,2).map(w=>({...w,mode,enableStandby:standby}));
    const {days,grid}=run(2,{weekends}); const daily=days.filter(d=>d.isWeekend).map(d=>{
      let workers=roster.filter(r=>a.isActiveWorkingShift(grid[r.id][d.iso]));
      return [workers.length,roster.filter(r=>grid[r.id][d.iso]==='STANDBY').length,...[a.isMorningShift,a.isAfternoonShift].map(fn=>workers.some(r=>r.role==='SME'&&fn(grid[r.id][d.iso])))];
    });
    const bad=daily.filter(([n,s,im,ia])=>n!==staff||s!==Number(standby)||!im||!ia);
    return [!bad.length,{days:daily.length,mismatches:bad.length,patterns:[...new Set(daily.map(x=>x.join('/')))]}];
  });
}
test('Role restrictions across one year','No ineligible weekend assignments or non-SME SLM',()=>{
  let bad=[],cells=0;for(let m=0;m<12;m++){const {days,grid}=run(m);for(const r of roster)for(const d of days){
    const c=grid[r.id][d.iso];cells++;
    if((c==='SLM'&&r.role!=='SME')||(['Sub Junior','Lead','New Joinee'].includes(r.role)&& (c==='STANDBY'||(d.isWeekend&&a.isActiveWorkingShift(c)))))bad.push([r.role,d.iso,c]);
  }}return [!bad.length,{cells,exceptions:bad.length}];
});
test('Fixed-input repeatability','Same output grid on a second run',()=>{
  const r=run(),r2=run();return [JSON.stringify(r.grid)===JSON.stringify(r2.grid),'Compared 24 rows over 35 dates'];
});
test('Holiday before leave','Same date gives H in the holiday city and CL elsewhere',()=>{
  const d='2027-03-10';const x=run(2,{holidays:{East:[],West:[d]},leaveRequests:['r0','r1'].map(memberId=>({memberId,id:memberId,dates:[d],type:'CL'}))});
  return [x.grid.r0[d]==='H'&&x.grid.r1[d]==='CL',[x.grid.r0[d],x.grid.r1[d]]];
});
test('Mixed leave','Holiday, one carried credit, then casual leave',()=>{
  const dates=['2027-03-01','2027-03-02','2027-03-03'];
  const x=run(2,{carryOver:{r0:{...a.emptyCarryOver(),pendingCO:1}},holidays:{East:[],West:[dates[0]]},leaveRequests:[{id:'a',memberId:'r0',dates,type:'Mixed (Auto)'}]});
  const codes=dates.map(d=>x.grid.r0[d]);return [codes.join()==='H,CO,CL',codes];
});
test('Saturday and Sunday leave','No weekend work or standby',()=>{
  const dates=['2027-03-06','2027-03-07'];const x=run(2,{leaveRequests:[{id:'a',memberId:'r0',dates,type:'CL'}]});
  const codes=dates.map(d=>x.grid.r0[d]);return [codes.every(c=>c===''),codes];
});
test('Explicit recovery day and holiday reference','CO, H and source date kept',()=>{
  const x=run(2,{carryOver:{r0:{...a.emptyCarryOver(),pendingCO:1}},leaveRequests:[{id:'a',memberId:'r0',dates:['2027-03-02'],type:'CO'},{id:'b',memberId:'r0',dates:['2027-03-03'],type:'Holiday Off (H)',holidayRefDate:'2027-02-22'}]});
  const vals=[x.grid.r0['2027-03-02'],x.grid.r0['2027-03-03'],x.metadata.holidayRefCells.r0['2027-03-03']];return [vals.join()==='CO,H,2027-02-22',vals];
});
test('Pending credit arithmetic','2 carried + 1 worked holiday - 1 redemption = 2',()=>{
  const s=a.computeMemberStats(roster.slice(0,1),a.getMonthDays(2027,2),{r0:{'2027-03-02':'IM','2027-03-03':'CO'}},{West:['2027-03-02']},{redeemedCOCells:{r0:{'2027-03-03':true}}},{r0:{pendingCO:2}})[0];
  return [s.pendingCO===2&&s.coTaken===1&&s.holidayShifts===1,{pending:s.pendingCO,taken:s.coTaken,holiday:s.holidayShifts}];
});
test('Pending CO with no prior credit','Zero opening balance and no holiday earnings must not create a redemption',()=>{
  const d='2027-03-02';const x=run(2,{leaveRequests:[{id:'a',memberId:'r0',dates:[d],type:'Redeem Pending CO'}]});
  const s=a.computeMemberStats(roster,x.days,x.grid,x.holidays,x.metadata)[0];
  return [!x.metadata.redeemedCOCells.r0[d],{code:x.grid.r0[d],markedRedeemed:!!x.metadata.redeemedCOCells.r0[d],net:s.monthNetPendingCO,ending:s.pendingCO}];
});
test('Weekend straddling two months','One weekend block and two working days',()=>{
  const months={};for(const [m,key,d] of [[0,'2026-01','2026-01-31'],[1,'2026-02','2026-02-01']])months[key]={year:2026,monthIndex:m,hasGenerated:true,holidays:{},grid:{r0:{[d]:'IM'}}};
  const v=a.computeCarryOver(roster.slice(0,1),months,2026,2).r0;
  return [v.weekendBlocks===1&&v.weekendShifts===2,{days:v.weekendShifts,blocks:v.weekendBlocks}];
});
test('Historical location snapshot','Prior holiday credit still counts after a location change',()=>{
  const rec={year:2027,monthIndex:2,hasGenerated:true,rosterSnapshot:roster.slice(0,1),holidays:{West:['2027-03-01']},grid:{r0:{'2027-03-01':'IM'}}};
  const v=a.computeCarryOver([{...roster[0],location:'East'}],{'2027-03':rec},2027,3).r0;
  return [v.pendingCO===1,v.pendingCO];
});
test('Real calendar spillover across year','December overflow cells match January grid',()=>{
  const dec=run(11),co=a.computeCarryOver(roster,{'2027-12':{...dec,year:2027,monthIndex:11,hasGenerated:true}},2028,0);
  const jan=a.generateRota({roster,days:a.getExtendedMonthDays(2028,0),weekends:a.buildWeekendsForMonth(2028,0),holidays:dec.holidays,leaveRequests:[],carryOver:co});
  let mismatches=0,total=0;for(const d of dec.days.filter(x=>x.isOverflow))for(const r of roster){total++;if(dec.grid[r.id][d.iso]!==jan.grid[r.id][d.iso])mismatches++;}
  return [total>0&&!mismatches,{total,mismatches}];
});
test('Configured headcount','At least three morning and five afternoon staff on weekdays with ample supply',()=>{
  const x=run(2,{morningHeadcount:3,afternoonHeadcount:5});
  const days=a.computeDayCoverage(roster,x.days,x.grid,3,5).filter((c,i)=>!x.days[i].isWeekend);
  const bad=days.filter(c=>c.imCount<3||c.iaCount<5);
  return [!bad.length,{weekdays:days.length,short:bad.length}];
});
test('Weekend reporting when a shift is missing','Critical warning when only morning is filled',()=>{
  const d=a.getMonthDays(2027,2).filter(d=>d.isSaturday)[0],v=a.computeDayCoverage(roster,[d],{r0:{[d.iso]:'IM'}})[0];
  return [v.isCritical&&v.warnings.includes('No IA coverage'),v.warnings];
});
const db=new DatabaseSync(':memory:');
test('Schema install and repeat','Seven tables, three named indexes, integrity ok',()=>{
  const sql=readFileSync('worker/schema.sql','utf8');db.exec(sql);db.exec(sql);
  const tables=db.prepare("SELECT COUNT(*) n FROM sqlite_master WHERE type='table'").get().n;
  const indexes=db.prepare("SELECT COUNT(*) n FROM sqlite_master WHERE name LIKE 'idx_rota_%'").get().n;
  const integrity=db.prepare('pragma integrity_check').get().integrity_check;
  return [tables===7&&indexes===3&&integrity==='ok',{tables,indexes,integrity}];
});
test('Composite roster uniqueness','Repeated ID can belong to different teams but cannot appear twice in one team',()=>{
  const p=db.prepare("INSERT INTO rota_roster VALUES(?, 'x','Label','Test','SME',1)");
  p.run('t1');p.run('t2');let rejected=false;try{p.run('t1')}catch{rejected=true}
  return [rejected,{rejected,rows:db.prepare('select count(*) n from rota_roster').get().n}];
});
test('Restore rollback simulation','Original rows survive failed transaction after rollback',()=>{
  db.exec('BEGIN; DELETE FROM rota_roster;');let failed=false;
  try{db.exec("INSERT INTO rota_roster VALUES ('t1',NULL,'Test','West','SME',1)")}catch{failed=true}finally{db.exec('ROLLBACK')}
  const n=db.prepare('select count(*) n from rota_roster').get().n;return [failed&&n===2,{failed,after:n}];
});
test('User role validity','Invalid role rejected by SQL constraint',()=>{
  let rejected=false;try{db.exec("INSERT INTO rota_users (id,name,pin_hash,role,created_at) VALUES ('x','QA','fixture','unknown','2026-01-01')")}catch{rejected=true}
  return [rejected,{rejected}];
});
test('Published month query plan','Uses published-month index',()=>{
  const detail=db.prepare("EXPLAIN QUERY PLAN SELECT * FROM rota_months WHERE team_id='t1' AND is_published=1 ORDER BY month_key").all().map(x=>x.detail);
  return [detail.some(x=>x.includes('idx_rota_months_pub')),detail];
});
test('Independent weekends and New Year rollover','Both split-year halves count once and separate Sundays count separately',()=>{
  const rec=(year,monthIndex,row)=>({year,monthIndex,hasGenerated:true,holidays:{},grid:{r0:row}});
  const history={'2022-12':rec(2022,11,{'2022-12-31':'IA'}),'2023-01':rec(2023,0,{'2023-01-01':'IM','2023-01-08':'IM','2023-01-22':'Gen'})};
  const v=a.computeCarryOver(roster.slice(0,1),history,2023,1).r0;
  return [v.weekendBlocks===3&&v.weekendShifts===4&&v.lastWeekendSatIso==='2023-01-21',{days:v.weekendShifts,blocks:v.weekendBlocks,last:v.lastWeekendSatIso}];
});
test('Competing explicit and mixed requests','Reserve explicit requests first and cap redemptions at opening credits',()=>{
  const d=['2027-03-01','2027-03-02','2027-03-03'];
  const charges=[0,1,2].map(pendingCO=>{
    const x=run(2,{carryOver:{r0:{...a.emptyCarryOver(),pendingCO}},leaveRequests:[
      {id:'x',memberId:'r0',type:'Mixed (Auto)',dates:[d[0]]},
      {id:'y',memberId:'r0',type:'Redeem Pending CO',dates:d.slice(1)}]});
    return d.filter(day=>x.metadata.redeemedCOCells.r0[day]).join();
  });
  return [charges.join('|')==='|'+d[1]+'|'+d.slice(1).join(),charges];
});
test('Full generated backup and nested validation','Generated schedule accepted and six invalid variants rejected',()=>{
  const generated=run();
  const key='2027-03',rec={monthKey:key,year:2027,monthIndex:2,rosterSnapshot:roster,hasGenerated:true,
    leaveRequests:[],weekends:a.buildWeekendsForMonth(2027,2),holidays:{West:[],East:[]},grid:generated.grid,metadata:generated.metadata};
  const backup={version:2,roster,months:{[key]:rec}};
  a.parseBackupJson(JSON.stringify(backup));
  const variants=[{...backup,version:9},{...backup,roster:[...roster,roster[0]]},
    ...[{monthIndex:11},{grid:{r0:{'2027-03-02':'INVALID'}}},{holidays:{West:['2027-02-29']}},
    {leaveRequests:[{id:'x',memberId:'r0',dates:['2027-03-02'],type:'Redeem Pending CO'}]}].map(p=>({...backup,months:{[key]:{...rec,...p}}}))];
  const rejected=variants.filter(v=>{try{a.parseBackupJson(JSON.stringify(v));return false}catch{return true}}).length;
  return [rejected===variants.length,{rejected}];
});
db.close();
writeFileSync('audit-results/rules.json',JSON.stringify({generatedAt:new Date().toISOString(),results},null,2));
for(const r of results)console.log(r.status,r.name,JSON.stringify(r.observed));
if(results.some(r=>r.status!=='PASS'))process.exitCode=1;
