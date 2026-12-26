import { forwardRef, useCallback, useMemo, useRef, type ComponentRef, type ComponentType, type ReactNode } from 'react';
import { StyleSheet, View, useWindowDimensions, type FlatListProps } from 'react-native';
import { BottomSheetFlatList } from '@expo/ui/community/bottom-sheet';
import { useTranslation } from 'react-i18next';
import type { LogbookEntry } from '@boardsesh/board-react';
import type { LogbookEntryRowProps } from '../LogbookEntryRow';
import type { ClimbTimeline, LedgerAngleSection } from '@boardsesh/profile-stats';
import { ModalSheet } from '../../ModalSheet';
import { SheetTopBar } from '../../SheetTopBar';
import { withSheetBottomInset } from '../../sheet-content-inset';
import { Text } from '../../Text';
import { LogbookAngleLine } from './LogbookAngleLine';
import { LogbookDay } from './LogbookDay';
import { LogbookDayRun } from './LogbookDayRun';
import { LogbookProjectHeader, type ProjectHistory } from './LogbookProjectHeader';
import { formatLedgerDayLabel, type LedgerDayKeys } from './day-label';
import { buildFullLogbookItems, type FullLogbookItem } from './full-logbook-items';
import { useWindowBottomInset } from '../../../hooks/use-window-bottom-inset';
import { NudgeViewport, useNudgeViewport } from '../../../lib/offline-nudges/nudge-viewport';
import type { ManagedSheetHandle } from '../../../providers/sheet-presentation-provider';
import { spacing } from '../../../theme/tokens';

// The bottom-sheet-aware list scrolls within the native sheet detent (its
// virtualization plugs into the sheet's gesture handling).
const SheetFlatList = BottomSheetFlatList as ComponentType<FlatListProps<FullLogbookItem>>;

const SNAP_POINTS = ['90%'];
/** From this text size up a day's number stands over its logs, so they keep the sheet's width. */
const STACK_FONT_SCALE = 1.3;

export type LogbookFullSheetViewProps = {
  visible: boolean;
  /** "V4+ · Guessing Games". */
  subtitle?: string;
  timeline: ClimbTimeline<LogbookEntry>;
  /** How the climb went at each angle. Listed when there is more than one. */
  angles: readonly LedgerAngleSection<LogbookEntry>[];
  /** The angle the board is set to. */
  boardAngle: number;
  boardName: string;
  showMirrorTag: boolean;
  history: ProjectHistory;
  /** The one log whose note is asked for with its question, or null. */
  promptUuid: string | null;
  /** Days the climber opened, by day key. */
  openedDays: ReadonlySet<string>;
  /** Local "today" and "yesterday", as day keys. */
  dayKeys: LedgerDayKeys;
  onOpenDays: (dayKeys: readonly string[]) => void;
  onWriteNote: (entry: LogbookEntry) => void;
  onNotePromptSeen: (entry: LogbookEntry) => void;
  /** The videos on a log, or null. */
  renderVideos?: LogbookEntryRowProps['renderVideos'];
  onClose: () => void;
  onFullyDismissed?: () => void;
  onPresented?: () => void;
  /** The note composer, which opens over this sheet: it has to be mounted inside it. */
  children?: ReactNode;
};

function keyExtractor(item: FullLogbookItem): string {
  return item.key;
}

/**
 * The climber's whole history on one climb, told as a project. Props only, so
 * the stories can show every state without an account.
 */
