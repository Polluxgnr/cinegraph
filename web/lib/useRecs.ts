"use client";
import { useEffect, useMemo, useState } from "react";
import type { DomainData } from "./data";
import { recommend, type RecOptions, type Rec } from "./engine/recommend";
import { getState, type State, useLoaded, useStore } from "./store";
import { tasteKey } from "./taste";

interface Result { taste: string; whole: boolean; recs: Rec[] }
/** The last result of each row. Coming back to a page shows it at once, and it is only worked out again when your
 * taste changed since: moving to another space or writing a comment doesn't count. */
const last = new Map<string, Result>();
const MAX = 60;

/** Changes when something the engine reads changed. */
export const useTaste = () => useStore(tasteKey);

const unanswered = (recs: Rec[], s: State) => recs.filter((r) => !s.feedback[r.entity.key]);

/** Recommendations that follow your memory (every answer), computed *after* the page paints so navigation stays instant. */
export function useRecs(d: DomainData | null, opts: RecOptions, key = ""): Rec[] | null {
  const taste = useTaste();
  const loaded = useLoaded();
  const row = d && loaded ? `${d.name}|${key}` : null;
  const [state, setState] = useState<{ row: string; recs: Rec[] } | null>(null);

  // the catalogue's vectors may join while you look at the row: it stays as it is, the next visit ranks with them
  useEffect(() => {
    if (!row || !d) return;
    let live = true;
    const t = setTimeout(() => {
      let hit = last.get(row);
      if (!hit || hit.taste !== taste || hit.whole !== !!d.emb) {
        hit = { taste, whole: !!d.emb, recs: recommend(d, getState(), opts) };
        last.delete(row);
        last.set(row, hit);
        if (last.size > MAX) last.delete(last.keys().next().value!);
      }
      if (live) setState({ row, recs: hit.recs });
    }, 0);
    return () => {
      live = false;
      clearTimeout(t);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [row, taste]);

  // before that, what this row showed last time, without what you answered since
  const before = useMemo(() => {
    const hit = row ? last.get(row) : undefined;
    return hit ? (opts.includeAnswered ? hit.recs : unanswered(hit.recs, getState())) : null;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [row]);
  return row && state?.row === row ? state.recs : before;
}
