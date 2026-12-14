// Who narrates the wall state, and when.
//
// This lives in the HOST, not in the pill, for two reasons the pill can't fix:
//
//  - the announcement has to outlive the pill. The commonest way a browse latch
//    ends (a plain preview with no BLE link and no session) leaves no pill
//    behind at all — `resolveWallPillState` returns null — so an effect inside
//    the pill would unmount with it and the state change that ENDS browsing
//    would be silent while the one that began it was narrated;
//  - the words depend on the TRANSITION, not on where you landed. "Back to live"
//    and "X is on the wall" are both `browsing` → something-else; only the
//    action the climber took tells them apart.
//
// The decision itself is pure and table-tested in `wall-state.ts`; this is the
// wiring — the previous-state and exit-marker bookkeeping, plus the debounce.
//
// It also speaks the preview-first line (2.7, brief B1) once per install, when
// the preview-first card makes its first show: "Preview, not on the wall. Put on
// board lights it." It replaces the browse sentence for that moment and never
// adds a second one. Queued on iOS, so it waits for VoiceOver to finish the climb
// it is reading, and a polite live region on Android, where
// announceForAccessibility is deprecated from API 36.
//
// The same way it says a climb is drawn on a board the climber isn't at
// (#8510), once on landing or swiping onto it ("Spraywall climb, you're on
// Kilter"), and after Switch to {board} lands, once, "You're on Spraywall".
// Both wait out the same debounce, so a fast swipe past such a climb says
// nothing.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AccessibilityInfo, Platform } from 'react-native';
import { useTranslation } from 'react-i18next';
import { announceQueued } from '../../lib/announce-queued';
import { consumePreviewFirstAnnouncement } from '../../lib/onboarding/preview-first-tip';
import { resolveWallStateAnnouncement, type WallLatchExit, type WallPillState } from './wall-state';

// Debounced so a fast session (rapid latch/commit flips) can't spam the speech
// queue — the WallStatusCapsule budget.
const ANNOUNCE_DEBOUNCE_MS = 600;
/**
 * How long the Android live region keeps the preview-first line. Long enough for
 * TalkBack to pick up the change; then it empties, so swiping through the player
 * later never lands on a sentence that is no longer news.
 */
export const LIVE_REGION_CLEAR_MS = 5_000;
/**
 * How far apart a switch's two halves may land (the climb no longer on a board
 * elsewhere, the board's new name) and still be said as "You're on {board}".
 * A later change of board is something else, a Put on {board} say.
 */
export const SWITCH_LANDS_WITHIN_MS = 2_000;

/** A climb seen on a board elsewhere, watched for the switch that brings it here. */
type SwitchWatch = {
  climbUuid: string | null;
  /** The board the climber was on while the climb was elsewhere. */
  fromBoard: string | null;
  /** The board name last seen, to tell a change of board from a re-render. */
  lastBoard: string | null;
  /**
   * When the board last changed to another one while the climb was still
   * elsewhere; null if it hasn't, or it is back on `fromBoard`.
   */
  boardChangedAt: number | null;
  /** When the climb stopped being elsewhere; null while it still is. */
  clearedAt: number | null;
};

export type WallStateAnnouncer = {
  markLatchExit: (exit: WallLatchExit) => void;
  suppressBrowseAnnouncement: () => void;
  /**
   * The one-shot browse notice spoke (PlayCore's crew / solo notice). A
   * preview-first line due in the same moment then stands down.
   */
  noteBrowseNoticeSpoken: () => void;
  /** Android: the text for the hidden polite live region, or null. Always null on iOS. */
  liveRegionText: string | null;
};

/**
 * Narrates wall-state transitions to assistive tech, and hands back the marker
 * the latch's own exits use to say which exit they were.
 */
