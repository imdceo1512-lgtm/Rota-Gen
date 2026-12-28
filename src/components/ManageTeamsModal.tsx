import { meetsPasswordMinimum } from '../utils/passwordPolicy';
import React, { useEffect, useState } from 'react';
import {
  Building2,
  Check,
  Crown,
  MapPin,
  Pencil,
  Plus,
  ShieldCheck,
  Trash2,
  UserCheck,
  X,
} from 'lucide-react';
import { AdminUser, TeamConfig, TeamMember, WeekendMode } from '../types';

interface ManageTeamsModalProps {
  isOpen: boolean;
  onClose: () => void;
  teams: TeamConfig[];
  activeTeamId: string;
  activeTeamRoster: TeamMember[];
  activeTeamUsers: AdminUser[];
  onSwitchTeam: (slugOrId: string) => void;
  onCreateTeam: (input: {
    name: string;
    slug?: string;
    locations: string[];
    defaultMorningHeadcount: number;
    defaultAfternoonHeadcount: number;
    defaultWeekendMode: WeekendMode;
    defaultStandby: boolean;
    adminName?: string;
    adminPin?: string;
    makeDefault?: boolean;
  }) => Promise<string | null>;
  onUpdateTeam: (
    teamId: string,
    patch: {
      name?: string;
      locations?: string[];
      defaultMorningHeadcount?: number;
      defaultAfternoonHeadcount?: number;
      defaultWeekendMode?: WeekendMode;
      defaultStandby?: boolean;
      makeDefault?: boolean;
    }
  ) => Promise<string | null>;
  onAssignTeamAdmin: (
    teamId: string,
    input: { userId?: string; name?: string; pin?: string; memberId?: string }
  ) => Promise<string | null>;
  onDeleteTeam: (teamId: string) => Promise<string | null>;
}

function parseCitiesInput(raw: string): string[] {
  return Array.from(
    new Set(
      raw
        .split(',')
        .map((s) => s.trim())
        .filter((s) => s.length > 0)
    )
  );
}

