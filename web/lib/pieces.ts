/**
 * What a piece of clothing is: a hoodie, a coat, a ring. Shops name their types each in their own way ("Haut - Long",
 * "BOTTOMS", "PF26", nothing at all), so the type is read from the shop's word first, then from the piece's name.
 */
import { euros } from "./format";
import { t as translate } from "./i18n";
import type { Entity } from "./types";

export type PieceType =
  | "tshirts" | "sweats" | "knitwear" | "shirts" | "jackets" | "coats" | "jeans" | "trousers" | "shorts" | "skirts" | "sneakers" | "shoes"
  | "bags" | "headwear" | "jewellery" | "eyewear" | "swimwear" | "underwear" | "accessories" | "fragrance" | "boards" | "home" | "other";

/** Every type in the order the app shows them, by the shelf it is on. */
export const TYPES: { id: PieceType; label: string; shelf: string; search: string }[] = [
  { id: "tshirts", label: "T-shirts & tanks", shelf: "Tops", search: "t-shirt" },
  { id: "sweats", label: "Hoodies & sweats", shelf: "Tops", search: "hoodie" },
  { id: "knitwear", label: "Knitwear", shelf: "Tops", search: "knit" },
  { id: "shirts", label: "Shirts & polos", shelf: "Tops", search: "shirt" },
  { id: "jackets", label: "Jackets", shelf: "Outerwear", search: "jacket" },
  { id: "coats", label: "Coats & puffers", shelf: "Outerwear", search: "coat" },
  { id: "jeans", label: "Jeans", shelf: "Bottoms", search: "jeans" },
  { id: "trousers", label: "Trousers", shelf: "Bottoms", search: "pants" },
  { id: "shorts", label: "Shorts", shelf: "Bottoms", search: "shorts" },
  { id: "skirts", label: "Skirts & dresses", shelf: "Bottoms", search: "dress" },
  { id: "sneakers", label: "Sneakers", shelf: "Shoes", search: "sneakers" },
  { id: "shoes", label: "Shoes & boots", shelf: "Shoes", search: "shoes" },
  { id: "bags", label: "Bags & wallets", shelf: "Accessories", search: "bag" },
  { id: "headwear", label: "Caps & hats", shelf: "Accessories", search: "cap" },
  { id: "jewellery", label: "Jewellery", shelf: "Accessories", search: "ring" },
  { id: "eyewear", label: "Eyewear", shelf: "Accessories", search: "sunglasses" },
  { id: "swimwear", label: "Swimwear", shelf: "Accessories", search: "swim" },
  { id: "underwear", label: "Socks & underwear", shelf: "Accessories", search: "socks" },
  { id: "accessories", label: "Other accessories", shelf: "Accessories", search: "belt" },
  { id: "fragrance", label: "Fragrance", shelf: "Not worn", search: "parfum" },
  { id: "boards", label: "Boards", shelf: "Not worn", search: "deck" },
  { id: "home", label: "Home & objects", shelf: "Not worn", search: "" },
  { id: "other", label: "Unsorted", shelf: "Not worn", search: "" },
];
const INFO = new Map(TYPES.map((t) => [t.id, t]));
export const typeLabel = (t: string) => INFO.get(t as PieceType)?.label ?? t;
export const isPieceType = (t: string | null | undefined): t is PieceType => !!t && INFO.has(t as PieceType);

