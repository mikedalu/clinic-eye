import { useState, useMemo, useEffect } from 'react';
import {
  Plus,
  Search,
  Play,
  CheckCircle2,
  X,
  ScanBarcode,
  FolderOpen,
  ReceiptText,
  Ban,
} from 'lucide-react';
import type {
  ClinicDatabase,
  ClinicSpecialty,
  Patient,
  QueueEntry,
  QueuePriority,
  QueueStatus,
  StaffUser,
} from '../types/clinic.ts';
import { generateId } from '../lib/db.ts';
import type { RolePermissions } from '../lib/permissions.ts';
import type { ToastMessage } from '../components/Toast.tsx';

interface QueuePageProps {
  db: ClinicDatabase;
  currentUser: StaffUser;
  permissions: RolePermissions;
  onCheckIn: (entry: QueueEntry) => void;
  onUpdateQueueStatus: (id: string, status: QueueStatus) => void;
  onStartConsultation: (entry: QueueEntry) => void;
  onOpenPatient: (patientId: string) => void;
  onSendToBilling?: (patientId: string) => void;
  onToast: (message: string, tone?: ToastMessage['tone']) => void;
}

const FOCUS_LABELS: Record<ClinicSpecialty, string> = {
  general_optometry: 'General Optometry',
  optical_dispensary: 'Optical Fitting',
  retina_glaucoma: 'Retina & Glaucoma',
  pediatric_contact: 'Pediatric & Contact Lens',
};

const STATUS_META: Record<QueueStatus, { label: string; color: string }> = {
  waiting: { label: 'Waiting', color: '#B45309' },
  in_consultation: { label: 'In Exam', color: '#0D6E6E' },
  completed: { label: 'Completed', color: '#15803D' },
  cancelled: { label: 'Cancelled', color: '#6B7A87' },
};

function formatWaitDuration(iso: string, nowMs: number, endIso?: string): string {
  const start = new Date(iso).getTime();
  const end = endIso ? new Date(endIso).getTime() : nowMs;
  const mins = Math.max(0, Math.floor((end - start) / 60000));
  if (mins < 60) return `${mins}m`;
  const hrs = Math.floor(mins / 60);
  const rem = mins % 60;
  return rem === 0 ? `${hrs}h` : `${hrs}h ${rem}m`;
}

function formatClockTime(iso: string): string {
  return new Date(iso).toLocaleTimeString(undefined, {
    hour: '2-digit',
    minute: '2-digit',
  });
}

export interface CheckInModalProps {
  open: boolean;
  patients: Patient[];
  users: StaffUser[];
  defaultSpecialty: ClinicSpecialty;
  initialPatientId?: string;
  checkedInBy: string;
  onClose: () => void;
  onSubmit: (entry: QueueEntry) => void;
}

