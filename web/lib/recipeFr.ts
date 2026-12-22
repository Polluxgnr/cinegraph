/**
 * Reading a recipe written in French: durations, quantities you can scale, and allergens.
 * Such cards write "7 ou 8 navets", "≈ 330 g de riz", "Nappage : 15 g de miel, 5 cl d'eau", "1 h 30 à 2 h".
 */
import { plain } from "./cards";
import { type Allergen, ALLERGENS } from "./recipe";

// ------------------------------------------------------------------ durations
const NUM = String.raw`\d+(?:[.,]\d+)?`;
const DUR = new RegExp(String.raw`(?<![\d,.])(${NUM})\s*(h(?:eures?)?|min(?:utes?)?|s(?:ec(?:ondes?)?)?)(?![\p{L}])(?:\s*(\d{1,2})(?!\s*(?:h|°|g\b|cl|ml|cs|cc|min\s*\d))(?:\s*min(?:utes?)?)?(?![\p{L}\d]))?`, "giu");
// (not the 30 of "1 h 30 à 2 h")
const SPAN = new RegExp(String.raw`(?<![\d,.]|h\s*|heures?\s*)(${NUM})\s*(?:-|–|à|ou)\s*(?=${NUM}\s*(?:h(?:eures?)?|min(?:utes?)?|s(?:ec(?:ondes?)?)?)(?![\p{L}]))`, "giu");

/** Minutes named in a step; the longer end of a range ("20 à 25 min" is 25, "1 h 30 à 2 h" is 120). */
export function durationsFr(text: string): number[] {
  const found: { from: number; to: number; m: number }[] = [];
  for (const x of text.replace(SPAN, (s) => " ".repeat(s.length)).matchAll(DUR)) {
    const v = parseFloat(x[1].replace(",", "."));
    const u = x[2].toLowerCase();
    const m = u.startsWith("h") ? v * 60 + (x[3] ? +x[3] : 0) : u.startsWith("s") ? v / 60 : v;
    const minutesOnly = !u.startsWith("h") && x[3]; // "10 min 30" is seconds: not worth a timer
    found.push({ from: x.index, to: x.index + x[0].length, m: minutesOnly ? v : m });
  }
  return found.filter((f, i) => {
    const next = found[i + 1];
    return !next || !/^\s*(?:-|–|à|ou)\s*$/iu.test(text.slice(f.to, next.from));
  }).map((f) => f.m);
}

// ------------------------------------------------------------------ quantities
const FRACTION: Record<string, number> = { "½": 0.5, "¼": 0.25, "¾": 0.75, "⅓": 1 / 3, "⅔": 2 / 3, "⅛": 0.125 };
const WORD: Record<string, number> = { un: 1, une: 1, deux: 2, trois: 3, quatre: 4, cinq: 5, six: 6 };
const QTY = String.raw`\d+\s*[½¼¾⅓⅔⅛]|[½¼¾⅓⅔⅛]|\d+\/\d+|\d+(?:[.,]\d+)?`;
/** The amount an ingredient starts with, after "≈", "presque", "environ" or a label ("Fond : "). */
const LEAD = new RegExp(String.raw`^(\s*(?:[^:,;()\d]{2,60}\s:\s*|\+\s*)?(?:(?:≈|~|presque|environ|(?:le |les )?(?:jus|zestes?)(?: et (?:le |les )?(?:jus|zestes?))? (?:d['’]|de(?=\s)))\s*)*)(?:(${QTY})(?:(\s*(?:-|–|à|ou)\s*)(${QTY}))?|(une?|deux|trois|quatre|cinq|six)(?=\s+(?!peu\b|bon\b|soup[cç]on)))(?!\s*(?:°|%|\/|[ex]r?\b))`, "iu");

