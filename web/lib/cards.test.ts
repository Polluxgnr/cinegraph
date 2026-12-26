import { describe, expect, it } from "vitest";
import { emptyState } from "./store";
import { merge } from "./merge";
import {
  canShare, cardsForDossier, cardsForVault, fileName, type Cards, cookCard, editCard, findCards, importCards, infoOf, ingredientLines, kindOf, linkedCards, mergeCards, nextVersion, readDoc, restoreVersion, writeDoc,
} from "./cards";
import { allergensFr, durationsFr, scaleFr } from "./recipeFr";

/** Made-up recipes: none of the family's cards may ever be used here. */
const SOUPE = `---
titre: Soupe de la lune
categorie: Entrées & apéritif
tags: [soupe, "test, virgule"]
origine: famille
portions: ≈ 4
preparation: 20 min
cuisson: 1 h 15
version: 1.0
statut: à tester
partage: famille
---

# Soupe de la lune

> Inventée pour les tests.

## Ingrédients
- 2 ou 3 carottes
- Base : 45 g de beurre, 35 g de farine, ½ l de lait

## Étapes
1. Éplucher.
2. Cuire 20 à 25 min. Servir avec [[tarte-imaginaire]].

## Historique
- v1.0 — 2026-01-02 : première version.
`;
const TARTE = SOUPE.replaceAll("Soupe de la lune", "Tarte imaginaire").replace("partage: famille", "partage: privé").replace(" Servir avec [[tarte-imaginaire]].", "");
const NOON = new Date(2026, 5, 15, 12).getTime();
const one = (md = SOUPE): Cards => importCards({}, [{ name: "soupe.md", text: md }], NOON).cards;

describe("reading a card", () => {
  it.each([
    ["as written", SOUPE], ["Windows line ends", SOUPE.replaceAll("\n", "\r\n")], ["no final newline", SOUPE.trimEnd()],
    ["a BOM", `\ufeff${SOUPE}`], ["two versions with sub-headings", `${SOUPE}\n## Version B\n\n### Ingrédients\n- 1 œuf\n\n### Étapes\n1. Battre.\n`],
  ])("gives back the very same text: %s", (_, md) => {
    expect(writeDoc(readDoc(md)!)).toBe(md.replace(/^\ufeff/, ""));
  });
  it("refuses what isn't a card", () => {
    for (const md of ["", "# Just a title", "---\nfoo: bar\n---\n", "---\ntitre:\n---\n", "---\ntitre: never closed"]) expect(readDoc(md)).toBeNull();
  });
  it("reads fields, quoted tags and every ingredient list", () => {
    const i = infoOf(one().soupe);
    expect(i).toMatchObject({ title: "Soupe de la lune", servings: "≈ 4", status: "à tester", story: "Inventée pour les tests.", times: [["Preparation", "20 min"], ["Cooking", "1 h 15"]] });
    expect(ingredientLines(readDoc(`${SOUPE}\n### Ingrédients\n* 1 œuf\n`)!)).toHaveLength(3);
    expect([kindOf("Étapes (Thermomix)"), kindOf("À améliorer"), kindOf("Notes de famille")]).toEqual(["steps", "improve", "other"]);
  });
});

