import { BOARD_LAYER_COLORS } from '@boardsesh/board-layers';
/**
 * The player's board control (#7000): what it says about the climb on screen,
 * whose board it is, and what a tap or a hold on it does. One model
 * (`resolveWallControl`) for every view of it: the full-width wall button, the
 * narrower one in a workout's top row, the first row's bulb, and the open
 * iPhone Duo's MiniPlayer bulb. The views draw the model and nothing else, and
 * one handler (`use-wall-control.ts`) runs its tap and hold.
 *
 * Pure like `wall-state.ts`, so every state and every tap is table-tested
 * rather than rendered through PlayCore.
 */

import { resolveKeepLightingPlan, type KeepLightingChoice, type KeepLightingPlan } from '../../lib/keep-lighting';
import type { ActionBarLayout } from './action-bar-layout';
import type { PlayDrawerLightbulbPressAction } from './lightbulb-control';

/**
 * The purple wash behind Put on board: 20% of the brand
 * fill, up from the 14% that read as disabled. About the most the brand-violet
 * label keeps 4.5:1 on: 4.6:1 at worst on every Liquid Glass and Material
 * sheet, light and dark (`wall-control-button-contrast` test).
 */
export const WALL_CONTROL_TONAL_ALPHA = 0.2;

/**
 * Put on board's timed drive on a bulb (spec B3: the first row's, and every
 * MiniPlayer bulb), where there is no frost to shrink: a 2 pt amber arc round
 * its edge that drains from 12 o'clock, as the Live Activity's ring does
 * (owner decision 2026-11-02). No track and no halo under it, so the arc meets
 * the bar itself (`WallWindowRing`). A shape, never colour alone.
 */
export const WINDOW_RING_WIDTH = 2;

/**
 * - `connect` — no board linked: a tap connects (and lights the climb).
 * - `on_wall_unlinked` — no live link, but board presence says the climb on
 *   screen is the wall's, lit under an hour ago (QA #147): Aurora and MoonBoard
 *   boxes keep their LEDs after a disconnect, so "Put on the wall" would be
 *   wrong. A tap still connects and lights it again, in case it went dark.
 * - `put_on_wall` — a preview or crew browse: a tap puts the climb up.
 * - `lit` — this phone holds the link and the climb on screen is lit.
 * - `dark` — this phone holds the link and the climb on screen isn't lit (the
 *   lights were turned off, the #4979 hold kept it dark, or another climb is up).
 * - `crew` — a crewmate's phone holds the board.
 * - `take_wall` / `release_wall` — a wall with no lights (`ledless`).
 * - `move_to_board` — the climb on screen is on another board at this gym: a
 *   tap moves there (a crew session too), connects, and lights it. Linked to
 *   this board or not, solo or in a crew.
 * - `switch_board` — the climb on screen is drawn on a board the climber isn't
 *   at and can't walk to from here (#8510): a tap makes that board theirs, or
 *   opens their boards, and the climb stays open. Nothing is lit or relayed.
 * - `null` — nothing to offer: no board selected, no climb, or a climb this
 *   wall can't light (see `offWall`).
 */
export type WallControlState =
  | 'connect'
  | 'on_wall_unlinked'
  | 'put_on_wall'
  | 'lit'
  | 'dark'
  | 'crew'
  | 'take_wall'
  | 'release_wall'
  | 'move_to_board'
  | 'switch_board'
  | null;

/**
 * Where the switch goes for a climb on a board the climber isn't at
 * (`resolveSwitchBoardTarget`, the same rule the tap runs), and the words the
 * label and its fallbacks need.
 *
 * - `name` — the target as the label says it: a gym board's name, the
 *   climber's own board's name, or the climb's board model for the picker.
 * - `brand` — the board family ("Kilter", "Spraywall"), the shorter label
 *   when `name` doesn't fit.
 * - `activeName` — the board the climber is on now, for "You're on …"; null
 *   with no board selected.
 * - `activeBrand` — that board's family, in the same words as `brand`. The
 *   label never offers a word that names where the climber already is:
 *   "Switch to Kilter" on a Kilter reads as a tap that does nothing.
 */
export type WallSwitchBoard = {
  via: 'gym' | 'owned' | 'picker' | 'preview';
  name: string;
  brand: string;
  activeName: string | null;
  activeBrand: string | null;
};

