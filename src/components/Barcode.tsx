interface BarcodeProps {
  value: string;
  height?: number;
  className?: string;
  showText?: boolean;
}

/**
 * Crisp offline SVG barcode renderer inspired by Code 128 visual rhythm.
 * Deterministic pattern derived from the input string so invoice numbers & SKUs stay consistent.
 */
export function Barcode({ value, height = 34, className = '', showText = true }: BarcodeProps) {
  const safeVal = (value || 'INV-1001').toUpperCase();
  const bars: { x: number; w: number }[] = [];
  let cursor = 2;

  // Quiet start guard
  bars.push({ x: cursor, w: 2 }); cursor += 3;
  bars.push({ x: cursor, w: 1 }); cursor += 3;
  bars.push({ x: cursor, w: 2 }); cursor += 4;

  for (let i = 0; i < safeVal.length; i++) {
    const code = safeVal.charCodeAt(i);
    const p1 = (code % 3) + 1;
    const s1 = ((code >> 1) % 2) + 1;
    const p2 = ((code >> 2) % 3) + 1;
    const s2 = ((code >> 3) % 2) + 1;
    bars.push({ x: cursor, w: p1 }); cursor += p1 + s1;
    bars.push({ x: cursor, w: p2 }); cursor += p2 + s2;
  }

  // Stop guard
  bars.push({ x: cursor, w: 2 }); cursor += 3;
  bars.push({ x: cursor, w: 1 }); cursor += 3;
  bars.push({ x: cursor, w: 2 }); cursor += 4;

  return (
    <div className={`inline-flex flex-col items-center ${className}`}>
      <svg
        width="100%"
        height={height}
        viewBox={`0 0 ${cursor} ${height}`}
        preserveAspectRatio="xMidYMid meet"
        aria-label={`Barcode ${safeVal}`}
        className="max-w-full"
      >
        {bars.map((b, idx) => (
          <rect key={idx} x={b.x} y={0} width={b.w} height={height} fill="#111827" />
        ))}
      </svg>
      {showText && (
        <span className="mt-1 font-mono text-[10px] tracking-[0.14em] text-[#374151] tabular-nums">
          {safeVal}
        </span>
      )}
    </div>
  );
}
