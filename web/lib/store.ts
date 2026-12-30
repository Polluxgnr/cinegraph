"use client";
/**
 * Your memory. One JSON document in IndexedDB (no server), mirrored to a private GitHub Gist
 * when sync is on. `history` is append-only, so every model can be rebuilt from it; everything
 * else is derived state kept for speed.
 */
import { useRef, useSyncExternalStore } from "react";
import { listTime, MAX_HISTORY, merge, revive, SYNCED_SETTINGS } from "./merge";
import { t } from "./i18n";

export type Action =
  | "fav"
  | "loved"
  | "liked"
  | "ok"
  | "disliked"
  | "dropped"
  | "seen"
  | "watching"
  | "asap"
  | "want"
  | "maybe"
  | "unknown"
  | "later"
  | "never";

/** Answers that mean "I've seen / tried it all" (sagas, progress, lists marked done). */
export const DONE_ACTIONS: Action[] = ["fav", "loved", "liked", "ok", "disliked", "dropped", "seen"];
export const isDone = (a?: string) => !!a && (DONE_ACTIONS as string[]).includes(a);
/** "Not now" hides an item for this long, without saying anything about your taste. */
export const SNOOZE_MS = 30 * 24 * 3600 * 1000;

/** Taste label in [-1, 1] used by the models; null = no taste information ("no idea"). */
export const ACTION_VALUE: Record<Action, number | null> = {
  fav: 1,
  loved: 1,
  liked: 0.6,
  ok: 0,
  disliked: -1,
  dropped: -0.45,
  seen: null, // ticked in the library: watched, no opinion given
  watching: 0.5,
  asap: 0.6,
  want: 0.45,
  maybe: 0.15,
  unknown: null,
  later: null,
  never: -0.6,
};

export interface Feedback {
  key: string;
  domain: string;
  action: Action;
  at: number;
  chips?: string[];
  rating?: number; // optional half-star rating
  source?: string; // swipe | card | import | spotify ...
  predicted?: number; // what the model predicted when you answered (for calibration stats)
}

export interface Note { text: string; at: number; domain: string }

export interface ListEntry {
  key: string;
  domain: string;
  added: number;
  updated?: number; // last change (sync keeps the later one)
  status: "want" | "watching" | "done";
  note?: string;
  priority?: boolean; // "must watch soon": top of the list
}

export interface VaultItem {
  id: string;
  url?: string;
  title: string;
  note?: string;
  tags: string[];
  domain?: string;
  image?: string;
  created: number;
}

/** Something you added yourself (a link, a track, a recipe blog...) or imported from your history. */
export interface CustomItem {
  id: string; // "<domain>:custom:<uuid>"
  domain: string;
  title: string;
  subtitle?: string;
  url?: string;
  image?: string;
  tags: string[];
  note?: string;
  meta?: Record<string, unknown>; // facts shown on the card (video length, likes, price...)
  created: number;
  source: string; // manual | youtube-takeout | spotify-export | netflix ...
}

export interface Settings {
  space: string; // the area the whole app is currently about (films, music, recipes...)
  theme?: "dark" | "light"; // dark by default
  uiLang?: "en" | "fr"; // interface language; unset = the browser's
  platforms: string[];
  lang: "fr" | "en";
  anthropicKey?: string;
  anthropicModel?: string;
  spotifyClientId?: string;
  googleClientId?: string; // your Google OAuth client, for "Connect YouTube"
  /** gistToken + anthropicKey, AES-GCM encrypted at rest (see sealSecrets); plain values live in memory only */
  sealed?: string;
  gistToken?: string;
  gistId?: string;
  hideBlocked: boolean; // honour hard filters (romance / musicals / laugh-track sitcoms)
  blocked: string[]; // which hard filters are on
  swipeFilters?: import("./engine/swipeFilter").SwipeFilters; // films & series deck filters
  following?: Record<string, 1 | -1>; // actors & directors you follow (1) or avoid (-1), by name
  followAt?: Record<string, number>; // when each follow changed (sync merges per person; a removal keeps its date)
  sportsTeams?: string[]; // teams and players you follow in Sports
  ytSubs?: string[]; // YouTube channels you subscribed to here (names); your account's subscriptions count too
  homeAirport?: string; // IATA code flights are priced from in Destinations (default CDG, Paris)
  agoraUrl?: string; // Agora's address when you typed one; otherwise it is found by itself (lib/agora.ts)
  agoraHere?: boolean; // Agora answered on this very device
  agoraPc?: { url: string; at: number }; // the PC it runs on, as your other devices reach it (synced)
  tasteAt?: number; // last change to the settings that follow you across devices (following, swipeFilters)
}

