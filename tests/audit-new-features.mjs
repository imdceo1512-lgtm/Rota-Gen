import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { build } from 'esbuild';

const bundled = await build({
  stdin: { contents: "export * from './worker/src/versions'; export * from './src/utils/bulkShift'; export * from './src/engine/scheduler'; export * from './src/engine/carryOver'; export * from './src/utils/dateUtils';", resolveDir: process.cwd(), loader: 'ts' },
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
const grid = {s:{'2027-01-04':'CL','2027-01-11':'IM'},j:{}};
const plan = api.planBulkShift({ roster, days, grid, holidays:{X:['2027-01-18']},
  leaveRequests:[{id:'l',memberId:'s',dates:['2027-01-25'],type:'CL'}], memberIds:['s','j'], weekdays:[1], code:'SLM' });
assert.deepEqual(plan.changes.map(c => c.dateIso), ['2027-01-11']);
assert.equal(plan.skipped, 7);
assert.equal(grid.s['2027-01-11'], 'IM');
const swapRoster = [{id:'a',name:'A',role:'SME',location:'X'},{id:'b',name:'B',role:'SME',location:'Y'}];
const swapInput = {roster:swapRoster,days,grid:{a:{'2027-01-04':'IM'},b:{'2027-01-04':'SLM'}},holidays:{},leaveRequests:[],memberIds:['a'],weekdays:[1],code:'SLM'};
assert.equal(api.planBulkShift(swapInput).skipped, 1);
const swapped = api.planBulkShift({...swapInput,swapExisting:true});
assert.equal(swapped.swaps, 1);
assert.deepEqual(swapped.changes.slice(0,2), [{memberId:'b',dateIso:'2027-01-04',code:'IM'},{memberId:'a',dateIso:'2027-01-04',code:'SLM'}]);
assert.ok(api.planBulkShift({...swapInput,memberIds:['a','b']}).issue);
const carry = api.emptyCarryOver();
carry.prevBoundaryCells = { '2027-01-01': 'CL' };
const input = { roster, days, holidays: {}, leaveRequests: [], weekends: api.buildWeekendsForMonth(2027, 0), carryOver:{s:carry} };
const initial = api.generateRota(input);
const regenerated = api.generateRota({...input, preserveBoundaryCells:false});
assert.equal(initial.grid.s['2027-01-01'], 'CL');
assert.notEqual(regenerated.grid.s['2027-01-01'], 'CL');
for (const member of roster) for (const day of days) assert.ok(day.iso in regenerated.grid[member.id]);
console.log('Version retention, rollover, scope, bulk editing and full-month regeneration passed.');
