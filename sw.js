// Hält die App selbst vor, damit sie sofort und auch ohne Internet startet. Daten gehen nie hier durch (nur eigene Dateien).
// VERSION setzt tools/mobil-publish.js: Eine neue Fassung lädt im Hintergrund und gilt ab dem nächsten Öffnen
// (skipWaiting: auch wenn iOS die alte App noch im Hintergrund hält).
const VERSION = "4c7d95fd13", CACHE = "app-" + VERSION;
const FILES = ["./", "app.css", "app.js", "logik.js", "krypto.js", "bilder.js", "lib/marked.js", "lib/purify.js", "manifest.webmanifest", "symbol-180.png"];
self.addEventListener("install", e => e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES.map(f => new Request(f, { cache: "reload" })))).then(() => self.skipWaiting())));
self.addEventListener("activate", e => e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith("app-") && k !== CACHE).map(k => caches.delete(k))))));
self.addEventListener("fetch", e => {
  if (new URL(e.request.url).origin !== location.origin) return;
  e.respondWith(caches.open(CACHE).then(c => c.match(e.request, { ignoreSearch: true })).then(r => r || fetch(e.request)));
});
