import assert from 'node:assert/strict';
import { build } from 'esbuild';

const bundle = await build({
  stdin: { contents: `export * from './src/engine/scheduler';
    export * from './src/engine/carryOver';
    export * from './src/engine/stats';
    export * from './src/engine/boundarySync';
    export * from './src/engine/monthSave';
    export * from './src/engine/weekendWeekRules';
    export * from './src/engine/morningRoleRules';
    export * from './worker/src/weekendValidation';
    export * from './src/utils/dateUtils';`, resolveDir: process.cwd(), loader: 'ts' },
  bundle: true, platform: 'node', format: 'esm', write: false,
});
const api = await import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].contents).toString('base64'));
const roster = Array.from({ length: 12 }, (_, i) => ({
  id: 'm' + i, name: 'Member ' + i, location: 'X', role: i < 5 ? 'SME' : i < 8 ? 'Mid' : 'Junior',
}));
const make = (year, monthIndex, carryOver, extra = {}) => {
  const days = api.getExtendedMonthDays(year, monthIndex);
  const weekends = api.buildWeekendsForMonth(year, monthIndex);
  const out = api.generateRota({ roster, days, weekends, holidays: {}, leaveRequests: [], carryOver, ...extra });
  const monthKey = `${year}-${String(monthIndex + 1).padStart(2, '0')}`;
  const record = { monthKey, year, monthIndex, morningHeadcount: 2, afternoonHeadcount: 4,
    holidays: {}, leaveRequests: [], weekends, grid: out.grid, metadata: { ...out.metadata, generatedAt: '2026-12-01T00:00:00Z' },
    hasGenerated: true, isPublished: false, rosterSnapshot: roster, updatedAt: '2026-12-01T00:00:00Z' };
  return { days, out, record };
};

// The December/January shared week is identical in both records, including blanks.
const dec = make(2026, 11);
const janCarry = api.computeCarryOver(roster, { '2026-12': dec.record }, 2027, 0);
const jan = make(2027, 0, janCarry);
for (const member of roster) for (const date of ['2027-01-01', '2027-01-02', '2027-01-03']) {
  assert.equal(jan.out.grid[member.id][date], dec.out.grid[member.id][date], `Incoming boundary ${member.id} ${date}`);
}
const locked = api.protectedEndBoundary(dec.days, dec.record, jan.record);
const regenerated = make(2026, 11, undefined, { protectedEndBoundary: locked });
for (const member of roster) for (const day of dec.days.filter(d => d.weekMonIso === '2026-12-28')) {
  assert.equal(regenerated.out.grid[member.id][day.iso], day.isOverflow
    ? jan.out.grid[member.id][day.iso] : dec.out.grid[member.id][day.iso], `Outgoing boundary ${member.id} ${day.iso}`);
}
assert.deepEqual(api.weekendWeekViolations(jan.out.grid, jan.days, janCarry), []);
assert.deepEqual(api.weekendWeekViolations(dec.out.grid, dec.days), []);

// Sync a year boundary in either direction, including an explicit blank and
// a credit-only edit. Missing source cells and unrelated differences must survive.
for(const reverse of [false,true]){
  const source=structuredClone(reverse?jan.record:dec.record);
  const target=structuredClone(reverse?dec.record:jan.record);
  const iso='2027-01-01';
  target.isPublished=true;
  source.grid.m0[iso]=target.grid.m0[iso]='IA';
  source.grid.m1[iso]='IA';
  target.grid.m1[iso]='SL';
  source.grid.m2[iso]=target.grid.m2[iso]='H';
  target.grid.m3[iso]='IML';
  delete source.grid.m3[iso];
  target.metadata.holidayRefCells={m2:{[iso]:'2026-12-15'}};
  source.metadata.holidayRefCells={m2:{[iso]:'2026-12-15'}};
  const saved={[source.monthKey]:source,[target.monthKey]:target};
  const updated=structuredClone(source);
  updated.grid.m0[iso]='';
  updated.metadata.holidayRefCells.m2[iso]='2026-12-16';
  const plan=api.planMonthSave(updated,saved,roster);
  assert.deepEqual(plan.synced,[{key:target.monthKey,dates:[iso]}]);
  const result=plan.history[target.monthKey];
  const expected=structuredClone(target.grid);
  expected.m0[iso]='';
  assert.deepEqual(result.grid,expected);
  assert.equal(result.isPublished,true);
  assert.equal(result.metadata.holidayRefCells.m2[iso],'2026-12-16');
  assert.equal(target.metadata.holidayRefCells.m2[iso],'2026-12-15');
  assert.equal(target.grid.m0[iso],'IA');
  assert.deepEqual(api.planMonthSave(updated,plan.history,roster).synced,[]);
}

