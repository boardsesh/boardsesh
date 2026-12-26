import { FlashList, type ListRenderItem } from '@shopify/flash-list';
import type { BoardName } from '@boardsesh/shared-schema';
import { memo, useCallback, useMemo } from 'react';
import { Platform, StyleSheet, useWindowDimensions, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useBoldText } from '../../hooks/use-bold-text';
import { hapticLight } from '../../lib/haptics';
import { useTheme } from '../../providers/theme-provider';
import { borderRadius, spacing } from '../../theme/tokens';
import { textStyles as fallbackTextStyles } from '../../theme/typography';
import { selectByVariant } from '../../theme/variants/select-by-variant';
import { ClimbArtCard, climbArtForWidth, type ClimbArtThumbnail } from '../ClimbArtCard';
import { Icon } from '../Icon';
import { PressableSurface } from '../PressableSurface';
import { ShelfDismissButton } from '../ShelfDismissButton';
import { ShelfSection } from '../ShelfHeader';
import { Text } from '../Text';
import { savedLineHeight } from './saved-line-height';

/** Three across a phone, like the gym's "New here?" cards. */
const CARD_ART = climbArtForWidth(104);
/** The arrow's share of the tile's width. */
const GLYPH_SHARE = 0.3;

/** One saved climb, ready to draw. */
export type ClimbLaterShelfClimb = {
  uuid: string;
  name: string;
  frames: string;
  gradeLabel: string | null;
  gradeColor?: string;
  /** The angle it was saved at, when the wall is at another one now. */
  savedAngle: number | null;
};

export type ClimbLaterShelfBoard = {
  /** Null for a board this app cannot draw. */
  boardName: BoardName | null;
  layoutId: number;
  sizeId: number;
  setIds: string;
  /** What the climber calls it, for the line under the title. */
  label: string;
};

type ShelfItem = { kind: 'climb'; climb: ClimbLaterShelfClimb; position: number } | { kind: 'all'; count: number };

const Gap = () => <View style={styles.gap} />;
const keyOf = (item: ShelfItem) => (item.kind === 'all' ? 'all' : item.climb.uuid);
const typeOf = (item: ShelfItem) => item.kind;

const ClimbLaterCard = memo(function ClimbLaterCard({
  climb,
  position,
  board,
  savedLineRoom,
  onOpen,
  Thumbnail,
}: {
  climb: ClimbLaterShelfClimb;
  position: number;
  board: ClimbLaterShelfBoard;
  savedLineRoom: number;
  onOpen: (position: number) => void;
  Thumbnail: ClimbArtThumbnail;
}) {
  const { t } = useTranslation('common');
  const savedAt = climb.savedAngle === null ? null : t('climbLater.shelf.savedAt', { angle: climb.savedAngle });
  const handlePress = useCallback(() => onOpen(position), [onOpen, position]);
  return (
    <ClimbArtCard
      name={climb.name}
      artKey={climb.uuid}
      frames={climb.frames}
      boardName={board.boardName}
      layoutId={board.layoutId}
      sizeId={board.sizeId}
      setIds={board.setIds}
      mirrored={false}
      gradeLabel={climb.gradeLabel}
      gradeColor={climb.gradeColor}
      detail={savedAt ?? undefined}
      detailHeight={savedLineRoom}
      accessibilityLabel={[climb.name, climb.gradeLabel, savedAt].filter(Boolean).join(', ')}
      onPress={handlePress}
      Thumbnail={Thumbnail}
      art={CARD_ART}
      testID={`climb-later-shelf-card-${position}`}
    />
  );
});

/** The room every card keeps for where a climb was saved, at the climber's text size. */
function useSavedLineRoom(climbs: readonly ClimbLaterShelfClimb[]): number {
  const { t } = useTranslation('common');
  const { textStyles } = useTheme();
  const { fontScale } = useWindowDimensions();
  const boldText = useBoldText();
  return useMemo(() => {
    const lines = climbs.flatMap(({ savedAngle }) =>
      savedAngle === null ? [] : [t('climbLater.shelf.savedAt', { angle: savedAngle })],
    );
    const { fontSize = fallbackTextStyles.caption1.fontSize, lineHeight = fallbackTextStyles.caption1.lineHeight } =
      textStyles.caption1;
    const reading = { fontScale, platform: Platform.OS, boldText };
    return savedLineHeight(lines, CARD_ART.width, { fontSize, lineHeight }, reading);
  }, [climbs, t, textStyles, fontScale, boldText]);
}

