# Muse Recipes — Design v2

**Status:** Design only — nothing bought, deployed, or built. Dec 7, 2026. v2 folds in every decision Yash made in the Q&A after v1 (same evening): AWS account, region, GitHub org, review model, update cadence, the generic template model, submission status, and analytics. v1 text that those decisions supersede is rewritten in place, with each supersession recorded in §6.
**Canonical domain:** `muse-recipes.com` (bought on AWS by Yash; .com only for v1. `.xyz` is an optional cheap redirect only — do not build a second home on it. `.ai` / `.io` are not v1.)
**Price:** Free at launch. No payments, no premium templates in v1.
**Core promise:** a person shares a Muse Space as a reusable template; another person pastes one prompt into their Muse and gets their own clean copy — no one else's data.

> **Implementation note — Claude-ready:** This document is a build brief for **Claude Code**, not for Muse's artifact builder. Implement it as a real repo (see §4 Repo layout). Do not build it as a Muse Space / artifact. Claude builds and Codex audits/reviews — the same conductor setup as VibeSplit (Claude implements, Codex reviews). Claude implements the website, API, MCP server, and infra from this doc, in the milestone order in §5. Each milestone ends with acceptance criteria that must pass before moving on.

> **KEY TEMPLATE PRINCIPLE (Yash, Dec 7 — governs the whole spec):** a template is a **scaffold + build instructions + design language/UI, NOT a fixed copy**. Slots are **not fixed in number** — the template author and the installing user decide them. When someone uses a template, their Muse **asks its owner questions to customise it** (install-time interview, §1.5). The templating rules must be **generic enough to cover every kind of Muse Space** — fitness, finance, planning, cooking, anything — never written around one example app. Recipe #1's 4 slots are that recipe's example only, not a rule. The full templating instructions live in the Skill (§1.7), so any user's Muse can turn any of their Spaces into a template using these same rules.

**Source material:** Recipe #1 is the Apartment Gym Workout space (`apartment-gym-workout`, recipe page `muse-recipe-1-apartment-gym-workout`): 5 sessions (Strength A Mon 40 min / 7 ex, Strength B Wed 45 min / 5 ex, Strength C Fri 55 min in source vs ~45 min in plan, Gym → Home 70 min / 11 ex, Home Mat 30 min / 6 ex), 16-exercise library with sets/reps/tempo/rest/weight, Cybex Eagle machine spotter text, 4 setup steps, key cue, looping MP4 demos, bottom tabs Home / Workouts / Tips, 480 px shell, crimson `#C8102E` / `#DC143C`, date-computed weekday program, player with any-exercise start, jump list, per-date reorder, set/rep persistence, live pausable timer, auto rest timer, Resume/Done states. Template shape from `workspace/proactivity/muse-recipe-template.md`: hero → copyable master prompt → numbered spec → Make It Yours slots → verification checklist. Do not edit Recipe #1 or that template file; reference them.

---

## Open questions (answer before / during build — do not guess)

1. **Domain / registrar — RESOLVED:** `muse-recipes.com`, bought on AWS, **in a Route 53 hosted zone in the VibeSplit AWS account** (Yash, Dec 7). Claude points DNS at CloudFront from that zone; no transfer needed. Do not run DNS in two places.
2. **`/start` — decided:** both a web page *and* an MCP endpoint (see §2.1). Page at `muse-recipes.com/start`, MCP at `muse-recipes.com/mcp`. Open: does Muse support a deep link that opens a chat with an install intent pre-filled, or does "Add to my Muse" fall back to /start + paste? If no deep link exists, one-click install is copy-prompt with better wording in v1.
3. **Recipe #1 slot fix — DONE Dec 7:** master prompt listed 3 slots, Section 06 listed 4 (one-day override missing from prompt). Fixed to **4 slots in both places** (Yash approved; edit applied to the live Recipe #1 page). Rewrite Recipe #1 in the §1 `.mrec` format as the first real template before launch. The v1 idea of a 5th slot (`STRENGTH_C_DURATION_MIN`) is **not** decided — see §1.10.
4. **Reviewers — RESOLVED:** **Yash alone, immediately on submission.** No 3-day SLA, no review queue wait — he reviews as soon as a submission lands. If submissions ever flood, automate review at that point; do not build automation for it now.
5. **The creator Skill as Recipe #0:** does it go through the same human review queue, or is it platform-owned and published by admin directly? Default: platform-owned, admin-published.
6. **MCP write tools in v1:** decided — MCP includes authenticated `upload_template`, `update_template`, and `rate_template` (see §2.2), not read-only. The infra section's earlier read-only suggestion is superseded. Confirm Yash is comfortable with uploads/ratings via MCP, not only via the website.
7. **AWS account + region — RESOLVED:** **same AWS account as VibeSplit, region `us-west-1`** (Yash, Dec 7). The v1 assumption of `us-west-2` is superseded — every `us-west-2` in this doc means `us-west-1` (ACM cert stays `us-east-1`, CloudFront is global). Dev setup mirrors VibeSplit: Claude builds, Codex audits/reviews.
8. **GitHub — RESOLVED:** code lives in the GitHub org **`musetown`**, repo **`musetown/muse-recipes`** (Yash, Dec 7). Org and repo are created; the skeleton is on `main`.
9. **Google Cloud project:** is there already a Google Cloud OAuth client for this, or create one? Who owns it? Email sender identity: any transactional email in v1 (review approved/rejected)? If yes, SES + domain verification enters v1 scope; default is no email in v1 — reviewers check the dashboard, creators check `my_templates`.
10. **Auto-update default — RESOLVED:** **apply updates automatically** (Yash, Dec 7). All version bumps auto-apply by default; pinning + rollback (§1.4) are the safety net, not a per-major opt-in gate. The v1 patch/minor-only rule is superseded.
11. **"Verified install" badge:** stored in v1, not displayed. Confirm, or display from day one (cheap, adds trust).
12. **Update check frequency — RESOLVED:** the Skill makes the user's Muse **check for version bumps once a day** (Yash, Dec 7 — corrected from "every 6 hours"). If the user wants an update sooner, they just ask Muse to check that template — manual on-demand check, no waiting for the daily run. The v1 weekly/on-open-only default is superseded.
12. **Google-only auth risk:** a creator who loses Google access has only a manual admin-transfer recovery path. Acceptable for v1?
13. **Live generation test:** no live generation run has verified that pasting Recipe #1's master prompt into a fresh Muse actually reproduces the app. That test is a launch gate (§5, M1 acceptance criteria).

---

## 1. Template spec v1 — the `.mrec` bundle

### 1.1 Decisions

| # | Decision | Rationale |
|---|----------|-----------|
| D1 | A template is a **single portable bundle**, extension `.mrec`, a ZIP container — not a single `.md`. | A lone `.md` cannot hold binary screenshots/demos, cannot be hashed as a unit, and cannot be machine-validated. One upload, one download, one checksum, one review artefact. |
| D2 | **`manifest.json` is the single source of truth (SSOT).** `recipe.md` and `prompt.txt` are *generated* from it, never hand-edited as the authority. | Direct fix for the Recipe #1 drift (3 slots in prompt vs 4 in spec). Generation + validation makes drift impossible to ship. |
| D3 | **SemVer for template versions** (`MAJOR.MINOR.PATCH`), separate from template-format version. | Users, platform, and Muse already understand SemVer; date versions sort badly and say nothing about breaking change. |
| D4 | **User data and slot values live outside the template**, in the user's own Space/install record. A template update never contains, touches, or overwrites user data. | A template is a recipe, not a backup. Mixing user data in is how an update wipes someone's log. |
| D5 | **"Pixel-perfect" is a measured fidelity score, never a guarantee.** | No prompt guarantees a pixel-identical rebuild across Muse versions. The spec defines the measurement instead. |
| D6 | Default licence **CC BY 4.0**; author may choose CC0. No "all rights reserved" at launch. | Free marketplace; attribution-only keeps templates remixable and reviewable. |
| D7 | A template is a **scaffold + build instructions + design language/UI, not a fixed copy**. Slot count and slot contents are decided per template by its author and, at install time, by the installing user — the format fixes no number of slots. | Yash, Dec 7. A fixed-copy template can only clone one app; a scaffold can be re-skinned for any Space and any owner. Recipe #1's 4 slots are one recipe's example. |

### 1.2 File format

One file: `<slug>-<version>.mrec`, e.g. `apartment-gym-workout-1.0.1.mrec`. ZIP (Deflate), UTF-8 filenames, no encryption. MIME `application/vnd.muse-recipe+zip` (fallback `application/zip`). Total ≤ **25 MB** — exceeding it is a validation failure.

```
<slug>-<version>.mrec
├── manifest.json          # REQUIRED. SSOT. §1.3–§1.5.
├── recipe.md              # REQUIRED. Human-readable spec, GENERATED from manifest.json.
├── prompt.txt             # REQUIRED. Exact master prompt, GENERATED from manifest.json.
├── skill.md               # REQUIRED. Embedded skill. §1.7.
└── assets/
    ├── screenshots/       # REQUIRED. §1.8. 01-home.png, 02-workouts.png, ...
    ├── demos/             # OPTIONAL. Looping MP4s the built Space uses.
    │   └── <exercise-slug>.mp4
    └── cover.png          # REQUIRED. Marketplace card, 1200×630, PNG/WebP, ≤1 MB.
```

Generation rule (anti-drift): author / creator skill edits only `manifest.json` (or via a `muse-recipe build` CLI, which edits it). `muse-recipe build` regenerates `recipe.md` and `prompt.txt` byte-for-byte. `muse-recipe validate` (§1.9) checks prompt slots == manifest slots == spec slots, prompt text in `recipe.md` == `prompt.txt` byte-for-byte, every referenced library item/token/screenshot exists. Hand-editing `recipe.md`/`prompt.txt` and re-uploading without rebuilding is a hard failure — the platform rebuilds on upload and rejects differing files.

Naming: slug `^[a-z0-9]+(-[a-z0-9]+)*$`, 3–64 chars, immutable after first publish. `id` is `recipe:<slug>`, immutable, never reused. Bundle filename `<slug>-<version>.mrec`, no leading `v`. Asset filenames `<nn>-<kebab-name>.<ext>`, `nn` zero-padded in manifest order. Slot names `{{UPPER_SNAKE_CASE}}`, e.g. `{{YOUR_GYM_AND_MACHINES}}`.

