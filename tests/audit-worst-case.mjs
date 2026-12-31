// Synthetic inputs only. Run from the repository root with node tests/audit-worst-case.mjs.
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { mkdir, writeFile } from 'node:fs/promises';

const bundled = await build({
  stdin: { contents: `
    export * from './src/engine/scheduler';
    export * from './src/engine/stats';
    export * from './src/engine/carryOver';
    export * from './src/engine/weekendWeekRules';
    export * from './src/engine/morningRoleRules';
    export * from './src/utils/dateUtils';
    export * from './src/utils/validateBackup';
    export * from './worker/src/weekendValidation';
  `, resolveDir: process.cwd(), loader: 'ts' },
  bundle: true, platform: 'node', format: 'esm', write: false,
});
const a = await import('data:text/javascript;base64,' + Buffer.from(bundled.outputFiles[0].contents).toString('base64'));
const results = [];
function test(name, run) {
  try {
    const evidence = run();
    results.push({name, status:'PASS', evidence});
    console.log('PASS', name, JSON.stringify(evidence));
  } catch (e) {
    const error = e.message.slice(0, 500);
    results.push({name, status:'FAIL', error});
    console.error('FAIL', name, error);
    process.exitCode = 1;
  }
}

const people = roles => roles.map((role, i) => ({id:'p'+i, name:'DBA '+i, location:'City'+i%2, role}));
const team = people(['SME','SME','SME','SME','SME','Mid','Junior','Junior','Mid','Sub Junior','Lead','New Joinee']);
const morning = new Set(['SLM','IML','IM']);
const afternoon = new Set(['SLA','IAL','IA']);
const working = x => morning.has(x) || afternoon.has(x) || x === 'Gen';
function generate(roster, year, monthIndex, extra={}) {
  const input = {roster, days:a.getExtendedMonthDays(year,monthIndex), weekends:a.buildWeekendsForMonth(year,monthIndex),
    holidays:{}, leaveRequests:[], ...extra};
  const out = a.generateRota(input);
  return {...input, ...out, monthKey:input.days[0].iso.slice(0,7), year, monthIndex,
    hasGenerated:true, isPublished:false, rosterSnapshot:roster};
}
const leave = (memberId, type, ...dates) => ({id:memberId+'-'+dates[0], memberId, type, dates});
const codes = (rec, iso) => rec.roster.map(m => rec.grid[m.id][iso]);
const firstWeek = a.getMonthDays(2027,2).slice(0,7);
const date = firstWeek[1].iso;

test('Every absence combination after weekly holders have been assigned', () => {
  const roster = people(['SME','SME','Mid','Junior','Sub Junior','Lead','New Joinee']);
  let cases=0, impossible=0;
  for (const morningHeadcount of [1,2,3,6]) for (const afternoonHeadcount of [1,4,8]) {
    for (let mask=0;mask<2**roster.length;mask++) {
      const absent = roster.filter((_,i)=>mask & (1<<i));
      const free = roster.filter((m,i)=>i<5 && !absent.includes(m));
      const input = {days:firstWeek.slice(0,2),weekends:[],morningHeadcount,afternoonHeadcount,
        leaveRequests:absent.map(m=>leave(m.id,'SL',date))};
      const out = generate(roster,2027,2,input);
      const cells = codes(out,date);
      const tag = JSON.stringify({mask,morningHeadcount,afternoonHeadcount,cells});
      const hasSME = free.some(m=>m.role==='SME');
      const canAlert = free.length > Number(hasSME);
      assert.equal(cells.filter(x=>x==='SLM').length, Number(hasSME), tag);
      assert.equal(cells.filter(x=>x==='IML').length, Number(canAlert), tag);
      assert.ok(cells.filter(x=>morning.has(x)).length<=Math.max(2,morningHeadcount),tag);
      for (const m of absent) assert.equal(out.grid[m.id][date], 'SL', tag);
      assert.equal(a.changedMorningRoleViolations(out.grid,roster).length,0,tag);
      if (!hasSME || !canAlert) {
        impossible++;
        const c = a.computeDayCoverage(roster,input.days,out.grid,morningHeadcount,afternoonHeadcount)[1];
        assert.ok(c.isCritical && c.warnings.some(w=>w.includes('missing SLM') || w.includes('missing IML')),tag);
      }
      cases++;
    }
  }
  return {cases,impossible};
});