export interface Learned {
  /** Online logistic-regression weights per domain (feature order in engine/features.ts). */
  ranker: Record<string, { w: number[]; n: number; v?: number }>;
  /** Thompson-sampling arms per domain: tag -> [alpha, beta]. */
  arms: Record<string, Record<string, [number, number]>>;
}

export interface TripSpot {
  q: string; // Wikidata id
  name: string;
  lat: number;
  lon: number;
  img?: string;
  group: string;
  day: number | null; // null = not planned yet
  done?: boolean;
}
export interface Trip {
  id: string;
  place: string; // places:<qid>
  title: string;
  image?: string;
  days: number;
  start?: string; // ISO date
  spots: TripSpot[];
  notes: Record<number, string>; // per day
  created: number;
  updated: number;
}

/** A cool find you keep on your map: a cliff-diving spot, a good deal, a restaurant, a review... */
export interface Tip {
  id: string;
  title: string;
  category: string; // see TIP_CATEGORIES in lib/tips.ts
  note?: string;
  url?: string;
  lat: number;
  lon: number;
  where?: string; // the place it was searched from or found near ("Marseille, France")
  source?: string; // manual | agora
  created: number;
  updated: number;
}

export interface State {
  v: 1;
  feedback: Record<string, Feedback>;
  history: Feedback[];
  lists: Record<string, ListEntry>;
  progress: Record<string, { season: number; episode: number; updated: number }>;
  /** what you opened or watched the trailer of, without answering: a light, short-lived hint of what you're into */
  signals?: Record<string, { v: number; at: number }>;
  notes?: Record<string, Note>; // your own comment on a title, place, recipe...
  vault: VaultItem[];
  custom: CustomItem[];
  /** what each import found, for the Import page (counts, followed channels, playlists...) */
  imports: Record<string, { at: number; summary: string; channels?: { name: string; url?: string; count: number }[] }>;
  /** Your own recipes, as Markdown cards (lib/cards.ts). Personal: in this browser and your private Gist only. */
  cards?: import("./cards").Cards;
  /** Your analysed Instagram saves (insta-saved library: categories, summaries, tools), imported as a file. */
  saves?: import("./saves").SavesLibrary;
  learned: Learned;
  settings: Settings;
  /** trips you're planning: spots per day, like a travel journal */
  trips: Trip[];
  /** your map of cool finds (Destinations → Map) */
  tips: Tip[];
  /** deletions, so they sync: "list:<key>" | "custom:<id>" | "trip:<id>" | "tip:<id>" | "vault:<id>" | "card:<slug>" | "note:<key>" | "hist:<key>|<at>" -> when */
  deleted: Record<string, number>;
  spotify?: {
    connectedAt: number;
    topArtists: { name: string; genres: string[]; image?: string; url?: string }[];
    topTracks: { name: string; artist: string; url?: string }[];
    playlists: { name: string; url?: string; image?: string; tracks: number }[];
  };
  updatedAt: number;
}

export const DEFAULT_PLATFORMS = ["Netflix", "Prime Video", "Disney+", "HBO Max", "Canal+", "Apple TV+"];

export function emptyState(): State {
  return {
    v: 1,
    feedback: {},
    history: [],
    lists: {},
    progress: {},
    notes: {},
    vault: [],
    learned: { ranker: {}, arms: {} },
    custom: [],
    trips: [],
    tips: [],
    deleted: {},
    imports: {},
    settings: {
      space: "films",
      platforms: DEFAULT_PLATFORMS,
      lang: "fr",
      hideBlocked: true,
      blocked: ["romance", "musical", "laugh-track sitcom", "kids"],
    },
    updatedAt: 0,
  };
}

// ------------------------------------------------------------------ IndexedDB (tiny wrapper)
const DB = "cinegraph";
const STORE = "kv";

function idb(): Promise<IDBDatabase> {
  return new Promise((res, rej) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE);
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}

