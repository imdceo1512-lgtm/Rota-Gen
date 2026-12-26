import React, { useMemo, useState } from 'react';
import {
  Check,
  CheckCircle2,
  Clock,
  Eye,
  EyeOff,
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
  roster: TeamMember[];
  accessConfig: AccessConfig;
  currentAdmin: AdminUser | null;
  onLoginSuccess: (admin: AdminUser) => void;
  onLogout: () => void;
  onUpdateAccessConfig: (next: AccessConfig) => void;
  onSubmitAccessRequest: (req: Omit<EditAccessRequest, 'id' | 'status' | 'requestedAt'>) => void;
  onApproveRequest: (requestId: string) => void;
  onRejectRequest: (requestId: string) => void;
  onChangeOwnPassword: (adminId: string, currentPin: string, nextPin: string) => string | null;
}

export const AccessModal: React.FC<AccessModalProps> = ({
  isOpen,
  onClose,
  roster,
  accessConfig,
  currentAdmin,
  onLoginSuccess,
  onLogout,
  onUpdateAccessConfig,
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
  const [error, setError] = useState('');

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

  // Primary Admin (Sandeep) add/manage editors state
  const [newName, setNewName] = useState('');
  const [newPin, setNewPin] = useState('');
  const [savedNotice, setSavedNotice] = useState('');
  const [adminError, setAdminError] = useState('');
  const [showPins, setShowPins] = useState(false);

  if (!isOpen) return null;

  const isPrimaryAdmin = currentAdmin?.role === 'admin' || currentAdmin?.name.trim().toLowerCase() === 'sandeep';
  const requests = accessConfig.requests ?? [];
  const pendingRequests = requests.filter((r) => r.status === 'pending');

  const handleLogin = (e: React.FormEvent) => {
    e.preventDefault();
    const target = accessConfig.admins.find(
      (a) => a.id === (selectedAdminId || accessConfig.admins[0]?.id)
    );
    if (!target) {
      setError('No authorized editor configured.');
      return;
    }
    if (pinInput.trim() === target.pin) {
      setError('');
      setPinInput('');
      onLoginSuccess(target);
      onClose();
    } else {
      setError('Incorrect password / PIN. Please try again.');
    }
  };

  const handleRequestSubmit = (e: React.FormEvent) => {
    e.preventDefault();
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
    if (
      pendingRequests.some((r) => r.name.trim().toLowerCase() === finalName.toLowerCase())
    ) {
      setReqFeedback({
        type: 'err',
        text: `An access request for ${finalName} is already pending Sandeep's approval.`,
      });
      return;
    }
    if (reqPin.trim().length < 4) {
      setReqFeedback({ type: 'err', text: 'Choose a password / PIN of at least 4 characters.' });
      return;
    }

    onSubmitAccessRequest({
      memberId: reqMemberId !== '__custom__' ? pickedMember?.id : undefined,
      name: finalName,
      desiredPin: reqPin.trim(),
      reason: reqReason.trim() || undefined,
    });
    setReqPin('');
    setReqReason('');
    setReqCustomName('');
    setReqFeedback({
      type: 'ok',
      text: `Request submitted for ${finalName}. You can log in once Sandeep approves it.`,
    });
  };

  const handleOwnPasswordSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentAdmin) return;
    if (nextPwd.trim().length < 4) {
      setPwdFeedback({ type: 'err', text: 'New password must be at least 4 characters.' });
      return;
    }
    if (nextPwd.trim() !== confirmPwd.trim()) {
      setPwdFeedback({ type: 'err', text: 'New password and confirmation do not match.' });
      return;
    }
    const err = onChangeOwnPassword(currentAdmin.id, currPwd.trim(), nextPwd.trim());
    if (err) {
      setPwdFeedback({ type: 'err', text: err });
      return;
    }
    setCurrPwd('');
    setNextPwd('');
    setConfirmPwd('');
    setPwdFeedback({ type: 'ok', text: 'Your password was updated.' });
    setTimeout(() => setPwdFeedback(null), 3000);
  };

  const handleAddEditorDirect = (e: React.FormEvent) => {
    e.preventDefault();
    if (!isPrimaryAdmin) return;
    const trimmedName = newName.trim();
    const trimmedPin = newPin.trim();
    if (!trimmedName || trimmedPin.length < 4) {
      setAdminError('Enter editor name and password (min 4 chars).');
      return;
    }
    if (
      accessConfig.admins.some((a) => a.name.toLowerCase() === trimmedName.toLowerCase())
    ) {
      setAdminError('An editor with that name already exists.');
      return;
    }
    const matchedRoster = roster.find(
      (m) => m.name.trim().toLowerCase() === trimmedName.toLowerCase()
    );
    const nextEditor: AdminUser = {
      id: `editor-${Date.now()}`,
      name: trimmedName,
      pin: trimmedPin,
      role: 'editor',
      memberId: matchedRoster?.id,
      approvedBy: currentAdmin?.name ?? 'Sandeep',
      approvedAt: new Date().toISOString(),
    };
    onUpdateAccessConfig({
      ...accessConfig,
      admins: [...accessConfig.admins, nextEditor],
    });
    setNewName('');
    setNewPin('');
    setAdminError('');
    setSavedNotice(`Approved ${nextEditor.name} as editor.`);
    setTimeout(() => setSavedNotice(''), 2500);
  };

  const handleUpdateEditorPin = (id: string, pin: string) => {
    if (!isPrimaryAdmin) return;
    onUpdateAccessConfig({
      ...accessConfig,
      admins: accessConfig.admins.map((a) => (a.id === id ? { ...a, pin } : a)),
    });
    setSavedNotice('Updated.');
    setTimeout(() => setSavedNotice(''), 2000);
  };

  const handleRevokeEditor = (id: string) => {
    if (!isPrimaryAdmin || currentAdmin?.id === id) return;
    const target = accessConfig.admins.find((a) => a.id === id);
    if (!target || target.role === 'admin') return;
    onUpdateAccessConfig({
      ...accessConfig,
      admins: accessConfig.admins.filter((a) => a.id !== id),
    });
    setSavedNotice(`Revoked edit access for ${target.name}.`);
    setTimeout(() => setSavedNotice(''), 2500);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/55 p-0 sm:p-4 backdrop-blur-[1px]">
      <div className="flex max-h-[92vh] w-full max-w-lg flex-col overflow-hidden rounded-t-2xl sm:rounded-xl border border-slate-200 bg-white shadow-2xl">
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
              <h2 className="text-sm font-semibold text-slate-900">
                {!currentAdmin
                  ? 'Editor Login & Access Request'
                  : isPrimaryAdmin
                  ? 'Admin Access Management (Sandeep)'
                  : `Editor Settings · ${currentAdmin.name}`}
              </h2>
              <p className="text-[11px] text-slate-500">
                {!currentAdmin
                  ? 'Sandeep has admin access; team members can request edit approval'
                  : isPrimaryAdmin
                  ? 'Approve editor requests, manage passwords & edit all rotas'
                  : 'Authorized to edit rotas and update your own password'}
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
                    setError('');
                  }}
                  className={`min-h-[38px] rounded-md font-semibold transition ${
                    guestTab === 'login'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Login ({accessConfig.admins.length})
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setGuestTab('request');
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
                <form onSubmit={handleLogin} className="space-y-4">
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-slate-700">
                      Select User
                    </label>
                    <select
                      value={selectedAdminId || accessConfig.admins[0]?.id || ''}
                      onChange={(e) => {
                        setSelectedAdminId(e.target.value);
                        setError('');
                      }}
                      className="min-h-[42px] w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm focus:border-emerald-600 focus:outline-none focus:ring-1 focus:ring-emerald-600"
                    >
                      {accessConfig.admins.map((a) => (
                        <option key={a.id} value={a.id}>
                          {a.name} ({a.role === 'admin' ? 'Admin' : 'Approved Editor'})
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-slate-700">
                      Password / PIN
                    </label>
                    <div className="relative">
                      <KeyRound className="absolute left-3 top-3 h-4 w-4 text-slate-400" />
                      <input
                        type="password"
                        value={pinInput}
                        onChange={(e) => {
                          setPinInput(e.target.value);
                          setError('');
                        }}
                        placeholder="Enter password / PIN"
                        className="min-h-[42px] w-full rounded-lg border border-slate-300 py-2 pl-9 pr-3 text-sm focus:border-emerald-600 focus:outline-none focus:ring-1 focus:ring-emerald-600"
                        autoFocus
                      />
                    </div>
                    {error && <p className="mt-1.5 text-xs font-medium text-red-600">{error}</p>}
                  </div>
                  <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-[11px] text-slate-600">
                    Need edit access? Switch to the <strong>Request Edit Access</strong> tab above.
                    Sandeep (Admin) can approve your request.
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
                      className="min-h-[42px] rounded-lg bg-emerald-700 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-800"
                    >
                      Sign In
                    </button>
                  </div>
                </form>
              ) : (
                <div className="space-y-4">
                  <form onSubmit={handleRequestSubmit} className="space-y-3">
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
                      <label className="mb-1 block text-xs font-semibold text-slate-700">
                        Desired Password / PIN (min 4 chars)
                      </label>
                      <input
                        type="password"
                        value={reqPin}
                        onChange={(e) => {
                          setReqPin(e.target.value);
                          setReqFeedback(null);
                        }}
                        placeholder="Create your login password"
                        className="min-h-[42px] w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-emerald-600 focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-semibold text-slate-700">
                        Reason (optional)
                      </label>
                      <input
                        type="text"
                        value={reqReason}
                        onChange={(e) => setReqReason(e.target.value)}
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
                      className="min-h-[42px] w-full rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800"
                    >
                      Send Edit Access Request to Sandeep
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
                                ? 'Pending Sandeep Approval'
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
                    {isPrimaryAdmin ? 'Admin' : 'Approved Editor'}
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
                    className="min-h-[36px] rounded-md bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800"
                  >
                    Update My Password
                  </button>
                </div>
              </form>

              {!isPrimaryAdmin ? (
                <div className="rounded-lg border border-sky-200 bg-sky-50 px-3 py-2.5 text-xs text-sky-900">
                  You can generate, publish, and edit rotas as normal, and update only your own
                  password. Only <strong>Sandeep (Admin)</strong> can approve requests or manage
                  other editors.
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
                                onClick={() => onApproveRequest(req.id)}
                                className="min-h-[34px] rounded-md bg-emerald-700 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-emerald-800"
                              >
                                Approve
                              </button>
                              <button
                                type="button"
                                onClick={() => onRejectRequest(req.id)}
                                className="min-h-[34px] rounded-md border border-red-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-red-700 hover:bg-red-50"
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
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => setShowPins((s) => !s)}
                          className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-500 hover:text-slate-800"
                        >
                          {showPins ? (
                            <EyeOff className="h-3.5 w-3.5" />
                          ) : (
                            <Eye className="h-3.5 w-3.5" />
                          )}
                          {showPins ? 'Hide' : 'Show'}
                        </button>
                        {savedNotice && (
                          <span className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-700">
                            <Check className="h-3 w-3" /> {savedNotice}
                          </span>
                        )}
                      </div>
                    </div>
                    <div className="space-y-2 max-h-44 overflow-y-auto">
                      {accessConfig.admins.map((a) => {
                        const isSelfAdmin = a.role === 'admin';
                        return (
                          <div
                            key={a.id}
                            className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50 p-2"
                          >
                            <div className="flex items-center gap-2">
                              <span className="text-xs font-semibold text-slate-800">
                                {a.name}
                              </span>
                              <span
                                className={`rounded-full px-1.5 py-0.5 text-[10px] font-semibold ${
                                  isSelfAdmin
                                    ? 'bg-emerald-100 text-emerald-800'
                                    : 'bg-indigo-100 text-indigo-800'
                                }`}
                              >
                                {isSelfAdmin ? 'Admin' : 'Editor'}
                              </span>
                            </div>
                            <div className="flex items-center gap-1.5">
                              <input
                                type={showPins ? 'text' : 'password'}
                                value={a.pin}
                                onChange={(e) => handleUpdateEditorPin(a.id, e.target.value)}
                                className="min-h-[34px] w-24 rounded border border-slate-300 bg-white px-2 py-1 text-xs font-mono"
                                placeholder="Password"
                                title="Password / PIN"
                              />
                              <button
                                type="button"
                                onClick={() => handleRevokeEditor(a.id)}
                                disabled={isSelfAdmin}
                                className="min-h-[34px] min-w-[34px] flex items-center justify-center rounded text-slate-400 hover:bg-red-50 hover:text-red-600 disabled:opacity-25"
                                title={isSelfAdmin ? 'Primary admin cannot be removed' : 'Revoke edit access'}
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </div>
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
                      Grant Edit Access Directly
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <input
                        type="text"
                        value={newName}
                        onChange={(e) => {
                          setNewName(e.target.value);
                          setAdminError('');
                        }}
                        placeholder="Member name"
                        className="min-h-[38px] flex-1 rounded border border-slate-300 px-2.5 py-1.5 text-xs focus:border-emerald-600 focus:outline-none"
                      />
                      <input
                        type="text"
                        value={newPin}
                        onChange={(e) => {
                          setNewPin(e.target.value);
                          setAdminError('');
                        }}
                        placeholder="Password"
                        className="min-h-[38px] w-28 rounded border border-slate-300 px-2.5 py-1.5 text-xs font-mono focus:border-emerald-600 focus:outline-none"
                      />
                      <button
                        type="submit"
                        className="min-h-[38px] inline-flex items-center gap-1 rounded bg-emerald-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-800"
                      >
                        <UserPlus className="h-3.5 w-3.5" />
                        Grant
                      </button>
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
