# Signed-in installs and harvest controls

Decision: public discovery, Google sign-in to use/install, username only to publish. Skill 2.0.4 and the corrected GET `/mcp` instructions use this contract.

## Access and delivery

- List/search, discovery pages, `/api/templates/:slug/preview`, skill/version checks, and metadata-only update checks stay public. Unlisted pages remain accessible by slug and `noindex`; discovery excludes them.
- MCP `get_template`/`use_template`, full API detail, and bundle issuance require `recipes:install` and a current account/session. Anonymous requests receive HTTP 401 `missing_token` with OAuth discovery. Browser download navigation redirects to Google sign-in and returns to the download.
- Public HTML and preview JSON exclude the master prompt, complete specification, slot defaults, and original asset paths. The copy prompt connects Muse and asks it to fetch the authenticated template.
- Bundles and original screenshots use a distinct signed JWT type, account binding, and 120-second expiry. Redemption requires a current session for that same account. API and MCP token audiences are independently verified. Tickets cannot substitute for access tokens. Takedown/rejection is checked again at redemption.
- Delivery streams through the existing MCP Function URL so 25 MB bundles do not hit the buffered response ceiling. It never redirects to S3. CloudFront disables delivery caching and forwards authentication. Its bucket policy permits only generated 400-pixel discovery thumbnails; old original-asset URLs reach the protected handler.
- Local UUID receipts retain their format. Signed-in users can register/complete without sending answers or claiming a username. Legacy anonymous receipts are claimed atomically and preserve completion deduplication. New local receipts count once per account/template. Account-sync records remain separate and share the count marker. Account deletion retires claimed receipts without retaining account identity.

## Limits and detection

Direct-origin requests use the platform connection address. Only connections from AWS-published `CLOUDFRONT_ORIGIN_FACING` ranges may use the appended viewer address; earlier caller-supplied forwarding values are ignored. The checked-in range snapshot comes from https://ip-ranges.amazonaws.com/ip-ranges.json and needs refreshing when AWS changes these ranges. Unknown proxies fall back to a shared connection budget. Both IP and account budgets apply when an account is present. Network budgets may group people behind proxies/NAT; monitor false positives.

| Activity | Limit |
| --- | --- |
| Reads, lists, searches | 180/IP/minute and 120/account/minute |
| Install/update operations | 30/IP/minute and 30/account/minute |
| Distinct template slugs, including guessed/missing slugs and update checks | 120/IP/hour and 120/account/hour |
| Bundle redemptions | 60/IP/hour and 60/account/hour |
| Missing template probes | 20/IP/minute; page requests also apply the account budget |
| List pages / update-check batch | 50 items |

DynamoDB conditional counters and transactional distinct-slug markers enforce limits across Lambda instances. Repeated work on the same template consumes one distinct-slug allowance. Failure is closed if storage is unavailable. Responses use HTTP 429 with `Retry-After`; no CAPTCHA is added to normal MCP use.

`harvest_detected` logs contain a pattern and an hourly rotating actor digest, never raw account IDs, IPs, slugs, tokens, or tickets. The `muse-recipes-prod-harvest-detected` alarm routes through the existing SNS alarm topic. Email delivery still depends on its existing confirmed subscription.

Already present: private S3 buckets, no asset listing, list pagination caps, no account export endpoint, listed-only sitemap, unlisted noindex, report/takedown flow. Added here: dual identity budgets, distinct/missing-slug and bundle-volume detection, account-bound delivery, public-content gating, and service-access terms.

## Verification and remaining risks

Tests cover anonymous denial, public discovery, unlisted authenticated access without username, byte delivery, expiry, another account, revoked session, takedown, legacy receipts, per-account deduplication, normal repeated installs, and distributed limits. Infrastructure tests verify the protected routes, thumbnail-only S3 policy, streaming URL, and alarm wiring.

Live verification must distinguish public checks from authenticated checks. Do not claim Google sign-in, cross-account denial, or actual downloads were verified live without two genuine authenticated test sessions. Do not paste credentials into reports.

These controls protect access to this service, not copies already obtained. A signed-in person can save or redistribute content, take screenshots, or run multiple accounts/proxies. Discovery thumbnails and descriptive metadata are public. Previously public prompts may remain in caches or copies outside Ohhana. CC BY permits reuse and redistribution with attribution; service terms do not revoke those rights. See the [CC BY 4.0 deed](https://creativecommons.org/licenses/by/4.0/).

A client fetching bundle URLs must retain its account authorization or use its signed-in browser session; a bare URL cannot work in another downloader. MCP template instructions are returned inline after the connection's sign-in, so ordinary installs do not need a second browser sign-in. Rate windows and catalog-build traffic will need tuning as the catalog grows. This is neither DRM nor prevention of all competing catalogs.

Deployment uses the existing main-only workflow, including site upload and CloudFront invalidation. Build-time public discovery can fall back once to the old API during rollout, with an explicit local discovery allowlist; it does not fall back on 401 responses.
