import { useCallback, useMemo, type ReactElement, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { FlashList, type FlashListProps } from '@shopify/flash-list';
import { useTranslation } from 'react-i18next';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  whichClimbKey,
  whichClimbType,
  type ClimbItem,
  type WhichClimbItem,
  type WhichClimbTitle,
} from '../../lib/which-climb/which-climb-list';
import { spacing } from '../../theme/tokens';
import { ActivityIndicator } from '../ActivityIndicator';
import { Button } from '../Button';
import { ChromeIconButton } from '../ChromeIconButton';
import { EmptyState } from '../EmptyState';
import { InsetGroupedActionRow } from '../InsetGroupedActionRow';
import { ReadableColumn } from '../ReadableColumn';
import { SearchField } from '../SearchField';
import { SectionHeader } from '../SectionHeader';
import { SheetTopBar, type SheetTopBarLeading } from '../SheetTopBar';
import { Text } from '../Text';
import { useReviewText } from '../attempts/review-text';
import type { WhichClimbList } from './use-which-climb';

type WhichClimbViewProps = {
  title: string;
  leading: SheetTopBarLeading;
  /** Something to say above everything else: what went wrong, or that more videos are coming in. */
  notice?: ReactNode;
  /** The video, on top of what it could be of. */
  video: ReactNode;
  /** It came from another app, so it is gone once this closes. */
  isShared: boolean;
  text: string;
  onChangeText: (text: string) => void;
  /** What was searched for, or nothing while they are not searching. */
  name: string;
  list: WhichClimbList;
  /** The search by the holds lit in the video. Not there when the video can't be looked at. */
  holds?: {
    /** How many holds the climbs in the list have to have. 0 before any are marked. */
    count: number;
    /** Some of them can't be looked up on the phone itself. */
    needsSignal?: boolean;
    /** To mark them, and to change them later. */
    onOpen: () => void;
    onClear: () => void;
  };
  isOffline: boolean;
  /** Something is on its way, so another climb can't be chosen just now. */
  isBusy: boolean;
  /** What that is, when it can take long enough to wonder. */
  busyLabel?: string;
  renderClimb: (item: ClimbItem) => ReactElement;
  onViewableItemsChanged?: FlashListProps<WhichClimbItem>['onViewableItemsChanged'];
};

function useTitleWords() {
  const { t } = useTranslation('video');
  const { clock } = useReviewText();
  return useCallback(
    (title: WhichClimbTitle) => {
      switch (title.of) {
        case 'closest':
          return t('share.closest');
        case 'next':
          return t('bulk.next', { time: clock(title.at) });
        case 'previous':
          return t('bulk.same');
        case 'session':
          return t('bulk.session');
        case 'recent':
          return t('bulk.recent');
        case 'logbook':
          return title.isRest ? t('share.moreLogbook') : t('share.logbook');
        case 'board':
          return title.board.isMirror
            ? t('holds.mirrored', { board: title.board.name, angle: title.board.config.angle })
            : t('share.board', { board: title.board.name, angle: title.board.config.angle });
      }
    },
    [t, clock],
  );
}

/** Why the list has nothing in it. */
function NothingToChoose({
  name,
  isMarked,
  isOutOfReach,
  state,
  onRetry,
  isOffline,
  isShared,
}: Pick<WhichClimbViewProps, 'name' | 'isOffline' | 'isShared'> &
  Pick<WhichClimbList, 'state' | 'onRetry'> & { isMarked: boolean; isOutOfReach: boolean }) {
  const { t } = useTranslation('video');
  const { t: common } = useTranslation('common');
  if (state === 'loading') {
    return (
      <View style={styles.loading}>
        <ActivityIndicator accessibilityLabel={t('share.loading')} />
      </View>
    );
  }
  if (isOutOfReach) {
    return <EmptyState size="section" title={t('holds.offline')} />;
  }
  if (state === 'failed') {
    return isOffline && name.length === 0 ? (
      <EmptyState size="section" title={t('share.offlineTitle')} body={t('share.offlineBody')} />
    ) : (
      <EmptyState
        size="section"
        title={t('share.failed')}
        actions={<Button title={common('actions.retry')} variant="tonal" onPress={onRetry} />}
      />
    );
  }
  if (state === 'no-boards') {
    const body = isShared ? t('share.noBoardsBody') : undefined;
    return <EmptyState size="section" title={t('share.noBoards')} body={body} />;
  }
  if (isMarked && name.length === 0) {
    return <EmptyState size="section" title={t('holds.none')} />;
  }
  return name.length > 0 ? (
    <EmptyState size="section" title={isOffline ? t('share.notDownloaded', { name }) : t('share.notFound', { name })} />
  ) : (
    <EmptyState size="section" title={t('share.nothingLogged')} body={t('share.nothingLoggedBody')} />
  );
}

