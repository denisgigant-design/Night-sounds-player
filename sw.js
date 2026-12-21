const CACHE = "night-sounds-player-v11";
const CORE = ["./", "./index.html", "./manifest.webmanifest", "./icon.svg", "./icon-maskable.svg", "./audio-data-1.js", "./audio-data-2.js", "./audio-data-3.js", "./audio-data-4.js", "./audio-data-5.js", "./audio-data-6.js", "./audio-data-7.js", "./audio-data-8.js", "./audio-data-9.js", "./style-1.css", "./style-2.css", "./style-3.css", "./style-4.css", "./style-5.css", "./style-6.css", "./style-7.css", "./assets/audio/fan-box.m4a", "./assets/audio/fan-ceiling.m4a", "./assets/audio/fan-desk.m4a", "./assets/audio/fan-purifier.m4a", "./assets/audio/fan-tower.m4a", "./assets/audio/noise-brown.m4a", "./assets/audio/noise-deep.m4a", "./assets/audio/noise-green.m4a", "./assets/audio/noise-pink.m4a", "./assets/audio/noise-white.m4a", "./assets/audio/ocean-calm.m4a", "./assets/audio/ocean-deep.m4a", "./assets/audio/ocean-storm.m4a", "./assets/audio/ocean-surf.m4a", "./assets/audio/ocean-tide.m4a", "./assets/audio/rain-downpour.m4a", "./assets/audio/rain-drizzle.m4a", "./assets/audio/rain-roof.m4a", "./assets/audio/rain-steady.m4a", "./assets/audio/rain-thunder.m4a", "./assets/audio/vacuum-classic.m4a", "./assets/audio/vacuum-handheld.m4a", "./assets/audio/vacuum-light.m4a", "./assets/audio/vacuum-robot.m4a", "./assets/audio/vacuum-supermax.m4a"];
self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => Promise.all(CORE.map((u) => c.add(u).catch(() => {})))).then(() => self.skipWaiting()));
});
self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});
self.addEventListener("fetch", (event) => {
  if (event.request.method !== "GET") return;
  event.respondWith(
    caches.match(event.request, { ignoreSearch: true }).then((cached) => {
      const network = fetch(event.request)
        .then((res) => {
          if (res && res.ok && new URL(event.request.url).origin === self.location.origin) {
            const copy = res.clone();
            caches.open(CACHE).then((c) => c.put(event.request, copy));
          }
          return res;
        })
        .catch(() => cached);
      return cached || network;
    })
  );
});
