import { PressableSurface } from '../PressableSurface';
import { useCallback, useMemo, useRef, type ComponentRef } from 'react';
import { View, Platform, StyleSheet } from 'react-native';
import { BottomSheetModal, BottomSheetFlatList } from '../sheet-presentation';
import { useWindowBottomInset } from '../../hooks/use-window-bottom-inset';
import { useTranslation } from 'react-i18next';
import type { AscentFeedItem } from '@boardsesh/graphql/operations';
import { parseTickTime } from '@boardsesh/profile-stats';
import { displayedAttemptCount, normalizeLogbookQuality } from '@boardsesh/logbook';
import { MEDIUM_SNAP_POINTS, androidSafeSnapPoints } from '../sheet-snap-points';
import { socialOf } from '../climb-videos/use-row-social';
import { useSocialWords } from '../comments/use-social-words';
import { Text } from '../Text';
import { Icon } from '../Icon';
import { type IconName } from '../icon-map';
import { useManagedSheet } from '../../providers/sheet-presentation-provider';
import { useTheme } from '../../providers/theme-provider';
import { iosSystemColors } from '../../theme/ios-colors';
import { spacing, borderRadius } from '../../theme/tokens';
import { hapticSelection } from '../../lib/haptics';
import { useIosSheetBackgroundStyle } from '../use-ios-sheet-background-style';
import type { LogbookEntryIntent } from './use-logbook-entry-actions';

type LogbookEntryChooserSheetProps = {
  /** The grouped day's entries, newest first. Opens with length > 1 (a
   *  single-entry row acts directly), but the sequential-delete flow prunes
   *  entries in place, so the list can shrink to one before the sheet closes. */
  entries: AscentFeedItem[];
  /** What the pick routes to — worded in the title so the climber knows what
   *  tapping an entry will do. */
  intent: LogbookEntryIntent;
  onPick: (entry: AscentFeedItem) => void;
  /** Delete intent only: shown under the list while it holds two or more entries. */
  onDeleteAll?: () => void;
  onDismiss: () => void;
};

const chooserKeyExtractor = (entry: AscentFeedItem) => entry.uuid;

// Same status iconography as the logbook rows (bolt / filled tick / X) — the
// earlier outline-circle glyphs read as radio buttons and invited a
// select-them-all mental model this one-at-a-time sheet doesn't have.
const STATUS_ICON: Record<AscentFeedItem['status'], IconName> = {
  flash: 'flash',
  send: 'tick',
  attempt: 'close',
};

const INTENT_ICON: Record<LogbookEntryIntent, IconName> = { edit: 'edit', delete: 'delete', social: 'comment' };

/**
 * Day-entries chooser for a grouped logbook row: swipe-edit, swipe-delete or
 * Likes and comments on a row that collapses several same-day entries must act
 * on ONE tick, so the climber picks which. Delete also offers "Delete all" under the list; it
 * goes through its own confirm dialog and one Undo restores every entry.
 */