export type WallControlStateInput = {
  /** The browse latch's control (`resolveCommitButton`). */
  commitButton: 'putOnWall' | 'confirm' | null;
  /** What a bare bulb tap would do (`useLightbulbControl().pressAction`). */
  pressAction: PlayDrawerLightbulbPressAction;
  /** A session peer authoritatively holds the board. */
  holderIsAuthoritative: boolean;
  /** This phone holds the Bluetooth link. */
  localConnected: boolean;
  /** A connect or disconnect is in flight. */
  pending: boolean;
  /** The climb on screen is lit on the wall (`resolveWallLit` says `lit`). */
  displayedLit: boolean;
  /**
   * The connected wall can't light the climb on screen: the climb belongs to
   * another board, or the board has no lights. A tap would only re-send the
   * queue head, so there is no control, unless the climb's board is somewhere
   * to go (`gymBoardName`, `switchBoard`).
   */
  offWall: boolean;
  /** Board presence names the climb on screen as the wall's climb. */
  displayedIsWallClimb?: boolean;
  /** Presence's wall climb was lit under an hour ago (`isPresenceFresh`). */
  presenceFresh?: boolean;
  /**
   * The climb on screen is on another board at this gym (#7076): that board's
   * name, as the button says it. `offWall` is still true for it, because the
   * connected wall can't light it, but there is somewhere to go.
   */
  gymBoardName?: string | null;
  /**
   * The crew session is on that gym board (a crewmate moved it there and lights
   * it): the climb is the crew's to light, not this phone's to take (#7076,
   * Marco). The control reads the crew's board instead of Put on {board}.
   */
  crewGymBoard?: boolean;
  /**
   * The climb on screen is drawn on a board the climber isn't at, and no board
   * at this gym draws it (#8510): where a tap switches to. Null for every
   * other climb, and signed out.
   */
  switchBoard?: WallSwitchBoard | null;
};

/** First match wins. */
export function resolveWallControlState({
  commitButton,
  pressAction,
  holderIsAuthoritative,
  localConnected,
  pending,
  displayedLit,
  offWall,
  displayedIsWallClimb = false,
  presenceFresh = false,
  gymBoardName = null,
  crewGymBoard = false,
  switchBoard = null,
}: WallControlStateInput): WallControlState {
  // No live link, on the climb presence says is on the wall (QA #147): trust
  // presence for an hour, then ask to connect. Never "Put on the wall": the
  // climb is the wall's, so that would claim it isn't up.
  const ledlessWall = pressAction === 'takeWall' || pressAction === 'releaseWall';
  if (!localConnected && !holderIsAuthoritative && displayedIsWallClimb && !offWall && !ledlessWall) {
    if (presenceFresh) {
      return 'on_wall_unlinked';
    }
    if (pressAction === 'connect' || pending) {
      return 'connect';
    }
  }
  // Another board at this gym draws the climb on screen. Put on the wall would
  // light it on a wall that can't draw it, so this wins over a preview's commit.
  if (gymBoardName) {
    // On the crew's board: a preview goes up through the crew, the climb they
    // already have up is theirs. Never Put on {board}, which would take the
    // board from the crewmate lighting it.
    if (crewGymBoard) {
      return commitButton === 'putOnWall' ? 'put_on_wall' : 'crew';
    }
    return 'move_to_board';
  }
  // A board the climber isn't at draws the climb (#8510). Nothing here can
  // light it, so the one thing to offer is going there: ahead of a preview's
  // Put on the wall, a wall with no lights, and a crewmate's board.
  if (switchBoard) {
    return 'switch_board';
  }
  if (commitButton === 'putOnWall') {
    return 'put_on_wall';
  }
  if (pressAction === 'takeWall') {
    return 'take_wall';
  }
  if (pressAction === 'releaseWall') {
    return 'release_wall';
  }
  if (offWall) {
    return null;
  }
  if (localConnected) {
    return displayedLit ? 'lit' : 'dark';
  }
  if (holderIsAuthoritative) {
    return 'crew';
  }
  // A connect in flight keeps the state, so the control doesn't flicker away
  // while the board is found.
  if (pressAction === 'connect' || pending) {
    return 'connect';
  }
  return null;
}

/**
 * Whose board it is, for the face at the wall button's trailing edge: this
 * phone's (a Bluetooth link, or a wall with no lights it holds), a crewmate's,
 * or nobody's.
 */
export type WallHolder = 'self' | 'crew' | null;

export function resolveWallHolder({
  localConnected,
  wallHeldLocally,
  holderIsAuthoritative,
}: {
  localConnected: boolean;
  wallHeldLocally: boolean;
  holderIsAuthoritative: boolean;
}): WallHolder {
  if (localConnected || wallHeldLocally) {
    return 'self';
  }
  return holderIsAuthoritative ? 'crew' : null;
}

/**
 * What a tap does, for the handler and for Wall Control Tapped.
 *
 * - `disconnect` — on Disconnect board (lit, not driving): this
 *   phone lets go of the board, the board sheet's Disconnect. A hold opens that
 *   sheet instead (the handler's job, not this table's).
 * - `stop_driving` — on You are driving the wall (#7113): stop driving and keep
 *   the link. The next press, on Disconnect board, disconnects.
 * - `stop_window` — the same press during Put on board's timed drive (2.7):
 *   the same frost and label, kept apart for Wall Control Tapped.
 * - `connect` — connect, then the connect lights the climb.
 * - `put_on_wall` — make the preview current (connecting first if needed).
 * - `relight` — re-send the current climb to a connected board.
 * - `relay`, `take_wall`, `release_wall` — as the bulb always has.
 * - `move_to_board` — move to the gym board that draws the climb, connect
 *   there, and light it (a preview is put up first).
 * - `switch_board` — make the climb's board the climber's own, or open their
 *   boards (#8510). The climb stays on screen.
 * - `noop` — nothing to do (a connect already in flight, say).
 */