export const LogbookFullSheetView = forwardRef<ManagedSheetHandle, LogbookFullSheetViewProps>(
  function LogbookFullSheetView(
    {
      visible,
      subtitle,
      timeline,
      angles,
      boardAngle,
      boardName,
      showMirrorTag,
      history,
      promptUuid,
      openedDays,
      dayKeys: { todayKey, yesterdayKey },
      onOpenDays,
      onWriteNote,
      onNotePromptSeen,
      renderVideos,
      onClose,
      onFullyDismissed,
      onPresented,
      children,
    },
    ref,
  ) {
    const { t } = useTranslation('session');
    const { fontScale } = useWindowDimensions();
    const stacked = fontScale >= STACK_FONT_SCALE;
    // Rows run under the sheet's bottom edge; the last one still clears it.
    const bottomInset = useWindowBottomInset();
    const listContentStyle = useMemo(() => withSheetBottomInset(styles.listContent, bottomInset), [bottomInset]);
    // Tells the question under the newest log when it scrolls into view.
    const listRef = useRef<ComponentRef<typeof View>>(null);
    const viewport = useNudgeViewport(listRef);
    // Again once the sheet has settled: it can be laid out while still on its way up.
    const handlePresented = useCallback(() => {
      viewport.onScroll();
      onPresented?.();
    }, [viewport, onPresented]);

    const complete = history.kind === 'complete';
    const items = useMemo(
      () => buildFullLogbookItems(timeline, openedDays, angles, complete),
      [timeline, openedDays, angles, complete],
    );
    const header = useMemo(() => <LogbookProjectHeader timeline={timeline} history={history} />, [timeline, history]);

    // Strings, so `renderItem` keeps its identity until the calendar day turns.
    const todayLabel = t('mobile.logbook.dayToday');
    const yesterdayLabel = t('mobile.logbook.dayYesterday');
    const renderItem = useCallback(
      ({ item }: { item: FullLogbookItem }) => {
        switch (item.kind) {
          case 'day':
            return (
              <LogbookDay
                day={item.day}
                dayLabel={formatLedgerDayLabel(item.day.dayKey, { todayKey, yesterdayKey, todayLabel, yesterdayLabel })}
                numbered={complete}
                promptUuid={promptUuid}
                stacked={stacked}
                showMirrorTag={showMirrorTag}
                boardName={boardName}
                onWriteNote={onWriteNote}
                onNotePromptSeen={onNotePromptSeen}
                renderVideos={renderVideos}
              />
            );
          case 'run':
            return <LogbookDayRun run={item.run} stacked={stacked} onOpen={onOpenDays} />;
          case 'anglesHeading':
            return (
              <Text emphasized variant="subheadline" accessibilityRole="header" style={styles.anglesHeading}>
                {t('mobile.logbook.project.byAngle')}
              </Text>
            );
          default:
            return <LogbookAngleLine section={item.section} isBoardAngle={item.section.angle === boardAngle} />;
        }
      },
      [
        boardAngle,
        boardName,
        complete,
        onNotePromptSeen,
        onOpenDays,
        onWriteNote,
        promptUuid,
        renderVideos,
        showMirrorTag,
        stacked,
        t,
        todayKey,
        todayLabel,
        yesterdayKey,
        yesterdayLabel,
      ],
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
        onPresented={handlePresented}
        header={
          <SheetTopBar
            title={t('mobile.logbook.project.title')}
            subtitle={subtitle}
            leading={{ kind: 'close', onPress: onClose }}
          />
        }
      >
        <NudgeViewport.Provider value={viewport}>
          <View ref={listRef} collapsable={false} style={styles.list}>
            <SheetFlatList
              data={items}
              renderItem={renderItem}
              keyExtractor={keyExtractor}
              ListHeaderComponent={header}
              onScroll={viewport.onScroll}
              style={styles.list}
              contentContainerStyle={listContentStyle}
              showsVerticalScrollIndicator={false}
            />
          </View>
        </NudgeViewport.Provider>
        {children}
      </ModalSheet>
    );
  },
);

const styles = StyleSheet.create({
  list: {
    flex: 1,
  },
  listContent: {
    paddingHorizontal: spacing[4],
    paddingTop: spacing[3],
    paddingBottom: spacing[4],
  },
  anglesHeading: {
    paddingTop: spacing[4],
    paddingBottom: spacing[1],
  },
});
