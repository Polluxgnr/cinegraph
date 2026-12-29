# Audit and what to build next

State as of December 2026. Each item says what is true now, why it
matters, and what to do. Ordered by value for the effort, per space.

## Measured quality (from the weekly pipeline)

| What is measured | HR@10 | NDCG@10 |
|---|---|---|
| The blend the app uses, 1,000 MovieLens users, hidden favourites | 0.873 | 0.368 |
| Most popular (baseline) | 0.606 | 0.158 |
| The app's own in-browser engine, 300 held-out users, before the last tuning | 0.603 | 0.156 |
| The same engine after the last tuning | 0.600 | 0.156 |

**Reading it.** Collaborative filtering (people with your taste) carries most of the quality. The in-browser
engine is far below the blend on this test because the test users are cold (a few answers each) and the engine
starts from the crowd. The last tuning changed nothing measurable here; it was aimed at your real answers (the
"known title" model went from AUC 0.731 to 0.745, the taste model from 0.623 to 0.641).

## Full audit: speed, French, access, guards (December 2026)

| On a phone four times slower than this PC | Before | After |
|---|---|---|
| Second visit: first pick, then the rows under it | 38.9 s | **about 2 s**, then 5 s |
| First picks on a first visit | over 40 s | **16.3 s** |
| Poster wall ready | 14.2 s | **8.2 s** |
| Search answers | 20.7 s | **10.6 s** |
| Longest freeze when typing a search early | 3.2 s | **0.2 to 0.7 s** |
| Layout shift of the home page | 0.123 | **0** |

**Your answers.** Two devices or two tabs could overwrite each other's lists, imports and undo; merging now keeps both
sides. Deleting then restoring within the same millisecond lost the item. Linking a device asks before it replaces anything.

**French.** About 250 texts were missing or shown in English; `scripts/i18n-keys.mjs` now fails CI when one is.

**Access.** Text reaches 4.5:1 in the light theme of every space, dialogs keep the focus and close with Escape, buttons
are large enough for a thumb, each page has its own title, and Back finds the search as you left it.

**Engine.** A series no longer credits every episode's director, sagas skip what isn't out, and "people who loved X"
names a title that really is close. Held-out users: HR@10 0.707, against 0.700 before.

**Tried and dropped.** Counting only informative answers in the confidence lowered the score.

**Weekly build.** A lost database would have renumbered every title and attached your ratings to other films: see
"Guards around the weekly build" in ARCHITECTURE.md. A TMDB outage no longer writes titles off, streaming offers that
ended disappear, coming films get their trailer when it exists, and the sources are read side by side.

**Limits.** The site shares its origin with the owner's other GitHub Pages sites: only a domain of its own would isolate
its storage. Recipes from TheMealDB stay in English.

## Films: a new engine, sub-genres and a library (December 2026)

**What was wrong.** The weekly evaluation showed collaborative filtering finding hidden favourites 88.6% of the time
and the app's own engine 55%: hand-set weights drowned the best signal. Weights learned in a browser replaced the
defaults for good, so no ranker improvement had reached an existing user since November. Series (and recent films) had
no collaborative factors at all. 57% of the owner's film swipes ended in "No idea".

**What changed.**
- Starting weights are fitted on 1,500 MovieLens users, on the features the app itself computes (`scripts/fit_ranker.py`).
  Weights learned with an older engine are relearned from your history, in the background, once (`ENGINE`).
- Every title has collaborative factors: MovieLens' own, or predicted from its text, genres, people and keywords
  (`recsys/coldcf.py`; liked vs disliked AUC 0.725, against 0.78 for real factors and 0.63 for text similarity).
- New signals: what you reject, sub-genres, and your last days (answers, pages you stay on, trailers you play).
- "Will you know it?" uses closeness to what you've seen, not only fame: AUC 0.757 to 0.772 on the owner's answers.
- The match % is calibrated: titles shown at 95% used to be liked 78% of the time.

| Users the engine never saw | HR@10 before | after | NDCG@10 before | after |
|---|---|---|---|---|
| Their usual number of ratings | 0.67 | **0.80** | 0.189 | **0.273** |
| 12 answers only | 0.36 | **0.50** | 0.060 | **0.091** |
| Owner: hidden favourites in the top 50 | 8/68 | **12/68** | | |

