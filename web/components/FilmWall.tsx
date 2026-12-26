"use client";

import { useEffect, useMemo, useState } from "react";
import EntityImage from "@/components/EntityImage";
import { Progress } from "@/components/RecCard";
import SeenTile, { TILE_GRID } from "@/components/SeenTile";
import SwipeFiltersBar from "@/components/SwipeFilters";
import type { FilmData } from "@/lib/data";
import { calibration } from "@/lib/engine/active";
import { answer } from "@/lib/engine/learn";
import { swipeMatcher } from "@/lib/engine/swipeFilter";
import { useT } from "@/lib/i18n";
import { clearPassed, notePassed, passed } from "@/lib/interest";
import { likelySeen, matchTitles, unrated, VERDICTS } from "@/lib/library";
import { type Action, getState, setSettings, useStore } from "@/lib/store";
import type { Entity } from "@/lib/types";
import { useWideSearch } from "@/lib/useWide";
import { ensureWide } from "@/lib/wide";

const PAGE = 24;
const toTop = () => window.scrollTo({ top: 0, behavior: "smooth" });

/** Films and series: tap the posters of what you've seen, then rate those, and only those. */
export default function FilmWall({ d, embedded = false }: { d: FilmData; embedded?: boolean }) {
  const [queue, setQueue] = useState<string[] | null>(null);
  const [ticked, setTicked] = useState<string[]>([]);
  return queue
    ? <RateQueue d={d} keys={queue} onDone={() => { setQueue(null); setTicked([]); toTop(); }} />
    : <Pick d={d} embedded={embedded} ticked={ticked} onTick={(k, on) => setTicked((x) => (on ? [...x, k] : x.filter((y) => y !== k)))} onRate={(keys) => { setQueue(keys); toTop(); }} />;
}

function Pick({ d, embedded, ticked, onTick, onRate }: { d: FilmData; embedded: boolean; ticked: string[]; onTick: (key: string, on: boolean) => void; onRate: (keys: string[]) => void }) {
  const T = useT();
  const [first] = useState(d); // the wall keeps its order while you tick, even when the catalogue grows meanwhile
  const filters = useStore((s) => s.settings.swipeFilters);
  const platforms = useStore((s) => s.settings.platforms);
  const feedback = useStore((s) => s.feedback);
  const accept = useMemo(() => swipeMatcher(filters, platforms, first), [first, filters, platforms]);
  const [q, setQ] = useState("");
  const [round, setRound] = useState(0);
  const searching = q.trim().length > 1;
  const wall = useMemo(() => {
    const away = passed();
    return likelySeen(first, getState(), (e) => !away.has(e.key) && (!accept || accept(e))).slice(0, PAGE);
  }, [first, accept, round]); // eslint-disable-line react-hooks/exhaustive-deps
  const found = useMemo(() => (searching ? matchTitles(d, getState(), q, PAGE) : []), [d, q, searching]);
  const { items: wide } = useWideSearch(d, q, PAGE);
  const items = searching ? [...found, ...wide].slice(0, PAGE + 12) : wall;
  const toRate = useMemo(() => unrated(d, { feedback }, ticked), [d, feedback, ticked]);
  const cal = useMemo(() => calibration(d, { ...getState(), feedback }), [d, feedback]);

  const next = () => {
    notePassed(wall.filter((e) => !getState().feedback[e.key]).map((e) => e.key));
    setRound(round + 1);
    toTop();
  };
  return (
    <div className="space-y-4" data-testid="film-wall">
      <header className="relative z-30 space-y-2">
        <div className="flex items-center justify-between gap-3">
          {embedded ? <span /> : <h1 className="font-display text-3xl md:text-5xl">{T("What have you seen?")}</h1>}
          <SwipeFiltersBar d={d} />
        </div>
        <Progress value={cal} />
      </header>
      <p className="max-w-prose text-sm text-muted">{T("Tap every poster you've seen and leave the others. You'll rate only the ones you tapped.")}</p>
      <input value={q} onChange={(e) => setQ(e.target.value)} type="search" placeholder={T("Find a title, a director, an actor…")} aria-label={T("Find a title, a director, an actor…")}
             className="w-full rounded-xl border border-line bg-panel px-4 py-2.5 outline-none placeholder:text-muted/70 focus:border-accent" />
      {items.length > 0
        ? <div className={TILE_GRID}>{items.map((e) => <SeenTile key={e.key} e={e} verdicts={false} onTick={(k, on) => { onTick(k, on); if (on) void ensureWide([k]); }} />)}</div>
        : <Empty searching={searching} filtered={!!accept} onBack={() => { clearPassed(); setRound(round + 1); }} />}
      <div className="sticky bottom-20 z-20 flex items-center justify-between gap-3 rounded-2xl border border-line bg-panel-2 p-3 md:bottom-4">
        <p className="text-sm" role="status" data-testid="ticked">{ticked.length ? T(ticked.length === 1 ? "{n} title ticked" : "{n} titles ticked", { n: ticked.length }) : T("Nothing ticked yet")}</p>
        <div className="flex gap-2">
          {!searching && wall.length > 0 && <button className="btn-ghost px-3 py-1.5 text-sm" onClick={next}>{T("Next posters")}</button>}
          {toRate.length > 0 && <button className="btn whitespace-nowrap px-3 py-1.5 text-sm" onClick={() => onRate(toRate)}>{T("Rate ({n})", { n: toRate.length })}</button>}
        </div>
      </div>
    </div>
  );
}

