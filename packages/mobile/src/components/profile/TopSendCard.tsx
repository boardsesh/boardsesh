import { toBoardName } from '@boardsesh/board-config';
import type { ProfileTopSend } from '@boardsesh/profile-stats';
import { memo, useCallback } from 'react';
import { CLIMB_ART, ClimbArtCard, climbArtForWidth, type ClimbArtSize, type ClimbArtThumbnail } from '../ClimbArtCard';
import { useProfileFormat } from './use-profile-format';

/**
 * A top send plus what its board art needs and `ProfileTopSend` does not carry: the climb's
 * frames string and the board's size and set ids. The backend joins these for the few shelf
 * entries (the same join that supplies `climbName`).
 */
export type TopSendCardItem = ProfileTopSend & {
  frames: string;
  sizeId: number;
  setIds: string;
};

export type TopSendThumbnail = ClimbArtThumbnail;

/** The Top sends shelf's card. */
export const TOP_SEND_ART = CLIMB_ART;

export const topSendArtForWidth = climbArtForWidth;

export type TopSendCardProps = {
  item: TopSendCardItem;
  onOpen: (item: TopSendCardItem) => void;
  Thumbnail: TopSendThumbnail;
  /** The art's size; the shelf's fixed card by default, a grid cell's width on the Top sends screen. */
  art?: ClimbArtSize;
};

/** One climb and angle: board art, name, grade and where and when. Nothing is drawn over the art. */
export const TopSendCard = memo(function TopSendCard({
  item,
  onOpen,
  Thumbnail,
  art = TOP_SEND_ART,
}: TopSendCardProps) {
  const { t, grade, shortDate } = useProfileFormat();
  const boardName = toBoardName(item.boardType);
  const gradeLabel = grade({ difficulty: item.difficulty, boardType: item.boardType });
  const name = item.climbName ?? t('mobile.profileSummary.topSends.untitled');
  const meta = t('mobile.profileSummary.topSends.meta', { angle: item.angle, date: shortDate(item.date) });
  const handlePress = useCallback(() => onOpen(item), [onOpen, item]);
  return (
    <ClimbArtCard
      name={name}
      artKey={`${item.climbUuid}-${item.angle}`}
      frames={item.frames}
      boardName={boardName}
      layoutId={item.layoutId}
      sizeId={item.sizeId}
      setIds={item.setIds}
      mirrored={item.isMirror}
      gradeLabel={gradeLabel}
      meta={meta}
      accessibilityLabel={t('mobile.profileSummary.topSends.cardA11y', { name, grade: gradeLabel ?? '', meta })}
      onPress={handlePress}
      Thumbnail={Thumbnail}
      art={art}
    />
  );
});
