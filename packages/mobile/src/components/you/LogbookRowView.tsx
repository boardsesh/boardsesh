import type { AscentFeedItem } from '@boardsesh/graphql/operations';
import { logbookNoteIsVisible, normalizeLogbookQuality } from '@boardsesh/logbook';
import { getLayoutDisplayName, parseTickTime } from '@boardsesh/profile-stats';
import { memo, useMemo, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { StyleSheet, View } from 'react-native';
import { renderBoardToPlaylistConfig } from '../../lib/playlists/board-details-for-playlist';
import type { ClimbActionsTarget } from '../../providers/drawer-host-provider';
import { useTheme } from '../../providers/theme-provider';
import { spacing } from '../../theme/tokens';
import type { useClimbMenu } from '../climb-actions/ClimbActionsMenu';
import { ClimbAttributeIcons } from '../ClimbAttributeIcons';
import { RowWithBookmark, rowBodyBeforeBookmark } from '../climb-later/ClimbLaterBookmarkView';
import { LogVideoThumb } from '../climb-videos/LogVideoThumb';
import type { RowVideos } from '../climb-videos/use-row-videos';
import { Icon } from '../Icon';
import { type IconName } from '../icon-map';
import { Text } from '../Text';
import { logbookAttemptsText } from './logbook-attempts-label';
import { COLUMN_BESIDE_PICTURE, fitsBesidePicture } from './logbook-result-fit';
import { LogbookGrade } from './LogbookGrade';
import { LogbookSwipeShell } from './LogbookSwipeShell';
import { resolveLogbookTickGrade } from './logbook-tick-grade';

export type LogbookRowViewProps = {
  menu: ReturnType<typeof useClimbMenu>;
  /** Climb later on another climber's row, beside its press area. */
  bookmark?: ReactNode;
  /** The videos on this log, or on any of the logs behind a "Combine repeats" row. */
  rowVideos?: RowVideos | null;
  /** "2 likes · 1 comment". Null when there is nothing to say. */
  social?: string | null;
  boardseshActive: boolean;
  formatGrade: (grade: string | null | undefined, board?: string | null) => string | null;
  formatGradeByDifficultyId: (difficulty: number | null | undefined, board?: string | null) => string | null;

  ascent: AscentFeedItem;
  /** Tap → the row's primary action (logbook: activate + open play drawer). */
  onActivate: (ascent: AscentFeedItem) => void;
  /** Resolve the native menu's target; omit for a plain selector. */
  onOpenActions?: (ascent: AscentFeedItem) => ClimbActionsTarget | null | undefined;
  /** Swipe left-to-right → edit the logbook entry. Owner-only; when omitted the
   *  left swipe action is disabled (you can't edit another climber's ticks). */
  onEdit?: (ascent: AscentFeedItem, method: 'swipe' | 'a11y') => void;
  /**
   * Swipe right-to-left → delete the logbook entry, behind the host's confirm
   * dialog (DELETE_TICK removes the entry from Boardsesh). Owner-only;
   * when omitted the right swipe action is disabled. The ascent is captured at
   * commit time — the host must not re-read row state after its confirm awaits
   * (FlashList can recycle this row onto a different ascent meanwhile).
   * `method` reports how the delete was initiated, for analytics.
   */
  onDeleteRequest?: (ascent: AscentFeedItem, method: 'swipe' | 'a11y') => void;
  /**
   * Whether to repeat the user-named wall below the canonical board identity.
   * The board product/layout and angle always remain visible on every row.
   */
  showBoardInMeta?: boolean;
  /**
   * Day-summed tries for a grouped row (same climb, same day collapsed).
   * Overrides the single entry's count; the best-outcome entry supplies
   * everything else on the row. Absent for ungrouped rows.
   */
  groupTries?: number;
  /**
   * Device font scale, passed by the host so a 50-row list holds ONE dimension
   * subscription (the tab's) instead of one per row — useWindowDimensions in a
   * memo'd row re-renders every visible row on any dimension event (keyboard,
   * rotation, split-screen). Defaults to 1 for hosts that don't scale.
   */
  fontScale?: number;
};

// Time is secondary to board identity and outcomes; omit it visually at larger
// type sizes while retaining it in the complete accessibility announcement.
const FONT_SCALE_DROP_TIME = 1.15;
// From here up the words need the width, so the picture goes under them.
const FONT_SCALE_PICTURE_BELOW = 1.35;

// Status is the hero of a logbook entry — a bare ~22pt glyph, shape-first
// (⚡ flashed, ✓ sent, ○ project) with colour as reinforcement, replacing the
// search row's small trailing status glyph. Icon names are static; colours
// resolve per-scheme in the component.
const STATUS_ICON: Record<AscentFeedItem['status'], IconName> = {
  flash: 'flash',
  send: 'tick.outline',
  attempt: 'circle',
};
const STATUS_GLYPH_SIZE = 22;
const TRAILING_WIDTH = 120;
/** The two marks beside the crowd's small grade, at the largest text too. */
const CROWD_MARKS = 40;
const ONE_LINE = { numberOfLines: 1, adjustsFontSizeToFit: true, minimumFontScale: 0.8 } as const;

export const LogbookRowView = memo(function LogbookRowView({
  menu,
  bookmark,
  rowVideos = null,
  social = null,
  boardseshActive,
  formatGrade,
  formatGradeByDifficultyId,
  ascent,
  onActivate,
  onEdit,
  onDeleteRequest,
  showBoardInMeta = true,
  groupTries,
  fontScale = 1,
}: LogbookRowViewProps) {
  const { t, i18n } = useTranslation('you');
  const { systemColors, brandColors: brand } = useTheme();

  const resolveStatusColor = () => {
    if (ascent.status === 'flash') {
      return brand.warning;
    }
    if (ascent.status === 'send') {
      return brand.success;
    }
    return systemColors.secondaryLabel;
  };
  const statusColor = resolveStatusColor();

  // --- Grade column: the big grade is always the climber's effective grade
  // (their own, or the crowd grade when they never graded it — marked with the
  // `people` glyph). The crowd grade shows as a small secondary only when it
  // disagrees, with an arrow for the direction of the disagreement.
  const { gradeLabel, gradeColor, gradeIsConsensus, consensusGradeLabel, deltaDirection } = resolveLogbookTickGrade(
    ascent,
    boardseshActive,
    { formatGrade, formatGradeByDifficultyId },
  );

  // --- Meta line parts (review data — the climber's own record, not the
  // crowd's). Board+angle always renders: with no thumbnail it is the only
  // repeat-ascent disambiguator, and it must not mutate with the result set.
  // Display the effective quality so a Kilter-pulled tick (no per-tick quality)
  // surfaces the climber's own synced star rating. Edit still uses raw quality.
  const quality = normalizeLogbookQuality(ascent.effectiveQuality ?? ascent.quality);
  const hasNote = logbookNoteIsVisible(ascent.comment);
  // The picture says it already.
  const hasBetaVideo = ascent.hasBetaVideo === true && rowVideos === null;
  // Spray names are part of the layout label even under a named day header.
  // Only catalogue boards need a separate personal wall name.
  const layoutLabel = getLayoutDisplayName(ascent.boardType, ascent.layoutId, ascent.boardDisplayName);
  const boardAngleLabel = `${layoutLabel} · ${ascent.angle}°`;
  const namedWall = ascent.boardType === 'spray' ? null : ascent.boardDisplayName?.trim();
  const wallContext = showBoardInMeta && namedWall && namedWall !== layoutLabel ? namedWall : null;
  const attempts = logbookAttemptsText(ascent.status, ascent.attemptCount, groupTries, t);
  const attemptsLabel = attempts.label;
  const starsLabel = quality != null ? t('mobile.logbook.row.stars', { count: quality }) : null;
  const timeLabel = useMemo(
    () =>
      parseTickTime(ascent.climbedAt)
        .toDate()
        .toLocaleTimeString(i18n.language, { hour: 'numeric', minute: '2-digit' }),
    [ascent.climbedAt, i18n.language],
  );

  const showTimeInline = fontScale < FONT_SCALE_DROP_TIME;
  const isPictureBelow = fontScale >= FONT_SCALE_PICTURE_BELOW;
  const isBesidePicture = rowVideos !== null && !isPictureBelow;
  const gradeRoom = isBesidePicture ? COLUMN_BESIDE_PICTURE : TRAILING_WIDTH;
  const withTime = [attemptsLabel, timeLabel].filter(Boolean).join(' · ');
  // A picture leaves room for one short line. The time is the first to go; a screen reader has it anyway.
  const resultMetaText = showTimeInline && (!isBesidePicture || fitsBesidePicture(withTime)) ? withTime : attemptsLabel;
  const notePreview = hasNote ? ascent.comment?.trim().replace(/\s+/g, ' ') : null;

  // Rows whose board config can't resolve (frameless MoonBoard ticks) dead-end
  // in the play drawer today; keep the tap (analytics + a future detail view)
  // but don't fire a success haptic for a no-op.
  const actionable =
    !!ascent.frames && !!renderBoardToPlaylistConfig(ascent.boardType, ascent.layoutId, ascent.renderBoard);

  // --- Non-visual parity: the label reads as a log entry ("Sent X, V7, you
  // graded V7 community says V6, 3 tries, rated 3 of 5 stars, has note, ...")
  // and the swipe-only affordances are exposed as accessibility actions —
  // otherwise edit/delete are invisible to VoiceOver/TalkBack.
  const resolveStatusA11y = () => {
    if (ascent.status === 'flash') {
      return t('mobile.logbook.row.a11yFlashed');
    }
    if (ascent.status === 'send') {
      return t('mobile.logbook.row.a11ySent');
    }
    return t('mobile.logbook.row.project');
  };
  const statusA11y = resolveStatusA11y();
  const resolveAccessibilityLabel = () => {
    if (gradeLabel) {
      if (gradeIsConsensus) {
        return t('mobile.logbook.row.a11yCommunityGrade', {
          grade: gradeLabel,
        });
      }
      return gradeLabel;
    }
    return null;
  };
  const accessibilityLabel = [
    `${statusA11y} ${ascent.climbName}`,
    resolveAccessibilityLabel(),
    consensusGradeLabel
      ? t('mobile.logbook.row.a11yGradeDelta', { logged: gradeLabel, consensus: consensusGradeLabel })
      : null,
    attempts.triesSpoken,
    quality != null ? t('mobile.logbook.row.a11yStars', { count: quality }) : null,
    notePreview ? `${t('mobile.logbook.row.a11yHasNote')}: ${notePreview}` : null,
    hasBetaVideo ? t('mobile.logbook.row.a11yHasBetaVideo') : null,
    ascent.isMirror ? t('mobile.logbook.row.a11yMirrored') : null,
    social,
    boardAngleLabel,
    namedWall && namedWall !== layoutLabel ? namedWall : null,
    timeLabel,
  ]
    .filter(Boolean)
    .join(', ');

  const picture = rowVideos ? (
    <LogVideoThumb
      videos={rowVideos.videos}
      edgeColor={systemColors.secondaryBackground}
      onOpen={rowVideos.open}
      label={rowVideos.button}
      style={isPictureBelow ? styles.pictureBelow : styles.picture}
    />
  ) : null;

  const row = (
    <LogbookSwipeShell
      ascent={ascent}
      menu={menu}
      onActivate={onActivate}
      onEdit={onEdit}
      onDeleteRequest={onDeleteRequest}
      actionable={actionable}
      accessibilityLabel={accessibilityLabel}
      rowVideos={rowVideos}
      rowStyle={[
        styles.row,
        bookmark ? rowBodyBeforeBookmark : null,
        { backgroundColor: systemColors.secondaryBackground },
      ]}
    >
      {/* Status — the hero of a log entry. Shape carries the meaning. */}
      <View style={styles.statusSlot}>
        <Icon name={STATUS_ICON[ascent.status]} size={STATUS_GLYPH_SIZE} color={statusColor} />
      </View>

      {/* Name + intrinsic attributes, then the review meta line(s). */}
      <View style={styles.centerColumn}>
        <View style={styles.nameRow}>
          <Text variant="body" numberOfLines={1} style={styles.climbName}>
            {ascent.climbName}
          </Text>
          {/* ClimbAttributeIcons keys the © glyph on Number(value) > 0 and
                      never renders the value itself, so the '1' fallback only
                      forces the glyph on for a benchmark tick whose grade names
                      are missing — isBenchmark is authoritative here (the old
                      null fallback silently hid the glyph on those rows). */}
          <ClimbAttributeIcons
            benchmarkDifficulty={
              ascent.isBenchmark ? (ascent.consensusDifficultyName ?? ascent.difficultyName ?? '1') : null
            }
            boardName={ascent.boardType}
            characteristics={ascent.characteristics}
            isNoMatch={ascent.isNoMatch}
          />
          {ascent.isMirror ? (
            <View style={styles.mirrorIcon}>
              <Icon name="mirror.fill" size={12} color={systemColors.secondaryLabel} />
            </View>
          ) : null}
        </View>
        <Text
          testID={`logbook-board-${ascent.boardType}`}
          variant="footnote"
          color={systemColors.secondaryLabel}
          style={styles.boardIdentity}
        >
          {boardAngleLabel}
        </Text>
        {wallContext ? (
          <Text variant="caption1" color={systemColors.secondaryLabel} numberOfLines={1}>
            {wallContext}
          </Text>
        ) : null}
        {notePreview ? (
          <View style={styles.metaRow}>
            <Icon name="edit" size={11} color={systemColors.secondaryLabel} />
            <Text variant="caption1" color={systemColors.secondaryLabel} numberOfLines={1} style={styles.metaText}>
              {notePreview}
            </Text>
          </View>
        ) : null}
        {social ? (
          <Text variant="caption1" color={systemColors.secondaryLabel}>
            {social}
          </Text>
        ) : null}
        {isPictureBelow ? picture : null}
      </View>
      {isPictureBelow ? null : picture}

      {/* Grade column — your grade big; the crowd's as a small secondary
                  with the disagreement direction. flexShrink:0 so the title never
                  squeezes the grade. */}
      <View style={[styles.trailing, isBesidePicture ? styles.trailingAfterPicture : null]}>
        {gradeLabel || starsLabel || hasBetaVideo ? (
          <View style={[styles.iconGradeRow, isBesidePicture ? styles.gradeOnItsOwnLine : null]}>
            {/* Your rating + beta marker sit LEFT of the grade (review
                        feedback: the meta line was too crowded to scan them).
                        Camera keeps its filled brand-violet emphasis. */}
            {starsLabel ? (
              <Text variant="caption1" color={systemColors.secondaryLabel}>
                {starsLabel}
              </Text>
            ) : null}
            {hasBetaVideo ? <Icon name="video.fill" size={13} color={brand.primary} /> : null}
            {gradeIsConsensus ? <Icon name="people" size={13} color={systemColors.secondaryLabel} /> : null}
            {gradeLabel ? (
              <LogbookGrade
                label={gradeLabel}
                variant="title3"
                color={gradeColor}
                room={gradeRoom}
                fontScale={fontScale}
                style={styles.gradeText}
              />
            ) : null}
          </View>
        ) : null}
        {consensusGradeLabel ? (
          <View style={styles.iconGradeRow}>
            <Icon name="people" size={11} color={systemColors.secondaryLabel} />
            <LogbookGrade
              label={consensusGradeLabel}
              variant="caption2"
              color={systemColors.secondaryLabel}
              room={gradeRoom - CROWD_MARKS}
              fontScale={fontScale}
            />
            {deltaDirection ? (
              <Icon
                name={deltaDirection === 'up' ? 'chevron.up' : 'chevron.down'}
                size={9}
                color={systemColors.secondaryLabel}
              />
            ) : null}
          </View>
        ) : null}
        <Text
          variant="caption1"
          color={systemColors.secondaryLabel}
          style={styles.resultText}
          // Larger text wraps instead: the column stays as wide.
          {...(isBesidePicture && showTimeInline ? ONE_LINE : null)}
        >
          {resultMetaText}
        </Text>
      </View>
    </LogbookSwipeShell>
  );
  return (
    <View style={styles.outerContainer}>
      {bookmark ? <RowWithBookmark bookmark={bookmark}>{row}</RowWithBookmark> : row}
      <View style={[styles.separator, { backgroundColor: systemColors.separator }]} />
    </View>
  );
});

const styles = StyleSheet.create({
  outerContainer: {
    position: 'relative',
    overflow: 'hidden',
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    columnGap: spacing[3],
    paddingVertical: spacing[2],
    paddingHorizontal: spacing[4],
    // Touch floor even for single-line rows at small type sizes.
    minHeight: 44,
  },
  statusSlot: {
    width: 28,
    alignItems: 'center',
    justifyContent: 'center',
  },
  centerColumn: {
    flex: 1,
    minWidth: 0,
    justifyContent: 'center',
    gap: 2,
  },
  nameRow: {
    flexDirection: 'row',
    alignItems: 'center',
    minWidth: 0,
  },
  climbName: {
    fontWeight: '600',
    // Shrink so the name (not the trailing attribute glyphs) absorbs truncation.
    flexShrink: 1,
  },
  mirrorIcon: {
    marginStart: 4,
    flexShrink: 0,
  },
  metaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    columnGap: 4,
    minWidth: 0,
  },
  metaText: {
    flexShrink: 1,
  },
  boardIdentity: { fontWeight: '500' },
  resultText: { textAlign: 'right' },
  trailing: {
    flexShrink: 0,
    alignItems: 'flex-end',
    gap: 1,
    marginStart: spacing[2],
    maxWidth: TRAILING_WIDTH,
  },
  // The pictures of the rows line up: what stands behind them is as wide on each row.
  trailingAfterPicture: { width: COLUMN_BESIDE_PICTURE, marginStart: 0 },
  // As tall as the row, its padding too.
  picture: { alignSelf: 'stretch', marginVertical: -spacing[2] },
  pictureBelow: { alignSelf: 'flex-start', marginTop: spacing[1] },
  gradeText: {
    fontWeight: '700',
    textAlign: 'right',
    fontVariant: ['tabular-nums'],
  },
  iconGradeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
  },
  // Only when "V14 / 8B+" and the stars are wider than the column together. The grade is never cut.
  gradeOnItsOwnLine: { flexWrap: 'wrap', justifyContent: 'flex-end' },
  separator: {
    height: StyleSheet.hairlineWidth,
    // Inset to the text column: row padding + status slot + column gap.
    marginStart: spacing[4] + 28 + spacing[3],
  },
});
