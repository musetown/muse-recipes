/**
 * Star rating on a template page: whole stars, 1 to 5, no written reviews.
 * Anyone sees the stars. A signed-in visitor taps one to rate and can tap
 * another to change it; a signed-out visitor who taps is asked to sign in.
 */
import { api } from './product';
import { ratingLine } from './rating-line';

const control = document.querySelector<HTMLElement>('[data-rating]');
if (control) {
  const slug = control.dataset.rating!;
  const status = document.getElementById('rating-status')!;
  const buttons = [...control.querySelectorAll<HTMLButtonElement>('[data-stars]')];
  let signedOut = false;
  const select = (stars: number | null) => {
    for (const button of buttons) {
      const n = Number(button.dataset.stars);
      button.toggleAttribute('data-on', stars !== null && n <= stars);
      button.setAttribute('aria-pressed', String(n === stars));
    }
  };
  const yours = (stars: number) =>
    `You rated this ${stars} ${stars === 1 ? 'star' : 'stars'}. Tap a star to change it.`;
  const askToSignIn = () => {
    const link = document.createElement('a');
    link.href = `/api/auth/login?return_to=${encodeURIComponent(location.pathname)}`;
    link.textContent = 'Sign in to rate';
    status.replaceChildren(link, '.');
  };

  void api<{ stars: number | null; can_rate: boolean; reason: string | null }>(
    `/api/engagement/rating/${slug}`,
  )
    .then((state) => {
      select(state.stars);
      for (const button of buttons) button.disabled = !state.can_rate;
      status.textContent =
        state.reason ?? (state.stars ? yours(state.stars) : 'Tap a star to rate.');
    })
    .catch((error: unknown) => {
      // Signed out: the stars stay live so a tap can say what is needed.
      if (error instanceof Error && 'status' in error && error.status === 401) signedOut = true;
      else {
        for (const button of buttons) button.disabled = true;
        status.textContent = 'Ratings are unavailable right now.';
      }
    });

  for (const button of buttons)
    button.addEventListener('click', () => {
      if (signedOut) return askToSignIn();
      void (async () => {
        for (const b of buttons) b.disabled = true;
        try {
          const result = await api<{
            stars: number;
            rating: { count: number; average: number | null };
          }>('/api/engagement/rate', { template_id: slug, stars: Number(button.dataset.stars) });
          select(result.stars);
          status.textContent = yours(result.stars);
          const line = ratingLine(result.rating);
          document.getElementById('rating-summary')!.textContent = line;
          document.getElementById('heading-rating')!.textContent = line;
        } catch (error) {
          if (error instanceof Error && 'status' in error && error.status === 401) {
            signedOut = true;
            askToSignIn();
          } else
            status.textContent =
              error instanceof Error ? error.message : 'Could not save your rating.';
        } finally {
          for (const b of buttons) b.disabled = false;
        }
      })();
    });
}
