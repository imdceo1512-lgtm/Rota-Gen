import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { build } from 'esbuild';

const bundled = await build({
  stdin: { contents: "export * from './worker/src/versions'; export * from './src/utils/rotaCellSelection'; export * from './src/utils/versionRestore'; export * from './src/utils/weekendOverride'; export * from './src/engine/scheduler'; export * from './src/engine/carryOver'; export * from './src/utils/dateUtils';", resolveDir: process.cwd(), loader: 'ts' },
  bundle: true, platform: 'node', format: 'esm', write: false,
});
const api = await import('data:text/javascript;base64,' + Buffer.from(bundled.outputFiles[0].contents).toString('base64'));
const sql = new DatabaseSync(':memory:');
sql.exec(api.VERSION_TABLE_SQL);
sql.exec('CREATE TABLE rota_months (team_id TEXT, month_key TEXT, updated_at TEXT, payload TEXT, PRIMARY KEY(team_id, month_key))');
const db = { prepare(query) { return { bind(...args) { return { run: () => sql.prepare(query).run(...args) }; } }; } };
const run = statement => statement.run();
const jan = new Date('2027-01-01T00:05:00Z');
assert.deepEqual(api.retentionMonths(jan), { previous: '2026-12', current: '2027-01', next: '2027-02' });
assert.deepEqual(api.retentionMonths(new Date('2026-12-31T23:59:59Z')), { previous: '2026-11', current: '2026-12', next: '2027-01' });
const insert = sql.prepare('INSERT INTO rota_month_versions VALUES (?, ?, ?, ?, ?)');
for (const team of ['a', 'b']) for (const month of ['2026-11', '2026-12', '2027-01', '2027-02', '2027-03']) {
  for (let n = 1; n <= 7; n++) insert.run(team, month, '2027-01-01T00:00:0' + n + '.000Z', 'tester', '{"n":' + n + '}');
}
sql.prepare('INSERT INTO rota_months VALUES (?, ?, ?, ?)').run('a', '2027-01', 'revision', '{"original":true}');
run(api.pruneVersions(db, jan, 'a', { monthKey: '2027-01', updatedAt: 'stale' }));
assert.equal(sql.prepare('SELECT COUNT(*) AS n FROM rota_month_versions').get().n, 70);
run(api.pruneVersions(db, jan, 'a', { monthKey: '2027-01', updatedAt: 'revision' }));
const counts = team => Object.fromEntries(sql.prepare('SELECT month_key, COUNT(*) AS n FROM rota_month_versions WHERE team_id=? GROUP BY month_key').all(team).map(r => [r.month_key, r.n]));
assert.deepEqual(counts('a'), { '2026-11': 1, '2026-12': 3, '2027-01': 5, '2027-02': 3, '2027-03': 1 });
assert.equal(counts('b')['2027-01'], 7);
run(api.pruneVersions(db, jan));
assert.deepEqual(counts('b'), counts('a'));
assert.equal(sql.prepare('SELECT payload FROM rota_months').get().payload, '{"original":true}');
run(api.snapshotMonth(db, 'a', '2027-01', 'revision', 'tester'));
assert.equal(sql.prepare('SELECT payload FROM rota_month_versions WHERE updated_at=?').get('revision').payload, '{"original":true}');
sql.close();

const days = api.getExtendedMonthDays(2027, 0);
const roster = [{id:'s',name:'SME',role:'SME',location:'X'}, {id:'j',name:'Junior',role:'Junior',location:'Y'}];
const carry = api.emptyCarryOver();
carry.prevBoundaryCells = { '2027-01-01': 'CL' };
const input = { roster, days, holidays: {}, leaveRequests: [], weekends: api.buildWeekendsForMonth(2027, 0), carryOver:{s:carry} };
const initial = api.generateRota(input);
const regenerated = api.generateRota({...input, preserveBoundaryCells:false});
assert.equal(initial.grid.s['2027-01-01'], 'CL');
assert.notEqual(regenerated.grid.s['2027-01-01'], 'CL');
for (const member of roster) for (const day of days) assert.ok(day.iso in regenerated.grid[member.id]);

