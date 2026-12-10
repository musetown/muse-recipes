import { describe, expect, it } from 'vitest';
import {
  describedVersion,
  manageTemplate,
  manageUrl,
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
    description: 'The bundle’s own description.',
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
  it('shows name, description, screenshots, versions, activity and review feedback, escaped', () => {
    const html = manageTemplate(
      { ...template, downloads: 12, visibility: 'listed', share_url: shareUrl },
      detail,
    );
    expect(html).toContain('<h1>&lt;Example&gt;</h1>');
    expect(html).toContain('An example tagline.');
    expect(html).toContain('The bundle’s own description.');
    expect(html).toContain(
      '<img src="https://ohhana.ai/delivery/ticket" alt="Home &lt;screen&gt;" />',
    );
    expect(html).toContain('<dt>Downloads</dt><dd>12</dd>');
    expect(html).toContain('<dt>Uses</dt><dd>3</dd>');
    expect(html).toContain('<strong>v1.0.0</strong> · Live');
    expect(html).toContain('First version.');
    expect(html).toContain('<strong>v1.1.0</strong> · Draft');
    expect(html).toContain('Not submitted');
    expect(html).toContain('datetime="2026-12-09T12:00:00Z"');
    expect(html).toContain('id="submit-1"');
    expect(html).not.toContain('id="submit-0"');
    expect(html).toContain('v1.0.0 · Changes requested');
    expect(html).toContain('prompt.txt:2');
    expect(html).toContain('&lt;script&gt;note&lt;/script&gt;');
    expect(html).toContain('&lt;img src=x&gt;');
    expect(html).not.toMatch(/<script|<img src=x/);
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
      expect(none).not.toContain('id="copy-share"');
      expect(none).not.toContain('javascript:');
    }
  });
  it('labels every visibility state', () => {
    const cases: [string, string, string][] = [
      ['draft', 'Draft', 'Not shared yet'],
      ['unlisted', 'Unlisted · in review', 'You can start sharing it now'],
      ['changes_requested', 'Unlisted · changes requested', 'Still live for anyone with the link'],
      ['listed', 'Listed', 'Listed on ohhana.ai'],
      ['taken_down', 'Taken down', 'The link no longer works'],
    ];
    for (const [visibility, pill, note] of cases) {
      const html = manageTemplate({ ...template, visibility, share_url: null });
      expect(html).toContain(`<span class="pill">${pill}</span>`);
      expect(html).toContain(note);
    }
  });
  it('does not offer submit or a new version for locked, deprecated or removed templates', () => {
    for (const status of ['deprecated', 'removed']) {
      const html = manageTemplate({ ...template, status }, detail);
      expect(html).not.toContain('>Submit<');
      expect(html).not.toContain('Create a new version');
    }
    expect(manageTemplate({ ...template, locked: true }, detail)).not.toContain('>Submit<');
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
