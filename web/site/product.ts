import { contributionPrompt } from './contribute';

export function productShell(path: string) {
  if (path === '/create' || path === '/upload')
    return `<div class="contribute-page"><a class="back-link" href="/browse">← Browse templates</a><header class="contribute-hero"><h1>Create a template<br /> from your Space.</h1><p class="hero-description">Paste this prompt into Muse to create and share a template from your Space.</p>${contributionPrompt()}<p class="micro">Once you submit, you get a link you can share right away: anyone with it can use your template. We review it before it is listed on ohhana.ai.</p><p class="micro">Everything shared on Ohhana is free for anyone to use, with credit to you. <a href="/terms#licence">Terms</a></p></header></div>`;
  const titles: Record<string, [string, string]> = {
    '/account': ['Your Account', 'Your profile and the templates you have submitted.'],
    '/admin': ['Admin', 'Decide which templates are listed, and take down live ones.'],
    '/review': ['Review Templates', 'Decide which templates are listed on ohhana.ai.'],
  };
  // Submissions live on the account page; the old address shows the same page.
  if (path === '/submissions') path = '/account';
  const [title, description] = titles[path]!;
  return `<div class="workspace-page" data-product="${path.slice(1)}"><header class="page-heading"><h1>${title}</h1><p>${description}</p></header><p id="product-status" class="micro" role="status" aria-live="polite">Loading your account…</p><div id="product-content"></div><noscript><p>Enable JavaScript to sign in and manage your templates.</p></noscript></div>`;
}
