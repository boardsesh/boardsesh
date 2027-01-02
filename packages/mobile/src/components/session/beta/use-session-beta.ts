import { useQueryClient } from '@tanstack/react-query';
import type { SessionDetail } from '@boardsesh/shared-schema';
import { useCallback, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { useAuthGeneration } from '../../../hooks/use-auth-generation';
import type { BetaLink } from '../../../lib/beta-video-url';
import { betaOfSession, rowsOfSessionPage, type SessionBetaItem } from '../../../lib/climb-videos/session-page-videos';
import type { ShownVideo } from '../../../lib/climb-videos/shown-video';
import { useGoneVideos } from '../../../lib/climb-videos/use-gone-videos';
import { renewSessionStills } from '../../../lib/graphql/hooks/use-session-page';
import { useToast } from '../../../providers/toast-provider';
import { openBetaLink } from '../../play-drawer/open-beta-link';
import { openVideo } from '../../video-player/open-video';

const NO_TICKS: SessionDetail['ticks'] = [];

/** The videos of a session and its links, as the page shows them. None while it loads. */
export function useSessionBeta(
  session: Pick<SessionDetail, 'ticks' | 'videos'> | null | undefined,
): readonly SessionBetaItem[] {
  const gone = useGoneVideos();
  const rows = rowsOfSessionPage(session);
  const ticks = session?.ticks ?? NO_TICKS;
  return useMemo(() => betaOfSession(rows, ticks, gone), [rows, ticks, gone]);
}

/** The same by the log they are on, for the climbs further down. */
export function stillsByTick(items: readonly SessionBetaItem[]): ReadonlyMap<string, readonly SessionBetaItem[]> {
  const byTick = new Map<string, SessionBetaItem[]>();
  for (const item of items) {
    if (item.tick) {
      byTick.set(item.tick.uuid, [...(byTick.get(item.tick.uuid) ?? []), item]);
    }
  }
  return byTick;
}

export const videosOf = (items: readonly SessionBetaItem[]): ShownVideo[] =>
  items.flatMap((item) => (item.kind === 'video' ? item.video : []));

/** What a still of the page does, wherever it stands. */
export type SessionVideoActions = {
  /** Plays it in our own player, where a swipe goes on to the other videos of the session. */
  onOpenVideo: (video: ShownVideo) => void;
  onOpenLink: (link: BetaLink) => void;
  /** Asks for new links to the stills: one did not load, or the page comes back after a while. */
  onPosterError: () => void;
};

export function useSessionVideoActions(sessionId: string, items: readonly SessionBetaItem[]): SessionVideoActions {
  const { t } = useTranslation('session');
  const { showToast } = useToast();
  const client = useQueryClient();
  const generation = useAuthGeneration();
  const videos = useMemo(() => videosOf(items), [items]);
  const onOpenVideo = useCallback(
    (video: ShownVideo) =>
      openVideo({ video, list: { videos, from: { kind: 'session', sessionId } }, source: 'session' }),
    [videos, sessionId],
  );
  const onOpenLink = useCallback(
    async (link: BetaLink) => {
      if (!(await openBetaLink(link))) {
        showToast(t('mobile.betaVideos.openError'), 'error');
      }
    },
    [showToast, t],
  );
  const onPosterError = useCallback(
    () => renewSessionStills(client, generation, sessionId),
    [client, generation, sessionId],
  );
  return useMemo(() => ({ onOpenVideo, onOpenLink, onPosterError }), [onOpenVideo, onOpenLink, onPosterError]);
}
