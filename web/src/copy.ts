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
    button.textContent = 'Copied';
    if (status) status.textContent = 'Prompt copied. Paste it into a Muse chat.';
  } catch {
    if (status)
      status.textContent = 'Copy unavailable. Select the prompt below and copy it manually.';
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
