import { useState, useEffect, useCallback, useMemo } from 'react';
import {
  LayoutDashboard,
  Users,
  ReceiptText,
  Package,
  BarChart3,
  Settings,
  Plus,
  Menu,
  X,
  ArrowLeftRight,
  Clock,
  Megaphone,
  Timer,
} from 'lucide-react';
import type {
  ClinicDatabase,
  ClinicSettings,
  InventoryItem,
  Invoice,
  LanConfig,
  NavRoute,
  OutreachCampaign,
  OutreachDefaults,
  OutreachTemplate,
  PaperSize,
  Patient,
  PaymentMethod,
  Prescription,
  QueueEntry,
  QueueStatus,
  StaffShift,
  StaffUser,
  Visit,
} from './types/clinic.ts';
import {
  loadDatabase,
  saveDatabase,
  resetToDemoDatabase,
  startCleanProductionDatabase,
  generateId,
  formatMoney,
} from './lib/db.ts';
import { ROLE_LABELS, ROLE_PERMISSIONS } from './lib/permissions.ts';
import { createDefaultOutreachDefaults } from './lib/outreach.ts';
import {
  canRoleHandleCash,
  computeShiftMetrics,
  formatShiftDuration,
  getOpenShiftForStaff,
  getVarianceMeta,
} from './lib/shifts.ts';
import { DashboardPage } from './pages/DashboardPage.tsx';
import { QueuePage } from './pages/QueuePage.tsx';
import { PatientsPage } from './pages/PatientsPage.tsx';
import { BillingPage } from './pages/BillingPage.tsx';
import { InventoryPage } from './pages/InventoryPage.tsx';
import { OutreachPage } from './pages/OutreachPage.tsx';
import { ShiftsPage } from './pages/ShiftsPage.tsx';
import { ReportsPage } from './pages/ReportsPage.tsx';
import { SettingsPage } from './pages/SettingsPage.tsx';
import { PrintPreviewModal } from './components/PrintPreviewModal.tsx';
import {
  A4InvoiceDocument,
  ThermalReceiptDocument,
  PrescriptionPrintDocument,
  PatientIdCardDocument,
  PatientRecordPrintDocument,
} from './components/InvoiceDocuments.tsx';
import { PatientCardPreviewModal } from './components/PatientCardPreviewModal.tsx';
import { StaffLoginModal } from './components/StaffLoginModal.tsx';
import { FirstRunSetupModal } from './components/FirstRunSetupModal.tsx';
import { ToastStack, type ToastMessage } from './components/Toast.tsx';
import { useBarcodeScanner } from './hooks/useBarcodeScanner.ts';

type PrintPayload =
  | { kind: 'invoice'; paper: PaperSize; invoice: Invoice }
  | { kind: 'prescription'; patient: Patient; rx: Prescription }
  | { kind: 'record'; patient: Patient }
  | { kind: 'card'; patient: Patient }
  | { kind: 'report' };

const NAV_ITEMS: {
  id: NavRoute;
  label: string;
  title: string;
  icon: React.ComponentType<{ className?: string }>;
}[] = [
  { id: 'dashboard', label: 'Dashboard', title: 'Dashboard', icon: LayoutDashboard },
  { id: 'queue', label: 'Queue', title: 'Patient Queue', icon: Clock },
  { id: 'patients', label: 'Patients', title: 'Patients & Eye Exams', icon: Users },
  { id: 'billing', label: 'Billing', title: 'Billing & Invoicing', icon: ReceiptText },
  { id: 'inventory', label: 'Inventory', title: 'Optical Inventory', icon: Package },
  { id: 'outreach', label: 'Outreach', title: 'Patient Outreach & Campaigns', icon: Megaphone },
  { id: 'shifts', label: 'Shifts', title: 'Staff Shifts & Time Clock', icon: Timer },
  { id: 'reports', label: 'Reports', title: 'Reports & Exports', icon: BarChart3 },
  { id: 'settings', label: 'Settings', title: 'Settings', icon: Settings },
];

