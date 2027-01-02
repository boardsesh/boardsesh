import { useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import type { BetaLink } from '@boardsesh/shared-schema';
import { useTell } from '../../hooks/use-tell';
import { openBetaLink } from '../play-drawer/open-beta-link';
import { videoPostTarget } from '../video-post/video-post-target';
import { useVideoPosting } from '../video-post/video-posting';
import { EndPageView, type EndPageProps } from './EndPageView';
import type { VideosFrom, VideoToWatch } from './open-video';
import type { OwnVideos } from './own-videos';
import type { EndTurns } from './VideoPager';

type EndProps = Omit<EndPageProps, 'title' | 'onAdd' | 'links' | 'onOpenLink'> & { opened: VideoToWatch };

type ClimbEndProps = EndProps & { from: Extract<VideosFrom, { kind: 'climb' }>; links: readonly BetaLink[] };

/** After the last video of a climb. A notice doesn't know the board, and then there is nothing to add one to. */
export function ClimbEnd({ opened, from, links, ...page }: ClimbEndProps) {
  const { t } = useTranslation('video');
  const { t: session } = useTranslation('session');
  const tell = useTell();
  const { climb, board, video } = opened;
  const posting = useVideoPosting();
  const openLink = useCallback(
    async (link: BetaLink) => {
      if (!(await openBetaLink(link))) {
        await tell(session('mobile.betaVideos.openError'));
      }
    },
    [tell, session],
  );
  const add =
    posting && climb && board ? () => posting.pick(videoPostTarget(climb, board, from.isMirrored === true)) : null;
  return (
    <EndPageView
      {...page}
      title={t('pager.endOfClimb', { climb: from.name ?? video.climb.name ?? t('card.climb') })}
      onAdd={add}
      links={links}
      onOpenLink={openLink}
    />
  );
}

type OwnEndProps = EndTurns & { rest: OwnVideos['rest']; onLoadMore: () => void };

/** After the last of their own videos. Adding one is done on a log or in Your videos, not from here. */
export function OwnEnd({ rest, onLoadMore, ...page }: OwnEndProps) {
  const { t } = useTranslation('video');
  if (rest === 'paused') {
    const onward = { label: t('attemptPage.keepLooking'), onPress: onLoadMore };
    return (
      <EndPageView {...page} title={t('attemptPage.noneNext')} rest="all" onTryAgain={onLoadMore} onward={onward} />
    );
  }
  return <EndPageView {...page} title={t('attemptPage.end')} rest={rest} onTryAgain={onLoadMore} />;
}

/** After the last video of a climber. */
export function ClimberEnd({ opened, ...page }: EndProps) {
  const { t } = useTranslation('video');
  const { isMine, climber } = opened.video;
  const name = climber?.displayName?.trim();
  const title = () => {
    if (isMine) {
      return t('pager.endOfYours');
    }
    return name ? t('pager.endOfClimber', { name }) : t('pager.endOfTheirs');
  };
  return <EndPageView {...page} title={title()} />;
}

/** After the last video of a session. */
export function SessionEnd(page: Omit<EndProps, 'opened'>) {
  const { t } = useTranslation('video');
  return <EndPageView {...page} title={t('pager.endOfSession')} />;
}
