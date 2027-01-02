import { useQueryClient } from '@tanstack/react-query';
import type { SessionDetail, SessionDetailTick, SessionFeedParticipant } from '@boardsesh/shared-schema';
import { useFocusEffect } from 'expo-router';
import { memo, useCallback, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { useAuthGeneration } from '../../../hooks/use-auth-generation';
import type { BetaLink } from '../../../lib/beta-video-url';
import { retryPosters } from '../../../lib/climb-videos/crew-posters';
import { betaOfSession, rowsOfSessionPage, type SessionBetaItem } from '../../../lib/climb-videos/session-page-videos';
import { isUnfinished, type ShownVideo } from '../../../lib/climb-videos/shown-video';
import { useGoneVideos } from '../../../lib/climb-videos/use-gone-videos';
import { renewSessionStills } from '../../../lib/graphql/hooks/use-session-page';
import { useToast } from '../../../providers/toast-provider';
import { openBetaLink } from '../../play-drawer/open-beta-link';
import { openVideo } from '../../video-player/open-video';
import { SessionBetaFeature } from './SessionBetaFeature';
import { SessionBetaShelf } from './SessionBetaShelf';

/** The videos of a session and its links, as the page shows them. */
export function useSessionBeta(session: Pick<SessionDetail, 'ticks' | 'videos'>): readonly SessionBetaItem[] {
  const gone = useGoneVideos();
  const rows = rowsOfSessionPage(session);
  const { ticks } = session;
  return useMemo(() => betaOfSession(rows, ticks, gone), [rows, ticks, gone]);
}

type SessionBetaProps = {
  sessionId: string;
  /** From `useSessionBeta`. */
  items: readonly SessionBetaItem[];
  participantById: ReadonlyMap<string, SessionFeedParticipant>;
  isMultiUser: boolean;
  onOpenClimb: (tick: SessionDetailTick) => void;
};

/** The videos of a session: a shelf of them, or one wide cover for the only one. Nothing without any. */
export const SessionBeta = memo(function SessionBeta({
  sessionId,
  items,
  participantById,
  isMultiUser,
  onOpenClimb,
}: SessionBetaProps) {
  const { t } = useTranslation('session');
  const { showToast } = useToast();
  const videos = useMemo(() => items.flatMap((item) => (item.kind === 'video' ? item.video : [])), [items]);

  const client = useQueryClient();
  const generation = useAuthGeneration();
  const renewStills = useCallback(
    () => renewSessionStills(client, generation, sessionId),
    [client, generation, sessionId],
  );
  // Back from a video or a climb, which can have taken longer than the links to the stills last.
  useFocusEffect(
    useCallback(() => {
      renewStills();
      retryPosters();
    }, [renewStills]),
  );

  const play = useCallback(
    (video: ShownVideo) =>
      openVideo({ video, list: { videos, from: { kind: 'session', sessionId } }, source: 'session' }),
    [videos, sessionId],
  );
  const openLink = useCallback(
    async (link: BetaLink) => {
      if (!(await openBetaLink(link))) {
        showToast(t('mobile.betaVideos.openError'), 'error');
      }
    },
    [showToast, t],
  );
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
          onOpenVideo={play}
          onOpenClimb={onOpenClimb}
          onPosterError={renewStills}
        />
      ) : (
        <SessionBetaShelf
          items={items}
          participantById={participantById}
          isMultiUser={isMultiUser}
          onPlayAll={videos.length > 1 ? () => play(firstToPlay) : null}
          onOpenVideo={play}
          onOpenLink={openLink}
          onOpenClimb={onOpenClimb}
          onPosterError={renewStills}
        />
      )}
    </>
  );
});
