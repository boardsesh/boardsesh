import { useCallback, type ComponentProps } from 'react';
import { useTranslation } from 'react-i18next';
import type { Climb } from '@boardsesh/shared-schema';
import type { BoardConfig } from '../../providers/drawer-host-provider';
import { AddVideoButton } from '../climb-videos/AddVideoButton';
import { useAddVideo } from '../climb-videos/use-add-video';
import { useBetaVideos, type BetaVideos } from '../climb-videos/use-beta-videos';
import { useVideoNews } from '../climb-videos/use-video-news';
import { useVideoWords } from '../climb-videos/use-video-words';
import { CollapsibleSection } from '../CollapsibleSection';
import { useGettingWords } from '../video-post/use-getting-words';
import { BetaVideosSection } from './BetaVideosSection';

type BetaVideosCardProps = Pick<
  ComponentProps<typeof CollapsibleSection>,
  'defaultExpanded' | 'persistKey' | 'onHeaderLayout' | 'onToggle'
> &
  BoardConfig & {
    climb: Climb;
    isMirrored: boolean;
    readyToRender: boolean;
    /** The collapsed line may ask the server for what it says. Otherwise it says what is already known. */
    mayAskForLine: boolean;
    /** Opens the sheet to share beta. No + without it. */
    onAdd: (() => void) | undefined;
    onOpenClimberProfile: ((userId: string) => void) | undefined;
  };

/**
 * The collapsed line: how the climber's own video is doing, also while the phone still hands it over, or
 * how many there are, so an empty shelf is never opened for nothing. It has what the title and the + leave
 * of the row, so it is the short form. A screen reader gets the whole sentence.
 */
function useCollapsedLine({ items, inTheLine, isKnown }: BetaVideos): { short: string; spoken: string } | null {
  const { t } = useTranslation('session');
  const { t: video } = useTranslation('video');
  const getting = useGettingWords();
  const wordsFor = useVideoWords();
  const words = inTheLine && wordsFor(inTheLine);
  if (getting) {
    return { short: video('post.getting'), spoken: getting.spoken };
  }
  if (words) {
    return words;
  }
  if (!isKnown) {
    return null;
  }
  const count =
    items.length > 0
      ? t('mobile.betaVideos.videoCount', { count: items.length })
      : t('mobile.betaVideos.collapsedEmpty');
  return { short: count, spoken: count };
}

/** Beta Videos under the player. + goes straight to the phone's picker for whoever can post a video here. */
export function BetaVideosCard({
  climb,
  boardName,
  layoutId,
  sizeId,
  setIds,
  angle,
  isMirrored,
  readyToRender,
  mayAskForLine,
  onAdd,
  onOpenClimberProfile,
  ...section
}: BetaVideosCardProps) {
  const { t } = useTranslation('session');
  const { t: video } = useTranslation('video');
  const board = { boardName, layoutId, sizeId, setIds, angle };
  const addVideo = useAddVideo(climb, board, isMirrored);
  const press = useCallback(() => (addVideo ? addVideo.press() : onAdd?.()), [addVideo, onAdd]);
  // Same reads as the shelf.
  const videos = useBetaVideos(boardName, climb.uuid, mayAskForLine);
  const line = useCollapsedLine(videos);
  // From here and not from the shelf, which is gone while the section is folded.
  useVideoNews(climb.uuid, videos);
  return (
    <CollapsibleSection
      title={t('mobile.betaVideos.title')}
      {...section}
      summary={line?.short}
      summaryAccessibilityLabel={line?.spoken}
      headerAction={
        onAdd ? (
          <AddVideoButton
            label={addVideo ? video('offer.addVideo') : t('mobile.betaVideos.addButton')}
            isPicking={addVideo?.isPicking === true}
            onPress={press}
          />
        ) : undefined
      }
    >
      {readyToRender && (
        <BetaVideosSection
          {...board}
          climb={climb}
          isMirrored={isMirrored}
          onOpenClimberProfile={onOpenClimberProfile}
        />
      )}
    </CollapsibleSection>
  );
}
