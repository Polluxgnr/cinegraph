"use client";
import { useEffect, useState } from "react";
import { browse, type BrowseOptions, type Found } from "./browse";
import type { DomainData } from "./data";
import { whenFolded } from "./search";
import { getState, useLoaded } from "./store";

const PAGE = 60;

/**
 * The search page's results, worked out after the page has painted. They change with the filters (`key`), not with your
 * answers: a card you've just answered keeps its place and says so.
 */
export function useBrowse(d: DomainData | null, o: Omit<BrowseOptions, "limit" | "shown">, key: string): { found: Found | null; busy: boolean; more: () => void } {
  const loaded = useLoaded();
  const id = d && loaded ? `${d.name}|${d.entities.length}|${key}` : null;
  const [state, setState] = useState<{ id: string | null; found: Found | null }>({ id: null, found: null });
  useEffect(() => {
    if (!id || !d) return;
    const go = () => setState({ id, found: browse(d, getState(), { ...o, limit: PAGE }) });
    if (o.words.length) return whenFolded(d, go);
    const timer = setTimeout(go, 0);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);
  const more = () => {
    if (!d || !state.found || state.id !== id) return;
    setState({ id, found: browse(d, getState(), { ...o, limit: state.found.recs.length + PAGE, shown: state.found.recs }) });
  };
  // while the next list is worked out, the previous one of the same space stays up (no flash)
  const same = !!d && !!state.id?.startsWith(`${d.name}|`);
  return { found: same ? state.found : null, busy: state.id !== id, more };
}
