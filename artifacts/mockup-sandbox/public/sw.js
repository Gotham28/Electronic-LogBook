const SHELL_CACHE = "elogbook-shell-v1";
const ASSETS_CACHE = "elogbook-assets-v1";
const CURRENT_CACHES = new Set([SHELL_CACHE, ASSETS_CACHE]);
const MAX_ASSET_ENTRIES = 200;
const ASSET_PREFIX_RE = /^\/(assets|fonts)\//;
const EXACT_ASSET_PATHS = new Set([
  "/site.webmanifest",
  "/favicon-192x192.png",
  "/favicon-512x512.png",
  "/maskable-192x192.png",
  "/maskable-512x512.png",
  "/apple-touch-icon.png",
]);

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(SHELL_CACHE)
      .then((cache) => cache.add("/"))
      .catch(() => {})
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((names) =>
        Promise.all(
          names
            .filter((name) => !CURRENT_CACHES.has(name))
            .map((name) => caches.delete(name)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

async function trimAssetsCache(cache) {
  const keys = await cache.keys();
  while (keys.length > MAX_ASSET_ENTRIES) {
    const oldest = keys.shift();
    if (oldest) {
      await cache.delete(oldest);
    }
  }
}

async function handleNavigation(request) {
  try {
    const response = await fetch(request);
    const contentType = response.headers.get("content-type") || "";
    if (
      response.status === 200 &&
      response.type === "basic" &&
      contentType.includes("text/html")
    ) {
      const cache = await caches.open(SHELL_CACHE);
      await cache.put("/", response.clone());
    }
    return response;
  } catch {
    const cache = await caches.open(SHELL_CACHE);
    const cached = await cache.match("/");
    return cached || Response.error();
  }
}

async function cacheAssetResponse(request, response) {
  const contentType = (response.headers.get("content-type") || "").toLowerCase();
  if (
    response.status === 200 &&
    response.type === "basic" &&
    !contentType.includes("text/html")
  ) {
    const cache = await caches.open(ASSETS_CACHE);
    await cache.put(request, response.clone());
    await trimAssetsCache(cache);
  }
}

async function handleStaticAsset(request) {
  const cache = await caches.open(ASSETS_CACHE);
  const cached = await cache.match(request);
  if (cached) {
    return cached;
  }
  try {
    const response = await fetch(request);
    await cacheAssetResponse(request, response);
    return response;
  } catch {
    return Response.error();
  }
}

async function handleNetworkFirstAsset(request) {
  try {
    const response = await fetch(request);
    await cacheAssetResponse(request, response);
    return response;
  } catch {
    const cache = await caches.open(ASSETS_CACHE);
    const cached = await cache.match(request);
    return cached || Response.error();
  }
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;
  if (request.headers.has("Authorization")) return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith("/api/") || url.pathname === "/api") return;
  if (url.pathname.startsWith("/.well-known/")) return;

  if (request.mode === "navigate") {
    event.respondWith(handleNavigation(request));
    return;
  }

  if (ASSET_PREFIX_RE.test(url.pathname)) {
    event.respondWith(handleStaticAsset(request));
    return;
  }

  if (EXACT_ASSET_PATHS.has(url.pathname)) {
    event.respondWith(handleNetworkFirstAsset(request));
  }
});

// R11: push and notificationclick handlers go here.
