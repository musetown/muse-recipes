export function productShell(path: string) {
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
