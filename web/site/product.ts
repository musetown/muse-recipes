export function productShell(path: string) {
  const titles: Record<string, [string, string]> = {
    '/upload': [
      'Share something useful.',
      'Turn your Muse Space into a template for someone else.',
    ],
    '/account': ['Your corner of Muse.', 'Your templates, your details, your choices.'],
    '/review': [
      'A thoughtful second look.',
      'Help each template feel clear, useful, and ready to share.',
    ],
  };
  const [title, description] = titles[path]!;
  return `<div class="workspace-page" data-product="${path.slice(1)}"><a class="back-link" href="/browse">← Back to templates</a><header class="page-heading"><h1>${title}</h1><p>${description}</p></header><p id="product-status" class="micro" role="status" aria-live="polite">Loading your account…</p><div id="product-content"></div><noscript><p>Enable JavaScript to sign in and manage your templates.</p></noscript></div>`;
}
