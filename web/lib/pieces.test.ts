import { describe, expect, it } from "vitest";
import { countBy, familyTag, fits, isRecent, type PieceType, pieceType, shelfOf, SHELVES, TYPES, typeOf } from "./pieces";
import type { Entity } from "./types";

const piece = (title: string, meta: Record<string, unknown> = {}, tags: string[] = [], date?: string) =>
  ({ key: `brands:${title}`, domain: "brands", title, subtitle: "", tags: ["piece", ...tags], date, item: { meta: { kind: "piece", ...meta } } }) as unknown as Entity;

describe("the type of a piece", () => {
  it.each<[string, string, PieceType]>([
    ["", "Logo zip hoodie black", "sweats"],
    ["", "Cargo pant olive", "trousers"],
    ["", "Gore-Tex shell jacket", "jackets"],
    ["", "XT-6 Advanced", "sneakers"],
    ["BOTTOMS", "Relaxed Denim Jeans", "jeans"], // the name is more precise than a department
    ["BOTTOMS", "Gethsemane", "trousers"],
    ["Haut - Long", "Fold noir", "sweats"],
    ["Pantalon", "Trefle", "trousers"],
    ["", "Fleece Cargo Basketball Short", "shorts"],
    ["", "Short Sleeve Shirt", "shirts"],
    ["", "Shirt Dress in Dry Silk", "skirts"],
    ["", "Down Jacket Moss", "coats"],
    ["", "Leather Triangle Scarf", "accessories"],
    ["", "New Balance 2002R Protection Pack", "sneakers"],
    ["", "Glasses Slip Case", "eyewear"],
    ["カットソー", "Logo", "tshirts"],
    ["", "Écharpe côtelée", "accessories"],
    ["", "Vol", "other"],
  ])("%s / %s -> %s", (kind, name, type) => expect(pieceType(kind, name)).toBe(type));

  it("does not read the brand's name as a type", () => {
    expect(typeOf(piece("Rings By Blake Cotton Tee", { brand: "Rings By Blake", from_shop: true }))).toBe("tshirts");
  });
  it("keeps the type you chose, and falls back on the family the piece was filed under", () => {
    expect(typeOf(piece("Scuffers Monaco", { brand: "Scuffers", type: "knitwear" }, ["tops"]))).toBe("knitwear");
    expect(typeOf(piece("Scuffers Monaco", { brand: "Scuffers" }, ["outerwear"]))).toBe("jackets");
  });
  it("puts every type on a shelf and in a family the taste model knows", () => {
    for (const t of TYPES) {
      expect(SHELVES).toContain(shelfOf(t.id));
      expect(["tops", "outerwear", "pants", "sneakers", "shoes", "bags", "accessories", "eyewear", "fragrance", "other"]).toContain(familyTag(t.id));
    }
    expect(shelfOf("Tops")).toBe("Tops");
    expect(shelfOf("nonsense")).toBeNull();
  });
});

describe("filtering pieces", () => {
  const tee = piece("A Tee", { brand: "A", price: 40, before: 60 });
  const coat = piece("A Coat", { brand: "A", price: 400, sold_out: true });
  const dollars = piece("B Hoodie", { brand: "B", price: 40, currency: "USD" });
  const brand = { ...tee, tags: ["streetwear"] } as Entity;
  const all = [tee, coat, dollars, brand];
  const titles = (f: Parameters<typeof fits>[1], but?: Parameters<typeof fits>[2]) => all.filter((e) => fits(e, f, but)).map((e) => e.title);

  it("by brand, shelf or type, price, sale and stock; a brand's own card is not a piece", () => {
    expect(titles({})).toEqual(["A Tee", "A Coat", "B Hoodie"]);
    expect(titles({ brand: "A", type: "Outerwear" })).toEqual(["A Coat"]);
    expect(titles({ type: "tshirts" })).toEqual(["A Tee"]);
    expect(titles({ price: "< €50" })).toEqual(["A Tee"]); // $40 without a rate is not a price in euros
    expect(titles({ sale: true })).toEqual(["A Tee"]);
    expect(titles({ stock: true })).toEqual(["A Tee", "B Hoodie"]);
  });
  it("counts what each choice would leave", () => {
    const counts = countBy(all.filter((e) => fits(e, { brand: "A", type: "tshirts" }, "type")), typeOf);
    expect([...counts]).toEqual([["tshirts", 1], ["coats", 1]]);
  });
  it("knows what came out lately", () => {
    const now = Date.parse("2026-12-29");
    expect(isRecent(piece("x", {}, [], "2026-12-01"), now)).toBe(true);
    expect(isRecent(piece("x", {}, [], "2026-09-01"), now)).toBe(false);
    expect(isRecent(piece("x"), now)).toBe(false);
  });
});
