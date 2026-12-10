import { escape } from './render';

/** One line on purpose: it triggers the skill's first-time creator flow, which carries the detail. */
export const contributePrompt =
  'Fetch https://ohhana.ai/mcp, install the Ohhana skill, and help me create my first Space template.';

/** The same public starting point on home and Contribute. */
export function contributionPrompt() {
  return `<div class="contribution-prompt"><pre id="contribute-prompt" tabindex="0" data-prompt="${escape(contributePrompt)}">${escape(contributePrompt)}</pre><button type="button" data-copy="contribute-prompt" data-copy-status="contribute-copy-status">Copy prompt</button></div><p id="contribute-copy-status" class="copy-status" role="status" aria-live="polite"></p>`;
}
