import { describe, expect, it } from 'vitest';
import { resolveClimbsListCues } from '../climbs-list-cues';

const quiet = {
  connectCardDue: false,
  gymPicksShowing: false,
  revealTipArmed: false,
  hasBoard: true,
  connectConfirmationShowing: false,
};

describe('resolveClimbsListCues', () => {
  it('holds back the first-connect card and the reveal tip while the gym shelf shows', () => {
    expect(
      resolveClimbsListCues({ ...quiet, gymPicksShowing: true, connectCardDue: true, revealTipArmed: true }),
    ).toEqual({ connectCardVisible: false, showRevealTip: false });
  });

  it('brings the first-connect card back once the shelf is hidden, with the reveal tip still behind it', () => {
    expect(resolveClimbsListCues({ ...quiet, connectCardDue: true, revealTipArmed: true })).toEqual({
      connectCardVisible: true,
      showRevealTip: false,
    });
  });

  it('shows the reveal tip once neither the shelf nor the card is up', () => {
    expect(resolveClimbsListCues({ ...quiet, revealTipArmed: true })).toEqual({
      connectCardVisible: false,
      showRevealTip: true,
    });
  });

  it('keeps the reveal tip off with no board, or under the connected dialog', () => {
    expect(resolveClimbsListCues({ ...quiet, revealTipArmed: true, hasBoard: false }).showRevealTip).toBe(false);
    expect(
      resolveClimbsListCues({ ...quiet, revealTipArmed: true, connectConfirmationShowing: true }).showRevealTip,
    ).toBe(false);
  });
});
