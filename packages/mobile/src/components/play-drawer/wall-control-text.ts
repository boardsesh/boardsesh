import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { driveLengthWords } from '../../lib/keep-lighting';
import type {
  WallControlA11yHintKey,
  WallControlA11yValueKey,
  WallControlBulbValueKey,
  WallControlLabelKey,
  WallControlModel,
  WallSwitchBoard,
} from './wall-control';

// The words for a board control model (`resolveWallControl`), shared by every
// view of it, so the wall button, the bulb and the Duo's bar bulb can't word
// one state two ways. Each key is spelled out once here, so the catalog
// checks see every string the control can say.

export type WallControlText = {
  /** The wall button's label. Empty with nothing to offer. */
  label: string;
  /** The wall button's screen-reader label: the label, then where things stand ("Put on board, Sam has the board"). */
  accessibilityLabel: string;
  /**
   * What a tap does, on every view: the wall button, the first-row bulb and
   * the MiniPlayer's bulb standing in for the player's (each stops a drive);
   * the scanning and writing hints win while they apply.
   */
  accessibilityHint: string | undefined;
  /** The bulb's own label ("Board lights"); its state rides `bulbValue`. */
  bulbAccessibilityLabel: string;
  bulbValue: string;
  /** The named accessibility action for a hold: "Board options". */
  longPressActionLabel: string;
  /** The named accessibility action for the swipe (#7113): "Light every climb". */
  driveActionLabel: string;
  /** The label once a swipe left has crossed the commit point (#7113): letting go starts driving the wall. */
  releaseLabel: string;
};

/**
 * The most characters of a board's name Switch to {board} carries on the wall
 * button (#8510). Past it the label names the board's family ("Switch to
 * Kilter"), then just "Switch board". Counted on the name, not the label, so
 * a longer verb ("Zu … wechseln") doesn't push every name out: in English,
 * "Switch to " plus 12 is the 22 characters the button was sized for.
 */
export const SWITCH_BOARD_NAME_MAX_CHARS = 12;

function fitsSwitchLabel(boardWord: string): boolean {
  return Array.from(boardWord).length <= SWITCH_BOARD_NAME_MAX_CHARS;
}

/**
 * Switch to {name}, then Switch to {brand}, then Switch board: the first that
 * fits and doesn't name where the climber already is. "Switch to Kilter" on a
 * Kilter would read as a tap that does nothing, so a word that is the active
 * board's family or name goes straight on to the next.
 */
export function switchBoardLabel(t: TFunction, switchBoard: WallSwitchBoard | null): string {
  if (switchBoard?.via === 'preview') {
    return t('playView.sharedClimb.show');
  }
  if (switchBoard) {
    const here = new Set([switchBoard.activeBrand, switchBoard.activeName].filter((word) => word !== null));
    for (const word of [switchBoard.name, switchBoard.brand]) {
      if (word && fitsSwitchLabel(word) && !here.has(word)) {
        return t('playView.wallControl.switchToBoard', { board: word });
      }
    }
  }
  return t('playView.wallControl.switchBoard');
}

function labelText(
  t: TFunction,
  tSettings: TFunction,
  key: WallControlLabelKey,
  name: string | null,
  board: string | null,
  switchBoard: WallSwitchBoard | null,
): string {
  switch (key) {
    case 'putOnBoard':
      return t('playView.wallControl.putOnBoard');
    case 'setActive':
      return t('playView.setActive');
    case 'disconnectBoard':
      return t('playView.wallControl.disconnectBoard');
    case 'youAreDriving':
      return t('playView.wallControl.youAreDriving');
    case 'onBoard':
      return t('playView.wallControl.onBoard', { name });
    case 'onCrewBoard':
      return t('playView.wallControl.onCrewBoard');
    case 'onOtherPhone':
      return t('playView.wallControl.onOtherPhone');
    case 'takeWall':
      return tSettings('ble.takeWall');
    case 'releaseWall':
      return tSettings('ble.releaseWall');
    case 'putOnGymBoard':
      return t('playView.wallControl.putOnGymBoard', { board });
    case 'switchToBoard':
      return switchBoardLabel(t, switchBoard);
    case 'compOnBoard':
      return t('playView.wallControl.compOnBoard');
  }
}

