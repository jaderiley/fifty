// Fifty service worker: keeps the app itself working with no signal.
// Bump VERSION on every change, or phones keep the old copy.
const VERSION = "fifty-1.6.1";
const SHELL = [
  "./",
  "index.html",
  "css/app.css",
  "js/achievements.js",
  "js/logic.js",
  "js/app.js",
  "manifest.webmanifest",
  "fonts/barlow-condensed-700.woff2",
  "fonts/barlow-condensed-800.woff2",
  "fonts/barlow-500.woff2",
  "fonts/barlow-600.woff2",
  "icons/icon-180.png",
  "icons/icon-192.png",
  "icons/icon-512.png",
];

self.addEventListener("install", e => {
  e.waitUntil(caches.open(VERSION).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", e => {
  e.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k.startsWith("fifty-") && k !== VERSION).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

// The app's own files: from the cache, refreshed in the background.
// GitHub API calls never touch the cache.
self.addEventListener("fetch", e => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.origin !== self.location.origin) return;
  e.respondWith(
    caches.open(VERSION).then(async cache => {
      const key = e.request.mode === "navigate" ? "index.html" : e.request;
      const hit = await cache.match(key, { ignoreSearch: true });
      const net = fetch(e.request).then(r => {
        if (r && r.ok && r.type === "basic") cache.put(key, r.clone());
        return r;
      }).catch(() => null);
      if (hit) { e.waitUntil(net); return hit; }
      const r = await net;
      return r || new Response("Offline", { status: 503, statusText: "Offline" });
    })
  );
});
