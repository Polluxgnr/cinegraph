// CineGraph service worker. Works under any base path (GitHub Pages serves /<repo>/).
// - pages: network first for a moment, then the copy kept from last time; build files have a hash in their name and
//   never change: cache first
// - catalogue: the last complete export answers at once. A newer one is downloaded behind the page, whole, and takes
//   over on the next visit, so a page never mixes two exports and never waits for the weekly download
// - images (TMDB, Wikimedia, YouTube, TheMealDB, Deezer): cache first, the last few hundred only
const SHELL = "cg-shell-v5";
const DATA = "cg-data-v4";
const IMAGES = "cg-img-v5";
const BASE = new URL(self.registration.scope).pathname.replace(/\/$/, "");
const IMAGE_HOSTS = ["image.tmdb.org", "upload.wikimedia.org", "commons.wikimedia.org", "i.ytimg.com", "www.themealdb.com", "e-cdns-images.dzcdn.net", "cdn-images.dzcdn.net"];
const PAGES = ["/", "/swipe/", "/discover/", "/lists/", "/item/", "/person/", "/people/", "/me/", "/settings/"];
const MAX_IMAGES = 400;
const MAX_BUILD_FILES = 250;
const PATIENCE = 3000; // a page that takes longer comes from the cache when there is one

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(SHELL).then((c) => c.addAll([`${BASE}/`, `${BASE}/manifest.webmanifest`])).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => ![SHELL, DATA, IMAGES].includes(k)).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

/** Keeps a copy for offline use. A full or unavailable storage must never cost the page its data. */
async function keep(cache, request, response) {
  try {
    await cache.put(request, response);
  } catch {
    /* quota exceeded, private mode: next time comes from the network */
  }
}

/** Oldest first: a cache lists its entries in the order they came in. */
async function trim(cache, max, of = () => true) {
  const keys = (await cache.keys()).filter(of);
  await Promise.all(keys.slice(0, Math.max(0, keys.length - max)).map((k) => cache.delete(k)));
}

// ---- pages and build files
/** One copy per page, whatever its query: /item/?k=... is the same file for every title. */
const pageKey = (url) => `${url.origin}${url.pathname}`;
const isBuildFile = (url) => url.pathname.startsWith(`${BASE}/_next/static/`);

async function page(req, url) {
  const cache = await caches.open(SHELL);
  const network = fetch(req).then(async (res) => {
    if (res.ok) await keep(cache, pageKey(url), res.clone());
    return res;
  });
  const old = await cache.match(pageKey(url));
  if (!old) return network.catch(async () => (req.mode === "navigate" && (await cache.match(`${BASE}/`))) || Response.error());
  return Promise.race([network.catch(() => old), new Promise((r) => setTimeout(() => r(old), PATIENCE))]);
}

async function buildFile(req) {
  const cache = await caches.open(SHELL);
  const hit = await cache.match(req);
  if (hit) return hit;
  const res = await fetch(req);
  if (res.ok) await keep(cache, req, res.clone());
  return res;
}

/** Once the first page is up: the main pages with their scripts, so they open at once and offline. */
async function warm() {
  const cache = await caches.open(SHELL);
  for (const p of PAGES) {
    try {
      const res = await fetch(`${BASE}${p}`);
      if (!res.ok) continue;
      const html = await res.clone().text();
      await keep(cache, `${self.location.origin}${BASE}${p}`, res);
      for (const src of new Set(html.match(/\/_next\/static\/[\w./~-]+\.(?:js|css|woff2)/g) ?? [])) {
        const u = `${self.location.origin}${BASE}${src}`;
        if (!(await cache.match(u))) await buildFile(new Request(u));
      }
    } catch {
      return; // offline
    }
  }
  await trim(cache, MAX_BUILD_FILES, (r) => isBuildFile(new URL(r.url)));
}
self.addEventListener("message", (event) => {
  if (event.data === "warm") event.waitUntil(warm());
});

// ---- catalogue
const MANIFEST = `${self.location.origin}${BASE}/data/manifest.json`;
/** Files read one title or one word at a time: only the ones you open are kept, and they aren't downloaded ahead. */
const isPiece = (url) => /\/films\/(details|people|credits|wide|search|filmo)\//.test(url.pathname);
const versionOf = (url) => url.searchParams.get("v");

/** A newer export: every whole file this device uses, then only the manifest that points to them. */
let refreshing = null;
function refresh() {
  refreshing ??= (async () => {
    const cache = await caches.open(DATA);
    const res = await fetch(MANIFEST, { cache: "no-cache" });
    if (!res.ok) return;
    const next = (await res.clone().json()).built_at;
    const old = await cache.match(MANIFEST);
    const now = old && (await old.json()).built_at;
    if (now && now !== next) {
      const files = new Set((await cache.keys()).map((r) => new URL(r.url)).filter((u) => versionOf(u) === now && !isPiece(u)).map((u) => u.pathname));
      for (const path of files) {
        const u = `${self.location.origin}${path}?v=${encodeURIComponent(next)}`;
        if (await cache.match(u)) continue;
        const file = await fetch(u);
        if (!file.ok && file.status !== 404) return; // try again on the next visit
        if (file.ok) await cache.put(u, file); // a full disk stops here: the export in use stays whole
      }
    }
    await cache.put(MANIFEST, res);
  })().catch(() => {}).finally(() => (refreshing = null));
  return refreshing;
}

async function manifest(event) {
  const cache = await caches.open(DATA);
  const hit = await cache.match(MANIFEST);
  if (!hit) {
    const res = await fetch(event.request);
    if (res.ok) await keep(cache, MANIFEST, res.clone());
    return res;
  }
  // what the current export doesn't use any more goes now: no page is reading an older one
  const v = (await hit.clone().json()).built_at;
  event.waitUntil((async () => {
    for (const r of await cache.keys()) if (versionOf(new URL(r.url)) !== v && r.url !== MANIFEST) await cache.delete(r);
    await refresh();
  })());
  return hit;
}

async function dataFile(req) {
  const cache = await caches.open(DATA);
  const hit = await cache.match(req);
  if (hit) return hit;
  const res = await fetch(req);
  if (res.ok) await keep(cache, req, res.clone());
  return res;
}

// ---- images
async function image(req) {
  const cache = await caches.open(IMAGES);
  const hit = await cache.match(req.url);
  if (hit) return hit;
  // asked with CORS: a copy the browser can't look into counts for megabytes of storage each, enough to fill the
  // whole quota with a few hundred posters and keep your answers from being saved
  const res = await fetch(req.url, { mode: "cors", credentials: "omit", referrerPolicy: "no-referrer" }).catch(() => null);
  if (!res?.ok) return res ?? fetch(req);
  void keep(cache, req.url, res.clone()).then(() => (Math.random() < 0.05 ? trim(cache, MAX_IMAGES) : undefined));
  return res;
}

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (IMAGE_HOSTS.includes(url.hostname)) {
    if (req.destination === "image") event.respondWith(image(req));
    return;
  }
  if (url.origin !== self.location.origin || !url.pathname.startsWith(`${BASE}/`)) return;
  if (`${url.origin}${url.pathname}` === MANIFEST) event.respondWith(manifest(event));
  else if (url.pathname.startsWith(`${BASE}/data/`)) event.respondWith(dataFile(req));
  else if (isBuildFile(url)) event.respondWith(buildFile(req));
  else event.respondWith(page(req, url));
});
