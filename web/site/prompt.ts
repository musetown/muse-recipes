/**
 * The one prompt + copy component used sitewide (home, Contribute, /start,
 * template pages). Text is plain, selectable markup so copying by hand works
 * without JavaScript; `data-prompt` keeps the exact bytes the button copies.
 *
 * - one sentence: a single bar, copy button inline at its end.
 * - multi-line: a titled card; the title and copy button sit above the text.
 */
const attr = (value: string): string =>
  value.replace(
    /[&<>"'\r]/g,
    (char) =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;', '\r': '&#13;' })[
        char
      ]!,
  );

// Both glyphs are drawn centred on the 16 px box (ink spans 2..14) so they sit
// on the label's optical centre.
const copyIcon = `<svg class="prompt-icon prompt-icon-copy" viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" focusable="false"><rect x="6" y="6" width="8" height="8" rx="1.75"/><path d="M10 4v-.25A1.75 1.75 0 0 0 8.25 2h-4.5A1.75 1.75 0 0 0 2 3.75v4.5A1.75 1.75 0 0 0 3.75 10H4"/></svg>`;
const checkIcon = `<svg class="prompt-icon prompt-icon-check" viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" focusable="false"><path d="m3 8.25 3.25 3.25L13 4.5"/></svg>`;

/**
 * Both labels are always in the button, stacked in one grid cell, and the
 * inactive one is hidden with visibility: the button is sized by the longer
 * word, so swapping to "Copied" never moves anything.
 */
function copyButton(id: string): string {
  return `<button type="button" class="prompt-copy" data-copy="${id}" data-copy-status="${id}-status">${copyIcon}${checkIcon}<span class="prompt-copy-labels" data-copy-states><span class="prompt-copy-idle">Copy</span><span class="prompt-copy-done">Copied</span></span><span class="sr-only"> prompt</span></button>`;
}

export interface PromptOptions {
  /** Element id of the prompt text; the button and status ids derive from it. */
  id: string;
  text: string;
  /** Names the block for assistive tech; shown as a label only on long prompts. */
  title?: string;
  /** Quiet instruction shown under the block. */
  note?: string;
}

/** One-sentence prompts read as a single bar; multi-line ones as a titled card. */
const SHORT_MAX = 240;

export function promptBox({ id, text, title, note }: PromptOptions): string {
  const value = attr(text);
  const short = !text.includes('\n') && text.length <= SHORT_MAX;
  const body = `<pre id="${id}" tabindex="0" class="prompt-text" data-prompt="${value}">${value}</pre>`;
  const status = `<p id="${id}-status" class="copy-status" role="status" aria-live="polite"></p>`;
  const hint = note ? `<p class="prompt-hint">${attr(note)}</p>` : '';
  if (short) {
    // The button comes first so it can float top-right and the words wrap around it.
    const bar = `<div class="prompt prompt-short">${copyButton(id)}${body}</div>${hint}${status}`;
    // The page heading already says what this is; keep the name for screen readers only.
    return title
      ? `<section class="prompt-section" aria-labelledby="${id}-title"><h2 id="${id}-title" class="sr-only">${attr(title)}</h2>${bar}</section>`
      : bar;
  }
  return `<section class="prompt-section" aria-labelledby="${id}-title"><div class="prompt prompt-long"><div class="prompt-head"><h2 id="${id}-title">${attr(title ?? 'Prompt')}</h2>${copyButton(id)}</div>${body}</div>${hint}${status}<noscript><p class="prompt-hint">Select the prompt above and copy it manually.</p></noscript></section>`;
}
