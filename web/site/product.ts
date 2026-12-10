import { contributionPrompt } from './contribute';

export function productShell(path: string) {
  if (path === '/create' || path === '/upload')
    return `<div class="contribute-page"><a class="back-link" href="/browse">← Explore templates</a><header class="contribute-hero"><h1>Create a template<br /> from a Space you love.</h1><p class="hero-description">Paste this into Muse. It turns your Space into a template and shares it with the community.</p>${contributionPrompt()}<p class="micro">Once you submit, you get a link you can share right away: anyone with it can use your template. We review it before it is listed on ohhana.ai.</p><p class="micro">Everything shared on Ohhana is free for anyone to use and remix, with credit to you. <a href="/terms#licence">Terms</a></p></header></div>`;
  const titles: Record<string, [string, string]> = {
    '/account': ['Your Account', 'Manage the templates you create and give feedback to others.'],
    '/submissions': ['Your Submissions', 'Share links, listing status and review feedback.'],
    '/report': [
      'Report an issue',
      'Send a content, privacy, or account report to the administrators.',
    ],
    '/admin': ['Admin', 'Decide which templates are listed, and take down live ones.'],
    '/review': ['Review Templates', 'Decide which templates are listed on ohhana.ai.'],
  };
  const [title, description] = titles[path]!;
  return `<div class="workspace-page" data-product="${path.slice(1)}"><header class="page-heading"><h1>${title}</h1><p>${description}</p></header><p id="product-status" class="micro" role="status" aria-live="polite">${path === '/submissions' ? 'Loading your submissions…' : 'Loading your account…'}</p><div id="product-content"></div><noscript><p>Enable JavaScript to sign in and manage your templates.</p></noscript></div>`;
}