async function idbGet<T>(key: string): Promise<T | undefined> {
  const db = await idb();
  return new Promise((res, rej) => {
    const r = db.transaction(STORE).objectStore(STORE).get(key);
    r.onsuccess = () => res(r.result as T | undefined);
    r.onerror = () => rej(r.error);
  });
}

async function idbSet(key: string, value: unknown): Promise<void> {
  const db = await idb();
  return new Promise((res, rej) => {
    const tx = db.transaction(STORE, "readwrite");
    tx.objectStore(STORE).put(value, key);
    tx.oncomplete = () => res();
    tx.onerror = () => rej(tx.error);
  });
}

const revKey = (key: string) => `rev:${key}`;

/**
 * Write the memory only if nobody wrote it since we read it (another tab of the app). The check and the write are one
 * transaction, so two tabs can't both pass. `seen`: the revision we know, null for a memory from before revisions,
 * undefined when it couldn't be read (then only an empty place may be written).
 */
async function idbSwap(key: string, value: unknown, seen: string | null | undefined, rev: string): Promise<boolean> {
  const db = await idb();
  return new Promise((res, rej) => {
    const tx = db.transaction(STORE, "readwrite");
    const st = tx.objectStore(STORE);
    let done = false;
    const put = () => {
      st.put(value, key);
      st.put(rev, revKey(key));
      done = true;
    };
    const cur = st.get(revKey(key));
    cur.onsuccess = () => {
      if (seen !== undefined) {
        if ((cur.result ?? null) === seen) put();
        return;
      }
      const n = st.count(key);
      n.onsuccess = () => n.result === 0 && put();
    };
    tx.oncomplete = () => res(done);
    tx.onerror = () => rej(tx.error);
    tx.onabort = () => rej(tx.error); // full disk
  });
}

async function idbDelete(key: string): Promise<void> {
  const db = await idb();
  return new Promise((res, rej) => {
    const tx = db.transaction(STORE, "readwrite");
    tx.objectStore(STORE).delete(key);
    tx.oncomplete = () => res();
    tx.onerror = () => rej(tx.error);
  });
}

// ------------------------------------------------------------------ secrets at rest
/**
 * Tokens are never written to disk in clear: before saving, gistToken and anthropicKey are encrypted with an
 * AES-GCM key the browser generates and can't export (a non-extractable CryptoKey kept in IndexedDB), and
 * decrypted into memory on load. A copied browser profile, a backup or a storage dump doesn't reveal them.
 */
const SECRET_KEYS = ["gistToken", "anthropicKey"] as const;
let cryptoKey: Promise<CryptoKey | null> | null = null;
function secretKey(): Promise<CryptoKey | null> {
  cryptoKey ??= (async () => {
    if (!globalThis.crypto?.subtle) return null;
    const existing = await idbGet<CryptoKey>("secret-key"); // unreadable is not absent: a new key would lose the tokens
    if (existing) return existing;
    const k = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
    await idbSet("secret-key", k).catch(() => {});
    return k;
  })().catch(() => {
    cryptoKey = null; // ask again next time
    return null;
  });
  return cryptoKey;
}
const b64 = (u: Uint8Array) => btoa(String.fromCharCode(...u));
const unb64 = (t: string) => Uint8Array.from(atob(t), (c) => c.charCodeAt(0));

async function sealState(s: State): Promise<State> {
  const plain = Object.fromEntries(SECRET_KEYS.filter((k) => s.settings[k]).map((k) => [k, s.settings[k]]));
  if (!Object.keys(plain).length) return s; // nothing to hide, or tokens this session couldn't open: they stay sealed
  const settings: Settings = { ...s.settings, gistToken: undefined, anthropicKey: undefined, sealed: undefined };
  const key = await secretKey();
  if (!key) return s; // no WebCrypto: keep as is
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, new TextEncoder().encode(JSON.stringify(plain))));
  return { ...s, settings: { ...settings, sealed: `${b64(iv)}.${b64(ct)}` } };
}