describe("importing again", () => {
  it("does nothing for an unchanged file", () => {
    const { cards, report } = importCards(one(), [{ name: "fiches/soupe.md", text: SOUPE }], NOON + 1);
    expect(report).toMatchObject({ added: [], updated: [], same: 1, both: [] });
    expect(Object.keys(cards)).toEqual(["soupe"]);
    expect(cards.soupe.at).toBe(NOON);
  });
  it("takes the file's changes and keeps the cooking notes and the former text", () => {
    const cards = { soupe: cookCard(one().soupe, { note: "plus de sel" }, NOON + 1) };
    const { cards: next, report } = importCards(cards, [{ name: "soupe.md", text: SOUPE.replace("≈ 4", "6") }], NOON + 2);
    expect(report.updated).toEqual(["soupe"]);
    expect(infoOf(next.soupe).servings).toBe("6");
    expect(next.soupe.cooked[0].note).toBe("plus de sel");
    expect(next.soupe.versions.map((v) => v.md)).toEqual([SOUPE]);
  });
  it("never overwrites what you changed in the app", () => {
    const edited = editCard(one().soupe, { fields: { portions: "8" }, note: "pour les grandes tablées" }, NOON + 1);
    const file = SOUPE.replace("20 min", "30 min");
    const { cards, report } = importCards({ soupe: edited }, [{ name: "soupe.md", text: file }], NOON + 2);
    expect(report.both).toEqual(["soupe"]);
    expect(cards.soupe.md).toBe(edited.md);
    expect(cards.soupe.versions[0]).toMatchObject({ md: file, from: "file" });
    // the same file again is not news
    expect(importCards(cards, [{ name: "soupe.md", text: file }], NOON + 3).report).toMatchObject({ same: 1, both: [] });
  });
  it("an exported card imported back is recognised", () => {
    const edited = editCard(one().soupe, { fields: { portions: "8" }, note: "x" }, NOON + 1);
    const { cards, report } = importCards({ soupe: edited }, [{ name: "soupe.md", text: edited.md }], NOON + 2);
    expect(report.same).toBe(1);
    expect(cards.soupe.src).toBe(edited.md);
  });
  it("says which files it left out", () => {
    const { report } = importCards({}, [{ name: "INDEX.md", text: "# Index" }, { name: "__proto__.md", text: SOUPE }], NOON);
    expect(report.ignored).toEqual(["INDEX.md", "__proto__.md"]);
  });
});

describe("improving a recipe", () => {
  it("numbers versions", () => {
    expect([nextVersion("1.0", false), nextVersion("1.9", false), nextVersion("0.5", true), nextVersion("2", false), nextVersion("??", false)]).toEqual(["1.1", "1.10", "1.0", "2.1", "1.1"]);
  });
  it("changes only what was edited, bumps the version and writes the history", () => {
    const c = editCard(one().soupe, { bodies: { 0: "- 4 carottes" }, note: "moins de beurre" }, NOON);
    expect(c.md).toBe(SOUPE.replace(/- 2 ou 3 carottes\n.*de lait/, "- 4 carottes").replace("version: 1.0", "version: 1.1")
      .replace("première version.", "première version.\n- v1.1 — 2026-06-15 : moins de beurre"));
    expect(c.versions[0].md).toBe(SOUPE);
  });
  it("leaves an untouched card alone", () => {
    const c = one().soupe;
    expect(editCard(c, { fields: { portions: "≈ 4" }, bodies: { 1: "1. Éplucher.\n2. Cuire 20 à 25 min. Servir avec [[tarte-imaginaire]]." }, note: "x" }, NOON)).toBe(c);
  });
  it("text typed by hand can't break the card's structure", () => {
    const c = editCard(one().soupe, { fields: { titre: "A\n---\nB" }, bodies: { 0: "## Étapes\n- piège" }, note: "a\nb" }, NOON);
    const d = readDoc(c.md)!;
    expect(d.sections.map((s) => s.title)).toEqual(["Ingrédients", "Étapes", "Historique"]);
    expect(infoOf(c).title).toBe("A --- B");
  });
  it("creates the history when a card has none", () => {
    const c = editCard(one(SOUPE.slice(0, SOUPE.indexOf("## Historique")).trimEnd()).soupe, { fields: { portions: "2" }, note: "n" }, NOON);
    expect(c.md.endsWith("\n\n## Historique\n- v1.1 — 2026-06-15 : n\n")).toBe(true);
  });
  it("cooking it can validate it, once", () => {
    const c = cookCard(one().soupe, { note: " bien ", good: true }, NOON);
    expect(infoOf(c).status).toBe("validée");
    expect(infoOf(c).version).toBe("1.0");
    expect(c.md).toContain("validée après cuisson.");
    const again = cookCard(c, { good: true }, NOON + 1);
    expect(again.md).toBe(c.md);
    expect(again.cooked).toHaveLength(2);
  });
  it("an older version can come back without losing the current one", () => {
    const c = editCard(one().soupe, { fields: { portions: "8" }, note: "x" }, NOON + 1);
    const back = restoreVersion(c, SOUPE, NOON + 2);
    expect(back.md).toBe(SOUPE);
    expect(back.versions.map((v) => v.md)).toEqual([c.md]);
    expect(restoreVersion(c, "unknown", NOON)).toBe(c);
  });
});

