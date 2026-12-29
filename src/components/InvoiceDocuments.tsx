import type { ClinicSettings, Invoice, Prescription, Patient, Visit } from '../types/clinic.ts';
import { formatDateTime, formatMoney, formatShortDate } from '../lib/db.ts';
import { Barcode } from './Barcode.tsx';

interface DocumentProps {
  settings: ClinicSettings;
  invoice: Invoice;
  compactPreview?: boolean;
}

export function buildSampleInvoice(settings: ClinicSettings): Invoice {
  const num = `${settings.invoicePrefix}${settings.nextInvoiceNumber}`;
  const items = [
    {
      id: 'sample-1',
      itemType: 'service' as const,
      name: 'Comprehensive Eye Exam',
      sku: 'EYE-EXM',
      quantity: 1,
      unitPrice: 15000,
      lineTotal: 15000,
    },
    {
      id: 'sample-2',
      itemType: 'inventory' as const,
      name: '1.60 Blue-Cut AR Lens Pair',
      sku: 'LNS-208',
      quantity: 1,
      unitPrice: 32000,
      lineTotal: 32000,
    },
  ];
  const subtotal = items.reduce((sum, li) => sum + li.lineTotal, 0);
  const taxAmount = settings.taxEnabled ? Number(((subtotal * settings.taxRate) / 100).toFixed(2)) : 0;
  const total = Number((subtotal + taxAmount).toFixed(2));

  return {
    id: 'sample-inv',
    invoiceNumber: num,
    patientId: 'sample-pt',
    patientName: 'Maya Patel',
    patientCode: 'EYE-1041',
    issuedAt: new Date().toISOString(),
    items,
    subtotal,
    discountType: 'amount',
    discountValue: 0,
    discountAmount: 0,
    taxEnabled: settings.taxEnabled,
    taxLabel: settings.taxLabel,
    taxRate: settings.taxRate,
    taxAmount,
    total,
    amountPaid: total,
    balanceDue: 0,
    status: 'paid',
    payments: [
      {
        id: 'sample-pay',
        invoiceId: 'sample-inv',
        paidAt: new Date().toISOString(),
        method: 'Card',
        amount: total,
        reference: 'VISA · 4821',
      },
    ],
    notes: '',
  };
}

/**
 * Crisp A4 Invoice sheet used in both live Settings preview and print output.
 */
