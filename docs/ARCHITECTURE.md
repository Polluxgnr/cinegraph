# CineGraph architecture

Two halves with a hard boundary: an **offline pipeline** (Python, CI) that turns open data into compact
static assets, and an **on-device engine** (TypeScript, browser) that personalises, learns and remembers.

## 1. Offline pipeline (`backend/`, GitHub Actions weekly)

| Stage | Module | Notes |
|---|---|---|
| TMDB crawl | `ingest/tmdb_ingest.py`, `tmdb_client.py` | Daily ID exports → top-N stubs → details with `append_to_response` (credits, keywords, external ids, images, FR watch providers, alternative titles, collection). Async token bucket (30 req/s) + 16 concurrent + backoff on 429/5xx. State in the DB (`details_fetched_at`, `tmdb_attempts`): resumable. |
| Wikidata | `ingest/wikidata.py` | QIDs from TMDB ids (P4947/P4983); awards, nominations, based on, influenced by, series (sagas), follows, narrative location, main subject; core facts for titles TMDB hasn't filled. Batched SPARQL, ≤1 req/s, retries on truncated responses. |
| Links & images | `ingest/links.py` | AlloCiné (P1265/P1267), SensCritique (P10100), Letterboxd (P6127), IMDb, Wikipedia sitelinks; Wikipedia `pageimages` as poster fallback (50 titles/request). |
| MovieLens | `ingest/movielens.py` | `links.csv` → TMDB ids; ratings as a numpy file (not 32M rows in Postgres). |
| Knowledge graph | `recsys/graph.py` | `kg_nodes`/`kg_edges` in Postgres (typed edges: directed_by, written_by, stars, part_of_series, won, based_on…). |
| Embeddings | `recsys/embeddings.py` | `BAAI/bge-small-en-v1.5` via fastembed (ONNX, 384-d) on title + genres + keywords + people + overview; pgvector HNSW. LSA fallback offline. |
| CF | `recsys/cf.py` | Implicit ALS (Hu, Koren & Volinsky) on MovieLens; item factors exported. |
| Other domains | `domains/*.py` | YouTube RSS, TheMealDB, Deezer (+ related artists), Wikidata places / cars / brands. One `Item` shape for all. |
| Export | `export_static.py` | `catalog.core.json` and `catalog.extra.json`, by column with compact keys (documented in `manifest.film_keys`), people index, sagas, embeddings and CF factors as **int8 + per-row float32 scale** (384 B/title, cosine error < 1 %), reaction chips per title. |

The DB is carried between CI runs as a `pg_dump` in the private Actions cache (never published), so each weekly run is incremental. If a source
times out, that domain keeps last week's export.

## 2. On-device engine (`web/lib/engine/`)

### Profile (`profile.ts`)
Rebuilt from your answers on demand. Each answer has a taste value in [-1, 1] (loved 1, liked .6, ok 0,
not my thing -1, want .45, maybe .15, never -.6; "no idea" carries none; a star rating overrides).
Derived: weighted mean embedding (dislikes push at half strength), shrunk-mean affinities per tag, person,
original language and decade, runtime sweet spot (mean ± sd of liked films), reaction-chip counts
("Too long" → runtime penalty), and an **ALS user vector folded in** from item factors:
x = (YᵀY + Yᵤᵀ(Cᵤ−I)Yᵤ + λI)⁻¹ Yᵤᵀ Cᵤ p, solved with a Cholesky in the browser.

### Ranking (`score.ts`, `recommend.ts`)
Two stages, like production recommenders:
1. **Candidate generation** over the whole catalogue with a cheap score (profile cosine + tag affinity +
   graph score + popularity); top ~600 kept.
2. **Ranking** with 16 features: profile cosine, closest liked / disliked item, tag affinity, knowledge-graph
   score, CF score, people, VO language, decade, runtime fit, community rating, popularity, recency,
   next-in-saga, listed. A **logistic ranker** turns them into a match probability (shown as % and as
   predicted stars = 0.5 + 4.5p).

**Online learning** (`learn.ts`): each answer takes one SGD step on the features the item had *when you
answered* (no leakage), with an L2 pull towards the default weights so a few answers can't wreck it. The full
history is kept, so `relearn` replays it after a model change. The UI shows which signals your ranker
up- or down-weighted, and its running accuracy.

**Knowledge-graph paths**: candidate and liked titles share entities (director, writer, creator, cast,
composer, saga, award, source work, location, subject). Contribution = relation weight × idf(entity) ×
taste weight, capped per anchor; the strongest positive path is the explanation.

