import { Printer, X, ScanBarcode } from 'lucide-react';
import type { ClinicSettings, Patient } from '../types/clinic.ts';
import { PatientIdCardDocument } from './InvoiceDocuments.tsx';

interface PatientCardPreviewModalProps {
  open: boolean;
  onClose: () => void;
  settings: ClinicSettings;
  patient: Patient | null;
  onPrintCard: (patient: Patient) => void;
  onStartConsultation?: (patient: Patient) => void;
}

export function PatientCardPreviewModal({
  open,
  onClose,
  settings,
  patient,
  onPrintCard,
  onStartConsultation,
}: PatientCardPreviewModalProps) {
  if (!open || !patient) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#0F172A]/45 p-4 no-print"
      onClick={onClose}
    >
      <div
        className="w-full max-w-lg bg-white border border-[#D8E0E6] rounded-lg overflow-hidden shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-4 px-5 py-3.5 border-b border-[#E3E8EC]">
          <div className="min-w-0">
            <h3 className="text-[15px] font-semibold text-[#121C24] truncate">
              Patient ID Card — {patient.patientCode}
            </h3>
            <p className="text-[12px] text-[#556572]">
              CR80 wallet size (85.6 × 54 mm) · Scannable at reception or exam room
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close card preview"
            className="p-1.5 text-[#556572] hover:text-[#121C24] rounded-md cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="bg-[#EEF2F5] py-8 px-6 flex flex-col items-center gap-4">
          <div className="shadow-md rounded-lg">
            <PatientIdCardDocument settings={settings} patient={patient} />
          </div>
          <div className="inline-flex items-center gap-1.5 text-[12px] text-[#4B5A66]">
            <ScanBarcode className="w-4 h-4 text-brand" />
            Scanning <span className="font-mono font-medium text-[#121C24]">{patient.patientCode}</span> opens this chart immediately
          </div>
        </div>

        <div className="px-5 py-3.5 border-t border-[#E3E8EC] flex items-center justify-between gap-3 flex-wrap">
          {onStartConsultation ? (
            <button
              type="button"
              onClick={() => {
                onClose();
                onStartConsultation(patient);
              }}
              className="px-3.5 py-2 text-[13px] font-medium bg-white border border-[#D4DCE2] rounded-md text-[#121C24] hover:bg-[#F6F8F9] cursor-pointer whitespace-nowrap"
            >
              Start Consultation
            </button>
          ) : (
            <span />
          )}

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-3.5 py-2 text-[13px] font-medium bg-white border border-[#D4DCE2] rounded-md text-[#3B4B57] hover:bg-[#F6F8F9] cursor-pointer whitespace-nowrap"
            >
              Close
            </button>
            <button
              type="button"
              onClick={() => onPrintCard(patient)}
              className="inline-flex items-center gap-2 px-4 py-2 text-[13px] font-medium text-white bg-brand rounded-md cursor-pointer whitespace-nowrap"
            >
              <Printer className="w-4 h-4" />
              Print Card
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
