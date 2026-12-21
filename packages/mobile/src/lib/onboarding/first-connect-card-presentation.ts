// How the first-connect card on Climbs reads (#5654, epic #8915). Pure, so every
// viewer-by-board case is a row in the tests. This only picks the card's words
// and buttons; the connect itself is unchanged.

/**
 * - `connect`: today's card, with Connect and "This wall has no lights".
 * - `instruction`: on a gym board, for a signed-in climber. Put on board starts
 *   the connect itself there, so the card only says how, with no buttons but ✕.
 *   A gym's wall has lights its staff vouch for, so "no lights" is left out.
 *
 * Signed-out climbers keep `connect`: their Put on board does not connect
 * (`connectsOnCommit` in play-drawer/wall-state.ts), so the button is their way in.
 */
export type FirstConnectCardPresentation = 'connect' | 'instruction';

export function firstConnectCardPresentation({
  isAuthenticated,
  gymUuid,
}: {
  isAuthenticated: boolean;
  /** The bound board's gym, or null for a board that belongs to no gym. */
  gymUuid: string | null | undefined;
}): FirstConnectCardPresentation {
  return isAuthenticated && gymUuid != null ? 'instruction' : 'connect';
}
