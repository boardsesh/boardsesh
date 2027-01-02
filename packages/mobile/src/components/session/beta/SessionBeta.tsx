import type { SessionDetailTick, SessionFeedParticipant } from '@boardsesh/shared-schema';
import { useFocusEffect } from 'expo-router';
import { memo, useCallback } from 'react';
import { retryPosters } from '../../../lib/climb-videos/crew-posters';
import type { SessionBetaItem } from '../../../lib/climb-videos/session-page-videos';
import { isUnfinished } from '../../../lib/climb-videos/shown-video';
import { SessionBetaFeature } from './SessionBetaFeature';
import { SessionBetaShelf } from './SessionBetaShelf';
import { videosOf, type SessionVideoActions } from './use-session-beta';

type SessionBetaProps = SessionVideoActions & {
  /** From `useSessionBeta`. */
  items: readonly SessionBetaItem[];
  participantById: ReadonlyMap<string, SessionFeedParticipant>;
  isMultiUser: boolean;
  onOpenClimb: (tick: SessionDetailTick) => void;
};

/** The videos of a session: a shelf of them, or one wide cover for the only one. Nothing without any. */
export const SessionBeta = memo(function SessionBeta({
  items,
  participantById,
  isMultiUser,
  onOpenVideo,
  onOpenLink,
  onPosterError,
  onOpenClimb,
}: SessionBetaProps) {
  // Back from a video or a climb, which can have taken longer than the links to the stills last.
  useFocusEffect(
    useCallback(() => {
      onPosterError();
      retryPosters();
    }, [onPosterError]),
  );
  const videos = videosOf(items);
  const [first] = items;
  // The climber's own comes first also while nobody else can see it. That is no start for all of them.
  const firstToPlay = videos.find((video) => !isUnfinished(video)) ?? videos[0];
  if (!first) {
    return null;
  }
  const only = items.length === 1 && first.kind === 'video' && first.tick ? { item: first, tick: first.tick } : null;
  return (
    <>
      {only ? (
        <SessionBetaFeature
          {...only}
          climber={participantById.get(only.tick.userId) ?? null}
          isMultiUser={isMultiUser}
          onOpenVideo={onOpenVideo}
          onOpenClimb={onOpenClimb}
          onPosterError={onPosterError}
        />
      ) : (
        <SessionBetaShelf
          items={items}
          participantById={participantById}
          isMultiUser={isMultiUser}
          onPlayAll={videos.length > 1 ? () => onOpenVideo(firstToPlay) : null}
          onOpenVideo={onOpenVideo}
          onOpenLink={onOpenLink}
          onOpenClimb={onOpenClimb}
          onPosterError={onPosterError}
        />
      )}
    </>
  );
});
