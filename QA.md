# Ohhana launch QA — 2026-12-09/10

Branch `claude/ohhana-launch-qa`, from `main` at `b867eec`. The first live checks ran against https://muse-recipes.com on the night of Dec 9 PT, read-only apart from the one write noted under OAuth. **Final re-check on 2026-12-10 against https://ohhana.ai, `main` at `a8a79a6` (deploy 48542383824, success):** each row below shows its status as of that check.

Severity: **P0** blocks launch · **P1** fix before or right after launch · **P2** polish.

## Fixed

| # | Sev | Finding | Fix |
| - | --- | ------- | --- |
| F1 | P1 | `/mcp` 401 responses carry no `WWW-Authenticate` header. The Lambda Function URL renames it to `x-amzn-Remapped-www-authenticate` (verified live: `whoami` without a token returns 401 with only the remapped header). MCP 2025-06-18 clients find the OAuth resource metadata from that header. Clients that don't fall back to `/.well-known/oauth-protected-resource` cannot start sign-in. | **Fixed — PR #23**, deploy 48535532448. The PR #15 viewer-response function never ran on origin 401s ([AWS restriction](https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/edge-function-restrictions-all.html)); PR #23 replaced it with an MCP-only response-headers policy that adds the public OAuth metadata challenge when the origin leaves it out. Verified by the deploy smoke run from GitHub (`scripts/skill-smoke.ts` asserts the standard `WWW-Authenticate` on the `whoami` 401 contains `https://ohhana.ai/.well-known/oauth-protected-resource/mcp`): PASS in 48535532448 and again in 48540776955. This sandbox's proxy blocks POSTs to ohhana.ai, so it can't read the header directly. |
| F2 | — | Recipe #1 screenshot gate | See "Recipe #1" below: 6 screenshots captured from the real Space and added to the bundle. |

## Live audit (muse-recipes.com)

