"use client";

import dynamic from "next/dynamic";
import Link from "next/link";
import { useMemo, useState } from "react";
import { detailHref } from "@/components/RecCard";
import { askYes } from "@/lib/dialog";
import { useT } from "@/lib/i18n";
import { useDomain, useQueryParam } from "@/lib/hooks";
import { coordOf } from "@/lib/spots";
import { addTip, type Tip, removeTip, updateTip, useStore } from "@/lib/store";
import { kmBetween, TIP_CATEGORIES, tipCat } from "@/lib/tips";
import type { Entity } from "@/lib/types";

const SpotMap = dynamic(() => import("@/components/SpotMap"), { ssr: false, loading: () => <div className="h-96 animate-pulse rounded-2xl bg-panel" /> });

const fold = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

/**
 * My map: the cool finds you keep while travelling or reading (cliff-diving spots, good deals, restaurants, reviews),
 * added by hand or saved from an Agora answer. Filter by category; each destination's page shows the ones around it.
 */
export default function TipsMap() {
  const T = useT();
  const tips = useStore((s) => s.tips ?? []);
  const [cat, setCat] = useQueryParam("cat");
  const [atParam] = useQueryParam("at");
  const [whereParam] = useQueryParam("where");
  const [selected, setSelected] = useState<string | null>(null);
  const [draft, setDraft] = useState<{ lat: number; lon: number; where?: string } | null>(null);
  const [center, setCenter] = useState<[number, number, number] | null>(null);

  // "Add a tip here" from a destination page: /map/?at=lat,lon&where=Name
  const [seenAt, setSeenAt] = useState<string | null>(null);
  if (atParam !== seenAt) {
    setSeenAt(atParam);
    const m = atParam?.match(/^(-?[\d.]+),(-?[\d.]+)$/);
    if (m) {
      setDraft({ lat: +m[1], lon: +m[2], where: whereParam ?? undefined });
      setCenter([+m[1], +m[2], 11]);
    }
  }

  const shown = useMemo(() => (cat ? tips.filter((t) => t.category === cat) : tips), [tips, cat]);
  const counts = useMemo(() => {
    const c: Record<string, number> = {};
    for (const t of tips) c[t.category] = (c[t.category] ?? 0) + 1;
    return c;
  }, [tips]);
  const points = useMemo(() => [
    ...shown.map((t) => ({ id: t.id, lat: t.lat, lon: t.lon, label: `${tipCat(t.category).emoji} ${t.title}`, color: tipCat(t.category).color, badge: t.id === selected ? "★" : undefined })),
    ...(draft ? [{ id: "draft", lat: draft.lat, lon: draft.lon, label: T("New tip here"), color: "#ffffff", badge: "+", faded: true }] : []),
  ], [shown, draft, selected, T]);

  return (
    <div className="space-y-5">
      <header>
        <h1 className="font-display text-4xl md:text-5xl">{T("My map")}</h1>
        <p className="text-sm text-muted">{T("Cool finds you keep: cliff-diving spots, good deals, restaurants, reviews. Click the map or search a destination to add one; Agora answers can be saved here too.")}</p>
      </header>

      <div className="flex flex-wrap gap-1.5" data-testid="tip-filters">
        <button className="chip text-xs" data-on={!cat} aria-pressed={!cat} onClick={() => setCat(null)}>{T("All")} · {tips.length}</button>
        {TIP_CATEGORIES.map(([id, label, emoji]) => (
          <button key={id} className="chip text-xs" data-on={cat === id} aria-pressed={cat === id} onClick={() => setCat(cat === id ? null : id)}>{emoji} {T(label)}{counts[id] ? ` · ${counts[id]}` : ""}</button>
        ))}
      </div>

      <SpotMap points={points} className="h-[22rem] md:h-[30rem]" center={center} onSelect={(id) => id !== "draft" && setSelected(id)}
               onMapClick={(lat, lon) => setDraft({ lat: Math.round(lat * 1e5) / 1e5, lon: Math.round(lon * 1e5) / 1e5 })} />

      <div className="grid gap-4 lg:grid-cols-[1fr_1.2fr]">
        <AddTip draft={draft} setDraft={setDraft} onCenter={setCenter} />
        <section className="space-y-2">
          <h2 className="font-display text-2xl">{cat ? T(tipCat(cat).label) : T("All my tips")} <span className="text-sm text-muted">{shown.length}</span></h2>
          {shown.length === 0 && <p className="card p-4 text-sm text-muted">{T("Nothing here yet.")}</p>}
          <ul className="space-y-2" data-testid="tip-list">
            {[...shown].sort((a, b) => b.updated - a.updated).map((t) => (
              <TipRow key={t.id} t={t} on={t.id === selected} onFocus={() => { setSelected(t.id); setCenter([t.lat, t.lon, 13]); }} />
            ))}
          </ul>
        </section>
      </div>
    </div>
  );
}

