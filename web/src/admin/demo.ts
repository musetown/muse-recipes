import type {
  Inspection,
  Moderation,
  Overview,
  Queue,
  SubmissionRow,
  UserDetail,
  UserRow,
} from './model';

/**
 * Made-up data for looking at the console under `npm run dev`
 * (`/admin-console.html?demo`). Loaded only by the dev server: the import is
 * behind `import.meta.env.DEV`, so none of this is in the production build.
 * `?demo=signed-out` and `?demo=forbidden` show the two refusals.
 */

const now = Date.now();
const at = (hoursAgo: number) => new Date(now - hoursAgo * 3600000).toISOString();

const person = (
  id: string,
  name: string,
  username: string | null,
  joined: number,
  seen: number,
  templates = 0,
  role = 'user',
): UserRow => ({
  id,
  name,
  email: `${name.toLowerCase().replace(/[^a-z]+/g, '.')}@example.com`,
  picture: null,
  username,
  role,
  created_at: at(joined),
  last_seen_at: at(seen),
  deleted_at: null,
  templates,
});
const users: UserRow[] = [
  person('104200000000000000001', 'Demo Admin', 'demo', 900, 0.1, 2, 'admin'),
  person('104200000000000000002', 'Mira Okafor', 'mira', 310, 2, 3),
  person('104200000000000000003', 'Jonas Lindqvist', 'jonas', 200, 5, 1),
  person('104200000000000000004', 'Priya Raman', 'priya', 96, 9, 2),
  person('104200000000000000005', 'Theo Marchetti', null, 30, 26, 0),
  person('104200000000000000006', 'Aiko Tanaka', 'aiko', 20, 31, 1),
  person('104200000000000000007', 'Sam Whitfield', null, 3, 3, 0),
];

const report: Moderation = {
  status: 'complete',
  recommendation: 'send_back',
  summary:
    'A clear, useful habit tracker with a coherent prompt and honest screenshots. Two things hold it back: one screenshot shows what looks like a real email address, and the description is too generic to tell it apart from other trackers. Neither is hard to fix.',
  findings: [
    {
      severity: 'high',
      category: 'Private information',
      message:
        'Screenshot 2 shows an email address in the profile corner. Replace it with a placeholder before listing.',
    },
    {
      severity: 'medium',
      category: 'Description',
      message:
        '“A simple tracker for your habits” does not say what is distinctive. Mention the garden metaphor and weekly review.',
    },
    {
      severity: 'low',
      category: 'Quality',
      message: 'The customization question about reminder times offers no default.',
    },
    {
      severity: 'info',
      category: 'Safety',
      message: 'No harmful content, spam signals or licensing concerns found.',
    },
  ],
  draft_feedback:
    'Thanks for submitting Habit Garden — it is a lovely idea and the build instructions are clear.\n\nTwo changes before we can list it:\n\n1. Screenshot 2 shows an email address in the top-right corner. Please retake it with placeholder details.\n2. The description is quite generic. Tell people what makes it different: the garden that grows with each streak, and the weekly review.\n\nOptional: give the reminder-time question a sensible default.\n\nResubmit whenever you are ready and we will take another look.',
  model: 'claude-sonnet-5-5',
  generated_at: at(4),
};

const queue: Queue = {
  checklist: [
    'coherent',
    'starts_empty',
    'customization',
    'consistent',
    'screenshots',
    'safe_original',
    'category_tags',
  ],
  items: [
    {
      slug: 'habit-garden',
      version: '1.0.0',
      title: 'Habit Garden',
      status: 'in_review',
      kind: 'held',
      visibility: 'in_review',
      share_url: null,
      submitted_at: at(4),
      validation: { status: 'pass', findings: [] },
      moderation: report,
    },
    {
      slug: 'trip-ledger',
      version: '1.2.0',
      title: 'Trip Ledger',
      status: 'in_review',
      kind: 'update',
      visibility: 'listed',
      share_url: 'https://ohhana.ai/s/Dm0TripLedger000000000',
      submitted_at: at(11),
      validation: { status: 'pass', findings: [] },
      moderation: {
        ...report,
        recommendation: 'accept',
        summary:
          'A small, well-scoped update that adds currency conversion. Text, screenshots and prompt agree, and nothing private or unsafe was found.',
        findings: [],
        draft_feedback: '',
        generated_at: at(11),
      },
    },
    {
      slug: 'reading-nook',
      version: '1.0.0',
      title: 'Reading Nook',
      status: 'in_review',
      kind: 'held',
      visibility: 'in_review',
      share_url: null,
      submitted_at: at(0.2),
      validation: { status: 'pass', findings: [] },
      moderation: {
        ...report,
        status: 'pending',
        recommendation: null,
        summary: '',
        findings: [],
        draft_feedback: '',
      },
    },
  ],
};

