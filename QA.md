# Ohhana launch QA — 2026-12-09/10

Branch `claude/ohhana-launch-qa`, from `main` at `b867eec`. Live checks ran against https://muse-recipes.com on the night of Dec 9 PT, read-only apart from the one write noted under OAuth.

Severity: **P0** blocks launch · **P1** fix before or right after launch · **P2** polish.

## Fixed in this PR

| # | Sev | Finding | Fix |
| - | --- | ------- | --- |
| F1 | P1 | `/mcp` 401 responses carry no `WWW-Authenticate` header. The Lambda Function URL renames it to `x-amzn-Remapped-www-authenticate` (verified live: `whoami` without a token returns 401 with only the remapped header). MCP 2025-06-18 clients find the OAuth resource metadata from that header. Clients that don't fall back to `/.well-known/oauth-protected-resource` cannot start sign-in. | Live GitHub verification after PR #16 confirmed that the viewer-response function does not run on origin 401s ([AWS restriction](https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/edge-function-restrictions-all.html)). Replace it with the MCP-only response-header policy: add the public OAuth metadata challenge when the origin omits the standard header, preserving any native challenge. The deployment smoke now verifies the live 401 and header, plus hosted/MCP skill integrity. **Correction takes effect after its infra deploy.** |
| F2 | — | Recipe #1 screenshot gate | See "Recipe #1" below: 6 screenshots captured from the real Space and added to the bundle. |

## Live audit (muse-recipes.com)

