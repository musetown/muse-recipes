# Ohhana skill changelog

Newest first. The first bullet of each entry is the one line shown to owners when their skill updates.

## 2.0.1 — 2026-12-10

- A first-time Muse can start from the short share prompt: the skill now says how to install itself, add the Ohhana MCP server, when sign-in is needed, and to ask which Space to share.
- New "First time here" section: validated first install from `/skill/version.json`, add MCP server `https://ohhana.ai/mcp` if missing, browsing/installing/updating need no sign-in, publishing needs Google sign-in and a claimed username.
- The share prompt is now: "Share my best Muse Space as a template on Ohhana. Fetch https://ohhana.ai/skill and follow it — it covers connecting the Ohhana MCP, templating my Space, and submitting it for review."

## 2.0.0 — 2026-12-10

- Rebuilds keep the creator's design decisions, states and flows; every template carries its own playbook; installs ask at most five questions; the skill and templates update themselves safely.
- Creator mode captures purpose, design decisions with their reasons and guards, anti-patterns, per-view states, flows, accessibility and performance, as named behaviour groups in template format 1.0.
- Every template carries its own Skill (`spec.playbook`): install, build order, operating, update, do-not-change and troubleshooting guidance for that Space, written from its fresh-build test.
- Screenshots cover key states, not just views; every decision guard and empty state becomes a checklist check.
- The fresh-build test runs twice (answered and zero-answer) and iterates on the manifest until it passes.
- Slots without a default are the interview (at most five); every other slot uses its default, so a zero-answer install works.
- Installs and updates need no account: the install record lives in the owner's Space with an anonymous install id.
- Updates use an explicit three-way merge (template base, new version, owner's Space): owner data is never touched, owner changes win, failed updates roll back.
- Publishing needs a Google sign-in and a claimed, permanent username shown as the creator.
- The skill checks for its own updates on each use and daily, validates them by hash before switching, and reports the change in one line.
