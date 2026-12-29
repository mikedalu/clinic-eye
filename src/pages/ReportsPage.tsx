import { useMemo } from 'react';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
} from 'recharts';
import { Download, Printer } from 'lucide-react';
import type { ClinicDatabase, PaymentMethod } from '../types/clinic.ts';
import { csvEscape, downloadTextFile, formatMoney } from '../lib/db.ts';
import { getExpiryInfo } from '../lib/expiry.ts';

interface ReportsPageProps {
  db: ClinicDatabase;
  onPrintReport: () => void;
  onToast: (message: string, tone?: 'success' | 'error' | 'info') => void;
}

export function ReportsPage({ db, onPrintReport, onToast }: ReportsPageProps) {
  const cur = db.settings.currencySymbol || '₦';

  const summary = useMemo(() => {
    const totalBilled = db.invoices.reduce((s, inv) => s + inv.total, 0);
    const totalCollected = db.invoices.reduce((s, inv) => s + inv.amountPaid, 0);
    const totalOutstanding = db.invoices.reduce((s, inv) => s + inv.balanceDue, 0);

    const byMethod: Record<PaymentMethod, number> = { Cash: 0, Card: 0, Transfer: 0 };
    for (const inv of db.invoices) {
      for (const p of inv.payments) {
        byMethod[p.method] = (byMethod[p.method] || 0) + p.amount;
      }
    }

    const itemTotals = new Map<string, { name: string; qty: number; revenue: number }>();
    for (const inv of db.invoices) {
      for (const li of inv.items) {
        const existing = itemTotals.get(li.name) ?? { name: li.name, qty: 0, revenue: 0 };
        existing.qty += li.quantity;
        existing.revenue += li.lineTotal;
        itemTotals.set(li.name, existing);
      }
    }
    const topItems = Array.from(itemTotals.values())
      .sort((a, b) => b.revenue - a.revenue)
      .slice(0, 6);

    const stockWatch = db.inventory
      .filter((i) => {
        const exp = getExpiryInfo(i.expiryDate);
        return i.stockQty <= i.reorderLevel || exp.isAlert;
      })
      .sort((a, b) => {
        const ea = getExpiryInfo(a.expiryDate).daysLeft ?? 9999;
        const eb = getExpiryInfo(b.expiryDate).daysLeft ?? 9999;
        return ea - eb;
      });

    const methodData = (['Cash', 'Card', 'Transfer'] as PaymentMethod[]).map((m) => ({
      method: m,
      amount: Number(byMethod[m].toFixed(2)),
    }));

    return { totalBilled, totalCollected, totalOutstanding, methodData, topItems, stockWatch };
  }, [db.invoices, db.inventory]);

  const exportRevenueCsv = () => {
    const headers = ['Invoice', 'Date', 'Patient', 'Subtotal', 'Discount', 'Tax', 'Total', 'Paid', 'Balance', 'Status'];
    const rows = db.invoices.map((inv) => [
      inv.invoiceNumber,
      inv.issuedAt.slice(0, 10),
      inv.patientName,
      inv.subtotal.toFixed(2),
      inv.discountAmount.toFixed(2),
      inv.taxAmount.toFixed(2),
      inv.total.toFixed(2),
      inv.amountPaid.toFixed(2),
      inv.balanceDue.toFixed(2),
      inv.status,
    ]);
    const csv = [headers, ...rows].map((r) => r.map(csvEscape).join(',')).join('\n');
    downloadTextFile(csv, `cleardesk-revenue-${new Date().toISOString().slice(0, 10)}.csv`, 'text/csv;charset=utf-8');
    onToast('Revenue CSV exported.', 'success');
  };

  const exportStockCsv = () => {
    const headers = [
      'SKU',
      'Barcode',
      'Name',
      'Category',
      'Batch',
      'Expiry',
      'Days Left',
      'Expiry Status',
      'Stock Qty',
      'Reorder Level',
      'Unit',
      'Cost',
      'Cost Value at Risk',
      'Selling Price',
    ];
    const rows = db.inventory.map((i) => {
      const exp = getExpiryInfo(i.expiryDate);
      return [
        i.sku,
        i.barcode,
        i.name,
        i.category,
        i.batchNumber,
        i.expiryDate,
        exp.daysLeft ?? '',
        exp.label,
        i.stockQty,
        i.reorderLevel,
        i.unit,
        i.costPrice.toFixed(2),
        (i.stockQty * i.costPrice).toFixed(2),
        i.sellingPrice.toFixed(2),
      ];
    });
    const csv = [headers, ...rows].map((r) => r.map(csvEscape).join(',')).join('\n');
    downloadTextFile(csv, `cleardesk-inventory-${new Date().toISOString().slice(0, 10)}.csv`, 'text/csv;charset=utf-8');
    onToast('Inventory CSV exported.', 'success');
  };

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-4 flex-wrap">
        <div>
          <h2 className="text-[18px] font-semibold text-[#121C24]">Clinic Financial & Stock Reports</h2>
          <p className="text-[13px] text-[#556572]">
            Live totals aggregated from {db.invoices.length} invoices and {db.inventory.length} stock items.
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <button
            type="button"
            onClick={exportRevenueCsv}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-[13px] font-medium bg-white border border-[#D4DCE2] rounded-md hover:bg-[#F6F8F9] cursor-pointer whitespace-nowrap"
          >
            <Download className="w-4 h-4" />
            Revenue CSV
          </button>
          <button
            type="button"
            onClick={exportStockCsv}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-[13px] font-medium bg-white border border-[#D4DCE2] rounded-md hover:bg-[#F6F8F9] cursor-pointer whitespace-nowrap"
          >
            <Download className="w-4 h-4" />
            Stock CSV
          </button>
          <button
            type="button"
            onClick={onPrintReport}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-[13px] font-medium text-white bg-brand rounded-md cursor-pointer whitespace-nowrap"
          >
            <Printer className="w-4 h-4" />
            Print Report
          </button>
        </div>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-1 md:grid-cols-3 bg-white border border-[#E3E8EC] rounded-lg divide-y md:divide-y-0 md:divide-x divide-[#E3E8EC]">
        <div className="p-5">
          <div className="text-[12px] font-medium text-[#556572]">Total Billed</div>
          <div className="mt-1.5 text-[24px] font-semibold text-[#121C24] font-mono tabular-nums">
            {formatMoney(summary.totalBilled, cur)}
          </div>
        </div>
        <div className="p-5">
          <div className="text-[12px] font-medium text-[#556572]">Total Collected</div>
          <div className="mt-1.5 text-[24px] font-semibold text-[#15803D] font-mono tabular-nums">
            {formatMoney(summary.totalCollected, cur)}
          </div>
        </div>
        <div className="p-5">
          <div className="text-[12px] font-medium text-[#556572]">Outstanding Receivables</div>
          <div className="mt-1.5 text-[24px] font-semibold text-[#B45309] font-mono tabular-nums">
            {formatMoney(summary.totalOutstanding, cur)}
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        {/* Payment Method Breakdown */}
        <div className="lg:col-span-5 bg-white border border-[#E3E8EC] rounded-lg p-5 flex flex-col">
          <h3 className="text-[15px] font-semibold text-[#121C24] mb-1">Payment Method Breakdown</h3>
          <p className="text-[12px] text-[#556572] mb-4">Collected revenue by tender type</p>
          <div className="h-[220px] w-full mt-auto">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={summary.methodData} margin={{ top: 6, right: 12, left: -10, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#EEF2F5" />
                <XAxis dataKey="method" axisLine={false} tickLine={false} tick={{ fill: '#556572', fontSize: 12 }} />
                <YAxis axisLine={false} tickLine={false} tick={{ fill: '#6B7A87', fontSize: 11 }} tickFormatter={(v) => `${cur}${v}`} />
                <Tooltip
                  cursor={{ fill: '#F1F5F8' }}
                  formatter={(value) => [formatMoney(Number(value ?? 0), cur), 'Collected']}
                />
                <Bar dataKey="amount" fill={db.settings.accentColor} radius={[4, 4, 0, 0]} maxBarSize={48} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        {/* Top Services & Items */}
        <div className="lg:col-span-7 bg-white border border-[#E3E8EC] rounded-lg overflow-hidden flex flex-col">
          <div className="px-5 py-4 border-b border-[#E3E8EC]">
            <h3 className="text-[15px] font-semibold text-[#121C24]">Top Services & Dispensed Items</h3>
          </div>
          <table className="w-full text-[13px] border-collapse">
            <thead>
              <tr className="border-b border-[#E3E8EC] bg-[#FAFBFB] text-[#556572] text-[12px]">
                <th className="text-left py-2.5 px-5 font-medium">Service / Item</th>
                <th className="text-right py-2.5 px-4 font-medium">Units Sold</th>
                <th className="text-right py-2.5 px-5 font-medium">Revenue</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#EEF2F5]">
              {summary.topItems.map((item) => (
                <tr key={item.name}>
                  <td className="py-2.5 px-5 text-[#121C24] font-medium">{item.name}</td>
                  <td className="py-2.5 px-4 text-right font-mono tabular-nums text-[#556572]">{item.qty}</td>
                  <td className="py-2.5 px-5 text-right font-mono tabular-nums font-medium text-[#121C24]">
                    {formatMoney(item.revenue, cur)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Low Stock & Expiring Watchlist */}
      <div className="bg-white border border-[#E3E8EC] rounded-lg overflow-hidden">
        <div className="px-5 py-4 border-b border-[#E3E8EC]">
          <h3 className="text-[15px] font-semibold text-[#121C24]">
            Frames, Contact Lenses & Eye Drops Watchlist ({summary.stockWatch.length})
          </h3>
        </div>
        {summary.stockWatch.length === 0 ? (
          <div className="p-6 text-[13px] text-[#556572]">No items currently require restocking or expiry review.</div>
        ) : (
          <table className="w-full text-[13px] border-collapse">
            <thead>
              <tr className="border-b border-[#E3E8EC] bg-[#FAFBFB] text-[#556572] text-[12px]">
                <th className="text-left py-2.5 px-5 font-medium">Item</th>
                <th className="text-left py-2.5 px-4 font-medium">Batch</th>
                <th className="text-left py-2.5 px-4 font-medium">Expiry Date</th>
                <th className="text-right py-2.5 px-4 font-medium">In Stock</th>
                <th className="text-right py-2.5 px-5 font-medium">Reorder At</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#EEF2F5]">
              {summary.stockWatch.map((item) => {
                const exp = getExpiryInfo(item.expiryDate);
                return (
                  <tr key={item.id}>
                    <td className="py-2.5 px-5">
                      <div className="font-medium text-[#121C24]">{item.name}</div>
                      <div className="font-mono text-[11px] text-[#6B7A87]">{item.sku}</div>
                    </td>
                    <td className="py-2.5 px-4 font-mono text-[12px] text-[#556572]">
                      {item.batchNumber || '—'}
                    </td>
                    <td className="py-2.5 px-4 tabular-nums">
                      <div className="font-mono text-[12px] text-[#121C24]">
                        {item.expiryDate || '—'}
                      </div>
                      {item.expiryDate && (
                        <div className="text-[11px] font-medium" style={{ color: exp.color }}>
                          {exp.label}
                        </div>
                      )}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono font-semibold text-[#B91C1C] tabular-nums">
                      {item.stockQty} {item.unit}
                    </td>
                    <td className="py-2.5 px-5 text-right font-mono text-[#556572] tabular-nums">
                      {item.reorderLevel} {item.unit}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