// A one-person afternoon only requires SLA. Increasing the configured minimum
// brings IAL back into the review, even with two afternoon assignments.
{
  const day=jan.days.find(d=>!d.isWeekend);
  const grid={m0:{[day.iso]:'SLM'},m9:{[day.iso]:'IML'},m1:{[day.iso]:'SLA'},m2:{[day.iso]:'IA'}};
  assert.equal(api.computeDayCoverage(roster,[day],grid,2,1)[0].isCritical,false);
  assert.equal(api.computeDayCoverage(roster,[day],grid,2,2)[0].isCritical,true);
}

// A Sunday start must remember the Saturday worked in the previous month.
const oct = make(2026, 9);
const novCarry = api.computeCarryOver(roster, { '2026-10': oct.record }, 2026, 10);
for (const member of roster) assert.equal(Boolean(novCarry[member.id].prevBoundaryWeekendWorked),
  api.isActiveWorkingShift(oct.out.grid[member.id]['2026-10-31'] ?? ''));
const saturdayWorker = roster.find(m => novCarry[m.id].prevBoundaryWeekendWorked);
assert.ok(saturdayWorker);
const partialWeekend = structuredClone(oct.record);
partialWeekend.grid[saturdayWorker.id]['2026-11-01'] = '';
const partialCarry = api.computeCarryOver(roster, { '2026-10': partialWeekend }, 2026, 10);
const partialNov = make(2026, 10, partialCarry);
const recovery = ['2026-11-02','2026-11-03','2026-11-04','2026-11-05','2026-11-06']
  .filter(d => partialNov.out.grid[saturdayWorker.id][d] === 'CO');
assert.equal(recovery.length, 2, 'Saturday-only duty carries recovery into the following week');

const week = '2026-12-28';
const grid = { x: { '2027-01-01': '' } };
assert.equal(api.canUseWeekendWeekdayRole(grid, 'x', week, '2027-01-01', 'SLA', { '2026-12-28': 'SLM' }), false);
assert.equal(api.canUseWeekendWeekdayRole(grid, 'x', week, '2027-01-01', 'IM', {}), false);
assert.equal(api.canUseWeekendWeekdayRole(grid, 'x', week, '2026-12-31', 'IA', {}), false);
assert.equal(api.canUseWeekendWeekdayRole(grid, 'x', week, '2027-01-01', 'IAL', { '2026-12-28': 'SLA' }), true);
assert.equal(api.canUseWeekendWeekdayRole(grid, 'x', week, '2027-01-01', 'IA',
  { '2026-12-28': 'SLA', '2026-12-29': 'IAL' }), false);
assert.equal(api.canUseWeekendWeekdayRole(grid, 'x', week, '2027-01-01', 'IA', {},
  ['2026-12-28', '2026-12-29']), false);
assert.equal(api.canWorkWeekend(grid, 'x', week, { '2026-12-28': 'IM' }), false);
assert.equal(api.canWorkWeekend(grid, 'x', week, { '2026-12-28': 'SLA', '2026-12-29': 'IA', '2026-12-30': 'IAL' }), false);

assert.equal(api.canWorkWeekend(grid, 'x', week, { '2026-12-31': 'IA' }), false, 'Thursday is protected');
assert.equal(api.canWorkWeekend(grid, 'x', week, { '2026-12-28': 'Gen' }), false, 'Only afternoon exceptions are allowed');
assert.equal(api.canUseWeekendWeekdayRole(grid, 'x', week, '2027-01-01', 'Gen'), false);
const flagDays = api.getExtendedMonthDays(2027, 0);
const boundaryGrid = { m0: { '2027-01-01': 'IA', '2027-01-02': 'IA', '2027-01-03': 'IA' } };
const flags = api.computeFlagSummary({ roster: [roster[0]], days: flagDays, grid: boundaryGrid,
  weekends: api.buildWeekendsForMonth(2027, 0),
  carryOver: { m0: { prevBoundaryWeekdayRoles: { '2026-12-28': 'SLA', '2026-12-29': 'IAL' } } } });
assert.ok(flags.some(f => f.dateIso === '2027-01-01' && f.category === 'weekend_weekday_work' && f.severity === 'error'));

// Validate every proposed weekday exception against the actual weekly cap.
const proposedGrid = structuredClone(jan.out.grid);
for (const proposal of jan.out.extremeOverrides.filter(p => p.kind === 'weekday-role')) {
  const weekMon = api.getWeekMondayIso(proposal.dateIso);
  assert.equal(api.canUseWeekendWeekdayRole(proposedGrid, proposal.memberId, weekMon, proposal.dateIso,
    proposal.role, janCarry[proposal.memberId]?.prevBoundaryWeekdayRoles), true);
  proposedGrid[proposal.memberId][proposal.dateIso] = proposal.role;
}

// A small team forces exception proposals. Morning work is never proposed,
// and no person can receive more than two weekday roles in a shared week.
const small = roster.slice(0, 5);
const smallDays = api.getExtendedMonthDays(2027, 0);
const scarce = api.generateRota({ roster: small, days: smallDays, holidays: {}, leaveRequests: [],
  weekends: api.buildWeekendsForMonth(2027, 0) });
