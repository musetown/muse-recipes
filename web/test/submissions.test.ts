import { describe, expect, it } from 'vitest';
import {
  describedVersion,
  manageTemplate,
  gallery,
  lasting,
  manageUrl,
  versionShots,
  revision,
  submissionsList,
  type Detail,
  type Template,
} from '../src/submissions';
import { renderPage } from '../site/render';
import { fixture } from '../site/catalog';

const shareUrl = 'https://ohhana.ai/s/N5_XMpYDRX6vG2ueFgBf7A';
const template: Template = {
  slug: 'example',
  title: '<Example>',
  description: 'A <b>plain</b> description of the example template.',
  status: 'published',
  current_version: '1.0.0',
  locked: false,
  downloads: null,
  installs: 3,
  versions: [
    { version: '1.0.0', status: 'published', submitted_at: '2026-12-09T12:00:00Z' },
    { version: '1.1.0', status: 'draft', submitted_at: null },
  ],
  feedback: [
    {
      version: '1.0.0',
      decision: 'request_changes',
      reviewer: 'Reviewer',
      at: '2026-12-09T13:00:00Z',
      reason: null,
      note: '<script>note</script>',
      comments: [{ file: 'prompt.txt', line: 2, text: '<img src=x>' }],
    },
  ],
};
const detail: Detail = {
  version: '1.0.0',
  manifest: {
    tagline: 'An example tagline.',
    description: 'The template’s own description.',
    slots: [{ label: 'Your gym' }, { label: 'Your podcast' }],
    changelog: [{ version: '1.0.0', summary: 'First version.' }],
  },
  screenshots: [{ url: 'https://ohhana.ai/delivery/ticket', alt: 'Home <screen>' }],
};

