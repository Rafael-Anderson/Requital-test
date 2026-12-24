#!/usr/bin/env node
// What does .github/workflows/mobile.yml need to build for this event? Mac minutes
// count ten times, so the iPhone project builds only when its own files changed in this
// push, or when somebody asks (a label on the pull request, or Run workflow).
//
//   node tools/ci/mobile-scope.js      writes android=, iphone=, phone= to $GITHUB_OUTPUT
//
// Labels: "iphone-build" and "phone-test". When the changed files cannot be listed,
// Android builds and the Mac does not.
'use strict';
const fs = require('fs');
const { execFileSync } = require('child_process');

const isApp = (f) => (f.startsWith('mobile/') || f === '.github/workflows/mobile.yml') && !f.endsWith('.md');
const isIphone = (f) => /^mobile\/(ios\/|shell-plugin\/(ios\/|Package\.swift$)|package-lock\.json$)/.test(f);

// Pure. `files` is null when they are not known.
function plan({ event, action, label, inputs = {} }, files) {
  if (event === 'workflow_dispatch') return { android: true, iphone: inputs.iphone === 'true', phone: inputs.phone === 'true' };
  if (event === 'pull_request' && action === 'labeled') return { android: false, iphone: label === 'iphone-build', phone: label === 'phone-test' };
  if (!files) return { android: true, iphone: false, phone: false };
  // On main the iPhone build is not repeated: the pull request already did it.
  return { android: files.some(isApp), iphone: event === 'pull_request' && files.some(isIphone), phone: false };
}

function changedFiles(before) {
  const git = (...args) => execFileSync('git', args, { encoding: 'utf8' });
  let from = 'HEAD^1';
  let to = 'HEAD';
  if (before) {
    // A new push to an open pull request: only what that push changed.
    git('fetch', '--quiet', '--depth=1', 'origin', before);
    from = before;
    to = 'HEAD^2';
  }
  return git('diff', '--name-only', from, to).split('\n').map((s) => s.trim()).filter(Boolean);
}

function main(env = process.env) {
  const action = env.ACTION;
  let files = null;
  try {
    files = changedFiles(action === 'synchronize' ? env.BEFORE : '');
  } catch (e) {
    console.log(`could not list the changed files: ${e.message}`);
  }
  const p = plan({ event: env.GITHUB_EVENT_NAME, action, label: env.LABEL, inputs: { iphone: env.ASK_IPHONE, phone: env.ASK_PHONE } }, files);
  const out = Object.entries(p).map(([k, v]) => `${k}=${v}`).join('\n');
  console.log(out);
  if (env.GITHUB_OUTPUT) fs.appendFileSync(env.GITHUB_OUTPUT, `${out}\n`);
}

module.exports = { plan };
if (require.main === module) main();
