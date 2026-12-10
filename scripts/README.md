# Launch operations

For the Ohhana cutover, follow [the domain migration runbook](../docs/domain-migration.md). It supersedes the original M7 domain inputs below. Takedowns use `/admin` and the in-site report flow; no takedown email setup is required.

This milestone is code only. Do not run these against production while reviewing
M7. The conductor installs the IAM role, merges/deploys, and runs account-gated
smokes. Recipe #1 screenshots and fresh-paste verification remain separate gates.

## First deployment and workflow activation (exact order)

1. Check out the reviewed M7 commit. Run `npm ci` and `npm run ci`.
2. With the conductor's existing deployment identity, inspect the existing
   GitHub OIDC provider (`token.actions.githubusercontent.com`). The CDK code
   imports it by default so it does not conflict with another project. Only if
   absent, pass `-c muse-recipes:createGithubProvider=true` on this and subsequent
   manual synth/deploys. Do not delete or replace an existing provider.
3. Recover the **current** `alertEmail`, MCP reserved concurrency (possibly
   `null`), and cost-allocation-tag flag from the deployed templates. Preserve
   them; defaults must not remove subscriptions or request unavailable concurrency.
   The workflow's `deploy-settings.ts` does this and fails if both regional
   email subscriptions are not configured consistently. SNS email confirmation
   is still an operator gate; template wiring cannot prove it was confirmed.
4. **Build before deploying**:
   `MUSE_CATALOG_ORIGIN=https://muse-recipes.com npm run build` for the first domain cutover; use `https://ohhana.ai` after cutover.
   This reads the real catalog and fails on errors; it never substitutes a sample.
   `deploy:site` does not build and can otherwise upload stale `dist` files.
5. Deploy **individually**, in this order, from `infra/`, carrying the settings
   above on every command:
   - `npx cdk deploy MuseRecipesProdCert --exclusively --method direct --parameters MuseRecipesProdCert:OhhanaHostedZoneId=Z08194902QM16KUJGDA44`
   - `npx cdk deploy MuseRecipesProd --exclusively --method direct`
   - `npx cdk deploy MuseRecipesProdGlobal --exclusively --method direct`
   Do not use `cdk deploy --all` (known CLI deserialization failure). The main
   stack installs `muse-recipes-prod-github-deploy`, the thumbnail function, S3
   notifications and the updated API bundle. The OIDC role **must exist before
   the first workflow deployment**. No bootstrap/credential changes are automated.
6. Run `npm run deploy:site --workspace web -- --execute` from the root. It
   uploads hashed assets first, then pages/`page-assets.json`, then requests the
   CloudFront invalidation. Shared SSR renderer and web assets ship together.
7. Set GitHub repository variables `OHHANA_HOSTED_ZONE_ID=Z08194902QM16KUJGDA44`, `AWS_ACCOUNT_ID` and `AWS_DEPLOY_ROLE_ARN`
   (the `GithubDeployRoleArn` stack output). These are identifiers, not keys.
   If the conductor bootstraps M7 before merging, the merge push can perform
   steps 4–6 automatically. If merged first, leave the workflow failing closed
   until the role/variables are installed, then rerun the failed main workflow.
8. The workflow runs public read/initialize checks only (`public-smoke.ts`).
   It has no credentials for application accounts and performs no product writes.
   Run the separate human-gated smoke below after deploy; do not claim Google
   sign-in, actual Muse builds, updates or rollback were verified by public checks.

GitHub uses immutable subjects for this repository (confirmed through its Actions OIDC API).
The OIDC trust accepts only `repo:musetown@366251900/muse-recipes@1487732744:ref:refs/heads/main` and
`aud=sts.amazonaws.com`. Both workflow jobs also check push/main/repository, and
only the deployment job requests an ID token. Failed CI prevents deployment.
The role makes direct CloudFormation calls scoped to exactly three stack ARNs;
it cannot assume the account-wide CDK deploy/file-publishing roles. It can write
only `muse-recipes/` in the existing two regional bootstrap buckets and the site
bucket, plus invalidate this distribution. `iam:PassRole` names only the two
existing CDK CloudFormation execution roles, restricted to the CloudFormation
service. No runtime SSM secrets, user-content bucket, direct Lambda mutations,
IAM administration or wildcard resource grant is added to the GitHub role.

**Inherited trust boundary:** CloudFormation still uses the operator's existing
bootstrap execution roles. Their permissions govern resources inside these three
stacks; a malicious main-branch template can exercise those permissions. This
change does not claim to restrict or replace those pre-existing roles. Review main
changes and protect the branch. Restricting bootstrap execution policies is a
separate account-level change, not performed here. S3 bootstrap `ListBucket` is
metadata-only for the two named buckets; object reads/writes are prefix-scoped.