export function CheckInModal({
  open,
  patients,
  users,
  defaultSpecialty,
  initialPatientId,
  checkedInBy,
  onClose,
  onSubmit,
}: CheckInModalProps) {
  const doctors = useMemo(
    () => users.filter((u) => u.active && (u.role === 'doctor' || u.role === 'admin')),
    [users]
  );

  const [patientId, setPatientId] = useState(initialPatientId ?? patients[0]?.id ?? '');
  const [visitType, setVisitType] = useState<ClinicSpecialty>(defaultSpecialty);
  const [reason, setReason] = useState('');
  const [priority, setPriority] = useState<QueuePriority>('routine');
  const [assignedDoctor, setAssignedDoctor] = useState(doctors[0]?.fullName ?? 'Any available doctor');

  useEffect(() => {
    if (open) {
      setPatientId(initialPatientId ?? patients[0]?.id ?? '');
      setVisitType(defaultSpecialty);
      setReason('');
      setPriority('routine');
      setAssignedDoctor(doctors[0]?.fullName ?? 'Any available doctor');
    }
  }, [open, initialPatientId, patients, defaultSpecialty, doctors]);

  if (!open) return null;

  const inputClass =
    'w-full px-3 py-2 text-[13px] bg-white border border-[#D4DCE2] rounded-md text-[#121C24] focus-brand';
  const labelClass = 'block text-[12px] font-medium text-[#3B4B57] mb-1';

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const patient = patients.find((p) => p.id === patientId);
    if (!patient || !reason.trim()) return;

    onSubmit({
      id: generateId('q'),
      patientId: patient.id,
      patientName: patient.fullName,
      patientCode: patient.patientCode,
      checkedInAt: new Date().toISOString(),
      checkedInBy,
      assignedDoctor: assignedDoctor.trim() || 'Any available doctor',
      visitType,
      reason: reason.trim(),
      priority,
      status: 'waiting',
    });
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#0F172A]/40 p-4"
      onClick={onClose}
    >
      <form
        onSubmit={handleSubmit}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-lg bg-white border border-[#D8E0E6] rounded-lg p-6 space-y-4 shadow-xl"
      >
        <div className="flex items-center justify-between">
          <div>
            <h3 className="text-[16px] font-semibold text-[#121C24]">Check In Patient</h3>
            <p className="text-[12px] text-[#556572]">
              Adds patient to the doctor&apos;s live consultation queue
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 text-[#6B7A87] hover:text-[#121C24] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="grid grid-cols-2 gap-3.5">
          <div className="col-span-2">
            <label className={labelClass}>Patient *</label>
            <select
              required
              className={inputClass}
              value={patientId}
              onChange={(e) => setPatientId(e.target.value)}
            >
              {patients.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.fullName} ({p.patientCode}) — {p.phone}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className={labelClass}>Exam Type</label>
            <select
              className={inputClass}
              value={visitType}
              onChange={(e) => setVisitType(e.target.value as ClinicSpecialty)}
            >
              <option value="general_optometry">General Optometry</option>
              <option value="optical_dispensary">Optical Fitting</option>
              <option value="retina_glaucoma">Retina & Glaucoma</option>
              <option value="pediatric_contact">Pediatric & Contact Lens</option>
            </select>
          </div>

          <div>
            <label className={labelClass}>Assigned Doctor</label>
            <select
              className={inputClass}
              value={assignedDoctor}
              onChange={(e) => setAssignedDoctor(e.target.value)}
            >
              {doctors.map((doc) => (
                <option key={doc.id} value={doc.fullName}>
                  {doc.fullName}
                </option>
              ))}
              <option value="Any available doctor">Any available doctor</option>
            </select>
          </div>

          <div className="col-span-2">
            <label className={labelClass}>Reason for Visit / Presenting Complaint *</label>
            <input
              required
              autoFocus
              className={inputClass}
              placeholder="e.g. Blurred distance vision, eye redness, IOP check, contact lens fitting"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          </div>

          <div className="col-span-2">
            <label className={labelClass}>Priority</label>
            <div className="flex items-center gap-1 p-1 bg-[#EAEFF2] rounded-md">
              <button
                type="button"
                onClick={() => setPriority('routine')}
                className={`flex-1 py-1.5 text-[12px] font-medium rounded cursor-pointer ${
                  priority === 'routine' ? 'bg-white text-[#121C24] shadow-xs' : 'text-[#556572]'
                }`}
              >
                Routine
              </button>
              <button
                type="button"
                onClick={() => setPriority('urgent')}
                className={`flex-1 py-1.5 text-[12px] font-medium rounded cursor-pointer ${
                  priority === 'urgent' ? 'bg-white text-[#B91C1C] shadow-xs' : 'text-[#556572]'
                }`}
              >
                Urgent / Triage
              </button>
            </div>
          </div>
        </div>

        <div className="flex items-center justify-between pt-2 border-t border-[#EEF2F5]">
          <span className="text-[12px] text-[#6B7A87]">Checked in by {checkedInBy}</span>
          <div className="flex items-center gap-2">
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
              Add to Queue
            </button>
          </div>
        </div>
      </form>
    </div>
  );
}

export function QueuePage({
  db,
  currentUser,
  permissions,
  onCheckIn,
  onUpdateQueueStatus,
  onStartConsultation,
  onOpenPatient,
  onSendToBilling,
  onToast,
}: QueuePageProps) {
  const [filterTab, setFilterTab] = useState<'active' | 'completed' | 'all'>('active');
  const [search, setSearch] = useState('');
  const [checkInOpen, setCheckInOpen] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(Date.now()), 30000);
    return () => window.clearInterval(timer);
  }, []);

  const queue = db.queue ?? [];
  const todayStr = new Date().toISOString().slice(0, 10);

  const counts = useMemo(() => {
    const waiting = queue.filter((q) => q.status === 'waiting').length;
    const inExam = queue.filter((q) => q.status === 'in_consultation').length;
    const urgent = queue.filter(
      (q) => (q.status === 'waiting' || q.status === 'in_consultation') && q.priority === 'urgent'
    ).length;
    const completedToday = queue.filter(
      (q) => q.status === 'completed' && (q.completedAt ?? q.checkedInAt).slice(0, 10) === todayStr
    ).length;
    const completedAll = queue.filter((q) => q.status === 'completed').length;
    return { waiting, inExam, active: waiting + inExam, urgent, completedToday, completedAll };
  }, [queue, todayStr]);

  const patientMap = useMemo(() => {
    const map = new Map<string, Patient>();
    for (const p of db.patients) map.set(p.id, p);
    return map;
  }, [db.patients]);

  const visibleEntries = useMemo(() => {
    const q = search.trim().toLowerCase();
    const filtered = queue.filter((entry) => {
      if (filterTab === 'active' && entry.status !== 'waiting' && entry.status !== 'in_consultation') {
        return false;
      }
      if (filterTab === 'completed' && entry.status !== 'completed') {
        return false;
      }
      if (!q) return true;
      return (
        entry.patientName.toLowerCase().includes(q) ||
        entry.patientCode.toLowerCase().includes(q) ||
        entry.reason.toLowerCase().includes(q) ||
        entry.assignedDoctor.toLowerCase().includes(q)
      );
    });

    if (filterTab === 'active') {
      return [...filtered].sort((a, b) => {
        if (a.status !== b.status) {
          return a.status === 'in_consultation' ? -1 : 1;
        }
        if (a.priority !== b.priority) {
          return a.priority === 'urgent' ? -1 : 1;
        }
        return a.checkedInAt.localeCompare(b.checkedInAt);
      });
    }

    return [...filtered].sort((a, b) => b.checkedInAt.localeCompare(a.checkedInAt));
  }, [queue, filterTab, search]);

  const handleQuickCodeEnter = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== 'Enter' || !search.trim()) return;
    const term = search.trim().toLowerCase();
    const matchInQueue = queue.find(
      (q) =>
        q.patientCode.toLowerCase() === term &&
        (q.status === 'waiting' || q.status === 'in_consultation')
    );
    if (matchInQueue) {
      e.preventDefault();
      setSearch('');
      if (permissions.canAuthorClinicalRecords) {
        onStartConsultation(matchInQueue);
      } else {
        onOpenPatient(matchInQueue.patientId);
      }
      return;
    }

    const patient = db.patients.find((p) => p.patientCode.toLowerCase() === term);
    if (patient) {
      e.preventDefault();
      onCheckIn({
        id: generateId('q'),
        patientId: patient.id,
        patientName: patient.fullName,
        patientCode: patient.patientCode,
        checkedInAt: new Date().toISOString(),
        checkedInBy: currentUser.fullName,
        assignedDoctor:
          db.users.find((u) => u.active && u.role === 'doctor')?.fullName ?? currentUser.fullName,
        visitType: db.settings.specialty,
        reason: 'Walk-in eye consultation',
        priority: 'routine',
        status: 'waiting',
      });
      setSearch('');
      onToast(`Checked in ${patient.fullName} (${patient.patientCode})`, 'success');
    }
  };

  return (
    <div className="space-y-5">
      {/* Header & Controls */}
      <div className="flex items-center justify-between gap-4 flex-wrap">
        <div>
          <h2 className="text-[18px] font-semibold text-[#121C24] tracking-tight">
            Patient Consultation Queue
          </h2>
          <p className="text-[13px] text-[#556572]">
            {permissions.canAuthorClinicalRecords
              ? 'Patients checked in by reception appear here in real time for examination.'
              : 'Check in arriving patients here so doctors can see and call them for exams.'}
          </p>
        </div>

        <button
          type="button"
          onClick={() => setCheckInOpen(true)}
          className="inline-flex items-center gap-1.5 px-4 py-2 text-[13px] font-medium text-white bg-brand rounded-md cursor-pointer whitespace-nowrap"
        >
          <Plus className="w-4 h-4" />
          Check In Patient
        </button>
      </div>

      {/* KPI Strip — flat single-elevation bordered grid */}
      <div className="grid grid-cols-2 lg:grid-cols-4 bg-white border border-[#E3E8EC] rounded-lg divide-y lg:divide-y-0 lg:divide-x divide-[#E3E8EC]">
        <div className="p-4">
          <div className="text-[12px] font-medium text-[#556572]">Waiting for Doctor</div>
          <div className="mt-1 text-[22px] font-semibold text-[#121C24] font-mono tabular-nums">
            {counts.waiting}
          </div>
        </div>
        <div className="p-4">
          <div className="text-[12px] font-medium text-[#556572]">In Consultation</div>
          <div className="mt-1 text-[22px] font-semibold text-brand font-mono tabular-nums">
            {counts.inExam}
          </div>
        </div>
        <div className="p-4">
          <div className="text-[12px] font-medium text-[#556572]">Urgent / Priority</div>
          <div
            className={`mt-1 text-[22px] font-semibold font-mono tabular-nums ${
              counts.urgent > 0 ? 'text-[#B91C1C]' : 'text-[#121C24]'
            }`}
          >
            {counts.urgent}
          </div>
        </div>
        <div className="p-4">
          <div className="text-[12px] font-medium text-[#556572]">Completed Today</div>
          <div className="mt-1 text-[22px] font-semibold text-[#15803D] font-mono tabular-nums">
            {counts.completedToday}
          </div>
        </div>
      </div>

      {/* Queue List Container */}
      <div className="bg-white border border-[#E3E8EC] rounded-lg overflow-hidden">
        <div className="px-4 py-3 border-b border-[#E3E8EC] flex items-center justify-between gap-3 flex-wrap">
          <div className="flex items-center gap-1 p-1 bg-[#EAEFF2] rounded-md">
            {(
              [
                { id: 'active', label: `Active (${counts.active})` },
                { id: 'completed', label: `Completed (${counts.completedAll})` },
                { id: 'all', label: `All (${queue.length})` },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setFilterTab(tab.id)}
                className={`px-3 py-1 text-[12px] font-medium rounded cursor-pointer whitespace-nowrap ${
                  filterTab === tab.id ? 'bg-white text-[#121C24] shadow-xs' : 'text-[#556572]'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <div className="relative w-full sm:w-[300px]">
            <Search className="w-3.5 h-3.5 text-[#8A99A6] absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              placeholder="Filter queue or scan card ID (EYE-1041)..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              onKeyDown={handleQuickCodeEnter}
              className="w-full pl-8 pr-8 py-1.5 text-[13px] bg-[#F6F8F9] border border-[#DCE3E8] rounded-md focus-brand"
            />
            <ScanBarcode className="w-3.5 h-3.5 text-brand absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          </div>
        </div>

        {visibleEntries.length === 0 ? (
          <div className="p-10 text-center text-[13px] text-[#556572]">
            {filterTab === 'active'
              ? 'No patients currently waiting. Reception check-ins will show up here immediately.'
              : 'No matching queue visits found.'}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-[13px] border-collapse">
              <thead>
                <tr className="border-b border-[#E3E8EC] bg-[#FAFBFB] text-[#556572] text-[12px]">
                  <th className="text-left py-2.5 px-5 font-medium">Patient</th>
                  <th className="text-left py-2.5 px-4 font-medium">Reason & Exam</th>
                  <th className="text-left py-2.5 px-4 font-medium">Doctor / Intake</th>
                  <th className="text-left py-2.5 px-4 font-medium">Time</th>
                  <th className="text-left py-2.5 px-4 font-medium">Status</th>
                  <th className="text-right py-2.5 px-5 font-medium">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#EEF2F5]">
                {visibleEntries.map((entry) => {
                  const patient = patientMap.get(entry.patientId);
                  const hasAllergy =
                    patient?.allergies &&
                    patient.allergies.trim() !== '' &&
                    patient.allergies.toLowerCase() !== 'none reported';
                  const statusMeta = STATUS_META[entry.status];

                  return (
                    <tr key={entry.id} className="hover:bg-[#FAFBFB] transition-colors">
                      <td className="py-3.5 px-5 align-top">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-semibold text-[#121C24]">{entry.patientName}</span>
                          <span className="font-mono text-[11px] text-[#6B7A87]">
                            {entry.patientCode}
                          </span>
                        </div>
                        {hasAllergy && (
                          <div className="mt-0.5 text-[11px] font-medium text-[#B91C1C]">
                            Allergy: {patient?.allergies}
                          </div>
                        )}
                      </td>

                      <td className="py-3.5 px-4 align-top max-w-[280px]">
                        <div className="text-[#121C24] font-medium">{entry.reason}</div>
                        <div className="mt-0.5 text-[12px] text-[#6B7A87]">
                          {FOCUS_LABELS[entry.visitType]}
                          {entry.priority === 'urgent' && (
                            <span className="ml-1.5 font-semibold text-[#B91C1C]">· Urgent</span>
                          )}
                        </div>
                      </td>

                      <td className="py-3.5 px-4 align-top">
                        <div className="text-[#121C24]">{entry.assignedDoctor}</div>
                        <div className="mt-0.5 text-[12px] text-[#6B7A87]">
                          By {entry.checkedInBy}
                        </div>
                      </td>

                      <td className="py-3.5 px-4 align-top font-mono text-[12px] tabular-nums whitespace-nowrap">
                        <div className="text-[#121C24]">{formatClockTime(entry.checkedInAt)}</div>
                        <div className="mt-0.5 text-[#6B7A87]">
                          {entry.status === 'completed'
                            ? `Done ${formatWaitDuration(entry.checkedInAt, nowMs, entry.completedAt)}`
                            : `${formatWaitDuration(entry.checkedInAt, nowMs)} wait`}
                        </div>
                      </td>

                      <td className="py-3.5 px-4 align-top whitespace-nowrap">
                        <span
                          className="text-[12px] font-medium"
                          style={{ color: statusMeta.color }}
                        >
                          {statusMeta.label}
                        </span>
                      </td>

                      <td className="py-3.5 px-5 align-top text-right whitespace-nowrap">
                        <div className="inline-flex items-center justify-end gap-2">
                          {entry.status === 'waiting' && permissions.canAuthorClinicalRecords && (
                            <button
                              type="button"
                              onClick={() => onStartConsultation(entry)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 text-[12px] font-medium text-white bg-brand rounded cursor-pointer"
                            >
                              <Play className="w-3 h-3" />
                              Start Exam
                            </button>
                          )}

                          {entry.status === 'in_consultation' &&
                            permissions.canAuthorClinicalRecords && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => onStartConsultation(entry)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 text-[12px] font-medium text-white bg-brand rounded cursor-pointer"
                                >
                                  <FolderOpen className="w-3 h-3" />
                                  Open Exam
                                </button>
                                <button
                                  type="button"
                                  onClick={() => onUpdateQueueStatus(entry.id, 'completed')}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 text-[12px] font-medium bg-white border border-[#D4DCE2] text-[#15803D] rounded hover:bg-[#F6F8F9] cursor-pointer"
                                >
                                  <CheckCircle2 className="w-3 h-3" />
                                  Done
                                </button>
                              </>
                            )}

                          {entry.status === 'completed' && permissions.canCreateInvoices && onSendToBilling && (
                            <button
                              type="button"
                              onClick={() => onSendToBilling(entry.patientId)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 text-[12px] font-medium bg-white border border-[#D4DCE2] text-[#121C24] rounded hover:bg-[#F6F8F9] cursor-pointer"
                            >
                              <ReceiptText className="w-3 h-3 text-brand" />
                              Bill
                            </button>
                          )}

                          {(entry.status !== 'in_consultation' || !permissions.canAuthorClinicalRecords) && (
                            <button
                              type="button"
                              onClick={() => onOpenPatient(entry.patientId)}
                              className="text-[12px] font-medium text-brand hover:underline cursor-pointer"
                            >
                              Chart
                            </button>
                          )}

                          {entry.status === 'waiting' && (
                            <button
                              type="button"
                              onClick={() => onUpdateQueueStatus(entry.id, 'cancelled')}
                              title="Cancel visit"
                              className="p-1 text-[#6B7A87] hover:text-[#B91C1C] cursor-pointer"
                            >
                              <Ban className="w-3.5 h-3.5" />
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
        )}
      </div>

      <CheckInModal
        open={checkInOpen}
        patients={db.patients}
        users={db.users}
        defaultSpecialty={db.settings.specialty}
        checkedInBy={currentUser.fullName}
        onClose={() => setCheckInOpen(false)}
        onSubmit={(entry) => {
          onCheckIn(entry);
          setFilterTab('active');
        }}
      />
    </div>
  );
}
