"use client";
/**
 * Import / export, all in the browser:
 * - Letterboxd export ZIP (ratings, diary, watched, watchlist, likes) matched on title + year
 * - JSON backup of your whole memory
 * - Obsidian vault export: one Markdown note per thing you love / saved, with YAML front-matter
 *   and [[wikilinks]] between people, sagas and titles, ready to drop into a second brain
 */
import { cardsForVault } from "./cards";
import { loadSpace as loadDomain } from "./custom";
import { filmDetails, isFilmData, loadFilms, manifest } from "./data";
import { DOMAIN } from "./domains";
import { actionLabel } from "./domains";
import { type Action, getState, recordMany, restoreState } from "./store";
import { strip } from "./sync";
import { parseCSV } from "./imports";
import { normTitle, titlesOf } from "./text";
import type { Entity } from "./types";
import { findWide } from "./wide";

export interface ImportReport {
  matched: number;
  total: number;
  unmatched: string[];
}

export async function importLetterboxd(file: File): Promise<ImportReport> {
  const { default: JSZip } = await import("jszip");
  const zip = await JSZip.loadAsync(file);
  const d = await loadFilms();
  const byTitle = new Map<string, Entity[]>();
  for (const e of d.entities) {
    for (const k of titlesOf(e)) byTitle.set(k, [...(byTitle.get(k) ?? []), e]);
  }
  const find = (name: string, year: string): Entity | undefined => {
    const c = byTitle.get(normTitle(name)) ?? [];
    const y = +year;
    return c.find((e) => e.film?.y === y) ?? c.find((e) => Math.abs((e.film?.y ?? 0) - y) <= 1) ?? (y ? undefined : c[0]);
  };
  const read = async (name: string) => {
    const f = Object.values(zip.files).find((z) => z.name.toLowerCase().endsWith(name) && !/deleted|orphan/i.test(z.name));
    return f ? parseCSV(await f.async("string")) : [];
  };
  const rep: ImportReport = { matched: 0, total: 0, unmatched: [] };
  const films = letterboxdFilms({ watched: await read("watched.csv"), ratings: await read("ratings.csv"), likes: await read("likes/films.csv"), watchlist: await read("watchlist.csv") });
  const answers: Parameters<typeof recordMany>[0] = [];
  for (const { name, year, ...a } of films) {
    rep.total++;
    const key = find(name, year)?.key ?? await findWide(name, false, +year || undefined);
    if (!key) rep.unmatched.push(`${name} (${year})`);
    else answers.push({ key, domain: "films", source: "letterboxd", ...a });
  }
  rep.matched = answers.length;
  recordMany(answers);
  return rep;
}

type Row = Record<string, string>;
/** One answer per film: your stars, or your heart, or simply that you saw it; a film still to watch is wanted. */
export function letterboxdFilms(files: Record<"watched" | "ratings" | "likes" | "watchlist", Row[]>): { name: string; year: string; action: Action; rating?: number; at?: number }[] {
  const id = (r: Row) => `${r.Name}|${r.Year}`;
  const at = (r: Row) => Date.parse(r.Date) || undefined;
  const hearts = new Set(files.likes.map(id));
  const out = new Map<string, ReturnType<typeof letterboxdFilms>[number]>();
  for (const r of files.watchlist) out.set(id(r), { name: r.Name, year: r.Year, action: "want", at: at(r) });
  for (const r of [...files.watched, ...files.likes]) out.set(id(r), { name: r.Name, year: r.Year, action: hearts.has(id(r)) ? "loved" : "seen", at: at(r) });
  for (const r of files.ratings) {
    const rating = parseFloat(r.Rating);
    if (!Number.isFinite(rating)) continue;
    const action = rating >= 4.5 || (rating >= 3.5 && hearts.has(id(r))) ? "loved" : rating >= 3.5 ? "liked" : rating >= 2.5 ? "ok" : "disliked";
    out.set(id(r), { name: r.Name, year: r.Year, action, rating, at: at(r) });
  }
  return [...out.values()];
}

export function downloadBlob(name: string, blob: Blob) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

export function backupJSON() {
  const s = strip(getState());
  downloadBlob(`cinegraph-memory-${new Date().toISOString().slice(0, 10)}.json`, new Blob([JSON.stringify(s)], { type: "application/json" }));
}

/** Adds a backup to your memory; returns how many answers it brought back. */
export async function restoreJSON(file: File): Promise<number> {
  return restoreState(JSON.parse(await file.text()));
}

