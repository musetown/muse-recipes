/**
 * The deer above home's Create section blinks now and then. Timing is drawn
 * fresh each time so it never settles into a beat: a pause of a few seconds,
 * sometimes a quick second blink. The lids close fast and open a little
 * slower, as eyes do. Nothing moves when the visitor prefers reduced motion,
 * while the tab is hidden, or while the deer is off screen.
 */
export interface Blink {
  /** Wait before this blink, in ms. */
  wait: number;
  /** A second blink straight after the first. */
  double: boolean;
}

const MIN_WAIT = 2400;
const MAX_WAIT = 7000;
const DOUBLE_CHANCE = 0.18;

/** Most pauses are short, a few are long (squaring skews toward the short end). */
export function nextBlink(random: () => number = Math.random): Blink {
  const skew = random() ** 2;
  return {
    wait: Math.round(MIN_WAIT + skew * (MAX_WAIT - MIN_WAIT)),
    double: random() < DOUBLE_CHANCE,
  };
}

/** One blink: close in about 80 ms, rest shut for a moment, open in about 150 ms. */
const LID: Keyframe[] = [
  { transform: 'scaleY(1)', easing: 'cubic-bezier(0.4, 0, 1, 1)' },
  { transform: 'scaleY(0.1)', offset: 0.32, easing: 'linear' },
  { transform: 'scaleY(0.1)', offset: 0.44, easing: 'cubic-bezier(0, 0, 0.3, 1)' },
  { transform: 'scaleY(1)' },
];
const BLINK_MS = 250;
const DOUBLE_GAP_MS = 130;

export function blink(deer: Element) {
  const eyes = [...deer.querySelectorAll<SVGElement>('.deer-eye')];
  if (!eyes.length || typeof eyes[0]!.animate !== 'function') return;
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  let visible = true;
  let timer = 0;

  const close = (delay = 0) => {
    // Each blink is a touch faster or slower than the last.
    const duration = BLINK_MS * (0.9 + Math.random() * 0.25);
    for (const eye of eyes) eye.animate(LID, { duration, delay });
    return delay + duration;
  };
  const schedule = () => {
    clearTimeout(timer);
    if (reduced.matches) return;
    const next = nextBlink();
    timer = window.setTimeout(() => {
      if (visible && !document.hidden) {
        const end = close();
        if (next.double) close(end + DOUBLE_GAP_MS);
      }
      schedule();
    }, next.wait);
  };

  new IntersectionObserver(([entry]) => (visible = !!entry?.isIntersecting)).observe(deer);
  reduced.addEventListener('change', schedule);
  schedule();
}

if (typeof document !== 'undefined') {
  const deer = document.querySelector('[data-blink]');
  if (deer) blink(deer);
}
