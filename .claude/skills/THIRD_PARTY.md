# Third-party skills

Copied on 2026-12-15 from the official repositories below, at the commits listed. Each skill keeps
its upstream licence file in its own folder. Only permissively licensed skills are vendored.
Parts that make network calls, install packages, run browsers or register hooks were left out, as
listed per skill; everything else is byte-identical to upstream unless "Changed" says otherwise.

| Skill | Source | Commit | Licence | Path in source |
|---|---|---|---|---|
| impeccable | https://github.com/pbakaus/impeccable | a5e851836e762f73cd00282c20e4311ac059303f | Apache-2.0 | `.claude/skills/impeccable` |
| ui-ux-pro-max | https://github.com/nextlevelbuilder/ui-ux-pro-max-skill | fc9f19d99ec868c690267eb457d82c90693ea998 | MIT | `.claude/skills/ui-ux-pro-max` |
| frontend-design | https://github.com/anthropics/claude-plugins-official | 13c93bde72a6e3b1d001eab1bec73f9177f4fe1c | Apache-2.0 | `plugins/frontend-design/skills/frontend-design` |
| design-taste-frontend | https://github.com/Leonxlnx/taste-skill | 952435f63acece7d2fcb4b4d3c1786c1c43603e0 | MIT | `skills/taste-skill` |
| apple-design | https://github.com/emilkowalski/skills | 8660acef2380863cd8a6f40febd208e4f396d0d2 | MIT | `skills/apple-design` |
| review-animations | https://github.com/emilkowalski/skills | 8660acef2380863cd8a6f40febd208e4f396d0d2 | MIT | `skills/review-animations` |
| diagnosing-bugs | https://github.com/mattpocock/skills | 4cf254eb8ad1036500595515332f8b3030c25cce | MIT | `skills/engineering/diagnosing-bugs` |
| handoff | https://github.com/mattpocock/skills | 4cf254eb8ad1036500595515332f8b3030c25cce | MIT | `skills/productivity/handoff` |

The four landing skills (frontend-design, design-taste-frontend, apple-design, review-animations)
are identical to the copies used to build requital.io (compared file by file with `diff -r`).

## Left out, and why

- **impeccable**: `scripts/` (the `impeccable` launcher downloads a verified engine binary, can
  install agent hooks and reads environment variables; the browser scripts inject into pages) and
  `reference/hooks.md`, `doctor.md`, `live.md`, `live-setup.md` (engine-only commands; `live-setup`
  edits the app's CSP in `next.config`). `SKILL.md` still mentions `scripts/impeccable` (Setup step
  1, `shot`, `pin`, `hooks`, `doctor`, `live`): those steps are unavailable here, see CLAUDE.md.
- **ui-ux-pro-max**: `scripts/tests/` (runs subprocesses and copies the environment). The runtime
  scripts (`scripts/*.py`) are offline: they search the bundled CSV data; the only environment read
  is `COLORTERM`.
- **design-taste-frontend**: `scripts/` (fetches arbitrary URLs, launches Chrome, reads environment
  variables) and `assets/` (38 MB of photographs, icon sets and effect libraries, several with their
  own credits and licences, unsuitable for a public repo). `SKILL.md` and `references/` still name
  them: the guidance applies, the checker and asset library do not.
- **frontend-design, apple-design, review-animations, diagnosing-bugs, handoff**: nothing left out.
  `diagnosing-bugs/scripts/hitl-loop.template.sh` is a local prompt template (no network);
  `agents/openai.yaml` files are Codex display metadata.

## Changed

- **design-taste-frontend/SKILL.md**: the frontmatter `hooks:` block was removed. It registered a
  `Stop` hook that ran `scripts/gate.mjs` (a headless-browser checker) at the end of every turn,
  including a copy from `~/.claude/skills` when one is installed locally. The body is unchanged.

## Not vendored

- **andrej-karpathy-skills** (https://github.com/forrestchang/andrej-karpathy-skills, commit
  2c606141936f1eeef17fa3043a72095b4765b9c2): MIT per its README and plugin.json, but the repo has
  no LICENSE file. Nothing was copied; CLAUDE.md "Coding behaviour" paraphrases its four principles.
