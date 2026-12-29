import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Rec } from "./engine/recommend";
import { forgetPicks, keepPicks, lastPicks, sameLead } from "./lastPicks";
import { emptyState, replaceState } from "./store";
import { tasteKey } from "./taste";
import type { Entity } from "./types";

const rec = (id: number): Rec => ({ entity: { key: `films:${id}`, domain: "films", title: `T${id}`, film: { t: `T${id}` } } as unknown as Entity, p: 0.8, stars: 4, why: "because", explore: false, scored: { x: new Float32Array(4) } as Rec["scored"] });

beforeEach(() => {
  const kept = new Map<string, string>();
  vi.stubGlobal("localStorage", { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k) });
  replaceState(emptyState());
});

describe("the last picks, shown while the catalogue loads", () => {
  it("come back without the engine's working, and without what you answered since", () => {
    keepPicks([rec(1), rec(2)], 0.5, "fr");
    replaceState({ ...emptyState(), feedback: { "films:1": { key: "films:1", domain: "films", action: "liked", at: 1, source: "card" } } });
    const last = lastPicks("fr")!;
    expect(last.cal).toBe(0.5);
    expect(last.recs.map((r) => r.entity.key)).toEqual(["films:2"]);
    expect("scored" in last.recs[0]).toBe(false);
  });
  it("are not used in another language, once erased, or when unreadable", () => {
    keepPicks([rec(1)], 1, "fr");
    expect(lastPicks("en")).toBeNull();
    forgetPicks();
    expect(lastPicks("fr")).toBeNull();
    localStorage.setItem("cinegraph:picks", "{oops");
    expect(lastPicks("fr")).toBeNull();
  });
  it("keep the opening pick in place while it is still among the best", () => {
    const now = [rec(1), rec(2), rec(3)];
    expect(sameLead(now, rec(3)).map((r) => r.entity.key)).toEqual(["films:3", "films:1", "films:2"]);
    expect(sameLead(now, rec(9))).toBe(now);
    expect(sameLead(now)).toBe(now);
  });
});

describe("what counts as a change of taste", () => {
  it("an answer does, a space opened or a note doesn't", () => {
    const s = emptyState();
    const before = tasteKey(s);
    expect(tasteKey({ ...s, notes: { "films:1": { text: "x", at: 9, domain: "films" } }, updatedAt: 99 })).toBe(before);
    expect(tasteKey({ ...s, feedback: { "films:1": { key: "films:1", domain: "films", action: "liked", at: 5, source: "card" } } })).not.toBe(before);
    expect(tasteKey({ ...s, settings: { ...s.settings, platforms: ["Netflix"] } })).not.toBe(before);
  });
});