const exceptions = scarce.extremeOverrides.filter(p => p.kind === 'weekday-role');
assert.ok(exceptions.length > 0, 'The scarce fixture must exercise weekday exceptions');
const accepted = structuredClone(scarce.grid);
for (const p of exceptions) {
  const monday = api.getWeekMondayIso(p.dateIso);
  assert.equal(api.isMorningShift(p.role), false);
  assert.equal(api.canUseWeekendWeekdayRole(accepted, p.memberId, monday, p.dateIso, p.role), true,
    `Invalid exception ${p.memberId} ${p.dateIso}`);
  accepted[p.memberId][p.dateIso] = p.role;
}
assert.deepEqual(api.weekendWeekViolations(accepted, smallDays), []);

// Server checks reject new conflicts, preserve unchanged legacy data, and
// check the following month's shared week when the prior month is edited.
const weekendMember = roster.find(m => api.isActiveWorkingShift(jan.out.grid[m.id]['2027-01-02']));
assert.ok(weekendMember);
const badJan = structuredClone(jan.record);
badJan.grid[weekendMember.id]['2027-01-01'] = 'SLM';
assert.equal(api.weekendWriteConflict({ '2027-01': badJan, '2026-12': dec.record },
  { '2027-01': jan.record, '2026-12': dec.record }, ['2027-01']), '2027-01');
assert.equal(api.weekendWriteConflict({ '2027-01': badJan, '2026-12': dec.record },
  { '2027-01': badJan, '2026-12': dec.record }, ['2027-01']), undefined, 'Unchanged legacy conflict is retained');
const badDec = structuredClone(dec.record);
badDec.grid[weekendMember.id]['2026-12-28'] = 'IM';
assert.equal(api.weekendWriteConflict({ '2026-12': badDec, '2027-01': jan.record },
  { '2026-12': dec.record, '2027-01': jan.record }, ['2026-12']), '2026-12');
badDec.grid[weekendMember.id]['2027-01-02'] = '';
badDec.grid[weekendMember.id]['2027-01-03'] = '';
assert.equal(api.weekendWriteConflict({ '2026-12': badDec, '2027-01': jan.record },
  { '2026-12': dec.record, '2027-01': jan.record }, ['2026-12']), '2027-01', 'Check the successor too');

// Syncing overflow boundary edits from Dec into Jan keeps grids & holidayWorkedCells aligned
const decEdited = structuredClone(dec.record);
const sme0 = roster.find(m => m.role === 'SME');
const nextCode = dec.record.grid[sme0.id]['2027-01-01'] === 'SLA' ? 'IA' : 'SLA';
decEdited.grid[sme0.id]['2027-01-01'] = nextCode;
const janWithHol = structuredClone(jan.record);
janWithHol.holidays = { X: ['2027-01-01'] };
const janShared = api.sharedBoundaryDates(2026, 11);
assert.deepEqual(janShared, ['2027-01-01', '2027-01-02', '2027-01-03']);
assert.equal(api.hasBoundaryDifference(decEdited, janWithHol, janShared, roster), true);
const syncedJan = api.applyBoundaryCells(decEdited, janWithHol, janShared, roster, '2027-01-01T00:00:00Z');
assert.equal(syncedJan.grid[sme0.id]['2027-01-01'], nextCode);
assert.equal(syncedJan.metadata.holidayWorkedCells[sme0.id]['2027-01-01'], true);
assert.equal(api.hasBoundaryDifference(decEdited, syncedJan, janShared, roster), false);

// Inherited boundary conflicts already saved in Dec must not block regenerating Jan
const decConflict = structuredClone(dec.record);
decConflict.grid[weekendMember.id]['2026-12-31'] = 'IA';
decConflict.grid[weekendMember.id]['2027-01-01'] = 'IA';
const conflictCarry = api.computeCarryOver(roster, { '2026-12': decConflict }, 2027, 0);
const janRegen = api.generateRota({
  roster, days: jan.days, weekends: api.buildWeekendsForMonth(2027, 0),
  holidays: {}, leaveRequests: [], carryOver: conflictCarry, preserveBoundaryCells: true,
});
const regenConflicts = api.weekendWeekViolations(janRegen.grid, jan.days, conflictCarry);
assert.ok(regenConflicts.some(c => c.memberId === weekendMember.id && c.weekMon === '2026-12-28'));
assert.equal(
  regenConflicts.every(c => api.isPreservedBoundaryWeekConflict(c, janRegen.grid, jan.days, decConflict, undefined)),
  true,
  'Inherited boundary conflicts must be recognized as preserved from prior month'
);
assert.equal(
  api.weekendWriteConflict(
    { '2027-01': { ...jan.record, grid: janRegen.grid }, '2026-12': decConflict },
    { '2027-01': jan.record, '2026-12': decConflict },
    ['2027-01']
  ),
  undefined,
  'Regenerated Jan inheriting Dec saved boundary conflict must not trigger changedWeekendViolations'
);

