import assert from 'node:assert/strict';
import { build } from 'esbuild';
const bundle = await build({
  stdin: { contents: `
    export * from './src/engine/scheduler';
    export * from './src/engine/stats';
    export * from './src/engine/weekendWeekRules';
    export * from './src/engine/morningRoleRules';
    export * from './src/utils/dateUtils';
  `, resolveDir: process.cwd(), loader: 'ts' },
  bundle: true, platform: 'node', format: 'esm', write: false,
});
const a = await import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].contents).toString('base64'));
let months = 0, weekdays = 0, checkedCells = 0;
const profiles = [
  ['SME','SME','Mid','Junior','Junior','Sub Junior','Mid','SME'],
  ['SME','Mid','Junior','Sub Junior','Mid','SME'],
  ['SME','SME','Mid','Mid','Junior','Sub Junior','Lead','New Joinee'],
  ['SME','Mid','Junior','Junior','Sub Junior'],
];
for (let year of [2026, 2027, 2028]) for (let month = 0; month < 12; month++) {
  for (const roles of profiles) {
    const roster = roles.map((role, i) => ({ id: 'p'+i, name: 'Person '+i, role, location: i%2 ? 'East' : 'West' }));
    const days = a.getExtendedMonthDays(year, month);
    const weekends = a.buildWeekendsForMonth(year, month);
    const holidays = { East: days.filter((d,i) => !d.isWeekend && i%13===4).map(d=>d.iso), West: [] };
    const leaveRequests = roster.filter((_,i)=>i%3===1).map((m,i)=>({
      id:'leave'+i, memberId:m.id, type:'CL',
      dates: days.filter((d,j)=>!d.isWeekend && !d.isOverflow && j%17===i+2).map(d=>d.iso),
    })).filter(r=>r.dates.length);
    const { grid } = a.generateRota({ roster, days, weekends, holidays, leaveRequests });
    const tag = year+'-'+(month+1)+' '+roles.join('/');
    const bad = a.changedMorningRoleViolations(grid, roster);
    assert.equal(bad.length, 0, tag+' invalid morning role '+JSON.stringify(bad.slice(0,2)));
    const weekendBad = a.weekendWeekViolations(grid, days);
    assert.equal(weekendBad.length, 0, tag+' protected weekend conflict '+JSON.stringify(weekendBad.slice(0,2)));
    const byWeek = new Map();
    for (const d of days.filter(d=>d.isWeekend)) {
      const ids=byWeek.get(d.weekMonIso)??new Set();
      for (const m of roster) if(a.isActiveWorkingShift(grid[m.id]?.[d.iso]??'')) ids.add(m.id);
      byWeek.set(d.weekMonIso, ids);
    }
    for (const d of days) {
      for (const m of roster) {
        const c=grid[m.id]?.[d.iso];
        checkedCells++;
        if (byWeek.get(d.weekMonIso)?.has(m.id) && !d.isWeekend && a.isActiveWorkingShift(c??'')) {
          assert.ok(a.isAfternoonShift(c) && d.dow!==4, tag+' invalid weekend weekday '+d.iso+' '+c);
        }
      }
      if(d.isWeekend)continue;
      weekdays++;
      const morning=roster.filter(m=>a.isMorningShift(grid[m.id]?.[d.iso]??''));
      assert.ok(morning.length<=2,tag+' excess morning '+d.iso);
      for(const code of ['SLM','IML']) assert.ok(morning.filter(m=>grid[m.id][d.iso]===code).length<=1,tag+' duplicate '+code+' '+d.iso);
      const nonWeekendActive=roster.filter(m=>!byWeek.get(d.weekMonIso)?.has(m.id) && a.isActiveWorkingShift(grid[m.id]?.[d.iso]??''));
      if(nonWeekendActive.some(m=>m.role==='SME')) assert.ok(morning.some(m=>grid[m.id][d.iso]==='SLM'),tag+' SLM priority '+d.iso);
      const slm=morning.find(m=>grid[m.id][d.iso]==='SLM');
      if(slm && nonWeekendActive.some(m=>m.id!==slm.id && ['SME','Mid','Junior','Sub Junior'].includes(m.role)))
        assert.ok(morning.some(m=>grid[m.id][d.iso]==='IML'),tag+' IML priority '+d.iso);
    }
    months++;
  }
}
console.log('SCHEDULE PROPERTY TESTS PASSED', { months, weekdays, checkedCells });
