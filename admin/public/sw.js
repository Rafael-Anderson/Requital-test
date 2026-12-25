// Requital's service worker: notifications, and one plain page when there is no
// connection. It never stores an answer from the shop, so nothing of one person
// is left for the next person on the same phone.
//
// The phone app loads it as /sw.js?app=1. There it also keeps the rider's screens (the empty
// page and its files, never what is in them), so that a rider can open them with no signal.
const APP = new URL(self.location.href).searchParams.has("app");
const RIDER = "requital-rider-";
const SHELL = "requital-shell-1";
const OFFLINE = "/offline.html";

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(SHELL).then((c) => c.addAll([OFFLINE, "/brand/icon-192.png"])).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((names) => Promise.all(names.filter((n) => n !== SHELL && !n.startsWith(RIDER)).map((n) => caches.delete(n))))
      .then(() => self.clients.claim()),
  );
});

// Only a page that could not be loaded at all. Everything else goes to the network.
self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  if (APP && url.origin === self.location.origin && event.request.method === "GET") {
    if (url.pathname === "/deliveries" && event.request.mode === "navigate") {
      const network = () => fetch(event.request).catch(() => kept("/deliveries").then((page) => page || Response.error()));
      return event.respondWith(url.searchParams.has("saved") ? kept("/deliveries").then((page) => page || network()) : network());
    }
    // These never change under the same name.
    if (url.pathname.startsWith("/_next/static/")) return event.respondWith(kept(url.pathname).then((file) => file || fetch(event.request)));
  }
  // The app has its own first screen for a page that cannot be reached.
  if (event.request.mode !== "navigate" || APP) return;
  event.respondWith(fetch(event.request).catch(() => caches.match(OFFLINE).then((page) => page || Response.error())));
});

async function kept(path) {
  for (const name of await caches.keys()) {
    if (!name.startsWith(RIDER)) continue;
    const file = await (await caches.open(name)).match(path, { ignoreSearch: true, ignoreVary: true });
    if (file) return file;
  }
  return undefined;
}

// All of one version or none: a page without its files is worse than no page.
async function keep(path, seen) {
  const page = await fetch(path, { cache: "no-store" });
  if (!page.ok || page.redirected) return false;
  const html = await page.clone().text();
  const files = new Set(["/brand/icon-192.png"]);
  for (const [found] of html.matchAll(/\/_next\/static\/[^"'\\\s)<>?]+/g)) files.add(found);
  for (const address of seen) {
    const url = new URL(address, self.location.origin);
    if (url.origin === self.location.origin && url.pathname.startsWith("/_next/static/")) files.add(url.pathname);
  }
  const name = RIDER + Date.now();
  const cache = await caches.open(name);
  try {
    await cache.addAll([...files]);
    await cache.put(path, page);
  } catch (err) {
    await caches.delete(name);
    throw err;
  }
  for (const old of await caches.keys()) if (old.startsWith(RIDER) && old !== name) await caches.delete(old);
  return true;
}
self.addEventListener("message", (event) => {
  if (!APP || typeof event.data?.keep !== "string") return;
  const answer = event.ports[0];
  event.waitUntil(
    keep(event.data.keep, Array.isArray(event.data.files) ? event.data.files : []).then(
      (ok) => answer?.postMessage(ok),
      () => answer?.postMessage(false),
    ),
  );
});

self.addEventListener("push", (event) => {
  let m = {};
  try {
    m = event.data.json();
  } catch {
    // Still show something: iPhones stop a site that receives without showing.
  }
  event.waitUntil(
    self.registration.showNotification(m.title || "Requital", {
      body: m.body || "Open the app to see what is new",
      tag: m.tag || "requital",
      renotify: true,
      requireInteraction: true,
      vibrate: [350, 150, 350, 150, 350],
      icon: "/brand/icon-192.png",
      badge: "/brand/icon-192.png",
      data: { url: typeof m.url === "string" && m.url.startsWith("/") && !m.url.startsWith("//") ? m.url : "/" },
    }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = event.notification.data.url;
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((open) => {
      // An app already on the delivery screens shows the news itself.
      const here = open.find((c) => new URL(c.url).pathname.startsWith("/deliveries")) || open[0];
      if (!here) return self.clients.openWindow(url);
      return here.focus().then((c) => (new URL(c.url).pathname.startsWith("/deliveries") ? c : c.navigate(url)));
    }),
  );
});
