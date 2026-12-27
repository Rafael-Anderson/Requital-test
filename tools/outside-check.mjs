#!/usr/bin/env node
// The outside check, started from GitHub (.github/workflows/outside-check.yml) or by hand.
// The check itself is in outside-check-worker.mjs, which is what runs on Cloudflare; this
// adds the days left on the certificates and keeps its note in a file.
//
// Usage: node tools/outside-check.mjs <state.json>
// Prints page names and plain results only: the log of a public repository is public.
import fs from "node:fs";
import tls from "node:tls";
import { pathToFileURL } from "node:url";
import worker from "./outside-check-worker.mjs";

const { PAGES, look, compare, letters, send } = worker.parts;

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

async function main(file) {
  const now = new Date();
  let before = {};
  try {
    before = JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    // First run, or the note was cleared: everything counts as fine before.
  }
  const bad = await look({ days: certificateDays });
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

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  main(process.argv[2]).catch((e) => {
    console.error(e.message);
    process.exitCode = 1;
  });
}