**Tried and dropped.** An item graph (EASE) scores 0.904 against 0.892 for the current factors, but cut to a size a phone
can download it falls to 0.894: not worth a second model. Boosted trees rank no better than the linear model.

**Interface.** 105 sub-genres in 12 families (`config/subgenres.yaml`) in Search, Swipe, the library and on title pages;
a Library (tick what you've seen, rate in one tap, export to CSV); sagas ticked one by one or all at once, with the
shared universes TMDB splits by character (Marvel, Star Wars, Middle-earth) put back together.

**Also fixed.** When a browser's storage was full, the service worker failed the whole catalogue instead of just not
caching it, and a page whose load had failed once kept failing until a reload.

**Limits.** The owner has only 17 rejections, so taste figures on their answers move a lot. No public data says how
quickly the "last days" signal should fade: its weight is a judgment, not a measurement.

## Family recipes and tastes across spaces (December 2026)

**My recipes.** Cards are kept as the Markdown they were written in: reading one never rewrites it, an edit touches only
the lines it changes, and every older text stays readable. Cards live in the browser and the private Gist, never in the
repository or the site; only those marked `partage: famille` or `public` enter the dossier and the Obsidian export.
Allergens are read in French from the ingredients and the steps. The page never says "none": stock cubes, chocolate,
sausages and anything unrecognised are listed as not known.

**Tastes across spaces: measured, and left off for cooking.** The owner's memory holds 397 answers on films and series,
11 on cars and none on recipes, so nothing can show whether cooking helps films or the other way round. What can be checked:

| Predicting (167 opinions, walked in order) | From its own kind only | From films and series together |
|---|---|---|
| Films (88 clear opinions) | 0.661 | 0.674 |
| Series (59) | 0.626 | 0.655 |

Films and series already share one profile, and it helps a little. The one bridge there would be to cooking, a taste for
a country's or a language's titles, does not even carry from films to series: AUC 0.58 by language (0.50 to 0.67) and 0.45
by country (0.35 to 0.55), where 0.5 is chance. So no film answer changes a recipe and no recipe answer changes a film. Re-run
`lib/engine/cross.eval.ts` once there are about 40 opinions on recipes.

## Your own score (added November 23)

The Taste page now measures the engine on *your* answers: one liked film in five is hidden, the model is rebuilt
from the rest in the order you answered, and the hidden ones are looked for in your top 50. On the owner's 408
answers (68 liked): **0 of 13 back in the top 50** of 16k titles; against 1,000 random unanswered titles the hidden
favourites rank around **57th (top 6%)**, and 16% make that top 10. Five weight variants (less community rating and
popularity, more similarity and genre, less collaborative filtering) all land within noise (median rank 57–70,
16–19% in the top 10), so the defaults stay. What fills the very top is widely loved classics not answered yet
(Blade Runner, The Godfather…), a fair suggestion but one that crowds out the owner's animation favourites.
Tried next (November 24, five rotations of the hidden fifth, 68 hidden favourites in all): a "probably seen it
elsewhere" discount on the most famous titles *lowered* the score (5/68 found → 3/68 and 1/68 as it grew), because
the owner's favourites are famous too, so it was dropped. A favourite-genre slot (your most over-liked genre keeps
two of the first ten places) left the score unchanged at 5/68 and stays, since it only changes which titles lead.
The remaining lever is more answers on the titles the model is unsure about (the swipe deck already asks those).

## Engine tuning (November 24)

Replayed against what the app really runs (starting weights tuned by the weekly evaluation), on 150 MovieLens
users with a fifth of their favourites hidden, the same users cut to 10 ratings, and the owner's own answers:

| Collaborative-filtering cap | HR@10 (warm) | HR@10 (10 ratings) | Owner: hidden favourites in top 50 |
|---|---|---|---|
| 2.5 (before) | 0.567 | 0.427 | 6 / 68 |
| 3.5 | 0.613 | 0.420 | 7 / 68 |
| 4 | 0.633 | 0.427 | 7 / 68 |
| **5 (now)** | **0.660** | **0.440** | **8 / 68** |

The MovieLens figures flatter collaborative filtering a little (its matrix was trained on those users); the owner's
answers are not in it and move the same way. Adding the collaborative score to the first-stage shortlist did not
help (kept off). Re-run: `lib/engine/tune.eval.ts` and `lib/engine/myscore.eval.ts`.

## Cross-cutting

