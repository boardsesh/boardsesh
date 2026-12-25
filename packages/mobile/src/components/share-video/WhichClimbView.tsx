import { useCallback, useMemo, type ReactElement, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { FlashList, type FlashListProps } from '@shopify/flash-list';
import { useTranslation } from 'react-i18next';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  whichClimbKey,
  whichClimbType,
  type WhichClimbItem,
  type WhichClimbTitle,
} from '../../lib/share-video/which-climb-list';
import { spacing } from '../../theme/tokens';
import { ActivityIndicator } from '../ActivityIndicator';
import { Button } from '../Button';
import { EmptyState } from '../EmptyState';
import { InsetGroupedActionRow } from '../InsetGroupedActionRow';
import { ReadableColumn } from '../ReadableColumn';
import { SearchField } from '../SearchField';
import { SectionHeader } from '../SectionHeader';
import { SheetTopBar } from '../SheetTopBar';
import { storyColors } from '../story-player/story-palette';
import { usePageTop } from '../video-post/use-page-top';
import type { ClimbItem } from './chosen-target';
import type { WhichClimbList } from './use-which-climb';

type WhichClimbViewProps = {
  /** They came from "You can't post videos yet", so leaving goes back there. */
  hasStepBack: boolean;
  onLeave: () => void;
  /** The video they shared, on top of what it could be of. */
  video: ReactNode;
  text: string;
  onChangeText: (text: string) => void;
  /** What was searched for, or nothing while they are not searching. */
  name: string;
  list: WhichClimbList;
  isOffline: boolean;
  /** Something is on its way, so another climb can't be chosen just now. */
  isBusy: boolean;
  renderClimb: (item: ClimbItem) => ReactElement;
  onViewableItemsChanged?: FlashListProps<WhichClimbItem>['onViewableItemsChanged'];
};

function useTitleWords() {
  const { t } = useTranslation('video');
  return useCallback(
    (title: WhichClimbTitle) => {
      switch (title.of) {
        case 'closest':
          return t('share.closest');
        case 'logbook':
          return title.hasClosest ? t('share.moreLogbook') : t('share.logbook');
        case 'board':
          return t('share.board', { board: title.board.name, angle: title.board.config.angle });
      }
    },
    [t],
  );
}

/** Why the list has nothing in it. */
function NothingToChoose({
  name,
  list,
  isOffline,
}: {
  name: string;
  list: Pick<WhichClimbList, 'state' | 'onRetry'>;
  isOffline: boolean;
}) {
  const { t } = useTranslation('video');
  const { t: common } = useTranslation('common');
  if (list.state === 'loading') {
    return (
      <View style={styles.loading}>
        <ActivityIndicator accessibilityLabel={t('share.loading')} />
      </View>
    );
  }
  if (list.state === 'failed') {
    return isOffline && name.length === 0 ? (
      <EmptyState size="section" title={t('share.offlineTitle')} body={t('share.offlineBody')} />
    ) : (
      <EmptyState
        size="section"
        title={t('share.failed')}
        actions={<Button title={common('actions.retry')} variant="tonal" onPress={list.onRetry} />}
      />
    );
  }
  if (list.state === 'no-boards') {
    return <EmptyState size="section" title={t('share.noBoards')} body={t('share.noBoardsBody')} />;
  }
  return name.length > 0 ? (
    <EmptyState size="section" title={isOffline ? t('share.notDownloaded', { name }) : t('share.notFound', { name })} />
  ) : (
    <EmptyState size="section" title={t('share.nothingLogged')} body={t('share.nothingLoggedBody')} />
  );
}

/** The video, what it could be of, and a search over everything else. */
export function WhichClimbView({
  hasStepBack,
  onLeave,
  video,
  text,
  onChangeText,
  name,
  list,
  isOffline,
  isBusy,
  renderClimb,
  onViewableItemsChanged,
}: WhichClimbViewProps) {
  const { t } = useTranslation('video');
  const { t: common } = useTranslation('common');
  const { bottom } = useSafeAreaInsets();
  const paddingTop = usePageTop();
  const titleWords = useTitleWords();
  const { items, state, isLoadingMore, onEndReached, onShowMore, onRetry } = list;
  const content = useMemo(() => ({ paddingBottom: bottom + spacing[4] }), [bottom]);

  const renderItem = useCallback(
    ({ item }: { item: WhichClimbItem }) => {
      switch (item.kind) {
        case 'title':
          return <SectionHeader title={titleWords(item.title)} />;
        case 'more':
          return (
            <InsetGroupedActionRow
              label={item.board ? t('share.more', { board: item.board.name }) : t('share.moreLogs')}
              loading={item.isLoading}
              onPress={() => onShowMore(item.board?.key ?? null)}
            />
          );
        default:
          return renderClimb(item);
      }
    },
    [titleWords, t, onShowMore, renderClimb],
  );
  return (
    <View style={[styles.page, { paddingTop }]}>
      <SheetTopBar
        title={t('share.title')}
        leading={{ kind: hasStepBack ? 'back' : 'cancel', onPress: onLeave, disabled: isBusy }}
      />
      <ReadableColumn style={styles.column}>
        {/* While they search, the room is for what it finds. */}
        {name.length > 0 ? null : video}
        <View style={styles.search}>
          <SearchField
            value={text}
            onChangeText={onChangeText}
            placeholder={t('share.search')}
            clearAccessibilityLabel={common('mobile.a11y.clearSearch')}
          />
        </View>
        <View style={styles.list} pointerEvents={isBusy ? 'none' : 'auto'}>
          <FlashList
            data={items}
            renderItem={renderItem}
            keyExtractor={whichClimbKey}
            getItemType={whichClimbType}
            onViewableItemsChanged={onViewableItemsChanged}
            onEndReached={onEndReached}
            onEndReachedThreshold={0.5}
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode="on-drag"
            contentContainerStyle={content}
            ListEmptyComponent={<NothingToChoose name={name} list={{ state, onRetry }} isOffline={isOffline} />}
            ListFooterComponent={isLoadingMore ? <ActivityIndicator style={styles.more} /> : null}
          />
          {isBusy ? (
            <View style={styles.busy}>
              <ActivityIndicator size="large" accessibilityLabel={t('post.getting')} />
            </View>
          ) : null}
        </View>
      </ReadableColumn>
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, gap: spacing[3], backgroundColor: storyColors.ground },
  column: { flex: 1, gap: spacing[3] },
  search: { paddingHorizontal: spacing[4] },
  list: { flex: 1 },
  loading: { paddingVertical: spacing[8], alignItems: 'center' },
  more: { paddingVertical: spacing[4] },
  busy: { ...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center' },
});
