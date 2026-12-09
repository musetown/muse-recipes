# Muse Recipes

Free marketplace for Muse Space templates — muse-recipes.com

A person shares a Muse Space as a reusable template. Another person pastes one prompt into their Muse and gets their own clean copy — no one else's data.

- Template = scaffold + build instructions + design language/UI, not a fixed copy. Slots are decided per template, and the installing user's Muse asks them questions to customise it.
- Onboarding: muse-recipes.com/start + MCP at muse-recipes.com/mcp, Google sign-in.
- Versioned templates, daily update check by the Skill, auto-apply updates.
- Review: Yash alone, immediately on submission. Star ratings for registered users.
- Analytics: downloads and uses per template, shown to contributors.

`DESIGN.md` is the build brief. Read it before changing anything. Do not build this as a Muse Space / artifact.

## Status

**M1 — template format + Recipe #1.** The `.mrec` template format exists as code: a JSON Schema for the manifest, the `muse-recipe` CLI (`build`, `validate`), the embedded Skill, and Recipe #1 rewritten in the format. Nothing is deployed: no AWS resources exist for this project yet, and there is no deploy workflow. Milestones M2–M7 are in `DESIGN.md` §5.

M1 is not finished. Two of its acceptance criteria are open, and both are launch gates:

1. **Recipe #1 has no screenshots.** The format needs 6 real ones. They are declared in the manifest and missing from the bundle, so `muse-recipe validate` fails on Recipe #1 and says so.
2. **The fresh-paste test has never been run.** Recipe #1 records no fidelity score and is a draft that cannot publish.

## Repo

| Path                 | What it is                                                         | State                                              |
| -------------------- | ------------------------------------------------------------------ | -------------------------------------------------- |
| `infra/`             | AWS CDK app (TypeScript), one stack `MuseRecipesProd`, `us-west-1` | Empty stack + budget alerts construct, with tests  |
| `web/`               | Static frontend (Vite)                                             | One placeholder page, no JavaScript                |
| `api/`               | REST API Lambdas                                                   | Empty — M3                                         |
| `mcp/`               | MCP server Lambda                                                  | Empty — M3                                         |
| `template-spec/`     | The `.mrec` format: schema, lint rules, CLI, Skill                 | Format 1.0, with tests                             |
| `templates/`         | Shipped templates, starting with Recipe #1 apartment-gym-workout   | Recipe #1, a draft: no screenshots, not verified   |
| `.github/workflows/` | `ci.yml` (every PR)                                                | `deploy.yml` arrives in M2                         |

`infra`, `web` and `template-spec` are npm workspaces. The empty directories join the `workspaces` list in the root `package.json` when their milestone gives them a `package.json`; from then on the root scripts and CI pick them up without further changes.

## Run locally

Needs Node.js 22.12 or newer (`.nvmrc` pins 22, the Lambda runtime) and npm 10 or newer. No AWS credentials are needed for anything below.

```sh
npm ci          # install every workspace
npm run dev     # placeholder site at http://localhost:5173
npm run ci      # everything CI runs — must pass before a PR
```

`npm run ci` runs these in order; each also works on its own:

| Script              | Does                                                             |
| ------------------- | ---------------------------------------------------------------- |
| `npm run lint`      | ESLint (type-aware) + Prettier check. `npm run format` rewrites. |
| `npm run typecheck` | `tsc --noEmit` in each workspace                                 |
| `npm run test`      | Vitest in each workspace                                         |
| `npm run synth`     | `cdk synth` of `MuseRecipesProd` into `infra/cdk.out/`           |
| `npm run build`     | Vite build of the site into `web/dist/`                          |

`npm run synth` prints one warning in M0 — "No alertEmail context" — because the budget alerts are left out of the template unless an address is supplied (next section). That warning is expected.

## Templates

A template is a scaffold + build instructions + design language, not a fixed copy (`DESIGN.md` §1). Its source is a folder under `templates/`; `manifest.json` is the only file anyone edits.

```sh
npm run muse-recipe -- build templates/apartment-gym-workout      # regenerate recipe.md, prompt.txt, skill.md
npm run muse-recipe -- validate templates/apartment-gym-workout   # schema, lint L01–L15, integrity, privacy
npm run validate:templates                                        # the same validate, for every shipped template
```

