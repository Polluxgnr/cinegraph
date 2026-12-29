// Checks the French interface: `node scripts/i18n-keys.mjs` lists, and fails on,
//  1. strings asked of T()/t()/tr()/translate(), and the UI text of label tables, that lib/i18n.fr.ts doesn't have;
//  2. English text written straight into the page (JSX text, titles, hints, placeholders, labels, messages, errors);
//  3. with a catalogue in public/data, the tags and categories shown as filters that have no French name.
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";

const walk = (d) => readdirSync(d).flatMap((f) => (statSync(join(d, f)).isDirectory() ? walk(join(d, f)) : [join(d, f)]));
const files = [...walk("app"), ...walk("components"), ...walk("lib")].map((f) => f.replaceAll("\\", "/"))
  .filter((f) => /\.tsx?$/.test(f) && !/\.(test|eval|bench)\.ts$/.test(f) && !/i18n(\.fr)?\.ts$|replay\.ts$/.test(f));
// label tables: every string literal inside these object/array literals is UI text
// names of championships, clubs and directors' groups: proper names, translated only when French has its own
const NAMES = /lib\/(sports|groups|travel)\.ts:/;
const TABLES = new Set(["DOMAINS", "SEEN_DEFAULT", "MAIN", "GLOBAL", "MOODS", "HINT", "HERO", "LINK_LABEL", "LABEL", "NOT_FOR_ME", "SHORT", "METHODS", "FILTERS", "PILL"]);
const TRANSLATORS = new Set(["T", "t", "tr", "translate"]);
const SHOWN = new Set(["title", "hint", "placeholder", "aria-label", "label", "text", "cta", "yes", "sub", "caption"]);
const PROPS = new Set(["label", "short", "seen", "unseen", "title", "sub", "brings", "name", "cta", "text", "hint", "yes", "no"]);
const MESSAGES = /^(set(Msg|Err|Error|Note|Status|Portrait)|say|notify|toast|alert|confirm|prompt)$/;
// the same in French, names, units and examples
const SAME = /^(TMDB|AlloCiné|SensCritique|JustWatch|Marmiton|Wikivoyage|OpenStreetMap|Grailed|Vinted|TikTok|TheMealDB|Cine|Graph|Genius|Stays|Album|EP|Google Cloud|YouTube Data API v|gist|sk-ant-…|ghp_…|HR|YouTube and YouTube Music|Claude \(AI\)|Wikipedia \(CC BY-SA\)|Spotify:|Spotify Client ID|Google Client ID|IMDb|IMDB|MovieLens|Letterboxd|Netflix|Spotify|YouTube|Deezer|GitHub|Gist|Pinterest|Instagram|Obsidian|Google|Claude|Anthropic|Agora|CineGraph|Bandsintown|ESPN|Wikidata|Wikipedia|OK|CSV|JSON|RSS|km|kg|min|cm|vs|W\/kg|s|h|x|k|n|j|PNG|SVG|FR|EN|URL)$/i;
const bare = (s) => s.replace(/^[^\p{L}@…]+|[^\p{L}).…:]+$/gu, "");
const isText = (s) => /[A-Za-z]{2}/.test(s.replace(/\bmm\b/g, "")) && !/^M[\d.]|^bg-|googleusercontent|Documents\//.test(s) && !/^[a-z0-9_:/.#?=&%-]*$/.test(s) && !/^(https?:|\/|#|ghp_|sk-)/.test(s) && !SAME.test(bare(s));

