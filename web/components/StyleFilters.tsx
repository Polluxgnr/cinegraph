"use client";

import Link from "next/link";
import { useMemo } from "react";
import EntityImage from "@/components/EntityImage";
import { detailHref } from "@/components/RecCard";
import type { DomainData } from "@/lib/data";
import { fmtNum } from "@/lib/format";
import { useQueryParam } from "@/lib/hooks";
import { useT } from "@/lib/i18n";
import { brandOf, countBy, fits, inPrice, isPiece, type PieceFilter, PRICES, shelfOf, SHELVES, TYPES, typeOf } from "@/lib/pieces";

const OPTIONS = [["sale", "On sale"], ["fresh", "New in"], ["stock", "In stock"]] as const;

/** The Style filters live in the address (?b=brand&t=type&p=price&o=sale,stock), so a page can link to any of them. */
export function useStyleFilter() {
  const [view, setView] = useQueryParam("w");
  const [brand, setBrand] = useQueryParam("b");
  const [type, setType] = useQueryParam("t");
  const [price, setPrice] = useQueryParam("p");
  const [opts, setOpts] = useQueryParam("o");
  const f = useMemo<PieceFilter>(() => {
    const on = (opts ?? "").split(",");
    return { brand, type, price, sale: on.includes("sale"), fresh: on.includes("fresh"), stock: on.includes("stock") };
  }, [brand, type, price, opts]);
  const toggle = (o: (typeof OPTIONS)[number][0]) => setOpts(OPTIONS.map(([k]) => k).filter((k) => (k === o ? !f[k] : f[k])).join(",") || null);
  const reset = () => { setBrand(null); setType(null); setPrice(null); setOpts(null); };
  return { brands: view === "brands", setBrands: (on: boolean) => setView(on ? "brands" : null), f, setBrand, setType, setPrice, toggle, reset };
}
export type StyleFilter = ReturnType<typeof useStyleFilter>;