export function LogbookEntryChooserSheet({
  entries,
  intent,
  onPick,
  onDeleteAll,
  onDismiss,
}: LogbookEntryChooserSheetProps) {
  const { t, i18n } = useTranslation('you');
  const socialWords = useSocialWords();
  const { systemColors, brandColors } = useTheme();
  const iosBackgroundStyle = useIosSheetBackgroundStyle();
  const windowInsetBottom = useWindowBottomInset();
  const sheetRef = useRef<ComponentRef<typeof BottomSheetModal>>(null);
  const managed = useManagedSheet({ open: true, sheetRef, onClose: onDismiss });
  const snapPoints = useMemo(() => androidSafeSnapPoints(MEDIUM_SNAP_POINTS), []);

  const handlePick = useCallback(
    (entry: AscentFeedItem) => {
      hapticSelection();
      onPick(entry);
    },
    [onPick],
  );

  const renderEntry = useCallback(
    ({ item: entry }: { item: AscentFeedItem }) => {
      const resolveStatusColor = () => {
        if (entry.status === 'flash') {
          return brandColors.warning;
        }
        if (entry.status === 'send') {
          return brandColors.success;
        }
        return iosSystemColors.systemOrange;
      };
      const statusColor = resolveStatusColor();
      // Effective quality so a Kilter-pulled tick shows the climber's own synced rating.
      const quality = normalizeLogbookQuality(entry.effectiveQuality ?? entry.quality);
      const timeLabel = parseTickTime(entry.climbedAt)
        .toDate()
        .toLocaleTimeString(i18n.language, { hour: 'numeric', minute: '2-digit' });
      const { likes, comments } = socialOf([entry.uuid]);
      const meta = [
        t('mobile.logbook.tries', { count: displayedAttemptCount(entry.attemptCount) }),
        quality != null ? t('mobile.logbook.row.stars', { count: quality }) : null,
        intent === 'social' ? socialWords(likes, comments) : null,
      ]
        .filter(Boolean)
        .join(' · ');
      return (
        <PressableSurface
          onPress={() => handlePick(entry)}
          accessibilityRole="button"
          accessibilityLabel={`${timeLabel}, ${meta}`}
          style={({ pressed }) => [
            styles.entryRow,
            { backgroundColor: systemColors.secondaryBackground },
            pressed && styles.entryRowPressed,
          ]}
        >
          <Icon name={STATUS_ICON[entry.status]} size={20} color={statusColor} />
          <View style={styles.entryText}>
            <Text variant="body" style={styles.entryTime}>
              {timeLabel}
            </Text>
            <Text variant="footnote" color={systemColors.secondaryLabel}>
              {meta}
            </Text>
          </View>
          <Icon
            name={INTENT_ICON[intent]}
            size={18}
            color={intent === 'delete' ? brandColors.error : systemColors.secondaryLabel}
          />
        </PressableSurface>
      );
    },
    [brandColors, systemColors, i18n.language, t, socialWords, intent, handlePick],
  );

  const titles = {
    edit: t('mobile.logbook.chooser.editTitle'),
    delete: t('mobile.logbook.chooser.deleteTitle'),
    social: t('mobile.logbook.chooser.commentsTitle'),
  };
  const title = titles[intent];
  const showDeleteAll = intent === 'delete' && onDeleteAll != null && entries.length > 1;
  const deleteAllFooter = showDeleteAll ? (
    <PressableSurface
      onPress={() => {
        hapticSelection();
        onDeleteAll();
      }}
      accessibilityRole="button"
      style={({ pressed }) => [
        styles.entryRow,
        styles.deleteAllRow,
        { backgroundColor: systemColors.secondaryBackground },
        pressed && styles.entryRowPressed,
      ]}
    >
      <Icon name="delete" size={18} color={brandColors.error} />
      <Text variant="body" color={brandColors.error} style={styles.entryTime}>
        {t('mobile.logbook.chooser.deleteAll', { count: entries.length })}
      </Text>
    </PressableSurface>
  ) : null;

  return (
    <BottomSheetModal
      surfaceSize="list"
      accessibilityLabel={title}
      onRequestClose={managed.handle.dismiss}
      ref={sheetRef}
      index={0}
      snapPoints={snapPoints}
      enableDynamicSizing={false}
      enablePanDownToClose
      onChange={managed.onChange}
      handleIndicatorStyle={{ backgroundColor: systemColors.tertiaryLabel }}
      backgroundStyle={Platform.OS === 'ios' ? iosBackgroundStyle : { backgroundColor: systemColors.background }}
    >
      <BottomSheetFlatList
        data={entries}
        keyExtractor={chooserKeyExtractor}
        contentContainerStyle={[styles.content, { paddingBottom: windowInsetBottom + spacing[6] }]}
        ListHeaderComponent={
          <Text variant="headline" style={styles.title}>
            {title}
          </Text>
        }
        renderItem={renderEntry}
        ListFooterComponent={deleteAllFooter ?? undefined}
      />
    </BottomSheetModal>
  );
}

const styles = StyleSheet.create({
  content: { width: '100%', maxWidth: 672, alignSelf: 'center', paddingHorizontal: spacing[4], gap: spacing[2] },
  title: {
    marginBottom: spacing[2],
  },
  entryRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[3],
    paddingVertical: spacing[3],
    paddingHorizontal: spacing[3],
    borderRadius: borderRadius.md,
    minHeight: 44,
  },
  entryRowPressed: { opacity: 0.7 },
  deleteAllRow: {
    justifyContent: 'center',
    gap: spacing[2],
    marginTop: spacing[2],
  },
  entryText: {
    flex: 1,
    minWidth: 0,
  },
  entryTime: {
    fontWeight: '600',
  },
});
