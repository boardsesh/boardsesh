import { forwardRef, useCallback, useMemo, type ComponentType, type ReactNode } from 'react';
import { StyleSheet, View, type FlatListProps } from 'react-native';
import { BottomSheetFlatList } from '@expo/ui/community/bottom-sheet';
import { useTranslation } from 'react-i18next';
import { Button } from '../../Button';
import { ModalSheet } from '../../ModalSheet';
import { PressableSurface } from '../../PressableSurface';
import { SheetTopBar } from '../../SheetTopBar';
import { withSheetBottomInset } from '../../sheet-content-inset';
import { Text } from '../../Text';
import { ClimberCellLine } from './ClimberCell';
import { ClimberNoteRow } from './ClimberNoteRow';
import { ClimbersSkeleton } from './ClimbersSkeleton';
import { EveryoneFilterChips } from './EveryoneFilterChips';
import type { ClimberEntry, EveryoneFilters, EveryoneListItem } from './climber-log-model';
import type { LogWords } from './use-log-words';
import { useWindowBottomInset } from '../../../hooks/use-window-bottom-inset';
import { getCachedNumberFormat } from '../../../lib/intl-formatter-cache';
import type { ManagedSheetHandle } from '../../../providers/sheet-presentation-provider';
import { useTheme } from '../../../providers/theme-provider';
import { spacing } from '../../../theme/tokens';

// The bottom-sheet-aware list scrolls within the native sheet detent (its
// virtualization plugs into the sheet's gesture handling).
const SheetFlatList = BottomSheetFlatList as ComponentType<FlatListProps<EveryoneListItem>>;

const SNAP_POINTS = ['90%'];
const MIN_TARGET = 44;
/** A note in the list is read, not skimmed. */
const NOTE_LINES = 6;
// Past the halfway point of the last screenful, the next page is already on
// its way by the time the climber reaches the end.
const END_REACHED_THRESHOLD = 0.5;

/** What stands under the last row. */
export type EveryoneListFooter = 'none' | 'loading' | 'failed' | 'more';

export type EveryoneSheetViewProps = {
  visible: boolean;
  /** How many other climbers logged it, or null when there is no number. */
  count: number | null;
  /** "V4+ · Guessing Games". */
  subtitle?: string;
  items: EveryoneListItem[];
  filters: EveryoneFilters;
  angle: number;
  columns: 1 | 2;
  likeYouAvailable: boolean;
  words: LogWords;
  footer: EveryoneListFooter;
  /** Why the list is empty, or null while that is not known yet. */
  emptyText: string | null;
  /** The way out of an empty list the chips caused. Left out when they did not. */
  onClearFilters?: () => void;
  onToggleFilter: (filter: keyof EveryoneFilters) => void;
  onPressEntry: (entry: ClimberEntry) => void;
  renderSocial?: (entry: ClimberEntry) => ReactNode;
  renderVideos?: (entry: ClimberEntry) => ReactNode;
  renderFollow?: (entry: ClimberEntry) => ReactNode;
  onEndReached: () => void;
  onLoadMore: () => void;
  onRetry: () => void;
  onClose: () => void;
  onFullyDismissed?: () => void;
  onPresented?: () => void;
  /** A sheet that opens over this one: it has to be mounted inside it. */
  children?: ReactNode;
};

function keyExtractor(item: EveryoneListItem): string {
  return item.key;
}

/**
 * Everybody who logged the climb: the ones with a note first, then the rest two
 * to a line. Props only, so the stories can show every state without a server.
 */