async function unsealState(s: State): Promise<State> {
  const sealed = s.settings?.sealed;
  if (!sealed) return s;
  try {
    const key = await secretKey();
    if (!key) return s;
    const [iv, ct] = sealed.split(".").map(unb64);
    const plain = JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt({ name: "AES-GCM", iv }, key, ct)));
    return { ...s, settings: { ...s.settings, ...plain, sealed: undefined } };
  } catch {
    return { ...s, settings: { ...s.settings, sealed: undefined } }; // key lost (storage cleared): tokens must be re-entered
  }
}

/** The revision of each memory as this tab last read or wrote it. */
const revs = new Map<string, string | null>();
const TAB = Math.random().toString(36).slice(2, 10);
let writes = 0;

async function readState(id: string): Promise<State | undefined> {
  const key = stateKey(id);
  const rev = (await idbGet<string>(revKey(key))) ?? null; // read first: a write in between is then noticed
  const s = await idbGet<State>(key);
  revs.set(id, rev);
  return s ? migrate(await unsealState(s)) : undefined;
}

/** Save a memory. If another tab saved since, its copy is merged in first; returns what is now stored. */
async function writeState(id: string, s: State): Promise<State> {
  const blind = !revs.has(id); // what is stored couldn't be read: its settings are the right ones
  for (;;) {
    const rev = `${TAB}:${++writes}`;
    if (await idbSwap(stateKey(id), await sealState(s), revs.get(id), rev)) {
      revs.set(id, rev);
      tabs?.postMessage(id);
      return s;
    }
    const other = await readState(id);
    if (other) s = blind ? merge(other, s) : mergeTabs(s, other);
  }
}

/** Two tabs of one device share their settings too (the last change wins); each tab stays in its own space. */
function mergeTabs(mine: State, other: State): State {
  const out = merge(mine, other);
  if (other.updatedAt > mine.updatedAt) out.settings = { ...merge(other, mine).settings, space: mine.settings.space };
  return out;
}

// ------------------------------------------------------------------ store
let state: State = emptyState();
let loaded = false;
const listeners = new Set<() => void>();
let saveTimer: ReturnType<typeof setTimeout> | null = null;

/** Any older or damaged copy becomes a complete state; what isn't the expected kind of thing is replaced by its default. */
export function migrate(s: Partial<State>): State {
  const base = emptyState();
  const out = { ...base, ...s } as State;
  for (const k of Object.keys(base) as (keyof State)[]) {
    const v = out[k];
    if (typeof v !== typeof base[k] || v === null || Array.isArray(v) !== Array.isArray(base[k])) (out as unknown as Record<string, unknown>)[k] = base[k];
  }
  out.history = out.history.filter((h) => h?.key && Number.isFinite(h.at));
  out.learned = { ranker: { ...out.learned.ranker }, arms: { ...out.learned.arms } };
  out.settings = { ...base.settings, ...out.settings };
  return out;
}

// ------------------------------------------------------------------ profiles
export interface ProfileInfo {
  id: string;
  name: string;
  emoji: string;
}
export interface Profiles {
  active: string;
  list: ProfileInfo[];
  /** deleted profile ids -> when (so a deletion reaches the other devices) */
  deleted?: Record<string, number>;
}
let profiles: Profiles = { active: "default", list: [{ id: "default", name: "Me", emoji: "🙂" }] };
const stateKey = (id: string) => (id === "default" ? "state" : `state:${id}`);
/** Settings that belong to the device, not the person: every profile on this device shares them. */
const DEVICE_KEYS = ["gistToken", "gistId", "anthropicKey", "anthropicModel", "spotifyClientId", "googleClientId"] as const;
function deviceSettings(from: Settings): Partial<Settings> {
  return Object.fromEntries(DEVICE_KEYS.filter((k) => from[k] != null).map((k) => [k, from[k]]));
}

export function getProfiles(): Profiles {
  return profiles;
}

/** Another profile's memory (read-only snapshot), e.g. for "pick together". */
export async function readProfileState(id: string): Promise<State> {
  if (id === profiles.active) return state;
  return (await readState(id)) ?? emptyState();
}

/** Store a synced copy of a non-active profile as is (no timestamp bump, so it doesn't look like a new edit). */
export async function saveProfileState(id: string, s: State) {
  if (id === profiles.active) return;
  await writeState(id, s);
}

/** Write to another (non-active) profile's memory. */
export async function updateProfileState(id: string, fn: (s: State) => void) {
  if (id === profiles.active) return update(fn);
  const s = await readProfileState(id);
  fn(s);
  s.updatedAt = Date.now();
  await writeState(id, s);
}

