import { contributionPrompt } from './contribute';

export function productShell(path: string) {
  if (path === '/create' || path === '/upload')
    return `<div class="contribute-page"><a class="back-link" href="/browse">← Explore templates</a><header class="contribute-hero"><h1>Create a template<br /> from a Space you love.</h1><p class="hero-description">Paste this into Muse. It turns your Space into a template and shares it with the community.</p>${contributionPrompt()}</header></div>`;
  const titles: Record<string, [string, string]> = {
    '/account': ['Your Account', 'Manage the templates you create and give feedback to others.'],
    '/submissions': ['Your Submissions', 'Track your templates and review feedback.'],
    '/report': [
      'Report an issue',
      'Send a content, privacy, or account report to the administrators.',
    ],
    '/admin': ['Admin', 'Review submissions and manage published templates.'],
    '/review': ['Review Templates', 'Review submissions and send feedback to creators.'],
  };
  const [title, description] = titles[path]!;
  return `<div class="workspace-page" data-product="${path.slice(1)}"><header class="page-heading"><h1>${title}</h1><p>${description}</p></header><p id="product-status" class="micro" role="status" aria-live="polite">${path === '/submissions' ? 'Loading your submissions…' : 'Loading your account…'}</p><div id="product-content"></div><noscript><p>Enable JavaScript to sign in and manage your templates.</p></noscript></div>`;
}
