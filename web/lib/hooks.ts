"use client";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { withCustom } from "./custom";
import { DOMAIN } from "./domains";
import { relearnIfOutdated } from "./engine/learn";
import { setSpace, useLoaded, useStore } from "./store";
import { type DomainData, type FilmData, filmExtras, filmsUpdates, loadDomain, loadFilms, manifest } from "./data";
import type { Manifest } from "./types";
import { useMyWideTitles } from "./useWide";

export type Loadable<T> = { data: T | null; error: string | null; retry: () => void };

/** `version`: loads again when it changes, keeping what is shown until the new data is there. */
function useLoad<T>(fn: () => Promise<T>, dep: string, version = 0): Loadable<T> {
  const [state, setState] = useState<{ dep: string; data: T | null; error: string | null }>({ dep, data: null, error: null });
  const [attempt, setAttempt] = useState(0);
  const retry = useCallback(() => {
    setState((s) => ({ ...s, error: null }));
    setAttempt((n) => n + 1);
  }, []);
  const failed = state.dep === dep && !!state.error;
  useEffect(() => {
    if (!failed) return;
    window.addEventListener("online", retry); // back on the network: no need to ask
    return () => window.removeEventListener("online", retry);
  }, [failed, retry]);
  useEffect(() => {
    if (!dep) return; // nothing to load yet (see useDomain)
    let live = true;
    fn()
      .then((data) => live && setState({ dep, data, error: null }))
      .catch((e) => live && setState((s) => ({ dep, data: s.dep === dep ? s.data : null, error: String(e?.message ?? e) })));
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dep, version, attempt]);
  return state.dep === dep ? { data: state.data, error: state.error, retry } : { data: null, error: null, retry };
}

/** Changes when titles beyond the main catalogue join it. */
export const useFilmsVersion = (on: boolean) => useSyncExternalStore(filmsUpdates.subscribe, () => (on ? filmsUpdates.version() : 0), () => 0);

/** A domain's catalogue merged with your custom items (re-merged when you add one). */
export function useDomain(name: string): Loadable<DomainData> {
  // Wait until we know which space this is: before your saved space and the link's ?d= are read, the space reads
  // "films" for a moment, and starting there downloaded the whole film catalogue (~6 MB) on every other space too.
  const loaded = useLoaded();
  const space = useStore((s) => s.settings.space);
  const urlSpace = typeof window === "undefined" ? null : new URLSearchParams(window.location.search).get("d");
  const switching = !!urlSpace && !!DOMAIN[urlSpace] && urlSpace !== name && name === (DOMAIN[space] ? space : "films");
  const base = useLoad<DomainData>(() => loadDomain(name), loaded && !switching ? name : "", useFilmsVersion(name === "films"));
  const custom = useStore((s) => s.custom);
  const data = useMemo(() => (base.data ? withCustom(base.data, custom) : null), [base.data, custom]);
  useMyWideTitles(data);
  // an engine update relearns your weights from your answers, once, shortly after the first screen
  useEffect(() => {
    if (!data || !loaded) return;
    const t = setTimeout(() => void relearnIfOutdated(name), 1500);
    return () => clearTimeout(t);
  }, [data, loaded, name]);
  return { data, error: base.error, retry: base.retry };
}
/** Re-renders once backdrops, trailers and external ids (loaded after the first screen) have arrived. */
export const useFilmExtras = () => useSyncExternalStore(filmExtras.subscribe, filmExtras.version, () => 0);
export function useFilms(): Loadable<FilmData> {
  const films = useLoad<FilmData>(() => loadFilms(), "films", useFilmsVersion(true));
  useMyWideTitles(films.data);
  return films;
}
export const useManifest = () => useLoad<Manifest>(() => manifest(), "manifest");

// Client-side navigation (next/link) changes the URL with history.pushState, which fires no event: announce it,
// so pages that read the query string (/item/?k=…, /person/?p=…) follow a link to the same page.
const URL_EVENT = "cg:urlchange";
if (typeof window !== "undefined" && !(window.history as History & { __cg?: boolean }).__cg) {
  (window.history as History & { __cg?: boolean }).__cg = true;
  for (const m of ["pushState", "replaceState"] as const) {
    const orig = window.history[m].bind(window.history);
    window.history[m] = (...args: Parameters<History["pushState"]>) => {
      orig(...args);
      // after the router is done: it changes the URL from an effect in which React forbids state updates
      queueMicrotask(() => window.dispatchEvent(new Event(URL_EVENT)));
    };
  }
}

/** Read a query-string parameter on static pages (no server-side params with `output: export`). */
export function useQueryParam(name: string): [string | null, (v: string | null) => void] {
  const [value, setValue] = useState<string | null>(null);
  useEffect(() => {
    const read = () => setValue(new URLSearchParams(window.location.search).get(name));
    read();
    window.addEventListener("popstate", read);
    window.addEventListener(URL_EVENT, read);
    return () => {
      window.removeEventListener("popstate", read);
      window.removeEventListener(URL_EVENT, read);
    };
  }, [name]);
  const set = (v: string | null) => {
    const p = new URLSearchParams(window.location.search);
    if (v == null) p.delete(name);
    else p.set(name, v);
    const q = p.toString();
    window.history.replaceState(null, "", `${window.location.pathname}${q ? `?${q}` : ""}`);
    setValue(v);
  };
  return [value, set];
}

/** The space (domain) the whole app is about right now. `?d=music` in a link switches to it. */
export function useSpace(): string {
  const space = useStore((s) => s.settings.space);
  const loaded = useLoaded();
  useEffect(() => {
    if (!loaded) return;
    const d = new URLSearchParams(window.location.search).get("d");
    if (d && DOMAIN[d]) setSpace(d);
  }, [loaded]);
  return DOMAIN[space] ? space : "films";
}

/** A menu that opens over the page closes with Escape or a click elsewhere. Give the returned ref to its container. */
export function useDismiss(open: boolean, close: () => void) {
  const box = useRef<HTMLDivElement>(null);
  const latest = useRef(close);
  useEffect(() => {
    latest.current = close;
  });
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => !box.current?.contains(e.target as Node) && latest.current();
    const key = (e: KeyboardEvent) => e.key === "Escape" && latest.current();
    document.addEventListener("pointerdown", away);
    document.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("pointerdown", away);
      document.removeEventListener("keydown", key);
    };
  }, [open]);
  return box;
}

/** The tab's and the history's name for this page; undefined leaves it to the page itself. */
export function useTitle(name: string | undefined) {
  useEffect(() => {
    if (name == null) return;
    const wanted = name ? `${name} · CineGraph` : "CineGraph";
    const put = () => { if (document.title !== wanted) document.title = wanted; };
    put();
    const watch = new MutationObserver(put); // Next writes the pre-rendered title back once the page has woken up
    watch.observe(document.head, { childList: true, subtree: true, characterData: true });
    return () => watch.disconnect();
  }, [name]);
}

const kept = new Map<string, unknown>();
let wentBack = -Infinity;
if (typeof window !== "undefined") window.addEventListener("popstate", () => { wentBack = performance.now(); });

/** Like useState, but coming back to the page (from a title, with Back) finds the value where you left it. */
export function useKept<T>(name: string, initial: T): [T, (v: T | ((old: T) => T)) => void] {
  const [value, set] = useState<T>(() => (performance.now() - wentBack < 5000 && kept.has(name) ? (kept.get(name) as T) : initial));
  useEffect(() => {
    kept.set(name, value);
  }, [name, value]);
  return [value, set];
}
