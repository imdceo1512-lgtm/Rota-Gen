import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { build } from 'esbuild';

const bundled = await build({
  stdin: { contents: "export * from './worker/src/versions'; export * from './src/utils/rotaCellSelection'; export * from './src/engine/scheduler'; export * from './src/engine/carryOver'; export * from './src/utils/dateUtils';", resolveDir: process.cwd(), loader: 'ts' },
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

console.log('Version retention, rollover, scope, direct cell selection, full-month regeneration and scheduler rules passed.');