test('Every five-day mix of rest, Gen and six weekday shift codes, including a year boundary', () => {
  const choices = ['','SLM','IML','IM','SLA','IAL','IA','Gen'];
  const iso = ['2026-12-28','2026-12-29','2026-12-30','2026-12-31','2027-01-01'];
  let allowed=0,blocked=0;
  for (let n=0; n<choices.length**5; n++) {
    const week = iso.map((_,i)=>choices[(n >> (3*i)) & 7]);
    const active = week.filter(Boolean);
    const valid = active.length<=2 && !week[3] && active.every(c=>afternoon.has(c));
    const row = Object.fromEntries(week.map((c,i)=>[iso[i],c]));
    assert.equal(a.canWorkWeekend({x:row},'x',iso[0]),valid,week.join('/'));
    assert.equal(a.canWorkWeekend({x:{[iso[4]]:week[4]}},'x',iso[0],
      Object.fromEntries(Object.entries(row).slice(0,4))), valid, week.join('/'));
    if (valid) allowed++; else blocked++;
  }
  return {allowed,blocked};
});

test('Weekday exception requests cannot spend a reserved slot twice',()=>{
  const monday='2027-03-01', grid={x:{[monday]:'SLA'}};
  const reserved=['2027-03-02','2027-03-02'];
  for (const c of ['IM','IML','SLM','Gen','IA','SLA','IAL']) {
    assert.equal(a.canUseWeekendWeekdayRole(grid,'x',monday,'2027-03-03',c,{},reserved),false);
    assert.equal(a.canUseWeekendWeekdayRole(grid,'x',monday,'2027-03-04',c),false);
    assert.equal(a.canUseWeekendWeekdayRole(grid,'x',monday,'2027-03-02',c),afternoon.has(c));
  }
  return {codes:7};
});

test('No available staff, no SMEs, holidays, overloaded holidays and tiny teams',()=>{
  const profiles = [[],['Lead','New Joinee'],['SME'],['Junior'],['SME','Sub Junior'],
    ['SME','Mid','Junior'],['SME','SME','SME','SME'],team.map(m=>m.role)];
  let cases=0, critical=0, proposals=0, daysChecked=0;
  for (const roles of profiles) for (const mode of ['minimal','reduced','normal']) {
    for (const enableStandby of [false,true]) for (const stress of ['none','all sick','everyone off weekend','all holiday','holiday and leave','single city']) {
      const roster = people(roles);
      const days = a.getExtendedMonthDays(2028,1);
      const all = days.map(d=>d.iso);
      const holidays = stress==='single city' ? {City0:all} : stress.includes('holiday') ? {City0:all,City1:all} : {};
      const off = stress==='everyone off weekend' ? days.filter(d=>d.isWeekend).map(d=>d.iso)
        : stress==='all sick'||stress==='holiday and leave' ? all : [];
      const leaveRequests = off.length ? roster.map(m=>leave(m.id,'SL',...off)) : [];
      const weekends = a.buildWeekendsForMonth(2028,1).map(w=>({...w,mode,enableStandby}));
      const rec = generate(roster,2028,1,{holidays,leaveRequests,weekends});
      const tag = [roles.length,mode,enableStandby,stress].join('/');
      const coverage = a.computeDayCoverage(roster,days,rec.grid);
      const approved = structuredClone(rec.grid);
      const used = new Set();
      for (const p of rec.extremeOverrides) {
        const k=p.memberId+'|'+p.dateIso;
        assert.ok(!used.has(k),tag+' duplicate '+k);
        used.add(k);
        assert.ok(!off.includes(p.dateIso),tag+' proposed despite leave '+k);
        if(p.kind!=='weekday-role') continue;
        assert.ok(afternoon.has(p.role) && new Date(p.dateIso).getUTCDay()!==4,tag+' '+k);
        assert.equal(approved[p.memberId][p.dateIso],'Weekend',tag+' '+k);
        approved[p.memberId][p.dateIso]=p.role;
        proposals++;
      }
      assert.deepEqual(a.weekendWeekViolations(approved,days),[],tag);
      for (const [i,d] of days.entries()) {
        const cells=codes(rec,d.iso);
        if(off.includes(d.iso)) assert.ok(!cells.some(x=>working(x)||x==='STANDBY'||x==='Weekend'),tag+' '+d.iso);
        if(!d.isWeekend && !d.isOverflow && (!cells.includes('SLM')||!cells.includes('IML'))) {
          assert.ok(coverage[i].isCritical,tag+' '+d.iso);
          critical++;
        }
        daysChecked++;
      }
      a.validateMonth(rec.monthKey,rec,roster);
      cases++;
    }
  }
  assert.ok(critical && proposals);
  return {cases,daysChecked,critical,proposals};
});