export const EveryoneSheetView = forwardRef<ManagedSheetHandle, EveryoneSheetViewProps>(function EveryoneSheetView(
  {
    visible,
    count,
    subtitle,
    items,
    filters,
    angle,
    columns,
    likeYouAvailable,
    words,
    footer,
    emptyText,
    onClearFilters,
    onToggleFilter,
    onPressEntry,
    renderSocial,
    renderVideos,
    renderFollow,
    onEndReached,
    onLoadMore,
    onRetry,
    onClose,
    onFullyDismissed,
    onPresented,
    children,
  },
  ref,
) {
  const { t, i18n } = useTranslation('session');
  const { t: tCommon } = useTranslation('common');
  const { t: tYou } = useTranslation('you');
  const { systemColors } = useTheme();
  const { likeYou } = filters;
  // Rows run under the sheet's bottom edge; the last one still clears it.
  const bottomInset = useWindowBottomInset();
  const listContentStyle = useMemo(() => withSheetBottomInset(styles.listContent, bottomInset), [bottomInset]);

  const renderItem = useCallback(
    ({ item }: { item: EveryoneListItem }) => {
      switch (item.kind) {
        case 'heading': {
          const isNotes = item.section === 'notes';
          return (
            <View
              style={[styles.heading, isNotes ? undefined : [styles.ruled, { borderTopColor: systemColors.separator }]]}
            >
              <Text emphasized variant="subheadline" accessibilityRole="header">
                {isNotes ? t('mobile.climberLogs.notesHeading') : t('mobile.climberLogs.everyone.title')}
              </Text>
              {isNotes ? null : (
                <Text variant="footnote" color={systemColors.secondaryLabel} style={styles.headingHint}>
                  {likeYou ? t('mobile.climberLogs.everyone.sharedHint') : t('mobile.climberLogs.everyone.sortHint')}
                </Text>
              )}
            </View>
          );
        }
        case 'note':
          return (
            <ClimberNoteRow
              entry={item.entry}
              words={words}
              noteLines={NOTE_LINES}
              onPress={onPressEntry}
              renderSocial={renderSocial}
              renderVideos={renderVideos}
              renderFollow={renderFollow}
            />
          );
        default:
          return <ClimberCellLine entries={item.entries} columns={columns} words={words} onPress={onPressEntry} />;
      }
    },
    [
      columns,
      likeYou,
      onPressEntry,
      renderFollow,
      renderSocial,
      renderVideos,
      systemColors.secondaryLabel,
      systemColors.separator,
      t,
      words,
    ],
  );

  const listHeader = useMemo(
    () => (
      <EveryoneFilterChips
        filters={filters}
        angle={angle}
        likeYouAvailable={likeYouAvailable}
        onToggle={onToggleFilter}
      />
    ),
    [filters, angle, likeYouAvailable, onToggleFilter],
  );

  const listFooter = useMemo(() => {
    switch (footer) {
      case 'loading':
        return <ClimbersSkeleton />;
      case 'failed':
        return (
          <View style={styles.failed}>
            <Text variant="footnote" color={systemColors.secondaryLabel}>
              {t('mobile.climberLogs.everyone.loadMoreError')}
            </Text>
            <Button title={tCommon('mobile.offlineState.retry')} variant="tonal" size="small" onPress={onRetry} />
          </View>
        );
      case 'more':
        // For a page that held only climbers already listed: it adds no rows,
        // the list does not grow, and end-reach would never fire again.
        return (
          <PressableSurface onPress={onLoadMore} feedback="opacity" accessibilityRole="button" style={styles.more}>
            <Text variant="footnote" color={systemColors.accent}>
              {t('mobile.climberLogs.everyone.loadMore')}
            </Text>
          </PressableSurface>
        );
      default:
        return null;
    }
  }, [footer, onLoadMore, onRetry, systemColors.accent, systemColors.secondaryLabel, t, tCommon]);

  const listEmpty = useMemo(
    () =>
      emptyText ? (
        <View style={styles.empty}>
          <Text variant="subheadline" color={systemColors.secondaryLabel} style={styles.emptyText}>
            {emptyText}
          </Text>
          {onClearFilters ? (
            <Button
              title={tYou('mobile.logbook.clearFilters')}
              variant="tonal"
              over="glass"
              size="small"
              minHeight={MIN_TARGET}
              onPress={onClearFilters}
            />
          ) : null}
        </View>
      ) : null,
    [emptyText, onClearFilters, systemColors.secondaryLabel, tYou],
  );

  return (
    <ModalSheet
      ref={ref}
      surfaceSize="list"
      bodyClearsBottomInset
      visible={visible}
      snapPoints={SNAP_POINTS}
      onClose={onClose}
      onFullyDismissed={onFullyDismissed}
      onPresented={onPresented}
      header={
        <SheetTopBar
          title={
            count === null
              ? t('mobile.climberLogs.title')
              : t('mobile.climberLogs.climberCount', {
                  count,
                  formattedCount: getCachedNumberFormat(i18n.language).format(count),
                })
          }
          subtitle={subtitle}
          leading={{ kind: 'close', onPress: onClose }}
        />
      }
    >
      <SheetFlatList
        data={items}
        renderItem={renderItem}
        keyExtractor={keyExtractor}
        ListHeaderComponent={listHeader}
        ListEmptyComponent={listEmpty ?? undefined}
        ListFooterComponent={listFooter ?? undefined}
        onEndReached={onEndReached}
        onEndReachedThreshold={END_REACHED_THRESHOLD}
        style={styles.list}
        contentContainerStyle={listContentStyle}
        showsVerticalScrollIndicator={false}
      />
      {children}
    </ModalSheet>
  );
});

const styles = StyleSheet.create({
  list: {
    flex: 1,
  },
  listContent: {
    paddingHorizontal: spacing[4],
    paddingBottom: spacing[4],
  },
  heading: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    columnGap: spacing[2],
    paddingTop: spacing[3],
    paddingBottom: spacing[2],
  },
  headingHint: {
    flexShrink: 1,
  },
  ruled: {
    marginTop: spacing[2],
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  more: {
    minHeight: MIN_TARGET,
    justifyContent: 'center',
  },
  failed: {
    alignItems: 'flex-end',
    gap: spacing[2],
    paddingVertical: spacing[3],
  },
  empty: {
    alignItems: 'center',
    gap: spacing[3],
    paddingVertical: spacing[6],
  },
  emptyText: {
    textAlign: 'center',
  },
});
