// Which of the Climbs list's onboarding cues may show right now. The list shows
// one prompt at a time: the gym's "New here?" shelf first (epic #8915), then the
// first-connect card, then the one-shot board reveal tip.

export type ClimbsListCuesInput = {
  /** The first-connect card is due from its own store (`useFirstConnectCardExpected`). */
  connectCardDue: boolean;
  /** The gym's "New here?" shelf is on the list (`shouldShowClimbsGymPicks`). */
  gymPicksShowing: boolean;
  /** The reveal tip was armed by the onboarding hand-off and not closed. */
  revealTipArmed: boolean;
  hasBoard: boolean;
  /** The "Connected to {{board}}" dialog is about to show or is up. */
  connectConfirmationShowing: boolean;
};

export type ClimbsListCues = {
  /** The first-connect card has the slot. Held back while the shelf shows. */
  connectCardVisible: boolean;
  showRevealTip: boolean;
};

export function resolveClimbsListCues({
  connectCardDue,
  gymPicksShowing,
  revealTipArmed,
  hasBoard,
  connectConfirmationShowing,
}: ClimbsListCuesInput): ClimbsListCues {
  const connectCardVisible = connectCardDue && !gymPicksShowing;
  const showRevealTip =
    revealTipArmed && hasBoard && !gymPicksShowing && !connectCardVisible && !connectConfirmationShowing;
  return { connectCardVisible, showRevealTip };
}