export type WallControlAction =
  | 'disconnect'
  | 'stop_driving'
  | 'stop_window'
  | 'connect'
  | 'put_on_wall'
  | 'relight'
  | 'relay'
  | 'take_wall'
  | 'release_wall'
  | 'move_to_board'
  | 'switch_board'
  | 'noop';

export type WallControlActionInput = {
  state: WallControlState;
  pressAction: PlayDrawerLightbulbPressAction;
  /**
   * The busy-wall question is up. Its Put mine up is the only way to take the
   * wall from here, so a tap waits instead of answering it.
   */
  confirmArmed: boolean;
  /** The climb on screen is the climber's own current climb, not a preview. */
  displayedIsOwnCurrent?: boolean;
};

/**
 * A tap lights the climb on screen, relays it, or on Disconnect board (this
 * phone holds the link and the climb is lit) lets go of the board.
 * Driving overrides the lit tap in `resolveWallControl` (`stop_driving`).
 */
export function resolveWallControlAction({
  state,
  pressAction,
  confirmArmed,
  displayedIsOwnCurrent = false,
}: WallControlActionInput): WallControlAction {
  if (confirmArmed) {
    return 'noop';
  }
  switch (state) {
    // On the wall per presence, no link: connect and light it again, in case
    // it went dark (Marco). The climber's own climb is re-lit; a preview is put
    // up.
    case 'on_wall_unlinked':
      return displayedIsOwnCurrent ? 'relight' : 'put_on_wall';
    case 'lit':
      return 'disconnect';
    case 'dark':
      return 'relight';
    case 'put_on_wall':
      return 'put_on_wall';
    case 'connect':
      return pressAction === 'connect' ? 'connect' : 'noop';
    case 'crew':
      return pressAction === 'relay' ? 'relay' : 'noop';
    case 'take_wall':
      return 'take_wall';
    case 'release_wall':
      return 'release_wall';
    case 'move_to_board':
      return 'move_to_board';
    case 'switch_board':
      return 'switch_board';
    case null:
      return 'noop';
  }
}

/** A tap that connects, puts the climb up, or lights it again (`tapDrive`, keep-lighting). */
export function isPutUpAction(action: WallControlAction): boolean {
  return action === 'connect' || action === 'put_on_wall' || action === 'relight';
}

/**
 * The bulb's look: grey outline with no board, filled amber only while this
 * phone holds the board, in any state (Marco's QA: "Put on the wall" on a
 * preview with the link up, and "Disconnect board", fill too). Amber outline
 * when the board is on the wall but not this phone's: no link, or a crewmate's
 * board, lit or dark (#7015); their face says whose.
 *
 * `driving` (#7113): this phone drives the wall and the climb is lit, so a tap
 * on any climb lights it. The bulb sits on the wall button's own live fill,
 * which is how a driver on the Climbs tab (the MiniPlayer's bulb) knows.
 */
export type WallBulbLook = 'off' | 'ready' | 'lit' | 'driving';

export function resolveWallBulbLook(
  state: WallControlState,
  selfHolds: boolean,
  displayedLit = true,
  driving = false,
): WallBulbLook {
  if (driving && state === 'lit' && selfHolds) {
    return 'driving';
  }
  if (state === 'lit' || state === 'release_wall' || selfHolds) {
    return 'lit';
  }
  // A crewmate's board: an outline (their face says whose); filled means yours.
  if (state === 'crew') {
    return 'ready';
  }
  // On the wall but not this phone's: an outline, never the filled "you have it".
  if (state === 'on_wall_unlinked') {
    return 'ready';
  }
  return 'off';
}

/** The states Wall Control Shown reports: each asks the climber to act. */
export type ActionableWallControlState = 'connect' | 'put_on_wall' | 'switch_board';

/** Wall Control Shown fires only for the states that ask the climber to act. */
export function isActionableWallControlState(state: WallControlState): state is ActionableWallControlState {
  return state === 'connect' || state === 'put_on_wall' || state === 'switch_board';
}

/**
 * Whether the control that asks (Wall Control Shown) is on screen: the wall
 * button in the second row, or for a connect the bulb back in the first row.
 */
export function isWallControlDrawn(
  layout: Pick<ActionBarLayout, 'secondaryRow' | 'trailingSlot' | 'primaryCenter'>,
  state: WallControlState,
): boolean {
  const row = typeof layout.secondaryRow === 'string' ? [] : layout.secondaryRow;
  if (
    row.includes('wallControl') ||
    layout.primaryCenter === 'wallControl' ||
    layout.primaryCenter === 'wallControlFull'
  ) {
    return true;
  }
  // The bulb: the player's, or with no first row the MiniPlayer's standing in for it.
  return state === 'connect' && (layout.trailingSlot === 'lightbulb' || layout.primaryCenter === 'none');
}

/**
 * Board presence names this climber's own account as the holder: another
 * device's link, or this phone's own hold from before a relaunch. Keyed on
 * presence's NAMED holder only, never on whoever lit the climb, and never on
 * an unknown viewer (#7017 review).
 */
export function isHolderSelfAccount(holderUserId: string | null, viewerUserId: string | null): boolean {
  return holderUserId !== null && viewerUserId !== null && holderUserId === viewerUserId;
}

