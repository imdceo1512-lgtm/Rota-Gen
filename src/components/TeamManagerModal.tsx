import React, { useRef, useState } from 'react';
import { Pencil, Plus, Trash2, Users, X, Check, RotateCcw } from 'lucide-react';
import { handleDialogKeyDown, useDialogFocus } from '../utils/dialogA11y';
import {
  LOCATIONS,
  ROLES,
  ROLE_BADGE_STYLES,
  SEED_ROSTER,
  getLocationBadgeStyle,
} from '../constants';
import { Location, Role, TeamMember } from '../types';

interface TeamManagerModalProps {
  isOpen: boolean;
  onClose: () => void;
  teamName?: string;
  locations?: string[];
  showDefaultSeedButton?: boolean;
  roster: TeamMember[];
  onChangeRoster: (next: TeamMember[]) => void;
}

export const TeamManagerModal: React.FC<TeamManagerModalProps> = ({
  isOpen,
  onClose,
  teamName,
  locations,
  showDefaultSeedButton = true,
  roster,
  onChangeRoster,
}) => {
  const activeLocations = locations && locations.length > 0 ? locations : LOCATIONS;
  const [newName, setNewName] = useState('');
  const [newLocation, setNewLocation] = useState<Location>(activeLocations[0] ?? 'Chennai');
  const [newRole, setNewRole] = useState<Role>('Mid');

  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState('');
  const [editLocation, setEditLocation] = useState<Location>(activeLocations[0] ?? 'Chennai');
  const [editRole, setEditRole] = useState<Role>('Mid');
  const dialogRef = useRef<HTMLDivElement>(null);

  useDialogFocus(isOpen, dialogRef, 'input[type="text"]');

  if (!isOpen) return null;

  const validNewLocation = activeLocations.includes(newLocation)
    ? newLocation
    : activeLocations[0] ?? newLocation;

  const handleAdd = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newName.trim();
    if (!trimmed) return;
    const nextMember: TeamMember = {
      id: `m-${Date.now()}`,
      name: trimmed,
      location: validNewLocation,
      role: newRole,
    };
    onChangeRoster([...roster, nextMember]);
    setNewName('');
  };

  const startEdit = (member: TeamMember) => {
    setEditingId(member.id);
    setEditName(member.name);
    setEditLocation(member.location);
    setEditRole(member.role);
  };

  const saveEdit = () => {
    if (!editingId || !editName.trim()) return;
    onChangeRoster(
      roster.map((m) =>
        m.id === editingId
          ? { ...m, name: editName.trim(), location: editLocation, role: editRole }
          : m
      )
    );
    setEditingId(null);
  };

  const handleDelete = (id: string) => {
    onChangeRoster(roster.filter((m) => m.id !== id));
  };

  const handleResetSeed = () => {
    onChangeRoster(SEED_ROSTER.map((m) => ({ ...m })));
  };

  const roleCounts = ROLES.reduce(
    (acc, r) => {
      acc[r] = roster.filter((m) => m.role === r).length;
      return acc;
    },
    {} as Record<Role, number>
  );

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/50 p-0 sm:p-4 backdrop-blur-[1px]">
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="team-manager-title"
        tabIndex={-1}
        onKeyDown={(e) => handleDialogKeyDown(e, false, onClose)}
        className="flex max-h-[92vh] sm:max-h-[88vh] w-full max-w-3xl flex-col overflow-hidden rounded-t-2xl sm:rounded-xl border border-slate-200 bg-white shadow-2xl"
      >
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-slate-50 px-4 sm:px-5 py-3.5">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-slate-900 text-white">
              <Users className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <h2 id="team-manager-title" className="text-sm sm:text-base font-semibold text-slate-900 truncate">
                Team Manager{teamName ? ` · ${teamName}` : ''}
              </h2>
              <p className="text-xs text-slate-500">
                {roster.length} members · Lead: {roleCounts.Lead} · SME: {roleCounts.SME} · Mid:{' '}
                {roleCounts.Mid} · Junior: {roleCounts.Junior} · Sub Jr: {roleCounts['Sub Junior']} · New Joinee:{' '}
                {roleCounts['New Joinee']}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {showDefaultSeedButton && (
              <button
                type="button"
                onClick={handleResetSeed}
                className="inline-flex min-h-[34px] items-center gap-1.5 whitespace-nowrap rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                title="Restore default 12 members"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                Restore Default 12
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Close modal"
              className="min-h-[34px] min-w-[34px] flex items-center justify-center rounded-md p-1.5 text-slate-500 hover:bg-slate-200/60 hover:text-slate-800"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        {/* Add Member Form */}
        <form
          onSubmit={handleAdd}
          className="flex flex-wrap items-end gap-2.5 border-b border-slate-200 bg-white px-4 sm:px-5 py-3"
        >
          <div className="flex-1 min-w-[140px]">
            <label className="mb-1 block text-[11px] font-semibold uppercase tracking-wide text-slate-500">
              Name
            </label>
            <input
              type="text"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder="e.g. Rajesh"
              className="w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-sm focus:border-emerald-600 focus:outline-none focus:ring-1 focus:ring-emerald-600"
            />
          </div>
          <div className="w-full sm:w-36">
            <label className="mb-1 block text-[11px] font-semibold uppercase tracking-wide text-slate-500">
              Location
            </label>
            <select
              value={validNewLocation}
              onChange={(e) => setNewLocation(e.target.value as Location)}
              className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-sm focus:border-emerald-600 focus:outline-none focus:ring-1 focus:ring-emerald-600"
            >
              {activeLocations.map((loc) => (
                <option key={loc} value={loc}>
                  {loc}
                </option>
              ))}
            </select>
          </div>
          <div className="w-full sm:w-36">
            <label className="mb-1 block text-[11px] font-semibold uppercase tracking-wide text-slate-500">
              Role
            </label>
            <select
              value={newRole}
              onChange={(e) => setNewRole(e.target.value as Role)}
              className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-sm focus:border-emerald-600 focus:outline-none focus:ring-1 focus:ring-emerald-600"
            >
              {ROLES.map((r) => (
                <option key={r} value={r}>
                  {r}
                </option>
              ))}
            </select>
          </div>
          <button
            type="submit"
            className="inline-flex min-h-[38px] items-center gap-1.5 rounded-md bg-emerald-700 px-3.5 py-1.5 text-sm font-medium text-white shadow-xs hover:bg-emerald-800"
          >
            <Plus className="h-4 w-4" />
            Add Member
          </button>
        </form>

        {/* Roster List */}
        <div className="flex-1 overflow-y-auto overflow-x-auto px-3 sm:px-5 py-3">
          <table className="w-full min-w-[460px] text-left text-sm">
            <thead>
              <tr className="border-b border-slate-200 text-xs font-semibold uppercase tracking-wide text-slate-500">
                <th className="py-2 pr-3">#</th>
                <th className="py-2 pr-3">Member</th>
                <th className="py-2 pr-3">Location</th>
                <th className="py-2 pr-3">Role</th>
                <th className="py-2 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {roster.map((m, idx) => {
                const isEditing = editingId === m.id;
                return (
                  <tr key={m.id} className="hover:bg-slate-50/80">
                    <td className="py-2 pr-3 text-xs text-slate-400">{idx + 1}</td>
                    <td className="py-2 pr-3 font-medium text-slate-800">
                      {isEditing ? (
                        <input
                          type="text"
                          value={editName}
                          onChange={(e) => setEditName(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              saveEdit();
                            } else if (e.key === 'Escape') {
                              e.stopPropagation();
                              setEditingId(null);
                              requestAnimationFrame(() => dialogRef.current?.focus({ preventScroll: true }));
                            }
                          }}
                          className="w-full max-w-[180px] rounded border border-slate-300 px-2 py-1 text-sm"
                          autoFocus
                        />
                      ) : (
                        m.name
                      )}
                    </td>
                    <td className="py-2 pr-3">
                      {isEditing ? (
                        <select
                          value={editLocation}
                          onChange={(e) => setEditLocation(e.target.value as Location)}
                          className="rounded border border-slate-300 bg-white px-2 py-1 text-xs"
                        >
                          {Array.from(new Set([...activeLocations, editLocation])).map((loc) => (
                            <option key={loc} value={loc}>
                              {loc}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <span
                          className={`inline-flex rounded-full border px-2 py-0.5 text-xs font-medium ${getLocationBadgeStyle(m.location, activeLocations)}`}
                        >
                          {m.location}
                        </span>
                      )}
                    </td>
                    <td className="py-2 pr-3">
                      {isEditing ? (
                        <select
                          value={editRole}
                          onChange={(e) => setEditRole(e.target.value as Role)}
                          className="rounded border border-slate-300 bg-white px-2 py-1 text-xs"
                        >
                          {ROLES.map((r) => (
                            <option key={r} value={r}>
                              {r}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <span
                          className={`inline-flex rounded-full border px-2 py-0.5 text-xs font-semibold ${ROLE_BADGE_STYLES[m.role]}`}
                        >
                          {m.role}
                        </span>
                      )}
                    </td>
                    <td className="py-2 text-right">
                      {isEditing ? (
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={saveEdit}
                            className="rounded p-1 text-emerald-700 hover:bg-emerald-50"
                            title="Save"
                          >
                            <Check className="h-4 w-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditingId(null)}
                            className="rounded p-1 text-slate-500 hover:bg-slate-100"
                            title="Cancel"
                          >
                            <X className="h-4 w-4" />
                          </button>
                        </div>
                      ) : (
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => startEdit(m)}
                            className="rounded p-1 text-slate-500 hover:bg-slate-100 hover:text-slate-800"
                            title="Edit"
                          >
                            <Pencil className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDelete(m.id)}
                            className="rounded p-1 text-slate-400 hover:bg-red-50 hover:text-red-600"
                            title="Delete"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      )}
                    </td>
                  </tr>
                );
              })}
              {roster.length === 0 && (
                <tr>
                  <td colSpan={5} className="py-8 text-center text-sm text-slate-400">
                    No team members yet. Add a member above or restore the default 12.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between border-t border-slate-200 bg-slate-50 px-5 py-3">
          <span className="text-xs text-slate-500">
            Changes update the roster immediately. Click <strong>Generate Rota</strong> to apply.
          </span>
          <button
            type="button"
            onClick={onClose}
            className="rounded-md bg-slate-900 px-4 py-1.5 text-sm font-medium text-white hover:bg-slate-800"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
};