test('All shared dates in 48 consecutive month transitions, including leap day and New Year',()=>{
  let previous=generate(team,2025,11), cells=0;
  const starts=new Set();
  for (let i=0;i<48;i++){
    const year=2026+Math.floor(i/12),month=i%12;
    const carryOver=a.computeCarryOver(team,{[previous.monthKey]:previous},year,month);
    const next=generate(team,year,month,{carryOver});
    const locked=a.protectedEndBoundary(previous.days,previous,next);
    const rerun=generate(team,previous.year,previous.monthIndex,{carryOver:previous.carryOver,protectedEndBoundary:locked});
    starts.add(next.days[0].dow);
    for(const d of previous.days.filter(d=>d.isOverflow)) for(const m of team) {
      assert.equal(next.grid[m.id][d.iso],previous.grid[m.id][d.iso],m.id+' into '+d.iso);
      assert.equal(rerun.grid[m.id][d.iso],next.grid[m.id][d.iso],m.id+' back '+d.iso);
      cells++;
    }
    assert.deepEqual(a.weekendWeekViolations(next.grid,next.days,carryOver),[]);
    previous=next;
  }
  assert.equal(starts.size,7);
  return {transitions:48,startDays:starts.size,cells};
});

test('A Sunday-start month grants exactly two recovery days per split weekend',()=>{
  let cases=0;
  const observations=[];
  for(const roles of [['SME'],team.map(m=>m.role)]) for(const duty of ['Saturday','Sunday','both']) for(const off of [0,1,2]) {
    const roster=people(roles);
    const prior={year:2026,monthIndex:9,hasGenerated:true,holidays:{},grid:{p0:{
      '2026-10-31':duty==='Sunday'?'':'IM','2026-11-01':duty==='Saturday'?'':'IM'}}};
    const carryOver=a.computeCarryOver(roster,{'2026-10':prior},2026,10);
    const days=a.getMonthDays(2026,10).slice(0,6);
    const requested=days.slice(1,1+off).map(d=>d.iso);
    const next=generate(roster,2026,10,{days,carryOver,weekends:a.buildWeekendsForMonth(2026,10).slice(0,1),
      leaveRequests:off?[leave('p0','CO',...requested)]:[]});
    const placed=Object.values(next.grid.p0).filter(c=>c==='CO').length;
    const deferred=next.metadata.deferredWeekendPendingCO.p0??0;
    if (placed+deferred!==2) observations.push({size:roles.length,duty,off,placed,deferred});
    cases++;
  }
  assert.deepEqual(observations,[]);
  return {cases};
});

test('An incoming shift conflicting with leave must be reported, including Mixed leave',()=>{
  const dec=generate(team,2026,11);
  const carryOver=a.computeCarryOver(team,{'2026-12':dec},2027,0);
  const day='2027-01-01';
  const member=team.find(m=>dec.grid[m.id][day]==='SLM');
  const rejected=[];
  for(const type of ['CL','SL','FL','CO','Mixed (Auto)']) {
    const jan=generate(team,2027,0,{carryOver,leaveRequests:[leave(member.id,type,day)]});
    if(!jan.metadata.warnings.some(w=>w.dateIso===day && w.severity==='error' && /boundary/i.test(w.message)))
      rejected.push([type,jan.grid[member.id][day]]);
  }
  assert.deepEqual(rejected,[]);
  assert.equal(dec.grid[member.id][day],'SLM');
  return {leaveTypes:5};
});

