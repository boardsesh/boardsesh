import type { RecapOpenSource } from '@boardsesh/analytics';
import {
  buildRecapPages,
  buildYearRecapPages,
  createLocalCalendar,
  type ProfileSummary,
  type RecapBenchmarksInput,
} from '@boardsesh/profile-stats';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useGradeFormat } from '../../../hooks/use-grade-format';
import { useReduceMotion } from '../../../hooks/use-reduce-motion';
import { useScreenReaderEnabled } from '../../../hooks/use-screen-reader-enabled';
import { nowMs } from '../../../lib/clock';
import { useProfile } from '../../../lib/graphql/hooks';
import { usePrivacySettings } from '../../../lib/graphql/hooks/use-privacy';
import {
  RECAP_BENCHMARKS_WAIT_MS,
  recapBenchmarkPeriod,
  useRecapBenchmarks,
  useWaitElapsed,
} from '../../../lib/profile-benchmarks/use-recap-benchmarks';
import { profileScopeKey, useProfileScope } from '../../../lib/profile-scope-store';
import type { RecapStoryIdentity } from '../../../lib/profile-summary/profile-summary-analytics';
import { profileSummaryTimeZone, useProfileSummary } from '../../../lib/profile-summary/use-profile-summary';
import { useRecapShare, type RecapShareSpan } from '../../../lib/profile-summary/use-recap-share';
import { everyBoardYearScope, scopeShowsYear } from '../../../lib/profile-summary/year-recap-promo';
import { useAuth } from '../../../providers/auth-provider';
import { useFeatureFlagsResolved, useProfileSummaryEnabled } from '../../../providers/feature-flags-provider';
import { StoryStatusView } from '../../story-player/StoryStatusView';
import { useAppActive } from '../../story-player/use-app-active';
import { useStoryPlayer } from '../../story-player/use-story-player';
import type { TopSendCardItem } from '../TopSendsShelf';
import { useProfileFormat } from '../use-profile-format';
import { recapRouteGate, recapYearParam } from './recap-route-gate';
import { recapTitle, type RecapFormat } from './recap-page-text';
import { RecapPlayerView } from './RecapPlayerView';
import { useRecapPlayedOnExit } from './use-recap-played';
import { yearRecapTitle, type StoryRecapPage } from './year-recap-page-text';

/** One recap as it opened: the story never changes under the climber watching it. */
type RecapSnapshot = {
  summary: ProfileSummary;
  pages: StoryRecapPage[];
  art: readonly TopSendCardItem[];
};

type RecapOpening = { kind: 'none' } | { kind: 'wait' } | { kind: 'play'; snapshot: RecapSnapshot };
const NOTHING_TO_PLAY: RecapOpening = { kind: 'none' };
const WAITING_FOR_BENCHMARKS: RecapOpening = { kind: 'wait' };

/** The story a summary tells, with the benchmarks page when `benchmarks` holds one. Null when it tells none. */
function snapshotOf(
  summary: ProfileSummary,
  yearToPlay: number | null,
  art: { recapTopSend: TopSendCardItem | null; yearRecapTopSends: readonly TopSendCardItem[] },
  benchmarks: RecapBenchmarksInput | null,
): RecapSnapshot | null {
  // Today in the zone the summary was read in: a month or year in progress marks what is to come.
  const today = createLocalCalendar(summary.scope.timeZone).dateOf(nowMs());
  if (yearToPlay !== null) {
    const yearPages =
      summary.yearRecap?.year === yearToPlay
        ? buildYearRecapPages(summary.yearRecap, summary.scope, today, benchmarks)
        : [];
    return yearPages.length > 0 ? { summary, pages: yearPages, art: art.yearRecapTopSends } : null;
  }
  const pages = buildRecapPages(summary.recap, summary, today, benchmarks);
  return pages.length > 0 ? { summary, pages, art: art.recapTopSend ? [art.recapTopSend] : NO_ART } : null;
}

/** What the story is, for its title, its share card and its `Recap Played`. */
function storyOf(snapshot: RecapSnapshot, format: RecapFormat) {
  const { summary, pages } = snapshot;
  const [first] = pages;
  if (first?.kind === 'yearSends') {
    return {
      story: { period: 'year', kind: 'full' } satisfies RecapStoryIdentity,
      span: { year: first.year } satisfies RecapShareSpan,
      title: yearRecapTitle(first.year, first.soFar, format),
    };
  }
  // `soFar` is a short month: that month's own sends, told without the weeks.
  const kind = summary.recap?.kind ?? 'full';
  const month = summary.recap?.month ?? '';
  return {
    story: { period: 'month', kind } satisfies RecapStoryIdentity,
    span: { month } satisfies RecapShareSpan,
    title: recapTitle(month, format),
  };
}

