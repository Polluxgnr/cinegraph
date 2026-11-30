"use client";
/** Your map of cool finds (Destinations → Map), synced with the rest of a profile's memory. */
import { getState, type Tip, update } from "./store";
import type { Entity } from "./types";

/** Categories, in the order the filter shows them: [id, label, emoji, colour]. */
export const TIP_CATEGORIES: [string, string, string, string][] = [
  ["food", "Restaurant & food", "🍽️", "#fb7185"],
  ["swim", "Swim & cliff diving", "🤿", "#22d3ee"],
  ["view", "View & nature", "🏞️", "#4ade80"],
  ["deal", "Good deal", "💸", "#fbbf24"],
  ["night", "Bar & night out", "🍸", "#c084fc"],
  ["sleep", "Place to stay", "🛏️", "#60a5fa"],
  ["review", "Review & warning", "⚠️", "#f97316"],
  ["other", "Other find", "📍", "#a1a1aa"],
];
export const TIP_CAT = Object.fromEntries(TIP_CATEGORIES.map(([id, label, emoji, color]) => [id, { label, emoji, color }])) as Record<string, { label: string; emoji: string; color: string }>;
export const tipCat = (id: string) => TIP_CAT[id] ?? TIP_CAT.other;

/** A category guessed from words (an Agora answer, a pasted title), so a saved place lands in the right filter. */
export function guessCategory(text: string): string {
  const t = text.toLowerCase();
  if (/cliff|jump|plong|swim|baignade|calanque|snorkel|dive|beach|plage|crique|cove/.test(t)) return "swim";
  if (/restaurant|eat|food|manger|cuisine|pizza|café|cafe|bistro|bakery|boulanger|market|marché|tapas|street food/.test(t)) return "food";
  if (/\bbar\b|club|cocktail|pub|night|soirée|rooftop/.test(t)) return "night";
  if (/hotel|hôtel|hostel|auberge|camping|airbnb|stay|dormir/.test(t)) return "sleep";
  if (/cheap|deal|free|gratuit|bon plan|discount|pas cher|budget/.test(t)) return "deal";
  if (/view|vue|hike|rando|trail|sentier|lake|lac|waterfall|cascade|park|parc|mountain|montagne|sunset/.test(t)) return "view";
  if (/avoid|scam|arnaque|trap|piège|warning|closed|fermé/.test(t)) return "review";
  return "other";
}

export function addTip(t: Omit<Tip, "id" | "created" | "updated">): string {
  const id = crypto.randomUUID().slice(0, 8);
  const now = Date.now();
  update((s) => {
    s.tips = [...(s.tips ?? []), { ...t, id, created: now, updated: now }];
  });
  return id;
}

export function updateTip(id: string, patch: Partial<Omit<Tip, "id" | "created">>) {
  update((s) => {
    s.tips = (s.tips ?? []).map((t) => (t.id === id ? { ...t, ...patch, updated: Date.now() } : t));
  });
}

export function removeTip(id: string) {
  update((s) => {
    s.tips = (s.tips ?? []).filter((t) => t.id !== id);
    s.deleted[`tip:${id}`] = Date.now();
  });
}

/** Is this spot already on the map (same name, within ~300 m)? */
export function hasTip(title: string, lat: number, lon: number): boolean {
  return (getState().tips ?? []).some((t) => t.title.toLowerCase() === title.toLowerCase() && Math.abs(t.lat - lat) < 0.003 && Math.abs(t.lon - lon) < 0.003);
}

export function kmBetween(a: { lat: number; lon: number }, b: { lat: number; lon: number }): number {
  const R = 6371, r = Math.PI / 180;
  const x = Math.sin(((b.lat - a.lat) * r) / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(((b.lon - a.lon) * r) / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(x));
}

/** Tips around a destination: within 40 km of a city or a spot, within the country's reach for a country. */
export function tipsNear(e: Entity, tips: Tip[], at: { lat: number; lon: number } | null): Tip[] {
  if (!at) return [];
  const radius = e.tags.includes("country") ? 900 : e.tags.includes("city") ? 40 : 60;
  return tips.filter((t) => kmBetween(at, t) <= radius);
}
