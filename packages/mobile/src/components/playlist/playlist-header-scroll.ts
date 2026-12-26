/** How far the list scrolls while the bar with its name fades in. */
const NAME_FADE = 24;
/**
 * How much earlier than that the header's buttons go compact. They are React's
 * and the fade is not: the new buttons have to be drawn and measured before the
 * name shows, or it stands where the wide ones left room for it and then jumps.
 */
const COMPACT_BUTTONS_LEAD = 48;

/** The scroll offset at which the hero has gone under the header bar. */
function heroGoneAt(heroHeight: number, barHeight: number): number {
  'worklet';
  return Math.max(1, heroHeight - barHeight);
}

/** How visible the bar with the list's name is: from 0 to 1 as the hero's end goes under it. */
export function headerNameOpacity(scrollY: number, heroHeight: number, barHeight: number): number {
  'worklet';
  if (heroHeight <= 0) {
    return 0;
  }
  const fadeStart = heroGoneAt(heroHeight, barHeight) - NAME_FADE;
  return Math.min(1, Math.max(0, (scrollY - fadeStart) / NAME_FADE));
}

/**
 * How far the list has scrolled, in steps: 0 the hero is in view; 1 the bar with
 * the name is about to take over, so the header's buttons (e.g. Save) are in
 * their compact icon form; 2 the filter bar under the hero has gone under the
 * header too, so the glass header shows ≡. `filterBarBottom` is 0 without one.
 */
export function headerScrollStage(
  scrollY: number,
  heroHeight: number,
  filterBarBottom: number,
  barHeight: number,
): 0 | 1 | 2 {
  'worklet';
  if (heroHeight <= 0 || scrollY < Math.max(1, heroGoneAt(heroHeight, barHeight) - NAME_FADE - COMPACT_BUTTONS_LEAD)) {
    return 0;
  }
  return filterBarBottom > 0 && scrollY >= filterBarBottom - barHeight ? 2 : 1;
}
