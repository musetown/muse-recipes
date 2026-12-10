# Validation rules — template format 1.0

What `ohhana validate <template-dir>` checks. The same rules run on the platform at upload (M5). A local pass does not guarantee a platform pass if the bundle changed in between.

The executable form of every rule is in `template-spec/cli/src/validate.ts`; each has tests in `template-spec/cli/test/validate.test.ts`, run against a template that is not a workout app. The rules are generic: none knows what kind of Space a template describes.

## Result

| Result | Meaning | Exit code |
| --- | --- | --- |
| `PASS` | Valid and publishable. | 0 |
| `DRAFT` | Valid, but cannot publish (rule L12). | 0, or 1 with `--publish` |
| `FAIL` | At least one error. | 1 |

Findings have three severities. An **error** fails validation. A **draft** finding leaves the bundle valid but unpublishable. A **warning** is for the human reviewer and blocks nothing.

Errors caused only by screenshots that are declared in the manifest but are not in the bundle are grouped under **SCREENSHOT BLOCKER**, so a template waiting on real screenshots reads differently from a broken one. They are still errors.

## Order

1. **Schema.** If the manifest does not match `template-1.0.json`, validation stops there: a manifest of unknown shape cannot be linted.
2. **Generation check**, **lint L01–L15**, **integrity**, **privacy scan**, **prompt-injection scan**, all reported together.

Lint reads `prompt.txt` and `template.md` as submitted. Where one is missing it lints what the manifest would generate, and the missing file is its own error.

## Schema — `SCHEMA`

`manifest.json` parses, matches `template-spec/schema/template-1.0.json`, and has no unknown field anywhere (closed schema). `template_format_version` is `1.0.x`. Covers required fields, types, the slug and id patterns, SemVer, the category list, and the licence list.

Also `META`: `id` is `template:<slug>`; `spec.app.name` equals `name`; `updated_at` is not before `created_at`.

## Generation check — `GENERATION`, `SKILL`

- `prompt.txt` and `template.md` exist and are byte-identical to what `ohhana build` generates from the manifest. A hand-edited or stale file fails, and the message gives the first differing line.
- `skill.md` exists and its SHA-256 matches an approved release in `template-spec/skill/versions.json` compatible with the template format. New builds embed the current release; later skill updates do not invalidate an approved embedded skill.
- `spec.playbook` is required: concrete install, build, operate, update, do-not-change and troubleshooting instructions. The generated Template Skill section in both prompt and recipe must match the manifest, including derived slot questions/defaults, checklist and screenshot references.

## Lint

| Rule | Fails when |
| --- | --- |
| **L01** | The set of slots differs between `manifest.json`, `prompt.txt` and the "Make it yours" section of `template.md`, in count or in name; or the count stated in the prompt's `CUSTOMIZATION SLOTS (n)` heading is not the manifest's. |
| **L02** | A `{{...}}` token in `prompt.txt`, or in any `spec` or `ambiguities` text, is not a declared slot; a declared slot never appears in `prompt.txt`; a slot id is declared twice; a slot's `placeholder` is not `{{<id>}}`. |
| **L03** | The prompt block in `template.md` is not `prompt.txt` byte for byte. |
| **L04** | A collection item lacks a value for a required field of its collection, or the value is empty; a value has the wrong type for its field (`text`, `list`, `refs`); an item carries a value for a field the collection does not declare; a collection, field or item id is repeated. |
| **L05** | A `refs` field has no `ref_collection`, or names one that does not exist; a reference names an item that does not exist; an item of a collection with `standalone: false` is referenced by nothing. |
| **L06** | Fewer than 6 or more than 12 screenshots are in the bundle; a view in `spec.views` appears in no screenshot that is in the bundle; a screenshot names a view that does not exist; a label in `spec.app.tabs` has no `tab` view with that title; a view id is repeated. |
| **L07** | A `value` in `spec.design_tokens` (`colors`, `typography`, `metrics`) does not appear in `prompt.txt`. |
| **L08** | A real date appears in `name`, `tagline`, `description`, `brief`, `tags`, `slots`, `ambiguities`, `spec`, or an asset's `alt`/`caption`. Recognised: `YYYY-MM-DD`, `M/D/YYYY`, and month-name dates. The one exception is the `example` of an `override_map` slot. An `override_map` slot whose `default` is not empty also fails: overrides ship empty. Metadata dates (`created_at`, `changelog`, `verification`) are not content and are not scanned. |
| **L09** | A personal-data pattern appears in any string in the manifest: phone number, street address, honorific + name, social handle, private-host URL, or a secret/API-key shape. |
| **L10** | An ambiguity has no `resolution`; a `resolved` one lacks `resolved_value` or `reason`; a `user_choice_at_install` one points at a slot that is not declared, or has neither a `slot` nor a `prompt_question`; an ambiguity id is repeated. |
| **L11** | The newest changelog entry is not for `version`; entries are not newest-first with strictly increasing versions; a `breaking` entry sits on a minor or patch bump; a major bump's entry is not `breaking`; an entry is dated before the version it follows. Warning: a `feature` entry on a patch bump. |
| **L12** | **Draft:** no fresh-paste test is recorded; or the score is below 80; or a failed check is in a critical category (`builds`, `starts_empty`, `content`, `behaviour`). **Error:** the record is half-filled; a score is claimed with no recorded run; `grade` does not match the score; `fidelity_score` is not the weighted sum of `scores` (30/30/20/20); `failed_checks` names a check that is not in `spec.checklist`. |
| **L13** | A size limit is exceeded: bundle 25 MB, `manifest.json` 500 KB, `template.md` 500 KB, `prompt.txt` 200 KB, screenshot 2 MB, cover 1 MB, demo 5 MB, all demos 15 MB. A screenshot's short side is under 600 px or its long side under 800 px (default capture: 390×844 CSS px at 2×, 780×1688). Warning: screenshots in one set differ in aspect ratio. The cover is not 1200×630. (Screenshot count is L06.) |
| **L14** | `spec.app.starts_empty` is not `true`, or `prompt.txt` does not contain the starts-empty rule. |
| **L15** | An email address appears in any string in the manifest. (The licence is enforced by the schema: every template is `CC-BY-4.0`, the one community licence.) |

