"use client";
/**
 * Importing your own history, from the official exports each service gives you:
 *  - YouTube: Google Takeout (watch history JSON, subscriptions CSV, playlists CSV incl. Watch later)
 *  - Spotify: "Download your data" (StreamingHistory*.json, YourLibrary.json, Playlist*.json)
 *  - Netflix: Account → Viewing activity → "Download all" (NetflixViewingHistory.csv)
 * Everything is parsed in the browser; nothing is uploaded anywhere.
 */
import { loadSpace } from "./custom";
import { loadFilms } from "./data";
import { findWide } from "./wide";
import { type Action, addCustom, getState, recordMany, update } from "./store";
import { normTitle, titlesOf } from "./text";
import type { Entity } from "./types";
import { t } from "./i18n";

export interface Report {
  summary: string;
  matched: number;
  added: number;
}

// ------------------------------------------------------------------ helpers
async function filesOf(input: File): Promise<{ name: string; text: () => Promise<string> }[]> {
  if (/\.zip$/i.test(input.name)) {
      const { default: JSZip } = await import("jszip");
    const zip = await JSZip.loadAsync(input);
    return Object.values(zip.files).filter((f) => !f.dir).map((f) => ({ name: f.name, text: () => f.async("string") }));
  }
  return [{ name: input.name, text: () => input.text() }];
}

export function parseCSV(text: string): Record<string, string>[] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') q = false; else cell += c;
    } else if (c === '"') q = true;
    else if (c === ",") { row.push(cell); cell = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(cell); rows.push(row); row = []; cell = "";
    } else cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  const [head, ...body] = rows.filter((r) => r.some((x) => x.trim()));
  return body.map((r) => Object.fromEntries((head ?? []).map((h, i) => [h.replace(/^﻿/, "").trim(), (r[i] ?? "").trim()])));
}

function saveImport(key: string, summary: string, extra: Partial<ReturnType<typeof getState>["imports"][string]> = {}) {
  update((s) => {
    s.imports[key] = { at: Date.now(), summary, ...extra };
  });
}

const youtubeId = (url?: string) => url?.match(/(?:v=|youtu\.be\/|shorts\/)([\w-]{11})/)?.[1];

// ------------------------------------------------------------------ YouTube (Google Takeout)
interface WatchEntry { title?: string; titleUrl?: string; subtitles?: { name: string; url?: string }[]; time?: string }