/** The video, what it could be of, and a search over everything else. */
export function WhichClimbView({
  title,
  leading,
  notice,
  video,
  isShared,
  text,
  onChangeText,
  name,
  list,
  holds,
  isOffline,
  isBusy,
  busyLabel,
  renderClimb,
  onViewableItemsChanged,
}: WhichClimbViewProps) {
  const { t } = useTranslation('video');
  const { t: common } = useTranslation('common');
  const { bottom } = useSafeAreaInsets();
  const titleWords = useTitleWords();
  const isMarked = !!holds && holds.count > 0;
  const { items, state, hasFailed, isLoadingMore, onEndReached, onShowMore, onRetry } = list;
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
  const footer = () => {
    if (isLoadingMore) {
      return <ActivityIndicator style={styles.more} accessibilityLabel={t('share.loading')} />;
    }
    return hasFailed ? (
      <InsetGroupedActionRow icon="refresh" label={common('actions.retry')} onPress={onRetry} />
    ) : null;
  };
  return (
    <View style={styles.page}>
      <SheetTopBar
        title={title}
        leading={{ ...leading, disabled: isBusy }}
        trailingAccessory={
          holds ? (
            <ChromeIconButton
              icon="search"
              role="action"
              accessibilityLabel={t('holds.find')}
              onPress={holds.onOpen}
              disabled={isBusy}
              testID="find-by-holds"
            />
          ) : undefined
        }
      />
      {notice}
      <ReadableColumn style={styles.column}>
        {/* While they search, the room is for what it finds. */}
        {name.length > 0 || isMarked ? null : video}
        <View style={styles.search}>
          <SearchField
            value={text}
            onChangeText={onChangeText}
            placeholder={t('share.search')}
            clearAccessibilityLabel={common('mobile.a11y.clearSearch')}
          />
        </View>
        {isMarked ? (
          <View style={styles.marked}>
            <Text variant="subheadline" style={styles.marks}>
              {t('holds.marked', { count: holds.count })}
            </Text>
            <Button title={t('holds.edit')} variant="text" onPress={holds.onOpen} disabled={isBusy} />
            <Button title={common('actions.clear')} variant="text" onPress={holds.onClear} disabled={isBusy} />
          </View>
        ) : null}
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
            ListEmptyComponent={
              <NothingToChoose
                name={name}
                isMarked={isMarked}
                isOutOfReach={isMarked && isOffline && holds.needsSignal === true}
                state={state}
                onRetry={onRetry}
                isOffline={isOffline}
                isShared={isShared}
              />
            }
            ListFooterComponent={footer()}
          />
          {isBusy && busyLabel !== undefined ? (
            <View style={styles.busy}>
              <ActivityIndicator size="large" accessibilityLabel={busyLabel} />
            </View>
          ) : null}
        </View>
      </ReadableColumn>
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, gap: spacing[3] },
  column: { flex: 1, gap: spacing[3] },
  search: { paddingHorizontal: spacing[4] },
  marked: { flexDirection: 'row', alignItems: 'center', gap: spacing[2], paddingHorizontal: spacing[4] },
  marks: { flex: 1 },
  list: { flex: 1 },
  loading: { paddingVertical: spacing[8], alignItems: 'center' },
  more: { paddingVertical: spacing[4] },
  busy: { ...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center' },
});
