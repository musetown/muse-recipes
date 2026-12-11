import { readImageIndex, revisionPrefix, variant } from '../thumbnail/image-index';
import { MAX_ATTEMPTS, pendingReview, type ModerationReport, type Moderator } from './moderation';
import { usernameOf, requireUsername } from './usernames';
import { expireInstallState } from './install-state';
import { createHash, randomUUID } from 'node:crypto';
import { newShortId, shortKey } from '../catalog/short-id';
import {
  completeArchive,
  pack,
  unpack,
  validateArchive,
  type Files,
} from '@muse-recipes/template-spec/archive';
import { LIMITS, type Finding, type Report } from '@muse-recipes/template-spec/validate';
import { renderPrompt, renderRecipe } from '@muse-recipes/template-spec/generate';
import type { Manifest } from '@muse-recipes/template-spec/types';
import {
  FRESH_BUILD_ISOLATION,
  freshBuildResultsError,
  scoreFreshBuild,
  type FreshBuildIsolation,
  type FreshBuildResults,
} from '@muse-recipes/template-spec/fresh-build';
import { requireRole, type Principal } from '@muse-recipes/auth/guard';
import {
  CatalogError,
  isListed,
  isLive,
  listingIndex,
  shareUrl,
  visibility,
  type Metadata,
} from '../catalog/model';
import { compareVersions, object, slugOf, versionOf } from '../catalog/service';
import { ProductStore, type Row } from './store';
import type { Assets } from './assets';

export const creatorId = (sub: string) =>
  `creator_${createHash('sha256').update(sub).digest('hex').slice(0, 32)}`;
const unique = () => randomUUID().replaceAll('-', '');
const text = (value: unknown, name: string, max = 2000): string => {
  if (typeof value !== 'string' || !value.trim() || value.length > max)
    throw new CatalogError(
      400,
      'invalid_arguments',
      `${name}: a nonempty string of at most ${max} characters is required.`,
    );
  return value;
};
export class ValidationError extends CatalogError {
  constructor(readonly findings: Finding[]) {
    super(422, 'validation_failed', findings.map((f) => f.message).join('\n'));
  }
}
type Template = Row & Metadata & { ownerSub: string; rejectionCount: number };
interface VersionRow extends Row {
  slug: string;
  version: string;
  status: 'draft' | 'in_review' | 'publishing' | 'published';
  bundleKey: string;
  payloadKey: string;
  assetPrefix: string;
  validation: Omit<Report, 'manifest'>;
  updatedAt: string;
  submittedAt?: string;
  publishedAt?: string;
  /** Set on versions that went live unlisted: the listing decision for this version. */
  listingReview?: 'pending' | 'approved' | 'changes_requested' | 'rejected' | 'superseded';
}
/** A live, unlisted version waiting for the listing decision. */
const awaitingListing = (m: Metadata, row: VersionRow) =>
  m.status === 'published' &&
  m.listing === 'pending' &&
  m.currentVersion === row.version &&
  row.status === 'published' &&
  row.listingReview === 'pending';
/** Updates to listed templates, and flagged submissions, are reviewed before they go live. */
const awaitingApproval = (row: VersionRow) => ['in_review', 'publishing'].includes(row.status);
export const REVIEW_CHECKS = [
  'coherent',
  'starts_empty',
  'customization',
  'consistent',
  'screenshots',
  'safe_original',
  'category_tags',
] as const;
export interface Comment {
  file: string;
  line: number;
  text: string;
}
const fail = (status: number, code: string, message: string): never => {
  throw new CatalogError(status, code, message);
};
const delta = (a: string, b: string) => {
  const x = versionOf(a).split('.').map(Number),
    y = versionOf(b).split('.').map(Number);
  return x[0]! - y[0]! || x[1]! - y[1]! || x[2]! - y[2]!;
};
/** Marks a template whose owner deleted it, until the scheduled cleanup has erased its files. */
const TEMPLATE_DELETION = 'TEMPLATE_DELETION#pending';
const omitIndex = (row: Row, index: string) => {
  delete row[`${index}PK`];
  delete row[`${index}SK`];
};
const mime = (name: string) =>
  name.endsWith('.png')
    ? 'image/png'
    : name.endsWith('.webp')
      ? 'image/webp'
      : name.endsWith('.mp4')
        ? 'video/mp4'
        : name.endsWith('.json')
          ? 'application/json'
          : name.endsWith('.oh')
            ? 'application/zip'
            : 'text/plain; charset=utf-8';

