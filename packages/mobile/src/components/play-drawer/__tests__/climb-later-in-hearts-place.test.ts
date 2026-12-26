import { describe, expect, it } from 'vitest';
import { DEFAULT_PLAYER_BUTTONS, type PlayerButtonsLayout } from '../../../lib/player-buttons';
import { resolveActionBarLayout, type ActionBarLayoutInput } from '../action-bar-layout';
import { buildPlayDrawerMenuRows, type PlayDrawerMenuItem } from '../play-drawer-menu-rows';

// Climb later has the heart's place on the player's bar (#6002), in every state of
// the wall button, whose row it is never in.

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
};
const layoutFor = (change: Partial<ActionBarLayoutInput>) => resolveActionBarLayout({ ...PHONE, ...change });
/** The first row without Log: the two places before it and the two after. */
const slots = (change: Partial<ActionBarLayoutInput> = {}) => {
  const layout = layoutFor(change);
  return [layout.leadingSlot, layout.innerLeadingSlot, layout.innerTrailingSlot, layout.trailingSlot];
};

describe('the default bar', () => {
  it.each<[string, Partial<ActionBarLayoutInput>, ReturnType<typeof slots>]>([
    ['a board that mirrors', { supportsMirroring: true }, ['mirror', 'climbLater', 'share', 'queue']],
    ['a board with an angle to change', {}, ['angle', 'climbLater', 'share', 'queue']],
    ['a board with neither', { angleAvailable: false }, ['playNext', 'climbLater', 'share', 'queue']],
    ['Put on the wall', { commitButton: 'putOnWall' }, ['angle', 'climbLater', 'share', 'queue']],
    ['Switch to {board}', { boardSwitch: true }, ['angle', 'climbLater', 'share', 'queue']],
    ['the busy-wall question', { commitButton: 'confirm' }, ['angle', 'climbLater', 'share', 'queue']],
    ['a wall without lights', { hasWall: false }, ['angle', 'climbLater', 'share', 'queue']],
    ['no Bluetooth', { showLightbulb: false, hasWall: false }, ['angle', 'climbLater', 'share', 'queue']],
    ['the bulb', { boardControl: 'lightbulb' }, ['angle', 'climbLater', 'share', 'lightbulb']],
  ])('has the bookmark beside Log with %s', (_name, change, expected) => {
    expect(slots(change)).toEqual(expected);
    expect(layoutFor(change).hidden.climbLater).toBe(false);
  });

  it.each<[string, Partial<ActionBarLayoutInput>]>([
    ['connected or not', {}],
    ['a preview', { commitButton: 'putOnWall' }],
    ['a board switch', { boardSwitch: true }],
  ])('leaves the wall button its row alone: %s', (_name, change) => {
    expect(layoutFor(change).secondaryRow).toEqual(['wallControl']);
    expect(layoutFor({ ...change, miniPlayerMirrors: true })).toMatchObject({
      primaryCenter: 'wallControlFull',
      secondaryRow: [],
    });
  });

  it('is not what a signed-out reader has', () => {
    const { hidden, ...signedOut } = layoutFor({ isAnonymous: true });
    expect(JSON.stringify(signedOut)).not.toContain('climbLater');
    expect(hidden.climbLater).toBe(false);
  });
});

describe('⋯', () => {
  const items = (['climbLater', 'playlist', 'favorite', 'share'] as const).map((id): PlayDrawerMenuItem => ({
    id,
    title: id,
    icon: 'more',
    run: () => {},
  }));
  const menu = (change: Partial<ActionBarLayoutInput>) =>
    buildPlayDrawerMenuRows(items, { hidden: layoutFor(change).hidden, isActiveClimb: false }).map(({ id }) => id);
  const switchedOff: PlayerButtonsLayout = {
    order: DEFAULT_PLAYER_BUTTONS.order,
    visible: { ...DEFAULT_PLAYER_BUTTONS.visible, climbLater: false },
  };

  it('has Climb later only while the bar has not, and never a Like', () => {
    expect(menu({})).toEqual(['playlist']);
    expect(menu({ buttons: switchedOff })).toEqual(['climbLater', 'playlist']);
    expect(menu({ previousNext: true })).toEqual(['climbLater', 'playlist', 'share']);
    expect(menu({ workoutOutcome: true })).toEqual(['climbLater', 'playlist', 'share']);
    expect(menu({ miniPlayerMirrors: true })).toEqual(['climbLater', 'playlist', 'share']);
  });
});
