import React, { useEffect, useState } from 'react';
import { AlertTriangle, Check, X } from 'lucide-react';
import { LOCATION_BADGE_STYLES, ROLE_BADGE_STYLES, SHIFT_STYLES } from '../constants';
import { ExtremeOverrideProposal } from '../types';

interface ExtremeOverrideModalProps {
  proposals: ExtremeOverrideProposal[];
  onAcceptSelected: (selected: ExtremeOverrideProposal[]) => void;
  onReject: () => void;
}

export const ExtremeOverrideModal: React.FC<ExtremeOverrideModalProps> = ({
  proposals,
  onAcceptSelected,
  onReject,
}) => {
  const [selectedIds, setSelectedIds] = useState<Set<string>>(
    () => new Set(proposals.map((p) => p.id))
  );

  useEffect(() => {
    setSelectedIds(new Set(proposals.map((p) => p.id)));
  }, [proposals]);

  if (proposals.length === 0) return null;

  const toggle = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const selectedList = proposals.filter((p) => selectedIds.has(p.id));

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4 backdrop-blur-[1px]">
      <div className="w-full max-w-xl overflow-hidden rounded-xl border border-amber-300 bg-white shadow-2xl">
        <div className="flex items-center justify-between border-b border-amber-200 bg-amber-50 px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <AlertTriangle className="h-5 w-5 text-amber-600" />
            <div>
              <h2 className="text-sm font-bold text-slate-900">
                {proposals.some((p) => p.kind === 'weekend-shift' || p.kind === 'weekend-standby')
                  ? 'Weekend / Extreme Override Approval Required'
                  : 'Extreme Case: Weekend DBA Role Override Approval'}
              </h2>
              <p className="text-[11px] text-amber-900">
                No valid coverage exists without assigning an exception. Select items to approve, or cancel to adjust leaves manually.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onReject}
            className="rounded-md p-1 text-slate-400 hover:bg-amber-100 hover:text-slate-700"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="max-h-72 overflow-y-auto divide-y divide-slate-100 px-5 py-3">
          {proposals.map((p) => {
            const st = SHIFT_STYLES[p.role];
            const checked = selectedIds.has(p.id);
            return (
              <label
                key={p.id}
                className="flex cursor-pointer items-start gap-3 py-2.5 text-xs hover:bg-slate-50/70"
              >
                <input
                  type="checkbox"
                  checked={checked}
                  onChange={() => toggle(p.id)}
                  className="mt-1 h-4 w-4 rounded border-slate-300 accent-emerald-700"
                />
                <div className="space-y-0.5 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-bold text-slate-900">{p.dateLabel}</span>
                    <span className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${st.badgeClass}`}>
                      {p.role}
                    </span>
                    <span className="text-slate-400">→</span>
                    <span className="font-semibold text-slate-800">{p.memberName}</span>
                    <span
                      className={`inline-flex rounded-full border px-1.5 py-0.5 text-[10px] font-medium ${LOCATION_BADGE_STYLES[p.memberLocation]}`}
                    >
                      {p.memberLocation}
                    </span>
                    <span
                      className={`inline-flex rounded-full border px-1.5 py-0.5 text-[10px] font-semibold ${ROLE_BADGE_STYLES[p.memberRole]}`}
                    >
                      {p.memberRole}
                    </span>
                    {p.weekdayOffDetails && (
                      <span className="rounded bg-rose-100 border border-rose-200 px-1.5 py-0.5 text-[10px] font-semibold text-rose-800">
                        Weekday off: {p.weekdayOffDetails}
                      </span>
                    )}
                  </div>
                  <p className="text-[11px] text-slate-500">{p.reason}</p>
                </div>
              </label>
            );
          })}
        </div>

        <div className="flex items-center justify-between gap-3 border-t border-slate-200 bg-slate-50 px-5 py-3">
          <span className="text-[11px] text-slate-500">
            Accepted items update the rota, clear their warning, and log to Audit Log.
          </span>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={onReject}
              className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100"
            >
              Cancel / Let Me Adjust Leaves Manually
            </button>
            <button
              type="button"
              disabled={selectedList.length === 0}
              onClick={() => onAcceptSelected(selectedList)}
              className="inline-flex items-center gap-1 rounded-lg bg-emerald-700 px-3.5 py-2 text-xs font-semibold text-white hover:bg-emerald-800 disabled:opacity-45"
            >
              <Check className="h-3.5 w-3.5" />
              {proposals.some((p) => p.kind === 'weekend-shift' || p.kind === 'weekend-standby')
                ? `Approve & Assign to Weekend (${selectedList.length})`
                : `Accept Selected (${selectedList.length})`}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