export const ManageTeamsModal: React.FC<ManageTeamsModalProps> = ({
  isOpen,
  onClose,
  teams,
  activeTeamId,
  activeTeamRoster,
  activeTeamUsers,
  onSwitchTeam,
  onCreateTeam,
  onUpdateTeam,
  onAssignTeamAdmin,
  onDeleteTeam,
}) => {
  const [name, setName] = useState('');
  const [slug, setSlug] = useState('');
  const [citiesRaw, setCitiesRaw] = useState('Chennai, Bangalore, Pune');
  const [morningDefault, setMorningDefault] = useState<number>(2);
  const [afternoonDefault, setAfternoonDefault] = useState<number>(4);
  const [weekendDefault, setWeekendDefault] = useState<WeekendMode>('reduced');
  const [standbyDefault, setStandbyDefault] = useState(true);
  const [adminName, setAdminName] = useState('');
  const [adminPin, setAdminPin] = useState('');
  const [makeDefault, setMakeDefault] = useState(false);

  const [editingTeamId, setEditingTeamId] = useState<string | null>(null);
  const [editName, setEditName] = useState('');
  const [editCitiesRaw, setEditCitiesRaw] = useState('');
  const [editMorning, setEditMorning] = useState<number>(2);
  const [editAfternoon, setEditAfternoon] = useState<number>(4);
  const [editWeekend, setEditWeekend] = useState<WeekendMode>('reduced');
  const [editStandby, setEditStandby] = useState(true);

  const [assignTeamId, setAssignTeamId] = useState<string | null>(null);
  const [assignSelection, setAssignSelection] = useState('');
  const [assignNewName, setAssignNewName] = useState('');
  const [assignNewPin, setAssignNewPin] = useState('');

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const dialogRef = React.useRef<HTMLDivElement>(null);

  React.useLayoutEffect(() => {
    if (!isOpen) return;
    const opener = document.activeElement as HTMLElement | null;
    dialogRef.current?.focus({ preventScroll: true });
    return () => {
      const target = opener && opener !== document.body && opener.isConnected
        ? opener
        : document.getElementById('manage-teams-trigger');
      target?.focus({ preventScroll: true });
    };
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) {
      setError('');
      setNotice('');
      setEditingTeamId(null);
      setAssignTeamId(null);
    }
  }, [isOpen]);

  if (!isOpen) return null;

  const handleDialogKey = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      if (!busy) onClose();
      return;
    }
    if (event.key !== 'Tab') return;
    const items = Array.from(event.currentTarget.querySelectorAll<HTMLElement>(
      'input:enabled, select:enabled, textarea:enabled, button:enabled, a[href], [tabindex="0"]'
    )).filter(item => item.getClientRects().length);
    const first = items[0], last = items[items.length - 1];
    if (!first || !last) { event.preventDefault(); return; }
    if (document.activeElement === event.currentTarget || document.activeElement === (event.shiftKey ? first : last)) {
      event.preventDefault();
      (event.shiftKey ? last : first).focus();
    }
  };

  const flashNotice = (msg: string) => {
    setNotice(msg);
    setTimeout(() => setNotice(''), 3500);
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    const locations = parseCitiesInput(citiesRaw);
    if (name.trim().length < 2) {
      setError('Enter a team name (min 2 characters).');
      return;
    }
    if (locations.length === 0) {
      setError('Enter at least one city/location.');
      return;
    }
    if (adminName.trim() && !meetsPasswordMinimum(adminPin.trim())) {
      setError('Team Admin password must be at least 8 characters.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const err = await onCreateTeam({
        name: name.trim(),
        slug: slug.trim() || undefined,
        locations,
        defaultMorningHeadcount: morningDefault,
        defaultAfternoonHeadcount: afternoonDefault,
        defaultWeekendMode: weekendDefault,
        defaultStandby: standbyDefault,
        adminName: adminName.trim() || undefined,
        adminPin: adminPin.trim() || undefined,
        makeDefault,
      });
      if (err) {
        setError(err);
        return;
      }
      setName('');
      setSlug('');
      setAdminName('');
      setAdminPin('');
      setMakeDefault(false);
      flashNotice('New team created and synced across devices.');
    } finally {
      setBusy(false);
    }
  };

  const startEdit = (team: TeamConfig) => {
    setEditingTeamId(team.id);
    setEditName(team.name);
    setEditCitiesRaw(team.locations.join(', '));
    setEditMorning(team.defaultMorningHeadcount ?? 2);
    setEditAfternoon(team.defaultAfternoonHeadcount ?? 4);
    setEditWeekend(team.defaultWeekendMode);
    setEditStandby(team.defaultStandby);
    setError('');
  };

  const handleSaveEdit = async (teamId: string) => {
    if (busy) return;
    const locations = parseCitiesInput(editCitiesRaw);
    if (editName.trim().length < 2 || locations.length === 0) {
      setError('Team name and at least one city are required.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const err = await onUpdateTeam(teamId, {
        name: editName.trim(),
        locations,
        defaultMorningHeadcount: editMorning,
        defaultAfternoonHeadcount: editAfternoon,
        defaultWeekendMode: editWeekend,
        defaultStandby: editStandby,
      });
      if (err) {
        setError(err);
        return;
      }
      setEditingTeamId(null);
      flashNotice('Team settings updated.');
    } finally {
      setBusy(false);
    }
  };

  const teamEditorsForAssign =
    assignTeamId === activeTeamId
      ? activeTeamUsers.filter((u) => !u.inactive && u.role !== 'super_admin' && u.teamId === assignTeamId)
      : [];

  const existingUserNamesLower = new Set(
    activeTeamUsers.map((u) => u.name.trim().toLowerCase())
  );
  const rosterCandidatesForAssign =
    assignTeamId === activeTeamId
      ? activeTeamRoster.filter((m) => !existingUserNamesLower.has(m.name.trim().toLowerCase()))
      : [];

  const defaultAssignOption =
    teamEditorsForAssign[0]
      ? `user:${teamEditorsForAssign[0].id}`
      : rosterCandidatesForAssign[0]
      ? `member:${rosterCandidatesForAssign[0].id}`
      : '__manual__';

  const resolvedAssignOption = (() => {
    if (!assignSelection) return defaultAssignOption;
    if (assignSelection === '__manual__') return '__manual__';
    if (
      assignSelection.startsWith('user:') &&
      teamEditorsForAssign.some((u) => `user:${u.id}` === assignSelection)
    ) {
      return assignSelection;
    }
    if (
      assignSelection.startsWith('member:') &&
      rosterCandidatesForAssign.some((m) => `member:${m.id}` === assignSelection)
    ) {
      return assignSelection;
    }
    return defaultAssignOption;
  })();

  const handleAssignSubmit = async (teamId: string) => {
    if (busy) return;
    let payload: { userId?: string; name?: string; pin?: string; memberId?: string };
    if (resolvedAssignOption.startsWith('user:')) {
      payload = { userId: resolvedAssignOption.slice(5) };
    } else if (resolvedAssignOption.startsWith('member:')) {
      const mId = resolvedAssignOption.slice(7);
      const picked = rosterCandidatesForAssign.find((m) => m.id === mId);
      if (!picked || !meetsPasswordMinimum(assignNewPin.trim())) {
        setError('Enter a Password / PIN (min 8 chars) for this Team Admin account.');
        return;
      }
      payload = {
        name: picked.name.trim(),
        pin: assignNewPin.trim(),
        memberId: picked.id,
      };
    } else {
      if (assignNewName.trim().length < 2 || !meetsPasswordMinimum(assignNewPin.trim())) {
        setError('Enter Team Admin name and Password / PIN (min 8 chars).');
        return;
      }
      const matchedRoster =
        activeTeamId === teamId
          ? activeTeamRoster.find(
              (m) => m.name.trim().toLowerCase() === assignNewName.trim().toLowerCase()
            )
          : undefined;
      payload = {
        name: assignNewName.trim(),
        pin: assignNewPin.trim(),
        memberId: matchedRoster?.id,
      };
    }
    setBusy(true);
    setError('');
    try {
      const err = await onAssignTeamAdmin(teamId, payload);
      if (err) {
        setError(err);
        return;
      }
      setAssignTeamId(null);
      setAssignSelection('');
      setAssignNewName('');
      setAssignNewPin('');
      flashNotice('Team Admin assigned.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/55 p-0 sm:p-4 backdrop-blur-xs">
      <div ref={dialogRef} role="dialog" aria-modal="true" aria-labelledby="manage-teams-title" tabIndex={-1} onKeyDown={handleDialogKey} className="flex max-h-[92vh] supports-[height:100dvh]:max-h-[92dvh] w-full min-w-0 max-w-4xl flex-col overflow-hidden rounded-t-2xl sm:rounded-xl border border-slate-200 bg-white shadow-2xl">
        {/* Header */}
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-slate-200 bg-slate-50 px-4 py-3.5 sm:px-5">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-emerald-700 text-white">
              <Building2 className="h-4 w-4" />
            </div>
            <div>
              <h2 id="manage-teams-title" className="text-sm sm:text-base font-bold text-slate-900">
                Manage Teams (Super Admin)
              </h2>
              <p className="text-[11px] text-slate-500">
                Create teams, customize cities/shift defaults, and assign each team&apos;s Team Admin
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="min-h-[36px] min-w-[36px] shrink-0 flex items-center justify-center rounded-lg text-slate-600 hover:bg-slate-200/70 hover:text-slate-800"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-4 sm:p-5 space-y-5 text-xs">
          {error && (
            <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 font-medium text-red-700">
              {error}
            </div>
          )}
          {notice && (
            <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 font-medium text-emerald-800">
              {notice}
            </div>
          )}

          {/* Existing Teams */}
          <div className="space-y-2.5">
            <h3 className="text-[11px] font-bold uppercase tracking-wide text-slate-500">
              Configured Teams ({teams.length})
            </h3>
            <div className="space-y-2.5">
              {teams.map((t) => {
                const isEditing = editingTeamId === t.id;
                const isAssigning = assignTeamId === t.id;
                const isActive = t.id === activeTeamId;
                return (
                  <div
                    key={t.id}
                    className={`rounded-xl border p-3.5 space-y-2.5 ${
                      isActive ? 'border-emerald-300 bg-emerald-50/30' : 'border-slate-200 bg-slate-50/70'
                    }`}
                  >
                    {!isEditing ? (
                      <div data-team-card-layout className="grid min-w-0 grid-cols-1 gap-3 md:grid-cols-[minmax(0,1fr)_auto] md:items-start">
                        <div data-team-details className="min-w-0 space-y-2 [overflow-wrap:anywhere]">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="text-sm font-bold text-slate-900">{t.name}</span>
                            <code className="rounded bg-slate-200/80 px-1.5 py-0.5 text-[10px] font-mono text-slate-700">
                              ?team={t.slug}
                            </code>
                            {t.isDefault && (
                              <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 border border-amber-300 px-2 py-0.5 text-[10px] font-semibold text-amber-900">
                                <Crown className="h-2.5 w-2.5" /> Default Team
                              </span>
                            )}
                            {isActive && (
                              <span className="rounded-full bg-emerald-700 px-2 py-0.5 text-[10px] font-semibold text-white">
                                Open
                              </span>
                            )}
                          </div>
                          <div className="flex flex-col gap-1 text-xs text-slate-700 sm:flex-row sm:flex-wrap sm:items-center sm:gap-2">
                            <span className="inline-flex items-center gap-1">
                              <MapPin className="h-3 w-3 text-orange-600" />
                              {t.locations.join(', ')}
                            </span>
                            <span className="hidden sm:inline" aria-hidden="true">·</span>
                            <span>
                              Team Admin: <strong className="text-slate-900">{t.teamAdminName ?? 'Super Admin'}</strong>
                            </span>
                            <span className="hidden sm:inline" aria-hidden="true">·</span>
                            <span>
                              Defaults: Mrng <strong>{t.defaultMorningHeadcount ?? 2}</strong> · Aftn{' '}
                              <strong>{t.defaultAfternoonHeadcount ?? 4}</strong> · Weekend{' '}
                              <strong>
                                {t.defaultWeekendMode === 'minimal'
                                  ? '2 (IM/IA)'
                                  : t.defaultWeekendMode === 'normal'
                                  ? '4'
                                  : '3'}
                                {t.defaultStandby ? ' + STANDBY' : ''}
                              </strong>
                            </span>
                            {typeof t.memberCount === 'number' && (
                              <>
                                <span className="hidden sm:inline" aria-hidden="true">·</span>
                                <span>{t.memberCount} member(s)</span>
                              </>
                            )}
                          </div>
                        </div>

                        <div data-team-actions className="flex min-w-0 flex-wrap items-center gap-2">
                          {!isActive && (
                            <button
                              type="button"
                              onClick={() => {
                                onSwitchTeam(t.slug);
                                onClose();
                              }}
                              className="min-h-[32px] rounded-md bg-slate-900 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-slate-800"
                            >
                              Open
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => startEdit(t)}
                            className="inline-flex min-h-[32px] items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100"
                          >
                            <Pencil className="h-3 w-3" /> Edit
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              if (!isActive) onSwitchTeam(t.slug);
                              setAssignTeamId(isAssigning ? null : t.id);
                              setAssignSelection('');
                              setAssignNewName('');
                              setAssignNewPin('');
                              setError('');
                            }}
                            className="inline-flex min-h-[32px] items-center gap-1 rounded-md border border-indigo-200 bg-indigo-50 px-2.5 py-1 text-[11px] font-semibold text-indigo-800 hover:bg-indigo-100"
                          >
                            <UserCheck className="h-3 w-3" />
                            {isAssigning ? 'Cancel' : 'Assign Admin'}
                          </button>
                          {!t.isDefault && (
                            <>
                              <button
                                type="button"
                                disabled={busy}
                                onClick={async () => {
                                  setBusy(true);
                                  const err = await onUpdateTeam(t.id, { makeDefault: true });
                                  if (err) setError(err);
                                  else flashNotice(`${t.name} is now the default opening team.`);
                                  setBusy(false);
                                }}
                                className="min-h-[32px] rounded-md border border-amber-300 bg-amber-50 px-2 py-1 text-[11px] font-semibold text-amber-900 hover:bg-amber-100"
                              >
                                Set Default
                              </button>
                              <button
                                type="button"
                                disabled={busy}
                                onClick={async () => {
                                  if (
                                    !window.confirm(
                                      `Delete team "${t.name}" and all its rotas, members, users, and audit history?`
                                    )
                                  ) {
                                    return;
                                  }
                                  setBusy(true);
                                  const err = await onDeleteTeam(t.id);
                                  if (err) setError(err);
                                  else flashNotice(`Deleted team ${t.name}.`);
                                  setBusy(false);
                                }}
                                className="min-h-[32px] rounded-md p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-600"
                                title="Delete team"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </>
                          )}
                        </div>
                      </div>
                    ) : (
                      <div className="space-y-2.5">
                        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                          <div>
                            <label className="mb-1 block text-[11px] font-semibold text-slate-600">
                              Team Name
                            </label>
                            <input
                              type="text"
                              value={editName}
                              onChange={(e) => setEditName(e.target.value)}
                              className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                            />
                          </div>
                          <div>
                            <label className="mb-1 block text-[11px] font-semibold text-slate-600">
                              Cities (comma-separated)
                            </label>
                            <input
                              type="text"
                              value={editCitiesRaw}
                              onChange={(e) => setEditCitiesRaw(e.target.value)}
                              className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                            />
                          </div>
                        </div>
                        <div className="flex flex-wrap items-center gap-3">
                          <label className="flex items-center gap-1.5">
                            <span className="text-slate-600">Default Mrng:</span>
                            <select
                              value={editMorning}
                              onChange={(e) => setEditMorning(Number(e.target.value))}
                              className="rounded border border-slate-300 bg-white px-2 py-1 text-xs"
                            >
                              <option value={1}>1 (SLM only)</option>
                              <option value={2}>2 (SLM+IML · Default)</option>
                              <option value={3}>3 (+1 IM)</option>
                              <option value={4}>4 (+2 IM)</option>
                              <option value={5}>5 (+3 IM)</option>
                              <option value={6}>6 (+4 IM)</option>
                            </select>
                          </label>
                          <label className="flex items-center gap-1.5">
                            <span className="text-slate-600">Default Aftn:</span>
                            <select
                              value={editAfternoon}
                              onChange={(e) => setEditAfternoon(Number(e.target.value))}
                              className="rounded border border-slate-300 bg-white px-2 py-1 text-xs"
                            >
                              <option value={1}>1 (SLA only)</option>
                              <option value={2}>2 (SLA+IAL)</option>
                              <option value={3}>3 (+1 IA)</option>
                              <option value={4}>4 (SLA+IAL+2 IA · Default)</option>
                              <option value={5}>5 (+3 IA)</option>
                              <option value={6}>6 (+4 IA)</option>
                              <option value={7}>7 (+5 IA)</option>
                              <option value={8}>8 (+6 IA)</option>
                            </select>
                          </label>
                          <label className="flex items-center gap-1.5">
                            <span className="text-slate-600">Default Weekend:</span>
                            <select
                              value={editWeekend}
                              onChange={(e) => setEditWeekend(e.target.value as WeekendMode)}
                              className="rounded border border-slate-300 bg-white px-2 py-1 text-xs"
                            >
                              <option value="minimal">2 (IM/IA)</option>
                              <option value="reduced">3 (IM/IA/Gen · Default)</option>
                              <option value="normal">4 (IM/IML/IA/IAL)</option>
                            </select>
                          </label>
                          <label className="inline-flex items-center gap-1.5 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={editStandby}
                              onChange={(e) => setEditStandby(e.target.checked)}
                              className="accent-red-600"
                            />
                            <span>Default STANDBY</span>
                          </label>
                          <div className="ml-auto flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => setEditingTeamId(null)}
                              className="rounded-md border border-slate-300 bg-white px-3 py-1.5 font-medium text-slate-700"
                            >
                              Cancel
                            </button>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void handleSaveEdit(t.id)}
                              className="inline-flex items-center gap-1 rounded-md bg-emerald-700 px-3 py-1.5 font-semibold text-white hover:bg-emerald-800"
                            >
                              <Check className="h-3.5 w-3.5" /> Save
                            </button>
                          </div>
                        </div>
                      </div>
                    )}

                    {isAssigning && (
                      <div className="rounded-lg border border-indigo-200 bg-white p-3 space-y-2">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold text-indigo-950">
                            Assign Team Admin for {t.name}
                          </span>
                          {t.id !== activeTeamId && (
                            <span className="text-[11px] text-slate-500">Loading team roster...</span>
                          )}
                        </div>
                        <div className="space-y-2">
                          <select
                            aria-label={`Select Team Admin for ${t.name}`}
                            value={resolvedAssignOption}
                            onChange={(e) => {
                              setAssignSelection(e.target.value);
                              setError('');
                            }}
                            className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                          >
                            {teamEditorsForAssign.length > 0 && (
                              <optgroup label="Existing Team Users (Promote — no password needed)">
                                {teamEditorsForAssign.map((u) => (
                                  <option key={u.id} value={`user:${u.id}`}>
                                    {u.name} (
                                    {u.role === 'admin' ? 'Current Team Admin' : 'Approved Editor'})
                                  </option>
                                ))}
                              </optgroup>
                            )}
                            {rosterCandidatesForAssign.length > 0 && (
                              <optgroup label="Team Roster Members (Create Team Admin account)">
                                {rosterCandidatesForAssign.map((m) => (
                                  <option key={m.id} value={`member:${m.id}`}>
                                    {m.name} ({m.location} · {m.role})
                                  </option>
                                ))}
                              </optgroup>
                            )}
                            <option value="__manual__">Manual entry / Outside member...</option>
                          </select>
                          <div className="flex flex-wrap items-center gap-2">
                            {resolvedAssignOption === '__manual__' && (
                              <input
                                type="text"
                                value={assignNewName}
                                onChange={(e) => {
                                  setAssignNewName(e.target.value);
                                  setError('');
                                }}
                                placeholder="Outside / manual Team Admin name"
                                className="flex-1 min-w-[160px] rounded-md border border-slate-300 px-2.5 py-1.5 text-xs"
                              />
                            )}
                            {!resolvedAssignOption.startsWith('user:') && (
                              <input
                                type="password"
                                name="new-password"
                                autoComplete="new-password"
                                value={assignNewPin}
                                onChange={(e) => {
                                  setAssignNewPin(e.target.value);
                                  setError('');
                                }}
                                placeholder="Password / PIN (min 8 chars)"
                                className="flex-1 min-w-[160px] rounded-md border border-slate-300 px-2.5 py-1.5 text-xs font-mono"
                              />
                            )}
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void handleAssignSubmit(t.id)}
                              className="inline-flex items-center justify-center gap-1 rounded-md bg-indigo-700 px-3 py-1.5 font-semibold text-white hover:bg-indigo-800 disabled:opacity-50"
                            >
                              <ShieldCheck className="h-3.5 w-3.5" /> Assign Team Admin
                            </button>
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          {/* Create New Team Form */}
          <form
            onSubmit={handleCreate}
            className="rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-3"
          >
            <div className="flex items-center gap-1.5 font-bold text-slate-900 text-xs uppercase tracking-wide">
              <Plus className="h-4 w-4 text-emerald-700" /> Create New Team
            </div>
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
              <div>
                <label className="mb-1 block text-[11px] font-semibold text-slate-600">
                  Team Name <span className="text-rose-600">*</span>
                </label>
                <input
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g. DB2/Oracle"
                  className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-semibold text-slate-600">
                  URL Slug (optional)
                </label>
                <input
                  type="text"
                  value={slug}
                  onChange={(e) => setSlug(e.target.value)}
                  placeholder="e.g. db2-oracle"
                  className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs"
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-semibold text-slate-600">
                  Cities (comma-separated)
                </label>
                <input
                  type="text"
                  value={citiesRaw}
                  onChange={(e) => setCitiesRaw(e.target.value)}
                  placeholder="e.g. Chennai, Bangalore, Pune"
                  className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                />
              </div>
            </div>
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-5">
              <div>
                <label className="mb-1 block text-[11px] font-semibold text-slate-600">
                  Initial Team Admin Name
                </label>
                <input
                  type="text"
                  value={adminName}
                  onChange={(e) => setAdminName(e.target.value)}
                  placeholder="e.g. Sandeep"
                  className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-semibold text-slate-600">
                  Team Admin Password
                </label>
                <input
                  type="password"
                  name="new-password"
                  autoComplete="new-password"
                  value={adminPin}
                  onChange={(e) => setAdminPin(e.target.value)}
                  placeholder="Min 8 chars"
                  className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                />
              </div>
              <div>
                <label htmlFor="new-team-morning-default" className="mb-1 block text-[11px] font-semibold text-slate-600">
                  Default Weekday Mrng
                </label>
                <select
                  id="new-team-morning-default"
                  value={morningDefault}
                  onChange={(e) => setMorningDefault(Number(e.target.value))}
                  className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                >
                  <option value={1}>1 (SLM only)</option>
                  <option value={2}>2 (SLM + IML · Default)</option>
                  <option value={3}>3 (SLM + IML + 1 IM)</option>
                  <option value={4}>4 (SLM + IML + 2 IM)</option>
                  <option value={5}>5 (SLM + IML + 3 IM)</option>
                  <option value={6}>6 (SLM + IML + 4 IM)</option>
                </select>
              </div>
              <div>
                <label htmlFor="new-team-afternoon-default" className="mb-1 block text-[11px] font-semibold text-slate-600">
                  Default Weekday Aftn
                </label>
                <select
                  id="new-team-afternoon-default"
                  value={afternoonDefault}
                  onChange={(e) => setAfternoonDefault(Number(e.target.value))}
                  className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                >
                  <option value={1}>1 (SLA only)</option>
                  <option value={2}>2 (SLA + IAL)</option>
                  <option value={3}>3 (SLA + IAL + 1 IA)</option>
                  <option value={4}>4 (SLA + IAL + 2 IA · Default)</option>
                  <option value={5}>5 (SLA + IAL + 3 IA)</option>
                  <option value={6}>6 (SLA + IAL + 4 IA)</option>
                  <option value={7}>7 (SLA + IAL + 5 IA)</option>
                  <option value={8}>8 (SLA + IAL + 6 IA)</option>
                </select>
              </div>
              <div>
                <label htmlFor="new-team-weekend-default" className="mb-1 block text-[11px] font-semibold text-slate-600">
                  Default Weekend
                </label>
                <select
                  id="new-team-weekend-default"
                  value={weekendDefault}
                  onChange={(e) => setWeekendDefault(e.target.value as WeekendMode)}
                  className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                >
                  <option value="minimal">2 (IM / IA)</option>
                  <option value="reduced">3 (IM / IA / Gen · Default)</option>
                  <option value="normal">4 (IM / IML / IA / IAL)</option>
                </select>
              </div>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <div className="flex flex-wrap items-center gap-4">
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={standbyDefault}
                    onChange={(e) => setStandbyDefault(e.target.checked)}
                    className="accent-red-600"
                  />
                  <span>Enable STANDBY by default</span>
                </label>
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={makeDefault}
                    onChange={(e) => setMakeDefault(e.target.checked)}
                    className="accent-emerald-700"
                  />
                  <span>Set as Default Landing Team</span>
                </label>
              </div>
              <button
                type="submit"
                disabled={busy}
                className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg bg-emerald-700 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-800 disabled:opacity-50"
              >
                <Plus className="h-4 w-4" />
                {busy ? 'Creating...' : 'Create Team'}
              </button>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
};
