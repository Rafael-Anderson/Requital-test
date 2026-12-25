const test = require("node:test");
const assert = require("node:assert/strict");
const { linkPath, startScreen } = require("../www/start.js");

const ADMIN = "https://admin.requital.io";

test("a link opens the page it names, and only ours", () => {
  for (const [link, path] of [
    ["https://admin.requital.io/orders/12", "/orders/12"],
    ["https://admin.requital.io/orders?status=new#top", "/orders?status=new#top"],
    ["requital://orders/12", "/orders/12"],
    ["requital:///orders/12?tab=notes", "/orders/12?tab=notes"],
    ["requital://", "/"],
    ["https://evil.example/orders/12", null],
    ["https://admin.requital.io.evil.example/x", null],
    ["http://admin.requital.io/orders/12", null],
    ["javascript:alert(1)", null],
    ["not a link", null],
  ]) assert.equal(linkPath(link, ADMIN), path, link);
});

function setup({ answers, link, query = "", seen = {}, saved }) {
  const shown = [];
  const gone = [];
  const timers = [];
  const store = { ...seen };
  const screen = startScreen({
    native: async (plugin, method) => {
      if (method === "settings") return { platform: "android", version: "1.0.0", adminUrl: ADMIN, apiUrl: "https://api.requital.io", saved };
      if (method === "getLaunchUrl") return link ? { url: link } : {};
      const next = answers.shift();
      if (next instanceof Error) throw next;
      return next;
    },
    params: new URLSearchParams(query),
    storage: { getItem: (k) => store[k] ?? null, setItem: (k, v) => (store[k] = v) },
    go: (url) => gone.push(url),
    show: (kind, extra) => shown.push([kind, extra]),
    timer: (fn) => (timers.push(fn), timers.length),
  });
  return { screen, shown, gone, timers };
}
const ok = { status: 200, data: { supported: true } };

test("opens the admin when the version is supported", async () => {
  const s = setup({ answers: [ok] });
  await s.screen.open();
  assert.deepEqual(s.gone, [`${ADMIN}/`]);
  assert.deepEqual(s.shown, []);
});

test("no connection: says so, then carries on by itself to the page that failed", async () => {
  const s = setup({ answers: [new Error("offline"), ok], query: "reason=offline&to=%2Forders%2F12" });
  await s.screen.open();
  assert.equal(s.shown[0][0], "offline");
  assert.deepEqual(s.gone, []);
  await s.timers[0]();
  assert.deepEqual(s.gone, [`${ADMIN}/orders/12`]);
});

test("a rider with no connection gets their saved deliveries, once", async () => {
  const s = setup({ answers: [new Error("offline")], saved: true });
  await s.screen.open();
  assert.deepEqual(s.gone, [`${ADMIN}/deliveries?saved=1`]);
  assert.deepEqual(s.shown, []);
  // They could not be opened after all: the ordinary screen, and no going back and forth.
  const back = setup({ answers: [new Error("offline"), ok], saved: true, query: "reason=offline&to=%2Fdeliveries%3Fsaved%3D1" });
  await back.screen.open();
  assert.equal(back.shown[0][0], "offline");
  assert.deepEqual(back.gone, []);
  await back.timers[0]();
  assert.deepEqual(back.gone, [`${ADMIN}/`]);
});

test("a server that is down is not called a missing connection", async () => {
  const s = setup({ answers: [{ status: 502, data: "" }] });
  await s.screen.open();
  assert.equal(s.shown[0][0], "server");
});

test("a version that is too old stops, and does not keep trying", async () => {
  const s = setup({ answers: [{ status: 200, data: { supported: false, storeUrl: "https://play.google.com/x" } }] });
  await s.screen.open();
  assert.deepEqual(s.shown, [["update", { storeUrl: "https://play.google.com/x" }]]);
  assert.deepEqual(s.gone, []);
  assert.equal(s.timers.length, 0);
});

test("an answer it does not know never locks anybody out", async () => {
  for (const answer of [{ status: 404, data: "" }, { status: 200, data: "<html>" }, { status: 429, data: {} }]) {
    const s = setup({ answers: [answer] });
    await s.screen.open();
    assert.deepEqual(s.gone, [`${ADMIN}/`]);
  }
});

test("the link the app was opened with wins once, and is not used again later", async () => {
  const s = setup({ answers: [ok, ok], link: "requital://orders/7" });
  await s.screen.open();
  assert.deepEqual(s.gone, [`${ADMIN}/orders/7`]);
  const later = setup({ answers: [ok], link: "requital://orders/7", query: "reason=offline&to=%2Fproducts", seen: { requital_link: "requital://orders/7" } });
  await later.screen.open();
  assert.deepEqual(later.gone, [`${ADMIN}/products`]);
});

test("a link tapped while waiting is the page that opens", async () => {
  const s = setup({ answers: [new Error("offline"), ok] });
  await s.screen.open();
  await s.screen.link("requital://orders/9");
  assert.deepEqual(s.gone, [`${ADMIN}/orders/9`]);
});

test("the start screen only ever opens our own admin", async () => {
  const s = setup({ answers: [ok], query: "to=.evil.example%2F" });
  await s.screen.open();
  assert.deepEqual(s.gone, [`${ADMIN}/`]);
});
