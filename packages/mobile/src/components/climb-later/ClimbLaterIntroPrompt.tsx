import { useCallback, useEffect, useRef, useState } from 'react';
import { router } from 'expo-router';
import { climbLaterIntroResolved, climbLaterIntroShown, type ClimbLaterIntroChoice } from '@boardsesh/analytics';
import { track } from '../../lib/analytics';
import { markClimbLaterIntroSeen, noteClimbLaterIntroUnseen } from '../../lib/climb-later/climb-later-intro-state';
import type { ClimbLaterIntroContent } from '../../lib/climb-later/climb-later-intro-rule';
import { smartPlaylistHref } from '../../lib/smart-playlists';
import { ModalSheet } from '../ModalSheet';
import { MEDIUM_LARGE_SNAP_POINTS } from '../sheet-snap-points';
import { ClimbLaterIntroTopBar, ClimbLaterIntroView, useClimbLaterIntroTitle } from './ClimbLaterIntroView';

export type ClimbLaterIntroPromptProps = {
  userId: string;
  /** What it says, fixed when it opens: a line that changed while it is read would be worse than a stale one. */
  content: ClimbLaterIntroContent;
  /** It is gone: seen, or pushed aside before anybody could see it. */
  onGone: () => void;
};

/** How long the phone gets to put the sheet up. */
export const CLIMB_LATER_INTRO_PRESENT_MS = 4000;

/**
 * The introduction's sheet. It counts as seen once it is on screen, or when one
 * of its buttons is tapped, and never before: a climber who closes the app first
 * is still owed it.
 *
 * The phone can refuse a sheet without a word, when something else is already
 * presented from the app's own window. `onPresented` needs the size SwiftUI gives
 * the sheet's content (a sheet with a header and no footer has none of its own),
 * so a refused sheet never counts. It is taken down again, or the app would think
 * a sheet is open for as long as it runs. The gate tries twice in a launch.
 */
export function ClimbLaterIntroPrompt({ userId, content, onGone }: ClimbLaterIntroPromptProps) {
  const [isVisible, setVisible] = useState(true);
  const title = useClimbLaterIntroTitle(content);
  const isShown = useRef(false);
  const isResolved = useRef(false);
  const opensList = useRef(false);

  const noteShown = useCallback(() => {
    if (isShown.current) {
      return;
    }
    isShown.current = true;
    markClimbLaterIntroSeen(userId);
    const { name, properties } = climbLaterIntroShown(
      content.kind === 'counted'
        ? { favorites: 'counted', climbs: content.climbs }
        : { favorites: content.kind, climbs: null },
    );
    track(name, properties);
  }, [content, userId]);

  const resolve = useCallback((choice: ClimbLaterIntroChoice) => {
    if (!isShown.current || isResolved.current) {
      return;
    }
    isResolved.current = true;
    const { name, properties } = climbLaterIntroResolved(choice);
    track(name, properties);
  }, []);

  // Signing out takes the sheet down with no close of its own.
  useEffect(() => () => resolve('replaced'), [resolve]);

  useEffect(() => {
    const timer = setTimeout(() => {
      if (!isShown.current) {
        setVisible(false);
      }
    }, CLIMB_LATER_INTRO_PRESENT_MS);
    return () => clearTimeout(timer);
  }, []);

  // Swiped away, or dropped by the phone before anybody saw it, which says nothing.
  const handleClosedByPhone = useCallback(() => {
    resolve('closed');
    setVisible(false);
  }, [resolve]);

  const close = useCallback(() => {
    noteShown();
    resolve('closed');
    setVisible(false);
  }, [noteShown, resolve]);

  const seeList = useCallback(() => {
    noteShown();
    resolve('see_list');
    opensList.current = true;
    setVisible(false);
  }, [noteShown, resolve]);

  const leave = useCallback(() => {
    if (!isShown.current) {
      noteClimbLaterIntroUnseen(userId);
    }
    onGone();
  }, [onGone, userId]);

  const handleFullyDismissed = useCallback(() => {
    leave();
    // Only now: a page pushed under a sheet that is still going down can leave
    // iOS with neither on screen.
    if (opensList.current) {
      opensList.current = false;
      router.push(smartPlaylistHref('CLIMB_LATER', 'intro'), { withAnchor: true });
    }
  }, [leave]);

  const handleDisplaced = useCallback(() => {
    resolve('replaced');
    leave();
  }, [leave, resolve]);

  return (
    <ModalSheet
      visible={isVisible}
      scrollable
      snapPoints={MEDIUM_LARGE_SNAP_POINTS}
      accessibilityLabel={title}
      onPresented={noteShown}
      onClose={handleClosedByPhone}
      onDisplaced={handleDisplaced}
      onFullyDismissed={handleFullyDismissed}
      header={<ClimbLaterIntroTopBar onClose={close} onSeeList={seeList} />}
    >
      <ClimbLaterIntroView content={content} />
    </ModalSheet>
  );
}