async function saveProfiles() {
  await idbSet("profiles", profiles).catch(() => {});
}

export async function createProfile(name: string, emoji: string): Promise<string> {
  const id = crypto.randomUUID().slice(0, 8);
  profiles = { ...profiles, list: [...profiles.list, { id, name, emoji }] };
  await writeState(id, { ...emptyState(), settings: { ...emptyState().settings, space: state.settings.space, ...deviceSettings(state.settings) } });
  await saveProfiles();
  emit();
  return id;
}

export async function switchProfile(id: string) {
  if (id === profiles.active || !profiles.list.some((p) => p.id === id)) return;
  const next = (await readState(id)) ?? emptyState(); // unreadable: stay where we are
  await saved(); // an answer given meanwhile belongs to the person who is leaving
  profiles = { ...profiles, active: id };
  state = { ...next, settings: { ...next.settings, ...deviceSettings(state.settings) } };
  emit();
  await saveProfiles();
}

export async function renameProfile(id: string, name: string, emoji: string) {
  profiles = { ...profiles, list: profiles.list.map((p) => (p.id === id ? { ...p, name, emoji } : p)) };
  await saveProfiles();
  emit();
}

export async function deleteProfile(id: string) {
  if (id === "default" || id === profiles.active) return;
  profiles = { ...profiles, list: profiles.list.filter((p) => p.id !== id), deleted: { ...profiles.deleted, [id]: Date.now() } };
  await saveProfiles();
  await idbDelete(stateKey(id)).catch(() => {});
  emit();
}

/** Profiles created on another device (from sync) appear here too; nothing is ever removed this way. */
export async function mergeProfiles(remote: Profiles | undefined) {
  if (!remote?.list?.length) return;
  const deleted = { ...remote.deleted, ...profiles.deleted };
  for (const [id, t] of Object.entries(remote.deleted ?? {})) deleted[id] = Math.max(t, profiles.deleted?.[id] ?? 0);
  const known = new Set(profiles.list.map((p) => p.id));
  const extra = remote.list.filter((p) => !known.has(p.id) && !deleted[p.id]);
  const list = [...profiles.list, ...extra].filter((p) => p.id === "default" || p.id === profiles.active || !deleted[p.id]);
  if (list.length === profiles.list.length && !extra.length && JSON.stringify(deleted) === JSON.stringify(profiles.deleted ?? {})) return;
  profiles = { ...profiles, list, deleted };
  await saveProfiles();
  emit();
}

export function useProfiles(): Profiles {
  return useSyncExternalStore(subscribe, () => profiles, () => profiles);
}

let loading: Promise<State> | null = null;
/** Restore memory once; concurrent callers share the same load (a second load would clobber early edits). */
export function loadState(): Promise<State> {
  loading ??= (async () => {
    // a read that fails is not an empty memory: try again, then run in memory without ever writing over what is there
    for (const wait of [0, 200, 1000]) {
      try {
        await new Promise((r) => setTimeout(r, wait));
        const p = await idbGet<Profiles>("profiles");
        if (p?.list?.length) profiles = p;
        const s = await readState(profiles.active);
        if (s) state = state.updatedAt ? merge(s, state) : s; // an answer given before the end of the read counts
        break;
      } catch {
        /* private mode, blocked or busy storage */
      }
    }
    loaded = true;
    emit();
    if (early) persist();
    // ask the browser not to evict our storage (Safari otherwise may after a week without visits)
    navigator.storage?.persist?.().catch(() => {});
    return state;
  })();
  return loading;
}

function emit() {
  listeners.forEach((l) => l());
}

let saving: Promise<void> | null = null;
function flush(): Promise<void> {
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = null;
  const id = profiles.active, sent = state;
  const job = (saving ?? Promise.resolve()).then(() => writeState(id, sent)).catch(async (e) => {
    // no room left: posters can be downloaded again, answers can't
    if ((e as DOMException)?.name !== "QuotaExceededError" || !("caches" in window)) throw e;
    for (const k of await caches.keys()) if (k.startsWith("cg-img")) await caches.delete(k);
    return writeState(id, sent);
  }).then((stored) => {
    // another tab's answers came in while saving: show them here too
    if (stored !== sent && id === profiles.active) {
      state = state === sent ? stored : mergeTabs(state, stored);
      emit();
    }
    window.dispatchEvent(new CustomEvent("cinegraph:saved"));
  }).catch((e) => {
    console.warn("CineGraph: your memory couldn't be saved", e);
    window.dispatchEvent(new CustomEvent("cinegraph:unsaved"));
  }).finally(() => {
    if (saving === job) saving = null;
  });
  saving = job;
  return job;
}

