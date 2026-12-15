import { memo, useMemo } from 'react';
import { ClimbListThumbnail } from '../../ClimbListThumbnail';
import { StoryPlayerView, type StoryPlayerLabels } from '../../story-player/StoryPlayerView';
import type { StoryTopBarAction } from '../../story-player/StoryTopBar';
import type { StoryPlayer } from '../../story-player/use-story-player';
import type { TopSendCardItem, TopSendThumbnail } from '../TopSendsShelf';
import { RecapBenchmarksPage } from './RecapBenchmarksPage';
import { RecapGradesPage, RecapTopClimbPage } from './RecapClimbPages';
import { RecapClosingPage, type RecapShareControls } from './RecapClosingPage';
import type { RecapFormat } from './recap-page-text';
import { RecapSessionsPage, RecapTitlePage } from './RecapStoryPages';
import { RecapWeeksPage } from './RecapWeeksPage';
import { RecapYearDaysPage } from './RecapYearDaysPage';
import { RecapYearBoardsPage, RecapYearMonthsPage, RecapYearTitlePage } from './RecapYearPages';
import { RecapYearTopBoardPage } from './RecapYearTopBoardPage';
import { RecapYearTopClimbsPage } from './RecapYearTopClimbsPage';
import { storyPageSummary, yearGradesAsMonthPage, type StoryRecapPage } from './year-recap-page-text';

export type RecapPlayerViewProps = {
  /** A month's pages or a year's. */
  pages: readonly StoryRecapPage[];
  /** "Your December recap", "Your 2026": the story's name for VoiceOver. */
  title: string;
  player: StoryPlayer;
  format: RecapFormat;
  /**
   * The top climbs with what their board art needs, in the page's order: one for a month, up to
   * three for a year. The benchmarks page carries its own climbs' art.
   */
  art: readonly TopSendCardItem[];
  Thumbnail?: TopSendThumbnail;
  reduceMotion: boolean;
  /** VoiceOver or TalkBack: pages move on only when asked, the bars stay still, numbers do not count. */
  screenReader: boolean;
  /** Overrides the motion Reduce Motion and the screen reader allow: off in captures. */
  animate?: boolean;
  /** Null when this recap cannot be shared (one narrowed to a layout). */
  share: RecapShareControls | null;
  /** The profile is private: the image holds sends only its owner sees. */
  isPrivate: boolean;
  onClose: () => void;
};

/**
 * A month's or a year's recap in the story shell: which page component draws each builder page,
 * what VoiceOver reads for it, and Share as the last page's top-bar action. Props only; the
 * connected `ProfileRecapPlayer` and the stories feed it.
 */
export const RecapPlayerView = memo(function RecapPlayerView({
  pages,
  title,
  player,
  format,
  art,
  Thumbnail = ClimbListThumbnail,
  reduceMotion,
  screenReader,
  animate: animateOverride,
  share,
  isPrivate,
  onClose,
}: RecapPlayerViewProps) {
  const { t } = format;
  const { index } = player.state;
  const page = pages[index];
  const animate = animateOverride ?? (!reduceMotion && !screenReader);

  const labels = useMemo<StoryPlayerLabels>(
    () => ({
      close: t('mobile.profileSummary.recap.close'),
      next: t('mobile.profileSummary.recap.nextAction'),
      nextPage: t('mobile.profileSummary.recap.next'),
      previousPage: t('mobile.profileSummary.recap.previous'),
    }),
    [t],
  );
  const finalAction = useMemo<StoryTopBarAction | null>(
    () =>
      share?.available
        ? {
            label: t('mobile.profileSummary.recap.share'),
            accessibilityLabel: t('mobile.profileSummary.recap.shareA11y'),
            kind: 'send',
            prominent: true,
            loading: share.sharing,
            onPress: share.onShare,
          }
        : null,
    [share, t],
  );

  const pageLabel = t('mobile.profileSummary.recap.page', { index: index + 1, total: pages.length });
  const summary = page ? storyPageSummary(page, art, format) : '';
  const topArt = art[0] ?? null;

  return (
    <StoryPlayerView
      pageCount={pages.length}
      player={player}
      title={title}
      pageDescription={`${pageLabel}. ${summary}`}
      labels={labels}
      animate={animate}
      staticProgress={reduceMotion || screenReader}
      finalAction={finalAction}
      onClose={onClose}
    >
      {page?.kind === 'sends' ? <RecapTitlePage page={page} format={format} animate={animate} /> : null}
      {page?.kind === 'sessions' ? <RecapSessionsPage page={page} format={format} /> : null}
      {page?.kind === 'weeks' ? <RecapWeeksPage page={page} format={format} animate={animate} /> : null}
      {page?.kind === 'topClimb' ? (
        <RecapTopClimbPage page={page} art={topArt} Thumbnail={Thumbnail} format={format} />
      ) : null}
      {page?.kind === 'grades' ? <RecapGradesPage page={page} format={format} animate={animate} /> : null}
      {page?.kind === 'benchmarks' ? <RecapBenchmarksPage page={page} Thumbnail={Thumbnail} format={format} /> : null}
      {page?.kind === 'share' || page?.kind === 'yearShare' ? (
        <RecapClosingPage page={page} share={share} isPrivate={isPrivate} format={format} />
      ) : null}
      {page?.kind === 'yearSends' ? <RecapYearTitlePage page={page} format={format} animate={animate} /> : null}
      {page?.kind === 'yearTopBoard' ? <RecapYearTopBoardPage page={page} format={format} animate={animate} /> : null}
      {page?.kind === 'yearDays' ? <RecapYearDaysPage page={page} format={format} /> : null}
      {page?.kind === 'yearMonths' ? <RecapYearMonthsPage page={page} format={format} animate={animate} /> : null}
      {page?.kind === 'yearBoards' ? <RecapYearBoardsPage page={page} format={format} /> : null}
      {page?.kind === 'yearTopClimbs' ? (
        <RecapYearTopClimbsPage page={page} art={art} Thumbnail={Thumbnail} format={format} />
      ) : null}
      {page?.kind === 'yearGrades' ? (
        <RecapGradesPage page={yearGradesAsMonthPage(page)} format={format} animate={animate} />
      ) : null}
    </StoryPlayerView>
  );
});
