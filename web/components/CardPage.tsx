"use client";

import { AnimatePresence } from "motion/react";
import Link from "next/link";
import { useMemo, useState } from "react";
import Markdown, { inline } from "@/components/Markdown";
import { CookMode, Timer } from "@/components/RecipeView";
import {
  type CardDoc, type Cards, cookCard, editCard, field, infoOf, ingredientLines, kindOf, linkedCards, nextVersion, readDoc, type RecipeCard, restoreVersion, type Section, STATUSES, stepText,
} from "@/lib/cards";
import { cardHref, exportCard } from "@/lib/cardsIo";
import { useT, dateLocale } from "@/lib/i18n";
import { ALLERGEN_ICON } from "@/lib/recipe";
import { allergensFr, durationsFr, scaleFr } from "@/lib/recipeFr";
import { deleteCard, setCards } from "@/lib/store";

const FACTORS = [0.5, 1, 2, 3] as const;
const listItems = (body: string) => body.split(/\r?\n/).map((l) => /^\s*(?:[-*]|\d+[.)])\s+(.*\S)/.exec(l)?.[1]).filter((l): l is string => !!l);

/** One of your recipes: cook from it, note how it went, improve it, and read its older versions. */
export default function CardPage({ card, cards }: { card: RecipeCard; cards: Cards }) {
  const T = useT();
  const [k, setK] = useState(1);
  const [mode, setMode] = useState<"read" | "edit">("read");
  const [cooking, setCooking] = useState(false);
  const doc = useMemo(() => readDoc(card.md), [card.md]);
  const info = useMemo(() => infoOf(card), [card]);
  const allergens = useMemo(() => (doc ? allergensFr(ingredientLines(doc), stepText(doc)) : null), [doc]);
  const link = (slug: string) => (Object.hasOwn(cards, slug) ? { href: cardHref(slug), title: infoOf(cards[slug]).title } : null);
  const save = (next: RecipeCard) => setCards((c) => ({ ...c, [card.slug]: next }));
  if (!doc) return <pre className="whitespace-pre-wrap text-sm">{card.md}</pre>;
  if (mode === "edit") return <Editor card={card} doc={doc} onClose={() => setMode("read")} onSave={(next) => { save(next); setMode("read"); }} />;

  const steps = doc.sections.filter((s) => kindOf(s.title) === "steps").flatMap((s) => listItems(s.body));
  const linked = linkedCards(cards, card.slug);
  const intro = doc.intro.split(/\r?\n/).filter((l) => !/^#\s/.test(l) && !/^>/.test(l)).join("\n").trim();
  return (
    <article className="space-y-8" data-testid="card">
      <header className="space-y-3">
        <Link href="/my-recipes/" className="text-sm text-muted hover:text-ink">← {T("My recipes")}</Link>
        <h1 className="max-w-3xl font-display text-4xl leading-tight md:text-6xl">{info.title}</h1>
        {info.story && <p className="max-w-2xl font-display text-xl italic leading-snug text-ink/85">{info.story}</p>}
        <dl className="flex flex-wrap gap-x-6 gap-y-2 text-sm">
          {([[T("Category"), info.category], [T("Servings"), info.servings], ...info.times.map(([l, v]) => [T(l), v]), [T("Origin"), [info.origin, info.author].filter(Boolean).join(", ")],
            [T("Version"), info.version], [T("Status"), info.status]] as [string, string][]).filter(([, v]) => v).map(([l, v]) => (
            <div key={l}><dt className="text-xs text-muted">{l}</dt><dd className={v === "validée" ? "text-like" : ""}>{v}</dd></div>
          ))}
        </dl>
        <div className="flex flex-wrap gap-2 pt-1">
          {steps.length > 0 && <button className="btn px-4 py-2 text-sm" onClick={() => setCooking(true)} data-testid="cook">{T("Cook mode")}</button>}
          <button className="btn-ghost px-4 py-2 text-sm" onClick={() => setMode("edit")}>{T("Improve this recipe")}</button>
          <button className="btn-ghost px-4 py-2 text-sm" onClick={() => exportCard(card.slug, card.md)}>{T("Export the file")}</button>
        </div>
      </header>

      {allergens && (
        <section className="max-w-2xl space-y-1 text-sm" data-testid="allergens" aria-label={T("Allergens")}>
          {allergens.found.length > 0 && <p><span className="text-muted">{T("Contains")}:</span> {allergens.found.map((a) => `${ALLERGEN_ICON[a]} ${T(a)}`).join(", ")}</p>}
          {allergens.check.length > 0 && <p><span className="text-muted">{T("Not known, check the label")}:</span> {allergens.check.join(", ")}</p>}
          <p className="text-xs text-muted">{allergens.found.length || allergens.check.length ? T("Read from the text, nine common allergens only: an absence here proves nothing.") : T("Allergens not known: none of the nine this app looks for is named in the text, which proves nothing.")}</p>
        </section>
      )}

      {intro && <Markdown text={intro} card={link} />}
      {ingredientLines(doc).length > 0 && (
        <div className="flex flex-wrap items-center gap-2 text-sm text-muted">
          {T("Quantities")}
          <div className="flex overflow-hidden rounded-full border border-line" role="group" aria-label={T("Quantities")}>
            {FACTORS.map((f) => <button key={f} aria-pressed={k === f} onClick={() => setK(f)} className={`px-3 py-1 ${k === f ? "bg-accent text-bg" : "hover:text-ink"}`}>×{f === 0.5 ? "½" : f}</button>)}
          </div>
          {k !== 1 && <span className="text-xs">{T("Amounts in brackets and in the steps stay as written.")}</span>}
        </div>
      )}
      <div className="grid gap-x-10 gap-y-8 lg:grid-cols-[minmax(240px,340px)_1fr] [&>[data-kind=ingredients]]:lg:col-start-1 [&>*]:lg:col-start-2">
        {doc.sections.map((s, i) => <Part key={i} s={s} k={k} link={link} />)}
      </div>

      {linked.length > 0 && (
        <section data-testid="linked">
          <h2 className="mb-2 font-display text-2xl">{T("Linked recipes")}</h2>
          <ul className="flex flex-wrap gap-2">{linked.map((s) => <li key={s}><Link href={cardHref(s)} className="chip hover:text-ink">{infoOf(cards[s]).title}</Link></li>)}</ul>
        </section>
      )}
      <CookLog card={card} validated={info.status === "validée"} onSave={save} />
      <Versions card={card} onRestore={(md) => save(restoreVersion(card, md, Date.now()))} />
      <Remove slug={card.slug} />
      <AnimatePresence>{cooking && <CookMode title={info.title} steps={steps} lines={ingredientLines(doc).map((l) => scaleFr(l, k))} durations={durationsFr} onClose={() => setCooking(false)} />}</AnimatePresence>
    </article>
  );
}

function Part({ s, k, link }: { s: Section; k: number; link: (slug: string) => { href: string; title: string } | null }) {
  const kind = kindOf(s.title);
  const [ticked, setTicked] = useState<Set<number>>(new Set());
  const H = s.level > 2 ? "h3" : "h2";
  const items = listItems(s.body);
  if (!s.body.trim()) return <H className="font-display text-2xl lg:!col-span-2 lg:!col-start-1">{s.title}</H>;
  // a line that isn't a list item (a table, a remark) must not be lost: then the section is shown as written
  const plainList = items.length > 0 && s.body.split(/\r?\n/).filter((l) => l.trim()).length === items.length;
  return (
    <section data-kind={kind}>
      <H className="mb-2 font-display text-2xl">{s.title}</H>
      {kind === "ingredients" && plainList ? (
        <ul className="space-y-2 text-sm">
          {items.map((l, i) => (
            <li key={i}><label className="flex cursor-pointer items-start gap-2.5">
              <input type="checkbox" className="mt-1 accent-[var(--accent)]" checked={ticked.has(i)} onChange={() => setTicked((t) => { const n = new Set(t); if (!n.delete(i)) n.add(i); return n; })} />
              <span className={ticked.has(i) ? "text-muted line-through" : ""}>{inline(scaleFr(l, k), link)}</span>
            </label></li>
          ))}
        </ul>
      ) : kind === "steps" && plainList ? (
        <ol className="max-w-2xl space-y-4">
          {items.map((l, i) => (
            <li key={i} className="flex gap-3">
              <span className="w-6 shrink-0 font-display text-xl leading-tight text-accent tabular-nums">{i + 1}</span>
              <div className="space-y-1.5">
                <p className="leading-relaxed">{inline(l, link)}</p>
                <div className="flex flex-wrap gap-1.5">{durationsFr(l).slice(0, 4).map((m, j) => <Timer key={j} minutes={m} />)}</div>
              </div>
            </li>
          ))}
        </ol>
      ) : <div className="max-w-2xl"><Markdown text={s.body} card={link} /></div>}
    </section>
  );
}

function CookLog({ card, validated, onSave }: { card: RecipeCard; validated: boolean; onSave: (c: RecipeCard) => void }) {
  const T = useT();
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState("");
  const [good, setGood] = useState(false);
  return (
    <section className="max-w-2xl space-y-3" data-testid="cook-log">
      <h2 className="font-display text-2xl">{T("Each time I cooked it")}</h2>
      {card.cooked.length > 0 && (
        <ul className="space-y-2 text-sm">{card.cooked.map((c) => <li key={c.at} className="flex gap-3"><span className="shrink-0 text-muted">{new Date(c.at).toLocaleDateString(dateLocale())}</span><span className="whitespace-pre-wrap">{c.note ?? T("cooked")}</span></li>)}</ul>
      )}
      {!open ? <button className="btn-ghost px-4 py-2 text-sm" onClick={() => setOpen(true)}>{T("I cooked it")}</button> : (
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); onSave(cookCard(card, { note, good }, Date.now())); setOpen(false); setNote(""); setGood(false); }}>
          <textarea value={note} onChange={(e) => setNote(e.target.value)} rows={3} maxLength={4000} aria-label={T("How did it go, what would you change?")} placeholder={T("How did it go, what would you change?")}
                    className="w-full rounded-lg border border-line bg-panel-2 px-3 py-2 text-sm outline-none focus:border-accent" />
          {!validated && <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={good} onChange={(e) => setGood(e.target.checked)} className="accent-[var(--accent)]" />{T("This is the right version: mark it as validated")}</label>}
          <div className="flex gap-2"><button className="btn px-4 py-1.5 text-sm">{T("Save")}</button><button type="button" className="btn-ghost px-4 py-1.5 text-sm" onClick={() => setOpen(false)}>{T("Cancel")}</button></div>
        </form>
      )}
    </section>
  );
}