// Friday SME returning from leave must take SLA rather than sitting on plain IA behind a Mid
const friRoster = [
  { id: 's0', name: 'SME Keep', role: 'SME', location: 'X' },
  { id: 's1', name: 'SME Fri', role: 'SME', location: 'X' },
  { id: 'm0', name: 'Mid Only', role: 'Mid', location: 'X' },
  { id: 'j0', name: 'Jun One', role: 'Junior', location: 'X' },
  { id: 'j1', name: 'Jun Two', role: 'Junior', location: 'X' },
  { id: 'j2', name: 'Jun Three', role: 'Junior', location: 'X' },
];
const friWeekDays = api.getMonthDays(2027, 0).filter(d => d.weekMonIso === '2027-01-04');
const friOut = api.generateRota({
  roster: friRoster,
  days: friWeekDays,
  weekends: [],
  holidays: {},
  leaveRequests: [
    { id: 's1-off', memberId: 's1', type: 'CL', dates: ['2027-01-04', '2027-01-05', '2027-01-06', '2027-01-07'] },
  ],
});
assert.equal(friOut.grid.s1['2027-01-08'], 'SLA', 'SME returning on Friday must take SLA instead of plain IA');
assert.notEqual(friOut.grid.m0['2027-01-08'], 'SLA');

console.log('Weekend limits and shared month-boundary regression tests passed.');

// Standby is independent from active weekend eligibility. Use fixed Thu/Fri
// assignments to distinguish preferences from eligibility in a small team.
{
  const days=api.getMonthDays(2027,0).filter(d=>d.weekMonIso==='2027-01-04');
  const wk={...api.buildWeekendsForMonth(2027,0).find(w=>w.satDate==='2027-01-09'),mode:'minimal',enableStandby:true};
  const thu='2027-01-07', fri='2027-01-08';
  const run=(roles,leave=[],extra={})=>{
    const people=['SME','SME',...roles.map(()=> 'Junior')].map((role,i)=>({id:'s'+i,name:'Standby '+i,location:'Test',role}));
    const cells=Object.fromEntries(roles.map(([a,b],i)=>['s'+(i+2),{[thu]:a,[fri]:b}]));
    return api.generateRota({roster:people,days,weekends:[wk],holidays:{},
      leaveRequests:leave.map(([id,dates],i)=>({id:'off'+i,memberId:id,dates,type:'CL'})),
      protectedEndBoundary:{cells,redeemed:{},holidayRefs:{}},...extra});
  };
  const selected=out=>{
    const picks=d=>Object.keys(out.grid).filter(id=>out.grid[id][d]==='STANDBY');
    assert.deepEqual(picks(wk.satDate),picks(wk.sunDate));
    assert(!out.extremeOverrides.some(p=>p.kind==='weekend-standby'));
    return picks(wk.satDate);
  };
  const shifts=[['IM','IML'],['IM','IA'],['SLA','IAL']];
  const two=run(shifts,[['s4',['2027-01-04']]]);
  assert.deepEqual(selected(two),['s4'],'two afternoons win even with earlier weekday leave');
  assert.equal(two.grid.s4['2027-01-04'],'CL');
  for(const unavailable of [wk.satDate,wk.sunDate]){
    assert.deepEqual(selected(run(shifts,[['s4',[unavailable]]])),['s3'],'one afternoon beats none when the first choice is away');
  }
  assert.deepEqual(selected(run([['IM','IML']])),['s2'],'mornings permitted on standby only');
  assert.deepEqual(selected(run([['CL','CL']],[['s2',days.filter(d=>!d.isWeekend).map(d=>d.iso)]])),['s2'],'a whole week of leave cannot disqualify standby');
  assert.deepEqual(selected(run(shifts,[],{weekends:[{...wk,enableStandby:false}]})),[]);
  const empty=run([['IA','IA']],[['s2',[wk.sunDate]]]);
  assert.deepEqual(selected(empty),[]);
  assert(empty.metadata.warnings.some(w=>w.message.includes('No eligible DBA is free for weekend STANDBY')));
  assert.deepEqual(selected(run(shifts,[],{carryOver:{s4:{lastStandbySatIso:'2027-01-02'}}})),['s3'],'avoid consecutive standby');
  assert.deepEqual(selected(run(shifts,[],{protectedEndBoundary:{cells:{s2:{[wk.satDate]:'STANDBY',[wk.sunDate]:'STANDBY'}},redeemed:{},holidayRefs:{}}})),['s2']);
}
console.log('Standby afternoon preference, optional weekday attendance, weekend leave, rotation and locked dates passed.');

