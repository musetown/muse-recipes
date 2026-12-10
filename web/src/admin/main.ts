import { h } from './dom';
import {
  CHECKS,
  KIND,
  STATE,
  ago,
  count,
  day,
  moderationLabel,
  parseRoute,
  privateFileUrl,
  routePath,
  safeLink,
  type Inspection,
  type Moderation,
  type Overview,
  type Queue,
  type Route,
  type SessionUser,
  type SubmissionRow,
  type UserDetail,
  type UserList,
} from './model';

/**
 * The admin console (admin.ohhana.ai): overview, users and the submission
 * queue. A static shell; everything it shows comes from `/api/admin/*`, which
 * answers only for an account whose stored role is admin.
 */

class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

let transport: typeof fetch = (input, init) => fetch(input, init);

async function request<T>(path: string, body?: unknown, retried = false): Promise<T> {
  const response = await transport(path, {
    method: body === undefined ? 'GET' : 'POST',
    credentials: 'same-origin',
    headers: body === undefined ? {} : { 'content-type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  if (response.status === 401 && !retried) {
    // The access cookie lasts an hour; the refresh cookie renews it.
    const refreshed = await transport('/api/auth/refresh', {
      method: 'POST',
      credentials: 'same-origin',
    });
    if (refreshed.ok) return request<T>(path, body, true);
  }
  if (response.status === 204) return undefined as T;
  const data = (await response.json().catch(() => ({}))) as Record<string, unknown>;
  if (!response.ok)
    throw new ApiError(
      response.status,
      typeof data.error === 'string' ? data.error : 'error',
      typeof data.message === 'string' ? data.message : `Request failed (${response.status}).`,
    );
  return data as T;
}

const app = document.getElementById('app')!;
let user: SessionUser | undefined;

function go(route: Route) {
  history.pushState(null, '', routePath(route));
  void render();
}
/** An in-console link: a real href (open in new tab works) that navigates without a reload. */
function link(route: Route, attrs: Record<string, string>, ...children: (Node | string)[]) {
  return h(
    'a',
    {
      ...attrs,
      href: routePath(route),
      onclick: (event: Event) => {
        const mouse = event as MouseEvent;
        if (mouse.metaKey || mouse.ctrlKey || mouse.shiftKey || mouse.button !== 0) return;
        event.preventDefault();
        go(route);
      },
    },
    ...children,
  );
}
const external = (url: string | null | undefined, label: string) => {
  const href = safeLink(url);
  return href ? h('a', { href, target: '_blank', rel: 'noopener noreferrer' }, label) : null;
};

function frame(route: Route, ...content: (Node | null)[]) {
  const tab = (label: string, target: Route, active: boolean) =>
    link(target, active ? { 'aria-current': 'page' } : {}, label);
  app.replaceChildren(
    h(
      'header',
      { class: 'bar' },
      link(
        { view: 'overview' },
        { class: 'brand', 'aria-label': 'Ohhana Admin' },
        h('img', { src: '/brand/mark.svg', alt: '', width: 22, height: 22 }),
        h('span', {}, 'Admin'),
      ),
      h(
        'nav',
        { 'aria-label': 'Sections' },
        tab('Overview', { view: 'overview' }, route.view === 'overview'),
        tab('Users', { view: 'users' }, route.view === 'users' || route.view === 'user'),
        tab(
          'Submissions',
          { view: 'submissions' },
          route.view === 'submissions' || route.view === 'submission',
        ),
      ),
      h(
        'div',
        { class: 'who' },
        h('span', { title: user?.email ?? '' }, user?.name ?? ''),
        h('button', { type: 'button', class: 'quiet', onclick: () => void signOut() }, 'Sign out'),
      ),
    ),
    h('main', { id: 'main' }, content),
  );
  app.removeAttribute('aria-busy');
}

function gate(title: string, message: string, ...actions: Node[]) {
  app.replaceChildren(
    h(
      'main',
      { class: 'gate' },
      h('img', { src: '/brand/mark.svg', alt: '', width: 36, height: 36 }),
      h('h1', {}, title),
      h('p', {}, message),
      h('div', { class: 'actions' }, ...actions),
    ),
  );
  app.removeAttribute('aria-busy');
}
const signInButton = (label = 'Sign in with Google') =>
  h('a', { class: 'button', href: '/api/auth/admin/login' }, label);

async function signOut() {
  await transport('/api/auth/logout', { method: 'POST', credentials: 'same-origin' }).catch(
    () => undefined,
  );
  user = undefined;
  history.replaceState(null, '', '/');
  gate('Signed out', 'You have signed out of the admin console.', signInButton('Sign in again'));
}

const loading = () => h('p', { class: 'muted' }, 'Loading…');
const empty = (text: string) => h('p', { class: 'empty' }, text);
const heading = (title: string, ...aside: (Node | string | null)[]) =>
  h('div', { class: 'heading' }, h('h1', {}, title), h('div', { class: 'aside' }, ...aside));
const chip = (label: string, tone = '') => h('span', { class: `chip ${tone}`.trim() }, label);
const truncatedNote = (truncated: boolean) =>
  truncated
    ? h(
        'p',
        { class: 'note' },
        'The table is larger than one read covers, so these figures are a lower bound.',
      )
    : null;

function table(columns: string[], rows: (Node | string | null)[][], numeric: number[] = []) {
  return h(
    'div',
    { class: 'table' },
    h(
      'table',
      {},
      h(
        'thead',
        {},
        h(
          'tr',
          {},
          columns.map((c, i) => h('th', { scope: 'col', class: numeric.includes(i) && 'num' }, c)),
        ),
      ),
      h(
        'tbody',
        {},
        rows.map((cells) =>
          h(
            'tr',
            {},
            cells.map((cell, i) => h('td', { class: numeric.includes(i) && 'num' }, cell)),
          ),
        ),
      ),
    ),
  );
}

// ── Overview ───────────────────────────────────────────────────────────────

async function overviewView(route: Route) {
  frame(route, heading('Overview'), loading());
  const data = await request<Overview>('/api/admin/overview');
  const t = data.totals;
  const tile = (label: string, value: number, note: string, target?: Route) => {
    const body = [
      h('span', { class: 'label' }, label),
      h('strong', {}, count(value)),
      h('span', { class: 'sub' }, note),
    ];
    return target ? link(target, { class: 'tile' }, ...body) : h('div', { class: 'tile' }, ...body);
  };
  frame(
    route,
    heading('Overview'),
    h(
      'section',
      { class: 'tiles', 'aria-label': 'Totals' },
      tile('Users', t.users, `${count(t.new_users_7d)} new in 7 days`, { view: 'users' }),
      tile('Submissions', t.submissions, `${count(t.submissions_7d)} in 7 days`, {
        view: 'submissions',
      }),
      tile(
        'Awaiting review',
        t.pending_submissions,
        t.pending_submissions ? 'Needs your decision' : 'Queue is clear',
        { view: 'submissions' },
      ),
      tile('Live templates', t.templates_live, `${count(t.templates_listed)} listed`),
      tile('Downloads', t.downloads, 'All templates'),
      tile('Uses', t.uses, 'Installs through Muse'),
    ),
    truncatedNote(data.truncated),
    h(
      'div',
      { class: 'columns' },
      h(
        'section',
        {},
        h('h2', {}, 'Recent activity'),
        data.recent.length
          ? h(
              'ul',
              { class: 'feed' },
              data.recent.map((item) => {
                const target: Route | undefined =
                  item.type === 'signup' && item.user_id
                    ? { view: 'user', id: item.user_id }
                    : item.type === 'submission' && item.slug
                      ? { view: 'submissions' }
                      : undefined;
                const title = target ? link(target, {}, item.title) : item.title;
                return h(
                  'li',
                  {},
                  chip(item.type === 'signup' ? 'Sign-up' : 'Submission'),
                  h('span', { class: 'what' }, title, h('span', { class: 'muted' }, item.detail)),
                  h('time', { datetime: item.at, title: day(item.at) }, ago(item.at)),
                );
              }),
            )
          : empty('Nothing yet.'),
      ),
      h(
        'section',
        {},
        h('h2', {}, 'Most used templates'),
        data.top_templates.length
          ? table(
              ['Template', 'Downloads', 'Uses'],
              data.top_templates.map((m) => [
                external(m.share_url, m.title) ?? m.title,
                count(m.downloads),
                count(m.uses),
              ]),
              [1, 2],
            )
          : empty('No live templates yet.'),
      ),
    ),
  );
}

// ── Users ──────────────────────────────────────────────────────────────────

async function usersView(route: Route) {
  const results = h('div', { 'aria-live': 'polite' }, loading());
  const summary = h('span', { class: 'muted' });
  const search = h('input', {
    type: 'search',
    id: 'user-search',
    placeholder: 'Search by name, email, @username or ID',
    autocomplete: 'off',
    maxlength: 200,
    'aria-label': 'Search users',
  });
  let latest = 0;
  const load = async () => {
    const ticket = ++latest;
    const query = search.value.trim();
    let data: UserList;
    try {
      data = await request<UserList>(
        `/api/admin/users${query ? `?query=${encodeURIComponent(query)}` : ''}`,
      );
    } catch (error) {
      if (ticket === latest) results.replaceChildren(failure(error));
      return;
    }
    if (ticket !== latest) return;
    summary.textContent = query
      ? `${count(data.matched)} of ${count(data.total)}`
      : `${count(data.total)} total`;
    results.replaceChildren(
      ...[
        data.users.length
          ? table(
              ['Name', 'Email', 'Username', 'Role', 'Templates', 'Last seen', 'Joined'],
              data.users.map((u) => [
                link({ view: 'user', id: u.id }, {}, u.name || '(no name)'),
                u.email,
                u.username ? `@${u.username}` : '—',
                u.deleted_at
                  ? chip('Closing', 'warn')
                  : u.role === 'user'
                    ? 'User'
                    : chip(u.role === 'admin' ? 'Admin' : 'Reviewer', 'ink'),
                count(u.templates),
                ago(u.last_seen_at),
                day(u.created_at),
              ]),
              [4],
            )
          : empty(query ? 'No users match that search.' : 'No users yet.'),
        data.matched > data.users.length
          ? h('p', { class: 'note' }, `Showing the ${data.users.length} most recently seen.`)
          : null,
        truncatedNote(data.truncated),
      ].filter((node) => node !== null),
    );
  };
  let timer: number | undefined;
  search.addEventListener('input', () => {
    window.clearTimeout(timer);
    timer = window.setTimeout(() => void load(), 200);
  });
  frame(route, heading('Users', summary), h('div', { class: 'toolbar' }, search), results);
  await load();
}

async function userView(route: Extract<Route, { view: 'user' }>) {
  const back = link({ view: 'users' }, { class: 'back' }, '← Users');
  frame(route, back, loading());
  const data = await request<UserDetail>(`/api/admin/users/${encodeURIComponent(route.id)}`);
  const u = data.user;
  const fact = (label: string, value: Node | string) =>
    h('div', {}, h('dt', {}, label), h('dd', {}, value));
  frame(
    route,
    back,
    heading(
      u.name || '(no name)',
      u.role !== 'user' ? chip(u.role === 'admin' ? 'Admin' : 'Reviewer', 'ink') : null,
      u.deleted_at ? chip('Account closing', 'warn') : null,
    ),
    h(
      'dl',
      { class: 'facts' },
      fact('Email', u.email),
      fact('Username', u.username ? `@${u.username}` : 'Not claimed'),
      fact('Joined', day(u.created_at)),
      fact('Last seen', `${ago(u.last_seen_at)} · ${day(u.last_seen_at)}`),
      fact('Active sessions', count(data.activity.active_sessions)),
      fact('Connected apps', count(data.activity.connected_clients)),
      fact('Uploads', count(data.activity.uploads)),
      fact('Reports filed', count(data.activity.reports)),
      fact('User ID', h('code', {}, u.id)),
      u.deleted_at ? fact('Deletion requested', day(u.deleted_at)) : null,
    ),
    h(
      'section',
      {},
      h('h2', {}, `Templates (${data.templates.length})`),
      data.templates.length
        ? table(
            ['Template', 'Status', 'Version', 'Downloads', 'Uses', 'Updated'],
            data.templates.map((m) => [
              external(m.share_url, m.title) ?? m.title,
              m.visibility.replace('_', ' '),
              m.current_version ?? '—',
              count(m.downloads),
              count(m.uses),
              day(m.updated_at),
            ]),
            [3, 4],
          )
        : empty('No templates.'),
    ),
    h(
      'section',
      {},
      h('h2', {}, `Templates used (${data.used.length})`),
      data.used.length
        ? table(
            ['Template', 'Version', 'When'],
            data.used.map((use) => [use.slug, use.version ?? '—', day(use.at)]),
          )
        : empty('Has not used a template yet.'),
    ),
  );
}

// ── Submissions ────────────────────────────────────────────────────────────

const recommendationChip = (m: Moderation | null | undefined) =>
  chip(
    moderationLabel(m),
    m?.status === 'complete'
      ? m.recommendation === 'accept'
        ? 'good'
        : m.recommendation === 'reject'
          ? 'bad'
          : 'warn'
      : '',
  );

async function submissionsView(route: Route) {
  frame(route, heading('Submissions'), loading());
  const [queue, history] = await Promise.all([
    request<Queue>('/api/admin/review'),
    request<{ submissions: SubmissionRow[]; truncated: boolean }>('/api/admin/submissions'),
  ]);
  const owners = new Map(history.submissions.map((s) => [`${s.slug}@${s.version}`, s.owner]));
  const decided = history.submissions.filter((s) => s.state !== 'pending');
  frame(
    route,
    heading(
      'Submissions',
      h('span', { class: 'muted' }, `${count(queue.items.length)} awaiting review`),
    ),
    h(
      'section',
      {},
      h('h2', {}, 'Awaiting review'),
      queue.items.length
        ? h(
            'ul',
            { class: 'queue' },
            queue.items.map((item) => {
              const owner = owners.get(`${item.slug}@${item.version}`);
              return h(
                'li',
                {},
                link(
                  { view: 'submission', slug: item.slug, version: item.version },
                  { class: 'row' },
                  h(
                    'span',
                    { class: 'what' },
                    h('strong', {}, item.title),
                    h(
                      'span',
                      { class: 'muted' },
                      [
                        `v${item.version}`,
                        owner ? `by ${owner.username ? `@${owner.username}` : owner.name}` : null,
                        KIND[item.kind] ?? null,
                        item.submitted_at ? `submitted ${ago(item.submitted_at)}` : null,
                      ]
                        .filter(Boolean)
                        .join(' · '),
                    ),
                    item.moderation?.status === 'complete' && item.moderation.summary
                      ? h('span', { class: 'summary' }, item.moderation.summary)
                      : null,
                  ),
                  recommendationChip(item.moderation),
                ),
              );
            }),
          )
        : empty('Nothing is waiting for review.'),
    ),
    h(
      'section',
      {},
      h('h2', {}, 'History'),
      decided.length
        ? table(
            ['Template', 'Version', 'By', 'Outcome', 'Submitted'],
            decided.map((s) => [
              external(s.share_url, s.title) ?? s.title,
              s.version,
              s.owner
                ? link(
                    { view: 'user', id: s.owner.id },
                    {},
                    s.owner.username ? `@${s.owner.username}` : s.owner.name,
                  )
                : '—',
              chip(
                STATE[s.state] ?? s.state,
                s.state === 'accepted' ? 'good' : s.state === 'taken_down' ? 'bad' : '',
              ),
              day(s.submitted_at),
            ]),
          )
        : empty('No decisions yet.'),
      truncatedNote(history.truncated),
    ),
  );
}

async function submissionView(route: Extract<Route, { view: 'submission' }>) {
  const back = link({ view: 'submissions' }, { class: 'back' }, '← Submissions');
  frame(route, back, loading());
  const path = `/api/admin/review/${encodeURIComponent(route.slug)}/${encodeURIComponent(route.version)}`;
  const [detail, queue, history] = await Promise.all([
    request<Inspection>(path),
    request<Queue>('/api/admin/review'),
    request<{ submissions: SubmissionRow[] }>('/api/admin/submissions').catch(() => ({
      submissions: [] as SubmissionRow[],
    })),
  ]);
  const item = queue.items.find((i) => i.slug === route.slug && i.version === route.version);
  const owner = history.submissions.find(
    (s) => s.slug === route.slug && s.version === route.version,
  )?.owner;
  let moderation = detail.moderation ?? item?.moderation ?? null;
  const key = { template_id: route.slug, version: route.version };

  const status = h('p', { class: 'status', role: 'status' });
  const say = (text: string, bad = false) => {
    status.textContent = text;
    status.classList.toggle('bad', bad);
  };
  const feedback = h('textarea', {
    id: 'feedback',
    rows: 7,
    maxlength: 2000,
    placeholder: 'What the creator should change before this can be accepted.',
  });
  feedback.value = moderation?.draft_feedback ?? '';

  const checks = (queue.checklist.length ? queue.checklist : Object.keys(CHECKS)).map((name) => ({
    name,
    box: h('input', { type: 'checkbox', name }),
  }));
  const injection = detail.validation.findings.some((f) => f.rule === 'INJECTION')
    ? h('input', { type: 'checkbox', name: 'clear_injection' })
    : null;

  const buttons: HTMLButtonElement[] = [];
  const act = (label: string, cls: string, run: () => Promise<string | undefined>) => {
    const button = h('button', { type: 'button', class: cls }, label);
    button.addEventListener('click', () => {
      void (async () => {
        for (const b of buttons) b.disabled = true;
        say('Working…');
        try {
          const done = await run();
          if (done) {
            say(done);
            window.setTimeout(() => go({ view: 'submissions' }), 900);
            return;
          }
        } catch (error) {
          say(error instanceof Error ? error.message : 'Something went wrong.', true);
        }
        for (const b of buttons) b.disabled = false;
      })();
    });
    buttons.push(button);
    return button;
  };

  const reportBody = h('div', { class: 'report-body' });
  const drawReport = () => {
    const m = moderation;
    reportBody.replaceChildren(
      ...(!m
        ? [empty('No automated review was run for this submission.')]
        : m.status !== 'complete'
          ? [
              empty(
                m.status === 'pending'
                  ? 'The automated review has not finished yet. You can still decide.'
                  : `The automated review failed${m.reason ? `: ${m.reason}` : '.'} You can still decide.`,
              ),
            ]
          : [
              h(
                'div',
                { class: 'verdict' },
                recommendationChip(m),
                m.approved_at
                  ? chip(`Review approved ${day(m.approved_at)}`, 'ink')
                  : h('span', { class: 'muted' }, 'Not yet approved by you'),
              ),
              h('h3', {}, 'Executive summary'),
              h('p', { class: 'lede' }, m.summary || '—'),
              h('h3', {}, `Findings (${m.findings.length})`),
              m.findings.length
                ? h(
                    'ul',
                    { class: 'findings' },
                    m.findings.map((f) =>
                      h(
                        'li',
                        {},
                        chip(
                          f.severity,
                          f.severity === 'high' ? 'bad' : f.severity === 'medium' ? 'warn' : '',
                        ),
                        h('span', {}, h('strong', {}, f.category), ` — ${f.message}`),
                      ),
                    ),
                  )
                : empty('No findings.'),
              h(
                'p',
                { class: 'muted small' },
                `Generated by ${m.model} · ${day(m.generated_at)}. A recommendation only: nothing is accepted automatically.`,
              ),
            ]),
    );
  };
  drawReport();

  const approveReview = act('Approve review', 'secondary', async () => {
    const result = await request<{ moderation: Moderation }>(
      '/api/admin/review/moderation/approve',
      key,
    );
    moderation = result.moderation;
    drawReport();
    approveReview.hidden = true;
    say('Review approved. The submission itself is unchanged until you accept it or send it back.');
    return undefined;
  });
  approveReview.hidden = moderation?.status !== 'complete' || !!moderation.approved_at;

  const accept = act('Accept submission', 'primary', async () => {
    if (!checks.every((c) => c.box.checked) || (injection && !injection.checked))
      throw new Error('Tick every item under “Before accepting” first.');
    await request('/api/admin/review/decision', {
      ...key,
      decision: 'approve',
      checklist: Object.fromEntries(checks.map((c) => [c.name, true])),
      ...(injection ? { clear_injection: true } : {}),
    });
    return 'Accepted. The template is listed on ohhana.ai.';
  });
  const sendBack = act('Send back with feedback', 'secondary', async () => {
    const note = feedback.value.trim();
    if (!note) throw new Error('Write the feedback to send first.');
    await request('/api/admin/review/decision', { ...key, decision: 'request_changes', note });
    return 'Sent back. The creator sees your feedback on their account page.';
  });
  const reason = h(
    'select',
    { id: 'reject-reason', 'aria-label': 'Reason for rejecting' },
    h('option', { value: '' }, 'Choose a reason'),
    h('option', { value: 'spam' }, 'Spam'),
    h('option', { value: 'abuse' }, 'Abuse'),
    h('option', { value: 'out_of_scope' }, 'Out of scope'),
  );
  const reject = act('Reject and take down', 'danger', async () => {
    const note = feedback.value.trim();
    if (!reason.value || !note)
      throw new Error('Rejecting needs a reason and an explanation in the feedback box.');
    await request('/api/admin/review/decision', {
      ...key,
      decision: 'reject',
      reason: reason.value,
      note,
    });
    return 'Rejected. The template has been taken down.';
  });

  const fileNames = Object.keys(detail.files);
  const code = h('pre', { class: 'file', tabindex: 0 });
  const showFile = (name: string) => {
    code.textContent = detail.files[name] ?? '';
  };
  const picker = h(
    'div',
    { class: 'segments', role: 'group', 'aria-label': 'File' },
    fileNames.map((name, i) => {
      const button = h('button', { type: 'button', 'aria-pressed': String(i === 0) }, name);
      button.addEventListener('click', () => {
        for (const other of picker.querySelectorAll('button'))
          other.setAttribute('aria-pressed', String(other === button));
        showFile(name);
      });
      return button;
    }),
  );
  if (fileNames[0]) showFile(fileNames[0]);

  const shots = detail.screenshots
    .map((shot) => ({ ...shot, url: privateFileUrl(shot.url) }))
    .filter((shot): shot is { url: string; alt: string } => shot.url !== null);
  const title = detail.manifest?.name ?? item?.title ?? route.slug;

  frame(
    route,
    back,
    heading(title, chip(`v${route.version}`), item ? chip(KIND[item.kind] ?? item.kind) : null),
    h(
      'p',
      { class: 'muted meta' },
      owner
        ? h(
            'span',
            {},
            'By ',
            link(
              { view: 'user', id: owner.id },
              {},
              owner.username ? `@${owner.username}` : owner.name,
            ),
          )
        : null,
      item?.submitted_at ? h('span', {}, `Submitted ${day(item.submitted_at)}`) : null,
      external(item?.share_url, 'Open share link ↗'),
      external(privateFileUrl(detail.bundle_url), 'Download bundle ↓'),
    ),
    detail.manifest?.description ? h('p', { class: 'lede' }, detail.manifest.description) : null,
    h(
      'div',
      { class: 'review' },
      h(
        'section',
        { class: 'panel report', 'aria-labelledby': 'report-title' },
        h('h2', { id: 'report-title' }, 'Automated review'),
        reportBody,
      ),
      h(
        'section',
        { class: 'panel decide', 'aria-labelledby': 'decide-title' },
        h('h2', { id: 'decide-title' }, 'Your decision'),
        h('label', { for: 'feedback' }, 'Feedback to the creator'),
        feedback,
        h(
          'p',
          { class: 'muted small' },
          moderation?.draft_feedback
            ? 'Drafted by the automated review. Edit it before sending.'
            : 'Sent to the creator when you send the submission back.',
        ),
        h(
          'details',
          {},
          h('summary', {}, 'Before accepting'),
          h(
            'div',
            { class: 'checks' },
            checks.map((c) => h('label', {}, c.box, CHECKS[c.name] ?? c.name)),
            injection
              ? h('label', {}, injection, 'I reviewed and cleared the prompt-injection flags')
              : null,
          ),
        ),
        h('div', { class: 'actions' }, approveReview, accept, sendBack),
        status,
        h(
          'details',
          { class: 'more' },
          h('summary', {}, 'Reject'),
          h(
            'p',
            { class: 'muted small' },
            'Takes the whole template down. Uses the feedback box above as the explanation.',
          ),
          h('div', { class: 'actions' }, reason, reject),
        ),
      ),
    ),
    h(
      'section',
      {},
      h('h2', {}, `Screenshots (${shots.length})`),
      shots.length
        ? h(
            'div',
            { class: 'shots' },
            shots.map((shot) =>
              h(
                'a',
                { href: shot.url, target: '_blank', rel: 'noopener noreferrer' },
                h('img', { src: shot.url, alt: shot.alt, loading: 'lazy' }),
              ),
            ),
          )
        : empty('No screenshots in this bundle.'),
    ),
    h(
      'section',
      {},
      h('h2', {}, 'Format checks'),
      detail.validation.findings.length
        ? h(
            'ul',
            { class: 'findings' },
            detail.validation.findings.map((f) =>
              h(
                'li',
                {},
                chip(f.severity, f.severity === 'error' ? 'bad' : ''),
                h('span', {}, h('strong', {}, f.rule), ` — ${f.message}`),
              ),
            ),
          )
        : empty(`All format checks passed (${detail.validation.status}).`),
    ),
    h('section', {}, h('h2', {}, 'Files'), picker, code),
  );
}

// ── Shell ──────────────────────────────────────────────────────────────────

function failure(error: unknown) {
  return h(
    'p',
    { class: 'empty bad', role: 'alert' },
    error instanceof Error ? error.message : 'Something went wrong.',
  );
}

let renders = 0;
async function render() {
  const ticket = ++renders;
  const route = parseRoute(location.pathname);
  try {
    if (route.view === 'users') await usersView(route);
    else if (route.view === 'user') await userView(route);
    else if (route.view === 'submissions') await submissionsView(route);
    else if (route.view === 'submission') await submissionView(route);
    else await overviewView(route);
    if (ticket === renders) window.scrollTo(0, 0);
  } catch (error) {
    if (ticket !== renders) return;
    if (error instanceof ApiError && error.status === 401) {
      user = undefined;
      gate('Session ended', 'Sign in again to continue.', signInButton());
    } else if (error instanceof ApiError && error.status === 403) forbidden();
    else
      frame(
        route,
        route.view === 'submission'
          ? link({ view: 'submissions' }, { class: 'back' }, '← Submissions')
          : route.view === 'user'
            ? link({ view: 'users' }, { class: 'back' }, '← Users')
            : null,
        failure(error),
      );
  }
}

function forbidden() {
  gate(
    'No admin access',
    'This Google account is not an Ohhana admin. Nothing here is available to it.',
    h('a', { class: 'button secondary', href: 'https://ohhana.ai/' }, 'Go to ohhana.ai'),
    h('button', { type: 'button', class: 'quiet', onclick: () => void signOut() }, 'Sign out'),
  );
}

async function start() {
  const query = new URLSearchParams(location.search);
  if (import.meta.env.DEV && query.has('demo')) {
    const demo = await import('./demo');
    transport = demo.transport(query.get('demo') ?? '');
    // The dev server has no console routes of its own: `&route=/users` opens one.
    const route = query.get('route');
    if (route?.startsWith('/')) history.replaceState(null, '', route);
  }
  const refused = query.get('sign_in');
  if (refused) history.replaceState(null, '', location.pathname);
  if (refused === 'forbidden') return forbidden();
  try {
    user = (await request<{ user: SessionUser }>('/api/auth/session')).user;
  } catch (error) {
    if (!(error instanceof ApiError) || error.status !== 401) {
      gate('Something went wrong', 'The console could not check your session.', signInButton());
      return;
    }
    gate(
      'Ohhana Admin',
      refused === 'expired'
        ? 'That sign-in took too long or was interrupted. Try again.'
        : 'Sign in with the Google account that administers Ohhana.',
      signInButton(),
    );
    return;
  }
  if (user.role !== 'admin') return forbidden();
  window.addEventListener('popstate', () => void render());
  await render();
}

void start();
