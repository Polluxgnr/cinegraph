"use client";
/**
 * English / French interface. Strings are written in English in the code and looked up in the French
 * dictionary (lib/i18n.fr.ts) when the interface language is French; a missing entry falls back to English, so
 * nothing ever renders blank. "{name}" placeholders are filled from `vars`.
 * Language: Settings → Appearance, else the browser language (fr* → French).
 */
import { FR } from "./i18n.fr";
import { useSyncExternalStore } from "react";
import { getState, useStore } from "./store";

export type Lang = "en" | "fr";

/** Read once: asking the browser again for each of 24,000 titles took longer than parsing them. */
let browser: Lang | undefined;
export function browserLang(): Lang {
  if (typeof window === "undefined") return "en"; // pages are pre-rendered in English (Node has a navigator too: the build machine's language)
  return (browser ??= (navigator.languages?.[0] ?? navigator.language ?? "en").toLowerCase().startsWith("fr") ? "fr" : "en");
}

export function currentLang(): Lang {
  return getState().settings.uiLang ?? browserLang();
}

export function translate(lang: Lang, en: string, vars?: Record<string, string | number>): string {
  let s = lang === "fr" ? FR[en] ?? en : en;
  if (vars) for (const [k, v] of Object.entries(vars)) s = s.replaceAll(`{${k}}`, String(v));
  return s;
}

/** Outside React (engine explanations, exports). */
export const t = (en: string, vars?: Record<string, string | number>) => translate(currentLang(), en, vars);

/** "FR" -> "France", in the interface language; the code itself when nobody knows it. */
const named = (type: "language" | "region", code: string) => {
  try {
    const name = new Intl.DisplayNames([currentLang()], { type }).of(code) ?? code;
    return name.charAt(0).toUpperCase() + name.slice(1);
  } catch {
    return code;
  }
};
export const countryName = (code: string) => named("region", code);
export const languageName = (code: string) => named("language", code);

let countries: Map<string, string> | undefined;
/** A tag, category or country of the catalogue ("mountain", "Japan"), in the interface language. */
export function tagName(tag: string, lang: Lang = currentLang()): string {
  if (lang !== "fr") return tag;
  const known = FR[tag] ?? FR[tag.toLowerCase()];
  if (known) return known;
  if (!countries) {
    countries = new Map();
    const en = new Intl.DisplayNames(["en"], { type: "region" });
    const fr = new Intl.DisplayNames(["fr"], { type: "region" });
    for (let a = 65; a <= 90; a++) for (let b = 65; b <= 90; b++) {
      const code = String.fromCharCode(a, b);
      const name = en.of(code);
      if (name && name !== code) countries.set(name.toLowerCase(), fr.of(code) ?? name);
    }
  }
  return countries.get(tag.toLowerCase()) ?? tag;
}
export const dateLocale = (lang: Lang = currentLang()) => (lang === "fr" ? "fr-FR" : "en-GB");

const noop = () => () => {};
/** False while React hydrates the pre-rendered (English) HTML, true right after. */
function useHydrated(): boolean {
  return useSyncExternalStore(noop, () => true, () => false);
}

/**
 * In components: re-renders when the language changes. The static pages are pre-rendered in English, so the
 * first (hydration) render stays English and the interface language applies on the next one: no mismatch.
 */
export function useT() {
  const chosen = useStore((s) => s.settings.uiLang);
  const hydrated = useHydrated();
  const lang: Lang = hydrated ? (chosen ?? browserLang()) : "en";
  return Object.assign((en: string, vars?: Record<string, string | number>) => translate(lang, en, vars), { lang });
}

/** Synopsis in the interface language (TMDB French synopsis when there is one). */
export function filmOverview(f: { ov?: string; ovf?: string }, lang: Lang = currentLang()): string | undefined {
  return (lang === "fr" && f.ovf) || f.ov || f.ovf;
}

/** An item's description in the interface language (places carry a French one from Wikidata). */
export function itemDescription(meta: Record<string, unknown> | undefined, lang: Lang = currentLang()): string | undefined {
  const fr = meta?.description_fr;
  const d = lang === "fr" && typeof fr === "string" ? fr : meta?.description;
  return typeof d === "string" ? d : undefined;
}
