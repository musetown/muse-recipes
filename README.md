# Muse Recipes

Free marketplace for Muse Space templates — muse-recipes.com

A person shares a Muse Space as a reusable template. Another person pastes one prompt into their Muse and gets their own clean copy — no one else's data.

- Template = scaffold + build instructions + design language/UI, not a fixed copy. Slots are decided per template, and the installing user's Muse asks them questions to customise it.
- Onboarding: muse-recipes.com/start + MCP at muse-recipes.com/mcp, Google sign-in.
- Versioned templates, daily update check by the Skill, auto-apply updates.
- Review: Yash alone, immediately on submission. Star ratings for registered users.
- Analytics: downloads and uses per template, shown to contributors.

## Repo

See `DESIGN.md` — the Claude Code build brief. Do not build this as a Muse Space / artifact.

- `infra/` — AWS CDK (TypeScript), us-west-1, same AWS account as VibeSplit
- `web/` — static frontend
- `api/` — REST API Lambdas
- `mcp/` — MCP server Lambda
- `template-spec/` — the `.mrec` format, schema, lint, CLI, Skill
- `templates/` — shipped templates, starting with Recipe #1 apartment-gym-workout
- `.github/workflows/` — CI and deploy

## Dev setup

Same as VibeSplit: Claude builds, Codex audits/reviews.

Domain: muse-recipes.com, in Route 53 in the VibeSplit AWS account.
GitHub org: musetown