/** A face at the control's trailing edge. */
export type WallControlFace = { name: string | null; avatarUrl: string | null };

/**
 * What the control says, as an id the text layer (`wall-control-text.ts`) turns
 * into words. The label says what a press does (#7113, Marco): the bulb's fill,
 * outline or spinner already shows the connection, and the face whose board it
 * is. Two exceptions say where things stand: You are driving the wall (the
 * frost, with a clock beside it in Put on board's timed drive, 2.7), and a
 * crewmate's board when a press can't relay (On Sam's board, On your other
 * phone, On your crew's board).
 */
export type WallControlLabelKey =
  | 'putOnBoard'
  | 'setActive'
  | 'disconnectBoard'
  | 'youAreDriving'
  | 'onBoard'
  | 'onCrewBoard'
  | 'onOtherPhone'
  | 'takeWall'
  | 'releaseWall'
  | 'putOnGymBoard'
  | 'switchToBoard';

/**
 * Where things stand, spoken after the label ("Put on board, Sam has the
 * board"): whose board it is (the face itself is hidden), whether the climb is
 * lit, or that every climb picked lights up while driving.
 */
export type WallControlA11yValueKey =
  | 'youHaveBoard'
  | 'youHaveBoardLit'
  | 'drivingEveryClimb'
  | 'holderHasBoard'
  | 'crewHasBoard'
  | 'onOtherPhone'
  | 'onWall'
  | 'youAreOn';

/** What a tap does, spoken as the hint. */
export type WallControlA11yHintKey =
  | 'connectHint'
  | 'lightHint'
  | 'lightAgainHint'
  | 'litHint'
  | 'stopDrivingHint'
  | 'relayHint'
  | 'relayHintCrew'
  | 'relayHintOtherPhone'
  | 'moveToGymBoardHint'
  | 'switchBoardHint'
  | 'switchBoardPickerHint';

/** The bulb's value, after its "Board lights" label. */
export type WallControlBulbValueKey =
  | 'youHaveBoardLit'
  | 'onWall'
  | 'onBoard'
  | 'onCrewBoard'
  | 'onOtherPhone'
  | 'valueOtherClimb'
  | 'valueOff'
  | 'youAreOn';

export type WallControlInput = WallControlStateInput & {
  /** This phone holds a wall with no lights (`useLightbulbControl().wallHeldLocally`). */
  wallHeldLocally: boolean;
  /**
   * Board presence names this climber's own account as the holder: a stale
   * record of this phone, or another device. Never a face: only a live link is.
   */
  holderIsSelfAccount: boolean;
  /** This climber, for the face when this phone holds the board. */
  selfFace: WallControlFace | null;
  /** The crewmate presence names as the holder. Drawn only while their link is authoritative. */
  crewFace: WallControlFace | null;
  /** The busy-wall question is up: a tap waits for its answer. */
  confirmArmed: boolean;
  /** Put on the wall, or Set active where no wall is reachable. */
  commitLabel: 'putOnWall' | 'setActive';
  /** The climb on screen is the climber's own current climb, not a preview. */
  displayedIsOwnCurrent?: boolean;
  /** This phone is linked and a different climb is up, for the bulb's value. */
  otherClimbLit: boolean;
  /** A climb is on its way to the LEDs. */
  writing: boolean;
  /**
   * A swipe or Next from this screen commits to the wall: driving, and not a
   * browse (`swipeStaysViewOnly` false). Outside a drive swipes open previews.
   */
  navigationCommits: boolean;
  /**
   * Driving the wall (#7113, `drive-mode-store.ts`): `arming` while the swipe's
   * connect or first light is in flight, `live` once every change of climb
   * lights the wall, in a crew too. Defaults to `off`.
   */
  driveMode?: 'off' | 'arming' | 'live';
  /**
   * A press on the frosted button stopped driving on this link: nothing drives
   * until the link drops, the climber swipes again, or presses to put a climb
   * up (`tapDrive`).
   */
  drivingStopped?: boolean;
  /**
   * A crew is in this session: the roster's `useIsCrewSession`, past its
   * arrival dwell. There keep-lighting needs In a session too
   * (`drivesInSession`), on every board. The same read
   * `DriveModeWatcher` ends a running window on, so the press and the watcher
   * never disagree about a session. Not the browse latch, which outlives the
   * crew by a few seconds. Defaults to false.
   */
  crewSession?: boolean;
  /**
   * Always drive the wall drives here (`alwaysDriveApplies`: the switch on, and
   * In a session too in a crew). This phone drives with
   * no end whenever its link holds the board, so a press only has to drop a
   * stop (`tapDrive: 'resume'`) and Stop driving after doesn't apply.
   */
  alwaysDrive?: boolean;
  /**
   * Stop driving after (2.7, Settings › Board, `lib/keep-lighting.ts`), for
   * every board, MoonBoards included. Defaults to Right away (`off`) here: a
   * press lights one climb.
   */
  keepLighting?: KeepLightingChoice;
  /** In a session too: Put on board drives in a crew session as well. Defaults to off. */
  drivesInSession?: boolean;
  /**
   * The `wall-swipe-to-drive` flag (at 100%): the swipe's flag and Put on
   * board's drive's kill switch. Off, a press lights one climb. Defaults to off.
   */
  swipeToDriveEnabled?: boolean;
  /**
   * The live drive is Put on board's timed drive (`DriveModeState.windowMs`):
   * the frost with a clock, shrinking as its time runs out.
   */
  lightWindow?: boolean;
};