function Versions({ card, onRestore }: { card: RecipeCard; onRestore: (md: string) => void }) {
  const T = useT();
  const [open, setOpen] = useState<number | null>(null);
  if (!card.versions.length) return null;
  return (
    <section className="max-w-2xl space-y-2" data-testid="versions">
      <h2 className="font-display text-2xl">{T("Older versions")}</h2>
      <ul className="space-y-2">
        {card.versions.map((v, i) => {
          const d = readDoc(v.md);
          return (
            <li key={`${v.at}-${i}`}>
              <button aria-expanded={open === i} className="text-sm text-muted hover:text-ink" onClick={() => setOpen(open === i ? null : i)}>
                {T("Version {v}, {date}", { v: d ? field(d, "version") : "?", date: new Date(v.at).toLocaleDateString(dateLocale()) })}{v.from === "file" ? ` (${T("from the file")})` : ""} {open === i ? "▴" : "▾"}
              </button>
              {open === i && (
                <div className="card mt-2 space-y-4 p-4">
                  {d?.sections.map((s, j) => <div key={j}><h3 className="font-medium">{s.title}</h3><Markdown text={s.body} /></div>)}
                  <button className="btn-ghost px-3 py-1.5 text-xs" onClick={() => { onRestore(v.md); setOpen(null); }}>{T("Use this version again")}</button>
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function Remove({ slug }: { slug: string }) {
  const T = useT();
  const [sure, setSure] = useState(false);
  return sure ? (
    <div className="flex flex-wrap items-center gap-3 text-sm">
      <p>{T("Remove this card, its versions and cooking notes from the app? Your file isn't touched.")}</p>
      <Link href="/my-recipes/" className="text-nope hover:underline" onClick={() => deleteCard(slug)}>{T("Remove")}</Link>
      <button className="text-muted hover:text-ink" onClick={() => setSure(false)}>{T("Cancel")}</button>
    </div>
  ) : <button className="text-xs text-muted hover:text-nope" onClick={() => setSure(true)}>{T("Remove from the app")}</button>;
}

const FIELDS = [["titre", "Title"], ["categorie", "Category"], ["portions", "Servings"], ["preparation", "Preparation"], ["cuisson", "Cooking"]] as const;

function Editor({ card, doc, onSave, onClose }: { card: RecipeCard; doc: CardDoc; onSave: (c: RecipeCard) => void; onClose: () => void }) {
  const T = useT();
  const [fields, setFields] = useState<Record<string, string>>(() => Object.fromEntries([...FIELDS.map(([f]) => f), "statut"].map((f) => [f, field(doc, f)])));
  const [bodies, setBodies] = useState<Record<number, string>>(() => Object.fromEntries(doc.sections.map((s, i) => [i, s.body.trim()] as const).filter(([i, b]) => b && kindOf(doc.sections[i].title) !== "history")));
  const [note, setNote] = useState("");
  const [big, setBig] = useState(false);
  const v = field(doc, "version");
  // an empty optional field the card doesn't have isn't added to it
  const changed = Object.fromEntries(Object.entries(fields).filter(([f, x]) => x.trim() !== field(doc, f)));
  const box = "w-full rounded-lg border border-line bg-panel-2 px-3 py-2 text-sm outline-none focus:border-accent";
  return (
    <form className="max-w-3xl space-y-6" data-testid="card-editor" onSubmit={(e) => { e.preventDefault(); onSave(editCard(card, { fields: changed, bodies, big, note }, Date.now())); }}>
      <h1 className="font-display text-4xl">{T("Improve this recipe")}</h1>
      <div className="grid gap-4 sm:grid-cols-2">
        {FIELDS.map(([f, l]) => (
          <label key={f} className="space-y-1 text-sm"><span className="text-muted">{T(l)}</span>
            <input value={fields[f]} required={f === "titre"} onChange={(e) => setFields({ ...fields, [f]: e.target.value })} className={box} /></label>
        ))}
        <label className="space-y-1 text-sm"><span className="text-muted">{T("Status")}</span>
          <select value={fields.statut} onChange={(e) => setFields({ ...fields, statut: e.target.value })} className={box}>
            {[...new Set([fields.statut, ...STATUSES])].filter(Boolean).map((s) => <option key={s}>{s}</option>)}
          </select></label>
      </div>
      {doc.sections.map((s, i) => (i in bodies ? (
        <label key={i} className="block space-y-1 text-sm"><span className="text-muted">{s.title}</span>
          <textarea value={bodies[i]} onChange={(e) => setBodies({ ...bodies, [i]: e.target.value })} rows={Math.min(18, bodies[i].split("\n").length + 2)} className={`${box} leading-relaxed`} /></label>
      ) : null))}
      <div className="card space-y-3 p-4">
        <label className="block space-y-1 text-sm"><span className="text-muted">{T("What changes, and why (goes in the history)")}</span>
          <input value={note} required maxLength={300} onChange={(e) => setNote(e.target.value)} className={box} /></label>
        <div className="flex flex-wrap gap-4 text-sm" role="radiogroup" aria-label={T("Version")}>
          {[false, true].map((b) => <label key={String(b)} className="flex items-center gap-2"><input type="radio" name="big" checked={big === b} onChange={() => setBig(b)} className="accent-[var(--accent)]" />
            {T(b ? "Another recipe, really: version {v}" : "A detail: version {v}", { v: nextVersion(v, b) })}</label>)}
        </div>
        <div className="flex gap-2"><button className="btn px-4 py-2 text-sm">{T("Save this version")}</button><button type="button" className="btn-ghost px-4 py-2 text-sm" onClick={onClose}>{T("Cancel")}</button></div>
      </div>
    </form>
  );
}
