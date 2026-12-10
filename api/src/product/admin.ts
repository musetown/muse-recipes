import { requireRole, type Principal } from '@muse-recipes/auth/guard';
import { CatalogError, isLive, shareUrl, visibility, type Metadata } from '../catalog/model';
import type { ProductStore, Row } from './store';

/**
 * Read-only views for the admin console (admin.ohhana.ai): the overview
 * counts, user search and one user's detail. Admin role only; the route also
 * checks the role stored now, not the one in the token.
 *
 * Counts and search read the whole table (`ProductStore.scan`). That is fine
 * for a community of this size and is bounded; `truncated` says when the bound
 * was hit and the numbers are a floor.
 */

type Template = Row & Metadata & { ownerSub: string };
interface Profile extends Row {
  sub: string;
  name: string;
  email: string;
  picture?: string;
  role?: string;
  username?: string;
  createdAt: string;
  lastSeenAt: string;
  deletedAt?: string;
}
interface VersionRow extends Row {
  slug: string;
  version: string;
  status: string;
  listingReview?: string;
  submittedAt?: string;
  publishedAt?: string;
  updatedAt: string;
}

const DAY = 86400000;
const fail = (status: number, code: string, message: string): never => {
  throw new CatalogError(status, code, message);
};

const userView = (p: Profile, templates = 0) => ({
  id: p.sub,
  name: p.name,
  email: p.email,
  picture: p.picture ?? null,
  username: p.username ?? null,
  role: p.role ?? 'user',
  created_at: p.createdAt,
  last_seen_at: p.lastSeenAt,
  deleted_at: p.deletedAt ?? null,
  templates,
});

/** What a version is waiting for, in the console's words. */
const submissionState = (v: VersionRow, m: Template | undefined) =>
  m?.status === 'removed'
    ? 'taken_down'
    : v.status === 'in_review' || v.status === 'publishing'
      ? 'pending'
      : v.status === 'published'
        ? v.listingReview === 'pending'
          ? 'pending'
          : v.listingReview === 'changes_requested'
            ? 'sent_back'
            : 'accepted'
        : v.submittedAt
          ? 'sent_back'
          : 'draft';

export class AdminConsole {
  constructor(
    readonly store: ProductStore,
    readonly now = () => new Date(),
  ) {}

  private async snapshot() {
    const { rows, truncated } = await this.store.scan(['PROFILE', 'METADATA'], ['VERSION#']);
    const profiles = rows.filter(
      (r) => r.SK === 'PROFILE' && r.PK.startsWith('USER#'),
    ) as Profile[];
    const templates = rows.filter(
      (r) => r.SK === 'METADATA' && r.PK.startsWith('TEMPLATE#'),
    ) as Template[];
    const versions = rows.filter(
      (r) => r.SK.startsWith('VERSION#') && r.PK.startsWith('TEMPLATE#'),
    ) as VersionRow[];
    return { profiles, templates, versions, truncated };
  }

  /** Every version that was ever submitted, newest first. */
  private submissions(
    versions: VersionRow[],
    templates: Template[],
    profiles: Profile[],
  ): {
    slug: string;
    version: string;
    title: string;
    state: string;
    submitted_at: string;
    owner: { id: string; name: string; username: string | null } | null;
    share_url: string | null;
  }[] {
    const bySlug = new Map(templates.map((m) => [m.PK, m]));
    const bySub = new Map(profiles.map((p) => [p.sub, p]));
    return versions
      .filter((v) => v.submittedAt)
      .map((v) => {
        const m = bySlug.get(v.PK);
        const owner = m && bySub.get(m.ownerSub);
        return {
          slug: v.slug,
          version: v.version,
          title: m?.title ?? v.slug,
          state: submissionState(v, m),
          submitted_at: v.submittedAt!,
          owner: owner
            ? { id: owner.sub, name: owner.name, username: owner.username ?? null }
            : null,
          share_url: m && isLive(m) && m.currentVersion && m.shortId ? shareUrl(m.shortId) : null,
        };
      })
      .sort((a, b) => b.submitted_at.localeCompare(a.submitted_at));
  }

