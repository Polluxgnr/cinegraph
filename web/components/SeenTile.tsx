"use client";

import Link from "next/link";
import EntityImage from "@/components/EntityImage";
import { detailHref } from "@/components/RecCard";
import { actionLabel } from "@/lib/domains";
import { answer } from "@/lib/engine/learn";
import { useT } from "@/lib/i18n";
import { isOut, VERDICTS } from "@/lib/library";
import { forgetAnswer, isDone, markSeen, useStore } from "@/lib/store";
import type { Entity } from "@/lib/types";

/**
 * A poster you tick: one tap says "seen" (tap again to take it back), then a second tap underneath says how it was.
 * Rating is optional: a ticked title counts in your library either way.
 */
export default function SeenTile({ e, note, current = false, verdicts = true, onTick }: {
  e: Entity; note?: string; current?: boolean;
  /** false: only the tick, for a wall where rating comes afterwards */
  verdicts?: boolean;
  onTick?: (key: string, on: boolean) => void;
}) {
  const T = useT();
  const action = useStore((s) => s.feedback[e.key]?.action);
  const seen = isDone(action);
  const out = isOut(e);
  const tap = () => {
    if (seen && action !== "seen") return; // a verdict isn't taken back by a stray tap
    if (seen) forgetAnswer(e.key);
    else markSeen([e.key], e.domain);
    onTick?.(e.key, !seen);
  };
  return (
    <div className="min-w-0" data-testid="seen-tile" data-seen={seen}>
      <button onClick={tap} disabled={!out} aria-pressed={seen} aria-label={`${e.title}: ${seen ? T("seen") : out ? T("mark as seen") : T("not out yet")}`}
              title={seen && action !== "seen" ? `${T("Your answer")}: ${actionLabel(e.domain, action!)}` : undefined}
              className={`relative block w-full overflow-hidden rounded-lg ring-1 transition active:scale-[0.97] ${seen ? "ring-2 ring-like" : current ? "ring-accent" : "ring-line hover:ring-ink/50"} ${out ? "" : "opacity-40"}`}>
        <EntityImage e={e} aspect="2/3" />
        {seen && <span className="absolute inset-0 bg-bg/45" />}
        {seen && <span aria-hidden className="absolute right-1.5 top-1.5 grid h-6 w-6 place-items-center rounded-full bg-like text-sm font-bold text-on-accent">✓</span>}
      </button>
      {seen && verdicts ? (
        <div className="mt-1.5"><Verdicts k={e.key} domain={e.domain} action={action} /></div>
      ) : (
        <p className="mt-1.5 h-8 text-xs leading-4 text-muted">
          <Link href={detailHref(e.key)} className="line-clamp-2 hover:text-ink">{e.title}{note ?? e.film?.y ? ` (${note ?? e.film?.y})` : ""}</Link>
        </p>
      )}
    </div>
  );
}

/** Four faces: how was it? */
export function Verdicts({ k, domain, action, onPick }: { k: string; domain: string; action?: string; onPick?: () => void }) {
  const T = useT();
  return (
    <div className="grid grid-cols-4 gap-1" role="group" aria-label={T("How was it?")}>
      {VERDICTS.map(([a, icon, label]) => {
        const on = action === a || (a === "loved" && action === "fav") || (a === "disliked" && action === "dropped");
        return (
          <button key={a} aria-pressed={on} aria-label={T(label)} title={T(label)}
                  onClick={() => { void answer(k, domain, a, { source: "library" }); onPick?.(); }}
                  className={`h-8 min-w-8 rounded-md text-sm leading-none transition pointer-coarse:h-10 ${on ? "bg-accent font-bold text-bg" : "bg-panel-2 text-muted hover:text-ink"}`}>{icon}</button>
        );
      })}
    </div>
  );
}

/** Phones show three posters across; every grid of tickable posters lines up the same way. */
export const TILE_GRID = "grid grid-cols-3 gap-x-2.5 gap-y-3 sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-7";
