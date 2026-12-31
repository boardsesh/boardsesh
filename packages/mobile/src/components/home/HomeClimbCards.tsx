import { FlashList, type ListRenderItem } from '@shopify/flash-list';
import type { BoardName } from '@boardsesh/shared-schema';
import { memo, useCallback, useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import { spacing } from '../../theme/tokens';
import { CLIMB_ART, ClimbArtCard, climbArtForWidth, type ClimbArtSize, type ClimbArtThumbnail } from '../ClimbArtCard';
import { ClimbListThumbnail } from '../ClimbListThumbnail';
import { useClimbCardDetailHeight } from '../use-climb-card-detail-height';

/**
 * `large` shows two and a half climbs across a phone, for climbs that are new to
 * them. `compact` shows three, for climbs they picked themselves.
 */
const CARD_ART: Record<'large' | 'compact', ClimbArtSize> = { large: CLIMB_ART, compact: climbArtForWidth(104) };
const NO_DETAIL: readonly string[] = [];

/** One climb of a Home shelf, ready to draw. */
export type HomeClimbCard = {
  key: string;
  climbUuid: string;
  name: string;
  /** Null while there is nothing to draw: the art is a plain fill then. */
  frames: string | null;
  board: { boardName: BoardName | null; layoutId: number; sizeId: number; setIds: string };
  grade: string | null;
  gradeColor?: string;
  /** Beside the grade: an angle and no more, as it has one line. */
  meta?: string;
  /** Under the grade, an entry a line. Whole, however long. */
  detail?: readonly string[];
  accessibilityLabel: string;
  testID: string;
};

const CardGap = () => <View style={styles.gap} />;
const keyOfCard = (card: HomeClimbCard) => card.key;

/** A Home shelf of climbs as album-art cards: the board, the name, the grade and why it is here. */
export const HomeClimbCards = memo(function HomeClimbCards({
  cards,
  size,
  onOpen,
  Thumbnail = ClimbListThumbnail,
}: {
  cards: readonly HomeClimbCard[];
  size: keyof typeof CARD_ART;
  /** By its place on the shelf. */
  onOpen: (position: number) => void;
  /** The stories' own, which reports when its art has painted. */
  Thumbnail?: ClimbArtThumbnail;
}) {
  const art = CARD_ART[size];
  const details = useMemo(() => cards.map(({ detail }) => detail ?? NO_DETAIL), [cards]);
  const detailHeight = useClimbCardDetailHeight(details, art.width);
  const renderItem = useCallback<ListRenderItem<HomeClimbCard>>(
    ({ item, index }) => (
      <ClimbCard
        card={item}
        position={index}
        art={art}
        detailHeight={detailHeight}
        onOpen={onOpen}
        Thumbnail={Thumbnail}
      />
    ),
    [art, detailHeight, onOpen, Thumbnail],
  );
  return (
    <FlashList
      horizontal
      data={cards}
      renderItem={renderItem}
      keyExtractor={keyOfCard}
      ItemSeparatorComponent={CardGap}
      contentContainerStyle={styles.content}
      showsHorizontalScrollIndicator={false}
    />
  );
});

const ClimbCard = memo(function ClimbCard({
  card,
  position,
  art,
  detailHeight,
  onOpen,
  Thumbnail,
}: {
  card: HomeClimbCard;
  position: number;
  art: ClimbArtSize;
  detailHeight: number;
  onOpen: (position: number) => void;
  Thumbnail: ClimbArtThumbnail;
}) {
  const { board, frames } = card;
  const handlePress = useCallback(() => onOpen(position), [onOpen, position]);
  return (
    <ClimbArtCard
      name={card.name}
      artKey={card.climbUuid}
      frames={frames ?? ''}
      boardName={frames ? board.boardName : null}
      layoutId={board.layoutId}
      sizeId={board.sizeId}
      setIds={board.setIds}
      mirrored={false}
      gradeLabel={card.grade}
      gradeColor={card.gradeColor}
      meta={card.meta}
      detail={card.detail?.join('\n')}
      detailHeight={detailHeight}
      accessibilityLabel={card.accessibilityLabel}
      onPress={handlePress}
      Thumbnail={Thumbnail}
      art={art}
      testID={card.testID}
    />
  );
});

const styles = StyleSheet.create({
  content: { paddingHorizontal: spacing[4] },
  gap: { width: spacing[3] },
});
