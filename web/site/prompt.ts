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

const copyIcon = `<svg class="prompt-icon prompt-icon-copy" viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" focusable="false"><rect x="5.25" y="5.25" width="8" height="8" rx="1.75"/><path d="M10.75 3.25v-.5a1.5 1.5 0 0 0-1.5-1.5h-5a2 2 0 0 0-2 2v5a1.5 1.5 0 0 0 1.5 1.5h.5"/></svg>`;
const checkIcon = `<svg class="prompt-icon prompt-icon-check" viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" focusable="false"><path d="m3.25 8.5 3 3 6.5-7"/></svg>`;

function copyButton(id: string): string {
  return `<button type="button" class="prompt-copy" data-copy="${id}" data-copy-status="${id}-status">${copyIcon}${checkIcon}<span class="prompt-copy-label" data-copy-label>Copy</span><span class="sr-only"> prompt</span></button>`;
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
