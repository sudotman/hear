// Hear's service worker: the whole app opens offline, and shared links, text
// and files land in an on-device inbox even with no connection.
//
// `npm run build` replaces the HEAR_BUILD line below with the files of that
// build (see hearServiceWorkerManifest in vite.config.js). In `npm run dev`
// the worker is not registered.
const HEAR_BUILD = null;

const BUILD = HEAR_BUILD || { version: "dev", core: [], all: [] };
const SHELL_CACHE = `hear-shell-${BUILD.version}`;
// Hashed assets keep their names across builds, so one cache holds them all;
// activation drops the names the current build no longer ships.
const ASSET_CACHE = "hear-assets";
const PAGE_CACHE = "hear-pages";
const IMAGE_CACHE = "hear-images";
const MAX_IMAGES = 400;
// Hosts send `Vary: Origin`, and module scripts carry an Origin header that
// the precache fetch did not, so cache lookups ignore Vary: each URL here is
// one file whatever the request headers.
const MATCH = { ignoreVary: true };

const SCOPE = new URL(self.registration.scope);
const APP_PAGE = new URL("./", SCOPE).href;
const SHARE_PATH = new URL("./share-target", SCOPE).pathname;
const CORE_URLS = new Set(BUILD.core.map((path) => new URL(path, SCOPE).href));
const ALL_URLS = new Set(BUILD.all.map((path) => new URL(path, SCOPE).href));

// Cross-origin isolation (SharedArrayBuffer for threaded WASM) needs these on
// every page the worker answers, including ones served from its cache.
const ISOLATION_HEADERS = {
  "Cross-Origin-Opener-Policy": "same-origin",
  "Cross-Origin-Embedder-Policy": "require-corp",
  "Cross-Origin-Resource-Policy": "same-origin",
};

// Shared with inbox.js: database `hear-inbox`, store `items`, keyPath `id`.
const INBOX_DB = "hear-inbox";
const INBOX_STORE = "items";

self.addEventListener("install", (event) => {
  event.waitUntil((async () => {
    const shell = await caches.open(SHELL_CACHE);
    const assets = await caches.open(ASSET_CACHE);
    await Promise.all([...CORE_URLS].map(async (url) => {
      const hashed = /\/assets\//.test(url);
      if (hashed && await assets.match(url, MATCH)) return;
      const response = await fetch(url, { cache: "reload" });
      if (!response.ok) throw new Error(`Precache failed for ${url}`);
      await (hashed ? assets : shell).put(url, response);
    }));
    await self.skipWaiting();
  })());
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    const names = await caches.keys();
    await Promise.all(names
      .filter((name) => name.startsWith("hear-shell-") && name !== SHELL_CACHE)
      .map((name) => caches.delete(name)));
    if (HEAR_BUILD) {
      const assets = await caches.open(ASSET_CACHE);
      const requests = await assets.keys();
      await Promise.all(requests.filter((request) => !ALL_URLS.has(request.url)).map((request) => assets.delete(request)));
    }
    await self.clients.claim();
  })());
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  const url = new URL(request.url);

  if (request.method === "POST" && url.origin === SCOPE.origin && url.pathname === SHARE_PATH) {
    event.respondWith(receiveShare(request));
    return;
  }
  if (request.method !== "GET") return;

  if (url.origin === SCOPE.origin) {
    if (!url.pathname.startsWith(SCOPE.pathname)) return;
    const path = url.pathname.slice(SCOPE.pathname.length);
    // Only the app's own page is the app shell. Other navigations are files
    // opened or downloaded directly (the manifest, the .shortcut files) and
    // must get the file itself: answering them with the shell made iOS save
    // index.html as the shortcut.
    if (request.mode === "navigate" && (path === "" || path === "index.html")) {
      event.respondWith(appPage(request));
      return;
    }
    // The WebGPU stress harness always comes from the network, and so does
    // the shortcut: when a worker answers a download, iOS Safari drops its
    // type and saves it as "Send to Hear.shortcut.html", which Shortcuts
    // refuses to open.
    if (path.startsWith("webgpu-test") || path.startsWith("tts-lab") || path.endsWith(".shortcut")) return;
    if (path === "cover") {
      event.respondWith(cacheFirst(request, IMAGE_CACHE, { trim: true }));
      return;
    }
    if (path === "catalog") {
      event.respondWith(networkFirst(request, PAGE_CACHE));
      return;
    }
    if (path === "article" || path === "library" || path === "recover" || path === "sw.js") return;
    if (ALL_URLS.has(url.href) || CORE_URLS.has(url.href) || !HEAR_BUILD) {
      event.respondWith(cacheFirst(request, /\/assets\//.test(url.pathname) ? ASSET_CACHE : SHELL_CACHE));
    }
    return;
  }

  // Article and book artwork, so library covers still show offline.
  if (request.destination === "image" && /(^|\.)wikimedia\.org$|(^|\.)gutenberg\.org$|(^|\.)standardebooks\.org$|^assets\.openstax\.org$/.test(url.hostname)) {
    event.respondWith(cacheFirst(request, IMAGE_CACHE, { trim: true }));
  }
});

