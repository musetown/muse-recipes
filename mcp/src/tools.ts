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
];
export const DEFERRED_TOOLS = [
  'use_template',
  'upload_template',
  'update_template',
  'rate_template',
  'my_templates',
  'my_installs',
];