/**
 * What a press that puts the climb up does about lighting the next climbs
 * (2.7, Stop driving after).
 *
 * - `window` — once the climb is up, a timed drive: every pick lights for the
 *   Stop driving after choice of 30 s to 5 minutes, each lit climb restarting it
 *   (`tapKeepLighting`). Only where a swipe could start a drive here
 *   (`swipeAction`), with nothing driving yet: never on a relay, Set active, a
 *   wall with no lights, or with the `wall-swipe-to-drive` flag off. In a crew
 *   only with In a session too on, on every board.
 * - `drive` — the same where the choice is Until I stop: an open-ended drive.
 * - `resume` — where Always drive the wall drives (`alwaysDrive`): drop a stop
 *   on this link and light the climb as before; Always drive the wall's
 *   open-ended drive comes back once this phone's link holds the board
 *   (`DriveModeWatcher`), and lights the next ones.
 * - null — the press lights this climb once: Right away, Set active, a drive
 *   already on, or a press that puts nothing up.
 */
export type WallControlTapDrive = 'window' | 'drive' | 'resume' | null;

/**
 * What a swipe on the wall button does (#7113): `drive` connects (or takes the
 * board), lights the climb, and starts driving the wall.
 */
export type WallControlSwipeAction = 'drive' | null;

/**
 * Everything a view of the board control draws, and what the handler runs.
 *
 * - `holder` is set only while a live link exists: this phone's own, or a
 *   crewmate's authoritative one. Presence alone (a record left behind after a
 *   disconnect, or this account on another device) never puts a face up.
 * - `longPress` is the board sheet, whenever this phone holds the link.
 */
export type WallControlModel = {
  /** A layered controller's explicitly chosen color, shown as a circle. */
  layerColor?: string | null;
  state: WallControlState;
  holder: WallHolder;
  holderName: string | null;
  holderFace: WallControlFace | null;
  /** The gym board a tap moves to, for `move_to_board`. */
  gymBoardName: string | null;
  /** Where a tap switches to, for `switch_board` (#8510). */
  switchBoard: WallSwitchBoard | null;
  /**
   * What a tap on any view of the board control does: the wall button (full
   * width or compact), the player's first-row bulb, and the MiniPlayer's bulb
   * standing in for the player's (`PaneWallControlBulb`). During a drive every
   * bulb stops driving and keeps the link, as the frosted button does (owner,
   * 2026-11-03: "Yes, every bulb"); the first-row bulb used to disconnect.
   */
  tapAction: WallControlAction;
  /**
   * A swipe on the wall button: `drive` wherever a press puts the climb on
   * this phone's board (no link, a preview, a dark climb, on the wall with no
   * link) and on Disconnect board, while not driving already. Never on a
   * crewmate's board (their phone holds it), a wall with no
   * lights, Set active, a relay, or while the busy-wall question is up or a
   * connect is in flight.
   */
  swipeAction: WallControlSwipeAction;
  /** What a press that puts the climb up does about driving (`WallControlTapDrive`). */
  tapDrive: WallControlTapDrive;
  /** For `window` and `drive`: what the press hands the drive store once its climb is up. */
  tapKeepLighting: KeepLightingPlan | null;
  /**
   * Put on board's timed drive (2.7) on this phone's lit climb. `driving` is
   * true too: the same frost and You are driving the wall, plus a clock, and
   * the frost shrinks toward the bulb as its time runs out.
   */
  lightWindow: boolean;
  longPress: 'sheet' | null;
  labelKey: WallControlLabelKey | null;
  a11yValueKey: WallControlA11yValueKey | null;
  /** The hint for `tapAction`, on every view: the wall button, the first-row bulb, the MiniPlayer's bulb. */
  a11yHintKey: WallControlA11yHintKey | null;
  bulbValueKey: WallControlBulbValueKey;
  /** The bulb's look; the wall button reads `lit` as its amber fill. */
  look: WallBulbLook;
  /** The control reads as selected: the climb is lit on this phone's link. */
  selected: boolean;
  /**
   * This climber is driving the board: the climb on screen is lit on this
   * phone's link (or this phone holds a wall with no lights), and a swipe from
   * here changes what the wall shows: a live drive (#7113), Light
   * automatically's included, and not stopped by a press on this link. Only then
   * does the wall button take its coloured lit look (the frost, or the amber
   * fill) (#7017, Marco). In a crew the holder's lit button says Disconnect
   * board with its filled bulb and face on the plain tonal look.
   */
  driving: boolean;
  /**
   * The drive (#7113, `driveMode`): `arming` while the swipe's connect or first
   * light is in flight, `live` once every change of climb lights. The swipe's
   * frost holds full width while arming, and springs back with an error buzz
   * if the drive ends before it went live.
   */
  drivePhase: 'off' | 'arming' | 'live';
  /** A connect or disconnect in flight: a spinner, and taps wait. */
  pending: boolean;
  writing: boolean;
};

