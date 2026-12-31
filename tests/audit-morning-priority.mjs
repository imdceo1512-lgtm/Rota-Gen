import assert from 'node:assert/strict';
import { build } from 'esbuild';

const bundle = await build({
  stdin: { contents: "export * from './src/engine/morningRoleRules'; export * from './src/engine/scheduler'; export * from './src/engine/stats'; export * from './src/utils/dateUtils';", resolveDir: process.cwd(), loader: 'ts' },
  bundle: true, platform: 'node', format: 'esm', write: false,
});
const api = await import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].contents).toString('base64'));
const roster = [
  { id: 's1', name: 'SME One', role: 'SME', location: 'East' },
  { id: 's2', name: 'SME Two', role: 'SME', location: 'East' },
  { id: 'm1', name: 'Mid One', role: 'Mid', location: 'East' },
  { id: 'j1', name: 'Junior One', role: 'Junior', location: 'East' },
];
const days = api.getMonthDays(2027, 0).filter(d => !d.isWeekend).slice(0, 5);
const input = { roster, days, weekends: [], holidays: {}, leaveRequests: [], morningHeadcount: 1, afternoonHeadcount: 2 };
const { grid } = api.generateRota(input);
for (const day of days) {
  const cells = roster.map(m => [m, grid[m.id][day.iso]]);
  assert.equal(cells.filter(([, c]) => c === 'SLM').length, 1, day.iso + ' SLM');
  assert.equal(cells.filter(([, c]) => c === 'IML').length, 1, day.iso + ' IML');
  assert.equal(cells.filter(([, c]) => api.isMorningShift(c)).length, 2, day.iso + ' morning size');
  assert.equal(cells.find(([, c]) => c === 'SLM')[0].role, 'SME');
  assert.ok(['Mid', 'Junior', 'Sub Junior'].includes(cells.find(([, c]) => c === 'IML')[0].role));
}
const day = days[0];
const broken = { s1: { [day.iso]: 'SLM' }, s2: { [day.iso]: 'SLA' }, m1: { [day.iso]: 'IA' }, j1: { [day.iso]: 'IAL' } };
const coverage = api.computeDayCoverage(roster, [day], broken, 1, 2)[0];
assert.equal(coverage.isCritical, true);
assert.ok(coverage.warnings.includes('IM missing IML'));
const invalid = { m1: { [day.iso]: 'SLM' }, s1: { [day.iso]: 'IML' } };
assert.equal(api.changedMorningRoleViolations(invalid, roster).length, 1);
assert.equal(api.changedMorningRoleViolations(invalid, roster, invalid).length, 0);
const invalidCoverage = api.computeDayCoverage(roster, [day], invalid, 2, 2)[0];
assert.equal(invalidCoverage.hasSLM, false);
const overlap = { s1: { [day.iso]: 'SLM' }, s2: { [day.iso]: 'SLM' }, m1: { [day.iso]: 'IML' }, j1: { [day.iso]: 'IAL' } };
const overlapCoverage = api.computeDayCoverage(roster, [day], overlap, 2, 2)[0];
assert.equal(overlapCoverage.isCritical, true);
assert.ok(overlapCoverage.warnings.includes('Multiple SLM assignments'));
assert.ok(overlapCoverage.warnings.includes('Morning exceeds configured headcount'));
console.log('MORNING PRIORITY TESTS PASSED');
