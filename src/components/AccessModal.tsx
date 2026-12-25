import React, { useState } from 'react';
import { KeyRound, Lock, ShieldCheck, UserPlus, Trash2, X, Check, Eye, EyeOff } from 'lucide-react';
import { AccessConfig, AdminUser } from '../types';

interface AccessModalProps {
  isOpen: boolean;
  onClose: () => void;
  accessConfig: AccessConfig;
  currentAdmin: AdminUser | null;
  onLoginSuccess: (admin: AdminUser) => void;
  onLogout: () => void;
  onUpdateAccessConfig: (next: AccessConfig) => void;
}

export const AccessModal: React.FC<AccessModalProps> = ({
  isOpen,
  onClose,
  accessConfig,
  currentAdmin,
  onLoginSuccess,
  onLogout,
  onUpdateAccessConfig,
}) => {
  const [selectedAdminId, setSelectedAdminId] = useState<string>(
    accessConfig.admins[0]?.id ?? ''
  );
  const [pinInput, setPinInput] = useState('');
  const [error, setError] = useState('');

  // Admin editor settings state
  const [newName, setNewName] = useState('');
  const [newPin, setNewPin] = useState('');
  const [savedNotice, setSavedNotice] = useState('');
  const [adminError, setAdminError] = useState('');
  const [showPins, setShowPins] = useState(false);

  if (!isOpen) return null;

  const handleLogin = (e: React.FormEvent) => {
    e.preventDefault();
    const target = accessConfig.admins.find(
      (a) => a.id === (selectedAdminId || accessConfig.admins[0]?.id)
    );
    if (!target) {
      setError('No authorized admin configured.');
      return;
    }
    if (pinInput.trim() === target.pin) {
      setError('');
      setPinInput('');
      onLoginSuccess(target);
      onClose();
    } else {
      setError('Incorrect PIN. Please try again.');
    }
  };

  const handleAddAdmin = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedName = newName.trim();
    const trimmedPin = newPin.trim();
    if (!trimmedName || !trimmedPin) {
      setAdminError('Please enter both editor name and PIN.');
      return;
    }
    if (
      accessConfig.admins.some(
        (a) => a.name.toLowerCase() === trimmedName.toLowerCase()
      )
    ) {
      setAdminError('An editor with that name already exists.');
      return;
    }
    const nextAdmin: AdminUser = {
      id: `admin-${Date.now()}`,
      name: trimmedName,
      pin: trimmedPin,
    };
    onUpdateAccessConfig({ admins: [...accessConfig.admins, nextAdmin] });
    setNewName('');
    setNewPin('');
    setAdminError('');
    setSavedNotice(`Added ${nextAdmin.name}.`);
    setTimeout(() => setSavedNotice(''), 2500);
  };

  const handleUpdatePin = (id: string, pin: string) => {
    onUpdateAccessConfig({
      admins: accessConfig.admins.map((a) => (a.id === id ? { ...a, pin } : a)),
    });
    setSavedNotice('PIN updated.');
    setTimeout(() => setSavedNotice(''), 2000);
  };

  const handleUpdateName = (id: string, name: string) => {
    onUpdateAccessConfig({
      admins: accessConfig.admins.map((a) => (a.id === id ? { ...a, name } : a)),
    });
  };

  const handleDeleteAdmin = (id: string) => {
    if (accessConfig.admins.length <= 1 || currentAdmin?.id === id) return;
    onUpdateAccessConfig({
      admins: accessConfig.admins.filter((a) => a.id !== id),
    });
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-[1px]">
      <div className="w-full max-w-md overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-200 bg-slate-50 px-5 py-3.5">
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
                {currentAdmin ? 'Admin Access Settings' : 'Editor Unlock (Admin Mode)'}
              </h2>
              <p className="text-[11px] text-slate-500">
                Only authorized editors can edit or view audit details
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-md p-1 text-slate-400 hover:bg-slate-200/60 hover:text-slate-800"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="p-5">
          {!currentAdmin ? (
            <form onSubmit={handleLogin} className="space-y-4">
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700">
                  Authorized Editor
                </label>
                <select
                  value={selectedAdminId || accessConfig.admins[0]?.id || ''}
                  onChange={(e) => {
                    setSelectedAdminId(e.target.value);
                    setError('');
                  }}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm focus:border-emerald-600 focus:outline-none focus:ring-1 focus:ring-emerald-600"
                >
                  {accessConfig.admins.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700">
                  Access PIN
                </label>
                <div className="relative">
                  <KeyRound className="absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
                  <input
                    type="password"
                    value={pinInput}
                    onChange={(e) => {
                      setPinInput(e.target.value);
                      setError('');
                    }}
                    placeholder="Enter Editor PIN"
                    className="w-full rounded-lg border border-slate-300 py-2 pl-9 pr-3 text-sm focus:border-emerald-600 focus:outline-none focus:ring-1 focus:ring-emerald-600"
                    autoFocus
                  />
                </div>
                {error && <p className="mt-1.5 text-xs font-medium text-red-600">{error}</p>}
              </div>
              <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-[11px] text-slate-500">
                <strong>Note:</strong> Client-side privacy gate for local browser use. Contact the
                Lead if you do not have an Editor PIN.
              </div>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  Stay in Viewer Mode
                </button>
                <button
                  type="submit"
                  className="rounded-lg bg-emerald-700 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-800"
                >
                  Unlock Editor Mode
                </button>
              </div>
            </form>
          ) : (
            <div className="space-y-4">
              <div className="flex items-center justify-between rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-900">
                <span>
                  Signed in as <strong>{currentAdmin.name}</strong> (Full Access)
                </span>
                <button
                  type="button"
                  onClick={() => {
                    onLogout();
                    onClose();
                  }}
                  className="rounded bg-white px-2 py-1 text-[11px] font-semibold text-slate-700 border border-emerald-200 hover:bg-slate-50"
                >
                  Switch to Viewer
                </button>
              </div>

              <div>
                <div className="mb-2 flex items-center justify-between">
                  <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-600">
                    Authorized Editors ({accessConfig.admins.length})
                  </h3>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setShowPins((s) => !s)}
                      className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-500 hover:text-slate-800"
                    >
                      {showPins ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                      {showPins ? 'Hide PINs' : 'Show PINs'}
                    </button>
                    {savedNotice && (
                      <span className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-700">
                        <Check className="h-3 w-3" /> {savedNotice}
                      </span>
                    )}
                  </div>
                </div>
                <div className="space-y-2">
                  {accessConfig.admins.map((a) => (
                    <div
                      key={a.id}
                      className="flex items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 p-2"
                    >
                      <input
                        type="text"
                        value={a.name}
                        onChange={(e) => handleUpdateName(a.id, e.target.value)}
                        className="flex-1 rounded border border-slate-300 bg-white px-2 py-1 text-xs font-medium"
                        placeholder="Name"
                      />
                      <input
                        type={showPins ? 'text' : 'password'}
                        value={a.pin}
                        onChange={(e) => handleUpdatePin(a.id, e.target.value)}
                        className="w-24 rounded border border-slate-300 bg-white px-2 py-1 text-xs font-mono"
                        placeholder="PIN"
                        title="Editor PIN"
                      />
                      <button
                        type="button"
                        onClick={() => handleDeleteAdmin(a.id)}
                        disabled={accessConfig.admins.length <= 1 || currentAdmin?.id === a.id}
                        className="rounded p-1 text-slate-400 hover:bg-red-50 hover:text-red-600 disabled:opacity-30"
                        title={
                          currentAdmin?.id === a.id
                            ? 'Cannot remove signed-in editor'
                            : 'Remove editor'
                        }
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              </div>

              <form
                onSubmit={handleAddAdmin}
                className="space-y-1.5 border-t border-slate-200 pt-3"
              >
                <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                  Add New Editor
                </div>
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    value={newName}
                    onChange={(e) => {
                      setNewName(e.target.value);
                      setAdminError('');
                    }}
                    placeholder="New editor name"
                    className="flex-1 rounded border border-slate-300 px-2 py-1.5 text-xs focus:border-emerald-600 focus:outline-none"
                  />
                  <input
                    type="text"
                    value={newPin}
                    onChange={(e) => {
                      setNewPin(e.target.value);
                      setAdminError('');
                    }}
                    placeholder="PIN"
                    className="w-24 rounded border border-slate-300 px-2 py-1.5 text-xs font-mono focus:border-emerald-600 focus:outline-none"
                  />
                  <button
                    type="submit"
                    className="inline-flex items-center gap-1 rounded bg-emerald-700 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-emerald-800"
                  >
                    <UserPlus className="h-3.5 w-3.5" />
                    Add
                  </button>
                </div>
                {adminError && (
                  <p className="text-[11px] font-medium text-red-600">{adminError}</p>
                )}
              </form>

              <div className="flex justify-end pt-1">
                <button
                  type="button"
                  onClick={onClose}
                  className="rounded-lg bg-slate-900 px-4 py-1.5 text-xs font-semibold text-white hover:bg-slate-800"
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
