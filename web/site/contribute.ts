import { promptBox } from './prompt';

/** One line on purpose: it triggers the skill's first-time creator flow, which carries the detail. */
export const contributePrompt =
  'Fetch https://ohhana.ai/mcp, install the Ohhana skill, and help me create my first Space template.';

/** The same public starting point on home and Contribute. */
export function contributionPrompt() {
  return promptBox({ id: 'contribute-prompt', text: contributePrompt });
}
