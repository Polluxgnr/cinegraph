"use client";

import { useT } from "@/lib/i18n";

import Link from "next/link";
import { useMemo, useState } from "react";
import EntityImage from "@/components/EntityImage";
import PieceTypeSelect from "@/components/PieceType";
import PieceFromLink from "@/components/PieceFromLink";
import ShopNow from "@/components/ShopNow";
import { detailHref } from "@/components/RecCard";
import type { DomainData } from "@/lib/data";
import { addCustom, recordFeedback } from "@/lib/store";
import { fmtNum, priceOf } from "@/lib/format";
import { familyTag, isPiece, type PieceType, TYPES, typeLabel, typeOf } from "@/lib/pieces";
import type { Entity } from "@/lib/types";

const SEARCHABLE = TYPES.filter((t) => t.search);
const ROW = 12; // pieces of a type shown here; the rest is one click away in the search

/**
 * A brand, piece by piece: what's in the catalogue and what you added, grouped by type, plus a way to
 * browse every type on the brand's own site and second hand. Works from a brand page and a piece page.
 */
export default function BrandPieces({ d, e }: { d: DomainData; e: Entity }) {
  const T = useT();
  const meta = e.item?.meta ?? {};
  const brand = meta.kind === "piece" && typeof meta.brand === "string" ? meta.brand : e.title;
  const brandEntity = d.entities.find((x) => x.title === brand && x.item?.meta?.kind !== "piece") ?? e;
  const host = (() => {
    try {
      return new URL(brandEntity.item?.url ?? "").host;
    } catch {
      return "";
    }
  })();
  const pieces = useMemo(() => d.entities.filter((x) => isPiece(x) && (x.item?.meta?.brand === brand || x.tags.includes(brand.toLowerCase()))), [d, brand]);
  const groups = useMemo(() => {
    const g = new Map<PieceType, Entity[]>();
    for (const p of pieces) { const t = typeOf(p); if (!g.has(t)) g.set(t, []); g.get(t)!.push(p); }
    return TYPES.filter((t) => g.has(t.id)).map((t) => [t.id, g.get(t.id)!] as const);
  }, [pieces]);
  const live = meta.kind !== "piece" && host !== "" && !/(^|\.)(instagram|wikidata)\.(com|org)$/.test(host);
  const [inShop, setInShop] = useState(false);
  const [look, setLook] = useState<PieceType>("jackets");
  const word = TYPES.find((t) => t.id === look)!.search;
  const q = (s: string) => encodeURIComponent(s);
  const all = `/discover/?d=brands&b=${q(brand)}`;

  return (
    <div className="space-y-8">
      {live && <ShopNow key={host} brand={brand} host={host} onKnown={setInShop} />}

      {(groups.length > 0 || !inShop) && <section>
        <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="font-display text-2xl">{brand}{T(", piece by piece")}</h2>
          {pieces.length > ROW && <Link href={all} className="text-sm text-accent hover:underline">{T("Filter its {n} pieces", { n: fmtNum(pieces.length) })}</Link>}
        </div>
        {groups.length ? (
          <div className="space-y-5">
            {groups.map(([cat, list]) => (
              <div key={cat}>
                <Link href={`${all}&t=${cat}`} className="mb-2 inline-block text-sm text-muted hover:text-ink">{T(typeLabel(cat))} <span className="tabular-nums">{list.length}</span></Link>
                <div className="no-scrollbar -mx-4 flex gap-3 overflow-x-auto px-4 pb-1">
                  {[...list.filter((p) => p.key === e.key), ...list.filter((p) => p.key !== e.key)].slice(0, ROW).map((p) => (
                    <Link key={p.key} href={detailHref(p.key)} className={`card w-40 shrink-0 overflow-hidden ${p.key === e.key ? "border-accent" : ""}`}>
                      <EntityImage e={p} aspect="4/3" />
                      <div className="p-2">
                        <p className="line-clamp-2 text-sm leading-snug">{p.title.replace(`${brand} `, "")}</p>
                        <p className="text-xs text-muted">{priceOf(p.item?.meta)}</p>
                      </div>
                    </Link>
                  ))}
                </div>
              </div>
            ))}
          </div>
        ) : (
          <p className="text-sm text-muted">{T("No pieces saved for")}{" "}{brand} {T("yet. Browse below and add the ones you want to keep in mind.")}</p>
        )}
      </section>}

      <section>
        <h2 className="mb-3 font-display text-2xl">{T("Browse")}{" "}{brand} {T("by category")}</h2>
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <PieceTypeSelect value={look} onChange={setLook} types={SEARCHABLE} />
          {host && !host.includes("instagram.com") && <a className="chip" target="_blank" rel="noreferrer" href={`https://www.google.com/search?q=${q(`site:${host} ${word}`)}`}>{T("On their site ↗")}</a>}
          <a className="chip" target="_blank" rel="noreferrer" href={`https://www.vinted.fr/catalog?search_text=${q(`${brand} ${word}`)}`}>{T("Vinted ↗")}</a>
          <a className="chip" target="_blank" rel="noreferrer" href={`https://www.grailed.com/shop?query=${q(`${brand} ${word}`)}`}>{T("Grailed ↗")}</a>
        </div>
      </section>

      <PieceFromLink d={d} brand={brand} />
      <AddPiece brand={brand} />
    </div>
  );
}

function AddPiece({ brand }: { brand: string }) {
  const T = useT();
  const [name, setName] = useState("");
  const [cat, setCat] = useState<PieceType>("jackets");
  const [price, setPrice] = useState("");
  const [url, setUrl] = useState("");
  const [done, setDone] = useState<string | null>(null);
  return (
    <section className="card space-y-3 p-4">
      <h2 className="font-display text-xl">{T("No link? Add a")}{" "}{brand} {T("piece by hand")}</h2>
      <form className="grid gap-2 sm:grid-cols-[1fr_auto_7rem]" onSubmit={(ev) => {
        ev.preventDefault();
        if (!name.trim()) return;
        const [id] = addCustom([{
          domain: "brands", title: `${brand} ${name.trim()}`, subtitle: `${familyTag(cat)} · ${brand}`, url: url.trim() || undefined,
          tags: ["piece", familyTag(cat), brand.toLowerCase()], meta: { kind: "piece", brand, category: familyTag(cat), type: cat, ...(Number(price) > 0 ? { price: Number(price) } : {}) }, source: "manual",
        }]);
        recordFeedback({ key: id, domain: "brands", action: "want", source: "manual" });
        setDone(T("{t} saved to your list", { t: `${brand} ${name.trim()}` }));
        setName(""); setPrice(""); setUrl("");
      }}>
        <input value={name} onChange={(ev) => setName(ev.target.value)} placeholder={T("e.g. Goggle jacket in navy")} className="rounded-lg border border-line bg-panel px-3 py-2 text-sm outline-none focus:border-accent" />
        <PieceTypeSelect value={cat} onChange={setCat} />
        <input value={price} onChange={(ev) => setPrice(ev.target.value.replace(/[^\d]/g, ""))} inputMode="numeric" placeholder={T("€ price")} className="rounded-lg border border-line bg-panel px-3 py-2 text-sm outline-none focus:border-accent" />
        <input value={url} onChange={(ev) => setUrl(ev.target.value)} placeholder={T("Link to the product (optional)")} className="rounded-lg border border-line bg-panel px-3 py-2 text-sm outline-none focus:border-accent sm:col-span-2" />
        <button className="btn text-sm">{T("Add")}</button>
      </form>
      {done && <p className="text-xs text-like">✓ {done}</p>}
    </section>
  );
}