function labelKeyOf(
  state: WallControlState,
  tapAction: WallControlAction,
  holder: WallHolder,
  holderName: string | null,
  commitLabel: 'putOnWall' | 'setActive',
  holderIsSelfAccount: boolean,
  drivingLit: boolean,
): WallControlLabelKey | null {
  switch (state) {
    // Every press that puts the climb on a board, connecting first when
    // needed, says so the same way; the face says whose board it is.
    case 'connect':
    case 'on_wall_unlinked':
    case 'dark':
      return 'putOnBoard';
    case 'put_on_wall':
      // No wall in reach: the press only makes it the current climb.
      if (holder !== 'crew' && commitLabel === 'setActive') {
        return 'setActive';
      }
      return 'putOnBoard';
    case 'lit':
      return drivingLit ? 'youAreDriving' : 'disconnectBoard';
    case 'crew':
      // A relay puts the climb on the crewmate's board. With nothing to relay
      // the label says whose board it is instead.
      if (tapAction === 'relay') {
        return 'putOnBoard';
      }
      if (holderIsSelfAccount) {
        return 'onOtherPhone';
      }
      return holderName ? 'onBoard' : 'onCrewBoard';
    case 'take_wall':
      return 'takeWall';
    case 'release_wall':
      return 'releaseWall';
    case 'move_to_board':
      return 'putOnGymBoard';
    case 'switch_board':
      return 'switchToBoard';
    case null:
      return null;
  }
}

function hintKeyOf(
  action: WallControlAction,
  holderName: string | null,
  holderIsSelfAccount: boolean,
  switchBoard: WallSwitchBoard | null,
): WallControlA11yHintKey | null {
  switch (action) {
    case 'disconnect':
      return 'litHint';
    case 'stop_driving':
    case 'stop_window':
      return 'stopDrivingHint';
    case 'connect':
      return 'connectHint';
    case 'put_on_wall':
    case 'relight':
      return 'lightHint';
    case 'relay':
      if (holderIsSelfAccount) {
        return 'relayHintOtherPhone';
      }
      return holderName ? 'relayHint' : 'relayHintCrew';
    case 'move_to_board':
      return 'moveToGymBoardHint';
    case 'switch_board':
      return switchBoard?.via === 'picker' ? 'switchBoardPickerHint' : 'switchBoardHint';
    default:
      return null;
  }
}

