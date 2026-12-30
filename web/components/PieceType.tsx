"use client";

import { useT } from "@/lib/i18n";
import { type PieceType, SHELVES, TYPES } from "@/lib/pieces";

/** Which kind of piece, shelf by shelf. */
export default function PieceTypeSelect({ value, onChange, className = "", types = TYPES }: { value: PieceType | null; onChange: (t: PieceType) => void; className?: string; types?: typeof TYPES }) {
  const T = useT();
  return (
    <select value={value ?? ""} onChange={(e) => onChange(e.target.value as PieceType)} aria-label={T("Category")} className={`rounded-lg border border-line bg-panel px-2 py-2 text-sm text-ink ${className}`}>
      {!value && <option value="" disabled>{T("Category")}</option>}
      {SHELVES.map((s) => {
        const on = types.filter((t) => t.shelf === s);
        return on.length ? <optgroup key={s} label={T(s)}>{on.map((t) => <option key={t.id} value={t.id}>{T(t.label)}</option>)}</optgroup> : null;
      })}
    </select>
  );
}
