# agora

Ask anything. agora searches what real people say on YouTube, Bluesky, Mastodon, Lemmy, Stack Exchange, Hacker News,
Reddit, your own imports and the open web. It reads the posts **and the comments**, then gives you a cited answer: what
most people agree on, where they disagree, the official line against lived experience, warnings, and a map when the
answer is a set of places.

It runs on your own PC, starts with Windows, and answers inside CineGraph, on that PC or on your phone. The model is
swappable: Claude with your plan, a local one (Ollama, LM Studio) or a hosted one (Gemini, Groq, OpenRouter free tiers).

## Setup

On Windows, double-click `start.cmd` once. It installs everything in this folder, and from then on Agora starts by itself
with your session, without a window. Elsewhere, or by hand (with [uv](https://docs.astral.sh/uv/)):

```bash
uv venv --python 3.12 && uv pip install -e ".[dev]"
uv run python -m agora autostart on      # Windows only: off | status
uv run python -m agora                   # or run it yourself, in a window
```

To change a setting, copy `config.example.toml` to `config.toml` and edit it. Its log is `data/agora.log`.

**1. A model.** Agora takes the first one that is ready (`default_model = "auto"`). With a Claude plan and the
`claude` command, run `claude auth login` once. Answers count towards your plan's limits. The free local route: install
[Ollama](https://ollama.com), then `ollama pull qwen3:8b`. Or a free API key (`GEMINI_API_KEY`, `GROQ_API_KEY`,
`OPENROUTER_API_KEY`). Put your keys in a file of your own and name it in `[server] secrets`: it is read again each time
CineGraph looks for Agora, so a new key works without a restart.

Ollama gives a model 4,096 tokens to read on a PC with less than 24 GB of graphics memory, room for a few sources. Agora
asks Ollama for that number, sends the best sources that fit and tells you how many it left out. For fuller answers, raise
the context length in Ollama's settings, or set `OLLAMA_CONTEXT_LENGTH=16384` and restart it. That takes more memory.

**2. Your phone.** With [Tailscale](https://tailscale.com) on the PC and the phone, and HTTPS certificates turned on for
your network: write the PC's Tailscale name in `config.toml` (`[server] hosts = ["my-pc.my-network.ts.net"]`), restart
Agora, then run `tailscale serve --bg http://127.0.0.1:8765`. Only your own devices reach that address. CineGraph learns
it from the PC and, with sync on, your phone gets it too. The PC must be on.

**3. What you send (optional).** Instagram and TikTok let no personal program read them. On CineGraph's *Ask people*
page, **Send to Agora** keeps the text of a post you are reading. Your Instagram export (JSON format) adds the posts you
liked and saved:

```bash
python -m agora import instagram path/to/export.zip
```

Discord exports (DiscordChatExporter, JSON) and any JSON, TXT, Markdown or HTML go into `data/imports/`. All of it is
searched on your PC; only the extracts used for an answer go to the model you picked.

**4. Your accounts (optional, off by default).** TikTok, Instagram, X and Reddit can be read through a Chrome window signed
in as you: `python -m agora login`, then tick them in the interface. These sites forbid automatic reading and can
restrict the account, so use a secondary one. Google Maps uses the same window without an account.

## Use

In CineGraph: the *Ask people* page, and the same panel on each film, place, brand or car. A search goes on when you close
the page, and its answer waits in the history.

```bash
python -m agora ask "cliff diving spots near Marseille" --mode quick --sources youtube,web
python -m agora sources          # what's ready and what needs setup
```

Agora also has its own page, http://127.0.0.1:8765: pick the model and depth at the top, tick sources on the left, set your
profile (top right) so answers fit you. **Ask** asks you refining questions first; **Search now** skips them. Every `[n]` in an
answer jumps to the source it came from.

Depth: **Quick** reads ~8 results, **Standard** ~20, **Deep** ~40, each with its comments. Tune in
`[search.modes]`. The same question within `keep_days` days gets the kept answer.

| Source | How it is read |
|---|---|
| YouTube | official API with your free key, else yt-dlp |
| Bluesky, Mastodon (hashtags), Lemmy, Stack Exchange, Hacker News | public APIs, no key |
| Reddit | extracts shown by a search engine; whole threads with a key made before Reddit stopped giving them |
| X | paid API, off by default, with a monthly budget |
| Web | search engine, then each page's text |

## Transcribe: any video into text

The **Transcribe** tab (and `POST /api/transcribe`, which CineGraph's video pages and *Ask people* page use)
turns a video or audio file, or a link, into timestamped text, free and on your PC:

- **A YouTube link**: the video's own captions first (uploaded ones, else YouTube's automatic ones in the
  video's language). Only the caption track is fetched; it takes seconds.
- **No captions, another site (Vimeo, a podcast, a direct .mp4…), or a file you drop in**: the audio goes
  through [faster-whisper](https://github.com/SYSTRAN/faster-whisper), an open Whisper model running on the
  CPU. The language is detected by itself.

Click a timestamp to play from there, search inside the transcript, copy it, download it as `.txt` or
`.srt` subtitles, or **Summarise** it with the model picked at the top (summary plus timestamped key points).

DRM-protected, paid, members-only and private videos are refused, never worked around.

**Install.** `pip install -e .` brings `faster-whisper` (and PyAV, which carries its own FFmpeg libraries,
so mp4, mkv, mov, webm, mp3, m4a, wav… all decode without anything else). Installing
[ffmpeg](https://ffmpeg.org/download.html) as well (`winget install ffmpeg`) is recommended: yt-dlp uses it
for the few sites that serve audio in pieces. The model downloads once on first use, into the Hugging Face
cache.

**Model size** (`[transcribe] model` in `config.toml`, default `small`). Rough speeds on a recent 8-core
CPU with `int8`, for one hour of speech:

| Model | Download | Time for 1 h of audio | Quality |
|---|---|---|---|
| `tiny` | 75 MB | ~3 min | rough, fine to search through |
| `base` | 145 MB | ~5 min | decent in English |
| `small` | 465 MB | ~12 min | good in English and French (default) |
| `medium` | 1.5 GB | ~30 min | very good |
| `turbo` | 1.6 GB | ~25 min | near large-v3, faster |
| `large-v3` | 3 GB | ~60 min | best |

`beam_size = 1` roughly halves the time; an NVIDIA GPU (`device = "cuda"`, `compute_type = "float16"`) makes
any size several times faster.

## How it works

```
question ─► refining questions (model, uses your profile)
         ─► search plan: platform-specific queries, local-language queries, answer shape
         ─► all sources searched in parallel (browser sources one page at a time, at human pace)
         ─► ranked by relevance, engagement, freshness; spread across platforms
         ─► best results opened: full text + comments
         ─► model writes the cited answer; places geocoded onto a map (OpenStreetMap)
```

| File | What it does |
|---|---|
| `agora/pipeline.py` | The whole flow above |
| `agora/prompts.py` | Every instruction the model gets. Edit here to change its judgement |
| `agora/llm.py` | Model slot: OpenAI-compatible endpoints and Claude |
| `agora/jobs.py` | Searches that go on without the page, and the history |
| `agora/autostart.py` | Starting with Windows |
| `agora/rank.py` | Which results get read, without spending model calls |
| `agora/transcribe.py` | Video/audio to text: YouTube captions, else faster-whisper |
| `agora/sources/*.py` | One file per platform, discovered automatically |
| `agora/sources/browser.py` | The general reader for logged-in sites |
| `agora/web/index.html` | The interface (single file, no build step) |

## Adding a platform

Drop a file in `agora/sources/`. For a site readable in the browser, ten lines are enough:

```python
from .browser import BrowserSource

class Pinterest(BrowserSource):
    name, label = "pinterest", "Pinterest"
    description = "Pins and comments (logged-in browser)"
    search_url = "https://www.pinterest.com/search/pins/?q={q}"
    link_pattern = r"^/pin/\d+$"
    login_url = "https://www.pinterest.com/login/"
```

The general reader takes the visible text of each post (comments included) and the model separates
post, comments and replies, so no per-site parsing is needed. For a site with an API, subclass
`Source` and implement `search()` and `enrich()` (see `hackernews.py`).

## Adding a model

Any OpenAI-compatible server is one block in `config.toml`. Another kind: subclass `LLM` in
`llm.py` and register it in `PROVIDERS`.

## Tests

```bash
pytest                 # offline logic tests
pytest -m live         # real internet, stand-in model (no API key needed)
python tests/fake_server.py   # the interface on :8766 with the stand-in model
```

## Limits worth knowing

- It finds what's posted publicly or in groups your accounts are in. Word-of-mouth stays word-of-mouth.
- Browser sources are slow by design (a few seconds per page). Deep mode on TikTok + Instagram takes minutes.
- Mastodon and Lemmy are read from one server each (`config.toml`), which knows only part of the network.
- Sites change. The open sources use stable APIs; the browser reader only depends on what a post link
  looks like, so a redesign usually needs a one-line `link_pattern` fix.
- Scraped text goes to whichever model you pick. Use a local model for anything you want to stay on your PC.
