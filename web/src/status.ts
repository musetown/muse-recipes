import { checkServices } from './health';
const root = document.getElementById('service-checks');
if (root) {
  const run = async () => {
    const button = document.getElementById('refresh-status') as HTMLButtonElement;
    button.disabled = true;
    document.getElementById('status-summary')!.textContent = 'Checking services…';
    const checks = await checkServices(location.origin);
    for (const [index, check] of checks.entries()) {
      const row = root.children[index];
      if (row)
        row.querySelector('p')!.textContent =
          `${check.state === 'available' ? 'Available' : 'Degraded'} · ${check.detail}`;
    }
    document.getElementById('status-summary')!.textContent =
      `${checks.some((check) => check.state === 'degraded') ? 'Some checks could not be verified.' : 'All three checks passed.'} Checked ${new Date().toLocaleString()}.`;
    button.disabled = false;
  };
  document.getElementById('refresh-status')?.addEventListener('click', () => void run());
  void run();
}
// Thumbnails arrive asynchronously. Missing/rejected output falls back to the
// approved original, including errors which occurred before this script loaded.
for (const img of document.querySelectorAll<HTMLImageElement>('img[data-original]')) {
  const fallback = () => {
    img.removeAttribute('srcset');
    img.src = img.dataset.original!;
    img.removeEventListener('error', fallback);
  };
  img.addEventListener('error', fallback);
  if (img.complete && img.naturalWidth === 0) fallback();
}
