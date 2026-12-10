import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { copyPrompt } from '../src/copy';
import { onboarding } from '../site/render';
import { contributePrompt } from '../site/contribute';

// Exercise the click handler's clipboard contract; the browser smoke also tests
// actual DOM parsing, button clicks and clipboard bytes in the built pages.
afterEach(() => vi.unstubAllGlobals());
function documentWith(text: string) {
  const prompt = { getAttribute: () => text, focus: vi.fn() };
  const status = { textContent: '' };
  const selection = { removeAllRanges: vi.fn(), addRange: vi.fn() };
  const range = { selectNodeContents: vi.fn() };
  const root = {
    getElementById: (id: string) => (id === 'prompt' ? prompt : status),
    getSelection: () => selection,
    createRange: () => range,
  } as unknown as Document;
  const button = {
    dataset: { copy: 'prompt' },
    textContent: 'Copy prompt',
  } as unknown as HTMLButtonElement;
  return { root, button, status, range, prompt };
}
describe('copy button', () => {
  for (const text of [
    readFileSync(
      new URL('../../templates/apartment-gym-workout/prompt.txt', import.meta.url),
      'utf8',
    ),
    onboarding,
    contributePrompt,
    '\n<&"\r\nexact trailing bytes\n\n',
  ]) {
    it(`copies exact bytes (${text.length} characters), without trimming or rewriting`, async () => {
      const writeText = vi.fn().mockResolvedValue(undefined);
      vi.stubGlobal('navigator', { clipboard: { writeText } });
      const { root, button, status } = documentWith(text);
      await copyPrompt(button, root);
      expect(writeText).toHaveBeenCalledExactlyOnceWith(text);
      expect(button.textContent).toBe('Copied');
      expect(status.textContent).toContain('Prompt copied');
    });
  }
  it('provides manual selection and clear feedback when clipboard permission is denied', async () => {
    vi.stubGlobal('navigator', {
      clipboard: { writeText: vi.fn().mockRejectedValue(new Error('Denied')) },
    });
    const { root, button, status, range, prompt } = documentWith('prompt');
    await copyPrompt(button, root);
    expect(button.textContent).toBe('Copy prompt');
    expect(status.textContent).toContain('copy it manually');
    expect(range.selectNodeContents).toHaveBeenCalledWith(prompt);
    expect(prompt.focus).toHaveBeenCalled();
  });
});