1. ~~Personal score~~ (done, above).
2. **First visit is heavy on phones** (~9.4 MB compressed: catalogue 4.6 MB, embeddings 2.9 MB, people 1.3 MB).
   November 24: the catalogue also ships by column (`catalog.cols.json`, 3.8 → 2.8 MB compressed), loaded first.
   This round: people.json ships only the 89k people on catalogue cards (half), the rest come with their person
   shard; outside-site link ids moved from the catalogue to the details. Next: split the catalogue itself into a
   light list and the rest on demand. *Medium.*
3. **Wikidata live queries are slow** (10–45 s for "best spots", 2–5 s for careers). Precompute the best spots of
   each destination and careers of the 5,000 most credited people in the weekly build; keep live queries as a
   fallback. *Medium; removes the longest waits in the app.*
4. **Hydration.** Pages are pre-rendered in English and switch language right after loading (fixed this round:
   no more React hydration errors). A French pre-render per page would remove the one-frame switch. *Medium.*
5. **Accessibility.** Swipe gestures have keyboard and button equivalents; still to check: focus order in the
   filter panel and the More sheet, colour contrast of muted text in light mode. Run axe in the Playwright suite.
   *Small.*
6. **Sync conflicts** are resolved per item (latest answer wins). Device settings (theme, language, tokens) stay on
   each device; follows now merge per person (each change dated), swipe filters and followed teams as one block
   where the latest change wins.

## Films & series

1. ~~Cast beyond 15~~: every title has its whole cast and its crew by job (`ingest credits`, December 23), in files of
   their own so the recommender keeps working with the main cast.
2. **People in the ranker.** Followed people now count like two loved titles. Next: learn per-person affinity for
   cinematographers and composers too (TMDB has them), and show "Because you follow X" rows on Home.
3. **Letterboxd and SensCritique scores** cannot be read legally (no API, no open dataset). Your own Letterboxd
   ratings already import from its official export. Keep the links.
4. **Same-title collisions** (three *The Odyssey*): search ranks the real one first by votes, but a "year" hint
   in cards with identical titles would avoid confusion.
5. **TV episodes.** Series progress is per season; TMDB has episode titles and air dates. "New episode out"
   notifications for series in progress would make Home more useful week to week.

## Videos & docs

1. **History and Watch later** can't be read through YouTube's API (Google removed access in 2016). Google
   Takeout (already supported) is the only legal route; a monthly reminder to re-import would keep it fresh.
   Liked videos, subscriptions and playlists already come live with *Connect YouTube*.
2. **Themes** are inferred from channel tags. Add the YouTube Data API `topicDetails` (free quota) in the weekly
   build for per-video topics, and let you pin themes on Home.
3. **More sources**: ARTE and BBC Earth stay; add Arte.tv's own catalogue (public RSS per programme) and France.tv
   documentaries, both free and legal.
4. **Viewer score** compares likes per view across the catalogue; channels with comments disabled or very young
   videos get no score. Recompute daily rather than weekly for new uploads.

## Music

1. **Spotify's recommendation, related-artist and audio-feature endpoints are closed to new apps** since November
   2024. Suggestions therefore come from Deezer (related artists, fans also play) weighted by your taste. Works
   well for artists; for moods (tempo, energy) there is no open source left.
2. **Playlist assistant**: today it analyses one playlist at a time and lists new releases. Next: a "tidy" view
   across all your playlists (duplicates, songs you skip, artists you stopped liking) and one-click "save as new
   playlist" back to Spotify (needs the `playlist-modify-private` scope).
3. **New releases** are checked live for your top 24 artists. Move it to the weekly build for all artists you
   loved, so the row is instant.

## Recipes

1. **Catalogue size**: TheMealDB has ~800 recipes in 30+ cuisines. For more variety, add Wikidata dishes (P31 dish,
   with country of origin and main ingredients) as "dishes to try" with links to recipes, and Wikibooks Cookbook
   (CC BY-SA) for full recipes.
2. **Diet detection** reads the ingredient list (vegetarian/vegan) and is right on the obvious cases; edge cases
   (gelatine in desserts, fish sauce, Worcestershire) are covered for the common ones. Add allergen flags (nuts,
   gluten, lactose) the same way.
3. ~~Fridge, allergens, cooking~~: done. "What's in my fridge" ranks recipes by how many of your ingredients
   they use and lists what's left to buy, there are "free from" filters for nine allergens, effort and hands-on time
   (with resting time apart), portions that rescale every quantity, a shopping list to copy, step timers and a
   full-screen cook mode that keeps the screen awake.