/** The last tile, a card's size: the whole list, on every board. */
const SeeAllCard = memo(function SeeAllCard({ count, onPress }: { count: number; onPress: () => void }) {
  const { t } = useTranslation('common');
  const { variant, systemColors, m3SurfaceContainers } = useTheme();
  const frame = useMemo(
    () => [
      styles.seeAllArt,
      selectByVariant(variant, {
        liquidGlass: { backgroundColor: systemColors.secondaryBackground },
        material: { backgroundColor: m3SurfaceContainers.high },
      }),
    ],
    [variant, systemColors.secondaryBackground, m3SurfaceContainers.high],
  );
  const label = t('climbLater.shelf.seeAll', { count });
  return (
    <PressableSurface
      onPress={onPress}
      feedback="opacity"
      accessibilityLabel={`${label}, ${t('climbLater.title')}`}
      style={styles.seeAll}
      testID="climb-later-shelf-see-all"
    >
      <View style={frame}>
        <Icon name="chevron.right" size={Math.round(CARD_ART.width * GLYPH_SHARE)} color={systemColors.accent} />
      </View>
      <Text variant="subheadline" emphasized numberOfLines={2} maxFontSizeMultiplier={1.5} style={styles.seeAllLabel}>
        {label}
      </Text>
    </PressableSurface>
  );
});

export type ClimbLaterShelfViewProps = {
  /** The cards, newest save first. No sent climbs. */
  climbs: readonly ClimbLaterShelfClimb[];
  /** Every saved climb that fits the board and is not sent. */
  fitCount: number;
  /** The whole list, sent climbs and other boards' included. Past the cards shown, the last tile leads to them. */
  savedCount: number;
  board: ClimbLaterShelfBoard;
  onOpen: (position: number) => void;
  onSeeAll: () => void;
  onHide: () => void;
  Thumbnail: ClimbArtThumbnail;
};

/** "Climb later" above the Climbs list: the climber's own unsent saves that fit the board in front of them. */
export const ClimbLaterShelfView = memo(function ClimbLaterShelfView({
  climbs,
  fitCount,
  savedCount,
  board,
  onOpen,
  onSeeAll,
  onHide,
  Thumbnail,
}: ClimbLaterShelfViewProps) {
  const { t } = useTranslation('common');
  const items = useMemo<readonly ShelfItem[]>(() => {
    const cards: ShelfItem[] = climbs.map((climb, position) => ({ kind: 'climb', climb, position }));
    return savedCount > climbs.length ? [...cards, { kind: 'all', count: savedCount }] : cards;
  }, [climbs, savedCount]);
  const savedLineRoom = useSavedLineRoom(climbs);
  const handleSeeAll = useCallback(() => {
    hapticLight();
    onSeeAll();
  }, [onSeeAll]);
  const renderItem = useCallback<ListRenderItem<ShelfItem>>(
    ({ item }) =>
      item.kind === 'all' ? (
        <SeeAllCard count={item.count} onPress={handleSeeAll} />
      ) : (
        <ClimbLaterCard
          climb={item.climb}
          position={item.position}
          board={board}
          savedLineRoom={savedLineRoom}
          onOpen={onOpen}
          Thumbnail={Thumbnail}
        />
      ),
    [board, savedLineRoom, onOpen, handleSeeAll, Thumbnail],
  );
  const dismissLabel = t('climbLater.shelf.dismissAria');
  const dismissButton = useMemo(
    () => <ShelfDismissButton onPress={onHide} accessibilityLabel={dismissLabel} testID="climb-later-shelf-dismiss" />,
    [onHide, dismissLabel],
  );
  return (
    <ShelfSection
      title={t('climbLater.title')}
      caption={board.label ? t('climbLater.shelf.caption', { count: fitCount, board: board.label }) : undefined}
      trailing={dismissButton}
      testID="climb-later-shelf"
    >
      <FlashList
        horizontal
        data={items}
        renderItem={renderItem}
        keyExtractor={keyOf}
        getItemType={typeOf}
        ItemSeparatorComponent={Gap}
        contentContainerStyle={styles.content}
        showsHorizontalScrollIndicator={false}
      />
    </ShelfSection>
  );
});

const styles = StyleSheet.create({
  content: { paddingHorizontal: spacing[4] },
  gap: { width: spacing[3] },
  seeAll: { width: CARD_ART.width },
  seeAllArt: { ...CARD_ART, borderRadius: borderRadius.lg, alignItems: 'center', justifyContent: 'center' },
  seeAllLabel: { marginTop: spacing[2] },
});