function amount(s: string): number | undefined {
  const t = s.replace(/\s+/g, "");
  const f = /^(\d*)([½¼¾⅓⅔⅛])$/.exec(t);
  if (f) return (f[1] ? +f[1] : 0) + FRACTION[f[2]];
  const r = /^(\d+)\/(\d+)$/.exec(t);
  if (r) return +r[2] ? +r[1] / +r[2] : undefined;
  const n = parseFloat(t.replace(",", "."));
  return Number.isFinite(n) ? n : undefined;
}
/** Kitchen numbers: 175, 17,5, 1½. Grams are never shown as fractions. */
function show(v: number, metric: boolean): string {
  if (metric || v >= 10) return String(v >= 20 ? Math.round(v) : Math.round(v * 10) / 10).replace(".", ",");
  const whole = Math.floor(v + 1e-9);
  const rest = v - whole;
  const near = Object.entries(FRACTION).find(([, f]) => Math.abs(rest - f) < 0.03);
  if (near) return `${whole || ""}${near[0]}`;
  return String(Math.round(v * 10) / 10).replace(".", ",");
}

/** Cuts a line into its ingredients, leaving "(…)" and decimal commas whole. */
function pieces(line: string): string[] {
  const out = [""];
  let depth = 0;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === "(") depth++;
    if (ch === ")") depth = Math.max(0, depth - 1);
    const decimal = ch === "," && /\d/.test(line[i - 1] ?? "") && /\d/.test(line[i + 1] ?? "");
    const cut = depth === 0 && ((ch === "," && !decimal) || ch === ";" || (ch === "+" && line[i - 1] === " "));
    if (cut) out.push(ch, "");
    else out[out.length - 1] += ch;
  }
  return out;
}

/** "1 verre ½ de lait" is one and a half glasses. */
const ANDHALF = /^(\s*)(\d+)\s+(\p{L}+)\s+([½¼¾⅓⅔])/u;
const UNIT = /^(\s*)(kg|g|l|cl|ml)(?![\p{L}])/iu;

/** Every amount of an ingredient line times k: "7 ou 8 navets" x2 is "14 ou 16 navets". What has no amount stays as it is. */
export function scaleFr(line: string, k: number): string {
  if (k === 1) return line;
  return pieces(line).map((p) => p.replace(ANDHALF, (_, lead: string, n: string, thing: string, f: string) => `${lead}${n}${f} ${thing}`).replace(LEAD, (all: string, lead: string, a?: string, sep?: string, b?: string, word?: string, at?: number, whole?: string) => {
    const lo = word ? WORD[word.toLowerCase()] : amount(a!);
    const hi = b ? amount(b) : undefined;
    if (lo == null || (b && hi == null)) return all;
    const unit = UNIT.exec((whole ?? p).slice((at ?? 0) + all.length))?.[2]?.toLowerCase();
    const metric = !!unit && !/[½¼¾⅓⅔⅛]/.test(`${a}${b}`); // "¼ l" stays in fractions
    return `${lead}${show(lo * k, metric)}${hi != null ? `${sep}${show(hi * k, metric)}` : ""}`;
  }).replace(/(?<![\d,])(\d{4,})(\s*)(g|ml)(?![\p{L}])/iu, (_, n: string, sp: string, u: string) => `${String(Math.round(+n / 10) / 100).replace(".", ",")}${sp || " "}${u.toLowerCase() === "g" ? "kg" : "l"}`)).join("");
}

