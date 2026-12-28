"use client";

import Waiting from "@/components/Waiting";
import { useT } from "@/lib/i18n";

import { useState } from "react";
import RecCard from "@/components/RecCard";
import { MOODS, moodMatch } from "@/lib/moods";
import { useFilms } from "@/lib/hooks";
import { useStore } from "@/lib/store";
import { useRecs } from "@/lib/useRecs";
import { platformOf } from "@/lib/watch";

const HINT: Record<string, string> = { tense: "gripping", laugh: "dark, sharp humour", mind: "twists, time, reality", horror: "lights off", epic: "big, sweeping" };

/** Tonight: mood x length x your platforms, on the films Home (/tonight/ leads there). */
export default function TonightPanel({ compact = false }: { compact?: boolean }) {
  const T = useT();
  const load = useFilms();
  const films = load.data;
  const platforms = useStore((s) => s.settings.platforms);
  const [mood, setMood] = useState<string | null>(null);
  const [kind, setKind] = useState<"any" | "movie" | "tv">("any");
  const [maxRt, setMaxRt] = useState<number | null>(null);
  const [mine, setMine] = useState(true);
  const hasProviders = !!films?.films.some((f) => f.prov?.length);
  const onlyMine = mine && hasProviders;
  const recs = useRecs(
    films,
    {
      n: compact ? 12 : 18,
      explore: 0.1,
      includeListed: true,
      filter: (e) => {
        const f = e.film!;
        if (kind !== "any" && f.k !== kind) return false;
        if (maxRt && f.rt && f.rt > maxRt) return false;
        if (mood && moodMatch(e, mood) <= 0) return false;
        if (onlyMine && !(f.prov ?? []).some((p) => { const x = platformOf(p); return !!x && (platforms.includes(x) || x === "arte.tv" || x === "france.tv"); })) return false;
        return true;
      },
    },
    [mood, kind, maxRt, onlyMine, platforms.join()].join("|"),
  );
  return (
    <section id="tonight" className="scroll-mt-20 space-y-6" data-testid="tonight">
      <header>
        {compact ? <h2 className="font-display text-3xl md:text-4xl">{T("Tonight")}</h2> : <h1 className="font-display text-4xl md:text-5xl">{T("Tonight")}</h1>}
        <p className="text-sm text-muted">{T("On")}{" "}{platforms.join(", ")} {T("+ free (arte.tv, france.tv), in France.")}</p>
      </header>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
        {Object.entries(MOODS).map(([id, m]) => (
          <button key={id} onClick={() => setMood(mood === id ? null : id)} data-on={mood === id} aria-pressed={mood === id}
                  className="card p-3 text-left transition hover:border-accent data-[on=true]:border-accent data-[on=true]:bg-accent/10">
            <span className="block font-display text-2xl">{T(m.label)}</span>
            <span className="text-xs text-muted">{T(HINT[id])}</span>
          </button>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {(["any", "movie", "tv"] as const).map((k) => <button key={k} className="chip" data-on={kind === k} aria-pressed={kind === k} onClick={() => setKind(k)}>{k === "any" ? T("Film or series") : k === "movie" ? T("Film") : T("TV series")}</button>)}
        <span className="mx-1 h-5 w-px bg-line" />
        {[null, 100, 120, 150].map((r) => <button key={String(r)} className="chip" data-on={maxRt === r} aria-pressed={maxRt === r} onClick={() => setMaxRt(r)}>{r ? `≤ ${Math.floor(r / 60)}h${r % 60 ? String(r % 60).padStart(2, "0") : ""}` : T("Any length")}</button>)}
        <span className="mx-1 h-5 w-px bg-line" />
        <button className="chip" data-on={mine} aria-pressed={mine} onClick={() => setMine(!mine)}>{mine ? T("My platforms only") : T("Anywhere")}</button>
      </div>
      {mine && !hasProviders && films && (
        <p className="card p-4 text-sm text-muted">{T("Streaming availability arrives with the TMDB crawl (add the TMDB key as a GitHub secret, see README). Showing everything meanwhile.")}</p>
      )}
      {load.error && !films ? <Waiting load={load} /> : compact ? (
        <div className="no-scrollbar -mx-4 flex gap-3 overflow-x-auto px-4 pb-1">
          {recs ? recs.map((r) => <div key={r.entity.key} className="w-36 shrink-0 md:w-44"><RecCard r={r} showWhy={false} /></div>)
            : Array.from({ length: 6 }).map((_, i) => <div key={i} className="card aspect-[2/3] w-36 shrink-0 animate-pulse md:w-44" />)}
        </div>
      ) : (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
          {recs ? recs.map((r) => <RecCard key={r.entity.key} r={r} />) : Array.from({ length: 6 }).map((_, i) => <div key={i} className="card aspect-[2/3] animate-pulse" />)}
        </div>
      )}
      {recs && !recs.length && <p className="text-sm text-muted">{T("Nothing fits all of this at once: try another mood, a longer film or every platform.")}</p>}
    </section>
  );
}
