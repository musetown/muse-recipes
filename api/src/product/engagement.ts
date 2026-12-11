import { expireInstallState } from './install-state';
import { createHash, randomUUID } from 'node:crypto';
import type { Principal } from '@muse-recipes/auth/guard';
import { Catalog, compareVersions, object, slugOf, versionOf } from '../catalog/service';
import { CatalogError, type Metadata } from '../catalog/model';
import { RateLimitError } from '../catalog/rate-limit';
import { creatorId, type Products } from './service';
import type { Row } from './store';

const fail = (status: number, code: string, message: string): never => {
  throw new CatalogError(status, code, message);
};
const fields = (args: Record<string, unknown>, keys: string[]) => {
  if (Object.keys(args).some((key) => !keys.includes(key)))
    fail(400, 'invalid_arguments', 'Unknown argument.');
};
type Template = Row & Metadata & { ownerSub?: string; ratingDistribution?: Record<string, number> };
type Values = Record<string, unknown>;
interface Install extends Row {
  version: string;
  pinnedVersion: string | null;
  slotValues: Values;
  archivedSlotValues: Record<string, { value: unknown; expiresAt: string }>;
  installedAt: string;
  updatedAt: string;
  source: string;
  completedAt?: string;
  previousVersion?: string;
  rollbackUntil?: string;
  rerateMajor?: string;
  pending?: {
    id: string;
    from: string;
    to: string;
    kind: string;
    slots: Values;
    archives: Install['archivedSlotValues'];
    summary: string;
    expiresAt: string;
  };
}
interface AnonymousReceipt extends Row {
  version: string;
  completed: boolean;
  ownerSub?: string;
  retired?: boolean;
}

