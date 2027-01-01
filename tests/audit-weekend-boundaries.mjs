import assert from 'node:assert/strict';
import { build } from 'esbuild';

const bundle = await build({
  stdin: { contents: `export * from './src/engine/scheduler';
    export * from './src/engine/carryOver';
    export * from './src/engine/stats';
    export * from './src/engine/boundarySync';
    export * from './src/engine/weekendWeekRules';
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
