"use client";

import { useMemo, useState } from "react";
import Waiting from "@/components/Waiting";
import FilmWall from "@/components/FilmWall";
import SeenTile, { TILE_GRID } from "@/components/SeenTile";
import SubGenrePicker from "@/components/SubGenrePicker";
import type { FilmData } from "@/lib/data";
import { swipeMatcher, type SwipeFilters } from "@/lib/engine/swipeFilter";
import { useFilms } from "@/lib/hooks";
import { useT } from "@/lib/i18n";
import { type LibrarySort, libraryCsv, libraryStats, myStars, owned, sortOwned } from "@/lib/library";
import { getState, useLoaded, useStore } from "@/lib/store";
import { normTitle } from "@/lib/text";
import type { Entity } from "@/lib/types";

const PAGE = 42;
const DECADES = [2020, 2010, 2000, 1990, 1980, 1970];

/** What you've seen, and the quickest way to add the rest. */
export default function LibraryPanel() {
  const load = useFilms();
  const d = load.data;
  const loaded = useLoaded();
  return d && loaded ? <Library d={d} /> : <Waiting load={load} />;
}

function Library({ d }: { d: FilmData }) {
  const T = useT();
  // an empty library opens on "Add titles", and stays there while you tick the first ones
  const [shown, setMode] = useState<"mine" | "add">(() => (owned(d, getState()).length ? "mine" : "add"));
  return (
    <div className="space-y-5" data-testid="library">
      <div className="inline-flex rounded-full border border-line bg-panel p-0.5 text-sm" role="tablist" aria-label={T("Library")}>
        {([["mine", "What I've seen"], ["add", "Add titles"]] as const).map(([k, l]) => (
          <button key={k} role="tab" aria-selected={shown === k} onClick={() => setMode(k)}
                  className={`rounded-full px-4 py-1.5 transition ${shown === k ? "bg-accent font-medium text-bg" : "text-muted hover:text-ink"}`}>{T(l)}</button>
        ))}
      </div>
      {shown === "mine" ? <Mine d={d} onAdd={() => setMode("add")} /> : <FilmWall d={d} embedded />}
    </div>
  );
}

function useFilters(d: FilmData) {
  const [f, setF] = useState<SwipeFilters>({});
  const [q, setQ] = useState("");
  const accept = useMemo(() => {
    const byFilter = swipeMatcher(f, [], d);
    const words = normTitle(q).split(" ").filter(Boolean);
    const names = (e: Entity) => [...(e.film?.dir ?? []), ...(e.film?.cre ?? []), ...(e.film?.cast ?? []).slice(0, 6)].map((i) => d.people[i]).join(" ");
    return (e: Entity) => {
      if (byFilter && !byFilter(e)) return false;
      if (!words.length) return true;
      const h = normTitle(`${e.title} ${e.film?.tf ?? ""} ${e.film?.ot ?? ""} ${names(e)}`);
      return words.every((w) => h.includes(w));
    };
  }, [d, f, q]);
  return { f, set: (p: Partial<SwipeFilters>) => setF((x) => ({ ...x, ...p })), q, setQ, accept };
}

function Filters({ d, x, placeholder }: { d: FilmData; x: ReturnType<typeof useFilters>; placeholder: string }) {
  const T = useT();
  const { f, set, q, setQ } = x;
  return (
    <div className="space-y-2.5">
      <input value={q} onChange={(e) => setQ(e.target.value)} type="search" placeholder={placeholder} aria-label={placeholder}
             className="w-full rounded-xl border border-line bg-panel px-4 py-2.5 outline-none placeholder:text-muted/70 focus:border-accent" />
      <div className="no-scrollbar -mx-4 flex gap-1.5 overflow-x-auto px-4 md:mx-0 md:flex-wrap md:px-0">
        {([["movie", "Films"], ["tv", "TV series"]] as const).map(([k, l]) => <button key={k} className="chip shrink-0 text-xs" data-on={f.kind === k} aria-pressed={f.kind === k} onClick={() => set({ kind: f.kind === k ? undefined : k })}>{T(l)}</button>)}
        <span className="mx-1 w-px shrink-0 self-stretch bg-line" />
        {DECADES.map((y) => (
          <button key={y} className="chip shrink-0 text-xs" data-on={!!f.decades?.includes(y)} aria-pressed={!!f.decades?.includes(y)} onClick={() => set({ decades: f.decades?.includes(y) ? f.decades.filter((z) => z !== y) : [...(f.decades ?? []), y] })}>
            {y === 1970 ? T("Before 1980") : T("{n}s", { n: y })}
          </button>
        ))}
      </div>
      <SubGenrePicker d={d} value={f.sub ?? []} onChange={(sub) => set({ sub })} />
    </div>
  );
}

