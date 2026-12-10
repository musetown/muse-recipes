/** Shapes the admin API returns, and the small pure helpers the console's views share. */

export interface SessionUser {
  id: string;
  name: string;
  email: string;
  picture: string | null;
  role: string;
}

export interface Overview {
  totals: {
    users: number;
    new_users_7d: number;
    submissions: number;
    submissions_7d: number;
    pending_submissions: number;
    templates_live: number;
    templates_listed: number;
    downloads: number;
    uses: number;
  };
  top_templates: {
    slug: string;
    title: string;
    downloads: number;
    uses: number;
    share_url: string | null;
  }[];
  recent: {
    type: 'signup' | 'submission';
    at: string;
    title: string;
    detail: string;
    user_id: string | null;
    slug: string | null;
    version: string | null;
  }[];
  truncated: boolean;
}

export interface UserRow {
  id: string;
  name: string;
  email: string;
  picture: string | null;
  username: string | null;
  role: string;
  created_at: string;
  last_seen_at: string;
  deleted_at: string | null;
  templates: number;
}
export interface UserList {
  users: UserRow[];
  total: number;
  matched: number;
  truncated: boolean;
}
export interface UserDetail {
  user: UserRow;
  templates: {
    slug: string;
    title: string;
    status: string;
    visibility: string;
    current_version: string | null;
    share_url: string | null;
    downloads: number;
    uses: number;
    updated_at: string;
  }[];
  used: { slug: string; version: string | null; at: string | null }[];
  activity: {
    active_sessions: number;
    connected_clients: number;
    uploads: number;
    installs: number;
    reports: number;
  };
}

export type Severity = 'high' | 'medium' | 'low' | 'info';
/** The automated review report on a submission. `null` when none was run. */
export interface Moderation {
  status: 'pending' | 'complete' | 'failed';
  recommendation: 'accept' | 'send_back' | 'reject' | null;
  summary: string;
  findings: { severity: Severity; category: string; message: string }[];
  draft_feedback: string;
  model: string;
  generated_at: string;
  approved_at?: string;
  approved_by?: string;
  reason?: string;
}
export interface Validation {
  status: string;
  findings: { rule: string; message: string; severity: string }[];
}
export interface QueueItem {
  slug: string;
  version: string;
  title: string;
  status: string;
  kind: 'listing' | 'update' | 'held';
  visibility: string;
  share_url: string | null;
  submitted_at?: string;
  validation: Validation;
  moderation?: Moderation | null;
}
export interface Queue {
  items: QueueItem[];
  checklist: string[];
}
export interface Inspection {
  slug: string;
  version: string;
  status: string;
  validation: Validation;
  manifest?: { name?: string; description?: string; categories?: string[]; tags?: string[] };
  files: Record<string, string>;
  screenshots: { url: string; alt: string }[];
  bundle_url: string;
  moderation?: Moderation | null;
}
export interface SubmissionRow {
  slug: string;
  version: string;
  title: string;
  state: 'pending' | 'accepted' | 'sent_back' | 'taken_down' | 'draft';
  submitted_at: string;
  owner: { id: string; name: string; username: string | null } | null;
  share_url: string | null;
}

export type Route =
  | { view: 'overview' }
  | { view: 'users' }
  | { view: 'user'; id: string }
  | { view: 'submissions' }
  | { view: 'submission'; slug: string; version: string };

/** The view a console URL shows. Anything unknown is the overview. */
export function parseRoute(pathname: string): Route {
  const [first, second, third, extra] = pathname.split('/').filter(Boolean).map(decode);
  if (extra !== undefined) return { view: 'overview' };
  if (first === 'users')
    return second && third === undefined ? { view: 'user', id: second } : { view: 'users' };
  if (first === 'submissions')
    return second && third
      ? { view: 'submission', slug: second, version: third }
      : { view: 'submissions' };
  return { view: 'overview' };
}
const decode = (part: string) => {
  try {
    return decodeURIComponent(part);
  } catch {
    return part;
  }
};

export function routePath(route: Route): string {
  switch (route.view) {
    case 'overview':
      return '/';
    case 'users':
      return '/users';
    case 'user':
      return `/users/${encodeURIComponent(route.id)}`;
    case 'submissions':
      return '/submissions';
    case 'submission':
      return `/submissions/${encodeURIComponent(route.slug)}/${encodeURIComponent(route.version)}`;
  }
}

/**
 * Private review files are served at `/delivery/…` and need this host's own
 * session cookie, so a link the API built for the site's host is read through
 * this one. Anything else (a presigned storage URL) is left alone; a URL that
 * is not HTTPS or a local path is dropped.
 */
export function privateFileUrl(url: string): string | null {
  // An inline picture can only ever be drawn; it cannot run or load anything.
  if (/^\/(?!\/)/.test(url) || /^data:image\/(png|webp|svg\+xml)[;,]/.test(url)) return url;
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:') return null;
  return parsed.pathname.startsWith('/delivery/') ? parsed.pathname : parsed.toString();
}

/** A link is only ever followed if it is HTTPS or a path on this host. */
export function safeLink(url: string | null | undefined): string | null {
  if (!url) return null;
  if (/^\/(?!\/)/.test(url)) return url;
  try {
    return new URL(url).protocol === 'https:' ? url : null;
  } catch {
    return null;
  }
}

export const count = (value: number) => value.toLocaleString('en-US');

export function day(iso: string | null | undefined): string {
  if (!iso) return '—';
  const date = new Date(iso);
  return Number.isNaN(date.getTime())
    ? '—'
    : date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

/** "3h ago", for the lists where recency is the point. */
export function ago(iso: string | null | undefined, now = Date.now()): string {
  if (!iso) return '—';
  const then = new Date(iso).getTime();
  if (Number.isNaN(then)) return '—';
  const minutes = Math.max(0, Math.round((now - then) / 60000));
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.round(hours / 24);
  return days < 30 ? `${days}d ago` : day(iso);
}

export const RECOMMENDATION: Record<string, string> = {
  accept: 'Recommends accepting',
  send_back: 'Recommends sending back',
  reject: 'Recommends rejecting',
};
export const STATE: Record<SubmissionRow['state'], string> = {
  pending: 'Awaiting review',
  accepted: 'Accepted',
  sent_back: 'Sent back',
  taken_down: 'Taken down',
  draft: 'Draft',
};
export const KIND: Record<QueueItem['kind'], string> = {
  listing: 'New template · live by link',
  update: 'Update to a listed template',
  held: 'New template · not live until accepted',
};
export const CHECKS: Record<string, string> = {
  coherent: 'The template is coherent and useful',
  starts_empty: 'The Space starts empty, with no personal data',
  customization: 'Customization questions make sense',
  consistent: 'Prompt, spec, and recipe agree',
  screenshots: 'Screenshots match a real fresh-paste build',
  safe_original: 'Content is safe and original',
  category_tags: 'Category and tags fit',
};

/** One line for a queue row about its automated review. */
export function moderationLabel(m: Moderation | null | undefined): string {
  if (!m) return 'No automated review';
  if (m.status === 'pending') return 'Automated review pending';
  if (m.status === 'failed') return 'Automated review failed';
  return RECOMMENDATION[m.recommendation ?? ''] ?? 'Automated review complete';
}
