const test = require("node:test");
const assert = require("node:assert");
const { look, compare, letters, send, PAGES } = require("../../outside-check.js");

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
