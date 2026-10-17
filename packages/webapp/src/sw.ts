// Offline service worker (FR-WEB-1): precaches the app shell and serves it cache-first.
// Only same-origin GETs for the listed files are handled; nothing is ever sent anywhere,
// and no user content passes through here (the page makes no requests).

declare const __NEARSIDE_PRECACHE__: readonly string[];
declare const __NEARSIDE_VERSION__: string;

interface SwScope {
  addEventListener(type: "install" | "activate", fn: (e: ExtendableEvent) => void): void;
  addEventListener(type: "fetch", fn: (e: FetchEvent) => void): void;
  skipWaiting(): Promise<void>;
  readonly clients: { claim(): Promise<void> };
  readonly location: Location;
}
interface ExtendableEvent extends Event {
  waitUntil(p: Promise<unknown>): void;
}
interface FetchEvent extends ExtendableEvent {
  readonly request: Request;
  respondWith(r: Promise<Response> | Response): void;
}

const sw = self as unknown as SwScope;
const CACHE = `nearside-webapp-${__NEARSIDE_VERSION__}`;
const BASE = new URL("./", sw.location.href);
const FILES = new Set(__NEARSIDE_PRECACHE__.map((f) => new URL(f, BASE).href));

sw.addEventListener("install", (e) => {
  e.waitUntil(
    caches
      .open(CACHE)
      .then((c) => c.addAll([...FILES]))
      .then(() => sw.skipWaiting()),
  );
});

sw.addEventListener("activate", (e) => {
  e.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith("nearside-webapp-") && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => sw.clients.claim()),
  );
});

sw.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  url.search = "";
  url.hash = "";
  const key = url.href === BASE.href ? new URL("index.html", BASE).href : url.href;
  if (!FILES.has(key)) return;
  e.respondWith(caches.match(key).then((hit) => hit ?? fetch(req)));
});
