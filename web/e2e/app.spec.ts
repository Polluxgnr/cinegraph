import { gzipSync } from "node:zlib";
import { expect, type Page, test } from "@playwright/test";

/** Every test starts from an empty memory (fresh browser context) and records CSP violations. */
async function open(page: Page, path: string) {
  await page.addInitScript(() => {
    (window as unknown as { __csp: string[] }).__csp = [];
    document.addEventListener("securitypolicyviolation", (e) => (window as unknown as { __csp: string[] }).__csp.push(`${e.violatedDirective} ${e.blockedURI}`));
  });
  await page.goto(path);
}
/** Violations the app caused. "script-src eval" with no URL is Playwright evaluating its own helpers in the page
 * (blocked by the CSP as it should be); the build itself contains no eval (checked in CI). */
const cspViolations = (page: Page) =>
  page.evaluate(() => (window as unknown as { __csp: string[] }).__csp).then((v) => v.filter((x) => x.trim() !== "script-src eval"));

test("home recommends films with a reason, without CSP violations", async ({ page }) => {
  await open(page, "/");
  await expect(page.locator("h1")).toBeVisible();
  await expect(page.locator("main article").first()).toBeVisible();
  await expect(page.getByText(/% match/).first()).toBeVisible();
  expect(await cspViolations(page)).toEqual([]);
});

test("swipe: card and answers fit the screen, answering moves on", async ({ page }) => {
  await open(page, "/swipe/?d=places");
  const card = page.getByTestId("swipe-card");
  await expect(card).toBeVisible();
  const first = await card.locator("h2").textContent();
  await page.getByRole("button", { name: /^Been there$/ }).click();
  const answers = page.locator("main button").filter({ hasText: /Liked|Loved/ });
  await expect(answers.first()).toBeVisible();
  // nothing the user needs is hidden below the bottom tabs or the fold
  const viewport = page.viewportSize()!;
  const lowest = await answers.last().boundingBox();
  expect(lowest!.y + lowest!.height).toBeLessThanOrEqual(viewport.height);
  await answers.first().click();
  await expect(card.locator("h2")).not.toHaveText(first ?? "");
});

test("discover search finds a director's films", async ({ page }) => {
  await open(page, "/discover/?d=films");
  await page.getByRole("searchbox").fill("villeneuve");
  await expect(page.locator("main img[alt='Arrival'], main img[alt='Dune'], main img[alt='Prisoners']").first()).toBeVisible();
});

test("film page: synopsis, scores per source, why this match", async ({ page }) => {
  await page.route("https://query.wikidata.org/**", (r) => r.fulfill({ json: { results: { bindings: [
    { score: { value: "73%" }, byLabel: { value: "Rotten Tomatoes" }, methodLabel: { value: "Tomatometer score" }, rt: { value: "m/interstellar_2014" } },
  ] } } }));
  await page.route("https://*.wikipedia.org/**", (r) => r.fulfill({ json: { extract: "A test summary." } }));
  await open(page, "/item/?k=films%3A3472");
  await expect(page.locator("h1")).toHaveText("Interstellar");
  await expect(page.getByText(/wormhole/i).first()).toBeVisible(); // synopsis from the detail shard
  await expect(page.getByText("Rotten Tomatoes").first()).toBeVisible();
  await expect(page.getByRole("heading", { name: /^Why \d+%/ })).toBeVisible();
});

test("profiles keep separate memories", async ({ page, isMobile }) => {
  test.skip(isMobile, "the profile menu lives in the sidebar on desktop");
  await open(page, "/lists/");
  await page.getByRole("button", { name: /profile/ }).first().click();
  await page.getByPlaceholder("New profile (e.g. Léa)").fill("Test");
  await page.getByRole("button", { name: "Add" }).click();
  await expect(page.getByText("2 profiles")).toBeVisible();
});

test("trip planner splits spots into days", async ({ page }) => {
  // Kyoto spots, mocked: two clusters
  const spot = (q: string, name: string, lon: number, lat: number) => ({ a: { value: `http://www.wikidata.org/entity/${q}` }, aLabel: { value: name }, sl: { value: "40" }, dist: { value: "2" }, loc: { value: `Point(${lon} ${lat})` } });
  await page.route("https://query.wikidata.org/**", (r) => {
    const q = decodeURIComponent(r.request().url());
    if (q.includes("VALUES ?a")) return r.fulfill({ json: { results: { bindings: [] } } });
    return r.fulfill({ json: { results: { bindings: [
      spot("Q1", "Temple A", 135.78, 34.99), spot("Q2", "Temple B", 135.781, 34.991), spot("Q3", "Shrine C", 135.70, 35.04), spot("Q4", "Shrine D", 135.701, 35.041),
    ] } } });
  });
  await open(page, "/item/?k=places%3AQ34600");
  const add = page.getByRole("button", { name: "+ Trip" });
  await expect(add.first()).toBeVisible();
  for (let i = 0; i < 4; i++) await page.getByRole("button", { name: "+ Trip" }).first().click();
  await page.getByRole("link", { name: /Plan the trip/ }).click();
  await page.getByRole("button", { name: "One day less" }).click(); // 3 days -> 2
  await page.getByRole("button", { name: /Plan my days/ }).click();
  await expect(page.getByRole("heading", { name: /^Day 1/ })).toBeVisible();
  await expect(page.getByText("2 stops").first()).toBeVisible();
});