const selected = api.toggleRotaCell(api.toggleRotaCell(new Map(), 'member|1', '2027-01-04'), 'member|1', '2027-01-05');
assert.equal(selected.size, 2);
assert.equal(api.toggleRotaCell(selected, 'member|1', '2027-01-04').size, 1);
assert.notEqual(api.rotaCellKey('a|b', 'c'), api.rotaCellKey('a', 'b|c'));

api.assertRestoreTeam('a', 'a', 'alpha', 'alpha');
api.assertRestoreTeam('a', 'a', 'A', 'alpha');
assert.throws(() => api.assertRestoreTeam('a', 'b', 'beta', 'beta'), /team changed/);
assert.throws(() => api.assertRestoreTeam('a', 'a', 'beta', 'alpha'), /team changed/);
assert.throws(() => api.assertRestoreTeam('', '', '', ''), /team changed/);

const overrideRoster = [
  { id: 's', name: 'SME', role: 'SME', location: 'X' },
  { id: 'j1', name: 'Junior 1', role: 'Junior', location: 'X' },
  { id: 'j2', name: 'Junior 2', role: 'Junior', location: 'X' },
  { id: 'j3', name: 'Junior 3', role: 'Junior', location: 'X' },
];
const sat = '2027-03-06', sun = '2027-03-07';
const overrideGrid = { s: { [sat]: '', [sun]: '' }, j1: { [sat]: 'IA', [sun]: 'IA' },
  j2: { [sat]: '', [sun]: '' }, j3: { [sat]: 'IAL', [sun]: 'IAL' } };
const reducedOverride = api.applyWeekendSideOverride(overrideGrid, overrideRoster, 'j2', [sat, sun], 'IA', 'reduced');
assert.equal(reducedOverride.j2[sat], 'IA');
assert.equal(reducedOverride.j1[sat], '');
assert.equal(reducedOverride.j1[sun], '');
assert.equal(overrideGrid.j1[sat], 'IA', 'Original grid must remain unchanged');
const normalOverride = api.applyWeekendSideOverride(overrideGrid, overrideRoster, 's', [sat, sun], 'IA', 'normal');
assert.equal(normalOverride.s[sat], 'IA');
assert.equal(normalOverride.j1[sat], '', 'Existing IAL means redundant plain slot is removed');
assert.equal(normalOverride.j3[sat], 'IAL');
const noAlertGrid = { ...overrideGrid, j3: { [sat]: '', [sun]: '' } };
const withAlert = api.applyWeekendSideOverride(noAlertGrid, overrideRoster, 's', [sat, sun], 'IA', 'normal');
assert.equal(withAlert.j1[sat], 'IAL');
assert.equal(withAlert.j1[sun], 'IAL');
assert.equal(api.applyWeekendSideOverride(normalOverride, overrideRoster, 'j2', [sat, sun], 'IA', 'normal'), null,
  'An existing SME must not be displaced');
assert.equal(api.applyWeekendSideOverride(overrideGrid, overrideRoster, 'j2', ['2030-01-01'], 'IM', 'minimal'), null);
const creditBefore = { j1: { [sat]: 'IA', [sun]: 'H' }, j2: { [sat]: '', [sun]: '' } };
const creditAfter = { j1: { [sat]: '', [sun]: 'Weekend' }, j2: { [sat]: 'IA', [sun]: '' } };
const credits = api.reconcileOverrideCredits(creditBefore, creditAfter, overrideRoster,
  { X: [sat, sun] }, { holidayWorkedCells: { j1: { [sat]: true } }, redeemedCOCells: { j1: { [sun]: true } },
    holidayRefCells: { j1: { [sun]: sat } }, warnings: [], generatedAt: '2027-03-01T00:00:00Z' });
assert.equal(credits.holidayWorkedCells.j1[sat], undefined);
assert.equal(credits.holidayWorkedCells.j2[sat], true);
assert.equal(credits.holidayWorkedCells.j1[sun], true);
assert.equal(credits.redeemedCOCells.j1[sun], undefined);
assert.equal(credits.holidayRefCells.j1[sun], undefined);

