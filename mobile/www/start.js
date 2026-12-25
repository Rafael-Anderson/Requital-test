// The app's own first screen, kept inside the app so it always opens. It asks the
// server whether this version is still supported, then opens the admin. With no
// connection it says so and carries on by itself.

// Where a link leads inside the admin, or null when it is not one of ours.
// Mirrored by hand in admin/lib/native.ts (linkPath).
function linkPath(link, adminUrl) {
  let url;
  try {
    url = new URL(link);
  } catch {
    return null;
  }
  if (url.protocol === "requital:") {
    // requital://orders/12 has "orders" as its host; requital:///orders/12 has none.
    const path = "/" + [url.host, url.pathname.replace(/^\/+/, "")].filter(Boolean).join("/");
    return path + url.search;
  }
  return url.origin === new URL(adminUrl).origin ? url.pathname + url.search + url.hash : null;
}

const RETRY_MS = 5000;

function startScreen({ native, params, storage, go, show, timer = setTimeout }) {
  const SEEN = "requital_link";
  let waiting = null;
  let busy = false;
  // Sent back from the saved deliveries: they did not open, so do not try them again.
  let tried = /[?&]saved=1\b/.test(params.get("to") || "");
  let to = params.get("to");
  if (to !== null && (tried || !to.startsWith("/"))) to = "/";
  let settings;

  // The link the app was opened with counts once: the phone keeps it for as long as the
  // app runs, and the screen may be needed again later for something else.
  async function firstLink() {
    const { url } = (await native("App", "getLaunchUrl").catch(() => null)) || {};
    if (!url || storage.getItem(SEEN) === url) return null;
    storage.setItem(SEEN, url);
    return linkPath(url, settings.adminUrl);
  }

  async function open() {
    if (busy) return;
    busy = true;
    waiting = null;
    try {
      if (!settings) settings = await native("RequitalShell", "settings");
      const link = await firstLink();
      if (link) to = link;
      else if (to === null) to = "/";
      let answer;
      try {
        answer = await native("CapacitorHttp", "request", {
          url: `${settings.apiUrl}/app/version?platform=${settings.platform}&version=${settings.version}`,
          method: "GET",
          connectTimeout: 8000,
          readTimeout: 8000,
        });
      } catch {
        return later("offline");
      }
      if (answer.status >= 500) return later("server");
      const data = typeof answer.data === "string" ? safeJson(answer.data) : answer.data;
      // Anything unexpected lets the person in: only a clear "too old" stops them.
      if (answer.status === 200 && data && data.supported === false) return show("update", { storeUrl: data.storeUrl });
      go(settings.adminUrl + to);
    } finally {
      busy = false;
    }
  }

  function later(reason) {
    // A rider on the road: their deliveries as last saved, kept in this app by the admin.
    if (settings.saved && !tried) {
      tried = true;
      return go(settings.adminUrl + "/deliveries?saved=1");
    }
    show(reason, {});
    waiting = timer(open, RETRY_MS);
  }

  return {
    open,
    // A tap, or the phone saying it is back online: do not wait for the timer.
    now() {
      if (waiting !== null) {
        clearTimeout(waiting);
        waiting = null;
      }
      return open();
    },
    // A link tapped while this screen is up.
    link(url) {
      const path = linkPath(url, settings ? settings.adminUrl : "https://admin.requital.io");
      if (path) {
        storage.setItem(SEEN, url);
        to = path;
      }
      return this.now();
    },
  };
}

function safeJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

const WORDS = {
  offline: ["No connection", "Check your Wi-Fi or mobile data. Requital opens by itself as soon as you are back online.", "Try again"],
  server: ["Requital is not answering", "This is on our side and usually takes a minute or two. Nothing you saved is lost.", "Try again"],
  update: ["Update Requital", "This version of the app is too old to work safely. Install the new one to carry on.", "Update now"],
  updateNoStore: ["Update Requital", "This version of the app is too old to work safely. Ask the person who gave you the app for the new one.", "Check again"],
};

if (typeof document !== "undefined") {
  const cap = window.Capacitor;
  const $ = (id) => document.getElementById(id);
  const screen = startScreen({
    native: (plugin, method, options) => cap.nativePromise(plugin, method, options || {}),
    params: new URLSearchParams(location.search),
    storage: sessionStorage,
    // Replace, so Back never returns to this screen.
    go: (url) => location.replace(url),
    show(kind, { storeUrl }) {
      const store = kind === "update" && typeof storeUrl === "string" && storeUrl.startsWith("https://") ? storeUrl : null;
      const [title, text, action] = WORDS[kind === "update" && !store ? "updateNoStore" : kind];
      $("title").textContent = title;
      $("text").textContent = text;
      $("action").textContent = action;
      $("action").onclick = store ? () => (location.href = store) : () => screen.now();
      $("loading").hidden = true;
      $("message").hidden = false;
      $("wait").hidden = kind === "update";
    },
  });
  addEventListener("online", () => screen.now());
  cap.nativeCallback("App", "addListener", { eventName: "appUrlOpen" }, (e) => e && e.url && screen.link(e.url));
  // Nothing is behind this screen, so Back leaves the app.
  cap.nativeCallback("App", "addListener", { eventName: "backButton" }, () => cap.nativePromise("App", "minimizeApp", {}));
  // The reason for coming back is worth showing at once, before the first try is over.
  const why = new URLSearchParams(location.search).get("reason");
  if (why === "offline" || why === "server") {
    $("title").textContent = WORDS[why][0];
    $("text").textContent = WORDS[why][1];
    $("action").textContent = WORDS[why][2];
    $("action").onclick = () => screen.now();
    $("loading").hidden = true;
    $("message").hidden = false;
    $("wait").hidden = false;
  }
  // Coming back from a page that failed: a short breath first, or a server that is half
  // up would send the app back and forth.
  if (why) setTimeout(() => screen.now(), 2000);
  else screen.open();
}

if (typeof module !== "undefined") module.exports = { linkPath, startScreen, RETRY_MS };