const owner = (index: number) => {
  const u = users[index]!;
  return { id: u.id, name: u.name, username: u.username };
};
const submissions: SubmissionRow[] = [
  {
    slug: 'reading-nook',
    version: '1.0.0',
    title: 'Reading Nook',
    state: 'pending',
    submitted_at: at(0.2),
    owner: owner(5),
    share_url: null,
  },
  {
    slug: 'habit-garden',
    version: '1.0.0',
    title: 'Habit Garden',
    state: 'pending',
    submitted_at: at(4),
    owner: owner(3),
    share_url: null,
  },
  {
    slug: 'trip-ledger',
    version: '1.2.0',
    title: 'Trip Ledger',
    state: 'pending',
    submitted_at: at(11),
    owner: owner(1),
    share_url: 'https://ohhana.ai/s/Dm0TripLedger000000000',
  },
  {
    slug: 'pantry-planner',
    version: '1.0.1',
    title: 'Pantry Planner',
    state: 'accepted',
    submitted_at: at(60),
    owner: owner(1),
    share_url: 'https://ohhana.ai/s/Dm0PantryPlanner000000',
  },
  {
    slug: 'trip-ledger',
    version: '1.1.0',
    title: 'Trip Ledger',
    state: 'accepted',
    submitted_at: at(130),
    owner: owner(1),
    share_url: 'https://ohhana.ai/s/Dm0TripLedger000000000',
  },
  {
    slug: 'focus-timer',
    version: '1.0.0',
    title: 'Focus Timer',
    state: 'sent_back',
    submitted_at: at(190),
    owner: owner(2),
    share_url: null,
  },
  {
    slug: 'free-gift-cards',
    version: '1.0.0',
    title: 'Free Gift Cards',
    state: 'taken_down',
    submitted_at: at(400),
    owner: owner(4),
    share_url: null,
  },
];

const overview: Overview = {
  totals: {
    users: 1284,
    new_users_7d: 96,
    submissions: 47,
    submissions_7d: 9,
    pending_submissions: 3,
    templates_live: 31,
    templates_listed: 24,
    downloads: 5210,
    uses: 3876,
  },
  top_templates: [
    ['pantry-planner', 'Pantry Planner', 1420, 1105],
    ['trip-ledger', 'Trip Ledger', 1180, 902],
    ['apartment-gym', 'Apartment Gym Workout', 905, 771],
    ['study-sprint', 'Study Sprint', 610, 402],
    ['plant-care', 'Plant Care Log', 388, 290],
  ].map(([slug, title, downloads, uses]) => ({
    slug: String(slug),
    title: String(title),
    downloads: Number(downloads),
    uses: Number(uses),
    share_url: `https://ohhana.ai/s/Dm0${String(slug).replace(/-/g, '').padEnd(19, '0').slice(0, 19)}`,
  })),
  recent: [
    ...submissions.slice(0, 4).map((s) => ({
      type: 'submission' as const,
      at: s.submitted_at,
      title: s.title,
      detail: `v${s.version} · ${s.state.replace('_', ' ')}`,
      user_id: s.owner?.id ?? null,
      slug: s.slug,
      version: s.version,
    })),
    ...users.slice(4).map((u) => ({
      type: 'signup' as const,
      at: u.created_at,
      title: u.name,
      detail: u.username ? `@${u.username}` : u.email,
      user_id: u.id,
      slug: null,
      version: null,
    })),
  ].sort((a, b) => b.at.localeCompare(a.at)),
  truncated: false,
};

