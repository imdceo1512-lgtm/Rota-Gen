import { createRequire } from 'node:module';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import assert from 'node:assert/strict';

const require = createRequire(import.meta.url);
const api = require(resolve('audit-results/engine-bundle.cjs'));
const xlsx = require('xlsx-js-style');
const results = [];
async function check(name, fn) {
  try { const evidence = await fn(); results.push({ name, status: 'PASS', evidence }); }
  catch (e) { results.push({ name, status: 'FAIL', error: String(e) }); }
}
const roster = [{ id: 'x', name: '=1+1', location: 'Chennai', role: 'SME' }];
const days = api.getMonthDays(2027, 0);
const grid = { x: Object.fromEntries(days.map(d => [d.iso, d.isWeekend ? '' : 'IM'])) };
const holidays = { Chennai: [] };
const args = { teamName: 'Audit Test', year: 2027, monthIndex: 0, roster, days, grid, holidays,
  stats: api.computeMemberStats(roster, days, grid, holidays),
  coverage: api.computeDayCoverage(roster, days, grid) };
let blob, download;
globalThis.document = { body: { appendChild() {}, removeChild() {} },
  createElement() { return { click() { download = this.download; } }; } };
const createUrl = URL.createObjectURL, revokeUrl = URL.revokeObjectURL;
URL.createObjectURL = b => { blob = b; return 'blob:audit'; };
URL.revokeObjectURL = () => {};
await check('CSV export produces a downloadable file', async () => {
  api.exportToCsv(args); const csv = await blob.text();
  assert.ok(csv.includes('Member,Location,Role'));
  assert.ok(download.endsWith('.csv'));
  return { filename: download, bytes: blob.size };
});
await check('CSV neutralizes spreadsheet formulas in user-controlled names', async () => {
  api.exportToCsv(args); const csv = await blob.text();
  const unsafe = csv.split('\r\n').some(row => row.startsWith('=1+1,'));
  if (unsafe) throw Error('Name beginning with = is exported as an unescaped formula cell');
  return 'Formula prefix neutralized';
});
await check('CSV escapes commas, quotes and newlines', async () => {
  const modified = { ...args, roster: [{ ...roster[0], name: 'Member, "A"\nB' }] };
  api.exportToCsv(modified); const csv = await blob.text();
  assert.ok(csv.includes('"Member, ""A""\nB"'));
  return 'Quoted multiline field preserved';
});
await check('JSON backup round trip', async () => {
  api.exportBackupJson({ roster, months: {}, accessConfig: { admins: [], requests: [] }, auditLog: [] });
  const parsed = api.parseBackupJson(await blob.text());
  assert.deepEqual(parsed.roster, roster); assert.equal(parsed.version, 2);
  return { filename: download, version: parsed.version };
});
await check('Excel workbook contains readable sheets and data', async () => {
  await api.exportToExcel(args);
  assert.ok(download.endsWith('.xlsx'), 'No workbook created');
  const bytes = Buffer.from(await blob.arrayBuffer());
  const wb = xlsx.read(bytes, { type: 'buffer' });
  assert.equal(wb.SheetNames.length, 4);
  const archive = xlsx.CFB.read(bytes, { type: 'buffer' });
  const sheets = archive.FileIndex.filter(entry => /^sheet\d+\.xml$/.test(entry.name));
  assert.equal(sheets.length, 4);
  for (const sheet of sheets) {
    const xml = new TextDecoder().decode(sheet.content);
    assert.ok(xml.includes('fitToPage="1"') && xml.includes('fitToWidth="1"'));
  }
  return { filename: download, sheets: wb.SheetNames, printWidthPages: 1 };
});
await check('Excel shift foreground and background contrast', () => {
  const luminance = hex => {
    const rgb = hex.match(/../g).map(x => parseInt(x, 16) / 255)
      .map(v => v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4);
    return .2126 * rgb[0] + .7152 * rgb[1] + .0722 * rgb[2];
  };
  const pairs = [...Object.entries(api.SHIFT_STYLES), ...Object.entries(api.WEEKEND_SHIFT_STYLE_OVERRIDES).map(([k, v]) => ['Weekend ' + k, v])];
  const ratios = pairs.map(([code, s]) => {
    const a = luminance(s.excelFg), b = luminance(s.excelBg);
    return { code: code || 'Blank', ratio: +((Math.max(a,b)+.05)/(Math.min(a,b)+.05)).toFixed(2) };
  });
  const low = ratios.filter(x => x.ratio < 4.5);
  if (low.length) throw Error('Below 4.5:1 normal-text target: ' + JSON.stringify(low));
  return ratios;
});
URL.createObjectURL = createUrl; URL.revokeObjectURL = revokeUrl;
await mkdir('audit-results', { recursive: true });
await writeFile('audit-results/exports.json', JSON.stringify({ generatedAt: new Date().toISOString(), results }, null, 2));
for (const r of results) console.log(r.status, r.name, r.error ?? JSON.stringify(r.evidence));
if (results.some(r => r.status === 'FAIL')) process.exitCode = 1;