/** The one rule for every view of the board control. */
export function resolveWallControl(input: WallControlInput): WallControlModel {
  const state = resolveWallControlState(input);
  if (state === 'switch_board') {
    return switchBoardControl(input);
  }
  const selfHolds = input.localConnected || input.wallHeldLocally;
  // The crew's gym board is lit from a crewmate's phone, whatever this one holds.
  const onCrewGymBoard = Boolean(input.gymBoardName) && input.crewGymBoard === true;
  const crewHolds = onCrewGymBoard || (!selfHolds && input.holderIsAuthoritative && !input.holderIsSelfAccount);
  const resolveHolder = (): WallHolder => {
    if (onCrewGymBoard) {
      return 'crew' as const;
    }
    if (selfHolds) {
      return 'self' as const;
    }
    if (crewHolds) {
      return 'crew' as const;
    }
    return null;
  };
  const holder: WallHolder = resolveHolder();
  // The crew face is the holder of this phone's board, so it says nothing about
  // who lights the crew's gym board: that one reads as "your crew".
  const resolveHolderFace = () => {
    if (holder === 'self') {
      return input.selfFace;
    }
    if (holder === 'crew' && !onCrewGymBoard) {
      return input.crewFace;
    }
    return null;
  };
  const holderFace = resolveHolderFace();
  // Only a crewmate is named; this climber's own name is "You".
  const holderName = holder === 'crew' && !onCrewGymBoard ? (input.crewFace?.name ?? null) : null;
  // On the crew's gym board a preview is relayed (made the session's climb, so
  // the crewmate's phone lights it) and the crew's own climb is left alone. The
  // bulb's press action describes this phone's board, not theirs.
  const driveMode = input.driveMode ?? 'off';
  // Put on board's timed drive (2.7) on this phone's lit climb: a drive like
  // any other (the frost, You are driving the wall), plus its clock.
  const windowLit =
    state === 'lit' &&
    holder === 'self' &&
    driveMode === 'live' &&
    input.lightWindow === true &&
    input.drivingStopped !== true;
  // Driving: lit on this phone's link (or its hold on a wall with no lights),
  // and the next change of climb moves the wall: a live drive (#7113), timed
  // or not, Always drive the wall's included. A press on the frosted button
  // stops it for this link.
  const driving =
    (state === 'lit' || state === 'release_wall') &&
    holder === 'self' &&
    (driveMode === 'live' || input.navigationCommits) &&
    input.drivingStopped !== true;
  // A wall with no lights keeps Release the wall: it has no frost and nothing
  // to light, so only a lit climb says You are driving the wall.
  const drivingLit = driving && state === 'lit';
  let tapAction: WallControlAction;
  if (onCrewGymBoard) {
    tapAction = input.confirmArmed || state !== 'put_on_wall' ? 'noop' : 'relay';
  }
  // One rule, solo included: a press on the frosted button stops driving and
  // keeps the link; a press on the plain lit button disconnects (Marco). A
  // timed drive's press is the same stop, told apart for Wall Control Tapped.
  else if (drivingLit) {
    const resolveStopIntent = () => {
      if (input.confirmArmed) {
        return 'noop' as const;
      }
      if (windowLit) {
        return 'stop_window' as const;
      }
      return 'stop_driving' as const;
    };
    tapAction = resolveStopIntent();
  } else {
    tapAction = resolveWallControlAction({
      state,
      pressAction: input.pressAction,
      confirmArmed: input.confirmArmed,
      displayedIsOwnCurrent: input.displayedIsOwnCurrent,
    });
  }
  // Presence names this climber's own account holding the board through
  // another device's link: "On your other phone", never their own name.
  const onOtherPhone = state === 'crew' && !onCrewGymBoard && input.holderIsSelfAccount;
  const labelKey = labelKeyOf(state, tapAction, holder, holderName, input.commitLabel, onOtherPhone, drivingLit);
  const swipeable =
    state === 'connect' ||
    state === 'dark' ||
    state === 'on_wall_unlinked' ||
    // A crew holder who hasn't started driving swipes from Disconnect board, and
    // Put on board's timed drive swipes into an open-ended one.
    state === 'lit' ||
    // A preview on this phone's board, never Set active (no wall to light),
    // the crew's gym board (a relay), a crewmate's board (their phone holds
    // it; Put on board relays the climb to it), or a wall that can't light the
    // climb (`offWall`: no lights, or another board's climb). Keep-lighting
    // follows the swipe, so a press there arms no window it can't go live on.
    (state === 'put_on_wall' && !input.offWall && !onCrewGymBoard && holder !== 'crew' && labelKey !== 'setActive');
  // Driving already, only a timed drive is offered the swipe: it makes it open-ended.
  const resolveSwipeAction = (): WallControlSwipeAction => {
    if (swipeable && (!driving || windowLit) && !input.confirmArmed && !input.pending && driveMode !== 'arming') {
      return 'drive' as const;
    }
    return null;
  };
  const swipeAction: WallControlSwipeAction = resolveSwipeAction();
  // A press puts one climb up. Where Always drive the wall drives, its own
  // open-ended drive lights the next ones, so the press only drops a stop.
  // Otherwise the Stop driving after choice (2.7) starts a timed
  // drive, or an open-ended one for Until I stop, once the climb is up: where
  // the swipe could start a drive (its own rule) and nothing drives yet.
  const putsUp = isPutUpAction(tapAction) && labelKey !== 'setActive';
  const keepLightingPlan = resolveKeepLightingPlan({
    keepLighting: input.keepLighting ?? 'off',
    drivesInSession: input.drivesInSession === true,
    inSession: input.crewSession === true,
  });
  let tapDrive: WallControlTapDrive = null;
  let tapKeepLighting: KeepLightingPlan | null = null;
  if (putsUp && input.alwaysDrive === true) {
    tapDrive = 'resume';
  } else if (
    putsUp &&
    keepLightingPlan !== null &&
    input.swipeToDriveEnabled === true &&
    driveMode === 'off' &&
    swipeAction === 'drive'
  ) {
    tapDrive = keepLightingPlan.windowMs === null ? 'drive' : 'window';
    tapKeepLighting = keepLightingPlan;
  }
  const a11yHintKey =
    state === 'on_wall_unlinked' && tapAction !== 'noop'
      ? 'lightAgainHint'
      : hintKeyOf(tapAction, holderName, onOtherPhone, null);
  let a11yValueKey: WallControlA11yValueKey | null = null;
  if (labelKey === null) {
    a11yValueKey = null;
  }
  // A timed drive's time left is its value, said by the button on its own 10 s step.
  else if (windowLit) {
    a11yValueKey = null;
  } else if (drivingLit) {
    a11yValueKey = 'drivingEveryClimb';
  } else if (state === 'lit') {
    a11yValueKey = 'youHaveBoardLit';
  } else if (state === 'on_wall_unlinked') {
    a11yValueKey = 'onWall';
  } else if (onOtherPhone) {
    a11yValueKey = labelKey === 'onOtherPhone' ? null : 'onOtherPhone';
  } else if (holder === 'self') {
    a11yValueKey = 'youHaveBoard';
  } else if (holder === 'crew') {
    a11yValueKey = holderName ? 'holderHasBoard' : 'crewHasBoard';
  }
  let bulbValueKey: WallControlBulbValueKey = 'valueOff';
  if (state === 'lit') {
    bulbValueKey = 'youHaveBoardLit';
  } else if (state === 'on_wall_unlinked') {
    bulbValueKey = 'onWall';
  } else if (onOtherPhone) {
    bulbValueKey = 'onOtherPhone';
  } else if (state === 'crew') {
    bulbValueKey = holderName ? 'onBoard' : 'onCrewBoard';
  } else if (input.localConnected && input.otherClimbLit) {
    bulbValueKey = 'valueOtherClimb';
  }
  return {
    state,
    holder,
    holderName,
    holderFace,
    gymBoardName: state === 'move_to_board' ? (input.gymBoardName ?? null) : null,
    switchBoard: null,
    tapAction,
    swipeAction,
    tapDrive,
    tapKeepLighting,
    lightWindow: windowLit,
    longPress: input.localConnected && !onCrewGymBoard ? 'sheet' : null,
    labelKey,
    a11yValueKey,
    a11yHintKey,
    bulbValueKey,
    // The live fill only for a live drive (#7113): then a tap on any climb, in
    // any list, lights the wall. Solo swipes that light it say nothing about taps.
    look: resolveWallBulbLook(state, selfHolds, input.displayedLit, drivingLit && driveMode === 'live'),
    selected: state === 'lit',
    driving,
    drivePhase: driveMode,
    pending: input.pending,
    writing: input.writing,
  };
}

