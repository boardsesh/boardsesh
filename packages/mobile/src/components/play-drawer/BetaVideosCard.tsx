import { useCallback, type ComponentProps } from 'react';
import { useTranslation } from 'react-i18next';
import type { Climb } from '@boardsesh/shared-schema';
import type { BoardConfig } from '../../providers/drawer-host-provider';
import { AddVideoButton } from '../climb-videos/AddVideoButton';
import { useAddVideo } from '../climb-videos/use-add-video';
import { useBetaVideos } from '../climb-videos/use-beta-videos';
import { useVideoWords } from '../climb-videos/use-video-words';
import { CollapsibleSection } from '../CollapsibleSection';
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
 * The collapsed line: how the climber's own video is doing, or how many there are, so an empty shelf is
 * never opened for nothing. Same reads as the shelf.
 */
function useCollapsedLine(boardName: string, climbUuid: string, mayAsk: boolean): string | null {
  const { t } = useTranslation('session');
  const { items, inTheLine, isKnown } = useBetaVideos(boardName, climbUuid, mayAsk);
  const wordsFor = useVideoWords();
  const words = inTheLine && wordsFor(inTheLine);
  if (words) {
    return words.line;
  }
  if (!isKnown) {
    return null;
  }
  return items.length > 0
    ? t('mobile.betaVideos.videoCount', { count: items.length })
    : t('mobile.betaVideos.collapsedEmpty');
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
  const summary = useCollapsedLine(boardName, climb.uuid, mayAskForLine);
  return (
    <CollapsibleSection
      title={t('mobile.betaVideos.title')}
      {...section}
      summary={summary}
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
