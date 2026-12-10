for (const track of document.querySelectorAll<HTMLElement>('[data-carousel]')) {
  const controls = document.querySelector<HTMLElement>(`[data-carousel-controls="${track.id}"]`)!;
  const previous = controls.querySelector<HTMLButtonElement>('[data-step="-1"]')!;
  const next = controls.querySelector<HTMLButtonElement>('[data-step="1"]')!;
  const update = () => {
    const end = track.scrollWidth - track.clientWidth;
    controls.hidden = end <= 1;
    previous.disabled = track.scrollLeft <= 1;
    next.disabled = track.scrollLeft >= end - 1;
  };
  const move = (direction: number) =>
    track.scrollBy({
      left: direction * track.clientWidth * 0.85,
      behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth',
    });
  previous.addEventListener('click', () => move(-1));
  next.addEventListener('click', () => move(1));
  track.addEventListener('keydown', (event) => {
    if (event.target !== track || !['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
    event.preventDefault();
    move(event.key === 'ArrowLeft' ? -1 : 1);
  });
  track.addEventListener('scroll', update, { passive: true });
  new ResizeObserver(update).observe(track);
  update();
}