// Weekend ExtremeOverride must never assign duplicate IA alongside a Junior/Mid placeholder
const tightRoster = [
  { id: 's0', name: 'SME One', role: 'SME', location: 'Chennai' },
  { id: 's1', name: 'SME Two', role: 'SME', location: 'Pune' },
  { id: 'j0', name: 'Junior One', role: 'Junior', location: 'Chennai' },
  { id: 'j1', name: 'Junior Two', role: 'Junior', location: 'Bangalore' },
];
const tightWeekends = api.buildWeekendsForMonth(2027, 2); // Mar 2027
const wk1 = tightWeekends[0]; // Mar 6-7, Mon Mar 1
const tightMon = wk1.weekMonDate;
const tightLeaves = [{ id: 'lv1', memberId: 's1', type: 'CL', dates: [tightMon] }];

const redOut = api.generateRota({ roster: tightRoster, days: api.getExtendedMonthDays(2027, 2), holidays: {}, leaveRequests: tightLeaves, weekends: tightWeekends });
const redSatCodes = tightRoster.map(m => redOut.grid[m.id][wk1.satDate]);
assert.equal(redSatCodes.filter(c => c === 'IA').length, 0, 'Reduced mode leaves IA slot for SME ExtremeOverride instead of assigning Junior placeholder IA');
assert.ok(redOut.extremeOverrides.some(o => o.satDate === wk1.satDate && o.role === 'IA' && o.memberId === 's1'));

const normOut = api.generateRota({ roster: tightRoster, days: api.getExtendedMonthDays(2027, 2), holidays: {}, leaveRequests: tightLeaves, weekends: tightWeekends.map(w => ({ ...w, mode: 'normal' })) });
const normSatCodes = tightRoster.map(m => normOut.grid[m.id][wk1.satDate]);
assert.equal(normSatCodes.filter(c => c === 'IA').length, 0, 'Normal mode assigns IAL to partner and reserves IA for SME ExtremeOverride');
assert.ok(normSatCodes.includes('IAL'));
assert.ok(normOut.extremeOverrides.some(o => o.satDate === wk1.satDate && o.role === 'IA' && o.memberId === 's1'));

const fallbackRoster = [overrideRoster[0], ...['j1','j2','j3','j4'].map(id => ({
  id, name: id, role: 'Junior', location: 'X'
}))];
const fallbackOut = api.generateRota({
  roster: fallbackRoster, days: api.getExtendedMonthDays(2027, 2), holidays: {},
  weekends: tightWeekends.map(w => ({ ...w, mode: 'reduced' })),
  leaveRequests: ['s','j4'].map(id => ({ id: 'lv-' + id, memberId: id, type: 'CL', dates: [tightMon] })),
});
assert.equal(fallbackOut.extremeOverrides.some(o => o.satDate === wk1.satDate && o.role === 'IA'), false,
  'A non-SME must not be offered to fill an SME warning when IA already has coverage');

// Mid must not steal SLA when an SME with high cumulative slmSla carryOver is on IA
const slaRoster = [
  { id: 's0', name: 'SME A', role: 'SME', location: 'Chennai' },
  { id: 's1', name: 'SME B', role: 'SME', location: 'Pune' },
  { id: 's2', name: 'SME C', role: 'SME', location: 'Bangalore' },
  { id: 's3', name: 'SME D', role: 'SME', location: 'Chennai' },
  { id: 's4', name: 'SME E', role: 'SME', location: 'Pune' },
  { id: 'm0', name: 'Mid A', role: 'Mid', location: 'Pune' },
  { id: 'j0', name: 'Jun A', role: 'Junior', location: 'Chennai' },
  { id: 'j1', name: 'Jun B', role: 'Junior', location: 'Bangalore' },
  { id: 'j2', name: 'Jun C', role: 'Junior', location: 'Chennai' },
  { id: 'j3', name: 'Jun D', role: 'Junior', location: 'Pune' },
];
const slaCarry = Object.fromEntries(slaRoster.map(m => [m.id, { ...api.emptyCarryOver(), slmSla: m.role === 'SME' ? 14 : 0 }]));
const slaDays = api.getExtendedMonthDays(2027, 0);
const slaOut = api.generateRota({ roster: slaRoster, days: slaDays, holidays: {}, leaveRequests: [], weekends: api.buildWeekendsForMonth(2027, 0), carryOver: slaCarry });
for (const d of slaDays) {
  if (d.isWeekend) continue;
  if (slaOut.grid.m0[d.iso] === 'SLA') {
    const idleSmeOnIa = ['s0','s1','s2','s3','s4'].some(id => slaOut.grid[id][d.iso] === 'IA');
    assert.equal(idleSmeOnIa, false, 'Mid took SLA while an SME sat on plain IA on ' + d.iso);
  }
}

