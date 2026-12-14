import { toBoardName } from '@boardsesh/board-config';
import type { ProfileTopSend } from '@boardsesh/profile-stats';
import { FlashList, type ListRenderItem } from '@shopify/flash-list';
import { memo, useCallback, type ComponentProps, type ComponentType } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTheme } from '../../providers/theme-provider';
import { spacing } from '../../theme/tokens';
import { ClimbListThumbnail } from '../ClimbListThumbnail';
import { PressableSurface } from '../PressableSurface';
import { ShelfHeader } from '../ShelfHeader';
import { Text } from '../Text';
import { ProfileGradePill } from './ProfileGradePill';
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

/** The board art component. Defaults to the app's list thumbnail; stories pass their fixture wrapper. */
export type TopSendThumbnail = ComponentType<ComponentProps<typeof ClimbListThumbnail>>;

export type TopSendsShelfProps = {
  items: readonly TopSendCardItem[];
  /** Leave out to drop See all: there is no full list of top sends yet. */
  onSeeAll?: () => void;
  onOpen: (item: TopSendCardItem) => void;
  Thumbnail?: TopSendThumbnail;
};

// Portrait, close to a board's own aspect, wide enough for the holds to read.
export const TOP_SEND_ART = { width: 148, height: 188 } as const;
const CARD_GAP = spacing[3];

type CardProps = { item: TopSendCardItem; onOpen: (item: TopSendCardItem) => void; Thumbnail: TopSendThumbnail };

const TopSendCard = memo(function TopSendCard({ item, onOpen, Thumbnail }: CardProps) {
  const { systemColors } = useTheme();
  const { t, grade, shortDate } = useProfileFormat();
  const boardName = toBoardName(item.boardType);
  const gradeLabel = grade({ difficulty: item.difficulty, boardType: item.boardType });
  const name = item.climbName ?? t('mobile.profileSummary.topSends.untitled');
  const meta = t('mobile.profileSummary.topSends.meta', { angle: item.angle, date: shortDate(item.date) });
  const handlePress = useCallback(() => onOpen(item), [onOpen, item]);
  return (
    <PressableSurface
      onPress={handlePress}
      feedback="opacity"
      accessibilityLabel={t('mobile.profileSummary.topSends.cardA11y', { name, grade: gradeLabel ?? '', meta })}
      style={styles.card}
    >
      <View style={styles.art}>
        {boardName && item.layoutId !== null ? (
          <Thumbnail
            climbUuid={`${item.climbUuid}-${item.angle}`}
            frames={item.frames}
            boardName={boardName}
            layoutId={item.layoutId}
            sizeId={item.sizeId}
            setIds={item.setIds}
            mirrored={item.isMirror}
            size={TOP_SEND_ART}
          />
        ) : (
          <View style={[styles.art, { backgroundColor: systemColors.tertiaryFill }]} />
        )}
      </View>
      <Text variant="subheadline" emphasized numberOfLines={1} maxFontSizeMultiplier={1.5} style={styles.name}>
        {name}
      </Text>
      <View style={styles.metaRow}>
        {gradeLabel ? <ProfileGradePill grade={gradeLabel} /> : null}
        <Text variant="footnote" tone="secondary" numberOfLines={1} maxFontSizeMultiplier={1.5} style={styles.meta}>
          {meta}
        </Text>
      </View>
    </PressableSurface>
  );
});

const Gap = () => <View style={styles.gap} />;
const keyOf = (item: TopSendCardItem) => `${item.climbUuid}:${item.angle}`;

/**
 * The scope's hardest sends as album-art cards, one climb and angle per card. A horizontal
 * FlashList, so only the cards near the screen hold a board render. Nothing is drawn over the art.
 */
export const TopSendsShelf = memo(function TopSendsShelf({
  items,
  onSeeAll,
  onOpen,
  Thumbnail = ClimbListThumbnail,
}: TopSendsShelfProps) {
  const { t } = useProfileFormat();
  const renderItem = useCallback<ListRenderItem<TopSendCardItem>>(
    ({ item }) => <TopSendCard item={item} onOpen={onOpen} Thumbnail={Thumbnail} />,
    [onOpen, Thumbnail],
  );
  if (items.length === 0) {
    return null;
  }
  return (
    <View>
      <ShelfHeader
        title={t('mobile.profileSummary.topSends.title')}
        action={onSeeAll ? { label: t('mobile.profileSummary.seeAll'), onPress: onSeeAll } : undefined}
      />
      <View style={styles.list}>
        <FlashList
          horizontal
          data={items}
          renderItem={renderItem}
          keyExtractor={keyOf}
          ItemSeparatorComponent={Gap}
          contentContainerStyle={styles.content}
          showsHorizontalScrollIndicator={false}
        />
      </View>
    </View>
  );
});

const styles = StyleSheet.create({
  list: { marginTop: spacing[2] },
  content: { paddingHorizontal: spacing[4] },
  gap: { width: CARD_GAP },
  card: { width: TOP_SEND_ART.width },
  art: { width: TOP_SEND_ART.width, height: TOP_SEND_ART.height },
  name: { marginTop: spacing[2] },
  metaRow: { flexDirection: 'row', alignItems: 'center', gap: spacing[2], marginTop: 2 },
  meta: { flexShrink: 1 },
});
