// Requital's service worker: notifications, and one plain page when there is no
// connection. It never stores an answer from the shop, so nothing of one person
// is left for the next person on the same phone.
const SHELL = "requital-shell-1";
const OFFLINE = "/offline.html";

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(SHELL).then((c) => c.addAll([OFFLINE, "/brand/icon-192.png"])).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((names) => Promise.all(names.filter((n) => n !== SHELL).map((n) => caches.delete(n))))
      .then(() => self.clients.claim()),
  );
});

// Only a page that could not be loaded at all. Everything else goes to the network.
self.addEventListener("fetch", (event) => {
  if (event.request.mode !== "navigate") return;
  event.respondWith(fetch(event.request).catch(() => caches.match(OFFLINE).then((page) => page || Response.error())));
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