Rollback a release by reverting to a previously validated commit on main and
letting this same pipeline rebuild/redeploy it. The workflow never deletes a
stack, rolls back data, or automatically retries account mutations. If stack/site
upload/smoke fails, it fails visibly and the conductor investigates before retry.

## Human-gated product smoke

`npm run smoke:prod` is a dry run: it makes **zero network requests**, reads no
credentials and changes nothing. Execution is explicitly opt-in:

```
npm run smoke:prod -- --execute --config /private/m7-smoke.json
```

Configuration (keep outside the repository):

```
{
  "origin": "https://ohhana.ai",
  "firstBundle": "/private/reviewed-first.mrec",
  "nextBundle": "/private/reviewed-next.mrec",
  "evidenceFile": "/private/new-m7-evidence.json"
}
```

Use two genuinely reviewed, publishable, increasing versions of the same template,
with the creator's `public_creator_id` as author. No generated catalog entries,
placeholder screenshots, forged verification, temporary reviewer role grants or
bypassed account-age rules. The script refuses invalid bundles and pre-existing
installs. It does **not** remove published content or undo counters afterwards.

Run locally where the printed browser sign-in links can return to `127.0.0.1`.
Three Google/consent sign-ins use registered public clients with PKCE and state:
creator (MCP), Yash/reviewer (API), separate installer/rater (MCP, account at least
24 hours old, not the creator). Tokens are memory-only and never logged. Sign-in
must finish within ten minutes; access tokens last one hour. If a token expires or
a check fails, stop and inspect account/template state before restarting; this is
not a blind retry tool.

The script saves a draft by presigned multipart POST, submits it, reads the review
queue/detail and waits for a typed approval after you inspect **every** checklist
item, signed screenshot previews and injection flags. Approval publishes. It then
installs via MCP, waits for a real Muse build before `complete`, and rates. It
repeats review for the next version, prepares update/rollback, and waits for a
confirmed data-preserving Muse application before each `confirm`. Rollback must
restore and pin the original version. No script can prove a remote Muse Space was
changed; the human gates are required evidence, not automated success claims.

The evidence file is created exclusively with mode 0600; it contains private
review content and expiring preview URLs (no OAuth tokens). Keep it private and
remove it when no longer needed. If approval or preservation is uncertain, stop.

## Thumbnails, status and scanning

S3 notifications cover PNG/WebP under `assets/templates/`. The handler accepts
only approved immutable revision screenshot paths and ignores drafts and its own
`thumbs/` output. It validates event size, actual S3 length, bounded streamed bytes,
image format, animation and decoded pixel count, then emits 400/800 WebP variants
without enlargement or metadata. Invalid inputs are rejected without retry loops;
transient storage errors retry. Duplicate notifications overwrite deterministic
keys safely. A missing original is ignored. Frontend lists use thumbnails and
fall back to the original if processing is pending/rejected; detail pages retain
originals. Drafts stay inaccessible through CloudFront.

Sharp is locked separately in `infra/thumbnail-runtime/package-lock.json`; CDK
bundles its native Linux ARM64/glibc runtime with `npm ci --os=linux --cpu=arm64
--libc=glibc --ignore-scripts`. The root install is native to the test host. No
Docker, resizing service or new bucket is needed. Follow [Sharp's cross-platform
installation guidance](https://sharp.pixelplumbing.com/install/#cross-platform)
when updating both lockfiles.

The `.mrec` write contract retains its stricter 25 MiB compressed/expanded ceiling
(vs 35 MiB platform allowance), 12 screenshots, PNG/WebP only, 2 MiB per bundle
screenshot, 200 KiB prompt/spec, 5 MiB skill limit. Direct POST accepts only ZIP
bundles, an exact owner-private key and byte length for 15 minutes. JPEG/raw-file
uploads are intentionally not a second write contract. Approved originals and
thumbs cache for a day under immutable revision paths.

`/status` performs bounded browser checks of catalog, OAuth metadata and MCP
initialize, shows unknown before checks/without JS and degraded on failure, and
reports the time of the check. It does not claim Google authentication or writes
are healthy. Footer, status, and template pages link to `/report`; signed-in reports
are private to the reporter and administrators. `/admin` handles responses and
takedowns. No takedown mailbox is required.

`npm run secrets:scan` checks tracked and unignored new files for common credential
formats and assigned secrets, redacting matches. CI and main deployment both run
it. Exact file/value exceptions document the public M5 test signing key and the
SSM signing-key **path**, not its value. This is a working-tree pattern scan, not
a proof that arbitrary secrets or historical commits are clean. Never add broad
folder exclusions to make a finding disappear.