/** Pieces or brands; then for pieces the brand, the shelf and its types, the price. Every choice says how many pieces it leaves. */
export default function StyleFilters({ d, s, words }: { d: DomainData; s: StyleFilter; words: string[] }) {
  const T = useT();
  const { f } = s;
  const n = useMemo(() => {
    const pieces = d.entities.filter(isPiece);
    const byType = countBy(pieces.filter((e) => fits(e, f, "type")), typeOf);
    const priced = pieces.filter((e) => fits(e, f, "price"));
    return {
      pieces: pieces.length, labels: d.entities.length - pieces.length, byType,
      byShelf: new Map(SHELVES.map((x) => [x, TYPES.reduce((sum, t) => sum + (t.shelf === x ? byType.get(t.id) ?? 0 : 0), 0)])),
      byBrand: [...countBy(pieces.filter((e) => fits(e, f, "brand")), brandOf)].sort((a, b) => a[0].localeCompare(b[0])),
      byPrice: PRICES.map(([p]) => [p, priced.filter((e) => inPrice(e, p)).length] as const),
    };
  }, [d, f]);
  const label = useMemo(() => new Map(d.entities.filter((e) => !isPiece(e)).map((e) => [e.title, e])), [d]);
  const stocked = useMemo(() => new Set(d.entities.filter(isPiece).map(brandOf)), [d]);
  const named = words.length ? n.byBrand.filter(([b]) => { const name = b.toLowerCase(); return words.every((w) => name.includes(w)); }).slice(0, 6) : [];
  const elsewhere = words.length ? [...label.values()].filter((e) => { const name = e.title.toLowerCase(); return !stocked.has(e.title) && words.every((w) => name.includes(w)); }).slice(0, 6 - named.length) : [];
  const shelf = shelfOf(f.type ?? null);
  const chosen = f.brand ? label.get(f.brand) : undefined;
  const any = f.brand || f.type || f.price || f.sale || f.fresh || f.stock;
  const count = (x: number) => <span className="text-[11px] tabular-nums opacity-70">{fmtNum(x)}</span>;

  return (
    <div className="space-y-3" data-testid="style-filters">
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex rounded-full border border-line bg-panel p-0.5 text-sm" role="radiogroup" aria-label={T("Show")}>
          {([[false, "Pieces", n.pieces], [true, "Brands", n.labels]] as const).map(([v, l, x]) => (
            <button key={l} role="radio" aria-checked={s.brands === v} onClick={() => s.setBrands(v)}
                    className={`rounded-full px-3 py-1 transition ${s.brands === v ? "bg-accent text-bg" : "text-muted hover:text-ink"}`}>{T(l)} {count(x)}</button>
          ))}
        </div>
        {!s.brands && any && <button className="text-xs text-muted underline-offset-2 hover:text-ink hover:underline" onClick={s.reset}>{T("Reset")}</button>}
      </div>

      {!s.brands && (
        <>
          <div className="grid grid-cols-2 gap-1.5 sm:flex sm:flex-wrap">
            <select value={f.brand ?? ""} onChange={(e) => s.setBrand(e.target.value || null)} className="chip min-w-0 bg-transparent sm:max-w-56" aria-label={T("Brand")} data-testid="piece-brand">
              <option value="">{T("Every brand")}</option>
              {f.brand && !n.byBrand.some(([b]) => b === f.brand) && <option value={f.brand}>{f.brand} (0)</option>}
              {n.byBrand.map(([b, x]) => <option key={b} value={b}>{b} ({x})</option>)}
            </select>
            <select value={f.price ?? ""} onChange={(e) => s.setPrice(e.target.value || null)} className="chip min-w-0 bg-transparent" aria-label={T("Price")} data-testid="piece-price">
              <option value="">{T("Any price")}</option>
              {n.byPrice.map(([p, x]) => <option key={p} value={p}>{T(p)} ({x})</option>)}
            </select>
            <div className="col-span-2 flex flex-wrap gap-1.5">
              {OPTIONS.map(([k, l]) => <button key={k} className="chip" data-on={!!f[k]} aria-pressed={!!f[k]} onClick={() => s.toggle(k)}>{T(l)}</button>)}
            </div>
          </div>

          <div className="space-y-1.5" data-testid="piece-types">
            <div className="no-scrollbar -mx-4 flex gap-1.5 overflow-x-auto px-4" aria-label={T("Kind of piece")}>
              <button className="chip shrink-0" data-on={!f.type} aria-pressed={!f.type} onClick={() => s.setType(null)}>{T("Everything")}</button>
              {SHELVES.filter((x) => n.byShelf.get(x) || x === shelf).map((x) => (
                <button key={x} className="chip shrink-0" data-on={shelf === x} aria-pressed={shelf === x} onClick={() => s.setType(shelf === x ? null : x)}>{T(x)} {count(n.byShelf.get(x) ?? 0)}</button>
              ))}
            </div>
            {shelf && (
              <div className="no-scrollbar -mx-4 flex gap-1.5 overflow-x-auto px-4">
                {TYPES.filter((t) => t.shelf === shelf && (n.byType.get(t.id) || t.id === f.type)).map((t) => (
                  <button key={t.id} className="chip shrink-0 text-xs" data-on={f.type === t.id} aria-pressed={f.type === t.id} onClick={() => s.setType(f.type === t.id ? shelf : t.id)}>{T(t.label)} {count(n.byType.get(t.id) ?? 0)}</button>
                ))}
              </div>
            )}
          </div>

          {named.length + elsewhere.length > 0 && !f.brand && (
            <p className="flex flex-wrap items-center gap-1.5 text-sm" data-testid="brands-named">
              {named.map(([b, x]) => <button key={b} className="chip" onClick={() => s.setBrand(b)}>{T("Only {b}", { b })} {count(x)}</button>)}
              {elsewhere.map((e) => <Link key={e.key} className="chip" href={detailHref(e.key)}>{T("See the brand {b}", { b: e.title })}</Link>)}
            </p>
          )}

          {chosen && (
            <div className="flex items-center gap-3" data-testid="chosen-brand">
              <Link href={detailHref(chosen.key)} className="h-14 w-14 shrink-0 overflow-hidden rounded-lg bg-panel-2"><EntityImage e={chosen} aspect="1/1" bare /></Link>
              <div className="min-w-0 flex-1">
                <Link href={detailHref(chosen.key)} className="block truncate font-display text-2xl hover:text-accent">{chosen.title}</Link>
                <p className="truncate text-xs text-muted">{chosen.subtitle}</p>
              </div>
              {chosen.item?.url && !/wikidata\.org/.test(chosen.item.url) && <a href={chosen.item.url} target="_blank" rel="noreferrer" className="btn-ghost shrink-0 px-3 py-1.5 text-sm">{/instagram\.com/.test(chosen.item.url) ? "Instagram" : T("Shop")} ↗</a>}
            </div>
          )}
        </>
      )}
    </div>
  );
}
