# Ohhana skill changelog

Newest first. The first bullet of each entry is the one line shown to owners when their skill updates.

## 2.0.3 — 2026-12-10

- Smoother first run: the skill now opens with what Ohhana is, who it is for and what it never does (no passwords, no personal data sent, fictional-only screenshots, nothing public without the owner and a reviewer), then setup. Protections are unchanged.
- **Onboarding.** A first-time Muse that fetched the skill from the one-line prompt read setup and self-update steps before learning what Ohhana is, and could stop to ask permission. The first screen is now: *What this is* (Ohhana, not affiliated with Meta), *Who it is for*, *What this skill never does*, then *Getting started* (was *First time here*) with the same ordered first-time creator flow.
- Same substance, plainer framing: the ordered flow explains why its order matters; "Keep this skill current" checks at each use and at most daily where Muse offers scheduled checks; a newer version that weakens protections is not used. Validation, privacy checklist, fictional-data screenshots, review and the safety read are unchanged.
- `https://ohhana.ai/mcp` is described as it now behaves: a plain GET returns a short note pointing to this skill; the MCP server itself uses POST.

## 2.0.2 — 2026-12-10

- Privacy-critical: template screenshots now come only from a build seeded with fictional data, never the author's live Space, are checked image by image and confirmed by the author before upload. A one-line prompt now starts an explicit, ordered first-time creator flow.
- **Privacy-critical, screenshots** (creator step 8, privacy checklist, publish checklist, upload and submit): never screenshot the author's live Space. Capture references from a fresh build or clean copy seeded with generated, obviously fictional data, or from empty states. Real data and slot answers never appear, not even redacted: re-capture clean. Check every image, the cover and demos string by string and face by face; strip metadata; use neutral filenames. The author confirms the final set contains nothing personal before upload or submit. If clean screenshots cannot be produced, stop and report; never fall back to the real Space.
- New share prompt: "Fetch https://ohhana.ai/mcp, install the Ohhana skill, and help me create my first Space template." It triggers the *first-time creator flow*: connect MCP → install and validate the skill → ask which Space → account and username → template → fictional-data screenshots → validate and test → submit → status. The matching "…help me find a Muse Space template." prompt routes to Installer mode with no sign-in.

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
