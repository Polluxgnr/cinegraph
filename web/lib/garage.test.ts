import { describe, expect, it } from "vitest";
import { decadeOf, familyCounts, familyOf, garageNames, kindCounts, kindOf, mainKind, makerOf, makersIn, orderBy, ORDERS, SPEC_FILTERS, topOf } from "./garage";
import type { Entity } from "./types";

const v = (title: string, meta: Record<string, unknown>, date?: string): Entity =>
  ({ key: `cars:${title}`, domain: "cars", title, subtitle: "", tags: [], pop: 0, date, item: { meta } }) as unknown as Entity;

describe("garage", () => {
  const monster = v("Ducati Monster", { family: "moto", kind: "model", maker: "Ducati", hp: 99, kg: 185, aliases: ["Il Mostro"] }, "1993-01-01");
  const canyon = v("Canyon Bicycles", { family: "bike", kind: "maker" });
  const old = v("Ferrari F40", { maker: "Ferrari, Pininfarina" }, "1987-01-01"); // exported before families existed

  it("files items exported before families under cars", () => {
    expect(familyOf(old)).toBe("car");
    expect(kindOf(old)).toBe("model");
    expect(familyOf(monster)).toBe("moto");
  });
  it("finds a model by its nickname and a maker by itself", () => {
    expect(garageNames(monster)).toContain("Il Mostro");
    expect(makerOf(canyon)).toBe("Canyon Bicycles");
    expect(makerOf(old)).toBe("Ferrari");
    expect(makerOf(v("Maserati Shamal", { maker: "Fiat, Maserati" }))).toBe("Maserati");
  });
  it("puts specs in the family's ranges, never an unknown one", () => {
    const power = SPEC_FILTERS.moto.find((f) => f.key === "hp")!;
    expect(power.keeps(monster, "50–100 hp")).toBe(true);
    expect(power.keeps(monster, "150 hp +")).toBe(false);
    expect(power.keeps(v("Mystery", { family: "moto" }), "< 50 hp")).toBe(false);
  });
  it("counts families in display order and lists makers per family", () => {
    expect([...familyCounts([canyon, monster, old]).keys()]).toEqual(["car", "moto", "bike"]);
    expect(makersIn([canyon, monster, old], "moto")).toEqual(["Ducati"]);
    expect(decadeOf(old)).toBe(1980);
  });
  it("puts a model with several versions in every range it crosses", () => {
    const power = SPEC_FILTERS.car.find((f) => f.key === "hp")!;
    const golf = v("Volkswagen Golf Mk8", { hp: 320, hp_min: 90 });
    expect(["< 300 hp", "300–500 hp", "500–700 hp"].map((o) => power.keeps(golf, o))).toEqual([true, true, false]);
  });
  it("sorts bikes by what they are for, from their type or their Wikidata tags", () => {
    const type = SPEC_FILTERS.bike[0];
    const cargo = v("Cube Cargo", { family: "bike", type: "Electric cargo bike" });
    expect(type.options.filter((o) => type.keeps(cargo, o))).toEqual(["Cargo & folding", "Electric"]);
    expect(type.keeps(v("Giant TCR", { family: "bike", type: "Road bike" }), "Road")).toBe(true);
  });
  it("opens a family on its models, and keeps warships apart from boats", () => {
    const laser = [1, 2, 3, 4].map((i) => v(`Laser ${i}`, { family: "boat", kind: "model" }));
    const iowa = v("Iowa-class battleship", { family: "boat", kind: "ship" });
    const counts = kindCounts([...laser, iowa, old], "boat");
    expect([...counts]).toEqual([["model", 4], ["ship", 1]]);
    expect(mainKind(counts)).toBe("model");
    expect(mainKind(kindCounts([iowa], "boat"))).toBeNull();
  });
  it("ranks the best of a family, unknown figures left out", () => {
    const s = (title: string, m: object) => v(title, { family: "escooter", ...m });
    const all = [s("A", { range: 40, price: 400, kg: 15 }), s("B", { range: 70, price: 500, kg: 20 }), s("C", { range: 90 }), s("D", {})];
    expect(topOf(all, orderBy("range")!, 2).map((x) => x.e.title)).toEqual(["C", "B"]);
    expect(topOf(all, orderBy("kg")!, 9).map((x) => x.e.title)).toEqual(["A", "B"]);
    expect(topOf(all, orderBy("range-price")!, 9).map((x) => [x.e.title, Math.round(x.v)])).toEqual([["B", 14], ["A", 10]]);
    expect(Object.values(ORDERS).flat().every((o) => orderBy(o.id))).toBe(true);
  });
});
