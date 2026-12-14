import type { RecapPage } from '@boardsesh/profile-stats';
import { memo, useMemo } from 'react';
import { ClimbListThumbnail } from '../../ClimbListThumbnail';
import { StoryPlayerView, type StoryPlayerLabels } from '../../story-player/StoryPlayerView';
import type { StoryTopBarAction } from '../../story-player/StoryTopBar';
import type { StoryPlayer } from '../../story-player/use-story-player';
import type { TopSendCardItem, TopSendThumbnail } from '../TopSendsShelf';
import { RecapGradesPage, RecapTopClimbPage } from './RecapClimbPages';
import { RecapClosingPage, type RecapShareControls } from './RecapClosingPage';
import { recapPageSummary, type RecapFormat } from './recap-page-text';
import { RecapSessionsPage, RecapTitlePage } from './RecapStoryPages';
import { RecapWeeksPage } from './RecapWeeksPage';

export type RecapPlayerViewProps = {
  pages: readonly RecapPage[];
  /** "Your December recap": the story's name for VoiceOver. */
  title: string;
  player: StoryPlayer;
  format: RecapFormat;
  /** The top send with what its board art needs. */
  art: TopSendCardItem | null;
  Thumbnail?: TopSendThumbnail;
  reduceMotion: boolean;
  /** VoiceOver or TalkBack: pages move on only when asked, the bars stay still, numbers do not count. */
  screenReader: boolean;
  /** Overrides the motion Reduce Motion and the screen reader allow: off in captures. */
  animate?: boolean;
  /** Null when this recap cannot be shared (a "so far" recap). */
  share: RecapShareControls | null;
  /** The profile is private: the image holds sends only its owner sees. */
  isPrivate: boolean;
  onClose: () => void;
};

/**
 * The monthly recap in the story shell: which page component draws each builder page, what
 * VoiceOver reads for it, and Share as the last page's top-bar action. Props only; the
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
  const summary = page ? recapPageSummary(page, page.kind === 'topClimb' ? art : null, format) : '';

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
        <RecapTopClimbPage page={page} art={art} Thumbnail={Thumbnail} format={format} />
      ) : null}
      {page?.kind === 'grades' ? <RecapGradesPage page={page} format={format} animate={animate} /> : null}
      {page?.kind === 'share' ? (
        <RecapClosingPage page={page} share={share} isPrivate={isPrivate} format={format} />
      ) : null}
    </StoryPlayerView>
  );
});