/** Everything changed so far is written: from here on the page can be reloaded. */
export async function saved() {
  await loadState();
  while (saveTimer || saving) await flush();
}

/** Something changed before the memory was read: it is saved with it, once read. */
let early = false;
function persist() {
  if (!loaded) {
    early = true;
    return;
  }
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(flush, 300);
}

// another tab saved: take what it has
const tabs = typeof window !== "undefined" && "BroadcastChannel" in window ? new BroadcastChannel("cinegraph") : null;
if (tabs) tabs.onmessage = async (ev: MessageEvent<string>) => {
  if (ev.data === `reset:${profiles.active}`) {
    state = emptyState(); // erased over there: don't bring it back from here
    window.location.reload();
  }
  await saving;
  if (!loaded || ev.data !== profiles.active || saveTimer) return; // a save of ours is coming: it merges
  const other = await readState(ev.data).catch(() => undefined);
  if (!other || ev.data !== profiles.active) return;
  state = mergeTabs(state, other);
  emit();
};

// a change made just before closing or reloading the tab is written right away
if (typeof window !== "undefined") {
  const now = () => saveTimer && flush();
  window.addEventListener("pagehide", now);
  document.addEventListener("visibilitychange", () => document.visibilityState === "hidden" && now());
}

export function getState(): State {
  return state;
}

export function update(fn: (s: State) => void) {
  const next = structuredClone(state);
  fn(next);
  next.updatedAt = Date.now();
  state = next;
  emit();
  persist();
}

export function replaceState(s: State) {
  state = migrate(s);
  emit();
  persist();
}

/** Start again from nothing, for this profile on this device; its tokens go too, so sync doesn't bring it all back. */
export async function resetState() {
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = null;
  await saving;
  state = { ...emptyState(), updatedAt: Date.now() };
  // written over on purpose: the usual save would merge the old copy back in
  const rev = `${TAB}:${++writes}`;
  await idbSet(stateKey(profiles.active), state);
  await idbSet(revKey(stateKey(profiles.active)), rev);
  revs.set(profiles.active, rev);
  tabs?.postMessage(`reset:${profiles.active}`);
  emit();
}

/** Adds a backup to your memory: what you did since is kept, and what was deleted since comes back. */
export function restoreState(raw: unknown): number {
  const s = raw as Partial<State> | null;
  if (typeof s !== "object" || !s || Array.isArray(s) || typeof s.feedback !== "object" || !Array.isArray(s.history)) throw new Error(t("This file is not a CineGraph backup"));
  const before = Object.keys(state.feedback).length;
  state = { ...merge(state, revive(migrate(s), state.deleted)), updatedAt: Date.now() };
  emit();
  persist();
  return Object.keys(state.feedback).length - before;
}

const EMPTY = emptyState();
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
};

/** Select from the store; the selection is memoised per state version so selectors may build objects. */
export function useStore<T>(select: (s: State) => T): T {
  const memo = useRef<{ s: State | null; v: T | undefined; server?: T }>({ s: null, v: undefined });
  return useSyncExternalStore(
    subscribe,
    () => {
      if (memo.current.s !== state) memo.current = { ...memo.current, s: state, v: select(state) };
      return memo.current.v as T;
    },
    () => {
      if (!("server" in memo.current)) memo.current.server = select(EMPTY);
      return memo.current.server as T;
    },
  );
}

export function useLoaded(): boolean {
  return useSyncExternalStore(subscribe, () => loaded, () => false);
}

// ------------------------------------------------------------------ mutations
function trim(s: State) {
  if (s.history.length > MAX_HISTORY) s.history.splice(0, s.history.length - MAX_HISTORY);
}