test('Carried shift and city holiday cannot silently erase a leave request',()=>{
  const dec=generate(team,2026,11),day='2027-01-01';
  const member=team.find(m=>dec.grid[m.id][day]==='SLM');
  const carryOver=a.computeCarryOver(team,{'2026-12':dec},2027,0);
  const jan=generate(team,2027,0,{carryOver,holidays:{[member.location]:[day]},
    leaveRequests:[leave(member.id,'SL',day)]});
  assert.ok(jan.metadata.warnings.some(w=>w.dateIso===day && w.severity==='error' && /boundary/i.test(w.message)));
  return {date:day,code:jan.grid[member.id][day]};
});

test('Forced deficit and subsequent holiday earnings leave the same spendable CO in UI and validation',()=>{
  const roster=people(['SME']);
  const months={
    '2026-12':{year:2026,monthIndex:11,hasGenerated:true,holidays:{},grid:{p0:{'2026-12-01':'CO'}},
      metadata:{redeemedCOCells:{p0:{'2026-12-01':true}}}},
    '2027-01':{year:2027,monthIndex:0,hasGenerated:true,holidays:{City0:['2027-01-05']},grid:{p0:{'2027-01-05':'SLM'}}},
  };
  const [debt]=a.findCreditIssues(roster,months);
  assert.ok(debt);
  months['2026-12'].manualSaveOverride={creditIssueKeys:[debt.key]};
  const opening=a.computeCarryOver(roster,months,2027,1).p0.pendingCO;
  const issues=a.findCreditIssues(roster,{...months,'2027-02':{year:2027,monthIndex:1,hasGenerated:false,
    leaveRequests:[leave('p0','Redeem Pending CO','2027-02-01')],holidays:{}}},'2027-02');
  assert.equal(issues.length,1);
  assert.equal(opening,0,'The previous deficit should absorb the new credit');
  return {opening};
});

test('Duplicate Morning holders, excessive headcount and missing roles are critical even with both shifts staffed',()=>{
  const r=people(['SME','Mid','SME','Junior','SME']);
  let cases=0;
  for(const [first,second,extra,critical] of [
    ['SLM','IML','',false],['SLM','IML','IM',true],['SLM','IML','SLM',true],
    ['SLM','IML','IML',true],['SLM','IM','',true],['IM','IML','',true],['','IML','',true],
  ]){
    const shifts=[first,second,'SLA','IAL',extra];
    const grid=Object.fromEntries(r.map((m,i)=>[m.id,{[date]:shifts[i]}]));
    const days=[firstWeek[1]];
    const coverage=a.computeDayCoverage(r,days,grid)[0];
    const flags=a.computeFlagSummary({roster:r,days,grid,weekends:[]});
    assert.equal(coverage.isCritical,critical,shifts.join('/'));
    assert.equal(flags.some(f=>f.severity==='error'),critical,shifts.join('/'));
    cases++;
  }
  return {cases};
});

test('Missing, unknown and ineligible Morning holders across all supported roles',()=>{
  for(const code of ['SLM','IML']) {
    for(const role of ['Lead','New Joinee','SME','Mid','Junior','Sub Junior',null]) {
      const roster=role?people([role]):[];
      const valid=role==='SME'||(code==='IML'&&['Junior','Sub Junior','Mid'].includes(role));
      assert.equal(a.changedMorningRoleViolations({p0:{[date]:code}},roster).length,Number(!valid));
    }
  }
  return {cases:14};
});

