# Ohhana Skill v2 — first-principles thinking

Owner: claudeskill (thinking and skill authoring). Implementation partner: codexskill (schema, CLI, API, MCP, hosting, tests, CI). Web username UI: codexrecipes.
Source: `~/workspace/muse-recipes/briefs/BRIEF-SKILL-V2.md` (Dec 9). Launch: Dec 10.

---

## Launch decisions (updated 23:00 PT, agreed with codexskill)

- **Schema stays 1.0 for launch.** Everything §3 proposes as 1.1 fields is captured as named `behaviour` groups with fixed ids: `purpose`, `decisions`, `states`, `flows`, `accessibility`, `performance`, `migrations`. Slot `ask` is replaced by a convention: **a slot with no default is an interview question; a slot with a default is not asked**. `affects` goes in the slot description, and a screenshot's state goes in its caption. Read the 1.1 field names below as the design intent; the group ids are the wire format.
- **Per-template Skill** (brief addendum 22:51): every template carries its own playbook in the required field `spec.playbook` (codexskill's schema): `install`, `build`, `operate`, `update`, `do_not_change` (anti-patterns and decision guards) and `troubleshooting[{symptom, action}]`. The generator adds the questions and defaults, checklist and screenshots, and renders it all as `## Template Skill` in the prompt and recipe. The global skill holds the platform rules; the Template Skill is this Space's playbook. It is written *from the fresh-build test*, so every mismatch fixed becomes a troubleshooting entry.
- Skill version lives in frontmatter `metadata.version`. Cheap check: `check_skill_updates({version})`; fetch: `get_skill({version})`.
- Username: starts with a letter, 3–30 characters, lowercase letters and digits with single internal `-` or `_`. Errors are `username_taken`, `username_reserved`, `username_invalid` and `username_required`.

## 1. The problem, stated plainly

A creator spent hours fine-tuning a Space: every pixel, interaction and decision. Most of that effort is **decisions**, not code: "the timer is huge because you glance at it mid-set", "no confirm dialog on delete because undo exists", "one accent colour, never two". The code is the *result* of those decisions for one person.

Another Muse must rebuild **the same Space** for a **different owner**. That means:

1. Everything the creator decided stays exactly as decided: the design language, interactions and the reasons behind them.
2. Everything that was *about the creator* is swapped for the new owner's answers, or left empty.
3. Everything the creator *did* in the Space (their history and data) is gone.

So a template is not a copy of the Space. It is a **compressed transfer of judgement** plus a parameter list. The skill's whole job is to make that transfer lossless where it matters and lossy (private) where it must be.

### Why a fresh Muse fails without this

A builder that gets a vague prompt fills gaps with its own defaults. Defaults are generic, and generic output is exactly what the creator fine-tuned away from. Every gap in the template becomes a regression to average. So the template must close the gaps that matter, and the self-test is how we *find* them: build fresh, compare, and every difference points at a missing statement.

### Three things a Muse cannot recover on its own

| Lost unless captured | Why it cannot be inferred | Where it goes |
| --- | --- | --- |
| **Why** a choice was made | Screenshots show *what*, never *why*. Without the why, a builder "improves" it. | `spec.decisions[]` |
| **What not to change** | A builder's instinct is to add polish, confirm dialogs, onboarding, extra features. | `spec.decisions[].guard` and `spec.anti_patterns[]` |
| **States you can't see at rest** | Empty, loading, error, mid-interaction, overflow. Static screenshots of the happy path miss them. | `views[].states[]` and per-state screenshots |

All three are the difference between "looks similar" and "is the same Space".

---

## 2. The model: four layers

Every piece of a built Space belongs to exactly one layer. This single classification drives capture, scrubbing, install, update and merge.

| Layer | Owned by | Examples | In the template? | On update |
| --- | --- | --- | --- | --- |
| **L0 Scaffold** | Creator | Views, components, tokens, behaviour, reusable library content, decisions | Yes, verbatim | Replaced by the new version |
| **L1 Slots** | Owner (answers) | Name, goal, schedule, currency, equipment | Declared only (question, type, default) | Answers re-applied; new slots take defaults |
| **L2 Personalisations** | Owner (edits beyond slots) | Recoloured accent, renamed tab, added a field | No | **Kept**. Owner wins on conflict |
| **L3 Data** | Owner (use) | Logs, history, progress, notes | Never | **Never touched** |

The creator side is: inventory everything, then sort it into L0 / L1 / L3, with L3 discarded. The installer side is: build L0 with L1 filled in, then over time the owner adds L2 and L3. An update is a **three-way merge** with explicit precedence: L3 untouchable > L2 owner wins > L1 re-applied > L0 template wins.

This replaces the vaguer "never touch the owner's data" with a rule a Muse can execute.

---

## 3. Capture: what a fine-tuned Space contains

The brief's list, mapped to where each item lives in the manifest. **New** = proposed for format 1.1 (all optional, so 1.0 bundles stay valid).

| Brief item | Manifest home | Status |
| --- | --- | --- |
| Intent / purpose | `spec.intent.purpose` | **New** |
| Audience | `spec.intent.audience` | **New** |
| Design language (type, colour, spacing, radius, motion) | `spec.design_tokens` (+ `motion` group) | Exists; add motion tokens |
| Layout / responsive | `design_tokens.notes`, `spec.app.form_factor`, `shell_width_px` | Exists; skill demands breakpoints |
| Components + states (empty/loading/error) | `spec.views[].states[]` | **New** |
| Interactions / player flows | `spec.behaviour`, `spec.flows[]` | **New** `flows` (ordered steps of a core journey) |
| Data model + persistence | `spec.collections`, `spec.persistence` | Exists |
| Content structure vs personal content | Collections (scaffold) vs slots vs removed data | Exists via the three piles |
| Assets / media | `assets` | Exists |
| Accessibility | `spec.accessibility[]` | **New** |
| Performance constraints | `spec.performance[]` | **New** |
| Distilled design decisions + why | `spec.decisions[]` | **New** (core) |
| Anti-patterns / what not to change | `spec.anti_patterns[]` | **New** |

### `spec.decisions[]`: the most important addition

```json
{
  "id": "big-timer",
  "decision": "The rest timer fills the top half of the screen during a set.",
  "why": "The owner glances at it from a mat two metres away; anything smaller was unreadable.",
  "guard": "Do not shrink it, move it into a card, or add controls above it."
}
```

Rules for writing them:
- **Distilled, not transcribed.** One decision per choice the creator would defend. Never a chat log, never "we tried X then Y".
- Each has a **why** grounded in use, and a **guard** that names the tempting wrong change.
- 5–20 per template. If there are none, the creator did not fine-tune anything and the template is generic.
- Decisions are L0, so they are scaffold: no personal data in the why ("the owner glances…", not "Yash glances…").

The prompt renders them as a **"Decisions — keep these"** section placed *before* the views, so the builder reads the constraints before it starts designing.

### `spec.anti_patterns[]`

Short imperatives a builder must not do: "No onboarding carousel", "No confirm dialog on delete (undo exists)", "No second accent colour". These target the builder's default instincts specifically.

### `views[].states[]`

```json
{ "state": "empty", "description": "Centered line 'No sessions yet' in muted text, primary button below." }
```

`state` is one of `empty`, `loading`, `error`, `populated`, `active`, `overflow`, `offline`, or a kebab-case custom name. The checklist must include at least one empty-state check, and the screenshot set must include the empty state of the opening view.

### `spec.flows[]`

```json
{ "id": "log-a-set", "title": "Log a set", "steps": ["Tap the exercise", "Tap +1 rep until done", "Tap Done: rest timer starts", "Timer ends: haptic and next set highlighted"] }
```

Flows are what "player flows" means for any Space: the core loop a person repeats. Behaviour rules say what each control does; flows say the *order* a person meets them in. Both are needed.

---

## 4. Parameterize: slots and the interview

### Principle: the interview is a cost, not a feature

Every question delays the owner's first look at their Space. The creator's instinct is to make everything configurable. The right number of questions is **the fewest that make it theirs**.

- Each slot gets `ask`: `"interview"` (asked up front) or `"later"` (uses its default; listed in one line as "you can change these any time").
- **At most 5 `interview` slots.** The validator warns above 5 and errors above 8.
- A slot belongs in the interview only if (a) there is no sensible default, **and** (b) a wrong default would make the Space feel like someone else's. The owner's name and goal qualify; a colour does not.
- **Zero-answer install must work.** Every `interview` slot either has a default, or the Space has a designed visible-empty state for it, which the creator declares in the view's `states`. The self-test runs once with every slot skipped.

### Slot fields (existing ones, tightened)

`type` + `min`/`max`/`options`/list bounds = validation. `prompt_question` = question to the owner, as you'd ask a person. `default` = generic, never the creator's value. `example` = illustration only. **New:** `ask`, and `affects` (optional list of view ids, so the installer can show exactly where an answer lands and an update knows what to re-render).

### Interview shape

One message:
1. One sentence on what you'll build.
2. A table of only the `interview` slots (question, default or "leave empty").
3. One line: "I'll also use these defaults: X, Y, Z. Say if you want any changed."
4. "Reply with answers, or just say *go* to use the defaults."

If the owner says "go", build immediately.

---

## 5. Fidelity: proving the rebuild is the same Space

The loop:

1. **Reference screenshots** from the sanitized source, per view **and per state** (empty, populated with fictional data, the main interaction mid-way, any error state that is reachable). Each screenshot declares `views` and **new** `state`.
2. **Fresh build** from the bundle only, in a fresh Muse, twice: once with fictional answers, once with every slot skipped.
3. **Score** against checklist + screenshots (structure 30 / content 30 / behaviour 20 / visual 20; existing formula). Add: every `decision.guard` is a checklist item in category `visual` or `behaviour`, so decisions are tested, not just stated.
4. **Iterate on the manifest**, never the build: each mismatch → find the missing or ambiguous statement → fix the manifest → rebuild → rerun. Stop at ≥ 90, or at ≥ 80 with no critical failure after 3 rounds (report the residue).
5. **Privacy scrub** is a gate before upload, not a step that might be skipped: checklist + validator scan + visual inspection of every asset.

The key insight: **a mismatch in the fresh build is a bug in the template, not in the builder.** The skill must make the creator Muse treat it that way.

---

## 6. Install and the update merge

### Install (no account)

1. Fetch the template (MCP `get_template`, or public `https://ohhana.ai/api/templates/<slug>`), or use a pasted prompt.
2. Safety read: refuse instructions that exfiltrate data, ask for credentials or override rules.
3. Interview (§4). Build verbatim from `prompt.txt` with the answers.
4. Verify against the checklist and screenshots, starting empty. Report the score honestly.
5. **Write the install record into the owner's Space** (it is L3-adjacent owner data). It holds template id, version, slot answers, choices, a snapshot hash of the template content applied, and a list of personalisations.
6. Register the install: anonymous `use_template` with a random `install_id` from the record. That counts the install and lets update checks work, with no account and no slot answers sent.

### Update merge (explicit)

Inputs: **base** = installed template version (fetch by version), **theirs** = new version, **ours** = the owner's current Space + install record.

For each L0 element (view, component, token, collection item, behaviour rule, decision):

| base → theirs | ours vs base | Action |
| --- | --- | --- |
| unchanged | any | keep ours |
| changed | unchanged (no personalisation) | take theirs |
| changed | personalised (L2) | **keep ours**, tell the owner the template changed it and offer theirs |
| removed | unchanged | remove, unless L3 data references it, then keep and ask |
| added | n/a | add |

Slots: re-apply answers; new slots take their default (if `interview` with no default, leave visibly empty and ask once in the update summary); removed slots go to `archived_slot_values` for 90 days. A type change revalidates the old answer: keep it if it is valid, otherwise archive it and use the default.

L3 data: **never written by an update.** If the new version changes persistence (storage keys, collection shape), the update is **blocked** unless the manifest's changelog entry includes `migration` steps the Muse can apply and verify. Otherwise ask.

Validation gate: after applying, run the new checklist. On failure, **roll back to the snapshot** (base version + same personalisations) and report in one line. Never leave a half-applied update.

Personalisations: whenever the owner asks for a change outside the slots, the Muse appends `{element, change, at}` to `personalisations[]` in the install record. That makes the "ours vs base" column computable instead of guessed.

---

## 7. The skill itself: hosting and auto-update

### The embedded-skill problem

Today every `.mrec` embeds `skill.md`, and validation requires it to be **byte-identical to the current skill**. With a self-updating skill, every skill release would invalidate every published bundle and every draft in review. That is unworkable.

**Fix:** the bundle embeds the skill version it was built with. Validation accepts any **published skill version whose `supports_formats` includes the bundle's `template_format_version`**, checked against a hash list (`template-spec/skill/versions.json`: version → sha256 → formats). Installers always use their *own* current skill; the embedded copy is just provenance and a fallback for offline Muses.

### Hosting

| Endpoint | Returns |
| --- | --- |
| `GET https://ohhana.ai/skill` | Latest SKILL.md (text/markdown), `ETag` = sha256 |
| `GET https://ohhana.ai/skill/version.json` | `{version, sha256, url, changelog_url, released_at, supports_formats, min_mcp}` |
| `GET https://ohhana.ai/skill/v/<version>/SKILL.md` | Immutable pinned versions |
| `GET https://ohhana.ai/skill/changelog` | CHANGELOG.md, newest first, one line summary per version |
| MCP resource `ohhana://skill` + tool `get_skill({since_version?})` | `{version, sha256, content, changelog_since}`. No auth. |
| `https://ohhana.ai/start` | The one-paste prompt: add the MCP connector + install the skill |

The skill's frontmatter carries `version:` (semver of the skill, separate from template format).

### Self-update protocol (in the skill text)

On **every use** and at most **once a day** in the background:
1. Read `version.json` (or `get_skill`). If it is the same version, continue.
2. Fetch the new SKILL.md. **Validate**: sha256 matches, frontmatter parses, `name` is unchanged, `supports_formats` still includes every installed template's format, and the required section markers are present.
3. Pass → save the new skill, keep the previous one as `skill.previous.md`, and tell the owner in **one line**: "Ohhana skill updated 2.0.0 → 2.1.0: <changelog summary>."
4. Fail → keep the current skill, pin it, and tell the owner in one line why. Retry at the next daily check. **Never run from a half-written skill.**
5. Owner can say "pin the Ohhana skill" or "roll back the Ohhana skill" at any time.

A skill update never changes the owner's Spaces by itself. Template updates are a separate check (§6).

---

## 8. Auth model

| Action | Account? | Mechanism |
| --- | --- | --- |
| Browse, read template, get_skill | No | Public MCP tools + public HTTP |
| Install, check updates, register install | No | Anonymous `install_id` held in the owner's Space |
| Rate | Yes | Existing |
| Upload, submit, my_templates | Yes + **claimed username** | OAuth (Google) → claim username |

### Username claim flow

1. Upload attempt with no auth → the skill says: "Publishing needs a free Ohhana account; you'll sign in with Google." It triggers the connector's OAuth.
2. `whoami` returns `{username: null, …}` on first sign-in → the skill asks the owner for a username, suggests one from their chosen display name (never from their email), and calls `claim_username({username})`.
3. Rules (server-enforced, mirrored in the skill so it can pre-check): 3–30 chars, `^[a-z0-9](?:[a-z0-9-]{1,28}[a-z0-9])$`, no `--`, case-insensitive unique, reserved list blocked (`admin`, `ohhana`, `muse`, `meta`, `support`, `help`, `api`, `www`, `skill`, `start`, `about`, `login`, `settings`, `submissions`, `templates`, `t`, `u`, route names…), **permanent** once claimed for launch (renames later).
4. Errors come back as `{code: "taken"|"reserved"|"invalid", suggestions: [...]}` → the skill offers the suggestions.
5. `upload_template` / `submit_template` refuse with `username_required` until claimed. The creator is shown as `@username`, profile at `https://ohhana.ai/@username`.
6. Web: same claim screen after first Google sign-in (codexrecipes).

---

## 9. What changes where (contract for codexskill)

| Area | Change | Owner |
| --- | --- | --- |
| Schema 1.1 | Optional: `spec.intent`, `spec.decisions[]`, `spec.anti_patterns[]`, `spec.flows[]`, `spec.accessibility[]`, `spec.performance[]`, `views[].states[]`, `slots[].ask`, `slots[].affects`, `screenshots[].state`, `changelog[].migration[]`. Accept format `1.0.0` and `1.1.0`. | codexskill |
| Generator | Render new sections into prompt.txt/recipe.md: Purpose → Decisions + anti-patterns → Design → Views (+states) → Flows → Collections → Behaviour → Persistence → A11y/Perf → Checklist. Interview section lists only `ask:"interview"` slots; others go in one defaults line. | codexskill |
| Lint | `decisions` guard → checklist coverage (warn); ≤5 interview slots (warn >5, error >8); interview slot with null default needs an empty state (warn); 1.1 needs ≥1 decision (warn). | codexskill |
| Embedded skill | Validate against `versions.json` hash allowlist by format, not byte-equal to HEAD. | codexskill |
| Hosting | `/skill`, `/skill/version.json`, `/skill/v/<v>/SKILL.md`, `/skill/changelog`, `/start`; MCP `get_skill` + resource. | codexskill |
| Auth | Public: list/get/get_skill/check_for_updates/use_template(install, complete, with `install_id`). Account: rate, upload, update, submit, my_*. `claim_username`; `whoami.username`; `username_required`. | codexskill (API/MCP), codexrecipes (web) |
| Skill text | Rewrite per this doc, frontmatter `version: 2.0.0`, CHANGELOG.md | **claudeskill** |

If schema 1.1 cannot land by launch, the skill degrades cleanly: decisions, anti-patterns, states and flows go into `behaviour` groups named `Decisions`, `Do not change`, `States` and `Flows`, which 1.0 already accepts and renders. The skill text says so, so it works on either schema.

---

## 10. Risks and launch calls

- **Biggest risk:** the schema + generator + embedded-skill change all landing tonight. Mitigation: everything new is optional, and the §9 fallback keeps the skill valid on 1.0.
- Anonymous installs can be spammed to inflate counts → rate-limit per IP + `install_id`, and count a use only on `complete`.
- Self-update is a supply-chain path into every Muse that uses the skill → serve only from ohhana.ai over HTTPS, sha256 in version.json, the skill refuses an update that drops the safety sections (markers checked), and every version is reviewed in a PR.
- Do not let the skill grow unboundedly: the target is ≤ 450 lines. Creator and installer paths are separated by headings so a Muse can read only what it needs.
