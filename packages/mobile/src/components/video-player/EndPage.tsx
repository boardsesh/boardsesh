import { useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import type { BetaLink } from '@boardsesh/shared-schema';
import { useTell } from '../../hooks/use-tell';
import { openBetaLink } from '../play-drawer/open-beta-link';
import { useGettingWords } from '../video-post/use-getting-words';
import { videoPostTarget } from '../video-post/video-post-target';
import { useVideoPosting } from '../video-post/video-posting';
import { EndPageView, type EndPageProps } from './EndPageView';
import type { VideosFrom, VideoToWatch } from './open-video';

type EndProps = Omit<EndPageProps, 'title' | 'add' | 'links' | 'onOpenLink'> & { opened: VideoToWatch };

type ClimbEndProps = EndProps & { from: Extract<VideosFrom, { kind: 'climb' }>; links: readonly BetaLink[] };

/** After the last video of a climb. A notice doesn't know the board, and then there is nothing to add one to. */
export function ClimbEnd({ opened, from, links, ...page }: ClimbEndProps) {
  const { t } = useTranslation('video');
  const { t: session } = useTranslation('session');
  const tell = useTell();
  const { climb, board, video } = opened;
  const posting = useVideoPosting();
  const getting = useGettingWords();
  const openLink = useCallback(
    async (link: BetaLink) => {
      if (!(await openBetaLink(link))) {
        await tell(session('mobile.betaVideos.openError'));
      }
    },
    [tell, session],
  );
  const add =
    posting && climb && board
      ? {
          onPress: () => posting.pick(videoPostTarget(climb, board, from.isMirrored === true)),
          isPicking: posting.picking,
          getting: getting?.whyLong ?? getting?.line ?? null,
        }
      : null;
  return (
    <EndPageView
      {...page}
      title={t('pager.endOfClimb', { climb: from.name ?? video.climb.name ?? t('card.climb') })}
      add={add}
      links={links}
      onOpenLink={openLink}
    />
  );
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
