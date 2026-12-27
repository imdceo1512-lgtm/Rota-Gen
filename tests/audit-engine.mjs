import { build } from 'esbuild';
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';

await mkdir('audit-results', { recursive: true });
const bundle = await build({
  stdin: {
    contents: `
      export * from './src/engine/scheduler';
      export * from './src/engine/stats';
      export * from './src/engine/carryOver';
      export * from './src/utils/dateUtils';
      export * from './src/constants';
      export * from './src/utils/exportUtils';
    `,
    resolveDir: process.cwd(),
    loader: 'ts',
  },
  bundle: true,
  platform: 'node',
  format: 'cjs',
  outfile: 'audit-results/engine-bundle.cjs',
  write: false,
});
await writeFile('audit-results/engine-bundle.cjs', bundle.outputFiles[0].contents);
const api = createRequire(import.meta.url)(resolve('audit-results/engine-bundle.cjs'));
const results = [];
async function check(name, fn) {
  const started = performance.now();
  try {
    const evidence = await fn();
    results.push({ name, status: 'PASS', ms: Math.round(performance.now() - started), evidence });
  } catch (error) {
    results.push({ name, status: 'FAIL', ms: Math.round(performance.now() - started), error: String(error) });
  }
}
const roster = [
  ...Array.from({ length: 8 }, (_, i) => ({ id: 's' + i, name: 'SME ' + i, role: 'SME', location: ['Chennai', 'Pune', 'Bangalore'][i % 3] })),
  ...Array.from({ length: 6 }, (_, i) => ({ id: 'm' + i, name: 'Mid ' + i, role: 'Mid', location: 'Pune' })),
  ...Array.from({ length: 4 }, (_, i) => ({ id: 'j' + i, name: 'Junior ' + i, role: 'Junior', location: 'Chennai' })),
  { id: 'sub', name: 'Sub', role: 'Sub Junior', location: 'Pune' },
  { id: 'lead', name: 'Lead', role: 'Lead', location: 'Chennai' },
  { id: 'new', name: 'New', role: 'New Joinee', location: 'Bangalore' },
];
const holidays = { Chennai: ['2027-01-12'], Pune: ['2027-01-14'], Bangalore: [] };
function generate(year, month, options = {}) {
  const days = api.getExtendedMonthDays(year, month);
  const weekends = api.buildWeekendsForMonth(year, month).map((w, i) => ({
    ...w, mode: ['minimal', 'reduced', 'normal'][i % 3], enableStandby: i % 2 === 0,
  }));
  const input = { roster, days, weekends, holidays, leaveRequests: [], ...options };
  return { ...input, output: api.generateRota(input) };
}
await check('Calendar leap years and month lengths', () => {
  assert.equal(api.getMonthDays(2024, 1).length, 29);
  assert.equal(api.getMonthDays(2025, 1).length, 28);
  assert.equal(api.getMonthDays(2027, 3).length, 30);
  assert.equal(api.getMonthDays(2027, 11).length, 31);
  assert.equal(api.addDaysIso('2027-12-31', 1), '2028-01-01');
  assert.equal(api.getWeekMondayIso('2027-01-03'), '2026-12-28');
  return 'Leap year, year rollover, Sunday week boundary';
});
await check('All 24 month boundaries and weekend definitions', () => {
  let count = 0;
  for (const year of [2024, 2027]) for (let m = 0; m < 12; m++) {
    const days = api.getExtendedMonthDays(year, m);
    assert.equal(days.at(-1).dow, 0);
    assert.equal(new Set(days.map(d => d.iso)).size, days.length);
    const weekends = api.buildWeekendsForMonth(year, m);
    assert.equal(new Set(weekends.map(w => w.id)).size, weekends.length);
    for (const w of weekends) assert.equal(api.addDaysIso(w.satDate, 1), w.sunDate);
    count++;
  }
  return { months: count };
});
await check('Generated grid shape and valid shift codes across 12 months', () => {
  let cells = 0, warnings = 0;
  for (let m = 0; m < 12; m++) {
    const { days, output } = generate(2027, m);
    for (const member of roster) for (const day of days) {
      const value = output.grid[member.id]?.[day.iso];
      assert.ok(api.ALL_SHIFT_CODES.includes(value), member.id + ' ' + day.iso + ' ' + value);
      cells++;
    }
    warnings += output.metadata.warnings.length;
  }
  return { cells, warnings };
});
await check('Weekday leave is preserved', () => {
  const { output } = generate(2027, 0, { leaveRequests: [
    { id: 'r1', memberId: 's0', dates: ['2027-01-05', '2027-01-06'], type: 'CL' },
    { id: 'r2', memberId: 'm0', dates: ['2027-01-11'], type: 'FL' },
    { id: 'r3', memberId: 'j0', dates: ['2027-01-13'], type: 'SL' },
  ] });
  assert.equal(output.grid.s0['2027-01-05'], 'CL');
  assert.equal(output.grid.s0['2027-01-06'], 'CL');
  assert.equal(output.grid.m0['2027-01-11'], 'FL');
  assert.equal(output.grid.j0['2027-01-13'], 'SL');
  return 'CL, FL and SL on weekdays';
});
await check('Lead and New Joinee weekday restrictions', () => {
  const { days, output } = generate(2027, 0);
  for (const d of days) for (const id of ['lead', 'new']) {
    const code = output.grid[id][d.iso];
    assert.ok(!d.isWeekend || !api.isActiveWorkingShift(code), id + ' weekend ' + d.iso + ' ' + code);
    assert.ok(!['IM', 'SLM', 'IML', 'STANDBY'].includes(code), id + ' ' + d.iso + ' ' + code);
  }
  return 'No morning, standby or active weekend assignments';
});
await check('Coverage and fairness calculations remain internally consistent', () => {
  const { days, output } = generate(2027, 0);
  const stats = api.computeMemberStats(roster, days, output.grid, holidays, output.metadata);
  const coverage = api.computeDayCoverage(roster, days, output.grid, 2, 4);
  assert.equal(stats.length, roster.length);
  assert.equal(coverage.length, days.length);
  for (const s of stats) {
    assert.equal(s.totalShifts, s.weekdayShifts + s.weekendShifts);
    assert.ok(s.pendingCO >= 0 && Number.isFinite(s.pendingCO));
  }
  return { criticalDays: coverage.filter(x => x.isCritical).length, warnings: output.metadata.warnings.length, overrides: output.extremeOverrides.length };
});
await check('Inadequate staffing produces visible warnings or override proposals', () => {
  const { output } = generate(2027, 0, { roster: roster.slice(-2) });
  assert.ok(output.metadata.warnings.length + output.extremeOverrides.length > 0);
  return { warnings: output.metadata.warnings.length, overrides: output.extremeOverrides.length };
});
await check('Carry-over excludes overflow days from monthly totals', () => {
  const { days, weekends, output } = generate(2027, 2);
  const record = { monthKey: '2027-03', year: 2027, monthIndex: 2, hasGenerated: true, holidays, leaveRequests: [], weekends, grid: output.grid, metadata: output.metadata, rosterSnapshot: roster, updatedAt: '2027-03-01T00:00:00Z' };
  const carry = api.computeCarryOver(roster, { '2027-03': record }, 2027, 3);
  assert.ok(days.some(d => d.isOverflow));
  const stats = api.computeMemberStats(roster, days, output.grid, holidays, output.metadata);
  for (const s of stats) assert.equal(carry[s.memberId].totalShifts, s.totalShifts);
  return { overflowDays: days.filter(d => d.isOverflow).length };
});
await check('Backup parser rejects malformed payloads', () => {
  for (const raw of ['{', 'null', '{}', '{"roster":{},"months":{}}']) assert.throws(() => api.parseBackupJson(raw));
  const valid = api.parseBackupJson(JSON.stringify({ roster, months: {} }));
  assert.equal(valid.roster.length, roster.length);
  return 'Malformed JSON and invalid top-level shapes rejected; basic payload accepted';
});
await check('Backup parser rejects invalid nested month records', () => {
  assert.throws(() => api.parseBackupJson(JSON.stringify({ roster, months: { '2027-99': { grid: 'invalid' } } })));
  return 'Invalid month and grid rejected';
});
await mkdir('audit-results', { recursive: true });
await writeFile('audit-results/engine.json', JSON.stringify({ generatedAt: new Date().toISOString(), results }, null, 2));
for (const r of results) console.log(r.status, r.name, r.error ?? JSON.stringify(r.evidence));
if (results.some(r => r.status === 'FAIL')) process.exitCode = 1;