function valueText(
  t: TFunction,
  key: WallControlA11yValueKey,
  name: string | null,
  switchBoard: WallSwitchBoard | null,
): string {
  switch (key) {
    case 'youHaveBoard':
      return t('playView.wallControl.youHaveBoard');
    case 'youHaveBoardLit':
      return t('playView.wallControl.youHaveBoardLit');
    case 'drivingEveryClimb':
      return t('playView.wallControl.drivingEveryClimb');
    case 'holderHasBoard':
      return t('playView.wallControl.holderHasBoard', { name });
    case 'crewHasBoard':
      return t('playView.wallControl.crewHasBoard');
    case 'onOtherPhone':
      return t('playView.wallControl.onOtherPhone');
    case 'onWall':
      return t('playView.wallControl.onWall');
    case 'youAreOn':
      return t('playView.wallControl.youAreOn', { board: switchBoard?.activeName ?? '' });
    case 'compBoardBusy':
      return t('playView.wallControl.compBoardBusy');
  }
}

function hintText(
  t: TFunction,
  key: WallControlA11yHintKey,
  name: string | null,
  board: string | null,
  switchBoard: WallSwitchBoard | null,
): string {
  switch (key) {
    case 'connectHint':
      return t('playView.wallControl.connectHint');
    case 'lightHint':
      return t('playView.wallControl.lightHint');
    case 'lightAgainHint':
      return t('playView.wallControl.lightAgainHint');
    case 'litHint':
      return t('playView.wallControl.litHint');
    case 'stopDrivingHint':
      return t('playView.wallControl.stopDrivingHint');
    case 'relayHint':
      return t('playView.wallControl.relayHint', { name });
    case 'relayHintCrew':
      return t('playView.wallControl.relayHintCrew');
    case 'relayHintOtherPhone':
      return t('playView.wallControl.relayHintOtherPhone');
    case 'moveToGymBoardHint':
      return t('playView.wallControl.moveToGymBoardHint', { board });
    // The full name, whatever the label had room for.
    case 'switchBoardHint':
      if (switchBoard?.via === 'preview') {
        return t('playView.sharedClimb.showHint');
      }
      return t('playView.wallControl.switchBoardHint', { board: switchBoard?.name ?? '' });
    case 'switchBoardPickerHint':
      return t('playView.wallControl.switchBoardPickerHint');
    case 'compHint':
      return t('playView.wallControl.compHint');
  }
}

function bulbValueText(
  t: TFunction,
  key: WallControlBulbValueKey,
  name: string | null,
  switchBoard: WallSwitchBoard | null,
): string {
  switch (key) {
    case 'youHaveBoardLit':
      return t('playView.wallControl.youHaveBoardLit');
    case 'onWall':
      return t('playView.wallControl.onWall');
    case 'onBoard':
      return t('playView.wallControl.onBoard', { name });
    case 'onCrewBoard':
      return t('playView.wallControl.onCrewBoard');
    case 'onOtherPhone':
      return t('playView.wallControl.onOtherPhone');
    case 'valueOtherClimb':
      return t('playView.wallControl.valueOtherClimb');
    case 'valueOff':
      return t('playView.wallControl.valueOff');
    case 'youAreOn':
      return t('playView.wallControl.youAreOn', { board: switchBoard?.activeName ?? '' });
    case 'compBoardBusy':
      return t('playView.wallControl.compBoardBusy');
  }
}

