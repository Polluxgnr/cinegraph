import { describe, expect, it } from "vitest";
import { euros, fmtPrice, priceOf, shopPrice } from "./format";
import { itemFacts } from "./text";

const plain = (s: string) => s.replace(/[\u00a0\u202f]/g, " ");

describe("prices", () => {
  it("never writes a dollar price as euros", () => {
    expect(plain(priceOf({ price: 44, currency: "USD" }))).toMatch(/\$|US/);
    expect(plain(priceOf({ price: 44, currency: "USD" }))).not.toContain("€");
    expect(euros({ price: 44, currency: "USD" })).toBe(0);
  });
  it("shows a converted price with the shop's own beside it", () => {
    const meta = { price: 41.27, currency: "EUR", shop_price: 44, shop_currency: "USD" };
    expect(euros(meta)).toBe(41.27);
    expect(plain(priceOf(meta))).toContain("41");
    expect(plain(itemFacts({ domain: "brands", item: { meta } }).join())).toMatch(/41.*\(.*44.*\)/);
    expect(shopPrice({ price: 41 })).toBe("");
  });
  it("copes with no price and with a currency nobody knows", () => {
    expect(priceOf({})).toBe("");
    expect(priceOf(undefined)).toBe("");
    expect(fmtPrice(12, false, "euros")).toBe("12 euros");
  });
});