/** User data/Space storage never enters this service. Only private slot answers and template receipts. */
export class Engagement {
  constructor(
    readonly products: Products,
    readonly catalog: Catalog,
  ) {}
  private get store() {
    return this.products.store;
  }
  private get now() {
    return this.products.now();
  }
  private async publicTemplate(slug: string) {
    const m = await this.store.get<Template>(`TEMPLATE#${slug}`, 'METADATA');
    if (!m || !['published', 'deprecated'].includes(m.status))
      return fail(404, 'not_found', 'Template not found.');
    return m;
  }
  async viewerRating(slug: string, sub?: string): Promise<number | null> {
    if (!sub) return null;
    const row = await this.store.get(`TEMPLATE#${slug}`, `RATING#${sub}`);
    return typeof row?.stars === 'number' ? row.stars : null;
  }
  async ratingState(p: Principal, slug: string) {
    const profile = await this.products.active(p.sub);
    const m = await this.publicTemplate(slug);
    const rating = await this.store.get(m.PK, `RATING#${p.sub}`);
    return {
      stars: rating?.stars ?? null,
      rated_version: rating?.ratedVersion ?? null,
      can_rate:
        m.ownerSub !== p.sub &&
        this.now.getTime() - Date.parse(String(profile.createdAt)) >= 86400000,
      reason:
        m.ownerSub === p.sub
          ? 'Creators cannot rate their own templates.'
          : this.now.getTime() - Date.parse(String(profile.createdAt)) < 86400000
            ? 'Come back tomorrow: accounts must be at least 24 hours old.'
            : null,
    };
  }
  async rate(p: Principal, input: unknown) {
    const args = object(input);
    fields(args, ['template_id', 'stars', 'version']);
    const slug = slugOf(args.template_id),
      stars = Number(args.stars);
    if (typeof args.stars !== 'number' || !Number.isInteger(stars) || stars < 1 || stars > 5)
      return fail(400, 'invalid_arguments', 'stars must be an integer from 1 to 5.');
    const state = await this.ratingState(p, slug);
    if (!state.can_rate) return fail(403, 'rating_ineligible', state.reason!);
    const m = await this.publicTemplate(slug);
    const old = await this.store.get(m.PK, `RATING#${p.sub}`);
    const install = await this.store.get<Install>(`USER#${p.sub}`, `INSTALL#${slug}`);
    const version = versionOf(args.version ?? install?.version ?? m.currentVersion);
    await this.catalog.get({ slug, version });
    const at = this.now.toISOString(),
      day = at.slice(0, 10);
    const changes = old?.changeDay === day ? Number(old.changeCount) : 0;
    if (old && old.stars !== stars && changes >= 3) throw new RateLimitError(86400);
    const hour = Math.floor(this.now.getTime() / 3600000);
    const budget = await this.store.get(`RATE#rating#${p.sub}`, `HOUR#${hour}`);
    if (Number(budget?.count ?? 0) >= 10) throw new RateLimitError(3600);
    const distribution = { ...m.ratingDistribution };
    if (old)
      distribution[String(old.stars)] = Math.max(0, (distribution[String(old.stars)] ?? 0) - 1);
    distribution[String(stars)] = (distribution[String(stars)] ?? 0) + 1;
    const sameMinute = m.ratingMinute === at.slice(0, 16);
    const velocity = sameMinute ? Number(m.ratingVelocity ?? 0) + 1 : 1;
    await this.store.commit(
      [
        {
          before: old,
          after: {
            PK: m.PK,
            SK: `RATING#${p.sub}`,
            stars,
            ratedVersion: version,
            verifiedInstall: !!install,
            createdAt: old?.createdAt ?? at,
            updatedAt: at,
            changeDay: day,
            changeCount: changes + (old && old.stars !== stars ? 1 : 0),
            GSI2PK: `ACTOR#${p.sub}`,
            GSI2SK: `RATING#${slug}`,
          },
        },
        {
          before: m,
          after: {
            ...m,
            ratingCount: m.ratingCount + (old ? 0 : 1),
            ratingSum: m.ratingSum + stars - Number(old?.stars ?? 0),
            ratingDistribution: distribution,
            ratingMinute: at.slice(0, 16),
            ratingVelocity: velocity,
            ...(velocity >= 10
              ? { ratingFlaggedAt: at, GSI3PK: 'REVIEW#ratings', GSI3SK: at }
              : {}),
          },
        },
        {
          before: budget,
          after: {
            PK: `RATE#rating#${p.sub}`,
            SK: `HOUR#${hour}`,
            count: Number(budget?.count ?? 0) + 1,
            ttl: (hour + 2) * 3600,
          },
        },
      ],
      p.sub,
    );
    return {
      stars,
      rated_version: version,
      verified_install: !!install,
      rating: (await this.catalog.get({ slug })).rating,
    };
  }
  /** Count full external fetches, not internal rendering reads. Never persist a raw address. */
  async download(slug: string, sourceIp: string, sub?: string) {
    const at = this.now,
      day = at.toISOString().slice(0, 10);
    const identity = createHash('sha256')
      .update(`${day}:${sub ? `user:${sub}` : `ip:${sourceIp}`}`)
      .digest('hex');
    const PK = `RATE#download#${slug}`,
      SK = `${day}#${identity}`;
    for (let attempt = 0; attempt < 4; attempt++) {
      if (await this.store.get(PK, SK)) return;
      const m = await this.publicTemplate(slug);
      try {
        await this.store.commit([
          { after: { PK, SK, ttl: Math.floor(at.getTime() / 1000) + 2 * 86400 } },
          { before: m, after: { ...m, downloadCount: (m.downloadCount ?? 0) + 1 } },
        ]);
        return;
      } catch (e) {
        if (!(e instanceof CatalogError) || e.status !== 409 || attempt === 3) throw e;
      }
    }
  }
  private cleanArchives(install: Install) {
    return Object.fromEntries(
      Object.entries(install.archivedSlotValues ?? {}).filter(
        ([, value]) => value.expiresAt > this.now.toISOString(),
      ),
    );
  }
  private installView(row: Install) {
    return {
      template_id: row.SK.replace('INSTALL#', 'template:'),
      installed_version: row.version,
      track: 'stable',
      pinned_version: row.pinnedVersion,
      slot_values: row.slotValues,
      archived_slot_values: this.cleanArchives(row),
      installed_at: row.installedAt,
      updated_at: row.updatedAt,
      completed_at: row.completedAt ?? null,
      previous_version: row.previousVersion ?? null,
      rollback_until: row.rollbackUntil ?? null,
    };
  }
  async myInstalls(p: Principal, input: unknown = {}) {
    fields(object(input), []);
    await this.products.active(p.sub);
    const installs = (await this.store.query(`USER#${p.sub}`)).filter((r) =>
      r.SK.startsWith('INSTALL#'),
    ) as Install[];
    const items = [];
    for (const row of installs) {
      const update = (
        await this.catalog.updates({
          installed: [{ template_id: row.SK.slice(8), version: row.version }],
        })
      ).updates[0]!;
      const rating = await this.store.get(`TEMPLATE#${row.SK.slice(8)}`, `RATING#${p.sub}`);
      items.push({
        ...this.installView(row),
        update,
        rerate_suggested:
          !!row.rerateMajor &&
          !!rating &&
          String(rating.ratedVersion).split('.')[0] !== row.rerateMajor,
      });
    }
    return { installs: items };
  }
  /** Legacy UUID receipts are claimed on sign-in; answers stay on the client. */
  private async useLocal(p: Principal, input: unknown) {
    const args = object(input);
    fields(args, ['slug', 'version', 'action', 'install_id', 'applied']);
    const slug = slugOf(args.slug);
    if (
      typeof args.install_id !== 'string' ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
        args.install_id,
      )
    )
      return fail(400, 'invalid_arguments', 'install_id must be a client-generated UUID.');
    const installId = args.install_id.toLowerCase();
    const action = args.action ?? 'install';
    if (action !== 'install' && action !== 'complete')
      return fail(
        400,
        'local_state_required',
        'Keep updates, rollback, pins, answers and history in your local install record, or opt into account sync.',
      );
    const version = args.version === undefined ? undefined : versionOf(args.version);
    if (action === 'complete' && args.applied !== true)
      return fail(
        400,
        'invalid_arguments',
        'Complete only after successfully building and verifying the Space.',
      );
    if (action === 'install' && args.applied !== undefined)
      return fail(400, 'invalid_arguments', 'Use complete after applying the template.');
    const PK = `ANON_INSTALL#${createHash('sha256').update(`${slug}:${installId}`).digest('hex')}`;
    const SK = 'RECEIPT';
    for (let attempt = 0; attempt < 16; attempt++) {
      const before = await this.store.get<AnonymousReceipt>(PK, SK);
      if (before?.retired)
        return fail(
          410,
          'install_retired',
          'This receipt belongs to a deleted account. Use a new install ID.',
        );
      if (before?.ownerSub && before.ownerSub !== p.sub)
        return fail(403, 'install_owner', 'This install belongs to another account.');
      if (before && version && version !== before.version)
        return fail(409, 'version_mismatch', 'This install_id already belongs to another version.');
      if (action === 'complete' && !before)
        return fail(
          409,
          'install_required',
          'Fetch this template with install before confirming completion.',
        );
      const recipe = await this.catalog.get({
        slug,
        ...((before?.version ?? version) ? { version: before?.version ?? version } : {}),
      });
      const completed = !!before?.completed || action === 'complete';
      const counted = await this.store.get(`USER#${p.sub}`, `USE#${slug}`);
      const result = {
        install_id: installId,
        template_id: recipe.id,
        installed_version: recipe.version,
        state_storage: 'local' as const,
        build_completed: completed,
        status:
          action === 'complete' ? 'complete' : before ? 'already_registered' : 'ready_to_build',
        ...(action === 'install' ? { template: recipe } : {}),
      };
      if (before?.ownerSub === p.sub && before.completed === completed && (!completed || counted))
        return result;
      try {
        const countNow = completed && !counted && !before?.completed;
        const metadata = countNow ? await this.publicTemplate(slug) : undefined;
        await this.store.commit(
          [
            {
              before,
              after: {
                PK,
                SK,
                version: recipe.version,
                completed,
                ownerSub: p.sub,
                GSI2PK: `ACTOR#${p.sub}`,
                GSI2SK: `LOCAL_INSTALL#${PK}`,
              },
            },
            ...(completed && !counted
              ? [
                  {
                    after: {
                      PK: `USER#${p.sub}`,
                      SK: `USE#${slug}`,
                      version: recipe.version,
                      completedAt: this.now.toISOString(),
                    },
                  },
                ]
              : []),
            ...(metadata
              ? [
                  {
                    before: metadata,
                    after: { ...metadata, installCount: metadata.installCount + 1 },
                  },
                ]
              : []),
          ],
          p.sub,
        );
        return result;
      } catch (error) {
        if (!(error instanceof CatalogError) || error.status !== 409 || attempt === 15) throw error;
      }
    }
    return fail(409, 'conflict', 'This install changed. Retry using the same install_id.');
  }
  use(
    p: Principal,
    input: { install_id: string; [key: string]: unknown },
  ): ReturnType<Engagement['useLocal']>;
  use(p: Principal, input: unknown): ReturnType<Engagement['useSynced']>;
  async use(p: Principal, input: unknown) {
    await this.products.active(p.sub);
    return object(input).install_id !== undefined
      ? this.useLocal(p, input)
      : this.useSynced(p, input);
  }
  private async useSynced(p: Principal, input: unknown) {
    await this.products.active(p.sub);
    const args = object(input);
    fields(args, [
      'slug',
      'version',
      'action',
      'slot_values',
      'source',
      'operation_id',
      'safety',
      'applied',
    ]);
    const slug = slugOf(args.slug),
      action = args.action ?? 'install';
    if (
      typeof action !== 'string' ||
      !['install', 'update', 'rollback', 'confirm', 'pin', 'unpin', 'slots', 'complete'].includes(
        String(action),
      )
    )
      return fail(400, 'invalid_arguments', 'Unknown install action.');
    const PK = `USER#${p.sub}`,
      SK = `INSTALL#${slug}`;
    const before = await this.store.get<Install>(PK, SK);
    const at = this.now.toISOString();
    if (action === 'install') {
      const m = await this.publicTemplate(slug);
      const recipe = await this.catalog.get({
        slug,
        ...(args.version ? { version: args.version } : {}),
      });
      if (before)
        return {
          status: 'already_installed',
          install: this.installView(before),
          template: await this.catalog.get({ slug, version: before.version }),
        };
      const slots = this.slotValues(
        args.slot_values ?? {},
        recipe.slots.map((s) => s.id),
      );
      for (const slot of recipe.slots)
        if (!Object.hasOwn(slots, slot.id)) slots[slot.id] = slot.default;
      const source = args.source ?? 'mcp';
      if (typeof source !== 'string' || !['mcp', 'copy_link', 'download'].includes(source))
        return fail(400, 'invalid_arguments', 'Invalid source.');
      const row: Install = {
        PK,
        SK,
        version: recipe.version,
        pinnedVersion: null,
        slotValues: slots,
        archivedSlotValues: {},
        installedAt: at,
        updatedAt: at,
        source,
      };
      const counted = await this.store.get(PK, `USE#${slug}`);
      await this.store.commit(
        [
          { after: row },
          ...(!counted
            ? [
                { after: { PK, SK: `USE#${slug}`, version: recipe.version, completedAt: at } },
                { before: m, after: { ...m, installCount: m.installCount + 1 } },
              ]
            : []),
        ],
        p.sub,
      );
      return {
        status: 'installed',
        install: this.installView(row),
        template: recipe,
        build_completed: false,
      };
    }
    if (!before) return fail(404, 'not_found', 'Install not found.');
    let next: Install = {
      ...before,
      archivedSlotValues: this.cleanArchives(before),
      updatedAt: at,
    };
    if (action === 'pin' || action === 'unpin') {
      if (args.version && args.version !== before.version)
        return fail(409, 'version_mismatch', 'Roll back to that version before pinning it.');
      next.pinnedVersion = action === 'pin' ? before.version : null;
      delete next.pending;
    } else if (action === 'slots') {
      const current = await this.catalog.get({ slug, version: before.version });
      next.slotValues = {
        ...before.slotValues,
        ...this.slotValues(
          args.slot_values,
          current.slots.map((s) => s.id),
        ),
      };
      delete next.pending;
    } else if (action === 'complete') {
      if (args.applied !== true)
        return fail(400, 'invalid_arguments', 'Confirm only after a successful Space build.');
      next.completedAt = before.completedAt ?? at;
    } else if (action === 'confirm') {
      const pending = before.pending;
      if (
        !pending ||
        args.operation_id !== pending.id ||
        pending.expiresAt <= at ||
        pending.from !== before.version
      )
        return fail(409, 'stale_operation', 'Prepare this update again.');
      if (args.applied !== true || args.safety !== 'preserves_user_data')
        return fail(
          409,
          'safety_required',
          'Confirm only after applying safely without changing user data or personalisations.',
        );
      await this.catalog.get({ slug, version: pending.to });
      next = {
        ...next,
        version: pending.to,
        slotValues: pending.slots,
        archivedSlotValues: pending.archives,
        previousVersion: before.version,
        rollbackUntil: new Date(this.now.getTime() + 30 * 86400000).toISOString(),
        pinnedVersion: pending.kind === 'rollback' ? pending.to : before.pinnedVersion,
        ...(pending.from.split('.')[0] !== pending.to.split('.')[0]
          ? { rerateMajor: pending.to.split('.')[0] }
          : {}),
      };
      delete next.pending;
      next = expireInstallState(next, at);
      if (Buffer.byteLength(JSON.stringify(next)) > 300000)
        return fail(
          413,
          'install_too_large',
          'The private install record exceeds its storage limit.',
        );
      await this.store.commit([{ before, after: next }], p.sub);
      return {
        status: 'applied',
        install: this.installView(next),
        migration_summary: pending.summary,
      };
    } else {
      const m = await this.publicTemplate(slug);
      if (action === 'update' && before.pinnedVersion)
        return {
          status: 'pinned',
          latest_version: m.currentVersion,
          install: this.installView(before),
        };
      if (action === 'update' && m.status === 'deprecated')
        return { status: 'deprecated', install: this.installView(before) };
      if (
        action === 'rollback' &&
        (!before.previousVersion || !before.rollbackUntil || before.rollbackUntil <= at)
      )
        return fail(409, 'rollback_expired', 'Rollback is available for 30 days after an update.');
      const target = action === 'rollback' ? before.previousVersion! : m.currentVersion;
      if (args.version && args.version !== target)
        return fail(
          409,
          'version_mismatch',
          'The requested version is not the current update/rollback target.',
        );
      if (action === 'update' && compareVersions(target, before.version) <= 0)
        return { status: 'up_to_date', install: this.installView(before) };
      const recipe = await this.catalog.get({ slug, version: target });
      const current = await this.catalog.get({ slug, version: before.version });
      const slots = { ...before.slotValues },
        archives = this.cleanArchives(before);
      for (const id of Object.keys(slots))
        if (!recipe.slots.some((s) => s.id === id)) {
          archives[id] = {
            value: slots[id],
            expiresAt: new Date(this.now.getTime() + 90 * 86400000).toISOString(),
          };
          delete slots[id];
        }
      for (const slot of recipe.slots)
        if (!Object.hasOwn(slots, slot.id)) {
          slots[slot.id] = Object.hasOwn(archives, slot.id)
            ? archives[slot.id]!.value
            : slot.default;
          delete archives[slot.id];
        }
      const major = target.split('.')[0] !== before.version.split('.')[0];
      const removed = current.slots
        .filter((s) => !recipe.slots.some((v) => v.id === s.id))
        .map((s) => s.id);
      const added = recipe.slots
        .filter((s) => !current.slots.some((v) => v.id === s.id))
        .map((s) => s.id);
      const summary = `${before.version} → ${target}. ${recipe.changelog
        .filter((c) =>
          action === 'rollback'
            ? c.version === target
            : compareVersions(c.version, before.version) > 0 &&
              compareVersions(c.version, target) <= 0,
        )
        .map((c) => c.summary)
        .join(
          ' ',
        )}${major ? ` Migration: archived removed slots (${removed.join(', ') || 'none'}); added slots use saved answers/defaults or remain empty (${added.join(', ') || 'none'}). Existing answers and user data are preserved.` : ''}`;
      next.pending = {
        id: randomUUID(),
        from: before.version,
        to: target,
        kind: action,
        slots,
        archives,
        summary,
        expiresAt: new Date(this.now.getTime() + 3600000).toISOString(),
      };
      next = expireInstallState(next, at);
      if (Buffer.byteLength(JSON.stringify(next)) > 300000)
        return fail(
          413,
          'install_too_large',
          'The private install record exceeds its storage limit.',
        );
      await this.store.commit([{ before, after: next }], p.sub);
      return {
        status: 'ready_to_apply',
        operation_id: next.pending!.id,
        template: recipe,
        previous_template: current,
        slot_values: slots,
        migration_summary: summary,
        instructions:
          'Compare with the actual Space. Automatically apply template content for all bump classes only when user data and personalisations are preserved. Ask if unsafe or uncertain. Confirm after successful application; do not treat preparation as completion.',
      };
    }
    next = expireInstallState(next, at);
    if (Buffer.byteLength(JSON.stringify(next)) > 300000)
      return fail(
        413,
        'install_too_large',
        'The private install record exceeds its storage limit.',
      );
    await this.store.commit([{ before, after: next }], p.sub);
    return { status: action, install: this.installView(next) };
  }
  private slotValues(input: unknown, allowed: string[]) {
    const values = object(input);
    if (
      Buffer.byteLength(JSON.stringify(values)) > 32768 ||
      Object.keys(values).some((k) => !allowed.includes(k))
    )
      return fail(
        400,
        'invalid_arguments',
        'slot_values must contain only declared slot IDs and fit within 32 KB.',
      );
    return { ...values };
  }
  async creator(handle: string) {
    const legacy = /^creator_[a-f0-9]{32}$/.test(handle);
    if (!legacy && (!/^[a-z][a-z0-9_-]{1,28}[a-z0-9]$/.test(handle) || /[-_]{2}/.test(handle)))
      return fail(404, 'not_found', 'Creator not found.');
    const rows = await this.catalog.publicMetadata();
    const claim = legacy ? undefined : await this.store.get(`USERNAME#${handle}`, 'CLAIM');
    const sub = legacy
      ? rows.find((r) => r.ownerSub && creatorId(r.ownerSub) === handle)?.ownerSub
      : typeof claim?.sub === 'string'
        ? claim.sub
        : undefined;
    if (!sub) return fail(404, 'not_found', 'Creator not found.');
    const profile = await this.store.get(`USER#${sub}`, 'PROFILE');
    if (!profile || profile.deletedAt || (!legacy && profile.username !== handle))
      return fail(404, 'not_found', 'Creator not found.');
    const owned = rows.filter((r) => r.ownerSub === sub);
    return {
      handle,
      display_name: legacy ? owned[0]!.author.display_name : `@${handle}`,
      member_since: String(profile.createdAt),
      installs: owned.reduce((sum, r) => sum + r.installCount, 0),
      downloads: owned.some((r) => r.downloadCount === undefined)
        ? null
        : owned.reduce((sum, r) => sum + r.downloadCount!, 0),
      templates: await Promise.all(owned.map((r) => this.catalog.get({ slug: r.slug }))),
    };
  }
}
