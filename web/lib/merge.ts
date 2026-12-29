/**
 * Two copies of the same memory become one: this device and the Gist, two tabs, a backup and today's answers.
 * Nothing is taken whole from one side. Every answer, list entry, note or progress is compared with its own twin, the
 * later one wins, and a deletion wins over anything older than it. Merging twice changes nothing.
 */
import { mergeCards } from "./cards";
import { pruneSignals } from "./interest";
import type { Feedback, Learned, ListEntry, Settings, State } from "./store";

export const MAX_HISTORY = 50_000;
/** Settings that are part of your taste and sync across devices; everything else stays with the device. */
export const SYNCED_SETTINGS = ["following", "swipeFilters", "sportsTeams", "homeAirport"] as const;

/** Device settings from `local`; the taste settings (follows, swipe filters) from whichever side changed them last. */
export function mergeSettings(local: Settings, remote?: Settings): Settings {
  if (!remote) return local;
  const agoraPc = (remote.agoraPc?.at ?? 0) > (local.agoraPc?.at ?? 0) ? remote.agoraPc : local.agoraPc;
  const remoteNewer = (remote.tasteAt ?? 0) > (local.tasteAt ?? 0);
  const out: Settings = { ...local, ...(agoraPc ? { agoraPc } : {}) };
  if (remoteNewer) {
    out.tasteAt = remote.tasteAt;
    for (const k of SYNCED_SETTINGS) (out as unknown as Record<string, unknown>)[k] = remote[k];
  }
  // follows merge per person, whichever device changed last: the later change wins for each name, so following
  // someone on the phone and someone else on the laptop keeps both (a removal keeps its date and wins if later)
  const la = local.followAt ?? {}, ra = remote.followAt ?? {};
  const following: Record<string, 1 | -1> = {};
  const followAt: Record<string, number> = {};
  const names = new Set([...Object.keys(la), ...Object.keys(ra), ...Object.keys(local.following ?? {}), ...Object.keys(remote.following ?? {})]);
  for (const n of names) {
    const lt = la[n], rt = ra[n];
    // dated changes win over undated ones; without dates, the side whose taste settings changed last
    const useRemote = rt != null && lt != null ? rt > lt : rt != null ? true : lt != null ? false : remoteNewer ? n in (remote.following ?? {}) : !(n in (local.following ?? {}));
    const v = (useRemote ? remote : local).following?.[n];
    if (v) following[n] = v;
    const at = Math.max(lt ?? 0, rt ?? 0);
    if (at) followAt[n] = at;
  }
  out.following = following;
  out.followAt = followAt;
  return out;
}

/** Key by key, the later of the two. */
function latest<T>(a: Record<string, T> = {}, b: Record<string, T> = {}, at: (x: T) => number): Record<string, T> {
  const out = { ...a };
  for (const [k, y] of Object.entries(b)) if (!(k in out) || at(y) > at(out[k])) out[k] = y;
  return out;
}
const without = <T,>(x: Record<string, T>, gone: (k: string, v: T) => boolean) => Object.fromEntries(Object.entries(x).filter(([k, v]) => !gone(k, v)));

/** Items with an id: the later change wins, or the first side's copy when nothing tells them apart. */
function byId<T extends { id: string }>(a: T[] = [], b: T[] = [], at: (x: T) => number, gone: (x: T) => boolean): T[] {
  const out = new Map<string, T>();
  for (const x of [...a, ...b]) {
    const cur = out.get(x.id);
    if (!gone(x) && (!cur || at(x) > at(cur))) out.set(x.id, x);
  }
  return [...out.values()];
}

export const listTime = (l: ListEntry) => l.updated ?? l.added;

/** What each space learned goes together (weights and tags): the current engine first, then the most answers. */
function mergeLearned(a: Learned, b: Learned): Learned {
  const out: Learned = { ranker: { ...b.ranker, ...a.ranker }, arms: { ...b.arms, ...a.arms } };
  for (const [d, y] of Object.entries(b.ranker)) {
    const x = a.ranker[d];
    if (!x || (y.v ?? 0) > (x.v ?? 0) || ((y.v ?? 0) === (x.v ?? 0) && y.n > x.n)) {
      out.ranker[d] = y;
      if (b.arms[d]) out.arms[d] = b.arms[d];
    }
  }
  return out;
}

export const answerId = (h: Feedback) => `${h.key}|${h.at}|${h.action}`;

