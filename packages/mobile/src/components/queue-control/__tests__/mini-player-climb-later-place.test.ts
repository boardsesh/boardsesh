import { describe, expect, it } from 'vitest';
import { DEFAULT_MINI_PLAYER_BUTTONS, type MiniPlayerButtonId } from '../../../lib/mini-player-buttons';
import { isMiniPlayerButtonAvailable } from '../mini-player-button-availability';
import { resolveMiniPlayerControls } from '../mini-player-controls';

// Climb later has the heart's place on the MiniPlayer too (#6002): on an iPad and
// the open Duo the bar is the player's first row, so the bookmark has to be there.

const IPHONE_SLOTS = 3;
const WIDE_SLOTS = 12;

const available = (signedIn: boolean) => (buttonId: MiniPlayerButtonId) =>
  isMiniPlayerButtonAvailable(buttonId, {
    inTimedBlock: false,
    mirror: true,
    signedIn,
    isDraft: false,
    angleAdjustable: true,
    playerRouteUp: true,
    tablet: true,
  });
const bar = (isAvailable: (buttonId: MiniPlayerButtonId) => boolean, slotCount = WIDE_SLOTS) =>
  resolveMiniPlayerControls({
    slotCount,
    layout: DEFAULT_MINI_PLAYER_BUTTONS,
    isAvailable,
    singleSlotShowsBulb: true,
    bulbAvailable: true,
    workoutOutcome: false,
    wideLayout: slotCount === WIDE_SLOTS,
    moreAvailable: true,
    paneMode: slotCount === WIDE_SLOTS ? 'mirror' : 'none',
  }).leading;

describe("Climb later in the heart's place on the MiniPlayer", () => {
  it('stands in for the player’s first row on an iPad and the open Duo', () => {
    expect(bar(available(true))).toEqual(['previous', 'next', 'mirror', 'climbLater']);
  });

  it('leaves the signed-out bar as it was, without it', () => {
    expect(bar(available(false))).toEqual(['previous', 'next', 'mirror']);
  });

  it("keeps Next in an iPhone's one extra slot", () => {
    expect(bar(available(true), IPHONE_SLOTS)).toEqual(['next']);
  });
});
