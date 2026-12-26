# Spec: poster wall, near-complete catalogue, release feed

## 1. Poster wall (replaces the swipe deck for films and series)

- `/swipe/` in Films shows a wall of posters, the ones you have most likely seen first. One tap: seen. Tap again: undo.
- "Rate" then asks about the ticked titles only, one large poster at a time, four verdicts, skippable.
- "Next posters" puts away the ones you left alone (on this device, for four months) and brings new ones.
- Same filters as the old deck, plus a search box. The library's "Add titles" tab is this same wall.
- Other spaces (music, recipes, style...) keep the deck: there, everything on a card can be judged at first sight.

## 2. Two-tier catalogue

| Tier | What | How the app gets it |
|---|---|---|
| core | what it is today, plus everything from 1,500 votes, French titles from 100, the 300 most awaited releases | downloaded at start, ranked for you |
| wide | films from 5 votes (2 when French), series from 3 (1 when French), and whatever a core director or creator made | fetched title by title: search, a person's page, a link, your library |

- Two tables, `titles` and `wide_titles`, one id sequence: a title keeps its id (and your answers) when it moves to core,
  and the queries written for the main catalogue stay as they are.
- Wide titles have the same content vector, so their match score is computed like any other.
- Files: `wide/<id % 4096>.json`, `search/s_<first 3 letters>.json`, `filmo/<TMDB person id % 2048>.json`.
- Details already fetched are refreshed: unreleased, recent and running titles weekly, the rest in rotation.
- Wide crawl is resumable and capped per run, most voted first.

## 3. Release feed on Home

From `films/upcoming.json`: released in the last 60 days, dated, or announced. A title shows up when there is a reason,
and the reason is written on it, strongest first:

1. someone you follow directs, creates, writes or plays in it;
2. it continues a saga or series you have seen (and didn't dislike);
3. a new season of a series you watch or liked;
4. it is on your list;
5. it is a strong match for your taste, in English, French or a language you have already liked something in.

Shown in this order: within three months, just out, further away, no date yet. French release dates when TMDB has them. Avoided people and your hard filters apply.

## Done when

Unit tests cover the pure parts (index keys, search, merge, reasons), end-to-end tests cover the three journeys, an older
data build still works with the new app, and the first load stays under the size budget.