| Area | Result |
| ---- | ------ |
| Home `/`, `/browse` | 200. Empty catalog shown honestly (0 templates). Search box present. |
| Template detail `/recipe/<missing>` | **Fixed** (PR #24, deployed by PR #25, run 48540776955). Was: 404 with the API's raw JSON body. Now: the site's HTML not-found page ("Page not found.", links to home and `/start`, `noindex`), status 404, `text/html`, `no-store`. The same applies to missing `/creator/…` and `/@handle`. `/api/templates/<slug>` keeps its JSON 404 for API/MCP clients. Verified live 2026-12-10. |
| Unknown paths (`/nope`, `/a/b/missing`, `/contribute`, `/robots.txt`, `/sitemap.xml`) | **Fixed** (PR #24 plus PR #25, run 48540776955). Was: S3 `NoSuchKey` XML. Now: CloudFront tries the site bucket first and falls back to the API on a 404 (an origin group), and the API's `$default` and `/{username}` routes serve the HTML not-found page with a 404. No distribution-wide error page, so the `/api/*` JSON 404s are unchanged. Verified live 2026-12-10: `/nope`, `/a/b/missing` and `/recipe/does-not-exist` return 404 `text/html` (HEAD too); `/`, `/browse`, `/start`, `/privacy`, `/terms`, `/skill` and `/api/templates` return 200; `/api/unknown` returns 404 JSON. PR #24's first deploy (48538944865) failed and rolled back on an API Gateway route conflict (`ANY /{proxy+}` vs `ANY /{username}`); PR #25 switched to `$default`. Still open (P2): the copy may say "contribute" while the route is `/upload`; `/contribute` is now a proper 404 page. |
| `/start`, `/account`, `/upload`, `/review`, `/status` | 200 (static shells). Sign-in flow not exercised end-to-end: needs a real Google account in a browser. |
| `/submissions`, `/admin`, `/privacy`, `/terms` | Not on live or `main`. They are in the M4D brief (Addenda 5, 7, 8), in progress on `codex/m4d-appllama-design`. **P0 for launch if Yash wants them on day one.** |
| OAuth metadata | `/.well-known/oauth-authorization-server` and `/.well-known/oauth-protected-resource[/mcp]` 200 with S256 PKCE, public clients, 4 scopes. `/api/auth/login` → 302 to Google with the prod client id. `/api/auth/authorize` with an unknown client → 302 to `/connect.html?error=unknown_client` (correct). Dynamic client registration works (201). The probe registered one public test client, "QA probe" (`mrc_q8AuKFXQXX7S461ShcxiPg`, redirect `http://127.0.0.1:33418/callback`, never used). **Deleted 2026-12-10**: conditional DynamoDB delete on `OAUTHCLIENT#mrc_q8AuKFXQXX7S461ShcxiPg` / `CLIENT` in `muse-recipes-prod`, matched on entity, name and redirect URI. Verified gone: a consistent read returns no item, and live `/api/auth/authorize` with that client id now redirects to `?error=unknown_client`. |
| MCP | `initialize` OK (protocol 2025-06-18, server 0.6.0). `tools/list` returns 11 tools: `list_templates`, `get_template`, `whoami`, `check_for_updates`, `rate_template`, `my_installs`, `use_template`, `upload_template`, `update_template`, `submit_template`, `my_templates`. `list_templates` works anonymously (empty). GET → 405. Unauthenticated calls → 401 (see F1). Server name and the `initialize` instructions still say "muse-recipes" (rebrand item C4). |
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

1. **Wait for the final prompt.** PR #16 (`codex/ohhana-skill-quality`) changes `templates/apartment-gym-workout/prompt.txt`. Any change to the spec, slots or reference assets invalidates a run. Run the test on `main` after #16 (and this PR) merge, then `npx tsx template-spec/cli/src/main.ts build templates/apartment-gym-workout`.
2. **Fresh Muse:** open Muse, start a **new Space** in a new conversation with no memory or context of the workout Space. Don't use the account's existing `apartment-gym-workout` conversation.
3. Paste the full contents of `templates/apartment-gym-workout/prompt.txt` (about 23 KB) as the first and only message. When it asks the 4 slot questions, give disposable answers that are not the owner's real gym or schedule. For example: gym "Generic hotel gym: leg press, chest press, lat pulldown, seated row, dumbbells, mat"; studio days "None"; podcast: skip; overrides: none.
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

The rebrand is being implemented on `codex/m4d-appllama-design` (uncommitted, touching nearly every `web/`, `mcp/` and `api/` copy file). I did not edit those files here, so the two branches don't conflict. Findings for that branch, checked against live `main`:

| # | Sev | Where | Live text | Should be |
| - | --- | ----- | --------- | --------- |
| C1 | P0 | `<title>`, `og:site_name`, `og:title`, wordmark, every page | "Muse Recipes" | "Ohhana - Muse Spaces built by the community" (title/OG); wordmark "Ohhana" |
| C2 | P0 | Footer, every page | "Muse Recipes · Made by the community." | "Community driven project, not affiliated with Meta." (+ small "Muse is a trademark of Meta.") |
| C3 | P1 | Home hero | "Spaces worth sharing" / "Your next great Space starts here." / "Discover templates… Find one you love. Make it yours." | One plain line, e.g. "Find Space templates built by the community." |
| C4 | P1 | Home share block, empty states | "Made a Space you love?", "Paste into Muse. Take it from there.", "The collection starts with us", "Your Space could be someone's starting point…", "Be one of the first to contribute", "Yours could be the first." | Cut. Keep the prompt + Copy button; empty state: "No published templates yet." |
| C5 | P1 | Share prompt | "…as a template on muse-recipes.com" | "…as a template on ohhana.ai" (only once the domain migration is live, otherwise the prompt points at a dead host) |
| C6 | P1 | Browse | "Made by the community" / "Find your next Space." | "Browse templates" |
| C7 | P1 | Meta description | "Find Muse Space templates made by the community. Make one yours, or share your own." | "Muse Space templates built by the community." |
| C8 | P2 | MCP `serverInfo.name`, `instructions` | "muse-recipes" | "ohhana" (keep tool names stable) |
| C9 | P2 | Recipe #1 manifest `author.display_name`, cover alt, tagline "One prompt. Your own copy of the app." | "Muse Recipes" / tagline | "Ohhana"; the tagline is fine but marketing-leaning |
| C10 | P2 | Footer "Takedowns" mailto | `takedown@muse-recipes.com` | `takedown@ohhana.ai` after the domain migration |

## Not done / needs a person

- Infra deploy for F1 (conductor; no prod deploy from this session).
- Fresh-build test for Recipe #1 (needs a fresh Muse).
- Signed-in flows (account, submissions, ratings, upload, review): need a real Google sign-in in a browser.
