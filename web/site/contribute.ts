import { escape } from './render';

/** Short on purpose: the skill at /skill carries the setup and the share flow. */
export const contributePrompt =
  'Share my best Muse Space as a template on Ohhana. Fetch https://ohhana.ai/skill and follow it — it covers connecting the Ohhana MCP, templating my Space, and submitting it for review.';

/** The same public starting point on home and Contribute. */
export function contributionPrompt() {
  return `<div class="contribution-prompt"><pre id="contribute-prompt" tabindex="0" data-prompt="${escape(contributePrompt)}">${escape(contributePrompt)}</pre><button type="button" data-copy="contribute-prompt" data-copy-status="contribute-copy-status">Copy prompt</button></div><p id="contribute-copy-status" class="copy-status" role="status" aria-live="polite"></p>`;
}