## Destinations

1. **Best spots load live** (see cross-cutting 3). They now show a clear loading state, a retry on error, and names
   in the interface language.
2. ~~Places named in English~~: French names and descriptions from Wikidata now show in the French interface.
3. ~~When to go~~: each destination now shows its typical year (two years of Open-Meteo records), the best months,
   today's weather, the week ahead and the local time.
4. **Trips**: add opening hours (OpenStreetMap `opening_hours`) and travel time between days.
5. ~~Big cities missing~~ (Paris, Madrid: Wikidata files them as "commune", "municipality", not "city"): every city
   of 100,000 people or more and every capital now come from GeoNames (CC BY 4.0, cached two months in `data/geonames`,
   the server sends ~10 KB/s), matched to Wikidata by GeoNames id for the photo and Wikivoyage guide, or by name when
   that id points to a district. Plus all ~210 countries. ~7,600 places; Search has a country picker.

## Dream garage and Style

0. ~~Compare~~: up to four cars side by side (power, torque, 0–100, top speed, displacement, price, € per hp), best
   of each row lit, curb weight and power-to-weight.
0b. ~~Makers and types mixed with models~~: the garage opens on car models, and each family has a page of its own
   (`/discover/?f=<family>`) with its best models and filters (December 29). Still thin: skateboards, surfboards and
   snowboards have makers and types but almost no models, because their makers' shops refuse automated clients.

1. **Prices** are approximate and curated in YAML. A yearly refresh is enough for cars; for style pieces, link the
   brand's own product page where it exists.
2. **Style discovery** relies on curated brands plus your Pinterest boards. Instagram saves come through packs;
   there is no legal live access to Instagram saves.
2b. ~~Head offices as brand pictures~~: a brand shows its logo, on a background it can be read on (December 23).
3. ~~Brands without pictures, pieces without photos~~: the brands' shops refuse or time out from GitHub's servers
   (0 pieces in the November 24 build; not worked around). Wikidata now gives a photo or logo to curated brands whose
   site has no preview, ~230 more labels, and their famous pieces with a Commons photo (Levi's 501, Birkin, Air Max...);
   curated pieces get a Commons photo only when the file is plainly of that piece. Style Home has a photo catalogue by
   category. Still thin: photos for most curated pieces (no open source has them).
4. A kept car export (Wikidata timed out) still gets the curated specs.

## Sports

1. ~~Match details~~: a match opens its recent form, goals, cards and substitutions, team stats with bars,
   line-ups with formation, leaders (US sports) and attendance, from ESPN's summary feed.
2. ~~Teams and athletes~~: Sports is a space of its own. Every team, player, driver and fighter opens a page:
   Wikipedia description, standing, record, coach, the season's results and fixtures, the squad (photos, age,
   nationality, injuries); an athlete's profile and season numbers; each match has a page. Sources linked (ESPN,
   Wikipedia). ESPN's team endpoint refuses browsers, so identity comes from the roster endpoint, which allows them.

## Films: search filters

Type and genre (with its subgenres underneath) stay in view; length, decade, original language, collections and
animation wait in "More filters". Whatever is on shows as a removable chip with a Reset. The People / Directors /
Actors switch is gone: the box searches everything and matching people show as their own row. Tonight moved into
the films Home (`/tonight/` leads there).

## Agora

- ~~A window to keep open, answers lost with the page~~: Agora starts with Windows, searches run on their own and are kept
  on the PC, and the same question within a week gets its kept answer (December 29).
- ~~Reddit needs a key nobody gets any more~~: extracts from a search engine, plus Bluesky, Mastodon, Lemmy and Stack
  Exchange. Sources that read with your accounts are now off until you tick them.
- Not tried against the real services, for want of a key: YouTube's official API and X's paid API (tested with replies
  shaped like theirs).

The review reader now lives in this repository (`agora/`, its own `config.toml` and `data/` stay out of git). The app
has an "Ask people" page and asks it from film, place, recipe, brand, team and athlete pages.

## Full audit (November 30)

Repository, history and live site. Measured, not estimated, unless a line says so.

### Findings by severity

