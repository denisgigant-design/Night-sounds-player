const CACHE = "night-sounds-player-v9";
const CORE = ["./", "./index.html", "./manifest.webmanifest", "./icon.svg", "./icon-maskable.svg", "./audio-data-1.js", "./audio-data-2.js", "./audio-data-3.js", "./audio-data-4.js", "./audio-data-5.js", "./audio-data-6.js", "./audio-data-7.js", "./audio-data-8.js", "./audio-data-9.js", "./assets/marble.jpg", "./assets/clear.jpg", "./assets/leather.jpg", "./assets/img-11199e129b.webp", "./assets/img-14d1ac50bb.jpg", "./assets/img-262ce7e169.png", "./assets/img-32b76f86c8.webp", "./assets/img-33386c9ca1.webp", "./assets/img-38df1dce9f.webp", "./assets/img-3f84595ac3.webp", "./assets/img-45958d06ee.webp", "./assets/img-4997ce1096.webp", "./assets/img-4b9e006f30.webp", "./assets/img-4bb94103b8.webp", "./assets/img-526ecbd543.webp", "./assets/img-565597ccb1.webp", "./assets/img-5bc4da79dc.webp", "./assets/img-688013f1a1.webp", "./assets/img-6b0ec5eeff.webp", "./assets/img-76dcfe395e.webp", "./assets/img-78b226c396.webp", "./assets/img-7e8e6a38d4.webp", "./assets/img-89ad0b7870.webp", "./assets/img-a34a941494.webp", "./assets/img-a8cd5db33c.webp", "./assets/img-ae4e1a9cfe.webp", "./assets/img-b20823429f.webp", "./assets/img-b5927777f4.webp", "./assets/img-bff2597a6a.webp", "./assets/img-c0edc4312c.webp", "./assets/img-ca355525eb.webp", "./assets/img-d31840d25b.webp", "./assets/img-dbf84350c2.webp", "./assets/img-df4def3000.webp", "./assets/img-e410418bca.webp", "./assets/img-e554e73cb0.webp", "./assets/img-efb3e0ebbd.webp", "./assets/img-fb1ce97017.webp", "./assets/img-fba2b5148d.webp", "./assets/img-fc48eafb73.webp", "./assets/img-fe2312a126.webp", "./assets/img-ffecde6f0f.webp", "./assets/audio/fan-box.m4a", "./assets/audio/fan-ceiling.m4a", "./assets/audio/fan-desk.m4a", "./assets/audio/fan-purifier.m4a", "./assets/audio/fan-tower.m4a", "./assets/audio/noise-brown.m4a", "./assets/audio/noise-deep.m4a", "./assets/audio/noise-green.m4a", "./assets/audio/noise-pink.m4a", "./assets/audio/noise-white.m4a", "./assets/audio/ocean-calm.m4a", "./assets/audio/ocean-deep.m4a", "./assets/audio/ocean-storm.m4a", "./assets/audio/ocean-surf.m4a", "./assets/audio/ocean-tide.m4a", "./assets/audio/rain-downpour.m4a", "./assets/audio/rain-drizzle.m4a", "./assets/audio/rain-roof.m4a", "./assets/audio/rain-steady.m4a", "./assets/audio/rain-thunder.m4a", "./assets/audio/vacuum-classic.m4a", "./assets/audio/vacuum-handheld.m4a", "./assets/audio/vacuum-light.m4a", "./assets/audio/vacuum-robot.m4a", "./assets/audio/vacuum-supermax.m4a"];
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
