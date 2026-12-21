import { spacing } from '../../theme/tokens';

// A division's podium (`CompPodium`, epic #8916 slice 7), on the Comp screen
// and the wall display: its spacing, and the room each place keeps for its
// words.

/** Padding at the podium's sides. */
export const PODIUM_PADDING = spacing[4];
/** Between the three places. */
export const PODIUM_GAP = spacing[2];
/** Inside each place. */
export const PODIUM_PLACE_PADDING = spacing[2];
const PODIUM_PLACES = 3;

/**
 * How far each place rises above third: the podium's steps. Padding, not a
 * fixed height, so a place whose words wrap grows instead of spilling out.
 */
export const PODIUM_RISE = { first: 28, second: 12, third: 0 } as const;

/** The room a podium `podiumWidth` wide leaves each place's words: the place, the name and "Reached V6". */
export function podiumPlaceTextWidth(podiumWidth: number): number {
  const place = (podiumWidth - 2 * PODIUM_PADDING - (PODIUM_PLACES - 1) * PODIUM_GAP) / PODIUM_PLACES;
  return Math.floor(place - 2 * PODIUM_PLACE_PADDING);
}