function Empty({ searching, filtered, onBack }: { searching: boolean; filtered: boolean; onBack: () => void }) {
  const T = useT();
  if (searching) return <p className="text-sm text-muted">{T("No title by that name.")}</p>;
  return (
    <div className="card space-y-3 p-6">
      <p className="text-sm text-muted">{filtered ? T("Nothing left to show with these filters.") : T("You've been through every poster.")}</p>
      <div className="flex flex-wrap gap-2">
        {filtered && <button className="btn px-3 py-1.5 text-sm" onClick={() => setSettings({ swipeFilters: {} })}>{T("Reset filters")}</button>}
        <button className="btn-ghost px-3 py-1.5 text-sm" onClick={onBack}>{T("Bring back the ones I left alone")}</button>
      </div>
    </div>
  );
}

/** One large poster at a time, four verdicts. What you skip stays "seen" and waits in your library. */
function RateQueue({ d, keys, onDone }: { d: FilmData; keys: string[]; onDone: () => void }) {
  const T = useT();
  const [at, setAt] = useState(0);
  const row = d.index.get(keys[at] ?? "");
  const e: Entity | undefined = row == null ? undefined : d.entities[row];
  const mine = useStore((s) => (e ? s.feedback[e.key]?.action : undefined));
  const over = at >= keys.length;
  const rate = (a: Action) => {
    if (e) void answer(e.key, "films", a, { source: "library" });
    setAt(at + 1);
  };
  useEffect(() => {
    const onKey = (ev: KeyboardEvent) => {
      const v = VERDICTS[Number(ev.key) - 1];
      if (v && !over) rate(v[0]);
      else if (ev.key === "ArrowRight" && !over) setAt(at + 1);
      else if (ev.key === "ArrowLeft" && at > 0) setAt(at - 1);
      else return;
      ev.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });
  if (over || !e) {
    return (
      <div className="card mx-auto max-w-md space-y-4 p-6 text-center" data-testid="rate-done">
        <p className="font-display text-2xl">{T("All rated. Your recommendations already use it.")}</p>
        <button className="btn" onClick={onDone}>{T("Back to the posters")}</button>
      </div>
    );
  }
  const f = e.film;
  const by = [...(f?.dir ?? []), ...(f?.cre ?? [])].slice(0, 2).map((i) => d.people[i]).filter(Boolean).join(", ");
  return (
    <div className="mx-auto flex max-w-md flex-col items-center max-md:h-[calc(100dvh-9.5rem-env(safe-area-inset-bottom))]" data-testid="rate-queue">
      <div className="mb-3 flex w-full items-center justify-between text-sm text-muted">
        <button className="hover:text-ink" onClick={onDone}>{T("← Posters")}</button>
        <span className="tabular-nums" data-testid="rate-at">{T("{a} of {n}", { a: at + 1, n: keys.length })}</span>
      </div>
      <Progress className="w-full" value={at / keys.length} />
      <div className="mt-4 flex min-h-0 w-full flex-1 justify-center md:h-[min(46dvh,30rem)] md:flex-none">
        <div key={e.key} className="h-full max-w-full overflow-hidden rounded-2xl" style={{ aspectRatio: "2/3" }}><EntityImage e={e} aspect="2/3" className="h-full" big bare /></div>
      </div>
      <h1 className="mt-3 line-clamp-2 text-center font-display text-2xl leading-tight md:text-3xl">{e.title}</h1>
      <p className="text-sm text-muted">{[f?.y, by].filter(Boolean).join(", ")}</p>
      <div className="mt-3 grid w-full grid-cols-2 gap-2 pb-1" role="group" aria-label={T("How was it?")}>
        {VERDICTS.map(([a, icon, label]) => (
          <button key={a} aria-pressed={mine === a} onClick={() => rate(a)}
                  className={`rounded-xl border py-3 text-sm transition active:scale-[0.98] ${mine === a ? "border-accent bg-accent/15 text-accent" : "border-line bg-panel hover:border-accent"}`}>
            <span aria-hidden>{icon}</span> {T(label)}
          </button>
        ))}
      </div>
      <div className="mt-2 flex w-full justify-between text-sm text-muted">
        <button className="py-1 hover:text-ink disabled:opacity-30" disabled={!at} onClick={() => setAt(at - 1)}>{T("Previous")}</button>
        <button className="py-1 hover:text-ink" onClick={() => setAt(at + 1)}>{T("I don't remember it well")}</button>
      </div>
    </div>
  );
}
