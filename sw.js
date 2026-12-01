/* TK Portfolio service worker
   - the page itself (index.html) and its content (data/content.js) always come fresh from the network;
     the saved copies are only used offline
   - pictures, fonts and the CDN libraries are saved the first time they are viewed, then load instantly
   - videos, 3D models and PDFs are never saved (too big) */
const SHELL = "tk-shell-v4";
const MEDIA = "tk-media-v4";
const MEDIA_MAX = 260;

self.addEventListener("install", e => {
  self.skipWaiting();
  e.waitUntil(caches.open(SHELL).then(c => c.addAll(["./", "data/content.js", "manifest.webmanifest", "icons/icon-192.png"])).catch(() => {}));
});

self.addEventListener("activate", e => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (k !== SHELL && k !== MEDIA) await caches.delete(k);
    await self.clients.claim();
  })());
});

const CDN = /^https:\/\/(cdn\.jsdelivr\.net|cdnjs\.cloudflare\.com|fonts\.googleapis\.com|fonts\.gstatic\.com)\//;
const SAVE = /\.(jpe?g|png|webp|gif|svg|woff2?)$/i;

async function trim() {
  const c = await caches.open(MEDIA), keys = await c.keys();
  for (let i = 0; i < keys.length - MEDIA_MAX; i++) await c.delete(keys[i]);
}

self.addEventListener("fetch", e => {
  const req = e.request;
  if (req.method !== "GET" || req.headers.has("range")) return;
  const url = new URL(req.url);
  const same = url.origin === self.location.origin;

  /* the page: network first, so an update is never stuck behind an old copy */
  if (req.mode === "navigate" || (same && (url.pathname.endsWith("/") || url.pathname.endsWith(".html")))) {
    e.respondWith((async () => {
      try {
        const res = await fetch(req, { cache: "no-store" });
        if (res.ok) { const c = await caches.open(SHELL); c.put("./", res.clone()); }
        return res;
      } catch (err) {
        return (await caches.match(req)) || (await caches.match("./")) || Response.error();
      }
    })());
    return;
  }

  /* portfolio content: network first (new posts appear straight away), saved copy when offline */
  if (same && url.pathname.endsWith("/data/content.js")) {
    e.respondWith((async () => {
      try {
        const res = await fetch(req, { cache: "no-cache" });
        if (res.ok) { const c = await caches.open(SHELL); c.put("data/content.js", res.clone()); }
        return res;
      } catch (err) {
        return (await caches.match("data/content.js")) || Response.error();
      }
    })());
    return;
  }

  /* pictures, fonts, libraries: show the saved copy at once, refresh it in the background */
  if ((same && SAVE.test(url.pathname)) || CDN.test(req.url)) {
    e.respondWith((async () => {
      const c = await caches.open(MEDIA);
      const hit = await c.match(req);
      const net = fetch(req).then(res => {
        if (res && (res.ok || res.type === "opaque")) { c.put(req, res.clone()); trim(); }
        return res;
      }).catch(() => null);
      if (hit) { e.waitUntil(net); return hit; }
      return (await net) || Response.error();
    })());
  }
  /* everything else (videos, .stl, .pdf, analytics) goes straight to the network */
});
