# Signed-in production smoke

This checks the deployed web cookie session, username claim form, submissions
page, rating controls, upload presign contract and review queue. It uses two
operator-owned Chrome profiles through loopback Chrome DevTools Protocol (CDP).
No new dependencies, OAuth client registrations, copied cookies or bearer tokens
are needed. The script never receives Google passwords or exports browser state.

## What can run unattended

From the repository root, on Node 22.12 or newer:

```sh
npm ci
node --import tsx scripts/signed-in-smoke.ts
npm run test --workspace api -- test/signed-in-smoke.test.ts test/smoke-browser.test.ts
npm run typecheck
node --import tsx scripts/public-smoke.ts
```

The default signed-in smoke is a network-free plan. Its tests use local fixtures;
they are not evidence of live signed-in success. `public-smoke.ts` performs public
reads and MCP initialization only; it does not prove Google sign-in or account
flows. If Node requires the environment proxy, prefix the public command with
`NODE_USE_ENV_PROXY=1` on a Node version supporting that option.

## What needs the conductor and Google sign-in

Do not run `--execute` until the conductor explicitly approves the production
run. All commands below are instructions for that approved run, not unattended
checks. Use a local workstation with a visible Chrome and the repository checkout.

Prepare a dedicated ordinary-user Google test account. To cover a **first claim**,
its Ohhana username must still be null. To cover a **successful rating**, its
Ohhana account must be at least 24 hours old and the chosen published template
must belong to someone else. An install is not required by the current rating
API. Choose the actual rating deliberately; it is public and persists. A new
account can test the denial path with `rating.expected: "ineligible"`, then run
again after 24 hours with `"eligible"`. That first run does not prove rating writes.

Yash signs into the second browser with an existing reviewer or admin account.
An admin is needed for successful `/admin` and `/api/admin/review` reads. A reviewer
can read `/review` and `/api/review`; the smoke also verifies admin-API denial and
records that admin success remains untested. A plain user fails the review step.
This script cannot grant roles. A reviewer without a username must claim their
own username separately before their review page can load.

Start two visible Chrome processes with **new, private profiles**, on the same
workstation as the smoke. Do not point the script at a personal browser profile.
Linux example (replace `google-chrome` with your Chrome executable if necessary):

```sh
umask 077
SMOKE_PRIVATE_DIR=$(mktemp -d "${TMPDIR:-/tmp}/ohhana-signed-in.XXXXXX")
printf '%s\n' "$SMOKE_PRIVATE_DIR"
google-chrome --user-data-dir="$SMOKE_PRIVATE_DIR/test-browser" --remote-debugging-address=127.0.0.1 --remote-debugging-port=9222 about:blank
```

In a second terminal, using the same printed directory path:

```sh
google-chrome --user-data-dir=/absolute/private/directory/reviewer-browser --remote-debugging-address=127.0.0.1 --remote-debugging-port=9223 about:blank
```

On macOS, the executable is typically
`/Applications/Google Chrome.app/Contents/MacOS/Google Chrome`. Google may decline
sign-in in an automated/debug browser; if it does, stop and report that gate. Do
not bypass Google's checks. The debug ports must remain loopback-only.

Create `/absolute/private/directory/signed-in-smoke.json` (outside the repository,
mode 0600); replace both emails, the username and published template slug:

```json
{
  "origin": "https://ohhana.ai",
  "browser": "http://127.0.0.1:9222",
  "reviewerBrowser": "http://127.0.0.1:9223",
  "testEmail": "test-account@example.com",
  "reviewerEmail": "yash-account@example.com",
  "username": "ohhana_smoke_20261210",
  "rating": { "slug": "apartment-gym-workout", "stars": 4, "expected": "eligible" },
  "evidenceFile": "/absolute/private/directory/new-evidence.json"
}
```

After conductor approval:

```sh
node --import tsx scripts/signed-in-smoke.ts --execute --config /absolute/private/directory/signed-in-smoke.json
```

Type `RUN https://ohhana.ai`, then complete Google sign-in in the newly opened
test tab and type `SIGNED IN`. The script verifies the configured email and an
ordinary user role before any product write. It prompts before permanently
claiming the configured username (`CLAIM <username>`), creating an upload
reservation (`PRESIGN`), and saving a rating (`RATE <stars>`). Finally, sign in
as Yash in the second browser and type `SIGNED IN` for the queue read. No review
decisions are submitted. An incorrect confirmation stops the script.

Presign creates one private upload reservation (15-minute URL, 24-hour row TTL)
and consumes upload quota. The signed POST fields are checked in memory and never
saved; no S3 upload happens. `/submissions` compares titles and version counts
against the owner's API; an empty account proves only its empty state. Existing
usernames skip the irreversible claim and record that limitation. Rate denial
mode verifies the disabled UI and the server's `rating_ineligible` response.

The exclusive mode-0600 evidence file contains step outcomes, counts and coverage
limitations, not emails, cookies, queue contents or presigned credentials. It
records partial progress and failure; it refuses to overwrite an earlier run.
The smoke closes its two tabs when done. Browser profiles retain signed-in state;
quit both dedicated browsers and remove the private profiles after the run.
Username/rating writes are not undone; no role changes or cleanup of production
records are automated. Inspect evidence and account state before rerunning.

This smoke does not publish, build a Muse Space, prove Google refresh/logout,
upload bytes, or approve a submission. The existing separately approved
`npm run smoke:prod -- --execute --config /private/m7-smoke.json` covers the
upload/publish/install/update/rollback workflow with its own human gates.

These are scripts/tests only. No deployment is required to use the new harness;
the conductor merges its PR. Report local and CI results separately from live
signed-in evidence, and retain any first-claim/rating/admin limitations.
