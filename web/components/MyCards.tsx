"use client";

import Link from "next/link";
import { findCards } from "@/lib/cards";
import { cardHref } from "@/lib/cardsIo";
import { useT } from "@/lib/i18n";
import { useLoaded, useStore } from "@/lib/store";

/** Your own recipes inside the Recipes space: the ones matching a search, or the way in from its Home. */
export default function MyCards({ q }: { q?: string }) {
  const T = useT();
  const loaded = useLoaded();
  const cards = useStore((s) => s.cards ?? {});
  if (!loaded) return null;
  const all = findCards(cards, { q });
  if (q && !all.length) return null;
  const last = q ? all : [...all].sort((a, b) => cards[b.slug].at - cards[a.slug].at || a.title.localeCompare(b.title, "fr"));
  return (
    <section data-testid="my-cards">
      <div className="mb-3 flex items-baseline justify-between gap-3">
        <h2 className="font-display text-2xl md:text-3xl">{T("My recipes")}</h2>
        {all.length > 0 && <Link href="/my-recipes/" className="shrink-0 text-sm text-accent">{T("See all →")}</Link>}
      </div>
      {all.length ? (
        <ul className="grid gap-x-8 sm:grid-cols-2 lg:grid-cols-3">
          {last.slice(0, 9).map((i) => <li key={i.slug}><Link href={cardHref(i.slug)} className="flex justify-between gap-3 border-b border-line/60 py-2 text-sm hover:text-accent"><span>{i.title}</span>{i.status === "validée" && <span className="text-like">✓</span>}</Link></li>)}
        </ul>
      ) : <p className="text-sm text-muted">{T("Family recipes, friends' recipes, yours:")}{" "}<Link href="/my-recipes/" className="text-accent hover:underline">{T("bring in your cards")}</Link></p>}
    </section>
  );
}