**Diversity**: MMR on embeddings (λ = 0.8). **Exploration**: ~12 % of slots; tags are Thompson-sampling arms
(Beta posteriors updated by every answer), the best-drawn tags get a slot, labelled "Exploring".

### Two catalogues (`wide.py`, `export_wide.py`, `lib/wide.ts`)
The main catalogue (`titles`) is downloaded at start and ranked. Nearly everything else on TMDB, about 240,000 films and
series, sits in `wide_titles` and is only fetched when needed: by the search (`search/s_<first 3 letters>.json.gz`), a
person's page (`filmo/<TMDB id % 2048>.json.gz`), a title's page, or because you answered or listed it
(`wide/<id % 4096>.json.gz`). These files are compressed and unpacked in the browser: plain, they would bring the site
close to the 1 GB GitHub Pages allows. Both tables draw their ids from one sequence and a promoted title keeps its id, so
your answers follow. Once fetched, a wide title is a row like any other: same content vector, same score.

`upcoming.json` feeds *Releases for you* (`lib/feed.ts`): dates from TMDB, French ones first, each title shown with its
reason or not at all.

### Swipe deck, for every space but films: active learning (`active.ts`)
Bayesian linear regression of your taste on a fixed 32-d Gaussian random projection z of each embedding.
Posterior covariance S = (λI + ZᵀZ/σ²)⁻¹. Next card maximises

  p_seen · ( √(zᵀSz) + v·coverage + x·match )

- uncertainty √(zᵀSz): where an answer teaches most;
- coverage: distance to everything already answered (visit every corner early);
- match: ranker probability, with weight x growing with the number of answers, so cards drift from
  "informative" to "informative *and* likely to please" as the profile firms up;
- p_seen: logistic on popularity percentile (within films / series), shifted towards well-known items when
  your recent "not seen / no idea" rate is high.
Films and series alternate. Sampling among the top 5 avoids a mechanical deck.

### Memory (`store.ts`, `sync.ts`)
One JSON document in IndexedDB: append-only `history` (source of truth), latest `feedback` per item, lists,
series progress, vault, learned weights and bandit arms, settings. Optional sync to a **private GitHub Gist**
(your token, kept locally): newest document wins, histories merged by timestamp. Secrets (Gist token,
Anthropic key) are never uploaded.

**Profiles.** Each profile is its own document (`state` for the first, `state:<id>` for the others) plus a
small `profiles` index; switching flushes the current document and loads the other. Each profile syncs to
its own Gist file. *Pick together* scores every item with both profiles' rankers and orders by
`0.7·min(p₁, p₂) + 0.3·√(p₁p₂)`: the weaker match dominates, so a title one person would hate never tops
the list. Loading is a single shared promise, so concurrent callers cannot overwrite early edits.

### Who likes what, and how it's used
- **Films**: MovieLens 32M (32 million ratings by 200,000 people) trains implicit ALS weekly in CI. Your answers are
  folded into that space in the browser (one Cholesky solve), so "people who loved what you loved" is a ranking
  feature from your third or fourth answer. Before that, predictions start from the crowd prior (TMDB rating shrunk
  by vote count) and hand over to your own model as answers accumulate (`blend`, weight n/(n+8)).
- **Music**: Deezer's "related artists" (built from listening co-occurrence) are graph edges in the catalogue and,
  live, the backbone of playlist suggestions: candidates are voted by every playlist artist they relate to, then
  weighted by your own model.
- **Everything**: answers lose up to half their weight over ~3 years (tastes drift; favourites never fade), and a list
  never shows more than two titles of one saga.

### Individual opinions vs general scores
The film recommender learns from **individual** ratings: MovieLens 32M is 32 million (person, film, rating) triples,
factorised with ALS so that "people who rated like you" becomes a feature, and your own answers are folded into
the same space. Per-film MovieLens averages (`mlr`, `mlc`) and TMDB's audience score are pooled into the crowd
prior. Critics' scores (Rotten Tomatoes, Metacritic, IMDb via Wikidata) are shown for transparency but are not
model inputs: they are sparse and not reliably dated. For music, Deezer's related artists come from aggregated
listening, not from individual profiles; other spaces rely on content similarity and popularity.

### Trips
`lib/spots.ts` fetches spots around a place (two SPARQL queries: notable things in a radius, then photo and kind),
adds filming locations of films you loved, and ranks them with the kinds of spots you star. `planDays` splits a
trip's spots into days with k-means on coordinates (farthest-point initialisation, longitude scaled by
cos(latitude)) and orders each day as a nearest-neighbour walk. Trips sync with the rest of a profile.

### Live sources in the browser
Deezer (JSONP: top songs, previews, albums, related, playlists), Wikidata SPARQL (CORS: best spots around a place,
filming locations of your films), YouTube embeds (trailers, videos), Spotify and Google OAuth (your own clients,
tokens kept per tab). Nothing is proxied: the static site talks to them directly.

