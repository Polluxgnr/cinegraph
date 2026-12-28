"use client";

import { useMemo, useState } from "react";
import Waiting from "@/components/Waiting";
import SeenTile from "@/components/SeenTile";
import { Progress } from "@/components/RecCard";
import { useFilms } from "@/lib/hooks";
import { useT } from "@/lib/i18n";
import { isOut, type SagaState, sagaRows } from "@/lib/library";
import { getState, isDone, markSeen, useLoaded, useStore } from "@/lib/store";
import type { Collection, Entity } from "@/lib/types";

const FILTERS: [SagaState, string][] = [["all", "Every saga"], ["started", "To finish"], ["done", "Finished"], ["todo", "Not started"]];
const PAGE = 20;

/** Franchises in release order: tick what you've seen, one by one or the whole saga at once. */
export default function SagasPanel({ embedded = false }: { embedded?: boolean }) {
  const T = useT();
  const load = useFilms();
  const films = load.data;
  const loaded = useLoaded();
  const [q, setQ] = useState("");
  const [state, setState] = useState<SagaState>("all");
  const [n, setN] = useState(PAGE);
  // ranked when you open the page or change a filter, not at each tick: a saga must not jump away under your finger
  const rows = useMemo(() => (films && loaded ? sagaRows(films, getState(), state, q) : []), [films, loaded, state, q]);
  return (
    <div className="space-y-5" data-testid="sagas">
      {!embedded && <h1 className="font-display text-4xl md:text-5xl">{T("Sagas")}</h1>}
      <div className="flex flex-wrap items-center gap-1.5">
        {FILTERS.map(([k, l]) => <button key={k} className="chip" data-on={state === k} aria-pressed={state === k} onClick={() => { setState(k); setN(PAGE); }}>{T(l)}</button>)}
        <input value={q} onChange={(e) => { setQ(e.target.value); setN(PAGE); }} type="search" placeholder={T("Search a saga or a title…")} aria-label={T("Search a saga or a title…")}
               className="ml-auto w-full rounded-lg border border-line bg-panel px-3 py-1.5 text-sm outline-none focus:border-accent sm:w-64" />
      </div>
      <p className="text-sm text-muted">{T("Tap a poster to say you've seen it, then how it was.")}</p>
      {films && loaded && !rows.length && <p className="card p-4 text-sm text-muted">{q ? T("No saga by that name.") : T("No saga here yet.")}</p>}
      {!films && <Waiting load={load} />}
      <div className="space-y-8">
        {rows.slice(0, n).map(({ c, items }) => <SagaStrip key={c.key} c={c} items={items} />)}
      </div>
      {rows.length > n && <button className="btn-ghost w-full" onClick={() => setN(n + PAGE)}>{T("Show more sagas ({n} left)", { n: rows.length - n })}</button>}
    </div>
  );
}

export function SagaStrip({ c, items, current }: { c: Collection; items: Entity[]; current?: string }) {
  const T = useT();
  const feedback = useStore((s) => s.feedback);
  const [justMarked, setJustMarked] = useState(false);
  const out = items.filter((e) => isOut(e));
  const seen = items.filter((e) => isDone(feedback[e.key]?.action)).length;
  const left = out.filter((e) => !isDone(feedback[e.key]?.action));
  return (
    <section data-testid="saga">
      <div className="mb-2 flex items-end justify-between gap-3">
        <div className="min-w-0">
          <h2 className="truncate font-display text-2xl">{c.name}</h2>
          <p className="text-xs text-muted" role="status">
            {!left.length ? T("All {n} seen", { n: seen }) : T("{a} of {n} seen", { a: seen, n: out.length })}
            {items.length > out.length ? `, ${T("{n} to come", { n: items.length - out.length })}` : ""}
            {justMarked && !left.length ? `. ${T("Rate the ones you remember.")}` : ""}
          </p>
        </div>
        {left.length > 0 && (
          <button className="btn-ghost shrink-0 px-3 py-1.5 text-xs" onClick={() => { markSeen(left.map((e) => e.key), "films"); setJustMarked(true); }}>
            {seen ? T("I've seen the rest") : T("I've seen them all")}
          </button>
        )}
      </div>
      <Progress value={out.length ? seen / out.length : 0} />
      <div className="no-scrollbar -mx-4 mt-3 flex gap-2.5 overflow-x-auto px-4 py-1 [&>*]:w-24 [&>*]:shrink-0 sm:[&>*]:w-28">
        {items.map((e) => <SeenTile key={e.key} e={e} current={e.key === current} />)}
      </div>
    </section>
  );
}