/** A flat placeholder picture, so the screenshots strip has something to lay out. */
const shot = (label: string, tint: string) =>
  `data:image/svg+xml,${encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="390" height="700"><rect width="390" height="700" fill="${tint}"/><rect x="28" y="60" width="220" height="22" rx="6" fill="#fff" opacity=".85"/><rect x="28" y="110" width="334" height="150" rx="16" fill="#fff" opacity=".7"/><rect x="28" y="280" width="334" height="90" rx="16" fill="#fff" opacity=".55"/><rect x="28" y="390" width="334" height="90" rx="16" fill="#fff" opacity=".55"/><text x="28" y="660" font-family="sans-serif" font-size="18" fill="#fff">${label}</text></svg>`,
  )}`;

const inspection = (slug: string, version: string): Inspection => {
  const item = queue.items.find((i) => i.slug === slug && i.version === version) ?? queue.items[0]!;
  return {
    slug: item.slug,
    version: item.version,
    status: item.status,
    validation: item.validation,
    manifest: {
      name: item.title,
      description:
        item.slug === 'habit-garden'
          ? 'A simple tracker for your habits.'
          : 'A demo submission for looking at the console.',
    },
    files: {
      'manifest.json': JSON.stringify(
        { name: item.title, version: item.version, categories: ['productivity'] },
        null,
        2,
      ),
      'prompt.txt': `Build me "${item.title}".\n\nAsk me three questions first:\n1. Which habits do I want to grow?\n2. What time should reminders arrive?\n3. Which day is my weekly review?\n\nThen build the Space with an empty garden.`,
      'template.md': `# ${item.title}\n\nA garden that grows with each streak.\n\n## What you get\n\n- A daily check-in\n- A weekly review\n`,
      'skill.md': '# Ohhana skill\n\n(Generated; identical for every template.)\n',
    },
    screenshots: [
      { url: shot('Today', '#6f9f7b'), alt: 'Today view with three habits' },
      { url: shot('Garden', '#8f8fc9'), alt: 'Garden view after two weeks' },
      { url: shot('Weekly review', '#c9976f'), alt: 'Weekly review' },
    ],
    bundle_url: '/delivery/demo-bundle',
    moderation: item.moderation ?? null,
  };
};

const userDetail = (id: string): UserDetail | undefined => {
  const user = users.find((u) => u.id === id);
  if (!user) return undefined;
  return {
    user,
    templates: submissions
      .filter((s) => s.owner?.id === id)
      .map((s, i) => ({
        slug: s.slug,
        title: s.title,
        status: s.state === 'accepted' ? 'published' : 'in_review',
        visibility:
          s.state === 'accepted' ? 'listed' : s.state === 'pending' ? 'in_review' : 'draft',
        current_version: s.state === 'accepted' ? s.version : null,
        share_url: s.share_url,
        downloads: s.state === 'accepted' ? 1420 - i * 240 : 0,
        uses: s.state === 'accepted' ? 1105 - i * 203 : 0,
        updated_at: s.submitted_at,
      })),
    used: [
      { slug: 'apartment-gym', version: '1.0.1', at: at(50) },
      { slug: 'study-sprint', version: '1.3.0', at: at(400) },
    ],
    activity: { active_sessions: 2, connected_clients: 2, uploads: 4, installs: 2, reports: 0 },
  };
};

export function transport(mode: string): typeof fetch {
  const reply = (status: number, body: unknown) =>
    Promise.resolve(
      new Response(status === 204 ? null : JSON.stringify(body), {
        status,
        headers: { 'content-type': 'application/json' },
      }),
    );
  return (input, init) => {
    const url = new URL(
      typeof input === 'string' ? input : input instanceof URL ? input.href : input.url,
      location.origin,
    );
    const path = url.pathname;
    const post = init?.method === 'POST';
    if (path === '/api/auth/refresh') return reply(401, { error: 'unauthenticated' });
    if (path === '/api/auth/logout') return reply(204, null);
    if (path === '/api/auth/session')
      return mode === 'signed-out'
        ? reply(401, { error: 'unauthenticated', message: 'Not signed in.' })
        : reply(200, {
            user: { ...users[0], role: mode === 'forbidden' ? 'user' : 'admin' },
          });
    if (path === '/api/admin/overview') return reply(200, overview);
    if (path === '/api/admin/submissions') return reply(200, { submissions, truncated: false });
    if (path === '/api/admin/users') {
      const needle = (url.searchParams.get('query') ?? '').toLowerCase().replace(/^@/, '');
      const matched = users.filter((u) =>
        [u.name, u.email, u.username, u.id].some((v) => (v ?? '').toLowerCase().includes(needle)),
      );
      return reply(200, {
        users: matched,
        total: overview.totals.users,
        matched: needle ? matched.length : overview.totals.users,
        truncated: false,
      });
    }
    if (path.startsWith('/api/admin/users/')) {
      const detail = userDetail(decodeURIComponent(path.split('/')[4] ?? ''));
      return detail ? reply(200, detail) : reply(404, { message: 'User not found.' });
    }
    if (path === '/api/admin/review') return reply(200, queue);
    if (path === '/api/admin/review/moderation/approve' && post)
      return reply(200, {
        moderation: { ...report, approved_at: new Date().toISOString(), approved_by: users[0]!.id },
      });
    if (path === '/api/admin/review/decision' && post) return reply(200, { status: 'ok' });
    const parts = path.split('/');
    if (path.startsWith('/api/admin/review/') && parts.length === 6)
      return reply(200, inspection(decodeURIComponent(parts[4]!), decodeURIComponent(parts[5]!)));
    return reply(404, { error: 'not_found', message: 'Endpoint not found.' });
  };
}