| Area | Result |
| ---- | ------ |
| Home `/`, `/browse` | 200. Empty catalog shown honestly (0 templates). Search box present. |
| Template detail `/recipe/<missing>` | **Fixed** (PR #24, deployed by PR #25, run 48540776955). Was: 404 with the API's raw JSON body. Now: the site's HTML not-found page ("Page not found.", links to home and `/start`, `noindex`), status 404, `text/html`, `no-store`. The same applies to missing `/creator/…` and `/@handle`. `/api/templates/<slug>` keeps its JSON 404 for API/MCP clients. Verified live 2026-12-10. |
| Unknown paths (`/nope`, `/a/b/missing`, `/contribute`, `/robots.txt`, `/sitemap.xml`) | **Fixed** (PR #24 plus PR #25, run 48540776955). Was: S3 `NoSuchKey` XML. Now: CloudFront tries the site bucket first and falls back to the API on a 404 (an origin group), and the API's `$default` and `/{username}` routes serve the HTML not-found page with a 404. No distribution-wide error page, so the `/api/*` JSON 404s are unchanged. Verified live 2026-12-10: `/nope`, `/a/b/missing` and `/recipe/does-not-exist` return 404 `text/html` (HEAD too); `/`, `/browse`, `/start`, `/privacy`, `/terms`, `/skill` and `/api/templates` return 200; `/api/unknown` returns 404 JSON. PR #24's first deploy (48538944865) failed and rolled back on an API Gateway route conflict (`ANY /{proxy+}` vs `ANY /{username}`); PR #25 switched to `$default`. The "contribute" vs `/upload` P2 is closed; see the copy audit. |
| `/start`, `/account`, `/upload`, `/review`, `/status` | 200 on ohhana.ai (2026-12-10). Sign-in flow not exercised end-to-end: needs a real Google account in a browser. |
| `/submissions`, `/admin`, `/privacy`, `/terms`, `/report` | **Fixed.** All 200 on ohhana.ai (2026-12-10), with the Ohhana title and footer. Signed-in behaviour not exercised (needs Google sign-in). |
| OAuth metadata | `/.well-known/oauth-authorization-server` and `/.well-known/oauth-protected-resource[/mcp]` 200 with S256 PKCE, public clients, 4 scopes. `/api/auth/login` → 302 to Google with the prod client id. `/api/auth/authorize` with an unknown client → 302 to `/connect.html?error=unknown_client` (correct). Dynamic client registration works (201). The probe registered one public test client, "QA probe" (`mrc_q8AuKFXQXX7S461ShcxiPg`, redirect `http://127.0.0.1:33418/callback`, never used). **Deleted 2026-12-10**: conditional DynamoDB delete on `OAUTHCLIENT#mrc_q8AuKFXQXX7S461ShcxiPg` / `CLIENT` in `muse-recipes-prod`, matched on entity, name and redirect URI. Verified gone: a consistent read returns no item, and live `/api/auth/authorize` with that client id now redirects to `?error=unknown_client`. |
| MCP | `initialize` OK (protocol 2025-06-18, server 0.6.0). `tools/list` returns 11 tools: `list_templates`, `get_template`, `whoami`, `check_for_updates`, `rate_template`, `my_installs`, `use_template`, `upload_template`, `update_template`, `submit_template`, `my_templates`. `list_templates` works anonymously (empty). GET → 405. Unauthenticated calls → 401 (see F1). Server name: see C8 (now `ohhana` in code and deployed). |
| `/api/account` (account page data) | 401 when signed out, as expected. (`/api/me` 404s, but nothing calls it.) |
| Ratings, upload/review end-to-end | Not exercised live: needs a signed-in Google session and a template that is published. Covered by mocked tests in `api/` and `mcp/` (CI). |

## Recipe #1 — Apartment Gym Workout

**Gate 1, screenshots — closed (re-captured 2026-12-10, start-empty states).** All 6 are in `templates/apartment-gym-workout/assets/screenshots/`. They come from the owner's real Space, the live version of `apartment-gym-workout` (v17), rendered from a **disposable copy** of its `index.html`; the source Space was never edited. Capture details:
- **Viewport:** headless Chromium at **1440×900, device scale 1**, with the Space's 480 px shell centred. This is the same frame as the platform's own preview capture. 04-player and 05-exercise-detail use **1440×1700**, so the set rows, rest timer, setup steps and key cue fit. Fresh-build evidence must use the same viewports.
- Light mode, reduced motion, an empty browser profile (no saved progress), and the clock pinned to **Mon 2026-12-07 18:30**: a plain Strength A day with no owner override note.
- The Space's own Google Fonts (Archivo, IBM Plex Mono) were served from local copies of the same files, because the sandbox cannot reach Google Fonts.
- **Changes in the disposable copy, each set to a value the template itself specifies:**
  - **Podcast card:** the source hardcodes the owner's pick (show, episode, a personal note) and has no empty state. In the copy, the card keeps its own markup and classes and shows the template's empty state, "Add your podcast" (manifest `home` view). This replaces the earlier grey redaction block, which leaked that a personal pick existed and could never match a correct fresh build.
  - **Gym → Home session:** the source labels it "Monday · Nov 30", a dated one-off from real use. In the copy it shows the template's value, "Any day".
- No other data was changed. 01, 02, 03, 05 and 06 show start-empty states.
- 04-player shows one ticked set, the rest timer at 1:29 and the session timer at 0:04. The capture created these by starting a workout and ticking one set in the empty profile, because the screenshot's spec requires the rest timer to be visible. They are not real-use data.
- The capture script is not committed. It is a one-off and lives in the session scratchpad.

`muse-recipe validate` now passes with no screenshot errors.

**Gate 2, fresh-build test and fidelity score — not run. Blocked: it needs a fresh Muse, and this session can't open one.**

Why this can't be done from here, checked again on 2026-12-10:
- The test is only valid in a **fresh Muse**: a new Space with no prior context and no access to the source (`template-spec/skill/skill.md`, creator step 10). Running it in a session that built or can see the template proves nothing.
- This Claude Code session has no tool that opens a Muse conversation or creates a Muse Space. The only Space-building path on this machine is the Hatch Space builder. It runs inside the workspace that holds the source Space (`~/workspace/ts-spaces/apartment-gym-workout/`) and the full spec, so it fails the "no access to the source" rule. A build there would be contaminated, and its score would not count.
- Scoring by reading the spec is forbidden ("Never estimate a score from reading the spec. Never record a run that did not happen."). So `verification` stays at 0 / null, and **Recipe #1 stays a draft that cannot publish.** `api/seed` also refuses `--execute` until this is recorded.

**Exact steps for whoever has Muse (Yash, about 30–45 min per round):**

1. **Use the final prompt.** PR #16 (skill v2) and PR #21 (screenshot alt text) both changed `templates/apartment-gym-workout/prompt.txt` and are merged. Paste the prompt from current `main`. Any later change to the spec, slots or reference assets invalidates a run. The step-by-step kit for the two runs (answered and zero-answer) is `~/workspace/muse-recipes/briefs/RECIPE1-FRESH-BUILD-KIT.md`.
2. **Fresh Muse:** open Muse, start a **new Space** in a new conversation with no memory or context of the workout Space. Don't use the account's existing `apartment-gym-workout` conversation.
3. Paste the full contents of `templates/apartment-gym-workout/prompt.txt` as the first and only message. The template has 5 slots, and the interview asks only the ones with no default. Give fictional answers, never the owner's real gym or schedule; the kit has the exact answers for Run A, and Run B replies only "go".
4. Let it build. Count how many follow-up messages it needs: ideally 0. Note the Muse app version.
5. **Exercise it**:
   - First launch is empty, with no owner records.
   - Home shows today's session.
   - Workouts lists all 5 sessions; open one.
   - Start the workout: warm-up, then exercise 1. Tick a set; the rest timer starts; Skip rest works.
   - Change the rep count; reorder an exercise.
   - Open an exercise's form guide.
   - Tips shows 5 session cues plus the by-exercise list.
   - Refresh and check progress and order persist for that date only.
   - Check light and dark mode.
6. **Screenshot the same 6 views** in the same frame as `assets/screenshots/` (desktop 1440×900; 04 and 05 at full height). Keep them as evidence outside the bundle; never replace the reference shots with them.
7. **Score** each part 0–100 against `recipe.md` §08 (11 checks) and the screenshots:
   - structure (views, tabs, navigation)
   - content (all 5 sessions, every exercise and field)
   - behaviour (player, timers, set/rep state, per-date persistence)
   - visual (480 px shell, tokens, both typefaces, dark featured card, light/dark)

   Fidelity = 0.3·structure + 0.3·content + 0.2·behaviour + 0.2·visual, rounded. Publish bar: **≥ 80, with no failure in `builds`, `starts_empty`, `content` or `behaviour`.**
8. If it's below the bar, fix the **manifest** (never the build), rebuild, and rerun in another fresh Muse. Stop after 3 rounds that don't improve.
9. Record the final run in `manifest.json` → `verification`: `fidelity_score`, `grade`, `scores`, `checked_at`, `muse_version`, `method: "fresh-paste"`, `failed_checks`. Then run `muse-recipe build` and `muse-recipe validate --publish` (it must pass with no DRAFT line), and open a PR. Publishing or seeding happens only after that PR merges.

Consequence for launch: the catalog launches empty unless that test is run and scores ≥ 80 first.

## Copy audit (Ohhana, plain functional, footer)

Required: title "Ohhana - Muse Spaces built by the community"; footer "Community driven project, not affiliated with Meta."; no marketing filler.

The rebrand shipped through M4D (#13) and later PRs. Status of each finding, re-checked live on ohhana.ai on 2026-12-10 (`main` `a8a79a6`):

| # | Sev | Where | Was (muse-recipes.com, Dec 9) | Status (ohhana.ai, Dec 10) |
| - | --- | ----- | ----------------------------- | -------------------------- |
| C1 | P0 | `<title>`, `og:site_name`, `og:title`, wordmark | "Muse Recipes" | **Fixed.** All 11 pages checked (`/`, `/browse`, `/start`, `/upload`, `/submissions`, `/admin`, `/privacy`, `/terms`, `/account`, `/review`, `/status`): title and `og:site_name` are "Ohhana - Muse Spaces built by the community"; wordmark `alt="Ohhana"`; no "Muse Recipes" anywhere. |
| C2 | P0 | Footer | "Muse Recipes · Made by the community." | **Fixed.** Every page: "Not affiliated with Meta." (the trademark line and the Service status link were removed from the footer on 2026-12-10). |
| C3 | P1 | Home hero | "Spaces worth sharing" / "Your next great Space starts here." / … | **Fixed.** "Find Space templates for Muse" / "Muse Spaces built by the community". |
| C4 | P1 | Home share block, empty states | "Made a Space you love?", "The collection starts with us", … | **Fixed.** Share block: "Ask your Muse to create a template for a Space you love and share it with the community." + prompt + Copy prompt; empty state "No published templates yet." None of the old phrases appear on any page. |
| C5 | P1 | Share prompt | "…on muse-recipes.com" | **Fixed.** Replaced (2026-12-10) by the short share prompt that points Muse at https://ohhana.ai/skill (skill 2.0.1 adds the first-time setup). |
| C6 | P1 | Browse | "Made by the community" / "Find your next Space." | **Fixed.** "Browse Templates". |
| C7 | P1 | Meta description | "Find Muse Space templates made by the community. Make one yours, or share your own." | **Fixed.** "Ohhana - Muse Spaces built by the community" (`/`, `/browse`, `/start`). |
| C8 | P2 | MCP `serverInfo`, `instructions` | `name: "muse-recipes"` | **Fixed in code and deployed:** `serverInfo { name: "ohhana", title: "Ohhana", version: "2.0.0" }` with plain functional instructions (`mcp/src/handler.ts`, deployed in 48542383824). Not read live here, because the sandbox proxy blocks POSTs to ohhana.ai; the deploy smoke's MCP initialize passed. |
| C9 | P2 | Recipe #1 manifest | `author.display_name` "Muse Recipes"; tagline "One prompt. Your own copy of the app."; cover card printed "MUSE RECIPE" and the same slogan | **Fixed.** Author "Ohhana". Tagline: "A workout app for an apartment gym and a home mat." The cover card was recomposed in the same layout and fonts, reading "OHHANA TEMPLATE", the new tagline and "5 sessions · 16 exercises · starts empty", with matching alt text. `prompt.txt` is unchanged (neither field is in it), so the fresh-build prompt is unaffected. |
| C10 | P2 | Takedown contact | `mailto:takedown@muse-recipes.com` | **Fixed (replaced).** No mailto or `@muse-recipes.com` address remains on any page. Takedowns and issues go through `/report` (200), and the policy pages say no separate email address is used. |
| — | P2 | "Contribute" vs `/upload` | `/contribute` linked as a concept, route is `/upload` | **Fixed.** No `/contribute` links; nav "Contribute" → `/upload`; `/contribute` gets the HTML 404 page (codexrecipes sweep, `main` `a8a79a6`). Since 2026-12-10 the section is named **Create** (nav "Create" → `/create`; `/upload` serves the same page, canonical `/create`). |

## Not done / needs a person

- **Fresh-build test for Recipe #1 (open; needs a fresh Muse — Yash).** Recipe #1 stays a draft and unpublished until a real run scores ≥ 80 with no critical failure.
- Signed-in flows (account, submissions, ratings, upload, review): need a real Google sign-in in a browser.