// The first line that matches wins, so the narrow words come before the wide ones: "sweatpants" before "sweat",
// "shirt jacket" before "shirt". Letters with accents are folded before matching.
const w = (words: string) => new RegExp(`(?:^|[^a-z0-9])(?:${words})(?=$|[^a-z0-9])`);
const NARROW: [PieceType, RegExp][] = [
  ["other", w("stickers?|sticker pack|clothing pattern.*")],
  ["bags", w("[a-z]*bags?|[a-z]+packs?|sling pack|totes?|backpacks?|pouch|pouches|wallets?|purses?|sacs?|sacoches?|cabas|besace|card ?(holders?|sleeves?)|porte-cartes?|bolsos?|leather goods")],
  ["headwear", w("caps?|snapbacks?|hats?|beanies?|skull(y|ies)|headwear|bobs?|berets?|visors?|balaclavas?|shiesty|[56][- ]panel|9(?:forty|fifty|twenty)|59fifty|casquettes?|bonnets?|chapeaux?|gorras?|trucker")],
  ["eyewear", w("sunglass(es)?|glasses|eyewear|optical|goggles|lunettes")],
  ["fragrance", w("fragrances?|parfums?|perfumes?|eau de (parfum|toilette|cologne)|cologne|deluxe cart|sample cart|discovery set|candles?|bougies?|incense|encens|diffus(er|eur)s?|molded wax")],
  ["jewellery", w("jewell?e?ry|rings?|necklaces?|chains?|bracelets?|earrings?|pendants?|signets?|bijoux|bagues?|colliers?|chaines?|boucles? d'oreilles?")],
  ["boards", w("(skate|surf|snow|long)?boards?|decks?|planches?|(skate )?wheels|griptape|grip tape")],
  ["swimwear", w("swim[a-z]*|bikinis?|boardshorts?|board shorts?|boardies|one[- ]piece|maillots? de bain|(haut|bas) de maillot|triangle (top|bikini)|trikini|rash ?guards?|wetsuits?")],
  ["underwear", w("socks?|chaussettes?|boxers?|briefs?|underwear|bras?|bralettes?|calecons?|slips?(?! (case|on))|culottes?|lingerie|tights|collants?")],
  ["coats", w("[a-z]*coats?|parkas?|puffers?|down (jackets?|vests?)|doudounes?|manteaux?|duffle|trench|cabans?|peacoats?|chaquetones?")],
  ["jackets", w("[a-z]*jackets?|jkt|jacks?|vests?|gilets?|bombers?|blousons?|vestes?|anoraks?|windbreakers?|coupe-vent|blazers?|overshirts?|surchemises?|vareuses?|outerwear|(hard|soft)?shell|varsity|chaquetas?|light shell")],
  ["shorts", w("[a-z]*shorts|jorts?|bermudas?|short(?![- ]?(sleeves?|slv))|bas - court")],
  ["skirts", w("(mini|midi|maxi)?[- ]?(skirts?|skorts?)|[a-z]*dress(es)?|jupes?|robes?|gowns?|bodysuits?|combinaisons?|jumpsuits?|overalls?|salopettes?")],
  ["jeans", w("jeans?|denim (pants?|trousers?)|(pants?|trousers?) in .*denim|selvedge")],
  ["trousers", w("[a-z]*pants?|trousers?|joggers?|joggings?|chinos?|cargos?|slacks|leggings?|tracksuits?|suits?|pantal[a-z]*|sweat bottoms?|bas - long|tailoring pts")],
  ["knitwear", w("knit[a-z]*|sweaters?|jumpers?|cardigans?|pull(s|overs?)?|cashmere|mohair|maille|tricots?|turtlenecks?|cols? roules?")],
  ["sweats", w("hood(ie|ies|y|s)|hooded.*|sweat ?shirts?|sweats?|sweat tops?|crew ?necks?|quarter[- ]zip|half[- ]zip|zip[- ](hood|up)|fleeces?|polaires?|sudaderas?|molletons?")],
  ["tshirts", w("t[- ]?shirts?|tee[- ]?shirts?|tees?|tanks?|tank tops?|long ?sleeves?|longsleeves?|l/s|s/s|jerseys?|thermals?|base layers?|baby ?tee|debardeurs?|marinieres?|camisetas?|crop tops?")],
  ["shirts", w("[a-z]*shirts?|chemises?|chemisiers?|blouses?|polos?|rugby|flannels?|button[- ]?(up|down)s?|camisas?")],
  ["sneakers", w("sneakers?|trainers?|dunk|air (?:force|max|jordan)|jordan \\d+|new balance|running shoes?|baskets?|skate shoes?|gt-\\d{4}|xt-\\d|samba|gel-[a-z]+|old skool|zapatillas?")],
  ["shoes", w("shoes?|boots?|loafers?|slides?|mules?|clogs?|sandals?|sandales?|derby|derbies|oxfords?|richelieus?|bateaux?|mocassins?|moccasins?|bott(e|es|ines?)|chaussures?|espadrilles?|slippers?|chaussons?|heels?|tongs")],
  ["home", w("home.*|towels?|serviettes?|torchons?|blankets?|rugs?|mugs?|teapots?|tables?|consoles?|shel(f|ves)|pedestals?|cushions?|posters?|pillows?|coussins?|desk|hangers?|book ?(ends?|stands?)|(media|laptop) stand|(pint )?glass|cups?|ornements?|puzzles?|tents?|ceramics?|decoration|boule en verre|allumettes|cirage|pommadier|books?|zines?|vinyls?|keycaps?|playmats?")],
  ["accessories", w("belts?|ceintures?|scar(f|ves)|echarpes?|foulards?|bandanas?|gloves?|gants?|ties?|cravates?|key ?chains?|key ?rings?|porte[- ]cles?|lanyards?|laces|lacets|umbrellas?|watch(es)?|carabiners?|mousquetons?|(phone |glasses |hunter |slip )?cases?|velcro|straps?")],
];
// a whole department: used when neither the type nor the name is more precise
const WIDE: [PieceType, RegExp][] = [
  ["sweats", w("haut - long")],
  ["trousers", w("bottoms?|bas|homme\\|pantalons|ボトムス")],
  ["tshirts", w("tops?|hauts?|haut - court|カットソー")],
  ["jeans", w("denim")],
  ["sneakers", w("footwear|runners?")],
  ["accessories", w("accessor[a-z]*|accessoires?")],
];
const JAPANESE: [PieceType, RegExp][] = [
  ["tshirts", /Tシャツ|カットソー/], ["sweats", /スウェット|パーカー/], ["jackets", /アウター|ジャケット/], ["trousers", /ボトムス|パンツ/],
  ["shoes", /シューズ/], ["headwear", /帽子|キャップ/], ["shirts", /シャツ/], ["knitwear", /ニット/], ["bags", /バッグ/], ["accessories", /グッズ/],
];

