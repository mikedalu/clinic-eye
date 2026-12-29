import { useState } from 'react';
import {
  Copy,
  RefreshCw,
  Plus,
  Trash2,
  Edit3,
  X,
  Server,
  Monitor,
  Laptop,
  Check,
  ShieldCheck,
  Lock,
  Unlock,
  Radar,
  AlertTriangle,
} from 'lucide-react';
import type { ClinicDatabase, LanConfig, NetworkMode, StaffUser, UserRole } from '../types/clinic.ts';
import { PERMISSION_MATRIX_ROWS, ROLE_LABELS, hashPinSync } from '../lib/permissions.ts';
import {
  discoverLanHosts,
  generateId,
  isTauriRuntime,
  releaseLanHostServer,
  startLanHostServer,
  type DiscoveredHostInfo,
} from '../lib/db.ts';
import { ConfirmDialog } from './ConfirmDialog.tsx';

interface StaffNetworkSettingsProps {
  db: ClinicDatabase;
  currentUser: StaffUser;
  onUpdateLan: (patch: Partial<LanConfig>) => void;
  onSaveUser: (user: StaffUser, isNew: boolean) => void;
  onDeleteUser: (userId: string) => void;
  onToast: (message: string, tone?: 'success' | 'error' | 'info') => void;
}

