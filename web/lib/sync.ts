/**
 * Memory across devices: your state is mirrored to a *private* GitHub Gist with a token you
 * create (classic token, scope `gist` only). The token stays in this browser.
 * Every profile is a file in that Gist; each sync round merges both sides (nothing answered anywhere is lost).
 */
import { asset } from "./data";
import { merge, same } from "./merge";
import { getProfiles, getState, mergeProfiles, migrate, readProfileState, replaceState, saveProfileState, setSettings, type State } from "./store";
import { t } from "./i18n";

const PROFILES_FILE = "cinegraph-profiles.json";

const API = "https://api.github.com";

function headers(token: string) {
  return { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json" };
}

const fileFor = (id: string) => (id === "default" ? "cinegraph-memory.json" : `cinegraph-memory-${id}.json`);
/** What leaves this device: never a token, even sealed. */
export const strip = (s: State): State => ({ ...s, settings: { ...s.settings, gistToken: undefined, anthropicKey: undefined, sealed: undefined } });
/** What sync compares: device settings stay home, so a change to one of them is no news. */
const shared = (s: State) => ({ ...s, updatedAt: 0, settings: { f: s.settings.following, a: s.settings.followAt, w: s.settings.swipeFilters, t: s.settings.sportsTeams, h: s.settings.homeAirport, g: s.settings.agoraPc } });

let running: Promise<{ id: string; changed: boolean }> | null = null;

/**
 * One sync round for every profile: read the whole Gist, merge each profile's remote copy with this device's
 * (answers from both sides survive, the most recent answer wins per item), apply what's new here, then
 * write back the profiles that changed. Rounds never overlap. This device's copy is taken at the very moment it is
 * merged: an answer given while the network was slow is in it.
 */
export function syncNow(): Promise<{ id: string; changed: boolean }> {
  running ??= (async () => {
    try {
      const token = getState().settings.gistToken;
      if (!token) throw new Error(t("Add a GitHub token in Settings first"));
      let gistId = getState().settings.gistId;
      if (!gistId) {
        const r = await fetch(`${API}/gists?per_page=100`, { headers: headers(token) });
        if (!r.ok) throw new Error(`GitHub: ${r.status}`);
        const found = (await r.json()).find((g: { files: Record<string, unknown> }) => PROFILES_FILE in g.files || "cinegraph-memory.json" in g.files);
        gistId = found?.id;
      }
      // 1. read
      let files: Record<string, { truncated?: boolean; raw_url: string; content: string }> = {};
      if (gistId) {
        const r = await fetch(`${API}/gists/${gistId}`, { headers: headers(token) });
        if (r.ok) files = (await r.json()).files ?? {};
        else if (r.status === 404) gistId = undefined;
        else throw new Error(`GitHub: ${r.status}`);
      }
      const read = async (name: string) => {
        const f = files[name];
        if (!f?.truncated) return f?.content ?? null;
        const r = await fetch(f.raw_url);
        if (!r.ok) throw new Error(`GitHub: ${r.status}`);
        return r.text();
      };
      const remoteProfiles = await read(PROFILES_FILE);
      if (remoteProfiles) await mergeProfiles(JSON.parse(remoteProfiles));
      const remotes = new Map<string, State>();
      for (const p of getProfiles().list) {
        const text = await read(fileFor(p.id));
        if (text) remotes.set(p.id, migrate(JSON.parse(text)));
      }
      // 2. merge every profile
      let changed = false;
      const out: Record<string, { content: string }> = {};
      const list = JSON.stringify(getProfiles());
      if (list !== remoteProfiles) out[PROFILES_FILE] = { content: list };
      for (const p of getProfiles().list) {
        const remote = remotes.get(p.id);
        const other = p.id === getProfiles().active ? null : await readProfileState(p.id);
        const active = p.id === getProfiles().active; // asked after the read: you may have switched meanwhile
        const local = active || !other ? getState() : other;
        const merged = remote ? merge(local, remote) : local;
        if (remote && !same(shared(merged), shared(local))) {
          changed = true;
          if (active) replaceState(merged);
          else await saveProfileState(p.id, merged);
        }
        const empty = !merged.updatedAt && !merged.history.length;
        if (!empty && !(remote && same(shared(merged), shared(remote)))) out[fileFor(p.id)] = { content: JSON.stringify(strip(merged)) };
      }
      // 3. write back what the Gist didn't have
      let created: string | undefined;
      if (!gistId || Object.keys(out).length) {
        const body = JSON.stringify(gistId ? { files: out } : { description: "CineGraph memory (private)", public: false, files: { [PROFILES_FILE]: { content: list }, ...out } });
        const w = await fetch(gistId ? `${API}/gists/${gistId}` : `${API}/gists`, { method: gistId ? "PATCH" : "POST", headers: headers(token), body });
        if (!w.ok) throw new Error(`GitHub: ${w.status}`);
        if (!gistId) created = (await w.json()).id;
      }
      const id = (gistId ?? created)!;
      if (getState().settings.gistId !== id) setSettings({ gistId: id });
      markSynced();
      return { id, changed };
    } finally {
      running = null;
    }
  })();
  return running;
}

/** Kept for callers: push = a full sync round, returns the Gist id. */
export async function pushGist(): Promise<string> {
  return (await syncNow()).id;
}

/** Pull = a full sync round; true if this device received something new. */
export async function pullGist(): Promise<boolean> {
  if (!getState().settings.gistToken) return false;
  return (await syncNow()).changed;
}

let timer: ReturnType<typeof setTimeout> | null = null;
/** Debounced auto-push after changes (called from the app shell). */
export function scheduleSync() {
  if (!getState().settings.gistToken) return;
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => {
    timer = null;
    pushGist().catch(() => {});
  }, 5000);
}

