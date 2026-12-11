# Image resizing pipeline

Implementation branch: `codex/image-resize`, based on `origin/main` `a927e9112bd9bf9d16c34fbf75f59a8a89e5cd7e`.

## Investigation and measurements

Production S3 access was declined. No production reads, backfill, mutation or deployment was completed for this brief. Measurements below use the checked-in Apartment Gym Workout assets, not Yash's current production submission.

The account/my-templates path previously called `Products.inspect` for **every version**. Each call downloaded and unpacked the entire bundle, validated/generated content, and wrote original screenshots, cover and icon back to S3 before signing them. Every image delivery also called that same full inspection again. This produced network/CPU/write work during reads and repeated full-size image transfers. Separate existing S3 thumbnail events covered approved screenshots/icons only; draft/in-review originals were served without resizing, covers had no variant, and public APIs predicted thumbnail paths without checking generation readiness. The short 120-second delivery tickets could expire before late lazy loads.

Local measurements (bytes, generated with `npx tsx scripts/measure-images.ts`):

| Image | Original dimensions | PNG bytes | 400 bound WebP | 640 bound WebP | 1080 bound WebP |
| --- | --- | ---: | ---: | ---: | ---: |
| cover.png | 1200 × 630 | 47,750 | 6,610 | 11,180 | 20,360 |
| 01-home.png | 1440 × 900 | 66,708 | 3,694 | 7,746 | 17,420 |
| 02-workouts.png | 1440 × 900 | 77,006 | 3,610 | 7,844 | 18,210 |
| 03-workout-detail.png | 1440 × 900 | 90,074 | 4,498 | 9,704 | 21,632 |
| 04-player.png | 1440 × 1700 | 138,633 | 4,286 | 9,278 | 20,544 |
| 05-exercise-detail.png | 1440 × 1700 | 150,846 | 4,778 | 10,160 | 24,466 |
| 06-tips.png | 1440 × 900 | 98,122 | 4,682 | 10,670 | 26,076 |

Six screenshots: **621,389 bytes original → 25,548 bytes thumbnail (95.9% reduction) / 128,348 bytes web (79.3% reduction)**. Size alone did not explain the repeated archive and S3 work. A 1440 × 1700 portrait becomes 339 × 400 / 542 × 640 / 915 × 1080, preserving its aspect ratio.

## Processing and storage

The existing dedicated ARM64/Linux Sharp worker now listens for immutable `private/templates/.../bundle.oh` and approved `assets/templates/.../bundle.oh` uploads (legacy `.mrec` also supported). It unpacks once and generates screenshot/cover variants within **400, 640, 1080 square bounds**, and **256** for icons, without enlargement. Output WebP tries quality 82/65/45/25 to enforce **100,000 / 200,000 / 350,000 byte** limits; icon limit is 100,000. Input remains PNG/WebP, at most 5 MiB and 40 megapixels, nonanimated. Orientation is applied, metadata is stripped. Resizing is sequential to bound worker memory; timeout is 120 seconds.

Variant paths within each immutable revision:

- Screenshots: `assets/screenshots/thumbs/<name>-400.webp`, `-640.webp`, `-1080.webp`.
- Cover: `assets/thumbs/cover-400.webp`, `-640.webp`, `-1080.webp`.
- Icon: `assets/thumbs/icon-256.webp`.
- Readiness: `images/v1/index.json`, written **last** with dimensions, bytes and metadata, never prompts. A valid index makes retries/backfill no-ops. A corrupt source is excluded and counted; storage failures leave no new index and retry.

Original `.oh` bundles, payloads and original image bytes are preserved for installation/export. Upload notifications handle private variants; manual approval writes the approved bundle, which triggers the public variants. No public prefix is written for a draft/in-review bundle. API/MCP never imports Sharp. ZIP transport was separated from schema/filesystem setup so the bundled worker can cold-start without template-spec paths.

## API contract for oh-account / cards / detail

No submissions-page design or client logic changed. `GET /api/account`, `GET /api/my/templates`, MCP `my_templates` retain `thumbnail_url`, `cover_url`, `icon_url`, `screenshots`, and per-version equivalents. They now use a small index without opening, validating or rewriting a bundle. Each template/version adds `image_status: "pending" | "partial" | "ready"`.

