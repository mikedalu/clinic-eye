import { useState } from 'react';
import { X, Lock } from 'lucide-react';
import type { StaffUser } from '../types/clinic.ts';
import { ROLE_LABELS, verifyPin } from '../lib/permissions.ts';

interface StaffLoginModalProps {
  open: boolean;
  users: StaffUser[];
  currentUser: StaffUser;
  isProduction?: boolean;
  onClose: () => void;
  onSwitchUser: (user: StaffUser) => void;
}

export function StaffLoginModal({
  open,
  users,
  currentUser,
  isProduction = false,
  onClose,
  onSwitchUser,
}: StaffLoginModalProps) {
  const activeUsers = users.filter((u) => u.active);
  const [selectedUsername, setSelectedUsername] = useState(currentUser.username);
  const [pin, setPin] = useState('');
  const [error, setError] = useState('');

  if (!open) return null;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const user = activeUsers.find(
      (u) => u.username.toLowerCase() === selectedUsername.trim().toLowerCase()
    );
    if (!user) {
      setError('Select an active staff account.');
      return;
    }
    if (!verifyPin(pin.trim(), user.salt, user.pinHash)) {
      setError('Incorrect PIN for this account.');
      return;
    }
    setError('');
    setPin('');
    onSwitchUser(user);
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#0F172A]/45 p-4 no-print"
      onClick={onClose}
    >
      <form
        onSubmit={handleSubmit}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md bg-white border border-[#D8E0E6] rounded-lg p-6 shadow-xl space-y-5"
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-md bg-brand-soft text-brand flex items-center justify-center shrink-0">
              <Lock className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-[16px] font-semibold text-[#121C24]">Switch Staff Account</h3>
              <p className="text-[12px] text-[#556572]">
                Sign in with your role PIN to apply permissions
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="p-1 text-[#6B7A87] hover:text-[#121C24] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="space-y-1.5">
          <div className="text-[12px] font-medium text-[#3B4B57]">Staff Member</div>
          <div className="divide-y divide-[#EEF2F5] border border-[#DCE3E8] rounded-md overflow-hidden">
            {activeUsers.map((u) => {
              const selected = u.username === selectedUsername;
              return (
                <button
                  key={u.id}
                  type="button"
                  onClick={() => {
                    setSelectedUsername(u.username);
                    setError('');
                  }}
                  className={`w-full text-left px-3.5 py-2.5 flex items-center justify-between gap-3 transition-colors cursor-pointer ${
                    selected ? 'bg-brand-soft' : 'bg-white hover:bg-[#FAFBFB]'
                  }`}
                >
                  <div className="min-w-0">
                    <div className={`text-[13px] font-medium truncate ${selected ? 'text-brand' : 'text-[#121C24]'}`}>
                      {u.fullName}
                    </div>
                    <div className="text-[11px] text-[#6B7A87] font-mono">
                      @{u.username} · {u.title}
                    </div>
                  </div>
                  <span className="text-[12px] font-medium text-[#4B5A66] shrink-0">
                    {ROLE_LABELS[u.role]}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        <div>
          <label htmlFor="staff-pin" className="block text-[12px] font-medium text-[#3B4B57] mb-1">
            Staff PIN
          </label>
          <input
            id="staff-pin"
            type="password"
            inputMode="numeric"
            autoFocus
            placeholder="Enter PIN (e.g. 1234)"
            value={pin}
            onChange={(e) => {
              setPin(e.target.value);
              setError('');
            }}
            className="w-full px-3 py-2 text-[14px] font-mono tracking-[0.2em] bg-white border border-[#D4DCE2] rounded-md focus-brand"
          />
          {error && <p className="mt-1.5 text-[12px] text-[#B91C1C]">{error}</p>}
          {!isProduction && (
            <p className="mt-2 text-[11px] text-[#6B7A87]">
              Demo PINs — Admin: <span className="font-mono text-[#3B4B57]">1234</span> · Doctor:{' '}
              <span className="font-mono text-[#3B4B57]">2222</span> · Front Desk &amp; Cashier:{' '}
              <span className="font-mono text-[#3B4B57]">3333</span>
            </p>
          )}
        </div>

        <div className="flex items-center justify-end gap-2 pt-1">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-[13px] font-medium bg-white border border-[#D4DCE2] rounded-md cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="submit"
            className="px-4 py-2 text-[13px] font-medium text-white bg-brand rounded-md cursor-pointer"
          >
            Sign In
          </button>
        </div>
      </form>
    </div>
  );
}