export function merge(a: State, b: State): State {
  const deleted: Record<string, number> = { ...b.deleted };
  for (const [k, t] of Object.entries(a.deleted ?? {})) deleted[k] = Math.max(t, deleted[k] ?? 0);
  const gone = (k: string, at: number) => (deleted[k] ?? -1) >= at;
  const undone = (f: Feedback) => !!deleted[`hist:${f.key}|${f.at}`] || (f.key.includes(":custom:") && gone(`custom:${f.key}`, f.at));

  const rows = new Map<string, Feedback>();
  for (const h of [...a.history, ...b.history]) {
    const k = answerId(h), cur = rows.get(k);
    // the same answer twice: the copy that knows what was predicted
    if (!undone(h) && (!cur || (cur.predicted == null && h.predicted != null))) rows.set(k, h);
  }
  const history = [...rows.values()].sort((x, y) => x.at - y.at).slice(-MAX_HISTORY);
  const feedback = latest(without(a.feedback, (_, f) => undone(f)), without(b.feedback, (_, f) => undone(f)), (f) => f.at);
  // an answer taken back leaves the one before it
  for (const h of history) if (!feedback[h.key] || feedback[h.key].at < h.at) feedback[h.key] = h;

  const cards = a.cards || b.cards ? mergeCards(a.cards, b.cards, (slug, at) => gone(`card:${slug}`, at)) : undefined;
  const saves = (a.saves?.at ?? -1) >= (b.saves?.at ?? -1) ? a.saves : b.saves;
  const spotify = (a.spotify?.connectedAt ?? -1) >= (b.spotify?.connectedAt ?? -1) ? a.spotify : b.spotify;
  return {
    ...b,
    ...a,
    history,
    feedback,
    deleted,
    lists: without(latest(a.lists, b.lists, listTime), (k, l) => gone(`list:${k}`, listTime(l))),
    notes: without(latest(a.notes, b.notes, (n) => n.at), (k, n) => gone(`note:${k}`, n.at)),
    progress: latest(a.progress, b.progress, (p) => p.updated),
    imports: latest(a.imports, b.imports, (i) => i.at),
    signals: pruneSignals(latest(a.signals, b.signals, (x) => x.at)),
    learned: mergeLearned(a.learned, b.learned),
    vault: byId(a.vault, b.vault, (v) => v.created, (v) => gone(`vault:${v.id}`, v.created)),
    custom: byId(a.custom, b.custom, (c) => c.created, (c) => gone(`custom:${c.id}`, c.created)),
    trips: byId(a.trips, b.trips, (t) => t.updated, (t) => gone(`trip:${t.id}`, t.updated)),
    tips: byId(a.tips, b.tips, (t) => t.updated, (t) => gone(`tip:${t.id}`, t.updated)),
    ...(cards ? { cards } : {}),
    ...(saves ? { saves } : {}),
    ...(spotify ? { spotify } : {}),
    settings: mergeSettings(a.settings, b.settings),
    updatedAt: Math.max(a.updatedAt, b.updatedAt),
  };
}

/** Same content, whatever the order of the keys (and an absent key is the same as an empty one). */
export function same(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== "object" || typeof b !== "object" || !a || !b || Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((x, i) => same(x, b[i]));
  const x = a as Record<string, unknown>, y = b as Record<string, unknown>;
  return [...new Set([...Object.keys(x), ...Object.keys(y)])].every((k) => same(x[k], y[k]));
}

/**
 * A backup brought back: what it holds was perhaps deleted since, and that deletion lives on every device. Each item
 * deleted here gets a new date, so it counts as added today.
 */
export function revive(backup: State, deleted: Record<string, number>, now = Date.now()): State {
  // after its own deletion, even within the same millisecond
  const back = (k: string, at: number) => ((deleted[k] ?? -1) >= at ? Math.max(now, deleted[k] + 1) : 0);
  const dated = <T, K extends keyof T>(x: T, field: K, at: number): T => (at ? { ...x, [field]: at } : x);
  const answer = (f: Feedback): Feedback => {
    let at = f.at;
    while (deleted[`hist:${f.key}|${at}`]) at++;
    return at === f.at ? f : { ...f, at };
  };
  const map = <T,>(x: Record<string, T> | undefined, fn: (v: T, k: string) => T) => Object.fromEntries(Object.entries(x ?? {}).map(([k, v]) => [k, fn(v, k)]));
  return {
    ...backup,
    deleted: {},
    history: backup.history.map(answer),
    feedback: map(backup.feedback, answer),
    lists: map(backup.lists, (l, k) => dated(l, "updated", back(`list:${k}`, listTime(l)))),
    notes: map(backup.notes, (n, k) => dated(n, "at", back(`note:${k}`, n.at))),
    vault: backup.vault.map((v) => dated(v, "created", back(`vault:${v.id}`, v.created))),
    custom: backup.custom.map((c) => dated(c, "created", back(`custom:${c.id}`, c.created))),
    trips: backup.trips.map((t) => dated(t, "updated", back(`trip:${t.id}`, t.updated))),
    tips: backup.tips.map((t) => dated(t, "updated", back(`tip:${t.id}`, t.updated))),
    ...(backup.cards ? { cards: map(backup.cards, (c, slug) => dated(c, "at", back(`card:${slug}`, c.at))) } : {}),
  };
}