function isolated(response) {
  const headers = new Headers(response.headers);
  for (const [name, value] of Object.entries(ISOLATION_HEADERS)) headers.set(name, value);
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

// Every in-scope page is the same single-page app, so the cached shell
// answers them all, whatever the query string. Updates arrive with the next
// worker, which precaches its own matching shell.
async function appPage(request) {
  const cached = await (await caches.open(SHELL_CACHE)).match(APP_PAGE, { ...MATCH, ignoreSearch: true });
  if (cached) return isolated(cached);
  try {
    const response = await fetch(request);
    if (response.ok && response.type === "basic") {
      const shell = await caches.open(SHELL_CACHE);
      await shell.put(APP_PAGE, response.clone());
    }
    return response;
  } catch {
    return new Response("Hear is offline and has not been opened on this device yet.", {
      status: 503,
      headers: { "Content-Type": "text/plain; charset=utf-8", ...ISOLATION_HEADERS },
    });
  }
}

async function cacheFirst(request, cacheName, { trim = false } = {}) {
  const cache = await caches.open(cacheName);
  const cached = await cache.match(request, MATCH);
  if (cached) return cached;
  const response = await fetch(request);
  if (response.ok || response.type === "opaque") {
    // Opaque artwork can't satisfy require-corp; only keep readable copies.
    if (response.type !== "opaque") {
      await cache.put(request, response.clone());
      if (trim) trimCache(cache, MAX_IMAGES);
    }
  }
  return response;
}

async function networkFirst(request, cacheName) {
  const cache = await caches.open(cacheName);
  try {
    const response = await fetch(request);
    if (response.ok) await cache.put(request, response.clone());
    return response;
  } catch (error) {
    const cached = await cache.match(request, MATCH);
    if (cached) return cached;
    throw error;
  }
}

async function trimCache(cache, maxEntries) {
  const keys = await cache.keys();
  const excess = keys.length - maxEntries;
  for (let index = 0; index < excess; index += 1) await cache.delete(keys[index]);
}

// Web Share Target: Android and desktop Chromium post shared links, text and
// files here. Nothing leaves the device; the app picks the item up on open.
async function receiveShare(request) {
  let destination = new URL("./?shared=1", SCOPE);
  try {
    const form = await request.formData();
    const field = (name) => String(form.get(name) || "").trim().slice(0, 200_000);
    const files = form.getAll("files").filter((file) => typeof file === "object" && file && file.size > 0);
    const item = {
      id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
      createdAt: Date.now(),
      title: field("title"),
      text: field("text"),
      url: field("url"),
      files,
      status: "new",
    };
    if (!item.title && !item.text && !item.url && !files.length) throw new Error("Empty share");
    await putInboxItem(item);
    destination = new URL(`./?shared=${encodeURIComponent(item.id)}`, SCOPE);
  } catch {
    destination = new URL("./?shared=failed", SCOPE);
  }
  return Response.redirect(destination.href, 303);
}

function openInbox() {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open(INBOX_DB, 1);
    open.onupgradeneeded = () => {
      if (!open.result.objectStoreNames.contains(INBOX_STORE)) open.result.createObjectStore(INBOX_STORE, { keyPath: "id" });
    };
    open.onsuccess = () => resolve(open.result);
    open.onerror = () => reject(open.error);
  });
}

async function putInboxItem(item) {
  const database = await openInbox();
  await new Promise((resolve, reject) => {
    const transaction = database.transaction(INBOX_STORE, "readwrite");
    transaction.objectStore(INBOX_STORE).put(item);
    transaction.oncomplete = resolve;
    transaction.onerror = () => reject(transaction.error);
  });
  database.close();
}