| Severity | Finding | Status |
|---|---|---|
| High | Every space other than Films first downloaded the whole film catalogue (~6.6 MB): Style took 7.1 s to show a card | **Fixed**: 1.5 s, 180 KB (`lib/hooks.ts`) |
| High | Agora (local server on 127.0.0.1) accepted any `Host`: a site re-pointing its domain at 127.0.0.1 (DNS rebinding) could run searches on your model or rewrite your profile | **Fixed**: only 127.0.0.1 / localhost answered (`agora/agora/server.py`), tested |
| High | Agora's tests never ran in CI | **Fixed**: own CI job (live tests excluded) |
| High | A part of a space could vanish while the whole-space guard saw nothing: on November 30 Wikidata timed out on every place type, and all beaches, islands, parks, mountains and caves (~930 places, 12% of Destinations) went offline | **Fixed**: per part, as the garage's families already did: a place type, or a brand's shop, that comes back much smaller than last week keeps last week's items (`merge_kept_places`, `merge_kept_brands`), tested; data rebuilt, all 7,496 places live again |
| High | Sports showed an empty page when ESPN answered without its CORS header (intermittent) | **Fixed**: the request is retried with a fresh URL, twice |
| Medium | Films Home: ~10 rankings rebuilt the profile and every title's features: 2.3 s of blocked CPU | **Fixed**: 0.5-0.9 s, identical results, tested |
| Medium | Accessibility (axe, WCAG 2 AA, 11 pages on phone): an unnamed select (critical), 7 links distinguished by colour only, 3 low-contrast texts | **Fixed** |
| Medium | First visit to Films downloads ~7.6 MB (catalogue 3 MB, vectors 2.9 MB): 17 s on desktop, 36 s on a 4G phone | Open, see to-do 1 |
| Medium | The November genre/kind ranker features cost 1.7 points of HR@10 on users with few answers (0.630 → 0.613) while helping on your own answers | Open, see to-do 2 |
| Low | Agora trusts the origin `https://polluxgnr.github.io`, shared by all of the owner's GitHub Pages sites | Open, see to-do 3 |
| Low | Six exported functions unused; ten interface strings untranslated ("Rugby league", decades read "2010s" in French) | **Fixed** (French: every string except proper names) |
| Low | README out of date (seven spaces, old Sports, garage and Style lines, missing sources) | **Fixed** |

**No secret anywhere**: working tree and full git history scanned for GitHub, Anthropic and Google keys, private
keys, JWTs and the private Gist id. The GitHub token is stored encrypted with a non-extractable browser key; the CSP
has no `unsafe-eval`; Agora binds to 127.0.0.1 only.

### Recommendation quality (weekly pipeline, against the previous audit)

| | HR@10 | NDCG@10 |
|---|---|---|
| Blend, 1,000 MovieLens users | 0.867 (was 0.873) | 0.380 (was 0.368) |
| Most popular (baseline) | 0.596 (was 0.606) | 0.165 (was 0.158) |
| App engine, 300 held-out users, reference weights | 0.630 (was 0.603) | 0.181 (was 0.156) |
| App engine, current weights | 0.613 (was 0.600) | 0.179 (was 0.156) |

The app engine gained about 3 points since the last audit (stronger collaborative filtering, November 24).

### Pipeline

Weekly build: 40-70 min, 1 failure in the last 12 runs (early, 8 min). Failure modes are covered: a source that
times out keeps last week's export (curated car specs still applied), GeoNames is cached for two months, French
names and photos are fetched in small batches. The brands' shops mostly refuse automated clients; this is not worked
around.

### To-do, by priority

| # | What | Why | Effort |
|---|---|---|---|
| 1 | ~~Lighter first Films screen~~: the catalogue ships as a core file (word lists as dictionary indexes) and an extras file (backdrops, trailers, external ids) loaded after the first screen: 2.99 → ~2.2 MB up front. Next: the vectors (2.9 MB) | Phones | done (Dec 1); vectors 1 day |
| 2 | Tried and reverted (Dec 1): ramping the genre/kind features in over the first 30 answers gave HR@10 0.59 on held-out users (0.613 before; within noise for 300 users, but no gain). Next idea: separate weights for new users, tuned on held-out users | New users | ½-1 day |
| 3 | Agora: a per-install key the app sends, instead of trusting the whole github.io origin | Only CineGraph can call it | ½ day |
| 4 | ~~Sports: "ESPN isn't answering" with a retry button~~ on every Sports page | Clarity | done (Dec 1) |
| 5 | ~~Size budget~~: each data build writes the first-load sizes to its summary and warns above the caps (`scripts/size_budget.py`) | Keeps the speed gains | done (Dec 1) |
| 6 | Unit tests for syncing comments and YouTube subscriptions between devices | Only covered end-to-end today | 1 h |
| 7 | Cache Wikidata answers between weekly builds | Build time and timeouts | 1 day |
| 8 | Free disk space on the owner's PC (96% full) | Local builds and tests were cut short | — |
| 9 | Style: a photo catalogue of the brands' shop pieces (category, brand, price), back on the Style Home | — | done (Dec 1) |