// Lead stays IA-only automatically, while manual case-by-case assignments count toward coverage and flag cleanly.
{
  const leadRoster = [
    { id: 'lead', name: 'Hari', location: 'Chennai', role: 'Lead' },
    { id: 'sme1', name: 'Vinay', location: 'Bangalore', role: 'SME' },
    { id: 'sme2', name: 'Alisha', location: 'Pune', role: 'SME' },
    { id: 'mid1', name: 'Dnyandip', location: 'Pune', role: 'Mid' },
    { id: 'jr1', name: 'Sriram', location: 'Chennai', role: 'Junior' },
  ];
  const weekDays = api.getMonthDays(2027, 0).filter((d) => d.weekMonIso === '2027-01-11');
  const monDay = weekDays[0];
  const satDay = weekDays[5];
  const sunDay = weekDays[6];
  const wkCfg = api.buildWeekendsForMonth(2027, 0)
    .filter((w) => w.satDate === satDay.iso)
    .map((w) => ({ ...w, label: '16–17 Jan', mode: 'reduced', enableStandby: true }));

  // Automatic generation keeps Lead on weekday IA / holiday H only (blank weekends)
  const autoOut = api.generateRota({
    roster: leadRoster,
    days: weekDays,
    weekends: wkCfg,
    holidays: { Chennai: [monDay.iso] },
    leaveRequests: [],
  });
  for (const d of weekDays) {
    if (d.isWeekend) {
      assert.equal(autoOut.grid.lead[d.iso], '');
    } else if (d.iso === monDay.iso) {
      assert.equal(autoOut.grid.lead[d.iso], 'H');
    } else {
      assert.equal(autoOut.grid.lead[d.iso], 'IA');
    }
  }

  // Normal weekday Lead=IA remains excluded from iaCount & produces zero Lead flags
  const normalGrid = {
    lead: { [monDay.iso]: 'IA' },
    sme1: { [monDay.iso]: 'SLM' },
    mid1: { [monDay.iso]: 'IML' },
    sme2: { [monDay.iso]: 'SLA' },
    jr1: { [monDay.iso]: 'IAL' },
  };
  const normalCov = api.computeDayCoverage(leadRoster, [monDay], normalGrid, 2, 2)[0];
  assert.equal(normalCov.iaCount, 2);
  assert.equal(normalCov.isCritical, false);
  const normalFlags = api.computeFlagSummary({ roster: leadRoster, days: [monDay], grid: normalGrid, weekends: [] });
  assert.equal(normalFlags.some((f) => f.message.includes('Lead')), false);

  // Manual weekday Lead=SLA / SLM / IML / IAL / IM satisfies missing-role checks & logs info notice
  for (const [roleCode, baseGrid, priorMsg] of [
    ['SLA', { lead: { [monDay.iso]: 'SLA' }, sme1: { [monDay.iso]: 'SLM' }, mid1: { [monDay.iso]: 'IML' }, jr1: { [monDay.iso]: 'IAL' } }, `${monDay.shortLabel}: SLA unfilled (no eligible non-weekend or weekend candidate).`],
    ['IAL', { lead: { [monDay.iso]: 'IAL' }, sme1: { [monDay.iso]: 'SLM' }, mid1: { [monDay.iso]: 'IML' }, sme2: { [monDay.iso]: 'SLA' } }, `${monDay.shortLabel}: IAL unfilled (no eligible non-weekend or weekend candidate).`],
    ['SLM', { lead: { [monDay.iso]: 'SLM' }, mid1: { [monDay.iso]: 'IML' }, sme2: { [monDay.iso]: 'SLA' }, jr1: { [monDay.iso]: 'IAL' } }, `${monDay.shortLabel}: SLM unfilled — Weekend DBAs cannot be assigned Morning roles.`],
    ['IML', { lead: { [monDay.iso]: 'IML' }, sme1: { [monDay.iso]: 'SLM' }, sme2: { [monDay.iso]: 'SLA' }, jr1: { [monDay.iso]: 'IAL' } }, `${monDay.shortLabel}: IML unfilled — Weekend DBAs cannot be assigned Morning roles.`],
    ['IM', { lead: { [monDay.iso]: 'IM' }, sme1: { [monDay.iso]: 'SLM' }, mid1: { [monDay.iso]: 'IML' }, sme2: { [monDay.iso]: 'SLA' }, jr1: { [monDay.iso]: 'IAL' } }, `${monDay.shortLabel}: No free SME available for IM.`],
  ]) {
    const morningHC = roleCode === 'IM' ? 3 : 2;
    const cov = api.computeDayCoverage(leadRoster, [monDay], baseGrid, morningHC, 2)[0];
    assert.equal(cov.isCritical, false, `Manual Lead=${roleCode} must not be critical`);
    assert.ok(cov.warnings.some((w) => w.includes(`Lead assigned (${roleCode}:Hari)`)), `Coverage warning for ${roleCode}`);
    const reconciled = api.reconcileWarningsWithGrid(
      [{ dateIso: monDay.iso, message: priorMsg, severity: 'error' }],
      leadRoster,
      [monDay],
      baseGrid,
      morningHC,
      [cov],
      2
    );
    assert.equal(reconciled.length, 0, `Stale notice must clear for manual Lead=${roleCode}`);
    const flags = api.computeFlagSummary({
      roster: leadRoster,
      days: [monDay],
      grid: baseGrid,
      weekends: [],
      morningHeadcount: morningHC,
      afternoonHeadcount: 2,
      generationWarnings: [{ dateIso: monDay.iso, message: priorMsg, severity: 'error' }],
    });
    assert.equal(flags.some((f) => f.severity === 'error'), false, `No error flags when Lead=${roleCode}`);
    assert.ok(
      flags.some((f) => f.severity === 'info' && f.category === 'rare_role' && f.message === `${monDay.shortLabel}: Lead (Hari) was assigned to ${roleCode}`),
      `Missing Lead info notice for ${roleCode}`
    );
    if (roleCode === 'SLM' || roleCode === 'IML') {
      assert.equal(api.changedMorningRoleViolations(baseGrid, leadRoster, normalGrid).length, 1);
    }
  }

  // Manual weekend Lead=Gen / IA / IM / STANDBY clears missing-role / standby warnings without weekday IA conflicts
  for (const [wkRole, baseSat] of [
    ['Gen', { lead: { [monDay.iso]: 'IA', [satDay.iso]: 'Gen' }, sme1: { [satDay.iso]: 'IM' }, sme2: { [satDay.iso]: 'IA' }, mid1: { [satDay.iso]: 'STANDBY' } }],
    ['IA', { lead: { [monDay.iso]: 'IA', [satDay.iso]: 'IA' }, sme1: { [satDay.iso]: 'IM' }, jr1: { [satDay.iso]: 'Gen' }, mid1: { [satDay.iso]: 'STANDBY' } }],
    ['IM', { lead: { [monDay.iso]: 'IA', [satDay.iso]: 'IM' }, sme2: { [satDay.iso]: 'IA' }, jr1: { [satDay.iso]: 'Gen' }, mid1: { [satDay.iso]: 'STANDBY' } }],
    ['STANDBY', { lead: { [monDay.iso]: 'IA', [satDay.iso]: 'STANDBY' }, sme1: { [satDay.iso]: 'IM' }, sme2: { [satDay.iso]: 'IA' }, jr1: { [satDay.iso]: 'Gen' } }],
  ]) {
    const baseWeek = Object.fromEntries(
      Object.keys(normalGrid).map((id) => [id, { ...(normalGrid[id] ?? {}), ...(baseSat[id] ?? {}) }])
    );
    const covs = api.computeDayCoverage(leadRoster, [monDay, satDay], baseWeek, 2, 2);
    assert.equal(covs[1].isCritical, false, `Manual Weekend Lead=${wkRole} must not be critical`);
    const staleWarn = wkRole === 'STANDBY'
      ? [{ dateIso: satDay.iso, message: '16–17 Jan: No eligible DBA is free for weekend STANDBY.', severity: 'warning' }]
      : [];
    const flags = api.computeFlagSummary({
      roster: leadRoster,
      days: [monDay, satDay],
      grid: baseWeek,
      weekends: wkCfg,
      morningHeadcount: 2,
      afternoonHeadcount: 2,
      generationWarnings: staleWarn,
    });
    assert.equal(flags.some((f) => f.message.includes('Weekend DBA Hari')), false, `Weekday Lead IA must not be flagged as Weekend DBA conflict (${wkRole})`);
    assert.equal(flags.some((f) => f.message.includes('Weekend missing Gen') || f.message.includes('Weekend missing STANDBY') || f.message.includes('Weekend IA') || f.message.includes('Weekend IM')), false, `Weekend ${wkRole} must not flag missing`);
    assert.ok(
      flags.some((f) => f.severity === 'info' && f.category === 'rare_role' && f.message === `${satDay.shortLabel}: Lead (Hari) was assigned to ${wkRole}`),
      `Missing Weekend Lead info notice for ${wkRole}`
    );
  }
}
console.log('Lead manual case-by-case override coverage & Flag Summary tests passed.');

