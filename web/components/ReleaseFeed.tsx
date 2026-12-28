"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import EntityImage from "@/components/EntityImage";
import { detailHref } from "@/components/RecCard";
import type { FilmData } from "@/lib/data";
import { arrange, buildFeed, type FeedItem, loadUpcoming, type Reason, type Upcoming } from "@/lib/feed";
import { daysUntil } from "@/lib/format";
import { useT, dateLocale } from "@/lib/i18n";
import { getState, setList, useStore } from "@/lib/store";
import { useTaste } from "@/lib/useRecs";

type Tr = ReturnType<typeof useT>;

function because(r: Reason, T: Tr): string {
  switch (r.kind) {
    case "person": return T({ director: "Directed by {name}", creator: "Created by {name}", writer: "Written by {name}", cast: "With {name}" }[r.as], { name: r.name });
    case "saga": return T("After {title}, which you've seen", { title: r.after });
    case "season": return T("Season {n} of a series you watch", { n: r.n });
    case "listed": return T("On your list");
    case "taste": return T("{n}% match with your taste", { n: Math.round(r.p * 100) });
  }
}

/** Releases that concern you: who you follow, sagas and series you've seen, strong matches. Each says why it is there. */
export default function ReleaseFeed({ d }: { d: FilmData }) {
  const T = useT();
  const [up, setUp] = useState<Upcoming | null | "none">(null);
  const [now] = useState(() => Date.now());
  const version = useTaste();
  useEffect(() => {
    let live = true;
    const t = setTimeout(() => void loadUpcoming().then((u) => live && setUp(u)).catch(() => live && setUp("none")), 0);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, []);
  const all = useMemo(() => (up && up !== "none" ? arrange(buildFeed(d, getState(), up, now), now) : []), [d, up, now, version]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!up) return <div className="h-72 animate-pulse rounded-2xl bg-panel/40" aria-busy="true" />;
  if (!all.length) return null;
  return (
    <section className="space-y-3" data-testid="feed">
      <div>
        <h2 className="font-display text-2xl md:text-3xl">{T("Releases for you")}</h2>
        <p className="text-xs text-muted">{T("From people you follow, sagas and series you've seen, and what suits your taste.")}</p>
      </div>
      <ul className="no-scrollbar -mx-4 flex snap-x scroll-px-4 gap-3 overflow-x-auto px-4 pb-2">
        {all.map((x) => <Card key={`${x.e.key}-${x.reason.kind === "season" ? x.reason.n : ""}`} x={x} now={now} T={T} />)}
      </ul>
    </section>
  );
}

function Card({ x, now, T }: { x: FeedItem; now: number; T: Tr }) {
  const listed = useStore((s) => !!s.lists[x.e.key]);
  return (
    <li className="w-36 shrink-0 snap-start space-y-1.5 md:w-44" data-testid="feed-item">
      <div className="relative overflow-hidden rounded-xl ring-1 ring-line/70">
        <Link href={detailHref(x.e.key)}><EntityImage e={x.e} aspect="2/3" /></Link>
        <button onClick={() => setList(x.e.key, "films", listed ? null : "want")} aria-pressed={listed} aria-label={listed ? T("Remove from my list") : T("Add to my list")}
                className={`absolute right-1.5 top-1.5 grid h-8 w-8 place-items-center pointer-coarse:h-10 pointer-coarse:w-10 rounded-full text-sm backdrop-blur ${listed ? "bg-accent text-bg" : "bg-black/60 text-white hover:bg-black/80"}`}>{listed ? "✓" : "+"}</button>
      </div>
      <p className="text-xs font-medium text-accent">{when(x, now, T)}</p>
      <Link href={detailHref(x.e.key)} className="line-clamp-2 text-sm font-medium leading-snug hover:text-accent">{x.e.title}</Link>
      <p className="line-clamp-2 text-xs leading-snug text-muted">{because(x.reason, T)}</p>
    </li>
  );
}

function when(x: FeedItem, now: number, T: Tr): string {
  if (!x.date) return T("No date yet");
  const at = Date.parse(x.date);
  const days = daysUntil(x.date, now);
  if (days <= 0) return T("Out {date}", { date: new Date(at).toLocaleDateString(dateLocale(), { day: "numeric", month: "short" }) });
  if (days === 1) return T("tomorrow");
  if (days < 45) return T("in {n} days", { n: days });
  return new Date(at).toLocaleDateString(dateLocale(), { day: "numeric", month: "short", year: "numeric" });
}
