import { useCallback, useEffect, useRef, useState } from 'react';
import { router } from 'expo-router';
import { climbLaterIntroResolved, climbLaterIntroShown, type ClimbLaterIntroChoice } from '@boardsesh/analytics';
import { track } from '../../lib/analytics';
import { markClimbLaterIntroSeen } from '../../lib/climb-later/climb-later-intro-install';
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

/**
 * The introduction's sheet. It counts as seen once it is on screen, or closed
 * on its way there, and never before: a climber who closes the app first is
 * still owed it.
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

  const handleFullyDismissed = useCallback(() => {
    onGone();
    // Only now: a page pushed under a sheet that is still going down can leave
    // iOS with neither on screen.
    if (opensList.current) {
      opensList.current = false;
      router.push(smartPlaylistHref('CLIMB_LATER', 'intro'), { withAnchor: true });
    }
  }, [onGone]);

  const handleDisplaced = useCallback(() => {
    resolve('replaced');
    onGone();
  }, [onGone, resolve]);

  return (
    <ModalSheet
      visible={isVisible}
      scrollable
      snapPoints={MEDIUM_LARGE_SNAP_POINTS}
      accessibilityLabel={title}
      onPresented={noteShown}
      onClose={close}
      onDisplaced={handleDisplaced}
      onFullyDismissed={handleFullyDismissed}
      header={<ClimbLaterIntroTopBar onClose={close} onSeeList={seeList} />}
    >
      <ClimbLaterIntroView content={content} />
    </ModalSheet>
  );
}
