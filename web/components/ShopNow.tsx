"use client";

import { useEffect, useState } from "react";
import EntityImage from "@/components/EntityImage";
import PieceTypeSelect from "@/components/PieceType";
import { fmtPrice } from "@/lib/format";
import { useT } from "@/lib/i18n";
import { familyTag, type PieceType, pieceType, TYPES } from "@/lib/pieces";
import { sameProduct, shopNow, type ShopPiece } from "@/lib/shopify";
import { addCustom, recordFeedback, useStore } from "@/lib/store";

const SEARCHABLE = TYPES.filter((t) => t.search);
type Shown = { of: string; pieces: ShopPiece[]; next: string | null; failed?: boolean };

/** What the brand's shop sells right now, read live while you look at it. A shop that isn't on Shopify shows nothing. */
export default function ShopNow({ brand, host, onKnown }: { brand: string; host: string; onKnown: (known: boolean) => void }) {
  const T = useT();
  const [type, setType] = useState<PieceType | null>(null);
  const [round, setRound] = useState(0); // "Try again"
  const [known, setKnown] = useState(false);
  const [shown, setShown] = useState<Shown | null>(null);
  const [more, setMore] = useState<"idle" | "busy" | "failed">("idle");
  const word = SEARCHABLE.find((t) => t.id === type)?.search ?? "";
  const of = `${host}|${word}|${round}`;

  useEffect(() => {
    let live = true;
    shopNow(host, word).then((p) => {
      if (!live) return;
      const here = p.known && (p.pieces.length > 0 || word !== "");
      setKnown(here);
      onKnown(here);
      setMore("idle");
      setShown({ of, pieces: p.pieces, next: p.next });
    }, () => { if (live) setShown({ of, pieces: [], next: null, failed: true }); });
    return () => { live = false; };
  }, [host, word, of, onKnown]);

  const now = shown?.of === of ? shown : null;
  if (!known) return null; // not on Shopify, or no answer yet: the page is complete without it

  async function next() {
    if (!now?.next) return;
    setMore("busy");
    try {
      const p = await shopNow(host, word, now.next);
      setShown((s) => (s?.of === of ? { of, pieces: [...s.pieces, ...p.pieces.filter((x) => !s.pieces.some((y) => y.id === x.id))], next: p.next } : s));
      setMore("idle");
    } catch {
      setMore("failed");
    }
  }

  return (
    <section data-testid="shop-now" aria-busy={!now}>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-display text-2xl">{T("In the shop now")}</h2>
        <div className="flex items-center gap-2 text-sm">
          <button className="chip" data-on={!type} aria-pressed={!type} onClick={() => setType(null)}>{T("Everything")}</button>
          <PieceTypeSelect value={type} onChange={setType} types={SEARCHABLE} />
        </div>
      </div>
      {!now ? (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5" aria-hidden>
          {Array.from({ length: 5 }, (_, k) => <div key={k} className="card aspect-[3/4] animate-pulse motion-reduce:animate-none" />)}
        </div>
      ) : now.failed ? (
        <p className="text-sm text-muted">{T("The shop's list doesn't answer.")}{" "}<button className="text-accent hover:underline" onClick={() => setRound((n) => n + 1)}>{T("Try again")}</button></p>
      ) : now.pieces.length ? (
        <>
          <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
            {now.pieces.map((p) => <li key={p.id}><Piece p={p} brand={brand} type={type} /></li>)}
          </ul>
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs text-muted">
            <span>{T("A selection by Shopify, with the shop's own prices.")}</span>
            {now.next && <button className="btn-ghost px-3 py-1.5 text-sm" disabled={more === "busy"} onClick={next}>{T(more === "failed" ? "Try again" : "Show more")}</button>}
          </div>
        </>
      ) : <p className="text-sm text-muted">{T("Nothing of this kind in the shop right now.")}</p>}
    </section>
  );
}

function Piece({ p, brand, type }: { p: ShopPiece; brand: string; type: PieceType | null }) {
  const T = useT();
  const listed = useStore((s) => s.custom.some((c) => c.domain === "brands" && sameProduct(c.url, p.url)));
  const name = p.title.toLowerCase().startsWith(`${brand.toLowerCase()} `) ? p.title.slice(brand.length + 1) : p.title;

  /** Only what you'd write down yourself: the name, its kind and the link. The price and the photo stay with the shop. */
  function save() {
    const read = pieceType(name, ""), kind = read === "other" ? type ?? read : read;
    const [id] = addCustom([{
      domain: "brands", title: `${brand} ${name}`, subtitle: `${familyTag(kind)} · ${brand}`, url: p.url,
      tags: ["piece", familyTag(kind), brand.toLowerCase()], meta: { kind: "piece", brand, category: familyTag(kind), type: kind }, source: "link",
    }]);
    recordFeedback({ key: id, domain: "brands", action: "want", source: "link" });
  }

  return (
    <div className="card flex h-full flex-col overflow-hidden">
      <a href={p.url} target="_blank" rel="noreferrer" className="flex-1 hover:text-accent">
        <EntityImage e={{ title: name, subtitle: brand, image: p.image }} aspect="1/1" />
        <span className="block p-2">
          <span className="line-clamp-2 text-sm leading-snug">{name} <span aria-hidden>↗</span></span>
          {p.price && <span className="text-xs text-muted">{fmtPrice(p.price, false, p.currency)}{p.before && <s className="ml-1.5 opacity-70">{fmtPrice(p.before, false, p.currency)}</s>}</span>}
        </span>
      </a>
      <button className="btn-ghost m-2 mt-0 px-3 py-1.5 text-xs" disabled={listed} aria-label={`${T(listed ? "✓ On my list" : "+ List")} : ${name}`} onClick={save}>{T(listed ? "✓ On my list" : "+ List")}</button>
    </div>
  );
}
