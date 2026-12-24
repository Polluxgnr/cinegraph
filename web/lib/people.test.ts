import { describe, expect, it } from "vitest";
import type { FilmData } from "./data";
import { byJob, foldName, mainRole, personHref, searchPeople, suggestedPeople, typos } from "./people";
import type { Feedback } from "./store";

const people = ["Alfonso Cuarón", "Denis Villeneuve", "Bong Joon Ho", "Guillermo del Toro", "Christopher Nolan", "Nolan North", "Steven Spielberg", "Sayaka Senbongi", "Jonathan Nolan", "Spike Lee", "Brendan Gleeson", "Lily Collins"];
const id = (n: string) => people.indexOf(n);
const film = (vc: number, more: object) => ({ k: "movie", t: "T", vc, ...more });
const d = {
  name: "films",
  people,
  films: [
    film(30000, { dir: [id("Christopher Nolan")], wri: [id("Jonathan Nolan"), id("Christopher Nolan")] }),
    film(20000, { dir: [id("Christopher Nolan")], cast: [id("Brendan Gleeson")] }),
    film(9000, { dir: [id("Alfonso Cuarón")] }),
    film(9000, { dir: [id("Denis Villeneuve")] }),
    film(9000, { dir: [id("Bong Joon Ho")] }),
    film(9000, { dir: [id("Guillermo del Toro")] }),
    film(9000, { dir: [id("Steven Spielberg")] }),
    film(3000, { dir: [id("Spike Lee")] }),
    ...Array.from({ length: 6 }, () => film(40, { cast: [id("Sayaka Senbongi"), id("Nolan North"), id("Brendan Gleeson"), id("Lily Collins")] })),
  ],
  entities: Array.from({ length: 14 }, (_, i) => ({ key: `films:${i}` })),
} as unknown as FilmData;
const names = (q: string) => searchPeople(d, q).map((i) => people[i]);

describe("finding someone from what you remember of their name", () => {
  it.each([
    ["cuaron", "Alfonso Cuarón"],
    ["alfonso", "Alfonso Cuarón"],
    ["CUARÓN", "Alfonso Cuarón"],
    ["vilneuve", "Denis Villeneuve"],
    ["villenueve denis", "Denis Villeneuve"],
    ["bong", "Bong Joon Ho"],
    ["joon-ho", "Bong Joon Ho"],
    ["bong joonho", "Bong Joon Ho"],
    ["deltoro", "Guillermo del Toro"],
    ["steve spielberg", "Steven Spielberg"],
    ["peter spielberg", "Steven Spielberg"],
    ["lee", "Spike Lee"],
  ])("%s finds %s first", (q, name) => {
    expect(names(q)[0]).toBe(name);
  });

  it("puts who made well-known films before who shares the name", () => {
    expect(names("nolan")).toEqual(["Christopher Nolan", "Jonathan Nolan", "Nolan North"]);
  });

  it("finds nobody rather than anybody", () => {
    expect(names("zzzz")).toEqual([]);
    expect(names("a")).toEqual([]);
    expect(names("  ")).toEqual([]);
    expect(names("collants noirs")).toEqual([]); // a film title, two letters away from Collins
  });
});

describe("helpers", () => {
  it("folds accents and punctuation", () => {
    expect(foldName("  Jean-Pierre  Jeunet ")).toBe("jean pierre jeunet");
    expect(foldName("Mads Brügger Ørsted")).toBe("mads brugger orsted");
  });

  it("counts typos, a swap being one", () => {
    expect([typos("nolan", "nolan", 2), typos("nolna", "nolan", 2), typos("nola", "nolan", 2), typos("nolan", "tarantino", 2)]).toEqual([0, 1, 1, 3]);
  });

  it("names what someone mostly does", () => {
    expect(mainRole([{ roles: ["Actor"] }, { roles: ["Actor"] }, { roles: ["Director", "Writer"] }])).toBe("Director");
    expect(mainRole([{ roles: ["Writer"] }, { roles: ["Writer"] }, { roles: ["Actor"] }])).toBe("Writer");
    expect(mainRole([{ roles: ["Director", "Writer"] }, { roles: ["Writer"] }, { roles: ["Writer"] }])).toBe("Writer");
  });

  it("links to people the catalogue's list doesn't hold", () => {
    expect(personHref(3, "Bong Joon Ho", { from: "films:1", tm: 9, img: "/x.jpg" })).toBe("/person/?n=Bong+Joon+Ho&p=3&f=films%3A1");
    expect(personHref(undefined, "Ann", { tm: 9, img: "/x.jpg" })).toBe("/person/?n=Ann&tm=9&i=%2Fx.jpg");
  });
});

describe("the crew of a film", () => {
  it("lists jobs in a fixed order, even when the director also writes", () => {
    const jobs = byJob([[1, "Ann", "Director, Writer, Producer", null], [2, "Bob", "Cinematography", null], [3, "Cid", "Writer", null], [4, "Dee", "Foley", null]]);
    expect(jobs.map(([j]) => j)).toEqual(["Director", "Writer", "Producer", "Cinematography", "Foley"]);
    expect(jobs[1][1].map((c) => c[1])).toEqual(["Ann", "Cid"]);
  });
  it("has nothing to list without a crew", () => {
    expect(byJob([])).toEqual([]);
  });
});

describe("who to follow", () => {
  const loved = (...rows: number[]) => Object.fromEntries(rows.map((r) => [`films:${r}`, { action: "loved" } as Feedback]));
  it("suggests who made two titles you liked, unless you already chose", () => {
    expect(suggestedPeople(d, loved(0, 1, 2), {}).map((i) => people[i])).toEqual(["Christopher Nolan"]);
    expect(suggestedPeople(d, loved(0, 1), { "Christopher Nolan": -1 })).toEqual([]);
    expect(suggestedPeople(d, {}, {})).toEqual([]);
  });
});