describe("two devices", () => {
  const base = one().soupe;
  const phone = editCard(base, { fields: { portions: "8" }, note: "tel" }, NOON + 10);
  const laptop = cookCard(editCard(base, { fields: { portions: "2" }, note: "pc" }, NOON + 5), { note: "salé" }, NOON + 6);
  it("keeps the latest text, and the other one among the versions, whichever way it merges", () => {
    const m = mergeCards({ soupe: phone }, { soupe: laptop }).soupe;
    expect(m.md).toBe(phone.md);
    expect(m.versions.map((v) => v.md).sort()).toEqual([laptop.md, SOUPE].sort());
    expect(m.cooked.map((c) => c.note)).toEqual(["salé"]);
    expect(mergeCards({ soupe: laptop }, { soupe: phone })).toEqual({ soupe: m });
    expect(mergeCards({ soupe: m }, { soupe: laptop })).toEqual({ soupe: m }); // and again changes nothing
  });
  it("a card deleted since stays deleted, one side alone is kept", () => {
    expect(mergeCards({ soupe: base }, {}, (_, at) => at < NOON + 1)).toEqual({});
    expect(mergeCards(undefined, { soupe: base })).toEqual({ soupe: base });
  });
});

describe("the list", () => {
  const cards = importCards({}, [{ name: "soupe.md", text: SOUPE }, { name: "tarte-imaginaire.md", text: TARTE }], NOON).cards;
  it("searches without accents, title first, and filters", () => {
    expect(findCards(cards, { q: "EPLUCHER lune" }).map((i) => i.slug)).toEqual(["soupe"]);
    expect(findCards(cards, { q: "tarte" }).map((i) => i.slug)).toEqual(["tarte-imaginaire", "soupe"]);
    expect(findCards(cards, { status: "validée" })).toEqual([]);
  });
  it("links go both ways", () => {
    expect(linkedCards(cards, "soupe")).toEqual(["tarte-imaginaire"]);
    expect(linkedCards(cards, "tarte-imaginaire")).toEqual(["soupe"]);
  });
  it("only cards marked for the family or the public may be shared", () => {
    expect([canShare(cards.soupe), canShare(cards["tarte-imaginaire"]), canShare({ slug: "x", md: SOUPE.replace("partage: famille\n", "") }), canShare({ slug: "x", md: "" })]).toEqual([true, false, false, false]);
  });
});

