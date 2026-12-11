/**
 * The "Get this for your Muse" dialog (template page, and the Get pills on
 * lists of templates), and screenshots that open larger when pressed. Both are native <dialog>s, so Escape, focus and
 * the backdrop behave as the browser's own. Without this script the prompt is
 * shown in a <noscript> line and each screenshot is a plain link to its image.
 */
function closeOnBackdrop(dialog: HTMLDialogElement) {
  dialog.addEventListener('click', (event) => {
    if (event.target === dialog) dialog.close();
  });
}

if (typeof document !== 'undefined') {
  for (const opener of document.querySelectorAll<HTMLElement>('[data-open-dialog]')) {
    const dialog = document.getElementById(opener.dataset.openDialog!);
    if (!(dialog instanceof HTMLDialogElement)) continue;
    closeOnBackdrop(dialog);
    opener.addEventListener('click', () => dialog.showModal());
  }

  // A list of templates shares one dialog: each Get pill carries its own
  // prompt and puts it in before the dialog opens. The pill is a link to the
  // template's page, which is what it does without this script.
  const shared = document.getElementById('get-dialog');
  const text = document.getElementById('prompt');
  const pills = [...document.querySelectorAll<HTMLAnchorElement>('a[data-get-prompt]')];
  if (pills.length && shared instanceof HTMLDialogElement && text) {
    closeOnBackdrop(shared);
    for (const pill of pills) {
      pill.addEventListener('click', (event) => {
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        const prompt = pill.dataset.getPrompt!;
        text.textContent = prompt;
        text.setAttribute('data-prompt', prompt);
        shared.showModal();
      });
    }
  }

  const shots = [...document.querySelectorAll<HTMLAnchorElement>('a[data-shot]')];
  if (shots.length && typeof HTMLDialogElement !== 'undefined') {
    const viewer = document.createElement('dialog');
    viewer.className = 'shot-viewer';
    viewer.setAttribute('aria-label', 'Screenshot');
    const image = document.createElement('img');
    const close = document.createElement('button');
    close.type = 'button';
    close.className = 'dialog-close';
    close.setAttribute('aria-label', 'Close');
    close.textContent = '×';
    viewer.append(close, image);
    document.body.append(viewer);
    // The whole viewer closes it: there is nothing else in it to press.
    viewer.addEventListener('click', () => viewer.close());
    for (const shot of shots) {
      shot.addEventListener('click', (event) => {
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        image.src = shot.href;
        image.alt = shot.querySelector('img')?.alt ?? '';
        viewer.showModal();
      });
    }
  }
}