| Path                                    | What it is                                                                |
| --------------------------------------- | ------------------------------------------------------------------------- |
| `template-spec/schema/template-1.0.json` | JSON Schema for `manifest.json`. Served at `/schema/template-1.0.json` in M3. |
| `template-spec/schema/lint-rules.md`    | Every rule `validate` enforces.                                           |
| `template-spec/cli/`                    | The `muse-recipe` CLI and its tests.                                      |
| `template-spec/skill/skill.md`          | The embedded Skill: how a Muse turns any Space into a template, and how it installs one. `build` copies it into each template. |

`recipe.md`, `prompt.txt` and `skill.md` inside a template are generated. Change the manifest and run `build`; a hand-edited file fails `validate`, and a CI test fails if the committed files are not what `build` writes.

`validate` exits 1 on Recipe #1 today because of the missing screenshots, which it reports as `SCREENSHOT BLOCKER`. It is therefore not part of `npm run ci`. CI instead runs a test that Recipe #1 fails for that reason and no other. To clear the blocker, add the six PNGs named in the manifest under `templates/apartment-gym-workout/assets/screenshots/`, run `build` (it records their hashes and sizes), then `validate`.

## Infrastructure and deploy

Everything is CDK in `infra/`: one stack, `MuseRecipesProd`, region `us-west-1`, in the AWS account VibeSplit uses. The account ID is never committed; CDK takes it from the credentials in use. The domain `muse-recipes.com` is already in a Route 53 hosted zone in that account. Apart from that zone and the CDK bootstrap, no resource is created by hand in the console.

**There is nothing to deploy in M0, and nobody should run `cdk deploy` yet.** The stack has no resources. Real infrastructure and `deploy.yml` (push to `main`, GitHub OIDC, no stored AWS keys) arrive in M2, and this section will then describe that workflow.

What exists today:

```sh
npm run synth                                             # the M0 template: no resources
npm run cdk --workspace infra -- synth -c alertEmail=you@example.com   # the same, plus the budget
npm run cdk --workspace infra -- diff                     # needs AWS credentials
```

### Budget alerts

`infra/lib/budget-alerts.ts` defines one AWS Budget that emails when actual monthly spend passes $10 and again at $20. It is added to the stack only when an address is passed as CDK context, `-c alertEmail=<address>`, so the address stays out of git. Without it, synth warns and leaves the budget out.

The account is shared with VibeSplit, so the budget counts only cost tagged `project=muse-recipes`. The stack puts that tag on everything it creates. Two consequences for the first deploy in M2:

1. Pass `-c alertEmail=<address>` on every deploy, or the budget is removed again.
2. After the first tagged resource exists, activate `project` as a cost allocation tag in Billing (it can take a day to appear there). Until that is done the budget reads $0 and cannot fire.

Cost that cannot carry the tag is not counted: the pre-existing Route 53 hosted zone, about $0.50 a month.

### Before the first deploy (M2)

CDK needs the account bootstrapped once in each region it deploys to. Check before bootstrapping — VibeSplit may already have done it:

```sh
aws cloudformation describe-stacks --stack-name CDKToolkit --region us-west-1
# only if that reports the stack does not exist:
npm run cdk --workspace infra -- bootstrap aws://<account-id>/us-west-1
```

This has not been checked or run yet: the environment M0 was built in has no AWS credentials.

## Conventions

- TypeScript everywhere: CDK, Lambdas, frontend, CLI.
- No secrets in git. CI uses OIDC; the budget alert address is passed at deploy time.
- No console-created AWS resources except the CDK bootstrap and the pre-existing Route 53 zone.
- DynamoDB schema changes are additive only in v1.
- The web piece is very aesthetic and minimal: whitespace, restrained type and colour, templates and their screenshots as the hero.
- `DESIGN.md` is the brief. When a decision in it changes, update it in the same PR.

## Dev setup

Same as VibeSplit: Claude builds, Codex audits/reviews, Yash merges.

- Work on a branch (`claude/<milestone>-<topic>`), commit in small steps, open a PR to `main`.
- `ci.yml` runs on every PR. Do not merge your own PR.
- Finish a milestone's acceptance criteria (`DESIGN.md` §5) before starting the next.

GitHub: `musetown/muse-recipes`. Domain: muse-recipes.com.