/** One recap, played: the player, its share flow and its one `Recap Played`. */
function RecapPlayerReady({
  snapshot,
  onClose,
  source,
}: {
  snapshot: RecapSnapshot;
  onClose: () => void;
  source: RecapOpenSource | null;
}) {
  const { summary, pages, art } = snapshot;
  const format = useProfileFormat();
  const reduceMotion = useReduceMotion();
  const screenReader = useScreenReaderEnabled();
  const appActive = useAppActive();
  const isPrivate = usePrivacySettings().data?.isPrivate === true;
  const { story, span, title } = storyOf(snapshot, format);
  const share = useRecapShare({
    span,
    timeZone: summary.scope.timeZone,
    boardType: summary.scope.boardType,
    story,
    title,
  });
  const player = useStoryPlayer({
    pageCount: pages.length,
    paused: screenReader || !appActive || share.sharing,
  });

  useRecapPlayedOnExit(story, player.state.viewed, player.state.completed, source);

  const shareControls = useMemo(
    () =>
      pages.some((page) => (page.kind === 'share' || page.kind === 'yearShare') && page.shareable)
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
  /** The link's `year` param, if it named one: the year's story instead of the month's. */
  linkYear?: string | null;
  /** `push` when the year recap push opened it: that year on every board, as the push counted. */
  source?: RecapOpenSource | null;
};

/**
 * The signed-in climber's recap: the month the Profile focuses on, or, for a link naming a year,
 * that year's story. Both read the same `profileSummary` answer the Profile or its year card
 * read (same query key, so it comes from the cache), cut into story pages, plus one
 * `profileBenchmarks` read for the story's period: its benchmarks page, when it answers within
 * RECAP_BENCHMARKS_WAIT_MS of the summary. A deep link with the flag off, signed out, naming
 * someone else or a year no recap can cover closes before anything is fetched.
 */
export function ProfileRecapPlayer({ onClose, linkUserId, linkYear = null, source = null }: ProfileRecapPlayerProps) {
  const { t } = useProfileFormat();
  const flagsResolved = useFeatureFlagsResolved();
  const enabled = useProfileSummaryEnabled();
  const auth = useAuth();
  const allowed = flagsResolved && enabled && !auth.isLoading && auth.isAuthenticated;
  const { data: profile } = useProfile({ enabled: allowed });
  const userId = profile?.id;
  // Today in the device's zone: the year a link may name ends at the current one.
  const deviceToday = createLocalCalendar(profileSummaryTimeZone()).dateOf(nowMs());
  const currentYear = Number(deviceToday.slice(0, 4));
  const year = recapYearParam(linkYear, currentYear);
  const gate = recapRouteGate({
    flagsResolved,
    enabled,
    authLoading: auth.isLoading,
    authenticated: auth.isAuthenticated,
    linkUserId,
    ownUserId: userId ?? null,
    year,
  });
  const [profileScope] = useProfileScope(profileScopeKey('self', userId ?? ''));
  const yearToPlay = typeof year === 'number' ? year : null;
  // A year the Profile already shows plays on its board; any other year plays on every board,
  // the year card's question. The push counted every board, so it always plays every board.
  const scope = useMemo(
    () =>
      yearToPlay === null || (source !== 'push' && scopeShowsYear(profileScope, yearToPlay, currentYear))
        ? profileScope
        : everyBoardYearScope(yearToPlay, currentYear),
    [profileScope, yearToPlay, currentYear, source],
  );
  const { summary, recapTopSend, yearRecapTopSends, isCurrent, query } = useProfileSummary({
    userId,
    scope,
    mode: 'self',
    enabled: gate === 'open',
  });
  const { gradeFormat } = useGradeFormat();
  const ready = gate === 'open' && isCurrent && summary !== null;
  const benchmarkPeriod = recapBenchmarkPeriod({
    year: yearToPlay,
    scope,
    summary: ready ? summary : null,
    deviceToday,
  });
  const benchmarks = useRecapBenchmarks({
    userId,
    scope: { boardType: scope.boardType, layoutId: scope.layoutId },
    period: benchmarkPeriod,
    enabled: gate === 'open',
  });
  // Ready summary, benchmarks still out: wait a moment, then play without their page.
  const benchmarksLate = useWaitElapsed(ready && !benchmarks.settled, RECAP_BENCHMARKS_WAIT_MS);
  const benchmarksDecided = benchmarks.settled || benchmarksLate;

  const closed = useRef(false);
  useEffect(() => {
    if (gate === 'close' && !closed.current) {
      closed.current = true;
      onClose();
    }
  }, [gate, onClose]);

  const benchmarkFacts = benchmarks.data;
  const opening = useMemo<RecapOpening>(() => {
    if (!ready || !summary) {
      return NOTHING_TO_PLAY;
    }
    const art = { recapTopSend, yearRecapTopSends };
    if (!benchmarksDecided) {
      // A summary that tells no story has nothing to wait for.
      return snapshotOf(summary, yearToPlay, art, null) ? WAITING_FOR_BENCHMARKS : NOTHING_TO_PLAY;
    }
    const story = snapshotOf(summary, yearToPlay, art, { facts: benchmarkFacts, gradeFormat });
    return story ? { kind: 'play', snapshot: story } : NOTHING_TO_PLAY;
  }, [ready, summary, benchmarksDecided, benchmarkFacts, gradeFormat, recapTopSend, yearRecapTopSends, yearToPlay]);
  const live = opening.kind === 'play' ? opening.snapshot : null;
  // The first answer that can play is kept: a refetch never restarts or reshapes the story.
  const [snapshot, setSnapshot] = useState<RecapSnapshot | null>(null);
  if (snapshot === null && live !== null) {
    setSnapshot(live);
  }
  const playing = snapshot ?? live;

  if (playing) {
    return <RecapPlayerReady snapshot={playing} onClose={onClose} source={source} />;
  }
  const waiting = gate !== 'open' || query.isPending || (query.isFetching && !isCurrent) || opening.kind === 'wait';
  return (
    <StoryStatusView
      closeLabel={t('mobile.profileSummary.recap.close')}
      onClose={onClose}
      message={waiting ? null : t('mobile.profileSummary.recap.unavailable')}
    />
  );
}

const NO_ART: readonly TopSendCardItem[] = [];