## Speed audit (November 30)

Measured on the live site with a fresh browser (desktop; a phone on 4G with a 4x slower CPU for the first visit).

| | Before | After |
|---|---|---|
| Style Home, first card | 7.1 s, 6.6 MB of film files downloaded | **1.5 s**, 180 KB |
| Any non-film space | waited for the whole film catalogue | loads only its own catalogue |
| Films Home, 10 ranked rows (CPU) | 2.3 s | **0.5-0.9 s** |
| My list sorted by match, 50 titles | rebuilt the profile per title | 16 ms |

- Cause 1: before the saved space and the link's `?d=` were read, the space read "films" for a moment and the film
  catalogue started downloading. Spaces now load once the space is known (`useDomain` in `lib/hooks.ts`).
- Cause 2: every ranking rebuilt the taste profile and every title's features. One context per memory state, and
  per-title scores cached on it, are shared by all rows of a page (`lib/engine/recommend.ts`). Results are identical.
- ESPN sometimes answers without its CORS header: the request is retried with a fresh URL (twice). ESPN also refuses
  headless browsers (403): measure Sports with a normal browser.
- Destinations' vectors (7,500 places) were 2.2 MB: spaces of 2,000+ items are now compressed like films (384 to 192
  dimensions) at the next data build.
- Still heavy: a first visit to Films downloads ~7.6 MB (catalogue 3 MB, vectors 2.9 MB). Next step: load the vectors
  after the first screen, and split the catalogue so the Home needs only the top titles.

## Design

Done this round: 3D poster on title pages (leans towards the cursor, glare, spring back; off with "reduce
motion"), cast strip with photos, person pages with spring-in header, spot cards with hover zoom and even rows,
skeletons that say what they wait for. Next ideas, by impact:

- A slow Ken Burns pan on the Home hero backdrop (CSS only, off with reduce motion).
- Shared-element transition from a card's poster to the title page (View Transitions API, supported in Chromium
  and Safari 18).
- A 3D "shelf" for sagas (posters in perspective, scroll to rotate) on the Sagas tab.
- The taste graph in WebGL (force layout with three.js) once it shows more than ~300 nodes.

## Audit (December 23)

Data read from the published catalogue, code and live site checked. What was fixed in this round is marked.

| Severity | Finding | Status |
|---|---|---|
| High | Searching a person needed the exact spelling: "cuaron" found nobody, "lee" ranked Brendan Gleeson and John Cleese before Ang Lee, writers who don't act or direct were left out | **Fixed** (`searchPeople`) |
| High | Agora could be started but never answered: no model was configured, nothing said so, and the page's commands only worked from the folder above the repository | **Fixed**: picks a ready model by itself, says what is missing, `start.cmd` |
| High | French cinema is thin: 725 French-language titles of 23,338 (3%), because titles are picked by worldwide popularity. Quentin Dupieux has 1 film, Céline Sciamma 2, Claude Chabrol none | Open, first below |
| Medium | 211 of 344 brands were shown by a Commons photo, often a head office or a storefront | **Fixed**: logos |
| Medium | Nobody could see whom they follow: follows only showed as rows on Home | **Fixed**: People I follow |
| Medium | Two thirds of the titles (15,098) have no streaming service in France listed, 6,161 no subgenre | Open |
| Low | 628 films without a director, 265 titles without a cast, mostly documentaries and concerts | Open |

`npm audit`: nothing. The last five weekly builds succeeded.

### Next, by value

1. **Whole filmographies**: add every film of the directors you follow, and of any director with two titles in the
   catalogue, then French-language films with 200 votes or more. TMDB has both lists.
2. **A faster way in than swiping, for films**: a wall of posters, one tap per film seen, then only the seen ones to rate.
3. **New from people you follow** on Home, with a calendar of their announced films.