/** Your list follows the answer. */
function listFollows(s: State, fb: Feedback) {
  const cur = s.lists[fb.key];
  const entry = (status: ListEntry["status"], extra: Partial<ListEntry> = {}) => {
    s.lists[fb.key] = { ...(cur ?? { key: fb.key, domain: fb.domain, added: fb.at }), updated: fb.at, status, ...extra };
  };
  if (fb.action === "asap") entry("want", { priority: true });
  else if (fb.action === "want" || fb.action === "maybe") {
    if (!cur || cur.status === "done") entry("want");
  } else if (fb.action === "watching") entry("watching");
  else if (isDone(fb.action)) {
    if (cur && cur.status !== "done") entry("done");
  } else if (fb.action === "never" && cur) {
    s.deleted[`list:${fb.key}`] = Math.max(fb.at, listTime(cur));
    delete s.lists[fb.key];
  }
}

/** What an answer changed in your list, so that taking it back restores it (this session only). */
const listBefore = new Map<string, ListEntry | null>();

function apply(s: State, fb: Feedback) {
  s.history.push(fb);
  if ((s.feedback[fb.key]?.at ?? -1) > fb.at) return; // an older answer (an import) never replaces a later one
  listBefore.set(`${fb.key}|${fb.at}`, s.lists[fb.key] ? { ...s.lists[fb.key] } : null);
  s.feedback[fb.key] = fb;
  listFollows(s, fb);
}

/** Your answer; `also` changes something else at the same time (what the engine learned from it). */
export function recordFeedback(f: Omit<Feedback, "at"> & { at?: number }, also?: (s: State) => void): Feedback {
  const fb: Feedback = { ...f, at: f.at ?? Date.now() };
  update((s) => {
    apply(s, fb);
    trim(s);
    also?.(s);
  });
  return fb;
}

const NO_OPINION: Action[] = ["seen", "unknown", "later"];
const PLANNED: Action[] = ["want", "asap", "maybe"];

/**
 * Answers found in a file or an account (Netflix, Letterboxd, Spotify...). They never replace what you said yourself:
 * they fill what has no answer or no opinion yet, tell that something you wanted has been seen since, and update what
 * the same source had said. Importing the same file twice changes nothing. Returns how many answers are new.
 */
export function recordMany(rows: (Omit<Feedback, "at"> & { at?: number })[]): number {
  const now = Date.now();
  let n = 0;
  update((s) => {
    for (const r of rows) {
      const cur = s.feedback[r.key];
      let at = r.at ?? now;
      if (cur) {
        if (cur.action === r.action && cur.rating === r.rating) continue;
        const later = at > cur.at;
        if (NO_OPINION.includes(cur.action) && !NO_OPINION.includes(r.action) && !PLANNED.includes(r.action)) at = Math.max(at, cur.at + 1);
        else if (!(later && (cur.source === r.source || (PLANNED.includes(cur.action) && isDone(r.action))))) continue;
      }
      apply(s, { ...r, at });
      n++;
    }
    trim(s);
  });
  return n;
}

/**
 * "Seen it" for a batch of titles at once (library builder, whole sagas): one change, no opinion attached.
 * Titles you already said you've seen keep their answer.
 */
export function markSeen(keys: string[], domain: string) {
  const at = Date.now();
  update((s) => {
    for (const key of keys) if (!isDone(s.feedback[key]?.action)) apply(s, { key, domain, action: "seen", at, source: "library" });
    trim(s);
  });
}

/** Removes one answer: the one before it counts again, and your list is as it was. */
function takeBack(s: State, last: Feedback) {
  const id = `${last.key}|${last.at}`;
  s.deleted[`hist:${id}`] = Date.now();
  s.history = s.history.filter((h) => !(h.key === last.key && h.at === last.at));
  let prev: Feedback | undefined;
  for (const h of s.history) if (h.key === last.key && (!prev || h.at >= prev.at)) prev = h;
  if (prev) s.feedback[last.key] = prev;
  else delete s.feedback[last.key];

  const cur = s.lists[last.key];
  const was = listBefore.get(id);
  const now = Date.now();
  if (was) s.lists[last.key] = { ...was, updated: now };
  else if (cur && (was === null || cur.added === last.at)) {
    delete s.lists[last.key];
    s.deleted[`list:${last.key}`] = Math.max(now, listTime(cur));
  } else if (cur?.status === "done" && !isDone(prev?.action)) s.lists[last.key] = { ...cur, status: "want", updated: now };
  listBefore.delete(id);
}