export function StaffNetworkSettings({
  db,
  currentUser,
  onUpdateLan,
  onSaveUser,
  onDeleteUser,
  onToast,
}: StaffNetworkSettingsProps) {
  const { lan, users } = db;
  const [testingConn, setTestingConn] = useState(false);
  const [scanningLan, setScanningLan] = useState(false);
  const [conflictAlert, setConflictAlert] = useState<string | null>(null);
  const [discoveredHosts, setDiscoveredHosts] = useState<DiscoveredHostInfo[]>([]);
  const [confirmReleaseOpen, setConfirmReleaseOpen] = useState(false);
  const [pendingModeAfterRelease, setPendingModeAfterRelease] = useState<NetworkMode | null>(null);
  const [copied, setCopied] = useState(false);
  const [userModalOpen, setUserModalOpen] = useState(false);
  const [editingUser, setEditingUser] = useState<StaffUser | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<StaffUser | null>(null);

  const [form, setForm] = useState({
    fullName: '',
    username: '',
    title: '',
    role: 'front_desk' as UserRole,
    pin: '',
    active: true,
  });

  const hostUrl = `http://${lan.hostAddress || '192.168.1.42'}:${lan.hostPort || 4180}`;

  const handleCopyHostUrl = async () => {
    try {
      await navigator.clipboard.writeText(hostUrl);
      setCopied(true);
      onToast('LAN host URL copied to clipboard.', 'success');
      setTimeout(() => setCopied(false), 1800);
    } catch {
      onToast(`Host address: ${hostUrl}`, 'info');
    }
  };

  const handleRegenerateKey = () => {
    const seg = Math.floor(1000 + Math.random() * 8999);
    const nextCode = `CV-${seg}-EYE`;
    onUpdateLan({ pairingCode: nextCode });
    onToast('Generated a new facility pairing key.', 'info');
  };

  const handleScanLan = async () => {
    setScanningLan(true);
    setConflictAlert(null);
    try {
      if (isTauriRuntime()) {
        const hosts = await discoverLanHosts();
        setDiscoveredHosts(hosts);
        if (hosts.length === 0) {
          onToast('No active Host PC detected on this network.', 'info');
        } else if (hosts.length === 1) {
          const h = hosts[0];
          onToast(`Detected single Host PC: ${h.host_name} (${h.host_ip}:${h.port})`, 'success');
        } else {
          setConflictAlert(
            `Multiple Host PCs detected (${hosts.length}). Keep only one PC in Host mode and switch the others to Client mode immediately.`
          );
          onToast(`Conflict: ${hosts.length} Host PCs detected on LAN!`, 'error');
        }
      } else {
        await new Promise((r) => setTimeout(r, 380));
        if (lan.mode === 'host') {
          setDiscoveredHosts([
            {
              host_id: lan.hostId || 'HOST-A7F3C91E02',
              host_name: lan.hostName || 'RECEPTION-HOST-PC',
              host_ip: lan.hostAddress || '192.168.1.42',
              port: lan.hostPort || 4180,
              base_url: hostUrl,
              version: '1.0.0',
              lock_active: true,
            },
          ]);
          onToast(
            `Guard check passed: 1 active host (${lan.hostName || 'RECEPTION-HOST-PC'}).`,
            'success'
          );
        } else {
          setDiscoveredHosts([]);
          onToast(
            'Preview mode: native UDP discovery scans port 4181 inside the Tauri 2 desktop app.',
            'info'
          );
        }
      }
    } finally {
      setScanningLan(false);
    }
  };

  const handleModeChange = async (nextMode: NetworkMode) => {
    setConflictAlert(null);
    if (nextMode === lan.mode) return;

    // Strictly guard against accidentally turning off an active, locked Host PC.
    if (lan.mode === 'host' && lan.hostLocked) {
      setPendingModeAfterRelease(nextMode);
      setConfirmReleaseOpen(true);
      return;
    }

    // Strictly block promoting a Client workstation pinned to another Host PC into Host mode.
    if (nextMode === 'host' && lan.mode === 'client' && lan.boundHostId) {
      setConflictAlert(
        `This workstation is pinned as a Client PC to Host ${lan.boundHostName || lan.hostAddress} (${lan.boundHostId}). Release host role on that PC and unbind this workstation before promoting it.`
      );
      onToast('Host mode blocked: clinic already has an assigned Host PC.', 'error');
      return;
    }

    if (nextMode === 'host') {
      if (isTauriRuntime()) {
        const res = await startLanHostServer(lan.hostPort || 4180, lan.pairingCode);
        if (!res.ok) {
          if (res.error.includes('HOST_CONFLICT')) {
            setConflictAlert(res.error.replace(/^HOST_CONFLICT:\s*/, ''));
            onToast('Blocked duplicate Host server to protect clinic.db.', 'error');
            return;
          }
          setConflictAlert(res.error);
          onToast('Could not lock and start Host server.', 'error');
          return;
        }
        onUpdateLan({
          mode: 'host',
          hostAddress: res.status.host_ip,
          hostId: res.status.host_id,
          hostName: res.status.host_name,
          hostLocked: true,
          boundHostId: undefined,
          boundHostName: undefined,
          lastSyncAt: new Date().toISOString(),
        });
        onToast(`Host lock acquired on ${res.status.host_name} (${res.status.host_id}).`, 'success');
        return;
      }

      onUpdateLan({
        mode: 'host',
        hostLocked: true,
        hostId: lan.hostId || `HOST-${Math.random().toString(16).slice(2, 12).toUpperCase()}`,
        hostName: lan.hostName || 'RECEPTION-HOST-PC',
        boundHostId: undefined,
        boundHostName: undefined,
        lastSyncAt: new Date().toISOString(),
      });
      onToast('Host Server PC mode enabled and locked to this workstation.', 'success');
      return;
    }

    // Switching to client or standalone
    if (isTauriRuntime()) {
      await releaseLanHostServer();
    }
    onUpdateLan({
      mode: nextMode,
      hostLocked: false,
      boundHostId: nextMode === 'client' ? lan.hostId ?? lan.boundHostId : undefined,
      boundHostName: nextMode === 'client' ? lan.hostName ?? lan.boundHostName : undefined,
      lastSyncAt: new Date().toISOString(),
    });
    onToast(
      nextMode === 'client'
        ? 'Client Workstation mode active. Local clinic.db writes are blocked.'
        : 'Standalone single-PC mode enabled.',
      'info'
    );
  };

  const confirmReleaseHostRole = async () => {
    const targetMode = pendingModeAfterRelease ?? 'standalone';
    setConfirmReleaseOpen(false);
    setPendingModeAfterRelease(null);
    if (isTauriRuntime()) {
      await releaseLanHostServer();
    }
    onUpdateLan({
      mode: targetMode,
      hostLocked: false,
      boundHostId: targetMode === 'client' ? lan.boundHostId : undefined,
      boundHostName: targetMode === 'client' ? lan.boundHostName : undefined,
      lastSyncAt: new Date().toISOString(),
    });
    onToast(
      targetMode === 'client'
        ? 'Host lock released. Workstation switched to Client mode.'
        : 'Host lock released. LAN server stopped.',
      'info'
    );
  };

  const handleTestConnection = async () => {
    setTestingConn(true);
    setConflictAlert(null);
    try {
      if (isTauriRuntime()) {
        const res = await fetch(`${hostUrl}/api/health`, {
          headers: { 'x-facility-key': lan.pairingCode },
        });
        if (!res.ok) {
          onToast(`Host replied with status ${res.status}. Verify pairing key.`, 'error');
          return;
        }
        const data = (await res.json()) as {
          host_id?: string;
          host_name?: string;
          lock_active?: boolean;
        };
        if (lan.boundHostId && data.host_id && data.host_id !== lan.boundHostId) {
          setConflictAlert(
            `Host ID mismatch! This workstation expects ${lan.boundHostId} (${lan.boundHostName || 'original Host'}), but ${hostUrl} returned ${data.host_id} (${data.host_name || 'unknown PC'}). Refusing connection to avoid split data.`
          );
          onToast('Host identity mismatch blocked.', 'error');
          return;
        }
        onUpdateLan({
          boundHostId: data.host_id ?? lan.boundHostId,
          boundHostName: data.host_name ?? lan.boundHostName,
          lastSyncAt: new Date().toISOString(),
        });
        onToast(
          `Verified single Host PC: ${data.host_name || hostUrl} (${data.host_id || 'verified'}).`,
          'success'
        );
      } else {
        await new Promise((r) => setTimeout(r, 420));
        onToast(
          `Preview mode: Client PCs verify Host ID & pairing key via ${hostUrl}/api/health.`,
          'info'
        );
      }
    } catch {
      onToast(
        `Could not reach ${hostUrl}. Confirm Host PC is running and port ${lan.hostPort} is open.`,
        'error'
      );
    } finally {
      setTestingConn(false);
    }
  };

  const openNewUser = () => {
    setEditingUser(null);
    setForm({
      fullName: '',
      username: '',
      title: '',
      role: 'front_desk',
      pin: '',
      active: true,
    });
    setUserModalOpen(true);
  };

  const openEditUser = (u: StaffUser) => {
    setEditingUser(u);
    setForm({
      fullName: u.fullName,
      username: u.username,
      title: u.title,
      role: u.role,
      pin: '',
      active: u.active,
    });
    setUserModalOpen(true);
  };

  const handleSubmitUser = (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.fullName.trim() || !form.username.trim()) return;
    if (!editingUser && form.pin.trim().length < 4) {
      onToast('Set a PIN of at least 4 digits for the new staff member.', 'error');
      return;
    }

    const salt = editingUser?.salt ?? `salt-${Date.now().toString(36)}`;
    const pinHash =
      form.pin.trim().length > 0
        ? hashPinSync(form.pin.trim(), salt)
        : editingUser!.pinHash;

    const saved: StaffUser = {
      id: editingUser?.id ?? generateId('usr'),
      fullName: form.fullName.trim(),
      username: form.username.trim().toLowerCase().replace(/\s+/g, ''),
      title: form.title.trim() || ROLE_LABELS[form.role],
      role: form.role,
      salt,
      pinHash,
      active: form.active,
      lastLoginAt: editingUser?.lastLoginAt,
      createdAt: editingUser?.createdAt ?? new Date().toISOString(),
    };

    onSaveUser(saved, !editingUser);
    setUserModalOpen(false);
  };

  const activeAdminCount = users.filter((u) => u.role === 'admin' && u.active).length;
  const inputClass =
    'w-full px-3 py-2 text-[13px] bg-white border border-[#D4DCE2] rounded-md text-[#121C24] focus-brand';
  const labelClass = 'block text-[12px] font-medium text-[#3B4B57] mb-1.5';

  return (
    <div className="space-y-6">
      {/* Section 1: Local Facility Networking (Host Server PC vs Client PC) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <div className="lg:col-span-7 bg-white border border-[#E3E8EC] rounded-lg p-6 space-y-5">
          <div className="flex items-start justify-between gap-3 flex-wrap">
            <div>
              <h2 className="text-[15px] font-semibold text-[#121C24]">
                Local Facility Network (Single-Host Guard)
              </h2>
              <p className="text-[13px] text-[#556572] mt-0.5">
                Only one PC may hold <span className="font-mono">clinic.db</span> and act as Host Server. Other clinic PCs connect as Clients with local database writes disabled.
              </p>
            </div>
            <button
              type="button"
              disabled={scanningLan}
              onClick={handleScanLan}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[12px] font-medium bg-white border border-[#D4DCE2] rounded-md text-[#121C24] hover:bg-[#F6F8F9] cursor-pointer whitespace-nowrap disabled:opacity-60"
            >
              <Radar className="w-3.5 h-3.5 text-brand" />
              {scanningLan ? 'Scanning...' : 'Scan LAN for Host'}
            </button>
          </div>

          {conflictAlert && (
            <div className="flex items-start gap-2.5 p-3.5 rounded-md bg-[#FEF2F2] border border-[#FECACA] text-[12.5px] text-[#991B1B]">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-[#B91C1C]" />
              <div className="space-y-1">
                <div className="font-semibold">Single-Host Guard Blocked Action</div>
                <p className="leading-snug">{conflictAlert}</p>
              </div>
            </div>
          )}

          {discoveredHosts.length > 0 && (
            <div className="border border-[#E3E8EC] rounded-md divide-y divide-[#EEF2F5] bg-[#FAFBFB]">
              {discoveredHosts.map((h) => (
                <div
                  key={h.host_id}
                  className="px-3.5 py-2.5 flex items-center justify-between gap-3 text-[12px]"
                >
                  <div className="min-w-0">
                    <span className="font-semibold text-[#121C24]">{h.host_name}</span>
                    <span className="font-mono text-[#6B7A87] ml-2">{h.host_id}</span>
                    <div className="font-mono text-[#556572]">{h.base_url}</div>
                  </div>
                  {lan.mode === 'client' ? (
                    <button
                      type="button"
                      onClick={() => {
                        onUpdateLan({
                          hostAddress: h.host_ip,
                          hostPort: h.port,
                          boundHostId: h.host_id,
                          boundHostName: h.host_name,
                        });
                        onToast(`Pinned workstation to Host ${h.host_name} (${h.host_id}).`, 'success');
                      }}
                      className="text-brand font-medium hover:underline cursor-pointer shrink-0"
                    >
                      Bind Host
                    </button>
                  ) : (
                    <span className="text-[#15803D] font-medium shrink-0">Active Host</span>
                  )}
                </div>
              ))}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            {[
              { id: 'standalone' as const, label: 'Standalone', desc: 'Single PC only', icon: Laptop },
              { id: 'host' as const, label: 'Host Server PC', desc: 'Owns clinic.db + lock', icon: Server },
              { id: 'client' as const, label: 'Client Workstation', desc: 'No local DB writes', icon: Monitor },
            ].map((opt) => {
              const Icon = opt.icon;
              const active = lan.mode === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => handleModeChange(opt.id)}
                  className={`text-left p-3.5 rounded-md border transition-colors cursor-pointer ${
                    active
                      ? 'border-brand bg-brand-soft'
                      : 'border-[#DCE3E8] bg-white hover:bg-[#FAFBFB]'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <Icon className={`w-4 h-4 ${active ? 'text-brand' : 'text-[#556572]'}`} />
                    {opt.id === 'host' && active && lan.hostLocked && (
                      <Lock className="w-3.5 h-3.5 text-brand" />
                    )}
                  </div>
                  <div className={`mt-2 text-[13px] font-semibold ${active ? 'text-brand' : 'text-[#121C24]'}`}>
                    {opt.label}
                  </div>
                  <div className="text-[11px] text-[#556572] mt-0.5">{opt.desc}</div>
                </button>
              );
            })}
          </div>

          {lan.mode !== 'standalone' && (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5 pt-2 border-t border-[#EEF2F5]">
              <div className="sm:col-span-2">
                <label className={labelClass} htmlFor="lan-host-ip">
                  {lan.mode === 'host' ? 'Host PC LAN IP Address' : 'Host Server IP Address'}
                </label>
                <input
                  id="lan-host-ip"
                  type="text"
                  className={`${inputClass} font-mono`}
                  value={lan.hostAddress}
                  onChange={(e) => onUpdateLan({ hostAddress: e.target.value })}
                  placeholder="192.168.1.42"
                />
              </div>

              <div>
                <label className={labelClass} htmlFor="lan-port">Port</label>
                <input
                  id="lan-port"
                  type="number"
                  min={1024}
                  max={65535}
                  className={`${inputClass} font-mono tabular-nums`}
                  value={lan.hostPort}
                  onChange={(e) => onUpdateLan({ hostPort: Math.max(1024, Number(e.target.value) || 4180) })}
                />
              </div>

              <div className="sm:col-span-2">
                <label className={labelClass} htmlFor="lan-key">Facility Pairing Key</label>
                <div className="flex items-center gap-2">
                  <input
                    id="lan-key"
                    type="text"
                    className={`${inputClass} font-mono`}
                    value={lan.pairingCode}
                    onChange={(e) => onUpdateLan({ pairingCode: e.target.value })}
                  />
                  {lan.mode === 'host' && (
                    <button
                      type="button"
                      onClick={handleRegenerateKey}
                      title="Regenerate key"
                      className="p-2 border border-[#D4DCE2] rounded-md bg-white hover:bg-[#F6F8F9] text-[#4B5A66] cursor-pointer shrink-0"
                    >
                      <RefreshCw className="w-4 h-4" />
                    </button>
                  )}
                </div>
              </div>

              <div className="flex items-end">
                {lan.mode === 'host' ? (
                  <button
                    type="button"
                    onClick={handleCopyHostUrl}
                    className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 text-[13px] font-medium text-white bg-brand rounded-md cursor-pointer whitespace-nowrap"
                  >
                    {copied ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
                    {copied ? 'Copied' : 'Copy URL'}
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={testingConn}
                    onClick={handleTestConnection}
                    className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 text-[13px] font-medium text-white bg-brand rounded-md cursor-pointer whitespace-nowrap disabled:opacity-60"
                  >
                    {testingConn ? 'Verifying...' : 'Verify Host'}
                  </button>
                )}
              </div>

              {lan.mode === 'host' && lan.hostLocked && (
                <div className="sm:col-span-3 pt-2 border-t border-[#EEF2F5] flex items-center justify-between gap-3 flex-wrap text-[12px]">
                  <span className="text-[#556572]">
                    Locked to this PC (<span className="font-mono text-[#121C24]">{lan.hostId || 'HOST-LOCAL'}</span>). Release before transferring hosting to another machine.
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setPendingModeAfterRelease('standalone');
                      setConfirmReleaseOpen(true);
                    }}
                    className="inline-flex items-center gap-1.5 text-[#B91C1C] font-medium hover:underline cursor-pointer whitespace-nowrap"
                  >
                    <Unlock className="w-3.5 h-3.5" />
                    Release Host Role
                  </button>
                </div>
              )}

              {lan.mode === 'client' && lan.boundHostId && (
                <div className="sm:col-span-3 pt-2 border-t border-[#EEF2F5] flex items-center justify-between gap-3 flex-wrap text-[12px]">
                  <span className="text-[#556572]">
                    Pinned Host: <span className="font-medium text-[#121C24]">{lan.boundHostName || 'Host PC'}</span> ·{' '}
                    <span className="font-mono text-[#121C24]">{lan.boundHostId}</span>
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      onUpdateLan({ boundHostId: undefined, boundHostName: undefined });
                      onToast('Cleared pinned Host binding. Re-verify before syncing.', 'info');
                    }}
                    className="text-[#556572] hover:text-[#121C24] hover:underline cursor-pointer whitespace-nowrap"
                  >
                    Unbind Host
                  </button>
                </div>
              )}
            </div>
          )}
        </div>

        <div className="lg:col-span-5 bg-white border border-[#E3E8EC] rounded-lg p-6 space-y-4 text-[13px] text-[#3B4B57]">
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-brand" />
            <h3 className="text-[14px] font-semibold text-[#121C24]">
              Single-Host Corruption Guards
            </h3>
          </div>

          <dl className="divide-y divide-[#EEF2F5] text-[12.5px]">
            <div className="py-2 flex items-center justify-between gap-3">
              <dt className="text-[#556572]">Authorized Role</dt>
              <dd className="font-medium text-[#121C24]">
                {lan.mode === 'host'
                  ? 'Single Host Owner'
                  : lan.mode === 'client'
                    ? 'Client Workstation'
                    : 'Standalone PC'}
              </dd>
            </div>
            <div className="py-2 flex items-center justify-between gap-3">
              <dt className="text-[#556572]">Host Machine ID</dt>
              <dd className="font-mono text-[12px] text-[#121C24]">
                {lan.mode === 'client'
                  ? lan.boundHostId || 'Unbound'
                  : lan.hostId || 'HOST-LOCAL'}
              </dd>
            </div>
            <div className="py-2 flex items-center justify-between gap-3">
              <dt className="text-[#556572]">Local SQLite Writes</dt>
              <dd
                className={`font-medium ${
                  lan.mode === 'client' ? 'text-[#B45309]' : 'text-[#15803D]'
                }`}
              >
                {lan.mode === 'client' ? 'Blocked (Host PC only)' : 'Single-writer WAL'}
              </dd>
            </div>
            <div className="py-2 flex items-center justify-between gap-3">
              <dt className="text-[#556572]">Duplicate Host Check</dt>
              <dd className="font-medium text-[#15803D]">UDP 4181 + host.lock</dd>
            </div>
            <div className="py-2 flex items-center justify-between gap-3">
              <dt className="text-[#556572]">SQLite Durability</dt>
              <dd className="font-mono text-[11.5px] text-[#121C24]">WAL · FULL · 5s lock</dd>
            </div>
          </dl>

          <p className="text-[12px] leading-relaxed text-[#556572] pt-2 border-t border-[#EEF2F5]">
            Before any PC enters Host mode, the desktop engine broadcasts on port <span className="font-mono text-[#121C24]">4181</span>, acquires an exclusive <span className="font-mono text-[#121C24]">host.lock</span> file, and refuses to start if another Host PC already owns <span className="font-mono text-[#121C24]">clinic.db</span>. Client PCs block local database writes, backups, and resets so data stays strictly on one machine.
          </p>
          <div className="font-mono text-[12px] text-[#556572]">
            Endpoint: <span className="text-[#121C24]">{hostUrl}</span>
          </div>
        </div>
      </div>

      {/* Section 2: Staff Accounts & Role Management */}
      <div className="bg-white border border-[#E3E8EC] rounded-lg overflow-hidden">
        <div className="px-5 py-4 border-b border-[#E3E8EC] flex items-center justify-between gap-4 flex-wrap">
          <div>
            <h2 className="text-[15px] font-semibold text-[#121C24]">Staff Accounts & Roles</h2>
            <p className="text-[12px] text-[#556572]">
              Assign each staff member their own PIN and role permission level.
            </p>
          </div>
          <button
            type="button"
            onClick={openNewUser}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-[13px] font-medium text-white bg-brand rounded-md cursor-pointer whitespace-nowrap"
          >
            <Plus className="w-4 h-4" />
            Add Staff
          </button>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-[13px] border-collapse">
            <thead>
              <tr className="border-b border-[#E3E8EC] bg-[#FAFBFB] text-[#556572] text-[12px]">
                <th className="text-left py-2.5 px-5 font-medium">Staff Member</th>
                <th className="text-left py-2.5 px-4 font-medium">Username</th>
                <th className="text-left py-2.5 px-4 font-medium">Role</th>
                <th className="text-left py-2.5 px-4 font-medium">Status</th>
                <th className="text-right py-2.5 px-5 font-medium">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#EEF2F5]">
              {users.map((u) => {
                const isSelf = u.id === currentUser.id;
                const lockDelete = isSelf || (u.role === 'admin' && activeAdminCount <= 1);
                return (
                  <tr key={u.id} className="hover:bg-[#FAFBFB]">
                    <td className="py-3 px-5">
                      <div className="font-medium text-[#121C24]">
                        {u.fullName}
                        {isSelf && <span className="ml-2 text-[11px] text-[#6B7A87]">(You)</span>}
                      </div>
                      <div className="text-[12px] text-[#6B7A87]">{u.title}</div>
                    </td>
                    <td className="py-3 px-4 font-mono text-[12px] text-[#556572]">@{u.username}</td>
                    <td className="py-3 px-4 font-medium text-[#121C24]">{ROLE_LABELS[u.role]}</td>
                    <td className="py-3 px-4">
                      <span className={`text-[12px] font-medium ${u.active ? 'text-[#15803D]' : 'text-[#6B7A87]'}`}>
                        {u.active ? 'Active' : 'Inactive'}
                      </span>
                    </td>
                    <td className="py-3 px-5 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => openEditUser(u)}
                          className="p-1.5 text-[#556572] hover:text-[#121C24] cursor-pointer"
                          aria-label={`Edit ${u.fullName}`}
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                        </button>
                        {!lockDelete && (
                          <button
                            type="button"
                            onClick={() => setDeleteTarget(u)}
                            className="p-1.5 text-[#8A99A6] hover:text-[#B91C1C] cursor-pointer"
                            aria-label={`Delete ${u.fullName}`}
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Section 3: Permission Matrix */}
      <div className="bg-white border border-[#E3E8EC] rounded-lg overflow-hidden">
        <div className="px-5 py-4 border-b border-[#E3E8EC]">
          <h2 className="text-[15px] font-semibold text-[#121C24]">Role Permission Matrix</h2>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-[13px] border-collapse">
            <thead>
              <tr className="border-b border-[#E3E8EC] bg-[#FAFBFB] text-[#556572] text-[12px]">
                <th className="text-left py-2.5 px-5 font-medium">Area</th>
                <th className="text-left py-2.5 px-4 font-medium">Admin</th>
                <th className="text-left py-2.5 px-4 font-medium">Doctor</th>
                <th className="text-left py-2.5 px-5 font-medium">Front Desk &amp; Cashier</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#EEF2F5]">
              {PERMISSION_MATRIX_ROWS.map((row) => (
                <tr key={row.label}>
                  <td className="py-2.5 px-5 font-medium text-[#121C24]">{row.label}</td>
                  <td className="py-2.5 px-4 text-[#15803D]">{row.admin}</td>
                  <td className={`py-2.5 px-4 ${row.doctor === 'No access' ? 'text-[#8A99A6]' : 'text-[#374151]'}`}>
                    {row.doctor}
                  </td>
                  <td className={`py-2.5 px-5 ${row.front_desk === 'No access' ? 'text-[#8A99A6]' : 'text-[#374151]'}`}>
                    {row.front_desk}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Add / Edit Staff Modal */}
      {userModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#0F172A]/40 p-4"
          onClick={() => setUserModalOpen(false)}
        >
          <form
            onSubmit={handleSubmitUser}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md bg-white border border-[#D8E0E6] rounded-lg p-6 space-y-4 shadow-xl"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-[16px] font-semibold text-[#121C24]">
                {editingUser ? 'Edit Staff Account' : 'Add Staff Account'}
              </h3>
              <button type="button" onClick={() => setUserModalOpen(false)} className="p-1 text-[#6B7A87] cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3.5">
              <div>
                <label className={labelClass}>Full Name *</label>
                <input required className={inputClass} value={form.fullName} onChange={(e) => setForm({ ...form, fullName: e.target.value })} />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className={labelClass}>Username *</label>
                  <input required className={`${inputClass} font-mono`} value={form.username} onChange={(e) => setForm({ ...form, username: e.target.value })} />
                </div>
                <div>
                  <label className={labelClass}>Role</label>
                  <select className={inputClass} value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value as UserRole })}>
                    <option value="front_desk">Front Desk &amp; Cashier</option>
                    <option value="doctor">Doctor</option>
                    <option value="admin">Admin</option>
                  </select>
                </div>
              </div>
              <div>
                <label className={labelClass}>Job Title</label>
                <input className={inputClass} placeholder="e.g. Optometrist, Front Desk & Cashier" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} />
              </div>
              <div>
                <label className={labelClass}>
                  {editingUser ? 'New PIN (leave blank to keep current)' : 'Sign-In PIN (4+ digits) *'}
                </label>
                <input
                  type="password"
                  inputMode="numeric"
                  className={`${inputClass} font-mono`}
                  value={form.pin}
                  onChange={(e) => setForm({ ...form, pin: e.target.value })}
                />
              </div>
              <label className="flex items-center gap-2 text-[13px] text-[#121C24] cursor-pointer">
                <input
                  type="checkbox"
                  checked={form.active}
                  onChange={(e) => setForm({ ...form, active: e.target.checked })}
                  className="w-4 h-4 accent-[#0D6E6E]"
                />
                Account active (allowed to sign in)
              </label>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setUserModalOpen(false)} className="px-4 py-2 text-[13px] font-medium bg-white border border-[#D4DCE2] rounded-md cursor-pointer">
                Cancel
              </button>
              <button type="submit" className="px-4 py-2 text-[13px] font-medium text-white bg-brand rounded-md cursor-pointer">
                Save Staff
              </button>
            </div>
          </form>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title={`Remove ${deleteTarget?.fullName}?`}
        description="They will no longer be able to sign into any workstation in the clinic network."
        confirmLabel="Remove Account"
        destructive
        onCancel={() => setDeleteTarget(null)}
        onConfirm={() => {
          if (deleteTarget) {
            onDeleteUser(deleteTarget.id);
            setDeleteTarget(null);
          }
        }}
      />
      <ConfirmDialog
        open={confirmReleaseOpen}
        title="Release Host Server role on this PC?"
        description="Stopping the Host API will disconnect all other clinic workstations until a Host PC is active again. Only release hosting if you are intentionally moving clinic.db to a different server PC."
        confirmLabel="Release Host Lock"
        destructive
        onCancel={() => {
          setConfirmReleaseOpen(false);
          setPendingModeAfterRelease(null);
        }}
        onConfirm={confirmReleaseHostRole}
      />
    </div>
  );
}
