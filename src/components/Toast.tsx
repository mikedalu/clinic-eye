import { CheckCircle2, AlertCircle, Info, X } from 'lucide-react';

export interface ToastMessage {
  id: string;
  tone: 'success' | 'error' | 'info';
  message: string;
}

export function ToastStack({
  toasts,
  onDismiss,
}: {
  toasts: ToastMessage[];
  onDismiss: (id: string) => void;
}) {
  if (toasts.length === 0) return null;

  return (
    <div className="fixed bottom-5 right-5 z-[60] flex flex-col gap-2 max-w-sm no-print">
      {toasts.map((t) => {
        const Icon =
          t.tone === 'success' ? CheckCircle2 : t.tone === 'error' ? AlertCircle : Info;
        const iconColor =
          t.tone === 'success'
            ? 'text-[#15803D]'
            : t.tone === 'error'
              ? 'text-[#B91C1C]'
              : 'text-brand';

        return (
          <div
            key={t.id}
            role="status"
            className="flex items-start gap-2.5 bg-white border border-[#D8E0E6] rounded-lg px-3.5 py-2.5 shadow-md text-[13px] text-[#121C24]"
          >
            <Icon className={`w-4 h-4 mt-0.5 shrink-0 ${iconColor}`} />
            <span className="flex-1 leading-snug">{t.message}</span>
            <button
              type="button"
              onClick={() => onDismiss(t.id)}
              aria-label="Dismiss message"
              className="text-[#6B7A87] hover:text-[#121C24] cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        );
      })}
    </div>
  );
}
