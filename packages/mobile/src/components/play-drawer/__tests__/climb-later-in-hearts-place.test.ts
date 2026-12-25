import { describe, expect, it } from 'vitest';
import { DEFAULT_PLAYER_BUTTONS, type PlayerButtonsLayout } from '../../../lib/player-buttons';
import { resolveActionBarLayout, type ActionBarLayout, type ActionBarLayoutInput } from '../action-bar-layout';
import { buildPlayDrawerMenuRows, type PlayDrawerMenuItem } from '../play-drawer-menu-rows';

// Climb later has the heart's place on the player's bar (#6002). Each bar here is
// held against the one it replaces: the same bar with the heart.

const PHONE: ActionBarLayoutInput = {
  supportsMirroring: false,
  isAnonymous: false,
  commitButton: null,
  workoutOutcome: false,
  showLightbulb: true,
  hasWall: true,
  hasShare: true,
  angleAvailable: true,
  buttons: DEFAULT_PLAYER_BUTTONS,
  previousNext: false,
  climbLaterOffered: true,
};
const WITH_HEART: PlayerButtonsLayout = {
  order: DEFAULT_PLAYER_BUTTONS.order,
  visible: { ...DEFAULT_PLAYER_BUTTONS.visible, climbLater: false, favorite: true },
};
const BARS: [string, Partial<ActionBarLayoutInput>][] = [
  ['a board that mirrors', { supportsMirroring: true }],
  ['a board with an angle to change', {}],
  ['a board with neither', { angleAvailable: false }],
  ['a draft', { hasShare: false }],
  ['Previous and next', { previousNext: true }],
  ['the bulb', { boardControl: 'lightbulb' }],
  ['the bulb on a preview', { boardControl: 'lightbulb', commitButton: 'putOnWall' }],
  ['Put on the wall', { commitButton: 'putOnWall' }],
  ['Switch to {board}', { boardSwitch: true }],
  ['the busy-wall question', { commitButton: 'confirm' }],
  ['a timed block', { workoutOutcome: true }],
  ['a wall without lights', { hasWall: false }],
  ['no Bluetooth', { showLightbulb: false, hasWall: false }],
  ['a MiniPlayer that has the first row', { miniPlayerMirrors: true }],
  ['a MiniPlayer, on a preview', { miniPlayerMirrors: true, commitButton: 'putOnWall' }],
  ['a MiniPlayer with the bulb', { miniPlayerMirrors: true, boardControl: 'lightbulb' }],
];

/** The bar with the bookmark and the heart changed round. */
function changedRound({ secondaryRow, hidden, ...layout }: ActionBarLayout): ActionBarLayout {
  const swap = <Item extends string | null>(item: Item) => {
    if (item === 'climbLater') {
      return 'favorite';
    }
    return item === 'favorite' ? 'climbLater' : item;
  };
  return {
    ...layout,
    leadingSlot: swap(layout.leadingSlot),
    innerLeadingSlot: swap(layout.innerLeadingSlot),
    innerTrailingSlot: swap(layout.innerTrailingSlot),
    trailingSlot: swap(layout.trailingSlot),
    secondaryRow: typeof secondaryRow === 'string' ? secondaryRow : secondaryRow.map(swap),
    hidden: { ...hidden, climbLater: hidden.favorite, favorite: hidden.climbLater },
  } as ActionBarLayout;
}

describe.each(BARS)("Climb later in the heart's place, with %s", (_name, input) => {
  const bar = (change: Partial<ActionBarLayoutInput> = {}) => resolveActionBarLayout({ ...PHONE, ...input, ...change });

  it('changes the heart for the bookmark and moves nothing else', () => {
    expect(bar()).toEqual(changedRound(bar({ buttons: WITH_HEART })));
  });

  it('gives the heart its place back where there is no list to save to', () => {
    const { hidden, ...drawn } = bar({ climbLaterOffered: false });
    const { hidden: hiddenBefore, ...before } = bar({ buttons: WITH_HEART });
    expect(drawn).toEqual(before);
    expect(hidden).toEqual(hiddenBefore);
  });

  it('never puts it in the wall button’s row, which keeps its width', () => {
    const { secondaryRow, primaryCenter } = bar();
    if (typeof secondaryRow !== 'string' && secondaryRow.includes('wallControl') && !input.boardControl) {
      expect(secondaryRow).toEqual(['wallControl']);
    }
    if (input.miniPlayerMirrors) {
      expect(['wallControlFull', 'none']).toContain(primaryCenter);
      expect(secondaryRow).toEqual([]);
    }
  });
});

describe('the default bar', () => {
  const slots = (change: Partial<ActionBarLayoutInput> = {}) => {
    const layout = resolveActionBarLayout({ ...PHONE, ...change });
    return [layout.leadingSlot, layout.innerLeadingSlot, layout.innerTrailingSlot, layout.trailingSlot];
  };

  it('is Mirror, Angle or Play next, then the bookmark, Log, Share and Queue', () => {
    expect(slots({ supportsMirroring: true })).toEqual(['mirror', 'climbLater', 'share', 'queue']);
    expect(slots()).toEqual(['angle', 'climbLater', 'share', 'queue']);
    expect(slots({ angleAvailable: false })).toEqual(['playNext', 'climbLater', 'share', 'queue']);
  });

  const items = (['climbLater', 'playlist', 'favorite', 'share'] as const).map((id): PlayDrawerMenuItem => ({
    id,
    title: id,
    icon: 'more',
    run: () => {},
  }));
  const menu = (change: Partial<ActionBarLayoutInput>) =>
    buildPlayDrawerMenuRows(items, {
      hidden: resolveActionBarLayout({ ...PHONE, ...change }).hidden,
      isActiveClimb: false,
    }).map(({ id }) => id);

  it('leaves Like to ⋯, and has no second Climb later there', () => {
    expect(menu({})).toEqual(['playlist', 'favorite']);
    expect(menu({ buttons: WITH_HEART })).toEqual(['climbLater', 'playlist']);
  });

  it('has both in ⋯ while Previous and next, or a MiniPlayer, has their place', () => {
    expect(menu({ previousNext: true })).toEqual(['climbLater', 'playlist', 'favorite', 'share']);
    expect(menu({ miniPlayerMirrors: true })).toEqual(['climbLater', 'playlist', 'favorite', 'share']);
  });

  it('is not what a signed-out reader has', () => {
    const anonymous = { ...PHONE, isAnonymous: true };
    expect(resolveActionBarLayout(anonymous)).toEqual(
      resolveActionBarLayout({ ...anonymous, buttons: WITH_HEART, climbLaterOffered: false }),
    );
  });
});

describe("a climber's own bar", () => {
  const own = (visible: Partial<PlayerButtonsLayout['visible']>, climbLaterOffered: boolean) =>
    resolveActionBarLayout({
      ...PHONE,
      buttons: { order: DEFAULT_PLAYER_BUTTONS.order, visible: { ...DEFAULT_PLAYER_BUTTONS.visible, ...visible } },
      climbLaterOffered,
    });

  it('has both when both are on, and only the heart where there is no list', () => {
    const both = { climbLater: true, favorite: true, share: false };
    expect(own(both, true)).toMatchObject({ innerLeadingSlot: 'climbLater', innerTrailingSlot: 'favorite' });
    const withoutList = own(both, false);
    expect(withoutList.hidden).toMatchObject({ climbLater: true, favorite: false });
  });

  it('gets no heart back where both are off', () => {
    const neither = { climbLater: false, favorite: false };
    expect(own(neither, false).hidden).toMatchObject({ climbLater: true, favorite: true });
  });
});