const slug = (s: string) => s.replace(/[\\/:*?"<>|#^[\]]/g, "").trim().slice(0, 120);

/** Obsidian vault: Taste/<Domain>/<Title>.md + People/ + Sagas/ + Vault/ + an index note. */
export async function exportObsidian() {
  const s = getState();
  const { default: JSZip } = await import("jszip");
  const zip = new JSZip();
  const root = zip.folder("CineGraph")!;
  const m = await manifest();
  const index: string[] = ["# CineGraph — my taste", "", `Exported ${new Date().toISOString().slice(0, 10)}.`, ""];
  for (const name of new Set(["films", ...Object.keys(m.domains)])) {
    const d = await loadDomain(name).catch(() => null);
    if (!d) continue;
    const answers = Object.values(s.feedback).filter((f) => f.domain === name && f.action !== "unknown" && f.action !== "never");
    if (!answers.length) continue;
    if (isFilmData(d)) await Promise.all(answers.map((a) => d.films[d.index.get(a.key) ?? -1]).filter(Boolean).map((fl) => filmDetails(fl)));
    const folder = root.folder(`Taste/${DOMAIN[name]?.label ?? name}`)!;
    index.push(`## ${DOMAIN[name]?.label ?? name}`, "");
    for (const f of answers.sort((a, b) => b.at - a.at)) {
      const row = d.index.get(f.key);
      if (row == null) continue;
      const e = d.entities[row];
      const fm = [
        "---", `type: ${name}`, `status: "${actionLabel(name, f.action)}"`, f.rating ? `rating: ${f.rating}` : "",
        `date: ${new Date(f.at).toISOString().slice(0, 10)}`, `tags: [${e.tags.slice(0, 6).map((t) => JSON.stringify(t)).join(", ")}]`,
        e.image ? `cover: ${e.image}` : "", "---",
      ].filter(Boolean);
      const body = [`# ${e.title}`, "", e.subtitle, ""];
      if (e.image) body.push(`![](${e.image})`, "");
      if (e.film) {
        const fl = e.film;
        const people = (ids?: number[]) => (ids ?? []).map((i) => `[[${slug((d as Awaited<ReturnType<typeof loadFilms>>).people[i])}]]`).join(", ");
        if (fl.ov) body.push(fl.ov, "");
        if (fl.dir?.length) body.push(`**Director**: ${people(fl.dir)}`);
        if (fl.cre?.length) body.push(`**Created by**: ${people(fl.cre)}`);
        if (fl.cast?.length) body.push(`**Cast**: ${people(fl.cast.slice(0, 8))}`);
        if (fl.coll) body.push(`**Saga**: [[${slug((d as Awaited<ReturnType<typeof loadFilms>>).collectionOf.get(fl.coll)?.name ?? fl.coll)}]]`);
        if (f.chips?.length) body.push(`**My notes**: ${f.chips.join(", ")}`);
        for (const [k, v] of Object.entries(fl.links ?? {})) body.push(`- [${k}](${v})`);
      } else if (e.item) {
        if (e.item.url) body.push(`[Open](${e.item.url})`);
        for (const [k, v] of Object.entries(e.item.links ?? {})) body.push(`- [${k}](${v})`);
      }
      folder.file(`${slug(e.title)}.md`, [...fm, "", ...body].join("\n"));
      index.push(`- [[${slug(e.title)}]] — ${actionLabel(name, f.action)}`);
    }
    index.push("");
  }
  const recipes = cardsForVault(s.cards ?? {});
  if (recipes.length) {
    const f = root.folder("Recettes")!;
    for (const r of recipes) f.file(r.file, r.text);
    index.push("## My own recipes", "", ...recipes.map((r) => `- [[${r.file.replace(/\.md$/, "")}|${r.title}]]`), "");
  }
  if (s.vault.length) {
    const v = root.folder("Vault")!;
    index.push("## Vault", "");
    for (const it of s.vault) {
      v.file(`${slug(it.title)}.md`, ["---", `created: ${new Date(it.created).toISOString().slice(0, 10)}`,
        `tags: [${it.tags.map((t) => JSON.stringify(t)).join(", ")}]`, it.url ? `source: ${it.url}` : "", "---", "",
        `# ${it.title}`, "", it.note ?? "", it.url ? `\n[Source](${it.url})` : ""].filter((x) => x !== "").join("\n"));
      index.push(`- [[${slug(it.title)}]]`);
    }
  }
  root.file("CineGraph index.md", index.join("\n"));
  downloadBlob("cinegraph-obsidian.zip", await zip.generateAsync({ type: "blob" }));
}