const fold = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
const first = (rules: [PieceType, RegExp][], s: string) => rules.find(([, re]) => re.test(s))?.[0];

/** The type of a piece from the shop's own word for it and its name; "other" when neither tells. */
export function pieceType(kind: string, name: string): PieceType {
  const k = fold(kind), n = fold(name);
  return first(NARROW, k) ?? first(JAPANESE, kind) ?? first(NARROW, n) ?? first(WIDE, k) ?? first(WIDE, n) ?? "other";
}

/** The wide family the taste model learns from (the tags of the catalogue): a hoodie teaches it about tops. */
const FAMILY: Partial<Record<PieceType, string>> = {
  tshirts: "tops", sweats: "tops", knitwear: "tops", shirts: "tops", jackets: "outerwear", coats: "outerwear", jeans: "pants", trousers: "pants", shorts: "pants", skirts: "pants",
  headwear: "accessories", jewellery: "accessories", swimwear: "accessories", underwear: "accessories", boards: "other", home: "other",
};
export const familyTag = (t: PieceType) => FAMILY[t] ?? t;
// and back, for a piece whose name tells nothing: the most common type of its family
const OF_FAMILY: Record<string, PieceType> = { outerwear: "jackets", tops: "tshirts", pants: "trousers" };
const known = new WeakMap<object, PieceType>();

