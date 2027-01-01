import { useRef, useState } from 'react';
import { AlertTriangle } from 'lucide-react';
import { handleDialogKeyDown, useDialogFocus } from '../utils/dialogA11y';

interface Props {
  issues: string[];
  blocked: boolean;
  onReview: () => void;
  onForceSave: (reason: string) => void;
}

export function ManualSaveWarningModal({ issues, blocked, onReview, onForceSave }: Props) {
  const [reason, setReason] = useState('');
  const ref = useRef<HTMLDivElement>(null);
  useDialogFocus(true, ref, blocked ? '#manual-review' : '#manual-save-reason');
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
      <div ref={ref} role="dialog" aria-modal="true" aria-labelledby="manual-save-title" tabIndex={-1}
        onKeyDown={(e) => handleDialogKeyDown(e, false, onReview)}
        className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-xl border border-amber-300 bg-white p-5 shadow-xl">
        <div className="flex items-center gap-2 text-amber-900">
          <AlertTriangle className="h-5 w-5 shrink-0" />
          <h2 id="manual-save-title" className="text-base font-bold">
            {blocked ? 'Reassign weekday morning duty' : 'Manual edit — override approval required'}
          </h2>
        </div>
        <p className="mt-2 text-sm text-slate-700">
          {blocked ? 'Weekend DBAs cannot work a weekday morning in the same week. Correct the conflict before saving.'
            : 'Review these exceptions. Approving the save records your name, changes and reason in History & Audit.'}
        </p>
        <ul aria-label="Manual save issues" tabIndex={0} className="mt-3 max-h-48 list-disc space-y-1 overflow-y-auto rounded-lg bg-amber-50 p-3 pl-7 text-sm text-amber-950">
          {issues.map((issue, i) => <li key={i}>{issue}</li>)}
        </ul>
        <form onSubmit={(e) => { e.preventDefault(); if (!blocked && reason.trim().length >= 3) onForceSave(reason.trim()); }}>
          {!blocked && <div className="mt-4">
            <label htmlFor="manual-save-reason" className="mb-1 block text-sm font-semibold text-slate-800">Reason for override approval</label>
            <textarea id="manual-save-reason" value={reason} onChange={(e) => setReason(e.target.value)}
              placeholder="Explain why this manual override is needed (3–500 characters)..."
              minLength={3} maxLength={500} required rows={3}
              className="w-full rounded-lg border border-slate-300 p-2 text-sm" />
          </div>}
          <div className="mt-4 flex flex-wrap justify-end gap-2">
            <button id="manual-review" type="button" onClick={onReview}
              className="rounded-lg border border-slate-300 px-3 py-2 text-sm font-semibold text-slate-700">Review edits</button>
            {!blocked && <button type="submit" disabled={reason.trim().length < 3}
              className="rounded-lg bg-amber-700 px-3 py-2 text-sm font-semibold text-white disabled:opacity-50">Approve &amp; Force save</button>}
          </div>
        </form>
      </div>
    </div>
  );
}