// ------------------------------------------------------------------ allergens
const w = (s: string) => new RegExp(String.raw`(?<![\p{L}])(?:${s})(?![\p{L}])`, "iu");
/** On text without accents. A family card names its ingredients in French; a few English and Italian names come with them. */
const FR: Record<Allergen, RegExp> = {
  gluten: w("farines?|pains?|baguettes?|chapelures?|panures?|panko|pates?|pizzas?|spaghettis?|tagliatelles?|pennes?|macaronis?|coquillettes|lasagnes?|raviolis?|gnocchis?|rigatonis?|mezze maniche|fusillis?|farfalles?|linguines?|fettuccines?|bucatinis?|orecchiettes?|corn flakes|sprits|sables?|malt|nouilles?|vermicelles?|semoule|couscous|boul?gh?our|ble|orge|seigle|avoine|epeautre|biscuits?|speculoos|boudoirs?|petits?[- ]beurres?|gateaux?|genoise|brioches?|biscottes?|croutons?|galettes?|cereales?|toasts?|tortillas?|naans?|pitas?|wraps?|crackers?|gressins?|cookies?|oreos?|gaufrettes?|cr[eo]issants?|beignets?|crepes?|gaufres?|roux|biere|sauce soja|seitan|crumble|streusel|brick|filo|phyllo|meringues? du commerce|the brun"),
  dairy: w("laits?|laitages?|beurres?|cremes?|creme fraiche|fromages?|fromage blanc|faisselles?|yaourts?|yogh?urts?|skyrs?|petits?[- ]suisses?|mascarpones?|ricottas?|mozzarellas?|burratas?|parmesans?|grana|pecorino|gruyeres?|comtes?|emmental|mimolette|gouda|edam|tomme|morbier|munster|maroilles|saint[- ]nectaire|provolone|scamorza|stracciatella|gorgonzola|cheddar|fetas?|chevres?|roquefort|bleu|camembert|brie|reblochon|raclette|beaufort|cantal|halloumi|philadelphia|kiris?|vache qui rit|boursin|st moret|saint[- ]moret|babeurre|ghee|bechamel|chantilly|caramel au beurre|petits?[- ]beurres?|chocolat au lait|chocolat blanc|lait concentre|dulce de leche|biscuits?|speculoos|brioches?"),
  eggs: w("oeufs?|jaunes?|blancs? d'oeufs?|blancs? en neige|mayonnaise|meringues?|biscuits?|boudoirs?|genoise|brioches?|pates? fraiches?|creme anglaise|aioli"),
  nuts: w("amandes?|noix|noisettes?|cajous?|pistaches?|pecan|macadamia|pignons?|pralin(?:e|es|oise)?|frangipane|massepain|pate d'amandes?|nutella|gianduja|nougats?|nougatine|calissons?|amaretti|amaretto|marrons glaces"),
  peanuts: w("cacahu[eè]tes?|arachides?|sate|satay|beurre de cacahu[eè]tes?"),
  fish: w("poissons?|saumons?|thons?|cabillauds?|morues?|lieus?|colins?|merlus?|bars?|loups?|dorades?|daurades?|truites?|sardines?|maquereaux?|harengs?|anchois|soles?|lottes?|raies?|rougets?|turbots?|limandes?|haddock|surimi|tarama|nuoc[- ]?mam|sauce poisson|worcestershire|worcester|colombo de poisson|fumet"),
  shellfish: w("crevettes?|gambas|crabes?|tourteaux?|homards?|langoustes?|langoustines?|ecrevisses?|moules|huitres?|coques?|palourdes?|praires?|bulots?|saint[- ]jacques|petoncles?|calamars?|calmars?|encornets?|seiches?|poulpes?|escargots?|fruits de mer|crustaces?|coquillages?|surimi|sauce huitre"),
  sesame: w("sesames?|tahini|tahine|tahin|houmous|hummus|halva|zaatar|za'atar|gomasio"),
  soy: w("sojas?|soya|tofu|tempeh|edamames?|misos?|tamari|sauce soja|teriyaki"),
};
/** Names that contain an allergen's word without holding it. */
const NOT: [RegExp, Allergen[]][] = [
  [w("(?:farines?|semoules?|nouilles?|vermicelles?|pates?|galettes?) de (?:riz|mais|chataignes?|pois chiches?|sarrasin|ble noir|coco|manioc)"), ["gluten"]],
  [w("pates? de (?:fruits?|curry|piment|tomates?|cacao)"), ["gluten"]],
  [w("(?:laits?|cremes?|yaourts?|beurres?) (?:de |d')(?:coco|amandes?|soja|riz|avoine|cacahu[eè]tes?|cacao|karite|noisettes?|cajou|marrons?|cassis|balsamique)"), ["dairy"]],
  [w("noix (?:de )?(?:muscade|coco|saint[- ]jacques|de veau|de b(?:oe|œ)uf|d'entrecote)|(?:une |1 |des |petites? )?noix de (?:beurre|coco|muscade|veau|boeuf)"), ["nuts"]],
  [w("creme de tartre|pommes? de terre"), ["dairy"]],
  [w("moules (?:a|carres|ronds|rectangulaires|canneles|beurres|en silicone|chemises)"), ["shellfish"]],
];
/** Things whose label decides: naming the allergen would be a guess, and so would saying nothing. */
const MAYBE: [RegExp, string][] = [
  [w("bouillons?|cubes? (?:or|kub)|kub|fonds? de (?:veau|volaille)|fonds? brun"), "bouillon"], [w("chocolats?|cacao|pepites?"), "chocolat"],
  [w("saucisses?|chipolatas?|merguez|boudins?|pates? de campagne|terrines?|charcuteries?|chorizo|saucissons?|lardons?|jambons?|knackis?"), "charcuterie"],
  [w("moutardes?"), "moutarde"], [w("curry|colombo|epices? (?:a|pour)|melange d'epices|garam masala|ras[- ]el[- ]hanout"), "mélange d'épices"],
  [w("sauces?|ketchup|pesto|vinaigrette|sirops?|(?<!sucre )glaces?(?! pilee)|sorbets?|margarines?|levure|flans?|puddings?|entremets?|coulis"), "produit préparé"],
];
/** Plain foods with none of the nine allergens. What isn't here, in FR or in MAYBE is reported as not recognised. */
const SAFE = w([
  "eau|sel|perrier|glace pilee|sucres?|cassonade|vergeoise|miel|poivres?|huiles?|vinaigres?|glacons?|gelatine|agar[- ]agar|bicarbonate|maizena|fecule|tapioca|riz|mais|polenta|quinoa|sarrasin|ble noir|lentilles?|pois(?: chiches?| casses?)?|haricots?|feves?|flageolets?",
  "tomates?|patates?|pleurotes?|morilles?|galanga|combava|cebettes?|cives?|citronnelles?|pousses? de bambou|aromates?|genievre|oignons?|echalotes?|ails?|gousses?|poireaux?|carottes?|celeris?|navets?|panais|pommes?|terre|courgettes?|aubergines?|poivrons?|concombres?|courges?|potirons?|potimarrons?|butternut|choux?|brocolis?|choux?[- ]fleurs?|epinards?|salades?|laitue|mache|roquette|endives?|fenouils?|artichauts?|asperges?|champignons?|cepes?|girolles?|betteraves?|radis|avocats?|olives?|capres?|cornichons?|piments?|gingembre|citronnelle",
  "persil|basilic|coriandre|menthe|thym|laurier|romarin|estragon|ciboulette|aneth|cerfeuil|sauge|origan|marjolaine|herbes?|bouquets?|garni|cumin|curcuma|paprika|cannelle|muscade|girofle|clous?|cardamome|anis|badiane|safran|vanille|piment d'espelette|espelette|fleur d'oranger|eau de rose|sumac",
  "citrons?|oranges?|mandarines?|clementines?|pamplemousses?|poires?|peches?|abricots?|prunes?|pruneaux?|cerises?|fraises?|framboises?|myrtilles?|mures?|cassis|groseilles?|rhubarbe|raisins?|figues?|dattes?|ananas|mangues?|bananes?|kiwis?|melons?|pasteques?|grenades?|litchis?|passion|coco|fruits?|coings?|marrons?|chataignes?|zestes?|jus|confitures?|gelee",
  "paleron|guanciale|sanglier|boeuf|veau|agneau|mouton|porc|poulets?|poules?|volailles?|dindes?|canards?|lapins?|pintades?|viandes?|steaks?|cuisses?|filets?|escalopes?|epaules?|gigots?|joues?|jarrets?|travers|cotes?|cotelettes?|foies?|os|lards?|magrets?|roti",
  "monbazillac|liqueurs?|eaux?[- ]de[- ]vie|alcool|vins?|cidre|rhum|cognac|kirsch|calvados|armagnac|grand marnier|cointreau|porto|madere|champagne|cremant|prosecco|gin|vodka|tequila|triple sec|martini|aperol|campari|limonade|tonic|soda|the|cafe|coca",
].join("|"));
/** The end of an ingredient, not another one: "tomates, égouttées", "poulet, sans la peau". */
const HOW = /^\s*(?:sans|en|a|au|avec|bien|tres|peau|coup|cueilli|rap|emiett|egoutt|bard|hach|cuit|fondu|pel|emince|epluch|denoyaut|facultati)/;
const ALLOWED_ALONE = w("the brun|creme de marrons?");

