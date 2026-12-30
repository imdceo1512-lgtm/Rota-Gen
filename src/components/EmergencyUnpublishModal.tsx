import React, { useEffect, useRef, useState } from 'react';
import { ShieldAlert, Unlock, X } from 'lucide-react';
import { AdminUser } from '../types';
import { handleDialogKeyDown, useDialogFocus } from '../utils/dialogA11y';

interface EmergencyUnpublishModalProps {
  isOpen: boolean;
  monthLabel: string;
  publishedAt?: string;
  publishedBy?: string;
  currentAdmin: AdminUser | null;
  onClose: () => void;
  /** Returns null on success, or a validation error message string on failure */
  onConfirmUnpublish: (reason: string, pin: string) => Promise<string | null> | string | null;
}

export const EmergencyUnpublishModal: React.FC<EmergencyUnpublishModalProps> = ({
  isOpen,
  monthLabel,
  publishedAt,
  publishedBy,
  currentAdmin,
  onClose,
  onConfirmUnpublish,
}) => {
  const [reason, setReason] = useState('');
  const [pin, setPin] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const dialogRef = useRef<HTMLDivElement>(null);

  useDialogFocus(isOpen && Boolean(currentAdmin), dialogRef, '#emergency-unpublish-reason');

  useEffect(() => {
    if (!isOpen) {
      setReason('');
      setPin('');
      setError('');
      setBusy(false);
    }
  }, [isOpen]);

  if (!isOpen || !currentAdmin) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    try {
      const err = await onConfirmUnpublish(reason, pin);
      if (err) {
        setError(err);
        return;
      }
      setReason('');
      setPin('');
      setError('');
      onClose();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-xs">
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="emergency-unpublish-title"
        tabIndex={-1}
        onKeyDown={(e) => handleDialogKeyDown(e, busy, onClose)}
        className="w-full max-w-md overflow-hidden rounded-xl border border-rose-200 bg-white shadow-xl"
      >
        <div className="flex items-center justify-between border-b border-rose-200 bg-rose-50 px-5 py-3.5">
          <div className="flex items-center gap-2">
            <ShieldAlert className="h-5 w-5 text-rose-700" />
            <div>
              <h2 id="emergency-unpublish-title" className="text-sm font-bold text-rose-950">
                Return to draft
              </h2>
              <p className="text-[11px] text-rose-700">{monthLabel}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1 text-rose-500 hover:bg-rose-100 hover:text-rose-800"
            aria-label="Close modal"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-3.5 p-5 text-xs">
          <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-amber-950 space-y-1">
            <p className="font-semibold">Notice before unlocking:</p>
            <ul className="list-disc pl-4 space-y-0.5 text-[11px] text-amber-900">
              <li>
                For single-cell overrides (<code>SL</code>, <code>FL</code>, <code>CL</code>,{' '}
                <code>CO</code>, shift swaps), <strong>Manual Edit</strong> works without
                unpublishing.
              </li>
              <li>
                Viewers will lose access when you return <strong>{monthLabel}</strong> to{' '}
                <strong>Draft</strong>, unlocking holidays, leave requests, weekend config, morning
                headcount, and <strong>Regenerate draft</strong>.
              </li>
              <li>
                This action is recorded permanently in the <strong>History &amp; Audit</strong> log
                and can affect carry-over into subsequent months.
              </li>
            </ul>
            {(publishedBy || publishedAt) && (
              <p className="pt-1 text-[11px] text-amber-800 border-t border-amber-200/80">
                Published by <strong>{publishedBy ?? 'Editor'}</strong>
                {publishedAt ? ` on ${new Date(publishedAt).toLocaleString()}` : ''}.
              </p>
            )}
          </div>

          <div>
            <label
              htmlFor="emergency-unpublish-reason"
              className="mb-1 block font-semibold text-slate-700"
            >
              Emergency Reason <span className="text-rose-600">*</span>
            </label>
            <textarea
              id="emergency-unpublish-reason"
              rows={2}
              value={reason}
              onChange={(e) => {
                setReason(e.target.value);
                if (error) setError('');
              }}
              placeholder="e.g., Multiple urgent leaves / client coverage change requiring regeneration"
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs text-slate-900 focus:border-rose-500 focus:outline-none"
              autoFocus
            />
          </div>

          <div>
            <label
              htmlFor="emergency-unpublish-pin"
              className="mb-1 block font-semibold text-slate-700"
            >
              Confirm Password / PIN for <strong>{currentAdmin.name}</strong>{' '}
              <span className="text-rose-600">*</span>
            </label>
            <input
              id="emergency-unpublish-pin"
              type="password"
              name="password"
              autoComplete="current-password"
              value={pin}
              onChange={(e) => {
                setPin(e.target.value);
                if (error) setError('');
              }}
              placeholder="Enter your Password / PIN"
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs text-slate-900 focus:border-rose-500 focus:outline-none"
            />
          </div>

          {error && (
            <p className="rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-[11px] font-medium text-rose-700">
              {error}
            </p>
          )}

          <div className="flex items-center justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={busy}
              className="inline-flex items-center gap-1.5 rounded-lg bg-rose-700 px-3.5 py-2 text-xs font-semibold text-white shadow-xs hover:bg-rose-800 disabled:opacity-50"
            >
              <Unlock className="h-3.5 w-3.5" />
              {busy ? 'Verifying...' : 'Unlock & Revert to Draft'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