/** The brand's name says nothing of the piece ("Neighborhood" has a hood in it, "Rings By Blake" makes chains too). */
const ownName = (e: Entity, brand: string) => (e.title.toLowerCase().startsWith(brand.toLowerCase()) ? e.title.slice(brand.length) : e.title);

export function typeOf(e: Entity): PieceType {
  let t = known.get(e);
  if (!t) {
    const m = e.item?.meta ?? {};
    const word = typeof m.type === "string" ? m.type : "";
    if (!m.from_shop && isPieceType(word)) t = word; // the type you chose when you added it
    else {
      // pieces exported before `type` existed have the shop's word in their text: "Title. Hoodies. tops by Brand."
      const kind = word || (m.from_shop && e.item?.text?.startsWith(`${e.title}. `) ? e.item.text.slice(e.title.length + 2).split(". ")[0] : "");
      t = pieceType(kind, ownName(e, typeof m.brand === "string" ? m.brand : ""));
      const family = t === "other" ? e.tags.find((x) => OF_FAMILY[x] || isPieceType(x)) : undefined;
      if (family) t = OF_FAMILY[family] ?? (family as PieceType);
    }
    known.set(e, t);
  }
  return t;
}

export const isPiece = (e: Entity) => e.tags.includes("piece");
export const brandOf = (e: Entity): string | undefined => (typeof e.item?.meta?.brand === "string" ? e.item.meta.brand : undefined);
/** "Hoodies & sweats · Scuffers" under a piece; what it came with for anything else. */
export const lineOf = (e: Entity) => (isPiece(e) && brandOf(e) ? `${translate(typeLabel(typeOf(e)))} · ${brandOf(e)}` : e.subtitle);
export const onSale = (e: Entity) => typeof e.item?.meta?.before === "number";
export const soldOut = (e: Entity) => e.item?.meta?.sold_out === true;
export const isRecent = (e: Entity, now = Date.now()) => !!e.date && now - Date.parse(e.date) < 45 * 864e5;

/** Price ranges people think in, in euros: [label, from, to). */
export const PRICES: [string, number, number][] = [["< €50", 0.01, 50], ["€50–100", 50, 100], ["€100–200", 100, 200], ["€200–500", 200, 500], ["€500 +", 500, 1e9]];
export function inPrice(e: Entity, range: string): boolean {
  const r = PRICES.find(([n]) => n === range);
  const p = euros(e.item?.meta);
  return !!r && p >= r[1] && p < r[2];
}

/** The shelves, in display order. A shelf's name works as a type wherever a type is asked for. */
export const SHELVES = [...new Set(TYPES.map((t) => t.shelf))];
export const shelfOf = (t: string | null) => (t && SHELVES.includes(t) ? t : INFO.get(t as PieceType)?.shelf ?? null);
const onShelf = (e: Entity, t: string) => typeOf(e) === t || INFO.get(typeOf(e))!.shelf === t;

export interface PieceFilter { brand?: string | null; type?: string | null; price?: string | null; sale?: boolean; fresh?: boolean; stock?: boolean }

/** Does this piece fit? `but` leaves one filter out, to count what each of its choices would give. */
export const fits = (e: Entity, f: PieceFilter, but?: keyof PieceFilter): boolean =>
  isPiece(e) && (but === "brand" || !f.brand || brandOf(e) === f.brand) && (but === "type" || !f.type || onShelf(e, f.type)) && (but === "price" || !f.price || inPrice(e, f.price))
  && (!f.sale || onSale(e)) && (!f.fresh || isRecent(e)) && (!f.stock || !soldOut(e));

/** How many pieces each choice would leave, given the other filters. */
export function countBy<K extends string>(list: Entity[], key: (e: Entity) => K | undefined): Map<K, number> {
  const c = new Map<K, number>();
  for (const e of list) { const k = key(e); if (k) c.set(k, (c.get(k) ?? 0) + 1); }
  return c;
}