// When no non-weekend SME is free for IA, an available Mid takes SLA instead of pulling a Weekend DBA for SLA
// Preserve the alphabetical tie-break order for this specific weekend lineup.
const midSlaRoster = [
  { id: 'r0', name: 'Member L', role: 'SME', location: 'Bangalore' },
  { id: 'r1', name: 'Member D', role: 'SME', location: 'Bangalore' },
  { id: 'r2', name: 'Member C', role: 'Lead', location: 'Chennai' },
  { id: 'r3', name: 'Member A', role: 'SME', location: 'Pune' },
  { id: 'r4', name: 'Member I', role: 'SME', location: 'Bangalore' },
  { id: 'r5', name: 'Member F', role: 'SME', location: 'Chennai' },
  { id: 'r6', name: 'Member G', role: 'SME', location: 'Chennai' },
  { id: 'r7', name: 'Member H', role: 'Junior', location: 'Chennai' },
  { id: 'r8', name: 'Member E', role: 'Junior', location: 'Chennai' },
  { id: 'r9', name: 'Member J', role: 'Junior', location: 'Bangalore' },
  { id: 'r10', name: 'Member K', role: 'Mid', location: 'Pune' },
  { id: 'r11', name: 'Member B', role: 'Mid', location: 'Pune' },
];
const midSlaInput = {
  roster: midSlaRoster,
  days: slaDays,
  holidays: { Chennai: ['2027-01-15'], Pune: ['2027-01-15'], Bangalore: ['2027-01-15'] },
  leaveRequests: [
    { id: 'l1', memberId: 'r0', dates: ['2027-01-12'], type: 'CO' },
    { id: 'l2', memberId: 'r0', dates: ['2027-01-13', '2027-01-14'], type: 'CL' },
    { id: 'l3', memberId: 'r3', dates: ['2027-01-12'], type: 'CL' },
    { id: 'l4', memberId: 'r4', dates: ['2027-01-11', '2027-01-12', '2027-01-13', '2027-01-14'], type: 'CL' },
    { id: 'l5', memberId: 'r6', dates: ['2027-01-11', '2027-01-12'], type: 'CO' },
    { id: 'l6', memberId: 'r6', dates: ['2027-01-13', '2027-01-14'], type: 'CL' },
    { id: 'l7', memberId: 'r7', dates: ['2027-01-14'], type: 'CL' },
    { id: 'l8', memberId: 'r8', dates: ['2027-01-12', '2027-01-13'], type: 'CL' },
    { id: 'l9', memberId: 'r9', dates: ['2027-01-13', '2027-01-14'], type: 'CO' },
  ],
  weekends: api.buildWeekendsForMonth(2027, 0),
};
const midSlaOut = api.generateRota(midSlaInput);
// Also exercise an already agreed weekend lineup. Keep weekend shifts fixed during weekday planning.
const fixedCells = Object.fromEntries(Object.entries({ r1:'IM',r3:'IA',r10:'Gen',r7:'STANDBY' })
  .map(([id,code])=>[id,{'2027-01-16':code,'2027-01-17':code}]));
const fixedWeek = api.generateRota({...midSlaInput,protectedEndBoundary:{cells:fixedCells,redeemed:{},holidayRefs:{}}});
for (const d of ['2027-01-12', '2027-01-13', '2027-01-14']) {
  const roleIds = code => midSlaRoster.filter(m => midSlaOut.grid[m.id][d] === code).map(m => m.id);
  for (const code of ['SLM','IML','SLA']) assert.equal(roleIds(code).length, 1, code+' coverage on '+d);
  assert.equal(fixedWeek.grid.r11[d], 'SLA');
  assert.equal(fixedWeek.grid.r5[d], 'SLM');
  assert.equal(Object.values(fixedWeek.grid).filter(row => row[d] === 'IML').length, 1);
  assert.ok(!fixedWeek.extremeOverrides.some(o => o.dateIso===d && (o.role==='SLA' || o.role==='IA')));
  console.log(d, 'fixed lineup', ['SLM','IML','SLA','IAL'].map(code => [code,midSlaRoster.find(m=>fixedWeek.grid[m.id][d]===code)?.id]),'proposals', fixedWeek.extremeOverrides.filter(o=>o.dateIso===d).map(o=>[o.memberId,o.role]));
  assert.equal(midSlaOut.grid.r11[d], 'SLA', 'Available non-weekend Mid should cover SLA on ' + d);
  assert.equal(midSlaOut.extremeOverrides.some(o => o.dateIso === d && (o.role === 'SLA' || o.role === 'IA')), false, 'Weekend DBA must not be proposed for SLA or non-mandatory IA on ' + d);
}

