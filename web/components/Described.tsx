"use client";

import { useEffect, useState } from "react";
import RecCard from "@/components/RecCard";
import { aiEnabled } from "@/lib/ai";
import type { FilmData } from "@/lib/data";
import { type QueryResult, runQuery } from "@/lib/engine/query";
import { useT } from "@/lib/i18n";
import { getState } from "@/lib/store";

/** "Like Fauda but funnier, under 2h": what the search box finds when you describe instead of naming. */
export default function Described({ d, q }: { d: FilmData; q: string }) {
  const T = useT();
  const [res, setRes] = useState<{ q: string; r: QueryResult } | null>(null);
  useEffect(() => {
    let live = true;
    // with your own Claude key each question is a paid call: wait until the sentence is finished
    const timer = setTimeout(() => void runQuery(d, getState(), q).then((r) => live && setRes({ q, r })), aiEnabled() ? 1200 : 250);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [d, q]);
  if (!res) return <div className="h-40 animate-pulse rounded-2xl bg-panel" />;
  const { r } = res;
  return (
    <section className="space-y-3" data-testid="described">
      <div>
        <h2 className="font-display text-2xl">{T("From your description")}</h2>
        {r.anchors.length > 0 && <p className="text-xs text-muted">{T("Close to {title}", { title: r.anchors.map((a) => a.title).join(", ") })}</p>}
        {r.notes.map((n) => <p key={n} className="text-xs text-accent">{n}</p>)}
      </div>
      {r.items.length
        ? <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5 xl:grid-cols-6">{r.items.map((x) => <RecCard key={x.entity.key} r={x} />)}</div>
        : <p className="text-sm text-muted">{T("Nothing fits all of that. Loosen one constraint.")}</p>}
    </section>
  );
}
