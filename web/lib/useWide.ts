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

/** One title by its key: `true` once we know the catalogue doesn't have it, neither the loaded part nor the rest. */
export function useMissing(d: DomainData | null, key: string | null): boolean {
  const [checked, setChecked] = useState<string | null>(null);
  const absent = !!d && !!key && !d.index.has(key);
  useEffect(() => {
    if (!absent) return;
    let live = true;
    ensureWide([key!]).catch(() => {}).then(() => live && setChecked(key));
    return () => {
      live = false;
    };
  }, [absent, key]);
  return absent && checked === key;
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
