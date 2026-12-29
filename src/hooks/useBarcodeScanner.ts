import { useEffect, useRef } from 'react';

/**
 * Keyboard-wedge USB/Bluetooth barcode scanner listener.
 * Detects rapid keystrokes (< 65ms interval) terminated by Enter when enabled.
 */
export function useBarcodeScanner(
  enabled: boolean,
  onScan: (barcode: string) => void
): void {
  const bufferRef = useRef<string>('');
  const lastKeyTimeRef = useRef<number>(0);

  useEffect(() => {
    if (!enabled) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName?.toLowerCase();
      // Ignore normal typing inside textareas or editable fields unless it's specifically tagged for scanning
      if (tag === 'textarea' || (target?.isContentEditable ?? false)) {
        return;
      }

      const now = Date.now();
      const delta = now - lastKeyTimeRef.current;

      if (e.key === 'Enter') {
        if (bufferRef.current.length >= 4 && delta < 120) {
          const code = bufferRef.current.trim();
          bufferRef.current = '';
          e.preventDefault();
          onScan(code);
        } else {
          bufferRef.current = '';
        }
        return;
      }

      if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
        if (delta > 80) {
          bufferRef.current = e.key;
        } else {
          bufferRef.current += e.key;
        }
        lastKeyTimeRef.current = now;
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [enabled, onScan]);
}