// Unbacked CO & Pending CO validation (Flag Summary warnings, 2-day weekend recovery limit, cross-month recovery).
{
  const coRoster = [
    { id: 'c0', name: 'Vinay', location: 'Bangalore', role: 'SME' },
    { id: 'c1', name: 'Alisha', location: 'Pune', role: 'SME' },
    { id: 'c2', name: 'Dnyandip', location: 'Pune', role: 'Mid' },
    { id: 'c3', name: 'Sriram', location: 'Chennai', role: 'Junior' },
  ];
  const janDays = api.getExtendedMonthDays(2027, 0);
  const w2Days = janDays.filter((d) => d.weekMonIso === '2027-01-11');
  const mon11 = '2027-01-11', tue12 = '2027-01-12', wed13 = '2027-01-13', fri15 = '2027-01-15', wed20 = '2027-01-20';
  const baseDay = (iso) => ({ c0: 'SLM', c2: 'IML', c1: 'SLA', c3: 'IAL', ...(iso ? {} : {}) });
  const makeFullWeekGrid = (overrides = {}) => {
    const g = { c0: {}, c1: {}, c2: {}, c3: {} };
    for (const d of w2Days.filter((x) => !x.isWeekend)) {
      const base = baseDay(d.iso);
      for (const m of coRoster) g[m.id][d.iso] = base[m.id];
    }
    for (const [id, map] of Object.entries(overrides)) Object.assign(g[id], map);
    return g;
  };

  // 1. Plain CO and CO (Redeem PCO) with 0 prior weekend & 0 PCO must both warn in Flag Summary & Fairness Alerts and compute -1 / -2 PCO display values
  const noCoPlain = makeFullWeekGrid({ c2: { [mon11]: 'CO' } });
  const unbackedPlain = api.findUnbackedCOCells({ roster: coRoster, days: janDays, grid: noCoPlain, holidays: {} });
  const statsPlain = api.computeMemberStats(coRoster, janDays, noCoPlain, {});
  assert.equal(api.computeDisplayPendingCO(statsPlain[2], unbackedPlain), -1);
  const noCoTwoPlain = makeFullWeekGrid({ c2: { [mon11]: 'CO', [tue12]: 'CO' } });
  const unbackedTwoPlain = api.findUnbackedCOCells({ roster: coRoster, days: janDays, grid: noCoTwoPlain, holidays: {} });
  assert.equal(api.computeDisplayPendingCO(api.computeMemberStats(coRoster, janDays, noCoTwoPlain, {})[2], unbackedTwoPlain), -2);
  const flagsPlain = api.computeFlagSummary({ roster: coRoster, days: janDays, grid: noCoPlain, weekends: [], holidays: {}, unbackedCOCells: unbackedPlain });
  assert.ok(flagsPlain.some((f) => f.category === 'co_credit' && f.dateIso === mon11 && f.severity === 'error' && f.message.includes('Dnyandip') && f.message.includes('no earned weekend comp-off or Pending CO')));
  const fairAlerts = api.computeFairnessAlerts(statsPlain, { unbackedCOCells: unbackedPlain });
  assert.ok(fairAlerts.some((al) => al.category === 'CO Balance' && al.message.includes('Dnyandip') && al.message.includes('PCO: -1') && al.message.includes('11-Jan')));

  const noCoRedeem = makeFullWeekGrid({ c2: { [mon11]: 'CO' } });
  const redeemMeta = { holidayWorkedCells: {}, redeemedCOCells: { c2: { [mon11]: true } }, warnings: [], generatedAt: '' };
  const unbackedRedeem = api.findUnbackedCOCells({ roster: coRoster, days: janDays, grid: noCoRedeem, holidays: {}, metadata: redeemMeta });
  assert.equal(api.computeDisplayPendingCO(api.computeMemberStats(coRoster, janDays, noCoRedeem, {}, redeemMeta)[2], unbackedRedeem), -1);
  const flagsRedeem = api.computeFlagSummary({
    roster: coRoster, days: janDays, grid: noCoRedeem, weekends: [], holidays: {}, metadata: redeemMeta,
  });
  assert.ok(flagsRedeem.some((f) => f.dateIso === mon11 && f.severity === 'error' && f.message.includes('no Pending CO available')));

  // 2. Earned holiday Pending CO: plain CO warns missing_pco_tag; switching to CO (Redeem PCO) clears warning cleanly
  const holEarnedGrid = makeFullWeekGrid({ c2: { [fri15]: 'IML', [mon11]: 'CO' } });
  const flagsMissingTag = api.computeFlagSummary({
    roster: coRoster, days: janDays, grid: holEarnedGrid, weekends: [], holidays: { Pune: [fri15] },
  });
  assert.ok(flagsMissingTag.some((f) => f.dateIso === mon11 && f.severity === 'warning' && f.message.includes('CO (Redeem PCO)')));
  const flagsValidRedeem = api.computeFlagSummary({
    roster: coRoster, days: janDays, grid: holEarnedGrid, weekends: [], holidays: { Pune: [fri15] },
    metadata: { holidayWorkedCells: { c2: { [fri15]: true } }, redeemedCOCells: { c2: { [mon11]: true } }, warnings: [], generatedAt: '' },
  });
  assert.equal(flagsValidRedeem.some((f) => f.message.includes('Dnyandip') && f.message.includes('CO')), false);

  // 3. Working Sat-Sun backs 2 CO days next week; a 3rd CO without PCO must flag
  const wkndGrid = makeFullWeekGrid({
    c2: { '2027-01-09': 'IA', '2027-01-10': 'IA', [mon11]: 'CO', [tue12]: 'CO', [wed13]: 'CO' },
  });
  const unbackedOn3rd = api.findUnbackedCOCells({ roster: coRoster, days: janDays, grid: wkndGrid, holidays: {} });
  assert.deepEqual(unbackedOn3rd.map((u) => u.dateIso), [wed13]);
  assert.equal(unbackedOn3rd[0].reason, 'no_compoff_or_pco');
  const coStatusBefore3rd = api.getMemberCOStatusForDate({ member: coRoster[2], dateIso: tue12, days: janDays, grid: wkndGrid, holidays: {} });
  assert.equal(coStatusBefore3rd.workedPriorWeekend, true);
  assert.equal(coStatusBefore3rd.remainingRecoveryCO, 0);

  // 4. Cross-month weekend recovery (Oct 31 / Nov 1 worked -> Nov 2-3 CO valid without warnings)
  const octPrev = { c2: { '2026-10-31': 'IA' } };
  const novDays = api.getExtendedMonthDays(2026, 10);
  const novCarryCO = api.computeCarryOver(coRoster, {
    '2026-10': { monthKey: '2026-10', year: 2026, monthIndex: 9, hasGenerated: true, holidays: {}, weekends: [], leaveRequests: [], grid: { c2: { '2026-10-31': 'IA', '2026-11-01': 'IA' } }, metadata: null, updatedAt: '2026-10-31T00:00:00Z' },
  }, 2026, 10);
  const novGrid = { c2: { '2026-11-01': 'IA', '2026-11-02': 'CO', '2026-11-03': 'CO' } };
  assert.equal(
    api.findUnbackedCOCells({ roster: [coRoster[2]], days: novDays, grid: novGrid, carryOver: novCarryCO, previousMonthGrid: octPrev }).length,
    0
  );
  // Excess CO in a later week with 0 PCO still warns
  const novExcessGrid = { c2: { '2026-11-01': 'IA', '2026-11-02': 'CO', '2026-11-03': 'CO', [wed20.replace('2027-01', '2026-11')]: 'CO' } };
  assert.deepEqual(
    api.findUnbackedCOCells({ roster: [coRoster[2]], days: novDays, grid: novExcessGrid, carryOver: novCarryCO, previousMonthGrid: octPrev }).map((u) => u.dateIso),
    ['2026-11-20']
  );
}
console.log('Unbacked CO & Pending CO Flag Summary regression tests passed.');

