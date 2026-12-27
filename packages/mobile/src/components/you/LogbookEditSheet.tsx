import { ContentAudienceControl } from '../privacy/ContentAudienceControl';
import { type RefObject, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { View, StyleSheet } from 'react-native';
import { type BottomSheet } from '../sheet-presentation';
import { useTranslation } from 'react-i18next';
import { useQueryClient } from '@tanstack/react-query';
import { useUpdateTick, useDeleteTick } from '@boardsesh/board-react';
import { SHARED_EVENTS } from '@boardsesh/analytics';
import { formatBoardDisplayName } from '@boardsesh/board-config';
import { useBoardAngleOptions } from '../../hooks/use-board-angle-options';
import type { BoardName } from '@boardsesh/shared-schema';
import { track } from '../../lib/analytics';
import type { AscentFeedItem, UpdateTickInput, TickBoardOption } from '@boardsesh/graphql/operations';
import { Text } from '../Text';
import { getGradeColor } from '@boardsesh/board-constants/grade-colors';
import { Icon } from '../Icon';
import { NavigationChevron } from '../NavigationChevron';
import { PressableSurface } from '../PressableSurface';
import { TickBoardPicker } from './TickBoardPicker';
import { Sheet } from '../Sheet';
import { SheetTopBar } from '../SheetTopBar';
import { StarRating } from '../StarRating';
import { SegmentedControl } from '../SegmentedControl';
import { GradeSingleSelectRail } from '../grade';
import { useSprayTickStats } from '../play-drawer/use-spray-tick-stats';
import { getGradeLabel } from '../../lib/grade-label';
import {
  EDIT_TICK_SNAP_POINTS,
  TICK_ANGLE_ROW_HEIGHT,
  TICK_RAIL_ROW_HEIGHT,
  TICK_RAIL_TRAIL_INSET,
  TickAngleControl,
  TickCountRail,
  TickDateRow,
  TickDestructiveRow,
  TickFormRow,
  TickNoteField,
  shouldShowAngleRow,
} from '../tick';
import {
  clampToNow,
  selectedTickReportingTime,
  toEditableDate,
  MAXIMUM_CLIMBED_AT_REFRESH_MS,
} from '../logbook/climbed-at';
import { useGrades } from '../../lib/graphql/hooks';
import { videoLogs } from '../../lib/climb-videos/video-logs';
import { isSprayFirstSendGradeRequired } from '../../lib/graphql/extract-error-message';
import { refreshVideoLists } from '../../lib/climb-videos/video-lists';
import { hapticSuccess, hapticError } from '../../lib/haptics';
import { spacing } from '../../theme/tokens';
import { useTheme } from '../../providers/theme-provider';
import { useToast } from '../../providers/toast-provider';
import { useConfirm } from '../../providers/dialog-provider';
import { useVideosOnLogs } from '../climb-videos/use-videos-on-logs';
import { askToDeleteLogs } from './ask-to-delete-logs';

type TickStatus = 'flash' | 'send' | 'attempt';

type LogbookEditSheetProps = {
  sheetRef: RefObject<BottomSheet | null>;
  ascent: AscentFeedItem | null;
  /** Rejected offline first send, possibly absent from the server. */
  gradeRequired?: boolean;
  onClose: () => void;
};

/**
 * Edit (status / grade / angle / stars / tries / note) or delete a logged ascent.
 *
 * Shares its whole chassis with the create sheet (LogAscentSheet/QuickTickBar):
 * the same `TickFormRow` beat and two vertical seams, the same chips and stars.
 * Cancel and Save sit in a `SheetTopBar` (the create sheet keeps its bottom bar). Row labels come from the
 * shared `mobile.tick.*` family in `climbs` for the same reason — a climber who
 * logs a send and then edits it should not see the form redrawn.
 */
export function LogbookEditSheet({ sheetRef, ascent, onClose, gradeRequired = false }: LogbookEditSheetProps) {
  const { t } = useTranslation('you');
  const { t: tTick } = useTranslation('climbs');
  const { systemColors, brandColors } = useTheme();
  const { showToast } = useToast();
  const confirm = useConfirm();
  const queryClient = useQueryClient();
  const updateTick = useUpdateTick();
  const deleteTick = useDeleteTick();
  // Save and delete hit the same tick UUID — never let one fire while the other
  // is in flight, or a concurrent edit+delete can corrupt the row. Both controls
  // disable (and both handlers bail) whenever either mutation is pending. The
  // delete also goes through a modal Alert, which blocks the save button behind
  // it, so this closes the window completely.
  // Nor while Delete finds out what it has to ask: that takes a moment too.
  const [isAsking, setIsAsking] = useState(false);
  const isMutating = updateTick.isPending || deleteTick.isPending || isAsking;
  const gradesQuery = useGrades(ascent?.boardType ?? '', !!ascent);
  const grades = gradesQuery.data ?? [];

  const [boardPickerOpen, setBoardPickerOpen] = useState(false);
  const [selectedBoard, setSelectedBoard] = useState<TickBoardOption | null | undefined>(undefined);
  const [pickedStatus, setPickedStatus] = useState<TickStatus>();
  const status = pickedStatus ?? ascent?.status ?? 'send';
  // Undefined leaves the historical grade untouched. Null explicitly clears it.
  const [pickedGrade, setPickedGrade] = useState<number | null>();
  const [quality, setQuality] = useState<number | undefined>(undefined);
  const qualityEdited = useRef(false);
  const [attemptCount, setAttemptCount] = useState(1);
  const [climbedAt, setClimbedAt] = useState(() => new Date());
  const [hasClimbedAtChanged, setHasClimbedAtChanged] = useState(false);
  const hasPickedTimeRef = useRef(false);
  const [maximumClimbedAtDate, setMaximumClimbedAtDate] = useState(() => new Date());
  const [comment, setComment] = useState('');
  const [pickedAngle, setPickedAngle] = useState<number>();
  const angle = pickedAngle ?? ascent?.angle ?? 0;
  // A failed save or delete prints here, in the top bar's always-reserved
  // error slot, instead of a toast the sheet itself covers.
  const [lastError, setLastError] = useState<string | null>(null);
  const [serverGradeRequiredAt, setServerGradeRequiredAt] = useState<number>();

  // Valid angles come from the static per-board table (what web and the
  // play-drawer angle selector use) — robust and offline, unlike a per-board
  // query.
  const angles = useBoardAngleOptions(ascent?.boardType as BoardName | undefined);

  const newSend = !!ascent && status !== 'attempt' && (ascent.status === 'attempt' || angle !== ascent.angle);
  const { requiresGrade } = useSprayTickStats({
    boardName: ascent?.boardType ?? '',
    layoutId: ascent?.layoutId ?? undefined,
    climbUuid: ascent?.climbUuid ?? '',
    angle,
    statsAngle: ascent?.angle,
    difficulty: ascent?.consensusDifficultyName ?? getGradeLabel(ascent?.consensusDifficulty),
    visible: newSend,
  });
  // A snapshot can outlive a withdrawal. On a first send the climber must
  // deliberately pick a grade, even if they pick the historical grade again.
  const needsGrade =
    status !== 'attempt' &&
    (gradeRequired || (newSend && requiresGrade) || serverGradeRequiredAt === angle) &&
    pickedGrade == null;
  const difficulty = needsGrade || pickedGrade === null ? null : (pickedGrade ?? ascent?.difficulty ?? null);

  // Re-seed the form whenever a different ascent opens the sheet.
  useEffect(() => {
    if (!ascent) {
      return;
    }
    setBoardPickerOpen(false);
    setSelectedBoard(undefined);
    setPickedStatus(undefined);
    setPickedGrade(undefined);
    setQuality(ascent.quality ?? undefined);
    qualityEdited.current = false;
    setAttemptCount(Math.max(1, ascent.attemptCount));
    setClimbedAt(toEditableDate(ascent.climbedAt));
    setHasClimbedAtChanged(false);
    hasPickedTimeRef.current = false;
    setComment(ascent.comment ?? '');
    setPickedAngle(undefined);
    setLastError(null);
    setServerGradeRequiredAt(undefined);
  }, [ascent]);

  useEffect(() => {
    if (!ascent?.uuid) {
      return undefined;
    }
    setMaximumClimbedAtDate(new Date());
    const intervalId = setInterval(() => setMaximumClimbedAtDate(new Date()), MAXIMUM_CLIMBED_AT_REFRESH_MS);
    return () => clearInterval(intervalId);
  }, [ascent?.uuid]);

  const statusOptions = useMemo<{ key: TickStatus; label: string }[]>(
    () => [
      { key: 'flash', label: t('mobile.logbook.status.flash') },
      { key: 'send', label: t('mobile.logbook.status.send') },
      { key: 'attempt', label: t('mobile.logbook.status.attempt') },
    ],
    [t],
  );

  const handleStatusSelect = useCallback((nextStatus: TickStatus) => {
    setPickedStatus(nextStatus);
  }, []);

  const handleClimbedAtChange = useCallback((next: Date, editedPart: 'date' | 'time') => {
    if (editedPart === 'time') {
      hasPickedTimeRef.current = true;
    }
    setHasClimbedAtChanged(true);
    setClimbedAt(next);
  }, []);

  const handleFutureAdjusted = useCallback(() => {
    showToast(tTick('mobile.tick.futureTimeAdjusted'), 'warning');
  }, [showToast, tTick]);

  const handleGradeSelect = useCallback((difficultyId: number | undefined) => {
    setPickedGrade(difficultyId ?? null);
  }, []);

  const handleQualitySelect = useCallback((rating: number | undefined) => {
    qualityEdited.current = true;
    setQuality(rating || undefined);
  }, []);

  const handleClose = useCallback(() => {
    sheetRef.current?.close();
  }, [sheetRef]);

  // The header's grade stripe paints from what the climber has picked right now,
  // falling back to the grade the ascent was logged at while the board's grade
  // list is still loading.
  const selectedGradeName = useMemo(
    () => grades.find((grade) => grade.difficultyId === difficulty)?.name,
    [grades, difficulty],
  );

  const save = useCallback(() => {
    if (!ascent || isMutating || needsGrade) {
      return;
    }
    setLastError(null);
    const finalAttemptCount = status === 'flash' ? 1 : attemptCount;
    const input: UpdateTickInput = {
      ...(status !== ascent.status && { status }),
      ...(pickedGrade !== undefined && { difficulty }),
      ...(qualityEdited.current && { quality: quality ?? null }),
      ...((qualityEdited.current || pickedGrade !== undefined) && { opinionAngle: angle }),
      qualityEdited: qualityEdited.current,
      difficultyEdited: pickedGrade !== undefined,
      opinionAt: new Date().toISOString(),
      ...((finalAttemptCount !== ascent.attemptCount || status !== ascent.status) && {
        attemptCount: finalAttemptCount,
      }),
      ...(comment !== (ascent.comment ?? '') && { comment }),
      ...(angle !== ascent.angle && { angle }),
    };
    if (selectedBoard !== undefined) {
      input.boardUuid = selectedBoard?.uuid ?? null;
    }
    if (hasClimbedAtChanged) {
      const selectedDate = clampToNow(climbedAt);
      input.climbedAt = selectedDate.toISOString();
      input.reportingTime = selectedTickReportingTime(selectedDate, hasPickedTimeRef.current);
    }
    updateTick.mutate(
      {
        uuid: ascent.uuid,
        input,
      },
      {
        onSuccess: () => {
          track(SHARED_EVENTS.LogbookEntryEdited, { method: 'sheet' });
          hapticSuccess();
          sheetRef.current?.close();
        },
        onError: (error) => {
          hapticError();
          if (isSprayFirstSendGradeRequired(error)) {
            setServerGradeRequiredAt(angle);
            return;
          }
          setLastError(t('mobile.logbook.saveError'));
        },
      },
    );
  }, [
    ascent,
    angle,
    attemptCount,
    climbedAt,
    comment,
    difficulty,
    hasClimbedAtChanged,
    isMutating,
    needsGrade,
    pickedGrade,
    quality,
    selectedBoard,
    sheetRef,
    status,
    t,
    updateTick,
  ]);

  const countVideos = useVideosOnLogs();
  const confirmDelete = useCallback(async () => {
    if (!ascent || isMutating) {
      return;
    }
    setIsAsking(true);
    const confirmed = await askToDeleteLogs([ascent], countVideos, confirm, t).finally(() => setIsAsking(false));
    if (!confirmed) {
      return;
    }
    setLastError(null);
    const withVideos = confirmed.withVideos.has(ascent.uuid);
    deleteTick.mutate(withVideos ? { uuid: ascent.uuid, withVideos } : ascent.uuid, {
      onSuccess: () => {
        refreshVideoLists(queryClient);
        track(SHARED_EVENTS.LogbookEntryDeleted, { method: 'sheet' });
        videoLogs.forgetLog(ascent.uuid);
        sheetRef.current?.close();
      },
      onError: () => {
        hapticError();
        setLastError(t('mobile.logbook.deleteError'));
      },
    });
  }, [ascent, isMutating, countVideos, confirm, deleteTick, queryClient, sheetRef, t]);

  const openBoardPicker = useCallback(() => setBoardPickerOpen(true), []);
  const closeBoardPicker = useCallback(() => setBoardPickerOpen(false), []);
  const chooseBoard = useCallback((board: TickBoardOption | null) => {
    setSelectedBoard(board);
    setBoardPickerOpen(false);
  }, []);
  const boardLabel = selectedBoard === undefined ? ascent?.boardDisplayName : selectedBoard?.name;

  const isFlash = status === 'flash';

  return (
    <Sheet
      ref={sheetRef}
      snapPoints={EDIT_TICK_SNAP_POINTS}
      scrollable={!boardPickerOpen}
      // See the identical fix on the create-tick sheet (`LogAscentSheet`,
      // #4723 / #4720): the edit sheet is the same tall form, so it gets the
      // same Android content-fitting opt-in.
      androidContentSized={!boardPickerOpen}
      onClose={onClose}
      header={
        <SheetTopBar
          title={ascent?.climbName ?? t('mobile.logbook.editTitle')}
          subtitle={ascent ? formatBoardDisplayName(ascent.boardType) : undefined}
          accentColor={difficulty == null ? null : (getGradeColor(selectedGradeName ?? ascent?.difficultyName) ?? null)}
          leading={{ kind: 'cancel', onPress: handleClose }}
          trailing={
            boardPickerOpen
              ? undefined
              : {
                  kind: 'confirm',
                  label: tTick('mobile.tick.save'),
                  onPress: save,
                  loading: updateTick.isPending,
                  disabled: isMutating || needsGrade,
                  prominent: true,
                }
          }
          error={needsGrade ? tTick('mobile.tick.firstAscent') : lastError}
          reserveErrorSlot
        />
      }
    >
      {boardPickerOpen && ascent ? (
        <TickBoardPicker
          tickUuid={ascent.uuid}
          selection={selectedBoard}
          onSelect={chooseBoard}
          onBack={closeBoardPicker}
        />
      ) : (
        <>
          {!gradeRequired ? (
            <>
              {ascent ? <ContentAudienceControl entityType="tick" entityId={ascent.uuid} /> : null}
              <TickFormRow label={t('mobile.logbook.boardLabel')} disabled={isMutating}>
                <PressableSurface
                  onPress={openBoardPicker}
                  feedback="opacity"
                  disabled={isMutating}
                  accessibilityRole="button"
                  accessibilityLabel={t('mobile.logbook.boardPickerLabel')}
                  style={styles.boardRow}
                >
                  <Icon name="boards" size={22} color={systemColors.secondaryLabel} />
                  <Text variant="body" style={styles.boardName}>
                    {boardLabel ?? t('mobile.logbook.boardNone')}
                  </Text>
                  <NavigationChevron size={18} color={systemColors.secondaryLabel} />
                </PressableSurface>
              </TickFormRow>
            </>
          ) : null}
          <TickFormRow label={tTick('mobile.tick.statusLabel')}>
            <SegmentedControl
              options={statusOptions}
              selectedKey={status}
              onSelect={handleStatusSelect}
              tint={brandColors.primaryFill}
              accessibilityLabel={tTick('mobile.tick.statusLabel')}
            />
          </TickFormRow>

          <TickFormRow label={tTick('mobile.tick.dateLabel')}>
            <TickDateRow
              value={climbedAt}
              maximumDate={maximumClimbedAtDate}
              onChange={handleClimbedAtChange}
              onFutureAdjusted={handleFutureAdjusted}
              dateAccessibilityLabel={tTick('mobile.tick.dateLabel')}
              timeAccessibilityLabel={tTick('mobile.tick.timeLabel')}
            />
          </TickFormRow>

          <TickFormRow label={tTick('mobile.tick.gradeLabel')} bleed height={TICK_RAIL_ROW_HEIGHT}>
            <GradeSingleSelectRail
              grades={grades}
              selectedDifficultyId={difficulty}
              boardName={ascent?.boardType}
              onSelect={handleGradeSelect}
              allowClear
              colorway="selection"
              contentInsetLeft={0}
              contentInsetRight={TICK_RAIL_TRAIL_INSET}
            />
          </TickFormRow>

          {/* Same control as the create sheet. The opening value is the angle
          the tick was logged at, so a synced off-table angle (37°) stays
          pickable after the climber tries another one. */}
          {shouldShowAngleRow(ascent?.boardType, angles) ? (
            <TickFormRow label={tTick('mobile.tick.angleLabel')} height={TICK_ANGLE_ROW_HEIGHT} testID="tick-row-angle">
              <TickAngleControl
                angles={angles}
                value={angle}
                openingValue={ascent?.angle}
                onChange={setPickedAngle}
                accessibilityLabel={tTick('mobile.tick.angleLabel')}
              />
            </TickFormRow>
          ) : null}

          <TickFormRow label={tTick('mobile.tick.starsLabel')}>
            <StarRating value={quality} onChange={handleQualitySelect} size={STAR_GLYPH_SIZE} />
          </TickFormRow>

          {/* Flash means one try. The row stays MOUNTED and dims rather than
          unmounting ~92pt from under the climber's finger — which also makes the
          clamp visible instead of unexplained. */}
          <TickFormRow label={tTick('mobile.tick.triesLabel')} bleed height={TICK_RAIL_ROW_HEIGHT} disabled={isFlash}>
            <TickCountRail
              value={isFlash ? 1 : attemptCount}
              onSelect={setAttemptCount}
              resetKey={ascent?.uuid}
              disabled={isFlash}
              accessibilityLabel={tTick('mobile.tick.triesLabel')}
            />
          </TickFormRow>

          {/* `alignTop` for the same reason as the create sheet's note row (#4642). */}
          <TickFormRow label={tTick('mobile.tick.noteLabel')} alignTop showSeparator={false} testID="tick-row-note">
            <TickNoteField
              value={comment}
              onChangeText={setComment}
              placeholder={tTick('mobile.tick.notePlaceholder')}
              accessibilityLabel={tTick('mobile.tick.noteAria')}
            />
          </TickFormRow>

          {!gradeRequired ? (
            <View style={styles.deleteGroup}>
              <TickDestructiveRow
                label={tTick('mobile.tick.deleteRow')}
                onPress={confirmDelete}
                disabled={isMutating}
              />
            </View>
          ) : null}
        </>
      )}
    </Sheet>
  );
}

/** Matches the create sheet's stars exactly — one rating control, one size. */
const STAR_GLYPH_SIZE = 24;

const styles = StyleSheet.create({
  boardRow: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: spacing[2], minHeight: 48 },
  boardName: { flex: 1 },
  deleteGroup: {
    // Off on its own, well clear of the last field row — Delete is not the next
    // step in the form.
    marginTop: spacing[8],
  },
});