function Mine({ d, onAdd }: { d: FilmData; onAdd: () => void }) {
  const T = useT();
  const feedback = useStore((s) => s.feedback);
  const x = useFilters(d);
  const { accept } = x;
  const [sort, setSort] = useState<LibrarySort>("added");
  const [unrated, setUnrated] = useState(false);
  const [n, setN] = useState(PAGE);
  const all = useMemo(() => owned(d, { feedback }), [d, feedback]);
  const stats = libraryStats(all);
  // the order is set when you open the page or change a filter; rating a title mustn't move it away
  const keys = useMemo(
    () => sortOwned(owned(d, getState()).filter((o) => accept(o.e) && (!unrated || myStars(o.fb) == null)), sort).map((o) => o.e),
    [d, accept, sort, unrated],
  );
  if (!all.length) {
    return (
      <div className="card space-y-3 p-6">
        <p className="max-w-prose">{T("Your library is empty. Tick what you've already seen: it takes a few minutes, and your recommendations start from there.")}</p>
        <button className="btn" onClick={onAdd}>{T("Add titles")}</button>
      </div>
    );
  }
  const download = () => {
    const url = URL.createObjectURL(new Blob(["\ufeff", libraryCsv(sortOwned(all, "added"), getState().notes)], { type: "text/csv" }));
    const a = Object.assign(document.createElement("a"), { href: url, download: "cinegraph-library.csv" });
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <p className="font-display text-2xl leading-tight" data-testid="library-stats">
          {T(stats.films === 1 ? "{n} film" : "{n} films", { n: stats.films })}{stats.series ? `, ${T("{n} series", { n: stats.series })}` : ""}
          <span className="block font-sans text-sm text-muted">{T("{n} hours of cinema", { n: stats.hours })}</span>
        </p>
        <div className="flex items-center gap-2">
          <select value={sort} onChange={(e) => setSort(e.target.value as LibrarySort)} aria-label={T("Sort")} className="rounded-lg border border-line bg-panel px-2 py-1.5 text-sm">
            <option value="added">{T("Last added")}</option>
            <option value="mine">{T("My favourites first")}</option>
            <option value="year">{T("Newest first")}</option>
            <option value="title">{T("A–Z")}</option>
          </select>
          <button className="btn-ghost px-3 py-1.5 text-xs" onClick={download} title={T("A spreadsheet file, also readable by Letterboxd's importer")}>{T("Export CSV")}</button>
        </div>
      </div>
      <Filters d={d} x={x} placeholder={T("Find a title, a director, an actor…")} />
      {(stats.unrated > 0 || unrated) && <button className="chip" data-on={unrated} aria-pressed={unrated} onClick={() => setUnrated(!unrated)}>{T("To rate")} <span className="text-muted">{stats.unrated}</span></button>}
      {keys.length ? <div className={TILE_GRID}>{keys.slice(0, n).map((e) => <SeenTile key={e.key} e={e} />)}</div> : <p className="text-sm text-muted">{T("Nothing in your library matches.")}</p>}
      {keys.length > n && <button className="btn-ghost w-full" onClick={() => setN(n + PAGE)}>{T("Show more ({n} left)", { n: keys.length - n })}</button>}
    </div>
  );
}