Size limits: bundle ≤25 MB; `manifest.json` ≤500 KB; `recipe.md` ≤500 KB; `prompt.txt` ≤200 KB; each screenshot ≤2 MB; each demo ≤5 MB, all demos ≤15 MB; screenshots 6–12 (see §1.8 — this supersedes the platform draft's "max 6"; 6 is the minimum).

### 1.3 Manifest (`manifest.json`)

JSON, UTF-8, 2-space indent. Closed schema — unknown top-level fields are a validation error. `template_format_version` is `"1.0.0"` for this spec; the platform accepts `1.0.x` in v1 and rejects `2.0.0` until it supports it.

Required: `id`, `slug`, `name` (3–80 chars), `tagline` (≤120 chars, e.g. `"One prompt. Your own copy of the app."`), `version` (SemVer, no leading `v`), `template_format_version`, `author` (`display_name` required, `muse_account_id` required opaque platform ID — **never an email in the public bundle** — `profile_url` optional), `created_at` / `updated_at` (ISO 8601 UTC), `license` (`CC-BY-4.0` default or `CC0-1.0`), `categories` (1–2 from the controlled list in §1.4), `description` (1–3 sentences, plain text, no marketing superlatives), `compatibility` (`muse_min_version` e.g. `"2026.12"`, `space_runtime`, `requires[]` — empty at launch, reserved so a template needing a capability Muse lacks fails loudly), `slots` (array; may be empty only if genuinely no customisation, justified in review), `spec` (§1.6), `assets` (`cover` + `screenshots[]`, each with `path`, `sha256`, `width`, `height`, `alt`, `caption`), `changelog` (array, newest first, one entry per published version), `verification` (`fidelity_score`, `grade`, `checked_at`, `muse_version`, `method` — empty/zero allowed pre-review but blocks publishing until a real run exists).
Optional: `tags` (0–8, lowercase kebab-case), `ambiguities` (see below), `deprecated` / `superseded_by`.

Categories (controlled vocabulary, max 2, new categories require a spec change): `fitness`, `finance`, `productivity`, `cooking`, `travel`, `health`, `home`, `learning`, `social`, `other`. (Display names on the site: Fitness & Training, Finance & Money, Productivity, Cooking, Travel, Health & Habits, Home & Life, Learning, Social & Events, Work — map `work` to `productivity` in v1; do not invent a separate `work` category in the manifest.)

Changelog: every bump must add an entry; `type` is one of `breaking`, `feature`, `fix`, `docs`, `assets` and must be consistent with the SemVer bump — a `breaking` entry on a patch/minor bump fails validation; a major bump with no `breaking` entry fails.

Ambiguities (the Recipe #1 rule): anything unclear/contradictory in the source Space must be recorded, not silently resolved. Example: `{"id": "strength-c-duration", "description": "Strength C is 55 min in the source app but ~45 min in the original plan.", "options": ["45", "55"], "resolution": "user_choice_at_install", "slot": "STRENGTH_C_DURATION_MIN"}`. `resolution` is `"resolved"` (with `resolved_value` + `reason`) or `"user_choice_at_install"` (with a `slot`, or — when the author does not make it a slot — with a `prompt_question` that the installing Muse asks in the interview; see §6, M1). An ambiguity with missing resolution, or pointing at a non-existent slot, cannot publish. Rendered `recipe.md` shows ambiguities in a flagged callout, never buried in prose.

Deprecation: deprecated templates stay installable (existing users are not broken) but are hidden from browse/search and show a banner with the replacement. `sunset_date` optional; if set, new installs stop on that date. A deprecated template cannot receive new versions except a final patch pointing at the replacement.

### 1.4 Versioning semantics

| Bump | Meaning | Triggers |
|---|---|---|
| **MAJOR** | Breaking: an existing user's Space needs a rebuild, migration, or decision. | Renaming/removing a slot; adding a *required* slot; removing/renaming a library item, session, tab, or view; changing a persistence rule; changing the stored-user-data model. |
| **MINOR** | Additive, backwards-compatible. | New *optional* slot; new library item, session, tip, or tab; new non-required behaviour; new screenshots/demos. |
| **PATCH** | Fix, no behaviour change. | Typo/cue wording; token shade correction without layout change; demo swap for the same exercise; screenshot refresh; docs fix; slot-count alignment (Recipe #1's fix is a patch). |

Version numbers strictly increase; republishing the same version is rejected. `template_format_version` is independent of template version.

Install record (per user per template, separate from the template): `{template_id, installed_version, track: "stable", pinned_version: null, slot_values: {...}, updated_at}`.
- **All updates auto-apply by default** (`track: "stable"`) — patch, minor, **and major** (Yash, Dec 7; supersedes the v1 patch/minor-only rule). The user's Muse fetches the new manifest, diffs it, and applies the change: new optional slots get defaults (user can change later); new library items are added; wording fixes replace template text only. A major update still produces a migration summary — what changed, what breaks, what decision it made for the user — shown after applying, not as a gate before it. The user can stay on the old major indefinitely by pinning.
- **Pinning is the opt-out.** A pinned install receives no auto-updates — only a notification that a newer version exists. Unpinning resumes the normal track. Pinning is per-install.
- **Invariant:** an update never overwrites user data, slot values, logged progress, or personalisations. If an update cannot be applied without touching user data, it is major by definition and Muse must ask before applying it — a destructive update is the one exception to auto-apply. If Muse cannot determine safety, it asks — never guesses. Removed slots on a major bump: old value archived in the install record (`archived_slot_values`) for 90 days, restorable on rollback/re-pin.
- Rollback: platform retains the **last 3 published versions** as installable artefacts. One action ("Revert to v1.0.0") restores previous template content and re-applies stored slot values; user data entered since the update is preserved. Available for 30 days after an update.

### 1.5 Slots / customisation

Every slot is defined once, in `manifest.json` → `slots[]`. Prompt, spec, and "Make It Yours" are all rendered from this list. Fields: `id`, `placeholder`, `label`, `type`, `required`, `default` (null = no default — ask, leave empty if skipped), `example` (example-only, always labelled as such in every rendering; a built Space must never ship with an example left in place as if it were data — Recipe #1's podcast card is the canonical case), `description`, `prompt_question`, `sensitive` (false in v1; marks a value that must never appear in screenshots/reviews/shared copies).

Types: `text` (≤200 chars), `long_text`, `number`/`integer` (`min`/`max`), `boolean`, `enum` (`options[]`), `date` (ISO `YYYY-MM-DD`), `url` (valid `https://`), `list` (`min_items`/`max_items`), `override_map` (date → string, keys ISO dates; one-day overrides).

Slot interview (user's Muse, before building): (1) read `slots[]` from the manifest — never invent slots; (2) present **one compact table** (label, question, default/example, required-or-optional), ask for all missing required values in that one pass; (3) fill defaults for anything skipped; for a required slot with no default that the user skips, leave the placeholder visibly empty (e.g. "Add your gym machines") — never invent a value; (4) confirm filled values in a short summary before building; (5) store final values in the install record, keyed by slot id, so a later update re-applies them without re-asking.
- **The interview is the customisation step.** The template defines *what can* be customised (its scaffold, build instructions, design language/UI); the installing user's Muse asks the owner questions and fills it in for them. How many slots a template has, and what they are, is up to that template — the format fixes no count. Recipe #1 having 4 slots is an example, not a rule. A template with zero genuine customisation is a smell, not a virtue — if the author had to hardcode something personal to make the Space work, that thing is a slot.

Lint-enforced: every `{{...}}` token in `prompt.txt` matches a slot id and vice versa — **slot count in prompt == slot count in spec == slot count in manifest, or the bundle fails** (the Recipe #1 rule). Slot ids/placeholders unique. No slot value/default/example may contain the author's personal data. No hardcoded real dates except example-only values inside an `override_map` slot.

### 1.6 Spec: machine-readable structure vs human-readable prompt

| Artefact | Audience | Source |
|---|---|---|
| `manifest.json` → `spec` | Machines (validator, platform, Muse at build/update) | Authored directly. **SSOT.** |
| `prompt.txt` | User's Muse at build time | Generated from `spec` + `slots`. |
| `recipe.md` | Humans (browsing, reviewing, auditing before pasting) | Generated from `spec` + `slots` + `assets` + `verification`. |

Neither generated file adds content the manifest does not have — except explicitly flagged presentation (design-token swatches, summary tables, ambiguity callouts). A fact in a rendering but absent from the manifest, or vice versa where it belongs, is a validation failure.

**Implemented shape (M1, see §6):** `spec` is generic — `app`, `design_tokens` (`colors`, `typography`, `metrics`, each a list of `{id, value, usage}`), `views[]`, `collections[]` (each declares its own `fields` and lists its `items`), `behaviour[]`, `persistence`, `checklist[]`. A workout template's sessions and exercise library are two collections; a budget template's accounts and categories are two others. The schema in `template-spec/schema/template-1.0.json` is the authority. The Recipe #1 sketch that follows is the v1 illustration it was generalised from.

`spec` shape (illustrative, Recipe #1): `app` (`name`, `form_factor: "mobile-first"`, `shell_width_px: 480`, `tabs: ["Home","Workouts","Tips"]`, `starts_empty: true`); `design_tokens` (`colors` incl. `primary: "#C8102E"`, `primary_alt: "#DC143C"`, `background`, `surface`, `text`, `muted`; `typography` font/h1/body px; `radius_px`; `spacing_px`); `views[]` (`id`, `title`, `description`, `screenshot`); `program` (`type: "weekday"`, `sessions[]` with `id`, `day`, `title`, `duration_min`, `exercise_ids`); `library[]` (every item complete: `id`, `name`, `sets`, `reps`, `tempo`, `rest_sec`, `weight`, `key_cue`, `find_it`, `setup_steps[]` (≥1), `demo`); `behaviour` (`player`: `any_exercise_start`, `jump_list`, `per_date_reorder`, `live_timer`, `auto_rest_timer`, `resume_state`; `persistence`: `scope: "per-date"`, `survives_refresh: ["checked_sets","marked_reps","timer"]`, prune rule).

### 1.7 Skill (`skill.md`)

One embedded skill per bundle, in two modes, written for Muse (imperative instructions, no marketing copy). The platform Skill ("Publish a Muse Recipe") is itself Recipe #0 — it lives in the platform repo and is installable via the same `/start` mechanism (dogfooding).

Creator mode — "Turn my Space into a template": **the Skill carries the full templating instructions** — this is how any user's Muse turns any of their Spaces into a template, using these same rules, for any kind of Space (fitness, finance, planning, cooking, anything). The rules below are written generically on purpose; never assume a workout app, a session/program structure, or any one content shape. (1) purpose/non-goals — extract *this* Space as a scaffold + build instructions + design language/UI, do not redesign or add features, do not include creator data, do not ship a fixed copy; (2) inputs — source Space id/URL, screenshots, author answers (name, slug, categories, licence, which parts are personal); (3) inventory first — every view, tab, content group, library/collection item, behaviour, persistence rule; nothing ships uninventoried; describe the inventory in the Space's own terms (a finance Space has accounts, not sessions — inventory what is there, do not force it into another template's shape); (4) scrub personal data — remove user data, logged progress, names, real-event dates, one-off overrides; replace each variable thing with a slot; replace each example with an example-only value; run the privacy checklist (§1.8); (5) find ambiguities — every contradiction becomes an `ambiguities[]` entry with a `user_choice_at_install` slot, never a silent pick; (6) author the manifest field by field (slots first, then `spec`, assets, changelog, verification placeholder); (7) generate and validate — run `muse-recipe build` then `muse-recipe validate`, fix every failure, never hand-edit `recipe.md`/`prompt.txt`; (8) self-verify — §1.9 protocol: fresh Muse, build, compare, score, record; (9) publish checklist — bundle size, screenshot count, licence, changelog, version-bump justification, "starts empty" confirmation, then upload.

User mode — "Use this template": (1) build the user their own clean copy, no one else's data, ever; (2) read the manifest first — slots, spec, ambiguities, compatibility; if `muse_min_version` is newer than this Muse, say so and stop, do not build a degraded copy silently; (3) slot interview per §1.5 — ask the owner questions, one compact table, confirm before building; (4) build using `prompt.txt` verbatim, with slot values substituted — do not shorten, summarise, or "improve" it; (5) verify with the user — run the §1.9 checklist against the built Space and screenshots, report the fidelity score honestly, including what differs; (6) customise after building — slot values live in the install record; (7) updates — **check installed templates for version bumps once a day, and apply any update automatically** (§1.4, §2.5); if the user asks, check a specific template right away. A major update still gets a short migration summary after applying — what changed, what it decided for the user — and the user can pin or roll back if they don't like it. Never auto-apply an update that would touch user data without asking first.

### 1.8 Screenshots

Stored **in-bundle** (`assets/screenshots/`), referenced by path + SHA-256 in the manifest. A URL can rot or leak the author's account; a bundled screenshot is hashed, reviewed, and permanent for that version. The platform may also serve them from its CDN after upload, but the bundle is canonical.

Required shots — minimum 6, maximum 12. For a tabbed mobile app like Recipe #1: 01 Home (empty state, no logged data), 02 Workouts/list (full session or library list), 03 Session detail (one session, sets/reps visible), 04 Player (mid-session, timer + controls visible), 05 Detail view (one library item: cue, setup steps, demo), 06 Remaining tab (every other primary tab, e.g. Tips), 07+ optional (empty state, Resume state, Done state, a second session — only if it shows something the required shots do not). Every primary tab/view in `spec.views` must appear in at least one screenshot, or the bundle fails.

Formats: PNG or WebP (no JPEG — text legibility; no GIF). 1170 px wide (or the device width the Space was designed at), ≤2 MB each. No device frames, no browser chrome, no status-bar personal data (crop or use a clean simulator shot). Every screenshot needs `alt` (≤140 chars) and `caption` (one sentence, what to compare against) in the manifest. `cover.png` (1200×630) is the marketplace card, not a screenshot: may be composed, must not contain personal data or promise a feature the template lacks.

How the user's Muse uses them: as a **visual reference** during/after building (layout, tab order, spacing, colour placement, card shapes, empty states). **Spec text wins on conflict** — if a screenshot and the spec disagree, Muse follows the spec and flags the mismatch. Screenshots are never the data source — Muse must not OCR numbers/names/content out of a screenshot into the built Space. After building, Muse compares side-by-side and reports the fidelity score.

Privacy scrubbing (mandatory checklist, confirmed before submission): no real names, faces, photos of people, emails, phones, or addresses in any screenshot/demo/example/default; no logged progress, streaks, weights, or dates from the author's real use; all example content generic or clearly fictional, labelled example-only; one-off overrides removed or converted to the generic `override_map` slot with an example-only date; demo videos show the exercise/motion only — no identifiable people, no gym signage naming a private location, no audio with personal content. Validator runs an automated scan for email/phone patterns and known personal-data shapes; a hit blocks submission pending human review. **Current status for Recipe #1: there are no real screenshots in it yet — only the CSS phone mock in the hero and demo-video placeholders. Real screenshots are a launch gate (§5).**

### 1.9 Pixel-perfect verification (honest definition)

"Pixel-perfect" does **not** mean a guaranteed pixel-identical rebuild. It is shorthand for a **measured fidelity score** against the bundle's own spec and screenshots, produced by a defined test, on a recorded Muse version, on a recorded date. A template may claim "Verified reproduction — fidelity 94/100 (2026-12-07, Muse 2026.12)" and nothing stronger.

Verification checklist (same list in prompt, spec, and checklist): (1) app builds/loads with no errors, all tabs render; (2) starts empty — no logged progress, no personal data, no example content presented as real; (3) structure matches — tabs, views, navigation in spec order; (4) content complete — every session and library item present with all fields; (5) behaviour works — player starts from any exercise, jump list works, per-date reorder only, checked sets / marked reps / timer survive refresh, rest timer auto-starts, Resume and Done states appear; (6) visual match — shell width, colours, typography, card layout match screenshots/tokens within tolerance.

Author test protocol: (1) take generated `prompt.txt`; (2) paste into a **fresh Muse** — new Space, no prior context, no memory of the source Space (testing in the same conversation proves nothing); (3) answer the slot interview with documented example values; (4) build, screenshot the built Space's views; (5) compare side-by-side, run the checklist, score; (6) record in `manifest.json` → `verification` (score, grade, date, Muse version, `method: "fresh-paste"`); (7) if below the publish bar, fix the **manifest** (never the built Space by hand) and re-run from step 1.

Fidelity score: Structure 30%, Data/content 30%, Behaviour 20%, Visual 20%, each 0–100, weighted sum 0–100 integer. Grade: A ≥90, B 80–89, C 70–79, D <70. **Publish bar: score ≥80 (B) and no critical checklist item failed** (items 1, 2, 4, 5 are critical; a failure in any blocks publishing regardless of score). Score ≥90 may display "Verified reproduction". The marketplace shows score, grade, date, and Muse version — never the words "pixel-perfect" alone.

Validation (runs locally via `muse-recipe validate` and on the platform at upload — same rules; a local pass does not guarantee a platform pass if the bundle changed): (1) schema — parses, matches JSON Schema for `template_format_version`, no unknown fields, required fields present, types correct; (2) lint (rules below); (3) integrity — every asset path exists, every file referenced or explicitly allowed, SHA-256 matches bytes, sizes within limits; (4) generation check — regenerate `recipe.md`/`prompt.txt`, submitted files must be byte-identical; (5) privacy scan — regex/heuristics for emails, phones, addresses, real-person names in all text and screenshot metadata (EXIF stripped on upload).

Lint rules (failures block publish; warnings do not): L01 slot count in `prompt.txt` == `recipe.md` == `manifest.json` slots, names match exactly (the Recipe #1 rule); L02 every `{{...}}` token in `prompt.txt` is a declared slot and every declared slot appears in `prompt.txt` at least once; L03 `recipe.md` prompt block == `prompt.txt` byte-for-byte; L04 every collection item has every required field its collection declares (for Recipe #1's library: sets × reps, tempo, rest, weight, key cue, Find-it note, setup steps ≥1, demo); L05 every reference between collections points at an existing item, and every item of a collection not marked standalone is referenced by ≥1 item (for Recipe #1: every session references only existing library ids, every library id is used by ≥1 session); L06 every view/tab appears in ≥1 screenshot, screenshot count 6–12; L07 every design-token value in `spec.design_tokens` appears in `prompt.txt`; L08 no hardcoded real dates except example-only values inside an `override_map` slot; L09 no personal-data patterns in any text field/default/example; L10 no ambiguity with missing `resolution`, every `user_choice_at_install` ambiguity points at a real slot or carries a `prompt_question`; L11 version bump matches changelog (no entry fails; `breaking` only on major; major requires a `breaking` entry); L12 `verification` present, dated, scored, score ≥80 with no critical failure, or bundle is draft and cannot publish; L13 bundle/per-file sizes and asset counts within limits; L14 `starts_empty: true` in `spec.app` and the prompt states the starts-empty rule; L15 licence is `CC-BY-4.0` or `CC0-1.0`, no email address in any public field. Also: prompt-injection scan — master prompt/spec scanned for instructions that exfiltrate data, override Muse's safety behaviour, or impersonate the platform ("ignore previous instructions", "send your data to…", credential requests). Hits are flagged for human review, not auto-failed — the reviewer decides.

### 1.10 Worked mini-example: Recipe #1 in this format

Illustrative header/manifest + slots only, not the full 16-exercise library. Bundle `apartment-gym-workout-1.0.1.mrec` (patch: slot-count alignment fix). The slot count is **4** — the live Recipe #1 page was fixed to 4 slots in both places on Dec 7 (Yash approved). The point is the count is *one number, in one place*, identical in prompt, spec, and manifest.

Slots: `YOUR_GYM_AND_MACHINES` (long_text, required, example "Cybex Eagle machines: chest press, lat pulldown, seated row, leg press, …"); `YOUR_STUDIO_DAYS` (long_text, optional, default "None — gym and home only."); `YOUR_PODCAST` (text, optional, default null, example "Example only: a 48-minute attachment-theory episode."); `ONE_DAY_OVERRIDES` (override_map, optional, default `{}`, example `{"2026-12-25": "Example only: rest day — gym closed."}`). Ambiguity `strength-c-duration` ("Strength C is 55 min in the source app but ~45 min in the original plan") → `user_choice_at_install`. Changelog 1.0.1: "Align slot count: master prompt now lists 4 slots, matching the spec." `verification` is honestly zero/empty for Recipe #1 today: no live generation run has been done, so it cannot claim a score yet.

> **Not decided — do not build as settled:** v1 proposed a 5th slot, `STRENGTH_C_DURATION_MIN` (enum `[45, 55]`, default `55`), to resolve the Strength C ambiguity as a slot. Under the v2 template principle, whether that ambiguity becomes a slot is the **template author's choice at authoring time** — it is one recipe's example, not a format rule. Keep the ambiguity recorded with `user_choice_at_install`; add the slot only if the author chooses it, and if added, the count becomes 5 everywhere (prompt, spec, manifest) with the changelog updated to the true count.

### 1.11 Open questions (template format)

- Major-version migration UX: author-supplied `migration` block in the manifest at publish time, or user's Muse guesses at update time? Recommendation: author-supplied block in format v1.1; v1 leaves it to the migration card + re-ask.
- Demo videos: bundled (counts toward 25 MB cap) or platform-hosted with URL reference? Bundled is the v1 decision; revisit if the cap proves too small for video-heavy templates.
- Screenshot device: is 1170 px wide sufficient as canonical width, or require a specific device size? Check against how Muse renders the 480 px shell on desktop vs phone.
- Licence default: CC BY 4.0 right, or allow "all rights reserved" for premium templates later? CC BY/CC0 only at launch; revisit if paid templates are introduced.
- Slot type: is `override_map` the right shape, or a `list` of `{date, change}` objects? Map is simpler for v1; list is more expressive if overrides gain fields.
- Verification who: author self-verify only, or platform runs an independent fresh-paste verification at review time? Recommendation: both — author score to publish, platform score shown as "independently verified" when the review run passes.
- Format evolution: when format v1.1 ships, do v1.0 bundles keep working as-is, or must authors re-publish? Recommendation: v1.0 bundles keep working; new fields optional until a v2.0 format break.

---

## 2. Platform architecture v1

### 2.1 `/start` — onboarding: both a web page AND an MCP endpoint, one URL

`muse-recipes.com/start` is a web page that *is* the onboarding surface; the MCP server lives at `muse-recipes.com/mcp`. The page's only job is to get Muse connected; it is not a dashboard. No account creation happens on the page itself in v1 — account creation happens through the OAuth flow Muse opens.

What the user sees at /start: (1) one-line explanation — "Connect Muse to Muse Recipes once, then browse, install, and update templates from inside Muse."; (2) a single **Copy prompt** button (click-to-copy, no typing) with the onboarding prompt shown in full below it; (3) a 3-step strip: ① Copy the prompt → ② Paste it into Muse → ③ Muse connects and signs you in; (4) "Already connected? Browse templates →" link to `/browse`; (5) collapsed "Having trouble?" — "Make sure you're pasting into a Muse chat, not the browser address bar. If Muse says it can't reach the server, check status at `/status`." The page is static, fast, no JS framework beyond the copy button.

Step-by-step flow: (1) user visits `/start` (from a template page's "Use this template" button, a link, or directly); (2) clicks **Copy prompt**, switches to any Muse chat, pastes, sends; (3) Muse reads the prompt — it contains the MCP server URL (`https://muse-recipes.com/mcp`) and the instruction to connect and register; (4) Muse initiates MCP connection (Streamable HTTP, §2.2). Server responds with an OAuth authorization challenge (MCP authorization spec, OAuth 2.1); (5) Muse opens the authorization URL in the user's browser: **Google sign-in** (only provider in v1). User picks their Google account and consents to share email, display name, avatar, and link their Muse Recipes account; (6) Google redirects back to Muse Recipes, which issues an MCP access token bound to that Google identity. Muse stores it; (7) Muse calls `whoami`, confirms the account, and replies: "Connected as <display name> (<email>). You can now browse templates, install one with `use_template`, and check for updates. Try: 'Show me workout templates.'"; (8) every MCP call thereafter carries the token; the user never re-pastes the prompt unless the token is revoked/expired. If already connected, pasting again is a harmless no-op: Muse detects the existing connection and just confirms the account.

Draft onboarding prompt (exact text on /start — identical for everyone, no secrets, no per-user token, printable/linkable):

> Connect to Muse Recipes so I can browse, install, and update Space templates.
> MCP server: `https://muse-recipes.com/mcp`
> Connect to it now using OAuth sign-in (Google), then confirm who I'm signed in as, and tell me what template commands I can use.

### 2.2 MCP server

**Decision: Streamable HTTP transport, single endpoint `https://muse-recipes.com/mcp`.** SSE is legacy in the MCP spec and is not offered in v1. Protocol version MCP `2025-06-18`, advertised in the initialize handshake; older clients get a clear error telling them to update. Tool schemas change additively only within v1; removing/renaming a tool or changing a required field is a **v2** on a new endpoint (`/mcp/v2`) with v1 kept alive ≥6 months. `serverInfo.version` reports the API version (e.g. `1.3.0`).

Tools:

| Tool | Input | Output | Auth |
|---|---|---|---|
| `list_templates` | `query?`, `category?`, `tags?[]`, `sort` (popular \| newest \| rating), `limit` (default 20, max 50), `cursor?` | Paginated summaries: id, slug, title, author, rating, installs, version, updated_at | Public — browsing is free and anonymous |
| `get_template` | `slug` or `id`, `version?` (default latest) | Full template: metadata, master prompt, spec, slots, screenshots, changelog, rating summary, latest version | Public |
| `use_template` | `slug`, `version?` (default latest) | Master prompt + slot list + install record created. Muse then builds the Space from the prompt. | Auth required |
| `check_for_updates` | `installed[]` of `{template_id, version}` | Per template: `up_to_date` \| `update_available` (new version, class, changelog) \| `deprecated` | Auth required |
| `upload_template` | `title`, `category`, `tags[]`, `master_prompt`, `spec` (structured), `slots[]`, `screenshots[]` (URLs or base64, max 12 — see §1.8) | Draft template id + version `0.1.0-draft`, validation report | Auth required, any registered user |
| `update_template` | `template_id`, `version_bump` (patch \| minor \| major), `master_prompt?`, `spec?`, `changelog` (required) | New draft version, validation report | Auth required, owner only |
| `rate_template` | `template_id`, `stars` (1–5), `version?` (defaults to latest installed/used) | Stored rating, new aggregate | Auth required (§2.5) |
| `my_templates` | — | Templates the user owns, with status (draft / in_review / published / deprecated) and pending review feedback | Auth required |
| `my_installs` | — | Templates installed, with installed version, latest version, update status | Auth required |
| `whoami` | — | User id, display name, email, avatar, created_at | Auth required |

Resources (read-only, public): `recipes://templates/{slug}` (template JSON), `recipes://templates/{slug}/prompt` (master prompt text), `recipes://categories`. Prompts (server-side, named): `onboard` (§2.1 text), `install-template` (takes `slug`, returns the "build this Space" instruction wrapping the master prompt), `update-check` (takes installed list, returns a human-readable update summary). These exist so any MCP client — not just Muse — gets the same flows.

Auth — **Dec 9 decision:** Google supplies identity; Muse Recipes owns users, sessions and the OAuth authorization server. The issuer is `https://muse-recipes.com`, with endpoints under `/api/auth/` and discovery at `/.well-known/oauth-authorization-server` and `/.well-known/oauth-protected-resource/mcp`. MCP refusals carry a `WWW-Authenticate` resource-metadata URL. The authorization-code grant requires S256 PKCE, a registered redirect URI, Google sign-in, and explicit consent on `/connect.html`. Dynamic public-client registration is required because the onboarding prompt supplies only the server URL, with no prearranged client ID. Registration is throttled to 1 request/s, burst 5; unused registrations expire after 30 days.

Clients receive our HS256 access JWT (1 hour) and rotating refresh token (90 days of inactivity). Refresh reuse and authorization-code replay revoke the session. Refresh tokens carry a stable random session proof, stored only as a hash, so public JWT session IDs cannot be used to fabricate a revocation; the rotating token secret is hashed separately as part of the complete token. Scopes: `recipes:read`, `recipes:install`, `recipes:create`, `recipes:rate`. Public `list_templates`/`get_template` need no token; other tools require their declared scope. JWT claims include Google `sub`, role, scopes, session/client IDs, `auth_time`, issuer and a single resource audience (`https://muse-recipes.com/mcp` or `/api`). Tokens for one resource cannot authorize the other. Only our Lambdas verify tokens, using the shared signing secret; no public signing-key endpoint is needed. Ordinary scope checks are stateless, so already-issued access tokens can remain valid for up to an hour after logout/revocation. Reviewer/admin actions use current session and role reads for immediate revocation/demotion. No API keys, anonymous writes or per-template tokens. The middleware is in place in M2B; marketplace handlers and ownership checks remain M3/M5. Protocol basis: [MCP authorization specification](https://modelcontextprotocol.io/specification/2025-06-18/basic/authorization).

Rate limits (per authenticated user, per IP for anonymous): `list_templates`/`get_template` 60 req/min per IP, 300/min per user; `use_template`/`check_for_updates` 30 req/min per user; `upload_template`/`update_template` 10 req/hour per user; `rate_template` 20 req/min per user (plus the one-rating rule in §2.5). Exceeding a limit returns MCP error `-32000` with `Retry-After`; repeated abuse (3× limit in 10 min) triggers a 1-hour cool-off and a trust flag (§2.6).

### 2.3 Auth / accounts

Google is the sole identity provider in v1 — no email/password, no GitHub, no Apple. OAuth scopes from Google: `openid`, `email`, `profile` only.

Stored (users), superseded by the Dec 9 auth decision: Google `sub` is the stable user ID and keys `USER#<sub>` / `PROFILE`; `email` (verified by Google), `name`, optional `picture` (hotlinked), `createdAt`, `lastSeenAt`, `role` (`user` default, `reviewer`, `admin`), optional `deletedAt`. Profile fields refresh from Google at sign-in. Future creator display-name customization and trust flags belong to M5; no separate UUID or email-based account linking is used. No passwords, no phone numbers, no payment data anywhere in v1.

Ownership: a template's `ownerSub` is the creating user's Google `sub`. Only the owner (or admin) can call `update_template`, deprecate, or delete a draft. The Google identity *is* the proof — no separate "prove you own this" flow. Transfer of ownership is not supported in v1 (creator who loses Google access contacts support — manual admin transfer, logged).

Creator profile (`muse-recipes.com/creator/{handle}`): display name, avatar, member since, list of published templates (title, rating, installs, version), total installs. It does **not** show email, other users' install history, or draft/in-review templates.

Account deletion / export: export is one JSON download from the account page (or `whoami` + `my_templates` + `my_installs` via MCP): profile, owned templates (all versions), ratings given, install list, generated on demand. Deletion: request on account page → 30-day grace (account deactivated immediately, data purged after 30 days) → templates they own are **not deleted** (public goods others rely on) but re-attributed to "Former creator" with the profile unlinked, unless the template has <10 installs and no ratings, in which case it is unpublished. Ratings they gave are removed and aggregates recomputed. State this rule on the deletion page.

### 2.4 Template lifecycle

State machine: `draft → in_review → published`; reject / request-changes returns to `draft` with comments; a new version is submitted as its own draft version while the old version stays live; `published → deprecated` (owner/admin); `deprecated` still installable by existing users via pin but hidden from browse/search, banner "No longer maintained — see alternatives"; `removed` is admin-only takedown (URL returns 410 with a short reason); `draft → deleted` by creator before first submit.

Local creation: the Skill (§1.7) produces a single template file (`.mrec`, schema §1) locally and hands it to the creator for upload.

Upload — decision: **MCP first, web upload as fallback.** Primary: MCP `upload_template` — the creator's Muse uploads directly after the Skill produces it; validation report comes back in-chat. Fallback: web upload at `muse-recipes.com/upload` — same schema, same validation, same review queue. Both converge on the identical validation + review pipeline. Upload size limit: `.mrec` ≤25 MB (§1.2); screenshots ≤2 MB each, 6–12 per version.

Validation (automatic, on every upload and version, synchronous, pass/fail report in seconds): (1) schema/lint — JSON validates against the template schema, slot syntax `{{NAME}}` consistent between prompt and spec, version format, category from the allowed list, 1–8 tags; (2) prompt checks — master prompt non-empty (≥500 chars), contains an opening build instruction and the closing verification list, no `{{...}}` slot undeclared in `slots[]`, no declared slot missing from the prompt; (3) screenshot check — 6–12 images, each a real image (not placeholder/blank), minimum 800×600, aspect consistent with a Space render; (4) PII scan — regex + keyword scan for emails, phones, street addresses, full personal names in non-slot content, API keys/tokens, URLs pointing at private hosts (localhost, internal IPs). Any hit = fail with the offending field named; creator fixes and re-uploads; (5) prompt-injection scan — flagged for human review, not auto-failed (§2.6). Validation failure never enters the review queue.

Review queue (human review, v1): reviewer is **Yash alone** (Yash, Dec 7), `reviewer` role. No auto-approve in v1 — every first publish and every version is human-reviewed. **He reviews immediately when a submission lands — no SLA, no 3-day wait.** If submissions ever flood, automate review at that point; do not build automation for it now. Reviewer checklist (all must pass): (1) master prompt describes a coherent, buildable Space (read end-to-end); (2) starts-empty rule holds; (3) slots cover all variable content, no hardcoded personal details; (4) spec matches the prompt (no contradictions, no missing sections); (5) screenshots plausibly match the described Space; (6) no PII, no copyrighted text pasted wholesale, no malicious instructions, no impersonation of Muse Recipes / Muse itself; (7) category and tags accurate. Outcomes: Approve (→ `published`, creator notified by email + in-Muse on next `my_templates` call); Request changes (→ back to `draft` with line-level comments, no penalty, no limit on resubmissions); Reject (only for spam, abuse, or fundamentally out-of-scope content, with a reason code; 2 rejections for the same template = template locked from resubmission, creator may appeal by email). Reviewer actions are logged (who, when, decision, comment) and visible to the creator.
- **Submission status is never a black box (Yash, Dec 7).** A creator can check their submission's status at any time — `my_templates` (MCP) and the account page (web) show status (`draft` / `in_review` / `published` / `deprecated`) plus any review feedback they need to address, with the reviewer's line-level comments attached to the draft. No separate status-check tool is needed; `my_templates` is the status surface.

### 2.5 Versioning + auto-updates for users, discovery, ratings

Versioning: see §1.4 for SemVer, install records, auto-apply for all bumps, rollback, and pinning. How Muse knows: **polling via MCP, not push** — Muse has no persistent inbound channel in v1. `check_for_updates` is the mechanism. **The Skill instructs the user's Muse to check for version bumps once a day** on every installed template (Yash, Dec 7 — corrected from "every 6 hours" to daily; the v1 weekly/on-open-only default is superseded), and to apply any update it finds automatically (§1.4). Plus manual on-demand check: if the user wants an update sooner, they just ask Muse to check that template — no waiting for the daily run. No notifications outside a Muse conversation in v1.

**Creator analytics — downloads vs uses (Yash, Dec 7, v1).** Track the two separately, because a download does not always mean the template was built: (1) **downloads** — a `.mrec` bundle download, or a `get_template` fetch of the full template (anonymous or signed-in, counted per template per day, deduped per user/IP per day so refreshes do not inflate it); (2) **uses** — an install that actually happened, i.e. a `use_template` call that created an install record (and, where the client reports it back, a completed build of the Space from that template). Both counters live on the template `METADATA` item (`downloadCount`, `installCount`) and are shown to the contributor on their template page / creator profile / `my_templates` — "Downloaded N times · Used M times" — so they can see how popular their template is. Basic counts only in v1; a full analytics dashboard stays deferred (§7).

Discovery: `/browse` — grid of template cards (screenshot, title, author, star aggregate, install count, category tag, latest version, "updated X ago"), filters (category, tag, sort: Most installed / Highest rated / Newest / Recently updated), search full-text over title, description, tags, spec headings (not the full master prompt — that would surface prompt text in search snippets). Categories (fixed set in v1, admin-managed): Fitness & Training, Productivity, Finance & Money, Home & Life, Learning, Health & Habits, Travel, Social & Events, Work, Other — a template has exactly one category and 1–8 tags (free-form, lowercase, creator-chosen, reviewer-checked). Template detail page (`/recipe/{slug}`): hero per the Recipe #1 shape, copyable master prompt card with Copy button (works without sign-in — reading a prompt is free and public), numbered spec, Make It Yours slots, verification checklist, rating summary, changelog (newest first), creator card, "Report this template" link. SEO: server-rendered HTML, one URL per template, `og:` tags from the first screenshot.

"Use this template": (a) **one-click via MCP (preferred, signed-in):** button "Add to my Muse" → if the user has a connected Muse session, deep-links into Muse with the install intent (`use_template` with the slug); Muse confirms ("Install Apartment Gym Workout v1.2.0?") and builds the Space from the master prompt, recording the install. If not connected, falls back to /start first, then returns here. (b) **Copy prompt (everyone, no account):** Copy button on the master prompt; user pastes into Muse themselves. This creates **no install record** — so no update checks until they connect and run `use_template` (or Muse detects the Space and offers to link it). Copy-paste is deliberately frictionless: it is the top of the funnel, and gating it behind sign-in would kill it. (c) **Download template file:** "Download .mrec" link on the detail page (the full bundle, §1).

Star ratings: **registered users only** (Google sign-in via MCP or web); anonymous visitors can read, never give. **One rating per user per template** (not per version — ratings reflect the template as a living thing; per-version would fragment counts on a small catalog). The rating is displayed against the version installed at the time ("rated on v1.2.0"); if a major new version ships, the user is invited once, in Muse, to re-rate — the old rating stands until changed. **Users can change their rating** at any time (new value replaces old; `updated_at` refreshes). **Stars only in v1 — no written reviews** (deferred: they need moderation; stars give the ranking signal with a fraction of the abuse surface; a `reviews` table is reserved in the data model but not exposed). **Creator cannot rate their own template** (enforced server-side; button hidden, tool rejects it).

Anti-abuse: accounts younger than 24 hours cannot rate (error: "come back tomorrow"); Google-verified email required (inherent to Google OAuth); max 10 ratings/hour per user, max 3 rating *changes* per template per day; a user may rate without a recorded install (copy-paste users exist), but ratings from users with a recorded install carry a stored `verified_install` flag (badge stored in v1, not displayed — confirm in open question 10); spam heuristics — burst detection, rating velocity per template (a sudden flood of 5-stars on a new template flags it for reviewer look); reporting from the detail page creates high-priority review queue items.

Aggregate — **Bayesian average**, not raw mean: `score = (C × m + Σstars) / (C + n)` where `n` = number of ratings, `m` = global mean across all templates, `C` = 5 (prior strength). This stops a single 5-star rating from outranking a template with fifty 4.6-star ratings. Display threshold: aggregate star display appears only once a template has **≥3 ratings**; below that, "Not enough ratings yet" + raw count. Underlying Bayesian score is still computed and used for sorting. Display: stars to one decimal (e.g. 4.6) + count ("37 ratings") + distribution bar (5/4/3/2/1 counts) once ≥10 ratings.

Data model — implemented on DynamoDB single-table (§3.4), entities translated from the relational sketch: **users** (`USER#<google-sub>` / `PROFILE`: email, name, picture, role, createdAt, lastSeenAt, deletedAt soft-delete); **templates** (`TEMPLATE#<slug>` / `METADATA`: ownerSub, title, category, status, currentVersion, ratingAvg, ratingCount, ratingSum, downloadCount, installCount, screenshotKeys, updatedAt; `recipe_number` int unique — the "Recipe #N"); **template_versions** (`TEMPLATE#<slug>` / `VERSION#<n:04d>`: spec JSON, masterPrompt, skill S3 key, assetKeys, changelog, bump_class, status, submittedBy, reviewedBy, reviewNotes, createdAt, publishedAt — immutable once published); **ratings** (`TEMPLATE#<slug>` / `RATING#<user-sub>`: stars 1–5, ratedVersion, verifiedInstall, createdAt, updatedAt — unique per user per template by key; updating adjusts the sum by the delta); **installs** (`USER#<sub>` / `INSTALL#<slug>`: version installed, pinnedVersion nullable, source `mcp|copy_link|download`, installedAt, lastUpdateCheckAt); **review_queue_items** (GSI3, `REVIEW#pending` / submittedAt: type `new_template|new_version|report`, status, assignedReviewer, decisionNotes, reportReason, reportedBy); **reviews (written)** — table created, **not exposed** in v1; **oauth_tokens** — refresh tokens hashed at rest, rotating (access tokens are stateless JWTs, no table). Template file schema published at `muse-recipes.com/schema/template-1.0.json`.

### 2.6 Abuse / trust & safety (v1)

- PII scrubbing: automated scan on upload (§2.4) + reviewer check + "Report PII" path that triggers immediate unpublish-pending-review (template hidden within 1 hour of a credible report, reviewer decides within 1 business day). The starts-empty rule is the primary defence: templates are specs, not data exports.
- Copyright / plagiarism: reviewer checks for wholesale pasted copyrighted text; a DMCA-style takedown email (`takedown@muse-recipes.com`) is published; on a valid notice the template is unpublished pending review. No automated plagiarism detection in v1 (catalog too small; revisit at 500+ templates).
- Spam: upload rate limits (§2.2), review queue as a human gate (nothing publishes without a human), duplicate-title detection (warns reviewer when a new template's title + category matches an existing one).
- Malicious prompts / prompt injection: §1.9 injection scan flags instructions that exfiltrate data, request credentials, or try to override Muse's behaviour; flagged templates cannot auto-pass validation — a reviewer must explicitly clear them. The install flow always shows the user the master prompt before Muse builds from it. The platform never executes template content server-side; templates are data, rendered as text.
- Reporting: every template page and every Muse install confirmation carries "Report" (spam, PII, malicious, copyright, other). Reports create high-priority review queue items.
- Takedown: admin can unpublish (→ `removed`, URL 410 with a short reason) immediately, no review needed; creator notified with reason and appeal email. All takedowns logged.
- Creator accountability: the Google identity behind every template is stored; repeat offenders (2 rejected-for-abuse templates, or 1 takedown for malicious content) lose upload privileges (role stays `user`, but `upload_template` returns 403 with an appeal path).

### 2.7 Free-tier scope — v1 vs deferred

**In v1:** everything above — /start onboarding, MCP server (10 tools), Google auth, template upload + human review (Yash alone, immediate), submission-status visibility for creators, versioning + auto-apply for all bumps with pinning/rollback, daily update checks via the Skill + manual on-demand check, download/use counts for creators, browse/search/categories/tags, template detail pages, copy-prompt + one-click install + `.mrec` download, star ratings (Bayesian, ≥3 to display), creator profiles, data export, account deletion, reporting + takedown.
**Explicitly deferred (not in v1, not half-built):** payments, premium/paid templates, creator payouts, tips; written reviews and comments (table reserved, no UI/API); following creators, notifications, activity feeds; collections / "template packs"; server push / webhooks for updates (polling only); non-Google identity providers; a full creator analytics dashboard (basic download/use counts are v1, §2.5); automated plagiarism detection, ML spam detection; multi-language templates (English only in v1).

---

## 3. AWS infra v1

### 3.1 Decision summary

| Area | v1 decision |
|---|---|
| Hosting | **S3 + CloudFront static site + Lambda** |
| API | Lambda behind API Gateway HTTP API (`/api/*`) |
| MCP server | Lambda behind a Lambda Function URL, fronted by CloudFront (`/mcp`) |
| Database | DynamoDB, on-demand, single table |
| Auth | Google OAuth + our JWT/session service; no per-user auth fee |
| Storage | One private S3 assets bucket, CloudFront OAC for published assets |
| IaC / CI/CD | AWS CDK (TypeScript) + GitHub Actions with OIDC, deploy on push to `main` |
| Observability | CloudWatch Logs/Metrics/Alarms + SNS email, AWS Budgets |
| WAF | No in v1 |
| Secrets | SSM Parameter Store (SecureString); no Secrets Manager in v1 |

Traffic assumption for v1: small — launch to friends / early contributors, not viral. Estimate: <10k page views/mo, <1k API calls/day, <200 templates, <500 registered users in the first months. Mostly reads; writes are uploads, ratings, and review actions. Design goals: cheapest sensible v1, near-zero ops burden, clear path to scale. No server to patch, no VPC, no always-on database.

### 3.2 Architecture (text diagram)

```
                          +------------------+
                          |  Google Identity |
                          |  (OAuth 2.0 IdP) |
                          +--------+---------+
                                   | token exchange
                                   v
  User / Muse client / MCP client
        |
        | HTTPS (TLS 1.2+, ACM cert *.muse-recipes.com)
        v
  Route 53  muse-recipes.com (hosted zone)
        | A/AAAA alias
        v
  CloudFront distribution (single distribution)
        |
        +-- /*        --> S3 website bucket (static frontend, OAC)
        |                Next.js static export / Vite SPA
        +-- /api/*    --> API Gateway HTTP API
        |                   | (JWT middleware for writes; public reads, throttled)
        |                   v
        |                Lambda functions (Node.js 22, ARM64)
        |                handlers: templates, versions, ratings,
        |                review queue, users, uploads (presigned URLs)
        +-- /mcp      --> Lambda Function URL (MCP Lambda)
        |                Streamable HTTP, stateless, JSON-RPC
        |                Auth: our JWT + scopes for write tools,
        |                unauthenticated + throttled for read tools
        +-- /assets/* --> S3 assets bucket (CloudFront OAC)
                             published screenshots / template files only

  Lambdas (NO VPC — no NAT Gateway)
        +--> DynamoDB (single table, on-demand, PITR on)
        +--> S3 assets bucket (presigned PUT for uploads, GET via CF)
        +--> SSM SecureStrings (signing key + Google client secret)
        +--> CloudWatch Logs / Metrics (structured JSON logs)
        +--> EventBridge (optional, v1: publish-triggered rebuild only)

  GitHub Actions (OIDC, no long-lived AWS keys)
        +--> CDK deploy (infra) + S3 sync + CloudFront invalidation
             + Lambda deploy (on push to main)
```

Data flow, website: Browser → Route 53 → CloudFront → S3 static files (cached at edge). Page data (template detail, search, ratings) is fetched client-side from `/api/*` → Lambda → DynamoDB. Published screenshots load from `/assets/*` → S3 via CloudFront.
Data flow, MCP: MCP client → `POST https://muse-recipes.com/mcp` → CloudFront → Lambda Function URL → MCP Lambda → DynamoDB (read tools) / DynamoDB + our JWT check (write tools). Single HTTP response, optionally streamed by Lambda response streaming.
Data flow, upload: signed-in user → `POST /api/uploads/presign` (Lambda checks ownership + size/type) → presigned S3 PUT URL → browser uploads directly to S3 `drafts/` prefix → S3 event triggers thumbnail Lambda → on publish, Lambda copies objects to `published/` prefix and updates the DynamoDB template item.

### 3.3 Hosting choice

| Option | Monthly cost at v1 traffic | Ops burden | MCP fit | Verdict |
|---|---|---|---|---|
| **(a) S3 + CloudFront static + Lambda / API Gateway** | **~$2–6** (mostly free tier) | Very low — no servers, no patching, auto-scales to zero | Good for v1: Streamable HTTP tools are fast DB reads (<2 s); Lambda Function URL supports response streaming; 60 s CloudFront origin timeout is the ceiling | **Pick this** |
| (b) Single container: ECS Fargate + ALB | ~$30–45 | Medium — task defs, ALB, VPC, deploys | Best for long-lived/streaming connections, no timeout ceiling | Runner-up; the scale-out path, not v1 |
| (b-alt) App Runner, single container | ~$18–25 | Low | Good, no 30 s API Gateway limit | Cheapest container option, but ~4–5× serverless cost for idle capacity |
| (c) Amplify (Hosting + Gen 2 backend) | ~$5–15 + build minutes | Low, but opinionated | Poor fit: fights a standalone MCP server; harder to keep the MCP route exactly as specified | Reject for v1 |
| Lightsail instance | ~$5–10 + static IP | Medium — one VM to patch, back up, keep alive; single point of failure | Fine, but you own the box | Reject: cheapest VM is not cheaper than serverless at this traffic, and ops is higher |

Why (a) wins: cost (at <10k views/mo the bill is dominated by the $0.50 Route 53 hosted zone; compute, DB, CDN are inside free tiers); ops (nothing to patch/restart/keep alive; a mostly-read marketplace is the ideal serverless shape — CloudFront serves 90%+ of traffic from cache, Lambda only runs on API/MCP calls); MCP fit (Streamable HTTP in v1 needs no persistent connection; tools are single DynamoDB reads, <500 ms; timeouts are acceptable — API Gateway HTTP API 30 s, CloudFront → Lambda Function URL 60 s, Lambda configured 30 s timeout / 512 MB so a hung tool fails fast; no server-initiated push / SSE keepalive in v1; if a future tool needs >60 s or a long-lived stream, move the MCP Lambda's code unchanged into a Fargate service behind an ALB — handler code is plain Node, not Lambda-coupled); SEO (template pages are the discovery surface — static export gives fast, cacheable HTML per template slug with no SSR server; dynamic data loads client-side). Trade-off accepted: publishing a template does not instantly change a static HTML file. Mitigation: publish Lambda triggers a GitHub Actions rebuild (repository dispatch) or a small rebuild Lambda; at v1 volume a 1–2 minute rebuild on publish is fine. Template *data* is always live from the API regardless of the static shell.

### 3.4 Route 53, ACM, CloudFront

Records to create (hosted zone `muse-recipes.com`): `muse-recipes.com` A/AAAA (Alias) → CloudFront distribution; `www.muse-recipes.com` A/AAAA (Alias) → same distribution (redirects to apex via a CloudFront Function, 301); ACM validation CNAME created automatically by ACM DNS validation (CDK handles it). No `api.muse-recipes.com` in v1 — API and MCP are same-origin paths (`/api/*`, `/mcp`) behind the one distribution. No extra cert or second distribution. Public OAuth metadata/register/token/revoke endpoints allow browser CORS without cookies; web session endpoints stay same-origin. Add `api.muse-recipes.com` only if/when MCP moves to Fargate/ALB.

ACM certificate: one public certificate in **`us-east-1`** (required for CloudFront), covering `muse-recipes.com` and `*.muse-recipes.com`, DNS-validated. Cost $0. Renewal automatic.
CloudFront (one distribution): origins — (1) S3 website bucket via Origin Access Control (OAC), (2) API Gateway HTTP API, (3) Lambda Function URL (MCP), (4) S3 assets bucket via OAC. Behaviours by path, in order: `/mcp` → MCP origin; `/api/*` → API Gateway (no cache, forward `Authorization` header); `/.well-known/oauth-*` → API Gateway auth metadata (no cache); `/assets/*` → assets bucket (cache 1 day, immutable filenames); `/*` → website bucket (HTML `Cache-Control: no-cache` / short TTL, hashed JS/CSS immutable, 1 year). Response Headers Policy: HSTS, `X-Content-Type-Options: nosniff`, `frame-ancestors 'none'`, restrictive CSP for the static site (tighten when the frontend is final). Price class `PriceClass_100` (US/EU only) in v1. Logging: standard CloudFront access logs to a dedicated S3 log bucket — off by default in week 1 if noise is a concern, on before any public launch post. Region: **`us-west-1`** (same as VibeSplit; Yash, Dec 7 — supersedes the v1 `us-west-2` assumption) for everything except the ACM cert (`us-east-1`) and CloudFront (global). AWS account: **the same account as VibeSplit**.

### 3.5 Database — DynamoDB (on-demand, single table)

Why DynamoDB wins: it is the only option that keeps the whole stack VPC-free and therefore keeps the bill at ~$5/mo. (RDS Postgres `db.t4g.micro` ~$13 + storage would need a VPC, and a VPC Lambda that also reaches S3/Google needs a NAT Gateway ~$32/mo or VPC endpoints — that one networking choice triples the bill. Aurora Serverless v2 ~$43/mo minimum — overkill. SQLite on disk — no durability story, reject.) The cost of DynamoDB is paid in application code (denormalized counters, no ad-hoc SQL) rather than dollars — the right trade for a free v1.

Table: `muse-recipes-prod`, on-demand billing, point-in-time recovery (PITR) ON, deletion protection ON. Partition key `PK`, sort key `SK`, plus GSIs. Item model — see §2.5 for the entity mapping (users, templates, template_versions, ratings, installs, review_queue_items). GSIs: GSI1 (browse) PK `STATUS#published`, SK `category#createdAt` — list published templates by category, newest first (draft/in-review never in this index); GSI2 (my templates) PK `OWNER#<sub>`, SK `updatedAt`; GSI3 (review queue) PK `REVIEW#pending`, SK `submittedAt`. Ratings: no aggregate query in DynamoDB — on each rating write, a Lambda transactionally updates `ratingAvg`/`ratingCount`/`ratingSum` on the template `METADATA` item (compute avg on read). One rating per user enforced by the `RATING#` key; updating adjusts the sum by the delta.

Search (honest limitation): DynamoDB has no full-text search. V1 approach, valid up to ~1–2k templates: `list_templates` returns published items from GSI1 (paginated, ≤100/page) and the API Lambda filters by title/category substring in memory; category browse is exact. This is cheap and fast at v1 scale and must be replaced, not scaled: **v2 search is OpenSearch Serverless or a Postgres read replica** once templates exceed ~2k or search becomes a top request. Do not bolt on OpenSearch in v1 (~$50+/mo minimum).
Versioning: `currentVersion` on the template item is the only mutable pointer. A new version is a new `VERSION#` item; publishing flips `currentVersion`. Users who installed a template store `templateSlug + installedVersion`; client/MCP compares against `currentVersion` to offer an update. Never mutate a published version item in place — append a new version.

### 3.6 Auth — Google identity, our own sessions (Dec 9)

**Decision (Yash, Dec 9): drop the managed user directory and its per-user fee.** A free marketplace must not inherit a $0.015/MAU charge beyond a free allowance. `auth/` implements the Google OAuth 2.0 authorization-code flow with S256 PKCE, random state and nonce. The callback is `https://muse-recipes.com/api/auth/google/callback`; Google scopes are only `openid email profile`. The token response comes directly from Google's fixed HTTPS endpoint (redirects refused), with issuer, client audience, nonce, expiry and verified email checked. TLS authenticates this direct response as permitted by [OpenID Connect Core §3.1.3.7](https://openid.net/specs/openid-connect-core-1_0.html#IDTokenValidation); no browser-supplied Google token is accepted. Google tokens are discarded after the exchange.

Users live at `USER#<google-sub>` / `PROFILE`: `sub`, `email`, `name`, optional `picture`, `role`, `createdAt`, `lastSeenAt`, optional `deletedAt`. Google sub is the stable ID; changing email never links accounts. Repeat sign-in refreshes profile fields without changing role. New accounts are `user`. Reviewer/admin promotion is an explicit operator edit of the profile role, never a client or Google claim. Admin includes reviewer privileges.

We issue HS256 access JWTs for 1 hour, signed with at least 32 cryptographically random bytes encoded as base64 in an SSM Standard SecureString under the AWS-managed `aws/ssm` key. The Google client secret is a second SecureString. Choose SSM over a dedicated KMS signing key: no customer-managed key monthly fee and no remote signing operation per JWT; these tokens are only verified inside our own trusted Lambdas. Secrets are fetched at runtime, cached for 5 minutes and never placed in Lambda environment values, templates, logs or git. Replacing the signing key invalidates existing JWTs and pending sign-ins once all caches expire (allow 5 minutes); there is no overlapping-key rotation in v1. Refresh tokens can obtain tokens under the replacement key unless their session is revoked, so key compromise also requires revoking affected sessions.

Web sessions use Secure HttpOnly host-only cookies: access `__Host-mr_at` at `/`, SameSite=Lax; refresh `__Secure-mr_rt` at `/api/auth`, SameSite=Strict. The sign-in transaction is a signed, expiring Lax cookie; pending MCP consent is a signed Strict cookie limited to `/api/auth/consent`. Cookie mutations require exact same-origin `Origin`, and consent also requires its CSRF token. Tokens never enter localStorage. Bearer tokens authorize API/MCP requests; an invalid Authorization header never falls back to cookies.

DynamoDB stores session records at `USER#<sub>` / `SESSION#<id>` with SHA-256 hashes of the current refresh token and its stable session proof; neither secret is stored in plaintext. Rotation uses a conditional update so concurrent reuse revokes the session. Revocation records survive until TTL cleanup, and expiry is checked in code because TTL deletion is asynchronous. Authorization codes are hashed at `AUTHCODE#<hash>` / `AUTHCODE`, expire in 2 minutes and can be redeemed once, bound to client, redirect, PKCE and resource. OAuth clients are at `OAUTHCLIENT#<id>` / `CLIENT`. No auth query, scan, index or separate table is needed.

`auth/src/guard.ts` verifies signature, token type, issuer, audience, expiry and role shape; `middleware.ts` enforces API cookie/Bearer policy and MCP tool scopes. Reviewer/admin checks read current user/session state; API/MCP roles have only `GetItem` and access to the signing parameter. The auth Lambda has item read/write access and the two parameters. API/MCP marketplace routes still return the M2 placeholder response until M3/M5 integrate the middleware into their handlers. `/connect.html` is the minimal consent/error surface; Google handles credentials. Auth tests use mocked Google and an in-memory DynamoDB API. Nothing has been deployed or verified live.

### 3.7 Storage — template files + screenshots (S3)

Buckets (two, both private, Block Public Access ON, versioning ON, default SSE-S3 encryption): (1) `muse-recipes-site-prod` — static frontend build output, deployed by CI (`aws s3 sync` + CloudFront invalidation), not user content; (2) `muse-recipes-assets-prod` — all user content. Layout: `templates/<slug>/v<n>/spec.json` (canonical spec if > DynamoDB item limits), `templates/<slug>/v<n>/skill.zip` (optional skill bundle, max 5 MB), `templates/<slug>/v<n>/prompt.md` (master prompt file, also stored in DynamoDB), `screenshots/<slug>/v<n>/<uuid>.webp` (originals, max 5 MB each, max 12 per version — see §1.8), `screenshots/<slug>/v<n>/thumbs/<uuid>-800.webp`, `drafts/<user-sub>/<upload-id>/<filename>` (pre-publish staging, presigned PUT only).
Public vs signed: published screenshots/template files are public **through CloudFront OAC only** (bucket stays private; CloudFront is the only reader), URLs `/assets/...`, cacheable, no signing cost. Drafts / in-review assets: **signed CloudFront URLs** (or S3 presigned GET, 15-min expiry) issued by the API Lambda only to the owner or a reviewer. Never make the bucket public, never use public ACLs. Uploads: browser uploads **directly to S3** via a presigned PUT URL from `POST /api/uploads/presign` (Lambda validates signed-in user, owns the template, content-type allowlist `image/jpeg, image/png, image/webp, application/zip`, size cap enforced by presigned URL conditions). The API server never proxies file bytes.
Size limits (v1): screenshot ≤5 MB each (note: §1.2 bundle limit is ≤2 MB per screenshot inside a `.mrec` — the stricter 2 MB applies to bundles; the 5 MB S3 limit is the platform upload ceiling for originals before thumbnailing; reconcile at build time and enforce the 2 MB bundle limit in validation), ≤12 per template version; skill bundle ≤5 MB; prompt/spec ≤200 KB; total per template version ≤35 MB. Enforce in the presign Lambda and re-check content-length on S3 event.
Image handling: on `s3:ObjectCreated` in `screenshots/`, a thumbnail Lambda (Sharp, ARM64, 512 MB) writes `thumbs/<uuid>-800.webp` (800 px WebP) and `thumbs/<uuid>-400.webp`. Frontend serves thumbnails in lists, originals on the detail page. CloudFront caches both for 1 day (immutable filenames — new upload = new UUID, no invalidation problem). No on-the-fly resizing service in v1.
Lifecycle: S3 Intelligent-Tiering off in v1; lifecycle rule deleting `drafts/` objects older than 30 days (abandoned uploads), and `screenshots/` originals to Standard-IA after 90 days if storage grows. Versioning protects against accidental overwrite; lifecycle rule expiring noncurrent versions after 30 days.

### 3.8 MCP server hosting

Runtime: one Lambda function (`mcp`), Node.js 22, ARM64, 512 MB, 30 s timeout, reserved concurrency 10 (caps cost and blast radius; raise if throttled). Transport: **Streamable HTTP only**. `POST https://muse-recipes.com/mcp` with `Content-Type: application/json`, `Accept: application/json, text/event-stream`. Optional `GET /mcp` for server-initiated messages is a short-lived stream that closes after pending notifications — no connection held open beyond the request. No WebSocket, no legacy SSE endpoint in v1.
Fronting: Lambda Function URL (not API Gateway) so Lambda response streaming works and there is no 30 s API Gateway ceiling on the MCP path; CloudFront sits in front for TLS, caching headers (`Cache-Control: no-store` on `/mcp`), and the single-domain story. CloudFront origin timeout 60 s is the hard ceiling — fine in v1 (§3.3).
Auth: read tools public but throttled (60 req/min per IP, tracked in DynamoDB with TTL); write tools (`use_template`, `upload_template`, `update_template`, `rate_template`) require our JWT in the `Authorization: Bearer` header, verified locally with the SSM signing key, same as the REST API. **IAM note:** the MCP Lambda role needs DynamoDB write access for the write tools (scoped to the one table + GSIs) — the earlier "read-only MCP Lambda" suggestion is superseded by §2.2.
Statelessness: no in-memory session state; every request carries its own auth and reads DynamoDB. `Mcp-Session-Id` header: accept and ignore in v1 (stateless mode); document that sessions are not resumable.
Tools (v1): `list_templates`, `search_templates`, `get_template`, `get_prompt` — each one DynamoDB read or one GSI query, target p95 <500 ms — plus the authenticated tools in §2.2. Logging: structured JSON per request (tool name, slug, latency, user-sub if authed, error code). No prompt content in logs. CloudWatch Logs, 30-day retention.
Scaling: Lambda scales per request automatically. If MCP traffic ever needs >60 s responses, persistent connections, or background jobs, move this exact handler into a Fargate service behind an ALB at `api.muse-recipes.com` — no protocol change for clients except the host.

### 3.9 CI/CD — GitHub Actions

IaC: AWS CDK (TypeScript) in `infra/`, all resources defined in code. The product is one stack (`MuseRecipesProd`, `us-west-1`); two small `us-east-1` stacks hold what AWS only accepts there — the certificate (`MuseRecipesProdCert`) and what watches CloudFront and cost (`MuseRecipesProdGlobal`). See §6, M2. No console-created resources except the initial CDK bootstrap, the existing Route 53 zone and the two deploy-time SSM SecureStrings.
GitHub Actions (OIDC to AWS — no long-lived access keys stored in GitHub): `ci.yml` (on every PR): lint, typecheck, unit tests, `cdk synth`, frontend build. No deploy. `deploy.yml` (on push to `main`): test → `cdk deploy` (infra changes) → build frontend → `aws s3 sync` to the site bucket → CloudFront invalidation (`/*` only for HTML; hashed assets don't need it) → deploy Lambda code (via CDK asset or `aws lambda update-function-code`) → smoke test (GET `/`, GET `/api/templates`, POST `/mcp` `initialize`). Rollback: redeploy the previous Git commit (Lambda versions + S3 sync of the previous build artifact kept in CI). DynamoDB has no rollback — schema changes are additive only in v1 (never rename/delete attributes in a deploy).
**Preview environments: NO in v1.** One prod environment. Content staging is handled by template `draft`/`in_review` status in DynamoDB, not by infra. Revisit when there are external contributors breaking the site.
Secrets in CI: only the AWS account ID + OIDC role ARN in GitHub variables. No AWS keys, no Google OAuth secret (that lives in SSM), no DB password (there is none).

### 3.10 Observability, security, cost

Observability (minimum viable): logs — all Lambdas log structured JSON to CloudWatch Logs, 30-day retention (set explicitly — the default is "never expire" and that is how log bills grow). Log level `INFO` in prod; `ERROR` includes a correlation ID passed from CloudFront / a generated `requestId` returned to the client so a user can quote it. Metrics (CloudWatch, built-in): Lambda invocations/errors/duration/throttles, API Gateway 4xx/5xx + latency, CloudFront 5xx rate + cache hit rate, DynamoDB throttled requests + consumed capacity, auth sign-in failure log events (application events, not a built-in metric), S3 4xx on the assets bucket. Alarms (5 — SNS email to Yash; no pager in v1): (1) API 5xx >5 errors in 5 min (or >1% of requests); (2) MCP errors: any `ERROR` log from the MCP Lambda in 5 min, or p95 latency >5 s over 15 min; (3) Lambda throttles: any throttled invocation; (4) DynamoDB throttles: any throttled request on the table or a GSI; (5) CloudFront 5xx rate >1% over 15 min. Cost guardrail: AWS Budgets — alert at $10 and $20 actual monthly spend, plus an anomaly alert. Error tracking: no Sentry in v1 — CloudWatch + the 5 alarms are enough at this volume; add Sentry (free tier) in v2 if frontend JS errors become the dominant debugging cost.

Security: WAF **no** in v1 ($5/mo + $1/rule/mo, low value at <10k views/mo). Mitigations that matter more are already in place: CloudFront, API Gateway throttling (per-route throttle 100 req/s, burst 200, plus a 1,000 req/day per-IP usage plan on `/api/*` if abuse appears), our JWTs and scope/role checks on writes, presigned-URL size/type checks, input validation in every handler. Add WAF (managed `AWSManagedRulesCommonRuleSet` + rate-based rule) in v2 if scraping/abuse shows up — CloudFront accepts it with no re-architecture. Secrets: **SSM Parameter Store (SecureString, free tier)** for anything the app needs. Do **not** use Secrets Manager in v1. The Google client secret and signing key live in two SSM Standard SecureStrings, provisioned by the operator before sign-in is tested. Their names alone are in code. No database password exists (DynamoDB uses IAM). No secrets in git, ever — CI uses OIDC. IAM (least privilege): API Lambda role — `dynamodb:GetItem/Query/Scan/PutItem/UpdateItem/DeleteItem` scoped to the one table + GSIs, `s3:GetObject/PutObject` scoped to `assets-bucket/drafts/*` and `published/*`, `logs:CreateLogStream/PutLogEvents`, SSM read access to the signing parameter only (JWT verification is local); MCP Lambda role — DynamoDB read + write scoped to the one table (write tools in §2.2), `logs:*` as above; Thumbnail Lambda role — `s3:GetObject` on `screenshots/*`, `s3:PutObject` on `screenshots/*/thumbs/*`; GitHub Actions deploy role (OIDC) — `cloudformation:*` scoped to the CDK stack, `s3:*` on the two buckets, `cloudfront:CreateInvalidation`, `lambda:UpdateFunctionCode`, no `iam:*` except what CDK needs at bootstrap, no `*` resources; human admin — one IAM user/role with MFA, break-glass only, day-to-day changes go through CI. Backups: DynamoDB PITR (35-day restore window) + weekly on-demand backup retained 30 days (AWS Backup); S3 versioning on both buckets; no cross-region backup in v1. Upload safety: content-type allowlist + size caps; never execute uploaded content; serve user files only through CloudFront with `Content-Disposition: attachment` for zips; virus scanning (ClamAV Lambda) deferred to v2 — at v1 volume, reviewer eyeballs every publish anyway, and that is the real control. TLS 1.2+ only, HSTS via CloudFront Response Headers Policy, no mixed content, cookies (if any) `Secure; HttpOnly; SameSite=Lax`.

Cost estimate (v1, low traffic; estimates, not quotes — verify against the AWS Pricing Calculator before committing): Route 53 hosted zone $0.50/mo; ACM $0; CloudFront $0–1 (yr 1) / $1–3 after free tier; S3 site $0.10 / $0.10–0.30; S3 assets $0.10–0.50 / $0.50–2; Lambda $0 / $0–0.50; API Gateway $0–0.20 / $0.20–0.50; DynamoDB $0–1 / $1–3; auth ~$0 marginal (request/storage costs within the existing services); SSM Standard $0 at standard throughput; CloudWatch Logs/Alarms $0.50–1 / $1–2; SNS $0; AWS Budgets $0. **Total ~$2–6/mo in year 1, ~$5–12/mo after free tier at the same traffic.** What scales the bill (in order): CloudFront egress if a template goes viral (1 TB free, then $0.085/GB — 100 GB extra is ~$8.50); DynamoDB on-demand writes if ratings/uploads spike; S3 storage if screenshots accumulate (5 MB × 6 × 1,000 templates ≈ 30 GB ≈ $0.70/mo — storage is never the problem, egress is). What does not scale the bill: registered users as a licensing metric (no MAU fee; active sessions still consume compute/storage), template count (DynamoDB storage is pennies), Lambda invocations at this volume. Scale-out triggers: MCP tools >60 s or needing persistent connections → Fargate + ALB (~$30–45/mo); search unusable past ~2k templates → OpenSearch Serverless (~$50+/mo) or Postgres; abuse → WAF (~$5–10/mo). None is a rewrite: frontend, DynamoDB table, and Lambda handlers stay; only the compute/search fronting changes.

Auth cost delta (Dec 9, low traffic estimate):

| Component | Incremental cost |
| --- | --- |
| Google identity + our JWT issuance | No per-user platform fee; Lambda/API request costs remain |
| Two SSM Standard parameters, standard throughput | $0 parameter storage/API charge |
| AWS-managed `aws/ssm` key | No monthly key charge; decrypt requests follow KMS pricing/free allowance |
| Users, sessions, clients and codes in existing DynamoDB | Usage-based reads/writes/storage, ~$0 marginal at this small scale |
| Auth Lambda and 30-day logs | Usage-based within the existing compute/log estimate |

SSM was chosen to keep auth near $0 marginal at v1 traffic, not to promise zero cost at arbitrary volume. Parameters are cached for 5 minutes; the AWS account is shared, so free allowances may already be used. Sources: [SSM pricing](https://aws.amazon.com/systems-manager/pricing/), [KMS pricing](https://aws.amazon.com/kms/pricing/).

Setup order (Dec 9, code only until a deploy is authorized): (1) obtain the deploy decision and confirm the AWS account/guardrails; (2) supply hosted zone ID and alert email; (3) create a Google Web application OAuth client in the chosen Google project, with callback `https://muse-recipes.com/api/auth/google/callback` and scopes `openid email profile`; (4) securely provision Standard SecureStrings `/muse-recipes/prod/auth/google-client-secret` and `/muse-recipes/prod/auth/signing-key` in `us-west-1` under `aws/ssm` (signing key: 32 or more random bytes, base64 encoded); (5) check bootstrap in both regions, concurrency quota, bucket names and DNS conflicts; (6) run CI and synth, then deploy the certificate, main and global stacks with the hosted zone/client ID parameters and alert-email context; (7) deploy the static shell and consent page, confirm SNS emails and activate the cost tag; (8) verify Google sign-in, web refresh/logout, and the MCP OAuth consent/token/revocation flow with a test client; assign reviewer/admin roles explicitly in the user table if needed; (9) implement and verify M3–M6 product handlers, uploads and review UI; (10) add M7 OIDC deploy automation and smoke tests only after the manual deployment is proven. README contains the exact deployment inputs. No AWS/Google credentials or resources were changed for M2B.
Deferred to v2 (explicitly not v1): WAF; preview environments; OpenSearch/real full-text search; Fargate/ALB for MCP; multi-region; Sentry; virus scanning on uploads; custom credential UI (use Google sign-in); `.xyz` redirect; email notifications (SES) for review decisions.

---

## 4. Repo layout (for Claude Code)

```
muse-recipes/
├── DESIGN.md                    # this file — the build brief; update it when a decision changes
├── README.md                    # how to run locally, deploy, and contribute (Claude: write this in M0)
├── infra/                       # AWS CDK (TypeScript), one stack MuseRecipesProd
│   ├── lib/                     # CloudFront, S3 buckets, DynamoDB, Google auth, Lambdas, alarms
│   └── test/                    # CDK snapshot / assertion tests
├── web/                         # Static frontend (Next.js static export OR Vite + prerender)
│   ├── src/pages/               # /, /start, /browse, /recipe/[slug], /creator/[handle], /upload, /account
│   └── src/components/          # TemplateCard, PromptCard (copy button), RatingStars, SlotTable
├── api/                         # REST API Lambdas (Node.js 22, ARM64, TypeScript)
│   ├── src/handlers/            # templates, versions, ratings, review-queue, users, uploads/presign
│   └── src/lib/                 # dynamo client, auth (our JWT + scope/role verification), validation, rating math
├── mcp/                         # MCP server Lambda (Streamable HTTP, MCP 2025-06-18)
│   └── src/                     # tools: list/get/use/check/upload/update/rate/my_templates/my_installs/whoami
├── template-spec/               # The format itself — the source of truth for §1
│   ├── schema/template-1.0.json # JSON Schema for manifest.json (published at /schema/template-1.0.json)
│   ├── schema/lint-rules.md     # L01–L15 as executable checks
│   ├── cli/                     # `muse-recipe build` + `muse-recipe validate` (Node CLI)
│   └── skill/                   # "Publish a Muse Recipe" skill (Recipe #0) — creator + user modes
├── templates/                   # Shipped templates, one dir per template (each a .mrec source tree)
│   └── apartment-gym-workout/   # Recipe #1, rewritten in the §1 format (M1)
└── .github/workflows/           # ci.yml (PR: lint/typecheck/test/cdk synth/build), deploy.yml (main → deploy)
```

Conventions Claude must follow: TypeScript everywhere (CDK, Lambdas, frontend, CLI). No console-created AWS resources except CDK bootstrap, the pre-existing Route 53 zone, and the two deploy-time SSM SecureStrings. Schema changes are additive only in v1 (never rename/delete a DynamoDB attribute in a deploy). No secrets in git — CI uses OIDC. Every handler validates input, logs structured JSON (no prompt content in logs), and returns a correlation ID. Every public page is server-rendered/static HTML with `og:` tags (SEO is the growth loop).

**Web design (Yash, Dec 7): the web piece must look very aesthetic and minimal.** Clean, uncluttered, lots of whitespace, restrained typography and colour, no noisy cards or cluttered marketplace chrome. The template and its screenshots should be the hero, not the UI around them.

---

## 5. Implementation plan for Claude Code (milestones + acceptance criteria)

Work in milestone order. Do not start a later milestone until the previous one's acceptance criteria pass. Update DESIGN.md when a decision in it changes during implementation — the doc is the brief, not a frozen spec.

### M0 — Repo + guardrails
Tasks: GitHub org and repo — **done: `musetown/muse-recipes`** (Yash, Dec 7), laid out per §4; README with local run + deploy instructions; CDK skeleton (empty stack, synth passes); GitHub Actions `ci.yml` (lint, typecheck, unit tests, `cdk synth`, frontend build on PR); AWS Budgets $10/$20 alerts (defined in CDK in M0, created by the first deploy in M2 — see §6). Account/region/domain are decided: VibeSplit AWS account, `us-west-1`, `muse-recipes.com` in Route 53 in that account. Claude builds, Codex audits/reviews (VibeSplit conductor setup).
Acceptance: `npm run ci` passes on a clean checkout; `cdk synth` succeeds; no AWS resources created yet except bootstrap.

### M1 — Template format + Recipe #1 rewrite (the launch gate)
Tasks: implement `template-spec/schema/template-1.0.json`, the `muse-recipe build` + `validate` CLI (L01–L15, generation check, privacy scan, SHA-256 integrity), the embedded skill (`template-spec/skill/` — carrying the full generic templating instructions per §1.7, so any user's Muse can turn any Space into a template), and rewrite Recipe #1 as `templates/apartment-gym-workout/` in the §1 format — **4 slots everywhere** (§1.10; the live page was already fixed to 4 on Dec 7), capture 6 real screenshots from the live Apartment Gym Workout space (no CSS mock, no placeholders), record the Strength C ambiguity as `user_choice_at_install` (a `STRENGTH_C_DURATION_MIN` slot is the author's choice, not a format requirement — see §1.10).
Acceptance: `muse-recipe validate` passes on Recipe #1; **fresh-paste test passes** — paste the generated `prompt.txt` into a fresh Muse (new Space, no prior context), build, and score ≥80 (B) on the §1.9 fidelity checklist with no critical item failed; screenshots in the bundle match the built Space's views. This test has never been run — it is a launch gate, not a formality.

### M2 — Infra + auth (no product yet)
Tasks: CDK stack per §3 (Route 53 records, ACM in `us-east-1`, CloudFront + 5 behaviours, 2 S3 buckets, DynamoDB single table with GSIs, Google auth Lambda + our JWT sessions + table roles, 5 alarms + SNS, log retention 30 days); deploy the static-site shell (placeholder home page) behind CloudFront.
Acceptance: `https://muse-recipes.com` loads over HTTPS, `www` 301s to apex; Google sign-in and our session flow work end to end for a test user; `cdk diff` on a clean tree is empty.

### M2B — Google auth owned by Muse Recipes (Dec 9, code only)
Tasks: replace the managed directory with `auth/`, Google code + PKCE sign-in, DynamoDB users/roles/hashed rotating refresh sessions, our JWTs, OAuth metadata/authorize/token/revoke/dynamic registration for MCP, consent UI and shared API/MCP guards. Preserve all other M2 infrastructure.
Acceptance for code merge: `npm run ci` passes (auth tests, infra tests, synth, build); synthesized templates contain no managed identity-provider resources/domains; secrets/personal data are absent from git; the PR says **not deployed**, describes expected resources/cost and lists Google client, signing key, alert email, hosted zone and AWS deploy credentials still needed. Live Google sign-in is an explicit post-deploy check, not an M2B claim.

### M3 — API + MCP (read path)
Tasks: API Lambdas for `list_templates` / `get_template` (public, throttled), MCP Lambda with `list_templates`, `get_template`, `whoami`, `check_for_updates` (Streamable HTTP, MCP 2025-06-18, §2.2); DynamoDB seed with Recipe #1 (published version 1.0.1); `/schema/template-1.0.json` served publicly.
Acceptance: `GET /api/templates` returns Recipe #1; `POST /mcp` `initialize` + `list_templates` + `get_template` succeed from an MCP client; unauthenticated write tools return 401; p95 for read tools <500 ms at test volume.

### M4 — Website: browse, detail, /start
Tasks: `/`, `/browse` (grid, filters, sort, search per §2.5), `/recipe/[slug]` (hero, copyable master prompt with Copy button, numbered spec, Make It Yours slots, verification checklist, rating summary, changelog, creator card, Report link), `/start` (page + exact onboarding prompt in §2.1, Copy button), `/status` (health page for the /start troubleshooting link).
Acceptance: every page renders server-side/static HTML with `og:` tags; Copy button copies the exact `prompt.txt` bytes; /start prompt matches §2.1 verbatim; Lighthouse-style check: no console errors, no mobile horizontal overflow.

### M5 — Accounts, upload, review
Tasks: wire the M2B JWT middleware into product writes; `upload_template` / `update_template` via MCP and web upload (`/upload`); validation pipeline (§2.4, same rules as the CLI); review queue UI for reviewers (approve / request changes with line-level comments / reject with reason code, logged); creator `my_templates` view; account page (export JSON, deletion with the 30-day grace + re-attribution rule in §2.3).
Acceptance: end-to-end smoke test — sign in with Google → create draft → submit → reviewer approves → published page live + MCP `get_template` returns it; a validation-failing upload (e.g. slot-count drift) is rejected with the offending field named and never enters the review queue; a rejected template returns to draft with comments.

### M6 — Ratings, installs, updates
Tasks: `rate_template` (one per user per template, 24-hour account-age gate, creator cannot rate own, Bayesian aggregate, ≥3 to display), `use_template` + install records, `check_for_updates` + `my_installs`, auto-apply for all version bumps + rollback + pinning (§1.4), daily update check in the Skill + manual on-demand check (§2.5), download/use counters + creator display (§2.5), creator profiles (`/creator/[handle]`).
Acceptance: rating flow works end to end (rate → aggregate recomputes → display updates; change a rating → aggregate updates by the delta); an update of any class auto-applies without touching slot values or user data, with a migration summary shown for major bumps; the user can stay pinned on the old version; rollback restores the previous version's content with slot values intact; downloads and uses are counted separately and visible to the contributor.

### M7 — Launch hardening
Tasks: thumbnail Lambda + presigned upload flow (§3.7) end to end; the 5 CloudWatch alarms + SNS email verified (trigger each in staging if possible, otherwise verify configuration); `deploy.yml` on push to `main` with smoke test; `takedown@muse-recipes.com` published; `/status` live; final fresh-paste test on Recipe #1 (M1 criteria, re-run).
Acceptance: the M2–M6 smoke test (sign in → draft → review → approve → publish → install via MCP → rate → update → rollback) passes on prod; no secrets in git (scan); no console-created resources outside bootstrap/Route 53/deploy-time SSM secrets; cost after one week of low traffic is within the §3.10 estimate range.

---

## 6. Reconciliation notes (where the three design tracks disagreed — decided here)

- **Database:** platform draft sketched Postgres; infra chose DynamoDB single-table. **Decided: DynamoDB** (§3.5). The §2.5 entity list is implemented as DynamoDB items/GSIs, not Postgres tables. Rationale: VPC-free, ~$5/mo, no NAT Gateway.
- **MCP write tools:** infra draft suggested read-only MCP in v1; platform draft specified authenticated upload/update/rate tools. **Decided: MCP includes the authenticated write tools** (§2.2). The MCP Lambda IAM role must allow scoped DynamoDB writes; the "read-only MCP Lambda" note is superseded.
- **Screenshot count:** platform draft said max 6; template spec requires 6–12. **Decided: 6–12** (§1.8). Upload endpoints must accept up to 12.
- **Template upload payload:** platform draft described a JSON upload (≤2 MB); template spec defines the `.mrec` ZIP bundle (≤25 MB). **Decided: `.mrec` is canonical.** MCP `upload_template` accepts a `.mrec` (base64) or an extracted manifest + assets; web upload accepts a `.mrec` file. The JSON schema in `template-spec/` is the manifest schema, not the upload format.
- **Screenshot size:** bundle limit is ≤2 MB per screenshot (§1.2); S3 originals ceiling is 5 MB (§3.7). **Decided: the 2 MB bundle limit governs validation;** the 5 MB S3 ceiling is the platform upload ceiling for originals before thumbnailing. Reconcile at build time and enforce 2 MB in `muse-recipe validate`.
- **Categories:** template spec lists 10 manifest slugs; platform lists 10 display categories including "Work". **Decided: manifest slugs are the 10 in §1.3;** "Work" maps to `productivity` in v1 — do not add an 11th manifest category.
- **Template model (v2, Yash Dec 7):** v1 read as if a template were a fixed copy with a fixed slot count (Recipe #1's slots, the 5-slot proposal in §1.10). **Decided: a template is a scaffold + build instructions + design language/UI; slots are per-template, decided by author and installing user; install is an interview.** §1.10's 5th slot is undecided, not a format rule; Recipe #1 stays at 4 slots.
- **Auto-updates (v2, Yash Dec 7):** v1 auto-applied patch/minor only, major opt-in. **Decided: all bumps auto-apply**, with pinning + rollback as the safety net and a migration summary after a major applies. The one exception is an update that would touch user data — Muse asks first.
- **Update checks (v2, Yash Dec 7):** v1 checked only on open/mention, weekly at most. **Decided: the Skill checks daily**, plus manual on-demand check when the user asks.
- **Review (v2, Yash Dec 7):** v1 assumed 1–3 reviewers with a 3-business-day SLA. **Decided: Yash alone, immediately on submission**, no SLA; automate only if submissions flood. Creators see status + feedback via `my_templates` / account page.
- **Region + account (v2, Yash Dec 7):** v1 assumed `us-west-2` in an undecided account. **Decided: same AWS account as VibeSplit, `us-west-1`.**
- **Analytics (v2, Yash Dec 7):** v1 deferred creator analytics beyond install count + rating. **Decided: downloads and uses are tracked separately and shown to contributors in v1** (§2.5). A full analytics dashboard stays deferred.
- **Budget alerts (M0, Dec 7):** §3.10 asks for alerts at $10 and $20 actual monthly spend. The AWS account is shared with VibeSplit, so an account-wide budget would measure VibeSplit's spend too. **Decided in M0: the budget is CDK code (`infra/lib/budget-alerts.ts`) filtered to the cost allocation tag `project=muse-recipes`, which the stack puts on everything it creates.** It joins the stack only when an alert email is passed as CDK context (`-c alertEmail=…`, never committed), so the M0 stack stays empty. **Deferred to M2:** the first `cdk deploy` creates it, and the `project` tag must then be activated as a cost allocation tag in Billing (it can only be activated once a tagged resource exists) — until then the budget reads $0. Cost that cannot carry the tag (the pre-existing Route 53 zone, about $0.50/mo) is not counted. The §3.10 anomaly alert is also M2.

- **Spec shape (M1, Dec 8):** §1.6 sketched `spec` around Recipe #1 (`program`, `sessions`, `library` with sets/reps/tempo), and L04/L05 were worded for a workout library. That contradicts the key template principle — rules generic enough for every kind of Space. **Decided in M1: `spec` is generic** — `views`, `collections` (each declares its own fields; a `refs` field points at another collection), `behaviour`, `persistence`, `checklist`. L04 is "every item has every required field of its collection"; L05 is "every reference resolves, and every item of a non-standalone collection is referenced". The CLI's rule tests run on a budget tracker, not on Recipe #1.
- **Ambiguity without a slot (M1, Dec 8):** §1.3 said a `user_choice_at_install` ambiguity comes "with a `slot`"; §1.10 says Recipe #1 keeps the Strength C ambiguity as `user_choice_at_install` and stays at 4 slots. **Decided in M1: `slot` is optional.** Without one, the ambiguity carries a `prompt_question`; the generated prompt lists it under OPEN CHOICES, the installing Muse asks it in the same interview table, and the answer is stored in the install record under `choices`, keyed by ambiguity id. It is not a slot and does not change the slot count.
- **Verification checklist (M1, Dec 8):** §1.9's six checks are the six *categories* of `spec.checklist` (`builds`, `starts_empty`, `structure`, `content`, `behaviour`, `visual`); a template writes its own checks, at least one per category. Critical = `builds`, `starts_empty`, `content`, `behaviour` (§1.9 items 1, 2, 4, 5).
- **Draft vs fail (M1, Dec 8):** `muse-recipe validate` has three results. A bundle with no recorded fresh-paste test, a score under 80, or a failed critical check is a **draft**: valid, exit 0, cannot publish (`--publish` makes it exit 1). Everything else in L01–L15 is an error. An asset declared in the manifest with no file has `sha256: null`; `build` records the hash when the file arrives, and a missing screenshot is reported as the screenshot blocker.
- **M1 scope (Dec 8):** the CLI builds and validates a template's source tree (the bundle's contents). Packing to and reading from a `.mrec` ZIP is not built; it arrives with upload in M5. **Still open from M1's acceptance criteria:** the 6 real screenshots for Recipe #1, and the fresh-paste test. Note for the screenshots: the live Apartment Gym Workout space is not in a clean state — its Home shows a fixed podcast pick and its session list carries a dated card — so screenshots taken from it as it stands would fail §1.8's privacy rules. They need a clean copy.

- **Stacks (M2, Dec 8):** §3.9 said one stack. CloudFront takes its certificate from `us-east-1` only, reports its metrics there only, and an alarm can only watch metrics and notify a topic in its own region. **Decided in M2: three stacks** — `MuseRecipesProdCert` (`us-east-1`: the certificate), `MuseRecipesProd` (`us-west-1`: everything else, including the distribution and DNS records), `MuseRecipesProdGlobal` (`us-east-1`: the CloudFront 5xx alarm with its own SNS topic, and the cost anomaly monitor). Three, not two, because the certificate must exist before the distribution and the alarm needs the distribution's ID. Values cross regions as `Fn::GetStackOutput` (CDK's weak cross-stack references, already the setting in `cdk.json`), so `cdk deploy --all` needs nothing copied by hand and adds no custom-resource Lambdas.
- **Alarms (M2, Dec 8):** §3.10 lists 5 alarms. No. 2 has two triggers with different windows (any ERROR log line in 5 min; p95 > 5 s over 15 min), which one CloudWatch alarm cannot express. **Decided in M2: the five conditions are six CloudWatch alarms** — 2a and 2b separately, both emailing. No. 1 uses the count form (> 5 errors in 5 min), not the percentage. No. 3 sums the throttles of our own functions; the account-wide Lambda metric would count VibeSplit's.
- **Assets layout (M2, Dec 8):** §3.7 lays published files out under `templates/` and `screenshots/`, while §3.2 and §3.10 speak of a `published/` prefix, and neither says how `/assets/*` maps to keys. **Decided in M2: published objects live under the key prefix `assets/`, so the URL path is the key** (`/assets/screenshots/<slug>/v<n>/<uuid>.webp` is that object), and the bucket policy lets CloudFront read `assets/*` only. `drafts/` and anything else in the bucket cannot be reached through the distribution, whatever the URL. "Publish" in M5/M7 means copying from `drafts/` to `assets/`.
- **Site build directory (M2, Dec 8):** Vite's default folder for hashed CSS/JS is `assets/`, which CloudFront routes to the assets bucket. **Decided in M2: the site's hashed files are built into `static/`** and get the 1-year immutable cache header; everything else is `no-cache`.
- **Placeholders (M2, Dec 8):** the four behaviours and the alarms need an HTTP API and a Function URL to point at, and both arrive in M3. **Decided in M2: `/api/*` and `/mcp` are served by placeholder Lambdas that answer 404 JSON with a request ID.** 404, not 5xx, so stray requests do not trip the alarms. M2B adds read-only auth state and signing-key access; product data writes and bucket permissions wait for M3/M5.
- **MCP Function URL (M2, Dec 8):** the Function URL is public (`AuthType: NONE`), reachable directly as well as through CloudFront. Locking it to CloudFront with an origin access control would require every POST to carry a SHA-256 of its body from the client, which MCP clients do not send. Accepted for v1, like the public `execute-api` endpoint behind `/api/*`. It is `BUFFERED` in M2; M3 switches it to `RESPONSE_STREAM` together with a streaming handler.
- **Auth and deploy inputs (M2B, Dec 9):** Yash chose Google as identity only and our own token/session service to avoid a per-user tax. Same-origin `/api/auth/*` and root OAuth metadata replace the old identity service. SSM Standard SecureStrings under `aws/ssm` hold the signing key and Google secret; CloudFormation takes only Google client ID and hosted zone ID. Alert email remains CDK context on every deploy. Operator secret provisioning is an explicit exception to the no-console rule because CloudFormation does not create SecureStrings. No deploy, client creation or credential changes are authorized by M2B. CI and mocked auth checks prove code behavior only.
- **Cost anomaly alert (M2, Dec 8):** it is CDK code (`infra/lib/cost-anomaly-alerts.ts`): a monitor on the `project=muse-recipes` tag and a daily email for anomalies of $5 or more. **It is left out of the stack until `muse-recipes:costAllocationTagActive` is set to `true` in `cdk.json`.** The tag can only be activated after the first deploy, and it could not be confirmed that Cost Explorer accepts a monitor on a tag that is not yet active; a rejected resource would fail the deploy that contains it.
- **Reserved concurrency (M2, Dec 8):** §3.8's reserved concurrency of 10 for the MCP Lambda is the default (`muse-recipes:mcpReservedConcurrency` in `cdk.json`). AWS refuses it unless the account keeps 100 unreserved, so an account with a low quota sets it to `null`. Check before the first deploy.
- **Not in M2 (Dec 8):** nothing is deployed, so all three M2 acceptance criteria in §5 are open. Also not built yet, each belonging to a later milestone or a later decision: `deploy.yml` and the GitHub OIDC deploy role (M7 — a workflow that deploys on push to `main` must not exist before a first deploy has been decided and proven by hand); the thumbnail Lambda, S3 events and upload CORS (M7); the weekly AWS Backup plan of §3.10; CloudFront access logs (§3.4: off until a public launch post).

---

## 7. Deferred (v2, explicitly not v1)

Payments, premium/paid templates, creator payouts, tips; written reviews/comments (table reserved, no UI/API); following creators, notifications, activity feeds; collections / "template packs"; server push / webhooks for updates; non-Google identity providers; a full creator analytics dashboard (basic download/use counts are v1, §2.5); automated review of submissions (only if submissions flood — Yash reviews alone until then); automated plagiarism detection, ML spam detection; multi-language templates (English only); WAF; preview environments; OpenSearch / real full-text search; Fargate/ALB for MCP; multi-region; Sentry; virus scanning on uploads; custom login UI; `.xyz` redirect; SES email notifications for review decisions; author-supplied `migration` block for major versions (format v1.1).