export class Products {
  constructor(
    readonly store: ProductStore,
    readonly assets: Assets,
    readonly now = () => new Date(),
    readonly moderate: Moderator = () => Promise.resolve(pendingReview()),
  ) {}
  async active(sub: string) {
    const profile = await this.store.get(`USER#${sub}`, 'PROFILE');
    if (!profile || profile.deletedAt) return fail(401, 'invalid_token', 'Account unavailable.');
    return profile;
  }
  async claimUsername(p: Principal, input: unknown) {
    const username = usernameOf(object(input).username);
    const profile = await this.active(p.sub);
    if (profile.username && profile.username !== username)
      return fail(
        409,
        'username_taken',
        'Your public username is already claimed and cannot be changed.',
      );
    if (!profile.username) {
      try {
        await this.store.claimUsername(p.sub, username, this.now().toISOString());
      } catch (error) {
        // Identical retries are safe, including two requests racing for this account.
        const current = await this.active(p.sub);
        if (current.username !== username) throw error;
      }
    }
    return { username, profile_url: `/@${username}` };
  }
  validateAuthor(manifest: Manifest, sub: string, username: string) {
    if (
      manifest.author.muse_account_id !== creatorId(sub) ||
      manifest.author.display_name !== `@${username}`
    )
      throw new ValidationError([
        {
          rule: 'AUTHOR',
          severity: 'error',
          message:
            'author: use your public creator ID and @username returned by whoami or Account.',
        },
      ]);
  }
  /**
   * One of the caller's own templates, by its id or by the name in its file.
   * Names are not unique across creators, so a name only ever finds the
   * caller's own; a template its owner deleted is not found.
   */
  private async findOwn(p: Principal, given: string): Promise<Template | 'several' | undefined> {
    const direct = await this.store.get<Template>(`TEMPLATE#${given}`, 'METADATA');
    if (direct && direct.ownerSub === p.sub && !direct.deletedAt) return direct;
    const named: Template[] = [];
    for (const index of await this.store.query(`OWNER#${p.sub}`, 'GSI2')) {
      const m = await this.store.get<Template>(index.PK, 'METADATA');
      if (m && m.ownerSub === p.sub && !m.deletedAt && (m.manifestSlug ?? m.slug) === given)
        named.push(m);
    }
    return named.length > 1 ? 'several' : named[0];
  }
  async owner(p: Principal, given: string) {
    const template = await this.findOwn(p, given);
    if (template === 'several')
      return fail(
        409,
        'ambiguous_template',
        'You have more than one template with that name. Use the template_id that my_templates gives for the one you mean.',
      );
    // Even reviewers cannot enumerate another creator's drafts outside the review queue.
    if (!template) return fail(404, 'not_found', 'Template not found.');
    return template;
  }
  /** A storage key nothing else uses: the name alone when it is free, else the name and a random suffix. */
  private async newKey(name: string) {
    for (let key = name; ; key = `${name.slice(0, 80).replace(/-+$/, '')}-${unique().slice(0, 8)}`)
      if (!(await this.store.get(`TEMPLATE#${key}`, 'METADATA'))) return key;
  }
  async prepare(p: Principal, input: unknown) {
    const profile = await this.active(p.sub);
    requireUsername(profile);
    if (profile.uploadBlocked) return fail(403, 'upload_blocked', 'Uploads are disabled.');
    const args = object(input);
    if (
      !Number.isInteger(args.bytes) ||
      Number(args.bytes) < 1 ||
      Number(args.bytes) > LIMITS.bundle
    )
      return fail(400, 'invalid_size', 'bytes: bundle must be between 1 byte and 25 MB.');
    await this.store.consume(p.sub, Math.floor(this.now().getTime() / 3600000));
    const id = unique(),
      key = `drafts/${creatorId(p.sub)}/${id}.oh`;
    await this.store.commit(
      [
        {
          after: {
            PK: `USER#${p.sub}`,
            SK: `UPLOAD#${id}`,
            key,
            bytes: args.bytes,
            expiresAt: this.now().getTime() + 900000,
            ttl: Math.floor(this.now().getTime() / 1000) + 86400,
          },
        },
      ],
      p.sub,
    );
    return {
      upload_id: id,
      ...(await this.assets.upload(key, Number(args.bytes))),
      expires_in: 900,
    };
  }
  async upload(p: Principal, input: unknown, update = false) {
    const profile = await this.active(p.sub);
    requireUsername(profile);
    if (profile.uploadBlocked)
      return fail(403, 'upload_blocked', 'Uploads are disabled. Contact support to appeal.');
    const args = object(input);
    if (args.action === 'prepare') return this.prepare(p, args);
    let bytes: Buffer, upload: Row | undefined;
    if (typeof args.upload_id === 'string' && /^[a-f0-9]{32}$/.test(args.upload_id)) {
      upload = await this.store.get(`USER#${p.sub}`, `UPLOAD#${args.upload_id}`);
      if (!upload || Number(upload.expiresAt) <= this.now().getTime())
        return fail(400, 'expired_upload', 'Upload expired. Choose the file again.');
      bytes = await this.assets.read(String(upload.key));
      if (bytes.length !== upload.bytes)
        return fail(400, 'invalid_size', 'bundle: uploaded size differs from declared bytes.');
    } else {
      await this.store.consume(p.sub, Math.floor(this.now().getTime() / 3600000));
      const encoded = text(args.bundle_base64, 'bundle_base64', 4 * 1024 * 1024);
      if (!/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(encoded))
        return fail(400, 'invalid_bundle', 'bundle_base64: invalid base64.');
      bytes = Buffer.from(encoded, 'base64');
    }
    return this.saveDraft(p, requireUsername(profile), bytes, args, update, upload);
  }
  /** Completes, validates and stores a private draft. Shared by upload and the fresh-build check. */
  private async saveDraft(
    p: Principal,
    username: string,
    bytes: Buffer,
    args: Record<string, unknown>,
    update: boolean,
    upload?: Row,
  ) {
    let validated, generated: string[];
    try {
      // A bundle of manifest.json and assets alone is complete: write what it lacks.
      const completed = completeArchive(bytes);
      bytes = Buffer.from(completed.bytes);
      generated = completed.generated;
      validated = validateArchive(bytes);
    } catch {
      throw new ValidationError([
        {
          severity: 'error',
          rule: 'ARCHIVE',
          message: 'bundle: invalid ZIP, unsafe path, or expanded size exceeds 25 MB.',
        },
      ]);
    }
    const { report, files } = validated;
    if (report.status === 'fail' || !report.manifest) throw new ValidationError(report.findings);
    const m = report.manifest;
    this.validateAuthor(m, p.sub, username);
    // The name in the file is not an identity: any number of templates may share it.
    // A template is its own record, found by the id its owner was given.
    const name = slugOf(m.slug),
      version = versionOf(m.version);
    const existing = update ? await this.owner(p, slugOf(args.template_id)) : undefined;
    if (existing && (existing.manifestSlug ?? existing.slug) !== name)
      return fail(
        400,
        'slug_mismatch',
        'manifest.slug: a template keeps the slug it was made with.',
      );
    const slug = existing?.slug ?? (await this.newKey(name)),
      PK = `TEMPLATE#${slug}`;
    if ((existing?.rejectionCount ?? 0) >= 2)
      return fail(
        403,
        'template_locked',
        'Two rejections lock this template. Contact support to appeal.',
      );
    if (existing && ['removed', 'deprecated'].includes(existing.status))
      return fail(409, 'template_unavailable', 'This template cannot accept new drafts.');
    const before = await this.store.get<VersionRow>(PK, `VERSION#${version}`);
    if (before && before.status !== 'draft')
      return fail(
        409,
        'version_immutable',
        'manifest.version: submitted or published versions cannot be overwritten.',
      );
    if (existing?.currentVersion) {
      const current = await this.store.get<VersionRow>(PK, `VERSION#${existing.currentVersion}`);
      if (current?.status === 'published') {
        if (delta(version, existing.currentVersion) <= 0)
          return fail(
            409,
            'version_order',
            'manifest.version: must be greater than the published version.',
          );
        if (!m.changelog.some((c) => c.version === existing.currentVersion))
          throw new ValidationError([
            {
              severity: 'error',
              rule: 'L11',
              message: 'changelog: must retain the previous published version.',
            },
          ]);
        const a = version.split('.'),
          b = existing.currentVersion.split('.');
        const bump = a[0] !== b[0] ? 'major' : a[1] !== b[1] ? 'minor' : 'patch';
        if (args.version_bump !== undefined && args.version_bump !== bump)
          return fail(400, 'version_bump', 'version_bump: does not match manifest.version.');
      }
    }
    const at = this.now().toISOString(),
      revision = unique();
    const privatePrefix = `private/templates/${slug}/${version}/${revision}/`;
    const bundleKey = `${privatePrefix}bundle.oh`,
      payloadKey = `${privatePrefix}payload.json`;
    await this.assets.write(bundleKey, bytes, 'application/zip');
    await this.assets.write(
      payloadKey,
      Buffer.from(
        JSON.stringify({
          manifest: m,
          masterPrompt: Buffer.from(files['prompt.txt']!).toString('utf8'),
        }),
      ),
      'application/json',
    );
    const row: VersionRow = {
      PK,
      SK: `VERSION#${version}`,
      slug,
      version,
      status: 'draft',
      bundleKey,
      payloadKey,
      assetPrefix: `assets/templates/${slug}/${version}/${revision}`,
      validation: { dir: '.oh', status: report.status, findings: report.findings },
      updatedAt: at,
    };
    const metadata: Template = existing
      ? { ...existing, shortId: existing.shortId ?? newShortId(), updatedAt: at, GSI2SK: at }
      : {
          PK,
          SK: 'METADATA',
          id: `template:${slug}`,
          shortId: newShortId(),
          slug,
          manifestSlug: name,
          title: m.name,
          description: m.description,
          category: m.categories[0]!,
          tags: m.tags ?? [],
          author: { display_name: m.author.display_name, username: username },
          status: 'draft',
          currentVersion: '',
          createdAt: at,
          updatedAt: at,
          installCount: 0,
          downloadCount: 0,
          ratingCount: 0,
          ratingSum: 0,
          ratingPriorMean: 3,
          recipeNumber: 0,
          ownerSub: p.sub,
          rejectionCount: 0,
          GSI2PK: `OWNER#${p.sub}`,
          GSI2SK: at,
        };
    await this.store.commit(
      [
        { before, after: row },
        { before: existing, after: metadata },
        ...(!existing?.shortId
          ? [{ after: { PK: shortKey(metadata.shortId!), SK: 'LOOKUP', slug } }]
          : []),
        ...(upload ? [{ before: upload }] : []),
      ],
      p.sub,
    );
    return {
      template_id: metadata.id,
      slug,
      version,
      status: 'draft',
      validation: row.validation,
      generated,
      // Plain words for the owner; the findings stay in validation for the builder.
      message:
        report.status === 'pass'
          ? 'Saved privately as a draft. Only you can see it, and it has not been sent for review.'
          : `Saved privately as a draft. Only you can see it, and it has not been sent for review. Before it can be sent, ${
              report.findings.some((f) => f.severity === 'draft' && f.rule === 'L12')
                ? 'it needs the fresh-build check: a fresh Muse must rebuild the Space from the template.'
                : 'it needs the remaining checks in the findings.'
            }`,
    };
  }
  /**
   * The fresh-build check without hand scoring. start hands the builder the saved
   * draft's prompt and checklist; finish takes what held in each run, scores it,
   * records it in the draft and validates the draft again.
   */
  async freshBuild(p: Principal, input: unknown) {
    const username = requireUsername(await this.active(p.sub));
    const args = object(input);
    if (args.action !== 'start' && args.action !== 'finish')
      return fail(400, 'invalid_arguments', 'action: choose start or finish.');
    const version = versionOf(args.version);
    const m = await this.owner(p, slugOf(args.template_id)),
      slug = m.slug,
      row = await this.store.get<VersionRow>(m.PK, `VERSION#${version}`);
    if (!row || row.status !== 'draft')
      return fail(409, 'invalid_state', 'Only a saved draft can be checked. Save the draft first.');
    const { files, report } = validateArchive(await this.assets.read(row.bundleKey));
    if (report.status === 'fail' || !report.manifest) throw new ValidationError(report.findings);
    const manifest = report.manifest;
    if (args.action === 'start') {
      await this.store.consume(p.sub, Math.floor(this.now().getTime() / 3600000));
      const run_id = unique();
      await this.store.commit(
        [
          {
            after: {
              PK: `USER#${p.sub}`,
              SK: `FRESHBUILD#${run_id}`,
              slug,
              version,
              bundleKey: row.bundleKey,
              startedAt: this.now().toISOString(),
              ttl: Math.floor(this.now().getTime() / 1000) + 7 * 86400,
            },
          },
        ],
        p.sub,
      );
      return {
        run_id,
        template_id: m.id,
        version,
        // The only thing the test build may be made from.
        prompt: Buffer.from(files['prompt.txt']!).toString('utf8'),
        runs: [
          {
            id: 'answered',
            how: 'Answer each question below with made-up values that fit its type. Never use the real owner’s answers.',
          },
          {
            id: 'zero_answers',
            how: 'Answer nothing: say "go". It must build a working Space with defaults and empty states.',
          },
        ],
        questions: manifest.slots.map((slot) => ({
          id: slot.id,
          question: slot.prompt_question,
          type: slot.type,
          required: slot.required,
        })),
        checklist: manifest.spec.checklist,
        screenshots: manifest.assets.screenshots.map((shot) => ({
          path: shot.path,
          views: shot.views,
          compare: shot.caption,
        })),
        rules: [
          'Build each run in a new, empty Space from the prompt alone.',
          'Best: a separate Muse session or helper that has never seen the source Space and has no memory of it (isolation separate_session).',
          'Otherwise build it yourself in a new empty Space without opening, reading or recalling the source Space, its files, your notes or your memory of it (isolation clean_room). Where the prompt is silent, do what a stranger would do, not what the source does.',
          'After each run, test every checklist item in the built Space and report true or false for each. Report what happened, not what should have happened.',
          'Delete the test Spaces when finished. Call finish with the results; Ohhana scores them.',
        ],
      };
    }
    const run_id = text(args.run_id, 'run_id', 32);
    const run = /^[a-f0-9]{32}$/.test(run_id)
      ? await this.store.get(`USER#${p.sub}`, `FRESHBUILD#${run_id}`)
      : undefined;
    if (!run || run.slug !== slug || run.version !== version)
      return fail(400, 'unknown_run', 'run_id: start a fresh-build check for this version first.');
    if (run.bundleKey !== row.bundleKey)
      return fail(
        409,
        'stale_run',
        'The draft changed after this check started. Start the check again on the saved draft.',
      );
    if (!FRESH_BUILD_ISOLATION.includes(args.isolation as FreshBuildIsolation))
      return fail(400, 'invalid_arguments', 'isolation: choose separate_session or clean_room.');
    const museVersion = text(args.muse_version, 'muse_version', 40);
    const problem = freshBuildResultsError(manifest.spec.checklist, args.results);
    if (problem) return fail(400, 'invalid_arguments', problem);
    const outcome = scoreFreshBuild(manifest, args.results as FreshBuildResults, {
      date: this.now().toISOString().slice(0, 10),
      museVersion,
      isolation: args.isolation as FreshBuildIsolation,
    });
    // Record the run in the draft itself; the generated files are rewritten to match.
    const next: Files = Object.fromEntries(
      Object.entries(files).filter(([name]) => !['prompt.txt', 'template.md'].includes(name)),
    );
    next['manifest.json'] = Buffer.from(
      JSON.stringify({ ...manifest, verification: outcome.verification }, null, 2) + '\n',
    );
    const saved = await this.saveDraft(p, username, pack(next), { template_id: slug }, true);
    await this.store.commit([{ before: run }], p.sub);
    const count = outcome.differences.length;
    return {
      template_id: m.id,
      version,
      passed: outcome.passed,
      differences: outcome.differences,
      verification: outcome.verification,
      validation: (saved as { validation: unknown }).validation,
      // Plain words for the owner; scores stay in verification for reports.
      message: outcome.passed
        ? count
          ? `A fresh Muse rebuilt the Space from the template. ${count === 1 ? 'One small thing' : `${count} small things`} came out different; it can still be sent for review.`
          : 'A fresh Muse rebuilt the Space from the template and everything matched. It is ready to send for review.'
        : `A fresh Muse rebuilt the Space from the template, but ${count === 1 ? 'one thing' : `${count} things`} came out different. The template needs fixing and testing again before it can be sent for review.`,
    };
  }
  async submit(p: Principal, input: unknown) {
    const username = requireUsername(await this.active(p.sub));
    const args = object(input),
      version = versionOf(args.version);
    const m = await this.owner(p, slugOf(args.template_id)),
      slug = m.slug,
      row = await this.store.get<VersionRow>(m.PK, `VERSION#${version}`);
    if (['removed', 'deprecated'].includes(m.status))
      return fail(409, 'invalid_state', 'This template is no longer accepting submissions.');
    if (!row || row.status !== 'draft')
      return fail(409, 'invalid_state', 'Only a draft can be submitted.');
    // Only the newest version goes to review, and one at a time: an older draft was
    // replaced by what came after it, and a review in progress is answered first.
    const others = (await this.store.query(m.PK)).filter(
      (v) => v.SK.startsWith('VERSION#') && v.SK !== row.SK,
    );
    const numberOf = (v: { SK: string }) => v.SK.slice('VERSION#'.length);
    const newer = others
      .map(numberOf)
      .filter((other) => compareVersions(other, version) > 0)
      .sort(compareVersions)
      .at(-1);
    if (newer)
      return fail(
        409,
        'superseded',
        `Version ${version} was replaced by version ${newer}. Only the newest version of a template can be submitted for review.`,
      );
    const waiting = others.find((v) => ['in_review', 'publishing'].includes(String(v.status)));
    if (waiting)
      return fail(
        409,
        'review_in_progress',
        `Version ${numberOf(waiting)} of this template is already in review. Wait for Ohhana to finish reviewing it, then submit version ${version}.`,
      );
    if (m.rejectionCount >= 2)
      return fail(
        403,
        'template_locked',
        'Two rejections lock this template. Contact support to appeal.',
      );
    const { report } = validateArchive(await this.assets.read(row.bundleKey));
    if (report.status === 'fail' || !report.manifest) throw new ValidationError(report.findings);
    this.validateAuthor(report.manifest, p.sub, username);
    const day = this.now().toISOString().slice(0, 10);
    const limit = await this.store.get(`USER#${p.sub}`, `SUBMISSIONS#${day}`);
    if (Number(limit?.count ?? 0) >= 5)
      return fail(
        429,
        'submission_limit',
        'You can submit up to 5 templates per account per UTC day. Try again tomorrow.',
      );
    const quota = {
      before: limit,
      after: {
        PK: `USER#${p.sub}`,
        SK: `SUBMISSIONS#${day}`,
        count: Number(limit?.count ?? 0) + 1,
        expiresAt: Math.floor(this.now().getTime() / 1000) + 172800,
      },
    };
    // The automated review runs in the moderation worker, which reads the queue
    // every minute and retries: a long template takes Sonnet longer than this
    // request may, and a failed inline call used to leave the report pending forever.
    const moderation = pendingReview();
    const at = this.now().toISOString(),
      url = shareUrl(m.shortId!),
      queued = {
        moderation,
        submittedAt: at,
        GSI3PK: 'REVIEW#pending',
        GSI3SK: `${at}#${slug}#${version}`,
      };
    {
      // Listed templates keep reviewed content on the website and in auto-updates;
      // Every submission waits for a person, including an acceptance recommendation.
      await this.store.commit(
        [
          quota,
          { before: row, after: { ...row, status: 'in_review', ...queued } },
          { before: m, after: { ...m, status: m.status === 'draft' ? 'in_review' : m.status } },
        ],
        p.sub,
      );
      const live = isLive(m) && m.currentVersion;
      return {
        template_id: m.id,
        version,
        status: 'in_review',
        visibility: visibility(m),
        share_url: live ? url : null,
        message: isListed(m)
          ? `Your update is in review. ${url} keeps serving v${m.currentVersion} until it is approved.`
          : `Your submission is in review. Yash will review it before it goes live. ${live ? `${url} keeps serving v${m.currentVersion} until then.` : 'It goes live after a reviewer clears it.'}`,
      };
    }
  }
  /** Revision-unique public prefix: a retried or abandoned copy never changes a live file. */
  private async publishFiles(row: VersionRow, files: Files) {
    for (const [name, bytes] of Object.entries(files))
      await this.assets.write(`${row.assetPrefix}/${name}`, bytes, mime(name));
    await this.assets.write(`${row.assetPrefix}/bundle.oh`, pack(files), 'application/zip');
  }
  async myTemplates(p: Principal) {
    await this.active(p.sub);
    const rows = await this.store.query(`OWNER#${p.sub}`, 'GSI2');
    const templates = [];
    for (const index of rows) {
      const m = await this.store.get<Template>(index.PK, 'METADATA');
      // A template its owner deleted is gone from their list too.
      if (!m || m.ownerSub !== p.sub || m.deletedAt) continue;
      const items = await this.store.query(m.PK);
      templates.push({
        id: m.id,
        slug: m.slug,
        title: m.title,
        description: m.description,
        status: m.status,
        visibility: visibility(m),
        share_url: isLive(m) && m.currentVersion ? shareUrl(m.shortId!) : null,
        current_version: m.currentVersion,
        updated_at: m.updatedAt,
        downloads: m.downloadCount ?? null,
        installs: m.installCount,
        locked: m.rejectionCount >= 2,
        versions: items
          .filter((v) => v.SK.startsWith('VERSION#'))
          .map((v) => ({
            version: v.version,
            status: v.status,
            listing_review: v.listingReview ?? null,
            validation: v.validation,
            submitted_at: v.submittedAt ?? null,
          })),
        feedback: items.filter((v) => v.SK.startsWith('REVIEW#')).map((v) => this.feedback(v)),
      });
    }
    return { templates };
  }
  feedback(row: Row) {
    return {
      id: row.SK,
      version: row.version,
      decision: row.decision,
      reviewer: row.reviewer,
      at: row.at,
      reason: row.reason ?? null,
      note: row.note,
      comments: row.comments,
    };
  }
  async reviewQueue(p: Principal) {
    requireRole(p, 'reviewer');
    const candidates = await this.store.query('REVIEW#pending', 'GSI3');
    const items = [];
    for (const candidate of candidates) {
      const row = await this.store.get<VersionRow>(candidate.PK, candidate.SK);
      if (!row) continue;
      const m = await this.store.get<Template>(row.PK, 'METADATA');
      const profile = m && (await this.store.get(`USER#${m.ownerSub}`, 'PROFILE'));
      if (!m || ['removed', 'deprecated'].includes(m.status) || !profile || profile.deletedAt)
        continue;
      const listing = awaitingListing(m, row);
      if (!listing && !awaitingApproval(row)) continue;
      items.push({
        slug: row.slug,
        version: row.version,
        title: m.title,
        status: row.status,
        // listing: live by link, decide whether to list it. update: a listed
        // template's new version. held: flagged, not live until approved.
        kind: listing ? 'listing' : isListed(m) ? 'update' : 'held',
        visibility: visibility(m),
        share_url: isLive(m) && m.currentVersion ? shareUrl(m.shortId!) : null,
        submitted_at: row.submittedAt,
        moderation: row.moderation ?? null,
        validation: row.validation,
      });
    }
    const ratingFlags = [];
    for (const row of await this.store.query('REVIEW#ratings', 'GSI3')) {
      const m = await this.store.get<Template>(row.PK, 'METADATA');
      if (m?.status === 'published' && m.ratingFlaggedAt)
        ratingFlags.push({
          slug: m.slug,
          title: m.title,
          share_url: shareUrl(m.shortId!),
          flagged_at: m.ratingFlaggedAt,
          rating_count: m.ratingCount,
        });
    }
    return { items, checklist: REVIEW_CHECKS, rating_flags: ratingFlags };
  }
  /** Image-only account read: no archive decoding, image writes, prompts or originals. */
  async images(
    p: Principal,
    slug: string,
    version: string,
    reviewer = false,
    delivery?: (file: string) => Promise<string>,
    privateOnly = false,
  ) {
    await this.active(p.sub);
    const m = await this.store.get<Template>(`TEMPLATE#${slug}`, 'METADATA');
    const row = await this.store.get<VersionRow>(`TEMPLATE#${slug}`, `VERSION#${version}`);
    if (reviewer) requireRole(p, 'reviewer');
    if (
      !m ||
      !row ||
      (reviewer && ['removed', 'deprecated'].includes(m.status)) ||
      (reviewer ? !awaitingListing(m, row) && !awaitingApproval(row) : m.ownerSub !== p.sub)
    )
      return fail(404, 'not_found', 'Template version not found.');
    if (reviewer) await this.active(m.ownerSub);
    const published = !privateOnly && isLive(m) && row.status === 'published';
    const prefix = published ? `${row.assetPrefix}/` : revisionPrefix(row.bundleKey);
    const index = await readImageIndex((key) => this.assets.read(key), prefix);
    const link = (file: string) =>
      published
        ? Promise.resolve(`/${prefix}${file}`)
        : delivery
          ? delivery(file)
          : this.assets.download(`${prefix}${file}`);
    const images = await Promise.all(
      (index?.images ?? []).map(async (image) => {
        const variants = await Promise.all(
          image.variants.map(async (v) => ({ ...v, url: await link(v.path) })),
        );
        const small = variant(image, 400),
          card = variant(image, 640),
          web = variant(image, 1080);
        const bySize = (size?: number) => variants.find((v) => v.size === size);
        const shown = bySize(web?.size) ?? variants[0];
        return {
          kind: image.kind,
          alt: image.alt,
          caption: image.caption,
          url: shown?.url ?? '',
          width: shown?.width ?? null,
          height: shown?.height ?? null,
          thumbnail_url: bySize(small?.size)?.url ?? null,
          card_url: bySize(card?.size)?.url ?? null,
          web_url: shown?.url ?? null,
          variants,
        };
      }),
    );
    return {
      tagline: index?.tagline ?? null,
      image_status: index ? (index.rejected ? 'partial' : 'ready') : 'pending',
      cover: images.find((i) => i.kind === 'cover') ?? null,
      icon: images.find((i) => i.kind === 'icon') ?? null,
      screenshots: images.filter((i) => i.kind === 'screenshot'),
    };
  }
  async inspect(
    p: Principal,
    slug: string,
    version: string,
    reviewer = false,
    delivery?: (file: string) => Promise<string>,
  ) {
    await this.active(p.sub);
    const m = await this.store.get<Template>(`TEMPLATE#${slug}`, 'METADATA');
    const row = await this.store.get<VersionRow>(`TEMPLATE#${slug}`, `VERSION#${version}`);
    if (reviewer) requireRole(p, 'reviewer');
    if (
      !m ||
      !row ||
      (reviewer && ['removed', 'deprecated'].includes(m.status)) ||
      (reviewer ? !awaitingListing(m, row) && !awaitingApproval(row) : m.ownerSub !== p.sub)
    )
      return fail(404, 'not_found', 'Template version not found.');
    if (reviewer) await this.active(m.ownerSub);
    const { files, report } = validateArchive(await this.assets.read(row.bundleKey));
    const images = await this.images(p, slug, version, reviewer, delivery, true);
    return {
      slug,
      version,
      status: row.status,
      cover: images.cover,
      icon: images.icon,
      image_status: images.image_status,
      moderation: row.moderation ?? null,
      validation: row.validation,
      manifest: report.manifest,
      files: Object.fromEntries(
        ['manifest.json', 'prompt.txt', 'template.md', 'skill.md'].map((name) => [
          name,
          Buffer.from(files[name]!).toString('utf8'),
        ]),
      ),
      screenshots: images.screenshots,
      bundle_url: delivery ? await delivery('bundle') : await this.assets.download(row.bundleKey),
    };
  }
  /**
   * The moderation worker's run: every queued submission whose automated
   * review has not finished gets one attempt. A report that still cannot be
   * produced after MAX_ATTEMPTS is marked failed, so the reviewer sees that
   * rather than an endless "pending". Never changes a submission's status.
   */
  async moderatePending(limit = 5) {
    const outcome = { complete: 0, retry: 0, failed: 0, skipped: 0 };
    const now = () => this.now().toISOString();
    const queued = (await this.store.query('REVIEW#pending', 'GSI3')) as VersionRow[];
    for (const candidate of queued) {
      if (outcome.complete + outcome.retry + outcome.failed >= limit) break;
      if (!candidate.SK.startsWith('VERSION#')) continue;
      // The index is eventually consistent: decide from the row itself.
      const row = await this.store.get<VersionRow>(candidate.PK, candidate.SK);
      const report = row?.moderation as ModerationReport | undefined;
      if (!row || !awaitingApproval(row) || (report && report.status !== 'pending')) continue;
      // Another run holds it (a slow call outlasting the one-minute schedule).
      if (
        report?.started_at &&
        this.now().getTime() - new Date(report.started_at).getTime() < 300000
      ) {
        outcome.skipped++;
        continue;
      }
      const attempts = (report?.attempts ?? 0) + 1;
      const claimed = {
        ...row,
        rev: (row.rev ?? 0) + 1,
        moderation: { ...pendingReview(report?.reason), attempts, started_at: now() },
      };
      try {
        await this.store.commit([{ before: row, after: claimed }]);
      } catch {
        outcome.skipped++;
        continue;
      }
      let result: ModerationReport;
      try {
        const { files } = validateArchive(await this.assets.read(row.bundleKey));
        result = await this.moderate(files);
      } catch {
        result = pendingReview('service_unavailable');
      }
      const done = result.status === 'complete';
      const moderation: ModerationReport = done
        ? { ...result, attempts }
        : {
            ...result,
            attempts,
            // Kept, so the next attempt waits five minutes rather than one.
            started_at: claimed.moderation.started_at,
            generated_at: now(),
            status: attempts >= MAX_ATTEMPTS ? 'failed' : 'pending',
          };
      try {
        // Only if nobody decided the submission while Sonnet was reading it.
        await this.store.commit([{ before: claimed, after: { ...claimed, moderation } }]);
      } catch {
        outcome.skipped++;
        continue;
      }
      outcome[done ? 'complete' : moderation.status === 'failed' ? 'failed' : 'retry']++;
      console.log(
        JSON.stringify({
          event: 'moderation.attempt',
          template: row.slug,
          version: row.version,
          attempt: attempts,
          status: moderation.status,
          reason: moderation.reason,
          recommendation: moderation.recommendation,
        }),
      );
    }
    return outcome;
  }
  async approveModeration(p: Principal, input: unknown) {
    requireRole(p, 'admin');
    await this.active(p.sub);
    const args = object(input),
      slug = slugOf(args.template_id),
      version = versionOf(args.version);
    const row = await this.store.get<VersionRow>(`TEMPLATE#${slug}`, `VERSION#${version}`);
    const report = row?.moderation as import('./moderation').ModerationReport | undefined;
    if (!row || report?.status !== 'complete')
      return fail(409, 'review_pending', 'A completed automated review is required.');
    const moderation = { ...report, approved_at: this.now().toISOString(), approved_by: p.sub };
    await this.store.commit([{ before: row, after: { ...row, moderation } }], p.sub);
    return { moderation };
  }
  async review(p: Principal, input: unknown) {
    requireRole(p, 'reviewer');
    const reviewer = await this.active(p.sub);
    const args = object(input),
      slug = slugOf(args.template_id),
      version = versionOf(args.version);
    let m = await this.store.get<Template>(`TEMPLATE#${slug}`, 'METADATA');
    let row = await this.store.get<VersionRow>(`TEMPLATE#${slug}`, `VERSION#${version}`);
    if (
      !m ||
      ['removed', 'deprecated'].includes(m.status) ||
      !row ||
      (!awaitingListing(m, row) && !awaitingApproval(row))
    )
      return fail(409, 'invalid_state', 'This version is not awaiting review.');
    const listingDecision = awaitingListing(m, row);
    const owner = await this.active(m.ownerSub);
    const decision = args.decision;
    if (!['approve', 'request_changes', 'reject'].includes(String(decision)))
      return fail(400, 'decision', 'Choose approve, request_changes or reject.');
    const { files, report } = validateArchive(await this.assets.read(row.bundleKey));
    const comments: Comment[] = [];
    if (args.comments !== undefined && (!Array.isArray(args.comments) || args.comments.length > 50))
      return fail(400, 'comments', 'comments: at most 50 line comments.');
    for (const value of (args.comments ?? []) as unknown[]) {
      const comment = object(value),
        file = text(comment.file, 'comments.file', 80);
      if (
        !['manifest.json', 'prompt.txt', 'template.md', 'skill.md'].includes(file) ||
        !Number.isInteger(comment.line) ||
        Number(comment.line) < 1 ||
        Number(comment.line) > Buffer.from(files[file]!).toString('utf8').split('\n').length
      )
        return fail(400, 'comments', 'comments.line: choose an existing text file and line.');
      comments.push({
        file,
        line: Number(comment.line),
        text: text(comment.text, 'comments.text'),
      });
    }
    const note = args.note === undefined ? '' : text(args.note, 'note');
    if (decision === 'request_changes' && !comments.length && !note)
      return fail(400, 'comments', 'Request changes requires feedback or a line-level comment.');
    if (
      decision === 'reject' &&
      (!['spam', 'abuse', 'out_of_scope'].includes(String(args.reason)) || !note)
    )
      return fail(400, 'reason', 'Reject requires a reason code and explanation.');
    if (row.status === 'publishing' && decision !== 'approve')
      return fail(409, 'publishing', 'Approval is being finalized. Retry approval to finish it.');
    const at = this.now().toISOString();
    let checks: Record<string, unknown> = {};
    if (decision === 'approve') {
      // Listing needs the full bar, including a fresh-paste verification of at
      // least 80 (validation "pass"). Unlisted sharing never bypasses it.
      if (report.status !== 'pass' || !report.manifest) throw new ValidationError(report.findings);
      this.validateAuthor(report.manifest, m.ownerSub, requireUsername(owner));
      checks = object(args.checklist);
      if (!REVIEW_CHECKS.every((key) => checks[key] === true))
        return fail(400, 'checklist', 'Every reviewer checklist item must pass.');
      if (report.findings.some((f) => f.rule === 'INJECTION') && args.clear_injection !== true)
        return fail(
          400,
          'injection',
          'Explicitly clear the prompt-injection flags before approval.',
        );
    }
    // Accepting is also the approval of the automated review: one decision,
    // with who and when kept on the report as before.
    const reviewed = row.moderation as ModerationReport | undefined;
    const approval =
      decision === 'approve' && reviewed?.status === 'complete' && !reviewed.approved_at
        ? { moderation: { ...reviewed, approved_at: at, approved_by: p.sub } }
        : {};
    const audit = {
      PK: row.PK,
      SK: `REVIEW#${at}#${unique()}`,
      version,
      decision,
      reviewer: String(reviewer.name),
      reviewerSub: p.sub,
      at,
      note,
      comments,
      ...(decision === 'reject' ? { reason: args.reason } : {}),
      ...(decision === 'approve'
        ? {
            checklist: checks,
            clearInjection: args.clear_injection === true,
            ...(reviewed?.status === 'complete'
              ? { moderationRecommendation: reviewed.recommendation }
              : {}),
          }
        : {}),
      GSI2PK: `ACTOR#${p.sub}`,
      GSI2SK: at,
    };
    const takeDown = (t: Template): Template => {
      const removed = {
        ...t,
        status: 'removed' as const,
        rejectionCount: t.rejectionCount + 1,
        updatedAt: at,
      };
      omitIndex(removed, 'GSI1');
      return removed;
    };
    if (listingDecision) {
      // The version is already live by link. Only listing changes, or a takedown.
      const done = {
        ...row,
        ...approval,
        listingReview:
          decision === 'approve'
            ? ('approved' as const)
            : decision === 'reject'
              ? ('rejected' as const)
              : ('changes_requested' as const),
      };
      omitIndex(done, 'GSI3');
      const next: Template =
        decision === 'reject'
          ? takeDown(m)
          : {
              ...m,
              listing: decision === 'approve' ? 'listed' : 'changes_requested',
            };
      if (decision !== 'reject') Object.assign(next, listingIndex(next));
      await this.store.commit(
        [{ before: row, after: done }, { before: m, after: next }, { after: audit }],
        m.ownerSub,
      );
      return {
        template_id: m.id,
        version,
        status: next.status,
        visibility: visibility(next),
      };
    }
    if (decision === 'approve') {
      const username = requireUsername(owner);
      if (m.currentVersion && delta(version, m.currentVersion) <= 0)
        return fail(409, 'version_order', 'A newer or identical version is already published.');
      if (m.publishingVersion && m.publishingVersion !== version)
        return fail(
          409,
          'publishing',
          'Another version is being published. Finish that approval first.',
        );
      if (row.status === 'in_review') {
        await this.store.commit(
          [
            { before: row, after: { ...row, ...approval, status: 'publishing' } },
            { before: m, after: { ...m, publishingVersion: version } },
            { after: audit },
          ],
          m.ownerSub,
        );
        row = (await this.store.get<VersionRow>(row.PK, row.SK))!;
      }
      // Only an approved immutable snapshot reaches the public prefix. A failed
      // copy stays publishing and can be retried; no other decision can race it.
      await this.publishFiles(row, files);
      m = (await this.store.get<Template>(row.PK, 'METADATA'))!;
      if (['removed', 'deprecated'].includes(m.status))
        return fail(409, 'invalid_state', 'This template is no longer accepting reviews.');
      if (m.currentVersion && delta(version, m.currentVersion) <= 0)
        return fail(409, 'version_order', 'A newer version was published while this approval ran.');
      const manifest = report.manifest!;
      const next = { ...row, status: 'published', publishedAt: at };
      omitIndex(next, 'GSI3');
      // Approve always means "list on the website".
      const listed: Template = {
        ...m,
        status: 'published',
        listing: 'listed',
        publishingVersion: null,
        currentVersion: version,
        title: manifest.name,
        description: manifest.description,
        category: manifest.categories[0]!,
        tags: manifest.tags ?? [],
        author: { display_name: manifest.author.display_name, username },
        updatedAt: at,
        GSI2SK: at,
      };
      Object.assign(listed, listingIndex(listed));
      await this.store.commit(
        [
          { before: row, after: next },
          { before: m, after: listed },
        ],
        m.ownerSub,
      );
      return { template_id: m.id, version, status: 'published', visibility: 'listed' };
    }
    {
      const next = { ...row, status: 'draft' };
      omitIndex(next, 'GSI3');
      await this.store.commit(
        [
          { before: row, after: next },
          {
            before: m,
            // Reject always takes the whole template down; request changes leaves it as it was.
            after:
              decision === 'reject'
                ? takeDown(m)
                : { ...m, status: m.currentVersion ? m.status : 'draft' },
          },
          { after: audit },
        ],
        m.ownerSub,
      );
      return {
        template_id: m.id,
        version,
        status: decision === 'reject' ? 'removed' : 'draft',
        visibility: decision === 'reject' ? 'taken_down' : visibility(m),
      };
    }
  }
  async report(p: Principal, input: unknown) {
    await this.active(p.sub);
    const args = object(input);
    const message = text(args.message, 'message').trim();
    const slug = args.template_id ? slugOf(args.template_id) : null;
    await this.store.consume(p.sub, Math.floor(this.now().getTime() / 3600000));
    const id = unique(),
      at = this.now().toISOString();
    await this.store.commit(
      [
        {
          after: {
            PK: `USER#${p.sub}`,
            SK: `REPORT#${id}`,
            id,
            slug,
            message,
            at,
            status: 'open',
            GSI3PK: 'REPORT#pending',
            GSI3SK: `${at}#${id}`,
          },
        },
      ],
      p.sub,
    );
    return { id, status: 'open' };
  }
  async reports(p: Principal, admin = false) {
    await this.active(p.sub);
    if (admin) requireRole(p, 'admin');
    const rows = admin
      ? await this.store.query('REPORT#pending', 'GSI3')
      : await this.store.query(`USER#${p.sub}`);
    const reports = [];
    for (const candidate of rows) {
      if (!candidate.SK.startsWith('REPORT#')) continue;
      const row = await this.store.get(candidate.PK, candidate.SK);
      if (!row || (admin && row.status !== 'open')) continue;
      const template =
        typeof row.slug === 'string'
          ? await this.store.get<Template>(`TEMPLATE#${row.slug}`, 'METADATA')
          : undefined;
      reports.push({
        share_url: template?.shortId && isLive(template) ? shareUrl(template.shortId) : null,
        id: row.id,
        template_id: row.slug,
        message: row.message,
        at: row.at,
        status: row.status,
        response: row.response ?? null,
        ...(admin ? { reporter_id: row.PK.slice(5) } : {}),
      });
    }
    return { reports };
  }
  async resolveReport(p: Principal, input: unknown) {
    requireRole(p, 'admin');
    await this.active(p.sub);
    const args = object(input);
    const id = text(args.report_id, 'report_id', 32);
    if (!/^[a-f0-9]{32}$/.test(id)) return fail(400, 'invalid_arguments', 'Invalid report ID.');
    const reporter = text(args.reporter_id, 'reporter_id', 255);
    const response = text(args.response, 'response').trim();
    const before = await this.store.get(`USER#${reporter}`, `REPORT#${id}`);
    if (!before || before.status !== 'open')
      return fail(409, 'conflict', 'Report is no longer open.');
    const after = {
      ...before,
      status: 'resolved',
      response,
      resolvedAt: this.now().toISOString(),
      resolvedBy: p.sub,
    };
    omitIndex(after, 'GSI3');
    await this.store.commit([{ before, after }], p.sub);
    return { id, status: 'resolved' };
  }
  async takedown(p: Principal, input: unknown) {
    requireRole(p, 'admin');
    const actor = await this.active(p.sub);
    const args = object(input),
      slug = slugOf(args.template_id);
    const reason = text(args.reason, 'reason');
    const m = await this.store.get<Template>(`TEMPLATE#${slug}`, 'METADATA');
    if (!m || !['published', 'deprecated'].includes(m.status))
      return fail(409, 'invalid_state', 'Only a published template can be unpublished.');
    if (m.publishingVersion)
      return fail(409, 'publishing', 'Finish the pending approval before unpublishing.');
    const at = this.now().toISOString();
    const next = { ...m, status: 'removed', updatedAt: at };
    omitIndex(next, 'GSI1');
    // The visibility change and creator-visible audit record are atomic. Stored
    // version history remains available privately; no new public downloads work.
    await this.store.commit(
      [
        { before: m, after: next },
        {
          after: {
            PK: m.PK,
            SK: `REVIEW#${at}#${unique()}`,
            version: m.currentVersion,
            decision: 'takedown',
            reviewer: String(actor.name),
            reviewerSub: p.sub,
            at,
            reason,
            note: '',
            comments: [],
            GSI2PK: `ACTOR#${p.sub}`,
            GSI2SK: at,
          },
        },
      ],
      p.sub,
    );
    return { template_id: m.id, status: 'removed' };
  }
  /**
   * The owner deletes their own template, in any state. It goes offline for
   * everyone at once: the link stops working, it leaves the catalog and the
   * review queue, and its public files are erased. Copies people already built
   * are their own and keep working. Its name is free at once: names are not
   * identities, and its link was its own and is never given to anything else.
   */
  async deleteTemplate(p: Principal, input: unknown) {
    await this.active(p.sub);
    const args = object(input);
    // Templates saved before the rename carry a `recipe:` id; their owner can still delete them.
    const slug = slugOf(
      typeof args.template_id === 'string'
        ? args.template_id.replace(/^recipe:/, '')
        : args.template_id,
    );
    if (args.confirm !== true)
      return fail(
        400,
        'confirmation',
        'Deleting cannot be undone. Ask the owner to confirm, then send confirm: true.',
      );
    // Its own record first, so deleting twice is not an error; else the caller's template of that name.
    const direct = await this.store.get<Template>(`TEMPLATE#${slug}`, 'METADATA');
    const found = direct?.ownerSub === p.sub ? direct : await this.findOwn(p, slug);
    if (found === 'several')
      return fail(
        409,
        'ambiguous_template',
        'You have more than one template with that name. Use the template_id that my_templates gives for the one you mean.',
      );
    const m = found;
    if (!m)
      return fail(
        404,
        'not_found',
        'That template is not in your account. It may already have been deleted.',
      );
    const done = {
      template_id: m.id,
      status: 'deleted',
      message:
        'Deleted. It is off the Ohhana platform: the link no longer works. Users already using it keep their local copy.',
    };
    const at = this.now().toISOString();
    // Its files are erased by the scheduled cleanup, which alone may delete stored files.
    const pending = { GSI3PK: TEMPLATE_DELETION, GSI3SK: `${at}#${slug}` };
    if (m.deletedAt) {
      // Asking again is not an error; make sure the cleanup still knows about it.
      if (!m.filesErasedAt && m.GSI3PK !== TEMPLATE_DELETION)
        await this.store.commit([{ before: m, after: { ...m, ...pending } }], p.sub);
      return done;
    }
    if (m.publishingVersion)
      return fail(409, 'publishing', 'An approval is being finalized. Try again in a moment.');
    const next = { ...m, status: 'removed', deletedAt: at, updatedAt: at, ...pending };
    omitIndex(next, 'GSI1');
    const versions = (await this.store.query(m.PK)).filter((row) => row.SK.startsWith('VERSION#'));
    await this.store.commit(
      [
        { before: m, after: next },
        // Nothing of it stays in the review queue.
        ...versions
          .filter((row) => row.GSI3PK !== undefined)
          .map((row) => {
            const after = { ...row, status: row.status === 'published' ? row.status : 'draft' };
            omitIndex(after, 'GSI3');
            return { before: row, after };
          }),
      ],
      p.sub,
    );
    return done;
  }
  /** Erase the stored files of templates their owners deleted. Safe to repeat. */
  private async eraseDeletedTemplates() {
    for (const candidate of await this.store.query(TEMPLATE_DELETION, 'GSI3')) {
      const m = await this.store.get<Template>(candidate.PK, 'METADATA');
      if (!m?.deletedAt || m.GSI3PK !== TEMPLATE_DELETION) continue;
      for (const row of await this.store.query(m.PK))
        if (row.SK.startsWith('VERSION#') && typeof row.assetPrefix === 'string')
          await this.assets.erase(`${row.assetPrefix}/`);
      await this.assets.erase(`private/templates/${m.slug}/`);
      const erased = { ...m, filesErasedAt: this.now().toISOString() };
      omitIndex(erased, 'GSI3');
      await this.store.commit([{ before: m, after: erased }]);
    }
  }
  async deleteAccount(p: Principal) {
    await this.active(p.sub);
    const at = this.now(),
      purgeAt = new Date(at.getTime() + 30 * 86400000).toISOString();
    await this.store.deactivate(p.sub, at.toISOString(), purgeAt);
    return { status: 'deactivated', purge_at: purgeAt };
  }
  /** Scheduled, idempotent purge. Never rely on DynamoDB TTL for account deletion. */
  async purgeDue() {
    // Deleted templates first, but a failure there must not hold up account deletion.
    let failed: unknown;
    try {
      await this.eraseDeletedTemplates();
    } catch (error) {
      failed = error;
    }
    await this.purgeAccounts();
    if (failed) throw failed as Error;
  }
  private async purgeAccounts() {
    for (const candidate of await this.store.query('INSTALL#expiry', 'GSI3')) {
      if (String(candidate.GSI3SK) > this.now().toISOString()) continue;
      const row = await this.store.get(candidate.PK, candidate.SK);
      if (row?.SK.startsWith('INSTALL#'))
        await this.store.commit([
          { before: row, after: expireInstallState(row, this.now().toISOString()) },
        ]);
    }
    for (const candidate of await this.store.query('DELETION#pending', 'GSI3')) {
      const job = await this.store.get(candidate.PK, candidate.SK);
      if (!job || String(job.purgeAt) > this.now().toISOString()) continue;
      const sub = String(job.sub);
      const profile = await this.store.get(`USER#${sub}`, 'PROFILE');
      if (profile && !profile.deletedAt) continue;
      for (const indexed of await this.store.query(`ACTOR#${sub}`, 'GSI2')) {
        const item = await this.store.get(indexed.PK, indexed.SK);
        if (!item) continue;
        if (item.SK.startsWith('RATING#')) {
          const m = await this.store.get(item.PK, 'METADATA');
          await this.store.commit([
            { before: item },
            ...(m
              ? [
                  {
                    before: m,
                    after: {
                      ...m,
                      ratingCount: Math.max(0, Number(m.ratingCount) - 1),
                      ratingSum: Math.max(0, Number(m.ratingSum) - Number(item.stars)),
                      ...(m.ratingDistribution
                        ? {
                            ratingDistribution: {
                              ...(m.ratingDistribution as Record<string, number>),
                              [String(item.stars)]: Math.max(
                                0,
                                Number(
                                  (m.ratingDistribution as Record<string, number>)[
                                    String(item.stars)
                                  ] ?? 0,
                                ) - 1,
                              ),
                            },
                          }
                        : {}),
                    },
                  },
                ]
              : []),
          ]);
        } else if (item.PK.startsWith('ANON_INSTALL#') && item.ownerSub === sub) {
          await this.store.commit([
            {
              before: item,
              after: {
                PK: item.PK,
                SK: item.SK,
                version: item.version,
                completed: item.completed,
                retired: true,
              },
            },
          ]);
        } else if (item.SK.startsWith('REVIEW#')) {
          const next: Row = { ...item, reviewer: 'Former reviewer' };
          delete next.reviewerSub;
          omitIndex(next, 'GSI2');
          await this.store.commit([{ before: item, after: next }]);
        }
      }
      for (const indexed of await this.store.query(`OWNER#${sub}`, 'GSI2')) {
        const m = await this.store.get<Template>(indexed.PK, 'METADATA');
        if (!m || m.ownerSub !== sub) continue;
        // A template its owner deleted is never kept: its files are already gone.
        const keep = !m.deletedAt && (m.installCount >= 10 || m.ratingCount > 0);
        // Hide while rewriting attribution; a retry resumes from the owner index.
        const hidden = { ...m, purgeStatus: m.purgeStatus ?? m.status, status: 'removed' };
        omitIndex(hidden, 'GSI1');
        if (m.status !== 'removed') await this.store.commit([{ before: m, after: hidden }]);
        for (const row of await this.store.query(m.PK)) {
          if (row.SK.startsWith('VERSION#')) {
            const version = row as VersionRow;
            if (version.bundleKey) {
              if (keep && version.status === 'published') {
                const files: Files = unpack(await this.assets.read(version.bundleKey));
                const manifest = JSON.parse(
                  Buffer.from(files['manifest.json']!).toString('utf8'),
                ) as Manifest;
                manifest.author = {
                  display_name: 'Former creator',
                  muse_account_id: 'former_creator',
                };
                const prompt = renderPrompt(manifest);
                files['manifest.json'] = Buffer.from(JSON.stringify(manifest, null, 2) + '\n');
                files['prompt.txt'] = Buffer.from(prompt);
                files['template.md'] = Buffer.from(renderRecipe(manifest, prompt));
                // Erase historic object versions so old author metadata is not retained.
                await this.assets.erase(`${version.assetPrefix}/`);
                for (const [name, bytes] of Object.entries(files))
                  await this.assets.write(`${version.assetPrefix}/${name}`, bytes, mime(name));
                await this.assets.write(
                  `${version.assetPrefix}/bundle.oh`,
                  pack(files),
                  'application/zip',
                );
                // Retain a recoverable anonymized private copy before erasing old data.
                const key = `private/retained/${m.slug}/${version.version}/`;
                await this.assets.write(`${key}bundle.oh`, pack(files), 'application/zip');
                await this.assets.write(
                  `${key}payload.json`,
                  Buffer.from(JSON.stringify({ manifest, masterPrompt: prompt })),
                  'application/json',
                );
                await this.store.commit([
                  {
                    before: row,
                    after: {
                      ...row,
                      bundleKey: `${key}bundle.oh`,
                      payloadKey: `${key}payload.json`,
                    },
                  },
                ]);
              } else {
                await this.assets.erase(`${version.assetPrefix}/`);
                await this.store.commit([{ before: row }]);
              }
            } else if (keep && version.status === 'published') {
              const manifest = structuredClone(row.manifest) as Manifest;
              manifest.author = {
                display_name: 'Former creator',
                muse_account_id: 'former_creator',
              };
              await this.store.commit([
                { before: row, after: { ...row, manifest, masterPrompt: renderPrompt(manifest) } },
              ]);
            } else await this.store.commit([{ before: row }]);
          } else if (row.SK.startsWith('REVIEW#')) await this.store.commit([{ before: row }]);
        }
        await this.assets.erase(`private/templates/${m.slug}/`);
        const current = (await this.store.get<Template>(m.PK, 'METADATA'))!;
        const next: Row = {
          ...current,
          author: { display_name: 'Former creator' },
          status:
            keep && current.currentVersion ? (current.purgeStatus ?? current.status) : 'removed',
        };
        delete next.ownerSub;
        delete next.purgeStatus;
        omitIndex(next, 'GSI2');
        Object.assign(next, listingIndex({ ...m, ...next, status: String(next.status) }));
        await this.store.commit([{ before: current, after: next }]);
      }
      await this.assets.erase(`drafts/${creatorId(sub)}/`);
      await this.assets.erase(`private/accounts/${creatorId(sub)}/`);
      if (typeof profile?.username === 'string') {
        const claim = await this.store.get(`USERNAME#${profile.username}`, 'CLAIM');
        if (claim?.sub === sub)
          await this.store.commit([
            {
              before: claim,
              after: {
                PK: claim.PK,
                SK: claim.SK,
                username: profile.username,
                retired: true,
              },
            },
          ]);
      }
      for (const row of await this.store.query(`USER#${sub}`))
        await this.store.commit([{ before: row }]);
      await this.store.commit([{ before: job }]);
    }
    return { status: 'complete' };
  }
}
