import { useState, useMemo, useEffect } from 'react';
import {
  Search,
  UserPlus,
  Plus,
  Printer,
  Trash2,
  Edit3,
  X,
  Eye,
  ClipboardList,
  IdCard,
  ScanBarcode,
  Clock,
  CheckCircle2,
  History,
  ReceiptText,
  Download,
  FileText,
} from 'lucide-react';
import type {
  ClinicDatabase,
  ClinicSpecialty,
  Invoice,
  Patient,
  Visit,
  Prescription,
  QueueEntry,
  RxType,
  StaffUser,
  SpectacleRxPayload,
  ContactLensRxPayload,
  OcularMedRxPayload,
  OcularMedicationItem,
} from '../types/clinic.ts';
import { formatMoney, formatShortDate, generateId } from '../lib/db.ts';
import type { RolePermissions } from '../lib/permissions.ts';
import type { ToastMessage } from '../components/Toast.tsx';
import { ConfirmDialog } from '../components/ConfirmDialog.tsx';
import { CheckInModal } from './QueuePage.tsx';

interface PatientsPageProps {
  db: ClinicDatabase;
  currentUser: StaffUser;
  permissions: RolePermissions;
  focusPatientId?: string | null;
  autoStartConsultNonce?: number;
  activeQueueEntry?: QueueEntry | null;
  onSavePatient: (patient: Patient, isNew: boolean) => void;
  onDeletePatient: (id: string) => void;
  onAddVisit: (visit: Visit) => void;
  onUpdateVisit?: (visit: Visit) => void;
  onDeleteVisit?: (visitId: string) => void;
  onAddPrescription: (rx: Prescription) => void;
  onDeletePrescription?: (rxId: string) => void;
  onCheckIn?: (entry: QueueEntry) => void;
  onCompleteQueueEntry?: (queueId: string) => void;
  onPrintPrescription: (patient: Patient, rx: Prescription) => void;
  onPrintPatientRecord?: (patient: Patient) => void;
  onOpenPatientCard: (patient: Patient) => void;
  onOpenInvoicePreview?: (invoice: Invoice) => void;
  onScanLookup?: (code: string) => void;
  onToast?: (message: string, tone?: ToastMessage['tone']) => void;
}

const FOCUS_LABELS: Record<ClinicSpecialty, string> = {
  general_optometry: 'General Optometry',
  optical_dispensary: 'Optical Fitting',
  retina_glaucoma: 'Retina & Glaucoma',
  pediatric_contact: 'Pediatric & Contact Lens',
};

const QUEUE_STATUS_META: Record<QueueEntry['status'], { label: string; color: string }> = {
  waiting: { label: 'Waiting', color: '#B45309' },
  in_consultation: { label: 'In Exam', color: '#0D6E6E' },
  completed: { label: 'Completed', color: '#15803D' },
  cancelled: { label: 'Cancelled', color: '#6B7A87' },
};

function computeAgeLabel(dob: string): string | null {
  if (!dob) return null;
  const birth = new Date(dob);
  if (Number.isNaN(birth.getTime())) return null;
  const now = new Date();
  let age = now.getFullYear() - birth.getFullYear();
  const m = now.getMonth() - birth.getMonth();
  if (m < 0 || (m === 0 && now.getDate() < birth.getDate())) {
    age -= 1;
  }
  return age >= 0 && age < 130 ? `${age} yrs` : null;
}

function summarizePrescription(rx: Prescription): string {
  if (rx.rxType === 'spectacle' && 'odSphere' in rx.payload) {
    return `OD ${rx.payload.odSphere || 'pl'}/${rx.payload.odCylinder || '0'} x${rx.payload.odAxis || '0'} · OS ${rx.payload.osSphere || 'pl'}/${rx.payload.osCylinder || '0'} x${rx.payload.osAxis || '0'} · PD ${rx.payload.pd}`;
  }
  if (rx.rxType === 'contact' && 'brand' in rx.payload) {
    return `${rx.payload.brand} (${rx.payload.wearSchedule}) · OD ${rx.payload.odPower || '—'} / OS ${rx.payload.osPower || '—'}`;
  }
  if (rx.rxType === 'medication' && 'medications' in rx.payload) {
    return rx.payload.medications.map((m) => `${m.name} (${m.eye})`).join('; ');
  }
  return rx.notes || '';
}

