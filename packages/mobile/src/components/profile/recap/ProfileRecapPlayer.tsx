import { buildRecapPages, createLocalCalendar, type ProfileSummary, type RecapPage } from '@boardsesh/profile-stats';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useReduceMotion } from '../../../hooks/use-reduce-motion';
import { useScreenReaderEnabled } from '../../../hooks/use-screen-reader-enabled';
import { nowMs } from '../../../lib/clock';
import { useProfile } from '../../../lib/graphql/hooks';
import { usePrivacySettings } from '../../../lib/graphql/hooks/use-privacy';
import { profileScopeKey, useProfileScope } from '../../../lib/profile-scope-store';
import { useProfileSummary } from '../../../lib/profile-summary/use-profile-summary';
import { useRecapShare } from '../../../lib/profile-summary/use-recap-share';
import { useAuth } from '../../../providers/auth-provider';
import { useFeatureFlagsResolved, useProfileSummaryEnabled } from '../../../providers/feature-flags-provider';
import { StoryStatusView } from '../../story-player/StoryStatusView';
import { useAppActive } from '../../story-player/use-app-active';
import { useStoryPlayer } from '../../story-player/use-story-player';
import type { TopSendCardItem } from '../TopSendsShelf';
import { useProfileFormat } from '../use-profile-format';
import { recapRouteGate } from './recap-route-gate';
import { recapTitle } from './recap-page-text';
import { RecapPlayerView } from './RecapPlayerView';
import { useRecapPlayedOnExit } from './use-recap-played';

/** One recap as it opened: the story never changes under the climber watching it. */
type RecapSnapshot = {
  summary: ProfileSummary;
  pages: RecapPage[];
  art: TopSendCardItem | null;
};

/** One recap, played: the player, its share flow and its one `Recap Played`. */
function RecapPlayerReady({ snapshot, onClose }: { snapshot: RecapSnapshot; onClose: () => void }) {
  const { summary, pages, art } = snapshot;
  const format = useProfileFormat();
  const recap = summary.recap;
  const kind = recap?.kind ?? 'soFar';
  const month = recap?.month ?? '';
  const reduceMotion = useReduceMotion();
  const screenReader = useScreenReaderEnabled();
  const appActive = useAppActive();
  const isPrivate = usePrivacySettings().data?.isPrivate === true;
  const title = recapTitle(kind, month, format);
  const share = useRecapShare({
    month,
    timeZone: summary.scope.timeZone,
    boardType: summary.scope.boardType,
    kind,
    title,
  });
  const player = useStoryPlayer({
    pageCount: pages.length,
    paused: screenReader || !appActive || share.sharing,
  });

  useRecapPlayedOnExit(kind, player.state.viewed, player.state.completed);

  const shareControls = useMemo(
    () =>
      pages.some((page) => page.kind === 'share' && page.shareable)
        ? { available: share.available, sharing: share.sharing, error: share.error, onShare: share.share }
        : null,
    [pages, share.available, share.sharing, share.error, share.share],
  );

  return (
    <RecapPlayerView
      pages={pages}
      title={title}
      player={player}
      format={format}
      art={art}
      reduceMotion={reduceMotion}
      screenReader={screenReader}
      share={shareControls}
      isPrivate={isPrivate}
      onClose={onClose}
    />
  );
}

export type ProfileRecapPlayerProps = {
  onClose: () => void;
  /** The link's `userId` param, if it named one: the route only plays your own recap. */
  linkUserId: string | null;
};

/**
 * The signed-in climber's recap for the scope the Profile shows: the same `profileSummary` answer
 * (same query key, so it comes from the cache), cut into story pages. A deep link with the flag
 * off, signed out or naming someone else closes before anything is fetched.
 */
export function ProfileRecapPlayer({ onClose, linkUserId }: ProfileRecapPlayerProps) {
  const { t } = useProfileFormat();
  const flagsResolved = useFeatureFlagsResolved();
  const enabled = useProfileSummaryEnabled();
  const auth = useAuth();
  const allowed = flagsResolved && enabled && !auth.isLoading && auth.isAuthenticated;
  const { data: profile } = useProfile({ enabled: allowed });
  const userId = profile?.id;
  const gate = recapRouteGate({
    flagsResolved,
    enabled,
    authLoading: auth.isLoading,
    authenticated: auth.isAuthenticated,
    linkUserId,
    ownUserId: userId ?? null,
  });
  const [scope] = useProfileScope(profileScopeKey('self', userId ?? ''));
  const { summary, recapTopSend, isCurrent, query } = useProfileSummary({
    userId,
    scope,
    mode: 'self',
    enabled: gate === 'open',
  });

  const closed = useRef(false);
  useEffect(() => {
    if (gate === 'close' && !closed.current) {
      closed.current = true;
      onClose();
    }
  }, [gate, onClose]);

  const live = useMemo<RecapSnapshot | null>(() => {
    if (gate !== 'open' || !isCurrent || !summary) {
      return null;
    }
    // Today in the zone the summary was read in: a month in progress marks its weeks to come.
    const today = createLocalCalendar(summary.scope.timeZone).dateOf(nowMs());
    const pages = buildRecapPages(summary.recap, summary, today);
    return pages.length > 0 ? { summary, pages, art: recapTopSend } : null;
  }, [gate, isCurrent, summary, recapTopSend]);
  // The first answer that can play is kept: a refetch never restarts or reshapes the story.
  const [snapshot, setSnapshot] = useState<RecapSnapshot | null>(null);
  if (snapshot === null && live !== null) {
    setSnapshot(live);
  }
  const playing = snapshot ?? live;

  if (playing) {
    return <RecapPlayerReady snapshot={playing} onClose={onClose} />;
  }
  const waiting = gate !== 'open' || query.isPending || (query.isFetching && !isCurrent);
  return (
    <StoryStatusView
      closeLabel={t('mobile.profileSummary.recap.close')}
      onClose={onClose}
      message={waiting ? null : t('mobile.profileSummary.recap.unavailable')}
    />
  );
}