### AI (`ai.ts`, optional)
With your Anthropic key (browser-only): Claude parses free-text requests into a JSON intent (structured
outputs) and writes a taste portrait. Without it, a regex parser handles "like X but funnier, under 2h,
on Netflix" and summaries are template-based.

## 3. Web app (`web/`)
Next.js App Router, `output: "export"` (pure static), Tailwind, `motion` for gestures, `react-force-graph-2d`
for the graph. Query-string routes (`/item/?k=films:123`) keep the export small. PWA: manifest with a share
target (share a link from any app into the Vault). The service worker (`public/sw.js`) serves scripts from its
cache, pages from the network unless it takes over 3 seconds, and the last complete catalogue at once: a newer one is
downloaded whole behind the page and takes over on the next visit. It keeps the last 400 images.

**First screen.** The last picks shown on a device are kept (`lib/lastPicks.ts`) and drawn at once on the next visit,
while the catalogue loads in stages: titles first, then vectors, tastes, people and the wide catalogue when needed.

## 4. Quality
- Python: pytest (unit + a Postgres end-to-end ranking test) in CI with a pgvector service container.
- TypeScript: ESLint, `tsc --noEmit`, Vitest on the engine.
- Hard filters (romance / musicals / laugh-track sitcoms) computed in the pipeline (`config/hard_filters.yaml`),
  switchable in Settings.

## 5. Legacy server mode
`backend/cinegraph/api` (FastAPI) and the Postgres-side ranker (`recsys/pipeline.py`, LightGBM LambdaRank)
are the v1 server implementation. They still run (`docker compose --profile server up`) and their tests still
pass; the static app reimplements the online parts in the browser.

## Measured quality
`backend/cinegraph/recsys/evaluate.py`, run weekly after the models: for up to 2,000 MovieLens users with at
least 15 positives (ratings >= 4/5), 20% of positives are hidden; ALS is trained without them, and each method
ranks the catalogue films the user hasn't rated. HR@10 = share of users with a hidden favourite in the top 10,
NDCG@10 = how high, Recall@20 = what share comes back. Methods: most popular, content (mean embedding of known
positives), ALS, and a z-score blend. Blend weights are chosen on half of the users and reported on the other
half. Results go into `manifest.json` (`eval`), the README badge and the Taste page, and the browser ranker
starts from weights scaled by the measured CF/content ratio (`tunePrior`).

## Catalogue format 3
`films/catalog.core.json` keeps what ranking and cards need: link ids (`x`: tmdb, imdb, wikidata, allociné,
senscritique, letterboxd, wikipedia) instead of URLs, TMDB poster/backdrop paths, 8 keywords, 8 cast. Synopsis,
full keywords and cast, rent offers, nominations and JustWatch links are in `films/details/<id % detail_shards>.json`,
fetched when a film is displayed (`filmDetails`). Embeddings are PCA-reduced to 192 dimensions.

## Guards around the weekly build
What you answer is stored under our own title ids, which come from the build's database. `cinegraph/release.py` protects them:
- `adopt-ids`, before the crawl: an empty database takes back the ids of the published catalogue, and a restored one
  must agree with them (at most 1 title in 1,000 may differ), or the build stops;
- `check-release`, before publishing: files present, vectors of the right size, no part of the films under 90% of last
  week's, no other space under 50%, no id moved. Otherwise the catalogue online stays.

The database is saved as soon as the crawl is over, so a later failure costs no hours of it. A source that is down keeps
last week's data and turns the run red at the end. The archive is uploaded beside the old one, then renamed.

## Security model
Static site, no backend, so the threats are a malicious script on the page and someone reading the browser's
storage. Tokens (GitHub, Anthropic) are encrypted with AES-GCM before any write, using a non-extractable
CryptoKey kept in IndexedDB; plain values exist only in memory. A Content-Security-Policy (meta tag; GitHub Pages
can't send headers) restricts scripts to the site, Deezer JSONP and Google sign-in, and network calls to the
services the app uses. `'unsafe-inline'` remains for scripts because a static Next.js export inlines its boot
data and nonces need a server. Device pairing uses a QR code that disappears after two minutes.

## Sync and deletions
Each profile is one Gist file. A round reads the Gist, merges every profile (history union, newest answer per
item, unions of notes, own items and trips), applies what's new locally and writes back. Deletions are recorded
in `deleted` ("list:<key>", "custom:<id>", "trip:<id>", "vault:<id>", "hist:<key>|<at>") and win over anything
older; profile deletions are recorded in the profiles file.
