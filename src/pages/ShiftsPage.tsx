import { useEffect, useMemo, useState } from 'react';
import { Download, LogIn, LogOut, ReceiptText, Search, X } from 'lucide-react';
import type { ClinicDatabase, StaffShift, StaffUser } from '../types/clinic.ts';
import {
  csvEscape,
  downloadTextFile,
  formatDateTime,
  formatMoney,
} from '../lib/db.ts';
import { ROLE_LABELS } from '../lib/permissions.ts';
import {
  canRoleHandleCash,
  computeShiftMetrics,
  formatShiftDuration,
  getOpenShiftForStaff,
  getVarianceMeta,
} from '../lib/shifts.ts';

interface ShiftsPageProps {
  db: ClinicDatabase;
  currentUser: StaffUser;
  canManageAllShifts: boolean;
  onOpenShift: (openingFloat: number, notes: string) => void;
  onCloseShift: (shiftId: string, countedCash: number | undefined, notes: string) => void;
  onOpenBilling?: () => void;
  onToast: (message: string, tone?: 'success' | 'info' | 'error') => void;
}

export function ShiftsPage({
  db,
  currentUser,
  canManageAllShifts,
  onOpenShift,
  onCloseShift,
  onOpenBilling,
  onToast,
}: ShiftsPageProps) {
  const cur = db.settings.currencySymbol || '₦';
  const shifts = db.shifts ?? [];
  const isCashRole = canRoleHandleCash(currentUser.role);
  const myOpenShift = useMemo(
    () => getOpenShiftForStaff(shifts, currentUser.id),
    [shifts, currentUser.id]
  );

  // Live ticker for active shift duration display
  const [nowMs, setNowMs] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(Date.now()), 30000);
    return () => window.clearInterval(timer);
  }, []);

  // Clock-in form state
  const [openingFloatInput, setOpeningFloatInput] = useState('0');
  const [clockInNotes, setClockInNotes] = useState('');

  // History filters
  const [statusFilter, setStatusFilter] = useState<'all' | 'open' | 'closed'>('all');
  const [staffFilter, setStaffFilter] = useState<string>('all');
  const [search, setSearch] = useState('');

  // Close & reconcile modal state
  const [closingShiftId, setClosingShiftId] = useState<string | null>(null);
  const [countedCashInput, setCountedCashInput] = useState('');
  const [closingNotes, setClosingNotes] = useState('');

  // Shift detail drawer/modal
  const [inspectShiftId, setInspectShiftId] = useState<string | null>(null);

  const myOpenMetrics = useMemo(
    () => (myOpenShift ? computeShiftMetrics(db.invoices, myOpenShift) : null),
    [db.invoices, myOpenShift]
  );

  const closingShift = useMemo(
    () => shifts.find((s) => s.id === closingShiftId) ?? null,
    [shifts, closingShiftId]
  );
  const closingMetrics = useMemo(
    () => (closingShift ? computeShiftMetrics(db.invoices, closingShift) : null),
    [db.invoices, closingShift]
  );

  const inspectShift = useMemo(
    () => shifts.find((s) => s.id === inspectShiftId) ?? null,
    [shifts, inspectShiftId]
  );
  const inspectMetrics = useMemo(
    () => (inspectShift ? computeShiftMetrics(db.invoices, inspectShift) : null),
    [db.invoices, inspectShift]
  );

  // Summary metrics
  const teamSummary = useMemo(() => {
    const openShifts = shifts.filter((s) => s.status === 'open');
    const closedShifts = shifts.filter((s) => s.status === 'closed');
    const varianceShifts = closedShifts.filter(
      (s) =>
        canRoleHandleCash(s.staffRole) &&
        s.cashVariance !== undefined &&
        Math.abs(s.cashVariance) >= 0.005
    );
    const todayStr = new Date().toDateString();
    let minutesToday = 0;
    for (const s of shifts) {
      if (new Date(s.clockInAt).toDateString() !== todayStr) continue;
      if (!canManageAllShifts && s.staffId !== currentUser.id) continue;
      const start = new Date(s.clockInAt).getTime();
      const end = s.clockOutAt ? new Date(s.clockOutAt).getTime() : nowMs;
      if (Number.isFinite(start) && Number.isFinite(end) && end > start) {
        minutesToday += Math.floor((end - start) / 60000);
      }
    }
    const hrs = Math.floor(minutesToday / 60);
    const mins = minutesToday % 60;
    return {
      openCount: openShifts.length,
      closedCount: closedShifts.length,
      varianceCount: varianceShifts.length,
      hoursTodayLabel: hrs > 0 ? `${hrs}h ${String(mins).padStart(2, '0')}m` : `${mins}m`,
    };
  }, [shifts, canManageAllShifts, currentUser.id, nowMs]);

  const visibleShifts = useMemo(() => {
    const q = search.trim().toLowerCase();
    return [...shifts]
      .filter((s) => (canManageAllShifts ? true : s.staffId === currentUser.id))
      .filter((s) => (statusFilter === 'all' ? true : s.status === statusFilter))
      .filter((s) => (canManageAllShifts && staffFilter !== 'all' ? s.staffId === staffFilter : true))
      .filter((s) => {
        if (!q) return true;
        return (
          s.staffName.toLowerCase().includes(q) ||
          s.notes.toLowerCase().includes(q) ||
          ROLE_LABELS[s.staffRole].toLowerCase().includes(q)
        );
      })
      .sort((a, b) => new Date(b.clockInAt).getTime() - new Date(a.clockInAt).getTime());
  }, [shifts, canManageAllShifts, statusFilter, staffFilter, search, currentUser.id]);

  const staffFilterOptions = useMemo(() => {
    const map = new Map<string, string>();
    for (const u of db.users) map.set(u.id, u.fullName);
    for (const s of shifts) if (!map.has(s.staffId)) map.set(s.staffId, s.staffName);
    return Array.from(map.entries()).map(([id, name]) => ({ id, name }));
  }, [db.users, shifts]);

  const handleClockInSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const floatVal = isCashRole ? Math.max(0, Number(openingFloatInput) || 0) : 0;
    onOpenShift(Number(floatVal.toFixed(2)), clockInNotes.trim());
    setOpeningFloatInput('0');
    setClockInNotes('');
  };

  const openCloseModal = (shift: StaffShift) => {
    const m = computeShiftMetrics(db.invoices, shift);
    setClosingShiftId(shift.id);
    setCountedCashInput(canRoleHandleCash(shift.staffRole) ? m.expectedCash.toFixed(2) : '');
    setClosingNotes(shift.notes || '');
  };

  const handleConfirmClose = (e: React.FormEvent) => {
    e.preventDefault();
    if (!closingShift) return;
    if (canRoleHandleCash(closingShift.staffRole)) {
      const parsed = Number(countedCashInput);
      if (!Number.isFinite(parsed) || parsed < 0) {
        onToast('Enter a valid counted cash amount (0 or higher).', 'error');
        return;
      }
      onCloseShift(closingShift.id, Number(parsed.toFixed(2)), closingNotes.trim());
    } else {
      onCloseShift(closingShift.id, undefined, closingNotes.trim());
    }
    setClosingShiftId(null);
  };

  const closingIsCash = closingShift ? canRoleHandleCash(closingShift.staffRole) : false;
  const countedCashNum = Math.max(0, Number(countedCashInput) || 0);
  const liveVariance =
    closingShift && closingMetrics && closingIsCash && countedCashInput.trim() !== ''
      ? Number((countedCashNum - closingMetrics.expectedCash).toFixed(2))
      : undefined;
  const liveVarianceMeta = getVarianceMeta(liveVariance);

  const handleExportCsv = () => {
    const header = [
      'Shift ID',
      'Staff Name',
      'Role',
      'Status',
      'Clock In',
      'Clock Out',
      'Duration',
      'Opening Float',
      'Cash Collected',
      'Card Collected',
      'Transfer Collected',
      'Payments',
      'Expected Cash',
      'Counted Cash',
      'Cash Variance',
      'Closed By',
      'Notes',
    ];
    const rows = visibleShifts.map((s) => {
      const m = computeShiftMetrics(db.invoices, s);
      const isCash = canRoleHandleCash(s.staffRole);
      return [
        s.id,
        s.staffName,
        ROLE_LABELS[s.staffRole],
        s.status,
        formatDateTime(s.clockInAt),
        s.clockOutAt ? formatDateTime(s.clockOutAt) : '',
        formatShiftDuration(s.clockInAt, s.clockOutAt, nowMs),
        isCash ? s.openingFloat.toFixed(2) : '',
        isCash ? m.cashTotal.toFixed(2) : '',
        isCash ? m.cardTotal.toFixed(2) : '',
        isCash ? m.transferTotal.toFixed(2) : '',
        isCash ? m.paymentCount : '',
        isCash ? (s.expectedCash ?? m.expectedCash).toFixed(2) : '',
        isCash && s.countedCash !== undefined ? s.countedCash.toFixed(2) : '',
        isCash && s.cashVariance !== undefined ? s.cashVariance.toFixed(2) : '',
        s.closedBy ?? '',
        s.notes,
      ];
    });
    const csv = [header, ...rows]
      .map((line) => line.map((cell) => csvEscape(cell)).join(','))
      .join('\n');
    const dateStamp = new Date().toISOString().slice(0, 10);
    downloadTextFile(csv, `clearview-staff-shifts-${dateStamp}.csv`, 'text/csv;charset=utf-8');
    onToast(`Exported ${visibleShifts.length} shift record(s) to CSV.`);
  };

  return (
    <div className="space-y-5">
      {/* Personal Active Shift / Time Clock */}
      <section className="bg-white border border-[#E3E8EC] rounded-lg overflow-hidden">
        <div className="px-5 py-4 border-b border-[#E3E8EC] flex items-start justify-between gap-4 flex-wrap">
          <div>
            <h2 className="text-[15px] font-semibold text-[#121C24]">
              {myOpenShift ? 'Active Shift' : 'Clock In for Shift'}
            </h2>
            <p className="mt-0.5 text-[12px] text-[#556572]">
              {currentUser.fullName} · {ROLE_LABELS[currentUser.role]}
              {myOpenShift && (
                <>
                  {' '}
                  · Started {formatDateTime(myOpenShift.clockInAt)}
                </>
              )}
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {myOpenShift && isCashRole && onOpenBilling && (
              <button
                type="button"
                onClick={onOpenBilling}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[12px] font-medium bg-white border border-[#D4DCE2] rounded-md text-[#121C24] hover:bg-[#F6F8F9] cursor-pointer whitespace-nowrap"
              >
                <ReceiptText className="w-3.5 h-3.5" />
                Open Billing
              </button>
            )}
            {myOpenShift && (
              <button
                type="button"
                onClick={() => openCloseModal(myOpenShift)}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-[12px] font-medium text-white bg-brand rounded-md cursor-pointer whitespace-nowrap"
              >
                <LogOut className="w-3.5 h-3.5" />
                {isCashRole ? 'Close Shift & Reconcile' : 'Clock Out'}
              </button>
            )}
          </div>
        </div>

        {myOpenShift ? (
          isCashRole && myOpenMetrics ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-[#E3E8EC]">
              <div className="p-4">
                <div className="text-[12px] font-medium text-[#556572]">Elapsed Time</div>
                <div className="mt-1 text-[20px] font-semibold text-[#121C24] font-mono tabular-nums">
                  {formatShiftDuration(myOpenShift.clockInAt, undefined, nowMs)}
                </div>
                <div className="mt-0.5 text-[11px] text-[#6B7A87] font-mono tabular-nums">
                  Opening float {formatMoney(myOpenShift.openingFloat, cur)}
                </div>
              </div>
              <div className="p-4">
                <div className="text-[12px] font-medium text-[#556572]">Cash Collected</div>
                <div className="mt-1 text-[20px] font-semibold text-[#15803D] font-mono tabular-nums">
                  {formatMoney(myOpenMetrics.cashTotal, cur)}
                </div>
                <div className="mt-0.5 text-[11px] text-[#6B7A87] tabular-nums">
                  {myOpenMetrics.paymentCount} payment{myOpenMetrics.paymentCount === 1 ? '' : 's'} linked to this shift
                </div>
              </div>
              <div className="p-4">
                <div className="text-[12px] font-medium text-[#556572]">Expected Cash in Drawer</div>
                <div className="mt-1 text-[20px] font-semibold text-[#121C24] font-mono tabular-nums">
                  {formatMoney(myOpenMetrics.expectedCash, cur)}
                </div>
                <div className="mt-0.5 text-[11px] text-[#6B7A87]">
                  Opening float plus cash receipts
                </div>
              </div>
              <div className="p-4">
                <div className="text-[12px] font-medium text-[#556572]">Card &amp; Transfer</div>
                <div className="mt-1 text-[20px] font-semibold text-[#121C24] font-mono tabular-nums">
                  {formatMoney(myOpenMetrics.cardTotal + myOpenMetrics.transferTotal, cur)}
                </div>
                <div className="mt-0.5 text-[11px] text-[#6B7A87] font-mono tabular-nums">
                  Card {formatMoney(myOpenMetrics.cardTotal, cur)} · Trf{' '}
                  {formatMoney(myOpenMetrics.transferTotal, cur)}
                </div>
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-3 divide-y sm:divide-y-0 sm:divide-x divide-[#E3E8EC]">
              <div className="p-4">
                <div className="text-[12px] font-medium text-[#556572]">Elapsed Time</div>
                <div className="mt-1 text-[20px] font-semibold text-[#121C24] font-mono tabular-nums">
                  {formatShiftDuration(myOpenShift.clockInAt, undefined, nowMs)}
                </div>
              </div>
              <div className="p-4">
                <div className="text-[12px] font-medium text-[#556572]">Clocked In</div>
                <div className="mt-1 text-[15px] font-semibold text-[#121C24] font-mono tabular-nums">
                  {formatDateTime(myOpenShift.clockInAt)}
                </div>
              </div>
              <div className="p-4">
                <div className="text-[12px] font-medium text-[#556572]">Shift Note</div>
                <div className="mt-1 text-[13px] text-[#3B4B57]">
                  {myOpenShift.notes || 'No note recorded.'}
                </div>
              </div>
            </div>
          )
        ) : (
          <form onSubmit={handleClockInSubmit} className="p-5 flex flex-col lg:flex-row lg:items-end gap-4">
            {isCashRole && (
              <div className="w-full lg:w-[220px]">
                <label className="block text-[12px] font-medium text-[#3B4B57] mb-1">
                  Opening Cash Float ({cur})
                </label>
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  value={openingFloatInput}
                  onChange={(e) => setOpeningFloatInput(e.target.value)}
                  className="w-full px-3 py-2 text-[13px] font-mono tabular-nums border border-[#D4DCE2] rounded-md focus-brand"
                />
              </div>
            )}
            <div className="flex-1 min-w-[200px]">
              <label className="block text-[12px] font-medium text-[#3B4B57] mb-1">
                Shift Note (optional)
              </label>
              <input
                type="text"
                placeholder={
                  isCashRole
                    ? 'e.g. Morning reception desk, petty cash intact'
                    : 'e.g. Morning optometry consultations'
                }
                value={clockInNotes}
                onChange={(e) => setClockInNotes(e.target.value)}
                className="w-full px-3 py-2 text-[13px] border border-[#D4DCE2] rounded-md focus-brand"
              />
            </div>
            <button
              type="submit"
              className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-[13px] font-medium text-white bg-brand rounded-md cursor-pointer whitespace-nowrap shrink-0"
            >
              <LogIn className="w-4 h-4" />
              {isCashRole ? 'Clock In & Open Drawer' : 'Clock In'}
            </button>
          </form>
        )}
      </section>

      {/* Summary Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 bg-white border border-[#E3E8EC] rounded-lg divide-y sm:divide-y-0 sm:divide-x divide-[#E3E8EC]">
        <div className="p-4">
          <div className="text-[12px] font-medium text-[#556572]">
            {canManageAllShifts ? 'Currently Clocked In' : 'My Shift Status'}
          </div>
          <div className="mt-1 text-[20px] font-semibold text-[#121C24] font-mono tabular-nums">
            {canManageAllShifts ? teamSummary.openCount : myOpenShift ? 'Open' : 'Off Duty'}
          </div>
          <div className="mt-0.5 text-[11px] text-[#6B7A87]">
            {canManageAllShifts
              ? `Across ${db.users.filter((u) => u.active).length} active staff account(s)`
              : myOpenShift
                ? 'Active payments are linked to this shift'
                : 'Clock in to start tracking time and cash'}
          </div>
        </div>
        <div className="p-4">
          <div className="text-[12px] font-medium text-[#556572]">Hours Logged Today</div>
          <div className="mt-1 text-[20px] font-semibold text-[#121C24] font-mono tabular-nums">
            {teamSummary.hoursTodayLabel}
          </div>
          <div className="mt-0.5 text-[11px] text-[#6B7A87]">
            {canManageAllShifts ? 'All staff shifts started today' : 'Your shifts started today'}
          </div>
        </div>
        <div className="p-4">
          <div className="text-[12px] font-medium text-[#556572]">Closed Shifts</div>
          <div className="mt-1 text-[20px] font-semibold text-[#121C24] font-mono tabular-nums">
            {canManageAllShifts
              ? teamSummary.closedCount
              : shifts.filter((s) => s.staffId === currentUser.id && s.status === 'closed').length}
          </div>
          <div className="mt-0.5 text-[11px] text-[#6B7A87]">Saved shift history</div>
        </div>
        <div className="p-4">
          <div className="text-[12px] font-medium text-[#556572]">Drawer Variances</div>
          <div
            className={`mt-1 text-[20px] font-semibold font-mono tabular-nums ${
              teamSummary.varianceCount > 0 ? 'text-[#B45309]' : 'text-[#15803D]'
            }`}
          >
            {teamSummary.varianceCount}
          </div>
          <div className="mt-0.5 text-[11px] text-[#6B7A87]">
            {teamSummary.varianceCount === 0
              ? 'All closed drawers balanced'
              : 'Closed shifts over or short'}
          </div>
        </div>
      </div>

      {/* Shift History Table */}
      <section className="bg-white border border-[#E3E8EC] rounded-lg overflow-hidden">
        <div className="px-5 py-4 border-b border-[#E3E8EC] flex items-center justify-between gap-3 flex-wrap">
          <div>
            <h2 className="text-[15px] font-semibold text-[#121C24]">
              {canManageAllShifts ? 'All Staff Shifts & Reconciliation Log' : 'My Shift History'}
            </h2>
            <p className="text-[12px] text-[#556572]">
              Per-staff clock-in/out records and end-of-shift cash drawer counts
            </p>
          </div>
          <button
            type="button"
            onClick={handleExportCsv}
            disabled={visibleShifts.length === 0}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[12px] font-medium bg-white border border-[#D4DCE2] rounded-md text-[#121C24] hover:bg-[#F6F8F9] disabled:opacity-50 cursor-pointer whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            Export Shifts CSV
          </button>
        </div>

        <div className="px-5 py-3 border-b border-[#E3E8EC] bg-[#FAFBFB] flex items-center gap-3 flex-wrap">
          <div className="flex items-center gap-1 p-1 bg-[#EAEFF2] rounded-md">
            {(
              [
                { id: 'all', label: 'All' },
                { id: 'open', label: 'Open' },
                { id: 'closed', label: 'Closed' },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setStatusFilter(tab.id)}
                className={`px-3 py-1 text-[12px] font-medium rounded cursor-pointer whitespace-nowrap ${
                  statusFilter === tab.id
                    ? 'bg-white text-[#121C24] shadow-xs'
                    : 'text-[#556572]'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {canManageAllShifts && (
            <select
              value={staffFilter}
              onChange={(e) => setStaffFilter(e.target.value)}
              className="px-3 py-1.5 text-[12px] bg-white border border-[#D4DCE2] rounded-md focus-brand"
            >
              <option value="all">All Staff</option>
              {staffFilterOptions.map((opt) => (
                <option key={opt.id} value={opt.id}>
                  {opt.name}
                </option>
              ))}
            </select>
          )}

          <div className="relative flex-1 min-w-[180px] max-w-[320px]">
            <Search className="w-3.5 h-3.5 text-[#6B7A87] absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              placeholder="Search staff or notes..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="w-full pl-8 pr-3 py-1.5 text-[12px] bg-white border border-[#D4DCE2] rounded-md focus-brand"
            />
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-[13px] border-collapse">
            <thead>
              <tr className="border-b border-[#E3E8EC] bg-[#FAFBFB] text-[#556572] text-[12px]">
                <th className="text-left py-2.5 px-5 font-medium">Staff</th>
                <th className="text-left py-2.5 px-4 font-medium">Clock In / Out</th>
                <th className="text-right py-2.5 px-4 font-medium">Duration</th>
                <th className="text-right py-2.5 px-4 font-medium">Opening Float</th>
                <th className="text-right py-2.5 px-4 font-medium">Collected</th>
                <th className="text-right py-2.5 px-4 font-medium">Expected / Counted</th>
                <th className="text-right py-2.5 px-4 font-medium">Variance</th>
                <th className="text-right py-2.5 px-5 font-medium">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#EEF2F5]">
              {visibleShifts.length === 0 ? (
                <tr>
                  <td colSpan={8} className="py-10 text-center text-[#6B7A87]">
                    No shifts match your current filter. Clock in above to start tracking your first shift.
                  </td>
                </tr>
              ) : (
                visibleShifts.map((s) => {
                  const m = computeShiftMetrics(db.invoices, s);
                  const isCash = canRoleHandleCash(s.staffRole);
                  const expected = s.expectedCash ?? m.expectedCash;
                  const varMeta = getVarianceMeta(s.cashVariance);
                  const canClose =
                    s.status === 'open' && (canManageAllShifts || s.staffId === currentUser.id);
                  return (
                    <tr key={s.id} className="hover:bg-[#FAFBFB]">
                      <td className="py-3 px-5">
                        <div className="font-medium text-[#121C24]">{s.staffName}</div>
                        <div className="text-[11px] text-[#6B7A87]">
                          {ROLE_LABELS[s.staffRole]} ·{' '}
                          <span
                            style={{ color: s.status === 'open' ? '#15803D' : '#556572' }}
                            className="font-medium"
                          >
                            {s.status === 'open' ? 'Open' : 'Closed'}
                          </span>
                        </div>
                      </td>
                      <td className="py-3 px-4 font-mono text-[12px] text-[#3B4B57] tabular-nums whitespace-nowrap">
                        <div>In: {formatDateTime(s.clockInAt)}</div>
                        <div className="text-[#6B7A87]">
                          {s.clockOutAt ? `Out: ${formatDateTime(s.clockOutAt)}` : 'In progress'}
                        </div>
                      </td>
                      <td className="py-3 px-4 text-right font-mono text-[12px] text-[#121C24] tabular-nums whitespace-nowrap">
                        {formatShiftDuration(s.clockInAt, s.clockOutAt, nowMs)}
                      </td>
                      <td className="py-3 px-4 text-right font-mono text-[12px] text-[#3B4B57] tabular-nums whitespace-nowrap">
                        {isCash ? formatMoney(s.openingFloat, cur) : '—'}
                      </td>
                      <td className="py-3 px-4 text-right font-mono text-[12px] tabular-nums whitespace-nowrap">
                        {isCash ? (
                          <div>
                            <div className="font-medium text-[#121C24]">
                              {formatMoney(m.totalCollected, cur)}
                            </div>
                            <div className="text-[11px] text-[#6B7A87]">
                              {m.paymentCount} pmt{m.paymentCount === 1 ? '' : 's'}
                            </div>
                          </div>
                        ) : (
                          '—'
                        )}
                      </td>
                      <td className="py-3 px-4 text-right font-mono text-[12px] tabular-nums whitespace-nowrap">
                        {isCash ? (
                          <div>
                            <div className="text-[#3B4B57]">Exp {formatMoney(expected, cur)}</div>
                            <div className="text-[#6B7A87]">
                              {s.countedCash !== undefined
                                ? `Cnt ${formatMoney(s.countedCash, cur)}`
                                : 'Not counted'}
                            </div>
                          </div>
                        ) : (
                          '—'
                        )}
                      </td>
                      <td className="py-3 px-4 text-right font-mono text-[12px] tabular-nums whitespace-nowrap">
                        {isCash ? (
                          s.status === 'closed' && s.cashVariance !== undefined ? (
                            <span style={{ color: varMeta.color }} className="font-medium">
                              {varMeta.label}
                              {Math.abs(s.cashVariance) >= 0.005
                                ? ` (${s.cashVariance > 0 ? '+' : '-'}${formatMoney(
                                    Math.abs(s.cashVariance),
                                    cur
                                  )})`
                                : ''}
                            </span>
                          ) : (
                            <span className="text-[#6B7A87]">Open</span>
                          )
                        ) : (
                          '—'
                        )}
                      </td>
                      <td className="py-3 px-5 text-right whitespace-nowrap space-x-3">
                        <button
                          type="button"
                          onClick={() => setInspectShiftId(s.id)}
                          className="text-[12px] font-medium text-[#3B4B57] hover:text-[#121C24] hover:underline cursor-pointer"
                        >
                          Details
                        </button>
                        {canClose && (
                          <button
                            type="button"
                            onClick={() => openCloseModal(s)}
                            className="text-[12px] font-medium text-brand hover:underline cursor-pointer"
                          >
                            {isCash ? 'Reconcile' : 'Clock Out'}
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Close Shift & Cash Reconciliation Modal */}
      {closingShift && closingMetrics && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#0F172A]/45 p-4 no-print"
          onClick={() => setClosingShiftId(null)}
        >
          <form
            onSubmit={handleConfirmClose}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md bg-white border border-[#D8E0E6] rounded-lg p-6 shadow-xl space-y-4"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-[16px] font-semibold text-[#121C24]">
                  {closingIsCash ? 'Close Shift & Reconcile Cash' : 'Clock Out'}
                </h3>
                <p className="text-[12px] text-[#556572]">
                  {closingShift.staffName} · {ROLE_LABELS[closingShift.staffRole]} ·{' '}
                  {formatShiftDuration(closingShift.clockInAt, undefined, nowMs)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setClosingShiftId(null)}
                aria-label="Close"
                className="p-1 text-[#6B7A87] hover:text-[#121C24] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {closingIsCash && (
              <>
                <div className="bg-[#F8FAFB] border border-[#E3E8EC] rounded-md p-3.5 space-y-1.5 text-[12px] font-mono tabular-nums">
                  <div className="flex justify-between">
                    <span className="text-[#556572]">Opening Float</span>
                    <span className="text-[#121C24]">{formatMoney(closingShift.openingFloat, cur)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-[#556572]">Cash Payments ({closingMetrics.payments.filter((p) => p.payment.method === 'Cash').length})</span>
                    <span className="text-[#15803D]">{formatMoney(closingMetrics.cashTotal, cur)}</span>
                  </div>
                  <div className="flex justify-between pt-1.5 border-t border-[#E3E8EC] font-semibold text-[13px]">
                    <span className="text-[#121C24]">Expected Cash in Drawer</span>
                    <span className="text-[#121C24]">{formatMoney(closingMetrics.expectedCash, cur)}</span>
                  </div>
                  <div className="flex justify-between pt-1 text-[#6B7A87] text-[11px]">
                    <span>Card: {formatMoney(closingMetrics.cardTotal, cur)}</span>
                    <span>Transfer: {formatMoney(closingMetrics.transferTotal, cur)}</span>
                  </div>
                </div>

                <div>
                  <label className="block text-[12px] font-medium text-[#3B4B57] mb-1">
                    Counted Cash in Drawer ({cur}) *
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    required
                    value={countedCashInput}
                    onChange={(e) => setCountedCashInput(e.target.value)}
                    className="w-full px-3 py-2 text-[13px] font-mono tabular-nums border border-[#D4DCE2] rounded-md focus-brand"
                  />
                </div>

                {liveVariance !== undefined && (
                  <div className="flex items-center justify-between px-3 py-2 text-[13px] bg-[#FAFBFB] border border-[#E3E8EC] rounded-md">
                    <span className="text-[#556572]">Drawer Variance</span>
                    <span
                      style={{ color: liveVarianceMeta.color }}
                      className="font-mono font-semibold tabular-nums"
                    >
                      {liveVarianceMeta.label}
                      {Math.abs(liveVariance) >= 0.005
                        ? ` (${liveVariance > 0 ? '+' : '-'}${formatMoney(
                            Math.abs(liveVariance),
                            cur
                          )})`
                        : ''}
                    </span>
                  </div>
                )}
              </>
            )}

            <div>
              <label className="block text-[12px] font-medium text-[#3B4B57] mb-1">
                Handover / Shift Notes
              </label>
              <textarea
                rows={2}
                value={closingNotes}
                onChange={(e) => setClosingNotes(e.target.value)}
                placeholder={
                  closingIsCash
                    ? 'Explain any variance or note handover details...'
                    : 'Optional end-of-shift summary...'
                }
                className="w-full px-3 py-2 text-[13px] border border-[#D4DCE2] rounded-md focus-brand resize-none"
              />
            </div>

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setClosingShiftId(null)}
                className="px-4 py-2 text-[13px] font-medium bg-white border border-[#D4DCE2] rounded-md cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-2 text-[13px] font-medium text-white bg-brand rounded-md cursor-pointer"
              >
                {closingIsCash ? 'Confirm & Close Shift' : 'Confirm Clock Out'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Shift Details Modal */}
      {inspectShift && inspectMetrics && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#0F172A]/45 p-4 no-print"
          onClick={() => setInspectShiftId(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-2xl bg-white border border-[#D8E0E6] rounded-lg shadow-xl overflow-hidden max-h-[85vh] flex flex-col"
          >
            <div className="px-5 py-4 border-b border-[#E3E8EC] flex items-start justify-between gap-3">
              <div>
                <h3 className="text-[16px] font-semibold text-[#121C24]">
                  Shift Details — {inspectShift.staffName}
                </h3>
                <p className="text-[12px] text-[#556572] font-mono tabular-nums">
                  {ROLE_LABELS[inspectShift.staffRole]} · {formatDateTime(inspectShift.clockInAt)}
                  {inspectShift.clockOutAt ? ` → ${formatDateTime(inspectShift.clockOutAt)}` : ' → Open'} ·{' '}
                  {formatShiftDuration(inspectShift.clockInAt, inspectShift.clockOutAt, nowMs)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setInspectShiftId(null)}
                aria-label="Close"
                className="p-1 text-[#6B7A87] hover:text-[#121C24] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 overflow-y-auto space-y-4">
              {canRoleHandleCash(inspectShift.staffRole) && (
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-[12px] font-mono tabular-nums bg-[#F8FAFB] border border-[#E3E8EC] rounded-md p-3">
                  <div>
                    <div className="text-[#6B7A87]">Float</div>
                    <div className="font-semibold text-[#121C24]">
                      {formatMoney(inspectShift.openingFloat, cur)}
                    </div>
                  </div>
                  <div>
                    <div className="text-[#6B7A87]">Cash</div>
                    <div className="font-semibold text-[#15803D]">
                      {formatMoney(inspectMetrics.cashTotal, cur)}
                    </div>
                  </div>
                  <div>
                    <div className="text-[#6B7A87]">Card</div>
                    <div className="font-semibold text-[#121C24]">
                      {formatMoney(inspectMetrics.cardTotal, cur)}
                    </div>
                  </div>
                  <div>
                    <div className="text-[#6B7A87]">Transfer</div>
                    <div className="font-semibold text-[#121C24]">
                      {formatMoney(inspectMetrics.transferTotal, cur)}
                    </div>
                  </div>
                </div>
              )}

              {inspectShift.notes && (
                <div className="text-[13px] text-[#3B4B57]">
                  <span className="font-medium text-[#121C24]">Notes: </span>
                  {inspectShift.notes}
                </div>
              )}

              {inspectShift.closedBy && (
                <div className="text-[12px] text-[#6B7A87]">
                  Closed by: {inspectShift.closedBy}
                </div>
              )}

              {canRoleHandleCash(inspectShift.staffRole) && (
                <div>
                  <h4 className="text-[13px] font-semibold text-[#121C24] mb-2">
                    Payments Recorded in This Shift ({inspectMetrics.payments.length})
                  </h4>
                  {inspectMetrics.payments.length === 0 ? (
                    <p className="text-[12px] text-[#6B7A87]">
                      {inspectMetrics.paymentCount > 0
                        ? `Summary snapshot recorded ${inspectMetrics.paymentCount} payment(s) totaling ${formatMoney(inspectMetrics.totalCollected, cur)}.`
                        : 'No payments were recorded during this shift.'}
                    </p>
                  ) : (
                    <div className="border border-[#E3E8EC] rounded-md overflow-hidden">
                      <table className="w-full text-[12px] border-collapse">
                        <thead>
                          <tr className="bg-[#FAFBFB] border-b border-[#E3E8EC] text-[#556572]">
                            <th className="text-left py-2 px-3 font-medium">Time</th>
                            <th className="text-left py-2 px-3 font-medium">Invoice</th>
                            <th className="text-left py-2 px-3 font-medium">Patient</th>
                            <th className="text-left py-2 px-3 font-medium">Method</th>
                            <th className="text-right py-2 px-3 font-medium">Amount</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#EEF2F5]">
                          {inspectMetrics.payments.map(({ payment, invoice }) => (
                            <tr key={payment.id}>
                              <td className="py-2 px-3 font-mono tabular-nums text-[#556572]">
                                {new Date(payment.paidAt).toLocaleTimeString([], {
                                  hour: '2-digit',
                                  minute: '2-digit',
                                })}
                              </td>
                              <td className="py-2 px-3 font-mono tabular-nums text-[#121C24]">
                                {invoice.invoiceNumber}
                              </td>
                              <td className="py-2 px-3 text-[#121C24]">{invoice.patientName}</td>
                              <td className="py-2 px-3 text-[#3B4B57]">{payment.method}</td>
                              <td className="py-2 px-3 text-right font-mono tabular-nums font-medium text-[#121C24]">
                                {formatMoney(payment.amount, cur)}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
