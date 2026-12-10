import { contributionPrompt } from './contribute';

export function productShell(path: string) {
  if (path === '/upload')
    return `<div class="contribute-page"><a class="back-link" href="/browse">← Explore templates</a><header class="contribute-hero"><p class="eyebrow">Made by you. Shared with everyone.</p><h1>Share your best Spaces<br /> with the community.</h1><p class="hero-description">That Space you love using? Someone else might love it too.<br class="desktop-break" /> Just ask your Muse to turn it into a template.</p>${contributionPrompt()}</header><section class="contribution-note" aria-label="Sharing a template"><p>A great template keeps the idea.<br /><strong>And gives someone else a fresh start.</strong></p><div><p>Muse helps you make it reusable, remove your personal data, and prepare it for review.</p><p>You choose what to share. Every template gets a human review before it joins the collection.</p><a class="text-link" href="/browse">See what the community is making <span aria-hidden="true">↗</span></a></div></section><details class="manual-upload" id="manual-upload"><summary>Already have a template file?</summary><div class="workspace-page" data-product="upload"><p id="product-status" class="micro" role="status" aria-live="polite"></p><div id="product-content"></div><noscript><p>Use <a href="/account">your account</a> to manage file uploads with JavaScript enabled. You can always copy the prompt above by hand.</p></noscript></div></details></div>`;
  const titles: Record<string, [string, string]> = {
    '/account': ['Your corner of Muse.', 'Your templates, your details, your choices.'],
    '/review': [
      'A thoughtful second look.',
      'Help each template feel clear, useful, and ready to share.',
    ],
  };
  const [title, description] = titles[path]!;
  return `<div class="workspace-page" data-product="${path.slice(1)}"><a class="back-link" href="/browse">← Back to templates</a><header class="page-heading"><h1>${title}</h1><p>${description}</p></header><p id="product-status" class="micro" role="status" aria-live="polite">Loading your account…</p><div id="product-content"></div><noscript><p>Enable JavaScript to sign in and manage your templates.</p></noscript></div>`;
}
