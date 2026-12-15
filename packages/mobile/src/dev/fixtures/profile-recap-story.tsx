// The monthly recap story for stories: the real page builder over the Profile story fixtures,
// through the same `RecapPlayerView` the route renders. The clock is held, so a capture shows one
// page; the climber's taps still move it on.
import type { ProfileBenchmarksData } from '@boardsesh/graphql/operations';
import { buildRecapPages, type RecapPageKind } from '@boardsesh/profile-stats';
import { useEffect, useMemo } from 'react';
import type { RecapShareControls } from '../../components/profile/recap/RecapClosingPage';
import { recapTitle } from '../../components/profile/recap/recap-page-text';
import { RecapPlayerView } from '../../components/profile/recap/RecapPlayerView';
import { useStoryPlayer } from '../../components/story-player/use-story-player';
import { useProfileFormat } from '../../components/profile/use-profile-format';
import { useGradeFormat } from '../../hooks/use-grade-format';
import type { RecapShareError } from '../../lib/profile-summary/use-recap-share';
import type { StoryRenderControls } from '../stories/types';
import type { ProfileStoryFixture } from './profile-summary-data';
import { PROFILE_STORY_TODAY } from './profile-summary-facts';
import { recapStoryArtCount, useRecapStoryThumbnail } from './recap-story-art';

export type RecapStoryOptions = {
  /** The page on screen. Missing from the arc fails the story. */
  page: RecapPageKind;
  /** The viewer's local date; defaults to the fixtures' today (13 December, a month in progress). */
  today?: string;
  /** A share in flight: the top bar's Share shows its spinner. */
  sharing?: boolean;
  /** Draws the top climb's words alone, as when its board art cannot be joined. */
  withoutArt?: boolean;
  reduceMotion?: boolean;
  isPrivate?: boolean;
  shareError?: RecapShareError;
  /** The month's `profileBenchmarks` answer: a benchmarks page when it has a first send. */
  benchmarks?: ProfileBenchmarksData;
};

const noop = () => {};

export function RecapStory({
  fixture,
  options,
  onReady,
  onError,
}: { fixture: ProfileStoryFixture; options: RecapStoryOptions } & StoryRenderControls) {
  const format = useProfileFormat();
  const { gradeFormat } = useGradeFormat();
  const { summary } = fixture;
  const today = options.today ?? PROFILE_STORY_TODAY;
  const { benchmarks } = options;
  const pages = useMemo(
    () => buildRecapPages(summary.recap, summary, today, benchmarks ? { facts: benchmarks, gradeFormat } : null),
    [summary, today, benchmarks, gradeFormat],
  );
  const index = pages.findIndex((page) => page.kind === options.page);
  const player = useStoryPlayer({ pageCount: pages.length, initialIndex: Math.max(0, index), paused: true });
  const art = useMemo(
    () => (options.withoutArt || !fixture.recapTopSend ? [] : [fixture.recapTopSend]),
    [options.withoutArt, fixture.recapTopSend],
  );
  const artCount = recapStoryArtCount(pages[player.state.index], art);

  useEffect(() => {
    if (index === -1) {
      onError(new Error(`The recap has no ${options.page} page`));
    } else if (artCount === 0) {
      onReady();
    }
  }, [index, options.page, artCount, onReady, onError]);
  const Thumbnail = useRecapStoryThumbnail(artCount, onReady, onError);

  const recap = summary.recap;
  const shareable = pages.some((page) => page.kind === 'share' && page.shareable);
  const share = useMemo<RecapShareControls | null>(
    () =>
      shareable
        ? { available: true, sharing: options.sharing ?? false, error: options.shareError ?? null, onShare: noop }
        : null,
    [shareable, options.sharing, options.shareError],
  );

  return (
    <RecapPlayerView
      pages={pages}
      title={recap ? recapTitle(recap.month, format) : ''}
      player={player}
      format={format}
      art={art}
      Thumbnail={Thumbnail}
      reduceMotion={options.reduceMotion ?? false}
      screenReader={false}
      // A capture shows each page as it lands: final numbers, bars at full length.
      animate={false}
      share={share}
      isPrivate={options.isPrivate ?? false}
      onClose={noop}
    />
  );
}