export async function importYouTube(file: File): Promise<Report> {
  const files = await filesOf(file);
  const yt = await loadSpace("youtube");
  const history: WatchEntry[] = [];
  const watchLater: string[] = [];
  const subs: { name: string; url?: string }[] = [];
  for (const f of files) {
    const n = f.name.toLowerCase();
    if (n.endsWith("watch-history.json")) history.push(...(JSON.parse(await f.text()) as WatchEntry[]));
    else if (n.endsWith("watch-history.html")) {
      // Takeout's HTML flavour: pull links + channel names out of the markup
      const html = await f.text();
      for (const m of html.matchAll(/<a href="(https:\/\/www\.youtube\.com\/watch\?v=[^"]+)">([^<]*)<\/a><br><a href="([^"]+)">([^<]*)<\/a>/g)) {
        history.push({ title: m[2], titleUrl: m[1], subtitles: [{ name: m[4], url: m[3] }] });
      }
    } else if (n.includes("subscriptions") && n.endsWith(".csv")) {
      for (const r of parseCSV(await f.text())) subs.push({ name: r["Channel Title"] ?? r["Titre de la chaîne"] ?? Object.values(r)[2], url: r["Channel Url"] ?? Object.values(r)[1] });
    } else if (/watch later|à regarder plus tard/i.test(n) && n.endsWith(".csv")) {
      for (const r of parseCSV(await f.text())) {
        const id = r["Video ID"] ?? r["ID de la vidéo"] ?? Object.values(r)[0];
        if (id && id.length === 11) watchLater.push(id);
      }
    }
  }
  const watched = history.filter((h) => youtubeId(h.titleUrl) && !/^(Visited|A consulté)/.test(h.title ?? ""));
  // channel frequency = the real taste signal ("you watch a lot of ARTE")
  const channelCount = new Map<string, { url?: string; count: number }>();
  for (const h of watched) {
    const c = h.subtitles?.[0];
    if (!c?.name) continue;
    const cur = channelCount.get(c.name) ?? { url: c.url, count: 0 };
    cur.count++;
    channelCount.set(c.name, cur);
  }
  const channels = [...channelCount.entries()].sort((a, b) => b[1].count - a[1].count).map(([name, v]) => ({ name, url: v.url, count: v.count }));
  for (const s of subs) if (!channelCount.has(s.name)) channels.push({ name: s.name, url: s.url, count: 0 });

  // one item per video (most recent 600), action from how much you watch that channel
  const seen = new Set<string>();
  const items: { id: string; title: string; channel: string; at: number }[] = [];
  for (const h of watched) {
    const id = youtubeId(h.titleUrl)!;
    if (seen.has(id)) continue;
    seen.add(id);
    items.push({ id, title: (h.title ?? "").replace(/^(Watched|Vous avez regardé)\s+/, ""), channel: h.subtitles?.[0]?.name ?? "", at: Date.parse(h.time ?? "") || Date.now() });
    if (items.length >= 600) break;
  }
  const verdict = (it: { channel: string; at: number }) => ({ domain: "youtube", action: (channelCount.get(it.channel)?.count ?? 0) >= 3 ? "liked" as const : "ok" as const, source: "youtube-takeout", at: it.at });
  const known = items.filter((it) => yt.index.has(`youtube:${it.id}`));
  const toAdd = items.filter((it) => !yt.index.has(`youtube:${it.id}`));
  const matched = known.length;
  const ids = addCustom(toAdd.map((it) => ({
    domain: "youtube", title: it.title, subtitle: it.channel, url: `https://www.youtube.com/watch?v=${it.id}`,
    image: `https://i.ytimg.com/vi/${it.id}/hqdefault.jpg`, tags: [it.channel.toLowerCase(), "watched"], source: "youtube-takeout",
  })));
  recordMany([...known.map((it) => ({ key: `youtube:${it.id}`, ...verdict(it) })), ...ids.map((id, i) => ({ key: id, ...verdict(toAdd[i]) }))]);
  // watch later -> your list
  const wl = addCustom(watchLater.slice(0, 300).map((id) => ({
    domain: "youtube", title: `YouTube video ${id}`, url: `https://www.youtube.com/watch?v=${id}`,
    image: `https://i.ytimg.com/vi/${id}/hqdefault.jpg`, tags: ["watch later"], source: "youtube-takeout",
  })));
  recordMany(wl.map((id) => ({ key: id, domain: "youtube", action: "want", source: "youtube-takeout" })));
  backfillTitles(wl);
  const summary = `${watched.length} videos watched across ${channelCount.size} channels, ${subs.length} subscriptions, ${watchLater.length} in Watch later.`;
  saveImport("youtube", summary, { channels: channels.slice(0, 200) });
  return { summary, matched, added: ids.length + wl.length };
}

/** Watch-later CSVs only carry video ids: fetch titles in the background (oEmbed via noembed). */
async function backfillTitles(ids: string[]) {
  for (const id of ids.slice(0, 120)) {
    const c = getState().custom.find((x) => x.id === id);
    if (!c?.url || !c.title.startsWith("YouTube video")) continue;
    try {
      const j = await (await fetch(`https://noembed.com/embed?url=${encodeURIComponent(c.url)}`)).json();
      if (j.title) update((s) => {
        const it = s.custom.find((x) => x.id === id);
        if (it) Object.assign(it, { title: j.title, subtitle: j.author_name, tags: [...it.tags, String(j.author_name ?? "").toLowerCase()].filter(Boolean) });
      });
    } catch {
      /* keep the placeholder */
    }
  }
}