function AddTip({ draft, setDraft, onCenter }: { draft: { lat: number; lon: number; where?: string } | null; setDraft: (d: { lat: number; lon: number; where?: string } | null) => void; onCenter: (c: [number, number, number]) => void }) {
  const T = useT();
  const { data: places } = useDomain("places");
  const [title, setTitle] = useState("");
  const [category, setCategory] = useState("food");
  const [note, setNote] = useState("");
  const [url, setUrl] = useState("");
  const [q, setQ] = useState("");
  const matches = useMemo(() => {
    if (!places || q.trim().length < 2) return [];
    const f = fold(q.trim());
    const out: Entity[] = [];
    for (const e of places.entities) {
      if (fold(e.title).includes(f) || fold(e.item?.title ?? "").includes(f)) out.push(e);
      if (out.length > 40) break;
    }
    return out.filter((e) => coordOf(e)).sort((a, b) => b.pop - a.pop).slice(0, 6);
  }, [places, q]);

  function pick(e: Entity) {
    const c = coordOf(e)!;
    setDraft({ lat: c.lat, lon: c.lon, where: e.title });
    onCenter([c.lat, c.lon, e.tags.includes("country") ? 5 : 11]);
    setQ("");
  }
  function save(ev: React.FormEvent) {
    ev.preventDefault();
    if (!draft || !title.trim()) return;
    const u = url.trim();
    addTip({ title: title.trim(), category, note: note.trim() || undefined, url: /^https?:\/\//.test(u) ? u : undefined, lat: draft.lat, lon: draft.lon, where: draft.where, source: "manual" });
    setTitle("");
    setNote("");
    setUrl("");
    setDraft(null);
  }
  const field = "w-full rounded-lg border border-line bg-panel px-3 py-2 text-sm outline-none focus:border-accent";
  return (
    <form className="card space-y-2 p-4" onSubmit={save} data-testid="add-tip">
      <h2 className="font-display text-2xl">{T("Add a tip")}</h2>
      <div className="relative">
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={T("Search a destination to place it…")} className={field} aria-label={T("Search a destination to place it…")} />
        {matches.length > 0 && (
          <ul className="absolute inset-x-0 top-full z-10 mt-1 overflow-hidden rounded-lg border border-line bg-panel shadow-xl">
            {matches.map((e) => <li key={e.key}><button type="button" className="w-full px-3 py-1.5 text-left text-sm hover:bg-panel-2" onClick={() => pick(e)}>{e.title} <span className="text-xs text-muted">{e.subtitle}</span></button></li>)}
          </ul>
        )}
      </div>
      <p className="text-xs text-muted" data-testid="tip-position">
        {draft ? `📍 ${draft.where ?? ""} ${draft.lat.toFixed(4)}, ${draft.lon.toFixed(4)} · ${T("click the map to move it")}` : T("Click the map, or search a destination, to place it.")}
      </p>
      <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder={T("What is it? (Calanque de Sormiou, best tapas bar…)")} className={field} aria-label={T("Title")} required />
      <select value={category} onChange={(e) => setCategory(e.target.value)} className={field} aria-label={T("Category")}>
        {TIP_CATEGORIES.map(([id, label, emoji]) => <option key={id} value={id}>{emoji} {T(label)}</option>)}
      </select>
      <textarea value={note} onChange={(e) => setNote(e.target.value)} placeholder={T("Note: why it's good, price, when to go…")} rows={2} className={field} aria-label={T("Note")} />
      <input value={url} onChange={(e) => setUrl(e.target.value)} placeholder={T("Link (optional)")} className={field} aria-label={T("Link")} inputMode="url" />
      <button className="btn w-full py-2 text-sm" disabled={!draft || !title.trim()}>{T("Save to my map")}</button>
    </form>
  );
}

function TipRow({ t, on, onFocus }: { t: Tip; on: boolean; onFocus: () => void }) {
  const T = useT();
  const { data: places } = useDomain("places");
  const [edit, setEdit] = useState(false);
  const c = tipCat(t.category);
  // the closest destination in the catalogue (within 40 km), for a link to its page
  const near = useMemo(() => {
    if (!places) return null;
    let best: Entity | null = null, bestKm = 40;
    for (const e of places.entities) {
      if (e.tags.includes("country")) continue;
      const p = coordOf(e);
      if (!p || Math.abs(p.lat - t.lat) > 0.5) continue;
      const d = kmBetween(p, t);
      if (d < bestKm) [best, bestKm] = [e, d];
    }
    return best;
  }, [places, t]);
  return (
    <li className={`card space-y-1 p-3 ${on ? "border-accent" : ""}`}>
      <div className="flex items-start gap-2">
        <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full text-base" style={{ background: `${c.color}33` }}>{c.emoji}</span>
        <button className="min-w-0 flex-1 text-left" onClick={onFocus}>
          <p className="truncate text-sm font-medium">{t.title}</p>
          <p className="truncate text-[11px] text-muted">{T(c.label)}{t.where ? ` · ${t.where}` : ""}{t.source === "agora" ? " · Agora" : ""}</p>
        </button>
        <button className="px-1 text-xs text-muted hover:text-ink" onClick={() => setEdit(!edit)} title={T("Edit")}>✎</button>
        <button className="px-1 text-xs text-muted hover:text-nope" onClick={async () => { if (await askYes({ title: T("Remove this tip?"), text: t.title, yes: T("Remove"), danger: true })) removeTip(t.id); }} aria-label={`${T("Remove")}: ${t.title}`}>✕</button>
      </div>
      {edit ? (
        <div className="space-y-1.5">
          <select value={t.category} onChange={(e) => updateTip(t.id, { category: e.target.value })} className="w-full rounded-md border border-line bg-panel px-2 py-1 text-xs" aria-label={T("Category")}>
            {TIP_CATEGORIES.map(([id, label, emoji]) => <option key={id} value={id}>{emoji} {T(label)}</option>)}
          </select>
          <textarea defaultValue={t.note ?? ""} rows={2} onBlur={(e) => updateTip(t.id, { note: e.target.value || undefined })} className="w-full rounded-md border border-line bg-panel px-2 py-1 text-xs" aria-label={T("Note")} />
        </div>
      ) : t.note && <p className="whitespace-pre-line text-xs text-ink/80">{t.note}</p>}
      <div className="flex flex-wrap gap-3 text-xs">
        {t.url && <a href={t.url} target="_blank" rel="noreferrer" className="text-accent">{T("Open link ↗")}</a>}
        {near && <Link href={detailHref(near.key)} className="text-accent">{near.title} →</Link>}
        <a href={`https://www.openstreetmap.org/?mlat=${t.lat}&mlon=${t.lon}#map=16/${t.lat}/${t.lon}`} target="_blank" rel="noreferrer" className="text-muted hover:text-ink">OpenStreetMap ↗</a>
      </div>
    </li>
  );
}