export default function App() {
  const [db, setDb] = useState<ClinicDatabase>(() => loadDatabase());
  const [currentUserId, setCurrentUserId] = useState<string>(() => {
    const initial = loadDatabase();
    return initial.users.find((u) => u.role === 'admin' && u.active)?.id ?? initial.users[0]?.id ?? '';
  });
  const [route, setRoute] = useState<NavRoute>('settings');
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [loginModalOpen, setLoginModalOpen] = useState(false);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const [previewInvoice, setPreviewInvoice] = useState<Invoice | null>(null);
  const [previewCardPatient, setPreviewCardPatient] = useState<Patient | null>(null);
  const [focusPatientId, setFocusPatientId] = useState<string | null>(null);
  const [billingPatientId, setBillingPatientId] = useState<string | null>(null);
  const [settingsInitialTab, setSettingsInitialTab] = useState<'messaging' | null>(null);
  const [activeQueueEntryId, setActiveQueueEntryId] = useState<string | null>(null);
  const [autoStartConsultNonce, setAutoStartConsultNonce] = useState(0);
  const [printPayload, setPrintPayload] = useState<PrintPayload | null>(null);

  const currentUser = useMemo<StaffUser>(() => {
    return db.users.find((u) => u.id === currentUserId && u.active) ?? db.users[0];
  }, [db.users, currentUserId]);

  const permissions = ROLE_PERMISSIONS[currentUser?.role ?? 'front_desk'];

  const waitingQueueCount = useMemo(
    () => (db.queue ?? []).filter((q) => q.status === 'waiting').length,
    [db.queue]
  );

  const activeQueueEntry = useMemo(
    () => (activeQueueEntryId ? (db.queue ?? []).find((q) => q.id === activeQueueEntryId) ?? null : null),
    [db.queue, activeQueueEntryId]
  );

  const visibleNavItems = useMemo(
    () => NAV_ITEMS.filter((item) => permissions.routes.includes(item.id)),
    [permissions]
  );

  const activeUserShift = useMemo(
    () => (currentUser ? getOpenShiftForStaff(db.shifts, currentUser.id) : undefined),
    [db.shifts, currentUser]
  );

  // Ensure route is always allowed for the signed-in role
  useEffect(() => {
    if (!permissions.routes.includes(route)) {
      setRoute(permissions.routes[0] ?? 'dashboard');
    }
  }, [permissions, route]);

  // Sync dynamic brand accent CSS variable
  useEffect(() => {
    document.documentElement.style.setProperty('--brand-accent', db.settings.accentColor || '#0D6E6E');
  }, [db.settings.accentColor]);

  // Persist every database mutation immediately
  useEffect(() => {
    saveDatabase(db);
  }, [db]);

  // Fast desktop keyboard navigation (Alt + 1..6) restricted to allowed role routes
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!e.altKey) return;
      const idx = Number(e.key) - 1;
      if (idx >= 0 && idx < visibleNavItems.length) {
        e.preventDefault();
        setRoute(visibleNavItems[idx].id);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [visibleNavItems]);

  const pushToast = useCallback((message: string, tone: ToastMessage['tone'] = 'success') => {
    const id = generateId('toast');
    setToasts((prev) => [...prev.slice(-3), { id, tone, message }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 3600);
  }, []);

  const triggerNativePrint = useCallback((payload: PrintPayload) => {
    setPrintPayload(payload);
    document.body.classList.remove(
      'print-paper-a4',
      'print-paper-80mm',
      'print-paper-58mm',
      'print-paper-report',
      'print-paper-card'
    );
    if (payload.kind === 'invoice') {
      document.body.classList.add(
        payload.paper === 'A4'
          ? 'print-paper-a4'
          : payload.paper === '80mm'
            ? 'print-paper-80mm'
            : 'print-paper-58mm'
      );
    } else if (payload.kind === 'prescription' || payload.kind === 'record') {
      document.body.classList.add('print-paper-a4');
    } else if (payload.kind === 'card') {
      document.body.classList.add('print-paper-card');
    } else {
      document.body.classList.add('print-paper-report');
    }

    setTimeout(() => {
      window.print();
    }, 90);
  }, []);

  const handleOpenScannedPatient = useCallback(
    (code: string) => {
      const normalized = code.trim().toLowerCase();
      const patient = db.patients.find((p) => p.patientCode.toLowerCase() === normalized);
      if (!patient) return false;

      setRoute('patients');
      setFocusPatientId(patient.id);
      if (permissions.canAuthorClinicalRecords) {
        setAutoStartConsultNonce((n) => n + 1);
        pushToast(`Opened ${patient.fullName} (${patient.patientCode}) — ready to start consultation`, 'success');
      } else {
        pushToast(`Opened patient chart: ${patient.fullName} (${patient.patientCode})`, 'success');
      }
      return true;
    },
    [db.patients, permissions.canAuthorClinicalRecords, pushToast]
  );

  // Global USB/Bluetooth barcode scan handler for Patient ID cards (e.g. EYE-1041)
  useBarcodeScanner(db.settings.barcodeScannerEnabled && route !== 'billing', (code) => {
    handleOpenScannedPatient(code);
  });

  // State updaters
  const handleUpdateSettings = useCallback((patch: Partial<ClinicSettings>) => {
    setDb((prev) => ({
      ...prev,
      settings: { ...prev.settings, ...patch },
    }));
  }, []);

  const handleUpdateLan = useCallback((patch: Partial<LanConfig>) => {
    setDb((prev) => ({
      ...prev,
      lan: { ...prev.lan, ...patch },
    }));
  }, []);

  const handleSaveUser = useCallback(
    (user: StaffUser, isNew: boolean) => {
      setDb((prev) => ({
        ...prev,
        users: isNew
          ? [...prev.users, user]
          : prev.users.map((u) => (u.id === user.id ? user : u)),
      }));
      pushToast(isNew ? `Added staff account @${user.username}` : `Updated @${user.username}`);
    },
    [pushToast]
  );

  const handleDeleteUser = useCallback(
    (userId: string) => {
      setDb((prev) => ({
        ...prev,
        users: prev.users.filter((u) => u.id !== userId),
      }));
      pushToast('Staff account removed.', 'info');
    },
    [pushToast]
  );

  const handleSwitchUser = useCallback(
    (user: StaffUser) => {
      setCurrentUserId(user.id);
      setDb((prev) => ({
        ...prev,
        users: prev.users.map((u) =>
          u.id === user.id ? { ...u, lastLoginAt: new Date().toISOString() } : u
        ),
      }));
      const nextPerms = ROLE_PERMISSIONS[user.role];
      if (user.role === 'doctor') {
        setRoute('queue');
      } else {
        setRoute((curRoute) => (nextPerms.routes.includes(curRoute) ? curRoute : 'dashboard'));
      }
      pushToast(`Signed in as ${user.fullName} (${ROLE_LABELS[user.role]})`, 'info');
    },
    [pushToast]
  );

  const handleSavePatient = useCallback(
    (patient: Patient, isNew: boolean) => {
      setDb((prev) => ({
        ...prev,
        patients: isNew
          ? [patient, ...prev.patients]
          : prev.patients.map((p) => (p.id === patient.id ? patient : p)),
      }));
      pushToast(isNew ? `Added patient ${patient.fullName}` : `Updated ${patient.fullName}`);
    },
    [pushToast]
  );

  const handleDeletePatient = useCallback(
    (id: string) => {
      setDb((prev) => ({
        ...prev,
        patients: prev.patients.filter((p) => p.id !== id),
        queue: (prev.queue ?? []).filter((q) => q.patientId !== id),
        visits: prev.visits.filter((v) => v.patientId !== id),
        prescriptions: prev.prescriptions.filter((r) => r.patientId !== id),
      }));
      pushToast('Patient record deleted.', 'info');
    },
    [pushToast]
  );

  const handleCheckIn = useCallback(
    (entry: QueueEntry) => {
      setDb((prev) => ({
        ...prev,
        queue: [entry, ...(prev.queue ?? [])],
      }));
      pushToast(`${entry.patientName} checked in and added to doctor's queue.`);
    },
    [pushToast]
  );

  const handleUpdateQueueStatus = useCallback(
    (id: string, status: QueueStatus) => {
      const now = new Date().toISOString();
      setDb((prev) => ({
        ...prev,
        queue: (prev.queue ?? []).map((q) =>
          q.id === id
            ? {
                ...q,
                status,
                startedAt: status === 'in_consultation' ? q.startedAt ?? now : q.startedAt,
                completedAt: status === 'completed' ? now : q.completedAt,
              }
            : q
        ),
      }));
      if (status === 'completed') {
        setActiveQueueEntryId((cur) => (cur === id ? null : cur));
        pushToast('Visit marked completed.');
      } else if (status === 'cancelled') {
        setActiveQueueEntryId((cur) => (cur === id ? null : cur));
        pushToast('Queue entry cancelled.', 'info');
      }
    },
    [pushToast]
  );

  const handleStartConsultation = useCallback(
    (entry: QueueEntry) => {
      const now = new Date().toISOString();
      if (entry.status === 'waiting') {
        setDb((prev) => ({
          ...prev,
          queue: (prev.queue ?? []).map((q) =>
            q.id === entry.id ? { ...q, status: 'in_consultation', startedAt: q.startedAt ?? now } : q
          ),
        }));
      }
      setActiveQueueEntryId(entry.id);
      setFocusPatientId(entry.patientId);
      setAutoStartConsultNonce((n) => n + 1);
      setRoute('patients');
      pushToast(`Consultation started for ${entry.patientName} (${entry.patientCode}).`);
    },
    [pushToast]
  );

  const handleAddVisit = useCallback(
    (visit: Visit) => {
      setDb((prev) => ({
        ...prev,
        visits: [visit, ...prev.visits],
      }));
      pushToast('Eye exam and clinical notes logged.');
    },
    [pushToast]
  );

  const handleUpdateVisit = useCallback(
    (visit: Visit) => {
      setDb((prev) => ({
        ...prev,
        visits: prev.visits.map((v) => (v.id === visit.id ? visit : v)),
      }));
      pushToast('Exam record updated.');
    },
    [pushToast]
  );

  const handleDeleteVisit = useCallback(
    (visitId: string) => {
      setDb((prev) => ({
        ...prev,
        visits: prev.visits.filter((v) => v.id !== visitId),
        prescriptions: prev.prescriptions.map((r) =>
          r.visitId === visitId ? { ...r, visitId: undefined } : r
        ),
      }));
      pushToast('Exam entry removed.', 'info');
    },
    [pushToast]
  );

  const handleAddPrescription = useCallback(
    (rx: Prescription) => {
      setDb((prev) => ({
        ...prev,
        prescriptions: [rx, ...prev.prescriptions],
      }));
      pushToast(`Prescription ${rx.rxNumber} saved.`);
    },
    [pushToast]
  );

  const handleDeletePrescription = useCallback(
    (rxId: string) => {
      setDb((prev) => ({
        ...prev,
        prescriptions: prev.prescriptions.filter((r) => r.id !== rxId),
      }));
      pushToast('Prescription removed.', 'info');
    },
    [pushToast]
  );

  const handleCreateInvoice = useCallback(
    (invoice: Invoice, deductStock: boolean) => {
      setDb((prev) => {
        const nextInventory = deductStock
          ? prev.inventory.map((stockItem) => {
              const billedQty = invoice.items
                .filter((li) => li.itemType === 'inventory' && li.refId === stockItem.id)
                .reduce((sum, li) => sum + li.quantity, 0);
              if (billedQty <= 0) return stockItem;
              return {
                ...stockItem,
                stockQty: Math.max(0, stockItem.stockQty - billedQty),
                updatedAt: new Date().toISOString(),
              };
            })
          : prev.inventory;

        return {
          ...prev,
          inventory: nextInventory,
          invoices: [invoice, ...prev.invoices],
          settings: {
            ...prev.settings,
            nextInvoiceNumber: prev.settings.nextInvoiceNumber + 1,
            updatedAt: new Date().toISOString(),
          },
        };
      });
      pushToast(`Issued ${invoice.invoiceNumber} for ${formatMoney(invoice.total, db.settings.currencySymbol)}`);
    },
    [pushToast, db.settings.currencySymbol]
  );

  const handleRecordPayment = useCallback(
    (invoiceId: string, method: PaymentMethod, amount: number, reference?: string) => {
      const target = db.invoices.find((inv) => inv.id === invoiceId);
      const willPayInFull = target ? target.amountPaid + amount >= target.total - 0.005 : true;
      setDb((prev) => ({
        ...prev,
        invoices: prev.invoices.map((inv) => {
          if (inv.id !== invoiceId) return inv;
          const nextPaid = Number((inv.amountPaid + amount).toFixed(2));
          const nextDue = Number(Math.max(0, inv.total - nextPaid).toFixed(2));
          return {
            ...inv,
            amountPaid: nextPaid,
            balanceDue: nextDue,
            status: nextDue <= 0 ? 'paid' : 'partial',
            payments: [
              ...inv.payments,
              {
                id: generateId('pay'),
                invoiceId,
                paidAt: new Date().toISOString(),
                method,
                amount,
                reference: reference || 'Balance Settlement',
                cashierId: currentUser?.id,
                cashierName: currentUser?.fullName,
                shiftId: activeUserShift?.id,
              },
            ],
          };
        }),
      }));
      pushToast(
        willPayInFull
          ? `Recorded ${formatMoney(amount, db.settings.currencySymbol)} (${method}) — invoice paid.`
          : `Recorded partial payment of ${formatMoney(amount, db.settings.currencySymbol)} (${method}).`
      );
    },
    [db.invoices, db.settings.currencySymbol, pushToast, currentUser, activeUserShift]
  );

  const handleOpenShift = useCallback(
    (openingFloat: number, notes: string) => {
      if (!currentUser) return;
      const existing = getOpenShiftForStaff(db.shifts, currentUser.id);
      if (existing) {
        pushToast('You already have an open shift.', 'info');
        return;
      }
      const nextShift: StaffShift = {
        id: generateId('shf'),
        staffId: currentUser.id,
        staffName: currentUser.fullName,
        staffRole: currentUser.role,
        clockInAt: new Date().toISOString(),
        status: 'open',
        openingFloat: canRoleHandleCash(currentUser.role) ? openingFloat : 0,
        notes,
      };
      setDb((prev) => ({
        ...prev,
        shifts: [nextShift, ...(prev.shifts ?? [])],
      }));
      pushToast(
        canRoleHandleCash(currentUser.role)
          ? `Shift opened with ${formatMoney(nextShift.openingFloat, db.settings.currencySymbol)} float.`
          : `Clocked in for shift at ${new Date(nextShift.clockInAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}.`
      );
    },
    [currentUser, db.shifts, db.settings.currencySymbol, pushToast]
  );

  const handleCloseShift = useCallback(
    (shiftId: string, countedCash: number | undefined, notes: string) => {
      const target = (db.shifts ?? []).find((s) => s.id === shiftId);
      if (!target || target.status === 'closed') return;
      const isCash = canRoleHandleCash(target.staffRole);
      const metrics = computeShiftMetrics(db.invoices, target);
      const variance =
        isCash && countedCash !== undefined
          ? Number((countedCash - metrics.expectedCash).toFixed(2))
          : undefined;
      const closedAt = new Date().toISOString();

      setDb((prev) => ({
        ...prev,
        shifts: (prev.shifts ?? []).map((s) =>
          s.id !== shiftId
            ? s
            : {
                ...s,
                status: 'closed',
                clockOutAt: closedAt,
                notes,
                closedBy: currentUser?.fullName ?? target.staffName,
                ...(isCash
                  ? {
                      cashTotal: metrics.cashTotal,
                      cardTotal: metrics.cardTotal,
                      transferTotal: metrics.transferTotal,
                      paymentCount: metrics.paymentCount,
                      expectedCash: metrics.expectedCash,
                      countedCash,
                      cashVariance: variance,
                    }
                  : {}),
              }
        ),
      }));

      if (isCash) {
        const meta = getVarianceMeta(variance);
        pushToast(
          `Shift closed for ${target.staffName} — ${meta.label}${
            variance !== undefined && Math.abs(variance) >= 0.005
              ? ` (${variance > 0 ? '+' : '-'}${formatMoney(Math.abs(variance), db.settings.currencySymbol)})`
              : ''
          }.`
        );
      } else {
        pushToast(`Clocked out ${target.staffName}.`);
      }
    },
    [db.shifts, db.invoices, db.settings.currencySymbol, currentUser, pushToast]
  );

  const handleSaveInventoryItem = useCallback(
    (item: InventoryItem, isNew: boolean) => {
      setDb((prev) => ({
        ...prev,
        inventory: isNew
          ? [item, ...prev.inventory]
          : prev.inventory.map((i) => (i.id === item.id ? item : i)),
      }));
      pushToast(isNew ? `Added ${item.name} to stock` : `Updated ${item.name}`);
    },
    [pushToast]
  );

  const handleDeleteInventoryItem = useCallback(
    (id: string) => {
      setDb((prev) => ({
        ...prev,
        inventory: prev.inventory.filter((i) => i.id !== id),
      }));
      pushToast('Inventory item removed.', 'info');
    },
    [pushToast]
  );

  const handleAdjustInventoryQty = useCallback((id: string, delta: number) => {
    setDb((prev) => ({
      ...prev,
      inventory: prev.inventory.map((i) =>
        i.id === id
          ? { ...i, stockQty: Math.max(0, i.stockQty + delta), updatedAt: new Date().toISOString() }
          : i
      ),
    }));
  }, []);

  const handleSaveCampaign = useCallback(
    (campaign: OutreachCampaign, isNew: boolean) => {
      setDb((prev) => ({
        ...prev,
        outreachCampaigns: isNew
          ? [campaign, ...(prev.outreachCampaigns ?? [])]
          : (prev.outreachCampaigns ?? []).map((c) => (c.id === campaign.id ? campaign : c)),
      }));
      pushToast(isNew ? `Saved campaign "${campaign.name}".` : `Updated "${campaign.name}".`);
    },
    [pushToast]
  );

  const handleDeleteCampaign = useCallback(
    (campaignId: string) => {
      setDb((prev) => ({
        ...prev,
        outreachCampaigns: (prev.outreachCampaigns ?? []).filter((c) => c.id !== campaignId),
      }));
      pushToast('Campaign deleted.', 'info');
    },
    [pushToast]
  );

  const handleToggleRecipientSent = useCallback(
    (campaignId: string, patientId: string, sent: boolean) => {
      setDb((prev) => ({
        ...prev,
        outreachCampaigns: (prev.outreachCampaigns ?? []).map((c) => {
          if (c.id !== campaignId) return c;
          const sentSet = new Set(c.sentIds);
          const failedSet = new Set(c.failedIds ?? []);
          const nextErrors = { ...(c.deliveryErrors ?? {}) };
          if (sent) {
            sentSet.add(patientId);
            failedSet.delete(patientId);
            delete nextErrors[patientId];
          } else {
            sentSet.delete(patientId);
            failedSet.delete(patientId);
            delete nextErrors[patientId];
          }
          return {
            ...c,
            sentIds: Array.from(sentSet),
            failedIds: Array.from(failedSet),
            deliveryErrors: nextErrors,
          };
        }),
      }));
    },
    []
  );

  const handleApplyBulkDeliveryResults = useCallback(
    (
      campaignId: string,
      results: { patientId: string; status: 'sent' | 'failed' | 'dry_run'; error?: string }[]
    ) => {
      setDb((prev) => ({
        ...prev,
        outreachCampaigns: (prev.outreachCampaigns ?? []).map((c) => {
          if (c.id !== campaignId) return c;
          const sentSet = new Set(c.sentIds);
          const failedSet = new Set(c.failedIds ?? []);
          const nextErrors = { ...(c.deliveryErrors ?? {}) };
          for (const r of results) {
            if (!r.patientId || r.status === 'dry_run') continue;
            if (r.status === 'sent') {
              sentSet.add(r.patientId);
              failedSet.delete(r.patientId);
              delete nextErrors[r.patientId];
            } else {
              failedSet.add(r.patientId);
              nextErrors[r.patientId] = r.error || 'Delivery failed';
            }
          }
          return {
            ...c,
            sentIds: Array.from(sentSet),
            failedIds: Array.from(failedSet),
            deliveryErrors: nextErrors,
          };
        }),
      }));
    },
    []
  );

  const handleSaveTemplate = useCallback(
    (template: OutreachTemplate) => {
      setDb((prev) => ({
        ...prev,
        outreachTemplates: [...(prev.outreachTemplates ?? []), template],
      }));
      pushToast(`Saved template "${template.name}".`);
    },
    [pushToast]
  );

  const handleDeleteTemplate = useCallback(
    (templateId: string) => {
      setDb((prev) => ({
        ...prev,
        outreachTemplates: (prev.outreachTemplates ?? []).filter((t) => t.id !== templateId),
      }));
      pushToast('Custom template removed.', 'info');
    },
    [pushToast]
  );

  const handleUpdateOutreachDefaults = useCallback((patch: Partial<OutreachDefaults>) => {
    setDb((prev) => ({
      ...prev,
      outreachDefaults: {
        ...createDefaultOutreachDefaults(prev.settings.email),
        ...(prev.outreachDefaults ?? {}),
        ...patch,
      },
    }));
  }, []);

  const handleRestoreDatabase = useCallback(
    (next: ClinicDatabase) => {
      const merged: ClinicDatabase = {
        ...next,
        lan: next.lan ?? db.lan,
        users: Array.isArray(next.users) && next.users.length > 0 ? next.users : db.users,
        queue: Array.isArray(next.queue) ? next.queue : db.queue,
        outreachTemplates:
          Array.isArray(next.outreachTemplates) && next.outreachTemplates.length > 0
            ? next.outreachTemplates
            : db.outreachTemplates,
        outreachCampaigns: Array.isArray(next.outreachCampaigns)
          ? next.outreachCampaigns
          : db.outreachCampaigns,
        outreachDefaults: next.outreachDefaults ?? db.outreachDefaults,
      };
      setDb(merged);
      saveDatabase(merged);
      pushToast('Database restored from backup file.');
    },
    [pushToast, db.lan, db.users, db.queue, db.outreachTemplates, db.outreachCampaigns, db.outreachDefaults]
  );

  const handleResetDemo = useCallback(() => {
    const fresh = resetToDemoDatabase();
    setDb(fresh);
    setCurrentUserId(fresh.users[0].id);
    pushToast('Demo dataset restored.', 'info');
  }, [pushToast]);

  const handleStartClean = useCallback(() => {
    const clean = startCleanProductionDatabase(db, true);
    setDb(clean);
    setCurrentUserId('');
    setRoute('dashboard');
    pushToast('Clean production mode ready. Create your Admin account.', 'info');
  }, [db, pushToast]);

  const handleCompleteFirstRunSetup = useCallback(
    ({ clinicPatch, adminUser }: { clinicPatch: Partial<ClinicSettings>; adminUser: StaffUser }) => {
      setDb((prev) => {
        const next: ClinicDatabase = {
          ...prev,
          deploymentMode: 'production',
          needsFirstRunSetup: false,
          users: [adminUser],
          settings: {
            ...prev.settings,
            ...clinicPatch,
          },
          outreachDefaults: prev.outreachDefaults
            ? {
                ...prev.outreachDefaults,
                smtpFrom: clinicPatch.email || prev.outreachDefaults.smtpFrom,
              }
            : undefined,
        };
        saveDatabase(next);
        return next;
      });
      setCurrentUserId(adminUser.id);
      setRoute('dashboard');
      pushToast(`Welcome, ${adminUser.fullName}! Your clean clinic workspace is ready.`);
    },
    [pushToast]
  );

  const activeNav = NAV_ITEMS.find((n) => n.id === route) ?? NAV_ITEMS[0];

  const handleSelectNav = (id: NavRoute) => {
    setRoute(id);
    setMobileNavOpen(false);
  };

  if (db.needsFirstRunSetup || !currentUser) {
    return (
      <>
        <FirstRunSetupModal
          initialSettings={db.settings}
          onComplete={handleCompleteFirstRunSetup}
          onLoadDemo={handleResetDemo}
        />
        <ToastStack
          toasts={toasts}
          onDismiss={(id) => setToasts((prev) => prev.filter((t) => t.id !== id))}
        />
      </>
    );
  }

  return (
    <>
      <div className="min-h-screen flex bg-[#F6F8F9] text-[#121C24] no-print">
        {/* Desktop Sidebar */}
        <aside className="hidden md:flex md:flex-col w-[240px] shrink-0 bg-white border-r border-[#E3E8EC] sticky top-0 h-screen">
          <div className="h-[60px] px-5 flex items-center gap-2.5 border-b border-[#E3E8EC]">
            {db.settings.logoDataUrl ? (
              <img
                src={db.settings.logoDataUrl}
                alt={db.settings.clinicName}
                className="w-7 h-7 object-contain rounded shrink-0"
              />
            ) : (
              <div className="w-7 h-7 rounded bg-brand text-white flex items-center justify-center text-[11px] font-bold shrink-0">
                {(db.settings.clinicName || 'CV').slice(0, 2).toUpperCase()}
              </div>
            )}
            <span className="font-semibold text-[14px] tracking-tight truncate text-[#121C24]">
              {db.settings.clinicName}
            </span>
          </div>

          <nav className="flex-1 p-3 space-y-0.5 overflow-y-auto">
            {visibleNavItems.map((item, idx) => {
              const Icon = item.icon;
              const active = route === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => handleSelectNav(item.id)}
                  title={`Alt+${idx + 1}`}
                  className={`w-full flex items-center justify-between gap-2.5 px-3 py-2 rounded-md text-[13px] font-medium transition-colors cursor-pointer whitespace-nowrap ${
                    active
                      ? 'bg-brand-soft text-brand'
                      : 'text-[#4B5A66] hover:bg-[#F3F6F8] hover:text-[#121C24]'
                  }`}
                >
                  <span className="flex items-center gap-2.5 min-w-0">
                    <Icon className="w-4 h-4 shrink-0" />
                    <span className="truncate">{item.label}</span>
                  </span>
                  {item.id === 'queue' && waitingQueueCount > 0 && (
                    <span
                      className={`font-mono text-[11px] font-semibold tabular-nums ${
                        active ? 'text-brand' : 'text-[#B45309]'
                      }`}
                    >
                      {waitingQueueCount}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>

          {/* Signed-in Staff Profile & Role Switcher */}
          <div className="p-3 border-t border-[#E3E8EC] space-y-2">
            <button
              type="button"
              onClick={() => setLoginModalOpen(true)}
              className="w-full text-left p-2.5 rounded-md hover:bg-[#F3F6F8] transition-colors cursor-pointer flex items-center justify-between gap-2"
            >
              <div className="min-w-0">
                <div className="text-[13px] font-medium text-[#121C24] truncate">
                  {currentUser.fullName}
                </div>
                <div className="text-[11px] text-[#6B7A87] truncate">
                  {ROLE_LABELS[currentUser.role]} ·{' '}
                  {db.lan.mode === 'host'
                    ? 'Host PC'
                    : db.lan.mode === 'client'
                      ? 'Client PC'
                      : 'Standalone'}
                </div>
                <div
                  className="text-[11px] truncate mt-0.5 font-mono tabular-nums"
                  style={{ color: activeUserShift ? '#15803D' : '#6B7A87' }}
                >
                  {activeUserShift
                    ? `Clocked in · ${formatShiftDuration(activeUserShift.clockInAt)}`
                    : 'Not clocked in'}
                </div>
              </div>
              <ArrowLeftRight className="w-3.5 h-3.5 text-[#6B7A87] shrink-0" />
            </button>
          </div>
        </aside>

        {/* Mobile Drawer */}
        {mobileNavOpen && (
          <div
            className="fixed inset-0 z-50 md:hidden bg-[#0F172A]/40"
            onClick={() => setMobileNavOpen(false)}
          >
            <aside
              className="w-[248px] h-full bg-white border-r border-[#E3E8EC] flex flex-col"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="h-[60px] px-5 flex items-center justify-between border-b border-[#E3E8EC]">
                <span className="font-semibold text-[14px] truncate">{db.settings.clinicName}</span>
                <button
                  type="button"
                  onClick={() => setMobileNavOpen(false)}
                  className="p-1 text-[#556572]"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <nav className="flex-1 p-3 space-y-1">
                {visibleNavItems.map((item) => {
                  const Icon = item.icon;
                  const active = route === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => handleSelectNav(item.id)}
                      className={`w-full flex items-center gap-2.5 px-3 py-2.5 rounded-md text-[14px] font-medium ${
                        active ? 'bg-brand-soft text-brand' : 'text-[#4B5A66]'
                      }`}
                    >
                      <Icon className="w-4 h-4" />
                      {item.label}
                    </button>
                  );
                })}
              </nav>
              <div className="p-3 border-t border-[#E3E8EC]">
                <button
                  type="button"
                  onClick={() => {
                    setMobileNavOpen(false);
                    setLoginModalOpen(true);
                  }}
                  className="w-full text-left p-2.5 rounded-md bg-[#F6F8F9] text-[13px] font-medium text-[#121C24]"
                >
                  Switch Staff ({ROLE_LABELS[currentUser.role]})
                </button>
              </div>
            </aside>
          </div>
        )}

        {/* Main Workspace */}
        <div className="flex-1 flex flex-col min-w-0">
          <header className="h-[60px] bg-white border-b border-[#E3E8EC] px-4 md:px-6 flex items-center justify-between gap-4 sticky top-0 z-30">
            <div className="flex items-center gap-3 min-w-0">
              <button
                type="button"
                onClick={() => setMobileNavOpen(true)}
                aria-label="Open menu"
                className="md:hidden p-1.5 text-[#4B5A66] hover:bg-[#F3F6F8] rounded-md"
              >
                <Menu className="w-5 h-5" />
              </button>
              <h1 className="text-[16px] font-semibold text-[#121C24] truncate">
                {activeNav.title}
              </h1>
            </div>

            <div className="flex items-center gap-3 shrink-0">
              {route !== 'billing' && permissions.canCreateInvoices && (
                <button
                  type="button"
                  onClick={() => setRoute('billing')}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-[13px] font-medium text-white bg-brand rounded-md cursor-pointer whitespace-nowrap"
                >
                  <Plus className="w-4 h-4" />
                  New Invoice
                </button>
              )}
            </div>
          </header>

          <main className="flex-1 p-4 md:p-6 max-w-[1440px] w-full mx-auto">
            {route === 'dashboard' && (
              <DashboardPage
                db={db}
                permissions={permissions}
                onNavigate={setRoute}
                onOpenPrintPreview={(inv) => setPreviewInvoice(inv)}
                onStartQueueExam={
                  permissions.canAuthorClinicalRecords ? handleStartConsultation : undefined
                }
              />
            )}

            {route === 'queue' && (
              <QueuePage
                db={db}
                currentUser={currentUser}
                permissions={permissions}
                onCheckIn={handleCheckIn}
                onUpdateQueueStatus={handleUpdateQueueStatus}
                onStartConsultation={handleStartConsultation}
                onOpenPatient={(patientId) => {
                  setFocusPatientId(patientId);
                  setRoute('patients');
                }}
                onSendToBilling={
                  permissions.canCreateInvoices
                    ? (patientId) => {
                        setBillingPatientId(patientId);
                        setRoute('billing');
                      }
                    : undefined
                }
                onToast={pushToast}
              />
            )}

            {route === 'patients' && (
              <PatientsPage
                db={db}
                currentUser={currentUser}
                permissions={permissions}
                focusPatientId={focusPatientId}
                autoStartConsultNonce={autoStartConsultNonce}
                activeQueueEntry={activeQueueEntry}
                onSavePatient={handleSavePatient}
                onDeletePatient={handleDeletePatient}
                onAddVisit={handleAddVisit}
                onUpdateVisit={handleUpdateVisit}
                onDeleteVisit={handleDeleteVisit}
                onAddPrescription={handleAddPrescription}
                onDeletePrescription={handleDeletePrescription}
                onCheckIn={handleCheckIn}
                onCompleteQueueEntry={(queueId) => handleUpdateQueueStatus(queueId, 'completed')}
                onPrintPrescription={(patient, rx) =>
                  triggerNativePrint({ kind: 'prescription', patient, rx })
                }
                onPrintPatientRecord={(patient) =>
                  triggerNativePrint({ kind: 'record', patient })
                }
                onOpenPatientCard={(patient) => setPreviewCardPatient(patient)}
                onOpenInvoicePreview={(inv) => setPreviewInvoice(inv)}
                onScanLookup={handleOpenScannedPatient}
                onToast={pushToast}
              />
            )}

            {route === 'billing' && permissions.canCreateInvoices && (
              <BillingPage
                db={db}
                currentUser={currentUser}
                activeShift={activeUserShift}
                canReconcileCashier={permissions.canReconcileCashier}
                initialPatientId={billingPatientId}
                onConsumeInitialPatient={() => setBillingPatientId(null)}
                onCreateInvoice={handleCreateInvoice}
                onRecordPayment={handleRecordPayment}
                onOpenPrintPreview={(inv) => setPreviewInvoice(inv)}
                onOpenShifts={() => setRoute('shifts')}
                onToast={pushToast}
              />
            )}

            {route === 'inventory' && (
              <InventoryPage
                db={db}
                canManage={permissions.canManageInventory}
                onSaveItem={handleSaveInventoryItem}
                onDeleteItem={handleDeleteInventoryItem}
                onAdjustQty={handleAdjustInventoryQty}
                onToast={pushToast}
              />
            )}

            {route === 'outreach' && permissions.canSendOutreach && (
              <OutreachPage
                db={db}
                currentUser={currentUser}
                onSaveCampaign={handleSaveCampaign}
                onDeleteCampaign={handleDeleteCampaign}
                onToggleRecipientSent={handleToggleRecipientSent}
                onApplyBulkDeliveryResults={handleApplyBulkDeliveryResults}
                onSaveTemplate={handleSaveTemplate}
                onDeleteTemplate={handleDeleteTemplate}
                onOpenMessagingSettings={
                  permissions.canManageSettings
                    ? () => {
                        setSettingsInitialTab('messaging');
                        setRoute('settings');
                      }
                    : undefined
                }
                onToast={pushToast}
              />
            )}

            {route === 'shifts' && (
              <ShiftsPage
                db={db}
                currentUser={currentUser}
                canManageAllShifts={permissions.canManageAllShifts}
                onOpenShift={handleOpenShift}
                onCloseShift={handleCloseShift}
                onOpenBilling={permissions.canCreateInvoices ? () => setRoute('billing') : undefined}
                onToast={pushToast}
              />
            )}

            {route === 'reports' && permissions.canViewReports && (
              <ReportsPage
                db={db}
                onPrintReport={() => triggerNativePrint({ kind: 'report' })}
                onToast={pushToast}
              />
            )}

            {route === 'settings' && permissions.canManageSettings && (
              <SettingsPage
                db={db}
                currentUser={currentUser}
                initialTab={settingsInitialTab}
                onConsumeInitialTab={() => setSettingsInitialTab(null)}
                onUpdateSettings={handleUpdateSettings}
                onUpdateLan={handleUpdateLan}
                onUpdateOutreachDefaults={handleUpdateOutreachDefaults}
                onSaveUser={handleSaveUser}
                onDeleteUser={handleDeleteUser}
                onRestoreDatabase={handleRestoreDatabase}
                onStartClean={handleStartClean}
                onResetDemo={handleResetDemo}
                onPrintSample={(paper, inv) =>
                  triggerNativePrint({ kind: 'invoice', paper, invoice: inv })
                }
                onToast={pushToast}
              />
            )}
          </main>
        </div>

        <PrintPreviewModal
          open={Boolean(previewInvoice)}
          onClose={() => setPreviewInvoice(null)}
          settings={db.settings}
          invoice={previewInvoice ?? db.invoices[0]}
          initialPaper={
            db.settings.defaultCheckoutPrint === 'prompt'
              ? db.settings.defaultPaperSize
              : db.settings.defaultCheckoutPrint
          }
          onTriggerPrint={(paper, inv) =>
            triggerNativePrint({ kind: 'invoice', paper, invoice: inv })
          }
        />

        <PatientCardPreviewModal
          open={Boolean(previewCardPatient)}
          onClose={() => setPreviewCardPatient(null)}
          settings={db.settings}
          patient={previewCardPatient}
          onPrintCard={(patient) => triggerNativePrint({ kind: 'card', patient })}
          onStartConsultation={
            permissions.canAuthorClinicalRecords
              ? (patient) => handleOpenScannedPatient(patient.patientCode)
              : undefined
          }
        />

        <StaffLoginModal
          open={loginModalOpen}
          users={db.users}
          currentUser={currentUser}
          isProduction={db.deploymentMode === 'production'}
          onClose={() => setLoginModalOpen(false)}
          onSwitchUser={handleSwitchUser}
        />

        <ToastStack
          toasts={toasts}
          onDismiss={(id) => setToasts((prev) => prev.filter((t) => t.id !== id))}
        />
      </div>

      {/* Dedicated OS Print Output Container */}
      <div id="print-root">
        {printPayload?.kind === 'invoice' &&
          (printPayload.paper === 'A4' ? (
            <A4InvoiceDocument settings={db.settings} invoice={printPayload.invoice} />
          ) : (
            <ThermalReceiptDocument
              settings={db.settings}
              invoice={printPayload.invoice}
              width={printPayload.paper}
            />
          ))}

        {printPayload?.kind === 'prescription' && (
          <PrescriptionPrintDocument
            settings={db.settings}
            patient={printPayload.patient}
            rx={printPayload.rx}
          />
        )}

        {printPayload?.kind === 'card' && (
          <PatientIdCardDocument
            settings={db.settings}
            patient={printPayload.patient}
          />
        )}

        {printPayload?.kind === 'record' && (
          <PatientRecordPrintDocument
            settings={db.settings}
            patient={printPayload.patient}
            visits={db.visits.filter((v) => v.patientId === printPayload.patient.id)}
            prescriptions={db.prescriptions.filter((r) => r.patientId === printPayload.patient.id)}
            invoices={db.invoices.filter((i) => i.patientId === printPayload.patient.id)}
          />
        )}

        {printPayload?.kind === 'report' && (
          <div className="p-6 text-[#121C24] text-[13px] space-y-4">
            <div className="border-b border-[#E3E8EC] pb-3 flex justify-between items-end">
              <div>
                <h2 className="text-[18px] font-bold">{db.settings.clinicName} — Summary Report</h2>
                <p className="text-[#556572]">{db.settings.address} · {db.settings.phone}</p>
              </div>
              <div className="font-mono text-[12px] text-[#556572]">
                {new Date().toLocaleDateString()}
              </div>
            </div>
            <table className="w-full border-collapse text-[12px]">
              <thead>
                <tr className="border-b border-[#121C24]">
                  <th className="text-left py-2">Invoice</th>
                  <th className="text-left py-2">Patient</th>
                  <th className="text-left py-2">Status</th>
                  <th className="text-right py-2">Total</th>
                  <th className="text-right py-2">Paid</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E3E8EC]">
                {db.invoices.map((inv) => (
                  <tr key={inv.id}>
                    <td className="py-1.5 font-mono">{inv.invoiceNumber}</td>
                    <td className="py-1.5">{inv.patientName}</td>
                    <td className="py-1.5 capitalize">{inv.status}</td>
                    <td className="py-1.5 text-right font-mono">{formatMoney(inv.total, db.settings.currencySymbol)}</td>
                    <td className="py-1.5 text-right font-mono">{formatMoney(inv.amountPaid, db.settings.currencySymbol)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </>
  );
}