Each screenshot retains `url`, `alt` and adds `caption`, `width`, `height`, `thumbnail_url` (400), `card_url` (640), `web_url` (1080), and `variants: [{size, width, height, bytes, path, url}]`. Account `url` selects the thumbnail, with matching dimensions. Detail/review `url` selects web size. Cover/card selects 640, icon 256. Missing/failed generation yields null top-level image URLs and an empty screenshot list; show the existing placeholder and refetch the account response later. No nonexistent variant URL is guessed and no original is used as a size-heavy fallback.

Private URLs are **15-minute, same-account session-bound delivery tickets**, not shareable S3 presigns. The current session, owner/admin review eligibility and current image index are checked at delivery; other users get 403/404. Image reads use `Cache-Control: private, max-age=60` and `Vary: Cookie, Authorization`. Bundles keep the existing 120-second tickets and no-store behavior; public-detail screenshot tickets also last 15 minutes. Approved image URLs use their public immutable revision and `public, max-age=86400, immutable`; CloudFront/OAC exposes only resized paths, not bundles, indexes or private files. Catalog list reads variant indexes concurrently without fetching prompt payloads and adds thumbnail/cover/icon readiness fields; preview/detail serves the 1080 variant, and server-rendered cards select 400. Existing original file URLs stay protected.

## Backfill plan — NOT RUN; conductor/Yash approval required

After conductor deploys the worker, API and scoped S3/CDN permissions together, run a read-only plan (omit `--execute`):

```sh
npx tsx scripts/backfill-images.ts --table muse-recipes-prod --bucket muse-recipes-assets-prod --function muse-recipes-prod-thumbnails --region us-west-1
```

Use `--slug <actual-record-slug>` to scope to Yash's current submission (new template records may have a generated suffix; do not assume the old deleted slug). The plan enumerates current immutable private bundles plus only approved/live public bundles. It does not invoke the worker or rewrite objects. Without any configuration the script makes zero AWS calls.

Only after separate conductor/Yash approval, add `--execute --approved-production`. This invokes the existing worker with each bundle event and verifies that an index exists afterward. Valid indexes skip all writes inside the worker; missing/corrupt indexes are repaired. No template status, ownership, review decision, original bundle or original image is changed. Since legacy 400px paths already existed, conductor should invalidate the affected public `assets/.../thumbs/*` CDN paths after a backfill to refresh old cached thumbnail bytes. Do not invalidate original/install files.

Required operator access: DynamoDB read/scan, S3 head on candidate bundles/indexes, Lambda invoke on the image worker. The worker policy is scoped to private/public template bundle reads, variant/index writes and existing legacy thumbnail inputs; no secrets or account mutation permissions.

## Validation

Tests cover actual WebP encoding, aspect/no-upscale/EXIF/byte caps, index-last publication, corrupt images/storage failure, retry idempotency, account reads without archive I/O or writes, owner/reviewer/other-user boundaries before approval, public fields after manual approval, exact OAC paths, production backfill guard, and a real bundled worker cold-start. Run `npm run ci` for secrets scan, lint/format, all workspace type checks and tests, CDK synth and production web build.

Final local verification: `npm run ci` passed (647 tests: infra 140, web 89, auth 106, API 185, MCP 20, template-spec 107), secrets scan 372 files / zero findings, lint/format, all type checks, CDK synth and production web build. No deploy or production backfill performed.

## Files changed

```text
api/src/catalog/model.ts
api/src/catalog/preview.ts
api/src/catalog/runtime.ts
api/src/catalog/service.ts
api/src/catalog/store.ts
api/src/product/delivery.ts
api/src/product/routes.ts
api/src/product/service.ts
api/src/product/thumbnails.ts
api/src/thumbnail/bundle-images.ts
api/src/thumbnail/handler.ts
api/src/thumbnail/image-index.ts
api/src/thumbnail/resize.ts
api/test/image-backfill.test.ts
api/test/image-pipeline.test.ts
api/test/products.test.ts
api/test/support/products.ts
docs/image-resize.md
infra/lib/edge.ts
infra/lib/thumbnails.ts
infra/test/edge.test.ts
infra/test/image-pipeline.test.ts
infra/test/launch.test.ts
infra/test/storage.test.ts
mcp/src/handler.ts
scripts/backfill-images.ts
scripts/measure-images.ts
template-spec/cli/src/archive.ts
template-spec/cli/src/transport.ts
template-spec/cli/src/validate.ts
template-spec/package.json
web/site/catalog.ts
web/site/render.ts
```