/**
 * Switch to {board} (#8510): the climb is drawn on a board the climber isn't
 * at. The tap goes there and nothing else: no face (whoever holds this wall
 * says nothing about that one), no swipe to drive or keep-lighting, and no
 * board sheet on a hold. The wall button keeps its plain tonal look and the
 * transfer glyph, never the frost; a bulb (the first row's, the MiniPlayer's)
 * shows this phone's link as it is, as it does for a preview's Put on board.
 */
function switchBoardControl(input: WallControlInput): WallControlModel {
  const switchBoard = input.switchBoard ?? null;
  const tapAction: WallControlAction = input.confirmArmed ? 'noop' : 'switch_board';
  const youAreOn = switchBoard?.activeName ? 'youAreOn' : null;
  const selfHolds = input.localConnected || input.wallHeldLocally;
  return {
    ...EMPTY_WALL_CONTROL,
    state: 'switch_board',
    switchBoard,
    tapAction,
    labelKey: 'switchToBoard',
    a11yValueKey: youAreOn,
    a11yHintKey: hintKeyOf(tapAction, null, false, switchBoard),
    bulbValueKey: youAreOn ?? 'valueOff',
    // A connect or a write in flight is this wall's, not the board a tap goes
    // to: no spinner, and the hint stays the switch's.
    look: resolveWallBulbLook('switch_board', selfHolds),
  };
}

/** Explicit layer selection is the sole arming path for a layered controller.
 * Ordinary keep-lighting settings must not arm a drive behind its color picker. */
export function withLayeredWallControl(
  model: WallControlModel,
  layer: { drivingSlot?: number | null; drivingPhase?: 'off' | 'arming' | 'live' } | null,
): WallControlModel {
  if (!layer || model.state === 'switch_board' || model.state === 'move_to_board') {
    return model;
  }
  const explicit = { ...model, tapDrive: null, tapKeepLighting: null };
  if (layer.drivingSlot == null) {
    return { ...explicit, driving: false, drivePhase: 'off' };
  }
  return {
    ...explicit,
    layerColor: BOARD_LAYER_COLORS[layer.drivingSlot]?.hex ?? null,
    tapAction: 'stop_driving',
    swipeAction: null,
    labelKey: 'youAreDriving',
    a11yHintKey: 'stopDrivingHint',
    driving: true,
    lightWindow: false,
    drivePhase: layer.drivingPhase === 'live' ? 'live' : 'arming',
  };
}

/** Nothing to offer: no board, no Bluetooth, or a reader with no wall. The views keep their room. */
export const EMPTY_WALL_CONTROL: WallControlModel = Object.freeze({
  state: null,
  holder: null,
  holderName: null,
  holderFace: null,
  gymBoardName: null,
  switchBoard: null,
  tapAction: 'noop',
  swipeAction: null,
  tapDrive: null,
  tapKeepLighting: null,
  lightWindow: false,
  longPress: null,
  labelKey: null,
  a11yValueKey: null,
  a11yHintKey: null,
  bulbValueKey: 'valueOff',
  look: 'off',
  selected: false,
  driving: false,
  drivePhase: 'off',
  pending: false,
  writing: false,
});

/**
 * The player's board sheet's status line (spec B3): what the wall button says
 * about the climb on screen, in full at any text size, since the button's own
 * label is capped at 1.2x and Android has no Large Content Viewer.
 *
 * - `preview` — a preview, not on the wall (Put on board).
 * - `on_wall` — this phone's link has the climb on screen lit.
 * - `window` — Put on board's timed drive, with its time left.
 * - `driving` — an open-ended drive.
 * - null — anything else (no link, a crewmate's board, a wall with no lights).
 */
export type BoardSheetStatus = 'preview' | 'on_wall' | 'window' | 'driving';

export function resolveBoardSheetStatus(
  model: Pick<WallControlModel, 'state' | 'holder' | 'lightWindow' | 'driving'>,
): BoardSheetStatus | null {
  if (model.state === 'lit' && model.holder === 'self') {
    if (model.lightWindow) {
      return 'window';
    }
    return model.driving ? 'driving' : 'on_wall';
  }
  if (model.state === 'put_on_wall' && model.holder !== 'crew') {
    return 'preview';
  }
  return null;
}
