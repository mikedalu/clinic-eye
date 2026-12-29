import { useState, useMemo, useRef, useEffect } from 'react';
import {
  Search,
  Plus,
  Minus,
  Trash2,
  Printer,
  ScanBarcode,
  Banknote,
  Download,
  X,
} from 'lucide-react';
import type {
  ClinicDatabase,
  Invoice,
  InvoiceLineItem,
  PaymentMethod,
  StaffShift,
  StaffUser,
} from '../types/clinic.ts';
import {
  csvEscape,
  downloadTextFile,
  formatDateTime,
  formatMoney,
  formatShortDate,
  generateId,
} from '../lib/db.ts';
import { getExpiryInfo } from '../lib/expiry.ts';
import { computeShiftMetrics, formatShiftDuration } from '../lib/shifts.ts';
import { useBarcodeScanner } from '../hooks/useBarcodeScanner.ts';

interface BillingPageProps {
  db: ClinicDatabase;
  currentUser: StaffUser;
  activeShift?: StaffShift;
  canReconcileCashier: boolean;
  initialPatientId?: string | null;
  onConsumeInitialPatient?: () => void;
  onCreateInvoice: (invoice: Invoice, deductStock: boolean) => void;
  onRecordPayment: (
    invoiceId: string,
    method: PaymentMethod,
    amount: number,
    reference?: string
  ) => void;
  onOpenPrintPreview: (invoice: Invoice) => void;
  onOpenShifts?: () => void;
  onToast: (message: string, tone?: 'success' | 'error' | 'info') => void;
}

function isSameLocalDay(iso: string, refDate: Date): boolean {
  const d = new Date(iso);
  return (
    d.getFullYear() === refDate.getFullYear() &&
    d.getMonth() === refDate.getMonth() &&
    d.getDate() === refDate.getDate()
  );
}

