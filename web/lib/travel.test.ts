import { describe, expect, it } from "vitest";
import { eventsFor, eventTiming, type PlaceEvent } from "./events";
import { emptyState } from "./store";
import { merge } from "./merge";
import { guessCategory, tipsNear } from "./tips";
import { airport, dayCost, flightEstimate, flightLinks, nearestAirport } from "./travel";
import type { Entity } from "./types";

const place = (tags: string[], meta: Record<string, unknown>): Entity => ({ key: "places:Q1", domain: "places", title: "X", subtitle: "", pop: 1, tags, item: { id: "places:Q1", title: "X", meta } as Entity["item"] });

describe("flights", () => {
  it("estimates a fare band that grows with distance, none next door", () => {
    const cdg = airport("CDG");
    const bcn = flightEstimate(cdg, { lat: 41.39, lon: 2.17 })!;
    const bkk = flightEstimate(cdg, { lat: 13.75, lon: 100.5 })!;
    expect(bcn.km).toBeGreaterThan(800);
    expect(bcn.km).toBeLessThan(900);
    expect(bcn.low).toBeLessThan(bcn.high);
    expect(bkk.low).toBeGreaterThan(bcn.high);
    expect(flightEstimate(cdg, { lat: 48.86, lon: 2.35 })).toBeNull();
  });
  it("prefills searches with both airports when the destination has one nearby", () => {
    const to = nearestAirport({ lat: 41.39, lon: 2.17 });
    expect(to?.code).toBe("BCN");
    const links = flightLinks(airport("CDG"), { name: "Barcelona", airport: to }, "fr");
    expect(links.map((l) => l.name)).toEqual(["Google Flights", "Skyscanner", "Kayak"]);
    expect(links[1].url).toContain("/cdg/bcn/");
    expect(links[2].url).toBe("https://www.kayak.fr/flights/CDG-BCN");
    expect(nearestAirport({ lat: -75, lon: 0 })).toBeNull();
    expect(airport("nope").code).toBe("CDG");
  });
  it("reads the day cost only when the pipeline stored it", () => {
    expect(dayCost(place(["city"], { day: [50, 110, 240] }))).toEqual([50, 110, 240]);
    expect(dayCost(place(["city"], {}))).toBeNull();
  });
});

describe("tips and events", () => {
  it("guesses a category from words", () => {
    expect(guessCategory("Best cliff diving near Marseille")).toBe("swim");
    expect(guessCategory("Où manger des tapas")).toBe("food");
    expect(guessCategory("Hidden rooftop bar")).toBe("night");
  });
  it("keeps tips near a city", () => {
    const t = (lat: number, lon: number) => ({ id: `${lat}`, title: "t", category: "food", lat, lon, created: 0, updated: 0 });
    const near = tipsNear(place(["city"], {}), [t(41.4, 2.2), t(39.47, -0.37)], { lat: 41.39, lon: 2.17 });
    expect(near.map((x) => x.lat)).toEqual([41.4]);
  });
  it("matches events by distance for a city and by country code for a country", () => {
    const evs: PlaceEvent[] = [
      { id: "a", name: "Near", kind: "festival", pop: 1, lat: 41.4, lon: 2.2, cc: ["ES"] },
      { id: "b", name: "Far", kind: "festival", pop: 1, lat: 39.47, lon: -0.37, cc: ["ES"] },
    ];
    expect(eventsFor(place(["city"], {}), { lat: 41.39, lon: 2.17 }, evs).map((e) => e.id)).toEqual(["a"]);
    expect(eventsFor(place(["country"], { cc: "ES" }), null, evs)).toHaveLength(2);
  });
  it("splits past, upcoming and recurring", () => {
    const today = "2026-11-26";
    expect(eventTiming({ id: "", name: "", kind: "sport", pop: 0, date: "2024-07-26" }, today)).toBe("past");
    expect(eventTiming({ id: "", name: "", kind: "sport", pop: 0, date: "2028-07-14" }, today)).toBe("upcoming");
    expect(eventTiming({ id: "", name: "", kind: "festival", pop: 0, next: "2027-03-15" }, today)).toBe("upcoming");
    expect(eventTiming({ id: "", name: "", kind: "festival", pop: 0, months: [9] }, today)).toBe("recurring");
  });
  it("syncs tips across devices, deletions included", () => {
    const tip = (id: string, updated: number) => ({ id, title: id, category: "food", lat: 0, lon: 0, created: 1, updated });
    const a = { ...emptyState(), tips: [tip("x", 5), tip("y", 1)], deleted: { "tip:z": 10 } };
    const b = { ...emptyState(), tips: [tip("x", 9), tip("z", 3)] };
    const m = merge(a, b);
    expect(m.tips.map((t) => [t.id, t.updated]).sort()).toEqual([["x", 9], ["y", 1]]);
  });
});
