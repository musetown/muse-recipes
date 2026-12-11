# Star ratings contract — oh-home / oh-skill

Branch: codex/star-ratings (based on origin/main). UI work belongs to oh-home.

## HTTP (all JSON responses include requestId)

POST /api/engagement/rate
Request: {"template_id":"template:pocket-budget","stars":5,"version":"1.1.0"}
version is optional; defaults to installed version, else current version.
Response 200: {"stars":5,"rated_version":"1.1.0","verified_install":false,"rating":{"count":1,"average":5},"requestId":"…"}
Only numeric integers 1–5 accepted. Unknown fields (including text/review) rejected.
One row per account/template; resubmission replaces the previous rating.

GET /api/engagement/rating/:slug (signed in)
Response 200: {"stars":5,"rated_version":"1.1.0","can_rate":true,"reason":null,"requestId":"…"}
Unrated stars and rated_version are null. Creators cannot rate their own templates.
Existing eligibility retained: account age at least 24 hours.

GET /api/templates/:slug and /api/templates/:slug/preview
Existing template payload plus top-level viewer_rating (integer 1–5 or null).
Preview is public; signed-in viewers receive their own rating. Full template requires sign-in as before.
MCP get_template also returns viewer_rating. Anonymous preview has viewer_rating:null.
rating: {"count":2,"average":4.5}; average is arithmetic mean rounded to one decimal,
null only when count=0. Existing optional distribution appears after 10 ratings.
Bayesian catalog sorting stays unchanged. No review text is accepted or returned.

Errors:
- 400 invalid_arguments: invalid stars/unknown fields (message explains).
- 401 missing_token / invalid_token / expired_token: signed out or invalid session.
  Rating endpoints add message:"Sign in to rate this template.", sign_in_url:"/api/auth/login".
  Preserve the template return path when opening sign-in. Existing WWW-Authenticate remains.
- 403 rating_ineligible: own template or account younger than 24 hours; message explains.
- 403 insufficient_scope: missing recipes:rate (write) / recipes:read (state).
- 404 not_found: template/version unavailable.
- 409 conflict: concurrent change; reload and retry.
- 429 rate_limited: existing hourly/daily budgets; respect Retry-After.
Errors use {"error":"code","message":"…","requestId":"…"}; unrelated auth failures may omit message.
Cookie writes retain trusted Origin requirement; Bearer clients require appropriate scope.

## Removal and release decisions

There was no written-review endpoint or MCP tool on origin/main. Rating requests
already reject unknown fields; stored rows are mapped explicitly rather than served raw.
Any legacy text remains orphaned in storage, never served; no data migration or prod mutation.
Moderation review tools/feedback are unrelated and remain intact.
Current skill only documents star ratings; no written-review submission instructions
need removal, so no skill release/version change is needed. oh-skill can retain its version.
oh-home should remove the written-review empty state and label the section Ratings.
