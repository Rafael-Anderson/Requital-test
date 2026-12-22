---
paths:
  - ".github/**"
  - "tools/**"
  - "deploy/**"
  - "docs/runbook.md"
---
# CI and deploy

Procedure, one-time setup and triage: `docs/runbook.md`.

**CI**
- Required checks: `backend`, `admin`, `storefront`, `guardrails`, `e2e`. The full names are pinned in branch protection and in `tools/deploy/lib/check-runs.js`. Add steps, never rename a job.
- `tools/ci/scope.js` lets a job that a change cannot affect finish early while still reporting green. Never skip with a job-level `if:`. A test that reads another app's files needs a rule there.
- Minutes are limited (private repo). A merge commit identical to its green PR head is not re-run in full.
- A guardrail with `--self-test` runs that first. Do not loosen a check to pass it.

**Deploy (`tools/deploy`, the `Deploy` workflow)**
- Dry-run is the default mode. The gate needs the five checks green on that exact commit of main.
- Order: migrate, backend, storefront, admin.
- Next apps build into a fresh directory and are swapped in. A build that type-checks the live `.next` fails on moved pages, hence `tsconfig.deploy.json`.
- Compare tables with `COUNT(*)` and `BIT_XOR` of a per-row `MD5` over named columns. `GROUP_CONCAT` truncates and lies.
- `AUTHORISED_FLIPS` stays empty. Add an entry only for one owner-approved flag change and remove it right after.
- A report step prints counts and set/unset only, never a value.
- Reports added for one release are gated on the script they need being new in the deployed range.
- Step 6 (backup and drill) runs with the old checkout's tools, before the merge.

**Server**
- Look at `git status` on the VPS before pulling: uncommitted hotfixes and merchant uploads have been found there.
- Connection details are in `deploy/.env` (not committed). App files belong to the `deploy` user.
- Log lines about "Failed to find Server Action" are bots. Ignore them.
