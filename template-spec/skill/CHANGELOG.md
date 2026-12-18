# Ohhana skill changelog

Newest first. The first bullet of each entry is the one line shown to owners when their skill updates.

## 2.0.20 — 2026-12-18

- Your Muse now always deletes the test copies it makes while creating a template, and checks they are gone, before it tells you the work is done.
- **Fix.** Making a template could leave a duplicate test Space in the owner's sidebar. "Delete the test Spaces" was one sentence at the end of the fresh-build check, and the clean copy used for pictures had no cleanup instruction at all.
- New Creator mode rule, *Clean up: nothing temporary is left behind*, and a matching line in *What this skill never does*: the clean copy, every fresh-build test Space (both runs, every round) and any trial build are temporary and are deleted before the work is reported done. The owner's original Space is never touched.
- Muse records each temporary Space's id the moment it creates it, and deletes only what is on that list, never anything picked by name.
- Each one is deleted as soon as its evidence is captured, not in a batch at the end; on failure, interruption or abandoning the flow, Muse cleans up before stopping, and a later session cleans leftovers first.
- Deletion is verified before Muse says it is done. If deleting needs the owner's approval, Muse asks then and there. The only exception is the owner explicitly asking to keep one, which is recorded.
- The publish checklist gains "No temporary Spaces remain", and the final report is not done while cleanup is outstanding. The owner hears one line: "Test copies cleaned up."
- Installer mode applies the same rule to any throwaway trial build; the owner's real installed Space stays.

## 2.0.19 — 2026-12-10

