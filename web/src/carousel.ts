/**
 * Home showcase marquee. The server renders a still, scrollable row of real
 * template cards; this adds slow continuous motion when there are enough cards
 * to fill the row (the server marks those tracks with data-marquee).
 *
 * Motion runs on the track's own scroll position, so touch swipes, trackpads
 * and keyboard focus keep working natively. It pauses on hover, touch and
 * focus, offscreen, with the pause button, and never runs when the visitor
 * prefers reduced motion. The cloned cards that make the loop seamless are
 * hidden from assistive technology and the tab order.
 */
const SPEED = 32; // px per second
const RESUME_AFTER_TOUCH = 2500; // ms

export function marquee(track: HTMLElement) {
  const toggle = document.querySelector<HTMLButtonElement>(
    `[data-marquee-toggle][aria-controls="${track.id}"]`,
  );
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const originals = [...track.children] as HTMLElement[];
  let clones: HTMLElement[] = [];
  let hover = false,
    focus = false,
    touchUntil = 0,
    visible = true,
    stopped = false,
    position = 0,
    last = 0,
    frame = 0;

  const period = () => (clones[0] ? clones[0].offsetLeft - originals[0]!.offsetLeft : 0);
  const fits = () => track.scrollWidth <= track.clientWidth + 1;
  const looping = () => clones.length > 0;

  const addClones = () => {
    clones = originals.map((card) => {
      const copy = card.cloneNode(true) as HTMLElement;
      copy.setAttribute('aria-hidden', 'true');
      copy.dataset.clone = '';
      for (const el of copy.querySelectorAll<HTMLElement>('a, button, [tabindex]'))
        el.tabIndex = -1;
      track.append(copy);
      return copy;
    });
    track.classList.add('is-looping');
  };
  const removeClones = () => {
    for (const copy of clones) copy.remove();
    clones = [];
    track.classList.remove('is-looping');
  };

  const paused = () => stopped || hover || focus || performance.now() < touchUntil || !visible;
  const tick = (now: number) => {
    frame = requestAnimationFrame(tick);
    const dt = Math.min(now - (last || now), 64) / 1000;
    last = now;
    if (paused()) {
      position = track.scrollLeft;
      return;
    }
    const loop = period();
    if (!loop) return;
    position += SPEED * dt;
    if (position >= loop) position -= loop;
    track.scrollLeft = position;
  };
  const start = () => {
    if (frame) return;
    last = 0;
    position = track.scrollLeft;
    frame = requestAnimationFrame(tick);
  };
  const stop = () => {
    cancelAnimationFrame(frame);
    frame = 0;
  };

  /** Keep a hand-scrolled loop seamless in both directions. */
  track.addEventListener(
    'scroll',
    () => {
      const loop = period();
      if (!loop || !paused()) return;
      if (track.scrollLeft >= loop) track.scrollLeft -= loop;
      else if (track.scrollLeft <= 0 && (hover || performance.now() < touchUntil))
        track.scrollLeft += loop;
    },
    { passive: true },
  );

  const setup = () => {
    const motion = !reduced.matches;
    if (motion && !looping()) {
      removeClones();
      if (fits()) {
        if (toggle) toggle.hidden = true;
        return;
      }
      addClones();
    }
    if (!motion && looping()) {
      stop();
      const loop = period();
      removeClones();
      if (loop && track.scrollLeft >= loop) track.scrollLeft -= loop;
    }
    if (toggle) toggle.hidden = !looping();
    if (looping()) start();
  };

  track.addEventListener('pointerenter', (e) => {
    if (e.pointerType === 'mouse') hover = true;
  });
  track.addEventListener('pointerleave', (e) => {
    if (e.pointerType === 'mouse') hover = false;
  });
  const touched = () => (touchUntil = performance.now() + RESUME_AFTER_TOUCH);
  track.addEventListener('touchstart', () => (touchUntil = Infinity), { passive: true });
  track.addEventListener('touchend', touched, { passive: true });
  track.addEventListener('touchcancel', touched, { passive: true });
  track.addEventListener('wheel', touched, { passive: true });
  track.addEventListener('focusin', () => (focus = true));
  track.addEventListener('focusout', (e) => {
    if (!track.contains(e.relatedTarget as Node | null)) focus = false;
  });
  toggle?.addEventListener('click', () => {
    stopped = !stopped;
    toggle.setAttribute('aria-pressed', String(stopped));
    toggle.querySelector('.sr-only')!.textContent = stopped
      ? 'Play moving templates'
      : 'Pause moving templates';
  });
  new IntersectionObserver(([entry]) => (visible = !!entry?.isIntersecting)).observe(track);
  reduced.addEventListener('change', setup);
  let width = track.clientWidth;
  new ResizeObserver(() => {
    if (Math.abs(track.clientWidth - width) < 1) return;
    width = track.clientWidth;
    if (looping() && !reduced.matches) {
      // Re-measure from a clean row: the viewport may now fit every card.
      stop();
      removeClones();
      track.scrollLeft = 0;
    }
    setup();
  }).observe(track);
  setup();
}

for (const track of document.querySelectorAll<HTMLElement>('[data-marquee]')) marquee(track);
