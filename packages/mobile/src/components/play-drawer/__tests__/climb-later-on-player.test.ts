import { describe, expect, it } from 'vitest';
import { DEFAULT_PLAYER_BUTTONS, PLAYER_BUTTON_IDS, type PlayerButtonsLayout } from '../../../lib/player-buttons';
import { buildPlayDrawerActionsContext } from '../../../lib/play-drawer-actions-analytics';
import { resolveActionBarLayout, type ActionBarLayoutInput } from '../action-bar-layout';
import { NO_CLIMB_LATER, resolveClimbLaterOffer, type ClimbLaterOffer } from '../climb-later-on-player';
import { secondaryRowCanFold } from '../play-drawer-layout';
import type { WallControlState } from '../wall-control';

const UNCONNECTED = {
  isReady: true,
  isBoardConnected: false,
  isConnecting: false,
  wallState: 'connect' as WallControlState,
  hasBoard: true,
  hasBluetooth: true,
  boardHasLights: true,
};
const placeFor = (input: Partial<typeof UNCONNECTED>) => resolveClimbLaterOffer({ ...UNCONNECTED, ...input }).place;

const EVERY_STATE: Record<Exclude<WallControlState, null>, ClimbLaterOffer['place']> = {
  connect: 'besideWall',
  put_on_wall: 'besideWall',
  switch_board: 'besideWall',
  move_to_board: 'besideWall',
  on_wall_unlinked: null,
  lit: null,
  dark: null,
  crew: null,
  take_wall: null,
  release_wall: null,
  comp: null,
};
const STATES = Object.entries(EVERY_STATE) as [WallControlState, ClimbLaterOffer['place']][];

describe('resolveClimbLaterOffer', () => {
  it.each(STATES)('with no board connected and the wall button at %s: %s', (wallState, place) => {
    expect(placeFor({ wallState })).toBe(place);
  });

  it.each(STATES)('has no place with a board connected, at %s', (wallState) => {
    expect(placeFor({ wallState, isBoardConnected: true })).toBeNull();
  });

  it.each(STATES)('has no bookmark while a connect is on its way, at %s', (wallState) => {
    expect(placeFor({ wallState, isConnecting: true })).toBeNull();
  });

  it.each(STATES)('leaves a spray wall and a board without lights to ⋯, at %s', (wallState) => {
    expect(placeFor({ wallState, boardHasLights: false })).toBeNull();
    expect(resolveClimbLaterOffer({ ...UNCONNECTED, wallState, boardHasLights: false }).isReady).toBe(true);
  });

  it('has a row of its own where the wall button has nothing to say: no board picked, or no Bluetooth', () => {
    expect(placeFor({ wallState: null, hasBoard: false })).toBe('alone');
    expect(placeFor({ wallState: null, hasBluetooth: false })).toBe('alone');
    expect(placeFor({ wallState: null, hasBoard: false, boardHasLights: false })).toBeNull();
    // No wall button there, so nothing a connect could turn into Disconnect.
    expect(placeFor({ wallState: null, hasBluetooth: false, isConnecting: true })).toBe('alone');
    // The button is only waiting for its board here, and a row that came and went would move the board.
    expect(placeFor({ wallState: null })).toBeNull();
  });

  it('offers nothing at all signed out, while the list loads, and on a server without it', () => {
    expect(resolveClimbLaterOffer({ ...UNCONNECTED, isReady: false })).toEqual(NO_CLIMB_LATER);
  });
});

const BESIDE: ClimbLaterOffer = { isReady: true, place: 'besideWall' };
const ALONE: ClimbLaterOffer = { isReady: true, place: 'alone' };
const MENU_ONLY: ClimbLaterOffer = { isReady: true, place: null };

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
/** An iPad's player, and the open Duo's: the bar has the icon row, so the wall button moves up. */
const BESIDE_MINI_PLAYER: ActionBarLayoutInput = { ...PHONE, miniPlayerMirrors: true };
const BULB = { boardControl: 'lightbulb' as const };

const withClimbLater: PlayerButtonsLayout = {
  order: ['climbLater', ...PLAYER_BUTTON_IDS.filter((id) => id !== 'climbLater')],
  visible: { ...DEFAULT_PLAYER_BUTTONS.visible, climbLater: true },
};
const layoutOf = (base: ActionBarLayoutInput, input: Partial<ActionBarLayoutInput>) => {
  const { secondaryRow, primaryCenter, climbLaterBesideWall, hidden } = resolveActionBarLayout({ ...base, ...input });
  return { secondaryRow, primaryCenter, climbLaterBesideWall, inMenu: hidden.climbLater };
};