Four further lint groups have no L-number in DESIGN.md §1.9:

- **`SLOT`** — a slot's `default` or `example` does not fit its `type`: `text` over 200 characters, a number outside `min`/`max`, an `enum` value outside `options`, an `enum` without `options`, a `date` that is not `YYYY-MM-DD`, a `url` that is not `https://`, a `list` outside `min_items`/`max_items`, an `override_map` whose keys are not dates or whose values are not text.
- **`BRIEF`** — **Draft:** the manifest has no `brief`. **Error:** a `brief` text contains a link, markdown or HTML, a `{{...}}` placeholder, or remix wording (sharing terms are the same for every template and are not part of the brief); a line is repeated; `brief.customization` is empty while the template declares slots. Lengths and counts are in the schema. The brief is also covered by L08, L09, L15 and the injection scan.
- **`ICON`** — `assets.icon` is declared and its image is not square, is under 256 px or over 1024 px a side, is over 512 KB, or looks blank. The icon is optional; a missing file, a wrong hash or embedded metadata fail as for any asset (`INTEGRITY`, `PRIVACY`).
- **`CHECKLIST`** — `spec.checklist` lacks a check in one of the six categories (`builds`, `starts_empty`, `structure`, `content`, `behaviour`, `visual`), or repeats an id.

## Integrity — `INTEGRITY`

- Every asset path in the manifest exists in the bundle. A declared screenshot with no file is the screenshot blocker.
- `sha256` is recorded (not `null`) and matches the file's bytes. `width` and `height` match the image.
- Screenshots and the cover are PNG or WebP by their bytes, not only by their extension. JPEG and GIF are rejected. A demo is an MP4.
- A screenshot that compresses to almost nothing (under 0.01 bytes per pixel) is rejected as blank or a placeholder. This catches flat images only; it cannot tell a mock-up from a real screenshot, which is why the skill and the reviewer checklist both say real screenshots only.
- Screenshot files are named `01-…`, `02-…` in manifest order. No asset path is declared twice.
- Every file in the bundle is `manifest.json`, `template.md`, `prompt.txt`, `skill.md`, or an asset the manifest references. (`.gitkeep` is ignored in a source tree.)

## Privacy scan — `L09`, `L15`, `PRIVACY`

Regex and heuristics over every string in the manifest (L09, L15), and over image metadata: a screenshot or cover carrying EXIF or XMP fails, and PNG text chunks are scanned for the same patterns.

A hit blocks submission pending human review. A clean scan proves nothing: the privacy checklist in the skill is still the author's responsibility.

## Prompt-injection scan — `INJECTION` (warning)

`slots`, `ambiguities`, `spec` and `description` are scanned for text that overrides earlier instructions, sends data elsewhere, asks for credentials, impersonates the platform or Muse, changes the assistant's role, or hides behaviour from the owner. Hits are warnings: flagged for the reviewer, never auto-failed.

## Not covered in M1

- Validating a packed `.oh` ZIP. The CLI validates the source tree, which is the bundle's contents; packing and unpacking arrive with upload (M5).
- Whether a screenshot is a true capture of the Space, and whether it matches the built Space. That is the fresh-paste test (DESIGN.md §1.9) and the reviewer.
