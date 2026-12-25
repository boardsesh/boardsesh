import { describe, expect, it } from 'vitest';
import { DEFAULT_MINI_PLAYER_BUTTONS, type MiniPlayerButtonId } from '../../../lib/mini-player-buttons';
import { isMiniPlayerButtonAvailable } from '../mini-player-button-availability';
import { resolveMiniPlayerControls } from '../mini-player-controls';

// Climb later has the heart's place on the MiniPlayer too (#6002): on an iPad and
// the open Duo the bar is the player's first row, so the bookmark has to be there.

const IPHONE_SLOTS = 3;
const WIDE_SLOTS = 12;

const available =
  ({ signedIn = true, climbLaterOffered = true }) =>
  (buttonId: MiniPlayerButtonId) =>
    isMiniPlayerButtonAvailable(buttonId, {
      inTimedBlock: false,
      mirror: true,
      signedIn,
      climbLaterOffered,
      isDraft: false,
      angleAdjustable: true,
      playerRouteUp: true,
      tablet: true,
    });
const bar = (
  isAvailable: (buttonId: MiniPlayerButtonId) => boolean,
  slotCount = WIDE_SLOTS,
  layout = DEFAULT_MINI_PLAYER_BUTTONS,
) =>
  resolveMiniPlayerControls({
    slotCount,
    layout,
    isAvailable,
    singleSlotShowsBulb: true,
    bulbAvailable: true,
    workoutOutcome: false,
    wideLayout: slotCount === WIDE_SLOTS,
    moreAvailable: true,
    paneMode: slotCount === WIDE_SLOTS ? 'mirror' : 'none',
  }).leading;

describe("Climb later in the heart's place on the MiniPlayer", () => {
  it('stands in for the player’s first row on an iPad and the open Duo, with Like in ⋯', () => {
    const member = available({});
    expect(bar(member)).toEqual(['previous', 'next', 'mirror', 'climbLater']);
    // ⋯ has every button that could be here and is not (`miniPlayerMenuHiddenButtons`).
    expect(member('favorite')).toBe(true);
  });

  it('gives the heart its place back on a server without the list', () => {
    const olderServer = available({ climbLaterOffered: false });
    expect(bar(olderServer)).toEqual(['previous', 'next', 'mirror', 'favorite']);
  });

  it('leaves the signed-out bar as it was, with neither', () => {
    expect(bar(available({ signedIn: false, climbLaterOffered: false }))).toEqual(['previous', 'next', 'mirror']);
  });

  it("keeps Next in an iPhone's one extra slot, with a list and without", () => {
    expect(bar(available({}), IPHONE_SLOTS)).toEqual(['next']);
    expect(bar(available({ climbLaterOffered: false }), IPHONE_SLOTS)).toEqual(['next']);
  });

  it('leaves a bar that shows the heart alone', () => {
    const own = {
      order: DEFAULT_MINI_PLAYER_BUTTONS.order,
      visible: { ...DEFAULT_MINI_PLAYER_BUTTONS.visible, climbLater: false, favorite: true },
    };
    for (const climbLaterOffered of [true, false]) {
      expect(bar(available({ climbLaterOffered }), WIDE_SLOTS, own)).toEqual([
        'previous',
        'next',
        'mirror',
        'favorite',
      ]);
    }
  });
});
