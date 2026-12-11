# Ohhana - Muse Spaces built by the community

Muse Spaces built by the community.

The primary site, MCP endpoint and OAuth issuer/callback use `ohhana.ai`; legacy domains redirect to it. See [the domain migration runbook](docs/domain-migration.md) for verified DNS, deployment order, rollback and checks. Takedowns use `/admin` and the in-site report flow; no takedown email is required.

A person shares a Muse Space as a reusable template. Another person pastes one prompt into their Muse and gets their own clean copy — no one else's data.

- Template = scaffold + build instructions + design language/UI, not a fixed copy. Slots are decided per template, and the installing user's Muse asks them questions to customise it.
- Onboarding: ohhana.ai/start + MCP at ohhana.ai/mcp, Google sign-in.
- Versioned templates, daily update check by the Skill, auto-apply updates.
- Review: Yash alone, immediately on submission. Star ratings for registered users.
- Analytics: downloads and uses per template, shown to creators.

`DESIGN.md` is the build brief. Read it before changing anything. Do not build this as a Muse Space / artifact.

## Status

**M5 — accounts, upload and human review, not deployed.** Rebased onto M4B (`da21222`, PR #8), which the operator reports is live at muse-recipes.com. This branch preserves that minimalist design and adds `/upload`, `/account`, `/review`, authenticated API/MCP writes, owner-only drafts, reviewer feedback, export, and a scheduled 30-day account purge. It does not merge or deploy. Local preview builds still show canonical Recipe #1; production routes read only the published catalog. Remaining milestones are in `DESIGN.md` §5.

M1 is not finished. Two of its acceptance criteria are open, and both are launch gates:

1. **Recipe #1 has no screenshots.** The format needs 6 real ones. They are declared in the manifest and missing from the bundle, so `ohhana validate` fails on Recipe #1 and says so.
2. **The fresh-paste test has never been run.** Recipe #1 records no fidelity score and is a draft that cannot publish.

M2's own acceptance criteria (`DESIGN.md` §5) are all about the deployed site, so they are open too.

## Repo

| Path                 | What it is                                                         | State                                              |
| -------------------- | ------------------------------------------------------------------ | -------------------------------------------------- |
| `infra/`             | AWS CDK app (TypeScript): three stacks, `us-west-1` + `us-east-1`  | All of M2's infrastructure, with tests. Not deployed |
| `web/`               | Static frontend (Vite)                                             | M4B renderer + upload/account/review shells; live catalog SSR; local static previews |
| `auth/` | Google sign-in, our JWT sessions, OAuth server and shared middleware | Mocked flow tests; not live |
| `api/`               | REST API Lambdas                                                   | Catalog + product writes/review/account lifecycle; mocked DynamoDB/S3 tests    |
| `mcp/`               | MCP server Lambda                                                  | Eight Streamable HTTP tools, including private bundle upload/update/submit/status      |
| `template-spec/`     | The `.oh` format: schema, lint rules, CLI, Skill                 | Format 1.0, with tests                             |
| `templates/`         | Shipped templates, starting with Recipe #1 apartment-gym-workout   | Recipe #1, a draft: no screenshots, not verified   |
| `.github/workflows/` | `ci.yml` (every PR)                                                | `deploy.yml` arrives in M7                         |

`infra`, `web`, `auth`, `api`, `mcp` and `template-spec` are npm workspaces, so the root scripts and CI cover all of them.

## Run locally

Needs Node.js 22.12 or newer (`.nvmrc` pins 22, the Lambda runtime) and npm 10 or newer. No AWS credentials are needed for anything below.

```sh
npm ci          # install every workspace
npm run dev     # offline recipe preview at http://localhost:5173
npm run ci      # everything CI runs — must pass before a PR
```

`npm run ci` runs these in order; each also works on its own:

| Script              | Does                                                             |
| ------------------- | ---------------------------------------------------------------- |
| `npm run lint`      | ESLint (type-aware) + Prettier check. `npm run format` rewrites. |
| `npm run typecheck` | `tsc --noEmit` in each workspace                                 |
| `npm run test`      | Vitest in each workspace                                         |
| `npm run synth`     | `cdk synth` of the three stacks into `infra/cdk.out/`            |
| `npm run build`     | Vite build of the site into `web/dist/`                          |

`npm run synth` prints one warning — "No alertEmail context" — because the budget and the email subscriptions are left out of the templates unless an address is supplied (see "Deploy inputs"). That warning is expected. Synth also bundles the three Lambda handlers with esbuild.

## M4B marketplace redesign (not deployed)

Visit `/`, `/browse`, `/s/N5_XMpYDRX6vG2ueFgBf7A` (preview fixture; production uses its own permanent random ID), `/start` and `/status` with `npm run dev`. `npm run build` writes complete HTML and shared hashed CSS/JS to `web/dist/`; `npm run preview --workspace web -- --host 127.0.0.1` serves that build locally. All content remains readable without JavaScript; copy and browse controls need JavaScript.

The default is an offline preview of the committed Recipe #1, never a fabricated catalog. Prompt copying preserves the canonical file bytes; the onboarding prompt is checked against DESIGN §2.1. Preview pages show honest zero installs, an unrated state and a neutral title-only thumbnail labeled “Screenshots coming soon”; they carry `noindex`. Missing download counts remain unavailable rather than becoming fake zeros. Screenshots of the website are look-check artifacts, not the missing screenshots of the workout app.

For a future build against the deployed M3 API, set `MUSE_CATALOG_ORIGIN` to its HTTPS origin when running `npm run build` (localhost HTTP is supported for testing). The adapter reads `GET /api/templates` with pagination in all four sort orders, then `GET /api/templates/<slug>`. Configured API failures stop the build, and an empty catalog stays empty. Search includes spec headings locally, beyond M3's title/description/tag API search. Static snapshots need rebuilding after catalog changes; removed recipes also need their previous HTML object purged and CloudFront invalidated. There is no automatic publish/rebuild workflow yet.

Home and browse have one instant search box, with no filters. Template cards link as a whole, show creator initials (not invented avatars), rating counts and recorded downloads. The detail gallery supports horizontal scrolling and keyboard-accessible screenshot links. Full specs and exact prompt bytes remain accessible. `/start` has one copyable connection prompt; contribution guidance is at `/upload`. Sign in uses the existing Google login endpoint.

The reviews area displays the real star aggregate and an honest written-review empty state. Written-review submissions are not open: there is no review API in the current milestone, and no invented content or nonfunctional review form. The only API change is an additive `downloads` response field from `downloadCount`, with `null` for missing legacy data.

A future authorized deploy uploads these pages/assets and updates the API/MCP read bundles to expose download counts. Existing clean-URL routing is unchanged. It adds no resources, auth behavior or credential changes. `/status` describes availability and outstanding checks; it is not a live uptime monitor. Downloads, installs, rating writes and report submissions remain later milestones. Verify real domain routing, cache behavior, Google/MCP connectivity and service health after deployment. Recipe #1 publication still requires its real screenshots and fresh-paste test.

The auth test helper also waits for dynalite tables to become ACTIVE before initial OAuth registration, with a deterministic delayed-activation regression. No production auth logic changed.

## Admin console (admin.ohhana.ai)

`https://admin.ohhana.ai` is the admin console: **Overview** (users, submissions, downloads and uses, recent activity), **Users** (search by name, email, @username or ID; one user's templates and activity) and **Submissions** (the review queue, each submission's automated review report, and the decision). It is for the admin role only.

- **Its own host, certificate and distribution.** `AdminCertificate` (in `MuseRecipesProdCert`) and `AdminEdge` (in `MuseRecipesProd`) add a second CloudFront distribution with A/AAAA records in the `ohhana.ai` zone. The public site's distribution and certificate are unchanged. The admin host serves one static page (`/admin-console.html` in the site bucket) and reaches only `/api/admin/*`, the console's session endpoints and `/delivery/*`; every other `/api/` path is a 404 there.
- **Same Google sign-in, separate session.** Session cookies are host-only, so the console gets its own through a hand-off: `/api/auth/admin/login` (admin host, sets a state cookie) → `/api/auth/admin/grant` (site: a one-minute grant, only if the signed-in user's stored role is `admin`) → `/api/auth/admin/callback` (admin host: grant + matching state start a session). No change is needed on the Google OAuth client. A non-admin gets no grant and no session.
- **Every API call re-checks the role in the table** (`verifyCurrent`), so a demoted admin loses access at once. The page itself is a shell with no data in it.
- **APIs** (`api/src/product/admin.ts`, read-only): `GET /api/admin/overview`, `/api/admin/users?query=`, `/api/admin/users/{id}`, `/api/admin/submissions`. Counts and search read the whole table with one bounded `Scan` (the API function's only one); responses say `truncated` if the bound is hit. The queue, detail and decision use the existing `/api/admin/review` endpoints; the automated review report is the `moderation` field on them, and `POST /api/admin/review/moderation/approve` records that the admin approved the report. The console shows "No automated review" where that field is absent.
- **Look at it locally:** `npm run dev`, then `http://localhost:5173/admin-console.html?demo` (made-up data, dev server only; add `&route=/submissions` etc., or `?demo=signed-out` / `?demo=forbidden`).
- **Granting admin:** set `role` to `admin` on the user's `USER#<sub>` / `PROFILE` item. Nothing in the product can do this.

## Authentication code

`auth/` owns Google code + S256 PKCE sign-in, user profiles/roles, 1-hour HS256 access JWTs and hashed, rotating 90-day refresh sessions. Refresh reuse and code replay revoke the session. Ordinary access tokens remain valid until expiry; reviewer/admin gates read current role/session state. No Google tokens are retained, and no credentials or personal profile fields are logged.

| Endpoint | Purpose |
| --- | --- |
| `/api/auth/login`, `/api/auth/google/callback` | Browser sign-in and callback |
| `/api/auth/session`, `/api/auth/refresh`, `/api/auth/logout` | Current user, rotate cookies, revoke web session |
| `/.well-known/oauth-authorization-server` | OAuth server discovery |
| `/.well-known/oauth-protected-resource/mcp` (or `/api`) | Resource discovery |
| `/api/auth/register`, `/api/auth/authorize` | Public client registration and PKCE authorization |
| `/connect.html`, `/api/auth/consent` | Explicit allow/cancel consent; no client receives a code beforehand |
| `/api/auth/token`, `/api/auth/revoke` | Code exchange, refresh and revocation |

`api/src/lib/auth.ts` and `mcp/src/auth.ts` expose middleware for M3/M5 handlers: audience-bound Bearer JWTs, same-origin checks for cookie writes, tool scopes and current reviewer/admin roles. M3 read handlers use these guards. Product writes and ownership checks remain M5/M6. Google identity is keyed by stable Google sub. Reviewer/admin roles are set explicitly in `USER#<sub>` / `PROFILE`; clients cannot assign themselves roles.

`npm run test --workspace auth` uses mocked Google and a localhost in-memory DynamoDB server. It tests issuance, verification, expiry, refresh rotation/reuse/revocation, concurrent code redemption, PKCE, callback validation, role gates and log redaction. These are code checks; **Google sign-in has not been tested live**. After deployment, verify both web sign-in/refresh/logout and a registered MCP client's consent/code/refresh/revoke flow before enabling product writes.

## M3 read paths (not deployed)

`GET /api/templates` returns `{ templates, next_cursor, requestId }`. Filters are `query`, `category`, repeated `tags`, `sort` (`popular`, `newest`, `rating`, `updated`), `limit` (1–50, default 20) and the returned `cursor`. `GET /api/templates/<slug>?version=1.0.1` returns the published version, or the current version when omitted. Drafts are hidden, removed templates return 410, and deprecated templates remain readable by explicit lookup. Public responses contain no internal database keys or user email. Missing screenshots are omitted, never replaced with invented assets.

`POST /mcp` implements MCP `2025-06-18`: `initialize`, `notifications/initialized`, `ping`, `tools/list` and `tools/call`. Advertised tools are `list_templates`, `get_template`, `whoami` (`recipes:read`) and `check_for_updates` (`recipes:install`). Recognized future write tools return HTTP 401 plus OAuth discovery without a token; authenticated calls explain that those tools are not available yet and do not write product data. Send `Content-Type: application/json`, `Accept: application/json, text/event-stream`, and `MCP-Protocol-Version: 2025-06-18` after initialization. The JSON-response option of Streamable HTTP needs no SSE or Lambda streaming: GET/DELETE return 405, accepted notifications return empty 202, sessions are stateless. Browser Origins must match the site; native clients may omit Origin. Cross-origin browser MCP clients need an explicit reviewed allowlist before use.

The API and MCP share `api/src/catalog/`. GSI1 enumerates at most 2,000 published metadata rows (100 per query), then filtering and deterministic popular/rating/date sorting happen in memory. Each returned metadata row is re-read consistently to hide stale GSI entries after takedown. This is a bounded v1 implementation, not full-text search or a constant-cost index: query matches title, description and tags; heading search is deferred. Cursors bind filters/sort/page size, but do not provide snapshots while the catalog changes. Exceeding the capacity returns an error rather than a partial ranking. Live read p95 <500 ms must be measured after deployment, especially with a populated catalog.

Both handlers share DynamoDB conditional minute counters (TTL cleanup): 60 reads/min per anonymous connection IP, 300/min per authenticated user, and 30 update checks/min per user. 429 includes `Retry-After`; database errors fail closed. IPs are hashed in keys and never logged. The source is the platform's trusted connection address, not caller-supplied forwarding headers. Behind CloudFront this can conservatively group viewers under an edge address; validate proxy behavior and establish trustworthy viewer attribution before public launch. Rate-counter writes are IAM-limited to `RATE#*`; template/user/session writes are not granted to these handlers. Abuse cooldown/trust-flag writes remain with the later write workflows.

`check_for_updates` accepts up to 50 `{ template_id, version }` entries. It compares numeric SemVer and reports `up_to_date`, `update_available` (major/minor/patch plus intervening changelog), `deprecated`, `unavailable` for hidden/missing templates, or `ahead` if the client version exceeds the server version. It never changes an install record. Download/install counters are not incremented by M3.

```sh
npm run seed --workspace api     # preview two DynamoDB keys; no AWS calls
```

The seed is generated from the committed Recipe #1 manifest and exact `prompt.txt`, with published version 1.0.1 for code/tests. It is **not a production publication**: screenshots and fresh-paste verification remain open M1 launch gates. The script refuses `--execute` until those gates are recorded complete. After a separate deploy/seed authorization and successful template validation, `npm run seed --workspace api -- --execute --table=<table>` atomically inserts both items and refuses to overwrite existing keys. Do not run it for this milestone. It requires operator write permissions, never granted to the read Lambdas. No S3 assets are uploaded by the seed.

Vite emits the canonical schema into `web/dist/schema/template-1.0.json`; CloudFront's existing site behavior serves it after site deployment. No additional infrastructure resources or credentials are introduced by M3. A future deploy updates the two product Lambda code bundles and their scoped query/rate-counter policies, then uploads the schema with the site. Live API/MCP connectivity, OAuth-client compatibility, proxy limits, schema serving and p95 remain post-deploy checks.

## Templates

A template is a scaffold + build instructions + design language, not a fixed copy (`DESIGN.md` §1). Its source is a folder under `templates/`; `manifest.json` is the only file anyone edits.

```sh
npm run ohhana -- build templates/apartment-gym-workout      # regenerate template.md, prompt.txt, skill.md
npm run ohhana -- validate templates/apartment-gym-workout   # schema, lint L01–L15, integrity, privacy
npm run validate:templates                                        # the same validate, for every shipped template
```

| Path                                    | What it is                                                                |
| --------------------------------------- | ------------------------------------------------------------------------- |
| `template-spec/schema/template-1.0.json` | JSON Schema for `manifest.json`. Emitted byte-for-byte into the site build at `/schema/template-1.0.json`. |
| `template-spec/schema/lint-rules.md`    | Every rule `validate` enforces.                                           |
| `template-spec/cli/`                    | The `ohhana` CLI and its tests.                                      |
| `template-spec/skill/skill.md`          | The embedded Skill: how a Muse turns any Space into a template, and how it installs one. `build` copies it into each template. |

`template.md`, `prompt.txt` and `skill.md` inside a template are generated. Change the manifest and run `build`; a hand-edited file fails `validate`, and a CI test fails if the committed files are not what `build` writes.

`validate` exits 1 on Recipe #1 today because of the missing screenshots, which it reports as `SCREENSHOT BLOCKER`. It is therefore not part of `npm run ci`. CI instead runs a test that Recipe #1 fails for that reason and no other. To clear the blocker, add the six PNGs named in the manifest under `templates/apartment-gym-workout/assets/screenshots/`, run `build` (it records their hashes and sizes), then `validate`.

## Infrastructure and deploy

**Nothing is deployed.** M2/M2B/M3 are infrastructure, auth and read handlers as code. `https://muse-recipes.com` does not load, Google sign-in is not live, and no AWS resource for this project exists. Deploying is Yash's decision; this section is what that deploy would be. Nobody should run `cdk deploy` or `cdk bootstrap` before that decision is made.

Everything is CDK in `infra/`, in the AWS account VibeSplit uses. The account ID is never committed; CDK takes it from the credentials in use. Apart from the existing `muse-recipes.com` hosted zone, the CDK bootstrap and the two deploy-time SSM SecureStrings, no AWS resource is created by hand.

### The three stacks

AWS forces a split: CloudFront takes its certificate from `us-east-1` and reports its metrics there, while the product lives in `us-west-1`.

| Stack                   | Region      | Creates                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| ----------------------- | ----------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `MuseRecipesProdCert`   | `us-east-1` | The ACM certificate for `muse-recipes.com` and `*.muse-recipes.com`. ACM writes one validation CNAME into the hosted zone.                                                                                                                                                                                                                                                                                                                                                   |
| `MuseRecipesProd`       | `us-west-1` | The CloudFront distribution with its five behaviours, `www` redirect function and response headers; four alias records (apex and `www`, A and AAAA); the site and assets buckets; the DynamoDB table with three GSIs; the Google auth/session/OAuth Lambda; the API Lambda behind an HTTP API and the MCP Lambda behind a Function URL (M3 read handlers), all three Lambdas with a 30-day log group; five alarms and their SNS topic; the budget. |
| `MuseRecipesProdGlobal` | `us-east-1` | The CloudFront 5xx alarm and its SNS topic. Later, the cost anomaly monitor.                                                                                                                                                                                                                                                                                                                                                                                                 |

`cdk deploy --all` deploys them in that order. Values cross regions as `Fn::GetStackOutput`, which CloudFormation resolves itself, so nothing is copied by hand and there are no custom-resource Lambdas.

The tests in `infra/test/` assert this shape on the synthesized templates. `muse-recipes-prod-stack.test.ts` holds the full resource list of the main stack: a change to what a deploy creates has to change that list.

```sh
npm run synth                                                          # all three templates, no credentials needed
npm run cdk --workspace infra -- synth -c alertEmail=you@example.com   # the same, plus budget and email subscriptions
npm run cdk --workspace infra -- diff --all                            # needs AWS credentials
```

### Deploy inputs

None of these is in git.

| Input                      | How it is passed                                        | Where it comes from                                                                                         |
| -------------------------- | ------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| AWS credentials            | The environment (`AWS_PROFILE` or similar)              | The VibeSplit account, with rights to deploy CDK stacks.                                                    |
| Alert email                | `-c alertEmail=<address>` on every deploy               | Receives alarms, budget alerts and anomaly alerts.                                                          |
| Hosted zone ID             | `--parameters MuseRecipesProdCert:HostedZoneId=…`, once | `aws route53 list-hosted-zones-by-name --dns-name muse-recipes.com` (the part after `/hostedzone/`).        |
| Google OAuth client ID     | `--parameters MuseRecipesProd:GoogleClientId=…`, once   | A Google Cloud OAuth client of type "Web application" (see below).                                          |
| Google OAuth client secret | SSM Standard SecureString `/muse-recipes/prod/auth/google-client-secret` in `us-west-1` | The same Google client; use the AWS-managed `aws/ssm` key. |
| JWT signing key | SSM Standard SecureString `/muse-recipes/prod/auth/signing-key` in `us-west-1` | At least 32 cryptographically random bytes, base64 encoded; use `aws/ssm`. |

CloudFormation remembers parameter values, so the two `--parameters` are needed on the first deploy only. The alert email is CDK context and is needed every time: a deploy without it removes the budget and the email subscriptions.

**The Google OAuth client** has to exist before the first deploy. In Google Cloud, create an OAuth client ID of type "Web application" with:

- Authorized JavaScript origin (if requested): `https://muse-recipes.com`
- Authorized redirect URI: `https://muse-recipes.com/api/auth/google/callback`
- Consent screen scopes: `openid`, `email`, `profile`

Which Google Cloud project owns it is open question 9 in `DESIGN.md`. Create/configure that client only when deploy is authorized. The flow is server-side; no Google secret is sent to the browser.

Provision both secrets through an approved secure channel before testing sign-in. Do not paste their values into a shell command, PR, GitHub variable, CDK context or template. CloudFormation cannot create SecureStrings, so these are explicit operator-provisioned deploy inputs. Lambdas read the parameters with decryption at runtime and cache them for 5 minutes; templates/environment variables contain only their names. Replacing the signing key invalidates existing JWTs/pending sign-ins after caches expire; refresh sessions remain valid unless revoked. See `DESIGN.md` §3.6 for rotation limitations.

Auth adds no MAU fee. Two SSM Standard parameters at standard throughput have no storage/API charge; the AWS-managed key has no monthly key charge. Decrypt calls, Lambda/API requests, DynamoDB and logs remain usage-based, with free allowances shared with VibeSplit. Expected auth cost is approximately $0 marginal at initial traffic; the retained whole-product estimate is ~$2–6/month initially and ~$5–12/month after free allowances. Confirm pricing and account allowances before approving a deploy. [SSM pricing](https://aws.amazon.com/systems-manager/pricing/), [KMS pricing](https://aws.amazon.com/kms/pricing/).

Two settings are committed, in `infra/cdk.json`:

| Setting                                | Default | Meaning                                                                                                                                             |
| -------------------------------------- | ------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| `muse-recipes:mcpReservedConcurrency`  | `10`    | Reserved concurrency for the MCP Lambda. `null` reserves none.                                                                                      |
| `muse-recipes:costAllocationTagActive` | `false` | Set to `true` once the `project` tag is active in Billing; the next deploy then adds the cost anomaly monitor.                                      |

### Before the first deploy

These have not been checked: the environment this was built in has no AWS credentials.

```sh
# 1. CDK bootstrap, in both regions. VibeSplit may already have done one or both.
aws cloudformation describe-stacks --stack-name CDKToolkit --region us-west-1
aws cloudformation describe-stacks --stack-name CDKToolkit --region us-east-1
# only for a region that reports the stack does not exist:
npm run cdk --workspace infra -- bootstrap aws://<account-id>/<region>

# 2. Lambda concurrency. Reserving 10 for the MCP Lambda needs UnreservedConcurrentExecutions of 110 or more.
aws lambda get-account-settings --region us-west-1 --query AccountLimit
# if it is lower: set "muse-recipes:mcpReservedConcurrency": null in infra/cdk.json, or ask AWS for a higher quota.

# 3. Nothing already answers for the domain: no A or AAAA record on the apex or www.
aws route53 list-resource-record-sets --hosted-zone-id <zone id> \
  --query "ResourceRecordSets[?Type=='A' || Type=='AAAA'].[Name,Type]"
```

The stack uses fixed names that must be free: the buckets `muse-recipes-site-prod` and `muse-recipes-assets-prod` (bucket names are global), the table `muse-recipes-prod`.

### Deploy commands

```sh
npm ci && npm run ci

# First deploy. Later ones drop the two --parameters.
npm run cdk --workspace infra -- deploy --all \
  -c alertEmail=<address> \
  --parameters MuseRecipesProdCert:HostedZoneId=<zone id> \
  --parameters MuseRecipesProd:GoogleClientId=<client id>

# Then the site itself. Without --execute this prints the commands and runs nothing.
npm run build
npm run deploy:site --workspace web -- --execute
```

`deploy:site` reads the bucket and distribution from the stack's outputs, syncs `web/dist/` to the site bucket (hashed files under `static/` cacheable for a year, everything else `no-cache`), and invalidates CloudFront. It needs the AWS CLI.

If the first deploy of `MuseRecipesProd` fails part-way, CloudFormation rolls it back and removes the buckets with it, but the table is protected from deletion and may remain. Inspect stack events and retained data before a retry; import or explicitly authorize cleanup of a retained table instead of deleting data blindly.

### After the first deploy

1. Confirm the two SNS subscription emails (one per region). Alarms notify no one until that is done.
2. Check the M2 acceptance criteria: `https://muse-recipes.com` loads over HTTPS; `https://www.muse-recipes.com` answers 301 to the apex; the `SignInUrl` output of `MuseRecipesProd` signs a test user in with Google and returns to the home page with Secure HttpOnly session cookies (the authorization code is consumed on the server); `cdk diff --all -c alertEmail=<address>` is empty.
3. In Billing, activate `project` as a cost allocation tag (it can take a day to appear there). Until then the budget reads $0 and cannot fire.
4. Then set `muse-recipes:costAllocationTagActive` to `true` in `infra/cdk.json` and deploy again, which adds the cost anomaly monitor.

There is no `deploy.yml` yet. Deploy on push to `main` (GitHub OIDC, no stored AWS keys) is M7, after a first deploy by hand has been proven.

### Alerts

- **Alarms** (`infra/lib/alarms.ts`, `infra/lib/global-stack.ts`): API 5xx, MCP error logs, MCP p95 latency, Lambda throttles, DynamoDB throttles, CloudFront 5xx rate. They email the alert address through SNS.
- **Budget** (`infra/lib/budget-alerts.ts`): emails when actual monthly spend passes $10 and again at $20.
- **Cost anomalies** (`infra/lib/cost-anomaly-alerts.ts`): a daily email listing unexpected spend of $5 or more. Off until the cost allocation tag is active.

The account is shared with VibeSplit, so the budget and the anomaly monitor count only cost tagged `project=muse-recipes`, which the stacks put on everything they create. Cost that cannot carry the tag is not counted: the existing Route 53 hosted zone, about $0.50 a month.

## Conventions

- TypeScript everywhere: CDK, Lambdas, frontend, CLI.
- No secrets in git. The alert address, the hosted zone ID and the Google OAuth client are passed at deploy time.
- No console-created AWS resources except the CDK bootstrap, pre-existing Route 53 zone and two deploy-time SSM SecureStrings.
- DynamoDB schema changes are additive only in v1.
- The web piece is very aesthetic and minimal: whitespace, restrained type and colour, templates and their screenshots as the hero.
- `DESIGN.md` is the brief. When a decision in it changes, update it in the same PR.

## Dev setup

Same as VibeSplit: Claude builds, Codex audits/reviews, Yash merges.

- Work on a branch (`claude/<milestone>-<topic>`), commit in small steps, open a PR to `main`.
- `ci.yml` runs on every PR. Do not merge your own PR.
- Finish a milestone's acceptance criteria (`DESIGN.md` §5) before starting the next.

GitHub: `musetown/muse-recipes`. Domain: muse-recipes.com.


## M5 contribution and account flow (not deployed)

1. Sign in at `/account`. Copy the public creator ID into `manifest.author.muse_account_id` when preparing a bundle. Use `ohhana build` and `validate`; the server uses the identical validator.
2. At `/upload`, choose a new template or an owned template revision, select the `.oh`, and save a private draft. A validation failure names the offending fields. Send the saved draft for review explicitly.
3. Yash's operator-assigned reviewer account opens `/review`, reads the files/screenshots, and approves with all checklist items checked, requests changes with line comments, or rejects with a reason and note. No automatic approval. The creator sees every decision in Account and MCP `my_templates`.
4. Approval immediately exposes the version in public API/MCP and the same M4B marketplace/detail renderer. Existing published versions remain live while updates are reviewed. Failed publication copies can be retried by approving the same `publishing` version.
5. Account offers a JSON export and explicit `DELETE` confirmation. Deactivation is immediate; the hourly worker purges after 30 days and applies the displayed Former creator/low-use unpublication rule.

No CLI is needed to create a template: `build_template({manifest})` checks a manifest and returns the generated `prompt.txt` and `template.md`, and `upload_template` accepts a ZIP of `manifest.json` and `assets/` alone, writing the generated files and recording asset hashes itself. The closed schema is served at `/skill/manifest-schema.json` and a complete valid example at `/skill/manifest-example.json`.

MCP: `upload_template({bundle_base64})` for small bundles; otherwise `upload_template({action:"prepare",bytes})`, POST the file with the returned signed S3 form fields, then `upload_template({upload_id})`. Update uses the same flow with `update_template` and `template_id`. Call `submit_template({template_id,version})` separately. Requires `recipes:create`; `my_templates` requires `recipes:read`. `whoami.public_creator_id` supplies the author ID. No draft payload is ever returned by public `get_template`.

Future deployment changes: API/MCP code and permissions, packaged CLI schema/skill, direct-upload CORS/CSP, marketplace/detail routes through the API, three static account/contribution shells, and the hourly account-purge function. Upload the new web build (including `page-assets.json` and hashed assets) before enabling the new public-page routes. No secrets, Google client changes, identity pools, role promotions, catalog seeds or real submissions are part of this PR. The current canonical Recipe #1 remains blocked by missing screenshots/fresh-paste verification and will not appear in the live catalog until genuinely reviewed.

Post-deploy checks still required: Google cookie refresh/sign-out; direct 25 MiB S3 upload and validation errors; owner/reviewer isolation; real approval and current public pages/MCP; a controlled purge exercise; CORS/CSP in production; and review of desktop/mobile screenshots. Local screenshots use fictional fixtures, not real accounts or a live deployment. The M5 screenshot directory is `/home/hatch/workspace/muse-recipes/m5-screenshots/` (outside git).

## M6 ratings, installs and updates (not deployed)

- Signed-in users at least 24 hours old can leave or change one star rating per template; creators cannot rate their own. The website and MCP share the same checks. Bayesian scores use the live published-catalog mean, appear after three votes, and show a distribution after ten. Written reviews remain closed.
- `use_template({slug, slot_values})` registers one private install and returns the template. A successful real build is reported with `action:"complete", applied:true`. `my_installs({})` lists only your records. Full template fetches/download links count downloads separately from installs, deduplicated by user/IP per UTC day; copying alone is not an install.
- `check_for_updates` keeps the M3 read-only input/output contract. For each unpinned update, `use_template({slug, action:"update"})` prepares old/new content, preserved answers, migration summary and `operation_id`. The client automatically applies safe patch/minor/major content changes in the actual Space, then sends `action:"confirm", operation_id, applied:true, safety:"preserves_user_data"`. Unsafe or uncertain changes require a question; preparation is not a completed update.
- `action:"pin"` / `"unpin"` controls the installed version's stable track. `action:"rollback"` prepares the preceding version within 30 days, and confirmation pins it. Removed answers can be restored for 90 days; the hourly worker cleans expired private plans/archives. The Skill explains daily checks (when the client supports scheduling), immediate on-demand checks, confirmation, and preserving all user data/personalisations.
- Creator links lead to `/creator/<public_creator_id>` with published templates, initials avatar, member since, downloads and uses. Email, drafts and other people's installs stay private. Account shows separate contribution counters and includes private install answers in JSON exports.

Future deploy changes: API/MCP handlers, the creator page route and CloudFront behavior, web rating/profile assets, the canonical bundled Skill, and the existing cleanup worker's scoped `INSTALL#expiry` query. Upload `web/dist` and `page-assets.json` before enabling new routes, as in M5. No new managed identity service, table, bucket, credentials or real rating/install is created by this PR.

Local validation covers mocked DynamoDB/S3 ratings, thresholds/deltas, ownership, counters, update/confirm, pin, rollback, slot preservation, expiry and deletion. Screenshots use fictional local data at `/home/hatch/workspace/muse-recipes/m6-screenshots/` (outside git). Live sign-in, AWS writes, real download transfers, actual Muse build/update/rollback safety and daily scheduling remain post-deploy checks. **M6 is not deployed.**

## M4C discovery and contribution (not deployed)

The homepage pairs a discovery hero and one quick search with a short copyable contribution prompt. Real catalog entries fill horizontal shelves; an empty catalog gets an honest invitation to share, with no fabricated templates or activity. Shelves support touch, keyboard and arrow controls without autoplay; search covers the full catalog. Cards link directly to their creators, and detail pages lead with images, description and reviews.

Contribute (`/upload`) starts with “Share your best Spaces with the community” and a one-line share prompt: “Fetch https://ohhana.ai/mcp, install the Ohhana skill, and help me create my first Space template.” Copy it into Muse to start; it triggers the skill’s first-time creator flow (connect MCP, install and validate the skill, pick the Space, sign in and claim a username, template, fictional-data screenshots, submit, status). `/start` carries the matching installer prompt: “Fetch https://ohhana.ai/mcp, install the Ohhana skill, and help me find a Muse Space template.” The page has no sign-in, upload form or username claim. The Account sign-in flow remains available.

M4C screenshots: `/home/hatch/workspace/muse-recipes/m4c-screenshots/` (outside git), covering desktop/mobile home, contribution and canonical detail preview. A future approved deploy must update the web assets/`page-assets.json` and API bundle with the shared renderer. M4C does not merge, deploy or publish a template.

M7 launch hardening and conductor deployment/runbook: [scripts/README.md](scripts/README.md).
`npm run secrets:scan` is part of CI. `npm run smoke:prod` prints the dry-run
account-gated checklist without network access; execution requires explicit flags
and real human sign-in/review/Muse gates. M7 code does not deploy itself from a PR.

## M4D — Ohhana design and submissions

The public brand is Ohhana. Titles use “Ohhana - Muse Spaces built by the community”; the share prompt names ohhana.ai. Service URLs, OAuth issuer/callbacks, and infrastructure names stay on muse-recipes.com until a separate domain migration.

The layout combines Appllama typography and short CSS motion with Ollama restraint: white surfaces, plain navigation, one search, a monospace share prompt, minimal empty states, and no repeated marketing sections. Reduced motion disables animation and smooth scrolling. Instrument Sans is self-hosted with its OFL license.

Account links to `/submissions`, which reads the existing owner-only `GET /api/my/templates` response for versions, submission dates, statuses, review notes/comments, downloads and uses. Draft submission and bundle inspection retain their existing endpoints. The CloudFront page rewrite includes `/submissions`, `/admin`, `/privacy`, and `/terms`; conductor deployment must update that function as well as web assets and shared-renderer API/MCP bundles. No domain migration is part of this pass.

`/admin` is admin-only (the direct M4D instruction takes precedence over the brief's broader reviewer/admin wording). It reuses the review service via current-role-gated `/api/admin/review` routes and adds a published-template list and required-reason takedown. Unpublishing and its creator-visible audit record are atomic; removed templates cannot be resubmitted or approved, and an in-progress publication must finish before takedown. `/review` remains available to reviewers. Existing licensed copies are not revoked. `/privacy` and `/terms` describe implemented data handling, public template licensing, account deletion, and the reporting process.

Reports use `/report` and `/api/reports`, with no email requirement. Signed-in users submit content/privacy/account concerns and read responses; admins resolve them through `/api/admin/reports` and use the existing takedown action. Reports are private, rate limited, included in account exports, and erased by the account purge. Admin resolution records the actor and timestamp.

The username UI follows the Skill v2 contract: `GET /api/account` includes `user.username` (null before claiming), and `POST /api/account/username` accepts `{username}`. It shows server validation/reserved/conflict errors, gates contribution/account entry until a name is claimed, and links claimed creators to `/@username`. Older APIs that omit the field keep their existing account flow during rollout. **Launch dependency:** the separate Skill v2 PR must supply atomic uniqueness/reserved-name enforcement, the account field and endpoint, MCP upload/submit gates, and `/@username` backend/edge routes. This PR does not duplicate that worktree's backend changes.

Deployment scripts now run their asynchronous work inside `main()` so the workflow's `node --import tsx scripts/github-credentials.ts` command works with the CommonJS root package. Local regression tests mock GitHub OIDC and AWS STS, verify credential export and the main-only guard, and load the public smoke entrypoint without deploying.

## Account and submissions

Account in the header goes straight to `/account`: who is signed in under the title, then **Your submitted templates** straight away, one row per template with its thumbnail, name, a coloured status badge, tagline, and one line on where it stands (live version, newest version and whether it was submitted; downloads and uses once it has a link). Manage account and Sign out are at the bottom. `/submissions` is kept as the same page (canonical `/account`). A row opens the manage page, `/account?template=<slug>`. Under the name and status badge are the facts a creator checks first (live version, newest version and its state, the share link), then any Ohhana feedback, then versions, newest first, then screenshots, description, *How it helps*, and activity.

**Only the newest version can be submitted for review**, and only while nothing else of the template is in review. An older draft that a newer version replaced is shown as Superseded ("Replaced by v1.0.1") with no next step. The API enforces the first half: `submit_template` for a version that is not the newest answers 409 `superseded`.

Every row has a thumbnail, live or not: a live template uses its public screenshot thumbnail, and a template with nothing live uses a short-lived private link to its newest version's first screenshot (its cover when it has none), which only its owner can open. The same `thumbnail_url` and `cover_url` are in `/api/my/templates` and the `my_templates` tool.

**Delete template**, at the foot of the manage page in every state, is the one thing done from the page itself, behind a confirmation that says what it does. Deleting (`POST /api/my/templates/delete` or the `delete_template` tool, both needing `confirm: true`, owner only) takes the template off the Ohhana platform at once: the link stops working, it leaves the catalog and the review queue and its owner's list, and its stored files are erased by the hourly cleanup (the request only marks the template deleted: the API and MCP functions cannot delete stored files, and asking again is not an error). Users already using it keep their local copy; the page and its confirmation say exactly that. On a phone each version is one stack: what it is, its images, then its one action across the row. It cannot be undone. Its name is free at once.

**Names are not identities.** A template is identified by its short id (`/s/<short-id>`) and by the `template_id` its owner gets back from `upload_template`; the manifest `slug` is descriptive and need not be unique, across creators or within one account. `upload_template` always makes a new template and never answers that a name is taken; `update_template`, `submit_template`, `fresh_build_check` and `delete_template` take the `template_id`, or the name when the caller has exactly one template of that name.

A template may carry an icon (`assets.icon`). `icon_url` is in the catalog detail and preview, `/api/my/templates`, `/api/account` and `my_templates`, and is shown beside the name on cards, the template page and the manage page, and as the thumbnail in the submissions list. Review comes first for it too: until a version is approved, `icon_url` is a short-lived private link only the owner can open. On approval the version's files are published, the thumbnail worker writes `…/assets/thumbs/icon-256.webp`, and that one path is public through CloudFront; the original icon, like every other original, is not.

Creators manage templates through Muse, so the manage page changes nothing itself: each action opens a dialog that says what will happen and gives a one-line Muse prompt to copy. Review comes first, so nothing is published from the page. Each version has one next step for where it stands: a draft has **Submit for review**; a version in review has none and says it is waiting; a version Ohhana sent back has **Address feedback** (with that feedback at the top of the page, under **Needs revision**); the live, approved version has **Copy link**. **New version** is its own row above the list, and only when no draft or review is outstanding.

Each version shows its own screenshots beside it. Opening a template shows the live version's screenshots, or the latest draft's when nothing is live; pressing a version's images shows that version's. `/api/my/templates` and `my_templates` carry `cover_url` and `screenshots` on every version.

- **Share links are never built in the browser.** Account pages show the `share_url` the API returns, whatever its scheme, so the link scheme has one owner (`shareUrl` in `api/src/catalog/model.ts`).
- **Brief.** The pages read an optional `manifest.brief`: `what_it_does` (text), `how_to_use`, `caveats`, `customization` (lists of plain text). The schema, validator and skill for it are landing separately on `claude/template-brief`; until then no bundle carries one. The template page shows the parts a bundle has under *About this template*. The manage page shows them under *How it helps*; for a bundle without them it derives the customization note from the slot questions and tells the owner which parts are not written yet. Nothing else is invented.
- **Screenshots.** Only the 400px thumbnail of a published screenshot is public (`…/screenshots/thumbs/<name>-400.webp`); originals and the 800px size need a signed-in session. Public pages and the account pages therefore show the 400px thumbnails. `GET /api/account` and `GET /api/my/templates` add `description`, `updated_at`, `thumbnail_url` and `screenshots` for the live version (`null` and empty for drafts and taken-down templates); a template with nothing live shows its owner private, short-lived links instead.
- **No remix wording** on the template, Create or account pages. The licence and attribution are unchanged.

Screenshots, with fixture data shaped like Recipe #1: `docs/qa/account-submissions/`.
