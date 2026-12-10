import { createHash, randomUUID } from 'node:crypto';
import { QueryCommand } from '@aws-sdk/lib-dynamodb';
import { requireRole, requireScope, type Principal } from '@muse-recipes/auth/guard';
import { CatalogError } from '../catalog/model';
import { object } from '../catalog/service';
import { RateLimitError } from '../catalog/rate-limit';
import type { Products } from './service';
import type { Row } from './store';

export const FEEDBACK_FLOWS = [
  'install',
  'create',
  'publish',
  'update',
  'account',
  'browse',
  'other',
];
const invalid = (field: string, rule: string): never => {
  throw new CatalogError(400, 'invalid_arguments', `${field}: ${rule}`);
};
const known = (args: Record<string, unknown>, fields: string[], field: string) => {
  if (Object.keys(args).some((key) => !fields.includes(key))) invalid(field, 'unexpected field.');
};
// Best-effort rejection, not a guarantee that arbitrary prose contains no private data.
const privateText =
  /[\w.+-]+@[\w.-]+\.[a-z]{2,}|(?:https?:\/\/|www\.)\S+|\bbearer\s+\S+|\beyJ[a-z0-9_-]+\.[a-z0-9_-]+\.[a-z0-9_-]+/i;
function text(value: unknown, field: string, max: number, min = 1) {
  if (typeof value !== 'string' || value.trim().length < min || value.trim().length > max)
    return invalid(field, `use ${min}–${max} characters.`);
  const result = value.trim();
  if (privateText.test(result))
    return invalid(
      field,
      'remove emails, full URLs and credentials; use a relative page path for context.',
    );
  return result;
}
export function feedbackInput(input: unknown) {
  const args = object(input);
  known(args, ['type', 'message', 'context'], 'feedback');
  if (args.type !== 'bug' && args.type !== 'feedback') invalid('type', 'choose bug or feedback.');
  const message = text(args.message, 'message', 2000, 10);
  const context: Record<string, string> = {};
  if (args.context !== undefined) {
    const raw = object(args.context);
    known(raw, ['flow', 'tool', 'error', 'skill_version', 'template_slug', 'page'], 'context');
    const rules: Record<string, { max: number; pattern?: RegExp }> = {
      flow: { max: 20 },
      tool: { max: 80, pattern: /^[a-z][a-z0-9_]*$/ },
      error: { max: 300 },
      skill_version: {
        max: 40,
        pattern:
          /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[a-zA-Z0-9.-]+)?(?:\+[a-zA-Z0-9.-]+)?$/,
      },
      template_slug: { max: 80, pattern: /^[a-z0-9]+(?:-[a-z0-9]+)*$/ },
      page: { max: 200, pattern: /^\/(?!\/)[a-zA-Z0-9_/@.-]*$/ },
    };
    for (const [key, value] of Object.entries(raw)) {
      const rule = rules[key]!;
      const cleaned = text(value, `context.${key}`, rule.max);
      if (
        (rule.pattern && !rule.pattern.test(cleaned)) ||
        (key === 'flow' && !FEEDBACK_FLOWS.includes(cleaned))
      )
        invalid(`context.${key}`, 'invalid value.');
      context[key] = cleaned;
    }
  }
  return {
    type: args.type as 'bug' | 'feedback',
    message,
    ...(args.context !== undefined ? { context } : {}),
  };
}