// ------------------------------------------------------------------ Spotify ("Download your data")
export async function importSpotify(file: File): Promise<Report> {
  const files = await filesOf(file);
  const music = await loadSpace("music");
  const msByArtist = new Map<string, number>();
  const playlists: { name: string; tracks: number }[] = [];
  const liked = new Set<string>();
  for (const f of files) {
    const n = f.name.toLowerCase();
    if (!n.endsWith(".json")) continue;
    if (n.includes("streaminghistory") || n.includes("streaming_history")) {
      const rows = JSON.parse(await f.text()) as Record<string, unknown>[];
      for (const r of rows) {
        const artist = (r.artistName ?? r.master_metadata_album_artist_name) as string | undefined;
        const ms = Number(r.msPlayed ?? r.ms_played ?? 0);
        if (artist) msByArtist.set(artist, (msByArtist.get(artist) ?? 0) + ms);
      }
    } else if (n.endsWith("yourlibrary.json")) {
      const lib = JSON.parse(await f.text()) as { tracks?: { artist: string }[]; artists?: { name: string }[] };
      for (const t of lib.tracks ?? []) liked.add(t.artist);
      for (const a of lib.artists ?? []) liked.add(a.name);
    } else if (/playlist\d*\.json$/.test(n)) {
      const pl = JSON.parse(await f.text()) as { playlists?: { name: string; items?: unknown[] }[] };
      for (const p of pl.playlists ?? []) playlists.push({ name: p.name, tracks: p.items?.length ?? 0 });
    }
  }
  for (const a of liked) msByArtist.set(a, (msByArtist.get(a) ?? 0) + 30 * 60_000); // a saved track ≈ 30 min of listening
  const ranked = [...msByArtist.entries()].filter(([, ms]) => ms > 10 * 60_000).sort((a, b) => b[1] - a[1]).slice(0, 400);
  const byName = new Map(music.entities.map((e) => [normTitle(e.title), e]));
  const answers: { key: string; action: Action }[] = [];
  const toAdd: { name: string; action: Action }[] = [];
  ranked.forEach(([name], i) => {
    const action: Action = i < 40 ? "loved" : "liked";
    const e = byName.get(normTitle(name));
    if (e) answers.push({ key: e.key, action });
    else toAdd.push({ name, action });
  });
  const matched = answers.length;
  const ids = addCustom(toAdd.map((a) => ({ domain: "music", title: a.name, subtitle: "from your Spotify", tags: ["spotify"],
    url: `https://open.spotify.com/search/${encodeURIComponent(a.name)}`, source: "spotify-export" })));
  recordMany([...answers, ...ids.map((key, i) => ({ key, action: toAdd[i].action }))].map((a) => ({ ...a, domain: "music", source: "spotify-export" })));
  const hours = Math.round([...msByArtist.values()].reduce((a, b) => a + b, 0) / 3.6e6);
  const summary = `${hours} h of listening, ${ranked.length} artists you really play (${matched} matched to the catalogue), ${playlists.length} playlists.`;
  update((s) => {
    s.spotify = { ...(s.spotify ?? { topTracks: [] }), connectedAt: Date.now(), topArtists: ranked.slice(0, 50).map(([name]) => ({ name, genres: [] })),
      playlists: playlists.map((p) => ({ ...p, url: undefined })), topTracks: s.spotify?.topTracks ?? [] };
  });
  saveImport("spotify", summary);
  return { summary, matched, added: ids.length };
}

// ------------------------------------------------------------------ Netflix (viewing activity CSV)
const EPISODE = /:\s*(season|saison|temporada|staffel|limited series|mini-?série|episode|épisode)\b/i;
/** "Dune: Part Two" is a film, "Money Heist: Part 2: Episode 1" isn't: alone, these words don't tell. */
const PART = /:\s*(partie|part|volume|vol\.?|chapter|chapitre|book|livre)\b/i;

/** 25/12/2025 or 12/25/25, whichever the whole file says (the export follows your account's country). */
export function netflixDates(raw: string[]): number[] {
  const parts = raw.map((d) => d.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})$/)?.slice(1).map(Number));
  const monthFirst = parts.some((p) => p && p[1] > 12);
  return raw.map((d, i) => {
    const p = parts[i];
    if (!p) return Date.parse(d);
    const [day, month] = monthFirst ? [p[1], p[0]] : [p[0], p[1]];
    return Date.UTC(p[2] < 100 ? 2000 + p[2] : p[2], month - 1, day);
  });
}