// With a single SME and Mid, retain both morning roles unless a Junior can cover IML.
// Change identities and ordering to exercise the role policy independently of any named person.
let midChecks = 0;
for (const index of [0, 1, 2, 9]) for (const reverse of [false, true]) {
  for (const backup of [null, 'Junior', 'Sub Junior']) for (const out of ['none','Mid','backup']) {
    if (!backup && out === 'backup') continue;
    const days = api.getMonthDays(2027, index).filter(d => !d.isWeekend).slice(0, 2);
    const when = days[1].iso;
    const staff = ['SME','Mid',...(backup ? [backup] : [])].map((role,i) => ({
      id: 'staff-'+midChecks+'-'+i, name:'Member '+i, role, location:'City',
    }));
    const [lead,mid,other] = staff;
    const absent = out==='Mid' ? mid : out==='backup' ? other : null;
    const { grid } = api.generateRota({
      roster:reverse ? [...staff].reverse() : staff, days, weekends:[], holidays:{},
      leaveRequests:absent ? [{id:'absence',memberId:absent.id,dates:[when],type:'CL'}] : [],
    });
    assert.equal(grid[lead.id][when], 'SLM');
    if (absent) assert.equal(grid[absent.id][when], 'CL');
    if (other && absent !== other) assert.equal(grid[other.id][when], 'IML');
    if (absent !== mid) assert.equal(grid[mid.id][when], other && absent !== other ? 'SLA' : 'IML');
    midChecks++;
  }
}
console.log('General Mid SLA and mandatory IML fallback cases passed', midChecks);

