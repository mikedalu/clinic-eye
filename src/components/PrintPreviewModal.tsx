import { useState, useEffect } from 'react';
import { Printer, X } from 'lucide-react';
import type { ClinicSettings, Invoice, PaperSize } from '../types/clinic.ts';
import { A4InvoiceDocument, ThermalReceiptDocument } from './InvoiceDocuments.tsx';

interface PrintPreviewModalProps {
  open: boolean;
  onClose: () => void;
  settings: ClinicSettings;
  invoice: Invoice;
  initialPaper?: PaperSize;
  onTriggerPrint: (paper: PaperSize, invoice: Invoice) => void;
}

export function PrintPreviewModal({
  open,
  onClose,
  settings,
  invoice,
  initialPaper,
  onTriggerPrint,
}: PrintPreviewModalProps) {
  const [paper, setPaper] = useState<PaperSize>(initialPaper || settings.defaultPaperSize);

  useEffect(() => {
    if (open) {
      setPaper(initialPaper || settings.defaultPaperSize);
    }
  }, [open, initialPaper, settings.defaultPaperSize]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#0F172A]/45 p-4 no-print"
      onClick={onClose}
    >
      <div
        className="w-full max-w-4xl max-h-[90vh] bg-white border border-[#D8E0E6] rounded-lg flex flex-col overflow-hidden shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-4 px-5 py-3.5 border-b border-[#E3E8EC]">
          <div className="min-w-0">
            <h3 className="text-[15px] font-semibold text-[#121C24] truncate">
              Print Preview — {invoice.invoiceNumber}
            </h3>
            <p className="text-[12px] text-[#556572]">
              {invoice.patientName} · Choose paper format before printing
            </p>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <div className="flex items-center gap-1 p-1 bg-[#F1F5F8] rounded-md">
              {(['A4', '80mm', '58mm'] as PaperSize[]).map((size) => (
                <button
                  key={size}
                  type="button"
                  onClick={() => setPaper(size)}
                  className={`px-3 py-1 text-[12px] font-medium rounded whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                    paper === size
                      ? 'bg-white text-[#121C24] shadow-xs'
                      : 'text-[#556572] hover:text-[#121C24]'
                  }`}
                >
                  {size}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={() => onTriggerPrint(paper, invoice)}
              className="inline-flex items-center gap-2 px-4 py-2 text-[13px] font-medium text-white bg-brand rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Printer className="w-4 h-4" />
              Print {paper}
            </button>

            <button
              type="button"
              onClick={onClose}
              aria-label="Close preview"
              className="p-2 text-[#556572] hover:text-[#121C24] hover:bg-[#F1F5F8] rounded-md cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-auto bg-[#F0F4F6] p-6">
          {paper === 'A4' ? (
            <div className="max-w-[760px] mx-auto shadow-sm">
              <A4InvoiceDocument settings={settings} invoice={invoice} />
            </div>
          ) : (
            <div className="flex justify-center py-2">
              <div className="shadow-sm">
                <ThermalReceiptDocument settings={settings} invoice={invoice} width={paper} />
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
