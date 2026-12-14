import { FlashList, type ListRenderItem } from '@shopify/flash-list';
import { memo, useCallback } from 'react';
import { StyleSheet, View } from 'react-native';
import { spacing } from '../../theme/tokens';
import { ClimbListThumbnail } from '../ClimbListThumbnail';
import { ShelfHeader } from '../ShelfHeader';
import { TopSendCard, type TopSendCardItem, type TopSendThumbnail } from './TopSendCard';
import { useProfileFormat } from './use-profile-format';

export { TOP_SEND_ART, type TopSendCardItem, type TopSendThumbnail } from './TopSendCard';

export type TopSendsShelfProps = {
  items: readonly TopSendCardItem[];
  /** Leave out to drop See all. */
  onSeeAll?: () => void;
  onOpen: (item: TopSendCardItem) => void;
  Thumbnail?: TopSendThumbnail;
};

const CARD_GAP = spacing[3];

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
});