/**
 * A link that sets up sync on your other device in one tap (phone, iPad). The token travels in the URL
 * *fragment*, which browsers never send to a server; the app reads it once and removes it from the address bar.
 */
export function deviceLink(): string | null {
  const { gistToken, gistId } = getState().settings;
  if (!gistToken) return null;
  return `${window.location.origin}${asset("/settings/")}#sync=${btoa(JSON.stringify({ t: gistToken, g: gistId }))}`;
}

export interface DeviceLink { token: string; gist?: string }

/** At start-up: the device link the address carries, if any. The address is cleaned; nothing is stored yet. */
export function readDeviceLink(): DeviceLink | null {
  const m = window.location.hash.match(/sync=([^&]+)/);
  if (!m) return null;
  window.history.replaceState(null, "", window.location.pathname + window.location.search);
  try {
    const { t, g } = JSON.parse(atob(decodeURIComponent(m[1])));
    return typeof t === "string" && t ? { token: t, gist: typeof g === "string" && /^[\da-f]+$/i.test(g) ? g : undefined } : null;
  } catch {
    return null;
  }
}

/** The GitHub account a token belongs to: whoever owns it receives your memory. */
export async function accountOf(token: string): Promise<string> {
  const r = await fetch(`${API}/user`, { headers: headers(token) });
  if (!r.ok) throw new Error(`GitHub: ${r.status}`);
  return (await r.json()).login;
}

/** Only after you said yes: anyone can write a link, and yours would send your memory to their account. */
export function linkDevice(l: DeviceLink) {
  setSettings({ gistToken: l.token, gistId: l.gist });
}

/** Push right away (e.g. when the tab is hidden), if a change is waiting. */
export function flushSync() {
  if (!timer || !getState().settings.gistToken) return;
  clearTimeout(timer);
  timer = null;
  pushGist().catch(() => {});
}

/** When this device last exchanged memory with the Gist (per device, for the status badge). */
export function markSynced() {
  try {
    localStorage.setItem("cinegraph:lastSync", String(Date.now()));
  } catch {
    /* private mode */
  }
  window.dispatchEvent(new CustomEvent("cinegraph:synced"));
}
export function lastSynced(): number {
  try {
    return Number(localStorage.getItem("cinegraph:lastSync") ?? 0);
  } catch {
    return 0;
  }
}