function localDateKey(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function BillingPage({
  db,
  currentUser,
  activeShift,
  canReconcileCashier,
  initialPatientId,
  onConsumeInitialPatient,
  onCreateInvoice,
  onRecordPayment,
  onOpenPrintPreview,
  onOpenShifts,
  onToast,
}: BillingPageProps) {
  const cur = db.settings.currencySymbol || '₦';
  const [view, setView] = useState<'pos' | 'history' | 'shift'>('pos');
  const [catalogFilter, setCatalogFilter] = useState<'all' | 'services' | 'inventory'>('all');
  const [search, setSearch] = useState('');
  const [invoiceSearch, setInvoiceSearch] = useState('');
  const [invoiceStatusFilter, setInvoiceStatusFilter] = useState<'all' | 'open' | 'paid'>('all');
  const [shiftCashierFilter, setShiftCashierFilter] = useState<string>('all');
  const [patientId, setPatientId] = useState<string>('');
  const [cart, setCart] = useState<InvoiceLineItem[]>([]);
  const [discountType, setDiscountType] = useState<'amount' | 'percent'>('amount');
  const [discountValue, setDiscountValue] = useState<number>(0);
  const [applyTax, setApplyTax] = useState<boolean>(db.settings.taxEnabled);
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('Cash');
  const [paymentAmountOverride, setPaymentAmountOverride] = useState<string>('');
  const [notes, setNotes] = useState('');
  const searchRef = useRef<HTMLInputElement>(null);

  // Collect Payment modal state
  const [collectTarget, setCollectTarget] = useState<Invoice | null>(null);
  const [collectMethod, setCollectMethod] = useState<PaymentMethod>('Cash');
  const [collectAmount, setCollectAmount] = useState<string>('');
  const [collectCashTendered, setCollectCashTendered] = useState<string>('');
  const [collectReference, setCollectReference] = useState<string>('');

  // Pre-select patient when sent from the Queue page "Bill" action
  useEffect(() => {
    if (initialPatientId) {
      setPatientId(initialPatientId);
      setView('pos');
      onConsumeInitialPatient?.();
    }
  }, [initialPatientId, onConsumeInitialPatient]);

  const addItemToCart = (item: Omit<InvoiceLineItem, 'id' | 'lineTotal'>) => {
    setCart((prev) => {
      const idx = prev.findIndex(
        (li) => li.itemType === item.itemType && li.refId === item.refId && li.name === item.name
      );
      if (idx >= 0) {
        const next = [...prev];
        const qty = next[idx].quantity + 1;
        next[idx] = { ...next[idx], quantity: qty, lineTotal: Number((qty * next[idx].unitPrice).toFixed(2)) };
        return next;
      }
      return [
        ...prev,
        {
          ...item,
          id: generateId('li'),
          lineTotal: Number((item.quantity * item.unitPrice).toFixed(2)),
        },
      ];
    });
  };

  // USB / Bluetooth keyboard-wedge barcode scan adds item directly to cart
  useBarcodeScanner(db.settings.barcodeScannerEnabled && view === 'pos' && !collectTarget, (code) => {
    const match = db.inventory.find(
      (i) => i.barcode === code || i.sku.toLowerCase() === code.toLowerCase()
    );
    if (match) {
      const exp = getExpiryInfo(match.expiryDate);
      if (exp.isExpired) {
        onToast(`${match.name} is ${exp.label} (batch ${match.batchNumber || '—'}) — remove from shelf.`, 'error');
        return;
      }
      addItemToCart({
        itemType: 'inventory',
        refId: match.id,
        name: match.name,
        sku: match.sku,
        quantity: 1,
        unitPrice: match.sellingPrice,
      });
      if (exp.bucket === 'critical') {
        onToast(`Added ${match.name} — expires soon (${exp.label}).`, 'info');
      } else {
        onToast(`Added ${match.name} via barcode scan`, 'success');
      }
    } else {
      onToast(`Barcode "${code}" not found in inventory`, 'info');
    }
  });

  // Cashier Shift metrics & today's payment ledger
  const activeShiftMetrics = useMemo(
    () => (activeShift ? computeShiftMetrics(db.invoices, activeShift) : null),
    [db.invoices, activeShift]
  );

  const shiftSummary = useMemo(() => {
    const now = new Date();
    const paymentsToday: {
      id: string;
      invoice: Invoice;
      paidAt: string;
      method: PaymentMethod;
      amount: number;
      reference: string;
      cashierId?: string;
      cashierName: string;
      shiftId?: string;
    }[] = [];

    const cashierNames = new Set<string>();
    let cashTotal = 0;
    let cashCount = 0;
    let cardTotal = 0;
    let cardCount = 0;
    let transferTotal = 0;
    let transferCount = 0;
    let openInvoicesCount = 0;
    let openBalancesTotal = 0;

    for (const inv of db.invoices) {
      if (inv.balanceDue > 0) {
        openInvoicesCount += 1;
        openBalancesTotal += inv.balanceDue;
      }
      for (const pay of inv.payments) {
        if (!isSameLocalDay(pay.paidAt, now)) continue;
        const cashierLabel = pay.cashierName || 'Unassigned';
        cashierNames.add(cashierLabel);

        if (shiftCashierFilter === 'my_shift') {
          if (!activeShift || pay.shiftId !== activeShift.id) continue;
        } else if (shiftCashierFilter !== 'all') {
          if (cashierLabel !== shiftCashierFilter) continue;
        }

        paymentsToday.push({
          id: pay.id,
          invoice: inv,
          paidAt: pay.paidAt,
          method: pay.method,
          amount: pay.amount,
          reference: pay.reference,
          cashierId: pay.cashierId,
          cashierName: cashierLabel,
          shiftId: pay.shiftId,
        });
        if (pay.method === 'Cash') {
          cashTotal += pay.amount;
          cashCount += 1;
        } else if (pay.method === 'Card') {
          cardTotal += pay.amount;
          cardCount += 1;
        } else {
          transferTotal += pay.amount;
          transferCount += 1;
        }
      }
    }

    paymentsToday.sort((a, b) => new Date(b.paidAt).getTime() - new Date(a.paidAt).getTime());

    return {
      totalCollected: Number((cashTotal + cardTotal + transferTotal).toFixed(2)),
      paymentCount: paymentsToday.length,
      cashTotal: Number(cashTotal.toFixed(2)),
      cashCount,
      cardTotal: Number(cardTotal.toFixed(2)),
      cardCount,
      transferTotal: Number(transferTotal.toFixed(2)),
      transferCount,
      openInvoicesCount,
      openBalancesTotal: Number(openBalancesTotal.toFixed(2)),
      paymentsToday,
      cashierOptions: Array.from(cashierNames).sort(),
    };
  }, [db.invoices, shiftCashierFilter, activeShift]);

  const handleExportShiftCsv = () => {
    const today = localDateKey(new Date());
    const header = [
      'Date & Time',
      'Invoice #',
      'Patient',
      'Patient ID',
      'Cashier',
      'Shift ID',
      'Method',
      'Amount',
      'Reference',
      'Invoice Status',
    ];
    const rows = shiftSummary.paymentsToday.map((p) => [
      formatDateTime(p.paidAt),
      p.invoice.invoiceNumber,
      p.invoice.patientName,
      p.invoice.patientCode || 'Walk-in',
      p.cashierName,
      p.shiftId ?? '',
      p.method,
      p.amount.toFixed(2),
      p.reference,
      p.invoice.status,
    ]);
    const summaryRows = [
      [],
      ['SUMMARY', today, '', '', '', '', 'Cash', shiftSummary.cashTotal.toFixed(2), `${shiftSummary.cashCount} payment(s)`, ''],
      ['SUMMARY', today, '', '', '', '', 'Card', shiftSummary.cardTotal.toFixed(2), `${shiftSummary.cardCount} payment(s)`, ''],
      ['SUMMARY', today, '', '', '', '', 'Transfer', shiftSummary.transferTotal.toFixed(2), `${shiftSummary.transferCount} payment(s)`, ''],
      ['TOTAL', today, '', '', '', '', 'All Methods', shiftSummary.totalCollected.toFixed(2), `${shiftSummary.paymentCount} payment(s)`, ''],
    ];
    const csv = [...[header], ...rows, ...summaryRows]
      .map((line) => line.map((cell) => csvEscape(cell)).join(','))
      .join('\n');

    downloadTextFile(csv, `clearview-cashier-shift-${today}.csv`, 'text/csv;charset=utf-8');
    onToast(`Exported cashier shift CSV for ${today}`);
  };

  const catalog = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list: {
      key: string;
      itemType: 'service' | 'inventory';
      refId: string;
      name: string;
      sku: string;
      subtitle: string;
      unitPrice: number;
      stockQty?: number;
      barcode?: string;
      expiryLabel?: string;
      expiryColor?: string;
      isExpired?: boolean;
    }[] = [];

    if (catalogFilter === 'all' || catalogFilter === 'services') {
      for (const s of db.services) {
        list.push({
          key: `srv-${s.id}`,
          itemType: 'service',
          refId: s.id,
          name: s.name,
          sku: s.code,
          subtitle: `${s.category} service`,
          unitPrice: s.unitPrice,
        });
      }
    }
    if (catalogFilter === 'all' || catalogFilter === 'inventory') {
      for (const i of db.inventory) {
        const exp = getExpiryInfo(i.expiryDate);
        list.push({
          key: `inv-${i.id}`,
          itemType: 'inventory',
          refId: i.id,
          name: i.name,
          sku: i.sku,
          barcode: i.barcode,
          subtitle: `${i.stockQty} ${i.unit} in stock`,
          unitPrice: i.sellingPrice,
          stockQty: i.stockQty,
          expiryLabel: exp.isAlert ? exp.label : undefined,
          expiryColor: exp.isAlert ? exp.color : undefined,
          isExpired: exp.isExpired,
        });
      }
    }

    if (!q) return list;
    return list.filter(
      (x) =>
        x.name.toLowerCase().includes(q) ||
        x.sku.toLowerCase().includes(q) ||
        (x.barcode && x.barcode.includes(q))
    );
  }, [db.services, db.inventory, catalogFilter, search]);

  const filteredInvoices = useMemo(() => {
    const q = invoiceSearch.trim().toLowerCase();
    return db.invoices.filter((inv) => {
      if (invoiceStatusFilter === 'open' && inv.balanceDue <= 0) return false;
      if (invoiceStatusFilter === 'paid' && inv.balanceDue > 0) return false;
      if (!q) return true;
      return (
        inv.invoiceNumber.toLowerCase().includes(q) ||
        inv.patientName.toLowerCase().includes(q) ||
        inv.patientCode.toLowerCase().includes(q)
      );
    });
  }, [db.invoices, invoiceSearch, invoiceStatusFilter]);

  const totals = useMemo(() => {
    const subtotal = Number(cart.reduce((s, li) => s + li.lineTotal, 0).toFixed(2));
    const discountAmount = Number(
      Math.min(
        subtotal,
        discountType === 'percent' ? (subtotal * Math.max(0, discountValue)) / 100 : Math.max(0, discountValue)
      ).toFixed(2)
    );
    const taxable = Math.max(0, subtotal - discountAmount);
    const taxAmount = applyTax ? Number(((taxable * db.settings.taxRate) / 100).toFixed(2)) : 0;
    const total = Number((taxable + taxAmount).toFixed(2));
    return { subtotal, discountAmount, taxAmount, total };
  }, [cart, discountType, discountValue, applyTax, db.settings.taxRate]);

  const enteredPaymentRaw =
    paymentAmountOverride.trim() === '' ? null : Math.max(0, Number(paymentAmountOverride) || 0);
  const posChangeDue =
    paymentMethod === 'Cash' && enteredPaymentRaw !== null && totals.total > 0 && enteredPaymentRaw > totals.total
      ? Number((enteredPaymentRaw - totals.total).toFixed(2))
      : 0;
  const posRemainingDue =
    enteredPaymentRaw !== null && totals.total > 0 && enteredPaymentRaw < totals.total
      ? Number((totals.total - enteredPaymentRaw).toFixed(2))
      : 0;

  const updateCartQty = (id: string, delta: number) => {
    setCart((prev) =>
      prev
        .map((li) => {
          if (li.id !== id) return li;
          const qty = li.quantity + delta;
          if (qty <= 0) return null;
          return { ...li, quantity: qty, lineTotal: Number((qty * li.unitPrice).toFixed(2)) };
        })
        .filter((x): x is InvoiceLineItem => x !== null)
    );
  };

  const handleCheckout = () => {
    if (cart.length === 0) {
      onToast('Add at least one service or item to issue an invoice.', 'error');
      return;
    }

    const patient = db.patients.find((p) => p.id === patientId) ?? null;
    const paidRaw =
      paymentAmountOverride.trim() === '' ? totals.total : Math.max(0, Number(paymentAmountOverride) || 0);
    const amountPaid = Number(Math.min(totals.total, paidRaw).toFixed(2));
    const balanceDue = Number(Math.max(0, totals.total - amountPaid).toFixed(2));
    const status = balanceDue <= 0 ? 'paid' : amountPaid > 0 ? 'partial' : 'unpaid';
    const invId = generateId('bill');
    const invoiceNumber = `${db.settings.invoicePrefix}${db.settings.nextInvoiceNumber}`;

    const invoice: Invoice = {
      id: invId,
      invoiceNumber,
      patientId: patient?.id ?? null,
      patientName: patient?.fullName ?? 'Walk-in Patient',
      patientCode: patient?.patientCode ?? '',
      issuedAt: new Date().toISOString(),
      items: cart,
      subtotal: totals.subtotal,
      discountType,
      discountValue,
      discountAmount: totals.discountAmount,
      taxEnabled: applyTax,
      taxLabel: db.settings.taxLabel,
      taxRate: applyTax ? db.settings.taxRate : 0,
      taxAmount: totals.taxAmount,
      total: totals.total,
      amountPaid,
      balanceDue,
      status,
      payments:
        amountPaid > 0
          ? [
              {
                id: generateId('pay'),
                invoiceId: invId,
                paidAt: new Date().toISOString(),
                method: paymentMethod,
                amount: amountPaid,
                reference: `${paymentMethod} · ${currentUser.fullName}`,
                cashierId: currentUser.id,
                cashierName: currentUser.fullName,
                shiftId: activeShift?.id,
              },
            ]
          : [],
      notes: notes.trim(),
    };

    onCreateInvoice(invoice, db.settings.autoDeductStock);
    setCart([]);
    setDiscountValue(0);
    setPaymentAmountOverride('');
    setNotes('');
    onOpenPrintPreview(invoice);
  };

  const openCollectModal = (inv: Invoice) => {
    setCollectTarget(inv);
    setCollectMethod('Cash');
    setCollectAmount(inv.balanceDue.toFixed(2));
    setCollectCashTendered('');
    setCollectReference('');
  };

  const handleConfirmCollectPayment = (e: React.FormEvent) => {
    e.preventDefault();
    if (!collectTarget) return;
    const parsed = Number(collectAmount);
    if (!Number.isFinite(parsed) || parsed <= 0) {
      onToast('Enter a valid payment amount greater than zero.', 'error');
      return;
    }
    const applied = Number(Math.min(collectTarget.balanceDue, parsed).toFixed(2));
    const refLabel = collectReference.trim()
      ? `${collectReference.trim()} · ${currentUser.fullName}`
      : `Balance Settlement · ${currentUser.fullName}`;

    onRecordPayment(collectTarget.id, collectMethod, applied, refLabel);
    setCollectTarget(null);
  };

  const collectAmountNum = Math.max(0, Number(collectAmount) || 0);
  const collectCashNum = Math.max(0, Number(collectCashTendered) || 0);
  const collectChangeDue =
    collectMethod === 'Cash' && collectCashTendered.trim() !== '' && collectCashNum > collectAmountNum
      ? Number((collectCashNum - collectAmountNum).toFixed(2))
      : 0;

  const nextInvoiceLabel = `${db.settings.invoicePrefix}${db.settings.nextInvoiceNumber}`;

  return (
    <div className="space-y-4">
      {/* Cashier Shift Summary Strip */}
      {canReconcileCashier && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 bg-white border border-[#E3E8EC] rounded-lg divide-y sm:divide-y-0 sm:divide-x divide-[#E3E8EC]">
          <button
            type="button"
            onClick={() => setView('shift')}
            className="p-4 text-left hover:bg-[#FAFBFB] transition-colors cursor-pointer"
          >
            <div className="text-[12px] font-medium text-[#556572]">Collected Today</div>
            <div className="mt-1 text-[20px] font-semibold text-[#121C24] font-mono tabular-nums">
              {formatMoney(shiftSummary.totalCollected, cur)}
            </div>
            <div className="mt-0.5 text-[11px] text-[#6B7A87] tabular-nums">
              {shiftSummary.paymentCount} payment{shiftSummary.paymentCount === 1 ? '' : 's'} received
            </div>
          </button>

          <button
            type="button"
            onClick={() => setView('shift')}
            className="p-4 text-left hover:bg-[#FAFBFB] transition-colors cursor-pointer"
          >
            <div className="text-[12px] font-medium text-[#556572]">Cash in Drawer</div>
            <div className="mt-1 text-[20px] font-semibold text-[#15803D] font-mono tabular-nums">
              {formatMoney(shiftSummary.cashTotal, cur)}
            </div>
            <div className="mt-0.5 text-[11px] text-[#6B7A87] tabular-nums">
              {shiftSummary.cashCount} cash transaction{shiftSummary.cashCount === 1 ? '' : 's'}
            </div>
          </button>

          <button
            type="button"
            onClick={() => setView('shift')}
            className="p-4 text-left hover:bg-[#FAFBFB] transition-colors cursor-pointer"
          >
            <div className="text-[12px] font-medium text-[#556572]">Card &amp; Transfer Today</div>
            <div className="mt-1 text-[20px] font-semibold text-[#121C24] font-mono tabular-nums">
              {formatMoney(shiftSummary.cardTotal + shiftSummary.transferTotal, cur)}
            </div>
            <div className="mt-0.5 text-[11px] text-[#6B7A87] font-mono tabular-nums">
              Card {formatMoney(shiftSummary.cardTotal, cur)} · Trf {formatMoney(shiftSummary.transferTotal, cur)}
            </div>
          </button>

          <button
            type="button"
            onClick={() => {
              setInvoiceStatusFilter('open');
              setView('history');
            }}
            className="p-4 text-left hover:bg-[#FAFBFB] transition-colors cursor-pointer"
          >
            <div className="text-[12px] font-medium text-[#556572]">Open Balances</div>
            <div
              className={`mt-1 text-[20px] font-semibold font-mono tabular-nums ${
                shiftSummary.openInvoicesCount > 0 ? 'text-[#B45309]' : 'text-[#121C24]'
              }`}
            >
              {formatMoney(shiftSummary.openBalancesTotal, cur)}
            </div>
            <div className="mt-0.5 text-[11px] text-[#6B7A87] tabular-nums">
              {shiftSummary.openInvoicesCount} unpaid or partial invoice{shiftSummary.openInvoicesCount === 1 ? '' : 's'}
            </div>
          </button>
        </div>
      )}

      {/* Sub-view switcher */}
      <div className="flex items-center justify-between gap-4 flex-wrap">
        <div className="flex items-center gap-1 p-1 bg-[#EAEFF2] rounded-md">
          <button
            type="button"
            onClick={() => setView('pos')}
            className={`px-3.5 py-1.5 text-[13px] font-medium rounded cursor-pointer whitespace-nowrap ${
              view === 'pos' ? 'bg-white text-[#121C24] shadow-xs' : 'text-[#556572]'
            }`}
          >
            New Invoice ({nextInvoiceLabel})
          </button>
          <button
            type="button"
            onClick={() => setView('history')}
            className={`px-3.5 py-1.5 text-[13px] font-medium rounded cursor-pointer whitespace-nowrap ${
              view === 'history' ? 'bg-white text-[#121C24] shadow-xs' : 'text-[#556572]'
            }`}
          >
            Invoices ({db.invoices.length})
          </button>
          {canReconcileCashier && (
            <button
              type="button"
              onClick={() => setView('shift')}
              className={`px-3.5 py-1.5 text-[13px] font-medium rounded cursor-pointer whitespace-nowrap ${
                view === 'shift' ? 'bg-white text-[#121C24] shadow-xs' : 'text-[#556572]'
              }`}
            >
              Shift Ledger ({shiftSummary.paymentCount})
            </button>
          )}
        </div>

        <div className="flex items-center gap-3">
          {db.settings.barcodeScannerEnabled && view === 'pos' && (
            <div className="inline-flex items-center gap-1.5 text-[12px] text-[#556572]">
              <ScanBarcode className="w-4 h-4 text-brand" />
              Barcode scanner active
            </div>
          )}
          {canReconcileCashier && view === 'shift' && (
            <button
              type="button"
              onClick={handleExportShiftCsv}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[12px] font-medium bg-white border border-[#D4DCE2] rounded-md text-[#121C24] hover:bg-[#F6F8F9] cursor-pointer whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              Export Shift CSV
            </button>
          )}
        </div>
      </div>

      {view === 'pos' && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
          {/* Catalog picker */}
          <div className="xl:col-span-7 bg-white border border-[#E3E8EC] rounded-lg overflow-hidden">
            <div className="p-4 border-b border-[#E3E8EC] space-y-3">
              <div className="flex items-center gap-2 flex-wrap">
                <div className="relative flex-1 min-w-[200px]">
                  <Search className="w-4 h-4 text-[#8A99A6] absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    ref={searchRef}
                    type="text"
                    placeholder="Search service, item, SKU, or scan barcode..."
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && search.trim()) {
                        const exact = db.inventory.find(
                          (i) => i.barcode === search.trim() || i.sku.toLowerCase() === search.trim().toLowerCase()
                        );
                        if (exact) {
                          e.preventDefault();
                          const exp = getExpiryInfo(exact.expiryDate);
                          if (exp.isExpired) {
                            onToast(`${exact.name} is ${exp.label} — cannot dispense expired stock.`, 'error');
                            setSearch('');
                            return;
                          }
                          addItemToCart({
                            itemType: 'inventory',
                            refId: exact.id,
                            name: exact.name,
                            sku: exact.sku,
                            quantity: 1,
                            unitPrice: exact.sellingPrice,
                          });
                          setSearch('');
                          onToast(`Added ${exact.name}`, 'success');
                        }
                      }
                    }}
                    className="w-full pl-9 pr-3 py-2 text-[13px] bg-[#F6F8F9] border border-[#DCE3E8] rounded-md focus-brand"
                  />
                </div>
                <div className="flex items-center gap-1 p-1 bg-[#EAEFF2] rounded-md">
                  {(['all', 'services', 'inventory'] as const).map((f) => (
                    <button
                      key={f}
                      type="button"
                      onClick={() => setCatalogFilter(f)}
                      className={`px-2.5 py-1 text-[12px] font-medium rounded capitalize cursor-pointer whitespace-nowrap ${
                        catalogFilter === f ? 'bg-white text-[#121C24] shadow-xs' : 'text-[#556572]'
                      }`}
                    >
                      {f}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <div className="divide-y divide-[#EEF2F5] max-h-[560px] overflow-y-auto">
              {catalog.map((item) => (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => {
                    if (item.isExpired) {
                      onToast(`${item.name} is ${item.expiryLabel} — blocked to protect patients.`, 'error');
                      return;
                    }
                    addItemToCart({
                      itemType: item.itemType,
                      refId: item.refId,
                      name: item.name,
                      sku: item.sku,
                      quantity: 1,
                      unitPrice: item.unitPrice,
                    });
                  }}
                  className={`w-full text-left px-4 py-3 flex items-center justify-between gap-4 transition-colors cursor-pointer ${
                    item.isExpired ? 'bg-[#FEF2F2]/40 hover:bg-[#FEF2F2]/70' : 'hover:bg-[#F6F8F9]'
                  }`}
                >
                  <div className="min-w-0">
                    <div className="text-[13px] font-medium text-[#121C24] truncate">
                      {item.name}
                    </div>
                    <div className="text-[12px] text-[#6B7A87] font-mono tabular-nums">
                      {item.sku} · {item.subtitle}
                      {item.expiryLabel && (
                        <span className="font-sans font-medium" style={{ color: item.expiryColor }}>
                          {' · '}
                          {item.expiryLabel}
                        </span>
                      )}
                    </div>
                  </div>
                  <div className="flex items-center gap-3 shrink-0">
                    <span className="font-mono font-semibold text-[13px] text-[#121C24] tabular-nums">
                      {formatMoney(item.unitPrice, cur)}
                    </span>
                    <Plus className={`w-4 h-4 ${item.isExpired ? 'text-[#B91C1C]' : 'text-brand'}`} />
                  </div>
                </button>
              ))}
            </div>
          </div>

          {/* Cart / Checkout panel */}
          <div className="xl:col-span-5 bg-white border border-[#E3E8EC] rounded-lg p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-[15px] font-semibold text-[#121C24]">Checkout</h2>
              <span className="font-mono text-[12px] text-[#556572]">
                {nextInvoiceLabel} · {currentUser.fullName}
              </span>
            </div>

            <div>
              <label className="block text-[12px] font-medium text-[#3B4B57] mb-1">Patient</label>
              <select
                value={patientId}
                onChange={(e) => setPatientId(e.target.value)}
                className="w-full px-3 py-2 text-[13px] bg-white border border-[#D4DCE2] rounded-md focus-brand"
              >
                <option value="">Walk-in Patient</option>
                {db.patients.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.fullName} ({p.patientCode})
                  </option>
                ))}
              </select>
            </div>

            {/* Line items */}
            <div className="border-y border-[#EEF2F5] py-2 min-h-[120px] max-h-[240px] overflow-y-auto divide-y divide-[#F1F5F9]">
              {cart.length === 0 ? (
                <div className="py-10 text-center text-[13px] text-[#6B7A87]">
                  Select items from the catalog or scan a barcode.
                </div>
              ) : (
                cart.map((li) => (
                  <div key={li.id} className="py-2 flex items-center justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <div className="text-[13px] font-medium text-[#121C24] truncate">{li.name}</div>
                      <div className="text-[11px] text-[#6B7A87] font-mono tabular-nums">
                        {formatMoney(li.unitPrice, cur)} each
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => updateCartQty(li.id, -1)}
                        className="p-1 border border-[#D4DCE2] rounded hover:bg-[#F6F8F9] cursor-pointer"
                      >
                        <Minus className="w-3 h-3" />
                      </button>
                      <span className="w-6 text-center font-mono text-[12px] tabular-nums">{li.quantity}</span>
                      <button
                        type="button"
                        onClick={() => updateCartQty(li.id, 1)}
                        className="p-1 border border-[#D4DCE2] rounded hover:bg-[#F6F8F9] cursor-pointer"
                      >
                        <Plus className="w-3 h-3" />
                      </button>
                    </div>
                    <div className="w-20 text-right font-mono text-[13px] font-medium tabular-nums shrink-0">
                      {formatMoney(li.lineTotal, cur)}
                    </div>
                    <button
                      type="button"
                      onClick={() => setCart((prev) => prev.filter((x) => x.id !== li.id))}
                      className="p-1 text-[#8A99A6] hover:text-[#B91C1C] cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))
              )}
            </div>

            {/* Discount & Tax controls */}
            <div className="grid grid-cols-2 gap-3 text-[13px]">
              <div>
                <label className="block text-[12px] font-medium text-[#3B4B57] mb-1">Discount</label>
                <div className="flex items-center">
                  <input
                    type="number"
                    min={0}
                    className="w-full px-2.5 py-1.5 text-[13px] font-mono tabular-nums border border-[#D4DCE2] rounded-l-md focus-brand"
                    value={discountValue}
                    onChange={(e) => setDiscountValue(Math.max(0, Number(e.target.value) || 0))}
                  />
                  <select
                    aria-label="Discount type"
                    value={discountType}
                    onChange={(e) => setDiscountType(e.target.value as 'amount' | 'percent')}
                    className="px-2 py-1.5 text-[12px] bg-[#F6F8F9] border border-l-0 border-[#D4DCE2] rounded-r-md"
                  >
                    <option value="amount">{cur}</option>
                    <option value="percent">%</option>
                  </select>
                </div>
              </div>

              <div className="flex items-end pb-1.5">
                <label className="flex items-center gap-2 text-[13px] text-[#121C24] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={applyTax}
                    onChange={(e) => setApplyTax(e.target.checked)}
                    className="w-4 h-4 accent-[#0D6E6E]"
                  />
                  Add {db.settings.taxLabel} ({db.settings.taxRate}%)
                </label>
              </div>
            </div>

            {/* Totals breakdown */}
            <div className="space-y-1.5 text-[13px] bg-[#F8FAFB] border border-[#E3E8EC] rounded-md p-3.5 tabular-nums">
              <div className="flex justify-between text-[#556572]">
                <span>Subtotal</span>
                <span className="font-mono">{formatMoney(totals.subtotal, cur)}</span>
              </div>
              {totals.discountAmount > 0 && (
                <div className="flex justify-between text-[#556572]">
                  <span>Discount</span>
                  <span className="font-mono">-{formatMoney(totals.discountAmount, cur)}</span>
                </div>
              )}
              {applyTax && (
                <div className="flex justify-between text-[#556572]">
                  <span>{db.settings.taxLabel} ({db.settings.taxRate}%)</span>
                  <span className="font-mono">{formatMoney(totals.taxAmount, cur)}</span>
                </div>
              )}
              <div className="flex justify-between pt-2 border-t border-[#E3E8EC] text-[15px] font-semibold text-[#121C24]">
                <span>Total Due</span>
                <span className="font-mono text-brand">{formatMoney(totals.total, cur)}</span>
              </div>
            </div>

            {/* Payment method & amount */}
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-[12px] font-medium text-[#3B4B57] mb-1">Payment Method</label>
                <div className="grid grid-cols-3 gap-1 p-1 bg-[#EAEFF2] rounded-md">
                  {(['Cash', 'Card', 'Transfer'] as PaymentMethod[]).map((m) => (
                    <button
                      key={m}
                      type="button"
                      onClick={() => setPaymentMethod(m)}
                      className={`py-1 text-[11px] font-medium rounded cursor-pointer ${
                        paymentMethod === m ? 'bg-white text-[#121C24] shadow-xs' : 'text-[#556572]'
                      }`}
                    >
                      {m}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label className="block text-[12px] font-medium text-[#3B4B57] mb-1">
                  {paymentMethod === 'Cash' ? 'Cash Tendered' : 'Amount Paid'}
                </label>
                <input
                  type="number"
                  min={0}
                  step="0.01"
                  placeholder={totals.total.toFixed(2)}
                  value={paymentAmountOverride}
                  onChange={(e) => setPaymentAmountOverride(e.target.value)}
                  className="w-full px-3 py-1.5 text-[13px] font-mono tabular-nums border border-[#D4DCE2] rounded-md focus-brand"
                />
              </div>
            </div>

            {posChangeDue > 0 && (
              <div className="flex items-center justify-between px-3 py-2 text-[13px] bg-[#F0FDF4] border border-[#BBF7D0] rounded-md">
                <span className="font-medium text-[#15803D]">Change Due to Patient</span>
                <span className="font-mono font-semibold text-[#15803D] tabular-nums">
                  {formatMoney(posChangeDue, cur)}
                </span>
              </div>
            )}
            {posRemainingDue > 0 && (
              <div className="flex items-center justify-between px-3 py-2 text-[13px] bg-[#FFFBEB] border border-[#FDE68A] rounded-md">
                <span className="font-medium text-[#B45309]">Balance Remaining (Partial)</span>
                <span className="font-mono font-semibold text-[#B45309] tabular-nums">
                  {formatMoney(posRemainingDue, cur)}
                </span>
              </div>
            )}

            <input
              type="text"
              placeholder="Invoice note (optional)"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              className="w-full px-3 py-2 text-[13px] border border-[#D4DCE2] rounded-md focus-brand"
            />

            <button
              type="button"
              onClick={handleCheckout}
              className="w-full inline-flex items-center justify-center gap-2 py-2.5 px-4 text-[13px] font-semibold text-white bg-brand rounded-md cursor-pointer"
            >
              <Printer className="w-4 h-4" />
              Issue Invoice &amp; Print Receipt
            </button>
          </div>
        </div>
      )}

      {view === 'history' && (
        /* Invoice History Ledger */
        <div className="bg-white border border-[#E3E8EC] rounded-lg overflow-hidden">
          <div className="p-4 border-b border-[#E3E8EC] flex items-center justify-between gap-3 flex-wrap">
            <div className="relative flex-1 min-w-[220px] max-w-md">
              <Search className="w-4 h-4 text-[#8A99A6] absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                placeholder="Search invoice #, patient name, or ID..."
                value={invoiceSearch}
                onChange={(e) => setInvoiceSearch(e.target.value)}
                className="w-full pl-9 pr-3 py-2 text-[13px] bg-[#F6F8F9] border border-[#DCE3E8] rounded-md focus-brand"
              />
            </div>

            <div className="flex items-center gap-1 p-1 bg-[#EAEFF2] rounded-md">
              {(
                [
                  { id: 'all', label: 'All' },
                  { id: 'open', label: `Open (${shiftSummary.openInvoicesCount})` },
                  { id: 'paid', label: 'Paid' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setInvoiceStatusFilter(tab.id)}
                  className={`px-3 py-1 text-[12px] font-medium rounded cursor-pointer whitespace-nowrap ${
                    invoiceStatusFilter === tab.id ? 'bg-white text-[#121C24] shadow-xs' : 'text-[#556572]'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-[13px] border-collapse">
              <thead>
                <tr className="border-b border-[#E3E8EC] bg-[#FAFBFB] text-[#556572] text-[12px]">
                  <th className="text-left py-2.5 px-5 font-medium">Invoice</th>
                  <th className="text-left py-2.5 px-4 font-medium">Patient</th>
                  <th className="text-left py-2.5 px-4 font-medium">Date</th>
                  <th className="text-left py-2.5 px-4 font-medium">Status</th>
                  <th className="text-right py-2.5 px-4 font-medium">Total</th>
                  <th className="text-right py-2.5 px-4 font-medium">Balance</th>
                  <th className="text-right py-2.5 px-5 font-medium">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#EEF2F5]">
                {filteredInvoices.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="py-10 text-center text-[#6B7A87]">
                      No invoices match the current filter.
                    </td>
                  </tr>
                ) : (
                  filteredInvoices.map((inv) => (
                    <tr key={inv.id} className="hover:bg-[#FAFBFB]">
                      <td className="py-3 px-5 font-mono font-medium text-[#121C24] tabular-nums">
                        {inv.invoiceNumber}
                      </td>
                      <td className="py-3 px-4 text-[#121C24]">
                        <div>{inv.patientName}</div>
                        {inv.patientCode && (
                          <div className="text-[11px] font-mono text-[#6B7A87]">{inv.patientCode}</div>
                        )}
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
                          {inv.status === 'paid' ? 'Paid' : inv.status === 'partial' ? 'Partial' : 'Unpaid'}
                        </span>
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums">{formatMoney(inv.total, cur)}</td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums text-[#556572]">
                        {inv.balanceDue > 0 ? formatMoney(inv.balanceDue, cur) : '—'}
                      </td>
                      <td className="py-3 px-5 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-3">
                          {inv.balanceDue > 0 && (
                            <button
                              type="button"
                              onClick={() => openCollectModal(inv)}
                              className="inline-flex items-center gap-1 text-[12px] font-medium text-[#15803D] hover:underline cursor-pointer"
                            >
                              <Banknote className="w-3.5 h-3.5" />
                              Collect Payment
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => onOpenPrintPreview(inv)}
                            className="inline-flex items-center gap-1 text-[12px] font-medium text-brand hover:underline cursor-pointer"
                          >
                            <Printer className="w-3.5 h-3.5" />
                            Print
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {view === 'shift' && canReconcileCashier && (
        /* Today's Cashier Shift Payment Ledger */
        <div className="space-y-4">
          <div className="bg-white border border-[#E3E8EC] rounded-lg px-5 py-3.5 flex items-center justify-between gap-4 flex-wrap">
            <div className="text-[13px] text-[#3B4B57]">
              {activeShift && activeShiftMetrics ? (
                <>
                  <span className="font-semibold text-[#15803D]">Shift Open</span> ·{' '}
                  {currentUser.fullName} · {formatShiftDuration(activeShift.clockInAt)} · Opening float{' '}
                  <span className="font-mono tabular-nums text-[#121C24]">
                    {formatMoney(activeShift.openingFloat, cur)}
                  </span>{' '}
                  · Expected drawer{' '}
                  <span className="font-mono font-semibold tabular-nums text-[#121C24]">
                    {formatMoney(activeShiftMetrics.expectedCash, cur)}
                  </span>
                </>
              ) : (
                <>
                  <span className="font-semibold text-[#B45309]">No Active Shift</span> · New payments
                  are tagged to {currentUser.fullName}, but opening a shift tracks your float and cash
                  reconciliation.
                </>
              )}
            </div>
            {onOpenShifts && (
              <button
                type="button"
                onClick={onOpenShifts}
                className="px-3 py-1.5 text-[12px] font-medium bg-white border border-[#D4DCE2] rounded-md text-[#121C24] hover:bg-[#F6F8F9] cursor-pointer whitespace-nowrap"
              >
                {activeShift ? 'Manage / Close Shift' : 'Clock In & Open Drawer'}
              </button>
            )}
          </div>

          <div className="bg-white border border-[#E3E8EC] rounded-lg overflow-hidden">
            <div className="px-5 py-4 border-b border-[#E3E8EC] flex items-center justify-between gap-3 flex-wrap">
              <div>
                <h2 className="text-[15px] font-semibold text-[#121C24]">Today&apos;s Cashier Shift Ledger</h2>
                <p className="text-[12px] text-[#556572]">
                  All Cash, Card, and Transfer payments recorded today · Active cashier: {currentUser.fullName}
                </p>
              </div>
              <div className="flex items-center gap-3 flex-wrap">
                <select
                  value={shiftCashierFilter}
                  onChange={(e) => setShiftCashierFilter(e.target.value)}
                  className="px-3 py-1.5 text-[12px] bg-white border border-[#D4DCE2] rounded-md focus-brand"
                >
                  <option value="all">All Cashiers Today</option>
                  {activeShift && (
                    <option value="my_shift">My Active Shift Only</option>
                  )}
                  {shiftSummary.cashierOptions.map((name) => (
                    <option key={name} value={name}>
                      {name}
                    </option>
                  ))}
                </select>
                <div className="text-[12px] font-mono tabular-nums text-[#3B4B57]">
                  Total: <span className="font-semibold text-[#121C24]">{formatMoney(shiftSummary.totalCollected, cur)}</span>
                </div>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-[13px] border-collapse">
                <thead>
                  <tr className="border-b border-[#E3E8EC] bg-[#FAFBFB] text-[#556572] text-[12px]">
                    <th className="text-left py-2.5 px-5 font-medium">Time</th>
                    <th className="text-left py-2.5 px-4 font-medium">Invoice</th>
                    <th className="text-left py-2.5 px-4 font-medium">Patient</th>
                    <th className="text-left py-2.5 px-4 font-medium">Cashier</th>
                    <th className="text-left py-2.5 px-4 font-medium">Method</th>
                    <th className="text-left py-2.5 px-4 font-medium">Reference</th>
                    <th className="text-right py-2.5 px-4 font-medium">Amount</th>
                    <th className="text-right py-2.5 px-5 font-medium">Receipt</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#EEF2F5]">
                  {shiftSummary.paymentsToday.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="py-10 text-center text-[#6B7A87]">
                        No payments match this filter for today.
                      </td>
                    </tr>
                  ) : (
                    shiftSummary.paymentsToday.map((p) => (
                      <tr key={p.id} className="hover:bg-[#FAFBFB]">
                        <td className="py-3 px-5 text-[#556572] font-mono text-[12px] tabular-nums whitespace-nowrap">
                          {new Date(p.paidAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                        </td>
                        <td className="py-3 px-4 font-mono font-medium text-[#121C24] tabular-nums">
                          {p.invoice.invoiceNumber}
                        </td>
                        <td className="py-3 px-4 text-[#121C24]">{p.invoice.patientName}</td>
                        <td className="py-3 px-4 text-[#3B4B57] text-[12px] whitespace-nowrap">
                          {p.cashierName}
                        </td>
                        <td className="py-3 px-4">
                          <span
                            className="text-[12px] font-medium"
                            style={{
                              color:
                                p.method === 'Cash'
                                  ? '#15803D'
                                  : p.method === 'Card'
                                    ? '#1D4ED8'
                                    : '#6D28D9',
                            }}
                          >
                            {p.method}
                          </span>
                        </td>
                        <td className="py-3 px-4 text-[#556572] text-[12px]">{p.reference || '—'}</td>
                        <td className="py-3 px-4 text-right font-mono font-medium text-[#121C24] tabular-nums">
                          {formatMoney(p.amount, cur)}
                        </td>
                        <td className="py-3 px-5 text-right whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => onOpenPrintPreview(p.invoice)}
                            className="inline-flex items-center gap-1 text-[12px] font-medium text-brand hover:underline cursor-pointer"
                          >
                            <Printer className="w-3.5 h-3.5" />
                            Print
                          </button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
                {shiftSummary.paymentsToday.length > 0 && (
                  <tfoot>
                    <tr className="border-t border-[#E3E8EC] bg-[#FAFBFB] text-[12px] font-medium text-[#3B4B57]">
                      <td colSpan={6} className="py-3 px-5 font-mono tabular-nums">
                        Cash {formatMoney(shiftSummary.cashTotal, cur)} · Card {formatMoney(shiftSummary.cardTotal, cur)} · Transfer {formatMoney(shiftSummary.transferTotal, cur)}
                      </td>
                      <td className="py-3 px-4 text-right font-mono font-semibold text-[#121C24] tabular-nums">
                        {formatMoney(shiftSummary.totalCollected, cur)}
                      </td>
                      <td className="py-3 px-5" />
                    </tr>
                  </tfoot>
                )}
              </table>
            </div>
          </div>
        </div>
      )}

      {/* Collect Payment Modal */}
      {collectTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#0F172A]/45 p-4 no-print"
          onClick={() => setCollectTarget(null)}
        >
          <form
            onSubmit={handleConfirmCollectPayment}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md bg-white border border-[#D8E0E6] rounded-lg p-6 shadow-xl space-y-4"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-[16px] font-semibold text-[#121C24]">Collect Payment</h3>
                <p className="text-[12px] text-[#556572] font-mono tabular-nums">
                  {collectTarget.invoiceNumber} · {collectTarget.patientName}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setCollectTarget(null)}
                aria-label="Close"
                className="p-1 text-[#6B7A87] hover:text-[#121C24] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="bg-[#F8FAFB] border border-[#E3E8EC] rounded-md p-3 flex items-center justify-between text-[13px] tabular-nums">
              <span className="text-[#556572]">Balance Due</span>
              <span className="font-mono font-semibold text-[#B45309]">
                {formatMoney(collectTarget.balanceDue, cur)}
              </span>
            </div>

            <div>
              <label className="block text-[12px] font-medium text-[#3B4B57] mb-1">Payment Method</label>
              <div className="grid grid-cols-3 gap-1 p-1 bg-[#EAEFF2] rounded-md">
                {(['Cash', 'Card', 'Transfer'] as PaymentMethod[]).map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => setCollectMethod(m)}
                    className={`py-1.5 text-[12px] font-medium rounded cursor-pointer ${
                      collectMethod === m ? 'bg-white text-[#121C24] shadow-xs' : 'text-[#556572]'
                    }`}
                  >
                    {m}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[12px] font-medium text-[#3B4B57] mb-1">
                  Amount to Apply ({cur}) *
                </label>
                <input
                  type="number"
                  min="0.01"
                  max={collectTarget.balanceDue}
                  step="0.01"
                  required
                  value={collectAmount}
                  onChange={(e) => setCollectAmount(e.target.value)}
                  className="w-full px-3 py-2 text-[13px] font-mono tabular-nums border border-[#D4DCE2] rounded-md focus-brand"
                />
              </div>

              {collectMethod === 'Cash' && (
                <div>
                  <label className="block text-[12px] font-medium text-[#3B4B57] mb-1">
                    Cash Tendered ({cur})
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    placeholder={collectAmount}
                    value={collectCashTendered}
                    onChange={(e) => setCollectCashTendered(e.target.value)}
                    className="w-full px-3 py-2 text-[13px] font-mono tabular-nums border border-[#D4DCE2] rounded-md focus-brand"
                  />
                </div>
              )}
            </div>

            {collectChangeDue > 0 && (
              <div className="flex items-center justify-between px-3 py-2 text-[13px] bg-[#F0FDF4] border border-[#BBF7D0] rounded-md">
                <span className="font-medium text-[#15803D]">Change Due</span>
                <span className="font-mono font-semibold text-[#15803D] tabular-nums">
                  {formatMoney(collectChangeDue, cur)}
                </span>
              </div>
            )}

            <div>
              <label className="block text-[12px] font-medium text-[#3B4B57] mb-1">
                Reference / Note (optional)
              </label>
              <input
                type="text"
                placeholder={
                  collectMethod === 'Transfer'
                    ? 'e.g. GTBank transfer ref'
                    : collectMethod === 'Card'
                      ? 'e.g. POS terminal slip #'
                      : 'e.g. Cash settlement'
                }
                value={collectReference}
                onChange={(e) => setCollectReference(e.target.value)}
                className="w-full px-3 py-2 text-[13px] border border-[#D4DCE2] rounded-md focus-brand"
              />
              <p className="mt-1 text-[11px] text-[#6B7A87]">
                Recorded by: {currentUser.fullName}
              </p>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setCollectTarget(null)}
                className="px-4 py-2 text-[13px] font-medium bg-white border border-[#D4DCE2] rounded-md cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-2 text-[13px] font-medium text-white bg-brand rounded-md cursor-pointer"
              >
                Record Payment
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
