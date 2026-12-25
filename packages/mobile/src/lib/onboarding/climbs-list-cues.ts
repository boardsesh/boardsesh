// Which of the Climbs list's onboarding cues may show right now. The list shows
// one prompt at a time: the shelves first (Climb later, #6002, and the gym's "New
// here?", epic #8915, which may show together), then the first-connect card, then
// the one-shot board reveal tip.

export type ClimbsListCuesInput = {
  /** The first-connect card is due from its own store (`useFirstConnectCardExpected`). */
  connectCardDue: boolean;
  /** The gym's "New here?" shelf is on the list (`shouldShowClimbsGymPicks`). */
  gymPicksShowing: boolean;
  /** The Climb later shelf is on the list, or may still turn up. */
  climbLaterShowing: boolean;
  /** The reveal tip was armed by the onboarding hand-off and not closed. */
  revealTipArmed: boolean;
  hasBoard: boolean;
  /** The "Connected to {{board}}" dialog is about to show or is up. */
  connectConfirmationShowing: boolean;
};

export type ClimbsListCues = {
  /** The first-connect card has the slot. Held back while either shelf shows. */
  connectCardVisible: boolean;
  showRevealTip: boolean;
};

export function resolveClimbsListCues({
  connectCardDue,
  gymPicksShowing,
  climbLaterShowing,
  revealTipArmed,
  hasBoard,
  connectConfirmationShowing,
}: ClimbsListCuesInput): ClimbsListCues {
  const shelfShowing = gymPicksShowing || climbLaterShowing;
  const connectCardVisible = connectCardDue && !shelfShowing;
  const showRevealTip =
    revealTipArmed && hasBoard && !shelfShowing && !connectCardVisible && !connectConfirmationShowing;
  return { connectCardVisible, showRevealTip };
}
