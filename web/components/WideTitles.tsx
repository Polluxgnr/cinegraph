"use client";

import Link from "next/link";
import EntityImage from "@/components/EntityImage";
import { detailHref } from "@/components/RecCard";
import type { DomainData } from "@/lib/data";
import { useT } from "@/lib/i18n";
import type { Entity } from "@/lib/types";
import { useWideSearch } from "@/lib/useWide";

/** A poster that opens its page. No match score: the title's details are only fetched there. */
export function TitleTile({ e, note }: { e: Entity; note?: string }) {
  const T = useT();
  return (
    <Link href={detailHref(e.key)} className="group block min-w-0" data-testid="wide-title">
      <div className="overflow-hidden rounded-lg ring-1 ring-line/70 transition group-hover:ring-accent/70"><EntityImage e={e} aspect="2/3" /></div>
      <p className="mt-1.5 line-clamp-2 text-xs font-medium leading-snug group-hover:text-accent">{e.title}</p>
      <p className="line-clamp-1 text-[11px] text-muted">{[e.film?.y, e.film?.k === "tv" && T("Series"), note].filter(Boolean).join(", ")}</p>
    </Link>
  );
}

export const TITLE_GRID = "grid grid-cols-3 gap-x-2.5 gap-y-4 sm:grid-cols-5 lg:grid-cols-8";

/** What the search finds beyond the main catalogue. */
export default function WideResults({ d, q, kind = "any" }: { d: DomainData | null; q: string; kind?: "any" | "movie" | "tv" }) {
  const T = useT();
  const { items } = useWideSearch(d, q, 32);
  const shown = items.filter((e) => kind === "any" || e.film?.k === kind);
  if (!shown.length) return null;
  return (
    <section className="space-y-3" data-testid="wide-results">
      <h2 className="font-display text-2xl">{T("Lesser-known titles")}</h2>
      <div className={TITLE_GRID}>{shown.map((e) => <TitleTile key={e.key} e={e} />)}</div>
    </section>
  );
}