/** Pure, for tests: `t` is the session namespace, `tSettings` the settings one. */
export function wallControlText(model: WallControlModel, t: TFunction, tSettings: TFunction): WallControlText {
  const name = model.holderName;
  const board = model.gymBoardName;
  const switchBoard = model.switchBoard;
  const label = model.labelKey ? labelText(t, tSettings, model.labelKey, name, board, switchBoard) : '';
  const spokenValue = model.a11yValueKey ? valueText(t, model.a11yValueKey, name, switchBoard) : null;
  // i18n-keep settings.ble.writing — `tSettings` is a parameter here, which the orphan scan can't follow.
  const resolveBusyHint = () => {
    if (model.pending) {
      return tSettings('ble.scanning');
    }
    return model.writing ? tSettings('ble.writing') : null;
  };
  const busyHint = resolveBusyHint();
  const accessibilityHint =
    busyHint ?? (model.a11yHintKey ? hintText(t, model.a11yHintKey, name, board, switchBoard) : undefined);
  return {
    label,
    accessibilityLabel: spokenValue ? `${label}, ${spokenValue}` : label,
    accessibilityHint,
    bulbAccessibilityLabel: t('playView.wallControl.bulbAria'),
    bulbValue: bulbValueText(t, model.bulbValueKey, name, switchBoard),
    longPressActionLabel: t('playView.wallControl.boardOptions'),
    driveActionLabel: t('playView.wallControl.lightEveryClimb'),
    releaseLabel: t('playView.wallControl.releaseToDrive'),
  };
}

/** The words for one model, in the climber's language. */
export function useWallControlText(model: WallControlModel): WallControlText {
  const { t } = useTranslation('session');
  const { t: tSettings } = useTranslation('settings');
  return useMemo(() => wallControlText(model, t, tSettings), [model, t, tSettings]);
}

// Put on board's timed drive (2.7, Stop driving after). The words and the
// digits are two runs: "You are driving the wall" is the label (and the whole
// accessible name, so "Tap You are driving the wall" works in Voice Control),
// the clock sits beside it, and the time left is the button's accessibility
// value ("Stops in 30 seconds").

/** Whole seconds left, rounded up, so the clock reads 0:01 until the drive is over. */
export function windowSecondsLeft(remainingMs: number): number {
  return Math.max(0, Math.ceil(remainingMs / 1000));
}

/** The clock beside You are driving the wall: m:ss ("0:38", "1:00", "4:59"). */
export function formatWindowClock(remainingMs: number): string {
  const seconds = windowSecondsLeft(remainingMs);
  const minutes = Math.floor(seconds / 60);
  return `${minutes}:${String(seconds % 60).padStart(2, '0')}`;
}

/**
 * The time left for the screen reader, on a 10 s step so TalkBack doesn't
 * re-read every tick while focus rests on the button: 30 from 30 to 39.9 s
 * (never more than is left), 0 under ten.
 */
export function windowValueSeconds(remainingMs: number): number {
  const seconds = Math.max(0, Math.floor(remainingMs / 1000));
  return seconds < 10 ? 0 : Math.floor(seconds / 10) * 10;
}

/** "Stops in 30 seconds", then "Stops in under 10 seconds" (`windowValueSeconds`). */
export function windowTimeValue(remainingMs: number, t: TFunction): string {
  const seconds = windowValueSeconds(remainingMs);
  if (seconds < 10) {
    return t('playView.wallControl.stopsInUnderTen');
  }
  return t('playView.wallControl.stopsInSeconds', { count: seconds });
}

/**
 * A bulb's value during the timed drive (spec B3): "You are driving the wall,
 * stops in 30 seconds". The bulb's label stays "Board lights", so the drive
 * rides its value, on the same 10 s step as the button's.
 */
export function windowBulbValue(remainingMs: number, t: TFunction): string {
  return `${t('playView.wallControl.youAreDriving')}, ${windowTimeValue(remainingMs, t)}`;
}

/**
 * Said once when the timed drive starts: that the climber drives the wall, for
 * how long after each climb, and how to keep going (WCAG 2.2.1). Whole
 * minutes from one minute up (`driveLengthWords`).
 */
export function windowStartedAnnouncement(windowMs: number, t: TFunction): string {
  const length = driveLengthWords(Math.round(windowMs / 1000));
  if (length.unit === 'minutes') {
    return length.count === 1
      ? t('playView.wallControl.windowStartedMinute')
      : t('playView.wallControl.windowStartedMinutes', { count: length.count });
  }
  return t('playView.wallControl.windowStarted', { count: length.count });
}
