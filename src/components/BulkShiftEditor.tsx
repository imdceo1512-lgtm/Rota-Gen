import { useMemo, useState } from 'react';
import type { DayInfo, HolidayMap, LeaveRequest, RotaGrid, ShiftCode, TeamMember } from '../types';
import { BULK_WEEKDAY_CODES, planBulkShift } from '../utils/bulkShift';
import { SHIFT_STYLES } from '../constants';

interface Props {
  roster: TeamMember[]; days: DayInfo[]; grid: RotaGrid; leaveRequests: LeaveRequest[]; holidays: HolidayMap;
  onApply: (changes: { memberId: string; dateIso: string; code: ShiftCode }[]) => void;
}
const weekdays = [[1, 'Mon'], [2, 'Tue'], [3, 'Wed'], [4, 'Thu'], [5, 'Fri']] as const;
export function BulkShiftEditor({ roster, days, grid, leaveRequests, holidays, onApply }: Props) {
  const [members, setMembers] = useState<string[]>([]);
  const [selectedDays, setSelectedDays] = useState<number[]>([]);
  const [code, setCode] = useState<ShiftCode>('SLM');
  const [swapExisting, setSwapExisting] = useState(false);
  const [message, setMessage] = useState('');
  const plan = useMemo(() => planBulkShift({ roster, days, grid, leaveRequests, holidays, memberIds: members, weekdays: selectedDays, code, swapExisting }),
    [roster, days, grid, leaveRequests, holidays, members, selectedDays, code, swapExisting]);
  const toggleMember = (id: string) => setMembers(prev => prev.includes(id) ? prev.filter(v => v !== id) : [...prev, id]);
  const toggleDay = (day: number) => setSelectedDays(prev => prev.includes(day) ? prev.filter(v => v !== day) : [...prev, day]);
  return (
    <details className="rounded-lg border border-slate-200 bg-white p-3 text-sm">
      <summary className="cursor-pointer font-semibold text-emerald-800">Bulk weekday shift edit</summary>
      <div className="mt-3 space-y-3">
        <p className="text-xs text-slate-600">Apply a shift across selected weekdays in this month. Leave, holidays, weekend duties and ineligible roles are skipped. Changes remain in the manual edit draft until saved.</p>
        <fieldset className="space-y-2">
          <legend className="font-semibold">Members</legend>
          <div className="flex gap-3 text-xs text-emerald-800">
            <button type="button" onClick={() => setMembers(roster.map(m => m.id))}>Select all</button>
            <button type="button" onClick={() => setMembers([])}>Clear</button>
          </div>
          <div className="flex flex-wrap gap-x-4 gap-y-2">
            {roster.map(m => <label key={m.id} className="inline-flex items-center gap-1">
              <input type="checkbox" checked={members.includes(m.id)} onChange={() => toggleMember(m.id)} />{m.name}
            </label>)}
          </div>
        </fieldset>
        <fieldset>
          <legend className="font-semibold">Weekdays</legend>
          <div className="mt-1 flex flex-wrap gap-3">
            {weekdays.map(([day, label]) => <label key={day} className="inline-flex items-center gap-1">
              <input type="checkbox" checked={selectedDays.includes(day)} onChange={() => toggleDay(day)} />{label}
            </label>)}
            <button type="button" className="text-xs text-emerald-800" onClick={() => setSelectedDays([1, 2, 3, 4, 5])}>All weekdays</button>
          </div>
        </fieldset>
        <label className="flex flex-wrap items-center gap-2 font-semibold">Shift
          <select value={code} onChange={e => setCode(e.target.value as ShiftCode)} className="rounded border border-slate-300 bg-white px-2 py-1 font-normal">
            {BULK_WEEKDAY_CODES.map(c => <option key={c} value={c}>{c} · {SHIFT_STYLES[c].description}</option>)}
          </select>
        </label>
        {['SLM', 'SLA', 'IML', 'IAL'].includes(code) && <label className="inline-flex items-center gap-2 text-xs"><input type="checkbox" checked={swapExisting} onChange={e => setSwapExisting(e.target.checked)} /> Swap with the existing holder when both roles are eligible</label>}
        <p className="text-xs text-slate-600" aria-live="polite">{plan.issue ?? (plan.changes.length + " cell(s) will change · " + plan.skipped + " skipped · " + plan.swaps + " swaps")}</p>
        <button type="button" disabled={!plan.changes.length} className="rounded-md bg-emerald-700 px-3 py-2 font-semibold text-white disabled:opacity-40"
          onClick={() => { onApply(plan.changes); setMessage('Applied to the draft. Save Changes to keep these edits.'); }}>
          Apply to draft
        </button>
        {message && <p role="status" className="text-xs text-emerald-800">{message}</p>}
      </div>
    </details>
  );
}
