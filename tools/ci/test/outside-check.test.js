const test = require("node:test");
const assert = require("node:assert");

let look, compare, letters, send, run, PAGES, worker;
test.before(async () => {
  worker = (await import("../../outside-check-worker.mjs")).default;
  ({ look, compare, letters, send, run, PAGES } = worker.parts);
});

const at = (iso) => new Date(iso);
const days = async () => 60;
const answer = (status) => ({ ok: status < 400, status, arrayBuffer: async () => null });
const pages = [
  { name: "Admin", url: "https://a.example/" },
  { name: "Emails", url: "https://b.example/", only: 503 },
];

test("a page is only broken when every try fails", async () => {
  let n = 0;
  const flaky = async (url) => answer(url.includes("a.") && ++n < 3 ? 502 : 200);
  assert.deepEqual(await look({ pages, get: flaky, wait: 0, days }), {});
  const down = async (url) => {
    if (url.includes("a.")) throw new Error("refused");
    return answer(503);
  };
  assert.deepEqual(await look({ pages, get: down, wait: 0, days }), {
    Admin: "does not answer",
    Emails: "cannot be sent",
  });
});

test("the emails page counts only when it says so itself", async () => {
  for (const status of [200, 404, 500]) {
    assert.deepEqual(await look({ pages: [pages[1]], get: async () => answer(status), wait: 0, days }), {});
  }
});

test("a certificate about to run out is a problem", async () => {
  const bad = await look({ pages: [pages[0]], get: async () => answer(200), wait: 0, days: async () => 5 });
  assert.match(bad["Secure connection (certificate)"], /a\.example in 5 days/);
});

test("one email when it starts, none while it lasts, one when it is over", () => {
  const t0 = at("2027-01-01T00:00:00Z");
  const bad = { Admin: "does not answer" };
  const first = compare({}, bad, t0);
  assert.equal(letters(first, bad, {}, t0).length, 1);
  const same = compare(first.after, bad, at("2027-01-01T00:10:00Z"));
  assert.deepEqual(letters(same, bad, first.after, at("2027-01-01T00:10:00Z")), []);
  assert.deepEqual(same.after, first.after);
  const end = compare(same.after, {}, at("2027-01-01T00:40:00Z"));
  const [mail] = letters(end, {}, same.after, at("2027-01-01T00:40:00Z"));
  assert.equal(mail.subject, "Over: Admin");
  assert.match(mail.text, /about 40 minutes/);
  assert.deepEqual(end.after, {});
});

test("everything at once is called the whole server", () => {
  const bad = Object.fromEntries(PAGES.filter((p) => !p.only).map((p) => [p.name, "does not answer"]));
  const now = at("2027-01-01T00:00:00Z");
  assert.equal(letters(compare({}, bad, now), bad, {}, now)[0].subject, "Problem: the whole server");
});

test("a refused email is an error, and the key is never in it", async () => {
  await assert.rejects(
    send({ subject: "s", text: "t" }, { key: "re_secret", to: "a@b.co", get: async () => answer(401) }),
    (e) => !e.message.includes("re_secret"),
  );
});

test("on Cloudflare: keeps its note, writes once, and tries a refused email again", async () => {
  const kept = {};
  const env = {
    STATE: { get: async (k) => kept[k] ?? null, put: async (k, v) => void (kept[k] = v) },
    ALERT_RESEND_KEY: "re_secret",
    ALERT_EMAIL: "a@b.co",
  };
  const said = async () => (await worker.fetch(null, env)).json();
  assert.deepEqual(await said(), { ranAt: null, emails: "not set up" });
  const sent = [];
  let resend = 401;
  const get = async (url, init) => {
    if (!url.includes("resend")) return answer(502);
    if (resend === 200) sent.push(JSON.parse(init.body).subject);
    return answer(resend);
  };
  const options = { pages: [pages[0]], get, wait: 0 };
  await run(env, at("2027-01-01T00:00:00Z"), options);
  assert.deepEqual(await said(), { ranAt: "2027-01-01T00:00:00.000Z", emails: "refused" });
  resend = 200;
  await run(env, at("2027-01-01T00:05:00Z"), options);
  await run(env, at("2027-01-01T00:10:00Z"), options);
  assert.deepEqual(sent, ["Problem: Admin"]);
  assert.deepEqual(await said(), { ranAt: "2027-01-01T00:10:00.000Z", emails: "ok" });
  assert.ok(!JSON.stringify(kept).includes("re_secret"));
});
