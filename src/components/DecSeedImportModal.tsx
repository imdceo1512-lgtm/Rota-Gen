import React, { useEffect, useState } from 'react';
import { AlertTriangle, Check, Copy, FileCode2, RotateCcw, Upload, X } from 'lucide-react';
import { ALL_SHIFT_CODES } from '../constants';
import {
  DEC_2026_PHOTO_SEED_VERSION,
  DECEMBER_2026_FLAGGED_CELLS,
  buildDecember2026SeedRecord,
} from '../data/december2026Seed';
import { MonthRecord, ShiftCode, TeamMember } from '../types';

interface DecSeedImportModalProps {
  isOpen: boolean;
  onClose: () => void;
  roster: TeamMember[];
  decRecord: MonthRecord;
  onApplyDecRecord: (nextRecord: MonthRecord, auditSummary: string) => void;
}

export const DecSeedImportModal: React.FC<DecSeedImportModalProps> = ({
  isOpen,
  onClose,
  roster,
  decRecord,
  onApplyDecRecord,
}) => {
  const [tab, setTab] = useState<'flagged' | 'json'>('flagged');
  const [draftCells, setDraftCells] = useState<Record<string, ShiftCode>>({});
  const [jsonText, setJsonText] = useState('');
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    const initial: Record<string, ShiftCode> = {};
    for (const f of DECEMBER_2026_FLAGGED_CELLS) {
      initial[`${f.memberId}|${f.dateIso}`] = decRecord.grid[f.memberId]?.[f.dateIso] ?? '';
    }
    setDraftCells(initial);
    setJsonText(JSON.stringify(decRecord, null, 2));
    setError('');
    setCopied(false);
  }, [isOpen, decRecord]);

  if (!isOpen) return null;

  const handleSaveFlaggedCells = () => {
    const nextGrid = { ...decRecord.grid };
    let changes = 0;
    for (const f of DECEMBER_2026_FLAGGED_CELLS) {
      const k = `${f.memberId}|${f.dateIso}`;
      const val = draftCells[k] ?? '';
      if ((nextGrid[f.memberId]?.[f.dateIso] ?? '') !== val) {
        nextGrid[f.memberId] = {
          ...(nextGrid[f.memberId] ?? {}),
          [f.dateIso]: val,
        };
        changes++;
      }
    }
    const stillBlank = DECEMBER_2026_FLAGGED_CELLS.filter(
      (f) => !(draftCells[`${f.memberId}|${f.dateIso}`] ?? '')
    ).length;
    const nextWarnings =
      stillBlank > 0
        ? [
            {
              dateIso: '2026-12-30',
              severity: 'info' as const,
              message: `${stillBlank} cell(s) from the December 2026 photos remain unconfirmed/blank.`,
            },
          ]
        : [];
    onApplyDecRecord(
      {
        ...decRecord,
        grid: nextGrid,
        hasGenerated: true,
        isPublished: true,
        publishedBy: decRecord.publishedBy ?? 'Transcribed Dec 2026 Seed',
        seedSource: decRecord.seedSource ?? DEC_2026_PHOTO_SEED_VERSION,
        metadata: decRecord.metadata
          ? { ...decRecord.metadata, warnings: nextWarnings }
          : {
              holidayWorkedCells: {},
              redeemedCOCells: {},
              warnings: nextWarnings,
              generatedAt: new Date().toISOString(),
            },
        updatedAt: new Date().toISOString(),
      },
      `Updated December 2026 flagged seed cell(s) (${changes} change(s))`
    );
    onClose();
  };

  const handleImportJson = () => {
    try {
      const parsed = JSON.parse(jsonText) as Partial<MonthRecord>;
      if (!parsed || typeof parsed !== 'object' || !parsed.grid || typeof parsed.grid !== 'object') {
        setError('JSON must contain a valid "grid" object mapping memberId -> dateIso -> ShiftCode.');
        return;
      }
      const base = buildDecember2026SeedRecord(roster);
      const merged: MonthRecord = {
        ...base,
        ...parsed,
        monthKey: '2026-12',
        year: 2026,
        monthIndex: 11,
        hasGenerated: true,
        isPublished: parsed.isPublished ?? true,
        publishedBy: parsed.publishedBy ?? 'Imported Dec 2026 JSON',
        seedSource: parsed.seedSource ?? DEC_2026_PHOTO_SEED_VERSION,
        grid: parsed.grid as MonthRecord['grid'],
        holidays: parsed.holidays ?? decRecord.holidays ?? base.holidays,
        weekends: parsed.weekends ?? decRecord.weekends ?? base.weekends,
        updatedAt: new Date().toISOString(),
      };
      onApplyDecRecord(merged, 'Imported custom December 2026 JSON seed');
      onClose();
    } catch {
      setError('Invalid JSON syntax. Please check formatting and try again.');
    }
  };

  const handleRestorePhotoSeed = () => {
    const fresh = buildDecember2026SeedRecord(roster);
    onApplyDecRecord(fresh, 'Restored December 2026 photo-transcribed seed');
    onClose();
  };

  const handleCopyJson = async () => {
    try {
      await navigator.clipboard.writeText(jsonText);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setError('Clipboard permission denied; copy manually from the text area.');
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/55 p-3 sm:p-4 backdrop-blur-xs">
      <div className="flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-200 bg-slate-50 px-4 py-3 sm:px-5">
          <div className="flex items-center gap-2">
            <FileCode2 className="h-5 w-5 text-emerald-700" />
            <div>
              <h2 className="text-sm font-bold text-slate-900">
                Edit Seed / Import December 2026 JSON
              </h2>
              <p className="text-[11px] text-slate-500">
                Confirm blurry cells from the Dec 2026 photos or paste finalized December JSON
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-200 hover:text-slate-700"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Mode Tabs */}
        <div className="flex items-center gap-2 border-b border-slate-200 bg-white px-4 py-2 sm:px-5">
          <button
            type="button"
            onClick={() => setTab('flagged')}
            className={`rounded-md px-3 py-1.5 text-xs font-semibold transition ${
              tab === 'flagged'
                ? 'bg-amber-100 text-amber-900 border border-amber-300'
                : 'text-slate-600 hover:bg-slate-100'
            }`}
          >
            Flagged Photo Cells ({DECEMBER_2026_FLAGGED_CELLS.length})
          </button>
          <button
            type="button"
            onClick={() => setTab('json')}
            className={`rounded-md px-3 py-1.5 text-xs font-semibold transition ${
              tab === 'json'
                ? 'bg-slate-900 text-white'
                : 'text-slate-600 hover:bg-slate-100'
            }`}
          >
            Import / Edit JSON
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-5 text-xs">
          {tab === 'flagged' ? (
            <div className="space-y-3">
              <div className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-amber-950">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
                <p className="text-[11px] leading-relaxed">
                  These cells were blurry or unreadable in the uploaded 512x288 December 2026
                  screenshots and were left blank rather than guessed. Select the verified shift
                  code below and save to immediately update December 2026 and January 2027 carry-over.
                </p>
              </div>
              <div className="divide-y divide-slate-100 rounded-lg border border-slate-200">
                {DECEMBER_2026_FLAGGED_CELLS.map((f) => {
                  const key = `${f.memberId}|${f.dateIso}`;
                  return (
                    <div
                      key={key}
                      className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 hover:bg-slate-50"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="font-semibold text-slate-900">
                          {f.memberName} · <span className="text-indigo-700">{f.dateLabel}</span>
                        </div>
                        <div className="text-[11px] text-slate-500">{f.note}</div>
                      </div>
                      <select
                        value={draftCells[key] ?? ''}
                        onChange={(e) =>
                          setDraftCells((prev) => ({
                            ...prev,
                            [key]: e.target.value as ShiftCode,
                          }))
                        }
                        className="min-h-[34px] rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-semibold text-slate-900"
                      >
                        {ALL_SHIFT_CODES.map((c) => (
                          <option key={c || 'blank'} value={c}>
                            {c || 'Blank (Unconfirmed)'}
                          </option>
                        ))}
                      </select>
                    </div>
                  );
                })}
              </div>
            </div>
          ) : (
            <div className="space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] text-slate-600">
                  Paste a full `2026-12` `MonthRecord` JSON object (or edit grid cells directly):
                </span>
                <button
                  type="button"
                  onClick={handleCopyJson}
                  className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-50"
                >
                  {copied ? <Check className="h-3 w-3 text-emerald-600" /> : <Copy className="h-3 w-3" />}
                  {copied ? 'Copied' : 'Copy JSON'}
                </button>
              </div>
              <textarea
                rows={13}
                value={jsonText}
                onChange={(e) => {
                  setJsonText(e.target.value);
                  if (error) setError('');
                }}
                className="w-full rounded-lg border border-slate-300 bg-slate-50 p-2.5 font-mono text-[11px] text-slate-900 focus:border-emerald-600 focus:outline-none"
              />
              {error && (
                <p className="rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-[11px] font-medium text-rose-700">
                  {error}
                </p>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 bg-slate-50 px-4 py-3 sm:px-5">
          <button
            type="button"
            onClick={handleRestorePhotoSeed}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Restore Photo Seed
          </button>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100"
            >
              Cancel
            </button>
            {tab === 'flagged' ? (
              <button
                type="button"
                onClick={handleSaveFlaggedCells}
                className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-700 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-800"
              >
                <Check className="h-3.5 w-3.5" />
                Save December Seed
              </button>
            ) : (
              <button
                type="button"
                onClick={handleImportJson}
                className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-700 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-800"
              >
                <Upload className="h-3.5 w-3.5" />
                Apply December JSON
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
