import type { ProfileSummary } from '@boardsesh/profile-stats';
import { FlashList, type ListRenderItem } from '@shopify/flash-list';
import { memo, useCallback, useMemo, useState } from 'react';
import { RefreshControl, StyleSheet, View, type LayoutChangeEvent } from 'react-native';
import { useTheme } from '../../../providers/theme-provider';
import { spacing } from '../../../theme/tokens';
import { ClimbListThumbnail } from '../../ClimbListThumbnail';
import { ProfileCard } from '../ProfileCard';
import { TopSendCard, topSendArtForWidth, type TopSendCardItem, type TopSendThumbnail } from '../TopSendCard';
import { useProfileFormat } from '../use-profile-format';
import { ScopeCaption } from './ScopeCaption';

export type TopSendsDetailViewProps = {
  summary: Pick<ProfileSummary, 'scope'>;
  /** The summary's top sends, up to 12, with the art fields joined. */
  items: readonly TopSendCardItem[];
  perspective: 'self' | 'other';
  name?: string;
  onOpen: (item: TopSendCardItem) => void;
  Thumbnail?: TopSendThumbnail;
  bottomInset: number;
  refreshing?: boolean;
  onRefresh?: () => void;
};

const COLUMNS = 2;
const PAGE_PADDING = spacing[4];
const COLUMN_GAP = spacing[3];
const keyOf = (item: TopSendCardItem) => `${item.climbUuid}:${item.angle}`;

/** A cell wide enough for a card, and the cell's art: the list's width less the gutters, split in two. */
export function topSendCellWidth(listWidth: number): number {
  return Math.max(0, Math.floor((listWidth - PAGE_PADDING * 2 - COLUMN_GAP * (COLUMNS - 1)) / COLUMNS));
}

/**
 * All of the scope's top sends in two columns of the same board-art cards the shelf shows. A FlashList
 * with `numColumns`, so only the cards near the screen hold a board render; the thumbnails go through
 * the board-art scheduler and never claim the play surface.
 */
export const TopSendsDetailView = memo(function TopSendsDetailView({
  summary,
  items,
  perspective,
  name,
  onOpen,
  Thumbnail = ClimbListThumbnail,
  bottomInset,
  refreshing = false,
  onRefresh,
}: TopSendsDetailViewProps) {
  const { brandColors } = useTheme();
  const { t } = useProfileFormat();
  const [listWidth, setListWidth] = useState(0);
  const art = useMemo(() => topSendArtForWidth(topSendCellWidth(listWidth)), [listWidth]);
  const onLayout = useCallback((event: LayoutChangeEvent) => setListWidth(event.nativeEvent.layout.width), []);

  const headline =
    perspective === 'other'
      ? t('mobile.profileSummary.topSends.detailHeadlineOther', { count: items.length, name })
      : t('mobile.profileSummary.topSends.detailHeadline', { count: items.length });
  const header = useMemo(
    () => (
      <View style={styles.header}>
        <ScopeCaption scope={summary.scope} />
        <ProfileCard headline={headline} summaryAccessibilityLabel={headline} />
      </View>
    ),
    [summary.scope, headline],
  );
  const renderItem = useCallback<ListRenderItem<TopSendCardItem>>(
    ({ item }) => (
      <View style={styles.cell}>
        <TopSendCard item={item} onOpen={onOpen} Thumbnail={Thumbnail} art={art} />
      </View>
    ),
    [onOpen, Thumbnail, art],
  );
  return (
    <View style={styles.fill} onLayout={onLayout}>
      {art.width > 0 ? (
        <FlashList
          data={items}
          numColumns={COLUMNS}
          renderItem={renderItem}
          keyExtractor={keyOf}
          extraData={art.width}
          ListHeaderComponent={header}
          contentContainerStyle={{
            paddingTop: spacing[2],
            paddingBottom: bottomInset + spacing[8],
            paddingHorizontal: PAGE_PADDING - COLUMN_GAP / 2,
          }}
          refreshControl={
            onRefresh ? (
              <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={brandColors.primary} />
            ) : undefined
          }
        />
      ) : null}
    </View>
  );
});

const styles = StyleSheet.create({
  fill: { flex: 1 },
  // The list pads by the gutter less half a gap; the header takes that back and keeps its own gutter.
  header: { marginHorizontal: -(PAGE_PADDING - COLUMN_GAP / 2), marginBottom: spacing[3] },
  cell: { alignItems: 'center', marginBottom: spacing[4] },
});