- One sign-in now covers both using templates and sharing your own, so creating a template after installing one no longer gets stuck at the save.
- **Fix.** A connection first made for using a template asked for too few permissions, so saving a template later was refused, and reconnecting changed nothing. The skill never said which scopes to request.
- Every sign-in now requests all four scopes at once, `recipes:read recipes:install recipes:create recipes:rate`, whether the owner came to use a template or make one.
- Creator mode checks right after sign-in, before any template work or pictures, that the connection can publish (`whoami` now returns `scopes`).
- If a creator call is refused with `insufficient_scope`: Muse asks the owner, in plain words, to remove Ohhana in Settings → Connectors and add it again, then retries the failed step once. It never keeps sending reconnect links. When removing and adding again does not take (Muse can keep the old connection's permissions under its old name), the proven fix is a fresh connection under a second name, `ohhana-creator`, with the same address.
- The `/mcp` landing text and the connection's instructions state the same scope set.
- **Every time an Ohhana prompt runs**, and at the start of any Ohhana task: if the skill is already installed, Muse checks for a newer version first and applies it, checksum-verified, with one line to the owner; it never reinstalls from scratch. Then it signs the owner in only if they are not signed in, and carries on with the original request without asking again. The daily check stays as an extra.
- **Review watch.** After every submit (first template or new version) Muse sets a check every 10 minutes and tells the owner so. It stays silent while the template is in review, sends one message on the outcome (approved with the link, needs changes with the reviewer's feedback and next step, or rejected with the reason), then stops the watch. After 7 days without an outcome it sends one final note and stops. Where Muse cannot schedule, it says so and checks at each conversation instead.
- **Fix: reading the review state.** Muse told an owner "in review" when the reviewer had already asked for changes, because it inferred the state from `status` and `submitted_at`. A new table says how to read `my_templates`: `feedback[]` first, every time; a newest `request_changes` means needs revision; the template reads `draft` all through review, so that alone means nothing. The review watch and a manual "check again" use the same table.
- **Publish checklist: what reviewers send back most.** Footer and disclaimers as defined elements with exact wording; one dedicated picture per view or tab; made-up data that is obviously made up (no real institutions, account numbers, tickers or names); question defaults that match what the Space does; brief caveats that say what connected data is read and where it is kept; off-by-default parts labelled in their captions.
- The `/mcp` landing text now states the current skill version and checksum, so a rerun prompt sees a newer version even from an old skill.

## 2.0.18 — 2026-12-10

- Your Space now remembers which Ohhana template it belongs to and which version it is on, so setting Ohhana up again never makes a duplicate.
- New section *The Space marker*: a small record, `ohhana.json`, kept with the Space's own files, so it survives removing the Ohhana skill, the connection and Muse's local files. Fallbacks for Spaces that cannot hold a file: a single `ohhana` key in the Space's configuration, then one comment in its main source file, then Muse's notes.
- It holds only: marker version, role (`creator` or `installer`), template id, share link (`null` until there is one), template version, creator username, the skill version that wrote it, created and updated times; for an installer also the install id and the pinned version. Nothing personal: answers stay in the install record.
- Written when a draft is saved, sent for review, approved, given a new version or deleted, and when an install is verified, updated, rolled back, pinned or unpinned.
- Read whenever Ohhana work starts on a Space and checked against Ohhana when signed in. If a template was already made from the Space, Muse says so and asks whether to update it or make a separate one; it never silently makes a second. An installed Space is not installed again, and its install id is reused.
- Muse writes a missing marker the next time it touches a Space it knows has a template or an install. The marker is never part of a template and is not narrated to the owner.

## 2.0.17 — 2026-12-10

- Your Muse says less while it makes a template: the step it is on and one plain sentence, and a single result line after testing with the similarity and anything you need to decide.
- **Progress is one line.** An update is the step number and one plain sentence: what is happening, what is next, or what Muse is waiting on the owner for. This replaces the five-part update of 2.0.15. No explanations of how, no lists of what was checked, no repeated reassurance, no recaps.
- **Testing a fresh rebuild is two messages:** one line when it starts ("this takes a few minutes; I'll tell you the similarity when it's done") and one result line with the similarity and only what needs the owner. Rounds, tests, differences and fixes are not narrated; details are given only when the owner asks.
- Three example pairs (starting out, testing, a decision) show too verbose against right.
- Unchanged: decisions one at a time with a recommendation, the explicit pictures confirmation, the similarity number, the 10-minute estimate, plain words and no internals. No long silences still holds.

## 2.0.16 — 2026-12-10

- Template names no longer have to be unique. Your Muse keeps track of each template by the id Ohhana gives it, and a deleted template's name can be used again.
- Every `upload_template` save now makes a new template, so Muse calls it once per new template and saves again only with `update_template`. After an uncertain save it reads `my_templates` before any retry, so no duplicate draft is made.
- Muse keeps the `template_id` the save returns and uses exactly that afterwards; it can differ from the manifest's `id` and is never rebuilt from the name. On `ambiguous_template` it reads `my_templates` and asks the owner which template is meant.
- The delete warning no longer says the name stays taken. A later upload of the same name is a new template with a new link.
- Starting a new template to get round review feedback, a rejection or a takedown is still forbidden; Ohhana no longer blocks it, so the rule is stated outright.
- When using a template, Muse records the id Ohhana returned, never the one inside the downloaded file, so update checks follow the right template when several share a name.
- The opening plan now says making a template takes about 10 minutes (was 20 to 30).

## 2.0.15 — 2026-12-10

- Your Muse keeps you posted while it makes a template: which step it is on, what just finished, what it is doing now, what comes next, and whether it is waiting on you. No long silences.
- *Guide the creator*, **Progress**, is now a full rule set. At the start Muse gives the plan: the six steps, roughly how long, and when the owner is needed.
- Every update says where (step x of 6 and a rough share of the whole), what just finished, what is happening now, what comes next, and either "Nothing needed from you right now" or "Waiting on you: …".
- Updates come when a step starts or finishes, before anything longer than a minute, on each round of the rebuild test and its fixes, and when Muse starts or stops waiting. Never more than about two minutes of work without a line.
- Rough progress is honest: no made-up exact percentages, and delays or repeated steps are said with the reason. Problems are reported at once.
- Still plain words only, and updates never replace a question that is the owner's.

## 2.0.14 — 2026-12-10

- Your Muse can delete one of your templates when you ask. It first tells you plainly that this is permanent and takes the template offline for everyone, and only deletes after a clear yes.
- New Creator mode step 14, *Deleting a template*, for the `delete_template` tool: only on the owner's explicit request; the plain-words warning (cannot be undone, offline for everyone, files erased, the name stays taken, people who built it keep their copy); a clear yes to that question before `confirm: true`; one template per yes.
- Never used to start over, to fix a version that was sent back, or to get round a rejection: a new draft, addressing the feedback, or a new version do those.
- *What this skill never does* now says it never deletes a template unless the owner asks.

## 2.0.13 — 2026-12-10

- Making a template is now a guided conversation: your Muse asks you each choice that is yours, with a suggestion, keeps a short list of what still needs deciding, and shows how similar the template is to your Space.
- **A helper, not a silent pipeline.** New section *Guide the creator*. It lists the choices that are the owner's (what goes in and what is left out, what people can change and the questions they are asked, anything unclear in the Space, name and description, icon and cover, the pictures, media, credit, when to send) and the ones that are Muse's. Muse never silently guesses an owner's choice.
- **How it asks.** Plain questions, one at a time, each with a recommendation and the options, so "go with that" is enough. Questions are gathered into rounds of about five at natural points instead of interrupting constantly, and "use your suggestions for all of these" is always offered. Silence is not a yes; nothing is sent for review with a decision open.
- **A visible list.** Muse keeps a "Things I need you to decide" list with a count and what is done, and shows it whenever it changes.
- **Progress and similarity.** Muse says which of six plain stages it is on, and gives one number: how similar a copy built from the template will be to the owner's Space. It is an estimate until the rebuild test and measured after it, always with the one to three things that would raise it. Leaving something out is the owner's call; nothing personal is ever added to raise the number.
- Steps 5, 7, 8, 10 and the publish checklist follow this: sorting, name and description, icon, media and test results are proposed and asked, not decided silently. Privacy, picture, review-first and fresh-build rules are unchanged.

## 2.0.12 — 2026-12-10

- Your Muse now tests your template by itself: it rebuilds your Space fresh, checks it and tells you how it went, with nothing for you to set up. New templates also get their own icon.
- **The fresh-build check is automatic.** It used to need the owner to open a second chat, paste the prompt and wait while Muse scored the result by hand, and a Muse with memory of the Space was not really building fresh. Now Muse runs it itself on the saved draft with `fresh_build_check`: Ohhana hands over the prompt, questions and checklist; Muse builds twice in new empty Spaces from the prompt alone (in a separate session where it can, otherwise under clean-room rules, and it records which); it reports what held; Ohhana scores it and records the result in the draft. Muse fixes what differs and tests again on its own. Only decisions that are the owner's reach the owner, in plain words and never as a score.
- **Order of work.** The draft is saved privately before the check, which runs on it. The first-time flow is: make the template, pictures and icon, check and save privately, test automatically, send for review.
- **Icon.** Every new template gets its own square icon (`assets/icon.png`, declared as `assets.icon`), shown as its thumbnail. It is the Space's own icon or a simple symbol in the Space's colours, with nothing personal and nothing borrowed, and the author is asked if they like it.
- The example manifest now shows the state before the check has run, so its test result can never be copied. The site's "Submit for review" prompt is recognised alongside the older "publish version" prompt.

## 2.0.11 — 2026-12-10

- Your Muse now explains each step of making a template in plain words, without Ohhana's internal terms. Template files are now named .oh.
- **Plain words for creators.** New section *Talk to the owner in plain words*. Everything said to the owner is short and about their Space: what is happening to their template, what is being checked, what is needed from them. Internal terms (checksum, manifest, slot, validator and rule codes, bundle, scores, tool names, versions) stay in working notes and technical reports. The section gives the plain sentence for each step, from "Checking that the Ohhana skill is the real one" to "Sent to Ohhana for review", and says how to report a failed check and the rebuild test without codes or scores.
- **Saved is not sent.** A saved draft is described as saved privately and not sent for review; when the rebuild test is still owed, the skill says so in those words. The save result now carries a plain `message` to relay.
- **New names, no old ones.** A template file is `<slug>-<version>.oh` (was `.mrec`), its id is `template:<slug>` (was `recipe:<slug>`), and the readable spec inside it is `template.md` (was `recipe.md`). The old names are not accepted anywhere.
- **Fewer, clearer errors.** The same shape mistake repeated across many items is reported once, with how many places it covers and where the first is, top-level mistakes first, and a pointer to the example when there are many.

## 2.0.10 — 2026-12-10

- Creating a template now needs nothing installed: your Muse builds and validates through the Ohhana connection. Screenshots come from a clean copy of your actual Space in your own theme, never a mock-up, and the skill carries a full example manifest.
- **No tool to install.** A first-time creator could not finish: the skill told Muse to run a command-line tool that is not on any owner's machine. Building and validating now go through the Ohhana connection. `build_template` checks a manifest and returns the generated `prompt.txt` and `recipe.md`; `upload_template` accepts a ZIP of `manifest.json` and `assets/` alone, writes the generated files into it, records asset hashes and sizes, and returns every finding. *The bundle*, *Creator mode* steps 9, 11 and 12 and the first-time flow are rewritten around this.
- **Ohhana, not the old name.** The command-line tool used in the source repository is `ohhana` (`npm run ohhana -- build|validate`). The old tool name is gone from the skill, the help text, validator messages and the header of `recipe.md`. The wire names that remain are `recipe:`, `.mrec` and `muse_account_id`.
- **Screenshots are the real Space.** Step 8 now gives one method: a clean copy of the author's actual Space, unchanged, in the theme and colours the author uses, with its data replaced by made-up data. Hand-made replicas, mock-ups, generated images, rebuilds and captures in another theme are named and ruled out. A new visual-fidelity gate compares every image with the real Space (theme, sampled colours against the recorded tokens, type, layout, navigation); a failing image is re-captured, never adjusted. The author confirms both that nothing personal is shown and that it looks like their Space.
- **Manifest shapes are exact.** Step 7 carries a complete valid example manifest and a reference for the shapes most often guessed wrong (`collections`, `checklist`, `assets`, `verification`, `changelog`, `playbook` inside `spec`). The schema is published at https://ohhana.ai/skill/manifest-schema.json and the example at https://ohhana.ai/skill/manifest-example.json.
- Unchanged: connecting by `https://ohhana.ai/mcp`, the checksum check on install, Google sign-in and `whoami`.

## 2.0.9 — 2026-12-10

- Review comes first: a submitted template is in review and has no share link until a reviewer approves it. If the reviewer asks for changes, your Muse walks you through each point, fixes it with you and resubmits.
- **In review.** After `submit_template` the skill tells the author the template is in review, that a person reads it before anyone else can open it, and where to follow it (https://ohhana.ai/submissions). It no longer says a new template is live or shareable at once.
- **No share link until approval.** A link is given only when a call returns a `share_url` that is not `null`. Until then the skill gives no template link, never builds one, and does not offer the bundle or prompt as a stand-in. On approval it gives the link once.
- **Needs changes.** When a reviewer sends a version back, the skill says so plainly, relays every point, agrees each fix with the author, repeats the privacy, validation and build checks, saves over the same draft with `update_template`, shows a what was asked → what changed summary, and resubmits only when the author says to. It checks on a pending review at the start of a session and when asked.
- **Prompts from the creator's page.** The skill recognises the three prompts ohhana.ai gives a creator for a template they already have (create a new version, publish version X.Y.Z, address the review feedback), finds the template in `my_templates` and goes to the right step. The site's "Publish" is the same as submit; "Needs revision" is a changes request.
- **Tagline.** Creation always writes a one-line `tagline` saying what the Space is, without repeating the name; it is shown large under the template's name.
- *What this skill never does*, *Getting started* steps 8–9 and *Creator mode* steps 12–13 are updated to match. Templates that went live by link before this keep their link.

## 2.0.8 — 2026-12-10

- Templates now carry a plain-language brief: what the template does, how people use it, what to know first, and how your Muse customizes it. New templates need one before they can be submitted.
- **Brief.** *Creator mode* step 7 now has the creator's Muse write `brief` in the manifest: `what_it_does` (one short paragraph), `how_to_use` (2–5 lines), `caveats` (0–5 lines) and `customization` (1–6 lines, what the owner's Muse asks or changes). It is written from the real Space in plain words, read to the author, and added to the publish checklist. `description` stays the 1–3 sentence summary.
- **Rules.** Plain text only: no markdown, links, placeholders or builder terms, no personal data, and nothing about sharing, credit or licence terms. The validator checks this as `BRIEF`; a bundle without a brief is a draft and cannot be submitted. The brief is also written into `recipe.md`. `prompt.txt` is unchanged.
- Template format stays 1.0. `brief` is optional in the schema, so templates published earlier remain valid and installable; they gain a brief with their next version.

## 2.0.7 — 2026-12-10

Templates share permanent random `/s/<short-uuid>` URLs. Resolve pasted short links to the template slug and relay the returned `share_url`. The old recipe URL scheme is unsupported.

## 2.0.6 — 2026-12-10

- New: when something goes wrong with Ohhana, your Muse can offer to send a short report to the Ohhana team. It is sent only if you say yes, and it never includes personal data.
- **Reporting a problem to Ohhana.** New section. When a call fails with an error that is not the owner's to fix, a step is confusing or slow, or something behaves differently from what the skill says, the skill finishes helping first, then offers once, in one line, to send a short report. It also sends a bug report or feedback whenever the owner asks.
- **Only with a yes, and no personal data.** Nothing is sent unless the owner says yes. The report is a short summary plus the error Ohhana returned: no names, email addresses, Space contents, slot answers, credentials, screenshots, raw logs or links. *What this skill never does* now says so too.
- Reports use the new `submit_feedback` call on the Ohhana connection (`type` `bug` or `feedback`, a `message`, optional `context`). It needs the free sign-in and no username, and allows 10 reports a day. Where the connection does not offer the call, the skill says so and sends nothing.

## 2.0.5 — 2026-12-10

- Fixes one line that still said an account is only for publishing. Browsing needs no account; using a template needs one Google sign-in; publishing needs the sign-in and a username.
- *Pick the mode* said "Account: only for publishing", contradicting *Who it is for* and *Account and username*. It now matches them. No other change.

## 2.0.4 — 2026-12-10

- Smoother first run: the skill opens with what Ohhana is, who it is for and what it never does, then setup. Using a template now needs one Google sign-in. Every template can be used and remixed by the community, with credit to its creator. Screenshots default to a cropped phone view.
- **Onboarding.** A first-time Muse that fetched the skill read setup and self-update steps before learning what Ohhana is, and could stop to ask permission. The first screen is now *What this is* (Ohhana, not affiliated with Meta), *Who it is for*, *What this skill never does* (no secrets, no personal data sent, fictional-only screenshots approved by the owner, nothing shared without the owner, no Space changes without a request, only ohhana.ai, no unchecked self-update), then *Getting started* (was *First time here*) with the same ordered creator flow. Same protections, plainer framing.
- **Who runs it, and where it connects.** The skill names its maintainer (musetown) and source (https://github.com/musetown/muse-recipes), as GET /mcp does, and lists every destination it uses: ohhana.ai, Google sign-in in the owner's browser, and Ohhana's file storage only through signed links ohhana.ai issues.
- **Sign-in to use a template.** Browsing stays free with no account. Using a template (`get_template`, `use_template`) needs one Google sign-in on the Ohhana connection, asked once when first needed; no username. Publishing still needs a username. Slot answers stay in the owner's local install record unless they ask for account sync. Installs registered earlier keep working.
- **Community use and remix.** Creators are no longer asked to pick terms. Every template can be used by others and remixed, with credit to its creator. A Space built from another Ohhana template keeps that creator's credit in its description.
- **Screenshots.** Default capture is a phone viewport, 390×844 at 2× (780×1688), cropped to the app shell with no empty side margins, one viewport and aspect ratio for the whole set. The 1200×630 cover is separate.
- `https://ohhana.ai/mcp` is described as it now behaves: a plain GET returns a short note pointing here; the MCP server itself uses POST.

## 2.0.3 — 2026-12-10

- Submitting a new template makes it shareable by link at once as unlisted; review decides whether it is listed on ohhana.ai. The skill relays the share link and the new visibility states.
- Creator step 12: relay the submit `message` and `share_url` ("Your submission is in review. It will be highlighted on ohhana.ai once approved. You can start sharing it now: <link> — anyone with the link can use it."). Updates to listed templates and safety-flagged submissions stay in review and are not live until approved.
- Creator step 13: template `visibility` (`draft`, `unlisted`, `changes_requested`, `listed`, `taken_down`, `deprecated`) alongside version `status`. Changes requested on a live version: fix as a new version. Reject takes the template down; the two-rejection lock is gone.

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