// When only a 1-day SME is free before an upcoming SME gap in the same week,
// anchor SLA with a continuous Mid for the full week so IML/IAL stay continuous without mid-week flips,
// and prefer a Weekend Mid over a Weekend SME for mandatory IAL proposals.
const contRoster = [
  { id: 'member-12', name: 'Member 12', role: 'SME', location: 'SiteB' },
  { id: 'member-04', name: 'Member 04', role: 'SME', location: 'SiteB' },
  { id: 'member-03', name: 'Member 03', role: 'Lead', location: 'SiteA' },
  { id: 'member-01', name: 'Member 01', role: 'SME', location: 'SiteC' },
  { id: 'member-09', name: 'Member 09', role: 'SME', location: 'SiteB' },
  { id: 'member-06', name: 'Member 06', role: 'SME', location: 'SiteA' },
  { id: 'member-07', name: 'Member 07', role: 'SME', location: 'SiteA' },
  { id: 'member-08', name: 'Member 08', role: 'Junior', location: 'SiteA' },
  { id: 'member-05', name: 'Member 05', role: 'Junior', location: 'SiteA' },
  { id: 'member-10', name: 'Member 10', role: 'Junior', location: 'SiteB' },
  { id: 'member-11', name: 'Member 11', role: 'Mid', location: 'SiteC' },
  { id: 'member-02', name: 'Member 02', role: 'Mid', location: 'SiteC' },
];
const contOut = api.generateRota({
  roster: contRoster,
  days: slaDays,
  holidays: { SiteA: ['2027-01-01', '2027-01-15'], SiteC: ['2027-01-15', '2027-01-26'], SiteB: ['2027-01-15', '2027-01-26'] },
  leaveRequests: [
    { id: 'absence-1', memberId: 'member-12', dates: ['2027-01-12', '2027-01-13', '2027-01-14'], type: 'Mixed (Auto)' },
    { id: 'absence-2', memberId: 'member-01', dates: ['2027-01-12'], type: 'CL' },
    { id: 'absence-3', memberId: 'member-09', dates: ['2027-01-11', '2027-01-12', '2027-01-13', '2027-01-14'], type: 'CL' },
    { id: 'absence-4', memberId: 'member-07', dates: ['2027-01-11', '2027-01-12'], type: 'CO' },
    { id: 'absence-5', memberId: 'member-07', dates: ['2027-01-13', '2027-01-14'], type: 'CL' },
    { id: 'absence-6', memberId: 'member-08', dates: ['2027-01-14'], type: 'CL' },
    { id: 'absence-7', memberId: 'member-05', dates: ['2027-01-12', '2027-01-13'], type: 'CL' },
    { id: 'absence-8', memberId: 'member-10', dates: ['2027-01-13', '2027-01-14'], type: 'CO' },
    ...['member-09', 'member-06', 'member-07', 'member-08', 'member-10'].map((id, i) => ({
      id: 'h15-' + i, memberId: id, dates: ['2027-01-15'], type: 'Holiday Off (H)',
    })),
  ],
  weekends: api.buildWeekendsForMonth(2027, 0),
  protectedEndBoundary: {
    cells: {
      'member-04': { '2027-01-16': 'IM', '2027-01-17': 'IM' },
      'member-01': { '2027-01-16': 'IA', '2027-01-17': 'IA' },
      'member-11': { '2027-01-16': 'Gen', '2027-01-17': 'Gen' },
      'member-08': { '2027-01-16': 'STANDBY', '2027-01-17': 'STANDBY' },
    },
    redeemed: {},
    holidayRefs: {},
  },
});
for (const d of ['2027-01-11', '2027-01-12', '2027-01-13', '2027-01-14', '2027-01-15']) {
  assert.equal(contOut.grid['member-02'][d], 'SLA', 'Member 02 continuous SLA on ' + d);
}
for (const d of ['2027-01-11', '2027-01-12', '2027-01-13']) {
  assert.equal(contOut.grid['member-08'][d], 'IML', 'Member 08 continuous IML on ' + d);
}
for (const d of ['2027-01-11', '2027-01-12']) {
  assert.equal(contOut.grid['member-10'][d], 'IAL', 'Member 10 continuous IAL on ' + d);
}
assert.equal(contOut.extremeOverrides.some(o => ['2027-01-11','2027-01-12','2027-01-13','2027-01-14','2027-01-15'].includes(o.dateIso) && o.role === 'IA'), false);
assert.equal(contOut.extremeOverrides.some(o => o.dateIso === '2027-01-15' && o.role === 'IAL' && o.memberId === 'member-11'), true, 'Weekend Mid preferred over Weekend SME for IAL on Jan 15');

// A 60-person bulk edit should touch each selected row once and keep its input immutable.
{
  const grid=Object.fromEntries(Array.from({length:61},(_,i)=>['t'+i,{}]));
  const cells=Object.keys(grid).slice(0,60).flatMap(memberId=>slaDays.map(day=>({memberId,dateIso:day.iso})));
  const first=cells[0].dateIso;
  const edit=api.editRotaCells(grid,{t0:{[first]:true}},{t0:{[first]:'2026-12-25'}},cells,'IA');
  assert.equal(edit.count,cells.length);
  assert.equal(edit.grid.t60,grid.t60);
  assert.equal(edit.grid.t0[first],'IA');
  assert.equal(edit.redeemed.t0[first],false);
  assert.equal(edit.references.t0[first],undefined);
  assert.deepEqual(grid.t0,{});
  assert.equal(api.editRotaCells(edit.grid,edit.redeemed,edit.references,cells,'IA').count,0);
  const single=api.editRotaCells(edit.grid,edit.redeemed,edit.references,[cells[0]],'H',true,'2026-12-25');
  assert.equal(single.references.t0[first],'2026-12-25');
  assert.equal(single.redeemed.t0[first],true);
  assert.equal(single.grid.t1,edit.grid.t1);
  console.log('Bulk change, immutability, holiday references and no-op checks passed',cells.length);
}
console.log('Version retention, rollover, scope, direct cell selection, full-month regeneration and scheduler rules passed.');
await import('./audit-weekend-boundaries.mjs');
