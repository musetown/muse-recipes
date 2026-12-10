import { api } from './product';
const control = document.querySelector<HTMLElement>('[data-rating]');
if (control) {
  const slug = control.dataset.rating!;
  const status = document.getElementById('rating-status')!;
  const buttons = [...control.querySelectorAll<HTMLButtonElement>('[data-stars]')];
  const select = (stars: number | null) => {
    for (const button of buttons) {
      const n = Number(button.dataset.stars);
      button.textContent = stars !== null && n <= stars ? '★' : '☆';
      button.setAttribute('aria-pressed', String(n === stars));
    }
  };
  void api<{
    stars: number | null;
    can_rate: boolean;
    reason: string | null;
    rated_version: string | null;
  }>(`/api/engagement/rating/${slug}`)
    .then((state) => {
      select(state.stars);
      for (const button of buttons) button.disabled = !state.can_rate;
      control.querySelector<HTMLElement>('.rating-buttons')!.hidden = !state.can_rate;
      status.textContent =
        state.reason ??
        (state.stars
          ? `Your rating: ${state.stars} stars · rated on v${state.rated_version}. Choose another star to change it.`
          : 'Choose a star. One rating per person; you can change it later.');
    })
    .catch((error: unknown) => {
      if (error instanceof Error && 'status' in error && error.status === 401) {
        const link = document.createElement('a');
        link.href = `/api/auth/login?return_to=${encodeURIComponent(location.pathname)}`;
        link.textContent = 'Sign in to rate this template';
        status.replaceChildren(link);
      } else status.textContent = 'Your rating could not be loaded. Please try again.';
    });
  for (const button of buttons)
    button.addEventListener('click', () => {
      void (async () => {
        for (const b of buttons) b.disabled = true;
        try {
          const result = await api<{
            stars: number;
            rated_version: string;
            rating: {
              count: number;
              average: number | null;
              distribution?: Record<string, number>;
            };
          }>('/api/engagement/rate', { template_id: slug, stars: Number(button.dataset.stars) });
          select(result.stars);
          status.textContent = `Saved ${result.stars} stars · rated on v${result.rated_version}.`;
          const summary =
            result.rating.average === null
              ? `Not enough ratings yet · ${result.rating.count} ratings`
              : `${result.rating.average.toFixed(1)} / 5 · ${result.rating.count} ratings`;
          document.getElementById('rating-summary')!.textContent = summary;
          document.getElementById('heading-rating')!.textContent = summary;
          const distribution = document.getElementById('rating-distribution')!;
          distribution.replaceChildren();
          if (result.rating.distribution) {
            for (const stars of [5, 4, 3, 2, 1]) {
              const row = document.createElement('div');
              const label = document.createElement('span');
              label.textContent = `${stars} stars`;
              const meter = document.createElement('meter');
              meter.min = 0;
              meter.max = result.rating.count;
              meter.value = result.rating.distribution[String(stars)] ?? 0;
              const count = document.createElement('span');
              count.textContent = String(meter.value);
              row.append(label, meter, count);
              distribution.append(row);
            }
          }
        } catch (error) {
          status.textContent =
            error instanceof Error ? error.message : 'Could not save your rating.';
        } finally {
          for (const b of buttons) b.disabled = false;
        }
      })();
    });
}