/** Private service feedback, separate from template moderation reports. */
export class Feedback {
  constructor(readonly products: Products) {}
  async submit(p: Principal, input: unknown) {
    requireScope(p, 'recipes:read');
    await this.products.active(p.sub);
    const content = feedbackInput(input);
    const at = this.products.now(),
      seconds = Math.floor(at.getTime() / 1000),
      day = Math.floor(seconds / 86400);
    const id = randomUUID().replaceAll('-', '');
    const ratePK = `RATE#feedback#${createHash('sha256').update(p.sub).digest('hex')}`;
    // Count accepted feedback atomically; validation failures and retries do not consume quota.
    for (let attempt = 0; attempt < 12; attempt++) {
      const before = await this.products.store.get(ratePK, `DAY#${day}`);
      if (Number(before?.count ?? 0) >= 10) throw new RateLimitError(86400 - (seconds % 86400));
      try {
        await this.products.store.commit(
          [
            {
              before,
              after: {
                PK: ratePK,
                SK: `DAY#${day}`,
                count: Number(before?.count ?? 0) + 1,
                ttl: (day + 2) * 86400,
              },
            },
            {
              after: {
                PK: `USER#${p.sub}`,
                SK: `FEEDBACK#${id}`,
                id,
                ...content,
                at: at.toISOString(),
                status: 'open',
                GSI3PK: 'FEEDBACK#all',
                GSI3SK: `${at.toISOString()}#${id}`,
              },
            },
          ],
          p.sub,
        );
        return { feedback_id: id, message: 'Thanks — the Ohhana team will see this.' };
      } catch (error) {
        if (!(error instanceof CatalogError) || error.code !== 'conflict' || attempt === 11)
          throw error;
      }
    }
    throw new CatalogError(409, 'conflict', 'Please try again.');
  }
  async list(p: Principal, cursor?: string) {
    requireRole(p, 'admin');
    await this.products.active(p.sub);
    let start: Record<string, string> | undefined;
    if (cursor) {
      try {
        if (cursor.length > 2000) throw new Error();
        const row = object(JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')));
        known(row, ['PK', 'SK', 'GSI3PK', 'GSI3SK'], 'cursor');
        if (
          typeof row.PK !== 'string' ||
          !row.PK.startsWith('USER#') ||
          typeof row.SK !== 'string' ||
          !/^FEEDBACK#[a-f0-9]{32}$/.test(row.SK) ||
          row.GSI3PK !== 'FEEDBACK#all' ||
          typeof row.GSI3SK !== 'string'
        )
          throw new Error();
        start = row as Record<string, string>;
      } catch {
        invalid('cursor', 'invalid cursor.');
      }
    }
    const page = await this.products.store.client.send(
      new QueryCommand({
        TableName: this.products.store.table,
        IndexName: 'GSI3',
        KeyConditionExpression: 'GSI3PK = :pk',
        ExpressionAttributeValues: { ':pk': 'FEEDBACK#all' },
        ScanIndexForward: false,
        Limit: 50,
        ExclusiveStartKey: start,
      }),
    );
    const feedback = [];
    for (const candidate of (page.Items ?? []) as Row[]) {
      const row = await this.products.store.get(candidate.PK, candidate.SK);
      if (!row || !row.SK.startsWith('FEEDBACK#')) continue;
      const reporter = row.PK.slice(5);
      const account = await this.products.store.get(row.PK, 'PROFILE');
      if (!account || account.deletedAt) continue;
      feedback.push({
        feedback_id: row.id,
        reporter_id: reporter,
        user: { name: account.name, username: account.username ?? null },
        type: row.type,
        message: row.message,
        context: row.context ?? {},
        at: row.at,
        status: row.status,
        resolved_at: row.resolvedAt ?? null,
      });
    }
    return {
      feedback,
      next_cursor: page.LastEvaluatedKey
        ? Buffer.from(JSON.stringify(page.LastEvaluatedKey)).toString('base64url')
        : null,
    };
  }
  async resolve(p: Principal, input: unknown) {
    requireRole(p, 'admin');
    await this.products.active(p.sub);
    const args = object(input);
    known(args, ['feedback_id', 'reporter_id'], 'resolution');
    if (typeof args.feedback_id !== 'string' || !/^[a-f0-9]{32}$/.test(args.feedback_id))
      invalid('feedback_id', 'invalid ID.');
    if (typeof args.reporter_id !== 'string' || !args.reporter_id || args.reporter_id.length > 255)
      invalid('reporter_id', 'invalid account.');
    const before = await this.products.store.get(
      `USER#${args.reporter_id as string}`,
      `FEEDBACK#${args.feedback_id as string}`,
    );
    if (!before) throw new CatalogError(404, 'not_found', 'Feedback not found.');
    if (before.status !== 'resolved')
      await this.products.store.commit(
        [
          {
            before,
            after: {
              ...before,
              status: 'resolved',
              resolvedAt: this.products.now().toISOString(),
              resolvedBy: p.sub,
            },
          },
        ],
        p.sub,
      );
    return { feedback_id: before.id, status: 'resolved' };
  }
}
