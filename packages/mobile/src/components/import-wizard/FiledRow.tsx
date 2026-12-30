import { memo, useMemo, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { StyleSheet, View } from 'react-native';
import type { DoneRow } from '../../lib/attempts/import-wizard/done-rows';
import type { Attempt, AttemptProject } from '../../lib/attempts/types';
import type { Archive } from '../../lib/attempts/use-archive';
import { spacing } from '../../theme/tokens';
import { ArtRow } from '../ArtRow';
import { Icon } from '../Icon';
import { InsetGroupedCell, type InsetGroupedCellPosition } from '../InsetGroupedCell';
import { AttemptStill } from '../attempts/AttemptStill';
import { useReviewText } from '../attempts/review-text';
import { storyColors as colors } from '../story-player/story-palette';
import { Text } from '../Text';
import { TextAction } from '../TextAction';
import { formatClock } from '../video-compare/format-clock';
import { InlineUndo } from './InlineUndo';
import { useCheckText } from './use-check-text';

/** Stable. The catalogue knows the grade of a climb, and these rows do not. */
export type RenderGrade = (project: AttemptProject) => ReactNode;
type VideoRow = Extract<DoneRow, { type: 'video' }>;
type Props = {
  archive: Archive;
  row: VideoRow;
  /** Its picture and time. Undefined while they are being read. */
  clip: Attempt | undefined;
  onUndo: (id: string) => void;
  onUndoTrim: (id: string) => void;
};

function positionOf({ isFirst, isLast }: VideoRow): InsetGroupedCellPosition {
  if (isFirst) {
    return isLast ? 'only' : 'first';
  }
  return isLast ? 'last' : 'middle';
}

/** A video that was put on its climb without a tap: what it was filed as, why, and the way back. */
export const FiledVideoRow = memo(function FiledVideoRow({ archive, row, clip, onUndo, onUndoTrim }: Props) {
  const { t } = useTranslation('video');
  const { join, clock } = useReviewText();
  const textOf = useCheckText();
  const { id, project, outcome, reason, isDoubted, doubtReason, trimmedMs } = row.video;
  const time = clip && !clip.undated ? clock(clip.recordedAt) : null;
  const what = outcome === 'send' ? t('bulk.ascent') : t('bulk.attempt');
  const why = textOf(reason);
  const doubt = isDoubted && doubtReason ? textOf(doubtReason) : null;
  const art = useMemo(
    () => (clip ? <AttemptStill archive={archive} attempt={clip} compact /> : <View style={styles.still} />),
    [archive, clip],
  );
  const lines = useMemo(
    () => (
      <View>
        <Text variant="subheadline" color={colors.secondaryLabel}>
          {why}
        </Text>
        {doubt ? (
          <View style={styles.doubt} testID="filed-doubt">
            <Icon name="warning" size={14} color={colors.label} />
            <Text variant="subheadline" emphasized color={colors.label}>
              {doubt}
            </Text>
          </View>
        ) : null}
        {trimmedMs !== null ? (
          <InlineUndo
            line={t('check.trimmed', { time: formatClock(trimmedMs / 1000) })}
            action={t('check.undoTrim')}
            accessibilityLabel={t('wizard.done.undoTrimOne', { name: project.climbName, time: time ?? why })}
            onPress={() => onUndoTrim(id)}
            testID={`filed-trimmed-${id}`}
          />
        ) : null}
      </View>
    ),
    [t, why, doubt, trimmedMs, project.climbName, time, onUndoTrim, id],
  );
  const undo = useMemo(
    () => (
      <TextAction
        label={t('bulk.undo')}
        accessibilityLabel={t('wizard.done.undoOne', { name: project.climbName, time: time ?? why })}
        onPress={() => onUndo(id)}
        testID={`undo-${id}`}
      />
    ),
    [t, project.climbName, time, why, onUndo, id],
  );
  return (
    <InsetGroupedCell position={positionOf(row)}>
      <ArtRow
        art={art}
        artSize="regular"
        title={join(what, time)}
        titleVariant="body"
        subtitle={lines}
        accessory={undo}
      />
    </InsetGroupedCell>
  );
});

type ClimbRowProps = { row: Extract<DoneRow, { type: 'climb' }>; renderGrade: RenderGrade };
/** The climb above its videos, with the whole grade. */
export const FiledClimbRow = memo(function FiledClimbRow({ row, renderGrade }: ClimbRowProps) {
  const { t: session } = useTranslation('session');
  const { angleOf } = useReviewText();
  const { project } = row;
  return (
    <View style={styles.climb} accessible accessibilityRole="header">
      <Text variant="headline" emphasized color={colors.label} numberOfLines={2} style={styles.name}>
        {project.climbName || session('detail.unknownClimb')}
      </Text>
      {renderGrade(project)}
      <Text variant="footnote" color={colors.secondaryLabel} style={styles.angle}>
        {angleOf(project)}
      </Text>
    </View>
  );
});

const styles = StyleSheet.create({
  still: { width: 44, height: 44 },
  doubt: { flexDirection: 'row', alignItems: 'center', gap: spacing[1] },
  climb: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: spacing[2],
    paddingHorizontal: spacing[5],
    paddingTop: spacing[4],
    paddingBottom: spacing[2],
  },
  name: { flexShrink: 1 },
  angle: { marginLeft: 'auto', flexShrink: 0 },
});
