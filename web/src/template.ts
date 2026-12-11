/**
 * Template page: the "Get this for your Muse" dialog, and screenshots that
 * open larger when pressed. Both are native <dialog>s, so Escape, focus and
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