test("navigation: four destinations, the rest under More", async ({ page }) => {
  await open(page, "/");
  const bar = page.locator("nav.fixed:visible");
  for (const name of ["Home", "Rate", "Search", "My list"]) await expect(bar.getByRole("link", { name, exact: true })).toBeVisible();
  await expect(bar.getByRole("link", { name: "Taste", exact: true })).toHaveCount(0);
  await bar.getByRole("button", { name: /More/ }).click();
  await expect(page.getByRole("link", { name: "My taste" })).toBeVisible();
  await page.getByRole("link", { name: "Settings" }).last().click();
  await expect(page).toHaveURL(/settings/);
  await page.goto("/lists/?tab=sagas");
  await expect(page.getByTestId("sagas")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Tonight" })).toHaveCount(0); // Tonight lives on Home
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Tonight" })).toBeVisible();
});

test("language: switching to French translates the interface", async ({ page }) => {
  await open(page, "/settings/");
  // the page reloads itself in the new language
  await Promise.all([page.waitForEvent("load"), page.getByRole("button", { name: "Français" }).click()]);
  await expect(page.locator("html")).toHaveAttribute("lang", "fr");
  await page.goto("/");
  const nav = page.locator("nav.fixed:visible");
  await expect(nav.getByText("Accueil")).toBeVisible();
  await expect(nav.getByText("Plus")).toBeVisible();
  await expect(page.getByText(/% pour vous/).first()).toBeVisible();
});

test("language: the choice is kept on a slow device", async ({ page }) => {
  await open(page, "/settings/");
  const french = page.getByRole("button", { name: "Français" });
  await expect(french).toBeVisible();
  await page.waitForTimeout(1500); // the memory is read, as for anyone who takes the time to find the button
  await Promise.all([page.waitForEvent("load"), french.evaluate(async (b: HTMLElement) => {
    // storage busy for a second: the choice has to wait its turn to be written
    const db = await new Promise<IDBDatabase>((ok, no) => { const r = indexedDB.open("cinegraph"); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
    const store = db.transaction("kv", "readwrite").objectStore("kv"), end = performance.now() + 1000;
    const hold = () => { if (performance.now() < end) store.count().onsuccess = hold; };
    hold();
    b.click();
  })]);
  await expect(page.locator("html")).toHaveAttribute("lang", "fr");
});

test.describe("French browser", () => {
  test.use({ locale: "fr-FR" });
  test("language: a French browser gets French by default", async ({ page }) => {
    await open(page, "/");
    await expect(page.locator("html")).toHaveAttribute("lang", "fr");
    await expect(page.locator("nav.fixed:visible").getByText("Ma liste")).toBeVisible();
  });
  test("pages wake up in French without redrawing from scratch", async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(`${page.url()} ${e.message}`)); // React reports a pre-rendered text it doesn't recognise
    for (const path of ["/events/?d=places", "/settings/", "/sports/", "/discover/"]) {
      await page.goto(path);
      await expect(page.locator("html")).toHaveAttribute("lang", "fr");
      await expect(page.locator("h1").first()).toBeVisible();
    }
    expect(errors).toEqual([]);
  });
  test("each page keeps a title of its own", async ({ page }) => {
    for (const [path, title] of [["/settings/", "Réglages"], ["/events/", "Événements et festivals"], ["/item/?k=films%3A3472", "Interstellar"]]) {
      await page.goto(path);
      await expect(page.locator("h1").first()).toBeVisible();
      await page.waitForTimeout(2000); // the framework used to write its own back a moment later
      await expect(page).toHaveTitle(`${title} · CineGraph`);
    }
  });
});

test("poster wall: tap what you've seen, then rate only those", async ({ page }) => {
  await open(page, "/swipe/?d=films");
  const tiles = page.getByTestId("seen-tile");
  await expect(tiles.first()).toBeVisible();
  const names: string[] = [];
  for (const i of [0, 2]) {
    const poster = tiles.nth(i).getByRole("button").first();
    names.push((await poster.getAttribute("aria-label"))!.replace(/: [^:]*$/, ""));
    await poster.click();
  }
  await expect(page.getByTestId("ticked")).toHaveText("2 titles ticked");
  await page.getByRole("button", { name: "Rate (2)" }).click();
  await expect(page.getByTestId("rate-at")).toHaveText("1 of 2");
  const shown: string[] = [];
  for (const verdict of ["Loved it", "I don't remember it well"]) {
    shown.push((await page.getByTestId("rate-queue").locator("h1").textContent())!);
    const button = page.getByRole("button", { name: verdict });
    const box = (await button.boundingBox())!;
    expect(box.y + box.height).toBeLessThanOrEqual(page.viewportSize()!.height); // no scrolling to answer
    await button.click();
  }
  expect(shown.sort()).toEqual(names.sort());
  await page.getByRole("button", { name: "Back to the posters" }).click();
  await expect(tiles.first()).toBeVisible();
  await expect(page.getByRole("button", { name: "Rate (1)" })).toBeVisible(); // the skipped one waits
  const before = await tiles.first().locator("a").textContent();
  await page.getByRole("button", { name: "Next posters" }).click();
  await expect(tiles.first().locator("a")).not.toHaveText(before!);
});

test("wall filters narrow the posters and persist", async ({ page }) => {
  await open(page, "/swipe/?d=films");
  await expect(page.getByTestId("seen-tile").first()).toBeVisible();
  await page.getByTestId("swipe-filters").click();
  await page.getByRole("button", { name: "TV series", exact: true }).click();
  await page.evaluate(() => {
    const w = window as unknown as { __saved: number };
    w.__saved = 0;
    window.addEventListener("cinegraph:saved", () => w.__saved++);
  });
  await page.getByRole("button", { name: "8+", exact: true }).click();
  await page.getByRole("button", { name: "Done" }).click();
  await expect(page.getByTestId("swipe-filters")).toHaveText(/Filters · 2/);
  // the last change is written to this browser's storage (debounced, then sealed)
  await page.waitForFunction(() => (window as unknown as { __saved: number }).__saved > 0);
  await page.reload();
  await expect(page.getByTestId("swipe-filters")).toHaveText(/Filters · 2/);
});

test("search finds people; a person's page lists their films and can be followed", async ({ page }) => {
  await page.route("https://query.wikidata.org/**", (r) => r.fulfill({ json: { results: { bindings: [] } } }));
  await open(page, "/discover/?d=films");
  await page.getByRole("searchbox").fill("villeneuve");
  const people = page.getByTestId("people-results");
  await expect(people.getByText("Denis Villeneuve")).toBeVisible();
  await people.getByText("Denis Villeneuve").click();
  await expect(page.locator("h1")).toHaveText("Denis Villeneuve");
  await expect(page.locator("main img[alt='Arrival'], main img[alt='Dune'], main img[alt='Prisoners']").first()).toBeVisible();
  await page.getByTestId("follow").click();
  await expect(page.getByTestId("follow")).toHaveText(/Following/);
});

test("recipes: vegetarian filter and ingredient search", async ({ page }) => {
  await open(page, "/discover/?d=recipes");
  await page.getByRole("button", { name: "🌱 Vegetarian" }).click();
  await expect(page.locator("main article").first()).toBeVisible();
  await page.getByRole("searchbox").fill("lentils");
  await expect(page.locator("main article").first()).toBeVisible();
});

test("a card on a title page opens that title (same-page navigation)", async ({ page }) => {
  await page.route("https://query.wikidata.org/**", (r) => r.fulfill({ json: { results: { bindings: [] } } }));
  await open(page, "/item/?k=films%3A3472");
  await expect(page.locator("h1")).toHaveText("Interstellar");
  await expect(page).toHaveTitle("Interstellar · CineGraph");
  const card = page.locator("main section").filter({ hasText: /Similar/ }).locator("article a").first();
  await card.scrollIntoViewIfNeeded();
  const target = (await card.locator("xpath=ancestor::article").locator("a").nth(1).textContent())?.trim();
  await card.click();
  await expect(page.locator("h1")).not.toHaveText("Interstellar");
  if (target) await expect(page.locator("h1")).toContainText(target.slice(0, 6));
});

test("sports: results, standings and following a team", async ({ page }) => {
  const match = { id: "1", name: "PSG at OM", date: new Date(Date.now() - 864e5).toISOString(), competitions: [{ id: "1", date: new Date(Date.now() - 864e5).toISOString(),
    status: { type: { state: "post", shortDetail: "FT" } }, venue: { fullName: "Vélodrome" },
    competitors: [{ homeAway: "home", winner: false, score: "1", team: { displayName: "Marseille" } }, { homeAway: "away", winner: true, score: "3", team: { displayName: "Paris Saint-Germain" } }] }] };
  await page.route("https://site.api.espn.com/apis/site/v2/**/scoreboard*", (r) => r.fulfill({ json: { events: [match] } }));
  await page.route("https://site.api.espn.com/apis/v2/**/standings", (r) => r.fulfill({ json: { children: [{ name: "Ligue 1", standings: { entries: [
    { team: { displayName: "Paris Saint-Germain" }, stats: [{ name: "rank", displayValue: "1" }, { name: "points", displayValue: "26" }] }] } }] } }));
  await open(page, "/sports/");
  await expect(page.getByText("Paris Saint-Germain").first()).toBeVisible();
  await expect(page.getByText("Vélodrome")).toBeVisible();
  await page.getByRole("button", { name: "Follow" }).nth(1).click();
  await expect(page.getByText("★ Paris Saint-Germain")).toBeVisible();
  await page.getByRole("button", { name: "Standings" }).click();
  await expect(page.locator("table")).toContainText("26");
});

test("instagram saves: import a library, filter and search", async ({ page }) => {
  await open(page, "/saves/");
  const lib = { cats: [{ id: "claude", name: "Claude Code", group: "ai", n: 1 }, { id: "places", name: "Places", group: "life", n: 1 }], recs: [], tool_urls: { "Claude Code": "https://claude.com/claude-code" },
    posts: [{ i: 1, order: 1, new: "False", cat: "claude", title: "Setup tips", what: "Skills and MCPs", tools: "['Claude Code']", user: "dev", url: "https://instagram.com/p/1", posted: "2026-08-05", video: "True", place: null },
            { i: 2, order: 2, new: "True", cat: "places", title: "Rooftop bar", what: "Sunset view", tools: "[]", user: "trip", url: "https://instagram.com/p/2", posted: "2026-07-01", video: "False", place: { name: "Paris", lat: 48.85, lng: 2.35 } }] };
  await page.locator("input[type=file]").first().setInputFiles({ name: "data.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(lib)) });
  await expect(page.getByRole("link", { name: /Setup tips/ })).toBeVisible();
  await expect(page.getByText("🧰 Claude Code ↗")).toBeVisible();
  await page.getByPlaceholder(/Search a tool/).fill("rooftop");
  await expect(page.getByRole("link", { name: /Setup tips/ })).toHaveCount(0);
  await expect(page.getByText("Rooftop bar")).toBeVisible();
});

test("search: groups and animation filters", async ({ page }) => {
  await open(page, "/discover/?d=films");
  await page.getByTestId("more-filters").click();
  await page.getByRole("button", { name: "Nolan", exact: true }).click();
  await expect(page.locator("main img[alt='Interstellar'], main img[alt='Inception']").first()).toBeVisible();
  await page.getByRole("button", { name: "Nolan", exact: true }).click();
  await page.getByRole("button", { name: "Animation only" }).click();
  await expect(page.locator("main article").first()).toBeVisible();
});

test("style: save a piece from a shop link", async ({ page }) => {
  await page.route("https://api.microlink.io/**", (r) => r.fulfill({ json: { status: "success", data: {
    title: "Scuffers - Zip Hoodie Black | Scuffers", description: "Heavy cotton", image: { url: "https://cdn.example/hoodie.jpg" }, publisher: "Scuffers", price: "89.00", currency: "EUR" } } }));
  await page.route("https://cdn.example/**", (r) => r.fulfill({ status: 200, contentType: "image/svg+xml", body: "<svg xmlns='http://www.w3.org/2000/svg'/>" }));
  await open(page, "/discover/?d=brands");
  const form = page.getByTestId("piece-from-link");
  await form.getByPlaceholder(/Paste a product link/).fill("https://scuffers.com/products/zip-hoodie");
  await form.getByRole("button", { name: "Read" }).click();
  await expect(form.getByLabel("Piece")).toHaveValue("Zip Hoodie Black");
  await expect(form.getByLabel("Price (€)")).toHaveValue("89");
  await form.getByRole("button", { name: "+ Save to my style" }).click();
  await expect(form.getByText(/Scuffers Zip Hoodie Black saved to your list/)).toBeVisible();
});

test("style: a brand page shows what its shop sells right now", async ({ page }) => {
  const piece = (n: number, title: string) => ({ id: `p${n}`, title, media: [{ type: "image", url: "https://cdn.example/p.svg" }],
    variants: [{ url: `https://shop.example/products/p${n}?_gsid=today`, price: { amount: 9990, currency: "EUR" } }] });
  const asked: { query?: string; filters: { shops: string[] }; pagination: { cursor?: string } }[] = [];
  await page.route("https://cdn.example/**", (r) => r.fulfill({ status: 200, contentType: "image/svg+xml", body: "<svg xmlns='http://www.w3.org/2000/svg'/>" }));
  await page.route("https://catalog.shopify.com/**", (r) => {
    const { catalog } = r.request().postDataJSON().params.arguments;
    asked.push(catalog);
    expect(r.request().headers()["content-type"]).toMatch(/^text\/plain/); // JSON would need a preflight, which a mocked route hides
    const products = catalog.query ? [piece(3, "Zip Hoodie Navy")] : catalog.pagination.cursor ? [piece(2, "Wool Coat")] : [piece(1, "Striped Polo Black")];
    return r.fulfill({ headers: { "access-control-allow-origin": "*" }, json: { result: { structuredContent: { products, pagination: { has_next_page: !catalog.query && !catalog.pagination.cursor, cursor: "c2" } } } } });
  });
  await open(page, "/discover/?d=brands&w=brands");
  await page.getByRole("searchbox").fill("palace");
  expect(asked).toEqual([]); // nothing is asked before a brand is open
  await page.locator("main article").filter({ hasText: "Palace" }).first().getByRole("link").first().click();
  const shop = page.getByTestId("shop-now");
  await expect(shop.getByRole("link", { name: /Striped Polo Black/ })).toHaveAttribute("href", "https://shop.example/products/p1?_gsid=today");
  await expect(shop).toContainText("€100");
  await shop.getByRole("button", { name: "Show more" }).click();
  await expect(shop.getByRole("listitem")).toHaveCount(2);
  await shop.getByRole("button", { name: /List : Wool Coat/ }).click();
  await expect(shop.getByRole("button", { name: /On my list : Wool Coat/ })).toBeDisabled();
  await shop.getByRole("combobox").selectOption("sweats");
  await expect(shop.getByRole("listitem")).toHaveText([/Zip Hoodie Navy/]);
  expect(asked.map((x) => x.query ?? x.pagination.cursor ?? "")).toEqual(["", "c2", "hoodie"]);
  expect(asked[0].filters.shops[0]).toContain("palace");
  expect(await cspViolations(page)).toEqual([]);
});

test("taste page: measuring your own accuracy needs enough answers", async ({ page }) => {
  await open(page, "/me/");
  const panel = page.getByTestId("my-score");
  await panel.getByRole("button", { name: "Measure" }).click();
  await expect(panel.getByText(/Like at least 15 films first/)).toBeVisible();
});

test("recipes: fridge mode, free-from filter, portions and cook mode", async ({ page }) => {
  await open(page, "/discover/?d=recipes");
  await page.getByRole("button", { name: /gluten/ }).click();
  await page.getByTestId("fridge").click();
  await page.getByRole("searchbox").fill("chicken, lemon");
  await expect(page.getByTestId("fridge-line").first()).toContainText(/\d\/2/);
  await page.locator("main article a").first().click();
  const recipe = page.getByTestId("recipe");
  await expect(recipe).toBeVisible();
  const first = await recipe.locator("li label span").first().textContent();
  await recipe.getByRole("button", { name: "×2" }).click();
  if (first && /^\d/.test(first)) await expect(recipe.locator("li label span").first()).not.toHaveText(first);
  await page.getByTestId("cook").click();
  await expect(page.getByTestId("cook-mode")).toContainText("Step 1 of");
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("cook-mode")).toHaveCount(0);
});

test("garage: compare two cars side by side", async ({ page }) => {
  await open(page, "/compare/");
  await page.getByTestId("compare-search").fill("911 GT3");
  await page.locator("ul button").filter({ hasText: "hp" }).first().click();
  await page.getByTestId("compare-search").fill("Zonda");
  await page.locator("ul button").first().click();
  const table = page.getByTestId("compare-table");
  await expect(table).toContainText("Power");
  await expect(table.locator("thead th")).toHaveCount(3);
  await expect(table).toContainText("★");
});

test("destinations: climate, best months and the week's weather", async ({ page }) => {
  const days = Array.from({ length: 730 }, (_, i) => new Date(Date.UTC(2024, 0, 1) + i * 864e5).toISOString().slice(0, 10));
  const m = (d: string) => Number(d.slice(5, 7));
  await page.route("https://archive-api.open-meteo.com/**", (r) => r.fulfill({ json: { timezone: "Europe/Madrid", daily: {
    time: days, temperature_2m_max: days.map((d) => 12 + 14 * Math.sin(((m(d) - 3) / 12) * Math.PI * 2) ** 2 * (m(d) >= 4 && m(d) <= 9 ? 1 : 0.3)),
    temperature_2m_min: days.map(() => 8), precipitation_sum: days.map((d) => (m(d) >= 10 ? 4 : 0.2)), sunshine_duration: days.map(() => 8 * 3600) } } }));
  await page.route("https://api.open-meteo.com/**", (r) => r.fulfill({ json: { current: { temperature_2m: 18, weather_code: 0, wind_speed_10m: 10 },
    daily: { time: days.slice(0, 7), temperature_2m_max: [20, 21, 19, 18, 22, 23, 21], temperature_2m_min: [10, 11, 9, 8, 12, 13, 11], weather_code: [0, 1, 3, 61, 0, 2, 95], precipitation_probability_max: [0, 10, 20, 80, 0, 5, 60] } } }));
  await page.route("https://query.wikidata.org/**", (r) => r.fulfill({ json: { results: { bindings: [] } } }));
  await open(page, "/item/?k=places%3AQ1492");
  const c = page.getByTestId("climate");
  await expect(c).toContainText("When to go");
  await expect(c).toContainText("Most pleasant");
  await expect(c).toContainText("18°");
  expect(await cspViolations(page)).toEqual([]);
});

test("sports: a match opens its events, stats and line-ups", async ({ page }) => {
  const match = { id: "9", name: "PSG at OM", date: new Date(Date.now() - 864e5).toISOString(), competitions: [{ id: "9", date: new Date(Date.now() - 864e5).toISOString(),
    status: { type: { state: "post", shortDetail: "FT" } },
    competitors: [{ homeAway: "home", score: "1", team: { displayName: "Marseille" } }, { homeAway: "away", winner: true, score: "3", team: { displayName: "Paris Saint-Germain" } }] }] };
  await page.route("https://site.api.espn.com/apis/site/v2/**/scoreboard*", (r) => r.fulfill({ json: { events: [match] } }));
  await page.route("https://site.api.espn.com/apis/site/v2/**/summary*", (r) => r.fulfill({ json: {
    keyEvents: [{ type: { type: "goal" }, scoringPlay: true, clock: { displayValue: "12'" }, team: { displayName: "Paris Saint-Germain" }, participants: [{ athlete: { displayName: "Ousmane Dembélé" } }] }],
    boxscore: { teams: [{ team: { displayName: "Marseille" }, statistics: [{ name: "possessionPct", label: "Possession", displayValue: "45.0" }] },
                        { team: { displayName: "Paris Saint-Germain" }, statistics: [{ name: "possessionPct", label: "Possession", displayValue: "55.0" }] }] },
    rosters: [{ team: { displayName: "Marseille" }, formation: "4-3-3", roster: [{ starter: true, jersey: "1", athlete: { displayName: "Gerónimo Rulli" }, position: { abbreviation: "G" } }] }],
    gameInfo: { attendance: 65000, venue: { fullName: "Vélodrome" } } } }));
  await open(page, "/sports/");
  await page.getByTestId("match-more").first().click();
  const d = page.getByTestId("match-detail");
  await expect(d).toContainText("Ousmane Dembélé");
  await d.getByRole("button", { name: "Stats" }).click();
  await expect(d).toContainText("55%");
  await d.getByRole("button", { name: "Line-ups" }).click();
  await expect(d).toContainText("4-3-3");
});

test("film search: type, genre, more filters with removable chips", async ({ page }) => {
  await open(page, "/discover/?d=films");
  const f = page.getByTestId("film-filters");
  await expect(page.getByRole("button", { name: "Directors", exact: true })).toHaveCount(0); // the search box covers people
  await f.getByRole("radio", { name: "TV series" }).click();
  await page.getByTestId("more-filters").click();
  const panel = page.getByTestId("more-panel");
  await panel.getByRole("button", { name: "2010s" }).click();
  const active = page.getByTestId("active-filters");
  await expect(active).toContainText("TV series");
  await expect(active).toContainText("2010s");
  await expect(page.getByTestId("more-filters")).toContainText("· 1");
  await active.getByRole("button", { name: /Remove 2010s/ }).click();
  await expect(active).not.toContainText("2010s");
  await f.getByRole("button", { name: "Reset" }).click();
  await expect(page.getByTestId("active-filters")).toHaveCount(0);
});

test("tonight lives on the films Home; the old page leads there", async ({ page }) => {
  await open(page, "/tonight/");
  await expect(page).toHaveURL(/\/#tonight$/);
  await expect(page.getByTestId("tonight")).toBeVisible();
});

test("sports: teams, athletes and matches open their own pages", async ({ page }) => {
  const when = new Date(Date.now() - 864e5).toISOString();
  const match = { id: "7", name: "PSG at OM", date: when, competitions: [{ id: "7", date: when, status: { type: { state: "post", shortDetail: "FT" } },
    competitors: [{ id: "176", homeAway: "home", score: "1", team: { id: "176", displayName: "Marseille" } }, { id: "160", homeAway: "away", winner: true, score: "3", team: { id: "160", displayName: "Paris Saint-Germain" } }] }] };
  await page.route("https://site.api.espn.com/apis/site/v2/**/scoreboard*", (r) => r.fulfill({ json: { events: [match] } }));
  await page.route("https://site.api.espn.com/apis/site/v2/**/teams/160/roster", (r) => r.fulfill({ json: {
    team: { id: "160", displayName: "Paris Saint-Germain", standingSummary: "1st in French Ligue 1", recordSummary: "8-2-1", clubhouse: "https://www.espn.com/soccer/club/_/id/160" },
    coach: [{ firstName: "Luis", lastName: "Enrique" }],
    athletes: [{ id: "231388", displayName: "Ousmane Dembélé", jersey: "10", age: 29, citizenship: "France", position: { displayName: "Forward" } }] } }));
  await page.route("https://site.api.espn.com/apis/site/v2/**/teams/160/schedule", (r) => r.fulfill({ json: { events: [{ id: "7", date: when,
    competitions: [{ status: { type: { completed: true } }, competitors: [{ id: "160", homeAway: "away", score: { displayValue: "3" }, team: { id: "160" } },
      { id: "176", homeAway: "home", score: { displayValue: "1" }, team: { id: "176", displayName: "Marseille" } }] }] }] } }));
  await page.route("https://site.web.api.espn.com/apis/common/v3/**/athletes/231388", (r) => r.fulfill({ json: { athlete: {
    id: "231388", displayName: "Ousmane Dembélé", age: 29, citizenship: "France", position: { displayName: "Forward" }, displayHeight: "1.78 m",
    team: { id: "160", displayName: "Paris Saint-Germain" }, statsSummary: { displayName: "2026-27 Ligue 1", statistics: [{ displayName: "Goals", displayValue: "9" }] } } } }));
  await page.route("https://*.wikipedia.org/api/rest_v1/page/summary/**", (r) => r.fulfill({ json: {
    type: "standard", title: "Paris Saint-Germain F.C.", description: "French association football club", extract: "Paris Saint-Germain is a professional football club based in Paris.",
    content_urls: { desktop: { page: "https://en.wikipedia.org/wiki/Paris_Saint-Germain_F.C." } } } }));
  await page.route("https://site.api.espn.com/apis/site/v2/**/summary*", (r) => r.fulfill({ json: {
    header: { competitions: [{ date: when, status: { type: { state: "post", shortDetail: "FT" } }, competitors: [
      { homeAway: "home", score: "1", team: { id: "176", displayName: "Marseille" } }, { homeAway: "away", score: "3", winner: true, team: { id: "160", displayName: "Paris Saint-Germain" } }] }] },
    boxscore: { teams: [{ team: { id: "176", displayName: "Marseille" } }, { team: { id: "160", displayName: "Paris Saint-Germain" } }] } } }));

  await open(page, "/sports/");
  await page.getByRole("link", { name: "Paris Saint-Germain" }).first().click();
  const team = page.getByTestId("team-page");
  await expect(team).toContainText("1st in French Ligue 1");
  await expect(team).toContainText("Luis Enrique");
  await expect(page.getByTestId("team-bio")).toContainText("professional football club");
  await expect(team.getByRole("link", { name: "Marseille" })).toBeVisible(); // the season's games lead to the opponent
  await page.getByTestId("squad-player").first().click();
  const ath = page.getByTestId("athlete-page");
  await expect(ath).toContainText("Forward");
  await expect(ath).toContainText("Goals");
  await ath.getByRole("link", { name: "Paris Saint-Germain" }).click();
  await expect(page.getByTestId("team-page")).toBeVisible();
  await page.getByRole("link", { name: "3–1" }).click();
  await expect(page.getByTestId("match-page-view")).toContainText("Marseille");
  expect(await cspViolations(page)).toEqual([]);
});

test("sports is a space of its own in the space list", async ({ page, isMobile }) => {
  await open(page, "/");
  if (isMobile) await page.locator("header").getByRole("button").last().click();
  await page.locator("[data-space='sports']:visible").first().click();
  await expect(page).toHaveURL(/\/sports\/$/);
});

test("destinations: pick a country; style: the brand directory", async ({ page }) => {
  await open(page, "/discover/?d=places");
  const country = page.getByTestId("country");
  await expect(country).toBeVisible();
  const first = await country.locator("option").nth(1).textContent();
  await country.selectOption({ index: 1 });
  await expect(page.locator("main article").first()).toContainText(first!.trim());
  await page.goto("/?d=brands");
  await expect(page.getByTestId("catalogue")).toBeVisible();
});

test("sports: every competition in one list, a month calendar, and a race weekend's page", async ({ page }) => {
  const day = new Date();
  day.setHours(15, 0, 0, 0);
  const iso = day.toISOString();
  const race = { id: "600", name: "Qatar Grand Prix", date: iso, competitions: [
    { id: "601", date: iso, type: { abbreviation: "Qual" }, status: { type: { state: "post", shortDetail: "Final" } },
      competitors: [{ order: 1, athlete: { id: "4665", displayName: "Max Verstappen" } }, { order: 2, athlete: { id: "5498", displayName: "Lando Norris" } }, { order: 3, athlete: { id: "5503", displayName: "Oscar Piastri" } }] },
    { id: "602", date: iso, type: { abbreviation: "Race" }, status: { type: { state: "pre", shortDetail: "Sun 17:00" } },
      competitors: [{ order: 1, athlete: { id: "4665", displayName: "Max Verstappen" } }, { order: 2, athlete: { id: "5498", displayName: "Lando Norris" } }, { order: 3, athlete: { id: "5503", displayName: "Oscar Piastri" } }] }] };
  await page.route("https://site.api.espn.com/apis/site/v2/sports/racing/f1/scoreboard*", (r) => r.fulfill({ json: { events: [race] } }));
  await page.route("https://site.api.espn.com/apis/site/v2/sports/soccer/**/scoreboard*", (r) => r.fulfill({ json: { events: [] } }));
  await open(page, "/sports/");
  const list = page.getByTestId("competitions");
  await expect(list.getByRole("button", { name: "Copa del Rey" })).toBeVisible();
  await list.getByRole("searchbox").fill("formula");
  await list.getByRole("button", { name: "Formula 1" }).click();
  await expect(page).toHaveURL(/c=f1/);
  await page.getByRole("button", { name: "Calendar" }).click();
  const cal = page.getByTestId("calendar");
  await expect(cal).toContainText("Qatar Grand Prix");
  await cal.getByTestId("match-page").first().click();
  const ev = page.getByTestId("event-page-view");
  await expect(ev).toContainText("Qatar Grand Prix");
  await expect(ev.getByTestId("event-part")).toHaveCount(2);
  await expect(ev).toContainText("Lando Norris");
  await page.getByRole("link", { name: /Formula 1/ }).first().click();
  await expect(page).toHaveURL(/sports\/\?c=f1/);
});

test("videos: categories, subscribing to a channel, filters in search", async ({ page }) => {
  await open(page, "/?d=youtube");
  await expect(page.getByTestId("video-categories")).toBeVisible();
  await page.getByTestId("channels").getByRole("button", { name: /Manage subscriptions/ }).click();
  await page.getByTestId("subscribe").first().click();
  await expect(page.getByTestId("subscribe").first()).toContainText("Subscribed");
  await page.locator("nav.fixed:visible").getByRole("link", { name: "Search", exact: true }).click(); // in-app navigation, as you'd do
  const f = page.getByTestId("video-filters");
  await f.getByRole("button", { name: /My subscriptions · 1/ }).click();
  await expect(page.locator("main article").first()).toBeVisible();
  await expect(f.getByRole("button", { name: "Over an hour" })).toHaveCount(0); // the build has no YouTube key: no length to filter on
});

test("films home: out now and coming soon", async ({ page }) => {
  await open(page, "/?d=films");
  const r = page.getByTestId("releases");
  await expect(r).toBeVisible();
  await r.getByRole("button", { name: /Coming soon/ }).click();
  await expect(r.getByRole("button", { name: /Coming soon/ })).toHaveAttribute("aria-pressed", "true");
});

test("my list: a real title, spaces with counts, comments", async ({ page }) => {
  await open(page, "/discover/?d=films");
  await page.locator("main article a").first().click();
  await page.getByRole("button", { name: "+ My list" }).click();
  await page.getByTestId("note-add").click();
  await page.getByRole("textbox", { name: "My comment" }).fill("Seen the trailer with Lea, looks great");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByTestId("note")).toContainText("Lea");
  await page.locator("nav.fixed:visible").getByRole("link", { name: "My list", exact: true }).click();
  await expect(page.getByRole("heading", { name: "My list" })).toBeVisible();
  await expect(page.getByTestId("list-spaces")).toContainText("Films");
  await expect(page.locator("main")).toContainText("Seen the trailer with Lea", { timeout: 60_000 }); // the films catalogue loads first
  await page.getByTestId("list-seen").first().click();
  await page.getByTestId("list-verdict").getByRole("button", { name: "Liked it" }).click(); // seen says nothing about taste: it asks
  await expect(page.locator("main")).not.toContainText("Seen the trailer with Lea");
});

test("style: brands with their shops, searchable", async ({ page }) => {
  await open(page, "/?d=brands");
  const c = page.getByTestId("catalogue");
  await expect(c.getByTestId("brand-row").first()).toBeVisible();
  const name = (await c.getByTestId("brand-row").first().locator("a").nth(1).textContent())!.trim();
  await c.getByRole("searchbox").fill(name);
  await expect(c.getByTestId("brand-row").first()).toContainText(name);
});

test("style: pieces by brand, shelf, type and price, kept in the address", async ({ page }) => {
  await open(page, "/?d=brands");
  await page.getByTestId("piece-catalogue").getByRole("link", { name: /^Hoodies & sweats/ }).click(); // from the shelves of the Home
  const filters = page.getByTestId("style-filters");
  const results = page.getByTestId("results");
  await expect(filters.getByRole("button", { name: /^Hoodies & sweats/ })).toHaveAttribute("aria-pressed", "true");
  await expect(results).toBeVisible();
  const brand = filters.getByTestId("piece-brand");
  await brand.selectOption({ index: 1 });
  const name = await brand.inputValue();
  const promised = (await brand.locator("option:checked").textContent())!.match(/\((\d+)\)$/)![1];
  await expect(results).toHaveText(new RegExp(`^${promised} result`)); // each choice says how many it leaves
  await expect(filters.getByTestId("chosen-brand")).toContainText(name);
  await page.reload();
  await expect(filters.getByTestId("piece-brand")).toHaveValue(name);
  await expect(results).toHaveText(new RegExp(`^${promised} result`));
  await filters.getByRole("button", { name: "Reset" }).click();
  await filters.getByRole("radio", { name: /^Brands/ }).click();
  await page.getByRole("searchbox").fill("carhartt");
  await expect(page.locator("main article").first()).toContainText("Carhartt");
});

test("video page: transcript from Agora, timestamps jump the player, summary", async ({ page }) => {
  const nd = (evs: object[]) => evs.map((e) => JSON.stringify(e)).join("\n") + "\n";
  const segments = [{ start: 0, end: 4, text: "En Gambie, l'excision est interdite." }, { start: 65, end: 70, text: "Le parlement débat de la loi." }];
  await page.route("http://127.0.0.1:8765/api/meta", (r) => r.fulfill({ json: { models: [] } }));
  await page.route("http://127.0.0.1:8765/api/transcribe", (r) => r.fulfill({ contentType: "application/x-ndjson", body: nd([
    { type: "status", message: "Looking for the video's own captions…" },
    { type: "transcript", source: "automatic captions", language: "fr", title: "Excision en Gambie", video_id: "QDMMloYY--I", duration: 70, segments },
    { type: "done" },
  ]) }));
  await page.route("http://127.0.0.1:8765/api/summarize", (r) => r.fulfill({ json: { summary: "A report on the law.", key_points: [{ t: 65, point: "Parliament debates the ban" }], model: "local" } }));
  // whichever video the published catalogue has first: the weekly data rebuild changes the list
  const items = (await (await page.request.get("/data/youtube/items.json")).json()) as { id: string }[];
  const key = items[0].id.includes(":") ? items[0].id : `youtube:${items[0].id}`;
  await open(page, `/item/?k=${encodeURIComponent(key)}`);
  const panel = page.getByTestId("transcript");
  await expect(panel).toContainText("Agora is ready");
  await panel.getByRole("button", { name: "Transcribe this video" }).click();
  await expect(panel).toContainText("Le parlement débat de la loi.");
  await panel.getByRole("button", { name: "1:05" }).click();
  await expect(page.getByTestId("video-player").locator("iframe")).toHaveAttribute("src", /start=65/);
  await panel.getByRole("searchbox").fill("parlement");
  await expect(panel).toContainText("1 match");
  await panel.getByRole("button", { name: "Summarise" }).click();
  await expect(page.getByTestId("transcript-summary")).toContainText("Parliament debates the ban");
  expect(await cspViolations(page)).toEqual([]);
});

test("ask page: the transcript panel says when Agora is off", async ({ page }) => {
  await page.route("http://127.0.0.1:8765/**", (r) => r.abort());
  await open(page, "/ask/");
  await expect(page.getByTestId("transcript")).toContainText("Agora doesn't answer");
  await expect(page.getByTestId("transcript")).toContainText("start.cmd");
});

// ------------------------------------------------------------------ destinations: tips map, events, flights, day cost
test.describe("destinations planning", () => {
// the service worker would fetch the catalogue's side files itself, past the mocks
test.use({ serviceWorkers: "block" });

const EVENTS = [
  { id: "Q1143768", name: "Falles", fr: "Fallas", kind: "festival", pop: 40, cc: ["ES"], lat: 39.47, lon: -0.37, where: "Valencia", months: [2], next: "2099-03-15", past: ["2026-03-15"] },
  { id: "Q1", name: "La Mercè", kind: "festival", pop: 30, cc: ["ES"], lat: 41.38, lon: 2.17, where: "Barcelona", months: [8] },
  { id: "Q2", name: "Primavera Sound", kind: "music", pop: 35, cc: ["ES"], lat: 41.41, lon: 2.22, where: "Barcelona", months: [5], next: "2099-06-01" },
  { id: "Q3", name: "1992 Summer Olympics", kind: "sport", pop: 90, cc: ["ES"], lat: 41.36, lon: 2.15, where: "Barcelona", months: [6], date: "1992-07-25", end: "1992-08-09" },
];

async function mockPlaces(page: Page) {
  await page.route("**/data/places/events.json*", (r) => r.fulfill({ json: EVENTS }));
  // the catalogue as built, plus what this week's pipeline adds to Barcelona (ISO code, day cost, price level)
  await page.route("**/data/places/items.json*", async (r) => {
    const items = await (await r.fetch()).json();
    for (const it of items) if (it.id === "places:Q1492") it.meta = { ...it.meta, cc: "ES", day: [50, 110, 240], plr: 0.82 };
    await r.fulfill({ json: items });
  });
  await page.route("https://tile.openstreetmap.org/**", (r) => r.fulfill({ status: 200, contentType: "image/svg+xml", body: "<svg xmlns='http://www.w3.org/2000/svg' width='256' height='256'/>" }));
  await page.route("https://query.wikidata.org/**", (r) => r.fulfill({ json: { results: { bindings: [] } } }));
  await page.route("https://*open-meteo.com/**", (r) => r.fulfill({ status: 503, body: "" }));
}

test("destinations: flight estimate and searches, cost of a day, events by month", async ({ page }) => {
  await mockPlaces(page);
  await open(page, "/item/?k=places%3AQ1492");
  const budget = page.getByTestId("budget");
  await expect(budget.getByTestId("flight-estimate")).toContainText("€");
  await expect(budget).toContainText(/\d+ km/);
  await expect(budget.getByRole("link", { name: /Skyscanner/ })).toHaveAttribute("href", /cdg\/bcn/);
  await expect(budget.getByRole("link", { name: /Google Flights/ })).toHaveAttribute("href", /google\.com\/travel\/flights/);
  await expect(budget.getByTestId("day-cost")).toContainText("110");
  await expect(budget).toContainText("18% lower than in France");
  // from Barcelona itself, no flight
  await budget.getByTestId("home-airport").selectOption("BCN");
  await expect(budget).toContainText("Close to home");

  const ev = page.getByTestId("place-events");
  await expect(ev).toContainText("La Mercè");
  await expect(ev).toContainText("Primavera Sound");
  await expect(ev).not.toContainText("Falles"); // Valencia is 300 km away
  await ev.getByRole("button", { name: /^September/ }).click();
  await expect(ev).toContainText("La Mercè");
  await expect(ev).not.toContainText("Primavera Sound");
  await ev.getByRole("button", { name: /^September/ }).click(); // back to the whole year
  await ev.getByRole("button", { name: /^Past/ }).click();
  await expect(ev).toContainText("1992 Summer Olympics");
  expect(await cspViolations(page)).toEqual([]);
});

test("events: filter by month, kind and past or upcoming", async ({ page }) => {
  await mockPlaces(page);
  await open(page, "/events/");
  const list = page.locator("main ul");
  await expect(list).toContainText("Falles");
  await expect(list).not.toContainText("1992 Summer Olympics");
  await page.getByRole("button", { name: /Music festivals/ }).click();
  await expect(page.getByTestId("event-count")).toHaveText("1 events");
  await expect(list).toContainText("Primavera Sound");
  await page.getByRole("button", { name: /Music festivals/ }).click();
  await page.getByTestId("event-month").selectOption("2");
  await expect(list).toContainText("Falles");
  await expect(list).not.toContainText("Primavera Sound");
  await page.getByRole("button", { name: "Past", exact: true }).click();
  await page.getByTestId("event-month").selectOption("");
  await expect(list).toContainText("1992 Summer Olympics");
});

test("tips map: add a tip from a searched destination, filter it, see it on the destination's page", async ({ page }) => {
  await mockPlaces(page);
  await open(page, "/map/");
  const form = page.getByTestId("add-tip");
  await form.getByLabel("Search a destination to place it…").fill("Barcel");
  await form.getByRole("button", { name: /^Barcelona/ }).first().click();
  await expect(page.getByTestId("tip-position")).toContainText("Barcelona");
  await form.getByLabel("Title").fill("Bunkers del Carmel at sunset");
  await form.getByLabel("Category").selectOption("view");
  await form.getByLabel("Note").fill("Free, bring a drink");
  await form.getByRole("button", { name: "Save to my map" }).click();
  const list = page.getByTestId("tip-list");
  await expect(list).toContainText("Bunkers del Carmel at sunset");
  await page.getByTestId("tip-filters").getByRole("button", { name: /Restaurant/ }).click();
  await expect(list).not.toContainText("Bunkers");
  await page.getByTestId("tip-filters").getByRole("button", { name: /View & nature/ }).click();
  await expect(list).toContainText("Bunkers");
  // a click on the map places the next one
  await page.locator(".leaflet-container").click({ position: { x: 60, y: 60 } });
  await expect(page.getByTestId("tip-position")).toContainText("click the map to move it");

  await page.waitForTimeout(1000);
  await page.goto("/item/?k=places%3AQ1492");
  await expect(page.getByTestId("place-tips")).toContainText("Bunkers del Carmel at sunset");
  expect(await cspViolations(page)).toEqual([]);
});

test("Agora: another PC's address is kept, one the site may not reach is refused", async ({ page }) => {
  await page.route("http://127.0.0.1:8765/**", (r) => r.abort());
  await page.route("https://my-pc.net.ts.net/api/meta", (r) => r.fulfill({ json: { ready: "claude" }, headers: { "Access-Control-Allow-Origin": "*" } }));
  await open(page, "/ask/");
  const form = page.getByTestId("agora-address").first();
  await form.getByLabel("Agora's address").fill("https://evil.example");
  await form.getByRole("button", { name: "Save the address" }).click();
  await expect(form.getByRole("status")).toContainText("can only reach");
  await form.getByLabel("Agora's address").fill("my-pc.net.ts.net");
  await form.getByRole("button", { name: "Save the address" }).click();
  await expect(page.getByTestId("ask-people")).toContainText("Agora is ready");
  expect(await cspViolations(page)).toEqual([]);
});

test("Agora: a search goes on without the page, and its answer waits there", async ({ page }) => {
  const nd = (x: object[]) => ({ contentType: "application/x-ndjson", body: x.map((e) => JSON.stringify(e)).join("\n") + "\n" });
  const id = "20261229-0123456789ab", question = "Is it worth it?";
  const job = { type: "job", id, question, created: 1798500000 };
  let status = "running", asked: Record<string, unknown> | null = null, gone = false;
  await page.route("http://127.0.0.1:8765/api/meta", (r) => r.fulfill({ json: { ready: "claude", running: status === "running" ? 1 : 0 } }));
  await page.route("http://127.0.0.1:8765/api/jobs?**", (r) => r.fulfill({ json: { jobs: asked && !gone ? [{ id, question, about: null, created: 1798500000, status, tldr: "Yes [1]", sources: 1 }] : [] } }));
  await page.route("http://127.0.0.1:8765/api/search", (r) => { asked = r.request().postDataJSON(); return r.abort(); }); // the connection drops at once
  await page.route(`http://127.0.0.1:8765/api/jobs/${id}`, (r) => {
    if (r.request().method() === "DELETE") { gone = true; return r.fulfill({ json: { ok: true } }); }
    status = "done";
    return r.fulfill(nd([job, { type: "plan" }, { type: "sources", items: [{ id: 1, platform: "bluesky", url: "https://bsky.app/x", title: "A post" }] },
      { type: "answer", answer: { tldr: "Yes [1].", answer_md: "## Why\n- **Solid** [1]\n\n<img src=x onerror=alert(1)>", followups: ["And used?"] } }]));
  });
  await open(page, "/ask/");
  const panel = page.getByTestId("ask-people");
  await expect(panel).toContainText("Agora is reading (1)");
  await panel.getByLabel("Your question").fill(question);
  await panel.getByRole("button", { name: "Ask", exact: true }).click();
  await expect(panel.getByRole("alert")).toContainText("it goes on");
  expect(asked).toMatchObject({ question, mode: "quick", fresh: false });

  await page.reload(); // back later: still under way, picked up without a click
  const answer = page.getByTestId("agora-answer");
  await expect(answer).toContainText("Solid");
  await expect(answer.locator("img")).toHaveCount(0);
  await expect(answer.getByRole("link", { name: "1", exact: true }).first()).toHaveAttribute("href", "https://bsky.app/x");
  await expect(page.getByTestId("agora-sources")).toContainText("Sources (1)");

  await page.reload(); // finished: it is in the history
  const past = page.getByTestId("agora-history");
  await past.getByRole("button", { name: /^Is it worth it/ }).click();
  await expect(answer).toContainText("And used?");
  await page.reload();
  await past.getByRole("button", { name: /^Forget this answer/ }).click();
  await expect(past).toHaveCount(0);
  expect(await cspViolations(page)).toEqual([]);
});

test("Agora: a post sent from the bookmark waits for your click", async ({ page }) => {
  let sent: unknown = null;
  await page.route("http://127.0.0.1:8765/api/meta", (r) => r.fulfill({ json: { ready: "claude" } }));
  await page.route("http://127.0.0.1:8765/api/jobs?**", (r) => r.fulfill({ json: { jobs: [] } }));
  await page.route("http://127.0.0.1:8765/api/clips", (r) => { sent = r.request().postDataJSON(); return r.fulfill({ json: { ok: true, replaced: false } }); });
  const clip = { url: "https://www.instagram.com/p/1/", title: "A place", text: "Go early" };
  await open(page, `/ask/#clip=${encodeURIComponent(JSON.stringify(clip))}`);
  const form = page.getByTestId("send-to-agora");
  await expect(form.getByLabel("Link to the post")).toHaveValue(clip.url);
  expect(page.url()).not.toContain("clip");
  expect(sent).toBeNull();
  await form.getByRole("button", { name: "Send to Agora" }).click();
  await expect(form).toContainText("Kept on your PC");
  expect(sent).toEqual(clip);
  expect(await cspViolations(page)).toEqual([]);
});

test("Agora: save a place from a 'places' answer to my map", async ({ page }) => {
  await mockPlaces(page);
  await page.route("http://127.0.0.1:8765/api/meta", (r) => r.fulfill({ json: { ok: true } }));
  await page.route("http://127.0.0.1:8765/api/search", (r) => r.fulfill({ contentType: "application/x-ndjson", body: [
    { type: "sources", items: [{ id: 1, platform: "reddit", url: "https://reddit.com/r/marseille/1", title: "Cliff jumping" }] },
    { type: "answer", answer: { tldr: "Sormiou is the classic [1].", places: [
      { name: "Calanque de Sormiou", area: "Marseille, France", summary: "Deep water, 3-8 m rocks [1]", sources: [1], lat: 43.209, lon: 5.42, approx: true },
      { name: "Somewhere vague", area: "Provence" },
    ] } },
  ].map((x) => JSON.stringify(x)).join("\n") + "\n" }));
  await open(page, "/ask/");
  await page.getByPlaceholder(/Ask:/).fill("Best cliff diving near Marseille?");
  await page.getByRole("button", { name: "Ask", exact: true }).click();
  const places = page.getByTestId("agora-places");
  await expect(places).toContainText("Calanque de Sormiou");
  await expect(places).toContainText("no position");
  await places.getByRole("button", { name: "Save to my map" }).click();
  await expect(places.getByRole("button", { name: "✓ On my map" })).toBeDisabled();
  await page.waitForTimeout(1000); // memory is written to IndexedDB shortly after a change
  await page.goto("/map/?cat=swim");
  await expect(page.getByTestId("tip-list")).toContainText("Calanque de Sormiou");
  await expect(page.getByTestId("tip-list")).toContainText("Agora");
  await page.unrouteAll({ behavior: "ignoreErrors" }); // the map may still be reading a catalogue file
});
});

test.describe("garage families", () => {
  // the published catalogue may predate families: tag a few of its items so these tests don't depend on this week's build
  test.use({ serviceWorkers: "block" });
  test.beforeEach(async ({ page }) => {
    await page.route("**/data/cars/items.json*", async (route) => {
      const items = await (await route.fetch()).json();
      items.forEach((it: { title: string; meta?: Record<string, unknown> }, i: number) => {
        if (/Zonda|911/.test(it.title)) return; // the cars the other compare test uses
        if (i % 5 === 1) it.meta = { ...it.meta, family: "moto", kind: "model", hp: 120, kg: 190 };
        if (i % 5 === 2) it.meta = { ...it.meta, family: "air", kind: "model", seats: 4 };
      });
      Object.assign(items[1], { title: "Ducati Monster", subtitle: "Ducati · 1993" });
      items[1].meta = { ...items[1].meta, maker: "Ducati", aliases: ["Il Mostro"], hp: 99 };
      items[6].meta = { ...items[6].meta, hp: 200 }; // one motorbike in the top range, so the menu offers it
      await route.fulfill({ json: items });
    });
  });

  test("search: family chips, family filters and a nickname", async ({ page }) => {
    await open(page, "/discover/?d=cars");
    const fams = page.getByTestId("families");
    await expect(fams.locator("[data-family='moto']")).toBeVisible();
    await expect(fams.locator("[data-family='air']")).toBeVisible();
    await fams.locator("[data-family='moto']").click();
    await expect(page).toHaveURL(/f=moto/);
    await expect(page.getByTestId("spec-hp")).toBeVisible();
    await expect(page.getByTestId("spec-span")).toHaveCount(0); // wingspan is for aircraft
    await page.getByRole("searchbox").fill("mostro");
    await expect(page.locator("main article").first()).toContainText("Ducati Monster");
    await page.getByTestId("spec-hp").selectOption("50–100 hp");
    await expect(page.locator("main article").first()).toContainText("Ducati Monster");
    await page.getByTestId("spec-hp").selectOption("150 hp +");
    await expect(page.getByText("Nothing matches these filters.")).toBeVisible();
  });

  test("search: opens on car models, with the best ones by figure, and finds every family by name", async ({ page }) => {
    await open(page, "/discover/?d=cars");
    await expect(page.locator("h1")).toHaveText("Cars");
    const power = page.getByTestId("best-hp");
    await expect(power).toContainText("Most powerful");
    const figures = (await power.locator("p.text-accent").allTextContents()).map((x) => Number(x.replace(/[^\d.]/g, "")));
    expect(figures.length).toBeGreaterThan(5);
    expect(figures).toEqual([...figures].sort((a, b) => b - a));
    await power.getByRole("button", { name: "See all" }).click();
    await expect(page.getByTestId("best-hp")).toHaveCount(0);
    await expect(page.getByRole("combobox", { name: "Sort" })).toHaveValue("best:hp");
    await page.getByRole("searchbox").fill("mostro"); // a motorbike, looked for from the cars
    await expect(page.locator("main article").first()).toContainText("Ducati Monster");
    await expect(page.locator("h1")).toHaveText("Search");
  });

  test("home: one chip per family leads to its search", async ({ page }) => {
    await open(page, "/?d=cars");
    const nav = page.getByTestId("garage-families");
    await nav.locator("[data-family='air']").click();
    await expect(page).toHaveURL(/\/discover\/\?f=air/);
    await expect(page.getByTestId("families").locator("[data-family='air']")).toHaveAttribute("aria-checked", "true");
    await expect(page.getByTestId("spec-seats")).toBeVisible();
  });

  test("compare stays within one family", async ({ page }) => {
    await open(page, "/compare/?f=moto");
    await expect(page.locator("h1")).toContainText("Motorbikes");
    await page.getByTestId("compare-search").fill("Il Mostro");
    await page.locator("ul button").filter({ hasText: "Ducati Monster" }).first().click(); // the live catalogue may hold the real one too
    await expect(page.getByTestId("compare-table")).toContainText("Ducati Monster");
    await page.getByTestId("compare-search").fill("Zonda"); // a car: not offered next to a motorbike
    await expect(page.locator("ul button")).toHaveCount(0);
  });
});

test("sports: when ESPN doesn't answer, say so and let me retry", async ({ page }) => {
  let down = true;
  const when = new Date(Date.now() - 864e5).toISOString();
  const match = { id: "5", name: "PSG at OM", date: when, competitions: [{ id: "5", date: when, status: { type: { state: "post", shortDetail: "FT" } },
    competitors: [{ homeAway: "home", score: "1", team: { displayName: "Marseille" } }, { homeAway: "away", winner: true, score: "2", team: { displayName: "Paris Saint-Germain" } }] }] };
  await page.route("https://site.api.espn.com/apis/site/v2/**/scoreboard*", (r) => (down ? r.abort("failed") : r.fulfill({ json: { events: [match] } })));
  await open(page, "/sports/");
  await expect(page.getByTestId("sports-unavailable")).toBeVisible({ timeout: 30_000 }); // after the app's own retries
  down = false;
  await page.getByTestId("sports-unavailable").getByRole("button").click();
  await expect(page.getByText("Paris Saint-Germain").first()).toBeVisible();
});

test("library: tick a title you've seen, rate it, find it back, take it off", async ({ page }) => {
  await open(page, "/lists/?tab=library");
  const tiles = page.getByTestId("seen-tile");
  await expect(tiles.first()).toBeVisible();
  const poster = tiles.first().getByRole("button").first();
  const title = (await poster.getAttribute("aria-label"))!.split(":")[0];
  await poster.click();
  await expect(page.getByTestId("ticked")).toHaveText("1 title ticked");
  await expect(tiles.first()).toHaveAttribute("data-seen", "true"); // it stays where it was
  await page.getByRole("button", { name: "Rate (1)" }).click();
  await page.getByRole("button", { name: "Loved it" }).click();
  await page.getByRole("tab", { name: "What I've seen" }).click();
  await expect(page.getByTestId("library-stats")).toContainText(/1 (film|series)/);
  await expect(tiles).toHaveCount(1);
  await expect(tiles.first().getByRole("button").first()).toHaveAttribute("aria-label", new RegExp(title.slice(0, 6).replace(/[^\w ]/g, ".")));
  await expect(tiles.first().getByRole("button", { name: "Loved it" })).toHaveAttribute("aria-pressed", "true");
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export CSV" }).click();
  expect((await download).suggestedFilename()).toBe("cinegraph-library.csv");
});

test("sagas: find one, tick it whole, then take one title back", async ({ page }) => {
  await open(page, "/lists/?tab=sagas");
  await page.getByRole("searchbox").fill("the dark knight");
  const saga = page.getByTestId("saga").filter({ has: page.getByRole("heading", { name: "The Dark Knight", exact: true }) });
  await expect(saga).toContainText("0 of 3 seen");
  await saga.getByRole("button", { name: "I've seen them all" }).click();
  await expect(saga).toContainText("All 3 seen");
  await saga.getByTestId("seen-tile").first().getByRole("button").first().click();
  await expect(saga).toContainText("2 of 3 seen");
});

test("sub-genres filter the search and the poster wall", async ({ page }) => {
  const has = await page.request.get("/data/films/subgenres.json");
  test.skip(!has.ok(), "this catalogue was built before sub-genres existed");
  await open(page, "/discover/?d=films&sub=heist");
  await expect(page.getByTestId("active-filters")).toContainText("Heist");
  await expect(page.locator("main article").first()).toBeVisible();
  await page.getByTestId("subgenres").getByRole("button", { name: /^Mafia/ }).click();
  await expect(page).toHaveURL(/sub=heist%2Cmafia/);
  await page.getByTestId("film-filters").getByRole("button", { name: "Reset" }).click();
  await expect(page.getByTestId("active-filters")).toHaveCount(0);
  await open(page, "/swipe/?d=films");
  await page.getByTestId("swipe-filters").click();
  await page.getByTestId("subgenres").getByRole("button", { name: "Science fiction" }).click();
  await page.getByTestId("subgenres").getByRole("button", { name: /^Time travel/ }).click();
  await page.getByRole("button", { name: "Done" }).click();
  await expect(page.getByTestId("swipe-filters")).toHaveText(/Filters · 1/);
  await expect(page.getByTestId("seen-tile").first()).toBeVisible();
});

/** Made-up cards: the family's own never enter the repository. */
const card = (title: string, body: string, extra = "partage: famille") => `---
titre: ${title}
categorie: Entrées & apéritif
tags: [test]
origine: famille
portions: 4
version: 1.0
statut: à tester
${extra}
---

# ${title}

> Inventée pour les tests.

${body}

## Historique
- v1.0 — 2026-01-02 : première version.
`;
const CARDS = [
  { name: "soupe-de-la-lune.md", body: card("Soupe de la lune", "## Ingrédients\n- 2 ou 3 carottes\n- 40 g de beurre, 1 cube de bouillon\n\n## Étapes\n1. Éplucher.\n2. Cuire 20 à 25 min avec [[tarte-imaginaire]].") },
  { name: "tarte-imaginaire.md", body: card("Tarte imaginaire", "## Ingrédients\n- 200 g de farine\n\n## Étapes\n1. Cuire 1 h.", "partage: privé") },
];
for (const lang of ["en", "fr"] as const) {
  test.describe(`my recipes (${lang})`, () => {
    test.use({ locale: lang === "fr" ? "fr-FR" : "en-US" });
    const t = (en: string, fr: string) => (lang === "fr" ? fr : en);
    test("import, read, cook, improve, import again", async ({ page }) => {
      await open(page, "/my-recipes/");
      const files = (edit?: string) => CARDS.map((c) => ({ name: c.name, mimeType: "text/markdown", buffer: Buffer.from(edit ? c.body.replace("portions: 4", edit) : c.body) }));
      await page.getByTestId("cards-files").setInputFiles([...files(), { name: "INDEX.md", mimeType: "text/markdown", buffer: Buffer.from("# Index") }]);
      await expect(page.getByTestId("cards-report")).toContainText(t("2 added", "2 ajoutées"));
      await expect(page.getByTestId("cards-report")).toContainText("INDEX.md");
      await expect(page.locator("html")).toHaveAttribute("data-space", "recipes");
      await page.getByRole("searchbox").fill("eplucher");
      await page.getByRole("link", { name: /Soupe de la lune/ }).click();
      const c = page.getByTestId("card");
      await expect(c.getByRole("heading", { level: 1 })).toHaveText("Soupe de la lune");
      await expect(page.getByTestId("allergens")).toContainText(t("dairy", "lait"));
      await expect(page.getByTestId("allergens")).toContainText("cube de bouillon"); // said to be unknown, not left out
      await c.getByRole("button", { name: "×2", exact: true }).click();
      await expect(c).toContainText("4 ou 6 carottes");
      await expect(page.getByTestId("linked")).toContainText("Tarte imaginaire");
      expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
      // cook it, and say it's the right one
      await page.getByRole("button", { name: t("I cooked it", "Je l'ai cuisinée") }).click();
      await page.getByTestId("cook-log").getByRole("textbox").fill("plus de sel");
      await page.getByTestId("cook-log").getByRole("checkbox").check();
      await page.getByTestId("cook-log").getByRole("button", { name: t("Save", "Enregistrer") }).click();
      await expect(page.getByTestId("cook-log")).toContainText("plus de sel");
      await expect(c.getByText("validée", { exact: true })).toBeVisible();
      // improve it
      await page.getByRole("button", { name: t("Improve this recipe", "Améliorer cette recette") }).click();
      const editor = page.getByTestId("card-editor");
      await editor.getByLabel("Ingrédients").fill("- 5 carottes");
      await editor.getByLabel(lang === "fr" ? /Ce qui change/ : /What changes/).fill("plus de carottes");
      await editor.getByRole("button", { name: t("Save this version", "Enregistrer cette version") }).click();
      await expect(c).toContainText("v1.1");
      await expect(c).toContainText("10 carottes"); // still ×2
      await expect(page.getByTestId("versions").getByRole("listitem")).toHaveCount(2);
      // the files changed too: yours stays, nothing is duplicated, the note is still there
      await c.getByRole("link", { name: new RegExp(t("My recipes", "Mes recettes")) }).click();
      await page.getByTestId("cards-files").setInputFiles(files("portions: 6"));
      await expect(page.getByTestId("cards-report")).toContainText(t("0 added, 1 updated", "0 ajoutées, 1 mises à jour"));
      await page.getByRole("link", { name: /Soupe de la lune/ }).click();
      await expect(c).toContainText("carottes");
      await expect(page.getByTestId("cook-log")).toContainText("plus de sel");
      await expect(page.getByTestId("versions").getByRole("listitem")).toHaveCount(3);
      expect(await cspViolations(page)).toEqual([]);
    });
  });
}

test.describe("whole cast", () => {
  // the app's service worker would fetch the credits itself, past the page's mocks
  test.use({ serviceWorkers: "block" });

  test("film page: cast and crew are apart, the whole cast unfolds, small parts have a page", async ({ page }) => {
    const cast = Array.from({ length: 30 }, (_, i) => [900000 + i, `Actor Number${i}`, `Role ${i}`, null]);
    const crew = [[525, "Christopher Nolan", "Director, Writer, Producer", null], [900101, "Ann Light", "Cinematography", null]];
    await page.route("**/data/manifest.json*", async (r) => {
      const m = await (await r.fetch()).json();
      m.domains.films.credit_shards = 4;
      await r.fulfill({ json: m });
    });
    await page.route("**/data/films/credits/*.json*", (r) => r.fulfill({ json: { 3472: { cast, crew } } }));
    await page.route("https://query.wikidata.org/**", (r) => r.fulfill({ json: { results: { bindings: [] } } }));
    await open(page, "/item/?k=films%3A3472");
    const people = page.getByTestId("cast").getByRole("listitem");
    await expect(people).toHaveCount(14);
    await page.getByRole("button", { name: "Show the whole cast (30)" }).click();
    await expect(people).toHaveCount(30);
    const team = page.getByTestId("crew");
    await expect(team.locator("dt")).toHaveText(["Director", "Writer", "Producer", "Cinematography"]);
    await expect(page.getByTestId("cast")).not.toContainText("Ann Light");
    await team.getByRole("link", { name: "Ann Light" }).click();
    await expect(page.locator("h1")).toHaveText("Ann Light");
    await expect(page.locator("main article")).toHaveCount(1); // the film the link came from
  });
});

test.describe("nearly every film", () => {
  test.use({ serviceWorkers: "block" });
  const ID = 900001; // shard 1 of 4
  const NOLAN = { id: ID, k: "movie", t: "Quuxville Nights", y: 2028, d: "2028-03-01", vc: 12, rt: 95, g: ["Drama"], ov: "A night in Quuxville.", x: { tm: 990001 },
    cast: [[900000, "Ann Light", "Mary", null]], crew: [[525, "Christopher Nolan", "Director", null]] };

  /** What the pipeline adds for one little-known film by Christopher Nolan. */
  async function mockWide(page: Page) {
    const names = (await (await page.request.get("/data/films/people.json")).json()) as string[];
    const nolan = names.indexOf("Christopher Nolan");
    const row = [ID, 0, NOLAN.t, "Les Nuits de Quuxville", NOLAN.y, NOLAN.vc, 0, 0];
    await page.route("https://query.wikidata.org/**", (r) => r.fulfill({ json: { results: { bindings: [] } } }));
    await page.route("**/data/manifest.json*", async (r) => {
      const m = await (await r.fetch()).json();
      Object.assign(m.domains.films, { wide: 1, wide_shards: 4, filmo_shards: 4 });
      await r.fulfill({ json: m });
    });
    await page.route("**/data/films/search/*.json.gz*", (r) => (/s_(quu|nig|nui)\.json/.test(r.request().url()) ? r.fulfill({ json: [row] }) : r.fulfill({ status: 404, body: "" })));
    await page.route("**/data/films/wide/*.json.gz*", (r) => r.fulfill({ body: gzipSync(JSON.stringify({ [ID]: { ...NOLAN, pi: { 525: nolan } } })) }));
    await page.route("**/data/films/filmo/*.json.gz*", (r) => r.fulfill({ json: { 525: [[...row, "Director", 990001]] } }));
    await page.route("**/data/films/upcoming.json*", (r) => r.fulfill({ json: { titles: [], seasons: [], wide: [
      { id: ID, k: "movie", t: NOLAN.t, y: NOLAN.y, d: NOLAN.d, g: NOLAN.g, p: [[nolan, "Director"]] }] } }));
  }

  test("a little-known title is found, opened, rated and kept in the library", async ({ page }) => {
    await mockWide(page);
    await open(page, "/discover/?d=films");
    await page.getByRole("searchbox").fill("quuxville");
    await page.getByTestId("wide-results").getByRole("link", { name: /Quuxville Nights/ }).click();
    await expect(page.locator("h1")).toHaveText("Quuxville Nights");
    await expect(page.getByText("A night in Quuxville.")).toBeVisible();
    await expect(page.getByTestId("cast")).toContainText("Ann Light");
    await page.evaluate(() => {
      const w = window as unknown as { __saved: number };
      w.__saved = 0;
      window.addEventListener("cinegraph:saved", () => w.__saved++);
    });
    await page.getByRole("button", { name: "4 stars", exact: true }).click();
    await page.waitForFunction(() => (window as unknown as { __saved: number }).__saved > 0);
    await page.goto("/lists/?tab=library"); // a fresh start: the title is fetched again because it was rated
    await page.getByRole("tab", { name: "What I've seen" }).click();
    await expect(page.getByText("Quuxville Nights").first()).toBeVisible();
  });

  test("a director's page lists their whole career; their next film reaches the home page once followed", async ({ page }) => {
    await mockWide(page);
    await open(page, "/discover/?d=films");
    await page.getByRole("searchbox").fill("christopher nolan");
    await page.getByTestId("people-results").getByText("Christopher Nolan").click();
    await expect(page.getByTestId("wide-title").filter({ hasText: "Quuxville Nights" })).toBeVisible();
    await page.getByTestId("follow").click();
    await expect(page.getByTestId("follow")).toHaveText(/Following/);
    await page.getByRole("link", { name: "Home" }).filter({ visible: true }).first().click();
    const release = page.getByTestId("feed").getByTestId("feed-item").filter({ hasText: "Quuxville Nights" });
    await expect(release).toContainText("Directed by Christopher Nolan");
    await release.getByRole("button", { name: "Add to my list" }).click();
    await expect(release.getByRole("button", { name: "Remove from my list" })).toBeVisible();
  });
});

test("people: found by last name, without accents or with a typo, then followed", async ({ page }) => {
  await open(page, "/people/");
  const box = page.getByRole("searchbox");
  for (const q of ["cuaron", "vilneuve"]) {
    await box.fill(q);
    await expect(page.getByTestId("people-found").getByRole("listitem").first()).toContainText(q === "cuaron" ? "Alfonso Cuarón" : "Denis Villeneuve");
  }
  await page.evaluate(() => {
    const w = window as unknown as { __saved: number };
    w.__saved = 0;
    window.addEventListener("cinegraph:saved", () => w.__saved++);
  });
  await page.getByRole("button", { name: "Follow Denis Villeneuve" }).click();
  await box.fill("");
  await expect(page.getByTestId("people-followed")).toContainText("Denis Villeneuve");
  await expect(page.locator("main article").first()).toBeVisible(); // his films, not answered yet
  await page.waitForFunction(() => (window as unknown as { __saved: number }).__saved > 0);
  await page.reload();
  await page.getByRole("button", { name: "Unfollow Denis Villeneuve" }).click();
  await expect(page.getByTestId("people-followed")).toHaveCount(0);
});

test("Agora: the page says how to start it, then notices it is up", async ({ page }) => {
  let up = false;
  await page.route("http://127.0.0.1:8765/**", (r) => (up ? r.fulfill({ json: { ready: null, hint: "no model" } }) : r.abort()));
  await open(page, "/ask/");
  const panel = page.getByTestId("ask-people");
  await expect(panel).toContainText("start.cmd");
  up = true;
  await expect(panel).toContainText("Agora is ready");
  await expect(panel).toContainText("claude auth login");
});

test("a device link is never followed without a yes, and names the account", async ({ page }) => {
  const calls: string[] = [];
  await page.route("https://api.github.com/**", (r) => {
    calls.push(`${r.request().method()} ${new URL(r.request().url()).pathname}`);
    return r.fulfill({ json: r.request().url().endsWith("/user") ? { login: "someone-else" } : { files: {} } });
  });
  const link = `/settings/#sync=${Buffer.from(JSON.stringify({ t: "ghp_test", g: "abc123" })).toString("base64")}`;
  await open(page, link);
  const box = page.getByTestId("question");
  await expect(box).toContainText("someone-else");
  expect(page.url()).not.toContain("sync=");
  await box.getByRole("button", { name: "Cancel" }).click();
  await expect(box).toBeHidden();
  await page.waitForTimeout(500);
  expect(calls).toEqual(["GET /user"]);
});

test("two tabs keep each other's answers", async ({ page, context }) => {
  const other = await context.newPage();
  await open(page, "/swipe/?d=films");
  await open(other, "/swipe/?d=films");
  const tick = async (p: Page, n: number) => {
    const tile = p.getByTestId("seen-tile").nth(n);
    await expect(tile).toBeVisible({ timeout: 30_000 });
    await tile.getByRole("button").first().click();
    await expect(tile).toHaveAttribute("data-seen", "true");
  };
  await tick(page, 0);
  await tick(other, 1);
  await tick(page, 2);
  const answers = () => page.evaluate(() => new Promise<number>((res) => {
    const r = indexedDB.open("cinegraph");
    r.onsuccess = () => {
      const g = r.result.transaction("kv").objectStore("kv").get("state");
      g.onsuccess = () => res(Object.keys(g.result?.feedback ?? {}).length);
    };
  }));
  await expect.poll(answers).toBeGreaterThanOrEqual(3);
});

test("a second visit shows your last picks while the catalogue is still loading", async ({ page }) => {
  await page.goto("/");
  const lead = page.locator("main h1").first();
  await expect(lead).toBeVisible({ timeout: 20_000 });
  await expect.poll(() => page.evaluate(() => !!localStorage.getItem("cinegraph:picks"))).toBe(true);
  const title = await lead.textContent();
  await page.context().route("**/catalog.core.json*", async (r) => { await new Promise((ok) => setTimeout(ok, 6000)); await r.continue(); });
  await page.evaluate(async () => { for (const k of await caches.keys()) await caches.delete(k); });
  await page.goto("/");
  await expect(page.locator("main article").first()).toBeVisible({ timeout: 5000 });
  await expect(page.locator("main h1").first()).toHaveText(title!);
});

test.describe("without the service worker, which would fetch the missing file itself", () => {
  test.use({ serviceWorkers: "block" });
  test("a page that couldn't load says so and starts again", async ({ page }) => {
    let down = true;
    await page.route("**/data/films/catalog.core.json*", (r) => (down ? r.abort() : r.continue()));
    await page.goto("/discover/?d=films");
    await expect(page.getByTestId("load-error")).toBeVisible();
    down = false;
    await page.getByTestId("load-error").getByRole("button").click();
    await expect(page.locator("main article").first()).toBeVisible();
  });
});

test("the app opens without a connection once visited", async ({ page, context }) => {
  await page.goto("/");
  await expect(page.locator("main article").first()).toBeVisible({ timeout: 20_000 });
  await page.evaluate(() => navigator.serviceWorker.ready);
  await expect.poll(() => page.evaluate(async () => !!(await caches.match("/discover/"))), { timeout: 30_000 }).toBe(true);
  await page.goto("/discover/?d=films"); // this time through the worker, which keeps the catalogue
  await expect(page.locator("main article").first()).toBeVisible({ timeout: 20_000 });
  await context.setOffline(true);
  await page.goto("/discover/?d=films");
  await expect(page.locator("main article").first()).toBeVisible({ timeout: 20_000 });
  await context.setOffline(false);
});
