import React, { useState } from 'react';
import { ChevronDown, ChevronUp } from 'lucide-react';
import { SHIFT_STYLES, WEEKEND_SHIFT_STYLE_OVERRIDES } from '../constants';
import { ShiftCode } from '../types';

const LEGEND_ORDER: ShiftCode[] = [
  'IM',
  'IA',
  'SLM',
  'SLA',
  'IML',
  'IAL',
  'Gen',
  'Weekend',
  'CO',
  'CL',
  'FL',
  'SL',
  'H',
  'STANDBY',
];

export const ShiftLegend: React.FC = () => {
  const [mobileOpen, setMobileOpen] = useState(false);

  return (
    <div className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs shadow-xs">
      <div className="flex items-center justify-between sm:hidden">
        <span className="font-semibold text-slate-700">Shift Code Legend</span>
        <button
          type="button"
          onClick={() => setMobileOpen((v) => !v)}
          className="inline-flex min-h-[32px] items-center gap-1 rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-semibold text-slate-700"
        >
          {mobileOpen ? (
            <>
              Hide <ChevronUp className="h-3.5 w-3.5" />
            </>
          ) : (
            <>
              Show All <ChevronDown className="h-3.5 w-3.5" />
            </>
          )}
        </button>
      </div>

      <div
        className={`${
          mobileOpen ? 'mt-2 flex' : 'hidden sm:flex'
        } flex-wrap items-center gap-2`}
      >
        <span className="hidden sm:inline font-semibold text-slate-600 mr-1">Legend:</span>
        {LEGEND_ORDER.map((code) => {
          const st = SHIFT_STYLES[code];
          return (
            <div
              key={code}
              className="flex items-center gap-1.5"
              title={st.description}
            >
              <span
                className={`inline-flex min-w-[2.25rem] items-center justify-center rounded px-1.5 py-0.5 text-[11px] leading-tight ${st.badgeClass}`}
              >
                {st.label}
              </span>
              <span className="text-slate-500 hidden xl:inline">{st.description}</span>
            </div>
          );
        })}
        {(['IM', 'IA', 'Gen'] as ShiftCode[]).map((code) => {
          const st = WEEKEND_SHIFT_STYLE_OVERRIDES[code]!;
          return (
            <div
              key={`wknd-${code}`}
              className="flex items-center gap-1.5"
              title={st.description}
            >
              <span
                className={`inline-flex min-w-[2.25rem] items-center justify-center rounded px-1.5 py-0.5 text-[11px] leading-tight ${st.badgeClass}`}
              >
                {st.label}
              </span>
              <span className="text-slate-500 hidden xl:inline">{st.description}</span>
            </div>
          );
        })}
      </div>
    </div>
  );
};
