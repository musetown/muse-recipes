const resetTimers = new WeakMap<HTMLButtonElement, ReturnType<typeof setTimeout>>();
const plainLabels = new WeakMap<HTMLButtonElement, string | null>();
const COPIED_MS = 1800;

/** The prompt component swaps labels by data-state; a plain button gets new text. */
function setLabel(button: HTMLButtonElement, text: string | null) {
  if (button.querySelector?.('[data-copy-states]')) return;
  if (!plainLabels.has(button)) plainLabels.set(button, button.textContent);
  button.textContent = text ?? plainLabels.get(button) ?? '';
}

/** Attribute storage preserves leading/trailing newlines, even in HTML <pre>. */
export async function copyPrompt(
  button: HTMLButtonElement,
  root: Document = document,
): Promise<void> {
  const prompt = root.getElementById(button.dataset.copy ?? '');
  const status = root.getElementById(button.dataset.copyStatus ?? 'copy-status');
  const text = prompt?.getAttribute('data-prompt');
  if (text === null || text === undefined) return;
  try {
    await navigator.clipboard.writeText(text);
    // The button itself says "Copied" (icon + label); the status line is the
    // screen-reader announcement, so nothing else pops up on screen.
    button.dataset.state = 'copied';
    setLabel(button, 'Copied');
    if (status) {
      delete status.dataset.tone;
      status.textContent = 'Prompt copied. Paste it into a Muse chat.';
    }
    clearTimeout(resetTimers.get(button));
    resetTimers.set(
      button,
      setTimeout(() => {
        delete button.dataset.state;
        setLabel(button, null);
      }, COPIED_MS),
    );
  } catch {
    if (status) {
      status.dataset.tone = 'error';
      status.textContent = 'Copy unavailable. Select the prompt and copy it manually.';
    }
    if (prompt) {
      const selection = root.getSelection();
      const range = root.createRange();
      range.selectNodeContents(prompt);
      selection?.removeAllRanges();
      selection?.addRange(range);
      prompt.focus();
    }
  }
}
