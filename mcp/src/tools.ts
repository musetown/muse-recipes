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
    name: 'list_templates',
    description: 'Browse published Muse Recipes templates.',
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
    description: 'Read a published template by slug or recipe ID, optionally at a pinned version.',
    inputSchema: {
      ...object({ slug: text, id: text, version: text }),
      oneOf: [{ required: ['slug'] }, { required: ['id'] }],
    },
    annotations,
  },
  {
    name: 'whoami',
    description: 'Read your signed-in profile. Requires recipes:read.',
    inputSchema: object({}),
    annotations,
  },
  {
    name: 'check_for_updates',
    description:
      'Compare up to 50 installed versions with published releases. Requires recipes:install.',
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
  ...['upload_template', 'update_template'].map((name) => ({
    name,
    description:
      'Requires recipes:create. Save a private .mrec draft with the CLI validator. Use bundle_base64 for small bundles (4 MB encoded max), or action=prepare with bytes, upload directly using returned S3 POST fields, then call with upload_id. Up to 25 MB via S3. Set manifest author.muse_account_id to whoami.public_creator_id. Updates require template_id and a new version with changelog; rejected drafts can be corrected at the same version. Submit separately with submit_template.',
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
    name: 'submit_template',
    description: 'Submit an owned validated draft to the reviewer. Requires recipes:create.',
    inputSchema: object({ template_id: text, version: text }, ['template_id', 'version']),
    annotations: { ...annotations, readOnlyHint: false, idempotentHint: false },
  },
  {
    name: 'my_templates',
    description:
      'Your templates, all draft version statuses and line-level review feedback. Owner-only. Requires recipes:read.',
    inputSchema: object({}),
    annotations,
  },
];
export const DEFERRED_TOOLS = ['use_template', 'rate_template', 'my_installs'];
