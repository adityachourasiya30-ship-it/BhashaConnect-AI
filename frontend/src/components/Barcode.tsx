"use client";

import { useMemo } from "react";

interface BarcodeProps {
  value: string;
}

interface BarRect {
  x: number;
  width: number;
}

function generateBars(value: string): { bars: BarRect[]; totalWidth: number } {
  const seed = value.toUpperCase() || "ORD-100";
  const bars: BarRect[] = [];
  let cursor = 0;

  // Start guard
  bars.push({ x: cursor, width: 2 });
  cursor += 3.5;
  bars.push({ x: cursor, width: 1 });
  cursor += 3;

  for (let i = 0; i < seed.length; i++) {
    const code = seed.charCodeAt(i);
    const w1 = 1 + (code % 3) * 0.7;
    const g1 = 1.6 + ((code >> 1) % 2) * 1.1;
    const w2 = 1 + ((code >> 2) % 2) * 1.2;
    const g2 = 1.8 + ((code >> 3) % 2) * 1.2;

    bars.push({ x: cursor, width: w1 });
    cursor += w1 + g1;
    bars.push({ x: cursor, width: w2 });
    cursor += w2 + g2;
  }

  // Stop guard
  bars.push({ x: cursor, width: 1 });
  cursor += 2.6;
  bars.push({ x: cursor, width: 2 });
  cursor += 2;

  return { bars, totalWidth: cursor };
}

export function Barcode({ value }: BarcodeProps) {
  const { bars, totalWidth } = useMemo(() => generateBars(value), [value]);

  return (
    <div className="wb-barcode-wrap" aria-hidden="true">
      <svg
        width={Math.min(112, Math.max(88, Math.round(totalWidth * 1.1)))}
        height={28}
        viewBox={`0 0 ${totalWidth} 28`}
        preserveAspectRatio="none"
      >
        {bars.map((bar, index) => (
          <rect
            key={`${value}-${index}`}
            x={bar.x}
            y={0}
            width={bar.width}
            height={28}
            fill={index % 4 === 0 ? "#F5EBE0" : "#B8A390"}
            opacity={index % 3 === 0 ? 0.92 : 0.72}
          />
        ))}
      </svg>
      <span className="wb-barcode-sub tabular">AWB · {value.replace("-", "")}IN</span>
    </div>
  );
}
