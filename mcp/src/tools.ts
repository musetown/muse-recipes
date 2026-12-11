const text = { type: 'string' };
const object = (properties: Record<string, unknown>, required: string[] = []) => ({
  type: 'object',
  properties,
  required,
  additionalProperties: false,
});
const annotations = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
};
export const TOOLS = [
  {
    name: 'get_skill',
    description:
      'Read the versioned Ohhana skill, checksum, compatibility and changelog. Public; no account required.',
    inputSchema: object({ version: text, since_version: text }),
    annotations,
  },
  {
    name: 'check_skill_updates',
    description:
      'Compare your installed Ohhana skill version with the latest release. Public; apply validated skill updates locally, preserving pin/rollback state.',
    inputSchema: object({ version: text }, ['version']),
    annotations,
  },
  {
    name: 'claim_username',
    description:
      'Claim your permanent unique public creator username after Google OAuth. Requires recipes:create. Upload and submission require a claimed username. Never choose one without the owner.',
    inputSchema: object({ username: { ...text, minLength: 3, maxLength: 30 } }, ['username']),
    annotations: { ...annotations, readOnlyHint: false },
  },
  {
    name: 'list_templates',
    description:
      'Browse templates listed on ohhana.ai. Unlisted templates are not included; open them by slug with get_template. Public; no account required.',
    inputSchema: object({
      query: { ...text, maxLength: 100 },
      category: text,
      tags: { type: 'array', items: text, maxItems: 8 },
      sort: { enum: ['popular', 'newest', 'rating', 'updated'] },
      limit: { type: 'integer', minimum: 1, maximum: 50 },
      cursor: text,
    }),
    annotations,
  },
  {
    name: 'get_template',
    description:
      'Read a live template (listed or unlisted, see `listed`) by slug or recipe ID, optionally at a pinned version. Needs Google sign-in, without a username. Opens listed or unlisted templates by slug.',
    inputSchema: {
      ...object({ slug: text, id: text, version: text }),
      oneOf: [{ required: ['slug'] }, { required: ['id'] }],
    },
    annotations,
  },
  {
    name: 'whoami',
    description:
      'Read your signed-in profile, nullable username and the scopes this connection holds (scopes). Requires recipes:read. Creating needs recipes:create in scopes; check it before template work. Claim a username before uploading.',
    inputSchema: object({}),
    annotations,
  },
  {
    name: 'submit_feedback',
    description:
      'Send a bug report or feedback about Ohhana (site, connection, skill or publishing/install flow) to the Ohhana team. Requires a current sign-in with recipes:read, no username. Only send after the owner says yes. Never include personal data, Space data, slot answers, full URLs, credentials or raw logs. Not for feedback about a template. Maximum 10 submissions per account per UTC day; do not automatically retry on rate limits.',
    inputSchema: object(
      {
        type: { enum: ['bug', 'feedback'] },
        message: { ...text, minLength: 10, maxLength: 2000 },
        context: object({
          flow: { enum: ['install', 'create', 'publish', 'update', 'account', 'browse', 'other'] },
          tool: { ...text, minLength: 1, maxLength: 80, pattern: '^[a-z][a-z0-9_]*$' },
          error: { ...text, minLength: 1, maxLength: 300 },
          skill_version: { ...text, minLength: 5, maxLength: 40 },
          template_slug: {
            ...text,
            minLength: 1,
            maxLength: 80,
            pattern: '^[a-z0-9]+(?:-[a-z0-9]+)*$',
          },
          page: { ...text, minLength: 1, maxLength: 200, pattern: '^/(?!/)[a-zA-Z0-9_/@.-]*$' },
        }),
      },
      ['type', 'message'],
    ),
    annotations: { ...annotations, readOnlyHint: false, idempotentHint: false },
  },
  {
    name: 'check_for_updates',
    description:
      'Compare up to 50 locally or account-stored installed versions with published releases. Public; no account required.',
    inputSchema: object(
      {
        installed: {
          type: 'array',
          maxItems: 50,
          items: object({ template_id: text, version: text }, ['template_id', 'version']),
        },
      },
      ['installed'],
    ),
    annotations,
  },
  {
    name: 'rate_template',
    description:
      'Set or replace your one star rating per template. Accounts must be 24 hours old; creators cannot rate their own. Whole stars from 1 to 5 only; no text. Requires recipes:rate.',
    inputSchema: object(
      { template_id: text, stars: { type: 'integer', minimum: 1, maximum: 5 }, version: text },
      ['template_id', 'stars'],
    ),
    annotations: { ...annotations, readOnlyHint: false },
  },
  {
    name: 'my_installs',
    description:
      'Owner-only install versions, slot answers, pins, rollback windows and update availability. Requires recipes:read. Never share its private slot answers.',
    inputSchema: object({}),
    annotations,
  },
  {
    name: 'use_template',
    description:
      'Sign in with recipes:install; no username needed. Send install_id (a locally generated UUID), slug, version and action install/complete; complete requires applied=true after building and verifying. Existing anonymous install IDs remain valid after sign-in. Never send local slot answers; keep slots, pins, history and update state locally. Signed-in use requires recipes:install. Default install creates one record per template and returns content for the Space build. Complete acknowledges a successful build. Update/rollback prepare content and return operation_id without advancing the installed version. Apply safely in the actual Space, then confirm with operation_id, applied=true and safety=preserves_user_data. Auto-apply patch/minor/major unless pinned; ask if safety is uncertain or user data would change. Rollback lasts 30 days and pins the restored version. Pin/unpin opt out/in; slots changes only declared private answers. Never send logged data or personalisations.',
    inputSchema: object(
      {
        slug: text,
        version: text,
        install_id: text,
        action: {
          enum: ['install', 'complete', 'update', 'rollback', 'confirm', 'pin', 'unpin', 'slots'],
        },
        slot_values: { type: 'object', additionalProperties: true },
        source: { enum: ['mcp', 'copy_link', 'download'] },
        operation_id: text,
        applied: { type: 'boolean' },
        safety: { enum: ['preserves_user_data'] },
      },
      ['slug'],
    ),
    annotations: { ...annotations, readOnlyHint: false, idempotentHint: false },
  },
  ...['upload_template', 'update_template'].map((name) => ({
    name,
    description:
      'Requires recipes:create and a claimed username. Save a private draft from a .oh file (a ZIP); Ohhana validates it and returns every finding. The ZIP needs only manifest.json and the assets folder: prompt.txt, template.md and skill.md are written by Ohhana when left out, and asset sha256, width and height still null are recorded (the result lists what was generated). Nothing needs installing. The returned message says in plain words what to tell the owner: saved privately, not sent for review, and what is still owed. Repeated mistakes are grouped into one finding each. Use bundle_base64 for small bundles (4 MB encoded max), or action=prepare with bytes, upload directly using returned S3 POST fields, then call with upload_id. Up to 25 MB via S3. Set manifest author.muse_account_id to whoami.public_creator_id. The name of a template (manifest slug) need not be unique, across creators or within an account, and a deleted template holds nothing back: upload_template always makes a new template and returns its template_id. Keep that template_id and use it for update_template, fresh_build_check, submit_template and delete_template; to save over one of your own templates, use update_template, never upload_template again. Updates require template_id and a new version with changelog; rejected drafts can be corrected at the same version. Submit separately with submit_template.',
    inputSchema: object({
      action: { enum: ['prepare', 'save'] },
      bytes: { type: 'integer', minimum: 1, maximum: 26214400 },
      bundle_base64: text,
      upload_id: text,
      template_id: text,
      version_bump: { enum: ['patch', 'minor', 'major'] },
    }),
    annotations: { ...annotations, readOnlyHint: false, idempotentHint: false },
  })),
  {
    name: 'build_template',
    description:
      'Build and check a template manifest with nothing installed and nothing uploaded. Send the manifest.json object; returns status (pass, draft or fail), findings (schema errors name the exact field), asset_findings (checks that need the image files, settled at upload) and files: the generated prompt.txt and template.md, exactly as Ohhana will write them. Nothing is saved. Needs a current sign-in, no username. The closed schema is at https://ohhana.ai/skill/manifest-schema.json and a complete valid example at https://ohhana.ai/skill/manifest-example.json.',
    inputSchema: object({ manifest: { type: 'object' } }, ['manifest']),
    annotations: { ...annotations, readOnlyHint: true, idempotentHint: true },
  },
  {
    name: 'fresh_build_check',
    description:
      'Run the fresh-build check on a saved draft, scored by Ohhana. Requires recipes:create and a claimed username. action=start with template_id and version returns run_id, the prompt (the only thing the test build may be made from), the two runs (answered, zero_answers), the questions, the checklist, the reference screenshots to compare, and the rules. Build each run in a new empty Space from the prompt alone, test every checklist item, then call action=finish with run_id, isolation (separate_session or clean_room, whichever was really used), muse_version and results: for each run, every checklist id mapped to true or false. Ohhana computes the result, records it in the draft and returns passed, differences and a message in plain words for the owner. Do it yourself as part of making the template; do not ask the owner to open another chat or to score anything. Never report a run that did not happen.',
    inputSchema: object(
      {
        action: { enum: ['start', 'finish'] },
        template_id: text,
        version: text,
        run_id: text,
        isolation: { enum: ['separate_session', 'clean_room'] },
        muse_version: { ...text, maxLength: 40 },
        results: object({ answered: { type: 'object' }, zero_answers: { type: 'object' } }, [
          'answered',
          'zero_answers',
        ]),
      },
      ['action', 'template_id', 'version'],
    ),
    annotations: { ...annotations, readOnlyHint: false, idempotentHint: false },
  },
  {
    name: 'submit_template',
    description:
      'Submit an owned validated draft. Requires recipes:create and a claimed username. The submitted version goes to review and is not live until a human reviewer approves it: the result has status in_review, and share_url is null until a version of the template has been approved. An update to a template that is already live is reviewed too; its share_url keeps serving the approved version until then. Only the newest version of a template can be submitted, and only while no other version of it is in review: an older version answers superseded, and a submission during a review answers review_in_progress; tell the owner in plain words and do not retry. Relay the returned message to the owner, and never give or construct a share link while share_url is null.',
    inputSchema: object({ template_id: text, version: text }, ['template_id', 'version']),
    annotations: { ...annotations, readOnlyHint: false, idempotentHint: false },
  },
  {
    name: 'delete_template',
    description:
      'Delete one of your own templates, in any state (draft, in review, live). Requires recipes:create. It cannot be undone: deleting the template takes it off the Ohhana platform (its link stops working), but users already using it keep their local copy. Before calling, tell the owner exactly that and get a clear yes, then send confirm: true. Never call it to "start over" or fix a problem: a new version does that.',
    inputSchema: object({ template_id: text, confirm: { type: 'boolean' } }, [
      'template_id',
      'confirm',
    ]),
    annotations: {
      ...annotations,
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: false,
    },
  },
  {
    name: 'my_templates',
    description:
      'Your templates with visibility (draft = not live, including in review or sent back for changes; listed; changes_requested; taken_down; deprecated), share_url (null until a version is approved), version statuses (draft, in_review, publishing, published), thumbnail_url (the first screenshot, else the cover) and cover_url (short-lived image links only the owner can open; null when there is none; each version also has its own cover_url, icon_url and screenshots; icon_url is the template icon, public once a version is approved), and line-level review feedback. Owner-only. Requires recipes:read.',
    inputSchema: object({}),
    annotations,
  },
];
export const DEFERRED_TOOLS: string[] = [];
