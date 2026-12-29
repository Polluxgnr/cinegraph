"use client";
import { useEffect, useState } from "react";
import type { DomainData } from "./data";
import { useStore } from "./store";
import type { Entity } from "./types";
import { ensureWide, mine, rowEntity, searchWide } from "./wide";

/** Titles matching `q` beyond the loaded catalogue; empty while nothing is typed. */
export function useWideSearch(d: DomainData | null, q: string, limit = 24): { items: Entity[]; busy: boolean } {
  const [found, setFound] = useState<{ q: string; items: Entity[] }>({ q: "", items: [] });
  const query = q.trim();
  useEffect(() => {
    if (query.length < 2) return;
    let live = true;
    const t = setTimeout(() => {
      searchWide(query, limit + 20).catch(() => []).then((rows) => live && setFound({ q: query, items: rows.map(rowEntity) }));
    }, 200);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [query, limit]);
  if (query.length < 2) return { items: [], busy: false };
  return { items: found.items.filter((e) => !d?.index.has(e.key)).slice(0, limit), busy: found.q !== query };
}

/** One title by its key: `absent` once we know the catalogue doesn't have it, neither the loaded part nor the rest;
 * `error` when the rest couldn't be asked. */
export function useMissing(d: DomainData | null, key: string | null): { absent: boolean; error: string | null; retry: () => void } {
  const [checked, setChecked] = useState<{ key: string | null; found: boolean } | null>(null);
  const [attempt, setAttempt] = useState(0);
  const absent = !!d && !!key && !d.index.has(key);
  useEffect(() => {
    if (!absent) return;
    let live = true;
    ensureWide([key!]).then((found) => live && setChecked({ key, found }));
    return () => {
      live = false;
    };
  }, [absent, key, attempt]);
  const done = absent && checked?.key === key;
  return { absent: done && checked!.found, error: done && !checked!.found ? "offline" : null, retry: () => { setChecked(null); setAttempt((n) => n + 1); } };
}

/** What you answered or listed beyond the main catalogue is part of your library: loaded with it. */
export function useMyWideTitles(d: DomainData | null) {
  const feedback = useStore((s) => s.feedback);
  const lists = useStore((s) => s.lists);
  useEffect(() => {
    if (d?.name !== "films") return;
    const missing = mine({ feedback, lists }).filter((k) => !d.index.has(k));
    if (missing.length) void ensureWide(missing);
  }, [d, feedback, lists]);
}