/** Take the current answer back ("I ticked the wrong one"); the removal syncs. */
export function forgetAnswer(key: string) {
  const last = state.feedback[key];
  if (last) update((s) => takeBack(s, last));
}

/** Undo your last answer given in one place (a space's swipe deck), never one from another space or an import. */
export function undoLast(domain: string, source = "swipe"): Feedback | null {
  let last: Feedback | null = null;
  for (const h of state.history) if (h.domain === domain && h.source === source && (!last || h.at >= last.at)) last = h;
  if (last) update((s) => takeBack(s, last!));
  return last;
}

/** Your comment on an item (empty text removes it). */
export function setNote(key: string, domain: string, text: string) {
  update((s) => {
    s.notes ??= {};
    if (text.trim()) s.notes[key] = { text: text.trim().slice(0, 4000), at: Date.now(), domain };
    else if (s.notes[key]) {
      delete s.notes[key];
      s.deleted[`note:${key}`] = Date.now();
    }
  });
}

export function setList(key: string, domain: string, status: ListEntry["status"] | null) {
  update((s) => {
    const now = Date.now();
    if (status === null) {
      delete s.lists[key];
      s.deleted[`list:${key}`] = now;
    } else s.lists[key] = { ...(s.lists[key] ?? { key, domain, added: now }), status, updated: now };
  });
}

export function setCards(fn: (c: import("./cards").Cards) => import("./cards").Cards) {
  update((s) => {
    s.cards = fn(s.cards ?? {});
  });
}
export function deleteCard(slug: string) {
  update((s) => {
    if (s.cards) delete s.cards[slug];
    s.deleted[`card:${slug}`] = Date.now();
  });
}

export function setSettings(patch: Partial<Settings>) {
  update((s) => {
    const taste = SYNCED_SETTINGS.some((k) => k in patch);
    s.settings = { ...s.settings, ...patch, ...(taste ? { tasteAt: Date.now() } : {}) };
  });
}

export function addVault(v: Omit<VaultItem, "id" | "created">) {
  update((s) => {
    s.vault.unshift({ ...v, id: crypto.randomUUID(), created: Date.now() });
  });
}

export function removeVault(id: string) {
  update((s) => {
    s.vault = s.vault.filter((v) => v.id !== id);
    s.deleted[`vault:${id}`] = Date.now();
  });
}

export function setProgress(key: string, season: number, episode: number) {
  update((s) => {
    const now = Date.now();
    s.progress[key] = { season, episode, updated: now };
    s.lists[key] = { ...(s.lists[key] ?? { key, domain: "films", added: now }), status: "watching", updated: now };
  });
}

export function addCustom(items: Omit<CustomItem, "id" | "created">[]): string[] {
  const ids: string[] = [];
  update((s) => {
    const known = new Set(s.custom.map((c) => `${c.domain}|${(c.url ?? c.title).toLowerCase()}`));
    for (const it of items) {
      const k = `${it.domain}|${(it.url ?? it.title).toLowerCase()}`;
      if (known.has(k)) {
        ids.push(s.custom.find((c) => `${c.domain}|${(c.url ?? c.title).toLowerCase()}` === k)!.id);
        continue;
      }
      known.add(k);
      const id = `${it.domain}:custom:${crypto.randomUUID().slice(0, 8)}`;
      s.custom.push({ ...it, id, created: Date.now() });
      ids.push(id);
    }
  });
  return ids;
}

export function removeCustom(id: string) {
  update((s) => {
    const now = Date.now();
    s.custom = s.custom.filter((c) => c.id !== id);
    s.history = s.history.filter((h) => h.key !== id);
    delete s.feedback[id];
    delete s.lists[id];
    for (const k of ["custom", "list", "note"]) s.deleted[`${k}:${id}`] = now;
    if (s.notes) delete s.notes[id];
  });
}

export function setSpace(space: string) {
  if (state.settings.space !== space) setSettings({ space });
}

export { deleteTrip, toggleTripSpot, tripFor, updateTrip } from "./trips";
export { addTip, removeTip, updateTip } from "./tips";
