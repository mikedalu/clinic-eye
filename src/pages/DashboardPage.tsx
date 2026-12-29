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
import { Plus, UserPlus, PackageSearch, FileText, ArrowRight, Printer, Clock, Play } from 'lucide-react';
import type { ClinicDatabase, Invoice, NavRoute, QueueEntry } from '../types/clinic.ts';
import { formatMoney, formatShortDate } from '../lib/db.ts';
import { getExpiryInfo } from '../lib/expiry.ts';
import type { RolePermissions } from '../lib/permissions.ts';

interface DashboardPageProps {
  db: ClinicDatabase;
  permissions: RolePermissions;
  onNavigate: (route: NavRoute) => void;
  onOpenPrintPreview: (invoice: Invoice) => void;
  onStartQueueExam?: (entry: QueueEntry) => void;
}

export function DashboardPage({
  db,
  permissions,
  onNavigate,
  onOpenPrintPreview,
  onStartQueueExam,
}: DashboardPageProps) {
  const cur = db.settings.currencySymbol || '₦';
  const todayStr = new Date().toISOString().slice(0, 10);

  const metrics = useMemo(() => {
    const todayInvoices = db.invoices.filter((inv) => inv.issuedAt.slice(0, 10) === todayStr);
    const todayRevenue = todayInvoices.reduce((s, inv) => s + inv.amountPaid, 0);
    const todayVisits = db.visits.filter((v) => v.visitDate.slice(0, 10) === todayStr).length;
    const outstanding = db.invoices.reduce((s, inv) => s + inv.balanceDue, 0);
    const openCount = db.invoices.filter((inv) => inv.balanceDue > 0).length;

    const alerts = db.inventory
      .filter((item) => {
        const low = item.stockQty <= item.reorderLevel;
        const exp = getExpiryInfo(item.expiryDate);
        return low || exp.isExpired || (exp.daysLeft !== null && exp.daysLeft <= 45);
      })
      .sort((a, b) => {
        const ea = getExpiryInfo(a.expiryDate).daysLeft ?? 9999;
        const eb = getExpiryInfo(b.expiryDate).daysLeft ?? 9999;
        return ea - eb;
      });

    return { todayRevenue, todayInvoiceCount: todayInvoices.length, todayVisits, outstanding, openCount, alerts };
  }, [db.invoices, db.visits, db.inventory, todayStr]);

  const revenueSeries = useMemo(() => {
    const days: { dateKey: string; label: string; revenue: number }[] = [];
    for (let i = 6; i >= 0; i--) {
      const d = new Date();
      d.setDate(d.getDate() - i);
      const key = d.toISOString().slice(0, 10);
      const label = d.toLocaleDateString(undefined, { weekday: 'short' });
      const revenue = db.invoices
        .filter((inv) => inv.issuedAt.slice(0, 10) === key)
        .reduce((sum, inv) => sum + inv.amountPaid, 0);
      days.push({ dateKey: key, label, revenue: Number(revenue.toFixed(2)) });
    }
    return days;
  }, [db.invoices]);

  const activeQueue = useMemo(() => {
    const items = (db.queue ?? []).filter(
      (q) => q.status === 'waiting' || q.status === 'in_consultation'
    );
    return [...items].sort((a, b) => {
      if (a.status !== b.status) return a.status === 'in_consultation' ? -1 : 1;
      if (a.priority !== b.priority) return a.priority === 'urgent' ? -1 : 1;
      return a.checkedInAt.localeCompare(b.checkedInAt);
    });
  }, [db.queue]);

  const recentInvoices = db.invoices.slice(0, 6);

  return (
    <div className="space-y-6">
      {/* Quick actions row */}
      <div className="flex items-center justify-between gap-4 flex-wrap">
        <div>
          <h2 className="text-[18px] font-semibold text-[#121C24] tracking-tight">
            {db.settings.clinicName}
          </h2>
          <p className="text-[13px] text-[#556572]">
            {new Date().toLocaleDateString(undefined, {
              weekday: 'long',
              month: 'long',
              day: 'numeric',
              year: 'numeric',
            })}
            {' · '}
            {db.settings.specialty === 'optical_dispensary'
              ? 'Optical Dispensary'
              : db.settings.specialty === 'retina_glaucoma'
                ? 'Retina & Glaucoma Clinic'
                : db.settings.specialty === 'pediatric_contact'
                  ? 'Pediatric & Contact Lens Clinic'
                  : 'General Optometry Clinic'}
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <button
            type="button"
            onClick={() => onNavigate('queue')}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-[13px] font-medium bg-white border border-[#D4DCE2] rounded-md text-[#121C24] hover:bg-[#F6F8F9] cursor-pointer whitespace-nowrap"
          >
            <Clock className="w-4 h-4 text-brand" />
            Queue ({activeQueue.length})
          </button>
          <button
            type="button"
            onClick={() => onNavigate('patients')}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-[13px] font-medium bg-white border border-[#D4DCE2] rounded-md text-[#121C24] hover:bg-[#F6F8F9] cursor-pointer whitespace-nowrap"
          >
            <UserPlus className="w-4 h-4" />
            Add Patient
          </button>
          <button
            type="button"
            onClick={() => onNavigate('inventory')}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-[13px] font-medium bg-white border border-[#D4DCE2] rounded-md text-[#121C24] hover:bg-[#F6F8F9] cursor-pointer whitespace-nowrap"
          >
            <PackageSearch className="w-4 h-4" />
            Check Stock
          </button>
          {permissions.canManageSettings && (
            <button
              type="button"
              onClick={() => onNavigate('settings')}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-[13px] font-medium bg-white border border-[#D4DCE2] rounded-md text-[#121C24] hover:bg-[#F6F8F9] cursor-pointer whitespace-nowrap"
            >
              <FileText className="w-4 h-4" />
              Invoice Setup
            </button>
          )}
          {permissions.canCreateInvoices && (
            <button
              type="button"
              onClick={() => onNavigate('billing')}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-[13px] font-medium text-white bg-brand rounded-md cursor-pointer whitespace-nowrap"
            >
              <Plus className="w-4 h-4" />
              New Invoice
            </button>
          )}
        </div>
      </div>

      {/* KPI Strip — flat single-elevation bordered grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 bg-white border border-[#E3E8EC] rounded-lg divide-y sm:divide-y-0 sm:divide-x divide-[#E3E8EC]">
        <div className="p-5">
          <div className="text-[12px] font-medium text-[#556572]">Collected Today</div>
          <div className="mt-1.5 text-[24px] font-semibold text-[#121C24] font-mono tabular-nums">
            {formatMoney(metrics.todayRevenue, cur)}
          </div>
          <div className="mt-1 text-[12px] text-[#6B7A87] tabular-nums">
            {metrics.todayInvoiceCount} invoice{metrics.todayInvoiceCount === 1 ? '' : 's'} today
          </div>
        </div>

        <div className="p-5">
          <div className="text-[12px] font-medium text-[#556572]">Patients Examined Today</div>
          <div className="mt-1.5 text-[24px] font-semibold text-[#121C24] font-mono tabular-nums">
            {metrics.todayVisits}
          </div>
          <div className="mt-1 text-[12px] text-[#6B7A87] tabular-nums">
            {db.patients.length} total registered
          </div>
        </div>

        <div className="p-5">
          <div className="text-[12px] font-medium text-[#556572]">Outstanding Balance</div>
          <div className="mt-1.5 text-[24px] font-semibold text-[#121C24] font-mono tabular-nums">
            {formatMoney(metrics.outstanding, cur)}
          </div>
          <div className="mt-1 text-[12px] text-[#6B7A87] tabular-nums">
            {metrics.openCount} open invoice{metrics.openCount === 1 ? '' : 's'}
          </div>
        </div>

        <div className="p-5">
          <div className="text-[12px] font-medium text-[#556572]">Stock & Expiry Alerts</div>
          <div
            className={`mt-1.5 text-[24px] font-semibold font-mono tabular-nums ${
              metrics.alerts.length > 0 ? 'text-[#B45309]' : 'text-[#15803D]'
            }`}
          >
            {metrics.alerts.length}
          </div>
          <div className="mt-1 text-[12px] text-[#6B7A87]">
            Low stock or expiring within 45 days
          </div>
        </div>
      </div>

      {/* Middle grid: Revenue Trend Chart + Low Stock / Expiry Alerts */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        <div className="lg:col-span-7 bg-white border border-[#E3E8EC] rounded-lg p-5 flex flex-col">
          <div className="flex items-center justify-between gap-2 mb-4">
            <div>
              <h3 className="text-[15px] font-semibold text-[#121C24]">7-Day Revenue Collected</h3>
              <p className="text-[12px] text-[#556572]">Payments received across Cash, Card, and Transfer</p>
            </div>
            {permissions.canViewReports && (
              <button
                type="button"
                onClick={() => onNavigate('reports')}
                className="inline-flex items-center gap-1 text-[12px] font-medium text-brand hover:underline cursor-pointer whitespace-nowrap"
              >
                Open Reports
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
          <div className="h-[220px] w-full mt-auto">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={revenueSeries} margin={{ top: 6, right: 8, left: -12, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#EEF2F5" />
                <XAxis
                  dataKey="label"
                  axisLine={false}
                  tickLine={false}
                  tick={{ fill: '#556572', fontSize: 12 }}
                />
                <YAxis
                  axisLine={false}
                  tickLine={false}
                  tick={{ fill: '#6B7A87', fontSize: 11 }}
                  tickFormatter={(v) => `${cur}${v}`}
                />
                <Tooltip
                  cursor={{ fill: '#F1F5F8' }}
                  formatter={(value) => [formatMoney(Number(value ?? 0), cur), 'Collected']}
                  contentStyle={{
                    borderRadius: '6px',
                    border: '1px solid #D4DCE2',
                    fontSize: '12px',
                    boxShadow: '0 4px 12px rgba(15,23,42,0.06)',
                  }}
                />
                <Bar dataKey="revenue" fill={db.settings.accentColor} radius={[4, 4, 0, 0]} maxBarSize={40} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="lg:col-span-5 bg-white border border-[#E3E8EC] rounded-lg p-5 flex flex-col">
          <div className="flex items-center justify-between gap-2 mb-3">
            <div>
              <h3 className="text-[15px] font-semibold text-[#121C24]">Frame, Lens & Drop Alerts</h3>
              <p className="text-[12px] text-[#556572]">Optical stock low or drops expiring soon</p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('inventory')}
              className="inline-flex items-center gap-1 text-[12px] font-medium text-brand hover:underline cursor-pointer whitespace-nowrap"
            >
              Inventory
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>

          {metrics.alerts.length === 0 ? (
            <div className="flex-1 flex items-center justify-center text-[13px] text-[#556572] py-8">
              All inventory items are adequately stocked.
            </div>
          ) : (
            <div className="divide-y divide-[#EEF2F5] flex-1">
              {metrics.alerts.slice(0, 5).map((item) => {
                const isLow = item.stockQty <= item.reorderLevel;
                const exp = getExpiryInfo(item.expiryDate);
                const showExp = exp.isExpired || (exp.daysLeft !== null && exp.daysLeft <= 45);

                return (
                  <div key={item.id} className="py-2.5 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <div className="text-[13px] font-medium text-[#121C24] truncate">
                        {item.name}
                      </div>
                      <div className="text-[12px] text-[#6B7A87] font-mono tabular-nums">
                        {item.sku} · {item.category}
                      </div>
                    </div>
                    <div className="text-right shrink-0 text-[12px] tabular-nums">
                      {isLow && (
                        <div className="font-medium text-[#B91C1C]">
                          {item.stockQty} {item.unit} left
                        </div>
                      )}
                      {showExp && (
                        <div className="font-medium" style={{ color: exp.color }}>
                          {exp.label}
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Waiting for Doctor Queue */}
      <div className="bg-white border border-[#E3E8EC] rounded-lg overflow-hidden">
        <div className="flex items-center justify-between gap-4 px-5 py-4 border-b border-[#E3E8EC]">
          <div>
            <h3 className="text-[15px] font-semibold text-[#121C24]">Waiting for Doctor</h3>
            <p className="text-[12px] text-[#556572]">
              Patients checked in by reception for today&apos;s consultation
            </p>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('queue')}
            className="inline-flex items-center gap-1 text-[12px] font-medium text-brand hover:underline cursor-pointer whitespace-nowrap"
          >
            Open Queue
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>

        {activeQueue.length === 0 ? (
          <div className="px-5 py-6 text-[13px] text-[#556572]">
            No patients currently waiting. Check in arrivals from Queue or a patient chart.
          </div>
        ) : (
          <div className="divide-y divide-[#EEF2F5]">
            {activeQueue.slice(0, 5).map((entry) => {
              const waitMins = Math.max(
                0,
                Math.floor((Date.now() - new Date(entry.checkedInAt).getTime()) / 60000)
              );
              const waitLabel =
                waitMins < 60
                  ? `${waitMins}m`
                  : `${Math.floor(waitMins / 60)}h ${waitMins % 60}m`;

              return (
                <div
                  key={entry.id}
                  className="px-5 py-3 flex items-center justify-between gap-4 flex-wrap hover:bg-[#FAFBFB] transition-colors"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-[13px] font-semibold text-[#121C24]">
                        {entry.patientName}
                      </span>
                      <span className="font-mono text-[11px] text-[#6B7A87]">
                        {entry.patientCode}
                      </span>
                      <span
                        className="text-[12px] font-medium"
                        style={{
                          color: entry.status === 'in_consultation' ? '#0D6E6E' : '#B45309',
                        }}
                      >
                        · {entry.status === 'in_consultation' ? 'In Exam' : 'Waiting'}
                      </span>
                      {entry.priority === 'urgent' && (
                        <span className="text-[12px] font-semibold text-[#B91C1C]">· Urgent</span>
                      )}
                    </div>
                    <div className="mt-0.5 text-[12px] text-[#556572] truncate">
                      {entry.reason} · {entry.assignedDoctor} · Intake: {entry.checkedInBy}
                    </div>
                  </div>

                  <div className="flex items-center gap-3 shrink-0">
                    <span className="font-mono text-[12px] text-[#6B7A87] tabular-nums">
                      {waitLabel} wait
                    </span>
                    {permissions.canAuthorClinicalRecords && onStartQueueExam ? (
                      <button
                        type="button"
                        onClick={() => onStartQueueExam(entry)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-[12px] font-medium text-white bg-brand rounded cursor-pointer whitespace-nowrap"
                      >
                        <Play className="w-3 h-3" />
                        {entry.status === 'in_consultation' ? 'Open Exam' : 'Start Exam'}
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => onNavigate('queue')}
                        className="text-[12px] font-medium text-brand hover:underline cursor-pointer"
                      >
                        View
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Recent Invoices Table */}
      <div className="bg-white border border-[#E3E8EC] rounded-lg overflow-hidden">
        <div className="flex items-center justify-between gap-4 px-5 py-4 border-b border-[#E3E8EC]">
          <h3 className="text-[15px] font-semibold text-[#121C24]">Recent Invoices</h3>
          {permissions.canCreateInvoices && (
            <button
              type="button"
              onClick={() => onNavigate('billing')}
              className="inline-flex items-center gap-1 text-[12px] font-medium text-brand hover:underline cursor-pointer whitespace-nowrap"
            >
              View All Billing
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          )}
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
                <th className="text-right py-2.5 px-5 font-medium">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#EEF2F5]">
              {recentInvoices.map((inv) => (
                <tr key={inv.id} className="hover:bg-[#FAFBFB] transition-colors">
                  <td className="py-3 px-5 font-mono font-medium text-[#121C24] tabular-nums">
                    {inv.invoiceNumber}
                  </td>
                  <td className="py-3 px-4 text-[#121C24]">
                    {inv.patientName}
                    {inv.patientCode && (
                      <span className="ml-2 text-[12px] text-[#6B7A87] font-mono">{inv.patientCode}</span>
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
                  <td className="py-3 px-4 text-right font-mono font-medium text-[#121C24] tabular-nums">
                    {formatMoney(inv.total, cur)}
                  </td>
                  <td className="py-3 px-5 text-right">
                    <button
                      type="button"
                      onClick={() => onOpenPrintPreview(inv)}
                      className="inline-flex items-center gap-1.5 text-[12px] font-medium text-brand hover:underline cursor-pointer whitespace-nowrap"
                    >
                      <Printer className="w-3.5 h-3.5" />
                      Print
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