const keys = new Map();
const raw = [];
for (const file of files) {
  const sf = ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true, file.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const at = (node) => `${file}:${sf.getLineAndCharacterOfPosition(node.getStart()).line + 1}`;
  const quiet = (node) => { // `// i18n-ok` on the line: meant to stay as it is
    const { line } = sf.getLineAndCharacterOfPosition(node.getStart());
    return sf.text.split("\n")[line].includes("i18n-ok");
  };
  const key = (node) => { if (!keys.has(node.text)) keys.set(node.text, at(node)); };
  const literal = (n) => ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n);
  /** Every text an expression can turn into, leaving translated parts out. */
  const texts = (n) => {
    if (literal(n)) return [n];
    if (ts.isTemplateExpression(n)) return [n];
    if (ts.isConditionalExpression(n)) return [...texts(n.whenTrue), ...texts(n.whenFalse)];
    if (ts.isBinaryExpression(n) && ["&&", "||", "??", "+"].includes(n.operatorToken.getText())) return [...texts(n.left), ...texts(n.right)];
    if (ts.isParenthesizedExpression(n) || ts.isJsxExpression(n)) return n.expression ? texts(n.expression) : [];
    return [];
  };
  const words = (n) => (literal(n) ? n.text : [n.head.text, ...n.templateSpans.map((s) => s.literal.text)].join(" ")).trim();
  const flag = (n) => { if (isText(words(n)) && !quiet(n)) raw.push(`${at(n)}  ${words(n).replace(/\s+/g, " ").slice(0, 110)}`); };
  const visit = (node, inTable) => {
    if (ts.isCallExpression(node)) {
      const name = node.expression.getText();
      if (TRANSLATORS.has(name)) texts(node.arguments[name === "translate" ? 1 : 0] ?? node).filter(literal).forEach(key);
      else if (MESSAGES.test(name)) node.arguments.flatMap(texts).forEach(flag);
    }
    if (ts.isNewExpression(node) && node.expression.getText() === "Error" && !/HTTP|\$\{/.test(node.getText())) (node.arguments ?? []).flatMap(texts).forEach(flag);
    if (ts.isJsxText(node) && isText(node.text.trim()) && !quiet(node)) raw.push(`${at(node)}  ${node.text.trim().replace(/\s+/g, " ").slice(0, 110)}`);
    if (ts.isJsxAttribute(node) && SHOWN.has(node.name.getText()) && node.initializer) {
      // <Row title="…"> and the like translate what they are given
      const passes = /^[A-Z]/.test(node.parent.parent.tagName.getText()) && literal(node.initializer);
      texts(node.initializer).forEach(passes ? key : flag);
    }
    if (ts.isJsxExpression(node) && !ts.isJsxAttribute(node.parent)) texts(node).forEach(flag);
    let table = inTable;
    if (ts.isVariableDeclaration(node) && TABLES.has(node.name.getText())) table = true;
    if (table && ts.isStringLiteral(node) && /[A-Za-z]/.test(node.text) && !/^(\/|https?:|[a-z]+$|[a-z_]+:|#)/.test(node.text)) {
      // property names like `label:` aren't text, values are
      if (!(ts.isPropertyAssignment(node.parent) && node.parent.name === node)) key(node);
    }
    if (ts.isPropertyAssignment(node) && PROPS.has(node.name.getText()) && !(/replay|dossier|io\.ts/.test(file))) texts(node.initializer).filter((n) => literal(n) && /\s|[A-Z]/.test(n.text)).forEach(key);
    ts.forEachChild(node, (c) => visit(c, table));
  };
  visit(sf, false);
}

const source = ts.transpileModule(readFileSync("lib/i18n.fr.ts", "utf8"), { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
const { FR } = await import(`data:text/javascript;base64,${Buffer.from(source).toString("base64")}`);
const missing = [...keys].filter(([k, where]) => isText(k) && FR[k] == null && !NAMES.test(where) && !/^(AES-GCM|Historique)$/.test(k)).map(([k, where]) => `${where}  ${k}`).sort();

const labels = new Map();
const places = new Intl.DisplayNames(["en"], { type: "region" });
const countries = new Set([...Array(676)].map((_, i) => places.of(String.fromCharCode(65 + Math.floor(i / 26), 65 + (i % 26)))));
for (const space of ["recipes", "places", "cars", "brands", "music", "youtube"]) {
  const path = `public/data/${space}/items.json`;
  if (!existsSync(path)) continue;
  const count = new Map();
  for (const it of JSON.parse(readFileSync(path, "utf8"))) for (const tag of it.tags ?? []) count.set(tag, (count.get(tag) ?? 0) + 1);
  // the ones offered as filters: the 24 most frequent
  [...count].sort((a, b) => b[1] - a[1]).slice(0, 24).forEach(([tag]) => { if (isText(`${tag} .`) && FR[tag] == null && !countries.has(tag) && !(space === "cars" && /^[A-Z]/.test(tag)) && space !== "music") labels.set(`${space}: ${tag}`, true); });
}

const show = (title, list) => { if (list.length) console.log(`\n${title}: ${list.length}\n${list.map((x) => `  ${x}`).join("\n")}`); };
console.log(`${keys.size} strings, ${Object.keys(FR).length} in the dictionary`);
show("Missing from lib/i18n.fr.ts", missing);
show("Written straight into the page", raw);
show("Catalogue labels without a French name", [...labels.keys()]);
process.exit(missing.length || raw.length ? 1 : 0);
