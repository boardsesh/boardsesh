// The likes and comments of a log in a Logbook list, opened from its row's menu:
// the same thread the player opens (LogThreadSheet).

import type { AscentFeedItem } from '@boardsesh/graphql/operations';
import { useCallback, useMemo, useState, type ReactNode } from 'react';
import { usePrivacyCredentialScope, usePrivacyScopedState } from '../../hooks/use-privacy-scoped-state';
import { logExtras } from '../../lib/climb-videos/log-extras';
import { usePublicProfile } from '../../lib/graphql/hooks/use-social';
import { openSignIn } from '../../lib/routing/open-sign-in';
import { useScopedRouter } from '../../lib/routing/scoped-navigation';
import { tickToClimb } from '../../lib/tick-to-climb';
import { useAuth } from '../../providers/auth-provider';
import type { PlayLogbookRow } from '../climb-videos/use-play-logbook';
import type { PlayOwnLog } from '../climb-videos/open-log-videos';
import type { ClimberLog } from '../play-drawer/climbers/climber-log-model';
import { LogThreadSheet } from '../play-drawer/climbers/LogThreadSheet';
import { trackThreadOpened, type LogThreadTarget } from '../play-drawer/climbers/use-climbers-sheets';

type Climber = { displayName?: string | null; avatarUrl?: string | null } | null | undefined;

/** A log of a logbook in the shape the thread draws every log in. Null for one whose climb can't be drawn. */
export function logbookThreadTarget(ascent: AscentFeedItem, userId: string, climber: Climber): LogThreadTarget | null {
  // The thread says "graded it V4" where that is not the climb's own grade, so this one is the crowd's.
  const climb = tickToClimb({ ...ascent, difficultyName: ascent.consensusDifficultyName ?? ascent.difficultyName });
  if (!climb) {
    return null;
  }
  const extras = logExtras.get(ascent.uuid);
  const log: ClimberLog = {
    uuid: ascent.uuid,
    userId,
    userDisplayName: climber?.displayName ?? null,
    userAvatarUrl: climber?.avatarUrl ?? null,
    climbUuid: ascent.climbUuid,
    angle: ascent.angle,
    isMirror: ascent.isMirror,
    status: ascent.status,
    attemptCount: ascent.attemptCount,
    quality: ascent.quality,
    effectiveQuality: ascent.effectiveQuality,
    difficulty: ascent.difficulty,
    comment: ascent.comment,
    climbedAt: ascent.climbedAt,
    upvotes: extras?.likeCount,
    commentCount: extras?.commentCount,
    userVote: extras?.viewerLiked ? 1 : 0,
  };
  return { log, climb, boardName: ascent.boardType, angle: ascent.angle };
}

export function useLogbookSocial(
  userId: string | undefined,
  /** Their own logbook: the video of the log goes on with the next one there. */
  onPlayVideos?: PlayLogbookRow,
): {
  openSocial: (ascent: AscentFeedItem) => void;
  overlay: ReactNode;
} {
  const router = useScopedRouter();
  const { isAuthenticated } = useAuth();
  const scope = usePrivacyCredentialScope();
  const [ascent, setAscent] = usePrivacyScopedState<AscentFeedItem>(null);
  // Kept once it opened, so it can slide away. Until then a logbook has nothing of it.
  const [isMounted, setMounted] = useState(false);
  const { data: climber } = usePublicProfile(userId, ascent !== null);
  const target = useMemo(
    () => (ascent && userId ? logbookThreadTarget(ascent, userId, climber) : null),
    [ascent, userId, climber],
  );

  const openSocial = useCallback(
    (opened: AscentFeedItem) => {
      const opens = userId ? logbookThreadTarget(opened, userId, null) : null;
      if (opens) {
        setMounted(true);
        setAscent(opened);
        trackThreadOpened(opens.log, 'logbook');
      }
    },
    [userId, setAscent],
  );
  const close = useCallback(() => setAscent(null), [setAscent]);
  const openProfile = useCallback(
    (climberId: string) => router.push({ pathname: '/users/[userId]', params: { userId: climberId } }),
    [router],
  );
  const playOwn = useMemo<PlayOwnLog | undefined>(
    () => (onPlayVideos && ascent ? (_log, videos) => onPlayVideos(ascent, videos) : undefined),
    [onPlayVideos, ascent],
  );
  const signIn = useCallback(() => openSignIn(router, 'root'), [router]);

  return {
    openSocial,
    overlay: isMounted ? (
      <LogThreadSheet
        key={scope}
        target={target}
        isAuthenticated={isAuthenticated}
        onClose={close}
        onOpenProfile={openProfile}
        onSignIn={signIn}
        playOwn={playOwn}
      />
    ) : null,
  };
}
