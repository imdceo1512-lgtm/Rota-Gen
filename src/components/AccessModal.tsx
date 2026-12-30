import { meetsPasswordMinimum, MIN_PASSWORD_LENGTH } from '../utils/passwordPolicy';
import React, { useEffect, useMemo, useState } from 'react';
import {
  Check,
  CheckCircle2,
  Clock,
  KeyRound,
  Lock,
  ShieldCheck,
  Trash2,
  UserCheck,
  UserPlus,
  X,
  XCircle,
} from 'lucide-react';
import { AccessConfig, AdminUser, EditAccessRequest, TeamMember } from '../types';

interface AccessModalProps {
  isOpen: boolean;
  onClose: () => void;
  teamId: string;
  teamName: string;
  teamAdminName?: string;
  roster: TeamMember[];
  accessConfig: AccessConfig;
  currentAdmin: AdminUser | null;
  onLoginAttempt: (userId: string, pin: string, nextPin?: string) => Promise<string | null>;
  onLogout: () => void;
  onGrantEditor: (name: string, pin: string, memberId?: string) => Promise<string | null>;
  onRevokeEditor: (userId: string) => Promise<string | null>;
  onResetEditorPin: (userId: string, newPin: string) => Promise<string | null>;
  onSubmitAccessRequest: (
    req: Omit<EditAccessRequest, 'id' | 'status' | 'requestedAt'>
  ) => Promise<string | null>;
  onApproveRequest: (requestId: string) => Promise<string | null>;
  onRejectRequest: (requestId: string) => Promise<string | null>;
  onChangeOwnPassword: (
    adminId: string,
    currentPin: string,
    nextPin: string
  ) => Promise<string | null>;
}

