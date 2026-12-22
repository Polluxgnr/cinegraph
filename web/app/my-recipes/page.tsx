"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import CardPage from "@/components/CardPage";
import { type CardImport, findCards, importCards, type CardFile } from "@/lib/cards";
import { cardHref, exportCards } from "@/lib/cardsIo";
import { useQueryParam } from "@/lib/hooks";
import { useT } from "@/lib/i18n";
import { setCards, setSpace, useLoaded, useStore } from "@/lib/store";

/** Your own recipes: a table of contents by category, and one page per card (?r=slug). */
export default function MyRecipes() {
  const T = useT();
  const loaded = useLoaded();
  const cards = useStore((s) => s.cards ?? {});
  const [slug] = useQueryParam("r");
  useEffect(() => { if (loaded) setSpace("recipes"); }, [loaded]); // reached by a link from anywhere
  if (!loaded) return <div className="h-64 animate-pulse rounded-2xl bg-panel" />;
  if (slug) {
    const card = Object.hasOwn(cards, slug) ? cards[slug] : undefined;
    return card ? <CardPage key={slug} card={card} cards={cards} /> : (
      <div className="card space-y-3 p-5"><p>{T("This recipe isn't on this device.")}</p><Link href="/my-recipes/" className="text-accent hover:underline">{T("My recipes")}</Link></div>
    );
  }
  return <List />;
}

function List() {
  const T = useT();
  const cards = useStore((s) => s.cards ?? {});
  const [q, setQ] = useState("");
  const [category, setCategory] = useState("");
  const [status, setStatus] = useState("");
  const [origin, setOrigin] = useState("");
  const all = useMemo(() => findCards(cards, {}), [cards]);
  const found = useMemo(() => findCards(cards, { q, category, status, origin }), [cards, q, category, status, origin]);
  const count = (f: (i: (typeof all)[number]) => string) => {
    const m = new Map<string, number>();
    for (const i of all) if (f(i)) m.set(f(i), (m.get(f(i)) ?? 0) + 1);
    return [...m].sort((a, b) => a[0].localeCompare(b[0], "fr"));
  };
  const groups = new Map<string, typeof found>();
  for (const i of found) groups.set(i.category, [...(groups.get(i.category) ?? []), i]);
  const pick = (label: string, value: string, set: (v: string) => void, options: [string, number][]) => (
    <label className="flex items-center gap-2 text-sm text-muted">{label}
      <select value={value} onChange={(e) => set(e.target.value)} className="max-w-52 rounded-lg border border-line bg-panel px-2 py-1.5 text-ink">
        <option value="">{T("All")}</option>
        {options.map(([o, n]) => <option key={o} value={o}>{o} ({n})</option>)}
      </select>
    </label>
  );
  return (
    <div className="space-y-6" data-testid="my-recipes">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-display text-4xl md:text-5xl">{T("My recipes")}</h1>
          {all.length > 0 && <p className="text-sm text-muted">{T(all.length === 1 ? "{n} recipe, {v} validated" : "{n} recipes, {v} validated", { n: all.length, v: all.filter((i) => i.status === "validée").length })}</p>}
        </div>
        {all.length > 0 && <button className="btn-ghost px-3 py-1.5 text-sm" onClick={() => void exportCards(cards)}>{T("Export the files")}</button>}
      </header>
      {all.length > 0 && (
        <div className="space-y-3">
          <input value={q} onChange={(e) => setQ(e.target.value)} type="search" placeholder={T("A dish, an ingredient, a name…")} aria-label={T("A dish, an ingredient, a name…")}
                 className="w-full rounded-xl border border-line bg-panel px-4 py-3 outline-none placeholder:text-muted/70 focus:border-accent" />
          <div className="flex flex-wrap gap-x-4 gap-y-2">
            {pick(T("Category"), category, setCategory, count((i) => i.category))}
            {pick(T("Status"), status, setStatus, count((i) => i.status))}
            {pick(T("Origin"), origin, setOrigin, count((i) => i.origin))}
          </div>
        </div>
      )}
      {all.length > 0 && !found.length && <p className="text-sm text-muted">{T("No recipe matches.")}</p>}
      <div className="gap-10 lg:columns-2">
        {[...groups].sort((a, b) => a[0].localeCompare(b[0], "fr")).map(([g, xs]) => (
          <section key={g} className="mb-7 break-inside-avoid">
            <h2 className="mb-1.5 font-display text-2xl">{g || T("Other")}</h2>
            <ul>
              {xs.map((i) => (
                <li key={i.slug}>
                  <Link href={cardHref(i.slug)} className="flex items-baseline justify-between gap-3 border-b border-line/60 py-2 hover:text-accent">
                    <span className="min-w-0">{i.title}</span>
                    <span className={`shrink-0 text-xs ${i.status === "validée" ? "text-like" : "text-muted"}`}>{i.status === "validée" ? `✓ ${i.status}` : i.status}</span>
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
      <Import empty={!all.length} />
    </div>
  );
}

function Import({ empty }: { empty: boolean }) {
  const T = useT();
  const folder = useRef<HTMLInputElement>(null);
  const [report, setReport] = useState<CardImport | null>(null);
  const cards = useStore((s) => s.cards ?? {});
  const read = async (list: FileList | null) => {
    const files: CardFile[] = await Promise.all([...(list ?? [])].filter((f) => /\.md$/i.test(f.name) && f.size < 300_000).map(async (f) => ({ name: f.name, text: await f.text() })));
    const r = importCards(cards, files, Date.now());
    if (r.report.added.length || r.report.updated.length || r.report.both.length || r.cards !== cards) setCards(() => r.cards);
    setReport(r.report);
  };
  const name = (s: string) => findCards({ [s]: cards[s] }, {})[0]?.title ?? s;
  return (
    <section className="card space-y-3 p-5" data-testid="cards-import">
      <h2 className="font-display text-2xl">{empty ? T("Bring in your recipe cards") : T("Update from the files")}</h2>
      <p className="max-w-prose text-sm text-muted">{T("Choose the folder of your Markdown cards, or a few files. They stay in this browser and in your private sync, never on the site. Importing again updates the cards and keeps your notes.")}</p>
      <div className="flex flex-wrap gap-2">
        <button className="btn px-4 py-2 text-sm" onClick={() => folder.current?.click()}>{T("Choose a folder")}</button>
        <input ref={(el) => { folder.current = el; el?.setAttribute("webkitdirectory", ""); }} type="file" className="hidden" data-testid="cards-folder" onChange={(e) => { void read(e.target.files); e.target.value = ""; }} />
        <label className="btn-ghost cursor-pointer px-4 py-2 text-sm">{T("Choose files")}
          <input type="file" multiple accept=".md,text/markdown" className="sr-only" data-testid="cards-files" onChange={(e) => { void read(e.target.files); e.target.value = ""; }} />
        </label>
      </div>
      {report && (
        <div role="status" className="space-y-1 text-sm" data-testid="cards-report">
          <p>{T("{a} added, {u} updated, {s} unchanged.", { a: report.added.length, u: report.updated.length, s: report.same })}</p>
          {report.both.length > 0 && <p className="text-accent">{T("Changed both here and in the file: {list}. Yours is kept; the file's text is under “Older versions”.", { list: report.both.map(name).join(", ") })}</p>}
          {report.ignored.length > 0 && <p className="text-muted">{T("Not recipe cards, left out: {list}", { list: report.ignored.slice(0, 8).join(", ") })}</p>}
        </div>
      )}
    </section>
  );
}
