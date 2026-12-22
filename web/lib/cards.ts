/**
 * Your own recipes, one Markdown card each (YAML-like front matter, then "## Ingrédients", "## Étapes"...). The text
 * itself is what is stored: reading a card never rewrites it, and an edit only touches the lines it changes, so a card
 * exported from here is the same file you imported, plus your changes.
 */
export interface CardVersion { md: string; at: number; from: "app" | "file" }
export interface Cooked { at: number; note?: string }
export interface RecipeCard {
  slug: string; // the file's name without .md; [[slug]] links point to it
  md: string;
  at: number; // last change, whichever side it came from
  src: string; // the file as last imported, to tell your edits in the app from the file's own
  versions: CardVersion[]; // older texts, newest first
  cooked: Cooked[]; // kept apart from the text, so importing the file again never loses them
}
export type Cards = Record<string, RecipeCard>;

export interface Section { heading: string; level: number; title: string; body: string }
export interface CardDoc { front: string[]; intro: string; sections: Section[]; eol: string }

const MAX_VERSIONS = 30;
const MAX_CARD = 200_000;

export const plain = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();

// ------------------------------------------------------------------ text <-> parts
/** Splits a card without losing a character: `writeDoc(readDoc(md)) === md`. Null when it isn't a recipe card. */
export function readDoc(md: string): CardDoc | null {
  const m = /^\ufeff?---[ \t]*(\r?\n)([\s\S]*?)\r?\n---[ \t]*(?=\r?\n|$)/.exec(md);
  if (!m) return null;
  const front = m[2].split(/\r?\n/);
  if (!front.some((l) => /^titre\s*:\s*\S/.test(l))) return null;
  const rest = md.slice(m[0].length);
  const at = [...rest.matchAll(/^(#{2,6})[ \t]+(.*?)[ \t]*\r?$/gm)];
  const sections = at.map((h, i) => {
    const start = h.index + h[0].length;
    return { heading: h[0], level: h[1].length, title: h[2], body: rest.slice(start, at[i + 1]?.index ?? rest.length) };
  });
  return { front, intro: rest.slice(0, at[0]?.index ?? rest.length), sections, eol: m[1] };
}

export function writeDoc(d: CardDoc): string {
  return `---${d.eol}${d.front.join(d.eol)}${d.eol}---${d.intro}${d.sections.map((s) => s.heading + s.body).join("")}`;
}

const unquote = (s: string) => s.trim().replace(/^(["'])([\s\S]*)\1$/, "$2");
export function field(d: CardDoc, key: string): string {
  const l = d.front.find((x) => x.startsWith(`${key}:`));
  return l ? unquote(l.slice(key.length + 1)) : "";
}
export function listField(d: CardDoc, key: string): string[] {
  return field(d, key).replace(/^\[|\]$/g, "").split(",").map(unquote).filter(Boolean);
}
export function withField(d: CardDoc, key: string, value: string): CardDoc {
  const line = `${key}: ${value.replace(/[\r\n]+/g, " ").trim()}`.trimEnd();
  const i = d.front.findIndex((x) => x.startsWith(`${key}:`));
  if (i >= 0 && d.front[i].trimEnd() === line) return d;
  return { ...d, front: i < 0 ? [...d.front, line] : d.front.map((x, k) => (k === i ? line : x)) };
}

// ------------------------------------------------------------------ what a card says
export type SectionKind = "ingredients" | "steps" | "improve" | "history" | "other";
export function kindOf(title: string): SectionKind {
  const t = plain(title);
  return t.startsWith("ingredients") ? "ingredients" : /^(etapes|preparation|sans thermomix)/.test(t) ? "steps"
    : t.startsWith("a ameliorer") ? "improve" : t.startsWith("historique") ? "history" : "other";
}

export const STATUSES = ["à compléter", "à tester", "validée"] as const;
export interface CardInfo {
  slug: string; title: string; category: string; tags: string[]; origin: string; author: string; source: string; servings: string;
  times: [string, string][]; version: string; status: string; share: string; story: string;
}

export function infoOf(c: Pick<RecipeCard, "slug" | "md">): CardInfo {
  const d = readDoc(c.md);
  if (!d) return { slug: c.slug, title: c.slug, category: "", tags: [], origin: "", author: "", source: "", servings: "", times: [], version: "", status: "", share: "", story: "" };
  return {
    slug: c.slug, title: field(d, "titre"), category: field(d, "categorie"), tags: listField(d, "tags"), origin: field(d, "origine"),
    author: field(d, "auteur"), source: field(d, "source"), servings: field(d, "portions"),
    times: ([["preparation", "Preparation"], ["cuisson", "Cooking"], ["repos", "Resting"], ["temps", "Total time"]] as const)
      .map(([k, l]): [string, string] => [l, field(d, k)]).filter(([, v]) => v),
    version: field(d, "version"), status: field(d, "statut"), share: field(d, "partage"),
    story: d.intro.split(/\r?\n/).filter((l) => /^>\s*\S/.test(l)).map((l) => l.replace(/^>\s*/, "")).join(" "),
  };
}

/** Only what is explicitly marked for the family or everyone may leave: a card without the field stays private. */
export const canShare = (c: Pick<RecipeCard, "slug" | "md">) => ["famille", "public"].includes(plain(infoOf(c).share));

/** The bullet lines of every ingredient list (cards with two versions have two). */
export function ingredientLines(d: CardDoc): string[] {
  return d.sections.filter((s) => kindOf(s.title) === "ingredients").flatMap((s) => s.body.split(/\r?\n/))
    .map((l) => /^\s*(?:[-*]|\d+[.)])\s+(.*\S)/.exec(l)?.[1]).filter((l): l is string => !!l);
}
export const stepText = (d: CardDoc) => d.sections.filter((s) => kindOf(s.title) === "steps").map((s) => s.body).join("\n");

/** Slugs a text links to ([[slug]] or [[slug|label]]). */
export const linksIn = (md: string): string[] => [...new Set([...md.matchAll(/\[\[([^\]|#\r\n]+)(?:[|#][^\]\r\n]*)?\]\]/g)].map((m) => m[1].trim()))];
/** Linked from this card, or linking to it. */
export function linkedCards(cards: Cards, slug: string): string[] {
  const out = new Set(linksIn(cards[slug]?.md ?? "").filter((s) => Object.hasOwn(cards, s)));
  for (const c of Object.values(cards)) if (linksIn(c.md).includes(slug)) out.add(c.slug);
  out.delete(slug);
  return [...out];
}

// ------------------------------------------------------------------ importing
export interface CardFile { name: string; text: string }
export interface CardImport { added: string[]; updated: string[]; same: number; both: string[]; ignored: string[] }
export const slugOf = (name: string) => name.replace(/^.*[\\/]/, "").replace(/\.md$/i, "");

const withVersion = (vs: CardVersion[], v: CardVersion) => [v, ...vs.filter((x) => x.md !== v.md)].slice(0, MAX_VERSIONS);

/**
 * Files into cards. An unchanged file does nothing; a changed one replaces the text and keeps the previous one readable.
 * If you had also changed that card in the app, yours stays in place and the file's text is kept among its versions.
 */
export function importCards(cards: Cards, files: CardFile[], now: number): { cards: Cards; report: CardImport } {
  const out: Cards = { ...cards };
  const report: CardImport = { added: [], updated: [], same: 0, both: [], ignored: [] };
  for (const f of files) {
    const slug = slugOf(f.name);
    const doc = f.text.length <= MAX_CARD ? readDoc(f.text) : null;
    if (!doc || !slug || slug === "__proto__") {
      report.ignored.push(f.name);
      continue;
    }
    const cur = Object.hasOwn(out, slug) ? out[slug] : undefined;
    if (!cur) {
      out[slug] = { slug, md: f.text, at: now, src: f.text, versions: [], cooked: [] };
      report.added.push(slug);
    } else if (f.text === cur.src || f.text === cur.md) {
      if (cur.src !== f.text) out[slug] = { ...cur, src: f.text };
      report.same++;
    } else if (cur.md === cur.src) {
      out[slug] = { ...cur, md: f.text, src: f.text, at: now, versions: withVersion(cur.versions, { md: cur.md, at: cur.at, from: "file" }) };
      report.updated.push(slug);
    } else {
      out[slug] = { ...cur, src: f.text, versions: withVersion(cur.versions, { md: f.text, at: now, from: "file" }) };
      report.both.push(slug);
    }
  }
  return { cards: out, report };
}

// ------------------------------------------------------------------ improving
/** "1.0" -> "1.1" for a detail, "2.0" when the recipe really changes. */
export function nextVersion(v: string, big: boolean): string {
  const m = /^(\d+)(?:\.(\d+))?$/.exec(v.trim());
  if (!m) return big ? "2.0" : "1.1";
  return big ? `${+m[1] + 1}.0` : `${m[1]}.${+(m[2] ?? 0) + 1}`;
}

const day = (at: number) => {
  const d = new Date(at);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

/** Adds a line at the end of "## Historique" (created when missing). */
export function withHistory(d: CardDoc, version: string, note: string, at: number): CardDoc {
  const line = `- v${version} — ${day(at)} : ${note.replace(/\s+/g, " ").trim()}`;
  const i = d.sections.findLastIndex((s) => kindOf(s.title) === "history");
  if (i < 0) {
    const text = writeDoc(d);
    const gap = text.endsWith(d.eol) ? d.eol : d.eol + d.eol;
    const last = d.sections.at(-1);
    const added = { heading: "## Historique", level: 2, title: "Historique", body: `${d.eol}${line}${d.eol}` };
    return last
      ? { ...d, sections: [...d.sections.slice(0, -1), { ...last, body: last.body + gap }, added] }
      : { ...d, intro: d.intro + gap, sections: [added] };
  }
  return { ...d, sections: d.sections.map((s, k) => {
    if (k !== i) return s;
    const [, text, tail] = /^([\s\S]*?)(\s*)$/.exec(s.body)!;
    return { ...s, body: `${text}${d.eol}${line}${tail || d.eol}` };
  }) };
}

export interface CardEdit { fields?: Record<string, string>; bodies?: Record<number, string>; big?: boolean; note: string }
/** Applies an edit: the changed lines, a new version number and a line of history. The former text stays readable. */
export function editCard(c: RecipeCard, e: CardEdit, at: number): RecipeCard {
  let d = readDoc(c.md);
  if (!d) return c;
  const eol = d.eol;
  for (const [k, v] of Object.entries(e.fields ?? {})) d = withField(d, k, v);
  d = { ...d, sections: d.sections.map((s, i) => {
    const text = e.bodies?.[i];
    if (text == null) return s;
    const [, lead, , tail] = /^(\s*)([\s\S]*?)(\s*)$/.exec(s.body)!;
    // a line starting with ## would open a new section and swallow what follows
    const safe = text.trim().replace(/\r?\n/g, eol).replace(/^(#{1,6})(?=\s)/gm, "\\$1");
    return safe === s.body.trim() ? s : { ...s, body: `${lead || eol}${safe}${tail || eol}` };
  }) };
  if (writeDoc(d) === c.md) return c;
  const version = nextVersion(field(d, "version"), !!e.big);
  d = withHistory(withField(d, "version", version), version, e.note || "modifiée", at);
  return { ...c, md: writeDoc(d), at, versions: withVersion(c.versions, { md: c.md, at: c.at, from: "app" }) };
}

/** "I cooked it", with what you'd change; `good` marks the recipe as validated. */
export function cookCard(c: RecipeCard, x: { note?: string; good?: boolean }, at: number): RecipeCard {
  const cooked = [{ at, ...(x.note?.trim() ? { note: x.note.trim() } : {}) }, ...c.cooked];
  const d = readDoc(c.md);
  if (!x.good || !d || field(d, "statut") === "validée") return { ...c, cooked, at };
  const md = writeDoc(withHistory(withField(d, "statut", "validée"), field(d, "version") || "1.0", "validée après cuisson.", at));
  return { ...c, md, at, cooked, versions: withVersion(c.versions, { md: c.md, at: c.at, from: "app" }) };
}

/** Puts an older text back in place; the current one joins the older ones. */
export function restoreVersion(c: RecipeCard, md: string, at: number): RecipeCard {
  if (md === c.md || !c.versions.some((v) => v.md === md)) return c;
  return { ...c, md, at, versions: withVersion(c.versions, { md: c.md, at: c.at, from: "app" }).filter((v) => v.md !== md) };
}

// ------------------------------------------------------------------ two devices
/** The later change wins the text; versions and cooking notes from both sides are kept, and so is the text that lost. */
export function mergeCards(a: Cards = {}, b: Cards = {}, gone: (slug: string, at: number) => boolean = () => false): Cards {
  const out: Cards = {};
  for (const slug of new Set([...Object.keys(a), ...Object.keys(b)])) {
    const x = a[slug], y = b[slug];
    const [win, lose] = !y || (x && (x.at > y.at || (x.at === y.at && x.md >= y.md))) ? [x, y] : [y, x];
    if (gone(slug, win.at)) continue;
    if (!lose) {
      out[slug] = win;
      continue;
    }
    const versions = [...win.versions, ...lose.versions, ...(lose.md !== win.md ? [{ md: lose.md, at: lose.at, from: "app" as const }] : [])]
      .sort((p, q) => q.at - p.at || (p.md < q.md ? -1 : 1));
    const seen = new Set([win.md]);
    const notes = new Map([...lose.cooked, ...win.cooked].map((k) => [`${k.at}|${k.note ?? ""}`, k]));
    out[slug] = {
      ...win,
      versions: versions.filter((v) => !seen.has(v.md) && seen.add(v.md)).slice(0, MAX_VERSIONS),
      cooked: [...notes.values()].sort((p, q) => q.at - p.at),
    };
  }
  return out;
}

// ------------------------------------------------------------------ finding
export interface CardFilter { q?: string; category?: string; status?: string; origin?: string }
export function findCards(cards: Cards, f: CardFilter): CardInfo[] {
  const words = plain(f.q ?? "").split(/\s+/).filter(Boolean);
  return Object.values(cards)
    .map((c) => ({ c, i: infoOf(c) }))
    .filter(({ c, i }) => (!f.category || i.category === f.category) && (!f.status || i.status === f.status) && (!f.origin || i.origin === f.origin)
      && (!words.length || (() => { const h = plain(c.md); return words.every((w) => h.includes(w)); })()))
    // a word in the title beats one lost in the steps
    .sort((a, b) => Number(words.some((w) => plain(b.i.title).includes(w))) - Number(words.some((w) => plain(a.i.title).includes(w))) || a.i.title.localeCompare(b.i.title, "fr"))
    .map(({ i }) => i);
}

/** A slug comes from a file name, but it may also come from another device: never let it leave the folder. */
export const fileName = (slug: string) => `${slug.replace(/[\\/:*?"<>|]|\.\.+/g, "-")}.md`;

// ------------------------------------------------------------------ leaving the app
const isoDay = (at: number) => new Date(at).toISOString().slice(0, 10);
const oneLine = (s: string) => s.replace(/\s+/g, " ").trim();

/** Lines for the taste dossier, which is made to be pasted elsewhere: only cards marked for the family or everyone. */
export function cardsForDossier(cards: Cards): string[] {
  const mine = Object.values(cards).filter(canShare).map((c) => ({ c, i: infoOf(c) }));
  if (!mine.length) return [];
  const byCategory = new Map<string, string[]>();
  for (const { i } of mine) byCategory.set(i.category || "Other", [...(byCategory.get(i.category || "Other") ?? []), `${i.title}${i.status === "validée" ? " (validated)" : ""}`]);
  const cooked = mine.flatMap(({ c, i }) => c.cooked.filter((k) => k.note).map((k) => ({ at: k.at, text: `- ${i.title}: ${oneLine(k.note!)}` }))).sort((x, y) => y.at - x.at);
  return ["## My own recipes", "", ...[...byCategory].map(([cat, xs]) => `- ${cat}: ${xs.join("; ")}`),
    ...(cooked.length ? ["", "Notes after cooking them:", ...cooked.slice(0, 20).map((k) => k.text)] : []), ""];
}

/** One note per shareable card for the Obsidian export, [[links]] intact, with the days you cooked it at the end. */
export function cardsForVault(cards: Cards): { file: string; title: string; text: string }[] {
  return Object.values(cards).filter(canShare).map((c) => {
    const log = c.cooked.map((k) => `- ${isoDay(k.at)}${k.note ? ` : ${oneLine(k.note)}` : ""}`);
    return { file: fileName(c.slug), title: infoOf(c).title, text: log.length ? `${c.md.trimEnd()}\n\n## Cuisinée le\n${log.join("\n")}\n` : c.md };
  });
}
