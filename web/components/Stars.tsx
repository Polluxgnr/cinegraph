"use client";

import { useT } from "@/lib/i18n";

import { useState } from "react";
import { fmtNum } from "@/lib/format";

/** Half-star rating input, 0.5–5, like Letterboxd. */
export default function Stars({
  value,
  onChange,
  size = 28,
}: {
  value: number | null;
  onChange?: (v: number) => void;
  size?: number;
}) {
  const T = useT();
  const [hover, setHover] = useState<number | null>(null);
  const shown = hover ?? value ?? 0;
  return (
    <div className="flex items-center gap-0.5" onMouseLeave={() => setHover(null)} role="group" aria-label={T("Rating")}>
      {[1, 2, 3, 4, 5].map((i) => {
        const fill = shown >= i ? 1 : shown >= i - 0.5 ? 0.5 : 0;
        return (
          <div key={i} className={onChange ? "relative pointer-coarse:p-1.5" : "relative"}>
            <div className="relative" style={{ width: size, height: size }}>
            <svg viewBox="0 0 24 24" width={size} height={size} className="text-line">
              <path fill="currentColor" d="M12 2.5l2.9 6 6.6.8-4.9 4.5 1.3 6.5L12 17l-5.9 3.3 1.3-6.5L2.5 9.3l6.6-.8z" />
            </svg>
            <div className="absolute inset-0 overflow-hidden text-accent" style={{ width: `${fill * 100}%` }}>
              <svg viewBox="0 0 24 24" width={size} height={size}>
                <path fill="currentColor" d="M12 2.5l2.9 6 6.6.8-4.9 4.5 1.3 6.5L12 17l-5.9 3.3 1.3-6.5L2.5 9.3l6.6-.8z" />
              </svg>
            </div>
            </div>
            {onChange && (
              <>
                <button
                  aria-label={T("{n} stars", { n: fmtNum(i - 0.5, 1) })}
                  className="absolute inset-y-0 left-0 w-1/2 pointer-coarse:hidden"
                  onPointerEnter={(ev) => ev.pointerType === "mouse" && setHover(i - 0.5)}
                  onClick={() => onChange(i - 0.5)}
                />
                <button
                  aria-label={T(i === 1 ? "{n} star" : "{n} stars", { n: i })}
                  className="absolute inset-y-0 right-0 w-1/2 pointer-coarse:w-full"
                  onPointerEnter={(ev) => ev.pointerType === "mouse" && setHover(i)}
                  // under a finger half a star is too small: a second tap on the same star takes the half off
                  onClick={(ev) => onChange((ev.nativeEvent as PointerEvent).pointerType === "touch" && value === i ? i - 0.5 : i)}
                />
              </>
            )}
          </div>
        );
      })}
      {value != null && <span className="ml-2 text-sm text-muted">{fmtNum(value, value % 1 ? 1 : 0)}</span>}
    </div>
  );
}