// A CO copied to an adjacent month must never create its own entitlement.
{
  const member = roster[0], id = member.id;
  let checks = 0;
  for (let month = 0; month < 12; month++) {
    const days = api.getExtendedMonthDays(2027, month);
    const { iso, dow, weekMonIso } = days[0];
    if (dow < 2 || dow > 5) continue;
    const sat = api.addDaysIso(weekMonIso, -2), sun = api.addDaysIso(sat, 1);
    const monthKey = sat.slice(0, 7);
    for (const shift of ['', 'STANDBY', 'IA', 'Gen']) for (const mirrored of [false, true]) {
      const worked = shift === 'IA' || shift === 'Gen';
      const row = { [sat]: shift, [sun]: shift, ...(mirrored ? { [iso]: 'CO' } : {}) };
      const previous = { monthKey, year: Number(sat.slice(0, 4)), monthIndex: Number(sat.slice(5, 7)) - 1,
        hasGenerated: true, grid: { [id]: row }, holidays: {}, weekends: [], leaveRequests: [], metadata: null };
      const carryOver = api.computeCarryOver([member], { [monthKey]: previous }, 2027, month);
      const input = { member, roster: [member], dateIso: iso, days, carryOver,
        grid: { [id]: { [iso]: 'CO' } }, previousMonthGrid: previous.grid };
      const status = api.getMemberCOStatusForDate(input);
      assert.equal(status.workedPriorWeekend, worked, iso);
      assert.equal(status.weekendQuota, worked ? 2 : 0, iso);
      assert.equal(api.findUnbackedCOCells(input).length, worked ? 0 : 1, iso);
      assert.equal(api.getMemberCOStatusForDate({ ...input, previousMonthGrid: null }).workedPriorWeekend, worked);
      checks++;
    }
  }
  assert.equal(checks, 56);

  // January 1 is Friday. Two December recovery days consume the full allowance.
  const first = '2027-01-01';
  const used = { member, roster: [member], days: api.getExtendedMonthDays(2027, 0), dateIso: first,
    grid: { [id]: { [first]: 'CO' } }, previousMonthGrid: { [id]: {
      '2026-12-26': 'IM', '2026-12-28': 'CO', '2026-12-29': 'CO', [first]: 'CO',
    } } };
  assert.equal(api.getMemberCOStatusForDate(used).weekendQuota, 0);
  assert.deepEqual(api.findUnbackedCOCells(used).map(c => c.dateIso), [first]);
  const redeemed = { ...used, previousMonthRedeemed: { [id]: { '2026-12-29': true } } };
  assert.equal(api.getMemberCOStatusForDate(redeemed).weekendQuota, 1);
  assert.deepEqual(api.findUnbackedCOCells(redeemed), []);

  // Saturday, October 31 supports recovery starting Monday, November 2 only.
  const split = { member, days: api.getExtendedMonthDays(2026, 10), grid: { [id]: {} },
    carryOver: { [id]: { prevBoundaryWeekendWorked: true } } };
  for (const [dateIso, expected] of [['2026-11-01', 0], ['2026-11-02', 2], ['2026-11-09', 0]]) {
    assert.equal(api.getMemberCOStatusForDate({ ...split, dateIso }).weekendQuota, expected);
  }
  console.log('Cross-month CO duty, standby, mirroring, redemption and split-weekend tests passed.', checks);
}
