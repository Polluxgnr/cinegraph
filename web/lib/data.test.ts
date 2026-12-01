import { describe, expect, it } from "vitest";
import { fromColumns, decodeCols } from "./data";

describe("catalogue by column", () => {
  it("rebuilds one object per film and leaves missing fields out", () => {
    const films = fromColumns({ n: 2, cols: { id: [1, 2], t: ["Alien", "Heat"], y: [1979, null], g: [["Horror"], null] } });
    expect(films).toEqual([{ id: 1, t: "Alien", y: 1979, g: ["Horror"] }, { id: 2, t: "Heat" }]);
    expect("y" in films[1]).toBe(false);
  });
});

describe("catalogue core file", () => {
  it("word lists stored as dictionary indexes come back as words", () => {
    const core = { n: 3, cols: { t: ["A", "B", "C"], kw: { d: ["heist", "love", "space"], i: [[0, 2], null, [1]] } } };
    const films = fromColumns(decodeCols(core));
    expect(films[0].kw).toEqual(["heist", "space"]);
    expect(films[1].kw).toBeUndefined();
    expect(films[2]).toMatchObject({ t: "C", kw: ["love"] });
  });
});