  async overview(p: Principal) {
    requireRole(p, 'admin');
    const { profiles, templates, versions, truncated } = await this.snapshot();
    const since = new Date(this.now().getTime() - 7 * DAY).toISOString();
    const users = profiles.filter((u) => !u.deletedAt);
    const live = templates.filter((m) => m.status !== 'removed');
    const submissions = this.submissions(versions, templates, profiles);
    const recent = [
      ...users.map((u) => ({
        type: 'signup' as const,
        at: u.createdAt,
        title: u.name,
        detail: u.username ? `@${u.username}` : u.email,
        user_id: u.sub,
        slug: null as string | null,
        version: null as string | null,
      })),
      ...submissions.map((s) => ({
        type: 'submission' as const,
        at: s.submitted_at,
        title: s.title,
        detail: `v${s.version} · ${s.state.replace('_', ' ')}`,
        user_id: s.owner?.id ?? null,
        slug: s.slug,
        version: s.version,
      })),
    ]
      .sort((a, b) => b.at.localeCompare(a.at))
      .slice(0, 12);
    return {
      totals: {
        users: users.length,
        new_users_7d: users.filter((u) => u.createdAt >= since).length,
        submissions: submissions.length,
        submissions_7d: submissions.filter((s) => s.submitted_at >= since).length,
        pending_submissions: submissions.filter((s) => s.state === 'pending').length,
        templates_live: live.filter((m) => isLive(m) && m.currentVersion).length,
        templates_listed: live.filter((m) => visibility(m) === 'listed').length,
        downloads: live.reduce((sum, m) => sum + (m.downloadCount ?? 0), 0),
        uses: live.reduce((sum, m) => sum + (m.installCount ?? 0), 0),
      },
      top_templates: live
        .filter((m) => isLive(m) && m.currentVersion)
        .sort(
          (a, b) =>
            (b.installCount ?? 0) +
            (b.downloadCount ?? 0) -
            ((a.installCount ?? 0) + (a.downloadCount ?? 0)),
        )
        .slice(0, 5)
        .map((m) => ({
          slug: m.slug,
          title: m.title,
          downloads: m.downloadCount ?? 0,
          uses: m.installCount ?? 0,
          share_url: m.shortId ? shareUrl(m.shortId) : null,
        })),
      recent,
      truncated,
    };
  }

  async submissionHistory(p: Principal) {
    requireRole(p, 'admin');
    const { profiles, templates, versions, truncated } = await this.snapshot();
    return {
      submissions: this.submissions(versions, templates, profiles).slice(0, 200),
      truncated,
    };
  }

  async users(p: Principal, query: string) {
    requireRole(p, 'admin');
    if (query.length > 200) return fail(400, 'invalid_arguments', 'query: at most 200 characters.');
    const { profiles, templates, truncated } = await this.snapshot();
    const owned = new Map<string, number>();
    for (const m of templates)
      if (m.status !== 'removed') owned.set(m.ownerSub, (owned.get(m.ownerSub) ?? 0) + 1);
    const needle = query.trim().toLowerCase().replace(/^@/, '');
    const matches = profiles.filter(
      (u) =>
        !needle ||
        [u.name, u.email, u.username, u.sub].some((value) =>
          String(value ?? '')
            .toLowerCase()
            .includes(needle),
        ),
    );
    return {
      users: matches
        .sort((a, b) => String(b.lastSeenAt).localeCompare(String(a.lastSeenAt)))
        .slice(0, 100)
        .map((u) => userView(u, owned.get(u.sub) ?? 0)),
      total: profiles.length,
      matched: matches.length,
      truncated,
    };
  }

  async user(p: Principal, id: string) {
    requireRole(p, 'admin');
    if (!/^[\w.-]{1,128}$/.test(id)) return fail(404, 'not_found', 'User not found.');
    const rows = await this.store.query(`USER#${id}`);
    const profile = rows.find((r) => r.SK === 'PROFILE') as Profile | undefined;
    if (!profile) return fail(404, 'not_found', 'User not found.');
    const templates = [];
    for (const index of await this.store.query(`OWNER#${id}`, 'GSI2')) {
      const m = await this.store.get<Template>(index.PK, 'METADATA');
      if (!m || m.ownerSub !== id) continue;
      templates.push({
        slug: m.slug,
        title: m.title,
        status: m.status,
        visibility: visibility(m),
        current_version: m.currentVersion || null,
        share_url: isLive(m) && m.currentVersion && m.shortId ? shareUrl(m.shortId) : null,
        downloads: m.downloadCount ?? 0,
        uses: m.installCount ?? 0,
        updated_at: m.updatedAt,
      });
    }
    const now = Math.floor(this.now().getTime() / 1000);
    const sessions = rows.filter(
      (r) => r.SK.startsWith('SESSION#') && r.revokedAt === undefined && Number(r.expiresAt) > now,
    );
    return {
      user: userView(profile, templates.length),
      templates: templates.sort((a, b) => b.updated_at.localeCompare(a.updated_at)),
      used: rows
        .filter((r) => r.SK.startsWith('USE#'))
        .map((r) => ({
          slug: r.SK.slice(4),
          version: (r.version as string | undefined) ?? null,
          at: (r.completedAt as string | undefined) ?? null,
        }))
        .sort((a, b) => String(b.at).localeCompare(String(a.at))),
      activity: {
        active_sessions: sessions.length,
        connected_clients: new Set(sessions.map((s) => s.clientId)).size,
        uploads: rows.filter((r) => r.SK.startsWith('UPLOAD#')).length,
        installs: rows.filter((r) => r.SK.startsWith('INSTALL#')).length,
        reports: rows.filter((r) => r.SK.startsWith('REPORT#')).length,
      },
    };
  }
}
