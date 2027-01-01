import { readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';

const baseline = JSON.parse(await readFile('audit-results/staging/baseline-integrity.json', 'utf8'));
const response = await fetch('https://rota-gen-api.imdceo1512.workers.dev/api/state', {
  redirect: 'error', signal: AbortSignal.timeout(20000),
});
if (!response.ok) throw Error('Public state returned ' + response.status);
const { roster, months } = await response.json();
const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex').toUpperCase();
const expected = new Map(baseline.months.map(m => [m.month, m.gridSha256]));
const report = {
  checkedAt: new Date().toISOString(),
  baselineTime: baseline.time,
  baselineRosterCount: baseline.rosterRows,
  currentRosterCount: roster.length,
  rosterCountMatches: roster.length === baseline.rosterRows,
  rosterFingerprintComparable: false,
  missingMonths: [...expected.keys()].filter(k => !months[k]),
  additionalMonths: Object.keys(months).filter(k => !expected.has(k)),
  commonMonths: Object.entries(months).filter(([k]) => expected.has(k)).map(([month, r]) => ({
    month, published: r.isPublished === true, gridMatches: hash(r.grid) === expected.get(month),
  })),
};
report.publicScheduleMatchesBaseline = report.rosterCountMatches && !report.missingMonths.length &&
  !report.additionalMonths.length && report.commonMonths.every(m => m.published && m.gridMatches);
await writeFile('audit-results/live-schedule-drift.json', JSON.stringify(report, null, 2));
console.log(JSON.stringify(report));
if (!report.publicScheduleMatchesBaseline) process.exitCode = 1;
