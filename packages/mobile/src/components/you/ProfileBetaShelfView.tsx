import { useTranslation } from 'react-i18next';
import { HorizontalScrollSection, type HorizontalScrollSectionProps } from '../HorizontalScrollSection';
import { BETA_CARD_COMPACT_HEIGHT } from '../play-drawer/BetaVideoCardView';

type ProfileBetaShelfViewProps<ShelfItem> = Pick<
  HorizontalScrollSectionProps<ShelfItem>,
  'items' | 'renderItem' | 'keyExtractor'
> & {
  isLoading: boolean;
  isLoadingMore: boolean;
  expanded: boolean;
  onToggle: () => void;
  onLoadMore: () => void;
  onSeeAll: () => void;
};

export function ProfileBetaShelfView<ShelfItem>({
  items,
  renderItem,
  keyExtractor,
  isLoading,
  isLoadingMore,
  expanded,
  onToggle,
  onLoadMore,
  onSeeAll,
}: ProfileBetaShelfViewProps<ShelfItem>) {
  const { t } = useTranslation('you');
  const hasVideos = items.length > 0;
  // Nothing to show and the first page has settled — keep the profile clean.
  if (!isLoading && !hasVideos) {
    return null;
  }
  return (
    <HorizontalScrollSection
      title={t('mobile.profile.betaShelf.title')}
      items={items}
      renderItem={renderItem}
      keyExtractor={keyExtractor}
      height={BETA_CARD_COMPACT_HEIGHT}
      actionLabel={hasVideos ? t('mobile.profile.betaShelf.seeAll') : undefined}
      onActionPress={hasVideos ? onSeeAll : undefined}
      loading={isLoading && !hasVideos}
      isLoadingMore={isLoadingMore}
      onEndReached={onLoadMore}
      disclosure={{ expanded, onToggle }}
    />
  );
}