export interface AllergenRead { found: Allergen[]; check: string[] }

const strip = (s: string) => plain(s.replace(/œ/gi, "oe").replace(/’/g, "'"));
const label = (s: string) => s.replace(/^\s*(?:[^:,;()]{2,60}\s:\s*)/, "").replace(/\([^)]*\)/g, " ")
  .replace(new RegExp(String.raw`^\s*(?:≈|~|presque|environ)?\s*(?:${QTY})?(?:\s*(?:-|–|à|ou)\s*(?:${QTY}))?\s*(?:(?:kg|g|l|cl|ml|cs|cc|pinc[ée]es?|verres?|bols?|sachets?|bo[iî]tes?|tranches?|branches?|feuilles?|gousses?|brins?|bottes?|morceaux?|grosses?|gros|petits?|petites?|bonnes?|un peu)(?![\p{L}])\s*)*(?:de |d['’]|du |des )?`, "iu"), "")
  .replace(/\s+/g, " ").trim();

/**
 * The allergens a French card names, in its ingredients and its steps, and what to check by hand. It never concludes
 * "none": something it doesn't recognise, or whose label decides (stock cubes, chocolate, sausages), is listed instead.
 */
export function allergensFr(ingredients: string[], steps = ""): AllergenRead {
  const found = new Set<Allergen>();
  const check = new Map<string, string>();
  const read = (raw: string): boolean => {
    let hit = false;
    const text = strip(raw);
    for (const a of ALLERGENS) {
      let t = text;
      for (const [re, not] of NOT) if (not.includes(a)) t = t.replace(new RegExp(re.source, "giu"), " ");
      if (FR[a].test(t)) {
        found.add(a);
        hit = true;
      }
    }
    return hit;
  };
  for (const line of ingredients) {
    for (const [i, p] of pieces(line).filter((_, n) => n % 2 === 0).entries()) {
      if (!p.trim()) continue;
      const named = read(p);
      const text = strip(p.replace(/^[^:,;()\d]{2,60}\s:\s*/, "")); // without "Sauce : "
      if (i > 0 && !named && HOW.test(text)) continue;
      const name = label(p);
      const maybe = MAYBE.find(([re]) => re.test(text));
      if (maybe || (!named && !SAFE.test(text) && !ALLOWED_ALONE.test(text) && /\p{L}{3}/u.test(name))) check.set(strip(name || p), name || p.trim());
    }
  }
  // an ingredient ("fariner la table") is often only written in the steps; "les moules" there are nearly always baking tins, but
  // not surely when no ingredient says so
  const tins = w("moules");
  read(strip(steps).replace(new RegExp(tins.source, "giu"), " "));
  if (tins.test(strip(steps)) && !found.has("shellfish")) check.set("moules", "moules");
  return { found: ALLERGENS.filter((a) => found.has(a)), check: [...check.values()] };
}
