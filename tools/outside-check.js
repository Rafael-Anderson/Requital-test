#!/usr/bin/env node
// The check that runs outside the server (.github/workflows/outside-check.yml). Opens
// the public pages the way a visitor does. A page is only called broken after three
// tries, half a minute apart; one email when a problem starts, one when it is over.
//
// Usage: node tools/outside-check.js <state.json>
// Prints page names and plain results only: the log of a public repository is public.
const fs = require("fs");
const tls = require("tls");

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

// Days left on a site's certificate; null when it could not be read (the page check
// then says what is wrong).
function certificateDays(host) {
  return new Promise((resolve) => {
    const socket = tls.connect({ host, port: 443, servername: host }, () => {
      const end = new Date(socket.getPeerCertificate().valid_to).getTime();
      socket.destroy();
      resolve(Number.isNaN(end) ? null : Math.floor((end - Date.now()) / 86_400_000));
    });
    socket.setTimeout(10_000, () => {
      socket.destroy();
      resolve(null);
    });
    socket.on("error", () => resolve(null));
  });
}

// { name: what is wrong } for everything that is still wrong after the last try.
async function look({ pages = PAGES, get = fetch, wait = 30_000, slowMs = SLOW_MS, days = certificateDays } = {}) {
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

async function main(file) {
  const now = new Date();
  let before = {};
  try {
    before = JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    // First run, or the note was cleared: everything counts as fine before.
  }
  const bad = await look();
  for (const p of PAGES) console.log(`${bad[p.name] ? "PROBLEM" : "ok     "} ${p.name}${bad[p.name] ? ` ${bad[p.name]}` : ""}`);
  const change = compare(before, bad, now);
  const key = process.env.ALERT_RESEND_KEY;
  const to = process.env.ALERT_EMAIL;
  if (key && to) {
    // An email that does not leave fails the run (GitHub then writes) and is tried
    // again next time, because the state below is not kept.
    for (const letter of letters(change, bad, before, now)) await send(letter, { key, to });
  }
  if (change.began.length || change.over.length) {
    fs.writeFileSync(file, JSON.stringify(change.after));
    fs.appendFileSync(process.env.GITHUB_OUTPUT ?? "/dev/null", "changed=true\n");
  }
  if (!(key && to) && change.began.length) {
    console.log("No email is set up here, so this run fails once and GitHub writes to you.");
    process.exitCode = 1;
  }
}

module.exports = { look, compare, letters, send, PAGES };
if (require.main === module) {
  main(process.argv[2]).catch((e) => {
    console.error(e.message);
    process.exitCode = 1;
  });
}
