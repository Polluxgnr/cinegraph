"use client";

import { useEffect, useState } from "react";
import { loadSpace } from "./custom";
import { getState, setSettings, useStore } from "./store";

/** Agora, the review reader running on your PC (the repository's agora/ folder). */
export const AGORA_URL = "http://127.0.0.1:8765";

/** An address this site may reach (see lib/csp.ts): this PC, or one of yours through Tailscale. Anything else would be
 *  blocked by the browser without a word, so it is refused with a reason instead. */
export function agoraAddress(typed: string): string | null {
  const s = typed.trim();
  if (!s) return AGORA_URL;
  try {
    const u = new URL(/^https?:\/\//i.test(s) ? s : `${/\.ts\.net/i.test(s) ? "https" : "http"}://${s}`);
    if (u.protocol === "http:" && ["127.0.0.1", "localhost"].includes(u.hostname) && u.port === "8765") return u.origin;
    if (u.protocol === "https:" && u.hostname.endsWith(".ts.net") && !u.port) return u.origin;
  } catch {
    /* not an address */
  }
  return null;
}

/** Where to look for Agora, in order: the address you typed, else this PC, else the PC your synced memory knows.
 *  A phone goes to that PC first: nothing listens on the phone itself. */
export function agoraPlaces(s: { agoraUrl?: string; agoraHere?: boolean; agoraPc?: { url: string } }): string[] {
  if (s.agoraUrl) return [s.agoraUrl];
  const pc = s.agoraPc && agoraAddress(s.agoraPc.url);
  if (!pc || pc === AGORA_URL) return [AGORA_URL];
  return s.agoraHere ? [AGORA_URL, pc] : [pc, AGORA_URL];
}

export interface Agora {
  base: string;
  up: boolean | null; // null = not known yet
  hint?: string; // Agora's own advice when it has no model to write with
  running: number; // searches under way
  known: boolean; // it answered before, here or on your other device
}

/** Is Agora answering, and has it a model to write with? Asked every few seconds until it is ready, then now and then:
 *  the PC may be switched off while the page stays open. */
export function useAgora(): Agora {
  const typed = useStore((s) => s.settings.agoraUrl);
  const pc = useStore((s) => s.settings.agoraPc?.url);
  const here = useStore((s) => s.settings.agoraHere);
  const [state, setState] = useState<Omit<Agora, "known">>({ base: AGORA_URL, up: null, running: 0 });
  useEffect(() => {
    let live = true;
    let timer: ReturnType<typeof setTimeout>;
    const check = async () => {
      let answered = false, idle = false;
      if (document.visibilityState === "visible") {
        for (const base of agoraPlaces(getState().settings)) {
          try {
            // long enough for the browser to ask you whether this site may reach your own PC
            const r = await fetch(`${base}/api/meta`, { signal: AbortSignal.timeout(15_000) });
            if (!r.ok) continue;
            const m = (await r.json()) as { hint?: string; running?: number; address?: string | null };
            if (!live) return;
            setState({ base, up: true, hint: m.hint, running: m.running ?? 0 });
            remember(base, m.address);
            answered = true;
            idle = !m.hint && !m.running;
            break;
          } catch {
            /* the next place, if there is one */
          }
        }
        if (live && !answered) setState((s) => ({ ...s, up: false, hint: undefined, running: 0 }));
      }
      if (live) timer = setTimeout(check, idle ? 30_000 : 5000);
    };
    void check();
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [typed, pc, here]);
  return { ...state, known: !!(here || pc || typed) };
}

/** Agora tells how your other devices reach it: with sync on, the phone learns the address by itself. */
function remember(base: string, address?: string | null) {
  const s = getState().settings;
  if (base !== AGORA_URL) return;
  if (!s.agoraHere) setSettings({ agoraHere: true });
  const url = address ? agoraAddress(address) : null;
  if (url && url !== AGORA_URL && url !== s.agoraPc?.url) setSettings({ agoraPc: { url, at: Date.now() } });
}

export interface Source { id: number; platform: string; label?: string; url: string; title?: string; author?: string; date?: string | null; score?: number | null; num_comments?: number | null }
/** A place in an Agora "places" answer, geocoded by Agora (OpenStreetMap Nominatim or a cited Google Maps page). */
export interface AgoraPlace { name: string; area?: string; summary?: string; warnings?: string; status?: string; sources?: number[]; lat?: number; lon?: number; approx?: boolean }
export interface Answer {
  tldr?: string;
  answer_md?: string;
  consensus?: string[];
  warnings?: string[];
  disagreements?: { topic: string; sides: string[] }[];
  facts_vs_crowd?: { official: string; crowd: string }[];
  items?: { name: string; why?: string; verdict?: string }[];
  places?: AgoraPlace[];
  gaps?: string;
  followups?: string[];
  stats?: { found: number; read: number; seconds: number; model: string };
}
/** One line of the history Agora keeps on your PC. */
export interface Kept { id: string; question: string; about: string | null; created: number; status: "running" | "done" | "error" | "stopped"; tldr?: string; sources: number }

export type AgoraEvent =
  | { type: "job"; id: string; question: string; created: number; saved?: boolean }
  | { type: "status"; message: string }
  | { type: "plan" }
  | { type: "source"; name: string; status: "ok" | "empty" | "error" | "skipped"; count?: number; detail?: string }
  | { type: "reading"; done: number; total: number }
  | { type: "sources"; items: Source[] }
  | { type: "answer"; answer: Answer }
  | { type: "error"; message: string }
  | { type: "done" };

/** One search as the page shows it, built event by event. */
export interface Run {
  id?: string;
  question: string;
  created?: number;
  saved?: boolean;
  step: "plan" | "search" | "read" | "write" | "done";
  reading?: [number, number];
  found: { name: string; count: number; status: string }[];
  sources: Source[];
  answer?: Answer;
  error?: string;
}
export const newRun = (question = ""): Run => ({ question, step: "plan", found: [], sources: [] });

export function step(run: Run, ev: AgoraEvent): Run {
  switch (ev.type) {
    case "job": return { ...run, id: ev.id, question: ev.question, created: ev.created, saved: ev.saved };
    case "plan": return { ...run, step: "search" };
    case "source": return ev.status === "skipped" ? run : { ...run, found: [...run.found, { name: ev.name, count: ev.count ?? 0, status: ev.status }] };
    case "reading": return { ...run, step: "read", reading: [ev.done, ev.total] };
    case "sources": return { ...run, step: "write", sources: ev.items };
    case "answer": return { ...run, step: "done", answer: ev.answer };
    case "error": return { ...run, step: "done", error: ev.message };
    default: return run;
  }
}

/** Reads a stream of one JSON event per line. Leaving the page only stops the reading: the search goes on in Agora. */
export async function readEvents(r: Response, on: (ev: AgoraEvent) => void): Promise<void> {
  if (!r.ok || !r.body) throw new Error(((await r.json().catch(() => null)) as { error?: string } | null)?.error ?? `Agora: ${r.status}`);
  const reader = r.body.getReader();
  const dec = new TextDecoder();
  let buf = "";
  for (;;) {
    const { done, value } = await reader.read();
    buf += done ? "\n" : dec.decode(value, { stream: true });
    let nl: number;
    while ((nl = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, nl).trim();
      buf = buf.slice(nl + 1);
      if (line) on(JSON.parse(line) as AgoraEvent);
    }
    if (done) return;
  }
}

/** What CineGraph knows of your tastes in one space, in a few lines: Agora adapts its answer to it. */
export async function tasteFor(domain: string): Promise<string> {
  const s = getState();
  const liked = Object.values(s.feedback).filter((f) => f.domain === domain && ["fav", "loved"].includes(f.action)).sort((a, b) => b.at - a.at);
  const [d, { summarise, summaryText }] = await Promise.all([loadSpace(domain).catch(() => null), import("./engine/summary")]);
  if (!d) return "";
  const sum = summarise(d, s);
  const titles = liked.map((f) => d.entities[d.index.get(f.key) ?? -1]?.title).filter(Boolean).slice(0, 12);
  if (!titles.length && !sum.likedTags.length) return "";
  return [
    `${domain}: ${summaryText(sum)}`,
    sum.likedTags.length && `Likes: ${sum.likedTags.map(([t]) => t).join(", ")}`,
    sum.dislikedTags.length && `Dislikes: ${sum.dislikedTags.map(([t]) => t).join(", ")}`,
    titles.length && `Loved: ${titles.join(", ")}`,
  ].filter(Boolean).join("\n").slice(0, 1500);
}

export interface Clip { url: string; title: string; text: string }
const CLIP_MAX = 20_000;

/** The bookmark that copies the post you are reading to this site's Ask page, in the address's fragment (never sent to a
 *  server). Nothing is saved until you press the button there. */
export function clipBookmark(askPage: string): string {
  const code = `(()=>{const b=document.querySelector('[role=dialog] article,article,main')||document.body,t=(String(getSelection())||b.innerText).slice(0,${CLIP_MAX});`
    + `window.open(${JSON.stringify(askPage)}+'#clip='+encodeURIComponent(JSON.stringify({url:location.href,title:document.title,text:t})))})()`;
  return `javascript:${encodeURIComponent(code)}`;
}

export function readClip(hash: string): Clip | null {
  if (!hash.startsWith("#clip=")) return null;
  try {
    const c = JSON.parse(decodeURIComponent(hash.slice(6))) as Partial<Clip> | null;
    const s = (v: unknown, n: number) => (typeof v === "string" ? v.slice(0, n) : "");
    return c && /^https?:\/\//.test(s(c.url, 9)) ? { url: s(c.url, 2000), title: s(c.title, 300), text: s(c.text, CLIP_MAX) } : null;
  } catch {
    return null;
  }
}
