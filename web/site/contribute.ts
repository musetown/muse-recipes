export const contributePrompt = 'Share my best Muse Space as a template on muse-recipes.com';

/** The same short, public starting point on home and Contribute. */
export function contributionPrompt() {
  return `<div class="contribution-prompt"><p id="contribute-prompt" tabindex="0" data-prompt="${contributePrompt}">${contributePrompt}</p><button type="button" data-copy="contribute-prompt" data-copy-status="contribute-copy-status">Copy prompt <span aria-hidden="true">↗</span></button></div><p id="contribute-copy-status" class="copy-status" role="status" aria-live="polite">Paste into Muse. Take it from there.</p>`;
}