export const AccessModal: React.FC<AccessModalProps> = ({
  isOpen,
  onClose,
  teamId,
  teamName,
  teamAdminName,
  roster,
  accessConfig,
  currentAdmin,
  onLoginAttempt,
  onLogout,
  onGrantEditor,
  onRevokeEditor,
  onResetEditorPin,
  onSubmitAccessRequest,
  onApproveRequest,
  onRejectRequest,
  onChangeOwnPassword,
}) => {
  const [guestTab, setGuestTab] = useState<'login' | 'request'>('login');
  const [selectedAdminId, setSelectedAdminId] = useState<string>(
    accessConfig.admins[0]?.id ?? ''
  );
  const [pinInput, setPinInput] = useState('');
  const [needsSetup, setNeedsSetup] = useState(false);
  const [newPassword, setNewPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  // Access request form (for non-admin team members)
  const eligibleRequestMembers = useMemo(() => {
    const existingNames = new Set(accessConfig.admins.map((a) => a.name.trim().toLowerCase()));
    return roster.filter((m) => !existingNames.has(m.name.trim().toLowerCase()));
  }, [roster, accessConfig.admins]);

  const [reqMemberId, setReqMemberId] = useState<string>('');
  const [reqCustomName, setReqCustomName] = useState<string>('');
  const [reqPin, setReqPin] = useState('');
  const [reqReason, setReqReason] = useState('');
  const [reqFeedback, setReqFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Change own password state (available to both Sandeep Admin & Approved Editors)
  const [currPwd, setCurrPwd] = useState('');
  const [nextPwd, setNextPwd] = useState('');
  const [confirmPwd, setConfirmPwd] = useState('');
  const [pwdFeedback, setPwdFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Primary Admin / Team Admin add/manage editors state
  const [grantMemberId, setGrantMemberId] = useState<string>('');
  const [grantCustomName, setGrantCustomName] = useState('');
  const [newPin, setNewPin] = useState('');
  const [savedNotice, setSavedNotice] = useState('');
  const [adminError, setAdminError] = useState('');
  const [resetTargetId, setResetTargetId] = useState<string | null>(null);
  const [resetPinValue, setResetPinValue] = useState('');

  const validSelectedAdminId = accessConfig.admins.some((a) => a.id === selectedAdminId)
    ? selectedAdminId
    : accessConfig.admins[0]?.id ?? '';

  useEffect(() => {
    setError('');
    setAdminError('');
    setReqFeedback(null);
    setPwdFeedback(null);
    setSavedNotice('');
    setResetTargetId(null);
    setPinInput('');
    setNeedsSetup(false);
    setNewPassword('');
    setConfirmation('');
    setReqPin('');
    setCurrPwd('');
    setNextPwd('');
    setConfirmPwd('');
    setNewPin('');
    setResetPinValue('');
    setSelectedAdminId(accessConfig.admins[0]?.id ?? '');
  }, [isOpen, teamId]);

  const dialogRef = React.useRef<HTMLDivElement>(null);
  React.useLayoutEffect(() => {
    if (!isOpen) return;
    const opener = document.activeElement as HTMLElement | null;
    const dialog = dialogRef.current;
    const field = dialog?.querySelector<HTMLElement>('#login-password');
    (field ?? dialog)?.focus();
    // On a short screen the dialog body may start below the fold even after focus.
    if (field && window.matchMedia('(max-height: 480px)').matches) {
      field.scrollIntoView({ block: 'center', inline: 'nearest' });
    }
    return () => opener?.focus();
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
    const first = items[0], last = items[items.length-1];
    if (!first || !last) { event.preventDefault(); return; }
    if (document.activeElement === event.currentTarget || document.activeElement === (event.shiftKey ? first : last)) {
      event.preventDefault();
      (event.shiftKey ? last : first).focus();
    }
  };

  const approverLabel = teamAdminName || 'Team Admin';
  const isSuperAdmin = currentAdmin?.role === 'super_admin';
  const isTeamOrSuperAdmin = Boolean(
    currentAdmin &&
      (isSuperAdmin ||
        (currentAdmin.role === 'admin' && (!currentAdmin.teamId || currentAdmin.teamId === teamId)))
  );
  const isCrossTeamSession = Boolean(
    currentAdmin && !isSuperAdmin && currentAdmin.teamId && currentAdmin.teamId !== teamId
  );
  const isPrimaryAdmin = isTeamOrSuperAdmin;
  const requests = accessConfig.requests ?? [];
  const pendingRequests = requests.filter((r) => r.status === 'pending');

  const roleDisplay = (r?: AdminUser['role']) =>
    r === 'super_admin' ? 'Super Admin' : r === 'admin' ? 'Team Admin' : 'Approved Editor';

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    const targetId = validSelectedAdminId;
    if (!targetId) {
      setError('No authorized editor configured.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      if (needsSetup && newPassword !== confirmation) {
        setError('The two new passwords must match.');
        return;
      }
      const err = await onLoginAttempt(targetId, pinInput.trim(), needsSetup ? newPassword : undefined);
      if (err === 'PASSWORD_SETUP_REQUIRED') {
        setNeedsSetup(true);
        requestAnimationFrame(() => document.getElementById('setup-password')?.focus());
      } else if (err) {
        setError(err);
      } else {
        setPinInput('');
        onClose();
      }
    } finally {
      setBusy(false);
    }
  };

  const handleRequestSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    const pickedMember =
      roster.find((m) => m.id === (reqMemberId || eligibleRequestMembers[0]?.id)) ?? null;
    const finalName = (reqMemberId === '__custom__' ? reqCustomName : pickedMember?.name ?? '').trim();

    if (!finalName) {
      setReqFeedback({ type: 'err', text: 'Please select or enter your name.' });
      return;
    }
    if (accessConfig.admins.some((a) => a.name.trim().toLowerCase() === finalName.toLowerCase())) {
      setReqFeedback({
        type: 'err',
        text: `${finalName} already has edit access. Switch to Login tab to sign in.`,
      });
      return;
    }
    if (pendingRequests.some((r) => r.name.trim().toLowerCase() === finalName.toLowerCase())) {
      setReqFeedback({
        type: 'err',
        text: `An access request for ${finalName} is already pending ${approverLabel}'s approval.`,
      });
      return;
    }
    if (!meetsPasswordMinimum(reqPin.trim())) {
      setReqFeedback({ type: 'err', text: 'Choose a password / PIN of at least 8 characters.' });
      return;
    }

    setBusy(true);
    try {
      const err = await onSubmitAccessRequest({
        memberId: reqMemberId !== '__custom__' ? pickedMember?.id : undefined,
        name: finalName,
        desiredPin: reqPin.trim(),
        reason: reqReason.trim() || undefined,
      });
      if (err) {
        setReqFeedback({ type: 'err', text: err });
        return;
      }
      setReqPin('');
      setReqReason('');
      setReqCustomName('');
      setReqFeedback({
        type: 'ok',
        text: `Request sent for ${finalName}. It is now synced across devices — sign in once ${approverLabel} approves it.`,
      });
    } finally {
      setBusy(false);
    }
  };

  const handleOwnPasswordSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentAdmin || busy) return;
    if (!meetsPasswordMinimum(nextPwd.trim())) {
      setPwdFeedback({ type: 'err', text: 'New password must be at least 8 characters.' });
      return;
    }
    if (nextPwd.trim() !== confirmPwd.trim()) {
      setPwdFeedback({ type: 'err', text: 'New password and confirmation do not match.' });
      return;
    }
    setBusy(true);
    try {
      const err = await onChangeOwnPassword(currentAdmin.id, currPwd.trim(), nextPwd.trim());
      if (err) {
        setPwdFeedback({ type: 'err', text: err });
        return;
      }
      setCurrPwd('');
      setNextPwd('');
      setConfirmPwd('');
      setPwdFeedback({ type: 'ok', text: 'Your password was updated across all devices.' });
      setTimeout(() => setPwdFeedback(null), 3000);
    } finally {
      setBusy(false);
    }
  };

  const selectedGrantKey =
    grantMemberId &&
    (grantMemberId === '__manual__' ||
      eligibleRequestMembers.some((m) => m.id === grantMemberId))
      ? grantMemberId
      : eligibleRequestMembers[0]?.id ?? '__manual__';

  const handleAddEditorDirect = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isPrimaryAdmin || busy) return;
    const pickedMember =
      selectedGrantKey !== '__manual__'
        ? roster.find((m) => m.id === selectedGrantKey) ?? null
        : null;
    const trimmedName = (pickedMember ? pickedMember.name : grantCustomName).trim();
    const trimmedPin = newPin.trim();
    if (!trimmedName || !meetsPasswordMinimum(trimmedPin)) {
      setAdminError('Select or enter a name and password (min 8 chars).');
      return;
    }
    if (accessConfig.admins.some((a) => a.name.toLowerCase() === trimmedName.toLowerCase())) {
      setAdminError('An editor with that name already exists.');
      return;
    }
    const matchedRoster =
      pickedMember ??
      roster.find((m) => m.name.trim().toLowerCase() === trimmedName.toLowerCase());
    setBusy(true);
    setAdminError('');
    try {
      const err = await onGrantEditor(trimmedName, trimmedPin, matchedRoster?.id);
      if (err) {
        setAdminError(err);
        return;
      }
      setGrantMemberId('');
      setGrantCustomName('');
      setNewPin('');
      setSavedNotice(`Granted ${trimmedName} (synced).`);
      setTimeout(() => setSavedNotice(''), 2500);
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmResetPin = async (userId: string, name: string) => {
    if (!isPrimaryAdmin || busy) return;
    if (!meetsPasswordMinimum(resetPinValue.trim())) {
      setAdminError('Password must be at least 8 characters.');
      return;
    }
    setBusy(true);
    setAdminError('');
    try {
      const err = await onResetEditorPin(userId, resetPinValue.trim());
      if (err) {
        setAdminError(err);
        return;
      }
      setResetTargetId(null);
      setResetPinValue('');
      setSavedNotice(`Reset password for ${name}.`);
      setTimeout(() => setSavedNotice(''), 2500);
    } finally {
      setBusy(false);
    }
  };

  const handleRevoke = async (id: string, name: string) => {
    if (!isPrimaryAdmin || currentAdmin?.id === id || busy) return;
    setBusy(true);
    setAdminError('');
    try {
      const err = await onRevokeEditor(id);
      if (err) {
        setAdminError(err);
        return;
      }
      setSavedNotice(`Revoked ${name}.`);
      setTimeout(() => setSavedNotice(''), 2500);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/55 p-0 sm:p-4 backdrop-blur-[1px]">
      <div ref={dialogRef} role="dialog" aria-modal="true" aria-labelledby="access-title" tabIndex={-1}
        onKeyDown={handleDialogKey} className="access-dialog flex max-h-[92vh] w-full max-w-lg flex-col overflow-hidden rounded-t-2xl sm:rounded-xl border border-slate-200 bg-white shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-200 bg-slate-50 px-4 py-3.5 sm:px-5">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-slate-900 text-white">
              {currentAdmin ? (
                <ShieldCheck className="h-4 w-4 text-emerald-400" />
              ) : (
                <Lock className="h-4 w-4" />
              )}
            </div>
            <div>
              <h2 id="access-title" className="text-sm font-semibold text-slate-900">
                {!currentAdmin
                  ? `Login & Access · ${teamName}`
                  : isSuperAdmin
                  ? `Super Admin Access (${currentAdmin.name})`
                  : isTeamOrSuperAdmin
                  ? `Team Admin · ${currentAdmin.name} (${teamName})`
                  : `Editor Settings · ${currentAdmin.name}`}
              </h2>
              <p className="text-[11px] text-slate-500">
                {!currentAdmin
                  ? `Cloud-synced users · ${approverLabel} approves requests for ${teamName}`
                  : isSuperAdmin
                  ? `Super Admin across all teams · Managing ${teamName}`
                  : isTeamOrSuperAdmin
                  ? `Approve requests & manage editors inside ${teamName}`
                  : isCrossTeamSession
                  ? `Signed into another team — ${teamName} is Read-Only`
                  : `Authorized to edit ${teamName} rotas and update only your own password`}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-slate-400 hover:bg-slate-200/60 hover:text-slate-800"
            aria-label="Close"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-4">
          {!currentAdmin ? (
            <>
              <div className="grid grid-cols-2 rounded-lg border border-slate-200 bg-slate-100 p-1 text-xs">
                <button
                  type="button"
                  onClick={() => {
                    setGuestTab('login');
                    setReqPin('');
                    setReqCustomName('');
                    setReqReason('');
                    setPinInput('');
                    setError('');
                  }}
                  className={`min-h-[38px] rounded-md font-semibold transition ${
                    guestTab === 'login'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Login ({accessConfig.admins.filter((a) => !a.inactive).length})
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setGuestTab('request');
                    setPinInput('');
                    setNeedsSetup(false);
                    setNewPassword('');
                    setConfirmation('');
                    setError('');
                    setReqFeedback(null);
                  }}
                  className={`min-h-[38px] rounded-md font-semibold transition ${
                    guestTab === 'request'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Request Edit Access
                </button>
              </div>

              {guestTab === 'login' ? (
                <form onSubmit={handleLogin} autoComplete="on" className="space-y-4">
                  <p id="rota-signin-guidance" className="rounded-lg border border-sky-200 bg-sky-50 px-3 py-2 text-xs leading-relaxed text-slate-800">
                    Rota Gen is hosted on GitHub Pages. This sign-in is managed separately from GitHub and Google. Use a unique password for your rota account. Do not enter a password you use for another site.
                  </p>
                  <div>
                    <label htmlFor="login-user" className="mb-1 block text-xs font-semibold text-slate-700">
                      Select User
                    </label>
                    <select
                      id="login-user" name="username" autoComplete="username" value={validSelectedAdminId}
                      onChange={(e) => {
                        setSelectedAdminId(e.target.value);
                        setPinInput('');
                        setNeedsSetup(false);
                        setNewPassword('');
                        setConfirmation('');
                        setError('');
                      }}
                      className="min-h-[42px] w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm focus:border-emerald-600 focus:outline-none focus:ring-1 focus:ring-emerald-600"
                    >
                      {accessConfig.admins.filter((a) => !a.inactive).map((a) => (
                        <option key={a.id} value={a.id}>
                          {a.name} ({roleDisplay(a.role)})
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label htmlFor="login-password" className="mb-1 block text-xs font-semibold text-slate-700">
                      Password / PIN
                    </label>
                    <div className="relative">
                      <KeyRound className="absolute left-3 top-3 h-4 w-4 text-slate-400" />
                      <input
                        type="password"
                        id="login-password" name="password" autoComplete="current-password"
                        aria-invalid={!!error} aria-describedby={error ? 'login-error rota-signin-guidance' : 'rota-signin-guidance'}
                        value={pinInput}
                        onChange={(e) => {
                          setPinInput(e.target.value);
                          setError('');
                        }}
                        placeholder="Enter password / PIN"
                        className="min-h-[42px] w-full rounded-lg border border-slate-300 py-2 pl-9 pr-3 text-sm focus:border-emerald-600 focus:outline-none focus:ring-1 focus:ring-emerald-600"
                      />
                    </div>
                    {error && <p id="login-error" role="alert" className="mt-1.5 text-xs font-medium text-red-600">{error}</p>}
                  </div>
                  {needsSetup && (
                    <fieldset className="space-y-3 rounded-lg border border-emerald-200 bg-emerald-50 p-3">
                      <legend className="text-sm font-semibold text-emerald-950">Set your private password</legend>
                      <p role="status" className="text-xs text-emerald-950">Your current credential is verified. Choose a new private password with at least 8 characters before signing in.</p>
                      <label className="block text-xs font-medium text-slate-800">
                        New password
                        <input id="setup-password" name="new-password" type="password" autoComplete="new-password" required minLength={MIN_PASSWORD_LENGTH}
                          className="mt-1 block min-h-[44px] w-full rounded-md border border-slate-400 bg-white px-3 text-base"
                          value={newPassword} onChange={(e) => setNewPassword(e.target.value)} />
                      </label>
                      <label className="block text-xs font-medium text-slate-800">
                        Confirm new password
                        <input id="setup-confirm" name="new-password-confirmation" type="password" autoComplete="new-password" required minLength={MIN_PASSWORD_LENGTH}
                          className="mt-1 block min-h-[44px] w-full rounded-md border border-slate-400 bg-white px-3 text-base"
                          value={confirmation} onChange={(e) => setConfirmation(e.target.value)} />
                      </label>
                    </fieldset>
                  )}
                  <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-[11px] text-slate-600">
                    Need edit access to <strong>{teamName}</strong>? Switch to{' '}
                    <strong>Request Edit Access</strong> above. Once {approverLabel} approves your
                    request, you can sign in from any device.
                  </div>
                  <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2">
                    <button
                      type="button"
                      onClick={onClose}
                      className="min-h-[42px] rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
                    >
                      Stay in Viewer Mode
                    </button>
                    <button
                      type="submit"
                      disabled={busy}
                      className="min-h-[42px] rounded-lg bg-emerald-700 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-800 disabled:opacity-50"
                    >
                      {busy ? 'Signing in...' : needsSetup ? 'Save password and sign in' : 'Sign In'}
                    </button>
                  </div>
                </form>
              ) : (
                <div className="space-y-4">
                  <form onSubmit={handleRequestSubmit} autoComplete="on" className="space-y-3">
                    <div>
                      <label className="mb-1 block text-xs font-semibold text-slate-700">
                        Your Name
                      </label>
                      <select
                        value={reqMemberId || eligibleRequestMembers[0]?.id || '__custom__'}
                        onChange={(e) => {
                          setReqMemberId(e.target.value);
                          setReqFeedback(null);
                        }}
                        className="min-h-[42px] w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm focus:border-emerald-600 focus:outline-none"
                      >
                        {eligibleRequestMembers.map((m) => (
                          <option key={m.id} value={m.id}>
                            {m.name} ({m.location} · {m.role})
                          </option>
                        ))}
                        <option value="__custom__">Other name...</option>
                      </select>
                      {(reqMemberId === '__custom__' || eligibleRequestMembers.length === 0) && (
                        <input
                          type="text"
                          value={reqCustomName}
                          onChange={(e) => setReqCustomName(e.target.value)}
                          placeholder="Enter your name"
                          className="mt-2 min-h-[40px] w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-emerald-600 focus:outline-none"
                        />
                      )}
                    </div>
                    <div>
                      <label htmlFor="request-account-password" className="mb-1 block text-xs font-semibold text-slate-700">
                        Password for your Rota Gen editor account (min 8 chars)
                      </label>
                      <input
                        id="request-account-password"
                        type="password"
                        name="new-password"
                        autoComplete="new-password"
                        aria-describedby="request-password-guidance"
                        required
                        minLength={MIN_PASSWORD_LENGTH}
                        value={reqPin}
                        onChange={(e) => {
                          setReqPin(e.target.value);
                          setReqFeedback(null);
                        }}
                        placeholder="Create your login password"
                        className="min-h-[42px] w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-emerald-600 focus:outline-none"
                      />
                      <p id="request-password-guidance" className="mt-1 text-xs leading-relaxed text-slate-700">
                        Create a unique password for this rota account. Do not reuse a password from another site or account.
                      </p>
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-semibold text-slate-700">
                        Reason (optional)
                      </label>
                      <input
                        type="text"
                        value={reqReason}
                        onChange={(e) => {
                          setReqReason(e.target.value);
                          setReqFeedback(null);
                        }}
                        placeholder="e.g. Updating leave / managing backup shifts"
                        className="min-h-[40px] w-full rounded-lg border border-slate-300 px-3 py-2 text-xs focus:border-emerald-600 focus:outline-none"
                      />
                    </div>
                    {reqFeedback && (
                      <div
                        className={`rounded-lg border px-3 py-2 text-xs font-medium ${
                          reqFeedback.type === 'ok'
                            ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                            : 'border-red-200 bg-red-50 text-red-700'
                        }`}
                      >
                        {reqFeedback.text}
                      </div>
                    )}
                    <button
                      type="submit"
                      disabled={busy}
                      className="min-h-[42px] w-full rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
                    >
                      {busy ? 'Submitting...' : `Send Edit Access Request (${teamName})`}
                    </button>
                  </form>

                  {requests.length > 0 && (
                    <div className="border-t border-slate-200 pt-3">
                      <h3 className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                        Recent Requests
                      </h3>
                      <div className="space-y-1.5 max-h-36 overflow-y-auto">
                        {requests.slice(0, 6).map((r) => (
                          <div
                            key={r.id}
                            className="flex items-center justify-between rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs"
                          >
                            <span className="font-semibold text-slate-800">{r.name}</span>
                            <span
                              className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                                r.status === 'approved'
                                  ? 'bg-emerald-100 text-emerald-800'
                                  : r.status === 'rejected'
                                  ? 'bg-red-100 text-red-800'
                                  : 'bg-amber-100 text-amber-800'
                              }`}
                            >
                              {r.status === 'pending' && <Clock className="h-3 w-3" />}
                              {r.status === 'approved' && <CheckCircle2 className="h-3 w-3" />}
                              {r.status === 'rejected' && <XCircle className="h-3 w-3" />}
                              {r.status === 'pending'
                                ? `Pending ${approverLabel} Approval`
                                : r.status === 'approved'
                                ? 'Approved'
                                : 'Declined'}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </>
          ) : (
            <div className="space-y-4">
              {/* Signed-in Session Banner */}
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2.5 text-xs text-emerald-950">
                <div>
                  <span className="font-bold">{currentAdmin.name}</span>{' '}
                  <span className="ml-1 rounded-full bg-emerald-700 px-2 py-0.5 text-[10px] font-semibold text-white">
                    {roleDisplay(currentAdmin.role)}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    onLogout();
                    onClose();
                  }}
                  className="min-h-[34px] rounded-md border border-emerald-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-50"
                >
                  Sign Out
                </button>
              </div>

              {/* Change Own Password (Admin + Approved Editors) */}
              <form
                onSubmit={handleOwnPasswordSubmit}
                className="space-y-2.5 rounded-lg border border-slate-200 bg-slate-50/70 p-3"
              >
                <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-800">
                  <KeyRound className="h-3.5 w-3.5 text-emerald-700" />
                  Change My Password ({currentAdmin.name})
                </div>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                  <input
                    name="current-password"
                    autoComplete="current-password"
                    aria-label="Current Rota Gen password"
                    type="password"
                    value={currPwd}
                    onChange={(e) => {
                      setCurrPwd(e.target.value);
                      setPwdFeedback(null);
                    }}
                    placeholder="Current password"
                    className="min-h-[38px] rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                  />
                  <input
                    name="new-password"
                    autoComplete="new-password"
                    aria-label="New Rota Gen password"
                    type="password"
                    value={nextPwd}
                    onChange={(e) => {
                      setNextPwd(e.target.value);
                      setPwdFeedback(null);
                    }}
                    placeholder="New password"
                    className="min-h-[38px] rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                  />
                  <input
                    name="new-password-confirmation"
                    autoComplete="new-password"
                    aria-label="Confirm new Rota Gen password"
                    type="password"
                    value={confirmPwd}
                    onChange={(e) => {
                      setConfirmPwd(e.target.value);
                      setPwdFeedback(null);
                    }}
                    placeholder="Confirm new"
                    className="min-h-[38px] rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                  />
                </div>
                {pwdFeedback && (
                  <p
                    className={`text-[11px] font-medium ${
                      pwdFeedback.type === 'ok' ? 'text-emerald-700' : 'text-red-600'
                    }`}
                  >
                    {pwdFeedback.text}
                  </p>
                )}
                <div className="flex justify-end">
                  <button
                    type="submit"
                    disabled={busy}
                    className="min-h-[36px] rounded-md bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
                  >
                    {busy ? 'Saving...' : 'Update My Password'}
                  </button>
                </div>
              </form>

              {isCrossTeamSession ? (
                <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2.5 text-xs text-amber-950">
                  You are signed into your own team, so <strong>{teamName}</strong> opens in{' '}
                  <strong>Read-Only</strong> mode. Switch back to your assigned team to edit, or
                  sign out to log into {teamName}.
                </div>
              ) : !isPrimaryAdmin ? (
                <div className="rounded-lg border border-sky-200 bg-sky-50 px-3 py-2.5 text-xs text-sky-900">
                  You can generate, publish, and edit <strong>{teamName}</strong> rotas and update
                  only your own password. Only <strong>{approverLabel}</strong> or{' '}
                  <strong>Super Admin</strong> can approve requests or manage editors for this team.
                </div>
              ) : (
                <>
                  {/* Pending Edit Access Requests (Sandeep Admin Only) */}
                  <div className="rounded-lg border border-slate-200 bg-white p-3 space-y-2">
                    <div className="flex items-center justify-between">
                      <h3 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-slate-700">
                        <UserCheck className="h-3.5 w-3.5 text-amber-600" />
                        Pending Access Requests ({pendingRequests.length})
                      </h3>
                    </div>
                    {pendingRequests.length === 0 ? (
                      <p className="text-[11px] text-slate-400">
                        No pending edit access requests.
                      </p>
                    ) : (
                      <div className="space-y-2 max-h-40 overflow-y-auto">
                        {pendingRequests.map((req) => (
                          <div
                            key={req.id}
                            className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-200 bg-amber-50/70 px-3 py-2 text-xs"
                          >
                            <div className="min-w-0 flex-1">
                              <div className="font-semibold text-slate-900">{req.name}</div>
                              {req.reason && (
                                <div className="text-[11px] text-slate-600">{req.reason}</div>
                              )}
                              <div className="text-[10px] text-slate-400">
                                Requested {new Date(req.requestedAt).toLocaleString()}
                              </div>
                            </div>
                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                disabled={busy}
                                onClick={async () => {
                                  setBusy(true);
                                  const err = await onApproveRequest(req.id);
                                  if (err) setAdminError(err);
                                  setBusy(false);
                                }}
                                className="min-h-[34px] rounded-md bg-emerald-700 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-emerald-800 disabled:opacity-50"
                              >
                                Approve
                              </button>
                              <button
                                type="button"
                                disabled={busy}
                                onClick={async () => {
                                  setBusy(true);
                                  const err = await onRejectRequest(req.id);
                                  if (err) setAdminError(err);
                                  setBusy(false);
                                }}
                                className="min-h-[34px] rounded-md border border-red-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-red-700 hover:bg-red-50 disabled:opacity-50"
                              >
                                Reject
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Authorized Editors List (Sandeep Admin Only) */}
                  <div>
                    <div className="mb-2 flex items-center justify-between">
                      <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-600">
                        Admin &amp; Approved Editors ({accessConfig.admins.length})
                      </h3>
                      {savedNotice && (
                        <span className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-700">
                          <Check className="h-3 w-3" /> {savedNotice}
                        </span>
                      )}
                    </div>
                    <div className="space-y-2 max-h-48 overflow-y-auto">
                      {accessConfig.admins.map((a) => {
                        const isProtected =
                          a.role === 'super_admin' ||
                          (a.role === 'admin' && !isSuperAdmin);
                        const isResetting = resetTargetId === a.id;
                        return (
                          <div
                            key={a.id}
                            className="space-y-1.5 rounded-lg border border-slate-200 bg-slate-50 p-2.5"
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="flex items-center gap-2">
                                <span className="text-xs font-semibold text-slate-800">
                                  {a.name}{a.inactive ? ' (inactive)' : ''}
                                </span>
                                <span
                                  className={`rounded-full px-1.5 py-0.5 text-[10px] font-semibold ${
                                    a.role === 'super_admin' || a.role === 'admin'
                                      ? 'bg-emerald-100 text-emerald-800'
                                      : 'bg-indigo-100 text-indigo-800'
                                  }`}
                                >
                                  {roleDisplay(a.role)}
                                </span>
                              </div>
                              <div className="flex items-center gap-1.5">
                                {!isProtected && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setResetTargetId(isResetting ? null : a.id);
                                      setResetPinValue('');
                                      setAdminError('');
                                    }}
                                    className="min-h-[30px] rounded border border-slate-300 bg-white px-2 py-0.5 text-[11px] font-medium text-slate-700 hover:bg-slate-100"
                                  >
                                    {isResetting ? 'Cancel' : a.inactive ? 'Reactivate with new password' : 'Reset Password'}
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() => handleRevoke(a.id, a.name)}
                                  disabled={isProtected || busy}
                                  className="min-h-[30px] min-w-[30px] flex items-center justify-center rounded text-slate-400 hover:bg-red-50 hover:text-red-600 disabled:opacity-25"
                                  title={
                                    isProtected
                                      ? 'Super Admin / Team Admin cannot be removed here'
                                      : 'Revoke edit access'
                                  }
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </button>
                              </div>
                            </div>
                            {isResetting && (
                              <div className="flex items-center gap-1.5 pt-1">
                                <input
                                  name="new-password"
                                  autoComplete="new-password"
                                  type="password"
                                  value={resetPinValue}
                                  onChange={(e) => setResetPinValue(e.target.value)}
                                  placeholder="New password (min 8 chars)"
                                  className="min-h-[32px] flex-1 rounded border border-slate-300 bg-white px-2 py-1 text-xs"
                                />
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => handleConfirmResetPin(a.id, a.name)}
                                  className="min-h-[32px] rounded bg-slate-900 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-slate-800"
                                >
                                  Save
                                </button>
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  {/* Direct Approve / Add Editor */}
                  <form
                    onSubmit={handleAddEditorDirect}
                    className="space-y-1.5 border-t border-slate-200 pt-3"
                  >
                    <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                      Grant Edit Access Directly (Syncs Across Devices)
                    </div>
                    <div className="space-y-2">
                      <select
                        aria-label="Select member to grant access"
                        value={selectedGrantKey}
                        onChange={(e) => {
                          setGrantMemberId(e.target.value);
                          setAdminError('');
                        }}
                        className="min-h-[38px] w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs focus:border-emerald-600 focus:outline-none"
                      >
                        {eligibleRequestMembers.map((m) => (
                          <option key={m.id} value={m.id}>
                            {m.name} ({m.location} · {m.role})
                          </option>
                        ))}
                        <option value="__manual__">Manual entry / Outside member...</option>
                      </select>
                      <div className="flex flex-wrap items-center gap-2">
                        {selectedGrantKey === '__manual__' && (
                          <input
                            type="text"
                            value={grantCustomName}
                            onChange={(e) => {
                              setGrantCustomName(e.target.value);
                              setAdminError('');
                            }}
                            placeholder="Outside / manual name"
                            className="min-h-[38px] flex-1 rounded border border-slate-300 px-2.5 py-1.5 text-xs focus:border-emerald-600 focus:outline-none"
                          />
                        )}
                        <input
                          name="new-password"
                          autoComplete="new-password"
                          type="password"
                          value={newPin}
                          onChange={(e) => {
                            setNewPin(e.target.value);
                            setAdminError('');
                          }}
                          placeholder="Password (min 8 chars)"
                          className={`min-h-[38px] rounded border border-slate-300 px-2.5 py-1.5 text-xs font-mono focus:border-emerald-600 focus:outline-none ${
                            selectedGrantKey === '__manual__' ? 'w-36' : 'flex-1'
                          }`}
                        />
                        <button
                          type="submit"
                          disabled={busy}
                          className="min-h-[38px] inline-flex items-center gap-1 rounded bg-emerald-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-800 disabled:opacity-50"
                        >
                          <UserPlus className="h-3.5 w-3.5" />
                          Grant
                        </button>
                      </div>
                    </div>
                    {adminError && (
                      <p className="text-[11px] font-medium text-red-600">{adminError}</p>
                    )}
                  </form>
                </>
              )}

              <div className="flex justify-end pt-1">
                <button
                  type="button"
                  onClick={onClose}
                  className="min-h-[40px] rounded-lg bg-slate-900 px-4 py-1.5 text-xs font-semibold text-white hover:bg-slate-800"
                >
                  Done
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
