import { describe, expect, it } from "vitest";
import { decadeOf, familyCounts, familyOf, garageNames, inRange, kindOf, makerOf, makersIn, SPEC_FILTERS } from "./garage";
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
    expect(inRange(monster, power, "50–100 hp")).toBe(true);
    expect(inRange(monster, power, "150 hp +")).toBe(false);
    expect(inRange(v("Mystery", { family: "moto" }), power, "< 50 hp")).toBe(false);
  });
  it("counts families in display order and lists makers per family", () => {
    expect([...familyCounts([canyon, monster, old]).keys()]).toEqual(["car", "moto", "bike"]);
    expect(makersIn([canyon, monster, old], "moto")).toEqual(["Ducati"]);
    expect(decadeOf(old)).toBe(1980);
  });
});