function csvCell(val: string | number | undefined | null): string {
  const s = String(val ?? '');
  if (s.includes(',') || s.includes('"') || s.includes('\n')) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

type HistoryFilter = 'all' | 'exam' | 'rx' | 'checkin' | 'invoice';

interface TimelineEntry {
  id: string;
  kind: Exclude<HistoryFilter, 'all'>;
  timestamp: string;
  searchText: string;
  visit?: Visit;
  linkedRx?: Prescription[];
  rx?: Prescription;
  queue?: QueueEntry;
  invoice?: Invoice;
}

export function PatientsPage({
  db,
  currentUser,
  permissions,
  focusPatientId,
  autoStartConsultNonce,
  activeQueueEntry,
  onSavePatient,
  onDeletePatient,
  onAddVisit,
  onUpdateVisit,
  onDeleteVisit,
  onAddPrescription,
  onDeletePrescription,
  onCheckIn,
  onCompleteQueueEntry,
  onPrintPrescription,
  onPrintPatientRecord,
  onOpenPatientCard,
  onOpenInvoicePreview,
  onScanLookup,
  onToast,
}: PatientsPageProps) {
  const cur = db.settings.currencySymbol || '₦';

  const [query, setQuery] = useState('');
  const [rosterSort, setRosterSort] = useState<'last_visit' | 'name' | 'newest'>('last_visit');
  const [selectedId, setSelectedId] = useState<string>(focusPatientId ?? db.patients[0]?.id ?? '');
  const [activeSubTab, setActiveSubTab] = useState<'history' | 'visits' | 'prescriptions' | 'billing'>('history');
  const [historyFilter, setHistoryFilter] = useState<HistoryFilter>('all');
  const [historyQuery, setHistoryQuery] = useState('');

  const [patientModalOpen, setPatientModalOpen] = useState(false);
  const [editingPatient, setEditingPatient] = useState<Patient | null>(null);
  const [visitModalOpen, setVisitModalOpen] = useState(false);
  const [editingVisit, setEditingVisit] = useState<Visit | null>(null);
  const [rxModalOpen, setRxModalOpen] = useState(false);
  const [checkInOpen, setCheckInOpen] = useState(false);
  const [completeQueueOnSave, setCompleteQueueOnSave] = useState(true);

  const [deleteTarget, setDeleteTarget] = useState<Patient | null>(null);
  const [deleteVisitTarget, setDeleteVisitTarget] = useState<Visit | null>(null);
  const [deleteRxTarget, setDeleteRxTarget] = useState<Prescription | null>(null);

  useEffect(() => {
    if (focusPatientId) {
      setSelectedId(focusPatientId);
      setQuery('');
    }
  }, [focusPatientId]);

  useEffect(() => {
    if (autoStartConsultNonce && autoStartConsultNonce > 0 && permissions.canAuthorClinicalRecords) {
      setEditingVisit(null);
      setVisitModalOpen(true);
    }
  }, [autoStartConsultNonce, permissions.canAuthorClinicalRecords]);

  // Aggregate counts & last visit date per patient for clean roster scanning
  const patientStatsMap = useMemo(() => {
    const map = new Map<
      string,
      { visitCount: number; lastVisitDate: string | null; rxCount: number; balanceDue: number }
    >();
    for (const p of db.patients) {
      map.set(p.id, { visitCount: 0, lastVisitDate: null, rxCount: 0, balanceDue: 0 });
    }
    for (const v of db.visits) {
      const s = map.get(v.patientId);
      if (s) {
        s.visitCount += 1;
        if (!s.lastVisitDate || v.visitDate > s.lastVisitDate) {
          s.lastVisitDate = v.visitDate;
        }
      }
    }
    for (const r of db.prescriptions) {
      const s = map.get(r.patientId);
      if (s) s.rxCount += 1;
    }
    for (const inv of db.invoices) {
      if (!inv.patientId) continue;
      const s = map.get(inv.patientId);
      if (s) s.balanceDue += inv.balanceDue;
    }
    return map;
  }, [db.patients, db.visits, db.prescriptions, db.invoices]);

  const filteredPatients = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = q
      ? db.patients.filter(
          (p) =>
            p.fullName.toLowerCase().includes(q) ||
            p.patientCode.toLowerCase().includes(q) ||
            p.phone.toLowerCase().includes(q) ||
            p.email.toLowerCase().includes(q)
        )
      : db.patients;

    return [...list].sort((a, b) => {
      if (rosterSort === 'name') {
        return a.fullName.localeCompare(b.fullName);
      }
      if (rosterSort === 'newest') {
        return b.createdAt.localeCompare(a.createdAt);
      }
      const la = patientStatsMap.get(a.id)?.lastVisitDate ?? a.createdAt;
      const lb = patientStatsMap.get(b.id)?.lastVisitDate ?? b.createdAt;
      return lb.localeCompare(la);
    });
  }, [db.patients, query, rosterSort, patientStatsMap]);

  const selectedPatient =
    db.patients.find((p) => p.id === selectedId) ?? filteredPatients[0] ?? null;

  const currentPatientQueue = useMemo(() => {
    if (!selectedPatient) return null;
    if (
      activeQueueEntry &&
      activeQueueEntry.patientId === selectedPatient.id &&
      (activeQueueEntry.status === 'waiting' || activeQueueEntry.status === 'in_consultation')
    ) {
      return activeQueueEntry;
    }
    return (
      (db.queue ?? []).find(
        (q) =>
          q.patientId === selectedPatient.id &&
          (q.status === 'waiting' || q.status === 'in_consultation')
      ) ?? null
    );
  }, [selectedPatient, activeQueueEntry, db.queue]);

  const patientVisits = useMemo(
    () =>
      selectedPatient
        ? db.visits
            .filter((v) => v.patientId === selectedPatient.id)
            .sort((a, b) => b.visitDate.localeCompare(a.visitDate))
        : [],
    [db.visits, selectedPatient]
  );

  const patientRx = useMemo(
    () =>
      selectedPatient
        ? db.prescriptions
            .filter((r) => r.patientId === selectedPatient.id)
            .sort((a, b) => b.issuedDate.localeCompare(a.issuedDate))
        : [],
    [db.prescriptions, selectedPatient]
  );

  const patientQueueHistory = useMemo(
    () =>
      selectedPatient
        ? (db.queue ?? [])
            .filter((q) => q.patientId === selectedPatient.id)
            .sort((a, b) => b.checkedInAt.localeCompare(a.checkedInAt))
        : [],
    [db.queue, selectedPatient]
  );

  const patientInvoices = useMemo(
    () =>
      selectedPatient
        ? db.invoices
            .filter((inv) => inv.patientId === selectedPatient.id)
            .sort((a, b) => b.issuedAt.localeCompare(a.issuedAt))
        : [],
    [db.invoices, selectedPatient]
  );

  const patientBalanceDue = useMemo(
    () => patientInvoices.reduce((sum, inv) => sum + inv.balanceDue, 0),
    [patientInvoices]
  );

  // Unified chronological record timeline for clean auditing & fast clinical review
  const timeline = useMemo<TimelineEntry[]>(() => {
    const visitIdSet = new Set(patientVisits.map((v) => v.id));
    const entries: TimelineEntry[] = [];

    for (const v of patientVisits) {
      const linkedRx = patientRx.filter((r) => r.visitId === v.id);
      const rxText = linkedRx.map((r) => `${r.rxNumber} ${summarizePrescription(r)}`).join(' ');
      entries.push({
        id: `tl-v-${v.id}`,
        kind: 'exam',
        timestamp: v.visitDate,
        visit: v,
        linkedRx,
        searchText: `${v.chiefComplaint} ${v.clinicalNotes} ${v.vitals} ${v.clinician} ${FOCUS_LABELS[v.specialty]} ${rxText}`.toLowerCase(),
      });
    }

    for (const r of patientRx) {
      // Linked Rx are displayed cleanly beneath their parent exam in History
      if (r.visitId && visitIdSet.has(r.visitId)) continue;
      entries.push({
        id: `tl-r-${r.id}`,
        kind: 'rx',
        timestamp: `${r.issuedDate}T12:00:00.000Z`,
        rx: r,
        searchText: `${r.rxNumber} ${r.rxType} ${r.prescriber} ${r.notes} ${summarizePrescription(r)}`.toLowerCase(),
      });
    }

    for (const q of patientQueueHistory) {
      entries.push({
        id: `tl-q-${q.id}`,
        kind: 'checkin',
        timestamp: q.checkedInAt,
        queue: q,
        searchText: `${q.reason} ${q.checkedInBy} ${q.assignedDoctor} ${q.status} ${q.priority}`.toLowerCase(),
      });
    }

    for (const inv of patientInvoices) {
      const itemsText = inv.items.map((li) => li.name).join(' ');
      entries.push({
        id: `tl-i-${inv.id}`,
        kind: 'invoice',
        timestamp: inv.issuedAt,
        invoice: inv,
        searchText: `${inv.invoiceNumber} ${inv.status} ${inv.notes} ${itemsText}`.toLowerCase(),
      });
    }

    const q = historyQuery.trim().toLowerCase();
    return entries
      .filter((item) => {
        if (historyFilter !== 'all' && item.kind !== historyFilter) return false;
        if (q && !item.searchText.includes(q)) return false;
        return true;
      })
      .sort((a, b) => b.timestamp.localeCompare(a.timestamp));
  }, [patientVisits, patientRx, patientQueueHistory, patientInvoices, historyFilter, historyQuery]);

  // Export single patient's complete clean record as CSV
  const handleExportPatientCsv = () => {
    if (!selectedPatient) return;
    const rows: string[] = [
      ['Date', 'Record Type', 'Reference', 'Clinician / Staff', 'Summary', 'Details'].map(csvCell).join(','),
    ];

    for (const item of timeline) {
      if (item.kind === 'exam' && item.visit) {
        rows.push(
          [
            formatShortDate(item.visit.visitDate),
            'Eye Exam',
            FOCUS_LABELS[item.visit.specialty],
            item.visit.clinician,
            item.visit.chiefComplaint,
            [item.visit.vitals, item.visit.clinicalNotes].filter(Boolean).join(' | '),
          ]
            .map(csvCell)
            .join(',')
        );
      } else if (item.kind === 'rx' && item.rx) {
        rows.push(
          [
            item.rx.issuedDate,
            `Prescription (${item.rx.rxType})`,
            item.rx.rxNumber,
            item.rx.prescriber,
            summarizePrescription(item.rx),
            item.rx.notes,
          ]
            .map(csvCell)
            .join(',')
        );
      } else if (item.kind === 'checkin' && item.queue) {
        rows.push(
          [
            formatShortDate(item.queue.checkedInAt),
            'Check-In',
            item.queue.status,
            item.queue.checkedInBy,
            item.queue.reason,
            `Assigned: ${item.queue.assignedDoctor} · Priority: ${item.queue.priority}`,
          ]
            .map(csvCell)
            .join(',')
        );
      } else if (item.kind === 'invoice' && item.invoice) {
        rows.push(
          [
            formatShortDate(item.invoice.issuedAt),
            'Invoice',
            item.invoice.invoiceNumber,
            'Billing',
            `${formatMoney(item.invoice.total, cur)} (${item.invoice.status})`,
            item.invoice.items.map((li) => `${li.quantity}x ${li.name}`).join('; '),
          ]
            .map(csvCell)
            .join(',')
        );
      }
    }

    const blob = new Blob([rows.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${selectedPatient.patientCode}-history.csv`;
    a.click();
    URL.revokeObjectURL(url);
    onToast?.(`Exported visit history for ${selectedPatient.fullName}.`);
  };

  // Patient form state
  const [pForm, setPForm] = useState<Partial<Patient>>({});
  const openCreatePatient = () => {
    setEditingPatient(null);
    const nextCode = `EYE-${1041 + db.patients.length}`;
    setPForm({
      patientCode: nextCode,
      fullName: '',
      dateOfBirth: '',
      sex: 'Female',
      phone: '',
      email: '',
      address: '',
      allergies: '',
      bloodGroup: '',
    });
    setPatientModalOpen(true);
  };
  const openEditPatient = (p: Patient) => {
    setEditingPatient(p);
    setPForm({ ...p });
    setPatientModalOpen(true);
  };
  const submitPatient = (e: React.FormEvent) => {
    e.preventDefault();
    if (!pForm.fullName?.trim() || !pForm.phone?.trim()) return;
    const saved: Patient = {
      id: editingPatient?.id ?? generateId('pat'),
      patientCode: pForm.patientCode?.trim() || `EYE-${Date.now().toString().slice(-4)}`,
      fullName: pForm.fullName.trim(),
      dateOfBirth: pForm.dateOfBirth || '',
      sex: (pForm.sex as Patient['sex']) || 'Other',
      phone: pForm.phone.trim(),
      email: pForm.email?.trim() || '',
      address: pForm.address?.trim() || '',
      allergies: pForm.allergies?.trim() || 'None reported',
      bloodGroup: pForm.bloodGroup?.trim() || '',
      createdAt: editingPatient?.createdAt ?? new Date().toISOString(),
    };
    onSavePatient(saved, !editingPatient);
    setSelectedId(saved.id);
    setPatientModalOpen(false);
  };

  // Eye exam visit form state (supports both create and edit)
  const [vForm, setVForm] = useState({
    specialty: db.settings.specialty as ClinicSpecialty,
    clinician: '',
    chiefComplaint: '',
    clinicalNotes: '',
    vitals: '',
  });
  const openNewVisit = () => {
    setEditingVisit(null);
    setVForm({
      specialty: currentPatientQueue?.visitType ?? db.settings.specialty,
      clinician: currentUser.fullName,
      chiefComplaint: currentPatientQueue?.reason ?? '',
      clinicalNotes: '',
      vitals: '',
    });
    setCompleteQueueOnSave(true);
    setVisitModalOpen(true);
  };
  const openEditVisit = (v: Visit) => {
    setEditingVisit(v);
    setVForm({
      specialty: v.specialty,
      clinician: v.clinician,
      chiefComplaint: v.chiefComplaint,
      clinicalNotes: v.clinicalNotes,
      vitals: v.vitals,
    });
    setVisitModalOpen(true);
  };
  const submitVisit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedPatient || !vForm.chiefComplaint.trim()) return;

    if (editingVisit && onUpdateVisit) {
      onUpdateVisit({
        ...editingVisit,
        specialty: vForm.specialty,
        clinician: vForm.clinician.trim() || currentUser.fullName || 'Attending Optometrist',
        chiefComplaint: vForm.chiefComplaint.trim(),
        clinicalNotes: vForm.clinicalNotes.trim(),
        vitals: vForm.vitals.trim(),
      });
    } else {
      onAddVisit({
        id: generateId('vis'),
        patientId: selectedPatient.id,
        visitDate: new Date().toISOString(),
        specialty: vForm.specialty,
        clinician: vForm.clinician.trim() || currentUser.fullName || 'Attending Optometrist',
        chiefComplaint: vForm.chiefComplaint.trim(),
        clinicalNotes: vForm.clinicalNotes.trim(),
        vitals: vForm.vitals.trim(),
      });
      if (completeQueueOnSave && currentPatientQueue && onCompleteQueueEntry) {
        onCompleteQueueEntry(currentPatientQueue.id);
      }
    }

    setVisitModalOpen(false);
    setEditingVisit(null);
    setActiveSubTab('history');
    setCompleteQueueOnSave(true);
  };

  // Dedicated Eye Clinic prescription form state
  const [rxType, setRxType] = useState<RxType>('spectacle');
  const [rxPrescriber, setRxPrescriber] = useState('');
  const [rxVisitId, setRxVisitId] = useState<string>('');
  const [rxNotes, setRxNotes] = useState('');

  const [specForm, setSpecForm] = useState<SpectacleRxPayload>({
    odSphere: '',
    odCylinder: '',
    odAxis: '',
    odAdd: '',
    osSphere: '',
    osCylinder: '',
    osAxis: '',
    osAdd: '',
    pd: '63 mm',
    lensType: '1.60 High-Index Anti-Reflective',
    expiryMonths: '24',
  });

  const [clForm, setClForm] = useState<ContactLensRxPayload>({
    brand: 'AquaClear Daily Toric (SiHy)',
    wearSchedule: 'Daily Disposable',
    odBaseCurve: '8.5',
    odDiameter: '14.5',
    odPower: '',
    odCylinder: '',
    odAxis: '',
    osBaseCurve: '8.5',
    osDiameter: '14.5',
    osPower: '',
    osCylinder: '',
    osAxis: '',
  });

  const [diagnosis, setDiagnosis] = useState('');
  const [meds, setMeds] = useState<OcularMedicationItem[]>([
    { name: '', eye: 'OU (Both)', dosage: '1 drop', frequency: 'Twice daily', duration: '14 days' },
  ]);

  const openNewRx = () => {
    setRxPrescriber(currentUser.fullName);
    setRxVisitId(patientVisits[0]?.id ?? '');
    setRxNotes('');
    setRxModalOpen(true);
  };

  const submitRx = (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedPatient) return;

    let payload: SpectacleRxPayload | ContactLensRxPayload | OcularMedRxPayload;
    if (rxType === 'spectacle') {
      payload = { ...specForm };
    } else if (rxType === 'contact') {
      payload = { ...clForm };
    } else {
      payload = {
        diagnosis: diagnosis.trim(),
        medications: meds.filter((m) => m.name.trim()),
      };
    }

    onAddPrescription({
      id: generateId('rx'),
      patientId: selectedPatient.id,
      visitId: rxVisitId || undefined,
      rxNumber: `RX-${2041 + db.prescriptions.length}`,
      rxType,
      issuedDate: new Date().toISOString().slice(0, 10),
      prescriber: rxPrescriber.trim() || currentUser.fullName || 'Dr. Samuel Park, OD',
      payload,
      notes: rxNotes.trim(),
    });
    setRxModalOpen(false);
    setActiveSubTab('prescriptions');
    setRxNotes('');
  };

  const inputClass =
    'w-full px-3 py-2 text-[13px] bg-white border border-[#D4DCE2] rounded-md text-[#121C24] focus-brand';
  const labelClass = 'block text-[12px] font-medium text-[#3B4B57] mb-1';

  const hasSelectedAllergy = Boolean(
    selectedPatient?.allergies &&
      selectedPatient.allergies.trim() !== '' &&
      selectedPatient.allergies.toLowerCase() !== 'none reported'
  );
  const selectedAge = selectedPatient ? computeAgeLabel(selectedPatient.dateOfBirth) : null;

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
      {/* Left patient roster */}
      <div className="lg:col-span-4 bg-white border border-[#E3E8EC] rounded-lg overflow-hidden">
        <div className="p-3.5 border-b border-[#E3E8EC] space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-[14px] font-semibold text-[#121C24]">
              Patients ({db.patients.length})
            </h2>
            <button
              type="button"
              onClick={openCreatePatient}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[12px] font-medium text-white bg-brand rounded-md cursor-pointer whitespace-nowrap"
            >
              <UserPlus className="w-3.5 h-3.5" />
              New
            </button>
          </div>
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-[#8A99A6] absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              placeholder="Search name, phone, scan ID (EYE-1041)..."
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && query.trim()) {
                  e.preventDefault();
                  const exact = db.patients.find(
                    (p) => p.patientCode.toLowerCase() === query.trim().toLowerCase()
                  );
                  if (exact) {
                    setSelectedId(exact.id);
                    setQuery('');
                    if (onScanLookup) {
                      onScanLookup(exact.patientCode);
                    }
                  }
                }
              }}
              className="w-full pl-8 pr-8 py-1.5 text-[13px] bg-[#F6F8F9] border border-[#DCE3E8] rounded-md focus-brand"
            />
            <ScanBarcode className="w-3.5 h-3.5 text-brand absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          </div>
          <div className="flex items-center justify-between text-[11.5px] text-[#6B7A87]">
            <span>Sort roster</span>
            <select
              value={rosterSort}
              onChange={(e) => setRosterSort(e.target.value as typeof rosterSort)}
              className="bg-transparent text-[#3B4B57] font-medium cursor-pointer focus:outline-none"
            >
              <option value="last_visit">Recent visit</option>
              <option value="name">Name (A–Z)</option>
              <option value="newest">Newest registered</option>
            </select>
          </div>
        </div>

        <div className="divide-y divide-[#EEF2F5] max-h-[640px] overflow-y-auto">
          {filteredPatients.length === 0 ? (
            <div className="p-6 text-center text-[13px] text-[#6B7A87]">
              No matching patients found.
            </div>
          ) : (
            filteredPatients.map((p) => {
              const active = selectedPatient?.id === p.id;
              const stats = patientStatsMap.get(p.id);
              return (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => {
                    setSelectedId(p.id);
                    setHistoryQuery('');
                  }}
                  className={`w-full text-left px-4 py-3 transition-colors cursor-pointer ${
                    active ? 'bg-brand-soft' : 'hover:bg-[#FAFBFB]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span
                      className={`text-[13px] font-semibold truncate ${
                        active ? 'text-brand' : 'text-[#121C24]'
                      }`}
                    >
                      {p.fullName}
                    </span>
                    <span className="font-mono text-[11px] text-[#6B7A87] shrink-0">
                      {p.patientCode}
                    </span>
                  </div>
                  <div className="mt-0.5 flex items-center justify-between gap-2 text-[11.5px] text-[#556572]">
                    <span className="truncate tabular-nums">
                      {stats?.visitCount ?? 0} exam{stats?.visitCount === 1 ? '' : 's'}
                      {stats?.lastVisitDate ? ` · Last ${formatShortDate(stats.lastVisitDate)}` : ''}
                    </span>
                    {stats && stats.balanceDue > 0 && (
                      <span className="font-mono text-[#B91C1C] font-medium shrink-0 tabular-nums">
                        {formatMoney(stats.balanceDue, cur)} due
                      </span>
                    )}
                  </div>
                </button>
              );
            })
          )}
        </div>
      </div>

      {/* Right detail panel */}
      <div className="lg:col-span-8 space-y-4">
        {!selectedPatient ? (
          <div className="bg-white border border-[#E3E8EC] rounded-lg p-12 text-center">
            <p className="text-[14px] text-[#556572]">
              Select a patient or create a new eye exam record.
            </p>
          </div>
        ) : (
          <>
            {/* Patient profile summary card */}
            <div className="bg-white border border-[#E3E8EC] rounded-lg overflow-hidden">
              <div className="p-5">
                <div className="flex items-start justify-between gap-4 flex-wrap">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2.5 flex-wrap">
                      <h2 className="text-[18px] font-semibold text-[#121C24]">
                        {selectedPatient.fullName}
                      </h2>
                      <span className="font-mono text-[12px] text-[#6B7A87]">
                        {selectedPatient.patientCode}
                      </span>
                    </div>
                    <p className="mt-1 text-[13px] text-[#556572] tabular-nums">
                      {selectedPatient.sex}
                      {selectedAge ? ` · ${selectedAge}` : ''}
                      {selectedPatient.dateOfBirth ? ` (DOB ${selectedPatient.dateOfBirth})` : ''}
                      {selectedPatient.bloodGroup ? ` · ${selectedPatient.bloodGroup}` : ''}
                    </p>
                    <p className="mt-0.5 text-[12.5px] text-[#556572]">
                      {selectedPatient.phone}
                      {selectedPatient.email ? ` · ${selectedPatient.email}` : ''}
                      {selectedPatient.address ? ` · ${selectedPatient.address}` : ''}
                    </p>
                    <p className="mt-1 text-[12px] text-[#6B7A87]">
                      Allergies:{' '}
                      <span
                        className={
                          hasSelectedAllergy
                            ? 'text-[#B91C1C] font-semibold'
                            : 'text-[#121C24] font-medium'
                        }
                      >
                        {selectedPatient.allergies || 'None reported'}
                      </span>
                    </p>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0 flex-wrap">
                    {onCheckIn && !currentPatientQueue && (
                      <button
                        type="button"
                        onClick={() => setCheckInOpen(true)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[12px] font-medium text-white bg-brand rounded-md cursor-pointer whitespace-nowrap"
                      >
                        <Clock className="w-3.5 h-3.5" />
                        Check In
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => onOpenPatientCard(selectedPatient)}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[12px] font-medium bg-white border border-[#D4DCE2] rounded-md text-[#121C24] hover:bg-[#F6F8F9] cursor-pointer whitespace-nowrap"
                    >
                      <IdCard className="w-3.5 h-3.5 text-brand" />
                      ID Card
                    </button>
                    {onPrintPatientRecord && (
                      <button
                        type="button"
                        onClick={() => onPrintPatientRecord(selectedPatient)}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[12px] font-medium bg-white border border-[#D4DCE2] rounded-md text-[#121C24] hover:bg-[#F6F8F9] cursor-pointer whitespace-nowrap"
                      >
                        <Printer className="w-3.5 h-3.5" />
                        Print Record
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={handleExportPatientCsv}
                      title="Export visit history CSV"
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[12px] font-medium bg-white border border-[#D4DCE2] rounded-md text-[#121C24] hover:bg-[#F6F8F9] cursor-pointer whitespace-nowrap"
                    >
                      <Download className="w-3.5 h-3.5" />
                      CSV
                    </button>
                    {permissions.canEditPatient && (
                      <button
                        type="button"
                        onClick={() => openEditPatient(selectedPatient)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[12px] font-medium bg-white border border-[#D4DCE2] rounded-md hover:bg-[#F6F8F9] cursor-pointer whitespace-nowrap"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                        Edit
                      </button>
                    )}
                    {permissions.canDeletePatient && (
                      <button
                        type="button"
                        onClick={() => setDeleteTarget(selectedPatient)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[12px] font-medium text-[#B91C1C] bg-white border border-[#F3C5C5] rounded-md hover:bg-[#FEF2F2] cursor-pointer whitespace-nowrap"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>

                {currentPatientQueue && (
                  <div className="mt-3 pt-3 border-t border-[#EEF2F5] flex items-center justify-between gap-3 flex-wrap text-[12px]">
                    <div className="text-[#556572]">
                      <span
                        className="font-semibold"
                        style={{
                          color:
                            currentPatientQueue.status === 'in_consultation' ? '#0D6E6E' : '#B45309',
                        }}
                      >
                        {currentPatientQueue.status === 'in_consultation' ? 'In Exam' : 'In Queue'}
                      </span>
                      {currentPatientQueue.priority === 'urgent' && (
                        <span className="font-semibold text-[#B91C1C]"> · Urgent</span>
                      )}
                      {' · '}
                      <span className="text-[#121C24] font-medium">
                        {currentPatientQueue.reason}
                      </span>
                      {' · '}
                      <span>Intake by {currentPatientQueue.checkedInBy}</span>
                    </div>
                    {permissions.canAuthorClinicalRecords && onCompleteQueueEntry && (
                      <button
                        type="button"
                        onClick={() => onCompleteQueueEntry(currentPatientQueue.id)}
                        className="inline-flex items-center gap-1 text-[12px] font-medium text-[#15803D] hover:underline cursor-pointer whitespace-nowrap"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        Mark Visit Done
                      </button>
                    )}
                  </div>
                )}
              </div>

              {/* Clean flat 4-cell record summary strip */}
              <div className="grid grid-cols-2 sm:grid-cols-4 border-t border-[#E3E8EC] divide-y sm:divide-y-0 sm:divide-x divide-[#E3E8EC] bg-[#FAFBFB]">
                <div className="px-4 py-2.5">
                  <div className="text-[11px] text-[#6B7A87]">Eye Exams</div>
                  <div className="text-[14px] font-semibold text-[#121C24] font-mono tabular-nums">
                    {patientVisits.length}
                    {patientVisits[0] && (
                      <span className="ml-1.5 font-sans text-[11px] font-normal text-[#6B7A87]">
                        Last {formatShortDate(patientVisits[0].visitDate)}
                      </span>
                    )}
                  </div>
                </div>
                <div className="px-4 py-2.5">
                  <div className="text-[11px] text-[#6B7A87]">Prescriptions</div>
                  <div className="text-[14px] font-semibold text-[#121C24] font-mono tabular-nums">
                    {patientRx.length}
                    {patientRx[0] && (
                      <span className="ml-1.5 font-sans text-[11px] font-normal text-[#6B7A87]">
                        {patientRx[0].rxNumber}
                      </span>
                    )}
                  </div>
                </div>
                <div className="px-4 py-2.5">
                  <div className="text-[11px] text-[#6B7A87]">Check-Ins</div>
                  <div className="text-[14px] font-semibold text-[#121C24] font-mono tabular-nums">
                    {patientQueueHistory.length}
                  </div>
                </div>
                <div className="px-4 py-2.5">
                  <div className="text-[11px] text-[#6B7A87]">Balance Due</div>
                  <div
                    className={`text-[14px] font-semibold font-mono tabular-nums ${
                      patientBalanceDue > 0 ? 'text-[#B91C1C]' : 'text-[#15803D]'
                    }`}
                  >
                    {formatMoney(patientBalanceDue, cur)}
                  </div>
                </div>
              </div>

              {/* Sub-tab bar + authoring buttons */}
              <div className="px-5 py-3 border-t border-[#E3E8EC] flex items-center justify-between gap-4 flex-wrap">
                <div className="flex items-center gap-1 p-1 bg-[#EAEFF2] rounded-md overflow-x-auto">
                  {(
                    [
                      { id: 'history', label: 'Visit History', icon: History },
                      { id: 'visits', label: `Exams (${patientVisits.length})`, icon: Eye },
                      { id: 'prescriptions', label: `Rx (${patientRx.length})`, icon: ClipboardList },
                      { id: 'billing', label: `Invoices (${patientInvoices.length})`, icon: ReceiptText },
                    ] as const
                  ).map((tab) => {
                    const Icon = tab.icon;
                    return (
                      <button
                        key={tab.id}
                        type="button"
                        onClick={() => setActiveSubTab(tab.id)}
                        className={`inline-flex items-center gap-1.5 px-3 py-1 text-[12px] font-medium rounded cursor-pointer whitespace-nowrap ${
                          activeSubTab === tab.id
                            ? 'bg-white text-[#121C24] shadow-xs'
                            : 'text-[#556572]'
                        }`}
                      >
                        <Icon className="w-3.5 h-3.5" />
                        {tab.label}
                      </button>
                    );
                  })}
                </div>

                <div className="flex items-center gap-2">
                  {permissions.canAuthorClinicalRecords ? (
                    <>
                      <button
                        type="button"
                        onClick={openNewVisit}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[12px] font-medium bg-white border border-[#D4DCE2] rounded-md hover:bg-[#F6F8F9] cursor-pointer whitespace-nowrap"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        Log Exam
                      </button>
                      <button
                        type="button"
                        onClick={openNewRx}
                        className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-[12px] font-medium text-white bg-brand rounded-md cursor-pointer whitespace-nowrap"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        New Rx
                      </button>
                    </>
                  ) : (
                    <span className="text-[12px] text-[#6B7A87]">
                      Clinical notes: view &amp; print only
                    </span>
                  )}
                </div>
              </div>
            </div>

            {/* TAB 1: Unified Chronological Visit History */}
            {activeSubTab === 'history' && (
              <div className="bg-white border border-[#E3E8EC] rounded-lg overflow-hidden">
                <div className="px-4 py-3 border-b border-[#E3E8EC] flex items-center justify-between gap-3 flex-wrap">
                  <div className="flex items-center gap-3 text-[12px] flex-wrap">
                    {(
                      [
                        { id: 'all', label: 'All Records' },
                        { id: 'exam', label: 'Exams' },
                        { id: 'rx', label: 'Standalone Rx' },
                        { id: 'checkin', label: 'Check-Ins' },
                        { id: 'invoice', label: 'Invoices' },
                      ] as const
                    ).map((f) => (
                      <button
                        key={f.id}
                        type="button"
                        onClick={() => setHistoryFilter(f.id)}
                        className={`cursor-pointer whitespace-nowrap pb-0.5 ${
                          historyFilter === f.id
                            ? 'text-brand font-semibold border-b-2 border-brand'
                            : 'text-[#556572] hover:text-[#121C24]'
                        }`}
                      >
                        {f.label}
                      </button>
                    ))}
                  </div>
                  <div className="relative w-full sm:w-[230px]">
                    <Search className="w-3.5 h-3.5 text-[#8A99A6] absolute left-2.5 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      placeholder="Filter history..."
                      value={historyQuery}
                      onChange={(e) => setHistoryQuery(e.target.value)}
                      className="w-full pl-8 pr-3 py-1 text-[12px] bg-[#F6F8F9] border border-[#DCE3E8] rounded-md focus-brand"
                    />
                  </div>
                </div>

                {timeline.length === 0 ? (
                  <div className="p-8 text-center text-[13px] text-[#556572]">
                    No visit history entries match the current filter.
                  </div>
                ) : (
                  <div className="divide-y divide-[#EEF2F5]">
                    {timeline.map((item) => {
                      if (item.kind === 'exam' && item.visit) {
                        const v = item.visit;
                        return (
                          <div key={item.id} className="p-4 sm:px-5 space-y-2 hover:bg-[#FAFBFB]">
                            <div className="flex items-start justify-between gap-3">
                              <div className="min-w-0">
                                <div className="flex items-center gap-2 flex-wrap">
                                  <span className="text-[11.5px] font-semibold uppercase tracking-wider text-brand">
                                    Eye Exam
                                  </span>
                                  <span className="text-[12px] text-[#6B7A87] tabular-nums">
                                    · {formatShortDate(v.visitDate)} · {v.clinician}
                                  </span>
                                </div>
                                <div className="mt-1 text-[14px] font-semibold text-[#121C24]">
                                  {v.chiefComplaint}
                                </div>
                              </div>
                              {permissions.canAuthorClinicalRecords && (
                                <div className="flex items-center gap-2 shrink-0">
                                  {onUpdateVisit && (
                                    <button
                                      type="button"
                                      onClick={() => openEditVisit(v)}
                                      className="text-[12px] text-[#556572] hover:text-[#121C24] cursor-pointer"
                                    >
                                      Edit
                                    </button>
                                  )}
                                  {onDeleteVisit && (
                                    <button
                                      type="button"
                                      onClick={() => setDeleteVisitTarget(v)}
                                      className="text-[12px] text-[#6B7A87] hover:text-[#B91C1C] cursor-pointer"
                                    >
                                      Delete
                                    </button>
                                  )}
                                </div>
                              )}
                            </div>
                            <div className="text-[12px] text-[#556572]">
                              {FOCUS_LABELS[v.specialty] || 'Optometry'}
                              {v.vitals && (
                                <span className="font-mono text-[#121C24]"> · {v.vitals}</span>
                              )}
                            </div>
                            {v.clinicalNotes && (
                              <p className="text-[13px] text-[#374151] leading-relaxed">
                                {v.clinicalNotes}
                              </p>
                            )}
                            {item.linkedRx && item.linkedRx.length > 0 && (
                              <div className="pt-2 space-y-1 border-t border-[#EEF2F5]">
                                {item.linkedRx.map((r) => (
                                  <div
                                    key={r.id}
                                    className="flex items-center justify-between gap-2 text-[12px]"
                                  >
                                    <div className="min-w-0 text-[#374151] truncate">
                                      <FileText className="w-3.5 h-3.5 inline mr-1.5 text-brand -mt-0.5" />
                                      <span className="font-mono font-medium text-[#121C24]">
                                        {r.rxNumber}
                                      </span>
                                      <span className="capitalize"> · {r.rxType}: </span>
                                      <span>{summarizePrescription(r)}</span>
                                    </div>
                                    <button
                                      type="button"
                                      onClick={() => onPrintPrescription(selectedPatient, r)}
                                      className="text-brand font-medium hover:underline cursor-pointer shrink-0"
                                    >
                                      Print Rx
                                    </button>
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>
                        );
                      }

                      if (item.kind === 'rx' && item.rx) {
                        const r = item.rx;
                        return (
                          <div
                            key={item.id}
                            className="p-4 sm:px-5 flex items-start justify-between gap-3 hover:bg-[#FAFBFB]"
                          >
                            <div className="min-w-0">
                              <div className="flex items-center gap-2 flex-wrap">
                                <span className="text-[11.5px] font-semibold uppercase tracking-wider text-[#374151]">
                                  Prescription
                                </span>
                                <span className="font-mono text-[12px] text-[#6B7A87] tabular-nums">
                                  · {r.rxNumber} · {r.issuedDate} · {r.prescriber}
                                </span>
                              </div>
                              <div className="mt-1 text-[13px] font-medium text-[#121C24]">
                                {summarizePrescription(r)}
                              </div>
                              {r.notes && (
                                <p className="mt-0.5 text-[12px] text-[#556572]">{r.notes}</p>
                              )}
                            </div>
                            <button
                              type="button"
                              onClick={() => onPrintPrescription(selectedPatient, r)}
                              className="text-[12px] font-medium text-brand hover:underline cursor-pointer shrink-0"
                            >
                              Print Rx
                            </button>
                          </div>
                        );
                      }

                      if (item.kind === 'checkin' && item.queue) {
                        const q = item.queue;
                        const statusMeta = QUEUE_STATUS_META[q.status];
                        return (
                          <div
                            key={item.id}
                            className="px-5 py-3 flex items-center justify-between gap-3 hover:bg-[#FAFBFB] text-[12.5px]"
                          >
                            <div className="min-w-0">
                              <span className="text-[11.5px] font-semibold uppercase tracking-wider text-[#6B7A87]">
                                Check-In
                              </span>
                              <span className="text-[#6B7A87] tabular-nums">
                                {' '}
                                · {formatShortDate(q.checkedInAt)} · Intake: {q.checkedInBy}
                              </span>
                              <div className="text-[#121C24] mt-0.5">
                                {q.reason}
                                <span className="text-[#6B7A87]"> · {q.assignedDoctor}</span>
                              </div>
                            </div>
                            <span
                              className="text-[12px] font-medium shrink-0"
                              style={{ color: statusMeta.color }}
                            >
                              {statusMeta.label}
                            </span>
                          </div>
                        );
                      }

                      if (item.kind === 'invoice' && item.invoice) {
                        const inv = item.invoice;
                        return (
                          <div
                            key={item.id}
                            className="px-5 py-3 flex items-center justify-between gap-3 hover:bg-[#FAFBFB] text-[12.5px]"
                          >
                            <div className="min-w-0">
                              <span className="text-[11.5px] font-semibold uppercase tracking-wider text-[#556572]">
                                Invoice
                              </span>
                              <span className="font-mono text-[#6B7A87] tabular-nums">
                                {' '}
                                · {inv.invoiceNumber} · {formatShortDate(inv.issuedAt)}
                              </span>
                              <div className="text-[#121C24] mt-0.5 truncate">
                                {inv.items.map((li) => li.name).join(', ')}
                              </div>
                            </div>
                            <div className="flex items-center gap-3 shrink-0">
                              <div className="text-right font-mono tabular-nums">
                                <div className="font-medium text-[#121C24]">
                                  {formatMoney(inv.total, cur)}
                                </div>
                                <div
                                  className="text-[11px] font-sans font-medium"
                                  style={{
                                    color:
                                      inv.status === 'paid'
                                        ? '#15803D'
                                        : inv.status === 'partial'
                                          ? '#B45309'
                                          : '#B91C1C',
                                  }}
                                >
                                  {inv.status === 'paid'
                                    ? 'Paid'
                                    : inv.status === 'partial'
                                      ? `${formatMoney(inv.balanceDue, cur)} due`
                                      : 'Unpaid'}
                                </div>
                              </div>
                              {onOpenInvoicePreview && (
                                <button
                                  type="button"
                                  onClick={() => onOpenInvoicePreview(inv)}
                                  className="text-[12px] font-medium text-brand hover:underline cursor-pointer"
                                >
                                  Print
                                </button>
                              )}
                            </div>
                          </div>
                        );
                      }

                      return null;
                    })}
                  </div>
                )}
              </div>
            )}

            {/* TAB 2: Eye Exams Only (with Edit / Delete) */}
            {activeSubTab === 'visits' && (
              <div className="space-y-3">
                {patientVisits.length === 0 ? (
                  <div className="bg-white border border-[#E3E8EC] rounded-lg p-8 text-center text-[13px] text-[#556572]">
                    No eye exams logged yet for {selectedPatient.fullName}.
                  </div>
                ) : (
                  patientVisits.map((v) => {
                    const linkedCount = patientRx.filter((r) => r.visitId === v.id).length;
                    return (
                      <div key={v.id} className="bg-white border border-[#E3E8EC] rounded-lg p-5 space-y-2">
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <div className="text-[14px] font-semibold text-[#121C24]">
                              {v.chiefComplaint}
                            </div>
                            <div className="text-[12px] text-[#556572] mt-0.5 tabular-nums">
                              {formatShortDate(v.visitDate)} · {v.clinician} ·{' '}
                              {FOCUS_LABELS[v.specialty] || 'Optometry'}
                              {linkedCount > 0 ? ` · ${linkedCount} linked Rx` : ''}
                            </div>
                          </div>
                          {permissions.canAuthorClinicalRecords && (
                            <div className="flex items-center gap-1.5 shrink-0">
                              {onUpdateVisit && (
                                <button
                                  type="button"
                                  onClick={() => openEditVisit(v)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 text-[12px] font-medium bg-white border border-[#D4DCE2] rounded hover:bg-[#F6F8F9] cursor-pointer"
                                >
                                  <Edit3 className="w-3 h-3" />
                                  Edit
                                </button>
                              )}
                              {onDeleteVisit && (
                                <button
                                  type="button"
                                  onClick={() => setDeleteVisitTarget(v)}
                                  title="Delete exam entry"
                                  className="p-1.5 text-[#6B7A87] hover:text-[#B91C1C] cursor-pointer"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              )}
                            </div>
                          )}
                        </div>
                        {v.vitals && (
                          <div className="text-[12px] font-mono text-[#556572]">{v.vitals}</div>
                        )}
                        {v.clinicalNotes && (
                          <p className="text-[13px] text-[#374151] leading-relaxed">
                            {v.clinicalNotes}
                          </p>
                        )}
                      </div>
                    );
                  })
                )}
              </div>
            )}

            {/* TAB 3: Prescriptions List */}
            {activeSubTab === 'prescriptions' && (
              <div className="space-y-3">
                {patientRx.length === 0 ? (
                  <div className="bg-white border border-[#E3E8EC] rounded-lg p-8 text-center text-[13px] text-[#556572]">
                    No prescriptions recorded yet for {selectedPatient.fullName}.
                  </div>
                ) : (
                  patientRx.map((rx) => (
                    <div key={rx.id} className="bg-white border border-[#E3E8EC] rounded-lg p-5 space-y-3">
                      <div className="flex items-start justify-between gap-3">
                        <div>
                          <div className="text-[14px] font-semibold text-[#121C24]">
                            {rx.rxType === 'spectacle'
                              ? 'Spectacle / Glasses Prescription'
                              : rx.rxType === 'contact'
                                ? 'Contact Lens Prescription'
                                : 'Ocular Medication Prescription'}
                          </div>
                          <div className="text-[12px] text-[#556572] mt-0.5 tabular-nums">
                            <span className="font-mono">{rx.rxNumber}</span> · {rx.issuedDate} ·{' '}
                            {rx.prescriber}
                          </div>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => onPrintPrescription(selectedPatient, rx)}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[12px] font-medium bg-white border border-[#D4DCE2] rounded-md hover:bg-[#F6F8F9] cursor-pointer whitespace-nowrap"
                          >
                            <Printer className="w-3.5 h-3.5" />
                            Print Rx
                          </button>
                          {permissions.canAuthorClinicalRecords && onDeletePrescription && (
                            <button
                              type="button"
                              onClick={() => setDeleteRxTarget(rx)}
                              title="Delete prescription"
                              className="p-1.5 text-[#6B7A87] hover:text-[#B91C1C] cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </div>

                      {rx.rxType === 'spectacle' && 'odSphere' in rx.payload && (
                        <div className="overflow-x-auto">
                          <table className="w-full text-[12px] font-mono tabular-nums border-collapse border border-[#E3E8EC]">
                            <thead>
                              <tr className="bg-[#FAFBFB] text-[#556572]">
                                <th className="p-2 text-left border border-[#E3E8EC]">Eye</th>
                                <th className="p-2 border border-[#E3E8EC]">SPH</th>
                                <th className="p-2 border border-[#E3E8EC]">CYL</th>
                                <th className="p-2 border border-[#E3E8EC]">AXIS</th>
                                <th className="p-2 border border-[#E3E8EC]">ADD</th>
                              </tr>
                            </thead>
                            <tbody>
                              <tr>
                                <td className="p-2 border border-[#E3E8EC] font-semibold">OD (Right)</td>
                                <td className="p-2 border border-[#E3E8EC] text-center">{rx.payload.odSphere || '—'}</td>
                                <td className="p-2 border border-[#E3E8EC] text-center">{rx.payload.odCylinder || '—'}</td>
                                <td className="p-2 border border-[#E3E8EC] text-center">{rx.payload.odAxis || '—'}</td>
                                <td className="p-2 border border-[#E3E8EC] text-center">{rx.payload.odAdd || '—'}</td>
                              </tr>
                              <tr>
                                <td className="p-2 border border-[#E3E8EC] font-semibold">OS (Left)</td>
                                <td className="p-2 border border-[#E3E8EC] text-center">{rx.payload.osSphere || '—'}</td>
                                <td className="p-2 border border-[#E3E8EC] text-center">{rx.payload.osCylinder || '—'}</td>
                                <td className="p-2 border border-[#E3E8EC] text-center">{rx.payload.osAxis || '—'}</td>
                                <td className="p-2 border border-[#E3E8EC] text-center">{rx.payload.osAdd || '—'}</td>
                              </tr>
                            </tbody>
                          </table>
                          <div className="mt-2 text-[12px] text-[#556572]">
                            PD: <span className="font-mono text-[#121C24]">{rx.payload.pd}</span> · Lens:{' '}
                            {rx.payload.lensType}
                          </div>
                        </div>
                      )}

                      {rx.rxType === 'contact' && 'brand' in rx.payload && (
                        <div className="overflow-x-auto space-y-2">
                          <div className="text-[12px] text-[#556572]">
                            Brand: <span className="text-[#121C24] font-medium">{rx.payload.brand}</span> ·{' '}
                            {rx.payload.wearSchedule}
                          </div>
                          <table className="w-full text-[12px] font-mono tabular-nums border-collapse border border-[#E3E8EC]">
                            <thead>
                              <tr className="bg-[#FAFBFB] text-[#556572]">
                                <th className="p-2 text-left border border-[#E3E8EC]">Eye</th>
                                <th className="p-2 border border-[#E3E8EC]">BC</th>
                                <th className="p-2 border border-[#E3E8EC]">DIA</th>
                                <th className="p-2 border border-[#E3E8EC]">PWR</th>
                                <th className="p-2 border border-[#E3E8EC]">CYL</th>
                                <th className="p-2 border border-[#E3E8EC]">AXIS</th>
                              </tr>
                            </thead>
                            <tbody>
                              <tr>
                                <td className="p-2 border border-[#E3E8EC] font-semibold">OD (Right)</td>
                                <td className="p-2 border border-[#E3E8EC] text-center">{rx.payload.odBaseCurve || '—'}</td>
                                <td className="p-2 border border-[#E3E8EC] text-center">{rx.payload.odDiameter || '—'}</td>
                                <td className="p-2 border border-[#E3E8EC] text-center">{rx.payload.odPower || '—'}</td>
                                <td className="p-2 border border-[#E3E8EC] text-center">{rx.payload.odCylinder || '—'}</td>
                                <td className="p-2 border border-[#E3E8EC] text-center">{rx.payload.odAxis || '—'}</td>
                              </tr>
                              <tr>
                                <td className="p-2 border border-[#E3E8EC] font-semibold">OS (Left)</td>
                                <td className="p-2 border border-[#E3E8EC] text-center">{rx.payload.osBaseCurve || '—'}</td>
                                <td className="p-2 border border-[#E3E8EC] text-center">{rx.payload.osDiameter || '—'}</td>
                                <td className="p-2 border border-[#E3E8EC] text-center">{rx.payload.osPower || '—'}</td>
                                <td className="p-2 border border-[#E3E8EC] text-center">{rx.payload.osCylinder || '—'}</td>
                                <td className="p-2 border border-[#E3E8EC] text-center">{rx.payload.osAxis || '—'}</td>
                              </tr>
                            </tbody>
                          </table>
                        </div>
                      )}

                      {rx.rxType === 'medication' && 'medications' in rx.payload && (
                        <div className="text-[13px] space-y-2">
                          {rx.payload.diagnosis && (
                            <div className="text-[12px] text-[#556572]">
                              Assessment:{' '}
                              <span className="text-[#121C24] font-medium">
                                {rx.payload.diagnosis}
                              </span>
                            </div>
                          )}
                          <ul className="divide-y divide-[#EEF2F5] border-t border-[#EEF2F5] pt-1">
                            {rx.payload.medications.map((m, idx) => (
                              <li
                                key={idx}
                                className="py-1.5 flex items-center justify-between gap-2 text-[12px]"
                              >
                                <span className="font-medium text-[#121C24]">{m.name}</span>
                                <span className="text-[#556572]">
                                  {[m.eye, m.dosage, m.frequency, m.duration]
                                    .filter(Boolean)
                                    .join(' · ')}
                                </span>
                              </li>
                            ))}
                          </ul>
                        </div>
                      )}

                      {rx.notes && (
                        <p className="text-[12px] text-[#556572] pt-2 border-t border-[#EEF2F5]">
                          {rx.notes}
                        </p>
                      )}
                    </div>
                  ))
                )}
              </div>
            )}

            {/* TAB 4: Patient Invoices */}
            {activeSubTab === 'billing' && (
              <div className="bg-white border border-[#E3E8EC] rounded-lg overflow-hidden">
                {patientInvoices.length === 0 ? (
                  <div className="p-8 text-center text-[13px] text-[#556572]">
                    No invoices billed yet for {selectedPatient.fullName}.
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-[13px] border-collapse">
                      <thead>
                        <tr className="border-b border-[#E3E8EC] bg-[#FAFBFB] text-[#556572] text-[12px]">
                          <th className="text-left py-2.5 px-5 font-medium">Invoice</th>
                          <th className="text-left py-2.5 px-4 font-medium">Date</th>
                          <th className="text-left py-2.5 px-4 font-medium">Status</th>
                          <th className="text-right py-2.5 px-4 font-medium">Total</th>
                          <th className="text-right py-2.5 px-4 font-medium">Balance</th>
                          <th className="text-right py-2.5 px-5 font-medium">Action</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#EEF2F5]">
                        {patientInvoices.map((inv) => (
                          <tr key={inv.id} className="hover:bg-[#FAFBFB]">
                            <td className="py-3 px-5 font-mono font-medium text-[#121C24] tabular-nums">
                              {inv.invoiceNumber}
                            </td>
                            <td className="py-3 px-4 text-[#556572] tabular-nums">
                              {formatShortDate(inv.issuedAt)}
                            </td>
                            <td className="py-3 px-4">
                              <span
                                className="text-[12px] font-medium"
                                style={{
                                  color:
                                    inv.status === 'paid'
                                      ? '#15803D'
                                      : inv.status === 'partial'
                                        ? '#B45309'
                                        : '#B91C1C',
                                }}
                              >
                                {inv.status === 'paid'
                                  ? 'Paid'
                                  : inv.status === 'partial'
                                    ? 'Partial'
                                    : 'Unpaid'}
                              </span>
                            </td>
                            <td className="py-3 px-4 text-right font-mono tabular-nums">
                              {formatMoney(inv.total, cur)}
                            </td>
                            <td className="py-3 px-4 text-right font-mono tabular-nums">
                              {formatMoney(inv.balanceDue, cur)}
                            </td>
                            <td className="py-3 px-5 text-right">
                              {onOpenInvoicePreview && (
                                <button
                                  type="button"
                                  onClick={() => onOpenInvoicePreview(inv)}
                                  className="inline-flex items-center gap-1 text-[12px] font-medium text-brand hover:underline cursor-pointer"
                                >
                                  <Printer className="w-3.5 h-3.5" />
                                  Print
                                </button>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            )}
          </>
        )}
      </div>

      {/* Patient CRUD Modal */}
      {patientModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#0F172A]/40 p-4"
          onClick={() => setPatientModalOpen(false)}
        >
          <form
            onSubmit={submitPatient}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-lg bg-white border border-[#D8E0E6] rounded-lg p-6 space-y-4 shadow-xl"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-[16px] font-semibold text-[#121C24]">
                {editingPatient ? 'Edit Patient Profile' : 'New Patient'}
              </h3>
              <button
                type="button"
                onClick={() => setPatientModalOpen(false)}
                className="p-1 text-[#6B7A87] hover:text-[#121C24] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-3.5">
              <div className="col-span-2 sm:col-span-1">
                <label className={labelClass}>Full Name *</label>
                <input
                  required
                  className={inputClass}
                  value={pForm.fullName || ''}
                  onChange={(e) => setPForm({ ...pForm, fullName: e.target.value })}
                />
              </div>
              <div className="col-span-2 sm:col-span-1">
                <label className={labelClass}>Patient ID</label>
                <input
                  className={`${inputClass} font-mono`}
                  value={pForm.patientCode || ''}
                  onChange={(e) => setPForm({ ...pForm, patientCode: e.target.value })}
                />
              </div>
              <div>
                <label className={labelClass}>Phone *</label>
                <input
                  required
                  className={inputClass}
                  value={pForm.phone || ''}
                  onChange={(e) => setPForm({ ...pForm, phone: e.target.value })}
                />
              </div>
              <div>
                <label className={labelClass}>Email</label>
                <input
                  type="email"
                  className={inputClass}
                  value={pForm.email || ''}
                  onChange={(e) => setPForm({ ...pForm, email: e.target.value })}
                />
              </div>
              <div>
                <label className={labelClass}>Date of Birth</label>
                <input
                  type="date"
                  className={inputClass}
                  value={pForm.dateOfBirth || ''}
                  onChange={(e) => setPForm({ ...pForm, dateOfBirth: e.target.value })}
                />
              </div>
              <div>
                <label className={labelClass}>Sex</label>
                <select
                  className={inputClass}
                  value={pForm.sex || 'Female'}
                  onChange={(e) => setPForm({ ...pForm, sex: e.target.value as Patient['sex'] })}
                >
                  <option value="Female">Female</option>
                  <option value="Male">Male</option>
                  <option value="Other">Other</option>
                </select>
              </div>
              <div>
                <label className={labelClass}>Blood Group</label>
                <input
                  className={inputClass}
                  placeholder="e.g. O+"
                  value={pForm.bloodGroup || ''}
                  onChange={(e) => setPForm({ ...pForm, bloodGroup: e.target.value })}
                />
              </div>
              <div>
                <label className={labelClass}>Eye Drop / Preservative Allergies</label>
                <input
                  className={inputClass}
                  placeholder="BAK, sulfacetamide, or None"
                  value={pForm.allergies || ''}
                  onChange={(e) => setPForm({ ...pForm, allergies: e.target.value })}
                />
              </div>
              <div className="col-span-2">
                <label className={labelClass}>Address</label>
                <input
                  className={inputClass}
                  value={pForm.address || ''}
                  onChange={(e) => setPForm({ ...pForm, address: e.target.value })}
                />
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setPatientModalOpen(false)}
                className="px-4 py-2 text-[13px] font-medium bg-white border border-[#D4DCE2] rounded-md cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-2 text-[13px] font-medium text-white bg-brand rounded-md cursor-pointer"
              >
                Save Patient
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Eye Exam Create / Edit Modal */}
      {visitModalOpen && selectedPatient && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#0F172A]/40 p-4"
          onClick={() => {
            setVisitModalOpen(false);
            setEditingVisit(null);
          }}
        >
          <form
            onSubmit={submitVisit}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-lg bg-white border border-[#D8E0E6] rounded-lg p-6 space-y-4 shadow-xl"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-[16px] font-semibold text-[#121C24]">
                {editingVisit
                  ? `Edit Eye Exam — ${selectedPatient.fullName}`
                  : `Log Eye Exam — ${selectedPatient.fullName}`}
              </h3>
              <button
                type="button"
                onClick={() => {
                  setVisitModalOpen(false);
                  setEditingVisit(null);
                }}
                className="p-1 text-[#6B7A87] hover:text-[#121C24] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-3.5">
              <div>
                <label className={labelClass}>Exam Type</label>
                <select
                  className={inputClass}
                  value={vForm.specialty}
                  onChange={(e) => setVForm({ ...vForm, specialty: e.target.value as ClinicSpecialty })}
                >
                  <option value="general_optometry">General Optometry</option>
                  <option value="optical_dispensary">Optical Fitting</option>
                  <option value="retina_glaucoma">Retina &amp; Glaucoma</option>
                  <option value="pediatric_contact">Pediatric &amp; Contact Lens</option>
                </select>
              </div>
              <div>
                <label className={labelClass}>Optometrist</label>
                <input
                  className={inputClass}
                  placeholder="Dr. ..."
                  value={vForm.clinician}
                  onChange={(e) => setVForm({ ...vForm, clinician: e.target.value })}
                />
              </div>
              <div className="col-span-2">
                <label className={labelClass}>Chief Complaint *</label>
                <input
                  required
                  className={inputClass}
                  placeholder="e.g. Blurry distance vision, dry eyes, annual check"
                  value={vForm.chiefComplaint}
                  onChange={(e) => setVForm({ ...vForm, chiefComplaint: e.target.value })}
                />
              </div>
              <div className="col-span-2">
                <label className={labelClass}>VA / IOP / Clinical Readings</label>
                <input
                  className={`${inputClass} font-mono`}
                  placeholder="VA 20/20 OU · IOP 14/15 mmHg · C/D 0.3"
                  value={vForm.vitals}
                  onChange={(e) => setVForm({ ...vForm, vitals: e.target.value })}
                />
              </div>
              <div className="col-span-2">
                <label className={labelClass}>Slit Lamp &amp; Fundus Notes</label>
                <textarea
                  rows={3}
                  className={inputClass}
                  value={vForm.clinicalNotes}
                  onChange={(e) => setVForm({ ...vForm, clinicalNotes: e.target.value })}
                />
              </div>
              {!editingVisit && currentPatientQueue && onCompleteQueueEntry && (
                <label className="col-span-2 flex items-center gap-2 text-[12px] text-[#3B4B57] cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={completeQueueOnSave}
                    onChange={(e) => setCompleteQueueOnSave(e.target.checked)}
                    className="rounded border-[#D4DCE2]"
                  />
                  Mark current queue visit as completed when saving this exam
                </label>
              )}
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => {
                  setVisitModalOpen(false);
                  setEditingVisit(null);
                }}
                className="px-4 py-2 text-[13px] font-medium bg-white border border-[#D4DCE2] rounded-md cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-2 text-[13px] font-medium text-white bg-brand rounded-md cursor-pointer"
              >
                {editingVisit ? 'Update Exam' : 'Save Exam'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Eye Prescription Modal (Spectacle / Contact Lens / Ocular Drops) */}
      {rxModalOpen && selectedPatient && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#0F172A]/40 p-4"
          onClick={() => setRxModalOpen(false)}
        >
          <form
            onSubmit={submitRx}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-2xl max-h-[90vh] overflow-y-auto bg-white border border-[#D8E0E6] rounded-lg p-6 space-y-4 shadow-xl"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-[16px] font-semibold text-[#121C24]">
                New Eye Prescription — {selectedPatient.fullName}
              </h3>
              <button
                type="button"
                onClick={() => setRxModalOpen(false)}
                className="p-1 text-[#6B7A87] hover:text-[#121C24] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex items-center gap-1 p-1 bg-[#EAEFF2] rounded-md">
              {[
                { id: 'spectacle' as const, label: 'Glasses / Spectacle Rx' },
                { id: 'contact' as const, label: 'Contact Lens Rx' },
                { id: 'medication' as const, label: 'Eye Drops / Medication' },
              ].map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => setRxType(m.id)}
                  className={`flex-1 py-1.5 text-[12px] font-medium rounded cursor-pointer whitespace-nowrap ${
                    rxType === m.id ? 'bg-white text-[#121C24] shadow-xs' : 'text-[#556572]'
                  }`}
                >
                  {m.label}
                </button>
              ))}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className={labelClass}>Prescribing Optometrist</label>
                <input
                  className={inputClass}
                  placeholder="Dr. Samuel Park, OD"
                  value={rxPrescriber}
                  onChange={(e) => setRxPrescriber(e.target.value)}
                />
              </div>
              <div>
                <label className={labelClass}>Link to Exam Visit</label>
                <select
                  className={inputClass}
                  value={rxVisitId}
                  onChange={(e) => setRxVisitId(e.target.value)}
                >
                  <option value="">Standalone (no linked exam)</option>
                  {patientVisits.map((v) => (
                    <option key={v.id} value={v.id}>
                      {formatShortDate(v.visitDate)} — {v.chiefComplaint.slice(0, 38)}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {rxType === 'spectacle' && (
              <div className="space-y-3">
                <div className="grid grid-cols-5 gap-2 text-[12px]">
                  <div />
                  <div className="font-medium text-center text-[#556572]">SPH</div>
                  <div className="font-medium text-center text-[#556572]">CYL</div>
                  <div className="font-medium text-center text-[#556572]">AXIS</div>
                  <div className="font-medium text-center text-[#556572]">ADD</div>

                  <div className="flex items-center font-semibold">OD (R)</div>
                  <input className={`${inputClass} font-mono text-center`} placeholder="-1.25" value={specForm.odSphere} onChange={(e) => setSpecForm({ ...specForm, odSphere: e.target.value })} />
                  <input className={`${inputClass} font-mono text-center`} placeholder="-0.50" value={specForm.odCylinder} onChange={(e) => setSpecForm({ ...specForm, odCylinder: e.target.value })} />
                  <input className={`${inputClass} font-mono text-center`} placeholder="180" value={specForm.odAxis} onChange={(e) => setSpecForm({ ...specForm, odAxis: e.target.value })} />
                  <input className={`${inputClass} font-mono text-center`} placeholder="+1.00" value={specForm.odAdd} onChange={(e) => setSpecForm({ ...specForm, odAdd: e.target.value })} />

                  <div className="flex items-center font-semibold">OS (L)</div>
                  <input className={`${inputClass} font-mono text-center`} placeholder="-1.00" value={specForm.osSphere} onChange={(e) => setSpecForm({ ...specForm, osSphere: e.target.value })} />
                  <input className={`${inputClass} font-mono text-center`} placeholder="-0.25" value={specForm.osCylinder} onChange={(e) => setSpecForm({ ...specForm, osCylinder: e.target.value })} />
                  <input className={`${inputClass} font-mono text-center`} placeholder="10" value={specForm.osAxis} onChange={(e) => setSpecForm({ ...specForm, osAxis: e.target.value })} />
                  <input className={`${inputClass} font-mono text-center`} placeholder="+1.00" value={specForm.osAdd} onChange={(e) => setSpecForm({ ...specForm, osAdd: e.target.value })} />
                </div>
                <div className="grid grid-cols-3 gap-3">
                  <div>
                    <label className={labelClass}>PD</label>
                    <input className={`${inputClass} font-mono`} value={specForm.pd} onChange={(e) => setSpecForm({ ...specForm, pd: e.target.value })} />
                  </div>
                  <div className="col-span-2">
                    <label className={labelClass}>Lens Recommendation</label>
                    <input className={inputClass} value={specForm.lensType} onChange={(e) => setSpecForm({ ...specForm, lensType: e.target.value })} />
                  </div>
                </div>
              </div>
            )}

            {rxType === 'contact' && (
              <div className="space-y-3">
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className={labelClass}>Brand / Lens Name</label>
                    <input className={inputClass} value={clForm.brand} onChange={(e) => setClForm({ ...clForm, brand: e.target.value })} />
                  </div>
                  <div>
                    <label className={labelClass}>Wear Schedule</label>
                    <select className={inputClass} value={clForm.wearSchedule} onChange={(e) => setClForm({ ...clForm, wearSchedule: e.target.value })}>
                      <option value="Daily Disposable">Daily Disposable</option>
                      <option value="Bi-Weekly Replacement">Bi-Weekly Replacement</option>
                      <option value="Monthly Replacement">Monthly Replacement</option>
                      <option value="RGP / Specialty">RGP / Specialty</option>
                    </select>
                  </div>
                </div>
                <div className="grid grid-cols-6 gap-2 text-[12px]">
                  <div />
                  <div className="font-medium text-center text-[#556572]">BC</div>
                  <div className="font-medium text-center text-[#556572]">DIA</div>
                  <div className="font-medium text-center text-[#556572]">PWR</div>
                  <div className="font-medium text-center text-[#556572]">CYL</div>
                  <div className="font-medium text-center text-[#556572]">AXIS</div>

                  <div className="flex items-center font-semibold">OD (R)</div>
                  <input className={`${inputClass} font-mono text-center`} placeholder="8.5" value={clForm.odBaseCurve} onChange={(e) => setClForm({ ...clForm, odBaseCurve: e.target.value })} />
                  <input className={`${inputClass} font-mono text-center`} placeholder="14.5" value={clForm.odDiameter} onChange={(e) => setClForm({ ...clForm, odDiameter: e.target.value })} />
                  <input className={`${inputClass} font-mono text-center`} placeholder="-2.25" value={clForm.odPower} onChange={(e) => setClForm({ ...clForm, odPower: e.target.value })} />
                  <input className={`${inputClass} font-mono text-center`} placeholder="-0.75" value={clForm.odCylinder} onChange={(e) => setClForm({ ...clForm, odCylinder: e.target.value })} />
                  <input className={`${inputClass} font-mono text-center`} placeholder="180" value={clForm.odAxis} onChange={(e) => setClForm({ ...clForm, odAxis: e.target.value })} />

                  <div className="flex items-center font-semibold">OS (L)</div>
                  <input className={`${inputClass} font-mono text-center`} placeholder="8.5" value={clForm.osBaseCurve} onChange={(e) => setClForm({ ...clForm, osBaseCurve: e.target.value })} />
                  <input className={`${inputClass} font-mono text-center`} placeholder="14.5" value={clForm.osDiameter} onChange={(e) => setClForm({ ...clForm, osDiameter: e.target.value })} />
                  <input className={`${inputClass} font-mono text-center`} placeholder="-2.00" value={clForm.osPower} onChange={(e) => setClForm({ ...clForm, osPower: e.target.value })} />
                  <input className={`${inputClass} font-mono text-center`} placeholder="-0.75" value={clForm.osCylinder} onChange={(e) => setClForm({ ...clForm, osCylinder: e.target.value })} />
                  <input className={`${inputClass} font-mono text-center`} placeholder="170" value={clForm.osAxis} onChange={(e) => setClForm({ ...clForm, osAxis: e.target.value })} />
                </div>
              </div>
            )}

            {rxType === 'medication' && (
              <div className="space-y-3">
                <div>
                  <label className={labelClass}>Assessment / Diagnosis</label>
                  <input className={inputClass} placeholder="e.g. Dry eye syndrome, allergic conjunctivitis" value={diagnosis} onChange={(e) => setDiagnosis(e.target.value)} />
                </div>
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-[12px] font-medium text-[#3B4B57]">Eye Drops &amp; Medications</span>
                    <button
                      type="button"
                      onClick={() =>
                        setMeds([...meds, { name: '', eye: 'OU (Both)', dosage: '1 drop', frequency: 'Twice daily', duration: '14 days' }])
                      }
                      className="text-[12px] font-medium text-brand hover:underline cursor-pointer"
                    >
                      + Add medication
                    </button>
                  </div>
                  {meds.map((m, idx) => (
                    <div key={idx} className="grid grid-cols-12 gap-2">
                      <input
                        className={`${inputClass} col-span-4`}
                        placeholder="Eye drop / ointment"
                        value={m.name}
                        onChange={(e) => {
                          const next = [...meds];
                          next[idx] = { ...m, name: e.target.value };
                          setMeds(next);
                        }}
                      />
                      <select
                        className={`${inputClass} col-span-2`}
                        value={m.eye}
                        onChange={(e) => {
                          const next = [...meds];
                          next[idx] = { ...m, eye: e.target.value as OcularMedicationItem['eye'] };
                          setMeds(next);
                        }}
                      >
                        <option value="OU (Both)">OU</option>
                        <option value="OD (Right)">OD</option>
                        <option value="OS (Left)">OS</option>
                      </select>
                      <input
                        className={`${inputClass} col-span-2`}
                        placeholder="Dose"
                        value={m.dosage}
                        onChange={(e) => {
                          const next = [...meds];
                          next[idx] = { ...m, dosage: e.target.value };
                          setMeds(next);
                        }}
                      />
                      <input
                        className={`${inputClass} col-span-2`}
                        placeholder="Freq"
                        value={m.frequency}
                        onChange={(e) => {
                          const next = [...meds];
                          next[idx] = { ...m, frequency: e.target.value };
                          setMeds(next);
                        }}
                      />
                      <input
                        className={`${inputClass} col-span-2`}
                        placeholder="Days"
                        value={m.duration}
                        onChange={(e) => {
                          const next = [...meds];
                          next[idx] = { ...m, duration: e.target.value };
                          setMeds(next);
                        }}
                      />
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div>
              <label className={labelClass}>Additional Instructions</label>
              <textarea
                rows={2}
                className={inputClass}
                value={rxNotes}
                onChange={(e) => setRxNotes(e.target.value)}
              />
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setRxModalOpen(false)}
                className="px-4 py-2 text-[13px] font-medium bg-white border border-[#D4DCE2] rounded-md cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-2 text-[13px] font-medium text-white bg-brand rounded-md cursor-pointer"
              >
                Save Prescription
              </button>
            </div>
          </form>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title={`Delete ${deleteTarget?.fullName}?`}
        description="This permanently removes the patient profile along with their logged eye exams, queue history, and prescriptions."
        confirmLabel="Delete Patient"
        destructive
        onCancel={() => setDeleteTarget(null)}
        onConfirm={() => {
          if (deleteTarget) {
            onDeletePatient(deleteTarget.id);
            setDeleteTarget(null);
          }
        }}
      />

      <ConfirmDialog
        open={Boolean(deleteVisitTarget)}
        title="Delete this eye exam entry?"
        description="Linked prescriptions will be kept as standalone records so nothing clinical is lost."
        confirmLabel="Delete Exam"
        destructive
        onCancel={() => setDeleteVisitTarget(null)}
        onConfirm={() => {
          if (deleteVisitTarget && onDeleteVisit) {
            onDeleteVisit(deleteVisitTarget.id);
            setDeleteVisitTarget(null);
          }
        }}
      />

      <ConfirmDialog
        open={Boolean(deleteRxTarget)}
        title={`Delete prescription ${deleteRxTarget?.rxNumber}?`}
        description="This permanently removes the prescription record from the patient's chart."
        confirmLabel="Delete Prescription"
        destructive
        onCancel={() => setDeleteRxTarget(null)}
        onConfirm={() => {
          if (deleteRxTarget && onDeletePrescription) {
            onDeletePrescription(deleteRxTarget.id);
            setDeleteRxTarget(null);
          }
        }}
      />

      {onCheckIn && selectedPatient && (
        <CheckInModal
          open={checkInOpen}
          patients={db.patients}
          users={db.users}
          defaultSpecialty={db.settings.specialty}
          initialPatientId={selectedPatient.id}
          checkedInBy={currentUser.fullName}
          onClose={() => setCheckInOpen(false)}
          onSubmit={onCheckIn}
        />
      )}
    </div>
  );
}
