// The year recap story for stories: the real page builder over the year fixtures, through the
// same `RecapPlayerView` the route renders. The clock is held, so a capture shows one page; the
// climber's taps still move it on.
import { buildYearRecapPages, type YearRecapPageKind } from '@boardsesh/profile-stats';
import { useCallback, useEffect, useMemo, useRef, type ComponentProps } from 'react';
import type { ClimbListThumbnail } from '../../components/ClimbListThumbnail';
import type { RecapShareControls } from '../../components/profile/recap/RecapClosingPage';
import { RecapPlayerView } from '../../components/profile/recap/RecapPlayerView';
import { yearRecapTitle } from '../../components/profile/recap/year-recap-page-text';
import { useProfileFormat } from '../../components/profile/use-profile-format';
import { useStoryPlayer } from '../../components/story-player/use-story-player';
import type { RecapShareError } from '../../lib/profile-summary/use-recap-share';
import { StoryClimbThumbnail } from '../stories/StoryClimbRow';
import type { StoryRenderControls } from '../stories/types';
import type { YearRecapStoryFixture } from './profile-year-recap-data';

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
};

const noop = () => {};

export function YearRecapStory({
  fixture,
  options,
  onReady,
  onError,
}: { fixture: YearRecapStoryFixture; options: YearRecapStoryOptions } & StoryRenderControls) {
  const format = useProfileFormat();
  const { summary, today } = fixture;
  const pages = useMemo(
    () => buildYearRecapPages(summary.yearRecap, summary.scope, today),
    [summary.yearRecap, summary.scope, today],
  );
  const index = pages.findIndex((page) => page.kind === options.page);
  const player = useStoryPlayer({ pageCount: pages.length, initialIndex: Math.max(0, index), paused: true });
  const art = useMemo(() => (options.withoutArt ? [] : fixture.art), [options.withoutArt, fixture.art]);
  const current = pages[player.state.index];
  const paintsArt = current?.kind === 'yearTopClimbs' && art.length > 0;
  const artCount = current?.kind === 'yearTopClimbs' ? Math.min(art.length, current.climbs.length) : 0;

  useEffect(() => {
    if (index === -1) {
      onError(new Error(`The year recap has no ${options.page} page`));
    } else if (!paintsArt) {
      onReady();
    }
  }, [index, options.page, paintsArt, onReady, onError]);
  // Ready once every climb on the page has painted its own board.
  const painted = useRef(new Set<string>());
  const Thumbnail = useMemo(
    () =>
      function ReadyThumbnail(props: ComponentProps<typeof ClimbListThumbnail>) {
        const { climbUuid } = props;
        const handleDisplayed = useCallback(() => {
          painted.current.add(climbUuid ?? '');
          if (painted.current.size >= artCount) {
            onReady();
          }
        }, [climbUuid]);
        return <StoryClimbThumbnail {...props} onArtDisplayed={handleDisplayed} onArtError={onError} />;
      },
    [artCount, onReady, onError],
  );

  const first = pages[0];
  const title = first?.kind === 'yearSends' ? yearRecapTitle(first.year, first.soFar, format) : '';
  const share = useMemo<RecapShareControls>(
    () => ({ available: true, sharing: options.sharing ?? false, error: options.shareError ?? null, onShare: noop }),
    [options.sharing, options.shareError],
  );

  return (
    <RecapPlayerView
      pages={pages}
      title={title}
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