export function A4InvoiceDocument({ settings, invoice, compactPreview = false }: DocumentProps) {
  const accent = settings.accentColor || '#0D6E6E';
  const cur = settings.currencySymbol || '₦';

  return (
    <div
      className={`bg-white text-[#121C24] border border-[#DCE3E8] ${
        compactPreview ? 'p-5 text-[11px]' : 'p-8 text-[13px]'
      } leading-relaxed`}
      style={{ fontFamily: '"DM Sans", system-ui, sans-serif' }}
    >
      {/* Header row */}
      <div className="flex items-start justify-between gap-4 pb-4 border-b" style={{ borderColor: '#E3E8EC' }}>
        <div className="flex items-start gap-3 min-w-0">
          {settings.showLogo && (
            settings.logoDataUrl ? (
              <img
                src={settings.logoDataUrl}
                alt={settings.clinicName}
                className={`${compactPreview ? 'h-10 w-10' : 'h-14 w-14'} object-contain shrink-0 rounded`}
              />
            ) : (
              <div
                className={`${compactPreview ? 'h-9 w-9 text-[12px]' : 'h-12 w-12 text-[15px]'} rounded flex items-center justify-center font-semibold text-white shrink-0`}
                style={{ backgroundColor: accent }}
              >
                {(settings.clinicName || 'C').slice(0, 2).toUpperCase()}
              </div>
            )
          )}
          <div className="min-w-0">
            <h3
              className={`${compactPreview ? 'text-[14px]' : 'text-[20px]'} font-bold tracking-tight leading-tight`}
              style={{ color: accent, fontFamily: '"Plus Jakarta Sans", system-ui, sans-serif' }}
            >
              {settings.clinicName || 'Clinic Name'}
            </h3>
            {settings.tagline && (
              <p className="text-[#556572] mt-0.5">{settings.tagline}</p>
            )}
            <p className="text-[#556572] mt-1">{settings.address}</p>
            <p className="text-[#556572]">
              {settings.phone}
              {settings.email ? ` · ${settings.email}` : ''}
            </p>
            {settings.registrationNo && (
              <p className="text-[#6B7A87] font-mono text-[0.88em] mt-0.5">
                Reg: {settings.registrationNo}
              </p>
            )}
          </div>
        </div>

        <div className="text-right shrink-0">
          <div
            className={`${compactPreview ? 'text-[12px]' : 'text-[18px]'} font-bold tracking-wide uppercase`}
            style={{ fontFamily: '"Plus Jakarta Sans", system-ui, sans-serif' }}
          >
            Invoice
          </div>
          <div className="font-mono font-semibold text-[#121C24] tabular-nums mt-0.5">
            {invoice.invoiceNumber}
          </div>
          <div className="text-[#556572] mt-1 tabular-nums">
            {formatDateTime(invoice.issuedAt)}
          </div>
          <div
            className="mt-1 font-medium capitalize"
            style={{
              color:
                invoice.status === 'paid'
                  ? '#15803D'
                  : invoice.status === 'partial'
                    ? '#B45309'
                    : '#B91C1C',
            }}
          >
            {invoice.status === 'paid' ? 'Paid in full' : invoice.status === 'partial' ? 'Partially paid' : 'Balance due'}
          </div>
        </div>
      </div>

      {/* Bill To & Header Note */}
      <div className="flex items-start justify-between gap-4 py-3 border-b border-[#EEF2F5]">
        <div>
          <div className="text-[#6B7A87] text-[0.88em] font-medium">Billed To</div>
          <div className="font-semibold text-[#121C24] mt-0.5">{invoice.patientName}</div>
          {settings.showPatientId && invoice.patientCode && (
            <div className="font-mono text-[#556572] text-[0.9em] mt-0.5">
              Patient ID: {invoice.patientCode}
            </div>
          )}
        </div>
        {settings.headerNote && (
          <p className="text-[#556572] text-right max-w-[58%]">{settings.headerNote}</p>
        )}
      </div>

      {/* Line items table */}
      <table className="w-full mt-3 border-collapse">
        <thead>
          <tr style={{ backgroundColor: `${accent}12` }}>
            <th className="text-left py-2 px-2 font-semibold text-[#121C24]">Description</th>
            <th className="text-right py-2 px-2 font-semibold text-[#121C24] w-14">Qty</th>
            <th className="text-right py-2 px-2 font-semibold text-[#121C24] w-24">Unit Price</th>
            <th className="text-right py-2 px-2 font-semibold text-[#121C24] w-24">Amount</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-[#EEF2F5]">
          {invoice.items.map((item) => (
            <tr key={item.id}>
              <td className="py-2 px-2">
                <div className="font-medium text-[#121C24]">{item.name}</div>
                {item.sku && <div className="font-mono text-[0.85em] text-[#6B7A87]">{item.sku}</div>}
              </td>
              <td className="py-2 px-2 text-right font-mono tabular-nums">{item.quantity}</td>
              <td className="py-2 px-2 text-right font-mono tabular-nums">{formatMoney(item.unitPrice, cur)}</td>
              <td className="py-2 px-2 text-right font-mono tabular-nums font-medium">{formatMoney(item.lineTotal, cur)}</td>
            </tr>
          ))}
        </tbody>
      </table>

      {/* Totals */}
      <div className="flex justify-end mt-4">
        <div className={`${compactPreview ? 'w-48' : 'w-64'} space-y-1.5`}>
          <div className="flex justify-between text-[#556572]">
            <span>Subtotal</span>
            <span className="font-mono tabular-nums">{formatMoney(invoice.subtotal, cur)}</span>
          </div>
          {invoice.discountAmount > 0 && (
            <div className="flex justify-between text-[#556572]">
              <span>
                Discount{invoice.discountType === 'percent' ? ` (${invoice.discountValue}%)` : ''}
              </span>
              <span className="font-mono tabular-nums">-{formatMoney(invoice.discountAmount, cur)}</span>
            </div>
          )}
          {settings.taxEnabled && (
            <div className="flex justify-between text-[#556572]">
              <span>
                {settings.taxLabel || 'Tax'} ({settings.taxRate}%)
              </span>
              <span className="font-mono tabular-nums">{formatMoney(invoice.taxAmount, cur)}</span>
            </div>
          )}
          <div
            className="flex justify-between pt-2 border-t font-bold text-[#121C24]"
            style={{ borderColor: accent }}
          >
            <span>Total</span>
            <span className="font-mono tabular-nums" style={{ color: accent }}>
              {formatMoney(invoice.total, cur)}
            </span>
          </div>
          <div className="flex justify-between text-[#556572]">
            <span>Paid</span>
            <span className="font-mono tabular-nums">{formatMoney(invoice.amountPaid, cur)}</span>
          </div>
          {invoice.balanceDue > 0 && (
            <div className="flex justify-between font-semibold text-[#B91C1C]">
              <span>Balance Due</span>
              <span className="font-mono tabular-nums">{formatMoney(invoice.balanceDue, cur)}</span>
            </div>
          )}
        </div>
      </div>

      {/* Bank details, Barcode & Signature */}
      <div className="mt-6 pt-4 border-t border-[#E3E8EC] grid grid-cols-2 gap-4 items-end">
        <div className="space-y-2">
          {settings.bankDetails && (
            <div>
              <div className="text-[0.85em] font-semibold text-[#374151]">Payment Details</div>
              <div className="text-[#556572]">{settings.bankDetails}</div>
            </div>
          )}
          {settings.showBarcode && (
            <Barcode value={invoice.invoiceNumber} height={compactPreview ? 24 : 32} className="items-start" />
          )}
        </div>

        <div className="text-right space-y-2">
          {settings.showSignatureLine && (
            <div className="pt-4">
              <div className="inline-block w-40 border-t border-[#94A3B8] pt-1 text-center text-[#556572] text-[0.9em]">
                Authorized Signature
              </div>
            </div>
          )}
        </div>
      </div>

      {settings.footerNote && (
        <p className="mt-4 pt-2 border-t border-[#F1F5F9] text-center text-[#6B7A87] text-[0.9em]">
          {settings.footerNote}
        </p>
      )}
    </div>
  );
}

/**
 * Clean ESC/POS-friendly 58mm / 80mm thermal receipt layout.
 */
export function ThermalReceiptDocument({
  settings,
  invoice,
  width = '80mm',
}: DocumentProps & { width?: '80mm' | '58mm' }) {
  const cur = settings.currencySymbol || '₦';
  const isNarrow = width === '58mm';
  const fontSizeClass =
    settings.thermalFontScale === 'compact'
      ? 'text-[9.5px]'
      : settings.thermalFontScale === 'large'
        ? 'text-[12px]'
        : 'text-[10.5px]';

  return (
    <div
      className={`bg-white text-[#111827] border border-[#DCE3E8] font-mono leading-snug mx-auto ${
        isNarrow ? 'w-[228px] p-3' : 'w-[300px] p-4'
      } ${fontSizeClass}`}
    >
      {/* Header */}
      <div className="text-center pb-2 border-b border-dashed border-[#6B7280]">
        {settings.showLogo && settings.logoDataUrl && (
          <img
            src={settings.logoDataUrl}
            alt={settings.clinicName}
            className="h-9 w-auto mx-auto mb-1.5 object-contain grayscale contrast-125"
          />
        )}
        <div className="font-bold text-[1.15em] tracking-tight">
          {settings.clinicName || 'Clinic Name'}
        </div>
        {settings.tagline && <div className="text-[0.9em] text-[#4B5563]">{settings.tagline}</div>}
        <div className="mt-1 text-[0.9em]">{settings.address}</div>
        <div className="text-[0.9em]">{settings.phone}</div>
        {settings.registrationNo && <div className="text-[0.85em]">Reg: {settings.registrationNo}</div>}
      </div>

      {/* Meta */}
      <div className="py-2 border-b border-dashed border-[#6B7280] space-y-0.5 tabular-nums">
        <div className="flex justify-between">
          <span>Receipt:</span>
          <span className="font-semibold">{invoice.invoiceNumber}</span>
        </div>
        <div className="flex justify-between">
          <span>Date:</span>
          <span>{new Date(invoice.issuedAt).toLocaleDateString()}</span>
        </div>
        <div className="flex justify-between">
          <span>Patient:</span>
          <span className="truncate max-w-[60%] text-right">{invoice.patientName}</span>
        </div>
        {settings.showPatientId && invoice.patientCode && (
          <div className="flex justify-between">
            <span>Patient ID:</span>
            <span>{invoice.patientCode}</span>
          </div>
        )}
      </div>

      {settings.headerNote && (
        <div className="py-1.5 text-center text-[0.9em] border-b border-dashed border-[#6B7280] text-[#374151]">
          {settings.headerNote}
        </div>
      )}

      {/* Items */}
      <div className="py-2 border-b border-dashed border-[#6B7280] space-y-1.5">
        {invoice.items.map((item) => (
          <div key={item.id}>
            <div className="font-medium break-words">{item.name}</div>
            <div className="flex justify-between tabular-nums text-[#374151]">
              <span>
                {item.quantity} x {formatMoney(item.unitPrice, cur)}
              </span>
              <span className="font-semibold text-[#111827]">{formatMoney(item.lineTotal, cur)}</span>
            </div>
          </div>
        ))}
      </div>

      {/* Totals */}
      <div className="py-2 border-b border-dashed border-[#6B7280] space-y-0.5 tabular-nums">
        <div className="flex justify-between">
          <span>Subtotal</span>
          <span>{formatMoney(invoice.subtotal, cur)}</span>
        </div>
        {invoice.discountAmount > 0 && (
          <div className="flex justify-between">
            <span>Discount</span>
            <span>-{formatMoney(invoice.discountAmount, cur)}</span>
          </div>
        )}
        {settings.taxEnabled && (
          <div className="flex justify-between">
            <span>
              {settings.taxLabel || 'Tax'} ({settings.taxRate}%)
            </span>
            <span>{formatMoney(invoice.taxAmount, cur)}</span>
          </div>
        )}
        <div className="flex justify-between font-bold text-[1.12em] pt-1 border-t border-dashed border-[#9CA3AF]">
          <span>TOTAL</span>
          <span>{formatMoney(invoice.total, cur)}</span>
        </div>
        <div className="flex justify-between pt-0.5">
          <span>Paid ({invoice.payments[0]?.method || 'Cash'})</span>
          <span>{formatMoney(invoice.amountPaid, cur)}</span>
        </div>
        {invoice.balanceDue > 0 && (
          <div className="flex justify-between font-semibold">
            <span>Balance Due</span>
            <span>{formatMoney(invoice.balanceDue, cur)}</span>
          </div>
        )}
      </div>

      {settings.showBarcode && (
        <div className="py-2.5 flex justify-center border-b border-dashed border-[#6B7280]">
          <Barcode value={invoice.invoiceNumber} height={28} />
        </div>
      )}

      {settings.showSignatureLine && (
        <div className="pt-5 pb-1 text-center">
          <div className="border-t border-[#6B7280] pt-1 text-[0.88em]">Signature</div>
        </div>
      )}

      {settings.footerNote && (
        <div className="pt-2 text-center text-[0.88em] text-[#374151]">
          {settings.footerNote}
        </div>
      )}

      <div className="pt-2 text-center text-[0.85em] tracking-wider text-[#6B7280]">
        *** THANK YOU ***
      </div>
    </div>
  );
}

/**
 * Printable A4/A5 Clinical Prescription Slip supporting Lab, Optical, and Dental Rx.
 */
export function PrescriptionPrintDocument({
  settings,
  patient,
  rx,
}: {
  settings: ClinicSettings;
  patient: Patient;
  rx: Prescription;
}) {
  const accent = settings.accentColor || '#0D6E6E';

  return (
    <div className="bg-white text-[#121C24] p-8 border border-[#DCE3E8] text-[13px] leading-relaxed">
      <div className="flex items-start justify-between pb-4 border-b border-[#E3E8EC]">
        <div>
          <h3 className="text-[20px] font-bold" style={{ color: accent }}>
            {settings.clinicName}
          </h3>
          <p className="text-[#556572]">{settings.address}</p>
          <p className="text-[#556572]">{settings.phone} · {settings.email}</p>
        </div>
        <div className="text-right">
          <div className="font-bold text-[15px]">
            {rx.rxType === 'spectacle'
              ? 'Spectacle / Glasses Rx'
              : rx.rxType === 'contact'
                ? 'Contact Lens Prescription'
                : 'Ocular Medication Rx'}
          </div>
          <div className="font-mono text-[#556572] mt-0.5">{rx.rxNumber}</div>
          <div className="text-[#556572] tabular-nums">{rx.issuedDate}</div>
        </div>
      </div>

      <div className="grid grid-cols-3 gap-4 py-3 border-b border-[#EEF2F5]">
        <div>
          <div className="text-[11px] text-[#6B7A87]">Patient</div>
          <div className="font-semibold">{patient.fullName}</div>
        </div>
        <div>
          <div className="text-[11px] text-[#6B7A87]">Patient ID / Sex</div>
          <div className="font-mono tabular-nums">{patient.patientCode} · {patient.sex}</div>
        </div>
        <div>
          <div className="text-[11px] text-[#6B7A87]">Optometrist</div>
          <div className="font-medium">{rx.prescriber}</div>
        </div>
      </div>

      <div className="py-5">
        {rx.rxType === 'spectacle' && 'odSphere' in rx.payload && (
          <div className="space-y-3">
            <table className="w-full border border-[#DCE3E8] border-collapse font-mono tabular-nums text-[12px]">
              <thead>
                <tr className="bg-[#F6F8F9]">
                  <th className="p-2 border border-[#DCE3E8] text-left">Eye</th>
                  <th className="p-2 border border-[#DCE3E8]">SPH</th>
                  <th className="p-2 border border-[#DCE3E8]">CYL</th>
                  <th className="p-2 border border-[#DCE3E8]">AXIS</th>
                  <th className="p-2 border border-[#DCE3E8]">ADD</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td className="p-2 border border-[#DCE3E8] font-semibold">OD (Right)</td>
                  <td className="p-2 border border-[#DCE3E8] text-center">{rx.payload.odSphere || '—'}</td>
                  <td className="p-2 border border-[#DCE3E8] text-center">{rx.payload.odCylinder || '—'}</td>
                  <td className="p-2 border border-[#DCE3E8] text-center">{rx.payload.odAxis || '—'}</td>
                  <td className="p-2 border border-[#DCE3E8] text-center">{rx.payload.odAdd || '—'}</td>
                </tr>
                <tr>
                  <td className="p-2 border border-[#DCE3E8] font-semibold">OS (Left)</td>
                  <td className="p-2 border border-[#DCE3E8] text-center">{rx.payload.osSphere || '—'}</td>
                  <td className="p-2 border border-[#DCE3E8] text-center">{rx.payload.osCylinder || '—'}</td>
                  <td className="p-2 border border-[#DCE3E8] text-center">{rx.payload.osAxis || '—'}</td>
                  <td className="p-2 border border-[#DCE3E8] text-center">{rx.payload.osAdd || '—'}</td>
                </tr>
              </tbody>
            </table>
            <div className="text-[#556572]">
              PD: <span className="font-mono text-[#121C24] font-medium">{rx.payload.pd}</span>
              {' · '}Lens: <span className="text-[#121C24] font-medium">{rx.payload.lensType}</span>
              {rx.payload.expiryMonths ? ` · Valid ${rx.payload.expiryMonths} months` : ''}
            </div>
          </div>
        )}

        {rx.rxType === 'contact' && 'brand' in rx.payload && (
          <div className="space-y-3">
            <div className="text-[#556572]">
              Brand: <span className="text-[#121C24] font-medium">{rx.payload.brand}</span>
              {' · '}Schedule: <span className="text-[#121C24] font-medium">{rx.payload.wearSchedule}</span>
            </div>
            <table className="w-full border border-[#DCE3E8] border-collapse font-mono tabular-nums text-[12px]">
              <thead>
                <tr className="bg-[#F6F8F9]">
                  <th className="p-2 border border-[#DCE3E8] text-left">Eye</th>
                  <th className="p-2 border border-[#DCE3E8]">BC</th>
                  <th className="p-2 border border-[#DCE3E8]">DIA</th>
                  <th className="p-2 border border-[#DCE3E8]">PWR</th>
                  <th className="p-2 border border-[#DCE3E8]">CYL</th>
                  <th className="p-2 border border-[#DCE3E8]">AXIS</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td className="p-2 border border-[#DCE3E8] font-semibold">OD (Right)</td>
                  <td className="p-2 border border-[#DCE3E8] text-center">{rx.payload.odBaseCurve || '—'}</td>
                  <td className="p-2 border border-[#DCE3E8] text-center">{rx.payload.odDiameter || '—'}</td>
                  <td className="p-2 border border-[#DCE3E8] text-center">{rx.payload.odPower || '—'}</td>
                  <td className="p-2 border border-[#DCE3E8] text-center">{rx.payload.odCylinder || '—'}</td>
                  <td className="p-2 border border-[#DCE3E8] text-center">{rx.payload.odAxis || '—'}</td>
                </tr>
                <tr>
                  <td className="p-2 border border-[#DCE3E8] font-semibold">OS (Left)</td>
                  <td className="p-2 border border-[#DCE3E8] text-center">{rx.payload.osBaseCurve || '—'}</td>
                  <td className="p-2 border border-[#DCE3E8] text-center">{rx.payload.osDiameter || '—'}</td>
                  <td className="p-2 border border-[#DCE3E8] text-center">{rx.payload.osPower || '—'}</td>
                  <td className="p-2 border border-[#DCE3E8] text-center">{rx.payload.osCylinder || '—'}</td>
                  <td className="p-2 border border-[#DCE3E8] text-center">{rx.payload.osAxis || '—'}</td>
                </tr>
              </tbody>
            </table>
          </div>
        )}

        {rx.rxType === 'medication' && 'medications' in rx.payload && (
          <div className="space-y-3">
            {rx.payload.diagnosis && (
              <div className="text-[#556572]">
                Assessment: <span className="text-[#121C24] font-medium">{rx.payload.diagnosis}</span>
              </div>
            )}
            <table className="w-full border border-[#DCE3E8] border-collapse text-[12px]">
              <thead>
                <tr className="bg-[#F6F8F9]">
                  <th className="p-2 border border-[#DCE3E8] text-left">Medication</th>
                  <th className="p-2 border border-[#DCE3E8] text-left">Eye</th>
                  <th className="p-2 border border-[#DCE3E8] text-left">Dose</th>
                  <th className="p-2 border border-[#DCE3E8] text-left">Frequency</th>
                  <th className="p-2 border border-[#DCE3E8] text-left">Duration</th>
                </tr>
              </thead>
              <tbody>
                {rx.payload.medications.map((m, i) => (
                  <tr key={i}>
                    <td className="p-2 border border-[#DCE3E8] font-medium">{m.name}</td>
                    <td className="p-2 border border-[#DCE3E8]">{m.eye}</td>
                    <td className="p-2 border border-[#DCE3E8]">{m.dosage}</td>
                    <td className="p-2 border border-[#DCE3E8]">{m.frequency}</td>
                    <td className="p-2 border border-[#DCE3E8]">{m.duration}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {rx.notes && (
          <p className="mt-4 text-[#556572]">
            Notes: <span className="text-[#121C24]">{rx.notes}</span>
          </p>
        )}
      </div>

      <div className="mt-8 pt-4 border-t border-[#E3E8EC] flex items-end justify-between">
        <Barcode value={rx.rxNumber} height={28} />
        <div className="w-48 border-t border-[#94A3B8] pt-1 text-center text-[#556572] text-[12px]">
          {rx.prescriber}
        </div>
      </div>
    </div>
  );
}

/**
 * Wallet-sized CR80 (85.6mm x 54mm) scannable Patient ID Card.
 * Barcode encodes patientCode (e.g. EYE-1041) for instant lookup & starting consultations.
 */
export function PatientIdCardDocument({
  settings,
  patient,
}: {
  settings: ClinicSettings;
  patient: Patient;
}) {
  const accent = settings.accentColor || '#0D6E6E';

  return (
    <div
      className="bg-white text-[#121C24] border border-[#CBD5E1] rounded-lg overflow-hidden shadow-sm flex flex-col justify-between"
      style={{
        width: '324px',
        height: '204px',
        fontFamily: '"DM Sans", system-ui, sans-serif',
      }}
    >
      {/* Accent Header Band */}
      <div
        className="px-4 py-2.5 flex items-center justify-between gap-2 text-white"
        style={{ backgroundColor: accent }}
      >
        <div className="flex items-center gap-2 min-w-0">
          {settings.showLogo && settings.logoDataUrl ? (
            <img
              src={settings.logoDataUrl}
              alt={settings.clinicName}
              className="w-6 h-6 object-contain bg-white rounded-sm p-0.5 shrink-0"
            />
          ) : (
            <div className="w-6 h-6 rounded-sm bg-white/20 flex items-center justify-center text-[10px] font-bold shrink-0">
              {(settings.clinicName || 'CV').slice(0, 2).toUpperCase()}
            </div>
          )}
          <div className="min-w-0">
            <div
              className="text-[12px] font-bold leading-tight truncate"
              style={{ fontFamily: '"Plus Jakarta Sans", system-ui, sans-serif' }}
            >
              {settings.clinicName}
            </div>
            <div className="text-[9px] text-white/85 truncate">{settings.phone}</div>
          </div>
        </div>
        <div className="text-[9px] font-mono uppercase tracking-wider text-white/90 shrink-0">
          Patient Card
        </div>
      </div>

      {/* Patient Details */}
      <div className="px-4 pt-2.5 pb-1 flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="text-[15px] font-bold leading-tight text-[#121C24] truncate">
            {patient.fullName}
          </div>
          <div className="mt-0.5 text-[10.5px] text-[#4B5A66] tabular-nums">
            {patient.sex}
            {patient.dateOfBirth ? ` · DOB ${patient.dateOfBirth}` : ''}
          </div>
          <div className="mt-0.5 text-[10px] text-[#556572] font-mono tabular-nums truncate">
            {patient.phone}
          </div>
          {patient.allergies && patient.allergies.toLowerCase() !== 'none reported' && (
            <div className="mt-0.5 text-[9.5px] font-medium text-[#B91C1C] truncate">
              Allergy: {patient.allergies}
            </div>
          )}
        </div>
        <div className="text-right shrink-0">
          <div className="text-[9px] text-[#6B7A87] uppercase tracking-wider">Card ID</div>
          <div className="font-mono text-[12px] font-bold tabular-nums" style={{ color: accent }}>
            {patient.patientCode}
          </div>
        </div>
      </div>

      {/* Scannable Barcode Footer */}
      <div className="px-4 pb-2.5 pt-1 border-t border-[#EEF2F5] flex flex-col items-center">
        <Barcode value={patient.patientCode} height={34} showText={false} className="w-full max-w-[230px]" />
        <div className="mt-0.5 w-full flex items-center justify-between text-[9px] text-[#6B7A87]">
          <span className="font-mono font-medium text-[#374151] tracking-[0.12em]">
            {patient.patientCode}
          </span>
          <span>Present card at check-in</span>
        </div>
      </div>
    </div>
  );
}

/**
 * Clean printable A4 Patient Clinical Record & Complete Visit History Summary.
 */
export function PatientRecordPrintDocument({
  settings,
  patient,
  visits,
  prescriptions,
  invoices,
}: {
  settings: ClinicSettings;
  patient: Patient;
  visits: Visit[];
  prescriptions: Prescription[];
  invoices: Invoice[];
}) {
  const accent = settings.accentColor || '#0D6E6E';
  const cur = settings.currencySymbol || '₦';
  const sortedVisits = [...visits].sort((a, b) => b.visitDate.localeCompare(a.visitDate));
  const sortedRx = [...prescriptions].sort((a, b) => b.issuedDate.localeCompare(a.issuedDate));
  const totalBilled = invoices.reduce((sum, inv) => sum + inv.total, 0);
  const totalDue = invoices.reduce((sum, inv) => sum + inv.balanceDue, 0);

  return (
    <div
      className="bg-white text-[#121C24] p-8 border border-[#DCE3E8] text-[12.5px] leading-relaxed space-y-5"
      style={{ fontFamily: '"DM Sans", system-ui, sans-serif' }}
    >
      {/* Clinic Header */}
      <div className="flex items-start justify-between gap-4 pb-4 border-b border-[#E3E8EC]">
        <div className="flex items-start gap-3">
          {settings.showLogo && settings.logoDataUrl ? (
            <img
              src={settings.logoDataUrl}
              alt={settings.clinicName}
              className="h-12 w-12 object-contain rounded shrink-0"
            />
          ) : (
            <div
              className="h-11 w-11 rounded flex items-center justify-center font-bold text-white text-[14px] shrink-0"
              style={{ backgroundColor: accent }}
            >
              {(settings.clinicName || 'CV').slice(0, 2).toUpperCase()}
            </div>
          )}
          <div>
            <h3
              className="text-[19px] font-bold leading-tight"
              style={{ color: accent, fontFamily: '"Plus Jakarta Sans", system-ui, sans-serif' }}
            >
              {settings.clinicName}
            </h3>
            <p className="text-[#556572]">{settings.address}</p>
            <p className="text-[#556572]">
              {settings.phone}
              {settings.email ? ` · ${settings.email}` : ''}
            </p>
          </div>
        </div>
        <div className="text-right shrink-0">
          <div
            className="text-[15px] font-bold uppercase tracking-wide"
            style={{ fontFamily: '"Plus Jakarta Sans", system-ui, sans-serif' }}
          >
            Patient Clinical Record
          </div>
          <div className="font-mono text-[#556572] mt-0.5">{patient.patientCode}</div>
          <div className="text-[#6B7A87] text-[11px] mt-0.5 tabular-nums">
            Printed {new Date().toLocaleDateString()}
          </div>
        </div>
      </div>

      {/* Patient Demographics */}
      <div className="grid grid-cols-3 gap-4 pb-4 border-b border-[#EEF2F5]">
        <div>
          <div className="text-[10.5px] uppercase tracking-wider text-[#6B7A87]">Patient</div>
          <div className="font-semibold text-[14px] mt-0.5">{patient.fullName}</div>
          <div className="text-[#556572] mt-0.5">
            {patient.sex}
            {patient.dateOfBirth ? ` · DOB ${patient.dateOfBirth}` : ''}
            {patient.bloodGroup ? ` · ${patient.bloodGroup}` : ''}
          </div>
        </div>
        <div>
          <div className="text-[10.5px] uppercase tracking-wider text-[#6B7A87]">Contact</div>
          <div className="font-mono text-[#121C24] mt-0.5">{patient.phone}</div>
          {patient.email && <div className="text-[#556572]">{patient.email}</div>}
          {patient.address && <div className="text-[#556572]">{patient.address}</div>}
        </div>
        <div>
          <div className="text-[10.5px] uppercase tracking-wider text-[#6B7A87]">Allergies & Summary</div>
          <div
            className={`font-semibold mt-0.5 ${
              patient.allergies && patient.allergies.toLowerCase() !== 'none reported'
                ? 'text-[#B91C1C]'
                : 'text-[#121C24]'
            }`}
          >
            {patient.allergies || 'None reported'}
          </div>
          <div className="text-[#556572] mt-0.5 tabular-nums">
            {sortedVisits.length} exams · {sortedRx.length} Rx
          </div>
        </div>
      </div>

      {/* Visit History */}
      <div>
        <h4 className="text-[13px] font-bold uppercase tracking-wider text-[#374151] mb-2">
          Visit & Eye Exam History ({sortedVisits.length})
        </h4>
        {sortedVisits.length === 0 ? (
          <p className="text-[#6B7A87] italic">No eye exams recorded.</p>
        ) : (
          <div className="divide-y divide-[#E3E8EC] border border-[#E3E8EC] rounded">
            {sortedVisits.map((v) => {
              const linkedRx = sortedRx.filter((r) => r.visitId === v.id);
              return (
                <div key={v.id} className="p-3 space-y-1">
                  <div className="flex items-start justify-between gap-3">
                    <div className="font-semibold text-[#121C24]">{v.chiefComplaint}</div>
                    <div className="font-mono text-[11px] text-[#556572] shrink-0 tabular-nums">
                      {formatShortDate(v.visitDate)} · {v.clinician}
                    </div>
                  </div>
                  {v.vitals && (
                    <div className="font-mono text-[11.5px] text-[#374151]">{v.vitals}</div>
                  )}
                  {v.clinicalNotes && <p className="text-[#374151]">{v.clinicalNotes}</p>}
                  {linkedRx.length > 0 && (
                    <div className="text-[11px] text-[#556572] pt-1">
                      Linked Rx:{' '}
                      <span className="font-mono text-[#121C24]">
                        {linkedRx.map((r) => `${r.rxNumber} (${r.rxType})`).join(', ')}
                      </span>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Prescriptions Table */}
      <div>
        <h4 className="text-[13px] font-bold uppercase tracking-wider text-[#374151] mb-2">
          Prescriptions Issued ({sortedRx.length})
        </h4>
        {sortedRx.length === 0 ? (
          <p className="text-[#6B7A87] italic">No prescriptions issued.</p>
        ) : (
          <table className="w-full border-collapse text-[11.5px] border border-[#E3E8EC]">
            <thead>
              <tr className="bg-[#F6F8F9] text-[#556572]">
                <th className="p-2 text-left border-b border-[#E3E8EC]">Rx #</th>
                <th className="p-2 text-left border-b border-[#E3E8EC]">Date</th>
                <th className="p-2 text-left border-b border-[#E3E8EC]">Type</th>
                <th className="p-2 text-left border-b border-[#E3E8EC]">Summary</th>
                <th className="p-2 text-left border-b border-[#E3E8EC]">Prescriber</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#EEF2F5]">
              {sortedRx.map((r) => {
                let summary = r.notes || '—';
                if (r.rxType === 'spectacle' && 'odSphere' in r.payload) {
                  summary = `OD ${r.payload.odSphere || 'pl'}/${r.payload.odCylinder || '0'} x${r.payload.odAxis || '0'} · OS ${r.payload.osSphere || 'pl'}/${r.payload.osCylinder || '0'} x${r.payload.osAxis || '0'} · PD ${r.payload.pd}`;
                } else if (r.rxType === 'contact' && 'brand' in r.payload) {
                  summary = `${r.payload.brand} (${r.payload.wearSchedule}) · OD ${r.payload.odPower || '—'} / OS ${r.payload.osPower || '—'}`;
                } else if (r.rxType === 'medication' && 'medications' in r.payload) {
                  summary = r.payload.medications.map((m) => `${m.name} (${m.eye})`).join('; ');
                }
                return (
                  <tr key={r.id}>
                    <td className="p-2 font-mono font-medium whitespace-nowrap">{r.rxNumber}</td>
                    <td className="p-2 font-mono whitespace-nowrap tabular-nums">{r.issuedDate}</td>
                    <td className="p-2 capitalize whitespace-nowrap">{r.rxType}</td>
                    <td className="p-2">{summary}</td>
                    <td className="p-2 whitespace-nowrap">{r.prescriber}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>

      {/* Billing Summary */}
      {invoices.length > 0 && (
        <div>
          <h4 className="text-[13px] font-bold uppercase tracking-wider text-[#374151] mb-2">
            Billing Summary
          </h4>
          <div className="flex items-center justify-between text-[12px] border border-[#E3E8EC] rounded px-3 py-2 bg-[#FAFBFB] tabular-nums">
            <span>{invoices.length} invoice{invoices.length === 1 ? '' : 's'} recorded</span>
            <span>
              Total Billed: <strong className="font-mono">{formatMoney(totalBilled, cur)}</strong>
              {' · '}
              Balance Due:{' '}
              <strong className={`font-mono ${totalDue > 0 ? 'text-[#B91C1C]' : 'text-[#15803D]'}`}>
                {formatMoney(totalDue, cur)}
              </strong>
            </span>
          </div>
        </div>
      )}

      {/* Footer / Signature */}
      <div className="pt-6 border-t border-[#E3E8EC] flex items-end justify-between">
        <Barcode value={patient.patientCode} height={24} className="items-start" />
        <div className="w-52 border-t border-[#94A3B8] pt-1 text-center text-[#556572] text-[11px]">
          Attending Optometrist / Clinic Stamp
        </div>
      </div>
    </div>
  );
}