describe('the bookmark on a phone', () => {
  it('goes after the wall button, and ⋯ drops its row', () => {
    expect(layoutOf(PHONE, { climbLater: BESIDE })).toMatchObject({
      secondaryRow: ['wallControl', 'climbLaterBeside'],
      inMenu: false,
    });
  });

  it('goes last in the bulb row', () => {
    const { secondaryRow, inMenu } = layoutOf(PHONE, { ...BULB, climbLater: BESIDE });
    expect(secondaryRow).toEqual([...(layoutOf(PHONE, BULB).secondaryRow as string[]), 'climbLaterBeside']);
    expect(inMenu).toBe(false);
  });

  it('goes after Switch to {board}, wall or no wall here', () => {
    const climbLater = BESIDE;
    for (const input of [{}, BULB, { hasWall: false }, { hasWall: false, showLightbulb: false }]) {
      expect(layoutOf(PHONE, { ...input, boardSwitch: true, climbLater }).secondaryRow).toEqual([
        'wallControl',
        'climbLaterBeside',
      ]);
    }
  });

  it('waits in ⋯ while the busy-wall question or Fell / Sent has the row', () => {
    for (const input of [{ commitButton: 'confirm' as const }, { workoutOutcome: true }]) {
      for (const board of [{}, BULB]) {
        const { secondaryRow, inMenu } = layoutOf(PHONE, { ...input, ...board, climbLater: BESIDE });
        expect(typeof secondaryRow).toBe('string');
        expect(inMenu).toBe(true);
      }
    }
  });

  it('changes nothing else on the bar', () => {
    const { hidden, secondaryRow, ...rest } = resolveActionBarLayout({ ...PHONE, climbLater: BESIDE });
    const before = resolveActionBarLayout(PHONE);
    expect({ ...before, ...rest }).toEqual(before);
    expect(hidden).toEqual({ ...before.hidden, climbLater: false });
    expect(secondaryRow.slice(0, 1)).toEqual(before.secondaryRow);
  });
});

describe('the bookmark beside a MiniPlayer', () => {
  it('goes after the wall button in the first row, and no second row opens', () => {
    expect(layoutOf(BESIDE_MINI_PLAYER, { climbLater: BESIDE })).toEqual({
      primaryCenter: 'wallControlFull',
      climbLaterBesideWall: true,
      secondaryRow: [],
      inMenu: false,
    });
  });

  it('goes after Put on the wall and Switch to {board} with the bulb chosen', () => {
    for (const input of [{ commitButton: 'putOnWall' as const }, { boardSwitch: true }]) {
      expect(layoutOf(BESIDE_MINI_PLAYER, { ...BULB, ...input, climbLater: BESIDE })).toMatchObject({
        secondaryRow: ['wallControl', 'climbLaterBeside'],
        inMenu: false,
      });
    }
  });

  it('waits in ⋯ under the busy-wall question, beside Fell / Sent, and where the bar has the bulb', () => {
    for (const input of [{ commitButton: 'confirm' as const }, { workoutOutcome: true }, BULB]) {
      expect(layoutOf(BESIDE_MINI_PLAYER, { ...input, climbLater: BESIDE })).toMatchObject({
        climbLaterBesideWall: false,
        inMenu: true,
      });
    }
  });
});

describe('the wide button', () => {
  it('opens the row that has no wall button, on a phone and beside a MiniPlayer', () => {
    for (const base of [PHONE, BESIDE_MINI_PLAYER]) {
      const noWall = { showLightbulb: false, hasWall: false };
      expect(layoutOf(base, noWall).secondaryRow).toEqual([]);
      expect(layoutOf(base, { ...noWall, climbLater: ALONE })).toMatchObject({
        secondaryRow: ['climbLaterWide'],
        inMenu: false,
      });
    }
  });

  it('takes the empty row beside a MiniPlayer while no board is picked, and only then', () => {
    expect(layoutOf(BESIDE_MINI_PLAYER, {})).toMatchObject({ primaryCenter: 'wallControlFull', secondaryRow: [] });
    expect(layoutOf(BESIDE_MINI_PLAYER, { climbLater: ALONE })).toEqual({
      primaryCenter: 'none',
      climbLaterBesideWall: false,
      secondaryRow: ['climbLaterWide'],
      inMenu: false,
    });
  });

  it('stays on screen where plain buttons may fold under the board', () => {
    expect(secondaryRowCanFold(['climbLaterWide'])).toBe(false);
    expect(secondaryRowCanFold(['angle', 'spacer', 'climbLaterBeside'])).toBe(true);
  });
});

describe("the climber's own button", () => {
  it('is off by default, and with no place on the bar the row is in ⋯', () => {
    expect(layoutOf(PHONE, { climbLater: MENU_ONLY })).toMatchObject({ secondaryRow: ['wallControl'], inMenu: true });
  });

  it('takes the place of the bookmark and the wide button once it is on the bar', () => {
    for (const climbLater of [BESIDE, ALONE, MENU_ONLY]) {
      const resolved = resolveActionBarLayout({ ...PHONE, buttons: withClimbLater, climbLater });
      expect(resolved.leadingSlot).toBe('climbLater');
      expect(resolved.secondaryRow).toEqual(['wallControl']);
      expect(resolved.hidden.climbLater).toBe(false);
    }
  });

  it('leaves its place to the next button until the list is ready', () => {
    const { leadingSlot, hidden } = resolveActionBarLayout({ ...PHONE, buttons: withClimbLater });
    expect(leadingSlot).toBe('angle');
    // ⋯ decides for itself that it has nothing to offer yet.
    expect(hidden.climbLater).toBe(true);
  });

  it('is never drawn for a signed-out reader', () => {
    const anonymous = { ...PHONE, isAnonymous: true, buttons: withClimbLater };
    expect(resolveActionBarLayout({ ...anonymous, climbLater: BESIDE })).toEqual(resolveActionBarLayout(anonymous));
  });
});

describe('what the player says it drew', () => {
  const analytics = (base: ActionBarLayoutInput) =>
    JSON.stringify(
      buildPlayDrawerActionsContext({
        layout: resolveActionBarLayout({ ...base, climbLater: BESIDE }),
        boardControl: 'wallButton',
        hasShare: true,
        wallControlVisible: true,
        primaryVisible: true,
        secondaryVisible: true,
      }),
    );
  it('counts the bookmark in both layouts', () => {
    expect(analytics(PHONE)).toContain('climbLaterBeside');
    expect(analytics(BESIDE_MINI_PLAYER)).toContain('climbLaterBeside');
  });
});