/** Films and series of a viewing history. `isFilm`: does a film of that exact name exist? */
export function netflixTitles(rows: { title: string; at: number }[], isFilm: (title: string) => boolean) {
  const shows = new Map<string, { episodes: number; last: number }>();
  const films = new Map<string, number>();
  for (const { title, at } of rows) {
    const colons = title.match(/:/g)?.length ?? 0;
    const series = EPISODE.test(title) || (!isFilm(title) && (colons >= 2 || PART.test(title)));
    if (!series) {
      films.set(title, Math.max(films.get(title) ?? 0, at));
      continue;
    }
    const name = title.split(":")[0].trim();
    const cur = shows.get(name) ?? { episodes: 0, last: 0 };
    shows.set(name, { episodes: cur.episodes + 1, last: Math.max(cur.last, at) });
  }
  return { shows, films };
}

export async function importNetflix(file: File): Promise<Report> {
  const rows = parseCSV(await file.text());
  const films = await loadFilms();
  const byTitle = new Map<string, Entity[]>();
  for (const e of films.entities) for (const k of titlesOf(e)) byTitle.set(k, [...(byTitle.get(k) ?? []), e]);
  const dates = netflixDates(rows.map((r) => (r.Date ?? Object.values(r)[1] ?? "").trim()));
  const seen = rows.map((r, i) => ({ title: (r.Title ?? r.Titre ?? Object.values(r)[0] ?? "").trim(), at: dates[i] || Date.now() })).filter((r) => r.title);
  const { shows, films: movies } = netflixTitles(seen, (t) => (byTitle.get(normTitle(t)) ?? []).some((e) => e.film?.k === "movie"));
  const answers: Parameters<typeof recordMany>[0] = [];
  const missing: string[] = [];
  for (const [name, v] of shows) {
    const e = (byTitle.get(normTitle(name)) ?? []).sort((a, b) => (b.film?.k === "tv" ? 1 : 0) - (a.film?.k === "tv" ? 1 : 0))[0];
    const key = e?.key ?? await findWide(name, true);
    if (!key) { missing.push(name); continue; }
    answers.push({ key, domain: "films", action: v.episodes >= 4 ? "liked" : "ok", source: "netflix", at: v.last });
  }
  for (const [name, at] of movies) {
    const e = (byTitle.get(normTitle(name)) ?? []).sort((a, b) => (b.film?.k === "movie" ? 1 : 0) - (a.film?.k === "movie" ? 1 : 0))[0];
    const key = e?.key ?? await findWide(name, false);
    if (!key) { missing.push(name); continue; }
    answers.push({ key, domain: "films", action: "ok", source: "netflix", at });
  }
  recordMany(answers);
  const matched = answers.length;
  const summary = t("{series} series and {films} films in your Netflix history; {n} found in the catalogue. Series with 4 episodes or more count as liked, the rest as seen: rate them to refine.", { series: shows.size, films: movies.size, n: matched });
  saveImport("netflix", summary);
  return { summary: missing.length ? `${summary} ${t("Not found: {titles}", { titles: `${missing.slice(0, 8).join(", ")}${missing.length > 8 ? "…" : ""}` })}` : summary, matched, added: 0 };
}

