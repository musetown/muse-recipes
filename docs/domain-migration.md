# Ohhana domain migration — Dec 10 launch

Implementation is on `codex/ohhana-domain-migration`. **Do not merge or deploy production infrastructure until conductor audit.** Main pushes trigger production deployment. No production resources, secrets, Google settings  were changed by this task.

## Verified AWS inventory

Read-only inspection using profile `zeko-muse` confirmed account **567263579812**. Regional resources remain **us-west-1**; CloudFront certificates remain **us-east-1**. Resource names, DynamoDB data, S3 buckets, SSM paths and Google client identity stay stable.

| Item | Verified value |
| --- | --- |
| Registrar | Amazon Registrar, Inc.; `ohhana.ai` status ACTIVE |
| New public hosted zone | `Z08194902QM16KUJGDA44` (`ohhana.ai`) |
| Existing public hosted zone | `Z01978743J28S7B9KI0OL` (`muse-recipes.com`) |
| Existing CloudFront distribution | `EI13576FJZEHC` |
| CloudFront DNS target | `d1uqx3ahlmsml4.cloudfront.net` |
| CloudFront alias target hosted zone | `Z2FDTNDATAQYW2` |
| Existing certificate | `arn:aws:acm:us-east-1:567263579812:certificate/c13302ef-e59b-4a75-b3b4-3bba1782e715` — ISSUED |

Registrar nameservers match the new zone: `ns-162.awsdns-20.com`, `ns-832.awsdns-40.net`, `ns-1065.awsdns-05.org`, `ns-2014.awsdns-59.co.uk`. No registrar transfer or external DNS provider is needed. The new zone currently contains only NS and SOA: no site or certificate-validation records. The existing distribution currently has only the two legacy aliases.

## Launch blockers and owners

- **Conductor:** audit and authorize the production cutover before merging; merge triggers deployment. Set repository variable `OHHANA_HOSTED_ZONE_ID=Z08194902QM16KUJGDA44` first. The workflow fails before deployment if it is absent.
- **Google OAuth — resolved by user:** the existing client now has the Ohhana redirect URI and origin; consent app name is **Ohhana**. Retain the setup reference below for audit/rollback. The secret was not read. Live sign-in still needs post-cutover verification.
- **Admin/report integration:** per the latest user instruction, takedowns use `/admin` and the in-site report flow only. No takedown mailbox, MX records or email setup are required. This branch's base has `/review` but no `/admin` or report submission API. The parallel M4D brief owns `/admin` and takedown actions; the conductor must integrate and verify the report flow before launch. Until that integration, public report copy states that reporting is unavailable rather than linking to a missing endpoint.
- **Conductor:** new TLS issuance, aliases, DNS, issuer switch, live Google/MCP sign-in and rollback verification await the authorized deployment. An Ohhana certificate has not yet been requested. CloudFormation will create the exact validation CNAMEs in the verified zones; their random labels cannot be known before issuance.

## Google Console steps (before cutover)

