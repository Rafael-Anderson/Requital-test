// The check that runs outside the server, every five minutes, on a free Cloudflare Worker.
// Opens the public pages the way a visitor does. A page is only called broken after three
// tries, half a minute apart; one email when a problem starts, one when it is over.
//
// This one file is pasted into the Cloudflare dashboard as it is (steps: docs/runbook.md,
// "Setting up the outside check"). It needs a KV namespace bound as STATE and two secrets,
// ALERT_RESEND_KEY and ALERT_EMAIL. Nothing secret is in here.
// tools/outside-check.mjs runs the same check from a computer or from GitHub.
const PAGES = [
  { name: "Shop fronts", url: "https://testadmin.requital.io/" },
  { name: "requital.io", url: "https://requital.io/" },
  { name: "Admin", url: "https://admin.requital.io/login" },
  { name: "API", url: "https://api.requital.io/health" },
  { name: "Database", url: "https://api.requital.io/health/ready" },
  // 503 = the server knows of a problem and could not email about it.
  { name: "Problem emails from the server", url: "https://api.requital.io/health/attention", only: 503 },
];
const SLOW_MS = 10_000;
const TRIES = 3;
const CERTIFICATE_DAYS = 14;

async function open({ url, only }, get, slowMs) {
  const start = Date.now();
  try {
    const res = await get(url, {
      redirect: "follow",
      signal: AbortSignal.timeout(20_000),
      headers: { "user-agent": "requital-outside-check" },
    });
    await res.arrayBuffer();
    if (only) return res.status === only ? "cannot be sent" : null;
    if (!res.ok) return `answers with an error (${res.status})`;
    if (Date.now() - start > slowMs) return "is very slow";
    return null;
  } catch {
    // Its own page would not open either: that is said for the API, once.
    return only ? null : "does not answer";
  }
}

// { name: what is wrong } for everything that is still wrong after the last try.
async function look({ pages = PAGES, get = fetch, wait = 30_000, slowMs = SLOW_MS, days = async () => null } = {}) {
  let left = pages;
  let bad = {};
  for (let attempt = 1; attempt <= TRIES && left.length; attempt++) {
    if (attempt > 1) await new Promise((r) => setTimeout(r, wait));
    const said = await Promise.all(left.map((p) => open(p, get, slowMs)));
    bad = {};
    left = left.filter((p, i) => {
      if (said[i]) bad[p.name] = said[i];
      return said[i];
    });
  }
  const hosts = [...new Set(pages.map((p) => new URL(p.url).hostname))];
  const soon = [];
  for (const host of hosts) {
    const n = await days(host);
    if (n !== null && n < CERTIFICATE_DAYS) soon.push(`${host} in ${n} days`);
  }
  if (soon.length) bad["Secure connection (certificate)"] = `runs out: ${soon.join(", ")}`;
  return bad;
}

// What to say, given what was already wrong. `before` and the result map a name to the
// time it began.
function compare(before, bad, now) {
  const began = Object.keys(bad).filter((n) => !before[n]);
  const over = Object.keys(before).filter((n) => !bad[n]);
  const after = {};
  for (const n of Object.keys(bad)) after[n] = before[n] ?? now.toISOString();
  return { began, over, after };
}

// Every page at once is one thing: the server.
const titles = (names) => (names.length >= PAGES.length - 1 ? "the whole server" : names.join(", "));

function letters({ began, over }, bad, before, now) {
  const out = [];
  if (began.length) {
    out.push({
      subject: `Problem: ${titles(began)}`,
      text: [
        "Requital was opened from outside three times and this went wrong:",
        ...began.map((n) => `${n} ${bad[n]}.`),
        "What to do: open https://admin.requital.io. If nothing opens at all, restart the server in the Hostinger panel. The steps are in docs/runbook.md.",
        "You get one more email when it is over.",
      ].join("\n\n"),
    });
  }
  if (over.length) {
    out.push({
      subject: `Over: ${titles(over)}`,
      text: over
        .map((n) => {
          const minutes = Math.max(1, Math.round((now - new Date(before[n])) / 60_000));
          return `${n} is working again. It lasted about ${minutes < 90 ? `${minutes} minutes` : `${Math.round(minutes / 60)} hours`}.`;
        })
        .join("\n\n"),
    });
  }
  return out;
}

async function send(letter, { key, to, get = fetch }) {
  const res = await get("https://api.resend.com/emails", {
    method: "POST",
    signal: AbortSignal.timeout(15_000),
    headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
    body: JSON.stringify({
      from: "Requital <noreply@requital.io>",
      to: to.split(",").map((e) => e.trim()).filter(Boolean),
      ...letter,
    }),
  });
  if (!res.ok) throw new Error(`the email was refused (${res.status})`);
}

const NOTE = "note";

// One look. `before` is kept until its emails left, so a refused email is tried again.
async function run(env, now = new Date(), options = {}) {
  const note = JSON.parse((await env.STATE.get(NOTE)) ?? "{}");
  const before = note.problems ?? {};
  const bad = await look(options);
  const change = compare(before, bad, now);
  let problems = change.after;
  let emails = "ok";
  if (!env.ALERT_RESEND_KEY || !env.ALERT_EMAIL) {
    emails = "not set up";
  } else {
    try {
      for (const letter of letters(change, bad, before, now)) {
        await send(letter, { key: env.ALERT_RESEND_KEY, to: env.ALERT_EMAIL, get: options.get });
      }
    } catch {
      problems = before;
      emails = "refused";
    }
  }
  await env.STATE.put(NOTE, JSON.stringify({ ranAt: now.toISOString(), problems, emails }));
}

export default {
  async scheduled(_event, env) {
    await run(env);
  },
  // What the Health page asks: when it last looked, and whether it can write.
  async fetch(_request, env) {
    const { ranAt = null, emails = "not set up" } = JSON.parse((await env.STATE.get(NOTE)) ?? "{}");
    return Response.json({ ranAt, emails }, { headers: { "cache-control": "no-store" } });
  },
  parts: { PAGES, look, compare, letters, send, run },
};
