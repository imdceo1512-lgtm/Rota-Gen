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
import { AdminUser, TeamConfig, WeekendMode } from '../types';

interface ManageTeamsModalProps {
  isOpen: boolean;
  onClose: () => void;
  teams: TeamConfig[];
  activeTeamId: string;
  activeTeamUsers: AdminUser[];
  onSwitchTeam: (slugOrId: string) => void;
  onCreateTeam: (input: {
    name: string;
    slug?: string;
    locations: string[];
    defaultMorningHeadcount: 2 | 3;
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
      defaultMorningHeadcount?: 2 | 3;
      defaultWeekendMode?: WeekendMode;
      defaultStandby?: boolean;
      makeDefault?: boolean;
    }
  ) => Promise<string | null>;
  onAssignTeamAdmin: (
    teamId: string,
    input: { userId?: string; name?: string; pin?: string }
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
  const [morningDefault, setMorningDefault] = useState<2 | 3>(2);
  const [weekendDefault, setWeekendDefault] = useState<WeekendMode>('reduced');
  const [standbyDefault, setStandbyDefault] = useState(true);
  const [adminName, setAdminName] = useState('');
  const [adminPin, setAdminPin] = useState('');
  const [makeDefault, setMakeDefault] = useState(false);

  const [editingTeamId, setEditingTeamId] = useState<string | null>(null);
  const [editName, setEditName] = useState('');
  const [editCitiesRaw, setEditCitiesRaw] = useState('');
  const [editMorning, setEditMorning] = useState<2 | 3>(2);
  const [editWeekend, setEditWeekend] = useState<WeekendMode>('reduced');
  const [editStandby, setEditStandby] = useState(true);

  const [assignTeamId, setAssignTeamId] = useState<string | null>(null);
  const [assignUserId, setAssignUserId] = useState('');
  const [assignNewName, setAssignNewName] = useState('');
  const [assignNewPin, setAssignNewPin] = useState('');

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  useEffect(() => {
    if (!isOpen) {
      setError('');
      setNotice('');
      setEditingTeamId(null);
      setAssignTeamId(null);
    }
  }, [isOpen]);

  if (!isOpen) return null;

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
    if (adminName.trim() && adminPin.trim().length < 4) {
      setError('Team Admin password must be at least 4 characters.');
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
    setEditMorning(team.defaultMorningHeadcount);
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

  const handleAssignSubmit = async (teamId: string) => {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const err = await onAssignTeamAdmin(
        teamId,
        assignUserId
          ? { userId: assignUserId }
          : { name: assignNewName.trim(), pin: assignNewPin.trim() }
      );
      if (err) {
        setError(err);
        return;
      }
      setAssignTeamId(null);
      setAssignUserId('');
      setAssignNewName('');
      setAssignNewPin('');
      flashNotice('Team Admin assigned.');
    } finally {
      setBusy(false);
    }
  };

  const teamEditorsForAssign = activeTeamUsers.filter(
    (u) => u.role !== 'super_admin' && u.teamId === assignTeamId
  );

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/55 p-0 sm:p-4 backdrop-blur-xs">
      <div className="flex max-h-[92vh] w-full max-w-4xl flex-col overflow-hidden rounded-t-2xl sm:rounded-xl border border-slate-200 bg-white shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-200 bg-slate-50 px-4 py-3.5 sm:px-5">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-emerald-700 text-white">
              <Building2 className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-sm sm:text-base font-bold text-slate-900">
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
            className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-slate-400 hover:bg-slate-200/70 hover:text-slate-800"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-5 text-xs">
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
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div className="space-y-1 min-w-0 flex-1">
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
                          <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-600">
                            <span className="inline-flex items-center gap-1">
                              <MapPin className="h-3 w-3 text-orange-600" />
                              {t.locations.join(', ')}
                            </span>
                            <span>·</span>
                            <span>
                              Team Admin: <strong className="text-slate-900">{t.teamAdminName ?? 'Super Admin'}</strong>
                            </span>
                            <span>·</span>
                            <span>
                              Defaults: Morning <strong>{t.defaultMorningHeadcount}</strong> · Weekend{' '}
                              <strong>
                                {t.defaultWeekendMode === 'normal' ? '4' : '3'}
                                {t.defaultStandby ? ' + STANDBY' : ''}
                              </strong>
                            </span>
                            {typeof t.memberCount === 'number' && (
                              <>
                                <span>·</span>
                                <span>{t.memberCount} member(s)</span>
                              </>
                            )}
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-1.5">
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
                              setAssignUserId('');
                              setAssignNewName('');
                              setAssignNewPin('');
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
                            <span className="text-slate-600">Default Morning:</span>
                            <select
                              value={editMorning}
                              onChange={(e) => setEditMorning(Number(e.target.value) as 2 | 3)}
                              className="rounded border border-slate-300 bg-white px-2 py-1 text-xs"
                            >
                              <option value={2}>2 (SLM+IML)</option>
                              <option value={3}>3 (+IM)</option>
                            </select>
                          </label>
                          <label className="flex items-center gap-1.5">
                            <span className="text-slate-600">Default Weekend:</span>
                            <select
                              value={editWeekend}
                              onChange={(e) => setEditWeekend(e.target.value as WeekendMode)}
                              className="rounded border border-slate-300 bg-white px-2 py-1 text-xs"
                            >
                              <option value="reduced">3 (IM/IA/Gen)</option>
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
                        <div className="font-semibold text-indigo-950">
                          Assign Team Admin for {t.name}
                        </div>
                        <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                          {teamEditorsForAssign.length > 0 && (
                            <select
                              value={assignUserId}
                              onChange={(e) => setAssignUserId(e.target.value)}
                              className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs sm:col-span-3"
                            >
                              <option value="">Create new Team Admin account below...</option>
                              {teamEditorsForAssign.map((u) => (
                                <option key={u.id} value={u.id}>
                                  Promote {u.name} ({u.role === 'admin' ? 'Current Team Admin' : 'Editor'})
                                </option>
                              ))}
                            </select>
                          )}
                          {!assignUserId && (
                            <>
                              <input
                                type="text"
                                value={assignNewName}
                                onChange={(e) => setAssignNewName(e.target.value)}
                                placeholder="Team Admin Name"
                                className="rounded-md border border-slate-300 px-2.5 py-1.5 text-xs"
                              />
                              <input
                                type="password"
                                value={assignNewPin}
                                onChange={(e) => setAssignNewPin(e.target.value)}
                                placeholder="Password / PIN (min 4 chars)"
                                className="rounded-md border border-slate-300 px-2.5 py-1.5 text-xs"
                              />
                            </>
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
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-4">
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
                  value={adminPin}
                  onChange={(e) => setAdminPin(e.target.value)}
                  placeholder="Min 4 chars"
                  className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-semibold text-slate-600">
                  Default Morning
                </label>
                <select
                  value={morningDefault}
                  onChange={(e) => setMorningDefault(Number(e.target.value) as 2 | 3)}
                  className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                >
                  <option value={2}>2 (SLM + IML)</option>
                  <option value={3}>3 (SLM + IML + IM)</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-semibold text-slate-600">
                  Default Weekend
                </label>
                <select
                  value={weekendDefault}
                  onChange={(e) => setWeekendDefault(e.target.value as WeekendMode)}
                  className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                >
                  <option value="reduced">3 (IM / IA / Gen)</option>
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