export function useWallStateAnnouncer({
  pillState,
  climbName,
  previewFirstDue = false,
  climbUuid = null,
  otherBoardLine = null,
  activeBoardName = null,
}: {
  pillState: WallPillState;
  /** The displayed climb's name — rides the commit / back-to-live sentences. */
  climbName: string | null;
  /** The preview-first card's line belongs to this moment (`usePreviewFirstTip().announcementDue`). */
  previewFirstDue?: boolean;
  /** The displayed climb, so landing on another board's climb is said once per climb. */
  climbUuid?: string | null;
  /** The climb is drawn on a board the climber isn't at (#8510): the line to say, as spoken. */
  otherBoardLine?: string | null;
  /** The board the climber is on, for "You're on {board}" once a switch lands. */
  activeBoardName?: string | null;
}): WallStateAnnouncer {
  const { t } = useTranslation('session');
  const previousStateRef = useRef<WallPillState | undefined>(undefined);
  const exitRef = useRef<WallLatchExit | null>(null);
  const suppressBrowseRef = useRef(false);
  // Each pill-state change is one moment. A browse sentence and the
  // preview-first line in the same moment are the same news: only one speaks.
  const transitionRef = useRef(0);
  const browseSpokenTransitionRef = useRef<number | null>(null);
  const previewFirstTransitionRef = useRef<number | null>(null);
  const [liveRegionText, setLiveRegionText] = useState<string | null>(null);

  const markLatchExit = useCallback((exit: WallLatchExit) => {
    exitRef.current = exit;
  }, []);

  // The one-shot joined-a-crew notice says the same thing as the browse sentence,
  // in more words, at the same moment — so when the host shows it, it speaks and
  // this stands down. Checked at fire time rather than at schedule time because
  // the host claims the notice in a LATER effect of the same commit: by then this
  // effect has already scheduled its announcement.
  const suppressBrowseAnnouncement = useCallback(() => {
    suppressBrowseRef.current = true;
  }, []);
  const noteBrowseNoticeSpoken = useCallback(() => {
    browseSpokenTransitionRef.current = transitionRef.current;
  }, []);

  const sentences = useMemo(
    () => ({
      browse: t('playView.wallState.a11y.browseAnnounce'),
      committed: t('playView.wallState.a11y.committed', { name: climbName ?? '' }),
      backToLive: t('playView.wallState.a11y.backToLive', { name: climbName ?? '' }),
      previewFirst: t('playView.wallState.a11y.previewFirstAnnounce'),
    }),
    [t, climbName],
  );
  // Read through a ref so the effect can key on the transition alone: a climb
  // name changing mid-latch is not a state change, and re-running there would
  // cancel a pending announcement through the cleanup.
  const sentencesRef = useRef(sentences);
  sentencesRef.current = sentences;

  useEffect(() => {
    const previous = previousStateRef.current;
    previousStateRef.current = pillState;
    const exit = exitRef.current;
    exitRef.current = null;
    // A new transition, so any suppression left over from the last one is spent.
    suppressBrowseRef.current = false;
    transitionRef.current += 1;
    const transition = transitionRef.current;

    const announcement = resolveWallStateAnnouncement({ previous, next: pillState, exit });
    if (announcement === null) {
      return;
    }

    const text = sentencesRef.current[announcement];
    const handle = setTimeout(() => {
      if (announcement === 'browse') {
        if (suppressBrowseRef.current || previewFirstTransitionRef.current === transition) {
          return;
        }
        browseSpokenTransitionRef.current = transition;
      }
      AccessibilityInfo.announceForAccessibility(text);
    }, ANNOUNCE_DEBOUNCE_MS);
    return () => clearTimeout(handle);
  }, [pillState]);

  // The preview-first line, once. Keyed on `previewFirstDue` alone: it turns
  // true when the card makes its first show and false once the line is spent.
  useEffect(() => {
    if (!previewFirstDue) {
      return;
    }
    const transition = transitionRef.current;
    // The browse sentence or the browse notice already told this moment that the
    // wall stays put. A second sentence on top would be the same news twice.
    if (browseSpokenTransitionRef.current === transition) {
      consumePreviewFirstAnnouncement();
      return;
    }
    previewFirstTransitionRef.current = transition;
    let spoken = false;
    const handle = setTimeout(() => {
      spoken = true;
      consumePreviewFirstAnnouncement();
      const text = sentencesRef.current.previewFirst;
      if (Platform.OS === 'android') {
        setLiveRegionText(text);
      } else {
        announceQueued(text);
      }
    }, ANNOUNCE_DEBOUNCE_MS);
    return () => {
      clearTimeout(handle);
      // Cancelled before it spoke (the card stood down): the browse sentence of
      // this moment is free to speak again.
      if (!spoken && previewFirstTransitionRef.current === transition) {
        previewFirstTransitionRef.current = null;
      }
    };
  }, [previewFirstDue]);

  // Another board's climb (#8510), said once per climb it lands on. Read at
  // fire time, so a board name that loads a moment later is the one said.
  const onOtherBoard = otherBoardLine !== null;
  const otherBoardLineRef = useRef(otherBoardLine);
  otherBoardLineRef.current = otherBoardLine;
  const activeBoardNameRef = useRef(activeBoardName);
  activeBoardNameRef.current = activeBoardName;
  const speakPolitely = useCallback((text: string) => {
    if (Platform.OS === 'android') {
      setLiveRegionText(text);
    } else {
      announceQueued(text);
    }
  }, []);
  useEffect(() => {
    if (!onOtherBoard) {
      return;
    }
    const handle = setTimeout(() => {
      const text = otherBoardLineRef.current;
      if (text) {
        speakPolitely(text);
      }
    }, ANNOUNCE_DEBOUNCE_MS);
    return () => clearTimeout(handle);
  }, [climbUuid, onOtherBoard, speakPolitely]);
  // The switch landed: the same climb, now on the board the climber is on.
  // Its two halves, the climb no longer elsewhere and the new board's name,
  // land in one commit or in either order, so whichever comes second says it
  // (within `SWITCH_LANDS_WITHIN_MS` of the first, whichever that was). The
  // board the climber was on is the first name seen while the climb was
  // elsewhere: one that loads a moment later fills it in, and the switch never
  // overwrites it. A climb that turns out to be on a board here, with no change
  // of board, says nothing; nor does one that comes here long after the
  // climber changed boards some other way (the gym's boards loading late).
  const switchWatchRef = useRef<SwitchWatch | null>(null);
  const climbUuidRef = useRef(climbUuid);
  climbUuidRef.current = climbUuid;
  const youAreOnTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (youAreOnTimerRef.current !== null) {
        clearTimeout(youAreOnTimerRef.current);
      }
    },
    [],
  );
  useEffect(() => {
    const watch = switchWatchRef.current;
    if (watch === null || watch.climbUuid !== climbUuid) {
      switchWatchRef.current = onOtherBoard
        ? { climbUuid, fromBoard: activeBoardName, lastBoard: activeBoardName, boardChangedAt: null, clearedAt: null }
        : null;
      return;
    }
    const now = Date.now();
    if (onOtherBoard) {
      watch.clearedAt = null;
      watch.fromBoard ??= activeBoardName;
      // The board half landing first: remember when, so the climb coming here
      // much later is not taken for the same switch.
      if (activeBoardName !== watch.lastBoard) {
        watch.boardChangedAt = activeBoardName !== null && activeBoardName !== watch.fromBoard ? now : null;
      }
      watch.lastBoard = activeBoardName;
      return;
    }
    watch.clearedAt ??= now;
    watch.lastBoard = activeBoardName;
    const landed = activeBoardName !== null && activeBoardName !== watch.fromBoard;
    // The window runs from whichever half came first.
    const boardHalfAt = landed ? watch.boardChangedAt : null;
    const firstHalfAt = boardHalfAt === null ? watch.clearedAt : Math.min(boardHalfAt, watch.clearedAt);
    const inTime = now - firstHalfAt <= SWITCH_LANDS_WITHIN_MS;
    // Still the board it was: wait for the new name, but not past the window.
    if (!landed) {
      if (!inTime) {
        switchWatchRef.current = null;
      }
      return;
    }
    switchWatchRef.current = null;
    if (!inTime) {
      return;
    }
    if (youAreOnTimerRef.current !== null) {
      clearTimeout(youAreOnTimerRef.current);
    }
    // Read at fire time, so a name that settles a moment later is the one said,
    // and a climb swiped away from in the meantime says nothing.
    youAreOnTimerRef.current = setTimeout(() => {
      youAreOnTimerRef.current = null;
      const board = activeBoardNameRef.current;
      if (board && climbUuidRef.current === climbUuid) {
        speakPolitely(t('playView.wallControl.youAreOn', { board }));
      }
    }, ANNOUNCE_DEBOUNCE_MS);
  }, [onOtherBoard, climbUuid, activeBoardName, speakPolitely, t]);

  useEffect(() => {
    if (liveRegionText === null) {
      return;
    }
    const handle = setTimeout(() => setLiveRegionText(null), LIVE_REGION_CLEAR_MS);
    return () => clearTimeout(handle);
  }, [liveRegionText]);

  return useMemo(
    () => ({ markLatchExit, suppressBrowseAnnouncement, noteBrowseNoticeSpoken, liveRegionText }),
    [markLatchExit, suppressBrowseAnnouncement, noteBrowseNoticeSpoken, liveRegionText],
  );
}
