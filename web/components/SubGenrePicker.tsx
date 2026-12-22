"use client";

import { useMemo, useState } from "react";
import type { FilmData } from "@/lib/data";
import { useT } from "@/lib/i18n";
import { matchingFamily, subGenreCounts } from "@/lib/subgenres";

/**
 * Sub-genres, two levels deep: the families in one line, the open family's sub-genres under it. Several can be on
 * at once (any of them). `within`: only count titles of this genre, and open the family that goes with it.
 */
export default function SubGenrePicker({ d, value, onChange, within, wrap = false }: {
  d: FilmData; value: string[]; onChange: (ids: string[]) => void; within?: string | null; wrap?: boolean;
}) {
  const T = useT();
  const [picked, setPicked] = useState<string | null>(null);
  const families = useMemo(() => [...new Set(d.subgenres.map((s) => s.family))], [d]);
  const counts = useMemo(() => subGenreCounts(d, within ?? undefined), [d, within]);
  if (!d.subgenres.length) return null; // catalogue built before sub-genres existed
  const open = picked ?? matchingFamily(within) ?? d.subgenres.find((s) => value.includes(s.id))?.family ?? null;
  const toggle = (id: string) => onChange(value.includes(id) ? value.filter((x) => x !== id) : [...value, id]);
  const line = wrap ? "flex flex-wrap gap-1.5" : "no-scrollbar -mx-4 flex gap-1.5 overflow-x-auto px-4 md:mx-0 md:flex-wrap md:px-0";
  return (
    <div className="space-y-2" data-testid="subgenres">
      <div className={line} role="group" aria-label={T("Sub-genres")}>
        {families.map((f) => {
          const n = d.subgenres.filter((s) => s.family === f && value.includes(s.id)).length;
          return (
            <button key={f} aria-expanded={open === f} onClick={() => setPicked(open === f ? "" : f)}
                    className={`shrink-0 rounded-full px-2.5 py-1 text-xs transition ${open === f ? "bg-panel-2 text-ink" : "text-muted hover:text-ink"}`}>
              {T(f)}{n ? <span className="ml-1 text-accent">{n}</span> : null}
            </button>
          );
        })}
      </div>
      {open && (
        <div className={wrap ? "flex flex-wrap gap-1.5" : line}>
          {d.subgenres.map((s, i) => (s.family !== open || (!counts[i] && !value.includes(s.id)) ? null : (
            <button key={s.id} className="chip shrink-0 text-xs" data-on={value.includes(s.id)} aria-pressed={value.includes(s.id)} onClick={() => toggle(s.id)}>
              {T(s.label)}<span className="text-muted">{counts[i]}</span>
            </button>
          )))}
        </div>
      )}
    </div>
  );
}
