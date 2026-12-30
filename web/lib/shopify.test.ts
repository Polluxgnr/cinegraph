import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CSP } from "./csp";
import { CATALOG, PROFILE, readPage, sameProduct, shopNow } from "./shopify";

const product = (id: string, v: object = {}) => ({
  id, title: `Hoodie ${id}`, media: [{ type: "model_3d", url: "https://cdn.example/x.glb" }, { type: "image", url: "https://cdn.example/x.jpg" }],
  variants: [{ url: `https://shop.example/products/${id}?variant=1&_gsid=abc`, price: { amount: 9990, currency: "EUR" }, ...v }],
});
const answer = (products: unknown[], rest: object = {}) => ({ result: { structuredContent: { products, ...rest } } }) as Parameters<typeof readPage>[0];

describe("reading the catalogue's answer", () => {
  it("gives the piece with its price, photo and untouched link", () => {
    const page = readPage(answer([product("a", { list_price: { amount: 12000, currency: "EUR" } })], { pagination: { has_next_page: true, cursor: "c2" } }));
    expect(page).toEqual({ known: true, next: "c2", pieces: [{ id: "a", title: "Hoodie a", url: "https://shop.example/products/a?variant=1&_gsid=abc", image: "https://cdn.example/x.jpg", price: 99.9, before: 120, currency: "EUR" }] });
  });
  it("knows a yen has no cents, and a price that hasn't dropped isn't a sale", () => {
    const [p] = readPage(answer([product("a", { price: { amount: 12000, currency: "JPY" }, list_price: { amount: 12000, currency: "JPY" } })])).pieces;
    expect([p.price, p.before]).toEqual([12000, undefined]);
  });
  it("asks Shopify's image host for a photo the size of the card", () => {
    const x = { ...product("a"), media: [{ type: "image", url: "https://cdn.shopify.com/s/files/1/a.jpg?v=3" }] };
    expect(readPage(answer([x])).pieces[0].image).toBe("https://cdn.shopify.com/s/files/1/a.jpg?v=3&width=600");
  });
  it("never shows other shops' pieces when the shop isn't on Shopify", () => {
    expect(readPage(answer([product("a")], { messages: [{ code: "shop_filter_unresolved" }] }))).toEqual({ pieces: [], next: null, known: false });
  });
  it("drops what can't be opened safely, keeps a piece without a price", () => {
    const { pieces } = readPage(answer([product("a", { url: "javascript:alert(1)" }), product("b", { url: undefined }), { id: "c", title: "No variant" }, product("d", { price: undefined })]));
    expect(pieces.map((p) => [p.id, p.price, p.currency])).toEqual([["d", undefined, undefined]]);
  });
  it.each([{ error: { code: -32000 } }, { result: { isError: true } }, {}])("says so when there is no answer: %j", (x) => {
    expect(() => readPage(x)).toThrow();
  });
});

describe("asking the catalogue", () => {
  const ask = vi.fn();
  beforeEach(() => { vi.useFakeTimers(); ask.mockReset().mockImplementation(async () => new Response(JSON.stringify(answer([product("a")])))); vi.stubGlobal("fetch", ask); });
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

  it("asks for one shop, ten pieces, and forgets the prices after ten minutes", async () => {
    await shopNow("one.example", "hoodie");
    await shopNow("one.example", "hoodie");
    expect(ask).toHaveBeenCalledTimes(1);
    const { catalog } = JSON.parse(ask.mock.calls[0][1].body).params.arguments;
    expect(ask.mock.calls[0][1].headers).toBeUndefined(); // any header of ours brings the preflight the catalogue fails
    expect(catalog).toMatchObject({ query: "hoodie", filters: { shops: ["one.example"] }, pagination: { limit: 10 } });
    vi.advanceTimersByTime(10 * 60_000);
    await shopNow("one.example", "hoodie");
    expect(ask).toHaveBeenCalledTimes(2);
  });
  it("doesn't remember a refusal", async () => {
    ask.mockResolvedValueOnce(new Response("", { status: 429 }));
    await expect(shopNow("two.example")).rejects.toThrow("429");
    expect((await shopNow("two.example")).pieces).toHaveLength(1);
  });
  it("is let through by the security policy, with a profile that declares the search", () => {
    expect(CSP.split("; ").find((x) => x.startsWith("connect-src"))).toContain(new URL(CATALOG).origin);
    const file = PROFILE.split("@main/web/")[1];
    const profile = JSON.parse(readFileSync(file, "utf-8"));
    expect(Object.keys(profile.ucp.capabilities)).toContain("dev.ucp.shopping.catalog.search");
    expect(profile.ucp.services["dev.ucp.shopping"][0].transport).toBe("mcp"); // without these two: "profile_malformed", and no pieces at all
    expect(profile.ucp.payment_handlers).toEqual({}); // this site takes no payment
  });
});

it("recognises a product whatever its link carries", () => {
  expect(sameProduct("https://a.example/products/x?_gsid=1", "https://a.example/products/x?_gsid=2")).toBe(true);
  expect(sameProduct("https://a.example/products/x", "https://a.example/products/y")).toBe(false);
  expect(sameProduct(undefined, "https://a.example/products/x")).toBe(false);
});