1. Open [Google Auth Platform clients](https://console.cloud.google.com/auth/clients) in the project owning client `970109336092-js5qb07r4sbri2b01f2evlejakt84tbg.apps.googleusercontent.com`. If necessary use **APIs & Services → Credentials → OAuth 2.0 Client IDs** to find it. Confirm the complete ID before editing.
2. Under **Authorized redirect URIs**, add exactly `https://ohhana.ai/api/auth/google/callback` (HTTPS, no trailing slash). Keep `https://muse-recipes.com/api/auth/google/callback` during rollback coverage.
3. In [Google Auth Platform branding](https://console.cloud.google.com/auth/branding), add `ohhana.ai` to authorized domains and update the homepage and any configured policy URLs to existing Ohhana pages. Complete ownership verification if requested. Do not invent missing policy pages.
4. Save and allow propagation. This server-side OAuth flow does not require a new JavaScript origin; if the client already uses authorized JavaScript origins elsewhere, add `https://ohhana.ai` only for that browser integration.
5. Keep the same client ID and SSM SecureString `/muse-recipes/prod/auth/google-client-secret` in us-west-1. Do not rotate or paste the secret. After cutover, test sign-in from a fresh browser session, refresh, logout, and MCP authorization.

Google requires the callback to [match the authorized redirect URI exactly](https://developers.google.com/identity/protocols/oauth2/web-server). The edge redirect cannot repair a `redirect_uri_mismatch`.

## DNS and certificates

The main stack adds these records to `Z08194902QM16KUJGDA44`:

| Name | Type | Alias DNS target | Alias hosted zone | Evaluate target health |
| --- | --- | --- | --- | --- |
| `ohhana.ai.` | A | `d1uqx3ahlmsml4.cloudfront.net.` | `Z2FDTNDATAQYW2` | false |
| `ohhana.ai.` | AAAA | `d1uqx3ahlmsml4.cloudfront.net.` | `Z2FDTNDATAQYW2` | false |
| `www.ohhana.ai.` | A | `d1uqx3ahlmsml4.cloudfront.net.` | `Z2FDTNDATAQYW2` | false |
| `www.ohhana.ai.` | AAAA | `d1uqx3ahlmsml4.cloudfront.net.` | `Z2FDTNDATAQYW2` | false |

Keep the four existing legacy A/AAAA aliases unchanged. CloudFront stays the same distribution, with aliases `ohhana.ai`, `www.ohhana.ai`, `muse-recipes.com`, `www.muse-recipes.com` and a new certificate covering all four exact names. The certificate stack preserves the legacy certificate and its original output so deploying the certificate phase cannot invalidate the still-deployed main stack. It adds `OhhanaCertificate` rather than replacing the in-use certificate. [CloudFormation DNS validation](https://docs.aws.amazon.com/AWSCloudFormation/latest/TemplateReference/aws-resource-certificatemanager-certificate.html) writes ACM validation CNAMEs to each domain's own hosted zone. Keep them for renewal.

`HostedZoneId` continues to mean the legacy zone; **never overwrite it with the Ohhana zone ID**. The new required parameter is `OhhanaHostedZoneId`. Neither stack creates a duplicate zone.

## Audited deployment sequence

1. Confirm the user-reported Google update and integrate the admin/report flow. Confirm the above account, delegation, distribution and stack inventory again. Preserve configured alert recipients, cost monitor setting, GitHub provider ownership and MCP concurrency using `scripts/deploy-settings.ts` as the existing workflow does.
2. Set GitHub repository variable `OHHANA_HOSTED_ZONE_ID=Z08194902QM16KUJGDA44`. Keep `AWS_ACCOUNT_ID` and `AWS_DEPLOY_ROLE_ARN` as documented in `scripts/README.md`. Before the first cutover, leave `MUSE_CATALOG_ORIGIN` unset (or set it to `https://muse-recipes.com`): a build against Ohhana would fail because the new origin does not exist yet. Rendered canonical and API/MCP URLs already use Ohhana regardless of the catalog-fetch source.
3. Run `npm run ci` and inspect the synthesized infrastructure diff. Expect one added certificate, four added DNS records, an updated certificate reference/four aliases/redirect function, the issuer and upload CORS changes. Existing buckets, table, old DNS records and certificate must keep their logical and physical identities.
4. After conductor audit, deploy **MuseRecipesProdCert first**, in us-east-1, explicitly passing `--parameters MuseRecipesProdCert:OhhanaHostedZoneId=Z08194902QM16KUJGDA44`. Preserve the stored `HostedZoneId=Z01978743J28S7B9KI0OL`. Wait for stack completion and the new certificate to be ISSUED. The workflow passes the new parameter explicitly. Never deploy all stacks together.
5. Deploy **MuseRecipesProd** in us-west-1, then **MuseRecipesProdGlobal** in us-east-1, using the existing workflow's preserved context arguments. The main update cuts over the aliases, redirect function, DNS, auth/API/MCP issuer and S3 upload CORS. CloudFormation updates are not atomic: allow a maintenance window and restart any in-flight sign-ins.
6. Upload the fresh site build and invalidate the distribution using the existing `deploy:site` workflow step. Wait for CloudFront deployment/invalidations and public DNS propagation. Set optional `MUSE_CATALOG_ORIGIN=https://ohhana.ai` for subsequent builds.
7. Run `npm run smoke:domain` and `npm run smoke:prod` only as appropriate: **the latter is the existing product-smoke planner, not authorization for production writes**. Run `node --import tsx scripts/public-smoke.ts` for read-only service probes. Manually verify fresh Google login/session/refresh/logout, catalog reads, same-origin upload, and an actual MCP client's discovery/consent/token/tool/refresh flow against `https://ohhana.ai/mcp`.

## Compatibility and rollback

Every legacy host and `www.ohhana.ai` receives a 301 to the fixed `https://ohhana.ai` origin with its path and query values preserved, before static page rewrites. The function is attached to every cache behavior, including API, MCP and OAuth discovery. Existing page URLs remain usable. HTTP follows the existing CloudFront HTTPS policy; use HTTPS for API/MCP clients.

Host-only cookies cannot migrate across these domains. Existing browser users must sign in again. OAuth issuer and resource audiences change to `https://ohhana.ai` and `https://ohhana.ai/mcp` (or `/api`); reconnect existing Muse/MCP clients using the new URL. Do not rely on a 301 to carry POST bodies or bearer credentials across origins. In-flight legacy Google callbacks cannot recover their old host-only transaction cookie after redirect; start a fresh login on Ohhana.

If sign-in, TLS or routing fails, stop the rollout. Roll back the main stack and site to the audited pre-migration revision and its original issuer/CORS/redirect behavior, keeping the original Google callback registered. The legacy certificate and DNS records are preserved specifically for this. Leave the new certificate stack in place while rolling back main; do not delete an attached certificate. Fresh Ohhana sessions will need another sign-in on the legacy origin. Previously cached 301s can outlive server rollback, so verify with a fresh browser and notify affected clients. Do not delete zones, buckets, account data or SSM secrets during rollback.
