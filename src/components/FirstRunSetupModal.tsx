import { useState } from 'react';
import { ShieldCheck, Eye } from 'lucide-react';
import type { ClinicSettings, StaffUser } from '../types/clinic.ts';
import { generateId, generateRandomSalt, isCleanProductionBuild } from '../lib/db.ts';
import { hashPinSync } from '../lib/permissions.ts';

interface FirstRunSetupModalProps {
  initialSettings: ClinicSettings;
  onComplete: (payload: {
    clinicPatch: Partial<ClinicSettings>;
    adminUser: StaffUser;
  }) => void;
  onLoadDemo?: () => void;
}

export function FirstRunSetupModal({
  initialSettings,
  onComplete,
  onLoadDemo,
}: FirstRunSetupModalProps) {
  const [clinicName, setClinicName] = useState(initialSettings.clinicName || 'My Eye Clinic');
  const [phone, setPhone] = useState(initialSettings.phone || '');
  const [email, setEmail] = useState(initialSettings.email || '');
  const [currencySymbol, setCurrencySymbol] = useState(initialSettings.currencySymbol || '₦');
  const [fullName, setFullName] = useState('');
  const [username, setUsername] = useState('admin');
  const [pin, setPin] = useState('');
  const [confirmPin, setConfirmPin] = useState('');
  const [error, setError] = useState('');

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanClinic = clinicName.trim();
    const cleanName = fullName.trim();
    const cleanUsername = username.trim().toLowerCase().replace(/[^a-z0-9._-]/g, '');
    const cleanPin = pin.trim();

    if (!cleanClinic) {
      setError('Enter your clinic name.');
      return;
    }
    if (!cleanName) {
      setError('Enter the administrator’s full name.');
      return;
    }
    if (cleanUsername.length < 3) {
      setError('Username must be at least 3 letters or numbers.');
      return;
    }
    if (cleanPin.length < 4 || !/^\d+$/.test(cleanPin)) {
      setError('Admin PIN must be at least 4 digits.');
      return;
    }
    if (cleanPin !== confirmPin.trim()) {
      setError('PINs do not match.');
      return;
    }

    const salt = generateRandomSalt();
    const adminUser: StaffUser = {
      id: generateId('usr'),
      username: cleanUsername,
      fullName: cleanName,
      role: 'admin',
      title: 'Clinic Administrator',
      salt,
      pinHash: hashPinSync(cleanPin, salt),
      active: true,
      lastLoginAt: new Date().toISOString(),
      createdAt: new Date().toISOString(),
    };

    onComplete({
      clinicPatch: {
        clinicName: cleanClinic,
        phone: phone.trim(),
        email: email.trim(),
        currencySymbol: currencySymbol.trim() || '₦',
        updatedAt: new Date().toISOString(),
      },
      adminUser,
    });
  };

  const inputClass =
    'w-full px-3 py-2 text-[13px] bg-white border border-[#D4DCE2] rounded-md text-[#121C24] placeholder:text-[#8A99A6] focus-brand transition-colors';
  const labelClass = 'block text-[12px] font-medium text-[#3B4B57] mb-1';
  const strictProdBuild = isCleanProductionBuild();

  return (
    <div className="min-h-screen bg-[#F6F8F9] flex items-center justify-center p-4">
      <form
        onSubmit={handleSubmit}
        className="w-full max-w-lg bg-white border border-[#E3E8EC] rounded-lg p-7 shadow-sm space-y-5"
      >
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-md bg-brand text-white flex items-center justify-center shrink-0">
            <Eye className="w-5 h-5" />
          </div>
          <div>
            <h1 className="text-[18px] font-semibold text-[#121C24]">
              Welcome — Clean Clinic Setup
            </h1>
            <p className="text-[13px] text-[#556572] mt-0.5 leading-relaxed">
              This installation starts with empty patient, billing, and stock records. Create your clinic profile and first Admin account to begin.
            </p>
          </div>
        </div>

        <div className="space-y-4 pt-2 border-t border-[#EEF2F5]">
          <div className="text-[12px] font-semibold text-[#3B4B57] uppercase tracking-wider">
            1. Clinic Details
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="sm:col-span-2">
              <label className={labelClass} htmlFor="setup-clinic-name">Clinic Name *</label>
              <input
                id="setup-clinic-name"
                type="text"
                required
                className={inputClass}
                value={clinicName}
                onChange={(e) => setClinicName(e.target.value)}
                placeholder="e.g. Horizon Eye Clinic"
              />
            </div>
            <div>
              <label className={labelClass} htmlFor="setup-currency">Currency</label>
              <input
                id="setup-currency"
                type="text"
                className={`${inputClass} font-mono`}
                value={currencySymbol}
                onChange={(e) => setCurrencySymbol(e.target.value)}
                placeholder="₦"
              />
            </div>
            <div>
              <label className={labelClass} htmlFor="setup-phone">Phone</label>
              <input
                id="setup-phone"
                type="tel"
                className={inputClass}
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="+234 803 ..."
              />
            </div>
            <div className="sm:col-span-2">
              <label className={labelClass} htmlFor="setup-email">Clinic Email</label>
              <input
                id="setup-email"
                type="email"
                className={inputClass}
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="frontdesk@yourclinic.com"
              />
            </div>
          </div>
        </div>

        <div className="space-y-4 pt-3 border-t border-[#EEF2F5]">
          <div className="text-[12px] font-semibold text-[#3B4B57] uppercase tracking-wider inline-flex items-center gap-1.5">
            <ShieldCheck className="w-3.5 h-3.5 text-brand" />
            2. Create Admin Account
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className={labelClass} htmlFor="setup-admin-name">Full Name *</label>
              <input
                id="setup-admin-name"
                type="text"
                required
                autoFocus
                className={inputClass}
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                placeholder="e.g. Dr. Adaeze Okonkwo"
              />
            </div>
            <div>
              <label className={labelClass} htmlFor="setup-admin-user">Username *</label>
              <input
                id="setup-admin-user"
                type="text"
                required
                className={`${inputClass} font-mono`}
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="admin"
              />
            </div>
            <div>
              <label className={labelClass} htmlFor="setup-admin-pin">Admin PIN (4+ digits) *</label>
              <input
                id="setup-admin-pin"
                type="password"
                inputMode="numeric"
                required
                className={`${inputClass} font-mono tracking-[0.2em]`}
                value={pin}
                onChange={(e) => {
                  setPin(e.target.value.replace(/\D/g, ''));
                  setError('');
                }}
                placeholder="••••"
              />
            </div>
            <div>
              <label className={labelClass} htmlFor="setup-admin-pin2">Confirm PIN *</label>
              <input
                id="setup-admin-pin2"
                type="password"
                inputMode="numeric"
                required
                className={`${inputClass} font-mono tracking-[0.2em]`}
                value={confirmPin}
                onChange={(e) => {
                  setConfirmPin(e.target.value.replace(/\D/g, ''));
                  setError('');
                }}
                placeholder="••••"
              />
            </div>
          </div>
        </div>

        {error && (
          <p className="text-[12px] text-[#B91C1C] bg-[#FEF2F2] border border-[#FECACA] rounded-md px-3 py-2">
            {error}
          </p>
        )}

        <div className="pt-2 space-y-3">
          <button
            type="submit"
            className="w-full py-2.5 px-4 text-[13px] font-semibold text-white bg-brand rounded-md cursor-pointer"
          >
            Complete Setup &amp; Open Clinic
          </button>

          {!strictProdBuild && onLoadDemo && (
            <div className="text-center">
              <button
                type="button"
                onClick={onLoadDemo}
                className="text-[12px] text-[#6B7A87] hover:text-[#121C24] hover:underline cursor-pointer"
              >
                Load sample demo clinic data instead
              </button>
            </div>
          )}
        </div>
      </form>
    </div>
  );
}