describe("what leaves the app", () => {
  const cards = importCards({}, [{ name: "soupe.md", text: SOUPE }, { name: "tarte-imaginaire.md", text: TARTE }], NOON).cards;
  cards["tarte-imaginaire"] = cookCard(cards["tarte-imaginaire"], { note: "note privée" }, NOON);
  cards.soupe = cookCard(cards.soupe, { note: "encore\nmeilleure" }, NOON);
  it("never holds a private card, its title or its notes", () => {
    const dossier = cardsForDossier(cards).join("\n");
    expect(dossier).toContain("Soupe de la lune: encore meilleure");
    expect(dossier).not.toMatch(/Tarte|privée/);
    const vault = cardsForVault(cards);
    expect(vault.map((v) => v.file)).toEqual(["soupe.md"]);
    expect(vault[0].text).toContain("## Cuisinée le\n- 2026-06-15 : encore meilleure");
    expect(cardsForDossier({})).toEqual([]);
  });
  it("a file name can't climb out of its folder", () => {
    expect(fileName("../../evil")).not.toMatch(/\.\.|\//);
    expect(fileName("tarte-aux-poires")).toBe("tarte-aux-poires.md");
  });
  it("sync carries cards both ways, and their removal", () => {
    const a = { ...emptyState(), cards: { soupe: cards.soupe } };
    const b = { ...emptyState(), cards: { "tarte-imaginaire": cards["tarte-imaginaire"] } };
    expect(Object.keys(merge(a, b).cards!).sort()).toEqual(["soupe", "tarte-imaginaire"]);
    expect(merge(a, { ...emptyState(), deleted: { "card:soupe": NOON + 9 } }).cards).toEqual({});
    expect(merge(emptyState(), emptyState()).cards).toBeUndefined();
  });
});

describe("French durations", () => {
  it.each<[string, number[]]>([
    ["Cuire 1 h 30", [90]], ["1h30 au four", [90]], ["20 à 25 min", [25]], ["1 h 30 à 2 h", [120]], ["8-10 minutes", [10]], ["≈ 45 min en tout", [45]],
    ["2 heures puis 30 secondes", [120, 0.5]], ["7 min à 270 °C puis 30 min à 180 °C", [7, 30]], ["1,5 h", [90]], ["40 min à 1 h", [60]], ["1 h à 1 h 15 à 180 °C", [75]],
    ["500 g de farine, 2 hachis, 3 minces", []], ["", []],
  ])("%s", (s, out) => expect(durationsFr(s)).toEqual(out));
});

describe("French quantities, doubled", () => {
  it.each([
    ["2 ou 3 carottes", "4 ou 6 carottes"], ["½ l de lait", "1 l de lait"], ["8-10 olives", "16-20 olives"], ["≈ 330 g de lune", "≈ 660 g de lune"],
    ["Base : 40 g de beurre, 17,5 cl d'eau ; 1 œuf", "Base : 80 g de beurre, 35 cl d'eau ; 2 œuf"], ["750 g de farine", "1,5 kg de farine"],
    ["3 à 4 cs de crème", "6 à 8 cs de crème"], ["6 navets violets + 1 rose (+ 1 rose en décor)", "12 navets violets + 2 rose (+ 1 rose en décor)"],
    ["1½ verre d'eau", "3 verre d'eau"], ["une gousse d'ail", "2 gousse d'ail"], ["jus d'½ citron", "jus d'1 citron"],
    ["1 verre ½ de lait", "3 verre de lait"], ["¼ l de lait", "½ l de lait"], ["jus et zeste d'1 pomelo", "jus et zeste d'2 pomelo"],
    ["un peu de sel", "un peu de sel"], ["sel, poivre", "sel, poivre"], ["beurre (125 g)", "beurre (125 g)"], ["", ""],
  ])("%s", (a, b) => expect(scaleFr(a, 2)).toBe(b));
  it("halves with kitchen fractions, and x1 never touches the text", () => {
    expect(scaleFr("3 œufs", 0.5)).toBe("1½ œufs");
    expect(scaleFr("25 g de beurre", 0.5)).toBe("12,5 g de beurre");
    expect(scaleFr("1500 g  de X", 1)).toBe("1500 g  de X");
  });
});

describe("French allergens", () => {
  const found = (...l: string[]) => allergensFr(l).found;
  it("finds them, with or without accents and capitals", () => {
    expect(found("200 g de Farine", "3 ŒUFS", "33 cl de crème fraîche")).toEqual(["gluten", "dairy", "eggs"]);
    expect(found("Croûte : 7 œufs, chapelure ; 15 g de beurre")).toEqual(["gluten", "dairy", "eggs"]);
    expect(found("100 g d’amandes en poudre", "1 cs de zaatar", "gambas", "2 filets d'anchois", "sauce soja", "beurre de cacahuète")).toEqual(["gluten", "nuts", "peanuts", "fish", "shellfish", "sesame", "soy"]);
  });
  it("isn't fooled by look-alikes", () => {
    expect(found("farine de riz", "70 cl de lait de coco", "noix de muscade", "1 kg de pommes de terre", "noix de coco")).toEqual([]);
    expect(found("noix de Saint-Jacques")).toEqual(["shellfish"]);
    expect(found("lait de coco et beurre")).toEqual(["dairy"]);
    expect(found("lait d'amande")).toEqual(["nuts"]);
  });
  it("a preparation isn't an ingredient, a label isn't a product", () => {
    expect(allergensFr(["Sauce : 2 tomates, égouttées", "1 poulet, sans la peau", "70 g de sucre glace"])).toEqual({ found: [], check: [] });
  });
  it("reads the steps too", () => {
    expect(allergensFr(["500 g de bœuf"], "Mettre la farine en pluie.").found).toEqual(["gluten"]);
    expect(allergensFr(["500 g de bœuf"], "Presser dans le moule rond.")).toEqual({ found: [], check: [] });
    expect(allergensFr(["500 g de bœuf"], "Beurrer six moules.")).toEqual({ found: [], check: ["moules"] });
    expect(allergensFr(["1 kg de moules"], "Ouvrir les moules.")).toEqual({ found: ["shellfish"], check: [] });
  });
  it("says what it can't tell instead of keeping quiet", () => {
    expect(allergensFr(["1 cube de bouillon", "2 cs de garum", "200 g de chocolat noir", "3 tomates, sel"]).check).toEqual(["cube de bouillon", "garum", "chocolat noir"]);
    expect(allergensFr(["3 tomates", "1 pincée de sel"])).toEqual({ found: [], check: [] });
  });
});
