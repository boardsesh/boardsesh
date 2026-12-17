// The year recap story for stories: the real page builder over the year fixtures, through the
// same `RecapPlayerView` the route renders. The clock is held, so a capture shows one page; the
// climber's taps still move it on.
import type { ProfileBenchmarksData } from '@boardsesh/graphql/operations';
import { buildYearRecapPages, type YearRecapPageKind } from '@boardsesh/profile-stats';
import { useEffect, useMemo } from 'react';
import type { RecapShareControls } from '../../components/profile/recap/RecapClosingPage';
import { RecapPlayerView } from '../../components/profile/recap/RecapPlayerView';
import { yearRecapTitle } from '../../components/profile/recap/year-recap-page-text';
import { useProfileFormat } from '../../components/profile/use-profile-format';
import { useStoryPlayer } from '../../components/story-player/use-story-player';
import { useGradeFormat } from '../../hooks/use-grade-format';
import type { RecapShareError } from '../../lib/profile-summary/use-recap-share';
import type { StoryRenderControls } from '../stories/types';
import type { YearRecapStoryFixture } from './profile-year-recap-data';
import { recapStoryArtCount, useRecapStoryThumbnail } from './recap-story-art';

export type YearRecapStoryOptions = {
  /** The page on screen. Missing from the arc fails the story. */
  page: YearRecapPageKind;
  /** A share in flight: the top bar's Share shows its spinner. */
  sharing?: boolean;
  /** Draws the top climbs' words alone, as when their board art cannot be joined. */
  withoutArt?: boolean;
  reduceMotion?: boolean;
  isPrivate?: boolean;
  shareError?: RecapShareError;
  /** The year's `profileBenchmarks` answer: a benchmarks page when it has a first send. */
  benchmarks?: ProfileBenchmarksData;
};

const noop = () => {};

export function YearRecapStory({
  fixture,
  options,
  onReady,
  onError,
  videoPlaying,
}: { fixture: YearRecapStoryFixture; options: YearRecapStoryOptions } & StoryRenderControls) {
  const format = useProfileFormat();
  const { gradeFormat } = useGradeFormat();
  const { summary, today } = fixture;
  const { benchmarks } = options;
  const pages = useMemo(
    () =>
      buildYearRecapPages(
        summary.yearRecap,
        summary.scope,
        today,
        benchmarks ? { facts: benchmarks, gradeFormat } : null,
      ),
    [summary.yearRecap, summary.scope, today, benchmarks, gradeFormat],
  );
  const index = pages.findIndex((page) => page.kind === options.page);
  const player = useStoryPlayer({ pageCount: pages.length, initialIndex: Math.max(0, index), paused: true });
  const art = useMemo(() => (options.withoutArt ? [] : fixture.art), [options.withoutArt, fixture.art]);
  const artCount = recapStoryArtCount(pages[player.state.index], art);

  useEffect(() => {
    if (index === -1) {
      onError(new Error(`The year recap has no ${options.page} page`));
    } else if (artCount === 0) {
      onReady();
    }
  }, [index, options.page, artCount, onReady, onError]);
  const Thumbnail = useRecapStoryThumbnail(onReady, onError);

  const first = pages[0];
  const title = first?.kind === 'yearSends' ? yearRecapTitle(first.year, first.soFar, format) : '';
  const share = useMemo<RecapShareControls>(
    () => ({ available: true, sharing: options.sharing ?? false, error: options.shareError ?? null, onShare: noop }),
    [options.sharing, options.shareError],
  );

  return (
    <RecapPlayerView
      key={videoPlaying ? 'play' : 'still'}
      pages={pages}
      title={title}
      player={player}
      format={format}
      art={art}
      Thumbnail={Thumbnail}
      reduceMotion={options.reduceMotion ?? false}
      screenReader={false}
      // Remount on cue to sweep in from zero. Hold this page for the whole take.
      animate={!!videoPlaying && !options.reduceMotion}
      share={share}
      isPrivate={options.isPrivate ?? false}
      onClose={noop}
    />
  );
}