test('The month that repays a CO deficit cannot display or automatically spend the same credit',()=>{
  const past={'2026-12':{year:2026,monthIndex:11,hasGenerated:true,holidays:{},
    grid:{p0:{'2026-12-10':'CO'}},metadata:{redeemedCOCells:{p0:{'2026-12-10':true}}}}};
  const [debt]=a.findCreditIssues(team,past);
  past['2026-12'].manualSaveOverride={creditIssueKeys:[debt.key]};
  const carryOver=a.computeCarryOver(team,past,2027,0);
  const earned='2027-01-04';
  const days=a.getMonthDays(2027,0);
  const holidays={City0:[earned]};
  const row=a.computeMemberStats(team,days,{p0:{[earned]:'SLM'}},holidays,null,carryOver)[0];
  const options={weekends:[],holidays:{City0:[earned], City1:[earned]},
    leaveRequests:team.slice(1,5).map(m=>leave(m.id,'SL',earned))};
  const baseline=generate(team,2027,0,options);
  const auto=generate(team,2027,0,{...options,carryOver});
  assert.ok(working(auto.grid.p0[earned]));
  assert.ok(Object.values(baseline.metadata.redeemedCOCells.p0).some(Boolean),'Control must earn and spend one credit');
  assert.ok(!Object.values(auto.metadata.redeemedCOCells.p0).some(Boolean),'Deficit consumes the first earned day');
  const issues=a.findCreditIssues(team,{...past,'2027-01':auto},'2027-01');
  assert.equal(row.pendingCO,0,'New credit must settle the opening shortfall first');
  assert.equal(issues.length,0,'Automatic holiday redemption must respect the prior deficit');
  const two=a.computeMemberStats(team,days,{p0:{[earned]:'SLM','2027-01-05':'IA'}},
    {City0:[earned,'2027-01-05']},null,carryOver)[0];
  assert.equal(two.pendingCO,1);
  return {afterOne:row.pendingCO,afterTwo:two.pendingCO};
});

test('No double credit for a whole team unable to take recovery leave after a split weekend',()=>{
  const previous=generate(team,2026,9);
  const carryOver=a.computeCarryOver(team,{'2026-10':previous},2026,10);
  const days=a.getMonthDays(2026,10).slice(0,6);
  const weekdays=days.slice(1).map(d=>d.iso);
  const next=generate(team,2026,10,{days,carryOver,weekends:a.buildWeekendsForMonth(2026,10).slice(0,1),
    leaveRequests:team.map(m=>leave(m.id,'SL',...weekdays))});
  const workers=team.filter(m=>working(previous.grid[m.id]['2026-10-31']));
  assert.equal(workers.length,3);
  for(const m of workers) assert.equal(next.metadata.deferredWeekendPendingCO[m.id],2);
  assert.equal(Object.values(next.metadata.deferredWeekendPendingCO).reduce((n,v)=>n+v,0),6);
  return {active:workers.length,recoveryDays:6};
});

test('Large team capacity and deterministic results under multiple holiday and leave shocks',()=>{
  const roster=people(Array.from({length:60},(_,i)=>['SME','Mid','SME','Junior','Sub Junior'][i%5]));
  const days=a.getExtendedMonthDays(2028,1);
  const blocked=days.filter(d=>!d.isWeekend && d.dayOfMonth%3===0).map(d=>d.iso);
  const options={morningHeadcount:6,afternoonHeadcount:8,holidays:{City0:blocked,City1:blocked},
    leaveRequests:roster.slice(0,56).map(m=>leave(m.id,'SL',...blocked))};
  const rec=generate(roster,2028,1,options);
  const repeat=generate(roster,2028,1,options);
  assert.deepEqual(rec.grid,repeat.grid);
  assert.deepEqual(a.weekendWeekViolations(rec.grid,days),[]);
  for (const d of days) {
    for(const m of roster.slice(0,56)) if(blocked.includes(d.iso)) assert.equal(rec.grid[m.id][d.iso],'H');
  }
  a.validateMonth(rec.monthKey,rec,roster);
  return {members:roster.length,days:days.length,shockDays:blocked.length};
});

await mkdir('audit-results',{recursive:true});
await writeFile('audit-results/worst-case.json',JSON.stringify({generatedAt:new Date().toISOString(),results},null,2));
