/**
 * What you do without answering: staying on a title's page, playing its trailer. A light hint of your mood of the
 * moment, read by the engine's `session` feature and forgotten after two weeks (see lib/engine/profile.ts).
 */
import { getState, type State, update } from "./store";

export const INTEREST = { page: 0.25, trailer: 0.4 } as const;
export const SIGNAL_LIFE_MS = 14 * 864e5;
const MAX_SIGNALS = 60;

type Signals = NonNullable<State["signals"]>;

/** Fresh ones only, newest first when there are too many. */
export function pruneSignals(x: Signals, now = Date.now()): Signals {
  return Object.fromEntries(Object.entries(x).filter(([, v]) => now - v.at < SIGNAL_LIFE_MS).sort((a, b) => b[1].at - a[1].at).slice(0, MAX_SIGNALS));
}

export function noteInterest(key: string, kind: keyof typeof INTEREST) {
  const s = getState();
  if (!key.startsWith("films:") || s.feedback[key]) return; // an answer says more than a visit
  const v = Math.max(INTEREST[kind], s.signals?.[key]?.v ?? 0);
  update((st) => {
    st.signals = pruneSignals({ ...st.signals, [key]: { v, at: Date.now() } });
  });
}

// ---- titles shown again and again on the films Home without a click step back for a while (kept on this device only)
const STORE_KEY = "cinegraph:shown";
interface Shown { n: number; day: number }
const today = () => Math.floor(Date.now() / 864e5);

function readShown(): Record<string, Shown> {
  try {
    return JSON.parse(localStorage.getItem(STORE_KEY) ?? "{}") as Record<string, Shown>;
  } catch {
    return {};
  }
}

/** Count one showing per title and per day; what hasn't been shown for ten days starts afresh. */
export function countShown(prev: Record<string, Shown>, keys: string[], day: number): Record<string, Shown> {
  const out = Object.fromEntries(Object.entries(prev).filter(([, v]) => day - v.day < 10));
  for (const k of keys) if (out[k]?.day !== day) out[k] = { n: (out[k]?.n ?? 0) + 1, day };
  return out;
}

export function noteShown(keys: string[]) {
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify(countShown(readShown(), keys, today())));
  } catch {
    /* private mode */
  }
}

// ---- posters you left alone on the wall of films: put away for four months, on this device only
const PASSED_KEY = "cinegraph:passed";
const PASSED_DAYS = 120;

export function passed(day = today()): Set<string> {
  try {
    const all = JSON.parse(localStorage.getItem(PASSED_KEY) ?? "{}") as Record<string, number>;
    return new Set(Object.keys(all).filter((k) => day - all[k] < PASSED_DAYS));
  } catch {
    return new Set();
  }
}

export function notePassed(keys: string[], day = today()) {
  try {
    const all = JSON.parse(localStorage.getItem(PASSED_KEY) ?? "{}") as Record<string, number>;
    const kept = Object.fromEntries(Object.entries(all).filter(([, d]) => day - d < PASSED_DAYS));
    localStorage.setItem(PASSED_KEY, JSON.stringify({ ...kept, ...Object.fromEntries(keys.map((k) => [k, day])) }));
  } catch {
    /* private mode */
  }
}

export function clearPassed() {
  try {
    localStorage.removeItem(PASSED_KEY);
  } catch {
    /* private mode */
  }
}

/** How far each title steps back (in match points, 0 to 0.2): the first two days are free. Today's showing doesn't
 * count, so the page doesn't reshuffle under your eyes. */
export function fatigue(shown = readShown(), day = today()): Map<string, number> {
  const out = new Map<string, number>();
  for (const [k, v] of Object.entries(shown)) {
    const n = v.n - (v.day === day ? 1 : 0);
    if (day - v.day < 10 && n > 2) out.set(k, Math.min(0.2, 0.05 * (n - 2)));
  }
  return out;
}
