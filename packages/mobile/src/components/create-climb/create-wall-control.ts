// The creator's Put on board button: the player's wall button
// (`WallControlButton`), fed from the authoring transport
// (`useAuthoringWallControl`). One pure mapping onto the player's own rule
// (`resolveWallControl`), so the two buttons say the same words for the same
// situation and the view only draws the model.
//
//   no wall in reach      [💡       Set active        ]  tap makes it the current climb
//   lights, no link       [💡      Put on board       ]  tap connects, lights it, puts it up
//   linked, painting      [💡      Put on board       ]  tap puts it on the wall
//   linked, on the wall   [💡    Disconnect board     ]  tap disconnects, hold for board controls
//   linked, driving       [💡 You are driving the wall]  tap stops driving, keeps the link
//   spray wall, not held  [💡      Take the wall      ]  as the old bulb
//   spray wall, held      [💡     Release the wall    ]  once its climb is up
//
// "On the wall" is the editor's hand-off (`handedOff`): Put on board gave the
// climb to the queue, which now lights the whole route. Any edit takes the wall
// back for the live paint preview, and the label returns to Put on board.

import { resolveWallControl, type WallControlAction, type WallControlModel } from '../play-drawer/wall-control';
import type { PlayDrawerLightbulbPressAction } from '../play-drawer/lightbulb-control';

export type CreateWallControlInput = {
  /**
   * A wall with lights is in reach: Bluetooth is there and this board offers
   * the bulb (`offersBoardLightbulb`, a spray wall only with LEDs configured).
   * Without it the button only makes the climb the current one (Set active).
   */
  lights: boolean;
  /** A layered (Quantum) controller: a linked tap opens its own controls. */
  explicitSlots: boolean;
  /** This phone holds the wall (`useAuthoringWallControl().connected`). */
  connected: boolean;
  /** A connect in flight: a spinner, "Scanning", and taps wait. */
  pending: boolean;
  /**
   * A Put on board waiting for the climb's first save: a spinner and "Lighting
   * the board", never the connect's "Scanning".
   */
  puttingUp: boolean;
  /** What the old bulb's tap did (`useAuthoringWallControl().pressAction`). */
  pressAction: PlayDrawerLightbulbPressAction;
  /** Put on board handed the climb to the queue, and no edit has taken it back. */
  onWall: boolean;
  /** The editor holds a climb to put up (at least one hold). */
  hasClimb: boolean;
  /** This phone drives the wall (`useBulbDriveTap().driving`): a tap stops it. */
  driving: boolean;
};

/** The one rule for the creator's wall button. */
export function resolveCreateWallControl(input: CreateWallControlInput): WallControlModel {
  const { lights, explicitSlots, connected, onWall, hasClimb } = input;
  const driving = input.driving && lights && connected && !explicitSlots;
  // A layered controller's tap is always Put on board: its sheet lights and
  // clears. On an empty board there is nothing to put up, so a link offers its
  // own action instead (Disconnect board, Release the wall).
  const putsUp = !lights || (connected && (explicitSlots || (!onWall && !driving && hasClimb)));
  // Linked to a wall the editor can't draw on (another spray wall or Woods
  // size): not this editor's link, so the tap is a connect, which says why
  // it can't (`wallSizeMismatch`) instead of the button vanishing.
  const linkAction = !connected && input.pressAction === 'disconnect' ? ('connect' as const) : input.pressAction;
  const pressAction: PlayDrawerLightbulbPressAction = !lights
    ? 'connect'
    : explicitSlots
      ? connected
        ? 'openControls'
        : 'connect'
      : linkAction;
  const virtualWallHeld = pressAction === 'releaseWall';
  const model = resolveWallControl({
    commitButton: putsUp ? 'putOnWall' : null,
    pressAction,
    holderIsAuthoritative: false,
    localConnected: lights && connected && !virtualWallHeld,
    pending: input.pending,
    // The editor's climb is the one the link lights: the live preview while
    // painting, the queue's copy once it is on the wall.
    displayedLit: true,
    offWall: false,
    wallHeldLocally: virtualWallHeld,
    holderIsSelfAccount: false,
    selfFace: null,
    crewFace: null,
    confirmArmed: false,
    commitLabel: lights ? 'putOnWall' : 'setActive',
    otherClimbLit: false,
    writing: input.puttingUp,
    navigationCommits: false,
    driveMode: driving ? 'live' : 'off',
  });
  // No swipe to drive and no keep-lighting here: the editor's own preview owns
  // the wall while painting. A layered controller has no hold: its tap already
  // opens the sheet aimed at the editor's saved route, and a hold's sheet,
  // aimed at no climb, would light the queue's climb instead.
  const editorModel: WallControlModel = {
    ...model,
    swipeAction: null,
    tapDrive: null,
    tapKeepLighting: null,
    longPress: explicitSlots ? null : model.longPress,
  };
  if (!hasClimb && !explicitSlots) {
    // With no wall in reach an empty board has nothing to make current. The
    // layered controller keeps its tap, which says why ("save first") itself.
    if (editorModel.tapAction === 'put_on_wall') return { ...editorModel, tapAction: 'noop', a11yHintKey: null };
    // Linked with nothing painted: the board is this phone's, but no climb is lit.
    if (editorModel.state === 'lit' && !driving)
      return { ...editorModel, selected: false, a11yValueKey: 'youHaveBoard' };
  }
  return editorModel;
}

/**
 * What the editor runs for a tap (`CreateWallButton` hands the model's action
 * here). Driving's stop is the view's (`useBulbDriveTap`), so it never arrives.
 *
 * - `connect` — connect (the connect lights the climb), then put it up.
 * - `put_on_wall` — save a climb the account hasn't seen yet, then put it up;
 *   a layered controller opens its controls instead.
 * - `toggle` — the old bulb's own tap: disconnect, take or release the wall.
 * - null — nothing.
 */
export type CreateWallTap = 'connect' | 'put_on_wall' | 'toggle' | null;

export function resolveCreateWallTap(action: WallControlAction): CreateWallTap {
  switch (action) {
    case 'connect':
      return 'connect';
    case 'put_on_wall':
    case 'relight':
      return 'put_on_wall';
    case 'disconnect':
    case 'take_wall':
    case 'release_wall':
      return 'toggle';
    default:
      return null;
  }
}