// ------------------------------------------------------------------ Pinterest (public profile / board RSS)
/** https://pinterest.com/<user>/ or /<user>/<board>/  ->  its public RSS feed. */
export function pinterestFeed(url: string): string | null {
  const m = url.trim().match(/pinterest\.[a-z.]+\/([^/?#]+)(?:\/([^/?#]+))?/i);
  if (!m || ["pin", "search", "ideas"].includes(m[1])) return null;
  return m[2] ? `https://www.pinterest.com/${m[1]}/${m[2]}.rss` : `https://www.pinterest.com/${m[1]}/feed.rss`;
}

interface RssItem { title?: string; link?: string; description?: string; thumbnail?: string; enclosure?: { link?: string } }

/** Pins of a public board or profile become items of a space ("want" = keep in mind). Re-running only adds new pins. */
export async function importPinterest(url: string, space: string): Promise<Report> {
  const feed = pinterestFeed(url);
  if (!feed) throw new Error(t("Paste a Pinterest profile or board link, e.g. https://pinterest.com/you/streetwear/"));
  // Pinterest serves RSS without CORS headers; rss2json (free, public) relays it as JSON
  const r = await fetch(`https://api.rss2json.com/v1/api.json?rss_url=${encodeURIComponent(feed)}`);
  const j = await r.json();
  if (j.status !== "ok") throw new Error(t("Board not found or not public"));
  const items = (j.items as RssItem[]).map((it) => {
    const img = it.thumbnail || it.enclosure?.link || it.description?.match(/<img[^>]+src="([^"]+)"/)?.[1];
    const text = (it.description ?? "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
    return { title: it.title?.trim() || text.slice(0, 80) || "Pin", url: it.link, image: img?.replace("/236x/", "/564x/"), note: text.slice(0, 280) };
  });
  const board = j.feed?.title ?? "Pinterest";
  const ids = addCustom(items.map((it) => ({ domain: space, title: it.title, subtitle: `Pinterest · ${board}`, url: it.url, image: it.image,
    tags: ["pinterest", board.toLowerCase()], note: it.note, source: "pinterest" })));
  const fresh = ids.filter((id) => !getState().feedback[id]);
  recordMany(fresh.map((id) => ({ key: id, domain: space, action: "want", source: "pinterest" })));
  update((s) => {
    const prev = s.imports.pinterest?.channels ?? [];
    const boards = [...prev.filter((b) => b.url !== url), { name: `${board} → ${space}`, url, count: items.length }];
    s.imports.pinterest = { at: Date.now(), summary: t(boards.length === 1 ? "{n} board" : "{n} boards", { n: boards.length }), channels: boards };
  });
  return { summary: t("{n} pins from “{board}”, {fresh} of them new.", { n: items.length, board, fresh: fresh.length }), matched: 0, added: fresh.length };
}

// ------------------------------------------------------------------ CineGraph pack (any list of things, e.g. Instagram saves)
/** `key`: something already in the catalogue ("brands:avnier"): only your answer is recorded. */
export interface PackItem { space: string; key?: string; title: string; subtitle?: string; url?: string; image?: string; tags?: string[]; note?: string; action?: Action }
export interface Pack { name?: string; items?: PackItem[]; vault?: { title: string; url?: string; note?: string; tags?: string[] }[] }

export async function importPack(file: File): Promise<Report> {
  const pack = JSON.parse(await file.text()) as Pack;
  const all = (pack.items ?? []).filter((i) => i.space && i.title);
  const known = all.filter((i) => i.key?.startsWith(`${i.space}:`));
  const items = all.filter((i) => !known.includes(i));
  const ids = addCustom(items.map((i) => ({ domain: i.space, title: i.title, subtitle: i.subtitle, url: i.url, image: i.image,
    tags: i.tags ?? [], note: i.note, source: pack.name ?? "pack" })));
  const answered = getState().feedback;
  recordMany([...known.map((i) => ({ key: i.key!, i })), ...ids.map((key, k) => ({ key, i: items[k] }))].filter(({ key }) => !answered[key])
    .map(({ key, i }) => ({ key, domain: i.space, action: i.action ?? "want", source: pack.name ?? "pack" })));
  const vault = pack.vault ?? [];
  update((s) => {
    const known = new Set(s.vault.map((v) => v.url ?? v.title));
    for (const v of vault) {
      if (known.has(v.url ?? v.title)) continue;
      s.vault.push({ id: crypto.randomUUID(), title: v.title, url: v.url, note: v.note, tags: v.tags ?? [], created: Date.now() });
    }
  });
  const per = all.reduce<Record<string, number>>((a, i) => ({ ...a, [i.space]: (a[i.space] ?? 0) + 1 }), {});
  const summary = `${pack.name ?? "Pack"}: ${Object.entries(per).map(([k, v]) => `${v} ${k}`).join(", ")}${vault.length ? `, ${vault.length} notes in your second brain` : ""}.`;
  saveImport(`pack:${pack.name ?? "pack"}`, summary);
  return { summary, matched: known.length, added: ids.length };
}