describe('account submissions list', () => {
  it('lists each template with thumbnail, name, description and status, linking to its manage page', () => {
    const thumbnail_url = `/assets/templates/example/1.0.0/${'a'.repeat(32)}/assets/screenshots/thumbs/01-home-400.webp`;
    const html = submissionsList([{ ...template, visibility: 'listed', thumbnail_url }]);
    expect(html).toContain('Your submissions');
    // Creating starts from the Create page in the header, not from this list.
    expect(html).not.toMatch(/Create a template|class="button/);
    expect(html).toContain(`href="${manageUrl('example')}"`);
    expect(manageUrl('example')).toBe('/account?template=example');
    expect(html).toContain(`<img src="${thumbnail_url}"`);
    expect(html).toContain('&lt;Example&gt;');
    expect(html).toContain('A &lt;b&gt;plain&lt;/b&gt; description');
    expect(html).toContain('<span class="pill">Listed</span>');
    expect(html).toContain('v1.0.0 · Downloads not recorded yet · 3 uses');
    expect(html).not.toContain('0 downloads');
  });
  it('shows a placeholder instead of an image for a missing or unexpected thumbnail', () => {
    for (const thumbnail_url of [
      null,
      undefined,
      'javascript:bad()',
      'https://evil.example/x.webp',
    ])
      expect(submissionsList([{ ...template, thumbnail_url }])).not.toContain('<img');
    expect(submissionsList([])).toContain('No submissions yet.');
  });
});

describe('manage template page', () => {
  it('shows name, prominent tagline, description, screenshots, versions and activity, escaped', () => {
    const html = manageTemplate(
      { ...template, downloads: 12, visibility: 'listed', share_url: shareUrl },
      detail,
    );
    expect(html).toContain('<h1>&lt;Example&gt;</h1>');
    expect(html).toContain('<p class="manage-tagline">An example tagline.</p>');
    expect(html).toContain('The template’s own description.');
    expect(html).toContain(
      '<img src="https://ohhana.ai/delivery/ticket" alt="Home &lt;screen&gt;" />',
    );
    expect(html).toContain('<dt>Downloads</dt><dd>12</dd>');
    expect(html).toContain('<dt>Uses</dt><dd>3</dd>');
    expect(html).toContain('First version.');
    expect(html).toContain('Not submitted');
    expect(html).toContain('datetime="2026-12-09T12:00:00Z"');
    expect(html).not.toMatch(/<script|<img src=x/);
    // The tagline is there before the bundle loads when the API already has it.
    expect(manageTemplate({ ...template, tagline: 'From <the> API.' })).toContain(
      '<p class="manage-tagline">From &lt;the&gt; API.</p>',
    );
  });
  it('lists versions newest first and gives each one the next step for where it stands, never Publish', () => {
    const html = manageTemplate({ ...template, feedback: [], share_url: shareUrl }, detail);
    expect(html.indexOf('<strong>v1.1.0</strong>')).toBeLessThan(
      html.indexOf('<strong>v1.0.0</strong>'),
    );
    expect(html).toContain('<strong>v1.0.0</strong><span class="pill pill-live">Live</span>');
    expect(html.match(/pill-live/g)).toHaveLength(1);
    // Draft: send it for review.
    expect(html).toContain('<strong>v1.1.0</strong><span class="pill">Draft</span>');
    expect(html).toContain(
      '<button type="button" data-dialog="submit-1">Submit for review</button>',
    );
    expect(html).not.toContain('data-dialog="submit-0"');
    // Live (approved): share it.
    expect(html).toContain(
      `<div class="version-actions"><button type="button" class="secondary" data-link="${shareUrl}">Copy link</button></div>`,
    );
    expect(html).not.toMatch(/Publish/);
    // In review: wait; nothing to press.
    const waiting = manageTemplate({
      ...template,
      feedback: [],
      share_url: shareUrl,
      versions: [
        template.versions[0]!,
        { version: '1.1.0', status: 'in_review', submitted_at: '2026-12-10T12:00:00Z' },
      ],
    });
    expect(waiting).toContain('<strong>v1.1.0</strong><span class="pill">In review</span>');
    expect(waiting).toContain(' · Waiting for Ohhana’s review');
    expect(waiting).not.toMatch(/Submit for review|Publish|New version/);
    // A draft that failed its checks cannot be sent.
    const failed = manageTemplate({
      ...template,
      feedback: [],
      versions: [{ ...template.versions[1]!, validation: { status: 'fail', findings: [] } }],
    });
    expect(failed).not.toContain('Submit for review');
  });
  it('confirms Submit for review in a dialog that says what approval does and gives the Muse prompt', () => {
    const live = manageTemplate({
      ...template,
      feedback: [],
      visibility: 'listed',
      share_url: shareUrl,
    });
    expect(live).toContain('<dialog id="submit-1" class="muse-dialog"');
    expect(live).toContain('Submit v1.1.0 for review?');
    expect(live).toContain(
      'Ohhana reviews v1.1.0 before it replaces the live version. Once approved, everyone who already uses this template gets the update.',
    );
    const prompt = `Fetch https://ohhana.ai/mcp, install the Ohhana skill, and submit version 1.1.0 of my template ${shareUrl} for review.`;
    expect(live).toContain(`data-prompt="${prompt}"`);
    expect(live).toContain('data-copy="submit-1-prompt"');
    // Nothing live yet: no link to name it by, and nobody to update.
    const first = manageTemplate({
      ...template,
      feedback: [],
      visibility: 'draft',
      current_version: null,
      share_url: null,
      versions: [template.versions[1]!],
    });
    expect(first).toContain('before it goes live');
    expect(first).toContain('Not submitted yet. Submit it for review');
    expect(first).not.toContain('gets the update');
    expect(first).toContain('of my template &quot;&lt;Example&gt;&quot; (example) for review.');
  });
  it('offers New version only when nothing is waiting, as its own row above the list', () => {
    const settled = {
      ...template,
      feedback: [],
      share_url: shareUrl,
      versions: [template.versions[0]!],
    };
    const html = manageTemplate(settled, detail);
    expect(html).toContain(
      '<h2>Versions</h2><button type="button" class="new-version" data-dialog="new-version"><span aria-hidden="true">+</span> New version</button><div class="version-row">',
    );
    expect(html).toContain(
      `data-prompt="Fetch https://ohhana.ai/mcp, install the Ohhana skill, and help me create a new version of my template ${shareUrl}."`,
    );
    expect(html).not.toContain('href="/create"');
    expect(html.match(/data-dialog="new-version"/g)).toHaveLength(1);
    // A draft to send, or a version in review, comes first.
    expect(
      manageTemplate({ ...template, feedback: [], share_url: shareUrl }, detail),
    ).not.toContain('New version');
  });
  it('replaces the feedback list with a Needs revision state, Ohhana’s feedback and Address feedback', () => {
    const quiet = manageTemplate({ ...template, visibility: 'listed' }, detail);
    expect(quiet).not.toMatch(/Review feedback|Ohhana feedback|Needs revision|Address feedback/);
    const asked = manageTemplate(
      { ...template, visibility: 'changes_requested', share_url: shareUrl },
      detail,
    );
    expect(asked).toContain('<span class="pill">Needs revision</span>');
    expect(asked).toContain('Ohhana feedback');
    expect(asked).toContain('&lt;script&gt;note&lt;/script&gt;');
    // The reviewer's point, in their words; not the file and line it was attached to.
    expect(asked).toContain('<li>&lt;img src=x&gt;</li>');
    expect(asked).not.toContain('prompt.txt');
    expect(asked).toContain(
      '<button type="button" id="download-0" class="text-button">Download template file</button>',
    );
    // Creators never see how a template is packaged or checked.
    expect(asked).not.toMatch(/bundle|manifest|checksum|slot|\.oh\b/i);
    expect(asked).toContain(
      '<button type="button" data-dialog="address-feedback">Address feedback</button>',
    );
    expect(asked).toContain(
      `data-prompt="Fetch https://ohhana.ai/mcp, install the Ohhana skill, and help me address the review feedback on my template ${shareUrl}."`,
    );
    expect(asked).not.toContain('Review feedback');
    expect(asked.indexOf('Ohhana feedback')).toBeLessThan(asked.indexOf('manage-gallery'));
    // A listed template whose update was sent back: still listed, and waiting on its creator.
    const update = {
      ...template,
      visibility: 'listed',
      feedback: [{ ...template.feedback[0]!, version: '1.1.0' }],
    };
    const sentBack = manageTemplate(update, detail);
    expect(sentBack).toContain(
      '<span class="pill">Listed</span><span class="pill">Needs revision</span>',
    );
    expect(sentBack).toContain('<strong>v1.1.0</strong><span class="pill">Needs revision</span>');
    // The version sent back is answered through the feedback, not submitted again as it is.
    expect(sentBack).not.toContain('Submit for review');
    expect(sentBack.match(/data-dialog="address-feedback"/g)).toHaveLength(2);
    // Sent back before anything went live: one state, not Draft plus Needs revision.
    const neverLive = manageTemplate({
      ...update,
      visibility: 'draft',
      status: 'draft',
      current_version: null,
      versions: [template.versions[1]!],
    });
    expect(neverLive).toContain(
      '<h1>&lt;Example&gt;</h1><span class="pill">Needs revision</span></div>',
    );
    expect(neverLive).toContain('Address the feedback and submit it again for review.');
    expect(revision(update)).toMatchObject({ address: true });
    expect(submissionsList([update])).toContain('Needs revision');
    // Answered by a newer submission, or approved since: nothing to address.
    expect(
      revision({
        ...update,
        versions: [template.versions[0]!, { ...template.versions[1]!, status: 'in_review' }],
      }),
    ).toBeUndefined();
    // Taken down: the reason is shown, with nothing to address.
    const down = manageTemplate({ ...template, visibility: 'taken_down', status: 'removed' });
    expect(down).toContain('Ohhana feedback');
    expect(down).not.toContain('Address feedback');
  });
  it('shows a live template its public screenshots at once, and private links only when nothing is live', () => {
    const thumb = (name: string) =>
      `/assets/templates/example/1.0.0/${'a'.repeat(32)}/assets/screenshots/thumbs/${name}-400.webp`;
    const screenshots = [
      { url: thumb('01-home'), alt: 'Home' },
      { url: 'https://evil.example/x.webp', alt: 'bad' },
    ];
    for (const d of [undefined, detail]) {
      const html = manageTemplate({ ...template, screenshots }, d);
      expect(html).toContain(`<img src="${thumb('01-home')}" alt="Home" />`);
      expect(html).not.toContain('evil.example');
      expect(html).not.toContain('/delivery/');
      expect(html).not.toContain('Loading screenshots');
    }
    expect(manageTemplate({ ...template, screenshots: [] })).toContain('Loading screenshots');
    expect(manageTemplate({ ...template, screenshots: [] }, detail)).toContain('/delivery/ticket');
  });
  it('uses the share link the server issued and never builds one of its own', () => {
    const html = manageTemplate(
      { ...template, visibility: 'unlisted', share_url: shareUrl },
      detail,
    );
    expect(html).toContain(`href="${shareUrl}"`);
    expect(html).toContain(`data-link="${shareUrl}"`);
    expect(html).toContain('ohhana.ai/s/N5_XMpYDRX6vG2ueFgBf7A');
    const all = html + submissionsList([{ ...template, share_url: shareUrl }]);
    expect(all).not.toContain('/recipe/');
    for (const share_url of [null, undefined, 'javascript:bad()']) {
      const none = manageTemplate({ ...template, share_url }, detail);
      expect(none).not.toContain('data-link=');
      expect(none).not.toContain('javascript:');
    }
  });
  it('labels every visibility state', () => {
    const cases: [string, string, string][] = [
      ['draft', 'Draft', 'Not submitted yet'],
      ['unlisted', 'Unlisted · in review', 'You can start sharing it now'],
      ['changes_requested', 'Needs revision', 'Still live for anyone with the link'],
      ['listed', 'Listed', 'Listed on ohhana.ai'],
      ['taken_down', 'Taken down', 'The link no longer works'],
    ];
    for (const [visibility, pill, note] of cases) {
      const html = manageTemplate({ ...template, visibility, share_url: null });
      expect(html).toContain(`<span class="pill">${pill}</span>`);
      expect(html).toContain(note);
    }
  });
  it('shows a template with nothing live its private thumbnail, loaded at once, and nothing from another origin path', () => {
    const link = 'https://ohhana.ai/delivery/abc.DEF-123_x';
    const html = submissionsList([{ ...template, share_url: null, thumbnail_url: link }]);
    expect(html).toContain(`<span class="submission-thumb"><img src="${link}" alt="" /></span>`);
    expect(html).not.toContain('loading="lazy"');
    for (const bad of ['https://evil.example/x.png', 'javascript:alert(1)', '/delivery/abc'])
      expect(submissionsList([{ ...template, thumbnail_url: bad }])).toContain(
        'class="submission-initial"',
      );
  });
  it('shows each version its own images beside it, and the gallery says whose screenshots it shows', () => {
    const pub = (n: string) =>
      `/assets/templates/example/1.0.0/${'a'.repeat(32)}/assets/screenshots/thumbs/${n}-400.webp`;
    const priv = (n: string) => `https://ohhana.ai/delivery/ticket-${n}`;
    const t = {
      ...template,
      feedback: [],
      share_url: shareUrl,
      versions: [
        {
          ...template.versions[0]!,
          screenshots: ['01-a', '02-b'].map((n) => ({ url: pub(n), alt: n })),
        },
        {
          ...template.versions[1]!,
          cover_url: priv('cover'),
          screenshots: ['1', '2', '3', '4', '5'].map((n) => ({ url: priv(n), alt: `Shot ${n}` })),
        },
      ],
    };
    const html = manageTemplate(t);
    // Opening the template shows the live version's screenshots.
    expect(html).toContain('Screenshots of v1.0.0 · Live</p>');
    expect(html).toContain(`<img src="${pub('01-a')}" alt="01-a" />`);
    // Each row carries its own: three thumbnails and the rest counted.
    expect(html).toContain(
      `data-version="1.1.0" data-keep="shots-1" aria-pressed="false" aria-label="Show the screenshots of v1.1.0"><img src="${priv('1')}" alt="" /><img src="${priv('2')}" alt="" /><img src="${priv('3')}" alt="" /><span class="version-shots-more">+2</span></button>`,
    );
    expect(html).toContain('data-version="1.0.0" data-keep="shots-0" aria-pressed="true"');
    // Opening a version shows that version's screenshots.
    const draft = gallery(t, '1.1.0');
    expect(draft).toContain('Screenshots of v1.1.0 · Draft</p>');
    expect(draft.match(/<img /g)).toHaveLength(5);
    expect(draft).not.toContain(pub('01-a'));
    expect(lasting(versionShots(t, '1.0.0'))).toBe(true);
    expect(lasting(versionShots(t, '1.1.0'))).toBe(false);
    // Freshly fetched links replace expired ones; none means none.
    expect(gallery(t, '1.1.0', [{ url: priv('new'), alt: 'New' }])).toContain(priv('new'));
    expect(gallery(t, '1.1.0', null)).toContain('No screenshots in this version.');
    // Nothing live: the template opens on its latest draft.
    const unreleased = {
      ...t,
      share_url: null,
      current_version: null,
      visibility: 'draft',
      versions: [t.versions[1]!],
    };
    expect(manageTemplate(unreleased)).toContain('Screenshots of v1.1.0 · Draft</p>');
    expect(manageTemplate(unreleased)).toContain(`<img src="${priv('1')}" alt="Shot 1" />`);
    expect(manageTemplate(unreleased)).toContain('← Your submitted templates</a>');
    // Only our own image paths are ever loaded.
    expect(
      gallery(
        {
          ...t,
          versions: [
            { ...t.versions[1]!, screenshots: [{ url: 'https://evil.example/x.png', alt: '' }] },
          ],
        },
        '1.1.0',
      ),
    ).not.toContain('evil.example');
  });
  it('uses the template’s icon as its thumbnail and beside its name: private while unapproved, public after', () => {
    const priv = 'https://ohhana.ai/delivery/icon-ticket';
    const pub = `/assets/templates/example/1.0.0/${'a'.repeat(32)}/assets/thumbs/icon-256.webp`;
    const draft = { ...template, share_url: null, icon_url: priv };
    expect(submissionsList([draft])).toContain(
      `<span class="submission-thumb submission-icon"><img class="template-icon" src="${priv}" alt="" /></span>`,
    );
    expect(manageTemplate(draft)).toContain(
      `<div class="title-line"><img class="template-icon" src="${priv}" alt="" /><h1>`,
    );
    const live = { ...template, share_url: shareUrl, icon_url: pub };
    expect(submissionsList([live])).toContain(`class="template-icon" src="${pub}"`);
    expect(manageTemplate(live)).toContain(`class="template-icon" src="${pub}"`);
    // No icon, or one from anywhere else: the screenshot or the letter, as before.
    for (const icon_url of [null, undefined, 'https://evil.example/i.png', '/delivery/x']) {
      const html =
        submissionsList([{ ...template, icon_url }]) + manageTemplate({ ...template, icon_url });
      expect(html).not.toContain('template-icon');
      expect(html).not.toContain('submission-icon');
    }
  });
  it('offers Delete template in every state, set apart, behind a confirmation that says what it does', () => {
    const states = [
      { ...template, share_url: shareUrl, visibility: 'listed' },
      {
        ...template,
        visibility: 'draft',
        current_version: null,
        versions: [template.versions[1]!],
      },
      {
        ...template,
        visibility: 'draft',
        status: 'in_review',
        current_version: null,
        versions: [{ version: '1.0.0', status: 'in_review', submitted_at: null }],
      },
      { ...template, visibility: 'taken_down', status: 'removed' },
      { ...template, locked: true },
    ];
    for (const t of states) {
      const html = manageTemplate(t);
      expect(html).toContain(
        '<button type="button" class="danger" data-dialog="delete-template">Delete template</button>',
      );
      expect(html).toContain('<dialog id="delete-template" class="muse-dialog danger-dialog"');
      expect(html).toContain('Delete &lt;Example&gt;?');
      expect(html).toContain('Deleting takes it offline for all users');
      expect(html).toContain('People who already use it keep using their own copy.');
      expect(html).toContain('This cannot be undone.');
      expect(html).toContain('<button type="button" class="danger" id="confirm-delete">');
      // The page asks first: the button that deletes is only inside the dialog.
      expect(html.indexOf('id="confirm-delete"')).toBeGreaterThan(
        html.indexOf('<dialog id="delete-template"'),
      );
    }
    expect(manageTemplate(states[0]!)).toContain('its link stops working and it leaves ohhana.ai');
    expect(manageTemplate(states[1]!)).not.toContain('its link stops working');
  });
  it('says In review, with no link promised, while a first submission waits for a reviewer', () => {
    const waiting = {
      ...template,
      visibility: 'draft',
      status: 'in_review',
      current_version: null,
      share_url: null,
      versions: [{ version: '1.0.0', status: 'in_review', submitted_at: '2026-12-10T12:00:00Z' }],
      feedback: [],
    };
    const html = manageTemplate(waiting);
    expect(html).toContain('<span class="pill">In review</span>');
    expect(html).toContain('You get a link to share once Ohhana approves it.');
    expect(html).toContain('No link yet. You get one once Ohhana approves it.');
    expect(html).not.toMatch(/start sharing it now|\/s\/|>Publish</);
    expect(submissionsList([waiting])).toContain('<span class="pill">In review</span>');
    // A plain draft is still a draft.
    expect(
      manageTemplate({ ...waiting, versions: [{ ...waiting.versions[0]!, status: 'draft' }] }),
    ).toContain('<span class="pill">Draft</span>');
  });
  it('does not offer submit or a new version for locked, deprecated or removed templates', () => {
    for (const status of ['deprecated', 'removed']) {
      const html = manageTemplate({ ...template, status }, detail);
      expect(html).not.toContain('>Publish<');
      expect(html).not.toContain('New version');
    }
    expect(manageTemplate({ ...template, locked: true }, detail)).not.toContain('>Publish<');
  });
  it('renders the four authored notes, and falls back for a bundle without them', () => {
    const brief = {
      what_it_does: 'Plans a week of <training>.',
      how_to_use: ['Open it before a session.', 'Tick sets as you go.'],
      caveats: ['Built around one gym.'],
      customization: ['Muse asks about your gym.'],
    };
    const full = manageTemplate(template, { ...detail, manifest: { ...detail.manifest, brief } });
    for (const title of [
      'What it does',
      'How people use it',
      'Caveats',
      'How your Muse customizes it',
    ])
      expect(full).toContain(`<h3>${title}</h3>`);
    expect(full).toContain('Plans a week of &lt;training&gt;.');
    expect(full).toContain(
      '<ul><li>Open it before a session.</li><li>Tick sets as you go.</li></ul>',
    );
    expect(full).toContain('<h3>Caveats</h3><p>Built around one gym.</p>');
    expect(full).not.toContain('Not written yet');
    const old = manageTemplate(template, detail);
    expect(old).toContain('<h3>How your Muse customizes it</h3>');
    expect(old).toContain('Muse asks 2 questions before it builds: Your gym, Your podcast.');
    expect(old).not.toContain('<h3>Caveats</h3>');
    expect(old).toContain('Not written yet: What it does, How people use it, Caveats.');
  });
  it('describes the live version, else the newest', () => {
    expect(describedVersion(template)).toBe('1.0.0');
    expect(describedVersion({ ...template, current_version: null })).toBe('1.1.0');
    expect(describedVersion({ ...template, versions: [] })).toBeUndefined();
  });
});

describe('account navigation and template page copy', () => {
  const snapshot = fixture();
  it('links Account straight to the account page, which holds submissions', () => {
    const account = renderPage('/account', snapshot);
    expect(account).toContain('<a href="/account" aria-current="page">Account</a>');
    expect(account).not.toContain('account-menu');
    expect(account).not.toContain('href="/submissions"');
    const old = renderPage('/submissions', snapshot);
    expect(old).toContain('data-product="account"');
    expect(old).toContain('rel="canonical" href="https://ohhana.ai/account"');
  });
  it('does not mention remixing on the template or Create pages', () => {
    const r = snapshot.entries[0]!.recipe;
    for (const path of [`/s/${r.short_id}`, '/create', '/account'])
      expect(renderPage(path, snapshot)).not.toMatch(/remix/i);
  });
  it('shows authored notes on the template page and nothing extra without them', () => {
    const data = structuredClone(snapshot);
    const r = data.entries[0]!.recipe;
    const path = `/s/${r.short_id}`;
    r.brief = null;
    expect(renderPage(path, data)).not.toContain('id="about"');
    r.brief = {
      what_it_does: 'Plans a week of <training>.',
      caveats: ['Built around one gym.'],
      how_to_use: [],
    };
    const html = renderPage(path, data);
    expect(html).toContain('<h2>About this template</h2>');
    expect(html).toContain('<a href="#about">About</a>');
    expect(html).toContain('<h3>What it does</h3><p>Plans a week of &lt;training&gt;.</p>');
    expect(html).toContain('<h3>Caveats</h3>');
    expect(html).not.toContain('<h3>How people use it</h3>');
  });
});
