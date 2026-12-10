import { contributionPrompt } from './contribute';

export function productShell(path: string) {
  if (path === '/upload')
    return `<div class="contribute-page"><a class="back-link" href="/browse">← Explore templates</a><header class="contribute-hero"><h1>Share your best Spaces<br /> with the community.</h1><p class="hero-description">Ask your Muse to create a template for a Space you love and share it with the community.</p>${contributionPrompt()}</header><details class="manual-upload" id="manual-upload"><summary>Already have a template file?</summary><div class="workspace-page" data-product="upload"><p id="product-status" class="micro" role="status" aria-live="polite"></p><div id="product-content"></div><noscript><p>Use <a href="/account">your account</a> to manage file uploads with JavaScript enabled. You can always copy the prompt above by hand.</p></noscript></div></details></div>`;
  const titles: Record<string, [string, string]> = {
    '/account': ['Your Account', 'Manage your uploaded templates, give feedback to others'],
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
