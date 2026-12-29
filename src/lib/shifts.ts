import type { Invoice, PaymentRecord, StaffShift } from '../types/clinic.ts';

export interface ShiftMetrics {
  payments: { payment: PaymentRecord; invoice: Invoice }[];
  paymentCount: number;
  cashTotal: number;
  cardTotal: number;
  transferTotal: number;
  totalCollected: number;
  expectedCash: number;
}

export function getOpenShiftForStaff(
  shifts: StaffShift[] | undefined,
  staffId: string
): StaffShift | undefined {
  if (!shifts || !staffId) return undefined;
  return shifts.find((s) => s.staffId === staffId && s.status === 'open');
}

export function canRoleHandleCash(role: StaffShift['staffRole']): boolean {
  return role === 'admin' || role === 'front_desk';
}

/**
 * Computes payment totals belonging to a specific staff shift.
 * Links strictly by `shiftId` so multiple cashiers working the same day
 * are reconciled independently without double-counting.
 */
export function computeShiftMetrics(invoices: Invoice[], shift: StaffShift): ShiftMetrics {
  const payments: { payment: PaymentRecord; invoice: Invoice }[] = [];
  let cashTotal = 0;
  let cardTotal = 0;
  let transferTotal = 0;

  for (const inv of invoices) {
    for (const pay of inv.payments) {
      if (pay.shiftId !== shift.id) continue;
      payments.push({ payment: pay, invoice: inv });
      if (pay.method === 'Cash') {
        cashTotal += pay.amount;
      } else if (pay.method === 'Card') {
        cardTotal += pay.amount;
      } else {
        transferTotal += pay.amount;
      }
    }
  }

  payments.sort(
    (a, b) => new Date(b.payment.paidAt).getTime() - new Date(a.payment.paidAt).getTime()
  );

  // If the shift is closed and has snapshot totals with zero live-linked payments
  // (e.g., historical seed shifts or pruned invoices), preserve the snapshot.
  const useSnapshot =
    shift.status === 'closed' &&
    payments.length === 0 &&
    (shift.paymentCount ?? 0) > 0;

  const finalCash = useSnapshot ? (shift.cashTotal ?? 0) : Number(cashTotal.toFixed(2));
  const finalCard = useSnapshot ? (shift.cardTotal ?? 0) : Number(cardTotal.toFixed(2));
  const finalTransfer = useSnapshot
    ? (shift.transferTotal ?? 0)
    : Number(transferTotal.toFixed(2));
  const finalCount = useSnapshot ? (shift.paymentCount ?? 0) : payments.length;
  const totalCollected = Number((finalCash + finalCard + finalTransfer).toFixed(2));
  const expectedCash = Number(((shift.openingFloat || 0) + finalCash).toFixed(2));

  return {
    payments,
    paymentCount: finalCount,
    cashTotal: finalCash,
    cardTotal: finalCard,
    transferTotal: finalTransfer,
    totalCollected,
    expectedCash,
  };
}

export function formatShiftDuration(startIso: string, endIso?: string, nowMs = Date.now()): string {
  const start = new Date(startIso).getTime();
  const end = endIso ? new Date(endIso).getTime() : nowMs;
  if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) return '0m';
  const totalMinutes = Math.floor((end - start) / 60000);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (hours <= 0) return `${minutes}m`;
  return `${hours}h ${String(minutes).padStart(2, '0')}m`;
}

export function getVarianceMeta(variance: number | undefined): {
  label: string;
  color: string;
} {
  if (variance === undefined || Number.isNaN(variance)) {
    return { label: 'Pending', color: '#6B7A87' };
  }
  if (Math.abs(variance) < 0.005) {
    return { label: 'Balanced', color: '#15803D' };
  }
  if (variance > 0) {
    return { label: 'Over', color: '#1D4ED8' };
  }
  return { label: 'Short', color: '#B91C1C' };
}
