"use client";
/**
 * Events and festivals (Wikidata, CC0), published weekly as places/events.json: recurring ones (Las Fallas,
 * Oktoberfest, carnivals, national and religious celebrations) with their usual months and the next date when
 * Wikidata has it, and dated ones (Olympic Games, world's fairs, Eurovision) past and upcoming.
 */
import { useEffect, useState } from "react";
import { loadExtra } from "./data";
import { currentLang } from "./i18n";
import { kmBetween } from "./tips";
import type { Entity } from "./types";

export interface PlaceEvent {
  id: string;
  name: string;
  fr?: string;
  kind: string; // festival | music | carnival | film | arts | celebration | sport | expo
  pop: number;
  cc?: string[];
  lat?: number;
  lon?: number;
  where?: string;
  months?: number[]; // 0 = January
  img?: string;
  desc?: string;
  desc_fr?: string;
  date?: string; // a dated event (Olympics...)
  end?: string;
  next?: string; // a recurring event's next edition
  nextEnd?: string;
  past?: string[];
}

export const EVENT_KINDS: [string, string, string][] = [
  ["festival", "Festivals", "🎪"],
  ["music", "Music festivals", "🎵"],
  ["carnival", "Carnivals", "🎭"],
  ["celebration", "Celebrations & holidays", "🎆"],
  ["film", "Film festivals", "🎬"],
  ["arts", "Arts festivals", "🎨"],
  ["sport", "Sports events", "🏅"],
  ["expo", "World's fairs", "🌐"],
];
export const kindEmoji = (k: string) => EVENT_KINDS.find((x) => x[0] === k)?.[2] ?? "🎪";

let loading: Promise<PlaceEvent[]> | null = null;
export function loadEvents(): Promise<PlaceEvent[]> {
  loading ??= loadExtra<PlaceEvent>("places", "events");
  return loading;
}

export function useEvents(): PlaceEvent[] | null {
  const [evs, setEvs] = useState<PlaceEvent[] | null>(null);
  useEffect(() => {
    let live = true;
    loadEvents().then((x) => live && setEvs(x));
    return () => {
      live = false;
    };
  }, []);
  return evs;
}

export const eventName = (e: PlaceEvent, lang = currentLang()) => (lang === "fr" && e.fr ? e.fr : e.name);
export const eventDesc = (e: PlaceEvent, lang = currentLang()) => (lang === "fr" && e.desc_fr ? e.desc_fr : e.desc);

/** "upcoming" when its date (or next edition) is ahead, "past" when it's a dated event that's over, else "recurring". */
export function eventTiming(e: PlaceEvent, today = new Date().toISOString().slice(0, 10)): "upcoming" | "past" | "recurring" {
  if (e.date) return (e.end ?? e.date) >= today ? "upcoming" : "past";
  if (e.next && (e.nextEnd ?? e.next) >= today) return "upcoming";
  return "recurring";
}

/** When it happens next, if known: the dated event or the next edition. */
export const eventDate = (e: PlaceEvent): string | undefined => e.date ?? e.next;

/** Events at a destination: within 50 km of a city or spot; anywhere in the country for a country. */
export function eventsFor(place: Entity, at: { lat: number; lon: number } | null, all: PlaceEvent[]): PlaceEvent[] {
  const cc = typeof place.item?.meta?.cc === "string" ? (place.item.meta.cc as string) : undefined;
  const isCountry = place.tags.includes("country");
  return all.filter((e) => {
    if (isCountry) return !!cc && !!e.cc?.includes(cc);
    if (at && e.lat != null && e.lon != null) return kmBetween(at, { lat: e.lat, lon: e.lon }) <= 50;
    return false;
  });
}

export const monthName = (m: number, lang = currentLang()) => new Date(2024, m, 1).toLocaleDateString(lang === "fr" ? "fr-FR" : "en-GB", { month: "long" });
export const fmtDate = (d: string, lang = currentLang()) =>
  new Date(`${d}T12:00`).toLocaleDateString(lang === "fr" ? "fr-FR" : "en-GB", { day: "numeric", month: "short", year: "numeric" });
