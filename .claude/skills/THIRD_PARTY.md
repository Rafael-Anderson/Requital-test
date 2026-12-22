# Third-party skills

Copied on 2026-12-15 from the official repositories below, at the commits listed. Each skill keeps
its upstream licence file in its own folder. Only permissively licensed skills are vendored, and
everything is byte-identical to upstream.

| Skill | Source | Commit | Licence | Path in source |
|---|---|---|---|---|
| frontend-design | https://github.com/anthropics/claude-plugins-official | 13c93bde72a6e3b1d001eab1bec73f9177f4fe1c | Apache-2.0 | `plugins/frontend-design/skills/frontend-design` |
| apple-design | https://github.com/emilkowalski/skills | 8660acef2380863cd8a6f40febd208e4f396d0d2 | MIT | `skills/apple-design` |
| review-animations | https://github.com/emilkowalski/skills | 8660acef2380863cd8a6f40febd208e4f396d0d2 | MIT | `skills/review-animations` |
| handoff | https://github.com/mattpocock/skills | 4cf254eb8ad1036500595515332f8b3030c25cce | MIT | `skills/productivity/handoff` |

`agents/openai.yaml` files are Codex display metadata.

## Removed

`impeccable`, `ui-ux-pro-max`, `design-taste-frontend` and `diagnosing-bugs` were removed on
2026-12-22 (owner decision). `docs/landing/` still names `design-taste-frontend`, because the
requital.io page was built with it; that is history, not an instruction.
