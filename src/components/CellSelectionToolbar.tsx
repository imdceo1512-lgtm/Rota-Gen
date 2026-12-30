import { useState } from 'react';
import { ALL_SHIFT_CODES, SHIFT_STYLES } from '../constants';
import type { ShiftCode } from '../types';

interface Props {
  active: boolean;
  count: number;
  onStart: () => void;
  onExit: () => void;
  onClear: () => void;
  onApply: (code: ShiftCode, redeemPCO: boolean) => void;
}

export function CellSelectionToolbar({ active, count, onStart, onExit, onClear, onApply }: Props) {
  const [code, setCode] = useState<ShiftCode>('SLM');
  const [redeemPCO, setRedeemPCO] = useState(false);
  return <section aria-label="Bulk cell editing" className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm">
    {!active ? <button type="button" onClick={onStart} className="rounded-md bg-emerald-700 px-3 py-2 font-semibold text-white hover:bg-emerald-800">
      Select multiple cells
    </button> : <div className="space-y-2">
      <p className="font-semibold text-emerald-950" role="status">{count} cell{count === 1 ? '' : 's'} selected</p>
      <p className="text-xs text-emerald-950">Tap or click cells in the rota to select or deselect them. You can switch days in Day Cards.</p>
      <div className="flex flex-wrap items-center gap-2">
        <label className="inline-flex items-center gap-2 font-semibold">Apply shift
          <select aria-label="Bulk shift code" value={code} onChange={e => { setCode(e.target.value as ShiftCode); setRedeemPCO(false); }}
            className="rounded-md border border-slate-300 bg-white px-2 py-2 font-normal">
            {ALL_SHIFT_CODES.map(c => <option key={c || 'blank'} value={c}>{c || 'Blank'} · {SHIFT_STYLES[c].description}</option>)}
          </select>
        </label>
        {(code === 'CO' || code === 'H') && <label className="inline-flex items-center gap-1 text-xs">
          <input type="checkbox" checked={redeemPCO} onChange={e => setRedeemPCO(e.target.checked)} /> Redeem pending CO
        </label>}
        <button type="button" disabled={!count} onClick={() => { onApply(code, redeemPCO); setRedeemPCO(false); }}
          className="rounded-md bg-emerald-700 px-3 py-2 font-semibold text-white disabled:opacity-40">Apply to selected cells</button>
        <button type="button" disabled={!count} onClick={onClear} className="rounded-md border border-slate-300 bg-white px-3 py-2 disabled:opacity-40">Clear selection</button>
        <button type="button" onClick={onExit} className="rounded-md border border-slate-300 bg-white px-3 py-2">Exit selection</button>
      </div>
      {code === 'H' && <p className="text-xs text-slate-700">Bulk H clears individual holiday references. Set a specific reference through the cell editor if needed.</p>}
      <p className="text-xs text-slate-700">Apply updates the manual-edit draft. Review coverage and use Save Changes to keep the edits.</p>
    </div>}
  </section>;
}
